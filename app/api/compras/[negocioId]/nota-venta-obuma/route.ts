// app/api/compras/[negocioId]/nota-venta-obuma/route.ts
// Notas de venta que el equipo ya hizo en Obuma para este negocio (se reconocen por el centro de costo de la licitación) y sus etiquetas de despacho.
// En Obuma es SOLO LECTURA. Solo negocios de empresas con Obuma (Inversiones Claro y Comercial MP).
// GET                        → lista de notas del negocio.
// GET ?notaId=…&documento=1  → PDF de consulta de la nota (para verla en miniatura).
// GET ?notaId=…&armado=1     → ítems de la nota, destinatario propuesto y bultos guardados.
// POST {notaId, armado, opciones, descargar} → PDF de etiquetas con ese armado. No guarda nada.
// PUT  {notaId, armado}      → guarda el armado en LICITANK (puede estar incompleto).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarCompras, puedeVerCompras } from '@/app/api/compras/[negocioId]/route';
import { negocioEsDeClaro } from '@/app/lib/compras-guia-despacho-obuma';
import { buscarCentroCostoPorLicitacion, listarNotasVentaObuma, notaVentaObumaPorId } from '@/app/lib/obuma';
import { armadoCalza, leerArmado, leerOpcionesEtiqueta, revisarArmado } from '@/app/lib/compras-etiqueta-core';
import { generarPdfEtiquetas } from '@/app/lib/compras-etiqueta-pdf';
import { destinatarioSugerido, guardarArmado, leerArmadoGuardado } from '@/app/lib/compras-nota-armado';
import { emisorDeNegocio } from '@/app/lib/compras-nota-venta';
import { generarPdfNotaVenta } from '@/app/lib/compras-nota-venta-pdf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

async function acceso(request: NextRequest, negocioId: string, escribe = false) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  if (!userId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return { error: NextResponse.json({ error: 'negocioId inválido' }, { status: 400 }) };
  const asignacion = await obtenerAsignacion(id);
  if (!asignacion) return { error: NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 }) };
  const rol = request.headers.get('x-user-rol');
  const permitido = escribe ? await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)
                            : await puedeVerCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados);
  if (!permitido) return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  if (!(await negocioEsDeClaro(id))) return { error: NextResponse.json({ error: 'Las notas de venta de Obuma solo están disponibles para Inversiones Claro y Comercial MP.' }, { status: 403 }) };
  return { id, userId, nombre: request.headers.get('x-user-nombre') };
}

/** Código de la licitación y las notas de venta de Obuma de su centro de costo. null si la licitación no tiene centro de costo. */
async function notasDe(negocioId: number, actualizar = false) {
  const [rows] = await pool.query('SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
  const codigo: string | null = (rows as any[])[0]?.licitacion_codigo || null;
  const cc = codigo ? await buscarCentroCostoPorLicitacion(codigo).catch(() => null) : null;
  if (!cc?.id) return { codigo, notas: null };
  return { codigo, notas: (await listarNotasVentaObuma(actualizar)).filter(n => n.centroCostoId === cc.id) };
}

/** Una nota con sus líneas. Anti-IDOR: debe ser de ESTE negocio (mismo centro de costo), no cualquiera de Obuma. */
async function notaDelNegocio(negocioId: number, notaId: string) {
  const { codigo, notas } = await notasDe(negocioId);
  const fila = notas?.find(n => n.id === notaId);
  if (!fila) return { error: NextResponse.json({ error: 'Esa nota de venta no es de este negocio.' }, { status: 404 }) };
  const nota = await notaVentaObumaPorId(notaId);
  if (!nota) return { error: NextResponse.json({ error: 'Obuma no devolvió esa nota de venta.' }, { status: 404 }) };
  // Las etiquetas usan solo las líneas con cantidad; el armado apunta a su posición en esta lista.
  const lineas = nota.lineas.filter(l => l.cantidad > 0).map(l => ({ sku: l.sku, nombre: l.nombre, cantidad: l.cantidad }));
  return { codigo, fila, nota, lineas };
}

const pdfRespuesta = (pdf: Uint8Array, nombre: string, descargar = false) => new NextResponse(Buffer.from(pdf), {
  headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store', 'Content-Disposition': `${descargar ? 'attachment' : 'inline'}; filename="${nombre}.pdf"` },
});

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const sp = request.nextUrl.searchParams;
    const notaId = sp.get('notaId');

    if (!notaId) {
      const { notas } = await notasDe(a.id, sp.get('actualizar') === '1');
      return NextResponse.json(notas ? { success: true, notas } : { success: true, notas: [], aviso: 'No encontré el centro de costo de esta licitación en Obuma.' });
    }

    const n = await notaDelNegocio(a.id, notaId);
    if ('error' in n) return n.error;

    if (sp.get('armado') === '1') {
      const [guardado, sugerido] = await Promise.all([leerArmadoGuardado(a.id, notaId), destinatarioSugerido(a.id, n.codigo, n.nota)]);
      const calza = !guardado || armadoCalza(n.lineas, guardado.armado.bultos);
      return NextResponse.json({
        success: true, lineas: n.lineas, otraDireccion: sugerido.otraDireccion, guardado: !!guardado, guardadoPor: guardado?.por ?? null,
        aviso: calza ? '' : 'La nota cambió en Obuma después de armar los bultos: hay que armarlos de nuevo.',
        armado: { destinatario: guardado?.armado.destinatario ?? sugerido.destinatario, bultos: guardado && calza && guardado.armado.bultos.length ? guardado.armado.bultos : [{ items: [] }] },
      });
    }

    if (sp.get('documento') !== '1') return NextResponse.json({ error: 'Falta indicar qué ver de la nota.' }, { status: 400 });
    const { emisor, logo } = await emisorDeNegocio(a.id);
    return pdfRespuesta(await generarPdfNotaVenta({
      titulo: `Nota de venta N° ${n.nota.folio}`, aviso: 'Copia de consulta armada en LICITANK con los datos de Obuma. No es un documento tributario.',
      // La fecha sale de la lista (aaaa-mm-dd); el detalle de Obuma la trae en otro formato.
      fecha: n.fila.fecha.split('-').reverse().join('-'), licitacion: n.codigo, cliente: n.nota.cliente, direccionDespacho: n.nota.cliente.direccion,
      observacion: n.nota.observacion, lineas: n.nota.lineas, neto: n.nota.neto, iva: n.nota.total - n.nota.neto, total: n.nota.total,
    }, emisor, await logo()), `nota-de-venta-${n.nota.folio}`);
  } catch (error) {
    console.error('[compras/nota-venta-obuma][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron cargar las notas de venta de Obuma.') }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const b = await request.json().catch(() => ({}));
    const n = await notaDelNegocio(a.id, String(b?.notaId ?? ''));
    if ('error' in n) return n.error;
    const armado = leerArmado(b?.armado);
    const problemas = revisarArmado(n.lineas, armado);
    if (problemas.length) return NextResponse.json({ error: problemas.join(' ') }, { status: 422 });
    const opciones = leerOpcionesEtiqueta(b?.opciones ?? {});
    const { emisor, logo } = await emisorDeNegocio(a.id);
    const pdf = await generarPdfEtiquetas({ folioNota: n.nota.folio, remitente: emisor, licitacion: n.codigo, lineas: n.lineas, armado }, opciones, opciones.logo ? await logo() : null);
    return pdfRespuesta(pdf, `etiquetas-nota-venta-${n.nota.folio}`, b?.descargar === true);
  } catch (error) {
    console.error('[compras/nota-venta-obuma][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron generar las etiquetas.') }, { status: 500 });
  }
}

async function __PUT(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId, true);
    if ('error' in a) return a.error;
    const b = await request.json().catch(() => ({}));
    const n = await notaDelNegocio(a.id, String(b?.notaId ?? ''));
    if ('error' in n) return n.error;
    const armado = leerArmado(b?.armado);
    if (!armadoCalza(n.lineas, armado.bultos)) return NextResponse.json({ error: 'La nota cambió en Obuma: cierra y vuelve a abrir las etiquetas.' }, { status: 409 });
    await guardarArmado(a.id, n.fila.id, n.nota.folio, armado, a.userId, a.nombre);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[compras/nota-venta-obuma][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo guardar el armado de bultos.') }, { status: 500 });
  }
}

export const PUT = conBitacoraCompras(__PUT, 'PUT');
