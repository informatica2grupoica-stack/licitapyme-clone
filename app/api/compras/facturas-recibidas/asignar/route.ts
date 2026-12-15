// /api/compras/facturas-recibidas/asignar
//   GET    ?proveedorId=…        → OC recientes de ese proveedor, para elegir a cuál pertenece la factura.
//   POST   {dteId, ocFolio}      → guarda la asignación factura ↔ OC (migration-225).
//   DELETE ?dteId=…              → la quita (vuelve a la unión automática).
import { NextRequest, NextResponse } from 'next/server';
import { asignarFacturaAOc, ocsDelProveedor, quitarAsignacion } from '@/app/lib/facturas-recibidas-mes';
import { autorizarFacturas } from '@/app/lib/facturas-recibidas-acceso';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fallo = (error: unknown) => {
  console.error('[api/compras/facturas-recibidas/asignar]', String(error instanceof Error ? error.message : error).slice(0, 300));
  return NextResponse.json({ error: 'No se pudo guardar. ¿Está aplicada la migración 225 en la base de datos?' }, { status: 500 });
};

export async function GET(request: NextRequest) {
  const quien = await autorizarFacturas(request);
  if (quien instanceof NextResponse) return quien;
  const proveedorId = request.nextUrl.searchParams.get('proveedorId') || '';
  return NextResponse.json({ success: true, ocs: await ocsDelProveedor(quien.clienteId, proveedorId) });
}

export async function POST(request: NextRequest) {
  const quien = await autorizarFacturas(request);
  if (quien instanceof NextResponse) return quien;
  const b = await request.json().catch(() => ({})) as { dteId?: unknown; ocFolio?: unknown };
  const dteId = String(b.dteId ?? '').trim(); const ocFolio = String(b.ocFolio ?? '').trim();
  if (!dteId || !ocFolio) return NextResponse.json({ error: 'Falta la factura o la OC.' }, { status: 400 });
  try {
    const r = await asignarFacturaAOc(quien.clienteId, dteId, ocFolio, quien.userId);
    return r.ok ? NextResponse.json({ success: true }) : NextResponse.json({ error: r.error }, { status: 404 });
  } catch (error) { return fallo(error); }
}

export async function DELETE(request: NextRequest) {
  const quien = await autorizarFacturas(request);
  if (quien instanceof NextResponse) return quien;
  const dteId = (request.nextUrl.searchParams.get('dteId') || '').trim();
  if (!dteId) return NextResponse.json({ error: 'Falta la factura.' }, { status: 400 });
  try { await quitarAsignacion(quien.clienteId, dteId); return NextResponse.json({ success: true }); }
  catch (error) { return fallo(error); }
}
