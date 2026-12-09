// reCAPTCHA v2 («No soy un robot») para el formulario público /ayuda. Se activa solo si están RECAPTCHA_SITE_KEY y RECAPTCHA_SECRET_KEY
// (una sola cuenta de Google para todo LICITANK); sin ellas el formulario funciona igual, protegido por el campo trampa y los topes por IP y correo.

export const recaptchaActivo = () => !!(process.env.RECAPTCHA_SITE_KEY && process.env.RECAPTCHA_SECRET_KEY);

export type ResultadoCaptcha = { ok: true } | { ok: false; motivo: 'falta' | 'invalido' };

// Errores de Google que NO son culpa de la persona: claves mal puestas en el servidor. Ahí no se bloquea el canal de ayuda (es el que usa
// quien no puede entrar); se deja el error en el log y siguen valiendo el campo trampa y los topes.
const ERRORES_DE_CONFIGURACION = ['missing-input-secret', 'invalid-input-secret', 'bad-request'];

export async function verificarRecaptcha(token: unknown, ip?: string | null): Promise<ResultadoCaptcha> {
  if (!recaptchaActivo()) return { ok: true };
  const t = typeof token === 'string' ? token.trim() : '';
  if (!t) return { ok: false, motivo: 'falta' };
  try {
    const cuerpo = new URLSearchParams({ secret: process.env.RECAPTCHA_SECRET_KEY!, response: t });
    if (ip && ip !== 'desconocida') cuerpo.set('remoteip', ip);
    const r = await fetch('https://www.google.com/recaptcha/api/siteverify', { method: 'POST', body: cuerpo, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { console.error('[recaptcha] Google respondió', r.status, '— se deja pasar'); return { ok: true }; }
    const d = await r.json() as { success?: boolean; 'error-codes'?: string[] };
    if (d.success) return { ok: true };
    const codigos = d['error-codes'] || [];
    if (codigos.some(c => ERRORES_DE_CONFIGURACION.includes(c))) { console.error('[recaptcha] configuración inválida:', codigos.join(','), '— se deja pasar'); return { ok: true }; }
    return { ok: false, motivo: 'invalido' };
  } catch (e) {
    console.error('[recaptcha] no se pudo consultar a Google — se deja pasar:', String(e));
    return { ok: true };
  }
}
