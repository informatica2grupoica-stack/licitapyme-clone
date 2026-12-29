// app/lib/auditor-lector.ts
// AUDITOR · LECTOR DE RESPALDOS (PROMPT 6 v1.0). Lee UN documento (cotización, proforma, ficha…) una
// sola vez y lo convierte en campos con cita; NO evalúa nada. Los verificadores (técnico y de costo)
// trabajan sobre esta extracción, no sobre el documento crudo. Spec: docs/PROMPT_6_Lector_Respaldos_v1_0.md
//
// Pasos: (1) transcribir el archivo a texto (pdf-parse si tiene capa de texto; si no, GLM-OCR y como
// respaldo Tesseract local) → (2) una llamada de IA con el prompt del Lector → (3) guardar la salida
// en auditor_extraccion junto con el texto transcrito (para poder verificar citas después).
import { fetchSeguro } from '@/app/lib/url-segura';
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { crearChatIA as crearChatIABase } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
import { lectorClaudeActivo, leerConClaude as leerConClaudeBase, MODELO_LECTOR_CLAUDE } from '@/app/lib/lector-claude';
const crearChatIA = conModuloIA('auditor', crearChatIABase, 'lector');
const leerConClaude = conModuloIA('auditor', leerConClaudeBase, 'lector');
import { parseJsonIA, parseJsonIAConTraza, sacarCaracteresSueltos } from '@/app/lib/json-ia';
import { transcribirArchivo, leidoDeImagen, tipoDeArchivo, MARCA_OCR_COMBINADO } from '@/app/lib/lectura-archivo';
import { transcribirConVision } from '@/app/lib/lectura-vision';
import * as P from '@/app/lib/auditor-lector-prompts';
import { limpiarProveedorPropio, proveedorConForma } from '@/app/lib/auditor-complementos-core';
import { monedaDeTexto } from '@/app/lib/moneda-texto';
import { textoParaLector, MAX_TEXTO_COTIZACION, preciosAusentes, turnoDeRevision, completarProductos } from '@/app/lib/lectura-verificar';
import { leerTablaCotizacion, type LecturaTabla } from '@/app/lib/cotizacion-cuentas';
import { aplicarTabla, armarDesdeRotulos, sirveSoloConRotulos, listaDeFilas, INSTRUCCION_ROTULOS, FORMATO_ROTULOS, type RotulosIA } from '@/app/lib/auditor-lector-tabla';

export type ModoLector = 'completo' | 'comercial';
// Kimi en todo el Auditor (26-oct-2026). NO usar K2.6 sin razonar (kimi_rapido): probado 06-nov-2026 contra 8 cotizaciones ya
// leídas, en 5 no vio «PRECIO NETO»/«TOTAL NETO» (IVA quedó «no_declarado») y en una tomó el total con IVA como precio.
const MOTOR_LECTOR = 'kimi';
const MODELO_RESPALDO_GLM = 'glm-4.7';   // si Kimi falla

// ── Forma de la salida del Lector (subconjunto de PROMPT_6 Parte V.1 que usa el código) ────────────
export interface DatoConCita { valor?: string; cita?: string }
export interface ProductoLector {
  es_producto_principal?: boolean;
  comercial?: {
    precios?: Array<{ valor?: string; condicion?: string; detalle_condicion?: string; variante?: string; seleccionada?: boolean; cita?: string; numero_ambiguo?: boolean }>;
    moneda?: string; unidad_precio?: string; contenido_empaque?: string; unidades_por_empaque?: string;
    iva?: 'incluido' | 'neto' | 'no_declarado'; iva_texto_literal?: string;
    moq?: string; stock?: string; plazo_entrega?: string; tipo_dias?: string; despacho?: string; incoterm?: string;
    costos_adicionales?: Array<{ detalle?: string; monto?: string; cita?: string }>;
    garantia?: string; condiciones_generales?: Array<{ texto?: string; cita?: string }>;
  };
  producto?: {
    tipo?: string; marca?: string; modelo?: string; version?: string; sku_fabricante?: string; sku_proveedor?: string; ean?: string; procedencia?: string;
    peso?: string; largo?: string; ancho?: string; alto?: string; unidad_peso?: string; unidad_dimensiones?: string;
    accesorios_estandar?: Array<{ item?: string; texto_original?: string; cita?: string }>;
    accesorios_opcionales?: Array<{ item?: string; texto_original?: string; cita?: string }>;
    normas?: Array<{ norma?: string; texto_original?: string; cita?: string }>;
  };
  caracteristicas?: Array<{ nombre?: string; valor?: string; unidad?: string; texto_original?: string; cita?: string }>;
  /** Números de su fila comprobados con las sumas del documento (o corregidos por una persona): mandan sobre lo que diga la IA. */
  probado?: { cantidad: number; precio: number; lista?: number; descuento?: number; cargo?: boolean };
}
export interface SalidaLector {
  modo?: string;
  documento?: {
    tipo?: string; emisor?: string; formalidad?: 'formal' | 'informal'; fecha_emision?: string; vigencia?: string;
    numero?: string; idioma?: string; es_listado_web?: boolean; legibilidad?: 'completa' | 'parcial' | 'nula'; no_legible_detalle?: string;
  };
  proveedor?: {
    razon_social?: DatoConCita; nombre_fantasia?: DatoConCita; rut?: DatoConCita; id_tributario_extranjero?: DatoConCita;
    giro?: DatoConCita; direccion?: DatoConCita; comuna?: DatoConCita; region?: DatoConCita; pais?: DatoConCita;
    direccion_bodega?: DatoConCita; vendedor?: DatoConCita; telefono?: DatoConCita; celular?: DatoConCita;
    email?: DatoConCita; website?: DatoConCita; condiciones_pago?: DatoConCita;
    transferencia?: { banco?: string; tipo_cuenta?: string; numero_cuenta?: string; titular?: string; rut_titular?: string; cita?: string };
  };
  productos?: ProductoLector[];
  no_pude_leer?: Array<{ que?: string; donde?: string }>;
  observaciones?: string[];
}
/** Lo que se guarda en auditor_extraccion.extraccion_json. */
/** Tipo de cambio (CLP por 1 unidad) del día en que una persona pasó la cotización a pesos, por moneda. Queda guardado con la lectura: la conversión no cambia al día siguiente. */
export type TiposCambioLectura = Record<string, { valor: number; fecha: string; fuente: string }>;
export interface ExtraccionGuardada { modo: ModoLector; salida: SalidaLector; texto: string; metodoTexto: string; tiposCambio?: TiposCambioLectura;
  /** Una persona respondió que la cotización se queda en su moneda: no se vuelve a preguntar. */
  dejarMoneda?: boolean }

/** Monedas extranjeras que usan los productos leídos (USD, EUR, UF) con su valor de hoy. Sin fuente → esa moneda no se incluye (nunca se inventa). */
export async function tiposCambioDeLaLectura(salida: SalidaLector): Promise<TiposCambioLectura | undefined> {
  const monedas = new Set<string>();
  for (const p of salida.productos || []) {
    const m = monedaDeTexto(p.comercial?.moneda);
    if (m === 'USD' || m === 'EUR' || m === 'UF') monedas.add(m);
  }
  if (!monedas.size) return undefined;
  const { obtenerTipoCambio } = await import('@/app/lib/tipo-cambio');
  const out: TiposCambioLectura = {};
  for (const m of monedas) {
    const tc = await obtenerTipoCambio(m).catch(() => null);
    if (tc) out[m] = { valor: tc.valor, fecha: tc.fecha, fuente: tc.fuente };
  }
  return Object.keys(out).length ? out : undefined;
}

// ── 1) Transcribir el archivo ────────────────────────────────────────────────────────────────────
export { MARCA_OCR_COMBINADO };

/** @param opts.combinar re-análisis: para imágenes y PDFs escaneados junta GLM-OCR y Tesseract, porque cada uno pierde cosas distintas
 *  (caso real: una lista de precios donde GLM-OCR perdió los precios vigentes y Tesseract los tenía todos).
 *  La lectura de cada formato vive en lectura-archivo.ts, compartida con Compras. */
export async function transcribirDocumento(url: string, opts: { combinar?: boolean } = {}): Promise<{ texto: string; metodo: string; avisos?: string[]; releerConVision?: () => Promise<string>; archivo?: Buffer }> {
  const res = await fetchSeguro(url);   // la dirección puede venir de un link que trajo una persona (SSRF, QA 2026-11-27)
  if (!res.ok) throw new Error(`no se pudo descargar el documento (HTTP ${res.status})`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const nombre = decodeURIComponent(url.split('?')[0].split('/').pop() || 'documento').trim();
  const archivo = { buffer, nombre, mime: res.headers.get('content-type'), url };
  const leido = await transcribirArchivo(archivo, { combinar: opts.combinar, ocrSiTextoEscaso: true, modulo: 'auditor' });
  const tipo = tipoDeArchivo(archivo);
  if (!leidoDeImagen(leido.metodo) || (tipo !== 'pdf' && tipo !== 'imagen')) return { ...leido, archivo: buffer };
  return { ...leido, archivo: buffer, releerConVision: () => transcribirConVision(buffer, { esPdf: tipo === 'pdf', mime: archivo.mime?.startsWith('image/') ? archivo.mime : undefined, modulo: 'auditor' }) };
}

// ── 2) Prompt + llamada ──────────────────────────────────────────────────────────────────────────
function promptSistema(modo: ModoLector, esWeb = false): string {
  const instruccionModo = modo === 'comercial'
    ? `UNA FILA DE LA COTIZACIÓN = UN PRODUCTO, en el mismo orden. Si el mismo código o nombre se repite en dos filas, son DOS productos: nunca las juntes ni sumes sus cantidades.\nMODO: COMERCIAL. Extrae los bloques A, B y C completos y, del bloque D, solo tipo de producto, marca, modelo, versión, SKU del fabricante y SKU del proveedor. En "productos[].caracteristicas" deja SIEMPRE una lista vacía (no las extraigas en este modo).`
    : `MODO: COMPLETO. Extrae los bloques A, B, C, D y E.`;
  return [
    P.PARTE_I,
    ...(esWeb ? [`REGLAS PARA PÁGINAS WEB (PARTE II del prompt) — lo que recibes es la captura de texto de UNA página:\n${P.PARTE_II}`] : []),
    `LOS BLOQUES QUE EXTRAES (PARTE III del prompt):\n${P.PARTE_III}`,
    instruccionModo,
    `FORMATO DE SALIDA — responde SOLO con un objeto JSON válido con esta forma (campos vacíos = ""; listas vacías = []):\n${P.JSON_COMPLETO_COMERCIAL}`,
    `REGLAS DE FORMATO ADICIONALES:
- Cada cita es CORTA (ej. "p.1 tabla ítem 3"). No copies párrafos enteros.
- Cotizaciones con muchos ítems: un elemento de "productos" por cada ítem cotizado, con SU precio y SU cantidad; nunca mezcles datos de dos ítems. La cantidad cotizada de cada ítem va en "comercial.unidades_por_empaque" SOLO si el documento habla de empaques; la cantidad pedida NO es contenido del empaque — en ese caso anótala en "comercial.condiciones_generales" con el texto "cantidad cotizada: N".
- Un flete, despacho, instalación o envío cobrado como línea aparte NO es un producto: va en "costos_adicionales" del producto al que corresponde o, si es general, en "observaciones".
- Los números se copian tal como aparecen en el documento (no los conviertas); los montos en pesos chilenos usan punto de miles.
- Para acortar la salida, OMITE del JSON todo campo que esté vacío ("" o []): el sistema interpreta un campo ausente igual que uno vacío.
- IVA: marca "incluido" o "neto" SOLO si el documento lo dice con palabras ("IVA incluido", "+ IVA", "neto", "afecto"), y copia esa frase en "iva_texto_literal". Un pie con "I.V.A 19%" o un total de IVA no dice si los precios unitarios lo incluyen: en ese caso "no_declarado".
- No agregues texto fuera del JSON.`,
    P.PARTE_VI,
  ].join('\n\n');
}

const NOTA_OCR_COMBINADO = `NOTA: este documento trae DOS transcripciones OCR del MISMO archivo. Una puede haber perdido texto que la otra conserva (por ejemplo precios grandes o de color): usa lo que aparezca en CUALQUIERA de las dos y no inventes nada que no esté en ninguna. En una lista de precios por columnas (cada modelo o capacidad es una columna), la transcripción 2 deja los valores de una misma fila en una sola línea, en el orden de las columnas: asigna cada valor a SU columna. Un precio precedido por "ANTES" o tachado es el precio anterior, no el vigente: el vigente es el otro de esa columna. Si una columna no tiene precio vigente legible, déjalo sin precio.`;

/** El filtro de contenido de Z.AI rechazó el documento (400 «System detected potentially unsafe or sensitive content», código 1301).
 *  Caso real 26-oct-2026: la ficha de un notebook rugerizado (Getac B360, «MIL-STD-810H», «Disk Wipe») — un falso positivo que
 *  rechazan los CUATRO modelos GLM por igual, así que la cadena «solo GLM» no tiene salida. */
export function esRechazoPorFiltro(mensaje: string): boolean {
  return /unsafe or sensitive content|sensitive content|contenido (inseguro|sensible)|\b1301\b/i.test(mensaje);
}

/** Cuánto esperar a Kimi antes de pasar a GLM, según el largo del texto. Una cotización corta no necesita 4 min de Kimi: en producción
 *  (18-nov-2026) Kimi se agotaba a los 240 s con un PDF de 2,5 mil caracteres y luego GLM leía 90 s más (~5,5 min por lectura). */
export function topeKimiMs(largoTexto: number, filas = 0): number {
  // Una lista es corta de leer pero larga de responder: 84 productos en 7 mil caracteres no salían en 90 s (2422-194-LE26, 22-dic-2026).
  if (filas > 20) return 285_000;   // 90 productos tardaron 230 s
  if (largoTexto <= 8_000) return 90_000;
  if (largoTexto <= 25_000) return 150_000;
  return 240_000;
}

/** Líneas del documento con un número de 3 o más cifras (precio o código): aproxima cuántos productos trae. */
export const filasConNumero = (texto: string): number => texto.split('\n').filter(l => /\d{3}/.test(l)).length;

type ParamsLector = { messages: Array<{ role: string; content: string }>; temperature: number; stream: boolean; max_tokens: number; response_format: { type: string } };

async function llamarLector(texto: string, nombre: string, modo: ModoLector, esWeb = false, archivo?: Buffer): Promise<{ salida: SalidaLector; motor: string }> {
  const system = promptSistema(modo, esWeb);
  const combinado = texto.includes(MARCA_OCR_COMBINADO);
  const user = `${esWeb ? 'PÁGINA WEB' : 'DOCUMENTO'}: ${nombre}\n\n${combinado ? NOTA_OCR_COMBINADO + '\n\n' : ''}${esWeb ? 'TEXTO CAPTURADO DE LA PÁGINA' : 'TEXTO TRANSCRITO DEL DOCUMENTO'}:\n${textoParaLector(texto, modo === 'comercial' ? MAX_TEXTO_COTIZACION : undefined)}`;
  const params: ParamsLector = {
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    temperature: 0, stream: false, max_tokens: 12_000, response_format: { type: 'json_object' },
  };
  // Kimi manda en todo el Auditor (pedido 26-oct-2026). El Lector solo transcribe datos: Kimi con razonamiento 'low' (con 'high' una ficha
  // tardó 3 min). Si Kimi falla (caída, tiempo), se lee con GLM; el motor que leyó queda guardado en auditor_extraccion.motor.
  // GLM como respaldo puede rechazar un documento por su filtro de contenido (falso positivo, ficha Getac B360): ese error se explica claro.
  let motor = lectorClaudeActivo() ? MODELO_LECTOR_CLAUDE : MOTOR_LECTOR;
  const pedir = async (params: ParamsLector): Promise<any> => {
    if (motor === MODELO_LECTOR_CLAUDE) {
      try { return await leerConClaude(params.messages, { archivo }); }
      catch (e) { motor = MOTOR_LECTOR; console.warn(`[auditor-lector] Claude no pudo leer «${nombre}», se lee con Kimi:`, String(e).slice(0, 200)); }
    }
    if (motor !== MOTOR_LECTOR) return crearChatIA(params, { timeoutMs: 240_000, modeloPreferido: MODELO_RESPALDO_GLM, soloGlm: true });
    // max_tokens 16k: el razonamiento de Kimi gasta del MISMO presupuesto que el JSON (margen como el del comparador).
    try { return await crearChatIA({ ...params, max_tokens: 16_000, _esfuerzoKimi: 'low' }, { timeoutMs: topeKimiMs(texto.length, modo === 'comercial' && !esWeb ? filasConNumero(texto) : 0), proveedorPreferido: MOTOR_LECTOR, sinRespaldo: true }); }
    catch (e) {
      const msgKimi = (e instanceof Error ? e.message : String(e)).slice(0, 200);
      console.warn(`[auditor-lector] Kimi no pudo leer «${nombre}» (${msgKimi}): se lee con ${MODELO_RESPALDO_GLM}`);
      motor = MODELO_RESPALDO_GLM;
      try { return await crearChatIA(params, { timeoutMs: 240_000, modeloPreferido: MODELO_RESPALDO_GLM, soloGlm: true }); }
      catch (e2) {
        const msgGlm = e2 instanceof Error ? e2.message : String(e2);
        throw new Error(esRechazoPorFiltro(msgGlm)
          ? `Kimi no pudo leerlo (${msgKimi}) y el respaldo GLM lo rechazó por su filtro de contenido (falso positivo). Vuelve a intentarlo en unos minutos.`
          : `Kimi no pudo leerlo (${msgKimi}) y el respaldo GLM tampoco: ${msgGlm.slice(0, 200)}`);
      }
    }
  };
  let ultimo = '';
  const preciosDe = (s: SalidaLector) => (s.productos || []).flatMap(p => (p.comercial?.precios || []).map(x => x.valor));
  /** Precios que no están en el documento: se pregunta UNA vez más; si siguen sin estar, queda anotado para quien revisa. */
  const verificar = async (salida: SalidaLector, contenido: string): Promise<SalidaLector> => {
    let ausentes = preciosAusentes(preciosDe(salida), texto);
    if (!ausentes.length) return salida;
    try {
      const c: any = await pedir({ ...params, messages: [...params.messages, ...turnoDeRevision(contenido, ausentes.map(v => `El precio «${v}» no aparece en el documento.`))] });
      const otra = parseJsonIA<SalidaLector>(String(c.choices?.[0]?.message?.content ?? ''));
      if (otra && (otra.productos || []).length >= (salida.productos || []).length) {
        const quedan = preciosAusentes(preciosDe(otra), texto);
        if (quedan.length < ausentes.length) { salida = otra; ausentes = quedan; }
      }
    } catch (e) { console.warn('[auditor-lector] segunda pasada falló:', String(e).slice(0, 150)); }
    if (ausentes.length) salida.observaciones = [...(salida.observaciones || []), `Revisar precio: ${ausentes.join(', ')} no aparece escrito en el documento.`];
    return salida;
  };
  const interpretar = (completion: any): { parsed: SalidaLector | null; cortada: boolean } => {
    const contenido = String(completion.choices?.[0]?.message?.content ?? '');
    const suelto = sacarCaracteresSueltos<SalidaLector>(contenido);
    const { valor, reparado } = suelto ? { valor: suelto, reparado: false } : parseJsonIAConTraza<SalidaLector>(contenido);
    return { parsed: valor, cortada: reparado || completion.choices?.[0]?.finish_reason === 'length' };
  };
  for (let intento = 1; intento <= 2; intento++) {
    const completion: any = await pedir(params);
    const contenido = String(completion.choices?.[0]?.message?.content ?? '');
    const { parsed, cortada } = interpretar(completion);
    // Una ficha larga (catálogo) cortada solo se completa con Claude: con Kimi queda como estaba.
    if (parsed && cortada && (modo === 'comercial' || motor === MODELO_LECTOR_CLAUDE) && !esWeb && (parsed.productos?.length ?? 0) > 1) parsed.productos = await completarProductos({ productos: parsed.productos!, cortada }, async leidos => {
      const ult = leidos[leidos.length - 1];
      const c: any = await pedir({ ...params, messages: [...params.messages, { role: 'user', content: `Tu respuesta anterior se cortó por largo. Ya tengo los primeros ${leidos.length} productos del documento, en orden; el último que tengo es «${[ult.producto?.tipo, ult.producto?.marca, ult.producto?.modelo, ult.producto?.sku_proveedor].filter(Boolean).join(' ')}» a ${ult.comercial?.precios?.[0]?.valor ?? 'sin precio'}. Responde SOLO {"productos":[…]} con los que vienen DESPUÉS de ese, en el mismo orden y formato, sin repetir ninguno. Si no queda ninguno: {"productos":[]}.` }] });
      const sig = interpretar(c);
      return { productos: sig.parsed?.productos ?? [], cortada: sig.cortada || !sig.parsed };
    }).catch(e => {
      if (modo === 'comercial') throw e;
      // Una ficha a medias sirve más que ninguna, pero se dice que quedó incompleta.
      parsed.observaciones = [...(parsed.observaciones || []), 'El documento es muy largo y la lectura quedó incompleta: revisa la ficha original.'];
      return parsed.productos!;
    });
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) return { salida: await verificar(parsed, contenido), motor };
    ultimo = `finish=${completion.choices?.[0]?.finish_reason} largo=${contenido.length}`;
    console.warn(`[auditor-lector] intento ${intento}: respuesta no interpretable (${ultimo})`);
  }
  throw new Error(`el modelo no devolvió una respuesta interpretable (${ultimo})`);
}

/** La tabla ya se comprobó con código: la IA solo nombra las filas. null = respuesta no confiable, se hace la lectura completa. */
async function nombrarFilas(tabla: LecturaTabla, texto: string, nombre: string): Promise<{ salida: SalidaLector; motor: string } | null> {
  const system = [P.PARTE_I, `LOS BLOQUES QUE EXTRAES (PARTE III del prompt):\n${P.PARTE_III}`, `FORMATO COMPLETO (para "documento", "proveedor" y "otros_productos"):\n${P.JSON_COMPLETO_COMERCIAL}`,
    INSTRUCCION_ROTULOS, `FORMATO DE SALIDA — responde SOLO con este objeto JSON, omitiendo los campos vacíos:\n${FORMATO_ROTULOS}`].join('\n\n');
  const user = `DOCUMENTO: ${nombre}\n\nFILAS YA LEÍDAS (${tabla.filas.length}):\n${listaDeFilas(tabla)}\n\nTEXTO TRANSCRITO DEL DOCUMENTO:\n${textoParaLector(texto, MAX_TEXTO_COTIZACION)}`;
  try {
    const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
    let motor = MODELO_RESPALDO_GLM;
    const conGlm = () => crearChatIA({ messages, temperature: 0, stream: false, max_tokens: 12_000, response_format: { type: 'json_object' } },
      { timeoutMs: 150_000, modeloPreferido: MODELO_RESPALDO_GLM, soloGlm: true });
    const c: any = lectorClaudeActivo()
      ? await leerConClaude(messages).then(r => { motor = MODELO_LECTOR_CLAUDE; return r; }).catch(e => { console.warn(`[auditor-lector] Claude no pudo nombrar las filas de «${nombre}»:`, String(e).slice(0, 200)); return conGlm(); })
      : await conGlm();
    const { valor, reparado } = parseJsonIAConTraza<RotulosIA>(String(c.choices?.[0]?.message?.content ?? ''));
    const r = !valor || reparado || c.choices?.[0]?.finish_reason === 'length' ? { error: 'respuesta cortada o no interpretable' } : armarDesdeRotulos(tabla, valor, texto);
    if ('salida' in r) return { salida: r.salida, motor: `codigo+${motor}` };
    console.warn(`[auditor-lector] «${nombre}»: nombres descartados (${r.error}), se lee completo`);
  } catch (e) { console.warn(`[auditor-lector] «${nombre}»: no se pudieron nombrar las filas (${String(e).slice(0, 150)}), se lee completo`); }
  return null;
}

/** Lee un texto con el Lector SIN guardar nada (diagnóstico desde scripts/scratch: probar un documento que falló sin tocar la BD). */
export const leerSinGuardar = (texto: string, nombre: string, modo: ModoLector = 'completo') => llamarLector(texto, nombre, modo);

// ── 3) Leer y guardar ────────────────────────────────────────────────────────────────────────────
/** Archivo → texto → datos, SIN guardar. Si salió de una imagen y los precios no cuadran (o no salió ningún producto), se relee mirando la hoja. */
export async function leerDocumento(url: string, nombre: string, modo: ModoLector = 'comercial', combinar = false): Promise<{ salida: SalidaLector; motor: string; texto: string; metodo: string }> {
  const t = await transcribirDocumento(url, { combinar });
  let { texto, metodo } = t;
  if (modo === 'comercial' && texto.length > MAX_TEXTO_COTIZACION) t.avisos = [...(t.avisos || []), 'El documento es demasiado largo y no entró completo: divídelo en archivos más cortos.'];
  // Primero el código: si la tabla de la cotización se comprueba con sus propias sumas, los números quedan fijos y la IA solo nombra las filas.
  const tabla = modo === 'comercial' ? leerTablaCotizacion(texto) : null;
  if (tabla?.probada) {
    const leida = (sirveSoloConRotulos(tabla, texto) ? await nombrarFilas(tabla, texto, nombre) : null) ?? await llamarLector(texto, nombre, modo, false, t.archivo);
    const salida = aplicarTabla(leida.salida, tabla).salida;
    if (t.avisos?.length) salida.observaciones = [...(salida.observaciones || []), ...t.avisos];
    return { salida, motor: leida.motor, texto, metodo };
  }
  let { salida, motor } = await llamarLector(texto, nombre, modo, false, t.archivo);
  const malos = (s: SalidaLector, doc: string) => preciosAusentes((s.productos || []).flatMap(p => (p.comercial?.precios || []).map(x => x.valor)), doc).length;
  if (t.releerConVision && (malos(salida, texto) > 0 || !(salida.productos || []).length)) {
    const visto = await t.releerConVision();
    if (visto.length >= 50) {
      try {
        const otra = await llamarLector(visto, nombre, modo, false, t.archivo);
        const n = (otra.salida.productos || []).length;
        if (n >= (salida.productos || []).length && n > 0 && malos(otra.salida, visto) <= malos(salida, texto)) { salida = otra.salida; motor = otra.motor; texto = visto; metodo = 'vision'; }
      } catch (e) { console.warn('[auditor-lector] relectura con visión falló:', String(e).slice(0, 150)); }
    }
  }
  if (t.avisos?.length) salida.observaciones = [...(salida.observaciones || []), ...t.avisos];
  return { salida, motor, texto, metodo };
}

/** Lee un documento con el Lector y guarda la extracción (o el error) en auditor_extraccion. Devuelve el
 *  id de la extracción. Nunca lanza: si la lectura falla, queda una fila con `error` para que la pantalla
 *  muestre por qué y permita reintentar. */
export async function leerYGuardarDocumento(params: {
  negocioId: number; url: string; nombre: string; modo?: ModoLector;
  opcionId?: number | null; respaldoId?: number | null;
  /** Re-análisis: transcribe con los dos OCR y los junta (ver transcribirDocumento). */
  combinarOCR?: boolean;
  /** Re-análisis: lo que ya se respondió sobre pasar la cotización a pesos. */
  moneda?: Pick<ExtraccionGuardada, 'tiposCambio' | 'dejarMoneda'>;
}): Promise<{ id: number; error: string | null }> {
  const { negocioId, url, nombre, modo = 'comercial', opcionId = null, respaldoId = null, combinarOCR = false } = params;
  const ahora = ahoraChileSQL();
  try {
    const { salida, motor, texto, metodo } = await leerDocumento(url, nombre, modo, combinarOCR);
    proveedorConForma(salida);
    // «Señores / Razón social: Comercial MP SpA» es el CLIENTE de la cotización (nosotros), no el proveedor (casos GETAC y horno Unox, 26-oct-2026).
    try {
      const [propias] = await pool.query(`SELECT e.rut, e.razon_social FROM empresas e JOIN negocios n ON n.cliente_id = e.cliente_id WHERE n.id = ?`, [negocioId]) as any;
      limpiarProveedorPropio(salida, propias as any[]);
    } catch { /* sin tabla de empresas: se guarda tal cual */ }
    const guardada: ExtraccionGuardada = { modo, salida, texto: textoParaLector(texto, modo === 'comercial' ? MAX_TEXTO_COTIZACION : undefined), metodoTexto: metodo, ...params.moneda };
    const [ins] = await pool.query(
      `INSERT INTO auditor_extraccion (negocio_id, documento_url, documento_nombre, opcion_id, respaldo_id, modo, extraccion_json, motor, creado_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [negocioId, url, nombre, opcionId, respaldoId, modo, JSON.stringify(guardada), motor, ahora],
    ) as any;
    return { id: ins.insertId as number, error: null };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 480);
    console.error('[auditor-lector] falló la lectura de', nombre, '→', msg);
    const [ins] = await pool.query(
      `INSERT INTO auditor_extraccion (negocio_id, documento_url, documento_nombre, opcion_id, respaldo_id, modo, extraccion_json, motor, error, creado_at)
       VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`,
      [negocioId, url, nombre, opcionId, respaldoId, modo, MOTOR_LECTOR, msg, ahora],
    ) as any;
    return { id: ins.insertId as number, error: msg };
  }
}

/** Igual que leerYGuardarDocumento pero para el TEXTO de una captura de link (el modelo no navega: el sistema ya visitó
 *  la página y guardó la captura). La extracción queda ligada a la opción y al respaldo del link. */
export async function leerYGuardarPaginaWeb(params: {
  negocioId: number; url: string; titulo: string; texto: string; modo?: ModoLector; opcionId?: number | null; respaldoId?: number | null;
}): Promise<{ id: number; error: string | null }> {
  const { negocioId, url, titulo, texto, modo = 'completo', opcionId = null, respaldoId = null } = params;
  const ahora = ahoraChileSQL();
  try {
    if (!texto || texto.trim().length < 80) throw new Error('la página no entregó texto legible (¿bloquea navegadores automáticos o pide iniciar sesión?)');
    const { salida, motor } = await llamarLector(texto, `${titulo || url} (${url})`, modo, true);
    const guardada: ExtraccionGuardada = { modo, salida, texto: textoParaLector(texto), metodoTexto: 'captura-web' };
    const [ins] = await pool.query(
      `INSERT INTO auditor_extraccion (negocio_id, documento_url, documento_nombre, opcion_id, respaldo_id, modo, extraccion_json, motor, creado_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [negocioId, url.slice(0, 1000), (titulo || url).slice(0, 300), opcionId, respaldoId, modo, JSON.stringify(guardada), motor, ahora]) as any;
    return { id: ins.insertId as number, error: null };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 480);
    console.error('[auditor-lector] falló la lectura de la página', url, '→', msg);
    const [ins] = await pool.query(
      `INSERT INTO auditor_extraccion (negocio_id, documento_url, documento_nombre, opcion_id, respaldo_id, modo, extraccion_json, motor, error, creado_at)
       VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`,
      [negocioId, url.slice(0, 1000), (titulo || url).slice(0, 300), opcionId, respaldoId, modo, MOTOR_LECTOR, msg, ahora]) as any;
    return { id: ins.insertId as number, error: msg };
  }
}

export async function extraccionPorId(id: number): Promise<{ id: number; negocioId: number | null; documentoUrl: string | null; documentoNombre: string | null; error: string | null; creadoAt: string; data: ExtraccionGuardada | null } | null> {
  const [rows] = await pool.query(
    `SELECT id, negocio_id, documento_url, documento_nombre, extraccion_json, error, creado_at FROM auditor_extraccion WHERE id = ?`, [id]) as any;
  const r = (rows as any[])[0];
  if (!r) return null;
  let data: ExtraccionGuardada | null = null;
  try { const j = JSON.parse(r.extraccion_json); data = j?.salida ? j : null; proveedorConForma(data?.salida); } catch { /* legado / vacío */ }
  return { id: r.id, negocioId: r.negocio_id, documentoUrl: r.documento_url, documentoNombre: r.documento_nombre, error: r.error, creadoAt: String(r.creado_at), data };
}

/** Varias extracciones en UNA consulta (el panel del Auditor las necesita todas: una consulta por extracción contra la base remota tardaba segundos). */
export async function extraccionesPorIds(ids: number[]): Promise<Map<number, { id: number; documentoUrl: string | null; documentoNombre: string | null; error: string | null; data: ExtraccionGuardada | null }>> {
  const out = new Map<number, { id: number; documentoUrl: string | null; documentoNombre: string | null; error: string | null; data: ExtraccionGuardada | null }>();
  const unicos = [...new Set(ids.filter(n => Number.isFinite(n)))];
  if (unicos.length === 0) return out;
  const [rows] = await pool.query(`SELECT id, documento_url, documento_nombre, extraccion_json, error FROM auditor_extraccion WHERE id IN (?)`, [unicos]) as any;
  for (const r of rows as any[]) {
    let data: ExtraccionGuardada | null = null;
    try { const j = JSON.parse(r.extraccion_json); data = j?.salida ? j : null; proveedorConForma(data?.salida); } catch { /* legado / vacío */ }
    out.set(r.id, { id: r.id, documentoUrl: r.documento_url, documentoNombre: r.documento_nombre, error: r.error, data });
  }
  return out;
}
