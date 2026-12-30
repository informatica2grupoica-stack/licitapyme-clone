// app/api/compras/[negocioId]/pagos-oc/banco/route.ts
// «Buscar pagos» (docs/memoria/bancos.md, 2026-12-11): lee el banco (el robot usa la cuenta del servidor, nadie escribe la clave),
// cruza los movimientos con las OC del negocio y devuelve PROPUESTAS; el pago solo se registra cuando una persona confirma.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { sinPagos, soloVePagos } from '@/app/lib/api-auth';
import { puedeOperarReparto } from '@/app/api/compras/[negocioId]/reparto/route';
import { clienteActual } from '@/app/lib/medidor-cliente';
import { leerBanco, ultimaLectura, propuestasDeNegocio, confirmarPropuesta, movimientoDeNegocio, completarPagosAntiguos, transferenciasParaRepartir, repartirTransferencia } from '@/app/lib/banco-movimientos';
import { registrarSolos } from '@/app/lib/compras-pagos-por-hacer';
import { listarPagosOc } from '@/app/lib/compras-pagos-oc';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120; // el robot tarda ~25 s

type Params = { params: Promise<{ negocioId: string }> };

/** `mira`: solo lee. Es lo único que puede un perfil de solo lectura en pagos (`soloVePagos`). */
async function acceso(request: NextRequest, negocioId: string, mira = false) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  if (!userId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return { error: NextResponse.json({ error: 'negocioId inválido' }, { status: 400 }) };
  const asignacion = await obtenerAsignacion(id);
  if (!asignacion) return { error: NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 }) };
  if (!(await puedeOperarReparto(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
    return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  if (await soloVePagos(userId, request.headers.get('x-user-rol'))) { if (!mira) return { error: NextResponse.json({ error: 'Tu perfil ve los pagos en solo lectura.' }, { status: 403 }) }; }
  else if (await sinPagos(userId)) return { error: NextResponse.json({ error: 'Tu perfil no trabaja con pagos.' }, { status: 403 }) };
  // Al repartir se tocan órdenes de otras licitaciones: la persona tiene que poder operar cada una.
  const puede = async (otro: number) => {
    const suya = await obtenerAsignacion(otro);
    return !!suya && puedeOperarReparto(userId, request.headers.get('x-user-rol'), suya.asignadoA, suya.coencargados);
  };
  return { id, userId, nombre: request.headers.get('x-user-nombre'), puede };
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, true);
    if ('error' in a) return a.error;
    const movimientoId = Number(request.nextUrl.searchParams.get('movimiento'));
    if (movimientoId) {
      const movimiento = await movimientoDeNegocio(a.id, movimientoId);
      return movimiento ? NextResponse.json({ success: true, movimiento }) : NextResponse.json({ error: 'No encontré esa transferencia.' }, { status: 404 });
    }
    if (request.nextUrl.searchParams.get('repartir')) return NextResponse.json({ success: true, transferencias: await transferenciasParaRepartir(a.id, a.puede) });
    const clienteId = await clienteActual(a.userId);
    const [lectura, bancoEstado, prop] = await Promise.all([ultimaLectura(clienteId), ultimaLectura(clienteId, 'bancoestado'), propuestasDeNegocio(a.id)]);
    return NextResponse.json({ success: true, lectura, bancoEstado, ...prop });
  } catch (error) {
    console.error('[compras/pagos-oc/banco][GET]', String(error));
    return NextResponse.json({ error: 'No se pudieron cargar los pagos del banco.' }, { status: 500 });
  }
}

async function __POST(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const body = await request.json().catch(() => ({})) as { accion?: string; forzar?: boolean; ocFolio?: string; movimientoIds?: number[]; movimientoId?: number; partes?: Array<{ negocioId: number; ocFolio: string; monto: number }> };
    if (body.accion === 'confirmar') {
      const ids = (body.movimientoIds ?? []).map(Number).filter(n => Number.isFinite(n));
      if (!body.ocFolio || !ids.length) return NextResponse.json({ error: 'Falta la orden o los movimientos.' }, { status: 400 });
      await confirmarPropuesta(a.id, String(body.ocFolio), ids, a.userId, a.nombre);
      return NextResponse.json({ success: true, pagos: await listarPagosOc(a.id), ...(await propuestasDeNegocio(a.id)) });
    }
    if (body.accion === 'repartir') {
      const partes = (Array.isArray(body.partes) ? body.partes : []).slice(0, 20).map(p => ({ negocioId: Number(p?.negocioId), ocFolio: String(p?.ocFolio ?? ''), monto: Number(p?.monto) }));
      await repartirTransferencia(a.id, Number(body.movimientoId), partes, a.puede, a.userId, a.nombre);
      return NextResponse.json({ success: true, pagos: await listarPagosOc(a.id), ...(await propuestasDeNegocio(a.id)) });
    }
    const clienteId = await clienteActual(a.userId);
    const { lectura, leyoAhora } = await leerBanco(clienteId, a.userId, !!body.forzar);
    await registrarSolos(clienteId, { id: a.userId, nombre: a.nombre });   // lo que calza justo con un pago mandado se cierra solo
    await completarPagosAntiguos(a.id);
    return NextResponse.json({ success: true, lectura, leyoAhora, ...(await propuestasDeNegocio(a.id)) });
  } catch (error: any) {
    console.error('[compras/pagos-oc/banco][POST]', String(error?.message ?? error).slice(0, 200));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo leer el banco.') }, { status: 400 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
