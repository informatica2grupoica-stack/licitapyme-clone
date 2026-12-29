// app/lib/compras-flete-core.ts
// EL FLETE DE LA COTIZACIÓN VA APARTE, con una casilla (dueño, 28-dic-2026). Funciones PURAS: las usan los escenarios, la orden de compra
// y la pantalla. Reemplaza la regla del 12-nov («el flete va al ítem»), que sigue valiendo solo para las cotizaciones de antes.
//
// `fleteElegido` (compras_cotizacion.flete_elegido, migration-232):
//   null  = cotización de antes: su flete ya va repartido en el precio de los productos (o como quedó). No se toca.
//   true  = el flete va aparte y se suma a la compra (así nace toda cotización nueva).
//   false = el flete va aparte pero no se compra: lo retiramos nosotros o lo trae otro transportista.

export interface ItemConFlete {
  cotizacionId?: number; proveedor: string | null; incluyeFlete: boolean | null; fleteMonto: number | null;
  fleteElegido?: boolean | null; despachoModalidad?: string | null; esServicio?: boolean;
}

/** ¿Esta línea trae un flete aparte con casilla? */
export const tieneFleteConCasilla = (x: { fleteElegido?: boolean | null; fleteMonto?: number | null; incluyeFlete?: boolean | null }): boolean =>
  x.fleteElegido != null && x.fleteMonto != null && x.fleteMonto > 0 && x.incluyeFlete !== true;

/** Flete de una compra. Con casilla: el flete ENTERO de cada cotización elegida, una sola vez aunque se le compren varios productos (o solo
 *  algunos), y $0 si está desmarcada. Cotizaciones de antes: un flete por proveedor, el primero que traiga monto. */
export function fletesDeCompra(items: ItemConFlete[]): { costo: number; sinConfirmar: boolean; viajes: number } {
  const porProveedor = new Map<string, { deAntes: number | null; casillas: Map<number | undefined, number>; modalidad: string | null }>();
  for (const x of items) {
    if (x.proveedor == null || x.incluyeFlete === true || x.esServicio) continue;
    let p = porProveedor.get(x.proveedor);
    const sinMonto = !p || (p.deAntes == null && p.casillas.size === 0);
    if (!p) porProveedor.set(x.proveedor, p = { deAntes: null, casillas: new Map(), modalidad: x.despachoModalidad ?? null });
    if (tieneFleteConCasilla(x)) p.casillas.set(x.cotizacionId, x.fleteElegido ? x.fleteMonto! : 0);
    else if (p.deAntes == null) p.deAntes = x.fleteMonto;
    // Sin el flete del proveedor, el viaje lo hacemos nosotros aunque él ofreciera despachar.
    if (sinMonto && x.fleteMonto != null) p.modalidad = x.fleteElegido === false ? null : x.despachoModalidad ?? null;
  }
  const todos = [...porProveedor.values()];
  return {
    costo: todos.reduce((s, p) => s + (p.deAntes ?? 0) + [...p.casillas.values()].reduce((a, m) => a + m, 0), 0),
    sinConfirmar: todos.some(p => p.deAntes == null && p.casillas.size === 0),
    viajes: todos.filter(p => p.modalidad !== 'PROVEEDOR').length,
  };
}

/** Marca o desmarca el flete de una cotización dentro de la compra ya elegida (su detalle guardado). `diferencia` = cuánto cambia su costo. */
export function cambiarFleteEnDetalle<T extends ItemConFlete>(porProducto: T[], cotizacionId: number, elegido: boolean): { porProducto: T[]; diferencia: number; viajes: number } {
  const nuevo = porProducto.map(x => (x.cotizacionId === cotizacionId && x.fleteElegido != null ? { ...x, fleteElegido: elegido } : x));
  const despues = fletesDeCompra(nuevo);
  return { porProducto: nuevo, diferencia: despues.costo - fletesDeCompra(porProducto).costo, viajes: despues.viajes };
}

/** Flete que va como línea propia en la orden de compra: el de cada cotización de la orden, una vez. `cobradas` = cotizaciones cuyo flete ya
 *  salió en otra orden: no se cobra de nuevo. */
export function fleteParaOrden(items: Array<{ cotizacion?: { id: number; flete: number | null } | null }>, cobradas: ReadonlySet<number> = new Set()): number | null {
  const porCotizacion = new Map<number, number>();
  for (const { cotizacion: c } of items) if (c?.flete && !cobradas.has(c.id)) porCotizacion.set(c.id, c.flete);
  return porCotizacion.size ? [...porCotizacion.values()].reduce((s, m) => s + m, 0) : null;
}
