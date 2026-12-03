// app/api/compras/[negocioId]/cotizaciones/[id]/lineas/route.ts
// Varias líneas de la cotización → un producto (tallas, dos precios, dos lotes).
//   PUT { productoId, lineas: [{ texto, cantidad, precioUnitario }], adicionales: [{ concepto, cantidad, precioUnitario }] }
//   lineas vacías = quita el reparto.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { listarCotizaciones } from '@/app/lib/compras-auditor';
import { guardarVinculos } from '@/app/lib/compras-vinculos';
import { auditarCotizacion } from '@/app/lib/compras-auditoria-cotizacion';
import { puedeOperarPreAprobacion } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string; id: string }> };

async function __PUT(request: NextRequest, { params }: Params) {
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
    const adicionales = (Array.isArray(body.adicionales) ? body.adicionales : []).map((a: any) => ({
      concepto: String(a?.concepto ?? ''), cantidad: Number(a?.cantidad), precioUnitario: Number(a?.precioUnitario),
    }));

    await guardarVinculos(negId, cotizacionId, productoId, { lineas: body.lineas, adicionales }, { id: userId, nombre });
    await auditarCotizacion(negId, cotizacionId, { productoId, actor: { id: userId, nombre } });
    return NextResponse.json({ success: true, cotizaciones: await listarCotizaciones(negId) });
  } catch (error: any) {
    console.error('[compras/cotizaciones/lineas][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron guardar las líneas.') }, { status: 400 });
  }
}

export const PUT = conBitacoraCompras(__PUT, 'PUT');
