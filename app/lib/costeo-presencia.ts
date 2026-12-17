// QUIÉN ESTÁ EN CADA COSTEO (17-dic-2026). En memoria: el servidor es un solo proceso Node (igual que sse-bus).
// Cada pantalla abierta late cada pocos segundos; sin latido en 45 s se da por cerrada.
export interface PersonaEnCosteo { id: number; nombre: string; sinGuardar: boolean }

const VENCE_MS = 45_000;
const g = globalThis as any;
const salas: Map<number, Map<number, PersonaEnCosteo & { visto: number }>> = g.__costeoPresencia ?? (g.__costeoPresencia = new Map());

export function latirEnCosteo(negocioId: number, persona: PersonaEnCosteo, ahora = Date.now()): PersonaEnCosteo[] {
  const sala = salas.get(negocioId) ?? new Map();
  salas.set(negocioId, sala);
  sala.set(persona.id, { ...persona, visto: ahora });
  for (const [id, p] of sala) if (ahora - p.visto > VENCE_MS) sala.delete(id);
  return [...sala.values()].map(({ id, nombre, sinGuardar }) => ({ id, nombre, sinGuardar }));
}
