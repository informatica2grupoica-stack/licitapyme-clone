// app/api/compras/[negocioId]/cotizaciones/[id]/tipo-cambio/route.ts
// Cambiar a mano el tipo de cambio de una cotización en moneda extranjera (recalcula sus precios en pesos).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { cambiarTipoCambio } from '@/app/lib/compras-auditor';
import { puedeOperarPreAprobacion } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string; id: string }> };

async function __PUT(request: NextRequest, { params }: Params) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId, id } = await params;
  const negId = parseInt(negocioId), cotId = parseInt(id);
  if (!Number.isFinite(negId) || !Number.isFinite(cotId)) return NextResponse.json({ error: 'Datos inválidos.' }, { status: 400 });
  try {
    const body = await request.json().catch(() => ({}));
    const asignacion = await obtenerAsignacion(negId);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarPreAprobacion(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Tu perfil no puede cambiar cotizaciones de este negocio.' }, { status: 403 });
    await cambiarTipoCambio(negId, cotId, Number(body?.valor), userId, request.headers.get('x-user-nombre'));
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[compras/cotizaciones/tipo-cambio][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo cambiar el tipo de cambio.') }, { status: 400 });
  }
}

export const PUT = conBitacoraCompras(__PUT, 'PUT');
