// «Comparar OC»: una fila por producto (costeado · cotización elegida · OC · factura) y los totales de cada etapa.
// Sin imports: lo usan el servidor, la ventana y las pruebas.

export interface Celda { cantidad: number | null; precio: number | null; monto: number | null }
export interface FilaComparacion { producto: string; sku: string | null; costeo: Celda | null; cotizacion: Celda | null; oc: Celda | null; factura: Celda | null }
export interface LineaLeida { descripcion: string; cantidad: number | null; precio: number | null; monto: number | null }

/**
 * Pone cada línea de factura en la fila de la OC con la misma cantidad y el precio más parecido (hasta 5 %); a igualdad, en orden.
 * Si no hay, en la que tenga el mismo monto.
 * Lo que no calza queda en una fila propia: no se esconde ni se suma a otro producto.
 */
export function unirFactura(filas: FilaComparacion[], lineas: LineaLeida[]): FilaComparacion[] {
  const libres = filas.map(f => ({ ...f }));
  const sueltas: FilaComparacion[] = [];
  for (const l of lineas) {
    let mejor: FilaComparacion | null = null; let dif = Infinity;
    for (const f of libres) {
      if (f.factura || !f.oc || f.oc.precio == null || l.precio == null || f.oc.cantidad !== l.cantidad) continue;
      const d = Math.abs(f.oc.precio - l.precio) / (f.oc.precio || 1);
      if (d <= 0.05 && d < dif) { mejor = f; dif = d; }
    }
    // Misma plata en otra unidad (combustible: la OC dice 1 y la factura 36,19 litros): calza por el monto.
    mejor ??= libres.find(f => !f.factura && f.oc?.monto != null && l.monto != null && Math.abs(f.oc.monto - l.monto) <= 2) ?? null;
    const celda = { cantidad: l.cantidad, precio: l.precio, monto: l.monto };
    if (mejor) mejor.factura = celda;
    else sueltas.push({ producto: l.descripcion, sku: null, costeo: null, cotizacion: null, oc: null, factura: celda });
  }
  return [...libres, ...sueltas];
}

/** Total neto de una etapa. `faltan` = productos de la OC que no tienen dato en esa etapa (el total no los incluye). */
export function totalEtapa(filas: FilaComparacion[], etapa: 'costeo' | 'cotizacion'): { neto: number | null; faltan: number } {
  const deOc = filas.filter(f => f.oc);
  const conDato = deOc.filter(f => f[etapa]?.monto != null);
  return { neto: conDato.length ? conDato.reduce((s, f) => s + f[etapa]!.monto!, 0) : null, faltan: deOc.length - conDato.length };
}

/** Parte un monto CON IVA en neto e IVA con la proporción de la OC (una OC exenta no tiene IVA). */
export function partirIva(total: number, oc: { neto: number; total: number }): { neto: number; iva: number } {
  const neto = oc.total > 0 ? Math.round(total * oc.neto / oc.total) : total;
  return { neto, iva: total - neto };
}
