// app/lib/compras-pagos-oc.ts
// PAGOS A PROVEEDORES POR ORDEN DE COMPRA (migration-157, pedido del dueño 21-oct-2026). Antes había
// UN solo «Pago registrado» y UN «Anticipo pagado» por negocio, que no decían a qué proveedor se le
// pagó cuando el negocio tiene varias OC (el 1191 tiene 16). Ahora cada pago cuelga de su OC, con
// tipo (anticipo / pago total / saldo), monto, fecha y comprobante obligatorio. La factura de cada OC
// no se registra a mano: llega sola desde Obuma (obuma_compras.facturas_json).
import pool from '@/app/lib/db';
import { estadoPagoOc, TOLERANCIA_PAGO } from '@/app/lib/compras-pagos-oc-core';
import { ajustarSolicitudes } from '@/app/lib/compras-solicitud-cierre';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { comprasObumaDeLicitacion, esOcDeGarantia } from '@/app/lib/obuma-compras';
import { efectoDeOcs } from '@/app/lib/compras-oc-sin-efecto';
import { pagoSospechoso, NOTA_MINIMA } from '@/app/lib/compras-duplicados-core';
import { juntarPartes } from '@/app/lib/banco-partes';
import { clienteDe, movimientosDePagos, transferenciasLibres } from '@/app/lib/pago-en-banco';
import { sinRegistrar, transferenciaVista, yaSalio } from '@/app/lib/pago-en-banco-core';

export type TipoPagoOc = 'ANTICIPO' | 'PAGO_TOTAL' | 'SALDO';
export const TIPOS_PAGO_OC: TipoPagoOc[] = ['ANTICIPO', 'PAGO_TOTAL', 'SALDO'];

export interface PagoOc {
  id: number; ocFolio: string; proveedorNombre: string | null; tipo: TipoPagoOc; monto: number; fecha: string;
  archivoUrl: string; archivoNombre: string | null; nota: string | null; creadoPorNombre: string | null; createdAt: string;
  /** Todos los comprobantes del pago; el primero es archivoUrl (migration-161: puede haber varios). */
  adjuntos: AdjuntoPago[];
}

export interface AdjuntoPago { url: string; nombre: string | null }

/** Una OC real de Obuma de la licitación, con sus facturas (para mostrar «Factura N° … · Ver XML»). */
export interface OcConFacturas {
  folio: string; estado: string | null; total: number | null; proveedorRut: string | null;
  /** Para cruzar con los pagos del banco (banco-match-core.ts). */
  proveedorNombre?: string | null; fecha?: string | null;
  /** Para «Mandar a pago»: id del proveedor en Obuma, OC en moneda extranjera y total de Obuma cuando una parte no es de esta licitación. */
  proveedorObumaId?: string | null; internacional?: boolean; totalOriginal?: number | null;
  facturas: Array<{ dteId: string; folio: string; fecha: string | null; total: number | null; s3Link: string | null; anulada?: boolean }>;
}

/** Una OC cuyas facturas están TODAS anuladas con nota de crédito en Obuma: no hay nada que pagar hasta que llegue una factura vigente. */
export function ocSoloFacturasAnuladas(oc: Pick<OcConFacturas, 'facturas'> | undefined): boolean {
  return !!oc && oc.facturas.length > 0 && oc.facturas.every(f => f.anulada);
}

async function licitacionDeNegocio(negocioId: number): Promise<string | null> {
  const [rows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  return (rows as any[])[0]?.licitacion_codigo ?? null;
}

export async function listarPagosOc(negocioId: number): Promise<PagoOc[]> {
  const [rows] = await pool.query(
    `SELECT id, oc_folio, proveedor_nombre, tipo, monto, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, archivo_url, archivo_nombre, adjuntos_json, nota,
            creado_por_nombre, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
       FROM compras_oc_pago WHERE negocio_id = ? ORDER BY fecha, id`,
    [negocioId],
  ) as any;
  return (rows as any[]).map(r => ({
    id: r.id, ocFolio: r.oc_folio, proveedorNombre: r.proveedor_nombre, tipo: r.tipo, monto: Number(r.monto), fecha: r.fecha,
    archivoUrl: r.archivo_url, archivoNombre: r.archivo_nombre, nota: r.nota, creadoPorNombre: r.creado_por_nombre, createdAt: r.created_at,
    adjuntos: [{ url: r.archivo_url, nombre: r.archivo_nombre }, ...(r.adjuntos_json ? JSON.parse(r.adjuntos_json) as AdjuntoPago[] : [])],
  }));
}

/** OC reales (no anuladas, no de garantía) de la licitación del negocio, con sus facturas. Solo lee la BD. */
export async function ocsConFacturas(negocioId: number): Promise<OcConFacturas[]> {
  const codigo = await licitacionDeNegocio(negocioId);
  if (!codigo) return [];
  const [compras, [propRows]] = await Promise.all([
    comprasObumaDeLicitacion(codigo),
    // OC propias (Comercial MP) también se pagan. SQL directo: importar compras-oc-propia aquí arma un ciclo con compras.ts.
    pool.query(`SELECT id, folio, estado, total, proveedor_rut, proveedor_nombre, factura_folio, factura_fecha, factura_total, factura_url
                  FROM compras_oc_propia WHERE negocio_id = ? AND estado <> 'ANULADA' ORDER BY id`, [negocioId]).catch(() => [[]]) as any,
  ]);
  const propias: OcConFacturas[] = (propRows as any[]).map(r => ({
    folio: String(r.folio), estado: r.estado, total: r.total != null ? Number(r.total) : null, proveedorRut: r.proveedor_rut ?? null, proveedorNombre: r.proveedor_nombre ?? null,
    facturas: r.factura_folio || r.factura_url ? [{
      dteId: `propia-${r.id}`, folio: String(r.factura_folio || 's/folio'), fecha: r.factura_fecha instanceof Date   // una columna DATE llega como Date: String(Date) daba «Wed Nov 25» en pantalla
        ? `${r.factura_fecha.getFullYear()}-${String(r.factura_fecha.getMonth() + 1).padStart(2, '0')}-${String(r.factura_fecha.getDate()).padStart(2, '0')}`
        : r.factura_fecha ? String(r.factura_fecha).slice(0, 10) : null,
      total: r.factura_total != null ? Number(r.factura_total) : null, s3Link: r.factura_url ?? null,
    }] : [],
  }));
  const sinEfecto = new Set((await efectoDeOcs(negocioId, compras)).sinEfecto.map(x => x.id));
  return [...compras
    .filter(c => !/anulad/i.test(c.estado || '') && !esOcDeGarantia(c) && !sinEfecto.has(String(c.compraOcId)))
    .map(c => {
      // Obuma guarda la misma factura más de una vez en la OC (una por línea facturada): se cuenta una sola vez.
      const vistos = new Set<string>();
      const unicas = c.facturas.filter(f => { const k = String(f.dteId || `${f.tipoDcto}#${f.folioDte}`); if (vistos.has(k)) return false; vistos.add(k); return true; });
      return {
        folio: c.folio || c.compraOcId, estado: c.estado, total: c.total, proveedorRut: c.proveedorRut, proveedorNombre: c.proveedorRazonSocial,
        proveedorObumaId: c.proveedorObumaId, internacional: c.internacional, totalOriginal: c.totalOriginal,
        fecha: (c.fechaIngreso as unknown) instanceof Date
          ? `${(c.fechaIngreso as unknown as Date).getFullYear()}-${String((c.fechaIngreso as unknown as Date).getMonth() + 1).padStart(2, '0')}-${String((c.fechaIngreso as unknown as Date).getDate()).padStart(2, '0')}`
          : c.fechaIngreso ? String(c.fechaIngreso).slice(0, 10) : null,
        facturas: unicas.map(f => ({ dteId: String(f.dteId), folio: f.folioDte, fecha: f.fecha, total: f.total, s3Link: f.s3Link, ...(f.anulada ? { anulada: true } : {}) })),
      };
    }), ...propias];
}

/** Folios de OC que ya se anotaron como «gasto extra» (combustible, flete…): no se pagan por aquí (misma regla que los pendientes de compras.ts). */
export async function foliosComoGasto(negocioId: number): Promise<string[]> {
  const [rows] = await pool.query(`SELECT DISTINCT oc_obuma_folio AS folio FROM compras_gasto WHERE negocio_id = ? AND oc_obuma_folio IS NOT NULL AND oc_obuma_folio <> ''`, [negocioId]) as any;
  return (rows as any[]).map(r => String(r.folio));
}

/** Una OC está pagada cuando la plata alcanza, también si se pagó entera con anticipos (compras-pagos-oc-core.ts). */
export function ocPagada(pagos: PagoOc[], oc: OcConFacturas): boolean {
  return estadoPagoOc(pagos.filter(p => p.ocFolio === oc.folio), oc).estado === 'PAGADA';
}

const ETIQUETA: Record<TipoPagoOc, string> = { ANTICIPO: 'Anticipo', PAGO_TOTAL: 'Pago total', SALDO: 'Saldo' };

export async function registrarPagoOc(
  negocioId: number,
  datos: { ocFolio: string; proveedorNombre: string | null; tipo: TipoPagoOc; monto: number; fecha: string; adjuntos: AdjuntoPago[]; nota: string | null },
  actorId: number, actorNombre: string | null,
): Promise<number> {
  if (!datos.ocFolio.trim()) throw new Error('Falta la orden de compra.');
  const oc = (await ocsConFacturas(negocioId)).find(o => o.folio === datos.ocFolio.trim());
  // Una OC «sin efecto» ya no aparece en la lista: se avisa con su motivo en vez de dejar pagar una orden que Obuma no cuenta.
  const codigo = await licitacionDeNegocio(negocioId);
  const sinEfecto = codigo ? (await efectoDeOcs(negocioId, await comprasObumaDeLicitacion(codigo))).sinEfecto.find(x => x.folio === datos.ocFolio.trim()) : null;
  if (sinEfecto) throw new Error(`La OC ${sinEfecto.folio} no cuenta: su factura quedó anulada por una nota de crédito en Obuma y no hay factura nueva. Registra el pago cuando llegue la factura vigente.`);
  if (ocSoloFacturasAnuladas(oc)) throw new Error(`La factura de la OC ${datos.ocFolio.trim()} tiene nota de crédito en Obuma: no se puede registrar un pago.`);
  if (!TIPOS_PAGO_OC.includes(datos.tipo)) throw new Error('Tipo de pago desconocido.');
  if (!(datos.monto > 0)) throw new Error('El monto tiene que ser mayor que cero.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datos.fecha)) throw new Error('Falta la fecha del pago.');
  const [principal, ...extras] = datos.adjuntos;
  if (!principal?.url) throw new Error('Falta el comprobante del pago.');
  // Alerta contra duplicados (OC 4058: dos pagos totales de $50.151): un pago igual a otro o que deja la OC pagada de más pide una nota que diga por qué
  // (comisión, diferencia de cambio, otro pago real…). No se bloquea: se exige que alguien lo confirme a propósito.
  const previos = (await listarPagosOc(negocioId)).filter(p => p.ocFolio === datos.ocFolio.trim());
  const est = estadoPagoOc(previos, oc);
  // A mano no se anota lo que el banco ya mostró para esta orden: se confirma esa transferencia, y así queda con su respaldo y una sola vez.
  if (!principal.url.startsWith('banco:') && est.debido != null && est.falta > 0) {
    const clienteId = await clienteDe(negocioId), enlazados = await movimientosDePagos(clienteId, previos.map(p => p.id));
    const { nuevas } = sinRegistrar(datos.ocFolio.trim(), await transferenciasLibres(clienteId), previos.filter(p => !enlazados.has(p.id)));
    const aviso = yaSalio(nuevas.map(m => transferenciaVista(m, [oc?.proveedorRut ?? ''].filter(Boolean))).filter(t => !t.otroRut));
    if (aviso) throw new Error(`OC ${datos.ocFolio.trim()}: ${aviso}`);
  }
  const sospechoso = pagoSospechoso(previos, est.pagado, est.debido, { monto: datos.monto, fecha: datos.fecha }, TOLERANCIA_PAGO);
  if (sospechoso && (datos.nota?.trim().length ?? 0) < NOTA_MINIMA)
    throw new Error(`${sospechoso.texto} ¿Es un pago distinto? Escribe en la nota por qué (comisión, diferencia de cambio, otro pago real) y vuelve a guardar. Si fue un error, no lo registres de nuevo.`);
  const [ins] = await pool.query(
    `INSERT INTO compras_oc_pago (negocio_id, oc_folio, proveedor_nombre, tipo, monto, fecha, archivo_url, archivo_nombre, adjuntos_json, nota, creado_por, creado_por_nombre, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [negocioId, datos.ocFolio.trim(), datos.proveedorNombre, datos.tipo, Math.round(datos.monto), datos.fecha,
      principal.url, principal.nombre, extras.length ? JSON.stringify(extras) : null, datos.nota?.trim() || null, actorId, actorNombre, ahoraChileSQL()],
  ) as any;
  await registrarEvento({
    tipo: 'COMPRAS_PAGO_OC', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `${ETIQUETA[datos.tipo]} de $${Math.round(datos.monto).toLocaleString('es-CL')} a ${datos.proveedorNombre ?? 'proveedor'} (OC ${datos.ocFolio}), pagado el ${datos.fecha}.`,
    metadata: { negocio_id: negocioId, oc_folio: datos.ocFolio, tipo: datos.tipo, monto: datos.monto },
  });
  await ajustarSolicitudes(negocioId, datos.ocFolio.trim(), { id: actorId, nombre: actorNombre });
  return Number(ins.insertId);
}

/** Quita un pago registrado por error. Queda en el historial quién lo quitó y qué decía. */
export async function quitarPagoOc(negocioId: number, pagoId: number, actorId: number, actorNombre: string | null): Promise<void> {
  const pago = (await listarPagosOc(negocioId)).find(p => p.id === pagoId);
  if (!pago) throw new Error('Ese pago no existe en este negocio.');
  await pool.query(`DELETE FROM compras_oc_pago WHERE id = ? AND negocio_id = ?`, [pagoId, negocioId]);
  // Si el pago venía del banco (comprobante «banco:<id>»), su movimiento queda libre para asignarlo de nuevo.
  const [suyos] = await pool.query(`SELECT id, cliente_id FROM banco_movimiento WHERE pago_id = ?`, [pagoId]).catch(() => [[]]) as any;
  await pool.query(`UPDATE banco_movimiento SET negocio_id = NULL, oc_folio = NULL, pago_id = NULL, asignado_por = NULL, asignado_at = NULL WHERE pago_id = ?`, [pagoId]).catch(() => {});
  // Si era parte de una transferencia repartida y ya no queda ninguna parte asignada, vuelve a ser una sola.
  for (const m of suyos as any[]) await juntarPartes(Number(m.cliente_id), Number(m.id)).catch(e => console.error('[banco][juntar]', String(e)));
  await registrarEvento({
    tipo: 'COMPRAS_PAGO_OC', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se quitó el ${ETIQUETA[pago.tipo].toLowerCase()} de $${pago.monto.toLocaleString('es-CL')} a ${pago.proveedorNombre ?? 'proveedor'} (OC ${pago.ocFolio}, del ${pago.fecha}).`,
    metadata: { negocio_id: negocioId, pago },
  });
  await ajustarSolicitudes(negocioId, pago.ocFolio, { id: actorId, nombre: actorNombre });
}
