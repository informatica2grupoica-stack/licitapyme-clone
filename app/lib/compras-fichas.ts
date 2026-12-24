// app/lib/compras-fichas.ts
// FICHAS TÉCNICAS EN COMPRAS: «¿lo que vamos a comprar cumple lo que piden las bases?». Reusa el motor del Auditor
// (Lector → opción de la línea → comparador técnico v3.0, una llamada por línea) y le agrega lo que faltaba para
// trabajar con MUCHAS fichas juntas: el RUTEO AUTOMÁTICO. Se suben N fichas sin decir de qué son y el sistema
//   1) lee cada una (Lector, una sola vez por documento) y saca marca / modelo / producto,
//   2) decide a qué producto (línea) corresponde — primero por código (palabras, modelo, cantidad) y lo dudoso lo
//      resuelve la IA en UNA llamada por documento; solo asigna sola con confianza ALTA, lo demás queda «por confirmar»,
//   3) decide de qué PROVEEDOR es: el modelo aparece en el texto de una cotización, o es el único proveedor cotizado
//      para ese producto; si hay varios y nada decide, queda para elegir (nunca se adivina),
//   4) la deja como respaldo `ficha_tecnica` de una opción (producto + proveedor) del Auditor.
// Comparar es una acción aparte (una llamada de IA por producto, compara a todos sus proveedores juntos).
//
// INDEPENDIENTE DEL AUDITOR: Compras tiene sus propias fichas. Las opciones de Compras viven en las mismas tablas del motor
// pero en un ESPACIO PROPIO (`fila_id = 'cmp:<línea>'`): el Auditor no las ve en su pantalla ni las mezcla en sus comparaciones,
// y este panel no lee nada del Auditor (ni sus opciones, ni sus fichas, ni sus resultados). Solo se comparte el motor y los
// requisitos de las bases.
export const ESPACIO = 'cmp:';
const filaCmp = (filaId: string) => `${ESPACIO}${filaId}`;
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { cargarEstadoCosteo, lineasAuditables, type Actor } from '@/app/lib/auditor-opciones';
import { verificarLineaV3, ultimasCorridasV3, ultimasCorridasBuenasV3, confirmacionesTecnicas, ultimasSegundasPasadasV3, estadoTecnicoV3 } from '@/app/lib/auditor-comparador-v3';
import { leerYGuardarDocumento, extraccionPorId, extraccionesPorIds } from '@/app/lib/auditor-lector';
import { normalizarExtraccion, emparejarProductos, coincidenciaIdentidad, puntuar, type ProductoNormalizado } from '@/app/lib/auditor-opciones-core';
import { sugerirLineas } from '@/app/lib/auditor-sugerir-linea';
import { compartirEnVuelo } from '@/app/lib/en-vuelo';
import { memoriaDelNegocio } from '@/app/lib/memoria-equipo';
import { lineaPorMemoria, precedentesDe, textoPrecedente } from '@/app/lib/memoria-equipo-core';
import { destinosPorCotizacion, PARECIDO_CON_IA } from '@/app/lib/fichas-por-cotizacion-core';
import { ofertasDelNegocio } from '@/app/lib/fichas-por-cotizacion';
import { respuestaCorta, type RespuestaCorta } from '@/app/lib/respuesta-corta-core';
import { requisitosDeLinea, requisitosDelProducto } from '@/app/lib/auditor-tecnico-v2';
import type { RequisitoHeredado } from '@/app/lib/auditor-tecnico-v2-core';
import { listarCotizaciones, type CotizacionFila } from '@/app/lib/compras-auditor';
import { listarProductosCompra, type ProductoCompra } from '@/app/lib/compras';
import type { LineaCosteo } from '@/app/lib/auditor-compras-core';
import { productoTraeEspecificaciones, destinoDeProducto } from '@/app/lib/compras-cotizacion-specs-core';
import { motivoLegible } from '@/app/lib/comparador-respaldo-core';
import { mismoProveedor } from '@/app/lib/auditor-proveedor';
import { sugerirExigenciaFicha, normalizarExigencia, veredictoFicha, type ExigenciaFicha } from '@/app/lib/compras-exigencia-ficha';

const norm = (s: string | null | undefined) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');

// ── ¿Es de verdad una ficha técnica de un producto identificable? ───────────────────────────────────
/** Una ficha de fabricante dice QUÉ producto es: marca, o un modelo con letras (no solo «55"»). La propuesta técnica de la oferta
 *  («Televisor 55", 4K…») describe lo pedido, no un producto real, y no sirve para comparar. */
export function identificable(p: { marca?: string | null; modelo?: string | null; sku?: string | null }): boolean {
  if (norm(p.marca).length >= 2) return true;
  const m = norm(p.modelo);
  if (m.length >= 4 && /[a-z]/.test(m)) return true;
  return norm(p.sku).length >= 4;
}

/** El Lector clasifica el documento: una cotización / presupuesto / factura sirve para el PRECIO, no para juzgar el producto. */
export function esDocumentoComercial(tipo: string | null | undefined): boolean {
  return /cotiz|presupuesto|proforma|factura|orden de compra|boleta|nota de venta/i.test(tipo || '');
}

/** Un Excel/Word de ficha con una hoja de «condiciones comerciales» (pago, entrega, validez) sale clasificado como cotización aunque NINGÚN producto traiga precio:
 *  sin precios no sirve para el paso 2 y sí describe productos identificables, así que se trata como ficha (probado con 15_polainas_y_piola, 3-nov-2026). */
export function esSoloComercial(tipo: string | null | undefined, productos: ProductoNormalizado[]): boolean {
  if (!esDocumentoComercial(tipo)) return false;
  const sinPrecios = productos.length > 0 && productos.every(p => p.precio == null && p.preciosMultiples.length === 0);
  return !(sinPrecios && productos.every(identificable));
}

// ── Producto de Compras ↔ línea del costeo (mismo criterio que costeadoDeProducto) ─────────────────
export function lineaDeProducto(prod: ProductoCompra, lineas: LineaCosteo[]): LineaCosteo | null {
  if (prod.productoPadreId != null || prod.esServicio) return null;   // servicio: sin línea del costeo. Parte que se compra aparte: la fila de su línea es la del producto
  if (prod.correlativo != null) {
    const porNum = lineas.filter(l => l.lineaReal === prod.correlativo);
    if (porNum.length === 1) return porNum[0];
  }
  const d = (x: string) => x.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80);
  return lineas.find(l => d(l.detalle) === d(String(prod.descripcion))) ?? null;
}
/** Producto SIN línea del costeo (creado a mano, parte que se compra aparte, producto del acta que el costeo agrupó…): sus fichas cuelgan de un id
 *  propio `prod:<id>` dentro del espacio de Compras, en vez de la línea. Los servicios (flete, armado) no son productos de las bases: sin ficha. */
export const filaDeProductoSinLinea = (productoId: number) => `prod:${productoId}`;
export const esFilaSinLinea = (filaId: string) => /^prod:\d+$/.test(filaId);
export function filaDeProducto(prod: ProductoCompra, lineas: LineaCosteo[]): string | null {
  const l = lineaDeProducto(prod, lineas);
  if (l) return l.id;
  return prod.esServicio ? null : filaDeProductoSinLinea(prod.id);
}
/** Número de línea del informe de viabilidad para buscar los requisitos de las bases. Sin línea del costeo se usa el correlativo del acta
 *  (una parte que se compra aparte no tiene: sus requisitos no se adivinan). */
export const lineaRealDe = (prod: ProductoCompra, lineas: LineaCosteo[]): number | null =>
  lineaDeProducto(prod, lineas)?.lineaReal ?? (prod.productoPadreId == null && !prod.esServicio ? prod.correlativo : null);

// Se cruza contra TODAS las líneas: con varias líneas del costeo bajo el mismo ítem (correlativo repetido) el número no decide y manda la
// descripción; mirando una sola línea, «L1» valía para cualquier producto (la ficha de los fonos caía en el pantalón cargo).
export const productoDeLinea = (linea: LineaCosteo, productos: ProductoCompra[], lineas: LineaCosteo[]): ProductoCompra | null =>
  productos.find(p => lineaDeProducto(p, lineas)?.id === linea.id) ?? null;

/** Lo que dice la ficha del producto (color, material, norma…) para que la IA que decide la línea no dependa solo del nombre: «Parka VF-P500» sola no dice que es amarilla con reflectante. */
export function resumenCaracteristicas(prod: { caracteristicas?: Array<{ nombre?: string; valor?: unknown }> } | undefined, maxChars = 320): string {
  const partes = (prod?.caracteristicas || []).filter(c => c.valor != null && String(c.valor).trim()).map(c => [c.nombre, c.valor].filter(x => x != null && String(x).trim()).join(': '));
  let out = '';
  for (const t of partes) { if ((out + t).length > maxChars) break; out += (out ? '; ' : '') + t; }
  return out ? ` — según la ficha: ${out}` : '';
}

// ── Proveedor de una ficha ─────────────────────────────────────────────────────────────────────────
export interface ProveedorElegido { proveedor: string | null; rut: string | null; confianza: 'alta' | 'media' | null; motivo: string; candidatos: string[] }

/** Entre los proveedores que cotizaron ESE producto: el que menciona el modelo en su cotización, o el único cotizado. */
export function proveedorDeFicha(ficha: { marca: string; modelo: string; sku: string }, cotizaciones: CotizacionFila[]): ProveedorElegido {
  const nombres = [...new Set(cotizaciones.map(c => c.proveedorNombre))];
  if (cotizaciones.length === 0) return { proveedor: null, rut: null, confianza: null, motivo: 'Nadie ha cotizado este producto todavía.', candidatos: [] };
  const claves = [norm(ficha.modelo), norm(ficha.sku)].filter(k => k.length >= 3);
  if (claves.length) {
    const mencionan = cotizaciones.filter(c => { const t = norm(c.descripcionLibre); return claves.some(k => t.includes(k)); });
    const prov = [...new Set(mencionan.map(c => c.proveedorNombre))];
    if (prov.length === 1) return { proveedor: prov[0], rut: mencionan[0].proveedorRut, confianza: 'alta', motivo: `El modelo ${ficha.modelo || ficha.sku} aparece en la cotización de ${prov[0]}.`, candidatos: nombres };
  }
  if (nombres.length === 1) return { proveedor: nombres[0], rut: cotizaciones[0].proveedorRut, confianza: 'media', motivo: `${nombres[0]} es el único proveedor cotizado para este producto.`, candidatos: nombres };
  return { proveedor: null, rut: null, confianza: null, motivo: 'Hay varios proveedores cotizados y ninguna cotización menciona el modelo: elige cuál es.', candidatos: nombres };
}

// ── Estado de lo ya asignado / pendiente ───────────────────────────────────────────────────────────
async function productosYaAsignados(negocioId: number, extraccionId: number): Promise<Set<number>> {
  const [rows] = await pool.query(
    `SELECT r.producto_idx FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id
      WHERE r.extraccion_id = ? AND r.tipo = 'ficha_tecnica' AND r.vigente = 1 AND o.estado <> 'descartada' AND o.negocio_id = ? AND o.fila_id LIKE 'cmp:%'`, [extraccionId, negocioId]) as any;
  return new Set((rows as any[]).map(r => Number(r.producto_idx)));
}

async function guardarSugerencia(negocioId: number, extraccionId: number, idx: number, filaId: string | null, item: number | null, confianza: string, motivo: string) {
  await pool.query(
    `INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, 0, 'sugerencia_linea', 'asistente', ?, ?)`,
    [negocioId, JSON.stringify({ extraccionId, idx, filaId, item, confianza, motivo, ficha: true }), ahoraChileSQL()]).catch(() => {});
}

/** Marca un documento como «ficha que pasó por Compras»: solo esas aparecen en el panel de Compras (el Auditor lee muchos documentos más). */
async function marcarFichaCompras(negocioId: number, extraccionId: number) {
  const [ya] = await pool.query(`SELECT id FROM auditor_evento WHERE negocio_id = ? AND tipo = 'ficha_compras' AND detalle = ? LIMIT 1`, [negocioId, String(extraccionId)]) as any;
  if ((ya as any[]).length) return;
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, 0, 'ficha_compras', 'asistente', ?, ?)`, [negocioId, String(extraccionId), ahoraChileSQL()]).catch(() => {});
}

// ── Asignar un producto de una ficha a un producto de Compras (+ proveedor) ─────────────────────────
export interface ResultadoAsignacion { ok: boolean; opcionId?: number; proveedor: string | null; motivoProveedor: string; candidatosProveedor: string[]; error?: string;
  /** La ficha no trae marca ni modelo: la persona debe confirmar y reenviar con `sinMarca`. */
  confirmarSinMarca?: boolean }

async function opcionParaFicha(negocioId: number, filaId: string, p: ProductoNormalizado, proveedor: string | null, rut: string | null, actor: Actor): Promise<number> {
  const [existentes] = await pool.query(
    `SELECT id, marca, modelo, sku_proveedor, proveedor_razon_social FROM auditor_opcion WHERE negocio_id = ? AND fila_id = ? AND estado NOT IN ('descartada','en_aprobacion','aprobada')`,
    [negocioId, filaCmp(filaId)]) as any;
  // Sin marca, el «modelo» es solo el nombre genérico («Frazada polar» vs «Frazada polar económica»): el parecido no basta,
  // tiene que ser el mismo nombre. Antes dos fichas distintas sin marca caían en la misma opción (QA 13-nov, F3 + F5).
  const norm = (x: unknown) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const mismas = (existentes as any[]).filter(o => (!p.marca && !o.marca)
    ? norm(o.modelo) === norm(p.modelo) && !!norm(p.modelo)
    : coincidenciaIdentidad({ marca: o.marca, modelo: o.modelo, sku: o.sku_proveedor }, p) === 'coincide');
  const prov = (proveedor || '').trim().toLowerCase();
  // La misma marca/modelo del mismo proveedor, o la que todavía no tenía proveedor (se le pone): nunca se duplica la opción.
  const elegida = mismas.find(o => (o.proveedor_razon_social || '').trim().toLowerCase() === prov && prov)
    ?? (prov ? mismas.find(o => !(o.proveedor_razon_social || '').trim()) : mismas[0]);
  const ahora = ahoraChileSQL();
  if (elegida) {
    if (prov && !(elegida.proveedor_razon_social || '').trim()) {
      await pool.query(`UPDATE auditor_opcion SET proveedor_razon_social = ?, proveedor_rut = COALESCE(proveedor_rut, ?), actualizado_at = ? WHERE id = ?`, [proveedor, rut, ahora, elegida.id]);
    }
    return elegida.id as number;
  }
  if (!p.marca && !p.modelo) throw new Error('La ficha no dice la marca ni el modelo del producto: no se puede identificar.');
  const [ins] = await pool.query(
    `INSERT INTO auditor_opcion (negocio_id, fila_id, marca, modelo, version_producto, sku_proveedor, proveedor_razon_social, proveedor_rut, via, estado, origen, creado_por, creado_por_nombre, creado_at, actualizado_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completa', 'tanteo', 'compras', ?, ?, ?, ?)`,
    [negocioId, filaCmp(filaId), (p.marca || '').slice(0, 120) || null, (p.modelo || '').slice(0, 160) || null, p.version || null, (p.sku || '').slice(0, 120) || null,
      proveedor ? proveedor.slice(0, 200) : null, rut, actor.id, actor.nombre, ahora, ahora]) as any;
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'opcion_creada', 'asistente', ?, ?)`,
    [negocioId, ins.insertId, `Opción creada desde una ficha técnica (Compras) por ${actor.nombre}`, ahora]).catch(() => {});
  return ins.insertId as number;
}

/** Deja la ficha como respaldo `ficha_tecnica` de la opción de Compras. Una ficha no trae precio: nunca sostiene el costo. */
async function agregarFichaCompras(p: { negocioId: number; opcionId: number; extraccionId: number; url: string; nombre: string; producto: ProductoNormalizado; actor: Actor }): Promise<void> {
  const { negocioId, opcionId, extraccionId, url, nombre, producto, actor } = p;
  const [ya] = await pool.query(`SELECT id FROM auditor_respaldo WHERE opcion_id = ? AND tipo = 'ficha_tecnica' AND documento_url = ? AND producto_idx = ? AND vigente = 1`, [opcionId, url, producto.idx]) as any;
  if ((ya as any[]).length) return;
  const ahora = ahoraChileSQL();
  await pool.query(
    `INSERT INTO auditor_respaldo (opcion_id, negocio_id, tipo, url, documento_url, documento_nombre, precio_declarado, precio_iva, vigente, sostiene_costo,
       origen, cargado_por, cargado_por_nombre, cargado_at, extraccion_id, producto_idx)
     VALUES (?, ?, 'ficha_tecnica', NULL, ?, ?, NULL, 'no_declarado', 1, 0, 'compras', ?, ?, ?, ?, ?)`,
    [opcionId, negocioId, url, nombre.slice(0, 300), actor.id, actor.nombre, ahora, extraccionId, producto.idx]);
  await pool.query(
    `UPDATE auditor_opcion SET marca = COALESCE(NULLIF(marca, ''), ?), modelo = COALESCE(NULLIF(modelo, ''), ?), version_producto = COALESCE(NULLIF(version_producto, ''), ?),
       sku_proveedor = COALESCE(NULLIF(sku_proveedor, ''), ?), actualizado_at = ? WHERE id = ?`,
    [producto.marca || null, producto.modelo || null, producto.version || null, producto.sku || null, ahora, opcionId]);
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'documento_nuevo', 'lector', ?, ?)`,
    [negocioId, opcionId, `Ficha técnica (Compras): ${nombre}`, ahora]).catch(() => {});
}

export async function asignarProductoDeFicha(params: {
  negocioId: number; extraccionId: number; productoIdx: number; filaId: string; proveedor?: string | null; actor: Actor;
  /** La persona confirma que es una ficha aunque no traiga marca ni modelo (muebles a medida, normados…): el nombre del producto hace de identidad. */
  sinMarca?: boolean;
  /** El documento es una cotización cuyo proveedor no se pudo leer: la ficha queda SIN proveedor (no se adivina el único cotizado). */
  proveedorDesconocido?: boolean;
}): Promise<ResultadoAsignacion> {
  const { negocioId, extraccionId, productoIdx, filaId, actor } = params;
  const ex = await extraccionPorId(extraccionId);
  if (!ex?.data || !ex.documentoUrl) return { ok: false, proveedor: null, motivoProveedor: '', candidatosProveedor: [], error: 'La ficha no existe o no se pudo leer.' };
  let p = normalizarExtraccion(ex.data).find(x => x.idx === productoIdx);
  if (!p) return { ok: false, proveedor: null, motivoProveedor: '', candidatosProveedor: [], error: 'Ese producto no está en la ficha.' };
  if (!identificable(p) && params.sinMarca) p = { ...p, modelo: (p.modelo || p.nombre).slice(0, 160) };
  if (!identificable(p)) return { ok: false, proveedor: null, motivoProveedor: '', candidatosProveedor: [], error: 'Este documento no trae la marca ni un modelo identificable: no es una ficha de un producto real (¿es la propuesta técnica?).' };
  // Identificable solo por SKU/código, sin marca ni modelo: se avisa y, si la persona confirma, el nombre hace de modelo.
  if (!p.marca && !p.modelo) {
    if (!params.sinMarca) return { ok: false, proveedor: null, motivoProveedor: '', candidatosProveedor: [], confirmarSinMarca: true, error: 'La ficha no dice la marca ni el modelo del producto.' };
    p = { ...p, modelo: (p.nombre || p.sku || 'Sin modelo').slice(0, 160) };
  }
  const lineas = lineasAuditables(await cargarEstadoCosteo(negocioId));
  const sinLinea = esFilaSinLinea(filaId);
  const linea = sinLinea ? null : lineas.find(l => l.id === filaId);
  if (!linea && !sinLinea) return { ok: false, proveedor: null, motivoProveedor: '', candidatosProveedor: [], error: 'Ese producto no existe en este negocio.' };

  const [productos, cotizaciones] = await Promise.all([listarProductosCompra(negocioId), listarCotizaciones(negocioId)]);
  const prodCompra = linea ? productoDeLinea(linea, productos, lineas) : (productos.find(x => filaDeProductoSinLinea(x.id) === filaId && !x.esServicio) ?? null);
  if (sinLinea && !prodCompra) return { ok: false, proveedor: null, motivoProveedor: '', candidatosProveedor: [], error: 'Ese producto no existe en este negocio o es un servicio (no lleva ficha técnica).' };
  const cubren = prodCompra ? cotizaciones.filter(c => c.items.some(i => i.productoId === prodCompra.id && i.precioUnitario != null)) : [];
  let prov: ProveedorElegido;
  if (params.proveedor?.trim()) {
    const c = cubren.find(x => x.proveedorNombre === params.proveedor!.trim()) ?? cotizaciones.find(x => x.proveedorNombre === params.proveedor!.trim());
    prov = { proveedor: params.proveedor.trim(), rut: c?.proveedorRut ?? null, confianza: 'alta', motivo: 'Elegido a mano.', candidatos: [...new Set(cubren.map(x => x.proveedorNombre))] };
  } else if (params.proveedorDesconocido) prov = { proveedor: null, rut: null, confianza: null, motivo: "El proveedor de la cotización no se pudo leer: elige el proveedor de esta ficha.", candidatos: [...new Set(cubren.map(x => x.proveedorNombre))] };
  else prov = proveedorDeFicha(p, cubren);

  try {
    const opcionId = await opcionParaFicha(negocioId, filaId, p, prov.proveedor, prov.rut, actor);
    await agregarFichaCompras({ negocioId, opcionId, extraccionId, url: ex.documentoUrl, nombre: ex.documentoNombre || 'ficha', producto: p, actor });
    return { ok: true, opcionId, proveedor: prov.proveedor, motivoProveedor: prov.motivo, candidatosProveedor: prov.candidatos };
  } catch (e) {
    return { ok: false, proveedor: prov.proveedor, motivoProveedor: prov.motivo, candidatosProveedor: prov.candidatos, error: e instanceof Error ? e.message : String(e) };
  }
}

// ── UBICAR SOLO: la ficha va a los productos donde un proveedor cotizó ese modelo ─────────────────────────────
/** Asigna sin preguntar las fichas ya leídas cuyo modelo (o nombre) está en una cotización ya pareada, en TODOS los productos donde se cotizó. Sin IA.
 *  Corre al leer una ficha y después de cada pareo (la cotización puede llegar después que la ficha). Cada ficha se pone UNA vez en cada producto: si
 *  una persona la quita o la mueve, no vuelve sola. No toca productos aprobados o comprados. Asignar no aprueba: falta comparar con las bases. */
const ubicando = new Map<number, Promise<unknown>>();
export function ubicarFichas(negocioId: number, actor: Actor, soloExtraccion?: number): ReturnType<typeof ubicar> {
  // De a una por negocio: dos fichas a la vez (o una ficha y el pareo) crearían el mismo modelo dos veces.
  const turno = (ubicando.get(negocioId) ?? Promise.resolve()).catch(() => {}).then(() => ubicar(negocioId, actor, soloExtraccion));
  ubicando.set(negocioId, turno);
  void turno.catch(() => {}).finally(() => { if (ubicando.get(negocioId) === turno) ubicando.delete(negocioId); });
  return turno;
}
async function ubicar(negocioId: number, actor: Actor, soloExtraccion?: number): Promise<Array<{ extraccionId: number; idx: number; productoId: number; proveedor: string | null; opcionId: number; motivo: string }>> {
  const [rows] = await pool.query(`SELECT id, tipo, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo IN ('ficha_compras','sugerencia_linea','ficha_ubicada') ORDER BY id`, [negocioId]) as any;
  const evs = rows as Array<{ tipo: string; detalle: string }>;
  const ids = [...new Set(evs.filter(e => e.tipo === 'ficha_compras').map(e => Number(e.detalle)))].filter(id => !soloExtraccion || id === soloExtraccion);
  if (!ids.length) return [];
  const [ofertas, productos, estado, cotizaciones, lecturas, [resp], [quitadas]] = await Promise.all([
    ofertasDelNegocio(negocioId), listarProductosCompra(negocioId), cargarEstadoCosteo(negocioId), listarCotizaciones(negocioId), extraccionesPorIds(ids),
    pool.query(`SELECT r.extraccion_id, r.producto_idx, o.fila_id, EXISTS (SELECT 1 FROM auditor_evento e WHERE e.opcion_id = o.id AND e.tipo = 'opcion_movida') AS movida FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id WHERE o.negocio_id = ? AND r.tipo = 'ficha_tecnica' AND r.extraccion_id IN (?)`, [negocioId, ids]) as any,
    pool.query(`SELECT fila_id, marca, modelo, sku_proveedor FROM auditor_opcion WHERE negocio_id = ? AND fila_id LIKE 'cmp:%' AND estado = 'descartada' AND COALESCE(motivo_descarte, '') NOT LIKE 'Se eliminaron sus fichas%'`, [negocioId]) as any,
  ]);
  if (!ofertas.length) return [];
  const lineas = lineasAuditables(estado);
  const abiertos = new Map(productos.filter(p => !p.esServicio && ['PENDIENTE', 'COTIZANDO'].includes(p.subestado)).map(p => [p.id, filaDeProducto(p, lineas)]));
  const deProductosAbiertos = ofertas.filter(o => abiertos.get(o.productoId));
  const urlsDeCotizacion = new Set(cotizaciones.map(c => c.archivoUrl).filter(Boolean));
  // Lo que ya estuvo puesto alguna vez (aunque lo hayan quitado) y lo que ya se ubicó solo (aunque lo hayan movido).
  const vistas = new Set([...(resp as any[]).map(r => `${r.extraccion_id}:${r.producto_idx}:${r.fila_id}`), ...evs.filter(e => e.tipo === 'ficha_ubicada').map(e => e.detalle)]);
  // Una persona la cambió de producto: ya decidió dónde va, no se reparte a otros.
  const movidas = new Set((resp as any[]).filter(r => Number(r.movida)).map(r => `${r.extraccion_id}:${r.producto_idx}`));
  const sugerida = new Map<string, string>();
  for (const e of evs) if (e.tipo === 'sugerencia_linea') { try { const d = JSON.parse(e.detalle); if (d?.ficha && d.filaId) sugerida.set(`${d.extraccionId}:${d.idx}`, String(d.filaId)); } catch { /* evento mal formado */ } }

  const hechas: Awaited<ReturnType<typeof ubicar>> = [];
  for (const id of ids) {
    const ex = lecturas.get(id);
    if (!ex?.data || ex.error) continue;
    const prods = normalizarExtraccion(ex.data).filter(p => !p.esCargo);
    const esCotizacion = !!ex.documentoUrl && urlsDeCotizacion.has(ex.documentoUrl);
    if (!esCotizacion && esSoloComercial(ex.data.salida.documento?.tipo || '', prods)) continue;
    for (const p of prods) {
      if (movidas.has(`${id}:${p.idx}`) || (esCotizacion && !productoTraeEspecificaciones(ex.data.salida.productos?.[p.idx]))) continue;
      const ficha = { marca: p.marca, modelo: p.modelo, sku: p.sku, nombre: p.nombre, archivo: prods.length === 1 && !esCotizacion ? ex.documentoNombre ?? '' : '' };
      let destinos = destinosPorCotizacion(ficha, deProductosAbiertos);
      const propuesta = sugerida.get(`${id}:${p.idx}`);
      if (!destinos.length && propuesta) destinos = destinosPorCotizacion(ficha, deProductosAbiertos, PARECIDO_CON_IA).filter(d => abiertos.get(d.productoId) === propuesta);
      for (const d of destinos) {
        const fila = abiertos.get(d.productoId)!, clave = `${id}:${p.idx}:${filaCmp(fila)}`;
        if (vistas.has(clave) && !hechas.some(h => h.extraccionId === id && h.idx === p.idx && h.productoId === d.productoId)) continue;
        // Una persona ya quitó este modelo de este producto: no vuelve por otra ficha.
        if ((quitadas as any[]).some(q => q.fila_id === filaCmp(fila) && coincidenciaIdentidad({ marca: q.marca, modelo: q.modelo, sku: q.sku_proveedor }, p) === 'coincide')) continue;
        const r = await asignarProductoDeFicha({ negocioId, extraccionId: id, productoIdx: p.idx, filaId: fila, proveedor: d.proveedor, actor, sinMarca: true });
        if (!r.ok) continue;
        if (!vistas.has(clave)) await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'ficha_ubicada', 'asistente', ?, ?)`, [negocioId, r.opcionId, clave, ahoraChileSQL()]);
        vistas.add(clave);
        hechas.push({ extraccionId: id, idx: p.idx, productoId: d.productoId, proveedor: d.proveedor, opcionId: r.opcionId!, motivo: `${d.proveedor || 'Un proveedor'} cotizó ${d.clave === 'nombre' ? 'lo mismo' : `el modelo ${p.modelo || p.sku}`} para este producto.` });
      }
    }
  }
  return hechas;
}

// ── RUTEO: una ficha (PDF/imagen) → producto + proveedor ───────────────────────────────────────────
export interface ProductoRuteado {
  idx: number; nombre: string; marca: string; modelo: string;
  resultado: 'asignada' | 'por_confirmar' | 'sin_producto' | 'ya_asignada' | 'no_es_ficha' | 'sin_identificar' | 'error';
  productoCompraId?: number | null; productoNombre?: string; proveedor?: string | null; opcionId?: number;
  confianza?: string; motivo?: string; candidatosProveedor?: string[];
}
export interface ResultadoRuteo { documento: string; extraccionId: number | null; error: string | null; productos: ProductoRuteado[] }

/** Una coincidencia «media» se asigna sin preguntar solo si es de la CATEGORÍA de la línea y las demás líneas quedan claramente atrás
 *  (caso real #415: «Mesa plegable Calas» contra «Mesas plegables 2,5–3 m»). Si hay otra línea parecida, decide la IA / la persona. */
function ganaPorCategoria(prod: ProductoNormalizado, a: { filaId: string; puntaje: number; motivos: string[] }, lineas: Parameters<typeof puntuar>[1][]): boolean {
  if (a.puntaje < 0.55 || !a.motivos.some(m => m.startsWith('categoría'))) return false;
  if (a.motivos.some(m => m.startsWith('número distinto'))) return false;
  const otra = Math.max(0, ...lineas.filter(l => l.id !== a.filaId).map(l => puntuar(prod, l).puntaje));
  return a.puntaje - otra >= 0.25;
}

const corto = (s: string) => s.replace(/\s+/g, ' ').trim().split(' - ')[0].slice(0, 80);

/** `desdeCotizacion`: el documento ES una cotización ya registrada que además trae especificaciones técnicas. Sus productos con specs se
 *  tratan como ficha (con el proveedor de la cotización); los que solo traen descripción y precio quedan `no_es_ficha` (sirven para el precio). */
export interface OrigenCotizacionFicha { proveedor: string | null; rut: string | null }
export async function procesarFicha(params: { negocioId: number; url: string; nombre: string; actor: Actor; desdeCotizacion?: OrigenCotizacionFicha }): Promise<ResultadoRuteo> {
  const { negocioId, url, nombre, actor, desdeCotizacion } = params;
  const vacio = (error: string, extraccionId: number | null = null): ResultadoRuteo => ({ documento: nombre, extraccionId, error, productos: [] });

  // 1) Leer UNA sola vez.
  const [previas] = await pool.query(`SELECT id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url = ? AND error IS NULL AND modo = 'completo' ORDER BY id DESC LIMIT 1`, [negocioId, url]) as any;
  let extraccionId: number;
  if ((previas as any[]).length) extraccionId = (previas as any[])[0].id;
  else {
    // Una lectura con IA tarda minutos: la lectura automática de la subida y el botón «Leer specs» del MISMO archivo comparten UNA sola
    // (en producción, 18-nov-2026, el mismo PDF se leyó 3 veces a la vez porque ninguna había terminado todavía).
    const lectura = await compartirEnVuelo(`lectura-ficha:${negocioId}:${url}`, () => leerYGuardarDocumento({ negocioId, url, nombre, modo: 'completo' }));
    if (!desdeCotizacion) await marcarFichaCompras(negocioId, lectura.id);   // una cotización solo se marca como ficha si algún producto trae specs (más abajo)
    if (lectura.error) return vacio(`No se pudo leer: ${lectura.error}`, lectura.id);
    extraccionId = lectura.id;
  }
  if (!desdeCotizacion) await marcarFichaCompras(negocioId, extraccionId);
  const ex = await extraccionPorId(extraccionId);
  if (!ex?.data) return vacio('La ficha se leyó pero quedó vacía.', extraccionId);
  let productos = normalizarExtraccion(ex.data).filter(p => !p.esCargo);
  if (productos.length === 0) return vacio('No encontré ningún producto en el documento (¿es una ficha legible?).', extraccionId);

  const tipoDoc = ex.data.salida.documento?.tipo || '';
  // Cotización con especificaciones: solo pasan los productos que traen características técnicas; el resto sirve para el precio y se informa.
  const sinSpecs: ProductoRuteado[] = [];
  if (desdeCotizacion) {
    const crudos = ex.data.salida.productos || [];
    const pasan = productos.filter(p => productoTraeEspecificaciones(crudos[p.idx]));
    for (const p of productos) if (!pasan.includes(p)) sinSpecs.push({ idx: p.idx, nombre: p.nombre, marca: p.marca, modelo: p.modelo, resultado: 'no_es_ficha', motivo: destinoDeProducto(crudos[p.idx]).motivo });
    if (pasan.length === 0) return { documento: nombre, extraccionId, error: null, productos: sinSpecs };
    productos = pasan;
    await marcarFichaCompras(negocioId, extraccionId);
  }
  // Un documento comercial (cotización, factura…) no es una ficha: sirve para el precio. Se informa y no se asigna.
  if (!desdeCotizacion && esSoloComercial(tipoDoc, productos)) {
    const quien = ex.data.salida.documento?.emisor ? ` de ${ex.data.salida.documento.emisor}` : '';
    return { documento: nombre, extraccionId, error: null, productos: productos.map(p => ({ idx: p.idx, nombre: p.nombre, marca: p.marca, modelo: p.modelo, resultado: 'no_es_ficha' as const, motivo: `Es ${tipoDoc.replace(/_/g, ' ').toLowerCase()}${quien}: sirve para el precio (paso 2), no para juzgar si el producto cumple. Sube la ficha técnica del producto.` })) };
  }

  const lineas = lineasAuditables(await cargarEstadoCosteo(negocioId));
  if (lineas.length === 0) return vacio('Este negocio no tiene un costeo con líneas: no hay a qué producto asignar la ficha.', extraccionId);
  const productosCompra = await listarProductosCompra(negocioId);
  const ubicarEsta = async () => (await ubicarFichas(negocioId, actor, extraccionId).catch(e => { console.warn('[compras-fichas] no se pudo ubicar por cotización:', String(e).slice(0, 200)); return []; }));
  const ubicadas = await ubicarEsta();
  const yaAsignados = await productosYaAsignados(negocioId, extraccionId);
  const sinIdentidad = new Set(desdeCotizacion ? [] : productos.filter(p => !identificable(p)).map(p => p.idx));   // cotización de un proveedor conocido: el nombre del producto hace de identidad

  const salida: ProductoRuteado[] = productos.map(p => ({ idx: p.idx, nombre: p.nombre, marca: p.marca, modelo: p.modelo, resultado: 'sin_producto' as const }));
  const de = (idx: number) => salida.find(s => s.idx === idx)!;
  const anotarUbicadas = (lista: typeof ubicadas) => { for (const u of lista) {
    const s = salida.find(x => x.idx === u.idx);
    if (!s || s.resultado === 'asignada') continue;
    const otros = new Set(lista.filter(x => x.idx === u.idx).map(x => x.productoId)).size - 1;
    Object.assign(s, { resultado: 'asignada', productoCompraId: u.productoId, productoNombre: corto(String(productosCompra.find(x => x.id === u.productoId)?.descripcion ?? '')), proveedor: u.proveedor, opcionId: u.opcionId, confianza: 'alta', motivo: `${u.motivo}${otros > 0 ? ` También quedó en ${otros} producto(s) más donde se cotizó.` : ''}` });
  } };
  anotarUbicadas(ubicadas);
  for (const p of productos) {
    if (de(p.idx).resultado === 'asignada') continue;
    if (yaAsignados.has(p.idx)) de(p.idx).resultado = 'ya_asignada';
    else if (sinIdentidad.has(p.idx)) { const s = de(p.idx); s.resultado = 'sin_identificar'; s.motivo = 'No trae marca ni un modelo identificable: puede ser una ficha sin marca (mueble o producto a medida) o la propuesta técnica. Queda abajo, en «por asignar», para que lo confirmes.'; }
  }
  const pendientes = productos.filter(p => !yaAsignados.has(p.idx) && !sinIdentidad.has(p.idx));

  // 2) ¿A qué línea? Primero por código (solo lo ALTO se asigna sin preguntar) …
  const decision = new Map<number, { filaId: string; confianza: 'alta' | 'media'; motivo: string }>();
  const { asignaciones, sinEmparejar } = emparejarProductos(pendientes, lineas, 0.5);
  const dudosos: number[] = [...sinEmparejar];
  for (const a of asignaciones) {
    if (a.confianza === 'alta') decision.set(a.productoIdx, { filaId: a.filaId, confianza: 'alta', motivo: `Coincide por ${a.motivos.join(', ')}.` });
    else if (ganaPorCategoria(productos.find(x => x.idx === a.productoIdx)!, a, lineas)) decision.set(a.productoIdx, { filaId: a.filaId, confianza: 'alta', motivo: `Es de la categoría de esa línea (${a.motivos.find(m => m.startsWith('categoría'))?.replace('categoría: ', '')}) y ninguna otra se le parece.` });
    else dudosos.push(a.productoIdx);
  }
  // … y lo dudoso lo resuelve la IA, UNA llamada por documento.
  if (dudosos.length) {
    try {
      const sug = await sugerirLineas(
        dudosos.map(idx => { const p = productos.find(x => x.idx === idx)!; return { idx, nombre: `${p.nombre || `${p.marca} ${p.modelo}`}${resumenCaracteristicas(ex.data!.salida.productos?.[idx])}`, precioNeto: null, cantidad: null, proveedor: '' }; }),
        lineas.map(l => ({ item: l.item, filaId: l.id, detalle: l.detalle, cantidad: l.cantidad, costoNeto: l.costoEstimadoNeto })), negocioId);
      for (const x of sug) {
        if (x.filaId && x.confianza === 'alta') decision.set(x.idx, { filaId: x.filaId, confianza: 'alta', motivo: x.motivo });
        else {
          const s = de(x.idx);
          s.resultado = x.filaId ? 'por_confirmar' : 'sin_producto';
          s.motivo = x.motivo;
          if (x.filaId) { s.productoCompraId = productoDeLinea(lineas.find(l => l.id === x.filaId)!, productosCompra, lineas)?.id ?? null; s.confianza = x.confianza; }
          await guardarSugerencia(negocioId, extraccionId, x.idx, x.filaId, x.item, x.confianza, x.motivo);
        }
      }
      // La IA propuso con duda, pero un proveedor cotizó algo de ese nombre para ese mismo producto: las dos señales coinciden.
      if (sug.some(x => x.filaId && x.confianza !== 'alta')) anotarUbicadas(await ubicarEsta());
    } catch (e) {
      for (const idx of dudosos) { const s = de(idx); s.resultado = 'sin_producto'; s.motivo = `No se pudo decidir con la IA (${(e instanceof Error ? e.message : String(e)).slice(0, 120)}): asígnala a mano.`; }
    }
  }

  // 3) Asignar lo decidido (proveedor + opción + ficha).
  for (const [idx, d] of decision) {
    const s = de(idx);
    const linea = lineas.find(l => l.id === d.filaId)!;
    const prod = productoDeLinea(linea, productosCompra, lineas);
    s.productoCompraId = prod?.id ?? null; s.productoNombre = prod ? corto(prod.descripcion) : corto(linea.detalle); s.confianza = d.confianza;
    const r = await asignarProductoDeFicha({ negocioId, extraccionId, productoIdx: idx, filaId: d.filaId, actor, proveedor: desdeCotizacion?.proveedor ?? undefined, sinMarca: !!desdeCotizacion, proveedorDesconocido: !!desdeCotizacion && !desdeCotizacion.proveedor });
    s.candidatosProveedor = r.candidatosProveedor;
    if (!r.ok) { s.resultado = 'error'; s.motivo = r.error; continue; }
    s.resultado = 'asignada'; s.opcionId = r.opcionId; s.proveedor = r.proveedor; s.motivo = `${d.motivo} ${r.motivoProveedor}`.trim();
  }
  return { documento: nombre, extraccionId, error: null, productos: [...salida, ...sinSpecs] };
}

// ── Cambiar el proveedor de una opción ─────────────────────────────────────────────────────────────
export async function cambiarProveedorDeOpcion(negocioId: number, opcionId: number, proveedor: string | null): Promise<void> {
  const [rows] = await pool.query(`SELECT id FROM auditor_opcion WHERE id = ? AND negocio_id = ?`, [opcionId, negocioId]) as any;
  if (!(rows as any[])[0]) throw new Error('La opción no existe en este negocio.');
  const cotizaciones = await listarCotizaciones(negocioId);
  const c = proveedor ? cotizaciones.find(x => x.proveedorNombre === proveedor) : null;
  await pool.query(`UPDATE auditor_opcion SET proveedor_razon_social = ?, proveedor_rut = ?, actualizado_at = ? WHERE id = ?`, [proveedor || null, c?.proveedorRut ?? null, ahoraChileSQL(), opcionId]);
}

// ── Comparar un producto contra las bases ──────────────────────────────────────────────────────────
export async function compararProducto(params: { negocioId: number; licitacionCodigo: string; productoCompraId: number; actor: Actor }) {
  const { negocioId, licitacionCodigo, productoCompraId, actor } = params;
  const [productos, estado] = await Promise.all([listarProductosCompra(negocioId), cargarEstadoCosteo(negocioId)]);
  const prod = productos.find(p => p.id === productoCompraId);
  if (!prod) throw new Error('Ese producto no pertenece a este negocio.');
  const lineas = lineasAuditables(estado);
  const linea = lineaDeProducto(prod, lineas);
  const fila = filaDeProducto(prod, lineas);
  if (!fila) throw new Error('Un servicio no lleva ficha técnica: no hay nada que comparar contra las bases.');
  if (lineaRealDe(prod, lineas) == null) throw new Error(`«${corto(String(prod.descripcion))}» es una parte que se compra aparte: las bases no le dan exigencias propias, así que su ficha queda guardada pero no hay contra qué compararla.`);
  const [ops] = await pool.query(
    `SELECT o.id FROM auditor_opcion o WHERE o.negocio_id = ? AND o.fila_id = ? AND o.via = 'completa' AND o.estado IN ('tanteo','formalizada','verificada','definitiva')
        AND EXISTS (SELECT 1 FROM auditor_respaldo r WHERE r.opcion_id = o.id AND r.tipo = 'ficha_tecnica' AND r.vigente = 1) ORDER BY o.id`, [negocioId, filaCmp(fila)]) as any;
  if ((ops as any[]).length === 0) throw new Error('Este producto todavía no tiene fichas técnicas asignadas.');
  // Una sola llamada compara a TODAS las opciones de Compras de la línea entre sí contra los mismos requisitos de las bases.
  return verificarLineaV3({
    negocioId, licitacionCodigo, filaId: filaCmp(fila), lineaReal: lineaRealDe(prod, lineas), nombreLinea: linea ? (linea.detalle.split(' - ')[0] || linea.detalle) : corto(String(prod.descripcion)),
    cantidad: linea?.cantidad ?? prod.cantidad, unidad: linea?.unidad ?? prod.unidad ?? 'un', actor, soloProducto: corto(String(prod.descripcion)), repetida: linea?.repetida, conRespaldo: true,
  });
}

// ── Panel ──────────────────────────────────────────────────────────────────────────────────────────
/** Dato que una persona aportó para cerrar un «Falta dato», con su decisión y quién la tomó. */
export interface ComplementoRequisito { resultado: 'CUMPLE' | 'NO_CUMPLE'; dato: string; fuente: string; por: string; at: string; adjuntoUrl: string | null; adjuntoNombre: string | null }
export interface FilaRequisito {
  n: number; requerido: string; criticidad: string;
  /** Estado que RIGE (el de la IA, o el que decidió una persona al complementar un «Falta dato»). */
  estado: string;
  /** Lo que dijo la IA antes de cualquier complemento. */
  estadoIA: string;
  valor: string; cita: string; rojo: boolean; confirmada: boolean;
  complemento: ComplementoRequisito | null;
}
export interface OpcionFichaDTO {
  opcionId: number; marca: string | null; modelo: string | null; proveedor: string | null; proveedorRut: string | null;
  fichas: Array<{ nombre: string; url: string | null }>;
  tecnico: {
    estado: string; corridoAt: string | null; error: string | null; requisitosTotal: number; sinFicha: boolean;
    /** Comparó un respaldo: quién y por qué falló la IA principal. */
    avisoRespaldo: string | null;
    /** El último intento falló y lo que se muestra es la comparación anterior. */
    falloUltimo: { motivo: string; at: string } | null;
    /** Se agregó una ficha después de la comparación que se muestra. */
    atrasada: boolean;
    resumen: { total: number; cumple: number; noCumple: number; sinVeredicto: number } | null;
    preguntas: Array<{ n: number; texto: string }>; filas: FilaRequisito[]; notas: string[];
  };
}
export interface ProductoFichasDTO {
  productoId: number; descripcion: string; cantidad: number | null; filaId: string | null; lineaReal: number | null;
  /** Lo que piden las bases para ESTE producto (de la línea del informe de viabilidad), haya o no ficha. */
  requisitosBase: Array<{ n: number; texto: string; criticidad: string }>;
  /** Qué se exige antes de mandar a aprobar: ficha técnica o basta la especificación a mano (migration-229). `sugerida` = la propuso el sistema, nadie la cambió. */
  exigencia: { tipo: ExigenciaFicha; sugerida: boolean; por: string | null };
  /** null = cumple lo exigido; si no, qué falta. Es lo que frena el envío a aprobar. */
  /** Genérico: lo que una persona respondió a «¿cumple lo que piden las bases?» (sí/no), con quién y cuándo. */
  confirmacion: { cumple: boolean; por: string | null; at: string | null } | null;
  faltaParaAprobar: string | null;
  cotizados: Array<{ proveedor: string; proveedorRut: string | null; precioUnit: number | null }>;
  opciones: OpcionFichaDTO[];
}
export interface FichaPendienteDTO {
  extraccionId: number; idx: number; documento: string; url: string | null; nombre: string; marca: string; modelo: string;
  /** Lo que dice la ficha (medidas, material…), para distinguir productos que llegan con el mismo nombre (una cotización con 10 «Manguera PERFECO»). */
  detalle: string;
  /** No trae marca ni modelo: puede ser una ficha de fabricación propia o la propuesta técnica; lo decide la persona al asignar. */
  sinMarca: boolean;
  sugerencia: { filaId: string | null; productoCompraId: number | null; confianza: string; motivo: string } | null;
  /** Semáforo, una frase y lo que el equipo ya decidió: lo que se lee para confirmar. */
  respuesta: RespuestaCorta;
  /** Dónde lo dice la ficha («p.1 tabla técnica»), si el Lector lo anotó. */
  cita: string;
}
export interface PanelFichasDTO {
  productos: ProductoFichasDTO[]; pendientes: FichaPendienteDTO[]; conError: Array<{ extraccionId: number; documento: string; error: string; url: string | null }>;
  /** Documentos que pasaron por aquí pero no son fichas de un producto (cotizaciones, propuesta técnica genérica…). */
  noSonFichas: Array<{ extraccionId: number; documento: string; motivo: string; url: string | null }>;
  sinCosteo: boolean;
  /** Modelos que alguien quitó con «Quitar modelo» y que siguen teniendo ficha guardada: se pueden restaurar. */
  quitados: Array<{ opcionId: number; productoDescripcion: string; marca: string | null; modelo: string | null; proveedor: string | null; fichas: string[] }>;
}

// ── Qué se exige de cada producto (ficha técnica o especificación a mano) ───────────────────────────
let columnaExigencia: Promise<boolean> | null = null;
/** La columna es de migration-229: sin ella (producción antes de aplicarla) todo sigue como antes, con la sugerencia automática. */
// Solo se recuerda el «sí»: si todavía no está la columna, se vuelve a mirar (al aplicar la migración no hace falta reiniciar).
const hayColumnaExigencia = async (): Promise<boolean> => {
  if (await columnaExigencia) return true;
  const consulta: Promise<boolean> = (pool.query(`SHOW COLUMNS FROM compras_producto LIKE 'exigencia_ficha'`) as any).then(([r]: any) => (r as any[]).length > 0).catch(() => false);
  columnaExigencia = consulta;
  return consulta;
};

async function leerExigencias(negocioId: number): Promise<Map<number, { tipo: ExigenciaFicha; por: string | null }>> {
  const out = new Map<number, { tipo: ExigenciaFicha; por: string | null }>();
  if (!(await hayColumnaExigencia())) return out;
  const [rows] = await pool.query(`SELECT id, exigencia_ficha, exigencia_ficha_por_nombre FROM compras_producto WHERE negocio_id = ? AND exigencia_ficha IS NOT NULL`, [negocioId]) as any;
  for (const r of rows as any[]) { const tipo = normalizarExigencia(r.exigencia_ficha); if (tipo) out.set(Number(r.id), { tipo, por: r.exigencia_ficha_por_nombre ?? null }); }
  return out;
}

/** Lo que una persona dijo de un producto genérico: «cumple» sí/no (la última respuesta manda). */
async function leerConfirmaciones(negocioId: number): Promise<Map<number, { cumple: boolean; por: string | null; at: string | null }>> {
  const out = new Map<number, { cumple: boolean; por: string | null; at: string | null }>();
  const [rows] = await pool.query(`SELECT detalle, creado_at FROM auditor_evento WHERE negocio_id = ? AND tipo = 'generico_cumple' ORDER BY id ASC`, [negocioId]) as any;
  for (const r of rows as any[]) { try { const d = JSON.parse(r.detalle); if (typeof d?.productoId === 'number') { if (d.cumple === null) out.delete(d.productoId); else out.set(d.productoId, { cumple: !!d.cumple, por: d.por ?? null, at: r.creado_at ? String(r.creado_at) : null }); } } catch { /* evento mal formado */ } }
  return out;
}

/** Una persona confirma que un producto genérico cumple (o no) lo que piden las bases. `cumple` null = quita la confirmación. */
export async function confirmarCumpleGenerico(negocioId: number, productoId: number, cumple: boolean | null, actor: Actor): Promise<void> {
  const [r] = await pool.query(`SELECT id FROM compras_producto WHERE id = ? AND negocio_id = ? LIMIT 1`, [productoId, negocioId]) as any;
  if (!(r as any[]).length) throw new Error('Producto no encontrado.');
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, 0, 'generico_cumple', 'compras', ?, ?)`,
    [negocioId, JSON.stringify({ productoId, cumple, por: actor.nombre }), ahoraChileSQL()]);
}

/** Cambia lo que se exige de un producto. `tipo` null = vuelve a la sugerencia del sistema. */
export async function fijarExigenciaFicha(negocioId: number, productoId: number, tipo: ExigenciaFicha | null, actor: Actor): Promise<void> {
  if (!(await hayColumnaExigencia())) throw new Error('Falta aplicar migration-229 (qué se exige de cada producto) en la base de datos.');
  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `UPDATE compras_producto SET exigencia_ficha = ?, exigencia_ficha_por_nombre = ?, exigencia_ficha_at = ?, updated_at = ? WHERE id = ? AND negocio_id = ?`,
    [tipo, tipo ? actor.nombre : null, tipo ? ahora : null, ahora, productoId, negocioId]) as any;
  if (!r.affectedRows) throw new Error('Producto no encontrado.');
}

/** Productos que todavía no cumplen lo que se les exige (ficha o especificación), para frenar el envío a aprobar. Los servicios (flete) no llevan ficha.
 *  `soloProductos` limita la revisión (aprobación por cotización: solo los productos de esa cotización). */
export async function bloqueosDeFicha(negocioId: number, soloProductos?: number[]): Promise<Array<{ productoId: number; linea: number | null; descripcion: string; motivo: string }>> {
  const [[neg], productos] = await Promise.all([
    pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any,
    listarProductosCompra(negocioId),
  ]);
  const codigo = (neg as any[])[0]?.licitacion_codigo;
  if (!codigo) return [];
  const panel = await panelFichas(negocioId, codigo);
  const out: Array<{ productoId: number; linea: number | null; descripcion: string; motivo: string }> = [];
  for (const pp of panel.productos) {
    const prod = productos.find(x => x.id === pp.productoId);
    if (!prod || prod.esServicio || !pp.faltaParaAprobar) continue;
    if (soloProductos && !soloProductos.includes(pp.productoId)) continue;
    out.push({ productoId: pp.productoId, linea: prod.correlativo, descripcion: pp.descripcion, motivo: pp.faltaParaAprobar });
  }
  return out;
}

/** Texto del aviso de bloqueo al mandar a aprobar. */
export function textoBloqueosDeFicha(b: Array<{ linea: number | null; descripcion: string; motivo: string }>): string {
  // Corto a propósito: mensajeSeguro descarta los textos de más de 300 caracteres. El detalle de cada producto está en Fichas técnicas.
  const lista = b.slice(0, 4).map(x => `${x.linea != null ? `L${x.linea} ` : ''}${x.descripcion.split(' - ')[0].slice(0, 24)}`).join(', ');
  return `No se puede mandar a aprobar: a ${b.length} producto(s) les falta la ficha técnica o la especificación que se les exige (${lista}${b.length > 4 ? ` y ${b.length - 4} más` : ''}). Revísalos en Fichas técnicas.`;
}

export async function panelFichas(negocioId: number, licitacionCodigo: string): Promise<PanelFichasDTO> {
  // Lecturas independientes en dos tandas (antes ~12 viajes en serie a la base, 22-oct-2026). Dos tandas y no una para no pasar la cola del pool.
  const [productos, estado, cotizaciones, [opsRows], [respRows]] = await Promise.all([
    listarProductosCompra(negocioId), cargarEstadoCosteo(negocioId), listarCotizaciones(negocioId),
    // Solo lo de Compras (espacio `cmp:`): opciones, sus fichas y sus resultados. Nada del Auditor.
    pool.query(`SELECT id, fila_id, marca, modelo, proveedor_razon_social, proveedor_rut FROM auditor_opcion WHERE negocio_id = ? AND fila_id LIKE 'cmp:%' AND estado <> 'descartada' ORDER BY id`, [negocioId]) as any,
    pool.query(`SELECT opcion_id, documento_nombre, documento_url, cargado_at FROM auditor_respaldo WHERE negocio_id = ? AND tipo = 'ficha_tecnica' AND vigente = 1 ORDER BY id`, [negocioId]) as any,
  ]);
  const lineas = lineasAuditables(estado);
  const vigentes = productos.filter(p => !['RENUNCIADO', 'NO_ADJUDICADA'].includes(p.subestado));
  const exigencias = await leerExigencias(negocioId);
  const confirmaciones = await leerConfirmaciones(negocioId);
  const [corridas, conf, segundas, complementos, [marcadas], [asig], [evs], [quitRows]] = await Promise.all([
    ultimasCorridasV3(negocioId), confirmacionesTecnicas(negocioId), ultimasSegundasPasadasV3(negocioId), complementosDeCompras(negocioId),
    pool.query(`SELECT detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'ficha_compras' ORDER BY id DESC LIMIT 400`, [negocioId]) as any,
    pool.query(
      `SELECT r.extraccion_id, r.producto_idx FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id
        WHERE r.negocio_id = ? AND r.tipo = 'ficha_tecnica' AND r.vigente = 1 AND o.estado <> 'descartada' AND o.fila_id LIKE 'cmp:%'`, [negocioId]) as any,
    pool.query(`SELECT detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'sugerencia_linea' ORDER BY id`, [negocioId]) as any,
    pool.query(
      `SELECT o.id, o.fila_id, o.marca, o.modelo, o.proveedor_razon_social FROM auditor_opcion o
        WHERE o.negocio_id = ? AND o.fila_id LIKE 'cmp:%' AND o.estado = 'descartada'
          AND EXISTS (SELECT 1 FROM auditor_respaldo r WHERE r.opcion_id = o.id AND r.tipo = 'ficha_tecnica' AND r.vigente = 1) ORDER BY o.id`, [negocioId]) as any,
  ]);

  // Requisitos de las bases por línea del informe (una lectura por línea). Una línea que agrupa varios productos rotula cada requisito con el
  // suyo: cada producto muestra y se compara SOLO contra los suyos.
  const reqPorLinea = new Map<number, RequisitoHeredado[]>();
  const ajenasPorLinea = new Map<number, string[]>();
  for (const lr of new Set(vigentes.map(p => lineaRealDe(p, lineas)).filter((x): x is number => x != null))) {
    const ctx = await requisitosDeLinea(negocioId, licitacionCodigo, lr).catch(() => null);
    reqPorLinea.set(lr, ctx?.requisitos ?? []);
    ajenasPorLinea.set(lr, ctx?.ajenas ?? []);
  }
  // Ítems con el mismo nombre: cada producto con los requisitos del suyo, no con los de todos.
  const reqRepetidos = new Map<number, RequisitoHeredado[]>();
  for (const p of vigentes) {
    const l = lineaDeProducto(p, lineas);
    if (l?.repetida) reqRepetidos.set(p.id, (await requisitosDeLinea(negocioId, licitacionCodigo, l.lineaReal, corto(p.descripcion), l).catch(() => null))?.requisitos ?? []);
  }
  const buenas = await ultimasCorridasBuenasV3(negocioId, (opsRows as any[]).map(o => Number(o.id)).filter(id => corridas.get(id)?.error));
  const aTexto = (x: unknown) => x instanceof Date ? ahoraChileSQL(x) : String(x ?? '');

  const salida: ProductoFichasDTO[] = vigentes.map(p => {
    const fila = filaDeProducto(p, lineas);
    const lineaReal = lineaRealDe(p, lineas);
    const reqLinea = lineaReal != null ? (reqPorLinea.get(lineaReal) ?? []) : [];
    const rotulada = reqLinea.some(r => r.producto);
    const reqProducto = reqRepetidos.get(p.id) ?? requisitosDelProducto(reqLinea, corto(p.descripcion));
    const textosProducto = new Set(reqProducto.map(r => norm(r.texto)));
    // Comparaciones hechas antes del arreglo: las filas de otros productos no se muestran ni cuentan.
    const ajenas = new Set((lineaReal != null ? ajenasPorLinea.get(lineaReal) ?? [] : []).map(norm).filter(t => !textosProducto.has(t)));
    const avisoAjenas = ajenas.size ? [`Se quitaron ${ajenas.size} especificaciones que eran de otros productos (se mezclaron al leer las bases). Revisa las de este producto en las bases: puede faltar alguna.`] : [];
    const opciones: OpcionFichaDTO[] = (opsRows as any[]).filter(o => fila && o.fila_id === filaCmp(fila)).map(o => {
      const ultima = corridas.get(o.id), anterior = buenas.get(o.id);
      const vista = anterior ?? ultima;
      const t = estadoTecnicoV3(vista, conf.get(o.id), segundas.get(o.id)?.celdas);
      const r = t.resultado;
      const falloUltimo = ultima?.error && anterior ? { motivo: motivoLegible(ultima.error), at: ultima.corridoAt } : null;
      const atrasada = !!r && !!vista && (respRows as any[]).some(x => x.opcion_id === o.id && aTexto(x.cargado_at) > vista.corridoAt);
      // Un «Falta dato» o un «No cumple» que una persona complementó pasa a Cumple / No cumple (con su nombre y fecha). Solo se aplica
      // mientras la IA siga en ese mismo estado: si una ficha nueva ya trae el dato, manda lo que dice la ficha.
      // «No cumple» se puede complementar (1120: el proveedor confirma por correo un modelo/medida distinto al del folleto).
      const filas: FilaRequisito[] = (r?.filas || []).filter(f => (!(rotulada || textosProducto.size) || textosProducto.has(norm(f.requeridoTexto))) && !ajenas.has(norm(f.requeridoTexto))).map(f => {
        const ia = String(f.estadoCelda || f.veredicto);
        const comp = ia === 'FALTA_DATO' || ia === 'SIN_VEREDICTO' || ia === 'NO_CUMPLE' ? (complementos.get(`${o.id}:${f.n}`) ?? null) : null;
        return {
          n: f.n, requerido: f.requeridoTexto, criticidad: f.criticidad, estado: comp ? comp.resultado : ia, estadoIA: ia, valor: comp ? comp.dato : f.valorCorto,
          cita: comp ? '' : (f.partes?.[0]?.citaOriginal || ''), rojo: f.rojo, confirmada: !!f.confirmada, complemento: comp,
        };
      });
      const esCumple = (e: string) => e === 'CUMPLE' || e === 'SOBRECUMPLE' || e === 'CUMPLE_CON_COMPLEMENTO';
      const resumen = r ? { total: filas.length, cumple: filas.filter(f => esCumple(f.estado)).length, noCumple: filas.filter(f => f.estado === 'NO_CUMPLE').length, sinVeredicto: filas.filter(f => f.estado === 'FALTA_DATO' || f.estado === 'SIN_VEREDICTO').length } : null;
      // Si las especificaciones del ítem cambiaron después de comparar, lo no mirado impide el «Cumple».
      const comparados = new Set((r?.filas || []).map(f => norm(f.requeridoTexto)));
      const faltan = r ? [...textosProducto].filter(t => !comparados.has(t)).length : 0;
      const sobran = r ? r.filas.length - filas.length : 0;
      // Con la lista de las bases mezclada tampoco se sabe si está completa: no sale «Cumple» hasta corregir el informe.
      const estadoEfectivo = !r ? 'NO_CORRIDO' : resumen!.noCumple > 0 ? 'NO_CUMPLE' : resumen!.sinVeredicto > 0 || ajenas.size > 0 || faltan > 0 ? 'CON_PENDIENTES' : 'CUMPLE';
      const cerradas = new Set(filas.filter(f => f.complemento).map(f => f.n));
      return {
        opcionId: o.id, marca: o.marca, modelo: o.modelo, proveedor: o.proveedor_razon_social, proveedorRut: o.proveedor_rut,
        fichas: (respRows as any[]).filter(x => x.opcion_id === o.id).map(x => ({ nombre: x.documento_nombre || 'ficha', url: x.documento_url })),
        tecnico: {
          estado: estadoEfectivo, corridoAt: t.corridoAt, error: t.error, requisitosTotal: sobran ? filas.length : r?.resumen.total ?? 0, sinFicha: !!r?.sinFicha,
          avisoRespaldo: r ? (vista?.guardada?.avisoRespaldo ?? null) : null, falloUltimo, atrasada,
          resumen,
          preguntas: (r?.preguntas || []).filter(q => !cerradas.has(q.n) && (!sobran || filas.some(f => f.n === q.n))).map(q => ({ n: q.n, texto: q.texto })),
          notas: [...avisoAjenas, ...(faltan ? [`Las bases tienen ${faltan} especificaciones de este producto que esta comparación no miró: vuelve a comparar.`] : []), ...(r?.notas || [])],
          filas,
        },
      };
    });
    const cubren = cotizaciones.filter(c => c.items.some(i => i.productoId === p.id && i.precioUnitario != null));
    const fijada = exigencias.get(p.id);
    const exigencia = { tipo: fijada?.tipo ?? sugerirExigenciaFicha(reqProducto), sugerida: !fijada, por: fijada?.por ?? null };
    // Cuentan los modelos con ficha de un proveedor cotizado (o cualquiera si todavía no hay cotizaciones de este producto).
    const estadosConFicha = opciones
      .filter(o => o.fichas.length > 0 && (cubren.length === 0 || !o.proveedor || cubren.some(c => mismoProveedor({ nombre: o.proveedor, rut: o.proveedorRut }, { nombre: c.proveedorNombre, rut: c.proveedorRut ?? null }))))
      .map(o => o.tecnico.estado);
    return {
      productoId: p.id, descripcion: corto(p.descripcion), cantidad: p.cantidad, filaId: fila, lineaReal,
      requisitosBase: reqProducto.map(r => ({ n: r.n, texto: r.texto, criticidad: r.criticidad })),
      exigencia, confirmacion: exigencia.tipo === 'ESPECIFICACION' ? (confirmaciones.get(p.id) ?? null) : null,
      faltaParaAprobar: veredictoFicha(exigencia.tipo, estadosConFicha, exigencia.tipo === 'ESPECIFICACION' ? (confirmaciones.get(p.id)?.cumple ?? null) : null).motivo,
      cotizados: cubren.map(c => ({ proveedor: c.proveedorNombre, proveedorRut: c.proveedorRut ?? null, precioUnit: c.items.find(i => i.productoId === p.id)?.precioUnitario ?? null })),
      opciones,
    };
  });

  // Fichas que pasaron por este panel y todavía no están en ningún producto (la lectura más reciente de cada documento).
  // Todas las extracciones en una consulta (antes una por documento, en serie).
  const extracciones = await extraccionesPorIds((marcadas as any[]).map(m => Number(m.detalle)));
  const lecturas = new Map<string, NonNullable<ReturnType<typeof extracciones.get>>>();
  for (const m of marcadas as any[]) {
    const ex = extracciones.get(Number(m.detalle));
    if (!ex) continue;
    const k = ex.documentoUrl || String(ex.id);
    const previa = lecturas.get(k);
    if (!previa || ex.id > previa.id) lecturas.set(k, ex);
  }
  const asignado = new Set((asig as any[]).map(r => `${r.extraccion_id}:${r.producto_idx}`));
  const sugerencias = new Map<string, any>();
  for (const e of evs as any[]) { try { const d = JSON.parse(e.detalle); if (d?.ficha) sugerencias.set(`${d.extraccionId}:${d.idx}`, d); } catch { /* evento mal formado */ } }

  // Un catálogo con varias variantes (p. ej. «Activa» y «Pasiva») donde ya se asignó un producto: las otras variantes no son pendientes.
  const docsConAsignado = new Set([...asignado].map(k => k.split(':')[0]));
  // Un documento que es una COTIZACIÓN registrada solo aporta como ficha los productos que traen especificaciones: el resto sirve para el precio y no es «pendiente».
  const urlsDeCotizacion = new Set(cotizaciones.map(c => c.archivoUrl).filter((u): u is string => !!u));
  const pendientes: FichaPendienteDTO[] = []; const conError: PanelFichasDTO['conError'] = []; const noSonFichas: PanelFichasDTO['noSonFichas'] = [];
  const memoria = lecturas.size ? await memoriaDelNegocio(negocioId) : [];
  const lineasMemoria = lineas.map(l => ({ filaId: l.id, detalle: l.detalle }));
  for (const ex of lecturas.values()) {
    if (!ex) continue;
    if (ex.error) { conError.push({ extraccionId: ex.id, documento: ex.documentoNombre || 'documento', error: ex.error, url: ex.documentoUrl }); continue; }
    if (!ex.data) continue;
    const prods = normalizarExtraccion(ex.data).filter(x => !x.esCargo);
    const tipoDoc = ex.data.salida.documento?.tipo || '';
    const esCotizacion = !!ex.documentoUrl && urlsDeCotizacion.has(ex.documentoUrl);
    if (!esCotizacion && esSoloComercial(tipoDoc, prods)) { noSonFichas.push({ extraccionId: ex.id, documento: ex.documentoNombre || 'documento', url: ex.documentoUrl, motivo: `Es ${tipoDoc.replace(/_/g, ' ').toLowerCase()}: sirve para el precio, no como ficha técnica.` }); continue; }
    for (const p of prods) {
      if (asignado.has(`${ex.id}:${p.idx}`) || docsConAsignado.has(String(ex.id))) continue;
      if (esCotizacion && !productoTraeEspecificaciones(ex.data.salida.productos?.[p.idx])) continue;
      // Sin sugerencia guardada (las fichas sin marca ni modelo no pasan por la IA): se sugiere por el nombre, solo si una línea gana con claridad.
      let s = sugerencias.get(`${ex.id}:${p.idx}`);
      // Misma marca y modelo que un modelo ya asignado a un producto (p. ej. la cotización del PQWT-125C ya está en su producto): la ficha es de ese mismo modelo.
      if (!s?.filaId && identificable(p)) {
        const igual = salida.filter(x => x.opciones.some(o => coincidenciaIdentidad({ marca: o.marca, modelo: o.modelo, sku: '' }, p) === 'coincide'));
        if (igual.length === 1) s = { filaId: igual[0].filaId, confianza: 'alta', motivo: `Es el mismo modelo (${[p.marca, p.modelo].filter(Boolean).join(' ')}) que ya está en «${igual[0].descripcion}». Confírmalo.` };
      }
      const ofrecido = [p.marca, p.modelo, p.nombre].filter(Boolean).join(' ');
      if (!s?.filaId) {
        const m = lineaPorMemoria(ofrecido, lineasMemoria, memoria);
        if (m) s = { filaId: m.filaId, confianza: 'media', motivo: `${textoPrecedente(m.decision)} Confírmalo.` };
      }
      if (!s) {
        // Sin las características el nombre solo dice «Manguera/Tubería PERFECO»: el diámetro y la presión (75 mm, PN10) son los que distinguen la línea.
        const conDatos = { ...p, nombre: `${p.nombre}${resumenCaracteristicas(ex.data.salida.productos?.[p.idx]).replace(/^ — según la ficha: /, ' ')}` };
        // Solo compiten las líneas que ya comparten una palabra del NOMBRE: las características solas dan coincidencias falsas (un «cable de 50 m» con una llave de 50 N).
        const ranking = lineas.filter(l => puntuar(p, l).motivos.some(m => m.startsWith('palabras en común'))).map(l => ({ l, ...puntuar(conDatos, l) })).sort((a, b) => b.puntaje - a.puntaje);
        if (ranking[0] && ranking[0].puntaje >= 0.5 && ranking[0].puntaje - (ranking[1]?.puntaje ?? 0) >= 0.2 && !ranking[0].motivos.some(m => m.startsWith('número distinto')))
          s = { filaId: ranking[0].l.id, confianza: 'media', motivo: `Por el nombre de la ficha se parece a «${corto(ranking[0].l.detalle)}» (${ranking[0].motivos[0] || 'nombre'}). Confírmalo.` };
      }
      const linea = s?.filaId ? lineas.find(l => l.id === s.filaId) : null;
      const detalle = resumenCaracteristicas(ex.data.salida.productos?.[p.idx], 160).replace(/^ — según la ficha: /, '');
      const precedentes = precedentesDe({ pedido: linea?.detalle ?? null, ofrecido }, memoria);
      const motivo = String(s?.motivo || '');
      pendientes.push({
        extraccionId: ex.id, idx: p.idx, documento: ex.documentoNombre || 'documento', url: ex.documentoUrl, nombre: corto(p.nombre || `${p.marca} ${p.modelo}`), marca: p.marca, modelo: p.modelo, sinMarca: !identificable(p),
        detalle, cita: String(ex.data.salida.productos?.[p.idx]?.caracteristicas?.find(c => c.cita)?.cita || '').slice(0, 80),
        respuesta: respuestaCorta({
          pedido: linea?.detalle ?? null, ofrecido: `${ofrecido} ${detalle}`, nombre: ofrecido,
          precedentes: precedentes.filter(d => !motivo.startsWith(textoPrecedente(d))),   // el motivo ya lo dice
          duda: motivo || 'No se parece con claridad a ningún producto: búscalo a mano.',
        }),
        sugerencia: s ? { filaId: s.filaId ?? null, productoCompraId: linea ? (productoDeLinea(linea, productos, lineas)?.id ?? null) : null, confianza: String(s.confianza || ''), motivo: String(s.motivo || '') } : null,
      });
    }
  }
  // Modelos quitados que conservan su ficha (solo del espacio de Compras y de productos que siguen vigentes).
  const quitados: PanelFichasDTO['quitados'] = [];
  for (const o of quitRows as any[]) {
    const prod = vigentes.find(p => { const fl = filaDeProducto(p, lineas); return !!fl && filaCmp(fl) === o.fila_id; });
    if (!prod) continue;
    quitados.push({ opcionId: o.id, productoDescripcion: corto(prod.descripcion), marca: o.marca, modelo: o.modelo, proveedor: o.proveedor_razon_social,
      fichas: (respRows as any[]).filter(x => x.opcion_id === o.id).map(x => x.documento_nombre || 'ficha') });
  }
  return { productos: salida, pendientes, conError, noSonFichas, sinCosteo: lineas.length === 0, quitados };
}

/** Deshace «Quitar modelo»: el modelo vuelve al panel con sus fichas. */
export async function restaurarOpcionDeCompras(negocioId: number, opcionId: number): Promise<void> {
  const [r] = await pool.query(`UPDATE auditor_opcion SET estado = 'tanteo', motivo_descarte = NULL, actualizado_at = ? WHERE id = ? AND negocio_id = ? AND fila_id LIKE 'cmp:%' AND estado = 'descartada'`, [ahoraChileSQL(), opcionId, negocioId]) as any;
  if (!r.affectedRows) throw new Error('Ese modelo no está quitado.');
}

// ── Complementar un «Falta dato» ───────────────────────────────────────────────────────────────────
// Cuando la ficha no trae un dato que las bases piden, una persona de Compras lo aporta (de una llamada, el manual, otro documento…)
// y decide si con ese dato el producto cumple o no. Queda un registro con quién, cuándo, el dato y la fuente. El último registro de
// cada (modelo, requisito) manda; «quitar» lo deja de nuevo en «Falta dato». No toca lo que dijo la IA.
const TIPO_COMPLEMENTO = 'complemento_compras';

export async function complementosDeCompras(negocioId: number): Promise<Map<string, ComplementoRequisito>> {
  const [rows] = await pool.query(`SELECT opcion_id, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = ? ORDER BY id`, [negocioId, TIPO_COMPLEMENTO]) as any;
  const out = new Map<string, ComplementoRequisito>();
  for (const r of rows as any[]) {
    try {
      const d = JSON.parse(r.detalle);
      const k = `${r.opcion_id}:${d.n}`;
      if (d.resultado === 'CUMPLE' || d.resultado === 'NO_CUMPLE') out.set(k, { resultado: d.resultado, dato: String(d.dato || ''), fuente: String(d.fuente || ''), por: String(d.por || ''), at: String(d.at || ''), adjuntoUrl: d.adjuntoUrl ? String(d.adjuntoUrl) : null, adjuntoNombre: d.adjuntoNombre ? String(d.adjuntoNombre) : null });
      else out.delete(k);   // «quitar complemento»
    } catch { /* registro mal formado */ }
  }
  return out;
}

export async function complementarRequisito(p: { negocioId: number; opcionId: number; n: number; resultado: 'CUMPLE' | 'NO_CUMPLE' | null; dato: string; fuente: string; actor: Actor;
  /** Documento o imagen que respalda el dato. Sin `adjunto` se conserva el que ya tenía (salvo `quitarAdjunto`). */
  adjunto?: { url: string; nombre: string } | null; quitarAdjunto?: boolean }): Promise<void> {
  const { negocioId, opcionId, n, resultado, actor } = p;
  const [op] = await pool.query(`SELECT id FROM auditor_opcion WHERE id = ? AND negocio_id = ? AND fila_id LIKE 'cmp:%'`, [opcionId, negocioId]) as any;
  if (!(op as any[])[0]) throw new Error('Ese modelo no es del panel de Compras.');
  if (!Number.isInteger(n) || n < 1) throw new Error('Requisito inválido.');
  const dato = p.dato.replace(/\s+/g, ' ').trim().slice(0, 500);
  const fuente = p.fuente.replace(/\s+/g, ' ').trim().slice(0, 160);
  if (resultado && dato.length < 3) throw new Error('Escribe el dato que aportas (por ejemplo «soporte VESA 400×200 según el manual»).');
  let adjunto = p.adjunto ?? null;
  if (resultado && !adjunto && !p.quitarAdjunto) {
    const previo = (await complementosDeCompras(negocioId)).get(`${opcionId}:${n}`);
    if (previo?.adjuntoUrl) adjunto = { url: previo.adjuntoUrl, nombre: previo.adjuntoNombre || 'adjunto' };
  }
  const detalle = JSON.stringify({ n, resultado, dato, fuente, por: actor.nombre, porId: actor.id, at: ahoraChileSQL(), adjuntoUrl: resultado ? adjunto?.url ?? null : null, adjuntoNombre: resultado ? adjunto?.nombre ?? null : null });
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, ?, 'compras', ?, ?)`, [negocioId, opcionId, TIPO_COMPLEMENTO, detalle, ahoraChileSQL()]);
}

/** Quita un modelo del panel de Compras (queda descartado; no se borra nada del Auditor: solo se pueden quitar opciones de Compras). */
export async function quitarOpcionDeCompras(negocioId: number, opcionId: number): Promise<void> {
  const [r] = await pool.query(`UPDATE auditor_opcion SET estado = 'descartada', actualizado_at = ? WHERE id = ? AND negocio_id = ? AND fila_id LIKE 'cmp:%'`, [ahoraChileSQL(), opcionId, negocioId]) as any;
  if (!r.affectedRows) throw new Error('Ese modelo no es del panel de Compras.');
}

/** Cambia un modelo de Compras a otro producto (la ficha se asignó al producto equivocado). Sus fichas y su proveedor se van con él. */
export async function moverOpcionDeCompras(negocioId: number, opcionId: number, filaId: string): Promise<void> {
  const [r] = await pool.query(`UPDATE auditor_opcion SET fila_id = ?, actualizado_at = ? WHERE id = ? AND negocio_id = ? AND fila_id LIKE 'cmp:%'`,
    [filaCmp(filaId), ahoraChileSQL(), opcionId, negocioId]) as any;
  if (!r.affectedRows) throw new Error('Ese modelo no es del panel de Compras.');
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'opcion_movida', 'compras', ?, ?)`,
    [negocioId, opcionId, 'Modelo cambiado a otro producto desde el panel de Compras', ahoraChileSQL()]).catch(() => {});
}

/** Quita UNA ficha de un modelo de Compras (p. ej. se subió la equivocada): deja de contar para la comparación, y el modelo y sus otras fichas siguen.
 *  No se borra el archivo ni el historial (el respaldo queda no vigente). Si se vuelve a subir la misma ficha, entra de nuevo normalmente. */
export async function quitarFichaDeOpcion(negocioId: number, opcionId: number, url: string, actor: Actor): Promise<void> {
  const [rs] = await pool.query(
    `SELECT r.id, r.extraccion_id, r.documento_nombre FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id
      WHERE r.opcion_id = ? AND r.negocio_id = ? AND r.tipo = 'ficha_tecnica' AND r.vigente = 1 AND r.documento_url = ? AND o.fila_id LIKE 'cmp:%'`, [opcionId, negocioId, url]) as any;
  if (!(rs as any[]).length) throw new Error('Esa ficha no está en este modelo (o ya se quitó).');
  await pool.query(`UPDATE auditor_respaldo SET vigente = 0 WHERE id IN (?)`, [(rs as any[]).map(r => r.id)]);
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'ficha_quitada', 'compras', ?, ?)`,
    [negocioId, opcionId, `Ficha técnica «${(rs as any[])[0].documento_nombre}» quitada por ${actor.nombre}`, ahoraChileSQL()]).catch(() => {});
  // Que el documento no reaparezca como «pendiente de asignar» (si aún tiene fichas asignadas en otros modelos, estas no se tocan).
  for (const x of rs as any[]) if (x.extraccion_id) await olvidarDocumentoDeCompras(negocioId, Number(x.extraccion_id));
}

/** Deshace «Quitar ficha»: vuelve a dejar vigente la ficha que se quitó de un modelo (el archivo y el historial nunca se borraron). */
export async function restaurarFichaDeOpcion(negocioId: number, opcionId: number, url: string, actor: Actor): Promise<void> {
  const [rs] = await pool.query(
    `SELECT r.id, r.documento_nombre FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id
      WHERE r.opcion_id = ? AND r.negocio_id = ? AND r.tipo = 'ficha_tecnica' AND r.vigente = 0 AND r.documento_url = ? AND o.fila_id LIKE 'cmp:%'`, [opcionId, negocioId, url]) as any;
  if (!(rs as any[]).length) throw new Error('Esa ficha no está quitada de este modelo.');
  await pool.query(`UPDATE auditor_respaldo SET vigente = 1 WHERE id IN (?)`, [(rs as any[]).map(r => r.id)]);
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'ficha_restaurada', 'compras', ?, ?)`,
    [negocioId, opcionId, `Ficha técnica «${(rs as any[])[0].documento_nombre}» restaurada por ${actor.nombre}`, ahoraChileSQL()]).catch(() => {});
}

/** «Eliminar» de la lista de fichas subidas: el documento sale COMPLETO del panel de Compras (de todos sus modelos y de las listas de
 *  pendientes / no-ficha / con error). El modelo que queda sin ninguna ficha se descarta. Solo toca el espacio de Compras: la cotización,
 *  el Auditor y el archivo guardado no se borran. Si se vuelve a subir, entra de nuevo normalmente. */
export async function eliminarDocumentosDeFichas(negocioId: number, urls: string[], actor: Actor): Promise<number> {
  const lista = [...new Set(urls.filter(Boolean))];
  if (!lista.length) throw new Error('No hay fichas que eliminar.');
  const [rs] = await pool.query(
    `SELECT r.id, r.opcion_id, r.documento_nombre FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id
      WHERE r.negocio_id = ? AND r.tipo = 'ficha_tecnica' AND r.vigente = 1 AND r.documento_url IN (?) AND o.fila_id LIKE 'cmp:%'`, [negocioId, lista]) as any;
  const ahora = ahoraChileSQL();
  if ((rs as any[]).length) {
    await pool.query(`UPDATE auditor_respaldo SET vigente = 0 WHERE id IN (?)`, [(rs as any[]).map(r => r.id)]);
    await pool.query(
      `UPDATE auditor_opcion o SET o.estado = 'descartada', o.motivo_descarte = ?, o.actualizado_at = ?
        WHERE o.id IN (?) AND o.negocio_id = ? AND o.fila_id LIKE 'cmp:%'
          AND NOT EXISTS (SELECT 1 FROM auditor_respaldo r WHERE r.opcion_id = o.id AND r.tipo = 'ficha_tecnica' AND r.vigente = 1)`,
      [`Se eliminaron sus fichas (${actor.nombre}).`, ahora, [...new Set((rs as any[]).map(r => r.opcion_id))], negocioId]);
    for (const r of rs as any[]) {
      await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'ficha_quitada', 'compras', ?, ?)`,
        [negocioId, r.opcion_id, `Ficha técnica «${r.documento_nombre}» eliminada por ${actor.nombre}`, ahora]).catch(() => {});
    }
  }
  const [exs] = await pool.query(`SELECT id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url IN (?)`, [negocioId, lista]) as any;
  for (const x of exs as any[]) await olvidarDocumentoDeCompras(negocioId, Number(x.id));
  return lista.length;
}

/** Saca un documento de las listas del panel (pendientes, «no son fichas», con error). Si ya tenía fichas asignadas, estas no se tocan. */
export async function olvidarDocumentoDeCompras(negocioId: number, extraccionId: number): Promise<void> {
  await pool.query(`DELETE FROM auditor_evento WHERE negocio_id = ? AND tipo = 'ficha_compras' AND detalle = ?`, [negocioId, String(extraccionId)]);
  const [evs] = await pool.query(`SELECT id, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'sugerencia_linea'`, [negocioId]) as any;
  for (const e of evs as any[]) { try { const d = JSON.parse(e.detalle); if (d?.ficha && d.extraccionId === extraccionId) await pool.query(`DELETE FROM auditor_evento WHERE id = ?`, [e.id]); } catch { /* evento mal formado */ } }
}

/** Línea del costeo de un producto de Compras (para asignar a mano desde el panel). */
export async function filaDeProductoCompra(negocioId: number, productoCompraId: number): Promise<string | null> {
  const [productos, estado] = await Promise.all([listarProductosCompra(negocioId), cargarEstadoCosteo(negocioId)]);
  const prod = productos.find(p => p.id === productoCompraId);
  return prod ? filaDeProducto(prod, lineasAuditables(estado)) : null;
}
