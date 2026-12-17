// Latido del costeo abierto: devuelve quiénes están en él y la marca del último guardado.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { puedeVerNegocioAsignado, permisosCrudosDeUsuario } from '@/app/lib/api-auth';
import { latirEnCosteo } from '@/app/lib/costeo-presencia';
import { cargarNegocio, nombreDe } from '../../route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = parseInt(request.headers.get('x-user-id') || '');
  const rol = request.headers.get('x-user-rol');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const negocio = await cargarNegocio((await params).id);
  if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });

  // Mismo acceso que el GET del costeo: quien lo trabaja (con el negocio visible) o quien lo mira desde Compras.
  const p = rol === 'admin' ? null : await permisosCrudosDeUsuario(userId);
  const trabaja = rol === 'admin' || !!p?.costeo_editor;
  const mira = !!(p?.compras_ver || p?.compras_todo || p?.compras || p?.compras_auditor || p?.costeo_ver);
  if (trabaja ? !(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)) : !mira)
    return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const nombre = request.headers.get('x-user-nombre') || (await nombreDe(userId)) || 'Usuario';
  const personas = latirEnCosteo(negocio.id, { id: userId, nombre, sinGuardar: !!body.sinGuardar });
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(actualizado_at, '%Y-%m-%d %H:%i:%s') AS at, actualizado_por_nombre AS por
       FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [negocio.id]) as any;
  return NextResponse.json({ yo: userId, personas, actualizadoAt: rows[0]?.at ?? null, por: rows[0]?.por ?? null });
}
