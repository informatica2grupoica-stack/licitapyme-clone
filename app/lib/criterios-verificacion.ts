// app/lib/criterios-verificacion.ts
// NINGUNA PONDERACIÓN SE DA POR BUENA SOLO PORQUE LA DIJO LA IA. Módulo puro (sin IA ni BD), común a los dos
// motores de viabilidad.
//
// CASO REAL (30-nov-2026, 3920-26-LR26 y 324-57-LP26): el modelo devolvió 40 % precio · 15 % garantía · 30 % plazo,
// los números de un EJEMPLO que estaba escrito en el prompt. Las bases decían 35/20/20/10/5/5/5 y 50/20/18/3/3/3/3.
// La suma daba 100 y la cita existía (una frase cualquiera, sin porcentaje), así que nada lo frenó.
// Regla: cada ponderación debe estar escrita en las bases JUNTO al criterio al que se le asigna.

export interface CriterioAVerificar {
  nombre?: string;
  tema?: string;
  ponderacion_nominal?: number | string;
  ponderacion_efectiva?: number | string;
  subfactores?: unknown;
}

const normalizar = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Solo etiquetas HTML reales: con «<[^>]+>» un «<» suelto («< 5 días») borraba todo hasta el siguiente «>».
const RE_ETIQUETA = /<\/?[a-z][^<>]{0,300}>/gi;

// Las tablas del OCR vienen en HTML y en una sola línea: se dejan como «celda | celda» y una fila por línea.
export function textoPlano(texto: string): string {
  return normalizar(
    (texto || '')
      .replace(/<\/tr>/gi, '\n')
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(RE_ETIQUETA, ' ')
      .replace(/\$|\\mathrm|\\%|\\/g, m => (m === '\\%' ? '%' : ' ')),
  ).replace(/[ \t ]+/g, ' ');
}

const SINONIMOS: Record<string, string[]> = {
  PRECIO: ['precio', 'econom', 'monto', 'valor ofert'],
  PLAZO_ENTREGA: ['plazo', 'entrega'],
  GARANTIA: ['garant', 'post venta', 'postventa', 'post-venta'],
};

// Palabras que aparecen en cualquier criterio: no identifican a ninguno.
const VACIAS = new Set(['criterio', 'criterios', 'evaluacion', 'oferta', 'ofertas', 'oferente', 'puntaje', 'factor', 'cumplimiento',
  'presentacion', 'sobre', 'entre', 'otros', 'otras', 'para', 'segun', 'total', 'del', 'las', 'los', 'por', 'con', 'sin']);

function raices(c: CriterioAVerificar): string[] {
  const nombre = normalizar(String(c.nombre || ''));
  const propias = nombre.split(/[^a-z]+/).filter(p => p.length >= 4 && !VACIAS.has(p)).map(p => p.slice(0, 6));
  const tema = SINONIMOS[String(c.tema || '').toUpperCase()] || [];
  const extra = /precio|econom/.test(nombre) ? SINONIMOS.PRECIO : [];
  const todas = [...new Set([...propias, ...tema, ...extra])];
  // Un nombre hecho solo de palabras genéricas («Cumplimiento») se busca tal cual.
  return todas.length ? todas : nombre.split(/[^a-z]+/).filter(p => p.length >= 4).map(p => p.slice(0, 6));
}

const VENTANA_ANTES = 220;
const VENTANA_DESPUES = 160;

function formasDePeso(n: number): RegExp {
  const num = String(n).replace('.', '[.,]');
  const factor = (n / 100).toFixed(n % 1 === 0 ? 2 : 3).slice(2).replace(/0$/, '0?');
  return new RegExp(
    // «35%», «35,0 %», «35 puntos», «35 pts»
    `(?<![\\d.,])${num}(?:[.,]0+)?\\s*(?:%|por ?ciento|ptos?\\b|pts?\\b|puntos?\\b)`
    // factor de fórmula: «x 0,35», «* 0.35»
    + `|[x*×·]\\s*0[.,]${factor}(?!\\d)`
    // celda de una tabla que trae solo el número: «| 35 |»
    + `|\\|\\s*${num}\\s*(?=\\||\\n)`
    // tabla sin «%»: el número cierra la fila («Plazo de entrega. 30») o va solo en su línea. Lo de al lado debe nombrar el criterio.
    + `|(?<![\\d.,/-])${num}(?=[ ]?(?:\\n|$))`,
    'g',
  );
}

/** ¿Está escrita la ponderación `n` cerca del nombre (o tema) del criterio en alguno de los textos? */
export function pesoRespaldado(c: CriterioAVerificar, n: number, textosPlanos: string[]): boolean {
  const claves = raices(c);
  if (!claves.length) return false;
  for (const t of textosPlanos) {
    for (const m of t.matchAll(formasDePeso(n))) {
      const i = m.index ?? 0;
      const alrededor = t.slice(Math.max(0, i - VENTANA_ANTES), i + m[0].length + VENTANA_DESPUES);
      if (claves.some(k => alrededor.includes(k))) return true;
    }
  }
  return false;
}

/**
 * Con pauta en MÓDULOS («técnicos 60 %», adentro «currículum 20 %») un modelo puede entregar el peso FINAL (12) como
 * si fuera el escrito (2831-51-LR26 con glm-4.7: el control borraba la pauta entera, que estaba bien). Si el final
 * resulta de un peso escrito junto al criterio por el de un módulo escrito en las bases, se repone el escrito.
 * Solo cuando los finales suman 100 y los módulos también; modifica la lista.
 */
export function reponerPesoEscrito(criterios: CriterioAVerificar[], textos: string[]): void {
  const planos = textos.map(textoPlano);
  const total = (criterios || []).reduce((a, c) => a + (Number(c?.ponderacion_efectiva) || 0), 0);
  if (Math.abs(total - 100) > 0.5) return;
  const modulos = [...new Set(planos.flatMap(t => [...t.matchAll(/modulo[^\n%]{0,60}?(?<![\d.,])(\d{1,2}) ?%/g)].map(m => Number(m[1]))))];
  if (!modulos.some(a => modulos.some(b => a + b === 100))) return;
  const posibles = criterios.map(c => {
    const final = Number(c.ponderacion_efectiva) || 0;
    const dicho = Number(c.ponderacion_nominal) || 0;
    if (final <= 0 || (dicho > 0 && dicho !== final)) return null;
    const escritos = [...new Set(modulos.map(m => Math.round((final * 10000) / m) / 100))]
      .filter(k => k !== final && k <= 100 && Number.isInteger(k) && pesoRespaldado(c, k, planos));
    return escritos.length === 1 ? { c, escrito: escritos[0], suelto: !pesoRespaldado(c, final, planos) } : null;
  });
  // Basta un peso que no esté escrito para saber que se entregaron los finales: entonces se reponen todos (un «3» suelto
  // aparece en cualquier documento y dejaba ese criterio con el final).
  if (!posibles.some(p => p?.suelto)) return;
  for (const p of posibles) if (p) p.c.ponderacion_nominal = p.escrito;
}

export interface VerificacionCriterios {
  /** true = todas las ponderaciones declaradas (> 0) están escritas en las bases junto a su criterio. */
  ok: boolean;
  revisados: number;
  sin_respaldo: { nombre: string; ponderacion: number }[];
}

export function verificarPonderaciones(criterios: CriterioAVerificar[], textos: string[]): VerificacionCriterios {
  const planos = textos.map(textoPlano);
  let revisados = 0;
  const sin: VerificacionCriterios['sin_respaldo'] = [];
  for (const c of criterios || []) {
    const nominal = Number(c?.ponderacion_nominal) || 0;
    const efectiva = Number(c?.ponderacion_efectiva) || 0;
    if (nominal <= 0 && efectiva <= 0) continue;
    revisados++;
    // Con jerarquía (padre × relativa) basta con que esté escrita una de las dos.
    if (![nominal, efectiva].some(n => n > 0 && pesoRespaldado(c, n, planos))) {
      sin.push({ nombre: String(c.nombre || ''), ponderacion: nominal || efectiva });
    }
  }
  return { ok: sin.length === 0, revisados, sin_respaldo: sin };
}

const RE_TITULO_EVALUACION = /(criterios? (y ponderadores )?de evaluacion|pauta de evaluacion|metodologia de evaluacion|factores de evaluacion|de la evaluacion|evaluacion de (las )?ofertas)/;

/** ¿Este documento trae la pauta de evaluación? Un documento así NO se recorta aunque no tenga categoría. */
export function traePautaDeEvaluacion(texto: string): boolean {
  const t = textoPlano(texto);
  if (!RE_TITULO_EVALUACION.test(t)) return false;
  const pesos = t.match(/(?<![\d.,])\d{1,2}\s*(?:%|ptos?\b|pts?\b|puntos?\b)/g) || [];
  return pesos.length >= 3 && /(precio|oferta economica|econom)/.test(t);
}

const TAM_SECCION = 14_000;

/** El tramo de las bases con más ponderaciones junto a nombres de criterios, para una relectura enfocada. */
export function seccionDePonderaciones(textos: string[]): string | null {
  const reAncla = new RegExp(RE_TITULO_EVALUACION.source, 'gi');
  const reCriterio = /(precio|econom|plazo|garant|experiencia|integridad|formal|tecnic|inclusi|sustentab|contractual|servicio)/;
  let mejor: { puntos: number; texto: string } | null = null;
  for (const original of textos) {
    // Mismo reemplazo de tablas que textoPlano pero conservando tildes y mayúsculas: es lo que va a leer la IA.
    const legible = (original || '').normalize('NFC').replace(/<\/tr>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(RE_ETIQUETA, ' ').replace(/[ \t]+/g, ' ');
    const buscable = normalizar(legible);
    for (const m of buscable.matchAll(reAncla)) {
      const desde = Math.max(0, (m.index ?? 0) - 200);
      const tramo = buscable.slice(desde, desde + TAM_SECCION);
      const distintos = new Set<string>();
      for (const p of tramo.matchAll(/(?<![\d.,])\d{1,2}\s*(?:%|ptos?\b|pts?\b|puntos?\b)/g)) {
        const k = reCriterio.exec(tramo.slice(Math.max(0, (p.index ?? 0) - 120), (p.index ?? 0) + 40))?.[1];
        if (k) distintos.add(`${k}:${p[0].replace(/\s/g, '')}`);
      }
      // En texto NFC, quitar las tildes conserva el largo: los índices de «buscable» sirven en «legible».
      if (distintos.size >= 3 && (!mejor || distintos.size > mejor.puntos)) {
        mejor = { puntos: distintos.size, texto: legible.slice(desde, desde + TAM_SECCION) };
      }
    }
  }
  return mejor?.texto ?? null;
}

/**
 * Los puntajes de los SUBCRITERIOS tampoco se inventan (539119-105-LP26: cuatro «1 %» dentro de un criterio de 2 %,
 * cuando las bases dan el total cumpliendo cualquiera). Valen solo si no suman más que su criterio y cada uno está
 * escrito en las bases junto a su nombre; si no, quedan sus nombres SIN número. Modifica la lista y devuelve los
 * criterios afectados.
 */
export function depurarSubfactores(criterios: any[], textos: string[]): string[] {
  const planos = textos.map(textoPlano);
  const afectados: string[] = [];
  for (const c of criterios || []) {
    const subs: any[] = Array.isArray(c?.subfactores) ? c.subfactores : [];
    const conPeso = subs.filter(s => Number(s?.ponderacion_efectiva) > 0 || Number(s?.ponderacion_relativa) > 0);
    if (!conPeso.length) continue;
    const padre = Number(c.ponderacion_efectiva) || Number(c.ponderacion_nominal) || 0;
    const suma = conPeso.reduce((a, s) => a + (Number(s.ponderacion_efectiva) || 0), 0);
    const escritos = conPeso.every(s => [Number(s.ponderacion_efectiva), Number(s.ponderacion_relativa)]
      .some(n => n > 0 && pesoRespaldado({ nombre: s.nombre }, n, planos)));
    if (suma <= padre + 0.5 && escritos) continue;
    // Pesos «sobre 100 dentro del criterio» escritos en las bases y puestos como si fueran reales (1042-15-LE26: 55/30/15
    // bajo un criterio de 55 %): el peso real se calcula, no se borra.
    const relativas = conPeso.map(s => Number(s.ponderacion_relativa) || 0);
    if (padre > 0 && conPeso.length === subs.length && Math.abs(relativas.reduce((a, n) => a + n, 0) - 100) <= 0.5
      && conPeso.every((s, i) => relativas[i] > 0 && pesoRespaldado({ nombre: s.nombre }, relativas[i], planos))) {
      conPeso.forEach((s, i) => { s.ponderacion_efectiva = Math.round(padre * relativas[i]) / 100; });
      continue;
    }
    for (const s of conPeso) { s.ponderacion_efectiva = null; s.ponderacion_relativa = null; }
    afectados.push(String(c.nombre || ''));
  }
  return afectados;
}

// ─── QUÉ SE HACE CUANDO UN PORCENTAJE NO ESTÁ EN LAS BASES ────────────────────────────────

export interface CriterioReleido {
  nombre: string;
  ponderacion_pct: number;
  tema?: string;
  clase?: string;
  forma_aplicacion?: string;
}

export interface ResultadoComprobacion {
  estado: 'ok' | 'releido' | 'sin_respaldo';
  /** criterios_evaluacion ya corregido (o el mismo si estaba bien). */
  criterios_evaluacion: any;
  /** Frase para el informe cuando hubo que corregir. */
  motivo: string | null;
}

// Rótulos que solo AGRUPAN criterios en las bases («ECONÓMICO 50 %», «TÉCNICO 47 %»): no son criterios por sí mismos.
const RE_GRUPO = /^(criterios? |factores? |oferta |aspectos? |evaluacion )?(economic|tecnic|administrativ|complementari)[oa]?s?$/;

const temaDe = (nombre: string) => {
  const n = normalizar(nombre);
  return /precio|econom/.test(n) ? 'PRECIO' : /plazo.*entrega|entrega.*plazo/.test(n) ? 'PLAZO_ENTREGA' : /garantia/.test(n) ? 'GARANTIA' : 'OTRO';
};

/**
 * Si la lista son GRUPOS con los criterios reales adentro, muestra los criterios (324-57-LP26: 50/47/3 en vez de
 * 50/20/18/3/3/3/3). Solo cuando los de adentro suman lo que su grupo; si no, la lista queda como está.
 */
export function aplanarGrupos(criterios: any[]): any[] {
  const esGrupo = (c: any) => RE_GRUPO.test(normalizar(String(c?.nombre || '')).trim()) && Array.isArray(c?.subfactores) && c.subfactores.length > 0;
  if (!(criterios || []).some(c => esGrupo(c) && c.subfactores.length >= 2)) return criterios;
  const salida: any[] = [];
  for (const c of criterios) {
    if (!esGrupo(c)) { salida.push(c); continue; }
    const subs = c.subfactores as any[];
    const suma = subs.reduce((a, s) => a + (Number(s?.ponderacion_efectiva) || 0), 0);
    if (Math.abs(suma - (Number(c.ponderacion_efectiva) || Number(c.ponderacion_nominal) || 0)) > 0.5) return criterios;
    for (const s of subs) {
      const peso = Number(s.ponderacion_efectiva);
      const nombre = String(s.nombre || c.nombre || '');
      salida.push({
        ...c, nombre, tema: temaDe(nombre), ponderacion_nominal: peso, ponderacion_efectiva: peso, subfactores: [],
        clase: s.clase || (subs.length === 1 ? c.clase : ''), forma_aplicacion: s.forma_aplicacion || (subs.length === 1 ? c.forma_aplicacion : ''),
        medio_verificacion: s.medio_verificacion || '', cita: s.cita || c.cita, tramo_max_puntaje: { descripcion: '', borde_comodo: '' },
      });
    }
  }
  return salida;
}

const TEMAS = new Set(['PRECIO', 'PLAZO_ENTREGA', 'GARANTIA', 'OTRO']);
const CLASES = new Set(['LEY_DEL_MINIMO', 'LEY_DEL_MAXIMO', 'POR_TRAMOS', 'ACUMULATIVO', 'BINARIO']);

/**
 * Comprueba la lista del modelo contra las bases. Si algo no está escrito: relee solo la pauta (`releer`) y
 * vuelve a comprobar; si tampoco así, el porcentaje NO se muestra (queda en 0, guardado aparte como
 * `ponderacion_sin_respaldo`) y el informe va a revisión. Con la mitad o más sin respaldo, cae la lista entera.
 */
export async function comprobarCriterios(
  criteriosEvaluacion: any,
  textos: string[],
  releer: (seccion: string) => Promise<CriterioReleido[]>,
): Promise<ResultadoComprobacion> {
  const ce = criteriosEvaluacion || {};
  const criterios: any[] = Array.isArray(ce.criterios) ? ce.criterios : [];
  reponerPesoEscrito(criterios, textos);
  const v = verificarPonderaciones(criterios, textos);
  if (v.ok) return { estado: 'ok', criterios_evaluacion: criteriosEvaluacion, motivo: null };
  const dichos = v.sin_respaldo.map(s => `«${s.nombre}»`).join(', ');

  const seccion = seccionDePonderaciones(textos);
  if (seccion) {
    const leidos = await releer(seccion);
    const suma = leidos.reduce((a, c) => a + c.ponderacion_pct, 0);
    const lista = leidos.map(e => ({
      nombre: e.nombre,
      tema: TEMAS.has(String(e.tema)) ? e.tema : 'OTRO',
      clase: CLASES.has(String(e.clase)) ? e.clase : '',
      ponderacion_nominal: e.ponderacion_pct,
      ponderacion_efectiva: e.ponderacion_pct,
      // Nada de la lista descartada se arrastra: sus fórmulas y citas venían de la misma lectura errónea.
      forma_aplicacion: String(e.forma_aplicacion || ''),
      medio_verificacion: '', subfactores: [], tramo_max_puntaje: { descripcion: '', borde_comodo: '' },
      rango_admisibilidad: { min: '', max: '' }, cita: { documento: '', numeral: '', frase: '' },
    }));
    if (lista.length >= 2 && Math.abs(suma - 100) <= 1 && verificarPonderaciones(lista, textos).ok) {
      const motivo = `La primera lectura traía ponderaciones que no están en las bases (${dichos}). Se releyó solo la pauta de evaluación y estas sí están escritas; conviene revisarlas.`;
      return {
        estado: 'releido', motivo,
        criterios_evaluacion: {
          ...ce, criterios: lista, fuente_datos: 'bases', suma_ponderaciones_real: Math.round(suma), suma_valida: true,
          forma_aplicacion_completa: false, _descartado_sin_respaldo: criterios,
          alertas: [...(Array.isArray(ce.alertas) ? ce.alertas : []), motivo],
        },
      };
    }
  }

  const todos = v.sin_respaldo.length * 2 >= v.revisados;
  const fuera = new Set(v.sin_respaldo.map(s => s.nombre));
  const corregidos = todos ? [] : criterios.map(c => fuera.has(String(c.nombre || ''))
    ? {
      ...c, ponderacion_sin_respaldo: Number(c.ponderacion_nominal) || Number(c.ponderacion_efectiva) || 0,
      ponderacion_nominal: 0, ponderacion_efectiva: 0, forma_aplicacion: '', tramo_max_puntaje: { descripcion: '', borde_comodo: '' },
    }
    : c);
  const motivo = todos
    ? `No se pudo confirmar la pauta de evaluación: las ponderaciones que entregó la IA (${dichos}) no están escritas en las bases leídas. No se muestran. Hay que abrir las bases y revisar los criterios antes de decidir.`
    : `No se pudo confirmar en las bases la ponderación de ${dichos}: no se muestra. Hay que revisarla en las bases.`;
  const sumaQueda = corregidos.reduce((a, c) => a + (Number(c.ponderacion_efectiva) || 0), 0);
  return {
    estado: 'sin_respaldo', motivo,
    criterios_evaluacion: {
      ...ce, criterios: corregidos, fuente_datos: 'incompleto', suma_ponderaciones_real: Math.round(sumaQueda), suma_valida: false,
      forma_aplicacion_completa: false, _descartado_sin_respaldo: criterios,
      alertas: [...(Array.isArray(ce.alertas) ? ce.alertas : []), motivo],
    },
  };
}
