// app/lib/viabilidad-ia.ts
// VIABILIDAD v4.0 + NIVEL DE ATRACTIVO v4.1 (02-oct-2026) — "el modelo extrae; el código decide".
// El prompt v4.0 (viabilidad-v4/prompt-v4.ts) solo EXTRAE datos con su cita {documento, numeral,
// frase}; el código decide adjudicación (tabla de decisión), exclusión por suministro, plazo
// previo, multa en pesos, conteos, admisibilidad y el NIVEL (score-viabilidad.ts). El prompt v3.4
// quedó sin uso en viabilidad-prompt-v3-respaldo.ts.
//
// (Historia, v3.1) Analista IA (PROMPT 2 consolidado).
// STACK ACTUAL (2026-07): GLM de Z.AI end-to-end. El ANÁLISIS lo hace MODELO_TEXTO
// (glm-4.7-flashx, respaldo DeepSeek) vía crearChatIA; los documentos ESCANEADOS se leen con
// GLM-OCR (IA_OCR_PROVIDER=zai) que preserva tablas y numera cada página con [[PÁGINA N]].
//
// GEMINI ESTÁ RETIRADO: los caminos gemini (llamarGeminiNativoJSON, extracción por visión)
// solo corren si se reactiva a propósito (IA_TEXT_PROVIDER=gemini / GEMINI_HABILITADO=1 + key).
// Sin eso son código dormido; NO intervienen en el análisis ni en el OCR de hoy.
//
// El score determinista 0-100 (viabilidad.ts) se conserva como CONTROL; este módulo
// añade el veredicto IA encima (decisión del usuario: "IA manda, score como control").

import { createHash } from 'crypto';
import { avanceDocumentos, avanceDocumento, avanceParte } from '../viabilidad-avance';
import { mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import pool from '@/app/lib/db';
import { descargarYExtraerTexto } from '@/app/lib/document-extraction';
import { parseJsonIA, parseJsonIAConTraza } from '@/app/lib/json-ia';
import { getMercadoPublicoClient } from '@/app/lib/mercado-publico';
import { extractTipoFromCodigo } from '@/app/lib/tipos-licitacion';
import { crearChatIA as crearChatIABase, PROVEEDOR_VIABILIDAD, MODELO_VIABILIDAD, IA_TEXT_PROVIDER, MODELO_TEXTO, conAcumuladorCostoIA, costoAcumuladoActual } from '@/app/lib/gemini';
import { conModuloIA, conUsuarioIA } from '@/app/lib/ia-uso';
const crearChatIA = conModuloIA('viabilidad', crearChatIABase);
import { leerClausulaAdjudicacion } from '@/app/lib/clausulas-adjudicacion';
import { parsearPlanillaCosteo, detectarOfertaTotalUnico, detectarLenguajePorLinea, detectarParticipacionParcialPorLinea, detectarPresupuestoPorLinea, detectarOfertaSubconjuntoItems, detectarCuadroEconomicoPorLinea, extraerSeccionesLineaProducto, seccionesSonFichasDeCaracteristicas, detectarFormulariosEconomicosPorArchivo, detectarTipoAdjudicacionMultiple, detectarLicitacionTipoMultiple, extraerPresupuestoPorLineaTabla, extraerListadoCanonicoBases, decidirReemplazoPorCanonica, esFilaNoProducto, conUnidadDelModelo } from '@/app/lib/planilla-costeo-parser';

// Re-export para no romper a quien lo importaba desde acá (el filtro vive ahora en
// planilla-costeo-parser.ts, módulo PURO sin dependencias, para que generar-costeo.ts también
// pueda usarlo sin crear una importación circular — ver el comentario de la función).
export { esFilaNoProducto };
import { planillaReconoceElListado } from '@/app/lib/fila-no-producto';
import { manifiestoCopiado, nombresDelDocumento } from '@/app/lib/lista-copiada';
import { listaDelAnexoEconomico, alinearConAnexo, formulariosPorLinea, igualarAFormularios } from '@/app/lib/costeo-validacion-fuentes';
import { desplegarItemsDesdeCaracteristicas } from '@/app/lib/manifiesto-desde-caracteristicas';
import { seccionesDeEquipos } from '@/app/lib/caracteristicas-seccion';
import { evaluarCoberturaLectura, resumirCobertura, esFormatoLegible, esDocumentoCritico, faltaSegundaLectura } from '@/app/lib/lectura-documentos';
import { RE_ADJUDICA_PARCIAL, veredictoModalidadDeterminista } from '@/app/lib/modalidad-costeo';
import { frasesDeAdjudicacion } from '@/app/lib/adjudicacion-frases';
import { ocrTieneHuecos, esTextoBasuraOCR, numeracionTablaIncompleta, leidoConOcrLocal, glmOcrDisponible } from '@/app/lib/zai-ocr';
import { cargarReglasLectura, bloqueReglasLectura, cargarReglasAprendidasConId, bloqueReglasAprendidas, cargarReglasLecturaConFirma, bloqueReglasLecturaSimilares, calcularFirmaDocumentos, firmasSimilares } from '@/app/lib/viabilidad-feedback';
import { AsyncLocalStorage } from 'node:async_hooks';
import { problemasCalidadGrupo } from '@/app/lib/cv/v4/saneo';
import { anularPuntajesMinimosCero, validarInformeViabilidad, autocorregirHallazgos, escalarARevisionHumana, validarNivelV27 } from '@/app/lib/cv/validador-viabilidad';
import { analizarRemisionACriterios, hayTablaDeCriterios, motivoCriteriosNoConfiables, extraerSeccionCriteriosEvaluacion } from '@/app/lib/criterios-en-anexo';
import { esMensajeSinSaldo, marcarAnalisisCaidoPorSaldo, MENSAJE_SIN_SALDO } from '@/app/lib/ia-saldo';
import { conTurno } from '@/app/lib/viabilidad-turnos';
import { aplanarGrupos, depurarSubfactores, comprobarCriterios, traePautaDeEvaluacion, type CriterioReleido } from '@/app/lib/criterios-verificacion';
import { completarLineas, numerarTablaComoLineasMP, sumarFaltantesDeTabla, lineasEsperadas, pareceTablaDeRequisitos, PROMPT_PRODUCTOS_POR_LINEA, type ProductoLeido } from '@/app/lib/manifiesto-por-linea';
import { obtenerTipoCambio } from '@/app/lib/tipo-cambio';
import { calcularNivel } from '@/app/lib/cv/score-viabilidad';
import { nombresFamilias } from '@/app/lib/cv/v4/config';
import { cargarConfigViabilidad } from '@/app/lib/cv/v4/cargar-config';
import { leerConfigEmpresa } from '@/app/lib/cv/viabilidad-empresa';
import { leerPerfil } from '@/app/lib/cliente-viabilidad';
import { PROMPT_VERSION_V4, SYSTEM_PROMPT_V4, BLOQUE_BARRIDO_V4, construirUserPromptV4 } from '@/app/lib/cv/v4/prompt-v4';
import { LocalizadorCitas, localizarCitasInforme } from '@/app/lib/cv/v4/citas';
import { CATALOGO, decidirAdjudicacion, deduplicarEvidencias, evidenciasDeDetectores, evidenciasDelModelo, marcarEvidenciasQueCuentan, type EvidenciaAdj, type SenalesDetectores } from '@/app/lib/cv/v4/adjudicacion';
import { HITO_LABEL, NOTA_ACEPTACION_OC, calcularPlazoPrevio, detectarNegaciones, feriadosPara, normalizarHitos, type HitoInforme } from '@/app/lib/cv/v4/plazo-previo';
import { calcularMulta, detectarTopeMultasPorcentaje, indicadorNecesario } from '@/app/lib/cv/v4/multa';
import { extraerPasajesPlazosMultas, necesitaLecturaDirigida, aplicarLecturaDirigida, repararGarantiaPorTexto, repararFirmaPorTexto, SYSTEM_LECTURA_DIRIGIDA, promptUsuarioLecturaDirigida } from '@/app/lib/cv/v4/lectura-dirigida';
import { NOTA_ART_32, brutoDesdeTexto, detectarPresupuestoExcluyente, escalarLineasEnMiles, interpretarPorLinea, totalPorEscalaDeLineas, totalQueEsUnaSolaLinea, detectarToleranciaPresupuesto, notaTolerancia, corregirTextosDeTope, normalizarCaracter, sumaLineasCuadra, limpiarSinPresupuesto, detectarNotaDePedido, descartarLineasImposibles } from '@/app/lib/cv/v4/presupuesto';
import { completarMontosPorLinea } from '@/app/lib/viabilidad-v4/presupuesto';
import { barridoConsecuencias, consolidarVisitaYMuestras, decidirSuministro, detectarSenalesSuministro, esObviedad } from '@/app/lib/cv/v4/admisibilidad';
import { corregirConsejos, reubicarCitaMultaAtraso } from '@/app/lib/viabilidad-v4/coherencia';
import { normalizarTextosInforme } from '@/app/lib/cv/v4/textos';
import { descartarItemsInventados, reasignarLineasPorTablaDeMontos, construirListaUnica, conteoCruzado, productosDentroDe, depurarRequisitosGenerales, extraerRequisitosGeneralesDeBases, problemasCalidadManifiesto, verificarCaracteristicasLiterales } from '@/app/lib/cv/v4/productos';
import { verificarSemantica, type ParSemantico } from '@/app/lib/cv/v4/verificador-semantico';
import { repararLetras } from '@/app/lib/reparar-letras';

const GEMINI_MODEL = 'gemini-2.5-flash';
// Fallback ante el 503 "high demand": `gemini-2.5-flash` se satura seguido en requests
// grandes (medido: ~1 de 3 falla). El alias `gemini-flash-latest` rutea a capacidad más
// estable (medido: 6/6 en el mismo request grande). Se usa solo cuando el primario da 503/429.
const GEMINI_MODEL_FALLBACK = 'gemini-flash-latest';
const MAX_CHARS_DOCS = 400_000;   // ~100k tokens de documentos (Flash aguanta de sobra)
// RECORTE DE INPUT PARA EL ANÁLISIS. El tope global de lo que ve el LLM. glm-4.7-flashx tiene un
// contexto grande (~128k tokens), así que subimos el default a 350k chars (~95k tokens): que NO se
// pierdan criterios/presupuesto por truncar documentos. NO afecta a las señales deterministas
// (parser/modalidad), que corren sobre el texto COMPLETO cacheado antes del recorte.
const MAX_CHARS_DOCS_ANALISIS = Math.max(60_000, Number(process.env.VIABILIDAD_MAX_CHARS_ANALISIS) || 350_000);
// Tope por documento de BAJA jerarquía (anexos/formularios en blanco). Los que deciden
// (aclaraciones, bases admin/técnicas y la planilla de cotización) van ENTEROS. Subido a 15k para
// no cortar anexos donde a veces vive un criterio o el presupuesto por línea.
const MAX_CHARS_DOC_RELLENO = Math.max(3_000, Number(process.env.VIABILIDAD_MAX_CHARS_DOC_RELLENO) || 15_000);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ─── Debug verboso (activable con VIABILIDAD_DEBUG=1) ─────────────────────────────
// Muestra en consola TODO lo que hace el análisis: documentos leídos y su tamaño, tamaño
// del prompt, proveedor que respondió, gate/score derivado y manifiesto de ítems. Además
// vuelca el prompt y el JSON crudo a archivos en el temp del SO para inspección.
const VIAB_DEBUG = process.env.VIABILIDAD_DEBUG === '1';
const dbg = (...a: any[]) => { if (VIAB_DEBUG) console.log('[viab-dbg]', ...a); };
async function volcarDebug(codigo: string, sufijo: string, contenido: string): Promise<void> {
  if (!VIAB_DEBUG) return;
  try {
    const os = await import('os'); const path = await import('path'); const fs = await import('fs/promises');
    const f = path.join(os.tmpdir(), `viab_${codigo.replace(/[^\w.-]/g, '_')}_${sufijo}`);
    await fs.writeFile(f, contenido, 'utf8');
    console.log(`[viab-dbg] volcado → ${f} (${contenido.length} chars)`);
  } catch (e) { console.warn('[viab-dbg] no se pudo volcar', e instanceof Error ? e.message : e); }
}

// ─── Tipos del Informe de Viabilidad (PROMPT 2 v2.1 — esquema canónico) ──────────────
// El JSON que produce la IA sigue el esquema del PROMPT 2 v2.1. Los campos v2.1 son
// ADITIVOS sobre v2.0: se conservan las claves antiguas (modalidad, linea_tiempo,
// manifiesto_productos) que consumen el parser de costeo / la BD / el radar, y se AGREGAN
// los bloques nuevos (adjudicacion enriquecida, donde_se_decide, documentos_infaltables,
// colchón corregido, líneas a atacar). Los campos al final (score_0_100, semaforo, …) NO
// los emite el modelo: se DERIVAN en código para alimentar el radar/negocios/DB.
export interface SubfactorV2 { nombre: string; ponderacion_efectiva: number; abierto_o_topado: string; forma_aplicacion: string; medio_verificacion: string; fuente: string }
export interface CriterioV2 { nombre: string; ponderacion: number; abierto_o_topado: string; forma_aplicacion: string; medio_verificacion: string; fuente: string; subfactores: SubfactorV2[] }
export interface HitoTiempo { hito: string; duracion_dias: number | null; tipo_dias: string; base_computo: string; fuente: string; inferido: boolean }
export interface ManifiestoLinea { linea: number; categoria: string | null; descripcion: string; modelo: string; cantidad: number | null; unidad_medida: string; unidad_inferida: boolean; presupuesto_linea: number | null; tipo: string; ruta: string }
export interface DocInfaltable { exige: string; fuente: string; tipo: string; cubre: string; responsable: string }
export interface LineaAtacar { linea: number; decision: string; motivo: string }

export interface ViabilidadIAResult {
  meta: { id: string; nombre: string; organismo: string; region: string; linea_negocio: string };
  exclusion: { excluido: boolean; categoria: string | null; motivo: string; fuente: string; confianza: number; destino: string };
  presupuesto: { bruto: number | null; neto: number | null; con_iva: boolean; regimen_fora: boolean; presupuesto_exento: boolean; es_excluyente: boolean; fuente: string; gate: string };
  // modalidad = eje "cómo se cotiza" (tipo suma_alzada|por_linea, lo consume el costeo).
  // v2.1: se enriquece con "cómo se adjudica" (GLOBAL|POR_LINEAS|POR_LOTES) y sus derivados.
  modalidad: {
    tipo: string; estado: string; fuente: string; evidencia: string; confianza: number; libertad_de_pricing: boolean;
    como_se_adjudica: string;          // GLOBAL | POR_LINEAS | POR_LOTES
    heterogeneidad: string;            // alta | baja | na
    cotizar_100_obligatorio: boolean;  // causal de admisibilidad del global/lote
    evaluacion_puntaje: string;        // al_total | por_linea
  };
  criterios_evaluacion: {
    fuente_datos: string;              // bases | api | mixto | incompleto
    forma_aplicacion_completa: boolean;
    suma_ponderaciones_real: number;   // v2.1: suma de las ponderaciones efectivas
    suma_valida: boolean;              // v2.1: true si la suma da ~100%
    criterios: CriterioV2[];
    alertas: string[];
  };
  capa_a: {
    presupuesto: { pts: number; fuente: string; justificacion: string };
    cantidad_items: { pts: number; n_items: number; fuente: string; condicion_complejidad: string; justificacion: string };
    complejidad: { pts: number; fuente: string; justificacion: string };
    ejecucion: { pts: number; fuente: string; justificacion: string };
    modificadores: { bonus_cantidad_presupuesto: number; bonus_importabilidad_provisional: number; modificador_adjudicacion: number };
    score_total: number;
    nivel: string;
  };
  capa_b_palancas: Array<{ palanca: string; estado: string; jugada: string; condicion: string; fuente: string }>;
  // v2.1: síntesis de la Capa B — dónde se gana realmente el proyecto.
  donde_se_decide: {
    todos_secundarios_topados: boolean;
    se_decide_en: string;              // precio | criterios_abiertos | mixto
    tenemos_ventaja_costo: string;     // si | no | na
    via: string;                       // importable | producto_propio | ninguna
    criterios_abiertos_diferenciadores: string[];
    mensaje: string;
  };
  capa_c_admisibilidad: {
    presupuesto_excluyente: { aplica: boolean; efecto: string; fuente: string };
    cotizar_100_obligatorio: { aplica: boolean; efecto: string; fuente: string };  // v2.1
    bloqueantes: Array<{ item: string; efecto: string; fuente: string }>;
    barreras_a_favor: Array<{ item: string; fuente: string }>;
    boleta_aplica: boolean;
    umbral_utm: number;
    firma_puno_y_letra: boolean;
    alertas: string[];
  };
  // v2.1: orden de trabajo de Fase 4 (barrido de requisitos-entregables).
  documentos_infaltables: DocInfaltable[];
  multas: { estructura: string; costo_por_dia: string; costo_maximo: string; umbral_termino: string; fuente: string };
  linea_tiempo: {
    hitos: HitoTiempo[];
    frontera_inicio_computo: { descripcion: string; base_computo: string; fuente: string };  // v2.1
    caso_cadena: string;               // v2.1: garantia_contrato | solo_garantia | solo_contrato | oc_directa
    plazo_ofertable_puntaje: string;
    plazo_operativo_real_dias_habiles: number | null;
    colchon_dias_habiles: number | null;
    colchon_dias_corridos: number | null;  // v2.1: colchón administrativo en días corridos reales
    ventana_importacion: boolean;      // v2.1: colchón > 10 días corridos e importable
    alertas: string[];
  };
  manifiesto_productos: ManifiestoLinea[];
  lineas_a_atacar: LineaAtacar[];      // v2.1: solo para POR_LINEAS de mini-proyectos
  pendientes_fase3: string[];
  veredicto: { nivel: string; gana_probable: string; estado_veredicto: string; motivos_revision: string[]; acciones_AC: string[]; advertencias: string[] };

  // ── Derivados en código (no salen del modelo) ──
  // v4.1: el score 0-100 y el semáforo de la IA salieron; entra el NIVEL de atractivo (score-viabilidad.ts).
  score?: import('@/app/lib/cv/score-viabilidad').ScoreV4;
  area_negocio: string;      // FERRETERIA | EQUIPAMIENTO | MIXTO (de meta.linea_negocio)
  documentos_leidos: string[];
  documentos_no_leidos: string[];
  docs_hash?: string;        // huella del conjunto de documentos; permite cachear y evitar re-análisis
  // Estructura del Excel de costeo. 'por_categoria' SOLO cuando el parser detectó rubros de
  // producto reales (encabezados A/B/C tipo FERRETERIA/PINTURA). Si las categorías las puso
  // la IA (p.ej. programas PDTI/PRODESAL), NO parte el costeo (queda null → sigue modalidad).
  estructura_costeo?: 'por_categoria' | null;
}

// ─── Carga de documentos COMPLETOS (texto + visión para escaneados) ──────────────
function noRequiereOCR(nombre: string): boolean {
  const n = nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return /plano|croquis|lamina|elevacion|planta|isometric|render|imagen|fotograf/.test(n)
    || /\.(jpg|jpeg|png|gif|bmp|tiff|webp|dwg)$/.test(n);
}

// Largo del texto SIN los marcadores [[PÁGINA N]]: un escaneado leído con omitirOCR guarda solo los
// marcadores (2827-72-LP26: 438 chars, 0 de texto real) y con el largo bruto pasaba por «leído».
function largoTextoReal(t: string): number {
  return t.replace(/\[\[P[ÁA]GINA[^\]]*\]\]/gi, '').trim().length;
}

interface DocLeido { nombre: string; categoria: string | null; texto: string; metodo: string; ok: boolean }

// Precedencia documental del PROMPT 2: Aclaraciones > Bases Especiales > Generales >
// Técnicas > Anexos > resto > planos. Menor número = mayor prioridad: va PRIMERO en el
// contexto, de modo que si hay que truncar se sacrifica lo menos relevante (planos/anexos),
// NUNCA las Aclaraciones que el prompt declara soberanas. Heurística por nombre (robusta
// aunque `categoria` venga null) con respaldo en `categoria`.
function prioridadDoc(nombre: string, categoria: string | null): number {
  const n = `${nombre} ${categoria || ''}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/aclarac|respuesta|consulta|foro/.test(n)) return 0;
  if (/especial/.test(n)) return 1;
  if (/(administrativ|bases).*(general)|general.*(administrativ|bases)|administrativ/.test(n)) return 2;
  if (/tecnic/.test(n)) return 3;
  if (/anexo|formulario|declarac/.test(n)) return 5;
  if (/plano|croquis|lamina|elevacion|planta|isometric|render|imagen|fotograf/.test(n)) return 9;
  return 4; // resto (incl. bases sin calificar) entre técnicas y anexos
}

// ── COPIA PARA EMPRESAS-CLIENTE ─────────────────────────────────────────────────────────────────────────────
// Es una copia del analizador de Grupo ICA (app/lib/viabilidad-ia.ts) que NO toca ninguna tabla de ICA: lee los documentos OFICIALES
// (compartidos, cliente_id 0) y guarda el informe en `cliente_viabilidad_v4`, por empresa. Las reglas aprendidas de ICA no se usan.
const ctxCv = new AsyncLocalStorage<{ clienteId: number }>();
export function conClienteCv<T>(clienteId: number, fn: () => Promise<T>): Promise<T> { return ctxCv.run({ clienteId }, fn); }
function clienteCv(): number {
  const c = ctxCv.getStore()?.clienteId;
  if (!c || c === 1) throw new Error('El analizador de clientes se usa solo dentro de una empresa-cliente');
  return c;
}

// Huella del conjunto de documentos de una licitación (nombres + tamaño del texto
// extraído). Si dos análisis ven el MISMO conjunto, el hash coincide y se puede reusar
// el informe IA sin volver a llamar a Gemini. Consulta ligera (no trae el texto entero).
export async function calcularDocsHash(codigo: string): Promise<string> {
  let filas: Array<{ documento_nombre: string; len?: number | null }> = [];
  try {
    const [rows] = await pool.query(
      `SELECT documento_nombre, LENGTH(texto_extraido) AS len
         FROM documentos_cache WHERE licitacion_codigo = ? AND cliente_id = 0`, [codigo]);
    filas = rows as any[];
  } catch {
    try {
      const [rows] = await pool.query(
        `SELECT documento_nombre FROM documentos_cache WHERE licitacion_codigo = ? AND cliente_id = 0`, [codigo]);
      filas = rows as any[];
    } catch { return ''; }
  }
  const base = filas
    .map(f => `${f.documento_nombre}:${f.len ?? 0}`)
    .sort()
    .join('|');
  return base ? createHash('sha1').update(base).digest('hex') : '';
}

async function cargarDocumentos(codigo: string): Promise<DocLeido[]> {
  // Trae el texto cacheado si existe (migración 22). Si la columna no existe aún, fallback.
  let docs: Array<{ documento_nombre: string; documento_url_local: string; categoria: string | null; texto_extraido?: string | null; metodo_extraccion?: string | null }>;
  try {
    const [rows] = await pool.query(
      `SELECT documento_nombre, documento_url_local, categoria, texto_extraido, metodo_extraccion
       FROM documentos_cache WHERE licitacion_codigo = ? AND cliente_id = 0 ORDER BY created_at ASC`,
      [codigo],
    );
    docs = rows as any[];
  } catch {
    const [rows] = await pool.query(
      `SELECT documento_nombre, documento_url_local, categoria
       FROM documentos_cache WHERE licitacion_codigo = ? AND cliente_id = 0 ORDER BY created_at ASC`,
      [codigo],
    );
    docs = rows as any[];
  }

  const out: DocLeido[] = [];
  // Concurrencia 2 para no disparar 429 de Gemini visión.
  //
  // LOG EN TIEMPO REAL, SIEMPRE ACTIVO (14-ago-2026, pedido explícito del usuario: "quiero saber
  // qué hace en tiempo real"). Antes el único log de lectura de documentos era el resumen de
  // `VIAB_DEBUG` al FINAL de este bucle completo (línea de abajo) — mientras la fase
  // "leyendo_documentos" estaba en curso (puede tardar minutos con OCR de por medio) no salía NADA
  // a la consola, indistinguible de un proceso colgado. Estas dos líneas (inicio/fin de CADA
  // documento) no dependen de ninguna env var — son el rastro mínimo para saber, mirando el log en
  // vivo, en qué documento puntual está el análisis y si avanza.
  avanceDocumentos(ctxCv.getStore()?.clienteId ?? 1, codigo, docs.map(d => d.documento_nombre));
  for (let i = 0; i < docs.length; i += 2) {
    const batch = docs.slice(i, i + 2);
    const res = await Promise.all(batch.map(async (d, j) => {
      const pos = i + j + 1;
      avanceDocumento(ctxCv.getStore()?.clienteId ?? 1, codigo, d.documento_nombre, 'en_curso');
      const cacheTxt = repararLetras(d.texto_extraido || '').trim();
      // CACHÉ: si ya leímos este documento antes, reusamos el texto (no re-OCR) → rápido.
      // EXCEPCIÓN (auto-sanación): si el OCR cacheado quedó INCOMPLETO (marca de hueco) o
      // es BASURA (capa de texto ilegible del escáner — caso 2731-21-LE26), NO lo reusamos:
      // se re-extrae (document-extraction ahora enruta la basura a GLM-OCR) y se persiste.
      // También se re-lee si quedó por OCR local (Tesseract) o con la numeración de la tabla rota
      // (ítems 1..N que empiezan en 24): ahí el relleno tapó un hueco real. Solo si GLM-OCR responde.
      // Ya leído completo por GLM-OCR: re-leerlo da lo mismo (3712-74-LP26, ver viabilidad-ia.ts).
      const sospechoso = glmOcrDisponible() && (leidoConOcrLocal(d.metodo_extraccion) || faltaSegundaLectura(cacheTxt)
        || (d.metodo_extraccion !== 'pdf-glm-ocr' && numeracionTablaIncompleta(cacheTxt)));
      if (largoTextoReal(cacheTxt) >= 50 && !ocrTieneHuecos(cacheTxt) && !esTextoBasuraOCR(cacheTxt) && !sospechoso) {
        console.log(`[viabilidad-ia] ${codigo}: [${pos}/${docs.length}] "${d.documento_nombre}" — ya está en caché (${cacheTxt.length} chars), no se vuelve a leer.`);
        avanceDocumento(ctxCv.getStore()?.clienteId ?? 1, codigo, d.documento_nombre, 'listo');
        return { nombre: d.documento_nombre, categoria: d.categoria, texto: cacheTxt, metodo: d.metodo_extraccion || 'cache', ok: true } as DocLeido;
      }
      const omiteOCR = noRequiereOCR(d.documento_nombre);
      console.log(`[viabilidad-ia] ${codigo}: [${pos}/${docs.length}] leyendo "${d.documento_nombre}"${omiteOCR ? '' : ' (puede necesitar OCR si es escaneado — puede tardar 1-2 min)'}…`);
      const t0doc = Date.now();
      const r = await descargarYExtraerTexto(d.documento_url_local, d.documento_nombre, { omitirOCR: omiteOCR }).catch(() => null);
      const texto = (r?.texto || '').replace(/\s+\n/g, '\n').trim();
      const metodo = r?.metodo || 'error';
      const segs = ((Date.now() - t0doc) / 1000).toFixed(1);
      // Re-lectura por "sospechoso" que falló: no se pierde el texto que ya había.
      if (sospechoso && largoTextoReal(texto) < 50 && largoTextoReal(cacheTxt) >= 50) {
        console.warn(`[viabilidad-ia] ${codigo}: [${pos}/${docs.length}] "${d.documento_nombre}" — la re-lectura falló, se conserva el texto en caché.`);
        avanceDocumento(ctxCv.getStore()?.clienteId ?? 1, codigo, d.documento_nombre, 'listo');
        return { nombre: d.documento_nombre, categoria: d.categoria, texto: cacheTxt, metodo: d.metodo_extraccion || 'cache', ok: true } as DocLeido;
      }
      console.log(largoTextoReal(texto) >= 50
        ? `[viabilidad-ia] ${codigo}: [${pos}/${docs.length}] "${d.documento_nombre}" leído en ${segs}s → ${texto.length} chars (método=${metodo}).`
        : `[viabilidad-ia] ${codigo}: [${pos}/${docs.length}] "${d.documento_nombre}" NO se pudo leer (${segs}s, método=${metodo}) — queda sin texto.`);
      avanceDocumento(ctxCv.getStore()?.clienteId ?? 1, codigo, d.documento_nombre, largoTextoReal(texto) >= 50 ? 'listo' : 'error');
      // Persistir SIEMPRE el resultado de la lectura — el éxito con su texto, y el FALLO con su
      // método. (26-ago-2026.) Antes esto solo se guardaba cuando había ≥50 chars: un documento
      // que no se pudo leer quedaba con metodo_extraccion=NULL, indistinguible de uno que nunca
      // se intentó. Así se acumularon 1.889 fallos invisibles en 375 licitaciones que igual
      // entregaron informe. Dejar escrito "se intentó y salió pdf-sin-texto" es lo que permite
      // detectarlo, contarlo y avisar en vez de seguir de largo.
      if (largoTextoReal(texto) >= 50) {
        pool.query(
          `UPDATE documentos_cache SET texto_extraido = ?, metodo_extraccion = ?, texto_extraido_at = NOW()
           WHERE licitacion_codigo = ? AND documento_nombre = ? AND cliente_id = 0`,
          [texto, metodo, codigo, d.documento_nombre],
        ).catch(() => { /* columna puede no existir aún */ });
      } else {
        pool.query(
          `UPDATE documentos_cache SET metodo_extraccion = ?, texto_extraido_at = NOW()
           WHERE licitacion_codigo = ? AND documento_nombre = ? AND cliente_id = 0`,
          [metodo || 'error', codigo, d.documento_nombre],
        ).catch(() => { /* best-effort: el aviso al usuario no depende de esto */ });
      }
      return { nombre: d.documento_nombre, categoria: d.categoria, texto, metodo, ok: largoTextoReal(texto) >= 50 } as DocLeido;
    }));
    out.push(...res);
  }
  // ─── SEGUNDA PASADA sobre los CRÍTICOS que no se pudieron leer ───────────────────────────
  // (26-ago-2026.) Un documento crítico sin texto invalida el informe entero, así que antes de
  // gastar una llamada de IA se reintenta acá mismo — dentro del análisis, no en un re-análisis
  // posterior, que costaría IA de nuevo. El reintento fuerza el OCR: la primera pasada puede
  // haberlo salteado por `noRequiereOCR` (que decide por el NOMBRE del archivo y se equivoca
  // cuando unas bases vienen escaneadas con un nombre que parece de plano).
  // Leer es barato comparado con analizar: Word y Excel salen en décimas de segundo y sin gastar
  // cuota. Al medir los 1.889 fallos históricos, 9 de cada 10 se leyeron a la primera al
  // reintentarlos — eran recuperables y nadie los volvió a mirar.
  const aReintentar = out.filter(d => !d.ok && esFormatoLegible(d.nombre) && esDocumentoCritico(d.categoria, d.nombre));
  if (aReintentar.length) {
    console.warn(`[viabilidad-ia] ${codigo}: ${aReintentar.length} documento(s) CRÍTICOS sin texto — segunda pasada forzando OCR…`);
    const porNombre = new Map(docs.map(d => [d.documento_nombre, d.documento_url_local]));
    for (const doc of aReintentar) {
      const url = porNombre.get(doc.nombre);
      if (!url) continue;
      const t0 = Date.now();
      avanceDocumento(ctxCv.getStore()?.clienteId ?? 1, codigo, doc.nombre, 'en_curso');
      const r = await descargarYExtraerTexto(url, doc.nombre, {}).catch(() => null);
      const texto = (r?.texto || '').replace(/\s+\n/g, '\n').trim();
      const segs = ((Date.now() - t0) / 1000).toFixed(1);
      avanceDocumento(ctxCv.getStore()?.clienteId ?? 1, codigo, doc.nombre, largoTextoReal(texto) >= 50 ? 'listo' : 'error');
      if (largoTextoReal(texto) >= 50) {
        doc.texto = texto; doc.metodo = r?.metodo || 'reintento'; doc.ok = true;
        console.log(`[viabilidad-ia] ${codigo}: ✔ recuperado en 2ª pasada "${doc.nombre}" → ${texto.length} chars (${doc.metodo}, ${segs}s).`);
        pool.query(
          `UPDATE documentos_cache SET texto_extraido = ?, metodo_extraccion = ?, texto_extraido_at = NOW()
           WHERE licitacion_codigo = ? AND documento_nombre = ? AND cliente_id = 0`,
          [texto, doc.metodo, codigo, doc.nombre],
        ).catch(() => { /* best-effort */ });
      } else {
        doc.metodo = r?.metodo || 'error';
        console.error(`[viabilidad-ia] ${codigo}: ✘ "${doc.nombre}" NO se pudo leer ni en 2ª pasada (${doc.metodo}, ${segs}s) — el informe quedará marcado como incompleto.`);
      }
    }
  }

  if (VIAB_DEBUG) {
    console.log(`[viab-dbg] ${codigo}: ${out.length} documento(s) en documentos_cache:`);
    for (const d of out) {
      console.log(`[viab-dbg]   ${d.ok ? 'OK ' : 'NO '} ${String(d.texto.length).padStart(7)} chars · ${(d.metodo || '?').padEnd(20)} · ${(d.categoria || 'sin-cat').padEnd(22)} · ${d.nombre}`);
    }
    const leg = out.filter(d => d.ok).length;
    console.log(`[viab-dbg] ${codigo}: ${leg}/${out.length} legibles (≥50 chars). Total texto: ${out.reduce((s, d) => s + d.texto.length, 0).toLocaleString('es-CL')} chars`);
  }
  return out;
}

// Pre-OCR / calentamiento de caché. Fuerza la extracción de texto (OCR incluido) de TODOS los
// documentos de la licitación y la persiste en documentos_cache.texto_extraido. Se invoca al
// ASIGNAR (fire-and-forget): así el posterior "Analizar" encuentra el texto ya en BD y NO espera
// al OCR (evita el timeout del túnel en el primer análisis). Reusa cargarDocumentos, que ya hace
// OCR + persistencia y respeta la caché (solo OCR-ea lo que falta o quedó con huecos).
export async function calentarCacheDocumentos(codigo: string): Promise<{ leidos: number; total: number }> {
  const t0 = Date.now();
  const docs = await cargarDocumentos(codigo);
  const leidos = docs.filter(d => d.ok).length;
  console.log(`[viabilidad-ia] 🔥 pre-OCR ${codigo}: ${leidos}/${docs.length} doc(s) con texto en caché (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  return { leidos, total: docs.length };
}

// ─── Materia prima estructurada (DeepSeek / análisis exhaustivo + API MP) ─────────
async function cargarContexto(codigo: string) {
  let meta = { nombre: '', organismo: '', region: '', monto: null as number | null, cierre: null as any, fechaAdjudicacion: null as string | null };
  try {
    const [r] = await pool.query(
      `SELECT nombre AS licitacion_nombre, organismo AS licitacion_organismo, region AS licitacion_region, monto AS licitacion_monto, fecha_cierre AS licitacion_cierre
       FROM licitaciones_cache WHERE codigo = ? LIMIT 1`, [codigo]);
    const a = (r as any[])[0];
    if (a) meta = { ...meta, nombre: a.licitacion_nombre || '', organismo: a.licitacion_organismo || '', region: a.licitacion_region || '', monto: a.licitacion_monto ?? null, cierre: a.licitacion_cierre ?? null };
  } catch { /* noop */ }

  let estructurado: any = null;
  try {
    const [r] = await pool.query(`SELECT * FROM analisis_ia_licitacion WHERE licitacion_codigo = ? LIMIT 1`, [codigo]);
    estructurado = (r as any[])[0] || null;
  } catch { /* noop */ }

  let itemsMP: any[] = [];
  try {
    const lic = await getMercadoPublicoClient().obtenerPorCodigoRapido(codigo, 12_000);
    if (lic) {
      if (!meta.monto && lic.MontoEstimado) meta.monto = Number(lic.MontoEstimado);
      // v4.0 (P3): el plazo previo se suma desde la adjudicación estimada que publica MP.
      const fAdj = (lic as any).Fechas?.FechaAdjudicacion;
      if (fAdj) meta.fechaAdjudicacion = String(fAdj);
      itemsMP = (lic.Items || []).map((it: any) => ({ nombre: it.NombreProducto || '', descripcion: it.Descripcion || '', categoria: it.Categoria || '', cantidad: it.Cantidad ?? null, unidad: it.Unidad || it.UnidadMedida || null })).filter((it: any) => it.nombre || it.descripcion);
    }
  } catch { /* noop */ }

  // Respaldo: si la API no respondió a tiempo (timeout de 12 s), las líneas de la última
  // sincronización siguen valiendo. Sin esto, la regla "1 línea en la API = GLOBAL" se apagaba en
  // silencio cada vez que la API fallaba (caso 2950-49-LE26: volvió a POR_LINEAS al reanalizar).
  if (itemsMP.length === 0) {
    try {
      const [r] = await pool.query(`SELECT items_json FROM licitaciones_cache WHERE codigo = ? LIMIT 1`, [codigo]);
      const arr = JSON.parse((r as any[])[0]?.items_json || '[]');
      if (Array.isArray(arr)) {
        itemsMP = arr.map((it: any) => ({ nombre: it.NombreProducto || '', descripcion: it.Descripcion || '', categoria: it.Categoria || '', cantidad: it.Cantidad ?? null, unidad: it.UnidadMedida || it.Unidad || null })).filter((it: any) => it.nombre || it.descripcion);
      }
    } catch { /* sin caché: la guardia queda apagada, como antes */ }
  }

  return { meta, estructurado, itemsMP };
}

// Repara un JSON truncado (corte por MAX_TOKENS): recorre el texto llevando la pila de
// llaves/corchetes (ignorando lo que va dentro de strings), corta en el ÚLTIMO objeto
// cerrado y cierra las estructuras que queden abiertas. Devuelve un JSON parseable que
// conserva todo lo emitido hasta el último ítem completo, o null si no hay nada que salvar.
function repararJSONTruncado(txt: string): string | null {
  let inStr = false, esc = false;
  const stack: string[] = [];
  let lastObjClose = -1;
  let stackAtClose: string[] = [];
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') stack.push(c);
    else if (c === '}' || c === ']') {
      stack.pop();
      if (c === '}') { lastObjClose = i; stackAtClose = stack.slice(); }
    }
  }
  if (lastObjClose < 0) return null;
  let head = txt.slice(0, lastObjClose + 1);
  // Cerrar en orden inverso lo que quedó abierto tras el último objeto completo.
  for (let k = stackAtClose.length - 1; k >= 0; k--) head += stackAtClose[k] === '[' ? ']' : '}';
  return head;
}

// ─── Llamada al LLM (JSON forzado) ───────────────────────────────────────────────
// Proveedor activo (IA_TEXT_PROVIDER): GLM de Z.AI (vía crearChatIA, chat compatible
// OpenAI, con respaldo DeepSeek). El camino Gemini nativo SOLO se usa si se fuerza
// IA_TEXT_PROVIDER=gemini (retirado: sin key no funciona).
// P11 · trazabilidad: qué modelo respondió de verdad y si el JSON vino cortado y se reparó.
/** `fresco`: no reutilizar la respuesta del modelo guardada en el checkpoint (botón "Re-analizar"). Sin esto,
 *  re-analizar dentro de las 3 h devolvía EXACTAMENTE la misma respuesta del modelo, errores incluidos. */
export interface OpcionesAnalisis { fresco?: boolean }
export interface TrazaLlamada { modelo?: string; reparado?: boolean; gruposFallidos?: string[]; dividido?: boolean }
// ─── ANÁLISIS DIVIDIDO EN PARALELO (5-oct-2026, 1057448-45-LP26) ───────────────────────────────
// Una sola llamada pedía ~16.000 tokens de salida (57.000 caracteres de JSON) sobre ~100.000 de
// entrada: tardaba 150-780s, más que los topes por modelo (150s/240s) → los 3 primeros eslabones
// se mataban respondiendo bien y un JSON roto obligaba a repetir TODO. Ahora se hacen 4 llamadas
// en paralelo sobre el MISMO prompt, cada una con claves de primer nivel DISTINTAS (el sufijo va al
// final para que el prefijo —y su caché— sea idéntico). Cada una genera ~1/4 del JSON (< 60s) y si
// una falla se repite SOLO esa. Se apaga con VIABILIDAD_DIVIDIR=0 (vuelve a la llamada única).
const GRUPOS_ANALISIS: { nombre: string; claves: string[]; critico: boolean }[] = [
  { nombre: 'decisiones', critico: true, claves: ['meta', 'objeto_principal', 'exclusion', 'presupuesto', 'adjudicacion', 'plazos', 'multas'] },
  { nombre: 'productos', critico: true, claves: ['productos'] },
  { nombre: 'admisibilidad_criterios', critico: false, claves: ['requisitos_admisibilidad', 'criterios_evaluacion'] },
  { nombre: 'sintesis', critico: false, claves: ['atractivo', 'estrategia', 'acciones_y_advertencias', 'tarjeta_decision', 'pendientes_fase3', 'veredicto'] },
];

export function sufijoAlcance(claves: string[]): string {
  return `

═══ ALCANCE DE ESTA LLAMADA ═══
El JSON de arriba se produce en varias llamadas en paralelo. En ESTA llamada devuelve un único objeto JSON con SOLO estas claves de primer nivel: ${claves.map(c => `"${c}"`).join(', ')}.
NO incluyas ninguna otra clave de primer nivel (otras llamadas las producen). Cada clave que sí emitas sigue EXACTAMENTE el esquema indicado, con sus citas. Analiza igual TODOS los documentos.`;
}

export function fusionarGrupos(parciales: { claves: string[]; valor: any }[]): any {
  const out: any = {};
  for (const { claves, valor } of parciales) {
    if (!valor || typeof valor !== 'object') continue;
    for (const k of claves) if (valor[k] !== undefined) out[k] = valor[k];
  }
  return out;
}

// CHECKPOINT por grupo (5-oct-2026): si la corrida muere a mitad de camino (reinicio, bloqueo, tope), los
// grupos que ya terminaron se reutilizan al reintentar: el reintento tarda segundos, no 10 minutos, y no
// se paga la IA dos veces. La clave es el hash del prompt completo + el alcance, así que si cambia un
// documento o una regla, no se reutiliza nada viejo. Vive en el temporal del sistema, 3 h de vigencia.
// Se apaga con VIABILIDAD_CHECKPOINT=0.
const CHECKPOINT_VIGENCIA_MS = 3 * 60 * 60 * 1000;
function rutaCheckpoint(systemPrompt: string, userPrompt: string, claves: string[]): string {
  const h = createHash('sha256').update(systemPrompt).update('|').update(userPrompt).update('|').update(claves.join(',')).digest('hex').slice(0, 40);
  return join(tmpdir(), 'viab-ckpt', `${h}.json`);
}
function leerCheckpoint(ruta: string): { valor: any; modelo?: string; reparado?: boolean } | null {
  if (process.env.VIABILIDAD_CHECKPOINT === '0') return null;
  try {
    if (Date.now() - statSync(ruta).mtimeMs > CHECKPOINT_VIGENCIA_MS) return null;
    return JSON.parse(readFileSync(ruta, 'utf8'));
  } catch { return null; }
}
function escribirCheckpoint(ruta: string, dato: { valor: any; modelo?: string; reparado?: boolean }): void {
  if (process.env.VIABILIDAD_CHECKPOINT === '0') return;
  try {
    mkdirSync(dirname(ruta), { recursive: true });
    writeFileSync(ruta, JSON.stringify(dato));
    for (const f of readdirSync(dirname(ruta))) { // limpieza de lo vencido
      const r = join(dirname(ruta), f);
      try { if (Date.now() - statSync(r).mtimeMs > 24 * 60 * 60 * 1000) unlinkSync(r); } catch { /* otro proceso */ }
    }
  } catch { /* el checkpoint es una optimización: si no se puede escribir, se sigue sin él */ }
}

async function llamarAnalisisDividido(systemPrompt: string, userPrompt: string, traza?: TrazaLlamada, opts: OpcionesAnalisis = {}, codigo = ''): Promise<any> {
  const modelos = new Set<string>();
  let reparado = false;
  const fallidos: string[] = [];
  let sinSaldo = false;
  const resultados = await Promise.all(GRUPOS_ANALISIS.map(async g => {
    let ultimo = '';
    avanceParte(ctxCv.getStore()?.clienteId ?? 1, codigo, g.nombre, 'en_curso');
    const ruta = rutaCheckpoint(systemPrompt, userPrompt, g.claves);
    const previo = opts.fresco ? null : leerCheckpoint(ruta);
    if (previo?.valor && g.claves.some(k => previo.valor[k] !== undefined && previo.valor[k] !== null)) {
      console.log(`[viabilidad-ia] grupo "${g.nombre}" reutilizado de un intento anterior (checkpoint, sin gastar IA).`);
      if (previo.modelo) modelos.add(previo.modelo);
      if (previo.reparado) reparado = true;
      avanceParte(ctxCv.getStore()?.clienteId ?? 1, codigo, g.nombre, 'listo');
      return { claves: g.claves, valor: previo.valor };
    }
    const MAX_INTENTOS_GRUPO = g.critico ? 3 : 2; // un grupo crítico que falla tumba todo el análisis: un intento más antes de rendirse
    for (let intento = 0; intento < MAX_INTENTOS_GRUPO; intento++) {
      const t: TrazaLlamada = {};
      const t0 = Date.now();
      try {
        const v = await llamarGlmJSON(systemPrompt, userPrompt + sufijoAlcance(g.claves), t);
        const traeAlgo = v && typeof v === 'object' && g.claves.some(k => v[k] !== undefined && v[k] !== null);
        if (traeAlgo) {
          // ESCALADO POR CALIDAD (H-20): una respuesta válida pero pobre no activaba el respaldo, que solo
          // saltaba por error o timeout. Si el grupo trae señales claras de mala lectura, se repite UNA vez
          // con un modelo mayor y se queda el que tenga menos problemas. VIABILIDAD_ESCALAR_CALIDAD=0 lo apaga.
          let valor = v, modelo = t.modelo, repar = t.reparado;
          const problemas = problemasCalidadGrupo(g.nombre, v, !!t.reparado);
          if (problemas.length && process.env.VIABILIDAD_ESCALAR_CALIDAD !== '0') {
            const mayor = process.env.VIABILIDAD_MODELO_ESCALADO || (PROVEEDOR_VIABILIDAD === 'zai' ? 'glm-4.7' : 'kimi');
            console.warn(`[viabilidad-ia] grupo "${g.nombre}" con mala calidad (${problemas.join('; ')}) — se repite con ${mayor}.`);
            const t2: TrazaLlamada = {};
            try {
              // Tope propio: el escalado es un extra, no puede llevar el análisis más allá del tope duro del job (10 min).
              const topeMs = Math.max(60_000, Number(process.env.VIABILIDAD_ESCALAR_MAX_MS) || 240_000);
              const v2 = await Promise.race([
                llamarGlmJSON(systemPrompt, userPrompt + sufijoAlcance(g.claves), t2, mayor),
                new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`escalado sin respuesta en ${Math.round(topeMs / 1000)}s`)), topeMs)),
              ]);
              const trae2 = v2 && typeof v2 === 'object' && g.claves.some(k => v2[k] !== undefined && v2[k] !== null);
              const problemas2 = trae2 ? problemasCalidadGrupo(g.nombre, v2, !!t2.reparado) : problemas;
              if (trae2 && problemas2.length < problemas.length) {
                valor = v2; modelo = t2.modelo; repar = t2.reparado;
                console.log(`[viabilidad-ia] grupo "${g.nombre}": el modelo mayor mejoró la respuesta (${problemas.length} → ${problemas2.length} problema(s)).`);
              } else console.warn(`[viabilidad-ia] grupo "${g.nombre}": el modelo mayor no mejoró la respuesta; se conserva la primera.`);
            } catch (e: any) { console.warn(`[viabilidad-ia] grupo "${g.nombre}": el escalado falló (${String(e?.message || e).slice(0, 120)}); se conserva la primera respuesta.`); }
          }
          if (modelo) modelos.add(modelo);
          if (repar) reparado = true;
          console.log(`[viabilidad-ia] grupo "${g.nombre}" listo en ${((Date.now() - t0) / 1000).toFixed(0)}s (${modelo || '?'}${repar ? ', reparado' : ''}).`);
          escribirCheckpoint(ruta, { valor, modelo, reparado: repar });
          avanceParte(ctxCv.getStore()?.clienteId ?? 1, codigo, g.nombre, 'listo');
          return { claves: g.claves, valor };
        }
        ultimo = 'respuesta sin ninguna de sus claves';
      } catch (e: any) { if (esMensajeSinSaldo(String(e?.message || e))) sinSaldo = true; ultimo = String(e?.message || e).slice(0, 200); }
      console.warn(`[viabilidad-ia] grupo "${g.nombre}" falló (intento ${intento + 1}/${MAX_INTENTOS_GRUPO}): ${ultimo}`);
    }
    fallidos.push(g.nombre);
    avanceParte(ctxCv.getStore()?.clienteId ?? 1, codigo, g.nombre, 'error');
    return { claves: g.claves, valor: null, critico: g.critico };
  }));
  const criticoFallo = resultados.some((r: any) => r.valor === null && r.critico);
  if (criticoFallo && sinSaldo) { marcarAnalisisCaidoPorSaldo(); throw new Error(MENSAJE_SIN_SALDO); }
  if (criticoFallo) throw new Error(`Análisis dividido: falló un grupo crítico (${fallidos.join(', ')})`);
  if (traza) { traza.modelo = [...modelos].join(' + '); traza.reparado = reparado; traza.gruposFallidos = fallidos; traza.dividido = true; }
  return fusionarGrupos(resultados as any);
}

async function llamarGeminiJSON(systemPrompt: string, userPrompt: string, traza?: TrazaLlamada): Promise<any> {
  if (IA_TEXT_PROVIDER !== 'gemini') return llamarGlmJSON(systemPrompt, userPrompt, traza);
  return llamarGeminiNativoJSON(systemPrompt, userPrompt);
}

// ─── EXTRACCIÓN DEDICADA de ítems por "LÍNEA DE PRODUCTO N°X" ─────────────────────
// Para bases técnicas donde los productos vienen en tablas EN PROSA (PDF) que el parser tabular
// no puede desenredar (nombres con palabras-unidad como "tira"/"caja"/"unidad") y que el LLM del
// análisis general RESUME a un ítem por línea. Aquí la tarea es ACOTADA y enfocada: se le pasa al
// modelo SOLO el texto de las secciones "LÍNEA DE PRODUCTO N°X" y se le exige listar TODAS las
// filas de producto de cada línea, sin resumir. Devuelve el manifiesto (o [] si no logra nada).
async function extraerItemsLineasProductoIA(
  secciones: { linea: number; nombre: string; texto: string }[],
): Promise<ManifiestoLinea[]> {
  if (secciones.length < 2) return [];
  const bloque = secciones
    .map(s => `\n===== LÍNEA ${s.linea}${s.nombre ? ` – ${s.nombre}` : ''} =====\n${s.texto}`)
    .join('\n')
    .slice(0, 42_000);

  const sys = `Eres un extractor EXHAUSTIVO de tablas de productos de bases técnicas de licitaciones públicas chilenas.
Te doy varias secciones tituladas "LÍNEA DE PRODUCTO N°X". Cada sección trae una tabla de productos con columnas Artículo/Descripción, Unidad de medida, Cantidad y Detalle. El texto viene de un PDF, así que las celdas pueden estar partidas en varias líneas o mezcladas (el "Detalle" empieza con "-").
TU ÚNICA TAREA: listar TODOS y CADA UNO de los productos de CADA línea. Reglas ESTRICTAS:
- NO resumas, NO agrupes, NO uses el NOMBRE de la línea/kit como si fuera un producto. Cada FILA de la tabla es un producto.
- Reconstruye el nombre completo del producto aunque esté partido en varias líneas (ej. "Canaleta PVC blanco tira 4 m P-25").
- "cantidad" = el número entero de la columna Cantidad. "unidad" = la unidad de medida (Unidad, Tira, Caja, Metros, etc.).
- Subtítulos como "1)Captación", "2)Kit Venturi", "3)Nodo de riego" son GRUPOS dentro de la línea: NO son productos, pero los productos que les siguen SÍ.
- Las CARACTERÍSTICAS / especificaciones técnicas de un producto (procesador, memoria, sistema operativo, pantalla, cables incluidos, conectividad…) NO son productos: son atributos del producto que las encabeza. Un notebook con su lista de specs es UN solo ítem.
- NO inventes productos que no estén en el texto. Si una cantidad no aparece, pon null.
Devuelve SOLO JSON válido: {"lineas":[{"linea":1,"items":[{"descripcion":"...","unidad":"...","cantidad":8}, ...]}, ...]}.`;

  const user = `Extrae TODOS los productos de estas secciones (una entrada por fila de producto, sin resumir):\n${bloque}`;

  let parsed: any;
  try { parsed = await llamarGeminiJSON(sys, user); } catch { return []; }
  if (!parsed || typeof parsed !== 'object') return [];

  const manifiesto: ManifiestoLinea[] = [];
  const lineas = Array.isArray(parsed.lineas) ? parsed.lineas : [];
  for (const l of lineas) {
    const nLinea = Number(l?.linea) || 1;
    const items = Array.isArray(l?.items) ? l.items : [];
    for (const it of items) {
      const desc = _str(it?.descripcion).trim();
      if (desc.length < 3 || !/[a-záéíóúñ]/i.test(desc)) continue;
      manifiesto.push({
        linea: nLinea, categoria: null, descripcion: desc, modelo: '',
        cantidad: _num(it?.cantidad), unidad_medida: _str(it?.unidad), unidad_inferida: !_str(it?.unidad),
        presupuesto_linea: null, tipo: 'generico', ruta: '',
      });
    }
  }
  return manifiesto;
}

// ─── SEGUNDA PASADA: TODOS los requisitos de cada equipo específico ───────────────────────────────
// El análisis general resume las `caracteristicas` cuando el equipo trae muchos requisitos repartidos en apartados (caso 2369-74-LR26: la
// cisterna tenía ~120 y el informe guardó 64; el minicargador ~60 y guardó 33). Aquí, por cada ítem específico, se recorta SU sección en las
// bases (caracteristicas-seccion.ts) y se pide la transcripción literal de TODAS las filas de TODOS los apartados.
// v4.0 (P8, prompt auxiliar C): la transcripción separa CARACTERÍSTICAS del equipo de REQUISITOS GENERALES (garantía, capacitación,
// manuales…), que van a `productos.requisitos_generales`. Ya NO gana "la lista más larga": la segunda pasada reemplaza la del análisis
// general y después el código verifica cada característica literal contra las bases (verificarCaracteristicasLiterales) — lo que no
// exista queda "no encontrada en bases" y no pasa al AUDITOR. Si la pasada falla o no devuelve nada, queda la lista del análisis general.
export async function completarCaracteristicasLiterales(items: any[], docs: DocLeido[], codigo: string, requisitosGenerales: any[] = []): Promise<void> {
  const candidatos = items.filter(it => /espec/i.test(String(it?.clasificacion || it?.tipo || '')) && _str(it?.nombre).length >= 4);
  if (!candidatos.length) return;
  const textos = docs.filter(d => d.ok && (d.categoria || '').toUpperCase() !== 'DOCUMENTOS_PROPIOS' && !/^COSTEO_/i.test(d.nombre));
  const nombres = candidatos.map(it => _str(it.nombre));
  let secciones = new Map<string, string>();
  for (const d of textos) {
    const m = seccionesDeEquipos(d.texto, nombres, items.map(it => _str(it?.nombre)).filter(Boolean));
    // Una sola fuente: la que ubica más equipos (las bases técnicas), para no mezclar documentos.
    if (m.size > secciones.size) secciones = m;
  }
  if (!secciones.size) return;
  const sys = `Eres un transcriptor EXHAUSTIVO de requisitos técnicos de bases de licitaciones
públicas chilenas.
Recibes la sección de UN equipo. Su descripción está repartida en varios
apartados (antecedentes, características del vehículo, equipo, cabina, motor,
transmisión, seguridad, carrocería, equipamiento, documentación, garantía,
mantención, capacitación, tablas "Ítem | Característica mínima requerida",
viñetas, etc.). El texto viene de un PDF: las tablas pueden venir partidas en
renglones sueltos.
TAREA: devuelve TODOS los requisitos del equipo, en el orden del documento,
separados en dos listas:
- "caracteristicas": lo que describe al equipo mismo (medidas, potencia,
  capacidad, componentes, accesorios, materiales, desempeño).
- "requisitos_generales": lo que se exige alrededor del equipo (garantía,
  capacitación, manuales, documentación, certificados, mantenciones,
  inscripción, logos, servicio técnico, entrega).
Reglas ESTRICTAS:
- Lee la sección COMPLETA hasta el final: un título de apartado NO termina la
  lista; revisa cada apartado y cada viñeta.
- Copia cada requisito TAL CUAL las bases, con su valor ("Potencia mínima:
  140 HP"). NO resumas, NO agrupes varios requisitos en uno, NO omitas
  ninguno, NO inventes ninguno, NO corrijas palabras.
- Una fila de tabla "Ítem | Característica" es UN requisito ("Ítem: valor").
  Una viñeta es UN requisito. Si una viñeta lista varios elementos
  independientes (p. ej. extintor, baliza, cuñas), sepáralos.
- Incluye lo "deseable". Excluye solo prosa que no exige nada (introducciones,
  destino de uso).
- El sistema verifica que cada texto exista en las bases: lo que no esté
  literal queda marcado para revisión.
Devuelve SOLO JSON: {"caracteristicas":["..."],"requisitos_generales":["..."]}.`;
  await Promise.all(candidatos.map(async it => {
    const sec = secciones.get(_str(it.nombre));
    if (!sec) return;
    try {
      const r = await llamarGeminiJSON(sys, `EQUIPO: ${_str(it.nombre)}

SECCIÓN DE LAS BASES:
${sec}`);
      const limpiar = (arr: any) => (Array.isArray(arr) ? arr : []).map((c: any) => _str(c).trim()).filter((c: string) => c.length >= 3);
      const lista: string[] = limpiar(r?.caracteristicas);
      const generales: string[] = limpiar(r?.requisitos_generales);
      const antes = Array.isArray(it.caracteristicas) ? it.caracteristicas.length : 0;
      if (lista.length) {
        console.log(`[viabilidad-ia-v4] ${codigo}: "${_str(it.nombre)}" características transcritas en segunda pasada: ${antes} → ${lista.length}${generales.length ? ` (+${generales.length} requisitos generales aparte)` : ''}.`);
        it.caracteristicas = lista;
      }
      for (const g of generales) requisitosGenerales.push({ texto: g, producto: _str(it.nombre), cita: { documento: '', numeral: '', frase: g } });
    } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: segunda pasada de "${_str(it.nombre)}" falló:`, String(e).slice(0, 120)); }
  }));
}

// EXTRACCIÓN DEDICADA de la tabla de PONDERACIONES DE CRITERIOS DE EVALUACIÓN, para cuando la
// tabla SÍ está en el cuerpo de las bases (a diferencia de criterios-en-anexo.ts, que cubre el
// caso de un anexo AUSENTE) pero el modelo del análisis principal no la leyó bien — caso real
// 1079650-47-LE26: página marcada "[[PÁGINA 15 — OCR local, calidad menor]]" (Tesseract), texto
// muy destrozado, y con 133.000 caracteres de bases delante el modelo se distrajo y citó el
// formulario del OFERENTE (sin %) en vez de esta tabla. Mismo patrón que
// extraerItemsLineasProductoIA arriba: enfocar la lectura SOLO en la sección recortada
// (extraerSeccionCriteriosEvaluacion) hace mucho más fácil que el modelo la lea bien, aunque el
// OCR esté sucio. Usa GLM (crearChatIA), no Gemini —Gemini está retirado, ver nota en gemini.ts—.
async function extraerPonderacionesCriteriosIA(
  seccionTexto: string,
): Promise<CriterioReleido[]> {
  const sys = `Eres un extractor de tablas de ponderación de criterios de evaluación de licitaciones públicas chilenas.
Te doy un tramo de unas bases extraído por OCR: puede traer fórmulas ilegibles, palabras partidas y otras secciones alrededor de la pauta.
Algunas bases NO usan "%" sino PUNTOS SOBRE 100: si la tabla suma 100 puntos, cada punto es 1 % de ponderación.
TU ÚNICA TAREA: listar los criterios de la tabla que REPARTE EL 100 % del puntaje (si la tabla agrupa los criterios bajo grandes grupos y cada criterio tiene su propio peso sobre el total, lista esos criterios y NO los grupos; no listes las tablas de puntaje internas de cada criterio). Reglas ESTRICTAS:
- Cada ponderación se COPIA del texto. Si un criterio no muestra su ponderación en el texto, OMÍTELO.
- NO completes ni ajustes números para que sumen 100. NO agregues criterios que no estén en el texto.
- "tema": PRECIO, PLAZO_ENTREGA, GARANTIA u OTRO.
- "clase": LEY_DEL_MINIMO, LEY_DEL_MAXIMO, POR_TRAMOS, ACUMULATIVO o BINARIO; "" si el texto no permite saberlo.
- "forma_aplicacion": cómo se asigna el puntaje, SOLO con lo que dice el texto; "" si no lo dice.
Devuelve SOLO JSON válido: {"criterios":[{"nombre":"<nombre tal como aparece>","ponderacion_pct":<número del texto>,"tema":"","clase":"","forma_aplicacion":""}]}.`;
  const user = `Extrae los criterios y su ponderación de esta sección de bases:\n\n${seccionTexto}`;
  try {
    const parsed = await llamarGlmJSON(sys, user, undefined, modeloLecturaPuntual());
    const arr = Array.isArray(parsed?.criterios) ? parsed.criterios : [];
    return arr
      .map((c: any) => ({ nombre: _str(c?.nombre).trim(), ponderacion_pct: Number(c?.ponderacion_pct), tema: _str(c?.tema), clase: _str(c?.clase), forma_aplicacion: _str(c?.forma_aplicacion) }))
      .filter((c: CriterioReleido) =>
        c.nombre.length >= 2 && Number.isFinite(c.ponderacion_pct) && c.ponderacion_pct > 0 && c.ponderacion_pct <= 100);
  } catch (e) {
    console.warn('[viabilidad-ia-v3] extraerPonderacionesCriteriosIA falló:', String(e).slice(0, 140));
    return [];
  }
}

// Lectura dedicada de productos línea por línea: solo cuando a la lista le falta una línea o es una tabla de requisitos.
// Lo que devuelve no se usa tal cual: manifiesto-por-linea.ts comprueba cada frase contra las bases.
async function extraerProductosPorLineaIA(docsTexto: string, lineas: number[]): Promise<ProductoLeido[]> {
  try {
    const parsed = await llamarGlmJSON(PROMPT_PRODUCTOS_POR_LINEA, `La licitación tiene estas líneas: ${lineas.join(', ')}.
${docsTexto}`, undefined, modeloLecturaPuntual());
    return (Array.isArray(parsed?.productos) ? parsed.productos : []).map((x: any) => ({
      linea: Number(String(x?.linea ?? '').match(/\d+/)?.[0]), nombre: _str(x?.nombre).trim(),
      cantidad: _num(x?.cantidad), frase: _str(x?.frase),
    })).filter((x: ProductoLeido) => x.linea > 0 && x.nombre.length >= 2);
  } catch (e) {
    console.warn('[viabilidad-ia] lectura de productos por línea falló:', String(e).slice(0, 140));
    return [];
  }
}

// GLM (Z.AI) con JSON forzado y reparación de truncado. El manifiesto va al final del
// esquema, así que si se corta por longitud solo se pierde su cola (score/veredicto intactos).
//
// 23-jul-2026 (caso real 2467-70-LE26, colgado ~1h sin terminar): antes este loop reintentaba
// la corrida COMPLETA hasta 3 veces, y cada una de esas 3 vueltas ya reintentaba el proveedor
// activo Y bajaba por TODA la cadena de respaldo dentro de crearChatIA — una explosión de hasta
// 3×(reintentos por modelo)×(N modelos en cadena), cada intento con un timeout de hasta 240s.
// Cuando GLM está realmente caído, eso significa colgarse por horas gastando cada vez más en
// llamadas que nunca iban a responder. crearChatIA YA baja por la cadena completa (ahora 3
// modelos: flashx → 4.7 → 4.5-air) con sus propios reintentos — si esa cadena entera se agota,
// reintentarla de nuevo acá no cambia nada. Este loop ahora SOLO reintenta cuando la llamada
// SÍ respondió pero el JSON vino inválido/truncado (ahí sí vale la pena una segunda pasada).
// UMBRAL DE PROMPT GRANDE (14-ago-2026, medido en vivo con 4563-10-LP26): con un prompt de
// 360.194 chars, el primario (flashx, timeout 130s) Y el primer respaldo (240s) se agotaron por
// timeout ANTES de llegar al modelo de contexto grande que sí respondió (glm-5.2, 201s) — 573 de
// los 600s del tope duro se gastaron solo en LLEGAR a una respuesta útil, sin margen para nada
// más (ni el reintento que hizo falta cuando el JSON salió truncado). El comentario de zai_alt3
// en gemini.ts YA documenta que ese modelo existe justo para el "caso raro" de prompts grandes —
// pero antes SIEMPRE se pagaba el timeout completo de los eslabones livianos antes de llegar a
// él. Con un prompt de este tamaño no es una apuesta: el propio código ya sabe que los modelos
// livianos fallan ahí. Configurable por si el umbral resulta muy agresivo/laxo en la práctica.
const UMBRAL_PROMPT_GRANDE_CHARS = Math.max(50_000, Number(process.env.VIABILIDAD_UMBRAL_PROMPT_GRANDE) || 200_000);

// Lecturas puntuales que con GLM van directo al modelo mayor; con Kimi van al principal.
const modeloLecturaPuntual = () => PROVEEDOR_VIABILIDAD === 'zai' ? process.env.VIABILIDAD_MODELO_ESCALADO || 'glm-4.7' : undefined;

async function llamarGlmJSON(systemPrompt: string, userPrompt: string, traza?: TrazaLlamada, modeloPreferido?: string): Promise<any> {
  const MAX_INTENTOS_JSON = 2; // 1 reintento si el modelo respondió pero el JSON salió roto
  const promptTotalChars = systemPrompt.length + userPrompt.length;
  // 10-dic-2026, medido en ia_uso (14 días, entradas > 80k tokens): flashx 113 s en promedio y se corta a los 200 s;
  // glm-4.7 52 s, pero ~10 veces más caro. Apagado salvo que se defina VIABILIDAD_MODELO_GRANDE (p. ej. glm-4.7).
  const modeloGrande = process.env.VIABILIDAD_MODELO_GRANDE?.trim();
  if (!modeloPreferido && modeloGrande && promptTotalChars > 250_000) modeloPreferido = modeloGrande;
  // 20-ago-2026 (pedido explícito del usuario tras 3459-24-LE26): YA NO se salta directo a un
  // modelo "grande" cuando el prompt supera UMBRAL_PROMPT_GRANDE_CHARS. Ese salto (a glm-5.2, vía
  // GLM_TEXT_MODEL_FALLBACK3) dejaba afuera a los eslabones intermedios de la escalera —incluido
  // glm-4.5-air, que el usuario quiere que SIEMPRE se intente— y le daba al primario un margen
  // completo (240s) en vez del corto. Ahora, sea grande o no el prompt, se usa SIEMPRE la escalera
  // completa y en orden (flashx → GLM_TEXT_MODEL_FALLBACK → _FALLBACK2 → _FALLBACK3 → deepseek),
  // cada eslabón con su propio margen corto (ver timeoutMsRespaldoGlm más abajo): si uno da timeout,
  // pasa DE INMEDIATO al siguiente, sin esperar el margen completo. Esto ya es seguro desde que
  // timeoutMsRespaldoGlm (75s) capa lo que cuesta probar un eslabón que también falla — el problema
  // original que motivó el salto directo (497s quemados en 4928-23-LP26 antes de esa fecha) ya no
  // aplica. UMBRAL_PROMPT_GRANDE_CHARS queda sin uso activo (solo por si se necesita reactivar).
  if (promptTotalChars > UMBRAL_PROMPT_GRANDE_CHARS) {
    console.log(`[viabilidad-ia] prompt grande (${promptTotalChars} chars) — se usa la escalera completa en orden, sin saltos.`);
  }
  let ultimoErr = '';
  for (let intento = 0; intento < MAX_INTENTOS_JSON; intento++) {
    if (intento > 0) await sleep(5_000);
    let completion: any;
    const t0 = Date.now();
    try {
      // TIMEOUT PROPIO DE LOS RESPALDOS GLM (20-ago-2026, medido en vivo con 2422-144-LE26): un
      // respaldo GLM (misma cuenta Z.AI que el primario) que recibe el margen COMPLETO (240s) es
      // apostar a que un hermano del mismo modelo que ya no respondió sí lo haga — si Z.AI está
      // saturado/caído (como en esa corrida: primario Y los 2 respaldos GLM agotaron sus 240s
      // completos sin responder NADA), esos 240s×2 se comen TODO el presupuesto de la cadena y
      // DeepSeek —el único proveedor realmente distinto, con chance real de estar arriba— nunca
      // llega a intentarse. Más corto (no cero: sigue siendo un intento legítimo si el problema
      // era puntual de ESE modelo, no de la cuenta completa) deja presupuesto real para DeepSeek.
      const timeoutMsRespaldoGlm = Math.max(30_000, Number(process.env.VIABILIDAD_LLM_TIMEOUT_MS_RESPALDO_GLM) || 75_000);
      completion = await crearChatIA({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.15,
        stream: false,
        // 19-ago-2026: configurable. Con 32.000 fijos, una licitación con manifiesto largo (125
        // ítems en 4928-23-LP26) termina en finish=length y el JSON llega sin los últimos bloques
        // del esquema — veredicto, tarjeta_decision, lineas_a_atacar. El default no cambia; sube
        // VIABILIDAD_MAX_TOKENS cuando el modelo lo soporte y el informe se esté cortando.
        max_tokens: Math.max(8_000, Number(process.env.VIABILIDAD_MAX_TOKENS) || 32_000),
        response_format: { type: 'json_object' },
        _esfuerzoKimi: 'low', // K3 razonando en 'high' no alcanza a responder con bases largas (22-dic-2026)
      }, {
        timeoutMs: timeoutMsRespaldoGlm,
        // 13-ago-2026 (pedido del usuario, medido en vivo con 1211839-58-LE26: flashx colgado
        // gastó 690s de los cuales la mayoría fue esperar su propio timeout antes de caer al
        // respaldo). El modelo PRINCIPAL (flashx, pensado para ser el rápido) tiene un margen
        // más corto — casos reales exitosos tardaron 4-93s; si no responde en ese margen, mejor
        // pasar pronto a la cadena de respaldo (que sí conserva el margen completo, 240s por
        // defecto, para los modelos de última instancia). Configurable con
        // VIABILIDAD_LLM_TIMEOUT_MS_PRIMARIO. Mismo margen corto aunque el prompt sea grande
        // (20-ago-2026: ya no se fuerza un modelo "grande" como principal — ver nota arriba).
        timeoutMsPrimario: Math.max(60_000, Number(process.env.VIABILIDAD_LLM_TIMEOUT_MS_PRIMARIO) || 130_000),
        // STREAMING + corte por inactividad (23-sep-2026, 966131-54-LP26: 63k tokens de entrada,
        // salida larga; los 6 eslabones "dieron timeout" aunque respondían — flashx tarda ~280s en
        // generar 16k tokens, más que los 130s/75s de arriba). Ahora esos timeouts solo cubren la
        // espera de cabeceras; mientras el modelo mande datos NO se corta, y si se queda callado
        // VIABILIDAD_STREAM_IDLE_MS (45s) se pasa al siguiente eslabón. Topes totales por eslabón:
        // primario 330s, respaldos 240s (siempre acotados por deadlineMs).
        streamIdleMs: Math.max(20_000, Number(process.env.VIABILIDAD_STREAM_IDLE_MS) || 45_000),
        streamCapMsPrimario: Math.max(120_000, Number(process.env.VIABILIDAD_STREAM_CAP_MS_PRIMARIO) || (PROVEEDOR_VIABILIDAD === 'zai' ? 200_000 : 300_000)),
        streamCapMs: Math.max(90_000, Number(process.env.VIABILIDAD_STREAM_CAP_MS) || 300_000),
        soloGlm: true,
        // 25-nov-2026 (pedido del dueño): GLM barato→caro sin glm-5.2 → Kimi → Gemini; sin DeepSeek. Manda sobre los flags de abajo.
        cadenaViabilidad: true,
        // ÚLTIMO RECURSO DEEPSEEK (20-ago-2026, pedido explícito del usuario tras 2422-144-LE26:
        // glm-5.2 y glm-4.7 se agotaron por timeout y la licitación quedó SIN análisis). La
        // preferencia sigue siendo GLM —DeepSeek solo se toca cuando la escalera GLM completa se
        // agotó—, pero es mejor terminar el informe con deepseek-v4-flash que devolver un error.
        // Se apaga con VIABILIDAD_RESPALDO_DEEPSEEK=0.
        deepSeekUltimoRecurso: process.env.VIABILIDAD_RESPALDO_DEEPSEEK !== '0',
        // ESLABÓN FINAL GEMINI (31-ago-2026, pedido del usuario tras 2408-165-LE26 y
        // 1079650-68-LE26): DeepSeek —hasta ahora el último de la fila— estaba sin saldo, así que
        // la cadena moría con su 402 y la licitación quedaba sin análisis. Gemini va DETRÁS de
        // DeepSeek: es el tercer proveedor distinto, con cuota propia, y solo se toca cuando los 4
        // GLM y DeepSeek ya fallaron. Se apaga con VIABILIDAD_RESPALDO_GEMINI=0.
        geminiUltimoRecurso: process.env.VIABILIDAD_RESPALDO_GEMINI !== '0',
        // Tope de tiempo para la CADENA completa. OJO: por debajo del tope duro del JOB
        // (VIABILIDAD_JOB_TIMEOUT_MS en la ruta API, 600s por defecto — ver
        // app/api/licitacion-viabilidad-ia/[codigo]/route.ts) a propósito: si este deadline fuera
        // igual o mayor, la cadena podría seguir "intentando" justo cuando el job YA se marcó
        // error por tope duro, y el usuario vería "falló" aunque el análisis real llegara segundos
        // después. Con margen de 120s (para guardar el informe, regenerar el costeo, etc.), un
        // resultado real siempre llega ANTES de que el job se dé por vencido.
        // 25-sep-2026 (4305-18-LE26, prompt de 242k chars): con 480s y el primario gastando 330s, a los
        // respaldos les quedaban ~150s: glm-5 murió por presupuesto y DeepSeek/Gemini NUNCA se probaron.
        // Primario 150s + hasta 4 respaldos de 240s caben en 1080s; el tope del job (route.ts) queda 120s encima.
        deadlineMs: Math.max(180_000, Number(process.env.VIABILIDAD_LLM_DEADLINE_MS) || 1_080_000),
        ...(modeloPreferido && modeloPreferido !== 'kimi' ? { modeloPreferido } : { proveedorPreferido: modeloPreferido || PROVEEDOR_VIABILIDAD }),
      });
    } catch (e: any) {
      // La CADENA completa (primario + los 2 respaldos GLM) ya se agotó dentro de crearChatIA —
      // reintentar el mismo bloque de nuevo no va a cambiar el resultado, solo suma minutos
      // muertos y gasto. Se propaga de inmediato en vez de darle otra vuelta completa.
      // 31-ago-2026: el rótulo decía "GLM no respondió" para CUALQUIER fallo de la cadena, incluido
      // el de DeepSeek (último eslabón, otro proveedor). En 2408-165-LE26 y 1079650-68-LE26 eso hizo
      // leer un "402 Insufficient Balance" de la cuenta DeepSeek como si los 4 modelos GLM estuvieran
      // sin saldo, cuando GLM respondía normal. El mensaje de crearChatIA ya viene desglosado por
      // eslabón (ver intentarCadena en gemini.ts), así que acá solo se nombra la cadena, no un
      // proveedor. 320 chars: el desglose de 5 eslabones no entra en 200.
      throw new Error(`La cadena de IA no respondió — ${String(e?.message ?? e).slice(0, 320)}`);
    }
    const finish = completion.choices?.[0]?.finish_reason;
    // ── Telemetría SIEMPRE visible: tiempo + tokens + costo estimado ─────────────
    // Es la señal clave para optimizar: cuánto tardó, cuántos tokens de entrada/salida
    // y el costo. Tarifas GLM configurables por env (por defecto GLM-4.6 de Z.AI, USD/millón).
    const segs = ((Date.now() - t0) / 1000).toFixed(1);
    const u = completion.usage ?? {};
    const inTok  = Number(u.prompt_tokens ?? 0);
    const outTok = Number(u.completion_tokens ?? 0);
    const totTok = Number(u.total_tokens ?? (inTok + outTok));
    // CACHÉ DE INPUT (Z.AI cachea el prefijo idéntico AUTOMÁTICAMENTE): los tokens ya cacheados
    // se cobran mucho más barato. Medido: el system prompt (idéntico entre llamadas) sale ~99,7%
    // cacheado en la 2ª llamada y el prefill baja ~4×. Descontamos su costo para no sobreestimar.
    const cachedTok = Number(u.prompt_tokens_details?.cached_tokens ?? 0);
    const precIn  = Number(process.env.GLM_PRICE_IN_USD_PER_M  ?? 0.43); // GLM-4.6 Z.AI: $0.43/M in
    const precOut = Number(process.env.GLM_PRICE_OUT_USD_PER_M ?? 1.74); // GLM-4.6 Z.AI: $1.74/M out
    const precCached = Number(process.env.GLM_PRICE_CACHED_IN_USD_PER_M ?? precIn * 0.2); // input cacheado ~1/5
    const inSinCache = Math.max(0, inTok - cachedTok);
    const costo = (inSinCache / 1e6) * precIn + (cachedTok / 1e6) * precCached + (outTok / 1e6) * precOut;
    const cacheStr = cachedTok > 0 ? ` (cache=${cachedTok}, ${Math.round((cachedTok / Math.max(1, inTok)) * 100)}%)` : '';
    // MODELO REAL que respondió, no el primario configurado: cuando el primario se cuelga,
    // crearChatIA cae a la cadena de respaldo y responde OTRO modelo. Loguear MODELO_TEXTO
    // hacía que un análisis resuelto por DeepSeek apareciera como "GLM glm-4.7-flashx", con
    // el costo calculado a tarifa GLM — engañoso justo cuando se está diagnosticando lentitud.
    const modeloReal = String(completion.model || MODELO_TEXTO);
    const esPrimario = modeloReal === MODELO_VIABILIDAD;
    console.log(
      `[viabilidad-ia] 💰 ${modeloReal}${esPrimario ? '' : ' (RESPALDO)'} · ${segs}s · in=${inTok}${cacheStr} out=${outTok} tot=${totTok} tok · finish=${finish} · ~$${costo.toFixed(4)} USD${/^glm/.test(modeloReal) ? '' : ' [costo a tarifa GLM; el real está en la línea [ia]]'} (intento ${intento})`,
    );
    dbg(`llamarGlmJSON: respuesta finish=${finish} · usage=${JSON.stringify(completion.usage ?? {})}`);
    const txt = String(completion.choices?.[0]?.message?.content ?? '');
    // Parser tolerante compartido: sanea caracteres de control y repara truncado. v4.0 (P11): si
    // hubo que reparar (o el modelo cortó por largo), queda registrado en la traza.
    const { valor: parsed, reparado } = parseJsonIAConTraza(txt);
    if (parsed) {
      if (traza) { traza.modelo = modeloReal; traza.reparado = reparado || finish === 'length'; }
      return parsed;
    }
    // Sin esto, un JSON inválido es indiagnosticable: deja ver QUÉ devolvió el modelo.
    console.warn(`[viabilidad-ia] JSON inválido (${txt.length} chars). Inicio: ${JSON.stringify(txt.slice(0, 250))} … Fin: ${JSON.stringify(txt.slice(-250))}`);
    try { JSON.parse(txt); } catch (e: any) {
      const pos = Number(String(e?.message).match(/position (\d+)/)?.[1]);
      if (Number.isFinite(pos)) console.warn(`[viabilidad-ia] JSON inválido — error en la posición ${pos}: ${JSON.stringify(txt.slice(Math.max(0, pos - 120), pos + 120))}`);
    }
    ultimoErr = `${modeloReal}: JSON inválido (finish=${finish})`;
    if (intento + 1 < MAX_INTENTOS_JSON) console.warn(`[viabilidad-ia] reintentando la llamada completa (${intento + 1}/${MAX_INTENTOS_JSON})...`);
  }
  throw new Error(`GLM devolvió JSON inválido tras ${MAX_INTENTOS_JSON} intentos: ${ultimoErr}`);
}

async function llamarGeminiNativoJSON(systemPrompt: string, userPrompt: string): Promise<any> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY no configurada');

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ parts: [{ text: userPrompt }] }],
    // maxOutputTokens MODERADO a propósito: un tope enorme hace que la generación tarde
    // tanto que se cuelga (timeout = NADA que reparar). Un tope moderado RETORNA rápido; si
    // el manifiesto no cupo, queda finishReason=MAX_TOKENS y lo salvamos con
    // repararJSONTruncado() (manifiesto va AL FINAL: solo se pierde su cola, no el informe).
    // thinkingBudget:0 — CRÍTICO en Gemini 2.5 Flash: con thinking activo, un prompt grande
    // (~58k tokens in) gasta el presupuesto de salida PENSANDO y el JSON sale truncado/vacío
    // → "Gemini devolvió JSON inválido". Apagarlo libera los 40k para el informe y ahorra tokens.
    generationConfig: { temperature: 0.15, responseMimeType: 'application/json', maxOutputTokens: 40_000, thinkingConfig: { thinkingBudget: 0 } },
  });

  // Paciente ante el 503 "high demand" (overload de Google), el 429 (límite/min) Y el
  // TIMEOUT de generación: con muchos documentos (medido: 12 docs ≈ 200k chars) Gemini
  // tarda ~3 min en producir el JSON completo, y un timeout corto abortaba el análisis y
  // lo devolvía como 500 genérico. Ahora:
  //  - El modelo ESTABLE va PRIMERO (gemini-flash-latest da muchos menos 503 que 2.5-flash).
  //  - Timeout amplio por intento (240s), pero acotado a un PRESUPUESTO GLOBAL (~285s, por
  //    debajo del maxDuration=300 de la ruta) para no pasarnos y devolver limpio si no da.
  //  - El timeout/fallo de red se trata como TRANSITORIO (reintenta con el otro modelo), no
  //    como error fatal.
  // Todos los intentos con el alias ESTABLE/rápido (flash-latest): 2.5-flash es más lento
  // y al generar el JSON grande se colgaba. El 503 "high demand" es de Google y solo se
  // cura reintentando, así que damos varios intentos cortos dentro del presupuesto global.
  const ESPERAS = [0, 5_000, 10_000, 18_000, 28_000];
  const MODELOS  = [GEMINI_MODEL_FALLBACK, GEMINI_MODEL_FALLBACK, GEMINI_MODEL_FALLBACK, GEMINI_MODEL_FALLBACK, GEMINI_MODEL];
  const TIMEOUT_MAX = 200_000;
  const DEADLINE = Date.now() + 290_000;
  let ultimoErr = '';
  for (let intento = 0; intento < ESPERAS.length; intento++) {
    if (intento > 0) await sleep(ESPERAS[intento]);
    const restante = DEADLINE - Date.now();
    if (restante < 30_000) break; // sin margen para otro intento útil
    const modelo = MODELOS[intento] || GEMINI_MODEL_FALLBACK;
    let res: Response;
    try {
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${apiKey}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(Math.min(TIMEOUT_MAX, restante)) },
      );
    } catch (e) {
      // Timeout de generación o fallo de red → transitorio: reintenta con el otro modelo.
      ultimoErr = `${modelo} timeout/red: ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`;
      console.warn(`[viabilidad-ia] ${modelo} timeout/red, reintento ${intento + 1}/${ESPERAS.length}...`);
      continue;
    }
    if (res.ok) {
      const data = await res.json();
      const finish = data.candidates?.[0]?.finishReason;
      const txt = String(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
      // Parser tolerante compartido: sanea caracteres de control y repara truncado (el
      // manifiesto va al final del esquema, así que si se corta solo se pierde su cola).
      let parsed = parseJsonIA(txt);
      // Si vino truncado (MAX_TOKENS), intenta salvarlo cerrando el JSON en el último objeto
      // completo (el manifiesto va AL FINAL: solo se pierde su cola, no el informe).
      if (!parsed && txt) {
        const reparado = repararJSONTruncado(txt);
        if (reparado) parsed = parseJsonIA(reparado);
      }
      if (parsed) return parsed;
      // HTTP 200 pero JSON inservible (vacío / truncado irrecuperable / RECITATION / bloqueado):
      // es TRANSITORIO (le pasa a Gemini bajo carga) → NO abortamos, REINTENTAMOS con el
      // siguiente modelo/intento. Antes se lanzaba "JSON inválido" a la primera y se caía todo
      // aunque el reintento hubiese funcionado (el fallo es intermitente).
      ultimoErr = `${modelo} 200 sin JSON usable (finish=${finish}, ${txt.length} chars)`;
      console.warn(`[viabilidad-ia] ${modelo} devolvió JSON inválido (finish=${finish}) → reintento ${intento + 1}/${ESPERAS.length}...`);
      continue;
    }
    ultimoErr = `${modelo} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`;
    if (res.status !== 429 && res.status !== 503) break; // permanente → no reintentar
    console.warn(`[viabilidad-ia] ${modelo} ${res.status} transitorio, reintento ${intento + 1}/${ESPERAS.length}...`);
  }
  throw new Error(`Gemini saturado (reintentos agotados): ${ultimoErr}`);
}

// VEREDICTO DETERMINISTA de COSTEO/COTIZACIÓN (VINCULANTE, no solo pista) — "¿CÓMO se cotiza?", NO
// "a quién se adjudica" (ver veredictoAdjudicacionDeterminista arriba, que es la única que decide
// adjudicación desde el 21-jul-2026). Esta función queda para reconectarse al decidir la
// ESTRUCTURA DEL COSTEO (cuántas hojas/líneas en el Excel) de forma independiente de la
// adjudicación — pendiente, "después vemos el costeo" (fase siguiente). A la fecha, tipoCosteo
// sigue derivándose de adj.como_se_adjudica más abajo; esta función no se llama todavía.
//
// Orden de reglas (de mayor a menor autoridad):
//   0. Se puede ofertar a un SUBCONJUNTO de ítems/líneas → por_linea. Manda incluso sobre el
//      total único: suma alzada es todo-o-nada, así que poder omitir ítems lo descarta.
//   1. Total único al pie (formato de oferta manda) → suma_alzada, aunque las bases digan "por línea".
//   2. Lenguaje explícito "se oferta/evalúa por línea" (sin total único) → por_linea.
//   3. Correlativo CONTINUO 1..N cruzando hojas → suma_alzada (una planilla integrada, no lotes).
//   4. Rubros/categorías A/B/C bajo un total → suma_alzada (costeo desglosado por rubro).
//   5. Correlativo que REINICIA/REPITE por línea, o numeración compuesta 1.1/1.2 → por_linea.
// `veredictoModalidadDeterminista` vive en modalidad-costeo.ts: la usa también el costeo sin IA.

// TEXTO "VERTICAL" (una palabra por línea) — recompactado SOLO para el prompt.
//
// Caso real 2422-144-LE26 (20-ago-2026): "BASES_ADMINISTRATIVAS.pdf" salió de pdf-text con
// 11.030 líneas y 6 caracteres de promedio por línea — cada palabra del documento en su propia
// línea. Eso hace dos daños: (a) infla los tokens del prompt muchísimo (cada salto de línea es un
// token y además parte las palabras en más piezas), que fue lo que llevó el prompt a 202.728
// chars y dejó a glm-5.2 y glm-4.7 en timeout sin poder analizar la licitación; y (b) le entrega
// la prosa despedazada al modelo, que ahí se pierde cláusulas enteras (en este caso "La licitación
// se realizará por líneas… cada oferente podrá ofertar por una o más de las siguientes líneas",
// justo el dato que define si el costeo va por línea o global).
//
// Se rearma pegando las palabras de cada página en párrafos. Los marcadores [[PÁGINA N]] quedan
// intactos y en su propia línea: las citas del informe se apoyan en ellos.
//
// OJO — esto es SOLO para el prompt. Los detectores deterministas y el parser de planilla siguen
// leyendo el texto ORIGINAL a propósito: varios de ellos (parsearItemizadoPdf, las tablas de
// Word) se apoyan justamente en que cada celda venga en su propia línea. Compactar ahí rompería
// la lectura del itemizado.
const RE_MARCA_PAGINA = /^\[\[P[ÁA]GINA[^\]]*\]\]$/i;
export function compactarTextoVertical(texto: string): string {
  const lineas = texto.split(/\r?\n/);
  if (lineas.length < 400) return texto;
  const utiles = lineas.filter(l => l.trim() && !RE_MARCA_PAGINA.test(l.trim()));
  if (utiles.length < 300) return texto;
  const promedio = utiles.reduce((a, l) => a + l.trim().length, 0) / utiles.length;
  if (promedio > 12) return texto; // texto normal (párrafos o tablas): no se toca

  const out: string[] = [];
  let buffer: string[] = [];
  const volcar = () => { if (buffer.length) { out.push(buffer.join(' ')); buffer = []; } };
  for (const cruda of lineas) {
    const l = cruda.trim();
    if (!l) continue;
    if (RE_MARCA_PAGINA.test(l)) { volcar(); out.push(l); continue; }
    buffer.push(l);
    // Corta el párrafo en el punto final: deja el texto en frases legibles en vez de un muro.
    if (/[.:;]$/.test(l)) volcar();
  }
  volcar();
  return out.join('\n');
}

// Arma el bloque de documentos para el ANÁLISIS con recorte por jerarquía: los que DECIDEN
// (aclaraciones/bases/técnicas por prioridadDoc ≤ 3, y la planilla del parser) van ENTEROS; los
// anexos/formularios de relleno se recortan a MAX_CHARS_DOC_RELLENO; tope global MAX_CHARS_DOCS_ANALISIS.
function recortarDocsParaAnalisis(leidos: DocLeido[], docFuentePlanilla?: string): { texto: string; recortadoDocs: number; truncadoGlobal: boolean } {
  let recortadoDocs = 0;
  const partes = leidos.map(d => {
    // La planilla puede venir de VARIOS formularios unidos ("A + B", ver parsearPlanillaCosteo):
    // todos son fuente y ninguno se recorta.
    // Con la pauta de evaluación tampoco se recorta, tenga la categoría que tenga (324-57-LP26: bases sin categoría, tabla en el carácter 44.388).
    const protegido = prioridadDoc(d.nombre, d.categoria) <= 3 || d.nombre === docFuentePlanilla || traePautaDeEvaluacion(d.texto)
      || (docFuentePlanilla ?? '').split(' + ').includes(d.nombre);
    let txt = compactarTextoVertical(d.texto);
    if (txt.length !== d.texto.length) {
      console.log(`[viabilidad-ia] "${d.nombre}": texto vertical (una palabra por línea) recompactado para el prompt: ${d.texto.length} → ${txt.length} chars.`);
    }
    if (!protegido && txt.length > MAX_CHARS_DOC_RELLENO) {
      txt = txt.slice(0, MAX_CHARS_DOC_RELLENO) + '\n[...anexo/relleno recortado para el análisis...]';
      recortadoDocs++;
    }
    return `\n\n===== DOCUMENTO: ${d.nombre} ${d.categoria ? `[${d.categoria}]` : ''} =====\n${txt}`;
  });
  let texto = partes.join('');
  let truncadoGlobal = false;
  if (texto.length > MAX_CHARS_DOCS_ANALISIS) {
    texto = texto.slice(0, MAX_CHARS_DOCS_ANALISIS) + '\n[...truncado: documentos de menor jerarquía omitidos...]';
    truncadoGlobal = true;
  }
  return { texto, recortadoDocs, truncadoGlobal };
}

// ─── Saneamiento de la salida del modelo ─────────────────────────────────────────
// La salida de Gemini es no confiable: claves faltantes, tipos cambiados, arrays como
// objetos. En vez de un responseSchema gigante (que si queda mal devuelve 400 y rompe
// la feature), normalizamos en código garantizando la FORMA del esquema. Así la BD y el
// front (que usa `?.` por todas partes) nunca reciben algo que reviente.
const _arr = <T,>(x: any): T[] => (Array.isArray(x) ? x : []);
const _obj = (x: any): any => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const _str = (x: any): string => (typeof x === 'string' ? x : x == null ? '' : String(x));
const _num = (x: any): number | null => (x == null || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);
const _bool = (x: any): boolean => x === true || x === 'true' || x === 1;
// Nº de línea tolerante: v3.3 emite "L1"/"L12" (string); v3.2 y antes emitían 1 (número). Extrae
// los dígitos donde estén. Sin dígitos → 1 (default seguro, igual que el mapeo histórico).
const _lineaNum = (x: any): number => { const m = String(x ?? '').match(/\d+/); return m ? Number(m[0]) : 1; };


// ─── CORRECTOR DETERMINISTA DE PÁGINAS DE CITA ───────────────────────────────────
// El modelo cita a veces la página IMPRESA del PDF (footer "Página 7 de 36", que arranca tras
// portadas/decreto), NO la página física. Aunque el prompt lo prohíbe, el modelo débil la sigue
// usando → la cita manda al usuario a la página equivocada. Fix robusto: NO confiamos en el número
// del modelo; ubicamos la sección citada en el documento (por encabezado de artículo numerado o por
// keywords) y reescribimos la página al número del marcador [[PÁGINA N]] REAL. Solo se corrige
// cuando la ubicación es CONFIABLE (para no romper citas que ya estaban bien).
const _normCita = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
interface PagWin { pag: number; norm: string }
function ventanasPagina(texto: string): PagWin[] {
  const re = /\[\[P[ÁA]GINA\s*(\d+)(?:\s*-\s*\d+)?\]\]/gi;
  const marks: { pag: number; idx: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) marks.push({ pag: Number(m[1]), idx: m.index });
  if (!marks.length) return [];
  const out: PagWin[] = [];
  for (let i = 0; i < marks.length; i++) {
    const fin = i + 1 < marks.length ? marks[i + 1].idx : texto.length;
    out.push({ pag: marks[i].pag, norm: _normCita(texto.slice(marks[i].idx, fin)) });
  }
  return out;
}
// Mapa "número de artículo/punto" → primera página donde aparece su encabezado (## N. TÍTULO).
function mapaArticulos(texto: string): Map<string, number> {
  const map = new Map<string, number>();
  let pag = 0;
  for (const ln of texto.split('\n')) {
    const pm = ln.match(/\[\[P[ÁA]GINA\s*(\d+)/i);
    if (pm) { pag = Number(pm[1]); continue; }
    const hm = ln.match(/^#{0,4}\s*(\d{1,2}(?:\.\d{1,2})?)[.\-)]\s+[A-Za-zÁÉÍÓÚÑ]/);
    if (hm && pag > 0) { const n = hm[1]; if (!map.has(n)) map.set(n, pag); }
  }
  return map;
}
const _STOP_CITA = new Set(['de','la','el','los','las','del','y','o','a','en','para','por','con','se','un','una','al','que','su','sus','base','bases','oferta','ofertas','anexo','articulo','punto','numeral']);
function _tokensSeccion(sec: string): { nums: string[]; palabras: string[] } {
  const nums = (sec.match(/\d+(?:\.\d+)*/g) || []).filter(n => n.length <= 6);
  const palabras = _normCita(sec).split(' ').filter(w => w.length >= 4 && !_STOP_CITA.has(w) && !/^\d/.test(w));
  return { nums, palabras };
}
// Página real de una sección, o null si no se ubica con confianza suficiente.
function paginaRealSeccion(seccion: string, wins: PagWin[], arts: Map<string, number>): number | null {
  const tk = _tokensSeccion(seccion);
  // 1) Sección con nombre → match por keywords sobre las ventanas de página.
  if (tk.palabras.length) {
    let best = -1, bestScore = 0, second = 0;
    for (const w of wins) {
      let s = 0;
      for (const p of tk.palabras) if (w.norm.includes(p)) s++;
      for (const n of tk.nums) if (new RegExp(`(^|[^\\d.])${n.replace('.', '\\.')}([^\\d]|$)`).test(w.norm)) s += 1;
      if (s > bestScore) { second = bestScore; bestScore = s; best = w.pag; }
      else if (s > second) second = s;
    }
    // Exige match FUERTE y claramente único para no reescribir a ciegas una cita ya correcta.
    if (bestScore >= 3 && bestScore >= second + 2) return best;
    return null;
  }
  // 2) Sección = número de artículo pelado → mapa de encabezados (muy confiable).
  if (tk.nums.length === 1 && arts.has(tk.nums[0])) return arts.get(tk.nums[0])!;
  return null;
}
// Recorre el informe y corrige la página de cada "fuente". Muta el objeto in situ.
export function corregirPaginasCitas(inf: any, leidos: { nombre: string; texto: string }[]): { corregidas: number; total: number } {
  const porDoc = new Map<string, { wins: PagWin[]; arts: Map<string, number> }>();
  const normNombre = new Map<string, string>();
  for (const d of leidos) {
    if (!d.texto || !/\[\[P[ÁA]GINA/i.test(d.texto)) continue; // solo docs con marcadores
    porDoc.set(d.nombre, { wins: ventanasPagina(d.texto), arts: mapaArticulos(d.texto) });
    normNombre.set(_normCita(d.nombre), d.nombre);
  }
  let corregidas = 0, total = 0;
  if (!porDoc.size) return { corregidas, total };
  const walk = (o: any) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (k === 'fuente' && typeof v === 'string' && v.includes('·')) {
        const partes = v.split('·').map(s => s.trim());
        const pm = partes.length >= 2 ? partes[partes.length - 1].match(/p[áa]g\.?\s*(\d+)/i) : null;
        if (pm) {
          total++;
          const docCit = partes[0];
          let doc = porDoc.get(docCit);
          if (!doc) { const key = [...normNombre.keys()].find(kk => kk.includes(_normCita(docCit)) || _normCita(docCit).includes(kk)); if (key) doc = porDoc.get(normNombre.get(key)!); }
          if (doc) {
            const seccion = partes.slice(1, partes.length - 1).join(' · ');
            const real = paginaRealSeccion(seccion, doc.wins, doc.arts);
            if (real != null && real !== Number(pm[1])) {
              (o as any)[k] = v.replace(/p[áa]g\.?\s*\d+(\s*\(aprox[^)]*\))?/i, `pág. ${real}`);
              corregidas++;
            }
          }
        }
      } else walk(v);
    }
  };
  walk(inf);
  return { corregidas, total };
}

// ¿El informe trae un problema de MANIFIESTO que amerita reintentar el análisis completo antes de
// guardar? Dos reglas del validador comparten el mismo tratamiento porque las dos bloquean el
// Frente D (costeo) por completo si se guardan tal cual:
//   V-12 — manifiesto COLAPSADO (cada línea/lote resumida a un ítem genérico).
//   V-09 — manifiesto VACÍO (0 ítems, sin exclusión) — agregado 28-jul-2026, mismo nivel de
//   gravedad que V-12 (nada que costear), antes solo se guardaba en _validador sin reintentar nada.
//   V-23 — (v4.0, P8) calidad mínima del manifiesto: encabezados como producto, cantidades que son
//   el número de fila, sin unidades, texto cortado (Valdivia: 21 "ítems" que eran membretes).
function _reglaManifiestoQueFalla(r: any): 'V-09' | 'V-12' | 'V-23' | null {
  const hallazgos = r?._validador?.hallazgos;
  if (!Array.isArray(hallazgos)) return null;
  if (hallazgos.some((h: any) => h?.regla === 'V-12' && h?.severidad === 'error')) return 'V-12';
  if (hallazgos.some((h: any) => h?.regla === 'V-09' && h?.severidad === 'error')) return 'V-09';
  if (hallazgos.some((h: any) => h?.regla === 'V-23' && h?.severidad === 'error')) return 'V-23';
  return null;
}

// Orquestación (v4.0; el nombre analizarViabilidadIAV3 se conserva porque lo usan los scripts de
// regresión) + REINTENTO AUTOMÁTICO SI EL MANIFIESTO COLAPSÓ (Frente A.2, 21-jul-2026). Caso
// real 2920-30-LE26: el 1er intento cayó a un modelo de respaldo por timeout del principal y devolvió
// 6 ítems genéricos (uno por línea, "unidad_medida: Línea") en vez de los 117 productos reales — el
// validador (V-12) lo detecta, pero por sí solo NO arregla nada: hasta hoy se guardaba igual y el
// Excel de costeo salía con una fila por línea, inútil. Antes de aceptar ese resultado, se intenta
// UNA vez más completa (vuelve a leer documentos y a llamar al modelo desde cero — el mismo camino
// normal probar-primario-antes-de-caer-a-respaldo de siempre, no hay un modo "forzar primario"
// aparte: la única variable es si esta vez el modelo principal alcanza a responder a tiempo). Si el
// reintento sale limpio, se usa. Si TAMBIÉN colapsa, se guarda el menos degradado de los dos (más
// ítems) pero forzado a REVISION_HUMANA con un motivo explícito — nunca se guarda un colapso doble
// en silencio. Costo: hasta 2x SOLO en los casos que colapsan (la mayoría no dispara V-12).
//
// 23-jul-2026: envuelto en conAcumuladorCostoIA para poder loguear el TOTAL gastado en la corrida
// completa (puede ser 1 o 2 llamadas al modelo, más sus respaldos) — antes solo se veía el costo
// de cada llamada suelta, sin un total a la vista. Se loguea SIEMPRE al salir, incluso si la
// corrida termina en error (para ver cuánto se alcanzó a gastar antes de fallar).
// Tabla de montos por ítem de las bases (presupuesto.por_linea, cada fila con su frase literal): si hay ≥2
// filas con frase y monto, es evidencia determinista de que cada línea tiene su propio presupuesto, sin
// depender de que el modelo la reporte en adjudicacion.evidencias (1057448-45-LP26 salía "no claro").
function evidenciaPresupuestoPorLineaDeTabla(porLineaCrudo: unknown): EvidenciaAdj[] {
  const filas = (Array.isArray(porLineaCrudo) ? porLineaCrudo : []).filter((l: any) => l?.cita?.frase && String(l?.monto_texto || '').trim());
  if (filas.length < 2) return [];
  const c = filas[0].cita;
  return [{ tipo: 'PRESUPUESTO_POR_LINEA', origen: 'detector', cita: { documento: String(c.documento || ''), numeral: String(c.numeral || ''), frase: String(c.frase) } }];
}

export async function analizarViabilidadIAV3(codigo: string, onFase?: (fase: FaseAnalisisIA) => void, opts: OpcionesAnalisis = {}): Promise<any | null> {
  // El log TOTAL debe leerse DENTRO del callback de conAcumuladorCostoIA (que corre dentro de
  // AsyncLocalStorage.run): fuera de ahí el contexto ya cerró y costoAcumuladoActual() da null.
  return conAcumuladorCostoIA(async () => {
    const t0 = Date.now();
    try {
      return await _orquestarAnalisisV3(codigo, onFase, opts);
    } finally {
      const ac = costoAcumuladoActual();
      if (ac) {
        console.log(
          `[viabilidad-ia] 💰 TOTAL ${codigo}: ${ac.llamadas} llamada(s) IA · in=${ac.inTok} out=${ac.outTok} tok · ~$${ac.costoUSD.toFixed(4)} USD · ${((Date.now() - t0) / 1000).toFixed(1)}s`,
        );
      }
    }
  });
}

async function _orquestarAnalisisV3(codigo: string, onFase?: (fase: FaseAnalisisIA) => void, opts: OpcionesAnalisis = {}): Promise<any | null> {
  console.log(`[viabilidad-ia] ${codigo}: ▶ arrancando análisis de viabilidad IA…`);
  const primero = await _analizarViabilidadIAV4Intento(codigo, onFase, opts);
  const problemaPrimero = primero ? _reglaManifiestoQueFalla(primero) : null;
  if (!primero || !problemaPrimero) return primero;

  console.warn(`[viabilidad-ia-v3] ${codigo}: manifiesto de productos con problema (${problemaPrimero}) en el 1er intento → reintentando análisis completo una vez más antes de guardar.`);
  // El 2º intento SIEMPRE va fresco: con el checkpoint reutilizaría la misma respuesta del modelo y el reintento no serviría de nada.
  const segundo = await _analizarViabilidadIAV4Intento(codigo, onFase, { ...opts, fresco: true });
  if (!segundo) return primero; // el reintento no produjo nada (docs/red) → nos quedamos con el primero

  const problemaSegundo = _reglaManifiestoQueFalla(segundo);
  if (!problemaSegundo) {
    console.log(`[viabilidad-ia-v3] ${codigo}: el reintento resolvió el problema del manifiesto (${problemaPrimero} ya no aparece) — se usa el 2º intento.`);
    return segundo;
  }

  const nPrimero = Array.isArray(primero?.productos?.items) ? primero.productos.items.length : 0;
  const nSegundo = Array.isArray(segundo?.productos?.items) ? segundo.productos.items.length : 0;
  const elegido = nSegundo >= nPrimero ? segundo : primero;
  const problemaElegido = elegido === segundo ? problemaSegundo : problemaPrimero;
  console.warn(`[viabilidad-ia-v3] ${codigo}: el reintento TAMBIÉN falló (${problemaSegundo}) — se guarda el menos degradado de los dos (${Math.max(nPrimero, nSegundo)} ítems) forzado a REVISION_HUMANA.`);
  if (elegido.veredicto && typeof elegido.veredicto === 'object') {
    elegido.veredicto.estado_veredicto = 'REVISION_HUMANA';
    if (!Array.isArray(elegido.veredicto.motivos_revision)) elegido.veredicto.motivos_revision = [];
    const detalle = problemaElegido === 'V-09'
      ? 'manifiesto de productos VACÍO (V-09) tras 2 intentos de análisis — no hay base para costear; revisar el documento fuente.'
      : problemaElegido === 'V-23'
      ? 'el listado de productos no pasó el control de calidad (V-23) tras 2 intentos — revisar el documento fuente antes de costear.'
      : 'manifiesto de productos posiblemente colapsado por línea/lote (V-12) tras 2 intentos de análisis — confirmar contra el documento fuente antes de costear.';
    elegido.veredicto.motivos_revision.push(detalle);
  }
  // El nivel se recalcula sobre el informe elegido (por si el reintento cambió un dato que usa).
  try { await aplicarNivel(elegido, codigo); } catch { /* el nivel del intento queda igual */ }
  return elegido;
}

// Un intento completo de análisis v4.0 (lectura de documentos + UNA llamada al modelo que EXTRAE +
// el código que DECIDE + validador + nivel de atractivo). Especificación 1 (P1-P11) y 2 (score).
async function _analizarViabilidadIAV4Intento(codigo: string, onFase?: (fase: FaseAnalisisIA) => void, opts: OpcionesAnalisis = {}): Promise<any | null> {
  console.log(`[viabilidad-ia] ${codigo}: === FASE leyendo_documentos ===`);
  try { onFase?.('leyendo_documentos'); } catch { /* noop */ }
  const docs = await cargarDocumentos(codigo);
  const leidos = docs.filter(d => d.ok);
  if (leidos.length === 0) return null;

  // ─── PORTERO DE LECTURA ──────────────────────────────────────────────────────────────────
  // (26-ago-2026.) Se mide la cobertura ANTES de gastar la primera llamada de IA. La cobertura viaja
  // al informe SIEMPRE (esté completa o no) para que el validador la pueda mirar y el usuario la vea.
  const cobertura = evaluarCoberturaLectura(docs.map(d => ({ nombre: d.nombre, categoria: d.categoria, texto: d.texto, metodo: d.metodo })));
  console.log(`[viabilidad-ia] ${codigo}: lectura — ${resumirCobertura(cobertura)}`);
  if (!cobertura.completa) {
    console.error(`[viabilidad-ia] ${codigo}: ⚠ EXPEDIENTE INCOMPLETO — el informe se marcará para revisión humana. `
      + `Sin leer: ${cobertura.criticosFaltantes.join(', ')}`);
  }

  const ctx = await cargarContexto(codigo);
  const cfg = await cargarConfigViabilidad(clienteCv());

  // FUENTES OFICIALES para las señales deterministas: NUNCA nuestros propios archivos (el Excel de
  // costeo que genera este sistema trae un total al pie por construcción y confirmaría lo que
  // nosotros mismos escribimos — bucle que se auto-refuerza).
  const fuentes = leidos.filter(d => (d.categoria || '').toUpperCase() !== 'DOCUMENTOS_PROPIOS' && !/^COSTEO_/i.test(d.nombre));

  let planilla: ReturnType<typeof parsearPlanillaCosteo> = null;
  try {
    planilla = parsearPlanillaCosteo(fuentes.map(d => ({ nombre: d.nombre, categoria: d.categoria, texto: d.texto, metodo: d.metodo })));
  } catch { /* opcional */ }
  // DETECTORES DE LA v3 → EVIDENCIAS de adjudicación (P1) y señales de costeo. Ya NO se inyectan
  // al prompt como "señal de modalidad": alimentan al código.
  const senales: SenalesDetectores = {
    tipoAdjudicacionMultiple: null, licitacionTipoMultiple: null, ofertaSubconjunto: null,
    participacionParcialPorLinea: null, lenguajePorLinea: null, presupuestoPorLinea: null,
    formulariosPorArchivo: [], cuadroPorLinea: null, totalUnico: false,
  };
  try {
    senales.totalUnico = detectarOfertaTotalUnico(fuentes);
    senales.lenguajePorLinea = detectarLenguajePorLinea(fuentes);
    senales.participacionParcialPorLinea = detectarParticipacionParcialPorLinea(fuentes);
    senales.presupuestoPorLinea = detectarPresupuestoPorLinea(fuentes);
    senales.ofertaSubconjunto = detectarOfertaSubconjuntoItems(fuentes);
    senales.cuadroPorLinea = detectarCuadroEconomicoPorLinea(fuentes);
    senales.formulariosPorArchivo = detectarFormulariosEconomicosPorArchivo(fuentes);
    senales.tipoAdjudicacionMultiple = detectarTipoAdjudicacionMultiple(fuentes);
    senales.licitacionTipoMultiple = detectarLicitacionTipoMultiple(fuentes);
  } catch { /* señal opcional */ }

  // ─── PROMPT v4.0 ───────────────────────────────────────────────────────────────────────────
  const ordenados = fuentes.slice().sort((a, b) => prioridadDoc(a.nombre, a.categoria) - prioridadDoc(b.nombre, b.categoria));
  const itemsMPTxt = (ctx.itemsMP || []).slice(0, 40).map((it: any, i: number) =>
    `${i + 1}. ${it.nombre || it.descripcion}${it.categoria ? ` [${it.categoria}]` : ''}${it.cantidad ? ` (cant ${it.cantidad}${it.unidad ? ' ' + it.unidad : ''})` : ''}`).join('\n') || '(la API MP no entregó ítems)';
  const { texto: docsTexto } = recortarDocsParaAnalisis(ordenados, planilla?.fuenteDoc);
  const userPrompt = construirUserPromptV4({ codigo, tipoLic: extractTipoFromCodigo(codigo) || '(desconocido)', meta: ctx.meta, itemsMPTxt, docsTexto });
  // Kill-switch del barrido: VIABILIDAD_BARRIDO_V35=0 lo quita (mismo interruptor que en la v3).
  let systemPrompt = SYSTEM_PROMPT_V4.replace('{{FAMILIAS}}', nombresFamilias(cfg))
    + (process.env.VIABILIDAD_BARRIDO_V35 === '0' ? '' : BLOQUE_BARRIDO_V4);
  // REGLAS APRENDIDAS (prompts auxiliares F.3-F.5): se agregan DESPUÉS del barrido. No cambian lo
  // que decide el código. Se guardan sus ids en el informe (`_reglas_activas`).
  const reglasActivas: number[] = [];
  try {
    const [reglasGlobal, reglasLecturaFirma] = await Promise.all([
      Promise.resolve([] as { id: number; regla: string }[]),   // (reglas aprendidas de ICA: no aplican a clientes)
      Promise.resolve([] as { id: number; regla: string; firma: string }[]),
    ]);
    if (reglasGlobal.length) systemPrompt += '\n\n' + bloqueReglasAprendidas(reglasGlobal.map(r => r.regla));
    const firmaActual = calcularFirmaDocumentos(leidos.map(d => ({ texto: d.texto })));
    const similares: string[] = [];
    const genericas: string[] = [];
    for (const r of reglasLecturaFirma) {
      if (firmaActual && r.firma && firmasSimilares(firmaActual, r.firma)) similares.push(r.regla);
      else genericas.push(r.regla);
    }
    if (similares.length) systemPrompt += bloqueReglasLecturaSimilares(similares);
    if (genericas.length) systemPrompt += bloqueReglasLectura(genericas);
    reglasActivas.push(...reglasGlobal.map(r => r.id), ...reglasLecturaFirma.map(r => r.id));
    if (reglasActivas.length) {
      console.log(`[viabilidad-ia-v4] ${codigo}: reglas del experto inyectadas — ${reglasGlobal.length} de viabilidad, ${genericas.length} de lectura${similares.length ? `, ${similares.length} de lectura POR FORMATO PARECIDO` : ''}.`);
    }
  } catch { /* las reglas son opcionales: si fallan, se analiza igual con el prompt base */ }
  // P11 · trazabilidad: hash del system prompt COMPLETO (con barrido y reglas inyectadas).
  const promptHash = createHash('sha256').update(systemPrompt).digest('hex');

  console.log(`[viabilidad-ia] ${codigo}: === FASE analizando_ia === (prompt v4 ${userPrompt.length} chars, ${leidos.length} documento(s) legible(s)) — llamando al modelo…`);
  try { onFase?.('analizando_ia'); } catch { /* noop */ }
  const tIA0 = Date.now();
  const traza: TrazaLlamada = {};
  // Solo ESTA llamada (el informe completo) se divide; las auxiliares (verificadores, extracciones) son chicas.
  const parsed = (IA_TEXT_PROVIDER !== 'gemini' && process.env.VIABILIDAD_DIVIDIR !== '0')
    ? await llamarAnalisisDividido(systemPrompt, userPrompt, traza, opts, codigo)
    : await llamarGeminiJSON(systemPrompt, userPrompt, traza);
  console.log(`[viabilidad-ia] ${codigo}: modelo ${traza.modelo || '?'} respondió en ${((Date.now() - tIA0) / 1000).toFixed(1)}s${parsed ? '' : ' — SIN respuesta utilizable'}${traza.reparado ? ' — JSON REPARADO' : ''}.`);
  if (!parsed || typeof parsed !== 'object') return null;
  console.log(`[viabilidad-ia] ${codigo}: === FASE verificando ===`);
  try { onFase?.('verificando'); } catch { /* noop */ }

  const p3 = normalizarTextosInforme(parsed as any);
  const obj = (k: string) => (p3[k] && typeof p3[k] === 'object' && !Array.isArray(p3[k]) ? p3[k] : (p3[k] = {}));
  const veredicto = obj('veredicto');
  if (!Array.isArray(veredicto.motivos_revision)) veredicto.motivos_revision = [];
  if (!veredicto.estado_veredicto) veredicto.estado_veredicto = 'DEFINITIVO';
  const aRevision = (motivo: string) => {
    veredicto.estado_veredicto = 'REVISION_HUMANA';
    if (!veredicto.motivos_revision.includes(motivo)) veredicto.motivos_revision.push(motivo);
  };
  // El esquema v4 ya no trae estos campos; si un modelo los repite, se quitan para que ninguna
  // pantalla vuelva a leer un score o un veredicto puestos por el modelo.
  delete p3.score_global; delete veredicto.score_global; delete veredicto.nivel; delete p3.lineas_a_atacar;
  if (p3.atractivo && typeof p3.atractivo === 'object') { delete p3.atractivo.veredicto; delete p3.atractivo._interno; }
  if (p3.tarjeta_decision && typeof p3.tarjeta_decision === 'object') { delete p3.tarjeta_decision.veredicto; delete p3.tarjeta_decision.porque_no; }
  if (p3.presupuesto && typeof p3.presupuesto === 'object') delete p3.presupuesto.gate;
  if (p3.productos && typeof p3.productos === 'object') { delete p3.productos.entregables_word; delete p3.productos.hojas_costeo_segun_adjudicacion; }
  if (traza.gruposFallidos?.length) {
    p3._grupos_fallidos = traza.gruposFallidos;
    aRevision(`La IA no pudo completar parte del análisis (${traza.gruposFallidos.join(', ')}): esa parte del informe viene vacía. Vuelve a analizar.`);
  }
  if (traza.reparado) {
    p3._json_reparado = true;
    aRevision('La respuesta de la IA llegó cortada y se reparó: puede faltar información al final del informe.');
  }

  // ─── P2 · PRESUPUESTO (el código interpreta el monto y el "M$") ───────────────────────────
  const pres = obj('presupuesto');
  pres.caracter = normalizarCaracter(pres.caracter);
  const exentoPres = !!pres.presupuesto_exento || !!pres.regimen_fora || pres.con_iva === false;
  {
    // Bruto desde el monto tal cual: el texto citado manda sobre la cifra que escribió el modelo
    // (puntos de miles leídos como decimal, "M$" sin interpretar, otra cifra o un IVA de más).
    const brutoModelo = _num(pres.bruto);
    const t = brutoDesdeTexto(pres.monto_texto, brutoModelo, exentoPres);
    if (t?.cambia) {
      console.log(`[viabilidad-ia-v4] ${codigo}: presupuesto desde "${pres.monto_texto}" → $${t.bruto.toLocaleString('es-CL')}${t.miles ? ' (M$ = miles de pesos)' : ''} (el modelo traía ${brutoModelo ?? 'nada'}).`);
      pres.bruto = t.bruto;
    }
    // Un total de menos de $100.000 no es un presupuesto de licitación (2905-52-LE26: $13, el N° del numeral).
    if (!t && brutoModelo != null && brutoModelo > 0 && brutoModelo < 100_000) pres.bruto = null;
  }
  try {
    // Respaldo: si el modelo no trajo total, la suma del desglose por línea de las bases (tabla).
    if (!(_num(pres.bruto) && Number(pres.bruto) > 0)) {
      const tabla = extraerPresupuestoPorLineaTabla(leidos.map(d => ({ texto: d.texto })));
      if (tabla && tabla.size >= 2) {
        pres.bruto = [...tabla.values()].reduce((a, b) => a + b, 0);
        console.log(`[viabilidad-ia-v4] ${codigo}: presupuesto.bruto desde la suma de ${tabla.size} línea(s) presupuestadas: $${Number(pres.bruto).toLocaleString('es-CL')}.`);
      }
    }
  } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: backfill de presupuesto total falló:`, String(e).slice(0, 140)); }
  // Presupuesto por línea: los montos tal cual del modelo; si no hay, la tabla de distribución.
  let porLinea = interpretarPorLinea(pres.por_linea, exentoPres);
  if (porLinea.length < 2) {
    try {
      const tabla = extraerPresupuestoPorLineaTabla(leidos.map(d => ({ texto: d.texto })));
      if (tabla && tabla.size >= 2) porLinea = interpretarPorLinea([...tabla.entries()].map(([l, m]) => ({ linea: `L${l}`, bruto: m })), exentoPres);
    } catch { /* opcional */ }
  }
  if (escalarLineasEnMiles(porLinea, _num(pres.bruto))) console.log(`[viabilidad-ia-v4] ${codigo}: montos por línea en miles (la suma ×1.000 da el total) → multiplicados por 1.000.`);
  { const t = totalPorEscalaDeLineas(_num(pres.bruto), porLinea); if (t) { console.log(`[viabilidad-ia-v4] ${codigo}: el total ${Number(pres.bruto).toLocaleString('es-CL')} descuadra ×1.000 con la suma de las líneas → se usa la suma: ${t.toLocaleString('es-CL')}.`); pres.bruto = t; } }
  {
    const t = totalQueEsUnaSolaLinea(_num(pres.bruto), porLinea);
    if (t) {
      console.log('[viabilidad-ia-v4] ' + codigo + ': el total ' + pres.bruto + ' era el de una sola línea; se usa la suma de las ' + porLinea.length + ' líneas: ' + t + '.');
      pres.bruto = t;
      pres.monto_texto = 'Suma de los montos por línea: $' + t.toLocaleString('es-CL');
    }
  }
  { const malas = descartarLineasImposibles(porLinea); if (malas.length) aRevision(`No se pudo leer bien el presupuesto de ${malas.join(', ')}: revísalo en las bases.`); }
  // Sin total en el texto (las bases remiten a "el monto de cada línea"), el total es la suma de las líneas.
  if (!(_num(pres.bruto) && Number(pres.bruto) > 0) && porLinea.length >= 2 && porLinea.every(l => l.monto_pesos != null)) {
    pres.bruto = porLinea.reduce((a, l) => a + (l.monto_pesos as number), 0);
    console.log(`[viabilidad-ia-v4] ${codigo}: presupuesto.bruto desde la suma de ${porLinea.length} montos por línea: $${Number(pres.bruto).toLocaleString('es-CL')}.`);
  }
  // El NETO es un derivado del bruto (÷1,19 salvo exento/FORA), nunca un dato del modelo.
  {
    const bruto = _num(pres.bruto);
    if (bruto != null && bruto > 0) pres.neto = Math.round(exentoPres ? bruto : bruto / 1.19);
    // Un neto sin total solo vale si las bases dieron una cifra y es de tamaño de presupuesto.
    else if (Number(_num(pres.neto)) >= 84_000 && /\d/.test(String(pres.monto_texto ?? ''))) pres.bruto = exentoPres ? Number(pres.neto) : Math.round(Number(pres.neto) * 1.19);
    else pres.neto = null;
    if (_num(pres.bruto) && Number(pres.bruto) > 0) {
      const atr = obj('atractivo');
      atr.presupuesto_neto = pres.neto;
      atr.presupuesto_mostrar = `$${Number(pres.bruto).toLocaleString('es-CL')} ${exentoPres ? '(exento)' : 'IVA incl.'}`;
    }
  }
  // Con UNA sola línea en la API el tope es el total: los «montos por línea» que lea el modelo son
  // otra cosa (3712-74-LP26: las líneas de intervención del convenio, M$ 28.097 / 40.294 / 25.113,
  // quedaban como presupuesto de la única hoja del costeo: $23,6M neto en vez de $78,6M).
  if (Array.isArray(ctx.itemsMP) && ctx.itemsMP.length === 1 && porLinea.length) {
    console.log(`[viabilidad-ia-v4] ${codigo}: ${porLinea.length} monto(s) por línea ignorados: la API trae una sola línea.`);
    porLinea = [];
  }
  pres.por_linea_interpretado = porLinea;
  pres.suma_lineas_cuadra = sumaLineasCuadra(porLinea, _num(pres.bruto));
  if (pres.caracter !== 'EXCLUYENTE') pres.nota_art_32 = NOTA_ART_32;

  // ─── P5 · CITAS: el código ubica cada frase y pone la página ───────────────────────────────
  const loc = new LocalizadorCitas(fuentes.map(d => ({ nombre: d.nombre, texto: d.texto, categoria: d.categoria })));
  const statsCitas = localizarCitasInforme(p3, loc);
  // Respaldo de la heurística anterior: sin frase encontrada, la página del encabezado del numeral.
  respaldoPaginaPorNumeral(p3, fuentes);
  console.log(`[viabilidad-ia-v4] ${codigo}: citas — ${statsCitas.verificadas}/${statsCitas.total} verificadas en los documentos${statsCitas.sin_frase ? `, ${statsCitas.sin_frase} sin frase` : ''}.`);

  // ─── P3/P6 · Negaciones de garantías y contrato (detector en código) ──────────────────────
  const adm = obj('requisitos_admisibilidad');
  const garantias = adm.garantias && typeof adm.garantias === 'object' ? adm.garantias : (adm.garantias = {});
  const plazos = obj('plazos');
  plazos.hitos = normalizarHitos(plazos.hitos);
  const negaciones = detectarNegaciones(fuentes);
  for (const [clave, neg] of Object.entries(negaciones)) {
    if (!neg) continue;
    const g = garantias[clave] && typeof garantias[clave] === 'object' ? garantias[clave] : (garantias[clave] = {});
    if (String(g.estado || '').toUpperCase() !== 'NO_EXISTE') {
      console.log(`[viabilidad-ia-v4] ${codigo}: ${clave} → NO_EXISTE por negación en las bases: "${neg.frase}".`);
      g.corregido_por_negacion = g.estado || 'NO_INDICADO';
      g.estado = 'NO_EXISTE';
      g.cita = loc.localizar({ documento: neg.documento, numeral: '', frase: neg.frase });
    }
    const hitosAfectados = clave === 'fiel_cumplimiento' ? ['GARANTIA_FIEL_CUMPLIMIENTO'] : clave === 'contrato' ? ['FIRMA_CONTRATO_PROVEEDOR', 'FIRMA_CONTRATO_ORGANISMO'] : [];
    for (const h of plazos.hitos as HitoInforme[]) {
      if (hitosAfectados.includes(String(h.hito)) && String(h.estado || '').toUpperCase() !== 'NO_EXISTE') {
        h.corregido_por_negacion = String(h.estado || 'NO_INDICADO');
        h.estado = 'NO_EXISTE'; h.plazo = null;
        h.cita = loc.localizar({ documento: neg.documento, numeral: '', frase: neg.frase });
      }
    }
  }

  // ─── LECTURA DIRIGIDA: multa por atraso + hitos del plazo previo ──────────────────────────────
  // La primera pasada lee ~75.000 tokens y es inconsistente con estos datos (1057536-136-LE26: una
  // corrida "sin multas", otra con los plazos citados pero "no indicados"). Segunda pasada chica
  // solo sobre los pasajes que hablan de ellos; corrige lo vacío o contradictorio. Ver lectura-dirigida.ts.
  try {
    const hitosPlazo = plazos.hitos as HitoInforme[];
    // SIEMPRE corre (cuesta ~$0.002): antes solo se llamaba si la primera pasada dejaba algo vacío y no
    // detectaba valores distintos. Si difiere, manda la lectura dirigida cuando su frase es literal.
    const motivos = necesitaLecturaDirigida(p3, hitosPlazo);
    let salida: any = null;
    {
      const pasajes = extraerPasajesPlazosMultas(fuentes);
      if (pasajes.length) {
        console.log(`[viabilidad-ia-v4] ${codigo}: lectura dirigida (${pasajes.reduce((a, p) => a + p.texto.length, 0)} chars en ${pasajes.length} pasaje(s)) — ${motivos.join('; ')}`);
        try {
          salida = await Promise.race([
            llamarGlmJSON(SYSTEM_LECTURA_DIRIGIDA, promptUsuarioLecturaDirigida(pasajes)),
            new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout lectura dirigida')), 90_000)),
          ]);
        } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: lectura dirigida sin respuesta (${String(e).slice(0, 100)}) — solo reparación por frase.`); }
      }
      const res = aplicarLecturaDirigida(p3, hitosPlazo, salida, (c: any) => loc.localizar(c));
      p3._lectura_dirigida = { motivos, reparados: res.reparados, avisos: res.avisos, con_ia: !!salida };
      for (const r of repararFirmaPorTexto(hitosPlazo, fuentes, (c: any) => loc.localizar(c))) console.log(`[viabilidad-ia-v4] ${codigo}: ${r}`);
      const repGar = repararGarantiaPorTexto(hitosPlazo, fuentes, (c: any) => loc.localizar(c));
      if (repGar) res.reparados.push(repGar);
      if (res.reparados.length) console.log(`[viabilidad-ia-v4] ${codigo}: lectura dirigida corrigió → ${res.reparados.join(' | ')}`);
    }
  } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: lectura dirigida falló:`, String(e).slice(0, 140)); }

  // ─── P1 · ADJUDICACIÓN: evidencias tipadas + chequeo semántico + tabla de decisión ─────────
  const adj = obj('adjudicacion');
  let evidencias: EvidenciaAdj[] = deduplicarEvidencias([
    // Lo que las bases dicen con todas sus letras: lo lee el código y no pasa por el chequeo de sentido.
    ...frasesDeAdjudicacion(fuentes).map(e => { loc.localizar(e.cita as any); return e; }),
    ...evidenciasDelModelo(adj.evidencias, 'modelo'),
    ...evidenciasDeDetectores(senales).map(e => { if (e.cita.frase) loc.localizar(e.cita as any); return e; }),
    ...evidenciaPresupuestoPorLineaDeTabla(pres.por_linea),
    // "Se reserva el derecho de adjudicar total o parcialmente": el modelo a veces no lo reporta (golden Arica,
    // una de tres corridas). El texto es inequívoco: el detector lo agrega y el chequeo semántico lo valida.
    ...(() => {
      const re = RE_ADJUDICA_PARCIAL;
      for (const d of fuentes) {
        const m = d.texto?.match(re);
        if (m) return [{ tipo: 'TOTAL_O_PARCIAL' as const, origen: 'detector' as const, cita: loc.localizar({ documento: d.nombre, numeral: '', frase: m[0].replace(/\s+/g, ' ').trim().slice(0, 300) }) }];
      }
      return [];
    })(),
  ]);
  // Señales de suministro: las del modelo + las del detector del código para los tipos decisivos que
  // el modelo no reportó (golden Transductor 1057049-324-LE26: el modelo solo reportó "cantidades
  // referenciales", señal débil, y dejó pasar "vigencia de 24 meses o hasta completar el presupuesto").
  const exc = obj('exclusion');
  if (!Array.isArray(exc.senales_suministro)) exc.senales_suministro = [];
  {
    const decisivasModelo = new Set((exc.senales_suministro as any[]).filter(s => s?.cita?.frase).map(s => String(s?.tipo || '').toUpperCase()));
    for (const s of detectarSenalesSuministro(fuentes)) {
      if (decisivasModelo.has(s.tipo)) continue;
      (exc.senales_suministro as any[]).push({ ...s, cita: loc.localizar(s.cita), origen: 'detector' });
    }
  }
  // Presupuesto EXCLUYENTE con texto expreso: si el modelo no lo reportó (o su frase no lo sostiene), el detector.
  {
    const ex = detectarPresupuestoExcluyente(fuentes);
    if (ex) {
      console.log(`[viabilidad-ia-v4] ${codigo}: presupuesto EXCLUYENTE por detector de texto: "${ex.frase.slice(0, 120)}".`);
      pres.caracter_detectado = { antes: pres.caracter };
      pres.caracter = 'EXCLUYENTE';
      pres.cita = loc.localizar({ documento: ex.documento, numeral: pres.cita?.numeral || '', frase: ex.frase });
      delete pres.nota_art_32;
    }
  }

  // CHEQUEO SEMÁNTICO de los datos críticos — UNA llamada con todos los pares (prompt auxiliar B).
  const preguntarCorto = (s: string, u: string) => Promise.race([
    llamarGlmJSON(s, u),
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout verificador de citas')), 120_000)),
  ]);
  anularPuntajesMinimosCero(p3.criterios_evaluacion);
  const pares = construirParesSemanticos(p3, evidencias.filter(e => !e.literal));
  const sem = await verificarSemantica(pares, preguntarCorto);
  if (sem.fallo) console.warn(`[viabilidad-ia-v4] ${codigo}: chequeo semántico no disponible (${sem.fallo}) — las frases cuentan solo por existir literal.`);
  else if (pares.length) console.log(`[viabilidad-ia-v4] ${codigo}: chequeo semántico — ${sem.evaluados}/${pares.length} pares evaluados.`);
  p3._chequeo_semantico = { pares: pares.length, evaluados: sem.evaluados, fallo: sem.fallo };

  // Si el chequeo semántico REFUTA la frase que respalda el carácter del presupuesto (1057448-45-LP26: "se
  // certifica un presupuesto total… impuestos incluidos" no dice "referencial"), el dato no se sostiene:
  // según el prompt, sin evidencia expresa el carácter es NO_DECLARADO. No se deja un dato refutado.
  const presu = p3.presupuesto;
  if (presu && (presu.caracter === 'EXCLUYENTE' || presu.caracter === 'REFERENCIAL') && (presu.cita?.semantica === 'NO' || presu.cita?.verificada === false)) {
    presu.caracter_corregido = { antes: presu.caracter, motivo: presu.cita.motivo_semantica || (presu.cita.verificada === false ? 'la frase citada no se encontró en las bases' : 'la frase citada no sostiene el carácter') };
    presu.caracter = 'NO_DECLARADO';
  }

  {
    const margen = detectarToleranciaPresupuesto(fuentes);
    if (margen && p3.presupuesto) {
      const pr = p3.presupuesto;
      const tope = _num(pr.bruto) && Number(pr.bruto) > 0 ? Math.round(Number(pr.bruto) * (1 + margen.pct / 100)) : null;
      if (pr.caracter !== 'REFERENCIAL') pr.caracter_detectado = { antes: pr.caracter };
      pr.caracter = 'REFERENCIAL';
      delete pr.caracter_corregido;
      pr.tolerancia_pct = margen.pct;
      pr.tope_admisible = tope;
      pr.nota_art_32 = notaTolerancia(margen.pct, tope);
      pr.cita = loc.localizar({ documento: margen.documento, numeral: pr.cita?.numeral || '', frase: margen.frase });
      console.log('[viabilidad-ia-v4] ' + codigo + ': presupuesto con margen de ' + margen.pct + ' % (no es excluyente): "' + margen.frase.slice(0, 120) + '".');
    }
  }

  marcarEvidenciasQueCuentan(evidencias);
  const lineasApi = Array.isArray(ctx.itemsMP) ? ctx.itemsMP.length : 0;
  const hayDecisiva = evidencias.some(e => e.cuenta && CATALOGO[e.tipo].peso === 'DECISIVA');
  if (!hayDecisiva && lineasApi !== 1) {
    // LECTOR DE CLÁUSULA (prompt auxiliar A): solo si nadie trajo evidencia decisiva. Recorre el texto
    // COMPLETO de todos los documentos y exige frase literal; tope de 90 s.
    const clausula = await leerClausulaAdjudicacion(
      fuentes.map(d => ({ nombre: d.nombre, texto: d.texto })),
      (s, u) => Promise.race([
        llamarGlmJSON(s, u),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout lector de cláusula')), 90_000)),
      ]),
    );
    if (clausula.evidencias.length) {
      const nuevas: EvidenciaAdj[] = clausula.evidencias.map(e => ({ tipo: e.tipo, origen: 'clausula', cita: loc.localizar({ ...e.cita }) }));
      const paresC = nuevas.map((e, i) => ({ id: i + 1, afirmacion: CATALOGO[e.tipo].afirmacion, documento: String(e.cita.documento || ''), numeral: String(e.cita.numeral || ''), frase: String(e.cita.frase || ''), cita: e.cita as any }));
      await verificarSemantica(paresC, preguntarCorto);
      evidencias = deduplicarEvidencias([...evidencias, ...marcarEvidenciasQueCuentan(nuevas)]);
      console.log(`[viabilidad-ia-v4] ${codigo}: lector de cláusula aportó ${nuevas.length} evidencia(s)${clausula.descartadas ? ` (${clausula.descartadas} frase(s) inventada(s) descartadas)` : ''}.`);
    }
  }
  const decision = decidirAdjudicacion(evidencias, lineasApi);
  Object.assign(adj, {
    evidencias,
    resultado: decision.resultado,
    regla_aplicada: decision.regla_aplicada,
    motivo: decision.motivo,
    cotizar_100: decision.cotizar_100,
    cotizar_100_texto: decision.cotizar_100_texto,
    pregunta_foro: decision.pregunta_foro,
  });
  delete adj.como_se_adjudica; delete adj.modalidad_pago_interna; delete adj.estado; delete adj.cotizar_100_obligatorio;
  delete adj.evaluacion_puntaje; delete adj.confianza; delete adj.libertad_de_pricing;
  console.log(`[viabilidad-ia-v4] ${codigo}: adjudicación ${decision.resultado} (regla ${decision.regla_aplicada}: ${decision.motivo}) — ${evidencias.filter(e => e.cuenta).length}/${evidencias.length} evidencia(s) válidas.`);
  if (decision.resultado === 'NO_CLARO') aRevision('No está claro cómo se adjudica: confirmar en las bases o preguntar en el foro antes de armar la oferta.');

  // ─── P2 · Exclusión por contrato de suministro (decide el código) ─────────────────────────
  const sum = decidirSuministro(exc.senales_suministro);
  const categoriaModelo = String(exc.categoria || '').toUpperCase().trim();
  if (sum.excluido) {
    exc.excluido = true;
    exc.categoria = 'CONTRATO_SUMINISTRO';
    if (categoriaModelo && categoriaModelo !== 'CONTRATO_SUMINISTRO') exc.categoria_modelo = categoriaModelo;
    exc.motivo = String(sum.senal?.cita?.frase || exc.motivo || '').slice(0, 220);
    exc.cita = sum.senal?.cita ?? exc.cita;
    console.log(`[viabilidad-ia-v4] ${codigo}: EXCLUIDO — contrato de suministro ("${exc.motivo.slice(0, 100)}").`);
  } else {
    exc.excluido = false;   // las demás categorías se muestran como aviso; el servicio lo toma el techo del nivel
  }

  // ─── P3 · PLAZO PREVIO (el código suma, en orden fijo) ────────────────────────────────────
  {
    const base = fechaBaseAdjudicacion(ctx.meta);
    const calc = calcularPlazoPrevio(plazos.hitos, plazos.inicio_plazo_entrega?.desfase, base.fecha, base.origen, feriadosPara(cfg, ctx.meta.region));
    plazos.plazo_previo = calc;
    const acept = (plazos.hitos as HitoInforme[]).find(h => h.hito === 'ACEPTACION_OC');
    if (acept && String(acept.estado || '').toUpperCase() === 'NO_INDICADO') plazos.nota_aceptacion_oc = NOTA_ACEPTACION_OC;
    delete plazos.cadena; delete plazos.gatillo_cadena_larga; delete plazos.frontera; delete plazos.aceptacion_oc;
    delete plazos.colchon_dias_corridos; delete plazos.plazo_entrega_ofertable; delete plazos.ventana_importacion;
  }

  // ─── P7 · MULTA POR ATRASO (el código calcula con UF/UTM oficial) ─────────────────────────
  try {
    const mul = obj('multas');
    const atraso = mul.atraso && typeof mul.atraso === 'object' ? mul.atraso : null;
    if (atraso && reubicarCitaMultaAtraso(atraso, fuentes, (c: any) => loc.localizar(c))) console.log(`[viabilidad-ia-v4] ${codigo}: la cita de la multa se cambió a la cláusula de atraso en la entrega.`);
    const ind = indicadorNecesario(atraso);
    const valorInd = ind ? await obtenerTipoCambio(ind) : null;
    const topePct = atraso && atraso.existe !== false ? detectarTopeMultasPorcentaje(fuentes) : null;
    if (atraso && topePct) atraso.tope_contrato = { pct: topePct.pct, cita: loc.localizar({ documento: topePct.documento, numeral: '', frase: topePct.frase }) };
    if (atraso) atraso.calculo = calcularMulta(atraso, { bruto: _num(pres.bruto), neto: _num(pres.neto) }, valorInd);
  } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: cálculo de multa falló:`, String(e).slice(0, 140)); }

  // ─── PUENTE AL COSTEO: cómo se cotiza (eje aparte de la adjudicación) ──────────────────────
  // POR_LINEAS → una hoja por línea. GLOBAL o NO_CLARO → total único, salvo que el FORMATO de la
  // oferta económica tenga evidencia dura de por línea (veredictoModalidadDeterminista) o las
  // líneas sean heterogéneas con presupuesto propio. Esto NO vuelve a influir en la adjudicación.
  let tipoCosteo: 'suma_alzada' | 'por_linea' = decision.resultado === 'POR_LINEAS' ? 'por_linea' : 'suma_alzada';
  if (tipoCosteo === 'suma_alzada') {
    const detCosteo = veredictoModalidadDeterminista(planilla, senales.totalUnico, senales.lenguajePorLinea, senales.presupuestoPorLinea, senales.ofertaSubconjunto, senales.cuadroPorLinea, senales.formulariosPorArchivo, senales.licitacionTipoMultiple);
    if (detCosteo?.tipo === 'por_linea') {
      console.log(`[viabilidad-ia-v4] ${codigo}: costeo por línea aunque la adjudicación es ${decision.resultado} (${detCosteo.motivo}).`);
      tipoCosteo = 'por_linea';
    // Una sola línea en la API: no hay lotes que cotizar aparte (3712-74-LP26, ver viabilidad-ia.ts).
    } else if (lineasApi !== 1 && String(adj.heterogeneidad || '').toLowerCase() === 'alta' && porLinea.length >= 2 && porLinea.length <= 20) {
      console.log(`[viabilidad-ia-v4] ${codigo}: costeo por línea por líneas heterogéneas con presupuesto propio (${porLinea.length} líneas).`);
      tipoCosteo = 'por_linea';
    }
  }

  // ─── P8 · PRODUCTOS: segunda pasada literal + manifiesto + UNA SOLA LISTA ──────────────────
  let huboDescartes = false;
  const prod = obj('productos');
  const itemsFuenteCrudos: any[] = Array.isArray(prod.items) ? prod.items : [];
  const reqGenerales: any[] = Array.isArray(prod.requisitos_generales) ? prod.requisitos_generales : [];
  await completarCaracteristicasLiterales(itemsFuenteCrudos, docs, codigo, reqGenerales);
  // Barrido sin IA de las bases técnicas: la lista del modelo varía entre corridas (3708-49-LE26: 227 → 2); esta no.
  reqGenerales.push(...extraerRequisitosGeneralesDeBases(docs));
  for (const r of reqGenerales) if (r?.cita && typeof r.cita === 'object' && r.cita.verificada === undefined) loc.localizar(r.cita);
  prod.requisitos_generales = depurarRequisitosGenerales(reqGenerales);
  // Cada característica debe existir LITERAL en las bases; las demás no pasan al AUDITOR.
  const lit = verificarCaracteristicasLiterales(itemsFuenteCrudos, loc);
  if (lit.no_encontradas) console.warn(`[viabilidad-ia-v4] ${codigo}: ${lit.no_encontradas}/${lit.revisadas} característica(s) no se encontraron literales en las bases — quedan marcadas y fuera del AUDITOR hasta revisarlas.`);
  {
    // Ítems que el modelo inventó (sin ficha —tras verificar sus características contra las bases— y con un nombre que no está en ningún documento).
    const inventados = descartarItemsInventados(itemsFuenteCrudos, fuentes.filter(d => !/^COSTEO_/i.test(d.nombre) && !/DOCUMENTOS_PROPIOS/i.test(d.categoria || '')).map(d => d.texto || ''), (ctx.itemsMP || []).map((x: any) => String(x?.nombre || x?.descripcion || '')), ctx.itemsMP || []);
    if (inventados.length) huboDescartes = true;
    if (inventados.length) console.warn(`[viabilidad-ia-v4] ${codigo}: ${inventados.length} ítem(s) sin ficha y sin rastro en las bases se descartaron: ${inventados.map((x: any) => `"${_str(x.nombre)}"`).join(', ')}.`);
  }
  // Listado real dejado como texto en `caracteristicas` de un ítem genérico sin cantidad (3477-80-LE26).
  const itemsDesplegados = desplegarItemsDesdeCaracteristicas(itemsFuenteCrudos);
  if (itemsDesplegados) console.log(`[viabilidad-ia-v4] ${codigo}: ${itemsFuenteCrudos.length} ítem(s) traían el listado como texto en "caracteristicas" → desplegados a ${itemsDesplegados.length} ítems.`);
  const itemsFuente = itemsDesplegados ?? itemsFuenteCrudos;
  const presupuestoDeLinea = (n: number) => porLinea.find(l => l.numero === n)?.monto_pesos ?? null;
  let manifiesto: ManifiestoLinea[] = itemsFuente.map((it: any) => ({
    linea: _lineaNum(it.linea), categoria: it.categoria ?? null,
    descripcion: _str(it.nombre || it.descripcion_exacta || it.descripcion),
    modelo: _str(it.marca_modelo_referencia || it.marca_modelo),
    cantidad: _num(it.cantidad), unidad_medida: _str(it.unidad_medida), unidad_inferida: _bool(it.unidad_inferida),
    // El modelo ya no escribe presupuesto_linea: lo llena el código desde presupuesto.por_linea.
    presupuesto_linea: presupuestoDeLinea(_lineaNum(it.linea)), tipo: _str(it.clasificacion || it.tipo) || 'generico', ruta: '',
  }));
  const manifiestoDelModelo: ManifiestoLinea[] = manifiesto.slice();
  let origenManifiesto: 'modelo' | 'tabla_canonica' | 'planilla' | 'extraccion_lineas_producto' = 'modelo';
  {
    // Filas de la tabla de CRITERIOS coladas como productos (2345-128-LP26). Va ANTES del gate de la
    // planilla: con el manifiesto inflado, la planilla (fiel) perdía la comparación.
    const antes = manifiesto.length;
    const descartados = manifiesto.filter(m => esFilaNoProducto(m.descripcion));
    if (descartados.length) {
      manifiesto = manifiesto.filter(m => !esFilaNoProducto(m.descripcion));
      console.warn(`[viabilidad-ia-v4] ${codigo}: ${descartados.length}/${antes} "producto(s)" descartado(s) por ser filas de criterios o rótulos —`,
        descartados.slice(0, 8).map(d => `"${d.descripcion.slice(0, 60)}"`).join(', '));
    }
  }
  let documentoDeLaLista = ''; // de qué anexo o formularios salió la lista igualada (puede no haber `planilla`)
  let alineadoAlAnexo = false; // la lista es la del anexo: la lectura de la IA y sus unidades ya no sirven de referencia
  // SE COPIA DE LA TABLA (24-dic-2026): si la lista de la IA reconoce una tabla de productos, las filas son las de la tabla
  // tal cual y no pasan por los arreglos de más abajo, que quedan para cuando no hay tabla.
  let estructuraCosteo: 'por_categoria' | null = null;
  let copiada = false;
  try {
    const c = manifiestoCopiado<ManifiestoLinea>(fuentes, manifiesto, lineasApi, linea => ({ linea, categoria: null, descripcion: '', modelo: '',
      cantidad: null, unidad_medida: '', unidad_inferida: true, presupuesto_linea: null, tipo: 'generico', ruta: '' }));
    if (c && !problemasCalidadManifiesto(c.lista).length) {
      // La ficha de cada producto se busca por nombre: toma el nombre copiado.
      for (const [ia, fila] of c.pares) itemsFuente[manifiestoDelModelo.indexOf(ia)].nombre = fila.descripcion;
      const numerada = tipoCosteo === 'por_linea' ? numerarTablaComoLineasMP(c.lista.map(m => ({ ...m, linea: 1 })), ctx.itemsMP || []) : null;
      manifiesto = numerada ?? c.lista;
      const rubros = planilla?.estructura === 'por_categoria' ? manifiesto.map(m => planilla!.items.find(i => i.descripcion === m.descripcion && i.cantidad === m.cantidad)?.categoria) : [];
      if (rubros.length && rubros.every(Boolean)) { estructuraCosteo = 'por_categoria'; manifiesto = manifiesto.map((m, i) => ({ ...m, categoria: rubros[i]! })); }
      manifiesto = manifiesto.map(m => ({ ...m, presupuesto_linea: presupuestoDeLinea(m.linea) }));
      copiada = alineadoAlAnexo = true;
      origenManifiesto = 'planilla';
      documentoDeLaLista = c.documento;
      if (c.aviso) aRevision(c.aviso);
      console.log(`[viabilidad-ia-v4] ${codigo}: lista copiada de la tabla de "${c.documento}" — ${manifiesto.length} productos (la IA leyó ${manifiestoDelModelo.length}).`);
    }
  } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: copiar la lista de la tabla falló:`, String(e).slice(0, 140)); }
  // CONTRASTE CONTRA LA TABLA CANÓNICA DE LAS BASES TÉCNICAS (17-ago / 3-sep-2026).
  try {
    const canonica = extraerListadoCanonicoBases(fuentes.map(d => ({ nombre: d.nombre, categoria: d.categoria, texto: d.texto, metodo: d.metodo })));
    if (!copiada && canonica.length >= 3 && manifiesto.length > 0) {
      const dec = decidirReemplazoPorCanonica(manifiesto, canonica);
      if (dec.reemplazar) {
        console.warn(`[viabilidad-ia-v4] ${codigo}: el manifiesto traía ${manifiesto.length} ítems pero la tabla canónica de las bases lista ${canonica.length} (${dec.motivo}) → se recorta a la canónica.`);
        manifiesto = canonica.map(c => ({
          linea: 1, categoria: null, descripcion: c.descripcion, modelo: '',
          cantidad: c.cantidad, unidad_medida: '', unidad_inferida: true,
          presupuesto_linea: presupuestoDeLinea(1), tipo: 'generico', ruta: '',
        }));
        origenManifiesto = 'tabla_canonica';
      }
    }
  } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: contraste con tabla canónica falló:`, String(e).slice(0, 140)); }

  // GATE DE CALIDAD para que el parser de planilla pise al modelo (2178-14-LE26, 2981-225-LE26,
  // 1057922-23-LE26): descripciones reales, sin rótulos, sin degradar las líneas, y que RECONOZCA el
  // listado que el modelo ya identificó.
  // Un renglón por línea de Mercado Público: el número de renglón es el de la línea (3268-40-LE26: 7 líneas perdidas).
  if (planilla && tipoCosteo === 'por_linea') {
    const numerada = numerarTablaComoLineasMP(planilla.items, ctx.itemsMP || []);
    if (numerada) {
      planilla = { ...planilla, items: numerada, lineas: numerada.map(i => i.linea) };
      console.log(`[viabilidad-ia-v4] ${codigo}: la tabla "${planilla.fuenteDoc}" trae un renglón por línea de Mercado Público (${numerada.length}); se numeró como ellas.`);
    }
  }
  const planillaSana = !!planilla
    && !pareceTablaDeRequisitos(planilla.items)
    && planilla.items.filter(i => /[a-záéíóúñ]/i.test(i.descripcion)).length >= planilla.items.length * 0.7
    && planilla.items.filter(i => esFilaNoProducto(i.descripcion)).length < planilla.items.length * 0.1;
  const planillaDegradaLineas = !!planilla
    && tipoCosteo === 'por_linea'
    && new Set(planilla.items.map(i => i.linea || 1)).size < 2
    && new Set(manifiesto.map(m => m.linea)).size >= 2;
  const solape = planilla
    ? planillaReconoceElListado(planilla.items.map(i => i.descripcion), manifiesto.map(m => m.descripcion))
    : { reconoce: true, solape: 1, minimo: 0 };
  if (planilla && !solape.reconoce) {
    console.warn(`[viabilidad-ia-v4] ${codigo}: la planilla "${planilla.fuenteDoc}" (${planilla.items.length} filas) NO reconoce el listado del modelo `
      + `(solape ${Math.round(solape.solape * 100)}%, mínimo ${Math.round(solape.minimo * 100)}%) — no se usa para el manifiesto.`);
  }
  // El solape no mide nada cuando el modelo solo listó UN rótulo por línea de la API y la planilla
  // trae esas MISMAS líneas con su detalle (2711-19-LP26: "Mobiliario" contra "Estación de trabajo,
  // Lavaderos, Estantería") — ahí la planilla es el detalle de lo que el modelo resumió.
  const planillaDetallaLineasApi = !!planilla && lineasApi >= 2 && manifiesto.length <= lineasApi
    && new Set(planilla.items.map(i => i.linea || 1)).size === lineasApi;
  const planillaReconoceAlLLM = solape.reconoce || planillaDetallaLineasApi;
  const planillaGanaManifiesto = !!(planilla && planillaSana && !planillaDegradaLineas && planillaReconoceAlLLM
      && !copiada && planilla.items.length >= manifiesto.length && planilla.items.length >= 8);
  if (planillaGanaManifiesto) {
    manifiesto = planilla!.items.map(it => ({
      linea: it.linea || 1, categoria: it.categoria, descripcion: it.descripcion, modelo: '',
      cantidad: it.cantidad, unidad_medida: it.unidad, unidad_inferida: !it.unidad,
      presupuesto_linea: presupuestoDeLinea(it.linea || 1), tipo: 'generico', ruta: '',
    }));
    origenManifiesto = 'planilla';
    if (planilla!.estructura === 'por_categoria') estructuraCosteo = 'por_categoria';
    console.log(`[viabilidad-ia-v4] ${codigo}: manifiesto desde planilla "${planilla!.fuenteDoc}" — ${planilla!.items.length} ítems (${planilla!.estructura}).`);
    // Regla del dueño (11-dic-2026, 727202-72-LP26): nunca juntar ítems en silencio. Si el lector sacó filas por
    // tomarlas como copia, se avisa con sus nombres para confirmarlo contra las bases antes de cotizar.
    const quitadas = planilla!.filasQuitadas || [];
    // Advertencia y no revisión humana: casi siempre es la misma tabla copiada (resumen + anexo). Si además falta algo
    // contra el total de las bases, el aviso de conteo de más abajo sí pasa el informe a revisión.
    if (quitadas.length) {
      const acc = obj('acciones_y_advertencias');
      if (!Array.isArray(acc.advertencias)) acc.advertencias = [];
      acc.advertencias.push({
        riesgo: `Productos: el lector quitó ${quitadas.length} fila(s) por tomarlas como copia de otra: ${quitadas.slice(0, 12).join('; ')}${quitadas.length > 12 ? '…' : ''}`,
        consecuencia: 'Si alguna es un producto pedido dos veces (otro destino, otra línea), falta en la lista y en el costeo. Revisar contra las bases.',
        fuente: planilla!.fuenteDoc,
      });
    }
  }
  // EXTRACCIÓN DEDICADA para bases técnicas "LÍNEA DE PRODUCTO N°X" (el modelo resume cada línea a un ítem).
  if (!(planilla && planilla.items.length >= 8)) {
    try {
      const secciones = extraerSeccionesLineaProducto(leidos.map(d => ({ nombre: d.nombre, texto: d.texto })));
      const sonFichas = seccionesSonFichasDeCaracteristicas(secciones);
      if (!sonFichas && secciones.length >= 2 && manifiesto.length <= secciones.length * 2) {
        const extra = await extraerItemsLineasProductoIA(secciones);
        if (extra.length > manifiesto.length && extra.length >= secciones.length * 2) {
          console.log(`[viabilidad-ia-v4] ${codigo}: extracción dedicada "LÍNEA DE PRODUCTO" → ${extra.length} ítems (antes ${manifiesto.length}), ${secciones.length} líneas.`);
          for (const m of extra) m.presupuesto_linea = presupuestoDeLinea(m.linea);
          manifiesto = extra;
          origenManifiesto = 'extraccion_lineas_producto';
          copiada = alineadoAlAnexo = false; // la tabla copiada solo nombraba cada línea y aquí está su detalle (2410-107-LE26: 3 → 36)
        }
      }
    } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: extracción dedicada falló:`, String(e).slice(0, 140)); }
  }
  // V-23 (control de calidad del manifiesto): si la lista que salió del código (planilla, tabla canónica,
  // extracción dedicada) trae rótulos o números de fila como productos y la del modelo está limpia, manda
  // la del modelo (golden Valdivia 1057937-12-LP26: 13 "productos" que eran encabezados de la ficha).
  if (!copiada && origenManifiesto !== 'modelo') {
    const prob = problemasCalidadManifiesto(manifiesto);
    const filasRotulo = manifiesto.filter(m => esFilaNoProducto(m.descripcion)).length;
    // Señal extra: la lista del código es >2× la de la API y la del modelo calza con la API (cada línea = un producto).
    // …salvo que la lista del código venga partida en EXACTAMENTE las líneas de la API: ahí cada
    // línea es un lote con varios productos y el modelo solo copió el rótulo de la API (2711-19-LP26:
    // 11 líneas, 70 productos en el Formulario N°3 contra 11 genéricos del modelo).
    const lineasCodigo = new Set(manifiesto.map(m => m.linea || 1));
    const detallaLasLineasApi = lineasCodigo.size === lineasApi && lineasApi >= 2;
    const inflada = lineasApi > 0 && manifiestoDelModelo.length === lineasApi && manifiesto.length > lineasApi * 2 && !detallaLasLineasApi;
    if ((prob.length || filasRotulo >= 2 || inflada) && manifiestoDelModelo.length && manifiestoDelModelo.every(m => !esFilaNoProducto(m.descripcion)) && !problemasCalidadManifiesto(manifiestoDelModelo).length) {
      console.warn(`[viabilidad-ia-v4] ${codigo}: V-23 — el manifiesto desde "${origenManifiesto}" no pasó el control de calidad (${prob.join('; ') || (inflada ? `${manifiesto.length} filas contra ${lineasApi} líneas de la API` : `${filasRotulo} filas son rótulos`)}); se usa la lista del modelo (${manifiestoDelModelo.length} ítems).`);
      manifiesto = manifiestoDelModelo;
      origenManifiesto = 'modelo';
    }
  }
  // EL COSTEO SOLO LLEVA LO QUE LA LICITACIÓN PIDE: si el anexo económico se lee con claridad y es la misma lista que armó
  // la IA, manda el anexo (nombre y cantidad tal cual). La IA mezcla las bases técnicas: agrega especificaciones, parte o duplica productos.
  // UN FORMULARIO ECONÓMICO POR LÍNEA (1057417-293-LE26: «6 A», «6 B», «6 C»): la lista de cada línea es la de su formulario.
  const igualarAFormulariosPorLinea = () => {
    try {
      const formularios = formulariosPorLinea(fuentes.map(d => ({ nombre: d.nombre, categoria: d.categoria, texto: d.texto })), (ctx.itemsMP || []).map((x: any) => String(x?.descripcion || x?.nombre || '')));
      if (!formularios) return false;
      const al = igualarAFormularios<ManifiestoLinea>(manifiesto, formularios, (it, linea) => ({ linea, categoria: null, descripcion: it.nombre, modelo: '', cantidad: it.cantidad,
        unidad_medida: it.unidad ?? '', unidad_inferida: !it.unidad, presupuesto_linea: presupuestoDeLinea(linea), tipo: 'generico', ruta: '' }));
      manifiesto = al.lista;
      origenManifiesto = 'planilla';
      alineadoAlAnexo = true;
      documentoDeLaLista = formularios.map(x => x.documento).join(' + ');
      if (al.sobran.length || al.agregados.length) aRevision('Productos: cada línea se igualó a su formulario económico (' + formularios.map(x => x.documento).join(', ') + '; ' + al.lista.length + ' productos).'
        + (al.sobran.length ? ' Salieron por no estar en el formulario: ' + al.sobran.slice(0, 8).join('; ') + '.' : '')
        + (al.agregados.length ? ' Entraron por estar en el formulario y faltar en la lista: ' + al.agregados.slice(0, 8).join('; ') + '.' : ''));
      console.warn('[viabilidad-ia-v4] ' + codigo + ': lista igualada a ' + formularios.length + ' formularios por línea — ' + al.lista.length + ' productos, ' + al.sobran.length + ' sobraban, ' + al.agregados.length + ' agregados.');
      return true;
    } catch (e) { console.warn('[viabilidad-ia-v4] ' + codigo + ': igualar con los formularios por línea falló:', String(e).slice(0, 140)); return false; }
  };
  if (!copiada && !(tipoCosteo === 'por_linea' && igualarAFormulariosPorLinea()) && origenManifiesto === 'modelo') {
    try {
      const anexo = listaDelAnexoEconomico(fuentes.map(d => ({ nombre: d.nombre, categoria: d.categoria, texto: d.texto })));
      const al = anexo ? alinearConAnexo<ManifiestoLinea>(manifiesto, anexo.items, (it, linea) => ({ linea, categoria: null, descripcion: it.nombre, modelo: '', cantidad: it.cantidad,
        unidad_medida: '', unidad_inferida: true, presupuesto_linea: presupuestoDeLinea(linea), tipo: 'generico', ruta: '' }), anexo.texto) : null;
      if (anexo && al && (al.cambiados || al.sobran.length || al.agregados.length)) {
        manifiesto = al.lista;
        origenManifiesto = 'planilla';
        alineadoAlAnexo = true;
        documentoDeLaLista = anexo.documento;
        aRevision('Productos: la lista se igualó al anexo "' + anexo.documento + '" (' + al.lista.length + ' productos, ' + al.cambiados + ' con nombre o cantidad corregidos).'
          + (al.sobran.length ? ' Salieron por no estar en el anexo: ' + al.sobran.slice(0, 8).join('; ') + '.' : '')
          + (al.agregados.length ? ' Entraron por estar en el anexo y faltar en la lista: ' + al.agregados.slice(0, 8).join('; ') + '.' : ''));
        console.warn('[viabilidad-ia-v4] ' + codigo + ': lista igualada al anexo económico "' + anexo.documento + '" — ' + al.cambiados + ' corregidos, ' + al.sobran.length + ' sobraban, ' + al.agregados.length + ' agregados.');
      }
    } catch (e) { console.warn('[viabilidad-ia-v4] ' + codigo + ': igualar con el anexo económico falló:', String(e).slice(0, 140)); }
  }
  // LO LEÍDO DE LAS TABLAS NO SE PIERDE: la tabla de una sola línea no reemplaza la lista, pero lo que falte se suma.
  if (planilla && planillaSana && planillaDegradaLineas && planillaReconoceAlLLM && origenManifiesto === 'modelo') {
    const suma = sumarFaltantesDeTabla<ManifiestoLinea>(manifiesto, planilla.items, planilla.fuenteDoc,
      (descripcion, cantidad, linea) => ({ linea, categoria: null, descripcion, modelo: '', cantidad, unidad_medida: '', unidad_inferida: true,
        presupuesto_linea: presupuestoDeLinea(linea), tipo: 'generico', ruta: '' }));
    if (suma.agregados.length) {
      manifiesto = suma.manifiesto;
      console.warn('[viabilidad-ia-v4] ' + codigo + ': ' + suma.agregados.length + ' producto(s) de la tabla "' + planilla.fuenteDoc + '" no estaban en la lista y se agregaron.');
      aRevision('Productos: ' + suma.agregados.length + ' que están en la tabla de "' + planilla.fuenteDoc + '" faltaban en la lista de la IA y se agregaron: ' + suma.agregados.slice(0, 12).join('; ') + '. Revisar la lista contra las bases.');
    }
  }

  // NINGUNA LÍNEA SE PIERDE: si la lista no cubre las líneas de las bases, o son requisitos técnicos, se leen los
  // productos línea por línea y solo entra lo que está copiado de los documentos (324-57-LP26, 3920-26-LR26).
  try {
    // Con adjudicación global los montos por línea no obligan a partir la lista.
    const esperadas = tipoCosteo === 'por_linea' ? lineasEsperadas(porLinea.map(l => l.numero), fuentes.map(d => d.nombre)) : [];
    const comp = await completarLineas<ManifiestoLinea>(
      manifiesto, esperadas, fuentes.map(d => d.texto || ''),
      lineas => extraerProductosPorLineaIA(docsTexto, lineas),
      p => ({ linea: p.linea, categoria: null, descripcion: p.nombre, modelo: '', cantidad: p.cantidad, unidad_medida: '', unidad_inferida: true,
        presupuesto_linea: presupuestoDeLinea(p.linea), tipo: 'generico', ruta: '' }),
    );
    if (comp.cambiado) {
      console.warn(`[viabilidad-ia-v4] ${codigo}: lista rehecha por línea (${manifiesto.length} → ${comp.manifiesto.length} productos).`);
      manifiesto = comp.manifiesto;
      origenManifiesto = 'extraccion_lineas_producto';
      aRevision(`Productos: la primera lista no cubría bien las líneas de las bases; se releyó línea por línea (${manifiesto.length} productos).${comp.descartados.length ? ` Quedaron fuera por no poder comprobarlos en las bases: ${comp.descartados.slice(0, 8).join('; ')}.` : ''} Revisarla contra las bases antes de cotizar.`);
    }
    if (comp.faltan.length) aRevision(`Productos: no se pudo armar una lista comprobada de la(s) línea(s) ${comp.faltan.join(', ')}. NO cotizar con esta lista: revisar las bases.`);
    else if (pareceTablaDeRequisitos(manifiesto)) aRevision('Productos: la lista parece ser la tabla de requisitos técnicos y no los productos a cotizar. Revisar las bases.');
  } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: control de líneas del manifiesto falló:`, String(e).slice(0, 140)); }

  // UNA SOLA LISTA (P11): productos.items y manifiesto_productos salen de la misma lista final.
  {
    const r = reasignarLineasPorTablaDeMontos(manifiesto as any, porLinea as any);
    if (r.cambiado) {
      for (const m of manifiesto) m.presupuesto_linea = presupuestoDeLinea(m.linea);
      console.log(`[viabilidad-ia-v4] ${codigo}: líneas reasignadas por la tabla de montos de las bases — ${r.motivo}.`);
    }
  }

  // Es por línea y faltan montos: se releen puntualmente y, si no se logran comprobar, queda avisado.
  if (tipoCosteo === 'por_linea' && !(Array.isArray(ctx.itemsMP) && ctx.itemsMP.length === 1)) {
    try {
      const r = await completarMontosPorLinea({
        lineas: manifiesto.map(m => m.linea), porLinea, totalBruto: _num(pres.bruto), exento: exentoPres,
        textos: fuentes.map(d => d.texto || ''),
        pedir: (s, u) => llamarGlmJSON(s, u, undefined, modeloLecturaPuntual()),
      });
      if (r.releido) {
        porLinea = r.porLinea;
        pres.por_linea_interpretado = porLinea;
        pres.suma_lineas_cuadra = sumaLineasCuadra(porLinea, _num(pres.bruto));
        for (const m of manifiesto) m.presupuesto_linea = presupuestoDeLinea(m.linea);
        console.log(`[viabilidad-ia-v4] ${codigo}: montos por línea releídos (${porLinea.length}).`);
      }
      if (r.faltan.length) aRevision(`Presupuesto: es por línea y no se obtuvo el monto de la(s) línea(s) ${r.faltan.join(', ')}. Revisar en las bases si lo fijan antes de cotizar.`);
    } catch (e) {
      console.warn(`[viabilidad-ia-v4] ${codigo}: relectura de montos por línea falló:`, String(e).slice(0, 140));
      aRevision('Presupuesto: no se pudieron releer los montos por línea. Revisarlos en las bases antes de cotizar.');
    }
  }
  const nombresDescartados = new Set<string>();
  {
    // El mismo filtro sobre el manifiesto (puede traer el ítem inventado desde la planilla de un análisis anterior).
    const hayFicha = itemsFuente.some((it: any) => Array.isArray(it?.caracteristicas) && it.caracteristicas.length);
    // Filas copiadas tal cual de un documento de la licitación (no de un COSTEO_ propio) no son invento
    // del modelo: 2446-307-LE26 perdía el ítem 5 del Formulario N°4 («…DADOS REG. DE 6PT. DE 13-1/4"
    // DR.: 4-4.5-5…14mm…») porque sus palabras no calzaban en orden con el texto partido en renglones.
    const filasDeDocumento = origenManifiesto === 'tabla_canonica' || (origenManifiesto === 'planilla' && !/^COSTEO_/i.test(planilla?.fuenteDoc || ''));
    if (hayFicha && !filasDeDocumento) {
      const adaptados = manifiesto.map((m: any) => ({ nombre: m.descripcion, caracteristicas: itemsFuente.find((it: any) => _str(it.nombre) === m.descripcion)?.caracteristicas || [], _m: m }));
      const fuera = descartarItemsInventados(adaptados, fuentes.filter(d => !/^COSTEO_/i.test(d.nombre) && !/DOCUMENTOS_PROPIOS/i.test(d.categoria || '')).map(d => d.texto || ''), (ctx.itemsMP || []).map((x: any) => String(x?.nombre || x?.descripcion || '')), ctx.itemsMP || []);
      if (fuera.length) {
        const sacar = new Set(fuera.map((f: any) => f._m));
        manifiesto = manifiesto.filter((m: any) => !sacar.has(m));
        for (const f of fuera) nombresDescartados.add(_str((f as any).nombre));
        console.warn(`[viabilidad-ia-v4] ${codigo}: ${fuera.length} fila(s) del manifiesto sin ficha y sin rastro en las bases se descartaron: ${fuera.map((x: any) => `"${x.nombre}"`).join(', ')}.`);
      }
    }
  }
  if (nombresDescartados.size) huboDescartes = true;
  if (!alineadoAlAnexo) manifiesto = conUnidadDelModelo(manifiesto, manifiestoDelModelo);
  prod.items = construirListaUnica(manifiesto, itemsFuente.filter((it: any) => !nombresDescartados.has(_str(it.nombre))));
  // El nombre es el que está escrito en las bases o anexos, no el que redactó la IA (regla del dueño, 24-dic-2026).
  {
    const n = nombresDelDocumento(fuentes.filter(d => !/^COSTEO_/i.test(d.nombre) && !/DOCUMENTOS_PROPIOS/i.test(d.categoria || '')), manifiesto);
    manifiesto = n.lista;
    prod.items = prod.items.map((it: any, i: number) => ({ ...it, nombre: manifiesto[i].descripcion }));
    if (n.sinDocumento.length) aRevision(`Productos: ${n.sinDocumento.length} nombre(s) no están escritos así en las bases ni en los anexos, revisarlos: ${n.sinDocumento.slice(0, 15).map(x => `«${x.slice(0, 80)}»`).join('; ')}${n.sinDocumento.length > 15 ? ' y otros' : ''}.`);
  }
  p3.manifiesto_productos = manifiesto;
  // Una línea entera sin productos no puede pasar callada (3797-59-LE26: 5 líneas en las bases y 2 en la lista).
  if (tipoCosteo === 'por_linea' && manifiesto.length) {
    const vacias = Array.from({ length: lineasApi }, (_, i) => i + 1).filter(n => !manifiesto.some(m => m.linea === n));
    if (vacias.length) aRevision(`Productos: la licitación tiene ${lineasApi} líneas y la lista quedó sin productos en ${vacias.length === 1 ? 'la línea' : 'las líneas'} ${vacias.slice(0, 20).join(', ')}${vacias.length > 20 ? '…' : ''}: revisar en las bases antes de costear.`);
  }
  p3.lectura_modelo = alineadoAlAnexo ? [] : manifiestoDelModelo; // igualada al anexo: el control compara directo contra el documento // segunda lectura para el control del costeo
  if (huboDescartes) {
    // El conteo que el modelo declaró incluía los ítems descartados: se alinea con la lista final.
    prod.total_items = (prod.items as any[]).length;
    for (const m of Array.isArray(prod.mapa_items) ? prod.mapa_items : []) if (m?.rol === 'principal') m.n_items = (prod.items as any[]).length;
  }
  prod.conteo_cruzado = conteoCruzado(prod, manifiesto.length, lineasApi, origenManifiesto === 'planilla' ? productosDentroDe(manifiesto, itemsFuente) : undefined);
  // Total declarado por la IA vs lista leída: solo ADVERTENCIA. En 5 costeos vivos (11-dic-2026) el total declarado estaba
  // mal (contó de más, o unidades en vez de productos); mandar a revisión humana daba falsas alarmas. 727202-72-LP26: 146 vs 133.
  const cc = prod.conteo_cruzado;
  if (!cc.cuadra && cc.declarado != null && cc.declarado > cc.final) {
    const acc = obj('acciones_y_advertencias');
    if (!Array.isArray(acc.advertencias)) acc.advertencias = [];
    acc.advertencias.push({
      riesgo: `Productos: el análisis contó ${cc.declarado} ítems en las bases y la lista leída tiene ${cc.final}.`,
      consecuencia: 'Puede faltar un producto, o el conteo del análisis ser el equivocado (contó de más o contó unidades). Confirmar contra la tabla de las bases.',
      fuente: 'Conteo cruzado de productos',
    });
  }
  prod.problemas_calidad = problemasCalidadManifiesto(manifiesto);
  if (prod.problemas_calidad.length) console.warn(`[viabilidad-ia-v4] ${codigo}: calidad del manifiesto (V-23): ${prod.problemas_calidad.join('; ')}.`);

  // ─── P4 · CRITERIOS (anexo ausente / tabla presente leída en 0 / binarios falsos) ──────────
  // OVERRIDE — CRITERIOS QUE VIVEN EN UN ANEXO QUE NO LEÍMOS (2981-214-LE26): si las bases REMITEN
  // a un anexo y en ningún documento leído aparece una distribución de criterios, la lista del
  // modelo no puede haber salido del texto. Se descarta y va a revisión humana con la frase exacta.
  try {
    const remision = analizarRemisionACriterios(leidos.filter(d => /BASES/i.test(String(d.categoria || ''))).map(d => d.texto).join('\n\n'));
    const tablaEnAlgunDocumento = hayTablaDeCriterios(leidos.map(d => d.texto).join('\n\n'));
    if (remision.remite && !tablaEnAlgunDocumento) {
      const motivo = motivoCriteriosNoConfiables(remision);
      console.warn(`[viabilidad-ia-v4] ${codigo}: criterios remitidos a un anexo que no está en el texto — se descartan. ${motivo}`);
      p3.criterios_evaluacion = {
        ...(p3.criterios_evaluacion || {}), criterios: [], fuente_datos: 'incompleto', suma_ponderaciones_real: 0, suma_valida: false,
        alertas: [...(p3.criterios_evaluacion?.alertas || []), motivo],
        _descartado_por_anexo_ausente: p3.criterios_evaluacion?.criterios || [],
      };
      aRevision(`Criterios de evaluación: ${motivo}`);
    }
  } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: chequeo de criterios-en-anexo falló:`, String(e).slice(0, 140)); }
  // RECUPERACIÓN — TABLA DE PONDERACIONES QUE SÍ ESTÁ EN LAS BASES pero el modelo la leyó en 0
  // (1079650-47-LE26, OCR local de baja calidad): extracción enfocada de la sección.
  try {
    const textoBases = leidos.filter(d => /BASES/i.test(String(d.categoria || ''))).map(d => d.texto).join('\n\n');
    const remiteAAnexo = analizarRemisionACriterios(textoBases).remite;
    const tablaPresente = hayTablaDeCriterios(leidos.map(d => d.texto).join('\n\n'));
    const criteriosLLM: any[] = Array.isArray(p3?.criterios_evaluacion?.criterios) ? p3.criterios_evaluacion.criterios : [];
    const todosEnCero = tablaPresente && (criteriosLLM.length === 0 || criteriosLLM.every((c: any) => !(Number(c?.ponderacion_nominal) > 0)));
    if (!remiteAAnexo && todosEnCero) {
      const docsBases = leidos.filter(d => /BASES/i.test(String(d.categoria || ''))).map(d => ({ texto: d.texto }));
      const seccion = extraerSeccionCriteriosEvaluacion(docsBases.length ? docsBases : leidos.map(d => ({ texto: d.texto })));
      if (seccion) {
        const extraidos = await extraerPonderacionesCriteriosIA(seccion);
        const suma = extraidos.reduce((a, c) => a + c.ponderacion_pct, 0);
        if (extraidos.length >= 3 && Math.abs(suma - 100) <= 5) {
          console.log(`[viabilidad-ia-v4] ${codigo}: tabla de ponderaciones recuperada con lectura enfocada — ${extraidos.length} criterios (suma ${suma}%).`);
          const porNombre = new Map(criteriosLLM.map((c: any) => [_str(c?.nombre).toLowerCase(), c]));
          const nuevos = extraidos.map(e => {
            const clave = e.nombre.toLowerCase();
            const prev = porNombre.get(clave) ?? [...porNombre.values()].find((c: any) => {
              const n = _str(c?.nombre).toLowerCase();
              return n.length >= 3 && (n.includes(clave) || clave.includes(n));
            });
            return {
              clase: 'POR_TRAMOS', tema: 'OTRO', subfactores: [],
              tramo_max_puntaje: { descripcion: '', borde_comodo: '' }, rango_admisibilidad: { min: '', max: '' },
              medio_verificacion: '', forma_aplicacion: '', cita: { documento: '', numeral: '', frase: '' },
              ...(prev || {}),
              nombre: e.nombre, ponderacion_nominal: e.ponderacion_pct, ponderacion_efectiva: e.ponderacion_pct,
            };
          });
          p3.criterios_evaluacion = {
            ...(p3.criterios_evaluacion || {}), criterios: nuevos, fuente_datos: 'bases',
            suma_ponderaciones_real: Math.round(suma), suma_valida: true, forma_aplicacion_completa: false,
            alertas: [
              ...(p3.criterios_evaluacion?.alertas || []).filter((a: string) => !/no se encontr[oó] tabla de ponderaciones/i.test(a)),
              'Ponderaciones recuperadas con una lectura enfocada de la sección "CRITERIOS DE EVALUACIÓN" (la página venía con OCR de baja calidad) — verificar contra las bases antes de decidir.',
            ],
          };
        }
      }
    }
  } catch (e) { console.warn(`[viabilidad-ia-v4] ${codigo}: recuperación enfocada de criterios falló:`, String(e).slice(0, 140)); }

  // ─── P4b · NINGUNA PONDERACIÓN SIN RESPALDO ───────────────────────────────────────────────
  // Cada porcentaje tiene que estar escrito en las bases junto a su criterio; si no, se relee la pauta y, si tampoco,
  // no se muestra (3920-26-LR26 y 324-57-LP26: la IA entregó los números de un ejemplo del prompt).
  try {
    if (Array.isArray(p3.criterios_evaluacion?.criterios)) p3.criterios_evaluacion.criterios = aplanarGrupos(p3.criterios_evaluacion.criterios);
    const comp = await comprobarCriterios(p3.criterios_evaluacion, fuentes.map(d => d.texto || ''), extraerPonderacionesCriteriosIA);
    if (comp.estado !== 'ok') {
      console.warn(`[viabilidad-ia-v4] ${codigo}: criterios ${comp.estado} — ${comp.motivo}`);
      p3.criterios_evaluacion = comp.criterios_evaluacion;
      // Las jugadas se escribieron en otra llamada sobre la misma lectura equivocada: no se muestran.
      p3.estrategia = { ...(p3.estrategia || {}), jugadas: [], donde_se_decide: null };
      if (p3.tarjeta_decision) p3.tarjeta_decision = { ...p3.tarjeta_decision, para_ganar: [] };
      aRevision(`Criterios de evaluación: ${comp.motivo}`);
    }
    const sinSub = depurarSubfactores(p3.criterios_evaluacion?.criterios, fuentes.map(d => d.texto || ''));
    if (sinSub.length) {
      const aviso = 'Los puntajes de los subcriterios de ' + sinSub.map(n => '«' + n + '»').join(', ') + ' no están escritos así en las bases: se muestran sin número.';
      console.warn('[viabilidad-ia-v4] ' + codigo + ': ' + aviso);
      p3.criterios_evaluacion.alertas = [...(p3.criterios_evaluacion.alertas || []), aviso];
    }
  } catch (e) {
    console.warn(`[viabilidad-ia-v4] ${codigo}: comprobación de ponderaciones falló:`, String(e).slice(0, 140));
    aRevision('Criterios de evaluación: no se pudieron comprobar contra las bases; revisarlos antes de decidir.');
  }

  // ─── P6 · ADMISIBILIDAD: requisitos del sistema + barrido de consecuencias + conteo ────────
  {
    const requisitos: any[] = (Array.isArray(adm.requisitos) ? adm.requisitos : []).filter((r: any) => r && typeof r === 'object').map((r: any) => ({ ...r, origen: 'modelo' }));
    const delSistema = (r: any) => requisitos.push({ que: '', cuanto: '', cuando: '', como: '', consecuencia: '', ...r, origen: 'sistema' });
    // Puntajes mínimos (P4) → requisito.
    const crit = p3.criterios_evaluacion || {};
    anularPuntajesMinimosCero(crit);
    const pmTotal = crit.puntaje_minimo_total;
    if (pmTotal && String(pmTotal.valor ?? '').trim()) delSistema({ que: `Puntaje mínimo total: ${pmTotal.valor} ${pmTotal.unidad || ''}`.trim(), consecuencia: pmTotal.consecuencia || 'bajo ese puntaje la oferta no se adjudica', cita: pmTotal.cita });
    for (const c of Array.isArray(crit.criterios) ? crit.criterios : []) {
      const pm = c?.puntaje_minimo;
      if (pm && String(pm.valor ?? '').trim()) delSistema({ que: `Puntaje mínimo en ${c.nombre}: ${pm.valor} ${pm.unidad || ''}`.trim(), consecuencia: pm.consecuencia || 'bajo ese puntaje la oferta queda fuera', cita: pm.cita ?? c.cita });
    }
    // Cotizar el 100 %: se deriva de P1 (solo si se reportó COTIZAR_TOTALIDAD).
    const totalidad = evidencias.find(e => e.cuenta && e.tipo === 'COTIZAR_TOTALIDAD');
    if (totalidad) delSistema({ que: 'Cotizar el 100 % de las líneas', consecuencia: 'si falta una línea la oferta queda fuera', cita: totalidad.cita });
    else {
      const cadaLinea = evidencias.find(e => e.completar_cada_linea);
      if (cadaLinea) delSistema({ que: 'Ofertar todos los productos de cada línea que se oferte', consecuencia: 'si falta un producto de la línea la oferta queda fuera', cita: cadaLinea.cita });
    }
    // Presupuesto excluyente.
    if (pres.caracter === 'EXCLUYENTE') delSistema({ que: 'No superar el presupuesto disponible', cuanto: atrMostrar(p3), consecuencia: 'sobre el presupuesto la oferta queda fuera de bases', cita: pres.cita });
    if (pres.tolerancia_pct) delSistema({ que: 'No superar el presupuesto en más de ' + pres.tolerancia_pct + ' %', cuanto: pres.tope_admisible ? 'hasta $' + Number(pres.tope_admisible).toLocaleString('es-CL') : atrMostrar(p3), consecuencia: 'sobre ese tope la oferta es inadmisible', cita: pres.cita });
    // Plazo de entrega fuera de rango.
    const pe = plazos.plazo_entrega;
    if (pe && pe.fuera_de_rango_inadmisible && (String(pe.min ?? '').trim() || String(pe.max ?? '').trim())) {
      delSistema({ que: 'Ofertar un plazo de entrega dentro del rango', cuanto: [pe.min ? `mínimo ${pe.min}` : '', pe.max ? `máximo ${pe.max}` : ''].filter(Boolean).join(' · ') + (pe.unidad ? ` ${pe.unidad}` : ''), consecuencia: 'fuera de rango la oferta es inadmisible', cita: pe.cita });
    }
    // Visita técnica obligatoria / muestras exigidas: si el modelo no las vio, las busca el código.
    adm.requisitos = requisitos;
    for (const r of consolidarVisitaYMuestras(adm, fuentes, c => loc.localizar(c))) delSistema(r);
    adm.posibles_causales_sin_analizar = barridoConsecuencias(fuentes, requisitos, cfg)
      .map(c => ({ ...c, cita: loc.localizar({ ...c.cita }) }));
    adm.conteo = requisitos.length;
    // Campos de la v3 que ya no corresponden (se recalculan arriba o salen del esquema).
    for (const k of ['firma_puno_y_letra', 'marca_exclusiva', 'cotizar_100', 'presupuesto', 'boleta', 'bloqueantes', 'a_favor', 'plazo_entrega_rango', 'seriedad_oferta', 'fiel_cumplimiento', 'contrato', 'orden_anexos_propios']) delete adm[k];
  }
  completarAnexosPublicadosV4(p3, docs, codigo);

  // Lo que la IA aconseja no puede contradecir las reglas del criterio ni las bases.
  {
    const corregidos = corregirConsejos(p3, fuentes);
    if (corregidos.length) console.log(`[viabilidad-ia-v4] ${codigo}: consejos corregidos — ${corregidos.join('; ')}.`);
  }

  // ─── P10 · Filtro de obviedades sobre acciones, advertencias y la tarjeta ─────────────────
  {
    const acc = obj('acciones_y_advertencias');
    let filtradas = 0;
    const filtrar = (arr: any, campo: (x: any) => string) => {
      if (!Array.isArray(arr)) return arr;
      const out = arr.filter(x => !esObviedad(campo(x), cfg));
      filtradas += arr.length - out.length;
      return out;
    };
    acc.acciones = filtrar(acc.acciones, x => `${x?.orden || ''} ${x?.por_que || ''}`);
    acc.advertencias = filtrar(acc.advertencias, x => `${x?.riesgo || ''}`);
    const t = p3.tarjeta_decision;
    if (t && typeof t === 'object') {
      t.para_ganar = filtrar(t.para_ganar, x => String(x));
      t.no_quedes_fuera = filtrar(t.no_quedes_fuera, x => String(x));
      if (t.antes_de_ir && esObviedad(t.antes_de_ir, cfg)) { t.antes_de_ir = ''; filtradas++; }
    }
    if (filtradas) console.log(`[viabilidad-ia-v4] ${codigo}: ${filtradas} obviedad(es) filtradas de acciones/advertencias.`);
  }

  // Con margen tolerado, ningún texto de la IA puede decir que pasar el presupuesto a secas deja fuera.
  if (p3.presupuesto?.tolerancia_pct) corregirTextosDeTope(p3, String(p3.presupuesto.nota_art_32 || ''));

  // Sin presupuesto declarado: sin ceros ni montos sueltos de la IA; una nota de pedido interna queda solo como mención.
  if (limpiarSinPresupuesto(p3)) {
    const nota = detectarNotaDePedido(fuentes);
    if (nota) p3.presupuesto.mencion_interna = { texto: nota.texto, cita: loc.localizar({ documento: nota.documento, numeral: '', frase: nota.frase }) };
  }

  // ─── VALIDADOR POST-FASE 2 (v4) ────────────────────────────────────────────────────────────
  // Corre sobre el informe YA armado. Autocorrige lo que tiene arreglo, re-valida y escala a
  // revisión humana lo que no. Ninguna regla escribe el nivel: solo calcularNivel (abajo).
  p3._schema = 'v4';
  p3._cobertura_lectura = cobertura;
  let _validador = validarInformeViabilidad(p3);
  const _correcciones = autocorregirHallazgos(p3, _validador.hallazgos);
  if (_correcciones.length > 0) {
    console.log(`[viabilidad-ia-v4] ${codigo}: validador auto-corrigió ${_correcciones.length} campo(s) —`, _correcciones.map(c => `${c.regla}: ${c.detalle}`).join(' | '));
    _validador = validarInformeViabilidad(p3);
  }
  const _reglasARevision = escalarARevisionHumana(p3, _validador.hallazgos);
  if (_reglasARevision.length > 0) console.warn(`[viabilidad-ia-v4] ${codigo}: validador escaló a REVISION_HUMANA por: ${_reglasARevision.join(', ')}.`);

  const resultado = {
    ...parsed,
    _schema: 'v4',
    _prompt_version: PROMPT_VERSION_V4,
    _prompt_hash: promptHash,
    _reglas_activas: reglasActivas,
    _modelo_respondio: traza.modelo ?? null,
    _json_reparado: !!traza.reparado,
    _citas: statsCitas,
    _validador,
    area_negocio: areaNegocio(p3),
    manifiesto_productos: p3.manifiesto_productos,
    _fuentes_manifiesto: {
      origen: origenManifiesto,
      elegida: origenManifiesto === 'planilla' ? (documentoDeLaLista || planilla?.fuenteDoc || '')
        : origenManifiesto === 'tabla_canonica' ? 'tabla canónica de las bases técnicas'
        : origenManifiesto === 'extraccion_lineas_producto' ? 'extracción dedicada de secciones "LÍNEA DE PRODUCTO"'
        : 'listado directo del modelo (sin planilla que lo reemplazara)',
      candidatos: planilla?.candidatos ?? [],
      discrepancias: planilla?.discrepancias ?? [],
      planillaRechazada: (planilla && !planillaGanaManifiesto) && !copiada ? {
        fuenteDoc: planilla.fuenteDoc,
        items: planilla.items.length,
        motivo: !planillaSana ? 'trae filas que no son productos (rótulos, criterios, prosa)'
          : planillaDegradaLineas ? 'perdería las líneas del costeo por línea'
          : !planillaReconoceAlLLM ? `no reconoce el listado del modelo (solape ${Math.round(solape.solape * 100)}%, mínimo ${Math.round(solape.minimo * 100)}%)`
          : `trae menos ítems (${planilla.items.length}) que el modelo (${manifiesto.length})`,
      } : null,
    },
    // Con la adjudicación NO CLARA y sin evidencia de formato por línea, el costeo queda en total
    // único "por confirmar": el checklist pide al asesor resolverlo antes de cargar precios.
    modalidad: { tipo: tipoCosteo, ...(decision.resultado === 'NO_CLARO' && tipoCosteo === 'suma_alzada' ? { estado: 'REVISION_HUMANA' } : {}) },
    estructura_costeo: estructuraCosteo,
    documentos_leidos: leidos.map(d => d.nombre),
    documentos_no_leidos: docs.filter(d => !d.ok).map(d => `${d.nombre} (${d.metodo})`),
    _cobertura_lectura: cobertura,
    docs_hash: await calcularDocsHash(codigo),
  };
  // ─── NIVEL DE ATRACTIVO (v4.1): AL FINAL, después del validador y las escaladas ────────────
  await aplicarNivel(resultado, codigo, cfg);
  return resultado;
}

// Presupuesto que se muestra (con IVA) para textos de requisitos.
function atrMostrar(inf: any): string {
  return String(inf?.atractivo?.presupuesto_mostrar || '');
}

function areaNegocio(inf: any): string {
  const area = String(inf?.meta?.linea_negocio || 'mixto').toUpperCase();
  return area.startsWith('FERR') ? 'FERRETERIA' : area.startsWith('EQUIP') ? 'EQUIPAMIENTO' : 'MIXTO';
}

// Fecha desde la que se suma el plazo previo: la adjudicación estimada que publica Mercado Público;
// si no la hay, el cierre de la licitación; si tampoco, hoy. Va rotulada en el informe.
function fechaBaseAdjudicacion(meta: any): { fecha: Date; origen: string } {
  const valida = (x: any) => { const d = x ? new Date(x) : null; return d && !isNaN(d.getTime()) ? d : null; };
  const adj = valida(meta?.fechaAdjudicacion);
  if (adj) return { fecha: adj, origen: 'fecha estimada de adjudicación (Mercado Público)' };
  const cierre = valida(meta?.cierre);
  if (cierre) return { fecha: cierre, origen: 'fecha de cierre de la licitación (no hay fecha estimada de adjudicación)' };
  return { fecha: new Date(), origen: 'hoy (no hay fecha de adjudicación ni de cierre)' };
}

// Respaldo de la heurística de páginas (spec P5): una cita cuya frase NO se encontró, pero que trae
// el numeral, toma como página aproximada la del encabezado de ese numeral. Queda "no verificada".
function respaldoPaginaPorNumeral(inf: any, docs: { nombre: string; texto: string }[]): void {
  const mapas = new Map<string, Map<string, number>>();
  for (const d of docs) if (d.texto && /\[\[P[ÁA]GINA/i.test(d.texto)) mapas.set(d.nombre, mapaArticulos(d.texto));
  if (!mapas.size) return;
  const walk = (o: any) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    for (const [k, v] of Object.entries(o)) {
      if (k === 'cita' && v && typeof v === 'object' && !Array.isArray(v)) {
        const c = v as any;
        if (c.verificada === false && c.metodo === 'no_encontrada' && c.numeral) {
          const n = String(c.numeral).match(/\d{1,2}(?:\.\d{1,2})?/)?.[0];
          const mapa = mapas.get(c.documento) ?? [...mapas.values()][0];
          const pag = n ? mapa?.get(n) : undefined;
          if (pag) c.pagina_aprox = pag;
        }
      } else walk(v);
    }
  };
  walk(inf);
}

// Pares (afirmación, frase) de los DATOS CRÍTICOS para el chequeo semántico (prompt auxiliar B).
// Solo frases que el código ya encontró en los documentos: verificar una frase inexistente no sirve.
function construirParesSemanticos(inf: any, evidencias: EvidenciaAdj[]): ParSemantico[] {
  const pares: ParSemantico[] = [];
  const add = (afirmacion: string, cita: any) => {
    if (!cita || typeof cita !== 'object' || !cita.frase || cita.verificada !== true || !afirmacion) return;
    pares.push({ id: pares.length + 1, afirmacion, documento: String(cita.documento_real || cita.documento || ''), numeral: String(cita.numeral || ''), frase: String(cita.frase).slice(0, 400), cita });
  };
  for (const e of evidencias) if (e.tipo !== 'FORMULARIOS_SEPARADOS') add(CATALOGO[e.tipo].afirmacion, e.cita);
  const afirmSuministro: Record<string, string> = {
    VIGENCIA_CON_PEDIDOS: 'El contrato dura un periodo y las compras se hacen por pedidos u órdenes de compra según requerimiento',
    HASTA_AGOTAR_MONTO: 'El contrato rige hasta agotar el presupuesto',
    CANTIDADES_REFERENCIALES: 'Las cantidades son referenciales o estimadas',
  };
  for (const s of Array.isArray(inf?.exclusion?.senales_suministro) ? inf.exclusion.senales_suministro : []) add(afirmSuministro[String(s?.tipo || '').toUpperCase()] || '', s?.cita);
  const car = String(inf?.presupuesto?.caracter || '');
  if (car === 'EXCLUYENTE') add('Una oferta sobre el presupuesto queda fuera', inf?.presupuesto?.cita);
  if (car === 'REFERENCIAL') add('El presupuesto es estimado o referencial', inf?.presupuesto?.cita);
  const crit = inf?.criterios_evaluacion || {};
  const pm = (p: any) => p && String(p.valor ?? '').trim() ? `Se exige un mínimo de ${p.valor} ${p.unidad || ''} para ${p.consecuencia || 'ser evaluado o adjudicado'}` : '';
  add(pm(crit.puntaje_minimo_total), crit.puntaje_minimo_total?.cita);
  for (const c of Array.isArray(crit.criterios) ? crit.criterios : []) add(pm(c?.puntaje_minimo), c?.puntaje_minimo?.cita);
  for (const h of Array.isArray(inf?.plazos?.hitos) ? inf.plazos.hitos : []) {
    const nombre = HITO_LABEL[String(h?.hito) as keyof typeof HITO_LABEL] || String(h?.hito || '');
    const est = String(h?.estado || '').toUpperCase();
    // El "desde" no va en la afirmación: el evento de partida casi siempre está en OTRA frase y el verificador
    // respondía PARCIAL a un plazo bien sostenido (1057448: garantía en 5 días hábiles). Se verifica plazo y unidad.
    if (est === 'EXISTE') add(`Se exige ${nombre.toLowerCase()}${h.plazo != null ? ` en ${h.plazo} ${h.unidad_original || ''}` : ''}`.trim(), h.cita);
    if (est === 'NO_EXISTE' && !h.corregido_por_negacion) add(`Las bases dicen que no se exige ${nombre.toLowerCase()}`, h.cita);
  }
  for (const r of Array.isArray(inf?.requisitos_admisibilidad?.requisitos) ? inf.requisitos_admisibilidad.requisitos : []) {
    if (r?.que) add(`Si no se cumple "${String(r.que).slice(0, 160)}", la oferta queda fuera`, r.cita);
  }
  const a = inf?.multas?.atraso;
  if (a && a.existe !== false && a.valor) add(`La multa por atraso es ${a.valor} ${a.unidad || ''} por ${String(a.periodo || 'día').toLowerCase().replace(/_/g, ' ')}`, a.cita);
  return pares.slice(0, 80);
}

// Agrega al informe el NIVEL DE ATRACTIVO v4.1 (y su chequeo V-27). Se usa al terminar el análisis
// y cada vez que cambia un dato que el nivel lee (confirmación del asistente, configuración).
export async function aplicarNivel(inf: any, codigo: string, cfg?: Awaited<ReturnType<typeof cargarConfigViabilidad>>): Promise<void> {
  const cid = clienteCv();
  const config = cfg ?? await cargarConfigViabilidad(cid);
  // Calce con lo que ESTA empresa vende (migration-201): su perfil y el modo que eligió.
  const empresa = await leerConfigEmpresa(cid);
  const perfil = empresa.calce === 'ninguno' ? null : await leerPerfil(cid).catch(() => null);
  let utm: number | null = null;
  try { utm = (await obtenerTipoCambio('UTM'))?.valor ?? null; } catch { /* sin UTM: solo afecta el aviso de rango */ }
  const confirmados: string[] = Array.isArray(inf?.score_confirmaciones) ? inf.score_confirmaciones.map((c: any) => String(c?.clave || '')).filter(Boolean) : [];
  // Región de la licitación: solo hace falta si la empresa dijo en qué regiones entrega.
  let regionLic: string | null = null;
  if (perfil?.regiones?.trim()) {
    try {
      const [rg] = await pool.query(`SELECT region FROM licitaciones_cache WHERE codigo = ? LIMIT 1`, [codigo]);
      regionLic = (rg as any[])[0]?.region ?? null;
    } catch { /* sin región: no se castiga */ }
  }
  inf.score = calcularNivel(inf, config, { codigo, utm, confirmados, calce: { modo: empresa.calce, perfil, region: regionLic } });
  const v27 = validarNivelV27(inf);
  if (v27 && inf._validador && Array.isArray(inf._validador.hallazgos)) {
    inf._validador.hallazgos = inf._validador.hallazgos.filter((h: any) => h?.regla !== 'V-27').concat(v27);
    inf._validador.ok = !inf._validador.hallazgos.some((h: any) => h?.severidad === 'error');
  }
  console.log(`[viabilidad-ia-v4] ${codigo}: nivel ${inf.score.nivel} · ${inf.score.accion_texto}${inf.score.datos_dudosos.length ? ` (dudoso: ${inf.score.datos_dudosos.map((d: any) => d.dato).join(', ')})` : ''}.`);
}

// ── El checklist de anexos se cruza contra los anexos REALMENTE PUBLICADOS ────────────────────
// El "orden de trabajo — documentos propios a crear" lo redacta el modelo leyendo las bases, y ahí
// se le escapan anexos: caso real 1057480-41-LP26 (Hospital San José de Melipilla), donde listó 7
// de los 11 publicados. Los 4 que faltaban (N°1 Identificación del Oferente, N°2 y N°3
// declaraciones juradas, N°4 UTP) no son un descuido menor: las bases dicen textualmente "Haber
// llenado y presentado los Anexos Administrativos N°1, N°2, N°3 y N°4 […] habilita al proveedor a
// participar". Lo que pasó es que el modelo enumeró los anexos ligados a un CRITERIO DE EVALUACIÓN
// (los que tienen % de puntaje) y dejó fuera los administrativos, que no puntúan pero sin los
// cuales la oferta no entra.
//
// La corrección no es afinar el prompt —cuántos anexos publicó el organismo no es una lectura ni
// un juicio, es un dato duro que ya tenemos en documentos_cache— sino cruzar: cualquier anexo con
// archivo publicado que el informe no nombre se agrega acá, marcado como agregado por el sistema y
// SIN inventarle criticidad ni fundamento (queda como PUNTAJE_CONDICIONANTE, el nivel medio, con
// el texto diciendo que hay que verificarlo en las bases). Nunca al revés: no se borra ni se
// reescribe nada de lo que el modelo sí encontró.
const RE_NUMERO_ANEXO = /anexo[\s_]*n?[°ºo]?\s*[.]?\s*(\d{1,2})\b/gi;

function numerosDeAnexoEn(texto: string): number[] {
  return [...String(texto || '').matchAll(RE_NUMERO_ANEXO)].map(m => Number(m[1])).filter(n => n > 0);
}

// Título real del anexo, sacado de su propio texto: estos documentos abren con "ANEXO N°1" y en la
// línea siguiente su nombre ("IDENTIFICACIÓN DEL OFERENTE"). Es un dato del archivo, no una
// suposición — si no se puede leer, se deja sin título en vez de inventarlo.
function tituloDeAnexo(texto: string): string {
  const lineas = String(texto || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const iCabecera = lineas.findIndex(l => /^#*\s*anexo\b/i.test(l));
  const siguiente = iCabecera >= 0 ? lineas[iCabecera + 1] : '';
  return siguiente && siguiente.length <= 120 && !/^#*\s*anexo\b/i.test(siguiente) ? siguiente : '';
}

// v4.0 (P10, Grupo 2 — anexos del organismo): el cruce se hace contra
// `requisitos_admisibilidad.documentos_solicitados` (los marcados como anexo del organismo). Los
// anexos publicados que el informe no nombra se agregan con `_agregado_por_cruce`, sin inventarles
// copias ni antigüedad. Los documentos A CREAR (Grupo 3) van aparte, en `documentos_a_crear`.
export function completarAnexosPublicadosV4(informe: any, docs: DocLeido[], codigo: string): void {
  const adm = informe?.requisitos_admisibilidad;
  if (!adm || typeof adm !== 'object') return;
  if (!Array.isArray(adm.documentos_solicitados)) adm.documentos_solicitados = [];

  const yaListados = new Set<number>(
    adm.documentos_solicitados.flatMap((d: any) => numerosDeAnexoEn(`${d?.nombre || ''}`)),
  );

  const publicados = new Map<number, DocLeido>();
  for (const d of docs) {
    const categoria = String(d.categoria || '').toUpperCase();
    if (categoria === 'DOCUMENTOS_PROPIOS') continue;   // el costeo/informe que genera este sistema
    const n = numerosDeAnexoEn(d.nombre)[0];
    if (n && !publicados.has(n)) publicados.set(n, d);
  }

  const faltantes = [...publicados.entries()].filter(([n]) => !yaListados.has(n)).sort((a, b) => a[0] - b[0]);
  if (!faltantes.length) return;

  for (const [n, doc] of faltantes) {
    const titulo = tituloDeAnexo(doc.texto);
    adm.documentos_solicitados.push({
      nombre: `Anexo N°${n}${titulo ? `: ${titulo}` : ''}`,
      anexo_del_organismo: true,
      copias: '',
      antiguedad_maxima: '',
      cita: { documento: doc.nombre, numeral: '', frase: '' },
      _agregado_por_cruce: true,
    });
  }
  console.log(`[viabilidad-ia-v4] ${codigo}: anexos del organismo completados con ${faltantes.length} anexo(s) publicado(s) que el informe no listaba: ${faltantes.map(([n]) => `N°${n}`).join(', ')}.`);
}

// Guarda el informe bajo `_informe_ia_v3` — la clave del "informe IA activo" que leen todos los
// módulos (Compras, Auditor, costeo, anexos); el esquema real va en `_schema: 'v4'`. NO pisa
// _informe_ia (v2).
// v4.1 (decisión del usuario, 02-oct-2026): el NIVEL va en columnas propias (migration-137);
// `score_total`/`semaforo` quedan con el puntaje del perfil inicial y el análisis IA ya no los pisa.
async function guardarViabilidadIAV4(codigo: string, r: any): Promise<void> {
  const cliente = clienteCv();
  const modelo = `ia+v4+${r?._modelo_respondio || MODELO_TEXTO}`.slice(0, 100);
  const sc = r?.score || {};
  await pool.query(
    `INSERT INTO cliente_viabilidad_v4 (cliente_id, licitacion_codigo, informe, nivel_atractivo, nivel_num, accion_asistente, modelo)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE informe = VALUES(informe), nivel_atractivo = VALUES(nivel_atractivo), nivel_num = VALUES(nivel_num),
       accion_asistente = VALUES(accion_asistente), modelo = VALUES(modelo), created_at = CURRENT_TIMESTAMP`,
    [cliente, codigo, JSON.stringify(r), sc.nivel ?? null, sc.nivel_num ?? null, sc.accion_asistente ?? null, modelo]);
}

/** Actualiza nivel/acción de la empresa (al confirmar un dato dudoso). */
export async function guardarColumnasNivel(codigo: string, score: any): Promise<void> {
  if (!score) return;
  await pool.query(
    `UPDATE cliente_viabilidad_v4 SET nivel_atractivo = ?, nivel_num = ?, accion_asistente = ? WHERE cliente_id = ? AND licitacion_codigo = ?`,
    [score.nivel, score.nivel_num, score.accion_asistente, clienteCv(), codigo]);
}

// `onFase` es un hook OPCIONAL (best-effort, nunca lanza) para que el caller (la ruta API) pueda
// reportar progreso — hoy alimenta la barra de progreso del panel de viabilidad. Fases:
// leyendo_documentos → analizando_ia → verificando → guardando.
export type FaseAnalisisIA = 'leyendo_documentos' | 'analizando_ia' | 'verificando' | 'guardando';
// Atribuye todo el gasto de IA de la corrida a esta licitación (ver ia-uso.ts, /admin/gasto-ia).
export function analizarYGuardarViabilidadIA(codigo: string, onFase?: (fase: FaseAnalisisIA) => void, opts: OpcionesAnalisis = {}): Promise<ViabilidadIAResult | null> {
  return conTurno(codigo, ctxCv.getStore()?.clienteId ?? 1, () => conUsuarioIA({ licitacion: codigo }, () => analizarYGuardarViabilidadIAImpl(codigo, onFase, opts)));
}

async function analizarYGuardarViabilidadIAImpl(codigo: string, onFase?: (fase: FaseAnalisisIA) => void, opts: OpcionesAnalisis = {}): Promise<ViabilidadIAResult | null> {
  // Analizador ÚNICO v4.0 + nivel v4.1: el modelo extrae, el código decide; puente al costeo
  // (manifiesto_productos/modalidad/estructura_costeo que arma el análisis).
  const rv3 = await analizarViabilidadIAV3(codigo, onFase, opts);
  if (!rv3) return null;
  console.log(`[viabilidad-ia] ${codigo}: === FASE guardando === (informe v4 listo, nivel=${rv3.score?.nivel ?? '?'}, guardando en BD y generando costeo)…`);
  try { onFase?.('guardando'); } catch { /* noop */ }
  // Sin informe guardado no hay análisis: tragarse el error lo daba por terminado y la pantalla no mostraba nada
  // (2831-51-LR26, base caída a mitad de la corrida). El reintento reutiliza lo que la IA ya respondió.
  try { await guardarViabilidadIAV4(codigo, rv3); }
  catch (e) {
    console.error('[viabilidad-ia-v4] guardar falló:', String(e).slice(0, 200));
    throw new Error('El análisis terminó, pero el informe no se pudo guardar.');
  }
  // Vuelca ítems al negocio y genera el Excel de costeo.
  // (clientes: no se vuelcan ítems ni se genera costeo — son módulos aparte)
  return rv3 as any;
}

// Genera el Excel de costeo automáticamente tras el análisis IA.
async function autoGenerarCosteo(codigo: string, r: ViabilidadIAResult): Promise<void> {
  const manifiesto = Array.isArray(r.manifiesto_productos) ? r.manifiesto_productos : [];
  console.log(`[costeo] ${codigo}: manifiesto tiene ${manifiesto.length} ítems`);
  if (manifiesto.length === 0) return;

  const { adaptarViabilidadACosteo, generarCosteoExcel } = await import('@/app/lib/generar-costeo');
  const { subirDocumentoR2 } = await import('@/app/lib/r2');

  const datosCosteo = adaptarViabilidadACosteo(codigo, r);

  // PRECIOS DE MERCADO en la viabilidad: DESACTIVADO por defecto para NO gastar tokens de Serper
  // en cada análisis. El costeo se genera aquí SIN precios; la búsqueda de productos (Serper) se
  // dispara bajo demanda con el botón "Productos a costeo" en Negocios (cuando el perfil trabaja la
  // licitación → estado En proceso), que llama a /api/documentos/generar-costeo con ?precios=1.
  // Para volver a cotizar en automático durante la viabilidad, pon COSTEO_PRECIOS_AUTO=1.
  if (process.env.COSTEO_PRECIOS_AUTO === '1') {
    try {
      const precios = await cotizarPreciosManifiesto(codigo, manifiesto, r);
      const conPrecio = precios.filter(p => p.precio_neto != null).length;
      if (conPrecio > 0) {
        (datosCosteo as any).precios = precios;
        console.log(`[costeo] ${codigo}: precios de mercado (auto) → ${conPrecio}/${precios.length} ítems cotizados`);
      }
    } catch (e) {
      console.error(`[costeo] ${codigo}: cotización de precios falló (se sigue sin precios):`, String(e).slice(0, 200));
    }
  }

  console.log(`[costeo] ${codigo}: generando Excel (${datosCosteo.modalidad}, ${datosCosteo.grupos.length} hoja(s))…`);
  const buffer = await generarCosteoExcel(datosCosteo);
  console.log(`[costeo] ${codigo}: buffer ${buffer.length} bytes — subiendo a R2…`);

  const fecha = new Date().toISOString().slice(0, 10);
  const nombreArchivo = `COSTEO_${codigo}_${fecha}.xlsx`;
  const url = await subirDocumentoR2(codigo, nombreArchivo, buffer,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  console.log(`[costeo] ${codigo}: R2 OK → ${url}`);

  const totalItems = datosCosteo.grupos.reduce((s, g) => s + g.items.length, 0);

  // Inserción defensiva: descubre qué columnas opcionales existen antes de insertar.
  // Evita que columnas agregadas por migraciones pendientes (categoria, content_type,
  // usuario_id) rompan el flujo si aún no se aplicaron en la BD live.
  let colsExtra = '';
  let valsExtra = '';
  let updateExtra = '';
  const params: any[] = [codigo, nombreArchivo, url, buffer.length];

  try {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documentos_cache'
       AND COLUMN_NAME IN ('categoria','content_type')`,
    ) as any[];
    const existentes = new Set((cols as any[]).map((c: any) => c.COLUMN_NAME));

    if (existentes.has('content_type')) {
      colsExtra  += ', content_type';
      valsExtra  += ', ?';
      updateExtra += ', content_type = VALUES(content_type)';
      params.push('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }
    if (existentes.has('categoria')) {
      // El costeo (con o sin precios de mercado) queda como DOCUMENTOS_PROPIOS: visible para
      // cualquier perfil asignado a la licitación. La viabilidad la puede hacer cualquiera y
      // el costeo con precios se genera y se ve igual (ya no es exclusivo de admin).
      const categoriaDoc = 'DOCUMENTOS_PROPIOS';
      colsExtra  += ', categoria';
      valsExtra  += ', ?';
      updateExtra += ', categoria = VALUES(categoria)';
      params.push(categoriaDoc);
    }
  } catch { /* si falla la introspección, continúa sin columnas extra */ }

  await pool.query(
    `INSERT INTO documentos_cache
       (licitacion_codigo, documento_nombre, documento_url_local, size_bytes${colsExtra})
     VALUES (?, ?, ?, ?${valsExtra})
     ON DUPLICATE KEY UPDATE
       documento_url_local = VALUES(documento_url_local),
       size_bytes          = VALUES(size_bytes)${updateExtra},
       updated_at          = CURRENT_TIMESTAMP`,
    params,
  );

  console.log(`[costeo] ✅ ${codigo}: Excel guardado (${datosCosteo.modalidad}, ${datosCosteo.grupos.length} hoja(s), ${totalItems} ítems)`);
}

// Cotiza los ítems del manifiesto con el buscador de precios (Serper + caché) y devuelve
// los PrecioMercadoItem que el Excel de costeo casa por descripción. Región y rubro salen
// del meta de la licitación para afinar la búsqueda.
async function cotizarPreciosManifiesto(
  codigo: string,
  manifiesto: ManifiestoLinea[],
  r: ViabilidadIAResult,
): Promise<import('@/app/lib/generar-costeo').PrecioMercadoItem[]> {
  if (!process.env.SERPER_API_KEY) {
    console.warn(`[costeo] ${codigo}: SERPER_API_KEY ausente → sin precios de mercado`);
    return [];
  }
  const { cotizarManifiesto } = await import('@/app/lib/buscador-precios');

  const region = r.meta?.region || '';
  const contexto = r.meta?.linea_negocio || '';
  console.log(`[costeo] ${codigo}: cotizando ${manifiesto.length} ítems (región="${region}", rubro="${contexto}")…`);
  const t0 = Date.now();
  const precios = await cotizarManifiesto(manifiesto, { region, contexto });
  const segs = ((Date.now() - t0) / 1000).toFixed(1);
  const hits = precios.filter(p => p.tienda).length;
  const cacheHits = precios.filter(p => p.desde_cache).length;
  console.log(`[costeo] ${codigo}: cotización lista en ${segs}s — ${hits}/${precios.length} con match (${cacheHits} de caché)`);
  return precios;
}

// Vuelca el manifiesto de productos (lo que la IA encontró en la documentación) a
// analisis_ia_licitacion.especificaciones_tecnicas, que es lo que la ficha del NEGOCIO
// ya muestra en "Ítems y cantidades". Así, al asignar la licitación a negocio, salen los
// ítems reales leídos de las bases. Solo sobrescribe si la IA trae MÁS ítems que lo guardado.
async function volcarManifiestoAItems(codigo: string, r: ViabilidadIAResult): Promise<void> {
  const manifiesto = Array.isArray(r.manifiesto_productos) ? r.manifiesto_productos : [];
  if (manifiesto.length === 0) return;

  const especs = manifiesto.map((p, i) => ({
    item: String(i + 1),                 // numeración corrida (varios ítems comparten línea/categoría)
    descripcion: p.descripcion || '',
    cantidad: p.cantidad ?? null,
    unidad: p.unidad_medida || null,
    requisitosMinimos: [
      p.categoria ? `Categoría: ${p.categoria}` : '',
      p.linea ? `Línea ${p.linea}` : '',
      p.modelo,
      p.tipo,
      p.ruta ? `Ruta ${p.ruta}` : '',
      p.unidad_inferida ? 'unidad inferida' : '',
      p.presupuesto_linea != null ? `Presup. línea $${Number(p.presupuesto_linea).toLocaleString('es-CL')}` : '',
    ].filter(Boolean).join(' · ') || null,
  }));

  // ¿Cuántos ítems hay hoy? Solo reemplazamos si la IA trae igual o más (suele ser más completa).
  let actuales = 0;
  try {
    const [ex] = await pool.query(`SELECT especificaciones_tecnicas, modelo FROM analisis_ia_licitacion WHERE licitacion_codigo = ? LIMIT 1`, [codigo]);
    const cur = (ex as any[])[0];
    // Lo que escribió la propia viabilidad se reemplaza siempre: una lista corregida puede ser más corta que la errónea.
    if (cur?.especificaciones_tecnicas && !String(cur.modelo || '').startsWith('ia+v3+')) {
      const a = typeof cur.especificaciones_tecnicas === 'string' ? JSON.parse(cur.especificaciones_tecnicas) : cur.especificaciones_tecnicas;
      actuales = Array.isArray(a) ? a.length : 0;
    }
  } catch { /* fila/tabla puede no existir */ }
  if (especs.length < actuales) return;

  await pool.query(
    `INSERT INTO analisis_ia_licitacion (licitacion_codigo, especificaciones_tecnicas, modelo)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE especificaciones_tecnicas = VALUES(especificaciones_tecnicas)`,
    [codigo, JSON.stringify(especs), `ia+v3+${MODELO_TEXTO}`],
  );
}
