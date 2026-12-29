// app/lib/asistente-recuerdos.ts
// LO QUE EL EQUIPO LE ENSEÑA AL ASISTENTE (dueño, 28-dic-2026), tabla asistente_recuerdo. El asistente propone, la persona confirma con un botón
// y desde ahí vale para todas las licitaciones de esa empresa-cliente. Mientras la tabla no exista (migration-234) la función no aparece.
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { reglaValida } from '@/app/lib/anexos-claude-corregir';
import { normalizarTexto } from '@/app/lib/anexos-claude-core';
import { ahoraChileSQL } from '@/app/lib/tz';

/** Los que lee el asistente en cada pregunta: los más nuevos. */
const TOPE = 60;
const LARGO = 300;

export interface Recuerdo { id: number; texto: string; licitacion: string; por: string | null; porId: number; fecha: string }

/** Una frase que sirva para otras licitaciones: sin montos ni datos bancarios (lo lee todo el equipo, también quien no ve costos). */
export const recuerdoValido = (texto: string): boolean => texto.length <= LARGO && reglaValida(texto);

/** null = todavía no existe la tabla. */
export async function recuerdosDe(clienteId: number): Promise<Recuerdo[] | null> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT r.id, r.texto, r.licitacion_codigo, r.creado_por, u.nombre, DATE_FORMAT(r.creado_at, '%d-%m-%Y') AS fecha
         FROM asistente_recuerdo r LEFT JOIN usuarios u ON u.id = r.creado_por
        WHERE r.cliente_id = ? AND r.borrado_at IS NULL ORDER BY r.id DESC LIMIT ${TOPE}`, [clienteId]);
    return rows.map(r => ({ id: r.id, texto: r.texto, licitacion: r.licitacion_codigo, por: r.nombre ?? null, porId: r.creado_por, fecha: r.fecha }));
  } catch (e) {
    if ((e as { code?: string }).code === 'ER_NO_SUCH_TABLE') return null;
    throw e;
  }
}

/** La frase sirve a todos, pero de quién y de qué licitación salió solo lo ve un admin o quien la enseñó. */
export const sinOrigenAjeno = (rs: Recuerdo[], u: { id: number; rol?: string | null }): Recuerdo[] =>
  rs.map(r => (u.rol === 'admin' || r.porId === u.id ? r : { ...r, por: null, licitacion: '' }));

/** Guarda lo que la persona confirmó. Si ya estaba, no lo repite. */
export async function guardarRecuerdo(clienteId: number, usuarioId: number, codigo: string, texto: string): Promise<void> {
  const ya = await recuerdosDe(clienteId);
  if (ya?.some(r => normalizarTexto(r.texto) === normalizarTexto(texto))) return;
  await pool.query<ResultSetHeader>(
    'INSERT INTO asistente_recuerdo (cliente_id, texto, licitacion_codigo, creado_por, creado_at) VALUES (?, ?, ?, ?, ?)',
    [clienteId, texto, codigo, usuarioId, ahoraChileSQL()]);
}

/** Lo borra quien lo enseñó o un administrador. false = no existe, es de otra empresa o no le corresponde. */
export async function borrarRecuerdo(clienteId: number, usuario: { id: number; rol: string }, id: number): Promise<boolean> {
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE asistente_recuerdo SET borrado_por = ?, borrado_at = ? WHERE id = ? AND cliente_id = ? AND borrado_at IS NULL ${usuario.rol === 'admin' ? '' : 'AND creado_por = ?'}`,
    [usuario.id, ahoraChileSQL(), id, clienteId, ...(usuario.rol === 'admin' ? [] : [usuario.id])]);
  return r.affectedRows > 0;
}

/** Bloque para el asistente. '' si no hay nada. */
export const recuerdosParaIA = (rs: Recuerdo[]): string =>
  rs.map(r => `- ${r.texto} (lo dijo ${r.por ?? 'el equipo'} el ${r.fecha}${r.licitacion ? `, en ${r.licitacion}` : ''})`).join('\n');
