// app/api/negocios/[id]/comentarios/route.ts
// Hilo de comentarios de un negocio
// pipeline_estado: cuando se envía, también actualiza negocios.estado_pipeline
import { resolverClaveEtapa } from '@/app/lib/etapas-cliente';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import { negocioEsDeMiEmpresa } from '@/app/lib/tenant';
import pool from '@/app/lib/db';
import { registrarActividad } from '@/app/lib/actividad';
import { registrarEvento } from '@/app/lib/historial';
import { puedeVerNegocioAsignado, tienePermiso } from '@/app/lib/api-auth';
import { ahoraChileSQL } from '@/app/lib/tz';
import { puedeCambiarEstadoPipeline } from '@/app/lib/pipeline';
import { bloqueoEnProceso } from '@/app/lib/viabilidad-vista';
import { aplicarCambioEtapa } from '@/app/lib/negocio-etapa';

function getUser(req: NextRequest) {
  const id  = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  return { id: id ? parseInt(id) : null, rol };
}

type Params = { params: Promise<{ id: string }> };

// GET — lista de comentarios del negocio
export async function GET(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const { id } = await params;
  if (!(await negocioEsDeMiEmpresa(request, id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });

  try {
    // Verificar acceso
    const [negRows] = await pool.query(
      `SELECT asignado_a FROM negocios WHERE id = ? AND activo = TRUE`, [id]
    ) as any;
    if (!(negRows as any[]).length)
      return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    if (!(await puedeVerNegocioAsignado(userId, rol, (negRows as any[])[0].asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

    // pipeline_estado puede no existir si migration-5 no ha sido ejecutada
    let rows: any[];
    try {
      const [r] = await pool.query(
        `SELECT c.id, c.comentario, c.created_at, c.pipeline_estado,
                (c.comentario LIKE 'Mercado Público marcó la licitación como %') AS es_sistema,
                u.id AS usuario_id, u.nombre AS usuario_nombre, u.email AS usuario_email,
                e.id AS etiqueta_id, e.nombre AS etiqueta_nombre, e.color AS etiqueta_color
         FROM comentarios_negocio c
         JOIN usuarios u ON u.id = c.usuario_id
         LEFT JOIN etiquetas e ON e.id = c.etiqueta_id
         WHERE c.negocio_id = ?
         ORDER BY c.created_at ASC`,
        [id]
      );
      rows = r as any[];
    } catch {
      // Fallback sin columna pipeline_estado (migration-5 no ejecutada)
      const [r] = await pool.query(
        `SELECT c.id, c.comentario, c.created_at, NULL AS pipeline_estado,
                (c.comentario LIKE 'Mercado Público marcó la licitación como %') AS es_sistema,
                u.id AS usuario_id, u.nombre AS usuario_nombre, u.email AS usuario_email,
                e.id AS etiqueta_id, e.nombre AS etiqueta_nombre, e.color AS etiqueta_color
         FROM comentarios_negocio c
         JOIN usuarios u ON u.id = c.usuario_id
         LEFT JOIN etiquetas e ON e.id = c.etiqueta_id
         WHERE c.negocio_id = ?
         ORDER BY c.created_at ASC`,
        [id]
      );
      rows = r as any[];
    }

    return NextResponse.json({ success: true, comentarios: rows });
  } catch (error) {
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

// POST — agregar comentario (con pipeline_estado opcional)
export async function POST(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const { id } = await params;
  if (!(await negocioEsDeMiEmpresa(request, id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });

  try {
    const { comentario, etiqueta_id, pipeline_estado } = await request.json();
    if (!comentario?.trim())
      return NextResponse.json({ error: 'El comentario no puede estar vacío' }, { status: 400 });

    // Verificar acceso
    const [negRows] = await pool.query(
      `SELECT asignado_a, cliente_id, licitacion_codigo, licitacion_nombre, licitacion_organismo, licitacion_monto, licitacion_cierre, estado_pipeline
         FROM negocios WHERE id = ? AND activo = TRUE`, [id]
    ) as any;
    if (!(negRows as any[]).length)
      return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    const negocio = (negRows as any[])[0];
    if (!(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

    // Ver un negocio ajeno alcanza para comentar, no para moverlo de etapa: misma regla que el PATCH.
    if (pipeline_estado && Number(negocio.asignado_a) !== userId && !(await tienePermiso(request, 'editar_otros_negocios')))
      return NextResponse.json({ error: 'Este negocio está asignado a otra persona: puedes comentar, pero no cambiarle la etapa.' }, { status: 403 });

    // Etapa propia de la empresa (`E<id>`, migration-199): la lógica usa su etapa BASE; el comentario guarda la clave tal cual para mostrarla.
    let estadoBase: string | null = pipeline_estado || null;
    let etapaIdNueva: number | null = null;
    if (pipeline_estado) {
      const r = await resolverClaveEtapa(Number(negocio.cliente_id ?? 1), pipeline_estado);
      if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 });
      estadoBase = r.base; etapaIdNueva = r.etapaId;
    }

    // Los asistentes (no admin) solo pueden AVANZAR en el pipeline al comentar — misma regla
    // que el PATCH de /api/negocios/[id] (ver puedeCambiarEstadoPipeline).
    if (pipeline_estado && !(await tienePermiso(request, 'retroceder_pipeline'))) {
      const chequeo = puedeCambiarEstadoPipeline(negocio.estado_pipeline, estadoBase, false);
      if (!chequeo.permitido) {
        return NextResponse.json({ error: chequeo.motivo }, { status: 403 });
      }
    }

    // Comentar con etapa también cambia el negocio: misma exigencia de viabilidad revisada que el PATCH.
    if (pipeline_estado) {
      const bloqueo = await bloqueoEnProceso({ usuarioId: userId, clienteId: Number(negocio.cliente_id ?? 1), codigo: negocio.licitacion_codigo, antes: negocio.estado_pipeline, despues: estadoBase });
      if (bloqueo) return NextResponse.json({ error: bloqueo.error }, { status: bloqueo.status });
    }

    // El cambio de etapa va primero y por el mismo camino que el selector (fecha de postulación, congelamiento, Compras, avisos): si falla, no queda
    // un comentario diciendo que se cambió. Al descartar, el comentario ES el motivo.
    let nuevoEstado: string | null = null;
    if (pipeline_estado) {
      await aplicarCambioEtapa({
        negocioId: Number(id), neg: negocio, clienteId: Number(negocio.cliente_id ?? 1), estado: estadoBase, etapaId: etapaIdNueva,
        motivo: estadoBase === 'DESCARTADA' ? comentario.trim() : '', userId, nombreActor: request.headers.get('x-user-nombre') || 'Usuario', comentarMotivo: false,
      });
      nuevoEstado = pipeline_estado;
    }

    // Insertar comentario. created_at EXPLÍCITO en hora de pared de Chile: el DEFAULT
    // CURRENT_TIMESTAMP lo pone el servidor MySQL de Bluehost (UTC-6), 2h atrás de Chile.
    let insertId: number;
    try {
      const [result] = await pool.query(
        `INSERT INTO comentarios_negocio (negocio_id, usuario_id, etiqueta_id, pipeline_estado, comentario, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, userId, etiqueta_id || null, pipeline_estado || null, comentario.trim(), ahoraChileSQL()]
      );
      insertId = (result as any).insertId;
    } catch {
      // Fallback: sin columna pipeline_estado
      const [result] = await pool.query(
        `INSERT INTO comentarios_negocio (negocio_id, usuario_id, etiqueta_id, comentario, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [id, userId, etiqueta_id || null, comentario.trim(), ahoraChileSQL()]
      );
      insertId = (result as any).insertId;
    }

    // Actualizar updated_at del negocio (hora de pared de Chile, no NOW() del servidor MySQL)
    await pool.query(`UPDATE negocios SET updated_at = ? WHERE id = ?`, [ahoraChileSQL(), id]);

    registrarActividad({
      usuarioId: userId, accion: 'comentario_negocio',
      entidadTipo: 'negocio', entidadId: String(id),
      descripcion: `Comentó en "${negocio.licitacion_nombre || negocio.licitacion_codigo}"`,
      metadata: { licitacion_codigo: negocio.licitacion_codigo, comentario: comentario.trim().slice(0, 200), pipeline_estado: estadoBase && nuevoEstado ? estadoBase : nuevoEstado },
    });

    // Campana: avisar al perfil asignado que comentaron su licitación (si no es él mismo).
    if (Number(negocio.asignado_a) !== Number(userId)) {
      (async () => {
        try {
          const [aRows] = await pool.query(`SELECT nombre, email FROM usuarios WHERE id = ?`, [userId]);
          const actorNombre = (aRows as any[])[0]?.nombre || (aRows as any[])[0]?.email || 'Alguien';
          const snippet = comentario.trim().replace(/\s+/g, ' ').slice(0, 120);
          await registrarEvento({
            tipo: 'COMENTARIO',
            licitacionCodigo: negocio.licitacion_codigo, licitacionNombre: negocio.licitacion_nombre,
            usuarioId: Number(negocio.asignado_a), usuarioNombre: null,
            actorId: userId, actorNombre,
            mensaje: `${actorNombre} comentó: “${snippet}”`,
            metadata: { licitacion_codigo: negocio.licitacion_codigo, pipeline_estado: nuevoEstado },
          });
        } catch (e) { console.error('[comentarios] notif campana falló:', String(e)); }
      })();
    }

    return NextResponse.json({ success: true, id: insertId, nuevo_estado: nuevoEstado });
  } catch (error) {
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

// DELETE — eliminar comentario (solo el autor o admin)
export async function DELETE(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const { id: negocioId } = await params;
  if (!(await negocioEsDeMiEmpresa(request, negocioId))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  const { searchParams } = new URL(request.url);
  const comentarioId = searchParams.get('comentarioId');
  if (!comentarioId) return NextResponse.json({ error: 'comentarioId requerido' }, { status: 400 });

  try {
    if (rol === 'admin') {
      await pool.query(`DELETE FROM comentarios_negocio WHERE id = ? AND negocio_id = ?`, [comentarioId, negocioId]);
    } else {
      await pool.query(
        `DELETE FROM comentarios_negocio WHERE id = ? AND negocio_id = ? AND usuario_id = ?`,
        [comentarioId, negocioId, userId]
      );
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}
