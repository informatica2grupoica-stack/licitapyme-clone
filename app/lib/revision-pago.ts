// app/lib/revision-pago.ts
// Junta lo que ya tenemos de las facturas y pagos de cada proveedor para revision-pago-core.ts. Todo sale de la copia de Obuma y de LICITANK: no gasta cupo ni IA.
import pool from '@/app/lib/db';
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';
import { asignaciones, enlazadasPorDocumento } from '@/app/lib/facturas-recibidas-mes';
import { efectoNotas } from '@/app/lib/facturas-recibidas-core';
import { notasDeCredito } from '@/app/lib/facturas-recibidas-notas';
import type { FacturaVista } from '@/app/lib/revision-pago-core';

export interface DatosRevision { recibidas: (FacturaVista & { recibidaSii: string | null })[]; pagos: { ocFolio: string; monto: number; fecha: string }[] }

/** Por RUT sin puntos ni guion. null = no se pudo leer: se avisa, no se da por revisado. */
export async function datosDeRevision(clienteId: number, rutsCrudos: string[]): Promise<Map<string, DatosRevision> | null> {
  const ruts = [...new Set(rutsCrudos.map(rutPlanoProveedor))].filter(Boolean), out = new Map<string, DatosRevision>(ruts.map(r => [r, { recibidas: [], pagos: [] }]));
  if (!ruts.length) return out;
  const RUT = (c: string) => `UPPER(REPLACE(REPLACE(${c}, '.', ''), '-', ''))`;
  try {
    const [[filas], [hechos], [enCamino], aMano, porDocumento] = await Promise.all([
      pool.query(
        `SELECT obuma_id AS id, tipo_dcto AS tipo, CAST(folio AS UNSIGNED) AS folio, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, total, contraparte_id AS prov, ${RUT('contraparte_rut')} AS rut,
                JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.dte_fecharecepcion_sii')) AS sii
           FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_dte' AND tipo_dcto IN ('33','34') AND fecha IS NOT NULL AND ${RUT('contraparte_rut')} IN (?)`, [clienteId, ruts]),
      pool.query(
        `SELECT DISTINCT p.id, p.oc_folio AS ocFolio, p.monto, DATE_FORMAT(p.fecha, '%Y-%m-%d') AS fecha, ${RUT('o.proveedor_rut')} AS rut
           FROM compras_oc_pago p JOIN negocios n ON n.id = p.negocio_id JOIN obuma_compras o ON o.folio = p.oc_folio WHERE n.cliente_id = ? AND p.monto > 0 AND ${RUT('o.proveedor_rut')} IN (?)`, [clienteId, ruts]),
      pool.query(
        `SELECT oc_folio AS ocFolio, monto, DATE_FORMAT(created_at, '%Y-%m-%d') AS fecha, ${RUT('proveedor_rut')} AS rut FROM compras_solicitud_pago
          WHERE cliente_id = ? AND estado IN ('POR_REVISAR','SUBIDO') AND ${RUT('proveedor_rut')} IN (?)`, [clienteId, ruts]),
      asignaciones(clienteId), enlazadasPorDocumento(clienteId),
    ]) as any;
    for (const p of [...hechos, ...enCamino] as { ocFolio: string; monto: string; fecha: string; rut: string }[]) out.get(p.rut)?.pagos.push({ ocFolio: String(p.ocFolio), monto: Number(p.monto), fecha: p.fecha });
    // Solo importan las notas de crédito de los últimos meses: una factura repetida es de los últimos 30 días.
    const provs = [...new Set((filas as { prov: string | null }[]).map(f => String(f.prov ?? '')))].filter(Boolean);
    const desde = new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10), notas = provs.length ? await notasDeCredito(clienteId, desde, provs) : [];
    for (const f of filas as any[]) {
      const total = Number(f.total) || 0, suyas = notas.filter(n => n.proveedorId === String(f.prov) && n.afectaTipo === f.tipo && Number(n.afectaFolio) === Number(f.folio));
      out.get(f.rut)?.recibidas.push({
        id: String(f.id), tipo: f.tipo, folio: Number(f.folio), fecha: f.fecha, total, oc: aMano.get(String(f.id)) ?? porDocumento.get(`${f.prov}|${f.tipo}|${f.folio}`) ?? null,
        anulada: efectoNotas(total, suyas) === 'ANULADA', recibidaSii: f.sii && f.sii !== 'null' && !f.sii.startsWith('0000') ? f.sii : null,
      });
    }
    return out;
  } catch (e) { console.error('[revision-pago]', String(e).slice(0, 200)); return null; }
}
