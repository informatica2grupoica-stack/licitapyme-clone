// app/lib/facturas-recibidas-mes.ts
// FACTURAS RECIBIDAS DEL MES, leídas de Obuma (comprasDte.list: más nuevas primero) y unidas con la OC del mismo proveedor y monto.
// Costo: 1 a 4 llamadas a Obuma por lectura (100 documentos cada una); se guarda 3 minutos para no gastar el cupo diario
// (1.500 por método, docs/memoria/obuma-api.md). La cuenta de Obuma del .env es de Grupo ICA (cliente 1): otra empresa necesitará la suya.
import pool from '@/app/lib/db';
import { listarComprasDte, type ObumaDte } from '@/app/lib/obuma';
import { delMes, inicioDeMes, TIPOS_QUE_AVISAN, unirConOc, type UnionOc } from '@/app/lib/facturas-recibidas-core';

export interface FacturaDelMes {
  id: string; tipo: string; folio: string; proveedor: string; rut: string; fecha: string; recepcion: string | null;
  neto: number | null; iva: number | null; total: number;
  /** Enlace al XML en Obuma; null = Obuma la registró desde el SII sin el documento. */
  xmlUrl: string | null;
  /** false = nadie la ha ingresado todavía como compra en Obuma. */
  registrada: boolean;
  union: UnionOc;
}

const VIDA_MS = 3 * 60_000;
const MAX_PAGINAS = 4;
let guardado: { en: number; desde: string; filas: FacturaDelMes[] } | null = null;

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const horaValida = (v: unknown) => { const s = String(v ?? ''); return s && !s.startsWith('0000') ? s : null; };

export async function facturasDelMes(clienteId: number, hoy = new Date().toISOString().slice(0, 10), forzar = false): Promise<{ desde: string; filas: FacturaDelMes[]; leidoEn: number }> {
  const desde = inicioDeMes(hoy);
  if (!forzar && guardado && guardado.desde === desde && Date.now() - guardado.en < VIDA_MS) return { desde, filas: guardado.filas, leidoEn: guardado.en };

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

  const filas: FacturaDelMes[] = [];
  for (const { d, fecha, recepcion } of base) {
    const total = Number(d.dte_total) || 0;
    // Las OC salen de la copia diaria de Obuma (obuma_registro): una OC creada hoy todavía puede no estar.
    const [ocs] = await pool.query(
      `SELECT folio FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND contraparte_id = ? AND ABS(total - ?) <= 100 ORDER BY fecha DESC LIMIT 5`,
      [clienteId, d.rel_proveedor_id, total]).catch(() => [[]]) as unknown as [{ folio: string }[]];
    const iva = num(d.dte_total_iva);
    filas.push({
      id: String(d.dte_id), tipo: String(d.dte_tipo), folio: String(d.dte_folio), proveedor: String(d.dte_razonsocial_emisor ?? ''), rut: String(d.dte_rut_emisor ?? ''),
      fecha, recepcion, neto: iva != null ? total - iva : null, iva, total,
      xmlUrl: d.s3_link ? String(d.s3_link) : null, registrada: Number(d.rel_compra_id) > 0,
      union: unirConOc(String(d.dte_tipo), (ocs).map(o => String(o.folio))),
    });
  }
  guardado = { en: Date.now(), desde, filas };
  return { desde, filas, leidoEn: guardado.en };
}
