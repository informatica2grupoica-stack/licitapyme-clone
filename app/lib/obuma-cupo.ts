// app/lib/obuma-cupo.ts
// Control central del cupo de la API de Obuma (1.500 llamadas por método y por día) y modo pruebas.
// Todas las lecturas pasan por `leerConCupo` (la usa `llamar` de obuma.ts), así que ninguna pantalla, cron ni script se lo salta.
//
// 1) CONTADOR: cada llamada queda anotada en `obuma_cupo` por método y origen (pantalla, botón, cron, pc/servidor), con el
//    consumo que informa la propia Obuma. Se mira con `npx tsx scripts/obuma-cupo.mts`.
// 2) CORTE: un método bloqueado no se vuelve a llamar (se reintenta cada 30 min por si Obuma sube el límite).
// 3) RESERVA: lo automático de una pantalla deja libres las últimas 300 llamadas para el botón y las escrituras.
// 4) PRUEBAS (`OBUMA_MODO=pruebas`): cada consulta se pide a Obuma UNA vez, queda grabada en `.obuma-grabado/` y desde ahí se
//    repite sin gastar cupo; no se escribe en Obuma ni se sincroniza hacia la base (los datos grabados pueden estar viejos).
//    Para volver a leer de verdad se borra la carpeta.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CLIENTE_ICA } from '@/app/lib/tenant';

export type OrigenObuma = 'pantalla' | 'boton' | 'cron' | 'otro';
export const RESERVA_OBUMA = 300;
const REINTENTO_BLOQUEADO_MS = 30 * 60_000;
const RELEER_ESTADO_MS = 60_000;

const origen = new AsyncLocalStorage<OrigenObuma>();
export const conOrigenObuma = <T>(o: OrigenObuma, fn: () => T): T => origen.run(o, fn);
export const enModoPruebas = (): boolean => process.env.OBUMA_MODO === 'pruebas';

export function metodoObuma(ruta: string): string {
  return ruta.replace(/^\//, '').split('.json')[0];
}

export interface EstadoCupo { usadas: number; limite: number | null; bloqueadoEn: number | null }

/** Motivo para NO llamar a Obuma, o null si se puede. */
export function motivoParaNoLlamar(e: EstadoCupo | undefined, o: OrigenObuma, ahora: number): string | null {
  if (!e) return null;
  if (e.bloqueadoEn != null && ahora - e.bloqueadoEn < REINTENTO_BLOQUEADO_MS) return 'Bloqueo por exceder limite de consultas diario';
  if (o === 'pantalla' && e.limite != null && e.limite - e.usadas <= RESERVA_OBUMA) return `limite de consultas diario: quedan reservadas las últimas ${RESERVA_OBUMA} para el botón y las escrituras`;
  return null;
}

const hoyChile = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const memoria = new Map<string, EstadoCupo & { leidoEn: number }>();   // clave: cliente|fecha|método

let tabla: Promise<unknown> | null = null;
/** La base es opcional: sin ella (pruebas unitarias) o si falla, el contador vive solo en memoria y la llamada sigue. */
async function base() {
  if (!process.env.DB_HOST) return null;
  const pool = (await import('@/app/lib/db')).default;
  tabla ??= pool.query(`CREATE TABLE IF NOT EXISTS obuma_cupo (
    cliente_id INT NOT NULL, fecha DATE NOT NULL, metodo VARCHAR(60) NOT NULL, origen VARCHAR(30) NOT NULL,
    llamadas INT NOT NULL DEFAULT 0, usadas_obuma INT NULL, limite INT NULL, bloqueado_at DATETIME NULL,
    PRIMARY KEY (cliente_id, fecha, metodo, origen)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`).catch(e => { tabla = null; throw e; });
  await tabla;
  return pool;
}

async function estadoDe(clienteId: number, metodo: string): Promise<EstadoCupo | undefined> {
  const clave = `${clienteId}|${hoyChile()}|${metodo}`;
  const m = memoria.get(clave);
  if (m && Date.now() - m.leidoEn < RELEER_ESTADO_MS) return m;
  try {
    const pool = await base();
    if (!pool) return m;
    const [rows] = await pool.query(
      `SELECT MAX(usadas_obuma) usadas, MAX(limite) limite, UNIX_TIMESTAMP(MAX(bloqueado_at)) bloqueado
         FROM obuma_cupo WHERE cliente_id = ? AND fecha = ? AND metodo = ?`, [clienteId, hoyChile(), metodo]) as any;
    const r = rows[0];
    const e = { usadas: Number(r?.usadas ?? 0), limite: r?.limite == null ? null : Number(r.limite), bloqueadoEn: r?.bloqueado == null ? null : Number(r.bloqueado) * 1000, leidoEn: Date.now() };
    memoria.set(clave, e);
    return e;
  } catch { return m; }
}

async function anotar(clienteId: number, metodo: string, o: OrigenObuma, usadas: number | null, limite: number | null, bloqueado: boolean) {
  const clave = `${clienteId}|${hoyChile()}|${metodo}`;
  const m = memoria.get(clave);
  memoria.set(clave, {
    usadas: usadas ?? (m?.usadas ?? 0) + 1, limite: limite ?? m?.limite ?? null,
    bloqueadoEn: bloqueado ? Date.now() : null, leidoEn: m?.leidoEn ?? 0,
  });
  try {
    const pool = await base();
    if (!pool) return;
    const quien = `${process.env.NODE_ENV === 'production' ? 'servidor' : 'pc'}:${o}`;
    await pool.query(
      `INSERT INTO obuma_cupo (cliente_id, fecha, metodo, origen, llamadas, usadas_obuma, limite, bloqueado_at)
       VALUES (?,?,?,?,1,?,?,IF(?, NOW(), NULL))
       ON DUPLICATE KEY UPDATE llamadas = llamadas + 1, usadas_obuma = COALESCE(VALUES(usadas_obuma), usadas_obuma),
         limite = COALESCE(VALUES(limite), limite), bloqueado_at = VALUES(bloqueado_at)`,
      [clienteId, hoyChile(), metodo, quien, usadas, limite, bloqueado ? 1 : 0]);
    // Una respuesta buena levanta el bloqueo que hubiera anotado otro origen.
    if (!bloqueado) await pool.query(`UPDATE obuma_cupo SET bloqueado_at = NULL WHERE cliente_id = ? AND fecha = ? AND metodo = ?`, [clienteId, hoyChile(), metodo]);
  } catch (e) { console.warn('[obuma-cupo] no se pudo anotar el consumo:', String(e).slice(0, 150)); }
}

const carpetaGrabada = () => process.env.OBUMA_GRABADO_DIR || path.join(process.cwd(), '.obuma-grabado');

/** Hace una lectura a Obuma respetando el cupo. `pedir` devuelve el texto crudo de la respuesta.
 *  La cuenta de Obuma hoy es una sola (la de ICA): `clienteId` queda como parámetro para cuando cada empresa tenga la suya. */
export async function leerConCupo(ruta: string, consulta: string, pedir: () => Promise<string>, clienteId = CLIENTE_ICA): Promise<string> {
  const metodo = metodoObuma(ruta);
  const archivo = enModoPruebas()
    ? path.join(carpetaGrabada(), `${metodo.replace(/[^\w.-]/g, '_')}-${createHash('sha1').update(`${ruta}?${consulta}`).digest('hex').slice(0, 16)}.json`)
    : null;
  if (archivo) {
    const grabada = await readFile(archivo, 'utf8').catch(() => null);
    if (grabada != null) return grabada;
  }
  const o = origen.getStore() ?? 'otro';
  const motivo = motivoParaNoLlamar(await estadoDe(clienteId, metodo), o, Date.now());
  if (motivo) throw new Error(`Obuma ${ruta}: ${motivo} (método ${metodo}).`);

  const texto = await pedir();
  // Una línea por consulta real, con la ruta que la pidió: `docker logs licitapyme | grep obuma-consumo`.
  if (process.env.NODE_ENV === 'production') {
    const ruta = await import('next/headers').then(m => m.headers()).then(h => h.get('x-ruta')).catch(() => null);
    console.log(`[obuma-consumo] ${metodo} ${o} ${ruta ?? '-'}`);
  }
  let json: any = null;
  try { json = JSON.parse(texto); } catch { /* lo informa quien llama */ }
  const bloqueado = /limite de consultas diario/i.test(typeof json === 'string' ? json : json === null ? texto : '');   // el bloqueo real llega como texto plano, no JSON
  const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  await anotar(clienteId, metodo, o, num(json?.['endpoint-rate-limit-used']), num(json?.['endpoint-rate-limit']), bloqueado);
  // Solo se graban respuestas buenas: un error grabado se repetiría para siempre.
  if (archivo && json && typeof json === 'object') {
    await mkdir(path.dirname(archivo), { recursive: true });
    await writeFile(archivo, texto, 'utf8');
  }
  return texto;
}

/** Freno compartido entre procesos y reinicios: true (y queda tomado) si pasó `cadaMs` desde la última vez de `clave`. */
const frenosEnMemoria = new Map<string, number>();
let tablaFreno: Promise<unknown> | null = null;
export async function tocaAhora(clave: string, cadaMs: number, clienteId = CLIENTE_ICA): Promise<boolean> {
  try {
    const pool = await base();
    if (pool) {
      tablaFreno ??= pool.query(`CREATE TABLE IF NOT EXISTS obuma_freno (
        cliente_id INT NOT NULL, clave VARCHAR(100) NOT NULL, tomado_at DATETIME NOT NULL, PRIMARY KEY (cliente_id, clave)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`).catch(e => { tablaFreno = null; throw e; });
      await tablaFreno;
      const seg = Math.round(cadaMs / 1000);
      const [u] = await pool.query(`UPDATE obuma_freno SET tomado_at = NOW() WHERE cliente_id = ? AND clave = ? AND tomado_at <= NOW() - INTERVAL ? SECOND`, [clienteId, clave, seg]) as any;
      if (u.affectedRows > 0) return true;
      const [i] = await pool.query(`INSERT IGNORE INTO obuma_freno (cliente_id, clave, tomado_at) VALUES (?,?,NOW())`, [clienteId, clave]) as any;
      return i.affectedRows > 0;
    }
  } catch (e) { console.warn('[obuma-cupo] freno sin base:', String(e).slice(0, 150)); }
  const k = `${clienteId}|${clave}`;
  if (Date.now() - (frenosEnMemoria.get(k) ?? 0) < cadaMs) return false;
  frenosEnMemoria.set(k, Date.now());
  return true;
}
