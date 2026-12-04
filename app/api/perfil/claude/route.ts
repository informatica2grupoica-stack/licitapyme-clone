// app/api/perfil/claude/route.ts
// Clave personal del conector de Claude: ver estado, crear (se muestra una sola vez) y desconectar.
import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser, tienePermiso } from '@/app/lib/api-auth';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { estadoConexion, crearClave, borrarClave } from '@/app/lib/claude-conexion';
import { mensajeSeguro } from '@/app/lib/errores-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function atender(req: NextRequest, hacer: (usuarioId: number, clienteId: number) => Promise<object>) {
  const u = await getAuthedUser(req);
  if (!u) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (u.clienteId !== CLIENTE_ICA) return NextResponse.json({ error: 'No disponible' }, { status: 404 });
  if (!(await tienePermiso(req, 'anexos'))) return NextResponse.json({ error: 'Requiere el permiso «Anexos».' }, { status: 403 });
  try {
    return NextResponse.json(await hacer(u.id, CLIENTE_ICA));
  } catch (e) {
    console.error('[perfil/claude]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo completar la acción.') }, { status: 500 });
  }
}

export const GET = (req: NextRequest) => atender(req, async id => ({ conexion: await estadoConexion(id) }));
export const POST = (req: NextRequest) => atender(req, async (id, cliente) => ({ clave: await crearClave(id, cliente) }));
export const DELETE = (req: NextRequest) => atender(req, async id => { await borrarClave(id); return { ok: true }; });
