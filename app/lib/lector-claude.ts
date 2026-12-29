// app/lib/lector-claude.ts
// LECTOR DE COTIZACIONES Y FICHAS CON CLAUDE HAIKU (pedido del dueño, 23-dic-2026). Manda el PDF o la foto ORIGINAL a la API junto con el texto ya
// transcrito, y devuelve la respuesta con la misma forma que crearChatIA para que las comprobaciones de cada lector no cambien.
// ENCENDIDO por defecto (dueño, 24-dic-2026) en Negocios y Compras si hay ANTHROPIC_API_KEY; LECTOR_DOCUMENTOS=kimi lo apaga sin tocar código.
// Si falla o la cuenta no tiene saldo, quien llama sigue con Kimi y después GLM, como antes. Lee cotizaciones y fichas, y hace el pareo.
// Haiku NO compara la ficha con las bases (en la prueba dio CUMPLE a una llave de latón donde pedían bronce): eso, y solo
// eso, va con Sonnet, MODELO_COMPARADOR_CLAUDE (dueño, 24-dic-2026), en `auditor-comparador-v3.ts`. La revisión del costo va con Haiku.
// Medido con 727202-72-LP26: esfuerzo `low` y 32.000 tokens de salida (con `medium` se cortaba); la cuenta permite 80.000 tokens de salida por minuto,
// por eso el cupo. Multiempresa: la llave es una sola (.env, la de Grupo ICA), igual que las demás IA; el tope mensual por cliente se respeta.
import Anthropic from '@anthropic-ai/sdk';
import { conCupo } from '@/app/lib/cupo-ia';
import { registrarUsoIA } from '@/app/lib/ia-uso';
import { cortadaPorSaldo, esMensajeSinSaldo, marcarSinSaldo } from '@/app/lib/ia-saldo';

export const MODELO_LECTOR_CLAUDE = process.env.LECTOR_CLAUDE_MODELO || 'claude-haiku-5-5';
export const MODELO_COMPARADOR_CLAUDE = 'claude-sonnet-5-6';
const MAX_SALIDA = 32_000;
const MAX_A_LA_VEZ = 6;
/** Un catálogo largo como imagen pasa de 100.000 tokens (ahí Haiku cobra 5 veces más): de esos se manda solo el texto. */
const MAX_PAGINAS = 30;
const MAX_BYTES = 20_000_000;
const MAX_BYTES_IMAGEN = 7_000_000;

/** Encendido por configuración, tenga o no saldo ahora. */
export const claudeEncendido = (): boolean => (process.env.LECTOR_DOCUMENTOS?.trim() || 'claude') === 'claude' && !!process.env.ANTHROPIC_API_KEY;
export const lectorClaudeActivo = (): boolean => claudeEncendido() && !cortadaPorSaldo('claude');

export interface MensajeIA { role: string; content: string }
export interface RespuestaIA { choices: Array<{ message: { content: string }; finish_reason: 'stop' | 'length' }> }

/** US$ de una llamada a Haiku 5.5: 0,10 / 0,50 por millón; sobre 100.000 tokens de entrada, 5 veces más. */
export const costoHaiku = (entrada: number, salida: number): number => (entrada * 0.1 + salida * 0.5) * (entrada > 100_000 ? 5 : 1) / 1_000_000;

/** US$ de una llamada según el modelo. Sonnet 5.6: 2 / 10 por millón. */
export const costoClaude = (modelo: string, entrada: number, salida: number): number =>
  modelo.includes('sonnet') ? (entrada * 2 + salida * 10) / 1_000_000 : costoHaiku(entrada, salida);

export function tipoParaClaude(b: Buffer): 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | null {
  const i = b.subarray(0, 12).toString('latin1');
  if (b.subarray(0, 1024).includes('%PDF')) return 'application/pdf';
  if (i.startsWith('\x89PNG')) return 'image/png';
  if (i.startsWith('\xFF\xD8')) return 'image/jpeg';
  if (i.startsWith('RIFF') && i.endsWith('WEBP')) return 'image/webp';
  return i.startsWith('GIF8') ? 'image/gif' : null;
}

/** ¿Se puede mandar esta imagen? La API acepta hasta 10 MB por imagen ya codificada en base64 (~7,5 MB de archivo). */
export const hojaSirveParaClaude = (b: Buffer): boolean => tipoParaClaude(b) != null && b.length <= MAX_BYTES_IMAGEN;

/** El archivo como bloque para Claude; null = no se puede o no conviene mandarlo (Excel, Word, catálogo largo): va solo el texto. */
async function bloqueDelArchivo(archivo: Buffer): Promise<Anthropic.ContentBlockParam | null> {
  const mime = tipoParaClaude(archivo);
  if (!mime || archivo.length > (mime === 'application/pdf' ? MAX_BYTES : MAX_BYTES_IMAGEN)) return null;
  const data = archivo.toString('base64');
  if (mime !== 'application/pdf') return { type: 'image', source: { type: 'base64', media_type: mime, data } };
  try {
    const mupdf = await import('mupdf');
    if (mupdf.Document.openDocument(archivo, 'application/pdf').countPages() > MAX_PAGINAS) return null;
  } catch { return null; }
  return { type: 'document', source: { type: 'base64', media_type: mime, data } };
}

/** ¿Claude puede recibir el archivo entero? Si no, la pregunta le llegaría sin documento. */
export const originalSirveParaClaude = async (b: Buffer): Promise<boolean> => (await bloqueDelArchivo(b)) != null;

/** Los mensajes de LICITANK (system + user, estilo OpenAI) → los de Claude, con el documento original en el primer turno de la persona. */
export function armarMensajes(mensajes: MensajeIA[], documento: Anthropic.ContentBlockParam | null): { system: string; messages: Anthropic.MessageParam[] } {
  const messages: Anthropic.MessageParam[] = mensajes.filter(m => m.role !== 'system').map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
  const primero = messages.find(m => m.role === 'user');
  if (documento && primero) primero.content = [documento, { type: 'text', text: String(primero.content) }];
  return { system: mensajes.filter(m => m.role === 'system').map(m => m.content).join('\n\n'), messages };
}

/** `topeMs`: corta la llamada completa, con sus reintentos (sin contar la espera en la fila). */
export async function leerConClaude(mensajes: MensajeIA[], opts: { archivo?: Buffer | null; esfuerzo?: 'low' | 'medium'; modelo?: string; topeMs?: number } = {}, cliente?: Anthropic): Promise<RespuestaIA> {
  await (await import('@/app/lib/medidor-cliente')).verificarTopeIA();
  const { system, messages } = armarMensajes(mensajes, opts.archivo ? await bloqueDelArchivo(opts.archivo) : null);
  const api = cliente ?? new Anthropic({ maxRetries: 5, timeout: 240_000 });
  const modelo = opts.modelo ?? MODELO_LECTOR_CLAUDE;
  return conCupo(modelo === MODELO_LECTOR_CLAUDE ? 'claude-lector' : `claude-${modelo}`, MAX_A_LA_VEZ, async () => {
    const t0 = Date.now();
    const m = await api.messages.stream({ model: modelo, max_tokens: MAX_SALIDA, ...(system ? { system } : {}), messages, output_config: { effort: opts.esfuerzo ?? 'low' } },
      opts.topeMs ? { signal: AbortSignal.timeout(opts.topeMs) } : undefined).finalMessage()
      .catch(e => { if (esMensajeSinSaldo(String(e?.message ?? e))) marcarSinSaldo('claude'); throw e; });
    const { input_tokens: entrada, output_tokens: salida } = m.usage;
    registrarUsoIA({ modelo, respaldo: false, tokensIn: entrada, tokensOut: salida, costoUSD: costoClaude(modelo, entrada, salida), ms: Date.now() - t0 });
    if (m.stop_reason !== 'end_turn' && m.stop_reason !== 'max_tokens') throw new Error(`Claude no terminó la respuesta (${m.stop_reason})`);
    const texto = m.content.map(c => (c.type === 'text' ? c.text : '')).join('');
    return { choices: [{ message: { content: texto }, finish_reason: m.stop_reason === 'max_tokens' ? 'length' : 'stop' }] };
  });
}

/** Claude primero; si está apagado o falla, `respaldo` (Kimi → GLM). Para las preguntas de puro texto del pareo. */
export async function claudeORespaldo<T>(preguntar: () => Promise<T>, respaldo: () => Promise<T>, para: string): Promise<T> {
  if (lectorClaudeActivo()) {
    try { return await preguntar(); }
    catch (e) { console.warn(`[${para}] Claude falló, sigue el respaldo:`, String(e).slice(0, 200)); }
  }
  return respaldo();
}
