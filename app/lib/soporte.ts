// app/lib/soporte.ts — tickets de soporte técnico (migration-221).
// Quién ve qué (lo hace el SERVIDOR; las pantallas solo lo dibujan):
//   · cualquier persona con sesión: sus propios tickets;
//   · el admin de una empresa-cliente: todos los de SU empresa (cliente_id);
//   · un admin de LICITANK (empresa 1): todos, de todas las empresas, y es quien responde como «soporte».
// Un ticket abierto sin poder entrar (formulario público de /ayuda) lleva un `token`: quien lo tiene lo sigue y responde sin cuenta.
// Las notas internas (interno = 1) NUNCA salen hacia quien abrió el ticket: se filtran en cada consulta, no en la pantalla.
import crypto from 'node:crypto';
import pool from '@/app/lib/db';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { enviarCorreoSoporte } from '@/app/lib/email';
import { ahoraChileSQL } from '@/app/lib/tz';

export const CATEGORIAS = { acceso: 'No puedo entrar', error: 'Algo falla', duda: 'Una duda de uso', mejora: 'Una mejora', facturacion: 'Plan o facturación', otro: 'Otro' } as const;
export const ESTADOS = { abierto: 'Recibido', en_curso: 'En curso', esperando_cliente: 'Esperando tu respuesta', resuelto: 'Resuelto', cerrado: 'Cerrado' } as const;
export type Categoria = keyof typeof CATEGORIAS;
export type EstadoTicket = keyof typeof ESTADOS;
export const PRIORIDADES = ['baja', 'normal', 'alta'] as const;

export const MIN_MENSAJE = 15, MAX_MENSAJE = 5000, MAX_ASUNTO = 200;

export interface TicketFila {
  id: number; cliente_id: number; usuario_id: number | null; contacto_nombre: string | null; contacto_email: string; categoria: string; asunto: string;
  estado: string; prioridad: string; asignado_a: number | null; origen: string; ultimo_mensaje_de: string; creado_en: string; actualizado_en: string; token?: string | null;
}
export interface Quien { id: number; rol: string; clienteId: number; esStaff?: boolean }

const limpiar = (s: unknown, max: number) => String(s ?? '').replace(/\u0000/g, '').trim().slice(0, max);
/** Fragmento SQL: empresa que se muestra al equipo. Un ticket sin sesión no está verificado: se muestra la empresa de la cuenta que tenga ese correo (si hay), nunca la que diga el texto. */
export const SQL_EMPRESA = `CASE WHEN t.origen = 'publico'
    THEN (SELECT c.nombre FROM usuarios uu JOIN clientes c ON c.id = uu.cliente_id WHERE uu.email COLLATE utf8mb4_general_ci = t.contacto_email COLLATE utf8mb4_general_ci LIMIT 1)
    ELSE (SELECT c.nombre FROM clientes c WHERE c.id = t.cliente_id) END`;
export const emailValido = (e: string) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e);

/** Valida y normaliza lo que escribió la persona. Devuelve el error en español o los datos limpios. */
export function validarTicket(b: { asunto?: unknown; mensaje?: unknown; categoria?: unknown }): { error: string } | { asunto: string; mensaje: string; categoria: Categoria } {
  const asunto = limpiar(b.asunto, MAX_ASUNTO), mensaje = limpiar(b.mensaje, MAX_MENSAJE);
  const categoria = (String(b.categoria) in CATEGORIAS ? String(b.categoria) : 'otro') as Categoria;
  if (asunto.length < 4) return { error: 'Escribe un asunto (al menos 4 letras)' };
  if (mensaje.length < MIN_MENSAJE) return { error: `Cuéntanos con más detalle (al menos ${MIN_MENSAJE} caracteres)` };
  return { asunto, mensaje, categoria };
}

/** ¿Esta persona puede ver el ticket? */
export function puedeVer(q: Quien, t: Pick<TicketFila, 'cliente_id' | 'usuario_id'>): boolean {
  if (q.esStaff) return true;
  if (t.usuario_id != null && Number(t.usuario_id) === Number(q.id)) return true;
  return q.rol === 'admin' && Number(t.cliente_id) === Number(q.clienteId);
}

export async function crearTicket(p: {
  clienteId: number; usuarioId: number | null; nombre: string | null; email: string; categoria: Categoria; asunto: string; mensaje: string;
  origen: 'app' | 'publico'; ip?: string | null; url?: string | null; adjuntoUrl?: string | null;
}): Promise<{ id: number; token: string | null }> {
  const token = p.origen === 'publico' ? crypto.randomBytes(16).toString('hex') : null;
  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `INSERT INTO soporte_tickets (cliente_id, usuario_id, contacto_nombre, contacto_email, categoria, asunto, origen, url_origen, ip, token, ultimo_mensaje_de, creado_en, actualizado_en)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cliente', ?, ?)`,
    [p.clienteId, p.usuarioId, p.nombre, p.email, p.categoria, p.asunto, p.origen, p.url ? limpiar(p.url, 500) : null, p.ip ?? null, token, ahora, ahora]);
  const id = Number((r as any).insertId);
  await pool.query(
    `INSERT INTO soporte_mensajes (ticket_id, autor_tipo, autor_id, autor_nombre, cuerpo, adjunto_url, creado_en) VALUES (?, 'cliente', ?, ?, ?, ?, ?)`,
    [id, p.usuarioId, p.nombre || p.email, p.mensaje, p.adjuntoUrl ?? null, ahora]);
  return { id, token };
}

/** Agrega un mensaje y mueve el estado: responde soporte → «esperando al cliente»; responde el cliente → vuelve a «abierto» (aunque estuviera resuelto o cerrado). */
export async function agregarMensaje(p: { ticketId: number; de: 'cliente' | 'soporte'; autorId: number | null; nombre: string | null; texto: string; interno?: boolean }): Promise<void> {
  const ahora = ahoraChileSQL();
  await pool.query(
    `INSERT INTO soporte_mensajes (ticket_id, autor_tipo, autor_id, autor_nombre, cuerpo, interno, creado_en) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [p.ticketId, p.de, p.autorId, p.nombre, limpiar(p.texto, MAX_MENSAJE), p.interno ? 1 : 0, ahora]);
  if (p.interno) return; // una nota interna no mueve nada
  if (p.de === 'soporte') {
    await pool.query(`UPDATE soporte_tickets SET ultimo_mensaje_de = 'soporte', estado = IF(estado IN ('resuelto','cerrado'), estado, 'esperando_cliente'), actualizado_en = ? WHERE id = ?`, [ahora, p.ticketId]);
  } else {
    await pool.query(`UPDATE soporte_tickets SET ultimo_mensaje_de = 'cliente', estado = 'abierto', cerrado_en = NULL, actualizado_en = ? WHERE id = ?`, [ahora, p.ticketId]);
  }
}

export async function cambiarEstado(ticketId: number, estado: EstadoTicket): Promise<void> {
  const ahora = ahoraChileSQL();
  await pool.query(`UPDATE soporte_tickets SET estado = ?, cerrado_en = IF(? IN ('resuelto','cerrado'), ?, NULL), actualizado_en = ? WHERE id = ?`, [estado, estado, ahora, ahora, ticketId]);
}

export async function mensajesDe(ticketId: number, incluirInternos: boolean) {
  const [rows] = await pool.query(
    `SELECT id, autor_tipo, autor_nombre, cuerpo, adjunto_url, interno, creado_en FROM soporte_mensajes WHERE ticket_id = ? ${incluirInternos ? '' : 'AND interno = 0'} ORDER BY id`, [ticketId]);
  return rows as Array<{ id: number; autor_tipo: string; autor_nombre: string | null; cuerpo: string; adjunto_url: string | null; interno: number; creado_en: string }>;
}

export async function ticketPorId(id: number): Promise<TicketFila | null> {
  const [rows] = await pool.query(`SELECT * FROM soporte_tickets WHERE id = ? LIMIT 1`, [id]);
  return (rows as TicketFila[])[0] || null;
}

// ── Avisos por correo (mejor esfuerzo: nunca rompen la acción) ────────────────
const baseUrl = () => (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
/** Destinatarios del equipo de LICITANK: SOPORTE_EMAIL si existe; si no, los admin activos de Grupo ICA. */
export async function correosDelEquipo(): Promise<string[]> {
  const fijo = (process.env.SOPORTE_EMAIL || '').split(',').map(s => s.trim()).filter(emailValido);
  if (fijo.length) return fijo;
  const [rows] = await pool.query(`SELECT email FROM usuarios WHERE cliente_id = ? AND rol = 'admin' AND activo = 1`, [CLIENTE_ICA]);
  return (rows as Array<{ email: string }>).map(r => r.email).filter(emailValido);
}

export async function avisarEquipo(t: { id: number; asunto: string; empresa?: string | null; quien: string }, texto: string, nuevo: boolean) {
  try {
    const to = await correosDelEquipo();
    if (!to.length) return;
    await enviarCorreoSoporte({
      to, asunto: `${nuevo ? 'Ticket nuevo' : 'Respuesta en ticket'} #${t.id} · ${t.asunto}`,
      titulo: nuevo ? `Ticket nuevo #${t.id}` : `Respondieron el ticket #${t.id}`,
      texto: `${t.quien}${t.empresa ? ` (${t.empresa})` : ''}:\n\n${texto.slice(0, 1200)}`,
      url: `${baseUrl()}/admin/soporte?ticket=${t.id}`, ctaLabel: 'Abrir en soporte',
    });
  } catch (e) { console.error('[soporte] aviso al equipo falló:', String(e)); }
}

export async function avisarCliente(t: TicketFila, texto: string) {
  try {
    const url = t.token ? `${baseUrl()}/ayuda/seguimiento?t=${t.token}` : `${baseUrl()}/soporte?ticket=${t.id}`;
    await enviarCorreoSoporte({
      to: t.contacto_email, asunto: `Respuesta a tu ticket #${t.id} · LICITANK`, titulo: 'Respondimos tu consulta',
      texto: `${texto.slice(0, 1500)}\n\nTicket #${t.id}: ${t.asunto}`, url, ctaLabel: 'Ver y responder',
    });
  } catch (e) { console.error('[soporte] aviso al cliente falló:', String(e)); }
}

// ── Quién es quién ────────────────────────────────────────────────────────────
import { NextRequest } from 'next/server';
import { getAuthedUser, permisosDeUsuario } from '@/app/lib/api-auth';

/** Equipo de soporte = gente de LICITANK (empresa 1) que es admin o tiene la casilla «soporte_tecnico». Se lee de la BD, no del navegador. */
export async function esEquipoSoporte(userId: number): Promise<boolean> {
  const [rows] = await pool.query('SELECT rol, cliente_id, es_superadmin FROM usuarios WHERE id = ? AND activo = 1 LIMIT 1', [userId]);
  const f = (rows as any[])[0];
  if (!f || Number(f.cliente_id) !== CLIENTE_ICA) return false;
  if (f.es_superadmin || f.rol === 'admin') return true;
  return !!(await permisosDeUsuario(userId, f.rol)).soporte_tecnico;
}

export async function quienEs(req: NextRequest): Promise<(Quien & { nombre: string | null; email: string; esStaff: boolean }) | null> {
  const u = await getAuthedUser(req);
  if (!u) return null;
  const [rows] = await pool.query('SELECT email, nombre, cliente_id, rol FROM usuarios WHERE id = ? AND activo = 1 LIMIT 1', [u.id]);
  const f = (rows as any[])[0];
  if (!f) return null;
  return { id: u.id, rol: f.rol, clienteId: Number(f.cliente_id), nombre: f.nombre, email: f.email, esStaff: await esEquipoSoporte(u.id) };
}

/** «Reportar error» (botón rojo) abre además un ticket «Algo falla» con la captura, para conversar y que cada respuesta llegue por correo. Nunca lanza. */
export async function abrirTicketDeReporte(p: {
  usuario: { id: number; nombre: string | null; email: string }; titulo: string; quePaso: string; queEsperaba: string; pasos: string | null;
  gravedad: string; url: string; imagenUrl: string | null; empresa?: (clienteId: number) => Promise<string | null>;
}): Promise<number | null> {
  try {
    const [[cu]] = await pool.query('SELECT cliente_id FROM usuarios WHERE id = ?', [p.usuario.id]) as any;
    const clienteId = Number(cu?.cliente_id ?? CLIENTE_ICA);
    const texto = [`Qué pasó: ${p.quePaso}`, `Qué esperaba: ${p.queEsperaba}`, p.pasos ? `Qué estaba haciendo: ${p.pasos}` : '', `Gravedad: ${p.gravedad}`, p.url ? `Pantalla: ${p.url}` : ''].filter(Boolean).join('\n\n');
    const { id } = await crearTicket({
      clienteId, usuarioId: p.usuario.id, nombre: p.usuario.nombre, email: p.usuario.email, categoria: 'error', asunto: p.titulo.slice(0, MAX_ASUNTO),
      mensaje: texto, origen: 'app', url: p.url, adjuntoUrl: p.imagenUrl,
    });
    void avisarEquipo({ id, asunto: p.titulo, empresa: clienteId === CLIENTE_ICA || !p.empresa ? null : await p.empresa(clienteId), quien: p.usuario.nombre || p.usuario.email }, texto.slice(0, 900), true);
    return id;
  } catch (e) { console.error('[soporte] no se pudo abrir el ticket del reporte:', String(e)); return null; }
}
