// app/api/dashboard/route.ts
// Estadísticas del dashboard. Dos vistas según rol:
//  • admin  → panorama de la empresa (radar, viabilidad, pipeline, usuarios, tendencia)
//  • usuario→ sus licitaciones asignadas (etapas del pipeline, montos, próximos cierres)
import { mensajeSeguro } from '@/app/lib/errores-api';
import { ETAPAS_EN_PREPARACION } from '@/app/lib/pipeline';
import { SIN_EXCLUIDOS } from '@/app/lib/metricas-excluidos';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';

import { permisosDeUsuario, perfilesVisibles } from '@/app/lib/api-auth';
import { ahoraChileSQL } from '@/app/lib/tz';
import { clienteDeHeader, usaViabilidadDeICA } from '@/app/lib/tenant';
import { versionCambios } from '@/app/lib/sse-bus';

// Caché del panorama de ADMIN: son ~6 agregados de 100-135 ms sobre alertas_licitaciones y los números son los mismos para todos los
// admins de la empresa (prueba de carga 09-nov: 11 req/s con 20 simultáneas). Vale 30 s o hasta que el pipeline publique un cambio
// (SSE `publicarCambio`), y las peticiones simultáneas comparten UN solo cálculo. Va por empresa (cliente_id).
const PANORAMA_TTL_MS = 30_000;
const panoramaCache = new Map<number, { hasta: number; version: number; valor?: Promise<any> }>();
// Etapa que se muestra: misma regla que etapaVisible() de app/lib/pipeline.ts. El «?» es la hora de Chile.
const ETAPA_SQL = `CASE
  WHEN COALESCE(n.estado_pipeline,'ASIGNADO') IN (${ETAPAS_EN_PREPARACION.map(e => `'${e}'`).join(',')}) AND n.licitacion_cierre < ? THEN 'SIN_POSTULAR'
  WHEN n.estado_pipeline = 'PERDIDA' AND ac.es_adjudicada = 0 AND ac.estado IN ('Desierta','Revocada') THEN UPPER(ac.estado)
  ELSE COALESCE(n.estado_pipeline,'ASIGNADO') END`;
const JOIN_ACTA = 'LEFT JOIN adjudicacion_cache ac ON ac.licitacion_codigo = n.licitacion_codigo';

function panoramaAdmin(clienteId: number, calcular: () => Promise<any>): Promise<any> {
  const v = versionCambios();
  const c = panoramaCache.get(clienteId);
  if (c?.valor && c.hasta > Date.now() && c.version === v) return c.valor;
  const valor = calcular();
  panoramaCache.set(clienteId, { hasta: Date.now() + PANORAMA_TTL_MS, version: v, valor });
  valor.catch(() => { if (panoramaCache.get(clienteId)?.valor === valor) panoramaCache.delete(clienteId); }); // un fallo no se queda en caché
  return valor;
}

function getUserFromHeaders(request: NextRequest) {
  const id = request.headers.get('x-user-id');
  if (!id) return null;
  const n = parseInt(id, 10);
  if (isNaN(n)) return null;
  return { id: n, email: request.headers.get('x-user-email') || '', rol: request.headers.get('x-user-rol') || 'usuario' };
}

// Helper de consulta. Regla del dueño (2026-11-25): el dashboard solo muestra datos reales, NUNCA inventados.
// Si una consulta falla NO se devuelve [] (se vería como un «0» que parece verdad, y así un choque de collations dejó
// KPIs mintiendo sin que nadie lo notara): se deja subir el error y la pantalla muestra «no se pudo cargar».
async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  try { const [rows] = await pool.query(sql, params); return rows as T[]; }
  catch (e) {
    console.error('[dashboard] query falló:', String(e).slice(0, 200));
    throw e;
  }
}

export async function GET(request: NextRequest) {
  const sesion = getUserFromHeaders(request);
  if (!sesion) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  // Multi-cliente: todos los números son de la propia empresa.
  const clienteId = clienteDeHeader(request);
  if (!clienteId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  try {
    // Un usuario con permiso ver_otros_negocios ve el panorama ampliado (como admin) en negocios.
    const permisos = await permisosDeUsuario(sesion.id, sesion.rol);
    const esAdmin = sesion.rol === 'admin' || !!permisos.dashboard_admin;   // casilla «Dashboard de administrador»
    const verOtros = esAdmin || !!permisos.ver_otros_negocios;

    // ── Favoritos recientes (común) ──────────────────────────────────────────────
    const favoritosRecientes = await q(
      `SELECT codigo, nombre, organismo, monto_total, fecha_cierre, estado, created_at
       FROM favoritos WHERE (usuario_id = ? OR usuario_id IS NULL) AND cliente_id = ?
       ORDER BY created_at DESC LIMIT 5`, [sesion.id, clienteId]);

    // ── Vista ADMIN: panorama de la empresa ──────────────────────────────────────
    let admin: any = null;
    if (esAdmin) admin = await panoramaAdmin(clienteId, async () => {
      const [tUsers] = await q(`SELECT COUNT(*) AS n FROM usuarios WHERE cliente_id = ?`, [clienteId]);
      const [aUsers] = await q(`SELECT COUNT(*) AS n FROM usuarios WHERE activo = TRUE AND cliente_id = ?`, [clienteId]);
      const [nUsers] = await q(`SELECT COUNT(*) AS n FROM usuarios WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) AND cliente_id = ?`, [clienteId]);
      const ultimosAccesos = await q(
        `SELECT id, email, nombre, empresa, rol, ultimo_login, created_at
         FROM usuarios WHERE cliente_id = ? AND activo = TRUE ORDER BY COALESCE(ultimo_login, created_at) DESC LIMIT 6`, [clienteId]);

      // UNIVERSO DEL RADAR: EXACTAMENTE lo que la pestaña "Licitaciones" del radar muestra en
      // su contador, para que el dashboard y el radar nunca discrepen. La definición vive en
      // /api/alertas (GET): una fila por licitación detectada por las palabras clave, ACTIVA =
      // su cierre aún no ha pasado (o no tiene cierre publicado). Sin filtro de estado, de
      // tipo ni de asignación: si el radar la lista, aquí se cuenta.
      //
      // El cierre se compara contra la hora de pared de Chile, NUNCA contra NOW(): el MySQL de
      // Bluehost corre en UTC-6 y marcaría vencidas antes de tiempo.
      //
      // ANTES este fragmento medía otra cosa (Publicada + tipo LE/LP/LR/LS + no asignada, sin
      // mirar el cierre) y por eso la tarjeta decía 2.453 mientras el radar decía 1.942: la
      // diferencia eran ~879 publicadas ya vencidas que el radar no lista, menos las asignadas
      // y los tipos que ese filtro descartaba.
      //
      // El total y las distribuciones (viabilidad, prefiltro) comparten el fragmento a
      // propósito: así cada corte es siempre un subconjunto real del total mostrado.
      const UNIVERSO_RADAR = `al.cliente_id = ? AND (al.licitacion_cierre >= ? OR al.licitacion_cierre IS NULL) AND al.licitacion_codigo NOT IN (?)`;
      // Las de compradores observados viven en su propia pestaña del radar: aquí no se cuentan.
      const [obs] = await pool.query(`SELECT licitacion_codigo AS c FROM licitaciones_observadas WHERE cliente_id = ?`, [clienteId])
        .catch(() => [[]]) as any[]; // migración 223 pendiente
      const observadas: string[] = (obs as Array<{ c: string }>).length ? (obs as Array<{ c: string }>).map(r => r.c) : ['-'];
      const pRadar = [clienteId, ahoraChileSQL(), observadas];
      // Viabilidad y prefiltro son análisis de IA de Grupo ICA: un cliente los ve solo si contrató el módulo.
      const conViabilidad = await usaViabilidadDeICA(clienteId);

      const [tLic] = await q(
        `SELECT COUNT(DISTINCT al.licitacion_codigo) AS n
         FROM alertas_licitaciones al
         WHERE ${UNIVERSO_RADAR}`, pRadar);
      // SIN ASIGNAR = la cola de trabajo pendiente: activas que nadie tomó y que nadie descartó.
      // Es el filtro "Sin asignar" del radar (app/radar/page.tsx, filtros.gestion) —
      // `if (a.descartada || a.asignada) return false` — MÁS una exclusión que el radar no hace.
      //
      //  • Sin el NOT EXISTS de descartadas el número salta de ~300 a ~1.780: el 83% de lo no
      //    asignado ya se revisó y se botó a mano, no es trabajo pendiente.
      //  • Se excluyen las Revocada (4 al 2026-07-15): siguen "activas" por fecha de cierre pero
      //    ya no se pueden postular, así que no son cola. OJO: por esto la tarjeta puede decir
      //    298 mientras el radar filtrado por "Sin asignar" muestra 302 — el radar sí las lista.
      const [tSinAsig] = await q(
        `SELECT COUNT(DISTINCT al.licitacion_codigo) AS n
         FROM alertas_licitaciones al
         WHERE ${UNIVERSO_RADAR}
           AND (al.licitacion_estado IS NULL OR al.licitacion_estado <> 'Revocada')
           AND NOT EXISTS (SELECT 1 FROM negocios n
             WHERE n.licitacion_codigo = al.licitacion_codigo AND n.activo = TRUE AND n.cliente_id = al.cliente_id)
           AND NOT EXISTS (SELECT 1 FROM licitaciones_descartadas d
             WHERE d.licitacion_codigo = al.licitacion_codigo AND d.cliente_id = al.cliente_id)`, pRadar);
      // La viabilidad v4 guarda su nivel en nivel_atractivo y deja el semáforo antiguo en NULL (en producción el 41 %
      // de las analizadas del radar eran solo v4): contar solo por semáforo las dejaba fuera. Igual que /negocios:
      // manda el nivel v4 y, si no hay, el semáforo antiguo.
      const viabilidad = !conViabilidad ? [] : await q(
        `SELECT v.nivel_atractivo AS nivel, v.semaforo, COUNT(DISTINCT al.licitacion_codigo) AS n
         FROM alertas_licitaciones al
         JOIN viabilidad_licitacion v ON v.licitacion_codigo = al.licitacion_codigo
         WHERE ${UNIVERSO_RADAR} AND (v.nivel_atractivo IS NOT NULL OR v.semaforo IS NOT NULL)
         GROUP BY v.nivel_atractivo, v.semaforo`, pRadar);
      const prefiltro  = !conViabilidad ? [] : await q(
        `SELECT p.decision, COUNT(DISTINCT al.licitacion_codigo) AS n
         FROM alertas_licitaciones al
         JOIN prefiltro_licitacion p ON p.licitacion_codigo = al.licitacion_codigo
         WHERE ${UNIVERSO_RADAR} AND p.decision IS NOT NULL
         GROUP BY p.decision`, pRadar);
      // Pipeline = negocios EN TRABAJO (excluye las DESCARTADA: ya no se trabajan).
      const pipeline   = await q(`SELECT ${ETAPA_SQL} AS etapa, COUNT(*) AS n
         FROM negocios n ${JOIN_ACTA}
         WHERE n.activo = TRUE AND n.cliente_id = ? AND COALESCE(n.estado_pipeline,'ASIGNADO') <> 'DESCARTADA' ${SIN_EXCLUIDOS}
         GROUP BY etapa`, [ahoraChileSQL(), clienteId]);
      const [mPipe] = await q(`SELECT COALESCE(SUM(licitacion_monto),0) AS total
         FROM negocios n WHERE n.activo = TRUE AND n.cliente_id = ? AND COALESCE(n.estado_pipeline,'ASIGNADO') <> 'DESCARTADA' ${SIN_EXCLUIDOS}`, [clienteId]);
      // Detectadas por día (últimos 14 días) para la tendencia.
      const porDia = await q(
        `SELECT DATE(created_at) AS dia, COUNT(DISTINCT licitacion_codigo) AS n
         FROM alertas_licitaciones
         WHERE cliente_id = ? AND created_at >= DATE_SUB(CURDATE(), INTERVAL 13 DAY) AND licitacion_codigo NOT IN (?)
         GROUP BY DATE(created_at) ORDER BY dia ASC`, [clienteId, observadas]);

      // Desglose POR PERFIL: seguimiento de cada usuario (asignadas, monto, descartadas y
      // distribución por etapa del pipeline). Una sola query agrupada usuario × etapa; el
      // resto se arma en JS.
      // Las cuentas desactivadas SE QUEDAN (su historial es parte de los números reales); solo se marcan.
      const perfilRows = await q<{ uid: number; nombre: string | null; email: string; activo: number; etapa: string; n: number; monto: number }>(
        `SELECT n.asignado_a AS uid, u.nombre, u.email, u.activo,
                ${ETAPA_SQL} AS etapa,
                COUNT(*) AS n, COALESCE(SUM(n.licitacion_monto),0) AS monto
         FROM negocios n JOIN usuarios u ON u.id = n.asignado_a ${JOIN_ACTA}
         WHERE n.activo = TRUE AND n.cliente_id = ? ${SIN_EXCLUIDOS}
         GROUP BY n.asignado_a, u.nombre, u.email, u.activo, etapa`, [ahoraChileSQL(), clienteId]);
      const perfilMap = new Map<number, { id: number; nombre: string | null; email: string; activo: boolean; total: number; monto: number; descartadas: number; pipeline: { etapa: string; n: number }[] }>();
      for (const r of perfilRows) {
        if (!perfilMap.has(r.uid)) perfilMap.set(r.uid, { id: r.uid, nombre: r.nombre, email: r.email, activo: !!r.activo, total: 0, monto: 0, descartadas: 0, pipeline: [] });
        const p = perfilMap.get(r.uid)!;
        // Las DESCARTADA se cuentan aparte y NO entran en total/monto/flujo (en trabajo).
        if (r.etapa === 'DESCARTADA') { p.descartadas += Number(r.n); continue; }
        p.total += Number(r.n); p.monto += Number(r.monto);
        p.pipeline.push({ etapa: r.etapa, n: Number(r.n) });
      }
      const porPerfil = [...perfilMap.values()].sort((a, b) => b.total - a.total);

      return {
        usuarios: { total: tUsers?.n || 0, activos: aUsers?.n || 0, nuevosSemana: nUsers?.n || 0, ultimosAccesos },
        radar: { totalLicitaciones: tLic?.n || 0, sinAsignar: tSinAsig?.n || 0 },
        viabilidad, prefiltro, pipeline, montoPipeline: Number(mPipe?.total || 0), porDia, porPerfil,
      };
    });

    // ── Vista USUARIO: sus licitaciones asignadas ────────────────────────────────
    // (también se calcula para admins, por si quieren ver "lo mío")
    // Las DESCARTADA no cuentan como "en trabajo": fuera de conteos, montos y cierres.
    const sinDescartadas = `AND COALESCE(n.estado_pipeline,'ASIGNADO') <> 'DESCARTADA'`;
    const limite = verOtros ? await perfilesVisibles(sesion.id, sesion.rol) : null;
    const filtroNeg = !verOtros ? 'AND n.cliente_id = ? AND n.asignado_a = ?'
      : `AND n.cliente_id = ?${limite ? ' AND n.asignado_a IN (?)' : ''}`;
    const pNeg: any[] = verOtros ? [clienteId] : [clienteId, sesion.id];
    if (limite) pNeg.push(limite);
    const [misCount] = await q(`SELECT COUNT(*) AS n, COALESCE(SUM(licitacion_monto),0) AS monto FROM negocios n WHERE n.activo = TRUE ${sinDescartadas} ${filtroNeg}`, pNeg);
    const miPipeline = await q(`SELECT ${ETAPA_SQL} AS etapa, COUNT(*) AS n FROM negocios n ${JOIN_ACTA} WHERE n.activo = TRUE ${sinDescartadas} ${filtroNeg} GROUP BY etapa`, [ahoraChileSQL(), ...pNeg]);
    // "Próximos" = cierre (hora de pared de Chile) aún no ha pasado. Se compara contra la
    // hora de Chile, NO contra NOW() (el servidor MySQL corre en otra zona, UTC-6).
    const proximosCierres = await q(
      `SELECT n.licitacion_codigo AS codigo, n.licitacion_nombre AS nombre, n.licitacion_organismo AS organismo,
              n.licitacion_cierre AS cierre, n.licitacion_monto AS monto
       FROM negocios n
       WHERE n.activo = TRUE AND n.licitacion_cierre IS NOT NULL AND n.licitacion_cierre >= ? ${sinDescartadas} ${filtroNeg}
       ORDER BY n.licitacion_cierre ASC LIMIT 6`, [ahoraChileSQL(), ...pNeg]);
    // El listado muestra solo 6: el total real va aparte (antes la tarjeta «Próximos cierres» contaba esas 6 filas).
    const [totCierres] = await q(
      `SELECT COUNT(*) AS n FROM negocios n
       WHERE n.activo = TRUE AND n.licitacion_cierre IS NOT NULL AND n.licitacion_cierre >= ? ${sinDescartadas} ${filtroNeg}`,
      [ahoraChileSQL(), ...pNeg]);

    const usuario = {
      asignadas: misCount?.n || 0,
      montoAsignadas: Number(misCount?.monto || 0),
      pipeline: miPipeline,
      proximosCierres,
      proximosCierresTotal: Number(totCierres?.n || 0),
    };

    return NextResponse.json({ success: true, rol: sesion.rol, admin, usuario, favoritosRecientes });
  } catch (error) {
    console.error('Error en dashboard stats:', error);
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}
