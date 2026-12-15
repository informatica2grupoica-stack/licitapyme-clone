// app/lib/viabilidad-turnos.ts
// VARIAS VIABILIDADES A LA VEZ (pedido del dueño, 30-nov-2026, pensando en multiempresa). Antes solo la cola «al
// asignar» iba de a una: el botón y los informes de otras empresas partían todos juntos (5 a la vez el 30-nov), y los
// registros salían mezclados, sin decir de qué licitación era cada línea. Aquí:
//  · tope GENERAL de análisis simultáneos (VIABILIDAD_MAX_SIMULTANEAS, 3 por defecto);
//  · un cliente nunca ocupa todos los turnos (deja uno libre); Grupo ICA, la plataforma, puede usar los 3;
//  · al liberarse un turno entra primero la empresa que menos tiene corriendo, y entre iguales, la que llegó antes;
//  · cada línea del registro dentro de un análisis lleva [código] (y la empresa si no es Grupo ICA).
// La app corre en UN proceso: el estado vive en globalThis. Con más de una instancia habría que pasarlo a la base.

import { AsyncLocalStorage } from 'node:async_hooks';

const CLIENTE_PLATAFORMA = 1;
// Si un análisis quedara colgado, su turno se libera solo (más que el tope más largo de las rutas, 20 min).
const RETENCION_MAXIMA_MS = 30 * 60_000;

interface Espera { clienteId: number; entrar: () => void }
interface Estado { total: number; activos: Map<number, number>; cola: Espera[]; contexto: AsyncLocalStorage<{ codigo: string; clienteId: number }>; registro: boolean }
const g = globalThis as unknown as { __viabTurnos?: Estado };
const estado: Estado = g.__viabTurnos ?? (g.__viabTurnos = { total: 0, activos: new Map(), cola: [], contexto: new AsyncLocalStorage(), registro: false });

export const maximoSimultaneo = () => Math.max(1, Number(process.env.VIABILIDAD_MAX_SIMULTANEAS) || 3);
// Grupo ICA (la plataforma) puede usar todos los turnos; un cliente deja siempre uno libre para las demás empresas.
const maximoPorEmpresa = (clienteId: number) => clienteId === CLIENTE_PLATAFORMA ? maximoSimultaneo() : Math.max(1, maximoSimultaneo() - 1);

const corriendo = (clienteId: number) => estado.activos.get(clienteId) || 0;
const puedeEntrar = (clienteId: number) => estado.total < maximoSimultaneo() && corriendo(clienteId) < maximoPorEmpresa(clienteId);

function ocupar(clienteId: number): void {
  estado.total++;
  estado.activos.set(clienteId, corriendo(clienteId) + 1);
}

function repartir(): void {
  for (;;) {
    let elegida = -1;
    estado.cola.forEach((e, i) => {
      if (puedeEntrar(e.clienteId) && (elegida < 0 || corriendo(e.clienteId) < corriendo(estado.cola[elegida].clienteId))) elegida = i;
    });
    if (elegida < 0) return;
    const [e] = estado.cola.splice(elegida, 1);
    ocupar(e.clienteId);
    e.entrar();
  }
}

function soltar(clienteId: number): void {
  estado.total--;
  estado.activos.set(clienteId, corriendo(clienteId) - 1);
  repartir();
}

function marcarRegistro(): void {
  if (estado.registro) return;
  estado.registro = true;
  for (const k of ['log', 'warn', 'error'] as const) {
    const original = console[k].bind(console);
    console[k] = (...args: unknown[]) => {
      const c = estado.contexto.getStore();
      if (!c) return original(...args);
      original(`[${c.codigo}${c.clienteId === CLIENTE_PLATAFORMA ? '' : ` · empresa ${c.clienteId}`}]`, ...args);
    };
  }
}

export const situacionTurnos = () => ({ corriendo: estado.total, esperando: estado.cola.length, maximo: maximoSimultaneo() });

/**
 * Corre `fn` cuando haya turno. Es reentrante: quien ya tiene turno no pide otro (una ruta lo toma antes de poner su
 * plazo máximo, para que la espera no cuente, y el motor de adentro no vuelve a hacer fila).
 */
export async function conTurno<T>(codigo: string, clienteId: number, fn: () => Promise<T>, alEsperar?: (delante: number) => void): Promise<T> {
  if (estado.contexto.getStore()) return fn();
  marcarRegistro();
  if (estado.cola.length === 0 && puedeEntrar(clienteId)) ocupar(clienteId);
  else {
    const turno = new Promise<void>(entrar => { estado.cola.push({ clienteId, entrar }); });
    console.log(`[viabilidad-turnos] ${codigo} (empresa ${clienteId}) espera turno: ${estado.total} corriendo, ${estado.cola.length} en fila.`);
    try { alEsperar?.(estado.cola.length - 1); } catch { /* el aviso de espera no puede romper la fila */ }
    repartir(); // si lo que había delante no puede entrar (tope de su empresa), esta pasa ya
    await turno;
  }
  let libre = false;
  const liberar = () => { if (!libre) { libre = true; soltar(clienteId); } };
  const seguro = setTimeout(liberar, RETENCION_MAXIMA_MS);
  (seguro as { unref?: () => void }).unref?.();
  try {
    return await estado.contexto.run({ codigo, clienteId }, fn);
  } finally {
    clearTimeout(seguro);
    liberar();
  }
}
