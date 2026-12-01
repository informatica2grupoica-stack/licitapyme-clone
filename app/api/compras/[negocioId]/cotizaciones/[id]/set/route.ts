// app/api/compras/[negocioId]/cotizaciones/[id]/set/route.ts
// «¿Armar el set?»: la cotización cobra por set y el producto se pide por unidad. La persona elige; nada se convierte solo.
//   PUT    { productoId, unidadesPorSet, modo: 'pieza' | 'sobrante' | 'no' }
//   DELETE { productoId }  → deshace la respuesta y devuelve el precio del set.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { listarCotizaciones } from '@/app/lib/compras-auditor';
import { responderSet, deshacerSet } from '@/app/lib/compras-sets';
import { auditarCotizacion } from '@/app/lib/compras-auditoria-cotizacion';
import { puedeOperarPreAprobacion } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string; id: string }> };

async function manejar(request: NextRequest, { params }: Params) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  const rol = request.headers.get('x-user-rol'); const nombre = request.headers.get('x-user-nombre');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId, id } = await params;
  const negId = parseInt(negocioId); const cotizacionId = parseInt(id);

  try {
    const asignacion = await obtenerAsignacion(negId);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarPreAprobacion(userId, rol, asignacion.asignadoA, asignacion.coencargados))) return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

    const body = await request.json();
    const productoId = Number(body.productoId);
    if (!Number.isFinite(productoId)) return NextResponse.json({ error: 'Falta el producto.' }, { status: 400 });
    const actor = { id: userId, nombre };
    if (request.method === 'DELETE') await deshacerSet(negId, cotizacionId, productoId, actor);
    else await responderSet(negId, cotizacionId, productoId, { unidadesPorSet: Number(body.unidadesPorSet), modo: body.modo }, actor);
    // La comparación de precio es aritmética (sin IA): se recalcula al instante para que la pantalla ya la muestre.
    await auditarCotizacion(negId, cotizacionId, { productoId, actor });
    return NextResponse.json({ success: true, cotizaciones: await listarCotizaciones(negId) });
  } catch (error: any) {
    console.error('[compras/cotizaciones/set]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo guardar el set.') }, { status: 400 });
  }
}

export const PUT = conBitacoraCompras(manejar, 'PUT');
export const DELETE = conBitacoraCompras(manejar, 'DELETE');
