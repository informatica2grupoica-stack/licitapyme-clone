// app/api/compras/banco/bancoestado/route.ts
// Recibe las transferencias y las compras con débito que la extensión de Chrome leyó de BancoEstado con la sesión que la persona abrió (docs/memoria/bancos.md, 2026-12-14).
// Guarda movimientos (por cliente_id) y cierra solo los pagos mandados que calzan justo (`registrarSolos`); lo demás se confirma en «Pagos por OC».
import { NextRequest, NextResponse } from 'next/server';
import { alcancePagos, permisosDeUsuario, soloVePagos } from '@/app/lib/api-auth';
import { clienteActual } from '@/app/lib/medidor-cliente';
import { guardarBancoEstado, lecturaConPendientes } from '@/app/lib/banco-movimientos';
import { registrarSolos } from '@/app/lib/compras-pagos-por-hacer';
import { anotarCargadas } from '@/app/lib/banco-estado-cargadas';
import { publicarCambio } from '@/app/lib/sse-bus';
import { limpiarTransferencias, limpiarCompras, limpiarPendientes } from '@/app/lib/banco-estado-recibir-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    // Cabecera propia: una página ajena no puede mandarla con tu sesión sin que el navegador la frene antes.
    if (request.headers.get('x-licitank-extension') !== '1') return NextResponse.json({ error: 'Pedido no reconocido.' }, { status: 400 });
    const userId = Number(request.headers.get('x-user-id'));
    if (!userId) return NextResponse.json({ error: 'Inicia sesión en Licitank en este Chrome y vuelve a enviar.' }, { status: 401 });
    const rol = request.headers.get('x-user-rol');
    if (!(await permisosDeUsuario(userId, rol)).compras_administracion && !(await alcancePagos(userId, rol)))
      return NextResponse.json({ error: 'Tu usuario de Licitank no tiene permiso para enviar datos del banco.' }, { status: 403 });
    if (await soloVePagos(userId, rol)) return NextResponse.json({ error: 'Tu perfil ve los pagos en solo lectura.' }, { status: 403 });   // leer el banco cierra pagos solo
    const body = await request.json().catch(() => ({})) as { transferencias?: unknown; compras?: unknown; pendientes?: unknown };
    const filas = limpiarTransferencias(body.transferencias), compras = limpiarCompras(body.compras), pendientes = limpiarPendientes(body.pendientes);
    if (!filas.length && !compras.length) return NextResponse.json({ error: 'No llegó ningún movimiento que se pueda guardar.' }, { status: 400 });
    const clienteId = await clienteActual(userId), { nuevas, lecturaId } = await guardarBancoEstado(clienteId, userId, filas, compras);
    const actor = { id: userId, nombre: request.headers.get('x-user-nombre'), propios: (await alcancePagos(userId, rol)) === 'propios' };
    const { subidos, completo } = pendientes ? await anotarCargadas(clienteId, actor, pendientes, filas) : { subidos: 0, completo: false };   // primero lo cargado: así se sabe si sobra algo antes de cerrar
    if (completo) await lecturaConPendientes(clienteId, lecturaId, pendientes!);
    const cerrados = filas.length ? await registrarSolos(clienteId, actor) : 0;
    publicarCambio('pagos');   // «Pagos por hacer» abierto se pone al día, también para quien leyó el banco
    return NextResponse.json({ success: true, recibidas: filas.length + compras.length, nuevas, subidos, cerrados });
  } catch (error) {
    console.error('[compras/banco/bancoestado]', String((error as Error)?.message ?? error).slice(0, 200));
    return NextResponse.json({ error: 'No se pudieron guardar los movimientos.' }, { status: 500 });
  }
}
