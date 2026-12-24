// app/lib/ia-saldos-proveedor.ts
// Saldo que queda en cada cuenta de IA, preguntado al proveedor en el momento (Gasto de IA). Server-only: usa las llaves del .env.
// Solo Kimi y DeepSeek publican una consulta de saldo. Z.AI y Claude no: ahí el saldo va null y la pantalla manda a su página (nunca se estima).
import { cortadaPorSaldo } from '@/app/lib/ia-saldo';

export interface SaldoProveedor {
  proveedor: string;            // igual que ia_uso.proveedor
  nombre: string;
  saldoUSD: number | null;      // null = el proveedor no lo informa o no respondió
  motivo: string | null;        // por qué no hay número
  sinSaldo: boolean;            // la última llamada fue rechazada por falta de saldo
  recarga: string;
}

const numero = (v: unknown): number | null => {
  const n = v === null || v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Respuesta de api.moonshot.ai/v1/users/me/balance. `available_balance` = efectivo + cupones, en USD. */
export const saldoDeKimi = (j: any): number | null => numero(j?.data?.available_balance);

/** Respuesta de api.deepseek.com/user/balance. Puede traer una fila por moneda: solo sirve la de dólares. */
export const saldoDeDeepSeek = (j: any): number | null =>
  numero((Array.isArray(j?.balance_infos) ? j.balance_infos : []).find((b: any) => b?.currency === 'USD')?.total_balance);

const CUENTAS: Array<{ proveedor: string; nombre: string; llave: string; recarga: string; url?: string; leer?: (j: any) => number | null }> = [
  { proveedor: 'kimi', nombre: 'Kimi', llave: 'KIMI_API_KEY', recarga: 'https://platform.kimi.ai/console/pay', url: 'https://api.moonshot.ai/v1/users/me/balance', leer: saldoDeKimi },
  { proveedor: 'zai', nombre: 'GLM (Z.AI)', llave: 'ZAI_API_KEY', recarga: 'https://z.ai/manage-apikey/billing' },
  { proveedor: 'deepseek', nombre: 'DeepSeek', llave: 'DEEPSEEK_API_KEY', recarga: 'https://platform.deepseek.com/usage', url: 'https://api.deepseek.com/user/balance', leer: saldoDeDeepSeek },
  { proveedor: 'anthropic', nombre: 'Claude (API)', llave: 'ANTHROPIC_API_KEY', recarga: 'https://platform.claude.com/settings/billing' },
];

/** El saldo de las cuentas que tienen llave configurada. Un proveedor caído no corta a los demás. */
export async function saldosDeIA(): Promise<SaldoProveedor[]> {
  return Promise.all(CUENTAS.filter(c => process.env[c.llave]).map(async c => {
    const base = {
      proveedor: c.proveedor, nombre: c.nombre, recarga: c.recarga,
      sinSaldo: (c.proveedor === 'zai' && (cortadaPorSaldo('texto') || cortadaPorSaldo('ocr'))) || (c.proveedor === 'anthropic' && cortadaPorSaldo('claude')),
    };
    if (!c.url || !c.leer) return { ...base, saldoUSD: null, motivo: 'No informa su saldo a otros sistemas' };
    try {
      const r = await fetch(c.url, { headers: { Authorization: `Bearer ${process.env[c.llave]}` }, cache: 'no-store', signal: AbortSignal.timeout(12_000) });
      const saldoUSD = r.ok ? c.leer(await r.json()) : null;
      return { ...base, saldoUSD, motivo: saldoUSD === null ? 'No respondió, intenta de nuevo' : null };
    } catch {
      return { ...base, saldoUSD: null, motivo: 'No respondió, intenta de nuevo' };
    }
  }));
}
