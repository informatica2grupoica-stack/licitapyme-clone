// app/api/licitacion/[codigo]/chat/route.ts
// Chatbot de una licitación.
//   GET  ?sesionId=...  → historial persistido de esa sesión.
//   POST { sesionId, pregunta, documento? }
//        - sin `documento` → responde sobre el CORPUS completo (sesion_id = "corpus").
//        - con `documento`  → responde SOLO sobre ese documento (chat rápido por fila,
//          sesion_id = "doc:<nombre>"). Mucho menos texto → respuesta más rápida.
// Nunca re-descarga ni re-OCR-ea: reusa documentos_cache.texto_extraido.

import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser, puedeVerLicitacion } from '@/app/lib/api-auth';
import {
  construirContextoChat,
  construirContextoDocumento,
  obtenerHistorial,
  guardarTurno,
  responderChat,
  sesionDeEmpresa,
} from '@/app/lib/chat-licitacion';
import { registrarActividadDiaria } from '@/app/lib/actividad';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Params = { params: Promise<{ codigo: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const u = await getAuthedUser(request);
  if (!u?.clienteId) {
    return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  }
  const { codigo } = await params;
  const codigoDecoded = decodeURIComponent(codigo);
  if (!(await puedeVerLicitacion(request, codigoDecoded)))
    return NextResponse.json({ error: 'Sin acceso a esta licitación' }, { status: 403 });
  const sesionBruta = (request.nextUrl.searchParams.get('sesionId') || '').slice(0, 64);
  if (!sesionBruta) return NextResponse.json({ mensajes: [] });
  const sesionId = sesionDeEmpresa(u.clienteId, sesionBruta);

  const mensajes = await obtenerHistorial(codigoDecoded, sesionId, u.id);
  return NextResponse.json({ mensajes });
}

export async function POST(request: NextRequest, { params }: Params) {
  const usuario = await getAuthedUser(request);
  if (!usuario?.clienteId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const clienteId = usuario.clienteId;

  const { codigo } = await params;
  const codigoDecoded = decodeURIComponent(codigo);
  if (!(await puedeVerLicitacion(request, codigoDecoded)))
    return NextResponse.json({ error: 'Sin acceso a esta licitación' }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const pregunta = String(body.pregunta || '').trim();
  const sesionBruta = String(body.sesionId || '').slice(0, 64);
  const sesionId = sesionDeEmpresa(clienteId, sesionBruta);
  const documento = body.documento ? String(body.documento) : null;

  if (!pregunta) return NextResponse.json({ error: 'La pregunta está vacía.' }, { status: 400 });
  if (!sesionBruta) return NextResponse.json({ error: 'Falta el identificador de sesión.' }, { status: 400 });

  // Contexto: corpus completo o un solo documento.
  const { texto: contexto, encontrado, actualizadoEn } = documento
    ? await construirContextoDocumento(codigoDecoded, documento, clienteId)
    : await construirContextoChat(codigoDecoded, clienteId);

  if (!encontrado) {
    const respuesta = documento
      ? 'Este documento todavía no fue procesado por la IA (aún no tiene texto extraído). Corre el análisis de viabilidad de la licitación y vuelve a intentarlo.'
      : 'Todavía no hay documentos procesados para esta licitación. Descarga las bases y corre el análisis de viabilidad para poder consultarlas.';
    return NextResponse.json({ respuesta, sinContexto: true });
  }

  try {
    // Al modelo solo le pasamos el historial POSTERIOR al último (re)procesamiento de los
    // documentos: si un documento se re-OCR-eó después de turnos previos, esos turnos pueden
    // contener respuestas ya obsoletas ("no puedo leer la página X") que el modelo repetiría por
    // anclaje conversacional en vez de releer el contexto fresco. El historial que ve el USUARIO
    // en la UI (endpoint GET) no se filtra: sigue completo.
    const historial = await obtenerHistorial(codigoDecoded, sesionId, usuario.id, actualizadoEn);
    const { respuesta, modelo } = await responderChat({ contexto, historial, pregunta });
    await guardarTurno(codigoDecoded, sesionId, pregunta, respuesta, modelo, usuario.id ?? null);
    // Bitácora: UNA vez al día por usuario/licitación/ámbito (evita una línea por pregunta).
    registrarActividadDiaria({
      usuarioId: usuario.id, accion: 'chat_ia',
      entidadTipo: 'licitacion', entidadId: codigoDecoded,
      descripcion: documento
        ? `Consultó a la IA sobre el documento "${documento}" de ${codigoDecoded}`
        : `Consultó a la IA sobre la licitación ${codigoDecoded}`,
      metadata: { licitacion_codigo: codigoDecoded },
    }, documento ? `doc:${documento}` : 'corpus');
    return NextResponse.json({ respuesta, modelo });
  } catch (e) {
    console.error('[chat] error respondiendo:', e instanceof Error ? e.message : e);
    return NextResponse.json(
      { error: 'No se pudo generar la respuesta en este momento. Intenta de nuevo en unos segundos.' },
      { status: 502 },
    );
  }
}
