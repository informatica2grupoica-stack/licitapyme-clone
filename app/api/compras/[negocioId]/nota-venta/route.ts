// app/api/compras/[negocioId]/nota-venta/route.ts
// Notas de venta del negocio (Logística). Compras y admin: el mismo permiso de Compras de siempre, sin perfil nuevo.
// Esta fase NO toca Obuma. GET = notas del negocio; POST = crear borrador con los productos del negocio;
// PUT {notaId, datos, lineas} = guardar el borrador; DELETE ?notaId= = eliminar un borrador.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarCompras, puedeVerCompras } from '@/app/api/compras/[negocioId]/route';
import { crearBorrador, eliminarBorrador, guardarBorrador, notasDelNegocio } from '@/app/lib/compras-nota-venta';
import { leerLineas } from '@/app/lib/compras-nota-venta-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

async function acceso(request: NextRequest, negocioId: string, escribe: boolean) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  if (!userId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return { error: NextResponse.json({ error: 'negocioId inválido' }, { status: 400 }) };
  const asignacion = await obtenerAsignacion(id);
  if (!asignacion) return { error: NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 }) };
  const rol = request.headers.get('x-user-rol');
  const ok = escribe ? await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)
                     : await puedeVerCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados);
  if (!ok) return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  return { id, userId, nombre: request.headers.get('x-user-nombre') };
}

const texto = (v: unknown, max: number) => (v == null ? '' : String(v)).trim().slice(0, max);

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, false);
    if ('error' in a) return a.error;
    return NextResponse.json({ success: true, notas: await notasDelNegocio(a.id) });
  } catch (error) {
    console.error('[compras/nota-venta][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron cargar las notas de venta.') }, { status: 500 });
  }
}

async function __POST(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, true);
    if ('error' in a) return a.error;
    return NextResponse.json({ success: true, nota: await crearBorrador(a.id, a.userId, a.nombre) });
  } catch (error) {
    console.error('[compras/nota-venta][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo crear la nota de venta.') }, { status: 500 });
  }
}

async function __PUT(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, true);
    if ('error' in a) return a.error;
    const b = await request.json().catch(() => ({}));
    const notaId = parseInt(String(b?.notaId));
    if (!Number.isFinite(notaId)) return NextResponse.json({ error: 'Falta la nota.' }, { status: 400 });
    const d = b?.datos ?? {};
    const bultos = Math.round(Number(d.bultos));
    const nota = await guardarBorrador(a.id, notaId, {
      clienteRut: texto(d.clienteRut, 20), clienteRazonSocial: texto(d.clienteRazonSocial, 300), clienteDireccion: texto(d.clienteDireccion, 300),
      direccionDespacho: texto(d.direccionDespacho, 300), observacion: texto(d.observacion, 500), bultos: Number.isFinite(bultos) ? bultos : 1,
    }, leerLineas(b?.lineas));
    return NextResponse.json({ success: true, nota });
  } catch (error) {
    console.error('[compras/nota-venta][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo guardar la nota de venta.') }, { status: 500 });
  }
}

async function __DELETE(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, true);
    if ('error' in a) return a.error;
    const notaId = parseInt(request.nextUrl.searchParams.get('notaId') || '');
    if (!Number.isFinite(notaId)) return NextResponse.json({ error: 'Falta la nota.' }, { status: 400 });
    await eliminarBorrador(a.id, notaId);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[compras/nota-venta][DELETE]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo eliminar la nota de venta.') }, { status: 500 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
export const PUT = conBitacoraCompras(__PUT, 'PUT');
export const DELETE = conBitacoraCompras(__DELETE, 'DELETE');
