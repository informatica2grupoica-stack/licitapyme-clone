// app/api/compras/[negocioId]/lineas-ganadas/route.ts
// Respuesta a «¿Qué líneas ganamos?» (Factura y cierre). PUT {lineas: number[]} la guarda; {lineas: null} vuelve a lo automático.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';
import { cargarEstadoCosteo } from '@/app/lib/auditor-compras';
import { lineasDelCosteo } from '@/app/lib/auditor-compras-core';
import { guardarLineasGanadas } from '@/app/lib/compras-lineas-ganadas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

async function __PUT(request: NextRequest, { params }: Params) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const id = parseInt((await params).negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });
  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarCompras(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    const body = await request.json().catch(() => ({}));
    let lineas: number[] | null = null;
    if (body?.lineas !== null) {
      const estado = await cargarEstadoCosteo(id);
      const validas = new Set(estado ? lineasDelCosteo(estado).map(l => l.lineaReal) : []);
      lineas = Array.isArray(body?.lineas) ? [...new Set<number>(body.lineas.map(Number))].filter(n => validas.has(n)) : [];
      if (!lineas.length) return NextResponse.json({ error: 'Marca al menos una línea del costeo.' }, { status: 400 });
    }
    await guardarLineasGanadas(id, lineas, userId, request.headers.get('x-user-nombre'));
    return NextResponse.json({ success: true, lineas });
  } catch (error: any) {
    console.error('[compras/lineas-ganadas][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron guardar las líneas ganadas.') }, { status: 500 });
  }
}

export const PUT = conBitacoraCompras(__PUT, 'PUT');
