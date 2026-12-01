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
  guiasRecientesObuma, pdfYEstadoDte, referenciasGuiasObuma, folioProyectoPorLicitacion, olvidarCacheGuias,
} from '@/app/lib/obuma';
import { controlarGuia, aplicarCantidades, idExternoGuia, guiasNuevasDesdeElBorrador, type ControlGuia, type GuiaExistente } from '@/app/lib/compras-guia-control-core';

// Precio de cada línea = precio de VENTA neto del costeo/acta (compras_producto.monto_unitario, el mismo que se manda al crear el SKU),
// NO el precio de compra de la OC (dueño, 13-nov-2026). Vínculo OC→producto del negocio: compras_sku.obuma_producto_id / código comercial.
export interface LineaGuia {
  clave: string;                               // identifica la línea de la OC (para cambiar su cantidad o quitarla)
  cantidadOc?: number;                         // cantidad de la OC; `cantidad` es la que va en la guía
  productoIdObuma: string; sku: string | null; nombre: string; cantidad: number;
  precioCompraNeto: number;                    // referencia: lo que se paga al proveedor en la OC
  precioNeto: number | null;                   // precio de venta neto (costeo o escrito a mano); null = falta
  origenPrecio: 'costeo' | 'manual' | null;
  subtotalNeto: number;
}
export interface GuiaDespachoBorrador { folioOc: string; lineas: LineaGuia[]; quitadas: LineaGuia[]; erroresCantidad: string[]; totalNeto: number; faltanPrecios: number }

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
export async function armarGuiaDesdeOcObuma(negocioId: number, folioOc: string, preciosManual: Record<string, unknown> = {}, cantidades: Record<string, unknown> = {}): Promise<GuiaDespachoBorrador> {
  const folio = String(folioOc || '').trim();
  if (!folio) throw new Error('Falta el folio de la orden de compra.');
  const [r, ventas] = await Promise.all([listarComprasOcItems({ folio_dcto: folio, limit: 500 }), preciosVentaDelNegocio(negocioId)]);
  // folio_dcto podría no filtrar en esta cuenta (patrón ya visto en otros endpoints): se vuelve a filtrar acá.
  const items = (r.data || []).filter(i => String(i.compra_oc_folio) === folio);
  if (!items.length) throw new Error(`Obuma no devolvió ítems para la OC ${folio}.`);
  const deLaOc: LineaGuia[] = items.map((i, n) => {
    const cantidad = Number(i.cantidad) || 0;
    const productoIdObuma = String(i.producto_id);
    const sku = i.codigo_comercial ? String(i.codigo_comercial) : null;   // en Obuma el SKU es `codigo_comercial` (OC 4054: 6027000230)
    const delCosteo = ventas.porId.get(productoIdObuma) ?? (sku ? ventas.porCodigo.get(sku) : undefined) ?? null;
    const manual = Math.round(Number(preciosManual[productoIdObuma]));
    const precioNeto = delCosteo ?? (manual > 0 ? manual : null);
    return {
      clave: String((i as { cod_id?: unknown }).cod_id || `${productoIdObuma}-${n}`), productoIdObuma, sku, nombre: String(i.producto_nombre || '').trim(), cantidad,
      precioCompraNeto: Math.round(Number(i.precio) || 0),
      precioNeto, origenPrecio: delCosteo != null ? 'costeo' : precioNeto != null ? 'manual' : null,
      subtotalNeto: precioNeto != null ? Math.round(cantidad * precioNeto) : 0,
    };
  });
  const cambios = aplicarCantidades(deLaOc, cantidades);
  const lineas = cambios.incluidas.map(l => ({ ...l, subtotalNeto: l.precioNeto != null ? Math.round(l.cantidad * l.precioNeto) : 0 }));
  return {
    folioOc: folio, lineas, quitadas: cambios.quitadas, erroresCantidad: cambios.errores,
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
  const faltan: string[] = [...g.erroresCantidad];
  if (g.faltanPrecios > 0) faltan.push(`${g.faltanPrecios} precio(s) de venta`);
  const req: Array<[keyof DatosGuia, string]> = [
    ['clienteRut', 'RUT del cliente'], ['clienteRazonSocial', 'razón social'], ['clienteGiro', 'giro'], ['clienteDireccion', 'dirección'],
    ['clienteEmail', 'email del cliente'], ['clienteTelefono', 'teléfono del cliente'], ['clienteContacto', 'contacto del cliente'],
    ['bodegaCodigo', 'bodega'],
  ];   // Chofer y patente son OPCIONALES (dueño, 30-nov-2026): 30 de las últimas 100 guías reales, aceptadas por el SII, van sin ninguno.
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
    // Solo se mandan si se escriben.
    ...(d.choferRut.trim() ? { venta_guia_rut_chofer: d.choferRut.trim() } : {}),
    ...(d.choferNombre.trim() ? { venta_guia_nombre_chofer: d.choferNombre.trim() } : {}),
    ...(d.patente.trim() ? { venta_guia_patente: d.patente.trim().toUpperCase() } : {}),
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

/** Consulta AHORA en Obuma las guías del negocio y compara con la que se quiere crear. Si Obuma no responde, lanza: sin esa lista no se envía. */
export async function revisarDuplicados(negocioId: number, guia: GuiaDespachoBorrador, tipoTraslado: number): Promise<ControlGuia & { emitidas: number }> {
  olvidarCacheGuias();
  const todas = await guiasPropiasDelNegocio(negocioId);
  const vigentes = todas.filter(g => !g.anulada && g.esVenta);
  const existentes: GuiaExistente[] = await Promise.all(vigentes.slice(0, 15).map(async g => ({
    folio: g.folio, fecha: g.fecha, neto: g.neto, lineas: await lineasDeGuia(negocioId, g.folio),
  })));
  // Más de 15 no se leen en detalle: quedan sin líneas y bloquean (mejor que dar por bueno lo que no se miró).
  for (const g of vigentes.slice(15)) existentes.push({ folio: g.folio, fecha: g.fecha, neto: g.neto, lineas: null });
  const [rows] = await pool.query(
    `SELECT ca.oc_total_neto, o.items_json FROM compras_asignacion ca
       LEFT JOIN obuma_compras o ON o.licitacion_codigo = ca.licitacion_codigo AND COALESCE(o.estado, '') <> 'ANULADA'
      WHERE ca.negocio_id = ?`, [negocioId]) as any;
  const compradoPorCodigo: Record<string, number> = {};
  for (const r of rows as any[]) {
    let items: any[] = [];
    try { items = JSON.parse(r.items_json || '[]'); } catch { /* OC sin líneas legibles */ }
    for (const i of items) if (i.codigo_comercial) compradoPorCodigo[String(i.codigo_comercial)] = (compradoPorCodigo[String(i.codigo_comercial)] || 0) + (Number(i.cantidad) || 0);
  }
  const control = controlarGuia({
    existentes, compradoPorCodigo, ocClienteNeto: Number((rows as any[])[0]?.oc_total_neto) || null,
    nueva: { neto: guia.totalNeto, esVenta: tipoTraslado === 1, lineas: guia.lineas.map(l => ({ codigo: l.sku, nombre: l.nombre, cantidad: l.cantidad })) },
  });
  return { ...control, emitidas: todas.length };
}

/** Líneas de una guía ya emitida, desde su XML (primero el guardado). null = no se pudo leer. */
async function lineasDeGuia(negocioId: number, folio: string) {
  try {
    await asegurarTablasGuias();
    const [rows] = await pool.query('SELECT xml FROM compras_guia_obuma_xml WHERE negocio_id = ? AND folio = ? LIMIT 1', [negocioId, folio]) as any;
    const xml: string = (rows as any[])[0]?.xml ?? await guardarXmlGuia(negocioId, folio, (await pdfYEstadoDte(52, folio)).xml);
    return leerXmlGuia(xml).detalle.map(d => ({ codigo: d.codigo || null, nombre: d.nombre, cantidad: Number(d.cantidad) || 0 }));
  } catch (e) {
    console.warn(`[guia-control] no se pudo leer la guía ${folio}:`, String(e).slice(0, 160));
    return null;
  }
}

// Intentos de envío: si uno quedó sin confirmación (corte, demora), no se puede reintentar sin que alguien revise Obuma.
async function asegurarTablaIntentos() {
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_guia_obuma_intento (
    id INT AUTO_INCREMENT PRIMARY KEY, negocio_id INT NOT NULL, external_id VARCHAR(80) NOT NULL, neto BIGINT NOT NULL,
    estado VARCHAR(20) NOT NULL, folio VARCHAR(40) NULL, usuario_id INT NULL, creado_at DATETIME NOT NULL,
    KEY (negocio_id, estado)) DEFAULT CHARSET=utf8mb4`);
}

export interface OpcionesEnvioGuia {
  negocioId: number; guia: GuiaDespachoBorrador; tipoTraslado: number; usuarioId: number;
  /** Folios de guías que la persona vio en el borrador al confirmar. */
  guiasVistas: string[];
  /** Marcó «revisé en Obuma que el intento anterior no creó la guía». */
  revisadoEnObuma: boolean;
}

/** Envía la guía a Obuma (documento tributario real). Con OBUMA_SIMULAR=1 no se envía ni se anota nada.
 *  Orden: un envío a la vez por negocio → intento anterior sin resolver → guías en Obuma AHORA → anotar intento → enviar. Nunca reintenta solo. */
export async function crearGuiaDespachoObuma(doc: Record<string, unknown>, o: OpcionesEnvioGuia): Promise<{ simulada: boolean; folio: string | null; pdf: string | null; detalle: string }> {
  const cx = await pool.getConnection();
  const candado = `guia-obuma-${o.negocioId}`;
  try {
    const [[l]] = await cx.query('SELECT GET_LOCK(?, 0) AS ok', [candado]) as any;
    if (Number(l?.ok) !== 1) throw new Error('BLOQUEADA: ya hay un envío de guía en curso para este negocio. Espera y revisa en Obuma.');

    const simular = process.env.OBUMA_SIMULAR === '1';
    if (!simular) {
      await asegurarTablaIntentos();
      const [pend] = await pool.query(`SELECT external_id FROM compras_guia_obuma_intento WHERE negocio_id = ? AND estado IN ('ENVIANDO','SIN_CONFIRMAR') LIMIT 1`, [o.negocioId]) as any;
      if ((pend as any[]).length) {
        if (!o.revisadoEnObuma) throw new Error('SIN_CONFIRMAR: hay un envío anterior que quedó sin respuesta. Busca en Obuma si la guía se creó antes de volver a enviar.');
        await pool.query(`UPDATE compras_guia_obuma_intento SET estado = 'REVISADO' WHERE negocio_id = ? AND estado IN ('ENVIANDO','SIN_CONFIRMAR')`, [o.negocioId]);
      }
    }

    let control: Awaited<ReturnType<typeof revisarDuplicados>>;
    try { control = await revisarDuplicados(o.negocioId, o.guia, o.tipoTraslado); }
    catch (e) { console.error('[guia-control] no se pudo consultar Obuma:', String(e).slice(0, 300)); throw new Error('BLOQUEADA: no se pudo consultar en Obuma las guías de esta licitación. Sin esa revisión no se envía.'); }
    if (control.bloqueos.length) throw new Error(`BLOQUEADA: ${control.bloqueos.join(' ')}`);
    const nuevas = guiasNuevasDesdeElBorrador(o.guiasVistas, control.existentes.map(g => g.folio));
    if (nuevas.length) throw new Error(`BLOQUEADA: apareció en Obuma la guía ${nuevas.join(', ')} que no estaba en tu borrador. Actualiza el borrador y revísala.`);

    const externalId = idExternoGuia(o.negocioId, o.guia.folioOc, control.emitidas);
    // venta_external_id_validar está en la documentación de Obuma (rechaza repetidos); con guías 52 no está probado.
    const envio = { ...doc, venta_external_id: externalId, venta_external_id_validar: 1 };
    if (simular) {
      console.warn('[obuma][SIMULADO] ventasIntegracionExternas.create guía 52', JSON.stringify(envio).slice(0, 1500));
      return { simulada: true, folio: `SIM-GUIA-${Date.now() % 100000}`, pdf: null, detalle: 'Simulación: no se envió nada a Obuma.' };
    }
    const [ins] = await pool.query(
      `INSERT INTO compras_guia_obuma_intento (negocio_id, external_id, neto, estado, usuario_id, creado_at) VALUES (?,?,?,'ENVIANDO',?,?)`,
      [o.negocioId, externalId, o.guia.totalNeto, o.usuarioId, ahoraChileSQL()]) as any;
    const anotar = (estado: string, folio: string | null = null) =>
      pool.query('UPDATE compras_guia_obuma_intento SET estado = ?, folio = ? WHERE id = ?', [estado, folio, ins.insertId]);
    try {
      const r = await crearVentaIntegracionExterna(envio);
      await anotar(r.folio ? 'CREADA' : 'SIN_CONFIRMAR', r.folio);
      return { simulada: false, ...r };
    } catch (e: any) {
      const causa = String(e?.message || e);
      // Solo si Obuma devolvió sus errores se sabe que NO la creó; un corte o una respuesta rara pueden haberla creado.
      const rechazo = causa.startsWith('Obuma: ');
      await anotar(rechazo ? 'RECHAZADA' : 'SIN_CONFIRMAR');
      console.error('[obuma][guía 52] falló:', causa.slice(0, 1500));
      // mensajeSeguro oculta textos de más de 300 caracteres: se recorta para que el equipo vea la causa real (ej. «112 Error no hay CAF»).
      throw new Error(`${rechazo ? 'Obuma rechazó la guía' : 'SIN_CONFIRMAR: no se sabe si Obuma creó la guía, revísalo en Obuma antes de reintentar'}: ${causa.replace(/^Obuma(\s+\S+)?:\s*/, '')}`.slice(0, 280));
    }
  } finally {
    await cx.query('SELECT RELEASE_LOCK(?)', [candado]).catch(() => {});
    cx.release();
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
  return Promise.all(propias.map(async g => ({ ...datosDeListado(g), ...(await detalleDte(g.folio)) })));
}

type GuiaPropia = Awaited<ReturnType<typeof guiasPropiasDelNegocio>>[number];
const datosDeListado = (g: GuiaPropia) => ({
  folio: g.folio, fecha: g.fecha, neto: g.neto, total: g.total, anulada: g.anulada, facturada: g.facturada,
  centroNombre: g.centroNombre, delProyecto: g.delProyecto, esVenta: g.esVenta,
});
const detalleDte = (folio: string) => pdfYEstadoDte(52, folio)
  .catch(() => ({ pdf: null, xml: null, pdfPideSesion: false, entregadoSii: false, aceptadoSii: false, enviadoReceptor: false, aceptadoReceptor: false }));

/** Suma a la lista guardada del negocio lo nuevo o cambiado (la usan la revisión automática y la asignación a mano).
 *  PDF y estado SII se piden solo para guías nuevas, sin XML, que cambiaron de anulada, o de la última semana que el SII aún no acepta.
 *  Nunca saca una guía guardada porque esta vez no se reconoció (Obuma puede responder a medias); solo salen las que una persona
 *  quitó o movió a otro negocio. `cupo` limita las guías consultadas en una pasada; si no alcanza, no se escribe nada. */
export async function sumarGuiasAlNegocio(negocioId: number, propias: GuiaPropia[], cupo: { quedan: number }): Promise<{ nuevas: string[]; pendiente: boolean }> {
  await asegurarTablasGuias();
  const [rows] = await pool.query('SELECT datos_json FROM compras_guia_obuma_lista WHERE negocio_id = ? LIMIT 1', [negocioId]) as any;
  const guardado: Omit<GuiasGuardadas, 'consultadoAt'> | null = (rows as any[])[0] ? JSON.parse((rows as any[])[0].datos_json) : null;
  const ajustes = await leerAjustesGuias();
  const antes = new Map((guardado?.guias ?? []).map(g => [g.folio, g]));
  const haceUnaSemana = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const lista = propias.slice(0, 15).map(g => {
    const previa = antes.get(g.folio);
    const sirve = !!previa?.xml && previa.anulada === g.anulada && (previa.anulada || previa.aceptadoSii || g.fecha < haceUnaSemana);
    return { g, previa, sirve };
  });
  const porConsultar = lista.filter(x => !x.sirve).length;
  if (porConsultar > cupo.quedan) return { nuevas: [], pendiente: true };
  cupo.quedan -= porConsultar;
  const frescas: GuiaDelNegocio[] = [];
  for (const { g, previa, sirve } of lista) {   // en serie: no se atropella a Obuma
    if (sirve) { frescas.push({ ...previa!, ...datosDeListado(g) }); continue; }
    const detalle = await detalleDte(g.folio);
    // Si esta consulta falló y ya había XML, se conserva lo guardado.
    frescas.push(previa?.xml && !detalle.xml ? { ...previa, ...datosDeListado(g) } : { ...datosDeListado(g), ...detalle });
  }
  const traidas = new Set(frescas.map(g => g.folio));
  const conservadas = (guardado?.guias ?? []).filter(g => !traidas.has(g.folio) && !fueSacada(ajustes, g.folio, negocioId));
  const guias = [...frescas, ...conservadas].sort((a, b) => Number(b.folio) - Number(a.folio)).slice(0, 15);
  if (!guias.length || JSON.stringify(guias) === JSON.stringify(guardado?.guias)) return { nuevas: [], pendiente: false };
  for (const g of guias) if (g.xml && (!antes.get(g.folio)?.xml || antes.get(g.folio)!.anulada !== g.anulada)) {
    await guardarXmlGuia(negocioId, g.folio, g.xml).catch(e => console.warn('[guias-obuma] XML no guardado:', String(e).slice(0, 160)));
  }
  const proyecto = guardado?.proyecto ?? await proyectoDelNegocio(negocioId);
  await pool.query('REPLACE INTO compras_guia_obuma_lista (negocio_id, datos_json, consultado_at) VALUES (?,?,?)', [negocioId, JSON.stringify({ guias, proyecto }), ahoraChileSQL()]);
  return { nuevas: guias.filter(g => !antes.has(g.folio)).map(g => g.folio), pendiente: false };
}

// ── Correcciones a mano (dueño, 1-dic-2026): «No es de esta» y asignar desde «Guías sin licitación». Mandan sobre el reconocimiento.
/** negocioId 0 con EXCLUIDA = la guía no corresponde a ninguna licitación (sale de la bandeja). */
export interface AjusteGuia { folio: string; negocioId: number; tipo: 'ASIGNADA' | 'EXCLUIDA' }
const fueSacada = (a: AjusteGuia[], folio: string, negocioId: number) => {
  const asignada = a.find(x => x.folio === folio && x.tipo === 'ASIGNADA');
  return asignada ? asignada.negocioId !== negocioId : a.some(x => x.folio === folio && x.negocioId === negocioId && x.tipo === 'EXCLUIDA');
};
/** La cuenta de Obuma es la de Grupo ICA (cliente 1); la tabla lleva cliente_id para cuando otra empresa tenga la suya. */
export const CLIENTE_CON_OBUMA = 1;

export async function leerAjustesGuias(): Promise<AjusteGuia[]> {
  try {
    const [rows] = await pool.query('SELECT folio, negocio_id, tipo FROM compras_guia_obuma_ajuste WHERE cliente_id = ?', [CLIENTE_CON_OBUMA]) as any;
    return (rows as any[]).map(r => ({ folio: String(r.folio), negocioId: Number(r.negocio_id), tipo: r.tipo }));
  } catch (e: any) {
    if (e?.code === 'ER_NO_SUCH_TABLE') return [];   // nadie ha corregido nada todavía
    throw e;
  }
}

/** Anota la corrección. ASIGNADA deja la guía solo en ese negocio; EXCLUIDA la saca de él (y de su lista guardada). */
export async function ajustarGuia(folio: string, negocioId: number, tipo: AjusteGuia['tipo'], usuarioId: number): Promise<void> {
  await asegurarTablasGuias();
  if (tipo === 'ASIGNADA') await pool.query(`DELETE FROM compras_guia_obuma_ajuste WHERE cliente_id = ? AND folio = ? AND tipo = 'ASIGNADA'`, [CLIENTE_CON_OBUMA, folio]);
  await pool.query('REPLACE INTO compras_guia_obuma_ajuste (cliente_id, folio, negocio_id, tipo, usuario_id, creado_at) VALUES (?,?,?,?,?,?)',
    [CLIENTE_CON_OBUMA, folio, negocioId, tipo, usuarioId, ahoraChileSQL()]);
  // Se saca de las listas guardadas donde ya no corresponde.
  const ajustes = await leerAjustesGuias();
  const [rows] = await pool.query(`SELECT negocio_id, datos_json FROM compras_guia_obuma_lista WHERE datos_json LIKE ?`, [`%"folio":${JSON.stringify(folio)}%`]) as any;
  for (const r of rows as any[]) {
    if (!fueSacada(ajustes, folio, r.negocio_id)) continue;
    const datos = JSON.parse(r.datos_json);
    datos.guias = datos.guias.filter((g: GuiaDelNegocio) => g.folio !== folio);
    await pool.query('UPDATE compras_guia_obuma_lista SET datos_json = ? WHERE negocio_id = ?', [JSON.stringify(datos), r.negocio_id]);
  }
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
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_guia_obuma_ajuste (
    cliente_id INT NOT NULL, folio VARCHAR(40) NOT NULL, negocio_id INT NOT NULL, tipo VARCHAR(10) NOT NULL, usuario_id INT NULL,
    creado_at DATETIME NOT NULL, PRIMARY KEY (cliente_id, folio, negocio_id)) DEFAULT CHARSET=utf8mb4`);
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
  olvidarCacheGuias();   // quien aprieta el botón suele venir de hacer la guía en Obuma: sin la copia de 5 min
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
export async function guiasPropiasDelNegocio(negocioId: number) {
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
  const ajustes = await leerAjustesGuias();
  const asignadaAqui = new Set(ajustes.filter(a => a.tipo === 'ASIGNADA' && a.negocioId === negocioId).map(a => a.folio));
  return guias.filter(g => asignadaAqui.has(g.folio) || (esDelNegocio(g) && !fueSacada(ajustes, g.folio, negocioId))).map(g => {
    const marca = g.centroCosto.trim();
    const c = marca && marca !== '0' ? centros.find(x => [x.id, x.codigo, x.nombre].includes(marca)) : undefined;
    return {
      ...g, delProyecto: marcasProyecto.has(marca), centroNombre: c?.nombre || (marca && marca !== '0' ? marca : null),
      esVenta: g.neto > 0 && ['', '0', '1'].includes(g.tipoTraslado),
    };
  // Fuera del centro del proyecto y sin ser venta = no es de esta licitación aunque traiga su referencia (1918, de Mañihuales).
  }).filter(g => g.delProyecto || g.esVenta || asignadaAqui.has(g.folio));
}

// La cuenta de Obuma de Grupo ICA es la de Inversiones Claro; sus guías se ofrecen en los negocios de Inversiones Claro y, desde el 30-nov-2026 (dueño), también de Comercial MP: ya se emiten ahí (negocio 256, guía 1923).
export const RUTS_CON_GUIAS_OBUMA = ['769026592', '783881756'];   // Inversiones Claro, Comercial MP
export async function negocioEsDeClaro(negocioId: number): Promise<boolean> {
  const [rows] = await pool.query(`SELECT e.rut FROM negocios n JOIN empresas e ON e.id = n.empresa_id WHERE n.id = ? LIMIT 1`, [negocioId]) as any;
  const rut = String((rows as any[])[0]?.rut || '').replace(/[^0-9kK]/g, '').toUpperCase();
  return RUTS_CON_GUIAS_OBUMA.includes(rut);
}

/** OC del negocio con folio de Obuma (las que sirven de base para una guía). */
export async function ocsParaGuia(negocioId: number): Promise<{ folio: string; proveedor: string; total: number; lineas: number }[]> {
  const { ordenesCompraParaVista } = await import('@/app/lib/compras-oc-obuma');   // dinámico: evita ciclos de importación
  const ocs = await ordenesCompraParaVista(negocioId);
  return ocs.filter(o => o.folio).map(o => ({ folio: String(o.folio), proveedor: o.proveedorNombre, total: o.total, lineas: o.items.length }));
}
