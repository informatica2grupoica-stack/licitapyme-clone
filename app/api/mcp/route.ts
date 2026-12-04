// app/api/mcp/route.ts
// Conector de Claude (MCP). La persona lo agrega en claude.ai con su clave personal en la cabecera x-api-key.
// Ruta pública en proxy.ts: aquí se exige la clave en cada llamada.
import { NextRequest, NextResponse } from 'next/server';
import { permitido } from '@/app/lib/api-auth';
import { usuarioDeClave } from '@/app/lib/claude-conexion';
import { atenderMcp } from '@/app/lib/mcp-protocolo';
import { herramientasDe } from '@/app/lib/anexos-claude-mcp';
import { INSTRUCCIONES } from '@/app/lib/anexos-claude-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const clave = req.headers.get('x-api-key') ?? req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const usuario = await usuarioDeClave(clave.trim());
  if (!usuario) return NextResponse.json({ error: 'Clave de LICITANK no válida' }, { status: 401 });
  if (!(await permitido(`mcp:${usuario.id}`, 120, 60))) return NextResponse.json({ error: 'Demasiadas llamadas' }, { status: 429 });
  const respuesta = await atenderMcp(await req.json().catch(() => null), herramientasDe(usuario), INSTRUCCIONES);
  return respuesta ? NextResponse.json(respuesta) : new NextResponse(null, { status: 202 });
}

// Sin flujo desde el servidor ni sesiones que cerrar.
export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}
