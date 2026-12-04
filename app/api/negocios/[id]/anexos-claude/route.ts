// app/api/negocios/[id]/anexos-claude/route.ts
// GET → lo que muestra Pre-postulación sobre los anexos hechos con Claude: código a pedirle, borradores y memoria.
// POST {texto, alcance} agrega una nota · PATCH {id} aprueba una propuesta de Claude · DELETE ?id= la quita.
// PUT {guia} guarda la guía de llenado de la empresa que postula.
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { getAuthedUser, puedeVerLicitacion, tienePermiso } from '@/app/lib/api-auth';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { borradoresDeClaude } from '@/app/lib/anexos-claude';
import { notasDe, crearNota, aprobarNota, borrarNota } from '@/app/lib/claude-notas';
import { documentosDeEmpresa, guiaDe, guardarGuia } from '@/app/lib/claude-empresa';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
const error = (mensaje: string, status: number) => NextResponse.json({ error: mensaje }, { status });

async function entrar(req: NextRequest, ctx: Ctx) {
  const usuario = await getAuthedUser(req);
  if (!usuario) return error('No autenticado', 401);
  // Solo Grupo ICA: las funciones de anexos todavía no separan por cliente.
  if (usuario.clienteId !== CLIENTE_ICA) return error('No disponible', 404);
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT licitacion_codigo, empresa_id FROM negocios WHERE id = ? AND cliente_id = ? AND activo = TRUE LIMIT 1',
    [Number((await ctx.params).id), usuario.clienteId],
  );
  const negocio = rows[0];
  if (!negocio) return error('Negocio no encontrado', 404);
  if (!(await puedeVerLicitacion(req, negocio.licitacion_codigo)) || !(await tienePermiso(req, 'anexos'))) {
    return error('Requiere el permiso «Anexos».', 403);
  }
  return {
    usuarioId: usuario.id,
    donde: { clienteId: usuario.clienteId, codigo: negocio.licitacion_codigo as string, empresaId: negocio.empresa_id as number | null },
  };
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  const { clienteId, empresaId } = e.donde;
  const empresa = empresaId
    ? { guia: await guiaDe(clienteId, empresaId), documentos: (await documentosDeEmpresa(clienteId, empresaId)).length }
    : null;
  return NextResponse.json({
    codigo: e.donde.codigo, tieneEmpresa: !!empresaId, empresa,
    borradores: await borradoresDeClaude(e.donde.codigo), notas: await notasDe(e.donde),
  });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  const cuerpo = await req.json().catch(() => null);
  const motivo = await crearNota(e.donde, e.usuarioId, cuerpo?.texto, cuerpo?.alcance, false);
  return motivo ? error(motivo, 400) : NextResponse.json({ ok: true });
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  if (!e.donde.empresaId) return error('Falta elegir la empresa que postula.', 400);
  const cuerpo = await req.json().catch(() => null);
  const motivo = await guardarGuia(e.donde.clienteId, e.donde.empresaId, e.usuarioId, cuerpo?.guia);
  return motivo ? error(motivo, 400) : NextResponse.json({ ok: true });
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  const cuerpo = await req.json().catch(() => null);
  return (await aprobarNota(e.donde, Number(cuerpo?.id), e.usuarioId)) ? NextResponse.json({ ok: true }) : error('Nota no encontrada', 404);
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  return (await borrarNota(e.donde, Number(req.nextUrl.searchParams.get('id')))) ? NextResponse.json({ ok: true }) : error('Nota no encontrada', 404);
}
