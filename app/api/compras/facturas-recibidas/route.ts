// GET /api/compras/facturas-recibidas — facturas recibidas del mes (de Obuma) con su OC. Solo lectura.
// ?actualizar=1 salta el caché de 3 minutos (gasta llamadas del cupo diario de Obuma).
import { NextRequest, NextResponse } from 'next/server';
import { facturasDelMes } from '@/app/lib/facturas-recibidas-mes';
import { autorizarFacturas } from '@/app/lib/facturas-recibidas-acceso';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const quien = await autorizarFacturas(request);
  if (quien instanceof NextResponse) return quien;
  try {
    const r = await facturasDelMes(quien.clienteId, undefined, request.nextUrl.searchParams.get('actualizar') === '1');
    return NextResponse.json({ success: true, ...r });
  } catch (error) {
    console.error('[api/compras/facturas-recibidas]', String(error instanceof Error ? error.message : error).slice(0, 300));
    return NextResponse.json({ error: 'No se pudieron leer las facturas de Obuma. Intenta de nuevo en un momento.' }, { status: 502 });
  }
}
