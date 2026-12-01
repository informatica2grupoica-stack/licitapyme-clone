// app/lib/compras-nota-venta-core.ts
// Núcleo puro de la nota de venta (sin base de datos): líneas desde los productos del negocio, totales y lo que falta para poder enviarla.
export const IVA = 0.19;

export interface ProductoBase { id: number; sku: string | null; nombre: string; cantidad: number | null; precioNeto: number | null }
export interface LineaNota { productoId: number | null; sku: string; nombre: string; cantidad: number; precioNeto: number }
export interface DatosNota { clienteRut: string; clienteRazonSocial: string; clienteDireccion: string; direccionDespacho: string; bultos: number }

/** Borrador inicial: todos los productos con cantidad y precio; el usuario quita o baja cantidades después. */
export function lineasDesdeProductos(productos: ProductoBase[]): LineaNota[] {
  return productos
    .filter(p => (p.cantidad ?? 0) > 0)
    .map(p => ({ productoId: p.id, sku: (p.sku || '').trim(), nombre: p.nombre.trim(), cantidad: Number(p.cantidad), precioNeto: Math.round(Number(p.precioNeto) || 0) }));
}

/** Precio unitario con hasta 2 decimales, como Obuma: sin ellos a veces no se puede cuadrar justo el monto ganado. */
export const precioUnitario = (n: number) => Math.round(n * 100) / 100;

/** Neto, IVA y total. Cada línea se redondea a peso entero, igual que Obuma. */
export function totalesNota(lineas: Pick<LineaNota, 'cantidad' | 'precioNeto'>[]): { neto: number; iva: number; total: number } {
  const neto = lineas.reduce((s, l) => s + Math.round(l.cantidad * l.precioNeto), 0);
  const iva = Math.round(neto * IVA);
  return { neto, iva, total: neto + iva };
}

/** Lo que impide enviarla. Vacío = lista. */
export function faltantesNota(d: DatosNota, lineas: LineaNota[]): string[] {
  const f: string[] = [];
  if (!d.clienteRut.trim()) f.push('RUT del cliente');
  if (!d.clienteRazonSocial.trim()) f.push('razón social del cliente');
  if (!d.direccionDespacho.trim()) f.push('dirección de despacho');
  if (!lineas.length) f.push('al menos una línea');
  const sinSku = lineas.filter(l => !l.sku).length;
  if (sinSku) f.push(`${sinSku} línea(s) sin SKU`);
  const sinPrecio = lineas.filter(l => !(l.precioNeto > 0)).length;
  if (sinPrecio) f.push(`${sinPrecio} línea(s) sin precio de venta`);
  const malas = lineas.filter(l => !(l.cantidad > 0)).length;
  if (malas) f.push(`${malas} línea(s) con cantidad inválida`);
  if (!Number.isInteger(d.bultos) || d.bultos < 1 || d.bultos > 500) f.push('cantidad de bultos (1 a 500)');
  return f;
}

// ── Productos para armar la nota (empresas con Obuma) ──
export interface ProductoSugerido {
  sku: string; nombre: string; precio: number;
  origen: 'nota' | 'compra';        // 'nota': precio de venta ya usado en una nota; 'compra': precio del catálogo, hay que revisarlo
  anotado: number; comprado: number;
}
interface LineaOrigen { sku: string; nombre: string; cantidad: number; precio: number }

const milesimas = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Junta lo ya anotado en las notas de venta (de la más nueva a la más antigua: manda el último precio) con lo comprado para el proyecto.
 * NO calcula pendientes por cantidad: lo comprado no es lo adjudicado (hay compras de más y códigos repetidos); lo elige una persona.
 */
export function combinarProductos(deNotas: LineaOrigen[], deCompras: { sku: string; nombre: string; cantidad: number }[], precioCatalogo: (sku: string) => number): ProductoSugerido[] {
  const m = new Map<string, ProductoSugerido>();
  for (const l of deNotas) {
    const sku = l.sku.trim();
    if (!sku) continue;
    const p = m.get(sku);
    if (p) p.anotado = milesimas(p.anotado + l.cantidad);
    else m.set(sku, { sku, nombre: l.nombre.trim(), precio: precioUnitario(l.precio), origen: 'nota', anotado: l.cantidad, comprado: 0 });
  }
  for (const c of deCompras) {
    const sku = c.sku.trim();
    if (!sku || !(c.cantidad > 0)) continue;
    const p = m.get(sku) ?? { sku, nombre: c.nombre.trim(), precio: Math.max(0, Math.round(precioCatalogo(sku) || 0)), origen: 'compra' as const, anotado: 0, comprado: 0 };
    p.comprado = milesimas(p.comprado + c.cantidad);
    m.set(sku, p);
  }
  return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/** Lee las líneas que manda el navegador: solo campos conocidos, texto acotado, números válidos; descarta cantidad 0. */
export function leerLineas(crudo: unknown): LineaNota[] {
  if (!Array.isArray(crudo)) return [];
  const out: LineaNota[] = [];
  for (const x of crudo.slice(0, 500)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const cantidad = Number(o.cantidad), precio = Number(o.precioNeto);
    const nombre = String(o.nombre ?? '').trim().slice(0, 500);
    if (!nombre || !Number.isFinite(cantidad) || cantidad <= 0 || !Number.isFinite(precio) || precio < 0) continue;
    const pid = Number(o.productoId);
    out.push({ productoId: Number.isInteger(pid) && pid > 0 ? pid : null, sku: String(o.sku ?? '').trim().slice(0, 80), nombre, cantidad: Math.round(cantidad * 1000) / 1000, precioNeto: precioUnitario(precio) });
  }
  return out;
}
