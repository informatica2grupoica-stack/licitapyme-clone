// «Entrar con Google» contra la BD local de Docker, con Google SIMULADO (fetch interceptado): no sale nada a internet.
// Lo que se prueba es lo nuestro: estado/PKCE, quién puede entrar, que la cuenta de Google quede fijada, y los rechazos.
import './_bd-local.mts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import poolMod from '../db';
const pool: any = (poolMod as any).query ? poolMod : (poolMod as any).default;
import { destinoSeguro, COOKIE_GOOGLE } from '../google-login';
import { verificarToken } from '../auth';
import { GET as inicio } from '../../api/auth/google/route';
import { GET as retorno } from '../../api/auth/google/callback/route';
import { GET as config } from '../../api/auth/google/config/route';

process.env.GOOGLE_CLIENT_ID = 'cliente-prueba.apps.googleusercontent.com'; process.env.GOOGLE_CLIENT_SECRET = 'secreto-prueba';
const BASE = 'http://localhost:3000';
const M = { ok: 'google.ok@google-test.invalid', baja: 'google.baja@google-test.invalid', susp: 'google.susp@google-test.invalid' };
const ids: Record<string, number> = {};
let vivo = true;
const fetchReal = globalThis.fetch;
let respuestaGoogle: { status?: number; claims?: Record<string, unknown> } = {};
let pedidosAGoogle: Array<{ url: string; body: string }> = [];

const idToken = (claims: Record<string, unknown>) => ['x', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'y'].join('.');
const claimsBuenos = (email: string, sub = 'sub-' + email, extra: Record<string, unknown> = {}) => ({
  aud: process.env.GOOGLE_CLIENT_ID, iss: 'https://accounts.google.com', exp: Math.floor(Date.now() / 1000) + 600, sub, email, email_verified: true, name: 'Persona Google', ...extra });

before(async () => {
  try { await pool.query('SELECT google_sub FROM usuarios LIMIT 1'); } catch { vivo = false; return; }
  await limpiar();
  await pool.query(`INSERT INTO clientes (id, nombre, rut, activo, plan, estado) VALUES (9903, 'Empresa suspendida de prueba', '9903-K', 1, 'BASICO', 'SUSPENDIDO')`);
  for (const [k, activo, cid] of [['ok', 1, 1], ['baja', 0, 1], ['susp', 1, 9903]] as const) {
    const [r] = await pool.query(`INSERT INTO usuarios (email, password_hash, nombre, rol, cliente_id, activo) VALUES (?, 'x', 'Persona', 'usuario', ?, ?)`, [M[k], cid, activo]);
    ids[k] = (r as any).insertId;
  }
  globalThis.fetch = (async (url: any, init: any) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) {
      pedidosAGoogle.push({ url: String(url), body: String(init?.body) });
      if ((respuestaGoogle.status ?? 200) !== 200) return new Response('{"error":"invalid_grant"}', { status: respuestaGoogle.status });
      return new Response(JSON.stringify({ id_token: idToken(respuestaGoogle.claims!) }), { status: 200 });
    }
    return fetchReal(url, init);
  }) as typeof fetch;
});
async function limpiar() {
  await pool.query(`DELETE FROM usuarios WHERE email LIKE '%@google-test.invalid'`);
  await pool.query(`DELETE FROM clientes WHERE id = 9903`);
}
after(async () => { globalThis.fetch = fetchReal; if (vivo) await limpiar(); await pool.end(); });
const N = (n: string, f: () => Promise<void>) => test(n, async t => { if (!vivo) return t.skip('Docker local apagado'); await f(); });

/** Hace el viaje completo: /api/auth/google → (Google simulado) → /callback. Devuelve la respuesta final. */
async function viaje(claims: Record<string, unknown> | null, o: { returnUrl?: string; estado?: string; sinCookie?: boolean; query?: string; status?: number } = {}) {
  const ini = await inicio(new NextRequest(`${BASE}/api/auth/google${o.returnUrl ? `?returnUrl=${encodeURIComponent(o.returnUrl)}` : ''}`));
  const cookie = ini.headers.get('set-cookie')!.split(';')[0];
  const estado = new URL(ini.headers.get('location')!).searchParams.get('state')!;
  respuestaGoogle = { claims: claims ?? undefined, status: o.status };
  const url = `${BASE}/api/auth/google/callback?${o.query ?? `code=codigo-de-google&state=${o.estado ?? estado}`}`;
  return retorno(new NextRequest(url, { headers: o.sinCookie ? {} : { cookie } }));
}
const destino = (r: Response) => new URL(r.headers.get('location')!).pathname + new URL(r.headers.get('location')!).search;

N('destinoSeguro: solo rutas internas', async () => {
  for (const [entrada, esperado] of [['/negocios/12', '/negocios/12'], ['/compras?x=1', '/compras?x=1'], ['https://malo.com', '/'], ['//malo.com', '/'], ['/\\malo.com', '/'], ['javascript:alert(1)', '/'], ['/login', '/'], ['/api/x', '/'], [null, '/'], ['', '/'], ['/a\r\nSet-Cookie: x', '/']] as const)
    assert.equal(destinoSeguro(entrada as any), esperado, String(entrada));
});

N('el inicio manda a Google con PKCE y estado, y deja una cookie que solo viaja a /api/auth/google', async () => {
  const r = await inicio(new NextRequest(`${BASE}/api/auth/google?returnUrl=/compras`));
  assert.equal(r.status, 307);
  const u = new URL(r.headers.get('location')!);
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(u.searchParams.get('client_id'), process.env.GOOGLE_CLIENT_ID);
  assert.equal(u.searchParams.get('redirect_uri'), `${BASE}/api/auth/google/callback`);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256'); assert.ok(u.searchParams.get('code_challenge')!.length >= 40);
  assert.equal(u.searchParams.get('scope'), 'openid email profile');
  const c = r.headers.get('set-cookie')!;
  assert.match(c, new RegExp(`${COOKIE_GOOGLE}=`)); assert.match(c, /HttpOnly/i); assert.match(c, /Path=\/api\/auth\/google/); assert.match(c, /Max-Age=600/);
  assert.ok(!c.includes(u.searchParams.get('code_challenge')!), 'en la cookie va el verificador, no el desafío');
});

N('entra quien tiene cuenta: cae en su destino, con sesión válida, y su cuenta de Google queda fijada', async () => {
  pedidosAGoogle = [];
  const r = await viaje(claimsBuenos(M.ok), { returnUrl: '/compras' });
  assert.equal(destino(r), '/compras');
  const sesion = /licitapyme_session=([^;]+)/.exec(r.headers.get('set-cookie')!)![1];
  const u = await verificarToken(sesion);
  assert.equal(u?.email, M.ok); assert.equal((u as any)?.userId, ids.ok);
  assert.match(pedidosAGoogle[0].body, /code_verifier=/); assert.match(pedidosAGoogle[0].body, /client_secret=secreto-prueba/); assert.match(pedidosAGoogle[0].body, /grant_type=authorization_code/);
  const [[f]] = await pool.query('SELECT google_sub, ultimo_login FROM usuarios WHERE id = ?', [ids.ok]) as any;
  assert.equal(f.google_sub, 'sub-' + M.ok); assert.ok(f.ultimo_login);
  assert.equal(destino(await viaje(claimsBuenos(M.ok))), '/', 'sin returnUrl va a la raíz; y entra de nuevo con la misma cuenta');
  assert.match((await viaje(claimsBuenos(M.ok), { returnUrl: 'https://malo.com' })).headers.get('location')!, /^http:\/\/localhost:3000\/$/, 'no hay redirección a otro sitio');
});

N('rechazos: otra cuenta de Google con el mismo correo, correo sin verificar, sin cuenta, desactivada, empresa suspendida', async () => {
  assert.equal(destino(await viaje(claimsBuenos(M.ok, 'sub-de-otra-persona'))), '/login?error=google_otra_cuenta_google', 'la cuenta ya está fijada a otra de Google');
  assert.equal(destino(await viaje(claimsBuenos(M.ok, 'sub-' + M.ok, { email_verified: false }))), '/login?error=google_sin_verificar');
  assert.equal(destino(await viaje(claimsBuenos('nadie@google-test.invalid'))), '/login?error=google_sin_cuenta', 'Google NO crea cuentas');
  assert.equal(((await pool.query(`SELECT COUNT(*) n FROM usuarios WHERE email = 'nadie@google-test.invalid'`)) as any)[0][0].n, 0);
  assert.equal(destino(await viaje(claimsBuenos(M.baja))), '/login?error=google_desactivada');
  assert.equal(destino(await viaje(claimsBuenos(M.susp))), '/login?error=google_empresa_suspendida');
  for (const r of await Promise.all([M.baja, M.susp].map(m => viaje(claimsBuenos(m))))) assert.ok(!(r.headers.get('set-cookie') || '').includes('licitapyme_session=ey'), 'ninguno recibe sesión');
});

N('identificación falsa o dañada: otra aplicación, vencida, emisor ajeno, Google dice no, estado distinto, sin cookie, permiso negado', async () => {
  assert.equal(destino(await viaje(claimsBuenos(M.ok, 'sub-' + M.ok, { aud: 'otra-app.apps.googleusercontent.com' }))), '/login?error=google_error');
  assert.equal(destino(await viaje(claimsBuenos(M.ok, 'sub-' + M.ok, { exp: Math.floor(Date.now() / 1000) - 5 }))), '/login?error=google_error');
  assert.equal(destino(await viaje(claimsBuenos(M.ok, 'sub-' + M.ok, { iss: 'https://evil.example.com' }))), '/login?error=google_error');
  assert.equal(destino(await viaje(null, { status: 400 })), '/login?error=google_error');
  assert.equal(destino(await viaje(claimsBuenos(M.ok), { estado: 'estado-inventado' })), '/login?error=google_vencido', 'el estado debe coincidir con el de la cookie');
  assert.equal(destino(await viaje(claimsBuenos(M.ok), { sinCookie: true })), '/login?error=google_vencido');
  assert.equal(destino(await viaje(claimsBuenos(M.ok), { query: 'error=access_denied' })), '/login?error=google_cancelado');
  assert.equal(destino(await viaje(claimsBuenos(M.ok), { query: 'state=algo' })), '/login?error=google_vencido', 'sin código');
});

N('sin credenciales de Google no hay botón ni flujo', async () => {
  const id = process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_ID;
  assert.equal((await (await config()).json()).habilitado, false);
  assert.equal(destino(await inicio(new NextRequest(`${BASE}/api/auth/google`))), '/login?error=google_no_disponible');
  process.env.GOOGLE_CLIENT_ID = id;
  assert.equal((await (await config()).json()).habilitado, true);
});
