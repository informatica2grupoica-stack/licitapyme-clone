// app/api/negocios/[id]/avance/route.ts
// GET → en qué va el negocio (productos con costo, cotización y aprobación; documentos de la oferta), para la franja
// «Siguiente paso» y sus barras. Nunca montos: la ve cualquiera que tenga acceso al negocio.
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { codigoDocsDeNegocio, negocioEsDeMiEmpresa } from '@/app/lib/tenant';
import pool from '@/app/lib/db';
import { getAuthedUser, permisosCrudosDeUsuario, puedeVerNegocioAsignado } from '@/app/lib/api-auth';
import { cargarEstadoCosteo, lineasAuditables } from '@/app/lib/auditor-opciones';
import { evaluarAvance } from '@/app/lib/auditor-opciones-core';
import { estadosDeLineas } from '@/app/lib/auditor-lineas';
import { documentosDeLaOferta } from '@/app/lib/auditor-prepostulacion';
import { presupuestoNeto } from '@/app/lib/auditor-compras';
import { anexosEnDocumentos, documentosPropiosDeOferta, esDocumentoSuelto, type DocPropio } from '@/app/lib/anexos-traer';
import { compararPresupuesto, type AvanceNegocio } from '@/app/lib/negocio-siguiente-paso';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const usuario = await getAuthedUser(request);
  if (!usuario) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { id } = await params;
  if (!(await negocioEsDeMiEmpresa(request, id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  const [neg] = await pool.query<RowDataPacket[]>('SELECT asignado_a, licitacion_codigo FROM negocios WHERE id = ?', [id]);
  if (!neg[0]) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  if (!(await puedeVerNegocioAsignado(usuario.id, usuario.rol, neg[0].asignado_a))) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

  const estado = await cargarEstadoCosteo(Number(id));
  const todas = lineasAuditables(estado);
  const [estadosLinea, documentos, permisos, tope, [propios], [ops]] = await Promise.all([
    estadosDeLineas(Number(id)),
    documentosDeLaOferta(Number(id)),
    usuario.rol === 'admin' ? null : permisosCrudosDeUsuario(usuario.id),
    estado ? presupuestoNeto(Number(id), estado) : null,
    codigoDocsDeNegocio(Number(id), neg[0].licitacion_codigo).then(cod => pool.query<RowDataPacket[]>(
      `SELECT id, documento_nombre, documento_url_local, categoria, subcategoria FROM documentos_cache WHERE licitacion_codigo = ? AND categoria = 'DOCUMENTOS_PROPIOS' ORDER BY id`, [cod])),
    pool.query<RowDataPacket[]>(
      `SELECT o.fila_id, o.estado,
              (SELECT e.tipo FROM auditor_evento e WHERE e.opcion_id = o.id AND e.tipo IN ('aprobacion_solicitada', 'aprobada', 'rechazada') ORDER BY e.id DESC LIMIT 1) AS ultimo,
              (SELECT e.detalle FROM auditor_evento e WHERE e.opcion_id = o.id AND e.tipo = 'rechazada' ORDER BY e.id DESC LIMIT 1) AS motivo
         FROM auditor_opcion o WHERE o.negocio_id = ? AND o.estado <> 'descartada' ORDER BY o.actualizado_at DESC`, [id]),
  ]);
  const opciones = new Map<string, RowDataPacket[]>();
  for (const o of ops) opciones.set(String(o.fila_id), [...(opciones.get(String(o.fila_id)) ?? []), o]);
  const con = (filaId: string, ...estados: string[]) => (opciones.get(filaId) ?? []).some(o => estados.includes(o.estado));
  // Lo marcado «No oferto» en el Auditor no se cuenta: si no, las barras nunca se llenan.
  const lineas = todas.filter(l => !estadosLinea.get(l.id)?.noOfertada);
  const sinAprobar = lineas.filter(l => !con(l.id, 'aprobada'));
  // Rechazada = lo último que pasó con una opción fue el rechazo y nadie eligió ni mandó otra en su lugar.
  const rechazos = sinAprobar.filter(l => !con(l.id, 'definitiva', 'en_aprobacion')).flatMap(l => (opciones.get(l.id) ?? []).filter(o => o.ultimo === 'rechazada').slice(0, 1));
  const auditor = evaluarAvance({
    modalidad: estado?.modalidad ?? null,
    lineas: todas.map(l => ({ filaId: l.id, item: l.item, lineaReal: l.lineaReal, noOfertada: !!estadosLinea.get(l.id)?.noOfertada, tieneAprobada: con(l.id, 'aprobada') })),
  });
  const venta = (ls: typeof lineas) => ls.reduce((s, l) => s + (l.precioVentaUnitario ?? 0) * (l.cantidad ?? 0), 0);
  const grupos = estado?.grupos ?? [];
  const presupuesto = compararPresupuesto({
    tope: tope?.neto ?? null, venta: venta(lineas), sinPrecio: lineas.filter(l => !l.precioVentaUnitario).length,
    lineaPasa: grupos.some(g => {
      if (g.ofertamos === false || !g.presupuestoNeto) return false;
      const ids = new Set(g.filas.map(f => f.id));
      return venta(lineas.filter(l => ids.has(l.id))) > g.presupuestoNeto;
    }),
    // Con el presupuesto escrito por línea, el tope ya es solo el de las líneas que se ofertan.
    parcial: tope?.nivel === 'proyecto' && (grupos.some(g => g.ofertamos === false) || lineas.length < todas.length),
  });
  const conArchivo = (d: typeof documentos[number]) => d.documentos.length > 0 || d.estado === 'APROBADO';
  // Muchos anexos se hacen fuera y quedan solo en Documentos: se reconocen por su número.
  const urls = new Set(documentos.flatMap(d => d.documentos.map(x => x.url)));
  const enDocumentos = anexosEnDocumentos(documentosPropiosDeOferta(propios as DocPropio[]).filter(d => esDocumentoSuelto(d, urls)), documentos.filter(d => !conArchivo(d)).map(d => ({ id: d.itemId, titulo: d.titulo })));
  const avance: AvanceNegocio = {
    productos: lineas.length,
    sinCosto: lineas.filter(l => !l.costoRegistradoNeto).length,
    sinCotizacion: lineas.filter(l => !opciones.has(l.id)).length,
    sinAprobar: sinAprobar.length,
    cotizados: lineas.filter(l => l.costoRegistradoNeto && opciones.has(l.id)).length,
    presupuesto,
    enAprobacion: sinAprobar.filter(l => con(l.id, 'en_aprobacion')).length,
    rechazados: rechazos.length,
    motivoRechazo: !permisos || permisos.auditor_compra || permisos.auditor_tecnico ? rechazos[0]?.motivo ?? null : null,
    aviso: todas.length && !sinAprobar.length && !auditor.puede ? auditor.mensaje : null,
    anexos: documentos.map(d => ({ titulo: d.titulo, listo: d.estado !== 'OBSERVADO' && (conArchivo(d) || enDocumentos.has(d.itemId)), observado: d.estado === 'OBSERVADO', archivo: enDocumentos.get(d.itemId) })),
  };
  return NextResponse.json({ avance });
}
