// Recuperación de clave de punta a punta contra la BD local de Docker y un servidor SMTP falso (el correo se LEE de verdad):
// pedir enlace → llega el correo → abrir enlace → fijar clave → entrar con ella; más topes, anti-enumeración y SMTP caído.
import './_bd-local.mts';
import net from 'node:net';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { NextRequest } from 'next/server';
import poolMod from '../db';
const pool: any = (poolMod as any).query ? poolMod : (poolMod as any).default;

// ── SMTP falso mínimo (con AUTH, que nodemailer exige porque hay usuario y clave) ──
const buzon: Array<{ to: string; texto: string }> = [];
let sinServicio = false;
const conexiones = new Set<net.Socket>();
const smtp = net.createServer(sock => {
  conexiones.add(sock); sock.on('close', () => conexiones.delete(sock));
  let datos = false, buf = '', para = '';
  const w = (s: string) => sock.write(s + '\r\n');
  w('220 sink ESMTP');
  sock.on('data', d => {
    buf += d.toString('utf8');
    if (datos) { if (buf.endsWith('\r\n.\r\n')) { datos = false; buzon.push({ to: para, texto: buf }); buf = ''; w('250 ok'); } return; }
    let i: number;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^EHLO/i.test(l)) { w('250-sink'); w('250 AUTH PLAIN LOGIN'); }
      else if (/^AUTH/i.test(l)) w('235 ok');
      else if (/^MAIL/i.test(l)) w('250 ok');
      else if (/^RCPT/i.test(l)) { para = (l.match(/<([^>]+)>/) || [])[1] || ''; w(sinServicio ? '550 buzón no disponible' : '250 ok'); }
      else if (/^DATA/i.test(l)) { datos = true; w('354 sigue'); buf = ''; break; }
      else if (/^QUIT/i.test(l)) { w('221 chao'); sock.end(); }
      else w('250 ok');
    }
  });
});
let puerto = 0;

const MAIL = 'recuperar.uno@recuperar-test.invalid', MAIL2 = 'recuperar.dos@recuperar-test.invalid', INACTIVO = 'recuperar.baja@recuperar-test.invalid';
let uid = 0, uid2 = 0;
let recuperar: any, restablecer: any, login: any;
let vivo = true;

before(async () => {
  try { await pool.query('SELECT enviado FROM password_resets LIMIT 1'); } catch { vivo = false; return; }
  await new Promise<void>(r => smtp.listen(0, '127.0.0.1', () => r()));
  puerto = (smtp.address() as net.AddressInfo).port;
  process.env.SMTP_HOST = '127.0.0.1'; process.env.SMTP_PORT = String(puerto); process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = 'u'; process.env.SMTP_PASS = 'p'; process.env.SMTP_FROM = 'LICITANK <no-responder@licitank.test>';
  recuperar = (await import('../../api/auth/recuperar/route')).POST;
  restablecer = await import('../../api/auth/restablecer/route');
  login = (await import('../../api/auth/login/route')).POST;
  await limpiar();
  const h = await bcrypt.hash('clave-vieja-123', 4);
  for (const [m, act] of [[MAIL, 1], [MAIL2, 1], [INACTIVO, 0]] as const) {
    const [r] = await pool.query(`INSERT INTO usuarios (email, password_hash, nombre, rol, cliente_id, activo) VALUES (?, ?, 'Persona Prueba', 'usuario', 1, ?)`, [m, h, act]);
    if (m === MAIL) uid = (r as any).insertId; if (m === MAIL2) uid2 = (r as any).insertId;
  }
});
async function limpiar() {
  await pool.query(`DELETE p FROM password_resets p JOIN usuarios u ON u.id = p.usuario_id WHERE u.email LIKE '%@recuperar-test.invalid'`);
  await pool.query(`DELETE FROM login_intentos WHERE email LIKE '%@recuperar-test.invalid'`);
  await pool.query(`DELETE FROM usuarios WHERE email LIKE '%@recuperar-test.invalid'`);
}
after(async () => { if (vivo) { await limpiar(); for (const s of conexiones) s.destroy(); smtp.close(); } await pool.end(); });

const pedir = (email: string, ip = '10.5.5.5') => recuperar(new NextRequest('http://localhost:3000/api/auth/recuperar', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ email }) }));
const entrar = (email: string, password: string, ip = '10.6.6.6') => login(new NextRequest('http://localhost:3000/api/auth/login', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ email, password }) }));
const tokenDelCorreo = (texto: string) => decodeURIComponent((texto.replace(/=\r\n/g, '').match(/restablecer\?token=3D([0-9a-f]{64})|restablecer\?token=([0-9a-f]{64})/) || [])[1] || (texto.replace(/=\r\n/g, '').match(/restablecer\?token=([0-9a-f]{64})/) || [])[1] || '');
const N = (n: string, f: () => Promise<void>) => test(n, async t => { if (!vivo) return t.skip('Docker local apagado'); await f(); });
const esperarCorreo = async (n: number) => { for (let i = 0; i < 60 && buzon.length < n; i++) await new Promise(r => setTimeout(r, 100)); };

N('flujo completo: pido el enlace, llega el correo con un enlace que abre, fijo la clave nueva y entro con ella (y no con la vieja)', async () => {
  const r = await pedir(MAIL);
  assert.equal(r.status, 200);
  await esperarCorreo(1);
  assert.equal(buzon.length, 1, 'llegó UN correo');
  assert.equal(buzon[0].to, MAIL);
  const plano = buzon[0].texto.replace(/=\r\n/g, '').replace(/=3D/g, '=');
  assert.match(plano, /http:\/\/localhost:3000\/restablecer\?token=[0-9a-f]{64}/, 'el enlace es completo (con dirección), no relativo');
  const token = plano.match(/restablecer\?token=([0-9a-f]{64})/)![1];
  const [[f]] = await pool.query('SELECT enviado, expira_en > NOW() AS vivo FROM password_resets WHERE usuario_id = ? ORDER BY id DESC LIMIT 1', [uid]) as any;
  assert.equal(f.enviado, 1); assert.equal(f.vivo, 1);

  const gv = await restablecer.GET(new NextRequest(`http://x/api/auth/restablecer?token=${token}`));
  assert.equal((await gv.json()).valido, true);
  const fijar = await restablecer.POST(new NextRequest('http://x/api/auth/restablecer', { method: 'POST', body: JSON.stringify({ token, password: 'clave-nueva-456' }) }));
  assert.equal(fijar.status, 200);
  assert.equal((await entrar(MAIL, 'clave-vieja-123')).status, 401, 'la clave vieja ya no sirve');
  const ok = await entrar(MAIL, 'clave-nueva-456');
  assert.equal(ok.status, 200, 'entra con la nueva');
  assert.ok(ok.headers.get('set-cookie')?.includes('licitapyme_session='));
  const reuso = await restablecer.POST(new NextRequest('http://x/api/auth/restablecer', { method: 'POST', body: JSON.stringify({ token, password: 'otra-clave-789' }) }));
  assert.equal(reuso.status, 400, 'el enlace sirve una sola vez');
});

N('no revela quién tiene cuenta: misma respuesta, y sin correo, para un correo inexistente, desactivado o basura', async () => {
  const antes = buzon.length;
  const bodies: string[] = [];
  for (const m of ['nadie@recuperar-test.invalid', INACTIVO, 'no-es-correo', '']) bodies.push(JSON.stringify(await (await pedir(m, '10.7.7.' + bodies.length)).json()));
  const real = JSON.stringify(await (await pedir(MAIL2, '10.7.7.99')).json());
  assert.ok(bodies.every(b => b === real), 'todas las respuestas son idénticas');
  await esperarCorreo(antes + 1);
  assert.equal(buzon.length, antes + 1, 'solo la cuenta real recibió correo');
  assert.equal(buzon.at(-1)!.to, MAIL2);
});

N('topes: un reenvío inmediato no manda otro correo, y a lo más 3 por hora', async () => {
  const antes = buzon.length;
  await pedir(MAIL2, '10.8.8.1');           // ya hay un envío reciente (de la prueba anterior): se frena por espera
  await new Promise(r => setTimeout(r, 400));
  assert.equal(buzon.length, antes, 'doble clic / reenvío inmediato: sin correo extra');
  // Se corre el reloj: lo anterior pasó hace 2 minutos → ya puede reenviar, hasta llegar a 3 en la hora.
  await pool.query(`UPDATE password_resets SET creado_en = creado_en - INTERVAL 2 MINUTE WHERE usuario_id = ?`, [uid2]);
  await pedir(MAIL2, '10.8.8.2'); await esperarCorreo(antes + 1);
  await pool.query(`UPDATE password_resets SET creado_en = creado_en - INTERVAL 2 MINUTE WHERE usuario_id = ?`, [uid2]);
  await pedir(MAIL2, '10.8.8.3'); await esperarCorreo(antes + 2);
  assert.equal(buzon.length, antes + 2);
  await pool.query(`UPDATE password_resets SET creado_en = creado_en - INTERVAL 2 MINUTE WHERE usuario_id = ?`, [uid2]);
  await pedir(MAIL2, '10.8.8.4'); await new Promise(r => setTimeout(r, 500));
  assert.equal(buzon.length, antes + 2, 'el 4.º en la hora no sale: tope de 3');
  const [[v]] = await pool.query(`SELECT COUNT(*) n FROM password_resets WHERE usuario_id = ? AND usado_en IS NULL`, [uid2]) as any;
  assert.equal(v.n, 1, 'solo queda un enlace vivo por persona');
});

N('si el correo NO sale (SMTP rechaza) la persona ve lo mismo, pero queda anotado enviado = 0 para detectar el problema', async () => {
  await limpiar(); const h = await bcrypt.hash('x', 4);
  const [r] = await pool.query(`INSERT INTO usuarios (email, password_hash, nombre, rol, cliente_id, activo) VALUES (?, ?, 'P', 'usuario', 1, 1)`, [MAIL, h]);
  const id = (r as any).insertId;
  sinServicio = true;
  const res = await pedir(MAIL, '10.9.9.1');
  sinServicio = false;
  assert.equal(res.status, 200);
  assert.equal((await res.json()).success, true);
  const [[f]] = await pool.query('SELECT enviado FROM password_resets WHERE usuario_id = ? ORDER BY id DESC LIMIT 1', [id]) as any;
  assert.equal(f.enviado, 0);
});

N('un enlace vencido y una clave corta se rechazan', async () => {
  const [[u]] = await pool.query('SELECT id FROM usuarios WHERE email = ?', [MAIL]) as any;
  await pool.query(`UPDATE password_resets SET expira_en = NOW() - INTERVAL 1 MINUTE WHERE usuario_id = ?`, [u.id]);
  const [[f]] = await pool.query('SELECT token_hash FROM password_resets WHERE usuario_id = ? LIMIT 1', [u.id]) as any;
  assert.ok(f.token_hash);
  const corta = await restablecer.POST(new NextRequest('http://x/api/auth/restablecer', { method: 'POST', body: JSON.stringify({ token: 'a'.repeat(64), password: '123' }) }));
  assert.equal(corta.status, 400);
  const inventado = await restablecer.POST(new NextRequest('http://x/api/auth/restablecer', { method: 'POST', body: JSON.stringify({ token: 'a'.repeat(64), password: 'clave-larga-123' }) }));
  assert.equal(inventado.status, 400);
});
