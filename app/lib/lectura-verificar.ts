// app/lib/lectura-verificar.ts
// VERIFICACIÓN DE LO LEÍDO, compartida por Compras y Negocio (funciones puras). Lo que la IA devuelve se comprueba contra el
// documento; si algo no está, se le pregunta UNA vez más diciéndole exactamente qué falló.
import { juntarMilesConEspacio, numeroApareceEnTexto, numeroDeTexto } from '@/app/lib/compras-cotizacion-lineas';

/** Cuánto texto se le pasa a la IA. Antes Compras cortaba en 12.000 y perdía las últimas líneas sin avisar. */
export const MAX_TEXTO_IA = 40_000;
/** Una COTIZACIÓN va entera (dueño, 24-dic-2026: «que no deje nada sin leer»): con 40.000 una lista de más de ~250 productos perdía el final. */
export const MAX_TEXTO_COTIZACION = 200_000;

/** Lo que se guarda de una cotización de Compras: la columna acepta 64 KB. La tabla de líneas va primero y entera; el texto del documento llena lo que quede.
 *  `cabe` = false: ni la tabla cabe completa (hay que decirlo, no recortar en silencio). */
export function textoParaGuardar(tabla: string, texto: string, maxBytes = 60_000): { texto: string; cabe: boolean } {
  const cortar = (s: string, n: number) => Buffer.from(s, 'utf8').subarray(0, Math.max(0, n)).toString('utf8').replace(/\uFFFD+$/, '');
  const ocupa = Buffer.byteLength(tabla, 'utf8');
  return { texto: ocupa > maxBytes ? cortar(tabla, maxBytes) : tabla + cortar(texto.slice(0, MAX_TEXTO_IA), maxBytes - ocupa), cabe: ocupa <= maxBytes };
}

const TITULO_ESPECIFICACIONES = /^[#*\s\d.]*(technical\s+)?(specifications|especificaciones(\s+t[eé]cnicas)?|technical data|datos t[eé]cnicos)[*\s:]*$/gim;

/** Un manual largo trae la tabla de especificaciones al final (DriveRack VENU360, pág. 122 de 127): además del comienzo,
 *  va lo que sigue a cada título de especificaciones que haya quedado después del corte. Sin ese título, se corta igual que siempre. */
export function textoParaLector(texto: string, max = MAX_TEXTO_IA): string {
  if (texto.length <= max) return texto;
  const tramos: string[] = [];
  let hasta = max, quedan = 12_000;
  for (const m of texto.matchAll(TITULO_ESPECIFICACIONES)) {
    const desde = Math.max(m.index, hasta);
    if (quedan <= 0 || m.index + 6_000 <= desde) continue;
    const tramo = texto.slice(desde, Math.min(m.index + 6_000, desde + quedan));
    tramos.push(tramo);
    hasta = desde + tramo.length;
    quedan -= tramo.length;
  }
  return [texto.slice(0, max), ...tramos].join('\n\n[…]\n\n');
}

/** Precios «leídos» que no están escritos en el documento (la IA los calculó, los inventó o los leyó mal). */
export function preciosAusentes(valores: Array<string | number | null | undefined>, texto: string): string[] {
  const t = juntarMilesConEspacio(texto);
  return [...new Set(valores.filter(v => {
    const n = numeroDeTexto(v);
    return n != null && n > 0 && !numeroApareceEnTexto(n, t);
  }).map(String))];
}

/** El segundo turno de la conversación: su respuesta anterior + lo que no cuadró. */
export function turnoDeRevision(respuestaAnterior: string, problemas: string[]): Array<{ role: 'assistant' | 'user'; content: string }> {
  return [
    { role: 'assistant', content: respuestaAnterior },
    { role: 'user', content: `Revisé tu respuesta contra el documento y esto no cuadra:\n- ${problemas.join('\n- ')}\nVuelve a leer el documento (fila por fila en las tablas) y responde el JSON COMPLETO corregido, con el mismo formato. Copia los números tal como están impresos; si un dato no está en el documento, déjalo vacío: no lo calcules.` },
  ];
}

/** Captura de tienda con oferta («$97.999 tachado · $91.139 7% OFF»): si lo leído es el precio tachado, devuelve el vigente.
 *  Solo cuando el documento dice «N% OFF» y el precio rebajado está escrito; si no, el mismo valor. */
export function precioRebajado<T extends string | number | null | undefined>(valor: T, texto: string): T | number {
  const n = numeroDeTexto(valor);
  if (n == null || !(n > 0)) return valor;
  const t = juntarMilesConEspacio(texto);
  for (const m of t.matchAll(/(\d{1,2})\s*%\s*OFF\b/gi)) {
    const objetivo = Math.round(n * (1 - Number(m[1]) / 100));
    // El % de la tienda viene redondeado: se acepta medio punto de diferencia, y debe estar impreso.
    const margen = Math.max(2, Math.round(n * 0.006));
    for (let d = 0; d <= margen; d++) for (const v of [objetivo - d, objetivo + d]) if (v < n && numeroApareceEnTexto(v, t)) return v;
  }
  return valor;
}

/** Una respuesta de IA tiene tope de largo: una cotización larga llega cortada y el reparador de JSON la hacía pasar por completa
 *  (22-dic-2026, 2422-194-LE26: 40 de 90 productos de un Excel, sin aviso). Mientras venga cortada se piden los productos que siguen.
 *  El último de cada tanda cortada se descarta (puede venir a medias) y se vuelve a pedir. Si no se logra completar, lanza: nunca devuelve una lista a medias. */
export async function completarProductos<T>(primera: { productos: T[]; cortada: boolean }, pedirDesde: (leidos: T[]) => Promise<{ productos: T[]; cortada: boolean }>, maxTandas = 12): Promise<T[]> {
  let leidos = primera.cortada ? primera.productos.slice(0, -1) : primera.productos;
  let cortada = primera.cortada;
  for (let i = 0; cortada; i++) {
    const t = i < maxTandas && leidos.length ? await pedirDesde(leidos) : { productos: [] as T[], cortada: true };
    const nuevos = t.cortada ? t.productos.slice(0, -1) : t.productos;
    if (t.cortada && !nuevos.length) throw new Error(`el documento trae más productos de los que se alcanzaron a leer (${leidos.length} leídos). Divídelo en archivos más cortos`);
    leidos = [...leidos, ...nuevos];
    cortada = t.cortada;
  }
  return leidos;
}
