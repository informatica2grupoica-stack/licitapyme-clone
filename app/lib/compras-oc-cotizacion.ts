// APROBACIÓN Y OC POR COTIZACIÓN — lectura para la pantalla y aviso al jefe de ventas. Las reglas están en compras-oc-cotizacion-core.ts;
// la aprobación usa la de siempre por producto (compras-aprobacion-lineas.ts) y la emisión, crearOrdenCompraParaProveedor.
import pool from '@/app/lib/db';
import { registrarEvento } from '@/app/lib/historial';
import { proveedoresParaOrdenCompra } from '@/app/lib/compras-oc-obuma';
import { obtenerAprobaciones, calcularMargenPrevisto, MARGEN_MINIMO_PCT } from '@/app/lib/compras-aprobaciones';
import { listarAprobacionesLinea } from '@/app/lib/compras-aprobacion-lineas';
import { notificarJefesVentas } from '@/app/lib/compras-avisos';
import { separarPorCotizacion } from '@/app/lib/compras-oc-cotizacion-core';

const TIPO_ENVIO = 'COMPRAS_COTIZACION_ENVIADA';
const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

export interface EnvioCotizacion { cotizacionId: number; productos: number[]; total: number; porNombre: string | null; at: string }

async function licitacionDe(negocioId: number): Promise<string | null> {
  const [[r]]: any = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]);
  return r?.licitacion_codigo ?? null;
}

/** El último «mandar a aprobar» de cada cotización (queda en el historial del negocio). */
async function enviosPorCotizacion(negocioId: number): Promise<EnvioCotizacion[]> {
  const codigo = await licitacionDe(negocioId);
  if (!codigo) return [];
  const [rows] = await pool.query(
    `SELECT metadata, actor_nombre, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS at FROM historial_eventos WHERE licitacion_codigo = ? AND tipo = ? ORDER BY id`,
    [codigo, TIPO_ENVIO]) as any;
  const ultimos = new Map<number, EnvioCotizacion>();
  for (const r of rows as any[]) {
    let m: any = null;
    try { m = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata; } catch { /* metadata ilegible */ }
    if (Number(m?.negocio_id) !== negocioId) continue;
    ultimos.set(Number(m.cotizacion_id), { cotizacionId: Number(m.cotizacion_id), productos: m.productos ?? [], total: Number(m.total) || 0, porNombre: r.actor_nombre, at: r.at });
  }
  return [...ultimos.values()];
}

export async function panelPorCotizacion(negocioId: number) {
  const [proveedores, { compra, margen }, margenActual, aprob, envios] = await Promise.all([
    proveedoresParaOrdenCompra(negocioId, { buscarDuplicados: false }),
    obtenerAprobaciones(negocioId),
    calcularMargenPrevisto(negocioId),
    listarAprobacionesLinea(negocioId),
    enviosPorCotizacion(negocioId),
  ]);
  return {
    tarjetas: separarPorCotizacion(proveedores), margen: margenActual, minimo: MARGEN_MINIMO_PCT,
    compraEstado: compra?.estado ?? null, margenEstado: margen?.estado ?? null, tablaOk: aprob.tablaOk, lineas: aprob.lineas, envios,
  };
}
export type PanelPorCotizacion = Awaited<ReturnType<typeof panelPorCotizacion>>;

/** El encargado manda los productos de UNA cotización a aprobación: avisa al jefe de ventas con el margen proyectado. */
export async function enviarCotizacionAAprobacion(negocioId: number, cotizacionId: number, actorId: number, actorNombre: string | null, esAdmin = false): Promise<void> {
  const p = await panelPorCotizacion(negocioId);
  const t = p.tarjetas.find(x => !x.yaCreada && x.cotizacion?.id === cotizacionId);
  if (!t?.cotizacion) throw new Error('Esa cotización no tiene productos pendientes en la compra elegida.');
  const productos = t.items.map(i => i.productoId);
  // Ficha técnica o especificación a mano de los productos de esta cotización (pedido del dueño, 21-dic-2026).
  const { bloqueosDeFicha, textoBloqueosDeFicha } = await import('@/app/lib/compras-fichas');
  const sinFicha = await bloqueosDeFicha(negocioId, productos);
  if (sinFicha.length && !esAdmin) throw new Error(textoBloqueosDeFicha(sinFicha));
  const m = p.margen.margenPct;
  const resumen = `cotización ${t.cotizacion.numero} de ${t.proveedorNombre} (${productos.length} producto${productos.length === 1 ? '' : 's'}, ${pesos(t.subtotal)} neto)`;
  const actor = { id: actorId, nombre: actorNombre };
  await registrarEvento({
    tipo: TIPO_ENVIO, licitacionCodigo: await licitacionDe(negocioId), actorId, actorNombre,
    mensaje: `Se mandó a aprobar la ${resumen}.`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, productos, total: Math.round(t.subtotal) },
  });
  await notificarJefesVentas(negocioId, 'COMPRAS_COTIZACION_POR_APROBAR',
    `${actorNombre || 'El encargado'} mandó a aprobar la ${resumen}. Margen proyectado del proyecto: ${m == null ? 'sin dato' : `${m} %`}${m != null && m < p.minimo ? ` (bajo el mínimo de ${p.minimo} %)` : ''}.`,
    actor, null, `/compras/${negocioId}?fase=aprobacion&agrupar=cotizacion`);
}
