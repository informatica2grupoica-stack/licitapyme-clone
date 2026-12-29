// app/lib/compras-precio-vs-costeo.ts
// ¿LA COTIZACIÓN ES MEJOR O PEOR QUE LO COSTEADO? — comparación PURA (sin red ni BD).
//
// Lo que audita Compras en una cotización es el PRECIO contra lo que el asistente costeó al ofertar
// (el costeo es presupuesto, no meta: spec §1.3.2). La comparación técnica contra las bases es otro
// trabajo, del Auditor Técnico con la ficha del producto: una cotización normalmente ni la trae.
//
// Ambos valores son NETOS por unidad. Hasta ±1 % se considera igual (redondeos, centavos de IVA).

export type VeredictoPrecio = 'MEJOR' | 'IGUAL' | 'PEOR' | 'SIN_COMPARAR';

export interface ComparacionPrecio {
  veredicto: VeredictoPrecio;
  /** cotizado − costeado: negativo = más barata que lo costeado. */
  diffMonto: number | null;
  /** diff sobre lo costeado, en % con un decimal. */
  diffPct: number | null;
}

export function compararPrecioConCosteo(cotizadoNeto: number | null | undefined, costeadoNeto: number | null | undefined, tolerancia = 0.01): ComparacionPrecio {
  if (cotizadoNeto == null || costeadoNeto == null || !(cotizadoNeto > 0) || !(costeadoNeto > 0)) return { veredicto: 'SIN_COMPARAR', diffMonto: null, diffPct: null };
  const diffMonto = Math.round(cotizadoNeto - costeadoNeto);
  const ratio = (cotizadoNeto - costeadoNeto) / costeadoNeto;
  const diffPct = Math.round(ratio * 1000) / 10;
  const veredicto: VeredictoPrecio = Math.abs(ratio) <= tolerancia ? 'IGUAL' : ratio < 0 ? 'MEJOR' : 'PEOR';
  return { veredicto, diffMonto, diffPct };
}

const pct = (n: number) => String(n).replace('.', ',');   // en Chile el decimal es coma, y no depende del ICU del servidor
const clp = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('es-CL')}`;

/** Desde esta diferencia (en %) el precio casi seguro no es comparable: otro producto, otra unidad o mal cargado. */
export const DIFERENCIA_SOSPECHOSA_PCT = 50;

/** Frase para la pantalla: siempre dice cuánto y en qué sentido, o qué falta para poder comparar. */
export function textoComparacionPrecio(c: ComparacionPrecio, cotizadoNeto: number | null, costeadoNeto: number | null): string {
  if (cotizadoNeto == null || !(cotizadoNeto > 0)) return 'Esta cotización no tiene un precio asignado a este producto. Asígnalo en «Asignar productos».';
  if (costeadoNeto == null || !(costeadoNeto > 0)) return 'El costeo no tiene un costo para esta línea, así que no hay contra qué comparar.';
  if (c.veredicto === 'SIN_COMPARAR' || c.diffMonto == null || c.diffPct == null) return 'No se puede comparar el precio de esta cotización con el costeo.';
  const base = `Cotizado ${clp(cotizadoNeto)} neto/u contra ${clp(costeadoNeto)} costeado`;
  const sospecha = Math.abs(c.diffPct) >= DIFERENCIA_SOSPECHOSA_PCT
    ? ' Una diferencia tan grande suele significar que la cotización es de OTRO producto, o que el precio o la unidad están mal cargados: revisa a qué producto está asignada.'
    : '';
  if (c.veredicto === 'IGUAL') return `${base}: prácticamente igual (${c.diffPct > 0 ? '+' : ''}${pct(c.diffPct)} %).`;
  return (c.veredicto === 'MEJOR'
    ? `${base}: es MÁS BARATA, ahorras ${clp(c.diffMonto)} por unidad (${pct(Math.abs(c.diffPct))} % menos).`
    : `${base}: es MÁS CARA, ${clp(c.diffMonto)} por unidad de más (${pct(c.diffPct)} % más). Negocia con el proveedor o pide otra cotización.`) + sospecha;
}

// ── Adicionales de una cotización ──────────────────────────────────────────────────────────────────
// Una cotización suele cotizar el producto "pelado" y lo demás aparte (quemador, bandejas…). El precio que
// se compara es el EFECTIVO: producto + adicionales, todo neto y por unidad del producto.

export interface AdicionalCotizacion { concepto: string; cantidad: number; precioUnitario: number }

/** Redondeo a centavos: los precios de una cotización con descuento llevan decimales ($5.454 − 5 % = $5.181,30) y redondear cada línea
 *  a peso entero descuadraba el total del documento (3789-30-LE26, Sinergia #319: $108.584 por set en vez de $108.588,26). */
export const aCentavos = (n: number): number => Math.round(n * 100) / 100;
export const totalAdicionales = (ads: AdicionalCotizacion[]): number =>
  aCentavos(ads.reduce((s, a) => s + (Number.isFinite(a.cantidad) && Number.isFinite(a.precioUnitario) ? a.cantidad * a.precioUnitario : 0), 0));

/** «Va incluido en otro producto» = base $0 y SIN precio propio. Un kit cotizado por componentes (base $0 + adicionales que suman el
 *  precio, 3789-30-LE26) tiene precio y se compra solo: no va incluido en nada. */
export const vaIncluidoEnOtro = (it: { precioBase?: number | null; precioUnitario: number | null }): boolean =>
  it.precioBase === 0 && !((it.precioUnitario ?? 0) > 0);

/** Elecciones «va incluido en otro» que quedaron solas: a ese PROVEEDOR no se le compra nada con precio. Se mira el proveedor y no la cotización:
 *  al renovar su cotización, el perno pasó a la nueva y la tuerca incluida quedó en la anterior (727202-72-LP26, DICRAN). */
export const incluidosSinSuProducto = <T extends { proveedor: string; precioBase?: number | null; precioUnitario: number | null }>(elegidos: T[]): T[] =>
  elegidos.filter(e => vaIncluidoEnOtro(e) && !elegidos.some(o => o.proveedor === e.proveedor && !vaIncluidoEnOtro(o)));

/** El despacho que la cotización cobra aparte (lo reparte `cargarFleteAProductos`) no lleva el descuento de los productos. */
export const CONCEPTO_DESPACHO = 'Despacho del proveedor';

/** Flete de la cotización que hay que SUMAR aparte al total: 0 si ya va repartido en el precio de los productos (si no, se contaba dos veces:
 *  CALVAC «Productos $3.148.081 + flete $15.000») o si su casilla está desmarcada (no se le compra el flete). */
export const fletePorSumar = (c: { fleteMonto?: number | null; fleteElegido?: boolean | null; items: Array<{ adicionales?: unknown[] | null }> }): number =>
  c.fleteElegido !== false && c.fleteMonto != null && c.fleteMonto > 0 && !c.items.some(i => i.adicionales?.some(a => (a as { concepto?: string }).concepto === CONCEPTO_DESPACHO)) ? c.fleteMonto : 0;

/** El flete que cobra la cotización: el de la cabecera o, si quedó a mano (cabecera vacía), el repartido en sus productos × lo que se pide. */
export function fleteDeLaCotizacion(c: { fleteMonto?: number | null; items: Array<{ productoId: number; adicionales?: unknown[] | null }> }, cantidadDe: (productoId: number) => number): number {
  if (c.fleteMonto != null && c.fleteMonto > 0) return c.fleteMonto;
  return aCentavos(c.items.reduce((s, i) => s + totalAdicionales(((i.adicionales ?? []) as AdicionalCotizacion[]).filter(a => a.concepto === CONCEPTO_DESPACHO)) * cantidadDe(i.productoId), 0));
}

/** NETO DEL DOCUMENTO: sus líneas (ya en CLP sin IVA) − el descuento general + el flete. El descuento no toca el flete.
 *  (759-30-LE26: CALVAC mostraba $3.244.980 y no $3.148.081; IMAHE $6.606.952, sin su 8 %.) */
export function netoDelDocumento(sumaLineas: number, descuentoPct: number | null | undefined, flete: number): { descuento: number; neto: number } {
  const descuento = descuentoPct != null && descuentoPct > 0 && descuentoPct < 100 ? Math.round(sumaLineas * descuentoPct / 100) : 0;
  return { descuento, neto: Math.round(sumaLineas - descuento + flete) };
}

/** Precio efectivo por unidad del producto. Sin precio base no hay precio efectivo (no se inventa uno solo con los adicionales).
 *  DESCUENTO SOBRE EL TOTAL (cómo lo hace la cotización y la factura, 16-nov-2026): si se pasa `descuentoPct`, el producto y sus piezas
 *  vienen a PRECIO DE LISTA y el descuento se aplica UNA vez a la suma, redondeando a centavos solo el resultado. Descontar pieza por pieza
 *  y redondear cada una acumulaba centavos (Sinergia: $108.588,30 por set en vez de $108.588,26 → $1,24 de más en el lote). */
export function precioEfectivo(base: number | null | undefined, ads: AdicionalCotizacion[], descuentoPct?: number | null): number | null {
  if (base == null || !Number.isFinite(base)) return null;
  const d = descuentoPct != null && descuentoPct > 0 && descuentoPct < 100 ? descuentoPct : 0;
  if (!d) return aCentavos(base + totalAdicionales(ads));   // con centavos: 52.597 − 7 % = 48.915,21 (× 250 = total impreso)
  const despacho = totalAdicionales(ads.filter(a => a.concepto === CONCEPTO_DESPACHO));
  const lista = base + ads.filter(a => a.concepto !== CONCEPTO_DESPACHO).reduce((s, a) => s + (Number.isFinite(a.cantidad) && Number.isFinite(a.precioUnitario) ? a.cantidad * a.precioUnitario : 0), 0);
  return aCentavos(lista * (100 - d) / 100 + despacho);
}

/** Monto del descuento del documento dentro del precio efectivo (para mostrarlo como una fila: «Descuento 5 % −$5.715,17»). */
export function descuentoDelPrecio(base: number | null | undefined, ads: AdicionalCotizacion[], descuentoPct: number | null | undefined): number {
  if (base == null || descuentoPct == null || !(descuentoPct > 0 && descuentoPct < 100)) return 0;
  const sinDesc = precioEfectivo(base, ads), conDesc = precioEfectivo(base, ads, descuentoPct);
  return sinDesc != null && conDesc != null ? aCentavos(sinDesc - conDesc) : 0;
}
