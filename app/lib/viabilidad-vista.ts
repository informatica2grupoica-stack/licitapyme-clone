// app/lib/viabilidad-vista.ts
// Qué pestañas de la Viabilidad ya vio una persona, y el bloqueo de «En proceso» que depende de eso (servidor).
import pool from '@/app/lib/db';
import type { RowDataPacket } from 'mysql2';
import { usaViabilidadDeICA } from '@/app/lib/tenant';
import { normalizarEstado } from '@/app/lib/pipeline';
import { enLista, faltaVerViabilidad } from '@/app/lib/viabilidad-pasos';

/** Secciones de la licitación que esta persona ya abrió (salen del historial: no hay tabla aparte). */
export async function seccionesVistas(usuarioId: number, codigo: string): Promise<string[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT metadata->>'$.k' AS k FROM actividad_usuario
      WHERE usuario_id = ? AND accion = 'ver_seccion' AND entidad_tipo = 'licitacion' AND entidad_id = ?`,
    [usuarioId, codigo],
  );
  return rows.map(r => String(r.k));
}

/**
 * «En proceso» EXIGE la viabilidad IA hecha y, si viene de «Asignado», que QUIEN DECIDE haya visto todas sus pestañas (dueño, 22-dic-2026).
 * Es la protección real: cubre la ficha, la lista, los comentarios con etapa y las llamadas directas a la API. null = puede pasar.
 * La exigencia es de la regla interna de ICA: solo aplica si la empresa usa esa viabilidad.
 */
export async function bloqueoEnProceso(p: { usuarioId: number; clienteId: number; codigo: string; antes: string | null; despues: string | null }): Promise<{ error: string; status: number } | null> {
  const antes = normalizarEstado(p.antes);
  if (normalizarEstado(p.despues) !== 'EN_PROCESO' || antes === 'EN_PROCESO') return null;
  if (!(await usaViabilidadDeICA(p.clienteId))) return null;
  // Fail-closed: si no se puede LEER (JOIN roto, JSON corrupto, etc.) no se asume que está bien (auditoría ago-2026).
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT informe_ejecutivo FROM viabilidad_licitacion WHERE licitacion_codigo = ? LIMIT 1`, [p.codigo]);
    const ie = typeof rows[0]?.informe_ejecutivo === 'string' ? JSON.parse(rows[0].informe_ejecutivo) : rows[0]?.informe_ejecutivo;
    const informe = ie?._informe_ia_v3 ?? ie?._informe_ia;
    if (!informe) return { error: 'Primero realiza el análisis de viabilidad IA antes de pasar la licitación a "En proceso".', status: 409 };
    if (antes !== 'ASIGNADO') return null;
    const faltan = faltaVerViabilidad(informe._schema === 'v4', await seccionesVistas(p.usuarioId, p.codigo));
    return faltan.length ? { error: `Antes de pasar a "En proceso" revisa toda la viabilidad. Te falta ver: ${enLista(faltan)}.`, status: 409 } : null;
  } catch (e) {
    console.error('[negocios] no se pudo verificar la viabilidad, se bloquea el cambio a EN_PROCESO:', String(e).slice(0, 200));
    return { error: 'No se pudo verificar el análisis de viabilidad IA, inténtalo de nuevo.', status: 503 };
  }
}
