// app/lib/pago-en-banco.ts
// Lo que hay en la base para saber si un pago se vio en el banco y para no duplicarlo (reglas en pago-en-banco-core.ts). Solo lee. Todo por cliente_id.
import pool from '@/app/lib/db';
import { PREFIJO_DEBITO, type MovimientoBanco } from '@/app/lib/banco-match-core';
import { CON_PENDIENTES, numerosDeOperacion } from '@/app/lib/pago-en-banco-core';

const CAMPOS = "m.id, DATE_FORMAT(m.fecha, '%Y-%m-%d') AS fecha, m.descripcion, m.cargo, m.documento, m.banco";
const aMov = (r: any): MovimientoBanco => ({ id: Number(r.id), fecha: r.fecha, descripcion: r.descripcion, cargo: Number(r.cargo), documento: r.documento, banco: r.banco });
export const clienteDe = async (negocioId: number): Promise<number> => {
  const [[r]] = await pool.query('SELECT COALESCE(cliente_id, 1) AS c FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
  return Number(r?.c) || 1;
};

/** Transferencias que salieron y no están en ningún pago. */
export async function transferenciasLibres(clienteId: number): Promise<MovimientoBanco[]> {
  const [rows] = await pool.query(`SELECT ${CAMPOS} FROM banco_movimiento m WHERE m.cliente_id = ? AND m.banco IN ('security','bancoestado') AND m.cargo > 0 AND m.pago_id IS NULL AND m.negocio_id IS NULL AND m.descripcion LIKE '%· RUT %' ORDER BY m.fecha, m.id`, [clienteId]) as any;
  return (rows as any[]).map(aMov);
}
/** Los movimientos del banco de cada pago registrado (también compras con débito). */
export async function movimientosDePagos(clienteId: number, pagoIds: number[]): Promise<Map<number, MovimientoBanco[]>> {
  const out = new Map<number, MovimientoBanco[]>();
  if (!pagoIds.length) return out;
  const [rows] = await pool.query(`SELECT ${CAMPOS}, m.pago_id AS pagoId FROM banco_movimiento m WHERE m.cliente_id = ? AND m.pago_id IN (?) ORDER BY m.fecha, m.id`, [clienteId, pagoIds]) as any;
  for (const r of rows as any[]) out.set(Number(r.pagoId), [...(out.get(Number(r.pagoId)) ?? []), aMov(r)]);
  return out;
}
/** Hasta cuándo se ha leído cada banco. Una pasada que solo trajo compras con débito no cuenta: no muestra las transferencias.
 *  `conPendientes` = la última que vio además lo que espera aprobación. */
export async function lecturasDeBancos(clienteId: number): Promise<{ leidos: Map<string, string>; conPendientes: Map<string, string> }> {
  const [rows] = await pool.query(`SELECT banco, DATE_FORMAT(MAX(inicio), '%Y-%m-%d %H:%i') AS al, DATE_FORMAT(MAX(IF(periodo LIKE ?, inicio, NULL)), '%Y-%m-%d %H:%i') AS pend
      FROM banco_lectura WHERE cliente_id = ? AND estado = 'OK' AND COALESCE(periodo, '') NOT LIKE 'Solo compras%' GROUP BY banco`, [`%${CON_PENDIENTES}`, clienteId]) as any;
  const de = (campo: string) => new Map((rows as any[]).filter(r => r[campo]).map(r => [String(r.banco), String(r[campo])]));
  return { leidos: de('al'), conPendientes: de('pend') };
}
/** Cargar un pago (robot) y tomarlo para llenarlo (extensión) van de a uno por empresa: así ninguno parte sin ver al otro. */
export const candadoCarga = (clienteId: number) => `robot-security:${clienteId}`;
export async function conCandadoCarga<T>(clienteId: number, hacer: () => Promise<T>): Promise<T> {
  const con = await pool.getConnection();
  try {
    const [[l]] = await con.query('SELECT GET_LOCK(?, 10) AS ok', [candadoCarga(clienteId)]) as any;
    if (!Number(l?.ok)) throw new Error('Otra persona está empezando a cargar un pago. Intenta de nuevo.');
    return await hacer();
  } finally {
    await con.query('SELECT RELEASE_LOCK(?)', [candadoCarga(clienteId)]).catch(() => {});
    con.release();
  }
}

/** ¿Alguno de esos N° de operación ya está en otro pago subido? Devuelve el aviso, o null. */
export async function numeroYaSubido(clienteId: number, texto: string, salvo: number[]): Promise<string | null> {
  const nuevos = numerosDeOperacion(texto);
  if (!nuevos.length) return null;
  const [rows] = await pool.query(`SELECT oc_folio AS folio, subido_texto AS texto FROM compras_solicitud_pago WHERE cliente_id = ? AND estado IN ('POR_REVISAR','SUBIDO','PAGADO') AND subido_texto IS NOT NULL AND id NOT IN (?)`, [clienteId, salvo]) as any;
  for (const r of rows as { folio: string; texto: string }[]) {
    const n = numerosDeOperacion(r.texto).find(x => nuevos.includes(x));
    if (n) return `El N° de operación ${n} ya está en el pago de la OC ${r.folio}. Revisa el número: cada transferencia tiene el suyo.`;
  }
  return null;
}
/** ¿Alguno de esos N° de operación ya está en un pago registrado, a mano o desde el banco? */
export async function numeroYaPagado(clienteId: number, texto: string): Promise<string | null> {
  const nuevos = numerosDeOperacion(texto);
  if (!nuevos.length) return null;
  const [movs] = await pool.query(`SELECT documento, oc_folio AS folio, pago_id AS pagoId FROM banco_movimiento WHERE cliente_id = ? AND cargo > 0 AND (descripcion LIKE '%· RUT %' OR descripcion LIKE '${PREFIJO_DEBITO}%') AND TRIM(LEADING '0' FROM documento) IN (?) ORDER BY pago_id IS NULL LIMIT 1`, [clienteId, nuevos]) as any;
  if (movs[0]) return movs[0].pagoId ? `La transferencia N° ${movs[0].documento} ya está registrada en la OC ${movs[0].folio}.` : `La transferencia N° ${movs[0].documento} ya se leyó del banco. Regístrala desde el banco, no a mano.`;
  const [notas] = await pool.query(`SELECT p.oc_folio AS folio, p.nota FROM compras_oc_pago p JOIN negocios n ON n.id = p.negocio_id WHERE COALESCE(n.cliente_id, 1) = ? AND p.archivo_url NOT LIKE 'banco:%' AND p.nota REGEXP '[0-9]{6}'`, [clienteId]) as any;
  for (const r of notas as { folio: string; nota: string }[]) {
    const n = numerosDeOperacion(r.nota).find(x => nuevos.includes(x));
    if (n) return `El N° de operación ${n} ya está en un pago registrado de la OC ${r.folio}.`;
  }
  return null;
}

/** Una persona a la vez por orden: el que espera vuelve a mirar cómo quedó antes de registrar. */
export async function conCandadoOc<T>(ocs: { negocioId: number; folio: string }[], hacer: () => Promise<T>): Promise<T> {
  const claves = [...new Set(ocs.map(o => `pago-oc:${o.negocioId}:${o.folio}`.slice(0, 64)))].sort(), con = await pool.getConnection(), mias: string[] = [];
  try {
    for (const c of claves) {
      const [[l]] = await con.query('SELECT GET_LOCK(?, 10) AS ok', [c]) as any;
      if (!Number(l?.ok)) throw new Error('Otra persona está registrando un pago de esta orden. Intenta de nuevo.');
      mias.push(c);
    }
    return await hacer();
  } finally {
    for (const c of mias) await con.query('SELECT RELEASE_LOCK(?)', [c]).catch(() => {});
    con.release();
  }
}
