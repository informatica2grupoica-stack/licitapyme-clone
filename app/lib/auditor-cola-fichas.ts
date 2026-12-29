// app/lib/auditor-cola-fichas.ts
// COLA DE FICHAS TÉCNICAS del Auditor (migration-230). Subes 30 o 150 fichas y se procesan por capas, en el servidor:
//   EN_COLA → [leer] → LEIDA → [asignar al ítem] → ASIGNADA → [comparar con las bases] → LISTA   (o SIN_ASIGNAR / ERROR)
// Nada de esto inventa criterio: leer, asignar y comparar son las MISMAS funciones del Auditor (leerFicha, repartirFicha,
// verificarTecnicoDeOpcion); la cola solo decide el orden, cuántas a la vez y qué se reintenta.
//   · Leer es lo más pesado y es seguro en paralelo (cada ficha es independiente).
//   · Asignar es de a UNA por negocio: dos fichas del mismo ítem a la vez podrían crear dos opciones iguales.
//   · Comparar va en paralelo con tope; una falla transitoria (IA caída, 429) se reintenta con espera y no frena a las demás.
// El avance vive en la base: si se cierra la pestaña o se reinicia la app, la próxima pasada sigue (cron cada 2 min).
// Multiempresa: cada fila lleva cliente_id (sale del negocio) y todo el gasto de IA se atribuye a ese cliente (conCliente).
import pool from '@/app/lib/db';
import { conCliente } from '@/app/lib/medidor-cliente';
import { conUsuarioIA } from '@/app/lib/ia-uso';
import { codigoDocsDeNegocio } from '@/app/lib/tenant';
import { clienteDeNegocio } from '@/app/lib/auditor-compras-datos';
import { leerFicha, repartirFicha, verificarTecnicoDeOpcion, esFichaDeTexto, fichasQueYaCalzan } from '@/app/lib/auditor-opciones';
import {
  ESPERA_DE, TOMADA_VENCE_MIN, MAX_INTENTOS, TOPES, esperaReintentoMin, clasificarError, clasificarErrorComparar, sinResultado,
  resumirCola, crearSemaforo, type EstadoFicha, type ResultadoComparacion, type AvanceCola,
} from '@/app/lib/auditor-cola-fichas-core';

const PRESUPUESTO_MS = 170_000;   // cada pasada deja de tomar trabajo nuevo a los ~3 min (la ruta del cron vive hasta 300 s)
const sem = { leer: crearSemaforo(TOPES.leer), asignar: crearSemaforo(TOPES.asignar), comparar: crearSemaforo(TOPES.comparar) };
const negociosAsignando = new Set<number>();   // en este proceso: una asignación a la vez por negocio

// Las tres capas reales del Auditor. Solo las pruebas las reemplazan (para medir topes, reintentos y orden sin gastar IA).
const capasReales = { leer: leerFicha, asignar: repartirFicha, comparar: verificarTecnicoDeOpcion };
let capas = capasReales;
export function _usarCapasDePrueba(c: Partial<typeof capasReales> | null) { capas = c ? { ...capasReales, ...c } : capasReales; }

interface FilaDB {
  id: number; cliente_id: number; negocio_id: number; documento_url: string; documento_nombre: string; estado: EstadoFicha;
  intentos: number; opcion_ids: any; subido_por: number; subido_por_nombre: string;
}
const dormir = (ms: number) => new Promise(r => setTimeout(r, ms));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 480);

// ── Encolar ──────────────────────────────────────────────────────────────────────────────────────
export interface ResultadoEncolar { encoladas: number; yaEstaban: number; rechazadas: Array<{ nombre: string; motivo: string }> }

/** Pone fichas (ya subidas a Documentos › Fichas técnicas de esta licitación) en la cola. No lee ni gasta IA: eso lo hace el procesador. */
export async function encolarFichas(negocio: { id: number; licitacion_codigo: string }, actor: { id: number; nombre: string },
  items: Array<{ url: string; nombre?: string }>): Promise<ResultadoEncolar> {
  const out: ResultadoEncolar = { encoladas: 0, yaEstaban: 0, rechazadas: [] };
  const clienteId = await clienteDeNegocio(negocio.id);
  const codigo = await codigoDocsDeNegocio(negocio.id, negocio.licitacion_codigo);
  for (const it of items.slice(0, 500)) {
    const url = String(it.url || '');
    // Solo archivos que de verdad están en la caja de fichas de ESTA licitación (misma regla que la ruta de una ficha sola).
    const [rows] = await pool.query(
      `SELECT documento_nombre FROM documentos_cache WHERE licitacion_codigo = ? AND subcategoria = 'fichas_tecnicas' AND documento_url_local = ? LIMIT 1`, [codigo, url]) as any;
    const nombre = String((rows as any[])[0]?.documento_nombre || '');
    if (!nombre) { out.rechazadas.push({ nombre: it.nombre || url.slice(-40), motivo: 'No es una ficha técnica de esta licitación.' }); continue; }
    if (esFichaDeTexto(nombre)) { out.rechazadas.push({ nombre, motivo: 'La ficha en texto necesita la captura de dónde se copió: súbela desde la opción.' }); continue; }
    // ¿Ya estaba? (mysql2 cuenta filas «encontradas», no «cambiadas»: affectedRows no sirve para saberlo.)
    const [prev] = await pool.query(`SELECT estado FROM auditor_cola_ficha WHERE negocio_id = ? AND documento_url = ? LIMIT 1`, [negocio.id, url]) as any;
    const estadoPrevio: string | undefined = (prev as any[])[0]?.estado;
    const seReencola = estadoPrevio === undefined || estadoPrevio === 'ERROR' || estadoPrevio === 'SIN_ASIGNAR';
    await pool.query(
      `INSERT INTO auditor_cola_ficha (cliente_id, negocio_id, documento_url, documento_nombre, estado, subido_por, subido_por_nombre)
       VALUES (?, ?, ?, ?, 'EN_COLA', ?, ?)
       ON DUPLICATE KEY UPDATE
         estado = IF(estado IN ('ERROR','SIN_ASIGNAR'), 'EN_COLA', estado),
         intentos = IF(estado IN ('ERROR','SIN_ASIGNAR'), 0, intentos),
         motivo = IF(estado IN ('ERROR','SIN_ASIGNAR'), NULL, motivo),
         reintentar_at = IF(estado IN ('ERROR','SIN_ASIGNAR'), NULL, reintentar_at),
         subido_por = IF(estado IN ('ERROR','SIN_ASIGNAR'), VALUES(subido_por), subido_por),
         subido_por_nombre = IF(estado IN ('ERROR','SIN_ASIGNAR'), VALUES(subido_por_nombre), subido_por_nombre)`,
      [clienteId, negocio.id, url, nombre, actor.id, actor.nombre.slice(0, 120)]) as any;
    if (seReencola) out.encoladas++; else out.yaEstaban++;   // nueva o devuelta desde ERROR / SIN_ASIGNAR; lo demás ya está en camino o terminado
  }
  return out;
}

/** Llegó o se asignó una cotización: las fichas sueltas que ahora sí calzan vuelven a la cola (ya están leídas). Nunca lanza. */
export async function reintentarFichasSueltas(negocioId: number): Promise<void> {
  try {
    const [rows] = await pool.query(`SELECT documento_url AS url, fila_id AS filaId FROM auditor_cola_ficha WHERE negocio_id = ? AND estado = 'SIN_ASIGNAR'`, [negocioId]) as any;
    const urls = await fichasQueYaCalzan(negocioId, rows);
    if (!urls.length) return;
    await pool.query(`UPDATE auditor_cola_ficha SET estado = 'LEIDA', intentos = 0, motivo = NULL, reintentar_at = NULL WHERE negocio_id = ? AND estado = 'SIN_ASIGNAR' AND documento_url IN (?)`, [negocioId, urls]);
    arrancarColaFichas();
  } catch (e) { console.error('[cola-fichas] sueltas', msg(e)); }
}

// ── Estado para la pantalla ──────────────────────────────────────────────────────────────────────
export interface EstadoCola extends AvanceCola {
  /** Lo que no terminó bien, con el porqué (para decirle a la persona qué hacer). */
  problemas: Array<{ url: string; nombre: string; estado: 'SIN_ASIGNAR' | 'ERROR'; motivo: string; filaId: string | null }>;
}

export async function estadoCola(negocioId: number): Promise<EstadoCola> {
  // Las terminadas de hace más de un día no cuentan en la barra (ya se ven en las tarjetas de las fichas), ni las que se borraron.
  const [rows] = await pool.query(
    `SELECT documento_url, documento_nombre, estado, motivo, fila_id, resultado FROM auditor_cola_ficha c
      WHERE negocio_id = ? AND (estado NOT IN ('LISTA','SIN_ASIGNAR','ERROR') OR updated_at >= NOW() - INTERVAL 1 DAY)
        AND EXISTS (SELECT 1 FROM documentos_cache d WHERE d.documento_url_local = c.documento_url) ORDER BY id`, [negocioId]) as any;
  const filas = (rows as any[]).map(r => ({ ...r, resultado: typeof r.resultado === 'string' ? JSON.parse(r.resultado) : r.resultado }));
  const problemas = filas.filter(f => f.estado === 'SIN_ASIGNAR' || f.estado === 'ERROR')
    .map(f => ({ url: f.documento_url, nombre: f.documento_nombre, estado: f.estado, motivo: String(f.motivo || ''), filaId: f.fila_id ?? null }));
  return { ...resumirCola(filas), problemas };
}

// ── Tomar trabajo (cada UPDATE con condición: solo gana un proceso) ─────────────────────────────
async function recuperarAbandonadas() {
  for (const [trabajando, espera] of Object.entries(ESPERA_DE)) {
    await pool.query(
      `UPDATE auditor_cola_ficha SET estado = ?, tomada_at = NULL WHERE estado = ? AND tomada_at < NOW() - INTERVAL ${TOMADA_VENCE_MIN} MINUTE`, [espera, trabajando]);
  }
}
const FILA_COLS = 'id, cliente_id, negocio_id, documento_url, documento_nombre, estado, intentos, opcion_ids, subido_por, subido_por_nombre';
const LISTA_PARA = `(reintentar_at IS NULL OR reintentar_at <= NOW())`;

async function tomar(desde: EstadoFicha, hacia: 'LEYENDO' | 'ASIGNANDO' | 'COMPARANDO', max: number): Promise<FilaDB[]> {
  if (max <= 0) return [];
  const [cand] = await pool.query(
    `SELECT id FROM auditor_cola_ficha WHERE estado = ? AND ${LISTA_PARA} ORDER BY id LIMIT ?`, [desde, hacia === 'ASIGNANDO' ? max * 6 : max]) as any;
  const tomadas: FilaDB[] = [];
  const negocios = new Set<number>();
  for (const c of cand as any[]) {
    if (tomadas.length >= max) break;
    if (hacia === 'ASIGNANDO') {
      // De a una por negocio: ni en este proceso ni en otra pasada (nadie más del negocio en ASIGNANDO vivo).
      const [[f0]] = await pool.query(`SELECT negocio_id FROM auditor_cola_ficha WHERE id = ?`, [c.id]) as any;
      const neg = Number(f0?.negocio_id);
      if (!neg || negocios.has(neg) || negociosAsignando.has(neg)) continue;
      const [[vivo]] = await pool.query(
        `SELECT COUNT(*) n FROM auditor_cola_ficha WHERE negocio_id = ? AND estado = 'ASIGNANDO' AND tomada_at >= NOW() - INTERVAL ${TOMADA_VENCE_MIN} MINUTE`, [neg]) as any;
      if (Number(vivo.n) > 0) continue;
      negocios.add(neg);
    }
    const [r] = await pool.query(`UPDATE auditor_cola_ficha SET estado = ?, tomada_at = NOW() WHERE id = ? AND estado = ?`, [hacia, c.id, desde]) as any;
    if (Number(r.affectedRows) !== 1) continue;
    const [[fila]] = await pool.query(`SELECT ${FILA_COLS} FROM auditor_cola_ficha WHERE id = ?`, [c.id]) as any;
    tomadas.push(fila as FilaDB);
  }
  return tomadas;
}

async function avanzar(f: FilaDB, estado: EstadoFicha, extra: { filaId?: string | null; opcionIds?: number[]; motivo?: string | null; resultado?: ResultadoComparacion } = {}) {
  await pool.query(
    `UPDATE auditor_cola_ficha SET estado = ?, tomada_at = NULL, reintentar_at = NULL,
       fila_id = COALESCE(?, fila_id), opcion_ids = COALESCE(?, opcion_ids), motivo = ?, resultado = COALESCE(?, resultado) WHERE id = ?`,
    [estado, extra.filaId ?? null, extra.opcionIds ? JSON.stringify(extra.opcionIds) : null, extra.motivo ?? null, extra.resultado ? JSON.stringify(extra.resultado) : null, f.id]);
}

/** Algo falló: se reintenta con espera (hasta MAX_INTENTOS) si es transitorio; si no, queda en ERROR con el porqué. */
async function fallar(f: FilaDB, vuelveA: EstadoFicha, mensaje: string, clase: 'reintentar' | 'error') {
  const intentos = f.intentos + 1;
  if (clase === 'error' || intentos >= MAX_INTENTOS) {
    await pool.query(`UPDATE auditor_cola_ficha SET estado = 'ERROR', tomada_at = NULL, intentos = ?, motivo = ? WHERE id = ?`, [intentos, mensaje.slice(0, 500), f.id]);
    return;
  }
  await pool.query(
    `UPDATE auditor_cola_ficha SET estado = ?, tomada_at = NULL, intentos = ?, motivo = ?, reintentar_at = NOW() + INTERVAL ${esperaReintentoMin(intentos)} MINUTE WHERE id = ?`,
    [vuelveA, intentos, mensaje.slice(0, 500), f.id]);
}

/** Corre una capa anotando su gasto de IA a la empresa y a la licitación de la ficha (la cola no tiene petición de donde sacarlas). */
const conGastoDe = <T,>(f: FilaDB, fn: () => Promise<T>) => conCliente(f.cliente_id, () => conUsuarioIA({ negocioId: f.negocio_id }, fn));

// ── Las tres capas ───────────────────────────────────────────────────────────────────────────────
async function capaLeer(f: FilaDB) {
  try {
    const r = await conGastoDe(f, () => capas.leer(f.negocio_id, f.documento_url, f.documento_nombre));
    if ('error' in r) return fallar(f, 'EN_COLA', r.error, clasificarError(r.error));
    await avanzar(f, 'LEIDA');
  } catch (e) { await fallar(f, 'EN_COLA', msg(e), clasificarError(msg(e))); }
}

async function capaAsignar(f: FilaDB) {
  negociosAsignando.add(f.negocio_id);
  try {
    const r = await conGastoDe(f, () => capas.asignar({ negocioId: f.negocio_id, url: f.documento_url, nombre: f.documento_nombre, actor: { id: f.subido_por, nombre: f.subido_por_nombre } }));
    if (r.estado === 'asignada') await avanzar(f, 'ASIGNADA', { filaId: r.filaId, opcionIds: r.opcionIds });
    else if (r.estado === 'sin_asignar') await avanzar(f, 'SIN_ASIGNAR', { filaId: r.filaId, motivo: r.motivo.slice(0, 500) });
    else await fallar(f, 'LEIDA', r.error, clasificarError(r.error));
  } catch (e) { await fallar(f, 'LEIDA', msg(e), clasificarError(msg(e))); }
  finally { negociosAsignando.delete(f.negocio_id); }
}

async function capaComparar(f: FilaDB) {
  try {
    const ids: number[] = (typeof f.opcion_ids === 'string' ? JSON.parse(f.opcion_ids) : f.opcion_ids) || [];
    const [[neg]] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ?`, [f.negocio_id]) as any;
    if (!neg) return fallar(f, 'ASIGNADA', 'El negocio ya no existe.', 'error');
    const res = sinResultado(); let ultimoTransitorio: string | null = null, ultimoError: string | null = null;
    for (const opcionId of [...new Set(ids)]) {
      try {
        const r = await conGastoDe(f, () => capas.comparar(f.negocio_id, neg.licitacion_codigo, opcionId, { id: f.subido_por, nombre: f.subido_por_nombre }, true));
        for (const o of r.opciones) { if (o.opcionId !== opcionId) continue; if (o.estado === 'CUMPLE') res.cumple++; else if (o.estado === 'NO_CUMPLE') res.noCumple++; else res.faltaDato++; }
      } catch (e) {
        const m = msg(e), c = clasificarErrorComparar(m);
        if (c === 'manual') res.manual++;
        else if (c === 'reintentar') ultimoTransitorio = m;
        else { res.errores++; ultimoError = m; }
      }
    }
    // Una falla transitoria no se da por resultado: se reintenta la ficha entera (lo ya comparado no se repite en la IA si no cambió).
    if (ultimoTransitorio) return fallar(f, 'ASIGNADA', ultimoTransitorio, 'reintentar');
    if (ultimoError && res.cumple + res.noCumple + res.faltaDato + res.manual === 0) return fallar(f, 'ASIGNADA', ultimoError, 'error');
    await avanzar(f, 'LISTA', { resultado: res, motivo: ultimoError });
  } catch (e) { await fallar(f, 'ASIGNADA', msg(e), clasificarError(msg(e))); }
}

// ── El procesador ────────────────────────────────────────────────────────────────────────────────
let pasadaEnCurso: Promise<{ procesadas: number; pendientes: number }> | null = null;

/** Una pasada: toma trabajo de las tres capas respetando los topes, hasta agotar el presupuesto, y espera lo que dejó corriendo. */
export function procesarColaFichas(presupuestoMs = PRESUPUESTO_MS): Promise<{ procesadas: number; pendientes: number }> {
  // Una sola pasada a la vez en este proceso (el cron y el arranque al subir no se pisan; los topes ya son globales).
  if (pasadaEnCurso) return pasadaEnCurso;
  pasadaEnCurso = pasada(presupuestoMs).finally(() => { pasadaEnCurso = null; });
  return pasadaEnCurso;
}

async function pasada(presupuestoMs: number) {
  const hasta = Date.now() + presupuestoMs;
  const corriendo = new Set<Promise<void>>();
  let procesadas = 0;
  const lanzar = (cap: keyof typeof sem, tarea: () => Promise<void>) => {
    if (!sem[cap].tomar()) return false;
    const p: Promise<void> = tarea().catch(e => console.error('[cola-fichas]', cap, msg(e))).finally(() => { sem[cap].soltar(); corriendo.delete(p); procesadas++; });
    corriendo.add(p);
    return true;
  };
  await recuperarAbandonadas().catch(e => console.error('[cola-fichas] recuperar', msg(e)));
  while (Date.now() < hasta) {
    // Del final hacia el principio: lo que ya está leído se compara antes de leer más (así los resultados salen de a poco).
    for (const f of await tomar('ASIGNADA', 'COMPARANDO', sem.comparar.libres())) lanzar('comparar', () => capaComparar(f));
    for (const f of await tomar('LEIDA', 'ASIGNANDO', sem.asignar.libres())) lanzar('asignar', () => capaAsignar(f));
    for (const f of await tomar('EN_COLA', 'LEYENDO', sem.leer.libres())) lanzar('leer', () => capaLeer(f));
    if (corriendo.size === 0) {
      // Nada corriendo: ¿queda algo esperando un reintento? Si sí, se espera un poco; si no, se termina.
      const [[p]] = await pool.query(`SELECT COUNT(*) n, MIN(reintentar_at) prox FROM auditor_cola_ficha WHERE estado IN ('EN_COLA','LEIDA','ASIGNADA') AND reintentar_at IS NOT NULL`) as any;
      if (!Number(p.n)) break;
      await dormir(Math.min(20_000, Math.max(2_000, hasta - Date.now())));
      continue;
    }
    await Promise.race([...corriendo, dormir(2_500)]);
  }
  await Promise.allSettled([...corriendo]);   // lo ya empezado se termina (no se deja a medias)
  await pool.query(`DELETE FROM auditor_cola_ficha WHERE estado IN ('LISTA','SIN_ASIGNAR','ERROR') AND updated_at < NOW() - INTERVAL 14 DAY`).catch(() => {});
  const [[pend]] = await pool.query(`SELECT COUNT(*) n FROM auditor_cola_ficha WHERE estado IN ('EN_COLA','LEYENDO','LEIDA','ASIGNANDO','ASIGNADA','COMPARANDO')`) as any;
  return { procesadas, pendientes: Number(pend.n) || 0 };
}

/** Arranca el procesador en segundo plano (al subir fichas) sin hacer esperar a quien subió. */
export function arrancarColaFichas() {
  void procesarColaFichas().catch(e => console.error('[cola-fichas] arranque', msg(e)));
}
