// app/lib/claude-pedidos.ts
// Pedidos de anexos (migration-227): el equipo los pide en LICITANK y un administrador los aprueba y ejecuta
// desde su Claude (conector MCP). Así nadie más necesita conectar Claude y no se usa la API.
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';

export interface PedidoDeNegocio {
  estado: 'PENDIENTE' | 'HECHO' | 'RECHAZADO'; pidio: string | null; creadoEn: string; resumen: string | null;
}

/** El último pedido del negocio. null también si falta la migration-227: la pantalla sigue funcionando sin pedidos. */
export async function ultimoPedido(clienteId: number, negocioId: number): Promise<PedidoDeNegocio | null> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT p.estado, u.nombre AS pidio, p.creado_en AS creadoEn, p.resumen
         FROM claude_pedido p LEFT JOIN usuarios u ON u.id = p.usuario_id
        WHERE p.cliente_id = ? AND p.negocio_id = ? ORDER BY p.id DESC LIMIT 1`,
      [clienteId, negocioId],
    );
    return (rows[0] as PedidoDeNegocio | undefined) ?? null;
  } catch (e) {
    if ((e as { code?: string }).code === 'ER_NO_SUCH_TABLE') return null;
    throw e;
  }
}

/** Un solo pendiente por negocio: si ya hay uno, se actualiza. */
export async function pedirAnexos(clienteId: number, negocioId: number, usuarioId: number, firmar: boolean, nota: string): Promise<void> {
  const datos = [usuarioId, firmar, nota.trim().slice(0, 500) || null];
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE claude_pedido SET usuario_id = ?, firmar = ?, nota = ? WHERE cliente_id = ? AND negocio_id = ? AND estado = 'PENDIENTE'`,
    [...datos, clienteId, negocioId],
  );
  if (!r.affectedRows) {
    await pool.query('INSERT INTO claude_pedido (usuario_id, firmar, nota, cliente_id, negocio_id) VALUES (?, ?, ?, ?, ?)', [...datos, clienteId, negocioId]);
  }
}

export async function pedidosPendientes(clienteId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT p.id AS pedido_id, n.licitacion_codigo AS codigo, n.licitacion_nombre AS nombre, e.razon_social AS empresa,
            n.licitacion_cierre AS cierre, u.nombre AS pidio, p.creado_en AS pedido_en, p.firmar, p.nota
       FROM claude_pedido p
       JOIN negocios n ON n.id = p.negocio_id AND n.cliente_id = p.cliente_id AND n.activo = TRUE
       LEFT JOIN empresas e ON e.id = n.empresa_id
       LEFT JOIN usuarios u ON u.id = p.usuario_id
      WHERE p.cliente_id = ? AND p.estado = 'PENDIENTE'
      ORDER BY n.licitacion_cierre < NOW(), n.licitacion_cierre ASC LIMIT 50`,
    [clienteId],
  );
  return rows.map(r => ({ ...r, firmar: !!r.firmar }));
}

/** false si ese pedido no existe en el cliente o ya estaba resuelto. */
export async function resolverPedido(clienteId: number, pedidoId: number, hecho: boolean, resumen: string, usuarioId: number): Promise<boolean> {
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE claude_pedido SET estado = ?, resumen = ?, resuelto_por = ?, resuelto_en = NOW()
      WHERE id = ? AND cliente_id = ? AND estado = 'PENDIENTE'`,
    [hecho ? 'HECHO' : 'RECHAZADO', resumen.trim().slice(0, 2000) || null, usuarioId, pedidoId, clienteId],
  );
  return r.affectedRows > 0;
}
