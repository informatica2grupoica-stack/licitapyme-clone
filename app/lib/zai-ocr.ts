// app/lib/zai-ocr.ts
// OCR con GLM-OCR de Z.AI (https://docs.z.ai/guides/vlm/glm-ocr).
// Reemplaza a Gemini como MOTOR PRINCIPAL de OCR para PDFs escaneados:
// GLM-OCR es un modelo especialista en parsing de documentos (SOTA en OmniDocBench),
// con muy buena precisión en tablas de criterios, sellos, montos y layouts complejos.
//
// Endpoint síncrono: POST https://api.z.ai/api/paas/v4/layout_parsing
//   body: { model:'glm-ocr', file:<url|base64>, start_page_id?, end_page_id? }
//   respuesta: { md_results:'<markdown>', data_info:{ num_pages }, usage, ... }
//
// RESTRICCIONES MEDIDAS contra la API real (importante):
//  - PDF: SOLO se acepta por URL pública. El base64 de un PDF se rechaza (code 1214,
//    "formato no soportado"). Por eso este módulo trabaja sobre la URL del documento
//    (los docs viven en R2 con URL pública e inmutable). Las imágenes SÍ aceptan base64
//    (data URI), pero aquí no las usamos.
//  - start_page_id / end_page_id son 1-based; 0 = "sin límite". La doc oficial recomienda
//    trocear el PDF por páginas y llamar en PARALELO para ir más rápido.
//  - Límites: imagen ≤10MB, PDF ≤50MB, máx 100 págs por llamada.
//
// Troceamos por ventanas de páginas y numeramos los marcadores [[PÁGINA a-b]] de forma
// ABSOLUTA para que el chat y las citas puedan referenciar la página, igual que hacía el
// OCR anterior.

import { cortadaPorSaldo, marcarSinSaldo } from './ia-saldo';
import { registrarUsoIA } from '@/app/lib/ia-uso';

const ZAI_URL   = 'https://api.z.ai/api/paas/v4/layout_parsing';
const ZAI_MODEL = 'glm-ocr';

// Págs por llamada (ventana). El endpoint tolera 100. CITAS EXACTAS = 1 página por llamada:
// GLM-OCR solo emite la marca de página cuando detecta una imagen/logo en ella (![](page=K,...)),
// así que con ventanas grandes las páginas SIN logo se fusionan y los marcadores [[PÁGINA N]]
// salían escasos (p.ej. 1,9,16,24… cada 8 págs) → el modelo, sin marcador cercano, citaba el
// número IMPRESO del documento (pág. 29/4/19…) que NO calza con la página física y mandaba a la
// página equivocada. Con ventana=1, segmentarPorPaginaExacta rotula SIEMPRE la página absoluta
// (con o sin logo), así cada dato tiene su marcador exacto y la cita apunta a la página real.
// Cuesta ~8× llamadas de OCR (baratas) pero se paralelizan (GLM_OCR_CONCURRENCIA). Para volver
// al comportamiento anterior (más rápido, citas gruesas): GLM_OCR_PAGINAS_POR_LLAMADA=8.
const PAGINAS_POR_LLAMADA = Math.max(1, Number(process.env.GLM_OCR_PAGINAS_POR_LLAMADA) || 1);
// Tope de páginas a OCR-ear. REGLA: se leen TODAS las páginas del documento (la viabilidad
// y el chat deben ser fidedignos; el presupuesto/criterios pueden estar en cualquier página,
// como se comprobó con bases cuya cifra vivía en la pág. 2 y el OCR anterior la perdía). El
// tope alto es solo un cortacircuito ante un PDF monstruoso; configurable por env.
export const MAX_PAGINAS_OCR = Math.max(1, Number(process.env.GLM_OCR_MAX_PAGINAS) || 400);
// Límite DURO de GLM-OCR: rechaza (code 1214) cualquier PDF de >100 págs, incluso pidiendo
// un rango. Por encima de esto hay que trocear el PDF en sub-archivos ≤ este tope (ver
// document-extraction.ts → ocrPdfGrandePorChunks). Exportado para que el llamador decida.
export const GLM_OCR_LIMITE_PAGINAS = 100;
// Ventanas en paralelo: reduce el muro total; los reintentos con backoff absorben 429/503.
// Configurable por env (GLM_OCR_CONCURRENCIA): subir acelera docs grandes, pero más alto arriesga
// más 429/503 de Z.AI. Acotado a [1, 8] por seguridad.
// BAJADO de 5→3 default (medido 12-ago-2026): con ventana=1 pág/llamada, un PDF de 37 págs
// dispara 37 llamadas; a concurrencia 5 el primer lote YA satura el límite de Z.AI (no publican
// el número exacto, pero el propio log mostró 24/37 ventanas con 429 "code 1302" en la 1ª pasada
// de 3310-35-LE26). Preferimos ceder velocidad a cambio de completitud: menos 429 en la 1ª pasada
// = menos dependencia de los reintentos para llegar al 100% de las páginas.
const CONCURRENCIA = Math.min(8, Math.max(1, Number(process.env.GLM_OCR_CONCURRENCIA) || 3));

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Marca VISIBLE de una ventana que el OCR no pudo transcribir tras todos los reintentos.
// NUNCA se descarta una página en silencio: si falla, queda esta marca en el texto para que
// (a) sea evidente en el análisis/chat que faltan páginas y (b) el reuso de caché la detecte
// y vuelva a OCR-ear el documento (auto-sanación). Ver ocrTieneHuecos().
const MARCA_HUECO = 'OCR_NO_DISPONIBLE';
export function ocrTieneHuecos(texto: string): boolean {
  return typeof texto === 'string' && texto.includes(MARCA_HUECO);
}

// 25-sep-2026 (caso 4305-18-LE26, Anexo 6-A "Grupo 1"): el OCR perdió las páginas con los ítems 1-23
// y un relleno de Tesseract tapó el hueco, así que la marca de hueco desapareció y la tabla llegó
// empezando en el ítem 24 — el Grupo 1 (54 ítems) se costeó con 30. Un listado numerado que NO parte
// en 1, o que salta números dentro de una corrida creciente, está incompleto aunque no diga "hueco".
// Los reinicios (1..n, 1..m: varias tablas/líneas en el mismo documento) no cuentan como salto.
// 27-oct-2026 (3712-74-LP26): solo cuentan las tablas cuya primera columna SUBE fila a fila. Una
// columna de CANTIDAD (9, 9, 9, 18…) se leía como numeración «que parte en 9» y el PDF de 45 págs
// se re-OCR-eaba en cada análisis hasta cortar el job. Barrido sobre 4.067 documentos: 80 falsos menos.
export function numeracionTablaIncompleta(texto: string): boolean {
  if (typeof texto !== 'string') return false;
  const nums: number[] = [];
  for (const tabla of texto.split(/<table/i)) {
    const col = [...tabla.matchAll(/<tr>\s*<td>\s*(\d{1,3})\s*<\/td>/gi)].map(m => Number(m[1]));
    if (col.every((n, i) => i === 0 || n > col[i - 1])) nums.push(...col);
  }
  if (nums.length < 3) return false;
  if (nums[0] > 1) return true;
  for (let i = 1; i < nums.length; i++) if (nums[i] > nums[i - 1] + 1) return true;
  return false;
}

// Texto que quedó leído (en todo o en parte) por el OCR local de respaldo: menor precisión, y es
// justo donde nacen los ítems perdidos o ilegibles. Se reintenta con GLM cuando esté disponible.
export function leidoConOcrLocal(metodo: string | null | undefined): boolean {
  return /tesseract/i.test(metodo || '');
}

// ─── Relleno de huecos con OCR local (Tesseract) ─────────────────────────────────
// Tras las 3 pasadas contra Z.AI, un hueco que persiste ya no es "un 429 que se va a despejar
// solo" — puede serlo, pero no hay por qué esperar a la próxima corrida para saberlo. Estas dos
// funciones permiten que el llamador (document-extraction.ts, que SÍ tiene el buffer del PDF)
// mande esas páginas puntuales a Tesseract local (sin red, sin cuota, sin rate-limit) en vez de
// dejarlas en blanco. Menor calidad que GLM-OCR en tablas complejas, pero real texto > nada.

// Extrae los números de página (absolutos, 1-based) marcados con MARCA_HUECO en el texto
// ensamblado. Soporta tanto huecos de una página ([[PÁGINA 5]]) como de rango
// ([[PÁGINA 5-8]], cuando GLM_OCR_PAGINAS_POR_LLAMADA>1).
export function paginasConHueco(texto: string): number[] {
  const out = new Set<number>();
  const re = /\[\[PÁGINA (\d+)(?:-(\d+))?\]\]\n\[OCR_NO_DISPONIBLE/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto)) !== null) {
    const a = parseInt(m[1], 10), b = m[2] ? parseInt(m[2], 10) : a;
    for (let p = a; p <= b; p++) out.add(p);
  }
  return [...out].sort((a, b) => a - b);
}

// Sustituye cada bloque de hueco por el texto recuperado (si lo hay) para esa(s) página(s). Un
// bloque de rango con solo ALGUNAS páginas resueltas se parte en sub-bloques por página; las que
// sigan sin texto (Tesseract tampoco pudo — página realmente en blanco o imagen ilegible) dejan
// el bloque de hueco original intacto, visible, para que se note.
export function rellenarHuecos(texto: string, resueltos: Map<number, string>, rotulo = ' — OCR local, calidad menor'): string {
  if (!resueltos.size) return texto;
  return texto.replace(
    /\[\[PÁGINA (\d+)(?:-(\d+))?\]\]\n\[OCR_NO_DISPONIBLE[^\]]*\]/g,
    (bloqueOriginal, aStr, bStr) => {
      const a = parseInt(aStr, 10), b = bStr ? parseInt(bStr, 10) : a;
      const partes: string[] = [];
      let repuestaAlguna = false;
      for (let p = a; p <= b; p++) {
        if (resueltos.has(p)) {
          partes.push(`[[PÁGINA ${p}${rotulo}]]\n${resueltos.get(p)}`);
          repuestaAlguna = true;
        } else {
          // BUG REAL (encontrado por su propio test, 19-ago-2026): las páginas del rango que NO se
          // pudieron reponer no se volvían a escribir. Reponer 1 página de un hueco "41-68"
          // reemplazaba el bloque entero por esa sola y las otras 27 desaparecían del texto SIN
          // dejar rastro — el documento quedaba peor que antes de repararlo, y `ocrTieneHuecos()`
          // pasaba a devolver false, así que nadie volvía a intentarlo. Es exactamente el fallo
          // silencioso que este mecanismo existe para evitar. El comentario de arriba ya describía
          // el comportamiento correcto; faltaba escribirlo.
          partes.push(`[[PÁGINA ${p}]]\n[OCR_NO_DISPONIBLE: no se pudo recuperar esta página — se repondrá]`);
        }
      }
      return repuestaAlguna ? partes.join('\n\n') : bloqueOriginal;
    },
  );
}

// ─── Detector de CAPA DE TEXTO BASURA (caso real 2731-21-LE26) ───────────────────
// Un PDF fotocopiado puede traer una capa de texto generada por el OCR del ESCÁNER
// municipal, de pésima calidad ("I-MTJNICIPALIDAO", "MUR¡ÁTICO", "RENDICIOXE§"). Esa
// capa pasa el gate de densidad (hay muchos chars por página) y el documento se marca
// 'pdf-text' exitoso → GLM-OCR nunca corre y el análisis recibe texto ilegible. Este
// detector mira la CALIDAD, no la cantidad, con tres señales que en español sano casi
// no ocurren; si el texto es basura, el pipeline lo trata como escaneado (re-OCR).
export function esTextoBasuraOCR(texto: string): boolean {
  const t = (texto || '').replace(/\[\[P[ÁA]GINA[^\]]*\]\]/gi, '').trim();
  if (t.length < 400) return false; // con tan poco texto decide la densidad, no la calidad
  const kchars = t.length / 1000;

  // Señal 1 — símbolos que jamás van DENTRO de una palabra: "MUR¡ÁTICO", "Adqu¡sic¡ones",
  // "RENDICIOXE§". Un texto sano usa ¡/¿ solo abriendo frase.
  const raros = (t.match(/[A-Za-zÁÉÍÓÚÑÜáéíóúñü][¡§¿\\|][A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g) || []).length;

  // Señal 2 — palabras "molidas": 5+ consonantes seguidas ("MTJNICIPALIDAO", y sobre todo
  // PDFs con fuentes CID rotas: ")HFKD FUHDFL­Q"). Umbral ALTO: un texto sano con siglas
  // técnicas ronda 1/K; la fuente rota de un escaneado supera 30/K (medido en BD real).
  const molidas = (t.match(/[bcdfghjklmnpqrstvwxz]{5,}/gi) || []).length;

  // Señal 3 — texto pulverizado en líneas de 1-2 chars ("A", "e\", "n¡", "¿", "ci"). Solo
  // CORROBORA (un formulario Word en blanco también tiene muchas líneas cortas legítimas).
  const lineas = t.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const cortas = lineas.filter(l => l.length <= 2).length;
  const fracCortas = lineas.length >= 60 ? cortas / lineas.length : 0;

  return (raros >= 5 && raros / kchars >= 0.5)
      || (molidas >= 15 && molidas / kchars >= 5)
      || (fracCortas >= 0.35 && (raros >= 3 || molidas / kchars >= 2));
}

// ─── Circuit breaker por SALDO AGOTADO (code 1113) ───────────────────────────────
// Z.AI devuelve HTTP 429 con { code: 1113, "Insufficient balance ... recharge" } cuando
// la cuenta NO tiene saldo. Eso es PERMANENTE, no transitorio: reintentarlo (4× por ventana
// × N ventanas) desperdicia minutos. Al primer 1113 marcamos GLM-OCR como agotado para ESTE
// unos minutos → las llamadas siguientes saltan GLM y caen al respaldo. El corte caduca
// solo (ver ia-saldo.ts): al recargar saldo no hay que reiniciar nada.
export function glmOcrDisponible(): boolean { return !cortadaPorSaldo('ocr'); }

// ¿El cuerpo del error indica saldo agotado / recarga necesaria? (permanente)
function esSaldoAgotado(body: string): boolean {
  return /"code"\s*:\s*"?1113"?/.test(body) || /insufficient balance|no resource package|recharge/i.test(body);
}

// ¿Es una URL directamente alcanzable por GLM-OCR (pública)? Los PDFs deben servirse por
// URL; los de R2 (.r2.dev) son públicos. Las URLs de terceros (portal MP) no sirven: hay
// que descargarlas por el proxy, así que GLM-OCR no las puede leer y el llamador cae a Gemini.
export function esUrlOcrPublica(url: string): boolean {
  return /^https?:\/\//i.test(url) && url.includes('.r2.dev');
}

// ─── Llamada única a layout_parsing sobre una URL (ventana de páginas opcional) ──
// Devuelve el markdown reconocido (md_results). Reintenta ante 429/503 (transitorios);
// los errores permanentes (400/401/403) fallan de inmediato.
async function glmLayoutParsing(
  url: string,
  rango?: { startPage: number; endPage: number },
): Promise<string> {
  const apiKey = process.env.ZAI_API_KEY;
  if (!apiKey) throw new Error('ZAI_API_KEY no configurada para OCR (GLM-OCR)');
  // Circuit breaker: si ya sabemos que la cuenta no tiene saldo, no golpeamos GLM-OCR.
  if (cortadaPorSaldo('ocr')) throw new Error('GLM-OCR sin saldo (circuit breaker) → respaldo');

  // BUG REAL (2981-214-LE26, 19-ago-2026): el nombre del archivo trae acentos —"Resolex N° 608
  // Aprobación de Bases.pdf", lo más normal del mundo en Chile— y la URL viajaba con la "ó"
  // LITERAL. El `fetch` de Node la tolera (percent-encodea solo antes de salir), así que el
  // documento se descarga bien en toda la app y nada delata el problema; pero Z.AI recibe la URL
  // como texto dentro del JSON, no la puede resolver, y responde 400 code 1214 — un mensaje sobre
  // FORMATOS y TAMAÑOS que manda a investigar el PDF, cuando el PDF está perfecto.
  //
  // Consecuencia medida en ese caso: GLM-OCR falló en las 68 páginas, se cayó al respaldo Tesseract
  // local (tope 40 págs), el anexo con la tabla de criterios —páginas 47-48— nunca se leyó, y el
  // informe terminó con criterios inventados. Probado contra la API real: misma página, misma
  // cuenta, URL cruda → 400; URL codificada → 200 y la tabla completa.
  //
  // `new URL(url).href` es idempotente: una URL que ya viene codificada sale igual.
  let urlSegura = url;
  try { urlSegura = new URL(url).href; }
  catch { /* no es una URL absoluta: se manda tal cual y que responda la API */ }

  const payload: Record<string, unknown> = { model: ZAI_MODEL, file: urlSegura };
  if (rango) { payload.start_page_id = rango.startPage; payload.end_page_id = rango.endPage; }
  const body = JSON.stringify(payload);

  const ESPERAS = [0, 6_000, 15_000, 30_000]; // 4 intentos
  let ultimoErr = '';
  for (let intento = 0; intento < ESPERAS.length; intento++) {
    if (intento > 0) await sleep(ESPERAS[intento]);

    const t0 = Date.now();
    const res = await fetch(ZAI_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(180_000),
    });

    if (res.ok) {
      const data = await res.json();
      // Telemetría de tokens del OCR (usage de la respuesta layout_parsing). Tarifa GLM-OCR
      // configurable por env; default estimado (se calibra con el precio real de Z.AI).
      const u = data?.usage ?? {};
      const inTok = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
      const outTok = Number(u.completion_tokens ?? u.output_tokens ?? 0);
      const totTok = Number(u.total_tokens ?? (inTok + outTok));
      const numPags = Number(data?.data_info?.num_pages ?? 0);
      const precIn = Number(process.env.GLM_OCR_PRICE_IN_USD_PER_M ?? 0.03);  // GLM-OCR Z.AI: $0.03/M
      const precOut = Number(process.env.GLM_OCR_PRICE_OUT_USD_PER_M ?? 0.03); // GLM-OCR Z.AI: $0.03/M
      const costo = (inTok / 1e6) * precIn + (outTok / 1e6) * precOut;
      // Multiempresa: el gasto del OCR queda en ia_uso (módulo «ocr»), atribuido a la empresa de quien lo pidió (petición o conCliente) o a ICA/sistema si lo lanza un cron.
      // Solo se MIDE: el tope por empresa no corta el OCR, porque el texto se comparte entre empresas y un OCR fallido por el tope de una dejaría ilegible el documento de todas.
      registrarUsoIA({ modelo: ZAI_MODEL, respaldo: false, tokensIn: inTok, tokensOut: outTok, costoUSD: costo, ms: Date.now() - t0, etiqueta: 'ocr.glm' });
      console.log(`[glm-ocr] 💰 págs=${numPags} · in=${inTok} out=${outTok} tot=${totTok} tok · ~$${costo.toFixed(4)} USD`);
      return String(data?.md_results ?? '');
    }

    const errBody = await res.text().catch(() => '');
    ultimoErr = `${res.status}: ${errBody.slice(0, 200)}`;
    // SALDO AGOTADO (1113): permanente → activar circuit breaker y fallar YA (respaldo Gemini).
    if (esSaldoAgotado(errBody)) {
      if (!cortadaPorSaldo('ocr')) console.warn('[glm-ocr] ⛔ Z.AI SIN SALDO (code 1113): se usa el respaldo y en 5 minutos se vuelve a probar. Recarga en https://z.ai.');
      marcarSinSaldo('ocr');
      throw new Error(`GLM-OCR sin saldo (1113): ${errBody.slice(0, 120)}`);
    }
    // Transitorios → reintentar con backoff: 429/503, 5xx de red, o cuerpo que pide reintentar
    // (code 1234 "Network error, please try again later", timeouts). NO se reintentan los 4xx
    // permanentes (1214 = formato/>100 págs, 401/403 = credenciales): esos fallan de inmediato.
    const esTransitorio =
      res.status === 429 || res.status === 503 || res.status === 500 || res.status === 502 || res.status === 504 ||
      /"code"\s*:\s*"?1234"?/.test(errBody) || /network error|try again later|timeout/i.test(errBody);
    if (esTransitorio) {
      console.warn(`[glm-ocr] ${res.status} transitorio (${errBody.slice(0, 70).replace(/\s+/g, ' ')}), reintento ${intento + 1}/${ESPERAS.length}...`);
      continue;
    }
    throw new Error(`GLM-OCR ${res.status}: ${errBody.slice(0, 300)}`);
  }

  throw new Error(`GLM-OCR no respondió tras reintentos. Último error: ${ultimoErr}`);
}

// ─── Marcado de PÁGINA EXACTA dentro de una ventana ──────────────────────────────
// GLM-OCR devuelve el markdown de la ventana con marcas de figura ![](page=K,bbox=[...])
// donde K es la página 0-based DENTRO de la ventana (0 = primera página del bloque). Esas
// marcas aparecen en cada página (logos/timbres municipales), así que sirven para saber en
// qué página va cada bloque de texto. Convertimos esa señal en marcadores [[PÁGINA N]] con
// el número ABSOLUTO, para que la viabilidad CITE la página exacta (antes citaba el rango
// grosero [[PÁGINA 9-16]] y el modelo inventaba "pág. 4"). Si la ventana no trae marcas de
// página, se rotula con el rango como respaldo (no se inventa un número).
function segmentarPorPaginaExacta(md: string, desde: number, hasta: number): string {
  const reImgPagina = /!\[\]\(page=(\d+),bbox=\[[^\]]*\]\)/g;
  const marcas: Array<{ idx: number; fin: number; k: number }> = [];
  let mm: RegExpExecArray | null;
  while ((mm = reImgPagina.exec(md)) !== null) marcas.push({ idx: mm.index, fin: reImgPagina.lastIndex, k: parseInt(mm[1], 10) });

  // Sin señal de página → respaldo: rotular con el rango de la ventana (no inventar página).
  if (!marcas.length) {
    const et = desde === hasta ? `[[PÁGINA ${desde}]]` : `[[PÁGINA ${desde}-${hasta}]]`;
    return `${et}\n${limpiarImagenes(md).trim()}`;
  }

  // Recorremos el markdown insertando [[PÁGINA absoluta]] cuando la página sube, y quitando
  // las marcas de imagen (son ruido para el LLM/chat; el resaltado se hace por búsqueda de texto).
  let out = '', cursor = 0, pagEmitida = -1, pagActual = 0;
  const emitir = (p: number) => { if (p !== pagEmitida) { out += `${out ? '\n\n' : ''}[[PÁGINA ${desde + p}]]\n`; pagEmitida = p; } };
  emitir(0); // el bloque arranca en su primera página
  for (const m of marcas) {
    out += md.slice(cursor, m.idx);   // texto previo → página actual ya emitida
    cursor = m.fin;                    // saltar la marca de imagen (se descarta)
    if (m.k > pagActual) { pagActual = m.k; emitir(pagActual); }
  }
  out += md.slice(cursor);
  return limpiarImagenes(out).trim();
}

// Quita cualquier marcador de imagen markdown restante (![](...)): son placeholders de
// figuras sin valor textual y ensucian el contexto del LLM y del chat.
function limpiarImagenes(s: string): string {
  return s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\n{3,}/g, '\n\n');
}

// ─── OCR de UNA ventana de páginas (para clasificar la 1ª página) ────────────────
// startPage/endPage 1-based. Devuelve '' si no reconoce nada. No añade marcadores.
export async function extraerPaginasConGlmOcr(
  url: string,
  startPage: number,
  endPage: number,
): Promise<string> {
  try {
    return (await glmLayoutParsing(url, { startPage, endPage })).trim();
  } catch (e) {
    console.warn('[glm-ocr] fallo (ventana):', e instanceof Error ? e.message : e);
    return '';
  }
}

// ─── OCR de UNA imagen suelta (no un PDF) — anexo con una sección escaneada/foto ─────────────
// A diferencia de los PDFs (que GLM-OCR solo acepta por URL pública), las imágenes SÍ aceptan
// base64 directo (ver la nota al inicio del archivo) — no necesitan vivir en R2 primero. Se usa
// para anexos .docx que traen la sección de datos (ej. autorización bancaria) pegada como una
// FOTO en vez de texto real: ahí no hay nada que editar en el .docx, pero sí interesa saber QUÉ
// pide el formulario para mostrárselo al usuario (ver anexos-imagen-escaneada.ts).
export async function ocrImagenConGlmOcr(buffer: Buffer, mimeType: string): Promise<string> {
  const dataUri = `data:${mimeType};base64,${buffer.toString('base64')}`;
  try {
    return (await glmLayoutParsing(dataUri)).trim();
  } catch (e) {
    console.warn('[glm-ocr] fallo (imagen suelta):', e instanceof Error ? e.message : e);
    return '';
  }
}

// ─── OCR de un PDF completo por URL (ventanas paralelas + marcadores absolutos) ──
// `totalPaginas` es el conteo real (de pdf-parse) DE ESTE archivo/URL. Si es 0/desconocido,
// una sola llamada al documento completo (sin marcadores por-página). Devuelve '' si no
// transcribe nada.
// `offsetAbsoluto` = páginas que preceden a este archivo dentro del documento ORIGINAL. Es 0
// para un PDF entero; para un trozo (chunk) de una base larga se pasa el nº de páginas de los
// trozos anteriores, así los marcadores [[PÁGINA N]] llevan el número absoluto del documento
// completo (las llamadas a la API siguen usando el rango 1-based DENTRO del trozo).
export async function extraerTextoPdfPorUrlConGlmOcr(
  url: string,
  totalPaginas: number,
  offsetAbsoluto = 0,
): Promise<string> {
  // Circuit breaker: cuenta sin saldo → ni lo intentamos, el llamador cae a Gemini.
  if (cortadaPorSaldo('ocr')) return '';

  // Sin conteo confiable → una sola llamada al documento completo (GLM tolera ≤100 págs).
  if (!totalPaginas || totalPaginas < 1) {
    try { return (await glmLayoutParsing(url)).trim(); }
    catch (e) { console.warn('[glm-ocr] doc completo falló:', e instanceof Error ? e.message : e); return ''; }
  }

  const paginas = Math.min(totalPaginas, MAX_PAGINAS_OCR);

  // Ventanas [desde, hasta] 1-based.
  const ventanas: Array<{ desde: number; hasta: number }> = [];
  for (let inicio = 1; inicio <= paginas; inicio += PAGINAS_POR_LLAMADA) {
    ventanas.push({ desde: inicio, hasta: Math.min(inicio + PAGINAS_POR_LLAMADA - 1, paginas) });
  }
  // Etiquetas SIEMPRE en página absoluta (aplica el offset del trozo).
  const etiquetaDe = (v: { desde: number; hasta: number }) => {
    const a = v.desde + offsetAbsoluto, b = v.hasta + offsetAbsoluto;
    return a === b ? `[[PÁGINA ${a}]]` : `[[PÁGINA ${a}-${b}]]`;
  };

  // Estado por ventana: ok=true si la llamada RESPONDIÓ (aunque la página venga en blanco);
  // ok=false si la API falló tras sus reintentos internos → candidata a reintento adicional.
  // Distinguir "página en blanco" (ok, texto '') de "fallo de OCR" (no ok) evita marcar como
  // hueco lo que realmente está vacío, y evita perder páginas por un 429 pasajero.
  const estado = new Array<{ texto: string; ok: boolean }>(ventanas.length);

  const correr = async (indices: number[], concurrencia: number) => {
    let cursor = 0;
    const worker = async () => {
      while (cursor < indices.length) {
        const i = indices[cursor++];
        const v = ventanas[i];
        try {
          // La API usa el rango 1-based DENTRO de este archivo (v.desde/v.hasta); el marcado
          // de página se hace en ABSOLUTO (con el offset del trozo) para que las citas apunten
          // a la página real del documento completo.
          const raw = (await glmLayoutParsing(url, { startPage: v.desde, endPage: v.hasta })).trim();
          const t = raw ? segmentarPorPaginaExacta(raw, v.desde + offsetAbsoluto, v.hasta + offsetAbsoluto) : '';
          estado[i] = { texto: t, ok: true };
          console.log(`[glm-ocr] págs ${v.desde + offsetAbsoluto}-${v.hasta + offsetAbsoluto}: ${t.length} chars`);
        } catch (e) {
          estado[i] = { texto: '', ok: false };
          console.warn(`[glm-ocr] págs ${v.desde + offsetAbsoluto}-${v.hasta + offsetAbsoluto} FALLÓ: ${e instanceof Error ? e.message : e}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrencia, indices.length) }, worker));
  };

  // 1ª pasada en paralelo sobre todas las ventanas.
  await correr(ventanas.map((_, i) => i), CONCURRENCIA);

  // 2ª pasada (SERIAL) solo sobre las ventanas que fallaron: absorbe tormentas de 429/503
  // que ya se despejaron. Serial para no volver a saturar. Sin esto, un fallo pasajero
  // borraba 8 páginas en silencio (p.ej. el bloque con el presupuesto).
  let fallidas = ventanas.map((_, i) => i).filter(i => !estado[i].ok);
  if (fallidas.length && !cortadaPorSaldo('ocr')) {
    console.warn(`[glm-ocr] reintentando ${fallidas.length} ventana(s) fallida(s) en serie...`);
    await correr(fallidas, 1);
  }

  // 3ª pasada (SERIAL, con pausa larga) — REGLA: nunca conformarse con huecos si todavía hay
  // margen de reintento. Medido en vivo (3310-35-LE26, 12-ago-2026): tras una tormenta de 429
  // que dejó 24/37 páginas sin OCR incluso después de la 2ª pasada, un reintento posterior
  // (minutos después, cuando la cuota de Z.AI ya se había liberado) las leyó TODAS sin un solo
  // fallo. Esta pasada automatiza esa espera dentro de la misma corrida en vez de depender de
  // que alguien vuelva a lanzar el análisis a mano. Solo corre si de verdad quedaron huecos.
  fallidas = ventanas.map((_, i) => i).filter(i => !estado[i].ok);
  if (fallidas.length && !cortadaPorSaldo('ocr')) {
    const esperaMs = Math.max(1000, Number(process.env.GLM_OCR_ESPERA_3RA_PASADA_MS) || 45_000);
    console.warn(`[glm-ocr] ${fallidas.length} ventana(s) siguen sin OCR tras 2 pasadas — esperando ${Math.round(esperaMs / 1000)}s y reintentando una 3ª vez...`);
    await sleep(esperaMs);
    await correr(fallidas, 1);
  }

  // Ensamblar EN ORDEN. Toda ventana que siga fallando deja una marca VISIBLE (no se descarta
  // en silencio): así el análisis/chat sabe que falta y el reuso de caché la vuelve a OCR-ear.
  const partes: string[] = [];
  let huecos = 0;
  for (let i = 0; i < ventanas.length; i++) {
    const v = ventanas[i], et = etiquetaDe(v), s = estado[i];
    // Con texto: los marcadores [[PÁGINA N]] EXACTOS ya vienen dentro (segmentarPorPaginaExacta),
    // no se antepone el rango. Sin texto o con fallo: se rotula con el rango de la ventana.
    if (s.ok && s.texto) partes.push(s.texto);
    else if (s.ok) partes.push(`${et}\n(página sin texto)`);
    else { partes.push(`${et}\n[${MARCA_HUECO}: no se pudo OCR-ear estas páginas — se reintentará]`); huecos++; }
  }
  // Si TODO falló, devolvemos '' para que el llamador caiga al siguiente motor (Tesseract),
  // en vez de cachear un documento entero de puras marcas de hueco.
  if (huecos === ventanas.length) return '';

  let salida = partes.join('\n\n');
  if (huecos > 0) console.warn(`[glm-ocr] ⚠️ ${huecos}/${ventanas.length} ventana(s) quedaron sin OCR (marcadas para reintento).`);
  if (totalPaginas > MAX_PAGINAS_OCR && salida) {
    // Mismo criterio que el resto del pipeline: hueco reponible, no una nota inerte.
    salida += `\n\n[[PÁGINA ${MAX_PAGINAS_OCR + 1}-${totalPaginas}]]\n[${MARCA_HUECO}: documento de ${totalPaginas} págs, cortacircuito en ${MAX_PAGINAS_OCR} — se repondrá]`;
  }
  return salida;
}
