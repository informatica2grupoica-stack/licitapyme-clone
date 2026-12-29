// app/api/negocios/[id]/auditor/route.ts
// AUDITOR unificado de la licitación (pestaña "Compra" del ítem Auditor): opciones por línea, lectura de
// las cotizaciones de Documentos con el Lector (Prompt 6), verificación por código y firma → aprobación.
// Lógica en app/lib/auditor-opciones.ts. Mismo acceso que el Auditor de Compra: admin o permiso
// `auditor_compra` (ver app/lib/auditor-acceso.ts). Aprobar exige ser EM (admin o `aprobar_comercial`).
//
//   GET  → panel: líneas del costeo con sus opciones (respaldos + verificación), las cotizaciones de
//          Documentos y el mensaje único por proveedor.
//   POST → { accion, ... }: leer_documento · releer_documento · emparejar_documento · asignar_producto · cambiar_via ·
//          crear_opcion · corregir_producto · agregar_ficha · verificar_mercado · verificar_costo_ia · justificar_ahorro · posicion_precio · verificar_tecnico (compara la línea de la opción) · confirmar_celda · agregar_link · no_ofertar · reofertar · agregar/estimar/anular/restaurar_costo_asociado · descartar · restaurar · firmar · quitar_firma · solicitar_aprobacion · aprobar · rechazar
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { codigoDocsDeNegocio } from '@/app/lib/tenant';
import { aprobacionesAuditorActivas } from '@/app/lib/opciones-empresa';
import { clienteDeNegocio } from '@/app/lib/auditor-compras-datos';
import { invalidarEnVuelo } from '@/app/lib/en-vuelo';
import { contextoAuditor } from '@/app/lib/auditor-acceso';
import { reintentarFichasSueltas } from '@/app/lib/auditor-cola-fichas';
import { auditorCongelado } from '@/app/lib/congelamiento';
import { textoErrorIA } from '@/app/lib/ia-mensaje';
import {
  armarPanelAuditorCompartido, cargarEstadoCosteo, leerDocumentoYCrearOpciones, crearOpcionesDesdeExtraccion, asignarProductoALinea, cambiarVia, descartarOpcion, restaurarOpcion, moverOpcionALinea,
  responderMoneda, firmarOpcion, elegirOpcion, quitarFirma, solicitarAprobacion, resolverAprobacion, retirarAprobacion, agregarLinkALinea, revisitarLinkDeOpcion, sugerirLineasDelNegocio, ignorarProductoSinLinea, crearOpcionManual, agregarFichaAOpcion, repartirFicha, corregirCostoOpcion, decidirDescuentoGlobal, corregirProductoOpcion, quitarCorreccionCosto, ponerFotoFicha, buscarFichaEnLink, traerFichaDeLink, verificarMercadoDeOpcion, justificarAhorroDeOpcion, verificarCostoIADeOpcion, releerDocumento, corregirLectura,
  verificarTecnicoDeOpcion, confirmarCeldaTecnica, respaldarCeldaTecnica, quitarFichaDeOpcion, ponerComplemento, quitarComplemento, unirOpcionComoPieza, sumarPiezas,
  esFichaDeTexto, origenesFichaTexto, registrarOrigenFichaTexto, juntarPiezasDeItems, enFilaDelNegocio,
} from '@/app/lib/auditor-opciones';
import { generarPosicionAuditor, ultimaPosicion } from '@/app/lib/auditor-posicion';
import { generarFichaPropia, generarFichaPropiaDeLinea } from '@/app/lib/auditor-ficha-propia';
import { avisarAlEM, avisarDecisionAlAsistente } from '@/app/lib/auditor-bandeja-em';
import { presupuestoNeto } from '@/app/lib/auditor-compras';
import {
  marcarNoOfertada, reofertarLinea, agregarCostoAsociado, estimarCostoAsociado, anularCostoAsociado, restaurarCostoAsociado,
} from '@/app/lib/auditor-lineas';

import { bloqueoDeCosteoGuardado } from '@/app/lib/costeo-control';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const c = await contextoAuditor(request, params);
  if (c instanceof NextResponse) return c;
  try {
    const [panel, posicion, estadoCosteo] = await Promise.all([armarPanelAuditorCompartido(c.negocio.id, c.negocio.licitacion_codigo), ultimaPosicion(c.negocio.id).catch(() => null), cargarEstadoCosteo(c.negocio.id)]);
    const pres = estadoCosteo ? await presupuestoNeto(c.negocio.id, estadoCosteo).catch(() => null) : null;
    // Sin el costeo confirmado nada se puede enviar a aprobar: se avisa arriba, no recién al apretar el botón.
    const bloqueoCosteo = estadoCosteo ? await bloqueoDeCosteoGuardado(c.negocio, 'enviar a aprobar').catch(() => null) : null;
    return NextResponse.json({ success: true, ...panel, posicion, presupuesto: pres ? { neto: pres.neto, fuente: pres.fuente } : null, bloqueoCosteo });
  } catch (e) {
    console.error('[auditor][GET]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  const c = await contextoAuditor(request, params);
  if (c instanceof NextResponse) return c;
  const { negocio, actor, perm } = c;
  const body = await request.json().catch(() => ({}));
  const accion = String(body.accion || '');
  const opcionId = Number(body.opcionId);

  invalidarEnVuelo(negocio.id);
  try {
    const congelado = await auditorCongelado(negocio, request.headers.get('x-user-rol'));
    if (congelado) return NextResponse.json({ error: congelado }, { status: 409 });
    // Opción de la empresa «Aprobaciones del Auditor» (migration-200): sin aprobaciones, lo firmado queda aprobado al instante.
    const sinAprobaciones = (accion === 'firmar_y_enviar' || accion === 'solicitar_aprobacion') && !(await aprobacionesAuditorActivas(await clienteDeNegocio(negocio.id)));
    // El costeo sin verificar no pasa a aprobación (app/lib/costeo-control.ts).
    if (accion === 'firmar_y_enviar' || accion === 'solicitar_aprobacion') {
      const bloqueo = await bloqueoDeCosteoGuardado(negocio, 'enviar a aprobar');
      if (bloqueo) return NextResponse.json({ error: bloqueo }, { status: 409 });
    }
    switch (accion) {
      case 'leer_documento': {
        const url = String(body.url || '');
        // Solo se leen documentos que de verdad están en la caja de cotizaciones de ESTA licitación.
        const [rows] = await pool.query(
          `SELECT documento_nombre FROM documentos_cache WHERE licitacion_codigo = ? AND subcategoria = 'cotizaciones' AND documento_url_local = ? LIMIT 1`,
          [await codigoDocsDeNegocio(negocio.id, negocio.licitacion_codigo), url]) as any;
        if (!(rows as any[]).length) return NextResponse.json({ error: 'Ese documento no es una cotización de esta licitación.' }, { status: 404 });
        const r = await leerDocumentoYCrearOpciones(negocio.id, url, (rows as any[])[0].documento_nombre, actor);
        if (!r.error) await enFilaDelNegocio(negocio.id, () => juntarPiezasDeItems(negocio.id, negocio.licitacion_codigo, actor));
        if (!r.error) await reintentarFichasSueltas(negocio.id);
        return NextResponse.json({ ...r, error: r.error && textoErrorIA(r.error), success: !r.error });
      }
      case 'releer_documento': {
        // Re-análisis de UNA cotización (botón «Volver a leer»): OCR doble y rehace el emparejamiento sin perder el historial.
        const url = String(body.url || '');
        const [rows] = await pool.query(
          `SELECT documento_nombre FROM documentos_cache WHERE licitacion_codigo = ? AND subcategoria = 'cotizaciones' AND documento_url_local = ? LIMIT 1`,
          [await codigoDocsDeNegocio(negocio.id, negocio.licitacion_codigo), url]) as any;
        if (!(rows as any[]).length) return NextResponse.json({ error: 'Ese documento no es una cotización de esta licitación.' }, { status: 404 });
        const r = await releerDocumento(negocio.id, url, (rows as any[])[0].documento_nombre, actor);
        if (!r.error) await enFilaDelNegocio(negocio.id, () => juntarPiezasDeItems(negocio.id, negocio.licitacion_codigo, actor));   // igual que al leerla la primera vez
        return NextResponse.json({ ...r, error: r.error && textoErrorIA(r.error), success: !r.error });
      }
      case 'corregir_lectura': {
        // Sin IA: con las cuentas del propio documento (sin `filas`) o con la tabla que dejó la persona.
        const filas = Array.isArray(body.filas) ? body.filas.slice(0, 600).map((f: any) => ({
          origen: f.origen == null ? null : Number(f.origen), tipo: String(f.tipo || '').slice(0, 300), marca: String(f.marca || '').slice(0, 120), modelo: String(f.modelo || '').slice(0, 160),
          cantidad: Number(f.cantidad), precio: Number(f.precio), cargo: f.cargo === true,
        })) : null;
        const r = await enFilaDelNegocio(negocio.id, () => corregirLectura(negocio.id, Number(body.extraccionId), filas, body.iva === 'neto' || body.iva === 'incluido' ? body.iva : null, actor));
        if (!r.error) await enFilaDelNegocio(negocio.id, () => juntarPiezasDeItems(negocio.id, negocio.licitacion_codigo, actor));
        return NextResponse.json({ ...r, success: !r.error });
      }
      case 'responder_moneda': {
        // Cotización en dólares u otra moneda: la persona dice si se pasa a pesos (valor de hoy) o se queda como está.
        const r = await enFilaDelNegocio(negocio.id, () => responderMoneda(negocio.id, Number(body.extraccionId), body.pasar === true, actor));
        if (!r.error && body.pasar === true) await enFilaDelNegocio(negocio.id, () => juntarPiezasDeItems(negocio.id, negocio.licitacion_codigo, actor));
        return NextResponse.json({ ...r, success: !r.error });
      }
      case 'emparejar_documento': {
        // Re-aplica el emparejamiento sobre una extracción YA leída (sin volver a llamar a la IA).
        const r = await crearOpcionesDesdeExtraccion(negocio.id, Number(body.extraccionId), actor);
        await juntarPiezasDeItems(negocio.id, negocio.licitacion_codigo, actor);
        return NextResponse.json({ success: true, ...r });
      }
      case 'asignar_producto': {
        const id = await asignarProductoALinea(negocio.id, Number(body.extraccionId), Number(body.productoIdx), String(body.filaId || ''), actor);
        await juntarPiezasDeItems(negocio.id, negocio.licitacion_codigo, actor);
        await reintentarFichasSueltas(negocio.id);
        return NextResponse.json({ success: true, opcionId: id });
      }
      case 'sugerir_lineas': {
        const r = await enFilaDelNegocio(negocio.id, () => sugerirLineasDelNegocio(negocio.id, actor));
        await juntarPiezasDeItems(negocio.id, negocio.licitacion_codigo, actor);
        await reintentarFichasSueltas(negocio.id);
        return NextResponse.json({ success: true, ...r, error: r.error && textoErrorIA(r.error) });
      }
      case 'ignorar_producto':
        await ignorarProductoSinLinea(negocio.id, Number(body.extraccionId), Number(body.productoIdx), body.ignorado !== false, actor); break;
      case 'cambiar_via':
        if (body.via !== 'liviana' && body.via !== 'completa') return NextResponse.json({ error: 'Vía inválida' }, { status: 400 });
        await cambiarVia(negocio.id, opcionId, body.via); break;
      case 'descartar': await descartarOpcion(negocio.id, opcionId, String(body.motivo || '')); break;
      case 'restaurar': await restaurarOpcion(negocio.id, opcionId); break;
      case 'mover_linea': await moverOpcionALinea(negocio.id, opcionId, String(body.filaId || ''), actor); break;
      case 'firmar': await firmarOpcion(negocio.id, negocio.licitacion_codigo, opcionId, actor, perm.esEM); break;
      case 'firmar_y_enviar': {
        // Un clic en vez de tres (27-oct-2026, 1414396-26-LP26: Alexis, que es EM, firmó, se pidió aprobación a sí mismo y se aprobó).
        // Firma + pasada final (revisita el link solo si su lectura es antigua) y, si quien firma
        // es EM, aprobada en el mismo paso. Si la pasada final encuentra algo, la opción queda firmada y se ve qué falta.
        await firmarOpcion(negocio.id, negocio.licitacion_codigo, opcionId, actor, perm.esEM);
        let r: { cambios: string[] };
        try { r = await solicitarAprobacion(negocio.id, negocio.licitacion_codigo, opcionId, actor); }
        catch (e) { throw new Error(`Quedó elegida, pero no pasó a aprobación: ${e instanceof Error ? e.message : String(e)}`); }
        if (perm.esEM || sinAprobaciones) await resolverAprobacion(negocio.id, opcionId, 'aprobar', perm.esEM ? 'Firmada y aprobada en un paso por el EM.' : 'Firmada y aprobada en un paso: la empresa no usa aprobaciones.', actor);
        else await avisarAlEM(negocio.id, `${actor.nombre} pidió aprobar una opción del Auditor (${negocio.licitacion_codigo}). Está en Aprobaciones → Opciones del Auditor.`, actor);
        return NextResponse.json({ success: true, cambios: r.cambios, aprobada: perm.esEM || sinAprobaciones });
      }
      case 'elegir_opcion': await elegirOpcion(negocio.id, opcionId, body.elegir !== false, actor); break;
      case 'quitar_firma': await quitarFirma(negocio.id, opcionId); break;
      case 'solicitar_aprobacion': {
        const r = await solicitarAprobacion(negocio.id, negocio.licitacion_codigo, opcionId, actor);
        if (sinAprobaciones) {
          await resolverAprobacion(negocio.id, opcionId, 'aprobar', 'Aprobada al instante: la empresa no usa aprobaciones.', actor);
          return NextResponse.json({ success: true, cambios: r.cambios, aprobada: true });
        }
        // Aviso a los EM (campana): antes nadie se enteraba de que había algo esperando su aprobación.
        await avisarAlEM(negocio.id, `${actor.nombre} pidió aprobar una opción del Auditor (${negocio.licitacion_codigo}). Está en Aprobaciones → Opciones del Auditor.`, actor);
        return NextResponse.json({ success: true, cambios: r.cambios });
      }
      case 'no_ofertar': await marcarNoOfertada(negocio.id, String(body.filaId || ''), String(body.motivo || ''), actor); break;
      case 'reofertar': await reofertarLinea(negocio.id, String(body.filaId || ''), actor); break;
      case 'agregar_costo_asociado': {
        const materia = String(body.materia || '').trim();
        if (!materia) return NextResponse.json({ error: 'Indica la materia del costo (capacitación, instalación, despacho…).' }, { status: 400 });
        const monto = body.montoEstimado != null && body.montoEstimado !== '' ? Number(body.montoEstimado) : null;
        if (monto != null && (!Number.isFinite(monto) || monto < 0)) return NextResponse.json({ error: 'El monto estimado debe ser un número mayor o igual a cero.' }, { status: 400 });
        const id = await agregarCostoAsociado(negocio.id, {
          filaId: body.filaId ? String(body.filaId) : null, materia, exigeBaseLiteral: body.exigeBaseLiteral ? String(body.exigeBaseLiteral) : null,
          fuenteBases: body.fuenteBases ? String(body.fuenteBases) : null, cuantificacion: body.cuantificacion ? String(body.cuantificacion) : null,
          montoEstimado: monto, origen: 'manual',
        }, actor);
        return NextResponse.json({ success: true, id });
      }
      case 'estimar_costo_asociado':
        await estimarCostoAsociado(negocio.id, Number(body.id), body.monto === null || body.monto === '' || body.monto === undefined ? null : Number(body.monto), actor); break;
      case 'anular_costo_asociado': await anularCostoAsociado(negocio.id, Number(body.id), String(body.comentario || ''), actor); break;
      case 'restaurar_costo_asociado': await restaurarCostoAsociado(negocio.id, Number(body.id), actor); break;
      case 'verificar_tecnico': {
        const r = await verificarTecnicoDeOpcion(negocio.id, negocio.licitacion_codigo, opcionId, actor, body.solo === true);
        return NextResponse.json({ success: true, ...r });
      }
      case 'posicion_precio': {
        const p = await generarPosicionAuditor(negocio.id, negocio.licitacion_codigo, actor);
        return NextResponse.json({ success: true, posicion: p });
      }
      case 'verificar_costo_ia': {
        const r = await verificarCostoIADeOpcion(negocio.id, negocio.licitacion_codigo, opcionId, actor);
        return NextResponse.json({ success: !r.error, error: r.error, alertas: r.resultado?.alertas.length ?? 0, ayuda: !!r.resultado?.ayuda, descartados: r.resultado?.descartados.length ?? 0 });
      }
      case 'verificar_mercado': {
        const m = await verificarMercadoDeOpcion(negocio.id, opcionId, actor);
        return NextResponse.json({ success: true, referencias: m.referencias.length, descartadas: m.descartadas.length, error: m.error });
      }
      case 'justificar_ahorro':
        await justificarAhorroDeOpcion(negocio.id, opcionId, String(body.texto || ''), actor); break;
      case 'confirmar_celda':
        // El asistente cierra un ❓ con un clic (comparador técnico v3.0): sin respaldo, queda quién y cuándo.
        // Regla del dueño (09-nov-2026): al dar por cumplido un ❌ o un ❓ el asistente escribe LO QUE OFERTAMOS: es lo que va a la ficha técnica y
        // al anexo técnico, para que la casilla no quede vacía. La aceptación en lote del EM (`exigirValor: false`) acepta lo ya complementado.
        if (body.confirmada !== false && body.exigirValor !== false && String(body.valor || '').trim().length < 3)
          return NextResponse.json({ error: 'Escribe lo que ofertamos para este requisito: se usa en la ficha técnica y en el anexo.' }, { status: 400 });
        await confirmarCeldaTecnica(negocio.id, opcionId, Number(body.n), body.confirmada !== false, actor, String(body.motivo || ''), perm.esEM, String(body.valor || '')); break;
      case 'respaldar_celda':
        // El asistente adjunta un documento o imagen a un requisito (no lo cierra: lo revisa el EM con el «ojo»).
        await respaldarCeldaTecnica(negocio.id, opcionId, Number(body.n), String(body.url || ''), String(body.nombre || 'respaldo'), String(body.nota || ''), actor, body.quitar === true);
        // Un complemento no cierra el requisito: lo acepta el EM. Se le avisa (no al quitar uno).
        if (body.quitar !== true) await avisarAlEM(negocio.id, `${actor.nombre} complementó el requisito ${Number(body.n)} de una opción del Auditor (${negocio.licitacion_codigo}). Revísalo en Aprobaciones → Opciones del Auditor.`, actor);
        break;
      case 'crear_opcion': {
        // Opción SIN link ni cotización (el producto no está en la web): línea + marca/modelo. Después se le sube la ficha técnica.
        const id = await crearOpcionManual(negocio.id, String(body.filaId || ''), {
          marca: body.marca ? String(body.marca) : null, modelo: body.modelo ? String(body.modelo) : null,
          sku: body.sku ? String(body.sku) : null, proveedor: body.proveedor ? String(body.proveedor) : null,
        }, actor);
        return NextResponse.json({ success: true, opcionId: id });
      }
      case 'repartir_ficha':
      case 'agregar_ficha': {
        // Ficha técnica (PDF/imagen) subida a la caja «Fichas técnicas» de Documentos Propios de ESTA licitación.
        const url = String(body.url || '');
        const [rows] = await pool.query(
          `SELECT documento_nombre FROM documentos_cache WHERE licitacion_codigo = ? AND subcategoria = 'fichas_tecnicas' AND documento_url_local = ? LIMIT 1`,
          [await codigoDocsDeNegocio(negocio.id, negocio.licitacion_codigo), url]) as any;
        if (!(rows as any[]).length) return NextResponse.json({ error: 'Ese documento no es una ficha técnica de esta licitación.' }, { status: 404 });
        // Ficha en texto: solo con la captura de dónde se copió (28-oct-2026). Mover una que ya está en uso no la pide de nuevo.
        if (esFichaDeTexto(String((rows as any[])[0].documento_nombre || '')) && !(Number(body.moverDe) > 0) && !(await origenesFichaTexto(negocio.id)).has(url)) {
          if (!body.origenImagen) return NextResponse.json({ error: 'Una ficha en texto necesita la captura (imagen) de dónde copiaste el texto. Usa «Pegar el texto de la ficha» y adjunta la captura.' }, { status: 400 });
          await registrarOrigenFichaTexto(negocio.id, negocio.licitacion_codigo, url, String(body.origenImagen), actor);
        }
        if (body.accion === 'repartir_ficha') {
          const rep = await repartirFicha({ negocioId: negocio.id, url, nombre: (rows as any[])[0].documento_nombre, actor });
          return NextResponse.json({ ...rep, success: rep.estado !== 'error' });
        }
        const r = await agregarFichaAOpcion({
          negocioId: negocio.id, opcionId: Number.isFinite(opcionId) ? opcionId : null, filaId: body.filaId ? String(body.filaId) : null,
          url, nombre: (rows as any[])[0].documento_nombre,
          productoIdx: body.productoIdx != null && body.productoIdx !== '' ? Number(body.productoIdx) : null, forzar: body.forzar === true, actor,
        });
        // «Mover» una ficha (pestaña Fichas técnicas): primero se agrega al destino con todos sus chequeos; SOLO si quedó agregada se quita de donde estaba.
        let movida: { opcionId: number; filaId: string } | null = null;
        const moverDe = Number(body.moverDe);
        if (r.estado === 'agregada' && Number.isFinite(moverDe) && moverDe > 0) {
          const [ori] = await pool.query(`SELECT opcion_id FROM auditor_respaldo WHERE id = ? AND negocio_id = ?`, [moverDe, negocio.id]) as any;
          if ((ori as any[])[0] && (ori as any[])[0].opcion_id !== r.opcionId) movida = await quitarFichaDeOpcion(negocio.id, moverDe, actor, 'se movió a otra opción');
        }
        // Cargarle la ficha a una cotización es elegirla (dueño, 24-dic-2026). Si el ítem ya se envió a aprobar, la ficha queda y la elección no cambia.
        let elegida = false;
        if (r.estado === 'agregada' && Number.isFinite(opcionId)) elegida = await elegirOpcion(negocio.id, opcionId, true, actor).then(() => true, () => false);
        return NextResponse.json({ ...r, movidaDe: movida, elegida, success: r.estado !== 'error' });
      }
      case 'poner_complemento': {
        // Suma a la opción un producto/cargo de su misma cotización (el monto sale de la extracción) o un cargo a mano con motivo.
        const m = body.manual ? { nombre: String(body.manual.nombre || ''), monto: Number(body.manual.monto), unidades: Number(body.manual.unidades || 1), motivo: String(body.manual.motivo || '') } : undefined;
        const r = await ponerComplemento(negocio.id, opcionId, String(body.clave || ''), actor, m);
        return NextResponse.json({ success: true, ...r });
      }
      case 'unir_pieza': {
        // La opción `piezaId` pasa a ser una pieza (complemento) del conjunto de `opcionId`.
        const r = await unirOpcionComoPieza(negocio.id, negocio.licitacion_codigo, opcionId, Number(body.piezaId), actor);
        return NextResponse.json({ success: true, ...r });
      }
      case 'sumar_piezas': {
        // Varias piezas de una vez, cada una con la cantidad que se compra para el ítem (los montos los calcula el servidor).
        const piezas = (Array.isArray(body.piezas) ? body.piezas : []).slice(0, 40).map((p: any) => ({ clave: String(p?.clave || ''), cantidad: Number(p?.cantidad) }));
        const r = await sumarPiezas(negocio.id, negocio.licitacion_codigo, opcionId, piezas, actor);
        return NextResponse.json({ success: true, ...r });
      }
      case 'quitar_complemento': await quitarComplemento(negocio.id, opcionId, String(body.clave || ''), actor); break;
      case 'quitar_ficha': {
        // Deja de usar la ficha en esa opción (no borra el archivo) y retira las comparaciones técnicas hechas con ella: se vuelve a comparar la línea.
        const q = await quitarFichaDeOpcion(negocio.id, Number(body.respaldoId), actor, String(body.motivo || ''));
        return NextResponse.json({ success: true, ...q });
      }
      case 'generar_ficha_propia': {
        // NUESTRA ficha técnica (PDF) desde la comparación del Auditor; solo con lo técnico cumplido. Queda en Documentos › Anexos Técnicos.
        // Desde el botón de una opción se arma la ficha de TODA su línea (todos sus ítems en un PDF); con opcionIds, exactamente esas.
        const r = Array.isArray(body.opcionIds)
          ? await generarFichaPropia(negocio.id, negocio.licitacion_codigo, body.opcionIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0), actor.id)
          : await generarFichaPropiaDeLinea(negocio.id, negocio.licitacion_codigo, opcionId, actor.id);
        return NextResponse.json({ success: true, ...r });
      }
      case 'buscar_ficha_link': {
        // Solo MIRA la página del link y lista las fichas que ofrece: no descarga nada.
        const r = await buscarFichaEnLink(negocio.id, opcionId);
        return NextResponse.json({ success: true, ...r });
      }
      case 'traer_ficha_link': {
        // Descarga la ficha que la persona aceptó en pantalla (solo una de las que la búsqueda ofreció).
        const r = await traerFichaDeLink(negocio.id, opcionId, String(body.url || ''), actor);
        return NextResponse.json({ ...r, success: r.estado !== 'error' });
      }
      case 'descuento_global':
        await decidirDescuentoGlobal(negocio.id, opcionId, body.aplicar === true, body.todas === true, actor); break;
      case 'corregir_costo':
        // Precio y/o IVA fijado a mano, con motivo obligatorio (queda quién y cuándo; se puede deshacer).
        await corregirCostoOpcion(negocio.id, opcionId, { precio: body.precio != null && body.precio !== '' ? Number(body.precio) : null, iva: body.iva ? String(body.iva) : null, motivo: String(body.motivo || '') }, actor); break;
      case 'corregir_producto':
        await corregirProductoOpcion(negocio.id, opcionId, { marca: body.marca != null ? String(body.marca) : null, modelo: body.modelo != null ? String(body.modelo) : null, motivo: String(body.motivo || '') }, actor); break;
      case 'poner_foto_ficha': await ponerFotoFicha(negocio.id, opcionId, body.url ? String(body.url) : null, actor); break;
      case 'quitar_correccion_costo': await quitarCorreccionCosto(negocio.id, opcionId, actor); break;
      case 'agregar_link': {
        const r = await agregarLinkALinea(negocio.id, String(body.filaId || ''), String(body.url || ''), actor);
        return NextResponse.json({ success: true, ...r });
      }
      case 'revisitar_link': {
        // Vuelve a visitar el link de la opción y compara con la captura anterior (si el precio cambió, nace un respaldo nuevo).
        const cambios = await revisitarLinkDeOpcion(negocio.id, opcionId, actor);
        return NextResponse.json({ success: true, cambios });
      }
      case 'aprobar':
      case 'rechazar':
        if (!perm.esEM) return NextResponse.json({ error: 'Aprobar o rechazar requiere ser EM (jefe de ventas o admin).' }, { status: 403 });
        await resolverAprobacion(negocio.id, opcionId, accion, body.comentario ? String(body.comentario) : null, actor);
        await avisarDecisionAlAsistente(negocio.id, accion, actor, body.comentario ? String(body.comentario) : null);
        break;
      case 'retirar_aprobacion':
        if (!perm.esEM) return NextResponse.json({ error: 'Retirar una aprobación requiere ser EM (jefe de ventas o admin).' }, { status: 403 });
        await retirarAprobacion(negocio.id, opcionId, String(body.motivo || ''), actor);
        break;
      default:
        return NextResponse.json({ error: `Acción desconocida: ${accion}` }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[auditor][POST]', accion, msg);
    return NextResponse.json({ error: textoErrorIA(msg) }, { status: 400 });
  } finally {
    invalidarEnVuelo(negocio.id);
  }
}
