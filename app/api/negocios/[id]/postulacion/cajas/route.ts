// app/api/negocios/[id]/postulacion/cajas/route.ts
// Caja de Mercado Público de cada archivo de la pestaña Postulación (solo administradores, como la pestaña).
// El cliente sale de la sesión; el negocio y el archivo tienen que ser de ese cliente.
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { clienteDeHeader, negocioEsDeMiEmpresa } from '@/app/lib/tenant';
import { CAJAS_MP, guardarCaja, leerCajas } from '@/app/lib/postulacion-cajas';
import { mensajeSeguro } from '@/app/lib/errores-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

async function acceso(request: NextRequest, { params }: Params) {
  if (request.headers.get('x-user-rol') !== 'admin') return NextResponse.json({ error: 'La Postulación es solo para administradores.' }, { status: 403 });
  const negocioId = Number((await params).id);
  if (!(await negocioEsDeMiEmpresa(request, negocioId))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  return { negocioId, clienteId: clienteDeHeader(request)! };
}

export async function GET(request: NextRequest, ctx: Params) {
  const a = await acceso(request, ctx);
  if (a instanceof NextResponse) return a;
  try {
    return NextResponse.json({ success: true, cajas: await leerCajas(a.negocioId) });
  } catch (e) {
    console.error('[postulacion/cajas][GET]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudieron leer las cajas.') }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, ctx: Params) {
  const a = await acceso(request, ctx);
  if (a instanceof NextResponse) return a;
  const body = await request.json().catch(() => ({}));
  const documentoId = Number(body.documentoId);
  if (!documentoId || !CAJAS_MP.includes(body.caja)) return NextResponse.json({ error: 'Petición inválida' }, { status: 400 });
  try {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT 1 FROM checklist_comercial_documentos WHERE id = ? AND negocio_id = ? LIMIT 1', [documentoId, a.negocioId]);
    if (!rows.length) return NextResponse.json({ error: 'Archivo no encontrado' }, { status: 404 });
    const ok = await guardarCaja(a.clienteId, a.negocioId, documentoId, body.caja, Number(request.headers.get('x-user-id')) || 0);
    if (!ok) return NextResponse.json({ error: 'Falta aplicar la migración 222 en la base de datos.' }, { status: 409 });
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error('[postulacion/cajas][PUT]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo guardar la caja.') }, { status: 500 });
  }
}
