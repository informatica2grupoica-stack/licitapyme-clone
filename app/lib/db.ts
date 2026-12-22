// src/lib/db.ts
import mysql from 'mysql2/promise';

// En serverless (Vercel) cada función puede crear su propio pool.
// connectionLimit bajo evita "too many connections" en Bluehost (límite ~25).
//
// ZONA HORARIA (importante): timezone:'local' (default de mysql2) hace que los datetime se
// interpreten en la zona del PROCESO Node. Las fechas (licitacion_cierre, etc.) se guardan
// en hora de pared de Chile, así que el proceso DEBE correr en America/Santiago (TZ) o las
// fechas saldrán corridas. Ver app/lib/tz.ts. NO comparar fechas contra NOW() del servidor
// MySQL (corre en otra zona): usar ahoraChileSQL().
// LÍMITE DE CONEXIONES — consciente del entorno. Bluehost tope duro: max_user_connections=25
// (TODAS las conexiones del usuario DB sumando Vercel + notebook). Repartir con cuidado:
//   • Vercel (serverless): MUCHAS instancias efímeras, cada una crea su propio pool → si cada
//     una abriera 8, 4 instancias ya superan 25 y Bluehost rechaza. Se mantiene BAJO (3).
//   • Notebook (Docker, UN proceso de larga vida que sirve radar/negocios/IA a los usuarios):
//     un pool de 3 ahoga la concurrencia (con >3 consultas a la vez se encolan y se sienten
//     lentas). Al ser un único proceso, su consumo es predecible → puede usar un pool AMPLIO.
// Presupuesto: notebook 8 + Vercel (~4 instancias × 3 = 12) + margen ≈ 20 < 25. Ajustable con
// DB_POOL_LIMIT si cambia la topología.
const enVercel = !!process.env.VERCEL;
// Nov-2026: la BD ya está en el mismo VPS (MySQL max_connections=100, VPS 4 vCPU / 12 GB). Prueba de 100 usuarios entrando
// en 5 s: con 8 + cola 24 fallaron 87 logins ("Queue limit reached"). Ver docs/memoria/infra.md.
const connectionLimit = enVercel ? 3 : Number(process.env.DB_POOL_LIMIT || 20);
const colaMaxima = enVercel ? 24 : Number(process.env.DB_QUEUE_LIMIT || 200);

function crearPool() {
  return mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: parseInt(process.env.DB_PORT || '3306'),
    timezone: 'local',
    waitForConnections: true, // bajo ráfaga, ENCOLA (espera) en vez de fallar → mejor UX que un error duro
    connectionLimit,
    queueLimit: colaMaxima,         // cola generosa: preferimos que una ráfaga espere a que se rechace
    connectTimeout: 10000,
    // La base está lejos (~155 ms por consulta) y varias filas son JSON grandes (extracciones, verificaciones: cientos de KB por lectura).
    // Con compresión del protocolo esas lecturas bajan a la mitad o menos (medido 2-oct: 1,8 s → 0,3 s). DB_COMPRESS=0 la apaga.
    compress: process.env.DB_COMPRESS !== '0',
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
  });
}

// SINGLETON EN globalThis — NO es una optimización, es lo que evita agotar la BD en desarrollo.
// `next dev` con HMR vuelve a evaluar este módulo cada vez que se edita un archivo que lo importa.
// Con `const pool = createPool()` suelto, cada recarga creaba un pool NUEVO y el anterior quedaba
// vivo: con `enableKeepAlive: true` sus conexiones no se cierran solas, así que se acumulaban
// hasta copar el `max_user_connections` de Bluehost (25 para TODO el usuario: dev local + VPS +
// Vercel). Síntoma real observado el 2026-07-30: tras una sesión larga de edición, cualquier
// script externo fallaba con ER_TOO_MANY_USER_CONNECTIONS y no se liberaba ninguna conexión.
// En producción TAMBIÉN hace falta: la compilación trae varias copias de este módulo y cada una abría su grupo (22-dic-2026: 60 conexiones
// con DB_POOL_LIMIT=30, hasta 90, y MySQL con tope 100).
// LECTURAS CON REINTENTO. La base está lejos y de vez en cuando suelta una conexión del pool (ECONNRESET / PROTOCOL_CONNECTION_LOST):
// la consulta siguiente falla UNA vez y la siguiente ya funciona. Varias pantallas (Compras) tragaban ese error y mostraban «nada aprobado /
// sin escenario» o listas vacías (visto el 14-oct-2026, QA en vivo del 1110). Solo se reintentan SELECT/SHOW (idempotentes); un INSERT/UPDATE
// que se corta puede haberse ejecutado y no se repite a ciegas.
const ERRORES_DE_CONEXION = new Set(['ECONNRESET', 'PROTOCOL_CONNECTION_LOST', 'EPIPE', 'ECONNABORTED']);
function conReintentoDeLectura(p: mysql.Pool): mysql.Pool {
  // Idempotente: con HMR el pool singleton ya existe y no debe envolverse dos veces.
  if ((p as unknown as { __conReintento?: boolean }).__conReintento) return p;
  (p as unknown as { __conReintento?: boolean }).__conReintento = true;
  const original = p.query.bind(p) as (...a: unknown[]) => Promise<unknown>;
  (p as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query = async (...args: unknown[]) => {
    const sql = String(typeof args[0] === 'string' ? args[0] : (args[0] as { sql?: string } | undefined)?.sql ?? '').trimStart();
    const esLectura = /^(select|show)\b/i.test(sql);
    for (let intento = 1; ; intento++) {
      try { return await original(...args); } catch (e) {
        const code = (e as { code?: string })?.code;
        if (!esLectura || intento >= 3 || !code || !ERRORES_DE_CONEXION.has(code)) throw e;
        await new Promise(r => setTimeout(r, 150 * intento));
      }
    }
  };
  return p;
}

const globalConPool = globalThis as unknown as { __mysqlPool?: mysql.Pool };
const pool = conReintentoDeLectura(globalConPool.__mysqlPool ?? crearPool());
globalConPool.__mysqlPool = pool;

// Probar conexión
export async function testConnection() {
  try {
    const connection = await pool.getConnection();
    console.log('✅ Conexión a Bluehost establecida');
    connection.release();
    return true;
  } catch (error) {
    console.error('❌ Error de conexión a Bluehost:', error);
    return false;
  }
}

export default pool;