// Ficha propuesta de un proveedor que falta crear en Obuma, leída de su cotización. No escribe nada (POST porque gasta una lectura de IA).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { proponerProveedor } from '@/app/lib/compras-proveedor-propuesta';
import { puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Params = { params: Promise<{ negocioId: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const userId = parseInt(request.headers.get('x-user-id') || '');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const id = parseInt((await params).negocioId);

  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarCompras(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    const body = await request.json().catch(() => ({}));
    const nombre = String(body.proveedorNombre || '').trim().slice(0, 300);
    if (!nombre) return NextResponse.json({ error: 'Falta el proveedor.' }, { status: 400 });
    return NextResponse.json({ success: true, propuesta: await proponerProveedor(id, nombre, String(body.proveedorRut || '').trim() || null) });
  } catch (error) {
    console.error('[compras/proveedor-propuesta][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo leer la cotización del proveedor.') }, { status: 500 });
  }
}
