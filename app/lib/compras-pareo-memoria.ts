// app/lib/compras-pareo-memoria.ts
// MEMORIA DEL PAREO GLOBAL: si la pregunta a la IA es idéntica a una ya contestada, se usa esa respuesta en vez de pagarla de nuevo.
// Caso real (727202-72-LP26, 18-dic-2026): cada cotización subida volvía a preguntar por las ~80 del negocio; las mismas tandas se pagaron hasta 14 veces en un día.
// La clave es el texto COMPLETO de la pregunta: si cambia un producto, una cantidad, un precio o una línea, se pregunta de nuevo. Vive en el proceso (se vacía al reiniciar).
import { createHash } from 'node:crypto';
import { parseJsonIA } from '@/app/lib/json-ia';

type Respuesta = { content: string; finishReason: string | null };
type Llamar = (system: string, user: string) => Promise<Respuesta>;

const MAX_RESPUESTAS = 5_000;
const guardadas = new Map<string, Respuesta>();

/** Solo se recuerda una respuesta completa y legible: una cortada o rota se vuelve a pedir. */
const sirve = (r: Respuesta): boolean => r.finishReason !== 'length' && Array.isArray((parseJsonIA(r.content) as { asignaciones?: unknown } | null)?.asignaciones);

/** Envuelve la llamada a la IA para UNA corrida del pareo. `deNuevo` (botón «Corregir pareo») pregunta todo otra vez. */
export function conMemoriaDePareo(llamar: Llamar, deNuevo = false, memoria: Map<string, Respuesta> = guardadas): Llamar {
  const preguntadas = new Set<string>();
  return async (system, user) => {
    const clave = createHash('sha256').update(system).update('\u0000').update(user).digest('hex');
    // Repetida DENTRO de la misma corrida = el pareo insiste porque la IA no nombró esa línea: ahí sí hay que preguntar otra vez.
    const previa = deNuevo || preguntadas.has(clave) ? undefined : memoria.get(clave);
    preguntadas.add(clave);
    if (previa) return previa;
    const r = await llamar(system, user);
    if (sirve(r)) {
      memoria.delete(clave);
      memoria.set(clave, r);
      if (memoria.size > MAX_RESPUESTAS) memoria.delete(memoria.keys().next().value!);
    }
    return r;
  };
}
