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
import { leerTransferencias, ErrorBanco, type TransferenciaSecurity } from '@/app/lib/banco-security';
import { proponerPagos, descripcionTransferencia, descripcionCompra, comercioDe, PREFIJO_DEBITO, destinatario, parecido, foliosDelAsunto, type MovimientoBanco, type Propuesta } from '@/app/lib/banco-match-core';
import { estadoPagoOc } from '@/app/lib/compras-pagos-oc-core';
import { listarPagosOc, ocsConFacturas, registrarPagoOc } from '@/app/lib/compras-pagos-oc';
import type { TransferenciaRecibida, CompraRecibida } from '@/app/lib/banco-estado-recibir-core';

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

/** Guarda transferencias de Security (las repetidas se ignoran). Devuelve cuántas eran nuevas. */
export async function guardarSecurity(clienteId: number, filas: TransferenciaSecurity[]): Promise<number> {
  let nuevos = 0;
  for (const t of filas) {
    const [r] = await pool.query(
      `INSERT IGNORE INTO banco_movimiento (cliente_id, banco, huella, fecha, descripcion, documento, cargo, abono, saldo, leido_at) VALUES (?,?,?,?,?,?,?,0,NULL,?)`,
      [clienteId, BANCO, createHash('sha1').update(`tef|${t.numero}`).digest('hex'), t.fecha, descripcionTransferencia(t).slice(0, 300), t.numero.slice(0, 40), t.monto, ahoraChileSQL()]) as any;
    nuevos += Number(r.affectedRows) || 0;
  }
  return nuevos;
}

/** Guarda lo que mandó la extensión (repetidas se ignoran) y deja registro de cuándo llegó. */
export async function guardarBancoEstado(clienteId: number, usuarioId: number, filas: TransferenciaRecibida[], compras: CompraRecibida[] = []): Promise<{ nuevas: number }> {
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
  const fechas = [...filas, ...compras].map(t => t.fecha).sort();
  await pool.query(`INSERT INTO banco_lectura (cliente_id, banco, estado, disparada_por, periodo, leidos, nuevos, inicio, fin) VALUES (?,'bancoestado','OK',?,?,?,?,?,?)`,
    [clienteId, usuarioId, `${fechas[0]} a ${fechas[fechas.length - 1]}`, filas.length + compras.length, nuevas, ahora, ahora]);
  return { nuevas };
}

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
  const [rows] = await pool.query(`SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, descripcion, cargo, documento, banco FROM banco_movimiento WHERE id = ? AND negocio_id = ? AND cliente_id = ?`,
    [id, negocioId, await clienteDeNegocio(negocioId)]) as any;
  const r = (rows as any[])[0];
  return r ? { fecha: String(r.fecha), descripcion: String(r.descripcion), cargo: Number(r.cargo), documento: r.documento as string | null, banco: String(r.banco) } : null;
}

export async function confirmarPropuesta(negocioId: number, ocFolio: string, movimientoIds: number[], actorId: number, actorNombre: string | null): Promise<number> {
  const { propuestas } = await propuestasDeNegocio(negocioId);
  const p = propuestas.find(x => x.ocFolio === ocFolio);
  const mismos = p && p.movimientos.length === movimientoIds.length && p.movimientos.every(m => movimientoIds.includes(m.id));
  if (!p || !mismos) throw new Error('Esa propuesta ya no es válida (cambió el banco o alguien registró un pago). Vuelve a buscar los pagos.');
  const clienteId = await clienteDeNegocio(negocioId);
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
