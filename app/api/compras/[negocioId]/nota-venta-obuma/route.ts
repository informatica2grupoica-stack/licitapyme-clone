// app/api/compras/[negocioId]/nota-venta-obuma/route.ts
// Notas de venta que el equipo ya hizo en Obuma para este negocio (se reconocen por el centro de costo de la licitación) y sus etiquetas.
// SOLO LECTURA en Obuma. Solo negocios de empresas con Obuma (Inversiones Claro y Comercial MP).
// GET            → lista de notas del negocio.
// GET ?notaId=…&documento=1 → PDF de consulta de la nota (para verla en miniatura).
// GET ?notaId=…  → PDF de etiquetas de esa nota (opciones por query: formato, bultos, logo, items, sku, cantidad, nombre, nroNota, cliente, direccion, licitacion; &descargar=1).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeVerCompras } from '@/app/api/compras/[negocioId]/route';
import { negocioEsDeClaro } from '@/app/lib/compras-guia-despacho-obuma';
import { buscarCentroCostoPorLicitacion, listarNotasVentaObuma, notaVentaObumaPorId } from '@/app/lib/obuma';
import { leerOpcionesEtiqueta } from '@/app/lib/compras-etiqueta-core';
import { generarPdfEtiquetas } from '@/app/lib/compras-etiqueta-pdf';
import { emisorDeNegocio } from '@/app/lib/compras-nota-venta';
import { generarPdfNotaVenta } from '@/app/lib/compras-nota-venta-pdf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

async function acceso(request: NextRequest, negocioId: string) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  if (!userId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return { error: NextResponse.json({ error: 'negocioId inválido' }, { status: 400 }) };
  const asignacion = await obtenerAsignacion(id);
  if (!asignacion) return { error: NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 }) };
  if (!(await puedeVerCompras(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
    return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  if (!(await negocioEsDeClaro(id))) return { error: NextResponse.json({ error: 'Las notas de venta de Obuma solo están disponibles para Inversiones Claro y Comercial MP.' }, { status: 403 }) };
  return { id };
}

/** Código de la licitación y su centro de costo de Obuma. */
async function contexto(negocioId: number) {
  const [rows] = await pool.query('SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
  const codigo: string | null = (rows as any[])[0]?.licitacion_codigo || null;
  const cc = codigo ? await buscarCentroCostoPorLicitacion(codigo).catch(() => null) : null;
  return { codigo, centroCostoId: cc?.id ?? null };
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const ctx = await contexto(a.id);
    if (!ctx.centroCostoId) return NextResponse.json({ success: true, notas: [], aviso: 'No encontré el centro de costo de esta licitación en Obuma.' });
    const sp = request.nextUrl.searchParams;
    const notas = (await listarNotasVentaObuma(sp.get('actualizar') === '1')).filter(n => n.centroCostoId === ctx.centroCostoId);

    const notaId = sp.get('notaId');
    if (!notaId) return NextResponse.json({ success: true, notas });

    // Anti-IDOR: la nota debe ser de ESTE negocio (mismo centro de costo), no cualquiera de Obuma.
    if (!notas.some(n => n.id === notaId)) return NextResponse.json({ error: 'Esa nota de venta no es de este negocio.' }, { status: 404 });
    const nota = await notaVentaObumaPorId(notaId);
    if (!nota) return NextResponse.json({ error: 'Obuma no devolvió esa nota de venta.' }, { status: 404 });
    const { emisor, logo } = await emisorDeNegocio(a.id);
    const responder = (pdf: Uint8Array, nombre: string) => new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
        'Content-Disposition': `${sp.get('descargar') === '1' ? 'attachment' : 'inline'}; filename="${nombre}-${nota.folio}.pdf"`,
      },
    });
    if (sp.get('documento') === '1') {
      return responder(await generarPdfNotaVenta({
        titulo: `Nota de venta N° ${nota.folio}`, aviso: 'Copia de consulta armada en LICITANK con los datos de Obuma. No es un documento tributario.',
        // La fecha sale de la lista (aaaa-mm-dd); el detalle de Obuma la trae en otro formato.
        fecha: (notas.find(n => n.id === notaId)?.fecha ?? '').split('-').reverse().join('-'), licitacion: ctx.codigo, cliente: nota.cliente, direccionDespacho: nota.cliente.direccion,
        observacion: nota.observacion, lineas: nota.lineas, neto: nota.neto, iva: nota.total - nota.neto, total: nota.total,
      }, emisor, await logo()), 'nota-de-venta');
    }
    const opciones = leerOpcionesEtiqueta(sp);
    const pdf = await generarPdfEtiquetas({
      folioNota: nota.folio, clienteRazonSocial: nota.cliente.razonSocial, clienteDireccion: nota.cliente.direccion, direccionDespacho: nota.cliente.direccion,
      licitacion: ctx.codigo, lineas: nota.lineas.filter(l => l.cantidad > 0).map(l => ({ sku: l.sku, nombre: l.nombre, cantidad: l.cantidad })),
    }, opciones, opciones.logo ? await logo() : null);
    return responder(pdf, 'etiquetas-nota-venta');
  } catch (error) {
    console.error('[compras/nota-venta-obuma][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron cargar las notas de venta de Obuma.') }, { status: 500 });
  }
}
