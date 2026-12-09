// app/api/aprobaciones/historial/route.ts
// HISTORIAL de aprobaciones de Compras (compra completa y margen) ya resueltas, para la app móvil: «¿qué se aprobó o rechazó estos días, quién y cuándo?».
// Solo lectura. Mismo acceso que la bandeja (/api/aprobaciones): el asesor / jefe de ventas / admin.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { ahoraChileSQL } from '@/app/lib/tz';
import { clienteDeHeader } from '@/app/lib/tenant';
import { esAsesor } from '@/app/api/negocios/[id]/comercial/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const idH = request.headers.get('x-user-id');
  const rol = request.headers.get('x-user-rol');
  const userId = idH ? parseInt(idH) : null;
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (!(await esAsesor(userId, rol)))
    return NextResponse.json({ error: 'Solo el asesor puede ver el historial de aprobaciones.' }, { status: 403 });

  const dias = Math.min(60, Math.max(1, parseInt(request.nextUrl.searchParams.get('dias') || '14') || 14));
  const desde = ahoraChileSQL(new Date(Date.now() - dias * 86_400_000));
  try {
    const [rows] = await pool.query(
      `SELECT a.negocio_id, a.tipo, a.estado, a.detalle_json, a.resuelto_por_nombre, a.comentario_resolucion,
              DATE_FORMAT(a.resuelto_at, '%Y-%m-%d %H:%i:%s') AS resuelto_at, n.licitacion_codigo, n.licitacion_nombre
         FROM compras_aprobacion a JOIN negocios n ON n.id = a.negocio_id
        WHERE a.estado <> 'PENDIENTE' AND a.resuelto_at IS NOT NULL AND a.resuelto_at >= ? AND n.activo = TRUE AND COALESCE(n.cliente_id, 1) = ?
        ORDER BY a.resuelto_at DESC LIMIT 100`,
      [desde, clienteDeHeader(request) ?? 1]) as any;
    const items = (rows as any[]).map(r => {
      let d: any = null;
      try { d = r.detalle_json ? JSON.parse(r.detalle_json) : null; } catch { /* snapshot ilegible: se muestra sin cifras */ }
      return {
        id: `${r.negocio_id}:${r.tipo}`, tipo: r.tipo, negocioId: r.negocio_id, estado: r.estado,
        licitacionCodigo: r.licitacion_codigo, licitacionNombre: r.licitacion_nombre,
        porNombre: r.resuelto_por_nombre ?? null, at: r.resuelto_at, comentario: r.comentario_resolucion ?? null,
        costoTotal: d?.costoTotal != null ? Number(d.costoTotal) : null, margenPct: d?.margenPct != null ? Number(d.margenPct) : null,
      };
    });
    return NextResponse.json({ success: true, dias, items });
  } catch (error) {
    console.error('[aprobaciones/historial][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo cargar el historial.') }, { status: 500 });
  }
}
