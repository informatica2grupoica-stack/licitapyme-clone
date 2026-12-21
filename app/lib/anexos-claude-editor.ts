// app/lib/anexos-claude-editor.ts
// Editar un borrador de Claude a mano (PDF, Word o Excel). Guardar crea un borrador nuevo: nunca pisa nada.
import ExcelJS from 'exceljs';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { AvisoMcp } from '@/app/lib/mcp-protocolo';
import { exigirCandado, subirBorrador, type NegocioAnexo } from '@/app/lib/anexos-claude';
import { escribirSobrePdf, hojasDePdf, leerMeta, pdfDe, sinMargenes, type SelloPdf, type TextoPdf } from '@/app/lib/anexos-claude-pdf';
import { abrirDocx, guardarDocx, normalizarParaIds, verificarXmlBienFormado } from '@/app/lib/anexos-docx';
import { corregirParrafos, type Correccion } from '@/app/lib/anexos-claude-corregir';
import { RE_PARRAFO, textoDeParrafoXml } from '@/app/lib/anexos-claude-extras';
import { cargarEmpresaEnriquecida } from '@/app/lib/anexos-datos';

export type Casilla = Correccion;
export type BorradorEditable =
  | { tipo: 'pdf'; paginas: { pagina: number; alto: number; jpg: string }[]; textos: TextoPdf[]; sellos: SelloPdf[]; firma: string | null; timbre: string | null }
  | { tipo: 'word' | 'excel'; casillas: Casilla[] };
export interface Cambios { textos?: TextoPdf[]; sellos?: SelloPdf[]; cambios?: Casilla[] }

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

const imagenesDe = async (n: NegocioAnexo) => {
  const e = await cargarEmpresaEnriquecida(n.codigo, String(n.empresaId));
  const [firma, timbre] = await Promise.all([sinMargenes(e.firma_url), sinMargenes(e.timbre_url)]);
  return { firma, timbre };
};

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
    const [{ hojas }, { firma, timbre }] = await Promise.all([
      hojasDePdf(base.buffer, Array.from({ length: MAX_PAGINAS }, (_, i) => i + 1)), imagenesDe(n),
    ]);
    const data = (x: Buffer | null) => x && `data:image/png;base64,${x.toString('base64')}`;
    return { tipo: 'pdf', paginas: hojas, textos: base.textos, sellos: base.sellos, firma: data(firma), timbre: data(timbre) };
  }
  if (/\.docx$/i.test(b.nombre)) {
    const { xml } = await conId(b.buffer);
    return { tipo: 'word', casillas: [...xml.matchAll(RE_PARRAFO)].map(m => ({ id: m[1], texto: textoDeParrafoXml(m[0]).trim() })) };
  }
  if (/\.xlsx$/i.test(b.nombre)) {
    const casillas: Casilla[] = [];
    (await libroExcel(b.buffer)).eachSheet(ws => {
      // Las vacías se ofrecen solo en filas y columnas con algo escrito: el formato suele pintar miles de más.
      let ancho = 0;
      ws.eachRow(row => row.eachCell(c => { ancho = Math.max(ancho, Number(c.col)); }));
      ws.eachRow(row => {
        for (let col = 1; col <= ancho; col++) {
          const c = row.getCell(col);
          // Las fórmulas no se tocan: se recalculan solas. De un rango combinado va solo la primera celda.
          if (c.formula || (c.isMerged && c.master.address !== c.address)) continue;
          if (c.value === null || typeof c.value !== 'object' || 'richText' in c.value) casillas.push({ id: `${ws.name}!${c.address}`, texto: c.text ?? '' });
        }
      });
    });
    return { tipo: 'excel', casillas };
  }
  throw new AvisoMcp('Ese formato no se puede editar aquí: descárgalo.');
}

export async function guardarEdicion(n: NegocioAnexo, url: string, datos: Cambios, usuarioId: number) {
  await exigirCandado(n);
  const b = await borrador(n, url);
  const nombre = b.nombre.replace(/^BORRADOR_CLAUDE_\d+_/, '');
  const cambios = (datos.cambios ?? []).filter(c => !!c && typeof c.id === 'string' && typeof c.texto === 'string');

  if (/\.pdf$/i.test(b.nombre)) {
    const num = Number.isFinite;
    const textos = (datos.textos ?? []).filter(t => !!t && num(t.x) && num(t.y) && typeof t.texto === 'string' && t.texto.trim() !== '');
    const sellos = (datos.sellos ?? []).filter(s => !!s && (s.tipo === 'firma' || s.tipo === 'timbre') && num(s.x) && num(s.y) && s.ancho > 0 && s.alto > 0);
    const base = await basePdf(n, b);
    const final = await escribirSobrePdf(base.buffer, textos, sellos, sellos.length ? await imagenesDe(n) : {}, { base: base.base, textos, sellos });
    return subirBorrador(n, nombre, final, usuarioId);
  }
  if (!cambios.length) throw new AvisoMcp('No hay cambios que guardar.');
  if (/\.docx$/i.test(b.nombre)) {
    const { zip, xml } = await conId(b.buffer);
    const corregido = corregirParrafos(xml, cambios, null);
    if (corregido.rechazadas.length) throw new AvisoMcp(corregido.rechazadas[0].motivo);
    if (!verificarXmlBienFormado(corregido.xml).valido) throw new AvisoMcp('El documento quedó mal formado. No se guardó.');
    return subirBorrador(n, nombre, await guardarDocx(zip, corregido.xml), usuarioId);
  }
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
