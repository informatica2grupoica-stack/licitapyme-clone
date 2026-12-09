// app/api/soporte/tickets/[id]/route.ts — un ticket con su conversación.
//   GET   → ticket + mensajes (las notas internas solo las ve el equipo de LICITANK)
//   POST  { texto, interno? } → responde. El equipo responde como «soporte»; el resto como «cliente» (y reabre el ticket).
//   PATCH { estado?, prioridad?, asignado_a? } → el equipo cambia todo; quien lo abrió (o el admin de su empresa) solo puede cerrarlo o reabrirlo.
// Un ticket ajeno responde «no encontrado», igual que uno que no existe.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { fichaCliente } from '@/app/lib/tenant';
import {
  quienEs, ticketPorId, puedeVer, mensajesDe, agregarMensaje, cambiarEstado, avisarEquipo, avisarCliente, SQL_EMPRESA, ESTADOS, PRIORIDADES, MIN_MENSAJE, MAX_MENSAJE, type EstadoTicket,
} from '@/app/lib/soporte';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noEncontrado = () => NextResponse.json({ error: 'No encontrado' }, { status: 404 });

async function cargar(req: NextRequest, idTxt: string) {
  const q = await quienEs(req);
  if (!q) return { r: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const id = Number(idTxt);
  const t = Number.isInteger(id) && id > 0 ? await ticketPorId(id) : null;
  if (!t || !puedeVer(q, t)) return { r: noEncontrado() };
  return { q, t };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const c = await cargar(req, (await params).id);
  if (c.r) return c.r;
  try {
    const { token: _token, ip: _ip, ...ticket } = c.t as any; // el enlace de seguimiento y la IP no salen nunca por esta vía
    const [[e]] = await pool.query(`SELECT ${SQL_EMPRESA} AS empresa FROM soporte_tickets t WHERE t.id = ?`, [c.t.id]) as any;
    const empresa = e?.empresa || null;
    return NextResponse.json({ success: true, ticket: { ...ticket, empresa }, mensajes: await mensajesDe(c.t.id, c.q.esStaff), esEquipo: c.q.esStaff });
  } catch (e) { return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo cargar el ticket.') }, { status: 500 }); }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const c = await cargar(req, (await params).id);
  if (c.r) return c.r;
  try {
    const b = await req.json().catch(() => ({}));
    const texto = String(b.texto ?? '').trim();
    if (texto.length < 2) return NextResponse.json({ error: 'Escribe tu respuesta' }, { status: 400 });
    if (texto.length > MAX_MENSAJE) return NextResponse.json({ error: `Máximo ${MAX_MENSAJE} caracteres` }, { status: 400 });
    const staff = c.q.esStaff;
    const interno = staff && b.interno === true;
    await agregarMensaje({ ticketId: c.t.id, de: staff ? 'soporte' : 'cliente', autorId: c.q.id, nombre: c.q.nombre || c.q.email, texto, interno });
    if (!interno) {
      if (staff) void avisarCliente(c.t, texto);
      else void avisarEquipo({ id: c.t.id, asunto: c.t.asunto, empresa: c.t.cliente_id === 1 ? null : (await fichaCliente(c.t.cliente_id)).nombre, quien: c.q.nombre || c.q.email }, texto, false);
    }
    return NextResponse.json({ success: true });
  } catch (e) { return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo enviar.') }, { status: 500 }); }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const c = await cargar(req, (await params).id);
  if (c.r) return c.r;
  try {
    const b = await req.json().catch(() => ({}));
    if (b.estado !== undefined) {
      if (!(b.estado in ESTADOS)) return NextResponse.json({ error: 'Estado no válido' }, { status: 400 });
      if (!c.q.esStaff && !['cerrado', 'abierto'].includes(b.estado)) return NextResponse.json({ error: 'Solo puedes cerrar o reabrir tu ticket' }, { status: 403 });
      await cambiarEstado(c.t.id, b.estado as EstadoTicket);
    }
    if (b.prioridad !== undefined || b.asignado_a !== undefined) {
      if (!c.q.esStaff) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });
      if (b.prioridad !== undefined) {
        if (!(PRIORIDADES as readonly string[]).includes(b.prioridad)) return NextResponse.json({ error: 'Prioridad no válida' }, { status: 400 });
        await pool.query('UPDATE soporte_tickets SET prioridad = ? WHERE id = ?', [b.prioridad, c.t.id]);
      }
      if (b.asignado_a !== undefined) {
        const a = b.asignado_a === null ? null : Number(b.asignado_a);
        if (a !== null) { // solo se puede asignar a alguien del equipo de LICITANK
          const [ok] = await pool.query('SELECT id FROM usuarios WHERE id = ? AND cliente_id = 1 AND activo = 1', [a]);
          if (!(ok as any[]).length) return NextResponse.json({ error: 'Esa persona no es del equipo de soporte' }, { status: 400 });
        }
        await pool.query('UPDATE soporte_tickets SET asignado_a = ? WHERE id = ?', [a, c.t.id]);
      }
    }
    return NextResponse.json({ success: true });
  } catch (e) { return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo actualizar.') }, { status: 500 }); }
}
