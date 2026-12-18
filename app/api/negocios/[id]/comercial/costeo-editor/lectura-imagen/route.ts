// POST → un modelo mira las páginas escaneadas de las bases y se guarda lo que leyó, para que el control del costeo
// lo compare. No cambia el costeo.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { permisosCrudosDeUsuario, puedeVerNegocioAsignado } from '@/app/lib/api-auth';
import { registrarEvento } from '@/app/lib/historial';
import { EVENTO_LECTURA_IMAGEN } from '@/app/lib/costeo-control';
import { leerCosteoPorImagen } from '@/app/lib/costeo-lectura-imagen';
import { conUsuarioIA } from '@/app/lib/ia-uso';
import { cargarNegocio, nombreDe } from '../../route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = Number(request.headers.get('x-user-id')) || null;
  const rol = request.headers.get('x-user-rol');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (rol !== 'admin' && !(await permisosCrudosDeUsuario(userId)).costeo_editor)
    return NextResponse.json({ error: 'No tienes permiso para revisar el costeo.' }, { status: 403 });
  const { id } = await params;

  try {
    const negocio = await cargarNegocio(id);
    if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    if (!(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

    const [rows] = await pool.query(`SELECT datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [negocio.id]) as any;
    const crudo = (rows as any[])[0]?.datos_json;
    if (!crudo) return NextResponse.json({ error: 'Guarda el costeo antes de revisarlo.' }, { status: 409 });
    const estado = typeof crudo === 'string' ? JSON.parse(crudo) : crudo;

    const nombre = await nombreDe(userId);
    const lectura = await conUsuarioIA({ usuarioId: userId, usuarioNombre: nombre, licitacion: negocio.licitacion_codigo },
      () => leerCosteoPorImagen(negocio, estado));
    if (!lectura.paginas)
      return NextResponse.json({ error: lectura.sinLeer ? 'El lector de imagen no respondió. Intenta de nuevo.' : 'No hay páginas escaneadas con la tabla de productos: no hace falta esta revisión.' }, { status: 422 });

    const guardada = await registrarEvento({
      tipo: EVENTO_LECTURA_IMAGEN, licitacionCodigo: negocio.licitacion_codigo, actorId: userId, actorNombre: nombre,
      mensaje: `${nombre || 'Alguien'} revisó el costeo contra la imagen del PDF (${lectura.paginas} página(s))`,
      metadata: { negocioId: negocio.id, items: lectura.items },
    });
    if (!guardada) return NextResponse.json({ error: 'No se pudo guardar la lectura.' }, { status: 500 });
    return NextResponse.json({ success: true, ...lectura });
  } catch (error) {
    console.error('[costeo-editor/lectura-imagen]', String(error));
    return NextResponse.json({ error: 'No se pudo revisar la imagen del PDF' }, { status: 500 });
  }
}
