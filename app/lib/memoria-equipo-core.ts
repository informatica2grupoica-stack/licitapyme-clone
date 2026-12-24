// app/lib/memoria-equipo-core.ts
// MEMORIA DEL EQUIPO — núcleo PURO (sin BD ni IA). Compara lo que se está decidiendo ahora con lo que el equipo ya decidió en otras licitaciones:
// qué equivalente aceptó, cuál descartó y por qué, y qué precio de un proveedor corrigió. SOLO SUGIERE: lo que sirvió para un organismo puede no
// cumplir en otro, así que nada de aquí asigna ni aprueba.
import { atributosDe, conflictosMedibles, palabrasClave, puntajeLineaProducto } from '@/app/lib/compras-cotizacion-emparejar';
import { choqueDeFamilia } from '@/app/lib/compras-pareo-global-core';

export type TipoDecision = 'ACEPTADO' | 'DESCARTADO' | 'CORRECCION' | 'COTIZADO_AQUI';
export interface DecisionEquipo {
  /** estable entre cargas: sirve para que el equipo pida «no usar más» */
  clave: string;
  tipo: TipoDecision;
  negocioId: number; licitacion: string;
  /** lo que pedían las bases y lo que se ofreció */
  pedido: string; ofrecido: string;
  proveedor: string | null; motivo: string | null; por: string | null;
  /** AAAA-MM-DD */
  fecha: string;
}
export interface Consulta { pedido: string | null; ofrecido: string; proveedor?: string | null }

const limpio = (s: string) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export const claveDecision = (tipo: TipoDecision, negocioId: number, pedido: string, ofrecido: string): string =>
  `${tipo}:${negocioId}:${limpio(pedido).slice(0, 70)}:${limpio(ofrecido).slice(0, 70)}`;

/** Los motivos «error», «prueba», «línea equivocada» o «es una pieza del conjunto» explican un arreglo de la pantalla, no una decisión sobre el producto. */
export const motivoUtil = (m: string | null | undefined): boolean => {
  const t = limpio(m ?? '');
  return t.length >= 12 && !/\b(prueba|duplicad\w*|equivocad\w*|pieza (que|del))\b/.test(t);
};

/** Una medida MAYOR a la pedida puede servir para comprar, pero no es la misma exigencia: 63 mm y 75 mm son dos casos distintos. */
const otraMedida = (a: string, b: string): boolean => conflictosMedibles(a, b).some(c => c.grave || c.superior);

export const mismaExigencia = (a: string, b: string): boolean => {
  if (choqueDeFamilia(a, b) || otraMedida(a, b) || otraMedida(b, a)) return false;
  const { puntaje } = puntajeLineaProducto({ descripcion: b, cantidad: null, precioUnitario: null, descuentoPct: null, total: null }, { id: 0, descripcion: a });
  return puntaje >= 0.5;
};

/** ¿Es el mismo producto ofrecido? Mismo código de modelo, o casi todas las palabras del nombre más corto (mínimo 3: «Medidor de agua» calza con cualquiera), sin medidas que choquen. */
export function mismoOfrecido(a: string, b: string): boolean {
  const modelos = (t: string) => [...atributosDe(t).modelos].filter(m => m.length >= 4 && /\d/.test(m));
  const mb = new Set(modelos(b));
  if (modelos(a).some(m => mb.has(m))) return true;
  const [corto, largo] = [palabrasClave(a), palabrasClave(b)].sort((x, y) => x.size - y.size);
  const comunes = [...corto].filter(p => largo.has(p)).length;
  return comunes >= 3 && comunes / corto.size >= 0.8 && !otraMedida(a, b) && !otraMedida(b, a) && !conflictosMedibles(a, b).some(c => c.clase === 'modelo');
}

const mismoNombre = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const n = (s: string | null | undefined) => limpio(s ?? '').replace(/\b(spa|s p a|sa|s a|ltda|limitada|eirl)\b/g, '').replace(/\s+/g, ' ').trim();
  return n(a).length >= 4 && n(a) === n(b);
};

/** Lo ya decidido que se parece a esto: el mismo producto ofrecido para el mismo tipo de exigencia, y las correcciones a ese proveedor. Lo más nuevo primero. */
export function precedentesDe(c: Consulta, decisiones: DecisionEquipo[], max = 2): DecisionEquipo[] {
  const out: DecisionEquipo[] = [];
  for (const d of [...decisiones].sort((a, b) => b.fecha.localeCompare(a.fecha))) {
    if (d.tipo === 'CORRECCION') {
      if (!mismoNombre(c.proveedor, d.proveedor)) continue;
      if (d.pedido && !(c.pedido && mismaExigencia(d.pedido, c.pedido))) continue;   // con pedido: es de ese producto (precio por rollo, por caja)
    } else if (!c.pedido || !mismoOfrecido(d.ofrecido, c.ofrecido) || !mismaExigencia(d.pedido, c.pedido)) continue;
    if (out.some(x => x.tipo === d.tipo && x.licitacion === d.licitacion)) continue;
    out.push(d);
    if (out.length >= max) break;
  }
  return out;
}

export interface LineaPedida { filaId: string; detalle: string }
/** ¿A qué línea va esto según lo ya decidido? Solo si apunta a UNA línea: con dos iguales (cuatro pozómetros de 100 m) elige la persona. */
export function lineaPorMemoria(ofrecido: string, lineas: LineaPedida[], decisiones: DecisionEquipo[]): { filaId: string; decision: DecisionEquipo } | null {
  // Lo cotizado en este mismo negocio manda sobre lo de otras licitaciones.
  for (const tipo of ['COTIZADO_AQUI', 'ACEPTADO'] as const) {
    const halladas = new Map<string, DecisionEquipo>();
    for (const d of decisiones) {
      if (d.tipo !== tipo || !mismoOfrecido(d.ofrecido, ofrecido)) continue;
      for (const l of lineas) if (!halladas.has(l.filaId) && (tipo === 'COTIZADO_AQUI' ? limpio(l.detalle) === limpio(d.pedido) : mismaExigencia(d.pedido, l.detalle))) halladas.set(l.filaId, d);
    }
    if (halladas.size === 1) { const [[filaId, decision]] = [...halladas]; return { filaId, decision }; }
    if (halladas.size > 1) return null;
  }
  return null;
}

const corto = (s: string, n = 70) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const dia = (f: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };

export function textoPrecedente(d: DecisionEquipo): string {
  const donde = `${d.licitacion}${dia(d.fecha) ? ` (${dia(d.fecha)})` : ''}`;
  if (d.tipo === 'COTIZADO_AQUI') return `${d.proveedor || 'Un proveedor'} lo cotizó en este negocio para «${corto(d.pedido)}».`;
  if (d.tipo === 'ACEPTADO') return `Tu equipo ya lo eligió para «${corto(d.pedido)}» en ${donde}.`;
  if (d.tipo === 'DESCARTADO') return `Ya se descartó en ${donde}: ${corto(d.motivo || 'sin motivo anotado', 160)}`;
  return `En ${donde} se corrigió un precio de ${d.proveedor}: ${corto(d.motivo || '', 160)}`;
}

/** Bloque para la IA: solo lo que calza con los productos que se le preguntan. '' si no hay nada. */
export function memoriaParaIA(ofrecidos: string[], decisiones: DecisionEquipo[], max = 12): string {
  const utiles = decisiones.filter(d => d.tipo !== 'CORRECCION' && ofrecidos.some(o => mismoOfrecido(d.ofrecido, o))).slice(0, max);
  return utiles.map(d => `- «${corto(d.ofrecido, 110)}» para «${corto(d.pedido, 110)}»: ${d.tipo === 'DESCARTADO' ? `DESCARTADO (${corto(d.motivo || '', 140)})` : d.tipo === 'COTIZADO_AQUI' ? 'cotizado en esta misma licitación' : `aceptado en ${d.licitacion}`}`).join('\n');
}
