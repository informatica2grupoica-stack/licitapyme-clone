// DICCIONARIO DE FRASES DE IVA (dueño, 21-dic-2026; COT-30919 decía «Los precios incluyen IVA» y no se reconocía).
// Si una cotización lo dice de otra forma: agrega la frase a la lista que corresponda y su ejemplo en
// app/lib/__tests__/iva-frases.test.mts. Se escriben en minúscula, sin tildes y con «iva» sin puntos.

/** El documento dice que el precio YA lleva IVA. */
export const FRASES_IVA_INCLUIDO = [
  'incluid',          // incluido, incluida, incluidos, incluidas
  'incluye iva', 'incluyen iva', 'incluye el iva', 'incluyen el iva', 'incluyendo iva',
  'iva incl', 'iva inc.', 'con iva', 'c/iva', 'c/ iva',
  'precio final', 'total con', 'bruto',
];

/** El documento dice que al precio HAY QUE SUMARLE el IVA. */
export const FRASES_IVA_NETO = [
  'neto',
  '+ iva', '+iva', 'mas iva', 'sin iva', 'antes de iva', 'sin incluir iva',
  'no incluye', 'iva no incluid',
  'afecto', 'exento',
];

/** Negaciones: se borran antes de buscar «incluido», para que «no incluye IVA» no cuente como incluido. */
const NEGADAS = /\b(no|sin) (se )?(incluye[n]?|incluid[oa]?s?|incluir|incluyendo)( el)?( iva)?/g;

export function normalizarFrase(frase: string): string {
  return frase.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/i\.\s?v\.\s?a\.?/g, 'iva').replace(/\s+/g, ' ').trim();
}

export const diceIvaIncluido = (frase: string) => {
  const f = normalizarFrase(frase).replace(NEGADAS, ' ');
  return FRASES_IVA_INCLUIDO.some(x => f.includes(x));
};
export const diceIvaNeto = (frase: string) => {
  const f = normalizarFrase(frase);
  return FRASES_IVA_NETO.some(x => f.includes(x));
};
