// app/lib/facturas-recibidas-mes.ts
// FACTURAS RECIBIDAS DEL MES, leídas de Obuma (comprasDte.list: más nuevas primero) y unidas con la OC del mismo proveedor y monto.
// Lo que una persona asignó a mano (tabla factura_recibida_oc, migration-225) manda sobre la unión automática.
// Costo: 1 a 4 llamadas a Obuma por lectura (100 documentos cada una); se guarda 3 minutos para no gastar el cupo diario
// (1.500 por método, docs/memoria/obuma-api.md). Las asignaciones NO se guardan en ese caché: se leen siempre frescas.
// La cuenta de Obuma del .env es de Grupo ICA (cliente 1): otra empresa necesitará la suya.
import pool from '@/app/lib/db';
import { listarComprasDte, type ObumaDte } from '@/app/lib/obuma';
import { delMes, inicioDeMes, TIPOS_QUE_AVISAN, unirConOc, type UnionOc } from '@/app/lib/facturas-recibidas-core';

export interface FacturaDelMes {
  id: string; tipo: string; folio: string; proveedor: string; proveedorId: string; rut: string; fecha: string; recepcion: string | null;
  neto: number | null; iva: number | null; total: number;
  /** Enlace al XML en Obuma; null = Obuma la registró desde el SII sin el documento. */
  xmlUrl: string | null;
  /** false = nadie la ha ingresado todavía como compra en Obuma. */
  registrada: boolean;
  union: UnionOc;
}
type Base = Omit<FacturaDelMes, 'union'> & { automaticas: string[] };

const VIDA_MS = 3 * 60_000;
const MAX_PAGINAS = 4;
let guardado: { en: number; desde: string; filas: Base[] } | null = null;

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const horaValida = (v: unknown) => { const s = String(v ?? ''); return s && !s.startsWith('0000') ? s : null; };

/** Asignaciones guardadas {dte_id → folio de OC}. Sin la tabla (migration-225 sin aplicar) no hay asignaciones y no se cae. */
async function asignaciones(clienteId: number): Promise<Map<string, string>> {
  const [rows] = await pool.query('SELECT dte_id, oc_folio FROM factura_recibida_oc WHERE cliente_id = ?', [clienteId])
    .catch(() => [[]]) as unknown as [{ dte_id: string; oc_folio: string }[]];
  return new Map(rows.map(r => [String(r.dte_id), String(r.oc_folio)]));
}

export async function facturasDelMes(clienteId: number, hoy = new Date().toISOString().slice(0, 10), forzar = false): Promise<{ desde: string; filas: FacturaDelMes[]; leidoEn: number }> {
  const desde = inicioDeMes(hoy);
  if (forzar || !guardado || guardado.desde !== desde || Date.now() - guardado.en >= VIDA_MS) {
    const crudas: ObumaDte[] = [];
    for (let page = 1; page <= MAX_PAGINAS; page++) {
      const r = await listarComprasDte({ limit: 100, page });
      const datos = r.data || [];
      crudas.push(...datos);
      // Vienen las más nuevas primero: cuando la última ya es de un mes anterior, no hace falta seguir.
      if (datos.length < 100 || String(datos[datos.length - 1]?.dte_fecha ?? '').slice(0, 10) < desde) break;
    }
    const base = delMes(
      crudas.filter(d => TIPOS_QUE_AVISAN.includes(String(d.dte_tipo))).map(d => ({ d, fecha: String(d.dte_fecha ?? '').slice(0, 10), recepcion: horaValida(d.dte_fecharecepcion_xml) ?? horaValida(d.dte_fecharecepcion_sii) })),
      desde,
    );
    const filas: Base[] = [];
    for (const { d, fecha, recepcion } of base) {
      const total = Number(d.dte_total) || 0;
      // Las OC salen de la copia diaria de Obuma (obuma_registro): una OC creada hoy todavía puede no estar.
      const [ocs] = await pool.query(
        `SELECT folio FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND contraparte_id = ? AND ABS(total - ?) <= 100 ORDER BY fecha DESC LIMIT 5`,
        [clienteId, d.rel_proveedor_id, total]).catch(() => [[]]) as unknown as [{ folio: string }[]];
      const iva = num(d.dte_total_iva);
      filas.push({
        id: String(d.dte_id), tipo: String(d.dte_tipo), folio: String(d.dte_folio), proveedor: String(d.dte_razonsocial_emisor ?? ''), proveedorId: String(d.rel_proveedor_id ?? ''),
        rut: String(d.dte_rut_emisor ?? ''), fecha, recepcion, neto: iva != null ? total - iva : null, iva, total,
        xmlUrl: d.s3_link ? String(d.s3_link) : null, registrada: Number(d.rel_compra_id) > 0, automaticas: ocs.map(o => String(o.folio)),
      });
    }
    guardado = { en: Date.now(), desde, filas };
  }
  const asignadas = await asignaciones(clienteId);
  return {
    desde, leidoEn: guardado.en,
    filas: guardado.filas.map(({ automaticas, ...f }) => ({ ...f, union: unirConOc(f.tipo, automaticas, asignadas.get(f.id)) })),
  };
}

export interface OcCandidata { folio: string; fecha: string | null; total: number | null; estado: string | null }

/** Las OC más recientes del proveedor, para elegir a cuál pertenece la factura (copia diaria de Obuma). */
export async function ocsDelProveedor(clienteId: number, proveedorId: string): Promise<OcCandidata[]> {
  if (!proveedorId) return [];
  const [rows] = await pool.query(
    `SELECT folio, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, total, estado FROM obuma_registro
      WHERE cliente_id = ? AND entidad = 'compra_oc' AND contraparte_id = ? ORDER BY fecha DESC LIMIT 20`,
    [clienteId, proveedorId]).catch(() => [[]]) as unknown as [{ folio: string; fecha: string | null; total: string | number | null; estado: string | null }[]];
  return rows.map(r => ({ folio: String(r.folio), fecha: r.fecha, total: r.total == null ? null : Number(r.total), estado: r.estado }));
}

/** Guarda (o cambia) la OC de una factura. Falla si la OC no existe en la copia de Obuma de esta empresa. */
export async function asignarFacturaAOc(clienteId: number, dteId: string, ocFolio: string, usuarioId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const [[oc]] = await pool.query(`SELECT folio FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND folio = ? LIMIT 1`, [clienteId, ocFolio]) as unknown as [{ folio: string }[]];
  if (!oc) return { ok: false, error: `No encontré la OC ${ocFolio} en Obuma.` };
  await pool.query(
    `INSERT INTO factura_recibida_oc (cliente_id, dte_id, oc_folio, asignado_por) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE oc_folio = VALUES(oc_folio), asignado_por = VALUES(asignado_por), asignado_at = NOW()`,
    [clienteId, dteId, ocFolio, usuarioId]);
  return { ok: true };
}

export async function quitarAsignacion(clienteId: number, dteId: string): Promise<void> {
  await pool.query('DELETE FROM factura_recibida_oc WHERE cliente_id = ? AND dte_id = ?', [clienteId, dteId]);
}
