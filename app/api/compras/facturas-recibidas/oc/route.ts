// GET /api/compras/facturas-recibidas/oc?folio=… — una OC ya emitida en Obuma (cabecera + ítems), solo lectura.
import { NextRequest, NextResponse } from 'next/server';
import { detalleOc } from '@/app/lib/facturas-recibidas-mes';
import { autorizarFacturas } from '@/app/lib/facturas-recibidas-acceso';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const quien = await autorizarFacturas(request);
  if (quien instanceof NextResponse) return quien;
  const folio = (request.nextUrl.searchParams.get('folio') || '').trim();
  if (!/^\d{1,12}$/.test(folio)) return NextResponse.json({ error: 'Falta el número de la OC.' }, { status: 400 });
  try {
    const oc = await detalleOc(quien.clienteId, folio);
    if (!oc) return NextResponse.json({ error: `No encontré la OC ${folio} en la copia de Obuma. Si se emitió hoy, aparece mañana.` }, { status: 404 });
    return NextResponse.json({ success: true, oc });
  } catch (error) {
    console.error('[api/compras/facturas-recibidas/oc]', String(error instanceof Error ? error.message : error).slice(0, 300));
    return NextResponse.json({ error: 'No se pudo leer la OC. Intenta de nuevo.' }, { status: 502 });
  }
}
