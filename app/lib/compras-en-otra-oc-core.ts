// app/lib/compras-en-otra-oc-core.ts
// AVISO «ya va en otra orden»: un producto de la compra elegida que está en una OC vigente de OTRO proveedor (727202-72-LP26: la sierra inalámbrica
// quedó en la 4187 y en la 4188). Solo avisa: nunca impide elegir, aprobar ni emitir. Sin imports: lo usan el servidor y las pruebas.

export interface OtraOc { folio: string; proveedor: string }
export interface ProductoElegido { productoId: number; proveedor: string; rut: string | null }
export interface OrdenVigente {
  folio: string; proveedor: string; rut: string | null;
  /** Productos que lleva, si la emitió Licitank. null = se hizo directo en Obuma: se reconocen por el SKU de sus líneas. */
  productos: number[] | null; skus: string[];
}

const palabras = (n: string) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
/** Por RUT; si falta alguno, por el nombre aunque venga cortado («Dercomaq» / «DERCOMAQ SPA») o con las mismas dos primeras palabras (308). */
function mismoProveedor(a: { proveedor: string; rut: string | null }, b: { proveedor: string; rut: string | null }): boolean {
  if (a.rut && a.rut === b.rut) return true;
  const pa = palabras(a.proveedor), pb = palabras(b.proveedor), na = pa.join(''), nb = pb.join('');
  if (na === nb) return true;
  if (a.rut && b.rut) return false;
  const corto = na.length < nb.length ? na : nb, largo = corto === na ? nb : na;
  return (corto.length >= 6 && largo.startsWith(corto)) || (pa[0] === pb[0] && pa[1] === pb[1] && (pa[1]?.length ?? 0) >= 4);
}

/** `skuDe`: los códigos de cada producto del negocio. Uno que comparten dos productos, o genérico («100»), no identifica a ninguno. */
export function productosEnOtraOc(elegidos: ProductoElegido[], ordenes: OrdenVigente[], skuDe: Map<number, string[]>): Map<number, OtraOc[]> {
  const usos = new Map<string, number>();
  for (const ks of skuDe.values()) for (const k of new Set(ks)) usos.set(k, (usos.get(k) ?? 0) + 1);
  const res = new Map<number, OtraOc[]>();
  for (const e of elegidos) {
    const ks = (skuDe.get(e.productoId) ?? []).filter(k => usos.get(k) === 1 && !/^\d{1,4}$/.test(k));
    const otras = ordenes.filter(o => !mismoProveedor(e, o) && (o.productos ? o.productos.includes(e.productoId) : ks.some(k => o.skus.includes(k))));
    if (otras.length) res.set(e.productoId, otras.map(o => ({ folio: o.folio, proveedor: o.proveedor })));
  }
  return res;
}

export const textoOtraOc = (otras: OtraOc[]) => `Ya va en la OC ${otras.map(o => `${o.folio} de ${o.proveedor}`).join(' y en la OC ')}`;
