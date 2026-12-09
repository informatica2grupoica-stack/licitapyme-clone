// app/lib/google-login.ts — entrar con Google (OAuth 2.0, flujo de código con PKCE).
// NO crea cuentas: solo deja entrar a quien YA tiene cuenta activa en LICITANK con ese mismo correo (las cuentas las crea un admin o la
// solicitud de alta). La primera vez que entra con Google se fija el identificador estable de su cuenta (`google_sub`); desde entonces
// solo esa cuenta de Google abre ese usuario (aunque alguien más lograra el mismo correo). Sin GOOGLE_CLIENT_ID/SECRET el botón no aparece.
import crypto from 'node:crypto';
import pool from '@/app/lib/db';

export const googleConfigurado = () => !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;
export const COOKIE_GOOGLE = 'lk_google';

const b64url = (b: Buffer) => b.toString('base64url');

/** Estado, verificador PKCE y destino: viajan en una cookie httpOnly firmada por el propio navegador-servidor (no por Google). */
export function nuevoIntento(returnUrl: string | null) {
  const estado = b64url(crypto.randomBytes(24)), verificador = b64url(crypto.randomBytes(48));
  return { estado, verificador, destino: destinoSeguro(returnUrl), desafio: b64url(crypto.createHash('sha256').update(verificador).digest()) };
}

/** Solo rutas internas: evita que el enlace de login mande a otro sitio («open redirect»). */
export function destinoSeguro(r: string | null | undefined): string {
  if (!r || typeof r !== 'string' || r.length > 300) return '/';
  if (!r.startsWith('/') || r.startsWith('//') || r.startsWith('/\\') || /[\r\n]/.test(r)) return '/';
  if (r.startsWith('/login') || r.startsWith('/api/')) return '/';
  return r;
}

export function urlGoogle(redirectUri: string, estado: string, desafio: string): string {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
    state: estado, code_challenge: desafio, code_challenge_method: 'S256', prompt: 'select_account', access_type: 'online',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export interface DatosGoogle { sub: string; email: string; emailVerificado: boolean; nombre: string | null }

/** Cambia el código por los datos de la persona. El id_token llega directo de Google por TLS (se pide con nuestra clave secreta), así que
 *  no hace falta verificar su firma; sí se comprueba que sea para NUESTRA aplicación, que no esté vencido y que el correo esté verificado. */
export async function datosDelCodigo(code: string, verificador: string, redirectUri: string): Promise<DatosGoogle> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, code_verifier: verificador, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri, grant_type: 'authorization_code',
    }),
  });
  if (!r.ok) throw new Error(`Google rechazó el código (${r.status})`);
  const idToken = String((await r.json()).id_token || '');
  const partes = idToken.split('.');
  if (partes.length !== 3) throw new Error('Respuesta de Google sin identificación');
  const c = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'));
  if (c.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error('La identificación no es para esta aplicación');
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(c.iss)) throw new Error('Emisor no válido');
  if (!c.exp || c.exp * 1000 < Date.now()) throw new Error('Identificación vencida');
  if (!c.sub || !c.email) throw new Error('Google no entregó el correo');
  return { sub: String(c.sub), email: String(c.email).toLowerCase().trim(), emailVerificado: c.email_verified === true || c.email_verified === 'true', nombre: c.name || null };
}

export type ResultadoGoogle =
  | { ok: true; usuario: { id: number; email: string; nombre: string | null; empresa: string | null; rol: string; cliente_id: number } }
  | { ok: false; motivo: 'sin_verificar' | 'sin_cuenta' | 'desactivada' | 'otra_cuenta_google' };

/** Decide qué usuario de LICITANK es esta cuenta de Google (y la fija la primera vez). */
export async function usuarioDeGoogle(g: DatosGoogle): Promise<ResultadoGoogle> {
  if (!g.emailVerificado) return { ok: false, motivo: 'sin_verificar' };
  const [rows] = await pool.query('SELECT id, email, nombre, empresa, rol, cliente_id, activo, google_sub FROM usuarios WHERE email = ? OR google_sub = ? LIMIT 2', [g.email, g.sub]);
  const lista = rows as any[];
  // Si esa cuenta de Google ya está fijada a un usuario, manda ese (aunque haya cambiado de correo en Google).
  const u = lista.find(x => x.google_sub === g.sub) || lista.find(x => x.email === g.email);
  if (!u) return { ok: false, motivo: 'sin_cuenta' };
  if (!u.activo) return { ok: false, motivo: 'desactivada' };
  if (u.google_sub && u.google_sub !== g.sub) return { ok: false, motivo: 'otra_cuenta_google' };
  if (!u.google_sub) await pool.query('UPDATE usuarios SET google_sub = ? WHERE id = ? AND google_sub IS NULL', [g.sub, u.id]);
  return { ok: true, usuario: u };
}

/** Dirección pública de la app (la que Google tiene registrada como «URI de redireccionamiento»). */
export const baseDeLaApp = (req: { nextUrl: { origin: string } }) => (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
