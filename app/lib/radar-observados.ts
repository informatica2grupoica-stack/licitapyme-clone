// app/lib/radar-observados.ts
// Organismos observados (por empresa-cliente): TODO lo que publican entra al radar, sin palabras clave, negativas ni prefiltro.
// La captura la corre el intake (cron/alertas). La primera carga (45 días) avanza por tramos en corridas sucesivas.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { getMercadoPublicoClient } from '@/app/lib/mercado-publico';
import { leerCache, enriquecerYCachear } from '@/app/lib/licitaciones-cache';
import type { Licitacion } from '@/app/types/mercado-publico.types';

const DIAS_HISTORIA = 45;
const DIAS_RECIENTES = 4; // se repasan en cada corrida (cubre el fin de semana)

/** Condición SQL: deja fuera las alertas que están en el radar SOLO por ser de un organismo observado. */
export const sqlNoSoloObservada = (alias: string) =>
  `NOT (COALESCE(${alias}.match_fuente, '') = 'organismo' AND ${alias}.keyword_texto IS NULL)`;

interface Organismo { id: number; cliente_id: number; codigo_organismo: string; nombre: string; dias_cubiertos: number }

function fechaMP(diasAtras: number): string {
  const [y, m, d] = ahoraChileSQL().slice(0, 10).split('-').map(Number);
  const f = new Date(Date.UTC(y, m - 1, d - diasAtras)).toISOString();
  return f.slice(8, 10) + f.slice(5, 7) + f.slice(0, 4);
}

export async function capturarObservados({ maxMs = 20_000 } = {}): Promise<{ nuevas: number; consultas: number; errores: number }> {
  const stats = { nuevas: 0, consultas: 0, errores: 0 };
  const inicio = Date.now();

  let organismos: Organismo[];
  try {
    const [rows] = await pool.query(
      `SELECT o.id, o.cliente_id, o.codigo_organismo, o.nombre, o.dias_cubiertos FROM organismos_observados o
        WHERE o.activo = 1 AND (o.cliente_id = 1 OR EXISTS (SELECT 1 FROM clientes cl WHERE cl.id = o.cliente_id
          AND cl.activo = 1 AND cl.estado = 'ACTIVO' AND (cl.vence_at IS NULL OR DATE(cl.vence_at) >= UTC_DATE())))`);
    organismos = rows as Organismo[];
  } catch {
    return stats; // migración 223 pendiente
  }
  if (organismos.length === 0) return stats;

  const client = getMercadoPublicoClient();
  const codigosOrg = [...new Set(organismos.map(o => o.codigo_organismo))];
  const cubiertos = new Map(codigosOrg.map(c => [c, Math.min(...organismos.filter(o => o.codigo_organismo === c).map(o => o.dias_cubiertos))]));
  const fallidos = new Set<string>();
  const abiertas = new Map<string, { lic: Licitacion; org: string }>();

  // 1) Listados por organismo y día: primero lo reciente de todos, después la historia pendiente (de nueva a antigua).
  const ahora = ahoraChileSQL();
  for (let dia = 0; dia < DIAS_HISTORIA; dia++) {
    for (const org of codigosOrg) {
      if (dia >= DIAS_RECIENTES && (dia < cubiertos.get(org)! || fallidos.has(org))) continue;
      if (Date.now() - inicio > maxMs * 0.6) break; // el resto del presupuesto es para los detalles
      try {
        stats.consultas++;
        for (const lic of await client.listarPorOrganismo(org, fechaMP(dia))) {
          const cierre = (lic.FechaCierre || '').replace('T', ' ');
          if (lic.CodigoEstado === 5 && (!cierre || cierre >= ahora)) abiertas.set(lic.Codigo, { lic, org });
        }
        if (dia >= cubiertos.get(org)!) cubiertos.set(org, dia + 1);
      } catch (e) {
        stats.errores++;
        fallidos.add(org);
        console.warn(`[observados] organismo ${org} día ${dia}:`, String(e));
      }
      await new Promise(r => setTimeout(r, 600));
    }
  }

  // 2) Por empresa: qué códigos le faltan en el radar.
  const codigos = [...abiertas.keys()];
  const porCliente: Array<{ clienteId: number; propios: string[]; faltan: string[] }> = [];
  if (codigos.length) {
    for (const clienteId of new Set(organismos.map(o => o.cliente_id))) {
      const orgs = new Set(organismos.filter(o => o.cliente_id === clienteId).map(o => o.codigo_organismo));
      const propios = codigos.filter(c => orgs.has(abiertas.get(c)!.org));
      if (!propios.length) continue;
      const [ya] = await pool.query(
        `SELECT licitacion_codigo AS c FROM alertas_licitaciones WHERE cliente_id = ? AND licitacion_codigo IN (?)
         UNION SELECT licitacion_codigo FROM licitaciones_observadas WHERE cliente_id = ? AND eliminada = 1 AND licitacion_codigo IN (?)`,
        [clienteId, propios, clienteId, propios]) as any[];
      const set = new Set((ya as Array<{ c: string }>).map(r => r.c));
      porCliente.push({ clienteId, propios, faltan: propios.filter(c => !set.has(c)) });
    }
  }

  // 3) Detalle (organismo, monto, fecha de publicación) solo de lo que se va a insertar.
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

  // 4) Marcar como observadas e insertar una alerta por administrador (así les llega en el resumen del radar).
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
      codigosOrg.forEach(c => fallidos.add(c));
      console.error(`[observados] cliente ${clienteId}:`, String(e));
    }
  }

  // 5) Avance de la primera carga (si algo falló, se reintenta en la próxima corrida).
  for (const o of organismos) {
    const hasta = cubiertos.get(o.codigo_organismo)!;
    if (!fallidos.has(o.codigo_organismo) && hasta > o.dias_cubiertos) {
      await pool.query(`UPDATE organismos_observados SET dias_cubiertos = ? WHERE id = ?`, [hasta, o.id]);
    }
  }
  return stats;
}
