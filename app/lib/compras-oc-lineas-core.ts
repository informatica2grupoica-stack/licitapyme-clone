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
