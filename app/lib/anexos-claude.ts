// app/lib/anexos-claude.ts
// Anexos hechos con Claude (conector MCP): el motor rellena, Claude propone lo que quedó en blanco y se guarda un
// BORRADOR, firmado y timbrado si la persona lo pide. Reglas de lo que se acepta en anexos-claude-core.ts.
// La generación de la pantalla de Pre-postulación no pasa por acá.
// Multiempresa: hoy solo Grupo ICA; anexos aún lee tablas sin cliente_id.
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { borrarDocumentoR2, subirDocumentoR2 } from '@/app/lib/r2';
import { cargarDocumentoYEmpresa, obtenerItemsCosteoParaAnexo, obtenerTextoBasesParaAnexo, obtenerDatosAuditorParaAnexo, obtenerExperienciaOcParaAnexo, cargarDocumentoXlsx, cargarEmpresaEnriquecida } from '@/app/lib/anexos-datos';
import { matchearPreciosExcel } from '@/app/lib/anexos-excel-precios';
import { analizarFormularioExcel, problemaDePrecios, rellenarFormularioExcel, type ImagenFirma } from '@/app/lib/anexos-excel-formulario';
import { analizarAnexoParaUI, generarAnexoFinal, descargarFirma } from '@/app/lib/anexos-rellenar';
import { abrirDocx, guardarDocx, normalizarParaIds, verificarXmlBienFormado } from '@/app/lib/anexos-docx';
import { clasificarAnexo, textoPlanoDeXml } from '@/app/lib/anexos-dividir';
import { verificarTotalContraCosteo } from '@/app/lib/anexos-total-costeo';
import { candadoDelNegocio } from '@/app/lib/auditor-prepostulacion';
import { normalizarEstado } from '@/app/lib/pipeline';
import { AvisoMcp } from '@/app/lib/mcp-protocolo';
import { documentosDeEmpresa, textoDeDocumento } from '@/app/lib/claude-empresa';
import { casillasExtra, completarMarcadores, escribirExtras, sinLlenar } from '@/app/lib/anexos-claude-extras';
import { corregirCeldas, corregirParrafos, documentoNumerado, loEscrito, type Correccion } from '@/app/lib/anexos-claude-corregir';
import { recolectarPendientes, filtrarPropuestas, construirFuentes, respuestasDeFirma, conNumeroDeCuenta, type Propuesta } from '@/app/lib/anexos-claude-core';
import { repararLetras } from '@/app/lib/reparar-letras';

const CONTENT_TYPE_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const CONTENT_TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CAJA_BORRADORES = 'Borradores Claude';
const ES_EXCEL = /\.xls[xm]$/i;

export interface NegocioAnexo {
  id: number; clienteId: number; codigo: string; empresaId: number; estadoPipeline: string | null;
  /** Lo que eligió la persona al generar. Sin esto: firma principal y timbre. */
  sellos?: Sellos;
}
export interface Sellos { firma: { id: number; url: string } | null; timbre: boolean }

/** La empresa con las imágenes que se eligieron: el motor firma con lo que encuentra en la ficha. */
export const conSellos = <T extends { firma_url: string | null; timbre_url: string | null }>(n: NegocioAnexo, empresa: T): T => (n.sellos
  ? { ...empresa, firma_url: n.sellos.firma?.url ?? null, timbre_url: n.sellos.timbre ? empresa.timbre_url : null }
  : empresa);

export async function anexosDeLicitacion(codigo: string): Promise<{ id: number; nombre: string }[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, documento_nombre AS nombre FROM documentos_cache
      WHERE licitacion_codigo = ? AND (categoria IS NULL OR categoria <> 'DOCUMENTOS_PROPIOS')
        AND (documento_nombre LIKE '%.doc' OR documento_nombre LIKE '%.docx' OR documento_nombre LIKE '%.xls_')
      ORDER BY documento_nombre`,
    [codigo],
  );
  return rows as unknown as { id: number; nombre: string }[];
}

export async function borradoresDeClaude(codigo: string): Promise<{ nombre: string; url: string }[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT documento_nombre AS nombre, documento_url_local AS url FROM documentos_cache
      WHERE licitacion_codigo = ? AND categoria = 'DOCUMENTOS_PROPIOS' AND subcategoria = ? ORDER BY created_at DESC`,
    [codigo, CAJA_BORRADORES],
  );
  return rows as unknown as { nombre: string; url: string }[];
}

/** El texto completo de las bases (el motor solo usa los primeros 14.000 caracteres). */
export async function textoBasesCompleto(codigo: string): Promise<string> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT documento_nombre, texto_extraido FROM documentos_cache
      WHERE licitacion_codigo = ? AND categoria IN ('BASES_ADMINISTRATIVAS', 'BASES_TECNICAS') ORDER BY created_at ASC`,
    [codigo],
  );
  return rows.filter(d => d.texto_extraido?.trim())
    .map(d => `--- ${d.documento_nombre} ---\n${repararLetras(d.texto_extraido).trim()}`).join('\n\n');
}

/** El mismo candado de la pantalla: sin certificado de admisibilidad no salen económico ni técnico. */
export async function exigirCandado(n: NegocioAnexo) {
  if (!['ANEXOS', 'ANEXO_LISTO', 'VISADO'].includes(normalizarEstado(n.estadoPipeline))) return;
  const candado = await candadoDelNegocio(n.id, n.codigo);
  if (candado && !candado.puedeGenerarAnexos) {
    throw new AvisoMcp('Bloqueado por el candado de anexos: hay pendientes en Pre-postulación que resolver antes de crear este anexo.');
  }
}

/** Nombre con fecha y hora: un borrador nuevo nunca pisa uno anterior ni un anexo corregido a mano. */
export async function subirBorrador(n: NegocioAnexo, nombreOriginal: string, buffer: Buffer, usuarioId: number) {
  const sello = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const excel = ES_EXCEL.test(nombreOriginal);
  const pdf = /\.pdf$/i.test(nombreOriginal);
  const nombre = `BORRADOR_CLAUDE_${sello}_${nombreOriginal.replace(/\.(docx?|xls[xm]|pdf)$/i, '')}.${pdf ? 'pdf' : excel ? 'xlsx' : 'docx'}`;
  const tipo = pdf ? 'application/pdf' : excel ? CONTENT_TYPE_XLSX : CONTENT_TYPE_DOCX;
  const url = await subirDocumentoR2(n.codigo, nombre, buffer, tipo);
  await pool.query(
    `INSERT INTO documentos_cache
       (licitacion_codigo, documento_nombre, documento_url_local, size_bytes, content_type, categoria, subcategoria, usuario_id)
     VALUES (?, ?, ?, ?, ?, 'DOCUMENTOS_PROPIOS', ?, ?)`,
    [n.codigo, nombre, url, buffer.length, tipo, CAJA_BORRADORES, usuarioId],
  );
  return { nombre, url };
}

/** Borra un borrador que se rehízo en la misma corrida, salvo que alguien ya lo haya puesto en un punto de la postulación. */
export async function retirarBorrador(codigo: string, url: string): Promise<void> {
  const [r] = await pool.query<ResultSetHeader>(
    `DELETE FROM documentos_cache
      WHERE licitacion_codigo = ? AND documento_url_local = ? AND categoria = 'DOCUMENTOS_PROPIOS' AND subcategoria = ?
        AND NOT EXISTS (SELECT 1 FROM checklist_comercial_documentos c WHERE c.url = ?)`,
    [codigo, url, CAJA_BORRADORES, url],
  );
  if (r.affectedRows) await borrarDocumentoR2(url).catch(e => console.warn('[anexos-claude] borrador repetido en R2:', String(e)));
}

/** El formulario de oferta en Excel: los datos de la empresa y los precios los pone el motor. */
async function prepararExcel(n: NegocioAnexo, documentoId: string) {
  await exigirCandado(n);
  const [{ bufferOriginal, nombreOriginal }, empresa, costeo, auditor, bases] = await Promise.all([
    cargarDocumentoXlsx(n.codigo, documentoId),
    cargarEmpresaEnriquecida(n.codigo, String(n.empresaId)).then(e => conSellos(n, e)),
    obtenerItemsCosteoParaAnexo(n.codigo),
    obtenerDatosAuditorParaAnexo(n.codigo),
    textoBasesCompleto(n.codigo),
  ]);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bufferOriginal as unknown as ExcelJS.Buffer);
  const form = analizarFormularioExcel(wb, empresa as unknown as Record<string, unknown>);
  if (!form) throw new AvisoMcp('No se reconoció una tabla de precios en este Excel: hay que llenarlo a mano.');
  const matches = await matchearPreciosExcel(form.tabla, costeo);
  return { wb, form, matches, nombreOriginal, empresa, costeo, fuentes: construirFuentes(empresa, costeo, auditor, bases) };
}

export async function imagenConTamano(url: string | null | undefined): Promise<ImagenFirma | null> {
  const img = url ? await descargarFirma(url) : null;
  if (!img) return null;
  const { width, height } = await sharp(img.buffer).metadata();
  return width && height ? { ...img, anchoPx: width, altoPx: height } : null;
}

async function guardarBorradorExcel(n: NegocioAnexo, documentoId: string, respuestas: Propuesta[], correcciones: Correccion[], firmar: boolean, usuarioId: number) {
  const a = await prepararExcel(n, documentoId);
  const problema = problemaDePrecios(a.form, a.matches, a.costeo);
  if (problema) throw new AvisoMcp(`No se guardó: la oferta económica va completa y cuadrada con el costeo. ${problema}.`);
  const { aceptadas, rechazadas } = filtrarPropuestas(respuestas, a.form.pendientes, { ...a.fuentes, documentos: await documentosCitados(n, respuestas) });

  const corregidas = corregirCeldas(a.form, correcciones, a.fuentes.ficha);
  const pideTimbre = /timbre/i.test(a.form.firma?.texto ?? '');
  const conFirma = firmar && !!a.form.firma;
  const firma = conFirma ? await imagenConTamano(a.empresa.firma_url) : null;
  const timbre = conFirma && pideTimbre ? await imagenConTamano(a.empresa.timbre_url) : null;
  const { completados, totalNeto } = rellenarFormularioExcel(a.wb, a.form, a.matches, [...conNumeroDeCuenta(aceptadas, (a.empresa as unknown as Record<string, unknown>).banco_numero), ...corregidas.aceptadas], firma, timbre);
  const borrador = await subirBorrador(n, a.nombreOriginal, Buffer.from(await a.wb.xlsx.writeBuffer()), usuarioId);

  const avisos: string[] = [];
  if (!firmar) avisos.push('El borrador va sin firma.');
  else if (n.sellos && !n.sellos.firma) avisos.push('Va sin firma, como se pidió.');
  else if (!firma) avisos.push('No se pudo firmar: no se encontró dónde firmar o la empresa no tiene la imagen.');
  if (firmar && pideTimbre && !timbre) avisos.push(n.sellos?.timbre === false ? 'El anexo pide timbre y se pidió sin timbre.' : 'El anexo pide timbre y no se pudo poner.');
  const escritas = aceptadas.map(x => ({ casilla: x.etiqueta, valor: x.valor, fuente: x.fuente, cita: x.cita }));
  return {
    borrador,
    firma: firma ? 'Se pidió firmado: firma estampada.' : 'Sin firma.',
    casillas_llenas: completados,
    total_neto: totalNeto,
    precios: a.matches.map(m => ({ item: m.texto, precio_unitario_neto: m.precioUnitario })),
    escritas_por_ti: escritas,
    decididas_por_ti_para_revisar: escritas.filter(x => x.fuente === 'decision'),
    rechazadas,
    correcciones_rechazadas: corregidas.rechazadas,
    como_quedo: [...a.form.datos.map(d => d.celda), ...[...aceptadas, ...corregidas.aceptadas].map(x => x.id.replace('celda:', ''))]
      .filter((ref, i, todas) => todas.indexOf(ref) === i).map(ref => `${ref}|${a.form.ws.getCell(ref).value ?? ''}`),
    casillas_en_blanco: a.form.pendientes.filter(p => !a.form.ws.getCell(p.id.replace('celda:', '')).value).map(p => p.etiqueta.slice(0, 140)),
    avisos,
  };
}

async function esAnexoExcel(n: NegocioAnexo, documentoId: string) {
  const doc = (await anexosDeLicitacion(n.codigo)).find(d => String(d.id) === documentoId);
  if (!doc) throw new AvisoMcp('Ese documento no es un anexo de esta licitación.');
  return ES_EXCEL.test(doc.nombre);
}

const datosDeMarcadores = (n: NegocioAnexo, empresa: object) =>
  ({ codigo: n.codigo, dia: String((empresa as { fecha_hoy_dia?: unknown }).fecha_hoy_dia ?? '') });

/** Carga el anexo, aplica el candado y lo pasa por el motor. */
async function prepararAnexo(n: NegocioAnexo, documentoId: string) {
  const [{ bufferOriginal: descargado, nombreOriginal, empresa: ficha }, costeo, basesMotor, auditor, experiencia, bases] = await Promise.all([
    cargarDocumentoYEmpresa(n.codigo, documentoId, String(n.empresaId)),
    obtenerItemsCosteoParaAnexo(n.codigo),
    obtenerTextoBasesParaAnexo(n.codigo),
    obtenerDatosAuditorParaAnexo(n.codigo),
    obtenerExperienciaOcParaAnexo(n.empresaId),
    textoBasesCompleto(n.codigo),
  ]);
  const empresa = conSellos(n, ficha);
  const { zip, xml } = await abrirDocx(descargado);
  const texto = textoPlanoDeXml(xml);
  // Las casillas para marcar se identifican por el id del párrafo: se fija acá para que analizar y generar vean el mismo.
  const bufferOriginal = await guardarDocx(zip, normalizarParaIds(xml).xml);

  // «sin_clasificar» también se frena: puede ser económico o técnico.
  if (clasificarAnexo(nombreOriginal, texto) !== 'administrativo') await exigirCandado(n);

  const analisis = await analizarAnexoParaUI(bufferOriginal, empresa, costeo, basesMotor, auditor, false, experiencia);
  if (analisis.avisoNoAplica) throw new AvisoMcp(`Este anexo no nos corresponde: ${analisis.avisoNoAplica.motivo}`);
  // Lo que el motor no ve se busca sobre lo que el motor SÍ deja escrito, para no ofrecer una casilla que él llena.
  const delMotor = await generarAnexoFinal(bufferOriginal, empresa, {}, costeo, basesMotor, auditor, experiencia);
  const marcado = completarMarcadores((await abrirDocx(delMotor.buffer)).xml, datosDeMarcadores(n, empresa));
  const delAnalisis = recolectarPendientes(analisis);
  const extras = casillasExtra(marcado.xml).filter(e => !delAnalisis.some(p => p.id.includes(e.id.split(':')[1])));
  return {
    bufferOriginal, nombreOriginal, empresa, costeo, basesMotor, auditor, experiencia, analisis, xmlDelMotor: marcado.xml,
    pendientes: [...delAnalisis, ...extras], fuentes: construirFuentes(empresa, costeo, auditor, bases, experiencia),
  };
}

export async function verAnexo(n: NegocioAnexo, documentoId: string) {
  if (await esAnexoExcel(n, documentoId)) {
    const x = await prepararExcel(n, documentoId);
    return {
      anexo: x.nombreOriginal,
      casillas_en_blanco: x.form.pendientes,
      precios_del_costeo: x.matches.map(m => ({ item: m.texto, precio_unitario_neto: m.precioUnitario })),
      problema_con_precios: problemaDePrecios(x.form, x.matches, x.costeo),
      firma: {
        lugares: x.form.firma ? [{ lugar: x.form.firma.texto, con_firmar_se_estampa: 'firma' }] : [],
        la_empresa_tiene_firma: !!x.empresa.firma_url, la_empresa_tiene_timbre: !!x.empresa.timbre_url,
      },
      fuentes: { ficha: x.fuentes.ficha, costeo: x.fuentes.costeo, auditor: x.fuentes.auditor },
      documento: [x.form.texto, ...x.form.datos.map(d => `${d.celda}|${d.valor}`)].join('\n').slice(0, 60_000),
    };
  }
  const a = await prepararAnexo(n, documentoId);
  const { firma } = a.analisis;
  return {
    anexo: a.nombreOriginal,
    casillas_en_blanco: a.pendientes,
    firma: {
      lugares: firma.lugares.map(l => ({ lugar: l.contexto.slice(0, 140), con_firmar_se_estampa: l.porDefecto })),
      la_empresa_tiene_firma: firma.disponible, la_empresa_tiene_timbre: firma.timbreDisponible,
    },
    fuentes: { ficha: a.fuentes.ficha, costeo: a.fuentes.costeo, auditor: a.fuentes.auditor, ordenes_compra: a.fuentes.ordenes_compra },
    documento: documentoNumerado(a.xmlDelMotor).slice(0, 60_000),
  };
}

/** Texto de los documentos de la empresa que Claude citó, para comprobar las citas. */
async function documentosCitados(n: NegocioAnexo, respuestas: Propuesta[]): Promise<Record<string, string>> {
  const pedidos = new Set(respuestas.filter(r => r.fuente === 'documento').map(r => String(r.documento_id)));
  if (!pedidos.size) return {};
  const docs = (await documentosDeEmpresa(n.clienteId, n.empresaId)).filter(d => pedidos.has(String(d.id)));
  return Object.fromEntries(await Promise.all(docs.map(async d => [String(d.id), (await textoDeDocumento(d)) ?? ''] as const)));
}

export async function guardarBorrador(
  n: NegocioAnexo, documentoId: string, respuestas: Propuesta[], correcciones: Correccion[], firmar: boolean, usuarioId: number,
) {
  if (await esAnexoExcel(n, documentoId)) return guardarBorradorExcel(n, documentoId, respuestas, correcciones, firmar, usuarioId);
  const a = await prepararAnexo(n, documentoId);
  const { aceptadas, rechazadas } = filtrarPropuestas(respuestas, a.pendientes, { ...a.fuentes, documentos: await documentosCitados(n, respuestas) });
  const numeroCuenta = (a.empresa as unknown as Record<string, unknown>).banco_numero;
  const aEscribir = conNumeroDeCuenta(aceptadas, numeroCuenta);
  const { lugares } = a.analisis.firma;
  const resultado = await generarAnexoFinal(
    a.bufferOriginal, a.empresa,
    { ...Object.fromEntries(aEscribir.map(x => [x.id, x.valor])), ...(firmar ? respuestasDeFirma(lugares) : {}) },
    a.costeo, a.basesMotor, a.auditor, a.experiencia,
  );
  if (!resultado.integridad.parrafosIguales) throw new AvisoMcp('El documento generado no calza con el original. No se guardó.');
  const generado = await abrirDocx(resultado.buffer);
  const marcado = completarMarcadores(generado.xml, datosDeMarcadores(n, a.empresa));
  const extra = escribirExtras(marcado.xml, aEscribir);
  const corregido = corregirParrafos(extra.xml, correcciones, a.fuentes.ficha);
  const buffer = await guardarDocx(generado.zip, corregido.xml);
  const xml = verificarXmlBienFormado(corregido.xml);
  if (!xml.valido) throw new AvisoMcp(`El documento quedó mal formado (${xml.error}). No se guardó.`);
  const total = await verificarTotalContraCosteo(n.codigo, resultado.totalesEscritos);
  if (total && !total.calza) throw new AvisoMcp(total.mensaje);

  const borrador = await subirBorrador(n, a.nombreOriginal, buffer, usuarioId);

  const estampados = firmar ? lugares.filter(l => l.porDefecto !== 'ninguna').length : 0;
  const avisos = [...resultado.avisos, ...sinLlenar(corregido.xml).map(t => `Sigue sin llenar, revísalo a mano: «${t}»`)];
  if (!firmar && resultado.firmaRequerida) avisos.push('El borrador va sin firma.');
  if (firmar && !lugares.length) avisos.push('No se detectó dónde firmar en este anexo: revisa si pide firma.');
  if (firmar && estampados < lugares.length) avisos.push(n.sellos && !n.sellos.firma ? 'Va sin firma, como se pidió.' : 'Quedaron lugares de firma sin estampar porque la empresa no tiene la imagen cargada.');
  if (firmar && !a.empresa.timbre_url && a.analisis.firma.timbreDetectado) avisos.push(n.sellos?.timbre === false ? 'El anexo pide timbre y se pidió sin timbre.' : 'El anexo pide timbre y la empresa no lo tiene cargado.');

  const escritas = aceptadas.map(x => ({ casilla: x.etiqueta, valor: x.opcion ?? x.valor, fuente: x.fuente, cita: x.cita }));
  return {
    borrador,
    firma: firmar ? `Se pidió firmado: ${estampados} de ${lugares.length} lugar(es) estampados.` : 'Sin firma.',
    casillas_llenas: resultado.completados + marcado.completados + extra.completados,
    escritas_por_ti: escritas,
    decididas_por_ti_para_revisar: escritas.filter(x => x.fuente === 'decision'),
    rechazadas,
    correcciones_rechazadas: corregido.rechazadas,
    como_quedo: loEscrito((await abrirDocx(a.bufferOriginal)).xml, corregido.xml).map(t => (numeroCuenta ? t.replaceAll(String(numeroCuenta), '(número de cuenta puesto)') : t)),
    casillas_en_blanco: a.pendientes.filter(p => !aEscribir.some(x => x.id === p.id)).map(p => p.etiqueta.slice(0, 140)),
    avisos,
  };
}
