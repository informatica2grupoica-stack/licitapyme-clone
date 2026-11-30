// app/lib/compras-etiqueta-core.ts
// Núcleo puro de las etiquetas de despacho (sin PDF ni base de datos): formatos de papel, opciones que marca el usuario,
// texto seguro para la fuente estándar del PDF y ajuste de líneas.

/** Tamaños en puntos (1 pt = 1/72 pulgada). La lista se puede ampliar: el formato se escoge al imprimir. */
export const FORMATOS = {
  carta: { nombre: 'Carta', ancho: 612, alto: 792 },
  media_carta: { nombre: 'Media carta', ancho: 612, alto: 396 },
  termica_10x15: { nombre: '10 × 15 cm (térmica)', ancho: 283, alto: 425 },
} as const;
export type FormatoEtiqueta = keyof typeof FORMATOS;
export const FORMATO_POR_DEFECTO: FormatoEtiqueta = 'carta';

export interface OpcionesEtiqueta {
  formato: FormatoEtiqueta; bultos: number;
  logo: boolean; items: boolean; sku: boolean; cantidad: boolean; nombre: boolean;
  nroNota: boolean; cliente: boolean; direccion: boolean; licitacion: boolean;
}

const MAX_BULTOS = 200;
const bool = (v: unknown, def: boolean) => (v == null || v === '' ? def : v === true || v === 1 || v === '1' || v === 'true' || v === 'on');

/** Lee las opciones desde el query string (o un objeto). Lo desconocido o inválido cae al valor por defecto; nunca lanza. */
export function leerOpcionesEtiqueta(p: Record<string, unknown> | URLSearchParams): OpcionesEtiqueta {
  const g = (k: string): unknown => (p instanceof URLSearchParams ? p.get(k) : p[k]);
  const formato = String(g('formato') ?? '') as FormatoEtiqueta;
  const bultos = Math.round(Number(g('bultos')));
  return {
    formato: formato in FORMATOS ? formato : FORMATO_POR_DEFECTO,
    bultos: Number.isFinite(bultos) ? Math.min(MAX_BULTOS, Math.max(1, bultos)) : 1,
    logo: bool(g('logo'), true), items: bool(g('items'), true), sku: bool(g('sku'), true), cantidad: bool(g('cantidad'), true), nombre: bool(g('nombre'), true),
    nroNota: bool(g('nroNota'), true), cliente: bool(g('cliente'), true), direccion: bool(g('direccion'), false), licitacion: bool(g('licitacion'), false),
  };
}

/** La fuente estándar del PDF (WinAnsi) no dibuja todo Unicode: se cambia lo que no soporta para que nunca falle. */
const EXTRA_WINANSI = '–—‘’‚“”„•…€™‹›ŒœŠšŸŽž†‡ˆ‰';
export function textoSeguro(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFC').replace(/[\r\n\t]+/g, ' ')) {
    const c = ch.codePointAt(0)!;
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || EXTRA_WINANSI.includes(ch)) out += ch;
    else if (c === 0x2264 || c === 0x2265) out += c === 0x2264 ? '<=' : '>=';
    else out += '?';
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/** Parte un texto en líneas que caben en `ancho`; `medir` entrega el ancho de un tramo. Una palabra más larga que el ancho se corta. */
export function envolverTexto(texto: string, ancho: number, medir: (s: string) => number, maxLineas = Infinity): string[] {
  const lineas: string[] = [];
  let actual = '';
  const cerrar = () => { if (actual) { lineas.push(actual); actual = ''; } };
  for (const palabra of texto.split(' ').filter(Boolean)) {
    let w = palabra;
    while (medir(w) > ancho && w.length > 1) {   // palabra gigante: se corta
      let n = w.length - 1;
      while (n > 1 && medir(w.slice(0, n)) > ancho) n--;
      cerrar(); lineas.push(w.slice(0, n)); w = w.slice(n);
    }
    const prueba = actual ? `${actual} ${w}` : w;
    if (medir(prueba) <= ancho) actual = prueba;
    else { cerrar(); actual = w; }
  }
  cerrar();
  if (lineas.length > maxLineas) {
    const corto = lineas.slice(0, maxLineas);
    let ult = corto[maxLineas - 1];
    while (ult.length > 1 && medir(ult + '…') > ancho) ult = ult.slice(0, -1);
    corto[maxLineas - 1] = ult + '…';
    return corto;
  }
  return lineas;
}
