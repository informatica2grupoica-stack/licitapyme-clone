// app/lib/compras-guia-despacho-obuma.ts
// Guía de despacho (DTE 52) en Obuma, armada con las líneas de una OC de Obuma (ya traen el SKU/producto del proveedor).
// Se crea con POST /ventasIntegracionExternas.create.json, venta_tipo_dcto = 52 (obuma.cl/ayuda/articulo/141, 13-nov-2026):
// Obuma pone el folio, la timbra y la manda al SII → es un documento tributario REAL. Siempre se ve un borrador antes,
// y la creación la confirma una persona en pantalla. Con OBUMA_SIMULAR=1 no se envía nada.
import pool from '@/app/lib/db';
import { clienteDeNegocio } from '@/app/lib/tenant';
import { ahoraChileSQL } from '@/app/lib/tz';
import { generarPdfGuia, leerXmlGuia } from '@/app/lib/compras-guia-pdf';
import {
  listarComprasOcItems, listarBodegasObuma, listarSucursalesObuma, listarRegionesComunasObuma, ultimasGuiasObuma,
  crearVentaIntegracionExterna, clientesObumaCompleto, centrosDeCostoCompleto, buscarCentroCostoPorLicitacion,
  guiasRecientesObuma, pdfYEstadoDte, referenciasGuiasObuma, folioProyectoPorLicitacion,
} from '@/app/lib/obuma';

// Precio de cada línea = precio de VENTA neto del costeo/acta (compras_producto.monto_unitario, el mismo que se manda al crear el SKU),
// NO el precio de compra de la OC (dueño, 13-nov-2026). Vínculo OC→producto del negocio: compras_sku.obuma_producto_id / código comercial.
export interface LineaGuia {
  productoIdObuma: string; sku: string | null; nombre: string; cantidad: number;
  precioCompraNeto: number;                    // referencia: lo que se paga al proveedor en la OC
  precioNeto: number | null;                   // precio de venta neto (costeo o escrito a mano); null = falta
  origenPrecio: 'costeo' | 'manual' | null;
  subtotalNeto: number;
}
export interface GuiaDespachoBorrador { folioOc: string; lineas: LineaGuia[]; totalNeto: number; faltanPrecios: number }

/** Lo que se escribe/corrige en el borrador. Todo viene prellenado; nada se inventa. */
export interface DatosGuia {
  clienteRut: string; clienteRazonSocial: string; clienteGiro: string; clienteDireccion: string;
  clienteComuna: string; clienteRegion: string; clienteEmail: string; clienteTelefono: string; clienteContacto: string;
  direccionDespacho: string;
  bodegaCodigo: string;
  tipoTraslado: number;        // 1 operación de venta … 7 devolución
  tipoDespacho: number;        // 1 por cuenta del cliente, 2 emisor a instalaciones del cliente, 3 emisor a otras instalaciones
  choferRut: string; choferNombre: string; patente: string;
  rebajarStock: boolean;
  observacion: string;
  // Referencia 801 (orden de compra) como en las guías hechas en Obuma: OC de Mercado Público + «LICITACION ID<código>».
  ocMpCodigo: string; ocMpFecha: string;   // fecha = envío de la OC (YYYY-MM-DD, hora Chile), como la ponen a mano
}

/** Fecha (YYYY-MM-DD) en hora de Chile de un instante ISO; '' si no hay. */
const fechaChile = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) : '';

/** Precio de venta neto por producto de Obuma, sacado del costeo del negocio. */
async function preciosVentaDelNegocio(negocioId: number): Promise<{ porId: Map<string, number>; porCodigo: Map<string, number> }> {
  const [rows] = await pool.query(
    `SELECT s.obuma_producto_id, s.obuma_codigo_comercial, p.monto_unitario
       FROM compras_sku s JOIN compras_producto p ON p.id = s.producto_id AND p.negocio_id = s.negocio_id
      WHERE s.negocio_id = ? AND p.monto_unitario > 0`,
    [negocioId],
  ) as any;
  const porId = new Map<string, number>(), porCodigo = new Map<string, number>();
  for (const r of rows as any[]) {
    const v = Math.round(Number(r.monto_unitario));
    if (r.obuma_producto_id) porId.set(String(r.obuma_producto_id), v);
    if (r.obuma_codigo_comercial) porCodigo.set(String(r.obuma_codigo_comercial), v);
  }
  return { porId, porCodigo };
}

/** Borrador de la guía: productos, SKU y cantidades de la OC de Obuma; precios de venta del costeo.
 *  `preciosManual` (por productoIdObuma) solo rellena las líneas que el costeo no trae: nunca pisa el precio del costeo. */
export async function armarGuiaDesdeOcObuma(negocioId: number, folioOc: string, preciosManual: Record<string, unknown> = {}): Promise<GuiaDespachoBorrador> {
  const folio = String(folioOc || '').trim();
  if (!folio) throw new Error('Falta el folio de la orden de compra.');
  const [r, ventas] = await Promise.all([listarComprasOcItems({ folio_dcto: folio, limit: 500 }), preciosVentaDelNegocio(negocioId)]);
  // folio_dcto podría no filtrar en esta cuenta (patrón ya visto en otros endpoints): se vuelve a filtrar acá.
  const items = (r.data || []).filter(i => String(i.compra_oc_folio) === folio);
  if (!items.length) throw new Error(`Obuma no devolvió ítems para la OC ${folio}.`);
  const lineas: LineaGuia[] = items.map(i => {
    const cantidad = Number(i.cantidad) || 0;
    const productoIdObuma = String(i.producto_id);
    const sku = i.codigo_comercial ? String(i.codigo_comercial) : null;   // en Obuma el SKU es `codigo_comercial` (OC 4054: 6027000230)
    const delCosteo = ventas.porId.get(productoIdObuma) ?? (sku ? ventas.porCodigo.get(sku) : undefined) ?? null;
    const manual = Math.round(Number(preciosManual[productoIdObuma]));
    const precioNeto = delCosteo ?? (manual > 0 ? manual : null);
    return {
      productoIdObuma, sku, nombre: String(i.producto_nombre || '').trim(), cantidad,
      precioCompraNeto: Math.round(Number(i.precio) || 0),
      precioNeto, origenPrecio: delCosteo != null ? 'costeo' : precioNeto != null ? 'manual' : null,
      subtotalNeto: precioNeto != null ? Math.round(cantidad * precioNeto) : 0,
    };
  });
  return {
    folioOc: folio, lineas,
    totalNeto: lineas.reduce((s, l) => s + l.subtotalNeto, 0),
    faltanPrecios: lineas.filter(l => l.precioNeto == null).length,
  };
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^(region|región)\s+(de\s+(la\s+|los\s+)?|del\s+)?/i, '').replace(/[^a-z0-9]+/g, ' ').trim();
const rutLimpio = (s: string) => String(s || '').replace(/[^0-9kK]/g, '').toUpperCase();

async function licitacionDelNegocio(negocioId: number): Promise<string | null> {
  const [rows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  return (rows as any[])[0]?.licitacion_codigo || null;
}

/** Datos sugeridos para el borrador: cliente = comprador de la OC de Mercado Público (lo mismo que va en la factura),
 *  bodega = la que usaron las últimas guías emitidas en Obuma. Lo que no se encuentra queda vacío para escribirlo. */
export async function datosSugeridosGuia(negocioId: number): Promise<{ datos: DatosGuia; bodegas: { codigo: string; nombre: string }[]; avisos: string[] }> {
  const avisos: string[] = [];
  const codigo = await licitacionDelNegocio(negocioId);
  const { ordenesDeLicitacion } = await import('@/app/lib/ordenes-compra');   // dinámico: evita ciclos de importación
  const ocMp = codigo ? (await ordenesDeLicitacion(codigo, null, await clienteDeNegocio(negocioId)).catch(() => [])).find(o => o.esNuestra && o.facturacion) : undefined;
  const f = ocMp?.facturacion;
  if (!f) avisos.push('No encontré la OC de Mercado Público de este negocio: escribe los datos del cliente.');

  const [bodegas, guias, clientes] = await Promise.all([
    listarBodegasObuma(), ultimasGuiasObuma(10).catch(() => []), f?.rut ? clientesObumaCompleto().catch(() => []) : Promise.resolve([]),
  ]);
  const activas = bodegas.filter(b => b.activa && b.codigo);
  const usada = guias.map(g => activas.find(b => b.id === g.bodegaId)).find(Boolean);
  // La OC de Mercado Público a veces no trae email/teléfono (2736-443-SE26): se completan con la ficha del cliente en Obuma, si existe.
  const cObuma = f?.rut ? clientes.find(c => rutLimpio(String(c.cliente_rut)) === rutLimpio(f.rut!)) : undefined;
  const deObuma = (k: string) => { const v = String(cObuma?.[k] ?? '').trim(); return v && v !== '0' && v !== '-' ? v : ''; };

  return {
    datos: {
      clienteRut: f?.rut || '', clienteRazonSocial: f?.razonSocial || '', clienteGiro: f?.giro || deObuma('cliente_giro_comercial'),
      clienteDireccion: f?.direccion || '', clienteComuna: f?.comuna || '', clienteRegion: f?.region || '',
      clienteEmail: f?.contactoMail || deObuma('cliente_email'),
      clienteTelefono: f?.contactoFono || deObuma('cliente_telefono') || deObuma('cliente_celular'),
      clienteContacto: f?.contactoNombre || deObuma('cliente_contacto'),
      direccionDespacho: f?.direccionDespacho || f?.direccion || '',
      bodegaCodigo: usada?.codigo || '',
      tipoTraslado: 1, tipoDespacho: 2,
      choferRut: '', choferNombre: '', patente: '',
      rebajarStock: false,
      observacion: '',
      ocMpCodigo: ocMp?.codigo || '', ocMpFecha: fechaChile(ocMp?.fechaEnvio ?? ocMp?.fechaCreacion),
    },
    bodegas: activas.map(b => ({ codigo: b.codigo, nombre: b.nombre })),
    avisos,
  };
}

/** JSON exacto que se manda a Obuma + lo que falta para poder mandarlo. */
export async function armarDocumentoGuia(negocioId: number, g: GuiaDespachoBorrador, d: DatosGuia): Promise<{ doc: Record<string, unknown>; faltan: string[]; clienteEnObuma: boolean }> {
  const faltan: string[] = [];
  if (g.faltanPrecios > 0) faltan.push(`${g.faltanPrecios} precio(s) de venta`);
  const req: Array<[keyof DatosGuia, string]> = [
    ['clienteRut', 'RUT del cliente'], ['clienteRazonSocial', 'razón social'], ['clienteGiro', 'giro'], ['clienteDireccion', 'dirección'],
    ['clienteEmail', 'email del cliente'], ['clienteTelefono', 'teléfono del cliente'], ['clienteContacto', 'contacto del cliente'],
    ['bodegaCodigo', 'bodega'], ['choferRut', 'RUT del chofer'], ['choferNombre', 'nombre del chofer'], ['patente', 'patente'],
  ];
  for (const [k, nombre] of req) if (!String(d[k] ?? '').trim()) faltan.push(nombre);
  if (d.ocMpCodigo.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(d.ocMpFecha.trim())) faltan.push('fecha de la OC de Mercado Público (AAAA-MM-DD)');

  const [{ regiones, comunas }, bodegas, sucursales, clientes] = await Promise.all([
    listarRegionesComunasObuma(), listarBodegasObuma(), listarSucursalesObuma(), clientesObumaCompleto().catch(() => []),
  ]);
  // Mercado Público dice «Región de la Araucanía»; Obuma puede decir «Araucania» o «La Araucania»: exacto primero, si no, contención.
  const rBus = sinTildes(d.clienteRegion);
  const region = regiones.find(r => sinTildes(r.nombre) === rBus)
    ?? (rBus.length > 3 ? regiones.find(r => { const n = sinTildes(r.nombre); return n.length > 3 && (rBus.includes(n) || n.includes(rBus)); }) : undefined);
  const candidatasComuna = comunas.filter(c => sinTildes(c.nombre) === sinTildes(d.clienteComuna));
  const comuna = candidatasComuna.find(c => !region || c.regionId === region.id) ?? candidatasComuna[0];
  if (!comuna) faltan.push(`comuna «${d.clienteComuna || 'vacía'}» (no está en el listado de Obuma)`);
  if (!region) faltan.push(`región «${d.clienteRegion || 'vacía'}» (no está en el listado de Obuma)`);
  const bodega = bodegas.find(b => b.codigo === d.bodegaCodigo);
  if (d.bodegaCodigo && !bodega) faltan.push(`bodega ${d.bodegaCodigo} (no existe en Obuma)`);
  const sucursal = bodega ? sucursales.find(s => s.id === bodega.sucursalId) : undefined;
  const clienteEnObuma = clientes.some(c => rutLimpio(String(c.cliente_rut)) === rutLimpio(d.clienteRut));

  const codigo = await licitacionDelNegocio(negocioId);
  const cc = codigo ? await buscarCentroCostoPorLicitacion(codigo).catch(() => null) : null;
  const ccCodigo = cc ? ((await centrosDeCostoCompleto().catch(() => [])).find(c => c.id === cc.id)?.codigo || '') : '';

  const neto = g.lineas.reduce((s, l) => s + l.subtotalNeto, 0);
  const iva = Math.round(neto * 0.19);
  const hoy = ahoraChileSQL().slice(0, 10);
  const doc: Record<string, unknown> = {
    venta_tipo_dcto: 52,
    venta_nro_dcto: '',
    venta_fecha: hoy,
    venta_fecha_vencimiento: hoy,
    ...(sucursal?.codigo ? { venta_sucursal: sucursal.codigo } : {}),
    venta_bodega: d.bodegaCodigo,
    ...(ccCodigo ? { venta_centro_costo: ccCodigo } : {}),
    venta_subtotal: String(neto),
    venta_exento: '0',
    venta_neto: String(neto),
    venta_iva: String(iva),
    venta_total: String(neto + iva),
    venta_total_pagado: 0,
    venta_total_por_pagar: 0,
    venta_guia_tipo_traslado: d.tipoTraslado,
    venta_guia_tipo_despacho: d.tipoDespacho,
    // Chofer y patente: no están en la doc del create; son los nombres con que Obuma los guarda (ventas.list.json de una guía real, 13-nov).
    venta_guia_rut_chofer: d.choferRut.trim(),
    venta_guia_nombre_chofer: d.choferNombre.trim(),
    venta_guia_patente: d.patente.trim().toUpperCase(),
    ...(d.direccionDespacho.trim() ? { venta_direccion_despacho: d.direccionDespacho.trim() } : {}),
    venta_rebajar_stock: d.rebajarStock ? 1 : 0,
    cliente_rut: d.clienteRut.trim(),
    cliente_razon_social: d.clienteRazonSocial.trim(),
    cliente_direccion: d.clienteDireccion.trim(),
    cliente_comuna: comuna?.id ?? '',
    cliente_region: region?.id ?? '',
    cliente_giro: d.clienteGiro.trim(),
    cliente_email: d.clienteEmail.trim(),
    cliente_telefono: d.clienteTelefono.trim(),
    cliente_contacto: d.clienteContacto.trim(),
    venta_observacion: [`Guía desde OC Obuma ${g.folioOc}`, d.observacion.trim()].filter(Boolean).join(' · '),
    // Mismo formato que las guías hechas a mano en Obuma (ventas.listReferencias.json de la 1913: 801 · 2736-443-SE26 · «LICITACION ID2736-44-LE26»).
    ...(d.ocMpCodigo.trim() ? {
      venta_referencias: [{
        tipo_dcto_ref: '801', folio_dcto_ref: d.ocMpCodigo.trim(), fecha_dcto_ref: d.ocMpFecha.trim(),
        razon_ref: codigo ? `LICITACION ID${codigo}` : '',
      }],
    } : {}),
    venta_detalle: g.lineas.map(l => ({
      producto_nombre: l.nombre,
      codigo_comercial: l.sku ?? '',
      cantidad: String(l.cantidad),
      producto_precio: String(l.precioNeto ?? 0),
      descuento: '0',
      descuento_monto: '0',
      subtotal: String(l.subtotalNeto),
      producto_exento: '0',
    })),
  };
  return { doc, faltan, clienteEnObuma };
}

/** Envía la guía a Obuma (documento tributario real). Con OBUMA_SIMULAR=1 solo lo deja en el log. */
export async function crearGuiaDespachoObuma(doc: Record<string, unknown>, permitirRepetida: boolean): Promise<{ simulada: boolean; folio: string | null; pdf: string | null; detalle: string }> {
  if (process.env.OBUMA_SIMULAR === '1') {
    console.warn('[obuma][SIMULADO] ventasIntegracionExternas.create guía 52', JSON.stringify(doc).slice(0, 1500));
    return { simulada: true, folio: `SIM-GUIA-${Date.now() % 100000}`, pdf: null, detalle: 'Simulación: no se envió nada a Obuma.' };
  }
  // Freno al doble clic / doble envío: una guía de hoy con el mismo neto ya emitida en Obuma.
  if (!permitirRepetida) {
    const hoy = String(doc.venta_fecha);
    const repetida = (await ultimasGuiasObuma(20).catch(() => [])).find(x => x.fechaIngreso.startsWith(hoy) && x.neto === Number(doc.venta_neto));
    if (repetida) throw new Error(`REPETIDA: hoy ya se emitió la guía ${repetida.folio} con el mismo neto. Revísala en Obuma antes de crear otra.`);
  }
  try {
    const r = await crearVentaIntegracionExterna(doc);
    return { simulada: false, ...r };
  } catch (e: any) {
    // mensajeSeguro oculta textos de más de 300 caracteres: se recorta para que el equipo vea la causa real (ej. «112 Error no hay CAF»).
    console.error('[obuma][guía 52] falló:', String(e?.message || e).slice(0, 1500));
    throw new Error(`Obuma rechazó la guía: ${String(e?.message || e).replace(/^Obuma\s+\S+:\s*/, '')}`.slice(0, 280));
  }
}

export interface GuiaDelNegocio {
  folio: string; fecha: string; neto: number; total: number; anulada: boolean; facturada: boolean;
  pdf: string | null; xml: string | null; pdfPideSesion: boolean; entregadoSii: boolean; aceptadoSii: boolean; enviadoReceptor: boolean; aceptadoReceptor: boolean;
  centroNombre: string | null; delProyecto: boolean;   // centro de costo con que está cargada y si es el del proyecto de la licitación
  esVenta: boolean;   // false = $0 o traslado que no es venta: se muestra, pero no se enlaza a la entrega (guía 1918, de otro proyecto)
}

/** Respaldo cuando el centro de costo no trae el código de la licitación (readjudicada: 2827-72-LP26 quedó en el centro «…Readjudicada en Id
 *  2827-72-R126»): el centro donde están sus OC de compra, solo si todas están en uno mismo. Solo para mostrar, no para buscar guías. */
async function centroDeSusOc(codigo: string): Promise<string | null> {
  const [rows] = await pool.query(
    `SELECT DISTINCT centro_costo FROM obuma_compras WHERE licitacion_codigo = ? AND COALESCE(estado, '') <> 'ANULADA' AND COALESCE(centro_costo, '') NOT IN ('', '0')`, [codigo]) as any;
  return (rows as any[]).length === 1 ? String((rows as any[])[0].centro_costo) : null;
}

/** Número de proyecto (PR) y centro de costo de Obuma de la licitación del negocio. */
export async function proyectoDelNegocio(negocioId: number): Promise<{ folio: string | null; centro: string | null }> {
  const codigo = await licitacionDelNegocio(negocioId);
  const cc = codigo ? await buscarCentroCostoPorLicitacion(codigo).catch(() => null) : null;
  const idCc = cc?.id ?? (codigo ? await centroDeSusOc(codigo) : null);
  const ccFull = idCc ? (await centrosDeCostoCompleto().catch(() => [])).find(c => c.id === idCc) : undefined;
  return { folio: codigo ? await folioProyectoPorLicitacion(codigo, ccFull?.relProyectoId).catch(() => null) : null, centro: ccFull?.codigo || null };
}

/** Guías 52 emitidas en Obuma para este negocio (desde LICITANK o a mano), con PDF y estado ante el SII.
 *  Se reconocen por el centro de costo de la licitación, o porque la observación nombra la licitación o una OC de Obuma del negocio. */
export async function guiasDelNegocio(negocioId: number): Promise<GuiaDelNegocio[]> {
  const propias = (await guiasPropiasDelNegocio(negocioId)).slice(0, 15);
  // 2 consultas por guía (cupo diario de 1.500 por endpoint): se limita a las 15 más recientes.
  return Promise.all(propias.map(async g => ({
    folio: g.folio, fecha: g.fecha, neto: g.neto, total: g.total, anulada: g.anulada, facturada: g.facturada,
    centroNombre: g.centroNombre, delProyecto: g.delProyecto, esVenta: g.esVenta,
    ...(await pdfYEstadoDte(52, g.folio).catch(() => ({ pdf: null, xml: null, pdfPideSesion: false, entregadoSii: false, aceptadoSii: false, enviadoReceptor: false, aceptadoReceptor: false }))),
  })));
}

/** PDF propio (copia de consulta) de una guía del negocio, desde su XML público. Solo guías que se reconocen como de este negocio. */
export async function pdfGuiaDelNegocio(negocioId: number, folio: string): Promise<{ pdf: Uint8Array; folio: string }> {
  const n = String(folio).trim();
  // Primero el XML guardado en LICITANK: abrir una guía ya traída no gasta consultas a Obuma.
  await asegurarTablasGuias();
  const [rows] = await pool.query('SELECT xml FROM compras_guia_obuma_xml WHERE negocio_id = ? AND folio = ? LIMIT 1', [negocioId, n]) as any;
  let texto: string | null = (rows as any[])[0]?.xml ?? null;
  if (!texto) {
    const g = (await guiasPropiasDelNegocio(negocioId)).find(x => x.folio === n);
    if (!g) throw new Error(`La guía ${folio} no aparece entre las guías de este negocio en Obuma.`);
    texto = await guardarXmlGuia(negocioId, n, (await pdfYEstadoDte(52, n)).xml);
  }
  // Logo: el mismo del PDF de OC de Obuma (Inversiones Claro es la única empresa con Obuma; ver negocioEsDeClaro).
  return { pdf: await generarPdfGuia(leerXmlGuia(texto), { logo: 'oc-obuma/logo.png' }), folio: n };
}

// ── Guías guardadas (dueño, 27-nov-2026: lo ya traído no se vuelve a consultar a Obuma). SQL en docs/migration-212-guias-obuma-guardadas.sql.
let tablasGuiasListas = false;
async function asegurarTablasGuias() {
  if (tablasGuiasListas) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_guia_obuma_lista (
    negocio_id INT NOT NULL PRIMARY KEY, datos_json LONGTEXT NOT NULL, consultado_at DATETIME NOT NULL) DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_guia_obuma_xml (
    negocio_id INT NOT NULL, folio VARCHAR(40) NOT NULL, xml MEDIUMTEXT NOT NULL, PRIMARY KEY (negocio_id, folio)) DEFAULT CHARSET=utf8mb4`);
  tablasGuiasListas = true;
}

/** Baja el XML público de la guía, comprueba que sea de ese folio y lo guarda. */
async function guardarXmlGuia(negocioId: number, folio: string, enlace: string | null): Promise<string> {
  const u = enlace ? new URL(enlace) : null;
  // Solo el XML público del almacenamiento de Obuma (S3): nunca se sigue otro enlace.
  if (!u || u.protocol !== 'https:' || !u.hostname.endsWith('.amazonaws.com')) throw new Error(`Obuma no entregó el XML de la guía ${folio}.`);
  const r = await fetch(u, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`No se pudo descargar el XML de la guía ${folio}.`);
  const texto = Buffer.from(await r.arrayBuffer()).toString('latin1');   // los DTE del SII vienen en ISO-8859-1
  if (leerXmlGuia(texto).folio !== folio) throw new Error(`El XML descargado no corresponde a la guía ${folio}.`);
  await pool.query('REPLACE INTO compras_guia_obuma_xml (negocio_id, folio, xml) VALUES (?,?,?)', [negocioId, folio, texto]);
  return texto;
}

export interface GuiasGuardadas { guias: GuiaDelNegocio[]; proyecto: { folio: string | null; centro: string | null }; consultadoAt: string }

/** Las guías del negocio desde LICITANK. Solo consulta Obuma con `actualizar` (botones «Extraer» / «Actualizar desde Obuma»);
 *  sin eso devuelve lo guardado, o null si todavía nadie las extrajo. */
export async function guiasGuardadasDelNegocio(negocioId: number, actualizar = false): Promise<GuiasGuardadas | null> {
  await asegurarTablasGuias();
  if (!actualizar) {
    const [rows] = await pool.query(
      `SELECT datos_json, DATE_FORMAT(consultado_at, '%Y-%m-%d %H:%i') AS consultado FROM compras_guia_obuma_lista WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
    const r = (rows as any[])[0];
    return r ? conFechaEmision(negocioId, { ...JSON.parse(r.datos_json), consultadoAt: r.consultado }) : null;
  }
  // Si Obuma falla, esto lanza y NO se guarda nada: una lista incompleta quedaría pegada.
  const guias = await guiasDelNegocio(negocioId);
  const datos = { guias, proyecto: await proyectoDelNegocio(negocioId) };
  await Promise.all(guias.filter(g => g.xml).map(g => guardarXmlGuia(negocioId, g.folio, g.xml)
    .catch(e => console.warn('[guias-obuma] XML no guardado:', String(e).slice(0, 160)))));
  const ahora = ahoraChileSQL();
  await pool.query('REPLACE INTO compras_guia_obuma_lista (negocio_id, datos_json, consultado_at) VALUES (?,?,?)', [negocioId, JSON.stringify(datos), ahora]);
  return conFechaEmision(negocioId, { ...datos, consultadoAt: ahora.slice(0, 16) });
}

/** La fecha que se muestra es la de EMISIÓN del documento (FchEmis del XML), no la de ingreso en Obuma (1914: ingreso 16-11, emitida 26-10).
 *  Sin XML guardado queda la del listado. */
async function conFechaEmision(negocioId: number, g: GuiasGuardadas): Promise<GuiasGuardadas> {
  const [rows] = await pool.query('SELECT folio, xml FROM compras_guia_obuma_xml WHERE negocio_id = ?', [negocioId]) as any;
  const fechas = new Map<string, string>((rows as any[]).map(r => [String(r.folio), leerXmlGuia(r.xml).fecha]));
  return { ...g, guias: g.guias.map(x => ({ ...x, fecha: fechas.get(x.folio) || x.fecha })) };
}

/** Guías 52 recientes que se reconocen como de este negocio (sin consultar PDF ni estado). */
async function guiasPropiasDelNegocio(negocioId: number) {
  const codigo = await licitacionDelNegocio(negocioId);
  if (!codigo) return [];
  const { ordenesDeLicitacion } = await import('@/app/lib/ordenes-compra');   // dinámico: evita ciclos de importación
  const [cc, centros, guias, refs, ocsMp, [ocRows]] = await Promise.all([
    buscarCentroCostoPorLicitacion(codigo),
    centrosDeCostoCompleto(),
    guiasRecientesObuma(),
    referenciasGuiasObuma(),
    clienteDeNegocio(negocioId).then(c => ordenesDeLicitacion(codigo, null, c)),
    pool.query(`SELECT obuma_folio FROM compras_orden_compra_obuma WHERE negocio_id = ? AND obuma_folio IS NOT NULL`, [negocioId]) as any,
  ]);
  const ccFull = cc ? centros.find(c => c.id === cc.id) : undefined;
  const marcasCc = new Set([ccFull?.codigo, cc?.id, cc?.nombre].filter((x): x is string => !!x && x !== '0'));
  const folios = (ocRows as any[]).map(r => String(r.obuma_folio));
  const esc = codigo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const reCodigo = new RegExp(`(?<![0-9-])${esc}(?![0-9A-Za-z-])`, 'i');
  // Guías hechas a mano en Obuma (ej. 1913 de 2736-44-LE26 con centro de costo «TECNOMAQ»): se reconocen por su referencia
  // 801 = OC de Mercado Público de este negocio, o por la razón «LICITACION ID<código>».
  const codigosOcMp = new Set(ocsMp.filter(o => o.esNuestra).map(o => o.codigo.toUpperCase()));
  const foliosPorReferencia = new Set(refs.filter(r => codigosOcMp.has(r.folioRef.toUpperCase()) || reCodigo.test(r.razon)).map(r => r.folioGuia));
  const esDelNegocio = (g: { folio: string; centroCosto: string; observacion: string }) =>
    marcasCc.has(g.centroCosto.trim())
    || foliosPorReferencia.has(g.folio)
    || reCodigo.test(g.observacion)
    || folios.some(f => new RegExp(`OC Obuma ${f}(?!\\d)`).test(g.observacion));
  const idPorOc = cc ? null : await centroDeSusOc(codigo);
  const ccPorOc = idPorOc ? centros.find(x => x.id === idPorOc) : undefined;
  const marcasProyecto = new Set([...marcasCc, ...[ccPorOc?.codigo, ccPorOc?.id, ccPorOc?.nombre].filter((x): x is string => !!x && x !== '0')]);
  return guias.filter(esDelNegocio).map(g => {
    const marca = g.centroCosto.trim();
    const c = marca && marca !== '0' ? centros.find(x => [x.id, x.codigo, x.nombre].includes(marca)) : undefined;
    return {
      ...g, delProyecto: marcasProyecto.has(marca), centroNombre: c?.nombre || (marca && marca !== '0' ? marca : null),
      esVenta: g.neto > 0 && ['', '0', '1'].includes(g.tipoTraslado),
    };
  // Fuera del centro del proyecto y sin ser venta = no es de esta licitación aunque traiga su referencia (1918, de Mañihuales).
  }).filter(g => g.delProyecto || g.esVenta);
}

// Obuma de Grupo ICA funciona solo con Inversiones Claro (dueño, 13-nov-2026): las guías se ofrecen únicamente en sus negocios.
const RUT_CLARO = '769026592';
export async function negocioEsDeClaro(negocioId: number): Promise<boolean> {
  const [rows] = await pool.query(`SELECT e.rut FROM negocios n JOIN empresas e ON e.id = n.empresa_id WHERE n.id = ? LIMIT 1`, [negocioId]) as any;
  return String((rows as any[])[0]?.rut || '').replace(/[^0-9kK]/g, '').toUpperCase() === RUT_CLARO;
}

/** OC del negocio con folio de Obuma (las que sirven de base para una guía). */
export async function ocsParaGuia(negocioId: number): Promise<{ folio: string; proveedor: string; total: number; lineas: number }[]> {
  const { ordenesCompraParaVista } = await import('@/app/lib/compras-oc-obuma');   // dinámico: evita ciclos de importación
  const ocs = await ordenesCompraParaVista(negocioId);
  return ocs.filter(o => o.folio).map(o => ({ folio: String(o.folio), proveedor: o.proveedorNombre, total: o.total, lineas: o.items.length }));
}
