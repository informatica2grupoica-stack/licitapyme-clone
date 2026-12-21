// app/lib/compras-aprobaciones.ts
// COMPUERTAS DE APROBACIÓN (spec §10) + CREACIÓN DE SKU (spec §7).
//
// §10.1: cuando se llega acá ya se revisó el negocio del asistente, se validó técnicamente el
// producto, se validó la cotización de origen, se contactó al cliente, el área de compras consiguió
// cotizaciones con fichas y el Auditor de Compras las parametrizó y dictaminó cumplimiento técnico y
// calce de precio (todo eso son las tandas 1-2, ya construidas).
//
// DOS COMPUERTAS SEPARADAS E INDEPENDIENTES (§10.3):
//   · COMPRA  (§10.2) — el encargado propone la compra sobre el escenario ya elegido (ver
//     `elegirEscenario` en compras-auditor.ts); la aprueba el jefe de ventas.
//   · MARGEN  (§10.3) — margen mínimo tolerado 20% sobre precio de venta neto vs costo neto. Bajo
//     20% el sistema avisa, exige motivo y pide autorización expresa — NO bloquea de plano. La
//     aprueba el jefe de ventas sea cual sea el monto.
//
// Acciones disponibles en ambas (§10.4): APROBAR · APROBAR_CON_MODIFICACION · RECHAZAR (con comentario).
// Invalidación (§10.5) vive en `invalidarAprobacionesCompras` (compras.ts), para evitar un ciclo de
// imports entre este archivo y compras-auditor.ts.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { notificarEncargadosCompras, notificarJefesVentas } from '@/app/lib/compras-avisos';
import { listarAprobacionesLinea } from '@/app/lib/compras-aprobacion-lineas';
import { productosConCompraRapidaAprobada, listarComprasRapidas, type CompraRapida } from '@/app/lib/compras-compra-rapida';
import { obtenerAsignacion, listarProductosCompra, sincronizarTareaAprobacion } from '@/app/lib/compras';
import { obtenerOrigenCompra, calcularCostoAterrizado } from '@/app/lib/compras-importacion';
import { crearProductoObuma, siguienteSkuMercadoPublico, catalogoObumaCompleto, textoSeguroObuma, listarProductosObuma, listarSubcategoriasProductos, OBUMA_CATEGORIA_MERCADO_PUBLICO } from '@/app/lib/obuma';
import { crearChatIA as crearChatIABase } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
const crearChatIA = conModuloIA('compras', crearChatIABase);
import { enModoPruebas } from '@/app/lib/obuma-cupo';
import { conCandado } from '@/app/lib/candado-bd';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { skuFijoDeServicio, normalizar, claveNombre, lineasCotizadas, laQueCalza } from '@/app/lib/compras-subcategoria-core';
import { parseJsonIA } from '@/app/lib/json-ia';

async function licitacionDeNegocio(negocioId: number): Promise<string | null> {
  const [rows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  return (rows as any[])[0]?.licitacion_codigo ?? null;
}

export type TipoAprobacion = 'COMPRA' | 'MARGEN';
export type EstadoAprobacion = 'PENDIENTE' | 'APROBADA' | 'APROBADA_CON_MODIFICACION' | 'RECHAZADA';
export type DecisionAprobacion = 'APROBAR' | 'APROBAR_CON_MODIFICACION' | 'RECHAZAR';

export interface Aprobacion {
  tipo: TipoAprobacion; estado: EstadoAprobacion; detalle: any; motivo: string | null;
  propuestoPorNombre: string | null; propuestoAt: string | null;
  resueltoPorNombre: string | null; resueltoAt: string | null; comentarioResolucion: string | null;
}

async function leerAprobacion(negocioId: number, tipo: TipoAprobacion): Promise<Aprobacion | null> {
  const [rows] = await pool.query(
    `SELECT estado, detalle_json, motivo, propuesto_por_nombre, DATE_FORMAT(propuesto_at, '%Y-%m-%d %H:%i:%s') AS propuesto_at,
            resuelto_por_nombre, DATE_FORMAT(resuelto_at, '%Y-%m-%d %H:%i:%s') AS resuelto_at, comentario_resolucion
       FROM compras_aprobacion WHERE negocio_id = ? AND tipo = ? LIMIT 1`,
    [negocioId, tipo],
  ) as any;
  const r = (rows as any[])[0];
  if (!r) return null;
  let detalle: any = null;
  try { detalle = r.detalle_json ? JSON.parse(r.detalle_json) : null; } catch { /* snapshot ilegible, no bloquea */ }
  return {
    tipo, estado: (String(r.estado).startsWith('APROBADA_CON_MOD') ? 'APROBADA_CON_MODIFICACION' : r.estado) as EstadoAprobacion, detalle, motivo: r.motivo,
    propuestoPorNombre: r.propuesto_por_nombre, propuestoAt: r.propuesto_at,
    resueltoPorNombre: r.resuelto_por_nombre, resueltoAt: r.resuelto_at, comentarioResolucion: r.comentario_resolucion,
  };
}

export async function obtenerAprobaciones(negocioId: number): Promise<{ compra: Aprobacion | null; margen: Aprobacion | null }> {
  const [compra, margen] = await Promise.all([leerAprobacion(negocioId, 'COMPRA'), leerAprobacion(negocioId, 'MARGEN')]);
  return { compra, margen };
}

export async function obtenerEscenarioElegido(negocioId: number) {
  const [rows] = await pool.query(
    `SELECT tipo, costo_total, dias_estimados, viajes_estimados, elegido_justificacion, detalle_json, elegido_por_nombre,
            DATE_FORMAT(elegido_at, '%Y-%m-%d %H:%i') AS elegido_at
       FROM compras_escenario WHERE negocio_id = ? AND elegido = 1 ORDER BY generado_at DESC LIMIT 1`,
    [negocioId],
  ) as any;
  return (rows as any[])[0] || null;
}

export interface PresupuestoCompra {
  presupuestoOriginal: number | null; costoEscenario: number | null; excedePct: number | null; excede: boolean;
  costoFlete: number | null;
}

/** CONTROL DE GASTO (pedido explícito del usuario, no numerado en la spec pero del mismo espíritu
 *  que §1.3.2 "el costeo es presupuesto, no meta" y §10.3): compara lo que de verdad va a costar el
 *  escenario elegido contra lo que el asistente costeó al ofertar. Si se compra por sobre ese
 *  presupuesto, se avisa — mismo criterio "no bloquea de plano, exige motivo" que ya usa el margen
 *  (§10.3), para no duplicar una regla dura donde la spec explícitamente prefiere el aviso.
 *
 *  BUG REAL (14-sep-2026, reportado en vivo por el usuario: "esto no está sobre presupuesto" —
 *  diferencia de $39.998 contra una compra de $14M, calzando casi exacto con UN viaje interno de
 *  $40.000, spec §8.10.2). `presupuestoOriginal` (montoCosteado, de Costeo) es SOLO mercadería — no
 *  incluye flete, porque en Costeo no se cotiza logística. `escenario.costo_total`, en cambio, SÍ
 *  suma el flete (ver calcularEscenarios en compras-auditor.ts). Comparar uno contra el otro
 *  directo castigaba SIEMPRE la compra por el costo del flete, sin que la mercadería en sí
 *  estuviera ni un peso arriba de lo costeado — exacto lo que el usuario describió: "a veces se
 *  cotiza más barato... por eso tiene que adaptar el programa a eso". Ahora se compara mercadería
 *  contra mercadería (se recalcula desde `detalle_json.porProducto`, la misma fuente que ya usa
 *  `costoEscenarioParaProducto`); el flete se muestra aparte, informativo, nunca como "exceso de
 *  presupuesto".
 *
 *  15-sep-2026 (pedido explícito: "no me puedes poner 40 por defecto, eso lo tenemos que poner
 *  nosotros ya que es dinero"): `calcularEscenarios` YA NO rellena un flete no informado con
 *  VIAJE_INTERNO_CLP — cuenta como $0 y `Escenario.fleteSinConfirmar` avisa que ese $0 no es un
 *  dato confirmado. `costoFlete` acá abajo hereda ese comportamiento sin cambios (sigue siendo
 *  `costo_total - costoEscenario`), simplemente ahora puede dar $0 de verdad en vez de $40.000
 *  adivinados. */
export async function calcularPresupuestoCompra(negocioId: number): Promise<PresupuestoCompra> {
  const asignacion = await obtenerAsignacion(negocioId);
  const presupuestoOriginal = asignacion?.resumen?.montoCosteado ?? null;
  const escenario = await obtenerEscenarioElegido(negocioId);

  let costoEscenario: number | null = null;
  let costoFlete: number | null = null;
  if (escenario) {
    let detalle: any = null;
    try { detalle = typeof escenario.detalle_json === 'string' ? JSON.parse(escenario.detalle_json) : escenario.detalle_json; } catch { /* detalle inválido, se trata como vacío */ }
    const porProducto = detalle?.porProducto as Array<{ subtotal: number | null }> | undefined;
    if (porProducto) {
      costoEscenario = porProducto.reduce((s, p) => s + (p.subtotal || 0), 0);
      costoFlete = Number(escenario.costo_total) - costoEscenario;
    } else {
      // Escenario viejo sin porProducto en el detalle (no debería pasar, pero mejor esto que
      // reventar) — se cae de vuelta al total completo, mercadería+flete juntos como antes.
      costoEscenario = Number(escenario.costo_total);
    }
  }

  const excedePct = (presupuestoOriginal != null && presupuestoOriginal > 0 && costoEscenario != null)
    ? Math.round(((costoEscenario - presupuestoOriginal) / presupuestoOriginal) * 1000) / 10
    : null;
  return { presupuestoOriginal, costoEscenario, excedePct, excede: excedePct != null && excedePct > 0, costoFlete };
}

/** §10.2 — el encargado propone la compra sobre el escenario que ya eligió (elegirEscenario).
 *  `motivoSiExcedePresupuesto` es obligatorio SOLO si el costo real queda por sobre lo costeado. */
/** Tareas de validación (técnica, cotización, costeo) que siguen sin hacer: proponer la compra con ellas pendientes pide motivo. */
export async function validacionesPendientesCompra(negocioId: number): Promise<string[]> {
  const [pend] = await pool.query(
    `SELECT titulo FROM compras_tarea WHERE negocio_id = ? AND estado <> 'HECHA'
       AND catalogo_clave IN ('validacion_tecnica_real', 'validacion_cotizacion', 'validacion_costeo') ORDER BY orden`,
    [negocioId],
  ) as any;
  return (pend as any[]).map(r => String(r.titulo));
}

export async function proponerAprobacionCompra(
  negocioId: number, actorId: number, actorNombre: string | null, motivoSiExcedePresupuesto: string | null = null, avisar = true, esAdmin = false,
): Promise<void> {
  const escenario = await obtenerEscenarioElegido(negocioId);
  if (!escenario) throw new Error('Primero hay que elegir un escenario de compra (spec §8.10.4).');
  // Ficha técnica o especificación a mano de cada producto: sin ella no se puede mandar a aprobar (pedido del dueño, 21-dic-2026).
  // Excepción (21-dic-2026): un admin puede enviar igual; lo que faltaba queda anotado en el detalle para quien aprueba.
  const { bloqueosDeFicha, textoBloqueosDeFicha } = await import('@/app/lib/compras-fichas');
  const sinFicha = await bloqueosDeFicha(negocioId);
  if (sinFicha.length && !esAdmin) throw new Error(textoBloqueosDeFicha(sinFicha));
  const presupuesto = await calcularPresupuestoCompra(negocioId);
  if (presupuesto.excede && !motivoSiExcedePresupuesto?.trim()) {
    const fmt = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
    throw new Error(
      `El escenario elegido cuesta ${fmt(presupuesto.costoEscenario!)}, un ${presupuesto.excedePct}% sobre lo costeado originalmente `
      + `(${fmt(presupuesto.presupuestoOriginal!)}) — control de gasto: requiere motivo antes de proponerse.`,
    );
  }
  // QA 13-nov: se aprobaba la compra con las validaciones técnica/cotización/costeo sin hacer. Ahora se puede proponer igual,
  // pero con motivo, y la lista viaja en el detalle para que quien aprueba la vea.
  const validacionesPendientes = await validacionesPendientesCompra(negocioId);
  if (validacionesPendientes.length && !esAdmin && (motivoSiExcedePresupuesto || '').trim().length < 10)
    throw new Error(`Faltan validaciones: ${validacionesPendientes.join(', ')}. Hazlas antes o explica en el motivo por qué se propone igual (mínimo 10 caracteres).`);
  const ahora = ahoraChileSQL();
  const detalle = {
    validacionesPendientes: esAdmin && sinFicha.length
      ? [...validacionesPendientes, `ficha técnica o especificación faltante en ${sinFicha.length} producto${sinFicha.length === 1 ? '' : 's'} (enviado por un admin)`]
      : validacionesPendientes,
    escenarioTipo: escenario.tipo, costoTotal: Number(escenario.costo_total),
    diasEstimados: escenario.dias_estimados, viajesEstimados: escenario.viajes_estimados,
    presupuestoOriginal: presupuesto.presupuestoOriginal, excedePresupuestoPct: presupuesto.excedePct,
    motivoExcesoPresupuesto: motivoSiExcedePresupuesto?.trim() || null,
  };
  await pool.query(
    `INSERT INTO compras_aprobacion (negocio_id, tipo, estado, detalle_json, motivo, propuesto_por, propuesto_por_nombre, propuesto_at, created_at, updated_at)
     VALUES (?, 'COMPRA', 'PENDIENTE', ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE estado='PENDIENTE', detalle_json=VALUES(detalle_json), motivo=VALUES(motivo),
       propuesto_por=VALUES(propuesto_por), propuesto_por_nombre=VALUES(propuesto_por_nombre), propuesto_at=VALUES(propuesto_at),
       resuelto_por=NULL, resuelto_por_nombre=NULL, resuelto_at=NULL, comentario_resolucion=NULL, updated_at=VALUES(updated_at)`,
    [negocioId, JSON.stringify(detalle), escenario.elegido_justificacion || null, actorId, actorNombre, ahora, ahora, ahora],
  );
  await registrarEvento({
    tipo: 'COMPRAS_APROBACION_COMPRA_PROPUESTA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se propuso la Compuerta 1 (Aprobación de compra) — escenario "${escenario.tipo}", ${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(Number(escenario.costo_total))}`
      + (presupuesto.excede ? ` — ${presupuesto.excedePct}% sobre presupuesto: ${motivoSiExcedePresupuesto?.trim()}.` : '.'),
    metadata: { negocio_id: negocioId, escenario: escenario.tipo, excede_presupuesto_pct: presupuesto.excedePct },
  });
  // Los costos reales anotados a mano (rango de precios mientras se cotizaba) se reemplazan por los precios cotizados de la compra
  // propuesta (pedido del dueño, 02-nov-2026). No crítico: si falla, la aprobación igual queda propuesta y el botón manual sigue ahí.
  // Lo que había antes se guarda en la propia propuesta: si el jefe la rechaza, se devuelve (ver resolverAprobacion).
  await import('@/app/lib/compras-compra-a-costeo')
    .then(async m => {
      const { previos } = await m.trasladarCompraAlCosteo(negocioId, { id: actorId, nombre: actorNombre });
      if (previos.length) {
        await pool.query(`UPDATE compras_aprobacion SET detalle_json = ? WHERE negocio_id = ? AND tipo = 'COMPRA'`,
          [JSON.stringify({ ...detalle, costosRealesPrevios: previos }), negocioId]);
      }
    })
    .catch(e => console.error('[compras-aprobaciones] no se pudo cargar la compra al costeo (no crítico):', String(e).slice(0, 150)));
  // Alerta al jefe de ventas (campana + /aprobaciones): lo lleva directo al paso donde decide.
  if (avisar) await notificarJefesVentas(negocioId, 'COMPRAS_COMPRA_POR_APROBAR',
    `${actorNombre || 'El encargado'} mandó a aprobar la compra (cuadro comparativo, ${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(Number(escenario.costo_total))}). Revísala y apruébala.`,
    { id: actorId, nombre: actorNombre }, null, `/compras/${negocioId}?fase=aprobacion`);
}

export interface MargenCalculado {
  ventaNeta: number | null; costoNeto: number | null; margenPct: number | null; fuenteCosto: 'costo_aterrizado' | 'escenario_elegido' | 'costeo_estimado' | null;
  /** Productos vigentes que el escenario no trae (sin cotización): se suman con su OC propia o, si no hay, con lo costeado. */
  fueraDelEscenario?: { productoId: number; descripcion: string; costo: number | null; fuente: 'oc_propia' | 'costeo' | null }[];
}

/** Costo de los productos vigentes que el escenario elegido no trae. 979: la vacuolavadora no tenía cotización, el escenario costaba
 *  $10,3M sin ella y el margen se aprobó en 74,6 %; con su OC propia ($10,5M) el margen real es ~48,7 %. */
async function costoFueraDelEscenario(negocioId: number, escenario: any): Promise<NonNullable<MargenCalculado['fueraDelEscenario']>> {
  let detalle: any = null;
  try { detalle = typeof escenario.detalle_json === 'string' ? JSON.parse(escenario.detalle_json) : escenario.detalle_json; } catch { /* sin detalle */ }
  const enEscenario = new Set<number>(((detalle?.porProducto ?? []) as any[]).map(p => Number(p.productoId)));
  if (enEscenario.size === 0) return [];   // escenario viejo sin detalle por producto: no se adivina qué falta
  const fuera = (await listarProductosCompra(negocioId))
    .filter(p => !['RENUNCIADO', 'NO_ADJUDICADA'].includes(p.subestado) && !enEscenario.has(p.id));
  if (fuera.length === 0) return [];
  const [[propRows], costeado] = await Promise.all([
    pool.query(`SELECT items_json FROM compras_oc_propia WHERE negocio_id = ? AND estado <> 'ANULADA'`, [negocioId]).catch(() => [[]]) as any,
    import('@/app/lib/compras-auditoria-cotizacion').then(m => m.costeadoPorProducto(negocioId)).catch(() => ({} as Record<number, number | null>)),
  ]);
  const enPropia = new Map<number, number>();
  for (const r of propRows as any[]) {
    try { for (const it of JSON.parse(r.items_json || '[]')) if (it?.productoId != null) enPropia.set(Number(it.productoId), (enPropia.get(Number(it.productoId)) ?? 0) + Number(it.cantidad) * Number(it.precio)); } catch { /* ítems ilegibles */ }
  }
  return fuera.map(p => {
    if (enPropia.has(p.id)) return { productoId: p.id, descripcion: p.descripcion, costo: Math.round(enPropia.get(p.id)!), fuente: 'oc_propia' as const };
    const unit = costeado[p.id];
    if (unit != null && p.cantidad != null) return { productoId: p.id, descripcion: p.descripcion, costo: Math.round(unit * p.cantidad), fuente: 'costeo' as const };
    return { productoId: p.id, descripcion: p.descripcion, costo: null, fuente: null };
  });
}

/** §10.3 — margen sobre precio de venta NETO vs costo NETO. Orden de preferencia de la fuente de
 *  costo: (1) costo ATERRIZADO si el proyecto es de importación y ya tiene los datos del embarque
 *  — "la cotización FOB no es el costo del producto... o el margen se calcula sobre una cifra
 *  falsa" (§12.3/§12.5: "conecta directamente con la Compuerta 2"); (2) el costo REAL del escenario
 *  elegido (compra local); (3) el costeo estimado del asistente (§1.3.2, "presupuesto, no meta"). */
export async function calcularMargenPrevisto(negocioId: number): Promise<MargenCalculado> {
  const asignacion = await obtenerAsignacion(negocioId);
  const ventaNeta = asignacion?.resumen?.montoNuestro ?? null;

  const origen = await obtenerOrigenCompra(negocioId);
  let costoNeto: number | null = null;
  let fuenteCosto: MargenCalculado['fuenteCosto'] = null;

  if (origen.origen === 'IMPORTACION') {
    const aterrizado = await calcularCostoAterrizado(negocioId);
    if (aterrizado) { costoNeto = aterrizado.totalAterrizado; fuenteCosto = 'costo_aterrizado'; }
  }

  const escenario = await obtenerEscenarioElegido(negocioId);
  let fueraDelEscenario: MargenCalculado['fueraDelEscenario'];
  if (fuenteCosto == null && escenario) {
    costoNeto = Number(escenario.costo_total); fuenteCosto = 'escenario_elegido';
    fueraDelEscenario = await costoFueraDelEscenario(negocioId, escenario).catch(() => []);
    costoNeto += fueraDelEscenario.reduce((s, f) => s + (f.costo ?? 0), 0);
  }
  else if (fuenteCosto == null && asignacion?.resumen?.existeCosteo && asignacion.resumen.montoCosteado != null) {
    costoNeto = asignacion.resumen.montoCosteado; fuenteCosto = 'costeo_estimado';
  }
  const margenPct = (ventaNeta && costoNeto != null && ventaNeta > 0)
    ? Math.round(((ventaNeta - costoNeto) / ventaNeta) * 1000) / 10 : null;
  return { ventaNeta, costoNeto, margenPct, fuenteCosto, ...(fueraDelEscenario?.length ? { fueraDelEscenario } : {}) };
}

export const MARGEN_MINIMO_PCT = 20; // §10.3

/** §10.3 — bajo 20% el sistema avisa, desbloquea, exige motivo y pide autorización expresa. No
 *  bloquea de plano: el motivo es obligatorio SOLO si el margen calculado queda bajo el mínimo. */
export async function proponerAprobacionMargen(
  negocioId: number, motivoSiBajo: string | null, actorId: number, actorNombre: string | null, avisar = true,
): Promise<MargenCalculado> {
  const margen = await calcularMargenPrevisto(negocioId);
  if (margen.margenPct != null && margen.margenPct < MARGEN_MINIMO_PCT && !motivoSiBajo?.trim()) {
    throw new Error(`El margen previsto (${margen.margenPct}%) queda bajo el mínimo de ${MARGEN_MINIMO_PCT}% — requiere motivo y autorización expresa (spec §10.3).`);
  }
  const ahora = ahoraChileSQL();
  await pool.query(
    `INSERT INTO compras_aprobacion (negocio_id, tipo, estado, detalle_json, motivo, propuesto_por, propuesto_por_nombre, propuesto_at, created_at, updated_at)
     VALUES (?, 'MARGEN', 'PENDIENTE', ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE estado='PENDIENTE', detalle_json=VALUES(detalle_json), motivo=VALUES(motivo),
       propuesto_por=VALUES(propuesto_por), propuesto_por_nombre=VALUES(propuesto_por_nombre), propuesto_at=VALUES(propuesto_at),
       resuelto_por=NULL, resuelto_por_nombre=NULL, resuelto_at=NULL, comentario_resolucion=NULL, updated_at=VALUES(updated_at)`,
    [negocioId, JSON.stringify(margen), motivoSiBajo || null, actorId, actorNombre, ahora, ahora, ahora],
  );
  await registrarEvento({
    tipo: 'COMPRAS_APROBACION_MARGEN_PROPUESTA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se propuso la Compuerta 2 (Aprobación de margen) — margen previsto ${margen.margenPct ?? '—'}%${motivoSiBajo ? `: ${motivoSiBajo}` : ''}.`,
    metadata: { negocio_id: negocioId, margen_pct: margen.margenPct },
  });
  if (avisar) await notificarJefesVentas(negocioId, 'COMPRAS_MARGEN_POR_APROBAR',
    `${actorNombre || 'El encargado'} mandó a aprobar el margen (${margen.margenPct ?? '—'}%${motivoSiBajo ? `, bajo el mínimo: ${motivoSiBajo}` : ''}).`,
    { id: actorId, nombre: actorNombre }, null, `/compras/${negocioId}?fase=aprobacion`);
  return margen;
}

/** Cuántos puntos tiene que BAJAR el margen respecto del aprobado para volver a pedir aprobación. Subir no reabre (es buena noticia) y
 *  menos de esto es ruido (redondeos, una OC que cambia unos pesos respecto de la cotización). */
export const BAJA_MARGEN_REABRE_PTS = 2;

/** El margen se aprueba con un costo y después la compra cambia (una OC propia, una OC anulada y rehecha, una cantidad). Antes el margen
 *  aprobado quedaba congelado: 979 se aprobó en 74,6 % sin la vacuolavadora y el real era 48,7 %. Esto se llama después de cada cambio
 *  de OC: si el margen recalculado cae {@link BAJA_MARGEN_REABRE_PTS} puntos o más bajo el aprobado, la compuerta 2 vuelve a PENDIENTE
 *  con el dato nuevo (el jefe de ventas puede aprobarla directo) y se le avisa. Pendiente o rechazada, no se toca. Devuelve si reabrió. */
export async function revisarMargenAprobado(negocioId: number): Promise<boolean> {
  const actual = await leerAprobacion(negocioId, 'MARGEN');
  if (!actual || !String(actual.estado).startsWith('APROBADA')) return false;
  const aprobado = actual.detalle?.margenPct;
  if (aprobado == null) return false;
  const margen = await calcularMargenPrevisto(negocioId);
  if (margen.margenPct == null || margen.margenPct > Number(aprobado) - BAJA_MARGEN_REABRE_PTS) return false;
  const ahora = ahoraChileSQL();
  const motivo = `El costo de la compra cambió después de aprobar: el margen bajó de ${aprobado}% a ${margen.margenPct}%.`;
  const [r] = await pool.query(
    `UPDATE compras_aprobacion
        SET estado = 'PENDIENTE', detalle_json = ?, motivo = ?, propuesto_por = NULL, propuesto_por_nombre = 'Sistema', propuesto_at = ?,
            resuelto_por = NULL, resuelto_por_nombre = NULL, resuelto_at = NULL, comentario_resolucion = NULL, updated_at = ?
      WHERE negocio_id = ? AND tipo = 'MARGEN' AND estado LIKE 'APROBADA%'`,
    [JSON.stringify(margen), motivo, ahora, ahora, negocioId],
  ) as any;
  if (!r?.affectedRows) return false;
  await sincronizarTareaAprobacion(negocioId);
  await registrarEvento({
    tipo: 'COMPRAS_APROBACION_MARGEN_PROPUESTA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId: null, actorNombre: 'Sistema',
    mensaje: `Compuerta 2 (margen) vuelve a aprobación: ${motivo}`,
    metadata: { negocio_id: negocioId, margen_pct: margen.margenPct, margen_aprobado_pct: aprobado, automatico: true },
  });
  await notificarJefesVentas(negocioId, 'COMPRAS_MARGEN_POR_APROBAR',
    `${motivo}${margen.margenPct < MARGEN_MINIMO_PCT ? ` Queda bajo el mínimo de ${MARGEN_MINIMO_PCT}%.` : ''} Revísalo y vuelve a aprobarlo.`,
    { id: 0, nombre: 'Sistema' }, null, `/compras/${negocioId}?fase=aprobacion`);
  return true;
}

const ESTADO_POR_DECISION: Record<DecisionAprobacion, EstadoAprobacion> = {
  APROBAR: 'APROBADA', APROBAR_CON_MODIFICACION: 'APROBADA_CON_MODIFICACION', RECHAZAR: 'RECHAZADA',
};

/** §10.4 — resuelve una compuerta. Sea cual sea el monto, la resuelve el jefe de ventas (verificado
 *  en la capa de API, no acá: acá solo se persiste la decisión). */
export async function resolverAprobacion(
  negocioId: number, tipo: TipoAprobacion, decision: DecisionAprobacion, comentario: string | null,
  actorId: number, actorNombre: string | null, avisar = true,
): Promise<void> {
  // QA 13-nov: una decisión mal escrita («APROBADA») dejaba la compuerta con estado vacío y trabada.
  if (!['APROBAR', 'APROBAR_CON_MODIFICACION', 'RECHAZAR'].includes(decision)) throw new Error('Decisión inválida.');
  if (!['COMPRA', 'MARGEN'].includes(tipo)) throw new Error('Compuerta inválida.');
  if (decision === 'RECHAZAR' && !comentario?.trim()) throw new Error('Rechazar requiere comentario (spec §10.4).');
  if (decision === 'APROBAR_CON_MODIFICACION' && !comentario?.trim()) throw new Error('Aprobar con cambios requiere escribir qué hay que ajustar: el encargado recibe ese texto.');

  // BUG REAL (11-sep-2026, reportado por el usuario contra el negocio 717): §10.5 dice "todo cambio
  // posterior a una aprobación la invalida", pero `invalidarAprobacionesCompras` (compras.ts) solo
  // cambia el estado a PENDIENTE — nunca toca `detalle_json`. Si alguien aprueba directo sin volver
  // a apretar "Proponer para aprobación", queda aprobado el snapshot de ANTES del cambio. Caso real:
  // se aprobó "MAS_RAPIDO $39.240.360" cuando el escenario elegido YA era "MINIMO_PRECIO
  // $34.662.844" — la pantalla mostraba el presupuesto correcto (se calcula en vivo) junto a una
  // Compuerta 1 "Aprobada" con el número viejo, inconsistente entre sí. Se compara SOLO al aprobar
  // (rechazar una propuesta vieja no tiene este riesgo — nadie compra nada).
  if (decision !== 'RECHAZAR') {
    const actual = await leerAprobacion(negocioId, tipo);
    if (actual?.detalle) {
      if (tipo === 'COMPRA') {
        const escenarioActual = await obtenerEscenarioElegido(negocioId);
        const cambioTipo = escenarioActual?.tipo !== actual.detalle.escenarioTipo;
        const cambioCosto = !escenarioActual || Math.abs(Number(escenarioActual.costo_total) - Number(actual.detalle.costoTotal)) > 1;
        if (!escenarioActual || cambioTipo || cambioCosto) {
          throw new Error('El escenario elegido cambió desde que se propuso esta compuerta — vuelve a "Proponer para aprobación" con los datos actuales antes de aprobar.');
        }
      } else if (tipo === 'MARGEN') {
        const margenActual = await calcularMargenPrevisto(negocioId);
        const pctGuardado = actual.detalle.margenPct;
        const cambioMargen = pctGuardado == null ? margenActual.margenPct != null
          : (margenActual.margenPct == null || Math.abs(margenActual.margenPct - pctGuardado) > 0.1);
        if (cambioMargen) {
          throw new Error('El margen previsto cambió desde que se propuso esta compuerta — vuelve a "Proponer para aprobación" con el dato actual antes de aprobar.');
        }
      }
    }
  }

  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `UPDATE compras_aprobacion
        SET estado = ?, resuelto_por = ?, resuelto_por_nombre = ?, resuelto_at = ?, comentario_resolucion = ?, updated_at = ?
      WHERE negocio_id = ? AND tipo = ? AND estado = 'PENDIENTE'`,
    [ESTADO_POR_DECISION[decision], actorId, actorNombre, ahora, comentario || null, ahora, negocioId, tipo],
  ) as any;
  if (!r?.affectedRows) throw new Error('No hay una propuesta pendiente de esta compuerta (puede que ya se haya resuelto o invalidado).');
  await registrarEvento({
    tipo: `COMPRAS_APROBACION_${tipo}_${ESTADO_POR_DECISION[decision]}`, licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Compuerta ${tipo === 'COMPRA' ? '1 (Compra)' : '2 (Margen)'}: ${decision.replace(/_/g, ' ').toLowerCase()}${comentario ? ` — ${comentario}` : ''}.`,
    metadata: { negocio_id: negocioId, tipo, decision },
  });
  await sincronizarTareaAprobacion(negocioId, { id: actorId, nombre: actorNombre });
  if (avisar) await avisarDecision(negocioId, [tipo], decision, comentario, { id: actorId, nombre: actorNombre });
}

/** Un solo aviso al encargado por lo que se decidió, sea una compuerta o las dos juntas. */
async function avisarDecision(
  negocioId: number, tipos: TipoAprobacion[], decision: DecisionAprobacion, comentario: string | null,
  actor: { id: number; nombre: string | null },
): Promise<void> {
  const tipo = tipos[0];
  const que = tipos.length > 1 ? 'la compra y el margen' : tipo === 'COMPRA' ? 'la compra' : 'el margen';
  const actorNombre = actor.nombre;
  // Campana + aviso central + correo (con el enlace a donde corregir). Aprobar a secas también avisa: el encargado necesita saber que puede seguir.
  if (decision === 'RECHAZAR') {
    if (tipos.includes('COMPRA')) {
      // La propuesta había pisado los costos reales manuales con los cotizados: al rechazarla vuelven a lo anotado antes. No crítico.
      await leerAprobacion(negocioId, 'COMPRA').then(a => {
        const previos = (a?.detalle as any)?.costosRealesPrevios;
        return Array.isArray(previos) && previos.length
          ? import('@/app/lib/compras-compra-a-costeo').then(m => m.restaurarCostosRealesPrevios(negocioId, previos, actor))
          : 0;
      }).catch(e => console.error('[compras-aprobaciones] no se pudieron restaurar los costos reales (no crítico):', String(e).slice(0, 150)));
    }
    await notificarEncargadosCompras(negocioId, `COMPRAS_APROB_${tipo}_RECHAZADA`,
      `${actorNombre || 'El jefe de ventas'} rechazó ${que}. Motivo: ${comentario!.trim()} — corrígelo y vuelve a enviarlo a aprobación.`, actor,
      { resultado: 'RECHAZADA', que, comentario: comentario!.trim() });
  } else if (decision === 'APROBAR_CON_MODIFICACION') {
    await notificarEncargadosCompras(negocioId, `COMPRAS_APROB_${tipo}_CAMBIOS`,
      `${actorNombre || 'El jefe de ventas'} aprobó ${que} con cambios. Hay que ajustar: ${comentario!.trim()}`, actor,
      { resultado: 'APROBADA_CON_CAMBIOS', que, comentario: comentario!.trim() });
  } else {
    await notificarEncargadosCompras(negocioId, `COMPRAS_APROB_${tipo}_APROBADA`,
      `${actorNombre || 'El jefe de ventas'} aprobó ${que}.${comentario?.trim() ? ` Comentario: ${comentario.trim()}` : ''} Puedes seguir con el siguiente paso.`, actor,
      { resultado: 'APROBADA', que, comentario: comentario?.trim() || null });
    // Sin el proyecto de Obuma vinculado no se pueden emitir órdenes de compra (dueño, 30-nov-2026): se avisa apenas se aprueba.
    const { obtenerReparto } = await import('@/app/lib/compras-reparto');
    if (!(await obtenerReparto(negocioId).catch(() => null))?.carpetaProyectoCreadaAt)
      await notificarEncargadosCompras(negocioId, 'COMPRAS_FALTA_PROYECTO_OBUMA',
        'Falta vincular el proyecto de Obuma de esta licitación: sin él no se pueden emitir las órdenes de compra. Si todavía no existe, créalo en Obuma y vincúlalo en «Compra y logística».',
        actor, undefined, `/compras/${negocioId}?fase=compra`);
  }
}

const NOMBRE_COMPUERTA: Record<TipoAprobacion, string> = { COMPRA: 'la compra', MARGEN: 'el margen' };

/** Corre la acción compuerta por compuerta y avisa UNA vez por las que quedaron hechas, aunque la segunda falle. */
async function enVarias(
  tipos: TipoAprobacion[], accion: (t: TipoAprobacion) => Promise<unknown>, avisar: (hechas: TipoAprobacion[]) => Promise<void>,
): Promise<void> {
  const hechas: TipoAprobacion[] = [];
  try {
    for (const t of tipos) { await accion(t); hechas.push(t); }
  } catch (e: any) {
    if (hechas.length) throw new Error(`Solo quedó hecho: ${NOMBRE_COMPUERTA[hechas[0]]}. ${e?.message ?? ''}`);
    throw e;
  } finally {
    if (hechas.length) await avisar(hechas);
  }
}

export async function proponerAprobaciones(
  negocioId: number, tipos: TipoAprobacion[], motivo: string | null, actorId: number, actorNombre: string | null, esAdmin = false,
): Promise<void> {
  const juntas = tipos.length > 1;
  let margen: MargenCalculado | null = null;
  await enVarias(tipos, async t => {
    if (t === 'COMPRA') await proponerAprobacionCompra(negocioId, actorId, actorNombre, motivo, !juntas, esAdmin);
    else margen = await proponerAprobacionMargen(negocioId, motivo, actorId, actorNombre, !juntas);
  }, async hechas => {
    if (!juntas) return;
    const pct = (margen as MargenCalculado | null)?.margenPct;
    const compra = hechas.includes('COMPRA') ? await obtenerEscenarioElegido(negocioId) : null;
    const partes = [
      compra ? `la compra (${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(Number(compra.costo_total))})` : null,
      hechas.includes('MARGEN') ? `el margen (${pct ?? '—'}%)` : null,
    ].filter(Boolean).join(' y ');
    await notificarJefesVentas(negocioId, hechas.includes('COMPRA') ? 'COMPRAS_COMPRA_POR_APROBAR' : 'COMPRAS_MARGEN_POR_APROBAR',
      `${actorNombre || 'El encargado'} mandó a aprobar ${partes}.${motivo ? ` Motivo: ${motivo}` : ''}`,
      { id: actorId, nombre: actorNombre }, null, `/compras/${negocioId}?fase=aprobacion`);
  });
}

export async function resolverAprobaciones(
  negocioId: number, tipos: TipoAprobacion[], decision: DecisionAprobacion, comentario: string | null,
  actorId: number, actorNombre: string | null,
): Promise<void> {
  await enVarias(tipos,
    t => resolverAprobacion(negocioId, t, decision, comentario, actorId, actorNombre, false),
    hechas => avisarDecision(negocioId, hechas, decision, comentario, { id: actorId, nombre: actorNombre }));
}

/** Deshace una compuerta ya resuelta (aprobada, con modificación o rechazada): vuelve a PENDIENTE y deja constancia. El permiso se verifica en la API. */
export async function deshacerAprobacion(negocioId: number, tipo: TipoAprobacion, motivo: string | null, actorId: number, actorNombre: string | null): Promise<void> {
  const ahora = ahoraChileSQL();
  const [prev] = await pool.query(`SELECT estado FROM compras_aprobacion WHERE negocio_id = ? AND tipo = ?`, [negocioId, tipo]) as any;
  const estadoPrevio = (prev as any[])[0]?.estado as EstadoAprobacion | undefined;
  const [r] = await pool.query(
    `UPDATE compras_aprobacion
        SET estado = 'PENDIENTE', resuelto_por = NULL, resuelto_por_nombre = NULL, resuelto_at = NULL, comentario_resolucion = NULL, updated_at = ?
      WHERE negocio_id = ? AND tipo = ? AND estado <> 'PENDIENTE'`,
    [ahora, negocioId, tipo],
  ) as any;
  if (!r?.affectedRows) throw new Error('Esta compuerta no tiene una decisión que deshacer.');
  await sincronizarTareaAprobacion(negocioId);
  await registrarEvento({
    tipo: `COMPRAS_APROBACION_${tipo}_DESHECHA`, licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Compuerta ${tipo === 'COMPRA' ? '1 (Compra)' : '2 (Margen)'}: se deshizo la decisión (${(estadoPrevio || '').replace(/_/g, ' ').toLowerCase()}) y volvió a pendiente${motivo ? ` — ${motivo}` : ''}.`,
    metadata: { negocio_id: negocioId, tipo, estado_previo: estadoPrevio ?? null },
  });
}

/** El encargado se arrepiente de lo que mandó al jefe de ventas: mientras siga PENDIENTE (nadie decidió), la propuesta se retira y la
 *  compuerta vuelve a «sin enviar». El escenario elegido no se toca; los costos reales que la propuesta había pisado vuelven a lo anotado
 *  antes (igual que al rechazarla). Una ya resuelta se deshace con «Deshacer esta decisión» (jefe/admin). */
export async function retirarAprobacion(negocioId: number, tipo: TipoAprobacion, actorId: number, actorNombre: string | null): Promise<void> {
  if (!['COMPRA', 'MARGEN'].includes(tipo)) throw new Error('Compuerta inválida.');
  const actual = await leerAprobacion(negocioId, tipo);
  if (!actual || actual.estado !== 'PENDIENTE') throw new Error('Solo se puede retirar una propuesta que sigue pendiente (puede que el jefe de ventas ya la haya resuelto).');
  const [r] = await pool.query(`DELETE FROM compras_aprobacion WHERE negocio_id = ? AND tipo = ? AND estado = 'PENDIENTE'`, [negocioId, tipo]) as any;
  if (!r?.affectedRows) throw new Error('Esta propuesta ya fue resuelta: no se puede retirar.');
  if (tipo === 'COMPRA') {
    const previos = (actual.detalle as any)?.costosRealesPrevios;
    if (Array.isArray(previos) && previos.length)
      await import('@/app/lib/compras-compra-a-costeo').then(m => m.restaurarCostosRealesPrevios(negocioId, previos, { id: actorId, nombre: actorNombre }))
        .catch(e => console.error('[compras-aprobaciones] no se pudieron restaurar los costos reales al retirar (no crítico):', String(e).slice(0, 150)));
  }
  await sincronizarTareaAprobacion(negocioId, { id: actorId, nombre: actorNombre }).catch(() => {});
  await registrarEvento({
    tipo: `COMPRAS_APROBACION_${tipo}_RETIRADA`, licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Compuerta ${tipo === 'COMPRA' ? '1 (Compra)' : '2 (Margen)'}: ${actorNombre || 'el encargado'} retiró la propuesta que estaba pendiente.`,
    metadata: { negocio_id: negocioId, tipo },
  });
}

// ── SKU (§7) ─────────────────────────────────────────────────────────────────────────────────────
export interface Sku {
  id: number; productoId: number; skuPropio: string; skuProveedor: string | null;
  proveedorNombre: string | null; marca: string | null; modelo: string | null;
  verificadoObuma: boolean; obumaProductoId: string | null; obumaCodigoComercial: string | null;
  creadoPorNombre: string | null; createdAt: string;
  /** Para la tabla de SKU creados: lo que cuesta (escenario o compra rápida) y a cuánto se vende, ambos netos por unidad. */
  productoDescripcion?: string | null; costoNeto?: number | null; ventaNeta?: number | null;
}

export async function listarSkus(negocioId: number): Promise<Sku[]> {
  const [rows] = await pool.query(
    `SELECT id, producto_id, sku_propio, sku_proveedor, proveedor_nombre, marca, modelo,
            verificado_obuma, obuma_producto_id, obuma_codigo_comercial, creado_por_nombre, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
       FROM compras_sku WHERE negocio_id = ?`,
    [negocioId],
  ) as any;
  const skus: Sku[] = (rows as any[]).map(r => ({
    id: r.id, productoId: r.producto_id, skuPropio: r.sku_propio, skuProveedor: r.sku_proveedor,
    proveedorNombre: r.proveedor_nombre, marca: r.marca, modelo: r.modelo,
    verificadoObuma: !!r.verificado_obuma, obumaProductoId: r.obuma_producto_id,
    obumaCodigoComercial: r.obuma_codigo_comercial,
    creadoPorNombre: r.creado_por_nombre, createdAt: r.created_at,
  }));
  // Detalle para la tabla (no bloquea: si algo falla, la fila sale sin costo ni venta).
  if (skus.length > 0) {
    const [productos, costoDe] = await Promise.all([
      listarProductosCompra(negocioId).catch(() => []),
      costosEscenarioPorProducto(negocioId).catch(() => () => null),
    ]);
    for (const sku of skus) {
      const prod = productos.find(x => x.id === sku.productoId);
      sku.productoDescripcion = prod?.descripcion ?? null;
      sku.ventaNeta = prod?.montoUnitario ?? null;
      sku.costoNeto = costoDe(sku.productoId)?.costoUnitario ?? null;
    }
  }
  return skus;
}

/** Deshace un SKU SOLO en Licitank (el producto creado en Obuma NO se borra: eso se hace en Obuma). Se niega si el producto ya está en una OC emitida. */
export async function eliminarSkuLocal(negocioId: number, skuId: number, actorId: number, actorNombre: string | null): Promise<{ obumaProductoId: string | null; skuPropio: string }> {
  const [[sku]]: any = await pool.query(`SELECT id, producto_id, sku_propio, obuma_producto_id FROM compras_sku WHERE id = ? AND negocio_id = ?`, [skuId, negocioId]);
  if (!sku) throw new Error('Ese SKU no existe en este negocio.');
  // Una OC que en Obuma quedó ANULADA ya no amarra el SKU (979, 05-nov-2026: la 4038 de General Trade se anuló y no dejaba deshacer el SKU).
  const [ocs]: any = await pool.query(
    `SELECT o.items_json, o.obuma_folio FROM compras_orden_compra_obuma o
       LEFT JOIN obuma_compras c ON c.compra_oc_id = o.obuma_compra_oc_id
      WHERE o.negocio_id = ? AND (c.estado IS NULL OR UPPER(c.estado) NOT LIKE '%ANULAD%')`, [negocioId]);
  const enOc = (ocs as any[]).find(o => { try { return (JSON.parse(o.items_json) as any[]).some(it => it.productoId === sku.producto_id); } catch { return false; } });
  if (enOc) throw new Error(`Este producto está en la orden de compra ${enOc.obuma_folio ? `${enOc.obuma_folio} ` : ''}de Obuma, que sigue vigente: no se puede deshacer su SKU. Si la anulaste recién en Obuma, espera a que se sincronice y vuelve a intentarlo.`);
  await pool.query(`DELETE FROM compras_sku WHERE id = ? AND negocio_id = ?`, [skuId, negocioId]);
  await registrarEvento({
    tipo: 'COMPRAS_SKU_DESHECHO', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se deshizo el SKU ${sku.sku_propio} en Licitank${sku.obuma_producto_id ? ' (el producto sigue creado en Obuma)' : ''}.`,
    metadata: { negocio_id: negocioId, producto_id: sku.producto_id, sku_propio: sku.sku_propio, obuma_producto_id: sku.obuma_producto_id ?? null },
  });
  return { obumaProductoId: sku.obuma_producto_id ?? null, skuPropio: sku.sku_propio };
}

export interface DatosSku {
  skuPropio: string; skuProveedor?: string | null; proveedorNombre?: string | null; marca?: string | null; modelo?: string | null;
  // §7.4 — homologación de códigos: el ID del producto en OBUMA, cuando ya se sabe cuál es a mano.
  obumaProductoId?: string | null;
  // Crear el producto DE VERDAD en Obuma (§7, activado 10-sep-2026, escritura real contra el ERP
  // de producción) — requiere elegir la subcategoría real (bajo "Mercado Publico", ver obuma.ts).
  // Si viene true, `obumaProductoId`/`obumaCodigoComercial` los llena el propio Obuma, no se piden.
  crearEnObuma?: boolean; obumaSubcategoriaId?: string | null; obumaCategoriaId?: string | null;
  // El nombre que se manda a Obuma como `producto_nombre` — SIEMPRE lo que se está COTIZANDO/
  // COMPRANDO (armado en el formulario a partir de Tipo/Atributo/Medida/Marca, mismo patrón que ya
  // usaba grupoica-intranet para este mismo Obuma), NUNCA la descripción de la línea de la
  // licitación (regla dura §7.3: "el SKU se nombra por lo que compramos, nunca por lo que el
  // cliente nos pidió"). Obligatorio cuando `crearEnObuma` es true.
  nombreObuma?: string | null;
  // Descripción del producto que escribe el encargado de compras (opcional): va como `producto_descripcion` en Obuma
  // y de ahí pasa a las líneas de las órdenes de compra. Nunca se rellena sola con la descripción de la licitación.
  descripcionObuma?: string | null;
  // El costo que el usuario vio en pantalla al confirmar (viene del mismo endpoint de preview que
  // usa la UI). Si al momento de crear el costo real del escenario ya cambió, crearSku rechaza en
  // vez de mandar a Obuma un número que el usuario nunca llegó a confirmar.
  costoEsperado?: number | null;
  // Costo neto por unidad escrito a mano (05-nov-2026, pedido del dueño): SOLO vale si el producto no está en ningún escenario de compra
  // (no se cotizó). Si hay escenario, manda el escenario y esto se rechaza para que el usuario vuelva a revisar.
  costoManual?: number | null;
  // Lo que se manda a Obuma además del costo (14-oct-2026, mismo formulario que usa el usuario en su otra app):
  // precio de venta neto (viene del costeo/acta y se puede corregir a mano) y las cuatro opciones del producto.
  precioVentaNeto?: number | null;
  paraVenta?: boolean; paraCompra?: boolean; inventariable?: boolean; venderEnWeb?: boolean;
  // El usuario confirmó que dos productos del negocio SÍ son el mismo artículo (mismo producto de Obuma o mismo SKU).
  permitirRepetido?: boolean;
}

/** Error con código para que la pantalla pida confirmación y reintente con `permitirRepetido`. */
export class SkuRepetidoError extends Error { readonly codigo = 'SKU_REPETIDO'; }

export interface CostoEscenarioProducto { costoUnitario: number; escenarioTipo: string; proveedorNombre: string | null }

/** El costo real de un producto puntual, según el escenario YA elegido (nunca se inventa un costo
 *  aparte para Obuma — mismo criterio que calcularMargenPrevisto: una sola fuente, el escenario
 *  elegido). Se usa DOS VECES con la misma lógica: acá en crearSku (lo que de verdad se manda) y en
 *  el preview que ve el usuario ANTES de confirmar — así nunca pueden divergir uno del otro. */
export async function costoEscenarioParaProducto(negocioId: number, productoId: number): Promise<CostoEscenarioProducto | null> {
  return (await costosEscenarioPorProducto(negocioId))(productoId);
}

/** Lo mismo que costoEscenarioParaProducto, leyendo escenario y compras rápidas UNA vez para muchos productos
 *  (listarSkus lo pedía por cada SKU en serie: 21 SKU de la 1191 = ~4,5 s, 22-oct-2026). */
export async function costosEscenarioPorProducto(negocioId: number): Promise<(productoId: number) => CostoEscenarioProducto | null> {
  const [escenario, { compras }] = await Promise.all([
    obtenerEscenarioElegido(negocioId),
    listarComprasRapidas(negocioId).catch(() => ({ compras: [] as CompraRapida[] })),
  ]);
  let detalle: any = null;
  if (escenario) { try { detalle = typeof escenario.detalle_json === 'string' ? JSON.parse(escenario.detalle_json) : escenario.detalle_json; } catch { /* detalle inválido, se trata como vacío */ } }
  return (productoId: number) => {
    const item = escenario ? (detalle?.porProducto || []).find((p: any) => p.productoId === productoId) : null;
    if (escenario && item?.precioUnitario != null) return { costoUnitario: Number(item.precioUnitario), escenarioTipo: escenario.tipo, proveedorNombre: item.proveedor || null };
    // Compra rápida aprobada por el jefe de ventas (compra en tienda, sin escenario): el costo es el precio neto que se aprobó.
    const rapida = compras.find(c => c.productoId === productoId && c.estado === 'APROBADA' && c.precioUnitario != null);
    return rapida ? { costoUnitario: Number(rapida.precioUnitario), escenarioTipo: 'COMPRA_RAPIDA', proveedorNombre: rapida.proveedorNombre } : null;
  };
}

export interface SugerenciaSkuProducto {
  proveedorNombre: string | null; descripcionLibre: string | null;
  archivoUrl: string | null; archivoNombre: string | null;
  // Campos leídos del documento para ESTE producto (25-sep-2026). Cada uno solo viene si aparece
  // literal en el texto de la cotización; la UI los prellena en campos vacíos y quedan editables.
  marca: string | null; modelo: string | null; skuProveedor: string | null;
  tipo: string | null; atributo: string | null; medida: string | null;
  /** Por qué Marca/Modelo quedaron vacíos (null si se leyeron). */
  motivo?: string | null;
}

/** El OCR deja basura de imágenes ("![](page=0,bbox=[...])") y marcas de encabezado markdown. */
function limpiarTextoOcr(t: string | null): string {
  return (t || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/^#{1,6}\s*/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

const SYS_SKU_DESDE_COTIZACION = `Lees una cotización de proveedor (texto transcrito) y un producto que la empresa necesita comprar. Identifica QUÉ línea de la cotización corresponde a ese producto y extrae SOLO lo que aparezca literal en el texto:
- tipo: qué es el producto en 1-3 palabras (ej. "Luminancímetro", "Notebook").
- marca: la marca del fabricante, si figura.
- modelo: el código/nombre de modelo, si figura.
- skuProveedor: el código/referencia/part number del proveedor para esa línea, si figura.
- atributo: una característica distintiva corta (ej. "Sumergible", "Core i5"), si figura.
- medida: la medida o capacidad principal del producto tal como está escrita (ej. "215 x 96 cm", "1,5 L", "500 W"), si figura.
Si un dato no está con certeza, usa null — NUNCA inventes ni deduzcas. Responde SOLO JSON: {"tipo":<string|null>,"marca":<string|null>,"modelo":<string|null>,"skuProveedor":<string|null>,"atributo":<string|null>,"medida":<string|null>}`;

async function extraerCamposSku(texto: string, descripcionProducto: string, lineas: string[] = []) {
  const vacio = { marca: null, modelo: null, skuProveedor: null, tipo: null, atributo: null, medida: null };
  if (texto.length < 20) return vacio;
  try {
    const completion: any = await crearChatIA({
      messages: [
        { role: 'system', content: SYS_SKU_DESDE_COTIZACION },
        { role: 'user', content: `PRODUCTO A COMPRAR: ${descripcionProducto}\n\n${lineas.length ? `LÍNEA DE LA COTIZACIÓN ASIGNADA A ESTE PRODUCTO (los datos salen de esta línea y de su detalle):\n${lineas.join('\n')}\n\n` : ''}COTIZACIÓN:\n${texto.slice(0, 12_000)}` },
      ],
      temperature: 0, stream: false, max_tokens: 360, response_format: { type: 'json_object' },
    }, { timeoutMs: 30_000, modeloPreferido: 'glm-4.7', soloGlm: true });
    const p: any = parseJsonIA(String(completion.choices?.[0]?.message?.content ?? '')) || {};
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');
    const textoN = norm(texto);
    // Guardarraíl: marca/modelo/SKU deben estar literales en el documento (no se manda a Obuma
    // algo que la IA "dedujo"). Tipo/atributo son descriptivos, se aceptan tal cual.
    const literal = (v: unknown) => (typeof v === 'string' && v.trim() && textoN.includes(norm(v.trim())) ? v.trim() : null);
    const libre = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : null);
    // La medida se compara sin espacios ni signos ("215x96 cm" = "215 x 96 cm") y debe tener algún número.
    const soloAlfanum = (s: string) => s.toLowerCase().replace(/[^a-z0-9áéíóúñ]/g, '');
    const medida = (v: unknown) => (typeof v === 'string' && /\d/.test(v) && soloAlfanum(texto).includes(soloAlfanum(v)) ? v.trim().slice(0, 60) : null);
    // La característica también sale del documento, palabra por palabra (la IA escribió «Esmerillada» donde decía «ESMALTADA»).
    const escrita = (v: unknown) => (typeof v === 'string' && v.trim() && normalizar(v).split(/[^a-z0-9]+/).every(w => normalizar(texto).includes(w)) ? libre(v) : null);
    return { marca: literal(p.marca), modelo: literal(p.modelo), skuProveedor: literal(p.skuProveedor), tipo: libre(p.tipo), atributo: escrita(p.atributo), medida: medida(p.medida) };
  } catch (e) {
    console.error('[compras-aprobaciones] extracción de campos SKU falló:', String(e).slice(0, 200));
    return vacio;
  }
}

/** Pedido explícito del usuario (15-sep-2026): al crear el SKU, en vez de retipear a mano lo que
 *  ya se leyó de la cotización (proveedor, texto del documento con marca/modelo), se lo muestra
 *  como SUGERENCIA — nunca autocompleta Marca/Modelo solo (no son campos que el documento entregue
 *  ya separados, adivinarlos sería inventar un dato que después se manda tal cual a Obuma), pero
 *  ahorra tener que volver a abrir el PDF para copiar el nombre exacto del proveedor.
 *  Prioridad: la cotización del proveedor que el escenario elegido usó para ESTE producto (la que
 *  de verdad se está comprando); si no hay escenario elegido todavía, la primera cotización que
 *  tenga este producto asignado (§8.7) — más vale una referencia que ninguna. */
export async function sugerenciaSkuParaProducto(negocioId: number, productoId: number): Promise<SugerenciaSkuProducto | null> {
  const costo = await costoEscenarioParaProducto(negocioId, productoId).catch(() => null);

  const [rows] = await pool.query(
    `SELECT c.proveedor_nombre, c.descripcion_libre, c.texto_documento, c.archivo_url, c.archivo_nombre, ci.precio_base
       FROM compras_cotizacion_item ci
       JOIN compras_cotizacion c ON c.id = ci.cotizacion_id
      WHERE ci.producto_id = ? AND c.negocio_id = ?
      ORDER BY (c.proveedor_nombre = ?) DESC, c.created_at DESC
      LIMIT 1`,
    [productoId, negocioId, costo?.proveedorNombre || ''],
  ) as any;
  const r = (rows as any[])[0];
  const vacio = { marca: null, modelo: null, skuProveedor: null, tipo: null, atributo: null, medida: null };
  if (!r) {
    // Sin cotización asignada al producto: el escenario elegido igual sabe el proveedor.
    if (!costo?.proveedorNombre) return null;
    return {
      proveedorNombre: costo.proveedorNombre, descripcionLibre: null, archivoUrl: null, archivoNombre: null, ...vacio,
      motivo: 'Este producto no tiene una cotización asignada (Costeo y Auditoría → Cotizaciones), así que no hay documento del que leer Marca/Modelo. Solo se prellenó el proveedor del escenario elegido.',
    };
  }
  const textoLimpio = limpiarTextoOcr(r.texto_documento) || limpiarTextoOcr(r.descripcion_libre);
  const producto = (await listarProductosCompra(negocioId)).find(p => p.id === productoId);
  // La línea de ESTE producto se reconoce por su precio base: así no se leen los datos de otra, aunque la cotización sea larga.
  const lineas = laQueCalza(lineasCotizadas(r.descripcion_libre, r.precio_base == null ? null : Number(r.precio_base)), producto?.descripcion || '');
  const campos = await extraerCamposSku(textoLimpio, producto?.descripcion || '', lineas);
  const motivo = textoLimpio.length < 20
    ? 'La cotización no tiene texto legible (¿PDF escaneado sin OCR?), no se pudo leer Marca/Modelo — escríbelos a mano.'
    : (!campos.marca && !campos.modelo)
      ? 'Se leyó la cotización pero Marca/Modelo no aparecen literales en el texto (o la IA no respondió) — escríbelos a mano.'
      : null;
  return {
    proveedorNombre: r.proveedor_nombre || costo?.proveedorNombre || null, descripcionLibre: limpiarTextoOcr(r.descripcion_libre) || null,
    archivoUrl: r.archivo_url || null, archivoNombre: r.archivo_nombre || null, ...campos, motivo,
  };
}

/** §7.1 — se crea DESPUÉS de aprobada la compra: "debe describir lo que efectivamente se va a
 *  comprar, y eso solo se sabe cuando la compra está definida". §7.3 — regla dura de nomenclatura:
 *  el SKU se nombra por lo que SE COMPRA, nunca por lo que pidió el cliente (no se valida en código
 *  porque es una decisión de redacción humana, pero queda documentado en el formulario).
 *
 *  El usuario debe poder VER el costo exacto que se va a mandar a Obuma antes de que se mande de
 *  verdad — el escenario puede haberse editado después de armar el formulario, así que `datos`
 *  trae `costoEsperado` (lo último que el usuario vio en pantalla) y si no coincide con el costo
 *  real leído ACÁ, se rechaza: mejor que el usuario vuelva a confirmar con el número correcto que
 *  mandar un costo que ya cambió sin que se diera cuenta. */
export async function crearSku(...args: Parameters<typeof registrarSku>): Promise<number> {
  if (!args[2].crearEnObuma) return registrarSku(...args);
  // De a uno por empresa: dos creaciones a la vez pedían el MISMO código y un producto quedaba enlazado al SKU de otro.
  return conCandado(`sku-obuma-${CLIENTE_ICA}`, 'Otra persona está creando SKU en este momento. Vuelve a intentar en unos segundos.', () => registrarSku(...args), 30);
}

async function registrarSku(negocioId: number, productoId: number, datos: DatosSku, actorId: number, actorNombre: string | null): Promise<number> {
  // Modo pruebas sobre la base real: no se guarda ningún SKU. Con OBUMA_SIMULAR=1 (copia local) se guarda uno simulado.
  if (enModoPruebas() && process.env.OBUMA_SIMULAR !== '1') throw new Error('Modo pruebas: puedes revisar y editar, pero no se crea ningún SKU.');
  const aprobacionCompra = await leerAprobacion(negocioId, 'COMPRA');
  if (!aprobacionCompra || !['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(aprobacionCompra.estado)) {
    // EXCEPCIÓN (compra rápida, migration-151): un producto con compra rápida aprobada por el jefe de ventas salta la Compuerta 1.
    // EXCEPCIÓN (por cotización, 3-dic): el jefe de ventas aprobó ese producto uno a uno.
    const aprobadoSolo = (await listarAprobacionesLinea(negocioId)).lineas.some(l => l.productoId === productoId && l.estado === 'APROBADA');
    if (!aprobadoSolo && !(await productosConCompraRapidaAprobada(negocioId)).has(productoId)) {
      throw new Error('El SKU se crea después de aprobada la compra (o el producto) por el jefe de ventas — spec §7.1 — o con la compra rápida de ese producto aprobada.');
    }
  }
  const productos = await listarProductosCompra(negocioId);
  const producto = productos.find(p => p.id === productoId);
  if (!producto) throw new Error('El producto no pertenece a este negocio.');
  // Licitank y Obuma son de la misma empresa (pedido explícito del usuario, 10-sep-2026): cuando el
  // producto se crea de verdad en Obuma, el código que Obuma asigna ES el identificador — no tiene
  // sentido inventar un SKU propio aparte y mantener dos códigos para lo mismo. El campo manual
  // solo se exige cuando NO se crea en Obuma (ej. referencia puramente interna, o se homologa a
  // mano con un `obumaProductoId` ya conocido más abajo).
  if (!datos.crearEnObuma && !datos.skuPropio?.trim()) throw new Error('Falta el SKU propio.');

  let obumaProductoId = datos.obumaProductoId?.trim() || null;
  let obumaCodigoComercial: string | null = null;
  let verificadoObuma = !!obumaProductoId;
  let costoManualUsado: number | null = null;

  if (datos.crearEnObuma) {
    // QA 13-nov: pedirlo de nuevo (doble clic, reintento) creaba OTRO producto en Obuma y el primero quedaba huérfano (#415).
    const [ya] = await pool.query(
      `SELECT sku_propio, obuma_producto_id FROM compras_sku WHERE negocio_id = ? AND producto_id = ? AND obuma_producto_id IS NOT NULL LIMIT 1`,
      [negocioId, productoId],
    ) as any;
    if ((ya as any[])[0]) throw new Error(`Este producto ya tiene el SKU ${(ya as any[])[0].sku_propio} creado en Obuma: no se crea otro. Si ese producto ya no existe en Obuma, usa «Verificar en Obuma» para limpiar el vínculo.`);
    if (!datos.obumaSubcategoriaId?.trim()) throw new Error('Falta elegir la categoría y la subcategoría de Obuma para crear el producto.');
    if (!datos.nombreObuma?.trim()) throw new Error('Falta el nombre del producto (Tipo/Atributo/Medida/Marca) — es lo que se está cotizando, no la línea de la licitación.');

    const costo = await costoEscenarioParaProducto(negocioId, productoId);
    const costoManual = datos.costoManual != null && Number.isFinite(Number(datos.costoManual)) && Number(datos.costoManual) > 0 ? Math.round(Number(datos.costoManual)) : null;
    if (!costo && costoManual == null) throw new Error('Falta el precio de costo: este producto no está en el escenario de compra; escríbelo a mano.');
    if (costo && costoManual != null && datos.costoEsperado == null) {
      throw new Error(`Este producto ya tiene costo en el escenario de compra (${Math.round(costo.costoUnitario).toLocaleString('es-CL')}): vuelve a abrir el formulario para usar ese costo.`);
    }
    if (costo && datos.costoEsperado != null && Math.round(datos.costoEsperado) !== Math.round(costo.costoUnitario)) {
      throw new Error(`El costo del escenario cambió desde que se abrió el formulario (ahora es ${Math.round(costo.costoUnitario).toLocaleString('es-CL')}, no ${Math.round(datos.costoEsperado).toLocaleString('es-CL')}) — vuelve a revisar antes de crear en Obuma.`);
    }

    // Categoría elegida (por defecto «Mercado Publico»): la subcategoría tiene que pertenecer a ella.
    let categoriaId: string | undefined;
    if (datos.obumaCategoriaId?.trim() && datos.obumaCategoriaId.trim() !== OBUMA_CATEGORIA_MERCADO_PUBLICO) {
      const subs = (await listarSubcategoriasProductos()).data || [];
      const sub = subs.find(x => String(x.producto_subcategoria_id) === datos.obumaSubcategoriaId!.trim());
      if (!sub || String(sub.rel_producto_categoria_id) !== datos.obumaCategoriaId.trim()) throw new Error('La subcategoría elegida no pertenece a esa categoría de Obuma.');
      categoriaId = datos.obumaCategoriaId.trim();
    }
    const nombreObuma = datos.nombreObuma.trim();
    // Última barrera contra duplicados, venga de donde venga la creación: si en Obuma ya hay uno con este nombre, se usa ese.
    const nombreFinal = claveNombre(textoSeguroObuma(nombreObuma).slice(0, 200));
    const mismo = (await catalogoObumaCompleto(true)).find(p => claveNombre(String(p.producto_nombre || '')) === nombreFinal);
    if (mismo) throw new Error(`Ya existe en Obuma con ese nombre: SKU ${mismo.producto_codigo_comercial} · ${mismo.producto_nombre}. Usa ese en vez de crear otro.`);
    const codigoSugerido = await siguienteSkuMercadoPublico(datos.obumaSubcategoriaId.trim());
    const { productoId: idCreado, codigoComercial } = await crearProductoObuma({
      nombre: nombreObuma, descripcion: datos.descripcionObuma?.trim() || null, codigoComercial: codigoSugerido, subcategoriaId: datos.obumaSubcategoriaId.trim(), categoriaId,
      costoClpNeto: costo ? costo.costoUnitario : costoManual!,
      precioVentaClpNeto: datos.precioVentaNeto != null && Number.isFinite(Number(datos.precioVentaNeto)) && Number(datos.precioVentaNeto) > 0 ? Number(datos.precioVentaNeto) : 0,
      paraVenta: datos.paraVenta, paraCompra: datos.paraCompra, inventariable: datos.inventariable, venderEnWeb: datos.venderEnWeb,
    });
    obumaProductoId = idCreado;
    obumaCodigoComercial = codigoComercial; // el que Obuma confirmó al releer, no el sugerido
    verificadoObuma = true;
    if (!costo) costoManualUsado = costoManual;
  }

  // Una sola fuente de identidad: si se creó en Obuma, el código de Obuma ES el "SKU propio" — no
  // se guardan dos códigos distintos para el mismo producto.
  // Vinculado a un producto que YA existía en Obuma (paso «usar uno existente»): se lee su código comercial real para guardarlo; si Obuma no
  // responde a tiempo queda vacío y «Verificar vínculo» lo completa después (la OC lo muestra como «sin SKU en Obuma» mientras falte).
  if (!datos.crearEnObuma && obumaProductoId && !obumaCodigoComercial) {
    const existente = await listarProductosObuma({ id: obumaProductoId }).then(r => r.data?.[0]).catch(() => null);
    if (existente?.producto_codigo_comercial) obumaCodigoComercial = String(existente.producto_codigo_comercial);
  }
  const skuPropioFinal = (datos.crearEnObuma && obumaCodigoComercial ? obumaCodigoComercial : datos.skuPropio?.trim()) || '';
  if (!skuPropioFinal) throw new Error('Falta el SKU propio.');

  // Mismo producto de Obuma (o mismo SKU) que OTRO producto de este negocio: casi siempre es un error de «usar uno existente».
  // 979: los Filtros quedaron con el producto del Limpiador y la OC 4038 salió con dos líneas del mismo código (hubo que anularla).
  // Puede ser legítimo (el mismo artículo en dos líneas de la licitación), por eso se pide confirmar en vez de bloquear.
  // El SKU de flete es el mismo para todos los fletes: repetirlo no es un error.
  if (!datos.crearEnObuma && !datos.permitirRepetido && skuPropioFinal !== skuFijoDeServicio(producto)) {
    const [rep] = await pool.query(
      `SELECT s.producto_id, s.sku_propio, p.descripcion FROM compras_sku s LEFT JOIN compras_producto p ON p.id = s.producto_id
        WHERE s.negocio_id = ? AND s.producto_id <> ? AND (s.sku_propio = ? OR (? IS NOT NULL AND s.obuma_producto_id = ?)) LIMIT 1`,
      [negocioId, productoId, skuPropioFinal, obumaProductoId, obumaProductoId],
    ) as any;
    const otro = (rep as any[])[0];
    if (otro) {
      const nombreOtro = String(otro.descripcion || `producto #${otro.producto_id}`).split(' - ')[0].slice(0, 80);
      throw new SkuRepetidoError(`Ese producto de Obuma (SKU ${otro.sku_propio}) ya es el de «${nombreOtro}» en esta licitación. Si los dos son de verdad el mismo artículo, confirma; si no, crea uno nuevo en Obuma para este producto.`);
    }
  }

  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `INSERT INTO compras_sku (negocio_id, producto_id, sku_propio, sku_proveedor, proveedor_nombre, marca, modelo, obuma_producto_id, obuma_codigo_comercial, verificado_obuma, creado_por, creado_por_nombre, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE
       -- QA 13-nov: editar el SKU sin mandar el ID de Obuma borraba el vínculo que ya tenía. Se conserva mientras el SKU sea el
       -- mismo (las columnas de Obuma van ANTES de sku_propio: MySQL evalúa en orden y ahí sku_propio todavía es el valor viejo).
       verificado_obuma=IF(VALUES(obuma_producto_id) IS NULL AND VALUES(sku_propio) = sku_propio, verificado_obuma, VALUES(verificado_obuma)),
       obuma_codigo_comercial=IF(VALUES(obuma_producto_id) IS NULL AND VALUES(sku_propio) = sku_propio, obuma_codigo_comercial, VALUES(obuma_codigo_comercial)),
       obuma_producto_id=IF(VALUES(obuma_producto_id) IS NULL AND VALUES(sku_propio) = sku_propio, obuma_producto_id, VALUES(obuma_producto_id)),
       sku_propio=VALUES(sku_propio), sku_proveedor=COALESCE(VALUES(sku_proveedor), sku_proveedor),
       proveedor_nombre=COALESCE(VALUES(proveedor_nombre), proveedor_nombre),
       marca=COALESCE(VALUES(marca), marca), modelo=COALESCE(VALUES(modelo), modelo)`,
    [negocioId, productoId, skuPropioFinal.slice(0, 80), datos.skuProveedor?.trim() || null,
     datos.proveedorNombre?.trim() || null, datos.marca?.trim() || null, datos.modelo?.trim() || null,
     obumaProductoId, obumaCodigoComercial, verificadoObuma ? 1 : 0, actorId, actorNombre, ahora],
  ) as any;
  await registrarEvento({
    tipo: 'COMPRAS_SKU_CREADO', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se creó el SKU "${skuPropioFinal}"${datos.marca ? ` (${datos.marca}${datos.modelo ? ` ${datos.modelo}` : ''})` : ''}`
      + (datos.crearEnObuma ? ` — creado en Obuma con código ${obumaCodigoComercial}.` : '.')
      + (costoManualUsado != null ? ` Costo puesto a mano: ${costoManualUsado.toLocaleString('es-CL')} neto (el producto no estaba en el escenario de compra).` : ''),
    metadata: { negocio_id: negocioId, producto_id: productoId, sku: skuPropioFinal, obuma_producto_id: obumaProductoId, costo_manual: costoManualUsado },
  });
  if (r.insertId) return r.insertId as number;
  const [rows] = await pool.query(`SELECT id FROM compras_sku WHERE producto_id = ?`, [productoId]) as any;
  return (rows as any[])[0]?.id;
}

export interface VerificacionObuma { existe: boolean; codigoComercial: string | null }

/** Obuma no avisa a Licitank cuando alguien borra o edita un producto directamente ahí (no hay
 *  webhook conectado) — el vínculo local (`obuma_producto_id`/`obuma_codigo_comercial`) puede
 *  quedar mintiendo. Esto releé el producto en vivo: si ya no existe, limpia el vínculo local (en
 *  vez de seguir mostrando "Creado en Obuma" de algo que ya no está); si existe pero el código
 *  cambió (alguien lo editó en Obuma), se actualiza el código local también — nunca se asume que lo
 *  que quedó guardado hace tiempo sigue siendo cierto. */
export async function verificarVinculoObuma(negocioId: number, skuId: number, actorId: number, actorNombre: string | null): Promise<VerificacionObuma> {
  const [rows] = await pool.query(
    `SELECT id, producto_id, sku_propio, obuma_producto_id FROM compras_sku WHERE id = ? AND negocio_id = ? LIMIT 1`,
    [skuId, negocioId],
  ) as any;
  const sku = (rows as any[])[0];
  if (!sku) throw new Error('SKU no encontrado.');
  if (!sku.obuma_producto_id) throw new Error('Este SKU no está vinculado a Obuma.');

  const r = await listarProductosObuma({ id: String(sku.obuma_producto_id) });
  const producto = r.data?.[0];

  if (!producto) {
    await pool.query(
      `UPDATE compras_sku SET obuma_producto_id = NULL, obuma_codigo_comercial = NULL, verificado_obuma = 0 WHERE id = ?`,
      [skuId],
    );
    await registrarEvento({
      tipo: 'COMPRAS_SKU_OBUMA_DESVINCULADO', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
      mensaje: `Se desvinculó el SKU "${sku.sku_propio}" de Obuma — el producto ${sku.obuma_producto_id} ya no existe ahí (borrado o inaccesible).`,
      metadata: { negocio_id: negocioId, sku_id: skuId, obuma_producto_id_anterior: sku.obuma_producto_id },
    });
    return { existe: false, codigoComercial: null };
  }

  const codigoActual = String(producto.producto_codigo_comercial);
  await pool.query(`UPDATE compras_sku SET obuma_codigo_comercial = ?, verificado_obuma = 1 WHERE id = ?`, [codigoActual, skuId]);
  return { existe: true, codigoComercial: codigoActual };
}

/** Lo que Obuma tiene hoy de un producto vinculado a un SKU (nombre, código, precios, categoría…). Una sola consulta por producto, a pedido (cuota diaria de Obuma). */
export async function detalleObumaDeSku(negocioId: number, skuId: number): Promise<Record<string, unknown> | null> {
  const [[sku]]: any = await pool.query(`SELECT obuma_producto_id FROM compras_sku WHERE id = ? AND negocio_id = ? LIMIT 1`, [skuId, negocioId]);
  if (!sku) throw new Error('SKU no encontrado.');
  if (!sku.obuma_producto_id) throw new Error('Este SKU no está vinculado a Obuma.');
  const r = await listarProductosObuma({ id: String(sku.obuma_producto_id) });
  return (r.data?.[0] as Record<string, unknown> | undefined) ?? null;
}
