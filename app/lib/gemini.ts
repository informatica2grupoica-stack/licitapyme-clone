// app/lib/gemini.ts
// Cliente Gemini via endpoint OpenAI-compatible.
// Solo gemini-2.5-flash (único modelo habilitado en este proyecto).
// Thinking desactivado para respuestas rápidas.

import { cortadaPorSaldo, marcarSinSaldo } from './ia-saldo';
import OpenAI from 'openai';
import { AsyncLocalStorage } from 'node:async_hooks';
import { parseJsonIA } from '@/app/lib/json-ia';
import { registrarUsoIA } from '@/app/lib/ia-uso';

// ─── Acumulador de costo por CORRIDA (23-jul-2026) ─────────────────────────────────
// El pedido: ver el TOTAL gastado en una viabilidad (puede hacer varias llamadas: primaria +
// respaldos + un 2º intento si el manifiesto colapsa), no solo el costo de la última llamada
// suelta. AsyncLocalStorage propaga un acumulador por toda la cadena de awaits de una corrida
// (analizarViabilidadIAV3 → llamarGeminiJSON → crearChatIA → intentarProveedor) sin tener que
// pasar el acumulador como parámetro por cada función — y no se mezcla entre corridas
// concurrentes (cada licitación que se analiza en paralelo tiene el suyo).
export interface AcumuladorCostoIA { llamadas: number; inTok: number; outTok: number; costoUSD: number }
const alsCostoIA = new AsyncLocalStorage<AcumuladorCostoIA>();

/** Corre `fn` con un acumulador de costo nuevo; devuelve su resultado (el acumulador se lee con costoAcumuladoActual() en un finally). */
export function conAcumuladorCostoIA<T>(fn: () => Promise<T>): Promise<T> {
  const acumulado: AcumuladorCostoIA = { llamadas: 0, inTok: 0, outTok: 0, costoUSD: 0 };
  return alsCostoIA.run(acumulado, fn);
}

/** El acumulador de la corrida actual (si `fn` está dentro de conAcumuladorCostoIA), o null. */
export function costoAcumuladoActual(): AcumuladorCostoIA | null {
  return alsCostoIA.getStore() ?? null;
}

// ─── Tipos ─────────────────────────────────────────────────────────────────────
export interface AnalisisIALicitacion {
  presupuesto?: { monto?: number | null; moneda?: string | null };
  plazoEjecucionDias?: number | null;
  plazoEntregaDias?: number | null;
  modalidadAdjudicacion?: string | null;
  tipoContrato?: string | null;
  lugarEntrega?: string | null;

  criteriosEvaluacion?: Array<{
    nombre: string;
    ponderacion: number;
    tipo?: 'tecnico' | 'economico' | 'experiencia' | 'otros';
    descripcion?: string;
    formula?: string;
  }>;

  especificacionesTecnicas?: Array<{
    item: string;
    descripcion: string;
    cantidad?: number | null;
    unidad?: string | null;
    requisitosMinimos?: string | null;
  }>;

  documentosAPresenter?: string[];

  requisitos?: {
    administrativos?: string[];
    tecnicos?: string[];
    economicos?: string[];
    habilitantes?: string[];
    prohibiciones?: string[];
  };

  garantias?: Array<{
    tipo: string;
    porcentaje?: number | null;
    montoFijo?: number | null;
    momento?: string | null;
    devolucion?: string | null;
    plazo?: string | null;
  }>;

  multas?: Array<{
    concepto: string;
    valor: string;
    unidad?: 'UTM' | 'UF' | 'pesos' | 'porcentaje';
  }>;

  contacto?: {
    nombre?: string | null;
    cargo?: string | null;
    email?: string | null;
    telefono?: string | null;
  } | null;

  resumenBasesAdmin?: {
    objeto: string;
    plazo_contrato: string | null;
    modalidad_pago: string | null;
    forma_pago: string | null;
    garantias_exigidas: string[];
    causales_rechazo: string[];
    cronograma: Array<{ etapa: string; fecha: string }>;
    condiciones_contrato: string[];
    penalidades_resumen: string | null;
  } | null;

  resumenBasesTecnicas?: {
    descripcion_general: string;
    alcance: string;
    entregables: string[];
    estandares_calidad: string[];
    condiciones_entrega: string | null;
    requisitos_tecnicos_oferente: string[];
    lugar_ejecucion: string | null;
  } | null;

  analisisExperto?: {
    resumenEjecutivo?: string;
    puntosCriticos?: string[];
    oportunidades?: string[];
    riesgosDetectados?: string[];
    recomendaciones?: string[];
    complejidad?: 'baja' | 'media' | 'alta';
    atractivo?: string;
    ventajasCompetitivas?: string[];
    aspectosNegociables?: string[];
  } | null;

  error?: string;
  raw?: string;
}

// ─── Proveedor de razonamiento de texto (clasificación/viabilidad/chat/…) ─────
// Se elige con IA_TEXT_PROVIDER: 'zai' (GLM-4.6), 'deepseek' o 'gemini'. Los TRES exponen un
// endpoint compatible con OpenAI, así que el mismo cliente sirve (Gemini vía el endpoint
// OpenAI-compatible de Google). El modelo de Gemini se ajusta con GEMINI_MODEL.
// Guard anti-Pro: los modelos Gemini "Pro" están PROHIBIDOS (caros, muchos tokens). Si el
// env pide un Pro por error, se fuerza el flash barato indicado y se avisa. Solo se permiten
// modelos Flash / Flash-Lite.
function modeloGeminiSeguro(pedido: string | undefined, porDefecto: string): string {
  const v = (pedido || '').trim();
  if (!v) return porDefecto;
  if (/pro/i.test(v)) {
    console.warn(`[ia] ⛔ Modelo Gemini '${v}' es Pro (caro, prohibido) → forzado a '${porDefecto}'.`);
    return porDefecto;
  }
  return v;
}

// reasoningEffort: esfuerzo de razonamiento de Kimi cuando razona (reasoning_effort: 'low'|'medium'|'high'|'max').
// kimi: marca los proveedores Moonshot, que tienen reglas propias de temperatura y JSON. Ver cuerpoPara().
type ProveedorTexto = { baseURL: string; keyEnv: string; model: string; sinThinking: boolean; reasoningEffort?: string; kimi?: boolean };
const PROVEEDORES_TEXTO: Record<string, ProveedorTexto> = {
  zai:      { baseURL: 'https://api.z.ai/api/paas/v4', keyEnv: 'ZAI_API_KEY',      model: process.env.GLM_TEXT_MODEL || 'glm-4.7-flashx', sinThinking: true  },
  // CADENA de respaldo GLM en la MISMA cuenta Z.AI (23-jul-2026: se pasó de 1 a 3 rungs — un
  // solo respaldo no bastaba, se vieron corridas donde primario Y respaldo colgaban por timeout
  // en la misma licitación y la viabilidad no terminaba nunca). Cada rung es un modelo GLM más
  // liviano/distinto/potente: si uno se cuelga o da 429/timeout en una llamada grande, el
  // siguiente lo cubre sin salir de GLM. Configurables con GLM_TEXT_MODEL_FALLBACK / _FALLBACK2 /
  // _FALLBACK3.
  zai_alt:  { baseURL: 'https://api.z.ai/api/paas/v4', keyEnv: 'ZAI_API_KEY',      model: process.env.GLM_TEXT_MODEL_FALLBACK || 'glm-4.7', sinThinking: true },
  zai_alt2: { baseURL: 'https://api.z.ai/api/paas/v4', keyEnv: 'ZAI_API_KEY',      model: process.env.GLM_TEXT_MODEL_FALLBACK2 || 'glm-4.5-air', sinThinking: true },
  // El GLM más barato, fijo (no depende de GLM_TEXT_MODEL): último respaldo del prefiltro vía opts.respaldoUnico.
  zai_barato: { baseURL: 'https://api.z.ai/api/paas/v4', keyEnv: 'ZAI_API_KEY',    model: 'glm-4.7-flashx', sinThinking: true },
  // 4º rung (23-jul-2026): GLM-5.2 como ÚLTIMO recurso, para el caso raro donde los 3 anteriores
  // YA fallaron (se vio en vivo con 2467-70-LE26: flashx, 4.5-air Y 4.7 los tres dieron timeout
  // seguidos). Más caro ($1.4/$4.4 por M vs $0.6/$2.2 de 4.7) pero contexto de 1M y soporte
  // nativo de salida estructurada — vale la pena pagarlo solo en el caso extremo, no de entrada.
  zai_alt3: { baseURL: 'https://api.z.ai/api/paas/v4', keyEnv: 'ZAI_API_KEY',      model: process.env.GLM_TEXT_MODEL_FALLBACK3 || 'glm-5.2', sinThinking: true },
  // 19-ago-2026: `deepseek-chat` y `deepseek-reasoner` fueron RETIRADOS por DeepSeek el 24-jul-2026
  // — las llamadas a esos ids ya no enrutan a ningún modelo, así que este último rung de la cadena
  // llevaba semanas fallando en silencio. La familia viva es deepseek-v4-flash / deepseek-v4-pro.
  // Se deja configurable para poder probar otro sin tocar código (DEEPSEEK_TEXT_MODEL).
  // sinThinking: en V4 el razonamiento viene ENCENDIDO por defecto y con esfuerzo "high"; el
  // chain-of-thought sale por `reasoning_content` y se come el presupuesto de max_tokens, así que
  // una viabilidad terminaba con finish=length y `content` VACÍO (visto en 4928-23-LP26: 32.000
  // tokens de salida, 0 caracteres útiles). V4 acepta el mismo `thinking:{type:'disabled'}` de GLM.
  deepseek: { baseURL: 'https://api.deepseek.com',     keyEnv: 'DEEPSEEK_API_KEY', model: process.env.DEEPSEEK_TEXT_MODEL || 'deepseek-v4-flash', sinThinking: true },
  gemini:   { baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', keyEnv: 'GEMINI_API_KEY', model: modeloGeminiSeguro(process.env.GEMINI_MODEL, 'gemini-2.5-flash'), sinThinking: false },
  // Kimi (Moonshot AI) — NUNCA el proveedor de texto por defecto: se invoca puntualmente con
  // crearChatIA(..., {proveedorPreferido:'kimi' | 'kimi_rapido'}). Endpoint INTERNACIONAL (api.moonshot.ai) — no confundir
  // con api.moonshot.cn (China), las keys no son intercambiables.
  // 06-nov-2026 (pedido del dueño: "bájale las versiones, está en la más cara"): K3 a $3/$15 por M y razonando en 'high' era
  // el mayor gasto de IA del sistema (US$91 en 30 días, 97% el Auditor). Se separa en dos:
  //   · kimi        → SIGUE en K3 'high': comparar especificaciones (Auditor). Se probó K3.1 Pro ($2/$10) en 'medium' contra 5
  //     líneas reales ya auditadas (06-nov-2026) y salió peor: se pasó de los 240 s en 2 líneas que K3 terminó (111 s y 236 s),
  //     gastó MÁS tokens de salida, y en 2013-22-LE26 bajó un ❌ NO_CUMPLE a ❓ (un incumplimiento que se escapa). No usar.
  //   · kimi_rapido → K2.6 ($0,95/$4) SIN razonar: clasificar, transcribir, elegir un campo (prefiltro, Lector, anexos).
  //     Medido en vivo: apagar el razonamiento sí funciona en Kimi (thinking:disabled + temperature 0.6) y deja la
  //     salida en ~12 tokens donde razonando gastaba ~130.
  // Variables NUEVAS a propósito (KIMI_MODELO / KIMI_MODELO_RAPIDO): la vieja KIMI_TEXT_MODEL sigue en los .env de los servidores.
  kimi:        { baseURL: 'https://api.moonshot.ai/v1', keyEnv: 'KIMI_API_KEY', model: process.env.KIMI_MODELO || 'kimi-k2.6', sinThinking: false, reasoningEffort: process.env.KIMI_REASONING_EFFORT || 'high', kimi: true },
  kimi_rapido: { baseURL: 'https://api.moonshot.ai/v1', keyEnv: 'KIMI_API_KEY', model: process.env.KIMI_MODELO_RAPIDO || 'kimi-k2.6', sinThinking: true, kimi: true },
  // Respaldo fijo de las fichas y cotizaciones cuando Kimi falla (ver KIMI_CON_RESPALDO_GLM).
  zai_glm52:   { baseURL: 'https://api.z.ai/api/paas/v4', keyEnv: 'ZAI_API_KEY', model: 'glm-5.2', sinThinking: true },
  // Último GLM de la cadena de la viabilidad (ver cfgViabilidadRespaldos).
  zai_glm5:    { baseURL: 'https://api.z.ai/api/paas/v4', keyEnv: 'ZAI_API_KEY', model: 'glm-5', sinThinking: true },
};
export const IA_TEXT_PROVIDER = (process.env.IA_TEXT_PROVIDER ?? 'zai').toLowerCase();

// ─── GEMINI RETIRADO (2026-07-06) ──────────────────────────────────────────────
// Gemini NO se usa en ninguna parte, NI COMO RESPALDO. Todo el código Gemini de este
// archivo queda dormido a propósito (por si se vuelve a ocupar). Para reactivarlo:
// descomentar GEMINI_API_KEY en .env.local Y poner GEMINI_HABILITADO=1. Sin ambas
// cosas, ningún camino (texto, OCR, chat, clasificación) intentará llamar a Gemini.
export function geminiHabilitado(): boolean {
  return process.env.GEMINI_HABILITADO === '1' && Boolean(process.env.GEMINI_API_KEY);
}

// 31-ago-2026 (pedido del usuario tras 2408-165-LE26 / 1079650-68-LE26: "de última opción, si
// fallan todas, que entre a Gemini"): Gemini vuelve SOLO como último eslabón de la cadena de
// TEXTO. Deliberadamente NO se reactiva `GEMINI_HABILITADO`, que además prendería el OCR de
// Gemini (document-extraction.ts, clasificacion.ts) — ese camino se retiró a propósito el
// 6-jul-2026 en favor de GLM-OCR/Tesseract y el usuario no pidió tocarlo. Basta con que exista
// GEMINI_API_KEY; se apaga con GEMINI_TEXTO_HABILITADO=0 sin tener que borrar la key.
export function geminiTextoHabilitado(): boolean {
  return process.env.GEMINI_TEXTO_HABILITADO !== '0' && Boolean(process.env.GEMINI_API_KEY);
}
function cfgTexto(): ProveedorTexto { return PROVEEDORES_TEXTO[IA_TEXT_PROVIDER] ?? PROVEEDORES_TEXTO.zai; }
// CADENA de RESPALDO (ordenada, deduplicada) para cuando el modelo activo se cuelga/cae.
// Filosofía: NO salir de GLM si se puede. Si el activo es GLM (zai), el 1er respaldo es
// OTRO modelo GLM más liviano en la MISMA cuenta Z.AI (zai_alt, p.ej. glm-4.5-air) — barato
// y rápido, cubre el timeout/429 del modelo grande sin cambiar de proveedor. DeepSeek queda
// como ÚLTIMO recurso (solo si GLM entero está caído). Gemini solo si GEMINI_HABILITADO=1.
// Se excluye cualquier config idéntica al activo (misma key + mismo modelo) y las duplicadas.
function cfgTextoRespaldos(activo: ProveedorTexto): ProveedorTexto[] {
  const chain: ProveedorTexto[] = [];
  const add = (cfg?: ProveedorTexto) => {
    if (!cfg || !process.env[cfg.keyEnv]) return;                                   // sin key → fuera
    if (cfg.keyEnv === activo.keyEnv && cfg.model === activo.model) return;         // idéntico al activo
    if (chain.some((c) => c.keyEnv === cfg.keyEnv && c.model === cfg.model)) return; // duplicado
    chain.push(cfg);
  };
  // ESCALERA GLM COMPLETA (misma cuenta Z.AI). Se agregan los CUATRO modelos configurados,
  // incluido el principal `zai`: cuando la llamada fuerza otro modelo con `modeloPreferido` (p.ej.
  // glm-5.2 por prompt grande), el principal deja de ser el activo y antes quedaba FUERA de la
  // cadena — se perdía un eslabón perfectamente bueno. `add` ya descarta el activo y los repetidos,
  // así que duplicar modelos en las env (caso real: GLM_TEXT_MODEL_FALLBACK y _FALLBACK3 ambos en
  // "glm-5.2", que dejó la cadena en UN solo respaldo) ya no encoge la escalera en silencio.
  if (activo.keyEnv === 'ZAI_API_KEY') {
    add(PROVEEDORES_TEXTO.zai); add(PROVEEDORES_TEXTO.zai_alt); add(PROVEEDORES_TEXTO.zai_alt2); add(PROVEEDORES_TEXTO.zai_alt3);
  }
  add(PROVEEDORES_TEXTO.deepseek);                                     // 4) DeepSeek (último recurso)
  if (geminiTextoHabilitado()) add(PROVEEDORES_TEXTO.gemini);          // 5) Gemini (último recurso de TEXTO)
  return chain;
}

// Modelo del proveedor activo (glm-4.6 por defecto). Exportado para etiquetar resultados.
export const MODELO_TEXTO = cfgTexto().model;
export const MODELO_KIMI = PROVEEDORES_TEXTO.kimi.model; // etiqueta del motor que se guarda con cada resultado del Auditor

// ¿Hay key para el proveedor de texto activo? Reemplaza los checks de DEEPSEEK_API_KEY.
export function iaTextoConfigurada(): boolean { return Boolean(process.env[cfgTexto().keyEnv]); }

function clienteProveedor(cfg: ProveedorTexto) {
  return new OpenAI({
    apiKey:  process.env[cfg.keyEnv] ?? 'not-configured',
    baseURL: cfg.baseURL,
    timeout: 120_000,
    maxRetries: 0,
  });
}

export function getGemini() { return clienteProveedor(cfgTexto()); }

function cuerpoPara(cfg: ProveedorTexto, params: any): any {
  // _esfuerzoKimi (26-oct-2026): esfuerzo de razonamiento POR LLAMADA para Kimi (el Lector del Auditor solo transcribe: 'low'
  // tarda una fracción de 'high'). Se saca del cuerpo siempre, así nunca le llega a otro proveedor si la llamada cae al respaldo.
  const { _esfuerzoKimi, ...resto } = params || {};
  const body: any = { ...resto, model: cfg.model };
  if (cfg.sinThinking) body.thinking = { type: 'disabled' };
  // Gemini 2.5 Flash gasta tokens de "thinking" por defecto (invisibles pero se pagan y
  // pueden truncar la salida). reasoning_effort:'none' lo desactiva → menos tokens/costo.
  // Solo afecta a Gemini (no a DeepSeek/GLM, que se llaman con su propio cfg).
  else if (cfg.baseURL.includes('generativelanguage')) body.reasoning_effort = 'none';
  if (cfg.kimi) {
    // BUG REAL (26-oct-2026, medido contra api.moonshot.ai con la cotización GETAC del 2427-98-LE26): con response_format json_object
    // Kimi K3 devuelve CLAVES ROTAS ({": ":{": ":[...]}} en vez de {"comercial":{"precios":[...]}}) — 1 de 4 lecturas buenas, en
    // esfuerzo low y high. Sin response_format: 4 de 4. Los prompts ya piden JSON y parseJsonIA lo saca del texto.
    delete body.response_format;
    // Kimi solo acepta UNA temperatura fija y es distinta según si razona (medido en vivo 06-nov-2026, K2.6/K3/K3.1 Pro):
    // con thinking:disabled → solo 0.6; razonando → solo 1. Cualquier otro valor da 400 "invalid temperature" y la
    // llamada caía en silencio al respaldo (08-sep-2026). Todos los prompts del proyecto mandan 0.1 (pensado para GLM).
    if (cfg.sinThinking) body.temperature = 0.6;
    else { body.reasoning_effort = _esfuerzoKimi || cfg.reasoningEffort; body.temperature = 1; }
  }
  return body;
}

// Crea un chat completion en el proveedor de texto ACTIVO (GLM por defecto). Fuerza el
// modelo correcto e inyecta thinking=disabled en GLM (respuestas rápidas, sin gasto de
// razonamiento). Si el principal falla y el OTRO proveedor tiene key, reintenta con él
// (red de seguridad: aprovecha los créditos de DeepSeek cuando GLM cae). Úsalo en vez de
// getGemini().chat.completions.create(...) en todo el código de análisis.
// opts.timeoutMs: timeout por-request (override del cliente). Las llamadas grandes (viabilidad,
// ~90k tokens) necesitan más de los 120s por defecto o GLM cae por timeout y termina
// respondiendo DeepSeek. opts.sinRespaldo: no caer al otro proveedor (para pruebas puras).
// Tarifa REAL por modelo (USD por millón de tokens). Antes se usaba una tarifa fija de
// GLM/DeepSeek para todo → el costo de Gemini salía mal. Ahora es por modelo.
// Precios públicos de Gemini 2.5 (confirmar en la página de Google AI, cambian).
function tarifaModelo(model: string): { precIn: number; precOut: number } {
  const m = (model || '').toLowerCase();
  if (m.includes('gemini')) {
    if (m.includes('flash-lite')) return { precIn: 0.10, precOut: 0.40 }; // OCR económico
    if (m.includes('pro'))        return { precIn: 1.25, precOut: 10.00 }; // (bloqueado, referencia)
    return { precIn: 0.30, precOut: 2.50 };                               // flash (análisis)
  }
  if (m.includes('glm')) {
    // 19-ago-2026: antes era una tarifa PLANA (0.43/1.74) para toda la familia GLM. Pero la cadena
    // va de flashx a glm-5.2 y entre esos dos hay ~20x de diferencia por token, así que el costo
    // salía muy mal justo en las corridas caras (el Auditor Técnico usa glm-5.2 de entrada).
    // Precios de los comentarios de la cadena, más arriba en este archivo — confirmar en Z.AI.
    const env = (i: string, o: string, di: number, dobj: number) => ({
      precIn:  Number(process.env[i] ?? di),
      precOut: Number(process.env[o] ?? dobj),
    });
    if (m.includes('flashx'))   return env('GLM_PRICE_IN_USD_PER_M_FLASHX', 'GLM_PRICE_OUT_USD_PER_M_FLASHX', 0.07, 0.40);
    if (m.includes('air'))      return env('GLM_PRICE_IN_USD_PER_M_AIR',    'GLM_PRICE_OUT_USD_PER_M_AIR',    0.20, 1.10);
    if (m.includes('glm-5'))    return env('GLM_PRICE_IN_USD_PER_M_5',      'GLM_PRICE_OUT_USD_PER_M_5',      1.40, 4.40);
    if (m.includes('glm-4.7'))  return env('GLM_PRICE_IN_USD_PER_M_47',     'GLM_PRICE_OUT_USD_PER_M_47',     0.60, 2.20);
    return env('GLM_PRICE_IN_USD_PER_M', 'GLM_PRICE_OUT_USD_PER_M', 0.43, 1.74);   // GLM desconocido
  }
  // DeepSeek V4 (24-abr-2026): Flash 0.14/0.28, Pro 0.435/0.87 por 1M con el descuento vigente.
  // Los 0.27/1.10 de antes eran de deepseek-chat, que ya no existe — dejarlos haría que el costo
  // reportado de una corrida con V4 fuera el doble del real.
  if (m.includes('deepseek')) {
    const env = (i: string, o: string, di: number, dobj: number) => ({
      precIn:  Number(process.env[i] ?? di),
      precOut: Number(process.env[o] ?? dobj),
    });
    if (m.includes('pro')) return env('DEEPSEEK_PRICE_IN_USD_PER_M_PRO', 'DEEPSEEK_PRICE_OUT_USD_PER_M_PRO', 0.435, 0.87);
    return env('DEEPSEEK_PRICE_IN_USD_PER_M', 'DEEPSEEK_PRICE_OUT_USD_PER_M', 0.14, 0.28);
  }
  // Gemini (31-ago-2026, al reincorporarlo como último eslabón de texto): sin esta rama caía en
  // el "otros" de abajo (0.27/1.10, tarifa vieja de deepseek-chat) y el costo reportado de una
  // corrida rescatada por Gemini habría sido inventado. Tarifas de Google AI, USD por 1M.
  if (m.includes('gemini')) {
    const env = (i: string, o: string, di: number, dobj: number) => ({
      precIn:  Number(process.env[i] ?? di),
      precOut: Number(process.env[o] ?? dobj),
    });
    if (m.includes('lite')) return env('GEMINI_PRICE_IN_USD_PER_M_LITE', 'GEMINI_PRICE_OUT_USD_PER_M_LITE', 0.10, 0.40);
    return env('GEMINI_PRICE_IN_USD_PER_M', 'GEMINI_PRICE_OUT_USD_PER_M', 0.30, 2.50);
  }
  // Kimi (Moonshot AI, 07-sep-2026). K3 es el flagship (razonamiento siempre encendido — el
  // "pensamiento" también se cobra como tokens de salida, ver reasoningEffort en PROVEEDORES_TEXTO)
  // y el que usa el Auditor Técnico por defecto. K2.6 queda documentado por si se cambia
  // KIMI_TEXT_MODEL a propósito (más barato, sin garantía de razonamiento profundo). Precios
  // públicos de platform.kimi.ai / api.moonshot.ai, USD por 1M — confirmar ahí si cambian.
  if (m.includes('kimi')) {
    const env = (i: string, o: string, di: number, dobj: number) => ({
      precIn:  Number(process.env[i] ?? di),
      precOut: Number(process.env[o] ?? dobj),
    });
    if (m.includes('k2')) return env('KIMI_PRICE_IN_USD_PER_M_K2', 'KIMI_PRICE_OUT_USD_PER_M_K2', 0.95, 4.00);
    if (m.includes('k3.1')) return env('KIMI_PRICE_IN_USD_PER_M_K31', 'KIMI_PRICE_OUT_USD_PER_M_K31', 2.00, 10.00); // K3.1 Pro (06-nov-2026)
    return env('KIMI_PRICE_IN_USD_PER_M_K3', 'KIMI_PRICE_OUT_USD_PER_M_K3', 3.00, 15.00); // k3 (default)
  }
  return { precIn: 0.27, precOut: 1.10 }; // otros
}

// Telemetría SIEMPRE visible de cada llamada de texto: modelo, tiempo, tokens y costo real.
function logTelemetriaIA(model: string, ms: number, usage: any, respaldo: boolean) {
  const inTok  = Number(usage?.prompt_tokens ?? 0);
  const outTok = Number(usage?.completion_tokens ?? 0);
  const totTok = Number(usage?.total_tokens ?? (inTok + outTok));
  const { precIn, precOut } = tarifaModelo(model);
  const costo = (inTok / 1e6) * precIn + (outTok / 1e6) * precOut;
  const ac = alsCostoIA.getStore();
  if (ac) { ac.llamadas++; ac.inTok += inTok; ac.outTok += outTok; ac.costoUSD += costo; }
  registrarUsoIA({ modelo: model, respaldo, tokensIn: inTok, tokensOut: outTok, costoUSD: costo, ms });
  console.log(
    `[ia] 💰 ${model}${respaldo ? ' (RESPALDO)' : ''} · ${(ms / 1000).toFixed(1)}s · in=${inTok} out=${outTok} tot=${totTok} tok · ~$${costo.toFixed(4)} USD`,
  );
}

// Circuit breaker de TEXTO por saldo agotado (code 1113). Igual que en GLM-OCR: al primer
// 1113 marcamos el proveedor principal como sin saldo y saltamos directo al respaldo el resto
// de la sesión (evita perder ~2s y ensuciar el log tratando de usar GLM en cada llamada).
function esSaldoAgotadoTexto(e: any): boolean {
  const s = `${JSON.stringify(e?.error ?? '')} ${String(e?.code ?? '')} ${String(e?.message ?? '')}`;
  // GLM (1113 / insufficient balance) + Gemini ("prepayment credits are depleted"). Frases
  // INEQUÍVOCAS de crédito agotado → PERMANENTE (saltar al respaldo, no reintentar). No incluimos
  // RESOURCE_EXHAUSTED "a secas" porque Gemini también lo usa para rate-limit transitorio.
  return /"?1113"?|insufficient balance|no resource package|recharge|credits are depleted|prepayment credits/i.test(s);
}

// ¿Error TRANSITORIO que conviene reintentar? (red caída + rate-limit + 5xx).
// ECONNRESET/ETIMEDOUT/socket-hang-up son los que tumbaban la viabilidad a mitad de camino.
function esTransitorioIA(e: any): boolean {
  const st = Number(e?.status ?? 0);
  if (st === 429 || st === 500 || st === 502 || st === 503 || st === 504) return true;
  const s = `${String(e?.code ?? '')} ${String(e?.errno ?? '')} ${String(e?.cause?.code ?? '')} ${String(e?.message ?? '')}`;
  return /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|EAI_AGAIN|ENOTFOUND|socket hang up|network error|fetch failed|terminated|aborted|timeout/i.test(s);
}

// ¿Es específicamente un TIMEOUT (el modelo se colgó, sin respuesta HTTP)? A diferencia de un
// 429/503 (responde rápido, vale la pena reintentar 3 veces con backoff corto), un timeout ya
// significa que se esperó el timeoutMs COMPLETO sin respuesta — reintentar el MISMO modelo con
// el MISMO input grande casi siempre vuelve a colgarse. CERO reintentos (13-ago-2026, corregido
// tras medir en vivo): antes se daba 1 reintento "por si fue un pico puntual", pero eso significa
// esperar el timeout COMPLETO DOS VECES antes de pasar al siguiente modelo de la cadena — con 4
// eslabones eso puede sumar más de media hora muerta. Casos reales de esta misma sesión
// (1211839-58-LE26: flashx colgado, cadena completa hasta glm-5.2) mostraron que cuando un
// modelo se cuelga por timeout, reintentarlo el mismo no ayuda — conviene pasar al siguiente ya.
function esTimeoutIA(e: any): boolean {
  if (Number(e?.status ?? 0)) return false; // tiene status HTTP (429/503/...) → no es timeout de cliente
  const s = `${String(e?.code ?? '')} ${String(e?.cause?.code ?? '')} ${String(e?.message ?? '')}`;
  return /ETIMEDOUT|timeout/i.test(s);
}

// 23-sep-2026 (caso 966131-54-LP26: los 6 eslabones "dieron timeout" a la vez): con `stream:false`
// no hay ninguna señal de vida hasta que termina TODA la generación, así que un modelo que va bien
// pero lento (medido en vivo: flashx tarda 279s en generar 16k tokens de salida sobre 63k de
// entrada; sin streaming ni eso alcanzó en 300s) es indistinguible de uno colgado y lo mata el
// timeout total (130s primario / 75s respaldos). Con `idleMs` la llamada se hace en STREAMING y se
// entrega el MISMO objeto que una llamada normal (choices[0].message.content, finish_reason, usage),
// pero el corte es por INACTIVIDAD (idleMs sin ningún chunk) más un tope total opcional (capMs).
// Un modelo que avanza no se corta; uno colgado se detecta en idleMs en vez de en el timeout total.
async function completarStreaming(cfg: ProveedorTexto, params: any, sdkOpts: any, idleMs: number, capMs?: number): Promise<any> {
  const ac = new AbortController();
  let motivo = '';
  let idleT: ReturnType<typeof setTimeout> | undefined;
  const armar = () => {
    if (idleT) clearTimeout(idleT);
    idleT = setTimeout(() => { motivo = `stream sin datos ${Math.round(idleMs / 1000)}s`; ac.abort(); }, idleMs);
  };
  const capT = capMs ? setTimeout(() => { motivo = `tope total ${Math.round(capMs / 1000)}s`; ac.abort(); }, capMs) : undefined;
  armar();
  try {
    const stream: any = await clienteProveedor(cfg).chat.completions.create(
      { ...cuerpoPara(cfg, params), stream: true, stream_options: { include_usage: true } },
      { ...sdkOpts, signal: ac.signal },
    );
    let content = '';
    let finish: string | null = null;
    let usage: any;
    for await (const ch of stream) {
      armar();
      const d = ch?.choices?.[0];
      if (d?.delta?.content) content += d.delta.content;
      if (d?.finish_reason) finish = d.finish_reason;
      if (ch?.usage) usage = ch.usage;
    }
    // 25-sep-2026 (caso 4305-18-LE26: flashx 330.0s = el tope, in=0 out=0 finish=null): el iterador
    // del SDK de OpenAI NO lanza al abortar, solo termina el `for await`. Sin este chequeo la
    // respuesta cortada a medias se entregaba como completa, parseJsonIA la "reparaba" y la
    // viabilidad quedaba sin Cómo ganar/Riesgos/etc. Abortado o sin finish_reason = fallo: cae
    // al siguiente modelo de la cadena.
    if (ac.signal.aborted || !finish) {
      throw Object.assign(new Error(`timeout: ${motivo || 'stream cortado sin finish_reason'}`), { code: 'ETIMEDOUT' });
    }
    return { choices: [{ message: { role: 'assistant', content }, finish_reason: finish }], usage };
  } catch (e: any) {
    // El abort del SDK llega como "Request was aborted." sin status; se re-etiqueta como timeout
    // para que esTimeoutIA lo trate igual (cero reintentos del mismo modelo, siguiente eslabón).
    if (ac.signal.aborted) throw Object.assign(new Error(`timeout: ${motivo || 'abortado'}`), { code: 'ETIMEDOUT' });
    throw e;
  } finally {
    if (idleT) clearTimeout(idleT);
    if (capT) clearTimeout(capT);
  }
}

// Kimi no manda nada mientras lee la entrada: 47 s con 137k tokens (medido el 22-dic-2026). Con los 45 s de GLM se cortaba siempre.
const KIMI_IDLE_MIN_MS = 120_000;

// Llama a UN proveedor con reintentos ante transitorios (backoff). Saldo agotado (1113) y
// errores permanentes (400/401/403) NO se reintentan: se propagan para que el caller decida.
async function intentarProveedor(cfg: ProveedorTexto, params: any, reqOpts: any, respaldo: boolean): Promise<any> {
  const { idleMs, capMs, ...sdkOpts } = reqOpts ?? {};
  const ESPERAS = [0, 2_000, 6_000]; // hasta 3 intentos por proveedor (429/503/red — errores rápidos)
  let ultimo: any;
  for (let i = 0; i < ESPERAS.length; i++) {
    if (i > 0) await sleep(ESPERAS[i]);
    try {
      const t0 = Date.now();
      const r = idleMs
        ? await completarStreaming(cfg, params, sdkOpts, cfg.kimi ? Math.max(idleMs, KIMI_IDLE_MIN_MS) : idleMs, capMs)
        : await clienteProveedor(cfg).chat.completions.create(cuerpoPara(cfg, params), reqOpts);
      logTelemetriaIA(cfg.model, Date.now() - t0, (r as any).usage, respaldo);
      if (!(r as any).model) (r as any).model = cfg.model;
      return r;
    } catch (e: any) {
      ultimo = e;
      if (esSaldoAgotadoTexto(e) || !esTransitorioIA(e)) throw e; // permanente → arriba decide
      if (esTimeoutIA(e)) throw e; // timeout: CERO reintentos, pasar directo al siguiente modelo
      console.warn(`[ia] ${cfg.model} transitorio (${String(e?.status ?? e?.code ?? e?.message).slice(0, 60)}), reintento ${i + 1}/${ESPERAS.length}...`);
    }
  }
  throw ultimo;
}

// Intenta una CADENA de respaldos en orden; devuelve el primero que responda.
//
// PRESUPUESTO DE TIEMPO (deadlineMs): con una escalera de 4-5 modelos y 240s de timeout cada uno,
// el peor caso son ~20 minutos colgado — más de lo que aguanta cualquier request o cron que llame
// a esto. Con `deadlineMs`, cada eslabón recibe el MENOR entre su timeout normal y lo que queda
// del presupuesto, y la cadena corta apenas se agota (mejor un error a tiempo que uno mucho más
// tarde). Sin `deadlineMs` el comportamiento es el de siempre.
//
// timeoutMsOtroProveedor (20-ago-2026, medido en vivo con 2422-144-LE26): cuando el PRIMARIO ya
// se agotó (240s) y los respaldos son OTRO MODELO DEL MISMO PROVEEDOR (misma cuenta Z.AI), darles
// otros 240s completos cada uno es apostar a que un hermano del mismo modelo que ya no respondió
// vaya a responder — si Z.AI está saturado o caído, no lo hace, y esos 240s×N solo le quitan
// presupuesto al ÚLTIMO eslabón (DeepSeek, un proveedor de verdad distinto, con más chance real
// de estar arriba). Por eso los eslabones DEL MISMO proveedor que el activo usan un timeout más
// corto (`reqOpts.timeout`, pensado para respaldos GLM normales); el primer eslabón de OTRO
// proveedor (keyEnv distinto — típicamente DeepSeek) usa el presupuesto COMPLETO que quede, sin
// acortar: es la última apuesta y merece el margen entero.
// 31-ago-2026 (caso real 2408-165-LE26 y 1079650-68-LE26): el usuario vio
// "GLM no respondió: 402 Insufficient Balance" y concluyó que TODAS las versiones de GLM estaban
// caídas. No era eso: los 4 modelos GLM respondían 200 con saldo intacto — el 402 era de DeepSeek,
// el ÚLTIMO eslabón de la cadena, cuya cuenta sí estaba sin saldo. Como esta función lanzaba
// SOLO el error del último eslabón (`ultimo`), el motivo real por el que cayeron los 4 GLM de
// arriba (timeout, 429, JSON roto...) se perdía por completo y el único síntoma visible apuntaba
// al proveedor equivocado. Ahora se acumula el motivo de CADA eslabón y se lanza un error
// agregado que los nombra a todos, en orden.
function motivoBreve(e: any): string {
  const st = Number(e?.status ?? 0);
  if (esTimeoutIA(e)) return 'timeout';
  const txt = String(e?.error?.message ?? e?.message ?? e).replace(/\s+/g, ' ').slice(0, 70);
  return st ? `${st} ${txt}` : txt;
}

async function intentarCadena(chain: ProveedorTexto[], params: any, reqOpts: any, finLimite?: number, keyEnvActivo?: string, motivosPrevios: string[] = []): Promise<any> {
  let ultimo: any;
  const motivos: string[] = [...motivosPrevios];
  for (const cfg of chain) {
    let opts = reqOpts;
    if (finLimite) {
      const queda = finLimite - Date.now();
      if (queda <= 15_000) {
        console.warn(`[ia] presupuesto de tiempo agotado — no se alcanza a probar ${chain.slice(chain.indexOf(cfg)).map(c => c.model).join(' → ')}.`);
        break;
      }
      const esOtroProveedor = keyEnvActivo != null && cfg.keyEnv !== keyEnvActivo;
      const propio = reqOpts?.timeout ?? queda;
      opts = { ...(reqOpts || {}), timeout: esOtroProveedor ? queda : Math.min(propio, queda) };
      if (reqOpts?.idleMs) opts.capMs = Math.min(reqOpts.capMs ?? queda, queda);
    }
    try { return await intentarProveedor(cfg, params, opts, true); }
    catch (e: any) {
      ultimo = e;
      motivos.push(`${cfg.model}: ${motivoBreve(e)}`);
      console.warn(`[ia] respaldo ${cfg.model} falló (${String(e?.status ?? e?.message ?? e).slice(0, 60)})${chain.indexOf(cfg) < chain.length - 1 ? ', siguiente...' : ''}`);
    }
  }
  // El agregado es lo que ve el usuario y lo que queda en viabilidad_jobs.error: nombra cada
  // eslabón con su motivo, para no volver a culpar al proveedor equivocado. `cause` conserva el
  // error original del último eslabón para quien necesite inspeccionarlo (status, code, etc.).
  const detalle = motivos.length ? motivos.join(' | ') : 'cadena de respaldo agotada sin respuesta';
  throw Object.assign(new Error(detalle), { cause: ultimo, status: ultimo?.status, cadenaMotivos: motivos });
}

// opts.modeloPreferido: fuerza un modelo GLM específico como PRINCIPAL de esta llamada (misma
// cuenta Z.AI), en vez del proveedor activo global (cfgTexto()). Uso: el Agente Técnico del
// Auditor Técnico quiere glm-5.2 (mejor salida estructurada) SOLO para sus propias llamadas, sin
// convertirlo en el modelo de todo el sistema. La cadena de respaldo se arma igual a partir de
// ese modelo (cfgTextoRespaldos ya excluye duplicados), así que no se pierde ni reintentos ni
// telemetría ni circuit breaker. No afecta a ningún caller existente (todos omiten esta opción).
//
// opts.timeoutMsPrimario (13-ago-2026, pedido del usuario tras medir en vivo): el modelo
// PRINCIPAL (ej. glm-4.7-flashx, pensado para ser el rápido/barato) puede tener un margen más
// corto que la cadena de respaldo — si de verdad es rápido, responde bien dentro de eso (casos
// reales medidos: 4-93s); si no responde, mejor pasar pronto al respaldo que esperar el mismo
// margen generoso que se le da a los modelos de última instancia. Si no se pasa, usa opts.timeoutMs
// para el principal también (comportamiento previo, sin cambios para callers que no lo usan).
//
// opts.proveedorPreferido (07-sep-2026): a diferencia de modeloPreferido (que SOLO cambia el
// modelo dentro de la cuenta Z.AI), esto fuerza un PROVEEDOR completo distinto — baseURL, key y
// modelo — de PROVEEDORES_TEXTO (hoy solo tiene sentido con 'kimi'). Uso: el Auditor Técnico pide
// Kimi K3 puntualmente para comparar una ficha técnica, sin tocar IA_TEXT_PROVIDER global. Si la
// key de ese proveedor no está configurada, cae de inmediato a la cadena normal (cfgTexto())
// para no romper el caller — mejor GLM que un error de "proveedor sin key" en una función que no
// lo espera. La cadena de respaldo se arma igual a partir de ese proveedor (cfgTextoRespaldos ya
// sabe deduplicar contra el activo), así que un fallo de Kimi cae a DeepSeek/GLM en vez de morir.
// FICHAS Y COTIZACIONES (4-dic-2026, pedido del dueño: con saldo recargado, Kimi vuelve al frente): Kimi primero y, si falla,
// UN solo respaldo GLM-5.2 (nada de DeepSeek ni Gemini). Los dos intentos caben en los 300 s de una petición.
export const KIMI_CON_RESPALDO_GLM = { proveedorPreferido: 'kimi', respaldoUnico: 'zai_glm52', timeoutMsPrimario: 180_000, timeoutMs: 100_000 };

// CADENA DE LA VIABILIDAD (25-nov-2026, pedido del dueño): todos los GLM de la más barata a la más cara SIN glm-5.2,
// después Kimi y al final Gemini. DeepSeek NO entra. Se activa con opts.cadenaViabilidad. `add` descarta el activo y repetidos.
// Orden por precio (entrada/salida por 1M): flashx 0,07/0,40 → air 0,20/1,10 → glm-4.7 0,60/2,20 → glm-5 1,40/4,40.
// 10-dic-2026 (pedido del dueño): glm-5 queda como último GLM, fijo (no depende de las variables de entorno).
// glm-4.5-air no admite bases grandes (400 código 1261 «Prompt exceeds max length», medido el 10-dic-2026 con ~106k tokens
// de entrada y 32k de salida): con prompts así se salta. El corte va en caracteres, ~3,7 por token.
const MAX_CHARS_GLM_AIR = 320_000;
export function cfgViabilidadRespaldos(activo: ProveedorTexto, chars = 0): ProveedorTexto[] {
  const chain: ProveedorTexto[] = [];
  const add = (cfg?: ProveedorTexto) => {
    if (!cfg || !process.env[cfg.keyEnv]) return;
    if (cfg.model === 'glm-4.5-air' && chars > MAX_CHARS_GLM_AIR) return;
    if (cfg.keyEnv === activo.keyEnv && cfg.model === activo.model) return;
    if (chain.some((c) => c.keyEnv === cfg.keyEnv && c.model === cfg.model)) return;
    chain.push(cfg);
  };
  if (activo.keyEnv === 'KIMI_API_KEY') add(PROVEEDORES_TEXTO.kimi); // 22-dic-2026: si parte Kimi K2.6, K3 va segundo, antes de los GLM
  add(PROVEEDORES_TEXTO.zai); add(PROVEEDORES_TEXTO.zai_alt2); add(PROVEEDORES_TEXTO.zai_alt); add(PROVEEDORES_TEXTO.zai_glm5);
  add(PROVEEDORES_TEXTO.kimi);
  if (geminiTextoHabilitado()) add(PROVEEDORES_TEXTO.gemini);
  return chain;
}

// Quién parte en TODA la viabilidad (24-dic-2026, pedido del dueño: «dejamos el glm con la viabilidad como lo teníamos antes y los
// respaldos»): GLM de la más barata a la más cara → Kimi → Gemini (cfgViabilidadRespaldos). Reemplaza «Kimi primero» del 22-dic;
// VIABILIDAD_PROVEEDOR=kimi_rapido vuelve a eso. El OCR no pasa por aquí: sigue en GLM-OCR.
export const PROVEEDOR_VIABILIDAD = process.env.VIABILIDAD_PROVEEDOR?.trim() || 'zai';
export const MODELO_VIABILIDAD = (PROVEEDORES_TEXTO[PROVEEDOR_VIABILIDAD] ?? PROVEEDORES_TEXTO.zai).model;
export const IA_VIABILIDAD = { proveedorPreferido: PROVEEDOR_VIABILIDAD, cadenaViabilidad: true };

export async function crearChatIA(params: any, opts: { timeoutMs?: number; timeoutMsPrimario?: number; sinRespaldo?: boolean; soloGlm?: boolean; cadenaViabilidad?: boolean;modeloPreferido?: string; proveedorPreferido?: string; deepSeekUltimoRecurso?: boolean; geminiUltimoRecurso?: boolean; deadlineMs?: number; streamIdleMs?: number; streamCapMsPrimario?: number; streamCapMs?: number; respaldoUnico?: string } = {}) {
  // Multiempresa: una empresa-cliente que ya gastó su tope mensual de IA no sigue gastando (Grupo ICA no tiene tope).
  await (await import('@/app/lib/medidor-cliente')).verificarTopeIA();
  const proveedorForzado = opts.proveedorPreferido ? PROVEEDORES_TEXTO[opts.proveedorPreferido] : undefined;
  const activo = proveedorForzado && process.env[proveedorForzado.keyEnv]
    ? proveedorForzado
    : opts.modeloPreferido ? { ...PROVEEDORES_TEXTO.zai, model: opts.modeloPreferido } : cfgTexto();
  const dbg = process.env.VIABILIDAD_DEBUG === '1';
  const timeoutPrimario = opts.timeoutMsPrimario ?? opts.timeoutMs;
  // opts.streamIdleMs: la llamada va en streaming y se corta por INACTIVIDAD (ver completarStreaming);
  // `timeout` pasa a cubrir solo la espera de las cabeceras HTTP. streamCapMsPrimario/streamCapMs
  // son los topes TOTALES por eslabón (primario / respaldos).
  const idle = opts.streamIdleMs ? { idleMs: opts.streamIdleMs } : {};
  const reqOptsPrimario = (timeoutPrimario || opts.streamIdleMs)
    ? { ...(timeoutPrimario ? { timeout: timeoutPrimario } : {}), ...idle, ...(opts.streamCapMsPrimario ? { capMs: opts.streamCapMsPrimario } : {}) }
    : undefined;
  const reqOpts = (opts.timeoutMs || opts.streamIdleMs)
    ? { ...(opts.timeoutMs ? { timeout: opts.timeoutMs } : {}), ...idle, ...(opts.streamCapMs ? { capMs: opts.streamCapMs } : {}) }
    : undefined;
  // IA_SIN_RESPALDO=1 → fuerza usar SOLO el proveedor activo (sin caer a la cadena). Útil para
  // medir/garantizar que TODO corra en un único modelo.
  const sinRespaldoGlobal = process.env.IA_SIN_RESPALDO === '1';
  let respaldos = (opts.sinRespaldo || sinRespaldoGlobal) ? [] : cfgTextoRespaldos(activo);
  // opts.soloGlm: excluye DeepSeek/Gemini de la cadena — solo se cae a OTRO modelo GLM (zai_alt).
  // Usado por la viabilidad (llamarGlmJSON): el usuario quiere DeepSeek reservado EXCLUSIVAMENTE
  // para el chatbot de documentos, nunca para el análisis de viabilidad.
  if (opts.soloGlm) {
    const glm = respaldos.filter((r) => r.keyEnv === 'ZAI_API_KEY');
    // opts.deepSeekUltimoRecurso (20-ago-2026, pedido explícito del usuario tras quedarse sin
    // análisis en 2422-144-LE26: "si fallan todos que lo termine deepseek v4 flash"): DeepSeek
    // vuelve a la cadena de la viabilidad, pero SOLO como último eslabón, después de que TODOS
    // los GLM se hayan agotado. Sigue sin competirle a GLM: no se llega ahí si alguno responde.
    const ds = PROVEEDORES_TEXTO.deepseek;
    respaldos = (opts.deepSeekUltimoRecurso && process.env[ds.keyEnv]) ? [...glm, ds] : glm;
    // opts.geminiUltimoRecurso (31-ago-2026, pedido del usuario): DESPUÉS de DeepSeek, un
    // proveedor más —y de otra empresa— antes de darse por vencido. Motivo concreto: DeepSeek
    // quedó sin saldo (402) y, siendo el último eslabón, la viabilidad murió ahí aunque el
    // problema no fuera de GLM. Con Gemini detrás, que un proveedor se quede sin crédito ya no
    // deja la corrida sin informe. `soloGlm` sigue significando lo que decía: GLM manda y nadie
    // le compite — a estos dos solo se llega con la escalera GLM entera agotada.
    if (opts.geminiUltimoRecurso && geminiTextoHabilitado()) respaldos = [...respaldos, PROVEEDORES_TEXTO.gemini];
  }

  if (opts.cadenaViabilidad && !(opts.sinRespaldo || sinRespaldoGlobal)) respaldos = cfgViabilidadRespaldos(activo, JSON.stringify(params?.messages ?? '').length);

  // opts.respaldoUnico: la cadena queda en ese solo proveedor de PROVEEDORES_TEXTO (sin DeepSeek/Gemini automáticos).
  if (opts.respaldoUnico && !(opts.sinRespaldo || sinRespaldoGlobal)) {
    respaldos = [PROVEEDORES_TEXTO[opts.respaldoUnico]].filter((c) => c && process.env[c.keyEnv]);
  }

  // Breaker: si el principal ya se declaró sin saldo y hay cadena, vamos directo al respaldo. El corte es de la cuenta
  // Z.AI: no debe saltarse un principal de otro proveedor (DeepSeek, Kimi).
  const finLimite = opts.deadlineMs ? Date.now() + opts.deadlineMs : undefined;
  if (cortadaPorSaldo('texto') && activo.keyEnv === 'ZAI_API_KEY' && respaldos.length)return intentarCadena(respaldos, params, reqOpts, finLimite, activo.keyEnv, [`${activo.model}: sin saldo (breaker)`]);

  try {
    if (dbg) console.log(`[ia-dbg] chat PRINCIPAL → ${activo.model} (${activo.baseURL})${timeoutPrimario ? ` timeout=${timeoutPrimario}ms` : ''}`);
    return await intentarProveedor(activo, params, reqOptsPrimario, false);
  } catch (e: any) {
    // Saldo agotado (1113) → no insistir con el principal por unos minutos; después se vuelve a probar solo.
    if (esSaldoAgotadoTexto(e) && activo.keyEnv === 'ZAI_API_KEY') {
      marcarSinSaldo('texto');
      console.warn(`[ia] ⛔ ${activo.model} SIN SALDO (code 1113) → se usa el respaldo y en 5 minutos se vuelve a probar. Recarga en https://z.ai.`);
    }
    if (respaldos.length) {
      console.warn(`[ia] ${activo.model} falló (${String(e?.status ?? e?.message ?? e).slice(0, 80)}), respaldo → ${respaldos.map((r) => r.model).join(' → ')}`);
      return intentarCadena(respaldos, params, reqOpts, finLimite, activo.keyEnv, [`${activo.model}: ${motivoBreve(e)}`]); // cada respaldo también reintenta transitorios
    }
    throw e;
  }
}

const MODELO = MODELO_TEXTO;

// ─── Dos modelos Gemini distintos: OCR (leer documentos) vs ANÁLISIS (razonar) ──────
// El ANÁLISIS usa GEMINI_MODEL (gemini-2.5-flash). El OCR usa GEMINI_OCR_MODEL, más barato
// (gemini-2.5-flash-lite por defecto). Separarlos AHORRA tokens y reparte el tráfico en dos
// cuotas distintas → menos 429/503 cuando Gemini está saturado.
// modelosOCR() antepone el económico y deja respaldos por saturación (se alternan en los
// reintentos de cada función de OCR): si el 1º se cae por tráfico, el 2º lo cubre.
const GEMINI_OCR_MODEL = modeloGeminiSeguro(process.env.GEMINI_OCR_MODEL, 'gemini-2.5-flash-lite');
function modelosOCR(): string[] {
  const respaldo = GEMINI_OCR_MODEL.includes('lite') ? 'gemini-2.5-flash' : 'gemini-flash-latest';
  return [GEMINI_OCR_MODEL, respaldo, GEMINI_OCR_MODEL, 'gemini-flash-latest'];
}

// ─── Gemini Vision OCR (PDFs escaneados) ─────────────────────────────────────
// Usa la API nativa de Gemini para leer PDFs con imágenes escaneadas.
// Solo se llama cuando pdf-parse no puede extraer texto suficiente.
export async function extraerTextoConGeminiVision(buffer: Buffer): Promise<string> {
  if (!geminiHabilitado()) throw new Error('Gemini retirado (GEMINI_HABILITADO≠1) — usar GLM-OCR/Tesseract');
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY no configurada para OCR');

  const base64 = buffer.toString('base64');
  const reqBody = JSON.stringify({
    contents: [{
      parts: [
        { text: 'Extrae TODO el texto de este documento PDF tal como aparece. Incluye tablas con sus valores, listas numeradas, porcentajes y montos. No omitas nada. Devuelve solo el texto, sin comentarios.' },
        { inlineData: { mimeType: 'application/pdf', data: base64 } },
      ],
    }],
    // thinkingBudget: 0 → sin tokens de "thinking" (el OCR no razona, solo transcribe): ahorra.
    generationConfig: { temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
  });

  // Reintentos con backoff. En el plan de PAGO, 429 = límite por minuto (transitorio,
  // reintentar ayuda) y 503 = sobrecarga temporal del modelo. Ambos se reintentan con
  // espera creciente; los errores permanentes (400/401/403) fallan de inmediato.
  // Alternamos de modelo: gemini-2.5-flash se satura seguido (503 high-demand); el alias
  // multimodal gemini-flash-latest es más estable y también lee PDF/imágenes.
  const ESPERAS = [0, 6_000, 15_000, 30_000]; // 4 intentos
  const MODELOS = modelosOCR();               // OCR económico + respaldos por saturación
  let ultimoErr = '';
  for (let intento = 0; intento < ESPERAS.length; intento++) {
    if (intento > 0) await sleep(ESPERAS[intento]);
    const modelo = MODELOS[intento] || 'gemini-flash-latest';

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: reqBody,
        signal: AbortSignal.timeout(180_000),
      }
    );

    if (res.ok) {
      const data = await res.json();
      const texto = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      console.log(`[gemini-vision] OCR completado: ${texto.length} chars (intento ${intento})`);
      return texto;
    }

    const errBody = await res.text().catch(() => '');
    ultimoErr = `${modelo} ${res.status}: ${errBody.slice(0, 200)}`;
    if (res.status === 429 || res.status === 503) {
      console.warn(`[gemini-vision] ${modelo} ${res.status} transitorio, reintentando (${intento + 1}/${ESPERAS.length})...`);
      continue;
    }
    throw new Error(`Gemini Vision ${res.status}: ${errBody.slice(0, 300)}`);
  }

  throw new Error(`Gemini Vision no respondió tras reintentos. Último error: ${ultimoErr}`);
}
const sleep  = (ms: number) => new Promise(r => setTimeout(r, ms));

// ─── OCR de PDF vía Gemini File API (troceado por páginas) ───────────────────────
// Sube el PDF a la File API de Gemini y le pide transcribir TODO el texto con
// marcadores [[PÁGINA N]]. A diferencia del OCR por bloques (OCR.space, tope 45 págs,
// frágil ante cuota), lo lee un modelo de VISIÓN — mejor calidad en tablas de criterios,
// multas y caracteres especiales.
//
// CLAVE (medido 2026-06-30): pedir la transcripción de un escaneado GRANDE (37 págs) en
// UNA sola llamada NO termina dentro del timeout (>300s: el modelo genera demasiada
// salida de golpe). Y un bloque de 10 págs dispara el filtro RECITATION de Gemini
// (finishReason=RECITATION, 0 chars) cuando el texto es boilerplate legal muy verbatim.
// Medido: bloques de ≤4 págs completan en <90s y NO disparan RECITATION; la página suelta
// SIEMPRE funciona. Solución: trocear en bloques de FILEAPI_CHUNK_PAGINAS y transcribirlos
// en PARALELO acotado (FILEAPI_CONCURRENCIA), numerando las páginas de forma ABSOLUTA
// para que las citas [[PÁGINA N]] del informe sigan siendo correctas. Si un bloque multipágina vuelve
// vacío (RECITATION o saturación), se REINTENTA página por página (fiable). Así Gemini lee
// el documento entero al 100%, sin caer a OCR.space.
// Devuelve '' si no logra transcribir nada (el llamador cae al OCR por bloques).

const FILEAPI_CHUNK_PAGINAS = 4; // págs por llamada: <90s y sin RECITATION (medido)
const FILEAPI_CONCURRENCIA  = 3; // bloques en paralelo: reduce el tiempo total ~3x

export async function extraerTextoPdfConGeminiFileAPI(buffer: Buffer): Promise<string> {
  if (!geminiHabilitado()) throw new Error('Gemini retirado (GEMINI_HABILITADO≠1) — usar GLM-OCR/Tesseract');
  // ¿Cuántas páginas tiene? Si no se puede leer el conteo, una sola llamada con el doc completo.
  let totalPaginas = 0;
  try {
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    totalPaginas = doc.getPageCount();
  } catch { /* conteo desconocido → tratamos como documento único */ }

  if (totalPaginas === 0) return transcribirPdfFileAPI(buffer, 1);

  const { PDFDocument } = await import('pdf-lib');
  const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
  // Sub-PDF con un conjunto de índices de página (0-based).
  const subBufDe = async (indices: number[]): Promise<Buffer> => {
    const sub = await PDFDocument.create();
    const copiadas = await sub.copyPages(src, indices);
    copiadas.forEach(pg => sub.addPage(pg));
    return Buffer.from(await sub.save());
  };

  // Bloques de páginas a transcribir (cada uno es independiente).
  const bloques: number[][] = [];
  for (let inicio = 0; inicio < totalPaginas; inicio += FILEAPI_CHUNK_PAGINAS) {
    const indices: number[] = [];
    for (let p = inicio; p < Math.min(inicio + FILEAPI_CHUNK_PAGINAS, totalPaginas); p++) indices.push(p);
    bloques.push(indices);
  }

  // Procesa un bloque: transcripción normal; si vuelve vacío (RECITATION/saturación),
  // reintento página por página (fiable, secuencial dentro del bloque).
  const procesarBloque = async (indices: number[]): Promise<string> => {
    const inicio = indices[0];
    let t = '';
    try {
      t = await transcribirPdfFileAPI(await subBufDe(indices), inicio + 1);
    } catch (e) {
      console.warn(`[gemini-fileapi] bloque págs ${inicio + 1}-${inicio + indices.length} error:`, e instanceof Error ? e.message : e);
    }
    if ((!t || !t.trim()) && indices.length > 1) {
      console.warn(`[gemini-fileapi] bloque págs ${inicio + 1}-${inicio + indices.length} vacío (posible RECITATION) → reintento página por página`);
      const sueltas: string[] = [];
      for (const pi of indices) {
        try {
          const tp = await transcribirPdfFileAPI(await subBufDe([pi]), pi + 1);
          if (tp && tp.trim()) sueltas.push(tp.trim());
        } catch (e) {
          console.warn(`[gemini-fileapi] pág ${pi + 1} falló:`, e instanceof Error ? e.message : e);
        }
      }
      t = sueltas.join('\n\n');
    }
    console.log(`[gemini-fileapi] bloque págs ${inicio + 1}-${inicio + indices.length}: ${t.length} chars`);
    return t.trim();
  };

  // Bloques en PARALELO con concurrencia acotada: secuencial puro tardaba >15 min en
  // escaneados de 30+ páginas. Con 3 a la vez el muro cae a ~1/3 sin gatillar el
  // rate-limit (los reintentos con backoff de transcribirPdfFileAPI absorben algún 429).
  // El orden de las páginas se preserva: cada bloque escribe en su propio índice.
  const resultados = new Array<string>(bloques.length).fill('');
  let cursor = 0;
  const worker = async () => {
    while (cursor < bloques.length) {
      const i = cursor++;
      resultados[i] = await procesarBloque(bloques[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(FILEAPI_CONCURRENCIA, bloques.length) }, worker));

  return resultados.filter(Boolean).join('\n\n');
}

// Sube UN buffer PDF a la File API y transcribe su texto. `startPageAbs` = número de
// página del documento ORIGINAL al que corresponde la primera página de este buffer, para
// que los marcadores [[PÁGINA N]] lleven la numeración absoluta correcta.
async function transcribirPdfFileAPI(buffer: Buffer, startPageAbs: number): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY no configurada para OCR');
  const BASE = 'https://generativelanguage.googleapis.com';

  // 1) Subida resumable a la File API.
  const start = await fetch(`${BASE}/upload/v1beta/files?key=${apiKey}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(buffer.length),
      'X-Goog-Upload-Header-Content-Type': 'application/pdf',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'doc' } }),
    signal: AbortSignal.timeout(120_000),
  });
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new Error(`File API start ${start.status}: ${(await start.text().catch(() => '')).slice(0, 150)}`);

  const up = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Command': 'upload, finalize', 'X-Goog-Upload-Offset': '0', 'Content-Type': 'application/pdf' },
    body: buffer as any,
    signal: AbortSignal.timeout(180_000),
  });
  let file = (await up.json())?.file;
  if (!file?.name) throw new Error('File API: subida sin nombre de archivo');

  try {
    // 2) Esperar a que el archivo quede ACTIVE (Gemini lo procesa unos segundos).
    for (let i = 0; i < 30 && file.state !== 'ACTIVE'; i++) {
      await sleep(2_000);
      file = await fetch(`${BASE}/v1beta/${file.name}?key=${apiKey}`).then(r => r.json()).catch(() => file);
      if (file.state === 'FAILED') throw new Error('File API: procesamiento FAILED');
    }
    if (file.state !== 'ACTIVE') throw new Error(`File API: archivo no quedó ACTIVE (estado=${file.state})`);

    // 3) Transcripción con marcadores de página ABSOLUTOS, alternando modelos ante 503.
    const instruccion =
      `Transcribe TODO el texto de este PDF escaneado, página por página y en orden. ` +
      `La PRIMERA página de este PDF corresponde a la página ${startPageAbs} del documento original: ` +
      `antepón a esa página, en su propia línea, el marcador exacto [[PÁGINA ${startPageAbs}]]; ` +
      `a la siguiente [[PÁGINA ${startPageAbs + 1}]], y así sucesivamente (un marcador por página, numeración correlativa desde ${startPageAbs}). ` +
      `Incluye tablas con sus valores, criterios de evaluación y ponderaciones, multas, garantías, plazos, montos, requisitos y listas. ` +
      `No resumas ni omitas nada. Devuelve solo el texto transcrito.`;
    const body = JSON.stringify({
      contents: [{ parts: [
        { text: instruccion },
        { fileData: { mimeType: 'application/pdf', fileUri: file.uri } },
      ] }],
      generationConfig: { temperature: 0, maxOutputTokens: 60_000, thinkingConfig: { thinkingBudget: 0 } },
    });
    const ESPERAS = [0, 6_000, 15_000, 30_000];
    const MODELOS = modelosOCR(); // OCR económico + respaldos por saturación
    let ultimoErr = '';
    for (let intento = 0; intento < ESPERAS.length; intento++) {
      if (intento > 0) await sleep(ESPERAS[intento]);
      const modelo = MODELOS[intento] || 'gemini-flash-latest';
      const t0 = Date.now();
      const res = await fetch(`${BASE}/v1beta/models/${modelo}:generateContent?key=${apiKey}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(180_000) });
      if (res.ok) {
        const data = await res.json();
        const texto = String(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
        // Multiempresa: el OCR de respaldo con Gemini también queda medido en ia_uso (módulo «ocr»); solo se mide, no se topa (ver zai-ocr.ts).
        {
          const um = data.usageMetadata ?? {};
          const inTok = Number(um.promptTokenCount ?? 0), outTok = Number(um.candidatesTokenCount ?? 0) + Number(um.thoughtsTokenCount ?? 0);
          const { precIn, precOut } = tarifaModelo(modelo);
          registrarUsoIA({ modelo, respaldo: true, tokensIn: inTok, tokensOut: outTok, costoUSD: (inTok / 1e6) * precIn + (outTok / 1e6) * precOut, ms: Date.now() - t0, etiqueta: 'ocr.gemini' });
        }
        console.log(`[gemini-fileapi] transcrito desde pág ${startPageAbs}: ${texto.length} chars (${modelo})`);
        return texto;
      }
      ultimoErr = `${modelo} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 150)}`;
      if (res.status !== 429 && res.status !== 503) break;
      console.warn(`[gemini-fileapi] ${modelo} ${res.status} transitorio, reintento ${intento + 1}/${ESPERAS.length}...`);
    }
    throw new Error(`Gemini File API saturado: ${ultimoErr}`);
  } finally {
    // 4) Limpieza: borrar el archivo subido (no se cobra almacenamiento, pero higiene).
    fetch(`${BASE}/v1beta/${file.name}?key=${apiKey}`, { method: 'DELETE' }).catch(() => {});
  }
}

// ─── Llamada con reintentos (solo para 429 transitorio) ───────────────────────
async function llamarGemini(systemPrompt: string, userPrompt: string, maxTokens = 12_000): Promise<string> {
  const errores: string[] = [];

  for (let intento = 0; intento < 4; intento++) {
    if (intento > 0) {
      // Esperar que se resetee el rate-limit: 30s, 60s, 90s
      const espera = intento * 30_000;
      console.log(`[gemini] Intento ${intento} — esperando ${espera / 1000}s por rate-limit...`);
      await sleep(espera);
    }

    try {
      console.log(`[gemini] Llamando ${MODELO} (intento ${intento})...`);

      const completion = await crearChatIA({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user',   content: userPrompt   },
        ],
        temperature: 0.1,
        stream: false,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
      }, { ...IA_VIABILIDAD, timeoutMs: 180_000 });

      const texto = completion.choices[0]?.message?.content ?? '';
      const razon = completion.choices[0]?.finish_reason;
      if (!texto.trim()) throw new Error('Respuesta vacía');

      if (razon === 'length') {
        console.warn(`[ia] Respuesta truncada (length). Intentando reparar JSON...`);
      }
      // BLINDAJE: valida que el JSON parsea AQUÍ dentro. Si el modelo devolvió 200 pero JSON
      // inservible (vacío/roto/RECITATION, típico bajo carga), lo tratamos como transitorio y
      // REINTENTAMOS en vez de devolver basura que reventaría afuera sin reintento.
      if (!parseJsonIA(texto)) throw new Error('JSON inválido (respuesta 200 no parseable)');
      console.log(`[ia] OK (intento ${intento}) — ${texto.length} chars, finish_reason: ${razon}`);
      return texto;

    } catch (err: any) {
      const status = err?.status ?? 0;
      const msg    = String(err?.message ?? err);
      errores.push(`[${intento}] ${status}: ${msg.slice(0, 100)}`);
      console.warn(`[gemini] Error intento ${intento}:`, msg.slice(0, 200));

      // Errores permanentes: no reintentar
      if (status === 400) break; // Bad request — problema en el formato
      if (status === 401) throw new Error('API key de Gemini inválida o expirada. Genera una nueva en aistudio.google.com y actualiza GEMINI_API_KEY en .env.local');
      if (status === 403) throw new Error('Proyecto de Google AI denegado (PERMISSION_DENIED). Crea un nuevo proyecto en aistudio.google.com, genera una nueva API key y actualiza GEMINI_API_KEY en .env.local');
      if (status === 404) break; // Modelo no encontrado

      // Transitorios: reintentar con backoff
      const esTransitorio = status === 429 || status === 503 || status === 0
        || msg.includes('timeout') || msg.includes('ETIMEDOUT');
      if (!esTransitorio) break;
    }
  }

  throw new Error(`Gemini no respondió tras 4 intentos:\n${errores.join('\n')}`);
}

// ─── Extraer JSON robusto (delegado a json-ia.ts) ─────────────────────────────
function extraerJSON(respuesta: string): AnalisisIALicitacion {
  // Parser tolerante compartido: sanea caracteres de control ilegales y repara truncado.
  const parsed = parseJsonIA<AnalisisIALicitacion>(respuesta);
  if (parsed) return parsed;
  console.error('[ia] No se pudo parsear JSON. Primeros 500 chars:', respuesta.slice(0, 500));
  throw new Error('No se encontró JSON válido en la respuesta');
}

// ─── Truncado inteligente por tipo de documento ───────────────────────────────
// 40k chars ≈ 10k tokens. Gemini 2.5 Flash sin thinking responde en ~20-40s.
const MAX_CHARS_TOTAL    = 85_000;
const MAX_CHARS_BASES    = 48_000; // BASES y resoluciones: aquí viven criterios, modalidad y presupuesto
const MAX_CHARS_TECNICAS = 28_000; // Especificaciones técnicas / itemizado
const MAX_CHARS_OTROS    =  4_000; // Anexos de oferente / formularios (solo si no hay bases)

// Palabras clave que indican secciones críticas de evaluación
const SECCIONES_CRITICAS = [
  'criterios de evaluaci',
  'tabla de evaluaci',
  'puntaje',
  'ponderaci',
  'factor de evaluaci',
  'oferta econ',
  'precio oferta',
  'precio unitario',
  'especificaci',
  'item',
  'ítem',
  'requerimiento',
  'cronograma',
  'plazos',
  'presupuesto',
  'monto m',
  'garantia',
  'garantía',
];

// Clasifica el tipo de documento para asignar límite de chars
function clasificarDocumento(nombre: string): 'bases' | 'tecnicas' | 'otros' {
  const n = nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (
    n.includes('bases') || n.includes('resolucion') || n.includes('res_') ||
    n.includes('res exenta') || n.includes('bases_admin') || n.includes('licitacion') ||
    n.includes('convenio') || n.includes('contrato')
  ) return 'bases';
  if (
    n.includes('tecnica') || n.includes('especif') || n.includes('itemizado') ||
    n.includes('anexo_5') || n.includes('anexo 5') || n.includes('terminos') ||
    n.includes('requerimientos') || n.includes('oferta_econ') || n.includes('oferta econ')
  ) return 'tecnicas';
  return 'otros';
}

// Extrae secciones críticas del texto (criterios, ítems, presupuesto)
// Retorna el texto reorganizado con las secciones más importantes al inicio.
function extraerSeccionesCriticas(texto: string, limiteChars: number): string {
  if (texto.length <= limiteChars) return texto;

  // Dividir en párrafos o bloques de ~300 chars
  const bloques = texto.split(/\n\n+|\n(?=[A-Z0-9])/);
  const criticos: string[] = [];
  const normales: string[]  = [];

  const textoNorm = texto.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  for (const bloque of bloques) {
    const b = bloque.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const esCritico = SECCIONES_CRITICAS.some(kw => b.includes(kw));
    if (esCritico) criticos.push(bloque);
    else normales.push(bloque);
  }

  // Construir: primeras 8k chars del doc (cabecera/objeto) + secciones críticas + resto
  const cabecera = texto.slice(0, 8_000);
  const cuerpo = [
    ...criticos.filter(b => !cabecera.includes(b.slice(0, 50))),
    ...normales.filter(b => !cabecera.includes(b.slice(0, 50))),
  ].join('\n\n');

  const combinado = cabecera + '\n\n[SECCIONES RELEVANTES]\n\n' + cuerpo;
  return combinado.length > limiteChars
    ? combinado.slice(0, limiteChars) + '\n[...truncado...]'
    : combinado;
}

// Determina si el documento es un anexo de oferente (formulario vacío → excluir)
function esAnexoOferente(nombre: string): boolean {
  const n = nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return (
    (n.includes('declaracion') && (n.includes('jurada') || n.includes('simple'))) ||
    n.includes('programa de integridad') ||
    n.includes('identificacion_proveedor') ||
    n.includes('identificacion proveedor') ||
    (n.includes('anexo_1') && !n.includes('tecnic')) ||
    (n.includes('anexo 1') && !n.includes('tecnic')) ||
    n.includes('anexo_2') || n.includes('anexo 2') ||
    n.includes('anexo_4') || n.includes('anexo 4')
  );
}

type TipoParte = 'bases' | 'tecnicas' | 'item-list' | 'otros' | 'descartable';

// Clasifica cada documento para el análisis combinando extensión, categoría Fase 1 y nombre.
// REGLA DE ORO: el Excel (anexo económico/itemizado) y los anexos técnicos/administrativos
// NUNCA se descartan — ahí viven los ítems y las especificaciones. Solo se descartan los
// formularios vacíos del oferente (identificación, declaración jurada).
function clasificarParte(nombre: string, categoria?: string | null): TipoParte {
  const n = nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const ext = (n.split('.').pop() || '');

  // Excel = lista itemizada / presupuesto → SIEMPRE valioso.
  if (ext === 'xlsx' || ext === 'xls') return 'item-list';

  const c = (categoria || '').toUpperCase();
  if (c === 'BASES_ADMINISTRATIVAS' || c === 'CRITERIOS_EVALUACION') return 'bases';
  if (c === 'BASES_TECNICAS') return 'tecnicas';
  // Ficha/solicitud del municipio: trae criterios y specs específicos.
  if (c === 'DOCUMENTOS_PROCESO') return 'bases';

  // Anexos del oferente: descartar SOLO si es un formulario vacío reconocible.
  // Si el nombre indica contenido real (técnico/económico/especificaciones), se conserva.
  if (c === 'ANEXOS_OFERENTE') {
    if (esAnexoOferente(nombre)) return 'descartable';
    if (n.includes('tecnic') || n.includes('especif') || n.includes('itemiz') || n.includes('economic')) return 'tecnicas';
    if (n.includes('administ')) return 'bases';
    return 'otros';
  }

  if (esAnexoOferente(nombre)) return 'descartable';
  // Sin categoría confiable → heurística por nombre.
  return clasificarDocumento(nombre);
}

export function truncarTextoDocumentos(
  partes: Array<{ nombre: string; texto: string; categoria?: string | null }>
): string {
  // 1. Clasificar cada documento.
  const clasificadas = partes.map(p => ({ ...p, tipo: clasificarParte(p.nombre, p.categoria) }));

  // 2. Descartar SOLO formularios vacíos del oferente.
  let utiles = clasificadas.filter(p => {
    if (p.tipo === 'descartable') {
      console.log(`[gemini] Excluido del análisis (formulario vacío del oferente): ${p.nombre}`);
      return false;
    }
    return true;
  });
  if (utiles.length === 0) utiles = clasificadas; // si se filtró todo, no quedarse sin nada

  // 3. Guarda anti-dilución: solo cuando hay MUCHOS documentos (≥9) y existen bases,
  // soltamos los 'otros' de relleno para que bases/técnicas/ítems reciban el presupuesto.
  // Con pocos documentos se conserva todo (no descartamos anexos valiosos).
  const hayBases = utiles.some(p => p.tipo === 'bases' || p.tipo === 'tecnicas');
  if (utiles.length >= 9 && hayBases) {
    const filtradas = utiles.filter(p => p.tipo !== 'otros');
    const descartados = utiles.length - filtradas.length;
    if (descartados > 0 && filtradas.length > 0) {
      console.log(`[gemini] ${descartados} documentos de relleno (OTROS) descartados por dilución (${utiles.length} docs).`);
      utiles = filtradas;
    }
  }

  // 4. Asignar presupuesto de caracteres por tipo y extraer secciones críticas.
  const presupuesto = (t: TipoParte) =>
    t === 'bases' ? MAX_CHARS_BASES
    : t === 'tecnicas' ? MAX_CHARS_TECNICAS
    : t === 'item-list' ? MAX_CHARS_TECNICAS
    : MAX_CHARS_OTROS;
  const truncadas = utiles.map(p => ({
    nombre: p.nombre,
    tipo: p.tipo,
    texto: extraerSeccionesCriticas(p.texto, presupuesto(p.tipo)),
  }));

  // 5. Ordenar: bases → técnicas → ítems → otros.
  const orden: Record<TipoParte, number> = { bases: 0, tecnicas: 1, 'item-list': 2, otros: 3, descartable: 4 };
  truncadas.sort((a, b) => orden[a.tipo] - orden[b.tipo]);

  let resultado = truncadas.map(p => `\n\n=== ${p.nombre} (${p.tipo}) ===\n\n${p.texto}`).join('');
  if (resultado.length > MAX_CHARS_TOTAL) {
    resultado = resultado.slice(0, MAX_CHARS_TOTAL) + '\n[...truncado total...]';
  }
  return resultado;
}

// ─── Análisis exhaustivo de licitación ────────────────────────────────────────
export async function analizarLicitacionConGemini(
  texto: string,
  documentoNombre: string,
  metadatos: { metodo: string; confianza: string; paginas: number },
): Promise<AnalisisIALicitacion> {

  const esMultiDoc = metadatos.metodo === 'multi-documento';
  const advertOCR  = metadatos.metodo === 'pdf-ocr'
    ? '\nNOTA: Texto extraído por OCR — puede tener errores tipográficos.\n'
    : '';

  const systemPrompt = `Eres experto en licitaciones públicas de Chile (Ley 19.886, DS 250/2004, portal Mercado Público).
Analiza los documentos y extrae datos estructurados. Responde SOLO con JSON válido, sin markdown ni texto adicional.
Usa null para campos ausentes. NUNCA inventes datos.${advertOCR}

GUÍA DE EXTRACCIÓN PARA LICITACIONES CHILENAS:

CRITERIOS DE EVALUACIÓN (campo más importante):
- Busca secciones tituladas: "CRITERIOS DE EVALUACIÓN", "FACTORES DE EVALUACIÓN", "PAUTA DE EVALUACIÓN", "PONDERACIÓN"
- Formato típico chileno: tabla con columnas "Criterio | Ponderación" o "Factor | Puntos | %"
- Ejemplo: "Precio: 40%, Técnico: 40%, Plazo: 20%" → 3 criterios con sus ponderaciones
- Los % deben sumar 100. Si usa puntos (ej: 40/100), conviértelos a porcentaje
- tipo: "economico" para precio/costo, "tecnico" para calidad/experiencia/plazo

PRESUPUESTO:
- Busca: "presupuesto disponible", "monto máximo", "precio referencial", "valor estimado"
- Puede estar en CLP, UF, UTM. Convierte UF a número puro, guarda moneda como "CLP"/"UF"

ESPECIFICACIONES TÉCNICAS / ÍTEMS:
- Busca ANEXO DE ESPECIFICACIONES, ITEMIZADO, listas numeradas con productos/servicios
- Extrae máximo 50 ítems. Incluye nombre, descripción, cantidad y unidad si están disponibles
- Si la cantidad no aparece explícitamente, deja null (no inventes)

CRONOGRAMA (dentro de resumenBasesAdmin):
- Busca tabla de "Etapas del proceso", "Calendario", "Plazos"
- Incluye: publicación, consultas, respuestas, cierre de ofertas, acto de apertura, adjudicación

GARANTÍAS:
- Busca "garantía de seriedad", "garantía de fiel cumplimiento", "boleta de garantía"
- Incluye monto o % y plazo de vigencia

MULTAS:
- Busca "multas", "penalidades", "descuentos por incumplimiento"

DOCUMENTOS A PRESENTAR:
- Lista de documentos que debe incluir la oferta`;

  const userPrompt = `${esMultiDoc
    ? `LICITACIÓN (${metadatos.paginas} documentos): ${documentoNombre}`
    : `DOCUMENTO: ${documentoNombre}`}

TEXTO DE LOS DOCUMENTOS:
${texto}

DEVUELVE EXACTAMENTE ESTE JSON (completa cada campo con lo que encuentres):
{
  "presupuesto": { "monto": null, "moneda": null },
  "plazoEjecucionDias": null,
  "plazoEntregaDias": null,
  "modalidadAdjudicacion": null,
  "tipoContrato": null,
  "lugarEntrega": null,
  "criteriosEvaluacion": [],
  "especificacionesTecnicas": [],
  "documentosAPresenter": [],
  "requisitos": { "administrativos": [], "tecnicos": [], "economicos": [], "habilitantes": [], "prohibiciones": [] },
  "garantias": [],
  "multas": [],
  "contacto": { "nombre": null, "cargo": null, "email": null, "telefono": null },
  "resumenBasesAdmin": {
    "objeto": null,
    "plazo_contrato": null,
    "modalidad_pago": null,
    "forma_pago": null,
    "garantias_exigidas": [],
    "causales_rechazo": [],
    "cronograma": [],
    "condiciones_contrato": [],
    "penalidades_resumen": null
  },
  "resumenBasesTecnicas": {
    "descripcion_general": null,
    "alcance": null,
    "entregables": [],
    "estandares_calidad": [],
    "condiciones_entrega": null,
    "requisitos_tecnicos_oferente": [],
    "lugar_ejecucion": null
  },
  "analisisExperto": {
    "resumenEjecutivo": null,
    "puntosCriticos": [],
    "oportunidades": [],
    "riesgosDetectados": [],
    "recomendaciones": [],
    "ventajasCompetitivas": [],
    "aspectosNegociables": [],
    "complejidad": "media",
    "atractivo": null
  }
}

FORMATO criteriosEvaluacion: [{"nombre":"Precio","ponderacion":40,"tipo":"economico","descripcion":"","formula":null}]
FORMATO especificacionesTecnicas (máx 50): [{"item":"1","descripcion":"Aceite Motor","cantidad":10,"unidad":"litro","requisitosMinimos":null}]
FORMATO garantias: [{"tipo":"Seriedad de la Oferta","porcentaje":null,"montoFijo":100000,"momento":"presentación","devolucion":null,"plazo":"60 días"}]
FORMATO cronograma: [{"etapa":"Publicación","fecha":"01/06/2026"}]`;

  try {
    const respuesta = await llamarGemini(systemPrompt, userPrompt);
    return extraerJSON(respuesta);
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    console.error('[gemini] Fallo definitivo:', msg);
    return { error: msg };
  }
}

// ─── Análisis + Clasificación + Juicio de viabilidad en UNA sola llamada ──────────
// OPTIMIZACIÓN DE CONSUMO (pipeline fusionado): los dos pasos que LEEN documentos
// (clasificación por preview y análisis por texto completo) se unen en una llamada, y esa
// misma llamada emite el juicio cualitativo de viabilidad (área / tipo de producto / informe).
// El scoring de los 5 criterios sigue siendo DETERMINISTA en código (viabilidad.ts): esto
// NO cambia la nota, solo elimina 2 llamadas al LLM (la de clasificación y la de juicio).
//
// Reusa el MISMO texto de análisis que la ruta clásica (misma calidad de extracción). La
// clasificación se hace sobre la lista completa de documentos (nombre + páginas + formato),
// que son las señales primarias del clasificador; los documentos cuyo texto fue truncado por
// dilución igual reciben una caja por nombre/páginas (los que importan —bases/técnicas— nunca
// se truncan). Si el bloque de clasificación o de viabilidad viene incompleto, el llamador
// degrada con seguridad (categoría por heurística / juicio recomputado por la vía clásica).
export interface DocClasificadoIA {
  archivo: string;
  caja: string;
  subtipo?: string | null;
  contiene_tecnicas_integradas?: boolean;
  contiene_anexos_integrados?: boolean;
  contiene_criterios_evaluacion?: boolean;
  confianza?: number;
  notas?: string;
}

export interface ViabilidadJuicioIA {
  area_negocio: 'FERRETERIA' | 'EQUIPAMIENTO' | 'MIXTO';
  tipo_producto: {
    categoria: string;
    descripcion: string;
    es_importable: boolean;
    especificacion_dirigida: boolean;
  };
  descripcion_producto_para_busqueda: string;
  informe: {
    resumen: string;
    ventaja_competitiva: string;
    riesgos: string[];
    alertas: string[];
    recomendacion: string;
  };
}

export interface AnalisisFusionado extends AnalisisIALicitacion {
  clasificacion?: DocClasificadoIA[];
  resumen_clasificacion?: {
    estado?: 'completo' | 'incompleto';
    criterios_ubicados?: boolean;
    criterios_deteccion?: 'lexica' | 'estructural' | 'ambas' | 'no_detectada';
  };
  viabilidad?: ViabilidadJuicioIA;
}

export async function analizarClasificarJuzgar(
  texto: string,
  documentoNombre: string,
  metadatos: { metodo: string; confianza: string; paginas: number },
  docs: Array<{ nombre: string; n_paginas: number | null; formato: string; escaneado: boolean; tiene_texto: boolean }>,
  contexto: { objeto: string; entidad: string; monto: number | null },
): Promise<AnalisisFusionado> {
  const advertOCR = metadatos.metodo === 'pdf-ocr'
    ? '\nNOTA: Texto extraído por OCR — puede tener errores tipográficos.\n'
    : '';

  const systemPrompt = `Eres experto en licitaciones públicas de Chile (Ley 19.886, DS 250/2004, portal Mercado Público).
Recibes TODOS los documentos de UNA licitación y su portada. Ejecutas TRES tareas en una sola pasada y devuelves SOLO un JSON válido (sin markdown ni texto extra). Usa null para lo ausente. NUNCA inventes datos.${advertOCR}

═══ TAREA A — EXTRACCIÓN ESTRUCTURADA ═══
CRITERIOS DE EVALUACIÓN (lo más importante):
- Secciones "CRITERIOS/FACTORES/PAUTA DE EVALUACIÓN", "PONDERACIÓN"; tablas "Criterio | Ponderación".
- Los % suman 100. Si usa puntos (ej: 40/100), conviértelos a %. tipo: "economico" para precio/costo, "tecnico" para calidad/experiencia/plazo.
PRESUPUESTO: "presupuesto disponible/máximo", "precio referencial", "valor estimado". CLP/UF/UTM (guarda moneda).
ESPECIFICACIONES/ÍTEMS: ANEXO DE ESPECIFICACIONES, ITEMIZADO, listas de productos. Máx 50. Cantidad null si no aparece.
CRONOGRAMA (en resumenBasesAdmin): etapas del proceso con fechas. GARANTÍAS: seriedad/fiel cumplimiento (monto/% y plazo). MULTAS y DOCUMENTOS A PRESENTAR.

═══ TAREA B — CLASIFICACIÓN DOCUMENTAL (6 cajas) ═══
Clasifica CADA documento de la lista en UNA caja. No descartas nada; ante duda, baja la confianza.
Señal PRIMARIA = n_paginas (más fiable que el nombre):
- n_paginas >= 10 → casi siempre BASES (articulado/legal → BASES_ADMINISTRATIVAS; listado de productos/cantidades → BASES_TECNICAS). "Resolución/Decreto/REX" con >=10 págs → contiene las bases → BASES_ADMINISTRATIVAS. Excepción: paquete de "ANEXO N°x"+firma → ANEXOS_OFERENTE aunque sea largo.
- 1–3 págs → DOCUMENTOS_PROCESO (resolución/decreto/acta cortos) o ANEXOS_OFERENTE (campos a rellenar + "firma oferente"). TDR/bases técnicas cortas → BASES_TECNICAS.
Las 6 cajas: BASES_ADMINISTRATIVAS (reglas del proceso + criterios de evaluación, casi siempre aquí), BASES_TECNICAS (especificación del producto), ANEXOS_OFERENTE (formatos en blanco del organismo, "EDITABLE", líneas para firmar), DOCUMENTOS_PROCESO (actos administrativos cortos), DOCUMENTOS_PROPIOS (documentos creados por nosotros), OTROS (confianza baja).
CRITERIOS — DOBLE ANCLA: marca contiene_criterios_evaluacion=true si (A) usa términos "criterios/factores/ponderadores/pauta/mecanismo de evaluación", O (B) hay una tabla que reparte el 100% del puntaje entre factores con % / fórmulas AUNQUE el título sea inédito. La estructura manda sobre el título. Ante duda, true.

═══ TAREA C — JUICIO DE VIABILIDAD (cualitativo, NO calcules puntajes) ═══
La empresa opera en FERRETERÍA (materiales de construcción, productos estándar con oferta local) y EQUIPAMIENTO (instrumentación, laboratorio, electrónica, maquinaria, equipos). Clasifica:
- area_negocio: FERRETERIA | EQUIPAMIENTO | MIXTO.
- tipo_producto.categoria: "generico_importable" | "generico_local" | "marca_homologable" | "marca_propietaria" | "dirigida" (spec a un solo proveedor: "sin equivalencia", "exclusivo") | "no_identificable". especificacion_dirigida=true solo si categoria="dirigida".
- descripcion_producto_para_busqueda: texto del producto extraído de las bases, sin resumir.
- informe: resumen (qué pide, cuánto vale aprox, para quién), ventaja_competitiva, riesgos[], alertas[], recomendacion (veredicto 2-3 oraciones).`;

  const montoStr = contexto.monto
    ? `$${new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 }).format(contexto.monto)} CLP`
    : 'No especificado';
  const listaDocs = docs.map((d, i) =>
    `${i + 1}. "${d.nombre}" · ${d.n_paginas ?? '?'} págs · ${d.formato}${d.escaneado ? ' · escaneado' : ''}${d.tiene_texto ? '' : ' · (texto no incluido: clasifica por nombre y páginas)'}`,
  ).join('\n');

  const userPrompt = `PORTADA:
  id: "${documentoNombre}"
  objeto: "${contexto.objeto || 'No disponible'}"
  entidad: "${contexto.entidad || 'No disponible'}"
  presupuesto_estimado: "${montoStr}"

LISTA DE DOCUMENTOS A CLASIFICAR (${docs.length}):
${listaDocs}

TEXTO DE LOS DOCUMENTOS (para extracción y juicio):
${texto}

DEVUELVE EXACTAMENTE ESTE JSON (completa cada campo con lo que encuentres):
{
  "presupuesto": { "monto": null, "moneda": null },
  "plazoEjecucionDias": null,
  "plazoEntregaDias": null,
  "modalidadAdjudicacion": null,
  "tipoContrato": null,
  "lugarEntrega": null,
  "criteriosEvaluacion": [],
  "especificacionesTecnicas": [],
  "documentosAPresenter": [],
  "requisitos": { "administrativos": [], "tecnicos": [], "economicos": [], "habilitantes": [], "prohibiciones": [] },
  "garantias": [],
  "multas": [],
  "contacto": { "nombre": null, "cargo": null, "email": null, "telefono": null },
  "resumenBasesAdmin": {
    "objeto": null, "plazo_contrato": null, "modalidad_pago": null, "forma_pago": null,
    "garantias_exigidas": [], "causales_rechazo": [], "cronograma": [], "condiciones_contrato": [], "penalidades_resumen": null
  },
  "resumenBasesTecnicas": {
    "descripcion_general": null, "alcance": null, "entregables": [], "estandares_calidad": [],
    "condiciones_entrega": null, "requisitos_tecnicos_oferente": [], "lugar_ejecucion": null
  },
  "analisisExperto": {
    "resumenEjecutivo": null, "puntosCriticos": [], "oportunidades": [], "riesgosDetectados": [],
    "recomendaciones": [], "ventajasCompetitivas": [], "aspectosNegociables": [], "complejidad": "media", "atractivo": null
  },
  "clasificacion": [
    { "archivo": "nombre EXACTO de la lista", "caja": "BASES_ADMINISTRATIVAS | BASES_TECNICAS | ANEXOS_OFERENTE | DOCUMENTOS_PROCESO | DOCUMENTOS_PROPIOS | OTROS", "subtipo": null, "contiene_tecnicas_integradas": false, "contiene_anexos_integrados": false, "contiene_criterios_evaluacion": false, "confianza": 0.0, "notas": "" }
  ],
  "resumen_clasificacion": { "estado": "completo | incompleto", "criterios_ubicados": false, "criterios_deteccion": "lexica | estructural | ambas | no_detectada" },
  "viabilidad": {
    "area_negocio": "FERRETERIA | EQUIPAMIENTO | MIXTO",
    "tipo_producto": { "categoria": "generico_importable | generico_local | marca_homologable | marca_propietaria | dirigida | no_identificable", "descripcion": "qué se licita, en 1 frase", "es_importable": true, "especificacion_dirigida": false },
    "descripcion_producto_para_busqueda": "texto del producto, sin resumir",
    "informe": { "resumen": "1-2 oraciones", "ventaja_competitiva": "...", "riesgos": [], "alertas": [], "recomendacion": "veredicto 2-3 oraciones" }
  }
}

FORMATO criteriosEvaluacion: [{"nombre":"Precio","ponderacion":40,"tipo":"economico","descripcion":"","formula":null}]
FORMATO especificacionesTecnicas (máx 50): [{"item":"1","descripcion":"Aceite Motor","cantidad":10,"unidad":"litro","requisitosMinimos":null}]
FORMATO garantias: [{"tipo":"Seriedad de la Oferta","porcentaje":null,"montoFijo":100000,"momento":"presentación","devolucion":null,"plazo":"60 días"}]
IMPORTANTE: "clasificacion" debe tener EXACTAMENTE ${docs.length} elementos (uno por documento de la lista, mismo "archivo").`;

  try {
    // max_tokens ampliado: la salida combinada (análisis + N clasificaciones + juicio) es
    // mayor que la del análisis solo. El parser tolerante (extraerJSON) repara truncados leves.
    const respuesta = await llamarGemini(systemPrompt, userPrompt, 16_000);
    return extraerJSON(respuesta) as AnalisisFusionado;
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    console.error('[gemini] Fallo definitivo (fusionado):', msg);
    return { error: msg };
  }
}
