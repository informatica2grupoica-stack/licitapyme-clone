// GET /api/compras/conciliacion — todos los egresos del banco con su orden, factura y licitación. Solo lectura.
// Muestra todo lo que gasta la empresa: solo administradores y quien tenga «Administración de Compras» o «Ver pagos y conciliación».
import { NextRequest, NextResponse } from 'next/server';
import { clienteDeHeader } from '@/app/lib/tenant';
import { permisosDeUsuario } from '@/app/lib/api-auth';
import { leerConciliacion } from '@/app/lib/conciliacion';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const userId = parseInt(request.headers.get('x-user-id') ?? '', 10), rol = request.headers.get('x-user-rol');
  const clienteId = clienteDeHeader(request);
  if (!userId || !clienteId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const p = await permisosDeUsuario(userId, rol);
  if (!p.compras_administracion && !p.compras_pagos_ver)
    return NextResponse.json({ error: 'No tienes permiso para ver la conciliación. Pídeselo a un administrador.' }, { status: 403 });
  try {
    return NextResponse.json({ success: true, ...(await leerConciliacion(clienteId)) });
  } catch (error) {
    console.error('[api/compras/conciliacion]', String(error instanceof Error ? error.message : error).slice(0, 300));
    return NextResponse.json({ error: 'No se pudo leer la conciliación. Intenta de nuevo en un momento.' }, { status: 500 });
  }
}
