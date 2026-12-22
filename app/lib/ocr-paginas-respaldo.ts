// app/lib/ocr-paginas-respaldo.ts
// SEGUNDA Y TERCERA LECTURA DE UNA PÁGINA ESCANEADA antes de caer a Tesseract (21-dic-2026).
// GLM-OCR por URL puede fallar por la URL o el PDF, no por la hoja: aquí se dibuja la página y se manda como imagen.
//   1) GLM-OCR sobre la imagen (mismo lector, conserva las tablas en HTML)   2) glm-4.6v, que «mira» la hoja.
// Medido el 21-dic-2026: glm-4.6v leyó 44 de 44 páginas de 3 bases escaneadas; cuesta ~20 veces más que GLM-OCR, por eso va después.
import { ocrImagenConGlmOcr, glmOcrDisponible } from '@/app/lib/zai-ocr';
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
