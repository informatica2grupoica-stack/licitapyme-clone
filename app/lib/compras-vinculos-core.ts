// app/lib/compras-vinculos-core.ts
// VARIAS LÍNEAS DE UNA COTIZACIÓN → UN PRODUCTO (migration-216), parte pura. Caso 1191688-50-LE26: 150 botines en 12 líneas por talla,
// 145 a $46.490 y 5 a $50.988. Cada línea («vínculo») tiene su cantidad y su precio neto del producto solo; el precio base del producto es
// el promedio ponderado y la orden de compra sale con una línea por precio distinto. Lo que no cubren las líneas NO se supone: queda pendiente.
import { aCentavos, precioEfectivo, type AdicionalCotizacion } from './compras-precio-vs-costeo';

export interface Vinculo { texto: string; cantidad: number; precioUnitario: number }

export const MAX_VINCULOS = 40;
const IGUAL = 1e-6;

export const cantidadCubierta = (v: Vinculo[]): number => Math.round(v.reduce((s, l) => s + l.cantidad, 0) * 10000) / 10000;

/** Precio base del producto = promedio ponderado de sus líneas. null sin líneas. */
export function precioPonderado(v: Vinculo[]): number | null {
  const q = cantidadCubierta(v);
  return q > 0 ? aCentavos(v.reduce((s, l) => s + l.cantidad * l.precioUnitario, 0) / q) : null;
}

export function validarVinculos(raw: unknown, pedida: number | null): Vinculo[] {
  const lista = Array.isArray(raw) ? raw : [];
  if (lista.length > MAX_VINCULOS) throw new Error(`Máximo ${MAX_VINCULOS} líneas por producto.`);
  const out = lista.map((l: any, i) => {
    const texto = String(l?.texto ?? '').replace(/\s+/g, ' ').trim().slice(0, 255);
    const cantidad = Number(l?.cantidad), precio = Number(l?.precioUnitario);
    if (!texto) throw new Error(`La línea ${i + 1} necesita un nombre (por ejemplo la talla).`);
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error(`«${texto.slice(0, 40)}»: la cantidad debe ser mayor que 0.`);
    if (!Number.isFinite(precio) || precio <= 0) throw new Error(`«${texto.slice(0, 40)}»: el precio neto debe ser mayor que 0.`);
    return { texto, cantidad: Math.round(cantidad * 10000) / 10000, precioUnitario: aCentavos(precio) };
  });
  if (pedida != null && pedida > 0 && cantidadCubierta(out) > pedida + IGUAL)
    throw new Error(`Las líneas suman ${cantidadCubierta(out).toLocaleString('es-CL')} y se piden ${pedida.toLocaleString('es-CL')}. Si vas a comprar más, cambia primero la cantidad a comprar.`);
  return out;
}

/** Las líneas valen solo mientras el precio base del producto siga siendo el que ellas dan: si alguien lo cambió, reasignó o releyó, se ignoran. */
export function vinculosVigentes(v: Vinculo[] | null | undefined, precioBase: number | null | undefined): Vinculo[] {
  if (!v?.length || precioBase == null) return [];
  return Math.abs((precioPonderado(v) as number) - precioBase) < 0.01 ? v : [];
}

export type LineasOc =
  | { lineas: Array<{ cantidad: number; precioUnitario: number; tramo: string | null }> }
  | { falta: string }
  | null;   // todas al mismo precio y cubren lo que se compra: va en una sola línea

/** Las líneas de la orden de compra de un producto repartido. Cada precio lleva los mismos adicionales y descuento que el producto. */
export function lineasOcPorVinculos(cantidad: number, v: Vinculo[], adicionales: AdicionalCotizacion[], descuentoPct?: number | null): LineasOc {
  if (!v.length) return null;
  const cubierta = cantidadCubierta(v);
  if (Math.abs(cubierta - cantidad) > IGUAL)
    return { falta: `las líneas de la cotización suman ${cubierta.toLocaleString('es-CL')} y se compran ${cantidad.toLocaleString('es-CL')}` };
  const porPrecio = new Map<number, { cantidad: number; textos: string[] }>();
  for (const l of v) {
    const precio = precioEfectivo(l.precioUnitario, adicionales, descuentoPct) as number;
    const g = porPrecio.get(precio) ?? { cantidad: 0, textos: [] };
    g.cantidad += l.cantidad; g.textos.push(l.texto);
    porPrecio.set(precio, g);
  }
  if (porPrecio.size < 2) return null;
  const corto = (t: string) => (t.length > 80 ? `${t.slice(0, 79).trim()}…` : t);
  // La línea con más unidades va primero, sin apellido; las demás dicen qué son.
  return {
    lineas: [...porPrecio].sort((a, b) => b[1].cantidad - a[1].cantidad)
      .map(([precioUnitario, g], i) => ({ cantidad: Math.round(g.cantidad * 10000) / 10000, precioUnitario, tramo: i === 0 ? null : corto(g.textos.join(' · ')) })),
  };
}

/** Número de cada cotización dentro del negocio, en el orden en que se subieron (1, 2, 3…). Si se borra una, las siguientes corren. */
export const numerosDeCotizacion = (cotizaciones: Array<{ id: number }>): Map<number, number> =>
  new Map([...cotizaciones].sort((a, b) => a.id - b.id).map((c, i) => [c.id, i + 1]));

/** El descuento general de una cotización, dicho siempre igual. */
export function textoDescuento(pct: number | null | undefined, sobreTotal?: boolean): string {
  if (pct == null || !(pct > 0)) return 'Sin descuento general';
  return `${String(Math.round(pct * 100) / 100).replace('.', ',')} % · ${sobreTotal ? 'sobre el total' : 'ya en el precio'}`;
}

/** Unidades que cotiza el documento para un producto SIN líneas repartidas, a partir de «cómo se leyó el documento». null = no se sabe. */
export function cantidadSegunDocumento(explicadas: Array<{ productoId?: number | null; tipo: string; cotizado?: number | null }>, productoId: number): number | null {
  const suyas = explicadas.filter(e => e.productoId === productoId && (e.tipo === 'producto' || e.tipo === 'doble'));
  if (!suyas.length || suyas.some(e => e.cotizado == null || !(e.cotizado > 0))) return null;
  return Math.round(suyas.reduce((s, e) => s + (e.cotizado as number), 0) * 100) / 100;
}
