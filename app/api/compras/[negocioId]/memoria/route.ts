// app/api/compras/[negocioId]/memoria/route.ts
// Memoria del equipo: POST {clave} = «No usar más» esa decisión pasada como sugerencia. La decisión original no se toca.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarPreAprobacion } from '@/app/api/compras/[negocioId]/route';
import { olvidarDecision } from '@/app/lib/memoria-equipo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function __POST(request: NextRequest, { params }: { params: Promise<{ negocioId: string }> }) {
  try {
    const userId = parseInt(request.headers.get('x-user-id') || '');
    if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    const id = parseInt((await params).negocioId);
    if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarPreAprobacion(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    const body = await request.json().catch(() => ({}));
    await olvidarDecision(id, String(body?.clave || ''), request.headers.get('x-user-nombre'));
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[compras/memoria][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo guardar.') }, { status: 400 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
