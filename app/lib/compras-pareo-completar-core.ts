// app/lib/compras-pareo-completar-core.ts
// LO QUE EL PAREO PUEDE TERMINAR SOLO, sin IA y sin preguntar. Núcleo PURO (sin BD). Un ítem puede tener VARIAS cotizaciones: todas las que sirven quedan
// guardadas como opción de la comparación de precios. Casos seguros:
//  · OTRA_OPCION: el pareo eligió una cotización principal y dejó esta como alternativa ya validada (medida, modelo, familia).
//  · MISMA_OFERTA: otra cotización trae el mismo modelo que este ítem ya tiene cotizado.
//  · MODELO: el producto nombra un modelo y UNA línea de la cotización trae ese mismo modelo, sin nada que lo contradiga.
//  · REPETIDO: las bases piden dos veces lo mismo, con el mismo texto («Rotomartillo. Solo entrega»), y la cotización ya le puso precio a uno.
// Solo AGREGA precios donde esa cotización no tenía: no cambia ni quita nada, no toca lo que movió una persona ni productos que ya avanzaron.
import { atributosDe, conflictosMedibles, palabrasClave, puntajeLineaProducto } from '@/app/lib/compras-cotizacion-emparejar';
import {
  PULGADA_A_MM_TUBERIA, choqueDeFamilia, conEquivalenciaNominal, esRepuestoDelProducto, precioBaseAGuardar, precioDeLinea,
  type AlternativaPareo, type CotizacionPareo, type EquivalenciaFamilia, type ItemGuardado, type LineaPareo, type ProductoPareo,
} from '@/app/lib/compras-pareo-global-core';

const pegado = (s: string): string => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

/** ¿Las bases piden lo mismo en los dos ítems? Mismo texto (sin contar espacios, comas ni tildes) y misma unidad. */
export const mismoItem = (a: { descripcion: string; unidad?: string | null }, b: { descripcion: string; unidad?: string | null }): boolean =>
  pegado(a.descripcion).length >= 6 && pegado(a.descripcion) === pegado(b.descripcion) && pegado(a.unidad ?? '') === pegado(b.unidad ?? '');

const RE_MEDIDA = /(?:(\d+)[\s-]+)?(\d+)\s*\/\s*(\d+)\s*(["”″]|pulg\w*)|(\d+(?:[.,]\d+)*)\s*(mm|["”″]|pulg\w*|hp|kva|kw|w)(?![a-z0-9])/gi;
const numero = (t: string): number => Number(/^\d{1,3}(?:\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t.replace(',', '.'));
/** Todos los números de un texto, sueltos: «D63», «1/2», «8,5», «4 1/2». */
function numeros(t: string): number[] {
  const out: number[] = [];
  for (const m of t.matchAll(/(?:(\d+)[\s-]+)?(\d+)\s*\/\s*(\d+)/g)) out.push(Number(m[2]) / Number(m[3]), Number(m[1] ?? 0) + Number(m[2]) / Number(m[3]));
  for (const m of t.replace(/\d+\s*\/\s*\d+/g, ' ').matchAll(/\d+(?:[.,]\d+)*/g)) out.push(numero(m[0]));
  return out;
}
/** Las medidas que escribe el pedido (mm, pulgadas, HP, kW) están todas en la línea. «75 mm» ≠ «D63»; «1/2"» = «1/2» = «20 mm» en tubería. Sin medidas en el pedido: true. */
export function mismaMedida(pedido: string, linea: string): boolean {
  const suyos = numeros(String(linea));
  const esta = (...vs: number[]) => vs.some(v => suyos.some(n => Math.abs(n - v) <= Math.max(1e-6, v * 1e-3)));
  for (const m of String(pedido).matchAll(RE_MEDIDA)) {
    const unidad = (m[4] ?? m[6]).toLowerCase();
    const v = m[2] ? Number(m[1] ?? 0) + Number(m[2]) / Number(m[3]) : numero(m[5]);
    const enMm = /^(?:["”″]|pulg)/.test(unidad) ? PULGADA_A_MM_TUBERIA.find(([p]) => Math.abs(p - v) < 1e-6)?.[1] : null;
    if (!esta(v, ...(enMm ? [enMm] : []), ...(unidad === 'w' ? [v / 1000] : unidad === 'kw' ? [v * 1000, v / 1000] : []))) return false;
  }
  return true;
}

export interface EntradaCompletar {
  productos: Array<ProductoPareo & { subestado: string }>;
  lineas: LineaPareo[]; cotizaciones: CotizacionPareo[];
  /** lo que ya está guardado, contando lo que acaba de escribir el pareo */
  items: Array<ItemGuardado & { cumple?: string | null; detalle?: string | null }>;
  /** cotizaciones que una persona repartió a mano: ahí manda la persona */
  cotizacionesDeUnaPersona: Set<number>;
  /** `cotizacion:producto` donde una persona ya dijo «no sirve» */
  noSirve?: Set<string>;
  equivalencias?: EquivalenciaFamilia[];
  /** lo que el pareo validó y no eligió como principal */
  alternativas?: AlternativaPareo[];
  descuentoSobreTotal?: Map<number, number>;
}
export interface Completado { cotizacionId: number; productoId: number; precioBase: number; cumple: string; detalle: string; por: 'OTRA_OPCION' | 'MODELO' | 'MISMA_OFERTA' | 'REPETIDO' }

/** La línea de la cotización de donde salió un precio guardado: por el precio y, con varias iguales, la que más se parece al producto. */
export function lineaDelPrecio(lineas: LineaPareo[], base: number, descripcion: string): LineaPareo | null {
  const mismas = lineas.filter(l => !l.esFlete && [l.precioNeto, l.precioDoc].some(p => p != null && Math.abs(p - base) <= Math.max(2, base * 0.005)));
  const parecido = (l: LineaPareo) => puntajeLineaProducto(l.linea, { id: 0, descripcion }).puntaje;
  return mismas.length < 2 ? mismas[0] ?? null : mismas.map(l => ({ l, n: parecido(l) })).sort((a, b) => b.n - a.n)[0].l;
}
/** Un modelo que identifica de verdad: letras y números, 5 o más («pq128c», «gda6500e»). «PE100» o «ISO4427» son material y norma, no modelo. */
const esPreciso = (m: string) => m.length >= 5 && !/^(?:pe|pn|ppr|pvc|iso|din|astm|aisi|nch|sdr|sch)-?\d+$/i.test(m) && /[a-z]/i.test(m) && /\d/.test(m);

export function completarPareo(e: EntradaCompletar): Completado[] {
  const movibles = e.productos.filter(p => p.subestado === 'PENDIENTE' || p.subestado === 'COTIZANDO');
  const k = (c: number, p: number) => `${c}:${p}`;
  const guardado = new Map(e.items.filter(i => i.precioBase != null && i.precioBase > 0).map(i => [k(i.cotizacionId, i.productoId), i]));
  const ocupado = new Set(e.items.map(i => k(i.cotizacionId, i.productoId)));
  const out: Completado[] = [];
  const poner = (x: Completado) => { out.push(x); ocupado.add(k(x.cotizacionId, x.productoId)); guardado.set(k(x.cotizacionId, x.productoId), { ...x }); };
  const libre = (c: number, p: number) => !ocupado.has(k(c, p)) && !e.noSirve?.has(k(c, p));

  // Los modelos se sacan UNA vez por texto: con 85 cotizaciones y 146 productos, repetirlo por cada par tomaba 12 segundos.
  const modelosDe = new Map(movibles.map(p => [p.id, [...atributosDe(p.descripcion).modelos]]));
  const gemelos = new Map(movibles.map(p => [p.id, e.productos.filter(q => q.id !== p.id && mismoItem(q, p))]));
  const mismoModelo = (a: string[], b: string[]) => a.some(x => b.some(y => x === y || x.startsWith(y) || y.startsWith(x)));

  // Otras cotizaciones del mismo ítem que el pareo validó: la más barata de cada cotización.
  const cotDe = new Map(e.cotizaciones.map(c => [c.id, c])), movible = new Set(movibles.map(p => p.id)), lineaDe = new Map(e.lineas.map(l => [l.codigo, l]));
  for (const a of [...(e.alternativas ?? [])].sort((x, y) => x.precioUnitarioClp - y.precioUnitarioClp)) {
    if (!cotDe.has(a.cotizacionId) || !movible.has(a.productoId) || e.cotizacionesDeUnaPersona.has(a.cotizacionId) || !libre(a.cotizacionId, a.productoId)) continue;
    poner({ cotizacionId: a.cotizacionId, productoId: a.productoId, precioBase: precioBaseAGuardar(a.precioUnitarioClp, e.descuentoSobreTotal?.get(a.cotizacionId)), cumple: 'INFERIOR_NEGOCIABLE', por: 'OTRA_OPCION',
      detalle: `Otra opción para este ítem: «${lineaDe.get(a.linea)?.descripcion.slice(0, 120) ?? a.linea}». ${/no alcanza/.test(a.motivo) ? 'Ojo: la cantidad cotizada ya se usó en otro ítem.' : 'Revisa que cumpla.'}`.slice(0, 480) });
  }

  const lineasDe = new Map(e.cotizaciones.map(c => [c.id, e.lineas.filter(l => l.cotizacionId === c.id && !l.esFlete && l.precioNeto != null && l.precioNeto > 0)]));
  /** Los modelos que cada ítem ya tiene cotizados, con su precio. */
  const ofrecidos = new Map<number, Array<{ modelo: string; precio: number }>>();
  for (const p of movibles) for (const i of e.items) {
    if (i.productoId !== p.id || !(i.precioBase != null && i.precioBase > 0)) continue;
    const l = lineaDelPrecio(lineasDe.get(i.cotizacionId) ?? [], i.precioBase, p.descripcion);
    if (l) ofrecidos.set(p.id, [...(ofrecidos.get(p.id) ?? []), ...[...atributosDe(l.descripcion).modelos].filter(esPreciso).map(modelo => ({ modelo, precio: i.precioBase! }))]);
  }

  for (const c of e.cotizaciones) {
    if (e.cotizacionesDeUnaPersona.has(c.id)) continue;
    const suyas = lineasDe.get(c.id)!.map(l => ({ l, modelos: [...atributosDe(l.descripcion).modelos] }));
    for (const p of movibles) {
      if (!libre(c.id, p.id)) continue;
      const conEse = suyas.filter(x => mismoModelo(modelosDe.get(p.id)!, x.modelos));
      if (conEse.length !== 1) continue;   // dos líneas con ese código: puede ser el mismo modelo en dos presentaciones
      const l = conEse[0].l;
      if ( esRepuestoDelProducto(p.descripcion, l.descripcion) || choqueDeFamilia(p.descripcion, l.descripcion, e.equivalencias)) continue;
      if (conflictosMedibles(conEquivalenciaNominal(p.descripcion), conEquivalenciaNominal(l.descripcion)).some(x => x.grave || x.superior) || !mismaMedida(p.descripcion, l.descripcion)) continue;
      const suyasP = palabrasClave(p.descripcion);
      if (![...palabrasClave(l.descripcion)].some(w => suyasP.has(w))) continue;
      const pr = precioDeLinea(p, l, c, null);
      if (pr) poner({ cotizacionId: c.id, productoId: p.id, precioBase: precioBaseAGuardar(pr.precio, e.descuentoSobreTotal?.get(c.id)), cumple: 'INFERIOR_NEGOCIABLE', por: 'MODELO',
        detalle: `Asignado solo: la línea «${l.descripcion.slice(0, 120)}» trae el mismo modelo que se pide.${pr.nota ? ` ${pr.nota}.` : ''}`.slice(0, 480) });
    }
    for (const p of movibles) {
      if (!libre(c.id, p.id)) continue;
      const de = ofrecidos.get(p.id) ?? [];
      const esas = suyas.filter(x => x.modelos.some(m => de.some(o => o.modelo === m)));
      if (esas.length !== 1) continue;
      const l = esas[0].l, pr = precioDeLinea(p, l, c, null), antes = de.find(o => esas[0].modelos.includes(o.modelo))!;
      // El mismo modelo a menos de un tercio o a más del triple es un accesorio o un precio mal leído.
      if (!pr || pr.precio < antes.precio / 3 || pr.precio > antes.precio * 3 || esRepuestoDelProducto(p.descripcion, l.descripcion)) continue;
      // Mismo modelo pero 15 HP donde piden 30, o diésel por gasolina: no.
      if (choqueDeFamilia(p.descripcion, l.descripcion, e.equivalencias) || conflictosMedibles(conEquivalenciaNominal(p.descripcion), conEquivalenciaNominal(l.descripcion)).some(x => x.grave)) continue;
      poner({ cotizacionId: c.id, productoId: p.id, precioBase: precioBaseAGuardar(pr.precio, e.descuentoSobreTotal?.get(c.id)), cumple: 'INFERIOR_NEGOCIABLE', por: 'MISMA_OFERTA',
        detalle: `Asignado solo: «${l.descripcion.slice(0, 120)}» es el mismo modelo que este ítem ya tiene en otra cotización.${pr.nota ? ` ${pr.nota}.` : ''}`.slice(0, 480) });
    }
    for (const p of movibles) {
      if (!libre(c.id, p.id)) continue;
      const iguales = gemelos.get(p.id)!.filter(q => guardado.has(k(c.id, q.id)));
      // Dos precios para el mismo texto = el proveedor ofreció dos modelos: no se sabe cuál va, decide una persona.
      if (!iguales.length || new Set(iguales.map(q => Math.round(guardado.get(k(c.id, q.id))!.precioBase!))).size > 1) continue;
      const igual = iguales[0], de = guardado.get(k(c.id, igual.id))!;
      poner({ cotizacionId: c.id, productoId: p.id, precioBase: de.precioBase!, cumple: de.cumple || 'INFERIOR_NEGOCIABLE', por: 'REPETIDO',
        detalle: `Mismo ítem repetido en las bases: se usa el precio que esta cotización ya tiene para el otro (${igual.cantidad ?? '?'} un.).${de.detalle ? ` ${de.detalle}` : ''}`.slice(0, 480) });
    }
  }
  return out;
}
