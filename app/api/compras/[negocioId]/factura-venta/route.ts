// app/api/compras/[negocioId]/factura-venta/route.ts
// Factura de venta al cliente final: GET lista · POST (multipart: file, numero?, emitidaAt?, pagadaAt?) la sube y marca sola la tarea
// «Factura y cierre del proyecto» · PATCH {id, numero?, emitidaAt?, pagadaAt?} o {id, leer:true} (lee N° y fecha del archivo) · DELETE ?id=
// Al subir, el N° y la fecha que se dejen en blanco se leen del PDF o XML (app/lib/factura-venta-lectura.ts).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';
import { subirDocumentoR2, borrarDocumentoR2 } from '@/app/lib/r2';
import { errorDeArchivoSubido } from '@/app/lib/subidas';
import { leerFacturaVenta } from '@/app/lib/factura-venta-lectura';
import { fetchSeguro } from '@/app/lib/url-segura';
import { listarFacturasVenta, registrarFacturaVenta, actualizarFacturaVenta, quitarFacturaVenta, fechaValida } from '@/app/lib/compras-factura-venta';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

async function acceso(request: NextRequest, negocioId: string) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  const rol = request.headers.get('x-user-rol'); const nombre = request.headers.get('x-user-nombre');
  if (!userId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return { error: NextResponse.json({ error: 'negocioId inválido' }, { status: 400 }) };
  const asignacion = await obtenerAsignacion(id);
  if (!asignacion) return { error: NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 }) };
  if (!(await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
    return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  return { id, userId, nombre, asignacion };
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    return NextResponse.json({ success: true, facturas: await listarFacturasVenta(a.id).catch(() => []) });
  } catch (e) {
    console.error('[compras/factura-venta][GET]', String(e));
    return NextResponse.json({ error: 'No se pudo cargar la factura de venta.' }, { status: 500 });
  }
}

async function __POST(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const form = await request.formData();
    const f = form.get('file') as File | null;
    if (!f || !f.size) return NextResponse.json({ error: 'Falta el archivo de la factura.' }, { status: 400 });
    const errArchivo = errorDeArchivoSubido(f);
    if (errArchivo) return NextResponse.json({ error: errArchivo }, { status: 400 });
    const buffer = Buffer.from(await f.arrayBuffer());
    const url = await subirDocumentoR2(`compras/${a.asignacion.licitacionCodigo}/factura-venta`, f.name, buffer, f.type);
    const escrito = String(form.get('numero') || '').trim().slice(0, 40) || null;
    const fechaEscrita = fechaValida(form.get('emitidaAt'));
    // Lo escrito por la persona manda; el archivo solo llena lo que quedó en blanco.
    const leido = escrito && fechaEscrita ? null : await leerFacturaVenta(buffer, f.name);
    const numero = escrito ?? leido?.numero ?? null;
    // Si no se puede guardar en la BD, el archivo recién subido no queda huérfano en R2 (QA 13-nov).
    const r = await registrarFacturaVenta(a.id, {
      archivoUrl: url, archivoNombre: f.name, numero, emitidaAt: fechaEscrita ?? fechaValida(leido?.emitidaAt), pagadaAt: fechaValida(form.get('pagadaAt')),
    }, a.userId, a.nombre).catch(async (e) => { await borrarDocumentoR2(url).catch(() => {}); throw e; });
    return NextResponse.json({ success: true, tareaMarcada: r.tareaMarcada, numero, facturas: await listarFacturasVenta(a.id) });
  } catch (e: any) {
    console.error('[compras/factura-venta][POST]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo subir la factura.') }, { status: 400 });
  }
}

async function __PATCH(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const b = await request.json();
    const id = parseInt(b.id);
    if (!Number.isFinite(id)) return NextResponse.json({ error: 'Falta la factura.' }, { status: 400 });
    if (b.leer === true) {
      const actual = (await listarFacturasVenta(a.id)).find(x => x.id === id);
      if (!actual) return NextResponse.json({ error: 'Esa factura no está en este negocio.' }, { status: 404 });
      const res = await fetchSeguro(actual.archivoUrl, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) return NextResponse.json({ error: 'No se pudo abrir el archivo de la factura.' }, { status: 400 });
      const leido = await leerFacturaVenta(Buffer.from(await res.arrayBuffer()), actual.archivoNombre);
      if (!leido.numero) return NextResponse.json({ error: 'No pude leer el número en este archivo (puede ser una foto o un escaneo). Escríbelo a mano.' }, { status: 400 });
      const numero = actual.numero ?? leido.numero;
      await actualizarFacturaVenta(a.id, id, { numero, emitidaAt: actual.emitidaAt ?? fechaValida(leido.emitidaAt) ?? undefined });
      return NextResponse.json({ success: true, numero, facturas: await listarFacturasVenta(a.id) });
    }
    await actualizarFacturaVenta(a.id, id, {
      numero: b.numero === undefined ? undefined : (String(b.numero || '').trim().slice(0, 40) || null),
      emitidaAt: b.emitidaAt === undefined ? undefined : fechaValida(b.emitidaAt),
      pagadaAt: b.pagadaAt === undefined ? undefined : fechaValida(b.pagadaAt),
    });
    return NextResponse.json({ success: true, facturas: await listarFacturasVenta(a.id) });
  } catch (e: any) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo actualizar la factura.') }, { status: 400 });
  }
}

async function __DELETE(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const id = parseInt(request.nextUrl.searchParams.get('id') || '');
    if (!Number.isFinite(id)) return NextResponse.json({ error: 'Falta la factura.' }, { status: 400 });
    await quitarFacturaVenta(a.id, id);
    return NextResponse.json({ success: true, facturas: await listarFacturasVenta(a.id) });
  } catch (e: any) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo quitar la factura.') }, { status: 400 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
export const PATCH = conBitacoraCompras(__PATCH, 'PATCH');
export const DELETE = conBitacoraCompras(__DELETE, 'DELETE');
