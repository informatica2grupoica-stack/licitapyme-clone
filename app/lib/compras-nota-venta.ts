// app/lib/compras-nota-venta.ts
// Notas de venta de Logística, guardadas en LICITANK (migration-213). Esta fase NO escribe en Obuma: el envío es una fase aparte.
// Todo cuelga de un negocio, así que el cliente (empresa) se hereda por negocio_id; las listas filtran por cliente en el SQL.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { clienteDeNegocio } from '@/app/lib/tenant';
import { fetchSeguro } from '@/app/lib/url-segura';
import type { EmisorNota } from '@/app/lib/compras-nota-venta-pdf';
import { IVA, lineasDesdeProductos, totalesNota, faltantesNota, type LineaNota, type DatosNota } from '@/app/lib/compras-nota-venta-core';

export type EstadoNota = 'BORRADOR' | 'EMITIDA' | 'ANULADA';
export interface NotaVenta extends DatosNota {
  id: number; negocioId: number; estado: EstadoNota; observacion: string;
  obumaVentaId: string | null; obumaFolio: string | null; creadoPorNombre: string | null; creadaAt: string; actualizadaAt: string;
  lineas: LineaNota[]; neto: number; iva: number; total: number; faltan: string[];
}
export interface NotaResumen {
  id: number; negocioId: number; licitacionCodigo: string | null; estado: EstadoNota; clienteRazonSocial: string;
  obumaFolio: string | null; lineas: number; neto: number; total: number; bultos: number; creadaAt: string;
}

let tablasListas = false;
async function asegurarTablasNotaVenta(): Promise<void> {
  if (tablasListas) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_nota_venta (
    id INT AUTO_INCREMENT PRIMARY KEY, negocio_id INT NOT NULL, estado VARCHAR(12) NOT NULL DEFAULT 'BORRADOR',
    cliente_rut VARCHAR(20) NOT NULL DEFAULT '', cliente_razon_social VARCHAR(300) NOT NULL DEFAULT '',
    cliente_direccion VARCHAR(300) NOT NULL DEFAULT '', direccion_despacho VARCHAR(300) NOT NULL DEFAULT '',
    observacion VARCHAR(500) NOT NULL DEFAULT '', bultos INT NOT NULL DEFAULT 1,
    obuma_venta_id VARCHAR(40) NULL, obuma_folio VARCHAR(40) NULL, creado_por INT NULL, creado_por_nombre VARCHAR(160) NULL,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, INDEX idx_nota_venta_negocio (negocio_id, estado)
  ) DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_nota_venta_linea (
    id INT AUTO_INCREMENT PRIMARY KEY, nota_id INT NOT NULL, producto_id INT NULL, sku VARCHAR(80) NOT NULL DEFAULT '',
    nombre VARCHAR(500) NOT NULL, cantidad DECIMAL(14,3) NOT NULL, precio_neto DECIMAL(18,2) NOT NULL DEFAULT 0,
    orden INT NOT NULL DEFAULT 0, INDEX idx_nota_venta_linea (nota_id)
  ) DEFAULT CHARSET=utf8mb4`);
  tablasListas = true;
}

const fechaIso = (d: unknown) => d instanceof Date ? d.toISOString() : String(d ?? '');

/** Productos del negocio (lo adjudicado, sin los renunciados) con su SKU y precio de venta: la base del borrador. */
async function productosDelNegocio(negocioId: number) {
  const [rows] = await pool.query(
    `SELECT p.id, p.descripcion, p.cantidad, p.monto_unitario,
            COALESCE(NULLIF(s.obuma_codigo_comercial, ''), s.sku_propio) AS sku
       FROM compras_producto p LEFT JOIN compras_sku s ON s.producto_id = p.id AND s.negocio_id = p.negocio_id
      WHERE p.negocio_id = ? AND p.subestado <> 'RENUNCIADO'
      ORDER BY p.correlativo IS NULL, p.correlativo, p.id`,
    [negocioId],
  ) as any;
  return (rows as any[]).map(r => ({ id: Number(r.id), sku: r.sku ? String(r.sku) : null, nombre: String(r.descripcion || ''), cantidad: r.cantidad == null ? null : Number(r.cantidad), precioNeto: r.monto_unitario == null ? null : Number(r.monto_unitario) }));
}

/** Cliente y dirección sugeridos: el comprador de la OC de Mercado Público (lo mismo que sale en la factura). Vacío si no se encuentra. */
async function clienteSugerido(negocioId: number): Promise<Pick<DatosNota, 'clienteRut' | 'clienteRazonSocial' | 'clienteDireccion' | 'direccionDespacho'>> {
  const vacio = { clienteRut: '', clienteRazonSocial: '', clienteDireccion: '', direccionDespacho: '' };
  try {
    const [rows] = await pool.query('SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
    const codigo = (rows as any[])[0]?.licitacion_codigo;
    if (!codigo) return vacio;
    const { ordenesDeLicitacion } = await import('@/app/lib/ordenes-compra');   // dinámico: evita ciclos de importación
    const oc = (await ordenesDeLicitacion(codigo, null, await clienteDeNegocio(negocioId)).catch(() => [])).find(o => o.esNuestra && o.facturacion);
    const f = oc?.facturacion;
    if (!f) return vacio;
    return { clienteRut: f.rut || '', clienteRazonSocial: f.razonSocial || '', clienteDireccion: f.direccion || '', direccionDespacho: f.direccionDespacho || f.direccion || '' };
  } catch { return vacio; }
}

async function lineasDe(notaId: number): Promise<LineaNota[]> {
  const [rows] = await pool.query('SELECT producto_id, sku, nombre, cantidad, precio_neto FROM compras_nota_venta_linea WHERE nota_id = ? ORDER BY orden, id', [notaId]) as any;
  return (rows as any[]).map(r => ({ productoId: r.producto_id == null ? null : Number(r.producto_id), sku: String(r.sku || ''), nombre: String(r.nombre), cantidad: Number(r.cantidad), precioNeto: Math.round(Number(r.precio_neto)) }));
}

function armar(r: any, lineas: LineaNota[]): NotaVenta {
  const datos: DatosNota = { clienteRut: r.cliente_rut, clienteRazonSocial: r.cliente_razon_social, clienteDireccion: r.cliente_direccion, direccionDespacho: r.direccion_despacho, bultos: Number(r.bultos) };
  return {
    ...datos, id: Number(r.id), negocioId: Number(r.negocio_id), estado: r.estado, observacion: r.observacion,
    obumaVentaId: r.obuma_venta_id ?? null, obumaFolio: r.obuma_folio ?? null, creadoPorNombre: r.creado_por_nombre ?? null,
    creadaAt: fechaIso(r.created_at), actualizadaAt: fechaIso(r.updated_at),
    lineas, ...totalesNota(lineas), faltan: faltantesNota(datos, lineas),
  };
}

/** Una nota del negocio (anti-IDOR: el id debe pertenecer a ese negocio). */
export async function obtenerNota(negocioId: number, notaId: number): Promise<NotaVenta | null> {
  await asegurarTablasNotaVenta();
  const [rows] = await pool.query('SELECT * FROM compras_nota_venta WHERE id = ? AND negocio_id = ? LIMIT 1', [notaId, negocioId]) as any;
  const r = (rows as any[])[0];
  return r ? armar(r, await lineasDe(r.id)) : null;
}

export async function notasDelNegocio(negocioId: number): Promise<NotaVenta[]> {
  await asegurarTablasNotaVenta();
  const [rows] = await pool.query('SELECT * FROM compras_nota_venta WHERE negocio_id = ? ORDER BY id DESC', [negocioId]) as any;
  return Promise.all((rows as any[]).map(async r => armar(r, await lineasDe(r.id))));
}

/** Crea el borrador con todos los productos del negocio y el cliente de la OC de Mercado Público. */
export async function crearBorrador(negocioId: number, actorId: number, actorNombre: string | null, obuma?: { tieneNotas: boolean }): Promise<NotaVenta> {
  await asegurarTablasNotaVenta();
  // Un solo borrador por negocio (sirve para el despacho completo): si ya hay uno, se abre ese en vez de repetirlo.
  const existente = (await notasDelNegocio(negocioId)).find(n => n.estado === 'BORRADOR');
  if (existente) return existente;
  const [productos, cliente] = await Promise.all([productosDelNegocio(negocioId), clienteSugerido(negocioId)]);
  let lineas = lineasDesdeProductos(productos);
  // Con Obuma la ventana permite agregar productos: solo se precargan los que ya traen SKU y precio, y ninguno si ya hay notas
  // (volvería a ofrecer lo ya entregado). Sin Obuma se mantienen todos, como antes.
  if (obuma) lineas = obuma.tieneNotas ? [] : lineas.filter(l => l.sku && l.precioNeto > 0);
  else if (!lineas.length) throw new Error('Este negocio no tiene productos con cantidad para armar la nota de venta.');
  const ahora = ahoraChileSQL();
  const [res] = await pool.query(
    `INSERT INTO compras_nota_venta (negocio_id, estado, cliente_rut, cliente_razon_social, cliente_direccion, direccion_despacho, bultos, creado_por, creado_por_nombre, created_at, updated_at)
     VALUES (?, 'BORRADOR', ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    [negocioId, cliente.clienteRut, cliente.clienteRazonSocial, cliente.clienteDireccion, cliente.direccionDespacho, actorId, actorNombre, ahora, ahora],
  ) as any;
  const id = Number(res.insertId);
  await reemplazarLineas(id, lineas);
  return (await obtenerNota(negocioId, id))!;
}

async function reemplazarLineas(notaId: number, lineas: LineaNota[]): Promise<void> {
  await pool.query('DELETE FROM compras_nota_venta_linea WHERE nota_id = ?', [notaId]);
  if (!lineas.length) return;
  await pool.query('INSERT INTO compras_nota_venta_linea (nota_id, producto_id, sku, nombre, cantidad, precio_neto, orden) VALUES ?',
    [lineas.map((l, i) => [notaId, l.productoId, l.sku, l.nombre, l.cantidad, l.precioNeto, i])]);
}

/** Guarda lo que el usuario corrigió. Solo un BORRADOR se puede cambiar. */
export async function guardarBorrador(negocioId: number, notaId: number, d: DatosNota & { observacion: string }, lineas: LineaNota[]): Promise<NotaVenta> {
  const actual = await obtenerNota(negocioId, notaId);
  if (!actual) throw new Error('No encontré esa nota de venta.');
  if (actual.estado !== 'BORRADOR') throw new Error('Solo se puede cambiar una nota en borrador.');
  await pool.query(
    `UPDATE compras_nota_venta SET cliente_rut=?, cliente_razon_social=?, cliente_direccion=?, direccion_despacho=?, observacion=?, bultos=?, updated_at=? WHERE id=? AND negocio_id=?`,
    [d.clienteRut.slice(0, 20), d.clienteRazonSocial.slice(0, 300), d.clienteDireccion.slice(0, 300), d.direccionDespacho.slice(0, 300), d.observacion.slice(0, 500), d.bultos, ahoraChileSQL(), notaId, negocioId],
  );
  await reemplazarLineas(notaId, lineas);
  return (await obtenerNota(negocioId, notaId))!;
}

/** Un borrador se elimina de verdad (no existe en Obuma). Una emitida no se toca aquí. */
export async function eliminarBorrador(negocioId: number, notaId: number): Promise<void> {
  const actual = await obtenerNota(negocioId, notaId);
  if (!actual) throw new Error('No encontré esa nota de venta.');
  if (actual.estado !== 'BORRADOR') throw new Error('Solo se puede eliminar una nota en borrador.');
  await pool.query('DELETE FROM compras_nota_venta_linea WHERE nota_id = ?', [notaId]);
  await pool.query('DELETE FROM compras_nota_venta WHERE id = ? AND negocio_id = ?', [notaId, negocioId]);
}

/** Empresa que emite en este negocio (datos y logo), para los PDF de notas de venta y etiquetas. El logo solo se usa si es PNG o JPG. */
export async function emisorDeNegocio(negocioId: number): Promise<{ emisor: EmisorNota; logo: () => Promise<{ bytes: Uint8Array; tipo: 'png' | 'jpg' } | null> }> {
  const [rows] = await pool.query(
    `SELECT e.razon_social, e.rut, e.giro, e.direccion, e.logo_url FROM negocios n LEFT JOIN empresas e ON e.id = n.empresa_id WHERE n.id = ? LIMIT 1`, [negocioId]) as any;
  const f = (rows as any[])[0] ?? {};
  const url: string | null = f.logo_url || null;
  return {
    emisor: { razonSocial: String(f.razon_social || ''), rut: String(f.rut || ''), giro: String(f.giro || ''), direccion: String(f.direccion || '') },
    logo: async () => {
      if (!url) return null;
      try {
        const r = await fetchSeguro(url);
        if (!r.ok) return null;
        const b = new Uint8Array(await r.arrayBuffer());
        if (!b.length || b.length > 4_000_000) return null;
        if (b[0] === 0x89 && b[1] === 0x50) return { bytes: b, tipo: 'png' };
        if (b[0] === 0xff && b[1] === 0xd8) return { bytes: b, tipo: 'jpg' };
        return null;   // webp, svg… no se dibujan: el PDF sale sin logo
      } catch { return null; }
    },
  };
}

/** Todas las notas del cliente (para la pantalla de Logística). El cliente sale de la sesión; el filtro va en el SQL. */
export async function listarNotasDelCliente(clienteId: number): Promise<NotaResumen[]> {
  await asegurarTablasNotaVenta();
  const [rows] = await pool.query(
    `SELECT v.id, v.negocio_id, n.licitacion_codigo, v.estado, v.cliente_razon_social, v.obuma_folio, v.bultos, v.created_at,
            (SELECT COUNT(*) FROM compras_nota_venta_linea l WHERE l.nota_id = v.id) AS lineas,
            (SELECT COALESCE(SUM(ROUND(l.cantidad * l.precio_neto)), 0) FROM compras_nota_venta_linea l WHERE l.nota_id = v.id) AS neto
       FROM compras_nota_venta v JOIN negocios n ON n.id = v.negocio_id
      WHERE COALESCE(n.cliente_id, 1) = ?
      ORDER BY v.id DESC LIMIT 500`,
    [clienteId],
  ) as any;
  return (rows as any[]).map(r => {
    const neto = Number(r.neto);
    return { id: Number(r.id), negocioId: Number(r.negocio_id), licitacionCodigo: r.licitacion_codigo ?? null, estado: r.estado, clienteRazonSocial: r.cliente_razon_social,
      obumaFolio: r.obuma_folio ?? null, lineas: Number(r.lineas), neto, total: neto + Math.round(neto * IVA), bultos: Number(r.bultos), creadaAt: fechaIso(r.created_at) };
  });
}
