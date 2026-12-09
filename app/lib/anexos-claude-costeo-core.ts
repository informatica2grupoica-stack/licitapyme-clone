// app/lib/anexos-claude-costeo-core.ts
// Resumen del costeo digital de un negocio para el conector de Claude: por línea, costo, precio de venta y margen.
// Puro: usa las mismas fórmulas del editor (editorAFilasCosteo), nunca una cuenta propia.
import { editorAFilasCosteo, type EstadoCosteoEditor } from '@/app/lib/costeo-editor';

export interface OpcionesCosteo {
  /** Margen sobre la venta (%) bajo el cual una línea se marca como baja. Por defecto 20. */
  margenMinimo?: number;
  /** Quien solo puede mirar el costeo no ve el costo real pagado. */
  verCostoReal: boolean;
}

const redondear = (n: number | null, d = 1) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
/** Margen sobre la venta: (venta − costo) / venta. Un recargo de 27 % sobre el costo da 21,3 % de margen. */
const margenSobreVenta = (venta: number | null, costo: number | null) => (venta && costo != null && venta > 0 ? ((venta - costo) / venta) * 100 : null);

export function resumenCosteo(estado: EstadoCosteoEditor, op: OpcionesCosteo) {
  const minimo = Number.isFinite(op.margenMinimo as number) ? (op.margenMinimo as number) : 20;
  const realPorFila = new Map<string, number | null>();
  const sinPrecio: string[] = [];
  let costosAdicionales = 0;
  for (const g of estado.grupos || []) {
    if (g.ofertamos === false) continue;
    for (const f of g.filas || []) {
      if (f.esCostoAdicional) { costosAdicionales += Number(f.costoAdicionalNeto) || 0; continue; }
      if (f.agregadoPorCompras) continue;
      realPorFila.set(`${g.nombre}|${f.item}`, f.costoRealUnitario ?? null);
      if (f.valorConIva == null && (f.detalle?.trim() || f.cantidad != null)) sinPrecio.push(f.detalle?.trim() || `fila ${f.item}`);
    }
  }

  const filas = editorAFilasCosteo(estado);
  let costoTotal = 0, ventaTotal = 0;
  const lineas = filas.map(f => {
    const venta = f.precioTotalNeto, costo = f.costoTotalNeto;
    if (venta != null) ventaTotal += venta;
    if (costo != null) costoTotal += costo;
    const margen = margenSobreVenta(f.precioUnitarioSinDecimales, f.costoUnitarioNeto);
    const real = realPorFila.get(`${f.hoja}|${f.item}`) ?? null;
    return {
      linea: f.lineaPublicada, hoja: f.hoja, detalle: f.detalle, unidad: f.unidad, cantidad: f.cantidadOriginal,
      costo_unitario_neto: redondear(f.costoUnitarioNeto, 0), precio_unitario_venta_neto: f.precioUnitarioSinDecimales,
      costo_total_neto: redondear(costo, 0), precio_total_neto: venta,
      margen_sobre_venta_pct: redondear(margen),
      margen_bajo: margen != null && margen < minimo,
      sin_costo_cargado: f.costoUnitarioNeto == null,
      ...(op.verCostoReal ? { costo_real_unitario_neto: real } : {}),
    };
  });

  const costoConAdicionales = costoTotal + costosAdicionales;
  return {
    margen_minimo_pct: minimo,
    margen_se_calcula_sobre: 'la venta: (venta − costo) / venta. Un recargo de 27 % sobre el costo equivale a 21,3 % de margen.',
    recargo_global_pct: estado.margenVenta,
    totales: {
      costo_neto: redondear(costoConAdicionales, 0), venta_neta: redondear(ventaTotal, 0),
      utilidad_neta: redondear(ventaTotal - costoConAdicionales, 0),
      margen_sobre_venta_pct: redondear(margenSobreVenta(ventaTotal, costoConAdicionales)),
      costos_adicionales_neto: redondear(costosAdicionales, 0),
    },
    lineas_con_margen_bajo: lineas.filter(l => l.margen_bajo).length,
    lineas_sin_costo_cargado: sinPrecio,
    lineas,
  };
}
