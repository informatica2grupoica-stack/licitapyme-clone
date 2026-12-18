// app/api/compras/[negocioId]/cotizaciones/extraer/route.ts
// LECTURA DEL DOCUMENTO ANTES DE GUARDAR (pedido explícito del usuario, 11-sep-2026): la extracción
// (spec §8.2) ya existía, pero solo corría en silencio dentro de POST /cotizaciones al apretar
// "Guardar" — el encargado nunca veía qué se leyó hasta que la cotización ya estaba guardada. Este
// endpoint sube el archivo y extrae los campos de una vez, apenas se elige el archivo en pantalla,
// para que el formulario se autocomplete y la persona pueda revisar/corregir ANTES de confirmar —
// mismo criterio que el preview de costo en Aprobaciones/SKU. No crea ninguna cotización.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarPreAprobacion } from '@/app/api/compras/[negocioId]/route';
import { subirDocumentoR2 } from '@/app/lib/r2';
import { errorDeArchivoSubido } from '@/app/lib/subidas';
import { extraerDatosCotizacionDeDocumento } from '@/app/lib/compras-cotizacion-ocr';
import { ErrorLectura } from '@/app/lib/lectura-archivo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  return { id: id ? parseInt(id) : null, rol };
}

async function __POST(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });

  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarPreAprobacion(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

    const form = await request.formData();
    const file = form.get('file') as File | null;
    if (!file) return NextResponse.json({ error: 'Falta el archivo.' }, { status: 400 });
    const errArchivo = errorDeArchivoSubido(file);
    if (errArchivo) return NextResponse.json({ error: errArchivo }, { status: 400 });

    const buffer = Buffer.from(await file.arrayBuffer());
    const archivoUrl = await subirDocumentoR2(`compras/${asignacion.licitacionCodigo}`, file.name, buffer, file.type);

    // Si no se puede leer, el archivo igual queda subido y la pantalla dice POR QUÉ.
    let motivo: string | null = null;
    const extraido = await extraerDatosCotizacionDeDocumento(archivoUrl, buffer, file.type).catch(e => {
      console.warn('[compras/cotizaciones/extraer] no se pudo leer', file.name, String(e).slice(0, 200));
      motivo = e instanceof ErrorLectura ? e.message : 'El lector falló. Vuelve a intentarlo en un momento.';
      return null;
    });
    return NextResponse.json({ success: true, archivoUrl, archivoNombre: file.name, extraido, motivo });
  } catch (error: any) {
    console.error('[compras/cotizaciones/extraer][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo leer el documento.') }, { status: 500 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
