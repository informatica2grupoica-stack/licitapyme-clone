// app/api/compras/[negocioId]/nota-venta-obuma/route.ts
// Notas de venta que el equipo ya hizo en Obuma para este negocio (se reconocen por el centro de costo de la licitación) y sus etiquetas.
// SOLO LECTURA en Obuma. Solo negocios de empresas con Obuma (Inversiones Claro y Comercial MP).
// GET            → lista de notas del negocio.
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
import { fetchSeguro } from '@/app/lib/url-segura';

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

/** Código de la licitación, logo de la empresa del negocio y centro de costo de Obuma. */
async function contexto(negocioId: number) {
  const [rows] = await pool.query(
    `SELECT n.licitacion_codigo, e.logo_url FROM negocios n LEFT JOIN empresas e ON e.id = n.empresa_id WHERE n.id = ? LIMIT 1`, [negocioId]) as any;
  const f = (rows as any[])[0] ?? {};
  const codigo: string | null = f.licitacion_codigo || null;
  const cc = codigo ? await buscarCentroCostoPorLicitacion(codigo).catch(() => null) : null;
  return { codigo, logoUrl: (f.logo_url as string | null) ?? null, centroCostoId: cc?.id ?? null };
}

async function logoDeEmpresa(url: string | null): Promise<{ bytes: Uint8Array; tipo: 'png' | 'jpg' } | null> {
  if (!url) return null;
  try {
    const r = await fetchSeguro(url);
    if (!r.ok) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    if (!b.length || b.length > 4_000_000) return null;
    if (b[0] === 0x89 && b[1] === 0x50) return { bytes: b, tipo: 'png' };
    if (b[0] === 0xff && b[1] === 0xd8) return { bytes: b, tipo: 'jpg' };
    return null;   // webp, svg… no se dibujan: la etiqueta sale sin logo
  } catch { return null; }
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
    const opciones = leerOpcionesEtiqueta(sp);
    const pdf = await generarPdfEtiquetas({
      folioNota: nota.folio, clienteRazonSocial: nota.cliente.razonSocial, clienteDireccion: nota.cliente.direccion, direccionDespacho: nota.cliente.direccion,
      licitacion: ctx.codigo, lineas: nota.lineas.filter(l => l.cantidad > 0).map(l => ({ sku: l.sku, nombre: l.nombre, cantidad: l.cantidad })),
    }, opciones, opciones.logo ? await logoDeEmpresa(ctx.logoUrl) : null);
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
        'Content-Disposition': `${sp.get('descargar') === '1' ? 'attachment' : 'inline'}; filename="etiquetas-nota-venta-${nota.folio}.pdf"`,
      },
    });
  } catch (error) {
    console.error('[compras/nota-venta-obuma][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron cargar las notas de venta de Obuma.') }, { status: 500 });
  }
}
