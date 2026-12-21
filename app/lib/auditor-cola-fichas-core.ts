// app/lib/auditor-cola-fichas-core.ts
// Reglas puras (sin base de datos ni IA) de la cola de fichas técnicas del Auditor. Lo que lee y compara de verdad
// vive en auditor-cola-fichas.ts; aquí solo se decide: qué errores se reintentan, cuánto se espera, cómo se cuenta el avance.

export type EstadoFicha =
  | 'EN_COLA' | 'LEYENDO' | 'LEIDA' | 'ASIGNANDO' | 'ASIGNADA' | 'COMPARANDO'   // en camino
  | 'LISTA' | 'SIN_ASIGNAR' | 'ERROR';                                          // terminales

export const TERMINALES: EstadoFicha[] = ['LISTA', 'SIN_ASIGNAR', 'ERROR'];
export const esTerminal = (e: string) => (TERMINALES as string[]).includes(e);

/** Estado «trabajando» → estado de espera al que vuelve si quien lo tomó se cayó (la app se reinició a mitad). */
export const ESPERA_DE: Record<'LEYENDO' | 'ASIGNANDO' | 'COMPARANDO', EstadoFicha> = { LEYENDO: 'EN_COLA', ASIGNANDO: 'LEIDA', COMPARANDO: 'ASIGNADA' };

/** Una tarea tomada que no da señales en este tiempo se da por abandonada. Debe superar la comparación más lenta (1-3 min con reintento). */
export const TOMADA_VENCE_MIN = 12;
export const MAX_INTENTOS = 3;
/** Cuántas hacen a la vez (el pool de MySQL es de 20 y la IA tiene tope por minuto): leer es lo más pesado, asignar es barato. */
const tope = (nombre: string, porDefecto: number) => { const n = Number(process.env[nombre]); return Number.isInteger(n) && n >= 1 && n <= 12 ? n : porDefecto; };
export const TOPES = {
  leer: tope('AUDITOR_COLA_LEER', 3), asignar: tope('AUDITOR_COLA_ASIGNAR', 2),
  comparar: tope('AUDITOR_COLA_COMPARAR', 4),   // la comparación con IA es el tramo lento (1-3 min): se puede subir con la variable si la IA aguanta
};

/** Minutos de espera antes del reintento n (1 = primer reintento). */
export const esperaReintentoMin = (intentos: number) => [1, 3, 8][Math.min(Math.max(intentos, 1), 3) - 1];

const TRANSITORIO = /timed? ?out|timeout|tiempo|429|502|503|504|fetch failed|failed to fetch|econnreset|etimedout|socket hang up|rate.?limit|demasiad|saturad|overloaded|temporar/i;
const DEFINITIVO = /no existe|ya no existe|no es una ficha|no pertenece|vac[ií]o/i;

/** Un error al LEER o ASIGNAR: se reintenta salvo que sea definitivo. (Leer falla a veces por la IA: vale el reintento.) */
export function clasificarError(msg: string): 'reintentar' | 'error' {
  if (DEFINITIVO.test(msg)) return 'error';
  return 'reintentar';
}

/** Un error al COMPARAR. «manual» = no es una falla: ese ítem no se compara con IA y lo revisa una persona. */
export function clasificarErrorComparar(msg: string): 'manual' | 'reintentar' | 'error' {
  if (/v[ií]a liviana|no tiene requisitos t[eé]cnicos|ning[uú]n requisito de las bases|no tiene opciones en v[ií]a completa/i.test(msg)) return 'manual';
  if (/ning[uú]na opci[oó]n de la l[ií]nea tiene documentos le[ií]dos/i.test(msg)) return 'reintentar';
  if (/ya no existe en el costeo|no existe en este negocio/i.test(msg)) return 'error';
  return TRANSITORIO.test(msg) ? 'reintentar' : 'error';
}

export interface ResultadoComparacion { cumple: number; noCumple: number; faltaDato: number; manual: number; errores: number }
export const sinResultado = (): ResultadoComparacion => ({ cumple: 0, noCumple: 0, faltaDato: 0, manual: 0, errores: 0 });

/** Veredicto de UNA ficha según sus opciones: una que no cumple manda; luego lo que falta; luego lo manual; solo es «cumple» si todo cumple. */
export function veredictoDe(r: ResultadoComparacion): 'NO_CUMPLE' | 'REVISAR' | 'MANUAL' | 'CUMPLE' {
  if (r.noCumple > 0) return 'NO_CUMPLE';
  // Sin ninguna comparación hecha nunca se da por cumplido: se pide revisar.
  if (r.cumple + r.faltaDato + r.manual + r.errores === 0) return 'REVISAR';
  if (r.faltaDato > 0 || r.errores > 0) return 'REVISAR';
  if (r.manual > 0 && r.cumple === 0) return 'MANUAL';
  if (r.manual > 0) return 'REVISAR';
  return 'CUMPLE';
}

export interface FilaCola { estado: string; resultado?: Partial<ResultadoComparacion> | null }
export interface AvanceCola {
  total: number; enCola: number; leyendo: number; asignando: number; comparando: number;
  listas: number; sinAsignar: number; conError: number;
  cumplen: number; noCumplen: number; revisar: number; manuales: number;
  pendientes: number; terminado: boolean;
}

/** Cuenta el avance para la barra («30 fichas: 12 listas · 6 comparando · 12 en cola») y el resumen final. */
export function resumirCola(filas: FilaCola[]): AvanceCola {
  const a: AvanceCola = { total: filas.length, enCola: 0, leyendo: 0, asignando: 0, comparando: 0, listas: 0, sinAsignar: 0, conError: 0, cumplen: 0, noCumplen: 0, revisar: 0, manuales: 0, pendientes: 0, terminado: false };
  for (const f of filas) {
    switch (f.estado) {
      case 'EN_COLA': a.enCola++; break;
      case 'LEYENDO': a.leyendo++; break;
      case 'LEIDA': case 'ASIGNANDO': a.asignando++; break;
      case 'ASIGNADA': case 'COMPARANDO': a.comparando++; break;
      case 'SIN_ASIGNAR': a.sinAsignar++; break;
      case 'ERROR': a.conError++; break;
      case 'LISTA': {
        a.listas++;
        const r = { ...sinResultado(), ...(f.resultado || {}) };
        const v = veredictoDe(r);
        if (v === 'CUMPLE') a.cumplen++; else if (v === 'NO_CUMPLE') a.noCumplen++; else if (v === 'MANUAL') a.manuales++; else a.revisar++;
        break;
      }
    }
  }
  a.pendientes = a.enCola + a.leyendo + a.asignando + a.comparando;
  a.terminado = a.total > 0 && a.pendientes === 0;
  return a;
}

/** Semáforo: como mucho `n` tareas a la vez en este proceso (se comparte entre la pasada del cron y la que arranca al subir). */
export function crearSemaforo(n: number) {
  let activas = 0;
  return {
    libres: () => Math.max(0, n - activas),
    activas: () => activas,
    tomar: () => { if (activas >= n) return false; activas++; return true; },
    soltar: () => { activas = Math.max(0, activas - 1); },
  };
}
export type Semaforo = ReturnType<typeof crearSemaforo>;
