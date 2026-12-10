// app/lib/postulacion-cajas.ts
// Caja de Mercado Público que una persona eligió para cada archivo (migration-222). Si la migración no está aplicada,
// leer devuelve vacío (manda la regla automática) y guardar avisa. Quien llama comprueba ANTES que el negocio es de su cliente.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import type { CategoriaArchivo } from '@/app/lib/anexos-claude-postulacion-core';

export const CAJAS_MP: CategoriaArchivo[] = ['administrativo', 'tecnico', 'economico'];
const sinTabla = (e: unknown) => (e as { code?: string })?.code === 'ER_NO_SUCH_TABLE';

export async function leerCajas(negocioId: number): Promise<Record<number, CategoriaArchivo>> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT c.documento_id, c.caja FROM postulacion_archivo_caja c
         JOIN negocios n ON n.id = c.negocio_id AND n.cliente_id = c.cliente_id WHERE c.negocio_id = ?`, [negocioId]);
    return Object.fromEntries(rows.map(r => [r.documento_id, r.caja as CategoriaArchivo]));
  } catch (e) {
    if (sinTabla(e)) return {};
    throw e;
  }
}

/** false = falta aplicar la migración. */
export async function guardarCaja(clienteId: number, negocioId: number, documentoId: number, caja: CategoriaArchivo, usuarioId: number): Promise<boolean> {
  try {
    await pool.query(
      `INSERT INTO postulacion_archivo_caja (cliente_id, negocio_id, documento_id, caja, usuario_id) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE caja = VALUES(caja), usuario_id = VALUES(usuario_id)`,
      [clienteId, negocioId, documentoId, caja, usuarioId]);
    return true;
  } catch (e) {
    if (sinTabla(e)) return false;
    throw e;
  }
}
