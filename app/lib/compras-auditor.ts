// app/lib/compras-auditor.ts
// AUDITOR DE COMPRAS (spec §8) — hermano del Auditor Técnico (motor-comercial.ts) pero aplicado a
// cotizaciones de proveedores en vez de a la oferta. Instrucción explícita de la spec (§8.1): "no
// es un comparador, es un sugeridor" — entrega recomendaciones razonadas, exige IA, no lógica de
// planilla que solo ordena columnas.
//
// REGLA DE NO EXCLUSIÓN (§8.8.1): ningún proveedor se excluye del ranking por incumplimiento
// técnico. Importa QUÉ no cumple, no QUE no cumpla. Único caso de exclusión real: "producto
// totalmente distinto a lo pedido" (NO_ES_EL_PRODUCTO). Todo lo demás se clasifica en un espectro
// (CUMPLE / MEJORA / INFERIOR_NEGOCIABLE / INFERIOR_INSALVABLE), nunca se descarta en silencio.
//
// ORIGEN GEOGRÁFICO FIJO (§8.10.1): todas las distancias se calculan desde la bodega de Talagante
// (Epeira 575), no desde Santiago ni la casa matriz. Viaje interno local = $40.000 (§8.10.2).
import { fetchConTimeout } from '@/app/lib/fetch-timeout';
import { precioClpDeItemIA } from '@/app/lib/compras-precio-homologacion';
import { marcarCotizandoSiHayCotizacion } from '@/app/lib/compras-avance-estados';
import { programarPareoGlobal, conLecturaEnCurso } from '@/app/lib/compras-pareo-global';
import pool from '@/app/lib/db';
import { descuentoDelDocumento, estadoDelDescuento, clasificarPrecio, type EstadoDescuento } from '@/app/lib/compras-descuento-core';
import { setsDeCotizaciones, setVigente } from '@/app/lib/compras-sets';
import { vinculosDeCotizaciones } from '@/app/lib/compras-vinculos';
import { vinculosVigentes, type Vinculo } from '@/app/lib/compras-vinculos-core';
import type { SetGuardado } from '@/app/lib/compras-sets-core';
import { precioPorUnidadDeProducto, conversionDesdeTexto, productoQueCubreLaLinea, numeroApareceEnTexto, lineasDesdeTabla, corregirAdicionalesConLineas, lineasSinAsignar, lineaDelProducto, desajustesProductoLinea, sinComponentesDeLaLineaPropia, factoresPrecioDeCotizacion, lineasAlternativas, asignacionRespaldadaPorDocumento, type LineaCotizacion } from '@/app/lib/compras-cotizacion-lineas';
import { resolverCotizacion } from '@/app/lib/compras-cotizacion-resolver';
import { conCupo } from '@/app/lib/cupo-ia';
import { claudeORespaldo, leerConClaude as leerConClaudeBase } from '@/app/lib/lector-claude';
import { esRutPropio } from '@/app/lib/auditor-compras-datos';
import { filasDeCotizacion, programarAuditoria } from '@/app/lib/auditor-compras';
import { adicionalesDeCotizaciones, recalcularPreciosDeCotizacion, cargarFleteAProductos, separarFlete, separarFleteAlReleer, type AdicionalFila } from '@/app/lib/compras-adicionales';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { crearChatIA as crearChatIABase, KIMI_CON_RESPALDO_GLM } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
const crearChatIA = conModuloIA('compras', crearChatIABase);
const leerConClaude = conModuloIA('compras', leerConClaudeBase, 'pareo');
import { parseJsonIA } from '@/app/lib/json-ia';
import { proveedorPorRut, listarComprasOc, listarComprasDte } from '@/app/lib/obuma';
import { listarProductosCompra, invalidarAprobacionesCompras, type ProductoCompra } from '@/app/lib/compras';
import { obtenerOCrearProveedor } from '@/app/lib/compras-proveedores';
import { dolaresDelDetalle, detalleEnDolares, dolaresPorConfirmar, fleteEnDolares, lineasEnDolares, notaFleteEnDolares, notasSinMarcasDeDolares, pasarTextoAPesos, MARCA_DOLARES_SIN_PASAR } from '@/app/lib/compras-cotizacion-dolares-core';
import { obtenerTipoCambio } from '@/app/lib/tipo-cambio';
import { parsearDiasDeTexto } from '@/app/lib/numeros';
import { auditarCotizacionEnSegundoPlano, rutValido } from '@/app/lib/compras-auditoria-cotizacion';
import { netoDesdeBruto, precioONull, conDescuento, ivaIncluidoDelTexto } from '@/app/lib/compras-cotizacion-lectura';
import { AVISO_LECTURA_INCOMPLETA, monedaDelDocumento, motivoSinLeer } from '@/app/lib/carga-masiva-core';
import { ErrorLectura } from '@/app/lib/lectura-archivo';
import type { DatosExtraidosCotizacion } from '@/app/lib/compras-cotizacion-ocr';
import { vaIncluidoEnOtro, incluidosSinSuProducto, CONCEPTO_DESPACHO } from '@/app/lib/compras-precio-vs-costeo';
import { adicionalesDesdeIA, cotizacionEsPorUnidad, baseDeCotizacionPorUnidad, faltantesDesdeIA, incluidosDesdeIA, citaVerificada, baseAlReleer } from '@/app/lib/compras-adicionales-ia';
import { recomendarCombinaciones, type EtiquetaRecomendada } from '@/app/lib/compras-recomendaciones';
import { esSubestadoFuera } from '@/app/lib/compras-no-adjudicadas';
import { aplicarDespacho, esCondicion, esDespacho } from '@/app/lib/compras-despacho';
import { fletesDeCompra, cambiarFleteEnDetalle } from '@/app/lib/compras-flete-core';

async function licitacionDeNegocio(negocioId: number): Promise<string | null> {
  const [rows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  return (rows as any[])[0]?.licitacion_codigo ?? null;
}
const fmtMonto = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);

export const VIAJE_INTERNO_CLP = 40_000; // §8.10.2 — editable acá, no disperso en el código
export const BODEGA_ORIGEN = 'Epeira 575, Talagante'; // §8.10.1

// 'directa' = compra directa sin cotización (ferretería / retail): precio de referencia + proveedor, sin documento.
export type OrigenCotizacion = 'pdf' | 'imagen' | 'whatsapp' | 'texto' | 'correo' | 'llamada' | 'directa';
export type CumpleItem = 'CUMPLE' | 'MEJORA' | 'INFERIOR_NEGOCIABLE' | 'INFERIOR_INSALVABLE' | 'NO_ES_EL_PRODUCTO';

export interface DatosCotizacion {
  proveedorNombre: string; proveedorRut?: string | null;
  proveedorId?: number | null; // engancha al catálogo de compras-proveedores.ts, si se eligió uno
  origen: OrigenCotizacion;
  descripcionLibre?: string | null;
  // `precioUnitario`/`precioTotal` que llegan acá son BRUTOS (lo que dice el documento, antes de
  // descuento) — `descuentoPct`, si viene, se aplica adentro de registrarCotizacion para calcular el
  // NETO real, que es el que termina guardado en `precio_unitario`/`precio_total` (mismo campo de
  // siempre — nada río abajo tuvo que enterarse de que existe un descuento). Pedido explícito del
  // usuario (14-sep-2026, caso real Trotec Chile 4%): sin esto, cada cotización con descuento se
  // guardaba con el precio de ANTES de negociar, y el cuadro comparativo/escenarios/margen nunca
  // veían lo barato que salió de verdad.
  precioUnitario?: number | null; precioTotal?: number | null; descuentoPct?: number | null; moneda?: string;
  plazoEntregaTexto?: string | null; plazoEntregaDias?: number | null;
  // Cargo REAL de flete que cobra el proveedor, si lo desglosa en el documento (pedido explícito,
  // 14-sep-2026: "si pongo no incluye flete es porque nos cobran el flete pero no me deja poner
  // cuánto es"). Cuando viene, `calcularEscenarios` lo usa en vez de adivinar con el interno fijo
  // ($40.000, §8.10.2) — ver el comentario largo en la función `armar` más abajo.
  fleteMonto?: number | null;
  incluyeFlete?: boolean | null; direccionBodega?: string | null;
  // Quién lleva la mercadería y cuánto cuesta el flete (migration-141). Si vienen, mandan sobre incluyeFlete/fleteMonto.
  despachoModalidad?: string | null; fleteCondicion?: string | null;
  /** true = el precio del documento YA incluye IVA: se guarda NETO (÷1,19). Solo CLP; null/false = ya es neto. */
  ivaIncluido?: boolean | null;
  fichaTecnicaUrl?: string | null; archivoUrl?: string | null; archivoNombre?: string | null;
  tomadaAt?: string | null; // si no viene, se usa ahora
  vigenciaAt?: string | null; notas?: string | null;
  // Multi-ítem al crear (§8.7, mejora de UX pedida por el usuario 09-sep-2026): si el comprador ya
  // sabe con certeza a qué producto(s) corresponde esta cotización, lo indica de una vez acá en vez
  // de crearla y abrir "Asignar productos" como paso aparte. Cuando viene, reemplaza a la
  // homologación automática por IA — ver nota en registrarCotizacion.
  itemsManual?: Array<{ productoId: number; precioUnitario: number | null; cumple: CumpleItem; detalleDesviacion?: string | null }> | null;
}

/** Registro de una cotización — cualquier formato (§8.3), incluida la telefónica (§8.4). Dispara la
 *  homologación con IA SOLA, en segundo plano, sin bloquear la respuesta del registro ni esperar a
 *  que alguien apriete "Homologar" — es la lectura ACTIVA de "visión de agentes" (§19.1): el agente
 *  de auditoría de compra actúa apenas hay una cotización nueva, no solo cuando se le pregunta. El
 *  botón manual de re-homologar sigue existiendo para corregir lo que la IA haya decidido. */
type ConDespacho = { incluyeFlete?: boolean | null; fleteMonto?: number | null; despachoModalidad?: string | null; fleteCondicion?: string | null };

/** Si la cotización trae «quién despacha» + «condición del flete», de ahí salen incluye_flete / flete_monto (lo que lee el motor de escenarios). */
function resolverFlete(d: ConDespacho): void {
  if (!esCondicion(d.fleteCondicion)) return;
  Object.assign(d, aplicarDespacho(d.despachoModalidad, d.fleteCondicion, d.fleteMonto ?? null));
}

/** Guarda las dos columnas nuevas aparte: sin la migration-141 la cotización se guarda igual (incluye_flete/flete_monto ya quedaron). */
async function guardarDespacho(cotizacionId: number, d: ConDespacho): Promise<void> {
  if (d.despachoModalidad === undefined && d.fleteCondicion === undefined) return;
  const despacho = esDespacho(d.despachoModalidad) ? d.despachoModalidad : null;
  const condicion = esCondicion(d.fleteCondicion) ? d.fleteCondicion : null;
  await pool.query(`UPDATE compras_cotizacion SET despacho_modalidad = ?, flete_condicion = ? WHERE id = ?`, [despacho, condicion, cotizacionId]).catch(() => {});
}

export async function registrarCotizacion(
  negocioId: number, datos: DatosCotizacion, actorId: number, actorNombre: string | null,
): Promise<number> {
  resolverFlete(datos);
  // Si viene de un proveedor del catálogo, ESA ficha manda sobre lo tipeado a mano — es la fuente
  // de verdad una vez que el proveedor está dado de alta (compras-proveedores.ts).
  let proveedorNombre = datos.proveedorNombre; let proveedorRut = datos.proveedorRut ?? null;
  // El lector a veces toma el RUT del COMPRADOR (nosotros) como el del proveedor (caso real PanTai, #994): nunca es válido.
  if (await esRutPropio(proveedorRut)) proveedorRut = null;
  let proveedorId = datos.proveedorId ?? null;
  if (proveedorId) {
    const [pRows] = await pool.query(`SELECT nombre_empresa, rut FROM compras_proveedor WHERE id = ?`, [proveedorId]) as any;
    const p = (pRows as any[])[0];
    if (p) { proveedorNombre = p.nombre_empresa; proveedorRut = p.rut; }
    if (await esRutPropio(proveedorRut)) proveedorRut = null;
  } else if (proveedorNombre?.trim()) {
    // Proveedor "nuevo" tipeado a mano: se le da de alta en el catálogo (ficha mínima, editable
    // después en /compras/proveedores) — sin esto se perdía todo salvo nombre/RUT en ESTA
    // cotización, y había que retipearlo cada vez que se le volviera a cotizar algo.
    // Un RUT con dígito verificador malo no entra al catálogo (auditoría 07-oct-2026: se dio de alta un proveedor con RUT
    // inválido): la cotización conserva el RUT tal como vino, para que el auditor lo marque, pero el catálogo no se contamina.
    const rutParaCatalogo = proveedorRut && rutValido(proveedorRut) ? proveedorRut : null;
    proveedorId = await obtenerOCrearProveedor(proveedorNombre, rutParaCatalogo, actorId, actorNombre).catch(() => null);
  }

  // Blindaje contra NaN (bug real 10-sep-2026): un precio tipeado con puntos de miles chilenos
  // ("6.745.621") convertido con Number() a secas da NaN, no el número — y un NaN que llega hasta
  // acá terminaba crudo en la consulta SQL (mysql2 lo escapa como el texto SIN COMILLAS "NaN", que
  // MySQL confunde con el nombre de una columna → "Unknown column 'NaN' in field list"). Los
  // llamadores ya deberían mandar números limpios (ver parsearMontoCL en los endpoints), pero esta
  // función NUNCA debe dejar pasar un NaN a la base de datos pase lo que pase río arriba.
  // Un 0 tampoco es precio ("consultar precio" se guardaba como $0 y daba "margen 100 %").
  datos.precioUnitario = precioONull(datos.precioUnitario);
  datos.precioTotal = precioONull(datos.precioTotal);
  // IVA incluido (solo pesos): se pasa a NETO antes que nada, para que descuento, bruto y todo lo de abajo trabajen en neto.
  const notaIva = datos.ivaIncluido && (datos.moneda || 'CLP') === 'CLP'
    ? `El documento informa precios con IVA incluido${datos.precioUnitario != null ? ` (${fmtMonto(datos.precioUnitario)} c/u)` : ''}; se guardaron en neto (÷ 1,19).` : null;
  if (notaIva) {
    if (datos.precioUnitario != null) datos.precioUnitario = netoDesdeBruto(datos.precioUnitario);
    if (datos.precioTotal != null) datos.precioTotal = netoDesdeBruto(datos.precioTotal);
  }
  if (datos.descuentoPct != null && (!Number.isFinite(datos.descuentoPct) || datos.descuentoPct <= 0 || datos.descuentoPct >= 100)) datos.descuentoPct = null;

  // Descuento (pedido explícito del usuario, 14-sep-2026): se aplica ACÁ, una sola vez, ANTES de
  // que el resto de la función toque `precioUnitario`/`precioTotal` — así la conversión de moneda,
  // el guardado y el evento de historial de más abajo ya trabajan con el NETO real sin saber que
  // existe un descuento. El bruto se guarda aparte, solo para mostrar el desglose.
  const precioUnitarioBruto = datos.descuentoPct != null ? datos.precioUnitario : null;
  if (datos.descuentoPct != null) {
    if (datos.precioUnitario != null) datos.precioUnitario = conDescuento(datos.precioUnitario, datos.descuentoPct, 'unitario');
    if (datos.precioTotal != null) datos.precioTotal = conDescuento(datos.precioTotal, datos.descuentoPct, 'total');
  }

  // Conversión a CLP (hallazgo real 09-sep-2026, cotización de Unisource en USD): el cuadro
  // comparativo y los escenarios comparan precios — comparar USD contra CLP sin convertir es un
  // error de cálculo, no cosmético. Se guardan AMBOS: el original (para mostrar el documento tal
  // cual llegó) y el convertido (el que de verdad entra a las cuentas), con el tipo de cambio del
  // día como foto — nunca se recalcula después.
  const moneda = datos.moneda || 'CLP';
  let tipoCambioUsado: number | null = null;
  let precioUnitarioClp = datos.precioUnitario ?? null;
  let precioTotalClp = datos.precioTotal ?? null;
  // `flete_monto` se guarda SIEMPRE en CLP (es lo que `calcularEscenarios` suma directo al costo del
  // escenario, que ya trabaja 100% en CLP) — mismo criterio de conversión que precioUnitario/Total.
  let fleteMontoClp = datos.fleteMonto ?? null;
  // En dólares no se convierte sola: se PREGUNTA (regla del dueño, 23-dic-2026). La compra directa sí: necesita su precio en pesos para la aprobación.
  const preguntarDolares = moneda === 'USD' && datos.origen !== 'directa';
  if (moneda !== 'CLP') {
    const tc = preguntarDolares ? null : await obtenerTipoCambio(moneda);
    if (tc) {
      tipoCambioUsado = tc.valor;
      precioUnitarioClp = datos.precioUnitario != null ? Math.round(datos.precioUnitario * tc.valor) : null;
      precioTotalClp = datos.precioTotal != null ? Math.round(datos.precioTotal * tc.valor) : null;
      fleteMontoClp = datos.fleteMonto != null ? Math.round(datos.fleteMonto * tc.valor) : null;
    } else {
      // Sin tipo de cambio disponible: NO se inventa un valor CLP — queda sin convertir y el
      // cuadro comparativo/escenarios la excluyen hasta que se pueda convertir.
      precioUnitarioClp = null; precioTotalClp = null; fleteMontoClp = null;
    }
  }

  // Bug real (10-sep-2026): el formulario solo pide el plazo como texto libre ("30 días hábiles")
  // — nunca hay un campo numérico separado, así que `plazo_entrega_dias` quedaba SIEMPRE null. El
  // escenario "Más rápido" (compras-auditor.ts, calcularEscenarios) ordena candidatos por ESTE
  // campo — con todos en null, el desempate era arbitrario y "Más rápido" terminaba coincidiendo
  // con los demás escenarios sin ninguna razón real (nunca comparaba plazos de verdad). Se deriva
  // acá del texto si no vino un número explícito — nunca inventa uno si el texto no trae ninguno.
  const plazoEntregaDias = datos.plazoEntregaDias ?? parsearDiasDeTexto(datos.plazoEntregaTexto);

  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `INSERT INTO compras_cotizacion
       (negocio_id, proveedor_id, proveedor_nombre, proveedor_rut, origen, descripcion_libre, precio_unitario, precio_total,
        precio_unitario_bruto, descuento_pct,
        moneda, tipo_cambio_usado, precio_unitario_clp, precio_total_clp,
        plazo_entrega_texto, plazo_entrega_dias, incluye_flete, flete_monto, direccion_bodega, ficha_tecnica_url,
        archivo_url, archivo_nombre, registrado_por, registrado_por_nombre, tomada_at, vigencia_at, notas, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      negocioId, proveedorId || null, proveedorNombre.slice(0, 300), proveedorRut || null, datos.origen,
      datos.descripcionLibre || null, datos.precioUnitario ?? null, datos.precioTotal ?? null,
      precioUnitarioBruto ?? null, datos.descuentoPct ?? null,
      moneda, tipoCambioUsado, precioUnitarioClp, precioTotalClp,
      datos.plazoEntregaTexto || null, plazoEntregaDias,
      datos.incluyeFlete == null ? null : (datos.incluyeFlete ? 1 : 0), fleteMontoClp, datos.direccionBodega || null,
      datos.fichaTecnicaUrl || null, datos.archivoUrl || null, datos.archivoNombre || null,
      actorId, actorNombre, datos.tomadaAt || ahora, datos.vigenciaAt || null, [datos.notas, notaIva, preguntarDolares && datos.fleteMonto ? notaFleteEnDolares(datos.fleteMonto) : null].filter(Boolean).join(' · ') || null, ahora,
    ],
  ) as any;
  const id = r.insertId as number;
  await guardarDespacho(id, datos);
  await separarFlete(id);   // cotización nueva: su flete va aparte, con la casilla marcada (dueño, 28-dic-2026)

  // Proveedor nuevo o antiguo (§8.5) — best-effort: si OBUMA no responde, queda NULL (no bloquea).
  if (proveedorRut) {
    proveedorNuevoOAntiguo(proveedorRut)
      .then(esNuevo => pool.query(`UPDATE compras_cotizacion SET proveedor_nuevo = ? WHERE id = ?`, [esNuevo ? 1 : 0, id]))
      .catch(() => { /* OBUMA caído o RUT no encontrado: no bloquea el registro */ });
  }
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_REGISTRADA', licitacionCodigo: await licitacionDeNegocio(negocioId),
    actorId, actorNombre,
    mensaje: `Se registró una cotización de "${proveedorNombre}" (${datos.origen})${datos.precioUnitario ? ` — ${fmtMonto(datos.precioUnitario)}` : ''}.`,
    metadata: { negocio_id: negocioId, cotizacion_id: id, proveedor: proveedorNombre, origen: datos.origen },
  });

  if (datos.itemsManual && datos.itemsManual.length > 0) {
    // El comprador ya dejó explícito a qué producto(s) corresponde y a qué precio — no tiene
    // sentido que el agente adivine encima, y hacerlo igual era una condición de carrera real: la
    // homologación es asíncrona y podía sobreescribir minutos después (vía el mismo UPSERT que usa
    // para su propio resultado) lo que el comprador acababa de tipear a mano.
    // BUG REAL (15-sep-2026, negocio 332, cotización de Eter srl en EUR): si el comprador marca el
    // checkbox de un producto pero deja "Precio unitario" en blanco (asumiendo, con razón, que el
    // precio de LA cotización completa ya es el precio de ESE producto), el ítem quedaba con
    // precio_unitario NULL para siempre — el producto salía "sin cotización, no cubierto" del
    // cuadro comparativo y los escenarios, aunque la cotización sí tuviera un precio. El camino de
    // homologación por IA (más abajo, línea ~494) YA caía al precio_unitario_clp de la cotización
    // cuando la IA no asignaba uno propio — acá faltaba exactamente ese mismo respaldo.
    const itemsClp = datos.itemsManual.map(it => ({
      productoId: it.productoId,
      precioUnitario: it.precioUnitario == null
        ? precioUnitarioClp // sin precio propio tipeado: usa el de la cotización completa (ya en CLP)
        : moneda === 'CLP' ? it.precioUnitario
        : (tipoCambioUsado ? Math.round(it.precioUnitario * tipoCambioUsado) : null), // sin tipo de cambio, no se inventa
      cumple: it.cumple,
      detalleDesviacion: preguntarDolares && (it.precioUnitario ?? datos.precioUnitario) ? detalleEnDolares((it.precioUnitario ?? datos.precioUnitario)!) : it.detalleDesviacion || null,
    }));
    await asignarItemsCotizacion(negocioId, id, itemsClp, actorId, actorNombre).catch(e =>
      console.error(`[compras-auditor] asignación manual al crear falló para cotización ${id}:`, String(e).slice(0, 200)));
  } else if (!preguntarDolares) {   // en dólares: se empareja recién cuando respondan si se pasa a pesos (convertirPrimeraVez)
    // Agente activo (§19.1): homologa sola, sin que nadie la dispare. Fire-and-forget — si la IA
    // falla o tarda, la cotización ya quedó registrada y el botón "Homologar con IA" sigue
    // disponible para reintentar a mano.
    conLecturaEnCurso(negocioId, () => homologarCotizacionIA(id))
      .then(() => programarPareoGlobal(negocioId))   // con todas las cotizaciones a la vista (cantidad repartida, comparación entre proveedores)
      .catch(e => console.error(`[compras-auditor] homologación automática falló para cotización ${id}:`, String(e).slice(0, 200)));
  }

  return id;
}

// ── Editar / eliminar una cotización ya registrada (pedido explícito del usuario, 14-sep-2026:
// "tampoco se pueden eliminar ni editar las cotizaciones y eso es básico") ─────────────────────────
export interface DatosEdicionCotizacion {
  proveedorNombre: string; proveedorRut?: string | null;
  descripcionLibre?: string | null;
  precioUnitario?: number | null; precioTotal?: number | null; descuentoPct?: number | null; moneda?: string;
  plazoEntregaTexto?: string | null; incluyeFlete?: boolean | null; fleteMonto?: number | null;
  despachoModalidad?: string | null; fleteCondicion?: string | null;
  vigenciaAt?: string | null; notas?: string | null;
}

/** Reemplaza los datos de una cotización ya registrada (proveedor, precio, descuento, plazo, flete)
 *  — mismo cálculo de descuento/moneda que `registrarCotizacion`, para que editar y crear nunca
 *  diverjan en cómo calculan el neto. NO toca los ítems asignados (eso sigue siendo "Asignar
 *  productos", un paso aparte) — así una corrección de precio en la cabecera no pisa en silencio
 *  una asignación que alguien ya revisó a mano. */
export async function actualizarCotizacion(
  negocioId: number, cotizacionId: number, datos: DatosEdicionCotizacion, actorId: number, actorNombre: string | null,
): Promise<void> {
  resolverFlete(datos);
  const [existe] = await pool.query(`SELECT id, proveedor_nombre FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]) as any;
  if (!(existe as any[])[0]) throw new Error('Cotización no encontrada.');
  if (!datos.proveedorNombre?.trim()) throw new Error('Falta el proveedor.');

  let proveedorNombre = datos.proveedorNombre.trim();
  let proveedorRut = datos.proveedorRut ?? null;
  if (await esRutPropio(proveedorRut)) proveedorRut = null; // ver registrarCotizacion
  const proveedorId = await obtenerOCrearProveedor(proveedorNombre, proveedorRut, actorId, actorNombre).catch(() => null);
  if (proveedorId) {
    const [pRows] = await pool.query(`SELECT nombre_empresa, rut FROM compras_proveedor WHERE id = ?`, [proveedorId]) as any;
    const p = (pRows as any[])[0];
    if (p) { proveedorNombre = p.nombre_empresa; proveedorRut = p.rut; }
    if (await esRutPropio(proveedorRut)) proveedorRut = null;
  }

  if (datos.precioUnitario != null && !Number.isFinite(datos.precioUnitario)) datos.precioUnitario = null;
  if (datos.precioTotal != null && !Number.isFinite(datos.precioTotal)) datos.precioTotal = null;
  if (datos.descuentoPct != null && (!Number.isFinite(datos.descuentoPct) || datos.descuentoPct <= 0 || datos.descuentoPct >= 100)) datos.descuentoPct = null;

  // Mismo cálculo de descuento que registrarCotizacion — ver el comentario largo ahí.
  const precioUnitarioBruto = datos.descuentoPct != null ? datos.precioUnitario : null;
  if (datos.descuentoPct != null) {
    if (datos.precioUnitario != null) datos.precioUnitario = conDescuento(datos.precioUnitario, datos.descuentoPct, 'unitario');
    if (datos.precioTotal != null) datos.precioTotal = conDescuento(datos.precioTotal, datos.descuentoPct, 'total');
  }

  const moneda = datos.moneda || 'CLP';
  let tipoCambioUsado: number | null = null;
  let precioUnitarioClp = datos.precioUnitario ?? null;
  let precioTotalClp = datos.precioTotal ?? null;
  let fleteMontoClp = datos.fleteMonto ?? null;
  if (moneda !== 'CLP') {
    // El tipo de cambio ya guardado se mantiene (el del día en que se subió, o el puesto a mano): editar datos no lo cambia por el de hoy.
    const [[guardado]]: any = await pool.query(`SELECT moneda, tipo_cambio_usado FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]);
    const tc = guardado?.moneda === moneda && Number(guardado.tipo_cambio_usado) > 0 ? { valor: Number(guardado.tipo_cambio_usado) }
      : guardado?.moneda === moneda && moneda === 'USD' ? null   // sigue en dólares: editar sus datos no responde la pregunta
      : await obtenerTipoCambio(moneda);
    if (!tc && moneda === 'USD') {   // su flete en dólares vive en las notas hasta que se pase a pesos
      const [[n]]: any = await pool.query(`SELECT notas FROM compras_cotizacion WHERE id = ?`, [cotizacionId]);
      const dejada = String(n?.notas || '').split(' · ').filter(t => t.startsWith(MARCA_DOLARES_SIN_PASAR));
      datos.notas = [...notasSinMarcasDeDolares(datos.notas ?? n?.notas), ...dejada, ...(datos.fleteMonto ? [notaFleteEnDolares(datos.fleteMonto)] : [])].join(' · ');
    }
    if (tc) {
      tipoCambioUsado = tc.valor;
      precioUnitarioClp = datos.precioUnitario != null ? Math.round(datos.precioUnitario * tc.valor) : null;
      precioTotalClp = datos.precioTotal != null ? Math.round(datos.precioTotal * tc.valor) : null;
      fleteMontoClp = datos.fleteMonto != null ? Math.round(datos.fleteMonto * tc.valor) : null;
    } else {
      precioUnitarioClp = null; precioTotalClp = null; fleteMontoClp = null;
    }
  }

  const plazoEntregaDias = parsearDiasDeTexto(datos.plazoEntregaTexto);

  // Precio de cabecera ANTES de editar: los productos asignados que tenían ESE precio (cotización de un solo precio) lo siguen (ver más abajo).
  const [[previo]]: any = await pool.query(`SELECT precio_unitario_clp, precio_unitario_bruto, descuento_pct, tipo_cambio_usado FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]);
  const enClp = (v: unknown, tc: unknown) => v == null ? null : Math.round(Number(v) * (moneda !== 'CLP' && Number(tc) > 0 ? Number(tc) : 1) * 100) / 100;
  const precioCabeceraPrevio = previo?.precio_unitario_clp != null ? Number(previo.precio_unitario_clp) : null;
  const brutoPrevio = enClp(previo?.precio_unitario_bruto, previo?.tipo_cambio_usado);
  const pctCambio = Math.abs(Number(previo?.descuento_pct ?? 0) - Number(datos.descuentoPct ?? 0)) >= 0.005;

  await pool.query(
    `UPDATE compras_cotizacion SET
       proveedor_id = ?, proveedor_nombre = ?, proveedor_rut = ?, descripcion_libre = ?,
       precio_unitario = ?, precio_total = ?, precio_unitario_bruto = ?, descuento_pct = ?,
       moneda = ?, tipo_cambio_usado = ?, precio_unitario_clp = ?, precio_total_clp = ?,
       plazo_entrega_texto = ?, plazo_entrega_dias = ?, incluye_flete = ?, flete_monto = ?, vigencia_at = ?, notas = COALESCE(?, notas)
     WHERE id = ? AND negocio_id = ?`,
    [
      proveedorId || null, proveedorNombre.slice(0, 300), proveedorRut || null, datos.descripcionLibre || null,
      datos.precioUnitario ?? null, datos.precioTotal ?? null, precioUnitarioBruto ?? null, datos.descuentoPct ?? null,
      moneda, tipoCambioUsado, precioUnitarioClp, precioTotalClp,
      datos.plazoEntregaTexto || null, plazoEntregaDias,
      datos.incluyeFlete == null ? null : (datos.incluyeFlete ? 1 : 0), fleteMontoClp, datos.vigenciaAt || null, datos.notas || null,
      cotizacionId, negocioId,
    ],
  );
  // Cambió el nombre del proveedor: la compra elegida lo sigue (1356), salvo que otra cotización todavía use el nombre anterior.
  const nombreAntes = String((existe as any[])[0].proveedor_nombre || '');
  if (nombreAntes !== proveedorNombre.slice(0, 300)) {
    const [otras] = await pool.query(`SELECT 1 FROM compras_cotizacion WHERE negocio_id = ? AND proveedor_nombre = ? LIMIT 1`, [negocioId, nombreAntes]) as any;
    if (!(otras as any[]).length) await renombrarEnCompraElegida(negocioId, nombreAntes, proveedorNombre.slice(0, 300));
  }

  await guardarDespacho(cotizacionId, datos);

  // «Edité el precio y no se refleja» (#305, despachos de camas $84.034 → $84.123): el precio de cada producto asignado vive aparte (compras_cotizacion_item).
  // Si el producto tenía el precio de cabecera de antes, con o sin descuento (cotización de un solo precio), ahora lo sigue.
  // Los productos con precio propio (cotizaciones de varias líneas) no se mueven: su precio se corrige con «Editar adicionales / precio del producto».
  if (precioUnitarioClp != null && precioCabeceraPrevio != null) {
    const [[st]]: any = await pool.query(`SELECT descuento_sobre_total AS m FROM compras_cotizacion WHERE id = ?`, [cotizacionId]).catch(() => [[null]] as any);
    // Con descuento sobre el total (migration-195) el producto va a precio de LISTA y el % se aplica al recalcular.
    const nuevaBase = Number(st?.m) === 1 && datos.descuentoPct != null ? enClp(precioUnitarioBruto, tipoCambioUsado) : precioUnitarioClp;
    let movidos = 0;
    if (pctCambio || Math.abs(precioUnitarioClp - precioCabeceraPrevio) >= 0.5) {
      const [r]: any = await pool.query(`UPDATE compras_cotizacion_item SET precio_base = ? WHERE cotizacion_id = ? AND (ABS(precio_base - ?) < 1 OR ABS(precio_base - ?) < 1)`,
        [nuevaBase, cotizacionId, precioCabeceraPrevio, brutoPrevio ?? precioCabeceraPrevio]);
      movidos = Number(r?.affectedRows || 0);
    }
    if (pctCambio || movidos > 0) await recalcularPreciosDeCotizacion(cotizacionId);   // vuelve a sumar los adicionales y el descuento sobre el base nuevo
  }

  // Un precio o proveedor editado puede cambiar lo que ya se había aprobado a comprar — mismo
  // criterio que elegir un escenario distinto (§10.5): la aprobación vieja queda sobre un número
  // que ya no es real.
  await invalidarAprobacionesCompras(negocioId, 'Se editó una cotización que puede afectar el costo.');
  // Lo editado (precio, plazo, vigencia, descripción) cambia lo que hay que auditar: se re-audita.
  auditarCotizacionEnSegundoPlano(negocioId, cotizacionId, { id: actorId, nombre: actorNombre });
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_EDITADA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se editó la cotización de "${proveedorNombre}"${datos.precioUnitario ? ` — ${fmtMonto(datos.precioUnitario)}` : ''}.`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId },
  });
}

/** Aplica (o deja de aplicar) el descuento general que trae el documento: cabecera y productos, con las cifras del propio documento. */
export async function cambiarDescuentoDocumento(
  negocioId: number, cotizacionId: number, aplicar: boolean, actorId: number, actorNombre: string | null,
): Promise<void> {
  const [[c]]: any = await pool.query(
    `SELECT proveedor_nombre, descripcion_libre, moneda, tipo_cambio_usado, descuento_pct, descuento_sobre_total FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]);
  if (!c) throw new Error('Cotización no encontrada.');
  const d = descuentoDelDocumento(c.descripcion_libre);
  if (!d || !d.unitarios.length) throw new Error('El documento no muestra un descuento que se pueda comprobar: corrige el precio con «Editar datos».');
  const tc = c.moneda && c.moneda !== 'CLP' ? Number(c.tipo_cambio_usado) : 1;
  if (!(tc > 0)) throw new Error('La cotización no tiene tipo de cambio: ponlo primero.');
  const factorPrevio = Number(c.descuento_sobre_total) === 1 && c.descuento_pct != null ? 1 - Number(c.descuento_pct) / 100 : 1;
  const redondo = (n: number) => Math.round(n * 100) / 100;

  const [items]: any = await pool.query(`SELECT id, precio_unitario, precio_base FROM compras_cotizacion_item WHERE cotizacion_id = ?`, [cotizacionId]);
  const u = d.unitarios[0];
  const unitario = aplicar ? u.neto : u.lista;
  const total = aplicar ? d.neto : d.lista;
  await pool.query(
    `UPDATE compras_cotizacion SET descuento_pct = ?, descuento_sobre_total = ?, precio_unitario_bruto = ?, precio_unitario = ?, precio_total = ?,
        precio_unitario_clp = ?, precio_total_clp = ? WHERE id = ? AND negocio_id = ?`,
    [aplicar ? d.pct : null, aplicar ? 1 : 0, aplicar ? redondo(u.lista) : null, redondo(unitario), redondo(total),
      Math.round(unitario * tc), Math.round(total * tc), cotizacionId, negocioId]);
  // Cada producto cuyo precio se reconoce en el documento vuelve al precio de LISTA; el % (si se aplica) lo pone el recálculo.
  // Un precio propio que no es de ninguna línea (puesto a mano, set armado) no se toca.
  for (const it of items as any[]) {
    const base = Number(it.precio_base ?? it.precio_unitario ?? 0);
    const visto = base > 0 ? clasificarPrecio(d, base * factorPrevio / tc) ?? clasificarPrecio(d, base / tc) : null;
    if (visto) await pool.query(`UPDATE compras_cotizacion_item SET precio_base = ? WHERE id = ?`, [Math.round(visto.unitario.lista * tc), it.id]);
  }
  await recalcularPreciosDeCotizacion(cotizacionId);

  await invalidarAprobacionesCompras(negocioId, 'Cambió el descuento de una cotización.');
  auditarCotizacionEnSegundoPlano(negocioId, cotizacionId, { id: actorId, nombre: actorNombre });
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_EDITADA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `${aplicar ? 'Aplicó' : 'Quitó'} el descuento de ${fmtMonto(d.monto)} de la cotización de "${c.proveedor_nombre}".`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, aplicar },
  });
}

/** Los productos que esperaban con el aviso «En dólares: US$ X» toman su precio en pesos (o, sin tipo de cambio, quedan con el motivo). */
async function resolverProductosEnDolares(cotizacionId: number, tipoCambio: number | null, quien: string): Promise<number> {
  const [items] = await pool.query(`SELECT producto_id, detalle_desviacion FROM compras_cotizacion_item WHERE cotizacion_id = ? AND precio_unitario IS NULL`, [cotizacionId]) as any;
  let productos = 0;
  for (const it of items as any[]) {
    const usd = dolaresDelDetalle(it.detalle_desviacion);
    if (usd == null) continue;
    const precio = tipoCambio ? Math.round(usd * tipoCambio) : null;
    await pool.query(`UPDATE compras_cotizacion_item SET precio_unitario = ?, precio_base = ?, detalle_desviacion = ? WHERE cotizacion_id = ? AND producto_id = ?`,
      [precio, precio, tipoCambio ? `US$ ${usd.toLocaleString('es-CL', { maximumFractionDigits: 4 })} × $${tipoCambio.toLocaleString('es-CL')} por dólar.` : detalleEnDolares(usd, `${quien} decidió no pasarlo a pesos.`), cotizacionId, it.producto_id]);
    productos++;
  }
  return productos;
}

/** Una cotización entera en moneda extranjera recibe su PRIMER tipo de cambio: ahora tiene precios en pesos, así que se reparte el flete y se empareja. */
async function convertirPrimeraVez(negocioId: number, cotizacionId: number, tipoCambio: number, quien: string): Promise<number> {
  const [[c]]: any = await pool.query(`SELECT notas FROM compras_cotizacion WHERE id = ?`, [cotizacionId]);
  const flete = fleteEnDolares(c?.notas);
  await pool.query(`UPDATE compras_cotizacion SET notas = ?, flete_monto = COALESCE(?, flete_monto) WHERE id = ?`,
    [[...notasSinMarcasDeDolares(c?.notas), `Pasada a pesos a $${tipoCambio.toLocaleString('es-CL')} por dólar (confirmado por ${quien}).`].join(' · '), flete ? Math.round(flete * tipoCambio) : null, cotizacionId]);
  let productos = await resolverProductosEnDolares(cotizacionId, tipoCambio, quien);
  if (productos) {   // los productos los eligió una persona al registrarla: no se le encima la IA
    await recalcularPreciosDeCotizacion(cotizacionId);
    await cargarFleteAProductos(cotizacionId).catch(() => {});
  } else {
    productos = await homologarCotizacionIA(cotizacionId).then(r => r.items).catch(e => { console.error(`[compras-auditor] emparejar al pasar a pesos falló para cotización ${cotizacionId}:`, String(e).slice(0, 200)); return 0; });
  }
  programarPareoGlobal(negocioId);
  return productos;
}

/** Cambia a mano el tipo de cambio de UNA cotización en moneda extranjera y recalcula en pesos todo lo que salió de él:
 *  cabecera, flete, precio de cada producto, extras, líneas repartidas y sets. Todo o nada. */
export async function cambiarTipoCambio(
  negocioId: number, cotizacionId: number, valor: number, actorId: number, actorNombre: string | null,
): Promise<number> {
  const nuevo = Math.round(valor * 100) / 100;
  if (!Number.isFinite(nuevo) || nuevo <= 0) throw new Error('Escribe cuántos pesos vale 1 unidad de la moneda (con coma para los decimales).');
  const conn = await pool.getConnection();
  let proveedor = '', moneda = '', anterior: number | null = null;
  try {
    await conn.beginTransaction();
    const [[c]]: any = await conn.query(
      `SELECT proveedor_nombre, moneda, tipo_cambio_usado, flete_monto FROM compras_cotizacion WHERE id = ? AND negocio_id = ? FOR UPDATE`, [cotizacionId, negocioId]);
    if (!c) throw new Error('Cotización no encontrada.');
    if (!c.moneda || c.moneda === 'CLP') throw new Error('Esa cotización está en pesos: no usa tipo de cambio.');
    proveedor = c.proveedor_nombre; moneda = c.moneda;
    anterior = Number(c.tipo_cambio_usado) > 0 ? Number(c.tipo_cambio_usado) : null;
    // Freno al error de tipeo («950.5» se lee 9505): más del doble o menos de la mitad no es un tipo de cambio corregido.
    if (anterior && (nuevo > anterior * 2 || nuevo < anterior / 2)) throw new Error(`$${nuevo.toLocaleString('es-CL')} está muy lejos de $${anterior.toLocaleString('es-CL')}. Revísalo (los decimales van con coma).`);
    await conn.query(
      `UPDATE compras_cotizacion SET tipo_cambio_usado = ?, precio_unitario_clp = ROUND(precio_unitario * ?), precio_total_clp = ROUND(precio_total * ?),
          flete_monto = ${anterior ? 'ROUND(flete_monto * ? / ?)' : 'flete_monto'} WHERE id = ?`,
      [nuevo, nuevo, nuevo, ...(anterior ? [nuevo, anterior] : []), cotizacionId]);
    // Los precios por producto ya están en pesos: se llevan en la misma proporción.
    if (anterior) {
      const escalar = async (tabla: string, columnas: string[]) => {
        await conn.query(`UPDATE ${tabla} SET ${columnas.map(k => `${k} = ROUND(${k} * ? / ?, 2)`).join(', ')} WHERE cotizacion_id = ?`,
          [...columnas.flatMap(() => [nuevo, anterior]), cotizacionId]).catch((e: any) => { if (e?.code !== 'ER_NO_SUCH_TABLE') throw e; });
      };
      await escalar('compras_cotizacion_item', ['precio_unitario', 'precio_base']);
      await escalar('compras_cotizacion_adicional', ['precio_unitario']);
      await escalar('compras_cotizacion_vinculo', ['precio_unitario']);
      await escalar('compras_cotizacion_set', ['precio_set', 'precio_resultante']);
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally { conn.release(); }

  // Sin tipo de cambio anterior y en dólares: poner uno (a mano o al responder la pregunta) es decir «sí, pásala a pesos».
  const productos = !anterior && moneda === 'USD' ? await convertirPrimeraVez(negocioId, cotizacionId, nuevo, actorNombre || 'el equipo') : 0;
  await invalidarAprobacionesCompras(negocioId, 'Cambió el tipo de cambio de una cotización.');
  auditarCotizacionEnSegundoPlano(negocioId, cotizacionId, { id: actorId, nombre: actorNombre });
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_EDITADA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Cambió el tipo de cambio (${moneda}) de la cotización de "${proveedor}": ${anterior ? `$${anterior.toLocaleString('es-CL')}` : 'sin valor'} → $${nuevo.toLocaleString('es-CL')}.`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, anterior, nuevo, moneda },
  });
  return productos;
}

/** ¿La compra elegida usaba esta cotización? Una combinación lo dice en su `clave` («producto:cotización|…»); un escenario clásico solo guarda el
 *  proveedor por producto. Si el detalle no se puede leer, se asume que sí (más seguro: se pide elegir de nuevo). */
export function escenarioElegidoUsaCotizacion(detalleJson: unknown, cotizacionId: number, proveedor: string | null, productosCubiertos: number[]): boolean {
  let d: any;
  try { d = typeof detalleJson === 'string' ? JSON.parse(detalleJson) : detalleJson; } catch { return true; }
  if (!d || typeof d !== 'object') return true;
  if (typeof d.clave === 'string' && d.clave) {
    return d.clave.split('|').some((par: string) => Number(par.split(':')[1]) === cotizacionId);
  }
  if (Array.isArray(d.porProducto)) {
    return d.porProducto.some((x: any) => x?.proveedor != null && x.proveedor === proveedor && productosCubiertos.includes(Number(x.productoId)));
  }
  return true;
}

/** Borra una cotización y sus ítems asignados. Mismo criterio que editar (§10.5): si esta
 *  cotización ya estaba metida en un escenario aprobado, borrarla invalida esa aprobación — nadie
 *  debe quedar con una compra aprobada sobre una cotización que ya no existe. */
export async function eliminarCotizacion(negocioId: number, cotizacionId: number, actorId: number, actorNombre: string | null): Promise<{ deshacerId: number | null }> {
  const [rows] = await pool.query(`SELECT proveedor_nombre, origen, archivo_url, ficha_tecnica_url FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]) as any;
  const c = (rows as any[])[0];
  if (!c) throw new Error('Cotización no encontrada.');
  const [itemsRows] = await pool.query(`SELECT producto_id FROM compras_cotizacion_item WHERE cotizacion_id = ?`, [cotizacionId]) as any;
  const productosCubiertos = (itemsRows as any[]).map(r => Number(r.producto_id));
  const respaldo = await copiarCotizacionParaDeshacer(negocioId, cotizacionId);   // antes de borrar nada: «Deshacer» la vuelve a crear igual
  const escenariosDesmarcados: number[] = [];
  // Auditor de Compras: las líneas que se apoyaban en esta cotización se re-auditan sin ella.
  const filasAfectadas = await filasDeCotizacion(negocioId, cotizacionId).catch(() => [] as string[]);
  await pool.query(`DELETE FROM compras_cotizacion_item WHERE cotizacion_id = ?`, [cotizacionId]);
  await pool.query(`DELETE FROM compras_cotizacion_adicional WHERE cotizacion_id = ?`, [cotizacionId]).catch(() => {});
  await pool.query(`DELETE FROM compras_auditoria_cotizacion WHERE cotizacion_id = ? AND negocio_id = ?`, [cotizacionId, negocioId]);   // los informes de precio de esa cotización no quedan sueltos
  await pool.query(`DELETE FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]);
  for (const f of filasAfectadas) programarAuditoria(negocioId, f, { id: actorId, nombre: actorNombre });

  // Lo que la cotización dejó atrás: la compra elegida que la usaba, el estado COMPRADO de una compra directa y los archivos subidos.
  if (productosCubiertos.length > 0) {
    // Solo se desmarca la compra elegida si ESTA cotización participaba en ella (antes se desmarcaba siempre, aunque no tuviera relación).
    const [elegidos] = await pool.query(`SELECT id, detalle_json FROM compras_escenario WHERE negocio_id = ? AND elegido = 1`, [negocioId]).catch(() => [[]] as any) as any;
    for (const e of elegidos as any[]) {
      if (escenarioElegidoUsaCotizacion(e.detalle_json, cotizacionId, c.proveedor_nombre, productosCubiertos)) {
        await pool.query(`UPDATE compras_escenario SET elegido = 0 WHERE id = ?`, [e.id]).catch(() => {});
        escenariosDesmarcados.push(Number(e.id));
      }
    }
    if (c.origen === 'directa') {
      const marcas = productosCubiertos.map(() => '?').join(',');
      await pool.query(
        `UPDATE compras_producto p SET p.subestado = IF(EXISTS (SELECT 1 FROM compras_cotizacion_item ci WHERE ci.producto_id = p.id), 'COTIZANDO', 'PENDIENTE'), p.updated_at = ?
          WHERE p.negocio_id = ? AND p.subestado = 'COMPRADO' AND p.id IN (${marcas})
            AND NOT EXISTS (SELECT 1 FROM compras_cotizacion_item ci JOIN compras_cotizacion c2 ON c2.id = ci.cotizacion_id WHERE ci.producto_id = p.id AND c2.origen = 'directa')`,
        [ahoraChileSQL(), negocioId, ...productosCubiertos],
      ).catch(() => {});
    }
  }
  // El archivo subido (R2) ya NO se borra aquí: si se aprieta «Deshacer», la cotización vuelve con su documento. Queda, como mucho, un archivo sin usar.

  let deshacerId: number | null = null;
  if (respaldo) {
    try {
      const [ins] = await pool.query(
        `INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, 0, 'cotizacion_eliminada', 'compras', ?, ?)`,
        [negocioId, JSON.stringify({ ...respaldo, escenariosDesmarcados }), ahoraChileSQL()]) as any;
      deshacerId = Number(ins.insertId) || null;
    } catch (e) { console.warn('[compras] no se pudo guardar la copia para deshacer:', String(e).slice(0, 150)); }
  }

  await invalidarAprobacionesCompras(negocioId, 'Se eliminó una cotización que puede afectar el costo.');
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_ELIMINADA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se eliminó la cotización de "${c.proveedor_nombre}".`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId },
  });
  return { deshacerId };
}

const FECHAS_COTIZACION = ['created_at', 'homologada_at', 'tomada_at'] as const;
const LIMITE_COPIA = 60000;   // auditor_evento.detalle es TEXT (64 KB)

/** Copia completa de una cotización (fila, productos asignados y extras) para poder devolverla. Null si no se pudo leer. */
async function copiarCotizacionParaDeshacer(negocioId: number, cotizacionId: number) {
  try {
    const [[fila]]: any = await pool.query(
      `SELECT c.*, ${FECHAS_COTIZACION.map(f => `DATE_FORMAT(c.${f}, '%Y-%m-%d %H:%i:%s') AS ${f}`).join(', ')}, DATE_FORMAT(c.vigencia_at, '%Y-%m-%d') AS vigencia_at
         FROM compras_cotizacion c WHERE c.id = ? AND c.negocio_id = ?`, [cotizacionId, negocioId]);
    if (!fila) return null;
    const [items]: any = await pool.query(`SELECT * FROM compras_cotizacion_item WHERE cotizacion_id = ?`, [cotizacionId]);
    const [adicionales]: any = await pool.query(`SELECT *, DATE_FORMAT(creado_at, '%Y-%m-%d %H:%i:%s') AS creado_at FROM compras_cotizacion_adicional WHERE cotizacion_id = ?`, [cotizacionId]).catch(() => [[]] as any);
    let copia = { fila, items, adicionales, sinTexto: false };
    if (JSON.stringify(copia).length > LIMITE_COPIA) copia = { ...copia, fila: { ...fila, texto_documento: null }, sinTexto: true };   // el texto leído del documento es lo más grande: si no cabe, se re-lee
    return JSON.stringify(copia).length > LIMITE_COPIA ? null : copia;
  } catch { return null; }
}

const COLUMNA_SEGURA = /^[a-z][a-z0-9_]{0,60}$/;
async function insertarFila(tabla: string, fila: Record<string, unknown>): Promise<void> {
  const cols = Object.keys(fila).filter(k => COLUMNA_SEGURA.test(k));
  await pool.query(`INSERT INTO ${tabla} (${cols.map(c => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(k => fila[k] ?? null));
}

/** Deshace «Eliminar cotización»: la vuelve a crear con los mismos datos, productos asignados y extras. Una sola vez por borrado. */
export async function restaurarCotizacionEliminada(negocioId: number, deshacerId: number, actorId: number, actorNombre: string | null): Promise<{ proveedor: string }> {
  const [[ev]]: any = await pool.query(`SELECT detalle, resuelto FROM auditor_evento WHERE id = ? AND negocio_id = ? AND tipo = 'cotizacion_eliminada'`, [deshacerId, negocioId]);
  if (!ev) throw new Error('No encuentro la cotización eliminada (o es de otro negocio).');
  if (ev.resuelto) throw new Error('Esa cotización ya se restauró.');
  let copia: any;
  try { copia = JSON.parse(ev.detalle); } catch { throw new Error('La copia de esa cotización está dañada: súbela de nuevo.'); }
  const fila = copia?.fila;
  if (!fila?.id) throw new Error('La copia de esa cotización está incompleta: súbela de nuevo.');
  const [[existe]]: any = await pool.query(`SELECT id FROM compras_cotizacion WHERE id = ?`, [fila.id]);
  if (existe) throw new Error('Esa cotización ya existe.');

  await insertarFila('compras_cotizacion', fila);
  // Solo los productos que siguen existiendo en este negocio (puede haberse quitado alguno mientras tanto).
  const [prods]: any = await pool.query(`SELECT id FROM compras_producto WHERE negocio_id = ?`, [negocioId]);
  const vivos = new Set((prods as any[]).map(p => Number(p.id)));
  for (const it of copia.items ?? []) if (vivos.has(Number(it.producto_id))) await insertarFila('compras_cotizacion_item', { ...it, id: undefined });
  for (const a of copia.adicionales ?? []) if (vivos.has(Number(a.producto_id))) await insertarFila('compras_cotizacion_adicional', { ...a, id: undefined });
  // La compra elegida que se había desmarcado al borrar vuelve, si nadie eligió otra mientras tanto.
  const [hay]: any = await pool.query(`SELECT 1 FROM compras_escenario WHERE negocio_id = ? AND elegido = 1 LIMIT 1`, [negocioId]);
  if (!(hay as any[]).length && (copia.escenariosDesmarcados ?? []).length)
    await pool.query(`UPDATE compras_escenario SET elegido = 1 WHERE negocio_id = ? AND id IN (?)`, [negocioId, copia.escenariosDesmarcados]).catch(() => {});
  await pool.query(`UPDATE auditor_evento SET resuelto = 1, resuelto_at = ? WHERE id = ?`, [ahoraChileSQL(), deshacerId]);

  await invalidarAprobacionesCompras(negocioId, 'Se restauró una cotización que puede afectar el costo.');
  auditarCotizacionEnSegundoPlano(negocioId, Number(fila.id), { id: actorId, nombre: actorNombre });
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_RESTAURADA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se restauró la cotización de "${fila.proveedor_nombre}".`,
    metadata: { negocio_id: negocioId, cotizacion_id: Number(fila.id) },
  });
  return { proveedor: String(fila.proveedor_nombre ?? '') };
}

/** §8.5: "lo determina el sistema, consultando en OBUMA si existe factura o algún pago previo." */
export async function proveedorNuevoOAntiguo(rut: string): Promise<boolean> {
  const proveedor = await proveedorPorRut(rut).catch(() => null);
  if (!proveedor) return true; // ni siquiera existe en OBUMA → nuevo
  const [ocs, dtes] = await Promise.all([
    listarComprasOc({ proveedor: proveedor.proveedor_id, limit: 1 }).catch(() => ({ data: [] }) as any),
    listarComprasDte({ proveedor: proveedor.proveedor_id, limit: 1 } as any).catch(() => ({ data: [] }) as any),
  ]);
  const tieneHistorial = (ocs?.data?.length || 0) > 0 || (dtes?.data?.length || 0) > 0;
  return !tieneHistorial;
}

export interface CotizacionFila {
  id: number; proveedorId: number | null; proveedorNombre: string; proveedorRut: string | null; proveedorNuevo: boolean | null;
  origen: OrigenCotizacion; precioUnitario: number | null; precioTotal: number | null;
  precioUnitarioBruto: number | null; descuentoPct: number | null;
  /** true = piezas a precio de lista y el descuentoPct se aplica una vez al total de cada producto (migration-195). */
  descuentoSobreTotal?: boolean;
  moneda: string; tipoCambioUsado: number | null; precioUnitarioClp: number | null; precioTotalClp: number | null;
  /** Día y fuente del tipo de cambio usado. null = el valor no es el de ningún día guardado (puesto a mano). */
  tipoCambioFecha?: string | null; tipoCambioFuente?: string | null;
  plazoEntregaTexto: string | null; plazoEntregaDias: number | null; incluyeFlete: boolean | null; fleteMonto: number | null;
  /** Casilla del flete aparte (migration-232). null = cotización de antes: su flete va en el precio de los productos. */
  fleteElegido?: boolean | null;
  /** migration-141. null = cotización anterior a la separación «quién despacha» / «cuánto cuesta el flete». */
  despachoModalidad?: string | null; fleteCondicion?: string | null;
  /** Quién subió/registró la cotización y cuándo (compras_cotizacion.registrado_por_nombre / created_at). */
  registradoPorNombre?: string | null; registradoAt?: string | null; archivoNombre?: string | null;
  ficaTecnicaUrl: string | null; archivoUrl: string | null; homologadaAt: string | null; tomadaAt: string;
  // Pedido explícito del usuario (15-sep-2026: "le pongo dónde que se cotizó pero cuando edito no
  // aparece nada") — BUG REAL: esta consulta ni siquiera traía `descripcion_libre`, así que
  // `iniciarEdicion` en el frontend no tenía de dónde sacarlo y lo dejaba fijo en '' — se perdía
  // literalmente lo que la persona había escrito, cada vez que abría "Editar".
  descripcionLibre: string | null;
  /** Descuento general que trae el documento y si los precios guardados lo tienen aplicado. null = no trae (o no se puede probar). */
  descuentoDoc?: { monto: number; lista: number; neto: number; estado: EstadoDescuento } | null;
  /** YYYY-MM-DD. Antes no se traía: al editar una cotización la vigencia se perdía (el formulario la dejaba en blanco). */
  vigenciaAt: string | null;
  items: Array<{ productoId: number; precioUnitario: number | null; precioBase: number | null; adicionales: AdicionalFila[]; cumple: CumpleItem; detalleDesviacion: string | null;
    /** Líneas de la cotización repartidas en este producto, con cantidad y precio (migration-216); vacío = sin repartir. */
    vinculos?: Vinculo[];
    /** Respuesta vigente a «¿armar el set?» (migration-215). */
    set?: SetGuardado | null }>;
}

export async function listarCotizaciones(negocioId: number): Promise<CotizacionFila[]> {
  // 2 viajes a la base en vez de 4 en serie (la usan casi todas las pantallas de Compras, 22-oct-2026).
  const despachoP = pool.query(`SELECT id, despacho_modalidad, flete_condicion FROM compras_cotizacion WHERE negocio_id = ?`, [negocioId]).catch(() => [[]] as any);
  // migration-195: descuento global aplicado sobre el total de cada producto (sin la migración: ninguna cotización lo usa).
  const sobreTotalP = pool.query(`SELECT id FROM compras_cotizacion WHERE negocio_id = ? AND descuento_sobre_total = 1`, [negocioId]).catch(() => [[]] as any);
  const elegidoP = pool.query(`SELECT id, flete_elegido FROM compras_cotizacion WHERE negocio_id = ? AND flete_elegido IS NOT NULL`, [negocioId]).catch(() => [[]] as any);
  const [rows] = await pool.query(
    `SELECT id, proveedor_id, proveedor_nombre, proveedor_rut, proveedor_nuevo, origen, descripcion_libre, precio_unitario, precio_total,
            precio_unitario_bruto, descuento_pct,
            moneda, tipo_cambio_usado, precio_unitario_clp, precio_total_clp,
            plazo_entrega_texto, plazo_entrega_dias, incluye_flete, flete_monto, ficha_tecnica_url, archivo_url,
            DATE_FORMAT(vigencia_at, '%Y-%m-%d') AS vigencia_at,
            DATE_FORMAT(homologada_at, '%Y-%m-%d %H:%i:%s') AS homologada_at,
            DATE_FORMAT(tomada_at, '%Y-%m-%d %H:%i:%s') AS tomada_at,
            registrado_por_nombre, archivo_nombre, notas, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS registrado_at,
            (SELECT CONCAT(DATE_FORMAT(t.fecha, '%Y-%m-%d'), '|', t.fuente) FROM compras_tipo_cambio t
              WHERE t.moneda = compras_cotizacion.moneda AND t.valor = compras_cotizacion.tipo_cambio_usado
              ORDER BY ABS(DATEDIFF(t.fecha, compras_cotizacion.created_at)) LIMIT 1) AS tc_origen
       FROM compras_cotizacion WHERE negocio_id = ? ORDER BY created_at DESC`,
    [negocioId],
  ) as any;
  const cotizaciones = rows as any[];
  if (cotizaciones.length === 0) return [];
  const ids = cotizaciones.map(c => c.id);
  const [[itemRows], adicionales, [despRows], [sobreRows], sets, vinculos, [elegidoRows]] = await Promise.all([
    pool.query(
      `SELECT cotizacion_id, producto_id, precio_unitario, precio_base, cumple, detalle_desviacion
         FROM compras_cotizacion_item WHERE cotizacion_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    ) as any,
    adicionalesDeCotizaciones(ids),
    despachoP as any,
    sobreTotalP as any,
    setsDeCotizaciones(ids),
    vinculosDeCotizaciones(ids),
    elegidoP as any,
  ]);
  const fleteElegidoDe = new Map<number, boolean>((elegidoRows as any[]).map(r => [r.id, !!Number(r.flete_elegido)]));
  const itemsPorCotiz = new Map<number, any[]>();
  for (const it of itemRows as any[]) {
    const arr = itemsPorCotiz.get(it.cotizacion_id) || []; arr.push(it); itemsPorCotiz.set(it.cotizacion_id, arr);
  }
  const sobreTotalIds = new Set<number>((sobreRows as any[]).map(r => r.id));
  const despachoDe = new Map<number, { m: string | null; c: string | null }>((despRows as any[]).map(r => [r.id, { m: r.despacho_modalidad ?? null, c: r.flete_condicion ?? null }]));
  /** Precios guardados (netos, moneda del documento) de los productos; sin productos asignados, el de la cabecera. */
  const descuentoDe = (c: any) => {
    const d = descuentoDelDocumento(c.descripcion_libre);
    if (!d) return null;
    const tc = c.moneda && c.moneda !== 'CLP' && Number(c.tipo_cambio_usado) > 0 ? Number(c.tipo_cambio_usado) : 1;
    const factor = sobreTotalIds.has(c.id) && c.descuento_pct != null ? 1 - Number(c.descuento_pct) / 100 : 1;
    const deProductos = (itemsPorCotiz.get(c.id) || []).map(it => Number(it.precio_base ?? it.precio_unitario ?? 0) * factor / tc).filter(p => p > 0);
    return { monto: d.monto, lista: d.lista, neto: d.neto, estado: estadoDelDescuento(d, deProductos.length ? deProductos : [Number(c.precio_unitario ?? 0)]) };
  };
  return cotizaciones.map(c => ({
    descuentoDoc: descuentoDe(c),
    descuentoSobreTotal: sobreTotalIds.has(c.id),
    despachoModalidad: despachoDe.get(c.id)?.m ?? null, fleteCondicion: despachoDe.get(c.id)?.c ?? null,
    registradoPorNombre: c.registrado_por_nombre ?? null, registradoAt: c.registrado_at ?? null, archivoNombre: c.archivo_nombre ?? null, notas: c.notas ?? null,
    id: c.id, proveedorId: c.proveedor_id, proveedorNombre: c.proveedor_nombre, proveedorRut: c.proveedor_rut,
    proveedorNuevo: c.proveedor_nuevo == null ? null : !!c.proveedor_nuevo, origen: c.origen,
    descripcionLibre: c.descripcion_libre, vigenciaAt: c.vigencia_at ?? null,
    precioUnitario: c.precio_unitario == null ? null : Number(c.precio_unitario),
    precioTotal: c.precio_total == null ? null : Number(c.precio_total),
    precioUnitarioBruto: c.precio_unitario_bruto == null ? null : Number(c.precio_unitario_bruto),
    descuentoPct: c.descuento_pct == null ? null : Number(c.descuento_pct),
    moneda: c.moneda || 'CLP', tipoCambioUsado: c.tipo_cambio_usado == null ? null : Number(c.tipo_cambio_usado),
    tipoCambioFecha: c.tc_origen?.split('|')[0] ?? null, tipoCambioFuente: c.tc_origen?.split('|')[1] ?? null,
    precioUnitarioClp: c.precio_unitario_clp == null ? null : Number(c.precio_unitario_clp),
    precioTotalClp: c.precio_total_clp == null ? null : Number(c.precio_total_clp),
    plazoEntregaTexto: c.plazo_entrega_texto, plazoEntregaDias: c.plazo_entrega_dias,
    incluyeFlete: c.incluye_flete == null ? null : !!c.incluye_flete,
    fleteMonto: c.flete_monto == null ? null : Number(c.flete_monto), fleteElegido: fleteElegidoDe.get(c.id) ?? null,
    ficaTecnicaUrl: c.ficha_tecnica_url, archivoUrl: c.archivo_url,
    homologadaAt: c.homologada_at, tomadaAt: c.tomada_at,
    items: (itemsPorCotiz.get(c.id) || []).map(it => ({
      productoId: it.producto_id, precioUnitario: it.precio_unitario == null ? null : Number(it.precio_unitario),
      // precioBase = el producto solo; precioUnitario = producto + adicionales (lo que se compara y se compra).
      precioBase: it.precio_base == null ? (it.precio_unitario == null ? null : Number(it.precio_unitario)) : Number(it.precio_base),
      adicionales: adicionales.get(`${c.id}:${it.producto_id}`) || [],
      vinculos: vinculosVigentes(vinculos.get(`${c.id}:${it.producto_id}`), it.precio_base == null ? null : Number(it.precio_base)),
      cumple: it.cumple, detalleDesviacion: it.detalle_desviacion,
      set: setVigente(sets.get(`${c.id}:${it.producto_id}`), it.precio_base != null ? Number(it.precio_base) : it.precio_unitario != null ? Number(it.precio_unitario) : null),
    })),
  }));
}

export interface AsignacionItemManual {
  productoId: number; precioUnitario: number | null; cumple: CumpleItem; detalleDesviacion?: string | null;
  /** El proveedor no cobra este producto aparte: va dentro del precio de otro (el carro dentro del horno). Queda con base $0 explícita. */
  incluido?: boolean;
}

/** Asignación MANUAL de una cotización a uno o varios productos (§8.7: "una cotización puede cubrir
 *  varios productos"). Complementa a `homologarCotizacionIA` — existe porque depender solo de que la
 *  IA adivine desde el texto libre deja al comprador sin forma de corregirla o de saltársela cuando
 *  ya sabe con certeza a qué productos corresponde una cotización (caso típico: el proveedor cotizó
 *  por WhatsApp precio por precio, sin ambigüedad ninguna — no hace falta gastar IA en eso).
 *  Reemplaza TODA la asignación anterior de esta cotización (manual o de IA) por la que se manda acá,
 *  para que la pantalla sea "esto es lo que cubre hoy", no un historial acumulado de intentos. */
export async function asignarItemsCotizacion(
  negocioId: number, cotizacionId: number, items: AsignacionItemManual[], actorId?: number, actorNombre?: string | null,
): Promise<void> {
  const [cotizRows] = await pool.query(`SELECT id, precio_unitario_clp, precio_unitario_bruto, descuento_sobre_total FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]).catch(() => pool.query(`SELECT id, precio_unitario_clp FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId])) as any;
  const cotiz = (cotizRows as any[])[0];
  if (!cotiz) throw new Error('Cotización no encontrada para este negocio.');
  if (items.some(i => i.precioUnitario != null)) {   // el formulario propone el precio del documento: en dólares, quedaría US$ 100 como $100
    const [[d]]: any = await pool.query(`SELECT moneda, tipo_cambio_usado FROM compras_cotizacion WHERE id = ?`, [cotizacionId]);
    if (dolaresPorConfirmar({ moneda: d?.moneda, tipoCambioUsado: d?.tipo_cambio_usado })) throw new Error('Esta cotización está en dólares. Primero responde si se pasa a pesos.');
  }

  const productos = await listarProductosCompra(negocioId);
  const idsValidos = new Set(productos.map(p => p.id));
  const limpios = items.filter(it => idsValidos.has(it.productoId));
  if (limpios.length === 0) throw new Error('Ningún producto válido en la asignación.');

  await pool.query(`DELETE FROM compras_cotizacion_item WHERE cotizacion_id = ?`, [cotizacionId]);
  // Mismo blindaje contra NaN que registrarCotizacion — nunca debe llegar un NaN a la consulta.
  // BUG REAL (15-sep-2026): si el comprador asigna el producto pero deja "Precio unitario" en
  // blanco (asumiendo, con razón, que el precio de LA cotización completa ya es el de ese
  // producto), esto guardaba NULL y el producto salía "sin cotización" del cuadro comparativo y
  // los escenarios — mismo fix que en registrarCotizacion (itemsManual): sin precio propio, cae al
  // precio_unitario_clp ya calculado de la cotización.
  // El precio que llega es el del PRODUCTO solo (precio_base); los adicionales ya cargados se vuelven a sumar abajo.
  const filas = limpios.map(it => {
    // «Va incluido en otro producto»: base $0 EXPLÍCITA (no se le copia el precio de la cotización, que es el del otro producto).
    const precio = it.incluido ? 0
      : it.precioUnitario != null && Number.isFinite(it.precioUnitario) ? it.precioUnitario
      // Con descuento sobre el total (migration-195) el precio del producto va a PRECIO DE LISTA: recalcularPreciosDeCotizacion aplica el %.
      : (Number(cotiz.descuento_sobre_total) === 1 && cotiz.precio_unitario_bruto != null ? Number(cotiz.precio_unitario_bruto)
        : cotiz.precio_unitario_clp != null ? Number(cotiz.precio_unitario_clp) : null);
    return [cotizacionId, it.productoId, precio, precio, it.cumple, it.incluido ? 'Va incluido en el precio de otro producto.' : (it.detalleDesviacion || null)];
  });
  const ph = filas.map(() => '(?,?,?,?,?,?)').join(',');
  await pool.query(
    `INSERT INTO compras_cotizacion_item (cotizacion_id, producto_id, precio_unitario, precio_base, cumple, detalle_desviacion) VALUES ${ph}`,
    filas.flat(),
  );
  // Un producto que ya no está en la asignación pierde sus adicionales; los demás recuperan los suyos.
  await pool.query(`DELETE FROM compras_cotizacion_adicional WHERE cotizacion_id = ? AND producto_id NOT IN (${limpios.map(() => '?').join(',')})`, [cotizacionId, ...limpios.map(i => i.productoId)]).catch(() => {});
  await recalcularPreciosDeCotizacion(cotizacionId);
  await cargarFleteAProductos(cotizacionId).catch(() => {});   // el despacho de la cotización va a sus productos
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_ITEMS_ASIGNADOS', licitacionCodigo: await licitacionDeNegocio(negocioId),
    actorId, actorNombre,
    mensaje: `Se asignó manualmente una cotización a ${limpios.length} producto(s).`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, productos: limpios.map(i => i.productoId) },
  });
  // Auditor real (21-sep-2026): el `cumple` que se eligió a mano queda solo como punto de partida —
  // apenas se asigna, el auditor compara la cotización contra lo exigido y fija el veredicto con su
  // evidencia (una decisión manual distinta exige motivo, ver registrarOverrideAuditoria).
  auditarCotizacionEnSegundoPlano(negocioId, cotizacionId, actorId ? { id: actorId, nombre: actorNombre ?? null } : undefined);
  await marcarCotizandoSiHayCotizacion(negocioId);
}

export const SYS_HOMOLOGACION = `Eres el Auditor de Compras de una empresa que revende productos adjudicados en licitaciones públicas chilenas.

Te doy la descripción libre de UNA cotización de un proveedor (puede mencionar uno o varios productos) y una lista de los PRODUCTOS GANADOS, cada uno con un CÓDIGO (P1, P2, P3…) que la empresa necesita comprar para cumplir la licitación.

Tu trabajo, para cada producto de la lista que la cotización efectivamente cubra:
1. Decide si es el MISMO producto por SIGNIFICADO, no por nombre exacto — los proveedores no nombran los productos igual que la licitación (spec §8.6).
2. Clasifica el cumplimiento técnico con esta regla de NO EXCLUSIÓN (spec §8.8.1): nunca excluyas por incumplimiento, salvo que sea un producto totalmente distinto. Usa:
   - "CUMPLE": cumple todo lo exigido.
   - "MEJORA": es igual o superior a lo exigido, a un costo notoriamente menor u otra ventaja clara (posible Oportunidad de Mejora).
   - "INFERIOR_NEGOCIABLE": le falta algo respecto a lo exigido, pero es una diferencia menor/negociable (ej. una medida ligeramente distinta).
   - "INFERIOR_INSALVABLE": le falta una característica crítica que no se puede negociar.
   - "NO_ES_EL_PRODUCTO": único caso de exclusión real — es un producto totalmente distinto al pedido.
3. Si detectas una desviación, descríbela en 1 frase concreta (ej. "mesa de 39cm vs 40cm exigidos").
4. Antes de dar un producto por cubierto, compara TALLA, MEDIDAS, MODELO y TIPO (ej. chasis plegable vs rígido) del producto de la lista contra la línea del documento. Si difieren, NO es "CUMPLE": usa "INFERIOR_NEGOCIABLE" o "INFERIOR_INSALVABLE" y dilo en "detalle" (ej. "talla 42 pedida, cotizan talla 43"). Una misma línea puede cubrir varias tallas ("3 un 43 cm y 1 un 45 cm"): asigna cada talla pedida a esa línea solo si la talla aparece en ella.
   MEDIDAS Y MODELOS: diámetro/medida (63 mm ≠ 75 mm, 1/2" ≠ 3"), potencia (kW, HP, kVA), tensión (220 V ≠ 380 V), capacidad y número de modelo (HST 300 ≠ PL160; 180 ≠ 160) son parte de la identidad del producto. Si la línea del documento trae OTRA medida que la del producto, ese producto NO queda cubierto por esa línea: no le asignes el precio de una línea de otra medida solo porque el resto del nombre se parece; si no hay línea de su medida, no lo incluyas. Un equivalente de otra marca con la MISMA medida y función sí puede cubrirlo (INFERIOR_NEGOCIABLE o MEJORA, con el detalle).

Si la cotización no menciona un producto de la lista, simplemente NO lo incluyas en la respuesta — no inventes cobertura.
Los códigos P1, P2… son SOLO de la lista de productos ganados: NO los confundas con los números de línea ("Item 1, 2, 3…") que trae el documento, que son otra cosa. Los componentes y accesorios del documento NO reciben código: van dentro de "adicionales".

ANTES de tratar una línea como componente, revisa si ES, por significado, uno de los productos de la lista (ej.: "Micrófono inalámbrico doble" es el producto "SET MICRÓFONO" de la lista; "Sistema de sonido" con parlantes y mezclador es el "SET AMPLIFICACIÓN"). Si lo es, es un PRODUCTO: devuélvelo en "items" con su código y su propio precio, y NO lo pongas en "adicionales", aunque la descripción de OTRO producto también mencione ese elemento ("sistema inalámbrico de micrófono incluido"). Cada línea con precio del documento debe quedar en uno de estos tres lugares: producto de la lista, adicional de un producto, o ignorada por ser servicio/total; nunca perdida.

ACCESORIOS Y COMPONENTES — una cotización real trae líneas que NO son un producto de la lista sino un componente o accesorio de uno (ej.: el "Quemador a gas" de un horno, las "Bandejas" de un carro). Si esa línea tiene precio, NO la conviertas en producto: agrégala en "adicionales" del producto al que pertenece, con "cantidadLinea" (la cantidad de ESA línea) y "precioUnitario" (por unidad, tal como aparece). El "precioUnitarioAsignado" del producto principal es el del producto SOLO, sin esos componentes. Los SERVICIOS con precio propio (instalación, armado, montaje, puesta en marcha, capacitación) también son adicionales: agrégalos al producto al que se refieren (si el documento no dice a cuál, al producto principal de la cotización), con su cantidad y precio de línea. IGNORA el flete/despacho/envío (se lee aparte) y los totales/"RESUMEN GLOBAL" que repiten líneas ya vistas: no son adicionales ni productos. EXCEPCIÓN: si la lista de PRODUCTOS GANADOS trae un producto de flete, transporte, traslado o despacho, la línea de flete del documento ES ese producto: devuélvela en "items" con su código y su precio.
Si una línea dice "N unidades ... $X" sin precio unitario ni "c/u" (ej. "18 bandejas aluminio ... $152.000"), $X es el precio del CONJUNTO: cantidadLinea 1 y precioUnitario X, y pon "(18 bandejas)" en el concepto.
Si el documento dice que un producto de la lista VA INCLUIDO en el precio de otro (ej. "Horno ... Incluye 1 carro 18x60x40"), devuelve ese producto en "items" con "incluidoEn": <número del producto que lo contiene>, sin precioUnitarioAsignado, y agrega "citaIncluido": el texto LITERAL del documento que lo dice (ej. "Incluye 1 carro 18x60x40"); sin esa cita literal no uses "incluidoEn". Sus componentes aparte (las bandejas) van en sus "adicionales".
Si la descripción del producto EXIGE un componente ("con quemador", "con 18 bandejas") y el documento dice expresamente que NO lo incluye, que es opcional o que se vende aparte SIN dar precio, anótalo en "faltantes" ({"producto":"<código P1, P2…>","concepto":"<qué falta>","cita":"<texto LITERAL del documento, copiado tal cual, que dice que no se incluye / es opcional / se cotiza aparte / a consultar>"}). Sin esa cita literal NO lo anotes: si el documento simplemente no habla del componente, NO es un faltante. Tampoco si el componente ya va incluido o ya viene con precio en "adicionales".
"precioUnitarioAsignado" es el precio de ESA línea tal como aparece en la tabla (precio unitario de la línea): NO uses el subtotal, el neto final, el total, ni nada que ya incluya flete, descuento o IVA agregados al pie del documento.
KIT / SET ARMADO CON PIEZAS (ej. "Set Instrumental de Podología" y el documento trae alicates, pinzas, tijeras, cajas… con precio cada una): el producto NO tiene línea propia; TODAS las piezas van en "adicionales" del producto, cada una con su "cantidadLinea" tal como está impresa (sea la de UN set o la del lote completo), y "precioUnitarioAsignado" del producto va en 0 (el precio del kit es la suma de sus piezas). NO uses el precio de la primera pieza como precio del producto.

UNIDAD DE MEDIDA (columna UMED / "UN" / "MT" / "KG" / "ROLL"…): el precio de la línea es POR ESA UNIDAD. Si la línea se cobra por METRO, KILO, LITRO o M2 ("140 MT. × $2.000" = $2.000 el metro) pero el producto de la lista se compra por ROLLO, CAJA, SACO, BOLSA o PLANCHA de N metros/kilos ("Rollo … 68mts", "caja de 25 kilos"), el precio de UNA unidad del producto es el precio de la línea × N. NO pongas el precio por metro como si fuera el del rollo. En ese caso agrega al item "conversionUnidad": {"unidadLinea":"MT","precioLinea":<precio de la línea tal como está impreso>,"cantidadPorUnidad":<N, que debe estar escrito en la descripción del producto de la lista>} y deja "precioUnitarioAsignado" en null (el sistema multiplica). Si el producto ya se pide por esa misma medida ("bolsa kilo" y la línea va por KG) NO hay conversión. La línea que ya usaste para el precio del producto NO va además en "adicionales". Si el producto no dice cuántos metros/kilos trae, NO inventes N: no pongas conversionUnidad.

Responde SOLO JSON, sin markdown:
{"items":[{"producto":"<código de la lista: P1, P2…>","cumple":"CUMPLE"|"MEJORA"|"INFERIOR_NEGOCIABLE"|"INFERIOR_INSALVABLE"|"NO_ES_EL_PRODUCTO","detalle":"<frase o null>","precioUnitarioAsignado":<número o null, si la cotización trae precio por ese producto en particular>,"conversionUnidad":{"unidadLinea":"<MT|KG|LT|M2>","precioLinea":<número>,"cantidadPorUnidad":<número N>}|null,"incluidoEn":"<código del producto que lo contiene o null>","citaIncluido":"<texto literal o null>","adicionales":[{"concepto":"<texto>","cantidadLinea":<número>,"precioUnitario":<número>}]}],"faltantes":[{"producto":"<código>","concepto":"<texto>","cita":"<texto literal>"}],"puntosCriticos":"<1-3 frases: qué es negociable y qué es insalvable en esta cotización, en general>"}`;

/** Homologa UNA cotización contra los productos ganados del negocio (§8.6-§8.8), vía IA. Escribe
 *  compras_cotizacion_item y acumula el resumen en compras_veredicto por producto. No excluye
 *  proveedores — solo clasifica (§8.8.1). */
function precioEnDocumento(v: unknown, texto: string): boolean {
  if (v == null || v === '' || typeof v === 'boolean') return true;       // sin precio propio: no hay nada que validar
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return true;
  if (!texto.trim()) return true;                                          // sin texto no hay con qué comparar
  return numeroApareceEnTexto(n, texto) || numeroApareceEnTexto(n * 1.19, texto) || numeroApareceEnTexto(n / 1.19, texto);
}

/** Las notas sin los avisos de la lectura anterior (al releer se ponen los nuevos). */
const notasSinLectura = (notas: unknown): string[] => String(notas || '').split(' · ').filter(t => t && !t.startsWith('Lectura: '));

/** Datos de cabecera de una cotización que quedó sin leer y ahora sí se leyó: mismas reglas que `registrarCotizacion` (neto, descuento, dólares por confirmar). */
async function completarCotizacionReleida(cotizacionId: number, cotiz: any, x: DatosExtraidosCotizacion): Promise<void> {
  const moneda = (cotiz.moneda || 'CLP') === 'CLP' ? monedaDelDocumento(x.moneda) : cotiz.moneda;
  // Pesos: factor 1. Dólares: se pregunta antes de pasarlos (null). Euros: tipo de cambio del día; sin él queda sin convertir, nunca como pesos.
  const tc = moneda === 'EUR' ? await obtenerTipoCambio(moneda) : null;
  const factor = moneda === 'CLP' ? 1 : tc?.valor ?? null;
  const enPesos = (n: number | null) => n == null || factor == null ? null : factor === 1 ? n : Math.round(n * factor);
  const conIva = !!x.ivaIncluido && moneda === 'CLP';
  const pct = cotiz.descuento_pct != null ? Number(cotiz.descuento_pct) : x.descuentoPct != null && x.descuentoPct > 0 && x.descuentoPct < 100 ? x.descuentoPct : null;
  const neto = (n: number | null) => { const v = precioONull(n); return v != null && conIva ? netoDesdeBruto(v) : v; };
  const bruto = neto(x.precioUnitario), total = neto(x.precioTotal);
  const unitario = bruto != null && pct != null ? conDescuento(bruto, pct, 'unitario') : bruto;
  const totalFinal = total != null && pct != null ? conDescuento(total, pct, 'total') : total;
  const sinNombre = String(cotiz.proveedor_nombre || '').startsWith('(por completar)') && !!x.proveedorNombre;
  const rut = sinNombre && !(await esRutPropio(x.proveedorRut)) ? x.proveedorRut : null;
  const notas = [
    ...notasSinLectura(cotiz.notas).filter(t => !(sinNombre && t.startsWith('No se pudo leer el proveedor'))),
    x.avisosLectura.length ? `Lectura: ${x.avisosLectura.join(' ')}` : '',
    conIva ? `El documento informa precios con IVA incluido; ${MARCA_IVA_NETO}.` : '',
    !x.ivaIncluido && moneda === 'CLP' && ivaIncluidoDelTexto(x.textoCompleto || '') == null ? `${AVISO_IVA_SIN_CONFIRMAR} el documento no dice si sus precios son netos o con IVA; se tomaron como NETOS.` : '',
    moneda === 'USD' && x.fleteMonto && cotiz.flete_monto == null ? notaFleteEnDolares(x.fleteMonto) : '',
  ].filter(Boolean).join(' · ') || null;
  await pool.query(
    `UPDATE compras_cotizacion SET proveedor_nombre = ?, proveedor_rut = COALESCE(?, proveedor_rut), precio_unitario = ?, precio_total = ?, precio_unitario_bruto = ?, descuento_pct = ?, moneda = ?,
       tipo_cambio_usado = COALESCE(tipo_cambio_usado, ?), precio_unitario_clp = ?, precio_total_clp = ?, flete_monto = COALESCE(flete_monto, ?), incluye_flete = COALESCE(incluye_flete, ?),
       plazo_entrega_texto = COALESCE(plazo_entrega_texto, ?), plazo_entrega_dias = COALESCE(plazo_entrega_dias, ?), vigencia_at = COALESCE(vigencia_at, ?), notas = ? WHERE id = ?`,
    [sinNombre ? x.proveedorNombre!.slice(0, 300) : cotiz.proveedor_nombre, rut || null, unitario, totalFinal, pct != null ? bruto : null, pct, moneda,
      tc?.valor ?? null, enPesos(unitario), enPesos(totalFinal), enPesos(x.fleteMonto), x.incluyeFlete != null && x.fleteMonto == null ? (x.incluyeFlete ? 1 : 0) : null,
      x.plazoEntregaTexto?.slice(0, 200) ?? null, parsearDiasDeTexto(x.plazoEntregaTexto), x.vigenciaAt ?? null, notas, cotizacionId]);
  await separarFlete(cotizacionId);   // recién leída por primera vez: el flete va aparte
  Object.assign(cotiz, { proveedor_nombre: sinNombre ? x.proveedorNombre : cotiz.proveedor_nombre, precio_unitario: unitario, precio_total: totalFinal, precio_unitario_bruto: pct != null ? bruto : null,
    descuento_pct: pct, moneda, tipo_cambio_usado: cotiz.tipo_cambio_usado ?? tc?.valor ?? null, precio_unitario_clp: enPesos(unitario), flete_monto: cotiz.flete_monto ?? enPesos(x.fleteMonto), notas });
}

export async function homologarCotizacionIA(cotizacionId: number, opts: { releerSinTabla?: boolean } = {}): Promise<{ items: number; sinLeer?: string | null }> {
  const [rows] = await pool.query(
    `SELECT negocio_id, proveedor_nombre, descripcion_libre, archivo_url, precio_unitario, precio_total, moneda, tipo_cambio_usado, precio_unitario_clp, precio_unitario_bruto, descuento_pct, notas, flete_monto
       FROM compras_cotizacion WHERE id = ? LIMIT 1`,
    [cotizacionId],
  ) as any;
  const cotiz = (rows as any[])[0];
  if (!cotiz) throw new Error('Cotización no encontrada.');
  if (dolaresPorConfirmar({ moneda: cotiz.moneda, tipoCambioUsado: cotiz.tipo_cambio_usado })) throw new Error('Esta cotización está en dólares. Primero responde si se pasa a pesos.');

  // 16-nov (INSTRU #324): una cotización leída ANTES del arreglo de tablas en imagen solo guardó el membrete (sin un solo precio) y
  // «Volver a leer» no podía hacer nada porque relee ese texto guardado. Si el texto no trae precios y hay archivo, se lee el
  // archivo de nuevo (con OCR de la imagen) y se guarda el texto completo antes de homologar.
  let sinLeer: string | null = null;   // el documento sigue sin poder leerse (o a medias): la pantalla lo dice
  const incompleta = String(cotiz.notas || '').includes(AVISO_LECTURA_INCOMPLETA);
  if (cotiz.archivo_url && (opts.releerSinTabla || /\.(pdf|jpe?g|png|webp)(?:\?|$)/i.test(String(cotiz.archivo_url)))) {
    const { textoPdfSinPrecios, extraerDatosCotizacionDeDocumento } = await import('@/app/lib/compras-cotizacion-ocr');
    if (textoPdfSinPrecios(String(cotiz.descripcion_libre || '')) || (opts.releerSinTabla && (incompleta || !lineasDesdeTabla(String(cotiz.descripcion_libre || '')).length))) {
      try {
        const resp = await fetchConTimeout(String(cotiz.archivo_url));
        if (!resp.ok) sinLeer = 'no se pudo abrir el archivo guardado. Vuelve a intentarlo en un momento.';
        else {
          const url = String(cotiz.archivo_url);
          const mime = /\.pdf(?:\?|$)/i.test(url) ? 'application/pdf' : /\.png(?:\?|$)/i.test(url) ? 'image/png' : /\.webp(?:\?|$)/i.test(url) ? 'image/webp' : /\.jpe?g(?:\?|$)/i.test(url) ? 'image/jpeg' : 'application/octet-stream';
          const extraido = await extraerDatosCotizacionDeDocumento(url, Buffer.from(await resp.arrayBuffer()), mime);
          sinLeer = motivoSinLeer(extraido, null);
          if (extraido?.textoCompleto && !textoPdfSinPrecios(extraido.textoCompleto)) {
            await pool.query(`UPDATE compras_cotizacion SET descripcion_libre = ? WHERE id = ?`, [extraido.textoCompleto, cotizacionId]);
            cotiz.descripcion_libre = extraido.textoCompleto;
            // Nunca se había leído (sin precio): además del texto se completa lo que la primera lectura no sacó. Lo escrito por una persona no se toca.
            if (cotiz.precio_unitario == null && cotiz.precio_total == null) await completarCotizacionReleida(cotizacionId, cotiz, extraido);
            else if (incompleta) {
              cotiz.notas = [...notasSinLectura(cotiz.notas), extraido.avisosLectura.length ? `Lectura: ${extraido.avisosLectura.join(' ')}` : ''].filter(Boolean).join(' · ') || null;
              await pool.query(`UPDATE compras_cotizacion SET notas = ? WHERE id = ?`, [cotiz.notas, cotizacionId]);
            }
          }
        }
      } catch (e) {
        sinLeer = motivoSinLeer(null, e instanceof ErrorLectura ? e.message : null);
        console.warn('[compras-auditor] no se pudo releer el archivo de la cotización', cotizacionId, String(e).slice(0, 150));
      }
    }
  }

  // Recién leída y resultó estar en dólares: se guarda, pero no se reparte hasta que respondan (misma regla que al subirla).
  if (dolaresPorConfirmar({ moneda: cotiz.moneda, tipoCambioUsado: cotiz.tipo_cambio_usado })) return { items: 0, sinLeer };

  const productos = (await listarProductosCompra(cotiz.negocio_id)).filter(p => !esSubestadoFuera(p.subestado));
  if (productos.length === 0) return { items: 0, sinLeer };

  const dscto = cotiz.descuento_pct != null ? Number(cotiz.descuento_pct) : null;
  // DESCUENTO SOBRE EL TOTAL (migration-195, 16-nov-2026): con descuento global, la base y las piezas se guardan a PRECIO DE LISTA y el %
  // se aplica una vez al total de cada producto (recalcularPrecioItem), como la cotización y la factura. Una cotización antigua que ya tiene
  // piezas cargadas a mano (precios ya descontados) se queda como estaba, para no descontar dos veces.
  const sobreTotal = dscto != null && dscto > 0 && dscto < 100 && await (async () => {
    const [m] = await pool.query(`SELECT descuento_sobre_total AS m FROM compras_cotizacion WHERE id = ?`, [cotizacionId]).catch(() => [null] as any) as any;
    if (!m) return false;                                                  // sin la migración: modo antiguo
    if (Number((m as any[])[0]?.m) === 1) return true;
    const [[h]] = await pool.query(`SELECT COUNT(*) n FROM compras_cotizacion_adicional WHERE cotizacion_id = ? AND creado_por IS NOT NULL`, [cotizacionId]) as any;
    if (Number(h?.n || 0) > 0) return false;
    await pool.query(`UPDATE compras_cotizacion SET descuento_sobre_total = 1 WHERE id = ?`, [cotizacionId]);
    return true;
  })();

  // Qué producto es cada línea: el núcleo es PURO (compras-cotizacion-resolver.ts) y es el mismo que usa el banco de cotizaciones reales.
  const [previosRows] = await pool.query(`SELECT producto_id, precio_base FROM compras_cotizacion_item WHERE cotizacion_id = ?`, [cotizacionId]) as any;
  const preciosPrevios: Record<number, number | null> = Object.fromEntries((previosRows as any[]).map(x => [Number(x.producto_id), x.precio_base == null ? null : Number(x.precio_base)]));
  const R = await resolverCotizacion({
    productos: productos as any, cotiz, sobreTotal, systemPrompt: SYS_HOMOLOGACION, preciosPrevios,
    // Con cupo: al subir varias cotizaciones juntas las llamadas hacen fila en vez de saturar al proveedor de IA (429).
    llamarIA: async (system, user) => {
      const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
      const completion: any = await claudeORespaldo<any>(() => leerConClaude(messages, { esfuerzo: 'medium' }), () => conCupo('compras-lectura', 3, () => crearChatIA({
        messages,
        temperature: 0, stream: false, max_tokens: 14_000, // el razonamiento de Kimi gasta del mismo presupuesto que el JSON
        response_format: { type: 'json_object' }, _esfuerzoKimi: 'low',
      } as any, KIMI_CON_RESPALDO_GLM)), 'homologar');
      return { content: String(completion.choices?.[0]?.message?.content ?? ''), finishReason: completion.choices?.[0]?.finish_reason ?? null };
    },
  });
  const { lineasDelDoc, items, resueltos, cruzados, porMedida, desajustes, incluidos, hayConPrecio } = R;
  const parsed: any = { items, faltantes: R.faltantes, puntosCriticos: R.puntosCriticos };
  const codigo = (v: unknown) => Number(String(v ?? '').replace(/\D/g, ''));   // "P2" → 2
  // Productos que perdieron una línea compartida: si tenían ese precio puesto por el agente en una lectura anterior, se quita.
  if (R.compartidas.length) {
    await pool.query(`DELETE FROM compras_cotizacion_item WHERE cotizacion_id = ? AND producto_id IN (?)
      AND NOT EXISTS (SELECT 1 FROM historial_eventos h WHERE h.tipo = 'COMPRAS_COTIZACION_ITEMS_ASIGNADOS' AND JSON_EXTRACT(h.metadata, '$.cotizacion_id') = ?)`, [cotizacionId, R.compartidas, cotizacionId]);
  }
  if (cruzados.length) console.warn('[homologar] asignaciones descartadas por precio de otra línea', cotizacionId, cruzados.join(' | ').slice(0, 300));

  let escritos = 0;
  const ahora = ahoraChileSQL();
  // Productos con piezas puestas por una persona (el despacho repartido no cuenta): releer no les cambia el precio base (`baseAlReleer`).
  const [conPiezas] = await pool.query(
    `SELECT DISTINCT producto_id FROM compras_cotizacion_adicional WHERE cotizacion_id = ? AND creado_por IS NOT NULL AND concepto <> ?`, [cotizacionId, CONCEPTO_DESPACHO]) as any;
  const deUnaPersona = new Set((conPiezas as any[]).map(x => Number(x.producto_id)));
  for (const { it, producto, esIncluido, precioClp, adic } of R.finales) {
    const base = baseAlReleer(precioClp, preciosPrevios[producto.id], deUnaPersona.has(producto.id));
    await pool.query(
      `INSERT INTO compras_cotizacion_item (cotizacion_id, producto_id, precio_unitario, precio_base, cumple, detalle_desviacion)
       VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE precio_unitario = VALUES(precio_unitario), precio_base = VALUES(precio_base), cumple = VALUES(cumple), detalle_desviacion = VALUES(detalle_desviacion)`,
      [cotizacionId, producto.id, base, base, it.cumple, esIncluido ? `Va incluido en el precio de «${productos[codigo(it.incluidoEn) - 1]?.descripcion?.slice(0, 60) ?? 'otro producto'}».` : (it.detalle || null)],
    );
    escritos++;
    // Los que puso el agente (creado_por NULL) se rehacen en cada homologación: si no, una lectura mala (1110: el colchón y la batería
    // del catre como adicionales a $618.000) se quedaba para siempre aunque se corrigiera el código. Los de una persona no se tocan.
    await pool.query(`DELETE FROM compras_cotizacion_adicional WHERE cotizacion_id = ? AND producto_id = ? AND creado_por IS NULL`, [cotizacionId, producto.id]).catch(() => {});
    if (adic.length > 0) {
      const [ya] = await pool.query(`SELECT COUNT(*) n FROM compras_cotizacion_adicional WHERE cotizacion_id = ? AND producto_id = ?`, [cotizacionId, producto.id]).catch(() => [[{ n: 1 }]] as any) as any;
      if (Number((ya as any[])[0]?.n || 0) === 0) {
        for (const a of adic) {
          await pool.query(
            `INSERT INTO compras_cotizacion_adicional (negocio_id, cotizacion_id, producto_id, concepto, cantidad, precio_unitario, creado_por, creado_por_nombre, creado_at) VALUES (?,?,?,?,?,?,NULL,'Agente de compras (IA)',?)`,
            [cotiz.negocio_id, cotizacionId, producto.id, a.concepto, a.cantidad, a.precioUnitario, ahora]);
        }
      }
    }
    await pool.query(
      `INSERT INTO compras_veredicto (producto_id, resumen_ia, generado_at, modelo)
       VALUES (?,?,?,'glm-4.7')
       ON DUPLICATE KEY UPDATE resumen_ia = VALUES(resumen_ia), generado_at = VALUES(generado_at)`,
      [producto.id, parsed.puntosCriticos || null, ahora],
    );
  }
  // Re-homologar dejaba filas de una pasada anterior que la nueva lectura ya no asigna (producto "sin precio", $0) y su aviso en la matriz.
  // Se limpian solo las vacías (sin precio, sin adicionales): lo que tiene precio o lo cargó una persona se conserva.
  const asignados = resueltos.filter(r => incluidos.has(codigo(r.it.producto)) || !(hayConPrecio && r.precioClp == null)).map(r => r.producto.id);
  await pool.query(
    `DELETE i FROM compras_cotizacion_item i
      WHERE i.cotizacion_id = ? AND (i.precio_unitario IS NULL OR i.precio_unitario = 0)
        ${asignados.length ? `AND i.producto_id NOT IN (${asignados.map(() => '?').join(',')})` : ''}
        AND NOT EXISTS (SELECT 1 FROM compras_cotizacion_adicional a WHERE a.cotizacion_id = i.cotizacion_id AND a.producto_id = i.producto_id)`,
    [cotizacionId, ...asignados],
  ).catch(() => {});
  // FILAS VIEJAS DEL AGENTE: antes, re-leer una cotización dejaba para siempre las asignaciones CON precio de una lectura anterior aunque la
  // nueva ya no las hiciera (727202-72-LP26: la tubería de 75 mm seguía con el precio de la de 63 mm tras mejorar la lectura). Si nadie tocó
  // esta cotización a mano (ni asignación manual ni adicionales de una persona), todo lo que tiene es del agente y se rehace entero: lo que la
  // nueva lectura no asigna se quita, con sus adicionales del agente, y el producto vuelve a «pendiente» si se queda sin cotización.
  // Solo si esta lectura asignó algo: una respuesta de la IA vacía o rota no debe borrar lo que había.
  if (escritos > 0) {
    try {
      const [[man]]: any = await pool.query(
        `SELECT (SELECT COUNT(*) FROM historial_eventos WHERE tipo = 'COMPRAS_COTIZACION_ITEMS_ASIGNADOS' AND JSON_EXTRACT(metadata, '$.cotizacion_id') = ?) AS ev,
                (SELECT COUNT(*) FROM compras_cotizacion_adicional WHERE cotizacion_id = ? AND creado_por IS NOT NULL) AS ad`, [cotizacionId, cotizacionId]);
      if (Number(man?.ev || 0) === 0 && Number(man?.ad || 0) === 0 && asignados.length) {
        const ph = asignados.map(() => '?').join(',');
        const [viejas]: any = await pool.query(
          `SELECT i.producto_id, i.precio_base, p.descripcion FROM compras_cotizacion_item i JOIN compras_producto p ON p.id = i.producto_id WHERE i.cotizacion_id = ? AND i.producto_id NOT IN (${ph})`, [cotizacionId, ...asignados]);
        const factoresVigentes = factoresPrecioDeCotizacion({ moneda: cotiz.moneda, tipoCambioUsado: cotiz.tipo_cambio_usado != null ? Number(cotiz.tipo_cambio_usado) : null, notas: cotiz.notas });
        // Lo que el documento todavía respalda (una línea con ese precio que no choca con el producto) se conserva aunque esta lectura de la IA no lo repitiera.
        const ids = (viejas as any[])
          .filter(v => !asignacionRespaldadaPorDocumento(String(v.descripcion), v.precio_base == null ? null : Number(v.precio_base), lineasDelDoc, { factoresPrecio: factoresVigentes }))
          .map(v => Number(v.producto_id));
        if (ids.length) {
          const ph2 = ids.map(() => '?').join(',');
          await pool.query(`DELETE FROM compras_cotizacion_adicional WHERE cotizacion_id = ? AND producto_id IN (${ph2}) AND creado_por IS NULL`, [cotizacionId, ...ids]);
          await pool.query(`DELETE FROM compras_cotizacion_item WHERE cotizacion_id = ? AND producto_id IN (${ph2})`, [cotizacionId, ...ids]);
          await pool.query(
            `UPDATE compras_producto p SET p.subestado = 'PENDIENTE', p.updated_at = ?
              WHERE p.id IN (${ph2}) AND p.subestado = 'COTIZANDO' AND NOT EXISTS (SELECT 1 FROM compras_cotizacion_item ci WHERE ci.producto_id = p.id)`, [ahora, ...ids]);
          console.warn('[homologar] asignaciones viejas del agente quitadas', cotizacionId, ids.join(','));
        }
      }
    } catch (e) { console.warn('[homologar] no se pudieron limpiar las asignaciones viejas:', String(e).slice(0, 120)); }
  }
  await pool.query(
    `DELETE a FROM compras_auditoria_cotizacion a
      WHERE a.cotizacion_id = ? AND NOT EXISTS (SELECT 1 FROM compras_cotizacion_item i WHERE i.cotizacion_id = a.cotizacion_id AND i.producto_id = a.producto_id)`,
    [cotizacionId],
  ).catch(() => {});
  await recalcularPreciosDeCotizacion(cotizacionId);   // los adicionales ya cargados se vuelven a sumar al precio base
  // El flete/despacho que la cotización cobra queda aparte con su casilla (28-dic-2026); en las de antes, repartido en sus productos (12-nov-2026).
  // Si el flete se asignó a un PRODUCTO de la licitación («Flete Talagante - Maniguales»), no se reparte además entre los productos: se contaría dos veces.
  const fleteEsProducto = R.finales.some(f => /\b(flete|transporte|trasporte|traslado|despacho)\b/i.test(String(f.producto.descripcion)));
  if (escritos > 0 && opts.releerSinTabla) await separarFleteAlReleer(cotiz.negocio_id, cotizacionId).catch(() => {});
  const fleteCargado = escritos > 0 && !fleteEsProducto ? (await cargarFleteAProductos(cotizacionId).catch(() => ({ repartido: 0, productos: 0 }))).repartido > 0 : false;
  // Ninguna línea con precio debe perderse en silencio: se avisa cuáles del documento no quedaron en ningún producto ni adicional.
  try {
    const [[a]]: any = await pool.query(`SELECT notas FROM compras_cotizacion WHERE id = ?`, [cotizacionId]);
    const [asig]: any = await pool.query(
      `SELECT p.id, p.descripcion, i.precio_base FROM compras_cotizacion_item i JOIN compras_producto p ON p.id = i.producto_id WHERE i.cotizacion_id = ?`, [cotizacionId]);
    const [adics]: any = await pool.query(`SELECT concepto FROM compras_cotizacion_adicional WHERE cotizacion_id = ?`, [cotizacionId]);
    const prodsCub = (asig as any[]).map(x => ({ id: Number(x.id), descripcion: String(x.descripcion), precioBase: x.precio_base == null ? null : Number(x.precio_base) }));
    const factoresPrecio = factoresPrecioDeCotizacion({ moneda: cotiz.moneda, tipoCambioUsado: cotiz.tipo_cambio_usado != null ? Number(cotiz.tipo_cambio_usado) : null, notas: a?.notas });
    const noCubiertas = lineasDelDoc.filter(l => !productoQueCubreLaLinea(l, prodsCub, { factoresPrecio }));
    const sinNombres = lineasSinAsignar(noCubiertas, [...(asig as any[]).flatMap(x => [String(x.descripcion), String(x.descripcion).split(' - ')[0]]), ...(adics as any[]).map(x => String(x.concepto))]);
    // Opciones del proveedor que se parecen a un producto que ya tomó el precio de otra línea: se avisan (el nombre las tapaba), salvo que ya sean un adicional.
    const alternativas = lineasAlternativas(lineasDelDoc, prodsCub, { factoresPrecio })
      .filter(l => !sinNombres.includes(l) && lineasSinAsignar([l], (adics as any[]).map(x => String(x.concepto))).length > 0);
    const sinTodas = [...sinNombres, ...alternativas];
    // Si el flete ya se cargó a los productos, su línea («DESPACHO», «Flete»…) no está perdida.
    const sin = fleteCargado ? sinTodas.filter((l: any) => !/flete|transport|despacho|env[ií]o|shipping|freight/i.test(String(l.descripcion || ''))) : sinTodas;
    const marca = 'Revisa la asignación:';
    const marcaMismo = 'Revisa que sea el mismo producto:';
    const marcaMedida = 'Sin asignar por otra medida:';
    const notasSinAviso = String(a?.notas || '').split(' · ').filter(t => !t.startsWith(marca) && !t.startsWith(marcaMismo) && !t.startsWith(marcaMedida)).join(' · ');
    const nuevas = [
      notasSinAviso,
      sin.length ? `${marca} ${sin.length === 1 ? 'la línea' : 'las líneas'} ${sin.map(l => `«${l.descripcion.slice(0, 50)}»`).join(', ')} no ${sin.length === 1 ? 'quedó' : 'quedaron'} en ningún producto ni adicional.` : '',
      desajustes.length ? `${marcaMismo} ${desajustes.join(' | ')}.` : '',
      porMedida.length ? `${marcaMedida} ${porMedida.join(' | ')}.` : '',
    ].filter(Boolean).join(' · ');
    if (nuevas !== String(a?.notas || '')) await pool.query(`UPDATE compras_cotizacion SET notas = ? WHERE id = ?`, [nuevas || null, cotizacionId]);
  } catch (e) { console.warn('[homologar] no se pudo revisar las líneas sin asignar:', String(e).slice(0, 120)); }
  await pool.query(`UPDATE compras_cotizacion SET homologada_at = ? WHERE id = ?`, [ahora, cotizacionId]);
  await registrarEvento({
    tipo: 'COMPRAS_AGENTE_HOMOLOGO', licitacionCodigo: await licitacionDeNegocio(cotiz.negocio_id),
    mensaje: `El agente de auditoría de compra homologó sola la cotización de "${cotiz.proveedor_nombre}" — ${escritos} producto(s) mapeado(s) (spec §19.1).`,
    // Respuesta cruda de la IA y lo que frenó el código: para saber, ante un pareo malo, quién se equivocó.
    metadata: { negocio_id: cotiz.negocio_id, cotizacion_id: cotizacionId, items: escritos,
      respuesta_ia: R.respuestaIA, quedaron: R.finales.map(f => f.producto.id), frenos: { otra_medida: porMedida, precio_de_otra_linea: cruzados } },
  });
  // La homologación solo decide A QUÉ producto corresponde; que sea de verdad el producto y cumpla
  // lo exigido lo dictamina el auditor, con evidencia (compras-auditoria-cotizacion.ts).
  const faltantesPorProducto = new Map<number, string[]>();
  for (const f of faltantesDesdeIA(parsed.faltantes, String(cotiz.descripcion_libre || ''))) {
    const pr = productos[f.producto - 1];
    if (pr) faltantesPorProducto.set(pr.id, [...(faltantesPorProducto.get(pr.id) || []), f.concepto]);
  }
  if (escritos > 0) auditarCotizacionEnSegundoPlano(cotiz.negocio_id, cotizacionId, undefined, { faltantes: faltantesPorProducto });
  if (escritos > 0) await marcarCotizandoSiHayCotizacion(cotiz.negocio_id);
  return { items: escritos, sinLeer };
}

export interface EspacioNegociacion { productoId: number; descripcion: string; minimo: number; maximo: number; diferencia: number; proveedorMasCaro: string }

/** §8.9 — sin IA, es aritmética: si varias cotizaciones del mismo producto difieren en precio, hay
 *  margen para negociar con el más caro. */
export async function detectarEspacioNegociacion(negocioId: number): Promise<EspacioNegociacion[]> {
  const cotizaciones = await listarCotizaciones(negocioId);
  const productos = await listarProductosCompra(negocioId);
  const porProducto = new Map<number, Array<{ precio: number; proveedor: string }>>();
  for (const c of cotizaciones) {
    for (const it of c.items) {
      if (it.precioUnitario == null || !(it.precioUnitario > 0) || it.cumple === 'NO_ES_EL_PRODUCTO') continue;
      const arr = porProducto.get(it.productoId) || []; arr.push({ precio: it.precioUnitario, proveedor: c.proveedorNombre });
      porProducto.set(it.productoId, arr);
    }
  }
  const out: EspacioNegociacion[] = [];
  for (const [productoId, precios] of porProducto) {
    if (precios.length < 2) continue;
    const minimo = Math.min(...precios.map(p => p.precio));
    const masCaro = precios.reduce((a, b) => (b.precio > a.precio ? b : a));
    if (masCaro.precio <= minimo) continue;
    out.push({
      productoId, descripcion: productos.find(p => p.id === productoId)?.descripcion || `#${productoId}`,
      minimo, maximo: masCaro.precio, diferencia: masCaro.precio - minimo, proveedorMasCaro: masCaro.proveedor,
    });
  }
  return out;
}

export interface CuadroComparativoFila {
  productoId: number; descripcion: string;
  cotizacionesPorProveedor: Array<{ proveedor: string; precioUnitario: number | null; cumple: CumpleItem | null }>;
  cubierto: boolean;
  // §8.8.2 — "requisito de IA: identificar los puntos críticos de cumplimiento técnico... para
  // discriminar qué desviación es negociable y cuál insalvable". Antes se calculaba y se guardaba en
  // compras_veredicto pero nunca se mandaba a la pantalla — quedaba invisible para el comprador, que
  // es exactamente a quien tiene que servirle (spec §8.1: "es un sugeridor").
  puntosCriticos: string | null;
}

/** §8.7 — matriz producto × proveedor, tolerando cobertura parcial: deja visibles los huecos.
 *  Incluye el veredicto de IA por producto (§8.8.2). */
export async function cuadroComparativo(negocioId: number): Promise<CuadroComparativoFila[]> {
  const productos = (await listarProductosCompra(negocioId)).filter(p => !esSubestadoFuera(p.subestado));
  const cotizaciones = await listarCotizaciones(negocioId);
  const [veredictoRows] = productos.length
    ? await pool.query(
        `SELECT producto_id, resumen_ia FROM compras_veredicto WHERE producto_id IN (${productos.map(() => '?').join(',')})`,
        productos.map(p => p.id),
      ) as any
    : [[]];
  const veredictoPorProducto = new Map<number, string | null>((veredictoRows as any[]).map(v => [v.producto_id, v.resumen_ia]));

  return productos.map(p => {
    const filas = cotizaciones
      .map(c => ({ c, it: c.items.find(i => i.productoId === p.id) }))
      .filter(x => x.it)
      .map(x => ({ proveedor: x.c.proveedorNombre, precioUnitario: x.it!.precioUnitario, cumple: x.it!.cumple }));
    return {
      productoId: p.id, descripcion: p.descripcion, cotizacionesPorProveedor: filas, cubierto: filas.length > 0,
      puntosCriticos: veredictoPorProducto.get(p.id) ?? null,
    };
  });
}

export type TipoEscenario = 'MAS_RAPIDO' | 'MINIMO_PRECIO' | 'MINIMOS_VIAJES' | 'EQUILIBRADO';

export interface DetalleEscenario {
  porProducto: Array<{ productoId: number; descripcion: string; proveedor: string | null; precioUnitario: number | null; cantidad: number | null; subtotal: number | null; plazoEntregaDias: number | null; incluyeFlete: boolean | null; fleteMonto: number | null;
    /** De qué cotización sale y la casilla de su flete al elegir: de aquí toma el flete la orden de compra. */
    cotizacionId?: number; fleteElegido?: boolean | null; despachoModalidad?: string | null; esServicio?: boolean }>;
  proveedoresInvolucrados: string[];
}

export interface Escenario {
  tipo: TipoEscenario; costoTotal: number; diasEstimados: number | null; viajesEstimados: number;
  detalle: DetalleEscenario; esPrincipal: boolean;
  // Pedido explícito del usuario (15-sep-2026): "no me puedes poner 40 por defecto, eso lo tenemos
  // que poner nosotros ya que es dinero" — true si hay al menos un proveedor que necesita viaje
  // (incluyeFlete !== true) y NADIE escribió cuánto cuesta ese viaje. El monto ya NO se adivina con
  // VIAJE_INTERNO_CLP (ver armar() más abajo): queda en $0 y esta bandera avisa que ese $0 no es un
  // dato confirmado, es solo "todavía no se sabe".
  fleteSinConfirmar: boolean;
  /** Proveedores elegidos con algo dudoso (RUT inválido, plazo sin informar): QA 13-nov, el más barato elegía uno así sin aviso. */
  avisos?: string[];
}

interface EleccionPorProducto { productoId: number; descripcion: string; cantidad: number | null; item: CotizacionFila['items'][number] & { despachoModalidad?: string | null; cotizacionId: number; moneda: string; tipoCambioUsado: number | null; proveedor: string; plazoEntregaDias: number | null; incluyeFlete: boolean | null; fleteMonto: number | null; fleteElegido?: boolean | null } }

// BUG REAL (11-sep-2026, reportado por el usuario contra el negocio 717): los 4 escenarios
// ordenaban candidatos SOLO por precio/plazo/agrupación, sin mirar `cumple` — así que una cotización
// INFERIOR_NEGOCIABLE (le falta algo, negociable) más barata le ganaba a una CUMPLE más cara, y una
// tercera CUMPLE intermedia (ni la más barata ni la más rápida) no aparecía en NINGÚN escenario. Caso
// real: producto "Plataformas satelital - GOES CS2" — Satellite ($5.950.000/un, INFERIOR_NEGOCIABLE)
// le ganaba a TechSat ($6.745.621/un, CUMPLE) en "Mínimo precio" solo por ser más barata, aunque
// tenía una brecha técnica sin cerrar. Spec §8.8.1 ("ningún proveedor se excluye por incumplimiento
// técnico") dice que no se EXCLUYE — no dice que se prefiera un candidato con brecha sobre uno que
// cumple íntegro cuando ambos están disponibles. Fix: se ordena primero por nivel de cumplimiento
// (CUMPLE/MEJORA antes que INFERIOR_NEGOCIABLE antes que INFERIOR_INSALVABLE) y RECIÉN dentro del
// mismo nivel se aplica el criterio propio de cada escenario (precio, plazo, agrupación). Un
// candidato con brecha solo gana si es el ÚNICO que cubre ese producto — ahí sigue sin excluirse.
function tierCumple(c: CumpleItem): number {
  switch (c) {
    case 'CUMPLE': case 'MEJORA': return 0;
    case 'INFERIOR_NEGOCIABLE': return 1;
    case 'INFERIOR_INSALVABLE': return 2;
    default: return 3; // NO_ES_EL_PRODUCTO ya se filtra antes de llegar acá
  }
}

function elegirCandidatos(productos: ProductoCompra[], cotizaciones: CotizacionFila[], permitirIncluidos = false) {
  // Por producto, las cotizaciones que lo cubren y no son excluyentes (NO_ES_EL_PRODUCTO se descarta).
  const porProducto = new Map<number, EleccionPorProducto['item'][]>();
  for (const c of cotizaciones) {
    for (const it of c.items) {
      // Un $0 no es un precio, salvo que sea un producto marcado «va incluido en otro» (base $0 explícita): esos solo entran
      // a las combinaciones, que exigen comprar también el producto que lo contiene al mismo proveedor.
      const incluido = vaIncluidoEnOtro(it);
      if (it.cumple === 'NO_ES_EL_PRODUCTO' || it.precioUnitario == null || (!(it.precioUnitario > 0) && !(permitirIncluidos && incluido))) continue;
      const arr = porProducto.get(it.productoId) || [];
      arr.push({ ...it, cotizacionId: c.id, moneda: c.moneda, tipoCambioUsado: c.tipoCambioUsado, proveedor: c.proveedorNombre, plazoEntregaDias: c.plazoEntregaDias, incluyeFlete: c.incluyeFlete, fleteMonto: c.fleteMonto, fleteElegido: c.fleteElegido ?? null, despachoModalidad: c.despachoModalidad ?? null });
      porProducto.set(it.productoId, arr);
    }
  }
  return porProducto;
}

/** §8.10 — 4 escenarios ponderando precio + cantidad de compras + cantidad de viajes + agrupación
 *  geográfica, todo calculado desde la bodega de Talagante (§8.10.1). Sin catálogo de fleteros real
 *  todavía (tanda 4), el "viaje" se aproxima agrupando por proveedor (una recogida por proveedor
 *  distinto) y el costo de cada viaje usa el valor fijo interno (§8.10.2). Se perfecciona cuando
 *  exista la tabla de fleteros. */
export async function calcularEscenarios(negocioId: number): Promise<Escenario[]> {
  const productos = (await listarProductosCompra(negocioId)).filter(p => !esSubestadoFuera(p.subestado));
  if (productos.length === 0) return []; // nada que escenariar sin productos poblados
  const cotizaciones = await listarCotizaciones(negocioId);
  if (cotizaciones.length === 0) return []; // sin ninguna cotización todavía: no hay nada que ponderar
  const porProducto = elegirCandidatos(productos, cotizaciones);
  const rutPorProveedor = new Map(cotizaciones.map(c => [c.proveedorNombre, c.proveedorRut] as [string, string | null]));

  function armar(tipo: TipoEscenario, elegir: (candidatos: EleccionPorProducto['item'][]) => EleccionPorProducto['item'] | undefined): Escenario | null {
    const porProductoDetalle: DetalleEscenario['porProducto'] = [];
    const proveedoresSet = new Set<string>();
    // BUG REAL (14-sep-2026, reportado por el usuario: "en la segunda cotización no tenemos flete...
    // le puse sin flete en las opciones y no lo considera"): `incluyeFlete` se pedía en el
    // formulario, se guardaba en la cotización, y `calcularEscenarios` NUNCA lo leía — el viaje
    // interno de $40.000 se sumaba SIEMPRE, una vez por cada proveedor distinto, sin importar lo que
    // la persona hubiera marcado. Ahora solo cuentan como "necesitan viaje" los proveedores cuyo
    // ítem elegido tiene `incluyeFlete !== true` — si el proveedor ya incluye el despacho en su
    // precio (o retira/entrega sin que haga falta un viaje propio), no se le cobra el interno.
    //
    // SEGUNDO PEDIDO (mismo día): "si pongo no incluye flete es porque nos cobran el flete pero no
    // me deja poner cuánto es". Cuando la cotización trae `fleteMonto` (leído del documento o
    // tipeado a mano), ESE es el cargo real del proveedor — se usa en vez de adivinar con el interno
    // fijo. Si dos productos del mismo proveedor traen `fleteMonto` distintos (raro, pero posible:
    // dos cotizaciones separadas), gana el primero que se encuentre — un proveedor paga UN flete por
    // viaje, no uno por cada línea de producto.
    // 28-dic-2026: con la casilla del flete, cada cotización elegida suma el suyo (compras-flete-core.ts, fletesDeCompra).
    let costoMercaderia = 0;
    let costoFleteContratado = 0;
    let hayFleteContratado = false;
    let diasMax = 0;
    let cubreTodo = true;
    for (const p of productos) {
      const candidatos = porProducto.get(p.id) || [];
      const elegido = candidatos.length ? elegir(candidatos) : undefined;
      if (!elegido) { cubreTodo = false; porProductoDetalle.push({ productoId: p.id, descripcion: p.descripcion, proveedor: null, precioUnitario: null, cantidad: p.cantidad, subtotal: null, plazoEntregaDias: null, incluyeFlete: null, fleteMonto: null }); continue; }
      const subtotal = (elegido.precioUnitario || 0) * (p.cantidad || 1);
      if (p.esServicio) { costoFleteContratado += subtotal; hayFleteContratado = true; } else costoMercaderia += subtotal;
      proveedoresSet.add(elegido.proveedor);
      if (elegido.plazoEntregaDias != null) diasMax = Math.max(diasMax, elegido.plazoEntregaDias);
      porProductoDetalle.push({ productoId: p.id, descripcion: p.descripcion, proveedor: elegido.proveedor, precioUnitario: elegido.precioUnitario, cantidad: p.cantidad, subtotal, plazoEntregaDias: elegido.plazoEntregaDias, incluyeFlete: elegido.incluyeFlete, fleteMonto: elegido.fleteMonto,
        cotizacionId: elegido.cotizacionId, fleteElegido: elegido.fleteElegido ?? null, despachoModalidad: elegido.despachoModalidad ?? null, esServicio: !!p.esServicio });
    }
    if (!cubreTodo && porProductoDetalle.every(d => d.proveedor == null)) return null; // sin ninguna cotización todavía
    const fletes = fletesDeCompra(porProductoDetalle);
    const viajes = fletes.viajes; // proxy de "un viaje por proveedor que lo necesita" hasta que exista tanda 4 (fleteros reales)
    // BUG REAL (15-sep-2026, reportado en vivo por el usuario: "no me puedes poner 40 por defecto,
    // eso lo tenemos que poner nosotros ya que es dinero"): hasta acá, un proveedor que "necesita
    // viaje" pero sin `fleteMonto` tipeado sumaba VIAJE_INTERNO_CLP ($40.000) en silencio al costo
    // del escenario — ese número entraba tal cual a la aprobación de compra/margen sin que nadie lo
    // hubiera escrito ni confirmado. Ahora un monto no informado cuenta como $0 (no se inventa un
    // número), y `fleteSinConfirmar` avisa en la UI que ese $0 no es un dato real, es solo que
    // todavía nadie lo cargó — mismo criterio "avisa, no adivina" que el resto del módulo.
    const fleteSinConfirmar = !hayFleteContratado && fletes.sinConfirmar;
    const costoLogistico = fletes.costo + costoFleteContratado;
    const elegidos = porProductoDetalle.filter(d => d.proveedor != null);
    const sinPlazo = [...new Set(elegidos.filter(d => d.plazoEntregaDias == null).map(d => d.proveedor as string))];
    const rutMalo = [...new Set(elegidos.map(d => d.proveedor as string))].filter(pv => { const rut = rutPorProveedor.get(pv); return !!rut && !rutValido(rut); });
    const avisos = [
      ...rutMalo.map(pv => `${pv}: el RUT de la cotización no es válido.`),
      ...sinPlazo.map(pv => `${pv}: no informó plazo de entrega.`),
    ];
    return {
      avisos,
      // Con algún proveedor sin plazo, «N días» sería falso: queda desconocido.
      tipo, costoTotal: costoMercaderia + costoLogistico, diasEstimados: sinPlazo.length ? null : (diasMax || null), viajesEstimados: viajes,
      detalle: { porProducto: porProductoDetalle, proveedoresInvolucrados: [...proveedoresSet] },
      esPrincipal: tipo === 'MAS_RAPIDO', fleteSinConfirmar,
    };
  }

  const masRapido = armar('MAS_RAPIDO', cands =>
    [...cands].sort((a, b) => tierCumple(a.cumple) - tierCumple(b.cumple) || (a.plazoEntregaDias ?? 999) - (b.plazoEntregaDias ?? 999))[0]);
  const minimoPrecio = armar('MINIMO_PRECIO', cands =>
    [...cands].sort((a, b) => tierCumple(a.cumple) - tierCumple(b.cumple) || (a.precioUnitario ?? Infinity) - (b.precioUnitario ?? Infinity))[0]);
  // Mínimos viajes: prioriza concentrar en el proveedor que ya cubre más productos (agrupación §8.10).
  const conteoProveedor = new Map<string, number>();
  for (const arr of porProducto.values()) for (const it of arr) conteoProveedor.set(it.proveedor, (conteoProveedor.get(it.proveedor) || 0) + 1);
  const minimosViajes = armar('MINIMOS_VIAJES', cands =>
    [...cands].sort((a, b) => tierCumple(a.cumple) - tierCumple(b.cumple)
      || (conteoProveedor.get(b.proveedor) || 0) - (conteoProveedor.get(a.proveedor) || 0) || (a.precioUnitario ?? Infinity) - (b.precioUnitario ?? Infinity))[0]);
  const equilibrado = armar('EQUILIBRADO', cands =>
    [...cands].sort((a, b) => {
      const tierDiff = tierCumple(a.cumple) - tierCumple(b.cumple);
      if (tierDiff !== 0) return tierDiff;
      const scoreA = (a.precioUnitario ?? Infinity) - (conteoProveedor.get(a.proveedor) || 0) * 1000;
      const scoreB = (b.precioUnitario ?? Infinity) - (conteoProveedor.get(b.proveedor) || 0) * 1000;
      return scoreA - scoreB;
    })[0]);

  return [masRapido, minimoPrecio, minimosViajes, equilibrado].filter((e): e is Escenario => e != null);
  // NOTA: esta función es de solo cálculo — NO escribe en `compras_escenario`. Antes lo hacía en
  // cada llamada, y como el GET de pantalla la invoca en cada carga, insertaba 4 filas nuevas por
  // cada vez que alguien miraba la pestaña (la tabla crecía sin límite y sin ningún valor: nadie
  // consulta ese histórico). La única escritura real ocurre en `elegirEscenario`, que es el único
  // momento con significado de negocio (§8.10.4).
}

// ── TODAS las combinaciones posibles (pedido del usuario, 25-sep-2026) ─────────────────────────────
// Los 4 escenarios de arriba son 4 heurísticas: cada una elige UNA cotización por producto con su propio
// criterio y muchas veces coinciden entre sí (con 2 productos y 3 cotizaciones, "Equilibrado" y "Mínimo
// precio" daban lo mismo). Acá se enumeran TODAS las formas de comprar: el producto cartesiano de las
// cotizaciones que cubren cada producto. Cada combinación trae su costo desglosado (mercadería + flete),
// viajes, plazo, proveedores y avisos; y se marca cuál(es) de los 4 escenarios clásicos es.
export interface ItemCombinacion {
  productoId: number; descripcion: string; cotizacionId: number; proveedor: string; cumple: CumpleItem; detalleDesviacion: string | null;
  moneda: string; tipoCambioUsado: number | null; precioUnitario: number | null; cantidad: number | null; subtotal: number | null;
  plazoEntregaDias: number | null; incluyeFlete: boolean | null; fleteMonto: number | null; despachoModalidad?: string | null;
  /** Casilla del flete aparte (migration-232); null = cotización de antes. */
  fleteElegido?: boolean | null;
  /** Flete/servicio contratado aparte (con su cotización, SKU y OC): cuenta como flete cierto, no como mercadería. */
  esServicio?: boolean;
}
export interface Combinacion {
  /** Parte del flete que son fletes contratados (servicios) elegidos en esta compra. */
  costoFleteContratado: number;
  clave: string; costoMercaderia: number; costoLogistico: number; costoTotal: number; diasEstimados: number | null; viajes: number;
  nProveedores: number; proveedores: string[]; peorCumple: CumpleItem; fleteSinConfirmar: boolean; proveedoresSinPlazo: string[];
  items: ItemCombinacion[]; etiquetas: TipoEscenario[]; diferenciaVsMasBarata: number; diferenciaPctVsMasBarata: number | null; avisos: string[];
  detalle: DetalleEscenario & { clave: string };
}
export interface ResultadoCombinaciones {
  combinaciones: Combinacion[]; totalPosibles: number; truncado: boolean;
  productosSinOferta: Array<{ productoId: number; descripcion: string }>; productosCubiertos: number;
  /** Las pocas compras que vale la pena mirar (todo a un proveedor, más barata, más rápida, equilibrada), cada una con su razón. */
  recomendadas: Array<{ comb: Combinacion; etiquetas: EtiquetaRecomendada[] }>;
}

const LIMITE_ENUMERACION = 3000;
const LIMITE_DEVUELTAS = 30;   // la pantalla ya no lista cientos: muestra las recomendadas y deja armar la compra a mano
const CUMPLE_TXT: Record<CumpleItem, string> = { CUMPLE: 'cumple', MEJORA: 'mejora lo pedido', INFERIOR_NEGOCIABLE: 'inferior (negociable)', INFERIOR_INSALVABLE: 'inferior (insalvable)', NO_ES_EL_PRODUCTO: 'no es el producto' };

export async function enumerarCombinaciones(negocioId: number): Promise<ResultadoCombinaciones> {
  const vacio: ResultadoCombinaciones = { combinaciones: [], totalPosibles: 0, truncado: false, productosSinOferta: [], productosCubiertos: 0, recomendadas: [] };
  const productos = (await listarProductosCompra(negocioId)).filter(p => !esSubestadoFuera(p.subestado));
  if (productos.length === 0) return vacio;
  const cotizaciones = await listarCotizaciones(negocioId);
  if (cotizaciones.length === 0) return vacio;
  const porProducto = elegirCandidatos(productos, cotizaciones, true);
  const cubiertos = productos.filter(p => (porProducto.get(p.id) || []).length > 0);
  const sinOferta = productos.filter(p => (porProducto.get(p.id) || []).length === 0).map(p => ({ productoId: p.id, descripcion: p.descripcion }));
  if (cubiertos.length === 0) return { ...vacio, productosSinOferta: sinOferta };

  // Todas las combinaciones = producto cartesiano. Si explota (> LIMITE), se poda por producto a las mejores
  // (cumplimiento → precio) más la más rápida, y se avisa que es una vista recortada.
  let listas = cubiertos.map(p => porProducto.get(p.id) || []);
  const totalPosibles = listas.reduce((n, l) => n * l.length, 1);
  let truncado = false;
  if (totalPosibles > LIMITE_ENUMERACION) {
    truncado = true;
    // Por producto, sus ofertas en orden de preferencia: la mejor (cumplimiento → precio), la más rápida y después el resto.
    const preferidas = listas.map(l => {
      const orden = [...l].sort((a, b) => tierCumple(a.cumple) - tierCumple(b.cumple) || (a.precioUnitario ?? Infinity) - (b.precioUnitario ?? Infinity));
      const rapida = [...l].sort((a, b) => (a.plazoEntregaDias ?? 999) - (b.plazoEntregaDias ?? 999))[0];
      return [orden[0], ...(rapida !== orden[0] ? [rapida] : []), ...orden.slice(1).filter(c => c !== rapida)];
    });
    // Se parte con la mejor de cada producto y se suman alternativas por turnos mientras el total no pase el límite. Antes quedaban al
    // menos 2 por producto: con 21 productos eran decenas de miles de combinaciones y la pantalla tardaba más de un minuto (1191, 22-oct-2026).
    const tomar = preferidas.map(() => 1);
    let total = 1, sumo = true;
    while (sumo) {
      sumo = false;
      for (let i = 0; i < preferidas.length; i++) {
        const nuevo = (total / tomar[i]) * (tomar[i] + 1);
        if (tomar[i] < preferidas[i].length && nuevo <= LIMITE_ENUMERACION) { total = nuevo; tomar[i]++; sumo = true; }
      }
    }
    listas = preferidas.map((l, i) => l.slice(0, tomar[i]));
  }

  const todas: Combinacion[] = [];
  const elegidos: EleccionPorProducto['item'][] = new Array(cubiertos.length);
  const recorrer = (i: number) => {
    if (i === cubiertos.length) {
      // «Va incluido» solo vale si el proveedor también vende, en esta misma combinación, algún producto con precio (el que lo contiene).
      if (incluidosSinSuProducto(elegidos).length === 0) todas.push(armarCombinacion(cubiertos, elegidos, cotizaciones));
      return;
    }
    for (const c of listas[i]) { elegidos[i] = c; recorrer(i + 1); }
  };
  recorrer(0);

  // Orden: primero las que cumplen mejor, y dentro, la más barata.
  todas.sort((a, b) => tierCumple(a.peorCumple) - tierCumple(b.peorCumple) || a.costoTotal - b.costoTotal);
  const masBarata = todas.length ? Math.min(...todas.map(c => c.costoTotal)) : 0;
  for (const c of todas) { c.diferenciaVsMasBarata = c.costoTotal - masBarata; c.diferenciaPctVsMasBarata = masBarata > 0 ? Math.round(((c.costoTotal - masBarata) / masBarata) * 1000) / 10 : null; }

  await etiquetarConClasicos(negocioId, todas);
  // Las recomendadas salen de TODAS las combinaciones; la lista que viaja a la pantalla se recorta, pero siempre incluye las recomendadas.
  const recomendadas = recomendarCombinaciones(todas);
  const claves = new Set(recomendadas.map(r => r.comb.clave));
  const lista = [...todas.slice(0, LIMITE_DEVUELTAS), ...todas.slice(LIMITE_DEVUELTAS).filter(c => claves.has(c.clave))];
  return { combinaciones: lista, totalPosibles, truncado: truncado || todas.length > LIMITE_DEVUELTAS, productosSinOferta: sinOferta, productosCubiertos: cubiertos.length, recomendadas };
}

/** Marca cuál(es) de los 4 escenarios clásicos (más rápido, mínimo precio, mínimos viajes, equilibrado) coincide con cada combinación. */
async function etiquetarConClasicos(negocioId: number, combs: Combinacion[]): Promise<void> {
  const clasicos = await calcularEscenarios(negocioId).catch(() => [] as Escenario[]);
  for (const e of clasicos) {
    const firma = e.detalle.porProducto.filter(d => d.proveedor).map(d => `${d.productoId}:${d.proveedor}:${d.precioUnitario}`).sort().join('|');
    for (const c of combs) if (c.items.map(x => `${x.productoId}:${x.proveedor}:${x.precioUnitario}`).sort().join('|') === firma && !c.etiquetas.includes(e.tipo)) c.etiquetas.push(e.tipo);
  }
}

/** El nombre del proveedor también vive dentro del detalle de la compra elegida (JSON): solo se reemplaza si ninguno de los dos necesita escapes de JSON. */
export async function renombrarEnCompraElegida(negocioId: number, antes: string, ahora: string): Promise<void> {
  if (!antes || antes === ahora || /["\\\u0000-\u001f]/.test(antes + ahora)) return;
  await pool.query(`UPDATE compras_escenario SET detalle_json = REPLACE(detalle_json, ?, ?) WHERE negocio_id = ?`, [antes, ahora, negocioId]).catch(() => {});
}

/** "232:50|233:62" → { 232: 50, 233: 62 } (la clave de una combinación es producto:cotización por cada producto). */
export function seleccionDesdeClave(clave: string | null | undefined): Record<number, number> {
  const out: Record<number, number> = {};
  for (const par of String(clave || '').split('|')) {
    const [p, c] = par.split(':').map(Number);
    if (Number.isInteger(p) && Number.isInteger(c)) out[p] = c;
  }
  return out;
}

export interface EvaluacionSeleccion {
  /** La compra armada con lo elegido (null si no hay nada elegido todavía). */
  combinacion: Combinacion | null;
  /** Productos que todavía no tienen proveedor elegido. */
  faltan: Array<{ productoId: number; descripcion: string }>;
  /** Productos que ninguna cotización cubre (no se pueden elegir). */
  sinOferta: Array<{ productoId: number; descripcion: string }>;
  /** Elecciones que no valen (la cotización ya no cubre ese producto, o «va incluido» sin comprar también el producto que lo contiene). */
  errores: string[];
}

/** Arma la compra que el usuario va eligiendo producto por producto en la matriz («este producto a ROMCO, aquel a Barcepan», o «todo a un
 *  proveedor»). Es la misma cuenta de siempre (armarCombinacion): mercadería, un viaje por proveedor, plazo y avisos. */
export async function evaluarSeleccion(negocioId: number, seleccion: Record<number, number>): Promise<EvaluacionSeleccion> {
  const productos = (await listarProductosCompra(negocioId)).filter(p => !esSubestadoFuera(p.subestado));
  const cotizaciones = await listarCotizaciones(negocioId);
  const candidatos = elegirCandidatos(productos, cotizaciones, true);
  const sinOferta = productos.filter(p => (candidatos.get(p.id) || []).length === 0).map(p => ({ productoId: p.id, descripcion: p.descripcion }));
  const errores: string[] = [];
  const elegidosProd: ProductoCompra[] = []; const elegidos: EleccionPorProducto['item'][] = [];
  const faltan: Array<{ productoId: number; descripcion: string }> = [];
  for (const p of productos) {
    const cotId = seleccion[p.id];
    if (cotId == null) { if ((candidatos.get(p.id) || []).length > 0) faltan.push({ productoId: p.id, descripcion: p.descripcion }); continue; }
    const cand = (candidatos.get(p.id) || []).find(x => x.cotizacionId === cotId);
    if (!cand) { errores.push(`La cotización #${cotId} ya no cubre «${p.descripcion.slice(0, 50)}».`); continue; }
    elegidosProd.push(p); elegidos.push(cand);
  }
  for (const e of incluidosSinSuProducto(elegidos)) {
    const p = elegidosProd[elegidos.indexOf(e)];
    errores.push(`«${p.descripcion.slice(0, 50)}» va incluido en el precio de otro producto de ${e.proveedor}: para elegirlo, ese otro producto también tiene que comprarse a ${e.proveedor}.`);
  }
  if (elegidos.length === 0 || errores.length > 0) return { combinacion: null, faltan, sinOferta, errores };
  const comb = armarCombinacion(elegidosProd, elegidos, cotizaciones);
  await etiquetarConClasicos(negocioId, [comb]);
  return { combinacion: comb, faltan, sinOferta, errores };
}

/** Elige la compra armada a mano. Puede ser PARCIAL (pedido 06-nov-2026: adelantar la compra de unos productos y marcar el resto después):
 *  los productos sin proveedor elegido simplemente quedan fuera. Salvo que coincida con «Más rápido», pide una justificación (§8.10.4).
 *  Las decisiones por producto ya tomadas (aprobado/rechazado) se conservan para los productos cuya cotización no cambió. */
export async function elegirSeleccion(
  negocioId: number, seleccion: Record<number, number>, justificacion: string | null, actorId: number, actorNombre: string | null,
): Promise<void> {
  const ev = await evaluarSeleccion(negocioId, seleccion);
  if (ev.errores.length) throw new Error(ev.errores[0]);
  if (!ev.combinacion) throw new Error('Elige al menos un producto con su proveedor.');
  let anterior: Record<number, number> = {};
  try {
    const [rows] = await pool.query(`SELECT detalle_json FROM compras_escenario WHERE negocio_id = ? AND elegido = 1 ORDER BY generado_at DESC LIMIT 1`, [negocioId]) as any;
    const dj = (rows as any[])[0]?.detalle_json;
    anterior = seleccionDesdeClave((typeof dj === 'string' ? JSON.parse(dj) : dj)?.clave);
  } catch { /* sin selección previa legible */ }
  const iguales = ev.combinacion.items.filter(i => anterior[i.productoId] === i.cotizacionId).map(i => i.productoId);
  await guardarCombinacionElegida(negocioId, ev.combinacion, justificacion, actorId, actorNombre, iguales);
}


function armarCombinacion(productos: ProductoCompra[], elegidos: EleccionPorProducto['item'][], cotizaciones: Array<{ id: number; proveedorRut: string | null }> = []): Combinacion {
  const items: ItemCombinacion[] = productos.map((p, i) => {
    const e = elegidos[i];
    return {
      productoId: p.id, descripcion: p.descripcion, cotizacionId: e.cotizacionId, proveedor: e.proveedor, cumple: e.cumple, detalleDesviacion: e.detalleDesviacion ?? null,
      moneda: e.moneda, tipoCambioUsado: e.tipoCambioUsado, precioUnitario: e.precioUnitario, cantidad: p.cantidad, subtotal: (e.precioUnitario || 0) * (p.cantidad || 1),
      plazoEntregaDias: e.plazoEntregaDias, incluyeFlete: e.incluyeFlete, fleteMonto: e.fleteMonto, fleteElegido: e.fleteElegido ?? null, despachoModalidad: e.despachoModalidad ?? null,
      esServicio: !!p.esServicio,
    };
  });
  // Un flete contratado (servicio) es flete CIERTO: no suma a la mercadería, no genera «viaje» ni deja el flete «sin confirmar».
  const costoFleteContratado = items.filter(x => x.esServicio).reduce((s, x) => s + (x.subtotal || 0), 0);
  const hayFleteContratado = items.some(x => x.esServicio);
  const costoMercaderia = items.filter(x => !x.esServicio).reduce((s, x) => s + (x.subtotal || 0), 0);
  // Mismo criterio que armar(): el flete de cada cotización elegida (con su casilla) o, en las de antes, uno por proveedor.
  const fletes = fletesDeCompra(items);
  const fleteSinConfirmar = !hayFleteContratado && fletes.sinConfirmar;
  const costoLogistico = fletes.costo + costoFleteContratado;
  const proveedores = [...new Set(items.map(x => x.proveedor))];
  const dias = items.reduce((m, x) => Math.max(m, x.plazoEntregaDias ?? 0), 0);
  const sinPlazo = proveedores.filter(pv => items.filter(x => x.proveedor === pv).every(x => x.plazoEntregaDias == null));
  const peor = items.reduce<CumpleItem>((w, x) => (tierCumple(x.cumple) > tierCumple(w) ? x.cumple : w), 'CUMPLE');

  const avisos: string[] = [];
  if (fleteSinConfirmar) avisos.push('Hay proveedores que necesitan viaje y nadie cargó cuánto cuesta: el flete cuenta como $0 sin confirmar.');
  // QA 13-nov: el más barato elegía un proveedor con RUT inválido sin decir nada.
  const rutMalo = [...new Set(items.filter(x => { const rut = cotizaciones.find(c => c.id === x.cotizacionId)?.proveedorRut; return !!rut && !rutValido(rut); }).map(x => x.proveedor))];
  if (rutMalo.length) avisos.push(`RUT inválido en la cotización de: ${rutMalo.join(', ')} (revisa que sea el proveedor correcto antes de comprarle).`);
  if (sinPlazo.length) avisos.push(`Sin plazo de entrega declarado: ${sinPlazo.join(', ')} (los días de esta combinación pueden ser mayores).`);
  const ext = [...new Set(items.filter(x => x.moneda !== 'CLP').map(x => x.moneda))];
  if (ext.length) avisos.push(`Incluye precios en ${ext.join('/')} convertidos a pesos con el tipo de cambio de la cotización: es una importación (internación, flete y plazos aparte).`);
  if (proveedores.length > 1) avisos.push(`${proveedores.length} proveedores distintos: ${proveedores.length} compras y coordinaciones separadas.`);

  const clave = items.map(x => `${x.productoId}:${x.cotizacionId}`).join('|');
  return {
    clave, costoFleteContratado, costoMercaderia, costoLogistico, costoTotal: costoMercaderia + costoLogistico, diasEstimados: sinPlazo.length ? null : (dias || null), viajes: fletes.viajes,
    nProveedores: proveedores.length, proveedores, peorCumple: peor, fleteSinConfirmar, proveedoresSinPlazo: sinPlazo, items, etiquetas: [],
    diferenciaVsMasBarata: 0, diferenciaPctVsMasBarata: null, avisos,
    detalle: {
      clave, proveedoresInvolucrados: proveedores,
      porProducto: items.map(x => ({ productoId: x.productoId, descripcion: x.descripcion, proveedor: x.proveedor, precioUnitario: x.precioUnitario, cantidad: x.cantidad, subtotal: x.subtotal, plazoEntregaDias: x.plazoEntregaDias, incluyeFlete: x.incluyeFlete, fleteMonto: x.fleteMonto,
        cotizacionId: x.cotizacionId, fleteElegido: x.fleteElegido ?? null, despachoModalidad: x.despachoModalidad ?? null, esServicio: !!x.esServicio })),
    },
  };
}

/** Elige UNA combinación concreta (no solo uno de los 4 escenarios clásicos). Pide justificación salvo que
 *  coincida con "Más rápido". Se guarda como tipo COMBINACION con el mismo formato de detalle, así que
 *  aprobaciones, importación y reparto la leen igual que a cualquier escenario. */
export async function elegirCombinacion(
  negocioId: number, clave: string, justificacion: string | null, actorId: number, actorNombre: string | null,
): Promise<void> {
  const { combinaciones } = await enumerarCombinaciones(negocioId);
  const c = combinaciones.find(x => x.clave === clave);
  if (!c) throw new Error('Esa combinación ya no existe (cambiaron las cotizaciones). Recarga y vuelve a elegir.');
  await guardarCombinacionElegida(negocioId, c, justificacion, actorId, actorNombre);
}

async function guardarCombinacionElegida(
  negocioId: number, c: Combinacion, justificacion: string | null, actorId: number, actorNombre: string | null, conservarLineas: number[] = [],
): Promise<void> {
  if (!c.etiquetas.includes('MAS_RAPIDO') && !justificacion?.trim()) throw new Error('Elegir una compra distinta de "Más rápido" requiere justificación (spec §8.10.4).');
  const ahora = ahoraChileSQL();
  await pool.query(`UPDATE compras_escenario SET elegido = 0 WHERE negocio_id = ?`, [negocioId]);
  await pool.query(
    `INSERT INTO compras_escenario (negocio_id, tipo, detalle_json, costo_total, dias_estimados, viajes_estimados, generado_at, elegido, elegido_justificacion, elegido_por, elegido_por_nombre, elegido_at)
     VALUES (?,?,?,?,?,?,?,1,?,?,?,?)`,
    [negocioId, 'COMBINACION', JSON.stringify(c.detalle), c.costoTotal, c.diasEstimados, c.viajes, ahora, justificacion || null, actorId, actorNombre, ahora],
  );
  await invalidarAprobacionesCompras(negocioId, 'Se eligió una combinación de compra distinta.', conservarLineas);
  await registrarEvento({
    tipo: 'COMPRAS_ESCENARIO_ELEGIDO', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se eligió una compra con ${c.proveedores.join(' + ')} (${fmtMonto(c.costoTotal)})${justificacion ? `: ${justificacion}` : ''}.`,
    metadata: { negocio_id: negocioId, tipo: 'COMBINACION', clave: c.clave, costoTotal: c.costoTotal },
  });
}

/** La clave de la combinación elegida hoy (null si lo elegido fue uno de los 4 escenarios clásicos o nada). */
export async function combinacionElegidaClave(negocioId: number): Promise<string | null> {
  const [rows] = await pool.query(`SELECT tipo, detalle_json FROM compras_escenario WHERE negocio_id = ? AND elegido = 1 ORDER BY generado_at DESC LIMIT 1`, [negocioId]) as any;
  const r = (rows as any[])[0];
  if (!r || r.tipo !== 'COMBINACION') return null;
  try { return JSON.parse(r.detalle_json)?.clave ?? null; } catch { return null; }
}

/** §8.10.4 — el encargado puede salirse del escenario sugerido, pero debe justificarlo. Recalcula
 *  los 4 escenarios en el momento (no depende de una fila ya persistida) y guarda SOLO el elegido —
 *  ese es el único escenario cuyo cálculo importa conservar en el tiempo. */
export async function elegirEscenario(
  negocioId: number, tipo: TipoEscenario, justificacion: string | null, actorId: number, actorNombre: string | null,
): Promise<void> {
  if (tipo !== 'MAS_RAPIDO' && !justificacion?.trim()) {
    throw new Error('Elegir un escenario distinto de "Más rápido" requiere justificación (spec §8.10.4).');
  }
  const escenarios = await calcularEscenarios(negocioId);
  const elegido = escenarios.find(e => e.tipo === tipo);
  if (!elegido) throw new Error('No hay un escenario calculado de ese tipo — carga cotizaciones primero.');

  const ahora = ahoraChileSQL();
  await pool.query(`UPDATE compras_escenario SET elegido = 0 WHERE negocio_id = ?`, [negocioId]);
  await pool.query(
    `INSERT INTO compras_escenario
       (negocio_id, tipo, detalle_json, costo_total, dias_estimados, viajes_estimados, generado_at,
        elegido, elegido_justificacion, elegido_por, elegido_por_nombre, elegido_at)
     VALUES (?,?,?,?,?,?,?,1,?,?,?,?)`,
    [negocioId, elegido.tipo, JSON.stringify(elegido.detalle), elegido.costoTotal, elegido.diasEstimados, elegido.viajesEstimados,
     ahora, justificacion || null, actorId, actorNombre, ahora],
  );

  // Cambiar el escenario elegido cambia lo que se va a comprar — invalida una aprobación previa (§10.5).
  await invalidarAprobacionesCompras(negocioId, 'Se eligió un escenario de compra distinto.');
  await registrarEvento({
    tipo: 'COMPRAS_ESCENARIO_ELEGIDO', licitacionCodigo: await licitacionDeNegocio(negocioId),
    actorId, actorNombre,
    mensaje: `Se eligió el escenario "${tipo}" (${fmtMonto(elegido.costoTotal)})${justificacion ? `: ${justificacion}` : ''}.`,
    metadata: { negocio_id: negocioId, tipo, costoTotal: elegido.costoTotal },
  });
}

/** Qué escenario está elegido HOY (si alguno) — para que la pantalla pinte "Elegido" en la tarjeta
 *  correcta. Devuelve también el costo GUARDADO en ese momento (no el recalculado ahora): sin esto,
 *  la pantalla solo comparaba por `tipo` — si después se registra una cotización nueva y
 *  `calcularEscenarios` recalcula un total DISTINTO para ese mismo tipo, la tarjeta seguía
 *  mostrando "Elegido" sobre el número nuevo aunque nadie hubiera vuelto a confirmar ese monto (bug
 *  real, 11-sep-2026: "Mínimo precio" pasó de $34.662.844 a $20.529.164 al agregar una cotización
 *  de Tecnomaq, y el badge "Elegido" se quedó pegado al tipo sin avisar que el monto ya no era el
 *  guardado). El llamador compara este costo contra el recalculado para saber si sigue vigente. */
export async function escenarioElegidoTipo(negocioId: number): Promise<{ tipo: TipoEscenario; costoTotal: number } | null> {
  const [rows] = await pool.query(
    `SELECT tipo, costo_total FROM compras_escenario WHERE negocio_id = ? AND elegido = 1 ORDER BY generado_at DESC LIMIT 1`,
    [negocioId],
  ) as any;
  const r = (rows as any[])[0];
  return r ? { tipo: r.tipo, costoTotal: Number(r.costo_total) } : null;
}

/** Marca que deja la lectura cuando los precios YA están en neto (la homologación la usa para pasar los precios por producto a neto). */
export const MARCA_IVA_NETO = 'se guardaron en neto (÷ 1,19)';
/** Aviso cuando el documento no dice si sus precios son netos o con IVA: se tomaron como NETOS y hay un botón para corregirlo. */
export const AVISO_IVA_SIN_CONFIRMAR = 'IVA sin confirmar:';

/**
 * «Los precios de esta cotización incluyen IVA»: los pasa a NETO (÷ 1,19) después de leída — precio de la cotización, precio base y total
 * de cada producto y adicionales. Solo pesos y solo una vez (la marca queda en las notas). Caso: cotización a mano en una hoja con
 * precios con IVA, que el sistema tomó como netos (el documento no decía nada). Invalida las aprobaciones, como cualquier edición de precios.
 */
export async function convertirCotizacionANeto(negocioId: number, cotizacionId: number, actorId: number, actorNombre: string | null): Promise<{ productos: number }> {
  const [rows] = await pool.query(`SELECT proveedor_nombre, moneda, notas FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]) as any;
  const c = (rows as any[])[0];
  if (!c) throw new Error('Cotización no encontrada.');
  if ((c.moneda || 'CLP') !== 'CLP') throw new Error('Solo se convierte el IVA de cotizaciones en pesos.');
  if (String(c.notas || '').includes(MARCA_IVA_NETO)) throw new Error('Esta cotización ya está en neto.');
  const div = (col: string) => `${col} = IF(${col} IS NULL, NULL, ROUND(${col} / 1.19))`;
  await pool.query(`UPDATE compras_cotizacion SET ${['precio_unitario', 'precio_total', 'precio_unitario_clp', 'precio_total_clp', 'precio_unitario_bruto'].map(div).join(', ')} WHERE id = ?`, [cotizacionId]);
  await pool.query(`UPDATE compras_cotizacion_item SET ${['precio_unitario', 'precio_base'].map(div).join(', ')} WHERE cotizacion_id = ?`, [cotizacionId]);
  await pool.query(`UPDATE compras_cotizacion_adicional SET ${div('precio_unitario')} WHERE cotizacion_id = ?`, [cotizacionId]).catch(() => {});
  await recalcularPreciosDeCotizacion(cotizacionId);   // vuelve a sumar los adicionales ya en neto
  const notas = [
    ...String(c.notas || '').split(' · ').filter(t => t && !t.startsWith(AVISO_IVA_SIN_CONFIRMAR)),
    `Los precios incluían IVA (confirmado por ${actorNombre || 'el equipo'}); ${MARCA_IVA_NETO}.`,
  ].join(' · ');
  await pool.query(`UPDATE compras_cotizacion SET notas = ? WHERE id = ?`, [notas, cotizacionId]);
  await invalidarAprobacionesCompras(negocioId, 'Se corrigió el IVA de una cotización: cambia el costo.');
  const [[n]]: any = await pool.query(`SELECT COUNT(*) n FROM compras_cotizacion_item WHERE cotizacion_id = ?`, [cotizacionId]);
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_IVA_A_NETO', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se pasaron a neto (÷ 1,19) los precios de la cotización de "${c.proveedor_nombre}": venían con IVA incluido.`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId },
  });
  return { productos: Number(n?.n || 0) };
}

/** Respuesta a «¿los precios de esta cotización son netos o con IVA?» (solo cuando el documento no lo decía). «neto» solo confirma; «con_iva» los pasa a neto. */
export async function confirmarIvaCotizacion(negocioId: number, cotizacionId: number, modo: 'neto' | 'con_iva', actorId: number, actorNombre: string | null): Promise<{ productos: number }> {
  if (modo === 'con_iva') return convertirCotizacionANeto(negocioId, cotizacionId, actorId, actorNombre);
  const [rows] = await pool.query(`SELECT notas FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]) as any;
  const c = (rows as any[])[0];
  if (!c) throw new Error('Cotización no encontrada.');
  const notas = [
    ...String(c.notas || '').split(' · ').filter(t => t && !t.startsWith(AVISO_IVA_SIN_CONFIRMAR)),
    `Precios confirmados como NETOS por ${actorNombre || 'el equipo'}.`,
  ].join(' · ');
  await pool.query(`UPDATE compras_cotizacion SET notas = ? WHERE id = ?`, [notas, cotizacionId]);
  return { productos: 0 };
}

/**
 * Respuesta a «esta cotización trae dólares, ¿los paso a pesos?». Entera en dólares: «pesos» le pone el dólar del día y la empareja (cambiarTipoCambio).
 * Si mezcla dólares y pesos, convierte SOLO esas líneas al
 * dólar del día y les pone precio a sus productos; «dejar» las deja en dólares, sin precio en pesos (no compiten), y se puede cambiar de opinión.
 */
export async function confirmarDolaresCotizacion(negocioId: number, cotizacionId: number, modo: 'pesos' | 'dejar', actorId: number, actorNombre: string | null): Promise<{ productos: number; tipoCambio: number | null }> {
  const [rows] = await pool.query(`SELECT proveedor_nombre, notas, descripcion_libre, moneda, tipo_cambio_usado FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]) as any;
  const c = (rows as any[])[0];
  if (!c) throw new Error('Cotización no encontrada.');
  const entera = dolaresPorConfirmar({ moneda: c.moneda, tipoCambioUsado: c.tipo_cambio_usado });
  const lineas = lineasEnDolares(c.descripcion_libre).length;
  if (!entera && !lineas) throw new Error('Esta cotización ya no tiene líneas en dólares por confirmar.');
  const quien = actorNombre || 'el equipo';
  const tc = modo === 'pesos' ? await obtenerTipoCambio('USD') : null;
  if (modo === 'pesos' && !tc) throw new Error('No se pudo obtener el dólar de hoy. Inténtalo de nuevo en unos minutos.');
  if (entera && tc) return { productos: await cambiarTipoCambio(negocioId, cotizacionId, tc.valor, actorId, actorNombre), tipoCambio: tc.valor };
  const notas = [
    ...String(c.notas || '').split(' · ').filter(t => t && !t.startsWith(MARCA_DOLARES_SIN_PASAR)),
    tc ? `${lineas} línea(s) en dólares pasadas a pesos a $${tc.valor.toLocaleString('es-CL')} por dólar (confirmado por ${quien}).` : `${MARCA_DOLARES_SIN_PASAR} lo decidió ${quien}.`,
  ].join(' · ');
  // El texto que se leyó va en la condición: dos clics seguidos no convierten dos veces.
  const [upd] = await pool.query(`UPDATE compras_cotizacion SET descripcion_libre = ?, notas = ? WHERE id = ? AND descripcion_libre = ?`,
    [tc ? pasarTextoAPesos(c.descripcion_libre, tc.valor) : c.descripcion_libre, notas, cotizacionId, c.descripcion_libre]) as any;
  if (!upd.affectedRows) throw new Error('La cotización cambió mientras respondías. Vuelve a intentarlo.');
  const productos = await resolverProductosEnDolares(cotizacionId, tc?.valor ?? null, quien);
  if (tc) {
    await recalcularPreciosDeCotizacion(cotizacionId);
    await cargarFleteAProductos(cotizacionId).catch(() => {});   // el flete se reparte de nuevo: ahora hay más productos con precio
    await invalidarAprobacionesCompras(negocioId, 'Se pasaron a pesos las líneas en dólares de una cotización: cambia el costo.');
    auditarCotizacionEnSegundoPlano(negocioId, cotizacionId, { id: actorId, nombre: actorNombre });
    programarPareoGlobal(negocioId);   // esas líneas no habían entrado al reparto: no tenían precio en pesos
  }
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_DOLARES', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: tc ? `Se pasaron a pesos (dólar a $${tc.valor.toLocaleString('es-CL')}) ${lineas} línea(s) de la cotización de "${c.proveedor_nombre}".`
      : `Se decidió no pasar a pesos ${entera ? '' : `${lineas} línea(s) en dólares de `}la cotización${entera ? ' en dólares' : ''} de "${c.proveedor_nombre}".`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, modo, tipo_cambio: tc?.valor ?? null },
  });
  return { productos, tipoCambio: tc?.valor ?? null };
}

/** Marca o desmarca el flete aparte de una cotización. Si está en la compra elegida, esa compra se actualiza al tiro (su flete y su total) y
 *  hay que volver a aprobarla. Con la compra ya aprobada pide confirmarlo antes: devuelve `requiereConfirmar` sin cambiar nada. */
export async function elegirFleteDeCotizacion(
  negocioId: number, cotizacionId: number, elegido: boolean, confirmado: boolean, actorId: number, actorNombre: string | null,
): Promise<{ requiereConfirmar: boolean }> {
  const [rows] = await pool.query(`SELECT proveedor_nombre, flete_monto, flete_elegido FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]) as any;
  const c = (rows as any[])[0];
  if (!c) throw new Error('Cotización no encontrada.');
  if (c.flete_elegido == null || !(Number(c.flete_monto) > 0)) throw new Error('Esta cotización no tiene un flete aparte para elegir.');
  if (!!Number(c.flete_elegido) === elegido) return { requiereConfirmar: false };

  const [escRows] = await pool.query(`SELECT id, detalle_json FROM compras_escenario WHERE negocio_id = ? AND elegido = 1 ORDER BY generado_at DESC LIMIT 1`, [negocioId]) as any;
  const esc = (escRows as any[])[0];
  const detalle: DetalleEscenario | null = esc ? (typeof esc.detalle_json === 'string' ? JSON.parse(esc.detalle_json) : esc.detalle_json) : null;
  const enLaCompra = !!detalle?.porProducto?.some(x => x.cotizacionId === cotizacionId && x.fleteElegido != null);
  if (enLaCompra && !confirmado) {
    const [apr] = await pool.query(`SELECT 1 FROM compras_aprobacion WHERE negocio_id = ? AND estado LIKE 'APROBADA%' LIMIT 1`, [negocioId]) as any;
    if ((apr as any[]).length) return { requiereConfirmar: true };
  }

  await pool.query(`UPDATE compras_cotizacion SET flete_elegido = ? WHERE id = ?`, [elegido ? 1 : 0, cotizacionId]);
  if (enLaCompra) {
    const r = cambiarFleteEnDetalle(detalle!.porProducto, cotizacionId, elegido);
    await pool.query(`UPDATE compras_escenario SET detalle_json = ?, costo_total = costo_total + ?, viajes_estimados = ? WHERE id = ?`,
      [JSON.stringify({ ...detalle, porProducto: r.porProducto }), r.diferencia, r.viajes, esc.id]);
    await invalidarAprobacionesCompras(negocioId, `Se ${elegido ? 'agregó' : 'quitó'} el flete de "${c.proveedor_nombre}" en la compra.`);
  }
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_EDITADA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `${elegido ? 'Marcó' : 'Desmarcó'} el flete (${fmtMonto(Number(c.flete_monto))}) de la cotización de "${c.proveedor_nombre}".`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, flete_elegido: elegido, flete_monto: Number(c.flete_monto) },
  });
  return { requiereConfirmar: false };
}

/** «Quitar el flete» de una cotización en un clic: borra el monto y la condición de flete (queda como si el documento no dijera nada).
 *  Antes había que entrar a «Editar datos» y cambiar la condición de flete. Invalida las aprobaciones: cambia el costo. */
export async function quitarFleteDeCotizacion(negocioId: number, cotizacionId: number, actorId: number, actorNombre: string | null): Promise<void> {
  const [rows] = await pool.query(`SELECT proveedor_nombre, flete_monto FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cotizacionId, negocioId]) as any;
  const c = (rows as any[])[0];
  if (!c) throw new Error('Cotización no encontrada.');
  await pool.query(`UPDATE compras_cotizacion SET flete_monto = NULL, incluye_flete = NULL WHERE id = ?`, [cotizacionId]);
  await pool.query(`UPDATE compras_cotizacion SET flete_condicion = NULL WHERE id = ?`, [cotizacionId]).catch(() => {});   // sin la migration-141 no existe la columna
  // El flete también va repartido en el precio de los productos: sin esto, «Quitar» dejaba la plata sumada.
  await pool.query(`DELETE FROM compras_cotizacion_adicional WHERE cotizacion_id = ? AND concepto = ?`, [cotizacionId, CONCEPTO_DESPACHO]);
  await recalcularPreciosDeCotizacion(cotizacionId);
  await invalidarAprobacionesCompras(negocioId, 'Se quitó el flete de una cotización: cambia el costo.');
  await registrarEvento({
    tipo: 'COMPRAS_COTIZACION_FLETE_QUITADO', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se quitó el flete${c.flete_monto != null ? ` (${fmtMonto(Number(c.flete_monto))})` : ''} de la cotización de "${c.proveedor_nombre}".`,
    metadata: { negocio_id: negocioId, cotizacion_id: cotizacionId, flete_monto: c.flete_monto != null ? Number(c.flete_monto) : null },
  });
}
