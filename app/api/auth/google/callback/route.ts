// app/api/auth/google/callback/route.ts — regreso de Google: comprueba el estado, canjea el código y abre la sesión si hay cuenta.
import { NextRequest, NextResponse } from 'next/server';
import { crearToken } from '@/app/lib/auth';
import { ipDeRequest } from '@/app/lib/login-rate-limit';
import { prepararSesion } from '@/app/lib/login-comun';
import { googleConfigurado, datosDelCodigo, usuarioDeGoogle, destinoSeguro, baseDeLaApp, COOKIE_GOOGLE } from '@/app/lib/google-login';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const base = baseDeLaApp(req);
  const volver = (error: string) => {
    const r = NextResponse.redirect(`${base}/login?error=${error}`);
    r.cookies.set(COOKIE_GOOGLE, '', { path: '/api/auth/google', maxAge: 0 });
    return r;
  };
  try {
    if (!googleConfigurado()) return volver('google_no_disponible');
    const p = req.nextUrl.searchParams;
    if (p.get('error')) return volver('google_cancelado'); // la persona cerró o negó el permiso
    let guardado: { e: string; v: string; d: string };
    try { guardado = JSON.parse(req.cookies.get(COOKIE_GOOGLE)?.value || ''); } catch { return volver('google_vencido'); }
    const code = p.get('code');
    if (!code || !guardado?.e || p.get('state') !== guardado.e) return volver('google_vencido'); // estado distinto = posible intento ajeno

    const datos = await datosDelCodigo(code, guardado.v, `${base}/api/auth/google/callback`);
    const r = await usuarioDeGoogle(datos);
    if (!r.ok) return volver(`google_${r.motivo}`);

    const sesion = await prepararSesion(r.usuario, ipDeRequest(req), 'google');
    if ('error' in sesion) return volver(sesion.code === 'CLIENTE_NO_VIGENTE' ? 'google_empresa_suspendida' : 'google_error');

    const res = NextResponse.redirect(`${base}${destinoSeguro(guardado.d)}`);
    res.cookies.set('licitapyme_session', await crearToken(sesion.usuario), {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 60 * 60 * 24 * 7, path: '/',
    });
    res.cookies.set(COOKIE_GOOGLE, '', { path: '/api/auth/google', maxAge: 0 });
    return res;
  } catch (e) {
    console.error('[google-login] falló:', String(e));
    return volver('google_error');
  }
}
