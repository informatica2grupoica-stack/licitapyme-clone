// app/api/auth/google/route.ts — inicio de «Entrar con Google»: guarda estado + verificador PKCE en una cookie y manda a Google.
import { NextRequest, NextResponse } from 'next/server';
import { googleConfigurado, nuevoIntento, urlGoogle, baseDeLaApp, COOKIE_GOOGLE } from '@/app/lib/google-login';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';


export async function GET(req: NextRequest) {
  const base = baseDeLaApp(req);
  if (!googleConfigurado()) return NextResponse.redirect(`${base}/login?error=google_no_disponible`);
  const intento = nuevoIntento(req.nextUrl.searchParams.get('returnUrl'));
  const res = NextResponse.redirect(urlGoogle(`${base}/api/auth/google/callback`, intento.estado, intento.desafio));
  res.cookies.set(COOKIE_GOOGLE, JSON.stringify({ e: intento.estado, v: intento.verificador, d: intento.destino }), {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 600, path: '/api/auth/google',
  });
  return res;
}
