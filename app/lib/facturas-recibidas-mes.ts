// app/lib/facturas-recibidas-mes.ts
// FACTURAS RECIBIDAS DEL MES, leídas de Obuma (comprasDte.list: más nuevas primero) y unidas con la OC del mismo proveedor y monto.
// Lo que una persona asignó a mano (tabla factura_recibida_oc, migration-225) manda sobre la unión automática.
// Costo: 1 a 4 llamadas a Obuma por lectura (100 documentos cada una); se guarda 3 minutos para no gastar el cupo diario
// (1.500 por método, docs/memoria/obuma-api.md). Las asignaciones NO se guardan en ese caché: se leen siempre frescas.
// La cuenta de Obuma del .env es de Grupo ICA (cliente 1): otra empresa necesitará la suya.
import pool from '@/app/lib/db';
import { listarComprasDte, listarComprasOcItems, type ObumaDte } from '@/app/lib/obuma';
import { delMes, inicioDeMes, leerReferenciaOc, TIPOS_QUE_AVISAN, unirConOc, type UnionOc } from '@/app/lib/facturas-recibidas-core';

export interface FacturaDelMes {
  id: string; tipo: string; folio: string; proveedor: string; proveedorId: string; rut: string; fecha: string; recepcion: string | null;
  neto: number | null; iva: number | null; total: number;
  /** Enlace al XML en Obuma; null = Obuma la registró desde el SII sin el documento. */
  xmlUrl: string | null;
  /** false = nadie la ha ingresado todavía como compra en Obuma. */
  registrada: boolean;
  union: UnionOc;
  /** Detalle de las OC de `union` (la asignada, o las que calzan por proveedor y monto). */
  ocs: OcResumen[];
}
/** Una OC de Obuma con lo que importa para conciliar: licitación, proyecto y montos neto / con IVA. */
export interface OcResumen {
  folio: string; fecha: string | null; neto: number | null; iva: number | null; total: number | null; estado: string | null;
  licitacion: string | null; proyecto: string | null;
  /** Negocio de Licitank al que pertenece la OC, si la emitió Licitank. */
  negocioId: number | null;
  /** true = la OC solo trae el proyecto y la licitación se tomó de otra OC del mismo proyecto. */
  licitacionPorProyecto: boolean;
}
type Base = Omit<FacturaDelMes, 'union' | 'ocs'> & { automaticas: string[] };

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

/** Facturas que Obuma ya enlazó a una OC (copia obuma_compras, la misma que usa Compras): {dte_id → folio de la OC}. */
async function enlazadasPorObuma(): Promise<Map<string, string>> {
  const [rows] = await pool.query(
    `SELECT folio, facturas_json FROM obuma_compras WHERE facturas_json IS NOT NULL AND fecha_ingreso >= DATE_SUB(CURDATE(), INTERVAL 120 DAY)`)
    .catch(() => [[]]) as unknown as [{ folio: string; facturas_json: string }[]];
  const mapa = new Map<string, string>();
  for (const r of rows) {
    try { for (const f of JSON.parse(r.facturas_json) as { dteId?: string }[]) if (f.dteId) mapa.set(String(f.dteId), String(r.folio)); } catch { /* json roto: se ignora */ }
  }
  return mapa;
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
  const [asignadas, enlazadas] = await Promise.all([asignaciones(clienteId), enlazadasPorObuma()]);
  const unidas = guardado.filas.map(({ automaticas, ...f }) => ({ ...f, union: unirConOc(f.tipo, automaticas, asignadas.get(f.id), enlazadas.get(f.id)) }));
  // Detalle de todas las OC que se muestran, en una sola consulta.
  const folios = [...new Set(unidas.flatMap(f => f.union.ocs))];
  const [rows] = folios.length
    ? await pool.query(`SELECT ${COLUMNAS_OC} FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND folio IN (?)`, [clienteId, folios]).catch(() => [[]]) as unknown as [FilaOc[]]
    : [[] as FilaOc[]];
  const detalle = new Map((await resumir(clienteId, rows)).map(o => [o.folio, o]));
  return {
    desde, leidoEn: guardado.en,
    filas: unidas.map(f => ({ ...f, ocs: f.union.ocs.map(fo => detalle.get(fo)).filter((o): o is OcResumen => !!o) })),
  };
}

type FilaOc = { folio: string; fecha: string | null; neto: string | number | null; iva: string | number | null; total: string | number | null; estado: string | null; referencia: string | null };
const COLUMNAS_OC = `folio, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, neto, iva, total, estado, referencia`;
const aNumero = (v: string | number | null) => v == null ? null : Number(v);

/** Completa cada OC con su licitación/proyecto (texto de referencia) y el negocio de Licitank si la emitió Licitank. */
async function resumir(clienteId: number, filas: FilaOc[]): Promise<OcResumen[]> {
  if (filas.length === 0) return [];
  const [neg] = await pool.query(
    `SELECT o.obuma_folio AS folio, o.negocio_id FROM compras_orden_compra_obuma o JOIN negocios n ON n.id = o.negocio_id
      WHERE n.cliente_id = ? AND o.obuma_folio IN (?)`, [clienteId, filas.map(f => f.folio)])
    .catch(() => [[]]) as unknown as [{ folio: string; negocio_id: number }[]];
  const negocios = new Map(neg.map(r => [String(r.folio), Number(r.negocio_id)]));
  const leidas = filas.map(f => ({ f, ref: leerReferenciaOc(f.referencia) }));
  // Hay OC que solo dicen el proyecto («PR-169»): la licitación se toma de otra OC del mismo proyecto que sí la nombre.
  const sinLic = [...new Set(leidas.filter(x => !x.ref.licitacion && x.ref.proyecto).map(x => x.ref.proyecto as string))];
  const deProyecto = new Map<string, string>();
  for (const pr of sinLic) {
    const [hermanas] = await pool.query(
      `SELECT referencia FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND referencia LIKE ? ORDER BY fecha DESC LIMIT 100`,
      [clienteId, `%${pr}%`]).catch(() => [[]]) as unknown as [{ referencia: string }[]];
    const lic = hermanas.map(h => leerReferenciaOc(h.referencia)).find(r => r.proyecto === pr && r.licitacion)?.licitacion;
    if (lic) deProyecto.set(pr, lic);
  }
  return leidas.map(({ f, ref }) => ({
    folio: String(f.folio), fecha: f.fecha, neto: aNumero(f.neto), iva: aNumero(f.iva), total: aNumero(f.total), estado: f.estado,
    licitacion: ref.licitacion ?? (ref.proyecto ? deProyecto.get(ref.proyecto) ?? null : null), proyecto: ref.proyecto,
    licitacionPorProyecto: !ref.licitacion && !!(ref.proyecto && deProyecto.has(ref.proyecto)),
    negocioId: negocios.get(String(f.folio)) ?? null,
  }));
}

/** Las OC más recientes del proveedor, para elegir a cuál pertenece la factura (copia diaria de Obuma). */
export async function ocsDelProveedor(clienteId: number, proveedorId: string): Promise<OcResumen[]> {
  if (!proveedorId) return [];
  const [rows] = await pool.query(
    `SELECT ${COLUMNAS_OC} FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND contraparte_id = ? ORDER BY fecha DESC LIMIT 20`,
    [clienteId, proveedorId]).catch(() => [[]]) as unknown as [FilaOc[]];
  return resumir(clienteId, rows);
}

/** XML de una factura del mes, para dibujarla. La dirección sale de la lista que leyó Licitank (nunca de lo que mande el navegador). */
export async function xmlDeFactura(clienteId: number, dteId: string): Promise<{ xml: string; xmlUrl: string } | null> {
  const { filas } = await facturasDelMes(clienteId);
  const f = filas.find(x => x.id === dteId);
  if (!f?.xmlUrl) return null;
  const r = await fetch(f.xmlUrl, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Obuma respondió ${r.status} al pedir el XML`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  // Los DTE del SII suelen venir en ISO-8859-1: se lee el encabezado para no romper tildes y ñ.
  const prolog = new TextDecoder('latin1').decode(bytes.slice(0, 200));
  const xml = new TextDecoder(/iso-8859-1/i.test(prolog) ? 'latin1' : 'utf-8').decode(bytes);
  return { xml, xmlUrl: f.xmlUrl };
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

export interface OcDetalle extends OcResumen {
  proveedor: string | null; rut: string | null; formaPago: string | null; entrega: string | null; condiciones: string | null;
  items: Array<{ producto: string; cantidad: number | null; precio: number | null; subtotal: number | null }>;
}

/** Una OC ya emitida en Obuma, para verla completa: cabecera de la copia diaria (si es de hoy aún no está) e ítems en vivo. */
export async function detalleOc(clienteId: number, folio: string): Promise<OcDetalle | null> {
  const [rows] = await pool.query(
    `SELECT ${COLUMNAS_OC}, contraparte_id, raw_json FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND folio = ? LIMIT 1`,
    [clienteId, folio]) as unknown as [(FilaOc & { contraparte_id: string | null; raw_json: string })[]];
  const fila = rows[0];
  if (!fila) return null;
  const [resumen] = await resumir(clienteId, [fila]);
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(fila.raw_json); } catch { /* sin detalle extra */ }
  const [prov] = fila.contraparte_id
    ? await pool.query(`SELECT contraparte_nombre, contraparte_rut FROM obuma_registro WHERE cliente_id = ? AND entidad = 'proveedor' AND obuma_id = ? LIMIT 1`, [clienteId, fila.contraparte_id])
        .catch(() => [[]]) as unknown as [{ contraparte_nombre: string | null; contraparte_rut: string | null }[]]
    : [[]];
  const items = await listarComprasOcItems({ folio_dcto: folio, limit: 100 }).then(r => r.data || []).catch(() => []);
  const txt = (k: string) => { const v = String(raw[k] ?? '').trim(); return v || null; };
  return {
    ...resumen, proveedor: prov[0]?.contraparte_nombre ?? null, rut: prov[0]?.contraparte_rut ?? null,
    formaPago: txt('compra_oc_forma_pago'), entrega: txt('compra_oc_fecha_entrega_productos'), condiciones: txt('compra_oc_condiciones'),
    items: items.map(i => ({ producto: String(i.producto_nombre ?? ''), cantidad: aNumero(i.cantidad), precio: aNumero(i.precio), subtotal: aNumero(i.subtotal) })),
  };
}
