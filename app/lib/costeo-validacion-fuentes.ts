// Lee «producto + cantidad» de los documentos de una licitación (anexo económico, bases técnicas) para validar el
// costeo. Reglas fijas, sin IA: es una comprobación independiente de la viabilidad. Solo servidor.
import { esTablaDeReparto, extraerTablaProductoCantidad, extraerListaNumeradaCantidadTotal, parsearPlanillaCosteo, reunirCeldasMultilinea } from '@/app/lib/planilla-costeo-parser';
import type { ItemDocumento, FuenteDocumento } from '@/app/lib/costeo-validacion';

export interface DocumentoTexto { nombre: string; categoria?: string | null; texto: string }

const RE_NO_PRODUCTO = /d[ií]as?\s+(h[aá]biles|corridos)|^(monto|total|sub\s?total|iva\b|plazo|puntaje|f\.?n\.?d\.?r)/i;
const RE_LINEA = /^(?:#+\s*)?(?:\*\*)?\s*L[IÍ]NEA\s*(?:N\s*[°ºo.]*\s*)?0*(\d{1,3})\b/i;
const RE_COL_UNIDAD = /^(unidad|u\.?\s?m(edida)?\.?$|u\/m|medida)/i;
const RE_ENTERO = /^\d{1,3}(?:\.\d{3})+$|^\d{1,6}$/;
const entero = (s: string) => Number(s.replace(/\./g, ''));
// La celda de cantidad a veces trae la unidad pegada («1000 mt.», «200 UN»): sin esto la fila se saltaba (633-90-LP26).
const RE_CANT_UNIDAD = /^(\d{1,3}(?:\.\d{3})+|\d{1,6})(?:[,.]0+)?\s*(mts?|metros?|un|und|unid|unidad(?:es)?|c\/u|kg|kilos?|lts?|litros?|rollos?|cajas?|kits?|sets?|pares|par|global|gal(?:[oó]n(?:es)?)?|gl|tinetas?|baldes?|sacos?|bidon(?:es)?|bid[oó]n)?\.?$/i;
function celdaCantidad(s: string | undefined): { cantidad: number; unidad?: string } | null {
  const m = (s ?? '').trim().match(RE_CANT_UNIDAD);
  return m ? { cantidad: entero(m[1]), ...(m[2] ? { unidad: m[2] } : {}) } : null;
}
const esNombre = (s: string) => s.length >= 4 && s.length <= 200 && /\p{L}{3}/u.test(s) && !/^\$|^(total|presupuesto|neto|iva|c[oó]digo|cantidad|precio|valor|producto tipo|unidad(es)?)\b/i.test(s);

/** Tablas de Word extraídas «una celda por renglón»: nombre y, justo debajo, la cantidad (con o sin la celda de
 *  unidad en medio). Solo cuenta después de un encabezado «Cantidad», y «LÍNEA N° X» fija la línea. */
function leerCeldas(texto: string): ItemDocumento[] {
  const L = texto.split('\n').map(s => s.replace(/\*\*/g, '').trim()).filter(Boolean);
  const out: ItemDocumento[] = [];
  let linea: number | null = null, enTabla = false;
  for (let i = 0; i < L.length; i++) {
    const m = L[i].match(RE_LINEA);
    if (m) { linea = Number(m[1]); enTabla = false; continue; }
    if (/^cant(idad|\.)?(\s*\(a\))?$/i.test(L[i])) {
      const conU = RE_COL_UNIDAD.test(L[i + 1] ?? '');
      if (!/^(detalle|descripci|producto|art[ií]culo)/i.test(L[i + (conU ? 2 : 1)] ?? '')) { enTabla = true; continue; }
      // «CANT · U.MEDIDA · DETALLE»: cada producto viene como cantidad, unidad, nombre.
      let k = i + 1;
      while (k < L.length && !RE_ENTERO.test(L[k])) { if (k - i > 5) break; k++; }
      for (; RE_ENTERO.test(L[k] ?? '') && esNombre(L[k + (conU ? 2 : 1)] ?? ''); k += conU ? 3 : 2)
        out.push({ linea, nombre: L[k + (conU ? 2 : 1)], cantidad: entero(L[k]), ...(conU ? { unidad: L[k + 1] } : {}) });
      enTabla = false; i = k - 1;
      continue;
    }
    if (/^anexo\s+n/i.test(L[i])) { enTabla = false; continue; }
    if (!enTabla || !esNombre(L[i])) continue;
    const directa = celdaCantidad(L[i + 1]) != null;
    const conUnidad = !directa && /^(un|u|unid\.?|unidad(es)?|kit|set|juego|par|caja|global)$/i.test(L[i + 1] ?? '') && RE_ENTERO.test(L[i + 2] ?? '');
    if (!directa && !conUnidad) continue;
    const celda = directa ? celdaCantidad(L[i + 1])! : { cantidad: entero(L[i + 2]), unidad: L[i + 1] };
    if (celda.cantidad > 0) out.push({ linea, nombre: L[i], ...celda });
    i += directa ? 1 : 2;
  }
  return out;
}

/** Fichas de las bases técnicas: «EQP-L01-P01 Silla escolar normada N°5 (590 unidades)». */
function leerFichas(texto: string): ItemDocumento[] {
  const out: ItemDocumento[] = [];
  let linea: number | null = null;
  for (const cruda of texto.split('\n')) {
    const s = cruda.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim();
    const m = s.match(RE_LINEA) ?? s.match(/^\d+(?:\.\d+)+\s+[A-Z]{2,4}-L0*(\d{1,3})\b/);
    if (m) linea = Number(m[1]);
    const f = s.match(/^(?:[A-Z]{2,4}(?:-[A-Z]?\d{1,3}){1,3}\s+|\d{1,3}[.)\-]+\s+)(.+?)\s*\((\d{1,3}(?:\.\d{3})*|\d{1,6})\s*(?:unidad(?:es)?|unid\.?|un\.?)\)\s*$/i);
    if (f && esNombre(f[1])) out.push({ linea, nombre: f[1], cantidad: entero(f[2]) });
  }
  return out;
}

// Celdas de cada fila de una tabla: HTML (documentos escaneados), «| a | b |» y CSV (planillas). Otra línea = [].
function filasDeTabla(texto: string): string[][] {
  const limpiar = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  if (/<tr[\s>]/i.test(texto)) return [...texto.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(r => [...r[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => limpiar(c[1])));
  return reunirCeldasMultilinea(texto.split('\n')).map(l => {
    const s = l.trim();
    if (s.startsWith('|')) return s.replace(/^\||\|$/g, '').split('|').map(limpiar);
    const celdas = [...s.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(m => limpiar(m[1].replace(/^"|"$/g, '').replace(/""/g, '"')));
    if (!s.endsWith(',')) celdas.pop(); // la expresión deja una celda vacía de más al final
    return celdas.length >= 4 ? celdas : [];
  });
}

/** Lee por COLUMNAS: busca el encabezado («Cantidad» + producto/descripción) y toma las celdas de esas columnas. Una
 *  tabla que sigue en otra página sin encabezado conserva las columnas mientras tenga el mismo número de celdas. */
function leerColumnas(texto: string): ItemDocumento[] {
  const out: ItemDocumento[] = [];
  let col: { n: number; nombre: number; cant: number; unidad: number } | null = null, linea: number | null = null;
  for (const c of filasDeTabla(texto)) {
    const l = c.join(' ').match(RE_LINEA);
    if (l) { linea = Number(l[1]); continue; }
    if (out.length && esTablaDeReparto(c)) { col = null; continue; } // anexo de reparto: repite lo ya listado
    const cant = c.findIndex(x => /^cant(idad|\.|$)/i.test(x));
    if (cant >= 0) {
      const busca = (re: RegExp) => c.findIndex((x, i) => i !== cant && re.test(x));
      let nombre = busca(/^(nombre|producto|especie|art[ií]culo|implemento)/i);
      if (nombre < 0) nombre = busca(/descripci|detalle|material|insumo|\bbien|glosa|equipo/i);
      if (nombre < 0) nombre = busca(/[ií]tem$/i); // «ÍTEM» suele ser el correlativo: solo si no hay otra
      col = nombre >= 0 ? { n: c.length, nombre, cant, unidad: busca(/^(unidad|u\.?\s?m\.?$|u\/m|medida|formato$)/i) } : null;
      continue;
    }
    if (!col || !c.length) continue;
    if (c.length !== col.n) { col = null; continue; } // empezó otra tabla
    const nombre = c[col.nombre], q = celdaCantidad(c[col.cant]);
    if (!esNombre(nombre) || !q || !(q.cantidad > 0)) continue;
    const unidad = (col.unidad >= 0 ? c[col.unidad] : '') || q.unidad || '';
    out.push({ linea, nombre, cantidad: q.cantidad, ...(unidad && unidad.length <= 12 ? { unidad } : {}) });
  }
  return out;
}

// Los Excel de costeo los genera el propio sistema desde la IA: validar contra ellos sería validarse a sí mismo.
const esCosteoPropio = (d: DocumentoTexto) => /costeo/i.test(d.nombre) || /costeo/i.test(d.categoria ?? '');

// Si las «cantidades» van de uno en uno (2, 3, 4…) se leyó el N° de ítem de la fila siguiente, no la cantidad.
function esNumeracion(items: ItemDocumento[]): boolean {
  if (items.length < 4) return false;
  const seguidas = items.slice(1).filter((it, i) => it.cantidad - items[i].cantidad === 1).length;
  return seguidas >= (items.length - 1) * 0.6;
}

function sinTablaRepetida(items: ItemDocumento[]): ItemDocumento[] {
  const veces = new Map<string, number>();
  const clave = (i: ItemDocumento) => `${i.linea}|${i.nombre.toLowerCase().replace(/\s+/g, ' ')}|${i.cantidad}`;
  for (const i of items) veces.set(clave(i), (veces.get(clave(i)) ?? 0) + 1);
  const n = [...veces.values()][0] ?? 0;
  if (n < 2 || [...veces.values()].some(v => v !== n)) return items; // solo si TODO viene repetido igual
  return items.filter((i, k) => items.findIndex(o => clave(o) === clave(i)) === k);
}

const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/** La frase del documento donde están juntos el producto y su cantidad: la fila de la tabla o, si la tabla viene
 *  «una celda por renglón», el nombre y la cantidad de abajo. null = no se encontró. */
function buscadorDeCitas(texto: string): (nombre: string, cantidad: number) => string | null {
  const filas = filasDeTabla(texto).filter(c => c.length > 1);
  const lineas = texto.split('\n').map(s => s.replace(/<[^>]+>/g, ' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return (nombre, cantidad) => {
    const n = plano(nombre).slice(0, 60);
    if (!n) return null;
    const fila = filas.find(c => c.some(x => plano(x).includes(n)) && c.some(x => !plano(x).includes(n) && celdaCantidad(x)?.cantidad === cantidad));
    if (fila) return fila.filter(Boolean).join(' · ');
    for (let i = 0; i < lineas.length; i++) {
      if (lineas[i].length > 250 || !plano(lineas[i]).includes(n)) continue;
      const q = [lineas[i + 1], lineas[i + 2]].find(x => celdaCantidad(x)?.cantidad === cantidad);
      if (q) return `${lineas[i]} · ${q}`;
      // «Chaleco balístico 155»: la cantidad va en el mismo renglón.
      if (plano(lineas[i]).split(n)[1]?.split(' ').some(t => celdaCantidad(t)?.cantidad === cantidad)) return lineas[i];
    }
    return null;
  };
}

export function fuentesDeDocumentos(docs: DocumentoTexto[]): FuenteDocumento[] {
  const out: FuenteDocumento[] = [];
  for (const d of docs) {
    if (!d.texto || esCosteoPropio(d)) continue;
    const doc = { nombre: d.nombre, categoria: d.categoria ?? null, texto: d.texto };
    const planilla = parsearPlanillaCosteo([doc])?.items ?? [];
    const lecturas: ItemDocumento[][] = [
      leerColumnas(d.texto), leerCeldas(d.texto), leerFichas(d.texto),
      ...[planilla, extraerTablaProductoCantidad([doc]), extraerListaNumeradaCantidadTotal([doc])]
        .map(l => l.filter(i => i.cantidad && i.cantidad > 0).map(i => ({ linea: i.linea || null, nombre: i.descripcion, cantidad: i.cantidad as number }))),
    ];
    const cita = buscadorDeCitas(d.texto);
    // Filas de criterios, plazos o totales que alguna lectura toma por productos.
    for (const items of lecturas.map(l => sinTablaRepetida(l.filter(i => !RE_NO_PRODUCTO.test(i.nombre.trim()))))) if (items.length >= 2 && !esNumeracion(items)) out.push({ documento: d.nombre, items: items.map(i => ({ ...i, cita: cita(i.nombre, i.cantidad) })) });
  }
  return out;
}

