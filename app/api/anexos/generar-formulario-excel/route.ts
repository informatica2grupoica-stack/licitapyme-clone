// app/api/anexos/generar-formulario-excel/route.ts
// POST /api/anexos/generar-formulario-excel { codigo, documentoId, firmar? }
// «Generar anexo» de Pre-postulación para un formulario de oferta en Excel (Anexos A–D de 1434-38-LE26), sin Claude:
// el MISMO motor que usa el borrador de Claude (anexos-excel-formulario.ts) pone razón social, RUT, contacto,
// precios netos del costeo, totales y, si se pide, firma y timbre. Lo que el motor no puede saber (marca, modelo,
// decisiones) queda en blanco y se devuelve en «casillasEnBlanco» para completarlo a mano. Nunca inventa.
// La empresa sale del negocio (no del navegador) y el archivo cae en «Anexos Económicos» como el resto.
import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import pool from '@/app/lib/db';
import { getAuthedUser, puedeVerLicitacion, tienePermiso } from '@/app/lib/api-auth';
import { subirDocumentoR2 } from '@/app/lib/r2';
import { cargarDocumentoXlsx, cargarEmpresaEnriquecida, obtenerItemsCosteoParaAnexo, obtenerDatosAuditorParaAnexo } from '@/app/lib/anexos-datos';
import { matchearPreciosExcel, detectarCamposSueltos, matchearCamposSueltos, escribirCamposSueltos } from '@/app/lib/anexos-excel-precios';
import { analizarFormularioExcel, problemaDePrecios, rellenarFormularioExcel } from '@/app/lib/anexos-excel-formulario';
import { imagenConTamano } from '@/app/lib/anexos-claude';
import { verificarTotalEconomico } from '@/app/lib/auditor-verificacion-total';
import { candadoDelNegocio } from '@/app/lib/auditor-prepostulacion';
import { normalizarEstado } from '@/app/lib/pipeline';
import { registrarActividad } from '@/app/lib/actividad';
import { yaCongelado } from '@/app/lib/congelamiento';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const CONTENT_TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CAJA_ECONOMICO = 'Anexos Económicos';

export async function POST(request: NextRequest) {
  const usuario = await getAuthedUser(request);
  if (!usuario) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const codigo = body?.codigo;
  const documentoId = body?.documentoId != null ? String(body.documentoId) : '';
  const firmar = body?.firmar !== false;
  if (!codigo || !documentoId) return NextResponse.json({ error: 'Faltan parámetros: codigo, documentoId' }, { status: 400 });
  if (!(await puedeVerLicitacion(request, codigo))) return NextResponse.json({ error: 'Sin acceso a esta licitación' }, { status: 403 });
  if (!(await tienePermiso(request, 'anexos'))) {
    return NextResponse.json({ error: 'Generar anexos requiere ser administrador o tener el permiso "Anexos".' }, { status: 403 });
  }

  let negocio: { id: number; empresa_id: number | null; estado_pipeline: string | null } | undefined;
  try {
    const [rows] = await pool.query(
      `SELECT id, empresa_id, estado_pipeline FROM negocios WHERE licitacion_codigo = ? AND activo = TRUE ORDER BY id DESC LIMIT 1`,
      [codigo],
    ) as any;
    negocio = (rows as any[])[0];
    if (negocio && (await yaCongelado(negocio.id, usuario.rol))) {
      return NextResponse.json({ error: 'Este negocio ya se postuló y su Auditor Técnico quedó congelado — ya no se pueden generar más anexos.' }, { status: 409 });
    }
  } catch {
    return NextResponse.json({ error: 'No se pudo verificar el estado del negocio, inténtalo de nuevo.' }, { status: 503 });
  }
  if (!negocio?.empresa_id) return NextResponse.json({ error: 'Elige primero la empresa con la que se postula (en Documentos).' }, { status: 400 });

  try {
    // Mismo candado que la pantalla y que el flujo Claude: sin certificado de admisibilidad no sale el económico.
    if (['ANEXOS', 'ANEXO_LISTO', 'VISADO'].includes(normalizarEstado(negocio.estado_pipeline))) {
      const candado = await candadoDelNegocio(negocio.id, codigo);
      if (candado && !candado.puedeGenerarAnexos) {
        return NextResponse.json({ error: 'Bloqueado por el candado de anexos: hay pendientes en Pre-postulación que resolver antes de generar este anexo.' }, { status: 409 });
      }
    }

    const [{ bufferOriginal, nombreOriginal }, empresa, costeo, datosAuditor] = await Promise.all([
      cargarDocumentoXlsx(codigo, documentoId),
      cargarEmpresaEnriquecida(codigo, String(negocio.empresa_id)),
      obtenerItemsCosteoParaAnexo(codigo),
      obtenerDatosAuditorParaAnexo(codigo),
    ]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bufferOriginal as unknown as ExcelJS.Buffer);
    const form = analizarFormularioExcel(wb, empresa as unknown as Record<string, unknown>);
    if (!form) return NextResponse.json({ error: 'No se reconoció una tabla de precios en este Excel: hay que llenarlo a mano.' }, { status: 400 });

    const matches = await matchearPreciosExcel(form.tabla, costeo);
    const problema = problemaDePrecios(form, matches, costeo);
    if (problema) return NextResponse.json({ error: `No se generó: la oferta económica va completa y cuadrada con el costeo. ${problema}.` }, { status: 409 });

    const pideTimbre = /timbre/i.test(form.firma?.texto ?? '');
    const conFirma = firmar && !!form.firma;
    const firma = conFirma ? await imagenConTamano(empresa.firma_url) : null;
    const timbre = conFirma && pideTimbre ? await imagenConTamano(empresa.timbre_url) : null;
    const { completados, totalNeto } = rellenarFormularioExcel(wb, form, matches, [], firma, timbre);

    // «Plazo de entrega» y similares: lo que ya aprobó el Auditor Técnico, sin inventar.
    const sueltos = matchearCamposSueltos(detectarCamposSueltos(form.ws, form.tabla.filaFinTabla), datosAuditor);
    if (sueltos.length) escribirCamposSueltos(form.ws, sueltos);

    const [costeoRows] = await pool.query(
      `SELECT c.total_precio_neto FROM checklist_comercial_costeo c
         JOIN negocios n ON n.id = c.negocio_id
        WHERE n.licitacion_codigo = ? AND n.activo = TRUE AND c.vigente = 1 LIMIT 1`,
      [codigo],
    ) as any;
    const totalCosteoNeto = (costeoRows as any[])[0]?.total_precio_neto ?? null;
    // Una licitación con varios listados (A, B, C…) reparte el costeo entre varios anexos: cada Excel cubre SOLO sus
    // ítems. Si este anexo cubre todo el costeo se compara con el total aprobado; si cubre una parte, con la suma de
    // los ítems del costeo que le tocaron (4.479.228 de la línea 1 no tiene por qué igualar los 7.298.749 del total).
    const usados = new Set(matches.map(m => m.itemDescripcion));
    const cubreTodo = costeo.every(i => usados.has(i.descripcion));
    const totalReferencia = cubreTodo
      ? (totalCosteoNeto != null ? Number(totalCosteoNeto) : null)
      : costeo.filter(i => usados.has(i.descripcion)).reduce((s, i) => s + i.precioUnitario * (i.cantidad ?? 1), 0);
    const verificacion = verificarTotalEconomico({ totalEnAnexo: totalNeto, totalCosteoNeto: totalReferencia, lineas: form.tabla.filas.length });
    if (!verificacion.calza) return NextResponse.json({ error: verificacion.mensaje, totalNoCalza: true }, { status: 409 });

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const nombreFinal = `ANEXO_${nombreOriginal.replace(/\.xls[xm]$/i, '')}.xlsx`;
    const url = await subirDocumentoR2(codigo, nombreFinal, buffer, CONTENT_TYPE_XLSX);
    await pool.query(
      `INSERT INTO documentos_cache
         (licitacion_codigo, documento_nombre, documento_url_local, size_bytes, content_type, categoria, subcategoria, usuario_id)
       VALUES (?, ?, ?, ?, ?, 'DOCUMENTOS_PROPIOS', ?, ?)
       ON DUPLICATE KEY UPDATE documento_url_local = VALUES(documento_url_local), size_bytes = VALUES(size_bytes), updated_at = CURRENT_TIMESTAMP`,
      [codigo, nombreFinal, url, buffer.length, CONTENT_TYPE_XLSX, CAJA_ECONOMICO, usuario.id],
    );

    const avisos: string[] = [];
    if (!cubreTodo) avisos.push(`Este anexo cubre ${usados.size} de ${costeo.length} ítems del costeo: los demás van en los otros listados.`);
    if (!firmar) avisos.push('Va sin firma.');
    else if (!form.firma) avisos.push('No se encontró dónde firmar: hay que firmarlo a mano.');
    else if (!firma) avisos.push('No se pudo firmar: la empresa no tiene la imagen de la firma cargada.');
    if (firmar && pideTimbre && !timbre) avisos.push('El anexo pide timbre y la empresa no tiene la imagen del timbre.');
    const casillasEnBlanco = form.pendientes
      .filter(p => !form.ws.getCell(p.id.replace('celda:', '')).value).map(p => p.etiqueta.slice(0, 140));

    registrarActividad({
      usuarioId: usuario.id, accion: 'anexo_relleno', entidadTipo: 'licitacion', entidadId: codigo,
      descripcion: `Generó el formulario Excel "${nombreOriginal}" (${completados} casillas${firma ? ', firmado' : ''})`,
      metadata: { licitacion_codigo: codigo, documento: nombreOriginal, completados, totalNeto, firmado: !!firma, enBlanco: casillasEnBlanco.length },
    });

    return NextResponse.json({ success: true, archivo: { nombre: nombreFinal, url }, completados, totalNeto, avisos, casillasEnBlanco });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || String(error) }, { status: 400 });
  }
}
