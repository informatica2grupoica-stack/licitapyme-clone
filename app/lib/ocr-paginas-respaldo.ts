// app/lib/ocr-paginas-respaldo.ts
// SEGUNDA Y TERCERA LECTURA DE UNA PÁGINA ESCANEADA antes de caer a Tesseract (21-dic-2026).
// GLM-OCR por URL puede fallar por la URL o el PDF, no por la hoja: aquí se dibuja la página y se manda como imagen.
//   1) GLM-OCR sobre la imagen (mismo lector, conserva las tablas en HTML)   2) glm-4.6v, que «mira» la hoja.
// Medido el 21-dic-2026: glm-4.6v leyó 44 de 44 páginas de 3 bases escaneadas; cuesta ~20 veces más que GLM-OCR, por eso va después.
import { ocrImagenConGlmOcr, glmOcrDisponible } from '@/app/lib/zai-ocr';
import { MARCA_PARCIAL } from '@/app/lib/lectura-documentos';
import { registrarUsoIA } from '@/app/lib/ia-uso';
import { esMensajeSinSaldo, marcarSinSaldo } from '@/app/lib/ia-saldo';

const URL_CHAT = 'https://api.z.ai/api/paas/v4/chat/completions';
const MODELO = process.env.GLM_VISION_MODEL || 'glm-4.6v';
const MIN_CHARS = 20;
const A_LA_VEZ = 3; // igual que GLM-OCR: más dispara el límite de Z.AI

const PEDIDO = `Transcribe TODO el texto de esta página de una licitación pública chilena, tal como está impreso.
- Las tablas van en HTML (<table><tr><td>), una fila por fila impresa, sin juntar ni saltar filas.
- Copia números, montos, porcentajes y códigos dígito por dígito. No calcules, corrijas ni completes nada.
- Lo que tape un timbre o no se lea, escríbelo como [ILEGIBLE].
Responde solo la transcripción. Si la página no tiene texto, responde exactamente: PAGINA_EN_BLANCO`;

export type LectorPagina = (png: Buffer) => Promise<string>;

async function leerConVision(png: Buffer): Promise<string> {
  const t0 = Date.now();
  const res = await fetch(URL_CHAT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.ZAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODELO, temperature: 0, max_tokens: 12_000, thinking: { type: 'disabled' },
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}` } }, { type: 'text', text: PEDIDO }] }],
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    const cuerpo = await res.text().catch(() => '');
    if (esMensajeSinSaldo(cuerpo)) marcarSinSaldo('ocr');
    throw new Error(`${MODELO} ${res.status}: ${cuerpo.slice(0, 160)}`);
  }
  const d = await res.json();
  const tokensIn = Number(d?.usage?.prompt_tokens ?? 0), tokensOut = Number(d?.usage?.completion_tokens ?? 0);
  registrarUsoIA({ modelo: MODELO, respaldo: true, tokensIn, tokensOut, costoUSD: tokensIn * 0.3 / 1e6 + tokensOut * 0.9 / 1e6, ms: Date.now() - t0, etiqueta: 'ocr.vision' });
  // Una transcripción cortada por largo perdería el final de la hoja sin avisar: no se acepta.
  if (d?.choices?.[0]?.finish_reason === 'length') throw new Error(`${MODELO}: transcripción cortada`);
  return String(d?.choices?.[0]?.message?.content ?? '').replace(/<\|(begin|end)_of_box\|>/g, '').trim();
}

/** Lee esas páginas (1-based) como imagen. Lo que ningún lector logra NO viene en el mapa: quien llama sigue con Tesseract. Nunca lanza. */
export async function leerPaginasConRespaldo(buffer: Buffer, paginas: number[], lectores: LectorPagina[] = [png => ocrImagenConGlmOcr(png, 'image/png'), leerConVision]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!paginas.length || !process.env.ZAI_API_KEY) return out;
  try {
    const mupdf = await import('mupdf');
    const doc = mupdf.Document.openDocument(buffer, 'application/pdf');
    const total = doc.countPages();
    const cola = paginas.filter(n => n >= 1 && n <= total);
    const obrero = async () => { for (let n = cola.shift(); n != null && glmOcrDisponible(); n = cola.shift()) { // sin saldo se corta: es la misma cuenta
      const png = Buffer.from(doc.loadPage(n - 1).toPixmap(mupdf.Matrix.scale(2.5, 2.5), mupdf.ColorSpace.DeviceRGB, false).asPNG());
      for (const leer of lectores) {
        try {
          const t = (await leer(png)).replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim();
          if (t === 'PAGINA_EN_BLANCO') { out.set(n, '(página sin texto)'); break; }
          if (t.length >= MIN_CHARS) { out.set(n, t); break; }
        } catch (e) { console.warn(`[ocr-respaldo] pág ${n}:`, String(e).slice(0, 160)); }
      }
    } };
    await Promise.all(Array.from({ length: A_LA_VEZ }, obrero));
  } catch (e) { console.warn('[ocr-respaldo] no se pudieron dibujar las páginas:', String(e).slice(0, 160)); }
  console.log(`[ocr-respaldo] ${out.size}/${paginas.length} página(s) recuperadas leyéndolas como imagen.`);
  return out;
}

// ─── HOJAS LEÍDAS A MEDIAS (23-dic-2026, caso 2446-384-LE26) ─────────────────────────────────────
// GLM-OCR, frente a una tabla metida dentro de otra, devuelve solo la de adentro y pierde el resto SIN avisar: de la hoja del pantalón
// volvió la tabla de tallas y ninguna exigencia; en 1057822-53-LE26 perdió casi toda la tabla de criterios de evaluación.
// Se cuentan las letras que se VEN en la hoja y se comparan con las leídas. Medido en 1.569 hojas de 80 documentos: una hoja bien leída
// da entre 1,0 y 1,2; bajo 0,75 quedó el 0,6 % (texto perdido de verdad, o timbres y firmas, que solo cuestan una lectura más).
const ANCHO_MEDIDA = 1224;       // px del lado corto (~144 dpi en carta)
const RAZON_POBRE = 0.75, FALTAN_POBRE = 200;     // bajo esto se lee por segunda vez
const RAZON_PARCIAL = 0.5, FALTAN_PARCIAL = 400;  // con las dos lecturas juntas sigue faltando: se avisa

/** Letras que se ven en una hoja en grises: manchas de tinta del tamaño de una letra (las pegadas cuentan por su ancho). */
export function letrasVisibles(gris: Uint8Array | Uint8ClampedArray, ancho: number, alto: number, paso: number): number {
  const total = ancho * alto, vista = new Uint8Array(total), pila = new Int32Array(total);
  let letras = 0, tope = 0;
  const mirar = (x: number, y: number) => {
    const i = y * ancho + x;
    if (!vista[i] && gris[y * paso + x] < 150) { vista[i] = 1; pila[tope++] = i; }
  };
  for (let y = 0; y < alto; y++) for (let x = 0; x < ancho; x++) {
    mirar(x, y);
    if (!tope) continue;
    let x0 = x, x1 = x, y0 = y, y1 = y;
    while (tope) {
      const j = pila[--tope], px = j % ancho, py = (j - px) / ancho;
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
      if (px > 0) mirar(px - 1, py);
      if (px < ancho - 1) mirar(px + 1, py);
      if (py > 0) mirar(px, py - 1);
      if (py < alto - 1) mirar(px, py + 1);
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (h >= 7 && h <= 32 && w >= 2 && w <= 60) letras += Math.max(1, Math.round(w / 14));
  }
  return letras;
}

const limpiar = (t: string) => t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/^\(página sin texto\)$/, '');
/** Letras de una lectura, sin etiquetas de tabla ni espacios. */
export const letrasLeidas = (t: string): number => limpiar(t).replace(/<[^>]+>/g, '').replace(/\s+/g, '').length;
const quedaCorta = (visibles: number, leidas: number, razon: number, faltan: number) => visibles - leidas >= faltan && leidas < visibles * razon;
export const leyoPoco = (visibles: number, leidas: number): boolean => quedaCorta(visibles, leidas, RAZON_POBRE, FALTAN_POBRE);

const palabras = (t: string): string[] => t.replace(/<[^>]+>/g, ' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) || [];

/**
 * Junta dos lecturas de la MISMA hoja. Manda la segunda si trae claramente más (conserva el orden de la hoja) y se le agrega solo lo que
 * la primera leyó y ella no: así un producto nunca sale dos veces. Si no trae más, la primera queda tal cual.
 */
export function juntarLecturas(primera: string, segunda: string): string {
  if (letrasLeidas(segunda) < letrasLeidas(primera) * 1.15) return primera;
  const enSegunda = new Set(palabras(segunda));
  const sueltos: string[] = [], distintos: string[] = [];
  for (const trozo of limpiar(primera).split(/(<table[\s\S]*?<\/table>)|\n+/i)) {
    const ps = [...new Set(palabras(trozo || ''))];
    const faltan = ps.filter(p => !enSegunda.has(p));
    if (faltan.length > ps.length * 0.2) sueltos.push(trozo.trim());
    // Casi igual pero con otra cifra: va como texto, no como tabla, para que nadie cuente la fila dos veces.
    else if (faltan.some(p => /\d/.test(p))) distintos.push(trozo.replace(/<\/tr>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(/<[^>]+>/g, '').trim());
  }
  return [segunda.trim(), ...sueltos,
    ...(distintos.length ? [`(Otra lectura de esta misma hoja trae cifras distintas; no son productos aparte:)\n${distintos.join('\n')}`] : [])].join('\n\n');
}

/** Letras visibles de cada hoja pedida (1-based). */
async function medirPaginas(buffer: Buffer, paginas: number[]): Promise<Map<number, number>> {
  const mupdf = await import('mupdf');
  const doc = mupdf.Document.openDocument(buffer, 'application/pdf');
  const total = doc.countPages(), out = new Map<number, number>();
  for (const n of paginas) {
    if (n < 1 || n > total) continue;
    const hoja = doc.loadPage(n - 1), [x0, y0, x1, y1] = hoja.getBounds();
    const esc = ANCHO_MEDIDA / Math.max(1, Math.min(x1 - x0, y1 - y0));
    const px = hoja.toPixmap(mupdf.Matrix.scale(esc, esc), mupdf.ColorSpace.DeviceGray, false);
    out.set(n, letrasVisibles(px.getPixels(), px.getWidth(), px.getHeight(), px.getStride()));
    px.destroy(); hoja.destroy();
    await new Promise(r => setImmediate(r)); // ~150 ms por hoja: no se traba el resto del sistema
  }
  return out;
}

/**
 * Revisa las hojas ya leídas de un PDF escaneado y vuelve a leer, con el lector que «mira» la hoja, solo las que trajeron mucho menos
 * texto que el que se ve. Junta ambas lecturas; si aun así falta, deja la marca LECTURA_PARCIAL. Nunca lanza: ante un error, el texto queda igual.
 * @param soloPaginas  en un PDF mixto, las que se leyeron con OCR (las demás traen su propio texto).
 */
export async function completarPaginasPobres(buffer: Buffer, texto: string, soloPaginas?: number[], leer: LectorPagina = leerConVision): Promise<string> {
  if (!texto || !process.env.ZAI_API_KEY) return texto;
  try {
    const BLOQUE = /\[\[PÁGINA (\d+)\]\]\n([\s\S]*?)(?=\n*\[\[PÁGINA |$)/g;
    const leidas = new Map<number, string>();
    for (const m of texto.matchAll(BLOQUE)) {
      const n = Number(m[1]);
      if (!m[2].startsWith('[OCR_NO_DISPONIBLE') && (!soloPaginas || soloPaginas.includes(n))) leidas.set(n, (leidas.has(n) ? leidas.get(n) + '\n' : '') + m[2]);
    }
    const visibles = await medirPaginas(buffer, [...leidas.keys()]);
    const pobres = [...visibles].filter(([n, v]) => leyoPoco(v, letrasLeidas(leidas.get(n)!))).map(([n]) => n);
    if (!pobres.length) return texto;
    console.warn(`[ocr-respaldo] pág(s) ${pobres.join(', ')} trajeron mucho menos texto que el que se ve → segunda lectura.`);
    const segundas = await leerPaginasConRespaldo(buffer, pobres, [leer]);
    const hechas = new Set<number>();
    return texto.replace(BLOQUE, (bloque, num) => {
      const n = Number(num);
      if (!pobres.includes(n)) return bloque;
      if (hechas.has(n)) return '';
      hechas.add(n);
      const v = visibles.get(n)!, segunda = segundas.get(n);
      const final = segunda ? juntarLecturas(leidas.get(n)!, segunda) : leidas.get(n)!;
      const aviso = !segunda ? `[${MARCA_PARCIAL}: en esta hoja se ve más texto que el leído y la segunda lectura falló — se reintentará]\n`
        : quedaCorta(v, letrasLeidas(final), RAZON_PARCIAL, FALTAN_PARCIAL) ? `[${MARCA_PARCIAL}: en esta hoja se ve más texto que el leído — revisar la hoja original]\n` : '';
      return `[[PÁGINA ${n}]]\n${aviso}${final}`;
    });
  } catch (e) { console.warn('[ocr-respaldo] no se pudo revisar si faltaba texto:', String(e).slice(0, 160)); return texto; }
}
