// Segunda lectura del costeo (18-dic-2026, pedido del dueño): un modelo MIRA las páginas escaneadas que traen la
// tabla de productos. El control de siempre compara contra el texto del OCR, así que un error del OCR («¾» → «%»)
// no lo ve. Esta lectura solo AVISA: nunca cambia el costeo. Solo servidor.
import pool from '@/app/lib/db';
import { transcribirConVision } from '@/app/lib/lectura-vision';
import { filasDeImagen, type ItemDocumento } from '@/app/lib/costeo-validacion';
import type { EstadoCosteoEditor } from '@/app/lib/costeo-editor-fusion';
import { repararLetras } from '@/app/lib/reparar-letras';

const MAX_PAGINAS = 8;
const PEDIDO = `Esta hoja es de las bases de una licitación. Copia SOLO las filas de productos que se deben cotizar, una por línea, así:
NOMBRE | UNIDAD | CANTIDAD
- Copia exacto lo impreso, incluidas las fracciones (½, ¼, ¾). No corrijas, no completes ni calcules.
- Si una fila está cortada en el borde de la hoja o no se ve entera, escribe [ilegible] como NOMBRE. Nunca la adivines.
- Si la hoja no indica la unidad, deja esa celda vacía. Lo que no se lea, escribe [ilegible].
- Sin encabezados ni comentarios. Si la hoja no trae productos, responde NADA.`;

const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export interface LecturaImagen { items: ItemDocumento[]; paginas: number; sinLeer: number }

export async function leerCosteoPorImagen(n: { licitacion_codigo: string; cliente_id?: number | null }, estado: EstadoCosteoEditor): Promise<LecturaImagen> {
  const [rows] = await pool.query(
    `SELECT documento_nombre AS nombre, categoria, texto_extraido AS texto, documento_url_local AS url FROM documentos_cache
      WHERE licitacion_codigo = ? AND cliente_id IN (0, ?) AND COALESCE(subcategoria, '') <> 'cotizaciones'`,
    [n.licitacion_codigo, Number(n.cliente_id ?? 1)],
  ) as any;
  const nombres = (estado.grupos || []).flatMap(g => g.filas || []).map(f => plano(String(f.detalle ?? '').split(' - ')[0])).filter(x => x.length >= 6);
  const mupdf = await import('mupdf');
  const items = new Map<string, ItemDocumento>();
  let paginas = 0, sinLeer = 0;
  for (const d of rows as { nombre: string; categoria: string | null; texto: string | null; url: string | null }[]) {
    if (!d.url || !d.texto || !/\.pdf$/i.test(d.nombre) || /costeo/i.test(`${d.nombre} ${d.categoria ?? ''}`)) continue;
    // Páginas cuyo texto (leído con OCR) nombra al menos 2 productos del costeo.
    const conTabla = repararLetras(d.texto).split(/\[\[PÁGINA (\d+)[^\]]*\]\]/).reduce<number[]>((out, _, i, p) => {
      if (i % 2 === 1 && nombres.filter(x => plano(p[i + 1]).includes(x)).length >= 2) out.push(Number(p[i]));
      return out;
    }, []);
    if (!conTabla.length) continue;
    const res = await fetch(d.url);
    if (!res.ok) throw new Error(`No se pudo abrir ${d.nombre}`);
    const doc = mupdf.Document.openDocument(Buffer.from(await res.arrayBuffer()), 'application/pdf');
    for (const num of conTabla) {
      if (num > doc.countPages()) continue;
      const page = doc.loadPage(num - 1);
      // Con capa de texto no hubo OCR: no hay nada que volver a mirar.
      if (page.toStructuredText().asText().trim().length >= 40) continue;
      if (paginas >= MAX_PAGINAS) { sinLeer++; continue; }
      const png = Buffer.from(page.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false).asPNG());
      const t = await transcribirConVision(png, { esPdf: false, mime: 'image/png', modulo: 'costeo', pedido: PEDIDO });
      if (!t) { sinLeer++; continue; }
      paginas++;
      for (const it of filasDeImagen(t)) items.set(`${plano(it.nombre)}|${it.cantidad}|${it.unidad ?? ''}`, it);
    }
  }
  return { items: [...items.values()], paginas, sinLeer };
}
