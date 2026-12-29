// app/lib/antecedentes-core.ts
// ANTECEDENTES DEL AUDITOR, núcleo PURO (dueño, 28-dic-2026): lo que el equipo cotizó y costeó en las licitaciones que SÍ se postularon, y cómo
// terminaron. El asistente lo consulta antes de recomendar. Solo informa: lo que sirvió en otra licitación puede no cumplir en esta.
import { palabrasClave, puntajeLineaProducto } from '@/app/lib/compras-cotizacion-emparejar';
import { choqueDeFamilia } from '@/app/lib/compras-pareo-global-core';
import { motivoUtil } from '@/app/lib/memoria-equipo-core';

export type Resultado = 'ganada' | 'perdida' | 'esperando resultado' | 'desierta o revocada';
export interface CotizacionAntes { proveedor: string | null; producto: string; estado: string; motivo: string | null; ficha: boolean }
export interface ProductoAntes { nombre: string; cantidad: number | null; costoNeto: number | null; ventaNeta: number | null; adjudicadoNeto: number | null; cotizaciones: CotizacionAntes[] }
export interface OfertaRecibida { nuestra: boolean; rechazada: boolean; monto: number | null }
export interface Postulada {
  /** De quién es: solo un admin ve las de los demás. */
  asignadoA?: number | null;
  licitacion: string; /** De qué era la licitación: «carro de transporte» no dice que era para trasplantar árboles. */ nombre?: string | null; organismo: string | null; cierre: string; resultado: Resultado;
  ofertadoNeto: number | null; adjudicadoNeto: number | null; ganadores: string[]; oferentes: number | null;
  /** Mercado Público la adjudicó como una sola línea: el total adjudicado y lo que ofertamos son comparables. */
  comparable: boolean;
  /** Las ofertas de la apertura, de todos los oferentes. Vacío si no se han leído. */
  ofertas: OfertaRecibida[];
  productos: ProductoAntes[];
}

export function resultadoDe(estado: string): Resultado {
  return estado === 'ADJUDICADA' ? 'ganada' : estado === 'PERDIDA' ? 'perdida' : estado === 'DESIERTA' || estado === 'REVOCADA' ? 'desierta o revocada' : 'esperando resultado';
}

const normal = (s: string | null) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(spa|s\.?p\.?a\.?|s\.?a\.?|ltda\.?|limitada|eirl)(?=\s|$)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const pct = (n: number) => Math.round(n * 1000) / 10;

/** «MOBILIARIO: LOCKER 1 PUERTA - marca» → «LOCKER 1 PUERTA». */
const nombreCorto = (t: string) => t.trim().split(/ - |[\r\n]/)[0].replace(/^[^:]{3,25}:\s*/, '').trim() || t;
/** La palabra que dice QUÉ es: la primera que no sea un envase o un conjunto («par de guantes» → guantes). */
const principal = (t: string) => [...palabrasClave(t)].find(p => !/^\d|^(par|set|kit|juego|pack|caja|bolsa|saco|unidad|sistema|equipo|adquisicion|adquirir|compra|suministro|provision|requiere|licitacion)(e?s)?$/.test(p));

/** Qué tan parecido es: el mismo producto principal y casi las mismas palabras, sin mezclar familias. 0 = no sirve de antecedente. */
export function parecido(buscado: string, antes: string): number {
  const [a, b] = [buscado, antes].map(nombreCorto);
  const que = principal(a);
  // Sin esto «Abrazadera para tubo de PVC» traía una tijera corta tubo.
  if (!que || !palabrasClave(b).has(que) || choqueDeFamilia(a, b)) return 0;
  const { puntaje } = puntajeLineaProducto({ descripcion: b, cantidad: null, precioUnitario: null, descuentoPct: null, total: null }, { id: 0, descripcion: a });
  return puntaje >= 0.5 ? puntaje : 0;
}

/** Cómo quedó nuestra oferta frente a las demás. Son hechos de la apertura, no la causa: esa la dice el acta. */
export function comoQuedamos(p: Postulada) {
  if (p.ofertas.some(o => o.nuestra && o.rechazada)) return { nuestra_oferta: 'rechazada en la apertura (no se evaluó)' };
  const montos = p.ofertas.filter(o => !o.rechazada && o.monto).map(o => o.monto!);
  const nuestro = p.ofertas.find(o => o.nuestra)?.monto;
  // Lo adjudicado tiene que calzar con una oferta completa; si no, los totales no cubren lo mismo.
  if (!p.comparable || !nuestro || montos.length < 2 || !p.adjudicadoNeto || !montos.some(m => Math.abs(m / p.adjudicadoNeto! - 1) < 0.01)) return {};
  return {
    nuestro_lugar_por_precio: `${1 + montos.filter(m => m < nuestro).length} de ${montos.length} (1 = la más barata)`,
    oferta_mas_baja_neto: Math.min(...montos), la_oferta_ganadora_era_la_mas_barata: p.adjudicadoNeto <= Math.min(...montos) * 1.01,
  };
}

/** Tres o más líneas con el mismo precio: el organismo adjudicó con un valor de relleno (2585-28-LE26 puso $12.972 a todo). No es un precio. */
export function sinPrecioDeRelleno<T extends { montoUnitario?: number }>(lineas: T[]): T[] {
  return lineas.filter(l => lineas.filter(x => Number(x.montoUnitario) === Number(l.montoUnitario)).length < 3);
}

/** El balance de las perdidas en que se puede comparar el total. '' si son pocas para decir algo. */
export function balancePerdidas(postuladas: Postulada[]): string {
  const c = postuladas.filter(p => p.resultado === 'perdida').map(p => ({ p, q: comoQuedamos(p) })).filter(x => x.q.nuestro_lugar_por_precio);
  if (c.length < 10) return '';
  const eramosMasBaratos = c.filter(x => x.p.ofertas.find(o => o.nuestra)!.monto! < x.p.adjudicadoNeto! * 0.99).length;
  return `De ${c.length} licitaciones perdidas en que se pueden comparar los totales, en ${c.filter(x => x.q.la_oferta_ganadora_era_la_mas_barata).length} ganó la oferta más barata y en ${eramosMasBaratos} la nuestra era más barata que la ganadora.`;
}

/** Perdida y adjudicada por varias líneas: los totales no cubren lo mismo, así que no se entregan. */
const resumenPostulada = (p: Postulada) => ({
  licitacion: p.licitacion, licitacion_de: p.nombre || undefined, organismo: p.organismo, cierre: p.cierre, resultado: p.resultado, oferentes: p.oferentes,
  ...(p.resultado === 'perdida' && !p.comparable ? {} : { ofertamos_total_neto: p.ofertadoNeto, adjudicado_total_neto: p.adjudicadoNeto }), // Dicho entero: con solo «ganó la más barata: no», Haiku contó como perdida una que ganamos (759-30-LE26).
  quien_gano: p.resultado === 'ganada' ? 'NOSOTROS' : p.resultado === 'perdida' ? `otro: ${p.ganadores.join(', ') || 'sin nombre guardado'}` : 'todavía nadie o quedó sin efecto',
  ...comoQuedamos(p),
  ofertamos_sobre_el_ganador_pct: p.resultado === 'perdida' && p.comparable && p.ofertadoNeto && p.adjudicadoNeto ? pct(p.ofertadoNeto / p.adjudicadoNeto - 1) : undefined,
});

export function productosParecidos(buscado: string, postuladas: Postulada[], max = 4) {
  return postuladas.flatMap(p => {
    // Un solo producto por licitación (el más parecido): si no, una lista larga tapa a las demás.
    const [mejor] = p.productos.filter(x => x.costoNeto || x.adjudicadoNeto).map(x => ({ x, s: parecido(buscado, x.nombre) })).filter(m => m.s > 0).sort((a, b) => b.s - a.s);
    return mejor ? [{ p, ...mejor }] : [];
  }).sort((a, b) => b.s - a.s || b.p.cierre.localeCompare(a.p.cierre)).slice(0, max).map(({ p, x }) => ({
    ...resumenPostulada(p), producto: x.nombre.slice(0, 160), cantidad: x.cantidad, costo_unitario_neto: x.costoNeto, venta_unitaria_neta: x.ventaNeta, adjudicado_unitario_neto: x.adjudicadoNeto,
    margen_pct: x.costoNeto && x.ventaNeta ? pct(1 - x.costoNeto / x.ventaNeta) : null,
    cotizaciones_que_vio_el_auditor: x.cotizaciones.filter(c => c.estado !== 'descartada' || motivoUtil(c.motivo)).slice(0, 5)
      .map(c => ({ proveedor: c.proveedor, producto: c.producto, estado: c.estado, tenia_ficha: c.ficha, ...(c.estado === 'descartada' ? { se_descarto_por: c.motivo } : {}) })),
  }));
}

/** En qué postuladas el Auditor ya había visto una cotización de este proveedor. */
export function historialProveedor(proveedor: string, postuladas: Postulada[]) {
  const n = normal(proveedor);
  if (n.length < 4) return null;
  const veces = postuladas.filter(p => p.productos.some(x => x.cotizaciones.some(c => c.estado !== 'descartada' && normal(c.proveedor) === n)));
  return {
    proveedor, licitaciones_en_que_lo_cotizamos: veces.length,
    ganadas: veces.filter(p => p.resultado === 'ganada').length, perdidas: veces.filter(p => p.resultado === 'perdida').length,
    ultimas: veces.slice(0, 5).map(p => `${p.licitacion} (${p.resultado})`),
  };
}
