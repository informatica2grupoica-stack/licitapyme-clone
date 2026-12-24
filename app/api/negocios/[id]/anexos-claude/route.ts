// app/api/negocios/[id]/anexos-claude/route.ts
// GET → lo que muestra Pre-postulación sobre los anexos hechos con Claude: código, borradores y el pedido.
// POST → {conApi} genera los anexos en el servidor (migration-228); sin eso, los pide para que un administrador los haga
// desde su Claude (migration-227).
import { NextRequest, NextResponse, after } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { getAuthedUser, puedeVerLicitacion, tienePermiso } from '@/app/lib/api-auth';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { entrar, error, type Ctx } from '@/app/lib/anexos-claude-entrar';
import { borradoresDeClaude } from '@/app/lib/anexos-claude';
import { pedirAnexos, ultimoPedido } from '@/app/lib/claude-pedidos';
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
    borradores: await borradoresDeClaude(e.codigo), pedido: await ultimoPedido(e.clienteId, e.negocioId),
    generacion: await generacionPara(e), hayApi: hayLlave(),
  });
}

/** Pedir los anexos: queda pendiente hasta que un administrador lo apruebe desde su Claude. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  if (!e.tieneEmpresa) return error('Elige primero la empresa que postula.', 400);
  const body = await req.json().catch(() => ({}));
  // «Generar con Claude»: los hace el servidor con la API, sin esperar aprobación. Responde de inmediato y sigue solo.
  if (body.conApi === true) {
    if (!hayLlave()) return error('Falta configurar ANTHROPIC_API_KEY en el servidor.', 503);
    const id = await crearGeneracion(e.clienteId, e.negocioId, e.usuario.id);
    if (!id) return error('Ya se están generando los anexos de este negocio.', 409);
    after(() => generarAnexos(
      { id: e.usuario.id, rol: e.usuario.rol, clienteId: e.clienteId },
      { id, codigo: e.codigo, firmar: body.firmar === true, nota: String(body.nota ?? '').trim().slice(0, 500) },
    ));
    return NextResponse.json({ generacion: await generacionPara(e) });
  }
  await pedirAnexos(e.clienteId, e.negocioId, e.usuario.id, body.firmar === true, String(body.nota ?? ''));
  return NextResponse.json({ pedido: await ultimoPedido(e.clienteId, e.negocioId) });
}
