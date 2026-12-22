// app/api/negocios/[id]/avance/route.ts
// GET → en qué va el negocio (cuántos productos sin costo, sin cotización y sin aprobar), para la franja
// «Siguiente paso». Solo cantidades, nunca montos: la ve cualquiera que tenga acceso al negocio.
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { negocioEsDeMiEmpresa } from '@/app/lib/tenant';
import pool from '@/app/lib/db';
import { getAuthedUser, puedeVerNegocioAsignado } from '@/app/lib/api-auth';
import { cargarEstadoCosteo, lineasAuditables } from '@/app/lib/auditor-opciones';
import type { AvanceNegocio } from '@/app/lib/negocio-siguiente-paso';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const usuario = await getAuthedUser(request);
  if (!usuario) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { id } = await params;
  if (!(await negocioEsDeMiEmpresa(request, id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  const [neg] = await pool.query<RowDataPacket[]>('SELECT asignado_a FROM negocios WHERE id = ?', [id]);
  if (!neg[0]) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  if (!(await puedeVerNegocioAsignado(usuario.id, usuario.rol, neg[0].asignado_a))) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

  const estado = await cargarEstadoCosteo(Number(id));
  const lineas = lineasAuditables(estado);
  const [ops] = await pool.query<RowDataPacket[]>(
    `SELECT fila_id, MAX(estado = 'aprobada') AS aprobada FROM auditor_opcion
      WHERE negocio_id = ? AND estado <> 'descartada' GROUP BY fila_id`, [id]);
  const opcion = new Map(ops.map(o => [String(o.fila_id), Number(o.aprobada) === 1]));
  // Solo el tope escrito en el costeo: es el que la persona confirmó.
  const sobrePresupuesto = (estado?.grupos ?? []).some(g => {
    if (g.ofertamos === false || !g.presupuestoNeto) return false;
    const ids = new Set(g.filas.map(f => f.id));
    return lineas.filter(l => ids.has(l.id)).reduce((s, l) => s + (l.precioVentaUnitario ?? 0) * (l.cantidad ?? 0), 0) > g.presupuestoNeto;
  });
  const avance: AvanceNegocio = {
    productos: lineas.length,
    sinCosto: lineas.filter(l => !l.costoRegistradoNeto).length,
    sinCotizacion: lineas.filter(l => !opcion.has(l.id)).length,
    sinAprobar: lineas.filter(l => !opcion.get(l.id)).length,
    sobrePresupuesto,
  };
  return NextResponse.json({ avance });
}
