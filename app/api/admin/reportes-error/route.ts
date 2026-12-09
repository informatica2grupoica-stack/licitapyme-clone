// app/api/admin/reportes-error/route.ts
// GET — bandeja de reportes de error de todos los perfiles (/admin/errores). Solo admin.
// proxy.ts ya bloquea /api/admin a no-admins; se reverifica contra el JWT (defensa en profundidad).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { tienePermiso } from '@/app/lib/api-auth';

export async function GET(req: NextRequest) {
  if (!(await tienePermiso(req, 'soporte_tecnico'))) return NextResponse.json({ error: 'Sin permisos de administrador' }, { status: 403 });
  try {
    // ?resumen=1 → solo el contador para el badge del sidebar.
    if (req.nextUrl.searchParams.get('resumen')) {
      const [[r]] = await pool.query(`SELECT COUNT(*) n FROM reportes_error WHERE estado IN ('abierto', 'en_revision')`) as any;
      return NextResponse.json({ success: true, pendientes: Number(r.n) });
    }
    const [rows] = await pool.query(
      `SELECT e.id, e.usuario_id, e.usuario_nombre, e.usuario_email, e.url, e.titulo, e.que_paso, e.que_esperaba, e.pasos,
              e.gravedad, e.imagen_url, e.contexto, e.estado, e.solucion, e.solucion_visible, e.resuelto_por_nombre, e.resuelto_at,
              e.created_at, e.updated_at, e.cliente_id, c.nombre AS empresa
       FROM reportes_error e LEFT JOIN clientes c ON c.id = e.cliente_id
       ORDER BY FIELD(e.estado, 'abierto', 'en_revision', 'resuelto', 'descartado'), e.created_at DESC
       LIMIT 500`,
    );
    const ids = (rows as { id: number }[]).map(r => r.id);
    const [adj] = ids.length
      ? await pool.query(`SELECT id, reporte_id, nombre, url, mime, tamano FROM reportes_error_adjuntos WHERE reporte_id IN (?) ORDER BY id`, [ids]) as any[]
      : [[]];
    const reportes = (rows as any[]).map(r => ({ ...r, adjuntos: (adj as any[]).filter(a => a.reporte_id === r.id) }));
    return NextResponse.json({ success: true, reportes });
  } catch (e) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo completar la operación.') }, { status: 500 });
  }
}
