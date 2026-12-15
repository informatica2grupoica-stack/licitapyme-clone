// app/lib/banco-extension-avisos.ts
// Fallos que la extensión de Chrome de BancoEstado le avisa a Licitank (docs/memoria/bancos.md, 2026-12-15).
// Solo texto corto y sin datos del banco: versión, Chrome, paso y causa. Se guarda por cliente_id cuando quien avisa tenía sesión.
import pool from '@/app/lib/db';

const TOPE_DIA = 500;                 // tope global por día: una ruta pública no puede llenar la base
let tablaLista = false;

async function asegurarTabla() {
  if (tablaLista) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS banco_extension_aviso (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, cliente_id INT NULL, usuario_id INT NULL, equipo VARCHAR(16) NOT NULL,
    version VARCHAR(16) NULL, chrome VARCHAR(8) NULL, pagina VARCHAR(120) NULL, paso VARCHAR(200) NULL, titulo VARCHAR(80) NOT NULL,
    causa VARCHAR(500) NULL, detalle VARCHAR(1500) NULL, creado_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX ix_bea_fecha (creado_at), INDEX ix_bea_cliente (cliente_id, creado_at)) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
  tablaLista = true;
}

const texto = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

export interface AvisoLimpio { equipo: string; version: string; chrome: string; pagina: string; paso: string; titulo: string; causa: string; detalle: string }

/** Deja solo los campos esperados, con su largo máximo. null si no trae lo mínimo. */
export function limpiarAviso(b: unknown): AvisoLimpio | null {
  const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
  const equipo = texto(o.equipo, 16).replace(/[^a-z0-9]/gi, ''), titulo = texto(o.titulo, 80);
  if (!equipo || !titulo) return null;
  const lineas = Array.isArray(o.detalle) ? o.detalle.slice(0, 12).map(l => texto(l, 200)).filter(Boolean).join(' | ') : texto(o.detalle, 1500);
  return { equipo, titulo, version: texto(o.version, 16), chrome: texto(o.chrome, 8), pagina: texto(o.pagina, 120), paso: texto(o.paso, 200), causa: texto(o.causa, 500), detalle: lineas.slice(0, 1500) };
}

export async function guardarAviso(a: AvisoLimpio, clienteId: number | null, usuarioId: number | null): Promise<boolean> {
  await asegurarTabla();
  const [[n]] = await pool.query(`SELECT COUNT(*) n FROM banco_extension_aviso WHERE creado_at > NOW() - INTERVAL 1 DAY`) as any;
  if (Number(n.n) >= TOPE_DIA) return false;
  await pool.query(
    `INSERT INTO banco_extension_aviso (cliente_id, usuario_id, equipo, version, chrome, pagina, paso, titulo, causa, detalle) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [clienteId, usuarioId, a.equipo, a.version || null, a.chrome || null, a.pagina || null, a.paso || null, a.titulo, a.causa || null, a.detalle || null]);
  return true;
}

export interface FilaAviso { id: number; equipo: string; version: string | null; chrome: string | null; pagina: string | null; paso: string | null; titulo: string; causa: string | null; detalle: string | null; creado: string; con_sesion: boolean }

/** Avisos de una empresa. Los sin sesión (cliente_id NULL) los ve solo quien administra la plataforma. */
export async function listarAvisos(clienteId: number, incluirSinSesion: boolean, limite = 100): Promise<FilaAviso[]> {
  await asegurarTabla();
  const [rows] = await pool.query(
    `SELECT id, equipo, version, chrome, pagina, paso, titulo, causa, detalle, DATE_FORMAT(creado_at, '%Y-%m-%d %H:%i') AS creado, (cliente_id IS NOT NULL) AS con_sesion
       FROM banco_extension_aviso WHERE cliente_id = ? ${incluirSinSesion ? 'OR cliente_id IS NULL' : ''} ORDER BY id DESC LIMIT ?`, [clienteId, limite]) as any;
  return (rows as any[]).map(r => ({ ...r, con_sesion: Boolean(r.con_sesion) }));
}
