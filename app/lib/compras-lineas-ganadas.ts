// Lectura de lo que necesita la regla de líneas ganadas (compras-lineas-ganadas-core.ts): acta guardada de MP (nunca llama a MP),
// costeo y, si alguien ya respondió «¿Qué líneas ganamos?», su respuesta. La tabla cuelga de negocios (hereda el cliente por negocio_id).
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { lineasDelCosteo } from '@/app/lib/auditor-compras-core';
import type { EstadoCosteoEditor } from '@/app/lib/costeo-editor';
import { decidirLineasGanadas, TOLERANCIA_GANADAS, type DecisionGanadas, type LineaDeActa, type VentaDeFila } from '@/app/lib/compras-lineas-ganadas-core';

const filasDeVenta = (estado: EstadoCosteoEditor): VentaDeFila[] => lineasDelCosteo(estado)
  .filter(l => l.ofertamos && !l.esGastoExtra)
  .map(l => ({ linea: l.lineaReal, venta: (l.cantidad ?? 0) * (l.precioVentaUnitario ?? 0), cantidad: l.cantidad, detalle: l.detalle }));

/** Respuestas guardadas por negocio. Sin la tabla (nadie ha respondido todavía) devuelve vacío. */
export async function lineasManuales(ids: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  if (!ids.length) return out;
  try {
    const [rows] = await pool.query('SELECT negocio_id, lineas_json FROM compras_lineas_ganadas WHERE negocio_id IN (?)', [ids]) as any;
    for (const r of rows as any[]) out.set(Number(r.negocio_id), (JSON.parse(r.lineas_json) as unknown[]).map(Number));
  } catch (e: any) { if (e?.code !== 'ER_NO_SUCH_TABLE') throw e; }
  return out;
}

/** Guarda (o borra, con null = volver a lo automático) la respuesta de una persona. */
export async function guardarLineasGanadas(negocioId: number, lineas: number[] | null, actorId: number, actorNombre: string | null): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_lineas_ganadas (
    negocio_id INT NOT NULL PRIMARY KEY, lineas_json VARCHAR(2000) NOT NULL,
    definido_por INT NULL, definido_por_nombre VARCHAR(150) NULL, definido_at DATETIME NOT NULL) DEFAULT CHARSET=utf8mb4`);
  if (lineas == null) { await pool.query('DELETE FROM compras_lineas_ganadas WHERE negocio_id = ?', [negocioId]); return; }
  await pool.query('REPLACE INTO compras_lineas_ganadas (negocio_id, lineas_json, definido_por, definido_por_nombre, definido_at) VALUES (?,?,?,?,?)',
    [negocioId, JSON.stringify(lineas), actorId, actorNombre, ahoraChileSQL()]);
}

/** Decisión de un negocio. null = no aplica (costeo sin venta) o no se pudo leer: la venta queda como estaba. */
export async function ganadasDeNegocio(e: {
  codigo: string; clienteId: number; estado: EstadoCosteoEditor; ocNeto: number | null; manual: number[] | null;
  /** Leer el acta aunque los totales ya cuadren (para marcar productos hace falta reconocer cada línea). */
  siempreActa?: boolean;
}): Promise<DecisionGanadas | null> {
  try {
    const filas = filasDeVenta(e.estado);
    const total = filas.reduce((s, f) => s + f.venta, 0);
    if (!(total > 0)) return null;
    // Si todo el costeo ya cuadra con la OC no hace falta leer el acta (el panel calcula decenas de negocios de una vez).
    const cuadraTodo = !e.siempreActa && !e.manual && e.ocNeto != null && e.ocNeto > 0 && Math.abs(total - e.ocNeto) <= Math.max(10, e.ocNeto * TOLERANCIA_GANADAS);
    let acta: LineaDeActa[] = [];
    if (!cuadraTodo) {
      const { obtenerAdjudicacion } = await import('@/app/lib/adjudicacion');
      const a = await obtenerAdjudicacion(e.codigo, { sinRed: true, clienteId: e.clienteId });
      if (a?.esAdjudicada) acta = (a.lineasAdjudicadas || []) as LineaDeActa[];
    }
    return decidirLineasGanadas({ filas, acta, ocNeto: e.ocNeto, manual: e.manual });
  } catch (err) {
    console.error('[compras] líneas ganadas no calculables:', String(err).slice(0, 150));
    return null;
  }
}

/** El mismo costeo sin las filas de las líneas que no se ganaron. */
export function costeoSinLineas(estado: EstadoCosteoEditor, excluir: number[]): EstadoCosteoEditor {
  if (!excluir.length) return estado;
  const fuera = new Set(lineasDelCosteo(estado).filter(l => !l.esGastoExtra && l.lineaReal != null && excluir.includes(l.lineaReal)).map(l => l.id));
  return { ...estado, grupos: (estado.grupos || []).map(g => ({ ...g, filas: (g.filas || []).filter(f => !fuera.has(f.id)) })) };
}
