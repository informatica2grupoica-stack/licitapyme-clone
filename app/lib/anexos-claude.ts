// app/lib/anexos-claude.ts
// Anexos hechos con Claude (conector MCP): el motor rellena, Claude propone lo que quedó en blanco y se guarda un
// BORRADOR, firmado y timbrado si la persona lo pide. Reglas de lo que se acepta en anexos-claude-core.ts.
// La generación de la pantalla de Pre-postulación no pasa por acá.
// Multiempresa: hoy solo Grupo ICA; anexos aún lee tablas sin cliente_id.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { subirDocumentoR2 } from '@/app/lib/r2';
import { cargarDocumentoYEmpresa, obtenerItemsCosteoParaAnexo, obtenerTextoBasesParaAnexo, obtenerDatosAuditorParaAnexo, obtenerExperienciaOcParaAnexo } from '@/app/lib/anexos-datos';
import { analizarAnexoParaUI, generarAnexoFinal } from '@/app/lib/anexos-rellenar';
import { abrirDocx, guardarDocx, normalizarParaIds, verificarXmlBienFormado } from '@/app/lib/anexos-docx';
import { clasificarAnexo, textoPlanoDeXml } from '@/app/lib/anexos-dividir';
import { verificarTotalContraCosteo } from '@/app/lib/anexos-total-costeo';
import { candadoDelNegocio } from '@/app/lib/auditor-prepostulacion';
import { normalizarEstado } from '@/app/lib/pipeline';
import { AvisoMcp } from '@/app/lib/mcp-protocolo';
import { documentosDeEmpresa, textoDeDocumento } from '@/app/lib/claude-empresa';
import { recolectarPendientes, filtrarPropuestas, construirFuentes, respuestasDeFirma, type Propuesta } from '@/app/lib/anexos-claude-core';

const CONTENT_TYPE_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const CAJA_BORRADORES = 'Borradores Claude';

export interface NegocioAnexo { id: number; clienteId: number; codigo: string; empresaId: number; estadoPipeline: string | null }

export async function anexosWord(codigo: string): Promise<{ id: number; nombre: string }[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, documento_nombre AS nombre FROM documentos_cache
      WHERE licitacion_codigo = ? AND (categoria IS NULL OR categoria <> 'DOCUMENTOS_PROPIOS')
        AND (documento_nombre LIKE '%.doc' OR documento_nombre LIKE '%.docx')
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
    .map(d => `--- ${d.documento_nombre} ---\n${d.texto_extraido.trim()}`).join('\n\n');
}

/** Carga el anexo, aplica el candado y lo pasa por el motor. */
async function prepararAnexo(n: NegocioAnexo, documentoId: string) {
  if (!(await anexosWord(n.codigo)).some(d => String(d.id) === documentoId)) {
    throw new AvisoMcp('Ese documento no es un anexo Word de esta licitación.');
  }
  const [{ bufferOriginal: descargado, nombreOriginal, empresa }, costeo, basesMotor, auditor, experiencia, bases] = await Promise.all([
    cargarDocumentoYEmpresa(n.codigo, documentoId, String(n.empresaId)),
    obtenerItemsCosteoParaAnexo(n.codigo),
    obtenerTextoBasesParaAnexo(n.codigo),
    obtenerDatosAuditorParaAnexo(n.codigo),
    obtenerExperienciaOcParaAnexo(n.empresaId),
    textoBasesCompleto(n.codigo),
  ]);
  const { zip, xml } = await abrirDocx(descargado);
  const texto = textoPlanoDeXml(xml);
  // Las casillas para marcar se identifican por el id del párrafo: se fija acá para que analizar y generar vean el mismo.
  const bufferOriginal = await guardarDocx(zip, normalizarParaIds(xml).xml);

  // El mismo candado de la pantalla: sin certificado de admisibilidad no salen económico ni técnico.
  // «sin_clasificar» también se frena: puede ser cualquiera de los dos.
  if (clasificarAnexo(nombreOriginal, texto) !== 'administrativo' && ['ANEXOS', 'ANEXO_LISTO', 'VISADO'].includes(normalizarEstado(n.estadoPipeline))) {
    const candado = await candadoDelNegocio(n.id, n.codigo);
    if (candado && !candado.puedeGenerarAnexos) {
      throw new AvisoMcp('Bloqueado por el candado de anexos: hay pendientes en Pre-postulación que resolver antes de crear este anexo.');
    }
  }

  const analisis = await analizarAnexoParaUI(bufferOriginal, empresa, costeo, basesMotor, auditor, false, experiencia);
  if (analisis.avisoNoAplica) throw new AvisoMcp(`Este anexo no nos corresponde: ${analisis.avisoNoAplica.motivo}`);
  return {
    bufferOriginal, nombreOriginal, empresa, costeo, basesMotor, auditor, experiencia, texto, analisis,
    pendientes: recolectarPendientes(analisis), fuentes: construirFuentes(empresa, costeo, auditor, bases),
  };
}

export async function verAnexo(n: NegocioAnexo, documentoId: string) {
  const a = await prepararAnexo(n, documentoId);
  const { firma } = a.analisis;
  return {
    anexo: a.nombreOriginal,
    casillas_en_blanco: a.pendientes,
    firma: {
      lugares: firma.lugares.map(l => ({ lugar: l.contexto.slice(0, 140), con_firmar_se_estampa: l.porDefecto })),
      la_empresa_tiene_firma: firma.disponible, la_empresa_tiene_timbre: firma.timbreDisponible,
    },
    fuentes: { ficha: a.fuentes.ficha, costeo: a.fuentes.costeo, auditor: a.fuentes.auditor },
    texto_del_anexo: a.texto.slice(0, 60_000),
  };
}

/** Texto de los documentos de la empresa que Claude citó, para comprobar las citas. */
async function documentosCitados(n: NegocioAnexo, respuestas: Propuesta[]): Promise<Record<string, string>> {
  const pedidos = new Set(respuestas.filter(r => r.fuente === 'documento').map(r => String(r.documento_id)));
  if (!pedidos.size) return {};
  const docs = (await documentosDeEmpresa(n.clienteId, n.empresaId)).filter(d => pedidos.has(String(d.id)));
  return Object.fromEntries(await Promise.all(docs.map(async d => [String(d.id), (await textoDeDocumento(d)) ?? ''] as const)));
}

export async function guardarBorrador(n: NegocioAnexo, documentoId: string, respuestas: Propuesta[], firmar: boolean, usuarioId: number) {
  const a = await prepararAnexo(n, documentoId);
  const { aceptadas, rechazadas } = filtrarPropuestas(respuestas, a.pendientes, { ...a.fuentes, documentos: await documentosCitados(n, respuestas) });
  const { lugares } = a.analisis.firma;
  const resultado = await generarAnexoFinal(
    a.bufferOriginal, a.empresa,
    { ...Object.fromEntries(aceptadas.map(x => [x.id, x.valor])), ...(firmar ? respuestasDeFirma(lugares) : {}) },
    a.costeo, a.basesMotor, a.auditor, a.experiencia,
  );
  if (!resultado.integridad.parrafosIguales) throw new AvisoMcp('El documento generado no calza con el original. No se guardó.');
  const xml = verificarXmlBienFormado((await abrirDocx(resultado.buffer)).xml);
  if (!xml.valido) throw new AvisoMcp(`El documento quedó mal formado (${xml.error}). No se guardó.`);
  const total = await verificarTotalContraCosteo(n.codigo, resultado.totalesEscritos);
  if (total && !total.calza) throw new AvisoMcp(total.mensaje);

  // Nombre con fecha y hora: un borrador nuevo nunca pisa uno anterior ni un anexo corregido a mano.
  const sello = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const nombre = `BORRADOR_CLAUDE_${sello}_${a.nombreOriginal.replace(/\.docx?$/i, '')}.docx`;
  const url = await subirDocumentoR2(n.codigo, nombre, resultado.buffer, CONTENT_TYPE_DOCX);
  await pool.query(
    `INSERT INTO documentos_cache
       (licitacion_codigo, documento_nombre, documento_url_local, size_bytes, content_type, categoria, subcategoria, usuario_id)
     VALUES (?, ?, ?, ?, ?, 'DOCUMENTOS_PROPIOS', ?, ?)`,
    [n.codigo, nombre, url, resultado.buffer.length, CONTENT_TYPE_DOCX, CAJA_BORRADORES, usuarioId],
  );

  const estampados = firmar ? lugares.filter(l => l.porDefecto !== 'ninguna').length : 0;
  const avisos = [...resultado.avisos];
  if (!firmar && resultado.firmaRequerida) avisos.push('El borrador va sin firma.');
  if (firmar && !lugares.length) avisos.push('No se detectó dónde firmar en este anexo: revisa si pide firma.');
  if (firmar && estampados < lugares.length) avisos.push('Quedaron lugares de firma sin estampar porque la empresa no tiene la imagen cargada.');
  if (firmar && !a.empresa.timbre_url && a.analisis.firma.timbreDetectado) avisos.push('El anexo pide timbre y la empresa no lo tiene cargado.');

  const escritas = aceptadas.map(x => ({ casilla: x.etiqueta, valor: x.opcion ?? x.valor, fuente: x.fuente, cita: x.cita }));
  return {
    borrador: { nombre, url },
    firma: firmar ? `Se pidió firmado: ${estampados} de ${lugares.length} lugar(es) estampados.` : 'Sin firma.',
    casillas_llenas: resultado.completados,
    escritas_por_ti: escritas,
    decididas_por_ti_para_revisar: escritas.filter(x => x.fuente === 'decision'),
    rechazadas,
    casillas_en_blanco: a.pendientes.filter(p => !aceptadas.some(x => x.id === p.id)).map(p => p.etiqueta.slice(0, 140)),
    avisos,
  };
}
