// app/lib/proveedor-sii-dte.ts
// ¿Puede este RUT emitir factura electrónica HOY? Consulta pública del SII, en vivo y sin captcha. Solo se envía el RUT.
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';

const URL_SII = 'https://palena.sii.cl/cvc_cgi/dte/ee_empresa_rut';
const ESPERA_MS = 6_000, VALE_MS = 6 * 3_600_000, PAUSA_MS = 60_000;
const guardadas = new Map<string, { puede: boolean; hasta: number }>();
let pausaHasta = 0;

/** true = factura afecta (33) o exenta (34) vigente; null = el SII respondió otra cosa y no se puede afirmar nada. */
export function leerAutorizacion(html: string): boolean | null {
  if (/no corresponde a una empresa autorizada/i.test(html)) return false;
  const filas = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(f => [...f[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(c => c[1].replace(/<[^>]+>|&nbsp;/g, ' ').trim()));
  if (!filas.some(f => /^Autorizado$/i.test(f[2] ?? '') && /^Desautorizado$/i.test(f[3] ?? ''))) return null;
  return filas.some(f => (f[0] === '33' || f[0] === '34') && !!f[2] && !f[3]);
}

/** null = no se pudo consultar. Guarda la respuesta 6 horas; si el SII falla, no insiste durante un minuto para no frenar la pantalla. */
export async function puedeFacturar(rut: string): Promise<boolean | null> {
  const plano = rutPlanoProveedor(rut), ya = guardadas.get(plano);
  if (ya && ya.hasta > Date.now()) return ya.puede;
  if (pausaHasta > Date.now()) return null;
  try {
    const r = await fetch(URL_SII, {
      method: 'POST', body: new URLSearchParams({ RUT_EMP: plano.slice(0, -1), DV_EMP: plano.slice(-1), ACEPTAR: 'Consultar' }), signal: AbortSignal.timeout(ESPERA_MS),
    });
    if (!r.ok) throw new Error(`respondió ${r.status}`);
    const puede = leerAutorizacion(Buffer.from(await r.arrayBuffer()).toString('latin1'));
    if (puede === null) throw new Error('cambió su página de consulta');
    guardadas.set(plano, { puede, hasta: Date.now() + VALE_MS });
    return puede;
  } catch (e) {
    pausaHasta = Date.now() + PAUSA_MS;
    console.error('[proveedor-sii-dte] El SII', String(e).slice(0, 150));
    return null;
  }
}
