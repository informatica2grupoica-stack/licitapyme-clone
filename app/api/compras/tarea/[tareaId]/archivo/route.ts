// app/api/compras/tarea/[tareaId]/archivo/route.ts
// POST (multipart: file) — sube la boleta de fiel cumplimiento o el contrato firmado DENTRO de su tarea: guarda el archivo, lee
// fecha/vencimiento/monto del PDF si trae texto y da la tarea por hecha. Solo para las tareas de TAREAS_CON_ARCHIVO.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';
import { errorDeArchivoSubido } from '@/app/lib/subidas';
import { tareaAdmiteArchivo, subirArchivoDeTarea } from '@/app/lib/compras-tarea-archivo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ tareaId: string }> };

async function __POST(request: NextRequest, { params }: Params) {
  const idH = request.headers.get('x-user-id');
  const userId = idH ? parseInt(idH) : null;
  const rol = request.headers.get('x-user-rol');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const tareaId = parseInt((await params).tareaId);
  if (!Number.isFinite(tareaId)) return NextResponse.json({ error: 'tareaId inválido' }, { status: 400 });
  try {
    const t = await tareaAdmiteArchivo(tareaId);
    if (!t) return NextResponse.json({ error: 'Esta tarea no recibe archivos.' }, { status: 400 });
    const asignacion = await obtenerAsignacion(t.negocioId);
    if (!asignacion || !(await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso a esta tarea.' }, { status: 403 });

    const form = await request.formData();
    const f = form.get('file') as File | null;
    if (!f || !f.size) return NextResponse.json({ error: 'Falta el archivo.' }, { status: 400 });
    const errArchivo = errorDeArchivoSubido(f);
    if (errArchivo) return NextResponse.json({ error: errArchivo }, { status: 400 });

    const [u] = await pool.query('SELECT nombre FROM usuarios WHERE id = ? LIMIT 1', [userId]) as any;
    const r = await subirArchivoDeTarea({
      tareaId, archivo: { nombre: f.name, tipo: f.type, buffer: Buffer.from(await f.arrayBuffer()) },
      actorId: userId, actorNombre: (u as any[])[0]?.nombre || null,
    });
    return NextResponse.json({ success: true, tareaMarcada: r.tareaMarcada, lectura: r.lectura, leido: r.leido });
  } catch (e: any) {
    console.error('[compras/tarea/archivo][POST]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo subir el archivo.') }, { status: 400 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
