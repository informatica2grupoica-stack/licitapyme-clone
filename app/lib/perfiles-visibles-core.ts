// «Ver licitaciones de otros perfiles», pero solo de ALGUNOS (p. ej. un jefe de área: solo su gente).
// Se guarda en usuarios.permisos como `perfiles_visibles: number[]`. Vacío o sin la clave = ve a todos.

/** Ids cuyos negocios puede ver (siempre incluye el propio), o null si no tiene límite. Un admin nunca lo tiene. */
export function limiteDePerfiles(permisos: unknown, userId: number, rol: string | null | undefined): number[] | null {
  if (rol === 'admin') return null;
  let p: any = permisos;
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { return null; } }
  const ids = Array.isArray(p?.perfiles_visibles) ? p.perfiles_visibles.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : [];
  return ids.length ? [...new Set<number>([userId, ...ids])] : null;
}
