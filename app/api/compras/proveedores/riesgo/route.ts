// app/api/compras/proveedores/riesgo/route.ts
// ?rut= → qué dicen el SII y el Boletín Concursal de ese RUT (proveedor-riesgo.ts). Solo lee registros públicos ya cargados.
import { NextRequest, NextResponse } from 'next/server';
import { permisosCrudosDeUsuario } from '@/app/lib/api-auth';
import { revisarRiesgoRut } from '@/app/lib/proveedor-riesgo';
import { resumirRiesgo } from '@/app/lib/proveedor-riesgo-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const userId = parseInt(request.headers.get('x-user-id') ?? '');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (request.headers.get('x-user-rol') === 'externo') {
    const p = await permisosCrudosDeUsuario(userId);
    if (!(p.compras_todo || p.compras || p.aprobar_comercial || p.compras_ver || p.compras_auditor)) return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
  }
  const riesgo = await revisarRiesgoRut(request.nextUrl.searchParams.get('rut'));
  // De dónde sale cada dato lo ven solo los administradores (dueño, 29-dic-2026).
  return NextResponse.json({ success: true, riesgo: request.headers.get('x-user-rol') === 'admin' ? riesgo : resumirRiesgo(riesgo) });
}
