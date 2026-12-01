// COTIZACIÓN POR SET contra producto por UNIDAD — piezas PURAS (sin BD ni IA).
// Caso real 759-30-LE26 (IMAHE 418961): «SET 6 PLATO … 15 CMS» a $3.726 quedaba como precio de UN plato (el plato vale $621).
// Regla del dueño (1-dic-2026): NUNCA se convierte solo. El sistema detecta, muestra las cuentas y PREGUNTA.
import { lineasDesdeTabla, factoresPrecioDeCotizacion, type LineaCotizacion } from '@/app/lib/compras-cotizacion-lineas';
import { aCentavos } from '@/app/lib/compras-precio-vs-costeo';

/** 'pieza' = precio del set ÷ piezas · 'sobrante' = se paga el set entero: (sets a comprar × precio) ÷ unidades pedidas · 'no' = no es set. */
export type ModoSet = 'pieza' | 'sobrante' | 'no';
export interface SetGuardado { unidadesPorSet: number; precioSet: number; modo: ModoSet }

const NO_ES_CANTIDAD = String.raw`(?![\d.,]|\s*(?:mm|cms?|ml|cc|lts?|litros?|l\b|kgs?|kilos?|grs?\b|mts?\b|metros?|m\b|w\b|kw|v\b|"|”))`;
const RE_SET_ANTES = new RegExp(String.raw`\b(?:set|pack|juego|caja|paquete|display|bolsa)\s*(?:de\s+|x\s*|×\s*)?(\d{1,3})${NO_ES_CANTIDAD}`, 'i');
const RE_UN_POR_CAJA = /(\d{1,3})\s*(?:un|u|und|unid|unidades|pzs?|pzas|piezas)\b\.?\s*(?:x|por)\s*(?:caja|set|pack)\b/i;

/** Cuántas piezas dice la línea que trae cada set/pack/caja. `soloEmbalaje` = «6 un. x caja»: puede ser solo cómo viene empacado. */
export function unidadesDelSet(descripcion: string): { unidades: number; soloEmbalaje: boolean } | null {
  const porCaja = String(descripcion).match(RE_UN_POR_CAJA);
  const m = porCaja ?? String(descripcion).match(RE_SET_ANTES);
  const n = m ? Number(m[1]) : 0;
  return n > 1 ? { unidades: n, soloEmbalaje: !!porCaja } : null;
}

/** Un producto que se pide como juego/set/kit NO se divide: la cotización por set es justo lo pedido (13 juegos de cuchillería). */
export function seVendePorUnidad(descripcion: string, unidad: string | null | undefined): boolean {
  return !/\b(?:juegos?|sets?|kits?|packs?|cajas?)\b/i.test(`${unidad ?? ''} ${descripcion}`);
}

export function calcularSet(precioSet: number, unidades: number, cantidadPedida: number) {
  const cant = cantidadPedida > 0 ? cantidadPedida : 1;
  const sets = Math.ceil(cant / unidades - 1e-9);
  return {
    sets,
    piezas: sets * unidades,
    sobran: sets * unidades - cant,
    porPieza: aCentavos(precioSet / unidades),
    conSobrante: aCentavos((precioSet * sets) / cant),
  };
}

export function precioSegunModo(modo: ModoSet, precioSet: number, unidades: number, cantidadPedida: number): number {
  if (modo === 'no') return precioSet;
  const c = calcularSet(precioSet, unidades, cantidadPedida);
  return modo === 'pieza' ? c.porPieza : c.conSobrante;
}

export interface CotizacionParaSet {
  id: number; proveedorNombre: string; descripcionLibre?: string | null;
  moneda?: string | null; tipoCambioUsado?: number | null; descuentoPct?: number | null; notas?: string | null;
  items: Array<{ productoId: number; precioBase: number | null; set?: SetGuardado | null }>;
}
export interface ProductoParaSet { id: number; descripcion: string; cantidad?: number | string | null; unidad?: string | null }

export interface PreguntaSet {
  cotizacionId: number; proveedor: string; productoId: number; producto: string; cantidadPedida: number;
  lineaDescripcion: string; setsCotizados: number | null;
  unidadesPorSet: number; precioSet: number; soloEmbalaje: boolean;
  /** otros productos de la misma cotización que tienen este mismo precio: la línea puede estar mal asignada */
  mismaLineaEn: string[];
}

const cerca = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.005);

/** Precios que todavía son el del SET entero y nadie ha contestado. Una vez convertido, el precio ya no calza con la línea y no se vuelve a preguntar. */
export function preguntasDeSet(productos: ProductoParaSet[], cotizaciones: CotizacionParaSet[]): PreguntaSet[] {
  const prod = new Map(productos.map(p => [p.id, p]));
  const out: PreguntaSet[] = [];
  for (const c of cotizaciones) {
    const lineas = lineasDesdeTabla(c.descripcionLibre ?? '');
    if (!lineas.length) continue;
    const factores = new Set([1, ...factoresPrecioDeCotizacion({ moneda: c.moneda, tipoCambioUsado: c.tipoCambioUsado, notas: c.notas })]);
    if (c.descuentoPct != null) factores.add(1 - c.descuentoPct / 100);
    for (const it of c.items) {
      const p = prod.get(it.productoId);
      if (!p || it.set || !(Number(it.precioBase) > 0) || !seVendePorUnidad(p.descripcion, p.unidad)) continue;
      const base = Number(it.precioBase);
      const calzan = lineas.filter((l: LineaCotizacion) => l.precioUnitario != null && [...factores].some(f => cerca(l.precioUnitario! * f, base)));
      // Si el mismo precio es también el de una línea suelta, no se sabe cuál es: no se pregunta (queda el botón manual).
      const sets = calzan.map(l => ({ l, s: unidadesDelSet(l.descripcion) }));
      if (!sets.length || sets.some(x => !x.s)) continue;
      const { l, s } = sets[0];
      out.push({
        cotizacionId: c.id, proveedor: c.proveedorNombre, productoId: p.id, producto: p.descripcion,
        cantidadPedida: Number(p.cantidad) > 0 ? Number(p.cantidad) : 1,
        lineaDescripcion: l.descripcion, setsCotizados: l.cantidad,
        unidadesPorSet: s!.unidades, precioSet: base, soloEmbalaje: s!.soloEmbalaje,
        mismaLineaEn: c.items.filter(o => o.productoId !== p.id && o.precioBase != null && cerca(Number(o.precioBase), base))
          .map(o => prod.get(o.productoId)?.descripcion ?? `#${o.productoId}`),
      });
    }
  }
  return out;
}
