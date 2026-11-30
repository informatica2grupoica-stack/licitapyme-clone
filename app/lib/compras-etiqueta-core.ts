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

/** Lo que se puede marcar al imprimir. El destinatario y el contenido de cada bulto van siempre: es una etiqueta de despacho. */
export interface OpcionesEtiqueta {
  formato: FormatoEtiqueta;
  logo: boolean; sku: boolean; nombre: boolean; nroNota: boolean; licitacion: boolean;
}

export const MAX_BULTOS = 200;
const bool = (v: unknown, def: boolean) => (v == null || v === '' ? def : v === true || v === 1 || v === '1' || v === 'true' || v === 'on');

/** Lee las opciones desde el query string (o un objeto). Lo desconocido o inválido cae al valor por defecto; nunca lanza. */
export function leerOpcionesEtiqueta(p: Record<string, unknown> | URLSearchParams): OpcionesEtiqueta {
  const g = (k: string): unknown => (p instanceof URLSearchParams ? p.get(k) : p[k]);
  const formato = String(g('formato') ?? '') as FormatoEtiqueta;
  return {
    formato: formato in FORMATOS ? formato : FORMATO_POR_DEFECTO,
    logo: bool(g('logo'), true), sku: bool(g('sku'), true), nombre: bool(g('nombre'), true), nroNota: bool(g('nroNota'), true), licitacion: bool(g('licitacion'), true),
  };
}

// ── Armado de bultos ──
export interface LineaEtiqueta { sku: string; nombre: string; cantidad: number }
/** `linea` es la posición del ítem en la nota; el SKU se guarda para detectar si la nota cambió después en Obuma. */
export interface ItemBulto { linea: number; sku: string; cantidad: number }
export interface Bulto { items: ItemBulto[] }
export interface Destinatario { nombre: string; direccion: string; comuna: string; atencion: string; telefono: string; ordenCompra: string; guia: string }
export interface Armado { bultos: Bulto[]; destinatario: Destinatario }

const redondear = (n: number) => Math.round(n * 1000) / 1000;

/** Limpia lo que llega del navegador o de la base: nunca lanza; descarta cantidades y posiciones inválidas. */
export function leerArmado(v: unknown): Armado {
  const o = (v && typeof v === 'object' ? v : {}) as { bultos?: unknown; destinatario?: unknown };
  const d = (o.destinatario && typeof o.destinatario === 'object' ? o.destinatario : {}) as Record<string, unknown>;
  const txt = (k: string, max = 300) => String(d[k] ?? '').trim().slice(0, max);
  const bultos = (Array.isArray(o.bultos) ? o.bultos : []).slice(0, MAX_BULTOS).map((b): Bulto => {
    const porLinea = new Map<number, ItemBulto>();
    for (const i of Array.isArray((b as Bulto)?.items) ? (b as Bulto).items.slice(0, 500) : []) {
      const linea = Number(i?.linea), cantidad = redondear(Number(i?.cantidad));
      if (!Number.isInteger(linea) || linea < 0 || !(cantidad > 0) || !Number.isFinite(cantidad)) continue;
      porLinea.set(linea, { linea, sku: String(i.sku ?? '').slice(0, 80), cantidad: redondear(cantidad + (porLinea.get(linea)?.cantidad ?? 0)) });
    }
    return { items: [...porLinea.values()].sort((a, c) => a.linea - c.linea) };
  });
  return {
    bultos,
    destinatario: { nombre: txt('nombre'), direccion: txt('direccion'), comuna: txt('comuna', 100), atencion: txt('atencion', 150), telefono: txt('telefono', 60), ordenCompra: txt('ordenCompra', 60), guia: txt('guia', 60) },
  };
}

/** Unidades de una línea ya puestas en los bultos. */
export const asignado = (bultos: Bulto[], linea: number) => redondear(bultos.reduce((s, b) => s + b.items.filter(i => i.linea === linea).reduce((t, i) => t + i.cantidad, 0), 0));

/** ¿El armado sigue calzando con la nota? (posición y SKU de cada ítem). */
export const armadoCalza = (lineas: LineaEtiqueta[], bultos: Bulto[]) => bultos.every(b => b.items.every(i => lineas[i.linea] != null && lineas[i.linea].sku === i.sku));

/** Unidades de la nota que no están en ningún bulto. No impide imprimir (se puede etiquetar solo lo que ya está embalado): se avisa. */
export const unidadesSinAsignar = (lineas: LineaEtiqueta[], bultos: Bulto[]) =>
  redondear(lineas.reduce((s, l, i) => s + Math.max(0, redondear(l.cantidad - asignado(bultos, i))), 0));

/** Lo que impide imprimir; lista vacía = se puede. */
export function revisarArmado(lineas: LineaEtiqueta[], armado: Armado): string[] {
  const { bultos, destinatario } = armado;
  if (!armadoCalza(lineas, bultos)) return ['La nota cambió en Obuma después de armar los bultos: hay que armarlos de nuevo.'];
  const problemas: string[] = [];
  if (!destinatario.nombre) problemas.push('Falta el nombre del destinatario.');
  if (!destinatario.direccion) problemas.push('Falta la dirección de despacho.');
  if (!bultos.length) problemas.push('No hay bultos.');
  bultos.forEach((b, k) => { if (!b.items.length) problemas.push(`El bulto ${k + 1} está vacío.`); });
  const sobran = redondear(lineas.reduce((s, l, i) => s + Math.max(0, redondear(asignado(bultos, i) - l.cantidad)), 0));
  if (sobran) problemas.push(`Hay ${sobran.toLocaleString('es-CL')} unidades de más.`);
  return problemas;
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
