// app/lib/anexos-claude-editor.ts
// Editar un borrador de Claude a mano (PDF, Word o Excel). Guardar crea un borrador nuevo: nunca pisa nada.
// El Word se edita sobre el original (anexos-word-editor.ts): la pantalla recibe una copia con marcas.
import ExcelJS from 'exceljs';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { AvisoMcp } from '@/app/lib/mcp-protocolo';
import { exigirCandado, subirBorrador, type NegocioAnexo } from '@/app/lib/anexos-claude';
import { escribirSobrePdf, hojasDePdf, leerMeta, pdfDe, sinMargenes, type SelloPdf, type TextoPdf } from '@/app/lib/anexos-claude-pdf';
import { abrirDocx, guardarDocx, normalizarParaIds, verificarXmlBienFormado } from '@/app/lib/anexos-docx';
import { aplicarEdicionWord, vistaEditable, type EdicionWord, type SelloPuesto } from '@/app/lib/anexos-word-editor';
import { hojaEditable, type HojaExcel } from '@/app/lib/anexos-excel-editor';
import { imagenesParaFirmar } from '@/app/lib/empresa-firmas';

/** Una firma o el timbre de la empresa. `clave`: «firma:12», «timbre» o «firma» (ficha con una sola). */
export interface ImagenEmpresa { clave: string; tipo: 'firma' | 'timbre'; etiqueta: string; src: string }
export type BorradorEditable =
  | { tipo: 'pdf'; paginas: { pagina: number; alto: number; jpg: string }[]; textos: TextoPdf[]; sellos: SelloPdf[]; imagenes: ImagenEmpresa[] }
  | { tipo: 'word'; docx: string; sellos: SelloPuesto[]; imagenes: ImagenEmpresa[] }
  | { tipo: 'excel'; hojas: HojaExcel[] };
export interface Cambios { textos?: TextoPdf[]; sellos?: SelloPdf[]; word?: EdicionWord; celdas?: { id: string; texto: string }[] }

const MAX_PAGINAS = 30;

async function borrador(n: NegocioAnexo, url: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, documento_nombre AS nombre FROM documentos_cache
      WHERE licitacion_codigo = ? AND documento_url_local = ? AND categoria = 'DOCUMENTOS_PROPIOS' AND subcategoria = 'Borradores Claude' LIMIT 1`,
    [n.codigo, url],
  );
  if (!rows[0]) throw new AvisoMcp('No encontré ese borrador.');
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new AvisoMcp('No se pudo descargar el borrador.');
  return { id: Number(rows[0].id), nombre: String(rows[0].nombre), buffer: Buffer.from(await res.arrayBuffer()) };
}

/** El PDF sobre el que se escribe: el original si el borrador recuerda lo que se le puso; si no, el borrador mismo. */
async function basePdf(n: NegocioAnexo, b: Awaited<ReturnType<typeof borrador>>) {
  const meta = await leerMeta(b.buffer);
  const original = meta && await pdfDe(n.codigo, meta.base).catch(() => null);
  return original ? { base: meta.base, buffer: original.buffer, textos: meta.textos, sellos: meta.sellos } : { base: b.id, buffer: b.buffer, textos: [], sellos: [] };
}

async function imagenesDe(n: NegocioAnexo) {
  const { firmas, timbre } = await imagenesParaFirmar(n.empresaId);
  const todas = [
    ...firmas.map(f => ({ clave: f.id ? `firma:${f.id}` : 'firma', tipo: 'firma' as const, etiqueta: f.etiqueta, url: f.url })),
    ...(timbre ? [{ clave: 'timbre', tipo: 'timbre' as const, etiqueta: 'Timbre', url: timbre }] : []),
  ];
  const listas = await Promise.all(todas.map(async i => ({ ...i, png: await sinMargenes(i.url) })));
  return listas.flatMap(i => (i.png ? [{ ...i, png: i.png }] : []));
}
type Imagenes = Awaited<ReturnType<typeof imagenesDe>>;
const paraPantalla = (l: Imagenes): ImagenEmpresa[] => l.map(({ clave, tipo, etiqueta, png }) => ({ clave, tipo, etiqueta, src: `data:image/png;base64,${png.toString('base64')}` }));
/** Por clave; «firma» a secas es la principal (la primera), que es lo que traen los borradores antiguos. */
const porClave = (l: Imagenes): Record<string, Buffer | undefined> =>
  ({ firma: l.find(i => i.tipo === 'firma')?.png, ...Object.fromEntries(l.map(i => [i.clave, i.png])) });

const conId = async (buffer: Buffer) => {
  const { zip, xml } = await abrirDocx(buffer);
  return { zip, xml: normalizarParaIds(xml).xml };
};

async function libroExcel(buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  return wb;
}

export async function leerBorrador(n: NegocioAnexo, url: string): Promise<BorradorEditable> {
  const b = await borrador(n, url);
  if (/\.pdf$/i.test(b.nombre)) {
    const base = await basePdf(n, b);
    const [{ hojas }, imagenes] = await Promise.all([
      hojasDePdf(base.buffer, Array.from({ length: MAX_PAGINAS }, (_, i) => i + 1)), imagenesDe(n),
    ]);
    return { tipo: 'pdf', paginas: hojas, textos: base.textos, sellos: base.sellos, imagenes: paraPantalla(imagenes) };
  }
  if (/\.docx$/i.test(b.nombre)) {
    const [{ zip, xml }, imagenes] = await Promise.all([conId(b.buffer), imagenesDe(n)]);
    const vista = vistaEditable(xml);
    return { tipo: 'word', docx: (await guardarDocx(zip, vista.xml)).toString('base64'), sellos: vista.sellos, imagenes: paraPantalla(imagenes) };
  }
  if (/\.xlsx$/i.test(b.nombre)) {
    return { tipo: 'excel', hojas: (await libroExcel(b.buffer)).worksheets.filter(ws => ws.state === 'visible').map(hojaEditable) };
  }
  throw new AvisoMcp('Ese formato no se puede editar aquí: descárgalo.');
}

/** Lo que manda el navegador, revisado antes de tocar el XML: ids de Word y medidas razonables. null = sin cambios. */
function edicionValida(w: Partial<EdicionWord> | undefined): EdicionWord | null {
  const id = (x: unknown) => typeof x === 'string' && /^[0-9A-F]{1,8}$/i.test(x);
  const run = (x: unknown): x is string => typeof x === 'string' && /^[0-9A-F]{1,8}:\d{1,5}$/i.test(x);
  const lista = <T,>(x: T[] | undefined) => (Array.isArray(x) ? x.filter(Boolean) : []);
  const parrafos = lista(w?.parrafos).filter(p => id(p.id) && Array.isArray(p.partes)).map(p => ({
    id: p.id,
    partes: p.partes.map(x => ({
      alinear: (['izquierda', 'centro', 'derecha'] as const).find(a => a === x.alinear),
      tramos: lista(x.tramos).filter(t => typeof t.t === 'string').map(t => ({ ...t, r: run(t.r) ? t.r : null, pt: Number.isFinite(t.pt) ? t.pt : undefined })),
    })),
  }));
  const quitar = lista(w?.quitar).filter(run);
  const poner = lista(w?.poner).filter(s => id(s.id) && (run(s.r) || typeof s.imagen === 'string')
    && [s.x, s.y, s.ancho, s.alto].every(v => Number.isFinite(v) && Math.abs(v) < 3000) && s.ancho > 4 && s.alto > 4);
  return parrafos.length || quitar.length || poner.length ? { parrafos, quitar, poner } : null;
}

export async function guardarEdicion(n: NegocioAnexo, url: string, datos: Cambios, usuarioId: number) {
  await exigirCandado(n);
  const b = await borrador(n, url);
  const nombre = b.nombre.replace(/^BORRADOR_CLAUDE_\d+_/, '');

  if (/\.pdf$/i.test(b.nombre)) {
    const num = Number.isFinite;
    const textos = (datos.textos ?? []).filter(t => !!t && num(t.x) && num(t.y) && typeof t.texto === 'string' && t.texto.trim() !== '');
    const sellos = (datos.sellos ?? []).filter(s => !!s && (s.tipo === 'firma' || s.tipo === 'timbre') && num(s.x) && num(s.y) && s.ancho > 0 && s.alto > 0);
    const base = await basePdf(n, b);
    const final = await escribirSobrePdf(base.buffer, textos, sellos, sellos.length ? porClave(await imagenesDe(n)) : {}, { base: base.base, textos, sellos });
    return subirBorrador(n, nombre, final, usuarioId);
  }
  if (/\.docx$/i.test(b.nombre)) {
    const edicion = edicionValida(datos.word);
    if (!edicion) throw new AvisoMcp('No hay cambios que guardar.');
    const { zip, xml } = await conId(b.buffer);
    const imagenes = edicion.poner.some(s => s.imagen) ? porClave(await imagenesDe(n)) : {};
    const nuevo = await aplicarEdicionWord(zip, xml, edicion, clave => {
      if (!imagenes[clave]) throw new AvisoMcp('Esa firma o timbre ya no está en la ficha de la empresa.');
      return imagenes[clave];
    });
    if (nuevo === null) throw new AvisoMcp('El borrador cambió mientras lo editabas. Ciérralo y ábrelo de nuevo.');
    if (!verificarXmlBienFormado(nuevo).valido) throw new AvisoMcp('El documento quedó mal formado. No se guardó.');
    // Los párrafos nuevos quedan con su id: así este borrador también se puede volver a editar.
    return subirBorrador(n, nombre, await guardarDocx(zip, normalizarParaIds(nuevo).xml), usuarioId);
  }
  const cambios = (datos.celdas ?? []).filter(c => !!c && typeof c.id === 'string' && typeof c.texto === 'string');
  if (!cambios.length) throw new AvisoMcp('No hay cambios que guardar.');
  const wb = await libroExcel(b.buffer);
  for (const c of cambios) {
    const corte = c.id.lastIndexOf('!');
    const celda = wb.getWorksheet(c.id.slice(0, corte))?.getCell(c.id.slice(corte + 1));
    if (!celda || celda.formula) throw new AvisoMcp('Una de las celdas no se puede editar.');
    const numero = typeof celda.value === 'number' ? Number(c.texto.replace(/[$\s.]/g, '').replace(',', '.')) : NaN;
    celda.value = c.texto === '' ? null : Number.isFinite(numero) ? numero : c.texto;
  }
  return subirBorrador(n, nombre, Buffer.from(await wb.xlsx.writeBuffer()), usuarioId);
}
