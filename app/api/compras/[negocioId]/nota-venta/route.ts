// app/api/compras/[negocioId]/nota-venta/route.ts
// Notas de venta del negocio (Logística). Compras y admin: el mismo permiso de Compras de siempre, sin perfil nuevo.
// Esta fase NO toca Obuma. GET = notas del negocio (?pdf=<id> = PDF de esa nota);POST = crear borrador con los productos del negocio;
// PUT {notaId, datos, lineas} = guardar el borrador; DELETE ?notaId= = eliminar un borrador.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarCompras, puedeVerCompras } from '@/app/api/compras/[negocioId]/route';
import { crearBorrador, eliminarBorrador, emisorDeNegocio, guardarBorrador, notasDelNegocio, obtenerNota } from '@/app/lib/compras-nota-venta';
import { generarPdfNotaVenta } from '@/app/lib/compras-nota-venta-pdf';
import { negocioEsDeClaro } from '@/app/lib/compras-guia-despacho-obuma';
import { buscarEnCatalogo, fuentesDeNota, notasVigentesDeObuma } from '@/app/lib/compras-nota-fuentes';
import { leerLineas } from '@/app/lib/compras-nota-venta-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

async function acceso(request: NextRequest, negocioId: string, escribe: boolean) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  if (!userId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return { error: NextResponse.json({ error: 'negocioId inválido' }, { status: 400 }) };
  const asignacion = await obtenerAsignacion(id);
  if (!asignacion) return { error: NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 }) };
  const rol = request.headers.get('x-user-rol');
  const ok = escribe ? await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)
                     : await puedeVerCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados);
  if (!ok) return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  return { id, userId, nombre: request.headers.get('x-user-nombre') };
}

const texto = (v: unknown, max: number) => (v == null ? '' : String(v)).trim().slice(0, max);

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, false);
    if ('error' in a) return a.error;
    const pdfDe = parseInt(request.nextUrl.searchParams.get('pdf') || '');
    if (Number.isFinite(pdfDe)) {
      const n = await obtenerNota(a.id, pdfDe);   // anti-IDOR: solo una nota de este negocio
      if (!n) return NextResponse.json({ error: 'No encontré esa nota de venta.' }, { status: 404 });
      const { emisor, logo } = await emisorDeNegocio(a.id);
      const pdf = await generarPdfNotaVenta({
        titulo: n.obumaFolio ? `Nota de venta N° ${n.obumaFolio}` : n.estado === 'BORRADOR' ? 'Nota de venta · borrador' : 'Nota de venta',
        aviso: n.estado === 'BORRADOR' ? 'Borrador guardado en LICITANK: no se ha enviado a Obuma. No es un documento tributario.' : 'Copia de consulta de LICITANK. No es un documento tributario.',
        fecha: '', licitacion: null, cliente: { rut: n.clienteRut, razonSocial: n.clienteRazonSocial, direccion: n.clienteDireccion },
        direccionDespacho: n.direccionDespacho, observacion: n.observacion,
        lineas: n.lineas.map(l => ({ sku: l.sku, nombre: l.nombre, cantidad: l.cantidad, precio: l.precioNeto, subtotal: Math.round(l.cantidad * l.precioNeto) })),
        neto: n.neto, iva: n.iva, total: n.total,
      }, emisor, await logo());
      return new NextResponse(Buffer.from(pdf), { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store', 'Content-Disposition': `inline; filename="nota-de-venta-${n.id}.pdf"` } });
    }
    // Productos para agregar a la nota: solo en empresas con Obuma.
    const buscar = request.nextUrl.searchParams.get('buscar');
    if (buscar != null || request.nextUrl.searchParams.get('fuentes') === '1') {
      if (!(await negocioEsDeClaro(a.id))) return NextResponse.json({ success: true, disponible: false });
      if (buscar != null) return NextResponse.json({ success: true, disponible: true, resultados: await buscarEnCatalogo(buscar.slice(0, 80)) });
      return NextResponse.json({ success: true, disponible: true, ...(await fuentesDeNota(a.id)) });
    }
    return NextResponse.json({ success: true, notas: await notasDelNegocio(a.id) });
  } catch (error) {
    console.error('[compras/nota-venta][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron cargar las notas de venta.') }, { status: 500 });
  }
}

async function __POST(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, true);
    if ('error' in a) return a.error;
    const obuma = (await negocioEsDeClaro(a.id)) ? { tieneNotas: (await notasVigentesDeObuma(a.id)).length > 0 } : undefined;
    return NextResponse.json({ success: true, nota: await crearBorrador(a.id, a.userId, a.nombre, obuma) });
  } catch (error) {
    console.error('[compras/nota-venta][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo crear la nota de venta.') }, { status: 500 });
  }
}

async function __PUT(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, true);
    if ('error' in a) return a.error;
    const b = await request.json().catch(() => ({}));
    const notaId = parseInt(String(b?.notaId));
    if (!Number.isFinite(notaId)) return NextResponse.json({ error: 'Falta la nota.' }, { status: 400 });
    const d = b?.datos ?? {};
    const bultos = Math.round(Number(d.bultos));
    const nota = await guardarBorrador(a.id, notaId, {
      clienteRut: texto(d.clienteRut, 20), clienteRazonSocial: texto(d.clienteRazonSocial, 300), clienteDireccion: texto(d.clienteDireccion, 300),
      direccionDespacho: texto(d.direccionDespacho, 300), observacion: texto(d.observacion, 500), bultos: Number.isFinite(bultos) ? bultos : 1,
    }, leerLineas(b?.lineas));
    return NextResponse.json({ success: true, nota });
  } catch (error) {
    console.error('[compras/nota-venta][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo guardar la nota de venta.') }, { status: 500 });
  }
}

async function __DELETE(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, true);
    if ('error' in a) return a.error;
    const notaId = parseInt(request.nextUrl.searchParams.get('notaId') || '');
    if (!Number.isFinite(notaId)) return NextResponse.json({ error: 'Falta la nota.' }, { status: 400 });
    await eliminarBorrador(a.id, notaId);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[compras/nota-venta][DELETE]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo eliminar la nota de venta.') }, { status: 500 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
export const PUT = conBitacoraCompras(__PUT, 'PUT');
export const DELETE = conBitacoraCompras(__DELETE, 'DELETE');
