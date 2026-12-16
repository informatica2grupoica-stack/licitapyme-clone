// POST { nota? } → una persona declara que comparó el costeo GUARDADO con las bases. Queda con su nombre y la
// huella de productos/cantidades/unidades/documentos: si algo cambia, hay que confirmar de nuevo.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { permisosCrudosDeUsuario, puedeVerNegocioAsignado } from '@/app/lib/api-auth';
import { registrarEvento } from '@/app/lib/historial';
import { controlDelNegocio, EVENTO_CONFIRMACION } from '@/app/lib/costeo-control';
import { cargarNegocio, nombreDe } from '../../route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = Number(request.headers.get('x-user-id')) || null;
  const rol = request.headers.get('x-user-rol');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (rol !== 'admin' && !(await permisosCrudosDeUsuario(userId)).costeo_editor)
    return NextResponse.json({ error: 'No tienes permiso para confirmar el costeo.' }, { status: 403 });
  const { id } = await params;

  try {
    const negocio = await cargarNegocio(id);
    if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    if (!(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

    const [rows] = await pool.query(`SELECT datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [negocio.id]) as any;
    const crudo = (rows as any[])[0]?.datos_json;
    if (!crudo) return NextResponse.json({ error: 'Guarda el costeo antes de confirmarlo.' }, { status: 409 });
    const estado = typeof crudo === 'string' ? JSON.parse(crudo) : crudo;

    const control = await controlDelNegocio(negocio, estado);
    const nota = String((await request.json().catch(() => ({})))?.nota ?? '').trim().slice(0, 500);
    if (control.estado === 'diferencias' && nota.length < 10)
      return NextResponse.json({ error: 'Hay diferencias con los documentos: escribe por qué el costeo está bien.' }, { status: 400 });

    const nombre = await nombreDe(userId);
    const guardada = await registrarEvento({
      tipo: EVENTO_CONFIRMACION, licitacionCodigo: negocio.licitacion_codigo, actorId: userId, actorNombre: nombre,
      mensaje: `${nombre || 'Alguien'} confirmó que comparó el costeo con las bases${nota ? `: ${nota}` : ''}`,
      metadata: { negocioId: negocio.id, huella: control.huella, nota: nota || null, estadoAlConfirmar: control.estado },
    });
    if (!guardada) return NextResponse.json({ error: 'No se pudo registrar la confirmación.' }, { status: 500 });
    return NextResponse.json({ success: true, confirmacion: { huella: control.huella, por: nombre, en: null, nota: nota || null } });
  } catch (error) {
    console.error('[costeo-editor/confirmar]', String(error));
    return NextResponse.json({ error: 'No se pudo confirmar el costeo' }, { status: 500 });
  }
}
