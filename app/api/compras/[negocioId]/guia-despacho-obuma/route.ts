// app/api/compras/[negocioId]/guia-despacho-obuma/route.ts
// SOLO negocios de Inversiones Claro (la única empresa con Obuma). GET = OC del negocio que sirven de base para la guía.
// POST {folioOc, preciosManual?, cantidades? (por línea; 0 = quitarla, para guías parciales), datos?, enviar?}: arma el BORRADOR (productos de la OC de Obuma, precios de VENTA
// del costeo, cliente de la OC de Mercado Público, bodega, transporte), el JSON exacto que iría a Obuma y el control contra duplicados
// (guías que ya hay en Obuma). Con enviar=true (+ guiasVistas, revisadoEnObuma) lo crea de verdad
// en Obuma (ventasIntegracionExternas.create.json, tipo 52 → se emite al SII), salvo OBUMA_SIMULAR=1.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarReparto } from '@/app/api/compras/[negocioId]/reparto/route';
import {
  armarGuiaDesdeOcObuma, armarDocumentoGuia, crearGuiaDespachoObuma, datosSugeridosGuia, guiasGuardadasDelNegocio, negocioEsDeClaro, pdfGuiaDelNegocio, ocsParaGuia, revisarDuplicados, ajustarGuia, type DatosGuia,
} from '@/app/lib/compras-guia-despacho-obuma';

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
  if (!(await puedeOperarReparto(userId, request.headers.get('x-user-rol'), asignacion.asignadoA, asignacion.coencargados)))
    return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  if (!(await negocioEsDeClaro(id))) return { error: NextResponse.json({ error: 'Las guías de despacho solo están disponibles para Inversiones Claro y Comercial MP.' }, { status: 403 }) };
  return { id, userId };
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    // ?guias=1 → guías ya emitidas en Obuma para este negocio, con PDF y estado SII (consulta aparte: es la más lenta).
    // Salen de lo guardado en LICITANK; solo &actualizar=1 consulta Obuma. Sin nada guardado: sinExtraer.
    if (request.nextUrl.searchParams.get('guias') === '1') {
      const guardadas = await guiasGuardadasDelNegocio(a.id, request.nextUrl.searchParams.get('actualizar') === '1');
      return NextResponse.json({ success: true, ...(guardadas ?? { sinExtraer: true }) });
    }
    // ?pdf=<folio> → copia de consulta en PDF armada desde el XML de la guía (se ve sin sesión de Obuma; sin timbre del SII).
    const folioPdf = request.nextUrl.searchParams.get('pdf');
    if (folioPdf) {
      const { pdf, folio } = await pdfGuiaDelNegocio(a.id, folioPdf);
      return new NextResponse(Buffer.from(pdf), {
        headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="guia-despacho-${folio}.pdf"`, 'Cache-Control': 'private, no-store' },
      });
    }
    return NextResponse.json({ success: true, ocs: await ocsParaGuia(a.id), simulando: process.env.OBUMA_SIMULAR === '1' });
  } catch (error) {
    console.error('[compras/guia-despacho-obuma][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron cargar las órdenes de compra.') }, { status: 500 });
  }
}

/** «No es de esta»: DELETE ?folio= saca la guía de este negocio (no toca nada en Obuma); pasa a «Guías sin licitación». */
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const folio = String(request.nextUrl.searchParams.get('folio') || '').trim();
    if (!/^\d{1,20}$/.test(folio)) return NextResponse.json({ error: 'Falta el folio de la guía.' }, { status: 400 });
    if (!(await guiasGuardadasDelNegocio(a.id))?.guias.some(g => g.folio === folio)) return NextResponse.json({ error: 'Esa guía no está en este negocio.' }, { status: 404 });
    await ajustarGuia(folio, a.id, 'EXCLUIDA', a.userId);
    console.warn(`[compras/guia-despacho-obuma] guía ${folio} sacada del negocio=${a.id} por usuario=${a.userId}`);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[compras/guia-despacho-obuma][DELETE]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo sacar la guía.') }, { status: 500 });
  }
}

const texto = (v: unknown) => (v == null ? '' : String(v)).slice(0, 300);

/** Datos del borrador que llegan del navegador: solo los campos conocidos, como texto/número. */
function leerDatos(b: any): DatosGuia | null {
  if (!b || typeof b !== 'object') return null;
  return {
    clienteRut: texto(b.clienteRut), clienteRazonSocial: texto(b.clienteRazonSocial), clienteGiro: texto(b.clienteGiro),
    clienteDireccion: texto(b.clienteDireccion), clienteComuna: texto(b.clienteComuna), clienteRegion: texto(b.clienteRegion),
    clienteEmail: texto(b.clienteEmail), clienteTelefono: texto(b.clienteTelefono), clienteContacto: texto(b.clienteContacto),
    direccionDespacho: texto(b.direccionDespacho), bodegaCodigo: texto(b.bodegaCodigo),
    tipoTraslado: [1, 2, 3, 4, 5, 6, 7].includes(Number(b.tipoTraslado)) ? Number(b.tipoTraslado) : 1,
    tipoDespacho: [1, 2, 3].includes(Number(b.tipoDespacho)) ? Number(b.tipoDespacho) : 2,
    choferRut: texto(b.choferRut), choferNombre: texto(b.choferNombre), patente: texto(b.patente),
    rebajarStock: b.rebajarStock === true, observacion: texto(b.observacion),
    ocMpCodigo: texto(b.ocMpCodigo), ocMpFecha: texto(b.ocMpFecha),
  };
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const body = await request.json().catch(() => ({}));
    const preciosManual = body?.preciosManual && typeof body.preciosManual === 'object' ? body.preciosManual : {};
    const cantidades = body?.cantidades && typeof body.cantidades === 'object' ? body.cantidades : {};
    const guia = await armarGuiaDesdeOcObuma(a.id, String(body?.folioOc || ''), preciosManual, cantidades);
    const sugeridos = await datosSugeridosGuia(a.id);
    const datos = leerDatos(body?.datos) ?? sugeridos.datos;
    const { doc, faltan, clienteEnObuma } = await armarDocumentoGuia(a.id, guia, datos);

    let envio = null;
    if (body?.enviar === true) {
      if (faltan.length) return NextResponse.json({ error: `Falta: ${faltan.join(', ')}.` }, { status: 400 });
      envio = await crearGuiaDespachoObuma(doc, {
        negocioId: a.id, guia, tipoTraslado: datos.tipoTraslado, usuarioId: a.userId,
        guiasVistas: Array.isArray(body?.guiasVistas) ? body.guiasVistas.map(String) : [], revisadoEnObuma: body?.revisadoEnObuma === true,
      });
      console.warn(`[compras/guia-despacho-obuma] guía ${envio.simulada ? 'SIMULADA' : 'CREADA'} folio=${envio.folio} negocio=${a.id} oc=${guia.folioOc} usuario=${a.userId}`);
    }
    // Lo que ya hay en Obuma, para verlo antes de confirmar (al enviar se vuelve a revisar dentro de crearGuiaDespachoObuma).
    const control = envio ? null : await revisarDuplicados(a.id, guia, datos.tipoTraslado)
      .catch(e => { console.warn('[compras/guia-despacho-obuma] control de duplicados:', String(e).slice(0, 200)); return null; });
    return NextResponse.json({ success: true, control, guia, datos, bodegas: sugeridos.bodegas, avisos: sugeridos.avisos, doc, faltan, clienteEnObuma, envio });
  } catch (error: any) {
    console.error('[compras/guia-despacho-obuma][POST]', String(error));
    const m = /^(BLOQUEADA|SIN_CONFIRMAR): ([\s\S]*)$/.exec(String(error?.message || ''));
    return NextResponse.json(
      { error: m ? m[2] : mensajeSeguro(error, 'No se pudo armar la guía de despacho.'), sinConfirmar: m?.[1] === 'SIN_CONFIRMAR' },
      { status: m ? 409 : 500 },
    );
  }
}
