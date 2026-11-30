// app/api/logistica/notas-venta/route.ts
// Lista de todas las notas de venta de la empresa-cliente (pantalla de Logística). Solo lectura.
// Mismo círculo de acceso que Compras y Fleteros: admin, jefe de ventas, Encargado de Compras o permiso de solo lectura.
// El cliente sale de la sesión (header que pisa proxy.ts), nunca del navegador; el filtro va en el SQL.
import { NextRequest, NextResponse } from 'next/server';
import { permisosDeUsuario } from '@/app/lib/api-auth';
import { clienteDeHeader } from '@/app/lib/tenant';
import { listarNotasDelCliente } from '@/app/lib/compras-nota-venta';
import { mensajeSeguro } from '@/app/lib/errores-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  const rol = request.headers.get('x-user-rol');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const clienteId = clienteDeHeader(request);
  if (!clienteId) return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
  try {
    if (rol !== 'admin') {
      const p = await permisosDeUsuario(userId, rol);
      if (!(p.compras || p.aprobar_comercial || p.compras_ver || p.compras_auditor)) return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    }
    return NextResponse.json({ success: true, notas: await listarNotasDelCliente(clienteId) });
  } catch (error) {
    console.error('[logistica/notas-venta][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron cargar las notas de venta.') }, { status: 500 });
  }
}
