// app/lib/respuesta-corta-core.ts
// RESPUESTA CORTA para que decida el asistente (pedido del dueño, 23-dic-2026): un color, una frase y, si existe, lo que el equipo ya decidió antes.
// PURO. Aquí llega solo lo que NO se asignó solo, así que nunca sale verde: amarillo = hay una duda; rojo = hay una razón concreta para que no sirva.
// El rojo lo pone el código (medida menor, material o familia que choca, o un descarte anterior), no la opinión de la IA.
import { atributosDe, conflictosMedibles, type ClaseMedida } from '@/app/lib/compras-cotizacion-emparejar';
import { choqueDeFamilia } from '@/app/lib/compras-pareo-global-core';
import { textoPrecedente, type DecisionEquipo } from '@/app/lib/memoria-equipo-core';

export interface RespuestaCorta {
  luz: 'amarillo' | 'rojo';
  texto: string;
  precedentes: Array<{ clave: string; texto: string; /** lo de este mismo negocio no se puede «olvidar» */ olvidable: boolean }>;
}

const MATERIALES: Array<Array<[string, RegExp]>> = [
  [['bronce', /\bbronce\b/i], ['latón', /\blat[oó]n\b/i]],
  [['acero inoxidable', /\binox(idable)?\b/i], ['acero galvanizado', /\bgalvanizad[oa]\b/i], ['aluminio', /\baluminio\b/i]],
];
/** «Piden bronce y ofrecen latón»: cada texto nombra UN solo material del grupo y no es el mismo. */
export function choqueDeMaterial(pedido: string, ofrecido: string): string | null {
  for (const grupo of MATERIALES) {
    const p = grupo.filter(([, re]) => re.test(pedido)), o = grupo.filter(([, re]) => re.test(ofrecido));
    if (p.length === 1 && o.length === 1 && p[0][0] !== o[0][0]) return `Piden ${p[0][0]} y ofrecen ${o[0][0]}.`;
  }
  return null;
}

/** Un catálogo «de 20 mm a 1600 mm» cubre la de 90: no es otra medida. */
export function loCubreElRango(pedido: string, ofrecido: string, clase: string): boolean {
  const p = atributosDe(pedido).medidas.get(clase as ClaseMedida), o = atributosDe(ofrecido).medidas.get(clase as ClaseMedida);
  if (!p || !o || o.length < 2) return false;
  const min = Math.min(...o.map(x => x.lo)), max = Math.max(...o.map(x => x.hi));
  return p.some(x => x.lo >= min && x.hi <= max);
}

/** `nombre`: marca, modelo y nombre, sin las características (que traen medidas de otras partes, como el embalaje). Una copla de 20 mm no va donde piden 110. */
export function respuestaCorta(p: { pedido: string | null; ofrecido: string; nombre?: string; duda: string; precedentes: DecisionEquipo[] }): RespuestaCorta {
  const precedentes = p.precedentes.map(d => ({ clave: d.clave, texto: textoPrecedente(d), olvidable: d.tipo !== 'COTIZADO_AQUI' }));
  const familia = p.pedido ? choqueDeFamilia(p.pedido, p.ofrecido) : null;
  const nombre = p.nombre ?? p.ofrecido;
  const medidas = p.pedido ? conflictosMedibles(p.pedido, nombre).filter(m => !loCubreElRango(p.pedido!, nombre, m.clase)) : [];
  const enPalabras = (t: string) => t.replace('la cotización dice', 'ofrecen');
  const menor = medidas.find(m => m.grave), mayor = medidas.find(m => m.superior);
  const choque = menor ? `Otra medida: ${enPalabras(menor.texto)}.` : p.pedido ? choqueDeMaterial(p.pedido, p.ofrecido) ?? (familia ? `No es lo mismo: ${familia}.` : null) : null;
  if (choque) return { luz: 'rojo', texto: choque, precedentes };
  // Un descarte solo pesa si nadie aceptó lo mismo después.
  if (p.precedentes.find(d => d.tipo === 'ACEPTADO' || d.tipo === 'DESCARTADO')?.tipo === 'DESCARTADO') return { luz: 'rojo', texto: 'Tu equipo ya lo descartó para algo parecido.', precedentes };
  return { luz: 'amarillo', texto: mayor ? `Medida distinta: ${enPalabras(mayor.texto)}. ${p.duda}` : p.duda, precedentes };
}
