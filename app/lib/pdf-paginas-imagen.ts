// app/lib/pdf-paginas-imagen.ts
// Un PDF con texto puede traer además una página que es una IMAGEN con datos (cotización Garoen 145704: la ficha técnica
// del tractor venía así en la página 2). La capa de texto no la ve: esas páginas se pasan por OCR.
import { ocrImagenConGlmOcr } from '@/app/lib/zai-ocr';
import { ocrImagenLocalTesseract } from '@/app/lib/tesseract-ocr';

/** Una imagen que ocupa al menos esta fracción de la página puede ser una tabla o una hoja escaneada (menos es logo o firma). */
const AREA_MIN = 0.15;
const MAX_PAGINAS_REVISADAS = 8;
const MAX_PAGINAS_OCR = 4;

/** Páginas (PNG) que traen una imagen grande. Local, sin IA. Nunca lanza. */
export async function paginasConImagenGrande(buffer: Buffer): Promise<Array<{ pagina: number; png: Buffer }>> {
  const out: Array<{ pagina: number; png: Buffer }> = [];
  try {
    const mupdf = await import('mupdf');
    const doc = mupdf.Document.openDocument(buffer, 'application/pdf');
    for (let i = 0; i < Math.min(doc.countPages(), MAX_PAGINAS_REVISADAS) && out.length < MAX_PAGINAS_OCR; i++) {
      const page = doc.loadPage(i);
      const [x0, y0, x1, y1] = page.getBounds();
      const areaPagina = Math.abs((x1 - x0) * (y1 - y0));
      let grande = false;
      page.toStructuredText('preserve-images').walk({
        onImageBlock(bbox) { if (Math.abs((bbox[2] - bbox[0]) * (bbox[3] - bbox[1])) >= areaPagina * AREA_MIN) grande = true; },
      });
      if (grande) out.push({ pagina: i + 1, png: Buffer.from(page.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false).asPNG()) });
    }
  } catch (e) { console.warn('[pdf-paginas-imagen] no se pudo revisar las imágenes:', String(e).slice(0, 120)); }
  return out;
}

/** El texto de esas páginas, rotulado por página. '' si el PDF no trae imágenes grandes o no se lee nada en ellas. */
export async function textoDePaginasConImagen(buffer: Buffer): Promise<string> {
  const textos = await Promise.all((await paginasConImagenGrande(buffer)).map(async ({ pagina, png }) => {
    let t = (await ocrImagenConGlmOcr(png, 'image/png').catch(() => '')).trim();
    if (t.length < 40) t = (await ocrImagenLocalTesseract(png).catch(() => '')).trim();
    return t.length >= 40 ? `PÁGINA ${pagina} (leída como imagen)\n${t}` : '';
  }));
  return textos.filter(Boolean).join('\n\n');
}
