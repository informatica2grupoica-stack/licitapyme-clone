// app/lib/compras-cruce-sku-core.ts
// CRUCE DE UN PRODUCTO DEL PLAN CON SU LÍNEA DE OC POR CÓDIGO (SKU de Obuma). Va ANTES que el cruce por cantidad y precio
// (compras-sku-obuma.ts): en 3789-30-LE26 el biombo salía «sin OC» porque la OC lo traía como 4 u. × $657.520 y el plan como
// 1 × $2.630.080, con el mismo SKU. Sin imports: la usan el servidor y las pruebas.

/** Códigos cortos de servicio («100 · TRANSPORTE», «101»): los comparten OC distintas, no identifican un producto. */
const CODIGO_GENERICO = /^\d{1,4}$/;

export interface ItemConSku { cantidad: number; subtotal: number; obumaProductoId?: string | null; obumaCodigoComercial?: string | null }
export interface LineaConSku {
  productoId?: string | null; codigoComercial?: string | null; cantidad: number | null; subtotal: number | null; precio: number | null;
  /** La OC es del mismo proveedor que el plan. */
  mismoProveedor: boolean;
}

const llavesSku = (i: ItemConSku) => [i.obumaCodigoComercial && `c:${i.obumaCodigoComercial}`, i.obumaProductoId && i.obumaProductoId !== '0' && `p:${i.obumaProductoId}`].filter(Boolean) as string[];

/** SKU que llevan DOS o más productos del plan: no dicen cuál es cuál (negocio 708: tres compras de candados con un SKU, el
 *  primero se llevaba la OC del tercero). Esos se cruzan como antes, por cantidad y precio. */
export function skusCompartidos(items: ItemConSku[]): Set<string> {
  const usos = new Map<string, number>();
  for (const i of items) for (const k of llavesSku(i)) usos.set(k, (usos.get(k) ?? 0) + 1);
  return new Set([...usos].filter(([, n]) => n > 1).map(([k]) => k));
}

/** Índice de la línea que es ese producto según su SKU, o -1. Entre varias: mismo proveedor, luego misma cantidad, luego el monto más parecido. */
export function lineaPorSku(item: ItemConSku, lineas: LineaConSku[], usadas: Set<number>, compartidos: Set<string> = new Set()): number {
  if (item.obumaCodigoComercial && CODIGO_GENERICO.test(String(item.obumaCodigoComercial))) return -1;
  if (llavesSku(item).some(k => compartidos.has(k))) return -1;
  const monto = (l: LineaConSku) => l.subtotal ?? (l.precio ?? 0) * (l.cantidad ?? 1);
  const candidatas = lineas.map((l, i) => ({ l, i })).filter(({ l, i }) => !usadas.has(i)
    && ((!!item.obumaCodigoComercial && l.codigoComercial === item.obumaCodigoComercial)
      || (!!item.obumaProductoId && item.obumaProductoId !== '0' && l.productoId === item.obumaProductoId)));
  candidatas.sort((a, b) => Number(b.l.mismoProveedor) - Number(a.l.mismoProveedor)
    || Number(b.l.cantidad === item.cantidad) - Number(a.l.cantidad === item.cantidad)
    || Math.abs(monto(a.l) - item.subtotal) - Math.abs(monto(b.l) - item.subtotal));
  return candidatas[0]?.i ?? -1;
}
