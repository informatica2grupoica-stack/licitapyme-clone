// app/lib/auditor-lectura-vigente.ts
// Qué lectura de cada cotización se muestra en el Auditor: la última que salió BIEN. Un «Volver a leer» que falla (IA caída) agrega una fila con
// error; antes esa fila tapaba la lectura buena y la cotización quedaba sin productos (1274565-23-LE26, 23-dic-2026).
export interface FilaLectura { id: number; documento_url: string; error: string | null }

/** `filas` de la más nueva a la más vieja. `fallaPosterior` = error de la relectura que falló después de la buena. */
export function lecturasVigentes<T extends FilaLectura>(filas: T[]): Map<string, T & { fallaPosterior: string | null }> {
  const out = new Map<string, T & { fallaPosterior: string | null }>();
  for (const f of filas) {
    const ya = out.get(f.documento_url);
    if (!ya) out.set(f.documento_url, { ...f, fallaPosterior: null });
    else if (ya.error && !f.error) out.set(f.documento_url, { ...f, fallaPosterior: ya.error });
  }
  return out;
}
