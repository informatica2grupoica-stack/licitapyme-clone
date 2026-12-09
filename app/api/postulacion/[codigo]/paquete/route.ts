// app/api/postulacion/[codigo]/paquete/route.ts
// Paquete de postulación a Mercado Público (nombre, precios netos por línea y archivos con su dirección) para la extensión de Chrome
// de LICITANK y para la pestaña Postulación. SOLO LECTURA: no postula, no firma la declaración jurada, no envía.
// Se pide por CÓDIGO de licitación porque es lo que la extensión ve en Mercado Público. Mismo acceso que la pestaña Postulación
// (administrador) y el negocio tiene que ser del cliente de quien pide: el cliente sale de la sesión, nunca de la petición.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import type { RowDataPacket } from 'mysql2';
import { contextoAuditor } from '@/app/lib/auditor-acceso';
import { clienteDeHeader } from '@/app/lib/tenant';
import { paqueteDeNegocio, PaqueteNoDisponible } from '@/app/lib/postulacion-paquete';
import { mensajeSeguro } from '@/app/lib/errores-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ codigo: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  if (request.headers.get('x-user-rol') !== 'admin') {
    return NextResponse.json({ error: 'La Postulación es solo para administradores.' }, { status: 403 });
  }
  const clienteId = clienteDeHeader(request);
  if (!clienteId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const codigo = decodeURIComponent((await params).codigo).trim();
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT n.id, n.licitacion_codigo, n.licitacion_nombre, n.estado_pipeline, e.razon_social
         FROM negocios n LEFT JOIN empresas e ON e.id = n.empresa_id
        WHERE n.licitacion_codigo = ? AND n.cliente_id = ? AND n.activo = TRUE LIMIT 1`, [codigo, clienteId]);
    const n = rows[0];
    if (!n) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    // Misma comprobación de acceso que el resto de la Postulación (Auditor o administrador, negocio de su empresa y asignación).
    const c = await contextoAuditor(request, Promise.resolve({ id: String(n.id) }));
    if (c instanceof NextResponse) return c;
    const paquete = await paqueteDeNegocio({
      id: n.id, licitacion_codigo: n.licitacion_codigo, licitacion_nombre: n.licitacion_nombre,
      estado_pipeline: n.estado_pipeline, razon_social: n.razon_social,
    }, { conUrl: true });
    return NextResponse.json({ success: true, paquete }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof PaqueteNoDisponible) return NextResponse.json({ error: e.message }, { status: 409 });
    console.error('[postulacion/paquete][GET]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo armar el paquete.') }, { status: 500 });
  }
}
