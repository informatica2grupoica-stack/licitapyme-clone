// app/lib/claude-conexion.ts
// Clave personal del conector de Claude (MCP). Cada persona genera la suya; se guarda solo la huella (migration-217).
// Multiempresa: la fila lleva cliente_id; hoy el conector atiende solo a Grupo ICA.
import { createHash, randomBytes } from 'node:crypto';
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { estadoVigente } from '@/app/lib/rol-vigente';
import { permisosDeUsuario } from '@/app/lib/api-auth';
import { CLIENTE_ICA } from '@/app/lib/tenant';

const huella = (clave: string) => createHash('sha256').update(clave).digest('hex');

export interface UsuarioConector { id: number; rol: 'admin' | 'usuario' | 'externo'; clienteId: number }

export async function estadoConexion(usuarioId: number): Promise<{ final: string; usadaEn: string | null; proyecto: string | null } | null> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT final, usada_en, proyecto_id FROM claude_conexion WHERE usuario_id = ? LIMIT 1', [usuarioId]);
  return rows[0] ? { final: rows[0].final, usadaEn: rows[0].usada_en, proyecto: rows[0].proyecto_id } : null;
}

export async function guardarProyecto(usuarioId: number, proyectoId: string | null): Promise<void> {
  await pool.query('UPDATE claude_conexion SET proyecto_id = ? WHERE usuario_id = ?', [proyectoId, usuarioId]);
}

/** Crea (o reemplaza) la clave. Se devuelve una sola vez. */
export async function crearClave(usuarioId: number, clienteId: number): Promise<string> {
  const clave = `lk_claude_${randomBytes(24).toString('base64url')}`;
  await pool.query(
    `INSERT INTO claude_conexion (usuario_id, cliente_id, clave_hash, final) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE cliente_id = VALUES(cliente_id), clave_hash = VALUES(clave_hash), final = VALUES(final), creada_en = NOW(), usada_en = NULL`,
    [usuarioId, clienteId, huella(clave), clave.slice(-4)],
  );
  return clave;
}

export async function borrarClave(usuarioId: number): Promise<void> {
  await pool.query('DELETE FROM claude_conexion WHERE usuario_id = ?', [usuarioId]);
}

/** Dueño de la clave, solo si sigue activo, es de Grupo ICA y tiene el permiso «Anexos». */
export async function usuarioDeClave(clave: string): Promise<UsuarioConector | null> {
  if (!clave.startsWith('lk_claude_')) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT c.usuario_id, u.rol, u.cliente_id FROM claude_conexion c
       JOIN usuarios u ON u.id = c.usuario_id AND u.cliente_id = c.cliente_id
      WHERE c.clave_hash = ? LIMIT 1`,
    [huella(clave)],
  );
  const fila = rows[0];
  if (!fila || fila.cliente_id !== CLIENTE_ICA) return null;
  const v = await estadoVigente(fila.usuario_id, fila.rol, fila.cliente_id);
  if (!v.activo || v.clienteId !== CLIENTE_ICA) return null;
  if (v.rol !== 'admin' && !(await permisosDeUsuario(fila.usuario_id, v.rol)).anexos) return null;
  await pool.query('UPDATE claude_conexion SET usada_en = NOW() WHERE usuario_id = ?', [fila.usuario_id]);
  return { id: fila.usuario_id, rol: v.rol, clienteId: v.clienteId };
}
