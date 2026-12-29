// PARTES DE UNA TRANSFERENCIA (docs/memoria/bancos.md, 2026-12-28). Repartir = la fila de banco_movimiento se divide en varias que SUMAN LO MISMO,
// cada una con su orden: así «Buscar pagos», «Quitar» y Conciliación la tratan como cualquier movimiento, sin columnas nuevas.
// Se reconocen porque comparten banco y N° de transacción, que el banco no repite entre transferencias. La primera parte conserva la huella
// original: al releer el banco la transferencia no vuelve a entrar.
import { createHash, randomUUID } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import pool from '@/app/lib/db';

const HERMANAS = `cliente_id = ? AND banco = ? AND documento = ? AND descripcion LIKE '%· RUT %'`;

async function enTransaccion<T>(hacer: (cx: PoolConnection) => Promise<T>): Promise<T> {
  const cx = await pool.getConnection();
  try {
    await cx.beginTransaction();
    const r = await hacer(cx);
    await cx.commit();
    return r;
  } catch (e) { await cx.rollback().catch(() => {}); throw e; } finally { cx.release(); }
}

/** Divide un movimiento LIBRE en los montos dados (tienen que sumar su cargo). Devuelve los id, en el mismo orden. */
export async function partirMovimiento(clienteId: number, id: number, montos: number[]): Promise<number[]> {
  return enTransaccion(async cx => {
    const [rows] = await cx.query<RowDataPacket[]>(`SELECT cargo, documento, descripcion FROM banco_movimiento WHERE id = ? AND cliente_id = ? AND pago_id IS NULL AND negocio_id IS NULL FOR UPDATE`, [id, clienteId]);
    const m = rows[0];
    if (!m) throw new Error('Esa transferencia ya no está libre. Vuelve a abrir la lista.');
    if (!m.documento || !String(m.descripcion).includes('· RUT ')) throw new Error('Solo se pueden repartir transferencias.');
    if (montos.length < 2 || montos.some(x => !Number.isInteger(x) || x <= 0) || montos.reduce((s, x) => s + x, 0) !== Number(m.cargo)) throw new Error('Las partes no suman el monto de la transferencia.');
    const ids = [id];
    await cx.query(`UPDATE banco_movimiento SET cargo = ? WHERE id = ?`, [montos[0], id]);
    for (const monto of montos.slice(1)) {
      const [r] = await cx.query(
        `INSERT INTO banco_movimiento (cliente_id, banco, huella, fecha, descripcion, documento, cargo, abono, saldo, leido_at)
         SELECT cliente_id, banco, ?, fecha, descripcion, documento, ?, 0, NULL, leido_at FROM banco_movimiento WHERE id = ?`,
        [createHash('sha1').update(`parte|${id}|${randomUUID()}`).digest('hex'), monto, id]);
      ids.push(Number((r as { insertId: number }).insertId));
    }
    return ids;
  });
}

/** Si TODAS las partes de la transferencia están libres, vuelve a ser una sola fila. Con alguna asignada no toca nada. */
export async function juntarPartes(clienteId: number, id: number): Promise<void> {
  await enTransaccion(async cx => {
    const [[m]] = await cx.query<RowDataPacket[]>(`SELECT banco, documento FROM banco_movimiento WHERE id = ? AND cliente_id = ?`, [id, clienteId]);
    if (!m?.documento) return;
    const [partes] = await cx.query<RowDataPacket[]>(`SELECT id, cargo, pago_id, negocio_id FROM banco_movimiento WHERE ${HERMANAS} ORDER BY id FOR UPDATE`, [clienteId, m.banco, m.documento]);
    if (partes.length < 2 || partes.some(p => p.pago_id != null || p.negocio_id != null)) return;
    await cx.query(`UPDATE banco_movimiento SET cargo = ? WHERE id = ?`, [partes.reduce((s, p) => s + Number(p.cargo), 0), partes[0].id]);
    await cx.query(`DELETE FROM banco_movimiento WHERE id IN (?)`, [partes.slice(1).map(p => p.id)]);
  });
}

/** Monto completo de la transferencia si está repartida; null si es una sola fila. */
export async function totalSiEsParte(clienteId: number, banco: string, documento: string | null): Promise<number | null> {
  if (!documento) return null;
  const [[r]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n, SUM(cargo) AS total FROM banco_movimiento WHERE ${HERMANAS}`, [clienteId, banco, documento]);
  return Number(r.n) > 1 ? Number(r.total) : null;
}
