// app/lib/claude-notas.ts
// Memoria de Claude: notas del equipo que Claude lee antes de trabajar. Una nota vale para una licitación
// o para todas las de una empresa que postula. Lo que propone Claude no se usa hasta que una persona lo aprueba.
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';

export type Alcance = 'licitacion' | 'empresa';
export interface Nota { id: number; texto: string; alcance: Alcance; aprobada: boolean; deClaude: boolean; autor: string | null }
/** El negocio desde el que se mira: sus notas y las de su empresa. */
export interface DondeNota { clienteId: number; codigo: string; empresaId: number | null }

const LARGO = { min: 5, max: 600 };
const DEL_NEGOCIO = 'cliente_id = ? AND (licitacion_codigo = ? OR empresa_id = ?)';
const delNegocio = (d: DondeNota) => [d.clienteId, d.codigo, d.empresaId];

export async function notasDe(d: DondeNota): Promise<Nota[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT c.id, c.texto, c.empresa_id, c.aprobada, c.de_claude, u.nombre AS autor
       FROM claude_notas c LEFT JOIN usuarios u ON u.id = c.creada_por
      WHERE c.cliente_id = ? AND (c.licitacion_codigo = ? OR c.empresa_id = ?)
      ORDER BY c.aprobada, c.id DESC`,
    delNegocio(d),
  );
  return rows.map(r => ({
    id: r.id, texto: r.texto, alcance: r.empresa_id ? 'empresa' : 'licitacion',
    aprobada: !!r.aprobada, deClaude: !!r.de_claude, autor: r.autor,
  }));
}

/** Solo las aprobadas, tal como las recibe Claude. */
export async function notasParaClaude(d: DondeNota) {
  return (await notasDe(d)).filter(n => n.aprobada)
    .map(n => ({ vale_para: n.alcance === 'empresa' ? 'todas las licitaciones de la empresa' : 'esta licitación', nota: n.texto }));
}

/** Devuelve el motivo si no se pudo guardar, o null. */
export async function crearNota(d: DondeNota, usuarioId: number, texto: unknown, alcance: unknown, deClaude: boolean): Promise<string | null> {
  const limpio = String(texto ?? '').replace(/\s+/g, ' ').trim();
  if (limpio.length < LARGO.min || limpio.length > LARGO.max) return `La nota debe tener entre ${LARGO.min} y ${LARGO.max} caracteres.`;
  if (alcance !== 'licitacion' && alcance !== 'empresa') return 'Indica si la nota es de la licitación o de la empresa.';
  if (alcance === 'empresa' && !d.empresaId) return 'Falta elegir la empresa que postula.';
  const [codigo, empresaId] = alcance === 'empresa' ? [null, d.empresaId] : [d.codigo, null];
  const [ya] = await pool.query<RowDataPacket[]>(
    'SELECT id FROM claude_notas WHERE cliente_id = ? AND licitacion_codigo <=> ? AND empresa_id <=> ? AND texto = ? LIMIT 1',
    [d.clienteId, codigo, empresaId, limpio],
  );
  if (ya.length) return 'Esa nota ya está guardada.';
  await pool.query<ResultSetHeader>(
    `INSERT INTO claude_notas (cliente_id, licitacion_codigo, empresa_id, texto, aprobada, de_claude, creada_por, aprobada_por)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.clienteId, codigo, empresaId, limpio, !deClaude, deClaude, usuarioId, deClaude ? null : usuarioId],
  );
  return null;
}

export async function aprobarNota(d: DondeNota, id: number, usuarioId: number): Promise<boolean> {
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE claude_notas SET aprobada = 1, aprobada_por = ? WHERE id = ? AND ${DEL_NEGOCIO}`, [usuarioId, id, ...delNegocio(d)],
  );
  return r.affectedRows > 0;
}

export async function borrarNota(d: DondeNota, id: number): Promise<boolean> {
  const [r] = await pool.query<ResultSetHeader>(`DELETE FROM claude_notas WHERE id = ? AND ${DEL_NEGOCIO}`, [id, ...delNegocio(d)]);
  return r.affectedRows > 0;
}
