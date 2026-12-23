// app/lib/auditor-costo-ia.ts
// AUDITOR · VERIFICADOR DE COSTO con IA (Prompt 5 v2.0, llamada L1-C) — datos y llamada al modelo. Server-only.
// Corre sobre el texto completo de los respaldos de costo (cotización, link, informal…): UNA consulta por cotización, con todas las opciones que salen
// de ella (hasta el 23-dic-2026 era una por opción y la misma cotización se pagaba entera por cada producto: 583 consultas para 115 documentos). El modelo aporta lo que las reglas de código no ven
// (costos ocultos V5, unidad/empaque V2, producto distinto V1, plazo V8) y la AYUDA de cinco campos; pasa por `evaluarCostoIA`, que exige cita literal y
// nunca le deja decidir un bloqueo. Cada corrida queda guardada (historial) en auditor_verificacion_costo, con `tipo_ia` para distinguirla de la búsqueda de mercado.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { crearChatIA as crearChatIABase } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
const crearChatIA = conModuloIA('auditor', crearChatIABase, 'costo');
import { parseJsonIA } from '@/app/lib/json-ia';
import { extraccionesPorIds } from '@/app/lib/auditor-lector';
import { lotesDeCosto } from '@/app/lib/auditor-costo-lotes';
import { evaluarCostoIA, salidaPorOpcion, type ResultadoCostoIA, type SalidaCostoIA, type SalidaLoteCostoIA } from '@/app/lib/auditor-costo-ia-core';
import * as P from '@/app/lib/auditor-costo-v2-prompts';
import type { Alerta } from '@/app/lib/auditor-compras-core';

const TOPE_POR_DOC = 14_000, TOPE_TOTAL = 34_000;

const CONTRATO = `{
  "generales": {
    "V5_costos_ocultos": [ { "tipo": "despacho | precio_desde | oferta_temporal | precio_tarjeta | volumen_minimo | accesorio | cargo_adicional", "detalle": "", "monto": "", "cita": "frase LITERAL" } ],
    "V8_plazo": { "plazo_proveedor": "", "tipo_dias": "habiles | corridos | no_declarado", "cita": "frase LITERAL" }
  },
  "opciones": [ {
    "id": "P123",
    "verificaciones": {
      "V1_identidad": { "estado": "OK | NO_COINCIDE | NO_VERIFICABLE", "marca_respaldo": "", "modelo_respaldo": "", "cita": "frase LITERAL del documento" },
      "V2_unidad": { "estado": "OK | ERROR | NO_DECLARADO", "detalle": "qué está mal (caja vs unidad, kit vs pieza, cantidad, mínimo de compra…)", "cita": "frase LITERAL" },
      "V5_costos_ocultos": [],
      "V8_plazo": {}
    },
    "ayuda": { "diagnostico": "", "causa_probable": "", "pregunta_proveedor": "", "accion_concreta": "", "datos_para_impacto": "" }
  } ],
  "no_pude_leer": [ { "respaldo": "", "que": "", "donde": "" } ]
}`;

export function sistemaCostoIA(): string {
  return `${P.PARTE_I}

EN ESTA LLAMADA haces SOLO cuatro verificaciones: V1 (identidad), V2 (unidad y cantidad), V5 (costos ocultos) y V8 (plazo). El SISTEMA ya hizo por código V3 (IVA y moneda), V4 (precio y margen), V6, V7, V9, V10 y V11, y te entrega abajo lo que detectó: no lo repitas, complétalo. NO calcules ni decidas bloqueos ni veredicto.

VERIFICACIONES (PARTE IV del prompt):
${P.PARTE_IV}

SALIDA DE AYUDA (PARTE VII del prompt) — solo para las opciones que el sistema dice que NO quedaron verificadas; en las verificadas omite "ayuda":
${P.PARTE_VII}

REGLAS DE ESTA IMPLEMENTACIÓN:
- Vienen una o más OPCIONES que salen de los MISMOS documentos. Devuelve un elemento de "opciones" por CADA una, con su "id" tal cual, sin saltarte ninguna, y júzgala solo con la línea del documento que le corresponde: nunca le cargues a una el precio, la unidad o el defecto de otra.
- Lo que vale para todo el documento (despacho, validez, forma de pago, plazo de entrega general) va UNA vez en "generales" y no se repite en las opciones. Antes de dejar "generales" vacío revisa el encabezado y el pie: flete cobrado aparte, entrega o despacho solo para ciertas comunas o ciudades, precios que vencen en pocos días o que dependen de un descuento. En la opción va solo lo propio de ese producto.
- Cada hallazgo lleva una "cita": una frase LITERAL copiada del documento (mínimo 2 palabras, tal cual está escrita). Si no puedes citarla textualmente, NO la reportes: el sistema descarta lo que no tiene cita verificable.
- En V5 reporta SOLO lo que el documento cobra aparte o condiciona (despacho no incluido, precio "desde", oferta con término, precio con tarjeta, mínimo de compra, accesorio obligatorio no cotizado, instalación/armado/seguro). No inventes.
- Si no hay nada que reportar en una verificación, devuélvela con estado "OK" o lista vacía.
- La "pregunta_proveedor" debe entenderse sola: nombra el producto (marca y modelo) y el dato. En español.

FORMATO DE SALIDA — responde SOLO con un objeto JSON válido con esta forma:
${CONTRATO}

AUTOCHEQUEO ANTES DE ENTREGAR (PARTE XII del prompt; lo que no aplique a esta llamada, ignóralo):
${P.PARTE_XII}`;
}

type DocCosto = { etiqueta: string; tipo: string; nombre: string; texto: string; extraccionId: number };
/** Texto completo de los respaldos de COSTO de cada opción (las fichas técnicas no llevan precio: no cuentan aquí). */
export async function respaldosDeCosto(opcionIds: number[]): Promise<Map<number, DocCosto[]>> {
  const out = new Map<number, DocCosto[]>(opcionIds.map(id => [id, []]));
  if (!opcionIds.length) return out;
  const [rs] = await pool.query(
    `SELECT id, opcion_id, tipo, extraccion_id, documento_nombre, sostiene_costo FROM auditor_respaldo WHERE opcion_id IN (?) AND vigente = 1 AND tipo <> 'ficha_tecnica' AND extraccion_id IS NOT NULL ORDER BY sostiene_costo DESC, id DESC`, [opcionIds]) as any;
  const extracciones = await extraccionesPorIds((rs as any[]).map(r => Number(r.extraccion_id)));
  for (const r of rs as any[]) {
    const docs = out.get(Number(r.opcion_id))!, ex = extracciones.get(Number(r.extraccion_id));
    if (!ex?.data?.texto || docs.some(d => d.extraccionId === ex.id)) continue;
    docs.push({ etiqueta: `R${docs.length + 1}`, tipo: r.tipo, nombre: r.documento_nombre || ex.documentoNombre || 'documento', texto: ex.data.texto, extraccionId: ex.id });
  }
  return out;
}

export interface CorridaCostoIA { creadoAt: string; resultado: ResultadoCostoIA | null; error: string | null }
export interface OpcionParaCosto {
  opcionId: number;
  linea: { detalle: string; unidad: string; cantidad: number | null; costeadoNeto: number | null };
  opcion: { marca: string | null; modelo: string | null; proveedor: string | null; veredicto: string };
  alertasCodigo: Alerta[]; bloqueosCodigo: Array<{ codigo: string; mensaje: string }>;
}

const hayProblema = (o: OpcionParaCosto) => o.opcion.veredicto !== 'VERIFICADO';

function bloqueOpcion(o: OpcionParaCosto): string {
  const { linea, opcion } = o;
  const yaDetectado = [...o.bloqueosCodigo.map(b => `BLOQUEA ${b.codigo}: ${b.mensaje}`), ...o.alertasCodigo.filter(a => a.nivel !== 'info').map(a => `ALERTA ${a.codigo}: ${a.mensaje}`)];
  return `=== OPCIÓN P${o.opcionId} ===
LÍNEA DE LA LICITACIÓN: ${linea.detalle} · unidad ${linea.unidad} · cantidad ${linea.cantidad ?? '?'} · costeado (neto por unidad): ${linea.costeadoNeto != null ? '$' + Math.round(linea.costeadoNeto).toLocaleString('es-CL') : 'sin costear'}
OPCIÓN: marca ${opcion.marca || '(sin identificar)'} · modelo ${opcion.modelo || '(sin identificar)'} · proveedor ${opcion.proveedor || '-'}
VEREDICTO QUE YA CALCULÓ EL SISTEMA: ${opcion.veredicto}${hayProblema(o) ? ' (la opción NO quedó verificada: entrega la ayuda de cinco campos)' : ' (verificada: sin ayuda)'}
LO QUE EL SISTEMA YA DETECTÓ POR CÓDIGO (no lo repitas):
${yaDetectado.length ? yaDetectado.map(x => '- ' + x).join('\n') : '- (nada)'}`;
}

/** Una consulta a la IA para opciones que comparten los mismos documentos. No guarda nada. Las que el modelo se salta se preguntan una vez más. */
export async function consultarCostoIA(docs: DocCosto[], opciones: OpcionParaCosto[]): Promise<Map<number, { resultado: ResultadoCostoIA; salida: SalidaCostoIA } | { error: string }>> {
  const porDoc = Math.min(TOPE_POR_DOC, Math.floor(TOPE_TOTAL / docs.length));
  const bloque = docs.map(d => `[${d.etiqueta}] ${d.tipo.replace(/_/g, ' ')} · "${d.nombre}"\nTEXTO COMPLETO:\n${d.texto.slice(0, porDoc)}`).join('\n\n');
  const textoParaCitas = docs.map(d => d.texto.slice(0, porDoc)).join('\n');
  const salidas = new Map<number, SalidaCostoIA>();
  let error = 'el modelo no devolvió una respuesta interpretable';
  try {
    for (let intento = 1; intento <= 2 && salidas.size < opciones.length; intento++) {
      const faltan = opciones.filter(o => !salidas.has(o.opcionId));
      // Los documentos van primero: si la cotización ocupa varios lotes, el comienzo es igual y Kimi lo cobra como repetido (más barato).
      const user = `RESPALDOS DE COSTO (los mismos para todas las opciones):\n${bloque}\n\nOPCIONES A VERIFICAR (${faltan.length}):\n\n${faltan.map(bloqueOpcion).join('\n\n')}`;
      const completion: any = await crearChatIA({
        messages: [{ role: 'system', content: sistemaCostoIA() }, { role: 'user', content: user }],
        temperature: 0, stream: false, max_tokens: 12_000 + 1_500 * (faltan.length - 1), response_format: { type: 'json_object' },
      }, { timeoutMs: 240_000, proveedorPreferido: 'kimi' });
      const lote = parseJsonIA<SalidaLoteCostoIA>(String(completion.choices?.[0]?.message?.content ?? ''));
      for (const [id, s] of salidaPorOpcion(lote, faltan.map(o => o.opcionId))) salidas.set(id, s);
    }
  } catch (e) { error = (e instanceof Error ? e.message : String(e)).slice(0, 300); }
  return new Map(opciones.map(o => {
    const salida = salidas.get(o.opcionId);
    return [o.opcionId, salida ? { salida, resultado: evaluarCostoIA(salida, textoParaCitas, o.alertasCodigo, hayProblema(o)) } : { error: `No se pudo consultar a la IA: ${error}` }];
  }));
}

/** Verifica el costo de varias opciones y guarda una corrida por cada una. */
export async function verificarCostoIAOpciones(params: { negocioId: number; actor: { id: number }; opciones: OpcionParaCosto[] }): Promise<Map<number, CorridaCostoIA>> {
  const { negocioId, actor, opciones } = params;
  const out = new Map<number, CorridaCostoIA>();
  const guardar = async (opcionId: number, resultado: ResultadoCostoIA | null, error: string | null, salida?: SalidaCostoIA) => {
    const ahora = ahoraChileSQL();
    await pool.query(`INSERT INTO auditor_verificacion_costo (negocio_id, opcion_id, resultado_json, error, creado_por, creado_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [negocioId, opcionId, JSON.stringify({ tipo_ia: true, resultado, salida: salida ?? null, error }), error, actor.id, ahora]);
    if (resultado?.productoCambiado) {
      await pool.query(`INSERT INTO auditor_evento (negocio_id, opcion_id, tipo, emisor, detalle, creado_at) VALUES (?, ?, 'producto_cambiado', 'verificador_costo', ?, ?)`,
        [negocioId, opcionId, `El respaldo de costo parece ser de ${[resultado.productoCambiado.marca, resultado.productoCambiado.modelo].filter(Boolean).join(' ')}`, ahora]).catch(() => { /* el evento es informativo */ });
    }
    out.set(opcionId, { creadoAt: ahora, resultado, error });
  };

  const docs = await respaldosDeCosto(opciones.map(o => o.opcionId));
  for (const lote of lotesDeCosto(opciones, o => docs.get(o.opcionId)!.map(d => d.extraccionId))) {
    const delLote = docs.get(lote[0].opcionId)!;
    if (!delLote.length) {
      for (const o of lote) await guardar(o.opcionId, null, 'La opción no tiene un respaldo de costo leído (cotización, link o documento): no hay nada que verificar.');
      continue;
    }
    for (const [id, r] of await consultarCostoIA(delLote, lote)) {
      if ('error' in r) await guardar(id, null, r.error); else await guardar(id, r.resultado, null, r.salida);
    }
  }
  return out;
}

/** Última corrida de la IA de costo por opción (una consulta para todo el negocio). */
export async function ultimasCostoIA(negocioId: number): Promise<Map<number, CorridaCostoIA>> {
  const [rows] = await pool.query(`SELECT opcion_id, resultado_json, creado_at FROM auditor_verificacion_costo WHERE negocio_id = ? ORDER BY id`, [negocioId]) as any;
  const out = new Map<number, CorridaCostoIA>();
  for (const r of rows as any[]) {
    try {
      const j = JSON.parse(r.resultado_json);
      if (!j?.tipo_ia) continue;
      out.set(r.opcion_id, { creadoAt: r.creado_at instanceof Date ? r.creado_at.toISOString() : String(r.creado_at), resultado: j.resultado ?? null, error: j.error ?? null });
    } catch { /* fila ilegible */ }
  }
  return out;
}
