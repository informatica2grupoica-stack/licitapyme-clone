// app/lib/facturas-recibidas-mes.ts
// FACTURAS RECIBIDAS, leídas de NUESTRA copia de Obuma (obuma_registro, entidad compra_dte, que llena el cron diario) y unidas con la OC
// del mismo proveedor y monto. Lo que una persona asignó a mano (tabla factura_recibida_oc, migration-225) manda sobre la unión automática.
// Costo en Obuma (cupo de 1.500 llamadas por método al día, docs/memoria/obuma-api.md):
//  · leer cualquier mes o año = 0 llamadas (todo sale de nuestra base);
//  · actualizar = trae solo lo nuevo (modo rápido del espejo: ≈1 llamada por entidad, facturas y OC);
//  · verificar = 1 llamada para comparar el total que dice Obuma con lo que tenemos.
// La cuenta de Obuma del .env es de Grupo ICA (cliente 1): otra empresa necesitará la suya.
import pool from '@/app/lib/db';
import { notasDeCredito, type NotaRecibida } from '@/app/lib/facturas-recibidas-notas';
import { listarComprasDte, listarComprasOcItems } from '@/app/lib/obuma';
import { sincronizarEntidadObuma } from '@/app/lib/obuma-espejo';
import { efectoNotas, leerReferenciaOc, porLlegada, rangoDePeriodo, TIPOS_QUE_AVISAN, unirConOc, type UnionOc } from '@/app/lib/facturas-recibidas-core';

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
  /** En una factura: las notas de crédito que la nombran y qué le hacen. */
  notas: Array<{ folio: string; total: number; fecha: string }>;
  efecto: ReturnType<typeof efectoNotas>;
  /** En una nota de crédito: el folio de la factura que afecta (lo dice su XML; null = sin XML o no lo dice). */
  afecta: { folio: string; codigo: string | null } | null;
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
/** Estado de la copia de facturas frente a Obuma (de la última sincronización: no gasta llamadas). */
export interface EstadoEspejo { filasLocal: number; totalObuma: number | null; ultimaSync: string | null; ultimoError: string | null }
export interface FacturasDePeriodo {
  /** «2026-12» (un mes) o «2026» (el año entero). */
  periodo: string; desde: string; hasta: string;
  filas: FacturaDelMes[];
  /** Cuántas facturas y notas hay por mes en la copia, para elegir. */
  meses: Array<{ mes: string; n: number }>;
  espejo: EstadoEspejo;
}

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const horaValida = (v: unknown) => { const s = String(v ?? ''); return s && !s.startsWith('0000') ? s : null; };

/** Asignaciones guardadas {dte_id → folio de OC}. Sin la tabla (migration-225 sin aplicar) no hay asignaciones y no se cae. */
export async function asignaciones(clienteId: number): Promise<Map<string, string>> {
  const [rows] = await pool.query('SELECT dte_id, oc_folio FROM factura_recibida_oc WHERE cliente_id = ?', [clienteId])
    .catch(() => [[]]) as unknown as [{ dte_id: string; oc_folio: string }[]];
  return new Map(rows.map(r => [String(r.dte_id), String(r.oc_folio)]));
}

/** Facturas que Obuma ya enlazó a una OC (copia obuma_compras, la misma que usa Compras): {dte_id → folio de la OC}. */
export async function enlazadasPorObuma(desde: string): Promise<Map<string, string>> {
  const [rows] = await pool.query(
    `SELECT folio, facturas_json FROM obuma_compras WHERE facturas_json IS NOT NULL AND fecha_ingreso >= DATE_SUB(?, INTERVAL 120 DAY)`, [desde])
    .catch(() => [[]]) as unknown as [{ folio: string; facturas_json: string }[]];
  const mapa = new Map<string, string>();
  for (const r of rows) {
    try { for (const f of JSON.parse(r.facturas_json) as { dteId?: string }[]) if (f.dteId) mapa.set(String(f.dteId), String(r.folio)); } catch { /* json roto: se ignora */ }
  }
  return mapa;
}

type FilaDte = { obuma_id: string; tipo_dcto: string; folio: string; fecha: string; contraparte_id: string | null; contraparte_rut: string | null; contraparte_nombre: string | null; total: string | number | null; iva: string | number | null; rel_documento_id: string | null; s3: string | null; rec_xml: string | null; rec_sii: string | null };

/** Cada OC de Obuma anota las facturas que la cubren en «compra_oc_facturada_tipo_dcto» («33#2000579», «T33 # 4086», varias separadas por coma). 
 *  Devuelve {proveedor|tipo|folio → folio de la OC} de TODAS las OC de la copia (no solo las de licitaciones). */
export async function enlazadasPorDocumento(clienteId: number): Promise<Map<string, string>> {
  const [rows] = await pool.query(
    `SELECT folio, contraparte_id, JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.compra_oc_facturada_tipo_dcto')) AS docs FROM obuma_registro
      WHERE cliente_id = ? AND entidad = 'compra_oc' AND JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.compra_oc_facturada_tipo_dcto')) REGEXP '[0-9] *# *[0-9]' ORDER BY fecha ASC`, [clienteId])
    .catch(() => [[]]) as unknown as [{ folio: string; contraparte_id: string; docs: string }[]];
  const mapa = new Map<string, string>();
  for (const r of rows) for (const m of String(r.docs).matchAll(/(\d+)\s*#\s*(\d+)/g)) mapa.set(`${r.contraparte_id}|${m[1]}|${m[2]}`, String(r.folio));
  return mapa;
}

/** Facturas y notas de un mes («2026-12») o de un año («2026»), la última que llegó primero. Sin llamadas a Obuma. */
export async function facturasDePeriodo(clienteId: number, periodo?: string): Promise<FacturasDePeriodo> {
  const r = rangoDePeriodo(periodo);
  const [rows] = await pool.query(
    `SELECT obuma_id, tipo_dcto, folio, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, contraparte_id, contraparte_rut, contraparte_nombre, total, iva, rel_documento_id,
            JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.s3_link')) AS s3, JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.dte_fecharecepcion_xml')) AS rec_xml, JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.dte_fecharecepcion_sii')) AS rec_sii
       FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_dte' AND tipo_dcto IN (?) AND fecha >= ? AND fecha < ?
      ORDER BY fecha DESC, obuma_id DESC`, [clienteId, TIPOS_QUE_AVISAN, r.desde, r.hasta]) as unknown as [FilaDte[]];

  // Las OC del mismo proveedor y monto (±$100), en una sola consulta. Una OC creada hoy puede no estar hasta la próxima copia.
  const proveedores = [...new Set(rows.map(d => d.contraparte_id).filter((x): x is string => !!x))];
  const [ocsDeProv] = proveedores.length
    ? await pool.query(`SELECT folio, contraparte_id, total FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND contraparte_id IN (?) ORDER BY fecha DESC`, [clienteId, proveedores])
        .catch(() => [[]]) as unknown as [{ folio: string; contraparte_id: string; total: string | number | null }[]]
    : [[] as { folio: string; contraparte_id: string; total: string | number | null }[]];
  const porProveedor = new Map<string, { folio: string; total: number }[]>();
  for (const o of ocsDeProv) {
    const lista = porProveedor.get(String(o.contraparte_id)) ?? [];
    lista.push({ folio: String(o.folio), total: Number(o.total) });
    porProveedor.set(String(o.contraparte_id), lista);
  }

  const [asignadas, enlazadas, porDocumento] = await Promise.all([asignaciones(clienteId), enlazadasPorObuma(r.desde), enlazadasPorDocumento(clienteId)]);
  // Notas de crédito del período en adelante: {proveedor|tipo|folio de la factura → notas}.
  const notas = await notasDeCredito(clienteId, r.desde);
  const porFactura = new Map<string, NotaRecibida[]>();
  for (const n of notas) if (n.afectaFolio) { const k = `${n.proveedorId}|${n.afectaTipo}|${n.afectaFolio}`; porFactura.set(k, [...(porFactura.get(k) ?? []), n]); }
  const porNota = new Map(notas.map(n => [n.id, n]));
  const base = rows.map(d => {
    const total = Number(d.total) || 0;
    const iva = d.iva == null ? null : num(d.iva);
    const automaticas = (porProveedor.get(String(d.contraparte_id)) ?? []).filter(o => Math.abs(o.total - total) <= 100).slice(0, 5).map(o => o.folio);
    const suyas = porFactura.get(`${d.contraparte_id}|${d.tipo_dcto}|${d.folio}`) ?? [];
    const nota = porNota.get(String(d.obuma_id));
    return {
      notas: suyas.map(n => ({ folio: n.folio, total: n.total, fecha: n.fecha })), efecto: efectoNotas(total, suyas),
      afecta: nota?.afectaFolio ? { folio: nota.afectaFolio, codigo: nota.codigo } : null,
      id: String(d.obuma_id), tipo: String(d.tipo_dcto), folio: String(d.folio ?? ''), proveedor: String(d.contraparte_nombre ?? ''), proveedorId: String(d.contraparte_id ?? ''),
      rut: String(d.contraparte_rut ?? ''), fecha: d.fecha, recepcion: horaValida(d.rec_xml) ?? horaValida(d.rec_sii),
      neto: iva != null ? total - iva : null, iva, total, xmlUrl: d.s3 && d.s3 !== 'null' ? String(d.s3) : null, registrada: Number(d.rel_documento_id) > 0,
      union: unirConOc(String(d.tipo_dcto), automaticas, asignadas.get(String(d.obuma_id)), enlazadas.get(String(d.obuma_id)) ?? porDocumento.get(`${d.contraparte_id}|${d.tipo_dcto}|${d.folio}`)),
    };
  });
  // Detalle de todas las OC que se muestran, en una sola consulta.
  const folios = [...new Set(base.flatMap(f => f.union.ocs))];
  const [ocRows] = folios.length
    ? await pool.query(`SELECT ${COLUMNAS_OC} FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND folio IN (?)`, [clienteId, folios]).catch(() => [[]]) as unknown as [FilaOc[]]
    : [[] as FilaOc[]];
  const detalle = new Map((await resumir(clienteId, ocRows)).map(o => [o.folio, o]));

  const [meses] = await pool.query(
    `SELECT DATE_FORMAT(fecha, '%Y-%m') AS mes, COUNT(*) AS n FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_dte' AND tipo_dcto IN (?) AND fecha IS NOT NULL
      GROUP BY mes ORDER BY mes DESC`, [clienteId, TIPOS_QUE_AVISAN]) as unknown as [{ mes: string; n: number }[]];
  return {
    periodo: r.periodo, desde: r.desde, hasta: r.hasta,
    filas: porLlegada(base).map(f => ({ ...f, ocs: f.union.ocs.map(fo => detalle.get(fo)).filter((o): o is OcResumen => !!o) })),
    meses: meses.map(m => ({ mes: String(m.mes), n: Number(m.n) })),
    espejo: await estadoEspejo(clienteId),
  };
}

async function estadoEspejo(clienteId: number): Promise<EstadoEspejo> {
  const [[e]] = await pool.query(
    `SELECT total_obuma, filas_local, ultima_sync, ultimo_error FROM obuma_sync_estado WHERE cliente_id = ? AND entidad = 'compra_dte'`, [clienteId]) as unknown as [{ total_obuma: number | null; filas_local: number; ultima_sync: Date | null; ultimo_error: string | null }[]];
  return { filasLocal: Number(e?.filas_local ?? 0), totalObuma: e?.total_obuma != null ? Number(e.total_obuma) : null, ultimaSync: e?.ultima_sync ? new Date(e.ultima_sync).toISOString() : null, ultimoError: e?.ultimo_error ?? null };
}

/** Trae SOLO lo nuevo de Obuma (facturas y OC) a nuestra copia: ≈2 llamadas. */
export async function actualizarFacturas(clienteId: number): Promise<{ nuevas: number; cambiadas: number; llamadas: number; error?: string }> {
  const dte = await sincronizarEntidadObuma('compra_dte', clienteId, 'rapido');
  const oc = dte.error ? null : await sincronizarEntidadObuma('compra_oc', clienteId, 'rapido');
  return { nuevas: dte.nuevas + (oc?.nuevas ?? 0), cambiadas: dte.cambiadas + (oc?.cambiadas ?? 0), llamadas: dte.llamadas + (oc?.llamadas ?? 0), error: dte.error ?? oc?.error };
}

/** ¿Nos falta alguna factura? 1 llamada a Obuma (pide 1 documento solo para leer el total) y compara con lo que tenemos. */
export async function verificarFacturas(clienteId: number): Promise<{ obuma: number | null; local: number; faltan: number | null }> {
  const r = await listarComprasDte({ limit: 1, page: 1 });
  const obuma = r['data-total-items'] != null ? Number(r['data-total-items']) : null;
  const [[c]] = await pool.query(`SELECT COUNT(*) AS n FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_dte'`, [clienteId]) as unknown as [{ n: number }[]];
  const local = Number(c.n);
  return { obuma, local, faltan: obuma == null ? null : Math.max(0, obuma - local) };
}

export type FilaOc = { folio: string; fecha: string | null; neto: string | number | null; iva: string | number | null; total: string | number | null; estado: string | null; referencia: string | null };
export const COLUMNAS_OC = `folio, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, neto, iva, total, estado, referencia`;
const aNumero = (v: string | number | null) => v == null ? null : Number(v);

/** Completa cada OC con su licitación/proyecto (texto de referencia) y el negocio de Licitank si la emitió Licitank. */
export async function resumir(clienteId: number, filas: FilaOc[]): Promise<OcResumen[]> {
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

/** XML de una factura, para dibujarla. La dirección sale de nuestra copia (nunca de lo que mande el navegador); el archivo está en S3, no gasta cupo de Obuma. */
export async function xmlDeFactura(clienteId: number, dteId: string): Promise<{ xml: string; xmlUrl: string } | null> {
  const [[fila]] = await pool.query(`SELECT raw_json FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_dte' AND obuma_id = ? LIMIT 1`, [clienteId, dteId]) as unknown as [{ raw_json: string }[]];
  let xmlUrl: string | null = null;
  try { const u = JSON.parse(fila?.raw_json ?? '{}').s3_link; xmlUrl = u ? String(u) : null; } catch { /* sin XML */ }
  if (!xmlUrl) return null;
  const r = await fetch(xmlUrl, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Obuma respondió ${r.status} al pedir el XML`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  // Los DTE del SII suelen venir en ISO-8859-1: se lee el encabezado para no romper tildes y ñ.
  const prolog = new TextDecoder('latin1').decode(bytes.slice(0, 200));
  const xml = new TextDecoder(/iso-8859-1/i.test(prolog) ? 'latin1' : 'utf-8').decode(bytes);
  return { xml, xmlUrl };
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
