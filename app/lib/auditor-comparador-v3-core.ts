// app/lib/auditor-comparador-v3-core.ts
// AUDITOR · COMPARADOR TÉCNICO v3.0 — lo que decide el CÓDIGO. Puro (sin base de datos ni red), para poder probarlo entero.
// Spec: docs/PROMPT_4_Comparador_Tecnico_v3_0.md. El modelo entrega, por producto y requisito, UN estado (✅ CUMPLE · 🟩 SOBRECUMPLE · ❌ NO CUMPLE ·
// ❓ FALTA DATO) con el dato ofertado y una cita; todo lo demás lo calcula el código: estado del producto, cuadro, mejor opción, resumen contra el
// presupuesto, tope de 3 preguntas por proveedor y las marcas de revisión. La salida se adapta a `ResultadoTecnico` (el mismo tipo que ya consumen la
// firma, PRE-POSTULACIÓN y el informe) para que nada de lo que funcionaba se rompa.
import { citaExiste } from '@/app/lib/auditor-compras-core';
import { mismoProveedor } from '@/app/lib/auditor-proveedor';
import { choqueDeMaterial } from '@/app/lib/respuesta-corta-core';
import { esCompromisoDelOferente, preguntaCubreRequisito, preguntaDeRequisito } from '@/app/lib/auditor-opciones-core';
import type { Criticidad, FilaTecnica, ResultadoTecnico, OrigenTec, VeredictoTec } from '@/app/lib/auditor-tecnico-v2-core';

export type EstadoCeldaV3 = 'CUMPLE' | 'SOBRECUMPLE' | 'NO_CUMPLE' | 'FALTA_DATO';
import type { EstadoProductoV3 } from '@/app/lib/auditor-resumen-licitacion';
export type { EstadoProductoV3 };

// ── Lo que devuelve el modelo (esquema del prompt) ───────────────────────────────────────────────
export interface SalidaV3 {
  lineas?: Array<{
    linea?: number | string;
    productos?: Array<{
      producto_id?: string; marca?: string; modelo?: string; proveedor?: string; archivos?: string[];
      celdas?: Array<{ n?: number | string; estado?: string; dato_ofertado?: string; cita?: string }>;
      estado_producto?: string;
      precio?: { valor_documento?: number | string; iva_documento?: string; neto_unitario?: number | string; iva_sin_confirmar?: boolean; otros_precios?: string; despacho_aparte?: string };
      notas?: string[];
    }>;
  }>;
  mensajes_proveedor?: Array<{ proveedor?: string; mensaje?: string }>;
}

// ── Lo que se guarda por opción ──────────────────────────────────────────────────────────────────
export interface RequisitoV3 { n: number; texto: string; fuente: string; criticidad: Criticidad }
export interface CeldaV3 {
  n: number; estado: EstadoCeldaV3; datoOfertado: string; cita: string;
  /** La cita que dio el modelo no figura en los documentos de la opción (se guarda para trazabilidad; no cambia el estado). */
  citaNoVerificada: boolean;
  /** Control mínimo del prompt: un número sin unidad que no calza con lo exigido ("4" lúmenes). Se marca para revisión. */
  revisar: boolean;
  origen: OrigenTec | null;
  /** El comparador dijo CUMPLE, pero no hay con qué darlo por cumplido: no hay ficha del producto, o de las bases solo se tiene el nombre. */
  sinRespaldo?: 'SIN_FICHA' | 'SOLO_NOMBRE';
}
export interface CorridaOpcionV3 {
  opcionId: number; celdas: CeldaV3[]; notas: string[]; preguntas: string[]; sinFicha: boolean;
  asignacion: 'segura' | 'confirmar_linea' | 'no_corresponde';
}
/** Fila de auditor_verificacion_tecnica (resultado_json) de una opción con la v3. */
export interface GuardadaV3 {
  version: 'v3.0'; requisitos: RequisitoV3[]; opcion: CorridaOpcionV3; motor: string;
  /** Comparó un respaldo: quién y por qué falló la IA principal. */
  avisoRespaldo?: string;
}
/** `valor` = lo que NOSOTROS ofertamos para ese requisito, escrito por el asistente al dar por cumplido un ❌ o un ❓: va a la ficha técnica y al anexo técnico. */
export interface Confirmacion { por: string; at: string; motivo?: string; valor?: string }
/** Resultado de la segunda pasada de rojos para UN requisito (se relee el documento ORIGINAL en la pasada final). */
export interface SegundaPasadaCelda { estado: 'confirmada' | 'rectificada'; texto: string }

/** Exigencia que puede dejarnos fuera (INADMISIBLE) o sin clasificar: se trata como inadmisible hasta que alguien diga lo contrario. */
export const esExigenciaRoja = (criticidad: string | null | undefined): boolean => criticidad === 'INADMISIBLE' || criticidad === 'SIN_CLASIFICAR';

/** DECISIÓN CA (1-oct-2026): un ❌ (siempre) y un ❓ de una exigencia inadmisible solo los cierra el EM (Encargado de Mercado Público).
 *  Un ❓ de una exigencia que no deja fuera lo puede cerrar quien cotiza con «Lo confirmo». */
export function cierraSoloEM(estado: EstadoCeldaV3, criticidad: string | null | undefined): boolean {
  return estado === 'NO_CUMPLE' || (estado === 'FALTA_DATO' && esExigenciaRoja(criticidad));
}

export interface DocumentoParaV3 { texto: string; tipo: string }
export interface OpcionParaV3 { opcionId: number; marca: string | null; modelo: string | null; proveedor: string | null; proveedorRut: string | null; docs: DocumentoParaV3[]; /** false = solo hay cotización: nada queda «Cumple» hasta tener la ficha. */ tieneFicha?: boolean }

const s = (v: unknown, max = 400) => (v == null ? '' : String(v)).trim().slice(0, max);

export function estadoCeldaDe(v: unknown): EstadoCeldaV3 {
  const t = s(v).toUpperCase().replace(/[\s_-]+/g, '');
  if (t.includes('🟩') || t === 'SOBRECUMPLE') return 'SOBRECUMPLE';
  if (t.includes('❌') || t === 'NOCUMPLE') return 'NO_CUMPLE';
  if (t.includes('✅') || t === 'CUMPLE') return 'CUMPLE';
  return 'FALTA_DATO';   // ❓, FALTADATO o cualquier cosa rara: sin evidencia no hay cumplimiento
}

/** Origen del dato según el documento donde está la cita: página web → FICHA_WEB; foto/WhatsApp → informal; el resto → ficha. */
function origenDeDocumento(tipo: string): OrigenTec {
  const t = tipo.toLowerCase();
  if (t.includes('link') || t.includes('web')) return 'FICHA_WEB';
  if (t.includes('informal')) return 'CONFIRMACION_INFORMAL';
  return 'FICHA';
}

const UNIDADES_EN_REQUISITO = /(lum[eé]nes|\blm\b|horas|\bh\b|btu|pulg|["”]|\bw\b|watts?|\bhz\b|\bmp\b|\bmm\b|\bcm\b|\bkg\b|\bdb\b|\bgb\b|\btb\b|\bfps\b|cuadros)/i;
/** "4" como dato de lúmenes o "12" de horas: un número chico y pelado frente a un requisito que habla de una unidad. */
export function numeroSospechoso(dato: string, requisito: string): boolean {
  return /^\d{1,2}([.,]\d+)?$/.test(dato.trim()) && UNIDADES_EN_REQUISITO.test(requisito) && /\d/.test(requisito);
}

// Preguntas que el prompt PROHÍBE (Paso 4): IVA, vigencia, stock, datos de la empresa, colores, adjetivos.
const PREGUNTA_PROHIBIDA = /\b(iva|vigencia|vigente|stock|disponibilidad|plazo|despacho|raz[oó]n social|rut|giro|cuenta|banc|direcci[oó]n|tel[eé]fono|correo|color)\b/i;

function preguntasDeMensaje(texto: string): string[] {
  // Lo normal es una frase «¿…?» por pregunta, aunque vengan en un párrafo con saludo ("Hola, respecto a la cotización 123: ¿nos pueden enviar…? Gracias.").
  const frases = [...texto.matchAll(/¿([^¿?]+)\?/g)].map(m => m[1].trim());
  const sueltas = frases.length ? frases : texto.split('\n').map(l => l.replace(/^\s*(?:\d+[.)]|[-•*])\s*/, '').trim()).filter(l => l.includes('?')).map(l => l.replace(/\?+\s*$/, ''));
  return sueltas.filter(f => f.length > 12).map(f => `¿${f.charAt(0).toUpperCase()}${f.slice(1)}?`);
}

function idDeOpcion(productoId: unknown): number | null {
  const m = s(productoId).match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

export const preguntaSinFicha = (marca: string | null, modelo: string | null) =>
  `¿Nos pueden enviar la ficha técnica del fabricante del ${[marca, modelo].filter(Boolean).join(' ') || 'producto cotizado'}?`;

export const MAX_PREGUNTAS_POR_PROVEEDOR = 3;

const gradosAisi = (t: string): string[] => [...t.matchAll(/AISI[\s-]*(\d{3})/gi)].map(m => m[1]);
/** La ficha o cotización declara otro grado de acero que el exigido: manda sobre lo que diga la web (1434-38-LE26: web «AISI 304», ficha «AISI 430»).
 *  Devuelve los grados que dice la ficha, o null si no hay contradicción. El 316 vale donde piden 304. */
export function aceroDeFichaDistinto(requisito: string, docs: DocumentoParaV3[]): string | null {
  const pedidos = gradosAisi(requisito);
  if (!pedidos.length) return null;
  if (pedidos.includes('304')) pedidos.push('316');
  const enFicha = docs.filter(d => origenDeDocumento(d.tipo) === 'FICHA').flatMap(d => gradosAisi(d.texto));
  return enFicha.length && !enFicha.some(g => pedidos.includes(g)) ? [...new Set(enFicha)].join(' y ') : null;
}

/** Convierte lo que devolvió el modelo para UNA línea en la corrida de cada opción. Nunca lanza por datos raros: lo que falta queda FALTA_DATO. */
export function parsearSalidaV3(salida: SalidaV3, requisitos: RequisitoV3[], opciones: OpcionParaV3[], soloNombre = false): Map<number, CorridaOpcionV3> {
  const linea = (salida.lineas || [])[0];
  const productos = linea?.productos || [];
  const porOpcion = new Map<number, CorridaOpcionV3>();
  const asignacionDe = new Map<number, CorridaOpcionV3['asignacion']>();
  for (const d of (salida as any).documentos || []) for (const p of d?.productos || []) {
    const id = idDeOpcion(p?.producto_id);
    if (id != null && ['segura', 'confirmar_linea', 'no_corresponde'].includes(p?.asignacion)) asignacionDe.set(id, p.asignacion);
  }

  for (const o of opciones) {
    const p = productos.find(x => idDeOpcion(x.producto_id) === o.opcionId);
    const textoOpcion = o.docs.map(d => d.texto).join('\n');
    const celdasModelo = p?.celdas || [];
    const contradicciones: string[] = [];
    const celdas: CeldaV3[] = requisitos.map(r => {
      const c = celdasModelo.find(x => Number(x.n) === r.n);
      if (!c) return { n: r.n, estado: 'FALTA_DATO' as const, datoOfertado: '', cita: '', citaNoVerificada: false, revisar: false, origen: null };
      const cita = s(c.cita, 500);
      let estado = estadoCeldaDe(c.estado);
      const otroAcero = estado === 'CUMPLE' || estado === 'SOBRECUMPLE' ? aceroDeFichaDistinto(r.texto, o.docs) : null;
      if (otroAcero) { estado = 'FALTA_DATO'; contradicciones.push(`Ítem ${r.n}: la ficha dice AISI ${otroAcero}, distinto de lo exigido.`); }
      // La IA da por buena una llave de latón donde piden bronce (727202-72-LP26, Haiku y Sonnet): otro material lo confirma una persona.
      const otroMaterial = estado === 'CUMPLE' || estado === 'SOBRECUMPLE' ? choqueDeMaterial(r.texto, `${s(c.dato_ofertado, 200)} ${cita}`) : null;
      if (otroMaterial) { estado = 'FALTA_DATO'; contradicciones.push(`Ítem ${r.n}: ${otroMaterial} Confirmar si las bases lo aceptan.`); }
      const sinRespaldo = estado !== 'CUMPLE' && estado !== 'SOBRECUMPLE' ? undefined : soloNombre ? 'SOLO_NOMBRE' as const : o.tieneFicha === false ? 'SIN_FICHA' as const : undefined;
      const enDocumento = cita ? o.docs.find(d => citaExiste(d.texto, cita)) : undefined;
      // CUMPLE con el dato vacío pero con una cita que SÍ está en el documento (pistola calafatera, 2446-307-LE26): el dato es lo citado, textual.
      const dato = s(c.dato_ofertado, 200) || ((estado === 'CUMPLE' || estado === 'SOBRECUMPLE') && enDocumento ? s(cita, 200) : '');
      return {
        n: r.n, estado: sinRespaldo ? 'FALTA_DATO' as const : estado, ...(sinRespaldo ? { sinRespaldo } : {}), datoOfertado: dato, cita,
        citaNoVerificada: !!cita && !enDocumento && !citaExiste(textoOpcion, cita),
        revisar: estado !== 'FALTA_DATO' && numeroSospechoso(dato, r.texto),
        origen: enDocumento ? origenDeDocumento(enDocumento.tipo) : (estado === 'FALTA_DATO' ? null : origenDeDocumento(o.docs[0]?.tipo || '')),
      };
    });
    const notas = [...contradicciones, ...(p?.notas || []).map(n => s(n, 200)).filter(Boolean)].slice(0, 3);
    if (!p) notas.unshift('El comparador no devolvió esta opción: vuelve a comparar la línea.');
    if (celdas.some(c => c.sinRespaldo === 'SOLO_NOMBRE')) notas.unshift(NOTA_SOLO_NOMBRE);
    const sinFicha = requisitos.length > 0 && (o.tieneFicha === false || (!soloNombre && celdas.every(c => c.estado === 'FALTA_DATO')) || notas.some(n => /sin ficha/i.test(n)));
    if (sinFicha && !notas.some(n => /sin ficha/i.test(n))) notas.unshift('Sin ficha técnica');
    porOpcion.set(o.opcionId, { opcionId: o.opcionId, celdas, notas: notas.slice(0, 3), preguntas: [], sinFicha, asignacion: asignacionDe.get(o.opcionId) ?? 'segura' });
  }

  // Preguntas: UN mensaje por proveedor, máximo 3, solo técnicas. Van en la primera opción de cada proveedor para que no se repitan.
  const grupos: Array<{ ref: { rut: string | null; nombre: string | null }; opciones: OpcionParaV3[] }> = [];
  for (const o of opciones) {
    const ref = { rut: o.proveedorRut, nombre: o.proveedor };
    const g = grupos.find(x => mismoProveedor(x.ref, ref));
    if (g) g.opciones.push(o); else grupos.push({ ref, opciones: [o] });
  }
  for (const g of grupos) {
    const delModelo = (salida.mensajes_proveedor || []).filter(m => m.proveedor && mismoProveedor(g.ref, { nombre: m.proveedor }))
      .flatMap(m => preguntasDeMensaje(s(m.mensaje, 2000))).filter(q => !PREGUNTA_PROHIBIDA.test(q));
    const fijas = g.opciones.filter(o => porOpcion.get(o.opcionId)?.sinFicha).map(o => preguntaSinFicha(o.marca, o.modelo));
    const hayFichaFaltante = fijas.length > 0;
    // Si un producto no tiene ficha, la ÚNICA pregunta por ese producto es pedirla: se descartan las preguntas sueltas del modelo sobre él.
    // Requisitos del producto que siguen en ❓ y que ninguna pregunta del modelo cubre: se pregunta por ellos (un compromiso nuestro —despacho, instalación— no se le pregunta al proveedor).
    const delRespaldo: string[] = [];
    if (!hayFichaFaltante) {
      const yaPreguntadas = [...delModelo];
      for (const o of g.opciones) for (const c of porOpcion.get(o.opcionId)!.celdas) {
        const r = requisitos.find(x => x.n === c.n);
        if (!r || c.estado !== 'FALTA_DATO' || esCompromisoDelOferente(r.texto) || preguntaCubreRequisito(yaPreguntadas, r.texto)) continue;
        const q = preguntaDeRequisito(r.texto);
        yaPreguntadas.push(q); delRespaldo.push(q);
      }
    }
    const todas = [...new Set([...fijas, ...(hayFichaFaltante ? [] : [...delModelo, ...delRespaldo])])].slice(0, MAX_PREGUNTAS_POR_PROVEEDOR);
    if (todas.length) porOpcion.get(g.opciones[0].opcionId)!.preguntas = todas;
  }
  return porOpcion;
}

// ── De la corrida guardada al resultado que consume el resto del sistema ─────────────────────────
const RUTA_NO_CUMPLE = 'Cambia de producto, o confirma con el proveedor si la ficha estaba desactualizada.';
const RUTA_COMPROMISO = 'Es un compromiso nuestro (despacho, instalación…), no un dato del producto: confírmalo con el proveedor o el Encargado de Mercado Público.';
const NOTA_SOLO_NOMBRE = 'De las bases solo se tiene el nombre de este producto: faltan sus exigencias.';
const RUTA_SIN_RESPALDO = {
  SIN_FICHA: 'Lo dice la cotización, pero falta la ficha: sube la ficha técnica o el link del producto y vuelve a comparar.',
  SOLO_NOMBRE: 'De las bases solo se tiene el nombre de este producto. Revisa la hoja original: si pide algo más, vuelve a analizar la viabilidad; si no pide nada más, lo confirma el Encargado de Mercado Público.',
};
const RUTA_FALTA_DATO = 'Confírmalo con un clic («lo confirmo») si sabes que lo cumple, o pregúntale al proveedor.';
const RUTA_FALTA_DATO_EM = 'Pregúntale al proveedor o sube el respaldo. Este requisito puede dejarnos fuera: lo cierra el Encargado de Mercado Público.';

export function estadoEfectivo(c: CeldaV3, confirmada: boolean, rectificada = false): EstadoCeldaV3 {
  if (confirmada && (c.estado === 'FALTA_DATO' || c.estado === 'NO_CUMPLE' || rectificada)) return 'CUMPLE';   // el EM puede cerrar a mano lo que la segunda pasada tiró abajo
  // La segunda pasada no encontró el dato donde se citó: el CUMPLE se cae a «falta dato» (salvo que el EM lo cierre a mano).
  if (rectificada && (c.estado === 'CUMPLE' || c.estado === 'SOBRECUMPLE')) return 'FALTA_DATO';
  return c.estado;
}

export function estadoDeProducto(celdas: CeldaV3[], confirmaciones: Map<number, Confirmacion>, rectificadas: Set<number> = new Set()): EstadoProductoV3 {
  const ef = celdas.map(c => estadoEfectivo(c, confirmaciones.has(c.n), rectificadas.has(c.n)));
  if (ef.includes('NO_CUMPLE')) return 'NO_CUMPLE';
  if (ef.includes('FALTA_DATO')) return 'FALTA_DATO';
  return 'CUMPLE';
}

/** @param segunda  resultado guardado de la segunda pasada de rojos (ya no corre al aprobar; lo rectificado antes sigue valiendo).
 */
export function construirResultadoTecnico(g: GuardadaV3, confirmaciones: Map<number, Confirmacion> = new Map(), segunda: Map<number, SegundaPasadaCelda> = new Map()): ResultadoTecnico {
  const o = g.opcion;
  const filas: FilaTecnica[] = g.requisitos.map(r => {
    const c = o.celdas.find(x => x.n === r.n) ?? { n: r.n, estado: 'FALTA_DATO' as const, datoOfertado: '', cita: '', citaNoVerificada: false, revisar: false, origen: null };
    const conf = confirmaciones.get(r.n);
    const sp = segunda.get(r.n);
    const ef = estadoEfectivo(c, !!conf, sp?.estado === 'rectificada');
    const veredicto: VeredictoTec = ef === 'NO_CUMPLE' ? 'NO_CUMPLE' : ef === 'FALTA_DATO' ? 'SIN_VEREDICTO' : 'CUMPLE';
    const cerrada = ef === 'CUMPLE' || ef === 'SOBRECUMPLE';
    const rojo = r.criticidad === 'INADMISIBLE' || r.criticidad === 'SIN_CLASIFICAR';
    const origen = conf ? null : c.origen;
    return {
      n: r.n, requeridoTexto: r.texto, fuenteBases: r.fuente, criticidad: r.criticidad, criticidadSospechosa: false,
      veredicto, resumenPartes: '',
      partes: [{
        parte: '', tipo: '', requeridoValor: '', ofertadoValor: c.datoOfertado, ofertadoConvertido: '', calculo: '', fuenteFicha: '', citaOriginal: c.cita, citaTraduccion: '',
        lecturaCorregida: '', origen: origen ?? 'FICHA', veredicto, motivoSinVeredicto: ef === 'FALTA_DATO' ? 'no_declarado_tras_busqueda' : null,
        sobrecumple: ef === 'SOBRECUMPLE', complemento: null, guardarrailes: [...(c.citaNoVerificada ? ['cita no verificada en el documento'] : []), ...(c.revisar ? ['número sin unidad: revisar'] : [])],
      }],
      origen, habilitacion: 'no', habilitado: false, motivoHabilitacion: null,
      cerrada, motivoPendiente: null, ayuda: null, ayudaIncompleta: false,
      valorCorto: conf ? (c.estado === 'NO_CUMPLE' ? 'corregido a mano' : 'confirmado a mano') : c.datoOfertado, sobrecumple: ef === 'SOBRECUMPLE', rojo,
      rutaCierre: ef === 'NO_CUMPLE' ? RUTA_NO_CUMPLE : ef === 'FALTA_DATO' ? (c.sinRespaldo ? RUTA_SIN_RESPALDO[c.sinRespaldo] : esCompromisoDelOferente(r.texto) ? RUTA_COMPROMISO : cierraSoloEM(ef, r.criticidad) ? RUTA_FALTA_DATO_EM : RUTA_FALTA_DATO) : '',
      cambio: '', rectificacion: sp?.estado === 'rectificada' ? sp.texto : '',
      // Sin segunda pasada (decisión del dueño, 7-dic-2026): el CUMPLE de la comparación vale tal cual.
      reverificado: true,
      confirmada: conf ?? null, revisar: c.revisar, citaNoVerificada: c.citaNoVerificada, estadoCelda: ef,
    };
  });

  const noCumple = filas.filter(f => f.veredicto === 'NO_CUMPLE'), falta = filas.filter(f => f.veredicto === 'SIN_VEREDICTO');
  const estado: ResultadoTecnico['estado'] = filas.length === 0 ? 'SIN_EVALUAR' : noCumple.length ? 'NO_CUMPLE' : falta.length ? 'CON_PENDIENTES' : 'CUMPLE';
  const alertas: ResultadoTecnico['alertas'] = [];
  const revisar = filas.filter(f => f.revisar), sinCita = filas.filter(f => f.citaNoVerificada);
  if (revisar.length) alertas.push({ nivel: 'amarillo', texto: `Revisar el dato ofertado de ${revisar.length === 1 ? 'la fila' : 'las filas'} ${revisar.map(f => f.n).join(', ')}: es un número sin unidad que no calza con lo exigido.` });
  for (const f of filas.filter(x => x.rectificacion)) alertas.unshift({ nivel: 'rojo', texto: `HALLAZGO GRAVE de la segunda pasada — ítem ${f.n}: ${f.rectificacion}` });
  if (sinCita.length) alertas.push({ nivel: 'info', texto: `La cita de ${sinCita.length === 1 ? 'la fila' : 'las filas'} ${sinCita.map(f => f.n).join(', ')} no figura textual en los documentos (queda guardada para el EM).` });
  return {
    filas, estado,
    resumen: {
      total: filas.length, cumple: filas.filter(f => f.veredicto === 'CUMPLE').length, noCumple: noCumple.length, sinVeredicto: falta.length, conComplemento: 0, riesgo: 0, porAfinar: 0,
      rojosAbiertos: filas.filter(f => f.rojo && !f.cerrada).length, requiereEM: 0,
    },
    bloqueos: [
      ...noCumple.map(f => ({ codigo: 'NO_CUMPLE', item: f.n, mensaje: `No cumple: ${f.requeridoTexto}${f.valorCorto ? ` (${f.valorCorto})` : ''}`, salida: RUTA_NO_CUMPLE })),
      ...falta.map(f => ({ codigo: 'FALTA_DATO', item: f.n, mensaje: `Falta dato: ${f.requeridoTexto}`, salida: f.rutaCierre || RUTA_FALTA_DATO })),
    ],
    eventos: [], compromisos: [],
    preguntas: o.preguntas.map(q => ({ n: 0, texto: q, bloquea: true })),
    alertas,
    sobredimensionamiento: { activa: false, sobrecumplen: 0, medibles: 0, mensaje: '' },
    productoOrigen: { activa: false, coinciden: 0, total: 0, mensaje: '' },
    noPudeLeer: [],
    notas: o.notas, sinFicha: o.sinFicha,
  };
}

