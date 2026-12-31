// app/lib/compras-oc-obuma.ts
// ÓRDENES DE COMPRA REALES CONTRA OBUMA (spec §11.1). Hasta el 10-sep-2026 "Orden de compra
// emitida" era un checkbox marcado a mano — el §11.1 dice "el módulo controla y registra el
// estado, no los ejecuta", pero soporte de Obuma confirmó por correo que /comprasOc.create.json
// SÍ permite crear la OC de verdad desde la API. Esto la ejecuta.
//
// UNA OC POR PROVEEDOR (pedido explícito del usuario): el escenario elegido (compras-auditor.ts)
// ya sabe qué proveedor quedó asignado a cada producto — acá se agrupa por proveedor y se arma una
// orden de compra separada para cada uno, nunca mezclando ítems de proveedores distintos.
import pool from '@/app/lib/db';
import { enModoPruebas } from '@/app/lib/obuma-cupo';
import { conCandado } from '@/app/lib/candado-bd';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { obtenerAprobaciones, obtenerEscenarioElegido, revisarMargenAprobado, calcularMargenPrevisto, MARGEN_MINIMO_PCT } from '@/app/lib/compras-aprobaciones';
import { motivoNoEmitirPorCotizacion, proveedoresRenombrados, type CotizacionDeItem } from '@/app/lib/compras-oc-cotizacion-core';
import { productosSoloEnOcAnuladas } from '@/app/lib/compras-oc-anuladas-core';
import { repartirLineasOc, ocDistintaDeObuma, ubicarYaIncluidos, lineasParaTarjeta, type ItemOc, type YaIncluido } from './compras-oc-lineas-core';
import { productosEnOtraOc, type OtraOc } from '@/app/lib/compras-en-otra-oc-core';
import { numerosDeCotizacion } from '@/app/lib/compras-vinculos-core';
import { seleccionDesdeClave, renombrarEnCompraElegida } from '@/app/lib/compras-auditor';
import { marcarHitoReparto, obtenerReparto } from '@/app/lib/compras-reparto';
import { listarAprobacionesLinea } from '@/app/lib/compras-aprobacion-lineas';
import { listarProductosCompra, sincronizarTareaOcProveedores } from '@/app/lib/compras';
import { productosConCompraRapidaAprobada, listarComprasRapidas, type CompraRapida } from '@/app/lib/compras-compra-rapida';
import {
  crearOrdenCompraObuma, datosProductosObuma,modificarOrdenCompraObuma, leerOcObuma, type CambiosOcObuma, proveedorPorId, listarFormasPago, centrosDeCostoCompleto, proveedorPorRut, crearProveedorObuma, proveedoresObumaCompleto, buscarCentroCostoPorLicitacion, folioProyectoPorLicitacion,
  listarComprasOc, listarComprasOcItems, mapaFormasPagoCompleto, listarMonedasExtranjerasObuma, OcRepetidaError, type ObumaFormaPago, type DatosCrearProveedorObuma,
} from '@/app/lib/obuma';
import { METODOS_DESPACHO_OBUMA } from '@/app/lib/obuma-despacho';
import { comprasObumaDeLicitacion, netoDeCompra, sincronizarComprasObuma, type FacturaObuma } from '@/app/lib/obuma-compras';
import { efectoDeOcs } from '@/app/lib/compras-oc-sin-efecto';
import { claveFactura, type OcSinEfecto } from '@/app/lib/compras-oc-sin-efecto-core';
import { rutNormalizado } from '@/app/lib/ordenes-compra';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';
import { listarOcPropias } from '@/app/lib/compras-oc-propia';
import { netoDeFactura } from '@/app/lib/obuma-factura-neto';
import { cargasDeProductos } from '@/app/lib/compras-combustible';
import { calcularCarga, lineasOcCombustible } from '@/app/lib/compras-combustible-core';
import { lineasPorTramo } from '@/app/lib/compras-adicionales-ia';
import { vinculosDeCotizaciones } from '@/app/lib/compras-vinculos';
import { vinculosVigentes, lineasOcPorVinculos } from '@/app/lib/compras-vinculos-core';
import { adicionalesDeCotizaciones } from '@/app/lib/compras-adicionales';
import { fleteParaOrden, tieneFleteConCasilla } from '@/app/lib/compras-flete-core';

async function licitacionDeNegocio(negocioId: number): Promise<string | null> {
  const [rows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  return (rows as any[])[0]?.licitacion_codigo ?? null;
}

export interface ItemOrdenCompra {
  productoId: number; descripcion: string; cantidad: number; precioUnitario: number; subtotal: number;
  obumaProductoId: string | null; obumaCodigoComercial: string | null;
  /** Nombre del SKU en Obuma (solo para mostrar en la tarjeta de la OC; la pantalla lo pone, `proveedoresParaOrdenCompra` no). */
  nombreSku?: string;
  // Aprobación por producto (migration-147). `estadoLinea` null = la compra se aprobó entera, sin decisiones por producto (flujo anterior).
  aprobado?: boolean; estadoLinea?: 'APROBADA' | 'RECHAZADA' | 'SIN_DECIDIR' | null;
  /** Compra rápida aprobada por el jefe de ventas: puede emitirse sin las compuertas 1 y 2 (migration-151). */
  compraRapida?: boolean;
  /** false = el proveedor tiene OC en Obuma pero ESTE producto (su SKU) no está en ninguna de sus líneas: falta emitirle orden. */
  enOcObuma?: boolean;
  /** Folios de las OC que de verdad traen este producto (por SKU / lo que emitió Licitank). Vacío = ninguna. Ausente = no se pudo verificar. */
  foliosOc?: string[];
  /** Cantidad, precio neto unitario y subtotal de la línea tal como están en la OC de Obuma (solo en tarjetas con OC). Mandan sobre la cotización: lo que vale es la OC. */
  cantidadOc?: number; precioOc?: number; subtotalOc?: number;
  /** El SKU y el nombre con que la línea está en la OC, si no son los del producto (dos productos juntos en la línea de uno). */
  skuOc?: string; nombreOc?: string;
  /** Otras OC vigentes, de otro proveedor, que también llevan este producto (lo pone la ruta). Solo avisa. */
  enOtraOc?: OtraOc[];
  /** Solo sin OC: las líneas con que saldrá en la orden cuando parte de las unidades tiene otro precio (talla 45). */
  lineasReales?: Array<{ descripcion: string; cantidad: number; precioUnitario: number; subtotal: number }>;
  /** Solo sin OC: las líneas repartidas de la cotización no calzan con la cantidad a comprar; así no se puede emitir. */
  avisoCantidad?: string;
  /** La cotización de donde sale este producto en la compra elegida (para «Por cotización»). null = no se pudo identificar. */
  cotizacion?: CotizacionDeItem | null;
}
export interface ProveedorOrdenCompra {
  proveedorNombre: string; proveedorId: number | null; proveedorRut: string | null;
  /** Id del proveedor en Obuma (catálogo propio): sirve para cruzar con las OC de Obuma cuando el RUT no vino. */
  proveedorObumaId?: string | null;
  proveedorDireccion: string | null; proveedorComuna: string | null; proveedorEmail: string | null; proveedorTelefono: string | null;
  proveedorGiro: string | null; proveedorContacto: string | null;
  items: ItemOrdenCompra[]; subtotal: number;
  /** Líneas que la OC trae en Obuma y que no son de ningún producto de la tarjeta: se muestran y suman, así el total es el de la orden. */
  lineasSueltas?: Array<{ descripcion: string; sku: string | null; cantidad: number; precio: number; subtotal: number; otroProveedor: string | null; otrasOc: string[] }>;
  /** Flete neto de la compra directa a este proveedor (se precarga en el formulario de la OC). */
  fleteSugerido?: number | null;
  /** La parte de `fleteSugerido` que no es de una cotización de la tarjeta (compras rápidas): al separar por cotización va con ellas. */
  fleteDirecta?: number | null;
  /** Moneda y tipo de cambio de la cotización de este proveedor cuando NO es en pesos: precargan la OC como internacional. */
  monedaCotizacion?: string | null; tipoCambioCotizacion?: number | null;
  yaCreada: { obumaCompraOcId: string; folio: string | null; total: number; fechaOc: string; estado?: string | null; creadoPor?: string | null } | null;
  // Pedido explícito del usuario (14-sep-2026, caso real: el encargado de compras ya había creado
  // la OC directo en Obuma — "yaCreada" (arriba) no lo veía porque solo mira lo que creó Licitank).
  // Esto busca en las OC REALES de Obuma para este proveedor, no solo en nuestra tabla local.
  posibleDuplicadoObuma: { folio: string | null; referencia: string; fecha: string; total: number } | null;
  // OC YA REALIZADA directo en Obuma (no la creó Licitank) para este proveedor, con la referencia de
  // esta licitación — cruzada por RUT contra obuma_compras. Se diferencia de `yaCreada` (la que
  // emitió Licitank) para mostrarla distinta, pero igual bloquea crear otra.
  ocRealObuma: { folios: string[]; totalNeto: number; estados: string[]; fecha: string | null } | null;
}

/** RUT (solo dígitos y K) de la empresa que compra en este negocio: nunca puede ser el de su proveedor. '' si no se sabe. */
async function rutDelComprador(negocioId: number): Promise<string> {
  const [rows] = await pool.query(`SELECT e.rut FROM negocios n JOIN empresas e ON e.id = n.empresa_id WHERE n.id = ? LIMIT 1`, [negocioId]) as any;
  return rutPlanoProveedor((rows as any[])[0]?.rut);
}

/** Razón social comparable:sin tildes, mayúsculas y solo letras/números («NINGBO BOPU ENGINEERING MACHINERY CO.,LTD» = «Ningbo Bopu Engineering Machinery Co Ltd»). */
function nombreComparable(n: string | null | undefined): string {
  return String(n ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

/** Busca si YA existe una OC real en Obuma para este proveedor que mencione alguno de los productos
 *  que estamos por comprar — mismo criterio que `sugerirProveedoresPorDescripcion`
 *  (compras-proveedores.ts): palabras clave de 4+ letras contra el texto de referencia/observación
 *  de la OC, barato (una sola llamada a `comprasOc.list.json`, sin tocar el endpoint de ítems que
 *  tiene cuota diaria agotable). Es un AVISO, no un bloqueo — la spec ya usa ese criterio en todo
 *  el módulo (margen bajo, presupuesto excedido): mejor avisar y dejar decidir que bloquear de
 *  plano cuando la coincidencia podría ser casualidad. */
async function buscarOcRealSimilar(
  proveedorObumaId: string, descripciones: string[], excluirOcIds: Set<string> = new Set(), licitacionCodigo: string | null = null,
): Promise<{ folio: string | null; referencia: string; fecha: string; total: number } | null> {
  const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  const palabrasClave = descripciones
    .flatMap(d => normalizar(d).split(/[^A-Z0-9]+/).filter(w => w.length >= 4))
    .slice(0, 15);
  if (palabrasClave.length === 0) return null;

  // Desde la copia local (0 consultas a Obuma): solo interesan las OC que nombran ESTA licitación y esas ya están guardadas.
  // Antes eran 1 comprasOc.list por proveedor en CADA recarga (8 en el negocio 1356). Al emitir, `revisarRepetida` sí pregunta a Obuma.
  if (!licitacionCodigo) return null;
  const [filas] = await pool.query(
    `SELECT raw_json FROM obuma_compras WHERE proveedor_id = ? AND licitacion_codigo = ? ORDER BY fecha_ingreso DESC LIMIT 20`,
    [proveedorObumaId, licitacionCodigo]) as any;
  const ocs = (filas as any[]).flatMap(f => { try { return [JSON.parse(String(f.raw_json))]; } catch { return []; } });
  for (const oc of ocs) {
    if (excluirOcIds.has(String(oc.compra_oc_id))) continue;   // una OC que emitió Licitank para este negocio no es duplicado de lo que falta
    if (/anulad/i.test(String(oc.compra_oc_estado || ''))) continue;   // una OC anulada no es duplicado (negocio 256: la 3810 anulada hacía saltar el aviso de la 3811)
    const texto = normalizar(`${oc.compra_oc_referencia || ''} ${oc.compra_oc_observacion || ''}`);
    // Si la OC nombra OTRA licitación (código tipo 2494-56-LE26) y no la nuestra, es de otro negocio: una palabra suelta como
    // «COYHAIQUE» no la vuelve duplicado (negocio 308, 1095439-8-LP26: salía por las OC 3900/3901 de 2494-56-LE26).
    // Regla del dueño: el aviso solo sale si la OC existente nombra ESTA licitación (por eso se escribe el código en la referencia).
    // Una OC sin el código de esta licitación nunca es «posible duplicado», aunque comparta palabras.
    if (licitacionCodigo && !texto.includes(normalizar(licitacionCodigo))) continue;
    if (palabrasClave.some(p => texto.includes(p))) {
      return {
        folio: oc.compra_oc_folio ? String(oc.compra_oc_folio) : null,
        referencia: String(oc.compra_oc_referencia || ''),
        fecha: String(oc.compra_oc_fecha_ingreso || ''),
        total: Number(oc.compra_oc_total) || 0,
      };
    }
  }
  return null;
}

/** Del escenario ELEGIDO (no cualquiera — el que de verdad se va a comprar), agrupa por proveedor.
 *  Cruza cada ítem con su SKU (si ya está homologado con Obuma, la OC queda enlazada al mismo
 *  producto del catálogo — spec §7, no a un texto suelto) y con el catálogo de proveedores (para
 *  la ficha: RUT, dirección, contacto) usando el mismo proveedor_id que ya quedó guardado en la
 *  cotización que ganó ese ítem — no se adivina por nombre. */
export async function proveedoresParaOrdenCompra(negocioId: number, { buscarDuplicados = true }: { buscarDuplicados?: boolean } = {}): Promise<ProveedorOrdenCompra[]> {
  // Lecturas independientes en paralelo (corre en cada GET de Productos; en serie eran ~12 viajes a la base, 22-oct-2026).
  const [escenario, { compras: rapidas }, productosCompra] = await Promise.all([
    obtenerEscenarioElegido(negocioId),
    listarComprasRapidas(negocioId).catch(() => ({ compras: [] as CompraRapida[] })),
    listarProductosCompra(negocioId).catch(() => []),
  ]);
  let detalle: any = null;
  if (escenario) { try { detalle = typeof escenario.detalle_json === 'string' ? JSON.parse(escenario.detalle_json) : escenario.detalle_json; } catch { /* detalle inválido, se trata como vacío */ } }
  const porProducto: Array<{ productoId: number; descripcion: string; proveedor: string | null; precioUnitario: number | null; cantidad: number | null; subtotal: number | null; cotizacionId?: number; incluyeFlete?: boolean | null; fleteMonto?: number | null; fleteElegido?: boolean | null }> = detalle?.porProducto || [];
  const cubiertos = porProducto.filter(p => p.proveedor && p.precioUnitario != null);
  // Compras rápidas APROBADAS por el jefe de ventas: entran a la OC con su tienda y su precio aunque no haya un escenario de compra elegido
  // (o aunque el escenario no las traiga). Pendientes o rechazadas no entran.
  for (const r of rapidas) {
    if (r.estado !== 'APROBADA' || r.precioUnitario == null || !r.proveedorNombre) continue;
    // QA 13-nov (1723): si el escenario ya traía el producto con otro proveedor, la OC salía a ese proveedor y precio
    // pero marcada «Compra rápida aprobada». Manda lo que aprobó el jefe de ventas.
    const yaCubierto = cubiertos.find(c => c.productoId === r.productoId);
    if (yaCubierto) {
      yaCubierto.proveedor = r.proveedorNombre; yaCubierto.precioUnitario = r.precioUnitario;
      yaCubierto.subtotal = r.precioUnitario * (yaCubierto.cantidad ?? 1);
      continue;
    }
    const prod = productosCompra.find(x => x.id === r.productoId);
    const cant = prod?.cantidad != null && Number(prod.cantidad) > 0 ? Number(prod.cantidad) : 1;
    cubiertos.push({ productoId: r.productoId, descripcion: prod?.descripcion ?? `Producto #${r.productoId}`, proveedor: r.proveedorNombre, precioUnitario: r.precioUnitario, cantidad: cant, subtotal: r.precioUnitario * cant });
  }
  if (cubiertos.length === 0) return [];

  const productoIds = cubiertos.map(p => p.productoId);
  const codigoLicP = licitacionDeNegocio(negocioId);
  const [[skuRows], [cotRows], [precioRows], [ocRows], aprob, todasObuma, compuertas, [sinFleteRows]] = await Promise.all([
    pool.query(
      `SELECT producto_id, obuma_producto_id, obuma_codigo_comercial FROM compras_sku
        WHERE negocio_id = ? AND producto_id IN (${productoIds.map(() => '?').join(',')})`,
      [negocioId, ...productoIds],
    ) as any,
    pool.query(
      `SELECT id, proveedor_nombre, proveedor_id, proveedor_rut, origen, flete_monto, incluye_flete, moneda, tipo_cambio_usado FROM compras_cotizacion WHERE negocio_id = ?`,
      [negocioId],
    ) as any,
    // Precio de cada cotización por producto: identifica la cotización cuando la compra elegida no la guardó (escenarios clásicos).
    pool.query(
      `SELECT i.cotizacion_id, i.producto_id, i.precio_unitario, c.proveedor_nombre FROM compras_cotizacion_item i JOIN compras_cotizacion c ON c.id = i.cotizacion_id
        WHERE c.negocio_id = ? AND i.producto_id IN (${productoIds.map(() => '?').join(',')})`,
      [negocioId, ...productoIds],
    ) as any,
    pool.query(
      `SELECT proveedor_nombre, proveedor_rut, obuma_compra_oc_id, obuma_folio, total_neto, flete_monto, items_json, creado_por_nombre, DATE_FORMAT(fecha_oc, '%Y-%m-%d') AS fecha_oc
         FROM compras_orden_compra_obuma WHERE negocio_id = ? ORDER BY created_at, id`,
      [negocioId],
    ) as any,
    listarAprobacionesLinea(negocioId).catch(() => ({ tablaOk: false, lineas: [] as Array<{ productoId: number; estado: string }> })),
    // OC reales ya hechas en Obuma para esta licitación (lectura de base, sin llamar a Obuma). Ver más abajo.
    codigoLicP.then(c => c ? comprasObumaDeLicitacion(c) : []).catch(() => []),
    obtenerAprobaciones(negocioId).catch(() => ({ compra: null, margen: null })),
    // Cotizaciones con la casilla del flete desmarcada (migration-232; sin ella, ninguna).
    pool.query(`SELECT id FROM compras_cotizacion WHERE negocio_id = ? AND flete_elegido = 0`, [negocioId]).catch(() => [[]]) as any,
  ]);
  const sinFlete = new Set<number>((sinFleteRows as any[]).map(r => Number(r.id)));
  // Flete que va aparte en la OC. Compra directa: el de su cotización, si no va ya en el precio. Las demás: el que quedó marcado al elegir la
  // compra (el que se aprobó); las cotizaciones de antes no traen casilla y siguen como estaban.
  const fleteAparteDe = (c: any): number | null => {
    if (c.origen === 'directa') return Number(c.flete_monto) > 0 && !Number(c.incluye_flete) && !sinFlete.has(Number(c.id)) ? Number(c.flete_monto) : null;
    const x = porProducto.find(p => p.cotizacionId === Number(c.id) && p.fleteElegido && tieneFleteConCasilla({ ...p, fleteMonto: p.fleteMonto ?? null }));
    return x?.fleteMonto ?? null;
  };
  const skuPorProducto = new Map<number, { obumaProductoId: string | null; obumaCodigoComercial: string | null }>(
    (skuRows as any[]).map(r => [r.producto_id, { obumaProductoId: r.obuma_producto_id, obumaCodigoComercial: r.obuma_codigo_comercial }]),
  );

  // Cotización renombrada después de elegir la compra: se usa el nombre que tiene hoy. La compra rápida lleva su propia tienda.
  const elegidas = seleccionDesdeClave(detalle?.clave);
  const conTienda = new Set(rapidas.filter(r => r.estado === 'APROBADA').map(r => r.productoId));
  const renombrados = proveedoresRenombrados(cubiertos.filter(p => !conTienda.has(p.productoId)), elegidas, cotRows as any[], nombreComparable);
  for (const p of cubiertos) p.proveedor = renombrados.get(p.productoId)?.ahora ?? p.proveedor;
  const nombreHoy = new Map([...renombrados.values()].map(r => [nombreComparable(r.antes), r.ahora]));

  // proveedor_id/rut reales: los que YA quedaron guardados en la cotización que ganó — es la fuente
  // de verdad de a quién se le está comprando, no un texto libre que puede escribirse distinto.
  const fichaPorNombre = new Map<string, { proveedorId: number | null; rut: string | null }>();
  const fletePorDirecta = new Map<string, number>();
  const monedaPorProveedor = new Map<string, { moneda: string; tipoCambio: number | null }>();
  // Una proforma trae el RUT del COMPRADOR: si quedó anotado como del proveedor, se trata como sin RUT (994, PanTai).
  const comprador = await rutDelComprador(negocioId);
  for (const c of cotRows as any[]) {
    fichaPorNombre.set(c.proveedor_nombre, { proveedorId: c.proveedor_id, rut: comprador && rutPlanoProveedor(c.proveedor_rut) === comprador ? null : c.proveedor_rut });
    // QA 13-nov: con incluye_flete=1 el flete ya va repartido en el precio de los productos (cargarFleteAProductos); sugerirlo otra vez
    // como línea aparte de la OC lo cobraba dos veces.
    if (c.origen === 'directa' && fleteAparteDe(c) != null) fletePorDirecta.set(c.proveedor_nombre, fleteAparteDe(c)!);
    if (c.moneda && c.moneda !== 'CLP') monedaPorProveedor.set(c.proveedor_nombre, { moneda: c.moneda, tipoCambio: Number(c.tipo_cambio_usado) > 0 ? Number(c.tipo_cambio_usado) : null });
  }

  // Tienda de una compra rápida sin cotización: su RUT viene de la compra rápida.
  for (const r of rapidas) if (r.estado === 'APROBADA' && r.proveedorNombre && !fichaPorNombre.has(r.proveedorNombre)) fichaPorNombre.set(r.proveedorNombre, { proveedorId: null, rut: r.proveedorRut });
  const idsProveedor = [...new Set([...fichaPorNombre.values()].map(f => f.proveedorId).filter((v): v is number => v != null))];
  const fichaCompleta = new Map<number, { direccion: string | null; comuna: string | null; email: string | null; telefono: string | null; giro: string | null; contacto: string | null; obumaProveedorId: string | null }>();
  if (idsProveedor.length) {
    const [provRows] = await pool.query(
      `SELECT id, direccion, comuna, correo, telefono, giro, contacto_nombre, obuma_proveedor_id FROM compras_proveedor WHERE id IN (${idsProveedor.map(() => '?').join(',')})`,
      idsProveedor,
    ) as any;
    for (const p of provRows as any[]) fichaCompleta.set(p.id, { direccion: p.direccion, comuna: p.comuna, email: p.correo, telefono: p.telefono, giro: p.giro, contacto: p.contacto_nombre, obumaProveedorId: p.obuma_proveedor_id });
  }

  // Las OC que emitió Licitank, por proveedor y con los productos que de verdad llevan (items_json). Un proveedor puede tener más de una:
  // 1089 (17-nov-2026): la 4062 de SINERGIA solo llevaba el Set Instrumental y la Mesa auxiliar quedó marcada «4062» sin poder emitirse.
  type OcLicitank = { obumaCompraOcId: string; folio: string | null; total: number; fechaOc: string; productos: Set<number> | null; conFlete: boolean; creadoPor?: string | null; guardados: ItemOc[] };
  // Se indexan por RUT (no cambia) y, si no hay, por el nombre sin espacios/tildes: el texto crudo fallaba cuando Obuma o la cotización
  // escribían el nombre distinto (4061 de 4152-22-LE26: «TRANSPORTES Y» vs «TRANSPORTES  Y»).
  const ocsLicitankPorProveedor = new Map<string, OcLicitank[]>();
  const clavesProveedor = (rut: string | null | undefined, nombre: string | null | undefined): string[] => {
    const r = esRutGenericoExtranjero(rut) ? null : rutNormalizado(rut);
    return [...(r ? [`rut:${r}`] : []),`nom:${nombreComparable(nombre)}`];
  };
  const ocsPropiasDe = (g: { proveedorRut?: string | null; proveedorNombre: string }): OcLicitank[] => {
    const vistas = new Set<string>();
    return clavesProveedor(g.proveedorRut, g.proveedorNombre).flatMap(k => ocsLicitankPorProveedor.get(k) ?? []).filter(o => !vistas.has(o.obumaCompraOcId) && !!vistas.add(o.obumaCompraOcId));
  };
  for (const r of ocRows as any[]) {
    let productos: Set<number> | null = null;
    let guardados: ItemOc[] = [];
    // Una línea sin productoId (OC cuyas líneas se reescribieron desde Obuma, p. ej. 4102 de 1202333-67-LE26) se reconoce por su SKU: si no, la OC
    // «cubre todo» al proveedor y se traga lo que se compra después, sin dejar emitir otra orden.
    // Si dos productos comparten el SKU (4102: la compra rápida de $80.156 y 142 piolas aparte), desempata el monto de la línea.
    const productoDelSku = (i: any): number | null => {
      const m = [...skuPorProducto.entries()].filter(([, s]) => (i.obumaCodigoComercial && s.obumaCodigoComercial === i.obumaCodigoComercial) || (i.obumaProductoId && i.obumaProductoId !== '0' && s.obumaProductoId === i.obumaProductoId));
      if (m.length === 1) return m[0][0];
      const porMonto = cubiertos.filter(c => m.some(([id]) => id === c.productoId) && Math.abs(Number(c.subtotal) - Number(i.subtotal)) <= 1);
      return porMonto.length === 1 ? porMonto[0].productoId : null;
    };
    try {
      productos = new Set((JSON.parse(r.items_json || '[]') as any[])
        .map(i => i.productoId != null ? Number(i.productoId) : (productoDelSku(i) ?? NaN))
        .filter(n => Number.isFinite(n)));
      guardados = JSON.parse(r.items_json || '[]') as ItemOc[];
    } catch { /* items_json corrupto: se asume que cubre todo */ }
    const oc: OcLicitank = { obumaCompraOcId: r.obuma_compra_oc_id, folio: r.obuma_folio, total: Number(r.total_neto), fechaOc: r.fecha_oc, productos: productos?.size ? productos : null, conFlete: Number(r.flete_monto) > 0, creadoPor: r.creado_por_nombre ?? null, guardados };
    // Una OC emitida con el nombre anterior sigue siendo de este proveedor: si no, se podría emitir dos veces.
    const hoy = nombreHoy.get(nombreComparable(r.proveedor_nombre));
    for (const k of new Set([...clavesProveedor(r.proveedor_rut, r.proveedor_nombre), ...(hoy ? clavesProveedor(null, hoy) : [])])) ocsLicitankPorProveedor.set(k, [...(ocsLicitankPorProveedor.get(k) ?? []), oc]);
  }
  const idsOcLicitank = new Set((ocRows as any[]).map(r => String(r.obuma_compra_oc_id)));

  // Qué productos están aprobados: los que el jefe de ventas aprobó uno a uno. Si no hubo decisiones por producto (flujo anterior),
  // se considera aprobado todo lo de la compra aprobada.
  const hayDecisiones = aprob.tablaOk && aprob.lineas.length > 0;
  // QA 13-nov (negocio 1723): sin decisiones por producto y con la compra aún sin aprobar, todo salía «Aprobado» en la OC.
  const compraAprobada = ['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(compuertas.compra?.estado ?? '');
  const estadoPorProducto = new Map(aprob.lineas.map(l => [l.productoId, l.estado]));
  // Compra rápida aprobada por el jefe de ventas: ese producto cuenta como aprobado aunque no esté en la aprobación de la compra.
  const rapidasAprobadas = new Set(rapidas.filter(c => c.estado === 'APROBADA').map(c => c.productoId));
  const rapidasSinAprobar = new Map(rapidas.filter(c => c.estado !== 'APROBADA').map(c => [c.productoId, c.estado]));

  // De qué cotización sale cada producto: la compra elegida lo dice en su clave («producto:cotización»); si no, la del mismo proveedor y precio.
  const numeroDe = numerosDeCotizacion(cotRows as any[]);
  const cotPorId = new Map<number, any>((cotRows as any[]).map(c => [Number(c.id), c]));
  const cotizacionDe = (productoId: number, proveedor: string, precio: number): CotizacionDeItem | null => {
    if (rapidasAprobadas.has(productoId)) return null;
    // La clave guarda una sola cotización por producto: con líneas repetidas (415) rotulaba la de otro proveedor, así que se exige el mismo.
    const elegida = cotPorId.get(Number(elegidas[productoId]));
    const id = elegida && nombreComparable(elegida.proveedor_nombre) === nombreComparable(proveedor) ? elegida.id
      : (precioRows as any[]).find(r => Number(r.producto_id) === productoId
        && nombreComparable(r.proveedor_nombre) === nombreComparable(proveedor) && Math.abs(Number(r.precio_unitario) - precio) < 0.01)?.cotizacion_id;
    const c = id != null ? cotPorId.get(Number(id)) : null;
    if (!c) return null;
    const extranjera = !!c.moneda && c.moneda !== 'CLP';
    return {
      id: Number(c.id), numero: numeroDe.get(Number(c.id)) ?? 0,
      moneda: extranjera ? c.moneda : null, tipoCambio: extranjera && Number(c.tipo_cambio_usado) > 0 ? Number(c.tipo_cambio_usado) : null,
      flete: fleteAparteDe(c),
    };
  };

  // La tarjeta es del PROVEEDOR (su RUT), aunque las cotizaciones lo escriban distinto: «CIA.LTDA.» / «CIA. LTDA.» (751), o una ya renombrada
  // como lo llama Obuma al emitir su OC. Con dos tarjetas, la emisión tomaba una y la otra quedaba sin poder emitirse.
  const rutDeProveedor = (rut: string | null | undefined) => (esRutGenericoExtranjero(rut) ? null : rutNormalizado(rut));
  const rutPorNombre = new Map<string, string>();
  for (const [n, f] of fichaPorNombre) { const r = rutDeProveedor(f.rut); if (r) rutPorNombre.set(nombreComparable(n), r); }
  const grupos = new Map<string, ProveedorOrdenCompra>();
  for (const p of cubiertos) {
    const nombre = p.proveedor as string;
    const ficha = fichaPorNombre.get(nombre) || { proveedorId: null, rut: null };
    const extra = ficha.proveedorId != null ? fichaCompleta.get(ficha.proveedorId) : undefined;
    const sku = skuPorProducto.get(p.productoId);
    const claveGrupo = rutPorNombre.get(nombreComparable(nombre)) || nombreComparable(nombre) || nombre;
    if (!grupos.has(claveGrupo)) {
      grupos.set(claveGrupo, {
        proveedorNombre: nombre, proveedorId: ficha.proveedorId, proveedorRut: ficha.rut, proveedorObumaId: extra?.obumaProveedorId ?? null,
        proveedorDireccion: extra?.direccion ?? null, proveedorComuna: extra?.comuna ?? null,
        proveedorEmail: extra?.email ?? null, proveedorTelefono: extra?.telefono ?? null,
        proveedorGiro: extra?.giro ?? null, proveedorContacto: extra?.contacto ?? null,
        items: [], subtotal: 0, fleteSugerido: fletePorDirecta.get(nombre) ?? null,
        monedaCotizacion: monedaPorProveedor.get(nombre)?.moneda ?? null, tipoCambioCotizacion: monedaPorProveedor.get(nombre)?.tipoCambio ?? null,
        yaCreada: null, posibleDuplicadoObuma: null, ocRealObuma: null,
      });
    }
    const grupo = grupos.get(claveGrupo)!;
    // Lo que una forma de escribirlo no traiga (RUT, ficha, flete, moneda) lo completa la otra.
    if (!grupo.proveedorRut && ficha.rut) grupo.proveedorRut = ficha.rut;
    if (grupo.proveedorId == null && ficha.proveedorId != null) Object.assign(grupo, {
      proveedorId: ficha.proveedorId, proveedorObumaId: extra?.obumaProveedorId ?? null,
      proveedorDireccion: extra?.direccion ?? null, proveedorComuna: extra?.comuna ?? null, proveedorEmail: extra?.email ?? null,
      proveedorTelefono: extra?.telefono ?? null, proveedorGiro: extra?.giro ?? null, proveedorContacto: extra?.contacto ?? null,
    });
    grupo.fleteSugerido ??= fletePorDirecta.get(nombre) ?? null;
    grupo.monedaCotizacion ??= monedaPorProveedor.get(nombre)?.moneda ?? null;
    grupo.tipoCambioCotizacion ??= monedaPorProveedor.get(nombre)?.tipoCambio ?? null;
    const subtotal = p.subtotal ?? 0;
    grupo.items.push({
      productoId: p.productoId, descripcion: p.descripcion, cantidad: p.cantidad ?? 1,
      precioUnitario: p.precioUnitario as number, subtotal,
      obumaProductoId: sku?.obumaProductoId ?? null, obumaCodigoComercial: sku?.obumaCodigoComercial ?? null,
      compraRapida: rapidasAprobadas.has(p.productoId),
      cotizacion: cotizacionDe(p.productoId, nombre, p.precioUnitario as number),
      // Una compra rápida solo entra en la OC cuando el jefe de ventas la aprobó (o ratificó); pendiente o rechazada, no.
      aprobado: rapidasSinAprobar.has(p.productoId) ? false : ((!hayDecisiones && compraAprobada) || estadoPorProducto.get(p.productoId) === 'APROBADA' || rapidasAprobadas.has(p.productoId)),
      estadoLinea: rapidasAprobadas.has(p.productoId) ? 'APROBADA' : rapidasSinAprobar.get(p.productoId) === 'RECHAZADA' ? 'RECHAZADA' : rapidasSinAprobar.has(p.productoId) ? 'SIN_DECIDIR' : hayDecisiones ? ((estadoPorProducto.get(p.productoId) as 'APROBADA' | 'RECHAZADA' | undefined) ?? 'SIN_DECIDIR') : null,
    });
    grupo.subtotal += subtotal;
  }
  // El flete de cada cotización elegida del proveedor (la compra directa ya lo trae arriba, por su nombre).
  const deCotizaciones = (items: ItemOrdenCompra[]) => items.filter(i => i.cotizacion && cotPorId.get(i.cotizacion.id)?.origen !== 'directa');
  for (const g of grupos.values()) {
    const f = fleteParaOrden(deCotizaciones(g.items));
    if (f != null) { g.fleteDirecta = g.fleteSugerido ?? null; g.fleteSugerido = f + (g.fleteSugerido ?? 0); }
  }

  // Chequeo anti-duplicado (pedido explícito, 14-sep-2026: caso real donde el encargado ya había
  // creado la OC directo en Obuma y Licitank no se enteró) — solo para grupos que todavía no tienen
  // una OC nuestra Y tienen un proveedor identificado en Obuma; si ya está `yaCreada` no hace falta
  // ni preguntar. En paralelo, son solo llamadas de lectura baratas (comprasOc.list.json).
  // OC reales ya hechas en Obuma para esta licitación (lectura de base, sin llamar a Obuma). Las
  // ANULADAS no cuentan. Se cruzan por RUT del proveedor, no por nombre (la razón social cambia).
  const realesObuma = todasObuma.filter(c => !/anulad/i.test(c.estado || ''));
  // Cada OC vigente que emitió Licitank queda como su propia tarjeta, con SOLO los productos que lleva; lo del mismo proveedor que no va en
  // ninguna queda en una tarjeta «Sin emitir» aparte, para poder emitirle otra orden. Una OC nuestra ANULADA en Obuma ya no cuenta.
  const lista: ProveedorOrdenCompra[] = [];
  for (const g of grupos.values()) {
    const vigentes = ocsPropiasDe(g)
      .filter(oc => !todasObuma.some(c => c.compraOcId === oc.obumaCompraOcId && /anulad/i.test(c.estado || '')));
    if (vigentes.length === 0) { lista.push(g); continue; }
    const conOc = (oc: OcLicitank) => g.items.filter(it => !oc.productos || oc.productos.has(it.productoId));
    // Ninguna OC calza por producto (escenario cambiado después de emitir): como antes, la OC se queda con todo el proveedor.
    const calzan = vigentes.filter(oc => conOc(oc).length > 0);
    const asignados = new Set<number>();
    const tarjetas = (calzan.length ? calzan : [vigentes[0]]).map(oc => {
      const items = (calzan.length ? conOc(oc) : g.items).filter(it => !asignados.has(it.productoId)).map(it => ({ ...it }));
      for (const it of items) asignados.add(it.productoId);
      // Estado real en Obuma de la OC nuestra (SOLICITADA, FACTURADA…), para no mostrarla siempre como "emitida".
      const real = todasObuma.find(c => c.compraOcId === oc.obumaCompraOcId);
      const estado = real?.estado ?? null;
      // Cada línea según la OC de Obuma (visi-cooler 290 de 759-30-LE26: la cotización elegida decía $300.967 y la OC, la buena, $280.447).
      // Si la línea no se reconoce, se queda lo de la cotización.
      let lineasSueltas: ProveedorOrdenCompra['lineasSueltas'];
      if (real) {
        const { enOrden, sueltas } = lineasParaTarjeta(items, oc.guardados, real.items);
        for (const it of items) {
          const l = enOrden.get(it.productoId);
          if (!l) continue;
          it.cantidadOc = l.cantidad; it.precioOc = Math.round(l.precio); it.subtotalOc = Math.round(l.subtotal);
          if (l.codigoComercial && l.codigoComercial !== it.obumaCodigoComercial) { it.skuOc = l.codigoComercial; if (l.nombre) it.nombreOc = l.nombre; }
        }
        // Si no se sabe qué productos lleva la OC, tampoco cuáles de sus líneas sobran.
        if (oc.productos && sueltas.length) lineasSueltas = sueltas.map(({ linea: l, productoId }) => ({
          descripcion: l.descripcion, sku: l.codigoComercial ?? null, cantidad: l.cantidad ?? 0, precio: Math.round(l.precio ?? 0), subtotal: Math.round(l.subtotal ?? (l.precio ?? 0) * (l.cantidad ?? 0)),
          otroProveedor: productoId != null ? cubiertos.find(c => c.productoId === productoId && !g.items.some(i => i.productoId === productoId))?.proveedor ?? null : null,
          otrasOc: productoId == null ? [] : [...new Set([...ocsLicitankPorProveedor.values()].flat()
            .filter(o => o.obumaCompraOcId !== oc.obumaCompraOcId && o.guardados.some(i => Number(i.productoId) === productoId) && !todasObuma.some(c => c.compraOcId === o.obumaCompraOcId && /anulad/i.test(c.estado || '')))
            .map(o => o.folio ?? o.obumaCompraOcId))],
        }));
      }
      // El monto es el de la OC como está HOY en Obuma, no el que se guardó al emitirla (OC 4068: se emitió por $1.406.000 y es $1.770.801).
      const totalHoy = real?.totalOriginal ?? real?.total;
      return { ...g, items, lineasSueltas, subtotal: items.reduce((s, it) => s + it.subtotal, 0),
        yaCreada: { obumaCompraOcId: oc.obumaCompraOcId, folio: oc.folio, total: totalHoy != null && totalHoy > 0 ? Math.round(totalHoy) : oc.total,fechaOc: oc.fechaOc, estado, creadoPor: oc.creadoPor ?? null } };
    });
    const faltan = g.items.filter(it => !asignados.has(it.productoId));
    // Lo que falta solo abre otra orden si queda algo por comprar. Un producto rechazado, o ya comprado por otra vía (fletes agregados
    // después como producto sin SKU, p. ej. «Transporte Punta Ranco (OC 3998)» de 1191), se queda mostrado en la última OC, como antes.
    const subestado = new Map(productosCompra.map((x: any) => [Number(x.id), String(x.subestado ?? '')]));
    // Una compra rápida APROBADA que no se hizo en tienda (el gasto con SKU y OC: grúa, flete, adicional) queda «Comprado» al aprobarse, pero su
    // OC todavía no existe: sigue por comprar y abre otra orden al mismo proveedor (1202333-67-LE26: más piolas a QUALITY RUBBER, OC 4102 ya emitida).
    const sinOcRapida = new Set(rapidas.filter(r => r.estado === 'APROBADA' && !r.yaComprada).map(r => r.productoId));
    const porComprar = (it: ItemOrdenCompra) => it.estadoLinea !== 'RECHAZADA'
      && (['', 'PENDIENTE', 'COTIZANDO'].includes(subestado.get(it.productoId) ?? '') || sinOcRapida.has(it.productoId));
    if (faltan.some(porComprar)) {
      // El flete de una cotización que ya salió en otra orden no se cobra de nuevo al emitir lo que falta de ella.
      const cobradas = new Set(vigentes.filter(oc => oc.conFlete).flatMap(oc => deCotizaciones(conOc(oc)).map(i => i.cotizacion!.id)));
      for (const it of faltan) if (it.cotizacion && cobradas.has(it.cotizacion.id)) it.cotizacion = { ...it.cotizacion, flete: null };
      const deTodo = fleteParaOrden(deCotizaciones(g.items));   // null = no hay fletes con casilla: queda como antes
      const fleteFaltan = deTodo == null && cobradas.size === 0 ? g.fleteSugerido : fleteParaOrden(faltan);
      lista.push(...tarjetas, { ...g, fleteSugerido: fleteFaltan, items: faltan, subtotal: faltan.reduce((s, it) => s + it.subtotal, 0), yaCreada: null });
    } else {
      const ultima = tarjetas[tarjetas.length - 1];
      ultima.items.push(...faltan); ultima.subtotal += faltan.reduce((s, it) => s + it.subtotal, 0);
      // Si uno de estos ya venía como línea de la orden (el flete de la OC 3998, con SKU genérico), se reconoce por el monto y no se cuenta dos veces.
      for (const it of faltan) {
        const n = ultima.lineasSueltas?.findIndex(l => Math.abs(l.subtotal - it.subtotal) <= 1) ?? -1;
        if (n >= 0) ultima.lineasSueltas!.splice(n, 1);
      }
      lista.push(...tarjetas);
    }
  }
  // Tercera vía de reconocimiento: por SKU de los productos. Cuando el proveedor de la ficha no tiene RUT ni id de Obuma (cotización
  // leída de un PDF, proveedor extranjero «SinRut») el cruce por proveedor falla aunque la OC ya exista en Obuma con los mismos SKU
  // (1095439-8-LP26: Dercomaq, Metalúrgica Hund, Yucheng y Henan Saloni aparecían «Sin emitir»). Solo vale un SKU propio de UN producto
  // de este negocio y que no sea un código genérico de servicio (p. ej. «100 · TRANSPORTE», compartido por todos los fletes).
  const usosSku = new Map<string, number>();
  for (const g of grupos.values()) for (const it of g.items) for (const k of [it.obumaProductoId, it.obumaCodigoComercial]) if (k) usosSku.set(String(k), (usosSku.get(String(k)) ?? 0) + 1);
  const skuUtil = (k: string | null | undefined): k is string => !!k && usosSku.get(String(k)) === 1 && !/^\d{1,4}$/.test(String(k));
  // Un SKU genérico se descarta ENTERO: su código («100») y también su id de producto en Obuma (1078284), que es largo y pasaba el filtro.
  // 387-55-LE26 (12-nov-2026): el flete de Juan Carlos Salinas se llevaba la OC 3998 de Punta Ranco (sillas + su línea de transporte SKU 100).
  const esGenerico = (it: { obumaCodigoComercial?: string | null }) => !!it.obumaCodigoComercial && /^\d{1,4}$/.test(String(it.obumaCodigoComercial));
  for (const g of lista) {
    const rut = rutNormalizado(g.proveedorRut);
    // Se cruza por RUT y también por el id del proveedor en Obuma: cuando la sincronización no logra leer el RUT del proveedor
    // (caso 387-55-LE26: las 22 OC quedaron sin RUT) el RUT solo no alcanza y la OC ya hecha en Obuma aparecía «Sin emitir».
    const obumaProvId = g.proveedorId != null ? fichaCompleta.get(g.proveedorId)?.obumaProveedorId ?? null : null;
    // Cuarta vía: la razón social. Obuma puede tener el mismo proveedor extranjero DOS veces (NINGBO BOPU: 198849 «SinRut» y 198850 con el RUT genérico),
    // y la OC hecha a mano quedó en el otro: ni RUT, ni id, ni SKU (línea suelta «fc-…» sin código) la reconocen. Solo entre OC ya cruzadas con ESTA licitación.
    const nombreGrupo = nombreComparable(g.proveedorNombre);
    const skusDelGrupo = new Set(g.items.filter(it => !esGenerico(it)).flatMap(it => [it.obumaProductoId, it.obumaCodigoComercial]).filter(skuUtil).map(String));
    if (!rut && !obumaProvId && skusDelGrupo.size === 0 && nombreGrupo.length < 8) continue;
    // Las OC que emitió Licitank (de cualquier tarjeta del proveedor) no cuentan como "reales": la real es la que se hizo directo en Obuma.
    const delProveedor = realesObuma.filter(c => !idsOcLicitank.has(String(c.compraOcId))
      && ((!!rut && rutNormalizado(c.proveedorRut) === rut) || (!!obumaProvId && c.proveedorObumaId === String(obumaProvId))
        || c.items.some(i => (!!i.productoId && skusDelGrupo.has(String(i.productoId))) || (!!i.codigoComercial && skusDelGrupo.has(String(i.codigoComercial))))
        || (nombreGrupo.length >= 8 && nombreComparable(c.proveedorRazonSocial) === nombreGrupo)));
    if (delProveedor.length === 0) continue;
    // Cobertura por producto (4043 de REPAMAQ, 1095439-8-LP26): la OC solo traía el armado, pero el cruce por proveedor daba «emitida»
    // a los 3 productos. Un producto con SKU propio que no aparece en ninguna línea de esas OC NO está cubierto.
    const skusEnOc = new Set(delProveedor.flatMap(c => c.items.flatMap(i => [i.productoId, i.codigoComercial])).filter((k): k is string => !!k).map(String));
    if (skusEnOc.size > 0) {
      for (const it of g.items) {
        const ks = [it.obumaProductoId, it.obumaCodigoComercial].filter(skuUtil).map(String);
        if (ks.length > 0) it.enOcObuma = ks.some(k => skusEnOc.has(k));
      }
      // Ninguno de los productos con SKU está en esas OC: no hay OC real de lo que compramos, solo de otro asunto del mismo proveedor.
      if (g.items.some(it => it.enOcObuma === false) && !g.items.some(it => it.enOcObuma !== false)) continue;
    }
    for (const it of g.items) {
      const ks = [it.obumaProductoId, it.obumaCodigoComercial].filter(skuUtil).map(String);
      if (ks.length === 0) {
        // SKU genérico (fletes «100 · TRANSPORTE»: las OC de Obuma no distinguen un flete de otro): se cruza por el monto de la línea.
        // Si el monto no calza con ninguna OC no se adivina: se dejan todos los folios (foliosOc ausente).
        const porMonto = delProveedor.filter(c => c.items.some(i => [i.subtotal, i.precio].some(m => m != null && Math.abs(m - it.subtotal) <= 1)));
        if (porMonto.length > 0) it.foliosOc = porMonto.map(c => c.folio || c.compraOcId);
        continue;
      }
      it.foliosOc = delProveedor.filter(c => c.items.some(i => ks.includes(String(i.productoId)) || ks.includes(String(i.codigoComercial)))).map(c => c.folio || c.compraOcId);
      // Obuma tiene tope diario en comprasOc.listItems: si la copia no trajo las líneas de la OC, no se sabe qué producto lleva cada una y el producto
      // salía «Sin emitir» aunque la OC existe (759-21-LE26). Solo si NINGUNA de esas OC tiene líneas se le asignan todas las del proveedor.
      if (it.foliosOc.length === 0 && delProveedor.every(c => c.items.length === 0)) it.foliosOc = delProveedor.map(c => c.folio || c.compraOcId);
    }
    g.ocRealObuma = {
      folios: delProveedor.map(c => c.folio || c.compraOcId),
      totalNeto: Math.round(delProveedor.reduce((s, c) => s + netoDeCompra(c), 0)),
      estados: [...new Set(delProveedor.map(c => c.estado || '—'))],
      fecha: delProveedor.map(c => c.fechaIngreso).filter(Boolean).sort()[0] ?? null,
    };
  }

  // Producto incluido en la OC que emitió Licitank: suma su folio.
  for (const g of lista) {
    if (!g.yaCreada) continue;
    const propios = ocsPropiasDe(g).find(oc => oc.obumaCompraOcId === g.yaCreada!.obumaCompraOcId)?.productos;
    if (!propios) continue;
    const folio = g.yaCreada.folio ?? g.yaCreada.obumaCompraOcId;
    for (const it of g.items) if (propios.has(it.productoId)) it.foliosOc = [...(it.foliosOc ?? []), folio];
  }

  if (buscarDuplicados) {
    const licitacionDup = await licitacionDeNegocio(negocioId).catch(() => null);
    await Promise.all(lista.filter(g => !g.yaCreada && !g.ocRealObuma && g.proveedorId != null).map(async g => {
      const obumaProveedorId = g.proveedorId != null ? fichaCompleta.get(g.proveedorId)?.obumaProveedorId : null;
      if (!obumaProveedorId) return;
      g.posibleDuplicadoObuma = await buscarOcRealSimilar(obumaProveedorId, g.items.map(it => it.descripcion), idsOcLicitank, licitacionDup).catch(() => null);
    }));
  }

  // La pantalla de «Crear OC» muestra las mismas líneas que se van a emitir (la OC las vuelve a calcular al emitir).
  for (const g of lista) {
    if (g.yaCreada) continue;
    const partidas = await partirEnTramos(negocioId, g.items, false).catch(() => g.items);
    g.items = g.items.map(it => { const l = partidas.filter(x => x.productoId === it.productoId); return l.length > 1 ? { ...it, lineasReales: l.map(({ descripcion, cantidad, precioUnitario, subtotal }) => ({ descripcion, cantidad, precioUnitario, subtotal })) } : l[0]?.avisoCantidad ? { ...it, avisoCantidad: l[0].avisoCantidad } : it; });
  }
  return lista;
}

/** Productos de una compra que ya van en una OC vigente de otro proveedor, para avisar (nunca bloquea). Solo lee la base. */
export async function productosYaEnOtraOc(negocioId: number, items: Array<{ productoId: number; proveedor: string }>): Promise<Map<number, OtraOc[]>> {
  if (!items.length) return new Map();
  const [[emitidas], [skuRows], [cotRows], reales] = await Promise.all([
    pool.query(`SELECT obuma_compra_oc_id, obuma_folio, proveedor_nombre, proveedor_rut, items_json FROM compras_orden_compra_obuma WHERE negocio_id = ?`, [negocioId]) as any,
    pool.query(`SELECT producto_id, obuma_producto_id, obuma_codigo_comercial FROM compras_sku WHERE negocio_id = ?`, [negocioId]) as any,
    pool.query(`SELECT proveedor_nombre, proveedor_rut FROM compras_cotizacion WHERE negocio_id = ?`, [negocioId]) as any,
    licitacionDeNegocio(negocioId).then(c => c ? comprasObumaDeLicitacion(c) : []),
  ]);
  const rut = (r: string | null | undefined) => (esRutGenericoExtranjero(r) ? null : rutNormalizado(r) || null);
  const rutDe = new Map((cotRows as any[]).map(c => [nombreComparable(c.proveedor_nombre), rut(c.proveedor_rut)]));
  const anuladas = new Set(reales.filter(c => /anulad/i.test(c.estado || '')).map(c => String(c.compraOcId)));
  const propias = new Set((emitidas as any[]).map(r => String(r.obuma_compra_oc_id)));
  const productosDe = (json: string | null): number[] => { try { return (JSON.parse(json || '[]') as any[]).filter(i => i.productoId != null).map(i => Number(i.productoId)); } catch { return []; } };
  const ordenes = [
    ...(emitidas as any[]).filter(r => !anuladas.has(String(r.obuma_compra_oc_id)))
      .map(r => ({ folio: String(r.obuma_folio ?? r.obuma_compra_oc_id), proveedor: String(r.proveedor_nombre ?? ''), rut: rut(r.proveedor_rut), productos: productosDe(r.items_json), skus: [] as string[] })),
    ...reales.filter(c => !anuladas.has(String(c.compraOcId)) && !propias.has(String(c.compraOcId)) && c.proveedorRazonSocial)
      .map(c => ({ folio: c.folio || c.compraOcId, proveedor: c.proveedorRazonSocial!, rut: rut(c.proveedorRut), productos: null,
        skus: c.items.filter(i => i.cantidadNegocio !== 0).flatMap(i => [i.productoId, i.codigoComercial]).filter((k): k is string => !!k) })),
  ];
  const skuDe = new Map((skuRows as any[]).map(r => [Number(r.producto_id), [r.obuma_producto_id, r.obuma_codigo_comercial].filter(k => k && k !== '0').map(String)]));
  return productosEnOtraOc(items.map(i => ({ ...i, rut: rutDe.get(nombreComparable(i.proveedor)) ?? null })), ordenes, skuDe);
}

/** Un producto con OC emitida pasa a «Comprado». Misma regla que «Órdenes y facturas»: la OC que emitió Licitank (sus productos marcados) o
 *  una OC real hecha directo en Obuma al mismo proveedor (por RUT, sin anuladas). Solo avanza desde Pendiente o Cotizando: nunca retrocede
 *  ni pisa En bodega / Entregado. Antes crear la OC no tocaba el estado y la 1191 seguía «Pendiente» con OC y factura (22-oct-2026). */
export async function marcarCompradosConOc(negocioId: number, grupos?: ProveedorOrdenCompra[], quitados?: number[]): Promise<number[]> {
  try { return await marcarCompradosConOcInterno(negocioId, grupos, quitados); } finally {
    await sincronizarTareaOcProveedores(negocioId);
    await refrescarFoliosReparto(negocioId).catch(e => console.warn('[compras-oc] no se pudo refrescar los folios del reparto:', String(e).slice(0, 150)));
  }
}

/** Todo lo que tiene que quedar al día cuando cambia una OC (se emite, se anula, se factura, llega desde Obuma), en CUALQUIER negocio:
 *  productos Comprado/Pendiente, tarea de OC a proveedores, folios del reparto y el margen aprobado. Nunca bloquea la acción principal. */
export async function sincronizarTrasCambioDeOc(negocioId: number, quitados?: number[]): Promise<void> {
  await marcarCompradosConOc(negocioId, undefined, quitados).catch(e => console.warn(`[compras-oc] negocio ${negocioId}: no se pudo marcar Comprado:`, String(e).slice(0, 150)));
  await revisarMargenAprobado(negocioId).catch(e => console.warn(`[compras-oc] negocio ${negocioId}: no se pudo revisar el margen:`, String(e).slice(0, 150)));
}

/** Después de traer OC desde Obuma (botón o cron): sincroniza los negocios de Compras de esas licitaciones. */
export async function sincronizarNegociosDeLicitaciones(codigos: string[]): Promise<number> {
  if (!codigos.length) return 0;
  const [rows] = await pool.query(`SELECT negocio_id FROM compras_asignacion WHERE licitacion_codigo IN (?)`, [[...new Set(codigos)]]) as any;
  for (const r of rows as any[]) await sincronizarTrasCambioDeOc(Number(r.negocio_id));   // en serie a propósito: no saturar la BD desde el cron
  return (rows as any[]).length;
}

/** El «N° de OC» del reparto administrativo se escribía una vez, al emitir desde Licitank, y no se enteraba de nada más (979: quedó
 *  «4037, 4038» con la 4038 anulada y sin la 4041 hecha directo en Obuma). Ahora se mantiene: saca los folios anulados (Obuma u OC propia)
 *  y agrega los vigentes que falten (emitidos desde Licitank, hechos directo en Obuma, OC propias). Lo escrito a mano se respeta. Solo
 *  toca el texto si el hito ya existe; no marca el hito por su cuenta. */
export async function refrescarFoliosReparto(negocioId: number): Promise<void> {
  const [[rep]] = await pool.query(`SELECT oc_numero FROM compras_reparto_administrativo WHERE negocio_id = ? AND oc_emitida_at IS NOT NULL`, [negocioId]) as any;
  if (!rep) return;
  const codigo = await licitacionDeNegocio(negocioId);
  const [obuma, [lic], [prop]] = await Promise.all([
    codigo ? comprasObumaDeLicitacion(codigo) : Promise.resolve([]),
    pool.query(`SELECT COALESCE(obuma_folio, obuma_compra_oc_id) AS ref, obuma_compra_oc_id FROM compras_orden_compra_obuma WHERE negocio_id = ? ORDER BY created_at`, [negocioId]) as any,
    pool.query(`SELECT folio, estado FROM compras_oc_propia WHERE negocio_id = ? ORDER BY id`, [negocioId]).catch(() => [[]]) as any,
  ]);
  const anulada = (c: { estado: string | null }) => /anulad/i.test(c.estado || '');
  const estadoPorId = new Map(obuma.map(c => [String(c.compraOcId), c]));
  const anulados = new Set<string>([
    ...obuma.filter(anulada).map(c => String(c.folio || c.compraOcId)),
    ...(prop as any[]).filter(p => p.estado === 'ANULADA').map(p => String(p.folio)),
  ]);
  const vigentes: string[] = [
    ...(lic as any[]).filter(r => { const c = estadoPorId.get(String(r.obuma_compra_oc_id)); return !c || !anulada(c); }).map(r => String(r.ref)),
    ...obuma.filter(c => !anulada(c)).map(c => String(c.folio || c.compraOcId)),
    ...(prop as any[]).filter(p => p.estado !== 'ANULADA').map(p => String(p.folio)),
  ];
  const actuales = String(rep.oc_numero || '').split(/[,;]+|\s+/).map(s => s.trim()).filter(Boolean);
  const nuevos = [...new Set([...actuales.filter(f => !anulados.has(f)), ...vigentes])];
  const texto = nuevos.join(', ') || null;
  if (texto === (rep.oc_numero || null)) return;
  await pool.query(`UPDATE compras_reparto_administrativo SET oc_numero = ? WHERE negocio_id = ?`, [texto, negocioId]);
}

async function marcarCompradosConOcInterno(negocioId: number, grupos?: ProveedorOrdenCompra[], quitados: number[] = []): Promise<number[]> {
  const [gs, [ocRows], [propRows], obuma] = await Promise.all([
    grupos ? Promise.resolve(grupos) : proveedoresParaOrdenCompra(negocioId, { buscarDuplicados: false }),
    // Todas las OC que emitió Licitank en Obuma, con su estado real en Obuma (si la sincronización aún no la trae, cuenta como vigente).
    pool.query(
      `SELECT o.obuma_compra_oc_id, o.items_json, oc.estado FROM compras_orden_compra_obuma o
         LEFT JOIN obuma_compras oc ON oc.compra_oc_id = o.obuma_compra_oc_id
        WHERE o.negocio_id = ?`, [negocioId]) as any,
    // OC propias (Comercial MP): también compran (979: la vacuolavadora seguía «Pendiente» con su OC MP-2026-0001 emitida).
    pool.query(`SELECT items_json, estado FROM compras_oc_propia WHERE negocio_id = ?`, [negocioId]).catch(() => [[]]) as any,
    licitacionDeNegocio(negocioId).then(c => c ? comprasObumaDeLicitacion(c) : []).catch(() => []),
  ]);
  const ids = new Set<number>();        // productos con una OC vigente
  const enAnulada = new Set<number>(quitados);  // productos que estaban en una OC que se anuló, o cuya línea se borró en Obuma
  const leer = (json: string | null, destino: Set<number>) => {
    try { for (const it of JSON.parse(json || '[]')) if (it?.productoId != null) destino.add(Number(it.productoId)); } catch { /* items_json corrupto: no se adivina */ }
  };
  for (const r of ocRows as any[]) leer(r.items_json, /anulad/i.test(r.estado || '') ? enAnulada : ids);
  for (const r of propRows as any[]) leer(r.items_json, r.estado === 'ANULADA' ? enAnulada : ids);
  for (const g of gs) {
    if (!g.yaCreada && g.ocRealObuma) for (const it of g.items) if (it.aprobado && it.estadoLinea !== 'RECHAZADA' && it.enOcObuma !== false) ids.add(it.productoId);
  }

  // También las anuladas que se hicieron directo en Obuma (sin fila en Licitank): se reconocen por el SKU.
  for (const id of productosSoloEnOcAnuladas(gs.flatMap(g => g.items), obuma, new Set((ocRows as any[]).map(r => String(r.obuma_compra_oc_id))))) enAnulada.add(id);

  // Vuelta atrás: un producto que quedó «Comprado» por una OC que después se anuló, y que no está en ninguna OC vigente ni tiene compra
  // rápida aprobada, vuelve a «Pendiente». Antes se quedaba «Comprado» para siempre y nadie veía que faltaba comprarlo.
  const sinOc = [...enAnulada].filter(id => !ids.has(id));
  if (sinOc.length) {
    const rapidas = await productosConCompraRapidaAprobada(negocioId);
    const volver = sinOc.filter(id => !rapidas.has(id));
    if (volver.length) {
      const [comp] = await pool.query(
        `SELECT id, descripcion FROM compras_producto WHERE negocio_id = ? AND id IN (?) AND subestado = 'COMPRADO'`, [negocioId, volver]) as any;
      const reabrir = comp as { id: number; descripcion: string }[];
      if (reabrir.length) {
        await pool.query(`UPDATE compras_producto SET subestado = 'PENDIENTE', updated_at = ? WHERE negocio_id = ? AND id IN (?) AND subestado = 'COMPRADO'`,
          [ahoraChileSQL(), negocioId, reabrir.map(r => Number(r.id))]);
        await registrarEvento({
          tipo: 'COMPRAS_PRODUCTO_REABIERTO', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId: null, actorNombre: 'Sistema',
          mensaje: `Vuelve a «Pendiente» porque su orden de compra se anuló o se le quitó esa línea, y no hay otra vigente: ${reabrir.map(r => `«${String(r.descripcion).split(' - ')[0].slice(0, 60)}»`).join(', ')}.`,
          metadata: { negocio_id: negocioId, productos: reabrir.map(r => Number(r.id)) },
        }).catch(() => {});
      }
    }
  }

  if (ids.size === 0) return [];
  const [pend] = await pool.query(
    `SELECT id FROM compras_producto WHERE negocio_id = ? AND id IN (?) AND subestado IN ('PENDIENTE', 'COTIZANDO')`, [negocioId, [...ids]]) as any;
  const cambiar = (pend as any[]).map(r => Number(r.id));
  if (cambiar.length === 0) return [];
  await pool.query(`UPDATE compras_producto SET subestado = 'COMPRADO', updated_at = ? WHERE negocio_id = ? AND id IN (?) AND subestado IN ('PENDIENTE', 'COTIZANDO')`,
    [ahoraChileSQL(), negocioId, cambiar]);
  return cambiar;
}

export async function formasDePagoObuma(): Promise<ObumaFormaPago[]> {
  return listarFormasPago();
}

export interface FichaProveedorObuma {
  proveedorId: string; rut: string; razonSocial: string; direccion: string | null; comuna: string | null;
  telefono: string | null; email: string | null; giro: string | null; contacto: string | null;
}

/** Pedido explícito del usuario: la creación del proveedor en Obuma NUNCA es automática — se
 *  verifica por RUT, y si no existe, la UI ofrece un botón que abre un formulario con TODOS los
 *  campos reales de Obuma para que la persona decida qué llenar y lo cree a mano (ver
 *  crearProveedorEnObumaExplicito). Esto solo verifica, nunca escribe. */
export async function verificarProveedorEnObuma(rut: string, nombre?: string | null, obumaId?: string | null): Promise<FichaProveedorObuma | null> {
  // El RUT genérico de extranjeros lo comparten todos (por RUT, Obuma devuelve al primero, que es otro): se identifica por el elegido o por NOMBRE.
  const buscado = nombreComparable(nombre);
  const p = esRutGenericoExtranjero(rut)
    ? (obumaId || buscado ? (await proveedoresObumaCompleto()).find(x => esRutGenericoExtranjero(x.proveedor_rut) && (obumaId ? String(x.proveedor_id) === obumaId : nombreComparable(x.proveedor_razon_social) === buscado)) : null)
    : await proveedorPorRut(rut);
  if (!p) return null;
  return {
    proveedorId: p.proveedor_id, rut, razonSocial: p.proveedor_razon_social,
    direccion: p.proveedor_direccion || null, comuna: p.proveedor_comuna || null,
    telefono: (p.proveedor_telefono as string) || null, email: (p.proveedor_email as string) || null,
    giro: p.proveedor_giro_comercial || null, contacto: p.proveedor_contacto || null,
  };
}

/** Cuerpo del formulario → datos de creación. Valida lo que el formulario web de Obuma marca como
 *  obligatorio (razón social, contacto, teléfono, e-mail); lanza Error con el mensaje para mostrar. */
export function datosProveedorDesdeBody(body: any): DatosCrearProveedorObuma {
  const t = (k: string) => String(body?.[k] ?? '').trim() || null;
  const rut = t('rut'), razonSocial = t('razonSocial');
  if (!rut) throw new Error('Falta el RUT.');
  if (!razonSocial) throw new Error('Falta la razón social.');
  if (!t('contacto')) throw new Error('Falta el nombre de contacto (Obuma lo exige).');
  if (!t('telefono')) throw new Error('Falta el teléfono (Obuma lo exige).');
  if (!t('email')) throw new Error('Falta el e-mail (Obuma lo exige).');
  return {
    rut, razonSocial, nombreFantasia: t('nombreFantasia'), contacto: t('contacto'), giro: t('giro'),
    esSupermercado: !!body.esSupermercado, esFactoring: !!body.esFactoring,
    direccion: t('direccion'), comuna: t('comuna'), region: t('region'), pais: t('pais'),
    telefono: t('telefono'), celular: t('celular'), email: t('email'), website: t('website'), observacion: t('observacion'),
    cuentaContable: t('cuentaContable'), formaPago: t('formaPago'), centroCosto: t('centroCosto'),
    bancoCuenta: t('bancoCuenta'), nroCuenta: t('nroCuenta'), tipoCuenta: t('tipoCuenta'),
    tipoProveedorId: t('tipoProveedorId'), tags: t('tags'),
    listaPrecio: t('listaPrecio'), tipoDespacho: t('tipoDespacho'), medioDespacho: t('medioDespacho'),
    cuentaCorriente: !!body.cuentaCorriente, creditoAprobado: t('creditoAprobado'),
    diasPago: t('diasPago'), plazoPago: t('plazoPago'), permitirDteSinOc: !!body.permitirDteSinOc,
  };
}

/** Crea el proveedor en Obuma — escritura real, disparada SOLO por una acción explícita de la
 *  persona en el modal (nunca desde `crearOrdenCompraParaProveedor`). */
export async function crearProveedorEnObumaExplicito(datos: DatosCrearProveedorObuma): Promise<{ proveedorId: string; noGuardados: string[] }> {
  // De a uno por proveedor: un extranjero se crea por la web (tarda) y un segundo clic lo dejaría repetido.
  return conCandado(`prov-obuma-${nombreComparable(datos.razonSocial)}`.slice(0, 64), 'Ya se está creando este proveedor en Obuma. Espera unos segundos.', async () => {
    // Última barrera contra duplicados: un RUT ya registrado no se crea otra vez (con el genérico de extranjeros, el mismo nombre).
    const ya = await verificarProveedorEnObuma(datos.rut, datos.razonSocial);
    if (ya) throw new Error(`Ya existe en Obuma un proveedor con el RUT ${datos.rut}: «${ya.razonSocial}». Usa ese.`);
    return crearProveedorObuma(datos);
  });
}

/** Crea la OC de verdad en Obuma para UN proveedor del escenario elegido (spec §11.1, escritura
 *  real — nunca se llama sin que un humano lo haya pedido explícitamente). Se habilita con el
 *  mismo criterio que el SKU: recién con la Compuerta 1 (compra) aprobada, porque antes de eso no
 *  hay compra real que emitir. */
export async function crearOrdenCompraParaProveedor(...args: Parameters<typeof emitirOrdenCompra>): ReturnType<typeof emitirOrdenCompra> {
  // De a una por negocio: dos envíos a la vez pasaban ambos las revisiones y salían DOS órdenes reales.
  return conCandado(`oc-obuma-${args[0]}`, 'Ya se está creando una orden de compra de este negocio. Espera unos segundos y revisa antes de intentar de nuevo.', () => emitirOrdenCompra(...args));
}

/** Que Obuma no conteste no es lo mismo que «el proveedor no está»: decirlo así invitaba a crearlo repetido. */
const sinConsultarProveedor = (e: unknown): never => {
  console.error('[compras-oc] no se pudo consultar el proveedor en Obuma:', String(e).slice(0, 200));
  throw new Error('No se pudo consultar el proveedor en Obuma. Vuelve a intentar en un momento.');
};

async function emitirOrdenCompra(
  negocioId: number, proveedorNombre: string,
  opciones: {
    formaPagoId: string; incluirFlete: boolean; fleteMonto: number | null; confirmarPeseADuplicado?: boolean; productoIds?: number[]; centroCostoId?: string; fechaEntrega: string; metodoDespacho: string;
    /** «Inventario / Gasto / Activo» de Obuma. Si no viene: inventario (combustible: gasto). */
    concepto?: 'inventario' | 'gasto' | 'activo';
    /** OC internacional: moneda de Obuma (ID de pg-monedas) y tipo de cambio (CLP por 1 unidad). Los montos de Licitank (pesos) se convierten. */
    internacional?: boolean; monedaId?: string | null; tipoCambio?: number | null;
    /** Orden de UNA cotización: puede salir antes de aprobar la compra completa si sus productos están aprobados y el margen proyectado cumple. */
    porCotizacion?: boolean;
    /** Lo que escribe quien emite (p. ej. el N° de cotización del proveedor). Vacía, la OC sale sin observación: el sistema no pone nada. */
    observacion?: string | null;
    /** RUT de la tarjeta: identifica al proveedor aunque una OC anterior le haya cambiado el nombre al de Obuma. */
    proveedorRut?: string | null;
  },
  actorId: number, actorNombre: string | null,
): Promise<{ obumaCompraOcId: string; folio: string | null; total: number; monedaCodigo: string; totalMoneda: number; advertencia: string | null }> {
  // Modo pruebas sobre la base real: no se emite ninguna orden. Con OBUMA_SIMULAR=1 (copia local) se emite una simulada.
  if (enModoPruebas() && process.env.OBUMA_SIMULAR !== '1') throw new Error('Modo pruebas: no se emite la orden de compra.');
  // Control de gasto (pedido explícito del usuario): dinero de verdad sale recién cuando se crea la
  // OC en Obuma, así que ese es el punto de mayor riesgo — se exigen AMBAS compuertas aprobadas, no
  // solo la de compra. La spec (§11.1) solo pide la Compuerta 1 para arrancar "el proceso documental
  // posterior"; esto es un guardarraíl adicional, no una regla que la contradiga.
  const { compra, margen } = await obtenerAprobaciones(negocioId);
  // EXCEPCIÓN (compra rápida, migration-151): sin las dos compuertas solo se puede emitir una OC cuyos productos sean TODOS compras rápidas
  // aprobadas por el jefe de ventas. Se valida abajo, cuando ya se sabe qué productos entran en la orden.
  const errorCompuertas =
    !compra || !['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(compra.estado)
      ? 'La orden de compra se emite después de aprobada la Compuerta 1 (Aprobación de compra) — spec §11.1.'
      : !margen || !['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(margen.estado)
        ? 'Falta aprobar la Compuerta 2 (Aprobación de margen) — control de gasto: no se emite dinero real sin las dos compuertas.'
        : null;
  const rapidasAprobadas = errorCompuertas ? await productosConCompraRapidaAprobada(negocioId) : new Set<number>();
  if (errorCompuertas && !opciones.porCotizacion && rapidasAprobadas.size === 0) throw new Error(errorCompuertas);

  const grupos = await proveedoresParaOrdenCompra(negocioId);
  // Un proveedor puede tener su OC ya emitida y otra tarjeta con lo que le falta: se emite sobre la que está pendiente.
  const rutPedido = esRutGenericoExtranjero(opciones.proveedorRut) ? null : rutNormalizado(opciones.proveedorRut);
  const mismo = (g: ProveedorOrdenCompra) => g.proveedorNombre === proveedorNombre || nombreComparable(g.proveedorNombre) === nombreComparable(proveedorNombre)
    || (!!rutPedido && rutNormalizado(g.proveedorRut) === rutPedido);
  const grupo = grupos.find(g => mismo(g) && !g.yaCreada) ?? grupos.find(mismo);
  if (!grupo) throw new Error('Ese proveedor no tiene ítems en el escenario elegido.');
  if (grupo.yaCreada) throw new Error(`Ya existe una orden de compra para este proveedor en Obuma (folio ${grupo.yaCreada.folio ?? grupo.yaCreada.obumaCompraOcId}).`);
  // Si lo que se emite es solo lo que la OC de Obuma no trae (enOcObuma === false), no es un duplicado: no pide confirmación.
  const soloLoQueFalta = !!opciones.productoIds?.length && opciones.productoIds.every(id => grupo.items.find(it => it.productoId === id)?.enOcObuma === false);
  if (grupo.ocRealObuma && !soloLoQueFalta && !opciones.confirmarPeseADuplicado) {
    throw new Error(`Este proveedor ya tiene OC realizada directo en Obuma para esta licitación (folio ${grupo.ocRealObuma.folios.join(', ')}). No se crea otra; si de verdad es una compra adicional, confirma para continuar igual.`);
  }
  // Segundo freno (no solo el aviso en pantalla): caso real, 14-sep-2026 — el encargado de compras
  // ya había creado esta misma OC directo en Obuma, y Licitank no se enteraba porque solo miraba su
  // propia tabla. Mismo criterio "avisa, exige confirmación explícita" que el presupuesto/margen —
  // no bloquea de plano por si la coincidencia de palabras es casualidad, pero nunca deja pasar en
  // silencio sin que alguien confirme a propósito.
  if (grupo.posibleDuplicadoObuma && !opciones.confirmarPeseADuplicado) {
    throw new Error(
      `Ya existe una OC real en Obuma para este proveedor que menciona algo parecido: `
      + `"${grupo.posibleDuplicadoObuma.referencia}" (folio ${grupo.posibleDuplicadoObuma.folio ?? '—'}, ${grupo.posibleDuplicadoObuma.fecha.slice(0, 10)}, `
      + `${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(grupo.posibleDuplicadoObuma.total)}). `
      + `Revísala antes de crear otra — si de verdad es una compra distinta, confirma para continuar igual.`,
    );
  }
  if (opciones.incluirFlete && !(opciones.fleteMonto! > 0)) throw new Error('Falta el monto del flete.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opciones.fechaEntrega)) throw new Error('Falta la fecha de entrega de los productos.');
  if (!(METODOS_DESPACHO_OBUMA as readonly string[]).includes(opciones.metodoDespacho)) throw new Error('Falta el método de despacho.');
  // Nacional o internacional: lo elige la persona en el formulario. Internacional exige una moneda extranjera real de Obuma y su tipo de cambio.
  const internacional = !!opciones.internacional;
  let moneda: { id: string; codigo: string } | null = null;
  const tc = Number(opciones.tipoCambio);
  if (internacional) {
    moneda = (await listarMonedasExtranjerasObuma()).find(m => m.id === String(opciones.monedaId ?? '')) ?? null;
    if (!moneda) throw new Error('Elige la moneda de la orden de compra internacional.');
    if (!(Number.isFinite(tc) && tc > 0)) throw new Error('Falta el tipo de cambio de la orden de compra internacional.');
  }
  // Licitank guarda los precios en pesos; la OC internacional va en la moneda extranjera (pesos ÷ tipo de cambio).
  const aMonedaOc = (clp: number) => internacional ? clp / tc : clp;

  // Qué productos entran en la orden: los que la persona marcó; si no marcó, los aprobados. Un producto RECHAZADO nunca entra.
  const marcados = opciones.productoIds?.length ? new Set(opciones.productoIds) : null;
  if (marcados) {
    const desconocidos = [...marcados].filter(id => !grupo.items.some(it => it.productoId === id));
    if (desconocidos.length) {
      // Reintentar una orden ya emitida cae aquí: sus productos ya están en la tarjeta de esa OC.
      const oc = grupos.find(g => mismo(g) && g.yaCreada && g.items.some(it => desconocidos.includes(it.productoId)))?.yaCreada;
      throw new Error(oc ? `Esos productos ya están en la orden de compra ${oc.folio ?? oc.obumaCompraOcId} de este proveedor: no se crea otra.` : 'Hay productos marcados que no son de este proveedor en la compra elegida.');
    }
  }
  const itemsOrden = grupo.items.filter(it => (marcados ? marcados.has(it.productoId) : it.aprobado !== false) && it.estadoLinea !== 'RECHAZADA');
  if (itemsOrden.length === 0) throw new Error('No hay productos para esta orden: marca al menos uno (los rechazados no se pueden incluir).');
  // Regla del dueño (1202333-67-LE26, OC 4102–4104 salieron sin SKU): ninguna línea de una OC sale sin SKU de Obuma, ni siquiera una compra rápida.
  const sinSku = itemsOrden.filter(it => !it.obumaProductoId && !it.obumaCodigoComercial);
  if (sinSku.length) throw new Error(`Falta crear el SKU de: ${sinSku.map(it => `«${it.descripcion.slice(0, 60)}»`).join(', ')}. Créalo en «Aprobación y SKU» antes de emitir la orden de compra.`);
  // Una compra rápida pendiente (o rechazada) no se emite aunque se haya marcado a mano: primero la aprueba el jefe de ventas.
  const { compras: rapidasOC } = await listarComprasRapidas(negocioId).catch(() => ({ compras: [] as CompraRapida[] }));
  if (rapidasOC.some(c => c.estado !== 'APROBADA' && itemsOrden.some(it => it.productoId === c.productoId)))
    throw new Error('Hay compras rápidas que el jefe de ventas todavía no aprueba: desmárcalas de la orden.');
  if (opciones.porCotizacion) {
    const compraAprobada = ['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(compra?.estado ?? '');
    const motivo = motivoNoEmitirPorCotizacion(itemsOrden, {
      compraAprobada, margenEstado: margen?.estado ?? null, minimo: MARGEN_MINIMO_PCT,
      margen: errorCompuertas ? await calcularMargenPrevisto(negocioId) : null,
    });
    // Con las dos compuertas aprobadas solo queda exigir que la orden sea de una sola cotización.
    if (motivo) throw new Error(motivo);
  } else if (errorCompuertas && !itemsOrden.every(it => rapidasAprobadas.has(it.productoId))) throw new Error(`${errorCompuertas} Solo las compras rápidas aprobadas por el jefe de ventas se pueden emitir antes: marca solo esos productos.`);

  const licitacionCodigo = await licitacionDeNegocio(negocioId);
  const fecha = ahoraChileSQL().slice(0, 10);

  // El proveedor tiene que YA estar registrado en Obuma antes de emitir la OC — pedido explícito:
  // la creación del proveedor NUNCA es automática, la persona la hace a mano desde el modal (ver
  // verificarProveedorEnObuma/crearProveedorEnObumaExplicito). Acá solo se comprueba, no se crea.
  // Proveedor extranjero sin RUT chileno (ej. Ningbo): si ya está en Obuma se busca por su id de Obuma y se emite con la ficha que Obuma tiene.
  let ficha: FichaProveedorObuma | null;
  // RUT genérico de extranjeros (55.555.555-5): Obuma devuelve siempre el primero de la lista (otro proveedor), así que se busca por su id
  // de Obuma o, si no está enlazado, por el NOMBRE entre los que comparten ese RUT.
  const rutGenerico = esRutGenericoExtranjero(grupo.proveedorRut);
  let obumaIdExtranjero = grupo.proveedorObumaId;
  if (rutGenerico && !obumaIdExtranjero) {
    const igual = (await proveedoresObumaCompleto().catch(sinConsultarProveedor)).filter(p => esRutGenericoExtranjero(p.proveedor_rut) && nombreComparable(p.proveedor_razon_social) === nombreComparable(grupo.proveedorNombre));
    if (igual.length === 1) obumaIdExtranjero = String(igual[0].proveedor_id);
    else throw new Error(igual.length > 1
      ? `Hay ${igual.length} proveedores «${grupo.proveedorNombre}» en Obuma con el RUT genérico: enlaza el correcto en Proveedores antes de emitir la orden.`
      : `«${grupo.proveedorNombre}» no está en Obuma con el RUT genérico 55.555.555-5: créalo primero en Obuma (o enlázalo en Proveedores) para emitir la orden.`);
  }
  if (grupo.proveedorRut?.trim() && !rutGenerico) ficha = await verificarProveedorEnObuma(grupo.proveedorRut).catch(sinConsultarProveedor);
  else if (obumaIdExtranjero) {
    const p = await proveedorPorId(obumaIdExtranjero).catch(sinConsultarProveedor);
    ficha = p ? {
      proveedorId: p.proveedor_id, rut: p.proveedor_rut || '', razonSocial: p.proveedor_razon_social,
      direccion: p.proveedor_direccion || null, comuna: p.proveedor_comuna || null,
      telefono: (p.proveedor_telefono as string) || null, email: (p.proveedor_email as string) || null,
      giro: p.proveedor_giro_comercial || null, contacto: p.proveedor_contacto || null,
    } : null;
  } else throw new Error('Este proveedor no tiene RUT ni está vinculado a Obuma — complétalo en Proveedores (RUT o proveedor de Obuma) antes de emitir la orden de compra.');
  if (!ficha) throw new Error('Este proveedor todavía no está creado en Obuma — créalo primero con el botón "Crear proveedor en Obuma".');

  // Centro de costo real, si esta licitación ya tiene un Proyecto armado en Obuma (ver
  // buscarCentroCostoPorLicitacion) — si no lo tiene, se omite del payload sin bloquear la OC.
  // El centro de costo elegido en el formulario manda; si no se eligió, el que se detecta por el código de la licitación.
  const centroCosto = opciones.centroCostoId ? { id: opciones.centroCostoId } : licitacionCodigo ? await buscarCentroCostoPorLicitacion(licitacionCodigo).catch(() => null) : null;

  const relProyecto = centroCosto && 'relProyectoId' in centroCosto ? centroCosto.relProyectoId : null;
  const folioPr = licitacionCodigo ? await folioProyectoPorLicitacion(licitacionCodigo, relProyecto).catch(() => null) : null;

  // El nombre de la forma de pago (Obuma lo guarda como texto; con el ID la OC queda mostrando solo un número).
  const formaPagoNombre = (await listarFormasPago().catch(() => [])).find(f => f.id === opciones.formaPagoId)?.nombre ?? null;

  // Nombre y descripción del SKU en Obuma: la línea de la OC lleva el nombre del SKU, no el texto de la licitación.
  const productosObuma = await datosProductosObuma(itemsOrden.map(it => it.obumaProductoId).filter((x): x is string => !!x));
  // Cargas de combustible: cada una sale con DOS líneas (combustible afecto + «impuesto especifico» exento), como la OC 4058. El precio de la
  // compra aprobada (neto + impuesto) tiene que ser el de la carga: si alguien lo cambió a mano, no se emite una OC que no cuadra.
  const cargas = await cargasDeProductos(itemsOrden.map(it => it.productoId));
  for (const it of itemsOrden) {
    const carga = cargas.get(it.productoId);
    if (carga && Math.abs(it.precioUnitario * it.cantidad - calcularCarga(carga).costo) > 1)
      throw new Error(`La carga de combustible «${it.descripcion}» suma ${calcularCarga(carga).costo} (neto + impuesto) pero la compra aprobada dice ${Math.round(it.precioUnitario * it.cantidad)}: corrígela antes de emitir la OC.`);
  }
  const lineasOrden = await partirEnTramos(negocioId, itemsOrden, true);
  // Si la persona ya confirmó que es otra compra, o la orden cubre solo lo que la de Obuma no trae, no se vuelve a frenar.
  const revisarRepetida = opciones.confirmarPeseADuplicado || soloLoQueFalta ? undefined : {
    proveedorObumaId: String(ficha.proveedorId),
    ocsRegistradas: new Set<string>(((await pool.query(`SELECT obuma_compra_oc_id FROM compras_orden_compra_obuma`))[0] as any[]).map(r => String(r.obuma_compra_oc_id))),
  };
  const creada = await crearOrdenCompraObuma({
    revisarRepetida,
    proveedorRut: ficha.rut || null, proveedorRazonSocial: ficha.razonSocial,
    proveedorDireccion: ficha.direccion, proveedorComuna: ficha.comuna,
    proveedorEmail: ficha.email, proveedorTelefono: ficha.telefono,
    fecha, formaPagoId: opciones.formaPagoId, formaPagoNombre,
    // «ID 345-4-LE26 PR-200»: el código de la licitación y, si el proyecto ya existe en Obuma, su número PR.
    referencia: licitacionCodigo
      ? [licitacionCodigo, folioPr ? `PR-${folioPr}` : null].filter(Boolean).join(' ')
      : `negocio-${negocioId}`,
    // «inventario» es lo que activa el botón Inventario en la pantalla de Obuma.
    // Una OC solo de combustible va como «gasto», igual que las hechas a mano en Obuma (4058 y 4076: compra_oc_concepto = gasto).
    ...(opciones.concepto
      ? { concepto: opciones.concepto }   // lo eligió la persona en la pantalla
      : cargas.size > 0 && itemsOrden.every(it => cargas.has(it.productoId))
      ? { concepto: 'gasto' }   // probado con la OC 4082: queda «gasto»; la cuenta de cabecera (oc_concepto_gasto) Obuma la ignora por API, queda la del producto
      : { concepto: 'inventario' }),
    // Solo lo que escribió la persona: sin texto, la OC sale sin observación (el código de la licitación va en la referencia).
    observacion: opciones.observacion?.trim() || null,
    centroCostoId: centroCosto?.id ?? null,
    centroCostoCodigo: centroCosto ? ((await centrosDeCostoCompleto().catch(() => [])).find(c => c.id === centroCosto.id)?.codigo || null) : null,
    items: lineasOrden.flatMap(it => {
      const carga = cargas.get(it.productoId);
      if (carga) {
        // La primera línea lleva el SKU del servicio; la del impuesto es texto, como el flete (no tiene producto en el catálogo).
        return lineasOcCombustible(carga, it.descripcion).map((l, i) => ({
          productoIdObuma: i === 0 ? it.obumaProductoId : null, codigoComercial: i === 0 ? it.obumaCodigoComercial : null,
          nombre: l.nombre, cantidad: l.cantidad, precioUnitarioNeto: aMonedaOc(l.precioUnitarioNeto), exento: l.exento,
          descripcion: l.descripcion,
        }));
      }
      return [{
        productoIdObuma: it.obumaProductoId, codigoComercial: it.obumaCodigoComercial,
        nombre: (it.obumaProductoId && productosObuma.get(it.obumaProductoId)?.nombre) || it.descripcion, cantidad: it.cantidad, precioUnitarioNeto: aMonedaOc(it.precioUnitario),
        // La descripción que el encargado escribió en el producto de Obuma al crear el SKU (si no hay, la línea va sin descripción).
        descripcion: (it.obumaProductoId && productosObuma.get(it.obumaProductoId)?.descripcion) || null,
      }];
    }),
    fleteMonto: opciones.incluirFlete && opciones.fleteMonto != null ? aMonedaOc(opciones.fleteMonto) : null,
    fechaEntrega: opciones.fechaEntrega, metodoDespacho: opciones.metodoDespacho,
    internacional, monedaId: moneda?.id ?? null, tipoCambio: internacional ? tc : null,
  }).catch(async e => {
    // La orden que ya está en Obuma se trae a Licitank, para que la tarjeta la muestre y deje confirmar si de verdad es otra compra.
    if (e instanceof OcRepetidaError && licitacionCodigo) await sincronizarComprasObuma({ paginas: 1, soloCodigo: licitacionCodigo, pantalla: true }).catch(() => {});
    throw e;
  });
  // En Licitank (margen, pagos, «Sin emitir»/emitida) todo se mide en pesos: la OC internacional se guarda con su equivalente en CLP.
  const subtotalClp = internacional ? Math.round(creada.subtotalNeto * tc) : creada.subtotalNeto;
  const totalClp = internacional ? Math.round(creada.total * tc) : creada.total;
  const montoTexto = internacional
    ? `${moneda!.codigo} ${creada.total.toLocaleString('es-CL', { maximumFractionDigits: 2 })} (internacional, TC ${tc}, ≈ ${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(totalClp)})`
    : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(creada.total);

  const nombreReal = (ficha.razonSocial || '').replace(/\s+/g, ' ').trim() || grupo.proveedorNombre;   // el de Obuma, no el del archivo
  const ahora = ahoraChileSQL();
  await pool.query(
    `INSERT INTO compras_orden_compra_obuma
       (negocio_id, proveedor_id, proveedor_nombre, proveedor_rut, obuma_compra_oc_id, obuma_folio, items_json,
        incluye_flete, flete_monto, subtotal_neto, total_neto, forma_pago_codigo, forma_pago_nombre, fecha_oc,
        creado_por, creado_por_nombre, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      negocioId, grupo.proveedorId, nombreReal, grupo.proveedorRut ?? (ficha.rut || null),
      creada.compraOcId, creada.folio, JSON.stringify(lineasOrden),
      opciones.incluirFlete ? 1 : 0, opciones.incluirFlete ? opciones.fleteMonto : null,
      subtotalClp, totalClp, opciones.formaPagoId, null, fecha,
      actorId, actorNombre, ahora,
    ],
  );

  // Licitank pasa a llamar al proveedor como Obuma (cotizaciones, ficha y compra elegida); la OC ya quedó guardada con ese nombre.
  await usarNombreRealDeObuma(negocioId, grupo.proveedorNombre, nombreReal).catch(() => {});
  await registrarEvento({
    tipo: 'COMPRAS_OC_OBUMA_CREADA', licitacionCodigo, actorId, actorNombre,
    mensaje: `Se creó la orden de compra en Obuma para "${nombreReal}" — folio ${creada.folio ?? creada.compraOcId}, ${montoTexto}.`,
    metadata: { negocio_id: negocioId, proveedor: grupo.proveedorNombre, obuma_compra_oc_id: creada.compraOcId, internacional, moneda: moneda?.codigo ?? 'CLP', tipo_cambio: internacional ? tc : null },
  });

  // Refleja el hito del checklist (§11) con TODOS los folios emitidos hasta ahora para este
  // negocio — puede haber más de una OC (una por proveedor), el checklist muestra el resumen.
  const [todas] = await pool.query(
    `SELECT COALESCE(obuma_folio, obuma_compra_oc_id) AS ref FROM compras_orden_compra_obuma WHERE negocio_id = ? ORDER BY created_at`,
    [negocioId],
  ) as any;
  const resumenFolios = (todas as any[]).map(r => r.ref).join(', ');
  // El hito exige una nota de respaldo al marcarse por primera vez: se deja la que corresponde (la orden recién creada), no se pide a mano.
  // Antes faltaba y la OC quedaba creada en Obuma pero la pantalla mostraba «No se pudo crear la orden de compra».
  await marcarHitoReparto(negocioId, 'ocEmitida', {
    activo: true, ocNumero: resumenFolios,
    nota: `OC emitida desde Licitank en Obuma: folio ${creada.folio ?? creada.compraOcId} a ${nombreReal}, ${internacional ? montoTexto : `${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(creada.subtotalNeto)} neto`}.`,
  }, actorId, actorNombre);
  // La orden recién creada se copia ya desde Obuma: sin eso «Ver OC» no salía hasta la siguiente sincronización (296: 4137 y 4138). Con tope, no frena la pantalla.
  if (licitacionCodigo) await Promise.race([
    sincronizarComprasObuma({ paginas: 1, soloCodigo: licitacionCodigo, pantalla: true }),
    new Promise(r => setTimeout(r, 8_000)),
  ]).catch(e => console.warn('[compras-oc] no se pudo copiar la OC recién creada:', String(e).slice(0, 150)));
  await sincronizarTrasCambioDeOc(negocioId);

  // Con el RUT genérico Obuma elige el proveedor por RUT (la API no recibe id) y toma el primero de la lista: se relee la OC y, si quedó con
  // otro proveedor (caso OC 4109: Omar en vez de Xiamen), se avisa para corregirlo a mano en Obuma.
  let advertencia: string | null = null;
  if (rutGenerico && obumaIdExtranjero) {
    const real = await leerOcObuma(creada.compraOcId).catch(() => null);
    if (real?.proveedorId && real.proveedorId !== String(obumaIdExtranjero)) {
      advertencia = `Obuma asignó la OC ${creada.folio ?? creada.compraOcId} a otro proveedor (id ${real.proveedorId}) porque el RUT 55.555.555-5 lo comparten todos los extranjeros. Cámbiala a «${nombreReal}» directo en Obuma.`;
      await registrarEvento({
        tipo: 'COMPRAS_OC_PROVEEDOR_DISTINTO', licitacionCodigo, actorId, actorNombre, mensaje: advertencia,
        metadata: { negocio_id: negocioId, obuma_compra_oc_id: creada.compraOcId, proveedor_esperado: String(obumaIdExtranjero), proveedor_en_obuma: real.proveedorId },
      }).catch(() => {});
    }
  }

  return { obumaCompraOcId: creada.compraOcId, folio: creada.folio, total: totalClp, monedaCodigo: moneda?.codigo ?? 'CLP', totalMoneda: creada.total, advertencia };
}

/** Los productos cotizados con parte de las unidades a otro precio (talla 45 de 1191688-50-LE26) salen en la OC en sus líneas reales.
 *  La cotización se reconoce por el precio por unidad aprobado; si ninguna calza exacto, el producto va en una sola línea. */
/*  Con líneas repartidas a mano (migration-216) mandan esas. Si no cubren lo que se compra, `estricto` (al emitir) corta con el motivo;
 *  en la pantalla el producto queda en una línea con `avisoCantidad`. */
async function partirEnTramos<T extends { lineasReales?: unknown; avisoCantidad?: string; productoId: number; descripcion: string; cantidad: number; precioUnitario: number; subtotal: number }>(negocioId: number, items: T[], estricto: boolean): Promise<T[]> {
  if (!items.length) return items;
  const [rows] = await pool.query(
    `SELECT i.cotizacion_id, i.producto_id, i.precio_base, i.precio_unitario, c.descuento_sobre_total, c.descuento_pct FROM compras_cotizacion_item i JOIN compras_cotizacion c ON c.id = i.cotizacion_id
      WHERE c.negocio_id = ? AND i.producto_id IN (${items.map(() => '?').join(',')})`,
    [negocioId, ...items.map(it => it.productoId)]) as any;
  const ids = [...new Set((rows as any[]).map(r => Number(r.cotizacion_id)))];
  const [adicionales, vinculos] = await Promise.all([adicionalesDeCotizaciones(ids), vinculosDeCotizaciones(ids)]);
  const enLineas = (it: T, lineas: Array<{ cantidad: number; precioUnitario: number; tramo: string | null }>): T[] =>
    lineas.map(l => ({ ...it, lineasReales: undefined, descripcion: l.tramo ? `${it.descripcion} - ${l.tramo}` : it.descripcion, cantidad: l.cantidad, precioUnitario: l.precioUnitario, subtotal: Math.round(l.cantidad * l.precioUnitario) }));
  return items.flatMap(it => {
    for (const r of rows as any[]) {
      if (Number(r.producto_id) !== it.productoId || Math.abs(Number(r.precio_unitario) - it.precioUnitario) >= 0.01) continue;
      const clave = `${r.cotizacion_id}:${it.productoId}`;
      const base = r.precio_base != null ? Number(r.precio_base) : null;
      const ads = adicionales.get(clave) ?? [];
      const sobreTotal = Number(r.descuento_sobre_total) === 1;
      const repartidas = vinculosVigentes(vinculos.get(clave), base);
      if (repartidas.length) {
        const oc = lineasOcPorVinculos(it.cantidad, repartidas, ads, sobreTotal ? Number(r.descuento_pct) : null);
        if (!oc) return [it];
        if ('lineas' in oc) return enLineas(it, oc.lineas);
        if (estricto) throw new Error(`«${it.descripcion.split(' - ')[0].slice(0, 60)}»: ${oc.falta}. Completa las líneas en «Repartir en líneas» o cambia la cantidad a comprar.`);
        return [{ ...it, avisoCantidad: oc.falta }];
      }
      const lineas = sobreTotal ? null : lineasPorTramo(it, base, ads);
      if (lineas) return enLineas(it, lineas);
    }
    return [it];
  });
}

/** Lo que hoy tiene una OC (emitida desde Licitank en este negocio) en Obuma, para armar el formulario de «Modificar OC». */
export async function leerOcParaModificar(negocioId: number, obumaCompraOcId: string, esAdmin = false) {
  const [rows] = await pool.query(`SELECT id FROM compras_orden_compra_obuma WHERE negocio_id = ? AND obuma_compra_oc_id = ? LIMIT 1`, [negocioId, obumaCompraOcId]) as any;
  if (!(rows as any[])[0]) throw new Error('Esa orden de compra no pertenece a este negocio.');
  const oc = await leerOcObuma(obumaCompraOcId);
  if (!oc) throw new Error('No se encontró la orden de compra en Obuma.');
  const yaFacturada = oc.lineas.some(l => l.cantidadFacturada > 0 || l.cantidadDespachada > 0);
  const bloqueo = /anulad/i.test(oc.estado) ? 'La orden está anulada.'
    : yaFacturada && !esAdmin ? 'La orden ya tiene productos facturados o despachados.'
    : oc.lineas.some(l => l.descuento !== 0) ? 'La orden tiene descuentos: modifícala directo en Obuma.' : null;
  return {
    id: oc.id, folio: oc.folio, estado: oc.estado, internacional: oc.internacional, tipoCambio: oc.tipoCambio, bloqueo,
    aviso: yaFacturada && esAdmin && !bloqueo ? 'Esta orden ya tiene productos facturados o despachados. Como administrador puedes modificarla, pero la factura del proveedor no cambia: revisa que la OC y la factura queden cuadradas.' : null,
    observacion: oc.observacion, fechaEntrega: oc.fechaEntrega.split('-').reverse().join('-'), metodoDespacho: oc.metodoDespacho,
    neto: oc.neto, iva: oc.iva, total: oc.total,
    lineas: oc.lineas.map(l => ({ codId: l.codId, nombre: l.nombre, descripcion: l.descripcion, cantidad: l.cantidad, precio: l.precio, subtotal: l.subtotal })),
  };
}

/** Tras modificar una OC: marca SOLO esa en la copia local y la vuelve a leer (1 listado + sus líneas). Si Obuma no responde, la marca
 *  queda y la relee la próxima sincronización. */
async function releerOcEnCopia(obumaCompraOcId: string, licitacionCodigo: string | null): Promise<void> {
  await pool.query(`UPDATE obuma_compras SET raw_json = JSON_SET(raw_json, '$.lectura_incompleta', 1) WHERE compra_oc_id = ?`, [obumaCompraOcId])
    .catch(e => console.warn('[compras-oc] no se pudo marcar la OC para releer:', String(e).slice(0, 150)));
  if (licitacionCodigo) await Promise.race([
    sincronizarComprasObuma({ soloCodigo: licitacionCodigo, pantalla: true }),
    new Promise(r => setTimeout(r, 8_000)),
  ]).catch(e => console.warn('[compras-oc] no se pudo copiar la OC modificada:', String(e).slice(0, 150)));
}

/** Productos de este proveedor que volvieron a «Pendiente» porque una OC perdió su línea y que siguen sin orden: al actualizar la OC se revisa
 *  si en realidad quedaron juntos en la línea de otro producto. */
async function productosQuePerdieronSuLinea(negocioId: number, obumaCompraOcId: string, proveedorNombre: string, proveedorRut: string | null): Promise<ItemOc[]> {
  const [rows] = await pool.query(
    `SELECT metadata FROM historial_eventos WHERE tipo = 'COMPRAS_PRODUCTO_REABIERTO' AND licitacion_codigo = ?`, [await licitacionDeNegocio(negocioId)]) as any;
  const ids = new Set<number>();
  for (const r of rows as any[]) {
    try {
      const m = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata;
      if (Number(m?.negocio_id) === negocioId) for (const id of m.productos ?? []) ids.add(Number(id));
    } catch { /* metadata ilegible: no se adivina */ }
  }
  if (!ids.size) return [];
  const rut = esRutGenericoExtranjero(proveedorRut) ? null : rutNormalizado(proveedorRut);
  return (await proveedoresParaOrdenCompra(negocioId, { buscarDuplicados: false }))
    // La tarjeta de esta misma OC también: con todas sus líneas sin producto, se queda con los que perdieron la suya (OC 4138).
    .filter(g => (!g.yaCreada || g.yaCreada.obumaCompraOcId === obumaCompraOcId) && ((!!rut && rutNormalizado(g.proveedorRut) === rut) || nombreComparable(g.proveedorNombre) === nombreComparable(proveedorNombre)))
    .flatMap(g => g.items).filter(it => ids.has(it.productoId) && it.estadoLinea !== 'RECHAZADA') as unknown as ItemOc[];
}

/** Para OC modificadas DIRECTO en Obuma: lee la OC como está hoy allá y deja Licitank igual (líneas nuevas, quitadas, cantidades, precios,
 *  totales, estado de Comprado y margen). Las líneas que ya conocía conservan sus datos propios; las nuevas se agregan; las que ya no están se sacan. */
export async function sincronizarOcDesdeObuma(
  negocioId: number, obumaCompraOcId: string, actorId: number, actorNombre: string | null,
): Promise<{ folio: string | null; total: number; lineas: number; cambio: boolean }> {
  const [rows] = await pool.query(
    `SELECT id, items_json, flete_monto, proveedor_nombre, proveedor_rut, total_neto FROM compras_orden_compra_obuma WHERE negocio_id = ? AND obuma_compra_oc_id = ? LIMIT 1`,
    [negocioId, obumaCompraOcId]) as any;
  const fila = (rows as any[])[0];
  if (!fila) throw new Error('Esa orden de compra no pertenece a este negocio.');
  const oc = await leerOcObuma(obumaCompraOcId);
  if (!oc) throw new Error('No se encontró la orden de compra en Obuma.');
  if (/anulad/i.test(oc.estado)) throw new Error('La orden está anulada en Obuma.');
  const factor = oc.internacional && oc.tipoCambio > 0 ? oc.tipoCambio : 1;

  let anteriores: any[] = [];
  try { anteriores = JSON.parse(fila.items_json || '[]'); } catch { /* items_json corrupto: se rearma desde Obuma */ }
  // Si en Obuma juntaron en una línea dos productos iguales, los dos siguen en la orden (OC 4169: volvían a «Pendiente» y se podían comprar de nuevo).
  const [cantRows] = await pool.query(`SELECT id, cantidad FROM compras_producto WHERE negocio_id = ?`, [negocioId]) as any;
  const reparto = repartirLineasOc(anteriores, oc.lineas, factor, {
    cantidadDe: new Map((cantRows as any[]).map(r => [Number(r.id), Number(r.cantidad) || 0])),
    sueltos: await productosQuePerdieronSuLinea(negocioId, obumaCompraOcId, fila.proveedor_nombre, fila.proveedor_rut),
  });
  const items = reparto.grupos.flatMap(g => g.items);
  const juntos = items.filter(i => i.unidoA != null);
  const flete = oc.lineas.find(l => /^FLETE/i.test(l.nombre));
  const subtotalClp = Math.round(oc.lineas.reduce((s, l) => s + l.subtotal, 0) * factor), totalClp = Math.round(oc.total * factor);
  const cambio = JSON.stringify(items) !== JSON.stringify(anteriores) || Math.round(Number(fila.total_neto)) !== totalClp;
  await pool.query(
    `UPDATE compras_orden_compra_obuma SET items_json = ?, subtotal_neto = ?, total_neto = ?, flete_monto = ? WHERE id = ?`,
    [JSON.stringify(items), subtotalClp, totalClp, fila.flete_monto != null && flete ? Math.round(flete.subtotal * factor) : fila.flete_monto, fila.id]);
  // Le cambiaron el producto a la línea: el SKU del producto en Licitank pasa a ser el de la orden (si no, la tarjeta seguía mostrando el viejo).
  const skuNuevos: string[] = [];
  for (const s of reparto.skuCambiados) {
    if (!s.codigoComercial || reparto.skuCambiados.some(o => o !== s && o.productoId === s.productoId)) continue;   // en dos líneas con SKU distintos: no se elige
    const [u] = await pool.query(
      `UPDATE compras_sku SET sku_propio = ?, obuma_producto_id = ?, obuma_codigo_comercial = ?, verificado_obuma = 1 WHERE negocio_id = ? AND producto_id = ? AND obuma_producto_id <> ?`,
      [s.codigoComercial.slice(0, 80), s.obumaProductoId, s.codigoComercial, negocioId, s.productoId, s.obumaProductoId]) as any;
    if (u.affectedRows) skuNuevos.push(`${s.antes ?? 'sin código'} → ${s.codigoComercial}`);
  }
  if (cambio) {
    await registrarEvento({
      tipo: 'COMPRAS_OC_OBUMA_MODIFICADA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
      mensaje: `Se actualizó la orden de compra ${oc.folio ?? oc.id} (${fila.proveedor_nombre}) con lo que tiene en Obuma: ${oc.lineas.length} línea(s), total ${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(totalClp)}.${juntos.length ? ` Siguen comprados en esta orden, juntos en la línea de otro producto igual: ${juntos.map(i => `«${String(i.descripcion).split(' - ')[0].slice(0, 60)}»`).join(', ')}.` : ''}${skuNuevos.length ? ` SKU cambiado: ${skuNuevos.join(', ')}.` : ''}`,
      metadata: { negocio_id: negocioId, obuma_compra_oc_id: obumaCompraOcId, origen: 'sincronizacion_desde_obuma' },
    }).catch(() => {});
  }
  // El producto cuya línea se borró en Obuma vuelve a «Pendiente» (si no está en otra OC), para poder corregir su SKU y agregarlo de nuevo.
  const quedan = new Set(items.map(it => Number(it.productoId)));
  await releerOcEnCopia(obumaCompraOcId, await licitacionDeNegocio(negocioId));
  await sincronizarTrasCambioDeOc(negocioId, anteriores.map(it => Number(it.productoId)).filter(id => id > 0 && !quedan.has(id)));
  return { folio: oc.folio, total: totalClp, lineas: oc.lineas.length, cambio };
}

/** Botón «Sincronizar con Obuma»: después de renovar la copia de Obuma, deja al día las OC que emitió Licitank y quedaron distintas (OC 4169: se
 *  corrigió en Obuma y Licitank seguía con las cantidades viejas). Solo gasta consultas en las que cambiaron; si una falla, sigue con las demás.
 *  Las internacionales no: Obuma tiene algunas en pesos con tipo de cambio (OC 4071) y el total quedaría multiplicado; se actualizan a mano. */
export async function actualizarOcsEmitidas(negocioId: number, actorId: number, actorNombre: string | null): Promise<{ actualizadas: string[]; fallidas: string[] }> {
  const [rows] = await pool.query(
    `SELECT o.obuma_compra_oc_id, o.obuma_folio, o.items_json, o.total_neto, o.flete_monto, c.total, c.items_json AS lineas_json, c.raw_json
       FROM compras_orden_compra_obuma o JOIN obuma_compras c ON c.compra_oc_id = o.obuma_compra_oc_id
      WHERE o.negocio_id = ? AND (c.estado IS NULL OR UPPER(c.estado) NOT LIKE '%ANULAD%')`, [negocioId]) as any;
  const actualizadas: string[] = [], fallidas: string[] = [];
  for (const r of rows as any[]) {
    const folio = String(r.obuma_folio ?? r.obuma_compra_oc_id);
    try {
      if (String(JSON.parse(r.raw_json || '{}').compra_oc_internacional) === '1') continue;
      const distinta = ocDistintaDeObuma(
        { items: JSON.parse(r.items_json || '[]'), total: Number(r.total_neto), conFlete: r.flete_monto != null },
        { lineas: (JSON.parse(r.lineas_json || '[]') as any[]).map(l => ({ nombre: String(l.producto_nombre ?? ''), cantidad: Number(l.cantidad) || 0, precio: Number(l.precio) || 0, productoId: l.producto_id != null ? String(l.producto_id) : null })), total: Number(r.total) });
      if (!distinta) continue;
      if ((await sincronizarOcDesdeObuma(negocioId, String(r.obuma_compra_oc_id), actorId, actorNombre)).cambio) actualizadas.push(folio);
    } catch (e) {
      console.warn(`[compras-oc] no se pudo actualizar la OC ${folio} desde Obuma:`, String(e).slice(0, 150));
      fallidas.push(folio);
    }
  }
  return { actualizadas, fallidas };
}

/** Modifica una OC ya creada: la cambia en Obuma (releída y verificada) y deja Licitank al día (líneas, totales, margen, bitácora). */
export async function modificarOrdenCompraNegocio(
  negocioId: number, obumaCompraOcId: string, cambios: CambiosOcObuma, actorId: number, actorNombre: string | null,
): Promise<{ folio: string | null; total: number; simulado: boolean }> {
  const [rows] = await pool.query(
    `SELECT id, items_json, flete_monto, proveedor_nombre, proveedor_rut FROM compras_orden_compra_obuma WHERE negocio_id = ? AND obuma_compra_oc_id = ? LIMIT 1`,
    [negocioId, obumaCompraOcId]) as any;
  const fila = (rows as any[])[0];
  if (!fila) throw new Error('Esa orden de compra no pertenece a este negocio.');
  if (cambios.fechaEntrega && !/^\d{4}-\d{2}-\d{2}$/.test(cambios.fechaEntrega)) throw new Error('La fecha de entrega no es válida.');
  if (cambios.metodoDespacho && !(METODOS_DESPACHO_OBUMA as readonly string[]).includes(cambios.metodoDespacho)) throw new Error('El método de despacho no es válido.');

  const r = await modificarOrdenCompraObuma(obumaCompraOcId, cambios, { rut: fila.proveedor_rut || null, razonSocial: String(fila.proveedor_nombre || '') });
  if (r.simulado) return { folio: r.antes.folio, total: r.total, simulado: true };
  const oc = r.despues!;
  const factor = oc.internacional && oc.tipoCambio > 0 ? oc.tipoCambio : 1;   // Licitank guarda todo en pesos

  // Items guardados en Licitank: se actualiza cantidad y precio de los que calzan con una línea de la OC (por producto de Obuma, código o nombre).
  let items: any[] = [];
  try { items = JSON.parse(fila.items_json || '[]'); } catch { /* items_json corrupto: no se toca */ }
  // Productos que se SUMAN a la OC: entran a items_json antes de calzar con las líneas de Obuma (así quedan con su cantidad y precio reales y con su productoId).
  for (const n of (cambios.lineasNuevas ?? []) as Array<NonNullable<CambiosOcObuma['lineasNuevas']>[number] & { compraProductoId?: number }>) {
    items.push({ productoId: n.compraProductoId ?? null, descripcion: n.nombre, cantidad: n.cantidad, precioUnitario: n.precio, subtotal: Math.round(n.cantidad * n.precio), obumaProductoId: n.obumaProductoId, obumaCodigoComercial: n.codigoComercial ?? null });
  }
  const reparto = repartirLineasOc(items, oc.lineas, factor);
  items = [...reparto.grupos.filter(g => !g.nueva).flatMap(g => g.items), ...reparto.sinLinea];
  const flete = oc.lineas.find(l => /^FLETE/i.test(l.nombre));
  const subtotalClp = Math.round(r.subtotal * factor), totalClp = Math.round(oc.total * factor);
  await pool.query(
    `UPDATE compras_orden_compra_obuma SET items_json = ?, subtotal_neto = ?, total_neto = ?, flete_monto = ? WHERE id = ?`,
    [JSON.stringify(items), subtotalClp, totalClp, fila.flete_monto != null && flete ? Math.round(flete.subtotal * factor) : fila.flete_monto, fila.id]);

  const licitacionCodigo = await licitacionDeNegocio(negocioId);
  const cambiosTexto = [
    ...r.antes.lineas.flatMap(a => {
      const d = oc.lineas.find(l => l.codId === a.codId) ?? oc.lineas[r.antes.lineas.indexOf(a)];
      if (!d) return [];
      const c: string[] = [];
      if (d.cantidad !== a.cantidad) c.push(`cantidad ${a.cantidad}→${d.cantidad}`);
      if (d.precio !== a.precio) c.push(`precio ${a.precio}→${d.precio}`);
      if (d.descripcion !== a.descripcion) c.push('descripción');
      if (d.nombre !== a.nombre) c.push(`nombre → «${d.nombre.slice(0, 40)}»`);
      return c.length ? [`«${a.nombre.slice(0, 40)}»: ${c.join(', ')}`] : [];
    }),
    ...(oc.observacion !== r.antes.observacion ? ['observación'] : []),
    ...(oc.fechaEntrega !== r.antes.fechaEntrega ? ['fecha de entrega'] : []),
    ...(oc.metodoDespacho !== r.antes.metodoDespacho ? ['método de despacho'] : []),
  ];
  await registrarEvento({
    tipo: 'COMPRAS_OC_OBUMA_MODIFICADA', licitacionCodigo, actorId, actorNombre,
    mensaje: `Se modificó la orden de compra ${oc.folio ?? oc.id} en Obuma (${fila.proveedor_nombre}): ${cambiosTexto.join('; ') || 'sin cambios de datos'}. Total ahora ${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(totalClp)}${oc.internacional ? ' (equivalente en pesos)' : ''}.`,
    metadata: { negocio_id: negocioId, obuma_compra_oc_id: obumaCompraOcId, antes_total: r.antes.total, despues_total: oc.total },
  }).catch(() => {});
  await releerOcEnCopia(obumaCompraOcId, licitacionCodigo);
  await sincronizarTrasCambioDeOc(negocioId, reparto.soltados.map(i => Number(i.productoId)));
  return { folio: oc.folio, total: totalClp, simulado: false };
}

/** Repara una OC ya emitida cuyas líneas quedaron con el nombre de la licitación: cada línea con SKU pasa a llevar el nombre del producto en Obuma.
 *  Las líneas sin SKU (flete, texto) no se tocan. Si nada cambia, no se escribe en Obuma. */
export async function renombrarLineasOcConSku(
  negocioId: number, obumaCompraOcId: string, actorId: number, actorNombre: string | null, forzarFacturada = false,
): Promise<{ folio: string | null; total: number; simulado: boolean; renombradas: number }> {
  const oc = await leerOcObuma(obumaCompraOcId);
  if (!oc) throw new Error('No se encontró esa orden de compra en Obuma.');
  const productos = await datosProductosObuma(oc.lineas.map(l => l.productoId).filter(id => /^\d+$/.test(id) && id !== '0'));
  const lineas = oc.lineas.flatMap(l => {
    const n = productos.get(l.productoId)?.nombre;
    return n && n.toUpperCase() !== l.nombre.toUpperCase() ? [{ codId: l.codId, nombre: n }] : [];
  });
  if (lineas.length === 0) return { folio: oc.folio, total: oc.total, simulado: false, renombradas: 0 };
  const r = await modificarOrdenCompraNegocio(negocioId, obumaCompraOcId, { lineas, forzarFacturada }, actorId, actorNombre);
  return { ...r, renombradas: lineas.length };
}

/** Suma a una OC YA emitida desde Licitank los productos de su proveedor que quedaron sin OC (compra elegida, aprobados, con SKU de Obuma).
 *  Pedido del dueño 2-dic-2026 (759-30-LE26): una sola OC por proveedor. Los datos de cada línea salen de la compra elegida, no del navegador. */
export async function agregarProductosAOcNegocio(
  negocioId: number, obumaCompraOcId: string, productoIds: number[], actorId: number, actorNombre: string | null,
): Promise<{ folio: string | null; total: number; simulado: boolean; agregados: number }> {
  const ids = [...new Set(productoIds.filter(n => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) throw new Error('Elige al menos un producto para agregar a la OC.');
  const [rows] = await pool.query(
    `SELECT proveedor_nombre, proveedor_rut, items_json FROM compras_orden_compra_obuma WHERE negocio_id = ? AND obuma_compra_oc_id = ? LIMIT 1`,
    [negocioId, obumaCompraOcId]) as any;
  const fila = (rows as any[])[0];
  if (!fila) throw new Error('Esa orden de compra no pertenece a este negocio.');
  let yaEn = new Set<number>();
  try { yaEn = new Set((JSON.parse(fila.items_json || '[]') as any[]).map(i => Number(i.productoId)).filter(Number.isFinite)); } catch { /* items_json corrupto */ }
  const dig = (s: string | null | undefined) => String(s || '').replace(/[^0-9kK]/g, '').toUpperCase();
  const grupos = await proveedoresParaOrdenCompra(negocioId, { buscarDuplicados: false });
  const grupo = grupos.filter(g => !g.yaCreada && ((dig(g.proveedorRut) && dig(g.proveedorRut) === dig(fila.proveedor_rut)) || g.proveedorNombre.trim().toUpperCase() === String(fila.proveedor_nombre).trim().toUpperCase()))
    .find(g => ids.every(id => g.items.some(it => it.productoId === id)));
  if (!grupo) throw new Error('Esos productos no están pendientes de OC para el proveedor de esta orden (revisa que la compra elegida y los proveedores de las cotizaciones estén al día).');
  const elegidos = ids.map(id => grupo.items.find(it => it.productoId === id)!);
  for (const it of elegidos) {
    if (yaEn.has(it.productoId)) throw new Error(`«${it.descripcion.slice(0, 40)}» ya está en esta orden.`);
    if (!it.aprobado || it.estadoLinea === 'RECHAZADA') throw new Error(`«${it.descripcion.slice(0, 40)}» no está aprobado: no puede ir en la OC.`);
    if (!it.obumaProductoId) throw new Error(`«${it.descripcion.slice(0, 40)}» no tiene SKU de Obuma: créalo antes de agregarlo.`);
  }
  const productosObuma = await datosProductosObuma(elegidos.map(it => String(it.obumaProductoId)));
  const r = await modificarOrdenCompraNegocio(negocioId, obumaCompraOcId, {
    lineasNuevas: (await partirEnTramos(negocioId, elegidos, true)).map(it => ({
      obumaProductoId: String(it.obumaProductoId), codigoComercial: it.obumaCodigoComercial, nombre: productosObuma.get(String(it.obumaProductoId))?.nombre || it.descripcion, cantidad: it.cantidad, precio: it.precioUnitario,
      descripcion: productosObuma.get(String(it.obumaProductoId))?.descripcion || null, compraProductoId: it.productoId,
    })) as any,
    forzarFacturada: false,
  }, actorId, actorNombre);
  return { ...r, agregados: elegidos.length };
}

/** «Eliminar» de una orden pendiente: sus productos ya se compraron sumados en la línea de otro producto igual de una OC emitida. No crea ni cambia
 *  nada en Obuma: solo los anota en esa OC, así dejan de salir «Sin emitir» y quedan «Comprado». Sin `confirmar` solo muestra dónde van. */
export async function sacarPendientesYaIncluidos(
  negocioId: number, obumaCompraOcId: string, productoIds: number[], confirmar: boolean, actorId: number, actorNombre: string | null,
): Promise<{ folio: string | null; incluidos: YaIncluido[]; sinCalce: { productoId: number; descripcion: string }[]; aplicado: boolean }> {
  const ids = [...new Set(productoIds.filter(n => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) throw new Error('No hay productos que sacar.');
  const [[rows], [cantRows], grupos] = await Promise.all([
    pool.query(`SELECT id, obuma_folio, proveedor_nombre, proveedor_rut, items_json FROM compras_orden_compra_obuma WHERE negocio_id = ? AND obuma_compra_oc_id = ? LIMIT 1`, [negocioId, obumaCompraOcId]) as any,
    pool.query(`SELECT id, cantidad FROM compras_producto WHERE negocio_id = ?`, [negocioId]) as any,
    proveedoresParaOrdenCompra(negocioId, { buscarDuplicados: false }),
  ]);
  const fila = (rows as any[])[0];
  if (!fila) throw new Error('Esa orden de compra no pertenece a este negocio.');
  const rut = esRutGenericoExtranjero(fila.proveedor_rut) ? null : rutNormalizado(fila.proveedor_rut);
  const delProveedor = grupos.filter(g => (!!rut && rutNormalizado(g.proveedorRut) === rut) || nombreComparable(g.proveedorNombre) === nombreComparable(fila.proveedor_nombre));
  // Una OC anulada en Obuma no sale como emitida: no cuenta como compra.
  if (!delProveedor.some(g => g.yaCreada?.obumaCompraOcId === obumaCompraOcId)) throw new Error('Esa orden no está vigente para este proveedor.');
  const pendientes = delProveedor.filter(g => !g.yaCreada && !g.ocRealObuma).flatMap(g => g.items).filter(it => ids.includes(it.productoId));
  if (pendientes.length !== ids.length) throw new Error('Estos productos ya no están pendientes. Actualiza la página.');
  let items: ItemOc[];
  try { items = JSON.parse(fila.items_json || '[]'); } catch { throw new Error('No se pudieron leer las líneas de esa orden. Usa «Actualizar desde Obuma» y vuelve a intentar.'); }
  const r = ubicarYaIncluidos(items, pendientes, new Map((cantRows as any[]).map(c => [Number(c.id), Number(c.cantidad) || 0])));
  const folio: string | null = fila.obuma_folio;
  if (!confirmar) return { folio, incluidos: r.incluidos, sinCalce: r.sinCalce, aplicado: false };
  if (r.sinCalce.length) throw new Error(`La OC ${folio ?? ''} no trae cantidad de más para ${r.sinCalce.map(s => `«${s.descripcion.slice(0, 50)}»`).join(', ')}.`);
  // Solo si nadie cambió la orden mientras tanto.
  const [u] = await pool.query(`UPDATE compras_orden_compra_obuma SET items_json = ? WHERE id = ? AND items_json = ?`, [JSON.stringify(r.items), fila.id, fila.items_json]) as any;
  if (!u.affectedRows) throw new Error('La orden cambió mientras tanto. Actualiza la página y vuelve a intentar.');
  await registrarEvento({
    tipo: 'COMPRAS_OC_PENDIENTE_ELIMINADA', licitacionCodigo: await licitacionDeNegocio(negocioId), actorId, actorNombre,
    mensaje: `Se eliminó la orden pendiente de ${fila.proveedor_nombre}: ya estaba comprado en la OC ${folio ?? obumaCompraOcId}. ${r.incluidos.map(i => `«${i.descripcion.slice(0, 60)}» va en la línea «${i.lineaDescripcion.slice(0, 60)}» (${i.cantidad} de ${i.cantidadLinea})`).join('; ')}.`,
    metadata: { negocio_id: negocioId, obuma_compra_oc_id: obumaCompraOcId, productos: ids },
  }).catch(() => {});
  await sincronizarTrasCambioDeOc(negocioId);
  return { folio, incluidos: r.incluidos, sinCalce: [], aplicado: true };
}

export interface ItemOrdenCompraVista {
  descripcion: string; cantidad: number; precioUnitario: number; subtotal: number;
}
export interface OrdenCompraVista {
  origen: 'LICITANK' | 'OBUMA_MANUAL';
  folio: string | null; obumaCompraOcId: string | null;
  proveedorNombre: string; proveedorRut: string | null;
  proveedorDireccion: string | null; proveedorComuna: string | null;
  proveedorGiro: string | null; proveedorContacto: string | null;
  proveedorEmail: string | null; proveedorTelefono: string | null;
  fecha: string | null; centroCosto: string | null; formaPago: string | null;
  items: ItemOrdenCompraVista[];
  subtotal: number; flete: number; total: number;
  error?: string; // solo para OBUMA_MANUAL cuando no se pudo traer en vivo
}

/** Pedido explícito del usuario (14-sep-2026: "podemos rescatar el documento de obuma para poder
 *  ver la OC"). Obuma NO confirma tener un endpoint de descarga del PDF (ver nota al inicio del
 *  archivo obuma.ts sobre el falso-positivo de las rutas .pdf/.print) — esto arma una VISTA propia
 *  de Licitank con los mismos datos que trae la OC real (confirmado contra un PDF real de Obuma
 *  que el usuario adjuntó: proveedor, ítems, cantidades, precios, descuento, subtotal/neto/IVA/
 *  total, centro de costo, forma de pago), no una réplica exacta del documento oficial.
 *
 *  Dos fuentes, según quién creó la OC:
 *   - LICITANK: ya tenemos todo guardado en compras_orden_compra_obuma (items_json) — no hace
 *     falta pegarle a Obuma de nuevo, es instantáneo y no gasta cuota.
 *   - OBUMA_MANUAL: el encargado la creó directo en Obuma y solo quedó el folio tipeado en el
 *     campo "N° de OC" del checklist (reparto.ocNumero, puede traer varios separados por coma) —
 *     se busca en vivo por folio (comprasOc.list + comprasOc.listItems, con cuota diaria). */
export async function ordenesCompraParaVista(negocioId: number): Promise<OrdenCompraVista[]> {
  const [ocRows] = await pool.query(
    `SELECT proveedor_nombre, proveedor_rut, obuma_compra_oc_id, obuma_folio, items_json,
            flete_monto, subtotal_neto, total_neto, forma_pago_codigo, DATE_FORMAT(fecha_oc, '%Y-%m-%d') AS fecha_oc
       FROM compras_orden_compra_obuma WHERE negocio_id = ? ORDER BY created_at`,
    [negocioId],
  ) as any;
  const filas = ocRows as any[];

  const [formasPago, centroCosto] = await Promise.all([
    mapaFormasPagoCompleto().catch(() => new Map<string, string>()),
    licitacionDeNegocio(negocioId).then(cod => cod ? buscarCentroCostoPorLicitacion(cod).catch(() => null) : null),
  ]);

  const vistas: OrdenCompraVista[] = filas.map(r => {
    let items: ItemOrdenCompraVista[] = [];
    try { items = (JSON.parse(r.items_json) as any[]).map(it => ({ descripcion: it.descripcion, cantidad: it.cantidad, precioUnitario: it.precioUnitario, subtotal: it.subtotal })); } catch { /* items_json corrupto — se muestra vacío antes que inventar */ }
    return {
      origen: 'LICITANK', folio: r.obuma_folio, obumaCompraOcId: r.obuma_compra_oc_id,
      proveedorNombre: r.proveedor_nombre, proveedorRut: r.proveedor_rut,
      proveedorDireccion: null, proveedorComuna: null, proveedorGiro: null, proveedorContacto: null,
      proveedorEmail: null, proveedorTelefono: null,
      fecha: r.fecha_oc, centroCosto: centroCosto?.nombre ?? null,
      formaPago: formasPago.get(String(r.forma_pago_codigo)) ?? null,
      items, subtotal: Number(r.subtotal_neto), flete: Number(r.flete_monto) || 0, total: Number(r.total_neto),
    };
  });

  // Folios que YA quedaron cubiertos por una OC creada desde Licitank — no repetir la búsqueda en
  // vivo para ellos aunque el texto de ocNumero los mencione también.
  const foliosLicitank = new Set(vistas.map(v => v.folio).filter((f): f is string => !!f));

  const [reparto, [propRows]] = await Promise.all([
    obtenerReparto(negocioId),
    pool.query(`SELECT folio FROM compras_oc_propia WHERE negocio_id = ?`, [negocioId]).catch(() => [[]]) as any,
  ]);
  // Los folios de OC propias (Comercial MP) también quedan en el texto (refrescarFoliosReparto), pero no existen en Obuma: no se buscan allá.
  const foliosPropios = new Set((propRows as any[]).map(r => String(r.folio)));
  const foliosManual = (reparto.ocNumero || '')
    .split(/[,;\s]+/).map(f => f.trim()).filter(f => f && !foliosLicitank.has(f) && !foliosPropios.has(f));

  for (const folio of foliosManual) {
    try {
      const header = await listarComprasOc({ folio_dcto: folio, limit: 1 });
      const oc = header.data?.[0];
      if (!oc) { vistas.push(vistaManualError(folio, 'No se encontró esa OC en Obuma.')); continue; }
      const itemsR = await listarComprasOcItems({ folio_dcto: folio, limit: 200 });
      const items: ItemOrdenCompraVista[] = (itemsR.data || []).map(it => ({
        descripcion: String(it.producto_nombre), cantidad: Number(it.cantidad), precioUnitario: Number(it.precio), subtotal: Number(it.subtotal),
      }));
      vistas.push({
        origen: 'OBUMA_MANUAL', folio: String(oc.compra_oc_folio || folio), obumaCompraOcId: String(oc.compra_oc_id),
        proveedorNombre: String(oc.compra_oc_referencia || ''), proveedorRut: null,
        proveedorDireccion: null, proveedorComuna: null, proveedorGiro: null, proveedorContacto: null,
        proveedorEmail: null, proveedorTelefono: null,
        fecha: String(oc.compra_oc_fecha_ingreso || '').slice(0, 10) || null,
        centroCosto: String(oc.compra_oc_centro_costo || '') || null, formaPago: null,
        items, subtotal: items.reduce((s, it) => s + it.subtotal, 0), flete: 0, total: Number(oc.compra_oc_total) || 0,
      });
    } catch (e: any) {
      // Cuota diaria de comprasOc.listItems agotable (verificado en vivo) — se avisa en vez de
      // reventar toda la vista por un solo folio.
      vistas.push(vistaManualError(folio, e?.message?.includes('limite de consultas diario') ? 'Cuota diaria de Obuma agotada para hoy — intenta de nuevo mañana.' : 'No se pudo consultar esta OC en Obuma en este momento.'));
    }
  }

  return vistas;
}

function vistaManualError(folio: string, error: string): OrdenCompraVista {
  return {
    origen: 'OBUMA_MANUAL', folio, obumaCompraOcId: null,
    proveedorNombre: '', proveedorRut: null, proveedorDireccion: null, proveedorComuna: null,
    proveedorGiro: null, proveedorContacto: null, proveedorEmail: null, proveedorTelefono: null,
    fecha: null, centroCosto: null, formaPago: null, items: [], subtotal: 0, flete: 0, total: 0, error,
  };
}

// ── Resumen final del módulo de Compras (pedido explícito del usuario, 22-sep-2026): "no tenemos
// un resumen de cuánto gastamos, las OC creadas y las facturas realizadas" — hasta hoy ese número
// solo se veía en la ficha de la licitación (bloque "Compras (Obuma)", ComprasObumaBloque.tsx), no
// dentro del propio módulo de Compras. Junta DOS fuentes que ya existían pero nunca se habían
// combinado en una sola pantalla:
//   1. compras_orden_compra_obuma — las OC que EMITIMOS nosotros desde Licitank (migración 106).
//   2. obuma_compras — todo lo que el cron cruzó por referencia (incluye compras hechas directo en
//      Obuma sin pasar por acá, y las facturas reales con su XML — migración 66/67).
// Ambas fuentes son lectura de BASE, no llaman a Obuma en vivo — mismo criterio que el resto de la
// pantalla de Compras (la consulta en vivo del Proyecto completo sigue siendo un botón aparte, ver
// gastosDelProyectoPorLicitacion en obuma.ts).
export interface ResumenGastosCompra {
  ocCreadas: { cantidad: number; totalNeto: number; proveedores: { nombre: string; folio: string | null; total: number; fecha: string; creadoPor?: string | null }[] };
  comprasCruzadas: { cantidad: number; total: number; neto: number };
  // Las OC reales que YA existen en Obuma para esta licitación (hechas directo, no por Licitank),
  // con los SKU (código comercial) de sus líneas — para mostrarlas aparte de las que emite Licitank.
  ocsObuma: { din: string[]; compraOcId: string; excluidoNeto: number; folio: string; proveedor: string | null; rut?: string | null; estado: string | null; fecha: string | null; neto: number; total: number; skus: string[]; lineas: { lineaId: string | null; cantidadNegocio: number | null; producto: string; sku: string | null; cantidad: number | null; precio: number | null; subtotal: number | null }[] }[];
  // OC propias (Comercial MP: se emiten en Licitank, no pasan por Obuma), sin anuladas. También son gasto (979: las vacuolavadoras, $10,5M, quedaban fuera).
  ocsPropias: { folio: string; creadoPor?: string | null; proveedor: string; estado: string; fecha: string; neto: number; total: number; /** Parte de una OC interna (empresa del grupo) que es solo respaldo: no suma al costo. */ respaldoInternoNeto?: number; lineas: { producto: string; sku: string | null; cantidad: number | null; precio: number | null; subtotal: number | null }[] }[];
  /** Gasto real NETO: lo de Obuma sin anuladas (si Obuma aún no trae nada, lo emitido por Licitank) + las OC propias. */
  gastadoNeto: number | null;
  /** OC cuya factura quedó anulada por nota de crédito y sin factura nueva: no suman al gasto (compras-oc-sin-efecto-core.ts). */
  ocsSinEfecto: OcSinEfecto[];
  facturas: {
    cantidad: number; total: number;
    detalle: { dteId: string; folio: string; proveedor: string | null; total: number | null; /** Neto real: total − IVA (con impuesto específico, total ÷ 1,19 no sirve). */ neto?: number | null; fecha: string | null; xmlUrl: string | null; ocFolio: string | null }[];
    descartadas: { dteId: string; folio: string; proveedor: string | null; total: number | null; fecha: string | null; xmlUrl: string | null; motivo: string }[];
  };
  montoCosteado: number | null;
  variacionPct: number | null; // (gastado real - costeado) / costeado, positivo = gastamos más de lo presupuestado
}

export async function resumenGastosCompra(negocioId: number, montoCosteado: number | null): Promise<ResumenGastosCompra> {
  const codigoP = licitacionDeNegocio(negocioId);   // a la par de la lectura de OC (antes esperaba a que terminara)
  codigoP.catch(() => {});   // si la lectura de OC falla primero, que este error no quede suelto (se relanza igual en el await)
  const [ocRows] = await pool.query(
    // OJO: la columna `total_neto` guarda el TOTAL CON IVA de la orden (el nombre engaña, se vio con la OC 3989); el neto real es `subtotal_neto`.
    `SELECT proveedor_nombre, obuma_folio, obuma_compra_oc_id, COALESCE(subtotal_neto, ROUND(total_neto / 1.19)) AS total_neto, creado_por_nombre, DATE_FORMAT(fecha_oc, '%Y-%m-%d') AS fecha_oc
       FROM compras_orden_compra_obuma WHERE negocio_id = ? ORDER BY created_at`,
    [negocioId],
  ) as any;
  const propiasP = listarOcPropias(negocioId).catch(() => []);

  const codigo = await codigoP;
  const todasObuma = codigo ? await comprasObumaDeLicitacion(codigo) : [];
  // Una OC ANULADA no es gasto (caso 759-21-LE26: WINPY 26 por $6,9M inflaba el total).
  // Tampoco la «sin efecto»: su factura quedó compensada por una nota de crédito y no hay factura nueva (Obuma la suma en cero).
  const efecto = await efectoDeOcs(negocioId, todasObuma);
  const idsSinEfecto = new Set(efecto.sinEfecto.map(x => x.id));
  const cruzadas = todasObuma.filter(c => !/anulad/i.test(c.estado || '') && !idsSinEfecto.has(String(c.compraOcId)));
  // Tampoco la que emitió Licitank y después se anuló en Obuma: la tabla de OC la volvía a meter sin estado
  // (979: la 4038 → 3 OC por $15,7M en vez de 2 por $10,3M).
  const anuladasObuma = new Set([...todasObuma.filter(c => /anulad/i.test(c.estado || '')).map(c => String(c.compraOcId)), ...idsSinEfecto]);
  const ocCreadas = (ocRows as any[])
    .filter(r => !r.obuma_compra_oc_id || !anuladasObuma.has(String(r.obuma_compra_oc_id)))
    .map(r => ({ nombre: r.proveedor_nombre, folio: r.obuma_folio, total: Number(r.total_neto), fecha: r.fecha_oc, creadoPor: r.creado_por_nombre ?? null }));
  const totalOcCreadas = ocCreadas.reduce((s, o) => s + o.total, 0);
  const propias = (await propiasP).filter(o => o.estado !== 'ANULADA');
  // OC interna a una empresa del grupo por productos que ya tienen su OC externa en Obuma: respaldo, no costo (4152-22-LE26).
  const respaldo = propias.length ? await (await import('@/app/lib/compras-oc-propia-respaldo')).netoRespaldoInterno(negocioId, propias) : new Map<string, number>();
  const netoPropias = propias.reduce((s, o) => s + o.neto - (respaldo.get(o.folio) ?? 0), 0);
  const totalCruzadas = cruzadas.reduce((s, c) => s + (c.total || 0), 0);
  const netoCruzadas = cruzadas.reduce((s, c) => s + netoDeCompra(c), 0);

  // Una misma factura puede colgar de varias compras cruzadas (misma OC repetida en Obuma): se cuenta UNA vez.
  // Además, dos filtros contra datos mal enlazados en Obuma (campo "facturada" de la OC, a mano):
  //  · el emisor de la factura debe ser el proveedor de ESA OC (Linkshen colgaba de la OC de Impulzo);
  //  · misma OC + mismo emisor + mismo monto con otro folio = posible factura duplicada (Ricardo Rodríguez).
  // Lo descartado no suma al gasto, pero queda a la vista con su motivo para que alguien lo revise.
  const vistas = new Set<string>();
  const facturas: FacturaObuma[] = [];
  const ocDeFactura = new Map<string, string>();
  const descartadas: { dteId: string; folio: string; proveedor: string | null; total: number | null; fecha: string | null; xmlUrl: string | null; motivo: string }[] = [];
  for (const c of cruzadas) {
    const rutOc = rutNormalizado(c.proveedorRut);
    for (const f of c.facturas) {
      const k = String(f.dteId || `${f.tipoDcto}#${f.folioDte}`);
      if (vistas.has(k)) continue;
      vistas.add(k);
      const descartar = (motivo: string) => descartadas.push({ dteId: f.dteId, folio: f.folioDte, proveedor: f.proveedorRazonSocial, total: f.total, fecha: f.fecha, xmlUrl: f.s3Link, motivo });
      // Compensada por una nota de crédito del proyecto aunque Obuma no la marque «anulada»: así la factura de reemplazo no se descarta como «duplicada» de la anulada.
      if (f.anulada || efecto.compensadas.has(claveFactura(f.folioDte, f.total))) { descartar(`Tiene nota de crédito en Obuma: la factura quedó anulada y no cuenta como gasto.`); continue; }
      const rutFactura = rutNormalizado(f.proveedorRut);
      if (rutOc && rutFactura && rutOc !== rutFactura) {
        descartar(`El emisor no es el proveedor de la OC ${c.folio || ''} (${c.proveedorRazonSocial || 'otro'}): factura mal enlazada en Obuma.`);
        continue;
      }
      const repetida = facturas.find(o => o.proveedorRut === f.proveedorRut && o.total === f.total && c.facturas.some(x => x.dteId === o.dteId));
      if (repetida) {
        descartar(`Posible duplicada: mismo proveedor, OC ${c.folio || ''} y monto que el folio ${repetida.folioDte}.`);
        continue;
      }
      facturas.push(f);
      ocDeFactura.set(k, c.folio || c.compraOcId);
    }
  }
  // Facturas de las OC propias (se suben a mano en Licitank; no tienen XML de Obuma).
  const facturasPropias = propias.filter(o => o.factura).map(o => ({
    dteId: '', folio: String(o.factura!.folio || 's/folio'), proveedor: o.proveedor.nombre as string | null, total: o.factura!.total ?? o.total,
    fecha: o.factura!.fecha, xmlUrl: o.factura!.url, ocFolio: o.folio as string | null,
  }));
  const totalFacturas = facturas.reduce((s, f) => s + (f.total || 0), 0) + facturasPropias.reduce((s, f) => s + (f.total || 0), 0);

  // Costeado es NETO: se compara contra neto (antes se mezclaba el total con IVA de las compras).
  // Lo que Obuma tiene (sin anuladas) manda; lo guardado por Licitank es el respaldo. Las OC propias se suman aparte (no pasan por Obuma).
  const gastadoRealNeto = ((netoCruzadas || totalOcCreadas) + netoPropias) || null;
  const variacionPct = montoCosteado && montoCosteado > 0 && gastadoRealNeto != null
    ? Math.round(((gastadoRealNeto - montoCosteado) / montoCosteado) * 1000) / 10
    : null;

  return {
    ocCreadas: { cantidad: ocCreadas.length, totalNeto: totalOcCreadas, proveedores: ocCreadas },
    comprasCruzadas: { cantidad: cruzadas.length, total: totalCruzadas, neto: Math.round(netoCruzadas) },
    ocsObuma: cruzadas.map(c => ({
      din: c.din, compraOcId: c.compraOcId, excluidoNeto: c.excluidoNeto,
      folio: c.folio || c.compraOcId, proveedor: c.proveedorRazonSocial, rut: c.proveedorRut, estado: c.estado, fecha: c.fechaIngreso,
      neto: netoDeCompra(c), total: Math.round(c.total || 0),
      skus: [...new Set(c.items.map(i => i.codigoComercial).filter((x): x is string => !!x))],
      lineas: c.items.map(i => ({
        lineaId: i.lineaId ?? null, cantidadNegocio: i.cantidadNegocio ?? null,
        producto: i.descripcion.replace(/\s+/g, ' ').trim(), sku: i.codigoComercial || null,
        cantidad: i.cantidad, precio: i.precio, subtotal: i.subtotal,
      })),
    })),
    ocsPropias: propias.map(o => ({
      folio: o.folio, creadoPor: o.creadoPor, proveedor: o.proveedor.nombre, estado: o.estado, fecha: o.fechaOc, neto: Math.round(o.neto), total: Math.round(o.total),
      respaldoInternoNeto: respaldo.get(o.folio) ?? 0,
      lineas: o.items.map(i => ({ producto: i.descripcion, sku: i.codigo, cantidad: i.cantidad, precio: i.precio, subtotal: Math.round(i.cantidad * i.precio) })),
    })),
    gastadoNeto: gastadoRealNeto != null ? Math.round(gastadoRealNeto) : null,
    ocsSinEfecto: efecto.sinEfecto,
    facturas: {
      cantidad: facturas.length + facturasPropias.length, total: totalFacturas,
      detalle: [
        ...facturas.map(f => {
          const ocFolio = ocDeFactura.get(String(f.dteId || `${f.tipoDcto}#${f.folioDte}`)) ?? null;
          const oc = cruzadas.find(c => (c.folio || c.compraOcId) === ocFolio);
          return { dteId: f.dteId, folio: f.folioDte, proveedor: f.proveedorRazonSocial, total: f.total, neto: netoDeFactura(f, oc), fecha: f.fecha, xmlUrl: f.s3Link, ocFolio };
        }),
        ...facturasPropias,
      ],
      descartadas,
    },
    montoCosteado, variacionPct,
  };
}

/**
 * Si el proveedor está en Obuma, Licitank usa SU nombre real (razón social). Antes quedaba «(por completar) cot621206-8 MCT (1)», el nombre del archivo.
 * Renombra, en este negocio, las cotizaciones de ese proveedor, su ficha del catálogo y el nombre guardado dentro de las compras elegidas (escenarios),
 * para que todo siga encontrándose por nombre. Devuelve true si cambió algo. Nunca escribe en Obuma.
 */
export async function usarNombreRealDeObuma(negocioId: number, nombreActual: string, razonSocial: string | null | undefined): Promise<boolean> {
  const nuevo = String(razonSocial || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!nuevo || nuevo === nombreActual) return false;
  const [cots] = await pool.query(`SELECT DISTINCT proveedor_id FROM compras_cotizacion WHERE negocio_id = ? AND proveedor_nombre = ?`, [negocioId, nombreActual]) as any;
  if (!(cots as any[]).length) return false;
  await pool.query(`UPDATE compras_cotizacion SET proveedor_nombre = ? WHERE negocio_id = ? AND proveedor_nombre = ?`, [nuevo, negocioId, nombreActual]);
  const provIds = (cots as any[]).map(c => c.proveedor_id).filter((x: unknown): x is number => typeof x === 'number');
  if (provIds.length) await pool.query(`UPDATE compras_proveedor SET nombre_empresa = ? WHERE id IN (${provIds.map(() => '?').join(',')}) AND nombre_empresa = ?`, [nuevo, ...provIds, nombreActual]).catch(() => {});
  await renombrarEnCompraElegida(negocioId, nombreActual, nuevo);
  return true;
}

/** Formato con puntos y guion: 76123456K → «76.123.456-K». */
export function formatearRut(rut: string): string {
  const limpio = rut.replace(/[^0-9kK]/g, '').toUpperCase();
  const cuerpo = limpio.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${cuerpo}-${limpio.slice(-1)}`;
}

/**
 * «Este proveedor no tiene RUT»: se escribe el RUT desde la propia orden de compra (sin ir a Proveedores), se valida, se guarda en las cotizaciones
 * de ese proveedor en este negocio y en su ficha del catálogo, y se consulta Obuma para saber si ya existe. No bloquea nada: si no existe en Obuma,
 * la pantalla ofrece crearlo con ese RUT. Nunca crea nada en Obuma.
 */
export async function guardarRutDeProveedorYVerificar(negocioId: number, proveedorNombre: string, rutBruto: string, elegido?: { obumaId?: string; nombre?: string }): Promise<{ rut: string; existe: boolean; ficha: FichaProveedorObuma | null; nombre: string }> {
  const { rutValido } = await import('@/app/lib/compras-auditoria-cotizacion');
  if (!rutValido(rutBruto)) throw new Error('El RUT no es válido (revisa el dígito verificador).');
  const rut = formatearRut(rutBruto);
  const comprador = await rutDelComprador(negocioId);
  if (comprador && rutPlanoProveedor(rut) === comprador) throw new Error('Ese es el RUT de la empresa que compra, no el del proveedor.');
  const [cots] = await pool.query(`SELECT id, proveedor_id FROM compras_cotizacion WHERE negocio_id = ? AND proveedor_nombre = ?`, [negocioId, proveedorNombre]) as any;
  if (!(cots as any[]).length) throw new Error('No encuentro cotizaciones de ese proveedor en este negocio.');
  const ficha = await verificarProveedorEnObuma(rut, elegido?.nombre || proveedorNombre, elegido?.obumaId);
  if (elegido?.obumaId && !ficha) throw new Error('No encuentro ese proveedor en Obuma. Elige otro de la lista.');
  // Se llena lo vacío y se corrige lo que quedó con el RUT del comprador.
  const delComprador = (columna: string) => `(${columna} IS NULL OR ${columna} = '' OR UPPER(REPLACE(REPLACE(${columna}, '.', ''), '-', '')) = ?)`;
  await pool.query(`UPDATE compras_cotizacion SET proveedor_rut = ? WHERE negocio_id = ? AND proveedor_nombre = ? AND ${delComprador('proveedor_rut')}`, [rut, negocioId, proveedorNombre, comprador || '-']);
  const provIds = [...new Set((cots as any[]).map(c => c.proveedor_id).filter((x: unknown): x is number => typeof x === 'number'))];
  if (provIds.length) {
    // La ficha del catálogo también queda con el RUT (si no tenía o tenía el del comprador).
    await pool.query(`UPDATE compras_proveedor SET rut = ? WHERE id IN (${provIds.map(() => '?').join(',')}) AND ${delComprador('rut')}`, [rut, ...provIds, comprador || '-']).catch(() => {});
  }
  // Extranjero: el RUT no lo identifica, así que la ficha queda enlazada por el id de Obuma.
  if (ficha && provIds.length && esRutGenericoExtranjero(rut)) {
    await pool.query(`UPDATE compras_proveedor SET obuma_proveedor_id = ? WHERE id IN (${provIds.map(() => '?').join(',')})`, [ficha.proveedorId, ...provIds]);
  }
  // Está en Obuma: Licitank pasa a usar su nombre real.
  let nombre = proveedorNombre;
  if (ficha && await usarNombreRealDeObuma(negocioId, proveedorNombre, ficha.razonSocial)) nombre = ficha.razonSocial.replace(/\s+/g, ' ').trim().slice(0, 300);
  return { rut, existe: !!ficha, ficha, nombre };
}
