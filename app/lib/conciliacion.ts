// CONCILIACIÓN: junta los egresos del banco con su orden, su factura y su licitación (reglas en conciliacion-core.ts).
// Solo lectura y sin llamar a Obuma ni al banco: todo sale de nuestra base. Multiempresa: cada consulta filtra por cliente_id.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { soloRut } from '@/app/lib/banco-match-core';
import { clasificar, foliosDe, sinRepetidos, type Egreso, type MovimientoGuardado, type OcConciliada } from '@/app/lib/conciliacion-core';
import { asignaciones, COLUMNAS_OC, enlazadasPorDocumento, enlazadasPorObuma, resumir, type FilaOc } from '@/app/lib/facturas-recibidas-mes';
import { efectoNotas, unirConOc } from '@/app/lib/facturas-recibidas-core';
import { notasDeCredito } from '@/app/lib/facturas-recibidas-notas';

export interface Conciliacion {
  egresos: Egreso[]; ocs: OcConciliada[];
  /** Última lectura buena de cada banco, para saber si los datos están al día. */
  lecturas: { banco: string; ultima: string }[];
}

const TIPOS_FACTURA = ['33', '34', '56'];
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));

async function movimientos(clienteId: number): Promise<MovimientoGuardado[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, banco, descripcion, cargo, documento, pago_id, oc_folio, negocio_id FROM banco_movimiento
      WHERE cliente_id = ? AND cargo > 0 ORDER BY fecha DESC, id DESC`,
    [clienteId]);
  return sinRepetidos((rows).map(r => ({
    id: Number(r.id), fecha: r.fecha, banco: r.banco, descripcion: r.descripcion, cargo: Number(r.cargo), documento: r.documento,
    pagoId: num(r.pago_id), ocFolio: r.oc_folio ?? null, negocioId: num(r.negocio_id),
  }))).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);
}

type OcObuma = FilaOc & { contraparte_id: string | null };

/** Facturas de cada OC, con la misma unión que «Facturas recibidas»: asignada a mano → enlazada en Obuma → única del mismo proveedor y monto. */
async function facturasPorOc(clienteId: number, ocs: OcObuma[]) {
  const vigentes = new Map<string, OcConciliada['facturas']>(), posibles = new Map<string, string[]>();
  const proveedores = [...new Set(ocs.map(o => o.contraparte_id).filter((x): x is string => !!x))];
  const primera = ocs.map(o => o.fecha).filter((x): x is string => !!x).sort()[0];
  if (!proveedores.length || !primera) return { vigentes, posibles };
  const [[dtes], [todas], asignadas, porObuma, porDocumento, notas] = await Promise.all([
    pool.query<RowDataPacket[]>(`SELECT obuma_id, tipo_dcto, folio, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, contraparte_id, total FROM obuma_registro
                 WHERE cliente_id = ? AND entidad = 'compra_dte' AND tipo_dcto IN (?) AND contraparte_id IN (?) AND fecha >= DATE_SUB(?, INTERVAL 60 DAY)`,
      [clienteId, TIPOS_FACTURA, proveedores, primera]),
    pool.query<RowDataPacket[]>(`SELECT folio, contraparte_id, total FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND contraparte_id IN (?)`, [clienteId, proveedores]),
    asignaciones(clienteId), enlazadasPorObuma(primera), enlazadasPorDocumento(clienteId), notasDeCredito(clienteId, primera),
  ]);
  const deProveedor = new Map<string, { folio: string; total: number }[]>();
  for (const o of todas) deProveedor.set(String(o.contraparte_id), [...(deProveedor.get(String(o.contraparte_id)) ?? []), { folio: String(o.folio), total: Number(o.total) }]);
  for (const d of dtes) {
    const total = Number(d.total) || 0, prov = String(d.contraparte_id), tipo = String(d.tipo_dcto), folio = String(d.folio ?? '');
    const calzan = (deProveedor.get(prov) ?? []).filter(o => Math.abs(o.total - total) <= 100).map(o => o.folio);
    const union = unirConOc(tipo, calzan, asignadas.get(String(d.obuma_id)), porObuma.get(String(d.obuma_id)) ?? porDocumento.get(`${prov}|${tipo}|${folio}`));
    const suyas = notas.filter(n => n.proveedorId === prov && n.afectaTipo === tipo && n.afectaFolio === folio);
    const efecto = efectoNotas(total, suyas);
    const vigente = efecto === 'ANULADA' ? 0 : efecto === 'REBAJADA' ? total - suyas.filter(n => n.codigo !== '2').reduce((s, n) => s + n.total, 0) : total;
    if (union.estado === 'VARIAS') { if (vigente > 0) for (const f of union.ocs) posibles.set(f, [...(posibles.get(f) ?? []), folio]); }
    else for (const f of union.ocs) vigentes.set(f, [...(vigentes.get(f) ?? []), { id: String(d.obuma_id), folio, fecha: d.fecha, total, vigente }]);
  }
  return { vigentes, posibles };
}

async function ordenes(clienteId: number, folios: string[]): Promise<OcConciliada[]> {
  if (!folios.length) return [];
  const [[obuma], [propias]] = await Promise.all([
    pool.query<RowDataPacket[]>(`SELECT ${COLUMNAS_OC}, contraparte_id FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND folio IN (?)`, [clienteId, folios]),
    pool.query<RowDataPacket[]>(`SELECT o.id, o.folio, o.negocio_id, o.proveedor_nombre, o.proveedor_rut, o.total, o.estado, DATE_FORMAT(o.fecha_oc, '%Y-%m-%d') AS fecha,
                       o.factura_folio, DATE_FORMAT(o.factura_fecha, '%Y-%m-%d') AS factura_fecha, o.factura_total, n.licitacion_codigo
                  FROM compras_oc_propia o JOIN negocios n ON n.id = o.negocio_id WHERE n.cliente_id = ? AND o.folio IN (?)`, [clienteId, folios]),
  ]);
  const filas = obuma as (RowDataPacket & OcObuma)[];
  const proveedores = [...new Set(filas.map(o => o.contraparte_id).filter((x): x is string => !!x))];
  const [resumenes, { vigentes, posibles }, [provs]] = await Promise.all([
    resumir(clienteId, filas), facturasPorOc(clienteId, filas),
    proveedores.length ? pool.query<RowDataPacket[]>(`SELECT obuma_id, contraparte_nombre, contraparte_rut FROM obuma_registro WHERE cliente_id = ? AND entidad = 'proveedor' AND obuma_id IN (?)`, [clienteId, proveedores]) : [[] as RowDataPacket[]],
  ]);
  const proveedor = new Map((provs).map(p => [String(p.obuma_id), p]));
  const salida: OcConciliada[] = resumenes.map((o, i) => {
    const p = proveedor.get(String(filas[i].contraparte_id));
    return {
      folio: o.folio, proveedor: p?.contraparte_nombre ?? null, rut: p?.contraparte_rut ?? null, fecha: o.fecha, total: o.total, anulada: /anulad/i.test(o.estado ?? ''),
      licitacion: o.licitacion, proyecto: o.proyecto, negocioId: o.negocioId, negocioNombre: null, facturas: vigentes.get(o.folio) ?? [], posibles: posibles.get(o.folio) ?? [],
    };
  });
  for (const o of propias) salida.push({
    folio: String(o.folio), proveedor: o.proveedor_nombre, rut: o.proveedor_rut, fecha: o.fecha, total: num(o.total), anulada: o.estado === 'ANULADA',
    licitacion: o.licitacion_codigo, proyecto: null, negocioId: Number(o.negocio_id), negocioNombre: null, posibles: [],
    facturas: o.factura_folio && o.factura_total != null ? [{ id: `propia-${o.id}`, folio: String(o.factura_folio), fecha: o.factura_fecha ?? '', total: Number(o.factura_total), vigente: Number(o.factura_total) }] : [],
  });
  return salida;
}

/** Pone a cada OC el nombre de su licitación y el negocio que se abre en Compras. */
async function ponerNegocio(clienteId: number, ocs: OcConciliada[]): Promise<void> {
  const codigos = [...new Set(ocs.map(o => o.licitacion).filter((x): x is string => !!x))];
  const ids = [...new Set(ocs.map(o => o.negocioId).filter((x): x is number => x != null))];
  if (!codigos.length && !ids.length) return;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT n.id, n.licitacion_codigo, n.licitacion_nombre, ca.negocio_id IS NOT NULL AS en_compras FROM negocios n LEFT JOIN compras_asignacion ca ON ca.negocio_id = n.id
      WHERE n.cliente_id = ? AND (n.licitacion_codigo IN (?) OR n.id IN (?)) ORDER BY en_compras, n.id`,
    [clienteId, codigos.length ? codigos : [''], ids.length ? ids : [0]]);
  const porCodigo = new Map((rows).map(r => [String(r.licitacion_codigo).toUpperCase(), r]));   // el último gana: el que está en Compras
  const porId = new Map((rows).map(r => [Number(r.id), r]));
  for (const o of ocs) {
    const n = (o.negocioId != null ? porId.get(o.negocioId) : undefined) ?? porCodigo.get((o.licitacion ?? '').toUpperCase());
    if (!n) continue;
    o.negocioNombre = n.licitacion_nombre ?? null;
    o.licitacion ??= n.licitacion_codigo;
    o.negocioId = n.en_compras ? Number(n.id) : null;   // sin Compras abierto no hay ficha que abrir
  }
}

export async function leerConciliacion(clienteId: number): Promise<Conciliacion> {
  const movs = await movimientos(clienteId);
  const ocs = await ordenes(clienteId, [...new Set(movs.flatMap(foliosDe))]);
  // Un pago confirmado sabe su negocio aunque la orden no diga la licitación.
  const negocioDe = new Map(movs.filter(m => m.pagoId != null && m.ocFolio && m.negocioId != null).map(m => [m.ocFolio!, m.negocioId!]));
  for (const o of ocs) if (o.negocioId == null && !o.licitacion) o.negocioId = negocioDe.get(o.folio) ?? null;
  await ponerNegocio(clienteId, ocs);
  const [lec] = await pool.query<RowDataPacket[]>(
    `SELECT banco, DATE_FORMAT(MAX(fin), '%Y-%m-%d %H:%i') AS ultima FROM banco_lectura WHERE cliente_id = ? AND estado = 'OK' GROUP BY banco ORDER BY banco`, [clienteId]);
  const [empresas] = await pool.query<RowDataPacket[]>(`SELECT rut FROM empresas WHERE cliente_id = ? AND rut IS NOT NULL AND rut <> ''`, [clienteId]);
  const propios = new Set(empresas.map(e => soloRut(e.rut)));
  return { egresos: clasificar(movs, new Map(ocs.map(o => [o.folio, o])), propios), ocs, lecturas: (lec).filter(l => l.ultima).map(l => ({ banco: String(l.banco), ultima: String(l.ultima) })) };
}
