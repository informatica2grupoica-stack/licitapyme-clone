// app/lib/negocio-etapa.ts
// CAMBIO DE ETAPA de un negocio: un solo camino para el selector (PATCH /api/negocios/[id]) y para el comentario con etapa
// (POST .../comentarios). Antes el comentario solo escribía el estado: postular así no guardaba la fecha ni congelaba el costeo,
// «Posible adj.» no abría Compras y «Descartada» quedaba sin motivo (prueba QA 23-dic-2026).
// Quien llama ya revisó permisos, avance permitido y viabilidad; aquí se guarda y se disparan los efectos.
import pool from '@/app/lib/db';
import { registrarActividad } from '@/app/lib/actividad';
import { registrarEvento } from '@/app/lib/historial';
import { enviarCorreoEtapaAnexos } from '@/app/lib/email';
import { normalizarEstado } from '@/app/lib/pipeline';
import { congelarAuditorSiCorresponde } from '@/app/lib/congelamiento';
import { sincronizarPrecompraConEstado } from '@/app/lib/compras';
import { clienteTieneModulo } from '@/app/lib/tenant';
import { ahoraChileSQL } from '@/app/lib/tz';

/**
 * Avisa (campana + correo) a los perfiles con permiso 'alertas_anexos' (ej. Fernando)
 * que una licitación ENTRÓ a la etapa ANEXOS. Best-effort: nunca lanza ni bloquea el PATCH.
 * No auto-notifica a quien hizo el cambio.
 */
async function notificarEtapaAnexos(p: {
  clienteId: number;   // solo se avisa a perfiles de la MISMA empresa
  actorId: number | null;
  codigo: string; nombre?: string | null;
  organismo?: string | null; monto?: number | null; cierre?: string | null;
}): Promise<void> {
  try {
    const [urows] = await pool.query(
      `SELECT id, nombre, email, permisos FROM usuarios WHERE activo = TRUE AND cliente_id = ?`, [p.clienteId],
    );
    const destinatarios = (urows as any[]).filter(u => {
      if (Number(u.id) === Number(p.actorId)) return false; // no auto-notificar al actor
      let perm = u.permisos;
      if (typeof perm === 'string') { try { perm = JSON.parse(perm); } catch { perm = null; } }
      return !!(perm && perm.alertas_anexos);
    });
    if (destinatarios.length === 0) return;

    // Nombre de quién movió la licitación a ANEXOS.
    let actorNombre = 'Alguien';
    if (p.actorId) {
      const [aRows] = await pool.query(`SELECT nombre, email FROM usuarios WHERE id = ?`, [p.actorId]);
      const a = (aRows as any[])[0];
      actorNombre = a?.nombre || a?.email || 'Alguien';
    }

    for (const d of destinatarios) {
      // Campana en tiempo real (siempre, no requiere SMTP).
      registrarEvento({
        tipo: 'ETAPA_ANEXOS',
        licitacionCodigo: p.codigo, licitacionNombre: p.nombre,
        usuarioId: d.id, usuarioNombre: d.nombre || d.email || null,
        actorId: p.actorId, actorNombre,
        mensaje: `${actorNombre} movió ${p.nombre || p.codigo} a la etapa ANEXOS`,
        metadata: { licitacion_codigo: p.codigo, etapa: 'ANEXOS' },
      }).catch(() => {});
      // Correo (best-effort, si el SMTP está configurado).
      if (d.email) {
        enviarCorreoEtapaAnexos({
          to: d.email, nombre: d.nombre, codigo: p.codigo,
          licitacionNombre: p.nombre, organismo: p.organismo,
          monto: p.monto, cierre: p.cierre, actorNombre,
        }).catch(() => {});
      }
    }
  } catch (e) {
    console.warn('[negocio-etapa] notificarEtapaAnexos:', String(e));
  }
}

export interface NegocioParaEtapa {
  asignado_a: number | null; licitacion_codigo: string; licitacion_nombre: string | null; licitacion_organismo?: string | null;
  licitacion_monto?: number | null; licitacion_cierre?: string | null; estado_pipeline: string | null;
}

/** `motivo` es obligatorio para DESCARTADA (lo valida quien llama). `comentarMotivo`: deja el motivo como comentario (el que ya viene de un comentario no se repite). */
export async function aplicarCambioEtapa(p: {
  negocioId: number; neg: NegocioParaEtapa; clienteId: number; estado: string | null; etapaId: number | null; motivo: string;
  userId: number; nombreActor: string; comentarMotivo: boolean;
}): Promise<void> {
  const { negocioId, neg, estado, motivo, userId } = p;
  const antes = normalizarEstado(neg.estado_pipeline), despues = normalizarEstado(estado);
  // created_at/updated_at/descarte_at EXPLÍCITOS en hora de pared de Chile: el DEFAULT/NOW() del servidor MySQL puede ir atrás.
  const ahora = ahoraChileSQL();
  if (estado === 'DESCARTADA') {
    await pool.query(
      `UPDATE negocios SET estado_pipeline = 'DESCARTADA', etapa_id = NULL, descarte_motivo = ?,
              descarte_por = ?, descarte_at = ?, updated_at = ? WHERE id = ?`,
      [motivo.slice(0, 500), userId, ahora, ahora, negocioId],
    );
    // Deja el motivo también en el hilo de comentarios del negocio (best-effort).
    if (p.comentarMotivo) await pool.query(
      `INSERT INTO comentarios_negocio (negocio_id, usuario_id, comentario, created_at) VALUES (?, ?, ?, ?)`,
      [negocioId, userId, `Descartada — motivo: ${motivo}`, ahora],
    ).catch(() => { /* si la tabla no existe, no bloquea el descarte */ });
  } else {
    // Cualquier otro estado limpia los metadatos de descarte previos.
    await pool.query(
      `UPDATE negocios SET estado_pipeline = ?, etapa_id = ?, descarte_motivo = NULL,
              descarte_por = NULL, descarte_at = NULL, updated_at = ? WHERE id = ?`,
      [estado, p.etapaId, ahora, negocioId],
    );
  }
  registrarActividad({
    usuarioId: userId, accion: 'cambio_pipeline',
    entidadTipo: 'negocio', entidadId: String(negocioId),
    descripcion: estado === 'DESCARTADA'
      ? `Descartó "${neg.licitacion_nombre || neg.licitacion_codigo}": ${motivo}`
      : `Cambió el estado de "${neg.licitacion_nombre || neg.licitacion_codigo}" a ${estado || '—'}`,
    metadata: { licitacion_codigo: neg.licitacion_codigo, estado_pipeline: estado, motivo: motivo || undefined },
  });

  // Alerta a los perfiles con permiso 'alertas_anexos' SOLO en la transición hacia ANEXOS. Fire-and-forget.
  if (despues === 'ANEXOS' && antes !== 'ANEXOS') {
    notificarEtapaAnexos({
      clienteId: p.clienteId, actorId: userId, codigo: neg.licitacion_codigo, nombre: neg.licitacion_nombre,
      organismo: neg.licitacion_organismo, monto: neg.licitacion_monto, cierre: neg.licitacion_cierre,
    }).catch(() => {});
  }

  if (despues === 'POSTULADA' && antes !== 'POSTULADA') {
    // Congelamiento del Auditor Técnico al postular (Fase 7, spec §12.1) — fire-and-forget, idempotente (INSERT IGNORE).
    if (await clienteTieneModulo(p.clienteId, 'auditor'))
      congelarAuditorSiCorresponde(negocioId, neg.licitacion_codigo, userId, p.nombreActor).catch(() => {});
    // Sella la FECHA DE POSTULACIÓN (migración 76). Solo la primera vez: si se revierte y se vuelve a postular, se conserva la original.
    await pool.query(`UPDATE negocios SET postulada_en = ? WHERE id = ? AND postulada_en IS NULL`, [ahora, negocioId])
      .catch(() => { /* columna inexistente → sin fecha, la UI muestra "—" */ });
  }

  // PRE-COMPRA: POSIBLE ADJ abre Compras antes de la adjudicación firme; ADJUDICADA la confirma
  // y cualquier otro estado la cierra «sin adjudicar». Fire-and-forget.
  if (despues !== antes) sincronizarPrecompraConEstado(negocioId, neg.licitacion_codigo, neg.asignado_a ?? null, estado).catch(() => {});
}
