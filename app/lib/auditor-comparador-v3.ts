// app/lib/auditor-comparador-v3.ts
// AUDITOR · COMPARADOR TÉCNICO v3.0 — datos y llamada a la IA. Server-only. Spec: docs/PROMPT_4_Comparador_Tecnico_v3_0.md.
// UNA llamada por LÍNEA (no por opción): recibe los requisitos de la línea ya separados y los documentos de todas sus opciones, y devuelve el cuadro
// completo (un estado por producto y requisito, más los mensajes al proveedor). Lo que devuelve el modelo pasa por parsearSalidaV3() (el código manda).
// Cada opción guarda su propia corrida en auditor_verificacion_tecnica con version_prompt = 'v3.0' (las filas v2.0 anteriores ya no se usan).
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { codigoDocsDeNegocio } from '@/app/lib/tenant';
import { crearChatIA as crearChatIABase, MODELO_KIMI } from '@/app/lib/gemini';
import { compararConRespaldo, type MotorRespaldo } from '@/app/lib/comparador-respaldo-core';
import { claudeEncendido, claudeORespaldo, leerConClaude as leerConClaudeBase, MODELO_COMPARADOR_CLAUDE, type MensajeIA } from '@/app/lib/lector-claude';
import { cortadaPorSaldo } from '@/app/lib/ia-saldo';
import { conModuloIA } from '@/app/lib/ia-uso';
const crearChatIA = conModuloIA('auditor', crearChatIABase, 'comparador');
const leerConClaude = conModuloIA('auditor', leerConClaudeBase, 'comparador');
import { parseJsonIA } from '@/app/lib/json-ia';
import { MOTOR_KIMI_ESTRICTO } from '@/app/lib/auditor-tecnico';
import { requisitosDeLinea, documentosDeOpcion, bloqueDocumentos, PREFIJO_PIEZA_KIT, SYS_L2_TEC, type DocumentoOpcion } from '@/app/lib/auditor-tecnico-v2';
import { PROMPT_V3, ESQUEMA_V3 } from '@/app/lib/auditor-comparador-v3-prompts';
import {
  parsearSalidaV3, construirResultadoTecnico, estadoDeProducto, esExigenciaRoja, cierraSoloEM, type SegundaPasadaCelda,
  type SalidaV3, type GuardadaV3, type Confirmacion, type OpcionParaV3, type RequisitoV3,
} from '@/app/lib/auditor-comparador-v3-core';
import type { ResultadoTecnico } from '@/app/lib/auditor-tecnico-v2-core';

const TEXTO_CON_RESUMEN = 9_000;
const TOPE_TEXTO_TOTAL = 40_000;
const ESTADOS_QUE_SE_COMPARAN = ['tanteo', 'formalizada', 'verificada', 'definitiva'];

/** Notas de implementación que se agregan al prompt v3.0 SIN tocarlo (el .md manda): esta llamada es de UNA línea y las opciones ya vienen asignadas. */
const ADENDA = `

=== ADENDA DE IMPLEMENTACIÓN (del sistema; complementa el prompt, no lo reemplaza) ===
- La entrada es FORMATO: JSON y trae UNA sola línea. Responde con el ESQUEMA JSON de abajo; en "lineas" va solo esa línea. "documentos" y "resumen" pueden ir vacíos: los calcula el sistema.
- Los REQUISITOS ya vienen separados y numerados: usa exactamente esos "n" en las celdas (una celda por requisito y por producto, en el mismo orden) y no los separes de nuevo.
- Los documentos ya vienen asignados por el sistema a cada OPCIÓN. El "producto_id" de cada producto es el identificador de su opción (ej. "P12"): úsalo tal cual y no reasignes documentos entre opciones ni a otras líneas. Si un documento de una opción es de OTRO producto que el de la opción, no lo uses para comparar y dilo en "notas" ("documento de otro producto").
- "cita": frase LITERAL copiada del documento (mínimo 2 palabras). Si no la puedes copiar textual, déjala vacía.
- "dato_ofertado": el dato tal como lo dice el documento (con su unidad). En ❌ y 🟩 es obligatorio.
- "mensajes_proveedor": uno por proveedor, máximo 3 preguntas, solo sobre ❓ en características principales.
- Si dos documentos de una opción se contradicen en un requisito, la ficha técnica o cotización manda sobre la página web. Si no se puede saber cuál es correcto, es FALTA DATO y dilo en "notas".

ESQUEMA JSON DE SALIDA:
${ESQUEMA_V3}`;

export function sistemaComparadorV3(): string { return PROMPT_V3 + ADENDA; }

const TOPE_CLAUDE_MS = 170_000;
const preguntarAClaude = (messages: MensajeIA[], topeMs = TOPE_CLAUDE_MS) => leerConClaude(messages, { modelo: MODELO_COMPARADOR_CLAUDE, esfuerzo: 'medium', topeMs });

/** Segunda pasada de rojos: Claude y, si falla, Kimi. */
async function llamarJSON(system: string, user: string): Promise<any> {
  const m = MOTOR_KIMI_ESTRICTO;
  const messages: MensajeIA[] = [{ role: 'system', content: system }, { role: 'user', content: user }];
  const completion: any = await claudeORespaldo<any>(() => preguntarAClaude(messages), () => crearChatIA({
    messages, temperature: 0.1, stream: false, max_tokens: m.maxTokens, response_format: { type: 'json_object' },
  } as any, { timeoutMs: 240_000, modeloPreferido: m.modeloPreferido, proveedorPreferido: m.proveedorPreferido, sinRespaldo: m.sinRespaldo }), 'segunda-pasada-v3');
  return parseJsonIA(String(completion.choices?.[0]?.message?.content ?? '')) || {};
}

/** Orden del dueño: Claude primero (24-dic-2026) y Kimi de respaldo; en Compras (`conRespaldo`) siguen GLM y DeepSeek (1-dic-2026).
 *  Solo entran los que tienen clave configurada. */
function motoresDelComparador(conRespaldo: boolean): MotorRespaldo[] {
  const deepseek = process.env.DEEPSEEK_TEXT_MODEL || 'deepseek-v4-flash';
  const todos: Array<MotorRespaldo & { clave?: string }> = [
    { clave: claudeEncendido() ? 'si' : '', nombre: 'Claude', modelo: MODELO_COMPARADOR_CLAUDE, topeMs: TOPE_CLAUDE_MS },
    { clave: process.env.KIMI_API_KEY, nombre: 'Kimi', modelo: MODELO_KIMI, topeMs: 180_000, proveedorPreferido: 'kimi' },
    ...(conRespaldo ? [
      { clave: process.env.ZAI_API_KEY, nombre: 'GLM-5.2', modelo: 'glm-5.2', topeMs: 70_000, modeloPreferido: 'glm-5.2' },
      { clave: process.env.DEEPSEEK_API_KEY, nombre: 'DeepSeek', modelo: deepseek, topeMs: 70_000, proveedorPreferido: 'deepseek' },
    ] : []),
  ];
  return todos.filter(m => !!m.clave);
}

const traeCuadro = (s: SalidaV3): boolean => Array.isArray(s?.lineas) && !!s.lineas[0]?.productos?.length;
const SIN_CUADRO = 'El modelo no devolvió el cuadro de la línea (respuesta vacía o ilegible).';

/** Una llamada por motor, cada una sin la cadena automática: así se sabe con certeza quién respondió. */
function llamarComparador(system: string, user: string, conRespaldo: boolean) {
  const messages: MensajeIA[] = [{ role: 'system', content: system }, { role: 'user', content: user }];
  return compararConRespaldo<SalidaV3>(motoresDelComparador(conRespaldo), async (m, topeMs) => {
    const esClaude = m.modelo === MODELO_COMPARADOR_CLAUDE;
    if (esClaude && cortadaPorSaldo('claude')) throw new Error('credit balance is too low');   // ya respondió eso hace menos de 5 minutos
    const completion: any = esClaude ? await preguntarAClaude(messages, topeMs) : await crearChatIA({
      messages, temperature: 0.1, stream: false, max_tokens: MOTOR_KIMI_ESTRICTO.maxTokens, response_format: { type: 'json_object' },
    } as any, { timeoutMs: topeMs, modeloPreferido: m.modeloPreferido, proveedorPreferido: m.proveedorPreferido, sinRespaldo: true });
    const salida: SalidaV3 = parseJsonIA(String(completion.choices?.[0]?.message?.content ?? '')) || {};
    if (!traeCuadro(salida)) throw new Error(SIN_CUADRO);
    return salida;
  });
}

const docOrigen = (d: DocumentoOpcion): string => d.tipo;

export interface ResumenCorridaV3 { opciones: Array<{ opcionId: number; estado: 'CUMPLE' | 'NO_CUMPLE' | 'FALTA_DATO'; sinFicha: boolean }>; preguntas: number; aviso?: string | null }

/** Compara TODAS las opciones vivas de una línea contra sus requisitos, con una sola llamada. */
export async function verificarLineaV3(params: {
  negocioId: number; licitacionCodigo: string; filaId: string; lineaReal: number | null; nombreLinea: string; cantidad: number | null; unidad: string; actor: { id: number };
  /** Solo estas opciones (p. ej. la que recién recibió una ficha): las demás conservan su última comparación. Sin esto se compara la línea completa. */
  soloOpcionIds?: number[];
  /** Compras: la línea agrupa varios productos; se juzga solo contra los requisitos de ESTE producto. El Auditor no lo pasa y sigue igual. */
  soloProducto?: string;
  /** Hay otros ítems con el mismo nombre: cuál de ellos es este (cada uno tiene su ficha en las bases). */
  repetida?: { k: number; de: number };
  /** Compras: si Claude y Kimi fallan comparan GLM o DeepSeek, avisando por qué. El Auditor no lo pasa: Claude, Kimi y, si no, muestra el error. */
  conRespaldo?: boolean;
}): Promise<ResumenCorridaV3> {
  const { negocioId, licitacionCodigo, filaId, lineaReal, nombreLinea, cantidad, unidad, actor, soloOpcionIds, soloProducto, repetida, conRespaldo } = params;
  const [ors] = await pool.query(
    `SELECT * FROM auditor_opcion WHERE negocio_id = ? AND fila_id = ? AND via = 'completa' AND estado IN (?) ORDER BY id`, [negocioId, filaId, ESTADOS_QUE_SE_COMPARAN]) as any;
  const opciones = (ors as any[]).filter(o => !soloOpcionIds?.length || soloOpcionIds.includes(o.id));
  if (opciones.length === 0) throw new Error('La línea no tiene opciones en vía completa para comparar (las de vía liviana no pasan por el comparador técnico).');
  // Cada opción se juzga SOLO contra las especificaciones de su ítem en las bases (una línea del informe puede agrupar varios productos:
  // caso 387-55-LE26, 21 muebles bajo la «línea 1»). Compras pasa `soloProducto`; el Auditor usa el nombre de la línea del costeo.
  const productoReq = soloProducto || nombreLinea;
  const ctx = await requisitosDeLinea(negocioId, licitacionCodigo, lineaReal, productoReq, { repetida, cantidad });
  if (ctx && ctx.requisitos.length === 0 && (await requisitosDeLinea(negocioId, licitacionCodigo, lineaReal))?.requisitos.some(r => r.producto))
    throw new Error(`Ningún requisito de las bases está rotulado con «${productoReq}»: la línea agrupa varios productos y no se pudo saber cuáles le corresponden. Revisa el nombre de la línea en el Costeo.`);
  if (!ctx || ctx.requisitos.length === 0) throw new Error('Esta línea no tiene requisitos técnicos heredados del análisis: no hay contra qué comparar.');

  const conDocs: Array<{ o: any; docs: DocumentoOpcion[] }> = [];
  for (const o of opciones) { const docs = await documentosDeOpcion(o.id); if (docs.length) conDocs.push({ o, docs }); }
  if (conDocs.length === 0) throw new Error('Ninguna opción de la línea tiene documentos leídos: carga una cotización, una ficha o un link primero.');

  const requisitos: RequisitoV3[] = ctx.requisitos.map(r => ({ n: r.n, texto: r.texto, fuente: r.fuente, criticidad: r.criticidad }));
  const porDoc = Math.floor(TOPE_TEXTO_TOTAL / Math.max(1, conDocs.reduce((n, x) => n + x.docs.length, 0)));
  // Si el Lector ya extrajo las características del producto (con su texto original), no hace falta mandar el documento entero: va el resumen y un tramo del texto.
  const largoTexto = (d: DocumentoOpcion) => Math.min(porDoc, d.resumen.length >= 400 ? TEXTO_CON_RESUMEN : porDoc);
  const bloqueOpciones = conDocs.map(({ o, docs }) => {
    const cab = `=== OPCIÓN P${o.id} · ${[o.marca, o.modelo].filter(Boolean).join(' ') || '(marca y modelo sin identificar)'} · proveedor: ${o.proveedor_razon_social || '-'} ===`;
    const cuerpo = docs.map(d => `[${d.etiqueta}] archivo: "${d.nombre}" · tipo: ${docOrigen(d)}\n${d.resumen ? d.resumen + '\n' : ''}${d.resumen.length >= 400 && d.texto.length > TEXTO_CON_RESUMEN ? 'TEXTO (primeras páginas; las características completas están arriba)' : 'TEXTO COMPLETO'}:\n${d.texto.slice(0, largoTexto(d))}`).join('\n\n');
    const kit = docs.some(d => d.nombre.startsWith(PREFIJO_PIEZA_KIT))
      ? '\nESTA OPCIÓN ES UN KIT: los documentos marcados «PIEZA DEL KIT» son de las piezas que lo componen (un solo ítem). Un requisito CUMPLE si alguna pieza lo acredita; si ninguna lo acredita es FALTA DATO. No marques una pieza como producto equivocado.'
      : '';
    return `${cab}${kit}\n${cuerpo}`;
  }).join('\n\n');
  const user = `FORMATO: JSON
LÍNEA ${filaId}: ${nombreLinea || ctx.nombreLinea} · ${cantidad ?? '?'} ${unidad}

REQUISITOS (texto literal de las bases, YA separados; usa estos n):
${requisitos.map(r => `${r.n}. ${ctx.requisitos.find(x => x.n === r.n)?.producto ? `[${ctx.requisitos.find(x => x.n === r.n)!.producto}] ` : ''}${r.texto}`).join('\n')}

OPCIONES Y SUS DOCUMENTOS:
${bloqueOpciones}`;

  let motor = claudeEncendido() ? MODELO_COMPARADOR_CLAUDE : MODELO_KIMI, aviso: string | null = null;
  const guardar = (opcionId: number, datos: unknown, estado: string | null, error: string | null) => pool.query(
    `INSERT INTO auditor_verificacion_tecnica (negocio_id, opcion_id, pasada, resultado_json, estado_tecnico, motor, version_prompt, error, creado_por, creado_at)
     VALUES (?, ?, 'L1', ?, ?, ?, 'v3.0', ?, ?, ?)`, [negocioId, opcionId, JSON.stringify(datos), estado, motor, error, actor.id, ahoraChileSQL()]);

  let salida: SalidaV3;
  try {
    const t0 = Date.now();
    const r = await llamarComparador(sistemaComparadorV3(), user, !!conRespaldo);
    salida = r.valor; motor = r.motor.modelo; aviso = r.aviso;
    if (aviso) console.warn(`[comparador-v3] línea ${filaId}: ${aviso}`);
    console.log(`[comparador-v3] línea ${filaId}: ${conDocs.length} opción(es), ${user.length} car. enviados, ${Math.round((Date.now() - t0) / 1000)} s, ${motor}`);
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 480);
    for (const { o } of conDocs) await guardar(o.id, {}, null, msg);
    throw new Error(`No se pudo completar la comparación técnica: ${msg}`);
  }

  const paraCodigo: OpcionParaV3[] = conDocs.map(({ o, docs }) => ({
    opcionId: o.id, marca: o.marca, modelo: o.modelo, proveedor: o.proveedor_razon_social, proveedorRut: o.proveedor_rut, docs: docs.map(d => ({ texto: d.texto, tipo: docOrigen(d) })),
    // Compras (`soloProducto`) ya exige la ficha por su lado: aquí solo se frena el Auditor.
    ...(soloProducto ? {} : { tieneFicha: docs.some(d => d.esFicha) }),
  }));
  const corridas = parsearSalidaV3(salida, requisitos, paraCodigo, !soloProducto && !!ctx.soloNombre);
  const resumen: ResumenCorridaV3 = { opciones: [], preguntas: 0, aviso };
  for (const { o } of conDocs) {
    const c = corridas.get(o.id)!;
    const guardada: GuardadaV3 = { version: 'v3.0', requisitos, opcion: c, motor, ...(aviso ? { avisoRespaldo: aviso } : {}) };
    const estado = estadoDeProducto(c.celdas, new Map());
    await guardar(o.id, guardada, estado, null);
    resumen.opciones.push({ opcionId: o.id, estado, sinFicha: c.sinFicha });
    resumen.preguntas += c.preguntas.length;
  }
  return resumen;
}

// ── Lectura: última corrida v3 por opción + confirmaciones del asistente ─────────────────────────
export interface CorridaGuardadaV3 { guardada: GuardadaV3 | null; corridoAt: string; error: string | null; fallaPosterior?: string | null }

export async function ultimasCorridasV3(negocioId: number): Promise<Map<number, CorridaGuardadaV3>> {
  const [rows] = await pool.query(
    `SELECT opcion_id, resultado_json, error, creado_at FROM auditor_verificacion_tecnica WHERE negocio_id = ? AND pasada = 'L1' AND version_prompt = 'v3.0'
        AND id IN (SELECT m FROM (SELECT MAX(id) AS m FROM auditor_verificacion_tecnica WHERE negocio_id = ? AND pasada = 'L1' AND version_prompt = 'v3.0' GROUP BY opcion_id) x)
      ORDER BY id`, [negocioId, negocioId]) as any;  // solo la última por opción: el historial completo eran cientos de KB que se descartaban
  const out = new Map<number, CorridaGuardadaV3>();
  for (const r of rows as any[]) {
    let g: GuardadaV3 | null = null;
    try { const j = JSON.parse(r.resultado_json); g = j?.version === 'v3.0' ? j : null; } catch { /* fila con error */ }
    out.set(r.opcion_id, { guardada: g, corridoAt: r.creado_at instanceof Date ? ahoraChileSQL(r.creado_at) : String(r.creado_at), error: r.error || (g ? null : 'sin resultado') });
  }
  return out;
}

/** La última comparación que SÍ salió de cada opción pedida: un intento fallido posterior no debe tapar lo que ya se sabía. */
export async function ultimasCorridasBuenasV3(negocioId: number, opcionIds: number[]): Promise<Map<number, CorridaGuardadaV3>> {
  const out = new Map<number, CorridaGuardadaV3>();
  if (!opcionIds.length) return out;
  const [rows] = await pool.query(
    `SELECT opcion_id, resultado_json, creado_at FROM auditor_verificacion_tecnica WHERE id IN (SELECT m FROM (SELECT MAX(id) AS m FROM auditor_verificacion_tecnica
        WHERE negocio_id = ? AND opcion_id IN (?) AND pasada = 'L1' AND version_prompt = 'v3.0' AND error IS NULL GROUP BY opcion_id) x)`, [negocioId, opcionIds]) as any;
  for (const r of rows as any[]) {
    try {
      const g = JSON.parse(r.resultado_json);
      if (g?.version === 'v3.0') out.set(r.opcion_id, { guardada: g, corridoAt: r.creado_at instanceof Date ? ahoraChileSQL(r.creado_at) : String(r.creado_at), error: null });
    } catch { /* fila ilegible: se ignora */ }
  }
  return out;
}

/** La comparación que manda en el Auditor: la última, o la última buena si el intento más nuevo falló (IA caída). `fallaPosterior` = por qué falló ese intento. */
export async function corridasVigentesV3(negocioId: number): Promise<Map<number, CorridaGuardadaV3>> {
  const out = await ultimasCorridasV3(negocioId);
  const buenas = await ultimasCorridasBuenasV3(negocioId, [...out].filter(([, c]) => c.error).map(([id]) => id));
  for (const [id, b] of buenas) out.set(id, { ...b, fallaPosterior: out.get(id)!.error });
  return out;
}

/** ❓ que el asistente cerró con un clic («lo confirmo»): sin respaldo, y queda quién y cuándo (el EM ve la lista). */
export async function confirmacionesTecnicas(negocioId: number): Promise<Map<number, Map<number, Confirmacion>>> {
  const [rows] = await pool.query(`SELECT opcion_id, detalle, creado_at FROM auditor_evento WHERE negocio_id = ? AND tipo = 'confirmacion_tecnica' ORDER BY id`, [negocioId]) as any;
  const out = new Map<number, Map<number, Confirmacion>>();
  for (const r of rows as any[]) {
    try {
      const d = JSON.parse(r.detalle || '{}');
      const m = out.get(r.opcion_id) || new Map<number, Confirmacion>();
      if (d.confirmada === false) m.delete(Number(d.n));
      else m.set(Number(d.n), { por: String(d.por || ''), motivo: d.motivo ? String(d.motivo) : undefined, valor: d.valor ? String(d.valor) : undefined, at: r.creado_at instanceof Date ? r.creado_at.toISOString() : String(r.creado_at) });
      out.set(r.opcion_id, m);
    } catch { /* evento mal formado: se ignora */ }
  }
  return out;
}

export async function confirmarCelda(negocioId: number, opcionId: number, n: number, confirmada: boolean, actor: { id: number; nombre: string }, motivo = '', esEM = false, valor = ''): Promise<void> {
  const [ors] = await pool.query(`SELECT estado FROM auditor_opcion WHERE id = ? AND negocio_id = ?`, [opcionId, negocioId]) as any;
  if (!(ors as any[]).length) throw new Error('La opción no existe en este negocio.');
  if (['en_aprobacion', 'aprobada'].includes((ors as any[])[0].estado)) throw new Error('La opción ya está en aprobación: pide rechazarla antes de cambiarle datos.');
  const corrida = (await corridasVigentesV3(negocioId)).get(opcionId);
  const celda = corrida?.guardada?.opcion.celdas.find(c => c.n === n);
  if (!celda) throw new Error('Ese requisito no está en la última comparación de la opción.');
  const criticidad = corrida?.guardada?.requisitos.find(r => r.n === n)?.criticidad;
  // Un CUMPLE que la segunda pasada rectificó vale como «falta dato» de una exigencia inadmisible: solo el EM lo cierra.
  const rectificada = (await ultimasSegundasPasadasV3(negocioId)).get(opcionId)?.celdas.get(n)?.estado === 'rectificada';
  const estadoReal = rectificada && (celda.estado === 'CUMPLE' || celda.estado === 'SOBRECUMPLE') ? 'FALTA_DATO' as const : celda.estado;
  // Decisión CA (1-oct-2026): ❌ y ❓ de exigencias inadmisibles = solo el EM (también para deshacerlo).
  if (cierraSoloEM(estadoReal, criticidad) && !esEM)
    throw new Error(estadoReal === 'NO_CUMPLE'
      ? 'Dar por cumplido un ❌ lo decide el Encargado de Mercado Público (EM). Pídeselo con el motivo, o cambia de producto.'
      : 'Este requisito puede dejarnos fuera de la licitación (inadmisible): lo cierra el Encargado de Mercado Público (EM), con respaldo.');
  const razon = motivo.trim().slice(0, 500);
  if (confirmada && cierraSoloEM(estadoReal, criticidad) && razon.length < 8) throw new Error('Escribe el motivo y el respaldo (por ejemplo: «el proveedor confirmó por correo que trae AM; correo adjunto en la opción»).');
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'confirmacion_tecnica', 'asistente', ?, ?)`,
    [negocioId, opcionId, JSON.stringify({ n, confirmada, por: actor.nombre, motivo: razon || undefined, valor: (confirmada && valor.trim()) ? valor.trim().slice(0, 500) : undefined, antes: celda.estado, em: esEM || undefined }), ahoraChileSQL()]);
}

// ── Respaldos de un requisito (documento o imagen que sube el asistente para complementar una celda) ──
// No cierra nada: queda adjunto a la celda (evento `respaldo_celda`) para que el EM lo vea con el «ojo» y decida.
export interface RespaldoCelda { url: string; nombre: string; nota?: string; por: string; at: string }
export async function respaldosDeCeldas(negocioId: number): Promise<Map<number, Map<number, RespaldoCelda[]>>> {
  const [rows] = await pool.query(`SELECT opcion_id, detalle, creado_at FROM auditor_evento WHERE negocio_id = ? AND tipo = 'respaldo_celda' ORDER BY id`, [negocioId]) as any;
  const out = new Map<number, Map<number, RespaldoCelda[]>>();
  for (const r of rows as any[]) {
    try {
      const d = JSON.parse(r.detalle || '{}');
      const m = out.get(r.opcion_id) || new Map<number, RespaldoCelda[]>();
      const n = Number(d.n);
      const lista = (m.get(n) || []).filter(x => x.url !== d.url);
      if (!d.quitado) lista.push({ url: String(d.url), nombre: String(d.nombre || 'respaldo'), nota: d.nota ? String(d.nota) : undefined, por: String(d.por || ''), at: r.creado_at instanceof Date ? r.creado_at.toISOString() : String(r.creado_at) });
      m.set(n, lista); out.set(r.opcion_id, m);
    } catch { /* evento mal formado: se ignora */ }
  }
  return out;
}

export async function agregarRespaldoCelda(negocioId: number, opcionId: number, n: number, url: string, nombre: string, nota: string, actor: { id: number; nombre: string }, quitar = false): Promise<void> {
  const [ors] = await pool.query(`SELECT estado FROM auditor_opcion WHERE id = ? AND negocio_id = ?`, [opcionId, negocioId]) as any;
  if (!(ors as any[]).length) throw new Error('La opción no existe en este negocio.');
  if (['en_aprobacion', 'aprobada'].includes((ors as any[])[0].estado)) throw new Error('La opción ya está en aprobación: pide rechazarla antes de cambiarle datos.');
  if (!Number.isFinite(n)) throw new Error('Falta indicar el requisito.');
  // Complemento SOLO con texto: permitido el 26-oct-2026, retirado el 28-oct-2026 (pedido del dueño): todo complemento lleva una
  // captura de dónde salió el dato. Las notas «nota:…» ya guardadas se siguen mostrando y se pueden quitar.
  if (!url && !quitar) {
    throw new Error('Adjunta una captura (imagen) de dónde sacaste el dato: una nota sola ya no basta para complementar.');
  } else if (!url.startsWith('nota:')) {
    // Multiempresa: el respaldo tiene que estar subido en el espacio de documentos de ESTE negocio (no el de otra empresa).
    const [ns] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
    const codigoDocs = await codigoDocsDeNegocio(negocioId, String((ns as any[])[0]?.licitacion_codigo ?? ''));
    const [docs] = await pool.query(`SELECT 1 FROM documentos_cache WHERE licitacion_codigo = ? AND documento_url_local = ? AND subcategoria = 'respaldos_auditor' LIMIT 1`, [codigoDocs, url]) as any;
    if (!(docs as any[]).length) throw new Error('Ese archivo no es un respaldo subido en esta licitación.');
  }
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'respaldo_celda', 'asistente', ?, ?)`,
    [negocioId, opcionId, JSON.stringify({ n, url, nombre: nombre.slice(0, 200), nota: nota.trim().slice(0, 500) || undefined, por: actor.nombre, quitado: quitar || undefined }), ahoraChileSQL()]);
}

// ── Segunda pasada de ROJOS (pasada final, al solicitar la aprobación) ───────────────────────────────
// Spec ESP §11.2 y RES: los ítems INADMISIBLE declarados CUMPLE se releen en el DOCUMENTO ORIGINAL. Si el dato no está donde se citó, el CUMPLE se cae.
export async function ultimasSegundasPasadasV3(negocioId: number): Promise<Map<number, { celdas: Map<number, SegundaPasadaCelda>; at: string }>> {
  const [rows] = await pool.query(`SELECT opcion_id, detalle, creado_at FROM auditor_evento WHERE negocio_id = ? AND tipo = 'segunda_pasada_v3' ORDER BY id`, [negocioId]) as any;
  const out = new Map<number, { celdas: Map<number, SegundaPasadaCelda>; at: string }>();
  for (const r of rows as any[]) {
    try {
      const d = JSON.parse(r.detalle || '{}');
      const cur = out.get(r.opcion_id) || { celdas: new Map<number, SegundaPasadaCelda>(), at: '' };
      for (const n of d.confirmados || []) cur.celdas.set(Number(n), { estado: 'confirmada', texto: '' });
      for (const x of d.rectificados || []) cur.celdas.set(Number(x.n), { estado: 'rectificada', texto: String(x.texto || '') });
      cur.at = r.creado_at instanceof Date ? r.creado_at.toISOString() : String(r.creado_at);
      out.set(r.opcion_id, cur);
    } catch { /* evento mal formado */ }
  }
  return out;
}

/** Cuántos rojos declarados CUMPLE de la última comparación todavía no pasaron por la segunda pasada ni los cerró el EM. */
export async function rojosPendientesDeSegundaPasada(negocioId: number, opcionId: number): Promise<number[]> {
  const corrida = (await corridasVigentesV3(negocioId)).get(opcionId);
  const g = corrida?.guardada; if (!g) return [];
  const conf = (await confirmacionesTecnicas(negocioId)).get(opcionId) ?? new Map();
  const seg = (await ultimasSegundasPasadasV3(negocioId)).get(opcionId)?.celdas ?? new Map();
  return g.requisitos.filter(r => esExigenciaRoja(r.criticidad)).map(r => r.n).filter(n => {
    const c = g.opcion.celdas.find(x => x.n === n);
    return c && (c.estado === 'CUMPLE' || c.estado === 'SOBRECUMPLE') && !conf.has(n) && !seg.has(n);
  });
}

export async function segundaPasadaRojosV3(params: { negocioId: number; opcionId: number; actor: { id: number } }): Promise<{ revisados: number; rectificados: number }> {
  const { negocioId, opcionId } = params;
  const pend = await rojosPendientesDeSegundaPasada(negocioId, opcionId);
  if (!pend.length) return { revisados: 0, rectificados: 0 };
  const g = (await corridasVigentesV3(negocioId)).get(opcionId)!.guardada!;
  const docs = await documentosDeOpcion(opcionId);
  if (!docs.length) throw new Error('La opción no tiene documentos para releer en la segunda pasada.');
  const { texto } = bloqueDocumentos(docs);
  const items = pend.map(n => ({ r: g.requisitos.find(x => x.n === n)!, c: g.opcion.celdas.find(x => x.n === n)! }));
  const user = `ÍTEMS A REVERIFICAR (INADMISIBLE, declarados CUMPLE en la primera pasada):
${items.map(({ r, c }) => `n=${r.n} · ${r.texto} · valor ofertado declarado: (no lo tomes de aquí) · ubicación citada: ${c.cita || '(sin cita)'}`).join('\n')}

DOCUMENTOS ORIGINALES:
${texto}`;
  const t0 = Date.now();
  const parsed = await llamarJSON(SYS_L2_TEC, user);
  const arr: any[] = Array.isArray(parsed?.reverificacion) ? parsed.reverificacion : [];
  if (!arr.length) throw new Error('La segunda pasada no devolvió resultados legibles: vuelve a intentarlo.');
  const rectificados: Array<{ n: number; texto: string }> = [], confirmados: number[] = [];
  for (const x of arr) {
    const n = Number(x?.n);
    if (!pend.includes(n)) continue;
    if (x.confirmado === false) rectificados.push({ n, texto: String(x.rectificacion || 'El dato no aparece donde se citó.').slice(0, 400) });
    else confirmados.push(n);
  }
  // Un ítem que el modelo no devolvió NO se da por confirmado: queda pendiente y la pasada se puede repetir.
  console.log(`[segunda-pasada-v3] opción ${opcionId}: ${pend.length} rojo(s), ${rectificados.length} rectificado(s), ${Math.round((Date.now() - t0) / 1000)} s`);
  await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'segunda_pasada_v3', 'asistente', ?, ?)`,
    [negocioId, opcionId, JSON.stringify({ confirmados, rectificados }), ahoraChileSQL()]);
  return { revisados: pend.length, rectificados: rectificados.length };
}

/** Recalcula el estado técnico de una opción a partir de su última corrida v3 y sus confirmaciones. */
export function estadoTecnicoV3(v: CorridaGuardadaV3 | undefined, conf: Map<number, Confirmacion> | undefined, segunda?: Map<number, SegundaPasadaCelda>): { resultado: ResultadoTecnico | null; corridoAt: string | null; error: string | null } {
  if (!v) return { resultado: null, corridoAt: null, error: null };
  if (v.error || !v.guardada) return { resultado: null, corridoAt: v.corridoAt, error: v.error || 'sin resultado' };
  return { resultado: construirResultadoTecnico(v.guardada, conf ?? new Map(), segunda ?? new Map()), corridoAt: v.corridoAt, error: null };
}
