// app/lib/lectura-archivo.ts
// DE ARCHIVO A TEXTO — capa única para Compras (compras-cotizacion-ocr.ts) y Negocio/Auditor (auditor-lector.ts).
// Antes cada módulo tenía la suya y cada uno leía formatos que el otro no. Aquí NO hay IA de texto: solo librerías y OCR.
// Regla: si no se puede leer, se lanza ErrorLectura con el motivo en castellano (se muestra tal cual en pantalla). Nunca '' en silencio.
import type JSZipT from 'jszip';

export class ErrorLectura extends Error {}

export interface ArchivoEntrada {
  buffer: Buffer;
  nombre: string;
  mime?: string | null;
  /** URL pública del archivo: la necesita GLM-OCR para PDF. Sin ella se usa solo el OCR local. */
  url?: string | null;
}
export interface OpcionesLectura {
  /** Re-análisis: junta GLM-OCR y Tesseract en imágenes y PDF escaneados (cada uno pierde cosas distintas). */
  combinar?: boolean;
  /** PDF con texto escaso por página (catálogo con la tabla como imagen): se suma el OCR completo. */
  ocrSiTextoEscaso?: boolean;
  /** true = al texto digital del PDF le falta lo importante (ej. ningún precio): se lee también con OCR. */
  faltanDatos?: (texto: string) => boolean;
  /** Quién paga la lectura con visión cuando el OCR no saca nada. Sin esto no se usa visión. */
  modulo?: 'compras' | 'auditor';
}
export interface TextoArchivo {
  texto: string; metodo: string;
  /** Lo que quedó sin leer, para mostrarlo a quien revisa. */
  avisos?: string[];
}
/** true = el texto salió de un OCR (puede traer cifras mal leídas): vale la pena mirarlo con visión si algo no cuadra. */
export const leidoDeImagen = (metodo: string) => /ocr|tesseract|imagenes|pdf-parcial/.test(metodo);

/** Marca con la que empieza el texto cuando trae DOS transcripciones OCR del mismo archivo. */
export const MARCA_OCR_COMBINADO = 'TRANSCRIPCIÓN 1 (GLM-OCR';
const unirTranscripciones = (glm: string, tesseract: string) =>
  `${MARCA_OCR_COMBINADO}: conserva la estructura del documento pero puede perder textos, p. ej. cifras grandes o de color)\n${glm.trim() || '(no entregó texto)'}\n\nTRANSCRIPCIÓN 2 (Tesseract: texto suelto, sin estructura; las columnas de una tabla quedan en una misma línea, en el mismo orden que en el documento)\n${tesseract.trim() || '(no entregó texto)'}`;

export type TipoArchivo = 'pdf' | 'imagen' | 'word' | 'doc' | 'planilla' | 'csv' | 'texto' | 'html' | 'rtf' | 'pptx' | 'eml' | 'zip' | 'msg' | 'rar' | 'heic' | 'desconocido';

const EXT: Record<string, TipoArchivo> = {
  pdf: 'pdf', jpg: 'imagen', jpeg: 'imagen', png: 'imagen', webp: 'imagen', gif: 'imagen', bmp: 'imagen', tif: 'imagen', tiff: 'imagen',
  docx: 'word', dotx: 'word', doc: 'doc', xlsx: 'planilla', xlsm: 'planilla', xls: 'planilla', ods: 'planilla', csv: 'csv', tsv: 'csv',
  txt: 'texto', md: 'texto', html: 'html', htm: 'html', xml: 'html', rtf: 'rtf', pptx: 'pptx', eml: 'eml', zip: 'zip', msg: 'msg', rar: 'rar', heic: 'heic', heif: 'heic',
};

export const extensionDe = (nombre: string) => (nombre.split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase();

/** El CONTENIDO manda sobre el nombre (un «.xls» que es HTML, una foto sin extensión); después la extensión y al final el tipo MIME. */
export function tipoDeArchivo(a: ArchivoEntrada): TipoArchivo {
  const b = a.buffer;
  const ini = b.subarray(0, 12).toString('latin1');
  const porExt = EXT[extensionDe(a.nombre)] || EXT[extensionDe(a.url || '')];
  if (ini.startsWith('%PDF')) return 'pdf';
  if (ini.startsWith('\x89PNG') || ini.startsWith('\xFF\xD8\xFF') || ini.startsWith('GIF8') || (ini.startsWith('RIFF') && ini.slice(8) === 'WEBP')) return 'imagen';
  if (ini.startsWith('{\\rtf')) return 'rtf';
  if (ini.startsWith('Rar!')) return 'rar';
  if (/^[\s\S]{4}ftyp(heic|heix|mif1|msf1)/.test(ini)) return 'heic';
  if (porExt === 'planilla' && /^\s*</.test(b.subarray(0, 100).toString('utf8'))) return 'html'; // exportaciones «.xls» que son una tabla HTML
  if (porExt) return porExt;
  const mime = (a.mime || '').split(';')[0].trim().toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return mime.includes('hei') ? 'heic' : 'imagen';
  if (mime === 'text/csv') return 'csv';
  if (mime === 'text/html') return 'html';
  if (mime === 'message/rfc822') return 'eml';
  if (mime.startsWith('text/')) return 'texto';
  if (mime.includes('wordprocessingml')) return 'word';
  if (mime === 'application/msword') return 'doc';
  if (mime.includes('spreadsheetml') || mime === 'application/vnd.ms-excel') return 'planilla';
  return 'desconocido';
}

/** UTF-8; si sale con caracteres rotos es un archivo de Windows (latin1): «cotización» llegaba como «cotizaci�n». */
function decodificar(b: Buffer): string {
  const t = b.toString('utf8');
  return (t.includes('�') ? b.toString('latin1') : t).replace(/^﻿/, '');
}

const entidades = (s: string) => s
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

/** HTML a texto: cada fila de tabla queda en UNA línea con « | » entre celdas, como las filas de un PDF. */
export function htmlATexto(html: string): string {
  const sinRuido = html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<img\b[^>]*>/gi, '');
  const conFilas = sinRuido.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_, fila: string) => {
    const celdas = [...fila.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map(c => c[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
    return `\n${celdas.join(' | ')}\n`;
  });
  return entidades(conFilas.replace(/<(?:br|\/p|\/div|\/h\d|\/li)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/[ \t]{2,}/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function csvATexto(csv: string): string {
  const primera = csv.split(/\r?\n/).find(l => l.trim()) || '';
  const sep = [';', '\t', '|', ','].map(s => ({ s, n: primera.split(s).length })).sort((x, y) => y.n - x.n)[0].s;
  return csv.split(/\r?\n/).map(linea => {
    const celdas: string[] = [];
    let actual = '', comillas = false;
    for (const ch of linea) {
      if (ch === '"') comillas = !comillas;
      else if (ch === sep && !comillas) { celdas.push(actual); actual = ''; }
      else actual += ch;
    }
    celdas.push(actual);
    return celdas.map(c => c.trim()).filter(Boolean).join(' | ');
  }).filter(Boolean).join('\n');
}

export function rtfATexto(rtf: string): string {
  return rtf
    .replace(/\{\\\*?\\?(?:fonttbl|colortbl|stylesheet|info|pict)\b(?:[^{}]|\{[^{}]*\})*\}/g, '')
    .replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode((Number(n) + 65536) % 65536))
    .replace(/\\cell\b ?/g, ' | ').replace(/\\(?:par|row|line)\b ?/g, '\n').replace(/\\tab\b ?/g, '\t')
    .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '').replace(/\\/g, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

async function planillaATexto(buffer: Buffer): Promise<string> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buffer, { type: 'buffer' });
  return wb.SheetNames.map(nombre => {
    const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, raw: false, blankrows: false, defval: '' }) as unknown[][];
    const t = filas.map(f => f.map(c => String(c).replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ')).filter(Boolean).join('\n');
    return t ? `HOJA: ${nombre}\n${t}` : '';
  }).filter(Boolean).join('\n\n');
}

async function abrirZip(buffer: Buffer): Promise<JSZipT> {
  const JSZip = (await import('jszip')).default;
  return JSZip.loadAsync(buffer).catch(() => { throw new ErrorLectura('El archivo está dañado o protegido con clave: ábrelo y vuelve a guardarlo.'); });
}

async function vision(buffer: Buffer, esPdf: boolean, opts: OpcionesLectura, mime?: string): Promise<string> {
  if (!opts.modulo) return '';
  const { transcribirConVision } = await import('@/app/lib/lectura-vision');
  return transcribirConVision(buffer, { esPdf, mime, modulo: opts.modulo });
}

/** Último recurso: el archivo original entero a Claude (Compras y Auditor). */
async function originalAClaude(buffer: Buffer, opts: OpcionesLectura): Promise<TextoArchivo | null> {
  if (!opts.modulo) return null;
  const { transcribirOriginalConClaude } = await import('@/app/lib/lectura-vision');
  const r = await transcribirOriginalConClaude(buffer, opts.modulo);
  return r && { ...r, metodo: 'vision' };
}

/** Un OCR que no leyó nada igual devuelve rótulos («[[PÁGINA 1]] [PÁGINA SIN TEXTO: …]»): eso no cuenta como texto leído. */
export const soloRotulosDePagina = (t: string): boolean =>
  t.replace(/\[\[PÁGINA[^\]]*\]\]|\[(?:PÁGINA SIN TEXTO|OCR_NO_DISPONIBLE)[^\]]*\]/g, '').trim().length < 20;

async function ocrImagen(buffer: Buffer, mime: string, opts: OpcionesLectura): Promise<TextoArchivo | null> {
  const { combinar } = opts;
  const { ocrImagenConGlmOcr } = await import('@/app/lib/zai-ocr');
  const { ocrImagenLocalTesseract } = await import('@/app/lib/tesseract-ocr');
  const glm = async () => (await ocrImagenConGlmOcr(buffer, mime).catch(e => { console.warn('[lectura-archivo] GLM-OCR (imagen) falló:', String(e).slice(0, 120)); return ''; })).trim();
  const local = async () => (await ocrImagenLocalTesseract(buffer).catch(e => { console.warn('[lectura-archivo] Tesseract falló:', String(e).slice(0, 120)); return ''; })).trim();
  if (combinar) {
    const [g, t] = await Promise.all([glm(), local()]);
    return (g + t).length >= 20 ? { texto: unirTranscripciones(g, t), metodo: 'glm-ocr+tesseract' } : originalAClaude(buffer, opts);
  }
  // Visión PRIMERO: GLM-OCR leyó «6.000,000» por «6.000.000» en una foto nítida (18-dic-2026), y como la cantidad × precio
  // seguía cuadrando ningún control lo veía. GLM y Tesseract quedan de respaldo.
  const v = await vision(buffer, false, opts, mime);
  if (v.length >= 20) return { texto: v, metodo: 'vision' };
  const g = await glm();
  if (g.length >= 20) return { texto: g, metodo: 'glm-ocr' };
  const t = await local();
  return t.length >= 20 ? { texto: t, metodo: 'tesseract' } : null;
}

async function pdfATexto(a: ArchivoEntrada, opts: OpcionesLectura): Promise<TextoArchivo> {
  const { extraerTextoPdfPorUrlConGlmOcr } = await import('@/app/lib/zai-ocr');
  const { ocrPdfLocalTesseract } = await import('@/app/lib/tesseract-ocr');
  const glm = async () => a.url ? (await extraerTextoPdfPorUrlConGlmOcr(a.url, 0).catch(e => { console.warn('[lectura-archivo] GLM-OCR (pdf) falló:', String(e).slice(0, 120)); return ''; })).trim() : '';
  const local = async () => (await ocrPdfLocalTesseract(a.buffer).catch(e => { console.warn('[lectura-archivo] Tesseract (pdf) falló:', String(e).slice(0, 120)); return ''; })).trim();

  let digital = '', paginas = 1, conClave = false;
  try {
    const pdfParse = (await import('@/app/lib/pdf-parse-seguro')).default;
    const { renderPaginaPorFilas } = await import('@/app/lib/pdf-texto-por-filas');
    const r = await pdfParse(a.buffer, { pagerender: renderPaginaPorFilas });
    digital = (r.text || '').trim(); paginas = r.numpages || 1;
  } catch (e) {
    conClave = /password/i.test(String(e));
    console.warn('[lectura-archivo] pdf-parse falló:', String(e).slice(0, 120));
  }

  if (digital.length >= 150) {
    if (opts.ocrSiTextoEscaso && digital.length / paginas < 400) {
      const [g, t] = await Promise.all([glm(), local()]);
      if ((g + t).length >= 50) return { texto: `TEXTO DIGITAL DEL PDF (puede ser parcial: las tablas e imágenes no vienen aquí)\n${digital}\n\n${unirTranscripciones(g, t)}`, metodo: 'pdf-parse+ocr' };
    }
    // El membrete es texto pero la tabla puede venir pegada como imagen (INSTRU PRODUCTOS, 3789-30-LE26).
    if (opts.faltanDatos?.(digital)) {
      let extra = await glm();
      if (opts.faltanDatos(extra)) extra = await local();
      if (!opts.faltanDatos(extra)) return { texto: `${digital}\n${extra}`, metodo: 'pdf-parse+ocr' };
    }
    const { textoDePaginasConImagen } = await import('@/app/lib/pdf-paginas-imagen');
    const avisos: string[] = [];
    const img = await textoDePaginasConImagen(a.buffer, avisos, opts.modulo ? png => vision(png, false, opts, 'image/png') : undefined);
    return img ? { texto: `${digital}\n\n${img}`, metodo: 'pdf-parse+imagenes', avisos } : { texto: digital, metodo: 'pdf-parse', avisos };
  }

  if (opts.combinar) {
    const [g, t] = await Promise.all([glm(), local()]);
    if ((g + t).length >= 50 && !(opts.modulo && soloRotulosDePagina(g + t))) return { texto: unirTranscripciones(g, t), metodo: 'glm-ocr+tesseract' };
  }
  // Visión primero mientras quepan todas las páginas; un documento más largo va por GLM-OCR para no leerlo a medias.
  const { MAX_PAGINAS_VISION } = await import('@/app/lib/lectura-vision');
  const v = paginas <= MAX_PAGINAS_VISION ? await vision(a.buffer, true, opts) : '';
  if (v.length >= 50) return { texto: v, metodo: 'vision' };
  const g = await glm();
  if (g.length >= 50 && !(opts.modulo && soloRotulosDePagina(g))) return { texto: g, metodo: 'glm-ocr' };
  const original = conClave ? null : await originalAClaude(a.buffer, opts);
  if (original) return original;
  const t = await local();
  if (g.length >= 50 && soloRotulosDePagina(t)) return { texto: g, metodo: 'glm-ocr' };
  if (t.length >= 50) return { texto: t, metodo: 'tesseract' };
  const resto = [g, t, digital].sort((x, y) => y.length - x.length)[0];
  if (resto.length >= 20) return { texto: resto, metodo: 'pdf-parcial' };
  throw new ErrorLectura(conClave
    ? 'El PDF tiene clave: guárdalo sin clave y vuelve a subirlo.'
    : 'No se pudo leer el PDF: no tiene texto y el lector de imágenes no transcribió nada. Sube una copia más nítida.');
}

async function wordATexto(a: ArchivoEntrada, opts: OpcionesLectura): Promise<TextoArchivo> {
  const mammoth = await import('mammoth');
  const html = await mammoth.convertToHtml({ buffer: a.buffer }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })
    .catch(() => { throw new ErrorLectura('El Word está dañado o protegido con clave: ábrelo y guárdalo como PDF.'); });
  const zip = await abrirZip(a.buffer);
  // mammoth no lee encabezado ni pie: ahí suele estar el nombre y RUT del proveedor.
  const membrete: string[] = [];
  for (const f of Object.keys(zip.files).filter(n => /^word\/(header|footer)\d*\.xml$/.test(n))) {
    const t = entidades((await zip.files[f].async('string')).replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')).trim();
    if (t && !membrete.includes(t)) membrete.push(t);
  }
  const cuerpo = htmlATexto(html.value);
  // Cotización pegada como foto dentro del Word: se leen las imágenes grandes.
  const fotos: string[] = [];
  if (cuerpo.length < 150) {
    for (const f of Object.keys(zip.files).filter(n => /^word\/media\/.+\.(png|jpe?g)$/i.test(n)).slice(0, 4)) {
      const b = await zip.files[f].async('nodebuffer');
      if (b.length < 20_000) continue; // logos y firmas
      const r = await ocrImagen(b, /png$/i.test(f) ? 'image/png' : 'image/jpeg', opts);
      if (r) fotos.push(r.texto);
    }
  }
  const texto = [...membrete, cuerpo, ...fotos].filter(Boolean).join('\n\n').trim();
  if (texto.length < 20) throw new ErrorLectura('El Word no tiene texto legible.');
  return { texto, metodo: fotos.length ? 'word+ocr' : 'word' };
}

/** «=?utf-8?B?…?=» de asuntos y nombres de adjunto. */
const cabeceraDecodificada = (s: string) => s.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=\s*/gi, (_, cs: string, m: string, v: string) => {
  const b = m.toLowerCase() === 'b' ? Buffer.from(v, 'base64') : Buffer.from(qp(v.replace(/_/g, ' ')), 'latin1');
  return b.toString(/utf-?8/i.test(cs) ? 'utf8' : 'latin1');
});
const qp = (s: string) => s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

interface ParteCorreo { tipo: string; nombre: string; cuerpo: Buffer }
function partesDeCorreo(crudo: string, nivel = 0): { cabeceras: string; partes: ParteCorreo[] } {
  const corte = /\r?\n\r?\n/.exec(crudo);
  const cabeceras = (corte ? crudo.slice(0, corte.index) : crudo).replace(/\r?\n[ \t]+/g, ' ');
  const cuerpo = corte ? crudo.slice(corte.index + corte[0].length) : '';
  const cab = (n: string) => new RegExp(`^${n}:\\s*(.*)$`, 'im').exec(cabeceras)?.[1] || '';
  const contentType = cab('content-type') || 'text/plain';
  const tipo = contentType.split(';')[0].trim().toLowerCase();
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  if (tipo.startsWith('multipart/') && boundary && nivel < 4) {
    const trozos = cuerpo.split(`--${boundary}`).slice(1).filter(t => !t.startsWith('--'));
    return { cabeceras, partes: trozos.flatMap(t => partesDeCorreo(t.replace(/^\r?\n/, ''), nivel + 1).partes) };
  }
  const enc = cab('content-transfer-encoding').trim().toLowerCase();
  const bytes = enc === 'base64' ? Buffer.from(cuerpo, 'base64') : Buffer.from(enc === 'quoted-printable' ? qp(cuerpo) : cuerpo, 'latin1');
  const nombre = cabeceraDecodificada(/(?:filename|name)="?([^";]+)"?/i.exec(`${cab('content-disposition')};${contentType}`)?.[1] || '');
  return { cabeceras, partes: [{ tipo, nombre, cuerpo: bytes }] };
}

async function correoATexto(a: ArchivoEntrada, opts: OpcionesLectura, nivel: number): Promise<TextoArchivo> {
  const { cabeceras, partes } = partesDeCorreo(a.buffer.toString('latin1'));
  const out: string[] = [];
  for (const n of ['From', 'Date', 'Subject']) {
    const v = new RegExp(`^${n}:\\s*(.*)$`, 'im').exec(cabeceras)?.[1];
    if (v) out.push(`${n}: ${cabeceraDecodificada(Buffer.from(v, 'latin1').toString('latin1'))}`);
  }
  const textos = partes.filter(p => !p.nombre);
  const plano = textos.find(p => p.tipo === 'text/plain'), html = textos.find(p => p.tipo === 'text/html');
  // El HTML conserva las filas de las tablas; el texto plano del correo suele romperlas.
  if (html && (/<table/i.test(decodificar(html.cuerpo)) || !plano)) out.push(htmlATexto(decodificar(html.cuerpo)));
  else if (plano) out.push(decodificar(plano.cuerpo).trim());
  for (const p of partes.filter(x => x.nombre && !(x.tipo.startsWith('image/') && x.cuerpo.length < 20_000)).slice(0, 8)) {
    const r = await transcribirArchivo({ buffer: p.cuerpo, nombre: p.nombre, mime: p.tipo }, opts, nivel + 1).catch(() => null);
    out.push(r ? `ADJUNTO «${p.nombre}»\n${r.texto}` : `ADJUNTO «${p.nombre}» (no se pudo leer: súbelo aparte)`);
  }
  const texto = out.join('\n\n').trim();
  if (texto.length < 20) throw new ErrorLectura('El correo no trae texto ni adjuntos legibles.');
  return { texto, metodo: 'correo' };
}

const MAX_ARCHIVOS_ZIP = 10;
const MAX_BYTES_ZIP = 40 * 1024 * 1024;

async function zipATexto(a: ArchivoEntrada, opts: OpcionesLectura, nivel: number): Promise<TextoArchivo> {
  const zip = await abrirZip(a.buffer);
  const archivos = Object.values(zip.files).filter(f => !f.dir && !/(^|\/)(__MACOSX|\.)/.test(f.name));
  // El tamaño declarado se revisa ANTES de descomprimir (un zip chico puede expandirse a gigas).
  const total = archivos.reduce((s, f) => s + ((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  if (archivos.length > MAX_ARCHIVOS_ZIP || total > MAX_BYTES_ZIP) throw new ErrorLectura(`El comprimido trae demasiado (${archivos.length} archivos): sube las cotizaciones por separado.`);
  const out: string[] = [];
  let leidos = 0;
  for (const f of archivos) {
    try {
      const r = await transcribirArchivo({ buffer: await f.async('nodebuffer'), nombre: f.name }, opts, nivel + 1);
      out.push(`ARCHIVO «${f.name}»\n${r.texto}`); leidos++;
    } catch (e) { out.push(`ARCHIVO «${f.name}» (no se pudo leer: ${e instanceof ErrorLectura ? e.message : 'error'})`); }
  }
  if (!leidos) throw new ErrorLectura('No se pudo leer ningún archivo del comprimido.');
  return { texto: out.join('\n\n'), metodo: 'zip' };
}

export async function transcribirArchivo(a: ArchivoEntrada, opts: OpcionesLectura = {}, nivel = 0): Promise<TextoArchivo> {
  if (!a.buffer.length) throw new ErrorLectura('El archivo quedó vacío al subirlo (0 bytes): vuelve a subirlo.');
  const tipo = tipoDeArchivo(a);
  const listo = (texto: string, metodo: string, vacio: string): TextoArchivo => {
    if (texto.trim().length < 20) throw new ErrorLectura(vacio);
    return { texto: texto.trim(), metodo };
  };
  if (nivel > 2) throw new ErrorLectura('Hay archivos anidados en demasiados niveles.');
  switch (tipo) {
    case 'pdf': return pdfATexto(a, opts);
    case 'imagen': {
      const mime = a.mime?.startsWith('image/') ? a.mime : a.buffer[0] === 0x89 ? 'image/png' : 'image/jpeg';
      const r = await ocrImagen(a.buffer, mime, opts);
      if (!r) throw new ErrorLectura('No se pudo leer la imagen: sube una foto más nítida, derecha y con toda la hoja.');
      return r;
    }
    case 'word': return wordATexto(a, opts);
    case 'doc': {
      // Muchos «.doc» son en realidad .docx (zip) o RTF renombrados.
      if (a.buffer.subarray(0, 2).toString() === 'PK') return wordATexto(a, opts);
      const WordExtractor = (await import('word-extractor')).default;
      const doc = await new WordExtractor().extract(a.buffer).catch(() => { throw new ErrorLectura('No se pudo abrir el Word antiguo (.doc): guárdalo como .docx o PDF.'); });
      return listo([doc.getHeaders?.(), doc.getBody(), doc.getFootnotes?.()].filter(Boolean).join('\n'), 'word', 'El Word no tiene texto legible.');
    }
    case 'planilla': {
      const t = await planillaATexto(a.buffer).catch(() => { throw new ErrorLectura('No se pudo abrir la planilla (¿tiene clave o está dañada?).'); });
      return listo(t, 'excel', 'La planilla está vacía.');
    }
    case 'csv': return listo(csvATexto(decodificar(a.buffer)), 'texto', 'El archivo está vacío.');
    case 'texto': return listo(decodificar(a.buffer), 'texto', 'El archivo de texto está vacío o es demasiado corto.');
    case 'html': return listo(htmlATexto(decodificar(a.buffer)), 'html', 'La página no tiene texto legible.');
    case 'rtf': return listo(rtfATexto(a.buffer.toString('latin1')), 'rtf', 'El documento no tiene texto legible.');
    case 'pptx': {
      const zip = await abrirZip(a.buffer);
      const hojas = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((x, y) => x.localeCompare(y, 'es', { numeric: true }));
      const t = await Promise.all(hojas.map(async n => entidades((await zip.files[n].async('string')).replace(/<\/a:p>/g, '\n').replace(/<[^>]+>/g, ''))));
      return listo(t.join('\n\n'), 'pptx', 'La presentación no tiene texto legible.');
    }
    case 'eml': return correoATexto(a, opts, nivel);
    case 'zip': return zipATexto(a, opts, nivel);
    case 'msg': throw new ErrorLectura('Los correos .msg de Outlook no se pueden leer: guarda el adjunto (PDF) o el correo como .eml y súbelo.');
    case 'rar': throw new ErrorLectura('Los .rar no se pueden leer: descomprímelo y sube los archivos (o usa .zip).');
    case 'heic': throw new ErrorLectura('Las fotos HEIC de iPhone no se pueden leer: envíala como JPG (Ajustes → Cámara → Formatos → «Más compatible»).');
    default: throw new ErrorLectura(`No se reconoce el formato de «${a.nombre}». Sube PDF, Word, Excel, imagen, correo .eml o texto.`);
  }
}
