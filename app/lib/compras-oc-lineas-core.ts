// EMPAREJAR LAS LÍNEAS DE UNA OC DE OBUMA con los productos que Licitank guardó — función PURA. Dos productos pueden compartir SKU: tomar «el
// primero que calce» le daba la línea que quedaba al producto equivocado (296, OC 4136: Obuma borró los lentes transparentes y su SKU era el de
// los UV, 3-dic). Se asigna primero el calce más parecido: nombre, después cantidad y precio, y recién ahí el solo código.

interface ItemGuardado { descripcion?: string | null; cantidad?: number | null; precioUnitario?: number | null; obumaProductoId?: string | null; obumaCodigoComercial?: string | null }
interface LineaObuma { nombre: string; cantidad: number; precio: number; productoId: string; codigoComercial: string }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 60);

/** Para cada línea de Obuma, el índice del item guardado que le corresponde (-1 si es nueva). `factor` pasa el precio de Obuma a pesos. */
export function emparejarLineasOc(items: ItemGuardado[], lineas: LineaObuma[], factor = 1): number[] {
  const pares: { i: number; l: number; puntos: number }[] = [];
  lineas.forEach((l, nl) => items.forEach((it, i) => {
    const codigo = (!!it.obumaProductoId && it.obumaProductoId === l.productoId && l.productoId !== '0')
      || (!!it.obumaCodigoComercial && it.obumaCodigoComercial === l.codigoComercial);
    const nombre = norm(String(it.descripcion ?? '')) === norm(l.nombre);
    if (!codigo && !nombre) return;
    const puntos = (nombre ? 8 : 0) + (Number(it.cantidad) === l.cantidad ? 2 : 0) + (Math.abs(Number(it.precioUnitario) - l.precio * factor) < 0.5 ? 2 : 0) + (codigo ? 1 : 0);
    pares.push({ i, l: nl, puntos });
  }));
  pares.sort((a, b) => b.puntos - a.puntos || a.l - b.l || a.i - b.i);
  const resultado = lineas.map(() => -1), usados = new Set<number>();
  for (const p of pares) {
    if (resultado[p.l] >= 0 || usados.has(p.i)) continue;
    resultado[p.l] = p.i;
    usados.add(p.i);
  }
  return resultado;
}

/** Item de una OC guardado en Licitank. `unidoA`: este producto va en la MISMA línea de Obuma que ese otro producto (OC 4169: dos bombas
 *  iguales pedidas en dos líneas de las bases se juntaron en una línea de 2). Cada uno conserva su cantidad y entre todos suman la línea. */
export type ItemOc = ItemGuardado & { productoId?: number | null; subtotal?: number; unidoA?: number | null; [k: string]: unknown };
export interface LineaOcReal extends LineaObuma { subtotal: number }

/** Reparte las líneas que la OC tiene HOY en Obuma entre los productos de Licitank.
 *  Un producto sin línea propia sigue en la orden solo si otra línea, al mismo precio, creció justo en su cantidad; si no calza exacto o hay
 *  más de una lectura posible, no se adivina y queda fuera. Productos idénticos (el SKU de la línea y la misma cantidad) dan lo mismo: entran los que
 *  alcanzan y queda fuera solo lo que falta (OC 4187: 2 rotomartillos para 3 renglones iguales). `cantidadDe`: lo que se compra de cada producto; sin ella no se junta nada nuevo.
 *  `sueltos`: productos que ya habían perdido su línea en una actualización anterior.
 *  Si en Obuma cambiaron el PRODUCTO de una línea (OC 4138: careta → calzado, otro nombre y otro SKU), la línea sigue siendo del producto que se
 *  quedó sin ella cuando calzan justo la cantidad y el precio. `skuCambiados`: productos cuya línea lleva ahora un SKU que la orden no tenía. */
export function repartirLineasOc(
  anteriores: ItemOc[], lineas: LineaOcReal[], factor = 1,
  { cantidadDe = new Map<number, number>(), sueltos = [] }: { cantidadDe?: Map<number, number>; sueltos?: ItemOc[] } = {},
): { grupos: { nueva: boolean; items: ItemOc[] }[]; sinLinea: ItemOc[]; soltados: ItemOc[]; skuCambiados: { productoId: number; antes: string | null; obumaProductoId: string; codigoComercial: string }[] } {
  const principales = anteriores.filter(i => i.unidoA == null);
  const unidos = anteriores.filter(i => i.unidoA != null);
  const calce = emparejarLineasOc(principales, lineas, factor);
  const conLinea = calce.filter(i => i >= 0).map(i => principales[i].productoId).filter((id): id is number => id != null);
  const precioDe = (l: LineaOcReal) => Math.round(l.precio * factor * 100) / 100;
  const igual = (a: number, b: number) => Math.abs(a - b) < 0.001;
  const enOtraLinea = new Set<number>(conLinea);
  const candidatos = [...principales.filter((_, i) => !calce.includes(i)), ...sueltos]
    .filter((c, i, todos) => c.productoId != null && !enOtraLinea.has(c.productoId) && (cantidadDe.get(c.productoId) ?? 0) > 0
      && !unidos.some(u => u.productoId === c.productoId) && todos.findIndex(x => x.productoId === c.productoId) === i);
  const puestos = new Set<ItemOc>();
  // Los productos sin línea que explican justo `cantidad` unidades a ese precio: uno solo, o todos juntos.
  // Si son idénticos, los primeros que completan la cantidad.
  const queCalzan = (l: LineaOcReal, cantidad: number) => {
    const precio = precioDe(l);
    const posibles = candidatos.filter(c => !puestos.has(c) && Math.abs(Number(c.precioUnitario) - precio) < 1).map(c => ({ item: c, cantidad: cantidadDe.get(c.productoId!)! }));
    const exactos = posibles.filter(p => igual(p.cantidad, cantidad));
    if (exactos.length === 1) return exactos;
    if (posibles.length > 1 && igual(posibles.reduce((s, p) => s + p.cantidad, 0), cantidad)) return posibles;
    const identicos = posibles.length > 1 && posibles.every(p => p.cantidad === posibles[0].cantidad && p.item.obumaProductoId === l.productoId && l.productoId !== '0');
    const n = identicos ? Math.round(cantidad / posibles[0].cantidad) : 0;
    return n > 0 && n < posibles.length && igual(n * posibles[0].cantidad, cantidad) ? posibles.slice(0, n) : [];
  };

  // Líneas que no son de ningún producto conocido. Si dos líneas se disputan el mismo producto, no se adivina.
  const adoptados = new Map(lineas.map((l, n) => [n, calce[n] >= 0 && principales[calce[n]].productoId != null ? [] : queCalzan(l, l.cantidad)] as const));
  const pedidos = [...adoptados.values()].flat().map(a => a.item);
  for (const [n, as] of adoptados) if (as.some(a => pedidos.filter(p => p === a.item).length > 1)) adoptados.set(n, []);
  for (const as of adoptados.values()) for (const a of as) puestos.add(a.item);

  const skuCambiados: { productoId: number; antes: string | null; obumaProductoId: string; codigoComercial: string }[] = [];
  const skusDeAntes = new Set(anteriores.filter(i => i.productoId != null).map(i => String(i.obumaProductoId ?? '')));
  const grupos = lineas.map((l, n) => {
    const conSku = !!l.productoId && l.productoId !== '0';
    // El que ya tenía el SKU de la línea queda como principal; los demás van unidos a él.
    const propios = [...adoptados.get(n)!].sort((a, b) => Number(b.item.obumaProductoId === l.productoId) - Number(a.item.obumaProductoId === l.productoId));
    const base: ItemOc = propios.length ? propios[0].item : calce[n] >= 0 ? principales[calce[n]] : { descripcion: l.nombre, obumaProductoId: l.productoId, obumaCodigoComercial: l.codigoComercial };
    const precio = precioDe(l), total = Math.round(l.cantidad * l.precio * factor);
    let juntos: { item: ItemOc; cantidad: number }[] = propios.slice(1);
    if (base.productoId != null && !propios.length) {
      juntos = unidos.filter(u => u.unidoA === base.productoId && !puestos.has(u)).map(u => ({ item: u, cantidad: Number(u.cantidad) }));
      if (juntos.reduce((s, j) => s + j.cantidad, 0) > l.cantidad - 0.001) juntos = [];   // la línea bajó: ya no alcanza para todos
      const propia = cantidadDe.get(base.productoId);
      if (propia != null && conLinea.filter(id => id === base.productoId).length === 1) {
        const falta = l.cantidad - propia - juntos.reduce((s, j) => s + j.cantidad, 0);
        if (falta > 0.001) juntos = [...juntos, ...queCalzan(l, falta)];
      }
    }
    for (const j of juntos) puestos.add(j.item);
    const agregados = juntos.map(({ item, cantidad }): ItemOc => ({
      ...item, cantidad, precioUnitario: precio, subtotal: Math.round(cantidad * precio),
      obumaProductoId: l.productoId, obumaCodigoComercial: l.codigoComercial, unidoA: base.productoId,
    }));
    const resto = Math.round((l.cantidad - juntos.reduce((s, j) => s + j.cantidad, 0)) * 1000) / 1000;
    if (conSku && !agregados.length && base.productoId != null && base.obumaProductoId && base.obumaProductoId !== l.productoId && !skusDeAntes.has(l.productoId))
      skuCambiados.push({ productoId: base.productoId, antes: base.obumaCodigoComercial ?? null, obumaProductoId: l.productoId, codigoComercial: l.codigoComercial });
    const sku = conSku ? { obumaProductoId: l.productoId, obumaCodigoComercial: l.codigoComercial || base.obumaCodigoComercial } : {};
    return { nueva: calce[n] < 0 && !propios.length, items: [{ ...base, ...sku, cantidad: resto, precioUnitario: precio, subtotal: total - agregados.reduce((s, a) => s + a.subtotal!, 0) }, ...agregados] };
  });
  return { grupos, sinLinea: principales.filter((p, i) => !calce.includes(i) && !puestos.has(p)), soltados: unidos.filter(u => !puestos.has(u)), skuCambiados };
}

interface LineaCopia { descripcion: string; cantidad: number | null; precio: number | null; subtotal: number | null; productoId?: string | null; codigoComercial?: string | null }
export interface EnLaOrden { cantidad: number; precio: number }

/** Lo que muestra la tarjeta de una OC emitida: las MISMAS líneas de Obuma, con sus cantidades (OC 4187: 2 rotomartillos en una línea, no dos filas de 1).
 *  `porLinea`: cada línea y los productos de la tarjeta que cubre; sin productos, `productoId` es el que tenía (p. ej. ahora elegido con otro proveedor).
 *  `enOrden`: la parte de cada producto, para avisar si la compra pide otra cantidad u otro precio. */
export function lineasParaTarjeta(
  productos: { productoId: number; obumaProductoId: string | null; obumaCodigoComercial: string | null }[], guardados: ItemOc[], lineas: LineaCopia[],
): { enOrden: Map<number, EnLaOrden>; porLinea: { linea: LineaCopia; productos: number[]; productoId: number | null }[] } {
  const enOrden = new Map<number, EnLaOrden>();
  const generico = (k: string) => /^\d{1,4}$/.test(k);   // «100 · TRANSPORTE»: lo comparten todos los fletes
  const claves = (x: { obumaProductoId?: string | null; obumaCodigoComercial?: string | null }) =>
    x.obumaCodigoComercial && generico(x.obumaCodigoComercial) ? [] : [x.obumaProductoId, x.obumaCodigoComercial].filter((k): k is string => !!k && k !== '0' && !generico(k));
  const esDe = (l: LineaCopia, ks: string[]) => ks.includes(String(l.productoId)) || ks.includes(String(l.codigoComercial));
  const comparten = new Set(guardados.filter(i => i.unidoA != null).flatMap(i => [Number(i.productoId), Number(i.unidoA)]));
  const suyas = new Map(productos.map(p => {
    const g = guardados.filter(i => Number(i.productoId) === p.productoId);
    // El SKU con que quedó en la orden; si ninguna línea lo trae, el del producto.
    const enOc = lineas.filter(l => g.some(i => esDe(l, claves(i))));
    return [p.productoId, { g, ls: enOc.length ? enOc : lineas.filter(l => esDe(l, claves(p))) }] as const;
  }));
  for (const [id, { g, ls }] of suyas) {
    const linea = ls.length === 1 ? ls[0] : null;
    // Comparte la línea con otro producto: su parte, no la línea entera.
    const compartida = comparten.has(id) || (!!linea && [...suyas].some(([otro, o]) => otro !== id && o.ls.includes(linea)));
    if (compartida) {
      if (g.length === 1) enOrden.set(id, { cantidad: Number(g[0].cantidad), precio: Number(g[0].precioUnitario) });
    } else if (linea?.precio != null && linea.cantidad != null) {
      enOrden.set(id, { cantidad: linea.cantidad, precio: linea.precio });
    }
  }
  const calce = emparejarLineasOc(guardados, lineas.map(l => ({ nombre: l.descripcion, cantidad: l.cantidad ?? 0, precio: l.precio ?? 0, productoId: l.productoId ?? '0', codigoComercial: l.codigoComercial ?? '' })));
  // La línea es del producto con que se guardó y de los que van unidos a él; si no se reconoce, de los que tienen su SKU.
  const raiz = (i: ItemOc) => Number(i.unidoA ?? i.productoId);
  const porLinea = lineas.map((linea, n) => {
    const g = calce[n] >= 0 && guardados[calce[n]].productoId != null ? guardados[calce[n]] : null;
    const suyos = g ? productos.filter(p => guardados.some(i => Number(i.productoId) === p.productoId && raiz(i) === raiz(g))).map(p => p.productoId) : [];
    return { linea, productos: suyos, productoId: g ? Number(g.productoId) : null };
  });
  for (const x of porLinea) if (!x.productos.length) x.productos = [...suyas].filter(([, s]) => s.ls.includes(x.linea)).map(([id]) => id);
  for (const [id, { ls }] of suyas) if (!porLinea.some(x => x.productos.includes(id))) porLinea.find(x => ls.includes(x.linea))?.productos.push(id);
  // El impuesto específico del combustible va en su propia línea: es del producto de la línea anterior (4143, 4159).
  porLinea.forEach((x, n) => { if (!x.productos.length && n > 0 && /impuesto\s+espec/i.test(x.linea.descripcion)) x.productos = [...porLinea[n - 1].productos]; });
  return { enOrden, porLinea };
}

export interface YaIncluido { productoId: number; descripcion: string; cantidad: number; unidoA: number; lineaDescripcion: string; cantidadLinea: number; precioLinea: number }

/** Productos pendientes que la orden YA trae sumados en la línea de otro producto igual (4167 y 4169 de 727202-72-LP26). Los pide la persona, así
 *  que acepta lo que `repartirLineasOc` no adivina: un precio casi igual (5 %) y rollos comprados por metro (3 rollos = 300 m de la línea). Solo usa
 *  lo que a la línea le SOBRA sobre lo que pide su propio producto; lo que no calza vuelve en `sinCalce` y no se puede sacar. */
export function ubicarYaIncluidos(
  items: ItemOc[], pendientes: { productoId: number; descripcion: string; cantidad: number; precioUnitario: number }[], cantidadDe: Map<number, number>,
): { incluidos: YaIncluido[]; sinCalce: { productoId: number; descripcion: string }[]; items: ItemOc[] } {
  const nuevos = items.map(i => ({ ...i }));
  const incluidos: YaIncluido[] = [], sinCalce: { productoId: number; descripcion: string }[] = [];
  const multiplo = (total: number, n: number) => n > 0 && total >= n - 0.001 && Math.abs(total / n - Math.round(total / n)) < 0.001;
  for (const p of pendientes) {
    const conSobra = nuevos.filter(i => i.unidoA == null && i.productoId != null && nuevos.filter(x => x.unidoA == null && x.productoId === i.productoId).length === 1)
      .map(i => ({ i, precio: Number(i.precioUnitario), sobra: Math.round((Number(i.cantidad) - (cantidadDe.get(i.productoId!) ?? Infinity)) * 1000) / 1000 }))
      .filter(x => x.sobra > 0.001 && x.precio > 0);
    const mismoPrecio = conSobra.filter(x => Math.abs(x.precio - p.precioUnitario) < 1 && x.sobra >= p.cantidad - 0.001);
    const parecidas = conSobra.filter(x => Math.abs(x.precio - p.precioUnitario) <= x.precio * 0.05 && multiplo(x.sobra, p.cantidad));
    const elegida = mismoPrecio.length ? (mismoPrecio.length === 1 ? { ...mismoPrecio[0], cantidad: p.cantidad } : null)
      : parecidas.length === 1 ? { ...parecidas[0], cantidad: parecidas[0].sobra } : null;
    if (!elegida || !(p.cantidad > 0)) { sinCalce.push({ productoId: p.productoId, descripcion: p.descripcion }); continue; }
    const { i: base, precio, cantidad } = elegida;
    const cantidadLinea = Number(base.cantidad), subtotal = Math.round(cantidad * precio);
    base.cantidad = Math.round((cantidadLinea - cantidad) * 1000) / 1000;
    base.subtotal = Number(base.subtotal ?? Math.round(cantidadLinea * precio)) - subtotal;
    nuevos.push({ ...p, cantidad, precioUnitario: precio, subtotal, obumaProductoId: base.obumaProductoId, obumaCodigoComercial: base.obumaCodigoComercial, unidoA: base.productoId });
    incluidos.push({ productoId: p.productoId, descripcion: p.descripcion, cantidad, unidoA: base.productoId!, lineaDescripcion: String(base.descripcion ?? ''), cantidadLinea: nuevos.filter(x => x === base || x.unidoA === base.productoId).reduce((s, x) => s + Number(x.cantidad), 0), precioLinea: precio });
  }
  return { incluidos, sinCalce, items: nuevos };
}

/** ¿La OC que guarda Licitank quedó distinta de la copia de Obuma? Compara el total, las unidades por precio (así una línea que junta dos
 *  productos no cuenta como diferencia) y si a una línea le cambiaron el producto (sale un SKU y entra otro). El combustible se guarda en una línea y va en dos a Obuma: ahí solo manda el total. */
export function ocDistintaDeObuma(
  guardada: { items: ItemOc[]; total: number; conFlete: boolean }, obuma: { lineas: { nombre: string; cantidad: number; precio: number; productoId?: string | null }[]; total: number },
): boolean {
  if (Math.abs(Math.round(obuma.total) - Math.round(guardada.total)) > 1) return true;
  if (!obuma.lineas.length || obuma.lineas.some(l => /impuesto\s+espec/i.test(l.nombre))) return false;
  const sinFlete = (n: string | null | undefined) => !guardada.conFlete || !/^FLETE/i.test(String(n ?? ''));
  const skus = (xs: { id?: string | null }[]) => new Set(xs.map(x => String(x.id ?? '')).filter(id => id && id !== '0'));
  const deObuma = skus(obuma.lineas.map(l => ({ id: l.productoId }))), guardados = skus(guardada.items.map(i => ({ id: i.obumaProductoId })));
  if ([...deObuma].some(id => !guardados.has(id)) && [...guardados].some(id => !deObuma.has(id))) return true;
  const firma = (xs: { cantidad: number; precio: number }[]) => {
    const m = new Map<number, number>();
    for (const x of xs) m.set(Math.round(x.precio), (m.get(Math.round(x.precio)) ?? 0) + x.cantidad);
    return [...m].sort((a, b) => a[0] - b[0]).map(([p, c]) => `${p}x${Math.round(c * 1000)}`).join('|');
  };
  return firma(obuma.lineas.filter(l => sinFlete(l.nombre)))
    !== firma(guardada.items.filter(i => sinFlete(i.descripcion)).map(i => ({ cantidad: Number(i.cantidad), precio: Number(i.precioUnitario) })));
}

/** Cambios que parecen un error de tipeo al modificar una OC («1.000» se lee como mil: la OC 4169 pasó de $25 millones a $4.127 millones). */
export function cambiosExagerados(lineas: { nombre: string; cantidadAntes: number; cantidad: number }[], netoAntes: number, netoNuevo: number): string[] {
  const n = (x: number) => x.toLocaleString('es-CL', { maximumFractionDigits: 2 });
  return [
    ...lineas.filter(l => l.cantidad >= 100 && l.cantidad >= l.cantidadAntes * 10).map(l => `${l.nombre}: de ${n(l.cantidadAntes)} a ${n(l.cantidad)} unidades`),
    ...(netoAntes > 0 && netoNuevo > netoAntes * 3 ? [`Neto de la orden: de ${n(netoAntes)} a ${n(netoNuevo)}`] : []),
  ];
}
