// app/lib/compras-pagos-por-hacer.ts
// «PAGOS POR HACER» (docs/plan-mandar-a-pago.md): lo que los asistentes mandaron a pago, de todas las licitaciones de la empresa.
// El contador o un administrador revisa y SUBE el pago al banco; el jefe entra a su banco y lo realiza. Subido NO es pagado: el pago se
// registra cuando aparece en el banco («Buscar pagos») o a mano con respaldo, y ahí la solicitud se cierra sola (compras-solicitud-cierre.ts).
// LICITANK no transfiere plata. Todo por cliente_id.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { permisosCrudosDeUsuario } from '@/app/lib/api-auth';
import { listarPagosOc, registrarPagoOc, type AdjuntoPago } from '@/app/lib/compras-pagos-oc';
import { tipoDeParte } from '@/app/lib/banco-reparto-core';
import { conPagado, leerContexto, listarSolicitudes, revisarOc, saldoDe, type SolicitudPago } from '@/app/lib/compras-solicitud-pago';
import { asuntoDePago, BANCOS_PAGO, bancoPago, TOLERANCIA_PAGO_SOLICITUD, tramosDe, validarCuenta, type BancoPago, type CuentaProveedor, type RevisionProveedor } from '@/app/lib/compras-solicitud-pago-core';
import { revisarRiesgoRut } from '@/app/lib/proveedor-riesgo';
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';
import { crearProveedor } from '@/app/lib/compras-proveedores';
import { revisionObligatoria, revisionVigente, type RevisionHecha, type Riesgo } from '@/app/lib/proveedor-riesgo-core';

export interface Actor { id: number; nombre: string | null }
export const TEXTO_MINIMO = 3;
const DIAS_CERRADAS = 30;
const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

/** Revisar, subir al banco, devolver y registrar pagos a mano: solo administradores y quien tenga `compras_pagar` (decisión del dueño, 28-dic-2026). */
export async function puedePagar(userId: number, rol: string | null): Promise<boolean> {
  return rol === 'admin' || !!(await permisosCrudosDeUsuario(userId)).compras_pagar;
}

export interface PagoPorHacer extends SolicitudPago {
  negocioId: number; codigo: string; licitacion: string | null; proveedorRut: string | null; asunto: string;
  /** Solo en las abiertas: cómo está hoy la OC y su proveedor. */
  oc: { total: number | null; pagado: number; facturas: string[]; avisos: string[] } | null;
  proveedor: RevisionProveedor | null;
  /** Su ficha en el catálogo; null = todavía no tiene. */
  proveedorId: number | null;
  /** SII y quiebras, al día. Solo en las abiertas. */
  riesgo: Riesgo | null;
  /** Quién revisó al proveedor; null = nadie todavía. */
  revisado: RevisionHecha | null;
  /** Es nuevo (o tiene algo grave) y nadie lo ha revisado: no se sube al banco. */
  faltaRevisar: boolean;
  /** Pagos ya registrados a este proveedor, en todas las licitaciones de la empresa. */
  pagosHechos: { cantidad: number; monto: number };
  /** No se puede subir: la OC cambió después de mandarla. */
  problema: string | null;
}

interface Fila { id: number; negocioId: number; codigo: string; licitacion: string | null; rut: string | null; revision: string | null }
async function filasDe(clienteId: number, donde: string, valores: unknown[]): Promise<Fila[]> {
  const [rows] = await pool.query(
    `SELECT s.id, s.negocio_id AS negocioId, s.proveedor_rut AS rut, s.revision_json AS revision, n.licitacion_codigo AS codigo, n.licitacion_nombre AS licitacion
       FROM compras_solicitud_pago s JOIN negocios n ON n.id = s.negocio_id AND n.cliente_id = s.cliente_id
      WHERE s.cliente_id = ? AND ${donde} ORDER BY s.id`, [clienteId, ...valores]) as any;
  return rows as Fila[];
}

/** Lo que ya se le pagó a un proveedor. A los extranjeros, que comparten RUT genérico, se los distingue por el nombre. */
async function pagosAlProveedor(clienteId: number, prov: RevisionProveedor): Promise<PagoPorHacer['pagosHechos']> {
  if (!prov.rut) return { cantidad: 0, monto: 0 };
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(p.monto), 0) AS monto FROM compras_oc_pago p JOIN negocios n ON n.id = p.negocio_id
      WHERE n.cliente_id = ? AND p.monto > 0 AND EXISTS (SELECT 1 FROM obuma_compras o WHERE o.folio = p.oc_folio
        AND UPPER(REPLACE(REPLACE(o.proveedor_rut, '.', ''), '-', '')) = ?${prov.extranjero ? ' AND o.proveedor_razon_social = ?' : ''})`,
    [clienteId, rutPlanoProveedor(prov.rut), ...(prov.extranjero ? [prov.nombre ?? ''] : [])]) as any;
  return { cantidad: Number(r.n), monto: Number(r.monto) };
}

/** Arma las solicitudes de un negocio con su OC y proveedor al día. */
async function armarNegocio(clienteId: number, negocioId: number, filas: Fila[]): Promise<PagoPorHacer[]> {
  const [ctx, pagos, crudas] = await Promise.all([leerContexto(negocioId), listarPagosOc(negocioId), listarSolicitudes(clienteId, negocioId)]);
  const todas = conPagado(crudas, pagos);
  const folios = [...new Set(todas.map(s => s.ocFolio))];
  const [refs] = await pool.query('SELECT folio, referencia FROM obuma_compras WHERE licitacion_codigo = ? AND folio IN (?)', [filas[0].codigo, folios]) as any;
  const referencia = new Map((refs as any[]).map(r => [String(r.folio), r.referencia as string | null]));
  const revisadas = new Map<string, Awaited<ReturnType<typeof revisarOc>>>();
  const out: PagoPorHacer[] = [];
  for (const f of filas) {
    const s = todas.find(x => x.id === f.id);
    if (!s) continue;
    const abierta = s.estado === 'POR_REVISAR' || s.estado === 'SUBIDO', oc = ctx.ocs.find(o => o.folio === s.ocFolio);
    const base = { ...s, negocioId, codigo: f.codigo, licitacion: f.licitacion, proveedorRut: f.rut, asunto: asuntoDePago(s.ocFolio, referencia.get(s.ocFolio)), proveedorId: null, riesgo: null, revisado: null, faltaRevisar: false, pagosHechos: { cantidad: 0, monto: 0 } };
    if (!abierta) { out.push({ ...base, oc: null, proveedor: null, problema: null }); continue; }
    if (!oc) { out.push({ ...base, oc: null, proveedor: f.revision ? JSON.parse(f.revision) : null, problema: 'La orden ya no está en la licitación o quedó anulada.' }); continue; }
    if (!revisadas.has(oc.folio)) revisadas.set(oc.folio, await revisarOc(oc, saldoDe(oc, ctx, pagos, todas)));
    const r = revisadas.get(oc.folio)!, vigentes = oc.facturas.filter(x => !x.anulada);
    const [riesgo, pagosHechos] = await Promise.all([revisarRiesgoRut(r.proveedor.rut), pagosAlProveedor(clienteId, r.proveedor)]), hecha = (f.revision ? JSON.parse(f.revision).revisado : null) as RevisionHecha | null;
    const revisado = hecha && revisionVigente(hecha, riesgo) ? hecha : null;
    const sobra = r.debido == null ? 0 : r.pagado + r.pedido - r.debido;
    out.push({
      ...base, proveedorId: r.proveedorId, riesgo, revisado, pagosHechos, faltaRevisar: !revisado && revisionObligatoria({ enObuma: r.proveedor.enObuma, pagosHechos: pagosHechos.cantidad, color: riesgo.color }), proveedor: r.proveedor, oc: { total: r.debido, pagado: r.pagado, facturas: vigentes.map(x => x.folio), avisos: r.avisosOc },
      problema: r.proveedor.bloqueo ?? (ctx.comoGasto.includes(oc.folio) ? 'La orden está anotada como gasto extra.'
        : oc.facturas.length && !vigentes.length ? 'Su factura tiene nota de crédito: se paga cuando llegue una vigente.'
        : sobra > TOLERANCIA_PAGO_SOLICITUD ? `Lo pagado y lo pedido superan el total de la orden en ${plata(sobra)}.` : null),
    });
  }
  return out;
}

async function armar(clienteId: number, filas: Fila[]): Promise<PagoPorHacer[]> {
  const grupos = [...new Set(filas.map(f => f.negocioId))], out: PagoPorHacer[] = [];
  for (let i = 0; i < grupos.length; i += 4)   // de a 4 licitaciones, para no acaparar conexiones
    out.push(...(await Promise.all(grupos.slice(i, i + 4).map(n => armarNegocio(clienteId, n, filas.filter(f => f.negocioId === n))))).flat());
  return out.sort((a, b) => a.id - b.id);
}

/** Todas las abiertas, y las pagadas o devueltas del último mes. */
export async function listarPorHacer(clienteId: number): Promise<PagoPorHacer[]> {
  return armar(clienteId, await filasDe(clienteId,
    `(s.estado IN ('POR_REVISAR','SUBIDO') OR (s.estado = 'PAGADO' AND s.pagado_at >= ? - INTERVAL ${DIAS_CERRADAS} DAY) OR (s.estado = 'DEVUELTO' AND s.resuelto_at >= ? - INTERVAL ${DIAS_CERRADAS} DAY))`,
    [ahoraChileSQL(), ahoraChileSQL()]));
}

/** Lo que la extensión muestra dentro del banco: solo lo que hay que escribir en la transferencia, de los pagos por revisar de ESE banco. */
export async function porSubirEn(clienteId: number, banco: BancoPago) {
  const pagos = await armar(clienteId, await filasDe(clienteId, "s.estado = 'POR_REVISAR' AND s.banco = ?", [banco]));
  return pagos.filter(p => !p.problema).map(p => {
    const b = p.faltaRevisar ? null : p.proveedor?.banco;   // la cuenta aparece recién cuando lo revisaron
    return {
      id: p.id, proveedor: p.proveedorNombre ?? 'Proveedor sin nombre', ocFolio: p.ocFolio, codigo: p.codigo, asunto: p.asunto,
      titular: b?.titular || p.proveedorNombre, rut: b?.rutTitular || p.proveedor?.rut || p.proveedorRut,
      banco: b ? [b.banco, b.tipo].filter(Boolean).join(' · ') || null : null, cuenta: b?.numero ?? null, correo: b?.correo ?? null,
      montos: tramosDe(p.monto - p.pagado, bancoPago(banco)!.tope), avisos: [...(!p.faltaRevisar ? [] : ['Falta revisar al proveedor en LICITANK, en Pagos por hacer.']), ...[...(p.riesgo?.graves ?? []), ...(p.riesgo?.alertas ?? [])].map(x => x.texto), ...(p.proveedor?.porConfirmar ?? []), ...(p.oc?.avisos ?? [])],
    };
  });
}

async function elegidas(clienteId: number, ids: number[]): Promise<PagoPorHacer[]> {
  if (!ids.length) throw new Error('Elige al menos un pago.');
  const pagos = await armar(clienteId, await filasDe(clienteId, 's.id IN (?)', [ids]));
  if (pagos.length !== new Set(ids).size) throw new Error('Uno de los pagos ya no existe. Actualiza la lista.');
  return pagos;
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

/** Quien revisa decide desde qué banco se paga. Ya subido no se cambia: hay que devolverlo. */
export async function elegirBanco(clienteId: number, ids: number[], banco: unknown): Promise<void> {
  const b = bancoPago(banco);
  if (!b) throw new Error('Elige el banco: Security o BancoEstado.');
  if (!ids.length) throw new Error('Elige al menos un pago.');
  await cambiar(clienteId, ids, ['POR_REVISAR'], 'banco = ?', [b.id]);
}

/** Antes de subirlo: quien paga miró al proveedor (SII, quiebras, compras y cuenta). Queda su nombre, la fecha y el color que vio.
 *  `visto` = el color en su pantalla: si cambió mientras tanto, tiene que mirarlo de nuevo. */
export async function marcarRevisado(clienteId: number, id: number, visto: string, actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]);
  if (p.problema || !p.riesgo) throw new Error(`OC ${p.ocFolio}: ${p.problema ?? 'ya no está por revisar.'}`);
  if (p.riesgo.color !== visto) throw new Error('La información del proveedor cambió. Actualiza la lista y revísala de nuevo.');
  const hecha: RevisionHecha = { por: actor.id, porNombre: actor.nombre, at: ahoraChileSQL(), color: p.riesgo.color };
  await cambiar(clienteId, [id], ['POR_REVISAR'], "revision_json = JSON_SET(revision_json, '$.revisado', CAST(? AS JSON))", [JSON.stringify(hecha)]);
}

/** La cuenta que faltaba, escrita a mano: queda en la ficha del proveedor (la API de Obuma no guarda cuentas) y sirve para los pagos que vengan.
 *  Solo completa: si ya hay una, no la cambia; eso se corrige en Proveedores. */
export async function guardarCuenta(clienteId: number, id: number, datos: CuentaProveedor, actor: Actor): Promise<void> {
  const [p] = await elegidas(clienteId, [id]);
  if (!p.proveedor || p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema ?? 'este pago ya está cerrado.'}`);
  const YA_TIENE = 'Este proveedor ya tiene una cuenta guardada. Actualiza la lista; si está mala, corrígela en Proveedores.';
  if (p.proveedor.banco) throw new Error(YA_TIENE);
  const v = validarCuenta(datos, p.proveedor.extranjero);
  if (v.error !== undefined) throw new Error(v.error);
  const c = v.cuenta, nombre = p.proveedor.nombre ?? p.proveedorNombre ?? '';
  const proveedorId = p.proveedorId ?? await crearProveedor({ rut: p.proveedor.rut, nombreEmpresa: nombre }, actor.id, actor.nombre);
  const [r] = await pool.query(
    `UPDATE compras_proveedor SET banco = ?, tipo_cuenta = ?, numero_cuenta = ?, titular_cuenta = ?, rut_titular = ?, correo_pagos = COALESCE(?, correo_pagos), updated_at = ?
      WHERE id = ? AND COALESCE(numero_cuenta, '') = '' AND COALESCE(obuma_numero_cuenta, '') = ''`,
    [c.banco, c.tipo, c.numero, c.titular, c.rutTitular || null, c.correo || null, ahoraChileSQL(), proveedorId]) as any;
  if (!r.affectedRows) throw new Error(YA_TIENE);
  await registrarEvento({
    tipo: 'COMPRAS_PROVEEDOR_CUENTA', licitacionCodigo: p.codigo, actorId: actor.id, actorNombre: actor.nombre,
    mensaje: `${actor.nombre ?? 'Alguien'} guardó la cuenta de "${nombre}": ${c.banco}, terminada en ${c.numero.slice(-4)}.`.slice(0, 490),
    metadata: { proveedor_id: proveedorId, oc_folio: p.ocFolio, rut_titular: c.rutTitular || null },
  });
}

/** Paso 2: el pago quedó subido en el banco. Pide un texto (N° de operación, nómina…) o un adjunto. */
export async function subirAlBanco(clienteId: number, ids: number[], texto: string, subir: () => Promise<AdjuntoPago[]>, hayArchivos: boolean, actor: Actor): Promise<void> {
  const t = texto.trim();
  if (t.length < TEXTO_MINIMO && !hayArchivos) throw new Error('Escribe el N° de operación o adjunta el respaldo del banco.');
  if (t.length > 500) throw new Error('El texto es muy largo (máximo 500 letras).');
  const pagos = await elegidas(clienteId, ids);
  for (const p of pagos) {
    if (p.estado !== 'POR_REVISAR') throw new Error(`OC ${p.ocFolio}: ya no está por revisar. Actualiza la lista.`);
    if (p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema}`);
    if (p.faltaRevisar) throw new Error(`OC ${p.ocFolio}: primero revisa al proveedor.`);
    if (!p.banco) throw new Error(`OC ${p.ocFolio}: elige desde qué banco se paga.`);
    if (p.banco !== pagos[0].banco) throw new Error('Marca por separado los pagos de cada banco.');
  }
  const banco = BANCOS_PAGO.find(b => b.id === pagos[0].banco)!.banco;
  const adj = await subir();
  await cambiar(clienteId, ids, ['POR_REVISAR'], "estado = 'SUBIDO', subido_por = ?, subido_por_nombre = ?, subido_at = ?, subido_texto = ?, subido_adjuntos_json = ?",
    [actor.id, actor.nombre, ahoraChileSQL(), t || null, adj.length ? JSON.stringify(adj) : null]);
  const total = plata(pagos.reduce((s, p) => s + p.monto - p.pagado, 0));
  await avisar(clienteId, 'admins', pagos, `${pagos.length === 1 ? `Hay un pago por ${total} esperando en ${banco}: OC ${pagos[0].ocFolio} de ${pagos[0].proveedorNombre ?? 'proveedor'} (${pagos[0].codigo})`
    : `Hay ${pagos.length} pagos por ${total} esperando en ${banco}`}. Lo${pagos.length === 1 ? '' : 's'} subió ${actor.nombre ?? 'el contador'}.`, '/compras/pagos?ver=subidos', actor);
}

/** Vuelve al asistente con el motivo. Sirve también para una ya subida, mientras no se haya pagado nada de ella. */
export async function devolver(clienteId: number, ids: number[], motivo: string, actor: Actor): Promise<void> {
  const m = motivo.trim();
  if (m.length < 5) throw new Error('Escribe el motivo, para que sepan qué corregir.');
  if (m.length > 500) throw new Error('El motivo es muy largo (máximo 500 letras).');
  const pagos = await elegidas(clienteId, ids);
  for (const p of pagos) if (p.pagado > 0) throw new Error(`OC ${p.ocFolio}: ya se pagó ${plata(p.pagado)} de esta solicitud, no se puede devolver.`);
  await cambiar(clienteId, ids, ['POR_REVISAR', 'SUBIDO'], "estado = 'DEVUELTO', motivo = ?, resuelto_por = ?, resuelto_por_nombre = ?, resuelto_at = ?", [m, actor.id, actor.nombre, ahoraChileSQL()]);
  for (const p of pagos) await avisar(clienteId, p.creadoPor, [p], `Devolvieron el pago de la OC ${p.ocFolio} (${p.codigo}): ${m}`, `/compras/${p.negocioId}?fase=compra`, actor);
}

/** Paso 3 a mano: el jefe ya lo realizó. Registra el pago de la OC con su respaldo (texto o archivo); la solicitud se cierra sola. */
export async function marcarPagado(
  clienteId: number, id: number, d: { monto: number | null; fecha: string; texto: string }, subir: () => Promise<AdjuntoPago[]>, hayArchivos: boolean, actor: Actor,
): Promise<void> {
  const t = d.texto.trim();
  if (t.length < TEXTO_MINIMO && !hayArchivos) throw new Error('Escribe el N° de operación o adjunta el comprobante.');
  if (t.length > 250) throw new Error('El texto es muy largo (máximo 250 letras).');
  const con = await pool.getConnection(), candado = `solicitud-pago:${id}`;
  try {
    const [[l]] = await con.query('SELECT GET_LOCK(?, 10) AS ok', [candado]) as any;   // dos clics o dos personas a la vez: uno espera y vuelve a mirar el saldo
    if (!Number(l?.ok)) throw new Error('Otra persona está registrando este pago. Intenta de nuevo.');
    const [p] = await elegidas(clienteId, [id]);
    if (p.estado !== 'SUBIDO') throw new Error(p.estado === 'PAGADO' ? 'Este pago ya está registrado.' : 'Primero hay que subirlo al banco.');
    if (p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema}`);
    const falta = p.monto - p.pagado, monto = Math.round(d.monto ?? 0), hoy = ahoraChileSQL().slice(0, 10);
    if (!(monto > 0)) throw new Error('Escribe el monto que se pagó.');
    if (monto > falta) throw new Error(`El monto es mayor que lo que falta de este pago (${plata(falta)}).`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.fecha) || d.fecha > hoy || d.fecha < p.createdAt.slice(0, 10)) throw new Error('La fecha del pago tiene que estar entre el día en que se mandó y hoy.');
    const adj = await subir();
    await registrarPagoOc(p.negocioId, {
      ocFolio: p.ocFolio, proveedorNombre: p.proveedorNombre, monto, fecha: d.fecha,
      tipo: tipoDeParte({ pagado: p.oc?.pagado ?? 0, falta: p.oc?.total == null ? falta : Math.max(0, p.oc.total - p.oc.pagado) }, monto),
      adjuntos: adj.length ? adj : [{ url: 'texto:', nombre: t }], nota: t || null,
    }, actor.id, actor.nombre);
  } finally {
    await con.query('SELECT RELEASE_LOCK(?)', [candado]).catch(() => {});
    con.release();
  }
}

/** Campana a los administradores o a una persona. Mismo freno que compras-avisos.ts: en local llega solo a quien hizo la acción. */
async function avisar(clienteId: number, aQuien: 'admins' | number, pagos: PagoPorHacer[], mensaje: string, url: string, actor: Actor) {
  try {
    const soloYo = process.env.NODE_ENV !== 'production' || /^(1|true)$/i.test(process.env.COMPRAS_AVISOS_SOLO_YO || '');
    const [dest] = await pool.query(soloYo ? 'SELECT id, nombre FROM usuarios WHERE id = ?'
      : `SELECT id, nombre FROM usuarios WHERE activo = 1 AND cliente_id = ? AND id <> ? AND ${aQuien === 'admins' ? "rol = 'admin'" : 'id = ?'}`,
    soloYo ? [actor.id] : [clienteId, actor.id, ...(aQuien === 'admins' ? [] : [aQuien])]) as any;
    for (const u of dest as any[]) await registrarEvento({
      tipo: 'COMPRAS_SOLICITUD_PAGO', licitacionCodigo: pagos[0].codigo, licitacionNombre: pagos[0].licitacion,
      usuarioId: u.id, usuarioNombre: u.nombre, actorId: actor.id, actorNombre: actor.nombre,
      mensaje: `${soloYo ? '[PRUEBA · solo para ti] ' : ''}${mensaje}`.slice(0, 490),
      metadata: { negocio_id: pagos[0].negocioId, folios: pagos.map(p => p.ocFolio), url },
    });
  } catch (e) { console.error('[pagos-por-hacer][aviso]', String(e).slice(0, 200)); }
}
