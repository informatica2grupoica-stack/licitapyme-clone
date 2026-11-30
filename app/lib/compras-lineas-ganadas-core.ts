// QUÉ LÍNEAS DEL COSTEO SE GANARON y qué venta corresponde (30-nov-2026). Pura, sin base de datos, para poder probarla. Sin IA.
// Caso real 2827-72-LP26 (609): «Factura y cierre» sumaba las 4 líneas del costeo ($145.208.549) y solo se ganó la 4 ($25.749.900).
//
// REGLA: el acta dice qué líneas son nuestras, pero NO basta cruzar por número: el costeo puede numerar distinto (1004823-11-LE26: el acta
// dice línea 3 y el costeo la tiene como 1) o el acta no marcar ninguna. Por eso el cruce solo se aplica si los MONTOS cuadran con la OC
// del cliente o con el acta; si no cuadran y hay señales de líneas perdidas, se pregunta a una persona. Nunca se descarta una línea a ciegas.

export const TOLERANCIA_GANADAS = 0.005;   // 0,5 %: redondeos de precio unitario (2378-117-LP26: 0,05 %)

export interface VentaDeFila { linea: number | null; venta: number }
export interface LineaDeActa { correlativo?: number | null; esNuestra?: boolean; rutProveedor?: string | null; cantidad?: number | string | null; montoUnitario?: number | string | null }

export interface OpcionLinea { linea: number; venta: number; segunActa: 'nuestra' | 'otro' | null }

export interface DecisionGanadas {
  /** completo = no hay nada que descartar · acta = descartadas solas (montos cuadran) · manual = las eligió una persona · revisar = hay que preguntar. */
  modo: 'completo' | 'acta' | 'manual' | 'revisar';
  /** Líneas del costeo que NO se ganaron: salen de la venta y del costo. */
  excluir: number[];
  /** Líneas del costeo que quedan. */
  ganadas: number[];
  /** Venta neta a usar. null = la del costeo (ya sin las excluidas). */
  venta: number | null;
  fuenteVenta: 'oc' | 'acta' | 'costeo';
  avisos: string[];
  opciones: OpcionLinea[];
  ocNeto: number | null;
  actaNeto: number | null;
}

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const cuadra = (a: number, b: number | null) => b != null && b > 0 && Math.abs(a - b) <= Math.max(10, b * TOLERANCIA_GANADAS);

export function decidirLineasGanadas(e: { filas: VentaDeFila[]; acta: LineaDeActa[]; ocNeto: number | null; manual: number[] | null }): DecisionGanadas {
  const ocNeto = e.ocNeto != null && e.ocNeto > 0 ? e.ocNeto : null;
  const nuestras = e.acta.filter(a => a.esNuestra);
  const sumaActa = nuestras.reduce((s, a) => s + (Number(a.cantidad) || 0) * (Number(a.montoUnitario) || 0), 0);
  const actaNeto = sumaActa > 0 ? Math.round(sumaActa) : null;

  const numeros = [...new Set(e.filas.map(f => f.linea).filter((n): n is number => n != null))].sort((a, b) => a - b);
  const delActa = new Set(nuestras.map(a => Number(a.correlativo)));
  const ajenas = new Set(e.acta.filter(a => a.correlativo != null && !a.esNuestra && String(a.rutProveedor || '').trim()).map(a => Number(a.correlativo)));
  const opciones: OpcionLinea[] = numeros.map(n => ({
    linea: n, venta: Math.round(e.filas.filter(f => f.linea === n).reduce((s, f) => s + f.venta, 0)),
    segunActa: delActa.has(n) ? 'nuestra' : ajenas.has(n) ? 'otro' : null,
  }));
  const total = e.filas.reduce((s, f) => s + f.venta, 0);
  // Las filas sin número de línea no se pueden atribuir a ninguna: siempre quedan.
  const ventaDe = (ls: number[]) => e.filas.filter(f => f.linea == null || ls.includes(f.linea)).reduce((s, f) => s + f.venta, 0);
  const cruzaMontos = (v: number) => cuadra(v, ocNeto) || cuadra(v, actaNeto);

  let modo: DecisionGanadas['modo'] = 'completo';
  let ganadas = numeros;
  const manual = (e.manual || []).filter(n => numeros.includes(n));
  const candidatas = numeros.filter(n => delActa.has(n));
  if (manual.length) { modo = 'manual'; ganadas = numeros.filter(n => manual.includes(n)); }
  else if (candidatas.length && candidatas.length < numeros.length && cruzaMontos(ventaDe(candidatas))) { modo = 'acta'; ganadas = candidatas; }
  else if (!cruzaMontos(total) && numeros.length > 1) {
    const referencia = ocNeto ?? actaNeto;
    const sobraVenta = referencia != null && total > referencia * (1 + TOLERANCIA_GANADAS);
    if (numeros.some(n => ajenas.has(n)) || sobraVenta) modo = 'revisar';
  }
  const excluir = numeros.filter(n => !ganadas.includes(n));
  const ventaCosteo = ventaDe(ganadas);
  const avisos: string[] = [];

  let venta: number | null = null;
  let fuenteVenta: DecisionGanadas['fuenteVenta'] = 'costeo';
  const ocParcial = ocNeto != null && actaNeto != null && ocNeto < actaNeto * (1 - TOLERANCIA_GANADAS);
  if (ocParcial) {
    if (modo !== 'acta' && modo !== 'manual') { venta = actaNeto; fuenteVenta = 'acta'; }
    avisos.push(`La OC del cliente (${clp(ocNeto!)} neto) cubre solo una parte de lo adjudicado en el acta (${clp(actaNeto!)}): no se usa como venta total.`);
  } else if (ocNeto != null) {
    venta = ocNeto; fuenteVenta = 'oc';
    if (modo !== 'revisar' && !cuadra(ventaCosteo, ocNeto)) avisos.push(`El costeo de lo ganado suma ${clp(ventaCosteo)} de venta y la OC del cliente dice ${clp(ocNeto)} neto: revisa las líneas o los precios del costeo.`);
  }
  if (modo === 'revisar') avisos.unshift('No se puede saber con seguridad qué líneas ganamos: los montos del costeo no cuadran con la OC ni con el acta. Mientras no se confirme, el costo estimado incluye todas las líneas del costeo.');

  return { modo, excluir, ganadas, venta, fuenteVenta, avisos, opciones, ocNeto, actaNeto };
}
