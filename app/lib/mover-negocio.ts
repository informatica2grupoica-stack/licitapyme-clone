// app/lib/mover-negocio.ts
// REASIGNAR = MOVER EL MISMO NEGOCIO, nunca partirlo en dos ni borrar el de otra persona.
// Caso real (759-38-LE26, 24-dic-2026): reasignar desde el radar desactivó el negocio ganado, con su costeo, Auditor y Compras,
// y creó uno vacío para la otra persona. Lo usan los dos caminos que reasignan: asignar-licitacion.ts y PATCH /api/negocios/[id].
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';

/** Cambia el responsable del negocio conservando su id, y con él todo su trabajo. Lanza si falla: nada queda a medias. */
export async function moverNegocio(negocioId: number, nuevo: number, por: number): Promise<void> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [filas] = await conn.query<RowDataPacket[]>(`SELECT asignado_a, licitacion_codigo FROM negocios WHERE id = ? FOR UPDATE`, [negocioId]);
    const neg = filas[0];
    if (!neg) throw new Error('El negocio ya no existe.');
    if (Number(neg.asignado_a) !== nuevo) {
      // La unique (asignado_a, licitacion_codigo) no mira `activo`: si quien recibe ya tuvo esta licitación, esa fila choca. Antes se
      // borraba, aunque tuviera trabajo. Ahora queda inactiva a nombre del responsable anterior: las dos filas intercambian dueño.
      const [otras] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM negocios WHERE licitacion_codigo = ? AND asignado_a = ? AND id <> ? FOR UPDATE`, [neg.licitacion_codigo, nuevo, negocioId]);
      const otra: number | undefined = otras[0]?.id;
      if (otra) {
        await conn.query(`UPDATE comentarios_negocio SET negocio_id = ? WHERE negocio_id = ?`, [negocioId, otra]);
        // UPDATE IGNORE: la etiqueta que el negocio vigente ya tiene se queda en la otra fila.
        await conn.query(`UPDATE IGNORE negocios_etiquetas SET negocio_id = ? WHERE negocio_id = ?`, [negocioId, otra]);
        // Código provisorio solo dentro de la transacción: libera la unique para el intercambio.
        await conn.query(`UPDATE negocios SET activo = FALSE, licitacion_codigo = CONCAT('~', id) WHERE id = ?`, [otra]);
      }
      await conn.query(`UPDATE negocios SET asignado_a = ?, asignado_por = ?, updated_at = ? WHERE id = ?`, [nuevo, por, ahoraChileSQL(), negocioId]);
      if (otra) await conn.query(`UPDATE negocios SET asignado_a = ?, licitacion_codigo = ? WHERE id = ?`, [neg.asignado_a, neg.licitacion_codigo, otra]);
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}
