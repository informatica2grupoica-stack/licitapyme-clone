// GET /api/compras/facturas-recibidas — facturas recibidas del mes (de Obuma) con su OC. Solo lectura.
// ?actualizar=1 salta el caché de 3 minutos (gasta llamadas del cupo diario de Obuma).
import { NextRequest, NextResponse } from 'next/server';
import { clienteDeHeader } from '@/app/lib/tenant';
import { permisosDeUsuario } from '@/app/lib/api-auth';
import { facturasDelMes } from '@/app/lib/facturas-recibidas-mes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CLIENTE_ICA = 1; // la cuenta de Obuma del servidor es de Grupo ICA

export async function GET(request: NextRequest) {
  const id = request.headers.get('x-user-id');
  const rol = request.headers.get('x-user-rol');
  const userId = id ? parseInt(id) : null;
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (rol !== 'admin') {
    const p = await permisosDeUsuario(userId, rol);
    if (!p.compras && !p.compras_todo && !p.compras_ver && !p.compras_administracion) return NextResponse.json({ error: 'Sin acceso a Compras.' }, { status: 403 });
  }
  const clienteId = clienteDeHeader(request);
  if (!clienteId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (clienteId !== CLIENTE_ICA) return NextResponse.json({ error: 'Esta empresa todavía no tiene Obuma conectado.' }, { status: 404 });

  try {
    const r = await facturasDelMes(clienteId, undefined, request.nextUrl.searchParams.get('actualizar') === '1');
    return NextResponse.json({ success: true, ...r });
  } catch (error) {
    console.error('[api/compras/facturas-recibidas]', String(error instanceof Error ? error.message : error).slice(0, 300));
    return NextResponse.json({ error: 'No se pudieron leer las facturas de Obuma. Intenta de nuevo en un momento.' }, { status: 502 });
  }
}
