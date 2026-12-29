// Lee «producto + cantidad» de los documentos de una licitación (anexo económico, bases técnicas) para validar el
// costeo. Reglas fijas, sin IA: es una comprobación independiente de la viabilidad. Solo servidor.
import { esTablaDeReparto, extraerTablaProductoCantidad, extraerListaNumeradaCantidadTotal, parsearPlanillaCosteo, reunirCeldasMultilinea } from '@/app/lib/planilla-costeo-parser';
import type { ItemDocumento, FuenteDocumento } from '@/app/lib/costeo-validacion';
import { esFilaNoProducto } from '@/app/lib/fila-no-producto';
import { tablasConEspecificacion, especificacionPorProducto, nombreConMedida } from '@/app/lib/especificaciones-tabla';

export interface DocumentoTexto { nombre: string; categoria?: string | null; texto: string }

const RE_NO_PRODUCTO = /d[ií]as?\s+(h[aá]biles|corridos)|^(monto|total|sub\s?total|iva\b|plazo|puntaje|garant[ií]a\s+m[ií]nima|f\.?n\.?d\.?r|calidad$|(apoderado|miembros?|integrantes?)(\s+utp)?$)/i;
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
const esNombre = (s: string) => s.length >= 4 && s.length <= 200 && /\p{L}{3}/u.test(s) && !/^[$¿]|^(total|presupuesto|neto|iva|c[oó]digo|cantidad|precio|valor|producto tipo|unidad(es)?)\b/i.test(s);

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
      // «Material | Cantidad | Descripción técnica»: el nombre va antes; leerlo al revés tomaba el N° de línea por cantidad (564953-95-LP26).
      const nombreAntes = /^(material|producto|art[ií]culo|nombre|bien|equip|insumo|especie|implemento)/i.test(L[i - 1] ?? '');
      if (nombreAntes || !/^(detalle|descripci|producto|art[ií]culo)/i.test(L[i + (conU ? 2 : 1)] ?? '')) { enTabla = true; continue; }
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
    const decimal = /^(\d{1,5})[.,](\d{1,2})$/.exec(c[col.cant].trim()); // «6.5» metros: con 3 cifras serían miles
    const nombre = c[col.nombre], q = decimal ? { cantidad: Number(`${decimal[1]}.${decimal[2]}`), unidad: undefined } : celdaCantidad(c[col.cant]);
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

// Un cuadro resumen al final del anexo («2 Materiales eléctricos, 3 Materiales de construcción, 4 …») trae el N° de
// rubro donde iría la cantidad: 5 o más seguidas, de a una, son numeración y no productos (1430525-7-LP26).
function sinNumeracionFinal(items: ItemDocumento[]): ItemDocumento[] {
  let n = 1;
  for (let i = items.length - 1; i > 0 && items[i].cantidad - items[i - 1].cantidad === 1; i--) n++;
  // Un «1» justo antes del cuadro es un producto de cantidad 1 que solo calza con la cuenta: se queda.
  if (n >= 5 && items[items.length - n].cantidad === 1) n--;
  return n >= 5 ? items.slice(0, items.length - n) : items;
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
    for (const items of lecturas.map(l => sinNumeracionFinal(sinTablaRepetida(l.filter(i => !RE_NO_PRODUCTO.test(i.nombre.trim())))))) if (items.length >= 2 && !esNumeracion(items)) out.push({ documento: d.nombre, items: items.map(i => ({ ...i, cita: cita(i.nombre, i.cantidad) })) });
  }
  return out;
}


/** Suma, por cada lectura, la misma con la medida de la tabla técnica en el nombre («Tornillos» → «Tornillos concreto de 8"»): así
 *  los nombra la viabilidad, y sin esto el control avisaba 131 diferencias en un costeo correcto (1274285-66-L126). */
export function conMedidas(fuentes: FuenteDocumento[], docs: DocumentoTexto[]): FuenteDocumento[] {
  // Con la tabla de cada documento por separado: uno escaneado puede traer la medida pegada («16mL/3») y otro bien.
  const porDocumento = docs.map(d => tablasConEspecificacion([d.texto])).filter(t => t.length);
  return [...fuentes, ...fuentes.flatMap(f => porDocumento.flatMap(tablas => {
    const espec = especificacionPorProducto(f.items, tablas);
    return espec.some(Boolean) ? [{ ...f, items: f.items.map((it, i) => (espec[i] ? { ...it, nombre: nombreConMedida(it.nombre, espec[i]!) } : it)) }] : [];
  }))];
}

/** Anota en cada ítem su nombre en singular o plural cuando los documentos también lo escriben así: las bases dicen «CASCO PARA MOTORISTA» y el
 *  formulario «CASCOS PARA MOTORISTAS» (2446-384-LE26). Solo vale lo escrito literal: un plural que ningún documento usa se sigue marcando. */
export function conVariantes(fuentes: FuenteDocumento[], docs: DocumentoTexto[]): FuenteDocumento[] {
  const soloPalabras = (s: string) => plano(s).replace(/[^a-z0-9]+/g, ' ').trim();
  const textos = docs.map(d => ` ${soloPalabras(d.texto)} `);
  const hallados = new Map<string, string[]>(); // cada documento se lee de varias formas: los nombres se repiten
  const buscar = (nombre: string): string[] => {
    const palabras = nombre.split(' ');
    if (palabras.filter(p => p.length > 3).length < 2) return []; // «CASCO» suelto aparece en cualquier frase
    const re = new RegExp(` (${palabras.map(p => /^[a-z]{4,}$/.test(p) ? `${p.replace(/([^aeiou])es$/, '$1').replace(/s$/, '')}(?:e?s)?` : p).join(' ')})(?= )`, 'g');
    return [...new Set(textos.flatMap(t => [...t.matchAll(re)].map(m => m[1])))].filter(x => x !== nombre);
  };
  return fuentes.map(f => ({ ...f, items: f.items.map(it => {
    const nombre = soloPalabras(it.nombre.split(' - ')[0]);
    if (!hallados.has(nombre)) hallados.set(nombre, buscar(nombre));
    const tambien = hallados.get(nombre)!;
    return tambien.length ? { ...it, tambien } : it;
  }) }));
}

// ── Lista oficial para el costeo ─────────────────────────────────────────────────────────────────────────
// El costeo solo lleva lo que la licitación pide: si el anexo económico (propuesta / formulario de oferta) se lee
// bien, su lista manda sobre la que armó la IA mezclando las bases técnicas (1430525-7-LP26: nombres con
// especificaciones agregadas, un producto partido en tres y otro duplicado).
const RE_DOC_ECONOMICO = /econ[oó]mic|propuesta|oferta|presupuesto|itemizad|cuadro/i;
const RE_DOC_NO_ECONOMICO = /declaraci[oó]n|jurada|plazo|requerimientos|uniones/i;

/** La lista de productos del anexo económico, o null si no hay uno que se lea con claridad (8 productos o más). */
export function listaDelAnexoEconomico(docs: DocumentoTexto[]): { documento: string; items: ItemDocumento[]; texto: string } | null {
  const candidatos = fuentesDeDocumentos(docs.filter(d => RE_DOC_ECONOMICO.test(d.nombre) && !RE_DOC_NO_ECONOMICO.test(d.nombre)))
    .map(f => ({ ...f, items: f.items.filter(i => !esFilaNoProducto(i.nombre) && !/^\(/.test(i.nombre.trim()) && i.nombre.length <= 150) }))
    .filter(f => f.items.length >= 8 && !f.items.some(i => !i.cantidad || i.cantidad <= 0))
    .sort((a, b) => b.items.length - a.items.length);
  return candidatos[0] ? { documento: candidatos[0].documento, items: candidatos[0].items, texto: docs.find(d => d.nombre === candidatos[0].documento)?.texto ?? '' } : null;
}

const RE_FORMULARIO_OFERTA = /(formulario|anexo)[^\n]{0,40}oferta\s+econ[oó]mica/i;
const RE_VACIAS_TITULO = /^(formulario|anexo|oferta|economica|item|punto|bases|tecnicas|descripcion|unidad|medida|cantidad|valor|unitario|total|hoja)$/;

/** Cada línea trae su propio formulario económico («FORMULARIO N°6 A», «6 B», «6 C»): la lista de cada línea es la de su
 *  formulario. Se unen por el título («…HOSPITAL DE DÍA ADULTO»), nunca por el orden; si alguno no calza con una sola
 *  línea de Mercado Público, null (1057417-293-LE26). */
export function formulariosPorLinea(docs: DocumentoTexto[], lineasMP: string[]): { linea: number; documento: string; items: ItemDocumento[]; texto: string }[] | null {
  if (lineasMP.length < 2) return null;
  const formularios = docs.filter(d => d.texto && !esCosteoPropio(d) && RE_FORMULARIO_OFERTA.test(d.texto.slice(0, 400)));
  if (formularios.length !== lineasMP.length) return null;
  const raices = (s: string) => new Set([...palabrasDe(s)].filter(w => !RE_VACIAS_TITULO.test(w)).map(w => w.slice(0, 7)));
  // El título es lo que está antes del encabezado de la tabla.
  const titulos = formularios.map(d => { const l = d.texto.split('\n').slice(0, 12), t = l.findIndex(x => /cantidad/i.test(x)); return raices(l.slice(0, t < 0 ? 5 : t).join(' ')); });
  const lineas = lineasMP.map(raices);
  const puntaje = (l: Set<string>, t: Set<string>) => { const c = [...l].filter(w => t.has(w)).length; return c ? c / (l.size + t.size - c) : 0; };
  const out: { linea: number; documento: string; items: ItemDocumento[]; texto: string }[] = [];
  for (let i = 0; i < lineas.length; i++) {
    const p = titulos.map(t => puntaje(lineas[i], t));
    const mejor = p.indexOf(Math.max(...p));
    if (p[mejor] < 0.25 || p.filter(x => x === p[mejor]).length > 1 || out.some(o => o.documento === formularios[mejor].nombre)) return null;
    const d = formularios[mejor];
    const items = leerColumnas(d.texto).filter(x => !RE_NO_PRODUCTO.test(x.nombre.trim()) && !esFilaNoProducto(x.nombre)).map(x => ({ ...x, linea: i + 1 }));
    if (items.length < 2 || esNumeracion(items)) return null;
    out.push({ linea: i + 1, documento: d.nombre, items, texto: d.texto });
  }
  return out;
}

const palabrasDe = (s: string) => new Set(plano(s).replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length > 2));
function similitud(a: string, b: string): number {
  const x = palabrasDe(a), y = palabrasDe(b);
  if (!x.size || !y.size) return 0;
  const comunes = [...x].filter(w => y.has(w)).length;
  // Entran las que comparten dos tercios de las palabras de la más corta (la IA agrega especificaciones); a igual calce, gana la más parecida.
  return comunes / Math.min(x.size, y.size) >= 0.66 ? comunes / Math.max(x.size, y.size) + 0.5 : 0;
}

export interface FilaLista { linea: number; descripcion: string; cantidad: number | null }

/** Deja la lista del anexo como lista del costeo (nombre y cantidad del anexo), conservando de la lista de la IA la
 *  línea y los demás datos de cada producto. null = no se puede asegurar que es la misma lista: no se toca nada. */
export function alinearConAnexo<T extends FilaLista>(manifiesto: T[], anexo: ItemDocumento[], nuevo: (it: ItemDocumento, linea: number) => T, textoAnexo = ''): { lista: T[]; sobran: string[]; agregados: string[]; cambiados: number } | null {
  if (manifiesto.length < 4 || anexo.length < 8 || anexo.length < manifiesto.length * 0.8) return null;
  const pares: { i: number; j: number; p: number }[] = [];
  anexo.forEach((it, i) => manifiesto.forEach((m, j) => {
    const p = similitud(it.nombre, m.descripcion);
    if (p > 0) pares.push({ i, j, p: p + (m.cantidad === it.cantidad ? 0.01 : 0) - Math.abs(i - j) / 1e6 });
  }));
  pares.sort((a, b) => b.p - a.p);
  const deAnexo = new Map<number, number>(), usadosM = new Set<number>();
  for (const x of pares) if (!deAnexo.has(x.i) && !usadosM.has(x.j)) { deAnexo.set(x.i, x.j); usadosM.add(x.j); }
  if (deAnexo.size < anexo.length * 0.7) return null; // no es la misma lista
  let linea = 1, cambiados = 0;
  const agregados: string[] = [];
  const lista = anexo.map((it, i) => {
    const j = deAnexo.get(i);
    if (j == null) { agregados.push(it.nombre); return nuevo(it, linea); }
    const m = manifiesto[j];
    linea = m.linea;
    if (m.descripcion !== it.nombre || m.cantidad !== it.cantidad) cambiados++;
    // La unidad es la que escribe el anexo; si no la trae, queda vacía (nunca la de la IA).
    const unidad = 'unidad_medida' in m ? { unidad_medida: it.unidad ?? '', unidad_inferida: !it.unidad } : {};
    return { ...m, descripcion: it.nombre, cantidad: it.cantidad, ...unidad };
  });
  // Lo que la IA tiene y el lector del anexo no calzó, pero el anexo lo escribe tal cual (celdas que el lector no supo leer, «2 tiras»), se queda.
  const textoPlano = plano(textoAnexo);
  const sobran: string[] = [];
  manifiesto.forEach((m, j) => {
    if (usadosM.has(j)) return;
    const mia = plano(m.descripcion);
    // …salvo que sea un trozo del nombre de un producto del anexo (la IA partió en dos una fila): ese sobra.
    if (textoPlano && mia.length >= 4 && textoPlano.includes(mia) && !lista.some(l => plano(l.descripcion).includes(mia))) lista.push(m); else sobran.push(m.descripcion);
  });
  return { lista, sobran, agregados, cambiados };
}

/** Deja cada línea con la lista de SU formulario económico. Una línea cuyo formulario trae menos que la lista y no calza no se toca. */
export function igualarAFormularios<T extends FilaLista>(manifiesto: T[], formularios: NonNullable<ReturnType<typeof formulariosPorLinea>>, nuevo: (it: ItemDocumento, linea: number) => T): { lista: T[]; sobran: string[]; agregados: string[]; cambiados: number } {
  const total = { lista: [] as T[], sobran: [] as string[], agregados: [] as string[], cambiados: 0 };
  for (const f of formularios) {
    const filas = manifiesto.filter(m => (m.linea || 1) === f.linea);
    const al = alinearConAnexo(filas, f.items, it => nuevo(it, f.linea), f.texto)
      ?? (f.items.length < filas.length ? { lista: filas, sobran: [], agregados: [], cambiados: 0 } : {
        lista: f.items.map(it => nuevo(it, f.linea)),
        sobran: filas.filter(m => !f.items.some(it => similitud(it.nombre, m.descripcion))).map(m => m.descripcion),
        agregados: f.items.filter(it => !filas.some(m => similitud(it.nombre, m.descripcion))).map(it => it.nombre), cambiados: 0,
      });
    total.lista.push(...al.lista.map(m => ({ ...m, linea: f.linea })));
    total.sobran.push(...al.sobran.map(s => `${s} (línea ${f.linea})`));
    total.agregados.push(...al.agregados.map(s => `${s} (línea ${f.linea})`));
    total.cambiados += al.cambiados;
  }
  const conocidas = new Set(formularios.map(f => f.linea));
  total.lista.push(...manifiesto.filter(m => !conocidas.has(m.linea || 1)));
  return total;
}
