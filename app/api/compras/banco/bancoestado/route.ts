// app/api/compras/banco/bancoestado/route.ts
// Recibe las transferencias y las compras con débito que la extensión de Chrome leyó de BancoEstado con la sesión que la persona abrió (docs/memoria/bancos.md, 2026-12-14).
// Solo guarda movimientos (por cliente_id); no registra ningún pago: eso se confirma en «Pagos por OC».
import { NextRequest, NextResponse } from 'next/server';
import { permisosCrudosDeUsuario } from '@/app/lib/api-auth';
import { clienteActual } from '@/app/lib/medidor-cliente';
import { guardarBancoEstado } from '@/app/lib/banco-movimientos';
import { limpiarTransferencias, limpiarCompras } from '@/app/lib/banco-estado-recibir-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    // Cabecera propia: una página ajena no puede mandarla con tu sesión sin que el navegador la frene antes.
    if (request.headers.get('x-licitank-extension') !== '1') return NextResponse.json({ error: 'Pedido no reconocido.' }, { status: 400 });
    const userId = Number(request.headers.get('x-user-id'));
    if (!userId) return NextResponse.json({ error: 'Inicia sesión en Licitank en este Chrome y vuelve a enviar.' }, { status: 401 });
    if (request.headers.get('x-user-rol') !== 'admin' && !(await permisosCrudosDeUsuario(userId)).compras_administracion)
      return NextResponse.json({ error: 'Tu usuario de Licitank no tiene permiso para enviar datos del banco.' }, { status: 403 });
    const body = await request.json().catch(() => ({})) as { transferencias?: unknown; compras?: unknown };
    const filas = limpiarTransferencias(body.transferencias), compras = limpiarCompras(body.compras);
    if (!filas.length && !compras.length) return NextResponse.json({ error: 'No llegó ningún movimiento que se pueda guardar.' }, { status: 400 });
    return NextResponse.json({ success: true, recibidas: filas.length + compras.length, ...(await guardarBancoEstado(await clienteActual(userId), userId, filas, compras)) });
  } catch (error) {
    console.error('[compras/banco/bancoestado]', String((error as Error)?.message ?? error).slice(0, 200));
    return NextResponse.json({ error: 'No se pudieron guardar los movimientos.' }, { status: 500 });
  }
}
