// app/api/chat-proyecto/recuerdos/route.ts
// Lo que el equipo le enseña al asistente. Permiso `chat_licitacion`; un externo no lo ve ni enseña (es de toda la empresa).
//   GET    → { disponible, recuerdos }   ·   POST { texto, negocioId } → guarda lo que la persona confirmó   ·   DELETE ?id=
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { getAuthedUser, puedeChatearLicitacion, tienePermiso } from '@/app/lib/api-auth';
import { asistenteActivo } from '@/app/lib/asistente-licitacion';
import { borrarRecuerdo, guardarRecuerdo, recuerdosDe, recuerdoValido, sinOrigenAjeno } from '@/app/lib/asistente-recuerdos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const falla = (error: string, status: number) => NextResponse.json({ error }, { status });

async function persona(req: NextRequest) {
  const u = await getAuthedUser(req);
  if (!u?.clienteId) return falla('No autenticado', 401);
  if (u.rol === 'externo' || !(await tienePermiso(req, 'chat_licitacion'))) return falla('No tienes permiso para esto.', 403);
  return { id: u.id, rol: u.rol, clienteId: u.clienteId };
}

export async function GET(req: NextRequest) {
  const u = await persona(req);
  if (u instanceof NextResponse) return u;
  const rs = asistenteActivo() ? await recuerdosDe(u.clienteId) : null;   // apagado, nadie los usa: el botón no aparece
  return NextResponse.json({
    disponible: rs !== null,
    recuerdos: sinOrigenAjeno(rs ?? [], u).map(({ porId, ...r }) => ({ ...r, puedeBorrar: u.rol === 'admin' || porId === u.id })),
  });
}

export async function POST(req: NextRequest) {
  const u = await persona(req);
  if (u instanceof NextResponse) return u;
  const body = await req.json().catch(() => ({}));
  const texto = String(body.texto ?? '').replace(/\s+/g, ' ').trim();
  if (!recuerdoValido(texto)) return falla('Tiene que ser una frase de 10 a 300 letras, sin montos ni datos bancarios.', 400);
  const [[n]] = await pool.query<RowDataPacket[]>('SELECT licitacion_codigo FROM negocios WHERE id = ? AND COALESCE(cliente_id, 1) = ? LIMIT 1', [Number(body.negocioId) || 0, u.clienteId]);
  if (!n || !(await puedeChatearLicitacion(req, n.licitacion_codigo))) return falla('No se encontró la licitación.', 404);
  await guardarRecuerdo(u.clienteId, u.id, n.licitacion_codigo, texto);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const u = await persona(req);
  if (u instanceof NextResponse) return u;
  if (!(await borrarRecuerdo(u.clienteId, u, Number(req.nextUrl.searchParams.get('id')) || 0))) return falla('Solo lo puede borrar quien lo enseñó o un administrador.', 404);
  return NextResponse.json({ ok: true });
}
