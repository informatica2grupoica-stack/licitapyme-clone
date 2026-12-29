// app/lib/auditor-opciones.ts
// AUDITOR unificado de la licitación — capa de datos de la OPCIÓN (línea del costeo + producto +
// proveedor), sus respaldos (con historial), la lectura de las cotizaciones de Documentos con el Lector,
// el panel por línea con la verificación calculada por código y el ciclo firma → aprobación.
// Spec: docs/ESPECIFICACION_AUDITOR_v1.md §4 (opción), §5 (vías), §11 (firma y aprobación).
// Tablas: migration-131/132 (auditor_opcion, auditor_respaldo, auditor_extraccion, auditor_evento).
import { plegarElecciones } from '@/app/lib/auditor-eleccion';
import { fetchSeguro } from '@/app/lib/url-segura';
import pool from '@/app/lib/db';
import { codigoDocsDeNegocio } from '@/app/lib/tenant';
import { leerLineasOfertadas } from '@/app/lib/lineas-oferta';
import { porUnidadDePieza } from '@/app/lib/auditor-piezas';
import { descuentoGlobalDe, sugerenciasDeComplementos, sugerenciaDeOtraCotizacion, plegarComplementos, sumaPorUnidad, esPropiaEmpresa, proveedorQueFalta, nombreDelProveedor, type PiezaParaSumar, type ComplementoGuardado, type SugerenciaComplemento } from '@/app/lib/auditor-complementos-core';
import { ahoraChileSQL } from '@/app/lib/tz';
import { lineasDelCosteo, precioNetoUnitario, type LineaCosteo, type MargenProyecto } from '@/app/lib/auditor-compras-core';
import { MARGEN_VENTA_DEFECTO, type EstadoCosteoEditor } from '@/app/lib/costeo-editor';
import { compartirEnVuelo } from '@/app/lib/en-vuelo';
import { textoErrorIA } from '@/app/lib/ia-mensaje';
import { lecturasVigentes } from '@/app/lib/auditor-lectura-vigente';
import { leerYGuardarDocumento, leerYGuardarPaginaWeb, extraccionPorId, extraccionesPorIds, tiposCambioDeLaLectura, type ExtraccionGuardada, type SalidaLector } from '@/app/lib/auditor-lector';
import { aplicarTabla, corregirAMano, cuentasDeLaLectura, type CuentasLectura, type FilaCorregida } from '@/app/lib/auditor-lector-tabla';
import { leerTablaCotizacion } from '@/app/lib/cotizacion-cuentas';
import { visitarLinks, normalizarUrl, buscarFichasEnPagina, urlPublicaSegura, type EnlaceFicha } from '@/app/lib/auditor-compras-captura';
import { esLinkDeProducto } from '@/app/lib/costeo-comparativo';
import { createHash } from 'node:crypto';
import { mensajesUnificadosPorProveedor, type MensajeProveedor } from '@/app/lib/auditor-proveedor';
import {
  contarRequisitosPorLinea, leerInforme, claveReqLinea, conLoQuePiden, ultimasVerificaciones, habilitacionesYDeclaraciones, estadoTecnicoDe,
} from '@/app/lib/auditor-tecnico-v2';
import { corridasVigentesV3, confirmacionesTecnicas, respaldosDeCeldas, agregarRespaldoCelda, type RespaldoCelda, estadoTecnicoV3, verificarLineaV3, confirmarCelda, ultimasSegundasPasadasV3, segundaPasadaRojosV3, type ResumenCorridaV3 } from '@/app/lib/auditor-comparador-v3';
import type { ResultadoTecnico } from '@/app/lib/auditor-tecnico-v2-core';
import { ultimosMercados, opcionesConJustificacion, verificarMercadoOpcion, justificarAhorro } from '@/app/lib/auditor-mercado';
import { evaluarMercado, aplicarEvaluacion, type ReferenciaMercado, type ReferenciaDescartada, type CompetidorMP, type FuenteComparador } from '@/app/lib/auditor-mercado-core';
import type { PrecioMercadoPublico } from '@/app/lib/auditor-compras-core';
import { seAsignaSola, sugerirLineas, type SugerenciaLinea } from '@/app/lib/auditor-sugerir-linea';
import { clasificarConjunto } from '@/app/lib/auditor-conjunto';
import { registrarActividad } from '@/app/lib/actividad';
import { ultimasCostoIA, verificarCostoIAOpcion } from '@/app/lib/auditor-costo-ia';
import type { AyudaCosto } from '@/app/lib/auditor-costo-ia-core';
import { estadosDeLineas, lineasQueExigenViaCompleta, listarCostosAsociados, totalCostosAsociados, type CostoAsociadoDTO } from '@/app/lib/auditor-lineas';
import {
  cotizacionDeFicha, plazoExcedido, normalizarProductos, normalizarExtraccion, conPrecioLeido, precioDelDocumento, emparejarProductos, puntuar, esDeOtroItem, coincidenciaIdentidad, mismoProductoDelProveedor, modelosParecidos, emparejarProductoReleido, verificarOpcion, margenProyectoConOpciones, evaluarAvance, type ResultadoAvance, esLinkDeArchivo, fichaCitaElModeloEnElNombre, destinoDeFicha,
  type ProductoNormalizado, type ResultadoVerificacion, type Emparejamiento,
  soloAvisar,
} from '@/app/lib/auditor-opciones-core';
import { nombreMoneda } from '@/app/lib/moneda-texto';

export type EstadoOpcion = 'tanteo' | 'formalizada' | 'verificada' | 'definitiva' | 'en_aprobacion' | 'aprobada' | 'descartada';
export interface Actor { id: number; nombre: string }

export interface RespaldoDTO {
  id: number; tipo: string; documentoUrl: string | null; documentoNombre: string | null; url: string | null;
  precioDeclarado: number | null; precioIva: string; vigente: boolean; sostieneCosto: boolean;
  cargadoAt: string; cargadoPorNombre: string | null; extraccionId: number | null; productoIdx: number | null;
  /** Ficha en texto: captura de dónde se copió (null = no es de texto o es anterior a la regla del 28-oct-2026). */
  origenImagen?: string | null;
}
export interface OpcionDTO {
  id: number; filaId: string; marca: string | null; modelo: string | null; version: string | null; sku: string | null;
  proveedorRazonSocial: string | null; proveedorRut: string | null;
  via: 'liviana' | 'completa'; estado: EstadoOpcion; motivoDescarte: string | null;
  firmadaPorNombre: string | null; firmadaAt: string | null; aprobadaPorNombre: string | null; creadoAt: string;
  respaldos: RespaldoDTO[];
  producto: ProductoNormalizado | null;
  /** El plazo que ofrece pasa el máximo de las bases (texto para mostrar): la ficha puede cumplir y la cotización quedar fuera igual. */
  plazoExcedido?: string | null;
  verificacion: ResultadoVerificacion | null;
  /** Lo que el Lector extrajo del proveedor y del documento que sostiene el costo (para el mensaje y OBUMA). */
  proveedorDatos: SalidaLector['proveedor'] | null;
  documentoInfo: { numero: string | null; fechaEmision: string | null; tipo: string | null } | null;
  /** Capturas fechadas de los links de la opción (la más reciente primero) y estado de la última del respaldo que sostiene el costo. */
  capturas: CapturaDTO[];
  estadoLink: string | null;
  /** Verificación técnica (Prompt 4 v2.0) de la opción, calculada por código sobre la última corrida. */
  tecnico: TecnicoDTO;
  /** Mercado (Prompt 5 V9/V10/V10-b/V10-c): referencias del MISMO producto, competidor y mercado público. null = todavía no se buscó. */
  mercado: MercadoDTO | null;
  costoIA: CostoIADTO | null;
  /** Precio y/o IVA que una persona corrigió a mano (con su motivo): rige por sobre lo que leyó el Lector. */
  correccionCosto: CorreccionCosto | null;
  /** La cotización trae un descuento global: `aplicado` null = todavía nadie decidió (el precio va sin descontar). */
  descuentoGlobal?: { pct: number; confirmado: boolean; aplicado: boolean | null; precioSinDescuento: number; por: string } | null;
  /** Foto que una persona subió para NUESTRA ficha técnica (manda sobre la del costeo y la extraída). */
  fotoFicha?: FotoFicha | null;
  /** Productos y cargos de la MISMA cotización que se suman al costo por unidad (accesorios, instalación, envío). producto.precio ya los incluye; precioBase es el del producto solo. */
  complementos: ComplementoGuardado[];
  sugerenciasComplemento: SugerenciaComplemento[];
  /** Todo lo que se le puede sumar de una vez (otras opciones del ítem, lo demás de su cotización y lo cotizado que no va en ningún ítem). */
  piezas?: PiezaParaSumar[];
  precioBase: number | null;
}
export interface CorreccionCosto { precio: number | null; iva: 'incluido' | 'neto' | null; motivo: string; por: string; at: string; leido: { precio: number | null; iva: string; otraMoneda?: ProductoNormalizado['otraMoneda'] } }
/** Verificador de costo con IA (Prompt 5 v2.0): hallazgos con cita verificada (ya sumados a las alertas de la opción) y la ayuda de cinco campos. */
export interface CostoIADTO { creadoAt: string; error: string | null; ayuda: AyudaCosto | null; descartados: string[]; noPudeLeer: Array<{ que: string; donde: string }>; alertas: number }
export interface MercadoDTO {
  creadoAt: string; consulta: string; error: string | null;
  referencias: ReferenciaMercado[]; descartadas: ReferenciaDescartada[]; competidor: CompetidorMP | null; mercadoPublico: PrecioMercadoPublico | null;
  comparador: FuenteComparador[]; medianaReferencias: number | null; dispersionActiva: boolean; ahorroMaximoPct: number | null; justificada: boolean;
}
export interface TecnicoDTO {
  estado: ResultadoTecnico['estado'] | 'NO_CORRIDO' | 'SIN_REQUISITOS' | 'NO_APLICA';
  corridoAt: string | null; error: string | null; segundaPasadaAt: string | null; requisitosTotal: number;
  resultado: ResultadoTecnico | null;
  /** Por qué falló el último intento de volver a comparar, cuando se sigue mostrando la comparación buena anterior. */
  fallaRecomparar?: string | null;
  /** Documentos o imágenes que subió el asistente para complementar un requisito (n del requisito → respaldos). No cierran nada: los revisa el EM. */
  respaldosCelda?: Record<number, RespaldoCelda[]>;
  /** true = el resultado es de la comparación anterior (prompt v2.0), guardada antes del comparador v3.0: se muestra como historial. */
  legado?: boolean;
}
export interface CapturaDTO { id: number; respaldoId: number | null; url: string; estado: string; titulo: string | null; capturadoAt: string; hayImagen: boolean;
  /** La página decía «PRODUCTO AGOTADO» o su ficha estructurada marcaba OutOfStock/SoldOut. */
  agotado?: boolean }
export interface LineaAuditorDTO {
  filaId: string; item: number; lineaReal: number | null; repetida?: LineaCosteo['repetida']; detalle: string; unidad: string; cantidad: number | null;
  costeadoNeto: number | null; precioVentaUnitario: number | null; links: string[];
  opciones: OpcionDTO[]; opcionDefinitivaId: number | null;
  /** La cotización que una persona marcó para este ítem (elegir no es aprobar). */
  opcionElegidaId?: number | null;
  noOfertada: boolean; motivoNoOfertada: string | null;
  /** La criticidad heredada de las bases obliga a la vía completa (no se puede elegir la liviana). */
  exigeViaCompleta: boolean;
}
export interface DocumentoCotizacionDTO {
  documentoId: number; nombre: string; url: string; extraccionId: number | null; leido: boolean; error: string | null;
  /** «Volver a leer» falló después de esta lectura: se sigue mostrando la buena. */
  fallaRelectura?: string | null;
  /** Quién subió el archivo y cuándo (documentos_cache.usuario_id / created_at). */
  subidoPorNombre?: string | null; subidoAt?: string | null;
  proveedor: string | null; rut: string | null; fechaEmision: string | null; formalidad: string | null;
  /** El Lector había anotado como proveedor a la propia empresa (era el destinatario): se muestra vacío y se pide revisar quién cotiza. */
  proveedorPropio?: boolean;
  /** ¿Los productos leídos suman lo que dice el documento? (lo calcula el código, sin IA). */
  cuentas?: CuentasLectura | null;
  /** La cotización trae precios en otra moneda: si una persona ya decidió qué hacer con ellos y a qué valor se pasaron. */
  moneda?: { monedas: string[]; productos: number; estado: 'pendiente' | 'dejada' | 'pesos'; cambio: { valor: number; fecha: string } | null } | null;
  productos: Array<{ idx: number; nombre: string; tipo: string; marca: string; modelo: string; precio: number | null; iva: string;
    /** El precio como está escrito, en la moneda del documento, y esa moneda si aún no se pasa a pesos (`precio` = null). */
    precioDocumento: number | null; otraMoneda?: ProductoNormalizado['otraMoneda']; cantidad: number | null; esCargo: boolean; opcionId: number | null; filaId: string | null;
    /** Línea que la IA propone (confianza media) — un clic la acepta. */
    sugerencia?: { filaId: string; item: number; confianza: string; motivo: string } | null;
    /** La IA (o una persona) decidió que no corresponde a ninguna línea. */
    noCorresponde?: { motivo: string; por: string } | null;
    /** Se sumó como complemento de una opción (no es una opción propia ni queda «sin línea»). */
    complementoDe?: { opcionId: number; filaId: string; nombre: string } | null;
  }>;
}
export interface FichaSinAsignarDTO { documentoId: number; nombre: string; url: string; subidaAt: string | null; subidoPorNombre?: string | null; error: string | null }
export interface PanelAuditorDTO {
  lineas: LineaAuditorDTO[];
  documentos: DocumentoCotizacionDTO[];
  margen: MargenProyecto | null;
  mensajes: MensajeProveedor[];
  linksPendientes: Array<{ filaId: string; item: number; url: string }>;
  costosAsociados: CostoAsociadoDTO[];
  totalCostosAsociados: number;
  avance: ResultadoAvance;
  resumen: { lineas: number; conOpcion: number; definitivas: number; aprobadas: number; bloqueadas: number };
  sinCosteo: boolean;
  /** Última posición de precio calculada (la agrega el GET; no forma parte de armarPanelAuditor para no crear un ciclo de módulos). */
  posicion?: import('@/app/lib/auditor-posicion').PosicionGuardadaDTO | null;
  /** Presupuesto neto del organismo (lo agrega el GET; lo usa el resumen de la licitación). */
  presupuesto?: { neto: number | null; fuente: string } | null;
  /** Mensaje si el costeo aún no permite enviar a aprobar (lo agrega el GET). */
  bloqueoCosteo?: string | null;
  /** Fichas técnicas subidas (caja «Fichas técnicas») que hoy no respaldan ninguna opción: la pestaña Fichas técnicas las muestra para asignarlas. */
  fichasSinAsignar: FichaSinAsignarDTO[];
}

// ── Utilidades ───────────────────────────────────────────────────────────────────────────────────
const s = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (v == null ? null : Number(v));
const fechaS = (v: unknown) => (v ? (v instanceof Date ? (isNaN(v.getTime()) ? null : v.toISOString()) : String(v)) : null);

/** Complementos de cada opción (eventos `complemento`, plegados en orden: poner / quitar). */
async function complementosPorOpcion(negocioId: number): Promise<Map<number, ComplementoGuardado[]>> {
  const [rows] = await pool.query(`SELECT opcion_id, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'complemento' ORDER BY id`, [negocioId]) as any;
  const porOpcion = new Map<number, any[]>();
  for (const r of rows as any[]) {
    try { (porOpcion.get(r.opcion_id) || porOpcion.set(r.opcion_id, []).get(r.opcion_id)!).push(JSON.parse(r.detalle || '{}')); } catch { /* evento mal formado: se ignora */ }
  }
  return new Map([...porOpcion].map(([id, evs]) => [id, plegarComplementos(evs)]));
}

/** Empresas de la cuenta dueña del negocio (con las que se postula): sirven para reconocer cuando el Lector anota a la propia empresa como proveedor. */
export async function empresasPropias(negocioId: number): Promise<Array<{ rut: string | null; razon_social: string | null }>> {
  try {
    const [rows] = await pool.query(`SELECT e.rut, e.razon_social FROM empresas e JOIN negocios n ON n.cliente_id = e.cliente_id WHERE n.id = ?`, [negocioId]) as any;
    return rows as any[];
  } catch { return []; }
}

async function evento(negocioId: number, opcionId: number, tipo: string, emisor: string, detalle: string | null) {
  await pool.query(
    `INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [negocioId, opcionId, tipo, emisor, detalle, ahoraChileSQL()]).catch(e => console.warn('[auditor-opciones] evento:', String(e).slice(0, 120)));
}

/** Costeo guardado del negocio (mismo criterio que el Auditor de Compra manual; se lee aquí para no
 *  depender del módulo Compras). */
export async function cargarEstadoCosteo(negocioId: number): Promise<EstadoCosteoEditor | null> {
  const [rows] = await pool.query(`SELECT modalidad, datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  const row = (rows as any[])[0];
  if (!row) return null;
  try {
    const datos = typeof row.datos_json === 'string' ? JSON.parse(row.datos_json) : row.datos_json;
    // «¿A qué líneas vamos?» (selector arriba del negocio, tabla negocio_lineas_oferta) manda sobre la marca del costeo: caso real
    // 1414396-26-LP26 — el selector dice solo la línea 7 y el costeo traía las 17 marcadas, así que el Auditor mostraba las 17.
    // Sin decisión guardada (null) no se filtra nada. Solo LECTURA: el costeo guardado no cambia.
    const ofertadas = await leerLineasOfertadas(negocioId);
    const fuera = (g: any): boolean => {
      if (!ofertadas) return false;
      const num = g.linea ?? (g.filas || []).find((f: any) => f.lineaReal != null)?.lineaReal ?? null;
      return num != null && !ofertadas.includes(Number(num));
    };
    const grupos = (datos?.grupos || []).map((g: any) => ({ ...g, ofertamos: g.ofertamos !== false && !fuera(g) }));
    return { modalidad: row.modalidad, margenVenta: Number(datos?.margenVenta) || MARGEN_VENTA_DEFECTO, grupos };
  } catch { return null; }
}

/** Líneas del costeo que se auditan: las de productos que se ofertan (sin gastos extra de Compras). */
export function lineasAuditables(estado: EstadoCosteoEditor | null): LineaCosteo[] {
  if (!estado) return [];
  return lineasDelCosteo(estado).filter(l => !l.esGastoExtra && l.ofertamos && l.cantidad != null);
}

// ── Panel ────────────────────────────────────────────────────────────────────────────────────────
/** Igual que armarPanelAuditor, pero si ya se está armando el MISMO panel (la pantalla pide /auditor y /prepostulacion a la vez) comparte esa lectura. Solo para GET de pantalla. */
export const armarPanelAuditorCompartido = (negocioId: number, licitacionCodigo: string): Promise<PanelAuditorDTO> =>
  compartirEnVuelo(`panel:${negocioId}:${licitacionCodigo}`, () => armarPanelAuditor(negocioId, licitacionCodigo));

export async function armarPanelAuditor(negocioId: number, licitacionCodigo: string): Promise<PanelAuditorDTO> {
  const hoyISO = ahoraChileSQL().slice(0, 10);
  // Todas las lecturas son independientes: van EN PARALELO (la base es remota, ~155 ms por consulta: una a una el panel tardaba segundos).
  const estadoP = cargarEstadoCosteo(negocioId);
  const [estado, estadosLinea, verifTec, habTec, reqPorLinea, exigenCompleta, costosAsociados, mercados, justificadas, costosIA, opRes, reRes, caRes,
    correcciones, segundasPasadas, respaldosCeldas, verifLegado, hdLegado, docsRes, extsRes, decisiones, linksPendientes, complementos, propias, fotosFicha, origenesTexto, declaradas, descuentos, aprobadores, elecciones, informe] = await Promise.all([
    estadoP, estadosDeLineas(negocioId), corridasVigentesV3(negocioId), confirmacionesTecnicas(negocioId),
    estadoP.then(e => contarRequisitosPorLinea(negocioId, licitacionCodigo, lineasAuditables(e).map(l => ({ lineaReal: l.lineaReal, producto: nombreProductoDeLinea(l.detalle), repetida: l.repetida, cantidad: l.cantidad })))), lineasQueExigenViaCompleta(negocioId), listarCostosAsociados(negocioId),
    ultimosMercados(negocioId), opcionesConJustificacion(negocioId), ultimasCostoIA(negocioId),
    pool.query(`SELECT * FROM auditor_opcion WHERE negocio_id = ? ORDER BY id`, [negocioId]) as Promise<any>,
    pool.query(`SELECT * FROM auditor_respaldo WHERE negocio_id = ? ORDER BY id`, [negocioId]) as Promise<any>,
    pool.query(`SELECT id, opcion_id, respaldo_id, url, estado_link, titulo, capturado_at, (imagen IS NOT NULL) AS hay_imagen,
      (texto LIKE '%disponibilidad=OutOfStock%' OR texto LIKE '%disponibilidad=SoldOut%' OR texto LIKE '%PRODUCTO AGOTADO%') AS agotado
      FROM auditor_captura WHERE negocio_id = ? ORDER BY id DESC`, [negocioId]) as Promise<any>,
    correccionesDeCosto(negocioId), ultimasSegundasPasadasV3(negocioId), respaldosDeCeldas(negocioId), ultimasVerificaciones(negocioId, true), habilitacionesYDeclaraciones(negocioId),
    codigoDocsDeNegocio(negocioId, licitacionCodigo).then(cod => pool.query(`SELECT dc.id, dc.documento_nombre, dc.documento_url_local, dc.subcategoria, dc.created_at, u.nombre AS subido_por_nombre FROM documentos_cache dc
     LEFT JOIN usuarios u ON u.id = dc.usuario_id
     WHERE dc.licitacion_codigo = ? AND dc.subcategoria IN ('cotizaciones', 'fichas_tecnicas') AND dc.documento_url_local IS NOT NULL ORDER BY dc.created_at ASC`, [cod])) as Promise<any>,
    pool.query(`SELECT id, documento_url, error FROM auditor_extraccion WHERE negocio_id = ? AND documento_url IS NOT NULL ORDER BY id DESC`, [negocioId]) as Promise<any>,
    decisionesSinLinea(negocioId),
    estadoP.then(e => linksPendientesDelCosteo(negocioId, lineasAuditables(e))),
    complementosPorOpcion(negocioId), empresasPropias(negocioId), fotosFichaDeOpciones(negocioId), origenesFichaTexto(negocioId),
    // Opciones cuya marca o modelo escribió una persona: levantan el bloqueo de identidad (V1).
    (pool.query(`SELECT DISTINCT opcion_id FROM auditor_evento WHERE negocio_id = ? AND tipo = 'producto_corregido'`, [negocioId]) as Promise<any>).then(([r]) => new Set((r as any[]).map(x => x.opcion_id as number))),
    decisionesDeDescuento(negocioId),
    // Quién aprobó cada opción (lo escribe resolverAprobacion: «Aprobada por Nombre[: comentario]»).
    (pool.query(`SELECT opcion_id, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'aprobada' ORDER BY id`, [negocioId]) as Promise<any>)
      .then(([r]) => new Map((r as any[]).map(x => [x.opcion_id as number, /^Aprobada por ([^:]+)/.exec(String(x.detalle || ''))?.[1].trim() || null]))),
    (pool.query(`SELECT opcion_id, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'elegida' ORDER BY id`, [negocioId]) as Promise<any>)
      .then(([r]) => plegarElecciones((r as any[]).map(x => ({ opcionId: Number(x.opcion_id), detalle: x.detalle })))),
    leerInforme(licitacionCodigo, negocioId),
  ]);
  const [opRows] = opRes, [reRows] = reRes, [caRows] = caRes;
  const lineas = lineasAuditables(estado);
  const totalAsociados = totalCostosAsociados(costosAsociados);
  // Una línea NO OFERTADA sale del margen y de las verificaciones (sigue en el histórico).
  const lineasVivas = lineas.filter(l => !estadosLinea.get(l.id)?.noOfertada);

  const capturasPorOpcion = new Map<number, CapturaDTO[]>();
  for (const c of caRows as any[]) if (c.opcion_id != null)
    (capturasPorOpcion.get(c.opcion_id) || capturasPorOpcion.set(c.opcion_id, []).get(c.opcion_id)!).push({
      id: c.id, respaldoId: c.respaldo_id, url: c.url, estado: c.estado_link, titulo: s(c.titulo), capturadoAt: fechaS(c.capturado_at) || '', hayImagen: !!c.hay_imagen,
      agotado: !!Number(c.agotado) });
  const ultimaPorUrl = lecturasVigentes(extsRes[0] as any[]);
  const extIds = (reRows as any[]).map(r => r.extraccion_id).filter((x: any) => x != null);
  const cargadas = await extraccionesPorIds([...extIds, ...[...ultimaPorUrl.values()].filter(e => !e.error).map(e => e.id)]);
  const ext = new Map([...cargadas].map(([id, v]) => [id, v.data]));

  const respaldosPorOpcion = new Map<number, any[]>();
  for (const r of reRows as any[]) (respaldosPorOpcion.get(r.opcion_id) || respaldosPorOpcion.set(r.opcion_id, []).get(r.opcion_id)!).push(r);

  // «extracción:producto» que ya es la opción de SU línea: no se ofrece como complemento de otra (1090-17-LE26: los 10 productos de un PDF salían como «también trae» del azadón).
  const conLineaPropia = new Set<string>();
  for (const o of opRows as any[]) if (o.estado !== 'descartada')
    for (const r of respaldosPorOpcion.get(o.id) || []) if (r.vigente && r.tipo !== 'ficha_tecnica' && r.extraccion_id != null && r.producto_idx != null) conLineaPropia.add(`${r.extraccion_id}:${r.producto_idx}`);
  // El flete de una cotización se cobra UNA vez: si ya está sumado a una de sus opciones, no se ofrece en las otras.
  const envioSumadoEn = new Map<number, number>();
  for (const o of opRows as any[]) if (o.estado !== 'descartada' && complementos.get(o.id)?.some(c => c.clave === 'e:envio'))
    for (const r of respaldosPorOpcion.get(o.id) || []) if (r.vigente && r.tipo !== 'ficha_tecnica' && r.extraccion_id != null) envioSumadoEn.set(r.extraccion_id, o.id);
  const opcionesPorFila = new Map<string, OpcionDTO[]>();
  // «extracción:producto» de cada producto que se sumó como complemento de una opción: en su cotización ya no cuenta como «sin línea».
  const usadosComoComplemento = new Map<string, { opcionId: number; filaId: string; nombre: string }>();
  for (const o of opRows as any[]) {
    const linea = lineas.find(l => l.id === o.fila_id);
    const respaldosRaw = respaldosPorOpcion.get(o.id) || [];
    const respaldos: RespaldoDTO[] = respaldosRaw.map(r => ({
      id: r.id, tipo: r.tipo, documentoUrl: s(r.documento_url), documentoNombre: s(r.documento_nombre), url: s(r.url),
      precioDeclarado: num(r.precio_declarado), precioIva: r.precio_iva, vigente: !!r.vigente, sostieneCosto: !!r.sostiene_costo,
      cargadoAt: fechaS(r.cargado_at) || '', cargadoPorNombre: s(r.cargado_por_nombre), extraccionId: r.extraccion_id, productoIdx: r.producto_idx,
      origenImagen: r.tipo === 'ficha_tecnica' && r.documento_url ? origenesTexto.get(String(r.documento_url))?.imagen ?? null : null,
    }));
    // El respaldo que sostiene el costo: el marcado; si no, el más reciente vigente.
    // Una ficha técnica NO sostiene un costo (no trae precio): solo cuenta como respaldo de costo lo que puede tenerlo.
    const vigentesDeCosto = respaldosRaw.filter(r => r.vigente && r.tipo !== 'ficha_tecnica').reverse();
    const sostiene = vigentesDeCosto.find(r => r.sostiene_costo) || vigentesDeCosto[0] || null;
    const data = sostiene?.extraccion_id != null ? ext.get(sostiene.extraccion_id) ?? null : null;
    const productoLeido = data && sostiene?.producto_idx != null ? normalizarExtraccion(data)[sostiene.producto_idx] ?? null : null;
    const correccionCosto = correcciones.get(o.id) ?? null;
    // Sin documento con precio (solo ficha, link caído u opción creada a mano): si la persona ingresó precio e IVA, ese precio rige como tanteo.
    const manualSinDocumento = !productoLeido && correccionCosto?.precio != null && correccionCosto.iva != null;
    let productoBase: ProductoNormalizado | null = manualSinDocumento ? productoManual(o, correccionCosto!) : productoLeido && correccionCosto
      // El precio puesto a mano va en pesos, aunque el documento esté en otra moneda (una proforma de importación sigue en la suya).
      ? { ...productoLeido, ...(correccionCosto.precio != null ? { precio: correccionCosto.precio, precioAmbiguo: false, ...(data?.salida.documento?.tipo === 'proforma_importacion' ? {} : { moneda: 'CLP', otraMoneda: undefined, conversion: undefined }) } : {}), ...(correccionCosto.iva ? { iva: correccionCosto.iva, ivaSupuesto: false } : {}) }
      : productoLeido;
    // Complementos (accesorios, instalación, envío de la MISMA cotización): se suman al precio por unidad. Salen del mismo documento, así que
    // comparten su IVA; el costo verificado, la comparación con el costeo y la firma usan el total.
    // Descuento global de la cotización: solo se ofrece sobre el precio del documento (uno corregido a mano manda) y rige si la persona lo aplicó.
    let descuentoGlobal: OpcionDTO['descuentoGlobal'] = null;
    const desc = data && sostiene?.tipo !== 'link_web' && correccionCosto?.precio == null && productoBase?.precio != null && !productoBase.esCargo ? descuentoGlobalDe(data) : null;
    if (desc && productoBase?.precio != null) {
      const dec = descuentos.get(o.id);
      const vale = dec && dec.extraccionId === sostiene!.extraccion_id ? dec : null;   // otra lectura del documento: se vuelve a preguntar
      descuentoGlobal = { ...desc, aplicado: vale ? vale.aplicar : null, precioSinDescuento: productoBase.precio, por: vale?.por ?? '' };
      if (vale?.aplicar) productoBase = { ...productoBase, precio: Math.round(productoBase.precio * (1 - desc.pct / 100)) };
    }
    const comps = (complementos.get(o.id) ?? []).map(c => descuentoGlobal?.aplicado && c.clave.startsWith('p:') ? { ...c, porUnidad: Math.round(c.porUnidad * (1 - descuentoGlobal!.pct / 100)) } : c);
    const producto: ProductoNormalizado | null = productoBase && productoBase.precio != null && comps.length
      ? { ...productoBase, precio: Math.round(productoBase.precio + sumaPorUnidad(comps)) }
      : productoBase;
    if (o.estado !== 'descartada') for (const c of comps) { const m = /^x:(\d+):(\d+)$/.exec(c.clave);   // producto de OTRA cotización sumado a esta opción
      if (m) usadosComoComplemento.set(`${m[1]}:${m[2]}`, { opcionId: o.id, filaId: o.fila_id, nombre: [o.marca, o.modelo].filter(Boolean).join(' ') || productoBase?.nombre || 'la opción' }); }
    if (sostiene?.extraccion_id != null && o.estado !== 'descartada') for (const c of comps) if (c.clave.startsWith('p:'))
      usadosComoComplemento.set(`${sostiene.extraccion_id}:${c.clave.slice(2)}`, { opcionId: o.id, filaId: o.fila_id, nombre: [o.marca, o.modelo].filter(Boolean).join(' ') || productoBase?.nombre || 'la opción' });
    // Pieza unida como opción (clave «o:<id>»): su producto ya está sumado, no se vuelve a ofrecer (se cobraba dos veces; 1274565-23-LE26).
    const yaUnidos = new Set<string>();
    if (o.estado !== 'descartada') for (const c of comps) { const m = /^o:(\d+)$/.exec(c.clave);
      for (const r of m ? respaldosPorOpcion.get(Number(m[1])) || [] : []) if (r.tipo !== 'ficha_tecnica' && r.extraccion_id != null && r.producto_idx != null) {
        yaUnidos.add(`${r.extraccion_id}:${r.producto_idx}`);
        usadosComoComplemento.set(`${r.extraccion_id}:${r.producto_idx}`, { opcionId: o.id, filaId: o.fila_id, nombre: [o.marca, o.modelo].filter(Boolean).join(' ') || productoBase?.nombre || 'la opción' });
      } }
    const sugerenciasComplemento = data && sostiene?.producto_idx != null && sostiene.tipo !== 'link_web' && !['descartada', 'en_aprobacion', 'aprobada'].includes(o.estado)
      ? sugerenciasDeComplementos(data, sostiene.producto_idx, new Set(comps.map(c => c.clave)))
        .filter(sg => sg.clave !== 'e:envio' || !envioSumadoEn.has(sostiene.extraccion_id))
        .filter(sg => !sg.clave.startsWith('p:') || (!conLineaPropia.has(`${sostiene.extraccion_id}:${sg.clave.slice(2)}`) && !yaUnidos.has(`${sostiene.extraccion_id}:${sg.clave.slice(2)}`))) : [];
    if (correccionCosto && productoLeido) correccionCosto.leido = { precio: productoLeido.precio, iva: productoLeido.iva, otraMoneda: productoLeido.otraMoneda };
    const capturas = capturasPorOpcion.get(o.id) || [];
    const capSostiene = sostiene?.tipo === 'link_web' ? capturas.find(c => c.respaldoId === sostiene.id) ?? null : null;
    const docBase = data?.salida.documento ?? null;
    const verificacion = linea && o.estado !== 'descartada'
      ? verificarOpcion({
        linea, lineasProyecto: lineasVivas, producto, costosAsociadosNeto: totalAsociados,
        documento: manualSinDocumento ? { tipo: 'precio_manual', formalidad: 'informal' } as any : sostiene?.tipo === 'link_web' ? { ...(docBase || {}), tipo: 'link_web' } : docBase,
        proveedor: data?.salida.proveedor ?? null,
        opcion: { marca: o.marca, modelo: o.modelo, declarada: declaradas.has(o.id) }, hoyISO,
        lecturasPrevias: respaldosRaw.filter(r => !r.vigente && r.tipo !== 'ficha_tecnica' && r.producto_idx != null && r.extraccion_id !== sostiene?.extraccion_id && r.documento_url && r.documento_url === sostiene?.documento_url)
          .flatMap(r => { const d = ext.get(r.extraccion_id), x = d ? normalizarExtraccion(d)[r.producto_idx] : null; return x ? [{ marca: x.marca, modelo: x.modelo }] : []; }),
        estadoLink: (capSostiene?.estado as any) ?? null, capturadoAt: capSostiene?.capturadoAt ?? null,
      })
      : null;

    let est: { resultado: ResultadoTecnico | null; corridoAt: string | null; error: string | null } = estadoTecnicoV3(verifTec.get(o.id), habTec.get(o.id), segundasPasadas.get(o.id)?.celdas);
    // Una opción comparada ANTES del comparador v3.0 (p. ej. la ya aprobada) conserva su cuadro: se lee del historial v2.0.
    let legado = false;
    if (!est.resultado && !est.error && verifLegado.has(o.id)) {
      const l = estadoTecnicoDe(verifLegado.get(o.id), hdLegado.get(o.id));
      if (l.resultado) {
        // Una opción que ya pasó su pasada final con el comparador anterior (v2.0) tuvo su segunda pasada: sus rojos cuentan como reverificados.
        // Las que NO llegaron a esa etapa conservan la bandera real.
        if (['definitiva', 'en_aprobacion', 'aprobada'].includes(o.estado)) for (const f of l.resultado.filas) f.reverificado = true;
        est = l; legado = true;
      }
    }
    const reqTotal = linea?.lineaReal != null ? (reqPorLinea.get(claveReqLinea(linea.lineaReal, nombreProductoDeLinea(linea.detalle), linea.repetida)) ?? 0) : 0;
    // Una comparación guardada con requisitos que NO son los del ítem (p. ej. hecha antes de que se filtrara por producto, con los de todos
    // los productos de la línea) no se muestra: se pide volver a comparar. Las especificaciones deben ser siempre las reales del ítem.
    if (est.resultado && !legado && reqTotal > 0 && est.resultado.filas.length !== reqTotal) {
      est = { resultado: null, corridoAt: est.corridoAt, error: `Comparación desactualizada: tenía ${est.resultado.filas.length} requisitos y este ítem tiene ${reqTotal} en las bases. Pulsa «Volver a comparar el ítem».` };
    }
    const tecnico: TecnicoDTO = {
      estado: o.via === 'liviana' ? 'NO_APLICA' : reqTotal === 0 && !est.resultado ? 'SIN_REQUISITOS' : est.resultado ? est.resultado.estado : 'NO_CORRIDO',
      corridoAt: est.corridoAt, error: errorIA(est.error), segundaPasadaAt: segundasPasadas.get(o.id)?.at ?? null, requisitosTotal: reqTotal, resultado: est.resultado, legado,
      fallaRecomparar: errorIA(verifTec.get(o.id)?.fallaPosterior),
      respaldosCelda: Object.fromEntries(respaldosCeldas.get(o.id) ?? []),
    };
    // Mercado (V9 competidor, V10 referencia más barata ≥ 5% sin justificar, V10-b dispersión): si ya se buscó, suma sus bloqueos y alertas.
    const m = mercados.get(o.id) ?? null;
    let mercado: MercadoDTO | null = null;
    if (m) {
      const nombreOp = [o.marca, o.modelo].filter(Boolean).join(' ') || 'la opción';
      const ev = evaluarMercado(m, verificacion?.costoNetoUnitario ?? null, nombreOp, justificadas.has(o.id));
      if (verificacion) { const nv = aplicarEvaluacion(verificacion, ev); verificacion.bloqueos = nv.bloqueos; verificacion.alertas = nv.alertas; verificacion.veredicto = nv.veredicto; }
      mercado = {
        creadoAt: m.creadoAt, consulta: m.consulta, error: m.error, referencias: m.referencias, descartadas: m.descartadas, competidor: m.competidor, mercadoPublico: m.mercadoPublico,
        comparador: ev.comparador, medianaReferencias: ev.medianaReferencias, dispersionActiva: ev.dispersion.activa, ahorroMaximoPct: ev.ahorroMaximoPct, justificada: justificadas.has(o.id),
      };
    }
    if (verificacion && tecnico.estado === 'CUMPLE' && sostiene?.documento_url) Object.assign(verificacion, soloAvisar(verificacion));
    // Verificador de costo con IA: solo suma ALERTAS (con cita literal ya verificada); jamás un bloqueo ni el veredicto.
    const ci = costosIA.get(o.id) ?? null;
    let costoIA: CostoIADTO | null = null;
    if (ci) {
      if (verificacion && ci.resultado?.alertas.length) { const nv = aplicarEvaluacion(verificacion, { bloqueos: [], alertas: ci.resultado.alertas }); verificacion.alertas = nv.alertas; verificacion.veredicto = nv.veredicto; }
      costoIA = { creadoAt: ci.creadoAt, error: errorIA(ci.error), ayuda: ci.resultado?.ayuda ?? null, descartados: ci.resultado?.descartados ?? [], noPudeLeer: ci.resultado?.noPudeLeer ?? [], alertas: ci.resultado?.alertas.length ?? 0 };
    }

    let estadoOp: EstadoOpcion = o.estado;
    // Transiciones automáticas (solo entre tanteo/formalizada/verificada): el resto las decide una persona.
    if (verificacion && ['tanteo', 'formalizada', 'verificada'].includes(estadoOp)) {
      const formal = respaldosRaw.some(r => r.vigente && ['cotizacion_formal', 'proforma_importacion'].includes(r.tipo));
      const ok = verificacion.veredicto === 'VERIFICADO' || verificacion.veredicto === 'VERIFICADO_CON_ALERTAS';
      const nuevo: EstadoOpcion = ok ? 'verificada' : formal ? 'formalizada' : 'tanteo';
      if (nuevo !== estadoOp) {
        await pool.query(`UPDATE auditor_opcion SET estado = ?, actualizado_at = ? WHERE id = ?`, [nuevo, ahoraChileSQL(), o.id]);
        estadoOp = nuevo;
      }
    }

    // La opción se creó sin proveedor, pero su cotización sí lo dice (Cot Prisa, 564953-95-LP26): se muestra el del documento.
    const provLeido = proveedorQueFalta({ rut: o.proveedor_rut, razon: o.proveedor_razon_social }, { rut: data?.salida.proveedor?.rut?.valor, razon: nombreDelProveedor(data?.salida.proveedor) }, propias);
    const dto: OpcionDTO = {
      id: o.id, filaId: o.fila_id, marca: s(o.marca), modelo: s(o.modelo), version: s(o.version_producto), sku: s(o.sku_proveedor),
      ...(provLeido ? { proveedorRazonSocial: provLeido.razon, proveedorRut: provLeido.rut ?? s(o.proveedor_rut) } : esPropiaEmpresa({ rut: o.proveedor_rut, razon: o.proveedor_razon_social }, propias) ? { proveedorRazonSocial: null, proveedorRut: null } : { proveedorRazonSocial: s(o.proveedor_razon_social), proveedorRut: s(o.proveedor_rut) }),
      via: o.via, estado: estadoOp, motivoDescarte: s(o.motivo_descarte),
      firmadaPorNombre: s(o.firmada_por_nombre), firmadaAt: fechaS(o.firmada_at), aprobadaPorNombre: o.estado === 'aprobada' ? aprobadores.get(o.id) ?? null : null, creadoAt: fechaS(o.creado_at) || '',
      respaldos, producto, verificacion, plazoExcedido: plazoExcedido(producto, informe?.plazos?.plazo_entrega),
      proveedorDatos: data?.salida.proveedor ?? null,
      documentoInfo: data ? { numero: data.salida.documento?.numero || null, fechaEmision: data.salida.documento?.fecha_emision || null, tipo: data.salida.documento?.tipo || null } : null,
      capturas, estadoLink: capSostiene?.estado ?? null, tecnico, mercado, costoIA, correccionCosto, fotoFicha: fotosFicha.get(o.id) ?? null,
      descuentoGlobal, complementos: comps, sugerenciasComplemento, precioBase: productoBase?.precio ?? null,
    };
    (opcionesPorFila.get(o.fila_id) || opcionesPorFila.set(o.fila_id, []).get(o.fila_id)!).push(dto);
  }

  const lineasDTO: LineaAuditorDTO[] = lineas.map(l => {
    const opciones = opcionesPorFila.get(l.id) || [];
    const def = opciones.find(o => ['definitiva', 'en_aprobacion', 'aprobada'].includes(o.estado));
    return {
      filaId: l.id, item: l.item, lineaReal: l.lineaReal, repetida: l.repetida, detalle: l.detalle, unidad: l.unidad, cantidad: l.cantidad,
      costeadoNeto: l.costoRegistradoNeto, precioVentaUnitario: l.precioVentaUnitario, links: l.links,
      opciones, opcionDefinitivaId: def?.id ?? null,
      opcionElegidaId: opciones.find(o => o.id === elecciones.get(l.id) && o.estado !== 'descartada')?.id ?? null,
      noOfertada: !!estadosLinea.get(l.id)?.noOfertada, motivoNoOfertada: estadosLinea.get(l.id)?.motivo ?? null,
      exigeViaCompleta: l.lineaReal != null && exigenCompleta.has(l.lineaReal),
    };
  });

  const documentos = armarDocumentos((docsRes[0] as any[]).filter(d => d.subcategoria === 'cotizaciones'), ultimaPorUrl, cargadas, decisiones, opcionesPorFila);
  for (const d of documentos) {
    for (const p of d.productos) { const u = d.extraccionId != null ? usadosComoComplemento.get(`${d.extraccionId}:${p.idx}`) : undefined; if (u) p.complementoDe = u; }
    // El Lector anotó como proveedor a la propia empresa (el destinatario de la cotización): se muestra vacío y se pide revisar quién cotiza.
    if (esPropiaEmpresa({ rut: d.rut, razon: d.proveedor }, propias)) { d.proveedor = null; d.rut = null; d.proveedorPropio = true; }
  }
  for (const l of lineasDTO) for (const o of l.opciones) o.piezas = piezasParaSumar(o, l, documentos, cargadas);
  // Fichas técnicas subidas que hoy no respaldan ninguna opción (la lectura pidió elegir el producto, era de otro modelo, o se dejó de usar): se muestran para asignarlas.
  const fichasEnUso = new Set((reRows as any[]).filter(r => r.tipo === 'ficha_tecnica' && r.vigente
    && (opRows as any[]).some(o => o.id === r.opcion_id && o.estado !== 'descartada')).map(r => r.documento_url));
  const fichasSinAsignar: FichaSinAsignarDTO[] = (docsRes[0] as any[]).filter(d => d.subcategoria === 'fichas_tecnicas' && !fichasEnUso.has(d.documento_url_local))
    .map(d => ({ documentoId: d.id, nombre: d.documento_nombre, url: d.documento_url_local, subidaAt: fechaS(d.created_at), subidoPorNombre: s(d.subido_por_nombre), error: errorIA(ultimaPorUrl.get(d.documento_url_local)?.error) }));
  const margen = margenProyectoConOpciones(lineasVivas, lineasDTO.filter(l => !l.noOfertada).flatMap(l => l.opciones
    .filter(o => ['definitiva', 'en_aprobacion', 'aprobada'].includes(o.estado) && o.verificacion?.costoNetoUnitario != null)
    .map(o => ({ filaId: l.filaId, neto: o.verificacion!.costoNetoUnitario as number }))), totalAsociados);
  const avance = evaluarAvance({
    modalidad: estado?.modalidad ?? null,
    lineas: lineasDTO.map(l => ({ filaId: l.filaId, item: l.item, lineaReal: l.lineaReal, noOfertada: l.noOfertada, tieneAprobada: l.opciones.some(o => o.estado === 'aprobada') })),
  });

  const activas = lineasDTO.flatMap(l => l.opciones.filter(o => o.estado !== 'descartada'));
  return {
    lineas: lineasDTO, documentos, fichasSinAsignar, margen, sinCosteo: !estado, mensajes: mensajesUnificadosPorProveedor(lineasDTO), linksPendientes,
    costosAsociados, totalCostosAsociados: totalAsociados, avance,
    resumen: {
      lineas: lineasDTO.length,
      conOpcion: lineasDTO.filter(l => l.opciones.some(o => o.estado !== 'descartada')).length,
      definitivas: activas.filter(o => o.estado === 'definitiva' || o.estado === 'en_aprobacion').length,
      aprobadas: activas.filter(o => o.estado === 'aprobada').length,
      bloqueadas: activas.filter(o => o.verificacion?.bloqueos.length).length,
    },
  };
}

/** Lista para «Sumar varias piezas»: los montos son los mismos que después calcula el servidor al sumarlas. */
function piezasParaSumar(o: OpcionDTO, linea: LineaAuditorDTO, documentos: DocumentoCotizacionDTO[],
  cargadas: Awaited<ReturnType<typeof extraccionesPorIds>>): PiezaParaSumar[] {
  if (ESTADOS_SIN_CAMBIO_DE_COSTO.includes(o.estado) || o.producto?.precio == null) return [];
  const q = linea.cantidad && linea.cantidad > 0 ? linea.cantidad : 1, iva = o.producto.iva;
  const out: PiezaParaSumar[] = [];
  for (const h of linea.opciones) {
    if (h.id === o.id || ESTADOS_SIN_CAMBIO_DE_COSTO.includes(h.estado) || h.producto?.precio == null) continue;   // sin precio (solo ficha) no hay qué sumar
    const neto = h.verificacion?.costoNetoUnitario ?? null;
    out.push({ clave: `o:${h.id}`, nombre: [h.marca, h.modelo].filter(Boolean).join(' ') || h.producto?.nombre || `Opción ${h.id}`,
      origen: h.proveedorRazonSocial || 'Otra opción del ítem', unitario: neto == null ? 0 : iva === 'incluido' ? neto * 1.19 : neto, cantidad: h.producto.cantidadCotizada || q,
      bloqueo: neto != null && neto > 0 ? null : 'Confirma su precio o su IVA antes de sumarla.' });
  }
  // Lo de su cotización y lo de otras cotizaciones solo se puede sumar si la opción se apoya en una cotización leída.
  const principal = o.respaldos.filter(r => r.vigente && r.tipo !== 'ficha_tecnica' && r.tipo !== 'link_web' && r.extraccionId != null && r.productoIdx != null)
    .sort((a, b) => b.id - a.id)[0];
  if (!principal) return out;
  const pct = o.descuentoGlobal?.aplicado ? o.descuentoGlobal.pct : 0;
  for (const s of o.sugerenciasComplemento) out.push({ clave: s.clave, nombre: s.nombre, origen: 'Misma cotización',
    unitario: (s.montoDoc / (s.cantidadDoc || 1)) * (s.clave.startsWith('p:') ? 1 - pct / 100 : 1), cantidad: s.clave.startsWith('i:') ? q : s.cantidadDoc || 1, bloqueo: null });
  for (const d of documentos) {
    if (d.extraccionId == null || d.extraccionId === principal.extraccionId) continue;
    const data = cargadas.get(d.extraccionId)?.data;
    if (!data) continue;
    for (const p of d.productos) {
      if (p.filaId || p.complementoDe || p.precio == null) continue;
      const c = sugerenciaDeOtraCotizacion(data, d.extraccionId, p.idx, iva, 1, d.proveedor || d.nombre);
      const clave = `x:${d.extraccionId}:${p.idx}`, origen = d.proveedor || d.nombre;
      if ('error' in c) out.push({ clave, nombre: p.nombre, origen, unitario: 0, cantidad: p.cantidad || 1, bloqueo: c.error });
      else out.push({ clave, nombre: p.nombre, origen, unitario: c.porUnidad / (c.cantidadDoc || 1), cantidad: c.cantidadDoc || 1, bloqueo: null });
    }
  }
  return out;
}

/** Suma de una vez las piezas marcadas, cada una con la cantidad que se compra para todo el ítem. Primero se revisan TODAS: si una no se puede, no se suma ninguna. */
export async function sumarPiezas(negocioId: number, licitacionCodigo: string, opcionId: number,
  piezas: Array<{ clave: string; cantidad: number }>, actor: Actor): Promise<{ sumadas: number }> {
  const panel = await armarPanelAuditor(negocioId, licitacionCodigo);
  const linea = panel.lineas.find(l => l.opciones.some(o => o.id === opcionId));
  const opcion = linea?.opciones.find(o => o.id === opcionId);
  if (!linea || !opcion) throw new Error('Esa opción no está en este negocio.');
  if (!piezas.length) throw new Error('Marca al menos una pieza.');
  if (new Set(piezas.map(p => p.clave)).size !== piezas.length) throw new Error('Hay una pieza repetida.');
  for (const p of piezas) {
    const c = opcion.piezas?.find(x => x.clave === p.clave);
    if (!c) throw new Error('Una de las piezas ya no está disponible: actualiza la pantalla.');
    if (c.bloqueo) throw new Error(`«${c.nombre}»: ${c.bloqueo}`);
    if (!(p.cantidad > 0)) throw new Error(`Escribe cuántas unidades de «${c.nombre}» se compran.`);
  }
  const unidadesItem = linea.cantidad && linea.cantidad > 0 ? linea.cantidad : 1;
  for (const p of piezas) {
    const reparto = { cantidad: p.cantidad, unidadesItem };
    if (p.clave.startsWith('o:')) await unirOpcionComoPieza(negocioId, licitacionCodigo, opcionId, Number(p.clave.slice(2)), actor, reparto);
    else await ponerComplemento(negocioId, opcionId, p.clave, actor, undefined, reparto);
  }
  return { sumadas: piezas.length };
}

/** Una lectura guardada no cambia: su comprobación se calcula una vez (el panel se recarga seguido). */
const cuentasPorExtraccion = new Map<number, CuentasLectura>();
function cuentasDeExtraccion(id: number, data: ExtraccionGuardada): CuentasLectura {
  let c = cuentasPorExtraccion.get(id);
  if (!c) {
    const crudos = data.salida.productos || [], hayProbados = crudos.some(p => p.probado);
    c = cuentasDeLaLectura(normalizarExtraccion(data).map(p => ({ precio: precioDelDocumento(p), cantidad: p.cantidadCotizada, cargo: p.esCargo, opcional: hayProbados && !crudos[p.idx].probado })), data.texto || '');
    if (cuentasPorExtraccion.size > 2000) cuentasPorExtraccion.clear();
    cuentasPorExtraccion.set(id, c);
  }
  return c;
}

function monedaDelDocumento(data: ExtraccionGuardada): DocumentoCotizacionDTO['moneda'] {
  const ps = normalizarExtraccion(data), sin = ps.filter(p => p.otraMoneda), con = ps.filter(p => p.conversion);
  if (!sin.length && !con.length) return null;
  const monedas = [...new Set(sin.length ? sin.map(p => p.otraMoneda!.moneda) : con.map(p => p.conversion!.monedaOriginal))], cv = con[0]?.conversion;
  return { monedas, productos: sin.length || con.length, estado: !sin.length ? 'pesos' : data.dejarMoneda ? 'dejada' : 'pendiente', cambio: !sin.length && monedas.length === 1 && cv ? { valor: cv.tipoCambio, fecha: cv.fecha } : null };
}

const errorIA = (e: string | null | undefined): string | null => (e ? textoErrorIA(e) : null);

function armarDocumentos(
  docs: any[], ultimaPorUrl: Map<string, any>, cargadas: Awaited<ReturnType<typeof extraccionesPorIds>>,
  decisiones: Map<string, DecisionSinLinea>, opcionesPorFila: Map<string, OpcionDTO[]>,
): DocumentoCotizacionDTO[] {
  const opcionPorProducto = new Map<string, { opcionId: number; filaId: string }>(); // `${extraccionId}:${idx}`
  for (const [filaId, ops] of opcionesPorFila) for (const o of ops) if (o.estado !== 'descartada') for (const r of o.respaldos)
    if (r.vigente && r.extraccionId != null && r.productoIdx != null) opcionPorProducto.set(`${r.extraccionId}:${r.productoIdx}`, { opcionId: o.id, filaId });

  const out: DocumentoCotizacionDTO[] = [];
  for (const d of docs as any[]) {
    const e = ultimaPorUrl.get(d.documento_url_local) || null;
    const base: DocumentoCotizacionDTO = {
      documentoId: d.id, nombre: d.documento_nombre, url: d.documento_url_local, extraccionId: e?.id ?? null,
      subidoPorNombre: d.subido_por_nombre || null, subidoAt: fechaS(d.created_at),
      leido: !!e && !e.error, error: errorIA(e?.error), fallaRelectura: errorIA(e?.fallaPosterior), proveedor: null, rut: null, fechaEmision: null, formalidad: null, productos: [],
    };
    if (e && !e.error) {
      const data = cargadas.get(e.id)?.data ?? null;
      if (data) {
        base.proveedor = nombreDelProveedor(data.salida.proveedor);
        base.rut = data.salida.proveedor?.rut?.valor || null;
        base.fechaEmision = data.salida.documento?.fecha_emision || null;
        base.formalidad = data.salida.documento?.formalidad || null;
        base.cuentas = cuentasDeExtraccion(e.id, data);
        base.moneda = monedaDelDocumento(data);
        base.productos = normalizarExtraccion(data).map(p => {
          const enlace = opcionPorProducto.get(`${e.id}:${p.idx}`);
          const dec = enlace ? null : decisiones.get(`${e.id}:${p.idx}`) ?? null;
          return {
            idx: p.idx, nombre: p.nombre, tipo: p.tipo, marca: p.marca, modelo: p.modelo, precio: p.precio, iva: p.iva, precioDocumento: precioDelDocumento(p), otraMoneda: p.otraMoneda, cantidad: p.cantidadCotizada, esCargo: p.esCargo, opcionId: enlace?.opcionId ?? null, filaId: enlace?.filaId ?? null,
            sugerencia: dec && dec.filaId && dec.tipo === 'sugerida' ? { filaId: dec.filaId, item: dec.item ?? 0, confianza: dec.confianza, motivo: dec.motivo } : null,
            noCorresponde: dec && (dec.tipo === 'ninguna' || dec.tipo === 'ignorado') ? { motivo: dec.motivo, por: dec.por } : null,
          };
        });
      }
    }
    out.push(base);
  }
  return out;
}

// ── Crear opciones desde una extracción ──────────────────────────────────────────────────────────
const hostDe = (url: string) => { try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, ''); } catch { return ''; } };

async function crearOpcionDesdeProducto(params: {
  negocioId: number; filaId: string; extraccionId: number; productoIdx: number;
  data: ExtraccionGuardada; documentoUrl: string; documentoNombre: string; actor: Actor;
  /** Si el respaldo es un LINK: la captura fechada que lo sostiene (el respaldo guarda la URL, no un documento). */
  link?: { capturaId: number };
}): Promise<{ opcionId: number; respaldoId: number }> {
  const { negocioId, filaId, extraccionId, productoIdx, data, documentoUrl, documentoNombre, actor, link } = params;
  const ahora = ahoraChileSQL();
  const prod = normalizarExtraccion(data)[productoIdx];
  const prov = data.salida.proveedor || {};
  const formal = data.salida.documento?.formalidad !== 'informal';
  const tipoDoc = data.salida.documento?.tipo;
  const tipo = link ? 'link_web' : tipoDoc === 'proforma_importacion' ? 'proforma_importacion' : formal ? 'cotizacion_formal' : 'respaldo_informal';
  // Columnas de ubicación del respaldo: un link guarda la URL; un documento guarda documento_url + nombre.
  const colUrl = link ? documentoUrl : null, colDoc = link ? null : documentoUrl;
  const claveUrl = link ? 'url' : 'documento_url';

  // ¿Ya hay una opción de ESTE proveedor y ESTE producto en la línea? Entonces el documento es un respaldo
  // más de esa opción (el costo evoluciona: nunca se duplica la opción ni se pisa el respaldo anterior).
  const rut = (prov.rut?.valor || '').trim(), razon = (nombreDelProveedor(prov) || (link ? hostDe(documentoUrl) : '') || '').trim();
  const [existentes] = await pool.query(
    `SELECT id, estado, marca, modelo, sku_proveedor, proveedor_rut, proveedor_razon_social FROM auditor_opcion WHERE negocio_id = ? AND fila_id = ? AND estado <> 'descartada'`, [negocioId, filaId]) as any;
  const coincide = (existentes as any[]).filter(o => {
    const mismoProveedor = (rut && o.proveedor_rut && rut === o.proveedor_rut) || (razon && o.proveedor_razon_social && razon.toLowerCase() === String(o.proveedor_razon_social).toLowerCase());
    return mismoProveedor && mismoProductoDelProveedor(prod, { marca: o.marca, modelo: o.modelo, sku: o.sku_proveedor });
  });
  // Dos productos DISTINTOS del mismo documento nunca son la misma opción (1090-17-LE26: «Azadón con mango de 2 LBS» y «… 2 1/2 LBS» de una misma captura,
  // sin marca ni modelo, se tomaban por uno solo: asignar el segundo a la línea no hacía nada y seguía en «Productos sin línea»).
  if (coincide.length) {
    const [mismoDoc] = await pool.query(`SELECT DISTINCT opcion_id FROM auditor_respaldo WHERE extraccion_id = ? AND producto_idx <> ? AND vigente = 1 AND opcion_id IN (?)`,
      [extraccionId, productoIdx, coincide.map(o => o.id)]) as any;
    const deOtroProducto = new Set((mismoDoc as any[]).map(r => r.opcion_id));
    for (let i = coincide.length - 1; i >= 0; i--) if (deOtroProducto.has(coincide[i].id)) coincide.splice(i, 1);
  }
  // Una opción FIRMADA o en aprobación no cambia de costo en silencio: la cotización nueva (p. ej. con mejor precio) entra como OTRA opción de la línea.
  // Para reemplazar la firmada hay que quitarle la firma (o rechazar la aprobación); entonces el documento nuevo sí se suma a ella.
  const mismo = coincide.find(o => !['definitiva', 'en_aprobacion', 'aprobada'].includes(o.estado));
  const bloqueada = coincide.find(o => ['definitiva', 'en_aprobacion', 'aprobada'].includes(o.estado));
  const insertarRespaldo = async (opcionId: number): Promise<number> => {
    const [r] = await pool.query(
      `INSERT INTO auditor_respaldo (opcion_id, negocio_id, tipo, url, documento_url, documento_nombre, precio_declarado, precio_iva, vigente, sostiene_costo,
         origen, cargado_por, cargado_por_nombre, cargado_at, extraccion_id, producto_idx)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'lector', ?, ?, ?, ?, ?)`,
      [opcionId, negocioId, tipo, colUrl, colDoc, documentoNombre, prod.precio, prod.iva, actor.id, actor.nombre, ahora, extraccionId, productoIdx]) as any;
    const respaldoId = r.insertId as number;
    if (link) await pool.query(`UPDATE auditor_captura SET opcion_id = ?, respaldo_id = ? WHERE id = ?`, [opcionId, respaldoId, link.capturaId]);
    return respaldoId;
  };

  if (mismo) {
    const [yaEsta] = await pool.query(`SELECT id FROM auditor_respaldo WHERE opcion_id = ? AND ${claveUrl} = ? AND extraccion_id = ?`, [mismo.id, documentoUrl, extraccionId]) as any;
    if ((yaEsta as any[]).length) return { opcionId: mismo.id, respaldoId: (yaEsta as any[])[0].id };   // el mismo documento ya es respaldo de esta opción
    await pool.query(`UPDATE auditor_respaldo SET sostiene_costo = 0 WHERE opcion_id = ?`, [mismo.id]);
    const respaldoId = await insertarRespaldo(mismo.id);
    await evento(negocioId, mismo.id, 'documento_nuevo', 'lector', `${documentoNombre} · respaldo nuevo de la misma opción`);
    return { opcionId: mismo.id, respaldoId };
  }

  if (bloqueada) await evento(negocioId, bloqueada.id, 'documento_nuevo_aparte', 'lector', `Llegó ${documentoNombre} (mismo producto y proveedor); como esta opción está ${bloqueada.estado === 'aprobada' ? 'aprobada' : 'firmada'}, se creó otra opción en el ítem para compararla.`);
  const [ins] = await pool.query(
    `INSERT INTO auditor_opcion (negocio_id, fila_id, marca, modelo, version_producto, sku_proveedor, proveedor_razon_social, proveedor_rut,
       via, estado, origen, creado_por, creado_por_nombre, creado_at, actualizado_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completa', ?, ?, ?, ?, ?, ?)`,
    [negocioId, filaId, prod.marca || null, prod.modelo || null, prod.version || null, prod.sku || null,
      razon || null, prov.rut?.valor || null,
      tipo === 'respaldo_informal' || tipo === 'link_web' ? 'tanteo' : 'formalizada', link ? 'link' : 'lector', actor.id, actor.nombre, ahora, ahora]) as any;
  const opcionId = ins.insertId as number;
  const respaldoId = await insertarRespaldo(opcionId);
  await pool.query(`UPDATE auditor_extraccion SET opcion_id = ?, respaldo_id = ? WHERE id = ? AND opcion_id IS NULL`, [opcionId, respaldoId, extraccionId]).catch(() => { /* la extracción puede servir a varias opciones */ });
  await evento(negocioId, opcionId, 'documento_nuevo', link ? 'sistema' : 'lector', `${documentoNombre} · producto ${productoIdx + 1}`);
  return { opcionId, respaldoId };
}

/** Empareja los productos de una extracción con las líneas del costeo y crea una opción por cada match que
 *  todavía no tiene opción. Devuelve lo creado y lo que quedó sin emparejar (para asignar a mano). */
// ── Productos sin línea: lo que decidió la IA (o una persona) ──────────────────────────────────────
interface DecisionSinLinea { tipo: 'sugerida' | 'ninguna' | 'ignorado'; filaId: string | null; item: number | null; confianza: string; motivo: string; por: string }
/** Última decisión por producto (`extraccion:idx`). Son eventos del negocio (opcion_id = 0): no hace falta una tabla nueva. */
async function decisionesSinLinea(negocioId: number): Promise<Map<string, DecisionSinLinea>> {
  const [rows] = await pool.query(`SELECT tipo, detalle FROM auditor_evento WHERE negocio_id = ? AND opcion_id = 0 AND tipo IN ('sugerencia_linea','producto_ignorado') ORDER BY id`, [negocioId]) as any;
  const out = new Map<string, DecisionSinLinea>();
  for (const r of rows as any[]) {
    try {
      const d = JSON.parse(r.detalle || '{}'); const k = `${d.extraccionId}:${d.idx}`;
      if (r.tipo === 'producto_ignorado') { if (d.ignorado === false) out.delete(k); else out.set(k, { tipo: 'ignorado', filaId: null, item: null, confianza: '', motivo: String(d.motivo || 'Marcado como «no va en ningún ítem».'), por: String(d.por || '') }); }
      else out.set(k, { tipo: d.filaId ? 'sugerida' : 'ninguna', filaId: d.filaId ?? null, item: d.item ?? null, confianza: String(d.confianza || ''), motivo: String(d.motivo || ''), por: 'la IA' });
    } catch { /* evento mal formado */ }
  }
  return out;
}

/** Productos de una extracción que todavía no son una opción (con precio, sin ser un cargo) y sobre los que nadie decidió nada. */
async function productosPendientesDeLinea(negocioId: number, extraccionId: number, data: ExtraccionGuardada, soloNuevos: boolean) {
  const [ya] = await pool.query(`SELECT r.producto_idx FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id WHERE r.extraccion_id = ? AND r.vigente = 1 AND o.estado <> 'descartada'`, [extraccionId]) as any;
  const asignados = new Set((ya as any[]).map(r => r.producto_idx));
  const dec = await decisionesSinLinea(negocioId);
  return normalizarExtraccion(data).filter(p => !p.esCargo && conPrecioLeido(p) && !asignados.has(p.idx) && (!soloNuevos || !dec.has(`${extraccionId}:${p.idx}`)));
}

/** La IA lee los productos sin línea de UNA cotización: los de confianza ALTA se asignan solos (queda el motivo en el historial de la opción);
 *  los demás quedan sugeridos (un clic) o como «no corresponde a ninguna línea». Nunca lanza: si la IA falla, todo queda como estaba. */
export async function sugerirYAsignarSinLinea(negocioId: number, extraccionId: number, actor: Actor, soloNuevos = true): Promise<{ asignados: number; sugeridos: number; ninguna: number; error: string | null; creadas: Array<Emparejamiento & { opcionId: number }> }> {
  const res = { asignados: 0, sugeridos: 0, ninguna: 0, error: null as string | null, creadas: [] as Array<Emparejamiento & { opcionId: number }> };
  try {
    const ex = await extraccionPorId(extraccionId);
    if (!ex?.data) return res;
    const pend = await productosPendientesDeLinea(negocioId, extraccionId, ex.data, soloNuevos);
    if (!pend.length) return res;
    const lineas = await conLoQuePiden(negocioId, lineasAuditables(await cargarEstadoCosteo(negocioId)));
    const proveedor = nombreDelProveedor(ex.data.salida.proveedor) || '';
    const sug: SugerenciaLinea[] = await sugerirLineas(
      pend.map(p => ({ idx: p.idx, nombre: p.nombre, precioNeto: p.precio != null ? precioNetoUnitario({ precio: p.precio, iva: p.iva, moneda: p.moneda, factor_unidades: p.unidadesPorEmpaque }).neto : null, cantidad: p.cantidadCotizada, proveedor })),
      lineas.map(l => ({ item: l.item, filaId: l.id, detalle: l.pide ? `${l.detalle} · las bases piden: ${l.pide.slice(0, 250)}` : l.detalle, cantidad: l.cantidad, costoNeto: l.costoEstimadoNeto })), negocioId);
    for (const x of sug) {
      let guardar: SugerenciaLinea = x;
      if (x.filaId && seAsignaSola(x, lineas.length)) {
        try {
          const opcionId = await asignarProductoALinea(negocioId, extraccionId, x.idx, x.filaId, actor);
          await evento(negocioId, opcionId, 'asignacion_ia', 'asistente', JSON.stringify({ item: x.item, motivo: x.motivo }));
          res.creadas.push({ productoIdx: x.idx, filaId: x.filaId, puntaje: 1, confianza: 'alta', motivos: [x.motivo], opcionId });
          res.asignados++; continue;
        } catch { guardar = { ...x, confianza: 'media' }; }   // no se pudo asignar sola: queda como sugerencia
      }
      await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, 0, 'sugerencia_linea', 'asistente', ?, ?)`,
        [negocioId, JSON.stringify({ extraccionId, idx: guardar.idx, filaId: guardar.filaId, item: guardar.item, confianza: guardar.confianza, motivo: guardar.motivo }), ahoraChileSQL()]);
      if (guardar.filaId) res.sugeridos++; else res.ninguna++;
    }
  } catch (e) { res.error = (e instanceof Error ? e.message : String(e)).slice(0, 200); console.warn('[auditor-opciones] sugerir ítems:', res.error); }
  return res;
}

/** Productos cotizados que todavía no están en ningún ítem (sin los que alguien marcó «no va»), con el ítem que la IA cree que es. */
export interface CotizadoSinItem { extraccionId: number; idx: number; nombre: string; marca: string; modelo: string; sku: string; proveedor: string; filaId: string | null; confianza: SugerenciaLinea['confianza'] }
export async function cotizadosSinItem(negocioId: number): Promise<CotizadoSinItem[]> {
  const [[exts], [ya], dec, complementos] = await Promise.all([
    pool.query(`SELECT MAX(id) AS id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url IS NOT NULL AND error IS NULL AND modo = 'comercial' GROUP BY documento_url`, [negocioId]) as Promise<any>,
    pool.query(`SELECT r.extraccion_id, r.producto_idx, r.opcion_id FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id WHERE r.negocio_id = ? AND r.vigente = 1 AND o.estado <> 'descartada' AND r.extraccion_id IS NOT NULL`, [negocioId]) as Promise<any>,
    decisionesSinLinea(negocioId),
    complementosPorOpcion(negocioId),
  ]);
  const usados = new Set((ya as any[]).map(r => `${r.extraccion_id}:${r.producto_idx}`));
  // Lo que se sumó como complemento de una opción (de su cotización o de otra) ya está en el costo.
  for (const r of ya as any[]) for (const c of complementos.get(r.opcion_id) ?? []) usados.add(c.clave.startsWith('p:') ? `${r.extraccion_id}:${c.clave.slice(2)}` : c.clave.replace(/^x:/, ''));
  return [...(await extraccionesPorIds((exts as any[]).map(e => e.id))).values()].flatMap(ex => !ex.data ? [] : normalizarExtraccion(ex.data).flatMap(p => {
    const k = `${ex.id}:${p.idx}`, d = dec.get(k);
    if (p.esCargo || !conPrecioLeido(p) || usados.has(k) || (d && d.tipo !== 'sugerida')) return [];
    return [{ extraccionId: ex.id, idx: p.idx, nombre: p.nombre, marca: p.marca, modelo: p.modelo, sku: p.sku, proveedor: nombreDelProveedor(ex.data!.salida.proveedor) || '', filaId: d?.filaId ?? null, confianza: (d?.confianza || 'baja') as SugerenciaLinea['confianza'] }];
  }));
}

/** De las fichas que quedaron sueltas, las que ya tienen con qué unirse: una opción de su mismo producto o una cotización sin ítem. Sin IA. */
export async function fichasQueYaCalzan(negocioId: number, fichas: Array<{ url: string; filaId: string | null }>, sinItem?: CotizadoSinItem[]): Promise<string[]> {
  if (!fichas.length) return [];
  const [[exts], [ops], sueltos] = await Promise.all([
    pool.query(`SELECT MAX(id) AS id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url IN (?) AND error IS NULL AND modo = 'completo' GROUP BY documento_url`, [negocioId, fichas.map(f => f.url)]) as Promise<any>,
    pool.query(`SELECT id, fila_id AS filaId, marca, modelo, sku_proveedor AS sku FROM auditor_opcion WHERE negocio_id = ? AND estado NOT IN ('descartada','en_aprobacion','aprobada')`, [negocioId]) as Promise<any>,
    sinItem ?? cotizadosSinItem(negocioId),
  ]);
  const filaDe = new Map(fichas.map(f => [f.url, f.filaId]));
  return [...(await extraccionesPorIds((exts as any[]).map(e => e.id))).values()].filter(ex => {
    if (!ex.data) return false;
    const productos = normalizarExtraccion(ex.data).filter(p => !p.esCargo);
    return 'opcionIds' in destinoDeFicha(productos, ops as any[], filaDe.get(ex.documentoUrl!) ?? null) || !!cotizacionDeFicha(productos, sueltos)?.filaId;
  }).map(ex => ex.documentoUrl!);
}

/** «Sugerir líneas» sobre todas las cotizaciones leídas del negocio (botón), incluidas las que ya tenían una decisión. */
export async function sugerirLineasDelNegocio(negocioId: number, actor: Actor): Promise<{ asignados: number; sugeridos: number; ninguna: number; error: string | null }> {
  const [exts] = await pool.query(`SELECT MAX(id) AS id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url IS NOT NULL AND error IS NULL AND modo = 'comercial' GROUP BY documento_url`, [negocioId]) as any;
  const tot = { asignados: 0, sugeridos: 0, ninguna: 0, error: null as string | null };
  // Lo que la IA ya dijo y basta para asignar (un solo producto en la licitación) no se le vuelve a preguntar.
  const lineas = lineasAuditables(await cargarEstadoCosteo(negocioId));
  for (const c of await cotizadosSinItem(negocioId)) {
    if (!seAsignaSola(c, lineas.length) || !lineas.some(l => l.id === c.filaId)) continue;
    await asignarProductoALinea(negocioId, c.extraccionId, c.idx, c.filaId!, actor);
    tot.asignados++;
  }
  for (const e of exts as any[]) {
    const r = await sugerirYAsignarSinLinea(negocioId, e.id, actor, false);
    tot.asignados += r.asignados; tot.sugeridos += r.sugeridos; tot.ninguna += r.ninguna; tot.error = tot.error || r.error;
  }
  return tot;
}

/** «Este producto no va en ninguna línea» (o deshacerlo): sale de la lista de pendientes. */
export async function ignorarProductoSinLinea(negocioId: number, extraccionId: number, idx: number, ignorado: boolean, actor: Actor, motivo = 'Marcado a mano: no va en ningún ítem.'): Promise<void> {
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, 0, 'producto_ignorado', 'asistente', ?, ?)`,
    [negocioId, JSON.stringify({ extraccionId, idx, ignorado, por: actor.nombre, motivo }), ahoraChileSQL()]);
}

// ── Corrección manual de precio / IVA ───────────────────────────────────────────────────────────
/** Producto «de cartón» para una opción que no tiene documento con precio: solo lleva lo que la persona ingresó. */
function productoManual(o: any, c: CorreccionCosto): ProductoNormalizado {
  return {
    idx: 0, nombre: [o.marca, o.modelo].filter(Boolean).join(' ') || 'Producto sin documento', tipo: '', marca: o.marca || '', modelo: o.modelo || '', version: '', sku: o.sku_proveedor || '',
    precio: c.precio, preciosMultiples: [], precioAmbiguo: false, moneda: 'CLP', iva: c.iva || 'no_declarado', ivaTexto: 'ingresado a mano', unidadPrecio: '', contenidoEmpaque: '', unidadesPorEmpaque: null,
    cantidadCotizada: null, moq: null, stock: '', plazoTexto: '', plazoDias: null, tipoDias: 'no_declarado', despacho: '', incoterm: '', costosAdicionales: [], garantia: '', condiciones: [], esCargo: false,
  } as ProductoNormalizado;
}
/** Última decisión sobre el descuento global de cada opción (eventos `descuento_global`). */
async function decisionesDeDescuento(negocioId: number): Promise<Map<number, { aplicar: boolean; extraccionId: number; por: string }>> {
  const [rows] = await pool.query(`SELECT opcion_id, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'descuento_global' ORDER BY id`, [negocioId]) as any;
  const out = new Map<number, { aplicar: boolean; extraccionId: number; por: string }>();
  for (const r of rows as any[]) {
    try { const d = JSON.parse(r.detalle || '{}'); out.set(r.opcion_id, { aplicar: !!d.aplicar, extraccionId: Number(d.extraccionId), por: String(d.por || '') }); } catch { /* evento mal formado */ }
  }
  return out;
}

/** La persona decide si el descuento global rige: en este ítem o (`todas`) en todos los que salen de la misma cotización. */
export async function decidirDescuentoGlobal(negocioId: number, opcionId: number, aplicar: boolean, todas: boolean, actor: Actor): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (['en_aprobacion', 'aprobada'].includes(o.estado)) throw new Error('La opción ya está en aprobación: pide rechazarla antes de cambiarle el costo.');
  const [rows] = await pool.query(
    `SELECT r.opcion_id, r.extraccion_id, o.estado FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id
      WHERE o.negocio_id = ? AND r.vigente = 1 AND r.tipo <> 'ficha_tecnica' AND r.extraccion_id IS NOT NULL ORDER BY r.sostiene_costo, r.id`, [negocioId]) as any;
  const extDe = new Map<number, { extraccionId: number; estado: string }>((rows as any[]).map(r => [Number(r.opcion_id), { extraccionId: Number(r.extraccion_id), estado: r.estado }]));   // gana el que sostiene el costo
  const propia = extDe.get(opcionId);
  if (!propia) throw new Error('Esta opción no tiene una cotización que respalde el precio.');
  const destinos = todas
    ? [...extDe].filter(([, v]) => v.extraccionId === propia.extraccionId && !['descartada', 'en_aprobacion', 'aprobada'].includes(v.estado)).map(([id]) => id)
    : [opcionId];
  for (const id of destinos) await evento(negocioId, id, 'descuento_global', 'asistente', JSON.stringify({ aplicar, extraccionId: propia.extraccionId, por: actor.nombre }));
}

/** Última corrección de cada opción (eventos `correccion_costo`; `quitar: true` la deshace). */
async function correccionesDeCosto(negocioId: number): Promise<Map<number, CorreccionCosto>> {
  const [rows] = await pool.query(`SELECT opcion_id, detalle, creado_at FROM auditor_evento WHERE negocio_id = ? AND tipo = 'correccion_costo' ORDER BY id`, [negocioId]) as any;
  const out = new Map<number, CorreccionCosto>();
  for (const r of rows as any[]) {
    try {
      const d = JSON.parse(r.detalle || '{}');
      if (d.quitar) out.delete(r.opcion_id);
      else out.set(r.opcion_id, { precio: d.precio != null ? Number(d.precio) : null, iva: d.iva === 'incluido' || d.iva === 'neto' ? d.iva : null, motivo: String(d.motivo || ''), por: String(d.por || ''), at: fechaS(r.creado_at) || '', leido: { precio: null, iva: '' } });
    } catch { /* evento mal formado */ }
  }
  return out;
}

/** Una persona fija el precio (unitario, tal como lo muestra el documento) y/o si incluye IVA. Exige motivo; queda quién y cuándo, y se puede deshacer. */
export async function corregirCostoOpcion(negocioId: number, opcionId: number, d: { precio?: number | null; iva?: string | null; motivo: string }, actor: Actor): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (['en_aprobacion', 'aprobada'].includes(o.estado)) throw new Error('La opción ya está en aprobación: pide rechazarla antes de cambiarle el costo.');
  const motivo = (d.motivo || '').trim().slice(0, 500);
  if (motivo.length < 8) throw new Error('Escribe el motivo (por ejemplo: «el proveedor confirmó por correo que el precio es neto»).');
  if (d.precio != null && !(Number(d.precio) > 0)) throw new Error('El precio debe ser un número mayor que cero.');
  const precio = d.precio != null && Number.isFinite(Number(d.precio)) && Number(d.precio) > 0 ? Math.round(Number(d.precio)) : null;
  const iva = d.iva === 'incluido' || d.iva === 'neto' ? d.iva : null;
  if (precio == null && !iva) throw new Error('Indica el precio correcto o si el precio incluye IVA.');
  const [conDoc] = await pool.query(`SELECT id FROM auditor_respaldo WHERE opcion_id = ? AND vigente = 1 AND tipo <> 'ficha_tecnica' AND extraccion_id IS NOT NULL AND producto_idx IS NOT NULL LIMIT 1`, [opcionId]) as any;
  if (!(conDoc as any[]).length && (precio == null || !iva)) throw new Error('Esta opción no tiene un documento con precio: ingresa el precio unitario y si incluye IVA o es neto.');
  await evento(negocioId, opcionId, 'correccion_costo', 'asistente', JSON.stringify({ precio, iva, motivo, por: actor.nombre }));
}
// Corregir marca/modelo de la opción (12-nov-2026, 2981-334-LE26): el bloqueo V1 pide «corrige la opción» cuando el nombre
// no calza con el del respaldo (p. ej. «TK905 4G LTE» vs «TK905 4G»). Queda evento con el nombre anterior y el motivo.
export async function corregirProductoOpcion(negocioId: number, opcionId: number, d: { marca?: string | null; modelo?: string | null; motivo: string }, actor: Actor): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (['en_aprobacion', 'aprobada'].includes(o.estado)) throw new Error('La opción ya está en aprobación: pide rechazarla antes de cambiarle el producto.');
  const marca = (d.marca || '').trim().slice(0, 120), modelo = (d.modelo || '').trim().slice(0, 160);
  const motivo = (d.motivo || '').trim().slice(0, 500);
  if (!marca && !modelo) throw new Error('Indica al menos la marca o el modelo del producto.');
  if (motivo.length < 8) throw new Error('Escribe el motivo (por ejemplo: «es el mismo SKU, el LTE sobraba en el nombre»).');
  await pool.query(`UPDATE auditor_opcion SET marca = ?, modelo = ?, actualizado_at = ? WHERE id = ? AND negocio_id = ?`, [marca || null, modelo || null, ahoraChileSQL(), opcionId, negocioId]);
  await evento(negocioId, opcionId, 'producto_corregido', 'asistente', JSON.stringify({ antes: { marca: o.marca, modelo: o.modelo }, ahora: { marca, modelo }, motivo, por: actor.nombre }));
}
export async function quitarCorreccionCosto(negocioId: number, opcionId: number, actor: Actor): Promise<void> {
  await opcionDe(negocioId, opcionId);
  await evento(negocioId, opcionId, 'correccion_costo', 'asistente', JSON.stringify({ quitar: true, por: actor.nombre }));
}

// Foto para NUESTRA ficha técnica (27-oct-2026, pedido del dueño): la ficha del proveedor puede ser solo texto (Word, PDF sin
// imágenes) y entonces la ficha sale sin foto. Se sube aquí, por opción. Eventos `foto_ficha` (`quitar: true` la deshace), como
// las correcciones de costo: sin migración.
export interface FotoFicha { url: string; por: string }
async function fotosFichaDeOpciones(negocioId: number): Promise<Map<number, FotoFicha>> {
  const [rows] = await pool.query(`SELECT opcion_id, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'foto_ficha' ORDER BY id`, [negocioId]) as any;
  const out = new Map<number, FotoFicha>();
  for (const r of rows as any[]) {
    try { const d = JSON.parse(r.detalle || '{}'); if (d.quitar || !d.url) out.delete(r.opcion_id); else out.set(r.opcion_id, { url: String(d.url), por: String(d.por || '') }); }
    catch { /* evento mal formado */ }
  }
  return out;
}
export async function ponerFotoFicha(negocioId: number, opcionId: number, url: string | null, actor: Actor): Promise<void> {
  await opcionDe(negocioId, opcionId);
  if (url && !url.startsWith('https://')) throw new Error('La foto no se subió bien: vuelve a intentarlo.');
  await evento(negocioId, opcionId, 'foto_ficha', 'asistente', JSON.stringify(url ? { url, por: actor.nombre } : { quitar: true, por: actor.nombre }));
}

// Ficha técnica en TEXTO (pegada o .txt), 28-oct-2026, pedido del dueño: tiene que venir con una captura (imagen) de dónde se copió,
// para corroborar que las especificaciones salen de una fuente fiable. Evento `origen_ficha_texto` del negocio (opcion_id 0, como
// `ficha_compras`) ligado a la URL de la ficha: sin migración. Las fichas de texto anteriores a la regla no tienen captura.
export const esFichaDeTexto = (nombre: string) => /\.txt$/i.test(nombre.trim());
export const esImagenRespaldo = (url: string) => /\.(png|jpe?g|webp)(\?|$)/i.test(url);
export async function origenesFichaTexto(negocioId: number): Promise<Map<string, { imagen: string; por: string }>> {
  const [rows] = await pool.query(`SELECT detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'origen_ficha_texto' ORDER BY id`, [negocioId]) as any;
  const out = new Map<string, { imagen: string; por: string }>();
  for (const r of rows as any[]) {
    try { const d = JSON.parse(r.detalle || '{}'); if (d.ficha && d.imagen) out.set(String(d.ficha), { imagen: String(d.imagen), por: String(d.por || '') }); }
    catch { /* evento mal formado */ }
  }
  return out;
}
export async function registrarOrigenFichaTexto(negocioId: number, licitacionCodigo: string, fichaUrl: string, imagenUrl: string, actor: Actor): Promise<void> {
  if (!imagenUrl || !esImagenRespaldo(imagenUrl)) throw new Error('Una ficha en texto necesita la captura (imagen PNG, JPG o WEBP) de dónde copiaste el texto.');
  const [docs] = await pool.query(`SELECT 1 FROM documentos_cache WHERE licitacion_codigo = ? AND subcategoria = 'respaldos_auditor' AND documento_url_local = ? LIMIT 1`, [await codigoDocsDeNegocio(negocioId, licitacionCodigo), imagenUrl]) as any;
  if (!(docs as any[]).length) throw new Error('La captura no se subió bien: vuelve a adjuntarla.');
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, 0, 'origen_ficha_texto', 'asistente', ?, ?)`,
    [negocioId, JSON.stringify({ ficha: fichaUrl, imagen: imagenUrl, por: actor.nombre }), ahoraChileSQL()]);
}

export async function crearOpcionesDesdeExtraccion(negocioId: number, extraccionId: number, actor: Actor, omitir: Set<number> = new Set(), sinIA = false): Promise<{ creadas: Array<Emparejamiento & { opcionId: number }>; sinEmparejar: number[] }> {
  const ex = await extraccionPorId(extraccionId);
  if (!ex?.data || !ex.documentoUrl) throw new Error('La extracción no existe o no se pudo leer.');
  const lineas = await conLoQuePiden(negocioId, lineasAuditables(await cargarEstadoCosteo(negocioId)));
  const productos = normalizarExtraccion(ex.data).filter(conPrecioLeido);
  const [ya] = await pool.query(`SELECT r.producto_idx FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id WHERE r.extraccion_id = ? AND r.vigente = 1 AND o.estado <> 'descartada'`, [extraccionId]) as any;
  const yaAsignados = new Set((ya as any[]).map(r => r.producto_idx));
  const { asignaciones, sinEmparejar } = emparejarProductos(productos.filter(p => !yaAsignados.has(p.idx) && !omitir.has(p.idx)), lineas);
  const creadas: Array<Emparejamiento & { opcionId: number }> = [];
  for (const a of asignaciones.filter(x => x.confianza === 'alta')) {
    const { opcionId } = await crearOpcionDesdeProducto({ negocioId, filaId: a.filaId, extraccionId, productoIdx: a.productoIdx, data: ex.data, documentoUrl: ex.documentoUrl, documentoNombre: ex.documentoNombre || 'documento', actor });
    creadas.push({ ...a, opcionId });
  }
  // Lo que las palabras no resolvieron, o solo a medias, lo mira la IA (asigna sola solo con confianza alta). Si la IA falla, lo «a medias» se asigna igual.
  const aMedias = asignaciones.filter(x => x.confianza !== 'alta');
  // `sinIA` (corregir una lectura): lo que no es seguro queda en «Productos sin ítem» para la persona.
  if (!sinIA && (sinEmparejar.length || aMedias.length)) {
    const { error, creadas: deLaIA } = await sugerirYAsignarSinLinea(negocioId, extraccionId, actor);
    creadas.push(...deLaIA);
    if (error) for (const a of aMedias) {
      const opcionId = await asignarProductoALinea(negocioId, extraccionId, a.productoIdx, a.filaId, actor).catch(() => null);   // null: la IA alcanzó a asignarlo
      if (opcionId) creadas.push({ ...a, opcionId });
    }
  }
  const listos = new Set(creadas.map(c => c.productoIdx));
  return { creadas, sinEmparejar: [...sinEmparejar, ...aMedias.map(a => a.productoIdx)].filter(i => !listos.has(i)) };
}

/** Asignación manual: este producto de la cotización es una opción de esta línea. */
export async function asignarProductoALinea(negocioId: number, extraccionId: number, productoIdx: number, filaId: string, actor: Actor): Promise<number> {
  const ex = await extraccionPorId(extraccionId);
  if (!ex?.data || !ex.documentoUrl) throw new Error('La extracción no existe o no se pudo leer.');
  const lineas = lineasAuditables(await cargarEstadoCosteo(negocioId));
  if (!lineas.some(l => l.id === filaId)) throw new Error('Ese ítem no existe en el Costeo de este negocio.');
  if (!normalizarExtraccion(ex.data)[productoIdx]) throw new Error('Ese producto no existe en la extracción.');
  const [ya] = await pool.query(`SELECT r.id FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id WHERE r.extraccion_id = ? AND r.producto_idx = ? AND r.vigente = 1 AND o.estado <> 'descartada'`, [extraccionId, productoIdx]) as any;
  if ((ya as any[]).length) throw new Error('Ese producto ya está asignado a una opción: cámbiale el ítem o quítalo primero.');
  return (await crearOpcionDesdeProducto({ negocioId, filaId, extraccionId, productoIdx, data: ex.data, documentoUrl: ex.documentoUrl, documentoNombre: ex.documentoNombre || 'documento', actor })).opcionId;
}

// Varias cotizaciones se leen a la vez, pero sus opciones se crean de a una por negocio: dos en paralelo duplicaban opciones.
const filas = new Map<number, Promise<unknown>>();
export function enFilaDelNegocio<T>(negocioId: number, hacer: () => Promise<T>): Promise<T> {
  const turno = (filas.get(negocioId) ?? Promise.resolve()).then(hacer, hacer);
  filas.set(negocioId, turno.catch(() => {}));
  return turno;
}

/** Lee un documento de Documentos con el Lector y crea las opciones que se puedan emparejar. */
export async function leerDocumentoYCrearOpciones(negocioId: number, url: string, nombre: string, actor: Actor) {
  // Un documento ya leído con éxito no se vuelve a leer (el Lector lee UNA sola vez): solo se re-aplica el emparejamiento.
  const [previas] = await pool.query(
    `SELECT id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url = ? AND error IS NULL ORDER BY id DESC LIMIT 1`, [negocioId, url]) as any;
  if ((previas as any[]).length) {
    const id = (previas as any[])[0].id as number;
    return { extraccionId: id, error: null, yaLeida: true, ...(await enFilaDelNegocio(negocioId, () => crearOpcionesDesdeExtraccion(negocioId, id, actor))) };
  }
  const lectura = await leerYGuardarDocumento({ negocioId, url, nombre, modo: 'comercial' });
  if (lectura.error) return { extraccionId: lectura.id, error: lectura.error, yaLeida: false, creadas: [] as Array<Emparejamiento & { opcionId: number }>, sinEmparejar: [] as number[] };
  const r = await enFilaDelNegocio(negocioId, () => crearOpcionesDesdeExtraccion(negocioId, lectura.id, actor));
  return { extraccionId: lectura.id, error: null, yaLeida: false, ...r };
}

export interface ResultadoReanalisis { error: string | null; extraccionId: number | null; actualizadas: number; sinEquivalente: number; creadas: number; sinEmparejar: number; metodo: string | null }

/** RE-ANÁLISIS de UNA cotización (botón «Volver a leer»): la lee de nuevo con los dos OCR juntos, sin tocar la lectura anterior (queda en el historial).
 *  Los respaldos de opciones que salían de la lectura vieja pasan a la nueva cuando el producto se reconoce (el respaldo viejo queda NO vigente, con su precio,
 *  y nace uno nuevo: el costo no se sobrescribe). Lo que no tiene equivalente en la lectura nueva queda como estaba pero sin vigencia, para que se vea. */
export async function releerDocumento(negocioId: number, url: string, nombre: string, actor: Actor): Promise<ResultadoReanalisis> {
  const [viejas] = await pool.query(`SELECT id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url = ? AND error IS NULL`, [negocioId, url]) as any;
  const idsViejos = (viejas as any[]).map(r => r.id as number);
  const anterior = idsViejos.length ? (await extraccionPorId(Math.max(...idsViejos)))?.data : null;   // si ya se pasó a pesos (o se dejó en su moneda), no se vuelve a preguntar
  const lectura = await leerYGuardarDocumento({ negocioId, url, nombre, modo: 'comercial', combinarOCR: true, moneda: { tiposCambio: anterior?.tiposCambio, dejarMoneda: anterior?.dejarMoneda } });
  if (lectura.error) return { extraccionId: null, actualizadas: 0, sinEquivalente: 0, creadas: 0, sinEmparejar: 0, metodo: null, error: lectura.error };
  return pasarALecturaNueva(negocioId, nombre, idsViejos, lectura.id, actor);
}

/** La última lectura de una cotización, si todavía se le pueden cambiar los precios. */
async function lecturaParaCambiar(negocioId: number, extraccionId: number) {
  const ex = await extraccionPorId(extraccionId);
  if (!ex?.data || ex.negocioId !== negocioId || !ex.documentoUrl) throw new Error('Esa lectura no existe en este negocio.');
  const [ultima] = await pool.query(`SELECT MAX(id) id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url = ? AND error IS NULL`, [negocioId, ex.documentoUrl]) as any;
  if (Number((ultima as any[])[0]?.id) !== extraccionId) throw new Error('La cotización se volvió a leer mientras la corregías: ciérrala y ábrela de nuevo.');
  const [cerradas] = await pool.query(`SELECT o.id FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id WHERE r.extraccion_id = ? AND r.vigente = 1 AND o.estado IN ('en_aprobacion','aprobada')`, [extraccionId]) as any;
  if ((cerradas as any[]).length) throw new Error(`Hay productos de esta cotización en aprobación o aprobados (${(cerradas as any[]).map(r => `P${r.id}`).join(', ')}): pide rechazarlos antes de cambiarles el precio.`);
  return { ...ex, data: ex.data, documentoUrl: ex.documentoUrl };
}
async function guardarLecturaCambiada(negocioId: number, ex: Awaited<ReturnType<typeof lecturaParaCambiar>>, data: ExtraccionGuardada, motor: string): Promise<number> {
  const [ins] = await pool.query(
    `INSERT INTO auditor_extraccion (negocio_id, documento_url, documento_nombre, modo, extraccion_json, motor, creado_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [negocioId, ex.documentoUrl, ex.documentoNombre, data.modo, JSON.stringify(data), motor, ahoraChileSQL()]) as any;
  return ins.insertId as number;
}

/** COTIZACIÓN EN OTRA MONEDA (dueño, 24-dic-2026): el sistema no la convierte solo, pregunta. `pasar` = sí: valor de hoy, que queda guardado con la
 *  lectura. No = se queda en su moneda, a la vista y fuera del costo. Se puede cambiar de respuesta; la lectura anterior queda en el historial. */
export async function responderMoneda(negocioId: number, extraccionId: number, pasar: boolean, actor: Actor): Promise<ResultadoReanalisis> {
  const ex = await lecturaParaCambiar(negocioId, extraccionId), moneda = monedaDelDocumento(ex.data);
  if (!moneda) throw new Error('Esta cotización ya está en pesos.');
  const tiposCambio = pasar ? await tiposCambioDeLaLectura(ex.data.salida) : undefined;
  const falta = pasar ? moneda.monedas.filter(m => !tiposCambio?.[m]) : [];
  if (falta.length) throw new Error(`No se pudo obtener el valor de hoy de ${falta.map(nombreMoneda).join(' y ')}. Reintenta en unos minutos o ingresa el precio en pesos a mano.`);
  const nota = pasar ? `Pasada a pesos por ${actor.nombre} (${Object.entries(tiposCambio!).map(([m, t]) => `${m} a $${t.valor.toLocaleString('es-CL')}`).join(', ')}).` : `${actor.nombre} la dejó en ${moneda.monedas.map(nombreMoneda).join(' y ')}.`;
  const nuevaId = await guardarLecturaCambiada(negocioId, ex, { ...ex.data, tiposCambio, dejarMoneda: !pasar, salida: { ...ex.data.salida, observaciones: [...(ex.data.salida.observaciones || []), nota] } }, 'moneda');
  return pasarALecturaNueva(negocioId, ex.documentoNombre || 'cotización', [extraccionId], nuevaId, actor, (ex.data.salida.productos || []).map((_, i) => i));
}

/** CORREGIR UNA LECTURA SIN IA (23-dic-2026). Sin `filas`: el código pone los números de la tabla que comprobó en el documento. Con `filas`: como las
 *  dejó la persona. La lectura anterior queda en el historial y las opciones pasan a la nueva, igual que con «Volver a leer». */
export async function corregirLectura(negocioId: number, extraccionId: number, filas: FilaCorregida[] | null, iva: 'neto' | 'incluido' | null, actor: Actor): Promise<ResultadoReanalisis> {
  const ex = await lecturaParaCambiar(negocioId, extraccionId);
  const tabla = filas ? null : leerTablaCotizacion(ex.data.texto || '');
  if (tabla && !tabla.probada) throw new Error('Las cuentas del documento no calzan solas: corrige la tabla a mano.');
  const { salida, origen } = tabla ? aplicarTabla(ex.data.salida, tabla, true) : corregirAMano(ex.data.salida, filas!, iva, actor.nombre);
  salida.observaciones = [...(salida.observaciones || []), `Lectura corregida ${tabla ? 'con las cuentas del documento' : 'a mano'} por ${actor.nombre}.`];
  const nuevaId = await guardarLecturaCambiada(negocioId, ex, { ...ex.data, salida }, tabla ? 'codigo' : 'manual');
  return pasarALecturaNueva(negocioId, ex.documentoNombre || 'cotización', [extraccionId], nuevaId, actor, origen);
}

/** Las opciones que salían de lecturas viejas de un documento pasan a la nueva. `origen[i]` (si se sabe) = producto viejo que ahora es el i. */
async function pasarALecturaNueva(negocioId: number, nombre: string, idsViejos: number[], nuevaId: number, actor: Actor, origen?: Array<number | null>): Promise<ResultadoReanalisis> {
  const nueva = await extraccionPorId(nuevaId);
  if (!nueva?.data) return { extraccionId: null, actualizadas: 0, sinEquivalente: 0, creadas: 0, sinEmparejar: 0, metodo: null, error: 'La lectura nueva quedó vacía.' };
  const nuevos = normalizarExtraccion(nueva.data);
  let actualizadas = 0, sinEquivalente = 0;
  const deDescartadas = new Set<number>(), deVivas = new Set<number>();

  if (idsViejos.length) {
    const viejasData = await extraccionesPorIds(idsViejos);
    const [resp] = await pool.query(`SELECT r.*, o.estado AS estado_opcion, o.proveedor_razon_social, o.proveedor_rut FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id WHERE r.extraccion_id IN (?) AND r.vigente = 1`, [idsViejos]) as any;
    const ahora = ahoraChileSQL();
    const prov = nueva.data.salida.proveedor, propias = await empresasPropias(negocioId);
    for (const r of resp as any[]) {
      const viejo = viejasData.get(r.extraccion_id)?.data ? normalizarExtraccion(viejasData.get(r.extraccion_id)!.data!)[r.producto_idx] : null;
      const conocido = origen ? origen.indexOf(r.producto_idx) : -1;
      const idxNuevo = origen ? (conocido >= 0 ? conocido : null) : viejo ? emparejarProductoReleido(viejo, nuevos) : null;
      await pool.query(`UPDATE auditor_respaldo SET vigente = 0, sostiene_costo = 0 WHERE id = ?`, [r.id]);   // el viejo se conserva con su precio: historial
      if (idxNuevo == null) { sinEquivalente++; await evento(negocioId, r.opcion_id, 'documento_nuevo', 'lector', `Re-análisis de ${nombre}: el producto ya no aparece en la lectura nueva; el respaldo anterior quedó sin vigencia.`); continue; }
      const p = nuevos[idxNuevo];
      (r.estado_opcion === 'descartada' ? deDescartadas : deVivas).add(idxNuevo);
      await pool.query(
        `INSERT INTO auditor_respaldo (opcion_id, negocio_id, tipo, url, documento_url, documento_nombre, precio_declarado, precio_iva, vigente, sostiene_costo,
           origen, cargado_por, cargado_por_nombre, cargado_at, extraccion_id, producto_idx)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'lector', ?, ?, ?, ?, ?)`,
        [r.opcion_id, negocioId, r.tipo, r.url, r.documento_url, r.documento_nombre, p.precio, p.iva, r.sostiene_costo, actor.id, actor.nombre, ahora, nuevaId, idxNuevo]);
      actualizadas++;
      // La lectura anterior no encontró el proveedor y esta sí (3333-58-LE26, Tecnored): la opción quedaba «Sin proveedor».
      const falta = proveedorQueFalta({ rut: r.proveedor_rut, razon: r.proveedor_razon_social }, { rut: prov?.rut?.valor, razon: nombreDelProveedor(prov) }, propias);
      if (falta) await pool.query(`UPDATE auditor_opcion SET proveedor_razon_social = ?, proveedor_rut = ?, actualizado_at = ? WHERE id = ?`, [falta.razon, falta.rut, ahora, r.opcion_id]);
      const antes = num(r.precio_declarado);
      await evento(negocioId, r.opcion_id, 'documento_nuevo', 'lector', `Re-análisis de ${nombre}: ${p.nombre} pasó de ${antes != null ? '$' + Math.round(antes).toLocaleString('es-CL') : 'sin precio'} a ${p.precio != null ? '$' + Math.round(p.precio).toLocaleString('es-CL') : 'sin precio'}.${falta ? ` Proveedor: ${falta.razon}` : ''}`);
    }
  }
  // Lo que una persona descartó no revive al volver a leer (2422-194-LE26): queda en «no van en ningún ítem», desde donde se puede recuperar.
  const omitir = new Set([...deDescartadas].filter(i => !deVivas.has(i)));
  for (const i of omitir) await ignorarProductoSinLinea(negocioId, nuevaId, i, true, actor, 'Su opción ya estaba descartada antes de volver a leer la cotización.');
  // Al corregir se sabe qué producto es cuál: lo ya decidido (no va, o la sugerencia de la IA) se conserva y no se vuelve a preguntar.
  if (origen) {
    const dec = await decisionesSinLinea(negocioId);
    for (const [i, de] of origen.entries()) {
      const d = de == null || deVivas.has(i) || omitir.has(i) ? null : dec.get(`${idsViejos[0]}:${de}`);
      if (!d) continue;
      omitir.add(i);
      await evento(negocioId, 0, d.tipo === 'ignorado' ? 'producto_ignorado' : 'sugerencia_linea', 'asistente',
        JSON.stringify({ extraccionId: nuevaId, idx: i, ...(d.tipo === 'ignorado' ? { ignorado: true, por: d.por } : { filaId: d.filaId, item: d.item, confianza: d.confianza }), motivo: d.motivo }));
    }
  }
  const r = await crearOpcionesDesdeExtraccion(negocioId, nuevaId, actor, omitir, !!origen);
  return { error: null, extraccionId: nuevaId, actualizadas, sinEquivalente, creadas: r.creadas.length, sinEmparejar: r.sinEmparejar.length, metodo: nueva.data.metodoTexto };
}

// ── Ciclo de vida: vía, descarte, firma, aprobación ──────────────────────────────────────────────
async function opcionDe(negocioId: number, opcionId: number): Promise<any> {
  const [rows] = await pool.query(`SELECT * FROM auditor_opcion WHERE id = ? AND negocio_id = ?`, [opcionId, negocioId]) as any;
  const o = (rows as any[])[0];
  if (!o) throw new Error('La opción no existe en este negocio.');
  return o;
}

export async function cambiarVia(negocioId: number, opcionId: number, via: 'liviana' | 'completa'): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (o.via === via) return;
  // Regla obligatoria (spec §5): una línea con exigencias que pueden dejarnos fuera exige la vía completa.
  if (via === 'liviana') {
    const linea = lineasAuditables(await cargarEstadoCosteo(negocioId)).find(l => l.id === o.fila_id);
    if (linea?.lineaReal != null && (await lineasQueExigenViaCompleta(negocioId)).has(linea.lineaReal))
      throw new Error('Este ítem tiene exigencias que pueden dejarnos fuera: requiere verificación completa.');
  }
  await pool.query(`UPDATE auditor_opcion SET via = ?, actualizado_at = ? WHERE id = ?`, [via, ahoraChileSQL(), opcionId]);
}

export async function descartarOpcion(negocioId: number, opcionId: number, motivo: string): Promise<void> {
  if (!motivo.trim()) throw new Error('Indica el motivo del descarte.');
  const o = await opcionDe(negocioId, opcionId);
  if (o.estado === 'aprobada') throw new Error('Una opción aprobada no se descarta: pide rechazarla primero.');
  await pool.query(`UPDATE auditor_opcion SET estado = 'descartada', motivo_descarte = ?, actualizado_at = ? WHERE id = ?`, [motivo.trim().slice(0, 480), ahoraChileSQL(), opcionId]);
  await evento(negocioId, opcionId, 'descartada', 'asistente', motivo.trim().slice(0, 480));
}

/** Cambia una opción a OTRA línea del costeo (cuando el documento o el link quedó en la línea equivocada). Solo si aún no se firmó:
 *  la verificación técnica guardada era contra los requisitos de la línea anterior, así que se retira; la de costo se recalcula sola. */
export async function moverOpcionALinea(negocioId: number, opcionId: number, filaId: string, actor: Actor): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (['definitiva', 'en_aprobacion', 'aprobada'].includes(o.estado)) throw new Error('Esta opción ya se firmó: quita la firma antes de moverla de ítem.');
  if (o.fila_id === filaId) return;
  const destino = lineasAuditables(await cargarEstadoCosteo(negocioId)).find(l => l.id === filaId);
  if (!destino) throw new Error('El ítem de destino no existe en el Costeo.');
  const nuevoEstado = o.estado === 'descartada' ? 'descartada' : (['link', 'manual', 'ficha'].includes(o.origen) ? 'tanteo' : 'formalizada');
  await pool.query(`UPDATE auditor_opcion SET fila_id = ?, estado = ?, actualizado_at = ? WHERE id = ?`, [filaId, nuevoEstado, ahoraChileSQL(), opcionId]);
  const [del] = await pool.query(`DELETE FROM auditor_verificacion_tecnica WHERE opcion_id = ?`, [opcionId]) as any;
  await evento(negocioId, opcionId, 'movida_de_linea', actor.nombre ? 'asistente' : 'sistema',
    `Del ítem ${o.fila_id} a "${destino.detalle.split(' - ')[0]}" (${filaId}) por ${actor.nombre}. Se retiraron ${del?.affectedRows ?? 0} verificación(es) técnica(s) hechas contra el ítem anterior.`);
}

export async function restaurarOpcion(negocioId: number, opcionId: number): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (o.estado !== 'descartada') return;
  await pool.query(`UPDATE auditor_opcion SET estado = 'tanteo', motivo_descarte = NULL, actualizado_at = ? WHERE id = ?`, [ahoraChileSQL(), opcionId]);
}

/** Estado calculado hoy de la opción (para validar firma sin depender de que el panel esté al día). */
export async function verificacionActual(negocioId: number, licitacionCodigo: string, opcionId: number): Promise<OpcionDTO> {
  const panel = await armarPanelAuditor(negocioId, licitacionCodigo);
  for (const l of panel.lineas) { const o = l.opciones.find(x => x.id === opcionId); if (o) return o; }
  throw new Error('La opción no está en el panel (¿su ítem ya no existe en el Costeo?).');
}

export async function firmarOpcion(negocioId: number, licitacionCodigo: string, opcionId: number, actor: Actor, esEM: boolean): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (o.estado === 'descartada') throw new Error('La opción está descartada.');
  if (['definitiva', 'en_aprobacion', 'aprobada'].includes(o.estado)) throw new Error('La opción ya está elegida para ofertar.');
  const [otras] = await pool.query(`SELECT id FROM auditor_opcion WHERE negocio_id = ? AND fila_id = ? AND id <> ? AND estado IN ('definitiva','en_aprobacion','aprobada')`, [negocioId, o.fila_id, opcionId]) as any;
  if ((otras as any[]).length) throw new Error('Este ítem ya tiene otra opción elegida: usa «Cambiar de opción» en esa primero.');
  const actual = await verificacionActual(negocioId, licitacionCodigo, opcionId);
  const v = actual.verificacion;
  if (!v) throw new Error('La opción no tiene verificación.');
  if (v.bloqueos.length) throw new Error(`No se puede enviar a aprobar con bloqueos abiertos. ${v.bloqueos.map(b => `${b.mensaje} ${b.salida}`.trim()).join(' · ')}`);
  const t = actual.tecnico;
  if (t.estado === 'NO_CORRIDO') throw new Error('La verificación técnica todavía no corrió sobre esta opción: compara el ítem antes de enviarla a aprobar (o pásala a vía liviana si el ítem lo permite).');
  // 12-nov-2026: firmar ya no espera los ❓ (por confirmar): se firma y se siguen respaldando. Solo frena un NO CUMPLE.
  // La aprobación (solicitarAprobacion) sigue exigiendo que TODO cumpla.
  const noCumple = (t.resultado?.bloqueos ?? []).filter(b => b.codigo === 'T_NO_CUMPLE');
  if (noCumple.length) throw new Error(`No se puede enviar a aprobar con requisitos que no cumplen: ${noCumple.slice(0, 4).map(b => `ítem ${b.item}`).join(', ')}${noCumple.length > 4 ? '…' : ''}.`);
  if (v.requiereHabilitacion && !esEM) throw new Error('El respaldo es informal: enviarla a aprobar requiere habilitación del EM (jefe de ventas o admin).');
  await pool.query(`UPDATE auditor_opcion SET estado = 'definitiva', firmada_por = ?, firmada_por_nombre = ?, firmada_at = ?, actualizado_at = ? WHERE id = ?`,
    [actor.id, actor.nombre, ahoraChileSQL(), ahoraChileSQL(), opcionId]);
  await evento(negocioId, opcionId, 'firmada', 'asistente', `Firmada por ${actor.nombre}`);
}

export async function quitarFirma(negocioId: number, opcionId: number): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (o.estado === 'aprobada') throw new Error('La opción está aprobada: pide rechazarla primero.');
  if (!['definitiva', 'en_aprobacion'].includes(o.estado)) return;
  await pool.query(`UPDATE auditor_opcion SET estado = 'verificada', firmada_por = NULL, firmada_por_nombre = NULL, firmada_at = NULL, actualizado_at = ? WHERE id = ?`, [ahoraChileSQL(), opcionId]);
  await evento(negocioId, opcionId, 'firma_retirada', 'asistente', null);
}

/** Marca (o desmarca) la cotización con la que se va en el ítem. No exige que cumpla: eso se revisa al enviar a aprobar.
 *  Si había otra firmada sin enviar, se le quita la firma; una ya enviada o aprobada no se cambia desde aquí. */
export async function elegirOpcion(negocioId: number, opcionId: number, elegir: boolean, actor: Actor): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (o.estado === 'descartada') throw new Error('La cotización está descartada: restáurala antes de elegirla.');
  const [rows] = await pool.query(`SELECT id, estado FROM auditor_opcion WHERE negocio_id = ? AND fila_id = ? AND estado IN ('definitiva','en_aprobacion','aprobada')`, [negocioId, o.fila_id]) as any;
  if ((rows as any[]).some(x => x.estado !== 'definitiva')) throw new Error('Este ítem ya se envió a aprobar. Para cambiar la cotización, primero hay que rechazarla o retirar la aprobación.');
  for (const x of rows as any[]) if (elegir ? x.id !== opcionId : x.id === opcionId) await quitarFirma(negocioId, x.id);
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'elegida', 'asistente', ?, ?)`,
    [negocioId, opcionId, JSON.stringify({ filaId: o.fila_id, elegir, por: actor.nombre }), ahoraChileSQL()]);
}

const DIAS_LINK_VIGENTE = 3;

/** ¿La última lectura del link que sostiene el costo es reciente y salió bien? */
async function linkLeidoHacePoco(opcionId: number): Promise<boolean> {
  const [rs] = await pool.query(
    `SELECT c.estado_link, c.capturado_at >= ? AS reciente FROM auditor_respaldo r JOIN auditor_captura c ON c.respaldo_id = r.id
      WHERE r.opcion_id = ? AND r.tipo = 'link_web' AND r.vigente = 1 AND r.sostiene_costo = 1 ORDER BY r.id DESC, c.id DESC LIMIT 1`,
    [ahoraChileSQL(new Date(Date.now() - DIAS_LINK_VIGENTE * 86_400_000)), opcionId]) as any;
  const c = (rs as any[])[0];
  return !!c && !!Number(c.reciente) && !['caido', 'redirige', 'login'].includes(c.estado_link);
}

/** Pasada final: revalida la opción con la verificación de hoy y, sin bloqueos, la pasa a EN APROBACIÓN. */
export async function solicitarAprobacion(negocioId: number, licitacionCodigo: string, opcionId: number, actor: Actor): Promise<{ cambios: string[] }> {
  const o = await opcionDe(negocioId, opcionId);
  if (o.estado !== 'definitiva') throw new Error('Solo se solicita aprobación de una opción definitiva (firmada).');
  // PASADA FINAL: solo se revisita el link que sostiene el costo si su última lectura tiene más de 3 días o falló.
  // La relectura con IA de los inadmisibles se quitó (decisión del dueño, 7-dic-2026): repetía la comparación y costaba cerca de un minuto por opción.
  const cambios = await linkLeidoHacePoco(opcionId) ? [] : await revisitarLinkDeOpcion(negocioId, opcionId, actor);
  // Lo técnico se revalida con lo que hay en el cuadro.
  const actual = await verificacionActual(negocioId, licitacionCodigo, opcionId);
  const v = actual.verificacion;
  // Misma exigencia que al firmar: si la comparación se perdió después (cambió la ficha o los requisitos), no pasa a aprobación sin compararse.
  if (actual.tecnico.estado === 'NO_CORRIDO') throw new Error('Esta opción no está comparada con las bases: compara el ítem antes de enviarla a aprobar (o pásala a vía liviana si el ítem lo permite).');
  const bloqTec = actual.tecnico.resultado?.bloqueos ?? [];
  if (!v || v.bloqueos.length || bloqTec.length)
    throw new Error(`La pasada final encontró bloqueos: ${[...(v?.bloqueos || []).map(b => `${b.codigo} — ${b.mensaje}`), ...bloqTec.slice(0, 3).map(b => `${b.codigo} ítem ${b.item}`)].join(' | ') || 'sin verificación'}${cambios.length ? ` · ${cambios.join(' ')}` : ''}`);
  await pool.query(`UPDATE auditor_opcion SET estado = 'en_aprobacion', actualizado_at = ? WHERE id = ?`, [ahoraChileSQL(), opcionId]);
  await evento(negocioId, opcionId, 'aprobacion_solicitada', 'asistente', cambios.join(' ') || null);
  return { cambios };
}

/** La decisión queda también en «Actividad» del negocio (antes solo en la bitácora interna del Auditor). */
async function actividadDelAuditor(negocioId: number, actor: Actor, descripcion: string) {
  const [rows] = await pool.query('SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
  const codigo = (rows as any[])[0]?.licitacion_codigo;
  if (codigo) await registrarActividad({ usuarioId: actor.id, accion: 'auditor_aprobacion', entidadTipo: 'licitacion', entidadId: codigo, descripcion, metadata: { licitacion_codigo: codigo } });
}

export async function resolverAprobacion(negocioId: number, opcionId: number, decision: 'aprobar' | 'rechazar', comentario: string | null, actor: Actor): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (o.estado !== 'en_aprobacion') throw new Error('La opción no está en aprobación.');
  const producto = [o.marca, o.modelo].filter(Boolean).join(' ') || 'una opción';
  if (decision === 'rechazar') {
    if (!comentario?.trim()) throw new Error('El rechazo requiere un comentario.');
    await pool.query(`UPDATE auditor_opcion SET estado = 'verificada', firmada_por = NULL, firmada_por_nombre = NULL, firmada_at = NULL, actualizado_at = ? WHERE id = ?`, [ahoraChileSQL(), opcionId]);
    await evento(negocioId, opcionId, 'rechazada', 'em', `${actor.nombre}: ${comentario.trim().slice(0, 400)}`);
    await actividadDelAuditor(negocioId, actor, `Rechazó ${producto} en el Auditor: ${comentario.trim().slice(0, 160)}`);
    return;
  }
  await pool.query(`UPDATE auditor_opcion SET estado = 'aprobada', actualizado_at = ? WHERE id = ?`, [ahoraChileSQL(), opcionId]);
  await evento(negocioId, opcionId, 'aprobada', 'em', `Aprobada por ${actor.nombre}${comentario?.trim() ? `: ${comentario.trim().slice(0, 400)}` : ''}`);
  await actividadDelAuditor(negocioId, actor, `Aprobó ${producto} en el Auditor`);
}

/** RETIRAR LA APROBACIÓN de una opción ya aprobada (solo EM, con motivo): vuelve a «verificada», sin firma, para poder cambiarle el costo (sumar
 *  complementos), la ficha o los documentos, o elegir otra opción. Antes una opción aprobada no tenía salida en la pantalla. Queda quién y por qué. */
export async function retirarAprobacion(negocioId: number, opcionId: number, motivo: string, actor: Actor): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (o.estado !== 'aprobada') throw new Error('La opción no está aprobada.');
  const m = (motivo || '').trim();
  if (m.length < 8) throw new Error('Escribe el motivo (por ejemplo: «hay que sumarle los accesorios de otra cotización»).');
  await pool.query(`UPDATE auditor_opcion SET estado = 'verificada', firmada_por = NULL, firmada_por_nombre = NULL, firmada_at = NULL, actualizado_at = ? WHERE id = ?`, [ahoraChileSQL(), opcionId]);
  await evento(negocioId, opcionId, 'aprobacion_retirada', 'em', `${actor.nombre} retiró la aprobación: ${m.slice(0, 400)}`);
  await actividadDelAuditor(negocioId, actor, `Retiró la aprobación de ${[o.marca, o.modelo].filter(Boolean).join(' ') || 'una opción'}: ${m.slice(0, 160)}`);
}

// ── Opción manual y ficha técnica ────────────────────────────────────────────────────────────────
/** Crea una opción SIN link ni cotización (el producto no está en la web): línea + marca/modelo (+ proveedor si se sabe).
 *  Sirve de base para subirle después la ficha técnica y compararla contra las bases. */
export async function crearOpcionManual(negocioId: number, filaId: string,
  d: { marca?: string | null; modelo?: string | null; sku?: string | null; proveedor?: string | null }, actor: Actor): Promise<number> {
  const lineas = lineasAuditables(await cargarEstadoCosteo(negocioId));
  if (!lineas.some(l => l.id === filaId)) throw new Error('Ese ítem no existe en el Costeo de este negocio.');
  const marca = (d.marca || '').trim().slice(0, 120), modelo = (d.modelo || '').trim().slice(0, 160);
  const sku = (d.sku || '').trim().slice(0, 120), proveedor = (d.proveedor || '').trim().slice(0, 200);
  if (!marca && !modelo) throw new Error('Indica al menos la marca o el modelo del producto.');
  const [existentes] = await pool.query(
    `SELECT id, marca, modelo, proveedor_razon_social FROM auditor_opcion WHERE negocio_id = ? AND fila_id = ? AND estado <> 'descartada'`, [negocioId, filaId]) as any;
  const igual = (existentes as any[]).find(o => coincidenciaIdentidad({ marca: o.marca, modelo: o.modelo }, { marca, modelo }) === 'coincide'
    && (o.proveedor_razon_social || '').trim().toLowerCase() === proveedor.toLowerCase());
  if (igual) return igual.id;
  const ahora = ahoraChileSQL();
  const [ins] = await pool.query(
    `INSERT INTO auditor_opcion (negocio_id, fila_id, marca, modelo, sku_proveedor, proveedor_razon_social, via, estado, origen, creado_por, creado_por_nombre, creado_at, actualizado_at)
     VALUES (?, ?, ?, ?, ?, ?, 'completa', 'tanteo', 'manual', ?, ?, ?, ?)`,
    [negocioId, filaId, marca || null, modelo || null, sku || null, proveedor || null, actor.id, actor.nombre, ahora, ahora]) as any;
  await evento(negocioId, ins.insertId, 'opcion_creada', 'asistente', `Opción manual creada por ${actor.nombre}`);
  return ins.insertId as number;
}

/** ¿El producto de la ficha NO es de esta línea? Primero por palabras (puntuar ≥ 0,5 = sí es); si el nombre no alcanza decide la IA (la misma que rutea las fichas de Compras).
 *  Devuelve null si es de la línea o si no se pudo decidir (sin IA no se bloquea la subida), y la línea correcta (o ninguna) si no lo es. */
async function fichaNoEsDeLaLinea(p: ProductoNormalizado, linea: LineaCosteo, lineas: LineaCosteo[]): Promise<{ sugerida: { filaId: string; item: number; detalle: string } | null; motivo: string } | null> {
  if (puntuar(p, linea).puntaje >= 0.5) return null;
  try {
    const [s] = await sugerirLineas(
      [{ idx: p.idx, nombre: p.nombre || `${p.marca} ${p.modelo}`, precioNeto: null, cantidad: null, proveedor: '' }],
      lineas.map(l => ({ item: l.item, filaId: l.id, detalle: l.detalle, cantidad: l.cantidad, costoNeto: l.costoEstimadoNeto })));
    if (!s) return null;
    if (s.filaId === linea.id) return null;
    const otra = s.filaId ? lineas.find(l => l.id === s.filaId) : null;
    return { sugerida: otra ? { filaId: otra.id, item: otra.item, detalle: otra.detalle.slice(0, 120) } : null, motivo: s.motivo };
  } catch { return null; }
}

export type ResultadoFicha =
  | { estado: 'agregada'; opcionId: number; opcionCreada: boolean; avisos: string[] }
  | { estado: 'elegir_producto'; extraccionId: number; opcionId: number | null; productos: Array<{ idx: number; nombre: string }>; motivo: string }
  | { estado: 'linea_distinta'; extraccionId: number; productoIdx: number; marca: string; modelo: string; nombre: string; lineaElegida: string; lineaSugerida: { filaId: string; item: number; detalle: string } | null; motivo: string }
  | { estado: 'producto_distinto'; extraccionId: number; opcionId: number; productoIdx: number; marca: string; modelo: string; modeloOpcion: string; parecido: boolean }
  | { estado: 'error'; error: string };

/** El Lector lee UNA sola vez cada documento. */
export async function leerFicha(negocioId: number, url: string, nombre: string): Promise<{ error: string } | { extraccionId: number; productos: ProductoNormalizado[] }> {
  const [previas] = await pool.query(`SELECT id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url = ? AND error IS NULL AND modo = 'completo' ORDER BY id DESC LIMIT 1`, [negocioId, url]) as any;
  let extraccionId: number;
  if ((previas as any[]).length) extraccionId = (previas as any[])[0].id;
  else {
    const lectura = await leerYGuardarDocumento({ negocioId, url, nombre, modo: 'completo' });
    if (lectura.error) return { error: `No se pudo leer la ficha: ${lectura.error}` };
    extraccionId = lectura.id;
  }
  const ex = await extraccionPorId(extraccionId);
  if (!ex?.data) return { error: 'La ficha se leyó, pero la extracción quedó vacía.' };
  const productos = normalizarExtraccion(ex.data).filter(p => !p.esCargo);
  if (productos.length === 0) return { error: 'No se encontró ningún producto en la ficha (¿es un documento legible?).' };
  return { extraccionId, productos };
}

export type ResultadoReparto =
  | { estado: 'asignada'; opcionIds: number[]; filaId: string; creada: boolean }
  | { estado: 'sin_asignar'; motivo: string; filaId: string | null }
  | { estado: 'error'; error: string };

/** Ficha subida sin elegir destino: el sistema busca su opción (o su línea). Lo que no queda claro se deja sin asignar, con el porqué. */
export async function repartirFicha(params: { negocioId: number; url: string; nombre: string; actor: Actor }): Promise<ResultadoReparto> {
  const { negocioId, url, nombre, actor } = params;
  const leida = await leerFicha(negocioId, url, nombre);
  if ('error' in leida) return { estado: 'error', error: leida.error };
  const lineas = lineasAuditables(await cargarEstadoCosteo(negocioId));
  const [rows] = await pool.query(`SELECT id, fila_id, marca, modelo, sku_proveedor FROM auditor_opcion WHERE negocio_id = ? AND estado NOT IN ('descartada','en_aprobacion','aprobada')`, [negocioId]) as any;
  const opciones = (rows as any[]).filter(o => lineas.some(l => l.id === o.fila_id))
    .map(o => ({ id: o.id as number, filaId: o.fila_id as string, marca: o.marca, modelo: o.modelo, sku: o.sku_proveedor }));

  let destino = destinoDeFicha(leida.productos, opciones);
  // Su cotización puede estar leída pero sin ítem: la ficha y la cotización del mismo modelo van juntas.
  const suCotizacion = 'opcionIds' in destino ? null : cotizacionDeFicha(leida.productos, await cotizadosSinItem(negocioId));
  const ponerCotizacion = async (c: CotizadoSinItem) => ({ opcionIds: [await enFilaDelNegocio(negocioId, () => asignarProductoALinea(negocioId, c.extraccionId, c.idx, c.filaId!, actor))] });
  if (suCotizacion && seAsignaSola(suCotizacion, lineas.length)) destino = await ponerCotizacion(suCotizacion);
  if ('buscarLinea' in destino) {
    const p = leida.productos[0];
    const [s] = await sugerirLineas(
      [{ idx: p.idx, nombre: p.nombre, precioNeto: null, cantidad: null, proveedor: '' }],
      lineas.map(l => ({ item: l.item, filaId: l.id, detalle: l.detalle, cantidad: l.cantidad, costoNeto: l.costoEstimadoNeto })), negocioId).catch(() => []);
    destino = destinoDeFicha(leida.productos, opciones, s && seAsignaSola(s, lineas.length) ? s.filaId : null);
    // Cotización y ficha, leídas por separado, apuntan al mismo ítem: eso basta.
    if (suCotizacion?.filaId && s?.filaId === suCotizacion.filaId) destino = await ponerCotizacion(suCotizacion);
  }
  if (!('opcionIds' in destino)) {
    const filaId = 'filaId' in destino ? destino.filaId ?? null : null, modelo = leida.productos.length === 1 ? leida.productos[0].modelo : '';
    if (suCotizacion) return { estado: 'sin_asignar', filaId, motivo: `Su cotización es la de ${suCotizacion.proveedor || suCotizacion.nombre}, que todavía no tiene ítem. Dile su ítem en Cotizaciones y la ficha se une sola.` };
    // Regla del dueño (28-dic-2026): una ficha va siempre con su cotización; sin ella no nace una opción, queda esperando.
    if (filaId) return { estado: 'sin_asignar', filaId, motivo: `${modelo ? `Ninguna cotización trae el modelo ${modelo}` : 'No se encontró su cotización'}. Sube la cotización de ese proveedor y se unen solas.` };
  }
  if ('motivo' in destino) return { estado: 'sin_asignar', motivo: destino.motivo, filaId: destino.filaId ?? null };

  const destinos = 'opcionIds' in destino ? destino.opcionIds.map(opcionId => ({ opcionId })) : [];
  const opcionIds: number[] = []; let creada = false, motivo = '';
  for (const d of destinos) {
    const r = await agregarFichaAOpcion({ negocioId, url, nombre, actor, ...d });
    if (r.estado === 'agregada') { opcionIds.push(r.opcionId); creada = creada || r.opcionCreada; }
    else motivo = r.estado === 'error' ? r.error : 'Hay que confirmar a qué producto corresponde.';
  }
  if (!opcionIds.length) return { estado: 'sin_asignar', motivo, filaId: null };
  return { estado: 'asignada', opcionIds, filaId: (await opcionDe(negocioId, opcionIds[0])).fila_id, creada };
}

/** Sube una FICHA TÉCNICA (PDF o imagen) a una opción — o a una línea, y entonces la opción nace de la ficha —. El Lector la lee en modo
 *  COMPLETO (todas las características) y queda como respaldo `ficha_tecnica` (origen FICHA para el verificador técnico). Una ficha no
 *  trae precio, así que nunca sostiene el costo. Antes de aceptarla se confirma que corresponde al producto de la opción (Prompt 4 v2.0
 *  Parte III): otro modelo → evento `producto_cambiado` y NO se usa contra la opción; catálogo con varios modelos → hay que elegir. */
export async function agregarFichaAOpcion(params: {
  negocioId: number; opcionId?: number | null; filaId?: string | null; url: string; nombre: string;
  productoIdx?: number | null; forzar?: boolean; actor: Actor;
}): Promise<ResultadoFicha> {
  const { negocioId, url, nombre, actor, forzar = false } = params;
  let opcion: any = null, filaId = params.filaId || null;
  if (params.opcionId) { opcion = await opcionDe(negocioId, params.opcionId); filaId = opcion.fila_id; }
  if (!filaId) return { estado: 'error', error: 'Indica la opción o el ítem al que pertenece la ficha.' };
  if (opcion?.estado === 'descartada') return { estado: 'error', error: 'La opción está descartada: restáurala antes de subirle una ficha.' };
  if (opcion && ['en_aprobacion', 'aprobada'].includes(opcion.estado)) return { estado: 'error', error: 'La opción ya está en aprobación: pide rechazarla antes de cambiar sus documentos.' };
  const lineasAud = lineasAuditables(await cargarEstadoCosteo(negocioId));
  const lineaElegida = lineasAud.find(l => l.id === filaId);
  if (!lineaElegida) return { estado: 'error', error: 'Ese ítem no existe en el Costeo de este negocio.' };

  const leida = await leerFicha(negocioId, url, nombre);
  if ('error' in leida) return { estado: 'error', error: leida.error };
  const { extraccionId, productos } = leida;

  const idOpcion = { marca: opcion?.marca, modelo: opcion?.modelo, sku: opcion?.sku_proveedor };
  let elegido = params.productoIdx != null ? productos.find(p => p.idx === params.productoIdx) : undefined;
  if (params.productoIdx != null && !elegido) return { estado: 'error', error: 'Ese producto no está en la ficha.' };
  if (!elegido) {
    if (opcion) {
      const coinciden = productos.filter(p => coincidenciaIdentidad(idOpcion, p) === 'coincide');
      if (coinciden.length === 1) elegido = coinciden[0];
      else if (coinciden.length > 1) return { estado: 'elegir_producto', extraccionId, opcionId: opcion.id, productos: coinciden.map(p => ({ idx: p.idx, nombre: p.nombre })), motivo: 'Hay más de un producto que calza con la opción: elige el que corresponde.' };
      else if (productos.length === 1) {
        const c = coincidenciaIdentidad(idOpcion, productos[0]);
        if (c === 'distinto' && !forzar && !fichaCitaElModeloEnElNombre(nombre, { modelo: opcion.modelo, sku: opcion.sku_proveedor }, productos[0])) {
          await evento(negocioId, opcion.id, 'producto_cambiado', 'sistema', `La ficha "${nombre}" es de ${productos[0].marca} ${productos[0].modelo}; la opción es ${opcion.marca || ''} ${opcion.modelo || ''}. No se usó contra la opción.`);
          return { estado: 'producto_distinto', extraccionId, opcionId: opcion.id, productoIdx: productos[0].idx, marca: productos[0].marca, modelo: productos[0].modelo, modeloOpcion: [opcion.marca, opcion.modelo].filter(Boolean).join(' '), parecido: modelosParecidos(idOpcion, productos[0]) };
        }
        elegido = productos[0];
      } else return { estado: 'elegir_producto', extraccionId, opcionId: opcion.id, productos: productos.map(p => ({ idx: p.idx, nombre: p.nombre })), motivo: 'El documento trae varios modelos y ninguno calza con la opción: elige la columna que corresponde (o sube la ficha del modelo correcto).' };
    } else if (productos.length === 1) elegido = productos[0];
    else return { estado: 'elegir_producto', extraccionId, opcionId: null, productos: productos.map(p => ({ idx: p.idx, nombre: p.nombre })), motivo: 'El documento trae varios modelos: elige para cuál es esta opción.' };
  }

  // Subida a una LÍNEA (sin opción de partida): la ficha tiene que ser de lo que esa línea pide. Si la persona se equivocó de línea, se le dice y se le ofrece la correcta.
  if (!opcion && !forzar) {
    const dudosa = await fichaNoEsDeLaLinea(elegido, lineaElegida, lineasAud);
    if (dudosa) return { estado: 'linea_distinta', extraccionId, productoIdx: elegido.idx, marca: elegido.marca, modelo: elegido.modelo, nombre: elegido.nombre, lineaElegida: lineaElegida.detalle.slice(0, 120), lineaSugerida: dudosa.sugerida, motivo: dudosa.motivo };
  }

  const avisos: string[] = [];
  let opcionCreada = false;
  if (!opcion) {
    // Sin opción de partida: si la línea ya tiene una del mismo producto, la ficha se suma a esa; si no, nace la opción de la ficha.
    const [existentes] = await pool.query(`SELECT * FROM auditor_opcion WHERE negocio_id = ? AND fila_id = ? AND estado NOT IN ('descartada','en_aprobacion','aprobada')`, [negocioId, filaId]) as any;
    opcion = (existentes as any[]).find(o => coincidenciaIdentidad({ marca: o.marca, modelo: o.modelo, sku: o.sku_proveedor }, elegido!) === 'coincide') || null;
    if (!opcion) {
      if (!elegido.marca && !elegido.modelo) return { estado: 'error', error: 'La ficha no dice la marca ni el modelo del producto: crea la opción a mano (marca y modelo) y súbela ahí.' };
      const id = await crearOpcionManual(negocioId, filaId, { marca: elegido.marca, modelo: elegido.modelo, sku: elegido.sku }, actor);
      await pool.query(`UPDATE auditor_opcion SET origen = 'ficha', version_producto = ? WHERE id = ?`, [elegido.version || null, id]);
      opcion = await opcionDe(negocioId, id);
      opcionCreada = true;
    }
  } else if (coincidenciaIdentidad(idOpcion, elegido) === 'sin_dato' && (idOpcion.marca || idOpcion.modelo)) {
    avisos.push('La ficha no identifica claramente el modelo: se usó porque nada la contradice. Revisa que sea la del producto.');
  }

  const [ya] = await pool.query(`SELECT id, vigente FROM auditor_respaldo WHERE opcion_id = ? AND documento_url = ? AND producto_idx = ?`, [opcion.id, url, elegido.idx]) as any;
  // La ficha ya estuvo en esta opción y se quitó (o se movió a otra): vuelve a quedar vigente.
  if ((ya as any[]).length && !(ya as any[])[0].vigente) {
    await pool.query(`UPDATE auditor_respaldo SET vigente = 1 WHERE id = ?`, [(ya as any[])[0].id]);
    await evento(negocioId, opcion.id, 'documento_nuevo', 'asistente', `Ficha técnica vuelve a usarse: ${nombre} (${actor.nombre})`);
  }
  if (!(ya as any[]).length) {
    const ahora = ahoraChileSQL();
    const [r] = await pool.query(
      `INSERT INTO auditor_respaldo (opcion_id, negocio_id, tipo, url, documento_url, documento_nombre, precio_declarado, precio_iva, vigente, sostiene_costo,
         origen, cargado_por, cargado_por_nombre, cargado_at, extraccion_id, producto_idx)
       VALUES (?, ?, 'ficha_tecnica', NULL, ?, ?, NULL, 'no_declarado', 1, 0, 'ficha', ?, ?, ?, ?, ?)`,
      [opcion.id, negocioId, url, nombre.slice(0, 300), actor.id, actor.nombre, ahora, extraccionId, elegido.idx]) as any;
    await pool.query(`UPDATE auditor_extraccion SET opcion_id = ?, respaldo_id = ? WHERE id = ? AND opcion_id IS NULL`, [opcion.id, r.insertId, extraccionId]).catch(() => { /* la extracción puede servir a varias opciones */ });
    // Lo que la opción no traía (manual sin modelo, por ejemplo) se completa desde la ficha; nunca se pisa lo que ya tenía.
    await pool.query(
      `UPDATE auditor_opcion SET marca = COALESCE(NULLIF(marca, ''), ?), modelo = COALESCE(NULLIF(modelo, ''), ?), version_producto = COALESCE(NULLIF(version_producto, ''), ?),
         sku_proveedor = COALESCE(NULLIF(sku_proveedor, ''), ?), actualizado_at = ? WHERE id = ?`,
      [elegido.marca || null, elegido.modelo || null, elegido.version || null, elegido.sku || null, ahoraChileSQL(), opcion.id]);
    await evento(negocioId, opcion.id, 'documento_nuevo', 'lector', `Ficha técnica: ${nombre}`);
  }
  return { estado: 'agregada', opcionId: opcion.id, opcionCreada, avisos };
}

/** Deja de usar una ficha técnica en una opción (se subió a la equivocada, o se movió a otra). No borra el archivo ni la lectura: el respaldo
 *  queda no vigente y el evento dice quién lo quitó. Las comparaciones técnicas hechas con la ficha se retiran (ver retirarComparacionesConFicha). */
// ── Complementos de una opción (26-oct-2026, caso 1414396-26-LP26 línea 7: horno + osmosis + enchufe + bandejas + instalación + envío) ──
const ESTADOS_SIN_CAMBIO_DE_COSTO = ['descartada', 'definitiva', 'en_aprobacion', 'aprobada'];
type Reparto = { cantidad: number; unidadesItem: number };
const detalleDeReparto = (unitario: number, r: Reparto) =>
  `${r.cantidad} × $${Math.round(unitario).toLocaleString('es-CL')}${r.unidadesItem > 1 ? `, repartido en ${r.unidadesItem} unidades` : ''}`;

/** Suma a la opción un producto o cargo de la MISMA cotización que sostiene su costo (el monto lo calcula el servidor desde la extracción),
 *  o un cargo a mano (`manual`: nombre, monto y entre cuántas unidades se reparte, con motivo). */
export async function ponerComplemento(negocioId: number, opcionId: number, clave: string, actor: Actor,
  manual?: { nombre: string; monto: number; unidades: number; motivo: string }, reparto?: Reparto): Promise<{ nombre: string; porUnidad: number }> {
  const o = await opcionDe(negocioId, opcionId);
  if (ESTADOS_SIN_CAMBIO_DE_COSTO.includes(o.estado)) throw new Error('La opción ya está firmada, en aprobación, aprobada o descartada: quítale la firma (o restáurala) antes de cambiar su costo.');
  const at = ahoraChileSQL();
  if (manual) {
    const nombre = (manual.nombre || '').trim().slice(0, 160), monto = Math.round(Number(manual.monto)), unidades = Math.max(1, Math.round(Number(manual.unidades) || 1));
    const motivo = (manual.motivo || '').trim().slice(0, 300);
    if (nombre.length < 2) throw new Error('Escribe qué es el cargo (por ejemplo «Envío»).');
    if (!(monto > 0)) throw new Error('El monto del cargo debe ser mayor que cero.');
    if (motivo.length < 8) throw new Error('Escribe de dónde sale el monto (por ejemplo «envío de la cotización, línea aparte»).');
    const c = { accion: 'poner', clave: `m:${Date.now()}`, tipo: 'manual', nombre, montoDoc: monto, cantidadDoc: null, porUnidad: Math.round(monto / unidades),
      detalle: `$${monto.toLocaleString('es-CL')}${unidades > 1 ? ` repartido en ${unidades} unidades` : ''} · ${motivo}`, por: actor.nombre, at };
    await evento(negocioId, opcionId, 'complemento', 'asistente', JSON.stringify(c));
    return { nombre, porUnidad: c.porUnidad };
  }
  const [rs] = await pool.query(
    `SELECT extraccion_id, producto_idx FROM auditor_respaldo WHERE opcion_id = ? AND vigente = 1 AND tipo NOT IN ('ficha_tecnica','link_web')
       AND extraccion_id IS NOT NULL AND producto_idx IS NOT NULL ORDER BY sostiene_costo DESC, id DESC LIMIT 1`, [opcionId]) as any;
  const r = (rs as any[])[0];
  if (!r) throw new Error('Esta opción no tiene una cotización leída de donde sumar productos: usa «Otro cargo» para agregarlo a mano.');
  const ex = await extraccionPorId(r.extraccion_id);
  if (!ex?.data) throw new Error('No se pudo leer la cotización de esta opción.');
  const [evs] = await pool.query(`SELECT detalle FROM auditor_evento WHERE opcion_id = ? AND tipo = 'complemento' ORDER BY id`, [opcionId]) as any;
  const ya = new Set(plegarComplementos((evs as any[]).map(e => { try { return JSON.parse(e.detalle || '{}'); } catch { return {}; } })).map(c => c.clave));
  // «x:<extracción>:<idx>» = un producto de OTRA cotización (accesorios de otro proveedor): el monto sale de esa extracción, en la base de IVA de la principal.
  const mx = /^x:(\d+):(\d+)$/.exec(clave);
  let s: SugerenciaComplemento | undefined;
  let origen: { extraccionId: number; idx: number } = { extraccionId: Number(r.extraccion_id), idx: Number(clave.slice(2)) };
  if (mx) {
    if (ya.has(clave)) throw new Error('Ese complemento ya está sumado a la opción.');
    const exId = Number(mx[1]), idxX = Number(mx[2]);
    if (exId === Number(r.extraccion_id)) throw new Error('Ese producto es de la misma cotización de la opción: súmalo desde «La misma cotización también trae».');
    const exX = await extraccionPorId(exId);
    if (!exX?.data || exX.negocioId !== negocioId) throw new Error('Esa cotización no está en este negocio.');
    const principal = normalizarExtraccion(ex.data).find(x => x.idx === Number(r.producto_idx));
    const corr = (await correccionesDeCosto(negocioId)).get(opcionId);
    // Con `reparto` se pide el total sin repartir: el reparto lo hace la cantidad que eligió la persona.
    const unidades = !reparto && principal?.cantidadCotizada && principal.cantidadCotizada > 0 ? principal.cantidadCotizada : 1;
    const calc = sugerenciaDeOtraCotizacion(exX.data, exId, idxX, corr?.iva ?? principal?.iva, unidades, nombreDelProveedor(exX.data.salida.proveedor) || exX.documentoNombre);
    if ('error' in calc) throw new Error(calc.error);
    s = calc; origen = { extraccionId: exId, idx: idxX };
  } else {
    s = sugerenciasDeComplementos(ex.data, Number(r.producto_idx), ya).find(x => x.clave === clave);
  }
  if (!s) throw new Error(ya.has(clave) ? 'Ese complemento ya está sumado a la opción.' : 'Ese producto o cargo no está en la cotización de esta opción.');
  if (clave.startsWith('p:') || mx) {
    // Ese producto ya puede ser una OPCIÓN viva (al leer la cotización, el emparejador o la IA lo pusieron a competir en la línea): no puede
    // además sumarse, se contaría dos veces. Si está en la MISMA línea y sin firmar, se descarta solo (con su motivo); si no, se pide hacerlo a mano.
    const [otras] = await pool.query(
      `SELECT o.id, o.fila_id, o.estado FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id
        WHERE r.extraccion_id = ? AND r.producto_idx = ? AND r.vigente = 1 AND o.estado <> 'descartada' AND o.id <> ?`,
      [origen.extraccionId, origen.idx, opcionId]) as any;
    for (const otra of otras as any[]) {
      if (otra.fila_id !== o.fila_id || ['definitiva', 'en_aprobacion', 'aprobada'].includes(otra.estado))
        throw new Error(`«${s.nombre}» ya es una opción propia ${otra.fila_id !== o.fila_id ? 'en otro ítem' : 'firmada'}: descártala primero (si no, se contaría dos veces).`);
      await pool.query(`UPDATE auditor_opcion SET estado = 'descartada', motivo_descarte = ?, actualizado_at = ? WHERE id = ?`,
        [`Se sumó como complemento de la opción #${opcionId} (va junto con ese producto, no compite).`, ahoraChileSQL(), otra.id]);
      await evento(negocioId, otra.id, 'descartada', 'asistente', `Pasó a complemento de la opción #${opcionId} (${actor.nombre})`);
    }
  }
  if (reparto) {
    const unitario = (mx ? s.porUnidad : s.montoDoc) / (s.cantidadDoc || 1);
    s = { ...s, montoDoc: Math.round(unitario * reparto.cantidad), cantidadDoc: reparto.cantidad,
      porUnidad: porUnidadDePieza(unitario, reparto.cantidad, reparto.unidadesItem), detalle: detalleDeReparto(unitario, reparto) + (mx ? ' · otra cotización' : '') };
  }
  await evento(negocioId, opcionId, 'complemento', 'asistente', JSON.stringify({ accion: 'poner', ...s, por: actor.nombre, at }));
  return { nombre: s.nombre, porUnidad: s.porUnidad };
}

export async function quitarComplemento(negocioId: number, opcionId: number, clave: string, actor: Actor): Promise<void> {
  const o = await opcionDe(negocioId, opcionId);
  if (ESTADOS_SIN_CAMBIO_DE_COSTO.includes(o.estado)) throw new Error('La opción ya está firmada, en aprobación, aprobada o descartada: quítale la firma (o restáurala) antes de cambiar su costo.');
  await evento(negocioId, opcionId, 'complemento', 'asistente', JSON.stringify({ accion: 'quitar', clave: String(clave).slice(0, 40), por: actor.nombre, at: ahoraChileSQL() }));
  // Una pieza de conjunto (clave «o:<id>») vuelve a ser opción propia de la línea.
  const m = /^o:(\d+)$/.exec(String(clave));
  if (m) {
    await restaurarOpcion(negocioId, Number(m[1])).catch(() => { /* ya no existe o ya estaba viva */ });
    await pool.query(`DELETE FROM auditor_verificacion_tecnica WHERE opcion_id = ?`, [opcionId]);   // la comparación incluía los documentos de la pieza
  }
}

/** CONJUNTO (7-dic-2026, 1434-38-LE26 línea 2.3: mueble + carro + cilindro, un link por pieza): una línea que se arma con varias piezas
 *  NO es una competencia entre opciones. La opción `piezaId` pasa a ser un complemento de la opción `principalId` (su costo neto por unidad se
 *  suma al de la principal, en la base de IVA de esta) y queda descartada con su motivo. Todo lo demás (costo verificado, margen, firma, anexos)
 *  sigue usando el complemento, que ya existía. «Quitar» el complemento devuelve la pieza a la línea como opción propia. */
export async function unirOpcionComoPieza(negocioId: number, licitacionCodigo: string, principalId: number, piezaId: number, actor: Actor, reparto?: Reparto): Promise<{ nombre: string; porUnidad: number }> {
  if (principalId === piezaId) throw new Error('Elige otra opción del ítem como pieza.');
  const [p, q] = [await opcionDe(negocioId, principalId), await opcionDe(negocioId, piezaId)];
  if (p.fila_id !== q.fila_id) throw new Error('La pieza y la opción principal tienen que ser del mismo ítem.');
  for (const [o, que] of [[p, 'La opción principal'], [q, 'La pieza']] as const)
    if (ESTADOS_SIN_CAMBIO_DE_COSTO.includes(o.estado)) throw new Error(`${que} ya está firmada, en aprobación, aprobada o descartada: quítale la firma (o restáurala) antes de unirlas.`);
  const panel = await armarPanelAuditor(negocioId, licitacionCodigo);
  const dtos = panel.lineas.flatMap(l => l.opciones);
  const dp = dtos.find(x => x.id === principalId), dq = dtos.find(x => x.id === piezaId);
  const neto = dq?.verificacion?.costoNetoUnitario;
  if (!dp?.producto || dp.producto.precio == null) throw new Error('La opción principal todavía no tiene un precio legible: sube su cotización o ingresa el precio antes de sumarle piezas.');
  if (neto == null || !(neto > 0)) throw new Error('La pieza no tiene un precio verificado: corrige su precio o su IVA antes de sumarla.');
  const unitario = dp.producto.iva === 'incluido' ? neto * 1.19 : neto;   // el complemento comparte la base de IVA de la principal
  const porUnidad = reparto ? porUnidadDePieza(unitario, reparto.cantidad, reparto.unidadesItem) : Math.round(unitario);
  const nombre = ([q.marca, q.modelo].filter(Boolean).join(' ') || dq?.producto?.nombre || 'Pieza').slice(0, 160);
  const urlPieza = dq?.respaldos.find(r => r.url)?.url || '';
  const motivo = `pieza del conjunto, opción #${piezaId}${urlPieza ? ` (${hostDe(urlPieza)})` : ''}`;
  const at = ahoraChileSQL();
  await evento(negocioId, principalId, 'complemento', 'asistente', JSON.stringify({ accion: 'poner', clave: `o:${piezaId}`, tipo: 'manual', nombre,
    montoDoc: porUnidad, cantidadDoc: reparto?.cantidad ?? null, porUnidad, detalle: `${reparto ? detalleDeReparto(unitario, reparto) : `$${Math.round(neto).toLocaleString('es-CL')} neto`} · ${motivo}`, por: actor.nombre, at }));
  // La comparación técnica guardada era solo con los documentos de la principal: ya no vale (ahora cuentan también los de la pieza) y se rehace.
  await pool.query(`DELETE FROM auditor_verificacion_tecnica WHERE opcion_id = ?`, [principalId]);
  const razon = `Es una pieza del conjunto de la opción #${principalId} (se suma a su costo, no compite).`;
  await pool.query(`UPDATE auditor_opcion SET estado = 'descartada', motivo_descarte = ?, actualizado_at = ? WHERE id = ?`, [razon, at, piezaId]);
  await evento(negocioId, piezaId, 'descartada', 'asistente', `${razon} (${actor.nombre})`);
  return { nombre, porUnidad };
}

/** Junta solas las piezas de cada ítem con su equipo principal (ver auditor-conjunto.ts). No toca opciones firmadas o en aprobación,
 *  piezas sin precio confirmado o sin cantidad cotizada, ni lo que alguien ya separó a mano. Un fallo aquí nunca bota la carga. */
export async function juntarPiezasDeItems(negocioId: number, licitacionCodigo: string, actor: Actor): Promise<number> {
  let juntadas = 0;
  try {
    const panel = await armarPanelAuditor(negocioId, licitacionCodigo);
    const [evs] = await pool.query(`SELECT detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'complemento'`, [negocioId]) as any;
    const separadas = new Set((evs as any[]).map(e => { try { const d = JSON.parse(e.detalle); return d.accion === 'quitar' ? String(d.clave) : ''; } catch { return ''; } }));
    const porClasificar = panel.lineas.map(linea => ({ linea, vivas: linea.opciones.filter(o => !ESTADOS_SIN_CAMBIO_DE_COSTO.includes(o.estado) && o.producto?.precio != null && (o.verificacion?.costoNetoUnitario ?? 0) > 0) }))
      .filter(x => x.vivas.length >= 2);
    const clasificados: Array<{ linea: LineaAuditorDTO; vivas: OpcionDTO[]; conjunto: NonNullable<Awaited<ReturnType<typeof clasificarConjunto>>> }> = [];
    const cola = [...porClasificar];   // la IA de a 3; los cambios en la base, abajo y de a uno
    await Promise.all(Array.from({ length: 3 }, async () => { for (let x = cola.shift(); x; x = cola.shift()) {
      const { linea, vivas } = x;
      const conjunto = await clasificarConjunto(linea.detalle, vivas.map(o => ({ id: o.id, nombre: [o.marca, o.modelo, o.producto!.nombre].filter(Boolean).join(' '),
        precioNeto: o.verificacion!.costoNetoUnitario!, proveedor: o.proveedorRazonSocial || '' })))
        .catch(e => { console.warn('[auditor-opciones] juntar piezas:', e instanceof Error ? e.message : e); return null; });
      if (conjunto) clasificados.push({ linea, vivas, conjunto });
    } }));
    const pedidas = clasificados.length ? await conLoQuePiden(negocioId, lineasAuditables(await cargarEstadoCosteo(negocioId))) : [];
    for (const { linea, vivas, conjunto } of clasificados) {
      const equipo = vivas.find(o => o.id === conjunto.principalId)!;
      for (const id of conjunto.incluidas) {
        const [antes] = await pool.query(`SELECT 1 FROM auditor_evento WHERE opcion_id = ? AND tipo = 'descartada' LIMIT 1`, [id]) as any;
        if ((antes as any[]).length) continue;   // ya se descartó una vez y alguien la recuperó: manda la persona
        await descartarOpcion(negocioId, id, `Es solo una pieza que «${equipo.producto!.nombre}» de ${equipo.proveedorRazonSocial || 'otro proveedor'} ya trae incluida. Si la necesitas, recupérala.`);
        // Su producto queda resuelto: sin esto seguía contando como «1 producto por asignar a un ítem». Si se recupera la opción, vuelve a su ítem.
        for (const r of vivas.find(o => o.id === id)!.respaldos) if (r.vigente && r.extraccionId != null && r.productoIdx != null)
          await ignorarProductoSinLinea(negocioId, r.extraccionId, r.productoIdx, true, actor, `Ya viene incluido en «${equipo.producto!.nombre}».`);
      }
      const unidadesItem = linea.cantidad && linea.cantidad > 0 ? linea.cantidad : 1;
      for (const id of conjunto.piezas) {
        const pieza = vivas.find(o => o.id === id)!, cantidad = pieza.producto!.cantidadCotizada;
        if (separadas.has(`o:${id}`) || !cantidad) continue;
        // 2422-194-LE26: 380 canaletas se sumaron a un gancho de $787 y quedó en $8.541. Lo que las bases piden en otro ítem, o cuesta más que el equipo, no es su pieza.
        if (esDeOtroItem(pieza.producto!, linea.filaId, pedidas) || porUnidadDePieza(pieza.verificacion!.costoNetoUnitario!, cantidad, unidadesItem) > equipo.verificacion!.costoNetoUnitario!) continue;
        await unirOpcionComoPieza(negocioId, licitacionCodigo, conjunto.principalId, id, { ...actor, nombre: `${actor.nombre} (juntada sola)` }, { cantidad, unidadesItem });
        juntadas++;
      }
    }
  } catch (e) { console.warn('[auditor-opciones] juntar piezas:', e instanceof Error ? e.message : e); }
  return juntadas;
}

export async function quitarFichaDeOpcion(negocioId: number, respaldoId: number, actor: Actor, motivo = ''): Promise<{ opcionId: number; filaId: string }> {
  const [rows] = await pool.query(
    `SELECT r.id, r.tipo, r.vigente, r.documento_nombre, r.cargado_at, o.id AS opcion_id, o.fila_id, o.estado FROM auditor_respaldo r JOIN auditor_opcion o ON o.id = r.opcion_id
      WHERE r.id = ? AND r.negocio_id = ?`, [respaldoId, negocioId]) as any;
  const r = (rows as any[])[0];
  if (!r) throw new Error('Esa ficha no está en este negocio.');
  if (r.tipo !== 'ficha_tecnica') throw new Error('Solo se pueden quitar fichas técnicas (las cotizaciones se manejan desde su tarjeta).');
  if (['en_aprobacion', 'aprobada'].includes(r.estado)) throw new Error('La opción ya está en aprobación: pide rechazarla antes de cambiar sus documentos.');
  if (r.vigente) {
    await pool.query(`UPDATE auditor_respaldo SET vigente = 0 WHERE id = ?`, [respaldoId]);
    const retiradas = await retirarComparacionesConFicha(r.opcion_id, r.cargado_at);
    await evento(negocioId, r.opcion_id, 'documento_quitado', 'asistente', `Ficha técnica quitada: ${r.documento_nombre || ''}${motivo ? ` — ${motivo}` : ''} (${actor.nombre})${retiradas ? `. Se retiraron ${retiradas} comparación(es) técnica(s) hechas con ella.` : ''}`);
  }
  return { opcionId: r.opcion_id, filaId: r.fila_id };
}

/** Una comparación técnica hecha cuando la ficha ya estaba cargada pudo apoyarse en ella: al quitar la ficha deja de valer y se retira
 *  (seguía mostrando «cumplen» y «por resolver» de un documento que ya no está — caso del 27-oct-2026). Las anteriores a la ficha no la
 *  vieron y se conservan; si no queda ninguna, la opción vuelve a «sin comparar» hasta que se compare de nuevo. */
async function retirarComparacionesConFicha(opcionId: number, fichaCargadaAt: string | Date | null): Promise<number> {
  const [del] = fichaCargadaAt
    ? await pool.query(`DELETE FROM auditor_verificacion_tecnica WHERE opcion_id = ? AND creado_at >= ?`, [opcionId, fichaCargadaAt]) as any
    : await pool.query(`DELETE FROM auditor_verificacion_tecnica WHERE opcion_id = ?`, [opcionId]) as any;
  return del?.affectedRows ?? 0;
}

// ── Links: captura fechada → Lector → opción en TANTEO ───────────────────────────────────────────
async function guardarCaptura(negocioId: number, cap: Awaited<ReturnType<typeof visitarLinks>>[number], origen: 'alta' | 'pasada_final'): Promise<number> {
  const hash = createHash('sha256').update(cap.texto || '').digest('hex');
  const [r] = await pool.query(
    `INSERT INTO auditor_captura (negocio_id, url, url_final, estado_link, http_status, titulo, texto, hash_texto, imagen, metodo, origen, capturado_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [negocioId, cap.url.slice(0, 1000), cap.urlFinal ? cap.urlFinal.slice(0, 1000) : null, cap.estado, cap.httpStatus, (cap.titulo || '').slice(0, 400),
      cap.texto, hash, cap.imagen, cap.metodo, origen, cap.capturadoAt]) as any;
  return r.insertId as number;
}

/** Opción cuyo link no se pudo leer (caído, redirige, sin texto): queda registrada igual — eso también es evidencia —
 *  y la verificación la marca SIN RESPALDO con su ruta de salida. */
async function crearOpcionSinLectura(negocioId: number, filaId: string, url: string, titulo: string, capturaId: number, actor: Actor): Promise<number> {
  const ahora = ahoraChileSQL();
  const [ins] = await pool.query(
    `INSERT INTO auditor_opcion (negocio_id, fila_id, proveedor_razon_social, via, estado, origen, creado_por, creado_por_nombre, creado_at, actualizado_at)
     VALUES (?, ?, ?, 'completa', 'tanteo', 'link', ?, ?, ?, ?)`, [negocioId, filaId, hostDe(url) || null, actor.id, actor.nombre, ahora, ahora]) as any;
  const opcionId = ins.insertId as number;
  const [r] = await pool.query(
    `INSERT INTO auditor_respaldo (opcion_id, negocio_id, tipo, url, documento_nombre, precio_iva, vigente, sostiene_costo, origen, cargado_por, cargado_por_nombre, cargado_at)
     VALUES (?, ?, 'link_web', ?, ?, 'no_declarado', 1, 1, 'sistema', ?, ?, ?)`, [opcionId, negocioId, url, titulo.slice(0, 300) || null, actor.id, actor.nombre, ahora]) as any;
  await pool.query(`UPDATE auditor_captura SET opcion_id = ?, respaldo_id = ? WHERE id = ?`, [opcionId, r.insertId, capturaId]);
  await evento(negocioId, opcionId, 'documento_nuevo', 'sistema', `Link ${hostDe(url)} sin lectura`);
  return opcionId;
}

/** El asistente registra un link de tanteo en una línea. El SISTEMA visita la página y guarda la captura fechada; el Lector
 *  extrae precio, IVA, marca, modelo y especificaciones (el modelo no navega); se crea la opción en TANTEO. */
export async function agregarLinkALinea(negocioId: number, filaId: string, urlEntrada: string, actor: Actor): Promise<{ opcionId: number | null; estadoLink: string; error: string | null }> {
  const lineas = lineasAuditables(await cargarEstadoCosteo(negocioId));
  if (!lineas.some(l => l.id === filaId)) throw new Error('Ese ítem no existe en el Costeo de este negocio.');
  const url = normalizarUrl(urlEntrada);
  try { new URL(url); } catch { throw new Error('El link no es una dirección válida.'); }
  // Un mismo link no se registra dos veces en la misma línea.
  const [ya] = await pool.query(
    `SELECT o.id FROM auditor_opcion o JOIN auditor_respaldo r ON r.opcion_id = o.id WHERE o.negocio_id = ? AND o.fila_id = ? AND o.estado <> 'descartada' AND r.url = ? LIMIT 1`, [negocioId, filaId, url]) as any;
  if ((ya as any[]).length) return { opcionId: (ya as any[])[0].id, estadoLink: 'ya_registrado', error: null };

  // Un link que es directamente un PDF o imagen es una FICHA, no una opción: se suma a la opción de la misma tienda (o a la única de la línea).
  if (esLinkDeArchivo(url)) {
    try { await comprobarArchivoPublico(url); } catch (e: any) { return { opcionId: null, estadoLink: 'archivo', error: e.message }; }
    const [ops] = await pool.query(
      `SELECT o.id, (SELECT r.url FROM auditor_respaldo r WHERE r.opcion_id = o.id AND r.tipo = 'link_web' AND r.url IS NOT NULL ORDER BY r.id DESC LIMIT 1) AS link
       FROM auditor_opcion o WHERE o.negocio_id = ? AND o.fila_id = ? AND o.estado NOT IN ('descartada','en_aprobacion','aprobada')`, [negocioId, filaId]) as any;
    const filas = ops as any[];
    const host = hostDe(url);
    const mismaTienda = filas.filter(o => o.link && hostDe(o.link) === host);
    const destino = mismaTienda.length === 1 ? mismaTienda[0] : filas.length === 1 ? filas[0] : null;
    const nombre = decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || 'ficha');
    const res = await agregarFichaAOpcion({ negocioId, opcionId: destino?.id ?? null, filaId, url, nombre, actor });
    if (res.estado === 'agregada') return { opcionId: res.opcionId, estadoLink: 'ficha_agregada', error: null };
    return { opcionId: null, estadoLink: 'archivo', error: res.estado === 'error' ? res.error : 'El archivo no se pudo asignar solo a una opción: súbelo como ficha desde la opción que corresponde.' };
  }
  const [cap] = await visitarLinks([url]);
  const capturaId = await guardarCaptura(negocioId, cap, 'alta');
  if (cap.estado === 'caido' || cap.estado === 'redirige' || cap.estado === 'login') {
    // Un link que no abre no es una opción: se le avisa a quien lo pegó y no queda una columna vacía en la línea.
    const porque = cap.estado === 'caido' ? 'La página no carga o el producto ya no existe.' : cap.estado === 'login' ? 'La página pide iniciar sesión, el sistema no puede verla.' : 'El link lleva a otra página (el producto ya no está ahí).';
    return { opcionId: null, estadoLink: cap.estado, error: `${porque} Prueba con otro link, sube la cotización o la ficha técnica del producto.` };
  }
  const lectura = await leerYGuardarPaginaWeb({ negocioId, url, titulo: cap.titulo, texto: cap.texto, modo: 'completo' });
  const ex = lectura.error ? null : await extraccionPorId(lectura.id);
  const productos = ex?.data ? normalizarExtraccion(ex.data) : [];
  const idxPrincipal = Math.max(0, (ex?.data?.salida.productos || []).findIndex(p => p.es_producto_principal));
  if (!ex?.data || ex.data.salida.documento?.es_listado_web || !productos[idxPrincipal] || productos[idxPrincipal].precio == null) {
    const opcionId = await crearOpcionSinLectura(negocioId, filaId, url, cap.titulo, capturaId, actor);
    // Tiendas que no publican precio («Añadir al cotizador», «Solicitar cotización por WhatsApp»): no es un fallo de lectura, el precio no está en la página.
    const sinPrecioPublicado = /cotiz|no (?:es )?visible|no publicad|consult/i.test(JSON.stringify(ex?.data?.salida.productos?.[0]?.comercial?.precios ?? []) + ' ' + (cap.texto || '').slice(0, 6000)) && !/\$\s?[1-9]\d{2,}/.test(cap.texto || '');
    return { opcionId, estadoLink: cap.estado, error: lectura.error || (ex?.data?.salida.documento?.es_listado_web ? 'La página es un listado, no la ficha de un producto.'
      : sinPrecioPublicado ? 'Esta tienda no publica el precio (pide cotización): sube la cotización del proveedor o ingresa el precio a mano.' : 'No se encontró un precio legible en la página.') };
  }
  const { opcionId } = await crearOpcionDesdeProducto({
    negocioId, filaId, extraccionId: lectura.id, productoIdx: idxPrincipal, data: ex.data, documentoUrl: url,
    documentoNombre: cap.titulo || hostDe(url), actor, link: { capturaId },
  });
  return { opcionId, estadoLink: cap.estado, error: null };
}

// ── Ficha técnica que ofrece la página del link ───────────────────────────────────────────────────
const cacheFichasLink = new Map<number, { at: number; fichas: EnlaceFicha[] }>();   // lo encontrado por opción (10 min): solo se descarga lo que se ofreció
async function linkDeOpcion(negocioId: number, opcionId: number): Promise<string> {
  await opcionDe(negocioId, opcionId);
  const [r] = await pool.query(`SELECT url FROM auditor_respaldo WHERE opcion_id = ? AND tipo = 'link_web' AND vigente = 1 AND url IS NOT NULL ORDER BY id DESC LIMIT 1`, [opcionId]) as any;
  if (!(r as any[]).length) throw new Error('Esta opción no tiene un link de producto: sube la ficha técnica a mano.');
  return String((r as any[])[0].url);
}
/** Mira la página del link y lista las fichas descargables que ofrece. NO descarga nada: quien usa la pantalla decide. */
export async function buscarFichaEnLink(negocioId: number, opcionId: number): Promise<{ link: string; fichas: EnlaceFicha[] }> {
  const link = await linkDeOpcion(negocioId, opcionId);
  const fichas = await buscarFichasEnPagina(link);
  cacheFichasLink.set(opcionId, { at: Date.now(), fichas });
  return { link, fichas };
}
/** Comprueba que un link apunta a un PDF o imagen público y de tamaño razonable (lo que el Lector puede leer). Lanza un error con el motivo. */
async function comprobarArchivoPublico(urlFicha: string): Promise<void> {
  if (!(await urlPublicaSegura(urlFicha))) throw new Error('Esa dirección no se puede descargar desde el servidor.');
  const head = await fetchSeguro(urlFicha, { method: 'GET', headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!head || !head.ok && head.status !== 206) throw new Error('El archivo no se pudo descargar (la página lo rechazó).');
  const tipo = (head.headers.get('content-type') || '').toLowerCase();
  const total = Number((head.headers.get('content-range') || '').split('/')[1] || head.headers.get('content-length') || 0);
  if (total > 30 * 1024 * 1024) throw new Error('El archivo pesa más de 30 MB: descárgalo y súbelo a mano.');
  if (!/pdf|image\//.test(tipo) && !/\.(pdf|png|jpe?g|webp)(\?|$)/i.test(urlFicha)) throw new Error('El enlace no es un PDF ni una imagen (la lectura solo admite esos formatos): ábrelo y sube el archivo a mano.');
}

/** Descarga (lee) la ficha que la persona aceptó y la deja como ficha técnica de la opción. Solo acepta un archivo que la búsqueda ofreció. */
export async function traerFichaDeLink(negocioId: number, opcionId: number, urlFicha: string, actor: Actor) {
  const c = cacheFichasLink.get(opcionId);
  const ofrecida = c && Date.now() - c.at < 10 * 60_000 ? c.fichas.find(f => f.url === urlFicha) : null;
  if (!ofrecida) throw new Error('Esa ficha no figura en la búsqueda reciente: vuelve a buscar las fichas de la página.');
  await comprobarArchivoPublico(urlFicha);
  return agregarFichaAOpcion({ negocioId, opcionId, url: urlFicha, nombre: ofrecida.nombre, actor });
}

/** Links del Costeo (link1..link3 de cada fila) que todavía no son una opción: lo que "Traer links del costeo" registra. */
export async function linksPendientesDelCosteo(negocioId: number, lineasYa?: LineaCosteo[]): Promise<Array<{ filaId: string; item: number; url: string }>> {
  const lineas = lineasYa ?? lineasAuditables(await cargarEstadoCosteo(negocioId));
  const [regs] = await pool.query(
    `SELECT o.fila_id, r.url FROM auditor_opcion o JOIN auditor_respaldo r ON r.opcion_id = o.id WHERE o.negocio_id = ? AND r.url IS NOT NULL`, [negocioId]) as any;
  const usados = new Set((regs as any[]).map(r => `${r.fila_id}|${r.url}`));
  const out: Array<{ filaId: string; item: number; url: string }> = [];
  // Link 2/3 suelen traer un comentario («cotizado por mail», una descripción): solo se traen los que son un link.
  for (const l of lineas) for (const raw of l.links.filter(esLinkDeProducto)) {
    const url = normalizarUrl(raw);
    if (!usados.has(`${l.id}|${url}`)) out.push({ filaId: l.id, item: l.item, url });
  }
  // Los links que son un PDF/imagen (fichas) van al final: así la opción de su tienda ya existe cuando se traen.
  return out.sort((a, b) => Number(esLinkDeArchivo(a.url)) - Number(esLinkDeArchivo(b.url)));
}

/** Pasada final (Prompt 5 §0.2): vuelve a visitar el link que sostiene el costo, guarda una captura nueva, la lee y compara
 *  contra la anterior. Si el precio o el IVA cambiaron nace un respaldo nuevo (el costo no se sobrescribe); si no, la captura
 *  nueva queda ligada al respaldo vigente. Devuelve lo que cambió, en lenguaje simple. */
export async function revisitarLinkDeOpcion(negocioId: number, opcionId: number, actor: Actor): Promise<string[]> {
  await opcionDe(negocioId, opcionId);
  const [rs] = await pool.query(
    `SELECT * FROM auditor_respaldo WHERE opcion_id = ? AND tipo = 'link_web' AND vigente = 1 AND sostiene_costo = 1 ORDER BY id DESC LIMIT 1`, [opcionId]) as any;
  const r = (rs as any[])[0];
  if (!r?.url) return [];
  const [cap] = await visitarLinks([r.url]);
  const capturaId = await guardarCaptura(negocioId, cap, 'pasada_final');
  await pool.query(`UPDATE auditor_captura SET opcion_id = ?, respaldo_id = ? WHERE id = ?`, [opcionId, r.id, capturaId]);
  const cambios: string[] = [];
  if (cap.estado === 'caido' || cap.estado === 'redirige' || cap.estado === 'login') {
    cambios.push(`El link ya no sirve: ${{ caido: 'no carga', redirige: 'redirige a otro producto', login: 'pide iniciar sesión' }[cap.estado]}.`);
    return cambios;
  }
  // Si la página trae EXACTAMENTE el mismo texto que la captura anterior de este respaldo, el precio no pudo cambiar: no se vuelve a llamar a la IA (era lo más lento de firmar).
  const [previa] = await pool.query(`SELECT hash_texto FROM auditor_captura WHERE respaldo_id = ? AND id < ? AND estado_link NOT IN ('caido','redirige','login') ORDER BY id DESC LIMIT 1`, [r.id, capturaId]) as any;
  const hashNuevo = createHash('sha256').update(cap.texto || '').digest('hex');
  if ((previa as any[])[0]?.hash_texto && (previa as any[])[0].hash_texto === hashNuevo && (cap.texto || '').trim().length >= 80) {
    if (/disponibilidad=(OutOfStock|SoldOut)|PRODUCTO AGOTADO/i.test(cap.texto || '')) cambios.push('El link dice "agotado": valida el stock con el proveedor.');
    return cambios;
  }
  const lectura = await leerYGuardarPaginaWeb({ negocioId, url: r.url, titulo: cap.titulo, texto: cap.texto, modo: 'completo', opcionId, respaldoId: r.id });
  if (lectura.error) { cambios.push(`No se pudo releer el link: ${lectura.error}`); return cambios; }
  const ex = await extraccionPorId(lectura.id);
  const productos = ex?.data ? normalizarExtraccion(ex.data) : [];
  const nuevo = productos[Math.max(0, (ex?.data?.salida.productos || []).findIndex(p => p.es_producto_principal))];
  if (!ex?.data || !nuevo || nuevo.precio == null) { cambios.push('La página se cargó pero ya no muestra un precio legible.'); return cambios; }
  const anterior = num(r.precio_declarado);
  if ((anterior != null && nuevo.precio !== anterior) || r.precio_iva !== nuevo.iva) {
    cambios.push(`El precio del link cambió: antes ${anterior != null ? '$' + Math.round(anterior).toLocaleString('es-CL') : 'sin precio'}, hoy $${Math.round(nuevo.precio).toLocaleString('es-CL')}.`);
    await pool.query(`UPDATE auditor_respaldo SET sostiene_costo = 0 WHERE opcion_id = ?`, [opcionId]);
    const [ins] = await pool.query(
      `INSERT INTO auditor_respaldo (opcion_id, negocio_id, tipo, url, documento_nombre, precio_declarado, precio_iva, vigente, sostiene_costo, origen, cargado_por, cargado_por_nombre, cargado_at, extraccion_id, producto_idx)
       VALUES (?, ?, 'link_web', ?, ?, ?, ?, 1, 1, 'pasada_final', ?, ?, ?, ?, ?)`,
      [opcionId, negocioId, r.url, cap.titulo.slice(0, 300) || null, nuevo.precio, nuevo.iva, actor.id, actor.nombre, ahoraChileSQL(), lectura.id, nuevo.idx]) as any;
    await pool.query(`UPDATE auditor_captura SET respaldo_id = ? WHERE id = ?`, [ins.insertId, capturaId]);
    await evento(negocioId, opcionId, 'precio_cambio', 'sistema', cambios[cambios.length - 1]);
  }
  if (nuevo.stock && /sin\s+stock|agotad/i.test(nuevo.stock)) cambios.push(`El link dice "${nuevo.stock}": valida el stock con el proveedor.`);
  return cambios;
}

export async function imagenDeCapturaAuditor(negocioId: number, capturaId: number): Promise<Buffer | null> {
  const [rows] = await pool.query(`SELECT imagen FROM auditor_captura WHERE id = ? AND negocio_id = ? LIMIT 1`, [capturaId, negocioId]) as any;
  return (rows as any[])[0]?.imagen ?? null;
}


// ── Mercado: buscar referencias del MISMO producto y justificar el ahorro no usado ───────────────
export async function verificarMercadoDeOpcion(negocioId: number, opcionId: number, actor: Actor) {
  await opcionDe(negocioId, opcionId);
  return verificarMercadoOpcion({ negocioId, opcionId, actor });
}
export async function justificarAhorroDeOpcion(negocioId: number, opcionId: number, texto: string, actor: Actor): Promise<void> {
  await opcionDe(negocioId, opcionId);
  await justificarAhorro(negocioId, opcionId, texto, actor);
}

/** Corre el verificador de costo con IA (Prompt 5 v2.0) sobre UNA opción, con lo que el código ya calculó como contexto. */
export async function verificarCostoIADeOpcion(negocioId: number, licitacionCodigo: string, opcionId: number, actor: Actor) {
  const o = await opcionDe(negocioId, opcionId);
  const panel = await armarPanelAuditor(negocioId, licitacionCodigo);
  const linea = panel.lineas.find(l => l.filaId === o.fila_id), dto = linea?.opciones.find(x => x.id === opcionId);
  if (!linea || !dto) throw new Error('La opción no está en el panel (¿su ítem ya no existe en el Costeo?).');
  return verificarCostoIAOpcion({
    negocioId, opcionId, actor: { id: actor.id },
    linea: { detalle: linea.detalle, unidad: linea.unidad, cantidad: linea.cantidad, costeadoNeto: linea.costeadoNeto },
    opcion: { marca: dto.marca, modelo: dto.modelo, proveedor: dto.proveedorRazonSocial, veredicto: dto.verificacion?.veredicto ?? 'SIN_RESPALDO' },
    alertasCodigo: dto.verificacion?.alertas ?? [], bloqueosCodigo: dto.verificacion?.bloqueos ?? [],
  });
}

// ── Verificación técnica: acciones ───────────────────────────────────────────────────────────────
/** Corre el comparador técnico v3.0 sobre la LÍNEA de la opción: una sola llamada compara todas las opciones de la línea contra sus requisitos. */
/** @param solo true = compara SOLO esta opción (ficha o link recién agregado: el resto de la línea no cambió); false = toda la línea. */
/** Nombre del producto de una línea del costeo («Banca de camarín - …» → «Banca de camarín»): con él se buscan sus requisitos en las bases. */
export const nombreProductoDeLinea = (detalle: string) => detalle.split(' - ')[0] || detalle;

// Comparaciones en curso: una segunda llamada igual (el reintento del navegador tras un 504 o una conexión cortada, otra pestaña)
// espera la que ya corre en vez de pagar otra consulta a la IA. Caso real 28-oct-2026: la ficha de 3712-74-LP26 L1.1 se comparó dos veces, 4 s aparte.
const comparacionesEnCurso = new Map<string, Promise<ResumenCorridaV3>>();

export async function verificarTecnicoDeOpcion(negocioId: number, licitacionCodigo: string, opcionId: number, actor: Actor, solo = false): Promise<ResumenCorridaV3> {
  const o = await opcionDe(negocioId, opcionId);
  const linea = lineasAuditables(await cargarEstadoCosteo(negocioId)).find(l => l.id === o.fila_id);
  if (!linea) throw new Error('El ítem de esta opción ya no existe en el Costeo.');
  const clave = `${negocioId}:${linea.id}:${solo ? `o${opcionId}` : 'linea'}`;
  const enCurso = comparacionesEnCurso.get(clave);
  if (enCurso) return enCurso;
  const corrida = verificarLineaV3({
    negocioId, licitacionCodigo, filaId: linea.id, lineaReal: linea.lineaReal, nombreLinea: linea.detalle.split(' - ')[0] || linea.detalle, cantidad: linea.cantidad, unidad: linea.unidad, repetida: linea.repetida, actor,
    soloOpcionIds: solo ? [opcionId] : undefined,
  }).finally(() => comparacionesEnCurso.delete(clave));
  comparacionesEnCurso.set(clave, corrida);
  return corrida;
}

/** El asistente cierra un ❓ con un clic («lo confirmo»), sin respaldo. Queda quién y cuándo; el EM ve la lista. */
export async function respaldarCeldaTecnica(negocioId: number, opcionId: number, n: number, url: string, nombre: string, nota: string, actor: Actor, quitar = false): Promise<void> {
  await opcionDe(negocioId, opcionId);
  await agregarRespaldoCelda(negocioId, opcionId, n, url, nombre, nota, actor, quitar);
}

export async function confirmarCeldaTecnica(negocioId: number, opcionId: number, n: number, confirmada: boolean, actor: Actor, motivo = '', esEM = false, valor = ''): Promise<void> {
  await opcionDe(negocioId, opcionId);
  await confirmarCelda(negocioId, opcionId, n, confirmada, actor, motivo, esEM, valor);
}

/** Segunda pasada de rojos de UNA opción (botón «Correr segunda pasada» de Pre-postulación). */
export const correrSegundaPasadaDeOpcion = (negocioId: number, opcionId: number, actor: Actor) => segundaPasadaRojosV3({ negocioId, opcionId, actor });

// ── Eliminar una cotización (documento) y todo lo que el Auditor dedujo de ella ────────────────────
/** Quita del Auditor todo lo que salió del documento `url`: sus lecturas (auditor_extraccion), los respaldos que apuntaban a ellas y las opciones
 *  que quedaron sin ningún respaldo (con su verificación y capturas). Una opción que además tiene otro respaldo (otra cotización, link, ficha) o costos
 *  asociados se conserva. Se niega si alguna opción ya está firmada/en aprobación/aprobada: primero hay que quitar la firma. Idempotente. */
export async function quitarDocumentoDelAuditor(negocioId: number, url: string, nombre: string, actor: Actor): Promise<{ opcionesBorradas: number; respaldosQuitados: number }> {
  const [ext] = await pool.query(`SELECT id FROM auditor_extraccion WHERE negocio_id = ? AND documento_url = ?`, [negocioId, url]) as any;
  const extIds = (ext as any[]).map(r => Number(r.id));
  const [resp] = await pool.query(
    `SELECT id, opcion_id, tipo, cargado_at FROM auditor_respaldo WHERE negocio_id = ? AND (documento_url = ?${extIds.length ? ' OR extraccion_id IN (?)' : ''})`,
    extIds.length ? [negocioId, url, extIds] : [negocioId, url]) as any;
  const opcionIds = [...new Set((resp as any[]).map(r => Number(r.opcion_id)))];
  if (opcionIds.length) {
    const [firmadas] = await pool.query(`SELECT id FROM auditor_opcion WHERE id IN (?) AND estado IN ('definitiva','en_aprobacion','aprobada') LIMIT 1`, [opcionIds]) as any;
    if ((firmadas as any[]).length) throw new Error('Esta cotización sostiene una opción ya firmada o en aprobación: quita la firma (o rechaza la aprobación) antes de eliminarla.');
  }
  const respIds = (resp as any[]).map(r => Number(r.id));
  if (respIds.length) await pool.query(`DELETE FROM auditor_respaldo WHERE id IN (?)`, [respIds]);
  if (extIds.length) await pool.query(`DELETE FROM auditor_extraccion WHERE id IN (?)`, [extIds]);

  let opcionesBorradas = 0;
  for (const opcionId of opcionIds) {
    const [[restan]] = await pool.query(`SELECT COUNT(*) n FROM auditor_respaldo WHERE opcion_id = ?`, [opcionId]) as any;
    if (Number(restan.n) > 0) {
      // Una ficha técnica borrada desde Documentos: la opción sigue viva por otro respaldo, pero sus comparaciones hechas con la ficha no.
      const ficha = (resp as any[]).find(r => Number(r.opcion_id) === opcionId && r.tipo === 'ficha_tecnica');
      const retiradas = ficha ? await retirarComparacionesConFicha(opcionId, ficha.cargado_at) : 0;
      await evento(negocioId, opcionId, 'documento_nuevo', 'asistente', `Se eliminó ${ficha ? 'la ficha técnica' : 'la cotización'} ${nombre} (por ${actor.nombre || 'el sistema'}); la opción conserva sus otros respaldos.${retiradas ? ` Se retiraron ${retiradas} comparación(es) técnica(s) hechas con ella.` : ''}`);
      continue;
    }
    const [[costos]] = await pool.query(`SELECT COUNT(*) n FROM auditor_costo_asociado WHERE opcion_id = ?`, [opcionId]).catch(() => [[{ n: 0 }]]) as any;
    if (Number(costos.n) > 0) {
      await pool.query(`UPDATE auditor_opcion SET estado = 'descartada', motivo_descarte = ?, actualizado_at = ? WHERE id = ?`, [`Se eliminó la cotización ${nombre}.`.slice(0, 480), ahoraChileSQL(), opcionId]);
      continue;
    }
    for (const t of ['auditor_verificacion_tecnica', 'auditor_verificacion_costo', 'auditor_captura', 'auditor_evento'])
      await pool.query(`DELETE FROM ${t} WHERE opcion_id = ?`, [opcionId]).catch(() => {});
    await pool.query(`DELETE FROM auditor_opcion WHERE id = ? AND negocio_id = ?`, [opcionId, negocioId]);
    opcionesBorradas++;
  }
  if (opcionIds.length) await evento(negocioId, 0, 'documento_eliminado', 'asistente', `Se eliminó la cotización ${nombre}: ${opcionesBorradas} opción(es) sin otro respaldo se borraron.`);
  return { opcionesBorradas, respaldosQuitados: respIds.length };
}
