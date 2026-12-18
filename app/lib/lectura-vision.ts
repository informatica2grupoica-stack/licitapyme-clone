// app/lib/lectura-vision.ts
// RESPALDO CON VISIÓN: un modelo que MIRA la hoja (Kimi, el mismo proveedor que ya lee las cotizaciones) y la transcribe.
// Solo se usa cuando el OCR no leyó nada o cuando lo leído no cuadra (sumas o precios): un OCR puede confundir un 8 con un 3
// y el control contra el texto no lo ve, porque compara contra el mismo texto mal leído.
import { crearChatIA } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';

export const MAX_PAGINAS_VISION = 8;

const PEDIDO = `Transcribe TODO el texto de esta hoja tal como está impreso. Es una cotización, ficha o documento de un proveedor.
- Cada fila de una tabla va en UNA línea, con las celdas separadas por " | ", en el orden de las columnas.
- Copia los números EXACTOS, dígito por dígito, con sus puntos y comas. No calcules, no corrijas ni completes nada.
- Incluye encabezado, pie, condiciones y texto manuscrito legible. Lo que no se lea, márcalo [ilegible].
Responde solo la transcripción, sin comentarios.`;

/** Las hojas como imágenes PNG/JPG (las páginas del PDF se dibujan; una foto va tal cual). */
async function hojas(buffer: Buffer, esPdf: boolean, mime: string): Promise<{ urls: string[]; total: number }> {
  if (!esPdf) return { urls: [`data:${mime};base64,${buffer.toString('base64')}`], total: 1 };
  const mupdf = await import('mupdf');
  const doc = mupdf.Document.openDocument(buffer, 'application/pdf');
  const total = doc.countPages();
  const urls: string[] = [];
  for (let i = 0; i < Math.min(total, MAX_PAGINAS_VISION); i++) {
    const png = doc.loadPage(i).toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false).asPNG();
    urls.push(`data:image/png;base64,${Buffer.from(png).toString('base64')}`);
  }
  return { urls, total };
}

/** '' si el modelo no pudo (sin cuenta, caído, formato rechazado): quien llama sigue con lo que ya tenía. Nunca lanza. */
export async function transcribirConVision(buffer: Buffer, opts: { esPdf: boolean; mime?: string; modulo: 'compras' | 'auditor' | 'costeo'; pedido?: string }): Promise<string> {
  try {
    const crear = conModuloIA(opts.modulo, crearChatIA, 'vision');
    const { urls, total } = await hojas(buffer, opts.esPdf, opts.mime || 'image/jpeg');
    const out: string[] = [];
    for (let i = 0; i < urls.length; i++) {
      const c: any = await crear({
        messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: urls[i] } }, { type: 'text', text: opts.pedido || PEDIDO }] }],
        temperature: 0, stream: false, max_tokens: 8_000,
      } as any, { proveedorPreferido: 'kimi_rapido', sinRespaldo: true, timeoutMs: 120_000 });
      const t = String(c.choices?.[0]?.message?.content ?? '').trim();
      if (t) out.push(urls.length > 1 ? `[[PÁGINA ${i + 1}]]\n${t}` : t);
    }
    if (out.length && total > urls.length) out.push(`(Quedaron ${total - urls.length} páginas sin leer con visión.)`);
    return out.join('\n\n');
  } catch (e) {
    console.warn('[lectura-vision] no se pudo leer con visión:', String(e).slice(0, 200));
    return '';
  }
}
