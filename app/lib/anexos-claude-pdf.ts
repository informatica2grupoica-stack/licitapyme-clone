// app/lib/anexos-claude-pdf.ts
// Anexos en PDF para «Generar con Claude»: Claude mira cada hoja como imagen, dice dónde va cada dato y aquí se
// escribe ENCIMA del original (nunca se reconstruye: lo que se sube tiene que ser el documento del organismo).
// Antes de guardar puede pedir una vista previa y corregir la posición.
import type Anthropic from '@anthropic-ai/sdk';
import { PDFDocument, StandardFonts, degrees, rgb, type PDFImage } from 'pdf-lib';
import sharp from 'sharp';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { AvisoMcp } from '@/app/lib/mcp-protocolo';
import { conSellos, exigirCandado, imagenConTamano, subirBorrador, textoBasesCompleto, type NegocioAnexo } from '@/app/lib/anexos-claude';
import { cargarEmpresaEnriquecida, obtenerDatosAuditorParaAnexo, obtenerExperienciaOcParaAnexo, obtenerItemsCosteoParaAnexo } from '@/app/lib/anexos-datos';
import { construirFuentes, MARCA_CUENTA } from '@/app/lib/anexos-claude-core';
import { yaCongelado } from '@/app/lib/congelamiento';
import { registrarActividad } from '@/app/lib/actividad';
import type { UsuarioConector } from '@/app/lib/anexos-claude-mcp';

/** Ancho de la hoja como la ve Claude: las posiciones se piden en estos píxeles. */
const ANCHO_VISTA = 1000;
const PAGINAS_POR_VEZ = 8;

export interface TextoPdf { pagina: number; x: number; y: number; texto: string; tam?: number }
/** `imagen`: cuál de las firmas de la empresa («firma:12»); sin esto, la principal. */
export interface SelloPdf { pagina: number; tipo: 'firma' | 'timbre'; x: number; y: number; ancho: number; alto: number; imagen?: string }

type Contenido = Anthropic.Beta.BetaToolResultBlockParam['content'];
export interface HerramientaPdf {
  name: string; description: string; inputSchema: Record<string, unknown>;
  ejecutar: (args: Record<string, unknown>) => Promise<Contenido>;
}

/** Lo que se puso encima, guardado dentro del PDF para poder editarlo después. */
export interface MetaPdf { base: number; textos: TextoPdf[]; sellos: SelloPdf[] }
const MARCA_META = 'licitank:';

export async function leerMeta(pdf: Buffer): Promise<MetaPdf | null> {
  const s = (await PDFDocument.load(pdf, { updateMetadata: false })).getSubject();
  if (!s?.startsWith(MARCA_META)) return null;
  try { return JSON.parse(Buffer.from(s.slice(MARCA_META.length), 'base64').toString('utf8')) as MetaPdf; } catch { return null; }
}

/** Helvetica solo tiene el alfabeto WinAnsi: lo demás se cambia por algo que sí se puede escribir. */
const escribible = (t: string) => t.replace(/[✓✔☒]/g, 'X').replace(/\s+/g, ' ').replace(/[^\x20-\x7E¡-ÿ€‘’“”–—•…]/g, '?');

/**
 * Escribe textos, firmas y timbres sobre el PDF. Las posiciones vienen en píxeles de la vista (hoja de ANCHO_VISTA,
 * desde arriba a la izquierda, con la hoja ya girada como se ve).
 */
export async function escribirSobrePdf(
  original: Buffer, textos: TextoPdf[], sellos: SelloPdf[], imagenes: Record<string, Buffer | null | undefined>, meta?: MetaPdf,
): Promise<Buffer> {
  const doc = await PDFDocument.load(original);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const embebidas = new Map<string, PDFImage>();

  // De la vista a las coordenadas del PDF: se rasteriza el CropBox girado y pdf-lib dibuja en el espacio sin girar.
  const hoja = (pagina: number) => {
    if (!Number.isInteger(pagina) || pagina < 1 || pagina > doc.getPageCount()) throw new AvisoMcp(`El PDF no tiene la página ${pagina}.`);
    const p = doc.getPage(pagina - 1);
    const { x: x0, y: y0, width: w, height: h } = p.getCropBox();
    const giro = ((p.getRotation().angle % 360) + 360) % 360;
    const k = (giro % 180 ? h : w) / ANCHO_VISTA;
    const punto = (x: number, y: number) => {
      const [u, v] = [x * k, y * k];
      if (giro === 90) return { x: x0 + v, y: y0 + u };
      if (giro === 180) return { x: x0 + w - u, y: y0 + v };
      if (giro === 270) return { x: x0 + w - v, y: y0 + h - u };
      return { x: x0 + u, y: y0 + h - v };
    };
    return { p, k, punto, rotate: degrees(giro) };
  };

  for (const t of textos) {
    const { p, k, punto, rotate } = hoja(t.pagina);
    const tam = Math.min(30, Math.max(8, t.tam ?? 16));
    p.drawText(escribible(t.texto), { ...punto(t.x, t.y), size: tam * k, font, rotate, color: rgb(0.05, 0.05, 0.2) });
  }

  for (const s of sellos) {
    const cual = s.imagen ?? s.tipo;
    const buffer = imagenes[cual];
    if (!buffer) continue;
    const { p, k, punto, rotate } = hoja(s.pagina);
    let img = embebidas.get(cual);
    if (!img) embebidas.set(cual, img = await doc.embedPng(buffer));
    // Cabe dentro de la caja pedida, centrada y sin deformarse.
    const e = Math.min(s.ancho / img.width, s.alto / img.height);
    const [ancho, alto] = [img.width * e, img.height * e];
    p.drawImage(img, { ...punto(s.x + (s.ancho - ancho) / 2, s.y + (s.alto + alto) / 2), width: ancho * k, height: alto * k, rotate });
  }
  if (meta) doc.setSubject(MARCA_META + Buffer.from(JSON.stringify(meta)).toString('base64'));
  return Buffer.from(await doc.save());
}

/** Las hojas como imágenes, para que Claude las mire. */
export async function hojasDePdf(buffer: Buffer, paginas: number[]) {
  const mupdf = await import('mupdf');
  const doc = mupdf.Document.openDocument(buffer, 'application/pdf');
  const total = doc.countPages();
  const hojas: { pagina: number; alto: number; jpg: string }[] = [];
  for (const pagina of paginas) {
    if (pagina < 1 || pagina > total) continue;
    const page = doc.loadPage(pagina - 1);
    const [x0, , x1] = page.getBounds();
    const escala = ANCHO_VISTA / (x1 - x0);
    const pix = page.toPixmap(mupdf.Matrix.scale(escala, escala), mupdf.ColorSpace.DeviceRGB, false);
    const jpg = await sharp(Buffer.from(pix.asPNG())).jpeg({ quality: 70 }).toBuffer();
    hojas.push({ pagina, alto: (await sharp(jpg).metadata()).height ?? 0, jpg: jpg.toString('base64') });
  }
  return { total, hojas };
}

const bloques = (hojas: Awaited<ReturnType<typeof hojasDePdf>>['hojas']) => hojas.flatMap(h => [
  { type: 'text' as const, text: `Página ${h.pagina} (${ANCHO_VISTA}×${h.alto} píxeles):` },
  { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: h.jpg } },
]);

/** La firma sin fondo (lo hace la descarga) y sin márgenes, para que llene la casilla. */
export async function sinMargenes(url: string | null | undefined): Promise<Buffer | null> {
  const img = await imagenConTamano(url);
  return img ? sharp(img.buffer).trim().png().toBuffer() : null;
}

export async function pdfDe(codigo: string, documentoId: unknown) {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT documento_nombre AS nombre, documento_url_local AS url FROM documentos_cache WHERE id = ? AND licitacion_codigo = ? LIMIT 1',
    [Number(documentoId) || 0, codigo],
  );
  const d = rows[0];
  if (!d || !/\.pdf$/i.test(d.nombre)) throw new AvisoMcp('No encontré ese PDF en esta licitación.');
  const res = await fetch(d.url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new AvisoMcp('No se pudo descargar el PDF.');
  return { nombre: String(d.nombre), buffer: Buffer.from(await res.arrayBuffer()) };
}

/** El número de cuenta no se le entrega a la IA: escribe esta marca y el servidor pone el número. */

const NUM = { type: 'number' };
const DOC = { type: 'string', description: 'documento_id de listar_pdf' };

/** `negocio` ya viene validado por quien llama; `firmar` lo decide la persona que apretó el botón, no el modelo. */
export function herramientasPdf(u: UsuarioConector, negocio: () => Promise<NegocioAnexo>, firmar: boolean): HerramientaPdf[] {
  return [
    {
      name: 'listar_pdf',
      description: 'PDF de la licitación (bases y formatos). Algunos formatos pueden estar repetidos (el archivo original y sus hojas separadas): llena cada formato UNA sola vez.',
      inputSchema: { type: 'object', properties: {} },
      ejecutar: async () => {
        const n = await negocio();
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT id, documento_nombre AS nombre, categoria FROM documentos_cache
            WHERE licitacion_codigo = ? AND (categoria IS NULL OR categoria <> 'DOCUMENTOS_PROPIOS') AND documento_nombre LIKE '%.pdf'
            ORDER BY documento_nombre`,
          [n.codigo],
        );
        return JSON.stringify(rows.map(r => ({ documento_id: String(r.id), nombre: r.nombre, categoria: r.categoria })));
      },
    },
    {
      name: 'ver_pdf',
      description: `Las hojas de un PDF como imagen (hasta ${PAGINAS_POR_VEZ} desde "desde") y los datos de la empresa y del costeo para llenarlo.`,
      inputSchema: { type: 'object', properties: { documento_id: DOC, desde: { type: 'integer', minimum: 1 } }, required: ['documento_id'] },
      ejecutar: async ({ documento_id, desde }) => {
        const n = await negocio();
        const { nombre, buffer } = await pdfDe(n.codigo, documento_id);
        const inicio = Math.max(1, Number(desde) || 1);
        const [{ total, hojas }, empresa, costeo, auditor, bases, experiencia] = await Promise.all([
          hojasDePdf(buffer, Array.from({ length: PAGINAS_POR_VEZ }, (_, i) => inicio + i)),
          cargarEmpresaEnriquecida(n.codigo, String(n.empresaId)).then(x => conSellos(n, x)),
          obtenerItemsCosteoParaAnexo(n.codigo),
          obtenerDatosAuditorParaAnexo(n.codigo),
          textoBasesCompleto(n.codigo),
          obtenerExperienciaOcParaAnexo(n.empresaId),
        ]);
        const f = construirFuentes(empresa, costeo, auditor, bases, experiencia);
        const e = empresa as unknown as Record<string, unknown>;
        const cuenta = e.banco_numero ? { banco: e.banco_nombre, tipo: e.banco_tipo_cuenta, numero: MARCA_CUENTA } : null;
        return [
          { type: 'text', text: JSON.stringify({ archivo: nombre, paginas: total, la_empresa_tiene_firma: !!empresa.firma_url, la_empresa_tiene_timbre: !!empresa.timbre_url, ficha: f.ficha, cuenta, costeo: f.costeo, auditor: f.auditor, ordenes_compra: f.ordenes_compra }) },
          ...bloques(hojas),
        ];
      },
    },
    {
      name: 'guardar_pdf',
      description: 'Escribe sobre el PDF original. Las posiciones van en píxeles de las hojas de ver_pdf; en un texto, (x, y) es el inicio de la línea base. Manda SIEMPRE todo (parte del original). Con guardar=false devuelve las hojas como quedarían: míralas y corrige lo que esté corrido o encima de otra cosa. Con guardar=true guarda el borrador.',
      inputSchema: {
        type: 'object',
        properties: {
          documento_id: DOC,
          guardar: { type: 'boolean' },
          textos: {
            type: 'array',
            items: { type: 'object', required: ['pagina', 'x', 'y', 'texto'], properties: { pagina: NUM, x: NUM, y: NUM, texto: { type: 'string' }, tam: { ...NUM, description: 'Tamaño de letra en píxeles; 16 por defecto' } } },
          },
          sellos: {
            type: 'array', description: 'Firma y timbre: la caja donde deben caber',
            items: { type: 'object', required: ['pagina', 'tipo', 'x', 'y', 'ancho', 'alto'], properties: { pagina: NUM, tipo: { type: 'string', enum: ['firma', 'timbre'] }, x: NUM, y: NUM, ancho: NUM, alto: NUM } },
          },
        },
        required: ['documento_id', 'guardar', 'textos', 'sellos'],
      },
      ejecutar: async ({ documento_id, guardar, textos, sellos }) => {
        const n = await negocio();
        await exigirCandado(n);
        if (guardar === true && await yaCongelado(n.id, u.rol)) throw new AvisoMcp('Este negocio ya se postuló: no se pueden crear más anexos.');
        const num = Number.isFinite;
        const lineas = (Array.isArray(textos) ? textos as TextoPdf[] : []).filter(t => !!t && num(t.x) && num(t.y) && typeof t.texto === 'string');
        const pedida = (tipo: string) => (tipo === 'firma' ? !n.sellos || !!n.sellos.firma : tipo === 'timbre' && n.sellos?.timbre !== false);
        // Cada firma recuerda cuál es: si la principal cambia, al editar el borrador sigue la que se eligió.
        const imagen = n.sellos?.firma?.id ? `firma:${n.sellos.firma.id}` : undefined;
        const cajas = firmar ? (Array.isArray(sellos) ? sellos as SelloPdf[] : [])
          .filter(s => !!s && pedida(s.tipo) && num(s.x) && num(s.y) && s.ancho > 0 && s.alto > 0)
          .map(s => (s.tipo === 'firma' && imagen ? { ...s, imagen } : s)) : [];
        if (!lineas.length && !cajas.length) throw new AvisoMcp('No mandaste nada que escribir.');
        const [{ nombre, buffer }, empresa] = await Promise.all([pdfDe(n.codigo, documento_id), cargarEmpresaEnriquecida(n.codigo, String(n.empresaId)).then(x => conSellos(n, x))]);
        const firma = cajas.some(s => s.tipo === 'firma') ? await sinMargenes(empresa.firma_url) : null;
        const timbre = cajas.some(s => s.tipo === 'timbre') ? await sinMargenes(empresa.timbre_url) : null;
        // La vista previa vuelve a la IA: ahí el número va en ceros.
        const numero = String((empresa as unknown as Record<string, unknown>).banco_numero ?? '');
        const visible = guardar === true ? numero : numero.replace(/\d/g, '0');
        const escritos = lineas.map(t => ({ ...t, texto: t.texto.replaceAll(MARCA_CUENTA, visible) }));
        const final = await escribirSobrePdf(buffer, escritos, cajas, { [imagen ?? 'firma']: firma, timbre }, { base: Number(documento_id), textos: escritos, sellos: cajas });

        const avisos: string[] = [];
        if (!firmar) avisos.push('El borrador va sin firma.');
        if (cajas.some(s => s.tipo === 'firma') && !firma) avisos.push('La empresa no tiene la imagen de la firma.');
        if (cajas.some(s => s.tipo === 'timbre') && !timbre) avisos.push('La empresa no tiene la imagen del timbre.');

        if (guardar !== true) {
          const usadas = [...new Set([...lineas, ...cajas].map(x => x.pagina))].sort((a, b) => a - b).slice(0, PAGINAS_POR_VEZ);
          return [{ type: 'text', text: JSON.stringify({ vista_previa: true, avisos }) }, ...bloques((await hojasDePdf(final, usadas)).hojas)];
        }
        const borrador = await subirBorrador(n, nombre, final, u.id);
        registrarActividad({
          usuarioId: u.id, accion: 'anexo_relleno', entidadTipo: 'licitacion', entidadId: n.codigo,
          descripcion: `Creó con Claude el borrador PDF "${borrador.nombre}" (${lineas.length} textos, ${cajas.length} firmas/timbres).`,
          metadata: { licitacion_codigo: n.codigo, textos: lineas.map(t => t.texto), firmar },
        });
        return JSON.stringify({ borrador, avisos });
      },
    },
  ];
}
