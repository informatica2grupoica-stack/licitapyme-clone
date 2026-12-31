// app/lib/banco-movimientos.ts
// LECTURA DEL BANCO Y PROPUESTAS DE PAGO PARA «Pagos por OC» (docs/memoria/bancos.md, 2026-12-11).
// · leerBanco(): corre el robot de Security (banco-security.ts), guarda los movimientos nuevos y deja registro de cada lectura.
//   Nadie escribe la clave: sale del servidor. Una sola lectura a la vez y no antes de MIN_ENTRE_LECTURAS_MS desde la última.
// · guardarBancoEstado(): BancoEstado no se lee desde el servidor; llega desde la extensión de Chrome de quien entró al banco.
// · propuestasDeNegocio(): cruza los movimientos sin asignar con las OC del negocio (banco-match-core.ts). Solo propone.
// · confirmarPropuesta(): una persona confirma → se registra cada pago en «Pagos por OC» con el movimiento como comprobante.
// Multiempresa: todo con cliente_id. Cuenta de Security de Grupo ICA (cliente 1) = SECURITY_RUT/SECURITY_CLAVE del .env;
// otras empresas necesitan su propia cuenta cifrada (pendiente, ver bancos.md): mientras tanto reciben un aviso claro.
import { createHash } from 'node:crypto';
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { resolverChromium } from '@/app/lib/mp-descarga-browser';
import { leerTransferencias, ErrorBanco, type LecturaTransferencias, type OpcionesSecurity, type TransferenciaSecurity } from '@/app/lib/banco-security';
import { proponerPagos, soloRut, descripcionTransferencia, descripcionCompra, comercioDe, PREFIJO_DEBITO, destinatario, parecido, foliosDelAsunto, type MovimientoBanco, type Propuesta } from '@/app/lib/banco-match-core';
import { estadoPagoOc } from '@/app/lib/compras-pagos-oc-core';
import { listarPagosOc, ocsConFacturas, registrarPagoOc, quitarPagoOc } from '@/app/lib/compras-pagos-oc';
import { partirMovimiento, juntarPartes, totalSiEsParte } from '@/app/lib/banco-partes';
import { errorDeReparto, tipoDeParte, sugerirReparto, type OcParaRepartir, type ParteReparto } from '@/app/lib/banco-reparto-core';
import { conCandadoOc } from '@/app/lib/pago-en-banco';
import type { CargadaSecurity, Espera } from '@/app/lib/compras-robot-security-core';
import { chocaConManual, CON_PENDIENTES } from '@/app/lib/pago-en-banco-core';
import { anotarCuentas } from '@/app/lib/validar-cuenta';
import type { TransferenciaRecibida, CompraRecibida, PendienteRecibida } from '@/app/lib/banco-estado-recibir-core';

const BANCO = 'security';
const BANCOS = [BANCO, 'bancoestado'];
const NOMBRE_BANCO: Record<string, string> = { security: 'Banco Security', bancoestado: 'BancoEstado' };
const CLIENTE_ICA = 1;
/** Entre una lectura real y la siguiente: protege la cuenta (menos ingresos, menos riesgo de bloqueo). */
export const MIN_ENTRE_LECTURAS_MS = 10 * 60_000;
/** Una lectura «en curso» más vieja que esto se da por muerta (se cayó el proceso). */
const LECTURA_MUERTA_MS = 5 * 60_000;
let leyendo = false;

export interface EstadoLectura { estado: 'OK' | 'ERROR' | 'EN_CURSO'; inicio: string; fin: string | null; error: string | null; leidos: number | null; nuevos: number | null; periodo: string | null }

function credenciales(clienteId: number): { rut: string; clave: string } | null {
  if (clienteId !== CLIENTE_ICA) return null;
  const rut = process.env.SECURITY_RUT?.trim(), clave = process.env.SECURITY_CLAVE;
  return rut && clave ? { rut, clave } : null;
}

// Las filas de «Saldos y movimientos» guardadas al principio no llevan RUT: se ignoran (la misma plata está como transferencia).
const ES_TRANSFERENCIA = `descripcion LIKE '%· RUT %'`;
const ES_PAGO = `(${ES_TRANSFERENCIA} OR descripcion LIKE '${PREFIJO_DEBITO}%')`; // transferencia o compra con débito

export async function ultimaLectura(clienteId: number, banco = BANCO): Promise<EstadoLectura | null> {
  const [rows] = await pool.query(
    `SELECT estado, DATE_FORMAT(inicio, '%Y-%m-%d %H:%i:%s') AS inicio, DATE_FORMAT(fin, '%Y-%m-%d %H:%i:%s') AS fin, error_texto, leidos, nuevos, periodo
       FROM banco_lectura WHERE cliente_id = ? AND banco = ? ORDER BY id DESC LIMIT 1`, [clienteId, banco]) as any;
  const r = (rows as any[])[0];
  return r ? { estado: r.estado, inicio: r.inicio, fin: r.fin, error: r.error_texto, leidos: r.leidos, nuevos: r.nuevos, periodo: r.periodo } : null;
}

const aMs = (sql: string) => new Date(sql.replace(' ', 'T') + 'Z').getTime(); // ahoraChileSQL es hora de pared: se compara contra otra igual
const ahoraMs = () => aMs(ahoraChileSQL());

/** Lee el banco si hace falta. Devuelve la lectura vigente (la de hace poco o la recién hecha); lanza Error con un texto claro si no se pudo. */
export async function leerBanco(clienteId: number, usuarioId: number | null, forzar = false): Promise<{ lectura: EstadoLectura; leyoAhora: boolean }> {
  const cred = credenciales(clienteId);
  if (!cred) throw new Error(clienteId === CLIENTE_ICA
    ? 'Falta la cuenta de Banco Security en el servidor (SECURITY_RUT y SECURITY_CLAVE en el .env). Avísale al administrador.'
    : 'Tu empresa todavía no tiene conectada una cuenta de Banco Security. Esta función aún no está disponible para tu empresa.');
  const ult = await ultimaLectura(clienteId);
  const edad = ult ? ahoraMs() - aMs(ult.inicio) : Infinity;
  if (ult?.estado === 'EN_CURSO' && edad < LECTURA_MUERTA_MS) throw new Error('Ya hay una lectura del banco en curso. Espera un minuto y vuelve a intentar.');
  if (ult?.estado === 'OK' && edad < (forzar ? MIN_ENTRE_LECTURAS_MS : 30 * 60_000)) return { lectura: ult, leyoAhora: false };
  if (ult?.estado === 'ERROR' && edad < MIN_ENTRE_LECTURAS_MS)
    throw new Error(`La última lectura del banco falló hace pocos minutos (${ult.error ?? 'sin detalle'}). Se vuelve a intentar pasados ${Math.ceil(MIN_ENTRE_LECTURAS_MS / 60_000)} minutos para no arriesgar el bloqueo de la cuenta.`);
  if (leyendo) throw new Error('Ya hay una lectura del banco en curso. Espera un minuto y vuelve a intentar.');

  leyendo = true;
  const inicio = ahoraChileSQL();
  const [ins] = await pool.query(`INSERT INTO banco_lectura (cliente_id, banco, estado, disparada_por, inicio) VALUES (?,?,?,?,?)`, [clienteId, BANCO, 'EN_CURSO', usuarioId, inicio]) as any;
  const id = Number(ins.insertId);
  let paso = '';   // último paso del robot, para saber dónde falló
  try {
    const { executablePath, args } = await resolverChromium();
    const lec = await leerTransferencias({
      rut: cred.rut, clave: cred.clave, executablePath,
      args: process.platform === 'linux' ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] : args,
      headless: true,
      log: t => { paso = t; },
    });
    const nuevos = await guardarSecurity(clienteId, lec.transferencias);
    await pool.query(`UPDATE banco_lectura SET estado='OK', periodo=?, leidos=?, nuevos=?, fin=? WHERE id=?`,
      [lec.periodo.slice(0, 80), lec.transferencias.length, nuevos, ahoraChileSQL(), id]);
  } catch (e) {
    const tipo = e instanceof ErrorBanco ? e.tipo : 'otro';
    const texto = e instanceof ErrorBanco ? e.message : 'No se pudo leer el banco.';
    if (!(e instanceof ErrorBanco)) console.error('[banco][leer]', paso, String((e as Error)?.message ?? e).slice(0, 300));
    await pool.query(`UPDATE banco_lectura SET estado='ERROR', error_tipo=?, error_texto=?, fin=? WHERE id=?`, [tipo, texto.slice(0, 300), ahoraChileSQL(), id]);
    throw new Error(texto);
  } finally {
    leyendo = false;
  }
  return { lectura: (await ultimaLectura(clienteId))!, leyoAhora: true };
}

export const hayRobotSecurity = (clienteId: number) => !!credenciales(clienteId);
export const clientesConSecurity = () => [CLIENTE_ICA].filter(hayRobotSecurity);
export const robotSecurityOcupado = () => leyendo;
/** La última vez el banco rechazó el ingreso (clave, bloqueo o «no soy un robot»): una tarea automática no debe insistir. */
export async function securityNoDejoEntrar(clienteId: number): Promise<boolean> {
  const [rows] = await pool.query('SELECT estado, error_tipo AS tipo FROM banco_lectura WHERE cliente_id = ? AND banco = ? ORDER BY id DESC LIMIT 1', [clienteId, BANCO]) as any;
  return rows[0]?.estado === 'ERROR' && ['no_entro', 'desafio'].includes(rows[0].tipo);
}
/** Guarda la cartola que leyó «Revisar Security», que además vio y anotó lo que espera aprobación. */
export async function guardarLecturaSecurity(clienteId: number, usuarioId: number, inicio: string, lec: LecturaTransferencias, cargadas: CargadaSecurity[]): Promise<void> {
  const nuevos = await guardarSecurity(clienteId, lec.transferencias);
  await pool.query("INSERT INTO banco_lectura (cliente_id, banco, estado, disparada_por, inicio, fin, periodo, leidos, nuevos, saldos_json) VALUES (?,?,'OK',?,?,?,?,?,?,?)", [clienteId, BANCO, usuarioId, inicio, ahoraChileSQL(), lec.periodo.slice(0, 80 - CON_PENDIENTES.length) + CON_PENDIENTES, lec.transferencias.length, nuevos, paraGuardar(cargadas.filter(c => c.estado === 'PENDIENTE'))]);
}
/** Lo que esperaba en el banco al leerlo, de todos los proveedores: se ve al mandar un pago. Va en `saldos_json`, que no se usaba (sin migración). Si no cabe, no se guarda: mejor nada que una lista cortada. */
export interface PendienteLeida { numero: string; /** Vacía = el banco no la da. */ fecha: string; monto: number; rut: string; referencia: string; espera?: Espera }
const paraGuardar = (l: PendienteLeida[]): string | null => { const t = JSON.stringify({ pendientes: l.map(({ numero, fecha, monto, rut, referencia, espera }) => ({ numero, fecha, monto, rut, referencia, espera })) }); return Buffer.byteLength(t) < 60_000 ? t : null; };
/** «Revisar Security» no resultó: queda como lectura fallida, y así se puede declarar que alguien lo miró. El ingreso rechazado ya lo anota `usarRobotSecurity`. */
export async function anotarRevisionFallida(clienteId: number, usuarioId: number, inicio: string, e: unknown): Promise<void> {
  const tipo = e instanceof ErrorBanco ? e.tipo : 'otro';
  if (tipo === 'no_entro' || tipo === 'desafio') return;
  await pool.query("INSERT INTO banco_lectura (cliente_id, banco, estado, disparada_por, error_tipo, error_texto, inicio, fin) VALUES (?,?,'ERROR',?,?,?,?,?)",
    [clienteId, BANCO, usuarioId, tipo, (e instanceof ErrorBanco ? e.message : 'No se pudo leer el banco.').slice(0, 300), inicio, ahoraChileSQL()]);
}

/** ¿Se puede entrar ahora a subir pagos? Mismas protecciones que la lectura: una sesión a la vez y sin insistir después de una falla. */
export async function revisarRobotSecurity(clienteId: number): Promise<void> {
  if (!credenciales(clienteId)) throw new Error('No hay una cuenta de Banco Security conectada en el servidor.');
  const ult = await ultimaLectura(clienteId), edad = ult ? ahoraMs() - aMs(ult.inicio) : Infinity;
  if (leyendo || (ult?.estado === 'EN_CURSO' && edad < LECTURA_MUERTA_MS)) throw new Error('El robot ya está dentro del banco. Espera un par de minutos y vuelve a intentar.');
  if (ult?.estado === 'ERROR' && edad < MIN_ENTRE_LECTURAS_MS) throw new Error(`El último ingreso al banco falló hace pocos minutos (${ult.error ?? 'sin detalle'}). Espera 10 minutos para no arriesgar el bloqueo de la cuenta.`);
}

/** Presta la sesión del robot para subir pagos (compras-robot-security.ts). Si el banco no deja entrar queda como lectura fallida, para que nadie insista. */
export async function usarRobotSecurity<T>(clienteId: number, usuarioId: number, trabajo: (o: OpcionesSecurity) => Promise<T>, argsPrueba: string[] = []): Promise<T> {
  await revisarRobotSecurity(clienteId);
  if (leyendo) throw new Error('El robot ya está dentro del banco. Espera un par de minutos y vuelve a intentar.');
  leyendo = true;
  try {
    const { executablePath, args } = await resolverChromium(), cred = credenciales(clienteId)!;
    return await trabajo({ ...cred, executablePath, headless: true, args: [...(process.platform === 'linux' ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] : args), ...argsPrueba] });
  } catch (e) {
    if (e instanceof ErrorBanco && (e.tipo === 'no_entro' || e.tipo === 'desafio')) await pool.query(
      `INSERT INTO banco_lectura (cliente_id, banco, estado, disparada_por, error_tipo, error_texto, inicio, fin) VALUES (?,?,'ERROR',?,?,?,?,?)`,
      [clienteId, BANCO, usuarioId, e.tipo, e.message.slice(0, 300), ahoraChileSQL(), ahoraChileSQL()]);
    throw e;
  } finally { leyendo = false; }
}

/** Guarda transferencias de Security (las repetidas se ignoran). Devuelve cuántas eran nuevas. */
export async function guardarSecurity(clienteId: number, filas: TransferenciaSecurity[]): Promise<number> {
  let nuevos = 0;
  for (const t of filas) {
    const [r] = await pool.query(
      `INSERT IGNORE INTO banco_movimiento (cliente_id, banco, huella, fecha, descripcion, documento, cargo, abono, saldo, leido_at) VALUES (?,?,?,?,?,?,?,0,NULL,?)`,
      [clienteId, BANCO, createHash('sha1').update(`tef|${t.numero}`).digest('hex'), t.fecha, descripcionTransferencia(t).slice(0, 300), t.numero.slice(0, 40), t.monto, ahoraChileSQL()]) as any;
    nuevos += Number(r.affectedRows) || 0;
  }
  await anotarCuentas(clienteId, BANCO, filas.map(t => ({ ...t, cuenta: t.cuenta ?? '', bancoDestino: t.banco, tipoCuenta: '' })));
  return nuevos;
}

/** Guarda lo que mandó la extensión (repetidas se ignoran) y deja registro de cuándo llegó. */
export async function guardarBancoEstado(clienteId: number, usuarioId: number, filas: TransferenciaRecibida[], compras: CompraRecibida[] = []): Promise<{ nuevas: number; lecturaId: number }> {
  const ahora = ahoraChileSQL();
  let nuevas = 0;
  for (const t of filas) {
    const [r] = await pool.query(
      `INSERT IGNORE INTO banco_movimiento (cliente_id, banco, huella, fecha, descripcion, documento, cargo, abono, saldo, leido_at) VALUES (?,'bancoestado',?,?,?,?,?,0,NULL,?)`,
      [clienteId, createHash('sha1').update(`tef|${t.numero}`).digest('hex'), t.fecha, descripcionTransferencia({ banco: t.banco || '—', nombre: t.nombre || '—', rut: t.rut || '0', asunto: t.concepto }).slice(0, 300), t.numero, t.monto, ahora]) as any;
    nuevas += Number(r.affectedRows) || 0;
  }
  for (const c of compras) {
    const [r] = await pool.query(
      `INSERT IGNORE INTO banco_movimiento (cliente_id, banco, huella, fecha, descripcion, documento, cargo, abono, saldo, leido_at) VALUES (?,'bancoestado',?,?,?,?,?,0,NULL,?)`,
      [clienteId, createHash('sha1').update(`deb|${c.numero}|${c.fecha}|${c.monto}`).digest('hex'), c.fecha, descripcionCompra(c.comercio).slice(0, 300), c.numero, c.monto, ahora]) as any;
    nuevas += Number(r.affectedRows) || 0;
  }
  await anotarCuentas(clienteId, 'bancoestado', filas.map(t => ({ ...t, bancoDestino: t.banco })));
  const fechas = [...filas, ...compras].map(t => t.fecha).sort();
  const [ins] = await pool.query(`INSERT INTO banco_lectura (cliente_id, banco, estado, disparada_por, periodo, leidos, nuevos, inicio, fin) VALUES (?,'bancoestado','OK',?,?,?,?,?,?)`,
    [clienteId, usuarioId, `${filas.length ? '' : 'Solo compras: '}${fechas[0]} a ${fechas[fechas.length - 1]}`, filas.length + compras.length, nuevas, ahora, ahora]) as any;
  return { nuevas, lecturaId: Number(ins.insertId) };
}
/** Lo que espera aprobación también llegó y ya quedó anotado en cada pago: recién ahí la lectura sirve para cargar. */
export const lecturaConPendientes = (clienteId: number, lecturaId: number, pendientes: PendienteRecibida[]) =>
  pool.query('UPDATE banco_lectura SET periodo = CONCAT(LEFT(COALESCE(periodo, \'\'), ?), ?), saldos_json = ? WHERE id = ? AND cliente_id = ?', [80 - CON_PENDIENTES.length, CON_PENDIENTES,
    paraGuardar(pendientes.map(t => ({ numero: t.numero, fecha: '', monto: t.monto, rut: t.rut, referencia: t.concepto, espera: 'aprobacion' as const }))), lecturaId, clienteId]);

async function clienteDeNegocio(negocioId: number): Promise<number> {
  const [rows] = await pool.query(`SELECT COALESCE(cliente_id, 1) AS c FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  return Number((rows as any[])[0]?.c) || 1;
}

async function movimientosLibres(clienteId: number): Promise<MovimientoBanco[]> {
  const [rows] = await pool.query(
    `SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, descripcion, cargo, documento, banco FROM banco_movimiento
      WHERE cliente_id = ? AND banco IN (?) AND cargo > 0 AND pago_id IS NULL AND negocio_id IS NULL AND ${ES_PAGO} ORDER BY fecha, id`, [clienteId, BANCOS]) as any;
  return (rows as any[]).map(r => ({ id: Number(r.id), fecha: r.fecha, descripcion: r.descripcion, cargo: Number(r.cargo), documento: r.documento, banco: r.banco }));
}

export interface PropuestaVista extends Propuesta { movimientosTexto: Array<{ id: number; fecha: string; descripcion: string; cargo: number }> }

/** Propuestas para las OC del negocio con lo que hay guardado del banco (no entra al banco). */
export async function propuestasDeNegocio(negocioId: number): Promise<{ propuestas: PropuestaVista[]; sinCuadrar: number }> {
  const clienteId = await clienteDeNegocio(negocioId);
  const [movs, ocs, pagos] = await Promise.all([movimientosLibres(clienteId), ocsConFacturas(negocioId), listarPagosOc(negocioId)]);
  // Pagos que ya salieron de una transferencia guardada; los demás (a mano) descuentan la transferencia que les corresponde.
  const [enlazados] = await pool.query(`SELECT pago_id FROM banco_movimiento WHERE negocio_id = ? AND pago_id IS NOT NULL AND ${ES_PAGO}`, [negocioId]) as any;
  const deTransferencia = new Set((enlazados as any[]).map(r => Number(r.pago_id)));
  const porPagar = ocs.map(oc => {
    const pg = pagos.filter(p => p.ocFolio === oc.folio);
    const est = estadoPagoOc(pg, oc);
    return { folio: oc.folio, proveedorNombre: oc.proveedorNombre ?? null, proveedorRut: oc.proveedorRut, montosRegistrados: pg.filter(p => !deTransferencia.has(p.id)).map(p => p.monto), debido: est.debido, total: oc.total ?? null, pagado: est.pagado, desde: oc.fecha ?? null, pagada: est.estado === 'PAGADA' };
  });
  const propuestas = proponerPagos(movs, porPagar);
  return { propuestas: propuestas.map(p => ({ ...p, movimientosTexto: p.movimientos })), sinCuadrar: porPagar.filter(o => !o.pagada).length - propuestas.length };
}

/** Confirma una propuesta: la recalcula (no se confía en el navegador) y registra un pago por movimiento. */
const notaDePago = (m: MovimientoBanco) => (comercioDe(m.descripcion) != null
  ? `Compra con débito en ${comercioDe(m.descripcion)} · N° de operación ${m.documento || '—'}`
  : `Asunto: ${/· Asunto: (.*)$/.exec(m.descripcion)?.[1] || '—'} · N° de transacción ${m.documento || '—'}`).slice(0, 250);

/**
 * Pagos confirmados con la lectura antigua («Saldos y movimientos»: sin asunto ni RUT) pasan a apuntar a su transferencia:
 * mismo monto y proveedor, hecha hasta 5 días antes de la fecha contable. Si hay dos candidatas con asuntos distintos, no se toca.
 */
export async function completarPagosAntiguos(negocioId: number): Promise<void> {
  const clienteId = await clienteDeNegocio(negocioId);
  const [rows] = await pool.query(
    `SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, descripcion, cargo, pago_id, oc_folio, asignado_por FROM banco_movimiento
      WHERE negocio_id = ? AND cliente_id = ? AND pago_id IS NOT NULL AND NOT ${ES_PAGO}`, [negocioId, clienteId]) as any;
  if (!(rows as any[]).length) return;
  let libres = (await movimientosLibres(clienteId)).filter(m => m.banco === BANCO);   // las lecturas antiguas eran de Security
  for (const v of rows as any[]) {
    const desde = new Date(Date.parse(v.fecha) - 5 * 86_400_000).toISOString().slice(0, 10);
    const candidatas = libres.filter(m => m.cargo === Number(v.cargo) && m.fecha >= desde && m.fecha <= v.fecha
      && parecido(destinatario(String(v.descripcion)), destinatario(m.descripcion)) >= 0.5
      && (!foliosDelAsunto(m.descripcion).length || foliosDelAsunto(m.descripcion).includes(String(v.oc_folio).toUpperCase())));
    if (!candidatas.length || new Set(candidatas.map(m => m.descripcion)).size > 1) continue;
    const m = candidatas[0];
    const [res] = await pool.query(
      `UPDATE banco_movimiento SET negocio_id = ?, oc_folio = ?, pago_id = ?, asignado_por = ?, asignado_at = ? WHERE id = ? AND cliente_id = ? AND pago_id IS NULL AND negocio_id IS NULL`,
      [negocioId, v.oc_folio, v.pago_id, v.asignado_por, ahoraChileSQL(), m.id, clienteId]) as any;
    if (!Number(res.affectedRows)) continue;
    await pool.query(
      `UPDATE compras_oc_pago SET fecha = ?, archivo_url = ?, archivo_nombre = ?, nota = IF(nota LIKE 'Pago leído del banco%', ?, nota) WHERE id = ? AND negocio_id = ? AND archivo_url = ?`,
      [m.fecha, `banco:${m.id}`, `Banco Security · ${m.fecha}`, notaDePago(m), v.pago_id, negocioId, `banco:${v.id}`]);
    await pool.query(`UPDATE banco_movimiento SET negocio_id = NULL, oc_folio = NULL, pago_id = NULL, asignado_por = NULL, asignado_at = NULL WHERE id = ? AND cliente_id = ?`, [v.id, clienteId]);
    libres = libres.filter(x => x.id !== m.id);
  }
}

/** La transferencia de un pago ya confirmado: solo si es de este negocio. */
export async function movimientoDeNegocio(negocioId: number, id: number) {
  const clienteId = await clienteDeNegocio(negocioId);
  const [rows] = await pool.query(`SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, descripcion, cargo, documento, banco FROM banco_movimiento WHERE id = ? AND negocio_id = ? AND cliente_id = ?`,
    [id, negocioId, clienteId]) as any;
  const r = (rows as any[])[0];
  return r ? { fecha: String(r.fecha), descripcion: String(r.descripcion), cargo: Number(r.cargo), documento: r.documento as string | null, banco: String(r.banco),
    /** Si la transferencia está repartida entre varias órdenes: su monto completo. */
    totalTransferencia: await totalSiEsParte(clienteId, String(r.banco), r.documento) } : null;
}

export async function confirmarPropuesta(negocioId: number, ocFolio: string, movimientoIds: number[], actorId: number, actorNombre: string | null): Promise<number> {
  return conCandadoOc([{ negocioId, folio: ocFolio }], () => confirmarConCandado(negocioId, ocFolio, movimientoIds, actorId, actorNombre));
}
async function confirmarConCandado(negocioId: number, ocFolio: string, movimientoIds: number[], actorId: number, actorNombre: string | null): Promise<number> {
  const { propuestas } = await propuestasDeNegocio(negocioId);
  const p = propuestas.find(x => x.ocFolio === ocFolio);
  const mismos = p && p.movimientos.length === movimientoIds.length && p.movimientos.every(m => movimientoIds.includes(m.id));
  if (!p || !mismos) throw new Error('Esa propuesta ya no es válida (cambió el banco o alguien registró un pago). Vuelve a buscar los pagos.');
  const clienteId = await clienteDeNegocio(negocioId);
  const [oc, pagos] = await Promise.all([ocsConFacturas(negocioId).then(l => l.find(o => o.folio === ocFolio)), listarPagosOc(negocioId).then(l => l.filter(x => x.ocFolio === ocFolio))]);
  const [conBanco] = pagos.length ? await pool.query('SELECT pago_id FROM banco_movimiento WHERE cliente_id = ? AND pago_id IN (?)', [clienteId, pagos.map(x => x.id)]) as any : [[]];
  const est = estadoPagoOc(pagos, oc), choca = chocaConManual(pagos.filter(x => !(conBanco as any[]).some(m => Number(m.pago_id) === x.id)), p.monto, est.pagado, Math.max(oc?.total ?? 0, est.debido ?? 0), p.movimientos.length > 1);
  if (choca) throw new Error(choca);
  let creados = 0;
  for (let i = 0; i < p.movimientos.length; i++) {
    const m = p.movimientos[i];
    // Reserva el movimiento primero: si dos personas confirman a la vez, solo una lo logra.
    const [res] = await pool.query(
      `UPDATE banco_movimiento SET negocio_id = ?, oc_folio = ?, asignado_por = ?, asignado_at = ? WHERE id = ? AND cliente_id = ? AND pago_id IS NULL AND negocio_id IS NULL`,
      [negocioId, ocFolio, actorId, ahoraChileSQL(), m.id, clienteId]) as any;
    if (!Number(res.affectedRows)) throw new Error('Otro usuario ya asignó uno de esos pagos. Vuelve a buscar los pagos.');
    try {
      const pagoId = await registrarPagoOc(negocioId, {
        ocFolio, proveedorNombre: p.proveedorNombre, tipo: p.tipos[i], monto: m.cargo, fecha: m.fecha,
        adjuntos: [{ url: `banco:${m.id}`, nombre: `${NOMBRE_BANCO[m.banco ?? BANCO]} · ${m.fecha}` }],
        nota: notaDePago(m),
      }, actorId, actorNombre);
      await pool.query(`UPDATE banco_movimiento SET pago_id = ? WHERE id = ?`, [pagoId, m.id]);
      creados++;
    } catch (e) {
      await pool.query(`UPDATE banco_movimiento SET negocio_id = NULL, oc_folio = NULL, asignado_por = NULL, asignado_at = NULL WHERE id = ? AND pago_id IS NULL`, [m.id]);
      throw e;
    }
  }
  return creados;
}

export interface TransferenciaRepartible extends MovimientoBanco { ocs: OcParaRepartir[]; sugerido: ParteReparto[] | null }

/**
 * Transferencias libres a los proveedores de esta licitación, con las órdenes pendientes del MISMO RUT en cualquier licitación de Compras
 * (una transferencia puede pagar órdenes de dos licitaciones). `puede` = ¿la persona opera esa compra? Las demás no se ofrecen.
 */
export async function transferenciasParaRepartir(negocioId: number, puede: (negocioId: number) => Promise<boolean>): Promise<TransferenciaRepartible[]> {
  const clienteId = await clienteDeNegocio(negocioId);
  const pendientes = async (id: number, licitacion: string) => {
    const [ocs, pagos] = await Promise.all([ocsConFacturas(id), listarPagosOc(id)]);
    return ocs.flatMap(oc => {
      const est = estadoPagoOc(pagos.filter(p => p.ocFolio === oc.folio), oc);
      const vigente = !oc.facturas.length || oc.facturas.some(f => !f.anulada);
      return vigente && est.estado !== 'PAGADA' && est.debido != null && est.falta > 0
        ? [{ rut: soloRut(oc.proveedorRut), negocioId: id, licitacion, folio: oc.folio, proveedorNombre: oc.proveedorNombre ?? null, total: oc.total, pagado: est.pagado, falta: Math.round(est.falta) }] : [];
    });
  };
  const [[aqui]] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ?`, [negocioId]) as any;
  const propias = await pendientes(negocioId, String(aqui?.licitacion_codigo ?? ''));
  const ruts = [...new Set(propias.map(o => o.rut).filter(r => /\d{6}/.test(r)))];
  const rutDe = (m: MovimientoBanco) => /· RUT (\w+)/.exec(m.descripcion)?.[1] ?? '';
  const movs = (await movimientosLibres(clienteId)).filter(m => m.documento && ruts.includes(rutDe(m)));
  if (!movs.length) return [];
  const [otros] = await pool.query(
    `SELECT DISTINCT n.id, n.licitacion_codigo FROM obuma_compras o JOIN negocios n ON n.licitacion_codigo = o.licitacion_codigo JOIN compras_asignacion ca ON ca.negocio_id = n.id
      WHERE COALESCE(n.cliente_id, 1) = ? AND n.id <> ? AND TRIM(LEADING '0' FROM REPLACE(REPLACE(UPPER(o.proveedor_rut), '.', ''), '-', '')) IN (?)`, [clienteId, negocioId, [...new Set(movs.map(rutDe))]]) as any;
  const todas = [...propias];
  for (const n of otros as any[]) if (await puede(Number(n.id))) todas.push(...await pendientes(Number(n.id), String(n.licitacion_codigo)));
  return movs.reverse().flatMap(m => {
    const ocs: OcParaRepartir[] = todas.filter(o => o.rut === rutDe(m)).map(({ rut: _r, ...o }) => o);
    return ocs.length >= 2 ? [{ ...m, ocs, sugerido: sugerirReparto(m.cargo, ocs) }] : [];
  });
}

/** Reparte una transferencia entre varias órdenes: la divide y registra un pago por parte. Si algo falla, todo vuelve a como estaba. */
export async function repartirTransferencia(negocioId: number, movimientoId: number, partes: ParteReparto[], puede: (negocioId: number) => Promise<boolean>, actorId: number, actorNombre: string | null): Promise<number> {
  return conCandadoOc(partes.map(p => ({ negocioId: p.negocioId, folio: p.ocFolio })), () => repartirConCandado(negocioId, movimientoId, partes, puede, actorId, actorNombre));
}
async function repartirConCandado(negocioId: number, movimientoId: number, partes: ParteReparto[], puede: (negocioId: number) => Promise<boolean>, actorId: number, actorNombre: string | null): Promise<number> {
  const clienteId = await clienteDeNegocio(negocioId);
  const m = (await transferenciasParaRepartir(negocioId, puede)).find(x => x.id === movimientoId);   // se recalcula: no se confía en el navegador
  if (!m) throw new Error('Esa transferencia ya no está disponible para repartir. Vuelve a abrir la lista.');
  const error = !partes.some(p => p.negocioId === negocioId) ? 'Una de las órdenes tiene que ser de esta licitación.' : errorDeReparto(m.cargo, partes, m.ocs);
  if (error) throw new Error(error);
  const ids = await partirMovimiento(clienteId, m.id, partes.map(p => p.monto));
  const hechos: Array<{ negocioId: number; pagoId: number }> = [];
  try {
    for (let i = 0; i < partes.length; i++) {
      const p = partes[i], oc = m.ocs.find(o => o.negocioId === p.negocioId && o.folio === p.ocFolio)!;
      const [res] = await pool.query(
        `UPDATE banco_movimiento SET negocio_id = ?, oc_folio = ?, asignado_por = ?, asignado_at = ? WHERE id = ? AND cliente_id = ? AND pago_id IS NULL AND negocio_id IS NULL`,
        [p.negocioId, p.ocFolio, actorId, ahoraChileSQL(), ids[i], clienteId]) as any;
      if (!Number(res.affectedRows)) throw new Error('Otro usuario ya asignó esa transferencia. Vuelve a abrir la lista.');
      const pagoId = await registrarPagoOc(p.negocioId, {
        ocFolio: p.ocFolio, proveedorNombre: oc.proveedorNombre, tipo: tipoDeParte(oc, p.monto), monto: p.monto, fecha: m.fecha,
        adjuntos: [{ url: `banco:${ids[i]}`, nombre: `${NOMBRE_BANCO[m.banco ?? BANCO]} · ${m.fecha}` }],
        nota: `Parte de una transferencia de $${m.cargo.toLocaleString('es-CL')} · ${notaDePago(m)}`.slice(0, 250),
      }, actorId, actorNombre);
      hechos.push({ negocioId: p.negocioId, pagoId });
      await pool.query(`UPDATE banco_movimiento SET pago_id = ? WHERE id = ?`, [pagoId, ids[i]]);
    }
  } catch (e) {
    for (const h of hechos) await quitarPagoOc(h.negocioId, h.pagoId, actorId, actorNombre).catch(() => {});
    await pool.query(`UPDATE banco_movimiento SET negocio_id = NULL, oc_folio = NULL, asignado_por = NULL, asignado_at = NULL WHERE id IN (?) AND pago_id IS NULL`, [ids]).catch(() => {});
    await juntarPartes(clienteId, m.id).catch(() => {});
    throw e;
  }
  return hechos.length;
}
