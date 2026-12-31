// app/lib/compras-pagos-por-hacer.ts
// «PAGOS POR HACER» (docs/plan-mandar-a-pago.md): lo que los asistentes mandaron a pago, de todas las licitaciones de la empresa.
// Quien lo mandó (`compras_pagar_propios`), o quien sube los de todos, lo revisa y lo SUBE al banco; el jefe entra a su banco y lo realiza. Subido NO es pagado: el pago se
// registra cuando aparece en el banco («Buscar pagos») o a mano con respaldo, y ahí la solicitud se cierra sola (compras-solicitud-cierre.ts).
// LICITANK no paga: a lo más el robot deja la transferencia esperando aprobación en el banco (compras-robot-security.ts). Todo por cliente_id.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { alcancePagos } from '@/app/lib/api-auth';
import { listarPagosOc, registrarPagoOc, type AdjuntoPago } from '@/app/lib/compras-pagos-oc';
import { tipoDeParte } from '@/app/lib/banco-reparto-core';
import { avisarPago, SIN_FACTURA, completarCuenta, conPagado, guardarCorreoPagos, guardarDatosDePago, leerContexto, listarSolicitudes, pagosAlProveedor, revisarOc, saldoDe, YA_TIENE_CUENTA, type SolicitudPago } from '@/app/lib/compras-solicitud-pago';
import { asuntoDePago, BANCOS_PAGO, avisoPrimera, bancoPago, completarDatos, repartirPagos, TOLERANCIA_PAGO_SOLICITUD, tramosEnBanco, validarCuenta, type BancoPago, type CuentaProveedor, type RevisionProveedor } from '@/app/lib/compras-solicitud-pago-core';
import { revisarRiesgoRut } from '@/app/lib/proveedor-riesgo';
import { cuentasEnCotizaciones } from '@/app/lib/cuenta-cotizacion';
import { cuentasUsadas, type CuentaPropuesta } from '@/app/lib/cuenta-cotizacion-core';
import { COMENTARIO_MINIMO, motivosPropios, evaluarPauta, FALTA_PASO, type Autorizada, type Confirmada, type Pauta } from '@/app/lib/pauta-pago-core';
import { avisoDeUltima, nuevaEnBanco, ultimaFueAOtra, validarCuentaDePago, cuentaPlana, type PagosEnBanco, type ValidacionCuenta } from '@/app/lib/validar-cuenta-core';
import { avisosDeRevision, pendientesDe, reclamarHasta, type RevisionHecha, type RevisionPago } from '@/app/lib/revision-pago-core';
import { datosDeRevision } from '@/app/lib/revision-pago';
import { cuentasEnObuma, cuentasPagadas, evidenciasDe, pagosEnBancos } from '@/app/lib/validar-cuenta';
import { rutPlanoProveedor as plano } from '@/app/lib/compras-proveedores-validar';
import { confirmarPropuesta, hayRobotSecurity, ultimaLectura } from '@/app/lib/banco-movimientos';
import { avisoParecidas, lecturaVigente, HORAS_SIN_VER, minutosEntre, porLiberar, type PorLiberar, numerosDeOperacion, sinAparecer, sinRegistrar, textoReserva, textoSinAparecer, verEnBanco, verReserva, yaSalio, type Reserva, type ReservaVista, type VistoEnBanco, seRegistraSolo } from '@/app/lib/pago-en-banco-core';
import { conCandadoCarga, conCandadoOc, lecturasDeBancos, movimientosDePagos, numeroYaPagado, numeroYaSubido, transferenciasLibres } from '@/app/lib/pago-en-banco';
import type { MovimientoBanco } from '@/app/lib/banco-match-core';
import { dudaAbierta, pasaDelTotal, previas, separar, situacionRobot, textoFila, textoPrevias, type Aparte, type DudaRevisada, type EnBanco, type RobotSecurity } from '@/app/lib/compras-robot-security-core';
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';
import type { Riesgo } from '@/app/lib/proveedor-riesgo-core';
import { avanceDePagos, type AvancePagos } from '@/app/lib/avance-pagos-core';

export interface Actor { id: number; nombre: string | null; /** Solo trabaja con los pagos que mandó. */ propios?: boolean }
export const TEXTO_MINIMO = 3;
const DIAS_CERRADAS = 30;
const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

/** Los pagos de todos, rechazar y registrar a mano: solo administradores y quien tenga `compras_pagar`. Quien sube los suyos: `alcancePagos`. */
export async function puedePagar(userId: number, rol: string | null): Promise<boolean> {
  return (await alcancePagos(userId, rol)) === 'todos';
}
/** Quien sube solo los suyos no toca los de otra persona. Un pago ajeno se responde igual que uno que no existe. */
export async function exigirPropios(clienteId: number, ids: number[], actor: Actor): Promise<void> {
  if (!actor.propios || !ids.length) return;
  if ((await filasDe(clienteId, 's.id IN (?) AND s.creado_por = ?', [ids, actor.id])).length !== new Set(ids).size) throw new Error('Uno de los pagos ya no existe. Actualiza la lista.');
}

export interface Liberado { porNombre: string | null; at: string; banco: BancoPago; texto: string | null; adjuntos: AdjuntoPago[] }
export interface CuentaElegida { cuenta: string; porNombre: string | null; at: string }
export interface CuentaParaElegir { numero: string; banco: string | null; tipo: string | null; deFicha: boolean; /** Última transferencia a esa cuenta; null = nunca. */ pagada: { banco: string; fecha: string } | null }
export interface PagoPorHacer extends SolicitudPago {
  negocioId: number; codigo: string; licitacion: string | null; /** N° del proyecto de Obuma vinculado en Compras. */ proyecto: string | null;
  /** Cuánto se ha pagado de todas las órdenes de su licitación. */
  avance: AvancePagos;
  proveedorRut: string | null; asunto: string;
  /** Solo en las abiertas: cómo está hoy la OC y su proveedor. */
  oc: { total: number | null; pagado: number; /** Lo mandado a pago y sin pagar, con este pago incluido. */ pedido: number; facturas: string[]; avisos: string[]; /** Total de la orden completa y sus facturas vigentes. */ totalOc: number | null; vigentes: { id: string; folio: string; total: number | null; fecha: string | null }[] } | null;
  proveedor: RevisionProveedor | null;
  /** Su ficha en el catálogo; null = todavía no tiene. */
  proveedorId: number | null;
  /** SII y quiebras, al día. Solo en las abiertas. */
  riesgo: Riesgo | null;
  /** El color que manda y qué falta para subirlo (pauta-pago-core.ts). Solo en las abiertas con su orden vigente. */
  pauta: Pauta | null;
  /** Lo que alguien tiene que mirar antes de subirlo. Avisa, nunca frena. Solo en las abiertas con su orden vigente. */
  revision: RevisionPago | null;
  /** Pagos ya registrados a este proveedor, en todas las licitaciones de la empresa. */
  pagosHechos: { cantidad: number; monto: number };
  /** Transferencias a este proveedor vistas en Security y BancoEstado, estén o no registradas en LICITANK. null = ninguna. */
  enBancos: PagosEnBanco | null;
  /** La última transferencia, cuando solo se ve en el historial de cuentas (años anteriores). null = ninguna, o ya está en `enBancos`. */
  pagadoAntes: { banco: string; fecha: string } | null;
  /** Bancos que nunca le han transferido a la cuenta de este pago: ahí la primera transferencia tiene tope. */
  nuevaEn: BancoPago[];
  /** Las cuentas para elegir: la de su ficha y las otras a las que ya se le transfirió. Vacío = hay una sola. */
  cuentas: CuentaParaElegir[];
  /** La que se eligió para ESTE pago en vez de la de su ficha; la ficha no cambia. */
  cuentaElegida: CuentaElegida | null;
  /** La última transferencia fue a otra cuenta. Avisa, no frena. */
  avisoCuenta: string | null;
  /** Quien mandó el pago escribió la cuenta, porque el proveedor no tenía. */
  cuentaEscritaPor: string | null;
  /** No se puede subir: la OC cambió después de mandarla. */
  problema: string | null;
  /** Lo que ha hecho el robot de Security con este pago, y cómo está ahora. */
  robot: RobotSecurity | null; robotSituacion: ReturnType<typeof situacionRobot>;
  /** Lo último que se vio de este pago en Security (cargado a mano o por el robot). */
  enBanco: EnBanco | null;
  /** Quién miró la duda de `enBanco` y dijo que no es de este pago (`dudaAbierta`). */
  dudaRevisada: DudaRevisada | null;
  /** Transferencias anteriores de la misma orden que alguien confirmó dejar y seguir con este: no cuentan en `enBanco`. */
  aparte: Aparte | null;
  /** Quién lo está llenando con la extensión, o lo llenó y no se sabe si quedó cargado. */
  reserva: ReservaVista | null;
  /** Si se vio en los movimientos leídos del banco, y lo que ya salió sin registrar. null = devuelto. */
  visto: VistoEnBanco | null;
  /** Para subirlo a mano hay que haber leído su banco hace poco, con lo que espera aprobación. `ultima` = cuándo se leyó así. `vence` = hasta cuándo vale (ms; 0 = hay que leer). `aMano` = no se puede leer: vale que alguien declare que lo revisó. Solo sin pagar y con banco. */
  lectura: { vence: number; ultima: string | null; aMano: boolean; revisadoPor: string | null } | null;
  /** Está cargado y se puede liberar si se eliminó en el banco (`porLiberar`). null = no está cargado. */
  liberar: PorLiberar | null;
  /** Quién lo liberó la última vez, y qué decía cuando se subió. */
  liberado: Liberado | null;
  /** Subido hace 1 día o más y sin verse pagado. */
  sinAparecer: { dias: number; leido: boolean } | null;
  /** ¿La cuenta es de ese proveedor? null = sin cuenta, extranjero o ya cerrado. */
  validacion: ValidacionCuenta | null;
  /** La empresa tiene su cuenta de Security en el servidor. */
  hayRobot: boolean;
}

interface Fila { id: number; negocioId: number; codigo: string; licitacion: string | null; proyecto: string | null; rut: string | null; revision: string | null }
async function filasDe(clienteId: number, donde: string, valores: unknown[]): Promise<Fila[]> {
  const [rows] = await pool.query(
    `SELECT s.id, s.negocio_id AS negocioId, s.proveedor_rut AS rut, s.revision_json AS revision, n.licitacion_codigo AS codigo, n.licitacion_nombre AS licitacion, r.carpeta_proyecto_id AS proyecto
       FROM compras_solicitud_pago s JOIN negocios n ON n.id = s.negocio_id AND n.cliente_id = s.cliente_id LEFT JOIN compras_reparto_administrativo r ON r.negocio_id = n.id
      WHERE s.cliente_id = ? AND ${donde} ORDER BY s.id`, [clienteId, ...valores]) as any;
  return rows as Fila[];
}

/** Arma las solicitudes de un negocio con su OC y proveedor al día. */
interface Bancos { libres: MovimientoBanco[]; leidos: Map<string, string>; conPendientes: Map<string, string>; /** La última lectura de Security no resultó. */ fallo: boolean }
interface Revisado { banco: string; porNombre: string | null; at: string }
async function armarNegocio(clienteId: number, negocioId: number, filas: Fila[], bancos: Bancos): Promise<PagoPorHacer[]> {
  const [ctx, pagos, crudas] = await Promise.all([leerContexto(negocioId), listarPagosOc(negocioId), listarSolicitudes(clienteId, negocioId)]);
  const todas = conPagado(crudas, pagos);
  const folios = [...new Set(todas.map(s => s.ocFolio))], avance = avanceDePagos(ctx.ocs, pagos, todas, ctx.comoGasto);
  const [refs] = await pool.query('SELECT folio, referencia FROM obuma_compras WHERE licitacion_codigo = ? AND folio IN (?)', [filas[0].codigo, folios]) as any;
  const referencia = new Map((refs as any[]).map(r => [String(r.folio), r.referencia as string | null]));
  const enlazados = await movimientosDePagos(clienteId, pagos.filter(x => folios.includes(x.ocFolio)).map(x => x.id));
  const revisadas = new Map<string, Awaited<ReturnType<typeof revisarOc>>>();
  const out: PagoPorHacer[] = [];
  for (const f of filas) {
    const s = todas.find(x => x.id === f.id);
    if (!s) continue;
    const revision = f.revision ? JSON.parse(f.revision) : null, abierta = s.estado === 'POR_REVISAR' || s.estado === 'SUBIDO', oc = ctx.ocs.find(o => o.folio === s.ocFolio);
    // Solo respalda un pago la transferencia que le corresponde y suma lo mismo; si se anotó a mano, su gemela que nombra la OC.
    const deOc = pagos.filter(x => x.ocFolio === s.ocFolio), { nuevas, yaAnotadas } = sinRegistrar(s.ocFolio, bancos.libres, deOc.filter(x => !enlazados.has(x.id)));
    const movsDe = (pagoId: number) => { const l = enlazados.get(pagoId) ?? [yaAnotadas.get(pagoId)].filter(x => x != null); return Math.abs(l.reduce((n, m) => n + m.cargo, 0) - deOc.find(x => x.id === pagoId)!.monto) <= 100 ? l : []; };
    const visto = (ruts: (string | null | undefined)[], faltaOc: number | null): VistoEnBanco => {
      const respaldo: { mov: MovimientoBanco; usa: number }[] = [];
      repartirPagos(todas.filter(x => x.ocFolio === s.ocFolio), deOc, (sid, pid, usa) => { if (sid === s.id) for (const m of movsDe(pid)) { const u = Math.min(usa, m.cargo); usa -= u; if (u > 0) respaldo.push({ mov: m, usa: u }); } });
      return verEnBanco({ folio: s.ocFolio, ruts: ruts.filter((x): x is string => !!x), monto: s.monto, falta: s.monto - s.pagado, desde: s.createdAt.slice(0, 10), abierta, faltaOc, respaldo, nuevas, libres: bancos.libres,
        leido: s.banco ? bancos.leidos.get(s.banco) ?? null : [...bancos.leidos.values()].sort()[0] ?? null });
    };
    const ahora = ahoraChileSQL(), rev = (revision?.revisadoEnBanco ?? null) as Revisado | null, revisado = rev && rev.banco === s.banco && lecturaVigente(ahora, rev.at) ? rev : null;
    const ultima = (s.banco && bancos.conPendientes.get(s.banco)) || null;
    const lectura = abierta && s.banco ? { vence: Math.round(lecturaVigente(ahora, ultima, revisado?.at) * 60_000), ultima, aMano: s.banco !== 'security' || !hayRobotSecurity(clienteId) || bancos.fallo, revisadoPor: revisado?.porNombre ?? null } : null;
    if (lectura?.vence) lectura.vence += Date.now();
    const base = { ...s, lectura, liberar: null, liberado: (revision?.liberado ?? null) as Liberado | null, dudaRevisada: (revision?.dudaRevisada ?? null) as DudaRevisada | null, aparte: (revision?.aparte ?? null) as Aparte | null, reserva: s.estado === 'POR_REVISAR' ? verReserva(revision?.tomado as Reserva | undefined, s.banco, ahora, [ultima, revisado?.at].filter(x => x != null).sort().at(-1) ?? null) : null, sinAparecer: s.estado === 'SUBIDO' ? sinAparecer(s.subidoAt, ahora, s.banco ? bancos.leidos.get(s.banco) ?? null : null) : null, visto: s.estado === 'DEVUELTO' ? null : visto([f.rut], null), negocioId, codigo: f.codigo, licitacion: f.licitacion, proyecto: f.proyecto || null, avance, proveedorRut: f.rut, asunto: asuntoDePago(s.ocFolio, referencia.get(s.ocFolio)), proveedorId: null, riesgo: null, pauta: null, revision: null, pagosHechos: { cantidad: 0, monto: 0 }, enBancos: null, pagadoAntes: null, nuevaEn: [], cuentas: [], cuentaElegida: (revision?.cuentaElegida ?? null) as CuentaElegida | null, avisoCuenta: null, cuentaEscritaPor: (revision?.cuentaEscritaPor ?? null) as string | null,
      robot: (revision?.robot ?? null) as RobotSecurity | null, robotSituacion: situacionRobot(revision?.robot ?? null, ahoraChileSQL()), enBanco: (revision?.enBanco ?? null) as EnBanco | null, hayRobot: hayRobotSecurity(clienteId), validacion: null };
    if (!abierta) { out.push({ ...base, oc: null, proveedor: null, problema: null }); continue; }
    if (!oc) { out.push({ ...base, oc: null, proveedor: revision, problema: 'La orden ya no está en la licitación o quedó anulada.' }); continue; }
    if (!revisadas.has(oc.folio)) revisadas.set(oc.folio, await revisarOc(oc, saldoDe(oc, ctx, pagos, todas)));
    const r = revisadas.get(oc.folio)!, vigentes = oc.facturas.filter(x => !x.anulada);
    const [riesgo, pagosHechos] = await Promise.all([revisarRiesgoRut(r.proveedor.rut), pagosAlProveedor(clienteId, r.proveedor)]);
    const sobra = r.debido == null ? 0 : r.pagado + r.pedido - r.debido, vistoHoy = visto([f.rut, r.proveedor.rut, r.proveedor.banco?.rutTitular], r.debido == null ? null : r.debido - r.pagado);
    out.push({
      ...base, visto: vistoHoy, liberar: porLiberar({ ...base, extranjero: r.proveedor.extranjero, duda: dudaAbierta(base.enBanco, base.dudaRevisada), porRegistrar: vistoHoy.porRegistrar }, ahora, ultima), proveedorId: r.proveedorId, riesgo, pagosHechos, proveedor: r.proveedor, oc: { total: r.debido, pagado: r.pagado, pedido: r.pedido, facturas: vigentes.map(x => x.folio), avisos: r.avisosOc, totalOc: oc.totalOriginal ?? oc.total, vigentes: vigentes.map(x => ({ id: x.dteId, folio: x.folio, total: x.total, fecha: x.fecha })) },
      problema: r.proveedor.bloqueo ?? (ctx.comoGasto.includes(oc.folio) ? 'La orden está anotada como gasto extra.'
        : oc.facturas.length && !vigentes.length ? 'Su factura tiene nota de crédito: se paga cuando llegue una vigente.'
        : sobra > TOLERANCIA_PAGO_SOLICITUD ? `Lo pagado y lo pedido superan el total de la orden en ${plata(sobra)}.` : null),
    });
  }
  return out;
}

/** Las llamadas a cada proveedor (también las de pagos anteriores), y las autorizaciones y revisiones de cada pago. */
async function anotadoDe(clienteId: number, pagos: PagoPorHacer[]) {
  const confirmadas = new Map<string, Confirmada[]>(), autorizadas = new Map<number, Autorizada>(), revisadas = new Map<number, RevisionHecha>();
  if (!pagos.length) return { confirmadas, autorizadas, revisadas };
  const [rows] = await pool.query(
    `SELECT id, proveedor_rut AS rut, revision_json AS j FROM compras_solicitud_pago WHERE cliente_id = ? AND (id IN (?) OR JSON_EXTRACT(revision_json, '$.confirmada') IS NOT NULL)
        AND UPPER(REPLACE(REPLACE(COALESCE(proveedor_rut, ''), '.', ''), '-', '')) IN (?) ORDER BY id DESC`, [clienteId, pagos.map(p => p.id), pagos.map(p => plano(p.proveedor!.rut ?? ''))]) as any;
  for (const r of rows as { id: number; rut: string | null; j: string }[]) {
    const j = JSON.parse(r.j), rut = plano(r.rut ?? '');
    if (j.confirmada) confirmadas.set(rut, [...(confirmadas.get(rut) ?? []), j.confirmada]);
    if (j.autorizada) autorizadas.set(r.id, j.autorizada);
    if (j.verificado) revisadas.set(r.id, j.verificado);
  }
  return { confirmadas, autorizadas, revisadas };
}

/** Quien no es administrador ve el resultado, no de dónde sale cada dato (dueño, 29-dic-2026). Se quita aquí y no en la pantalla, para que no viaje a su navegador. */
export const sinFuentes = (pagos: PagoPorHacer[]): PagoPorHacer[] => pagos.map(p => ({
  ...p, riesgo: null, validacion: null, cuentaEscritaPor: null,
  proveedor: p.proveedor && { ...p.proveedor, compras: { cantidad: 0, monto: 0, ultima: null }, porConfirmar: [], avisos: [] },
}));

async function armar(clienteId: number, filas: Fila[]): Promise<PagoPorHacer[]> {
  const grupos = [...new Set(filas.map(f => f.negocioId))], out: PagoPorHacer[] = [];
  if (!filas.length) return out;
  const [libres, { leidos, conPendientes }, ult] = await Promise.all([transferenciasLibres(clienteId), lecturasDeBancos(clienteId), ultimaLectura(clienteId)]);
  const fallo = ult?.estado === 'ERROR' || (ult?.estado === 'EN_CURSO' && minutosEntre(ult.inicio, ahoraChileSQL()) > 5);
  for (let i = 0; i < grupos.length; i += 4)   // de a 4 licitaciones, para no acaparar conexiones
    out.push(...(await Promise.all(grupos.slice(i, i + 4).map(n => armarNegocio(clienteId, n, filas.filter(f => f.negocioId === n), { libres, leidos, conPendientes, fallo })))).flat());
  const abiertas = out.filter(p => p.riesgo && p.proveedor);
  const conCuenta = out.filter(p => (p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO') && p.proveedor?.rut && p.proveedor.banco && !p.proveedor.extranjero), ruts = conCuenta.map(p => p.proveedor!.rut!);
  const [bancos, evidencias, pagadas, obuma, anotado, facturas] = await Promise.all([pagosEnBancos(clienteId, abiertas.filter(p => !p.proveedor!.extranjero).map(p => p.proveedor!.rut ?? '')), evidenciasDe(clienteId, ruts), cuentasPagadas(clienteId, [...ruts, ...abiertas.filter(p => !p.proveedor!.extranjero).map(p => p.proveedor!.rut ?? '')]), cuentasEnObuma(ruts), anotadoDe(clienteId, abiertas), datosDeRevision(clienteId, abiertas.filter(p => !p.proveedor!.extranjero).map(p => p.proveedor!.rut ?? ''))]);
  for (const p of abiertas) if (!p.proveedor!.extranjero) {
    const rut = plano(p.proveedor!.rut ?? ''), u = [...(pagadas.get(rut) ?? [])].sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
    p.enBancos = bancos.get(rut) ?? null;
    p.pagadoAntes = !p.enBancos && u ? { banco: u.banco, fecha: u.fecha } : null;
  }
  for (const p of conCuenta) {
    const rut = p.proveedor!.rut!, suyas = pagadas.get(plano(rut)) ?? [], usadas = cuentasUsadas(rut, p.proveedorNombre, suyas);
    const ficha = p.proveedor!.banco!, esFicha = (n: string) => cuentaPlana(n) === cuentaPlana(ficha.numero), otras = usadas.filter(u => !esFicha(u.cuenta.numero)), deFicha = usadas.find(u => esFicha(u.cuenta.numero));
    if (otras.length) p.cuentas = [{ numero: ficha.numero, banco: ficha.banco, tipo: ficha.tipo, deFicha: true, pagada: deFicha ? { banco: deFicha.banco, fecha: deFicha.fecha } : null },
      ...otras.map(u => ({ numero: u.cuenta.numero, banco: u.cuenta.banco || null, tipo: u.cuenta.tipo || null, deFicha: false, pagada: { banco: u.banco, fecha: u.fecha } }))];
    if (p.cuentaElegida && !esFicha(p.cuentaElegida.cuenta)) {
      const u = otras.find(x => x.cuenta.numero === p.cuentaElegida!.cuenta);
      if (u) p.proveedor = { ...p.proveedor!, banco: { ...u.cuenta, correo: ficha.correo } };   // copia: otros pagos de la misma OC siguen con la suya
      else p.problema ??= 'No se encontró la cuenta elegida para este pago. Devuélvelo y mándalo de nuevo.';   // nunca volver a la de la ficha en silencio
    }
    const ultima = ultimaFueAOtra(p.proveedor!.banco!.numero, suyas);
    p.avisoCuenta = ultima && avisoDeUltima(ultima);
    p.nuevaEn = BANCOS_PAGO.map(b => b.id).filter(b => nuevaEnBanco(b, p.proveedor!.banco!.numero, suyas, p.enBancos) && !(b === 'security' && p.enBanco?.filas.some(f => f.estado === 'PAGADA')));
  }
  for (const p of conCuenta) {
    const rut = p.proveedor!.rut!, cuenta = p.proveedor!.banco!, e = evidencias.get(plano(rut));
    p.validacion = validarCuentaDePago({
      rut, nombre: p.proveedorNombre, cuenta, nombreSii: p.riesgo?.razonSocial ?? null, factura: e?.factura, cotizaciones: e?.cotizaciones, obuma: obuma.get(plano(rut)) ?? [],
      pagadas: pagadas.get(plano(rut)) ?? [], enBancos: p.enBancos,
    });
  }
  for (const p of abiertas) p.pauta = evaluarPauta({
    riesgo: p.riesgo!, validacion: p.validacion, enObuma: p.proveedor!.enObuma, compras: p.proveedor!.compras.cantidad + (p.pagosHechos?.cantidad ?? 0) + (p.enBancos?.cantidad ?? 0) + (p.pagadoAntes ? 1 : 0), extranjero: p.proveedor!.extranjero, cuenta: p.proveedor!.banco?.numero ?? null,
    confirmadas: anotado.confirmadas.get(plano(p.proveedor!.rut ?? '')) ?? [], autorizada: anotado.autorizadas.get(p.id) ?? null,
  });
  for (const p of abiertas) if (p.oc) {
    const rut = plano(p.proveedor!.rut ?? ''), d = p.proveedor!.extranjero ? undefined : facturas?.get(rut), f = evidencias.get(rut)?.factura, hecha = anotado.revisadas.get(p.id) ?? null;
    const avisos = avisosDeRevision({ folioOc: p.ocFolio, monto: p.monto, totalOc: p.oc.totalOc, extranjero: p.proveedor!.extranjero, deOc: p.oc.vigentes, recibidas: d?.recibidas ?? [], otrosPagos: d?.pagos ?? [], desde: p.createdAt.slice(0, 10), direccion: { antes: f?.direccionAntes, ahora: f?.direccion } });
    if (!facturas) avisos.push({ id: 'sin-leer', corto: 'facturas sin leer', texto: 'No se pudieron leer las facturas de este proveedor. Actualiza la página.' });
    p.revision = { avisos, pendientes: pendientesDe(avisos, hecha), hecha, giro: f?.giro ?? null, reclamarHasta: reclamarHasta(p.oc.vigentes.map(v => ({ fecha: v.fecha, recibidaSii: d?.recibidas.find(x => x.id === v.id)?.recibidaSii ?? null })), ahoraChileSQL().slice(0, 10)) };
  }
  return out.sort((a, b) => a.id - b.id);
}

/** Cuántos esperan revisión: el número del menú. */
export async function contarPorRevisar(clienteId: number, actor?: Actor): Promise<number> {
  return (await filasDe(clienteId, `s.estado = 'POR_REVISAR'${actor?.propios ? ' AND s.creado_por = ?' : ''}`, actor?.propios ? [actor.id] : [])).length;
}

/** Para «Ingresar cuenta»: la que trae una cotización ya leída del proveedor de ese pago. No guarda nada. */
export async function cuentaPropuestaDe(clienteId: number, id: number): Promise<CuentaPropuesta | null> {
  const [[s]] = await pool.query('SELECT proveedor_rut AS rut, proveedor_nombre AS nombre FROM compras_solicitud_pago WHERE id = ? AND cliente_id = ? LIMIT 1', [id, clienteId]) as any;
  return s?.rut ? (await cuentasEnCotizaciones(clienteId, [s])).get(rutPlanoProveedor(s.rut)) ?? null : null;
}

/** Todas las abiertas, y las pagadas o devueltas del último mes. Con `actor.propios`, solo las que mandó. */
export async function listarPorHacer(clienteId: number, actor?: Actor): Promise<PagoPorHacer[]> {
  return armar(clienteId, await filasDe(clienteId,
    `(s.estado IN ('POR_REVISAR','SUBIDO') OR (s.estado = 'PAGADO' AND s.pagado_at >= ? - INTERVAL ${DIAS_CERRADAS} DAY) OR (s.estado = 'DEVUELTO' AND s.resuelto_at >= ? - INTERVAL ${DIAS_CERRADAS} DAY))${actor?.propios ? ' AND s.creado_por = ?' : ''}`,
    [ahoraChileSQL(), ahoraChileSQL(), ...(actor?.propios ? [actor.id] : [])]));
}

/** Lo que ve una persona: si el pago lo está llenando otra, o lo llenó y no se sabe si quedó, para ella el banco está sin leer. */
export const paraActor = (pagos: PagoPorHacer[], actorId: number): PagoPorHacer[] => pagos.map(p => !p.reserva ? p
  : p.reserva.por === actorId ? { ...p, reserva: { ...p.reserva, mia: true } } : { ...p, lectura: p.lectura && { ...p.lectura, vence: 0 } });

/** Cuántos están en el banco esperando que el jefe los apruebe: mientras haya, la extensión vuelve a mirar. */
export async function esperandoEn(clienteId: number, banco: BancoPago): Promise<number> {
  const [[r]] = await pool.query("SELECT COUNT(*) AS n FROM compras_solicitud_pago WHERE cliente_id = ? AND banco = ? AND estado = 'SUBIDO'", [clienteId, banco]) as any;
  return Number(r.n);
}

const LEER_PRIMERO: Record<BancoPago, string> = {
  bancoestado: 'Primero aprieta «Buscar pagos» en este cuadro, para comprobar que no esté pagado ni esperando aprobación, y después «Actualizar lista».',
  security: 'Primero lee Security en LICITANK, Pagos por hacer, para comprobar que no esté pagado ni esperando aprobación, y después aprieta «Actualizar lista».',
};
/** Los pagos por revisar de ESE banco que la extensión puede ofrecer a esa persona. */
async function ofrecidos(clienteId: number, banco: BancoPago, actor: Actor): Promise<PagoPorHacer[]> {
  const pagos = paraActor(await armar(clienteId, await filasDe(clienteId, `s.estado = 'POR_REVISAR' AND s.banco = ?${actor.propios ? ' AND s.creado_por = ?' : ''}`, [banco, ...(actor.propios ? [actor.id] : [])])), actor.id);
  // Si el proveedor o su cuenta no pasan las pruebas no se ofrece. Lo que tomó el robot o espera en Security no se ofrece en la extensión: se cargaría dos veces. Si allá solo se ve lo ya pagado, el resto sí se ofrece en BancoEstado.
  return pagos.filter(p => !p.problema && p.pauta?.paso !== 'corregir' && p.robotSituacion === 'libre' && !p.robot?.partes.some(x => x.estado === 'ENVIADA') && (!p.enBanco?.filas.length || (banco === 'bancoestado' && p.enBanco.falta > 0 && (p.enBanco.banco === 'bancoestado' || p.enBanco.filas.every(f => f.estado === 'PAGADA')))) && !p.visto?.porRegistrar.length);
}
/** Lo que la extensión muestra dentro del banco: solo lo que hay que escribir en la transferencia. */
function paraLlenar(p: PagoPorHacer, banco: BancoPago) {
    // La cuenta aparece recién cuando no falta nada, el banco se leyó hace poco, no hay una duda sin mirar y no lo está llenando otra persona. `leer` = no se entrega; el primer aviso dice por qué.
    const falta = p.pauta?.paso, duda = dudaAbierta(p.enBanco, p.dudaRevisada), ajena = p.reserva && !p.reserva.mia ? p.reserva : null, leer = !falta && (!p.lectura?.vence || !!duda), b = falta || leer ? null : p.proveedor?.banco;
    const montos = tramosEnBanco(p.enBanco?.filas.length ? Math.min(p.enBanco.falta, p.monto - p.pagado) : p.monto - p.pagado, banco, p.nuevaEn.includes(banco));
    const frenos = [...(ajena ? [textoReserva(ajena)] : []), ...(leer && !p.lectura?.vence && ajena?.paraOtros !== 'cargando' ? [LEER_PRIMERO[banco]] : []), ...(duda ? [`${duda} Revísalo en LICITANK, Pagos por hacer.`] : [])];
    return {
      id: p.id, proveedor: p.proveedorNombre ?? 'Proveedor sin nombre', ocFolio: p.ocFolio, codigo: p.codigo, asunto: p.asunto,
      titular: b?.titular || p.proveedorNombre, rut: b?.rutTitular || p.proveedor?.rut || p.proveedorRut,
      banco: b ? [b.banco, b.tipo].filter(Boolean).join(' · ') || null : null, cuenta: b?.numero ?? null, correo: b?.correo ?? null,
      leer, montos, /** A qué hora llenó esta persona cada monto. */ llenadas: montos.map((m, i) => p.reserva?.mia ? p.reserva.partes.find(x => x.i === i && x.monto === m)?.at.slice(11, 16) ?? null : null),
      avisos: [...frenos, ...[avisoPrimera(p.monto - p.pagado, banco, p.nuevaEn.includes(banco)), avisoParecidas(p.visto?.parecidas ?? [])].filter(x => x != null), ...(falta ? [`En LICITANK, Pagos por hacer: ${FALTA_PASO[falta]}`] : []), ...(p.pauta?.falta && !falta ? [`${p.pauta.falta}. Si no contesta, puedes subirlo igual.`] : []), ...motivosPropios(p.pauta?.motivos ?? []), ...(p.avisoCuenta ? [p.avisoCuenta] : []), ...(p.revision?.pendientes ?? []).map(a => `Falta revisar: ${a.texto}`), ...(p.oc?.avisos ?? []).filter(t => t !== SIN_FACTURA)],
    };
}
export const porSubirEn = async (clienteId: number, banco: BancoPago, actor: Actor) => (await ofrecidos(clienteId, banco, actor)).map(p => paraLlenar(p, banco));

const anotarTomado = (clienteId: number, id: number, r: Reserva | null) => cambiar(clienteId, [id], ['POR_REVISAR'],
  r ? "revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.tomado', CAST(? AS JSON))" : "revision_json = JSON_REMOVE(revision_json, '$.tomado')", r ? [JSON.stringify(r)] : []);
/** Antes de llenar una transferencia con la extensión: queda a nombre de esa persona y nadie más la carga. Se vuelve a mirar todo: la lista que tiene en pantalla puede ser vieja. */
export async function tomarPago(clienteId: number, id: number, banco: BancoPago, i: number, monto: number, actor: Actor): Promise<string> {
  return conCandadoCarga(clienteId, async () => {
    const p = (await ofrecidos(clienteId, banco, actor)).find(x => x.id === id), q = p && paraLlenar(p, banco), at = ahoraChileSQL();
    if (!q) throw new Error('Este pago ya no está por subir a este banco. Actualiza la lista.');
    if (!q.cuenta) throw new Error(`No se llenó. ${q.avisos[0] ?? 'Falta la cuenta del proveedor.'}`);
    if (q.montos[i] !== monto) throw new Error('Lo que falta de este pago cambió. No se llenó: actualiza la lista.');
    await anotarTomado(clienteId, id, { por: actor.id, porNombre: actor.nombre, banco, at, partes: [...(p!.reserva?.mia ? p!.reserva.partes.filter(x => x.i !== i) : []), { i, monto, at }] });
    return at.slice(11, 16);
  });
}
/** No se alcanzó a llenar: esa parte vuelve a quedar libre. */
export async function soltarPago(clienteId: number, id: number, i: number, actor: Actor): Promise<void> {
  await conCandadoCarga(clienteId, async () => {
    const r = (await elegidas(clienteId, [id]))[0].reserva;
    if (!r || r.por !== actor.id) return;
    const partes = r.partes.filter(x => x.i !== i);
    await anotarTomado(clienteId, id, partes.length ? { por: r.por, porNombre: r.porNombre, banco: r.banco, at: r.at, partes } : null);
  });
}

export async function elegidas(clienteId: number, ids: number[]): Promise<PagoPorHacer[]> {
  if (!ids.length) throw new Error('Elige al menos un pago.');
  const pagos = await armar(clienteId, await filasDe(clienteId, 's.id IN (?)', [ids]));
  if (pagos.length !== new Set(ids).size) throw new Error('Uno de los pagos ya no existe. Actualiza la lista.');
  return pagos;
}

/** La plata ya salió para esa orden y falta registrarla: ni se sube ni se anota a mano otra vez. */
export function sinDuplicar(p: PagoPorHacer) {
  const aviso = yaSalio(p.visto?.porRegistrar ?? []);
  if (aviso) throw new Error(`OC ${p.ocFolio}: ${aviso}`);
  if (p.estado === 'POR_REVISAR' && p.banco === 'security' && p.enBanco?.banco === 'bancoestado' && p.enBanco.filas.length) throw new Error(`OC ${p.ocFolio}: ya está cargado en BancoEstado, esperando aprobación. No lo subas también a Security.`);
}

/** La orden ya tenía transferencias sin pagar en Security: una persona confirma que este se sube igual («otros») o usa lo que ya está («mismo»: todas, o solo la N° `usar`; el resto queda aparte). Avisa, no frena (dueño, 31-dic-2026). `vistas` = las que tenía en pantalla. */
export async function decidirPrevias(clienteId: number, id: number, son: unknown, vistas: string[], actor: Actor, usar = ''): Promise<void> {
  if (son !== 'otros' && son !== 'mismo') throw new Error('Elige si subes este pago igual o usas lo que ya está.');
  await conCandadoCarga(clienteId, async () => {
    const [p] = await elegidas(clienteId, [id]), l = previas(p), numeros = l.map(f => f.numero);
    sinRobot([p]);
    sinOtraPersona(p, actor);
    if (!l.length) throw new Error(`OC ${p.ocFolio}: ya no hay transferencias anteriores sin pagar. Actualiza la lista.`);
    if (numeros.length !== vistas.length || numeros.some(n => !vistas.includes(n))) throw new Error(`OC ${p.ocFolio}: el banco muestra otras transferencias ahora. Actualiza la lista y revísalas de nuevo.`);
    if (usar && !numeros.includes(usar)) throw new Error(`OC ${p.ocFolio}: la transferencia N° ${usar} ya no está sin pagar. Actualiza la lista.`);
    const fuera = son === 'otros' ? l : usar ? l.filter(f => f.numero !== usar) : [], queda = separar(p.enBanco!, fuera.map(f => f.numero));
    const usarLasQueEstan = async () => {
      if (son === 'mismo') await subirAlBanco(clienteId, [id], `Ya estaba cargado en Security. N° ${queda!.filas.map(f => f.numero).join(', ')}`.slice(0, 500), async () => [], false, actor, true);
    };
    if (son === 'mismo') {
      if (p.banco !== 'security') throw new Error(`OC ${p.ocFolio}: esas transferencias están en Security. Elige ese banco para este pago.`);
      if (queda!.falta || queda!.sobra) throw new Error(`OC ${p.ocFolio}: ${usar ? 'esa transferencia no es' : 'esas transferencias no suman'} lo mismo que este pago.`);
    }
    if (!fuera.length) return usarLasQueEstan();
    const aparte: Aparte = { filas: [...(p.aparte?.filas.filter(f => !numeros.includes(f.numero)) ?? []), ...fuera], porNombre: actor.nombre, at: ahoraChileSQL() };
    // El aviso del robot que se detuvo por esto ya no corre. Si alcanzó a cargar una parte, eso no se borra.
    const conAparte = `JSON_SET(${p.robot && !p.robot.partes.length ? "JSON_REMOVE(revision_json, '$.robot')" : "COALESCE(revision_json, '{}')"}, '$.aparte', CAST(? AS JSON))`;
    await cambiar(clienteId, [id], ['POR_REVISAR'], `revision_json = ${queda ? `JSON_SET(${conAparte}, '$.enBanco', CAST(? AS JSON))` : `JSON_REMOVE(${conAparte}, '$.enBanco')`}`, [JSON.stringify(aparte), ...(queda ? [JSON.stringify(queda)] : [])]);
    await usarLasQueEstan();
  });
}

/** Registra las transferencias que ya se vieron en el banco para esta orden. Se vuelven a buscar: no se confía en la pantalla. */
export async function registrarDelBanco(clienteId: number, id: number, actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]);
  sinRobot([p]);
  if (p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema}`);
  if (!p.visto?.registrable) throw new Error(`OC ${p.ocFolio}: ya no hay una transferencia clara que registrar. Actualiza la lista o revísalo en la licitación.`);
  await confirmarPropuesta(p.negocioId, p.ocFolio, p.visto.porRegistrar.map(t => t.id), actor.id, actor.nombre);
}

/** Después de leer Security o de recibir BancoEstado de la extensión: registra y cierra los pagos que calzan justo (`seRegistraSolo`). Desde una copia de prueba no registra: usa la base real. */
export async function registrarSolos(clienteId: number, actor: Actor, prueba = false): Promise<number> {
  if (process.env.NODE_ENV !== 'production' && !prueba) return 0;
  let hechos = 0;
  try {
    const pagos = await armar(clienteId, await filasDe(clienteId, "s.estado IN ('POR_REVISAR','SUBIDO') AND s.banco IN ('security','bancoestado')", []));
    const [abiertas] = await pool.query("SELECT negocio_id AS n, oc_folio AS f FROM compras_solicitud_pago WHERE cliente_id = ? AND estado IN ('POR_REVISAR','SUBIDO') GROUP BY negocio_id, oc_folio HAVING COUNT(*) = 1", [clienteId]) as any;
    const unicas = new Set((abiertas as { n: number; f: string }[]).map(x => `${x.n}:${x.f}`));   // con dos pagos abiertos de la misma orden no se sabe a cuál corresponde
    for (const p of pagos) {
      if (p.problema || p.enBanco?.sobra || p.aparte?.filas.some(f => f.estado !== 'NO_ESTA') || p.robotSituacion === 'en_curso' || !p.visto || !unicas.has(`${p.negocioId}:${p.ocFolio}`) || !seRegistraSolo(p.visto, p.monto - p.pagado)) continue;
      try { await confirmarPropuesta(p.negocioId, p.ocFolio, p.visto.porRegistrar.map(t => t.id), actor.id, `Automático, al leer ${p.visto.porRegistrar.every(t => t.banco === 'security') ? 'Security' : 'BancoEstado'}${actor.nombre ? ` (${actor.nombre})` : ''}`.slice(0, 120)); hechos++; }
      catch (e) { console.error('[pagos-por-hacer][registrar solo]', p.id, String(e).slice(0, 200)); }   // queda con su botón «Registrar pago»
    }
  } catch (e) { console.error('[pagos-por-hacer][registrar solo]', String(e).slice(0, 200)); }
  return hechos;
}

/** No se pudo leer el banco: alguien lo miró directamente y lo declara. Vale lo mismo que una lectura y queda su nombre. */
export async function declararRevisado(clienteId: number, id: number, actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]);
  if (!p.lectura || p.estado !== 'POR_REVISAR') throw new Error(`OC ${p.ocFolio}: ya no está por revisar o no tiene banco. Actualiza la lista.`);
  if (!p.lectura.aMano) throw new Error('Lee Security primero. Solo si esa lectura falla puedes declarar que lo revisaste.');
  sinDuplicar(p);
  sinOtraPersona(p, actor);
  const hecha: Revisado = { banco: p.banco!, porNombre: actor.nombre, at: ahoraChileSQL() };
  await cambiar(clienteId, [id], ['POR_REVISAR'], "revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.revisadoEnBanco', CAST(? AS JSON))", [JSON.stringify(hecha)]);
}

/** La duda que dejó la lectura del banco: alguien la miró allá y no es de este pago. `visto` = la que tenía en pantalla. */
export async function aclararDuda(clienteId: number, id: number, visto: string, actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]), duda = dudaAbierta(p.enBanco, p.dudaRevisada);
  if (!duda) throw new Error(`OC ${p.ocFolio}: ya no tiene nada que aclarar. Actualiza la lista.`);
  if (duda !== visto) throw new Error(`OC ${p.ocFolio}: el banco muestra otra cosa ahora. Actualiza la lista y revísalo de nuevo.`);
  const hecha: DudaRevisada = { texto: duda, porNombre: actor.nombre, at: ahoraChileSQL() };
  await cambiar(clienteId, [id], ['POR_REVISAR', 'SUBIDO'], "revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.dudaRevisada', CAST(? AS JSON))", [JSON.stringify(hecha)]);
}

/** Tarea programada: avisa UNA vez por cada pago subido hace 1 día o más que sigue sin verse pagado. Si se devuelve y se sube de nuevo, vuelve a contar. */
export async function avisarSinAparecer(): Promise<number> {
  if (process.env.NODE_ENV !== 'production') return 0;
  const SUBIDO = "DATE_FORMAT(subido_at, '%Y%m%d%H%i%s')", SIN_AVISAR = `estado = 'SUBIDO' AND subido_at <= ? - INTERVAL ${HORAS_SIN_VER} HOUR AND COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(revision_json, '$.avisoSinVer')) AS UNSIGNED), 0) <> CAST(${SUBIDO} AS UNSIGNED)`;
  const [rows] = await pool.query(`SELECT id, cliente_id AS clienteId, subido_por AS subidoPor FROM compras_solicitud_pago WHERE ${SIN_AVISAR} ORDER BY id LIMIT 50`, [ahoraChileSQL()]) as any;
  let avisados = 0;
  for (const f of rows as { id: number; clienteId: number; subidoPor: number | null }[]) {
    const [p] = await elegidas(f.clienteId, [f.id]);
    if (p.estado !== 'SUBIDO' || !p.sinAparecer) continue;
    const [r] = await pool.query(`UPDATE compras_solicitud_pago SET revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.avisoSinVer', ${SUBIDO}) WHERE id = ? AND cliente_id = ? AND ${SIN_AVISAR}`, [f.id, f.clienteId, ahoraChileSQL()]) as any;
    if (!r.affectedRows) continue;   // primero se anota: si algo falla después, no se repite cada 20 minutos
    const salio = p.visto?.porRegistrar.length, banco = bancoPago(p.banco)?.banco ?? 'el banco', leido = p.visto?.leido;
    await avisarPago(f.clienteId, { paso: 'sinver', pagan: true, personas: f.subidoPor ? [f.subidoPor] : [], negocioId: p.negocioId, folios: [p.ocFolio], url: `/compras/pagos?licitacion=${p.negocioId}&ver=proceso`,
      mensaje: `OC ${p.ocFolio} de ${p.proveedorNombre ?? 'proveedor'} por ${plata(p.monto - p.pagado)} (${p.codigo}), ${banco}: ${salio ? 'el pago ya salió del banco y falta registrarlo.' : `${textoSinAparecer(p.sinAparecer, !!p.enBanco?.filas.some(x => x.estado === 'PENDIENTE')).toLowerCase()}. ${leido ? `Banco leído hasta el ${leido.slice(0, 10).split('-').reverse().join('-')} a las ${leido.slice(11)}. ` : ''}Revisen si falta cargarlo o si el jefe todavía no lo realiza.`}` }, { id: 0, nombre: null });
    avisados++;
  }
  return avisados;
}

/** Mientras el robot carga un pago nadie más lo mueve. */
function sinRobot(pagos: PagoPorHacer[]) {
  for (const p of pagos) if (p.robotSituacion === 'en_curso') throw new Error(`OC ${p.ocFolio}: el robot lo está cargando en Security. Espera a que termine.`);
}

/** Ni otra persona, mientras alguien lo está llenando con la extensión. */
export function sinOtraPersona(p: PagoPorHacer, actor: Actor) {
  if (p.reserva?.paraOtros === 'cargando' && p.reserva.por !== actor.id) throw new Error(`OC ${p.ocFolio}: ${textoReserva(p.reserva)}`);
}

/** Cambia todas o ninguna: si otra persona ya movió una, no se toca nada. */
async function cambiar(clienteId: number, ids: number[], desde: string[], set: string, valores: unknown[]) {
  const con = await pool.getConnection();
  try {
    await con.beginTransaction();
    const [r] = await con.query(`UPDATE compras_solicitud_pago SET ${set} WHERE cliente_id = ? AND id IN (?) AND estado IN (?)`, [...valores, clienteId, ids, desde]) as any;
    if (r.affectedRows !== new Set(ids).size) throw new Error('Otra persona ya cambió uno de estos pagos. Actualiza la lista.');
    await con.commit();
  } catch (e) { await con.rollback().catch(() => {}); throw e; } finally { con.release(); }
}

/** La transferencia se eliminó en el banco: vuelve a «Por subir» y se puede pagar desde cualquiera. Solo si una lectura posterior a la carga muestra que ya no está (`porLiberar`); no vale la palabra de nadie. */
export async function liberar(clienteId: number, id: number, actor: Actor): Promise<void> {
  await conCandadoCarga(clienteId, async () => {
    const [p] = await elegidas(clienteId, [id]);
    sinRobot([p]);
    if (!p.liberar) throw new Error(`OC ${p.ocFolio}: no está cargado en el banco. Actualiza la lista.`);
    if (p.liberar.leer) throw new Error(`OC ${p.ocFolio}: primero lee ${bancoPago(p.banco)?.banco}, para comprobar que la transferencia ya no está.`);
    if (p.liberar.motivo) throw new Error(`OC ${p.ocFolio}: ${p.liberar.motivo}`);
    const hecho: Liberado = { porNombre: actor.nombre, at: ahoraChileSQL(), banco: p.banco!, texto: p.subidoTexto, adjuntos: p.subidoAdjuntos };
    await cambiar(clienteId, [id], [p.estado], `estado = 'POR_REVISAR', subido_por = NULL, subido_por_nombre = NULL, subido_at = NULL, subido_texto = NULL, subido_adjuntos_json = NULL,
      revision_json = JSON_SET(JSON_REMOVE(COALESCE(revision_json, '{}'), '$.robot', '$.tomado', '$.revisadoEnBanco'), '$.liberado', CAST(? AS JSON))`, [JSON.stringify(hecho)]);
  });
}

/** Quien revisa decide desde qué banco se paga. Ya subido no se cambia: hay que devolverlo. */
export async function elegirBanco(clienteId: number, ids: number[], banco: unknown, actor: Actor): Promise<void> {
  const b = bancoPago(banco);
  if (!b) throw new Error('Elige el banco: Security o BancoEstado.');
  const pagos = await elegidas(clienteId, ids);
  sinRobot(pagos);
  for (const p of pagos) if (p.banco !== b.id && p.robot?.partes.some(x => x.estado !== 'PENDIENTE')) throw new Error(`OC ${p.ocFolio}: el robot ya envió una parte por Security. Termínalo en ese banco o, si la eliminaron allá, aprieta «Se eliminó en el banco».`);
  for (const p of pagos) if (p.banco !== b.id && p.reserva) {   // si quedó cargado en el banco anterior, se pagaría en los dos
    sinOtraPersona(p, actor);
    if (p.reserva.por !== actor.id || p.reserva.partes.length) throw new Error(`OC ${p.ocFolio}: se llenó en ${bancoPago(p.banco)?.banco} a las ${p.reserva.at.slice(11, 16)} y no se sabe si quedó cargado. Lee ese banco antes de cambiarlo.`);
  }
  await cambiar(clienteId, ids, ['POR_REVISAR'], 'banco = ?', [b.id]);
}

/** A cuál de sus cuentas ya usadas se paga ESTE pago. La de la ficha = quitar la elección. No cambia la ficha. */
export async function elegirCuenta(clienteId: number, id: number, numero: string, actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]), c = p.cuentas.find(x => cuentaPlana(x.numero) === cuentaPlana(numero));
  if (!c) throw new Error('Solo se puede elegir una cuenta a la que ya le hemos transferido. Actualiza la lista.');
  sinRobot([p]);
  sinOtraPersona(p, actor);
  if (p.robot?.partes.some(x => x.estado !== 'PENDIENTE') || p.enBanco?.filas.length) throw new Error(`OC ${p.ocFolio}: ya hay una transferencia cargada en el banco. Para usar otra cuenta, rechaza el pago.`);
  const elegida: CuentaElegida = { cuenta: cuentaPlana(c.numero), porNombre: actor.nombre, at: ahoraChileSQL() };
  await cambiar(clienteId, [id], ['POR_REVISAR'], c.deFicha ? "revision_json = JSON_REMOVE(revision_json, '$.cuentaElegida')" : "revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.cuentaElegida', CAST(? AS JSON))", c.deFicha ? [] : [JSON.stringify(elegida)]);
}

/** Alguien corroboró la cuenta. Queda quién, qué cuenta y con quién habló; si es una cuenta nueva, su comentario de respaldo, que es obligatorio para subir el pago. `visto` = la cuenta en su pantalla: si cambió mientras tanto, se confirma la nueva. */
export async function confirmarLlamada(clienteId: number, id: number, con: string, visto: string, actor: Actor): Promise<void> {
  const quien = con.trim().slice(0, 300), [p] = await elegidas(clienteId, [id]);
  if (p.pauta?.paso === 'corroborar' ? quien.length < COMENTARIO_MINIMO : quien.length < TEXTO_MINIMO) throw new Error(p.pauta?.paso === 'corroborar' ? `Escribe cómo corroboraste la cuenta (al menos ${COMENTARIO_MINIMO} letras).` : 'Escribe con quién hablaste.');
  if (p.problema || !p.pauta?.porComprobar) throw new Error(`OC ${p.ocFolio}: ${p.problema ?? (p.pauta?.paso ? FALTA_PASO[p.pauta.paso] : 'este pago ya no tiene nada por comprobar. Actualiza la lista.')}`);
  const cuenta = cuentaPlana(p.proveedor!.banco!.numero);
  if (cuentaPlana(visto) !== cuenta) throw new Error('La cuenta del proveedor cambió. Actualiza la lista y confirma la nueva.');
  const hecha: Confirmada = { por: actor.id, porNombre: actor.nombre, at: ahoraChileSQL(), con: quien, cuenta, motivos: p.pauta.motivos };
  await cambiar(clienteId, [id], ['POR_REVISAR', 'SUBIDO'], "revision_json = JSON_SET(revision_json, '$.confirmada', CAST(? AS JSON))", [JSON.stringify(hecha)]);
}

/** Alguien miró los avisos de este pago. `vistos` = los que tenía en pantalla: si apareció otro, primero tiene que verlo. No cambia nada más. */
export async function marcarVerificado(clienteId: number, id: number, vistos: string[], actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]), r = p.revision;
  if (!r?.pendientes.length) throw new Error(`OC ${p.ocFolio}: ya no tiene nada por revisar. Actualiza la lista.`);
  if (r.pendientes.some(a => a.id === 'sin-leer')) throw new Error('No se pudieron leer las facturas del proveedor. Actualiza la página e intenta de nuevo.');
  if (r.pendientes.some(a => !vistos.includes(a.id))) throw new Error(`OC ${p.ocFolio}: apareció algo nuevo por revisar. Actualiza la lista.`);
  const hecha: RevisionHecha = { porNombre: actor.nombre, at: ahoraChileSQL(), avisos: r.avisos.map(a => a.id) };
  await cambiar(clienteId, [id], ['POR_REVISAR', 'SUBIDO'], "revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.verificado', CAST(? AS JSON))", [JSON.stringify(hecha)]);
}

/** Empresa de menos de 1 año: solo un administrador, y con el motivo. La ruta ya comprobó que lo es. */
export async function autorizar(clienteId: number, id: number, motivo: string, actor: Actor): Promise<void> {
  const m = motivo.trim().slice(0, 500), [p] = await elegidas(clienteId, [id]);
  if (m.length < 5) throw new Error('Escribe por qué lo autorizas.');
  if (p.problema || p.pauta?.paso !== 'autorizar') throw new Error(`OC ${p.ocFolio}: ${p.problema ?? 'no espera una autorización. Actualiza la lista.'}`);
  const hecha: Autorizada = { por: actor.id, porNombre: actor.nombre, at: ahoraChileSQL(), motivo: m };
  await cambiar(clienteId, [id], ['POR_REVISAR', 'SUBIDO'], "revision_json = JSON_SET(revision_json, '$.autorizada', CAST(? AS JSON))", [JSON.stringify(hecha)]);
}

/** La cuenta que faltaba, escrita por quien paga. */
export async function guardarCuenta(clienteId: number, id: number, datos: CuentaProveedor, actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]);
  if (!p.proveedor || p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema ?? 'este pago ya está cerrado.'}`);
  if (p.proveedor.banco) throw new Error(YA_TIENE_CUENTA);
  const v = validarCuenta(datos, p.proveedor.extranjero);
  if (v.error !== undefined) throw new Error(v.error);
  await completarCuenta({ id: p.proveedorId, rut: p.proveedor.rut, nombre: p.proveedor.nombre ?? p.proveedorNombre ?? '' }, v.cuenta, p.negocioId, p.ocFolio, actor);
}

/** Completa la cuenta que ya tiene: correo, y banco o tipo solo si estaban vacíos. `visto` = la cuenta en su pantalla. Si se eligió otra cuenta para este pago, solo el correo: el banco y el tipo son de la ficha. */
export async function completarDatosDePago(clienteId: number, id: number, datos: Pick<CuentaProveedor, 'banco' | 'tipo' | 'correo'>, visto: string, actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]), b = p.proveedor?.banco;
  if (p.problema || !b || !p.proveedorId || p.proveedor!.extranjero) throw new Error(`OC ${p.ocFolio}: ${p.problema ?? 'sus datos no se completan aquí. Actualiza la lista.'}`);
  if (cuentaPlana(visto) !== cuentaPlana(b.numero)) throw new Error('La cuenta del proveedor cambió. Actualiza la lista y revisa la nueva.');
  sinRobot([p]);
  const deFicha = esDeFicha(p), v = completarDatos(deFicha ? b : { ...b, banco: 'De otra cuenta', tipo: 'De otra cuenta' }, datos);
  if (v.error !== undefined) throw new Error(v.error);
  if (!v.guardar) return;
  const prov = { id: p.proveedorId, nombre: p.proveedorNombre ?? 'proveedor' };
  if (deFicha) await guardarDatosDePago(prov, v.guardar, p.negocioId, p.ocFolio, actor);
  else await guardarCorreoPagos(prov, v.guardar.correo, p.codigo, p.ocFolio, actor);
}
const esDeFicha = (p: PagoPorHacer) => { const f = p.cuentas.find(c => c.deFicha); return !f || cuentaPlana(f.numero) === cuentaPlana(p.proveedor!.banco!.numero); };

/** Lo que el jefe tiene que saber antes de autorizar: es el único que lo mira después de quien lo subió. Vacío = nada especial. */
export function paraElJefe(p: PagoPorHacer): string {
  const c = p.pauta?.cuentaNueva ? p.pauta.confirmada : null, l = [
    c && `Cuenta nueva; la corroboró ${c.porNombre ?? 'alguien'}: «${c.con.length > 120 ? `${c.con.slice(0, 119)}…` : c.con}»`,
    p.aparte?.filas.some(f => f.estado === 'PENDIENTE') && `En Security hay otras transferencias de esta misma orden sin pagar (${p.aparte.filas.filter(f => f.estado === 'PENDIENTE').map(textoFila).join('; ')}); ${p.aparte.porNombre ?? 'alguien'} confirmó subir este igual${pasaDelTotal(p.oc, p.aparte.filas) > TOLERANCIA_PAGO_SOLICITUD ? `. Si se pagan todas, se pasa en ${plata(pasaDelTotal(p.oc, p.aparte.filas))} el total de la orden` : ''}`,
    p.dudaRevisada && `${p.dudaRevisada.porNombre ?? 'Alguien'} aclaró una duda del banco`,
    p.revision?.pendientes.length ? `Sin revisar: ${p.revision.pendientes.map(a => a.corto).join(', ')}` : null].filter(Boolean);
  return l.length ? ` Ojo: ${l.join('. ')}.` : '';
}

/** Paso 2: el pago quedó subido en el banco. Pide un texto (N° de operación, nómina…) o un adjunto. */
export async function subirAlBanco(clienteId: number, ids: number[], texto: string, subir: () => Promise<AdjuntoPago[]>, hayArchivos: boolean, actor: Actor, /** Ya se dijo que las transferencias anteriores son este pago. */ conPrevias = false): Promise<void> {
  const t = texto.trim();
  if (t.length < TEXTO_MINIMO && !hayArchivos) throw new Error('Escribe el N° de operación o adjunta el respaldo del banco.');
  if (t.length > 500) throw new Error('El texto es muy largo (máximo 500 letras).');
  const pagos = await elegidas(clienteId, ids);
  sinRobot(pagos);
  for (const p of pagos) {
    if (p.estado !== 'POR_REVISAR') throw new Error(`OC ${p.ocFolio}: ya no está por revisar. Actualiza la lista.`);
    if (!conPrevias && previas(p).length) throw new Error(`OC ${p.ocFolio}: ${textoPrevias(previas(p))} Primero confirma en «Pagos por hacer» si subes este igual o usas lo que ya está.`);
    if (p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema}`);
    sinDuplicar(p);
    if (p.pauta?.paso) throw new Error(`OC ${p.ocFolio}: ${FALTA_PASO[p.pauta.paso]}`);
    if (!p.banco) throw new Error(`OC ${p.ocFolio}: elige desde qué banco se paga.`);
    if (p.banco !== pagos[0].banco) throw new Error('Marca por separado los pagos de cada banco.');
  }
  const repetido = await numeroYaSubido(clienteId, t, ids);
  if (repetido) throw new Error(repetido);
  const banco = BANCOS_PAGO.find(b => b.id === pagos[0].banco)!.banco;
  const adj = await subir();
  await cambiar(clienteId, ids, ['POR_REVISAR'], "estado = 'SUBIDO', subido_por = ?, subido_por_nombre = ?, subido_at = ?, subido_texto = ?, subido_adjuntos_json = ?",
    [actor.id, actor.nombre, ahoraChileSQL(), t || null, adj.length ? JSON.stringify(adj) : null]);
  const total = plata(pagos.reduce((s, p) => s + p.monto - p.pagado, 0));
  // Primero a quienes pagan y al jefe; después, a quien pidió cada pago y todavía no se enteró.
  const yaSaben = await avisarPago(clienteId, {
    paso: 'subido', pagan: true, negocioId: pagos[0].negocioId, folios: pagos.map(p => p.ocFolio), url: pagos.every(p => p.negocioId === pagos[0].negocioId) ? `/compras/pagos?licitacion=${pagos[0].negocioId}&ver=proceso` : '/compras/pagos',
    mensaje: `${pagos.length === 1 ? `Hay un pago por ${total} esperando en ${banco}: OC ${pagos[0].ocFolio} de ${pagos[0].proveedorNombre ?? 'proveedor'} (${pagos[0].codigo})`
      : `Hay ${pagos.length} pagos por ${total} esperando en ${banco}`}. Lo${pagos.length === 1 ? '' : 's'} subió ${actor.nombre ?? 'alguien'}.${pagos.length === 1 ? paraElJefe(pagos[0]) : pagos.some(paraElJefe) ? ` Ojo, revisa antes: ${pagos.filter(paraElJefe).map(p => `OC ${p.ocFolio}${p.pauta?.cuentaNueva ? ' (cuenta nueva)' : ''}`).join(', ')}.` : ''}`,
  }, actor);
  for (const p of pagos) if (!yaSaben.includes(p.creadoPor)) await avisarPago(clienteId, {
    paso: 'subido', personas: [p.creadoPor], negocioId: p.negocioId, folios: [p.ocFolio], url: `/compras/${p.negocioId}?fase=compra`,
    mensaje: `Subieron al banco el pago de la OC ${p.ocFolio} de ${p.proveedorNombre ?? 'proveedor'} por ${plata(p.monto - p.pagado)} (${p.codigo}). Falta que el administrador lo pague.`,
  }, actor);
}

/** Vuelve al asistente con el motivo. Sirve también para una ya subida, mientras no se haya pagado nada de ella. */
export async function devolver(clienteId: number, ids: number[], motivo: string, actor: Actor): Promise<void> {
  const m = motivo.trim();
  if (m.length < 5) throw new Error('Escribe el motivo, para que sepan qué corregir.');
  if (m.length > 500) throw new Error('El motivo es muy largo (máximo 500 letras).');
  const pagos = await elegidas(clienteId, ids);
  sinRobot(pagos);
  for (const p of pagos) sinOtraPersona(p, actor);
  for (const p of pagos) if (p.pagado > 0) throw new Error(`OC ${p.ocFolio}: ya se pagó ${plata(p.pagado)} de esta solicitud, no se puede rechazar.`);
  await cambiar(clienteId, ids, ['POR_REVISAR', 'SUBIDO'], "estado = 'DEVUELTO', motivo = ?, resuelto_por = ?, resuelto_por_nombre = ?, resuelto_at = ?", [m, actor.id, actor.nombre, ahoraChileSQL()]);
  for (const p of pagos) await avisarPago(clienteId, { paso: 'devuelto', personas: [p.creadoPor], negocioId: p.negocioId, folios: [p.ocFolio], mensaje: `${actor.nombre ?? 'Alguien'} rechazó el pago de la OC ${p.ocFolio} (${p.codigo}): ${m}`, url: `/compras/${p.negocioId}?fase=compra` }, actor);
}

/** Paso 3 a mano: el jefe ya lo realizó. Registra el pago de la OC con su respaldo (texto o archivo); la solicitud se cierra sola. */
export async function marcarPagado(
  clienteId: number, id: number, d: { monto: number | null; fecha: string; texto: string }, subir: () => Promise<AdjuntoPago[]>, hayArchivos: boolean, actor: Actor,
): Promise<void> {
  const t = d.texto.trim();
  if (t.length < TEXTO_MINIMO && !hayArchivos) throw new Error('Escribe el N° de operación o adjunta el comprobante.');
  if (t.length > 250) throw new Error('El texto es muy largo (máximo 250 letras).');
  const [antes] = await elegidas(clienteId, [id]);
  await conCandadoOc([{ negocioId: antes.negocioId, folio: antes.ocFolio }], async () => {   // dos clics o dos personas a la vez: uno espera y vuelve a mirar el saldo
    const [p] = await elegidas(clienteId, [id]);
    if (p.estado !== 'SUBIDO') throw new Error(p.estado === 'PAGADO' ? 'Este pago ya está registrado.' : 'Primero hay que subirlo al banco.');
    if (p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema}`);
    sinDuplicar(p);
    const falta = p.monto - p.pagado, monto = Math.round(d.monto ?? 0), hoy = ahoraChileSQL().slice(0, 10);
    if (!(monto > 0)) throw new Error('Escribe el monto que se pagó.');
    if (monto > falta) throw new Error(`El monto es mayor que lo que falta de este pago (${plata(falta)}).`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.fecha) || d.fecha > hoy || d.fecha < p.createdAt.slice(0, 10)) throw new Error('La fecha del pago tiene que estar entre el día en que se mandó y hoy.');
    const repetido = await numeroYaPagado(clienteId, t);
    if (repetido) throw new Error(repetido);
    if (!numerosDeOperacion(t).length && (await listarPagosOc(p.negocioId)).some(x => x.ocFolio === p.ocFolio && x.fecha === d.fecha && x.monto === monto))
      throw new Error(`Ya hay un pago de ${plata(monto)} con esa fecha en esta orden. Si es otra transferencia, escribe su N° de operación.`);
    const adj = await subir();
    await registrarPagoOc(p.negocioId, {
      ocFolio: p.ocFolio, proveedorNombre: p.proveedorNombre, monto, fecha: d.fecha,
      tipo: tipoDeParte({ pagado: p.oc?.pagado ?? 0, falta: p.oc?.total == null ? falta : Math.max(0, p.oc.total - p.oc.pagado) }, monto),
      adjuntos: adj.length ? adj : [{ url: 'texto:', nombre: t }], nota: t || null,
    }, actor.id, actor.nombre);
  });
}
