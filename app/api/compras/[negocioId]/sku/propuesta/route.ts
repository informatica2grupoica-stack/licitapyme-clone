// app/api/compras/[negocioId]/sku/propuesta/route.ts
// Propuesta de subcategoría y nombre de Obuma para revisar ANTES de crear los SKU. No escribe nada (POST porque gasta una lectura de IA).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { proponerSkus, verificarSkus, buscarMismoArticulo } from '@/app/lib/compras-sku-propuesta';
import { puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Params = { params: Promise<{ negocioId: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const userId = parseInt(request.headers.get('x-user-id') || '');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const id = parseInt((await params).negocioId);

  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarCompras(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    const body = await request.json().catch(() => ({}));
    // Con `verificar` no se propone nada: se buscan en Obuma los nombres que se van a crear (sin IA).
    if (Array.isArray(body.verificar)) {
      const filas = body.verificar.slice(0, 500).map((f: any) => ({ productoId: Number(f?.productoId), nombre: String(f?.nombre || '').slice(0, 200), subcategoriaId: String(f?.subcategoriaId || '').replace(/\D/g, '') }));
      return NextResponse.json({ success: true, ...(await verificarSkus(id, filas)) });
    }
    // Con `mismo` la IA busca si el producto ya está en Obuma con otro nombre.
    if (Array.isArray(body.mismo)) {
      const items = body.mismo.slice(0, 8).map((f: any) => ({ id: Number(f?.productoId), nombre: String(f?.nombre || '').slice(0, 200), detalle: String(f?.detalle || '').slice(0, 400) }));
      return NextResponse.json({ success: true, hallazgos: await buscarMismoArticulo(items) });
    }
    const productoId = Number(body.productoId) || undefined;
    return NextResponse.json({ success: true, ...(await proponerSkus(id, productoId)) });
  } catch (error) {
    console.error('[compras/sku/propuesta][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo armar la propuesta de SKU.') }, { status: 500 });
  }
}
