// app/api/negocios/[id]/anexos-claude/route.ts
// GET → lo que muestra Pre-postulación sobre los anexos hechos con Claude: código a pedirle y borradores guardados.
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { getAuthedUser, puedeVerLicitacion, tienePermiso } from '@/app/lib/api-auth';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { borradoresDeClaude } from '@/app/lib/anexos-claude';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const usuario = await getAuthedUser(req);
  if (!usuario) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  // Solo Grupo ICA: las funciones de anexos todavía no separan por cliente.
  if (usuario.clienteId !== CLIENTE_ICA) return NextResponse.json({ error: 'No disponible' }, { status: 404 });
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT licitacion_codigo, empresa_id FROM negocios WHERE id = ? AND cliente_id = ? AND activo = TRUE LIMIT 1',
    [Number((await ctx.params).id), usuario.clienteId],
  );
  const negocio = rows[0];
  if (!negocio) return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 });
  if (!(await puedeVerLicitacion(req, negocio.licitacion_codigo)) || !(await tienePermiso(req, 'anexos'))) {
    return NextResponse.json({ error: 'Requiere el permiso «Anexos».' }, { status: 403 });
  }
  return NextResponse.json({
    codigo: negocio.licitacion_codigo, tieneEmpresa: !!negocio.empresa_id, borradores: await borradoresDeClaude(negocio.licitacion_codigo),
  });
}
