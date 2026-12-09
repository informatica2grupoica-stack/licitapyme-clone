// reCAPTCHA del formulario público /ayuda: sin claves no estorba; con claves exige la marca, la verifica con Google (simulado aquí) y
// no bloquea el canal de ayuda si Google se cae o las claves del servidor están mal puestas. Contra la BD local (nunca producción).
import './_bd-local.mts';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import poolMod from '../db';
const pool: any = (poolMod as any).query ? poolMod : (poolMod as any).default;

const SITIO = 'sitio-publico-123', SECRETO = 'secreto-privado-456';
const MAIL = 'captcha@recaptcha-test.invalid';
const fetchReal = globalThis.fetch;
let respuestaGoogle: () => Response | Promise<Response> = () => Response.json({ success: true });
const llamadasGoogle: Array<{ secret: string | null; response: string | null; remoteip: string | null }> = [];
let vivo = true, publico: any, captchaRuta: any, ipN = 0;

before(async () => {
  try { await pool.query('SELECT adjunto_url FROM soporte_mensajes LIMIT 1'); } catch { vivo = false; return; }
  publico = await import('../../api/soporte/publico/route');
  captchaRuta = await import('../../api/soporte/publico/captcha/route');
  globalThis.fetch = (async (url: any, init?: any) => {
    if (String(url).includes('google.com/recaptcha/api/siteverify')) {
      const b = new URLSearchParams(String(init?.body ?? ''));
      llamadasGoogle.push({ secret: b.get('secret'), response: b.get('response'), remoteip: b.get('remoteip') });
      return respuestaGoogle();
    }
    return fetchReal(url, init);
  }) as typeof fetch;
  await limpiar();
});
async function limpiar() {
  await pool.query(`DELETE m FROM soporte_mensajes m JOIN soporte_tickets t ON t.id = m.ticket_id WHERE t.contacto_email LIKE '%@recaptcha-test.invalid'`);
  await pool.query(`DELETE FROM soporte_tickets WHERE contacto_email LIKE '%@recaptcha-test.invalid'`);
}
beforeEach(() => { llamadasGoogle.length = 0; respuestaGoogle = () => Response.json({ success: true }); });
after(async () => { globalThis.fetch = fetchReal; if (vivo) await limpiar(); await pool.end(); });
const N = (n: string, f: () => Promise<void>) => test(n, async t => { if (!vivo) return t.skip('Docker local apagado'); await f(); });
const conClaves = () => { process.env.RECAPTCHA_SITE_KEY = SITIO; process.env.RECAPTCHA_SECRET_KEY = SECRETO; };
const sinClaves = () => { delete process.env.RECAPTCHA_SITE_KEY; delete process.env.RECAPTCHA_SECRET_KEY; };

// Cada intento viene de una IP distinta para no chocar con el tope por IP del formulario.
async function enviar(extra: Record<string, unknown> = {}, correo = MAIL) {
  const ip = `10.77.${Math.floor(++ipN / 250)}.${(ipN % 250) + 1}`;
  const r = await publico.POST(new NextRequest('http://x/api/soporte/publico', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({ nombre: 'Prueba', email: correo, asunto: 'No me llega el correo', mensaje: 'Pedí recuperar la clave y no llega nada, ayuda por favor.', ...extra }),
  }));
  return { status: r.status, d: await r.json(), ip };
}
const tickets = async (correo = MAIL) => Number((await pool.query(`SELECT COUNT(*) n FROM soporte_tickets WHERE contacto_email = ?`, [correo]))[0][0].n);

N('sin claves de reCAPTCHA el formulario funciona como antes y el aviso del sitio dice que no hay captcha', async () => {
  sinClaves();
  const r = await enviar();
  assert.equal(r.status, 200); assert.ok(r.d.ruta);
  assert.equal(llamadasGoogle.length, 0, 'no se consulta a Google');
  assert.equal((await (await captchaRuta.GET()).json()).siteKey, null);
});

N('con claves: la clave pública se entrega al formulario y la secreta NUNCA sale', async () => {
  conClaves();
  const txt = JSON.stringify(await (await captchaRuta.GET()).json());
  assert.equal(JSON.parse(txt).siteKey, SITIO);
  assert.ok(!txt.includes(SECRETO));
});

N('con claves: sin marca no se crea el ticket y Google ni se consulta', async () => {
  conClaves();
  const antes = await tickets();
  const r = await enviar({});
  assert.equal(r.status, 400); assert.equal(r.d.captcha, true); assert.match(r.d.error, /No soy un robot/);
  assert.equal(await tickets(), antes);
  assert.equal(llamadasGoogle.length, 0);
});

N('con claves: marca rechazada por Google → 400 y no se crea; marca buena → se crea y Google recibió secreto, marca e IP', async () => {
  conClaves();
  const antes = await tickets();
  respuestaGoogle = () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] });
  const mala = await enviar({ captcha: 'token-falso' });
  assert.equal(mala.status, 400); assert.match(mala.d.error, /No pudimos verificar/);
  assert.equal(await tickets(), antes);
  respuestaGoogle = () => Response.json({ success: true });
  const buena = await enviar({ captcha: 'token-bueno' });
  assert.equal(buena.status, 200); assert.ok(buena.d.ruta);
  assert.equal(await tickets(), antes + 1);
  const u = llamadasGoogle.at(-1)!;
  assert.deepEqual([u.secret, u.response, u.remoteip], [SECRETO, 'token-bueno', buena.ip]);
});

N('un token ya usado o vencido se rechaza', async () => {
  conClaves();
  respuestaGoogle = () => Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] });
  const r = await enviar({ captcha: 'ya-usado' });
  assert.equal(r.status, 400); assert.equal(r.d.captcha, true);
});

N('Google caído o claves del servidor mal puestas: el canal de ayuda NO se bloquea (quedan el campo trampa y los topes)', async () => {
  conClaves();
  const errorLog = console.error; console.error = () => {};
  try {
    respuestaGoogle = () => { throw new Error('sin red'); };
    assert.equal((await enviar({ captcha: 'x' }, 'caido@recaptcha-test.invalid')).status, 200, 'Google sin respuesta');
    respuestaGoogle = () => new Response('boom', { status: 503 });
    assert.equal((await enviar({ captcha: 'x' }, 'c503@recaptcha-test.invalid')).status, 200, 'Google 503');
    respuestaGoogle = () => Response.json({ success: false, 'error-codes': ['invalid-input-secret'] });
    assert.equal((await enviar({ captcha: 'x' }, 'secreto@recaptcha-test.invalid')).status, 200, 'secreto mal puesto');
  } finally { console.error = errorLog; }
});

N('el campo trampa sigue funcionando y las respuestas con enlace de seguimiento no piden captcha', async () => {
  conClaves();
  const antes = await tickets();
  assert.equal((await enviar({ web: 'http://spam', captcha: 'token-bueno' })).d.seguimiento, null);
  assert.equal(await tickets(), antes, 'el robot de la trampa no crea nada');
  const ok = await enviar({ captcha: 'token-bueno' }, 'resp@recaptcha-test.invalid');
  const t = String(ok.d.ruta).split('t=')[1];
  llamadasGoogle.length = 0;
  const r = await publico.POST(new NextRequest('http://x/api/soporte/publico', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.88.0.1' }, body: JSON.stringify({ t, texto: 'Gracias, ya me llegó.' }) }));
  assert.equal(r.status, 200);
  assert.equal(llamadasGoogle.length, 0, 'responder con el enlace no consulta a Google');
  sinClaves();
});
