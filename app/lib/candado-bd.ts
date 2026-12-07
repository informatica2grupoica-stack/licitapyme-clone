// app/lib/candado-bd.ts
// Una sola ejecución a la vez de una escritura externa que no se puede deshacer (crear en Obuma). El candado es de MySQL, así que
// vale entre pestañas, personas y procesos que usen la misma base.
import pool from '@/app/lib/db';

const colas = new Map<string, Promise<unknown>>();

/** `esperaSeg` 0 = si está tomado, se rechaza con `ocupado`; mayor = hace fila. La fila se arma primero en el proceso para no gastar una
 *  conexión del pool por cada persona esperando (quien tiene el turno necesita otras para trabajar). */
export function conCandado<T>(nombre: string, ocupado: string, fn: () => Promise<T>, esperaSeg = 0): Promise<T> {
  const correr = async () => {
    const cx = await pool.getConnection();
    try {
      const [[l]] = await cx.query('SELECT GET_LOCK(?, ?) AS ok', [nombre, esperaSeg]) as any;
      if (Number(l?.ok) !== 1) throw new Error(ocupado);
      try { return await fn(); }
      finally { await cx.query('SELECT RELEASE_LOCK(?)', [nombre]); }
    } finally { cx.release(); }
  };
  if (!esperaSeg) return correr();
  const turno = (colas.get(nombre) ?? Promise.resolve()).catch(() => {}).then(correr);
  colas.set(nombre, turno);
  return turno;
}
