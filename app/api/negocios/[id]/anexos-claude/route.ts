// app/api/negocios/[id]/anexos-claude/route.ts
// GET → lo que muestra Pre-postulación sobre los anexos hechos con Claude: código a pedirle y borradores.
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { getAuthedUser, puedeVerLicitacion, tienePermiso } from '@/app/lib/api-auth';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { borradoresDeClaude } from '@/app/lib/anexos-claude';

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
  return { codigo: negocio.licitacion_codigo as string, tieneEmpresa: !!negocio.empresa_id };
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  return NextResponse.json({ ...e, borradores: await borradoresDeClaude(e.codigo) });
}
