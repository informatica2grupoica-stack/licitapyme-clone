// app/lib/compras-vinculos.ts
// Guardado de «varias líneas de la cotización → un producto» (migration-216). El resumen sigue en compras_cotizacion_item:
// precio_base = promedio ponderado de las líneas. Las cuentas están en compras-vinculos-core.ts.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { guardarAdicionales, type AdicionalEntrada } from '@/app/lib/compras-adicionales';
import { validarVinculos, precioPonderado, cantidadCubierta, type Vinculo } from '@/app/lib/compras-vinculos-core';

const FALTA_TABLA = 'Falta aplicar la migración 216 en la base para repartir líneas.';

/** Líneas de varias cotizaciones, por "cotizacionId:productoId". Sin la migración responde vacío y todo sigue como antes. */
export async function vinculosDeCotizaciones(cotizacionIds: number[]): Promise<Map<string, Vinculo[]>> {
  const out = new Map<string, Vinculo[]>();
  if (cotizacionIds.length === 0) return out;
  const [rows] = await pool.query(
    `SELECT cotizacion_id, producto_id, texto, cantidad, precio_unitario FROM compras_cotizacion_vinculo
      WHERE cotizacion_id IN (${cotizacionIds.map(() => '?').join(',')}) ORDER BY id`, cotizacionIds,
  ).catch((e: any) => { if (e?.code === 'ER_NO_SUCH_TABLE') return [[]] as any; throw e; }) as any;
  for (const r of rows as any[]) {
    const k = `${r.cotizacion_id}:${r.producto_id}`;
    const arr = out.get(k) || []; arr.push({ texto: r.texto, cantidad: Number(r.cantidad), precioUnitario: Number(r.precio_unitario) }); out.set(k, arr);
  }
  return out;
}

/** Reemplaza las líneas de un producto en una cotización. Con líneas, el precio base pasa a ser su promedio ponderado y quedan los
 *  adicionales que se manden; sin líneas, solo se borra el reparto (el precio se queda como está). */
export async function guardarVinculos(
  negocioId: number, cotizacionId: number, productoId: number,
  datos: { lineas: unknown; adicionales: AdicionalEntrada[] },
  actor: { id: number; nombre: string | null },
): Promise<void> {
  const [rows] = await pool.query(
    `SELECT p.cantidad, p.descripcion, n.licitacion_codigo FROM compras_cotizacion_item i
       JOIN compras_cotizacion c ON c.id = i.cotizacion_id
       JOIN compras_producto p ON p.id = i.producto_id AND p.negocio_id = c.negocio_id
       JOIN negocios n ON n.id = c.negocio_id
      WHERE i.cotizacion_id = ? AND i.producto_id = ? AND c.negocio_id = ?`, [cotizacionId, productoId, negocioId]) as any;
  const prod = (rows as any[])[0];
  if (!prod) throw new Error('Esa cotización todavía no está asignada a ese producto: usa «Asignar productos» primero.');
  const lineas = validarVinculos(datos.lineas, prod.cantidad == null ? null : Number(prod.cantidad));

  try {
    await pool.query(`DELETE FROM compras_cotizacion_vinculo WHERE cotizacion_id = ? AND producto_id = ? AND negocio_id = ?`, [cotizacionId, productoId, negocioId]);
  } catch (e: any) { if (e?.code === 'ER_NO_SUCH_TABLE') throw new Error(FALTA_TABLA); throw e; }
  const ahora = ahoraChileSQL();
  for (const l of lineas) {
    await pool.query(
      `INSERT INTO compras_cotizacion_vinculo (negocio_id, cotizacion_id, producto_id, texto, cantidad, precio_unitario, creado_por, creado_por_nombre, creado_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      [negocioId, cotizacionId, productoId, l.texto, l.cantidad, l.precioUnitario, actor.id, actor.nombre, ahora]);
  }
  // Guarda el precio (invalida aprobaciones si cambió) con la misma puerta que «Editar precio y agregados».
  if (lineas.length) await guardarAdicionales(negocioId, cotizacionId, productoId, { precioBase: precioPonderado(lineas), adicionales: datos.adicionales }, actor);

  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_LINEAS', licitacionCodigo: prod.licitacion_codigo ?? null, actorId: actor.id, actorNombre: actor.nombre,
    mensaje: lineas.length
      ? `${actor.nombre || 'Un usuario'} repartió «${String(prod.descripcion).slice(0, 60)}» en ${lineas.length} línea(s) de una cotización (${cantidadCubierta(lineas).toLocaleString('es-CL')} de ${Number(prod.cantidad ?? 0).toLocaleString('es-CL')} u.).`
      : `${actor.nombre || 'Un usuario'} quitó el reparto en líneas de «${String(prod.descripcion).slice(0, 60)}» en una cotización.`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, producto_id: productoId, lineas },
  }).catch(() => {});
}
