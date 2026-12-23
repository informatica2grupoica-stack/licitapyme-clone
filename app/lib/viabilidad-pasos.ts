// Pestañas de la Viabilidad que hay que ver antes de decidir (dueño, 22-dic-2026): lista ÚNICA para la vista, la guía del negocio y el
// bloqueo del servidor. Puro (sin red ni BD). Cada pestaña vista queda en el historial como sección `viab_<id>`.

export const PASOS_VIABILIDAD = [
  { id: 'resumen', label: '¿Conviene?', titulo: '¿Nos conviene?', guia: 'El veredicto, dónde se decide y lo que falta confirmar.' },
  { id: 'admisibilidad', label: 'Requisitos', titulo: '¿Podemos participar?', guia: 'Marca cada requisito. Si uno no se cumple, la oferta queda fuera.' },
  { id: 'ganar', label: 'Cómo ganar', titulo: '¿Cómo ganamos?', guia: 'En qué se reparte el puntaje y qué conviene ofertar.' },
  { id: 'productos', label: 'Qué cotizar', titulo: '¿Qué hay que cotizar?', guia: 'Presupuesto y lista de productos.' },
  { id: 'plazos', label: 'Plazos y multa', titulo: '¿Cuándo entregamos y qué arriesgamos?', guia: 'Hitos, plazo de entrega y multas.' },
  { id: 'preparacion', label: 'Preparar', titulo: 'Preparar la oferta', guia: 'Lo que hay que juntar antes de postular.' },
] as const;
export type PasoViabilidad = (typeof PASOS_VIABILIDAD)[number]['id'];

export const seccionDePaso = <P extends PasoViabilidad>(id: P) => `viab_${id}` as const;

/** «A, B y C». */
export const enLista = (xs: readonly string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

/** Lo que falta ver, por su nombre. Los informes antiguos (sin `_schema: 'v4'`) no tienen estas pestañas: basta con haber abierto Viabilidad. */
export function faltaVerViabilidad(esV4: boolean, secciones: Iterable<string>): string[] {
  const vistas = new Set(secciones);
  if (!esV4) return vistas.has('viabilidad') ? [] : ['Viabilidad'];
  return PASOS_VIABILIDAD.filter(p => !vistas.has(seccionDePaso(p.id))).map(p => p.label);
}
