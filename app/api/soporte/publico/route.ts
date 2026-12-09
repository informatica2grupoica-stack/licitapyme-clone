// app/api/soporte/publico/route.ts — soporte para quien NO puede entrar (olvidó la clave y no le llega el correo, cuenta bloqueada…).
//   POST { nombre, email, categoria?, asunto, mensaje, web? } → abre un ticket sin cuenta y devuelve el enlace de seguimiento.
//   GET  ?t=<token>            → el ticket y su conversación (sin notas internas).
//   POST { t, texto }          → responde con el enlace de seguimiento.
// Público (proxy.ts). Defensas: reCAPTCHA (si hay claves; solo al abrir un ticket nuevo), campo trampa `web`, tope por IP y por correo por hora, y el ticket queda SIEMPRE en la bandeja de LICITANK:
// quien escribe aquí no está verificado, así que nunca aparece en la bandeja de una empresa-cliente (nadie puede colar texto a su admin).
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { ipDeRequest } from '@/app/lib/login-rate-limit';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { validarTicket, emailValido, crearTicket, agregarMensaje, mensajesDe, avisarEquipo, MAX_MENSAJE, ESTADOS } from '@/app/lib/soporte';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { verificarRecaptcha } from '@/app/lib/recaptcha';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TOPE_IP_HORA = 6, TOPE_EMAIL_HORA = 3, TOPE_RESPUESTAS_HORA = 20;
const tokenValido = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f]{32}$/.test(t);

async function porToken(t: string) {
  const [rows] = await pool.query(
    `SELECT id, cliente_id, contacto_nombre, contacto_email, categoria, asunto, estado, ultimo_mensaje_de, creado_en, actualizado_en, token FROM soporte_tickets WHERE token = ? LIMIT 1`, [t]);
  return (rows as any[])[0] || null;
}

export async function GET(req: NextRequest) {
  const t = req.nextUrl.searchParams.get('t');
  if (!tokenValido(t)) return NextResponse.json({ error: 'Enlace no válido' }, { status: 404 });
  try {
    const tk = await porToken(t);
    if (!tk) return NextResponse.json({ error: 'Enlace no válido' }, { status: 404 });
    const { token: _t, cliente_id: _c, ...ticket } = tk;
    return NextResponse.json({ success: true, ticket: { ...ticket, estado_texto: (ESTADOS as Record<string, string>)[tk.estado] }, mensajes: await mensajesDe(tk.id, false) });
  } catch (e) { return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo cargar.') }, { status: 500 }); }
}

export async function POST(req: NextRequest) {
  try {
    const b = await req.json().catch(() => ({}));
    const ip = ipDeRequest(req);

    // Responder a un ticket existente con su enlace.
    if (b.t !== undefined) {
      if (!tokenValido(b.t)) return NextResponse.json({ error: 'Enlace no válido' }, { status: 404 });
      const tk = await porToken(b.t);
      if (!tk) return NextResponse.json({ error: 'Enlace no válido' }, { status: 404 });
      const texto = String(b.texto ?? '').trim();
      if (texto.length < 2) return NextResponse.json({ error: 'Escribe tu respuesta' }, { status: 400 });
      if (texto.length > MAX_MENSAJE) return NextResponse.json({ error: `Máximo ${MAX_MENSAJE} caracteres` }, { status: 400 });
      const [[r]] = await pool.query(`SELECT COUNT(*) AS n FROM soporte_mensajes WHERE ticket_id = ? AND autor_tipo = 'cliente' AND creado_en > (NOW() - INTERVAL 1 HOUR)`, [tk.id]) as any;
      if (Number(r.n) >= TOPE_RESPUESTAS_HORA) return NextResponse.json({ error: 'Demasiados mensajes seguidos. Espera un rato.' }, { status: 429 });
      await agregarMensaje({ ticketId: tk.id, de: 'cliente', autorId: null, nombre: tk.contacto_nombre || tk.contacto_email, texto });
      void avisarEquipo({ id: tk.id, asunto: tk.asunto, quien: tk.contacto_nombre || tk.contacto_email }, texto, false);
      return NextResponse.json({ success: true });
    }

    // Ticket nuevo. El campo trampa lo llenan los robots: se responde «bien» sin guardar nada.
    if (b.web) return NextResponse.json({ success: true, seguimiento: null });
    const email = String(b.email ?? '').toLowerCase().trim();
    if (!emailValido(email)) return NextResponse.json({ error: 'Escribe un correo válido para poder responderte' }, { status: 400 });
    const nombre = String(b.nombre ?? '').trim().slice(0, 120) || null;
    const v = validarTicket(b);
    if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 });
    const cap = await verificarRecaptcha(b.captcha, ip);
    if (!cap.ok) return NextResponse.json({ error: cap.motivo === 'falta' ? 'Marca «No soy un robot» antes de enviar.' : 'No pudimos verificar que eres una persona. Marca la casilla de nuevo e inténtalo otra vez.', captcha: true }, { status: 400 });

    const [[a]] = await pool.query(
      `SELECT SUM(ip = ?) AS por_ip, SUM(contacto_email = ?) AS por_email FROM soporte_tickets WHERE origen = 'publico' AND creado_en > (NOW() - INTERVAL 1 HOUR)`, [ip, email]) as any;
    if (Number(a.por_ip || 0) >= TOPE_IP_HORA || Number(a.por_email || 0) >= TOPE_EMAIL_HORA)
      return NextResponse.json({ error: 'Ya recibimos varias solicitudes tuyas. Te responderemos al correo; si es urgente, espera un rato antes de escribir de nuevo.' }, { status: 429 });

    const { id, token } = await crearTicket({ clienteId: CLIENTE_ICA, usuarioId: null, nombre, email, categoria: v.categoria, asunto: v.asunto, mensaje: v.mensaje, origen: 'publico', ip });
    void avisarEquipo({ id, asunto: v.asunto, quien: `${nombre || email} <${email}> (sin sesión)` }, v.mensaje, true);
    const base = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
    return NextResponse.json({ success: true, id, seguimiento: `${base}/ayuda/seguimiento?t=${token}`, ruta: `/ayuda/seguimiento?t=${token}` });
  } catch (e) { return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo enviar tu solicitud.') }, { status: 500 }); }
}
