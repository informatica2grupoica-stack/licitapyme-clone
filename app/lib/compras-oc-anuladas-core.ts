// OC ANULADAS EN OBUMA — función PURA. La vuelta a «Pendiente» solo miraba las OC emitidas desde Licitank: un producto «Comprado» por una OC
// hecha directo en Obuma quedaba así para siempre al anularla, y al emitir otra orden se pegaba a su tarjeta (296: 4131–4133 anuladas, 3-dic).

interface ProductoConSku { productoId: number; obumaProductoId: string | null; obumaCodigoComercial: string | null }
interface OrdenObuma { compraOcId: string | number; estado: string | null; items: Array<{ productoId?: string | number | null; codigoComercial?: string | null }> }

/** Productos cuyo SKU propio aparece en una OC anulada y en ninguna vigente hecha en Obuma. Las vigentes emitidas desde Licitank no cuentan
 *  aquí: dicen qué producto llevan (y dos productos pueden compartir SKU). Un código genérico de servicio («100») no identifica nada. */
export function productosSoloEnOcAnuladas(productos: ProductoConSku[], ordenes: OrdenObuma[], idsOcLicitank: Set<string>): Set<number> {
  const anulada = (o: OrdenObuma) => /anulad/i.test(o.estado || '');
  const codigos = (os: OrdenObuma[]) => new Set(os.flatMap(o => o.items.flatMap(i => [i.productoId, i.codigoComercial])).filter(Boolean).map(String));
  const enAnuladas = codigos(ordenes.filter(anulada));
  const enVigentes = codigos(ordenes.filter(o => !anulada(o) && !idsOcLicitank.has(String(o.compraOcId))));
  return new Set(productos.filter(p => {
    if (/^\d{1,4}$/.test(p.obumaCodigoComercial ?? '')) return false;
    const ks = [p.obumaProductoId, p.obumaCodigoComercial].filter((k): k is string => !!k && k !== '0').map(String);
    return ks.some(k => enAnuladas.has(k)) && !ks.some(k => enVigentes.has(k));
  }).map(p => p.productoId));
}
