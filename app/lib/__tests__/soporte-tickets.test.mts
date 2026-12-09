// Tickets de soporte contra la BASE LOCAL de Docker (127.0.0.1:3308, copia de desarrollo) y las rutas reales.
// Se NIEGA a correr contra cualquier otra base: crea y borra sus propias filas (correos @soporte-test.invalid, empresa 9901).
// Si el Docker no está levantado, las pruebas se saltan (no fallan).
import './_bd-local.mts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import poolMod from '../db';
const pool: any = (poolMod as any).query ? poolMod : (poolMod as any).default;
import { crearToken } from '../auth';
import { GET as listar, POST as abrir } from '../../api/soporte/tickets/route';
import { GET as ver, POST as responder, PATCH as cambiar } from '../../api/soporte/tickets/[id]/route';
import { GET as verPublico, POST as publico } from '../../api/soporte/publico/route';

const EMP = 9901;
const mails = { staff: 'staff@soporte-test.invalid', adminA: 'admin.a@soporte-test.invalid', userA: 'user.a@soporte-test.invalid', userA2: 'user.a2@soporte-test.invalid', adminB: 'admin.b@soporte-test.invalid' };
const ids: Record<string, number> = {};
let vivo = true;

async function sesion(email: string, rol: string, clienteId: number) {
  return crearToken({ id: ids[email], email, nombre: email.split('@')[0], empresa: null as any, rol: rol as any, clienteId });
}
async function req(url: string, quien?: string, body?: unknown, metodo = 'GET') {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.' + (Math.floor(Math.random() * 200) + 1) };
  if (quien) {
    const [rol, cid] = quien === mails.staff ? ['admin', 1] : quien === mails.adminA ? ['admin', EMP] : quien === mails.adminB ? ['admin', EMP + 1] : ['usuario', quien === mails.userA || quien === mails.userA2 ? EMP : EMP + 1];
    headers.cookie = `licitapyme_session=${await sesion(quien, rol as string, cid as number)}`;
  }
  return new NextRequest(`http://x${url}`, { method: metodo, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
const json = async (r: Response) => ({ status: r.status, ...(await r.json()) });

before(async () => {
  try { await pool.query('SELECT 1'); await pool.query('SELECT 1 FROM soporte_tickets LIMIT 1'); } catch (e) { console.error('BD local no disponible:', String(e)); vivo = false; return; }
  await limpiar();
  for (const c of [EMP, EMP + 1]) await pool.query(`INSERT INTO clientes (id, nombre, rut, activo, plan, estado) VALUES (?, ?, ?, 1, 'BASICO', 'ACTIVO')`, [c, `Empresa de prueba ${c}`, `9${c}-K`]);
  const def: Array<[string, string, number, number]> = [[mails.staff, 'admin', 1, 0], [mails.adminA, 'admin', EMP, 0], [mails.userA, 'usuario', EMP, 0], [mails.userA2, 'usuario', EMP, 0], [mails.adminB, 'admin', EMP + 1, 0]];
  for (const [email, rol, cid] of def) {
    const [r] = await pool.query(`INSERT INTO usuarios (email, password_hash, nombre, rol, cliente_id, activo) VALUES (?, 'x', ?, ?, ?, 1)`, [email, email.split('@')[0], rol, cid]);
    ids[email] = (r as any).insertId;
  }
});
async function limpiar() {
  await pool.query(`DELETE m FROM soporte_mensajes m JOIN soporte_tickets t ON t.id = m.ticket_id WHERE t.contacto_email LIKE '%@soporte-test.invalid'`);
  await pool.query(`DELETE FROM soporte_tickets WHERE contacto_email LIKE '%@soporte-test.invalid'`);
  await pool.query(`DELETE FROM usuarios WHERE email LIKE '%@soporte-test.invalid'`);
  await pool.query(`DELETE FROM clientes WHERE id IN (?, ?)`, [EMP, EMP + 1]);
}
after(async () => { if (vivo) await limpiar(); await pool.end(); });

const N = (nombre: string, f: () => Promise<void>) => test(nombre, async t => { if (!vivo) return t.skip('Docker local apagado'); await f(); });

N('abrir un ticket: queda en MI empresa, a mi nombre, y se valida lo escrito', async () => {
  assert.equal((await json(await abrir(await req('/api/soporte/tickets', mails.userA, { asunto: 'x', mensaje: 'corto' }, 'POST')))).status, 400);
  const d = await json(await abrir(await req('/api/soporte/tickets', mails.userA, { asunto: 'No me abre el costeo', mensaje: 'Al abrir el costeo se queda cargando para siempre.', categoria: 'error', cliente_id: 1 }, 'POST')));
  assert.equal(d.status, 200);
  const [[t]] = await pool.query('SELECT * FROM soporte_tickets WHERE id = ?', [d.id]) as any;
  assert.equal(t.cliente_id, EMP, 'la empresa sale de la sesión, no de lo que mande el navegador');
  assert.equal(t.usuario_id, ids[mails.userA]); assert.equal(t.estado, 'abierto'); assert.equal(t.categoria, 'error'); assert.equal(t.origen, 'app');
  const [m] = await pool.query('SELECT * FROM soporte_mensajes WHERE ticket_id = ?', [d.id]) as any;
  assert.equal(m.length, 1); assert.equal(m[0].autor_tipo, 'cliente');
});

N('quién ve qué: yo lo mío, el admin de mi empresa lo de su empresa, el equipo todo; otra empresa no ve nada', async () => {
  const mio = (await json(await listar(await req('/api/soporte/tickets?alcance=mios', mails.userA)))).tickets;
  assert.equal(mio.length, 1);
  const id = mio[0].id;
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=mios', mails.userA2)))).tickets.length, 0, 'un compañero no ve el mío');
  assert.equal((await json(await ver(await req(`/api/soporte/tickets/${id}`, mails.userA2), ctx(id)))).status, 404, 'ni abriéndolo por id');
  assert.equal((await json(await ver(await req(`/api/soporte/tickets/${id}`, mails.adminB), ctx(id)))).status, 404, 'el admin de OTRA empresa tampoco');
  assert.equal((await json(await ver(await req(`/api/soporte/tickets/${id}`, mails.adminA), ctx(id)))).status, 200, 'el admin de mi empresa sí');
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=empresa', mails.adminA)))).tickets.length, 1);
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=empresa', mails.adminB)))).tickets.length, 0);
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=empresa', mails.userA)))).status, 403, 'un usuario normal no pide el alcance de empresa');
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=todos', mails.adminA)))).status, 403, 'el admin de una empresa-cliente no ve todas las empresas');
  const todos = await json(await listar(await req('/api/soporte/tickets?alcance=todos', mails.staff)));
  assert.equal(todos.status, 200); assert.ok(todos.tickets.some((t: any) => t.id === id) && todos.tickets[0].empresa);
  assert.equal((await json(await listar(await req('/api/soporte/tickets', undefined)))).status, 401);
});

N('la conversación: soporte responde → «esperando al cliente»; el cliente contesta → vuelve a abierto; la nota interna no se filtra ni mueve nada', async () => {
  const id = (await json(await listar(await req('/api/soporte/tickets?alcance=mios', mails.userA)))).tickets[0].id;
  assert.equal((await json(await responder(await req(`/api/soporte/tickets/${id}`, mails.staff, { texto: 'Estamos revisando', interno: true }, 'POST'), ctx(id)))).status, 200);
  assert.equal((await json(await ver(await req(`/api/soporte/tickets/${id}`, mails.userA), ctx(id)))).mensajes.length, 1, 'la nota interna no sale hacia el cliente');
  assert.equal((await json(await ver(await req(`/api/soporte/tickets/${id}`, mails.adminA), ctx(id)))).mensajes.length, 1, 'ni hacia el admin de su empresa');
  assert.equal((await json(await ver(await req(`/api/soporte/tickets/${id}`, mails.staff), ctx(id)))).mensajes.length, 2, 'el equipo sí la ve');
  assert.equal((await pool.query('SELECT estado FROM soporte_tickets WHERE id = ?', [id]) as any)[0][0].estado, 'abierto', 'una nota interna no cambia el estado');
  await responder(await req(`/api/soporte/tickets/${id}`, mails.staff, { texto: 'Ya lo corregimos, prueba de nuevo.' }, 'POST'), ctx(id));
  let [[t]] = await pool.query('SELECT estado, ultimo_mensaje_de FROM soporte_tickets WHERE id = ?', [id]) as any;
  assert.deepEqual([t.estado, t.ultimo_mensaje_de], ['esperando_cliente', 'soporte']);
  const quien = (await json(await ver(await req(`/api/soporte/tickets/${id}`, mails.userA), ctx(id)))).mensajes.map((m: any) => m.autor_tipo);
  assert.deepEqual(quien, ['cliente', 'soporte']);
  await responder(await req(`/api/soporte/tickets/${id}`, mails.userA, { texto: 'Sigue igual, adjunto el error' }, 'POST'), ctx(id));
  [[t]] = await pool.query('SELECT estado, ultimo_mensaje_de FROM soporte_tickets WHERE id = ?', [id]) as any;
  assert.deepEqual([t.estado, t.ultimo_mensaje_de], ['abierto', 'cliente']);
  assert.equal((await json(await responder(await req(`/api/soporte/tickets/${id}`, mails.userA, { texto: 'a'.repeat(5001) }, 'POST'), ctx(id)))).status, 400);
  assert.equal((await json(await responder(await req(`/api/soporte/tickets/${id}`, mails.userA2, { texto: 'me meto' }, 'POST'), ctx(id)))).status, 404);
});

N('un cliente no puede marcar «resuelto», cambiar prioridad ni asignar; puede cerrar y el equipo sí hace todo; un cliente que escribe reabre', async () => {
  const id = (await json(await listar(await req('/api/soporte/tickets?alcance=mios', mails.userA)))).tickets[0].id;
  const pat = async (q: string, b: unknown) => (await json(await cambiar(await req(`/api/soporte/tickets/${id}`, q, b, 'PATCH'), ctx(id)))).status;
  assert.equal(await pat(mails.userA, { estado: 'resuelto' }), 403);
  assert.equal(await pat(mails.userA, { prioridad: 'alta' }), 403);
  assert.equal(await pat(mails.userA, { asignado_a: ids[mails.staff] }), 403);
  assert.equal(await pat(mails.userA, { estado: 'inexistente' }), 400);
  assert.equal(await pat(mails.userA, { estado: 'cerrado' }), 200);
  assert.equal(await pat(mails.staff, { prioridad: 'alta', asignado_a: ids[mails.staff], estado: 'resuelto' }), 200);
  assert.equal(await pat(mails.staff, { asignado_a: ids[mails.userA] }), 400, 'solo se asigna a gente del equipo de LICITANK');
  assert.equal(await pat(mails.staff, { prioridad: 'urgentisima' }), 400);
  let [[t]] = await pool.query('SELECT estado, prioridad, asignado_a, cerrado_en FROM soporte_tickets WHERE id = ?', [id]) as any;
  assert.deepEqual([t.estado, t.prioridad, t.asignado_a], ['resuelto', 'alta', ids[mails.staff]]); assert.ok(t.cerrado_en);
  await responder(await req(`/api/soporte/tickets/${id}`, mails.userA, { texto: 'Volvió a pasar hoy' }, 'POST'), ctx(id));
  [[t]] = await pool.query('SELECT estado, cerrado_en FROM soporte_tickets WHERE id = ?', [id]) as any;
  assert.deepEqual([t.estado, t.cerrado_en], ['abierto', null], 'escribir en un ticket resuelto lo reabre');
});

N('contadores del menú y búsqueda', async () => {
  const r = await json(await listar(await req('/api/soporte/tickets?alcance=mios&resumen=1', mails.userA)));
  assert.equal(r.abiertos, 1); assert.equal(r.sinResponder, 1);
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=mios&q=costeo', mails.userA)))).tickets.length, 1);
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=mios&q=zzzz', mails.userA)))).tickets.length, 0);
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=mios&estado=cerrados', mails.userA)))).tickets.length, 0);
});

N('soporte sin sesión: ticket público con enlace de seguimiento, sin colarse en la bandeja de ninguna empresa', async () => {
  const mal = await json(await publico(await req('/api/soporte/publico', undefined, { nombre: 'Ana', email: 'no-es-correo', asunto: 'No entro', mensaje: 'No me llega el correo de recuperación' }, 'POST')));
  assert.equal(mal.status, 400);
  const robot = await json(await publico(await req('/api/soporte/publico', undefined, { email: 'bot@soporte-test.invalid', asunto: 'spam spam', mensaje: 'comprar cosas baratas aquí ya', web: 'http://spam' }, 'POST')));
  assert.equal(robot.status, 200); assert.equal(robot.seguimiento, null);
  assert.equal(((await pool.query(`SELECT COUNT(*) n FROM soporte_tickets WHERE contacto_email = 'bot@soporte-test.invalid'`)) as any)[0][0].n, 0, 'el campo trampa no guarda nada');

  // Se hace pasar por el admin de una empresa: igual cae en LICITANK y no en la bandeja de esa empresa.
  const d = await json(await publico(await req('/api/soporte/publico', undefined, { nombre: 'Admin falso', email: mails.adminA, categoria: 'acceso', asunto: 'No puedo entrar', mensaje: 'No me llega el correo de recuperación de clave' }, 'POST')));
  assert.equal(d.status, 200); assert.match(d.ruta, /^\/ayuda\/seguimiento\?t=[0-9a-f]{32}$/);
  const [[t]] = await pool.query('SELECT * FROM soporte_tickets WHERE id = ?', [d.id]) as any;
  assert.equal(t.cliente_id, 1); assert.equal(t.usuario_id, null); assert.equal(t.origen, 'publico');
  assert.equal((await json(await listar(await req('/api/soporte/tickets?alcance=empresa', mails.adminA)))).tickets.some((x: any) => x.id === d.id), false);

  const token = d.ruta.split('t=')[1];
  const hilo = await json(await verPublico(await req(`/api/soporte/publico?t=${token}`)));
  assert.equal(hilo.status, 200); assert.equal(hilo.mensajes.length, 1); assert.equal(hilo.ticket.token, undefined, 'el token no se devuelve');
  await responder(await req(`/api/soporte/tickets/${d.id}`, mails.staff, { texto: 'Nota interna: parece spoofing', interno: true }, 'POST'), ctx(d.id));
  await responder(await req(`/api/soporte/tickets/${d.id}`, mails.staff, { texto: 'Te ayudamos: revisa tu carpeta de spam.' }, 'POST'), ctx(d.id));
  const hilo2 = await json(await verPublico(await req(`/api/soporte/publico?t=${token}`)));
  assert.deepEqual(hilo2.mensajes.map((m: any) => m.autor_tipo), ['cliente', 'soporte'], 'sin notas internas');
  assert.equal((await json(await publico(await req('/api/soporte/publico', undefined, { t: token, texto: 'Gracias, ya me llegó' }, 'POST')))).status, 200);
  assert.equal((await json(await verPublico(await req('/api/soporte/publico?t=' + 'f'.repeat(32))))).status, 404);
  assert.equal((await json(await verPublico(await req('/api/soporte/publico?t=../../etc')))).status, 404);
  assert.equal((await json(await publico(await req('/api/soporte/publico', undefined, { t: 'f'.repeat(32), texto: 'hola' }, 'POST')))).status, 404);
});

N('topes del formulario público: por correo y por IP', async () => {
  const cuerpo = (email: string) => ({ nombre: 'Tope', email, asunto: 'Prueba de tope', mensaje: 'Mensaje de prueba para el tope por hora' });
  const mismo = 'tope@soporte-test.invalid';
  const codigos: number[] = [];
  for (let i = 0; i < 4; i++) codigos.push((await json(await publico(await req('/api/soporte/publico', undefined, cuerpo(mismo), 'POST')))).status);
  assert.deepEqual(codigos, [200, 200, 200, 429], 'el 4.º del mismo correo en una hora se frena');
  const porIp = new NextRequest('http://x/api/soporte/publico', { method: 'POST', headers: { 'x-real-ip': '10.1.1.1', 'content-type': 'application/json' }, body: '' });
  void porIp;
  const ipFija = async (n: number) => publico(new NextRequest('http://x/api/soporte/publico', { method: 'POST', headers: { 'cf-connecting-ip': '10.77.77.7', 'content-type': 'application/json' }, body: JSON.stringify(cuerpo(`ip${n}@soporte-test.invalid`)) }));
  const r: number[] = [];
  for (let i = 0; i < 7; i++) r.push((await ipFija(i)).status);
  assert.ok(r.includes(429) && r[0] === 200, `la misma IP se frena: ${r.join(',')}`);
});

N('el equipo puede acotar a UNA empresa y la lista de empresas separa a los clientes; el reporte de error no crea tickets', async () => {
  const a = await json(await abrir(await req('/api/soporte/tickets', mails.userA, { asunto: 'Duda de la empresa A', mensaje: 'Mensaje de la empresa A con detalle suficiente.', categoria: 'duda' }, 'POST')));
  const b = await json(await abrir(await req('/api/soporte/tickets', mails.adminB, { asunto: 'Duda de la empresa B', mensaje: 'Mensaje de la empresa B con detalle suficiente.', categoria: 'duda' }, 'POST')));
  const todos = await json(await listar(await req('/api/soporte/tickets?alcance=todos', mails.staff)));
  const idsTodos = todos.tickets.map((t: any) => t.id);
  assert.ok(idsTodos.includes(a.id) && idsTodos.includes(b.id), 'sin filtro, el equipo ve ambas empresas');
  const soloA = await json(await listar(await req(`/api/soporte/tickets?alcance=todos&cliente=${EMP}`, mails.staff)));
  assert.ok(soloA.tickets.length > 0 && soloA.tickets.every((t: any) => t.cliente_id === EMP), 'con el filtro solo salen los de esa empresa');
  assert.ok(soloA.tickets.some((t: any) => t.id === a.id) && !soloA.tickets.some((t: any) => t.id === b.id));
  assert.ok(todos.empresas.some((e: any) => e.id === EMP) && todos.empresas.some((e: any) => e.id === EMP + 1), 'la lista de empresas trae a las dos');
  // un cliente no puede saltarse su empresa pasando ?cliente=
  const intento = await json(await listar(await req(`/api/soporte/tickets?alcance=todos&cliente=${EMP + 1}`, mails.adminA)));
  assert.equal(intento.status, 403);
  const empresaIntruso = await json(await listar(await req(`/api/soporte/tickets?alcance=empresa&cliente=${EMP + 1}`, mails.adminA)));
  assert.ok(empresaIntruso.tickets.every((t: any) => t.cliente_id === EMP), '«cliente» se ignora fuera del equipo');
});
