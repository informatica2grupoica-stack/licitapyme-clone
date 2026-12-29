// app/lib/lista-copiada.ts
// LA LISTA DEL COSTEO SE COPIA DE LA TABLA (24-dic-2026, pedido del dueño: «como lo hacíamos a mano»). El código copia
// nombre, cantidad y unidad de cada fila tal como están escritos; la lista de la IA solo sirve para RECONOCER cuál de
// las tablas es la de los productos y a qué línea va cada fila. Puro: sin red, sin IA, sin base de datos.
import { celdasDe, decodificarEntidades, esTablaDeReparto } from '@/app/lib/planilla-costeo-parser';
import { esFilaNoProducto } from '@/app/lib/fila-no-producto';
import { marcaQueAgrega } from '@/app/lib/costeo-editor-fusion';

export interface DocLista { nombre: string; categoria?: string | null; texto: string; metodo?: string | null }
export interface FilaCopiada { nombre: string; cantidad: number | null; unidad: string; linea: number | null; documento: string; texto: string }
export interface TablaLeida { documento: string; autoridad: number; filas: FilaCopiada[]; titulos: string[] }
export interface FilaIA { linea: number; descripcion: string; cantidad: number | null }
export interface ListaCopiada<T> {
  filas: { copia: FilaCopiada; ia: T | null; linea: number }[];
  documentos: string[];
  /** Filas de la IA que no están en la tabla: se conservan, por confirmar. */
  porConfirmar: T[];
  /** Filas de la IA que no son productos (títulos, «IVA», declaraciones) o que repiten uno ya copiado. */
  descartadas: T[];
}

const limpia = (s: string) => decodificarEntidades(s.replace(/<[^>]+>/g, ' ')).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

interface Celda { t: string; heredada: boolean } // heredada: viene de una celda unida de más arriba (rowspan)
interface Tabla { filas: Celda[][]; antes: string }

/** Las filas de un <table> con las celdas unidas repartidas en las columnas y filas que ocupan. */
function filasHtml(html: string): Celda[][] {
  const out: Celda[][] = [];
  const pendientes = new Map<number, { t: string; quedan: number }>();
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const fila: Celda[] = [];
    const baja = () => { for (let p = pendientes.get(fila.length); p && p.quedan > 0; p = pendientes.get(fila.length)) { p.quedan--; fila.push({ t: p.t, heredada: true }); } };
    for (const td of tr[1].matchAll(/<t[dh]([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      baja();
      const n = (a: string) => Math.min(Number(td[1].match(new RegExp(`${a}\\s*=\\s*["']?(\\d+)`, 'i'))?.[1] ?? 1) || 1, 200);
      const t = limpia(td[2]), alto = n('rowspan');
      for (let k = 0; k < n('colspan') && k < 40; k++) {
        if (alto > 1) pendientes.set(fila.length, { t, quedan: alto - 1 });
        fila.push({ t, heredada: false });
      }
    }
    baja();
    if (fila.length) out.push(fila);
  }
  return out;
}

function tablasDe(d: DocLista): Tabla[] {
  if (/<tr[\s>]/i.test(d.texto)) {
    const out: Tabla[] = [];
    let fin = 0;
    for (const m of d.texto.matchAll(/<table[\s\S]*?(?:<\/table>|$)/gi)) {
      out.push({ filas: filasHtml(m[0]), antes: limpia(d.texto.slice(Math.max(fin, m.index - 250), m.index)) });
      fin = m.index + m[0].length;
    }
    return out;
  }
  // Excel (una tabla por hoja) y Word antiguo (celdas separadas por tabulación).
  return d.texto.split(/^(?=--- Hoja: )/m).map(h => ({
    antes: h.match(/^--- Hoja: (.*?) ---/)?.[1] ?? '',
    filas: filasDeTexto(h).map(c => c.map(t => ({ t, heredada: false }))),
  }));
}

// Una celda de Excel puede traer saltos de línea dentro de las comillas: se juntan antes de separar las celdas.
function filasDeTexto(t: string): string[][] {
  const out: string[][] = [];
  let acum = '';
  for (const l of t.split('\n')) {
    acum = acum ? `${acum} ${l.trim()}` : l;
    if ((acum.match(/"/g) ?? []).length % 2 && acum.includes(',') && acum.length < 4000) continue;
    const c = celdasDe(acum);
    if (c) out.push(c);
    acum = '';
  }
  return out;
}

/** Cómo escribe los números esta columna. Excel llega con coma de miles y punto decimal («1,500» / «17.00»); Word y PDF,
 *  al revés, salvo que la propia columna muestre lo contrario («0.256» junto a «2.816»). */
function puntoEsDecimal(celdas: string[], excel: boolean): boolean {
  return excel || celdas.some(c => /^0\.\d+/.test(c) || /^\d+\.\d{1,2}(?!\d)/.test(c));
}
const RE_CANT = /^\$?\s*(\d+(?:[.,]\d+)*)\s*(.*)$/;
export function leerCantidad(celda: string, puntoDecimal: boolean): { cantidad: number; unidad: string } | null {
  const m = celda.replace(/^\(|\)$/g, '').trim().match(RE_CANT);
  if (!m || /%/.test(celda) || /d[ií]as?\b/i.test(m[2])) return null;
  let n = m[1];
  if (puntoDecimal) n = n.replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  else n = n.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const cantidad = Number(n);
  const unidad = m[2].replace(/^[\s\-–./(]+|[\s).]+$/g, '');
  return Number.isFinite(cantidad) && cantidad > 0 && unidad.length <= 25 ? { cantidad, unidad } : null;
}

const RE_LINEA = /\bl[ií]nea[\s_]*(?:de\s+producto\s*)?(?:n\s*[°ºo.]*\s*)?0*(\d{1,3})\b/i;
const lineaEn = (s: string) => { const m = s.match(RE_LINEA); return m ? Number(m[1]) : null; };

const RE_ECONOMICO = /econ[oó]mic|oferta|presupuesto|itemizad|cotizaci|precio/i;
// El convenio con que se financió la compra o el consumo de años anteriores traen otra lista, no la que se cotiza (2711-20-LP26).
const esAntecedente = (nombre: string) => /convenio|mandato|transferencia|hist[oó]ric/i.test(nombre) && !/bases/i.test(nombre);
/** 0 = formulario donde se cotiza · 1 = bases técnicas · 2 = lo demás. */
function autoridad(d: DocLista): number {
  if (RE_ECONOMICO.test(d.nombre) || /ECONOMIC/i.test(d.categoria ?? '')) return 0;
  return /TECNIC/i.test(d.categoria ?? '') || /t[eé]cnic|eett|ttr|tdr/i.test(d.nombre) ? 1 : 2;
}

// ── Reconocer productos ──────────────────────────────────────────────────────────────────────────────────
const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'para', 'con', 'por', 'en', 'un', 'una', 'mm', 'cm', 'tipo', 'similar', 'equivalente', 'superior']);
const junto = (s: string) => plano(s).replace(/ /g, '');
const palabras = (s: string) => new Set(plano(s).split(' ').filter(w => w && !VACIAS.has(w) && !/^[a-z]$/.test(w)).map(w => (/^[a-z]{4,}$/.test(w) ? w.replace(/(es|s)$/, '') : w)));
interface Marca { w: Set<string>; j: string }
const marca = (s: string): Marca => ({ w: palabras(s), j: junto(s) });
/** 0 = no es el mismo producto; más alto = más parecido. El OCR pega palabras («Maderacepillada1x2»): se compara también sin espacios. */
function parecido(a: Marca, b: Marca): number {
  if (!a.w.size || !b.w.size) return 0;
  if (a.j === b.j) return 1.6;
  let c = 0;
  for (const w of a.w) if (b.w.has(w)) c++;
  // Un párrafo largo contiene las palabras de cualquier producto: solo vale si lo nombra al comienzo.
  const [corto, largo] = a.w.size < b.w.size ? [a, b] : [b, a];
  if (largo.w.size > 25 && [...largo.w].slice(0, 15).filter(w => corto.w.has(w)).length < Math.min(corto.w.size, 15) * 0.66) return 0;
  if (c / Math.min(a.w.size, b.w.size) >= 0.66) return 0.5 + c / Math.max(a.w.size, b.w.size);
  const [x, y] = a.j.length < b.j.length ? [a.j, b.j] : [b.j, a.j];
  return x.length >= 12 && y.includes(x) ? 0.6 : 0;
}
interface Ref extends Marca { cantidad: number | null; i: number }
/** Índice por palabra: con 250 productos y miles de celdas, comparar todo contra todo demora segundos. */
function buscador(ia: Ref[]) {
  const por = new Map<string, Ref[]>();
  for (const x of ia) for (const w of x.w) por.set(w, [...(por.get(w) ?? []), x]);
  const memo = new Map<string, { x: Ref; p: number }[]>();
  return (texto: string) => {
    let r = memo.get(texto);
    if (!r) {
      const m = marca(texto);
      const cerca = new Set([...m.w].flatMap(w => por.get(w) ?? []));
      if (m.w.size <= 3 && m.j.length >= 12) for (const x of ia) cerca.add(x); // palabras pegadas
      r = [...cerca].map(x => ({ x, p: parecido(m, x) })).filter(q => q.p > 0);
      memo.set(texto, r);
    }
    return r;
  };
}

// ── Leer las tablas ──────────────────────────────────────────────────────────────────────────────────────
interface Columnas { ancho: number; nombre: number; cant: number; unidad: number; decimal: boolean; partes: number[] }
const RE_CAB_CANT = /\bcant(idad(es)?)?\b|\bcdad\b|^unidades$|^n de unidades/;
const RE_CAB_NOMBRE = /^(nombre|producto|articulo|descripcion|detalle|material|insumo|bien|especie|equipo|implemento|glosa)/;
const RE_CAB_UNIDAD = /^(unidad|unid|un|u|um|u m|formato|medida|unidad de medida|u de medida|unidad medida)$/;
const RE_UNIDAD = /^(un|u|uni|und|unid|unidad(es)?|c\/?u|kit|set|juegos?|jgo|par(es)?|cajas?|global|gl|gal(on(es)?)?|mts?2?3?|ml|m[23²³]?|metros?( lineal(es)?| cuadrados?| cubicos?)?|kgs?|kilos?|kilogramos?|grs?|gramos?|lts?|l|litros?|rollos?|sacos?|bolsas?|baldes?|tinetas?|bidon(es)?|tiras?|planchas?|paquetes?|packs?|resmas?|tarros?|tubos?|mes(es)?|hh|ton(eladas?)?|n°?)\.?$/i;
const sinTilde = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const RE_NO_ES_FILA = /^(sub\s*-?total|total|suma\b|neto\b|iva\b|i\.v\.a|valor\s|monto\s|costo\s+directo|gastos\s+generales|utilidad|puntaje|declaro\b|plazo\b|(de\s+)?\d+\s*(a|o|y)\s.*d[ií]as|(mayor|menor|m[aá]s|menos)\s+(a|de)\s+\d+\s*d[ií]as|(\d+\W+)?identificaci[oó]n\s+(del\s+)?(proponente|oferente))|(?<!precio\s*)M?\$\s*\d/i;

/** Qué columna trae el nombre y cuál la cantidad, según dónde aparecen los productos de la IA. No depende de cómo se
 *  llame el encabezado: «Bien o Servicio Requerido», «Partida» y «Equipamiento» son la misma columna. */
function columnasDe(filas: Celda[][], buscar: ReturnType<typeof buscador>, excel: boolean): Columnas | null {
  const cuenta = new Map<number, number>();
  for (const f of filas) cuenta.set(f.length, (cuenta.get(f.length) ?? 0) + 1);
  const ancho = [...cuenta].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  if (ancho < 2) return null;
  const mias = filas.filter(f => f.length === ancho);
  let nombre = -1, max = 0;
  for (let c = 0; c < ancho; c++) {
    const vistos = new Set<number>();
    let suma = 0;
    for (const f of mias) {
      if (f[c].heredada || !f[c].t) continue;
      const m = buscar(f[c].t).filter(q => !vistos.has(q.x.i)).sort((a, b) => b.p - a.p)[0];
      if (m) { vistos.add(m.x.i); suma += m.p; }
    }
    if (suma > max * 1.05) { max = suma; nombre = c; }
  }
  if (nombre < 0) return null;
  // La cantidad: la columna numérica que más coincide con la de la IA; si el encabezado la nombra, eso pesa.
  let cant = -1, mejor = 0;
  let decimal = excel;
  for (let c = 0; c < ancho; c++) {
    if (c === nombre) continue;
    const dec = puntoEsDecimal(mias.map(f => f[c].t), excel);
    let n = 0, igual = 0;
    for (const f of mias) {
      const q = leerCantidad(f[c].t, dec);
      if (!q || (q.unidad && !RE_UNIDAD.test(sinTilde(q.unidad)))) continue;
      n++;
      if (buscar(f[nombre].t).some(m => m.x.cantidad === q.cantidad)) igual++;
    }
    const titulos = mias.map(f => plano(f[c].t)).filter(t => t.length <= 60 && RE_CAB_CANT.test(t));
    if (!n && !titulos.length) continue;
    if (!titulos.length && mias.some(f => /\$|^(precio|valor|monto|presupuesto)/i.test(f[c].t))) continue; // precios
    // Sin encabezado que lo diga, hace falta que casi todas coincidan: podría ser el correlativo o el precio.
    if (!titulos.length && igual < Math.max(2, n * 0.7)) continue;
    const p = igual + (titulos.length ? 0.5 + n / 1000 : 0) + (titulos.some(t => /total/.test(t)) ? 0.2 : 0);
    if (p > mejor) { mejor = p; cant = c; decimal = dec; }
  }
  if (cant < 0) return null;
  let unidad = mias[0].findIndex((_, c) => c !== nombre && c !== cant && mias.some(f => RE_CAB_UNIDAD.test(plano(f[c].t))));
  if (unidad < 0) unidad = mias[0].findIndex((_, c) => c !== nombre && c !== cant && mias.filter(f => RE_UNIDAD.test(sinTilde(f[c].t))).length >= Math.max(2, mias.length * 0.5));
  // El nombre puede venir repartido en dos columnas («Sala de Espera | Silla», «Perfil | 40x40»): si la lista de la IA
  // junta las dos, se copian las dos.
  const partes = mias[0].map((_, c) => c).filter(c => {
    if (c === nombre) return true;
    if (c === cant || c === unidad) return false;
    let hay = 0, juntas = 0;
    for (const f of mias) {
      const base = palabras(f[nombre].t), propias = [...palabras(f[c].t)].filter(w => !base.has(w));
      if (!propias.length || /^[\d.,]+$/.test(f[c].t) || RE_UNIDAD.test(sinTilde(f[c].t))) continue;
      const refs = buscar(f[nombre].t);
      if (!refs.length) continue;
      hay++;
      if (refs.some(m => propias.filter(w => m.x.w.has(w)).length >= propias.length * 0.8)) juntas++;
    }
    return hay >= 2 && juntas >= hay * 0.6;
  });
  return { ancho, nombre, cant, unidad, decimal, partes };
}

const conCantidad = (t: TablaLeida) => t.filas.filter(f => f.cantidad != null).length >= t.filas.length * 0.6;

/** Las listas «producto + cantidad» de un documento. La que sigue en otra página se une; una copia va aparte. */
function tablasDeProductos(d: DocLista, buscar: ReturnType<typeof buscador>): TablaLeida[] {
  const excel = /excel/i.test(d.metodo ?? '') || /\.xlsx?$/i.test(d.nombre);
  const out: TablaLeida[] = [], lineaDoc = lineaEn(d.nombre.replace(/_/g, ' '));
  let col: Columnas | null = null, actual: FilaCopiada[] = [], titulos: string[] = [];
  const cerrar = () => { if (actual.length) out.push({ documento: d.nombre, autoridad: autoridad(d), filas: actual, titulos }); actual = []; titulos = []; };
  const clave = (f: FilaCopiada) => `${junto(f.nombre)}|${f.cantidad}|${f.linea}`;
  let cabecera = '';
  const rotulos = (f: Celda[], k: Columnas) => f.length === k.ancho && RE_CAB_CANT.test(plano(f[k.cant].t)) ? junto(f[k.nombre].t) + '|' + junto(f[k.cant].t) : '';
  for (const tabla of tablasDe(d)) {
    if (tabla.filas.some(f => esTablaDeReparto(f.map(x => x.t)))) continue; // repite por colegio lo ya listado
    const propias = columnasDe(tabla.filas, buscar, excel);
    // Sin productos conocidos pero con la misma forma o el mismo encabezado que la anterior: es la misma lista, en la página
    // siguiente o en la línea que sigue.
    const esFila = (f: Celda[], k: Columnas) => f.length === k.ancho && f[k.nombre].t !== f[k.cant].t && !!leerCantidad(f[k.cant].t, k.decimal);
    const sigue: boolean = !propias && !!col && actual.length > 0 && ((cabecera !== '' && tabla.filas.some(f => rotulos(f, col!) === cabecera))
      || (esFila(tabla.filas[0] ?? [], col) && tabla.filas.filter(f => esFila(f, col!)).length >= tabla.filas.length * 0.8));
    if (!propias && !sigue) continue;
    // Una coincidencia suelta en una tabla larga (criterios, multas, plazos) no la hace lista de productos. Salvo que traiga el
    // mismo encabezado que la anterior: es otra línea del mismo formulario y la IA leyó una sola fila (564953-95-LP26, 1 de 5).
    const mismoFormulario = !!propias && actual.length > 0 && cabecera !== '' && tabla.filas.some(f => rotulos(f, propias) === cabecera);
    if (propias && !mismoFormulario) { const conocidas = tabla.filas.filter(f => f.length === propias.ancho && buscar(f[propias.nombre].t).length).length; const conDatos = tabla.filas.filter(f => f.filter(x => x.t && !x.heredada).length >= 2).length; if (conocidas < Math.min(5, conDatos * 0.2)) continue; }
    if (propias && col && (propias.ancho !== col.ancho || propias.nombre !== col.nombre || propias.cant !== col.cant)) cerrar();
    if (propias) col = { ...propias, unidad: propias.unidad >= 0 ? propias.unidad : col && actual.length ? col.unidad : -1, partes: col && actual.length && col.partes.length > propias.partes.length ? col.partes : propias.partes };
    const k = col!;
    if (propias) cabecera = tabla.filas.map(f => rotulos(f, k)).find(Boolean) ?? (actual.length ? cabecera : '');
    let linea = lineaEn(tabla.antes.slice(-120)) ?? lineaDoc;
    const nuevas: FilaCopiada[] = [];
    for (const fila of tabla.filas) {
      const c = fila.map(x => x.t), llenas = [...new Set(c.filter(Boolean))];
      const titulo = llenas.find(t => t.length < 120 && lineaEn(t) != null);
      if (titulo && llenas.length <= 2) { linea = lineaEn(titulo); continue; }
      if (c.length !== k.ancho) continue;
      const nombre = [...new Set(k.partes.map(i => c[i]).filter(Boolean))].join(' ');
      if (c[k.nombre] === c[k.cant]) continue; // título que ocupa todas las columnas
      if (c[k.nombre].length < 2 || !/\p{L}{2}/u.test(nombre) || esFilaNoProducto(nombre) || RE_NO_ES_FILA.test(nombre)) continue;
      const celda = fila[k.cant].heredada ? '' : c[k.cant], q = leerCantidad(celda, k.decimal);
      if (celda && !q && !/^[\s\-–_.$]*$/.test(celda)) { titulos.push(nombre); continue; } // encabezado, «30%», «120 días»: no es una fila de compra
      const conocida = buscar(nombre).length > 0;
      if (!q && k.unidad >= 0 && !c[k.unidad]) titulos.push(nombre); // sin cantidad ni unidad, y las demás sí: título de un rubro
      if (!q && !conocida) continue;
      const u = (k.unidad >= 0 && c[k.unidad].length <= 25 && /^[^\\$*]*\p{L}[^\\$*]*$/u.test(c[k.unidad]) ? c[k.unidad] : '') || q?.unidad || '';
      nuevas.push({ nombre, cantidad: q?.cantidad ?? null, unidad: u, linea, documento: d.nombre, texto: c.filter((x, i) => x && x !== c[i - 1]).join(' · ').slice(0, 300) });
    }
    const ya = new Set(actual.map(clave));
    if (actual.length && nuevas.length && nuevas.filter(f => ya.has(clave(f))).length >= nuevas.length * 0.7) cerrar(); // la lista repetida en otro anexo
    actual.push(...nuevas);
  }
  cerrar();
  // En una tabla con cantidades, la fila sin cantidad ni unidad es un título. Si era un producto, la IA lo trae y queda por confirmar.
  for (const t of out) if (conCantidad(t)) t.filas = t.filas.filter(f => f.cantidad != null || RE_UNIDAD.test(sinTilde(f.unidad)));
  // «Cantidades» que solo cuentan 1, 2, 3…: es el correlativo.
  return out.filter(t => !(t.filas.length >= 4 && t.filas.slice(1).filter((f, i) => (f.cantidad ?? 0) - (t.filas[i].cantidad ?? 0) === 1).length >= (t.filas.length - 1) * 0.7));
}

/** Un formulario económico por cada línea («ANEXO ECONÓMICO Línea 1» … «Línea 5»): sus filas con la línea que dice el archivo.
 *  Solo si están TODAS las líneas de Mercado Público, una vez cada una. No necesita que la IA haya leído nada (3797-59-LE26). */
export function formulariosPorLinea(docs: DocLista[], lineasMP: number): { documentos: Set<string>; filas: (FilaIA & { unidad: string })[] } | null {
  const suyos = docs.map(d => ({ d, linea: lineaEn(d.nombre.replace(/_/g, ' ')) })).filter(x => x.linea != null && autoridad(x.d) === 0);
  if (lineasMP < 2 || suyos.length !== lineasMP || new Set(suyos.map(x => x.linea)).size !== lineasMP || suyos.some(x => x.linea! < 1 || x.linea! > lineasMP)) return null;
  const filas: (FilaIA & { unidad: string })[] = [];
  for (const { d, linea } of suyos) {
    const antes = filas.length;
    for (const { filas: f } of tablasDe(d)) {
      const h = f.findIndex(x => x.some(c => RE_CAB_CANT.test(plano(c.t))) && x.some(c => RE_CAB_NOMBRE.test(plano(c.t))));
      if (h < 0) continue;
      const cant = f[h].findIndex(c => RE_CAB_CANT.test(plano(c.t))), nombre = f[h].findIndex((c, i) => i !== cant && RE_CAB_NOMBRE.test(plano(c.t)));
      if (nombre < 0) continue;
      const unidad = f[h].findIndex((c, i) => i !== cant && i !== nombre && RE_CAB_UNIDAD.test(plano(c.t)));
      const mias = f.slice(h + 1).filter(x => x.length === f[h].length), dec = puntoEsDecimal(mias.map(x => x[cant].t), /\.xlsx?$/i.test(d.nombre));
      for (const x of mias) {
        const q = leerCantidad(x[cant].t, dec), t = x[nombre].t;
        if (q && /\p{L}{2}/u.test(t) && !esFilaNoProducto(t) && !RE_NO_ES_FILA.test(t)) filas.push({ linea: linea!, descripcion: t, cantidad: q.cantidad, unidad: x[unidad]?.t || q.unidad });
      }
    }
    if (filas.length === antes) return null;
  }
  return { documentos: new Set(suyos.map(x => x.d.nombre)), filas };
}

// ── Elegir la tabla y copiarla ───────────────────────────────────────────────────────────────────────────
/** Empareja cada fila de la tabla con a lo más una de la IA: por nombre; a igual nombre, misma cantidad y mismo orden. */
function emparejar(filas: FilaCopiada[], libres: Map<number, Ref>, buscar: ReturnType<typeof buscador>): Map<number, number> {
  const pares: { i: number; j: number; p: number }[] = [];
  filas.forEach((f, i) => { for (const { x, p } of buscar(f.nombre)) if (libres.has(x.i)) pares.push({ i, j: x.i, p: p + (f.cantidad != null && f.cantidad === x.cantidad ? 0.1 : 0) - Math.abs(i - x.i) / 1e6 }); });
  pares.sort((a, b) => b.p - a.p);
  const de = new Map<number, number>(), usados = new Set<number>();
  for (const x of pares) if (!de.has(x.i) && !usados.has(x.j)) { de.set(x.i, x.j); usados.add(x.j); }
  // Mismo lugar y misma cantidad entre dos vecinos ya emparejados: es la misma fila con otro nombre («Excavadora sobre orugas»).
  filas.forEach((f, i) => {
    const j = (de.get(i - 1) ?? (i === 0 ? -1 : NaN)) + 1;
    if (de.has(i) || Number.isNaN(j) || usados.has(j) || !libres.has(j) || libres.get(j)!.cantidad !== f.cantidad) return;
    if (i + 1 < filas.length && de.get(i + 1) !== j + 1) return;
    de.set(i, j); usados.add(j);
  });
  // Lo que quedó suelto de los dos lados: misma cantidad y una palabra larga en común («h) Contrabajo» = «Contrabajo Acústico»).
  if (de.size >= filas.length * 0.5) filas.forEach((f, i) => {
    if (de.has(i)) return;
    const w = [...palabras(f.nombre)].filter(x => x.length >= 5 && !/\d/.test(x));
    const x = [...libres.values()].filter(q => !usados.has(q.i) && q.cantidad === f.cantidad).map(q => ({ q, n: w.filter(y => q.w.has(y)).length })).filter(y => y.n).sort((a, b) => b.n - a.n)[0];
    if (x) { de.set(i, x.q.i); usados.add(x.q.i); }
  });
  return de;
}

/** Copia la lista de la(s) tabla(s) que reconocen la lista de la IA, o null si ninguna lo hace con claridad.
 *  `lineasMP`: cuántas líneas tiene en Mercado Público; la IA corta listas largas y no llega a nombrar las últimas. */
export function copiarLista<T extends FilaIA>(docs: DocLista[], leidas: T[], lineasMP = 0): ListaCopiada<T> | null {
  // Las líneas que la IA no nombró, o nombró con otro contenido (puso la 5 como 2), se reconocen por su propio formulario.
  const porLinea = formulariosPorLinea(docs.filter(d => d.texto && !esAntecedente(d.nombre)), lineasMP);
  const conIA = new Set(leidas.map(x => x.linea || 1));
  const leida = buscador(leidas.map((x, i) => ({ ...marca(x.descripcion), cantidad: x.cantidad, i })));
  const sinLeer = (linea: number) => { const suyas = porLinea!.filas.filter(x => x.linea === linea); return !conIA.has(linea) || suyas.filter(x => leida(x.descripcion).length).length < suyas.length * 0.5; };
  const faltan = new Set([...new Set(porLinea?.filas.map(x => x.linea))].filter(sinLeer));
  const ia: FilaIA[] = [...leidas, ...(porLinea?.filas.filter(x => faltan.has(x.linea)) ?? [])];
  if (!ia.length) return null;
  const refs = ia.map((x, i) => ({ ...marca(x.descripcion), cantidad: x.cantidad, i }));
  const buscar = buscador(refs);
  const tablas = docs.filter(d => d.texto && !esAntecedente(d.nombre)).flatMap(d => tablasDeProductos(d, buscar));
  const libres = new Map(refs.map(x => [x.i, x]));
  const elegidas: { t: TablaLeida; de: Map<number, number> }[] = [];
  // La tabla con las mismas cantidades que leyó la IA es la consolidada; otra puede traer el mismo listado repartido por sede.
  const acuerdo = (c: { t: TablaLeida; de: Map<number, number> }) => [...c.de].filter(([i, j]) => c.t.filas[i].cantidad != null && c.t.filas[i].cantidad === ia[j].cantidad).length >= c.de.size * 0.8;
  while (libres.size) {
    const cand = tablas.filter(t => !elegidas.some(e => e.t === t)).map(t => ({ t, de: emparejar(t.filas, libres, buscar) }))
      // La primera debe ser LA lista; las demás solo suman si casi todas sus filas faltaban.
      .filter(c => c.de.size >= Math.min(2, libres.size) && c.de.size >= c.t.filas.length * (elegidas.length ? 0.8 : 0.4));
    if (!cand.length) break;
    const tope = Math.max(...cand.map(c => c.de.size));
    const mejor = cand.filter(c => c.de.size >= tope * 0.9)
      .sort((a, b) => Number(conCantidad(b.t)) - Number(conCantidad(a.t)) || Number(acuerdo(b)) - Number(acuerdo(a)) || a.t.autoridad - b.t.autoridad || b.de.size - a.de.size || b.t.filas.length - a.t.filas.length)[0];
    elegidas.push(mejor);
    for (const j of mejor.de.values()) libres.delete(j);
  }
  if (!elegidas.length || ia.length - libres.size < (leidas.length || ia.length) * 0.7) return null;
  elegidas.sort((a, b) => Math.min(...a.de.values()) - Math.min(...b.de.values())); // en el orden de los documentos
  const lineas = new Set(ia.map(x => x.linea || 1));
  const filas = elegidas.flatMap(({ t, de }) => {
    let linea = ia[de.get(Math.min(...de.keys()))!].linea || 1;
    return t.filas.map((copia, i) => {
      const x = de.has(i) ? ia[de.get(i)!] : null;
      linea = (porLinea?.documentos.has(copia.documento) && copia.linea) || x?.linea || (copia.linea && (lineas.has(copia.linea) || (lineas.size > 1 && copia.linea <= lineasMP)) ? copia.linea : linea);
      // Mismas letras y solo cambian los espacios: el OCR pegó las palabras, se deja la escritura legible.
      const legible = x && junto(x.descripcion) === junto(copia.nombre) && x.descripcion.split(' ').length > copia.nombre.split(' ').length;
      return { copia: legible ? { ...copia, nombre: x.descripcion } : copia, ia: leidas[de.get(i)!] ?? null, linea };
    });
  });
  if (porLinea) filas.sort((a, b) => a.linea - b.linea);
  const titulos = elegidas.flatMap(e => e.t.titulos).map(marca);
  const copiados = filas.map(f => ({ j: junto(f.copia.nombre), cantidad: f.copia.cantidad }));
  const sobra = (x: FilaIA) => {
    const m = marca(x.descripcion);
    return m.j.length < 2 || esFilaNoProducto(x.descripcion) || RE_NO_ES_FILA.test(x.descripcion)
      || (x.cantidad == null && titulos.some(t => parecido(t, m) > 0))
      // Ya está copiada desde el formulario de su línea (la IA la había puesto en otra).
      || (!!porLinea && filas.some(f => !f.ia && f.copia.cantidad === x.cantidad && parecido(marca(f.copia.nombre), m) > 0))
      || (m.j.length >= 4 && copiados.some(c => (c.j.includes(m.j) || (c.j.length >= m.j.length * 0.6 && m.j.includes(c.j))) && (x.cantidad == null || c.cantidad === x.cantidad)));
  };
  const sueltas = leidas.filter((_, i) => libres.has(i));
  return { filas, documentos: [...new Set(elegidas.map(e => e.t.documento))], porConfirmar: sueltas.filter(x => !sobra(x)), descartadas: sueltas.filter(sobra) };
}

interface FilaManifiesto extends FilaIA { unidad_medida: string; unidad_inferida: boolean }
const nombres = (xs: string[]) => xs.slice(0, 15).map(x => `«${x.slice(0, 80)}»`).join('; ') + (xs.length > 15 ? ` y ${xs.length - 15} más` : '');

/** La lista de la viabilidad con las filas copiadas de la tabla. Todo lo que cambia respecto de la lectura de la IA sale en
 *  `aviso` con su nombre: nada entra ni sale en silencio. `pares` dice qué fila de la IA es cada fila copiada. */
export function manifiestoCopiado<T extends FilaManifiesto>(docs: DocLista[], ia: T[], lineasMP: number, nueva: (linea: number) => T): { lista: T[]; documento: string; aviso: string; pares: [T, T][] } | null {
  const k = copiarLista(docs, ia, lineasMP);
  if (!k) return null;
  const pares: [T, T][] = [], corregidas: string[] = [], sinCantidad: string[] = [];
  const lista = k.filas.map(({ copia, ia: x, linea }) => {
    const unidad = copia.unidad || (x && !x.unidad_inferida ? x.unidad_medida : '');
    const fila: T = { ...(x ?? nueva(linea)), linea, descripcion: copia.nombre, cantidad: copia.cantidad ?? x?.cantidad ?? null, unidad_medida: unidad, unidad_inferida: !unidad };
    if (x) pares.push([x, fila]);
    if (copia.cantidad == null) sinCantidad.push(copia.nombre);
    else if (x && x.cantidad !== copia.cantidad) corregidas.push(`${copia.nombre.slice(0, 60)}: ${x.cantidad ?? 'sin cantidad'} → ${copia.cantidad}`);
    return fila;
  });
  const documento = k.documentos.join(' + '), entraron = k.filas.filter(f => !f.ia).map(f => f.copia.nombre);
  const partes = [
    corregidas.length && `Cantidades corregidas según la tabla: ${nombres(corregidas)}.`,
    entraron.length && `Entraron por estar en la tabla y faltar en la lectura de la IA: ${nombres(entraron)}.`,
    k.porConfirmar.length && `POR CONFIRMAR, están en la lectura de la IA pero no en esa tabla (se dejaron al final de la lista): ${nombres(k.porConfirmar.map(x => x.descripcion))}.`,
    sinCantidad.length && `La tabla no trae cantidad y quedó la de la IA, confirmar: ${nombres(sinCantidad)}.`,
    k.descartadas.length && `Salieron por ser títulos o repetidos: ${nombres(k.descartadas.map(x => x.descripcion))}.`,
  ].filter(Boolean);
  return { lista: [...lista, ...k.porConfirmar], documento, pares,
    aviso: partes.length ? `Productos: la lista se copió de la tabla de "${documento}" (${lista.length} productos). ${partes.join(' ')}` : '' };
}

// ── El nombre es el del documento ────────────────────────────────────────────────────────────
const RE_NEXO = /^(de|del|la|el|los|las|para|con|por|en|y|o|a)$/;

/** Regla del dueño (24-dic-2026): el nombre del producto es el que está escrito en las bases administrativas, técnicas o anexos.
 *  El que la IA escribió a su manera se cambia por el texto del documento con las MISMAS palabras en el mismo orden («MAQUINA BARRER
 *  HOJAS» → «Máquina para barrer hojas»); la marca se deja solo si es literal. Con menos que eso no se adivina: no se toca y sale en
 *  `sinDocumento`. Mismo orden y largo que `lista`. */
export function nombresDelDocumento<T extends { descripcion: string; modelo?: string | null }>(docs: DocLista[], lista: T[]): { lista: T[]; sinDocumento: string[] } {
  const utiles = docs.filter(d => d.texto).sort((a, b) => autoridad(a) - autoridad(b));
  if (!utiles.length) return { lista, sinDocumento: [] };
  const limpios = utiles.map(d => limpia(d.texto)), textos = limpios.map(junto);
  const literal = (s: string) => { const j = junto(s); return !!j && textos.some(t => t.includes(j)); };
  // Sin tildes ni mayúsculas, letra por letra, para poder recortar el texto original en la misma posición.
  let planos: string[] | null = null;
  const comoEstaEscrito = (nombre: string): string | null => {
    const ws = plano(nombre).split(' ').filter(w => w && !RE_NEXO.test(w));
    if (ws.length < 2) return null;
    const re = new RegExp(`(?<![a-z0-9])${ws.map(w => (/^[a-z]{4,}$/.test(w) ? `${w.replace(/([^aeiou])es$/, '$1').replace(/s$/, '')}(?:e?s)?` : w)).join('[^a-z0-9]+(?:(?:de|del|la|el|los|las|para|con|por|en|y|o|a)[^a-z0-9]+){0,2}')}(?![a-z0-9])`);
    planos ??= limpios.map(t => Array.from({ length: t.length }, (_, i) => t[i].normalize('NFD')[0].toLowerCase()[0]).join(''));
    for (let i = 0; i < planos.length; i++) { const m = planos[i].match(re); if (m) return limpios[i].slice(m.index!, m.index! + m[0].length); }
    return null;
  };
  const sinDocumento: string[] = [];
  const corregida = lista.map(x => {
    let descripcion = x.descripcion;
    if (junto(descripcion) && !literal(descripcion)) {
      const escrito = comoEstaEscrito(descripcion);
      if (escrito) descripcion = escrito; else sinDocumento.push(descripcion);
    }
    const m = marcaQueAgrega(descripcion, x.modelo), modelo = m && literal(m) ? m : '';
    return descripcion === x.descripcion && modelo === (x.modelo ?? '') ? x : { ...x, descripcion, modelo };
  });
  return { lista: corregida, sinDocumento };
}
