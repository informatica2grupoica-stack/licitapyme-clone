// app/api/compras/[negocioId]/cotizaciones/[id]/descuento/route.ts
// Aplicar o no el descuento general que trae el documento de una cotización.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { cambiarDescuentoDocumento, listarCotizaciones } from '@/app/lib/compras-auditor';
import { puedeOperarPreAprobacion } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string; id: string }> };

const MSG_SIN_ACCESO = 'Tu perfil no puede editar cotizaciones de este negocio. Lo hacen el encargado, el coencargado o quien tenga permiso de Compras.';

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  const nombre = req.headers.get('x-user-nombre');
  return { id: id ? parseInt(id) : null, rol, nombre };
}

async function __PUT(request: NextRequest, { params }: Params) {
  const { id: userId, rol, nombre } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId, id: cotizacionId } = await params;
  const negId = parseInt(negocioId);

  try {
    const asignacion = await obtenerAsignacion(negId);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarPreAprobacion(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: MSG_SIN_ACCESO }, { status: 403 });

    const body = await request.json();
    await cambiarDescuentoDocumento(negId, parseInt(cotizacionId), !!body.aplicar, userId, nombre);
    return NextResponse.json({ success: true, cotizaciones: await listarCotizaciones(negId) });
  } catch (error) {
    console.error('[compras/cotizaciones/[id]/descuento][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo cambiar el descuento.') }, { status: 400 });
  }
}

export const PUT = conBitacoraCompras(__PUT, 'PUT');
