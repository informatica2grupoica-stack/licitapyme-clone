// app/api/compras/[negocioId]/orden-compra-obuma/proveedor/route.ts
// Verificar/crear el proveedor en Obuma ANTES de emitir la orden de compra — pedido explícito del
// usuario: nunca automático. GET verifica por RUT (solo lectura). POST crea de verdad (escritura
// real, gatillada solo por el clic explícito de la persona en el modal).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { verificarProveedorEnObuma, crearProveedorEnObumaExplicito, datosProveedorDesdeBody, guardarRutDeProveedorYVerificar } from '@/app/lib/compras-oc-obuma';
import { registrarProveedorCreadoEnObuma } from '@/app/lib/compras-proveedores';
import { puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  return { id: id ? parseInt(id) : null, rol };
}

async function autorizar(request: NextRequest, negId: number) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const asignacion = await obtenerAsignacion(negId);
  if (!asignacion) return { error: NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 }) };
  if (!(await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
    return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  return { userId, rol };
}

export async function GET(request: NextRequest, { params }: Params) {
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });
  const auth = await autorizar(request, id);
  if ('error' in auth) return auth.error;

  const rut = request.nextUrl.searchParams.get('rut')?.trim();
  if (!rut) return NextResponse.json({ error: 'Falta el RUT.' }, { status: 400 });

  try {
    const ficha = await verificarProveedorEnObuma(rut, request.nextUrl.searchParams.get('nombre'));
    return NextResponse.json({ success: true, existe: !!ficha, ficha });
  } catch (error: any) {
    console.error('[orden-compra-obuma/proveedor][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo verificar el proveedor.') }, { status: 500 });
  }
}

async function __POST(request: NextRequest, { params }: Params) {
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });
  const auth = await autorizar(request, id);
  if ('error' in auth) return auth.error;

  try {
    const datos = datosProveedorDesdeBody(await request.json());
    const resultado = await crearProveedorEnObumaExplicito(datos);
    // También queda en el catálogo de Licitank, con sus datos bancarios (Obuma no los guarda).
    await registrarProveedorCreadoEnObuma({ ...datos, obumaProveedorId: resultado.proveedorId }, auth.userId, request.headers.get('x-user-nombre')).catch(e => console.error('[orden-compra-obuma/proveedor] catálogo local', String(e)));
    return NextResponse.json({ success: true, ...resultado });
  } catch (error: any) {
    console.error('[orden-compra-obuma/proveedor][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo crear el proveedor.') }, { status: 400 });
  }
}

/** «Este proveedor no tiene RUT»: se escribe aquí, se guarda y se consulta Obuma (solo lectura en Obuma). */
async function __PUT(request: NextRequest, { params }: Params) {
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });
  const auth = await autorizar(request, id);
  if ('error' in auth) return auth.error;
  try {
    const body = await request.json();
    const r = await guardarRutDeProveedorYVerificar(id, String(body?.proveedorNombre || ''), String(body?.rut || ''),
      { obumaId: String(body?.obumaId || '') || undefined, nombre: String(body?.nombreObuma || '') || undefined });
    return NextResponse.json({ success: true, ...r });
  } catch (error: any) {
    console.error('[orden-compra-obuma/proveedor][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo guardar el RUT.') }, { status: 400 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
export const PUT = conBitacoraCompras(__PUT, 'PUT');
