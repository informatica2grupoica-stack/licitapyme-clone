// app/lib/compras-subcategoria-core.ts
// PROPUESTA DE SUBCATEGORÍA DE OBUMA PARA UN PRODUCTO QUE SE VA A COMPRAR. Solo propone: la persona revisa y cambia antes de crear.
// Sin imports: la usan el servidor, la pantalla y las pruebas.

/** SKU de servicio que YA existen en Obuma y se reutilizan (no se crea un producto nuevo por cada flete).
 *  Son de la cuenta de Obuma de Grupo ICA, la única con Obuma hoy; para otra empresa tendrán que salir de su configuración. */
export const SKU_FLETE_NACIONAL = '101';
export const SKU_FLETE_INTERNACIONAL = '102';

export function skuFijoDeServicio(p: { esServicio: boolean; servicioTipo: string | null; descripcion: string }): string | null {
  if (!p.esServicio || (p.servicioTipo && p.servicioTipo !== 'FLETE')) return null;
  return /internacional/i.test(p.descripcion) ? SKU_FLETE_INTERNACIONAL : SKU_FLETE_NACIONAL;
}

export const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** «El mismo nombre» para no crear dos veces un producto: ignora mayúsculas, tildes, espacios y signos («TRANSPORTE.», «100ML»),
 *  pero no junta medidas distintas: 1,5 no es 15, 1/2 no es 12, y 5% no es 5. */
export const claveNombre = (s: string) => (normalizar(s)
  .replace(/(\p{N}),(?=\p{N})/gu, '$1.').replace(/(\p{N})\s*([/-])\s*(?=\p{N})/gu, '$1$2')
  .match(/\p{N}+(?:[./-]\p{N}+)*|\p{L}+|[%+]/gu) ?? []).join(' ');

const VACIAS = new Set(['con', 'para', 'por', 'del', 'los', 'las', 'una', 'tipo', 'marca', 'modelo', 'color', 'unidad', 'set']);
export const palabras = (s: string) => [...new Set(normalizar(s).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !VACIAS.has(w)).map(w => w.replace(/(es|s)$/, '')))];

export interface ProductoCatalogo { id: string; nombre: string; codigo: string; subcategoriaId: string }
export interface Parecido extends ProductoCatalogo { puntaje: number; igualdad: number }
export type Indice = { p: ProductoCatalogo; t: string[] }[];

export const indexar = (catalogo: ProductoCatalogo[]): { filas: Indice; frecuencia: Map<string, number> } => {
  const filas = catalogo.map(p => ({ p, t: palabras(p.nombre) }));
  const frecuencia = new Map<string, number>();
  for (const f of filas) for (const w of f.t) frecuencia.set(w, (frecuencia.get(w) ?? 0) + 1);
  return { filas, frecuencia };
};

/** Productos del catálogo que más se parecen por nombre: las palabras raras pesan más y la primera (qué es) pesa doble.
 *  `igualdad` = palabras en común sobre todas las de los dos (1 = mismas palabras): sirve para avisar un posible duplicado. */
export function parecidos(nombre: string, indice: { filas: Indice; frecuencia: Map<string, number> }, n = 5): Parecido[] {
  const t = palabras(nombre);
  if (!t.length) return [];
  const total = indice.filas.length;
  return indice.filas.map(({ p, t: u }) => {
    const comunes = u.filter(w => t.includes(w));
    const puntaje = comunes.reduce((a, w) => a + Math.log(total / (indice.frecuencia.get(w) ?? 1) + 1) * (w === t[0] ? 2 : 1), 0) / Math.sqrt(u.length || 1);
    return { ...p, puntaje, igualdad: comunes.length / (new Set([...t, ...u]).size || 1) };
  }).filter(x => x.puntaje > 0).sort((a, b) => b.puntaje - a.puntaje).slice(0, n);
}

/** Verificación de duplicado sobre el nombre FINAL (el que se va a crear): `igual` = ya hay un producto con ese mismo nombre. */
export function verificarNombre(nombre: string, indice: { filas: Indice; frecuencia: Map<string, number> }): { igual: ProductoCatalogo | null; similares: Parecido[] } {
  const buscado = claveNombre(nombre);
  if (!buscado) return { igual: null, similares: [] };
  const igual = indice.filas.find(f => claveNombre(f.p.nombre) === buscado)?.p ?? null;
  return { igual, similares: parecidos(nombre, indice, 3).filter(x => x.id !== igual?.id) };
}

/** Código que le tocaría al `salto`-ésimo producto nuevo (0 = el próximo) de una subcategoría. */
export const codigoQueTocaria = (prefijo: string, proximo: number, salto: number) => `${prefijo}${String(proximo + salto).padStart(3, '0')}`;

/** Subcategoría que más se repite entre los parecidos, solo si el voto es claro (3 o más parecidos y 80 % del puntaje). */
export function votoClaro(lista: Parecido[], validas: Set<string>): string | null {
  const l = lista.filter(x => validas.has(x.subcategoriaId));
  if (l.length < 3) return null;
  const votos = new Map<string, number>();
  for (const x of l) votos.set(x.subcategoriaId, (votos.get(x.subcategoriaId) ?? 0) + x.puntaje);
  const [id, v] = [...votos].sort((a, b) => b[1] - a[1])[0];
  return v / l.reduce((a, x) => a + x.puntaje, 0) >= 0.8 ? id : null;
}

/** Líneas de una cotización leída cuyo precio unitario es el precio base asignado al producto: eso es lo que se está comprando. */
export function lineasCotizadas(documento: string | null, precioBase: number | null): string[] {
  if (!documento || precioBase == null) return [];
  const lineas: string[] = [];
  for (const l of documento.split('\n')) {
    const m = l.match(/^\s*\d+\.\s*(.+?)\s*\|.*?precio unitario\s+([\d.]+)/i);
    if (m && Math.abs(Number(m[2]) - precioBase) <= 1) lineas.push(m[1].trim());
  }
  return [...new Set(lineas)];
}

/** Varias líneas al mismo precio (bandeja, tijera, pinza): la que más palabras comparte con el producto de la licitación.
 *  Si empatan o ninguna calza se dejan las tres primeras. Puede equivocarse: la pantalla igual pide revisar el nombre. */
export function laQueCalza(lineas: string[], producto: string): string[] {
  const buscado = palabras(producto.split(' - ')[0]);
  const puntos = lineas.map(l => { const t = palabras(l); return buscado.filter(w => t.includes(w)).length; });
  const max = Math.max(0, ...puntos);
  const ganan = lineas.filter((_, i) => puntos[i] === max);
  return max && ganan.length === 1 ? ganan : lineas.slice(0, 3);
}

export interface ItemParaIA { id: number; licitacion: string; cotizado: string[] }
export interface SubcategoriaConEjemplos { id: string; nombre: string; ejemplos: string[] }

export function mensajesIA(subcategorias: SubcategoriaConEjemplos[], items: ItemParaIA[]): { role: 'system' | 'user'; content: string }[] {
  return [
    {
      role: 'system',
      content: `Clasificas productos para el catálogo de un ERP y armas su nombre.
Para cada producto:
- subcategoria: el id de UNA subcategoría de la lista, la que mejor describe QUÉ ES el producto. Los ejemplos son orientativos y algunos están mal clasificados: manda el nombre de la subcategoría. Usa la de ferretería solo para artículos de ferretería de verdad. Si ninguna calza, null.
- La subcategoria se elige SIEMPRE: con "cotizado" si viene, y si viene vacío con "licitacion".
- Los campos del nombre (tipo, atributo, medida, marca, modelo) salen SOLO de las líneas "cotizado" (lo que se compra), nunca de "licitacion". Si "cotizado" viene vacío, esos cinco van en null.
  tipo: qué es en 1 a 4 palabras. atributo: una característica distintiva corta. medida: medida o capacidad tal como está escrita. marca y modelo: tal como están escritos.
Responde SOLO JSON: {"items":[{"id":<número>,"subcategoria":<string|null>,"tipo":<string|null>,"atributo":<string|null>,"medida":<string|null>,"marca":<string|null>,"modelo":<string|null>}]}`,
    },
    {
      role: 'user',
      content: `SUBCATEGORÍAS (id · nombre · ejemplos):\n${subcategorias.map(s => `${s.id} · ${s.nombre} · ${s.ejemplos.join(' / ') || 'sin productos'}`).join('\n')}\n\nPRODUCTOS:\n${JSON.stringify(items)}`,
    },
  ];
}

export interface RespuestaIA { subcategoriaId: string | null; tipo: string; atributo: string; medida: string; marca: string; modelo: string }

/** El tropiezo típico de glm-4.7 aquí: `"tipo":Silla Comedor"` (le falta la comilla que abre) botaba la tanda entera de 22 productos.
 *  Todos estos campos son texto o null, así que se puede reponer sin inventar nada. */
export const reponerComillas = (json: string) => json.replace(/("(?:subcategoria|tipo|atributo|medida|marca|modelo)"\s*:)(?!\s*(?:null\b|"))\s*([^"{}]*")/g, '$1"$2');

/** Solo se acepta una subcategoría que exista; marca, modelo y medida tienen que estar escritos en la cotización. */
export function leerRespuestaIA(json: unknown, items: ItemParaIA[], subcategorias: { id: string; nombre: string }[]): Map<number, RespuestaIA> {
  const salida = new Map<number, RespuestaIA>();
  const lista = (json as { items?: unknown[] } | null)?.items;
  if (!Array.isArray(lista)) return salida;
  const soloAlfanum = (s: string) => normalizar(s).replace(/[^a-z0-9]/g, '');
  for (const r of lista as Record<string, unknown>[]) {
    const item = items.find(i => i.id === Number(r?.id));
    if (!item) continue;
    const doc = soloAlfanum(item.cotizado.join(' '));
    const libre = (v: unknown) => (doc && typeof v === 'string' ? v.trim().slice(0, 60) : '');
    const literal = (v: unknown) => { const s = libre(v); return s && soloAlfanum(s) && doc.includes(soloAlfanum(s)) ? s : ''; };
    // La IA a veces devuelve el nombre en vez del id (glm-4.7 lo hizo en la 3489-29): se aceptan los dos, solo si existen.
    const dicha = normalizar(String(r.subcategoria ?? ''));
    const sub = subcategorias.find(s => s.id === dicha || normalizar(s.nombre) === dicha);
    salida.set(item.id, {
      subcategoriaId: sub?.id ?? null,
      tipo: libre(r.tipo), atributo: libre(r.atributo), medida: literal(r.medida), marca: literal(r.marca), modelo: literal(r.modelo),
    });
  }
  return salida;
}

export interface Coincidencias { por: 'nombre' | 'tipo'; total: number; lista: ProductoCatalogo[] }

/** Todo lo que hay en Obuma con lo que se escribió (como al crear un SKU de a uno: «pala» muestra todas las palas): los que
 *  tienen TODAS las palabras; si ninguno, los de su mismo tipo (la primera palabra). */
export function coincidencias(nombre: string, indice: { filas: Indice; frecuencia: Map<string, number> }, max = 20): Coincidencias {
  const t = palabras(nombre);
  if (!t.length) return { por: 'nombre', total: 0, lista: [] };
  const con = (w: string[]) => indice.filas.filter(f => w.every(x => f.t.includes(x))).map(f => f.p);
  const todas = con(t);
  const l = todas.length ? todas : con(t.slice(0, 1));
  return { por: todas.length ? 'nombre' : 'tipo', total: l.length, lista: l.sort((a, b) => a.nombre.localeCompare(b.nombre)).slice(0, max) };
}

/** Sin línea cotizada, el nombre de partida es el del producto en la licitación y el costeo (sin la ficha que viene tras « - »). */
export const nombreDeLicitacion = (descripcion: string) => descripcion.split(' - ')[0].replace(/\s+/g, ' ').trim().slice(0, 120).toUpperCase();

/** Nombre para Obuma: tipo + atributo + medida + marca + modelo, sin repetir lo que ya quedó dicho. */
export function nombreObuma(partes: string[]): string {
  let n = '';
  for (const p of partes.map(x => x.trim()).filter(Boolean)) if (!normalizar(n).includes(normalizar(p))) n = n ? `${n} ${p}` : p;
  return n.toUpperCase();
}

/** Pide a la IA por tandas (`aLaVez` en paralelo). Una respuesta ilegible (en la 3489-29, una comilla de menos botó 22 productos) se
 *  vuelve a pedir partida en dos; devuelve cuántos productos quedaron sin respuesta. */
export async function pedirPorTandas<I, R>(items: I[], tamano: number, pedir: (tanda: I[]) => Promise<Map<number, R>>, aLaVez = 1): Promise<{ respuestas: Map<number, R>; sinRespuesta: number }> {
  const respuestas = new Map<number, R>();
  let sinRespuesta = 0;
  const una = async (tanda: I[]): Promise<void> => {
    try {
      const r = await pedir(tanda);
      if (!r.size) throw new Error('respuesta sin productos');
      r.forEach((v, k) => respuestas.set(k, v));
    } catch (e) {
      console.error('[compras-sku-propuesta] tanda de', tanda.length, 'falló:', String(e).slice(0, 200));
      if (tanda.length === 1) { sinRespuesta++; return; }
      const mitad = Math.ceil(tanda.length / 2);
      await una(tanda.slice(0, mitad)); await una(tanda.slice(mitad));
    }
  };
  const tandas = Array.from({ length: Math.ceil(items.length / tamano) }, (_, i) => items.slice(i * tamano, (i + 1) * tamano));
  for (let i = 0; i < tandas.length; i += aLaVez) await Promise.all(tandas.slice(i, i + aLaVez).map(una));
  return { respuestas, sinRespuesta };
}

// ── ¿YA EXISTE CON OTRO NOMBRE? Las palabras solas no bastan (un mismo perno se escribe de muchas formas): la IA da otros nombres,
// se juntan los candidatos del catálogo y la IA dice cuál es el mismo artículo. La persona decide.

const MAX_CANDIDATOS = 40;

/** Candidatos de Obuma para un producto: los parecidos por su nombre y por sus otros nombres, más todos los de su mismo tipo
 *  (la primera palabra), porque en «PERNO 3/8X3» lo que distingue son medidas cortas que el parecido por palabras no pesa. */
export function candidatos(nombre: string, otros: string[], indice: { filas: Indice; frecuencia: Map<string, number> }): ProductoCatalogo[] {
  const salida = new Map<string, ProductoCatalogo>();
  const sumar = (l: ProductoCatalogo[]) => { for (const p of l) if (salida.size < MAX_CANDIDATOS) salida.set(p.id, p); };
  sumar(parecidos(nombre, indice, 12));
  for (const o of otros.slice(0, 5)) sumar(parecidos(o, indice, 5));
  const tipos = new Set([nombre, ...otros].map(n => palabras(n)[0]).filter(Boolean));
  const orden = new Map(parecidos([nombre, ...otros].join(' '), indice, indice.filas.length).map((p, i) => [p.id, i]));
  sumar(indice.filas.filter(f => f.t.some(w => tipos.has(w))).map(f => f.p).sort((a, b) => (orden.get(a.id) ?? 1e9) - (orden.get(b.id) ?? 1e9)));
  return [...salida.values()];
}

export interface ItemBusqueda { id: number; nombre: string; detalle: string }

export function mensajesOtrosNombres(items: ItemBusqueda[]): { role: 'system' | 'user'; content: string }[] {
  return [
    { role: 'system', content: `Eres comprador en Chile. Para cada producto escribe hasta 5 OTRAS formas en que podría estar anotado en un catálogo: sinónimos, nombre técnico o comercial, nombre chileno o abreviatura (ej.: fonendoscopio / estetoscopio; perno / bulón; plancha de yeso cartón / volcanita). Solo el nombre corto del artículo, sin medidas ni marcas.
Responde SOLO JSON: {"items":[{"id":<número>,"otros":[<string>]}]}` },
    { role: 'user', content: JSON.stringify(items.map(i => ({ id: i.id, nombre: i.nombre }))) },
  ];
}

export function leerOtrosNombres(json: unknown): Map<number, string[]> {
  const salida = new Map<number, string[]>();
  for (const r of ((json as { items?: any[] } | null)?.items ?? [])) {
    if (Array.isArray(r?.otros)) salida.set(Number(r.id), r.otros.filter((x: unknown) => typeof x === 'string').slice(0, 5));
  }
  return salida;
}

export type Veredicto = 'MISMO' | 'POSIBLE' | 'PARECIDO';
export interface Hallazgo { id: string; codigo: string; nombre: string; veredicto: Veredicto; por: string }
export interface ItemAJuzgar extends ItemBusqueda { candidatos: ProductoCatalogo[] }

export function mensajesMismoArticulo(items: ItemAJuzgar[]): { role: 'system' | 'user'; content: string }[] {
  return [
    { role: 'system', content: `Decides si un producto que se quiere crear en el catálogo de un ERP YA está con otro nombre. Para cada producto revisa SOLO sus candidatos.
- MISMO: es el mismo artículo: mismo tipo, y las medidas, material, terminación, capacidad, cantidad por envase, marca y modelo que se indiquen coinciden (vale escrito distinto, abreviado, en otro orden o en unidades equivalentes).
- POSIBLE: puede ser el mismo, pero a uno de los dos le falta un dato para asegurarlo.
- PARECIDO: mismo tipo de artículo pero algún dato es distinto (otra medida, material, modelo o envase).
No pongas los candidatos que son otra cosa (un accesorio o repuesto del producto es otra cosa). Máximo 4 por producto, primero los MISMO. "por": en pocas palabras, qué coincide o qué difiere.
Devuelve TODOS los productos, con "candidatos": [] si ninguno sirve.
Responde SOLO JSON: {"items":[{"id":<número>,"candidatos":[{"id":<string>,"veredicto":"MISMO"|"POSIBLE"|"PARECIDO","por":<string>}]}]}` },
    { role: 'user', content: JSON.stringify(items.map(i => ({ id: i.id, nombre: i.nombre, detalle: i.detalle, candidatos: i.candidatos.map(c => ({ id: c.id, nombre: c.nombre })) }))) },
  ];
}

/** Solo se aceptan candidatos que de verdad se le mostraron. Un producto que la IA no devolvió queda sin respuesta (no «no existe»). */
export function leerMismoArticulo(json: unknown, items: ItemAJuzgar[]): Map<number, Hallazgo[]> {
  const salida = new Map<number, Hallazgo[]>();
  const orden: Veredicto[] = ['MISMO', 'POSIBLE', 'PARECIDO'];
  for (const r of ((json as { items?: any[] } | null)?.items ?? [])) {
    const item = items.find(i => i.id === Number(r?.id));
    if (!item || !Array.isArray(r.candidatos)) continue;
    const l: Hallazgo[] = [];
    for (const c of r.candidatos) {
      const p = item.candidatos.find(x => x.id === String(c?.id));
      const v = String(c?.veredicto || '').toUpperCase() as Veredicto;
      if (p && orden.includes(v)) l.push({ id: p.id, codigo: p.codigo, nombre: p.nombre, veredicto: v, por: String(c.por || '').slice(0, 120) });
    }
    salida.set(item.id, l.sort((a, b) => orden.indexOf(a.veredicto) - orden.indexOf(b.veredicto)).slice(0, 4));
  }
  return salida;
}
