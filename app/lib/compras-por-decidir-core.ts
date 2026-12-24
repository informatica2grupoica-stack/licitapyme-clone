// app/lib/compras-por-decidir-core.ts
// «POR DECIDIR» — núcleo PURO (sin BD ni IA). Detecta las líneas de cotización que parecen servir para un producto pero que el pareo no asigna porque son de
// OTRO modelo o marca (la Aqua HC151+ de Koslan frente a la ProMinent BETA que piden las bases). Esa equivalencia la decide una persona: aquí solo se arma el
// caso para que decida rápido (lo pedido y lo ofrecido lado a lado, qué cambia y cuánto se ahorra).
import { conflictosMedibles, puntajeLineaProducto } from '@/app/lib/compras-cotizacion-emparejar';
import { conEquivalenciaNominal, choqueDeFamilia, esRepuestoDelProducto, type LineaPareo, type ProductoPareo } from '@/app/lib/compras-pareo-global-core';
import { mismaMedida, mismoItem } from '@/app/lib/compras-pareo-completar-core';
import { choqueDeMaterial } from '@/app/lib/respuesta-corta-core';

export type Decision = 'SI_SIRVE' | 'NO_SIRVE' | 'SOLO_AQUI';

/** OTRO_MODELO: equivalencia; MISMA_LINEA: una línea ya usada en otro ítem parecido; POR_METRO: rollo cotizado por metro, dos maneras de calcularlo. */
export type TipoCaso = 'OTRO_MODELO' | 'MISMA_LINEA' | 'POR_METRO';

export interface CasoPorDecidir {
  tipo: TipoCaso;
  /** estable entre corridas: cotización + producto + texto de la línea */
  clave: string;
  cotizacionId: number; proveedor: string;
  lineaTexto: string; lineaCantidad: number | null; lineaUnidad: string | null; precioNeto: number;
  productoId: number; productoDescripcion: string; productoCantidad: number | null;
  /** el mejor precio que el producto ya tiene en otra cotización, si lo hay */
  precioActual: number | null; proveedorActual: string | null;
  /** precioActual − precioNeto (positivo = conviene); null si el producto aún no tiene precio */
  ahorro: number | null;
  puntaje: number;
  /** lo que cambia entre lo pedido y lo ofrecido, en palabras */
  diferencias: string[];
  /** otros ítems que piden exactamente lo mismo y no tienen precio en esta cotización: la decisión vale también para ellos */
  iguales: number[];
}

export interface EntradaPorDecidir {
  productos: Array<ProductoPareo & { subestado: string }>;
  lineas: LineaPareo[];
  /** asignaciones ya guardadas */
  itemsGuardados: Array<{ cotizacionId: number; productoId: number; precioBase: number | null }>;
  proveedorDe?: (cotizacionId: number) => string;
  /** claves ya decididas (sirve, no sirve, solo aquí): no se vuelven a ofrecer */
  decididas: Set<string>;
  umbral?: number;
}

export const UMBRAL_POR_DECIDIR = 0.3;
/** Por debajo de esta parte del mejor precio no es otro modelo: es un accesorio o un precio mal leído (el juego de terminales de $7.183 por el medidor de $469.600). */
export const PARTE_MINIMA_DEL_PRECIO = 0.1;
const RE_KIT_REPUESTO = /\b(?:kit|set|juego)\s+de\s+(?:repuesto|recambio)s?\b/i;
const SE_PUEDE_MOVER = new Set(['PENDIENTE', 'COTIZANDO']);

export const claveCaso = (cotizacionId: number, productoId: number, lineaTexto: string) =>
  `${cotizacionId}:${productoId}:${String(lineaTexto).toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, ' ').trim().slice(0, 80)}`;

/** La clave que tendría el mismo caso en otro producto. */
export const claveDe = (c: Pick<CasoPorDecidir, 'tipo' | 'cotizacionId' | 'lineaTexto'>, productoId: number) =>
  `${c.tipo === 'OTRO_MODELO' ? '' : `${c.tipo}:`}${claveCaso(c.cotizacionId, productoId, c.lineaTexto)}`;

/** ¿La línea ya es el precio de algún producto de su cotización? (mismo precio neto guardado) */
const yaAsignada = (l: LineaPareo, items: EntradaPorDecidir['itemsGuardados']) =>
  items.some(i => i.cotizacionId === l.cotizacionId && i.precioBase != null && l.precioNeto != null && Math.abs(i.precioBase - l.precioNeto) <= Math.max(2, l.precioNeto * 0.01));

// «Toldo vela (HDPE)» y «Toldo vela de 9 x 7 metros» sí pueden ser lo mismo; «juego de resortes» y «juego giratorio» no: cada uno tiene una
// palabra que el otro niega. Solo se pregunta si las palabras de un nombre están todas en el otro.
const palabrasDe = (x: string) => new Set((String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]{4,}/g) ?? []).filter(w => !/^(metro|metros|unidad|unidades)$/.test(w)));
const contenido = (a: string, b: string) => { const x = palabrasDe(a), y = palabrasDe(b); const [menor, mayor] = x.size <= y.size ? [x, y] : [y, x]; return menor.size > 0 && [...menor].every(w => mayor.has(w)); };

export function detectarPorDecidir(e: EntradaPorDecidir): CasoPorDecidir[] {
  const umbral = e.umbral ?? UMBRAL_POR_DECIDIR;
  const movibles = e.productos.filter(p => SE_PUEDE_MOVER.has(p.subestado));
  const mejorPorProducto = new Map<number, { precio: number; cotizacionId: number }>();
  for (const i of e.itemsGuardados) {
    if (i.precioBase == null || !(i.precioBase > 0)) continue;
    const m = mejorPorProducto.get(i.productoId);
    if (!m || i.precioBase < m.precio) mejorPorProducto.set(i.productoId, { precio: i.precioBase, cotizacionId: i.cotizacionId });
  }
  const out: CasoPorDecidir[] = [];
  for (const l of e.lineas) {
    if (l.esFlete || l.precioNeto == null || !(l.precioNeto > 0) || yaAsignada(l, e.itemsGuardados)) continue;
    let mejor: { p: (typeof movibles)[number]; puntaje: number } | null = null;
    for (const p of movibles) {
      const { puntaje, choca } = puntajeLineaProducto(l.linea, { id: p.id, descripcion: p.descripcion, cantidad: p.cantidad }, undefined, { penalizar: false });
      if (choca || puntaje < umbral) continue;
      if (choqueDeFamilia(p.descripcion, l.descripcion)) continue;   // diésel ≠ gasolina, sumergible ≠ centrífuga…: eso no es una equivalencia que se decida
      if (esRepuestoDelProducto(p.descripcion, l.descripcion) || (RE_KIT_REPUESTO.test(l.descripcion) && !RE_KIT_REPUESTO.test(p.descripcion))) continue;   // «Kit de repuesto beta/X» no es la dosificadora
      if (!mejor || puntaje > mejor.puntaje) mejor = { p, puntaje };
    }
    if (!mejor) continue;
    const clave = claveCaso(l.cotizacionId, mejor.p.id, l.descripcion);
    if (e.decididas.has(clave)) continue;
    // El producto ya tiene esta cotización asignada con otra línea del mismo proveedor: no se ofrece (ya hay una opción de este proveedor).
    if (e.itemsGuardados.some(i => i.cotizacionId === l.cotizacionId && i.productoId === mejor!.p.id)) continue;
    const actual = mejorPorProducto.get(mejor.p.id) ?? null;
    const ahorro = actual ? Math.round(actual.precio - l.precioNeto) : null;
    // Solo vale la pena decidir si el producto no tiene precio o si esta línea es más barata que la mejor que ya tiene.
    if (ahorro != null && ahorro <= 0) continue;
    if (actual && l.precioNeto < actual.precio * PARTE_MINIMA_DEL_PRECIO) continue;
    const diferencias = conflictosMedibles(conEquivalenciaNominal(mejor.p.descripcion), conEquivalenciaNominal(l.descripcion)).map(c => c.texto);
    out.push({
      tipo: 'OTRO_MODELO', clave, cotizacionId: l.cotizacionId, proveedor: e.proveedorDe?.(l.cotizacionId) ?? l.proveedor,
      lineaTexto: l.descripcion, lineaCantidad: l.cantidad, lineaUnidad: l.unidad, precioNeto: Math.round(l.precioNeto),
      productoId: mejor.p.id, productoDescripcion: mejor.p.descripcion, productoCantidad: mejor.p.cantidad,
      precioActual: actual ? Math.round(actual.precio) : null, proveedorActual: actual ? (e.proveedorDe?.(actual.cotizacionId) ?? null) : null,
      ahorro, puntaje: Math.round(mejor.puntaje * 100) / 100, diferencias, iguales: [],
    });
  }
  // DUDAS DE CÁLCULO Y DE REPARTO: el sistema no elige por su cuenta, lo pregunta (18-dic-2026, pedido del dueño).
  const caso = (tipo: TipoCaso, l: LineaPareo, p: (typeof movibles)[number], precio: number, puntaje: number) => {
    const clave = `${tipo}:${claveCaso(l.cotizacionId, p.id, l.descripcion)}`;
    if (e.decididas.has(clave)) return;
    const actual = mejorPorProducto.get(p.id) ?? null;
    out.push({
      tipo, clave, cotizacionId: l.cotizacionId, proveedor: e.proveedorDe?.(l.cotizacionId) ?? l.proveedor,
      lineaTexto: l.descripcion, lineaCantidad: l.cantidad, lineaUnidad: l.unidad, precioNeto: Math.round(precio),
      productoId: p.id, productoDescripcion: p.descripcion, productoCantidad: p.cantidad,
      precioActual: actual ? Math.round(actual.precio) : null, proveedorActual: actual ? (e.proveedorDe?.(actual.cotizacionId) ?? null) : null,
      ahorro: null, puntaje: Math.round(puntaje * 100) / 100, diferencias: [], iguales: [],
    });
  };
  const precioDe = (cotizacionId: number, productoId: number) => e.itemsGuardados.find(i => i.cotizacionId === cotizacionId && i.productoId === productoId)?.precioBase ?? null;
  for (const l of e.lineas) {
    if (l.esFlete || l.precioNeto == null || !(l.precioNeto > 0)) continue;
    for (const p of movibles) {
      const guardado = precioDe(l.cotizacionId, p.id);
      const parecido = () => puntajeLineaProducto(l.linea, { id: p.id, descripcion: p.descripcion, cantidad: p.cantidad }, undefined, { penalizar: false });
      if (guardado != null) {
        // Rollo por metro: hoy vale precio × largo del rollo; si cotizan algo más de metros que los pedidos, lo que se paga por rollo es otro.
        const largo = Math.round(guardado / l.precioNeto), pide = Number(p.cantidad) || 0;
        if (largo > 1 && pide > 0 && l.cantidad != null && Math.abs(guardado - l.precioNeto * largo) <= Math.max(2, guardado * 0.005)
          && new RegExp(`(^|[^0-9.,])${largo}\\s*(m|mt|mts|metros?|kg|kgs|l|lt|lts|litros?)\\b`, 'i').test(p.descripcion)
          && l.cantidad > largo * pide && l.cantidad <= largo * pide * 1.15) caso('POR_METRO', l, p, l.precioNeto * l.cantidad / pide, 1);
        continue;
      }
      // Ítem sin precio en esta cotización y muy parecido a una línea que ya se usó en otro.
      // Con descuento global lo guardado es el precio impreso, no el neto: vale cualquiera de los dos.
      if (!yaAsignada(l, e.itemsGuardados) && !(l.precioDoc != null && yaAsignada({ ...l, precioNeto: l.precioDoc }, e.itemsGuardados))) continue;
      const { puntaje, choca } = parecido();
      if (!choca && puntaje >= 0.4 && contenido(p.descripcion, l.descripcion) && !choqueDeFamilia(p.descripcion, l.descripcion)
        // «¿Es el mismo producto?» solo se pregunta si la medida y el material calzan: la tubería de 75 mm no es la de 90.
        && mismaMedida(p.descripcion, l.descripcion) && !choqueDeMaterial(p.descripcion, l.descripcion)) caso('MISMA_LINEA', l, p, l.precioNeto, puntaje);
    }
  }
  // Una sola pregunta por línea para los ítems que piden lo mismo (y para la misma cotización subida dos veces).
  const libre = (cotizacionId: number, productoId: number) => !e.itemsGuardados.some(i => i.cotizacionId === cotizacionId && i.productoId === productoId);
  const unicos: CasoPorDecidir[] = [];
  for (const c of out) {
    const suyo = movibles.find(p => p.id === c.productoId)!;
    const igualQue = (x: CasoPorDecidir) => x.tipo === c.tipo && x.proveedor === c.proveedor && x.lineaTexto === c.lineaTexto && x.precioNeto === c.precioNeto && mismoItem(movibles.find(p => p.id === x.productoId)!, suyo);
    if (unicos.some(igualQue)) continue;
    if (c.tipo !== 'POR_METRO') c.iguales = movibles.filter(p => p.id !== c.productoId && mismoItem(p, suyo) && libre(c.cotizacionId, p.id) && !e.decididas.has(claveDe(c, p.id))).map(p => p.id);
    unicos.push(c);
  }
  // Primero lo que más ahorra; después lo que no tiene precio; dentro de cada grupo, lo más parecido.
  return unicos.sort((a, b) => (b.ahorro ?? -1) - (a.ahorro ?? -1) || b.puntaje - a.puntaje);
}

/** Modelo para la equivalencia de la empresa: el primer código con letras y números («HC151+», «6SR27-10»); si no hay, las 3 primeras palabras. */
export function patronDeLinea(lineaTexto: string): string {
  const t = String(lineaTexto).replace(/^\s*\d+\s+/, '').trim();
  const cod = t.match(/\b(?=[A-Z0-9+\-/.]*[A-Z])(?=[A-Z0-9+\-/.]*\d)[A-Z0-9][A-Z0-9+\-/.]{2,}/i);
  if (cod) return cod[0].replace(/[.,;]+$/, '').slice(0, 120);
  return t.split(/\s+/).slice(0, 3).join(' ').slice(0, 120);
}
