// Validación del costeo contra los DOCUMENTOS de la licitación (16-dic-2026, pedido del dueño). Cruza el costeo
// con lo que costeo-validacion-fuentes.ts leyó (sin IA) del anexo económico y de las bases técnicas:
// qué falta, qué cantidad no coincide y qué no aparece. Si no logra leer una lista confiable lo dice
// («sin validar»): nunca da por bueno lo que no pudo comprobar. Puro, se prueba aparte.
import { sinPlural, type EstadoCosteoEditor } from '@/app/lib/costeo-editor-fusion';

export interface ItemDocumento { linea: number | null; nombre: string; cantidad: number; unidad?: string | null; cita?: string | null;
  /** El mismo nombre en singular o plural, tal como lo escribe OTRA parte de los documentos (ver conVariantes). */
  tambien?: string[] }
/** De dónde sale la cantidad de una fila del costeo. `cita` null = no se encontró la frase: sin verificar. */
export interface CitaFila { nombre: string; linea: number | null; cantidad: number; documento: string | null; cita: string | null }
export interface FuenteDocumento { documento: string; items: ItemDocumento[] }

const norm = (s: string) => s.toLowerCase().replace(/²/g, '2').replace(/³/g, '3').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Un «%» sin número delante es una fracción mal leída del PDF escaneado («GRAVILLA ¾» → «GRAVILLA %», 3477-112-LE26).
const PCT_SUELTO = /(?<![\d.,]\s?)%/g;
// Otros documentos leen «¾» como «3%». Solo sirve para cruzar con una fila que ya trae la fracción.
const PCT_EN_DOC = /(?<![\d.,]\s?)%|(?<![\d.,])\b[13]\s?%(?!\S)/g;
const FRACCION = /(\d\s+)?\b[1357]\s*\/\s*(2|4|8)\b|[½¼¾⅛⅜⅝⅞]/g;

function puntaje(fila: string, doc: string): number {
  // El documento trae el «%» mal leído y la fila ya está corregida: es el mismo producto.
  if (doc.search(PCT_EN_DOC) >= 0 && fila.search(FRACCION) >= 0 && norm(fila.replace(FRACCION, ' ')) === norm(doc.replace(PCT_EN_DOC, ' '))) return 2;
  const a = norm(fila), corto = norm(fila.split(' - ')[0]), b = norm(doc);
  if (!a || !b) return 0;
  if (a === b || corto === b) return 3;
  if (a.length >= 12 && a.replace(/ /g, '') === b.replace(/ /g, '')) return 3; // solo cambian los espacios («RH90%aRH99%»)
  const [c, l] = corto.length <= b.length ? [corto, b] : [b, corto];
  // Prefijo de palabras completas; si lo que sobra trae números («Silla N°5» contra «Silla»), no es el mismo.
  if (c.length >= 8 && l.startsWith(c + ' ') && !/\d/.test(l.slice(c.length))) return 2;
  return casiIgual(corto, b) ? 1 : 0;
}

// Mismo producto mal tipeado («MARTIN REFLEJO» / «MARTILLO REFLEJO», «RIÑON ACERO» / «RIÑON DE ACERO»):
// a lo más 2 letras de diferencia sin contar «de» ni plurales, y con los mismos números.
function casiIgual(a: string, b: string): boolean {
  const limpio = (s: string) => s.split(' ').filter(w => !/^(de|del|la|el)$/.test(w)).map(w => w.replace(/(?<=\w{3})s$/, '')).join(' ');
  const x = limpio(a), y = limpio(b);
  if (x.length < 10 || Math.abs(x.length - y.length) > 2 || x.replace(/\D+/g, ' ') !== y.replace(/\D+/g, ' ')) return false;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length] <= 2;
}

export interface ResultadoValidacion {
  estado: 'cuadra' | 'diferencias' | 'sin_validar';
  documentos: string[];
  comprobados: number;
  total: number;
  faltan: ItemDocumento[];
  cantidadDistinta: { nombre: string; linea: number | null; documento: number; costeo: number; fuente: string }[];
  noAparecen: string[];
  unidadDistinta: { nombre: string; linea: number | null; documento: string; costeo: string; fuente: string }[];
  contradicciones: string[];
  /** Donde la lectura de la IA (viabilidad) no coincide con el costeo. Solo puede objetar, nunca dar por bueno. */
  ia: string[];
  /** Mismo producto, pero el nombre no está escrito como en el documento (regla del dueño, 18-dic-2026). */
  nombreDistinto: { nombre: string; linea: number | null; documento: string; fuente: string }[];
  /** Nombres con señales de mala lectura: se revisan en el PDF aunque cuadren con el texto leído. */
  malLeidos: string[];
  /** Diferencias contra la lectura de la imagen del PDF. */
  imagen: string[];
  citas: CitaFila[];
}

/** La lista que leyó la IA en la viabilidad (la original, si el informe la guardó), como segunda lectura frente a la del código. */
export function lecturaDeInforme(informe: any): ItemDocumento[] {
  const m = [informe?.lectura_modelo, informe?.manifiesto_productos].find(l => Array.isArray(l) && l.length) ?? [];
  return m.filter((p: any) => p?.descripcion && Number(p.cantidad) > 0).map((p: any) => ({
    linea: Number(p.linea) || null, nombre: String(p.descripcion), cantidad: Number(p.cantidad),
    unidad: p.unidad_inferida ? null : p.unidad_medida || null,
  }));
}

const CUENTAN_IGUAL = new Set(['un', 'set', 'par', 'juego', 'kit', 'global']);
// «GL» puede ser global o galón: nunca se da por igual a «unidad» sin que alguien lo mire.
const cuentaComoUno = (texto: string) => CUENTAN_IGUAL.has(unidadNormal(texto)) && !/^\s*gl\.?\s*$/i.test(texto);
const otraUnidad = (doc: string | null | undefined, costeo: string) => {
  const u = unidadNormal(doc), uf = unidadNormal(costeo || 'UN');
  return !!u && u !== uf && !(cuentaComoUno(doc!) && cuentaComoUno(costeo || 'UN'));
};

/** Filas «NOMBRE | UNIDAD | CANTIDAD» de la lectura por imagen. */
export function filasDeImagen(texto: string): ItemDocumento[] {
  return texto.split('\n').flatMap(l => {
    const c = l.replace(/^\s*\||\|\s*$/g, '').split('|').map(x => x.trim());
    if (c.length !== 3 || !c[0]) return [];
    const cantidad = Number(c[2].replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'));
    return cantidad > 0 ? [{ linea: null, nombre: c[0], cantidad, unidad: c[1] && !/ilegible/i.test(c[1]) ? c[1] : null }] : [];
  });
}

// «½» y «1/2» son lo mismo; lo que se compara es el nombre con sus números.
const FRACCIONES: Record<string, string> = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
const conFracciones = (s: string) => norm(s.replace(/[½¼¾⅛⅜⅝⅞]/g, x => ` ${FRACCIONES[x]} `));
const soloLetras = (s: string) => conFracciones(s).replace(/\d+/g, ' ').replace(/\s+/g, ' ').trim();

// El nombre del costeo (entero, o antes del « - especificación») tiene que ser el del documento. Solo se perdonan
// mayúsculas, tildes, puntuación, el rubro antepuesto y la fracción que el PDF trae mal leída.
function mismoNombre(f: Fila, doc: string): boolean {
  return [f.detalle, f.sinRubro].some(d => {
    if (!d) return false;
    if (doc.search(PCT_EN_DOC) >= 0 && d.search(FRACCION) >= 0 && norm(d.replace(FRACCION, ' ')) === norm(doc.replace(PCT_EN_DOC, ' '))) return true;
    // El documento puede traer la marca tras « - » («… avellana - Coimsa»); el costeo la guarda aparte.
    return [d, d.split(' - ')[0]].some(x => [doc, doc.split(' - ')[0]].some(y => conFracciones(x) === conFracciones(y)));
  });
}

/** Diferencias entre la lectura por imagen y el costeo. Una fila que la imagen no trae no se reclama (puede estar en
 *  una página que no se miró) y un nombre ilegible no prueba nada. */
function objecionesImagen(filas: Fila[], items: ItemDocumento[]): string[] {
  const legibles = items.filter(i => !/ilegible/i.test(i.nombre));
  const filaDe = new Map<number, number>(), usadas = new Set<number>();
  const parear = (vale: (it: ItemDocumento, f: Fila) => boolean) => legibles.forEach((it, i) => {
    if (filaDe.has(i)) return;
    const j = filas.findIndex((f, k) => !usadas.has(k) && vale(it, f));
    if (j >= 0) { filaDe.set(i, j); usadas.add(j); }
  });
  const igual = (it: ItemDocumento, f: Fila) => conFracciones(it.nombre) === conFracciones(f.detalle.split(' - ')[0]);
  parear((it, f) => igual(it, f) && it.cantidad === f.cantidad);
  parear(igual);
  parear((it, f) => it.cantidad === f.cantidad && soloLetras(it.nombre) === soloLetras(f.detalle.split(' - ')[0]));
  parear((it, f) => it.cantidad === f.cantidad && puntaje(f.detalle, it.nombre) > 0);
  if (usadas.size < filas.length * 0.3) return []; // no es la misma lista
  return legibles.flatMap((it, i) => {
    const j = filaDe.get(i);
    if (j == null) return [`IMAGEN: «${it.nombre}» (${it.cantidad}) está en el PDF y no en el costeo`];
    const f = filas[j], nombre = f.detalle.split(' - ')[0], out: string[] = [];
    if (conFracciones(it.nombre).replace(/\D+/g, ' ') !== conFracciones(nombre).replace(/\D+/g, ' ')) out.push(`IMAGEN: «${nombre}»: en el PDF se lee «${it.nombre}»`);
    if (it.cantidad !== f.cantidad) out.push(`IMAGEN: «${nombre}»: en el PDF se lee cantidad ${it.cantidad} y el costeo tiene ${f.cantidad}`);
    if (otraUnidad(it.unidad, f.unidad)) out.push(`IMAGEN: «${nombre}»: en el PDF se lee la unidad «${it.unidad}» y el costeo tiene «${f.unidad || 'UN'}»`);
    return out;
  });
}

function objecionesIA(filas: Fila[], items: ItemDocumento[]): string[] {
  if (!items.length) return [];
  const c = cruzar(filas, { documento: 'IA', items });
  if (c.usados.size < filas.length * 0.6) return []; // no es la misma lista
  const out: string[] = [];
  filas.forEach((f, j) => {
    const i = c.itemDe.get(j);
    if (i == null) return;
    const it = items[i], nombre = f.detalle.split(' - ')[0], L = f.linea == null ? '' : `Línea ${f.linea} · `;
    if (it.cantidad !== f.cantidad) out.push(`IA: ${L}${nombre}: la IA leyó ${it.cantidad} y el costeo tiene ${f.cantidad}`);
    // La unidad NO se compara con la IA (regla del dueño, 21-dic-2026): solo vale la que escriben los documentos, y la IA la infiere («Saco» para «Cemento de 25 kg.»).
  });
  // «BOTAS PARA MOTORISTA» que leyó la IA es «PAR DE BOTAS PARA MOTORISTAS» del costeo: el nombre exacto se compara con los documentos, no con la IA.
  const sueltas = filas.filter((_, j) => !c.itemDe.has(j));
  const esta = (it: ItemDocumento) => sueltas.some(f => f.cantidad === it.cantidad && sinPlural(f.detalle.split(' - ')[0]) === sinPlural(it.nombre.split(' - ')[0]));
  items.forEach((it, i) => { if (!c.usados.has(i) && !esta(it)) out.push(`IA: ${it.linea == null ? '' : `Línea ${it.linea} · `}${it.nombre} (${it.cantidad}) está en la lectura de la IA y no en el costeo`); });
  return out;
}

interface Fila { detalle: string; cantidad: number; unidad: string; linea: number | null; sinRubro?: string }

// Rubro antepuesto al nombre («MOBILIARIO: LOCKER 1 PUERTA») que el documento no repite. Solo si lo comparten 3 filas
// o más, y como segunda forma de cruzar: «Silla: azul» suelto sigue siendo su propio nombre.
const RE_RUBRO = /^([^:]{3,40}):\s+(?=\S)/;
function conSinRubro(filas: Fila[]): Fila[] {
  const veces = new Map<string, number>();
  const rubro = (f: Fila) => norm(f.detalle.match(RE_RUBRO)?.[1] ?? '');
  for (const f of filas) if (rubro(f)) veces.set(rubro(f), (veces.get(rubro(f)) ?? 0) + 1);
  return filas.map(f => (veces.get(rubro(f)) ?? 0) >= 3 ? { ...f, sinRubro: f.detalle.replace(RE_RUBRO, '') } : f);
}

// Unidad comparable. «UN» es el relleno por defecto del costeo: solo se reclama cuando el documento pide otra cosa.
const UNIDADES: Record<string, string> = { un: 'un', u: 'un', und: 'un', unid: 'un', unidad: 'un', unidades: 'un', c: 'un', cu: 'un', caja: 'caja', cajas: 'caja', kit: 'kit', kits: 'kit', set: 'set', sets: 'set', juego: 'juego', juegos: 'juego', par: 'par', pares: 'par', global: 'global', gl: 'global', m: 'metro', mt: 'metro', mts: 'metro', metro: 'metro', metros: 'metro', kg: 'kilo', kl: 'kilo', kilo: 'kilo', kilos: 'kilo', l: 'litro', lt: 'litro', lts: 'litro', litro: 'litro', litros: 'litro', uni: 'un', gal: 'galon', gln: 'galon', galon: 'galon', galones: 'galon', tinetas: 'tineta', baldes: 'balde', sacos: 'saco', bidones: 'bidon', bolsas: 'bolsa', rollos: 'rollo', paquetes: 'paquete' };
export const unidadNormal = (s: string | null | undefined) => { const n = norm(s ?? '').replace(/ /g, ''); return UNIDADES[n] ?? n; };

function cruzar(filas: Fila[], fuente: FuenteDocumento) {
  // La línea solo exige coincidir si las dos partes separan líneas.
  const conLineas = new Set(fuente.items.map(i => i.linea)).size > 1 && new Set(filas.map(f => f.linea)).size > 1;
  const pares: { i: number; j: number; p: number }[] = [];
  fuente.items.forEach((it, i) => filas.forEach((f, j) => {
    if (conLineas && it.linea != null && f.linea != null && it.linea !== f.linea) return;
    const p = Math.max(puntaje(f.detalle, it.nombre), f.sinRubro ? puntaje(f.sinRubro, it.nombre) : 0);
    if (p) pares.push({ i, j, p: p * 2 + (f.cantidad === it.cantidad ? 1 : 0) });
  }));
  pares.sort((a, b) => b.p - a.p);
  const itemDe = new Map<number, number>(), usados = new Set<number>();
  for (const x of pares) if (!itemDe.has(x.j) && !usados.has(x.i)) { itemDe.set(x.j, x.i); usados.add(x.i); }
  return { fuente, itemDe, usados };
}

/** La lista más larga que DOS documentos distintos traen igual (8 de cada 10 productos, con la misma cantidad), o null. */
export function listaCorroborada(fuentes: FuenteDocumento[]): { fuente: FuenteDocumento; otro: string } | null {
  for (const a of fuentes.filter(f => f.items.length >= 3).sort((x, y) => y.items.length - x.items.length)) {
    const filas: Fila[] = a.items.map(i => ({ detalle: i.nombre, cantidad: i.cantidad, unidad: '', linea: i.linea }));
    const otro = fuentes.find(b => {
      if (b.documento === a.documento) return false;
      const c = cruzar(filas, b);
      return [...c.itemDe].filter(([j, i]) => filas[j].cantidad === b.items[i].cantidad).length >= Math.max(filas.length, b.items.length) * 0.8;
    });
    if (otro) return { fuente: a, otro: otro.documento };
  }
  return null;
}

/** Listas de productos de otros documentos que esta lista no trae (menos de 2 de cada 10 en común): puede que también se pidan. */
export function listasAparte(nombres: string[], fuentes: FuenteDocumento[]): FuenteDocumento[] {
  const filas: Fila[] = nombres.map(n => ({ detalle: n, cantidad: 0, unidad: '', linea: null }));
  const porDocumento = new Map<string, FuenteDocumento[]>();
  for (const f of fuentes) porDocumento.set(f.documento, [...(porDocumento.get(f.documento) ?? []), f]);
  return [...porDocumento.values()].flatMap(lecturas => {
    // Si CUALQUIER lectura del documento calza con la lista, el documento ya está representado.
    if (lecturas.some(f => cruzar(filas, f).usados.size >= f.items.length * 0.2)) return [];
    const mejor = lecturas.filter(f => f.items.length >= 5).sort((a, b) => b.items.length - a.items.length)[0];
    return mejor ? [mejor] : [];
  });
}

export function validarCosteo(estado: EstadoCosteoEditor, fuentes: FuenteDocumento[] | null | undefined, lecturaIA: ItemDocumento[] = [], lecturaImagen: ItemDocumento[] = []): ResultadoValidacion {
  const crudas: Fila[] = (estado.grupos || []).flatMap(g => (g.filas || []).map(f => ({ f, linea: f.lineaReal ?? g.linea ?? null })))
    .filter(x => x.f.detalle?.trim() && !x.f.esCostoAdicional && !x.f.agregadoPorCompras)
    .map(x => ({ detalle: x.f.detalle, cantidad: Number(x.f.cantidad) || 0, unidad: String((x.f as { unidad?: string }).unidad ?? ''), linea: x.linea }));
  const filas = conSinRubro(crudas);
  const vacio: ResultadoValidacion = { estado: 'sin_validar', documentos: [], comprobados: 0, total: filas.length, faltan: [], cantidadDistinta: [], noAparecen: [], nombreDistinto: [], unidadDistinta: [], contradicciones: [], ia: [], malLeidos: [], imagen: [], citas: [] };
  if (!filas.length) return vacio;
  const ia = objecionesIA(filas, lecturaIA);
  const malLeidos = filas.filter(f => f.detalle.search(PCT_SUELTO) >= 0).map(f => f.detalle.split(' - ')[0]);

  // Sirve como referencia la lectura que de verdad es la lista de este costeo: contiene el 60 % de las filas. Del
  // documento basta que calce el 30 %: un costeo MUY incompleto (78 de 208) tiene que salir «faltan», no «sin validar».
  const buenas = (fuentes ?? []).map(f => cruzar(filas, f))
    .filter(c => c.usados.size >= c.fuente.items.length * 0.3 && c.usados.size >= filas.length * 0.6)
    .sort((a, b) => b.usados.size - a.usados.size || b.fuente.items.length - a.fuente.items.length);
  const imagen = objecionesImagen(filas, lecturaImagen);
  if (!buenas.length) return ia.length || malLeidos.length || imagen.length ? { ...vacio, estado: 'diferencias', ia, malLeidos, imagen } : vacio;

  const principal = buenas[0];
  // Un segundo documento solo puede contradecir si se leyó bien: coincide con el costeo en 8 de cada 10 cantidades.
  const fiable = (c: ReturnType<typeof cruzar>) => [...c.itemDe].filter(([j, i]) => filas[j].cantidad === c.fuente.items[i].cantidad).length >= c.itemDe.size * 0.8;
  const porDoc = [principal, ...buenas.slice(1).filter(c => c.fuente.documento !== principal.fuente.documento && fiable(c))
    .filter((c, k, l) => l.findIndex(o => o.fuente.documento === c.fuente.documento) === k)];
  // ÍTEMS REPARTIDOS EN VARIOS DOCUMENTOS (2736-11-LE26: 114 materiales en el anexo 2 y 36 eléctricos en el anexo 1): las
  // filas que ningún documento grande trae se buscan en los demás. Vale el que calza casi entero (8 de cada 10) y con sus cantidades.
  const otros = (fuentes ?? []).filter(f => f.items.length >= 3 && !porDoc.some(p => p.fuente.documento === f.documento));
  for (;;) {
    const libres = filas.map((_, j) => j).filter(j => !porDoc.some(c => c.itemDe.has(j)));
    if (libres.length < 3) break;
    const mejor = otros.filter(f => !porDoc.some(p => p.fuente.documento === f.documento))
      .map(f => { const c = cruzar(libres.map(j => filas[j]), f); return { ...c, itemDe: new Map([...c.itemDe].map(([k, i]) => [libres[k], i])) }; })
      .filter(c => c.usados.size >= 3 && c.usados.size >= c.fuente.items.length * 0.8 && fiable(c))
      .sort((a, b) => b.usados.size - a.usados.size)[0];
    if (!mejor) break;
    porDoc.push(mejor);
  }
  const faltan = principal.fuente.items.filter((_, i) => !principal.usados.has(i));
  for (const c of porDoc.slice(1)) {
    if (c.usados.size < c.fuente.items.length * 0.8) continue; // no es la misma lista
    c.fuente.items.forEach((it, i) => { if (!c.usados.has(i) && !faltan.some(f => norm(f.nombre) === norm(it.nombre))) faltan.push(it); });
  }
  // Un documento que repite la tabla a medias no suma productos, SIEMPRE que otra lectura muestre la lista
  // completa con cada uno una sola vez y calce exacta con el costeo.
  if (buenas.some(c => c.usados.size === filas.length && c.fuente.items.length === filas.length)) {
    const clave = (i: ItemDocumento) => `${norm(i.nombre).replace(/ /g, '')}|${i.cantidad}`;
    const vistos = new Set([...principal.usados].map(i => clave(principal.fuente.items[i])));
    for (let k = faltan.length - 1; k >= 0; k--) if (vistos.has(clave(faltan[k]))) faltan.splice(k, 1);
  }
  const unidadDistinta: ResultadoValidacion['unidadDistinta'] = [];
  const contradicciones: string[] = [];
  const cantidadDistinta: ResultadoValidacion['cantidadDistinta'] = [];
  const noAparecen: string[] = [];
  const nombreDistinto: ResultadoValidacion['nombreDistinto'] = [];
  let comprobados = 0;
  filas.forEach((f, j) => {
    let vista = false, mal = false;
    const pedidos = porDoc.flatMap(c => { const i = c.itemDe.get(j); return i == null ? [] : [{ it: c.fuente.items[i], doc: c.fuente.documento }]; });
    if (new Set(pedidos.map(p => p.it.cantidad)).size > 1)
      contradicciones.push(`${f.detalle.split(' - ')[0]}: ${pedidos.map(p => `${p.doc} pide ${p.it.cantidad}`).join(' y ')}`);
    const conUnidad = pedidos.find(p => p.it.unidad && unidadNormal(p.it.unidad) !== unidadNormal(f.unidad || 'UN'));
    if (conUnidad) {
      mal = true;
      unidadDistinta.push({ nombre: f.detalle.split(' - ')[0], linea: f.linea, documento: String(conUnidad.it.unidad), costeo: f.unidad || 'UN', fuente: conUnidad.doc });
    }
    // Basta que UN documento lo escriba igual: otro puede traerlo mal leído.
    if (pedidos.length && !pedidos.some(p => [p.it.nombre, ...(p.it.tambien ?? [])].some(n => mismoNombre(f, n)))) {
      mal = true;
      nombreDistinto.push({ nombre: f.detalle.split(' - ')[0], linea: f.linea, documento: pedidos[0].it.nombre, fuente: pedidos[0].doc });
    }
    for (const c of porDoc) {
      const i = c.itemDe.get(j);
      if (i == null) continue;
      vista = true;
      const it = c.fuente.items[i];
      if (it.cantidad !== f.cantidad) {
        mal = true;
        cantidadDistinta.push({ nombre: f.detalle.split(' - ')[0], linea: f.linea, documento: it.cantidad, costeo: f.cantidad, fuente: c.fuente.documento });
      }
    }
    if (!vista) noAparecen.push(f.detalle.split(' - ')[0]);
    else if (!mal) comprobados++;
  });
  // La cita solo vale si dice la MISMA cantidad que tiene el costeo.
  const citas: CitaFila[] = filas.map((f, j) => {
    const hallada = porDoc.flatMap(c => { const i = c.itemDe.get(j); const it = i == null ? null : c.fuente.items[i]; return it?.cita && it.cantidad === f.cantidad ? [{ documento: c.fuente.documento, cita: it.cita }] : []; })[0];
    return { nombre: f.detalle.split(' - ')[0], linea: f.linea, cantidad: f.cantidad, documento: hallada?.documento ?? null, cita: hallada?.cita ?? null };
  });
  return {
    estado: faltan.length || cantidadDistinta.length || noAparecen.length || unidadDistinta.length || nombreDistinto.length || ia.length || malLeidos.length || imagen.length ? 'diferencias' : 'cuadra',
    documentos: porDoc.map(c => c.fuente.documento), comprobados, total: filas.length, faltan, cantidadDistinta, noAparecen, nombreDistinto, unidadDistinta, contradicciones, ia, malLeidos, imagen, citas,
  };
}

/** Lo que se muestra arriba del costeo. «ok» solo cuando TODO se pudo comprobar contra un documento. */
export function resumenValidacion(v: ResultadoValidacion): { nivel: 'ok' | 'error' | 'sin_validar'; titulo: string; lineas: string[] } {
  if (v.estado === 'sin_validar') return {
    nivel: 'sin_validar', titulo: 'Sin validar contra las bases: compara productos y cantidades a mano',
    lineas: [],
  };
  const doc = v.documentos.join(' y ');
  if (v.estado === 'cuadra') return { nivel: 'ok', titulo: `Validado: ${v.comprobados} de ${v.total} productos y cantidades cuadran con ${doc}`, lineas: [] };
  const L = (n: number | null) => (n == null ? '' : `Línea ${n} · `);
  return {
    nivel: 'error',
    titulo: v.faltan.length || v.cantidadDistinta.length || v.noAparecen.length || v.nombreDistinto.length || v.unidadDistinta.length
      ? `El costeo NO cuadra con ${doc}: corrige antes de cotizar`
      : v.ia.length ? 'La lectura de la IA y el costeo no coinciden: revisa contra las bases antes de cotizar'
      : v.imagen.length ? 'La imagen del PDF no coincide con el costeo: revísalo antes de cotizar'
      : 'Hay nombres mal leídos: revísalos en las bases antes de cotizar',
    lineas: [
      ...v.malLeidos.map(n => `REVISA: «${n}»: el «%» suelto suele ser una fracción mal leída (¾, ½ o ¼). Míralo en el PDF y corrige el nombre`),
      ...v.faltan.map(f => `FALTA: ${L(f.linea)}${f.nombre} (${f.cantidad})`),
      ...v.cantidadDistinta.map(c => `CANTIDAD: ${L(c.linea)}${c.nombre}: el documento pide ${c.documento} y el costeo tiene ${c.costeo} (${c.fuente})`),
      ...v.contradicciones.map(t => `LOS DOCUMENTOS NO COINCIDEN (pregunta en el foro): ${t}`),
      ...v.unidadDistinta.map(c => `UNIDAD: ${L(c.linea)}${c.nombre}: el documento pide «${c.documento}» y el costeo tiene «${c.costeo}» (${c.fuente})`),
      ...v.nombreDistinto.map(c => `NOMBRE: ${L(c.linea)}«${c.nombre}»: el documento dice «${c.documento}» (${c.fuente})`),
      ...v.noAparecen.map(n => `NO ESTÁ EN EL DOCUMENTO: ${n}`),
      ...v.ia,
      ...v.imagen,
    ],
  };
}

// ── Estados del costeo ───────────────────────────────────────────────────────────────────────────────────
// verificado (cuadra con los documentos) · confirmado (una persona lo comparó y firmó) · diferencias ·
// por_confirmar. Solo los dos primeros dejan exportar y enviar a aprobar.

/** Marca de lo que se firmó: productos, cantidades, unidades y líneas, más los documentos que había. Si cambia
 *  cualquiera de ellos (o llega una aclaración), la firma deja de valer. */
export function huellaCosteo(estado: EstadoCosteoEditor, documentos: string[]): string {
  const filas = (estado.grupos || []).filter(g => g.ofertamos !== false)
    .flatMap(g => (g.filas || []).filter(f => f.detalle?.trim() && !f.esCostoAdicional && !f.agregadoPorCompras)
      .map(f => `${f.lineaReal ?? g.linea ?? ''}|${norm(f.detalle)}|${Number(f.cantidad) || 0}|${unidadNormal((f as { unidad?: string }).unidad || 'UN')}`))
    .sort();
  const s = `${filas.join('\n')}\n#${[...documentos].sort().join('|')}`;
  let a = 5381, b = 52711;
  for (let i = 0; i < s.length; i++) { a = (Math.imul(a, 33) ^ s.charCodeAt(i)) >>> 0; b = (Math.imul(b, 31) ^ s.charCodeAt(i)) >>> 0; }
  return `${a.toString(36)}-${b.toString(36)}-${filas.length}`;
}

export interface Confirmacion { huella: string; por: string | null; en: string | null; nota: string | null }
export type EstadoControl = 'verificado' | 'confirmado' | 'diferencias' | 'por_confirmar';

/** REGLA del dueño (21-dic-2026): el control solo AVISA. Quien solo quiera saber si bloquea no necesita calcularlo. */
export const CONTROL_SOLO_AVISA: boolean = true;

export function controlDeCosteo(p: { validacion: ResultadoValidacion; incompleto: boolean; huella: string; confirmacion: Confirmacion | null }): { estado: EstadoControl; permitido: boolean } {
  // REGLA del dueño (21-dic-2026): el control solo AVISA, nunca bloquea exportar ni enviar a aprobar. `permitido` queda
  // siempre en true; el estado sigue diciendo si hay diferencias para que la pantalla alerte.
  if (p.confirmacion?.huella === p.huella) return { estado: 'confirmado', permitido: true };
  if (p.incompleto || p.validacion.estado === 'diferencias') return { estado: 'diferencias', permitido: true };
  return p.validacion.estado === 'cuadra' ? { estado: 'verificado', permitido: true } : { estado: 'por_confirmar', permitido: true };
}
