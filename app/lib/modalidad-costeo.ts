// app/lib/modalidad-costeo.ts
// ¿POR LÍNEA O GLOBAL? La misma regla para la viabilidad y para el costeo armado sin IA. Módulo puro.
import {
  parsearPlanillaCosteo, detectarOfertaTotalUnico, detectarLenguajePorLinea, detectarParticipacionParcialPorLinea,
  detectarPresupuestoPorLinea, detectarOfertaSubconjuntoItems, detectarCuadroEconomicoPorLinea,
  detectarFormulariosEconomicosPorArchivo, detectarTipoAdjudicacionMultiple, detectarLicitacionTipoMultiple,
} from '@/app/lib/planilla-costeo-parser';
import {
  decidirAdjudicacion, evidenciasDeDetectores, marcarEvidenciasQueCuentan, type EvidenciaAdj, type ResultadoAdj,
} from '@/app/lib/viabilidad-v4/adjudicacion';
import { frasesDeAdjudicacion } from '@/app/lib/adjudicacion-frases';

export function veredictoModalidadDeterminista(
  planilla: ReturnType<typeof parsearPlanillaCosteo>,
  ofertaTotalUnico: boolean,
  lenguajePorLinea: string | null,
  presupuestoPorLinea: string | null = null,
  ofertaSubconjunto: string | null = null,
  cuadroPorLinea: string | null = null,
  formulariosPorArchivo: number[] = [],
  licitacionTipoMultiple: string | null = null,
): { tipo: 'suma_alzada' | 'por_linea'; motivo: string } | null {
  // 0.a EVIDENCIA ESTRUCTURAL MÁS FUERTE QUE CUALQUIER OTRA: archivos de formulario económico
  //     SEPARADOS por línea (uno por archivo). No hay forma de que exista un total único
  //     consolidado si cada línea vive en su propio archivo. Va ANTES que todo lo demás.
  if (formulariosPorArchivo.length >= 2) {
    return { tipo: 'por_linea', motivo: `${formulariosPorArchivo.length} formularios económicos en archivos separados, uno por línea (líneas ${formulariosPorArchivo.slice(0, 10).join(', ')})` };
  }
  // 0.a2 LICITACIÓN DECLARADA "DE TIPO MÚLTIPLE" (campo formal de MP): se puede ofertar todo o
  //     solo algunas líneas, cada una con su propio tope de monto disponible IVA incluido.
  if (licitacionTipoMultiple) {
    return { tipo: 'por_linea', motivo: `licitación declarada de tipo múltiple (se puede ofertar solo a algunas líneas, con tope de monto independiente por línea): "${licitacionTipoMultiple.slice(0, 120)}"` };
  }
  // 0. EXCEPCIÓN a la regla maestra: si el oferente puede postular solo a ALGUNOS ítems y omitir
  //    el resto, no es suma alzada (que es todo-o-nada) por más que el formulario cierre con
  //    "Subtotal/IVA/Total" — ese total es la suma de lo que CADA OFERENTE eligió, no un lote único.
  if (ofertaSubconjunto) {
    return { tipo: 'por_linea', motivo: `las bases permiten ofertar a un subconjunto de ítems/líneas: "${ofertaSubconjunto.slice(0, 80)}"` };
  }
  // 0.b. CUADRO ECONÓMICO POR LÍNEA: una tabla por línea, cada una con su PROPIO cierre
  //      TOTAL/IVA/TOTAL y sin gran total consolidado. Es la MISMA regla maestra (el formato
  //      de la oferta económica manda) aplicada al caso inverso: el formato ES por línea. Va
  //      ANTES que el detector de total único porque este detector ya verificó que NO hay
  //      gran total; si el trío Subtotal/IVA/Total dispara igual, es el cierre DE UNA línea
  //      (caso 1057489-203-LP26: 4 tablas "Línea N", cada una con su Total/IVA/Total).
  if (cuadroPorLinea) {
    return { tipo: 'por_linea', motivo: cuadroPorLinea };
  }
  // 1. Regla maestra: el formato de la oferta económica manda sobre cómo se adjudica.
  if (ofertaTotalUnico) return { tipo: 'suma_alzada', motivo: 'total único consolidado al pie del formulario económico' };
  // 2. Lenguaje explícito de las bases (se oferta/evalúa cada línea por separado).
  if (lenguajePorLinea) return { tipo: 'por_linea', motivo: `lenguaje explícito de las bases: "${lenguajePorLinea.slice(0, 80)}"` };
  // 2b. Presupuesto/monto MÁXIMO por línea con ≥2 líneas presupuestadas (cada una su total).
  //     Evidencia dura de lotes independientes → por_linea, aunque no haya planilla tabulable.
  if (presupuestoPorLinea) return { tipo: 'por_linea', motivo: `monto máximo por línea con presupuesto independiente por línea: "${presupuestoPorLinea.slice(0, 80)}"` };
  // Sin planilla suficiente → no forzar.
  if (!planilla || planilla.items.length < 8) return null;
  // 3-4. Suma alzada por numeración continua o por rubros/categorías bajo un total.
  if (planilla.numeracion === 'continua') return { tipo: 'suma_alzada', motivo: `numeración correlativa continua 1..${planilla.items.length} (una planilla integrada, no lotes)` };
  if (planilla.estructura === 'por_categoria') return { tipo: 'suma_alzada', motivo: `${planilla.items.length} ítems agrupados en rubros/categorías (${planilla.categorias.slice(0, 4).join(', ')}) bajo un único total` };
  // 5. Por línea real: el correlativo reinicia/repite por lote (o numeración compuesta 1.1/1.2).
  if (planilla.estructura === 'por_linea' && planilla.lineas.length >= 2 && planilla.numeracion === 'reinicia') {
    return { tipo: 'por_linea', motivo: `${planilla.lineas.length} líneas/lotes con numeración que reinicia/repite por línea` };
  }
  // 'indefinida' u otros → ambiguo: respeta al LLM.
  return null;
}

interface DocModalidad { nombre: string; texto: string; categoria?: string | null }

/** «Se reserva el derecho de adjudicar total o parcialmente los bienes…» (Arica, 2585-87-LE26). La usan también las dos viabilidades. */
export const RE_ADJUDICA_PARCIAL = /se\s+reserva\s+(?:el\s+)?derecho\s+de\s+adjudicar\s+(?:total\s+o\s+parcialmente|parcialmente|solo\s+una\s+parte)[^.]{0,120}/i;
function fraseAdjudicaParcial(docs: DocModalidad[]): EvidenciaAdj | null {
  for (const d of docs) {
    const m = d.texto.match(RE_ADJUDICA_PARCIAL);
    if (m) return { tipo: 'TOTAL_O_PARCIAL', origen: 'detector', cita: { documento: d.nombre, numeral: '', frase: m[0].replace(/\s+/g, ' ').trim() } };
  }
  return null;
}

export interface ModalidadSinIA { resultado: ResultadoAdj; porLinea: boolean; motivo: string }

/** La regla de la viabilidad con lo que se puede leer sin IA. Mercado Público con 1 línea = GLOBAL, salvo que las bases
 *  digan expresamente que son varias. NO_CLARO va en una sola hoja, salvo que el formulario de oferta venga por línea. */
export function modalidadSinIA(docs: DocModalidad[], lineasApi: number): ModalidadSinIA {
  const s = {
    totalUnico: detectarOfertaTotalUnico(docs), lenguajePorLinea: detectarLenguajePorLinea(docs),
    participacionParcialPorLinea: detectarParticipacionParcialPorLinea(docs), presupuestoPorLinea: detectarPresupuestoPorLinea(docs),
    ofertaSubconjunto: detectarOfertaSubconjuntoItems(docs), cuadroPorLinea: detectarCuadroEconomicoPorLinea(docs),
    formulariosPorArchivo: detectarFormulariosEconomicosPorArchivo(docs),
    tipoAdjudicacionMultiple: detectarTipoAdjudicacionMultiple(docs), licitacionTipoMultiple: detectarLicitacionTipoMultiple(docs),
  };
  const literales = [...frasesDeAdjudicacion(docs), fraseAdjudicaParcial(docs)].filter((e): e is EvidenciaAdj => !!e);
  const d = decidirAdjudicacion(marcarEvidenciasQueCuentan([...evidenciasDeDetectores(s), ...literales]), lineasApi);
  if (d.resultado !== 'NO_CLARO') return { resultado: d.resultado, porLinea: d.resultado === 'POR_LINEAS', motivo: d.motivo };
  const f = veredictoModalidadDeterminista(parsearPlanillaCosteo(docs), s.totalUnico, s.lenguajePorLinea, s.presupuestoPorLinea, s.ofertaSubconjunto, s.cuadroPorLinea, s.formulariosPorArchivo, s.licitacionTipoMultiple);
  return { resultado: 'NO_CLARO', porLinea: f?.tipo === 'por_linea', motivo: f?.motivo ?? d.motivo };
}
