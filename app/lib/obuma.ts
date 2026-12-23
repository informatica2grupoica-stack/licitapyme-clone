// app/lib/obuma.ts
// Cliente de la API de Obuma (ERP de compras/proveedores de la empresa) — fuente del COSTO real
// (a quién le compramos, qué ítems, con qué factura) que complementa la orden de compra de
// Mercado Público (que es la VENTA). Ver app/lib/ordenes-compra.ts para el otro lado del cruce.
//
// AUTENTICACIÓN (verificado en vivo, 4-ago-2026 — no está en la documentación pública de Obuma,
// hubo que sacarlo de la página de ayuda artículo por artículo):
//   header  access-token: <OBUMA_API_TOKEN>
//   header  content-type: application/json
// Todo lo demás (Bearer, query param, POST body) devuelve SIEMPRE el mismo error genérico
// "Error 000... Error de autenticacion." sin importar ruta ni método — no es un 401 real, así
// que no sirve para diagnosticar nada más que "falta o está mal el header".
//
// DOS VERSIONES DE API:
//   v1.0 (base OBUMA_API_URL) → todo lo probado y funcionando: proveedores, comprasOc (con sus
//        ítems), comprasDte (facturas recibidas, con el XML en `s3_link`).
//   v2.0 → el módulo de Proyectos vive acá. Pide un header extra `access-url` (la URL/subdominio
//        de la cuenta en Obuma) que TODAVÍA no tenemos — sin él, v2.0 responde
//        "Acceso no autorizado a la version 2.0" (error DISTINTO al de v1.0, lo que confirma que
//        la ruta existe pero falta autorización, no que esté mal escrita).
//
// EL ESLABÓN QUE FALTA VERIFICAR: cómo se relaciona un Proyecto con sus facturas/OC de compra.
// La documentación de comprasOc/comprasDte no lista ningún filtro `proyecto_id` — puede que el
// propio `proyectos.findById` traiga las facturas anidadas, o que la relación sea por
// `centro_costo`. No se puede saber sin una respuesta real de v2.0, así que esa parte NO está
// escrita todavía (ver obuma-memoria.ts) — escribirla a ciegas arriesgaría cruzar mal el costo
// real de una experiencia, que es justo el dato que no se puede inventar.

import { leerConCupo, enModoPruebas } from '@/app/lib/obuma-cupo';
import { totalesOc } from '@/app/lib/compras-combustible-core';
import { claveNombre } from '@/app/lib/compras-subcategoria-core';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';

const BASE_V1 = process.env.OBUMA_API_URL || 'https://api.obuma.cl/v1.0';
const BASE_V2 = BASE_V1.replace(/\/v1\.0\/?$/, '/v2.0');
const TOKEN = process.env.OBUMA_API_TOKEN || '';

/** Escrituras que no salen a Obuma: QA local (OBUMA_SIMULAR=1) o modo pruebas. */
const simularEscritura = () => process.env.OBUMA_SIMULAR === '1' || enModoPruebas();

export interface ObumaListado<T> {
  'data-actual-total': number;
  'data-actual-limit': number | string;
  'data-actual-page': number;
  'data-total-items': number | null;
  'data-total-pages': number | null;
  data: T[];
}

async function llamar<T = any>(
  base: string, path: string, params: Record<string, string | number | undefined> = {}, extraHeaders: Record<string, string> = {},
): Promise<T> {
  if (!TOKEN) throw new Error('Obuma no está conectado: falta la configuración de acceso. Avisa al administrador.');
  const qs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const url = `${base}${path}${qs ? `?${qs}` : ''}`;
  // Cupo diario, contador y modo pruebas: obuma-cupo.ts. Una respuesta grabada no trae estado HTTP.
  let estado: number | string = 'grabada';
  const texto = await leerConCupo(path, qs, async () => {
    const res = await fetch(url, {
      headers: {
        'access-token': TOKEN,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...extraHeaders,
      },
      signal: AbortSignal.timeout(20_000),
    });
    estado = res.status;
    return res.text();
  });
  let json: any;
  try { json = JSON.parse(texto); } catch {
    throw new Error(`Obuma ${path}: respuesta no-JSON (HTTP ${estado}): ${texto.slice(0, 200)}`);
  }
  // Obuma no usa códigos HTTP para sus propios errores de negocio — vienen como {"result":...} o
  // un string plano "Error NNN... texto". Se detecta por forma, no por status.
  if (typeof json === 'string' || (json && typeof json.data === 'undefined' && json.result === undefined)) {
    throw new Error(`Obuma ${path}: ${JSON.stringify(json).slice(0, 200)}`);
  }
  return json as T;
}

// ── v1.0 — verificado contra datos reales ───────────────────────────────────

export interface ObumaProveedor {
  proveedor_id: string;
  proveedor_rut: string;
  proveedor_razon_social: string;
  proveedor_nombre_fantasia: string;
  proveedor_contacto: string;
  proveedor_giro_comercial: string;
  proveedor_direccion: string;
  proveedor_comuna: string;
  [k: string]: unknown;
}

/** Una página de cualquier listado de Obuma (`<endpoint>.list.json`), sin tipar: la usa el espejo de la BD (obuma-espejo.ts). */
export function listarObumaCrudo(endpoint: string, params: Record<string, string | number | undefined> = {}) {
  return llamar<ObumaListado<Record<string, unknown>>>(BASE_V1, `/${endpoint}.list.json`, params);
}

/** Un registro de cualquier entidad de Obuma por su id (`<endpoint>.findById.json/{id}`), o null si no existe. */
export async function obumaCrudoPorId(endpoint: string, id: string | number): Promise<Record<string, unknown> | null> {
  const r = await llamar<ObumaListado<Record<string, unknown>>>(BASE_V1, `/${endpoint}.findById.json/${id}`);
  return r.data?.[0] || null;
}

export function listarProveedores(params: { limit?: number; page?: number } = {}) {
  return llamar<ObumaListado<ObumaProveedor>>(BASE_V1, '/proveedores.list.json', params);
}

export async function proveedorPorId(id: string | number): Promise<ObumaProveedor | null> {
  const simulado = proveedoresSimulados.find(p => String(p.proveedor_id) === String(id));
  if (simulado) return simulado;
  const r = await llamar<ObumaListado<ObumaProveedor>>(BASE_V1, `/proveedores.findById.json/${id}`);
  return r.data?.[0] || null;
}

// Proveedores «creados» en simulación (OBUMA_SIMULAR): para poder seguir el flujo hasta la orden de compra sin escribir en Obuma.
const proveedoresSimulados: ObumaProveedor[] = [];
export async function proveedorPorRut(rut: string): Promise<ObumaProveedor | null> {
  const plano = (r: string) => r.replace(/[^0-9kK]/g, '').toUpperCase();
  const simulado = proveedoresSimulados.find(p => plano(p.proveedor_rut) === plano(rut));
  if (simulado) return simulado;
  const r = await llamar<ObumaListado<ObumaProveedor>>(BASE_V1, `/proveedores.findByRut.json/${encodeURIComponent(rut)}`);
  return r.data?.[0] || null;
}

// Trae el catálogo COMPLETO de proveedores de Obuma, paginado — mismo criterio que
// `catalogoObumaCompleto` (productos, más abajo): nunca confiar en que la página 1 alcanza. Pedido
// explícito del usuario (14-sep-2026): el catálogo de /compras/proveedores tenía proveedores de
// prueba inventados (TechSat, AeroSpace Technologies...) y debe reflejar los proveedores REALES
// que existen en Obuma, no texto libre tipeado en pruebas.
export async function proveedoresObumaCompleto(): Promise<ObumaProveedor[]> {
  const todos: ObumaProveedor[] = [];
  let pagina = 1;
  for (; pagina <= 20; pagina++) { // tope de seguridad — 20 páginas de 1000 = 20.000 proveedores
    const r = await listarProveedores({ page: pagina, limit: 1000 });
    const lote = r.data || [];
    todos.push(...lote);
    const totalPaginas = Number(r['data-total-pages']) || 1;
    if (pagina >= totalPaginas || lote.length === 0) break;
  }
  return [...todos, ...proveedoresSimulados];
}

export interface ObumaCompraOc {
  compra_oc_id: string;
  compra_oc_folio: string;
  compra_oc_fecha_ingreso: string;
  compra_oc_total: string;
  compra_oc_estado: string;
  compra_oc_referencia: string;
  compra_oc_observacion: string;
  compra_oc_centro_costo: string;
  rel_proveedor_id: string;
  [k: string]: unknown;
}

export function listarComprasOc(params: {
  folio_dcto?: string; fecha_desde?: string; fecha_hasta?: string;
  proveedor?: string; estado?: string; moneda?: string; limit?: number; page?: number;
} = {}) {
  return llamar<ObumaListado<ObumaCompraOc>>(BASE_V1, '/comprasOc.list.json', params);
}

export async function compraOcPorId(id: string | number): Promise<ObumaCompraOc | null> {
  const r = await llamar<ObumaListado<ObumaCompraOc>>(BASE_V1, `/comprasOc.findById.json/${id}`);
  return r.data?.[0] || null;
}

// Trae TODAS las órdenes de compra de la empresa, paginado — mismo patrón que
// `proveedoresObumaCompleto`/`catalogoObumaCompleto`. Pedido explícito del usuario (14-sep-2026):
// estadísticas y filtros ("¿le hemos comprado? ¿cuánto?") en /compras/proveedores para los 388
// proveedores de una sola vez, sin pegarle a Obuma proveedor por proveedor (388 llamadas). Se usa
// SOLO en la sincronización (ver sincronizarProveedoresObuma en compras-proveedores.ts) — el detalle
// folio a folio de UN proveedor puntual sigue yendo filtrado y en vivo (historialComprasObuma).
// Cacheado (mismo TTL que el catálogo de productos): además de la sincronización, ahora también lo
// usa la búsqueda por producto (`buscarProveedoresPorProducto`) para resolver de qué proveedor es
// cada OC sin una llamada a Obuma por cada resultado.
let cacheComprasOc: { en: number; datos: ObumaCompraOc[] } | null = null;
const CACHE_COMPRAS_OC_MS = 60_000;

export async function comprasOcCompleto(forzar = false): Promise<ObumaCompraOc[]> {
  if (!forzar && cacheComprasOc && Date.now() - cacheComprasOc.en < CACHE_COMPRAS_OC_MS) return cacheComprasOc.datos;
  const todas: ObumaCompraOc[] = [];
  let pagina = 1;
  for (; pagina <= 20; pagina++) { // tope de seguridad — 20 páginas de 1000 = 20.000 OC
    const r = await listarComprasOc({ page: pagina, limit: 1000 });
    const lote = r.data || [];
    todas.push(...lote);
    const totalPaginas = Number(r['data-total-pages']) || 1;
    if (pagina >= totalPaginas || lote.length === 0) break;
  }
  cacheComprasOc = { en: Date.now(), datos: todas };
  return todas;
}

// Facturas/compras REALES (contable, distinto de las Órdenes de Compra de arriba) —
// /compras.list.json, confirmado por soporte de Obuma (22-sep-2026, por correo) como el campo que
// vincula factura ↔ centro de costo del proyecto: `compra_centro_costo`. Probado en vivo el mismo
// día: el filtro de SERVIDOR `?centro_costo=` NO filtra nada (mismo total con y sin filtro, mismo
// bug que `comprasOc.list.json` — no es un error nuestro, ver docs/archivo/BITACORA-MODULO-COMPRAS.md
// §17.3.9) — el campo SÍ viene en cada fila, así que se filtra del lado del cliente, igual que el
// resto de los cruces de este archivo.
export interface ObumaCompra {
  compra_id: string; compra_folio: string; compra_fechaingreso: string;
  compra_total: string; compra_total_pagado: string; compra_centro_costo: string;
  rel_proveedor_id: string; compra_tipo_dcto: string;
  [k: string]: unknown;
}

export function listarCompras(params: { centro_costo?: string; proveedor?: string; limit?: number; page?: number } = {}) {
  return llamar<ObumaListado<ObumaCompra>>(BASE_V1, '/compras.list.json', params);
}

let cacheCompras: { en: number; datos: ObumaCompra[] } | null = null;
const CACHE_COMPRAS_MS = 5 * 60_000;

/** Trae TODAS las facturas/compras reales de la cuenta, paginado — cuenta grande (~17.000), por
 *  eso el caché es más largo (5 min) que el de comprasOcCompleto. Tope de seguridad: 25 páginas de
 *  1000 = 25.000 filas, cubre el total actual con margen. */
export async function comprasCompleto(forzar = false): Promise<ObumaCompra[]> {
  if (!forzar && cacheCompras && Date.now() - cacheCompras.en < CACHE_COMPRAS_MS) return cacheCompras.datos;
  const todas: ObumaCompra[] = [];
  let pagina = 1;
  for (; pagina <= 25; pagina++) {
    const r = await listarCompras({ page: pagina, limit: 1000 });
    const lote = r.data || [];
    todas.push(...lote);
    const totalPaginas = Number(r['data-total-pages']) || 1;
    if (pagina >= totalPaginas || lote.length === 0) break;
  }
  cacheCompras = { en: Date.now(), datos: todas };
  return todas;
}

export interface ObumaCompraOcItem {
  cod_id: string;
  producto_id: string;
  producto_nombre: string;
  cantidad: string;
  precio: string;
  subtotal: string;
  rel_compra_oc_id: string;
  compra_oc_folio: string;
  [k: string]: unknown;
}

// Verificado en vivo (10-sep-2026, scripts/scratch/obuma-verificar-filtro-producto-correcto.mts):
// el parámetro documentado y que SÍ filtra de verdad es "producto" (ID del producto) — no
// "producto_id" (lo que usaba esta función antes; un ID inventado devolvía igual todos los
// resultados sin filtrar, bug real: "Ver proveedor histórico" mostraba proveedores de CUALQUIER
// producto, no del que correspondía). También existe "producto_sku" si se prefiere filtrar por SKU.
export function listarComprasOcItems(params: { folio_dcto?: string; producto?: string; producto_sku?: string; limit?: number; page?: number } = {}) {
  return llamar<ObumaListado<ObumaCompraOcItem>>(BASE_V1, '/comprasOc.listItems.json', params);
}

export interface ObumaDte {
  dte_id: string;
  dte_folio: string;
  dte_tipo: string;
  dte_fecha: string;
  dte_rut_emisor: string;
  dte_razonsocial_emisor: string;
  dte_total: string;
  /** IVA de la factura: total − IVA es el costo real (con impuesto específico del combustible, total ÷ 1,19 no sirve). */
  dte_total_iva?: string;
  rel_compra_id: string;
  rel_proveedor_id: string;
  s3_link: string;   // XML de la factura, descarga directa
  [k: string]: unknown;
}

export function listarComprasDte(params: {
  id_dcto?: string; tipo_dcto?: string; folio_dcto?: string;
  mes_contable?: string; ano_contable?: string; proveedor?: string; rut_proveedor?: string;
  id_compra?: string; limit?: number; page?: number;
} = {}) {
  return llamar<ObumaListado<ObumaDte>>(BASE_V1, '/comprasDte.list.json', params);
}

// ── v2.0 — Proyectos: pendiente de acceso ───────────────────────────────────
// Sin OBUMA_ACCESS_URL, ni se intenta: mejor un error claro ahora que un header vacío que Obuma
// interprete como otra cosa.
export interface ObumaProyecto {
  proyecto_id?: string;
  proyecto_folio?: string;
  proyecto_nombre?: string;
  proyecto_referencia?: string;
  [k: string]: unknown;
}

export function listarProyectos(params: { limit?: number; page?: number } = {}) {
  const accessUrl = process.env.OBUMA_ACCESS_URL;
  if (!accessUrl) throw new Error('OBUMA_ACCESS_URL no configurado — falta para habilitar v2.0 (módulo Proyectos)');
  return llamar<ObumaListado<ObumaProyecto>>(BASE_V2, '/proyectos.list.json', params, { 'access-url': accessUrl });
}

export async function proyectoPorId(id: string | number): Promise<ObumaProyecto | null> {
  const accessUrl = process.env.OBUMA_ACCESS_URL;
  if (!accessUrl) throw new Error('OBUMA_ACCESS_URL no configurado — falta para habilitar v2.0 (módulo Proyectos)');
  const r = await llamar<ObumaListado<ObumaProyecto>>(BASE_V2, `/proyectos.findById.json/${id}`, {}, { 'access-url': accessUrl });
  return r.data?.[0] || null;
}

// ── v1.0 — ext-proyectos: el MISMO módulo de Proyectos, por otra puerta ────────
// Hallazgo de soporte de Obuma por correo (22-sep-2026, distinto del canal de la doc pública):
// `/v1.0/ext-proyectos.list.json` expone el módulo de Proyectos SIN pedir `access-url` — confirmado
// en vivo el mismo día (HTTP 200, 190 proyectos reales, campos completos: proyecto_referencia,
// proyecto_presupuesto, proyecto_costo, proyecto_facturado_monto, fechas, rel_cliente_id).
// Reemplaza por completo al login-scraping que se había construido antes de este hallazgo (ver
// obuma-proyectos-scraper.ts y docs/archivo/BITACORA-MODULO-COMPRAS.md §17.3.8/§17.3.10) — ya no hace
// falta guardar la clave personal de Obuma del usuario para nada de esto.
//
// `proyecto_estado` es un código numérico, no texto — mapeado cruzando en vivo contra el snapshot
// ya leído por la web el mismo día (folio a folio, ver script de verificación):
//   0 = Abierto · 1 = Cerrado · 2 = Cancelado · 3 = Rechazado · 20 = En proceso
export const ESTADOS_PROYECTO_OBUMA: Record<string, string> = {
  '0': 'Abierto', '1': 'Cerrado', '2': 'Cancelado', '3': 'Rechazado', '20': 'En proceso',
};

export interface ObumaProyectoExt {
  proyecto_id: string; proyecto_folio: string; proyecto_nombre: string; proyecto_descripcion: string;
  proyecto_referencia: string; proyecto_fecha_inicio: string; proyecto_fecha_fin: string;
  proyecto_ingreso_fecha: string; proyecto_presupuesto: string; proyecto_costo: string;
  proyecto_facturado: string; proyecto_facturado_monto: string; proyecto_estado: string;
  rel_cliente_id: string;
  [k: string]: unknown;
}

export function listarProyectosExt(params: { limit?: number; page?: number; order_by?: string; order_dir?: string } = {}) {
  return llamar<ObumaListado<ObumaProyectoExt>>(BASE_V1, '/ext-proyectos.list.json', params);
}

/** Trae TODOS los Proyectos reales, paginado (mismo patrón que comprasOcCompleto/proveedoresObumaCompleto).
 *  Devuelve también `totalReportado` (el `data-total-items` que Obuma dice tener) para poder
 *  confirmar que no se cortó nada — pedido explícito del usuario (22-sep-2026): "quiero saber si
 *  tengo todos los proyectos que están en Obuma". Si `datos.length !== totalReportado`, algo se
 *  cortó (tope de páginas, error a mitad de camino) y hay que mostrarlo, no ocultarlo. */
export async function proyectosExtCompleto(): Promise<{ datos: ObumaProyectoExt[]; totalReportado: number | null }> {
  const todos: ObumaProyectoExt[] = [];
  let totalReportado: number | null = null;
  let pagina = 1;
  for (; pagina <= 15; pagina++) { // tope de seguridad — 15 páginas de 1000 = 15.000 proyectos
    const r = await listarProyectosExt({ page: pagina, limit: 1000 });
    if (pagina === 1) totalReportado = Number(r['data-total-items']) || null;
    const lote = r.data || [];
    todos.push(...lote);
    const totalPaginas = Number(r['data-total-pages']) || 1;
    if (pagina >= totalPaginas || lote.length === 0) break;
  }
  return { datos: todos, totalReportado };
}

export interface ObumaCliente { cliente_id: string; cliente_rut: string; cliente_razon_social: string; [k: string]: unknown }

export function listarClientes(params: { limit?: number; page?: number } = {}) {
  return llamar<ObumaListado<ObumaCliente>>(BASE_V1, '/clientes.list.json', params);
}

/** Catálogo completo de clientes, para resolver `rel_cliente_id` de cada Proyecto sin una llamada
 *  por proyecto (mismo criterio que `proveedorPorId` cacheado en obuma-compras.ts). */
export async function clientesObumaCompleto(): Promise<ObumaCliente[]> {
  const todos: ObumaCliente[] = [];
  let pagina = 1;
  for (; pagina <= 20; pagina++) {
    const r = await listarClientes({ page: pagina, limit: 1000 });
    const lote = r.data || [];
    todos.push(...lote);
    const totalPaginas = Number(r['data-total-pages']) || 1;
    if (pagina >= totalPaginas || lote.length === 0) break;
  }
  return todos;
}

// ── Productos — escritura (sep-2026, spec §7) ───────────────────────────────
// Antes esta integración era standby ("dirección de creación y sincronización... queda en
// standby", §7.5). Se activó a pedido del usuario, que ya la construyó antes para el mismo grupo
// (grupoica-intranet — MISMA cuenta de Obuma, mismo token, verificado). Ese proyecto es la fuente
// de verdad de cómo Obuma espera el payload de creación: `access-token` para todo, "producto_*"
// con strings para números, sin usar códigos HTTP para errores de negocio (mismo patrón que
// `llamar()` de arriba).
//
// Confirmado en vivo (solo lectura, contra la cuenta real) el 10-sep-2026: la categoría "Mercado
// Publico" (id 13255) ya existe con 1383 productos reales bajo ella, con SKU en el formato
// "60" + subcategoría + correlativo (ej. "6026434221" = 60 + MAQUINARIA(26434) + 221) — se replica
// tal cual, no se inventa un esquema nuevo.
export const OBUMA_CATEGORIA_MERCADO_PUBLICO = '13255';
const PREFIJO_SKU_MERCADO_PUBLICO = '60';
const CORRELATIVO_INICIAL = 203; // mismo piso que ya usa grupoica-intranet para esta cuenta

/** Corte, demora o caída del servidor: no se sabe si Obuma alcanzó a escribir. Un rechazo explícito no cuenta. */
const sinRespuesta = (e: any) => e instanceof TypeError || /^(Timeout|Abort)Error$/.test(String(e?.name)) || /respuesta no-JSON \(HTTP 5/.test(String(e?.message));

async function llamarPost<T = any>(base: string, path: string, payload: Record<string, unknown>): Promise<T> {
  if (enModoPruebas()) throw new Error('Modo pruebas: no se escribe en Obuma.');
  if (!TOKEN) throw new Error('Obuma no está conectado: falta la configuración de acceso. Avisa al administrador.');
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'access-token': TOKEN, 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  const texto = await res.text();
  let json: any;
  try { json = JSON.parse(texto); } catch {
    throw new Error(`Obuma ${path}: respuesta no-JSON (HTTP ${res.status}): ${texto.slice(0, 200)}`);
  }
  if (json.success === false || json.status === false || (typeof json === 'string')) {
    throw new Error(`Obuma ${path}: ${JSON.stringify(json).slice(0, 300)}`);
  }
  // Verificado en vivo (10-sep-2026): la respuesta real de /productos.create.json NO trae
  // success/status ni data — viene como { ..., data: null, result: { result: 0, result_detail:
  // "producto creado. producto_id:1118883" } }. result.result parece ser el código de resultado
  // (0 = éxito); si algún día viene distinto de 0, es un error real de negocio aunque el HTTP haya
  // sido 200 (mismo patrón "Obuma no usa códigos HTTP" documentado en llamar() arriba).
  if (json.result && typeof json.result === 'object' && typeof json.result.result === 'number' && json.result.result !== 0) {
    throw new Error(`Obuma ${path}: ${json.result.result_detail || JSON.stringify(json).slice(0, 300)}`);
  }
  return json as T;
}

export interface ObumaProductoCategoria {
  producto_categoria_id: string; producto_categoria_nombre: string; [k: string]: unknown;
}
export function listarCategoriasProductos() {
  return llamar<ObumaListado<ObumaProductoCategoria>>(BASE_V1, '/productosCategorias.list.json');
}

export interface ObumaProductoSubcategoria {
  producto_subcategoria_id: string; producto_subcategoria_nombre: string; rel_producto_categoria_id: string; [k: string]: unknown;
}
export function listarSubcategoriasProductos() {
  return llamar<ObumaListado<ObumaProductoSubcategoria>>(BASE_V1, '/productosSubCategorias.list.json');
}

export interface ObumaProducto {
  producto_id: string; producto_codigo_comercial: string; producto_nombre: string;
  producto_categoria: string; producto_subcategoria: string; [k: string]: unknown;
}
export function listarProductosObuma(params: {
  id?: string; producto_categoria?: string; producto_subcategoria?: string; limit?: number; page?: number;
} = {}) {
  return llamar<ObumaListado<ObumaProducto>>(BASE_V1, '/productos.list.json', params);
}

// Verificado en vivo (10-sep-2026, scripts/scratch/obuma-diagnostico-filtros.mjs): NINGÚN filtro de
// categoría/subcategoría en /productos.list.json funciona en esta cuenta — ni "categoria"/
// "subcategoria" (nombres oficiales de la doc) ni "producto_categoria"/"producto_subcategoria"
// (lo que usaba antes esta función) acotan nada; siempre devuelve el catálogo completo, topado en
// 1000 ítems por página (hay 1383 en total, en 2 páginas — orden producto_id descendente, o sea
// más nuevos primero). Traer solo la página 1 (como hacía esta función, y como hace también
// grupoica-intranet) deja afuera hasta 383 productos — si el correlativo más alto de una
// subcategoría puntual cae justo en esos 383, se calcula un "siguiente" código que en realidad YA
// EXISTE (bug real reportado en vivo por el usuario, código repetido al crear "Plataformas
// satelital"). Por eso acá SIEMPRE se pagina hasta agotar el catálogo, nunca se confía en un
// filtro de servidor que no filtra.
let cacheCatalogo: { en: number; datos: ObumaProducto[] } | null = null;
// Productos «creados» en simulación: cuentan para el correlativo, o todos los SKU de prueba saldrían con el mismo código.
const simulados: ObumaProducto[] = [];
const CACHE_CATALOGO_MS = 60_000; // suficiente para cubrir un flujo de creación de SKU completo sin recargar cuota de más

export async function catalogoObumaCompleto(forzar = false): Promise<ObumaProducto[]> {
  if (!forzar && cacheCatalogo && Date.now() - cacheCatalogo.en < CACHE_CATALOGO_MS) return conSimulados(cacheCatalogo.datos);
  const todos: ObumaProducto[] = [];
  let pagina = 1;
  for (; pagina <= 10; pagina++) { // tope de seguridad — nunca debería llegar a 10 páginas de 1000
    const r = await listarProductosObuma({ page: pagina, limit: 1000 });
    const lote = r.data || [];
    todos.push(...lote);
    const totalPaginas = Number(r['data-total-pages']) || 1;
    if (pagina >= totalPaginas || lote.length === 0) break;
  }
  cacheCatalogo = { en: Date.now(), datos: todos };
  return conSimulados(todos);
}

/** Lo simulado manda sobre el mismo producto real (una edición de prueba no debe salir dos veces). */
const conSimulados = (reales: ObumaProducto[]) => [...simulados, ...reales.filter(p => !simulados.some(s => s.producto_id === String(p.producto_id)))];

/** Un producto desactivado (SKU eliminado) no se ofrece ni cuenta como duplicado. Su código sigue ocupado: el correlativo usa el catálogo completo. */
export const productoActivo = (p: ObumaProducto) => String(p.producto_activo ?? '1') !== '0';

/** Un producto por id, en vivo. null = ya no existe en Obuma. */
export async function productoObumaPorId(id: string): Promise<ObumaProducto | null> {
  return simulados.find(p => p.producto_id === id) ?? (await listarProductosObuma({ id })).data?.[0] ?? null;
}

function normalizarTexto(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/** §7.3 — SKU correlativo dentro de una subcategoría, mismo esquema que ya usa la cuenta real
 *  ("60" + subcategoría + correlativo de 3+ dígitos, arrancando en 203). Calcula sobre el CATÁLOGO
 *  COMPLETO (ver catalogoObumaCompleto — el filtro de servidor no funciona, así que no hay atajo
 *  más barato sin arriesgar una colisión). */
export async function siguienteSkuMercadoPublico(subcategoriaId: string): Promise<string> {
  const { prefijo, numero } = proximoCorrelativo(await catalogoObumaCompleto(), subcategoriaId);
  return `${prefijo}${String(numero).padStart(3, '0')}`;
}

/** Próximo correlativo libre de una subcategoría según el catálogo dado (sirve para crear y para mostrar cómo quedaría). */
export function proximoCorrelativo(catalogo: ObumaProducto[], subcategoriaId: string): { prefijo: string; numero: number } {
  const prefijo = `${PREFIJO_SKU_MERCADO_PUBLICO}${subcategoriaId}`;
  const usados = catalogo
    .map(p => String(p.producto_codigo_comercial))
    .filter(s => s.startsWith(prefijo))
    .map(s => parseInt(s.slice(prefijo.length), 10) || 0);
  const maximo = usados.length ? Math.max(...usados) : 0;
  return { prefijo, numero: maximo < CORRELATIVO_INICIAL ? CORRELATIVO_INICIAL : maximo + 1 };
}

/** Catálogo con el precio de venta neto de lista, para armar notas de venta (por código comercial o por nombre). */
export async function catalogoVentaObuma(): Promise<{ sku: string; nombre: string; precio: number }[]> {
  return (await catalogoObumaCompleto()).map(p => ({
    sku: String(p.producto_codigo_comercial || '').trim(), nombre: String(p.producto_nombre || '').trim(), precio: Math.round(Number(p.producto_precio_clp_neto) || 0),
  })).filter(p => p.sku);
}

export interface ObumaProductoCoincidencia {
  id: string; nombre: string; codigoComercial: string; categoriaId: string; subcategoriaId: string;
}

/** Búsqueda de posibles duplicados por nombre (pedido explícito del usuario: "si pongo pala debe
 *  de mostrar todas las palas que estan en obuma para no duplicarlas"). Sin acento/mayúsculas,
 *  substring simple — no hay endpoint de búsqueda por texto en la API de Obuma (confirmado en la
 *  doc oficial, solo filtra por id/tipo/codigo/categoria/etc.), así que se filtra client-side
 *  sobre el catálogo completo, igual que siguienteSkuMercadoPublico. Busca en TODO Obuma, no solo
 *  en "Mercado Publico": un duplicado en cualquier categoría igual es un duplicado real. */
export async function buscarProductosObumaPorNombre(query: string, limite = 20): Promise<ObumaProductoCoincidencia[]> {
  const q = normalizarTexto(query);
  if (q.length < 3) return []; // evita traer medio catálogo con 1-2 letras
  const catalogo = await catalogoObumaCompleto();
  return catalogo
    .filter(p => productoActivo(p) && normalizarTexto(String(p.producto_nombre || '')).includes(q))
    .slice(0, limite)
    .map(p => ({
      id: String(p.producto_id), nombre: String(p.producto_nombre),
      codigoComercial: String(p.producto_codigo_comercial), categoriaId: String(p.producto_categoria),
      subcategoriaId: String(p.producto_subcategoria),
    }));
}

/** Obuma no escapa el apóstrofo en nombres ni descripciones (error de SQL): la pulgada pasa a ", cualquier otro apóstrofo/barra se quita. */
export function textoSeguroObuma(s: string): string {
  return s.replace(/(\d)\s*['’´`]{1,2}/g, '$1"').replace(/['’´`\\]/g, '');
}

/** Descripción (`producto_descripcion`) que cada producto de Obuma tiene hoy, por id. Lectura; si falla un producto, ese queda sin descripción. */
export async function datosProductosObuma(ids: string[]): Promise<Map<string, { nombre: string; descripcion: string }>> {
  const mapa = new Map<string, { nombre: string; descripcion: string }>();
  await Promise.all([...new Set(ids.filter(Boolean))].map(async id => {
    const r = await listarProductosObuma({ id }).catch(() => null);
    const p = r?.data?.[0] as any;
    mapa.set(id, { nombre: String(p?.producto_nombre ?? '').trim(), descripcion: String(p?.producto_descripcion ?? '').trim() });
  }));
  return mapa;
}

export async function descripcionesProductosObuma(ids: string[]): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  for (const [id, d] of await datosProductosObuma(ids)) if (d.descripcion) mapa.set(id, d.descripcion);
  return mapa;
}

export interface DatosCrearProductoObuma {
  nombre: string; codigoComercial: string; subcategoriaId: string;
  /** Categoría de Obuma; si no viene, «Mercado Publico». */
  categoriaId?: string;
  costoClpNeto: number;
  /** Descripción del producto (la escribe el encargado de compras en el formulario del SKU): va como `producto_descripcion`. */
  descripcion?: string | null;
  // Precio de venta neto (14-oct-2026): viene del costeo/acta; 0 = sin precio de venta.
  precioVentaClpNeto?: number;
  // Solo interno por defecto (decisión del usuario, 10-sep-2026): un producto comprado para UNA
  // licitación puntual no es algo que Tecnomaq venda al público en su catálogo/tienda.
  paraVenta?: boolean; paraCompra?: boolean; inventariable?: boolean; venderEnWeb?: boolean;
}

/** Crea el producto en Obuma de verdad (§7, escritura real contra el ERP de producción — nunca se
 *  llama sin que un humano lo haya pedido explícitamente). Categoría fija "Mercado Publico"
 *  (13255): es la que la propia empresa ya usa para todo lo que compra para cumplir licitaciones,
 *  con 1383 productos reales ya cargados ahí.
 *
 *  Payload verificado 10-sep-2026 contra la documentación oficial (obuma.cl/ayuda, artículo
 *  "API : Productos") — los campos documentados de `productos.create.json` (producto_tipo,
 *  producto_codigo_comercial, producto_nombre, producto_categoria, producto_subcategoria,
 *  producto_costo_clp_neto, producto_precio_clp_neto) ya están todos cubiertos; el resto
 *  (para_venta/para_compra/inventariable/vender_en_web/impuesto_id/sucursal_id) son los "otros
 *  campos relevantes" que la propia doc menciona sin listar, y coinciden 1:1 con el payload real
 *  que ya usa grupoica-intranet contra esta misma cuenta.
 *
 *  Después de crear, se relee el producto (productos.list.json?id=) para confirmar el código
 *  comercial que Obuma realmente guardó — no se asume que coincide con el que se mandó: si dos
 *  creaciones concurrentes piden el "siguiente" código a la vez, Obuma se queda con el que procesó
 *  primero y el nuestro quedaría mintiendo en compras_sku si no se verifica (regla §"nunca inventar
 *  datos" aplicada también a lo que se guarda DESPUÉS de escribir, no solo antes). */
export async function crearProductoObuma(datos: DatosCrearProductoObuma): Promise<{ productoId: string; codigoComercial: string }> {
  const costoNeto = Math.round(datos.costoClpNeto);
  // Precio de venta: el neto que llega del costeo/acta (nunca se inventa un margen); IVA 19 % y total derivados de ese neto.
  const precioNeto = Math.max(0, Math.round(datos.precioVentaClpNeto || 0));
  const precioIva = Math.round(precioNeto * 0.19);
  // Obuma no escapa el apóstrofo (') del nombre: la API responde con error de SQL y el producto no se crea
  // (2736-44-LE26, «1.5/8' X 13»). La comilla doble sí se acepta (hay cientos así en el catálogo), así que
  // la pulgada pasa a ", y cualquier otro apóstrofo/acento suelto se quita.
  const nombreSeguro = textoSeguroObuma(datos.nombre);
  const descripcionSegura = datos.descripcion ? textoSeguroObuma(datos.descripcion).trim().slice(0, 1000) : '';
  const payload = {
    producto_nombre: nombreSeguro.toUpperCase().trim().slice(0, 200),
    // Solo se manda si el encargado la escribió: nunca se inventa una descripción.
    ...(descripcionSegura ? { producto_descripcion: descripcionSegura } : {}),
    producto_tipo: '0', // Producto (no Servicio)
    producto_activo: '1',
    producto_mostrar: '0', // nunca visible en el catálogo/tienda
    producto_codigo_comercial: datos.codigoComercial,
    producto_categoria: datos.categoriaId || OBUMA_CATEGORIA_MERCADO_PUBLICO,
    producto_subcategoria: datos.subcategoriaId,
    producto_impuesto_id: '1',
    producto_costo_clp_neto: String(costoNeto),
    producto_costo_clp_neto_estandar: String(costoNeto),
    producto_precio_clp_neto: String(precioNeto),
    producto_precio_clp_iva: String(precioIva),
    producto_precio_clp_total: String(precioNeto + precioIva),
    producto_para_venta: datos.paraVenta ? '1' : '0',
    producto_para_compra: datos.paraCompra === false ? '0' : '1', // por defecto SÍ, es lo que se está comprando
    producto_inventariable: datos.inventariable ? '1' : '0',
    producto_vender_en_web: datos.venderEnWeb ? '1' : '0',
    sucursal_id: '1',
  };
  // Solo QA local: OBUMA_SIMULAR=1 no escribe en Obuma, registra lo que habría mandado.
  if (simularEscritura()) {
    console.warn('[obuma][SIMULADO] productos.create', JSON.stringify(payload).slice(0, 500));
    const productoId = `SIM${Date.now()}`;
    simulados.push({ producto_id: productoId, producto_codigo_comercial: datos.codigoComercial, producto_nombre: payload.producto_nombre, producto_categoria: payload.producto_categoria, producto_subcategoria: payload.producto_subcategoria });
    return { productoId, codigoComercial: datos.codigoComercial };
  }
  let json: any;
  try {
    json = await llamarPost<any>(BASE_V1, '/productos.create.json', payload);
  } catch (e) {
    cacheCatalogo = null;   // pudo quedar creado aunque no llegara la respuesta: el reintento tiene que verlo
    // El detalle de Obuma puede traer texto de SQL (lo tapa mensajeSeguro y el usuario solo veía «No se pudo crear el SKU»).
    console.error('[obuma] productos.create.json falló:', String(e).slice(0, 400), '| nombre:', payload.producto_nombre);
    if (sinRespuesta(e)) throw new Error('Obuma no respondió: el producto puede haber quedado creado. Vuelve a intentar: antes de crear se revisa el catálogo y, si ya está, te muestra su SKU.');
    throw new Error('Obuma rechazó crear el producto. Revisa que el nombre no tenga caracteres raros (apóstrofes, barras) y vuelve a intentar; si sigue igual, avísale al equipo técnico.');
  }
  // Verificado en vivo (10-sep-2026): la respuesta REAL de productos.create.json no trae
  // data.producto_id ni producto_id sueltos — el ID viene embebido como texto dentro de
  // result.result_detail: "producto creado. producto_id:1118883". Sin este parseo, la creación
  // queda huérfana en Obuma (el producto SÍ se crea, pero Licitank nunca se entera del ID y tira
  // error igual, dejando compras_sku sin el vínculo — bug real reportado en vivo por el usuario).
  const detalle: string = json.result?.result_detail || json.result_detail || '';
  const productoId = json.data?.producto_id || json.producto_id || detalle.match(/producto_id\s*:\s*(\d+)/i)?.[1];
  if (!productoId) throw new Error(`Obuma no devolvió el ID del producto creado: ${JSON.stringify(json).slice(0, 300)}`);

  // Código ya usado: Obuma responde result 0 «producto existe. producto_id:N», sin crear nada (probado 7-dic-2026). Solo vale si es el
  // mismo producto (reintento tras perder la respuesta); si es otro, enlazarlo dejaría un SKU cruzado.
  if (/producto existe/i.test(detalle)) {
    cacheCatalogo = null;
    const existente = String((await listarProductosObuma({ id: String(productoId) })).data?.[0]?.producto_nombre ?? '');
    if (claveNombre(existente) !== claveNombre(payload.producto_nombre))
      throw new Error(`El código ${datos.codigoComercial} ya es de «${existente.slice(0, 80)}» en Obuma. No se creó nada: vuelve a intentar.`);
  }

  // Se invalida el caché del catálogo: si se crea otro SKU en la subcategoría justo después, el
  // próximo correlativo debe contar este producto recién creado, no una foto de hace hasta 60s.
  cacheCatalogo = null;

  // Verificación de lectura: el código comercial que Obuma guardó de verdad, no el que se pidió.
  const verificado = await listarProductosObuma({ id: String(productoId) });
  const codigoReal = verificado.data?.[0]?.producto_codigo_comercial;
  if (!codigoReal) throw new Error(`Obuma creó el producto ${productoId} pero no se pudo releer para confirmar el código comercial.`);
  if (codigoReal !== datos.codigoComercial) {
    throw new Error(`Obuma asignó el código ${codigoReal} (no ${datos.codigoComercial} como se pidió) — probable colisión con otra creación simultánea. Producto ${productoId} quedó creado en Obuma; vuelve a intentar el SKU con la subcategoría para pedir un código nuevo.`);
  }
  return { productoId: String(productoId), codigoComercial: codigoReal };
}

// Lo que «productos.update.json» documenta y el producto ya trae. Se manda TODO (lo que no cambia, con su valor de hoy) porque no está
// comprobado si Obuma deja en blanco lo que no se manda. El código comercial y «vender en web» no están entre los campos editables.
const CAMPOS_PRODUCTO = [
  'producto_nombre', 'producto_descripcion', 'producto_descripcion_larga', 'producto_activo', 'producto_mostrar', 'producto_categoria', 'producto_subcategoria',
  'producto_fabricante', 'producto_costo_clp_neto', 'producto_costo_clp_neto_estandar', 'producto_costo_clp_neto_promedio',
  'producto_precio_clp_neto', 'producto_precio_clp_iva', 'producto_precio_clp_total', 'producto_precio_fijo', 'producto_moneda', 'producto_exento_iva',
  'producto_para_venta', 'producto_para_compra', 'producto_inventariable', 'producto_unidad_medida', 'producto_stock_minimo', 'producto_stock_ideal',
  'producto_campoextra1', 'producto_campoextra2', 'producto_campoextra3', 'producto_campoextra4', 'producto_campoextra5',
];
const CAMPO_DE_TEXTO = /nombre|descripcion|campoextra|fabricante|unidad_medida/;

export interface CambiosProductoObuma {
  nombre?: string; descripcion?: string; categoriaId?: string; subcategoriaId?: string; costoClpNeto?: number; precioVentaClpNeto?: number;
  paraVenta?: boolean; paraCompra?: boolean; inventariable?: boolean; activo?: boolean;
}

/** Edita un producto que ya existe en Obuma (escritura real) y lo relee: si el cambio no quedó, lanza error.
 *  `alterados` = datos que NO se pidió cambiar y que Obuma devolvió distintos. */
export async function actualizarProductoObuma(productoId: string, c: CambiosProductoObuma): Promise<{ producto: ObumaProducto; alterados: string[] }> {
  const antes = await productoObumaPorId(productoId);
  if (!antes) throw new Error('Este producto ya no existe en Obuma. Usa «Verificar vínculo» para limpiarlo.');
  const si = (v: boolean) => (v ? '1' : '0');
  const cambios: Record<string, string> = {};
  if (c.nombre != null) cambios.producto_nombre = textoSeguroObuma(c.nombre).toUpperCase().trim().slice(0, 200);
  if (c.descripcion != null) cambios.producto_descripcion = textoSeguroObuma(c.descripcion).trim().slice(0, 1000);
  if (c.categoriaId != null) cambios.producto_categoria = c.categoriaId;
  if (c.subcategoriaId != null) cambios.producto_subcategoria = c.subcategoriaId;
  if (c.costoClpNeto != null) cambios.producto_costo_clp_neto = cambios.producto_costo_clp_neto_estandar = String(Math.round(c.costoClpNeto));
  if (c.precioVentaClpNeto != null) {
    const neto = Math.round(c.precioVentaClpNeto);
    const iva = String(antes.producto_exento_iva) === '1' ? 0 : Math.round(neto * 0.19);
    Object.assign(cambios, { producto_precio_clp_neto: String(neto), producto_precio_clp_iva: String(iva), producto_precio_clp_total: String(neto + iva) });
  }
  if (c.paraVenta != null) cambios.producto_para_venta = si(c.paraVenta);
  if (c.paraCompra != null) cambios.producto_para_compra = si(c.paraCompra);
  if (c.inventariable != null) cambios.producto_inventariable = si(c.inventariable);
  if (c.activo != null) cambios.producto_activo = si(c.activo);

  const actuales: Record<string, string> = Object.fromEntries(CAMPOS_PRODUCTO.filter(k => antes[k] != null)
    .map(k => [k, CAMPO_DE_TEXTO.test(k) ? textoSeguroObuma(String(antes[k])) : String(antes[k])]));
  // Obuma ignora un "0" o un texto vacío, como si no viniera (comprobado el 22-dic-2026 con TEST00009: "0" no desactivó el producto y "00" sí).
  const enviados = Object.fromEntries(Object.entries(cambios).map(([k, v]) => [k, v === '0' ? '00' : v === '' ? ' ' : v]));
  const payload = { producto_id: productoId, ...actuales, ...enviados };

  if (simularEscritura()) {
    console.warn('[obuma][SIMULADO] productos.update', JSON.stringify(payload).slice(0, 500));
    const producto: ObumaProducto = { ...antes, ...cambios };
    const i = simulados.findIndex(p => p.producto_id === productoId);
    if (i >= 0) simulados[i] = producto; else simulados.push(producto);
    return { producto, alterados: [] };
  }

  let respondio = true;
  try {
    await llamarPost(BASE_V1, '/productos.update.json', payload);
  } catch (e) {
    console.error('[obuma] productos.update.json falló:', String(e).slice(0, 400), '| producto:', productoId);
    if (!sinRespuesta(e)) throw new Error('Obuma rechazó el cambio y no se guardó nada. Revisa que el nombre no tenga caracteres raros y vuelve a intentar; si sigue igual, avísale al equipo técnico.');
    respondio = false;   // pudo quedar guardado igual: lo dice la relectura
  } finally { cacheCatalogo = null; }

  const producto = await productoObumaPorId(productoId).catch(() => null);
  if (!producto) throw new Error('No se pudo confirmar el cambio en Obuma: puede haber quedado guardado. Espera un momento y revísalo con «Ver en Obuma».');
  const igual = (a: unknown, b: unknown) => {
    const [x, y] = [a, b].map(v => String(v ?? '').replace(/\s+/g, ' ').trim());
    return x === y || (x !== '' && y !== '' && Number(x) === Number(y));
  };
  if (Object.keys(cambios).some(k => !igual(producto[k], cambios[k]))) {
    throw new Error(respondio ? 'Obuma recibió el cambio, pero no quedó guardado completo. Revisa el producto con «Ver en Obuma».'
      : 'Obuma no respondió y el cambio no quedó guardado. Vuelve a intentar.');
  }
  const alterados = Object.keys(actuales).filter(k => !(k in cambios) && !igual(producto[k], actuales[k]));
  if (alterados.length) console.error('[obuma] productos.update cambió datos que no se pidieron:', productoId, alterados.map(k => `${k}: ${antes[k]} → ${producto[k]}`).join(' | '));
  return { producto, alterados };
}

// ── Órdenes de Compra a proveedores — sep-2026, spec §11.1 ──────────────────────────────────
// Confirmado por soporte de Obuma (10-sep-2026, correo directo): "Desde la API si puedes crear
// ordenes de compras, y también listarlas" vía /comprasOc.create.json + /comprasOc.list.json —
// antes "Orden de compra emitida" era solo un checkbox marcado a mano (§11.1: "el módulo controla
// y registra el estado, no los ejecuta"); ahora SÍ se puede ejecutar de verdad.
//
// UNA OC POR PROVEEDOR (pedido explícito del usuario, 10-sep-2026: "las ordenes de compra son por
// proveedor") — nunca se mezclan ítems de dos proveedores distintos en la misma orden.
//
// `oc_concepto_gasto` — confirmado en vivo (10-sep-2026, capturas del flujo real "Ordenes de
// Compras" de Obuma): no es un catálogo con IDs, son 3 botones fijos (Gastos/Inventario/Activos) ×
// Nacional/Internacional. Lo que se compra para entregar una licitación es mercadería real, así
// que el default es INVENTARIO + Nacional (ver DatosCrearOrdenCompra más abajo).
//
// `oc_centro_costo` — CONFIRMADO en vivo que existe una correlación real: cada licitación que ya
// tiene un Proyecto armado en Obuma (módulo v2.0, sin acceso todavía — pide un header `access-url`
// que no tenemos) tiene también un centro de costo en v1.0 cuyo NOMBRE incluye el código de la
// licitación (ej. "PROY-58 - MUNICIPALIDAD DE CALAMA 2385-19-LE25"). `buscarCentroCostoPorLicitacion`
// busca por ese patrón — si lo encuentra, se manda; si no (licitación nueva, todavía sin Proyecto
// armado en Obuma), se omite sin bloquear la OC — no se inventa un centro de costo cualquiera.
export const SUCURSAL_TALAGANTE = '3069'; // empresaSucursales.list.json, verificado en vivo — coincide con BODEGA_ORIGEN (compras-auditor.ts)
export const MONEDA_CLP_ID = '1'; // pg-monedas.list.json, verificado en vivo

export interface ObumaFormaPago { id: string; codigo: string; nombre: string }
/** Solo las formas de pago habilitadas para compras (`usar_en_compras=1`) — no tiene sentido
 *  ofrecer "Nota Crédito de Clientes" al emitir una OC a un proveedor. */
export async function listarFormasPago(): Promise<ObumaFormaPago[]> {
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/empresaFormasDePago.list.json');
  return (r.data || [])
    .filter(f => String(f.usar_en_compras) === '1')
    .map(f => ({ id: String(f.empresa_fp_id), codigo: String(f.empresa_fp_codigo || ''), nombre: String(f.empresa_fp_nombre) }));
}

export interface ObumaMoneda { id: string; codigo: string; nombre: string }
/** Monedas extranjeras de la cuenta (`pg_moneda_foreign=1`, leído en vivo 04-nov-2026: USD=3, EUR=4, GBP=6, AUD=7), para la OC
 *  internacional. UF/UTM/CLP no son extranjeras y no se ofrecen. */
// Catálogo casi fijo: se guarda 1 hora para no consultar a Obuma en cada carga de «Órdenes y facturas».
let cacheMonedasExtranjeras: { en: number; datos: ObumaMoneda[] } | null = null;
export async function listarMonedasExtranjerasObuma(): Promise<ObumaMoneda[]> {
  if (cacheMonedasExtranjeras && Date.now() - cacheMonedasExtranjeras.en < 3_600_000) return cacheMonedasExtranjeras.datos;
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/pg-monedas.list.json');
  const datos = (r.data || [])
    .filter(m => String(m.pg_moneda_foreign) === '1')
    .map(m => ({ id: String(m.pg_moneda_id), codigo: String(m.pg_moneda_codigo || '').trim(), nombre: String(m.pg_moneda_nombre || '').trim() }));
  cacheMonedasExtranjeras = { en: Date.now(), datos };
  return datos;
}

/** Catálogo de bancos de Obuma (`pg-bancos.list.json`, verificado en vivo 25-nov-2026: 1 = BANCO DE CHILE, 2 = BANCO INTERNACIONAL…).
 *  `proveedor_banco_cuenta` de un proveedor es el ID de este catálogo. Casi fijo: se guarda 1 hora. */
let cacheBancos: { en: number; mapa: Map<string, string> } | null = null;
export async function mapaBancosObuma(): Promise<Map<string, string>> {
  if (cacheBancos && Date.now() - cacheBancos.en < 3_600_000) return cacheBancos.mapa;
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/pg-bancos.list.json', { limit: 500 });
  const mapa = new Map<string, string>();
  for (const b of r.data || []) mapa.set(String(b.pg_banco_id), String(b.pg_banco_nombre || '').trim());
  cacheBancos = { en: Date.now(), mapa };
  return mapa;
}

// `proveedor_forma_pago` en la ficha de un proveedor es un ID numérico (ej. "2824"), no el nombre —
// para mostrarlo hay que resolverlo contra el catálogo COMPLETO de formas de pago (sin el filtro
// usar_en_compras=1 de arriba: la forma de pago propia de un proveedor puede ser cualquiera de las
// configuradas, no solo las habilitadas para emitir una OC). Catálogo chico (unas pocas decenas),
// se cachea igual que el de productos.
let cacheFormasPago: { en: number; mapa: Map<string, string> } | null = null;
const CACHE_FORMAS_PAGO_MS = 5 * 60_000;

export async function mapaFormasPagoCompleto(): Promise<Map<string, string>> {
  if (cacheFormasPago && Date.now() - cacheFormasPago.en < CACHE_FORMAS_PAGO_MS) return cacheFormasPago.mapa;
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/empresaFormasDePago.list.json');
  const mapa = new Map<string, string>();
  for (const f of r.data || []) mapa.set(String(f.empresa_fp_id), String(f.empresa_fp_nombre || ''));
  cacheFormasPago = { en: Date.now(), mapa };
  return mapa;
}

/** Busca el centro de costo real de una licitación por su código, dentro del nombre del centro de
 *  costo (verificado en vivo, 10-sep-2026: "PROY-58 - MUNICIPALIDAD DE CALAMA 2385-19-LE25" trae
 *  "2385-19-LE25" literal en el texto). `contabilidadCentrosDeCostos.list.json` no tiene ningún
 *  filtro de servidor (se probó y no filtra nada, mismo patrón que otros endpoints de esta cuenta),
 *  así que se trae el listado completo (200 y tantos, una sola consulta barata) y se busca acá.
 *  `null` si esta licitación todavía no tiene un centro de costo armado en Obuma — nunca se inventa
 *  uno ni se manda el primero que aparezca. */
export interface ObumaCentroCosto { id: string; nombre: string; codigo: string; relProyectoId: string | null; activo: boolean }

let cacheCentrosCosto: { en: number; datos: ObumaCentroCosto[] } | null = null;
const CACHE_CENTROS_COSTO_MS = 5 * 60_000;

/** Catálogo completo de centros de costo, cacheado — `contabilidadCentrosDeCostos.list.json` no
 *  tiene filtro de servidor (verificado en vivo), así que se trae completo una vez y se filtra acá. */
export async function centrosDeCostoCompleto(forzar = false): Promise<ObumaCentroCosto[]> {
  if (!forzar && cacheCentrosCosto && Date.now() - cacheCentrosCosto.en < CACHE_CENTROS_COSTO_MS) return cacheCentrosCosto.datos;
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/contabilidadCentrosDeCostos.list.json');
  const datos = (r.data || []).map(c => ({
    id: String(c.ccc_id), nombre: String(c.ccc_nombre || ''), codigo: String(c.ccc_codigo || ''),
    relProyectoId: c.rel_proyecto_id && String(c.rel_proyecto_id) !== '0' ? String(c.rel_proyecto_id) : null,
    activo: String(c.ccc_activo) === '1',
  }));
  cacheCentrosCosto = { en: Date.now(), datos };
  return datos;
}

/** Proyectos para cruzar por código de licitación, 5 min en memoria: la revisión automática de guías recorre ~100 negocios
 *  seguidos y sin esto pediría la lista completa una vez por cada uno (límite de 1.500 llamadas al día). Un fallo no se guarda. */
let cacheProyectosCruce: { en: number; datos: Promise<ObumaProyectoExt[]> } | null = null;
export function proyectosParaCruce(): Promise<ObumaProyectoExt[]> {
  if (cacheProyectosCruce && Date.now() - cacheProyectosCruce.en < CACHE_CENTROS_COSTO_MS) return cacheProyectosCruce.datos;
  const datos = proyectosExtCompleto().then(r => r.datos);
  cacheProyectosCruce = { en: Date.now(), datos };
  datos.catch(() => { cacheProyectosCruce = null; });
  return datos;
}

/** «Traer de Obuma»: la próxima lectura de proyectos y centros de costo va a Obuma, sin esperar los 5 min. */
export function olvidarCacheProyectos() { cacheCentrosCosto = null; cacheProyectosCruce = null; }

export async function buscarCentroCostoPorLicitacion(licitacionCodigo: string): Promise<{ id: string; nombre: string; relProyectoId: string | null } | null> {
  const todos = await centrosDeCostoCompleto();
  let activos = todos.filter(c => c.activo && c.nombre.includes(licitacionCodigo));
  if (activos.length === 0) {
    // El código de la licitación no siempre va en el NOMBRE del centro de costo (caso 759-21-LE26:
    // centro "ADQUISICION DE EQUIPOS GENERALES-TV-SONIDO-DATA", con el código solo en la Referencia del
    // Proyecto). El vínculo real es Proyecto (Referencia) → `rel_proyecto_id` de sus centros de costo.
    const esc = licitacionCodigo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![0-9-])${esc}(?![0-9A-Za-z-])`, 'i');
    const datos = await proyectosParaCruce().catch(() => [] as ObumaProyectoExt[]);
    const ids =new Set(datos.filter(p => re.test(p.proyecto_referencia || '') || re.test(p.proyecto_nombre || '')).map(p => p.proyecto_id));
    activos = todos.filter(c => c.activo && c.relProyectoId && ids.has(c.relProyectoId));
  }
  if (activos.length === 0) return null;
  // Si hay más de un centro de costo con el mismo código de licitación (pasa con sub-proyectos,
  // ver "PROY-26 - LOS ANGELES ID 2411-18-LE24 MINIEXCAVADORA"), se prefiere el más reciente
  // (ccc_id más alto) — mejor esfuerzo, no hay forma de saber cuál es "el correcto" sin más datos.
  const elegido = activos.sort((a, b) => Number(b.id) - Number(a.id))[0];
  return { id: elegido.id, nombre: elegido.nombre, relProyectoId: elegido.relProyectoId };
}

/** Folio (número PR) del Proyecto de Obuma de una licitación, para escribirlo en la referencia de la OC («ID 345-4-LE26 PR-200»).
 *  Primero por el proyecto del centro de costo (`rel_proyecto_id`); si no hay, por el código en la Referencia/nombre del proyecto.
 *  `null` si el proyecto todavía no existe en Obuma. */
export async function folioProyectoPorLicitacion(licitacionCodigo: string, relProyectoId?: string | null): Promise<string | null> {
  const datos = await proyectosParaCruce().catch(() => [] as ObumaProyectoExt[]);
  let p = relProyectoId ? datos.find(x => x.proyecto_id === relProyectoId) : undefined;
  if (!p) {
    const esc = licitacionCodigo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![0-9-])${esc}(?![0-9A-Za-z-])`, 'i');
    p = datos.filter(x => re.test(x.proyecto_referencia || '') || re.test(x.proyecto_nombre || '')).sort((a, b) => Number(b.proyecto_id) - Number(a.proyecto_id))[0];
  }
  const folio = Number(p?.proyecto_folio);
  return folio > 0 ? String(folio) : null;
}

/** Cruce v1-only para "gastos del proyecto" sin esperar el acceso a v2.0 (Proyectos): cada centro
 *  de costo trae `rel_proyecto_id` (CONFIRMADO en vivo 22-sep-2026, no está documentado — apareció
 *  leyendo `contabilidadCentrosDeCostos.list.json` real). Un mismo Proyecto de Obuma puede tener
 *  VARIOS centros de costo (sub-proyectos/canastas) — se agrupan todos los que compartan el mismo
 *  `rel_proyecto_id` que el centro de costo de la licitación, y se suman sus OC de compra
 *  (`comprasOc.list.json`, filtrado del lado del cliente porque el filtro `centro_costo` del
 *  servidor NO filtra nada — verificado en vivo). No lee `/proyectos.*` (v2.0, sigue bloqueado):
 *  esto da el TOTAL gastado, no el nombre/ficha del Proyecto en sí. */
export interface GastosProyectoObuma {
  centroCostoId: string; centroCostoNombre: string; relProyectoId: string | null;
  centrosDeCostoDelProyecto: { id: string; nombre: string }[];
  /** Total CON IVA de las OC vigentes (sin anuladas). */
  totalOc: number; cantidadOc: number;
  /** Mismo total sin IVA (neto = total / 1,19). */
  totalOcNeto: number; cantidadAnuladas: number;
}
export async function gastosDelProyectoPorLicitacion(licitacionCodigo: string): Promise<GastosProyectoObuma | null> {
  const centro = await buscarCentroCostoPorLicitacion(licitacionCodigo);
  if (!centro) return null;

  let idsCentroCosto = [centro.id];
  let hermanos: { id: string; nombre: string }[] = [{ id: centro.id, nombre: centro.nombre }];
  if (centro.relProyectoId) {
    const todos = await centrosDeCostoCompleto();
    hermanos = todos.filter(c => c.relProyectoId === centro.relProyectoId).map(c => ({ id: c.id, nombre: c.nombre }));
    if (hermanos.length) idsCentroCosto = hermanos.map(c => c.id);
  }
  const idsSet = new Set(idsCentroCosto);

  const todasLasOc = await comprasOcCompleto();
  const delCentro = todasLasOc.filter(oc => idsSet.has(String(oc.compra_oc_centro_costo)));
  // Una OC ANULADA no es gasto (en el 759-21-LE26 una de $6,9M inflaba el total).
  const delProyecto = delCentro.filter(oc => !/anulad/i.test(String(oc.compra_oc_estado || '')));
  const totalOc = delProyecto.reduce((acc, oc) => acc + (Number(oc.compra_oc_total) || 0), 0);

  return {
    centroCostoId: centro.id, centroCostoNombre: centro.nombre, relProyectoId: centro.relProyectoId,
    centrosDeCostoDelProyecto: hermanos, totalOc, cantidadOc: delProyecto.length,
    // total − IVA (no total/1,19): las compras exentas (garantías) no llevan IVA.
    totalOcNeto: Math.round(delProyecto.reduce((acc, oc) => acc + (Number(oc.compra_oc_total) || 0) - (Number(oc.compra_oc_iva) || 0), 0)),
    cantidadAnuladas: delCentro.length - delProyecto.length,
  };
}

export interface DatosItemOrdenCompra {
  // Si el ítem ya tiene SKU homologado con Obuma (compras_sku.obuma_producto_id), se manda su ID
  // real — la OC queda enlazada al mismo producto del catálogo, no a un texto suelto. Si todavía
  // no existe el SKU en Obuma, se manda igual como línea de texto (nombre/precio/cantidad) sin
  // producto_id — no bloquea la OC, pero pierde la trazabilidad del catálogo para ese ítem.
  productoIdObuma: string | null; codigoComercial: string | null;
  nombre: string; cantidad: number; precioUnitarioNeto: number;
  /** Descripción de la línea (`producto_descripcion`); viene de la que el encargado escribió en el producto de Obuma. */
  descripcion?: string | null;
  /** Línea exenta de IVA (ej. el impuesto específico del combustible, como en la OC 4058). Solo cambia las OC nacionales: en las internacionales todo ya es exento. */
  exento?: boolean;
}
export interface DatosCrearOrdenCompra {
  proveedorRut: string | null; proveedorRazonSocial: string;
  proveedorDireccion?: string | null; proveedorComuna?: string | null;
  proveedorEmail?: string | null; proveedorTelefono?: string | null;
  fecha: string; // yyyy-mm-dd
  formaPagoId: string;
  /** Nombre de la forma de pago (lo que Obuma muestra en la OC). Si falta, se manda el ID como antes. */
  formaPagoNombre?: string | null;
  referencia: string; // trazabilidad hacia Licitank — código de licitación
  /** Es el «Gasto / Inventario / Activo» de la pantalla de Obuma: se guarda como texto en minúscula («inventario»). Probado en vivo (OC 3989, 16-oct-2026). */
  concepto?: string | null;
  /** Texto libre de la orden (campo `oc_observacion`). */
  observacion?: string | null;
  items: DatosItemOrdenCompra[];
  // Línea de flete opcional (spec §11, pedido explícito: "puede incluir el flete o no") — se manda
  // como un ítem más de la OC, no como un campo aparte: así entra en el subtotal/IVA/total igual
  // que cualquier otro costo real de la orden.
  fleteMonto?: number | null;
  // Confirmado en vivo (10-sep-2026, capturas de pantalla del flujo real "Ordenes de Compras" en
  // Obuma): antes de armar la OC, Obuma pide elegir Nacional/Internacional y un concepto — Gasto,
  // Inventario o Activo. Los productos que se compran para entregar lo adjudicado en una licitación
  // son mercadería real que se entrega, no un gasto operativo ni un activo fijo de la empresa — el
  // usuario mismo lo confirmó: "ponemos nacionales y pinchamos inventario". Por eso el default acá
  // es INVENTARIO/nacional; si algún día se necesita un concepto distinto (ej. un servicio de
  // logística que sea GASTO puro) habría que exponerlo como opción, no queda hardcodeado por gusto.
  internacional?: boolean; // default false (Nacional)
  /** Solo OC internacional: ID de `pg-monedas.list.json` (USD=3, EUR=4…) y cuántos CLP vale 1 unidad. Los precios de `items` y
   *  `fleteMonto` ya vienen en ESA moneda. Igual que las OC internacionales hechas a mano en Obuma (folios 174, 384, 385): precios
   *  con decimales, cada línea exenta, sin IVA (el IVA de una importación se paga en aduana) y el total en la moneda extranjera. */
  monedaId?: string | null;
  tipoCambio?: number | null;
  /** Default INVENTARIO. En una OC de Gasto Obuma guarda aquí el ID de la cuenta contable (4058 = 120452; el texto «GASTO» no sirve). */
  conceptoGasto?: 'GASTO' | 'INVENTARIO' | 'ACTIVO' | (string & {});
  // ID real del centro de costo (contabilidadCentrosDeCostos.list.json) — ver
  // buscarCentroCostoPorLicitacion. Se omite del payload cuando es null: no se manda un centro de
  // costo cualquiera solo por rellenar el campo.
  centroCostoId?: string | null;
  /** CÓDIGO del centro de costo en Obuma (ej. «PROY-198»), no su ID: así lo exige `oc_centro_costo` según el soporte de Obuma (16-oct-2026). */
  centroCostoCodigo?: string | null;
  /** Fecha de entrega de los productos (yyyy-mm-dd). Obuma la guarda como «dd-mm-aaaa» (así están las OC hechas a mano). */
  fechaEntrega?: string | null;
  /** Método de despacho: texto tal cual del selector de Obuma (ver METODOS_DESPACHO_OBUMA). */
  metodoDespacho?: string | null;
  /** Si viene, antes de emitir se busca en Obuma una orden igual (referencia, total y proveedor) de la última semana que Licitank no tenga registrada. */
  revisarRepetida?: { proveedorObumaId: string; ocsRegistradas: Set<string> };
}

/** En Obuma ya hay una orden igual que Licitank no tiene registrada: no se emite otra. */
export class OcRepetidaError extends Error {}

/** Crea la Orden de Compra DE VERDAD en Obuma (escritura real contra el ERP de producción — nunca
 *  se llama sin que un humano lo haya pedido explícitamente, mismo criterio que crearProductoObuma).
 *  Verifica releyendo la OC creada antes de darla por buena — no se asume que lo mandado quedó
 *  guardado tal cual (regla "nunca inventar datos" aplicada también a lo que se guarda DESPUÉS de
 *  escribir, no solo antes; mismo bug real ya corregido una vez en productos.create.json). */
export async function crearOrdenCompraObuma(
  datos: DatosCrearOrdenCompra,
): Promise<{ compraOcId: string; folio: string | null; subtotalNeto: number; iva: number; total: number }> {
  const internacional = !!datos.internacional;
  if (internacional) {
    if (!datos.monedaId || datos.monedaId === MONEDA_CLP_ID) throw new Error('Una orden de compra internacional necesita una moneda extranjera.');
    if (!(Number(datos.tipoCambio) > 0)) throw new Error('Falta el tipo de cambio de la orden de compra internacional.');
  }
  // Pesos sin decimales; moneda extranjera con 2 (OC 174 hecha a mano: «precio 3.45», «subtotal 362.25»).
  const redondear = (n: number) => internacional ? Math.round(n * 100) / 100 : Math.round(n);
  const itemsPayload: Record<string, unknown>[] = datos.items.map(it => ({
    ...(it.productoIdObuma ? { producto_id: it.productoIdObuma } : {}),
    ...(it.codigoComercial ? { codigo_comercial: it.codigoComercial } : {}),
    producto_nombre: it.nombre.toUpperCase().trim().slice(0, 200),
    ...(it.descripcion?.trim() ? { producto_descripcion: textoSeguroObuma(it.descripcion).trim().slice(0, 1000) } : {}),
    unidad_medida: 'UN',
    cantidad: String(it.cantidad),
    // Prueba 3988 (16-oct-2026): con `precio` como texto Obuma guardó 0 (y solo respetó el subtotal). Se manda numérico, con el descuento en 0
    // explícito (la OC hecha a mano lo trae) y el centro de costo también en la línea (la OC hecha a mano lo tiene en cada ítem).
    precio: redondear(it.precioUnitarioNeto),
    // Probado en vivo (OC 3989): Obuma IGNORA `precio` y guarda el precio de la línea solo si viene como `producto_precio` (sin él queda en 0).
    producto_precio: redondear(it.precioUnitarioNeto),
    descuento: 0,
    subtotal: redondear(it.cantidad * it.precioUnitarioNeto),
    // Las líneas de las OC internacionales hechas a mano van todas con «producto_exento 1».
    ...(internacional || it.exento ? { producto_exento: '1' } : {}),
    // Por API no existe centro de costo por línea: todas toman el de la cabecera (soporte de Obuma).
  }));
  if (datos.fleteMonto != null) {
    // Blindaje contra NaN (mismo bug real ya corregido en cotizaciones): un flete mal parseado no
    // se ignora en silencio — se rechaza, para no mandar a Obuma un monto corrupto o perder el
    // dato sin que nadie se entere.
    if (!Number.isFinite(datos.fleteMonto)) throw new Error('El monto del flete no es un número válido.');
    if (datos.fleteMonto > 0) {
      itemsPayload.push({
        producto_nombre: 'FLETE / DESPACHO', unidad_medida: 'UN', cantidad: '1',
        precio: String(redondear(datos.fleteMonto)), subtotal: String(redondear(datos.fleteMonto)),
        ...(internacional ? { producto_precio: redondear(datos.fleteMonto), producto_exento: '1' } : {}),
      });
    }
  }
  if (itemsPayload.length === 0) throw new Error('La orden de compra no tiene ningún ítem.');

  // Internacional: todo exento, sin IVA (OC 384/385 hechas a mano: exento = total, neto 0, IVA 0).
  // Nacional con líneas exentas (impuesto específico del combustible): el IVA va solo sobre lo afecto, como la OC 4058 (neto 35.810, exento 7.537, IVA 6.804).
  // El flete (última línea del payload) es afecto, igual que antes.
  const { afecto, exento: exentoOc, iva, subtotal: subtotalNeto, total } = totalesOc(
    itemsPayload.map(it => ({ subtotal: Number(it.subtotal), exento: it.producto_exento === '1' })), internacional, redondear);

  const doc: Record<string, unknown> = {
    proveedor_razon_social: datos.proveedorRazonSocial,
    oc_fecha: datos.fecha,
    oc_sucursal: SUCURSAL_TALAGANTE,
    oc_moneda: internacional ? datos.monedaId : MONEDA_CLP_ID,
    // Obuma guarda este campo como TEXTO tal cual llega (la OC 3988 quedó con «2824», la 3982 hecha a mano con el nombre): se manda el NOMBRE.
    oc_forma_pago: datos.formaPagoNombre?.trim() || datos.formaPagoId,
    oc_subtotal: String(subtotalNeto),
    oc_neto: String(internacional ? 0 : afecto),
    oc_iva: String(iva),
    oc_total: String(total),
    oc_referencia: datos.referencia,
    oc_internacional: internacional ? '1' : '0',
    ...(internacional ? { oc_exento: String(subtotalNeto), oc_internacional_tipocambio: String(datos.tipoCambio) } : exentoOc > 0 ? { oc_exento: String(exentoOc) } : {}),
    oc_concepto_gasto: datos.conceptoGasto || 'INVENTARIO',
    oc_detalle: itemsPayload,
  };
  if (datos.proveedorRut) doc.proveedor_rut = datos.proveedorRut;
  if (datos.proveedorDireccion) doc.proveedor_direccion = datos.proveedorDireccion;
  if (datos.proveedorComuna) doc.proveedor_comuna = datos.proveedorComuna;
  if (datos.proveedorEmail) doc.proveedor_email = datos.proveedorEmail;
  if (datos.proveedorTelefono) doc.proveedor_telefono = datos.proveedorTelefono;
  if (datos.concepto) doc.oc_concepto = datos.concepto;
  if (datos.observacion) doc.oc_observacion = datos.observacion;
  // Las OC 3988-3991 quedaron con centro de costo 0 porque se mandaba el ID (24120): Obuma pide el CÓDIGO (ej. «PROY-198»).
  if (datos.centroCostoCodigo) doc.oc_centro_costo = datos.centroCostoCodigo;
  if (datos.fechaEntrega) doc.oc_fecha_entrega_productos = datos.fechaEntrega.split('-').reverse().join('-');
  if (datos.metodoDespacho) doc.oc_metodo_despacho = datos.metodoDespacho;
  // Sin esto las OC de Licitank quedaban con 0 ítems hasta que alguien las guardaba en la web (4000, 4005). No está documentado:
  // Obuma lo calcula como la SUMA de cantidades (4003: 1 línea de 85 → 85; 3998: 2 líneas → 8).
  doc.oc_cantidad_items = String(itemsPayload.reduce((s, it) => s + Number(it.cantidad), 0));

  // Se mira Obuma justo antes de emitir: un intento anterior pudo crearla aunque Licitank no recibiera la respuesta.
  if (datos.revisarRepetida) {
    const { proveedorObumaId, ocsRegistradas } = datos.revisarRepetida;
    const hace7 = new Date(Date.parse(datos.fecha) - 7 * 86_400_000).toISOString().slice(0, 10);
    const previas = await listarComprasOc({ fecha_desde: hace7, fecha_hasta: datos.fecha, limit: 200 }).catch(e => {
      console.error('[obuma] no se pudo revisar si la OC ya existe:', String(e).slice(0, 200));
      throw new Error('No se pudo consultar Obuma para ver si esta orden ya existe, así que no se emitió. Vuelve a intentar.');
    });
    const igual = (previas.data || []).find(o => String(o.rel_proveedor_id) === proveedorObumaId && String(o.compra_oc_referencia || '') === datos.referencia
      && Math.round(Number(o.compra_oc_total)) === Math.round(total) && !/anulad/i.test(String(o.compra_oc_estado || '')) && !ocsRegistradas.has(String(o.compra_oc_id)));
    if (igual) throw new OcRepetidaError(`En Obuma ya está la OC ${igual.compra_oc_folio || igual.compra_oc_id} de este proveedor, con la misma referencia y total. No se creó otra: revísala en Obuma.`);
  }

  if (simularEscritura()) { console.warn('[obuma][SIMULADO] comprasOc.create', JSON.stringify(doc).slice(0, 800)); return { compraOcId: `SIM${Date.now()}`, folio: `SIM-${Date.now() % 100000}`, subtotalNeto, iva, total }; }
  const json = await llamarPost<any>(BASE_V1, '/comprasOc.create.json', { docs: [doc] }).catch(e => {
    if (!sinRespuesta(e)) throw e;
    console.error('[obuma][comprasOc.create] sin respuesta:', String(e).slice(0, 200));
    throw new Error('Obuma no respondió: la orden puede haber quedado creada. Revísala en Obuma antes de reintentar.');
  });
  // Mismo patrón que productos.create.json: la respuesta no siempre trae el ID en un campo
  // predecible — se busca en las formas conocidas antes de rendirse.
  const detalle: string = json.result?.result_detail || json.result_detail || '';
  let compraOcId = json.data?.[0]?.compra_oc_id || json.data?.compra_oc_id || json.compra_oc_id
    || detalle.match(/compra_oc_id\s*:\s*(\d+)/i)?.[1];
  // Caso real (16-oct-2026, OC 3988): Obuma SÍ creó la orden pero la respuesta no trajo el ID en ninguna forma conocida. En vez de fallar
  // (y dejar una OC real que Licitank no conoce), se busca la orden recién creada: misma fecha, misma referencia y el mismo total.
  if (!compraOcId) {
    console.error('[obuma][comprasOc.create] respuesta sin ID:', JSON.stringify(json).slice(0, 1500));
    const hoy = await listarComprasOc({ fecha_desde: datos.fecha, fecha_hasta: datos.fecha, limit: 200 }).catch(() => null);
    // Las ANULADAS no cuentan (caso real: la 3989 anulada hacía que la nueva 3990 pareciera ambigua). Si aún quedan varias, la nueva es la de
    // id más alto creada en los últimos 15 minutos.
    const hace15 = Date.now() - 15 * 60_000;
    const candidatas = (hoy?.data || []).filter(o => String(o.compra_oc_referencia || '') === datos.referencia && Math.round(Number(o.compra_oc_total)) === Math.round(total) && !/anulad/i.test(String(o.compra_oc_estado || '')));
    const recientes = candidatas.filter(o => { const t = Date.parse(String(o.compra_oc_fecha_ingreso || '').replace(' ', 'T')); return Number.isNaN(t) || t >= hace15; });
    const elegidas = recientes.length > 0 ? recientes : candidatas;
    if (elegidas.length === 1) compraOcId = elegidas[0].compra_oc_id;
    else if (elegidas.length > 1) compraOcId = [...elegidas].sort((x, y) => Number(y.compra_oc_id) - Number(x.compra_oc_id))[0].compra_oc_id;
  }
  if (!compraOcId) throw new Error(`Obuma no devolvió el ID de la orden de compra creada. Respuesta: ${JSON.stringify(json.result ?? json.data ?? json).slice(0, 900)} · (resto: ${JSON.stringify(Object.fromEntries(Object.entries(json).filter(([k]) => !/^(company_id|endpoint|data-|endpoint-rate)/.test(k)))).slice(0, 600)})`);

  // La orden ya existe: si no se puede releer, igual se registra (sin folio). Fallar aquí la dejaba fuera de Licitank y se emitía otra.
  const verificada = await compraOcPorId(String(compraOcId)).catch(() => null);

  return {
    compraOcId: String(compraOcId),
    folio: verificada?.compra_oc_folio ? String(verificada.compra_oc_folio) : null,
    subtotalNeto, iva, total,
  };
}

// ── Modificar una OC ya creada: /comprasOc.update.json (doc oficial obuma.cl/ayuda/articulo/331) ───────────
// Obuma BORRA todas las líneas de la OC y las vuelve a ingresar con lo que se mande, así que siempre se reenvía la orden completa
// (cabecera + todas las líneas) leída de Obuma con los cambios aplicados. `findById` devuelve UNA FILA POR LÍNEA, con la cabecera repetida.
export interface LineaOcObuma {
  codId: string; productoId: string; codigoComercial: string; nombre: string; descripcion: string;
  cantidad: number; precio: number; subtotal: number; exento: boolean; descuento: number;
  cantidadFacturada: number; cantidadDespachada: number;
}
export interface OcObumaActual {
  id: string; folio: string | null; estado: string; fecha: string; referencia: string; observacion: string;
  /** Tal como la guarda Obuma: dd-mm-aaaa. */
  fechaEntrega: string; metodoDespacho: string; formaPago: string; proveedorId: string;
  internacional: boolean; tipoCambio: number; centroCosto: string;
  neto: number; iva: number; total: number; lineas: LineaOcObuma[];
  /** Filas crudas de Obuma, para rearmar la cabecera completa al actualizar. */
  filas: Record<string, any>[];
}

export async function leerOcObuma(compraOcId: string | number): Promise<OcObumaActual | null> {
  const r = await llamar<ObumaListado<any>>(BASE_V1, `/comprasOc.findById.json/${compraOcId}`);
  const filas = (r.data || []).filter(f => f && f.compra_oc_id);
  if (filas.length === 0) return null;
  const c = filas[0];
  const n = (v: unknown) => Number(v) || 0;
  return {
    id: String(c.compra_oc_id), folio: c.compra_oc_folio ? String(c.compra_oc_folio) : null, estado: String(c.compra_oc_estado || ''),
    fecha: String(c.compra_oc_fecha_ingreso || '').slice(0, 10), referencia: String(c.compra_oc_referencia || ''),
    observacion: String(c.compra_oc_observacion || ''), fechaEntrega: String(c.compra_oc_fecha_entrega_productos || ''),
    metodoDespacho: String(c.compra_oc_metodo_despacho || ''), formaPago: String(c.compra_oc_forma_pago || ''),
    proveedorId: String(c.rel_proveedor_id || ''), internacional: String(c.compra_oc_internacional) === '1',
    tipoCambio: n(c.compra_oc_internacional_tipocambio), centroCosto: String(c.compra_oc_centro_costo || ''),
    neto: n(c.compra_oc_neto), iva: n(c.compra_oc_iva), total: n(c.compra_oc_total),
    lineas: filas.filter(f => f.cod_id).map(f => ({
      codId: String(f.cod_id), productoId: String(f.producto_id || ''), codigoComercial: String(f.codigo_comercial || ''),
      nombre: String(f.producto_nombre || ''), descripcion: String(f.producto_descripcion || ''),
      cantidad: n(f.cantidad), precio: n(f.precio), subtotal: n(f.subtotal), exento: String(f.producto_exento) === '1', descuento: n(f.descuento),
      cantidadFacturada: n(f.cantidad_facturada), cantidadDespachada: n(f.cantidad_despachada),
    })),
    filas,
  };
}

export interface CambiosOcObuma {
  observacion?: string | null;
  /** yyyy-mm-dd */
  fechaEntrega?: string | null;
  metodoDespacho?: string | null;
  /** Por `codId` de Obuma. Lo que no viene se deja como está. `precio` es neto (en la moneda de la OC). */
  lineas?: { codId: string; cantidad?: number; precio?: number; descripcion?: string; nombre?: string }[];
  /** Productos NUEVOS que se suman a la OC (2-dic-2026: la OC de Ventus ya existía y faltaban 5 productos). Se agregan al final; Obuma reemplaza todas las líneas al actualizar. */
  lineasNuevas?: { obumaProductoId: string; codigoComercial?: string | null; nombre: string; descripcion?: string | null; cantidad: number; precio: number }[];
  /** Anula la OC (`oc_estado: 'ANULADA'`, probado con la 4075). */
  anular?: boolean;
  /** Solo administradores: permite modificar una OC que ya tiene productos facturados o despachados. */
  forzarFacturada?: boolean;
  /** ID de la cuenta contable de una OC de Gasto (`oc_concepto_gasto`, ej. COMBUSTIBLE = 120453). */
  cuentaGasto?: string;
}

/** Arma el documento de `comprasOc.update.json` (puro, sin tocar Obuma): la OC actual con los cambios aplicados y los montos recalculados. */
export function armarDocActualizacionOc(
  actual: OcObumaActual, cambios: CambiosOcObuma, ctx: { proveedorRut: string | null; proveedorRazonSocial: string; centroCostoCodigo: string | null },
): { doc: Record<string, unknown>; subtotal: number; neto: number; iva: number; total: number; lineas: { codId: string; cantidad: number; precio: number; nombre: string; nombreCambiado: boolean }[] } {
  if (/anulad/i.test(actual.estado)) throw new Error(`La OC ${actual.folio ?? actual.id} está anulada: no se puede modificar.`);
  if (!cambios.forzarFacturada && actual.lineas.some(l => l.cantidadFacturada > 0 || l.cantidadDespachada > 0)) throw new Error(`La OC ${actual.folio ?? actual.id} ya tiene productos facturados o despachados: no se modifica desde Licitank.`);
  if (actual.lineas.some(l => l.descuento !== 0) || Number(actual.filas[0]?.compra_oc_descuento_pesos) > 0 || Number(actual.filas[0]?.compra_oc_descuento_porciento) > 0)
    throw new Error(`La OC ${actual.folio ?? actual.id} tiene descuentos: modifícala directo en Obuma.`);
  const porCod = new Map((cambios.lineas ?? []).map(l => [l.codId, l]));
  for (const cod of porCod.keys()) if (!actual.lineas.some(l => l.codId === cod)) throw new Error('Una de las líneas a modificar no existe en la OC de Obuma.');
  const redondear = (n: number) => actual.internacional ? Math.round(n * 100) / 100 : Math.round(n);

  if ((cambios.lineasNuevas?.length ?? 0) > 0 && actual.internacional) throw new Error('Agregar productos a una OC internacional no está soportado: hazlo directo en Obuma.');
  const lineasActuales = actual.lineas.map(l => {
    const c = porCod.get(l.codId);
    const cantidad = c?.cantidad ?? l.cantidad;
    const precio = redondear(c?.precio ?? l.precio);
    if (!(cantidad > 0) || !Number.isFinite(cantidad)) throw new Error(`La cantidad de «${l.nombre.slice(0, 40)}» no es válida.`);
    if (!(precio >= 0) || !Number.isFinite(precio)) throw new Error(`El precio de «${l.nombre.slice(0, 40)}» no es válido.`);
    const desc = c?.descripcion != null ? textoSeguroObuma(c.descripcion).trim().slice(0, 1000) : l.descripcion;
    const nombre = c?.nombre ? textoSeguroObuma(c.nombre).toUpperCase().trim().slice(0, 200) : '';
    return { l: nombre ? { ...l, nombre } : l, cantidad, precio, subtotal: redondear(cantidad * precio), desc };
  });
  const lineasNuevas = (cambios.lineasNuevas ?? []).map(n => {
    const cantidad = Number(n.cantidad), precio = redondear(Number(n.precio));
    if (!n.obumaProductoId || !/^\d+$/.test(String(n.obumaProductoId))) throw new Error(`«${String(n.nombre).slice(0, 40)}» no tiene SKU de Obuma: no se puede agregar a la OC.`);
    if (actual.lineas.some(l => l.productoId === String(n.obumaProductoId))) throw new Error(`«${String(n.nombre).slice(0, 40)}» ya está en la OC ${actual.folio ?? actual.id}.`);
    if (!(cantidad > 0) || !Number.isFinite(cantidad)) throw new Error(`La cantidad de «${String(n.nombre).slice(0, 40)}» no es válida.`);
    if (!(precio >= 0) || !Number.isFinite(precio)) throw new Error(`El precio de «${String(n.nombre).slice(0, 40)}» no es válido.`);
    const desc = n.descripcion ? textoSeguroObuma(n.descripcion).trim().slice(0, 1000) : '';
    const nombre = String(n.nombre).toUpperCase().trim().slice(0, 200);
    const subtotal = redondear(cantidad * precio);
    const l: LineaOcObuma = { codId: '', productoId: String(n.obumaProductoId), codigoComercial: n.codigoComercial ? String(n.codigoComercial) : '', nombre, descripcion: desc, cantidad, precio, subtotal, exento: false, descuento: 0, cantidadFacturada: 0, cantidadDespachada: 0 };
    return { l, cantidad, precio, subtotal, desc };
  });
  const lineas = [...lineasActuales, ...lineasNuevas];
  const exento = redondear(lineas.filter(x => x.l.exento || actual.internacional).reduce((s, x) => s + x.subtotal, 0));
  const neto = redondear(lineas.filter(x => !x.l.exento && !actual.internacional).reduce((s, x) => s + x.subtotal, 0));
  const iva = actual.internacional ? 0 : Math.round(neto * 0.19);
  const subtotal = redondear(neto + exento);
  const total = redondear(subtotal + iva);

  const c0 = actual.filas[0] || {};
  const lleno = (v: unknown) => { const s = String(v ?? '').trim(); return s !== '' && s !== '0' ? s : null; };
  const fechaEntrega = cambios.fechaEntrega ? cambios.fechaEntrega.split('-').reverse().join('-') : actual.fechaEntrega;
  const observacion = cambios.observacion != null ? cambios.observacion.trim() : actual.observacion;
  const metodo = cambios.metodoDespacho?.trim() || actual.metodoDespacho;

  const doc: Record<string, unknown> = {
    oc_id: actual.id,
    proveedor_razon_social: ctx.proveedorRazonSocial,
    oc_fecha: actual.fecha,
    oc_sucursal: lleno(c0.rel_sucursal_id) ?? SUCURSAL_TALAGANTE,
    oc_moneda: lleno(c0.rel_moneda_id) ?? MONEDA_CLP_ID,
    oc_forma_pago: actual.formaPago,
    oc_subtotal: String(subtotal), oc_neto: String(neto), oc_iva: String(iva), oc_total: String(total),
    ...(actual.internacional ? { oc_exento: String(exento) } : exento > 0 ? { oc_exento: String(exento) } : {}),
    oc_referencia: actual.referencia,
    oc_internacional: actual.internacional ? '1' : '0',
    ...(actual.internacional ? { oc_internacional_tipocambio: String(actual.tipoCambio) } : {}),
    oc_cantidad_items: String(lineas.reduce((s, x) => s + x.cantidad, 0)),
    oc_detalle: lineas.map(x => ({
      ...(lleno(x.l.productoId) ? { producto_id: x.l.productoId } : {}),
      ...(x.l.codigoComercial ? { codigo_comercial: x.l.codigoComercial } : {}),
      producto_nombre: x.l.nombre, ...(x.desc ? { producto_descripcion: x.desc } : {}),
      unidad_medida: 'UN', cantidad: String(x.cantidad),
      // La doc de update llama `precio` al precio de línea; en la creación Obuma solo respetó `producto_precio`. Se mandan los dos.
      precio: x.precio, producto_precio: x.precio, descuento: 0, subtotal: x.subtotal,
      ...(x.l.exento || actual.internacional ? { producto_exento: '1' } : {}),
    })),
  };
  if (ctx.proveedorRut) doc.proveedor_rut = ctx.proveedorRut;
  if (observacion) doc.oc_observacion = observacion;
  if (lleno(c0.compra_oc_concepto)) doc.oc_concepto = c0.compra_oc_concepto;
  if (lleno(c0.compra_oc_concepto_gasto)) doc.oc_concepto_gasto = c0.compra_oc_concepto_gasto;
  if (cambios.cuentaGasto) doc.oc_concepto_gasto = cambios.cuentaGasto;
  if (cambios.anular) doc.oc_estado = 'ANULADA';
  if (lleno(c0.compra_oc_validez)) doc.oc_validez = c0.compra_oc_validez;
  if (lleno(c0.compra_oc_condiciones)) doc.oc_condiciones = c0.compra_oc_condiciones;
  if (lleno(c0.compra_oc_direccion_despacho)) doc.oc_direccion_despacho = c0.compra_oc_direccion_despacho;
  if (lleno(c0.compra_oc_direccion_envio_factura)) doc.oc_direccion_envio_factura = c0.compra_oc_direccion_envio_factura;
  if (lleno(c0.compra_oc_fecha_arribo_productos)) doc.oc_fecha_arribo_productos = c0.compra_oc_fecha_arribo_productos;
  if (fechaEntrega) doc.oc_fecha_entrega_productos = fechaEntrega;
  if (metodo) doc.oc_metodo_despacho = metodo;
  if (ctx.centroCostoCodigo) doc.oc_centro_costo = ctx.centroCostoCodigo;
  return { doc, subtotal, neto, iva, total, lineas: lineas.map(x => ({ codId: x.l.codId, cantidad: x.cantidad, precio: x.precio, nombre: x.l.nombre, nombreCambiado: !!porCod.get(x.l.codId)?.nombre })) };
}

/** Modifica una OC YA creada en Obuma (escritura real; con OBUMA_SIMULAR=1 solo lee y muestra lo que mandaría). Relee y verifica
 *  que Obuma guardó cantidades, precios y total: si no coinciden lanza un error con el detalle, no lo da por bueno. */
export async function modificarOrdenCompraObuma(
  compraOcId: string, cambios: CambiosOcObuma, proveedorConocido?: { rut: string | null; razonSocial: string } | null,
): Promise<{ antes: OcObumaActual; despues: OcObumaActual | null; simulado: boolean; subtotal: number; neto: number; iva: number; total: number }> {
  const antes = await leerOcObuma(compraOcId);
  if (!antes) throw new Error('No se encontró esa orden de compra en Obuma.');
  // Con el proveedor que ya guardó Licitank no se consulta `proveedores.findById` (tiene cuota diaria y se agota).
  const prov = proveedorConocido?.razonSocial ? { proveedor_rut: proveedorConocido.rut, proveedor_razon_social: proveedorConocido.razonSocial }
    : antes.proveedorId ? await proveedorPorId(antes.proveedorId).catch(() => null) : null;
  if (!prov) throw new Error('No se pudo leer el proveedor de la orden en Obuma.');
  const centro = antes.centroCosto && antes.centroCosto !== '0'
    ? (await centrosDeCostoCompleto().catch(() => [])).find(c => c.id === antes.centroCosto || c.codigo === antes.centroCosto) ?? null : null;
  const armado = armarDocActualizacionOc(antes, cambios, { proveedorRut: prov.proveedor_rut || null, proveedorRazonSocial: prov.proveedor_razon_social, centroCostoCodigo: centro?.codigo ?? null });

  if (simularEscritura()) {
    console.warn('[obuma][SIMULADO] comprasOc.update', JSON.stringify(armado.doc).slice(0, 1500));
    return { antes, despues: null, simulado: true, subtotal: armado.subtotal, neto: armado.neto, iva: armado.iva, total: armado.total };
  }
  await llamarPost<any>(BASE_V1, '/comprasOc.update.json', { docs: [armado.doc] });

  const despues = await leerOcObuma(compraOcId);
  if (!despues) throw new Error(`Obuma respondió a la modificación pero no se pudo releer la OC ${antes.folio ?? compraOcId} para confirmarla.`);
  const dif: string[] = [];
  if (despues.lineas.length !== armado.lineas.length) dif.push(`líneas: ${despues.lineas.length} en vez de ${armado.lineas.length}`);
  armado.lineas.forEach((esp, i) => {
    const real = despues.lineas[i];
    if (!real) return;
    if (Math.abs(real.cantidad - esp.cantidad) > 0.001) dif.push(`cantidad de «${real.nombre.slice(0, 30)}»: ${real.cantidad} en vez de ${esp.cantidad}`);
    if (Math.abs(real.precio - esp.precio) > 0.01) dif.push(`precio de «${real.nombre.slice(0, 30)}»: ${real.precio} en vez de ${esp.precio}`);
    if (esp.nombreCambiado && real.nombre.trim().toUpperCase() !== esp.nombre.trim().toUpperCase()) dif.push(`nombre: Obuma dejó «${real.nombre.slice(0, 30)}» en vez de «${esp.nombre.slice(0, 30)}»`);
  });
  if (Math.abs(despues.total - armado.total) > 1) dif.push(`total: ${despues.total} en vez de ${armado.total}`);
  if (dif.length) throw new Error(`Obuma respondió OK pero la OC ${antes.folio ?? compraOcId} no quedó como se pidió (${dif.join('; ')}). Revísala en Obuma.`);
  return { antes, despues, simulado: false, subtotal: armado.subtotal, neto: armado.neto, iva: armado.iva, total: armado.total };
}

/** Crea el proveedor DE VERDAD en Obuma — escritura real, y a propósito NUNCA automática: pedido
 *  explícito del usuario (10-sep-2026) de que la creación del proveedor sea una acción consciente
 *  con un formulario que muestre TODOS los campos que la API acepta (no un subconjunto elegido por
 *  Licitank) — nunca disparada sola al emitir una orden de compra. `proveedor_rut` es lo único
 *  obligatorio para la API; el resto queda a discreción de quien llena el formulario.
 *
 *  OJO — el formulario WEB real de Obuma pide bastante más que esto (Tipo de proveedor, Centro de
 *  costo, Forma de pago, Banco/cuenta bancaria, Tags, "permitir DTE sin O.C."): el usuario mandó un
 *  volcado completo de ese formulario el 10-sep-2026. Esos campos NO estaban en la documentación
 *  pública de /proveedores.create.json (obuma.cl/ayuda/articulo/157) — solo aparecían `proveedor_*`
 *  básicos + `cuenta_contable` (documentado recién en el endpoint update).
 *
 *  CONFIRMADO EN VIVO (22-sep-2026, sin adivinar): se leyeron 100 proveedores reales
 *  (`proveedores.list.json`) y aparecen `proveedor_forma_pago`, `proveedor_banco_cuenta`,
 *  `proveedor_nro_cuenta`, `proveedor_tipo_cuenta`, `proveedor_centro_costo`, `proveedor_tags` y
 *  `rel_tipoproveedor_id` en la respuesta real. Se probó además un UPDATE IDEMPOTENTE contra un
 *  proveedor real (158108, "13A SPA") mandando esos 5 primeros campos con EXACTAMENTE los mismos
 *  valores que ya tenía: Obuma respondió "proveedor actualizado" (HTTP 200) y una relectura posterior
 *  confirmó que los 5 valores quedaron idénticos — la API los acepta de verdad, no es un no-op
 *  silencioso. `proveedor_banco_cuenta` y `rel_tipoproveedor_id` son IDs internos de Obuma sin
 *  catálogo público (se probaron `/bancos.list.json`, `/empresaBancos.list.json`,
 *  `/proveedoresTipos.list.json`, `/empresaTiposProveedor.list.json` — los 4 dan 404): quien complete
 *  el formulario tiene que saber el ID correcto (mismo que ve en el desplegable del formulario web de
 *  Obuma), acá no se resuelve nombre→ID porque no hay de dónde leerlo. `nroCuenta`/`tipoCuenta` son
 *  texto libre, sin catálogo. */
export interface DatosCrearProveedorObuma {
  rut: string; razonSocial: string; nombreFantasia?: string | null; contacto?: string | null; giro?: string | null;
  esSupermercado?: boolean; esFactoring?: boolean;
  direccion?: string | null; comuna?: string | null; region?: string | null;
  pais?: string | null; telefono?: string | null; celular?: string | null; email?: string | null;
  website?: string | null; observacion?: string | null; cuentaContable?: string | null;
  // Configuración financiera — confirmada en vivo 22-sep-2026, ver comentario arriba.
  formaPago?: string | null;       // ID de empresaFormasDePago.list.json (mapaFormasPagoCompleto)
  centroCosto?: string | null;     // ID de contabilidadCentrosDeCostos.list.json
  bancoCuenta?: string | null;     // ID interno de Obuma, sin catálogo público — lo sabe quien mira el formulario web
  nroCuenta?: string | null;       // texto libre (ej. "164-28444-03")
  tipoCuenta?: string | null;      // texto libre (ej. "Cuenta Corriente")
  tipoProveedorId?: string | null; // rel_tipoproveedor_id — ID interno, sin catálogo público
  tags?: string | null;
  // Condiciones comerciales del formulario web (claves leídas de proveedores.findByRut.json, 09-oct-2026).
  listaPrecio?: string | null;
  tipoDespacho?: string | null;    // '1' = Por cuenta CLIENTE, '2' = EMISOR a instalaciones cliente
  medioDespacho?: string | null;
  cuentaCorriente?: boolean;
  creditoAprobado?: string | null;
  diasPago?: string | null;
  plazoPago?: string | null;
  permitirDteSinOc?: boolean;
}
export async function crearProveedorObuma(datos: DatosCrearProveedorObuma): Promise<{ proveedorId: string; noGuardados: string[] }> {
  const payload: Record<string, unknown> = {
    proveedor_rut: datos.rut, proveedor_razon_social: datos.razonSocial,
  };
  if (datos.nombreFantasia) payload.proveedor_nombre_fantasia = datos.nombreFantasia;
  if (datos.contacto) payload.proveedor_contacto = datos.contacto;
  if (datos.giro) payload.proveedor_giro_comercial = datos.giro;
  if (datos.esSupermercado) payload.proveedor_es_supermercado = '1';
  if (datos.esFactoring) payload.proveedor_es_factoring = '1';
  if (datos.direccion) payload.proveedor_direccion = datos.direccion;
  if (datos.comuna) payload.proveedor_comuna = datos.comuna;
  if (datos.region) payload.proveedor_region = datos.region;
  if (datos.pais) payload.proveedor_pais = datos.pais;
  if (datos.telefono) payload.proveedor_telefono = datos.telefono;
  if (datos.celular) payload.proveedor_celular = datos.celular;
  if (datos.email) payload.proveedor_email = datos.email;
  if (datos.website) payload.proveedor_website = datos.website;
  if (datos.observacion) payload.proveedor_observacion = datos.observacion;
  if (datos.cuentaContable) payload.cuenta_contable = datos.cuentaContable;
  if (datos.formaPago) payload.proveedor_forma_pago = datos.formaPago;
  if (datos.centroCosto) payload.proveedor_centro_costo = datos.centroCosto;
  if (datos.bancoCuenta) payload.proveedor_banco_cuenta = datos.bancoCuenta;
  if (datos.nroCuenta) payload.proveedor_nro_cuenta = datos.nroCuenta;
  if (datos.tipoCuenta) payload.proveedor_tipo_cuenta = datos.tipoCuenta;
  if (datos.tipoProveedorId) payload.rel_tipoproveedor_id = datos.tipoProveedorId;
  if (datos.tags) payload.proveedor_tags = datos.tags;
  if (datos.listaPrecio) payload.proveedor_lista_precio = datos.listaPrecio;
  if (datos.tipoDespacho) payload.proveedor_tipo_despacho = datos.tipoDespacho;
  if (datos.medioDespacho) payload.proveedor_medio_despacho = datos.medioDespacho;
  if (datos.cuentaCorriente) payload.proveedor_es_cuenta_corriente = '1';
  if (datos.creditoAprobado) payload.proveedor_credito_aprobado = datos.creditoAprobado;
  if (datos.diasPago) payload.proveedor_diasdepago = datos.diasPago;
  if (datos.plazoPago) payload.proveedor_plazodepago = datos.plazoPago;
  if (datos.permitirDteSinOc) payload.proveedor_permitir_dte_sin_referencia = '1';

  if (simularEscritura()) {
    console.warn('[obuma][SIMULADO] proveedores.create', JSON.stringify(payload).slice(0, 500));
    const proveedorId = `SIM${Date.now()}`;
    proveedoresSimulados.push({ ...payload, proveedor_id: proveedorId } as unknown as ObumaProveedor);
    return { proveedorId, noGuardados: [] };
  }
  // RUT genérico de extranjeros: la API no lo repite (responde OK con el id de OTRO proveedor), así que se crea por el formulario web
  // y se busca por NOMBRE (quien llama ya comprobó que ese nombre no existía).
  const generico = esRutGenericoExtranjero(datos.rut);
  let proveedorId: string | undefined;
  let verificado: ObumaProveedor | null | undefined;
  if (generico) {
    const { crearExtranjeroEnLaWeb } = await import('@/app/lib/obuma-web-proveedor');
    await crearExtranjeroEnLaWeb(datos);
    verificado = (await proveedoresObumaCompleto())
      .find(x => esRutGenericoExtranjero(x.proveedor_rut) && claveNombre(String(x.proveedor_razon_social ?? '')) === claveNombre(datos.razonSocial));
    if (!verificado) throw new Error(`Obuma no creó «${datos.razonSocial}». Revisa en Obuma antes de reintentar; si no está, créalo allá y después elígelo aquí.`);
    proveedorId = verificado.proveedor_id;
  } else {
    const json = await llamarPost<any>(BASE_V1, '/proveedores.create.json', payload);
    const detalle: string = json.result?.result_detail || json.result_detail || '';
    proveedorId = json.data?.proveedor_id || json.proveedor_id || detalle.match(/proveedor_id\s*:\s*(\d+)/i)?.[1];
    if (!proveedorId) throw new Error(`Obuma no devolvió el ID del proveedor creado: ${JSON.stringify(json).slice(0, 300)}`);
    // Verificación de lectura — mismo criterio que crearProductoObuma/crearOrdenCompraObuma. Si se
    // mandó algún dato financiero, se confirma además que quedó guardado tal cual (no solo que el
    // proveedor existe): un campo que Obuma ignorara en silencio no se notaría de otra forma.
    verificado = await proveedorPorRut(datos.rut);
  }
  if (!verificado) throw new Error(`Obuma creó el proveedor ${proveedorId} pero no se pudo releer por RUT para confirmarlo.`);
  const v: any = verificado;
  const discrepancias: string[] = [];
  if (datos.formaPago && String(v.proveedor_forma_pago) !== String(datos.formaPago)) discrepancias.push('forma_pago');
  if (datos.centroCosto && String(v.proveedor_centro_costo) !== String(datos.centroCosto)) discrepancias.push('centro_costo');
  if (datos.bancoCuenta && String(v.proveedor_banco_cuenta) !== String(datos.bancoCuenta)) discrepancias.push('banco_cuenta');
  if (datos.nroCuenta && String(v.proveedor_nro_cuenta) !== String(datos.nroCuenta)) discrepancias.push('nro_cuenta');
  if (datos.tipoCuenta && String(v.proveedor_tipo_cuenta) !== String(datos.tipoCuenta)) discrepancias.push('tipo_cuenta');
  if (datos.tipoDespacho && String(v.proveedor_tipo_despacho) !== String(datos.tipoDespacho)) discrepancias.push('tipo_despacho');
  if (datos.cuentaCorriente && String(v.proveedor_es_cuenta_corriente) !== '1') discrepancias.push('cuenta_corriente');
  if (datos.permitirDteSinOc && String(v.proveedor_permitir_dte_sin_referencia) !== '1') discrepancias.push('dte_sin_oc');
  if (discrepancias.length) {
    console.warn(`[obuma] proveedor ${proveedorId} creado, pero Obuma no guardó estos campos como se mandaron: ${discrepancias.join(', ')}`);
  }
  // Probado 09-oct-2026 (creación y proveedores.update.json): Obuma responde OK pero NO guarda banco, N° y tipo de
  // cuenta, tipo de despacho ni cuenta corriente; hay que completarlos a mano en la ficha web.
  return { proveedorId: String(proveedorId), noGuardados: discrepancias };
}

/** Campos de contacto de un proveedor que Licitank puede corregir en Obuma (`proveedores.update.json`, campos documentados). */
export interface CambiosProveedorObuma {
  contacto?: string | null; telefono?: string | null; celular?: string | null; email?: string | null;
  direccion?: string | null; comuna?: string | null; region?: string | null; giro?: string | null;
}
const CLAVES_UPDATE_PROVEEDOR: Record<keyof CambiosProveedorObuma, string> = {
  contacto: 'proveedor_contacto', telefono: 'proveedor_telefono', celular: 'proveedor_celular', email: 'proveedor_email',
  direccion: 'proveedor_direccion', comuna: 'proveedor_comuna', region: 'proveedor_region', giro: 'proveedor_giro_comercial',
};
// Campos que NO se tocan: si la lectura posterior los ve distintos, se avisa (Obuma podría vaciar lo que no se manda).
const CLAVES_INTACTAS_PROVEEDOR = ['proveedor_forma_pago', 'proveedor_banco_cuenta', 'proveedor_nro_cuenta', 'proveedor_tipo_cuenta', 'proveedor_centro_costo', 'proveedor_razon_social', 'proveedor_rut'];

/** Escritura real en Obuma: corrige datos de contacto de un proveedor YA existente. Se manda la ficha actual con los cambios encima
 *  (no solo los campos tocados) y se relee: devuelve qué quedó guardado y qué campos Obuma no respetó. Nunca toca banco ni cuenta
 *  (la API los ignora, probado 09-oct-2026). Solo la dispara un clic de la persona. */
export async function actualizarProveedorObuma(
  proveedorId: string, cambios: CambiosProveedorObuma,
): Promise<{ guardados: string[]; noGuardados: string[]; alterados: string[] }> {
  const antes = await proveedorPorId(proveedorId);
  if (!antes) throw new Error('Obuma no encontró ese proveedor.');
  const a: Record<string, unknown> = antes;
  const payload: Record<string, unknown> = {
    proveedor_id: proveedorId,
    proveedor_razon_social: antes.proveedor_razon_social,
    proveedor_giro_comercial: a.proveedor_giro_comercial ?? '', proveedor_direccion: a.proveedor_direccion ?? '',
    proveedor_comuna: a.proveedor_comuna ?? '', proveedor_region: a.proveedor_region ?? '', proveedor_pais: a.proveedor_pais ?? '',
    proveedor_contacto: a.proveedor_contacto ?? '', proveedor_telefono: a.proveedor_telefono ?? '', proveedor_celular: a.proveedor_celular ?? '',
    proveedor_email: a.proveedor_email ?? '', proveedor_website: a.proveedor_website ?? '', proveedor_observacion: a.proveedor_observacion ?? '',
    proveedor_es_supermercado: a.proveedor_es_supermercado ?? '0',
  };
  if (a.cuenta_contable != null) payload.cuenta_contable = a.cuenta_contable;
  const pedidos: Record<string, string> = {};
  for (const [k, clave] of Object.entries(CLAVES_UPDATE_PROVEEDOR)) {
    const v = cambios[k as keyof CambiosProveedorObuma];
    if (v === undefined || v === null || !String(v).trim()) continue;   // nunca se vacía un dato de Obuma desde Licitank
    payload[clave] = String(v).trim(); pedidos[clave] = String(v).trim();
  }
  if (!Object.keys(pedidos).length) throw new Error('No hay datos de contacto para enviar a Obuma.');
  if (simularEscritura()) { console.warn('[obuma][SIMULADO] proveedores.update', JSON.stringify(payload).slice(0, 500)); return { guardados: Object.keys(pedidos), noGuardados: [], alterados: [] }; }
  await llamarPost<any>(BASE_V1, '/proveedores.update.json', payload);
  const despues = await proveedorPorId(proveedorId);
  if (!despues) throw new Error('Obuma respondió OK pero no se pudo releer el proveedor para confirmarlo.');
  const d: Record<string, unknown> = despues;
  const guardados: string[] = [], noGuardados: string[] = [];
  for (const [clave, v] of Object.entries(pedidos)) (String(d[clave] ?? '').trim() === v ? guardados : noGuardados).push(clave);
  const alterados = CLAVES_INTACTAS_PROVEEDOR.filter(c => String(d[c] ?? '') !== String(a[c] ?? ''));
  return { guardados, noGuardados, alterados };
}

// ── Guía de despacho (DTE 52) — 13-nov-2026 ─────────────────────────────────
// Se crea con /ventasIntegracionExternas.create.json (obuma.cl/ayuda/articulo/141): Obuma pone el folio, la timbra y la manda al SII.
// Catálogos leídos en vivo (13-nov): empresaBodegas.list.json, empresaSucursales.list.json, pg-regiones.list.json, pg-comunas.list.json.

export interface ObumaBodega { id: string; codigo: string; nombre: string; activa: boolean; sucursalId: string }
export async function listarBodegasObuma(): Promise<ObumaBodega[]> {
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/empresaBodegas.list.json');
  return (r.data || []).map(b => ({
    id: String(b.empresa_bodega_id), codigo: String(b.empresa_bodega_codigo || ''), nombre: String(b.empresa_bodega_nombre || ''),
    activa: String(b.empresa_bodega_activo) === '1', sucursalId: String(b.rel_empresa_sucursal_id || ''),
  }));
}

export async function listarSucursalesObuma(): Promise<{ id: string; codigo: string; nombre: string }[]> {
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/empresaSucursales.list.json');
  return (r.data || []).map(s => ({ id: String(s.empresa_sucursal_id), codigo: String(s.empresa_sucursal_codigo || ''), nombre: String(s.empresa_sucursal_nombre || '') }));
}

export async function listarRegionesComunasObuma(): Promise<{ regiones: { id: string; nombre: string }[]; comunas: { id: string; nombre: string; regionId: string }[] }> {
  const [r, c] = await Promise.all([
    llamar<ObumaListado<any>>(BASE_V1, '/pg-regiones.list.json'),
    llamar<ObumaListado<any>>(BASE_V1, '/pg-comunas.list.json'),
  ]);
  return {
    regiones: (r.data || []).map(x => ({ id: String(x.pg_region_id), nombre: String(x.pg_region_nombre || '') })),
    comunas: (c.data || []).map(x => ({ id: String(x.pg_comuna_id), nombre: String(x.pg_comuna_nombre || ''), regionId: String(x.rel_pg_region_id || '') })),
  };
}

/** Últimas guías de despacho emitidas (para sugerir la bodega y frenar un doble envío). */
export async function ultimasGuiasObuma(limite = 20): Promise<Array<{ folio: string; fechaIngreso: string; bodegaId: string; neto: number }>> {
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/ventas.list.json', { tipo_dcto: 52, limit: limite });
  return (r.data || []).filter(v => String(v.venta_tipo_dcto) === '52').map(v => ({
    folio: String(v.venta_nro_dcto || ''), fechaIngreso: String(v.venta_fecha_ingreso || ''), bodegaId: String(v.rel_bodega_id || ''), neto: Math.round(Number(v.venta_neto) || 0),
  }));
}

/** Crea UNA venta/DTE de verdad. Respuesta documentada: result.result = "OK" y result.result_dte[] con dte_folio, dte_id_obuma, dte_pdf. */
export async function crearVentaIntegracionExterna(doc: Record<string, unknown>): Promise<{ folio: string | null; idObuma: string | null; pdf: string | null; detalle: string }> {
  cacheGuias = null;   // la lista de guías emitidas cambia (o pudo cambiar aunque la respuesta falle)
  cacheRefsGuias = null;
  const json = await llamarPost<any>(BASE_V1, '/ventasIntegracionExternas.create.json', { docs: [doc] });
  if (Array.isArray(json?.errors) && json.errors.length) throw new Error(`Obuma: ${json.errors.map((e: any) => `${e.code} ${e.message}`).join(' · ')}`);
  const res = json?.result || {};
  const dte = Array.isArray(res.result_dte) ? res.result_dte[0] : null;
  // La doc dice "OK", pero los endpoints de DTE responden result "0" (ventasConsultaDte, leído en vivo 13-nov): se aceptan ambos.
  if (!['OK', '0'].includes(String(res.result).toUpperCase())) throw new Error(`Obuma no confirmó la guía: ${JSON.stringify(res.result_detail ?? json).slice(0, 600)}`);
  return {
    folio: dte?.dte_folio != null ? String(dte.dte_folio) : null,
    idObuma: dte?.dte_id_obuma != null ? String(dte.dte_id_obuma) : null,
    pdf: dte?.dte_pdf ? String(dte.dte_pdf) : null,
    detalle: typeof res.result_detail === 'string' ? res.result_detail.slice(0, 600) : JSON.stringify(res.result_detail ?? '').slice(0, 600),
  };
}

export interface ObumaGuiaEmitida {
  folio: string; idObuma: string; fecha: string; neto: number; total: number;
  centroCosto: string; observacion: string; anulada: boolean; facturada: boolean;
  tipoTraslado: string;   // 1 = operación constituye venta
}
let cacheGuias: { en: number; datos: ObumaGuiaEmitida[] } | null = null;
/** Antes de crear una guía se vuelve a leer Obuma: la copia de 5 min podría no traer una hecha a mano recién. */
export function olvidarCacheGuias(): void { cacheGuias = null; cacheRefsGuias = null; }
/** Guías 52 más recientes (Obuma las entrega de la más nueva a la más vieja). Cacheadas 5 min: el listado no filtra por centro de costo. */
export async function guiasRecientesObuma(paginas = 3, porPagina = 100): Promise<ObumaGuiaEmitida[]> {
  if (cacheGuias && Date.now() - cacheGuias.en < 5 * 60_000) return cacheGuias.datos;
  const datos: ObumaGuiaEmitida[] = [];
  for (let page = 1; page <= paginas; page++) {
    const r = await llamar<ObumaListado<any>>(BASE_V1, '/ventas.list.json', { tipo_dcto: 52, limit: porPagina, page });
    const lote = (r.data || []).filter(v => String(v.venta_tipo_dcto) === '52');
    datos.push(...lote.map(v => ({
      folio: String(v.venta_nro_dcto || ''), idObuma: String(v.venta_id || ''), fecha: String(v.venta_fecha_ingreso || '').slice(0, 10),
      neto: Math.round(Number(v.venta_neto) || 0), total: Math.round(Number(v.venta_total) || 0),
      centroCosto: String(v.venta_centro_costo ?? ''), observacion: String(v.venta_observacion ?? ''),
      anulada: String(v.venta_guia_anulada) === '1' || String(v.venta_anulada) === '1', facturada: String(v.venta_guia_facturada) === '1',
      tipoTraslado: String(v.venta_guia_tipo_traslado ?? ''),
    })));
    if ((r.data || []).length < porPagina || page >= (Number(r['data-total-pages']) || 1)) break;
  }
  cacheGuias = { en: Date.now(), datos };
  return datos;
}

/** PDF/XML y estado ante el SII de un DTE emitido (probado en vivo con la guía 1913, 13-nov-2026). */
export async function pdfYEstadoDte(tipoDte: number, folio: string): Promise<{ pdf: string | null; xml: string | null; pdfPideSesion: boolean; entregadoSii: boolean; aceptadoSii: boolean; enviadoReceptor: boolean; aceptadoReceptor: boolean }> {
  const [a, b] = await Promise.all([
    llamarPost<any>(BASE_V1, '/ventasConsultaDte.listPdfXml.json', { tipoDte, folio }).catch(() => null),
    llamarPost<any>(BASE_V1, '/ventasConsultaDte.estadoDTEenSII.json', { tipoDte, folio }).catch(() => null),
  ]);
  const p = a?.result?.result_dte?.[0] || {};
  const e = b?.result?.result_dte?.[0] || {};
  return {
    // Probado 13-nov (guías 1911/1907/1842): `dte_pdf` redirige a app.obuma.cl → solo abre con sesión de Obuma iniciada; `dte_pdf_url`
    // vino vacío; `dte_xml_url` (S3) abre sin sesión. Se prefiere siempre el link público si viene.
    pdf: p.dte_pdf_url || p.dte_pdf || null, xml: p.dte_xml_url || p.dte_xml || null,
    pdfPideSesion: !p.dte_pdf_url && !!p.dte_pdf,
    entregadoSii: String(e.dte_entregado_sii) === '1', aceptadoSii: String(e.dte_aceptado_sii) === '1',
    enviadoReceptor: String(e.dte_enviado_receptor) === '1', aceptadoReceptor: String(e.dte_aceptado_receptor) === '1',
  };
}

export interface ObumaFacturaEmitida {
  tipo: 33 | 34; folio: string; fecha: string; neto: number; total: number; pagado: boolean;
  anulada: boolean; ocReferida: string | null;
}
let cacheFacturas: { en: number; datos: ObumaFacturaEmitida[] } | null = null;
/** Facturas de venta (33 afecta, 34 exenta) que tienen como referencia una OC de Mercado Público (tipo 801).
 *  Probado en vivo el 17-nov-2026: ventas.list y ventas.listReferencias filtran por tipo_dcto y vienen de la más nueva a la más vieja.
 *  `anulada` = tiene nota de crédito (`venta_notacredito`) o está anulada: hay que usar la siguiente. Cacheadas 5 min. */
export async function facturasConOcObuma(): Promise<ObumaFacturaEmitida[]> {
  if (cacheFacturas && Date.now() - cacheFacturas.en < 5 * 60_000) return cacheFacturas.datos;
  const datos: ObumaFacturaEmitida[] = [];
  for (const tipo of [33, 34] as const) {
    const refs = new Map<string, string>();
    for (let page = 1; page <= 3; page++) {
      const r = await llamar<ObumaListado<any>>(BASE_V1, '/ventas.listReferencias.json', { tipo_dcto: tipo, limit: 1000, page });
      for (const x of r.data || []) {
        if (String(x.venta_tipo_dcto) === String(tipo) && String(x.tipo_dcto_ref) === '801' && String(x.folio_dcto_ref || '').trim())
          refs.set(String(x.venta_nro_dcto), String(x.folio_dcto_ref).trim().toUpperCase());
      }
      if ((r.data || []).length < 1000 || page >= (Number(r['data-total-pages']) || 1)) break;
    }
    for (let page = 1; page <= 5; page++) {
      const r = await llamar<ObumaListado<any>>(BASE_V1, '/ventas.list.json', { tipo_dcto: tipo, limit: 200, page });
      for (const v of r.data || []) {
        if (String(v.venta_tipo_dcto) !== String(tipo)) continue;
        const folio = String(v.venta_nro_dcto || '');
        const oc = refs.get(folio);
        if (!oc) continue;
        const total = Math.round(Number(v.venta_total) || 0);
        datos.push({
          tipo, folio, fecha: String(v.venta_fecha_ingreso || '').slice(0, 10), neto: Math.round(Number(v.venta_neto) || Number(v.venta_total_exento) || 0), total,
          pagado: total > 0 && Math.round(Number(v.venta_total_pagado) || 0) >= total,
          anulada: String(v.venta_notacredito) === '1' || String(v.venta_anulada) === '1', ocReferida: oc,
        });
      }
      if ((r.data || []).length < 200 || page >= (Number(r['data-total-pages']) || 1)) break;
    }
  }
  cacheFacturas = { en: Date.now(), datos };
  return datos;
}

/** Baja el PDF de un DTE emitido. El link `dte_pdf` (app.obuma.cl) entregó el PDF sin sesión el 17-nov-2026 con facturas. */
export async function pdfDteObuma(tipoDte: number, folio: string): Promise<Buffer> {
  const { pdf } = await pdfYEstadoDte(tipoDte, folio);
  if (!pdf) throw new Error(`Obuma no entregó el PDF de la factura ${folio}.`);
  const res = await fetch(pdf, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  const buf = Buffer.from(await res.arrayBuffer());
  if (!res.ok || buf.subarray(0, 4).toString() !== '%PDF') throw new Error(`Obuma no dejó bajar el PDF de la factura ${folio} (puede pedir iniciar sesión).`);
  return buf;
}

let cacheRefsGuias: { en: number; datos: Array<{ folioGuia: string; tipo: string; folioRef: string; razon: string }> } | null = null;
/** Referencias de las guías 52 más recientes (ventas.listReferencias.json; el filtro tipo_dcto SÍ filtra, venta_id NO — probado 16-nov).
 *  Sirven para reconocer de qué licitación es una guía hecha a mano: 801 = OC de Mercado Público, razón «LICITACION ID<código>». */
export async function referenciasGuiasObuma(): Promise<Array<{ folioGuia: string; tipo: string; folioRef: string; razon: string }>> {
  if (cacheRefsGuias && Date.now() - cacheRefsGuias.en < 5 * 60_000) return cacheRefsGuias.datos;
  const r = await llamar<ObumaListado<any>>(BASE_V1, '/ventas.listReferencias.json', { tipo_dcto: 52, limit: 1000 });
  const datos = (r.data || []).filter(x => String(x.venta_tipo_dcto) === '52').map(x => ({
    folioGuia: String(x.venta_nro_dcto || ''), tipo: String(x.tipo_dcto_ref || ''), folioRef: String(x.folio_dcto_ref || '').trim(), razon: String(x.razon_ref || ''),
  }));
  cacheRefsGuias = { en: Date.now(), datos };
  return datos;
}

// ── Notas de venta (ventas tipo 4) — solo lectura. Las crea el equipo a mano en Obuma; de ellas salen las etiquetas de despacho. ──
export interface ObumaNotaVentaFila { id: string; folio: string; fecha: string; estado: string; neto: number; total: number; centroCostoId: string; anulada: boolean }
let cacheNotasVenta: { en: number; datos: ObumaNotaVentaFila[] } | null = null;
/** Todas las notas de venta de Obuma (más nuevas primero), cacheadas 5 min: el listado no filtra por centro de costo. Una llamada por cada 1.000 notas. */
export async function listarNotasVentaObuma(forzar = false): Promise<ObumaNotaVentaFila[]> {
  if (!forzar && cacheNotasVenta && Date.now() - cacheNotasVenta.en < 5 * 60_000) return cacheNotasVenta.datos;
  if (forzar) { detallesNotaVenta.clear(); pdfsNotaVenta.clear(); }
  const datos: ObumaNotaVentaFila[] = [];
  for (let page = 1; page <= 6; page++) {
    const r = await llamar<ObumaListado<any>>(BASE_V1, '/ventas.list.json', { tipo_dcto: 4, limit: 1000, page });
    const lote = (r.data || []).filter(v => String(v.venta_tipo_dcto) === '4');
    datos.push(...lote.map(v => ({
      id: String(v.venta_id), folio: String(v.venta_nro_dcto || ''), fecha: String(v.venta_fecha_ingreso || '').slice(0, 10), estado: String(v.venta_estado || ''),
      neto: Math.round(Number(v.venta_neto) || 0), total: Math.round(Number(v.venta_total) || 0), centroCostoId: String(v.venta_centro_costo ?? ''),
      anulada: String(v.venta_anulada) === '1' || String(v.venta_estado) === 'ANULADA',
    })));
    if ((r.data || []).length < 1000) break;
  }
  cacheNotasVenta = { en: Date.now(), datos };
  return datos;
}

export interface ObumaNotaVentaDetalle {
  id: string; folio: string; fecha: string; estado: string; neto: number; total: number; centroCostoId: string;
  cliente: { rut: string; razonSocial: string; direccion: string; comuna: string; contacto: string };
  observacion: string; bodega: string;
  lineas: { sku: string; nombre: string; cantidad: number; precio: number; subtotal: number }[];
  referencias: { tipo: string; folio: string; razon: string }[];
}
// PDF ORIGINAL de una nota de venta, el mismo de «Ver PDF» en Obuma (probado con la 990). La operación entrega enlaces que se abren sin
// sesión, así que el archivo se baja aquí y nunca se manda el enlace al navegador. Se recuerda 15 minutos por el tope diario («Actualizar» lo borra).
const pdfsNotaVenta = new Map<string, { en: number; pedido: Promise<Uint8Array> }>();
export function pdfOriginalNotaVentaObuma(id: string): Promise<Uint8Array> {
  const previo = pdfsNotaVenta.get(id);
  if (previo && Date.now() - previo.en < 15 * 60_000) return previo.pedido;
  const pedido = bajarPdfNotaVenta(id);
  if (pdfsNotaVenta.size > 60) pdfsNotaVenta.clear();
  pdfsNotaVenta.set(id, { en: Date.now(), pedido });
  pedido.catch(() => { pdfsNotaVenta.delete(id); });
  return pedido;
}
async function bajarPdfNotaVenta(id: string): Promise<Uint8Array> {
  if (!/^\d{1,12}$/.test(id)) throw new Error('Nota de venta inválida.');
  const r = await llamar<{ result?: { result_dte?: { dte_tipo?: string; dte_id_obuma?: string; dte_pdf?: string; dte_pdf_url?: string }[] } }>(BASE_V1, '/ventasConsultaDte.listPdfXml2.json', { id_dcto: id });
  const d = r.result?.result_dte?.find(x => String(x.dte_id_obuma) === id && String(x.dte_tipo) === '4');
  for (const enlace of [d?.dte_pdf, d?.dte_pdf_url]) {
    if (!enlace) continue;
    const u = new URL(enlace);
    if (u.protocol !== 'https:' || !/(^|\.)obuma\.cl$/.test(u.hostname)) continue;   // solo servidores de Obuma
    const res = await fetch(u, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) continue;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 4 && bytes.length < 15_000_000 && String.fromCharCode(...bytes.subarray(0, 4)) === '%PDF') return bytes;
  }
  throw new Error('Obuma no entregó el PDF de esta nota.');
}

// Cada miniatura pide el detalle de su nota y Obuma tiene tope diario por método: se recuerda 5 minutos («Actualizar» lo borra).
const detallesNotaVenta = new Map<string, { en: number; pedido: Promise<ObumaNotaVentaDetalle | null> }>();
/** Una nota con sus líneas (ventas.listOne). null si Obuma no la devuelve o no es una nota de venta. */
export function notaVentaObumaPorId(id: string): Promise<ObumaNotaVentaDetalle | null> {
  const previo = detallesNotaVenta.get(id);
  if (previo && Date.now() - previo.en < 5 * 60_000) return previo.pedido;
  const pedido = leerNotaVentaObuma(id);
  detallesNotaVenta.set(id, { en: Date.now(), pedido });
  pedido.then(n => { if (!n) detallesNotaVenta.delete(id); }, () => { detallesNotaVenta.delete(id); });
  return pedido;
}
async function leerNotaVentaObuma(id: string): Promise<ObumaNotaVentaDetalle | null> {
  if (!/^\d{1,12}$/.test(id)) return null;
  const r = await llamar<{ data?: any[] }>(BASE_V1, `/ventas.listOne.json/${id}`);
  const d = r.data?.[0];
  if (!d || String(d.doc_tipo) !== '4') return null;
  return {
    id: String(d.doc_id), folio: String(d.doc_folio || ''), fecha: String(d.doc_fecha_emision || ''), estado: '', neto: Math.round(Number(d.doc_total_neto) || 0), total: Math.round(Number(d.doc_total) || 0),
    centroCostoId: '', cliente: { rut: String(d.cliente_rut || ''), razonSocial: String(d.cliente_razon_social || '').trim(), direccion: String(d.cliente_direccion || ''), comuna: String(d.cliente_comuna || ''), contacto: String(d.cliente_contacto || '') },
    observacion: String(d.doc_observaciones || ''), bodega: String(d.doc_bodega || ''),
    lineas: (d.doc_detalle || []).map((l: any) => ({ sku: String(l.sku || ''), nombre: String(l.nombre || '').trim(), cantidad: Number(l.cantidad) || 0, precio: Number(l.precio) || 0, subtotal: Number(l.subtotal) || 0 })),
    referencias: (d.doc_detalle_referencia || []).map((x: any) => ({ tipo: String(x.ref_tipodcto || ''), folio: String(x.ref_folio || ''), razon: String(x.ref_razon || '') })),
  };
}
