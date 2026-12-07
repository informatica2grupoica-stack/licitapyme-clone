// app/lib/claude-notas.ts
// Lo que Claude va aprendiendo al hacer anexos (tabla claude_notas): reglas generales (empresa_id NULL) o de una
// empresa que postula. Valen para cualquier persona del cliente y se entregan una vez por licitación (listar_anexos).
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { reglaValida } from '@/app/lib/anexos-claude-corregir';
import { normalizarTexto } from '@/app/lib/anexos-claude-core';

const TOPE = 80;

export async function reglasPara(clienteId: number, empresaId: number | null) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, texto, empresa_id FROM claude_notas
      WHERE cliente_id = ? AND licitacion_codigo IS NULL AND aprobada = 1 AND (empresa_id IS NULL OR empresa_id = ?)
      ORDER BY id DESC LIMIT ${TOPE}`,
    [clienteId, empresaId ?? 0],
  );
  return rows.map(r => ({ regla_id: String(r.id), regla: r.texto as string, alcance: r.empresa_id ? 'esta empresa' : 'todas' }));
}

/** Guarda las reglas nuevas (las repetidas o con montos se ignoran) y devuelve las que quedaron guardadas. */
export async function guardarReglas(
  clienteId: number, empresaId: number | null, usuarioId: number, nuevas: { regla: string; solo_esta_empresa?: boolean }[],
): Promise<string[]> {
  if (!nuevas.length) return [];
  const vistas = new Set((await reglasPara(clienteId, empresaId)).map(r => normalizarTexto(r.regla)));
  const guardadas: string[] = [];
  for (const n of nuevas.slice(0, 10)) {
    const texto = String(n?.regla ?? '').trim();
    if (!reglaValida(texto) || vistas.has(normalizarTexto(texto)) || (n.solo_esta_empresa && !empresaId)) continue;
    vistas.add(normalizarTexto(texto));
    await pool.query<ResultSetHeader>(
      `INSERT INTO claude_notas (cliente_id, empresa_id, texto, aprobada, de_claude, creada_por, aprobada_por) VALUES (?, ?, ?, 1, 1, ?, ?)`,
      [clienteId, n.solo_esta_empresa ? empresaId : null, texto, usuarioId, usuarioId],
    );
    guardadas.push(texto);
  }
  return guardadas;
}

export async function olvidarRegla(clienteId: number, reglaId: number): Promise<boolean> {
  const [r] = await pool.query<ResultSetHeader>(`DELETE FROM claude_notas WHERE id = ? AND cliente_id = ?`, [reglaId, clienteId]);
  return r.affectedRows > 0;
}
