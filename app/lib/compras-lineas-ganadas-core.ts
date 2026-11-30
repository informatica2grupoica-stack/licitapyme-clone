// QUÉ LÍNEAS DEL COSTEO SE GANARON y qué venta corresponde (30-nov-2026). Pura, sin base de datos, para poder probarla. Sin IA.
// Caso real 2827-72-LP26 (609): «Factura y cierre» sumaba las 4 líneas del costeo ($145.208.549) y solo se ganó la 4 ($25.749.900).
//
// REGLA: el acta dice qué líneas son nuestras, pero NO basta cruzar por número: el costeo puede numerar distinto (1004823-11-LE26: el acta
// dice línea 3 y el costeo la tiene como 1). Cada línea del costeo se reconoce en el acta por su CONTENIDO (cantidad y descripción); no por el
// precio, que el costeo puede tener distinto al adjudicado (3328-82-LE26: costeo $17,9M en lo ganado, acta y OC $20,7M). Si no se pueden
// reconocer todas (varias filas por línea), vale el cruce por número cuando los MONTOS cuadran con la OC o el acta. Si nada de eso alcanza y
// hay señales de líneas perdidas, se pregunta a una persona. Nunca se descarta una línea a ciegas.

export const TOLERANCIA_GANADAS = 0.005;   // 0,5 %: redondeos de precio unitario (2378-117-LP26: 0,05 %)

export interface VentaDeFila { linea: number | null; venta: number; cantidad?: number | null; detalle?: string | null }
export interface LineaDeActa {
  correlativo?: number | null; esNuestra?: boolean; rutProveedor?: string | null; cantidad?: number | string | null; montoUnitario?: number | string | null;
  descripcion?: string | null; producto?: string | null;
}

export interface OpcionLinea { linea: number; venta: number; segunActa: 'nuestra' | 'otro' | null; /** Número que tiene en el acta, si se reconoció. */ lineaActa: number | null }

export interface DecisionGanadas {
  /** completo = no hay nada que descartar · acta = descartadas solas · manual = las eligió una persona · revisar = hay que preguntar
   *  · ninguna = el acta dio a otro proveedor todas las líneas del costeo. */
  modo: 'completo' | 'acta' | 'manual' | 'revisar' | 'ninguna';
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

// Palabras que traen casi todas las descripciones del acta y no identifican nada.
const RELLENO = new Set(['segun', 'bases', 'tecnicas', 'tecnica', 'adjuntas', 'adjunto', 'acuerdo', 'especificaciones', 'especificacion', 'requeridas', 'incluye', 'linea', 'para', 'con', 'las', 'los', 'del', 'una', 'por']);
const palabras = (t: string) => new Set(t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(p => p.length >= 3 && !RELLENO.has(p)));

/** Parte de las palabras de la línea del acta que aparecen en la fila del costeo (0 a 1). */
function parecido(costeo: string, acta: string): number {
  const a = palabras(acta), c = palabras(costeo);
  if (!a.size) return 0;
  return [...a].filter(p => c.has(p)).length / a.size;
}

/** Reconoce cada línea del costeo (de UNA sola fila) en el acta: misma cantidad y descripción parecida. Con el mismo número basta la mitad
 *  de las palabras; con otro número se exige 70 % y que sea la única candidata. */
function reconocerEnActa(filas: VentaDeFila[], numeros: number[], acta: LineaDeActa[]): Map<number, LineaDeActa> {
  const out = new Map<number, LineaDeActa>();
  for (const n of numeros) {
    const suyas = filas.filter(f => f.linea === n);
    if (suyas.length !== 1 || !suyas[0].cantidad || !suyas[0].detalle) continue;
    const { cantidad, detalle } = suyas[0];
    const puntaje = (a: LineaDeActa) => Number(a.cantidad) === cantidad ? parecido(detalle!, String(a.descripcion || a.producto || '').split(/[\r\n]/)[0]) : 0;
    const mismoNumero = acta.find(a => Number(a.correlativo) === n);
    if (mismoNumero && puntaje(mismoNumero) >= 0.5) { out.set(n, mismoNumero); continue; }
    const otras = acta.filter(a => a.correlativo != null && puntaje(a) >= 0.7);
    if (otras.length === 1) out.set(n, otras[0]);
  }
  // Dos líneas del costeo no pueden ser la misma del acta: esas no cuentan como reconocidas.
  const usos = new Map<LineaDeActa, number>();
  for (const a of out.values()) usos.set(a, (usos.get(a) || 0) + 1);
  for (const [n, a] of out) if (usos.get(a)! > 1) out.delete(n);
  return out;
}

/** El acta escrita con la numeración del COSTEO (que es la de los productos de Compras), con el dueño según la decisión. Así los productos se
 *  marcan con la misma detección que la venta (1004823-11-LE26: las gafas ganadas, línea 1 del costeo y 3 del acta, salían «No adjudicada»). */
export function actaEnNumeracionDelCosteo<T extends LineaDeActa>(acta: T[], d: DecisionGanadas): T[] {
  const porNumero = (n: number) => acta.find(a => Number(a.correlativo) === n);
  const salida = new Map<number, T>();
  const usadas = new Set<T>();
  for (const o of d.opciones) {
    const original = o.lineaActa != null ? porNumero(o.lineaActa) : undefined;
    if (!original) continue;
    salida.set(o.linea, { ...original, correlativo: o.linea }); usadas.add(original);
  }
  for (const a of acta) {
    const n = Number(a.correlativo);
    if (a.correlativo != null && !usadas.has(a) && !salida.has(n)) salida.set(n, a);
  }
  if (d.modo === 'acta' || d.modo === 'manual') {
    for (const o of d.opciones) {
      const a = salida.get(o.linea);
      if (a) salida.set(o.linea, { ...a, esNuestra: d.ganadas.includes(o.linea), rutProveedor: a.rutProveedor || (d.ganadas.includes(o.linea) ? null : 'otro') });
    }
  }
  return [...salida.values()].sort((x, y) => Number(x.correlativo) - Number(y.correlativo));
}

export function decidirLineasGanadas(e: { filas: VentaDeFila[]; acta: LineaDeActa[]; ocNeto: number | null; manual: number[] | null }): DecisionGanadas {
  const ocNeto = e.ocNeto != null && e.ocNeto > 0 ? e.ocNeto : null;
  const nuestras = e.acta.filter(a => a.esNuestra);
  const sumaActa = nuestras.reduce((s, a) => s + (Number(a.cantidad) || 0) * (Number(a.montoUnitario) || 0), 0);
  const actaNeto = sumaActa > 0 ? Math.round(sumaActa) : null;

  const numeros = [...new Set(e.filas.map(f => f.linea).filter((n): n is number => n != null))].sort((a, b) => a - b);
  const delActa = new Set(nuestras.map(a => Number(a.correlativo)));
  const ajenas = new Set(e.acta.filter(a => a.correlativo != null && !a.esNuestra && String(a.rutProveedor || '').trim()).map(a => Number(a.correlativo)));
  const reconocidas = reconocerEnActa(e.filas, numeros, e.acta);
  const esAjena = (a: LineaDeActa) => !a.esNuestra && !!String(a.rutProveedor || '').trim();
  // Con TODAS reconocidas y su dueño claro, el acta responde sola, sin mirar precios.
  const todasReconocidas = numeros.length > 0 && numeros.every(n => reconocidas.has(n) && (reconocidas.get(n)!.esNuestra || esAjena(reconocidas.get(n)!)));
  const opciones: OpcionLinea[] = numeros.map(n => {
    const r = reconocidas.get(n);
    return {
      linea: n, venta: Math.round(e.filas.filter(f => f.linea === n).reduce((s, f) => s + f.venta, 0)),
      segunActa: r ? (r.esNuestra ? 'nuestra' : esAjena(r) ? 'otro' : null) : delActa.has(n) ? 'nuestra' : ajenas.has(n) ? 'otro' : null,
      lineaActa: r ? Number(r.correlativo) : null,
    };
  });
  const total = e.filas.reduce((s, f) => s + f.venta, 0);
  // Las filas sin número de línea no se pueden atribuir a ninguna: siempre quedan.
  const ventaDe = (ls: number[]) => e.filas.filter(f => f.linea == null || ls.includes(f.linea)).reduce((s, f) => s + f.venta, 0);
  const cruzaMontos = (v: number) => cuadra(v, ocNeto) || cuadra(v, actaNeto);

  let modo: DecisionGanadas['modo'] = 'completo';
  let ganadas = numeros;
  const manual = (e.manual || []).filter(n => numeros.includes(n));
  const candidatas = numeros.filter(n => delActa.has(n));
  if (manual.length) { modo = 'manual'; ganadas = numeros.filter(n => manual.includes(n)); }
  else if (todasReconocidas) {
    const mias = numeros.filter(n => reconocidas.get(n)!.esNuestra);
    if (!mias.length) modo = 'ninguna';   // no se descarta todo: quedaría una ficha sin venta ni costo
    else if (mias.length < numeros.length) { modo = 'acta'; ganadas = mias; }
  }
  else if (candidatas.length && candidatas.length < numeros.length && cruzaMontos(ventaDe(candidatas))) { modo = 'acta'; ganadas = candidatas; }
  // Las dos fuentes oficiales coinciden (el total de lo nuestro en el acta = la OC del cliente), todas las líneas ganadas existen en el costeo
  // con ese número, las demás son de otro proveedor y ningún contenido contradice la numeración: no hace falta que el costeo tenga esos precios.
  else if (actaNeto != null && cuadra(actaNeto, ocNeto) && candidatas.length === delActa.size && candidatas.length < numeros.length
    && numeros.every(n => delActa.has(n) || ajenas.has(n)) && [...reconocidas].every(([n, a]) => Number(a.correlativo) === n)) { modo = 'acta'; ganadas = candidatas; }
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
  if (modo === 'ninguna') avisos.unshift('El acta dio a otro proveedor todas las líneas del costeo: revisa si la licitación se readjudicó o si este negocio está perdido.');
  if (modo === 'revisar') avisos.unshift('No se puede saber con seguridad qué líneas ganamos: las líneas del costeo no se reconocen en el acta y los montos no cuadran con ella ni con la OC. Mientras no se confirme, el costo estimado incluye todas las líneas del costeo.');

  return { modo, excluir, ganadas, venta, fuenteVenta, avisos, opciones, ocNeto, actaNeto };
}
