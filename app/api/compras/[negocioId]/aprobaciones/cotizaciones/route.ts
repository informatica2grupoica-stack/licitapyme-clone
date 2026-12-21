// app/api/compras/[negocioId]/aprobaciones/cotizaciones/route.ts
// Aprobación y OC «Por cotización». GET: cada cotización de la compra elegida con su estado y el margen proyectado (quien puede ver Compras).
// POST: el encargado manda una cotización a aprobar. Aprobar/rechazar usa ../linea (solo jefe de ventas) y emitir, orden-compra-obuma.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { panelPorCotizacion, enviarCotizacionAAprobacion } from '@/app/lib/compras-oc-cotizacion';
import { puedeVerCompras, puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';
import { permisosCrudosDeUsuario } from '@/app/lib/api-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  const rol = request.headers.get('x-user-rol');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const id = parseInt((await params).negocioId);
  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeVerCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    const esJefeDeVentas = rol === 'admin' || !!(await permisosCrudosDeUsuario(userId)).aprobar_comercial;
    return NextResponse.json({ success: true, esJefeDeVentas, ...(await panelPorCotizacion(id)) });
  } catch (error) {
    console.error('[compras/aprobaciones/cotizaciones][GET]', String(error));
    return NextResponse.json({ error: 'No se pudo cargar la aprobación por cotización.' }, { status: 500 });
  }
}

async function __POST(request: NextRequest, { params }: Params) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  const nombre = request.headers.get('x-user-nombre');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const id = parseInt((await params).negocioId);
  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion || !(await puedeOperarCompras(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Solo el encargado de Compras puede mandar a aprobar.' }, { status: 403 });
    const cotizacionId = Number((await request.json()).cotizacionId);
    if (!Number.isInteger(cotizacionId) || cotizacionId <= 0) return NextResponse.json({ error: 'Cotización inválida.' }, { status: 400 });
    await enviarCotizacionAAprobacion(id, cotizacionId, userId, nombre, request.headers.get('x-user-rol') === 'admin');
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[compras/aprobaciones/cotizaciones][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo mandar a aprobar.') }, { status: 400 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
