// Guardar la respuesta a «¿armar el set?» (migration-215). La respuesta vale solo mientras el precio del producto en la cotización siga siendo el
// que ella dejó: si se relee la cotización o alguien cambia el precio, caduca sola y se vuelve a preguntar (nunca se divide dos veces).
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { invalidarAprobacionesCompras } from '@/app/lib/compras';
import { recalcularPrecioItem, cargarFleteAProductos } from '@/app/lib/compras-adicionales';
import { precioSegunModo, type ModoSet, type SetGuardado } from '@/app/lib/compras-sets-core';

const FALTA_TABLA = 'Falta aplicar la migración 215 en la base (compras_cotizacion_set).';

/** Respuestas vigentes de varias cotizaciones, por "cotizacionId:productoId". Sin la migración responde vacío. */
export async function setsDeCotizaciones(cotizacionIds: number[]): Promise<Map<string, SetGuardado & { precioResultante: number }>> {
  const out = new Map<string, SetGuardado & { precioResultante: number }>();
  if (!cotizacionIds.length) return out;
  const [rows]: any = await pool.query(
    `SELECT cotizacion_id, producto_id, unidades_por_set, precio_set, modo, precio_resultante FROM compras_cotizacion_set WHERE cotizacion_id IN (?)`, [cotizacionIds],
  ).catch(() => [[]]);
  for (const r of rows as any[]) {
    out.set(`${r.cotizacion_id}:${r.producto_id}`, { unidadesPorSet: Number(r.unidades_por_set), precioSet: Number(r.precio_set), modo: r.modo, precioResultante: Number(r.precio_resultante) });
  }
  return out;
}

export const setVigente = <T extends { precioResultante: number }>(s: T | undefined, precioBase: number | null): T | null =>
  s && precioBase != null && Math.abs(s.precioResultante - precioBase) < 0.011 ? s : null;

async function itemDe(negocioId: number, cotizacionId: number, productoId: number) {
  const [rows]: any = await pool.query(
    `SELECT COALESCE(i.precio_base, i.precio_unitario) AS base, i.precio_unitario, p.cantidad, p.descripcion, n.licitacion_codigo
       FROM compras_cotizacion_item i
       JOIN compras_cotizacion c ON c.id = i.cotizacion_id JOIN compras_producto p ON p.id = i.producto_id JOIN negocios n ON n.id = c.negocio_id
      WHERE i.cotizacion_id = ? AND i.producto_id = ? AND c.negocio_id = ? AND p.negocio_id = ?`, [cotizacionId, productoId, negocioId, negocioId]);
  const it = rows[0];
  if (!it || it.base == null) throw new Error('Ese producto no tiene precio en esa cotización.');
  return it;
}

async function fijarPrecio(negocioId: number, cotizacionId: number, productoId: number, precio: number, antes: number | null) {
  await pool.query(`UPDATE compras_cotizacion_item SET precio_base = ? WHERE cotizacion_id = ? AND producto_id = ?`, [precio, cotizacionId, productoId]);
  await recalcularPrecioItem(cotizacionId, productoId);
  await cargarFleteAProductos(cotizacionId);   // el flete se reparte según el valor de cada producto: se rehace
  const [[ahora]]: any = await pool.query(`SELECT precio_unitario FROM compras_cotizacion_item WHERE cotizacion_id = ? AND producto_id = ?`, [cotizacionId, productoId]);
  if (Number(ahora?.precio_unitario) !== antes) await invalidarAprobacionesCompras(negocioId, 'Cambió el precio de una cotización (set).').catch(() => {});
}

type Actor = { id: number; nombre: string | null };

export async function responderSet(negocioId: number, cotizacionId: number, productoId: number, datos: { unidadesPorSet: number; modo: ModoSet }, actor: Actor): Promise<void> {
  const { unidadesPorSet: n, modo } = datos;
  if (!Number.isInteger(n) || n < 2 || n > 999) throw new Error('El set tiene que traer entre 2 y 999 piezas.');
  if (!['pieza', 'sobrante', 'no'].includes(modo)) throw new Error('Opción no válida.');
  const it = await itemDe(negocioId, cotizacionId, productoId);
  const base = Number(it.base);
  const previo = setVigente((await setsDeCotizaciones([cotizacionId])).get(`${cotizacionId}:${productoId}`), base);
  if (previo && previo.modo !== 'no') throw new Error('Ese precio ya está convertido: primero usa «Deshacer».');
  const precio = precioSegunModo(modo, base, n, Number(it.cantidad));
  // Primero se guarda la respuesta: si falta la tabla, el precio no se toca.
  await pool.query(
    `REPLACE INTO compras_cotizacion_set (negocio_id, cotizacion_id, producto_id, unidades_por_set, precio_set, modo, precio_resultante, creado_por, creado_por_nombre, creado_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [negocioId, cotizacionId, productoId, n, base, modo, precio, actor.id, actor.nombre, ahoraChileSQL()],
  ).catch((e: any) => { throw e?.code === 'ER_NO_SUCH_TABLE' ? new Error(FALTA_TABLA) : e; });
  if (modo !== 'no') await fijarPrecio(negocioId, cotizacionId, productoId, precio, it.precio_unitario == null ? null : Number(it.precio_unitario));
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_SET', licitacionCodigo: it.licitacion_codigo ?? null, actorId: actor.id, actorNombre: actor.nombre,
    mensaje: modo === 'no'
      ? `${actor.nombre || 'Un usuario'} indicó que el precio de «${it.descripcion}» no se convierte (no es un set).`
      : `${actor.nombre || 'Un usuario'} armó el set de ${n} en «${it.descripcion}»: $${base.toLocaleString('es-CL')} el set → $${precio.toLocaleString('es-CL')} por unidad (${modo === 'pieza' ? 'precio por pieza' : 'con el sobrante'}).`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, producto_id: productoId, unidades_por_set: n, precio_set: base, modo, precio_resultante: precio },
  }).catch(() => {});
}

export async function deshacerSet(negocioId: number, cotizacionId: number, productoId: number, actor: Actor): Promise<void> {
  const it = await itemDe(negocioId, cotizacionId, productoId);
  const previo = setVigente((await setsDeCotizaciones([cotizacionId])).get(`${cotizacionId}:${productoId}`), Number(it.base));
  if (!previo) throw new Error('No hay una conversión vigente que deshacer.');
  await pool.query(`DELETE FROM compras_cotizacion_set WHERE cotizacion_id = ? AND producto_id = ?`, [cotizacionId, productoId]);
  if (previo.modo !== 'no') await fijarPrecio(negocioId, cotizacionId, productoId, previo.precioSet, it.precio_unitario == null ? null : Number(it.precio_unitario));
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_SET', licitacionCodigo: it.licitacion_codigo ?? null, actorId: actor.id, actorNombre: actor.nombre,
    mensaje: `${actor.nombre || 'Un usuario'} deshizo la respuesta sobre el set en «${it.descripcion}».`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, producto_id: productoId },
  }).catch(() => {});
}
