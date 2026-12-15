// app/api/admin/avisos-extension/route.ts — GET: fallos que avisó la extensión de BancoEstado (/admin/avisos-extension).
import { NextRequest, NextResponse } from 'next/server';
import { tienePermiso } from '@/app/lib/api-auth';
import { getSessionFromRequest } from '@/app/lib/auth-edge';
import { clienteActual } from '@/app/lib/medidor-cliente';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { listarAvisos } from '@/app/lib/banco-extension-avisos';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!(await tienePermiso(req, 'soporte_tecnico'))) return NextResponse.json({ error: 'Sin permisos de administrador' }, { status: 403 });
  const sesion = await getSessionFromRequest(req);
  if (!sesion) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const cliente = await clienteActual(sesion.id);
  return NextResponse.json({ success: true, avisos: await listarAvisos(cliente, cliente === CLIENTE_ICA) });
}
