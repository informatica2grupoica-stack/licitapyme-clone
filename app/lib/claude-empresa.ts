// app/lib/claude-empresa.ts
// Lo que Claude sabe de la empresa que postula: su guía de llenado (migration-220) y sus documentos guardados en Empresas.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { descargarYExtraerTexto } from '@/app/lib/document-extraction';
import { esDocumentoBancario } from '@/app/lib/anexos-claude-core';

export const LARGO_GUIA = 20_000;
export interface DocumentoEmpresa { id: number; tipo: string; titulo: string; descripcion: string | null; nombre: string | null; url: string | null }

/** Los documentos de la empresa, sin los bancarios (nunca salen hacia Claude). */
export async function documentosDeEmpresa(clienteId: number, empresaId: number): Promise<DocumentoEmpresa[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT d.id, d.tipo, d.titulo, d.descripcion, d.nombre, d.url
       FROM empresa_documentos d JOIN empresas e ON e.id = d.empresa_id AND e.cliente_id = ?
      WHERE d.empresa_id = ? ORDER BY d.tipo, d.orden, d.id`,
    [clienteId, empresaId],
  );
  return (rows as unknown as DocumentoEmpresa[]).filter(d => !esDocumentoBancario(`${d.titulo} ${d.nombre ?? ''}`));
}

/** Texto de un documento (Word, Excel o PDF, también escaneado), o null si no se puede leer. */
export async function textoDeDocumento(d: DocumentoEmpresa): Promise<string | null> {
  if (!d.url) return null;
  const r = await descargarYExtraerTexto(d.url, d.nombre ?? d.titulo);
  return r?.texto?.trim() || null;
}

export async function guiaDe(clienteId: number, empresaId: number): Promise<string> {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT texto FROM claude_guia WHERE cliente_id = ? AND empresa_id = ? LIMIT 1', [clienteId, empresaId],
  );
  return rows[0]?.texto ?? '';
}

/** Devuelve el motivo si no se pudo guardar, o null. Una guía vacía se borra. */
export async function guardarGuia(clienteId: number, empresaId: number, usuarioId: number, texto: unknown): Promise<string | null> {
  const limpio = String(texto ?? '').trim();
  if (limpio.length > LARGO_GUIA) return `La guía puede tener hasta ${LARGO_GUIA.toLocaleString('es-CL')} caracteres.`;
  if (!limpio) await pool.query('DELETE FROM claude_guia WHERE cliente_id = ? AND empresa_id = ?', [clienteId, empresaId]);
  else {
    await pool.query(
      `INSERT INTO claude_guia (cliente_id, empresa_id, texto, actualizada_por) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE texto = VALUES(texto), actualizada_por = VALUES(actualizada_por)`,
      [clienteId, empresaId, limpio, usuarioId],
    );
  }
  return null;
}
