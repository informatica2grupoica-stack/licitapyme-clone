// app/lib/radar-observados.ts
// Organismos observados (por empresa-cliente): TODO lo que publican entra al radar, sin palabras clave, negativas ni prefiltro.
// La captura la corre el intake (cron/alertas) sobre el listado de TODAS las abiertas que ya descargó: se reconocen por el prefijo del
// código (la unidad de compra). Preguntar organismo por organismo y día por día era demasiado lento (varios segundos por consulta).
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { getMercadoPublicoClient } from '@/app/lib/mercado-publico';
import { leerCache, enriquecerYCachear } from '@/app/lib/licitaciones-cache';
import type { Licitacion } from '@/app/types/mercado-publico.types';

/** Condición SQL: deja fuera las alertas que están en el radar SOLO por ser de un organismo observado. */
export const sqlNoSoloObservada = (alias: string) =>
  `NOT (COALESCE(${alias}.match_fuente, '') = 'organismo' AND ${alias}.keyword_texto IS NULL)`;

interface Organismo { id: number; cliente_id: number; codigo_organismo: string; nombre: string; unidades: string }

const unidadDe = (codigo: string) => codigo.split('-')[0];

function hoyMP(): string {
  const [y, m, d] = ahoraChileSQL().slice(0, 10).split('-');
  return d + m + y;
}

export async function capturarObservados(abiertasMP: Licitacion[], { maxMs = 15_000 } = {}): Promise<{ nuevas: number; errores: number }> {
  const stats = { nuevas: 0, errores: 0 };
  const inicio = Date.now();

  let organismos: Organismo[];
  try {
    const [rows] = await pool.query(
      `SELECT o.id, o.cliente_id, o.codigo_organismo, o.nombre, o.unidades FROM organismos_observados o
        WHERE o.activo = 1 AND (o.cliente_id = 1 OR EXISTS (SELECT 1 FROM clientes cl WHERE cl.id = o.cliente_id
          AND cl.activo = 1 AND cl.estado = 'ACTIVO' AND (cl.vence_at IS NULL OR DATE(cl.vence_at) >= UTC_DATE())))`);
    organismos = rows as Organismo[];
  } catch {
    return stats; // migración 223 pendiente
  }
  if (organismos.length === 0) return stats;

  const client = getMercadoPublicoClient();

  // 1) Unidades de compra de cada organismo (código MP → prefijos). Lo publicado hoy revela las unidades que aún no conocemos.
  const unidades = new Map<string, Set<string>>();
  for (const o of organismos) {
    const set = unidades.get(o.codigo_organismo) ?? new Set<string>();
    o.unidades.split(',').filter(Boolean).forEach(u => set.add(u));
    unidades.set(o.codigo_organismo, set);
  }
  const deHoy: Licitacion[] = [];
  for (const [org, set] of unidades) {
    if (Date.now() - inicio > maxMs * 0.6) break;
    try {
      for (const lic of await client.listarPorOrganismo(org, hoyMP())) { set.add(unidadDe(lic.Codigo)); deHoy.push(lic); }
    } catch (e) {
      stats.errores++;
      console.warn(`[observados] unidades del organismo ${org}:`, String(e));
    }
  }
  for (const o of organismos) {
    const lista = [...unidades.get(o.codigo_organismo)!].join(',');
    if (lista !== o.unidades) await pool.query(`UPDATE organismos_observados SET unidades = ? WHERE id = ?`, [lista, o.id]);
  }
  const orgDeUnidad = new Map([...unidades].flatMap(([org, set]) => [...set].map(u => [u, org] as const)));

  // 2) Las abiertas (publicadas y sin cierre vencido) de esas unidades.
  const ahora = ahoraChileSQL();
  const abiertas = new Map<string, { lic: Licitacion; org: string }>();
  for (const lic of [...deHoy, ...abiertasMP]) {
    const org = orgDeUnidad.get(unidadDe(lic.Codigo));
    const cierre = (lic.FechaCierre || '').replace('T', ' ');
    if (org && lic.CodigoEstado === 5 && (!cierre || cierre >= ahora)) abiertas.set(lic.Codigo, { lic, org });
  }

  // 3) Por empresa: qué códigos le faltan en el radar.
  const codigos = [...abiertas.keys()];
  const porCliente: Array<{ clienteId: number; propios: string[]; faltan: string[] }> = [];
  if (codigos.length) {
    for (const clienteId of new Set(organismos.map(o => o.cliente_id))) {
      const orgs = new Set(organismos.filter(o => o.cliente_id === clienteId).map(o => o.codigo_organismo));
      const propios = codigos.filter(c => orgs.has(abiertas.get(c)!.org));
      if (!propios.length) continue;
      // Dos consultas (no UNION): las tablas pueden tener collation distinta.
      const [enRadar] = await pool.query(
        `SELECT licitacion_codigo AS c FROM alertas_licitaciones WHERE cliente_id = ? AND licitacion_codigo IN (?)`, [clienteId, propios]) as any[];
      const [borradas] = await pool.query(
        `SELECT licitacion_codigo AS c FROM licitaciones_observadas WHERE cliente_id = ? AND eliminada = 1 AND licitacion_codigo IN (?)`, [clienteId, propios]) as any[];
      const set = new Set([...(enRadar as Array<{ c: string }>), ...(borradas as Array<{ c: string }>)].map(r => r.c));
      porCliente.push({ clienteId, propios, faltan: propios.filter(c => !set.has(c)) });
    }
  }

  // 4) Detalle (monto, fecha de publicación) de lo nuevo, lo que alcance: sin detalle entra igual y se completa después desde el caché.
  const pendientes = [...new Set(porCliente.flatMap(p => p.faltan))];
  const detalle = new Map<string, Licitacion>();
  if (pendientes.length) {
    for (const [c, e] of await leerCache(pendientes)) detalle.set(c, e.lic);
    const sinDetalle = pendientes.filter(c => !detalle.has(c));
    const resto = maxMs - (Date.now() - inicio);
    if (sinDetalle.length && resto > 3_000) {
      const r = await enriquecerYCachear(client, sinDetalle, { maxMs: resto, baseDelayMs: 1200 });
      for (const l of r.lics) detalle.set(l.Codigo, l);
    }
  }

  // 5) Marcar como observadas e insertar una alerta por administrador (así les llega en el resumen del radar).
  for (const { clienteId, propios, faltan } of porCliente) {
    try {
      await pool.query(
        `INSERT IGNORE INTO licitaciones_observadas (cliente_id, licitacion_codigo, codigo_organismo) VALUES ?`,
        [propios.map(c => [clienteId, c, abiertas.get(c)!.org])]);
      if (!faltan.length) continue;
      const [admins] = await pool.query(
        `SELECT id FROM usuarios WHERE cliente_id = ? AND activo = TRUE AND rol = 'admin'`, [clienteId]) as any[];
      const filas = (admins as Array<{ id: number }>).flatMap(u => faltan.map(c => {
        const base = abiertas.get(c)!;
        const lic = detalle.get(c) ?? base.lic;
        const cierre = lic.FechaCierre || base.lic.FechaCierre;
        const publicada = lic.FechaPublicacion || base.lic.FechaPublicacion;
        const nombreOrg = organismos.find(o => o.cliente_id === clienteId && o.codigo_organismo === base.org)!.nombre;
        return [
          u.id, clienteId, null, null, c,
          (lic.Nombre || base.lic.Nombre || '').substring(0, 500),
          (lic.Organismo || nombreOrg).substring(0, 500),
          lic.MontoEstimado || null,
          cierre ? new Date(cierre) : null,
          publicada ? new Date(publicada) : null,
          'Publicada', lic.Region || null, (lic.Tipo || '').substring(0, 20) || null, 'organismo',
        ];
      }));
      if (!filas.length) continue;
      await pool.query(
        `INSERT IGNORE INTO alertas_licitaciones
           (usuario_id, cliente_id, palabra_clave_id, keyword_texto, licitacion_codigo, licitacion_nombre,
            licitacion_organismo, licitacion_monto, licitacion_cierre, licitacion_fecha_publicacion,
            licitacion_estado, licitacion_region, licitacion_tipo, match_fuente)
         VALUES ?`, [filas]);
      stats.nuevas += faltan.length;
    } catch (e) {
      stats.errores++;
      console.error(`[observados] cliente ${clienteId}:`, String(e));
    }
  }

  return stats;
}
