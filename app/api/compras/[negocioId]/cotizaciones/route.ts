// app/api/compras/[negocioId]/cotizaciones/route.ts
// Bandeja de carga de cotizaciones del Auditor de Compras (spec §8.2-§8.4): "todos los formatos
// posibles. PDF, imagen, captura de WhatsApp, texto pegado, correo, registro manual de llamada."
// Sin límite de proveedores (§8.2). POST admite multipart (con archivo) o JSON (registro manual
// sin archivo, ej. cotización telefónica).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { solicitarCompraRapida, exigirTablaCompraRapida, rutChilenoValido } from '@/app/lib/compras-compra-rapida';
import { listarAuditoriasNegocio, costeadoPorProducto, ventaPorProducto, costeoComprasPorProducto } from '@/app/lib/compras-auditoria-cotizacion';
import { registrarCotizacion, listarCotizaciones, AVISO_IVA_SIN_CONFIRMAR, type DatosCotizacion, type OrigenCotizacion } from '@/app/lib/compras-auditor';
import { ivaIncluidoDelTexto } from '@/app/lib/compras-cotizacion-lectura';
import { puedeOperarPreAprobacion, puedeVerPreAprobacion } from '@/app/api/compras/[negocioId]/route';
import { subirDocumentoR2 } from '@/app/lib/r2';
import { errorDeArchivoSubido } from '@/app/lib/subidas';
import { extraerDatosCotizacionDeDocumento } from '@/app/lib/compras-cotizacion-ocr';
import { conLecturaEnCurso } from '@/app/lib/compras-pareo-global';
import { monedaDelDocumento, motivoSinLeer } from '@/app/lib/carga-masiva-core';
import { ErrorLectura } from '@/app/lib/lectura-archivo';
import { parsearMontoCL, TOPE_MONTO_CLP } from '@/app/lib/numeros';
import { fusionarDirectasDelNegocio } from '@/app/lib/compras-directas';
import { fichasDesdeCotizacionEnSegundoPlano } from '@/app/lib/compras-cotizacion-specs';
import { pareceFichaTecnicaSinCotizacion } from '@/app/lib/compras-cotizacion-specs-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  const nombre = req.headers.get('x-user-nombre');
  return { id: id ? parseInt(id) : null, rol, nombre };
}

const ORIGENES: OrigenCotizacion[] = ['pdf', 'imagen', 'whatsapp', 'texto', 'correo', 'llamada', 'directa'];

export async function GET(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });

  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeVerPreAprobacion(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

    const [cotizaciones, auditorias, costeado, venta, costeoCompras] = await Promise.all([listarCotizaciones(id), listarAuditoriasNegocio(id).catch(() => []), costeadoPorProducto(id).catch(() => ({})), ventaPorProducto(id).catch(() => ({})), costeoComprasPorProducto(id).catch(() => ({}))]);
    return NextResponse.json({ success: true, cotizaciones, auditorias, costeado, venta, costeoCompras });
  } catch (error) {
    console.error('[compras/cotizaciones][GET]', String(error));
    return NextResponse.json({ error: 'No se pudieron cargar las cotizaciones.' }, { status: 500 });
  }
}

async function __POST(request: NextRequest, { params }: Params) {
  const { id: userId, rol, nombre } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });

  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarPreAprobacion(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

    const contentType = request.headers.get('content-type') || '';
    let datos: DatosCotizacion;
    let sinLeer: string | null = null;   // por qué el documento quedó sin leer: la pantalla lo dice y ofrece leerlo de nuevo

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file') as File | null;
      let archivoUrl: string | null = null, archivoNombre: string | null = null, buffer: Buffer | null = null;
      if (file) {
        const errArchivo = errorDeArchivoSubido(file);
        if (errArchivo) return NextResponse.json({ error: errArchivo }, { status: 400 });
        buffer = Buffer.from(await file.arrayBuffer());
        archivoUrl = await subirDocumentoR2(`compras/${asignacion.licitacionCodigo}`, file.name, buffer, file.type);
        archivoNombre = file.name;
      }
      const origen = String(form.get('origen') || 'texto') as OrigenCotizacion;
      const modoIva: 'auto' | 'neto' | 'iva' = form.get('modoIva') === 'neto' ? 'neto' : form.get('ivaIncluido') === 'true' ? 'iva' : 'auto';
      datos = {
        proveedorNombre: String(form.get('proveedorNombre') || '').trim(),
        proveedorRut: (form.get('proveedorRut') as string) || null,
        proveedorId: form.get('proveedorId') ? Number(form.get('proveedorId')) : null,
        origen: ORIGENES.includes(origen) ? origen : 'texto',
        descripcionLibre: (form.get('descripcionLibre') as string) || null,
        // Formato chileno ("6.745.621", con puntos de miles) — Number() directo sobre eso da NaN,
        // que después revienta la consulta SQL (ver app/lib/numeros.ts). parsearMontoCL entiende
        // el formato y nunca devuelve NaN.
        precioUnitario: parsearMontoCL(form.get('precioUnitario') as string),
        precioTotal: parsearMontoCL(form.get('precioTotal') as string),
        descuentoPct: parsearMontoCL(form.get('descuentoPct') as string),
        plazoEntregaTexto: (form.get('plazoEntregaTexto') as string) || null,
        plazoEntregaDias: form.get('plazoEntregaDias') ? Number(form.get('plazoEntregaDias')) : null,
        incluyeFlete: form.get('incluyeFlete') == null ? null : form.get('incluyeFlete') === 'true',
        // «Los precios del documento son»: IA decide (por defecto) / NETO confirmado / CON IVA incluido. Lo que marca la persona manda sobre lo que lea la IA.
        ivaIncluido: form.get('ivaIncluido') === 'true' ? true : null,
        vigenciaAt: (form.get('vigenciaAt') as string) || null,
        fleteMonto: parsearMontoCL(form.get('fleteMonto') as string),
        despachoModalidad: (form.get('despachoModalidad') as string) || null,
        fleteCondicion: (form.get('fleteCondicion') as string) || null,
        direccionBodega: (form.get('direccionBodega') as string) || null,
        archivoUrl, archivoNombre,
        notas: (form.get('notas') as string) || null,
      };

      // Multi-ítem al crear (§8.7): el checklist de productos del formulario viaja como JSON en un
      // solo campo de FormData. Si viene mal formado, se ignora y sigue el flujo de precio único.
      const itemsRaw = form.get('items') as string | null;
      if (itemsRaw) {
        try {
          const parsed = JSON.parse(itemsRaw);
          if (Array.isArray(parsed)) datos.itemsManual = parsed;
        } catch { /* payload de items mal formado — se ignora */ }
      }

      // QA 24-nov: «abc» o «-500» como precio daban éxito con la cotización sin precio, el plazo aceptaba -5 días y se guardaban cotizaciones vacías.
      // Lo escrito tiene que ser un monto válido; sin documento, sin ítems y sin precio no hay nada que guardar. (El RUT NO se valida acá: se conserva a propósito para que el Auditor lo marque.)
      for (const [campo, etiqueta, valor] of [['precioUnitario', 'precio unitario', datos.precioUnitario], ['precioTotal', 'precio total', datos.precioTotal]] as const) {
        const crudo = String(form.get(campo) ?? '').trim();
        if (crudo && (valor == null || !(valor > 0))) return NextResponse.json({ error: `El ${etiqueta} «${crudo}» no es un monto válido (tiene que ser mayor a 0).` }, { status: 400 });
        if (valor != null && valor > TOPE_MONTO_CLP * 100) return NextResponse.json({ error: `El ${etiqueta} es demasiado grande: revisa que no sobren ceros.` }, { status: 400 });
      }
      if (datos.plazoEntregaDias != null && (!Number.isFinite(datos.plazoEntregaDias) || datos.plazoEntregaDias < 0 || datos.plazoEntregaDias > 730)) {
        return NextResponse.json({ error: 'El plazo de entrega en días tiene que estar entre 0 y 730.' }, { status: 400 });
      }
      if (!file && datos.precioUnitario == null && datos.precioTotal == null && !(datos.itemsManual && datos.itemsManual.length)) {
        return NextResponse.json({ error: 'Falta el precio de la cotización (o sube el documento con los precios).' }, { status: 400 });
      }

      // §8.2 — lee el documento y PROPONE lo que el usuario dejó vacío. Nunca pisa lo tipeado a
      // mano (mismo criterio que "la ficha del catálogo manda" en registrarCotizacion) y, si el
      // OCR/IA no extrae nada con certeza, no cambia nada (extraerDatosCotizacionDeDocumento
      // devuelve null en ese caso — no inventa).
      if (buffer && archivoUrl) {
        let precioDelDocumento = false;
        // Un fallo pasajero del proveedor de IA (429, timeout) dejaba la cotización sin leer; se reintenta una vez antes de rendirse.
        // Un formato que no se puede leer no mejora reintentando: su motivo queda en las notas de la cotización.
        let motivo: string | null = null;
        const leer = () => extraerDatosCotizacionDeDocumento(archivoUrl!, buffer!, file!.type).catch(e => {
          console.warn('[compras/cotizaciones] no se pudo leer', file!.name, String(e).slice(0, 200));
          motivo = e instanceof ErrorLectura ? e.message : null;
          return null;
        });
        // El pareo del negocio espera a que termine esta lectura: así reparte con todas las cotizaciones de la carga a la vista.
        const extraido = await conLecturaEnCurso(id, async () => {
          const primera = await leer();
          if (primera || motivo) return primera;
          await new Promise(r => setTimeout(r, 4000));
          return leer();
        });
        sinLeer = motivoSinLeer(extraido, motivo);
        if (!extraido) datos.notas = [datos.notas, `Lectura: ${sinLeer}`].filter(Boolean).join(' · ');
        if (extraido) {
          if (!datos.proveedorNombre && !datos.proveedorId && extraido.proveedorNombre) datos.proveedorNombre = extraido.proveedorNombre;
          if (!datos.proveedorRut && extraido.proveedorRut) datos.proveedorRut = extraido.proveedorRut;
          // El IVA incluido solo se descuenta de precios que vienen del DOCUMENTO: lo tipeado a mano no se toca.
          if (datos.precioUnitario == null && extraido.precioUnitario != null) { datos.precioUnitario = extraido.precioUnitario; if (extraido.ivaIncluido && modoIva !== 'neto') datos.ivaIncluido = true; }
          if (datos.precioTotal == null && extraido.precioTotal != null) { datos.precioTotal = extraido.precioTotal; if (extraido.ivaIncluido && modoIva !== 'neto') datos.ivaIncluido = true; }
          precioDelDocumento = extraido.precioUnitario != null || extraido.precioTotal != null || (extraido.lineas?.length ?? 0) > 0;
          if (!datos.vigenciaAt && extraido.vigenciaAt) datos.vigenciaAt = extraido.vigenciaAt;
          if (datos.incluyeFlete == null && extraido.incluyeFlete != null && datos.fleteMonto == null && extraido.fleteMonto == null) datos.incluyeFlete = extraido.incluyeFlete;
          if (datos.descuentoPct == null && extraido.descuentoPct != null) datos.descuentoPct = extraido.descuentoPct;
          if (datos.fleteMonto == null && extraido.fleteMonto != null) datos.fleteMonto = extraido.fleteMonto;
          if (!datos.moneda && extraido.moneda) {
            // La IA devuelve la moneda en texto libre ("DOLAR", "USD", "EURO", "pesos chilenos"...)
            // — se normaliza a los códigos que el sistema sabe convertir (app/lib/tipo-cambio.ts).
            // BUG REAL (15-sep-2026, cotización de un proveedor italiano): esto solo reconocía
            // USD/dólar y forzaba cualquier otra moneda a CLP — una cotización en euros se guardaba
            // como si fuera pesos chilenos, sin convertir nada.
            datos.moneda = monedaDelDocumento(extraido.moneda);
          }
          if (!datos.plazoEntregaTexto && extraido.plazoEntregaTexto) datos.plazoEntregaTexto = extraido.plazoEntregaTexto;
          if (!datos.direccionBodega && extraido.direccionBodega) datos.direccionBodega = extraido.direccionBodega;
          if (!datos.notas && extraido.notasAdicionales?.length) datos.notas = extraido.notasAdicionales.join(' · ');
          // Cotizaciones de VARIOS ítems (§8.6-§8.8): sin esto, un PDF de 30 líneas solo dejaba
          // "el producto principal" — el resto quedaba sin homologar porque homologarCotizacionIA
          // lee `descripcionLibre`, y esa quedaba vacía si el usuario no la retipeaba a mano.
          if (!datos.descripcionLibre && extraido.textoCompleto) datos.descripcionLibre = extraido.textoCompleto;
          if (extraido.avisosLectura?.length) datos.notas = [datos.notas, `Lectura: ${extraido.avisosLectura.join(' ')}`].filter(Boolean).join(' · ');
          // El documento no dice si sus precios llevan IVA (hoja a mano, foto): se toman como NETOS pero se avisa, con botón para corregirlo.
          if (modoIva === 'auto' && !datos.ivaIncluido && precioDelDocumento && (datos.moneda || 'CLP') === 'CLP' && ivaIncluidoDelTexto(extraido.textoCompleto || '') == null)
            datos.notas = [datos.notas, `${AVISO_IVA_SIN_CONFIRMAR} el documento no dice si sus precios son netos o con IVA; se tomaron como NETOS.`].filter(Boolean).join(' · ');
        }
      }
    } else {
      const body = await request.json();
      datos = { ...body, origen: ORIGENES.includes(body.origen) ? body.origen : 'llamada' };
      if (Array.isArray(body.items)) datos.itemsManual = body.items;
    }

    // Subir un archivo NUNCA debe perderlo: si la lectura no encontró al proveedor, se guarda igual con un nombre provisorio
    // (el del archivo) y un aviso en las notas, para completarlo a mano. Antes respondía 400 y la cotización desaparecía.
    if (!datos.proveedorNombre && !datos.proveedorId && datos.archivoNombre) {
      datos.proveedorNombre = `(por completar) ${datos.archivoNombre.replace(/\.[a-z0-9]{2,4}$/i, '')}`.slice(0, 120);
      datos.notas = [datos.notas, 'No se pudo leer el proveedor del documento: complétalo con «Editar datos».'].filter(Boolean).join(' · ');
    }
    if (!datos.proveedorNombre && !datos.proveedorId) return NextResponse.json({ error: 'Falta el proveedor.' }, { status: 400 });
    if (!datos.proveedorNombre) datos.proveedorNombre = '(proveedor del catálogo)'; // se sobreescribe con la ficha real en registrarCotizacion

    // Compra directa = compra rápida: lleva RUT válido de la tienda y se registra solo si se puede pedir la aprobación del jefe de ventas.
    if (datos.origen === 'directa') {
      // Proveedor extranjero (ej. Ningbo, ya creado en Obuma): no tiene RUT chileno y se acepta sin él.
      if (!(datos as any).proveedorExtranjero && !rutChilenoValido(datos.proveedorRut)) return NextResponse.json({ error: 'La compra directa necesita el RUT de la tienda, válido (ej. 76.123.456-7).' }, { status: 400 });
      await exigirTablaCompraRapida();
      // QA 13-nov: el precio se validaba recién al pedir la compra rápida, DESPUÉS de crear la cotización: quedaba una vacía.
      const items = Array.isArray(datos.itemsManual) ? datos.itemsManual : [];
      if (items.some((it: any) => !(Number(it.precioUnitario ?? datos.precioUnitario) > 0)))
        return NextResponse.json({ error: 'Falta el precio neto de la compra (mayor que cero).' }, { status: 400 });
    }
    // El documento no es una cotización sino una ficha técnica (specs, sin precio ni proveedor): se guarda igual (no se pierde nada) pero se avisa.
    const esFichaTecnica = datos.origen !== 'directa' && pareceFichaTecnicaSinCotizacion(datos.descripcionLibre);
    if (esFichaTecnica) datos.notas = [datos.notas, 'Ficha técnica: este documento parece una ficha, no una cotización (no trae precio ni proveedor); falta que el equipo confirme si lo es.'].filter(Boolean).join(' · ');
    let cotizacionId = await registrarCotizacion(id, datos, userId, nombre);
    // Compras directas del mismo proveedor (mismo RUT o nombre) van en UNA sola cotización/columna de la matriz.
    if (datos.origen === 'directa') cotizacionId = (await fusionarDirectasDelNegocio(id).catch(() => new Map<number, number>())).get(cotizacionId) ?? cotizacionId;
    // Una compra directa (ferretería, retail) ya NO pasa sola a «Comprado»: queda pedida y el jefe de ventas la aprueba ANTES de comprar
    // (compra rápida, migration-151). Al aprobarla el producto pasa a «Comprado» y queda preseleccionado en «Tu compra» (AuditorComprasCard).
    if (datos.origen === 'directa' && Array.isArray(datos.itemsManual)) {
      for (const it of datos.itemsManual) {
        await solicitarCompraRapida(id, [Number(it.productoId)], {
          proveedorNombre: datos.proveedorNombre, proveedorRut: (datos.proveedorRut as string | null) || null, sinRutChileno: (datos as any).proveedorExtranjero === true, precioUnitario: Number(it.precioUnitario ?? datos.precioUnitario),
          yaComprada: (datos as any).yaComprada === true,
          link: (String(datos.notas || '').match(/Link de referencia: (\S+)/)?.[1]) ?? null,
          motivo: (String(datos.notas || '').match(/Compra directa sin cotización: ([^.]+)\./)?.[1]) ?? null,
        }, userId, nombre);
      }
    }
    // Cotización con especificaciones técnicas: sus productos también quedan como ficha (en segundo plano; nunca rompe la carga).
    if (datos.origen !== 'directa' && datos.archivoUrl) fichasDesdeCotizacionEnSegundoPlano({ negocioId: id, cotizacionId, actor: { id: userId, nombre: nombre || 'Compras' } });
    return NextResponse.json({ success: true, id: cotizacionId, fichaTecnica: esFichaTecnica, sinLeer: esFichaTecnica ? null : sinLeer });
  } catch (error: any) {
    console.error('[compras/cotizaciones][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo registrar la cotización.') }, { status: 500 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
