// app/lib/viabilidad-v4/adjudicacion.ts
// P1 · CÓMO SE ADJUDICA — una sola pregunta: ¿el conjunto de líneas se puede repartir entre
// proveedores distintos? El modelo, el lector de cláusula y los detectores del código solo
// REPORTAN EVIDENCIAS con su frase; esta función aplica la tabla de decisión aprobada por CA.
//
// Cambios de fondo respecto de la v3:
//  · Sin default a GLOBAL: sin evidencia (o con evidencia en conflicto) el resultado es NO_CLARO,
//    y GLOBAL también exige evidencia. Arica salió GLOBAL contra "adjudicar total o parcialmente".
//  · Solo la API decide por conteo (1 línea en la API = GLOBAL). El manifiesto del modelo NO
//    participa: un manifiesto mal leído decidía la adjudicación.
//  · "Suma alzada" es el tipo de precio del contrato: evidencia DÉBIL, nunca decide (Cholchol:
//    Art. 4 "contrato a suma alzada" y aun así es por línea).
//  · Una evidencia cuenta solo si su frase se encontró en los documentos y el chequeo semántico
//    confirmó que sostiene su tipo.

export const TIPOS_EVIDENCIA = [
  'COTIZAR_TOTALIDAD', 'ADJUDICA_GLOBAL', 'ADJUDICA_POR_LINEA', 'TOTAL_O_PARCIAL', 'OFERTA_POR_BIEN',
  'DESIERTA_POR_LINEA', 'PRESUPUESTO_POR_LINEA', 'SUMA_ALZADA', 'FORMULARIO_TOTAL', 'FORMULARIO_POR_LINEA',
  'FORMULARIOS_SEPARADOS', 'EVALUACION_POR_ITEM', 'GARANTIA_O_PLAZO_POR_LINEA',
] as const;
export type TipoEvidencia = typeof TIPOS_EVIDENCIA[number];

type Lado = 'GLOBAL' | 'POR_LINEAS';
type Peso = 'DECISIVA' | 'FUERTE' | 'FUERTE_CON_RESPALDO' | 'DEBIL';

export const CATALOGO: Record<TipoEvidencia, { lado: Lado; peso: Peso; afirmacion: string; texto: string }> = {
  COTIZAR_TOTALIDAD:         { lado: 'GLOBAL',     peso: 'DECISIVA', afirmacion: 'Las bases obligan a ofertar todas las líneas o ítems', texto: 'obliga a ofertar todas las líneas' },
  ADJUDICA_GLOBAL:           { lado: 'GLOBAL',     peso: 'DECISIVA', afirmacion: 'Las bases adjudican todo a un solo oferente', texto: 'se adjudica todo a un solo oferente' },
  ADJUDICA_POR_LINEA:        { lado: 'POR_LINEAS', peso: 'DECISIVA', afirmacion: 'Las bases adjudican por línea, ítem, lote o bien', texto: 'se adjudica por línea' },
  TOTAL_O_PARCIAL:           { lado: 'POR_LINEAS', peso: 'DECISIVA', afirmacion: 'El organismo puede adjudicar solo una parte de lo licitado', texto: 'puede adjudicar total o parcialmente' },
  OFERTA_POR_BIEN:           { lado: 'POR_LINEAS', peso: 'DECISIVA', afirmacion: 'El oferente puede ofertar uno o más bienes por separado', texto: 'se puede ofertar uno o más bienes por separado' },
  DESIERTA_POR_LINEA:        { lado: 'POR_LINEAS', peso: 'DECISIVA', afirmacion: 'Una línea puede declararse desierta por separado', texto: 'una línea puede quedar desierta por separado' },
  PRESUPUESTO_POR_LINEA:     { lado: 'POR_LINEAS', peso: 'FUERTE',   afirmacion: 'Cada línea tiene su propio monto disponible', texto: 'cada línea tiene su propio presupuesto' },
  FORMULARIOS_SEPARADOS:     { lado: 'POR_LINEAS', peso: 'FUERTE_CON_RESPALDO', afirmacion: '', texto: 'hay un formulario económico por línea' },
  FORMULARIO_POR_LINEA:      { lado: 'POR_LINEAS', peso: 'DEBIL',    afirmacion: 'El formulario económico pide un precio por cada línea', texto: 'el formulario pide precio por línea' },
  EVALUACION_POR_ITEM:       { lado: 'POR_LINEAS', peso: 'DEBIL',    afirmacion: 'Los criterios de evaluación se aplican por ítem o línea', texto: 'se evalúa por línea' },
  GARANTIA_O_PLAZO_POR_LINEA:{ lado: 'POR_LINEAS', peso: 'DEBIL',    afirmacion: 'Las bases piden garantía o plazo por cada línea', texto: 'piden garantía o plazo por línea' },
  SUMA_ALZADA:               { lado: 'GLOBAL',     peso: 'DEBIL',    afirmacion: 'El contrato es a suma alzada', texto: 'contrato a suma alzada (tipo de precio)' },
  FORMULARIO_TOTAL:          { lado: 'GLOBAL',     peso: 'DEBIL',    afirmacion: 'El formulario económico pide un precio total', texto: 'el formulario pide un total' },
};

export interface EvidenciaAdj {
  tipo: TipoEvidencia;
  cita: { documento?: string; numeral?: string; frase?: string; pagina?: number | null; verificada?: boolean; semantica?: string };
  origen: 'modelo' | 'clausula' | 'detector';
  /** La frase la reconoció el código palabra por palabra (adjudicacion-frases.ts): el chequeo de sentido con IA no la descarta. */
  literal?: boolean;
  /** true si la frase se encontró y el chequeo semántico no la descartó (lo fija el código). */
  cuenta?: boolean;
  motivo_no_cuenta?: string;
  /** COTIZAR_TOTALIDAD que en realidad pide completar cada línea que se oferte (ver totalidadDentroDeLinea). */
  completar_cada_linea?: boolean;
}

export type ResultadoAdj = 'GLOBAL' | 'POR_LINEAS' | 'NO_CLARO';

export interface DecisionAdjudicacion {
  resultado: ResultadoAdj;
  regla_aplicada: number;            // 1..7 de la tabla
  motivo: string;
  cotizar_100: 'SI' | 'POR_LINEA' | 'POR_CONFIRMAR';
  cotizar_100_texto: string;
  evidencias_decisivas: EvidenciaAdj[];
  pregunta_foro: string | null;
}

export function esTipoEvidencia(x: unknown): x is TipoEvidencia {
  return TIPOS_EVIDENCIA.includes(String(x ?? '').toUpperCase() as TipoEvidencia);
}

// COTIZAR_TOTALIDAD es «ofertar TODAS las líneas». La frase que exige todos los productos de CADA línea, lote
// o ítem que se oferte no lo es: es «completar cada línea». Caso real 4697-25-LP26 (27-oct-2026): «Licitación
// por Línea», 2 líneas con presupuesto propio, y «el no ofertar un producto del lote quedará fuera» la volvía
// GLOBAL por la regla 2 (12 informes así en la BD: «en cada línea», «en su respectiva línea», «línea ofertada»).
// «Ofertar y valorizar CADA BIEN requerido» es lo mismo (1028897-42-LP26, 28-oct-2026: por línea con presupuesto
// propio, salía GLOBAL). Solo con el verbo de ofertar: «la ficha técnica de cada producto» no lo es (1013353-36-LP26).
// «La familia completa» / «los equipos que conforman la familia» es lo mismo: la familia es la línea
// (1057898-103-LP26: «Puede postular por una o más líneas de familias»).
// Los «listados de adjudicación» son líneas (1434-38-LE26, 01-dic-2026: «la totalidad de los bienes de un listado»).
// «Del listado» NO entra: suele ser la lista única de la licitación, y ahí sí es ofertar todo.
// «Dentro de UNA línea» (5513-8-LE26) y «cuando una línea contenga más de un insumo… los incluidos en esta» (1057422-42-LE26) también.
const TOTALIDAD_EN_LINEA = /\blistado (ofertado|a ofertar)\b|l[ií]nea a ofertar|\buna l[ií]nea( de licitaci[oó]n)? contenga|\b(cada|su respectiva|una misma|la misma|dentro de la|dentro de una|de la|del|en una|por)\s+(l[ií]nea|lote|[ií]tem)(?![a-záéíóúñ])|l[ií]neas? ofertadas?|l[ií]nea (que|a la que)\b|\b(ofert|valoriz|cotiz)[a-záéíóúñ]*\s+(y\s+[a-záéíóúñ]+\s+)?cada\s+(bien|producto|art[ií]culo)(?![a-záéíóúñ])|\bla familia\b|\b(cada|de un|un mismo|por|su respectivo) listado\b|l[ií]nea postulada|\buna determinada l[ií]nea|\ben las l[ií]neas que|por la l[ií]nea|compon[a-z]+ las l[ií]neas|adjudicaci[oó]n en l[ií]neas|\b(por|cada|del) (grupo|canasta)\b|a los que (se )?postul/i;
const TOTALIDAD_DE_TODO = /(totalidad|todas) (de )?las l[ií]neas|(totalidad|todos) (de )?los listados|adjudicaci[oó]n ser[aá] global|por el todo|un (solo|[uú]nico) (oferente|proveedor)|oferta global/i;
// «Todas las líneas DEL ÍTEM AL QUE desea ofertar» (1110404-77-LP26, 1110404-218-LP26: repartidas entre 3 proveedores).
const PERMITE_SEPARAR = /por separado|o bien|\b(del|de la|de cada) ([ií]tem|l[ií]nea|lote|grupo) (al|a la) que/i;
export function totalidadDentroDeLinea(frase: string): boolean {
  if (!TOTALIDAD_EN_LINEA.test(frase)) return false;
  return !TOTALIDAD_DE_TODO.test(frase) || PERMITE_SEPARAR.test(frase);
}

// Una frase COTIZAR_TOTALIDAD tiene que hablar de ofertar TODO. Casos reales (28-oct-2026) donde la IA etiquetó
// así frases que no lo dicen y la regla 2 volvía GLOBAL licitaciones por línea: «oferta seria, única y ajustada a
// estas Bases» (2744-38-LE26), «Ofertar de acuerdo a lo requerido» (734-63-LE26), «la sumatoria de los ítems de
// los presupuestos detallados», «todas las partidas y adicionales… necesarias» y una tabla de plazos (701426-14-LP26).
// «Totalidad de las especificaciones» (1291-27-LE26) o «de los formularios» (1180825-17-LP26) habla de papeles, no de productos.
const TOTALIDAD_DE_PAPELES = /(la totalidad de|tod[oa]s) (las|los) (especificaciones|formularios|antecedentes|documentos|requisitos|gastos|costos)/gi;
const HABLA_DE_TOTALIDAD = /totalidad|cantidad total de (los )?(productos|bienes|[ií]tems?|art[ií]culos)|\btod[oa]s\s+(l[oa]s\s+)?(l[ií]neas|[ií]tems?|productos|bienes|art[ií]culos|materiales|equipos|elementos|lotes)\b|100\s*%|complet[oa]s?\b|parcial|[ií]ntegr|\b(el|al)\s+total\s+(global\s+)?de\b|\btodo\b|un (solo|[uú]nico) (oferente|proveedor)|\balgun[oa] de\b/i;
export function hablaDeTotalidad(frase: string): boolean {
  return HABLA_DE_TOTALIDAD.test(frase.replace(TOTALIDAD_DE_PAPELES, ' '));
}

// «Un solo oferente POR familia/línea/lote» adjudica cada línea por separado: no es ADJUDICA_GLOBAL
// (1057898-103-LP26: «seleccionando a un solo oferente por familia de equipos y/o equipamiento»).
// Igual «Cada grupo se adjudicará íntegramente a un solo oferente» (1057448-57-LE26).
const UNO_POR_LINEA = /un (solo|[uú]nico) (oferente|proveedor) por (cada )?(l[ií]nea|lote|familia|[ií]tem|grupo)|\bcada (l[ií]nea|lote|familia|[ií]tem|grupo) se adjudicar/i;

// ADJUDICA_GLOBAL tiene que decir que es UNO SOLO o que es TODO. «Se adjudicará al oferente que obtenga el mayor puntaje» (4469-279-L126,
// 4473-23-LE26, 2704-93-LE26) está en casi todas las bases, también en las que van por línea; y «declarar desierta la licitación»
// (1057541-50-LE26) no dice nada de a cuántos se adjudica (21-dic-2026).
// «Adjudicación simple» a secas tampoco: en Mercado Público dice que cada línea va a UN proveedor. 1028897-42-LP26 y 1057858-3-LP26 lo dicen y se
// adjudicaron a 3 y a 4 proveedores (22-dic-2026). Con su explicación sí: «simple, es decir, se adjudicará a un oferente» (1057937-19-LE26).
const HABLA_DE_UNO_O_TODO = /simple[^.;]{0,60}\ba un[oa]? (oferente|proveedor|proponente|oferta)\b|\b(un|una)\s+(s[oó]l[oa]|[uú]nic[oa]|adjudicad[oa])\b|s[oó]lo un[oa]?\b|\b[uú]nic[oa]\b|adjudicaci[oó]n\s+(de tipo\s+)?["“]?(global|total)|\bglobal|por el (total|todo)\b|(evaluaci[oó]n|adjudicaci[oó]n)[^.]{0,40}\btotal\b|totalidad|[ií]ntegr|indivisible|\btod[oa]s\s+(l[oa]s?\s+)?(l[ií]neas|[ií]tems?|productos|bienes|servicios)/i;
export function hablaDeAdjudicarTodoAUno(frase: string): boolean {
  return HABLA_DE_UNO_O_TODO.test(frase);
}

// DESIERTA_POR_LINEA tiene que nombrar la parte. «Declarar desierta la licitación» (4142-9-LE26, 3141-6-LE26) es la frase de siempre
// para TODO el proceso, y las volvía por línea (21-dic-2026).
const NOMBRA_PARTE_DESIERTA = /l[ií]neas?\b|[ií]tems?\b|\blotes?\b|\bgrupos?\b|rubro|familia|categor[ií]a|partida|listado|parcial/i;

// «Se adjudicará cada ítem al proponente…» (3587-24-LP26) y «Adjudicación múltiple» (1057822-57-LE26) lo dicen con todas sus letras: el
// chequeo de sentido con IA a veces las rechaza y a veces no. Con la frase literal decide el código.
const LITERAL_POR_LINEA = /adjudic[a-záéíóúñ]*\s+(?:[a-záéíóúñ]+\s+){0,5}?(por|cada)\s+(cada\s+)?(l[ií]nea|[ií]tem|lote)(?![a-záéíóúñ])|adjudicaci[oó]n m[uú]ltiple/i;
const esLiteralPorLinea = (e: EvidenciaAdj) => e.tipo === 'ADJUDICA_POR_LINEA' && LITERAL_POR_LINEA.test(e.cita.frase || '') && !/\bno\b/i.test(e.cita.frase || '');

// TOTAL_O_PARCIAL tiene que decir que se puede adjudicar UNA PARTE. Caso real 1024-61-LP26 (13-nov-2026): la IA
// etiquetó así la frase tipo de las bases MOP «Se adjudicará a la o las propuestas más ventajosas» y la licitación
// salió POR_LINEAS, aunque el Anexo 2 pide un solo «VALOR TOTAL DE SU OFERTA». Revisadas las 73 frases guardadas:
// «aceptar cualquiera de las ofertas o rechazarlas todas» (2744-38), «adjudicar a cualquiera de las ofertas»
// (3748-24) tampoco lo dicen; y «total o parcial» de descargos, multas, incumplimientos o inadmisibilidad
// (3587-24, 3996-47, 4559-37, 634-96, 2711-27) no habla de adjudicar.
const HABLA_DE_PARTE = /parcial|\bparte\b|\balgun[oa]s?\b|\bvari[oa]s\b|l[ií]neas?\b|[ií]tems?\b|\blotes?\b|categor[ií]a|cobertura|m[uú]ltiple|m[aá]s de un[oa]?\b|\b(dos|uno|una) o m[aá]s (oferentes|proveedores|proponentes)|independiente|separad|distint/i;
const PARCIAL_DE_OTRA_COSA = /subcontrat|descargo|acog|multa|sanci[oó]n|incumplim|inadmisib|temerari|riesgos/i;
export function hablaDeAdjudicarParte(frase: string): boolean {
  return HABLA_DE_PARTE.test(frase) && !PARCIAL_DE_OTRA_COSA.test(frase);
}

// ADJUDICA_POR_LINEA tiene que nombrar la unidad que se adjudica aparte. Caso real 1024-61-LP26 (13-nov-2026, 2.º
// análisis): la IA citó la tabla de ACOPIO («Rol Camino … A-65 … 333 un Barreras de hormigón A-760 … 133 un») como
// «se adjudica por línea». De 234 frases guardadas que cuentan, solo 4 no nombran línea/ítem/lote/rubro/grupo/
// familia/categoría/partida/opción ni «más de un proveedor»: esa tabla y «se adjudicará a la que ofrezca…»
// (2403-77-LE26). Las frases de los detectores ya salen de patrones curados: no pasan por este filtro.
const NOMBRA_UNIDAD = /l[ií]neas?\b|\blistados\b|(cada|por) listado\b|[ií]tems?\b|\blotes?\b|rubro|\bgrupos?\b|familia|categor[ií]a|partida|opci[oó]n(es)?\s*(n[°º.]?\s*)?\d|m[uú]ltiple|separad|independiente|m[aá]s de un[oa]?\s+(oferente|proveedor|proponente)|distintos\s+(oferentes|proveedores)|por\s+(cada\s+)?(bien|producto|equipo)/i;
export function nombraUnidadDeAdjudicacion(frase: string): boolean {
  return NOMBRA_UNIDAD.test(frase);
}

/** Marca qué evidencias cuentan: frase verificada en los documentos y semántica no negativa. */
export function marcarEvidenciasQueCuentan(evs: EvidenciaAdj[]): EvidenciaAdj[] {
  for (const e of evs) {
    if (e.literal) { e.cuenta = true; continue; } // la leyó y la filtró el código en adjudicacion-frases.ts
    if (e.origen === 'detector' && (e.tipo === 'FORMULARIOS_SEPARADOS' || e.tipo === 'FORMULARIO_TOTAL' || e.tipo === 'FORMULARIO_POR_LINEA')) {
      // Salen de los nombres de archivo / estructura del formulario: no hay frase que verificar.
      e.cuenta = true; continue;
    }
    if (!e.cita?.frase || e.cita.verificada === false) { e.cuenta = false; e.motivo_no_cuenta = 'la frase no se encontró en los documentos'; continue; }
    if ((e.cita.semantica === 'NO' || e.cita.semantica === 'PARCIAL') && !esLiteralPorLinea(e)) { e.cuenta = false; e.motivo_no_cuenta = 'la frase no sostiene lo que dice el tipo de evidencia'; continue; }
    if (e.tipo === 'ADJUDICA_GLOBAL' && UNO_POR_LINEA.test(e.cita.frase)) {
      e.cuenta = false; e.motivo_no_cuenta = 'adjudica un oferente por cada línea, no todo a uno'; continue;
    }
    if (e.tipo === 'ADJUDICA_GLOBAL' && !hablaDeAdjudicarTodoAUno(e.cita.frase)) {
      e.cuenta = false; e.motivo_no_cuenta = 'la frase no dice que se adjudique todo a uno solo'; continue;
    }
    if (e.tipo === 'DESIERTA_POR_LINEA' && !NOMBRA_PARTE_DESIERTA.test(e.cita.frase)) {
      e.cuenta = false; e.motivo_no_cuenta = 'habla de declarar desierta toda la licitación, no una línea'; continue;
    }
    if (e.tipo === 'ADJUDICA_POR_LINEA' && e.origen !== 'detector' && !nombraUnidadDeAdjudicacion(e.cita.frase)) {
      e.cuenta = false; e.motivo_no_cuenta = 'la frase no nombra qué se adjudica por separado (línea, ítem, lote…)'; continue;
    }
    if (e.tipo === 'TOTAL_O_PARCIAL' && !hablaDeAdjudicarParte(e.cita.frase)) {
      e.cuenta = false; e.motivo_no_cuenta = 'la frase no dice que se pueda adjudicar una parte'; continue;
    }
    if (e.tipo === 'COTIZAR_TOTALIDAD' && !hablaDeTotalidad(e.cita.frase)) {
      e.cuenta = false; e.motivo_no_cuenta = 'la frase no dice que haya que ofertar todo'; continue;
    }
    if (e.tipo === 'COTIZAR_TOTALIDAD' && totalidadDentroDeLinea(e.cita.frase)) {
      e.cuenta = false; e.completar_cada_linea = true;
      e.motivo_no_cuenta = 'pide completar cada línea que se oferte, no ofertar todas las líneas'; continue;
    }
    e.cuenta = true;
  }
  return evs;
}

// Evidencia válida de que las bases licitan VARIAS líneas adjudicadas por separado: «N líneas» (N ≥ 2) en una frase
// ADJUDICA_POR_LINEA, o un presupuesto propio por línea. Con eso la API de 1 ítem no manda (la API agrupa).
const N_LINEAS = /\b(?:[2-9]|\d{2,})\s+l[ií]neas|\b(?:dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince)\s+l[ií]neas/i;
// También cuando la frase lo deja ver: «una o ambas líneas» (2793-182-LE26), «se adjudicará por grupos: Grupo 1, 2 y 3» (1057509-299-LR26), o las
// nombra numeradas («LÍNEA N°1, LÍNEA N°2, LÍNEA N°3», 1057509-345-LE26: 1 línea en Mercado Público, adjudicada a 2 proveedores) y además dice
// que se adjudica por línea. De 2.031 licitaciones de 1 línea adjudicadas, solo 14 se repartieron: la regla 1 sigue siendo la norma.
const AMBAS = /\bun[oa] o amb[oa]s (l[ií]neas?|[ií]tems?|grupos?|lotes?)/i;
function numeradas(validas: EvidenciaAdj[]): number {
  const n = new Set<string>();
  for (const e of validas) for (const m of String(e.cita?.frase || '').matchAll(/\b(l[ií]nea|grupo|lote)\s*(?:n\s*[°º.]*\s*)?(\d{1,2})(?!\d)/gi)) n.add(String(Number(m[2])));
  return n.size;
}
function variasLineasEnBases(validas: EvidenciaAdj[]): boolean {
  const porLinea = validas.filter(e => CATALOGO[e.tipo].lado === 'POR_LINEAS' && CATALOGO[e.tipo].peso === 'DECISIVA');
  if (porLinea.some(e => AMBAS.test(String(e.cita?.frase || '')))) return true;
  if (porLinea.length && (numeradas(validas) >= 2 || validas.some(e => e.tipo === 'PRESUPUESTO_POR_LINEA' && /\bl[ií]nea\s*n?\s*[°º.]*\s*\d/i.test(String(e.cita?.frase || ''))))) return true;
  return validas.some(e => (e.tipo === 'ADJUDICA_POR_LINEA' && N_LINEAS.test(String(e.cita?.frase || '')))
    || (e.tipo === 'PRESUPUESTO_POR_LINEA' && e.origen !== 'detector'));
}

// «Podrá ofertar en una o más líneas» y «se podrá adjudicar a uno o dos proveedores» dicen que se elige. Si además piden «la totalidad de los
// productos», es la de cada línea que se oferte (1288419-11-LE26, 808211-8-LE26). Decisión del dueño, 21-dic-2026.
const PERMITE_ELEGIR_LINEAS = /(ofert|postul|cotiz|particip|presentar)[^.;]{0,60}\b(una|un|uno)\s+(o|y\/o|u)\s+(m[aá]s|vari[oa]s|ambos|ambas|algun[oa]s)[^.;]{0,20}\b(l[ií]neas?|[ií]tems?|lotes?|grupos?|familias?|listados?)|(ofert|postul|cotiz|particip)[^.;]{0,40}\b(algun[oa]s?\s+o\s+tod[oa]s|tod[oa]s\s+o\s+algun[oa]s?|(las|los) (l[ií]neas?|[ií]tems?|lotes?) que (desee|estime))|cada (l[ií]nea|[ií]tem|lote)[^.;]{0,60}(oferentes|proveedores)\s+distintos|adjudicar[^.;]{0,20}\ba\s+uno\s+o\s+(dos|m[aá]s)\s+(proveedores|oferentes)/i;
function permiteElegirLineas(validas: EvidenciaAdj[]): EvidenciaAdj[] {
  return validas.filter(e => CATALOGO[e.tipo].lado === 'POR_LINEAS' && PERMITE_ELEGIR_LINEAS.test(e.cita.frase || '') && !/\bno\b/i.test(e.cita.frase || ''));
}

// TOTAL_O_PARCIAL de plantilla: «se reserva el derecho de aceptar, total o parcialmente, cualquiera de las ofertas» no dice qué se reparte y no
// decide sola (decisión del dueño, 21-dic-2026). Sí decide la que nombra los bienes, las líneas o a varios proveedores: Arica 2585-87-LE26,
// «adjudicar total o parcialmente los bienes requeridos», confirmada por línea por un experto. «Cantidades menores» es rebajar unidades.
const REPARTO_CONCRETO = /(parcial(mente)?|\bparte)\b[^.;]{0,30}\b(bienes|productos|art[ií]culos|equip[a-z]*|materiales|servicios|l[ií]neas?|[ií]tems?|lotes?)\b|\b(l[ií]neas?|[ií]tems?|lotes?|grupos?|rubros?|familias?|categor[ií]as?|coberturas?)\b|\buno o (m[aá]s|vari[oa]s|dos)\b|m[aá]s de un[oa]?\b|\bvari[oa]s\b|distint[oa]s|\buna, (algunas|varias|m[aá]s)|ofertar (total o )?parcial|adjudicaci[oó]n (total o )?parcial/i;
const esPlantillaParcial = (e: EvidenciaAdj) => e.tipo === 'TOTAL_O_PARCIAL'
  && (!REPARTO_CONCRETO.test(e.cita.frase || '') || /cantidades menores/i.test(e.cita.frase || ''));

// «Segadora de discos 1 $9.950.000» (2929-27-LE26) es una fila con su precio, no el presupuesto de una línea. Si además el formulario pide
// UN total y nada más apunta a líneas, no alcanza para decidir (21-dic-2026).
function soloFilasConPrecio(presu: EvidenciaAdj[], validas: EvidenciaAdj[]): boolean {
  return presu.every(e => !NOMBRA_UNIDAD.test(e.cita.frase || '') && !/presupuest|disponible|m[aá]xim/i.test(e.cita.frase || ''))
    && validas.some(e => e.tipo === 'FORMULARIO_TOTAL')
    && !validas.some(e => e.tipo !== 'PRESUPUESTO_POR_LINEA' && CATALOGO[e.tipo].lado === 'POR_LINEAS');
}

/** Tabla de decisión de la especificación 1, P1 (en este orden). */
export function decidirAdjudicacion(evs: EvidenciaAdj[], lineasApi: number): DecisionAdjudicacion {
  const validas = evs.filter(e => e.cuenta);
  const de = (pred: (e: EvidenciaAdj) => boolean) => validas.filter(pred);
  const elige = permiteElegirLineas(validas);
  // Ofertar «todos los productos» pudiendo elegir líneas es completar cada una; solo «todas LAS LÍNEAS» o «un único oferente» lo contradice.
  const dentroDeLinea = (e: EvidenciaAdj) => e.tipo === 'COTIZAR_TOTALIDAD' && elige.length > 0 && !TOTALIDAD_DE_TODO.test(e.cita.frase || '');
  const decisivas = de(e => CATALOGO[e.tipo].peso === 'DECISIVA' && !esPlantillaParcial(e) && !dentroDeLinea(e));
  const derivados = (r: ResultadoAdj): Pick<DecisionAdjudicacion, 'cotizar_100' | 'cotizar_100_texto'> =>
    r === 'GLOBAL' ? { cotizar_100: 'SI', cotizar_100_texto: 'Cotizar el 100 % de las líneas' }
      : r === 'POR_LINEAS' ? { cotizar_100: 'POR_LINEA', cotizar_100_texto: 'Completar cada línea que se oferte' }
      : { cotizar_100: 'POR_CONFIRMAR', cotizar_100_texto: 'Por confirmar' };
  const pregunta = '¿Se puede ofertar y adjudicar por línea, o se debe ofertar la totalidad de las líneas a un solo proveedor?';
  const res = (resultado: ResultadoAdj, regla: number, motivo: string, usadas: EvidenciaAdj[] = []): DecisionAdjudicacion => ({
    resultado, regla_aplicada: regla, motivo, ...derivados(resultado), evidencias_decisivas: usadas,
    pregunta_foro: resultado === 'NO_CLARO' ? pregunta : null,
  });

  // 1. La API trae 1 línea → GLOBAL (si la API no respondió, se salta). Excepción: las bases dicen EXPRESAMENTE que
  //    hay varias líneas adjudicadas aparte (1172445-10-LE26, 20-nov-2026: la API trae un solo ítem «Proyectos de
  //    equipamiento», las bases «13 líneas… cada línea se adjudicará de manera independiente» con presupuesto por
  //    línea, y salía GLOBAL por esta regla).
  if (lineasApi === 1 && !variasLineasEnBases(validas)) return res('GLOBAL', 1, 'La API de Mercado Público trae una sola línea: no hay nada que repartir.');
  // 2. COTIZAR_TOTALIDAD gana aunque otra frase diga "se adjudica por línea".
  const totalidad = decisivas.filter(e => e.tipo === 'COTIZAR_TOTALIDAD');
  if (totalidad.length) return res('GLOBAL', 2, 'Las bases obligan a ofertar todas las líneas: se cotiza el 100 %.', totalidad);
  // 3 / 4. Decisivas.
  if (decisivas.length) {
    const lados = new Set(decisivas.map(e => CATALOGO[e.tipo].lado));
    if (lados.size === 1) {
      const lado = [...lados][0];
      return res(lado, 3, lado === 'GLOBAL' ? 'Las bases adjudican todo a un solo oferente.' : 'Las bases van por línea: se puede ofertar solo las que convengan.', decisivas);
    }
    return res('NO_CLARO', 4, 'Las bases traen frases que apuntan a lados distintos.', decisivas);
  }
  // 5. Sin decisivas, con PRESUPUESTO_POR_LINEA.
  const presu = de(e => e.tipo === 'PRESUPUESTO_POR_LINEA');
  if (presu.length && !soloFilasConPrecio(presu, validas)) return res('POR_LINEAS', 5, 'Cada línea tiene su propio presupuesto.', presu);
  // 6. FORMULARIOS_SEPARADOS + al menos otra señal hacia POR LÍNEA.
  const forms = de(e => e.tipo === 'FORMULARIOS_SEPARADOS');
  const respaldo = de(e => e.tipo !== 'FORMULARIOS_SEPARADOS' && CATALOGO[e.tipo].lado === 'POR_LINEAS');
  if (forms.length && respaldo.length) return res('POR_LINEAS', 6, 'Hay un formulario económico por línea y otra señal que lo respalda.', [...forms, ...respaldo]);
  // 6b. La frase de plantilla «total o parcialmente», respaldada por otra señal hacia POR LÍNEA.
  const plantilla = de(esPlantillaParcial);
  const apoyo = de(e => !esPlantillaParcial(e) && CATALOGO[e.tipo].lado === 'POR_LINEAS' && e.tipo !== 'PRESUPUESTO_POR_LINEA');
  if (plantilla.length && apoyo.length) return res('POR_LINEAS', 6, 'Las bases permiten adjudicar una parte y otra señal apunta a que es por línea.', [...plantilla, ...apoyo]);
  // 7. Solo débiles, formularios sin respaldo o nada.
  // NO hay regla «total único = GLOBAL» (probada y retirada el 13-nov-2026): 3328-82-LE26 cierra su anexo con un solo
  // NETO/IVA/TOTAL y se adjudicó a 4 proveedores (4 OC). El total al pie dice cómo se COTIZA, no a cuántos se adjudica.
  return res('NO_CLARO', 7, validas.length ? 'Solo hay señales débiles: no alcanzan para decidir.' : 'Las bases no dicen cómo se adjudica.');
}

// ─── La confirmación de una persona sobrevive al re-análisis ──────────────────────────────
// El visor permite confirmar la adjudicación (regla_aplicada = 'CONFIRMADA', ruta …/nivel). Hasta el 13-nov-2026
// el re-análisis pisaba el informe entero y esa confirmación se perdía (3328-82-LE26: confirmada POR_LINEAS por el
// equipo y bien confirmada, 4 OC). Ahora se conserva; lo que dijo la IA queda en `segun_ia` para comparar.
// Devuelve true si aplicó la confirmación (el llamador recalcula el nivel).
export function conservarConfirmacionAdjudicacion(nuevo: any, anterior: any): boolean {
  const prev = anterior?.adjudicacion;
  const valor = String(prev?.resultado || '').toUpperCase();
  if (!nuevo || prev?.regla_aplicada !== 'CONFIRMADA' || (valor !== 'GLOBAL' && valor !== 'POR_LINEAS')) return false;
  const adj = nuevo.adjudicacion || (nuevo.adjudicacion = {});
  adj.segun_ia = { resultado: adj.resultado ?? null, regla_aplicada: adj.regla_aplicada ?? null, motivo: adj.motivo ?? null };
  adj.resultado = valor;
  adj.regla_aplicada = 'CONFIRMADA';
  adj.motivo = String(prev.motivo || 'Confirmado en el visor.');
  if (prev.resultado_original) adj.resultado_original = prev.resultado_original;
  adj.cotizar_100 = valor === 'GLOBAL' ? 'SI' : 'POR_LINEA';
  adj.cotizar_100_texto = valor === 'GLOBAL' ? 'Cotizar el 100 % de las líneas' : 'Completar cada línea que se oferte';
  adj.pregunta_foro = null;
  if (nuevo.modalidad && typeof nuevo.modalidad === 'object') {
    if (valor === 'POR_LINEAS') nuevo.modalidad.tipo = 'por_linea';
    delete nuevo.modalidad.estado;
  }
  const conf = Array.isArray(anterior?.score_confirmaciones) ? anterior.score_confirmaciones.find((c: any) => c?.clave === 'adjudicacion') : null;
  if (conf) {
    const ya: any[] = Array.isArray(nuevo.score_confirmaciones) ? nuevo.score_confirmaciones : [];
    nuevo.score_confirmaciones = [...ya.filter(c => c?.clave !== 'adjudicacion'), conf];
  }
  return true;
}

// ─── Detectores existentes → evidencias tipadas ───────────────────────────────────────────
export interface SenalesDetectores {
  tipoAdjudicacionMultiple: string | null;
  licitacionTipoMultiple: string | null;
  ofertaSubconjunto: string | null;
  participacionParcialPorLinea: string | null;
  lenguajePorLinea: string | null;
  presupuestoPorLinea: string | null;
  formulariosPorArchivo: number[];
  cuadroPorLinea: string | null;
  totalUnico: boolean;
}

// licitacionTipoMultiple devuelve 'ancla" ... "evidencia': se verifica el trozo más largo.
const trozoMasLargo = (s: string) => s.split(/"\s*\.\.\.\s*"/).sort((a, b) => b.length - a.length)[0].trim();

/** Reasigna los detectores de la v3 como evidencias (especificación 1, P1, "Detectores que ya existen"). */
export function evidenciasDeDetectores(s: SenalesDetectores): EvidenciaAdj[] {
  const out: EvidenciaAdj[] = [];
  const ev = (tipo: TipoEvidencia, frase: string) => out.push({ tipo, origen: 'detector', cita: { documento: '', numeral: '', frase } });
  if (s.tipoAdjudicacionMultiple) ev('ADJUDICA_POR_LINEA', s.tipoAdjudicacionMultiple);
  if (s.licitacionTipoMultiple) ev('OFERTA_POR_BIEN', trozoMasLargo(s.licitacionTipoMultiple));
  if (s.ofertaSubconjunto) ev('OFERTA_POR_BIEN', s.ofertaSubconjunto);
  if (s.participacionParcialPorLinea) ev('OFERTA_POR_BIEN', s.participacionParcialPorLinea);
  if (s.lenguajePorLinea && s.lenguajePorLinea !== s.participacionParcialPorLinea) {
    // Decisiva si habla de adjudicar u ofertar por línea; débil si solo habla de evaluar.
    const soloEvalua = /evalu|puntaje|nota/i.test(s.lenguajePorLinea) && !/adjudic|ofert|postul/i.test(s.lenguajePorLinea);
    ev(soloEvalua ? 'EVALUACION_POR_ITEM' : 'ADJUDICA_POR_LINEA', s.lenguajePorLinea);
  }
  if (s.presupuestoPorLinea) ev('PRESUPUESTO_POR_LINEA', s.presupuestoPorLinea);
  if (s.formulariosPorArchivo.length >= 2) {
    out.push({ tipo: 'FORMULARIOS_SEPARADOS', origen: 'detector', cita: { documento: '', numeral: '', frase: `${s.formulariosPorArchivo.length} archivos de formulario económico, uno por línea (líneas ${s.formulariosPorArchivo.slice(0, 10).join(', ')})` } });
  }
  // cuadroPorLinea y totalUnico describen la estructura del formulario (no traen frase literal).
  if (s.cuadroPorLinea) out.push({ tipo: 'FORMULARIO_POR_LINEA', origen: 'detector', cita: { documento: '', numeral: '', frase: '' } });
  if (s.totalUnico) out.push({ tipo: 'FORMULARIO_TOTAL', origen: 'detector', cita: { documento: '', numeral: '', frase: '' } });
  return out;
}

/** Evidencias del modelo (adjudicacion.evidencias[]) saneadas a la forma interna. */
export function evidenciasDelModelo(arr: unknown, origen: EvidenciaAdj['origen'] = 'modelo'): EvidenciaAdj[] {
  if (!Array.isArray(arr)) return [];
  return arr.filter(e => e && typeof e === 'object' && esTipoEvidencia((e as any).tipo)).map((e: any) => ({
    tipo: String(e.tipo).toUpperCase() as TipoEvidencia,
    origen,
    cita: e.cita && typeof e.cita === 'object' ? e.cita : { documento: '', numeral: '', frase: String(e.frase || '') },
  }));
}

/** Quita evidencias repetidas (mismo tipo y misma frase normalizada). Conserva la primera. */
export function deduplicarEvidencias(evs: EvidenciaAdj[]): EvidenciaAdj[] {
  const vistas = new Set<string>();
  const n = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return evs.filter(e => {
    const k = `${e.tipo}|${n(String(e.cita?.frase || '')).slice(0, 120)}`;
    if (vistas.has(k)) return false;
    vistas.add(k);
    return true;
  });
}
