// app/api/compras/banco/bancoestado/por-subir/route.ts
// Los pagos por revisar que se eligió pagar desde BancoEstado (o Security, con ?banco=security), para el cuadro que la extensión muestra dentro del banco (docs/memoria/bancos.md).
// Solo lectura: la persona copia los datos y hace la transferencia en el banco. Misma puerta que «Pagos por hacer».
import { NextRequest, NextResponse } from 'next/server';
import { clienteDeHeader } from '@/app/lib/tenant';
import { porSubirEn, puedePagar } from '@/app/lib/compras-pagos-por-hacer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    if (request.headers.get('x-licitank-extension') !== '1') return NextResponse.json({ error: 'Pedido no reconocido.' }, { status: 400 });
    const userId = parseInt(request.headers.get('x-user-id') ?? '', 10), clienteId = clienteDeHeader(request);
    if (!userId || !clienteId) return NextResponse.json({ error: 'Inicia sesión en Licitank en este Chrome.' }, { status: 401 });
    if (!(await puedePagar(userId, request.headers.get('x-user-rol')))) return NextResponse.json({ error: 'Tu usuario no sube pagos al banco.' }, { status: 403 });
    const banco = request.nextUrl.searchParams.get('banco') === 'security' ? 'security' : 'bancoestado';
    return NextResponse.json({ success: true, banco, pagos: await porSubirEn(clienteId, banco) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[compras/banco/bancoestado/por-subir]', String(error).slice(0, 200));
    return NextResponse.json({ error: 'No se pudieron cargar los pagos por subir.' }, { status: 500 });
  }
}
