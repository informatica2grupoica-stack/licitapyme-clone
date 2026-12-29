// app/lib/obuma-compras.ts
// Cruce: compras de Obuma (nuestro ERP, lo que PAGAMOS) ↔ licitaciones que ofertamos. Es el otro
// lado de app/lib/ordenes-compra.ts (la orden de compra de Mercado Público, lo que nos PAGAN).
//
// CÓMO SE ENCUENTRAN (probado en vivo, 11-ago-2026 — ver docs/migration-66-obuma-compras.sql para
// el porqué del diseño): Obuma no tiene un módulo "Proyectos" accesible (v2.0 no está operativa,
// /proyectos.list.json da 404 incluso en v1.0), así que no hay forma de cruzar por centro_costo.
// Lo que SÍ funciona: comprasOc.list.json trae `compra_oc_referencia`, un campo de texto libre
// donde alguien en Obuma escribe a mano el código de la licitación al crear la orden de compra
// ("PR-177 ID1471-8-LE26 DGAC"). Se cruza con mencionaCodigo(), la misma función que ya resuelve
// el mismo problema del lado de Mercado Público — no hace falta un matcher nuevo.
//
// Solo se guardan las compras que SÍ mencionan una licitación nuestra: esto no es un espejo del
// ERP completo (~16.700 compras en la cuenta), es la vista cruzada que pidió el usuario.
import { enModoPruebas, tocaAhora } from '@/app/lib/obuma-cupo';
import pool from '@/app/lib/db';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { estadoCompraEfectivo } from '@/app/lib/compras-estado-core';
import { listarComprasOc, listarComprasOcItems, listarComprasDte, comprasCompleto, proveedorPorId, centrosDeCostoCompleto, proyectosExtCompleto, compraOcPorId, type ObumaCompraOc } from '@/app/lib/obuma';
import { mencionaCodigo, licitacionesOfertadas } from '@/app/lib/ordenes-compra';
import { ajustesDeLicitacion, claveLineaOc, type AjusteLineaOc } from '@/app/lib/compras-oc-lineas-negocio';
import { paresFacturaDeOc, dinesDeOc, TIPO_DOC_DIN } from '@/app/lib/obuma-facturas-enlace';

/** ¿El texto nombra esta licitación, con su código o con el de su readjudicación? Al readjudicar, Mercado Público abre otra ficha del mismo año
 *  (1271359-92-LE26 → 1271359-92-R126) y en Obuma se escribe ese código: sus 6 OC no aparecían en Compras. */
export function mencionaLicitacion(texto: string, codigo: string): boolean {
  if (mencionaCodigo(texto, codigo)) return true;
  const m = String(codigo || '').match(/^(\d+-\d+)-[A-Z]+\d*(\d{2})$/i);
  return !!m && mencionaCodigo(texto, `${m[1]}-R1${m[2]}`);
}

function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' ? n : null;
}

function fechaMySQL(v: unknown): string | null {
  const s = String(v || '').trim();
  if (!s || s.startsWith('0000-00-00')) return null;
  const d = new Date(s.replace(' ', 'T'));
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

// El cupo de Obuma se gasta por CONSULTA, no por fila: una página de 1000 trae meses de OC (nuevas y modificadas) en 1 llamada.
// La API entrega más reciente primero; ~4.100 OC en total → 5 páginas cubren todo el historial.
const LIMITE_POR_PAGINA = 1000;
const PAUSA_MS = 300;   // Obuma no documenta un límite de tasa, pero se va con calma igual
const dormir = (ms: number) => new Promise(r => setTimeout(r, ms));

export interface FacturaObuma {
  tipoDcto: string; folioDte: string; dteId: string;
  total: number | null; fecha: string | null;
  /** IVA que dice la factura (dte_total_iva). Las guardadas antes de leerlo no lo traen. */
  iva?: number | null;
  proveedorRazonSocial: string | null; proveedorRut: string | null;
  s3Link: string | null;   // XML real de la factura, descarga directa (link público de Obuma)
  /** La factura tiene una nota de crédito que la anula completa en Obuma (compra_anulada / compra_notacredito = 1): no hay nada que pagar. */
  anulada?: boolean;
  /** compra_id de Obuma (rel_compra_id del DTE): une la factura con su registro contable. */
  relCompraId?: string | null;
}

/** Marca en `obuma_compras.facturas_json` las facturas que Obuma ya anuló con nota de crédito (caso OC 4034, factura 82, 1095439-8-LP26).
 *  Una sola lectura de compras.list.json (cacheada 5 min). `compra_notacredito = 2` es una NC PARCIAL: no se marca (la factura sigue vigente).
 *  Devuelve los códigos de licitación cuyas facturas cambiaron, para volver a sincronizar su negocio. */
export async function marcarFacturasConNotaCredito(soloCodigo?: string | string[]): Promise<string[]> {
  const [rows] = await pool.query(
    `SELECT compra_oc_id, licitacion_codigo, proveedor_id, facturas_json FROM obuma_compras WHERE facturas_json IS NOT NULL AND licitacion_codigo IS NOT NULL`,
  ) as any;
  const codigos = soloCodigo ? (Array.isArray(soloCodigo) ? soloCodigo : [soloCodigo]) : null;
  const filas = (rows as any[]).filter(r => !codigos || codigos.includes(r.licitacion_codigo));
  if (!filas.length) return [];
  const compras = await comprasCompleto();
  const esNc = (c: Record<string, unknown>) => String(c.compra_anulada) === '1' || String(c.compra_notacredito) === '1';
  const porId = new Map(compras.map(c => [String(c.compra_id), esNc(c)]));
  const tipoNum = (t: string) => String(t).replace(/\D/g, '');
  const porDoc = new Map(compras.map(c => [`${tipoNum(String(c.compra_tipo_dcto))}#${String(c.compra_folio).trim()}#${c.rel_proveedor_id}`, esNc(c)]));
  const cambiados = new Set<string>();
  for (const r of filas) {
    const facturas = facturasDesdeJson(r.facturas_json);
    let cambio = false;
    for (const f of facturas) {
      const nc = (f.relCompraId && f.relCompraId !== '0' ? porId.get(String(f.relCompraId)) : undefined)
        ?? porDoc.get(`${tipoNum(f.tipoDcto)}#${String(f.folioDte).trim()}#${r.proveedor_id}`) ?? false;
      if (nc !== !!f.anulada) { if (nc) f.anulada = true; else delete f.anulada; cambio = true; }
    }
    if (!cambio) continue;
    await pool.query(`UPDATE obuma_compras SET facturas_json = ? WHERE compra_oc_id = ?`, [JSON.stringify(facturas), r.compra_oc_id]);
    cambiados.add(r.licitacion_codigo);
  }
  return [...cambiados];
}

// CHECKPOINT (ahorro de consultas a Obuma, tope 1.500/día por método): el cron solo vuelve a pedir ítems y facturas de una OC
// cuando su fila del listado cambió respecto de lo guardado; las OC sin movimiento no gastan llamadas. El botón por negocio
// (soloCodigo) NO usa checkpoint: refresca todo lo de esa licitación.
const CAMPOS_CHECKPOINT = ['compra_oc_estado', 'compra_oc_neto', 'compra_oc_subtotal', 'compra_oc_iva', 'compra_oc_total',
  'compra_oc_facturada_tipo_dcto', 'compra_oc_referencia', 'compra_oc_observacion', 'compra_oc_centro_costo', 'rel_proveedor_id'] as const;

function firmaOc(o: Record<string, unknown>): string {
  return CAMPOS_CHECKPOINT.map(k => String(o?.[k] ?? '').trim()).join('|');
}

/** ¿La OC no tiene movimiento desde la última sincronización? (misma firma, con ítems, RUT y facturas ya resueltos).
 *  Con `maxEdadMs`, además la lectura guardada no puede ser más vieja que eso. */
export function ocSinMovimiento(c: ObumaCompraOc, prev: any, maxEdadMs: number | null = null): boolean {
  if (!prev || !prev.items_json || !prev.proveedor_rut) return false;
  if (String(c.compra_oc_facturada_tipo_dcto || '').trim() && !prev.facturas_json) return false;
  try {
    const foto = JSON.parse(String(prev.raw_json));
    if (maxEdadMs != null && !(Date.now() - Date.parse(foto.leida_at) < maxEdadMs)) return false;
    return !foto.lectura_incompleta && firmaOc(foto) === firmaOc(c as any);
  } catch { return false; }
}

/** Pasada de cada 5 minutos: basta con que el listado muestre lo mismo que ya se leyó. Lo que quedó a medias por un error se reintenta;
 *  lo que Obuma no trae (una OC facturada sin documento) lo revisa la pasada diaria, no 150 veces al día. */
export function ocYaLeida(c: ObumaCompraOc, prev: any): boolean {
  if (!prev?.raw_json) return false;
  try { const foto = JSON.parse(String(prev.raw_json)); return !foto.lectura_incompleta && firmaOc(foto) === firmaOc(c as any); } catch { return false; }
}

/** ¿A una OC ya enlazada le quitaron la licitación en Obuma? Solo si quedó SIN referencia y tampoco la nombran la observación ni el
 *  centro de costo. Una referencia cambiada por otro texto no basta: al enlazar la factura Obuma a veces la reemplaza sola (OC 4045). */
export function ocPerdioLaLicitacion(
  c: Pick<ObumaCompraOc, 'compra_oc_referencia' | 'compra_oc_observacion'>, codigo: string, codigoDelCentro: string | null,
): boolean {
  return !String(c.compra_oc_referencia || '').trim() && !mencionaLicitacion(c.compra_oc_observacion || '', codigo) && codigoDelCentro !== codigo;
}

/** ¿Le cambiaron el proyecto en Obuma? (OC 4020: de PR-183 a PR-171 con la referencia ya escrita). La referencia ni la observación nombran la
 *  licitación, el centro de costo ya no es el que se guardó y ahora es el de OTRO proyecto real que tampoco es el de esta licitación. */
export function ocCambioDeProyecto(
  c: Pick<ObumaCompraOc, 'compra_oc_referencia' | 'compra_oc_observacion' | 'compra_oc_centro_costo'>, codigo: string, codigoDelCentro: string | null,
  centroGuardado: string | null, centrosConProyecto: Set<string>,
): boolean {
  if (mencionaLicitacion(c.compra_oc_referencia || '', codigo) || mencionaLicitacion(c.compra_oc_observacion || '', codigo) || codigoDelCentro === codigo) return false;
  const centro = String(c.compra_oc_centro_costo ?? '').trim();
  return !!centro && !!centroGuardado && centro !== centroGuardado && centrosConProyecto.has(centro);
}

/** Desenlaza las OC guardadas que Obuma ya no relaciona con su licitación (OC 3811, 4152-22-LE26: se enlazó por la referencia, se la
 *  quitaron y seguía sumando al costo). No toca las que emitió Licitank. La fila se conserva: si vuelve el código, se enlaza de nuevo.
 *  `leidas` = cabeceras de esta corrida; con `pedirFaltantes` (botón del negocio) las que no vinieron se consultan una por una. */
async function desenlazarOcSinCodigo(
  codigos: string[], leidas: Map<string, ObumaCompraOc>, centroACodigo: Map<string, string>, pedirFaltantes: boolean, centrosConProyecto: Set<string>,
): Promise<string[]> {
  const [rows] = await pool.query(
    `SELECT c.compra_oc_id, c.folio, c.licitacion_codigo, c.raw_json FROM obuma_compras c
      WHERE c.licitacion_codigo IN (?)
        AND NOT EXISTS (SELECT 1 FROM compras_orden_compra_obuma o JOIN compras_asignacion a ON a.negocio_id = o.negocio_id
                         WHERE o.obuma_compra_oc_id = c.compra_oc_id AND a.licitacion_codigo = c.licitacion_codigo)`,
    [codigos]) as any;
  const afectados = new Set<string>();
  for (const r of rows as any[]) {
    let c = leidas.get(String(r.compra_oc_id)) ?? null;
    if (!c && pedirFaltantes) {
      c = await compraOcPorId(r.compra_oc_id).catch(() => null);
      await dormir(PAUSA_MS);
    }
    if (!c) continue;
    const codigoDelCentro = centroACodigo.get(String(c.compra_oc_centro_costo)) ?? null;
    let centroGuardado: string | null = null;
    let enlaceManual = false;   // enlazada por el equipo aunque Obuma no diga la licitación (28-dic-2026): que le falte la referencia no la suelta
    try { const foto = JSON.parse(String(r.raw_json)); centroGuardado = String(foto.compra_oc_centro_costo ?? '').trim() || null; enlaceManual = foto.enlace_manual === 1; } catch { /* sin foto vieja: no se compara */ }
    if ((enlaceManual || !ocPerdioLaLicitacion(c, r.licitacion_codigo, codigoDelCentro)) && !ocCambioDeProyecto(c, r.licitacion_codigo, codigoDelCentro, centroGuardado, centrosConProyecto)) continue;
    await pool.query(
      `UPDATE obuma_compras SET licitacion_codigo = NULL, empresa_id = NULL, referencia = NULL, raw_json = ? WHERE compra_oc_id = ?`,
      [JSON.stringify(c), r.compra_oc_id]);
    console.log(`[obuma-compras] OC ${r.folio} quedó sin referencia en Obuma: se desenlaza de ${r.licitacion_codigo}.`);
    afectados.add(r.licitacion_codigo);
  }
  return [...afectados];
}

// Revisar notas de crédito obliga a bajar compras.list entero (~17 llamadas): en el cron se hace como máximo cada 6 h.
const NC_CADA_MS = 6 * 3600_000;
let ultimaRevisionNc = 0;

export interface ResumenSyncObuma {
  /** OC sin movimiento que el checkpoint no volvió a leer (0 ítems/facturas pedidos). */
  sinMovimiento?: number;
  paginasBarridas: number;
  vistas: number;
  candidatas: number;
  nuevasOActualizadas: number;
  /** Licitaciones con al menos una OC traída en esta corrida: sus negocios de Compras se vuelven a sincronizar (Comprado, tarea, margen). */
  codigos: string[];
  /** Licitaciones que el cron se saltó por tener la compra Cerrada, Pagada o Cancelada. */
  omitidasPorCerradas: number;
  /** Presente si Obuma no entregó el listado o las líneas de alguna OC: lo guardado puede estar atrasado y la pantalla no debe decir «sincronizado». */
  aviso?: string;
}

/** Texto para la persona cuando Obuma no se pudo leer entero; undefined si se leyó todo. */
export function avisoLecturaObuma(errorListado: string | null, ocSinLineas: string[], ocSinFacturas: string[], errorDetalle: string | null): string | undefined {
  const que = errorListado ? ['No se pudo leer el listado de órdenes de compra.'] : [];
  if (ocSinLineas.length) que.push(`No se pudieron leer las líneas de la OC ${ocSinLineas.join(', ')}.`);
  if (ocSinFacturas.length) que.push(`No se pudieron leer las facturas de la OC ${ocSinFacturas.join(', ')}; se conservan las que ya estaban.`);
  if (!que.length) return undefined;
  const cupo = /limite de consultas/i.test(`${errorListado ?? ''} ${errorDetalle ?? ''}`);
  return `${que.join(' ')} ${cupo ? 'Obuma bloqueó las consultas por el límite diario; se renueva a medianoche.' : 'Vuelve a intentarlo en unos minutos.'} Lo que ves puede estar atrasado.`;
}

/** Factura que queda guardada tras releerla: si la lectura falló (`nueva` ausente) se conserva la anterior; la marca de nota de crédito
 *  tampoco se pierde al releer (solo la quita `marcarFacturasConNotaCredito`, que depende de otro listado y también puede fallar). */
export function facturaAGuardar(nueva: FacturaObuma | undefined, previa: FacturaObuma | undefined): FacturaObuma | undefined {
  if (!nueva) return previa;
  return previa?.anulada ? { ...nueva, anulada: true } : nueva;
}

/** Códigos (en mayúsculas) cuya compra ya terminó (Cerrada, Pagada o Cancelada) en TODAS sus asignaciones. Si no se puede leer el estado, devuelve vacío (no se omite nada). */
async function codigosConCompraTerminada(): Promise<Set<string>> {
  try {
    const [rows] = await pool.query(`SELECT licitacion_codigo, cierre_legado, estado_compra FROM compras_asignacion WHERE licitacion_codigo IS NOT NULL`) as any;
    const abiertas = new Set<string>();
    const terminadas = new Set<string>();
    for (const r of rows as any[]) {
      const cod = String(r.licitacion_codigo).toUpperCase();
      const e = estadoCompraEfectivo(r.cierre_legado, r.estado_compra);
      (e === 'CERRADA' || e === 'PAGADA' || e === 'CANCELADA' ? terminadas : abiertas).add(cod);
    }
    for (const c of abiertas) terminadas.delete(c);
    return terminadas;
  } catch (err) {
    console.warn('[obuma-compras] no se pudo leer el estado de Compras; el cron no omite nada:', String(err).slice(0, 150));
    return new Set();
  }
}

/**
 * Barre comprasOc.list.json (más reciente primero) buscando menciones a licitaciones que ya
 * ofertamos, y guarda/actualiza las que encuentra. Pensado para el cron diario: `paginas` chico
 * (ej. 5 = últimas 500 compras) alcanza para el día a día; un `paginas` grande sirve para el
 * backfill inicial.
 */
export async function sincronizarComprasObuma(
  // `desde` (AAAA-MM-DD, solo administrador): vuelve a leer líneas y facturas de las OC ingresadas desde esa fecha, hayan cambiado o no.
  { paginas = 1, soloCodigo, pantalla = false, desde, rapido = false }: { paginas?: number; soloCodigo?: string | string[]; pantalla?: boolean; desde?: string; rapido?: boolean } = {},
): Promise<ResumenSyncObuma> {
  const resumen: ResumenSyncObuma = { paginasBarridas: 0, vistas: 0, candidatas: 0, nuevasOActualizadas: 0, codigos: [], omitidasPorCerradas: 0 };
  if (enModoPruebas()) { resumen.aviso = 'Modo pruebas: no se sincroniza con Obuma.'; return resumen; }
  const nuestras = await licitacionesOfertadas(CLIENTE_ICA);   // Obuma es solo de Grupo ICA (Inversiones Claro)
  // El cron (sin soloCodigo) no gasta consultas de Obuma en compras ya Cerradas, Pagadas o Canceladas (tope diario por método de la API).
  // Esas se actualizan solo con el botón «Sincronizar con Obuma ahora» de su negocio, que sí pasa soloCodigo.
  if (!soloCodigo) {
    for (const c of await codigosConCompraTerminada()) if (nuestras.delete(c)) resumen.omitidasPorCerradas++;
  }
  if (nuestras.size === 0) return resumen;
  const codigos = [...nuestras.keys()];
  // Primero el código exacto: la readjudicación puede tener su propio negocio.
  const codigoEn = (texto: string | null | undefined): string | undefined =>
    codigos.find(cod => mencionaCodigo(texto || '', cod)) || codigos.find(cod => mencionaLicitacion(texto || '', cod));
  // Facturas anuladas con nota de crédito: se revisan siempre (la NC llega después de la factura, aunque la OC ya no esté entre las últimas páginas).
  // Sin soloCodigo solo las de las licitaciones que siguen abiertas (así se evita bajar todo compras.list por nada).
  const revisarNotasDeCredito = async () => {
    if (rapido) return;   // baja todas las facturas (~18 consultas): queda para las otras pasadas
    if (!soloCodigo) {
      if (Date.now() - ultimaRevisionNc < NC_CADA_MS) return;
      ultimaRevisionNc = Date.now();
    } else if (!desde && !(await tocaAhora(`nc:${[soloCodigo].flat().join(',')}`.slice(0, 100), NC_CADA_MS))) return;
    try { for (const c of await marcarFacturasConNotaCredito(soloCodigo ?? codigos)) if (!resumen.codigos.includes(c)) resumen.codigos.push(c); }
    catch (err) { console.warn('[obuma-compras] no se pudieron revisar las notas de crédito:', String(err).slice(0, 150)); }
  };

  // Segundo camino de cruce: el CENTRO DE COSTO del proyecto. En Obuma quien arma la OC a veces no escribe
  // el código de la licitación en la referencia (caso 759-21-LE26: «PR-190 ADQUISICION DE EQUIPOS…»), pero
  // la OC sí queda en el centro de costo del Proyecto, y el Proyecto lleva el código en su Referencia.
  // centro de costo → código de licitación. Si falla, el cruce sigue solo por referencia, como antes.
  const centroACodigo = new Map<string, string>();
  const centrosConProyecto = new Set<string>();   // centros de costo que pertenecen a un Proyecto real de Obuma
  let hayCentros = false;   // sin este cruce no se desenlaza nada: una OC podría pertenecer solo por su centro de costo
  try {
    const [{ datos: proyectos }, centros] = await Promise.all([proyectosExtCompleto(), centrosDeCostoCompleto()]);
    for (const p of proyectos) {
      const cod = codigoEn(p.proyecto_referencia) || codigoEn(p.proyecto_nombre);
      if (!cod) continue;
      for (const ce of centros) if (ce.relProyectoId === p.proyecto_id) centroACodigo.set(ce.id, cod);
    }
    hayCentros = proyectos.length > 0 && centros.length > 0;
    for (const ce of centros) if (ce.relProyectoId) centrosConProyecto.add(ce.id);
  } catch (err) {
    console.warn('[obuma-compras] cruce por centro de costo no disponible:', String(err).slice(0, 150));
  }
  const codigoDe = (c: ObumaCompraOc): string | null =>
    codigoEn(c.compra_oc_referencia)
    // Al enlazar la factura, Obuma a veces reemplaza la referencia por la del proyecto («PR-199CONSTITUCI», OC 4045): el código queda en la observación.
    || codigoEn(c.compra_oc_observacion)
    || centroACodigo.get(String(c.compra_oc_centro_costo)) || null;

  const candidatas: ObumaCompraOc[] = [];
  const leidas = new Map<string, ObumaCompraOc>();
  let errorListado: string | null = null;
  let errorDetalle: string | null = null;
  const ocSinLineas: string[] = [];
  const ocSinFacturas: string[] = [];
  const ingreso = (c: ObumaCompraOc) => String(c.compra_oc_fecha_ingreso || '').slice(0, 10);
  for (let page = 1; page <= (desde ? 10 : paginas); page++) {
    let lote: ObumaCompraOc[];
    try {
      const r = await listarComprasOc({ limit: LIMITE_POR_PAGINA, page });
      lote = r.data || [];
    } catch (err) {
      console.warn(`[obuma-compras] página ${page} falló:`, String(err).slice(0, 150));
      errorListado = String(err);
      resumen.aviso = avisoLecturaObuma(errorListado, [], [], null);
      break;
    }
    resumen.paginasBarridas++;
    if (lote.length === 0) break;
    resumen.vistas += lote.length;
    for (const c of lote) {
      leidas.set(String(c.compra_oc_id), c);
      const cod = codigoDe(c);
      if (cod && (!soloCodigo || (Array.isArray(soloCodigo) ? soloCodigo.includes(cod) : cod === soloCodigo))) candidatas.push(c);   // soloCodigo: sincronizar YA una sola licitación (botón de la pantalla)
    }
    if (desde && ingreso(lote[lote.length - 1]) < desde) break;
    await dormir(PAUSA_MS);
  }
  resumen.candidatas = candidatas.length;
  if (hayCentros) {
    const alcance = soloCodigo ? codigos.filter(c => (Array.isArray(soloCodigo) ? soloCodigo : [soloCodigo]).includes(c)) : codigos;
    if (alcance.length) {
      try { resumen.codigos.push(...await desenlazarOcSinCodigo(alcance, leidas, centroACodigo, !!soloCodigo && !pantalla, centrosConProyecto)); }
      catch (err) { console.warn('[obuma-compras] no se pudieron revisar las OC ya enlazadas:', String(err).slice(0, 150)); }
    }
  }
  if (candidatas.length === 0) { await revisarNotasDeCredito(); return resumen; }

  // Proveedor: se resuelve una vez por id y se cachea en memoria para esta corrida — varias
  // compras de la misma licitación casi siempre son del mismo proveedor.
  const proveedorCache = new Map<string, { rut: string | null; razonSocial: string | null }>();
  const resolverProveedor = async (id: string) => {
    if (!id || id === '0') return { rut: null, razonSocial: null };
    if (proveedorCache.has(id)) return proveedorCache.get(id)!;
    // Primero el catálogo propio (compras_proveedor guarda el id de Obuma): evita gastar consultas de la API de Obuma, que tiene tope diario
    // por método («Error 005… límite de consultas diario… proveedores.findById»). Cuando se agotaba, el RUT quedaba NULL y las OC hechas
    // directo en Obuma no se reconocían (387-55-LE26).
    try {
      const [loc] = await pool.query(`SELECT rut, nombre_empresa FROM compras_proveedor WHERE obuma_proveedor_id = ? AND rut IS NOT NULL AND rut <> '' LIMIT 1`, [id]) as any;
      if (loc[0]) {
        const datos = { rut: String(loc[0].rut), razonSocial: loc[0].nombre_empresa ? String(loc[0].nombre_empresa) : null };
        proveedorCache.set(id, datos);
        return datos;
      }
    } catch { /* sin catálogo local: se consulta a Obuma */ }
    try {
      const p = await proveedorPorId(id);
      const datos = { rut: p?.proveedor_rut || null, razonSocial: p?.proveedor_razon_social || null };
      proveedorCache.set(id, datos);
      return datos;
    } catch {
      return { rut: null, razonSocial: null };
    }
  };

  // Factura(s) real(es) — ver docs/migration-67-obuma-facturas.sql para el porqué. Solo cuando la
  // OC está facturada: `compra_oc_facturada_tipo_dcto` trae "tipo#folio" por cada documento
  // (varias, separadas por coma, si son varias facturas para la misma OC — probado en vivo).
  // El formato varía ("33#81" o "T33 # 7280216"): lo resuelve paresFacturaDeOc.
  const resolverFacturas = async (c: ObumaCompraOc, previas: FacturaObuma[]): Promise<FacturaObuma[]> => {
    const crudo = String(c.compra_oc_facturada_tipo_dcto || '').trim();
    if (!crudo) return [];
    const pares = paresFacturaDeOc(crudo);
    if (!pares.length) console.warn(`[obuma-compras] OC ${c.compra_oc_folio}: enlace de factura en formato desconocido "${crudo}" — queda sin factura.`);
    const facturas: FacturaObuma[] = [];
    for (const { tipoDcto, folioDte } of pares) {
      if (tipoDcto === TIPO_DOC_DIN) continue;   // DIN de importación: no es factura ni se busca en comprasDte (se lee del enlace al mostrar)
      const previa = previas.find(f => f.tipoDcto === tipoDcto && f.folioDte === folioDte);
      try {
        const r = await listarComprasDte({ tipo_dcto: tipoDcto, folio_dcto: folioDte });
        const dte = r.data?.[0];
        if (dte) {
          facturas.push(facturaAGuardar({
            tipoDcto, folioDte, dteId: dte.dte_id,
            total: num(dte.dte_total), iva: dte.dte_total_iva != null && dte.dte_total_iva !== '' ? num(dte.dte_total_iva) : null, fecha: dte.dte_fecha || null,
            proveedorRazonSocial: dte.dte_razonsocial_emisor || null, proveedorRut: dte.dte_rut_emisor || null,
            s3Link: dte.s3_link || null, relCompraId: dte.rel_compra_id && dte.rel_compra_id !== '0' ? String(dte.rel_compra_id) : null,
          }, previa)!);
        } else {
          console.warn(`[obuma-compras] OC ${c.compra_oc_folio}: Obuma no encontró la factura ${tipoDcto}#${folioDte} (enlace "${crudo}").`);
        }
      } catch (err) {
        console.warn(`[obuma-compras] factura ${tipoDcto}#${folioDte} de OC ${c.compra_oc_folio} falló:`, String(err).slice(0, 120));
        errorDetalle = String(err);
        const folio = String(c.compra_oc_folio || c.compra_oc_id);
        if (!ocSinFacturas.includes(folio)) ocSinFacturas.push(folio);
        const guardada = facturaAGuardar(undefined, previa);
        if (guardada) facturas.push(guardada);
      }
      await dormir(PAUSA_MS);
    }
    return facturas;
  };

  for (const c of candidatas) {
    // Las OC sin movimiento ya están en la base: no se vuelven a pedir. Un cambio solo en las líneas (SKU de la OC 4119) no mueve
    // ningún campo del listado: para eso está `desde` (releer desde una fecha).
    if (!desde || ingreso(c) < desde) {
      const [chk] = await pool.query(`SELECT items_json, facturas_json, proveedor_rut, raw_json FROM obuma_compras WHERE compra_oc_id = ? LIMIT 1`, [c.compra_oc_id]) as any;
      if (ocSinMovimiento(c, (chk as any[])[0]) || (rapido && ocYaLeida(c, (chk as any[])[0]))) { resumen.sinMovimiento = (resumen.sinMovimiento ?? 0) + 1; continue; }
    }
    const referencia = c.compra_oc_referencia || '';
    const licitacionCodigo = codigoDe(c);
    const negocio = licitacionCodigo ? nuestras.get(licitacionCodigo) : undefined;
    const proveedor = await resolverProveedor(c.rel_proveedor_id);

    let items: unknown = null;
    try {
      const r = await listarComprasOcItems({ folio_dcto: c.compra_oc_folio, limit: 200 });
      items = r.data || [];
    } catch (err) {
      console.warn(`[obuma-compras] ítems de OC ${c.compra_oc_folio} fallaron:`, String(err).slice(0, 120));
      errorDetalle = String(err);
      ocSinLineas.push(String(c.compra_oc_folio || c.compra_oc_id));
    }
    await dormir(PAUSA_MS);

    // Lo guardado antes: para no perder facturas si Obuma falla y para saber si algo cambió.
    const [prevRows] = await pool.query(`SELECT estado, neto, items_json, facturas_json FROM obuma_compras WHERE compra_oc_id = ? LIMIT 1`, [c.compra_oc_id]) as any;
    const prev = (prevRows as any[])[0];
    const facturas = await resolverFacturas(c, facturasDesdeJson(prev?.facturas_json ?? null));
    const folioOc = String(c.compra_oc_folio || c.compra_oc_id);
    const incompleta = ocSinLineas.includes(folioOc) || ocSinFacturas.includes(folioOc);

    // ¿Cambió algo que Compras use? (nueva, estado, neto, líneas o facturas). Solo esas licitaciones se re-sincronizan después.
    const cambio = !prev || String(prev.estado ?? '') !== String(c.compra_oc_estado ?? '')
      || num(prev.neto) !== num(c.compra_oc_neto)
      || String(prev.items_json ?? '') !== String(items ? JSON.stringify(items) : '')
      || String(prev.facturas_json ?? '') !== String(facturas.length ? JSON.stringify(facturas) : '');

    await pool.query(
      `INSERT INTO obuma_compras
         (compra_oc_id, folio, fecha_ingreso, referencia, licitacion_codigo, empresa_id,
          estado, centro_costo, subtotal, neto, iva, total,
          proveedor_id, proveedor_rut, proveedor_razon_social, items_json, facturas_json, raw_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         folio = VALUES(folio), fecha_ingreso = VALUES(fecha_ingreso),
         referencia = VALUES(referencia),
         licitacion_codigo = COALESCE(licitacion_codigo, VALUES(licitacion_codigo)),
         empresa_id = COALESCE(empresa_id, VALUES(empresa_id)),
         estado = VALUES(estado), centro_costo = VALUES(centro_costo),
         subtotal = VALUES(subtotal), neto = VALUES(neto), iva = VALUES(iva), total = VALUES(total),
         proveedor_id = VALUES(proveedor_id),
         proveedor_rut = COALESCE(VALUES(proveedor_rut), proveedor_rut),
         proveedor_razon_social = COALESCE(VALUES(proveedor_razon_social), proveedor_razon_social),
         items_json = COALESCE(VALUES(items_json), items_json), facturas_json = VALUES(facturas_json), raw_json = VALUES(raw_json)`,
      [
        c.compra_oc_id, c.compra_oc_folio || null, fechaMySQL(c.compra_oc_fecha_ingreso),
        referencia || null, licitacionCodigo, negocio?.empresa_id ?? null,
        c.compra_oc_estado || null, c.compra_oc_centro_costo || null,
        num(c.compra_oc_subtotal), num(c.compra_oc_neto), num(c.compra_oc_iva), num(c.compra_oc_total),
        c.rel_proveedor_id || null, proveedor.rut, proveedor.razonSocial,
        items ? JSON.stringify(items) : null,
        facturas.length ? JSON.stringify(facturas) : null,
        // Marcada como incompleta, el cron la vuelve a leer aunque Obuma no la haya movido (ver ocSinMovimiento).
        JSON.stringify({ ...c, leida_at: new Date().toISOString(), ...(incompleta ? { lectura_incompleta: 1 } : {}) }),
      ],
    );
    resumen.nuevasOActualizadas++;
    if (cambio && licitacionCodigo && !resumen.codigos.includes(licitacionCodigo)) resumen.codigos.push(licitacionCodigo);
  }

  await revisarNotasDeCredito();
  resumen.aviso = avisoLecturaObuma(errorListado, ocSinLineas, ocSinFacturas, errorDetalle);
  return resumen;
}

export interface ItemCompraObuma {
  descripcion: string; cantidad: number | null; precio: number | null; subtotal: number | null;
  // El producto del catálogo de Obuma al que apunta la línea (SKU ya creado por fuera de Licitank).
  productoId?: string | null; codigoComercial?: string | null;
  /** cod_id de la línea en Obuma y cuántas unidades cuentan para ESTE negocio (migration-184); null = todas. */
  lineaId?: string | null; cantidadNegocio?: number | null;
}
export interface CompraObumaFila {
  compraOcId: string;
  folio: string | null;
  fechaIngreso: string | null;
  referencia: string | null;
  estado: string | null;
  subtotal: number | null;
  neto: number | null;
  iva: number | null;
  total: number | null;
  proveedorRut: string | null;
  proveedorRazonSocial: string | null;
  /** Id del proveedor en Obuma (rel_proveedor_id). Siempre viene; el RUT a veces queda vacío cuando falla la consulta del proveedor. */
  proveedorObumaId: string | null;
  items: ItemCompraObuma[];
  facturas: FacturaObuma[];
  /** Neto de las unidades que NO son de este negocio (migration-184): ya está descontado de subtotal/neto/iva/total. */
  excluidoNeto: number;
  /** Total con IVA que dice Obuma, antes de descontar las unidades de otro uso (solo si excluidoNeto > 0). */
  totalOriginal: number | null;
  /** OC marcada como internacional en Obuma. */
  internacional: boolean;
  /** N° de la(s) declaración(es) de ingreso (DIN, documento 914) enlazadas a la OC; no son facturas. */
  din: string[];
}

/** Neto REAL de una compra: total − IVA. `neto` viene en 0 cuando la compra es EXENTA de IVA (caso real: la
 *  garantía de fiel cumplimiento de FINFAST, $75.867 exento) y entonces se perdía como si no costara nada. */
export function netoDeCompra(c: Pick<CompraObumaFila, 'neto' | 'total' | 'iva'>): number {
  if (c.total != null) return Math.round(c.total - (c.iva ?? 0));
  return Math.round(c.neto ?? 0);
}

/** ¿Es la OC de una garantía/boleta/póliza (no una compra de productos)? Todas sus líneas lo dicen. */
export function esOcDeGarantia(c: Pick<CompraObumaFila, 'items'>): boolean {
  return c.items.length > 0 && c.items.every(i => /garant[ií]a|boleta|p[oó]liza/i.test(i.descripcion));
}

function itemsDesdeJson(json: string | null): ItemCompraObuma[] {
  if (!json) return [];
  try {
    const arr = JSON.parse(json) as any[];
    return arr.map(it => ({
      descripcion: it.producto_nombre || it.producto_descripcion || '',
      cantidad: num(it.cantidad), precio: num(it.precio), subtotal: num(it.subtotal),
      productoId: it.producto_id && String(it.producto_id) !== '0' ? String(it.producto_id) : null,
      codigoComercial: it.codigo_comercial ? String(it.codigo_comercial) : null,
      lineaId: it.cod_id != null && String(it.cod_id) !== '' ? String(it.cod_id) : null,
    }));
  } catch { return []; }
}

function facturasDesdeJson(json: string | null): FacturaObuma[] {
  if (!json) return [];
  try { return JSON.parse(json) as FacturaObuma[]; } catch { return []; }
}

/** Compras de Obuma ya guardadas para una licitación — no llama a la API, lee de obuma_compras. */
function datosImportacionDesdeRaw(raw: unknown): { internacional: boolean; din: string[] } {
  try {
    const o = JSON.parse(String(raw ?? ''));
    return { internacional: String(o?.compra_oc_internacional) === '1', din: dinesDeOc(o?.compra_oc_facturada_tipo_dcto) };
  } catch { return { internacional: false, din: [] }; }
}

/** Facturas que una persona asignó a mano a cada OC desde «Facturas recibidas» (tabla factura_recibida_oc, migration-225).
 *  Obuma es la cuenta de Grupo ICA (cliente 1), igual que la copia obuma_registro. Sin la tabla, no hay asignadas y no se cae. */
async function facturasAsignadasPorOc(folios: string[]): Promise<Map<string, FacturaObuma[]>> {
  const mapa = new Map<string, FacturaObuma[]>();
  if (!folios.length) return mapa;
  const [filas] = await pool.query(
    `SELECT a.oc_folio, d.obuma_id, d.tipo_dcto, d.folio, DATE_FORMAT(d.fecha, '%Y-%m-%d') AS fecha, d.total, d.iva, d.contraparte_nombre, d.contraparte_rut, d.raw_json
       FROM factura_recibida_oc a JOIN obuma_registro d ON d.cliente_id = a.cliente_id AND d.entidad = 'compra_dte' AND d.obuma_id = a.dte_id
      WHERE a.cliente_id = 1 AND a.oc_folio IN (?)`, [folios]).catch(() => [[]]) as any;
  for (const r of filas as any[]) {
    let s3: string | null = null; let relCompra: string | null = null;
    try { const o = JSON.parse(String(r.raw_json)); s3 = o?.s3_link ? String(o.s3_link) : null; relCompra = o?.rel_compra_id && Number(o.rel_compra_id) > 0 ? String(o.rel_compra_id) : null; } catch { /* sin XML */ }
    const f: FacturaObuma = {
      tipoDcto: String(r.tipo_dcto ?? '33'), folioDte: String(r.folio), dteId: String(r.obuma_id), total: r.total != null ? Number(r.total) : null,
      fecha: r.fecha, iva: r.iva != null ? Number(r.iva) : null, proveedorRazonSocial: r.contraparte_nombre, proveedorRut: r.contraparte_rut, s3Link: s3, relCompraId: relCompra,
    };
    mapa.set(String(r.oc_folio), [...(mapa.get(String(r.oc_folio)) ?? []), f]);
  }
  return mapa;
}

/** Suma las facturas asignadas a mano a las que Obuma ya enlazó a la OC (sin repetir la misma factura). */
function sumarAsignadas(propias: FacturaObuma[], asignadas: FacturaObuma[] | undefined): FacturaObuma[] {
  if (!asignadas?.length) return propias;
  const hay = new Set(propias.map(f => `${f.tipoDcto}#${f.folioDte}`));
  return [...propias, ...asignadas.filter(f => !hay.has(`${f.tipoDcto}#${f.folioDte}`))];
}

export async function comprasObumaDeLicitacion(codigo: string): Promise<CompraObumaFila[]> {
  const [rows] = await pool.query(
    `SELECT * FROM obuma_compras WHERE licitacion_codigo = ? ORDER BY fecha_ingreso DESC`,
    [codigo],
  ) as any[];
  const ajustes = await ajustesDeLicitacion(codigo);
  return (rows as any[]).map(r => {
    const fila: CompraObumaFila = {
      compraOcId: r.compra_oc_id,
      folio: r.folio,
      fechaIngreso: r.fecha_ingreso,
      referencia: r.referencia,
      estado: r.estado,
      subtotal: r.subtotal != null ? Number(r.subtotal) : null,
      neto: r.neto != null ? Number(r.neto) : null,
      iva: r.iva != null ? Number(r.iva) : null,
      total: r.total != null ? Number(r.total) : null,
      proveedorRut: r.proveedor_rut,
      proveedorRazonSocial: r.proveedor_razon_social,
      proveedorObumaId: r.proveedor_id != null ? String(r.proveedor_id) : null,
      items: itemsDesdeJson(r.items_json),
      facturas: facturasDesdeJson(r.facturas_json),
      excluidoNeto: 0, totalOriginal: null,
      ...datosImportacionDesdeRaw(r.raw_json),
    };
    return ajustes.size ? descontarUnidadesAjenas(fila, ajustes) : fila;
  });
}

/** Descuenta de la OC las unidades que el equipo marcó como «no son de este negocio» (migration-184). Deja el IVA proporcional:
 *  una OC exenta (iva 0) descuenta el neto tal cual; una con IVA descuenta también su 19 %. */
export function descontarUnidadesAjenas(c: CompraObumaFila, ajustes: Map<string, AjusteLineaOc>): CompraObumaFila {
  let excluido = 0;
  const items = c.items.map(it => {
    const aj = it.lineaId ? ajustes.get(claveLineaOc(c.compraOcId, it.lineaId)) : undefined;
    if (!aj || !it.cantidad || it.precio == null) return it;
    const mias = Math.min(Math.max(aj.cantidadNegocio, 0), it.cantidad);
    excluido += (it.cantidad - mias) * it.precio;
    return { ...it, cantidadNegocio: mias };
  });
  if (excluido <= 0) return c;
  const conIva = (c.iva ?? 0) > 0;
  return {
    ...c, items, excluidoNeto: Math.round(excluido), totalOriginal: c.total,
    subtotal: c.subtotal != null && conIva ? c.subtotal - excluido : c.subtotal,
    neto: c.neto != null && conIva ? c.neto - excluido : c.neto,
    iva: c.iva != null && conIva ? c.iva - excluido * 0.19 : c.iva,
    total: c.total != null ? c.total - excluido * (conIva ? 1.19 : 1) : null,
  };
}
