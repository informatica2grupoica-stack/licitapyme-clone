// app/lib/compras-solicitud-cierre.ts
// Cada vez que se registra o se quita un pago de una OC (a mano o con «Buscar pagos»), sus solicitudes de pago se ajustan solas:
// cubierta → PAGADO y aviso a quien la pidió; si se quita el pago, vuelve a quedar abierta. Reglas en compras-solicitud-pago-core.ts.
// Archivo aparte para no armar un ciclo con compras-pagos-oc.ts. Nunca frena el pago: si algo falla, solo queda en el registro.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { avisarPagoFuera } from '@/app/lib/compras-pago-canales';
import { estadoSegunPagos, repartirPagos, type EstadoSolicitud } from '@/app/lib/compras-solicitud-pago-core';

const FMT = "'%Y-%m-%d %H:%i:%s'";

export async function ajustarSolicitudes(negocioId: number, ocFolio: string, actor: { id: number; nombre: string | null }): Promise<void> {
  try {
    const [sol] = await pool.query(
      `SELECT s.id, s.cliente_id, s.estado, s.monto, s.creado_por, s.creado_por_nombre, s.proveedor_nombre, DATE_FORMAT(s.created_at, ${FMT}) AS createdAt, DATE_FORMAT(s.subido_at, ${FMT}) AS subidoAt,
              n.licitacion_codigo AS codigo, n.licitacion_nombre AS nombre
         FROM compras_solicitud_pago s JOIN negocios n ON n.id = s.negocio_id AND n.cliente_id = s.cliente_id
        WHERE s.negocio_id = ? AND s.oc_folio = ? AND s.estado IN ('POR_REVISAR','SUBIDO','PAGADO')`, [negocioId, ocFolio]) as any;
    if (!(sol as any[]).length) return;
    const [pagos] = await pool.query(
      `SELECT id, monto, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, DATE_FORMAT(created_at, ${FMT}) AS createdAt FROM compras_oc_pago WHERE negocio_id = ? AND oc_folio = ?`, [negocioId, ocFolio]) as any;
    const filas = (sol as any[]).map(s => ({ ...s, monto: Number(s.monto), estado: s.estado as EstadoSolicitud }));
    const cubierto = repartirPagos(filas, (pagos as any[]).map(p => ({ ...p, monto: Number(p.monto) })));
    for (const s of filas) {
      const nuevo = estadoSegunPagos(s, cubierto.get(s.id) ?? 0);
      if (nuevo === s.estado) continue;
      const [r] = await pool.query('UPDATE compras_solicitud_pago SET estado = ?, pagado_at = ? WHERE id = ? AND estado = ?',
        [nuevo, nuevo === 'PAGADO' ? ahoraChileSQL() : null, s.id, s.estado]) as any;
      if (!r.affectedRows || nuevo !== 'PAGADO' || Number(s.creado_por) === actor.id) continue;
      if (process.env.NODE_ENV !== 'production' || /^(1|true)$/i.test(process.env.COMPRAS_AVISOS_SOLO_YO || '')) continue;
      const mensaje = `Ya se pagó la OC ${ocFolio} de ${s.proveedor_nombre ?? 'proveedor'} por $${s.monto.toLocaleString('es-CL')} (${s.codigo}).`, url = `/compras/${negocioId}?fase=compra`;
      await registrarEvento({
        tipo: 'COMPRAS_SOLICITUD_PAGO', licitacionCodigo: s.codigo, licitacionNombre: s.nombre, usuarioId: s.creado_por, usuarioNombre: s.creado_por_nombre,
        actorId: actor.id, actorNombre: actor.nombre,
        mensaje: mensaje.slice(0, 490),
        metadata: { negocio_id: negocioId, folios: [ocFolio], paso: 'pagado', url },
      });
      void avisarPagoFuera(Number(s.cliente_id), [Number(s.creado_por)], { paso: 'pagado', codigo: s.codigo, mensaje, url });
    }
  } catch (e) { console.error('[solicitudes-pago][cierre]', String(e).slice(0, 200)); }
}
