// app/api/negocios/[id]/anexos-claude/route.ts
// GET → lo que muestra Pre-postulación sobre los anexos hechos con Claude: código, borradores y la última corrida.
// POST → genera los anexos en el servidor con la API (migration-228). Solo administradores (decisión del dueño, 2026-12-24).
import { NextRequest, NextResponse, after } from 'next/server';
import { entrar, error, type Ctx } from '@/app/lib/anexos-claude-entrar';
import { borradoresDeClaude } from '@/app/lib/anexos-claude';
import { crearGeneracion, generarAnexos, hayLlave, ultimaGeneracion } from '@/app/lib/anexos-claude-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** El costo de IA solo viaja al navegador de un admin. */
async function generacionPara(e: { usuario: { rol: string }; clienteId: number; negocioId: number }) {
  const g = await ultimaGeneracion(e.clienteId, e.negocioId);
  return g && e.usuario.rol !== 'admin' ? { ...g, costoUsd: undefined } : g;
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  return NextResponse.json({
    codigo: e.codigo, tieneEmpresa: e.tieneEmpresa, esAdmin: e.usuario.rol === 'admin',
    borradores: await borradoresDeClaude(e.codigo),
    generacion: await generacionPara(e), hayApi: hayLlave(),
  });
}

/** «Generar con Claude»: los hace el servidor con la API. Responde de inmediato y sigue solo. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  if (e.usuario.rol !== 'admin') return error('Solo un administrador puede generar anexos con Claude.', 403);
  if (!e.tieneEmpresa) return error('Elige primero la empresa que postula.', 400);
  if (!hayLlave()) return error('Falta configurar ANTHROPIC_API_KEY en el servidor.', 503);
  const body = await req.json().catch(() => ({}));
  const id = await crearGeneracion(e.clienteId, e.negocioId, e.usuario.id);
  if (!id) return error('Ya se están generando los anexos de este negocio.', 409);
  after(() => generarAnexos(
    { id: e.usuario.id, rol: e.usuario.rol, clienteId: e.clienteId },
    { id, codigo: e.codigo, firmar: body.firmar === true, nota: String(body.nota ?? '').trim().slice(0, 500) },
  ));
  return NextResponse.json({ generacion: await generacionPara(e) });
}
