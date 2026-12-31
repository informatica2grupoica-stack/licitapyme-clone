// app/lib/compras-solicitud-pago.ts
// «MANDAR A PAGO» (docs/plan-mandar-a-pago.md, migration-233), paso 1: el asistente de compras pide el pago de una o varias OC,
// completas o con un abono. Aquí NO se paga nada ni se registra un pago: revisar y subir al banco está en compras-pagos-por-hacer.ts, y el pago hecho vive en compras_oc_pago.
// Todo por cliente_id. Reglas de montos y proveedor en compras-solicitud-pago-core.ts.
import { randomUUID } from 'node:crypto';
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { avisarPagoFuera } from '@/app/lib/compras-pago-canales';
import { cuentasEnCotizaciones } from '@/app/lib/cuenta-cotizacion';
import type { CuentaPropuesta } from '@/app/lib/cuenta-cotizacion-core';
import { revisarRiesgoRut } from '@/app/lib/proveedor-riesgo';
import { resumirRiesgo, type Riesgo } from '@/app/lib/proveedor-riesgo-core';
import { cuentasPagadas, pagosEnBancos } from '@/app/lib/validar-cuenta';
import type { PagosEnBanco } from '@/app/lib/validar-cuenta-core';
import { foliosDelAsunto } from '@/app/lib/banco-match-core';
import { CON_PENDIENTES } from '@/app/lib/pago-en-banco-core';
import type { PendienteLeida } from '@/app/lib/banco-movimientos';
import { listarPagosOc, ocsConFacturas, foliosComoGasto, type AdjuntoPago, type OcConFacturas } from '@/app/lib/compras-pagos-oc';
import { crearProveedor, validarProveedorObuma } from '@/app/lib/compras-proveedores';
import { rutPlanoProveedor, rutProveedorValido } from '@/app/lib/compras-proveedores-validar';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';
import {
  disponibleParaPedir, excedePrimerPago, validarCuenta, completarDatos, validarSolicitud, revisarProveedor, repartirPagos, MAX_OC_POR_ENVIO,
  type Disponible, type EstadoSolicitud, type FichaProveedor, type RevisionProveedor, type TipoSolicitud, bancoPago, type BancoPago, type CuentaProveedor,
} from '@/app/lib/compras-solicitud-pago-core';

export interface SolicitudPago {
  id: number; ocFolio: string; proveedorNombre: string | null; tipo: TipoSolicitud; monto: number; adjuntos: AdjuntoPago[];
  estado: EstadoSolicitud; creadoPor: number; creadoPorNombre: string | null; createdAt: string; motivo: string | null;
  /** Desde qué banco se paga; null = todavía no se elige. */
  banco: BancoPago | null;
  subidoAt: string | null; subidoPorNombre: string | null; subidoTexto: string | null; subidoAdjuntos: AdjuntoPago[];
  /** Lo que ya se pagó de esta solicitud (el jefe puede realizarla en varias transferencias). */
  pagado: number;
}
type PagoLeido = { id: number; ocFolio: string; tipo: string; monto: number; fecha: string; createdAt: string };
export interface PedidoPago { ocFolio: string; tipo: TipoSolicitud; monto: number | null; proveedorConfirmado: boolean; cuenta?: CuentaProveedor | null }
type Consulta = Pick<typeof pool, 'query'>;

export async function listarSolicitudes(clienteId: number, negocioId: number, con: Consulta = pool): Promise<SolicitudPago[]> {
  const [rows] = await con.query(
    `SELECT id, oc_folio, proveedor_nombre, tipo, monto, adjuntos_json, estado, creado_por, creado_por_nombre, motivo,
            DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at, DATE_FORMAT(subido_at, '%Y-%m-%d %H:%i:%s') AS subido_at,
            banco, subido_por_nombre, subido_texto, subido_adjuntos_json
       FROM compras_solicitud_pago WHERE cliente_id = ? AND negocio_id = ? ORDER BY id`, [clienteId, negocioId]) as any;
  return (rows as any[]).map(r => ({
    id: r.id, ocFolio: r.oc_folio, proveedorNombre: r.proveedor_nombre, tipo: r.tipo, monto: Number(r.monto),
    adjuntos: r.adjuntos_json ? JSON.parse(r.adjuntos_json) : [], estado: r.estado, creadoPor: r.creado_por, creadoPorNombre: r.creado_por_nombre,
    createdAt: r.created_at, motivo: r.motivo, banco: bancoPago(r.banco)?.id ?? null, subidoAt: r.subido_at, subidoPorNombre: r.subido_por_nombre, subidoTexto: r.subido_texto,
    subidoAdjuntos: r.subido_adjuntos_json ? JSON.parse(r.subido_adjuntos_json) : [], pagado: 0,
  }));
}

export interface Contexto { ocs: OcConFacturas[]; comoGasto: string[] }
export const leerContexto = async (negocioId: number): Promise<Contexto> => {
  const [ocs, comoGasto] = await Promise.all([ocsConFacturas(negocioId), foliosComoGasto(negocioId)]);
  return { ocs, comoGasto };
};
/** Las solicitudes con lo que ya se pagó de cada una. */
export function conPagado(solicitudes: SolicitudPago[], pagos: PagoLeido[]): SolicitudPago[] {
  return [...new Set(solicitudes.map(s => s.ocFolio))].flatMap(folio => {
    const suyas = solicitudes.filter(s => s.ocFolio === folio), cubierto = repartirPagos(suyas, pagos.filter(p => p.ocFolio === folio));
    return suyas.map(s => ({ ...s, pagado: cubierto.get(s.id) ?? 0 }));
  }).sort((a, b) => a.id - b.id);
}
export const saldoDe = (oc: OcConFacturas, ctx: Contexto, pagos: PagoLeido[], solicitudes: SolicitudPago[]): Disponible =>
  disponibleParaPedir(oc, pagos.filter(p => p.ocFolio === oc.folio), conPagado(solicitudes.filter(s => s.ocFolio === oc.folio), pagos), ctx.comoGasto.includes(oc.folio));

/** Las solicitudes del negocio y cuánto queda por pedir en cada OC. */
export async function resumenSolicitudes(clienteId: number, negocioId: number) {
  const [ctx, pagos, solicitudes] = await Promise.all([leerContexto(negocioId), listarPagosOc(negocioId), listarSolicitudes(clienteId, negocioId)]);
  return { solicitudes: conPagado(solicitudes, pagos), ocs: ctx.ocs.map(oc => ({ folio: oc.folio, ...saldoDe(oc, ctx, pagos, solicitudes) })) };
}

/** Ficha del proveedor de la OC: por su id de Obuma, por RUT, o por nombre si es extranjero (RUT genérico). Solo consulta Obuma en vivo si el RUT
 *  no está enlazado en el catálogo (cupo diario). */
async function fichaDeOc(oc: OcConFacturas): Promise<FichaProveedor | null> {
  const buscar = async (donde: string, valor: string) => ((await pool.query(
    `SELECT id, nombre_empresa, rut, obuma_proveedor_id, banco, tipo_cuenta, numero_cuenta, titular_cuenta, rut_titular, COALESCE(NULLIF(correo_pagos, ''), NULLIF(correo, '')) AS correo_pagos, obuma_banco, obuma_tipo_cuenta, obuma_numero_cuenta
       FROM compras_proveedor WHERE ${donde} ORDER BY activo DESC, (obuma_proveedor_id IS NOT NULL) DESC, id LIMIT 1`, [valor]) as any)[0] as any[])[0];
  const rut = oc.proveedorRut, comun = !!rut && !esRutGenericoExtranjero(rut);
  let p = oc.proveedorObumaId ? await buscar('obuma_proveedor_id = ?', oc.proveedorObumaId) : null;
  if (!p && comun) p = await buscar(`UPPER(REPLACE(REPLACE(rut, '.', ''), '-', '')) = ?`, rutPlanoProveedor(rut));
  if (!p && !comun && oc.proveedorNombre) p = await buscar('nombre_empresa = ?', oc.proveedorNombre.trim());
  let obumaId: string | null = oc.proveedorObumaId ?? (p?.obuma_proveedor_id ? String(p.obuma_proveedor_id) : null);
  if (!obumaId && comun && rutProveedorValido(rut)) obumaId = (await validarProveedorObuma(rut!).catch(() => null))?.obumaProveedorId ?? null;
  if (!p && !obumaId) return null;
  const [[h]] = obumaId ? await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS monto, DATE_FORMAT(MAX(fecha), '%Y-%m-%d') AS ultima
       FROM compras_historial_oc WHERE obuma_proveedor_id = ? AND COALESCE(estado, '') NOT LIKE 'ANULAD%' AND COALESCE(folio, '') <> ?`, [obumaId, oc.folio]) as any : [[null]];
  const rutPropio = p?.rut && !esRutGenericoExtranjero(p.rut) ? String(p.rut) : null;
  return {
    id: p?.id ?? null, nombre: p?.nombre_empresa ?? null, rut: rutPropio, enObuma: !!obumaId,
    compras: { cantidad: Number(h?.n ?? 0), monto: Number(h?.monto ?? 0), ultima: h?.ultima ?? null },
    // Manda lo escrito en Licitank; si no hay, lo leído de Obuma.
    banco: p?.numero_cuenta ? { banco: p.banco, tipo: p.tipo_cuenta, numero: String(p.numero_cuenta), titular: p.titular_cuenta, rutTitular: p.rut_titular, correo: p.correo_pagos }
      : p?.obuma_numero_cuenta ? { banco: p.obuma_banco, tipo: p.obuma_tipo_cuenta, numero: String(p.obuma_numero_cuenta), titular: null, rutTitular: null, correo: p.correo_pagos } : null,
  };
}

/** Lo que ya se le pagó a un proveedor. A los extranjeros, que comparten RUT genérico, se los distingue por el nombre. */
export async function pagosAlProveedor(clienteId: number, prov: RevisionProveedor): Promise<{ cantidad: number; monto: number }> {
  if (!prov.rut) return { cantidad: 0, monto: 0 };
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(p.monto), 0) AS monto FROM compras_oc_pago p JOIN negocios n ON n.id = p.negocio_id
      WHERE n.cliente_id = ? AND p.monto > 0 AND EXISTS (SELECT 1 FROM obuma_compras o WHERE o.folio = p.oc_folio
        AND UPPER(REPLACE(REPLACE(o.proveedor_rut, '.', ''), '-', '')) = ?${prov.extranjero ? ' AND o.proveedor_razon_social = ?' : ''})`,
    [clienteId, rutPlanoProveedor(prov.rut), ...(prov.extranjero ? [prov.nombre ?? ''] : [])]) as any;
  return { cantidad: Number(r.n), monto: Number(r.monto) };
}

/** Lo que ya se le ha comprado o pagado, y si es la primera vez. `primerPago` = lo ya mandado y sin pagar, en todas las licitaciones; null = no es nuevo (o es extranjero: no se le transfiere así). */
export interface Conocido { nuevo: boolean; primerPago: { pedido: number } | null; pagos: { cantidad: number; monto: number }; enBancos: PagosEnBanco | null; pagadoAntes: { banco: string; fecha: string } | null }
async function conocidoDe(clienteId: number, prov: RevisionProveedor): Promise<Conocido> {
  const rut = prov.rut && !prov.extranjero ? rutPlanoProveedor(prov.rut) : null;
  const [pagos, bancos, cuentas] = await Promise.all([pagosAlProveedor(clienteId, prov), rut ? pagosEnBancos(clienteId, [rut]) : null, rut ? cuentasPagadas(clienteId, [rut]) : null]);
  const enBancos = bancos?.get(rut!) ?? null, ultima = [...(cuentas?.get(rut!) ?? [])].sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
  const nuevo = !prov.compras.cantidad && !pagos.cantidad && !enBancos && !ultima;
  let primerPago: Conocido['primerPago'] = null;
  if (nuevo && rut) {
    const [[s]] = await pool.query(`SELECT COALESCE(SUM(monto), 0) AS n FROM compras_solicitud_pago WHERE cliente_id = ? AND estado IN ('POR_REVISAR','SUBIDO') AND UPPER(REPLACE(REPLACE(COALESCE(proveedor_rut, ''), '.', ''), '-', '')) = ?`, [clienteId, rut]) as any;
    primerPago = { pedido: Number(s.n) };
  }
  return { nuevo, primerPago, pagos, enBancos, pagadoAntes: !enBancos && ultima ? { banco: ultima.banco, fecha: ultima.fecha } : null };
}

/** Lo ya pagado y lo que espera en el banco, para no pedir dos veces lo mismo. `proveedor` = sus últimas transferencias, de todas las órdenes. `esperan` = null si todavía no se lee el banco con lo pendiente. */
export interface Historial {
  oc: { fecha: string; monto: number; nota: string | null }[]; proveedor: { fecha: string; monto: number; banco: string; asunto: string }[];
  /** Lo que ya se mandó a pago de esta orden y sigue sin pagarse. */ mandadas: { fecha: string; monto: number; porNombre: string | null; subida: boolean }[];
  esperan: (Pick<PendienteLeida, 'numero' | 'fecha' | 'monto' | 'referencia' | 'espera'> & { banco: string; deEstaOc: boolean; visto: string })[] | null;
}
const ULTIMAS = 5;
/** Lo que esperaba en cada banco la última vez que se leyó con lo pendiente. No entra al banco. */
async function esperanEnBancos(clienteId: number): Promise<{ banco: string; visto: string; filas: PendienteLeida[] }[]> {
  const [rows] = await pool.query(`SELECT banco, DATE_FORMAT(inicio, '%Y-%m-%d %H:%i') AS visto, saldos_json AS j FROM banco_lectura
      WHERE id IN (SELECT MAX(id) FROM banco_lectura WHERE cliente_id = ? AND estado = 'OK' AND saldos_json IS NOT NULL AND periodo LIKE ? GROUP BY banco)`, [clienteId, `%${CON_PENDIENTES}`]) as any;
  return (rows as { banco: string; visto: string; j: string }[]).map(r => ({ banco: r.banco, visto: r.visto, filas: (JSON.parse(r.j).pendientes ?? []) as PendienteLeida[] }));
}
async function ultimasTransferencias(clienteId: number, rut: string): Promise<Historial['proveedor']> {
  const [rows] = await pool.query(`SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, cargo AS monto, banco, IF(LOCATE('Asunto: ', descripcion), SUBSTRING_INDEX(descripcion, 'Asunto: ', -1), '') AS asunto FROM banco_movimiento
      WHERE cliente_id = ? AND cargo > 0 AND descripcion LIKE ? ORDER BY fecha DESC, id DESC LIMIT ${ULTIMAS}`, [clienteId, `%· RUT ${rut} %`]) as any;
  return (rows as any[]).map(r => ({ fecha: r.fecha, monto: Number(r.monto), banco: r.banco, asunto: r.asunto }));
}

export interface OcParaMandar extends Disponible { /** Solo al mandar un pago; un proveedor extranjero trae solo lo de la orden. */ historial?: Historial; folio: string; conFactura: boolean; avisosOc: string[]; proveedor: RevisionProveedor; /** Si no tiene cuenta guardada: la de una cotización ya leída, para que la persona la confirme. */ cuentaPropuesta?: CuentaPropuesta | null; /** SII y quiebras, al día. */ riesgo?: Riesgo; conocido?: Conocido }

export const SIN_FACTURA = 'Todavía sin factura.';
export async function revisarOc(oc: OcConFacturas, disp: Disponible): Promise<OcParaMandar & { proveedorId: number | null }> {
  const ficha = await fichaDeOc(oc);
  const conFactura = oc.facturas.some(f => !f.anulada);
  const avisosOc: string[] = [];
  if (!conFactura) avisosOc.push(SIN_FACTURA);
  if (oc.internacional) avisosOc.push('Orden internacional: el monto en pesos depende del tipo de cambio del día.');
  if (oc.totalOriginal != null) avisosOc.push(`La OC completa es de $${Math.round(oc.totalOriginal).toLocaleString('es-CL')}: aquí va solo la parte de esta licitación.`);
  return { folio: oc.folio, ...disp, conFactura, avisosOc, proveedor: revisarProveedor(oc, ficha), proveedorId: ficha?.id ?? null };
}

/** Lo que ve la persona antes de enviar: saldo y proveedor de cada OC elegida. De dónde sale cada dato lo ven solo los administradores. */
export async function revisarParaMandar(clienteId: number, negocioId: number, folios: string[], admin: boolean): Promise<OcParaMandar[]> {
  const [ctx, pagos, solicitudes] = await Promise.all([leerContexto(negocioId), listarPagosOc(negocioId), listarSolicitudes(clienteId, negocioId)]);
  const out: OcParaMandar[] = [];
  for (const oc of ctx.ocs.filter(o => folios.includes(o.folio)).slice(0, MAX_OC_POR_ENVIO)) out.push(await revisarOc(oc, saldoDe(oc, ctx, pagos, solicitudes)));
  const sinCuenta = out.filter(o => !o.proveedor.banco && !o.proveedor.extranjero && !o.proveedor.bloqueo && o.proveedor.rut);
  const propuestas = await cuentasEnCotizaciones(clienteId, sinCuenta.map(o => ({ rut: o.proveedor.rut!, nombre: o.proveedor.nombre })));
  for (const o of sinCuenta) o.cuentaPropuesta = propuestas.get(rutPlanoProveedor(o.proveedor.rut!)) ?? null;
  // Una vez por proveedor, aunque venga en varias órdenes.
  const clave = (o: OcParaMandar) => `${o.proveedor.rut}|${o.proveedor.extranjero ? o.proveedor.nombre : ''}`, unicos = [...new Map(out.map(o => [clave(o), o])).values()];
  const datos = new Map(await Promise.all(unicos.map(async o => {
    const [riesgo, conocido] = await Promise.all([revisarRiesgoRut(o.proveedor.rut), conocidoDe(clienteId, o.proveedor)]);
    return [clave(o), { riesgo: admin ? riesgo : resumirRiesgo(riesgo), conocido }] as const;
  })));
  for (const o of out) Object.assign(o, datos.get(clave(o)));
  const bancos = await esperanEnBancos(clienteId), ruts = [...new Set(out.filter(o => o.proveedor.rut && !o.proveedor.extranjero).map(o => rutPlanoProveedor(o.proveedor.rut!)))];
  const ultimas = new Map(await Promise.all(ruts.map(async r => [r, await ultimasTransferencias(clienteId, r)] as const)));
  const vivas = conPagado(solicitudes, pagos).filter(s => (s.estado === 'POR_REVISAR' || s.estado === 'SUBIDO') && s.pagado < s.monto);
  for (const o of out) {
    const rut = o.proveedor.rut && !o.proveedor.extranjero ? rutPlanoProveedor(o.proveedor.rut) : null;
    o.historial = {
      mandadas: vivas.filter(s => s.ocFolio === o.folio).map(s => ({ fecha: s.createdAt, monto: s.monto - s.pagado, porNombre: s.creadoPorNombre, subida: s.estado === 'SUBIDO' })),
      oc: pagos.filter(p => p.ocFolio === o.folio).map(p => ({ fecha: p.fecha, monto: p.monto, nota: p.nota })), proveedor: (rut && ultimas.get(rut)) || [],
      esperan: !rut || !bancos.length ? null : bancos.flatMap(b => b.filas.filter(f => rutPlanoProveedor(f.rut) === rut)
        .map(f => ({ numero: f.numero, fecha: f.fecha, monto: f.monto, referencia: f.referencia, espera: f.espera, banco: b.banco, visto: b.visto, deEstaOc: foliosDelAsunto(`· Asunto: ${f.referencia}`).includes(o.folio.toUpperCase()) }))),
    };
  }
  return out;
}

/** Guarda todas o ninguna. El saldo se vuelve a calcular con el negocio bloqueado: dos personas no pueden pedir la misma plata a la vez.
 *  `subir` guarda los adjuntos de una OC y corre solo cuando todo lo demás está bien. */
export async function crearSolicitudes(
  clienteId: number, negocioId: number, pedidos: PedidoPago[], subir: (folio: string) => Promise<AdjuntoPago[]>,
  actor: { id: number; nombre: string | null }, /** Lo sube la misma persona: nadie más tiene que hacer algo todavía. */ loSubeElMismo = false,
): Promise<void> {
  if (!pedidos.length) throw new Error('Elige al menos una orden de compra.');
  if (pedidos.length > MAX_OC_POR_ENVIO) throw new Error(`Máximo ${MAX_OC_POR_ENVIO} órdenes por envío.`);
  if (new Set(pedidos.map(p => p.ocFolio)).size !== pedidos.length) throw new Error('Hay una orden repetida en el envío.');
  const ctx = await leerContexto(negocioId);
  const calcular = (pagos: PagoLeido[], solicitudes: SolicitudPago[]) => pedidos.map(p => {
    const oc = ctx.ocs.find(o => o.folio === p.ocFolio);
    if (!oc) throw new Error(`La OC ${p.ocFolio} no existe en esta licitación o está anulada.`);
    const disp = saldoDe(oc, ctx, pagos, solicitudes);
    const v = validarSolicitud(p, disp);
    if (v.error !== undefined) throw new Error(`OC ${p.ocFolio}: ${v.error}`);
    return { p, oc, disp, monto: v.monto };
  });

  const listas = [], completos = new Map<string, ReturnType<typeof completarDatos>['guardar']>(), cuentas = new Map<string, CuentaProveedor>();   // por RUT: con dos OC del mismo proveedor se escribe una vez
  for (const x of calcular(await listarPagosOc(negocioId), await listarSolicitudes(clienteId, negocioId))) {
    const { proveedor, proveedorId } = await revisarOc(x.oc, x.disp);
    if (proveedor.bloqueo) throw new Error(`OC ${x.oc.folio}: ${proveedor.bloqueo}`);
    if (proveedor.porConfirmar.length && !x.p.proveedorConfirmado) throw new Error(`OC ${x.oc.folio}: confirma que revisaste al proveedor. ${proveedor.porConfirmar.join(' ')}`);
    const rut = proveedor.rut ? rutPlanoProveedor(proveedor.rut) : '';
    let cuentaNueva = false;
    if (proveedor.banco) {
      if (x.p.cuenta && x.p.cuenta.numero.replace(/[\s.-]/g, '') !== proveedor.banco.numero.replace(/[\s.-]/g, ''))
        throw new Error(`OC ${x.oc.folio}: otra persona ya guardó una cuenta distinta de este proveedor. Cierra esta ventana y ábrela de nuevo para verla.`);
      if (!proveedor.extranjero) {   // la cuenta tiene que llegar completa, con su correo (regla del dueño, 30-dic-2026)
        let g = completos.get(rut);
        if (g === undefined) {
          const v = completarDatos(proveedor.banco, x.p.cuenta ?? null);
          if (v.error !== undefined) throw new Error(`OC ${x.oc.folio}: ${v.error}`);
          completos.set(rut, g = v.guardar);
        }
        if (g) proveedor.banco = { ...proveedor.banco, ...g };
      }
    } else if (!proveedor.extranjero) {   // sin cuenta no se puede transferir: la escribe quien manda el pago (regla del dueño, 29-dic-2026)
      let c = cuentas.get(rut);
      if (!c) {
        if (!x.p.cuenta) throw new Error(`OC ${x.oc.folio}: falta la cuenta bancaria del proveedor. Escríbela para que se le pueda pagar.`);
        const v = validarCuenta(x.p.cuenta);
        if (v.error !== undefined) throw new Error(`OC ${x.oc.folio}: ${v.error}`);
        if (rutPlanoProveedor(v.cuenta.rutTitular) !== rut && !x.p.proveedorConfirmado) throw new Error(`OC ${x.oc.folio}: el titular de la cuenta tiene otro RUT. Confirma que lo revisaste.`);
        cuentas.set(rut, c = v.cuenta);
      }
      cuentaNueva = true;
      proveedor.banco = c;
    }
    listas.push({ folio: x.oc.folio, monto: x.monto, proveedor, proveedorId, rut, cuentaNueva });
  }
  for (const rut of new Set(listas.map(l => l.rut).filter(Boolean))) {   // el primer pago a un proveedor tiene tope, sumando sus órdenes
    const suyas = listas.filter(l => l.rut === rut), { primerPago } = await conocidoDe(clienteId, suyas[0].proveedor);
    const error = primerPago && excedePrimerPago(suyas.reduce((s, l) => s + l.monto, 0), primerPago.pedido);
    if (error) throw new Error(`OC ${suyas.map(l => l.folio).join(', ')}: ${error}`);
  }
  const adjuntos = new Map<string, AdjuntoPago[]>();
  for (const l of listas) adjuntos.set(l.folio, await subir(l.folio));

  // La cuenta se guarda antes que el pedido: si el pedido falla, queda en la ficha y no hay que escribirla de nuevo.
  for (const [rut, cuenta] of cuentas) {
    const suyas = listas.filter(l => l.rut === rut), id = await completarCuenta({ id: suyas.find(l => l.proveedorId)?.proveedorId ?? null, rut: suyas[0].proveedor.rut, nombre: suyas[0].proveedor.nombre ?? '' }, cuenta, negocioId, suyas[0].folio, actor);
    for (const l of suyas) l.proveedorId = id;
  }
  for (const [rut, datos] of completos) {
    const l = datos && listas.find(x => x.rut === rut && x.proveedorId);
    if (l) await guardarDatosDePago({ id: l.proveedorId!, nombre: l.proveedor.nombre ?? 'proveedor' }, datos, negocioId, l.folio, actor);
  }

  const con = await pool.getConnection();
  try {
    await con.beginTransaction();
    await con.query('SELECT id FROM negocios WHERE id = ? FOR UPDATE', [negocioId]);
    const [pagos] = await con.query(`SELECT id, oc_folio AS ocFolio, tipo, monto, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS createdAt FROM compras_oc_pago WHERE negocio_id = ?`, [negocioId]) as any;
    const ahora = calcular((pagos as any[]).map(x => ({ ...x, monto: Number(x.monto) })), await listarSolicitudes(clienteId, negocioId, con));
    const lote = randomUUID(), fecha = ahoraChileSQL();
    for (const { p, oc, monto } of ahora) {
      const l = listas.find(x => x.folio === oc.folio)!, adj = adjuntos.get(oc.folio) ?? [];
      if (monto !== l.monto) throw new Error(`OC ${oc.folio}: el saldo cambió mientras la enviabas. Revísala de nuevo.`);
      await con.query(
        `INSERT INTO compras_solicitud_pago (cliente_id, negocio_id, lote, oc_folio, proveedor_id, proveedor_nombre, proveedor_rut, tipo, monto, razon, adjuntos_json, revision_json, creado_por, creado_por_nombre, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [clienteId, negocioId, lote, oc.folio, l.proveedorId, l.proveedor.nombre, l.proveedor.rut, p.tipo, monto, '',   // `razon` ya no se pide (dueño, 31-dic-2026); la columna conserva las antiguas
          adj.length ? JSON.stringify(adj) : null, JSON.stringify(l.cuentaNueva ? { ...l.proveedor, cuentaEscritaPor: actor.nombre ?? 'el asistente' } : l.proveedor), actor.id, actor.nombre, fecha]);
    }
    await con.commit();
  } catch (e) {
    await con.rollback().catch(() => {});
    throw e;
  } finally { con.release(); }
  if (loSubeElMismo) return;
  const [[neg]] = await pool.query('SELECT licitacion_codigo AS codigo FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
  const que = listas.length === 1 ? `la OC ${listas[0].folio} de ${listas[0].proveedor.nombre ?? 'proveedor'}` : `${listas.length} órdenes de compra`;
  await avisarPago(clienteId, {
    paso: 'mandado', pagan: true, negocioId, folios: listas.map(l => l.folio), url: `/compras/pagos?licitacion=${negocioId}&ver=subir`,
    mensaje: `${actor.nombre ?? 'Alguien'} mandó a pago ${que} por $${listas.reduce((s, l) => s + l.monto, 0).toLocaleString('es-CL')} con IVA (${neg?.codigo ?? 'sin código'}).${cuentas.size ? ' Trae la cuenta bancaria que faltaba.' : ''}`,
  }, actor);
}

/** Guarda la cuenta que faltaba en la ficha del proveedor (la API de Obuma no guarda cuentas) y sirve para los pagos que vengan. Devuelve su ficha.
 *  Solo completa: si ya hay una, no la cambia; eso se corrige en Proveedores. `c` ya viene revisada por validarCuenta. */
export async function completarCuenta(prov: { id: number | null; rut: string | null; nombre: string }, c: CuentaProveedor, negocioId: number, ocFolio: string, actor: { id: number; nombre: string | null }): Promise<number> {
  const id = prov.id ?? await crearProveedor({ rut: prov.rut, nombreEmpresa: prov.nombre }, actor.id, actor.nombre);
  const [r] = await pool.query(
    `UPDATE compras_proveedor SET banco = ?, tipo_cuenta = ?, numero_cuenta = ?, titular_cuenta = ?, rut_titular = ?, correo_pagos = COALESCE(?, correo_pagos), updated_at = ?
      WHERE id = ? AND COALESCE(numero_cuenta, '') = '' AND COALESCE(obuma_numero_cuenta, '') = ''`,
    [c.banco, c.tipo, c.numero, c.titular, c.rutTitular || null, c.correo || null, ahoraChileSQL(), id]) as any;
  if (!r.affectedRows) throw new Error(YA_TIENE_CUENTA);
  const [[neg]] = await pool.query('SELECT licitacion_codigo AS codigo FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
  await registrarEvento({
    tipo: 'COMPRAS_PROVEEDOR_CUENTA', licitacionCodigo: neg?.codigo ?? null, actorId: actor.id, actorNombre: actor.nombre,
    mensaje: `${actor.nombre ?? 'Alguien'} guardó la cuenta de "${prov.nombre}": ${c.banco}, terminada en ${c.numero.slice(-4)}.`.slice(0, 490),
    metadata: { proveedor_id: id, oc_folio: ocFolio, rut_titular: c.rutTitular || null },
  });
  return id;
}
/** Completa la cuenta que ya tenía: el correo de pagos, y el banco o el tipo solo si estaban vacíos (en la cuenta que manda: la de Licitank o la de Obuma). */
export async function guardarDatosDePago(prov: { id: number; nombre: string }, d: Pick<CuentaProveedor, 'banco' | 'tipo' | 'correo'>, negocioId: number, ocFolio: string, actor: { id: number; nombre: string | null }): Promise<void> {
  const vacio = (col: string) => `COALESCE(${col}, '') = ''`, propia = `NOT (${vacio('numero_cuenta')})`;
  await pool.query(
    `UPDATE compras_proveedor SET banco = IF(${propia} AND ${vacio('banco')}, ?, banco), tipo_cuenta = IF(${propia} AND ${vacio('tipo_cuenta')}, ?, tipo_cuenta),
        obuma_banco = IF(${vacio('numero_cuenta')} AND ${vacio('obuma_banco')}, ?, obuma_banco), obuma_tipo_cuenta = IF(${vacio('numero_cuenta')} AND ${vacio('obuma_tipo_cuenta')}, ?, obuma_tipo_cuenta) WHERE id = ?`,
    [d.banco, d.tipo, d.banco, d.tipo, prov.id]);
  const [[neg]] = await pool.query('SELECT licitacion_codigo AS codigo FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
  await guardarCorreoPagos(prov, d.correo, neg?.codigo ?? '', ocFolio, actor, `${d.banco}, ${d.tipo}`);
}
/** El correo al que el banco avisa la transferencia. Security lo exige cuando va un comentario, y el comentario lleva el N° de la OC. */
export async function guardarCorreoPagos(prov: { id: number; nombre: string }, correo: string, codigo: string, ocFolio: string, actor: { id: number; nombre: string | null }, cuenta?: string): Promise<void> {
  await pool.query('UPDATE compras_proveedor SET correo_pagos = ?, updated_at = ? WHERE id = ?', [correo, ahoraChileSQL(), prov.id]);
  await registrarEvento({
    tipo: 'COMPRAS_PROVEEDOR_CUENTA', licitacionCodigo: codigo, actorId: actor.id, actorNombre: actor.nombre,
    mensaje: `${actor.nombre ?? 'Alguien'} guardó el correo de pagos de "${prov.nombre}": ${correo}${cuenta ? ` (cuenta en ${cuenta})` : ''}.`.slice(0, 490), metadata: { proveedor_id: prov.id, oc_folio: ocFolio },
  });
}
export const YA_TIENE_CUENTA = 'Este proveedor ya tiene una cuenta guardada. Actualiza la lista; si está mala, corrígela en Proveedores.';

/** Nadie la llenó con la extensión, el robot no la tocó y no se vio cargada: si no, quedaría una transferencia en el banco sin su solicitud. */
const SIN_CARGAR = ["$.tomado.partes", "$.robot.partes", "$.enBanco.filas"].map(k => ` AND COALESCE(JSON_LENGTH(revision_json, '${k}'), 0) = 0`).join('') + " AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(revision_json, '$.robot.estado')), '') <> 'EN_CURSO'";
/** La retira quien la pidió (o un administrador), mientras nadie la haya subido al banco. */
export async function anularSolicitud(clienteId: number, negocioId: number, id: number, actor: { id: number; nombre: string | null; admin: boolean }): Promise<void> {
  const [r] = await pool.query(
    `UPDATE compras_solicitud_pago SET estado = 'ANULADO', resuelto_por = ?, resuelto_por_nombre = ?, resuelto_at = ?
      WHERE id = ? AND cliente_id = ? AND negocio_id = ? AND estado = 'POR_REVISAR'${SIN_CARGAR}${actor.admin ? '' : ' AND creado_por = ?'}`,
    [actor.id, actor.nombre, ahoraChileSQL(), id, clienteId, negocioId, ...(actor.admin ? [] : [actor.id])]) as any;
  if (!r.affectedRows) throw new Error('No se puede retirar: ya se llenó o se subió al banco, la rechazaron, o la pidió otra persona. Si está en el banco, pídele a un administrador que la rechace.');
}

/** Aviso de un paso del pago: campana, ventanita en pantalla, teléfono, correo y WhatsApp. `pagan` = administradores y quien tenga `compras_pagar`, menos quien tenga «Sin pagos»; `personas` = ids sueltos.
 *  A quien hizo la acción no se le avisa. Mismo freno que compras-avisos.ts: en local, o con COMPRAS_AVISOS_SOLO_YO=1, llega solo a quien la hizo.
 *  Devuelve a quiénes les llegó. Nunca frena la acción. */
export async function avisarPago(
  clienteId: number, a: { paso: 'mandado' | 'subido' | 'devuelto' | 'sinver' | 'rojo'; pagan?: boolean; personas?: number[]; negocioId: number; folios: string[]; mensaje: string; url: string },
  actor: { id: number; nombre: string | null },
): Promise<number[]> {
  try {
    const soloYo = process.env.NODE_ENV !== 'production' || /^(1|true)$/i.test(process.env.COMPRAS_AVISOS_SOLO_YO || '');
    const [dest] = await pool.query(soloYo ? 'SELECT id, nombre FROM usuarios WHERE id = ?'
      : `SELECT id, nombre FROM usuarios WHERE activo = 1 AND cliente_id = ? AND id <> ? AND (id IN (?)${a.pagan ? " OR ((rol = 'admin' OR JSON_EXTRACT(permisos, '$.compras_pagar') = TRUE) AND COALESCE(JSON_EXTRACT(permisos, '$.compras_sin_pagos') = TRUE, FALSE) = FALSE)" : ''})`,
    soloYo ? [actor.id] : [clienteId, actor.id, a.personas?.length ? a.personas : [0]]) as any;
    const [[neg]] = await pool.query('SELECT licitacion_codigo, licitacion_nombre FROM negocios WHERE id = ? LIMIT 1', [a.negocioId]) as any;
    const mensaje = `${soloYo ? '[PRUEBA · solo para ti] ' : ''}${a.mensaje}`;
    for (const u of dest as any[]) await registrarEvento({
      tipo: 'COMPRAS_SOLICITUD_PAGO', licitacionCodigo: neg?.licitacion_codigo ?? null, licitacionNombre: neg?.licitacion_nombre ?? null,
      usuarioId: u.id, usuarioNombre: u.nombre, actorId: actor.id, actorNombre: actor.nombre, mensaje: mensaje.slice(0, 490),
      metadata: { negocio_id: a.negocioId, folios: a.folios, paso: a.paso, url: a.url },
    });
    const ids = (dest as any[]).map(u => Number(u.id));
    void avisarPagoFuera(clienteId, ids, { paso: a.paso, codigo: neg?.licitacion_codigo ?? null, mensaje, url: a.url });
    return ids;
  } catch (e) { console.error('[solicitudes-pago][aviso]', String(e).slice(0, 200)); return []; }
}
