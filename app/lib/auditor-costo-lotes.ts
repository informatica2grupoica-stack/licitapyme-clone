// app/lib/auditor-costo-lotes.ts
// Cómo se agrupan las opciones para la revisión de costo con IA. Aparte y sin imports: lo usan el servidor y la pantalla (el núcleo de costo arrastra la base).

/** Tope de opciones por consulta: más largo, la respuesta se acerca al límite de tiempo y de largo del modelo. */
export const OPCIONES_POR_CONSULTA = 10;

/** Junta las opciones que comparten exactamente los mismos documentos de costo, en lotes de a OPCIONES_POR_CONSULTA. */
export function lotesDeCosto<T>(opciones: T[], documentosDe: (o: T) => number[]): T[][] {
  const grupos = new Map<string, T[]>();
  for (const o of opciones) {
    const clave = [...new Set(documentosDe(o))].sort((a, b) => a - b).join(',');
    grupos.set(clave, [...(grupos.get(clave) ?? []), o]);
  }
  return [...grupos.values()].flatMap(g => Array.from({ length: Math.ceil(g.length / OPCIONES_POR_CONSULTA) }, (_, i) => g.slice(i * OPCIONES_POR_CONSULTA, (i + 1) * OPCIONES_POR_CONSULTA)));
}
