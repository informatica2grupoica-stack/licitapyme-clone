// app/api/negocios/[id]/avance/route.ts
// GET → en qué va el negocio (productos con costo, cotización y aprobación; documentos de la oferta), para la franja
// «Siguiente paso» y sus barras. Nunca montos: la ve cualquiera que tenga acceso al negocio.
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { negocioEsDeMiEmpresa } from '@/app/lib/tenant';
import pool from '@/app/lib/db';
import { getAuthedUser, puedeVerNegocioAsignado } from '@/app/lib/api-auth';
import { avanceDeNegocio } from '@/app/lib/negocio-avance';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const usuario = await getAuthedUser(request);
  if (!usuario) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { id } = await params;
  if (!(await negocioEsDeMiEmpresa(request, id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  const [neg] = await pool.query<RowDataPacket[]>('SELECT asignado_a, licitacion_codigo FROM negocios WHERE id = ?', [id]);
  if (!neg[0]) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  if (!(await puedeVerNegocioAsignado(usuario.id, usuario.rol, neg[0].asignado_a))) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

  return NextResponse.json({ avance: await avanceDeNegocio(Number(id), neg[0].licitacion_codigo, usuario) });
}
