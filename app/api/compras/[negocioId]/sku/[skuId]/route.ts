// app/api/compras/[negocioId]/sku/[skuId]/route.ts
// Un SKU ya creado. GET: sus datos (Licitank y Obuma en vivo) y qué pasaría al editarlo o eliminarlo. PATCH: editar.
// DELETE: quitarlo de Licitank y desactivarlo en Obuma si nadie más lo usa.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { editarSku, eliminarSku, fichaDeSku, type CambiosSku, type DatosObumaSku } from '@/app/lib/compras-sku-editar';
import { puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string; skuId: string }> };

/** Permisos comunes y la acción; `falla` es el mensaje cuando el error no se puede mostrar. */
async function conAcceso(request: NextRequest, { params }: Params, falla: string, accion: (negocioId: number, skuId: number, userId: number, nombre: string | null) => Promise<object>) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId, skuId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });
  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarCompras(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    return NextResponse.json({ success: true, ...(await accion(id, Number(skuId), userId, request.headers.get('x-user-nombre'))) });
  } catch (error: any) {
    console.error(`[compras/sku][${request.method}]`, String(error));
    return NextResponse.json({ error: mensajeSeguro(error, falla) }, { status: 400 });
  }
}

/** Solo los campos conocidos y con su tipo: lo demás del cuerpo se ignora. */
function leerCambios(b: any): CambiosSku {
  const texto = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const numero = (v: unknown) => (v == null ? undefined : Math.round(Number(v)));
  const logico = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
  const o = b?.obuma ?? {};
  const obuma: Partial<DatosObumaSku> = {
    nombre: texto(o.nombre), descripcion: texto(o.descripcion), categoriaId: texto(o.categoriaId), subcategoriaId: texto(o.subcategoriaId),
    costoNeto: numero(o.costoNeto), ventaNeta: numero(o.ventaNeta), paraVenta: logico(o.paraVenta), paraCompra: logico(o.paraCompra), inventariable: logico(o.inventariable),
  };
  return {
    skuPropio: texto(b?.skuPropio), marca: texto(b?.marca), modelo: texto(b?.modelo), proveedorNombre: texto(b?.proveedorNombre), skuProveedor: texto(b?.skuProveedor),
    obuma: Object.values(obuma).some(v => v !== undefined) ? obuma : undefined, confirmaCompartido: b?.confirmaCompartido === true,
  };
}

export const GET = (request: NextRequest, ctx: Params) =>
  conAcceso(request, ctx, 'No se pudo consultar Obuma.', async (id, skuId) => ({ ficha: await fichaDeSku(id, skuId) }));

const __PATCH = (request: NextRequest, ctx: Params) =>
  conAcceso(request, ctx, 'No se pudo editar el SKU.', async (id, skuId, userId, nombre) => editarSku(id, skuId, leerCambios(await request.json()), userId, nombre));

const __DELETE = (request: NextRequest, ctx: Params) =>
  conAcceso(request, ctx, 'No se pudo eliminar el SKU.', eliminarSku);

export const PATCH = conBitacoraCompras(__PATCH, 'PATCH');
export const DELETE = conBitacoraCompras(__DELETE, 'DELETE');
