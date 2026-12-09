// Le dice al formulario /ayuda si debe mostrar el reCAPTCHA y con qué clave pública (la clave del sitio no es secreta). Público (proxy.ts).
import { NextResponse } from 'next/server';
import { recaptchaActivo } from '@/app/lib/recaptcha';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ siteKey: recaptchaActivo() ? process.env.RECAPTCHA_SITE_KEY : null });
}
