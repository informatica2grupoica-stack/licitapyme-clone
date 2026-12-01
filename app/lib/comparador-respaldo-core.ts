// app/lib/comparador-respaldo-core.ts
// RESPALDO DEL COMPARADOR DE FICHAS (Compras). Puro (sin red ni base), para poder probarlo. Caso 759-30-LE26 (1-dic-2026): «Comparar» usaba solo
// Kimi y las líneas donde no respondía a tiempo quedaban con «Request timed out.» y sin comparar. Decisión del dueño: si Kimi falla (tiempo, saldo
// u otra cosa) compara GLM y, si no, DeepSeek, y SIEMPRE se dice por qué falló y quién comparó (nunca en silencio).

export interface MotorRespaldo {
  /** Nombre que ve la persona. */
  nombre: string;
  /** Id real del modelo: se guarda con el resultado. */
  modelo: string;
  /** Tope de este intento (ms). */
  topeMs: number;
  proveedorPreferido?: string;
  modeloPreferido?: string;
}

/** El navegador corta una respuesta a los 300 s: los tres intentos tienen que caber antes. */
export const TOPE_TOTAL_MS = 285_000;
const MINIMO_INTENTO_MS = 15_000;

/** El error técnico del proveedor, dicho para una persona. */
export function motivoLegible(error: unknown): string {
  const s = (error instanceof Error ? error.message : String(error ?? '')).replace(/\s+/g, ' ').trim();
  if (/\b1113\b|\b402\b|insufficient|balance|no resource package|recharge|quota|credits|arrearage|suspended/i.test(s)) return 'la cuenta no tiene saldo';
  if (/timed? ?out|timeout|ETIMEDOUT|aborted/i.test(s)) return 'no respondió a tiempo';
  if (/\b401\b|\b403\b|invalid.{0,10}key|authentication/i.test(s)) return 'la clave de la cuenta fue rechazada';
  if (/\b429\b|rate limit|overloaded/i.test(s)) return 'está saturado o llegó a su límite de llamadas';
  if (/\b50\d\b|ECONNRESET|ECONNREFUSED|fetch failed|connection error|socket hang up/i.test(s)) return 'el servicio no está respondiendo';
  return s.slice(0, 140) || 'error sin detalle';
}

export interface ResultadoMotores<T> {
  valor: T; motor: MotorRespaldo;
  /** null si respondió el primero. */
  aviso: string | null;
}

/** Prueba los motores en orden. `llamar` debe lanzar si falla O si la respuesta no sirve. Ningún intento pasa del tiempo que queda. */
export async function compararConRespaldo<T>(motores: MotorRespaldo[], llamar: (m: MotorRespaldo, topeMs: number) => Promise<T>,
  opciones: { totalMs?: number; ahora?: () => number } = {}): Promise<ResultadoMotores<T>> {
  const ahora = opciones.ahora ?? Date.now;
  const fin = ahora() + (opciones.totalMs ?? TOPE_TOTAL_MS);
  const fallos: string[] = [];
  for (const m of motores) {
    const queda = fin - ahora();
    if (queda < MINIMO_INTENTO_MS) { fallos.push(`${m.nombre}: no quedó tiempo para probarlo`); continue; }
    try {
      const valor = await llamar(m, Math.min(m.topeMs, queda));
      return { valor, motor: m, aviso: fallos.length ? `Comparó ${m.nombre} (respaldo). ${fallos.join('. ')}.` : null };
    } catch (e) {
      fallos.push(`${m.nombre}: ${motivoLegible(e)}`);
    }
  }
  throw new Error(fallos.length ? `${fallos.join('. ')}.` : 'No hay ninguna IA configurada para comparar.');
}
