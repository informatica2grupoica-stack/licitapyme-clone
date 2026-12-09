// app/api/soporte/tickets/route.ts — tickets de soporte de quien tiene sesión.
//   GET  ?alcance=mios|empresa|todos [&estado=abiertos|cerrados|<estado>] [&q=texto]  (+ ?resumen=1 → solo contadores para el menú)
//   POST { asunto, mensaje, categoria, url? } → abre un ticket a nombre de quien tiene la sesión, en SU empresa.
// Todo se acota en el servidor: «empresa» solo para el admin de la empresa, «todos» solo para el equipo de LICITANK.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { ipDeRequest } from '@/app/lib/login-rate-limit';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { quienEs, validarTicket, crearTicket, avisarEquipo, SQL_EMPRESA } from '@/app/lib/soporte';
import { fichaCliente } from '@/app/lib/tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const q = await quienEs(req);
  if (!q) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  try {
    const p = req.nextUrl.searchParams;
    const alcance = p.get('alcance') || 'mios';
    if (alcance === 'todos' && !q.esStaff) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });
    if (alcance === 'empresa' && q.rol !== 'admin') return NextResponse.json({ error: 'Solo el admin de la empresa' }, { status: 403 });

    const donde: string[] = []; const vals: unknown[] = [];
    if (alcance === 'todos') {
      // El equipo ve todas las empresas, pero puede acotar a una (?cliente=<id>): cada empresa-cliente queda separada de las demás.
      const c = Number(p.get('cliente')); if (c > 0) { donde.push('t.cliente_id = ?'); vals.push(c); }
    }
    else if (alcance === 'empresa') { donde.push('t.cliente_id = ?'); vals.push(q.clienteId); }
    else { donde.push('t.usuario_id = ?'); vals.push(q.id); }

    if (p.get('resumen')) {
      const [[r]] = await pool.query(
        `SELECT COUNT(*) AS n, SUM(t.ultimo_mensaje_de = 'cliente') AS sin_responder FROM soporte_tickets t
         WHERE ${[...donde, `t.estado IN ('abierto','en_curso','esperando_cliente')`].join(' AND ')}`, vals) as any;
      // Para el cliente lo que importa es «te respondieron»; para el equipo, «esperan respuesta nuestra».
      const [[c]] = await pool.query(
        `SELECT COUNT(*) AS n FROM soporte_tickets t WHERE ${[...donde, `t.estado = 'esperando_cliente'`].join(' AND ')}`, vals) as any;
      return NextResponse.json({ success: true, abiertos: Number(r.n || 0), sinResponder: Number(r.sin_responder || 0), esperandoRespuesta: Number(c.n || 0) });
    }

    const estado = p.get('estado');
    if (estado === 'abiertos') donde.push(`t.estado IN ('abierto','en_curso','esperando_cliente')`);
    else if (estado === 'cerrados') donde.push(`t.estado IN ('resuelto','cerrado')`);
    else if (estado) { donde.push('t.estado = ?'); vals.push(estado); }
    const texto = (p.get('q') || '').trim().slice(0, 80);
    if (texto) { donde.push('(t.asunto LIKE ? OR t.contacto_email LIKE ? OR t.contacto_nombre LIKE ? OR t.id = ?)'); const l = `%${texto}%`; vals.push(l, l, l, Number(texto) || 0); }

    const [rows] = await pool.query(
      `SELECT t.id, t.cliente_id, t.usuario_id, t.contacto_nombre, t.contacto_email, t.categoria, t.asunto, t.estado, t.prioridad, t.asignado_a, t.origen,
              t.ultimo_mensaje_de, t.creado_en, t.actualizado_en,
              ${SQL_EMPRESA} AS empresa
       FROM soporte_tickets t ${donde.length ? 'WHERE ' + donde.join(' AND ') : ''}
       ORDER BY FIELD(t.estado, 'abierto', 'en_curso', 'esperando_cliente', 'resuelto', 'cerrado'), t.actualizado_en DESC LIMIT 300`, vals);
    // Empresas con tickets (para el filtro del equipo), con cuántos tickets abiertos tiene cada una.
    let empresas: unknown[] | undefined;
    if (alcance === 'todos') {
      const [e] = await pool.query(
        `SELECT t.cliente_id AS id, COALESCE(c.nombre, CONCAT('Empresa ', t.cliente_id)) AS nombre, SUM(t.estado IN ('abierto','en_curso','esperando_cliente')) AS abiertos
         FROM soporte_tickets t LEFT JOIN clientes c ON c.id = t.cliente_id GROUP BY t.cliente_id, c.nombre ORDER BY nombre`);
      empresas = (e as any[]).map(x => ({ id: Number(x.id), nombre: x.nombre, abiertos: Number(x.abiertos || 0) }));
    }
    return NextResponse.json({ success: true, tickets: rows, empresas, puedeVerEmpresa: q.rol === 'admin', esEquipo: q.esStaff });
  } catch (e) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudieron cargar los tickets.') }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const q = await quienEs(req);
  if (!q) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  try {
    const b = await req.json().catch(() => ({}));
    const v = validarTicket(b);
    if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 });
    // Freno de abuso: 10 tickets por persona por hora.
    const [[r]] = await pool.query(`SELECT COUNT(*) AS n FROM soporte_tickets WHERE usuario_id = ? AND creado_en > (NOW() - INTERVAL 1 HOUR)`, [q.id]) as any;
    if (Number(r.n) >= 10) return NextResponse.json({ error: 'Abriste muchos tickets seguidos. Espera un rato o responde en los que ya tienes.' }, { status: 429 });

    const { id } = await crearTicket({
      clienteId: q.clienteId, usuarioId: q.id, nombre: q.nombre, email: q.email, categoria: v.categoria, asunto: v.asunto, mensaje: v.mensaje,
      origen: 'app', ip: ipDeRequest(req), url: typeof b.url === 'string' ? b.url : null,
    });
    const empresa = q.clienteId === 1 ? null : (await fichaCliente(q.clienteId)).nombre;
    void avisarEquipo({ id, asunto: v.asunto, empresa, quien: q.nombre || q.email }, v.mensaje, true);
    return NextResponse.json({ success: true, id });
  } catch (e) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo abrir el ticket.') }, { status: 500 });
  }
}
