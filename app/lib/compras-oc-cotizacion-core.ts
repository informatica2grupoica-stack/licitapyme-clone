// UNA OC POR COTIZACIÓN — funciones PURAS (dueño, 3-dic: «poder mandar a aprobar ítem por cotizaciones, o sea que se genere una OC por cotización»).
// Es una segunda opción: «Por proveedor» sigue igual. El jefe de ventas aprueba los productos de una cotización mirando el margen proyectado
// del proyecto completo (lo elegido a su precio de cotización y el resto a lo costeado) y esa cotización ya puede tener su SKU y su OC.

export interface CotizacionDeItem {
  id: number; numero: number;
  /** Solo si la cotización no es en pesos. */
  moneda: string | null; tipoCambio: number | null;
  /** Flete neto que va aparte en la OC (el marcado en la compra elegida, o el de una compra directa sin flete incluido). */
  flete: number | null;
}
export interface ItemCotizado {
  productoId: number; descripcion: string; subtotal: number;
  estadoLinea?: 'APROBADA' | 'RECHAZADA' | 'SIN_DECIDIR' | null;
  compraRapida?: boolean;
  cotizacion?: CotizacionDeItem | null;
}
export interface MargenProyecto { margenPct: number | null; fueraDelEscenario?: Array<{ descripcion: string; costo: number | null }> }

interface Tarjeta<I> {
  proveedorNombre: string; items: I[]; subtotal: number; fleteSugerido?: number | null; fleteDirecta?: number | null;
  monedaCotizacion?: string | null; tipoCambioCotizacion?: number | null; yaCreada?: unknown; ocRealObuma?: unknown;
}
export type PorCotizacion<P> = P & { clave: string; cotizacion: CotizacionDeItem | null };

/** La cotización de todos los ítems si es una sola; null si hay varias, ninguna o alguno sin identificar. Una compra rápida no cuenta como cotización. */
function cotizacionUnica(items: ItemCotizado[]): CotizacionDeItem | null {
  const primera = items[0]?.cotizacion ?? null;
  return primera && items.every(i => !i.compraRapida && i.cotizacion?.id === primera.id) ? primera : null;
}

/** Parte las tarjetas PENDIENTES de cada proveedor en una por cotización (cada una con su flete y su moneda). Las que ya tienen OC (de
 *  Licitank o de Obuma) no se parten. Las compras rápidas y lo que no tiene cotización identificada siguen juntos por tienda. */
export function separarPorCotizacion<I extends ItemCotizado, P extends Tarjeta<I>>(proveedores: P[]): Array<PorCotizacion<P>> {
  return proveedores.flatMap((p): Array<PorCotizacion<P>> => {
    if (p.yaCreada || p.ocRealObuma) return [{ ...p, clave: p.proveedorNombre, cotizacion: cotizacionUnica(p.items) }];
    const grupos = new Map<number | null, I[]>();
    for (const it of p.items) {
      const id = it.compraRapida ? null : it.cotizacion?.id ?? null;
      grupos.set(id, [...(grupos.get(id) ?? []), it]);
    }
    return [...grupos].map(([id, items]) => {
      const cot = id == null ? null : items[0].cotizacion!;
      return {
        ...p, items, subtotal: items.reduce((s, it) => s + it.subtotal, 0),
        clave: `${p.proveedorNombre}#${id == null ? 'sin' : id}`, cotizacion: cot,
        fleteSugerido: cot ? cot.flete : (p.fleteDirecta !== undefined ? p.fleteDirecta : p.fleteSugerido) ?? null,
        monedaCotizacion: cot ? cot.moneda : p.monedaCotizacion ?? null,
        tipoCambioCotizacion: cot ? cot.tipoCambio : p.tipoCambioCotizacion ?? null,
      };
    });
  });
}

/** La compra elegida guarda el NOMBRE del proveedor; si después se editó la cotización y cambió de nombre (1356: «DIMACO SpA.» → «DIMACO SAC» al
 *  ponerle el RUT), ese nombre ya no es de ninguna cotización y la OC quedaba sin RUT ni cotización. Devuelve, por producto, el nombre de antes y
 *  el de hoy según la cotización elegida. Un nombre que todavía es de alguna cotización no se toca. */
export function proveedoresRenombrados(
  comprados: Array<{ productoId: number; proveedor: string | null }>, elegidas: Record<number, number>,
  cotizaciones: Array<{ id: number; proveedor_nombre: string }>, comparable: (n: string) => string,
): Map<number, { antes: string; ahora: string }> {
  const vigentes = new Set(cotizaciones.map(c => comparable(c.proveedor_nombre)));
  const porId = new Map(cotizaciones.map(c => [Number(c.id), c.proveedor_nombre]));
  const out = new Map<number, { antes: string; ahora: string }>();
  for (const p of comprados) {
    const ahora = porId.get(Number(elegidas[p.productoId]));
    if (p.proveedor && ahora && !vigentes.has(comparable(p.proveedor))) out.set(p.productoId, { antes: p.proveedor, ahora });
  }
  return out;
}

const nombres = (items: ItemCotizado[]) => items.map(i => `«${i.descripcion.split(' - ')[0].slice(0, 60)}»`).join(', ');

/** Por qué NO se puede emitir en modo «Por cotización» (null = se puede). La usan la pantalla y el servidor: la regla es una sola.
 *  Sin la compra completa aprobada, cada producto necesita su aprobación; sin el margen aprobado, el margen proyectado tiene que cumplir el mínimo. */
export function motivoNoEmitirPorCotizacion(items: ItemCotizado[], ctx: {
  compraAprobada: boolean; margenEstado: string | null; margen: MargenProyecto | null; minimo: number;
}): string | null {
  const cotizados = items.filter(i => !i.compraRapida);
  if (cotizados.some(i => !i.cotizacion)) return 'Hay productos sin cotización identificada: emítelos agrupando por proveedor.';
  if (new Set(cotizados.map(i => i.cotizacion!.id)).size > 1) return 'Cada orden lleva productos de una sola cotización.';
  const sinAprobar = cotizados.filter(i => ctx.compraAprobada ? i.estadoLinea === 'RECHAZADA' : i.estadoLinea !== 'APROBADA');
  if (sinAprobar.length) return `Falta que el jefe de ventas apruebe: ${nombres(sinAprobar)}.`;
  if (cotizados.length === 0) return null;   // solo compras rápidas: ya tienen su propia aprobación
  if (ctx.margenEstado === 'APROBADA' || ctx.margenEstado === 'APROBADA_CON_MODIFICACION') return null;
  if (ctx.margenEstado === 'RECHAZADA') return 'El jefe de ventas rechazó el margen del proyecto: corrígelo y vuelve a enviarlo.';
  const m = ctx.margen;
  const sinCosto = m?.fueraDelEscenario?.filter(f => f.costo == null) ?? [];
  if (!m || m.margenPct == null || sinCosto.length)
    return `No se puede calcular el margen del proyecto${sinCosto.length ? ` (sin costo: ${sinCosto.map(f => `«${f.descripcion.split(' - ')[0].slice(0, 40)}»`).join(', ')})` : ''}: el jefe de ventas tiene que aprobar el margen aparte.`;
  if (m.margenPct < ctx.minimo) return `El proyecto queda en ${String(m.margenPct).replace('.', ',')} % de margen (mínimo ${ctx.minimo} %): el jefe de ventas tiene que aprobar el margen aparte, con motivo.`;
  return null;
}
