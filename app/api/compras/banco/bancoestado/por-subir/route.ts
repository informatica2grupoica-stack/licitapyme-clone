// app/api/compras/banco/bancoestado/por-subir/route.ts
// Los pagos por revisar que se eligió pagar desde BancoEstado (o Security, con ?banco=security), para el cuadro que la extensión muestra dentro del banco (docs/memoria/bancos.md).
// GET = la lista. POST { id, banco } = la persona dice que ya quedó cargado en el banco: pasa a «En el banco» y sale de la lista.
// PUT { id, banco, i, monto } = va a llenar esa parte: queda a su nombre y nadie más la carga. Con { soltar: true }, no se alcanzó a llenar. Misma puerta que «Pagos por hacer».
import { NextRequest, NextResponse } from 'next/server';
import { alcancePagos } from '@/app/lib/api-auth';
import { clienteDeHeader } from '@/app/lib/tenant';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { publicarCambio } from '@/app/lib/sse-bus';
import { elegidas, esperandoEn, exigirPropios, porSubirEn, soltarPago, subirAlBanco, tomarPago } from '@/app/lib/compras-pagos-por-hacer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function acceso(request: NextRequest) {
  // Cabecera propia: una página ajena no puede mandarla con tu sesión sin que el navegador la frene antes.
  if (request.headers.get('x-licitank-extension') !== '1') return { error: NextResponse.json({ error: 'Pedido no reconocido.' }, { status: 400 }) };
  const userId = parseInt(request.headers.get('x-user-id') ?? '', 10), clienteId = clienteDeHeader(request);
  if (!userId || !clienteId) return { error: NextResponse.json({ error: 'Inicia sesión en Licitank en este Chrome.' }, { status: 401 }) };
  const alcance = await alcancePagos(userId, request.headers.get('x-user-rol'));
  if (!alcance) return { error: NextResponse.json({ error: 'Tu usuario no sube pagos al banco.' }, { status: 403 }) };
  return { clienteId, actor: { id: userId, nombre: request.headers.get('x-user-nombre'), propios: alcance === 'propios' } };
}
const bancoDe = (v: unknown) => v === 'security' ? 'security' as const : 'bancoestado' as const;

export async function POST(request: NextRequest) {
  try {
    const a = await acceso(request);
    if ('error' in a) return a.error;
    const body = await request.json().catch(() => ({})) as { id?: unknown; banco?: unknown }, id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'No llegó qué pago marcar.' }, { status: 400 });
    await exigirPropios(a.clienteId, [id], a.actor);
    const [p] = await elegidas(a.clienteId, [id]);
    if (p.banco !== bancoDe(body.banco)) return NextResponse.json({ error: 'En Licitank este pago quedó para otro banco. Actualiza la lista.' }, { status: 409 });
    await subirAlBanco(a.clienteId, [id], 'Marcado desde el banco, con la extensión', async () => [], false, a.actor);
    publicarCambio('pagos');
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[compras/banco/bancoestado/por-subir][POST]', String(error).slice(0, 200));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo marcar como subido.') }, { status: 400 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const a = await acceso(request);
    if ('error' in a) return a.error;
    const body = await request.json().catch(() => ({})) as { id?: unknown; banco?: unknown; i?: unknown; monto?: unknown; soltar?: unknown }, id = Number(body.id), i = Number(body.i);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(i) || i < 0) return NextResponse.json({ error: 'No llegó qué pago se va a llenar.' }, { status: 400 });
    const hora = body.soltar === true ? await soltarPago(a.clienteId, id, i, a.actor) : await tomarPago(a.clienteId, id, bancoDe(body.banco), i, Number(body.monto), a.actor);
    publicarCambio('pagos');   // los demás ven al tiro quién lo está cargando
    return NextResponse.json({ success: true, hora });
  } catch (error) {
    console.error('[compras/banco/bancoestado/por-subir][PUT]', String(error).slice(0, 200));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo reservar el pago. No se llenó.') }, { status: 400 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const a = await acceso(request);
    if ('error' in a) return a.error;
    const banco = bancoDe(request.nextUrl.searchParams.get('banco'));
    return NextResponse.json({ success: true, banco, pagos: await porSubirEn(a.clienteId, banco, a.actor), esperando: await esperandoEn(a.clienteId, banco) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[compras/banco/bancoestado/por-subir]', String(error).slice(0, 200));
    return NextResponse.json({ error: 'No se pudieron cargar los pagos por subir.' }, { status: 500 });
  }
}
