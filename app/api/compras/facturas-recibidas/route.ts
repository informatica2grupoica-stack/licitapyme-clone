// /api/compras/facturas-recibidas — facturas recibidas (de nuestra copia de Obuma) con su OC.
// GET ?periodo=2026-12 (un mes) o ?periodo=2026 (el año): solo lectura, 0 llamadas a Obuma.
// POST {accion:'actualizar'} trae solo lo nuevo de Obuma (≈2 llamadas) · {accion:'verificar'} compara el total con Obuma (1 llamada).
import { NextRequest, NextResponse } from 'next/server';
import { actualizarFacturas, facturasDePeriodo, verificarFacturas } from '@/app/lib/facturas-recibidas-mes';
import { autorizarFacturas } from '@/app/lib/facturas-recibidas-acceso';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const quien = await autorizarFacturas(request);
  if (quien instanceof NextResponse) return quien;
  try {
    const r = await facturasDePeriodo(quien.clienteId, request.nextUrl.searchParams.get('periodo') || undefined);
    return NextResponse.json({ success: true, ...r });
  } catch (error) {
    console.error('[api/compras/facturas-recibidas]', String(error instanceof Error ? error.message : error).slice(0, 300));
    return NextResponse.json({ error: 'No se pudieron leer las facturas. Intenta de nuevo en un momento.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const quien = await autorizarFacturas(request);
  if (quien instanceof NextResponse) return quien;
  const { accion } = await request.json().catch(() => ({})) as { accion?: string };
  try {
    if (accion === 'actualizar') return NextResponse.json({ success: true, ...(await actualizarFacturas(quien.clienteId)) });
    if (accion === 'verificar') return NextResponse.json({ success: true, ...(await verificarFacturas(quien.clienteId)) });
    return NextResponse.json({ error: 'Acción no válida.' }, { status: 400 });
  } catch (error) {
    console.error('[api/compras/facturas-recibidas POST]', String(error instanceof Error ? error.message : error).slice(0, 300));
    return NextResponse.json({ error: 'No se pudo hablar con Obuma. Intenta de nuevo en un momento.' }, { status: 502 });
  }
}
