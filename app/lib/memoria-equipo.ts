// app/lib/memoria-equipo.ts
// MEMORIA DEL EQUIPO: capa de BD sobre memoria-equipo-core.ts. No guarda decisiones nuevas: junta las que el equipo ya dejó al trabajar (compra
// elegida, opciones aprobadas o descartadas con motivo, «Por decidir» y correcciones de IVA o precio). Lo único propio es la lista de las que alguien pidió
// no usar más. Todo se filtra por el cliente dueño del negocio.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { clienteDeNegocio } from '@/app/lib/tenant';
import { lineasDelNegocio, type CotizacionPareo } from '@/app/lib/compras-pareo-global-core';
import { claveDecision, motivoUtil, type DecisionEquipo, type TipoDecision } from '@/app/lib/memoria-equipo-core';

let lista = false;
async function asegurarTabla() {
  if (lista) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS memoria_equipo_oculta (
    id INT AUTO_INCREMENT PRIMARY KEY, cliente_id INT NOT NULL, clave VARCHAR(190) NOT NULL,
    creado_por_nombre VARCHAR(160) NULL, created_at DATETIME NOT NULL, UNIQUE KEY uq_cliente_clave (cliente_id, clave)
  ) DEFAULT CHARSET=utf8mb4`);
  lista = true;
}

const dia = (v: unknown): string => (v instanceof Date ? ahoraChileSQL(v) : String(v ?? '')).slice(0, 10);
const consultar = async (sql: string, params: unknown[]): Promise<any[]> => (await pool.query(sql, params) as any)[0];
const COLUMNAS_COT = `q.id, q.negocio_id, q.proveedor_nombre, q.moneda, q.tipo_cambio_usado, q.notas, q.descuento_pct, q.precio_total, q.flete_monto, q.descripcion_libre, q.archivo_nombre`;

/** Texto de la línea de la cotización que le puso el precio al producto; null si no se reconoce con certeza (dos líneas al mismo precio). */
function lineaDelPrecio(cot: CotizacionPareo, precioBase: number): string | null {
  const textos = new Set(lineasDelNegocio([cot]).filter(l => !l.esFlete && [l.precioNeto, l.precioDoc].some(p => p != null && Math.abs(p - precioBase) <= Math.max(2, precioBase * 0.005))).map(l => l.descripcion));
  return textos.size === 1 ? [...textos][0] : null;
}

async function cargar(clienteId: number): Promise<DecisionEquipo[]> {
  const DEL_CLIENTE = 'JOIN negocios n ON n.id = x.negocio_id AND COALESCE(n.cliente_id, 1) = ?';
  const out = new Map<string, DecisionEquipo>();
  const poner = (d: Omit<DecisionEquipo, 'clave'>) => {
    if (!d.ofrecido.trim() && d.tipo !== 'CORRECCION') return;
    const clave = claveDecision(d.tipo, d.negocioId, d.pedido, d.tipo === 'CORRECCION' ? d.proveedor ?? '' : d.ofrecido);
    out.set(clave, { ...d, clave });
  };

  // 1) COMPRA ELEGIDA: «clave» del escenario = producto:cotización|producto:cotización…
  const escenarios = await consultar(`SELECT x.negocio_id, x.detalle_json, x.elegido_por_nombre, x.elegido_at, n.licitacion_codigo FROM compras_escenario x ${DEL_CLIENTE} WHERE x.elegido = 1`, [clienteId]);
  const pares = escenarios.flatMap(e => {
    try { return String(JSON.parse(e.detalle_json).clave || '').split('|').map(t => t.split(':').map(Number)).filter(([p, c]) => p > 0 && c > 0).map(([productoId, cotizacionId]) => ({ e, productoId, cotizacionId })); }
    catch { return []; }
  });
  if (pares.length) {
    const cotIds = [...new Set(pares.map(p => p.cotizacionId))];
    const cots = new Map((await consultar(`SELECT ${COLUMNAS_COT} FROM compras_cotizacion q WHERE q.id IN (?)`, [cotIds])).map(c => [Number(c.id), c]));
    const items = new Map((await consultar(`SELECT ci.cotizacion_id, ci.producto_id, ci.precio_base, p.descripcion FROM compras_cotizacion_item ci JOIN compras_producto p ON p.id = ci.producto_id WHERE ci.cotizacion_id IN (?)`, [cotIds])).map(i => [`${i.producto_id}:${i.cotizacion_id}`, i]));
    for (const { e, productoId, cotizacionId } of pares) {
      const c = cots.get(cotizacionId), i = items.get(`${productoId}:${cotizacionId}`);
      if (!c || !i || i.precio_base == null || Number(c.negocio_id) !== Number(e.negocio_id)) continue;
      const ofrecido = lineaDelPrecio(c, Number(i.precio_base));
      if (ofrecido) poner({ tipo: 'ACEPTADO', negocioId: Number(e.negocio_id), licitacion: String(e.licitacion_codigo), pedido: String(i.descripcion), ofrecido, proveedor: c.proveedor_nombre || null, motivo: null, por: e.elegido_por_nombre || null, fecha: dia(e.elegido_at) });
    }
  }

  // 2) AUDITOR: opciones aprobadas, descartadas con motivo y correcciones de IVA o de precio. Lo pedido sale del costeo del negocio.
  const opciones = await consultar(
    `SELECT x.id, x.negocio_id, x.fila_id, x.marca, x.modelo, x.proveedor_razon_social, x.estado, x.motivo_descarte, x.actualizado_at, n.licitacion_codigo
       FROM auditor_opcion x ${DEL_CLIENTE} WHERE x.estado = 'aprobada' OR (x.estado = 'descartada' AND x.motivo_descarte <> '')`, [clienteId]);
  const correcciones = await consultar(
    `SELECT x.negocio_id, x.detalle, x.creado_at, n.licitacion_codigo, o.id AS opcion_id, o.fila_id, o.proveedor_razon_social
       FROM auditor_evento x ${DEL_CLIENTE} JOIN auditor_opcion o ON o.id = x.opcion_id WHERE x.tipo = 'correccion_costo' ORDER BY x.id`, [clienteId]);
  const negocios = [...new Set([...opciones, ...correcciones].map(o => Number(o.negocio_id)))];
  const pedidoDe = new Map<string, string>();
  if (negocios.length) for (const r of await consultar('SELECT negocio_id, datos_json FROM negocio_costeo_editor WHERE negocio_id IN (?)', [negocios])) {
    try { for (const g of JSON.parse(r.datos_json).grupos ?? []) for (const f of g.filas ?? []) if (f.id && f.detalle) pedidoDe.set(`${r.negocio_id}:${f.id}`, String(f.detalle)); } catch { /* costeo ilegible: esas opciones no se usan */ }
  }
  const pedido = (o: any) => pedidoDe.get(`${o.negocio_id}:${String(o.fila_id).replace(/^cmp:/, '')}`) ?? '';
  for (const o of opciones) {
    const descartada = o.estado === 'descartada';
    if (!pedido(o) || (descartada && !motivoUtil(o.motivo_descarte))) continue;
    poner({ tipo: descartada ? 'DESCARTADO' : 'ACEPTADO', negocioId: Number(o.negocio_id), licitacion: String(o.licitacion_codigo), pedido: pedido(o), ofrecido: [o.marca, o.modelo].filter(Boolean).join(' '), proveedor: o.proveedor_razon_social || null, motivo: descartada ? o.motivo_descarte : null, por: null, fecha: dia(o.actualizado_at) });
  }
  // La última corrección de cada opción es la que vale; «quitar» la deshace.
  const vigentes = new Map<number, any>();
  for (const c of correcciones) { try { const d = JSON.parse(c.detalle); if (d.quitar) vigentes.delete(c.opcion_id); else vigentes.set(c.opcion_id, { ...c, d }); } catch { /* evento mal formado */ } }
  for (const c of vigentes.values()) {
    if (!c.proveedor_razon_social || !motivoUtil(c.d.motivo)) continue;
    // Solo el IVA: vale para el proveedor. Un precio (por rollo, por caja, otra variante) vale para ese producto.
    const soloIva = c.d.precio == null;
    if (!soloIva && !pedido(c)) continue;
    poner({ tipo: 'CORRECCION', negocioId: Number(c.negocio_id), licitacion: String(c.licitacion_codigo), pedido: soloIva ? '' : pedido(c), ofrecido: '', proveedor: c.proveedor_razon_social, motivo: c.d.motivo, por: c.d.por || null, fecha: dia(c.creado_at) });
  }

  // 3) «POR DECIDIR»: la clave trae la cotización, el producto y el texto de la línea.
  const decididas = await consultar(
    `SELECT x.negocio_id, x.clave, x.decision, x.decidido_por_nombre, x.created_at, n.licitacion_codigo, p.descripcion FROM compras_pareo_decision x ${DEL_CLIENTE} JOIN compras_producto p ON p.id = x.producto_id
      WHERE x.cliente_id = ? AND x.clave REGEXP '^[0-9]+:'`, [clienteId, clienteId]).catch(() => []);
  for (const d of decididas) poner({
    tipo: d.decision === 'NO_SIRVE' ? 'DESCARTADO' : 'ACEPTADO', negocioId: Number(d.negocio_id), licitacion: String(d.licitacion_codigo), pedido: String(d.descripcion), ofrecido: String(d.clave).split(':').slice(2).join(':'),
    proveedor: null, motivo: d.decision === 'NO_SIRVE' ? 'marcado «No sirve» en Compras' : null, por: d.decidido_por_nombre || null, fecha: dia(d.created_at),
  });
  return [...out.values()];
}

// Leer todo lo decidido cuesta varias consultas: se guarda 10 minutos por cliente (en memoria del proceso).
const VIDA_MS = 10 * 60_000;
const cache = new Map<number, { hasta: number; datos: Promise<DecisionEquipo[]> }>();
function decisionesDelCliente(clienteId: number): Promise<DecisionEquipo[]> {
  const ya = cache.get(clienteId);
  if (ya && ya.hasta > Date.now()) return ya.datos;
  const datos = cargar(clienteId);
  cache.set(clienteId, { hasta: Date.now() + VIDA_MS, datos });
  datos.catch(() => cache.delete(clienteId));
  return datos;
}

/** Lo que ESTE negocio ya cotizó y tiene asignado: conecta la ficha «Elektra Light» con el producto para el que Dicran la cotizó. */
async function cotizadoAqui(negocioId: number): Promise<Array<Omit<DecisionEquipo, 'clave'>>> {
  const [cots, items] = await Promise.all([
    consultar(`SELECT ${COLUMNAS_COT} FROM compras_cotizacion q WHERE q.negocio_id = ? AND q.descripcion_libre <> ''`, [negocioId]),
    consultar(`SELECT ci.cotizacion_id, ci.precio_base, p.descripcion FROM compras_cotizacion_item ci JOIN compras_cotizacion q ON q.id = ci.cotizacion_id JOIN compras_producto p ON p.id = ci.producto_id WHERE q.negocio_id = ? AND ci.precio_base > 0`, [negocioId]),
  ]);
  const porId = new Map(cots.map(c => [Number(c.id), c]));
  return items.flatMap(i => {
    const c = porId.get(Number(i.cotizacion_id));
    const ofrecido = c ? lineaDelPrecio(c, Number(i.precio_base)) : null;
    return ofrecido ? [{ tipo: 'COTIZADO_AQUI' as TipoDecision, negocioId, licitacion: '', pedido: String(i.descripcion), ofrecido, proveedor: c.proveedor_nombre || null, motivo: null, por: null, fecha: '' }] : [];
  });
}

/** Lo decidido que puede servir en este negocio: lo de OTRAS licitaciones de la misma empresa y lo ya cotizado aquí. Nunca lanza: sin memoria se trabaja igual. */
export async function memoriaDelNegocio(negocioId: number): Promise<DecisionEquipo[]> {
  try {
    const clienteId = await clienteDeNegocio(negocioId);
    if (!clienteId) return [];
    await asegurarTabla();
    const [todas, ocultas, [negocio], aqui] = await Promise.all([
      decisionesDelCliente(clienteId), consultar('SELECT clave FROM memoria_equipo_oculta WHERE cliente_id = ?', [clienteId]),
      consultar('SELECT licitacion_codigo FROM negocios WHERE id = ?', [negocioId]), cotizadoAqui(negocioId),
    ]);
    const fuera = new Set(ocultas.map(o => String(o.clave)));
    return [
      ...todas.filter(d => d.negocioId !== negocioId && d.licitacion !== negocio?.licitacion_codigo && !fuera.has(d.clave)),
      ...aqui.map(d => ({ ...d, clave: claveDecision(d.tipo, d.negocioId, d.pedido, d.ofrecido) })),
    ];
  } catch (e) { console.warn('[memoria-equipo]', String(e).slice(0, 200)); return []; }
}

/** «No usar más»: la decisión original no se toca, solo deja de sugerirse en la empresa. */
export async function olvidarDecision(negocioId: number, clave: string, por: string | null): Promise<void> {
  const clienteId = await clienteDeNegocio(negocioId);
  if (!clienteId || !(await decisionesDelCliente(clienteId)).some(d => d.clave === clave)) throw new Error('Esa decisión ya no está en la memoria. Recarga la página.');
  await asegurarTabla();
  await pool.query('INSERT IGNORE INTO memoria_equipo_oculta (cliente_id, clave, creado_por_nombre, created_at) VALUES (?, ?, ?, ?)', [clienteId, clave, por, ahoraChileSQL()]);
}
