// app/lib/fichas-por-cotizacion.ts
// Capa de BD de fichas-por-cotizacion-core.ts: qué ofreció cada proveedor para cada producto del negocio (lo que dejó el pareo).
import pool from '@/app/lib/db';
import { lineaDelPrecio } from '@/app/lib/compras-pareo-completar-core';
import { lineasDelNegocio, type CotizacionPareo } from '@/app/lib/compras-pareo-global-core';
import type { OfertaCotizada } from '@/app/lib/fichas-por-cotizacion-core';

/** La línea se reconoce por el precio que el pareo guardó; con varias al mismo precio, la que más se parece a lo pedido. */
export async function ofertasDelNegocio(negocioId: number): Promise<OfertaCotizada[]> {
  const [[cots], [items]] = await Promise.all([
    pool.query(`SELECT id, proveedor_nombre, moneda, tipo_cambio_usado, notas, descuento_pct, precio_total, flete_monto, descripcion_libre, archivo_nombre FROM compras_cotizacion WHERE negocio_id = ? AND descripcion_libre <> ''`, [negocioId]) as any,
    pool.query(`SELECT ci.cotizacion_id, ci.producto_id, ci.precio_base, p.descripcion FROM compras_cotizacion_item ci JOIN compras_cotizacion q ON q.id = ci.cotizacion_id JOIN compras_producto p ON p.id = ci.producto_id WHERE q.negocio_id = ? AND ci.precio_base > 0`, [negocioId]) as any,
  ]);
  const lineas = new Map((cots as CotizacionPareo[]).map(c => [Number(c.id), { proveedor: c.proveedor_nombre || null, lineas: lineasDelNegocio([c]).filter(l => !l.esFlete) }]));
  return (items as any[]).flatMap(i => {
    const c = lineas.get(Number(i.cotizacion_id));
    const l = c && lineaDelPrecio(c.lineas, Number(i.precio_base), String(i.descripcion));
    return l ? [{ productoId: Number(i.producto_id), pedido: String(i.descripcion), linea: l.descripcion, proveedor: c.proveedor }] : [];
  });
}
