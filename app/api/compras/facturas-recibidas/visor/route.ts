// GET /api/compras/facturas-recibidas/visor?id=<dte_id> — la factura del mes leída de su XML, para dibujarla como documento.
import { NextRequest, NextResponse } from 'next/server';
import { xmlDeFactura } from '@/app/lib/facturas-recibidas-mes';
import { autorizarFacturas } from '@/app/lib/facturas-recibidas-acceso';
import { parsearFacturaXml } from '@/app/lib/factura-xml';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const quien = await autorizarFacturas(request);
  if (quien instanceof NextResponse) return quien;
  const id = (request.nextUrl.searchParams.get('id') || '').trim();
  if (!id) return NextResponse.json({ error: 'Falta la factura.' }, { status: 400 });
  try {
    const r = await xmlDeFactura(quien.clienteId, id);
    if (!r) return NextResponse.json({ error: 'Obuma no tiene el XML de esta factura (la registró desde el SII sin el documento).' }, { status: 404 });
    const factura = parsearFacturaXml(r.xml);
    if (!factura) return NextResponse.json({ error: 'El XML no tiene el formato de una factura.' }, { status: 422 });
    return NextResponse.json({ success: true, factura, xmlUrl: r.xmlUrl });
  } catch (error) {
    console.error('[api/compras/facturas-recibidas/visor]', String(error instanceof Error ? error.message : error).slice(0, 300));
    return NextResponse.json({ error: 'No se pudo leer el XML en Obuma. Intenta de nuevo.' }, { status: 502 });
  }
}
