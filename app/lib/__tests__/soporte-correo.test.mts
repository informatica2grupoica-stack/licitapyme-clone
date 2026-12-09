// Correo y chat de los tickets contra la BD local y un SMTP falso que se LEE: la respuesta del equipo le llega al cliente (con el texto y
// el enlace correcto), la del cliente llega al equipo, y el botón «Reportar error» abre un ticket con su captura.
import './_bd-local.mts';
import net from 'node:net';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import poolMod from '../db';
const pool: any = (poolMod as any).query ? poolMod : (poolMod as any).default;
import { crearToken } from '../auth';

const buzon: Array<{ to: string; texto: string }> = [];

/** Quoted-printable → texto (nodemailer codifica acentos como =XX y corta líneas largas con «=» al final). */
function qp(t: string): string {
  const x = t.split('=\r\n').join('');
  const bytes: number[] = [];
  for (let i = 0; i < x.length; i++) {
    const hex = x.slice(i + 1, i + 3);
    if (x[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) { bytes.push(parseInt(hex, 16)); i += 2; } else bytes.push(...Buffer.from(x[i]));
  }
  return Buffer.from(bytes).toString('utf8');
}

const conexiones = new Set<net.Socket>();
const smtp = net.createServer(sock => {
  conexiones.add(sock); sock.on('close', () => conexiones.delete(sock));
  let datos = false, buf = '', para: string[] = [];
  const w = (s: string) => sock.write(s + '\r\n');
  w('220 sink');
  sock.on('data', d => {
    buf += d.toString('utf8');
    if (datos) {
      if (buf.endsWith('\r\n.\r\n')) { datos = false; for (const t of para) buzon.push({ to: t, texto: qp(buf) }); buf = ''; para = []; w('250 ok'); }
      return;
    }
    let i: number;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^EHLO/i.test(l)) { w('250-sink'); w('250 AUTH PLAIN LOGIN'); } else if (/^AUTH/i.test(l)) w('235 ok');
      else if (/^RCPT/i.test(l)) { para.push((l.match(/<([^>]+)>/) || [])[1] || ''); w('250 ok'); }
      else if (/^DATA/i.test(l)) { datos = true; w('354 sigue'); buf = ''; break; }
      else if (/^QUIT/i.test(l)) { w('221 chao'); sock.end(); } else w('250 ok');
    }
  });
});

const EMP = 9920;
const M = { staff: 'staff@correo-test.invalid', cliente: 'cliente@correo-test.invalid' };
const ids: Record<string, number> = {};
let vivo = true, ticket: any, publico: any, abrirDeReporte: any;

before(async () => {
  try { await pool.query('SELECT adjunto_url FROM soporte_mensajes LIMIT 1'); } catch { vivo = false; return; }
  await new Promise<void>(r => smtp.listen(0, '127.0.0.1', () => r()));
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String((smtp.address() as net.AddressInfo).port), SMTP_SECURE: 'false', SMTP_USER: 'u', SMTP_PASS: 'p',
    SMTP_FROM: 'LICITANK <no-responder@licitank.test>', SOPORTE_EMAIL: 'equipo@correo-test.invalid', NEXT_PUBLIC_APP_URL: 'https://app.licitank.test',
  });
  ticket = await import('../../api/soporte/tickets/[id]/route');
  publico = await import('../../api/soporte/publico/route');
  abrirDeReporte = (await import('../soporte')).abrirTicketDeReporte;
  await limpiar();
  await pool.query(`INSERT INTO clientes (id, nombre, rut, activo, plan, estado) VALUES (?, 'Empresa correo prueba', '9920-K', 1, 'BASICO', 'ACTIVO')`, [EMP]);
  for (const [k, cid] of [['staff', 1], ['cliente', EMP]] as const) {
    const [r] = await pool.query(
      `INSERT INTO usuarios (email, password_hash, nombre, rol, cliente_id, activo) VALUES (?, 'x', ?, ?, ?, 1)`,
      [M[k], k === 'staff' ? 'Equipo Soporte' : 'Clienta Prueba', k === 'staff' ? 'admin' : 'usuario', cid]);
    ids[k] = (r as any).insertId;
  }
});
async function limpiar() {
  await pool.query(`DELETE m FROM soporte_mensajes m JOIN soporte_tickets t ON t.id = m.ticket_id WHERE t.contacto_email LIKE '%@correo-test.invalid'`);
  await pool.query(`DELETE FROM soporte_tickets WHERE contacto_email LIKE '%@correo-test.invalid'`);
  await pool.query(`DELETE FROM usuarios WHERE email LIKE '%@correo-test.invalid'`);
  await pool.query(`DELETE FROM clientes WHERE id = ?`, [EMP]);
}
after(async () => { if (vivo) { await limpiar(); for (const s of conexiones) s.destroy(); smtp.close(); } await pool.end(); });

const N = (n: string, f: () => Promise<void>) => test(n, async t => { if (!vivo) return t.skip('Docker local apagado'); await f(); });
/** Espera (hasta 8 s) un correo para `to` cuyo texto calce con `re`: así no se depende del orden de llegada. */
const correo = async (to: string, re: RegExp) => {
  for (let i = 0; i < 80; i++) { const m = buzon.find(x => x.to === to && re.test(x.texto)); if (m) return m; await new Promise(r => setTimeout(r, 100)); }
  return undefined;
};
async function req(url: string, quien: 'staff' | 'cliente', body?: unknown, metodo = 'GET') {
  const tok = await crearToken({ id: ids[quien], email: M[quien], nombre: quien, empresa: null as any, rol: quien === 'staff' ? 'admin' : 'usuario', clienteId: quien === 'staff' ? 1 : EMP });
  return new NextRequest(`http://x${url}`, { method: metodo, headers: { cookie: `licitapyme_session=${tok}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
}
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
let idTicket = 0;

N('el botón «Reportar error» abre un ticket con la captura, a nombre de quien reportó y en su empresa; el equipo recibe el correo', async () => {
  idTicket = (await abrirDeReporte({
    usuario: { id: ids.cliente, nombre: 'Clienta Prueba', email: M.cliente }, titulo: 'El costeo no carga',
    quePaso: 'Se queda en blanco al abrir el costeo de una licitación.', queEsperaba: 'Que mostrara las líneas', pasos: 'Abrí el negocio y fui a Costeo',
    gravedad: 'alta', url: '/negocios/55', imagenUrl: 'https://archivos.test/captura.jpg', empresa: async () => 'Empresa correo prueba',
  }))!;
  assert.ok(idTicket > 0);
  const [[t]] = await pool.query('SELECT * FROM soporte_tickets WHERE id = ?', [idTicket]) as any;
  assert.deepEqual([t.cliente_id, t.usuario_id, t.categoria, t.estado, t.url_origen], [EMP, ids.cliente, 'error', 'abierto', '/negocios/55']);
  const hilo = await (await ticket.GET(await req(`/api/soporte/tickets/${idTicket}`, 'cliente'), ctx(idTicket))).json();
  assert.equal(hilo.mensajes[0].adjunto_url, 'https://archivos.test/captura.jpg', 'la captura viaja en el mensaje');
  assert.match(hilo.mensajes[0].cuerpo, /Qué pasó: Se queda en blanco/);
  const m = await correo('equipo@correo-test.invalid', /Ticket nuevo #\d+/);
  assert.ok(m, 'el equipo recibió el aviso');
  assert.match(m!.texto, /Empresa correo prueba/);
});

N('el equipo responde en el chat y la respuesta le llega al cliente por correo, con el texto y un enlace que abre el ticket', async () => {
  const r = await ticket.POST(await req(`/api/soporte/tickets/${idTicket}`, 'staff', { texto: 'Ya lo corregimos. Actualiza la página y avísanos si sigue.' }, 'POST'), ctx(idTicket));
  assert.equal(r.status, 200);
  const m = await correo(M.cliente, /Ya lo corregimos\. Actualiza la página/);
  assert.ok(m, 'va al correo de quien abrió el ticket');
  assert.ok(m!.texto.includes(`https://app.licitank.test/soporte?ticket=${idTicket}`), 'el enlace abre el ticket');
});

N('una nota interna NO sale por correo; la respuesta del cliente sí llega al equipo', async () => {
  const antes = buzon.length;
  await ticket.POST(await req(`/api/soporte/tickets/${idTicket}`, 'staff', { texto: 'Nota: fue el despliegue de ayer', interno: true }, 'POST'), ctx(idTicket));
  await new Promise(r => setTimeout(r, 700));
  assert.equal(buzon.length, antes, 'la nota interna no manda correo');
  assert.ok(!buzon.some(b => /despliegue de ayer/.test(b.texto)));
  await ticket.POST(await req(`/api/soporte/tickets/${idTicket}`, 'cliente', { texto: 'Ahora sí carga, gracias.' }, 'POST'), ctx(idTicket));
  assert.ok(await correo('equipo@correo-test.invalid', /Ahora sí carga, gracias\./), 'la respuesta del cliente llega al equipo');
});

N('quien escribió sin sesión recibe la respuesta con SU enlace de seguimiento', async () => {
  const d = await (await publico.POST(new NextRequest('http://x/api/soporte/publico', {
    method: 'POST', headers: { 'cf-connecting-ip': '10.20.30.40', 'content-type': 'application/json' },
    body: JSON.stringify({ nombre: 'Sin Sesión', email: 'sinsesion@correo-test.invalid', asunto: 'No me llega el correo', mensaje: 'Pedí recuperar la clave y no llega nada.' }),
  }))).json();
  assert.ok(d.ruta);
  await ticket.POST(await req(`/api/soporte/tickets/${d.id}`, 'staff', { texto: 'Te la reenviamos a mano, revisa tu bandeja.' }, 'POST'), ctx(d.id));
  const m = await correo('sinsesion@correo-test.invalid', /Te la reenviamos a mano/);
  assert.ok(m, 'le llega a su correo');
  assert.ok(m!.texto.includes(`https://app.licitank.test${d.ruta}`), 'el enlace es el de seguimiento de ese ticket');
});
