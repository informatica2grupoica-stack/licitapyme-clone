// Quién puede ver y asignar las facturas recibidas: admin o quien tenga Compras. Hoy solo Grupo ICA (el token de Obuma del servidor es suyo).
import { NextRequest, NextResponse } from 'next/server';
import { clienteDeHeader } from '@/app/lib/tenant';
import { permisosDeUsuario } from '@/app/lib/api-auth';

const CLIENTE_ICA = 1;

export async function autorizarFacturas(request: NextRequest): Promise<{ userId: number; clienteId: number } | NextResponse> {
  const id = request.headers.get('x-user-id');
  const rol = request.headers.get('x-user-rol');
  const userId = id ? parseInt(id) : null;
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (rol !== 'admin') {
    const p = await permisosDeUsuario(userId, rol);
    if (!p.compras && !p.compras_todo && !p.compras_ver && !p.compras_administracion) return NextResponse.json({ error: 'Sin acceso a Compras.' }, { status: 403 });
  }
  const clienteId = clienteDeHeader(request);
  if (!clienteId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (clienteId !== CLIENTE_ICA) return NextResponse.json({ error: 'Esta empresa todavía no tiene Obuma conectado.' }, { status: 404 });
  return { userId, clienteId };
}
