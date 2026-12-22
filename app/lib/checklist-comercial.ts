// app/lib/checklist-comercial.ts
// MÓDULO "INFORMACIÓN COMERCIAL" — generación del checklist y reglas de la máquina de estados.
//
// IDEA CENTRAL: el checklist NO se escribe a mano. El informe de viabilidad ya dice qué necesita
// esta licitación para ganarse (criterios con su ponderación, requisitos de admisibilidad, anexos
// propios a crear, líneas del manifiesto). Este módulo traduce ese informe a filas accionables.
//
// clave_origen es la huella ESTABLE de cada punto: al resincronizar tras un re-análisis se agregan
// los puntos nuevos sin duplicar ni pisar lo que el asesor ya aprobó.

import { lineasTecnicasDelInforme, numeroDeLinea } from '@/app/lib/auditor-tecnico-core';
import { citaATexto } from '@/app/lib/viabilidad-v4/citas';
import { MINIMO_PRESUPUESTO_LINEA } from './viabilidad-v4/presupuesto';

export type BloqueChecklist = 'ADMINISTRATIVO' | 'TECNICO' | 'COMERCIAL';
export type TipoItem = 'documento' | 'dato' | 'precio' | 'linea_tecnica';
export type EstadoItem = 'PENDIENTE' | 'CARGADO' | 'APROBADO' | 'OBSERVADO';
export type Criticidad = 'ADMISIBILIDAD_DURA' | 'PUNTAJE_CONDICIONANTE' | 'COMPROMISO_EJECUCION' | 'INFORMATIVO';

export interface ItemGenerado {
  bloque:      BloqueChecklist;
  tipo:        TipoItem;
  titulo:      string;
  descripcion: string | null;
  criticidad:  Criticidad;
  ponderacion: number | null;
  fuenteCita:  string | null;
  // 'documentos' = la casilla nació de un ARCHIVO de anexo de la licitación, no del informe
  // (ver itemsDesdeArchivosDeAnexo). La columna es VARCHAR(20), no un ENUM: no hay migración.
  origen:      'viabilidad' | 'modalidad' | 'manual' | 'documentos';
  claveOrigen: string;
  generable:   boolean;
  lineaNumero: number | null;
  orden:       number;
}

/** Un documento adjunto a un punto — un punto puede tener varios (migración 49). */
export interface DocumentoChecklist {
  id: number;
  url: string;
  nombre: string;
  subidoPorNombre: string | null;
  subidoAt: string | null;
}

export interface ItemChecklist extends Omit<ItemGenerado, 'fuenteCita' | 'claveOrigen' | 'lineaNumero'> {
  id: number;
  fuente_cita: string | null;
  clave_origen: string;
  linea_numero: number | null;
  ofertamos: boolean | null;
  estado: EstadoItem;
  valor_texto: string | null;
  valor_numero: number | null;
  documentos: DocumentoChecklist[];
  observacion: string | null;
  cargado_por: number | null;
  cargado_por_nombre: string | null;
  cargado_at: string | null;
  aprobado_por: number | null;
  aprobado_por_nombre: string | null;
  aprobado_at: string | null;
}

// ─── Etapas donde el módulo está vivo ────────────────────────────────────────────
// Desde ASIGNADO en adelante (pedido explícito del usuario, 3-ago-2026): el precio/comercial es
// LO PRIMERO que arma el asistente, apenas se asigna la licitación y corre la viabilidad — no
// tenía sentido que la pestaña recién apareciera en ANEXOS, cuando el precio ya debería estar
// listo. NO se saca ninguna etapa posterior: si la pestaña desapareciera al avanzar, se perdería
// la evidencia de auditoría justo cuando más se necesita (una licitación postulada o adjudicada
// tiene que poder mostrar quién aprobó qué).
//
// Corrección del mismo pedido (4-ago-2026): "lo primero" no significa "todo junto". El flujo real
// del asistente es (1) fijar el precio con el asesor apenas hay costeo — eso es SOLO el bloque
// COMERCIAL — y (2) recién cuando la licitación entra a ANEXOS, ocuparse de los anexos
// administrativos y técnicos. Mostrar los 3 bloques desde ASIGNADO (como quedó ayer) hacía
// aparecer ADMINISTRATIVO/TECNICO sin que hubiera nada que hacer ahí todavía, antes de que el
// asesor siquiera hubiera revisado el precio. Por eso se separa en dos etapas: COMERCIAL sigue
// viva desde ASIGNADO (sin cambios); ADMINISTRATIVO/TECNICO recién desde ANEXOS. La GENERACIÓN de
// ítems no cambia — el informe de viabilidad ya arma los 3 bloques de una vez cuando se
// sincroniza — esto es solo qué se MUESTRA en cada etapa, para no tener que reabrir sincronizar()
// otra vez al llegar a ANEXOS ni arriesgar perder ítems ya generados.
const ETAPAS_CON_COMERCIAL = new Set([
  'ASIGNADO', 'EN_PROCESO', 'ANEXOS', 'ANEXO_LISTO', 'VISADO', 'POSTULADA', 'POSIBLE_ADJ', 'ADJUDICADA', 'PERDIDA', 'REVOCADA', 'DESIERTA',
]);
const ETAPAS_CON_ANEXOS = new Set([
  'ANEXOS', 'ANEXO_LISTO', 'VISADO', 'POSTULADA', 'POSIBLE_ADJ', 'ADJUDICADA', 'PERDIDA', 'REVOCADA', 'DESIERTA',
]);

export function tieneInformacionComercial(estadoPipeline?: string | null): boolean {
  if (!estadoPipeline) return false;
  return ETAPAS_CON_COMERCIAL.has(String(estadoPipeline).toUpperCase());
}

// El bloque COMERCIAL (precio, plazo, presupuesto) se trabaja apenas se asigna — ver el
// comentario de arriba. ADMINISTRATIVO/TECNICO (los anexos) recién se muestran cuando la
// licitación entra a la etapa ANEXOS, aunque ya estén generados desde antes.
export function tieneAnexosAuditor(estadoPipeline?: string | null): boolean {
  if (!estadoPipeline) return false;
  return ETAPAS_CON_ANEXOS.has(String(estadoPipeline).toUpperCase());
}

// ─── Clasificación de criterios ──────────────────────────────────────────────────
// El criterio de evaluación dice DÓNDE se ganan los puntos; el bloque dice QUIÉN lo prepara.
// Precio y plazo los pone el asistente en el bloque comercial; el resto (experiencia,
// cumplimiento de especificaciones, garantía, plazo de garantía…) es respaldo técnico.
const RE_PRECIO = /\b(precio|econ[oó]mic|oferta\s+econ|valor\s+ofertad|monto\s+ofertad)/i;
const RE_PLAZO  = /\b(plazo\s+de\s+entrega|tiempo\s+de\s+entrega|plazo\s+ofertad|d[ií]as\s+de\s+entrega)/i;

// ¿El título nombra un ANEXO/FORMATO/FORMULARIO? Esa es la línea que separa el bloque
// ADMINISTRATIVO ("los papeles que hay que llenar y subir con la oferta") de las alertas de
// cumplimiento del final. Todo lo demás que el informe lista como exigencia administrativa
// —programa de integridad, certificado de Tesorería y F30, documentación de experiencia,
// garantías— es evidencia o condición a tener presente, no un anexo de las bases: arriba solo
// van anexos y formularios (pedido 24 y 25-ago-2026). Se acepta sin número ("Formulario de datos
// del oferente"): la palabra basta.
const RE_ES_ANEXO = /\b(anexo|anexos|formato|formatos|formulario|formularios)\b/i;
export function tituloEsAnexo(titulo: string): boolean {
  return RE_ES_ANEXO.test(String(titulo || ''));
}

function bloqueDeCriterio(nombre: string): BloqueChecklist {
  if (RE_PRECIO.test(nombre) || RE_PLAZO.test(nombre)) return 'COMERCIAL';
  return 'TECNICO';
}

// TODO anexo/formato/formulario va SIEMPRE a ADMINISTRATIVO, sea cual sea su tema — pedido
// explícito del usuario (07-sep-2026): "no me tires los anexos al técnico ni al comercial, esos
// tienen que estar en administrativo siempre, todos los anexos o formulario juntos". Hubo una
// versión anterior de esta función que los repartía por título (Oferta Técnica → TECNICO, Oferta
// Económica → COMERCIAL) el mismo día, a pedido de una lectura previa del mismo requerimiento —
// el usuario la revirtió apenas la vio en pantalla: "anexos" es una sola bandeja, no tres. La
// única fuente de bloque no-administrativo sigue siendo `linea_tecnica` (fichas por línea) y los
// criterios/datos que bloqueDeCriterio ya mandaba a TECNICO/COMERCIAL — eso no cambió.
function bloqueDeAnexo(titulo: string): BloqueChecklist {
  void titulo;   // firma se mantiene por si el usuario vuelve a pedir el reparto por título
  return 'ADMINISTRATIVO';
}

/** Normaliza un texto a una clave estable (para clave_origen). */
export function slug(s: string): string {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '').slice(0, 120) || 'sin_nombre';
}

function critDe(v: unknown): Criticidad {
  const s = String(v || '').toUpperCase();
  if (s === 'ADMISIBILIDAD_DURA' || s === 'PUNTAJE_CONDICIONANTE' || s === 'COMPROMISO_EJECUCION') return s;
  return 'INFORMATIVO';
}

function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

// ── Dedupe de documentos/exigencias ADMINISTRATIVAS entre fuentes que se solapan ────────────────
// El informe describe el mismo requisito por varios caminos que NO se cruzan entre sí: la lista
// libre de "anexos propios a crear" (orden_anexos_propios), el campo legado documentos_infaltables
// (v2.1, mismo rol, redactado distinto — ver más abajo), y los booleanos estructurados de
// garantías/contrato/cotizar_100/etc. Cada fuente titula el mismo Formato N°X con palabras en
// otro orden ("Formato N°1: Identificación del Oferente" vs "Identificación del Oferente (Formato
// N°1)"), así que comparar la clave_origen EXACTA (lo que había antes, solo en 2 de las 4 fuentes)
// no los pesca. Caso real reportado 24-ago-2026: 7 Formatos + Garantía de Fiel Cumplimiento
// duplicados en el bloque ADMINISTRATIVO de una sola licitación.
//
// Se dedupe por dos señales:
//  (a) el identificador de Formato/Anexo/Formulario citado en el título, si AMBOS lo traen — la
//      señal más fuerte, sobrevive a cualquier redacción distinta. Es un VETO en ambos sentidos:
//      mismo identificador → son el mismo documento (aunque el resto del texto no se parezca);
//      identificadores EXPLÍCITOS pero DISTINTOS → NUNCA son el mismo documento, aunque el resto
//      del texto sea idéntico (caso real: "Anexo N°2 (Declaración Jurada Simple UTP)" y
//      "Anexo N°3 (Declaración Jurada Simple UTP)" — mismo texto, dos anexos distintos). El
//      identificador incluye el sub-índice completo ("6.1" ≠ "6.2" ≠ "6" — caso real: 7 Anexos
//      N°6.1 a N°6.7, cada uno con las especificaciones de un equipo médico distinto, que un
//      regex que solo miraba el dígito base ("6") fundía en uno solo).
//  (b) si NINGUNO de los dos trae identificador (o solo uno lo trae), el título SIN esa
//      anotación, comparado por contención — mismo criterio que ya usa clasificacion.ts para
//      resolver nombres que la IA no citó letra por letra.
// La PALABRA (Formato/Anexo/Formulario) es parte del identificador, no solo el número: en las
// bases chilenas "Anexo" y "Formulario"/"Formato" suelen ser series de numeración
// INDEPENDIENTES — casos reales: "Formulario N°1: Identificación del Oferente" (persona) y
// "Anexo N°1: Programa de Integridad" (otro tema por completo) comparten el "1" pero NO son el
// mismo documento; ignorar la palabra los fundía por puro accidente de numeración.
// El plural ("Formatos N°2-A, 2-B, ..." — un título que agrupa varios) es tan común como el
// singular en las bases chilenas; el `s?` fuera del grupo captor no afecta la "palabra" normalizada.
//
// CÓDIGO PROPIO DEL ORGANISMO (08-sep-2026, reportado por el usuario): no todas las bases numeran
// "Formulario N°1" / "Anexo 3". Algunos organismos usan su propio código pegado al número —
// "Formulario ADMI-1", "Formulario ECO-1", "Formulario TEC-1" — y ese código NO calzaba con el
// patrón (exigía dígito pegado a la palabra clave, con solo "N°"/"." de por medio). Sin
// identificador detectado, el dedupe caía al núcleo del texto, que no coincide entre "Formulario
// ECO-1 Oferta Económica" (del informe de viabilidad) y "2-formulario ECO 1" (del archivo real
// descargado) — dos filas para el mismo formulario. El grupo captor 2 ahora admite ese código
// (2-6 letras) entre la palabra clave y el número; se guarda como parte del identificador para no
// fundir series independientes ("ADMI-1" y "ECO-1" siguen siendo documentos distintos).
// La letra también puede ir pegada al número («Formulario N°1A», 1057922-28-LP26): sin aceptarla, el
// 1A del informe no tenía número y el archivo «Formulario 1-A» abría una casilla duplicada.
const RE_NUM_FORMATO = /(formato|anexo|formulario)s?\s*n?[°ºo]?\s*[.]?\s*(?:([a-z]{2,6})[.\-\s]*)?(\d{1,2}(?:\s*[.\-]\s*[a-z0-9]{1,3}|[a-z])?)\b/i;
const RE_STRIP_FORMATO = /\(?\s*(?:formato|anexo|formulario)s?\s*n?[°ºo]?\s*[.]?\s*(?:[a-z]{2,6}[.\-\s]*)?\d{1,2}(?:\s*[.\-]\s*[a-z0-9]{1,3}|[a-z]\b)?\s*\)?\s*:?\s*/gi;

// Exportadas: el script de limpieza de duplicados ya materializados (checklist_comercial viejo,
// insertado antes de este fix) reusa exactamente este criterio — ver scripts/limpiar-checklist-duplicados.mjs.
export function numeroDeFormatoEn(texto: string): string | null {
  const m = RE_NUM_FORMATO.exec(String(texto || ''));
  if (!m) return null;
  const palabra = m[1].toLowerCase();
  const codigo = m[2] ? `${m[2].toLowerCase()}_` : '';
  const numero = m[3].replace(/[.\-\s]/g, '').toLowerCase();   // "6.1"/"6 . 1" → "61"; "5-A" → "5a"
  return `${palabra}:${codigo}${numero}`;
}

/**
 * TODOS los identificadores de Formato/Anexo/Formulario citados en un título, no solo el primero.
 * Un título "lista" — "Formatos N°2-A, 2-B, 2-C, 2-D: Declaraciones simples" — cubre CUATRO
 * documentos a la vez, y la lista sigue sin repetir la palabra "Formato" delante de cada número.
 *
 * BUG REAL (07-sep-2026, reportado por el usuario): numeroDeFormatoEn() (singular) solo veía el
 * primero ("2-A"). Cuando el usuario separó los archivos reales "Formato 2-B", "2-C", "2-D",
 * coincidenEntradas() los comparó como números EXPLÍCITOS DISTINTOS ("2a" ≠ "2b") — la regla de
 * "identificadores explícitos distintos nunca son el mismo documento" es correcta en general,
 * pero acá el combinado SÍ incluye el "2b", solo que nadie lo había leído. Quedaron duplicados: el
 * combinado + 3 filas individuales para el mismo requisito.
 *
 * RANGO CON CÓDIGO PROPIO (08-sep-2026, reportado por el usuario): "Formulario ADMI-1 a ADMI-4"
 * es la misma idea que la lista de arriba, pero escrita como rango con la palabra "a" en vez de
 * comas, y con el código del organismo (ADMI/ECO/TEC) repetido en el segundo extremo. Se expande
 * a los 4 identificadores intermedios — si no, "ADMI-2", "ADMI-3", "ADMI-4" (que sí llegan como
 * filas individuales desde los archivos reales) no encuentran con qué fundirse.
 */
export function numerosDeFormatoEn(texto: string): string[] {
  const lista = leerListaDeFormatos(texto);
  return lista ? lista.refs.map(r => `${lista.palabra}:${r.clave}`) : [];
}

interface ListaDeFormatos {
  palabra: string;            // "anexo" | "formato" | "formulario"
  palabraVisible: string;     // como se escribe en pantalla, en singular: "Anexo"
  inicio: number;             // dónde empieza la referencia en el texto ("Anexos Nº 1, 4 y 5" → 0)
  fin: number;                // dónde termina (después del último número de la lista)
  refs: Array<{ clave: string; etiqueta: string }>;   // clave = "2b" / "admi_1"; etiqueta = "N°2-B" / "ADMI-1"
}

function leerListaDeFormatos(texto: string): ListaDeFormatos | null {
  const t = String(texto || '');
  const m = RE_NUM_FORMATO.exec(t);
  if (!m) return null;
  const codigo = m[2] ? m[2].toLowerCase() : '';
  const normalizar = (n: string) => n.replace(/[.\-\s]/g, '').toLowerCase();
  const conCodigo = (n: string) => codigo ? `${codigo}_${n}` : n;
  const etiqueta = (n: string) => codigo ? `${codigo.toUpperCase()}-${n}` : `N°${n}`;
  const compacto = (n: string) => n.replace(/\s+/g, '');
  const primero = normalizar(m[3]);
  const refs = [{ clave: conCodigo(primero), etiqueta: etiqueta(compacto(m[3])) }];
  let fin = m.index + m[0].length;
  // Continuación de la lista: ", 2-B, 2-C, 2-D" / "1, 4 y 5" / "N°2 y N°3" — mismo patrón
  // dígito+sufijo, con la palabra o el "N°" repetidos o no. La unidad al final ("y 30 días") corta
  // la lista: ahí el número ya no es un anexo.
  const RE_CONTINUACION = /^(?:\s*,\s*(?:[ye]\s+)?|\s+[ye]\s+)(?:(?:formato|anexo|formulario)s?\s*)?n?[°ºo]?\s*[.]?\s*(\d{1,2}(?:\s*[.\-]\s*[a-z0-9]{1,3})?)\b(?!\s*(?:d[ií]as|horas|meses|a[ñn]os|%|unidades|utm|uf)\b)/i;
  let cursor = t.slice(fin);
  let cont: RegExpExecArray | null;
  while ((cont = RE_CONTINUACION.exec(cursor))) {
    refs.push({ clave: conCodigo(normalizar(cont[1])), etiqueta: etiqueta(compacto(cont[1])) });
    fin += cont[0].length;
    cursor = cursor.slice(cont[0].length);
  }
  // Rango: "ADMI-1 a ADMI-4" / "N°1 a N°4" — solo entre extremos puramente numéricos (sin sufijo
  // de letra) y con el MISMO código a ambos lados (o sin código en el segundo extremo, heredando
  // el del primero: "Formulario ADMI-1 a 4"). Tope de 20 para no expandir un rango mal leído.
  const RE_RANGO = /^\s+a\s+(?:formato|anexo|formulario)?s?\s*n?[°ºo]?\s*[.]?\s*(?:([a-z]{2,6})[.\-\s]*)?(\d{1,2})\b/i;
  const rango = RE_RANGO.exec(cursor);
  if (rango && refs.length === 1 && /^\d+$/.test(primero)) {
    const codigoFin = rango[1] ? rango[1].toLowerCase() : codigo;
    const desde = Number(primero);
    const hasta = Number(rango[2]);
    if (codigoFin === codigo && Number.isFinite(desde) && Number.isFinite(hasta) && hasta > desde && hasta - desde <= 20) {
      refs.length = 0;
      for (let n = desde; n <= hasta; n++) refs.push({ clave: conCodigo(String(n)), etiqueta: etiqueta(String(n)) });
      fin += rango[0].length;
    }
  }
  const palabraVisible = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
  return { palabra: m[1].toLowerCase(), palabraVisible, inicio: m.index, fin, refs };
}

/**
 * Un título que agrupa varios anexos ("Anexos Nº 1, 4 y 5 (declaraciones juradas) firmados") se
 * abre en uno por anexo: "Anexo N°1 (declaraciones juradas) firmados", "Anexo N°4 …", "Anexo N°5 …".
 * Pedido del usuario (21-sep-2026, 1340-50-LE26): cada anexo se sube y se firma por separado, y
 * juntos no se podía saber cuál faltaba. Un título con un solo anexo (o ninguno) vuelve tal cual.
 */
export function separarTituloCombinado(titulo: string): string[] {
  const lista = leerListaDeFormatos(titulo);
  if (!lista || lista.refs.length < 2) return [titulo];
  const antes = titulo.slice(0, lista.inicio);
  const despues = titulo.slice(lista.fin);
  return lista.refs.map(r => `${antes}${lista.palabraVisible} ${r.etiqueta}${despues}`.replace(/\s+/g, ' ').trim());
}

/**
 * Deja los anexos en el orden de su número (N°1, N°2, N°3…) dentro del bloque administrativo. El
 * `orden` con que se guardan es el de generación (el de la lista del informe), que mezcla los
 * combinados, los sueltos y los que salen de archivos — el asistente busca "el 4" por número.
 * Solo se reacomodan los propios anexos entre sí, sobre los mismos lugares: lo demás no se mueve.
 * Los que no traen número se quedan después, en su orden.
 */
export function ordenarAnexosPorNumero<T extends { bloque: string; tipo: string; titulo: string }>(items: T[]): T[] {
  const clave = (titulo: string): [number, string] | null => {
    const m = RE_NUM_FORMATO.exec(titulo);
    if (!m) return null;
    return [Number(m[3].match(/^\d+/)![0]), m[3].replace(/^\d+/, '').replace(/[.\-\s]/g, '').toLowerCase()];
  };
  const lugares: number[] = [];
  items.forEach((it, i) => { if (it.bloque === 'ADMINISTRATIVO' && it.tipo === 'documento') lugares.push(i); });
  const anexos = lugares.map((i, pos) => ({ it: items[i], pos, k: clave(items[i].titulo) }));
  anexos.sort((a, b) => {
    if (a.k && b.k) return a.k[0] - b.k[0] || a.k[1].localeCompare(b.k[1]) || a.pos - b.pos;
    if (a.k) return -1;
    if (b.k) return 1;
    return a.pos - b.pos;
  });
  const out = items.slice();
  lugares.forEach((lugar, n) => { out[lugar] = anexos[n].it; });
  return out;
}
export function nucleoDeTitulo(texto: string): string {
  // NO usar slug() acá: su fallback '|| sin_nombre' convertiría CUALQUIER título que sea SOLO
  // "Anexo N°1" (sin texto propio, todo el título es la anotación de número) en el mismo string
  // 'sin_nombre' que "Anexo N°2", "Anexo N°3"... — colapsando anexos DISTINTOS en un solo grupo.
  // Vacío real (sin núcleo propio) debe devolver '' para que nucleosCoinciden() lo descarte.
  const restante = String(texto || '')
    .replace(RE_STRIP_FORMATO, ' ')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return restante;
}
// Distancia de edición (Levenshtein), sin dependencias — solo se usa para UNA palabra a la vez
// (ver contieneConTolerancia), nunca sobre el título completo: aplicada a strings largos
// confundiría documentos genuinamente distintos, que es justo lo que las guardas de abajo evitan.
function distanciaEdicion(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      curr.push(a[i - 1] === b[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j - 1], prev[j], curr[j - 1]));
    }
    prev = curr;
  }
  return prev[n];
}

// TOLERANCIA A UN TYPO real del modelo, un carácter en UNA palabra (26-ago-2026, auditoría técnica
// — caso real negocio 453: "Garantía de fiel cumplimiento (Póiza)" del 12-ago vs "Garantía de
// fiel cumplimiento (Póliza/Instrumento Financiero)" del 13-ago, dos análisis del MISMO documento).
// A "Póiza" le falta una "l" — un solo carácter — y eso basta para que ni el prefijo ni el
// substring de nucleosCoinciden calcen, aunque el 97% del título sea idéntico: se compara por
// SUBSTRING exacto, no por distancia de edición.
//
// Se compara PALABRA POR PALABRA (no el string entero) a propósito: aplicar distancia de edición
// al título completo arriesga fundir "garantía de seriedad" con "garantía de fiel cumplimiento"
// (el mismo caso 2905-36-LR26 que ya motivó las guardas de arriba) con solo permitir un puñado de
// sustituciones. Palabra por palabra, cada palabra de contenido del núcleo corto tiene que
// aparecer en el núcleo largo IGUAL o a distancia ≤1 — y solo se tolera en palabras de ≥6
// caracteres (una palabra corta como "iva"/"con" a distancia 1 podría ser cualquier otra cosa).
function contieneConTolerancia(largo: string, corto: string): boolean {
  const palabrasCorto = corto.split('_').filter(Boolean);
  const palabrasLargo = largo.split('_').filter(Boolean);
  // El umbral de largo mira la MÁS LARGA de las dos palabras comparadas, no solo la del núcleo
  // corto: "poiza" (el typo, 5 letras) contra "poliza" (6 letras) debe tolerarse igual que si
  // fuera al revés — exigir 6+ solo del lado corto bloqueaba justo la palabra con el error.
  return palabrasCorto.every(pc => palabrasLargo.some(pl =>
    pl === pc || (Math.max(pc.length, pl.length) >= 6 && Math.abs(pl.length - pc.length) <= 1 && distanciaEdicion(pc, pl) <= 1)));
}

export function nucleosCoinciden(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  // Contención, pero con dos guardas — sin ellas, un núcleo genérico de una sola palabra
  // ("garantia") hacía match con CUALQUIER frase que la mencionara, aunque describiera un
  // instrumento de garantía DISTINTO (caso real 2905-36-LR26: "Formulario N°4: Garantía" se
  // fusionaba con "Garantía de seriedad de la oferta" Y "Garantía de fiel cumplimiento" — dos
  // garantías distintas — solo porque las tres contienen la palabra "garantia"):
  //  · el más corto debe ser sustancial (≥15 chars) — descarta palabras sueltas genéricas.
  //  · el más corto debe cubrir una porción real del más largo (≥45%) — no basta con que quepa.
  const corto = a.length <= b.length ? a : b;
  const largo = a.length <= b.length ? b : a;
  // Prefijo: el título largo empieza EXACTAMENTE con el corto y lo único que agrega es una
  // precisión del mismo documento ("Garantía de fiel cumplimiento" ⊂ "Garantía de fiel
  // cumplimiento de contrato (Póliza/Certificado de fianza)" — caso real 2724-35-LP26, que
  // quedaba fuera por un pelo: 0.44 de cobertura contra el mínimo de 0.45). Empezar igual es
  // una señal mucho más fuerte que caber en cualquier parte, así que se acepta con cobertura
  // menor, pero exigiendo un núcleo más largo (≥20) para no fundir genéricos.
  if (corto.length >= 20 && largo.startsWith(corto)) return true;
  if (corto.length >= 15 && largo.includes(corto) && corto.length / largo.length >= 0.45) return true;
  // Último recurso: mismas guardas de largo/cobertura que el substring exacto de arriba, pero
  // tolerando 1 typo por palabra — ver contieneConTolerancia.
  return corto.length >= 15 && corto.length / largo.length >= 0.45 && contieneConTolerancia(largo, corto);
}

interface EntradaAdmin { numeros: string[]; nucleo: string }

function coincidenEntradas(a: EntradaAdmin, b: EntradaAdmin): boolean {
  // Ambos citan al menos un identificador explícito → coinciden si hay INTERSECCIÓN entre los
  // dos conjuntos (nunca cae al núcleo: título genérico + número explícito sin overlap no es el
  // mismo documento). Un título "lista" puede cubrir varios identificadores a la vez — ver
  // numerosDeFormatoEn(). Sin intersección con AMBOS lados no-vacíos, son documentos distintos
  // aunque el resto del texto se parezca (misma regla de siempre, ahora por conjunto).
  if (a.numeros.length && b.numeros.length) return a.numeros.some(n => b.numeros.includes(n));
  return nucleosCoinciden(a.nucleo, b.nucleo);
}

/** ¿Esta casilla de anexo vieja sigue siendo un anexo del informe vigente, aunque el informe lo haya
 *  redactado con otras palabras (slug distinto)? Misma regla de coincidencia que excluirYaExistentes:
 *  sin esto, un re-análisis que reescribe el título borra la casilla vieja (la creación ya la dio por
 *  repetida) y el anexo se queda sin casilla (3017-105-LE26, 18-dic-2026). Una casilla combinada
 *  («Anexos 1, 4 y 5») no se protege: se reemplaza por las sueltas. */
export function anexoSigueVigente(tituloExistente: string, titulosVigentes: string[]): boolean {
  const e: EntradaAdmin = { numeros: numerosDeFormatoEn(tituloExistente), nucleo: nucleoDeTitulo(tituloExistente) };
  if (e.numeros.length > 1) return false;
  return titulosVigentes.some(t => coincidenEntradas(e, { numeros: numerosDeFormatoEn(t), nucleo: nucleoDeTitulo(t) }));
}

/** Registro compartido por TODA una corrida de generarItemsDesdeViabilidad — ver arriba. */
function creaRegistroAdmin() {
  const registrados: Array<EntradaAdmin & { item?: ItemGenerado }> = [];
  const entrada = (titulo: string): EntradaAdmin => ({ numeros: numerosDeFormatoEn(titulo), nucleo: nucleoDeTitulo(titulo) });
  return {
    esDuplicado(titulo: string): boolean {
      const candidato = entrada(titulo);
      return registrados.some(r => coincidenEntradas(candidato, r));
    },
    /** El ítem YA generado que representa este mismo requisito, si existe. */
    buscar(titulo: string): ItemGenerado | undefined {
      const candidato = entrada(titulo);
      return registrados.find(r => coincidenEntradas(candidato, r))?.item;
    },
    registrar(titulo: string, item?: ItemGenerado): void {
      registrados.push({ ...entrada(titulo), item });
    },
  };
}

// ── Dedupe CONTRA LO YA PERSISTIDO (el hueco que el registroAdmin de arriba no cubre) ───────────
// registroAdmin solo compara los ítems generados EN ESTA corrida entre sí. Pero clave_origen de
// un ítem 'anexo:...' es el slug del título que redactó la IA, y sincronizar() (route.ts) inserta
// con INSERT IGNORE contra el UNIQUE(negocio_id, clave_origen) — si un re-análisis redacta el
// MISMO Anexo N°X con otras palabras ("Anexo N°6: Programa de integridad" vs "Anexo N°6 - Programa
// Integridad"), el slug cambia, el UNIQUE no lo pesca, y se inserta un duplicado real (caso
// reportado 24-ago-2026, confirmado contra producción: 83 grupos duplicados en 183 negocios,
// todos por esta única causa). Se filtra ANTES de intentar insertar, con el mismo criterio fuzzy
// (número explícito manda; si no hay, núcleo del título) — sin tocar clave_origen ni migrar datos
// existentes, así no hay riesgo de que una fila vieja con formato de clave distinto se vea como
// "nueva" y dispare el problema inverso.
export function excluirYaExistentes(nuevos: ItemGenerado[], titulosExistentesAdmin: string[]): ItemGenerado[] {
  // Una fila COMBINADA ya guardada ("Anexos Nº 1, 4 y 5") no tapa a los anexos sueltos que la
  // generación ahora abre: si taparan, la fila combinada nunca se reemplazaría. Sale sola en
  // planDeReconciliacion() cuando todos sus números ya tienen fila propia.
  const existentes: EntradaAdmin[] = titulosExistentesAdmin
    .map(t => ({ numeros: numerosDeFormatoEn(t), nucleo: nucleoDeTitulo(t) }))
    .filter(e => e.numeros.length <= 1);
  return nuevos.filter(it => {
    // Solo aplica a lo que nace con clave_origen 'anexo:...' (orden_anexos_propios/documentos_
    // infaltables/archivos de anexo) — se filtra por la clave, no por bloque, porque todos estos
    // terminan en ADMINISTRATIVO de todas formas (ver bloqueDeAnexo()).
    if (!it.claveOrigen.startsWith('anexo:')) return true;
    const candidato: EntradaAdmin = { numeros: numerosDeFormatoEn(it.titulo), nucleo: nucleoDeTitulo(it.titulo) };
    return !existentes.some(e => coincidenEntradas(candidato, e));
  });
}

/** ¿La licitación se cotiza línea por línea? (eje "cómo se cotiza", no "a quién se adjudica"). */
export function esPorLinea(informe: any): boolean {
  return String(informe?.modalidad?.tipo || '').toLowerCase() === 'por_linea';
}

/** ¿Hay que preguntar «¿a qué líneas vamos?»? `esPorLinea` es el eje «cómo se cotiza»; elegir líneas
 *  depende de cómo se ADJUDICA: si la adjudicación es GLOBAL se oferta todo o nada, y con una sola línea
 *  no hay qué elegir. Caso real 3712-74-LP26 (27-oct-2026): cotización por línea, adjudicación GLOBAL y
 *  1 línea, y el banner pedía «falta elegir a cuáles vamos». */
export function hayLineasQueElegir(informe: any, lineasOfertables: number): boolean {
  if (!esPorLinea(informe) || lineasOfertables < 2) return false;
  return String(informe?.adjudicacion?.resultado || '').toUpperCase() !== 'GLOBAL';
}

/** La modalidad no quedó determinada y el asesor tiene que resolverla antes de cargar precios. */
export function modalidadDudosa(informe: any): boolean {
  const t = String(informe?.modalidad?.tipo || '').toLowerCase();
  return informe?.modalidad?.estado === 'REVISION_HUMANA' || (t !== 'por_linea' && t !== 'suma_alzada');
}

/** Líneas ofertables, desde el manifiesto de productos del informe (con respaldos). */
export function lineasDelInforme(informe: any): Array<{ linea: number; descripcion: string; cantidad: number | null; unidad: string | null; presupuestoLinea: number | null }> {
  const crudo: any[] =
    (Array.isArray(informe?.manifiesto_productos) && informe.manifiesto_productos) ||
    (Array.isArray(informe?.productos?.items) && informe.productos.items) ||
    (Array.isArray(informe?.costeo?.items) && informe.costeo.items) || [];

  // MISMO BUG QUE EL LADO TÉCNICO (arreglado 26-ago-2026, caso real 986278-14-LE26): antes era
  // `Number(it?.linea ?? it?.numero ?? i + 1) || i + 1`. El manifiesto guarda la línea como texto
  // con prefijo ("L7"), `Number("L7")` da NaN y `NaN || i+1` cae SIEMPRE al índice del array — así
  // que una licitación de 7 líneas con 28 productos generaba 28 precios numerados por POSICIÓN.
  // Se reusa numeroDeLinea() de auditor-tecnico-core para que ambos bloques numeren IGUAL: el
  // selector de líneas a ofertar filtra por número, y dos numeraciones distintas lo romperían.
  const vistas = new Set<number>();
  const out: Array<{ linea: number; descripcion: string; cantidad: number | null; unidad: string | null; presupuestoLinea: number | null }> = [];
  crudo.forEach((it, i) => {
    const linea = numeroDeLinea(it?.linea) ?? numeroDeLinea(it?.numero) ?? i + 1;
    // A diferencia del técnico (que FUSIONA los productos de una línea-paquete para poder auditar
    // cada especificación), acá el dedupe es correcto tal cual: una línea se cotiza con UN precio,
    // y el presupuesto_linea viene repetido idéntico en cada sub-ítem.
    if (vistas.has(linea)) return;
    vistas.add(linea);
    out.push({
      linea,
      descripcion: String(it?.descripcion || it?.nombre || it?.producto || `Línea ${linea}`).slice(0, 280),
      cantidad: num(it?.cantidad),
      unidad: it?.unidad_medida || it?.unidad || null,
      // Cuando las bases fijan un monto máximo INDEPENDIENTE por línea (viabilidad-ia.ts ya lo
      // detecta como señal de modalidad), cada sub-ítem del manifiesto trae el MISMO
      // presupuesto_linea — tomar el del primero (el mismo dedupe de arriba) es exacto, no una
      // aproximación. null si las bases no fijan presupuesto por línea (queda solo el global).
      // Informes ya guardados con una mala lectura («$11»): sin tope antes que uno falso.
      presupuestoLinea: (num(it?.presupuesto_linea) ?? 0) >= MINIMO_PRESUPUESTO_LINEA ? num(it?.presupuesto_linea) : null,
    });
  });
  // Si los montos ya suman TODO el presupuesto y quedan líneas sin monto, son topes por rubro («Ferretería $1.897.738, Jardinería
  // $4.110.994» para 85 líneas, 1274285-66-L126) y no de esas líneas: la concertina quedaba con el tope de toda la ferretería.
  const suma = out.reduce((n, l) => n + (l.presupuestoLinea ?? 0), 0), total = num(informe?.presupuesto?.bruto) ?? 0;
  if (total > 0 && Math.abs(suma - total) <= total * 0.01 && out.some(l => l.presupuestoLinea == null)) for (const l of out) l.presupuestoLinea = null;
  return out.sort((a, b) => a.linea - b.linea);
}

/** «Ferretería $1.897.738 · Jardinería $4.110.994» cuando las bases reparten el presupuesto por rubro y no por línea, o null. */
export function presupuestoPorRubro(informe: any): string | null {
  const partes: any[] = Array.isArray(informe?.presupuesto?.por_linea) ? informe.presupuesto.por_linea : [];
  const lineas = lineasDelInforme(informe);
  if (partes.length < 2 || partes.length >= lineas.length || lineas.some(l => l.presupuestoLinea != null)) return null;
  const textos = partes.map(p => String(p?.cita?.frase || '').trim()).filter(t => /[a-záéíóúñ]{4}/i.test(t) && /\d/.test(t) && t.length <= 80);
  return textos.length === partes.length ? textos.join(' · ') : null;
}

/**
 * TODAS las líneas a las que se puede postular, uniendo las DOS vistas del informe: el manifiesto
 * comercial (`lineasDelInforme`, el que trae cantidad/unidad/presupuesto) y el técnico
 * (`lineasTecnicasDelInforme`, el que fusiona los productos de una línea-paquete).
 *
 * BUG REAL (2-sep-2026, negocio 979 / 2446-240-LE26, reportado por el usuario: "seleccioné las dos
 * líneas y solo me da una"). El SELECTOR ya unía las dos vistas —por eso ofrecía las líneas 1 y 2 y
 * el usuario pudo marcar ambas—, pero la generación del checklist miraba SOLO el manifiesto
 * comercial, que en ese informe trae una sola línea: la línea 2 existe únicamente del lado técnico.
 * Resultado: se podía elegir una línea que después NUNCA generaba su fila de precio, y no había
 * ninguna forma de cotizarla. Dos fuentes para la misma pregunta siempre terminan así; ahora es
 * una sola y la usan el selector y el generador.
 *
 * Preferimos ofrecer una línea de más que esconder una a la que había que postular: si una vista
 * conoce una línea que la otra no, entra igual.
 */
export function lineasOfertablesDelInforme(informe: any): Array<{ linea: number; descripcion: string; cantidad: number | null; unidad: string | null; presupuestoLinea: number | null; caracteristicas: number; soloTecnica: boolean }> {
  const comercial = lineasDelInforme(informe);
  const tecnicas = new Map(lineasTecnicasDelInforme(informe).map(l => [l.linea, l]));
  const numeros = Array.from(new Set([...comercial.map(l => l.linea), ...tecnicas.keys()])).sort((a, b) => a - b);
  return numeros.map(n => {
    const c = comercial.find(l => l.linea === n);
    const t = tecnicas.get(n);
    return {
      linea: n,
      descripcion: String(c?.descripcion || t?.nombre || `Línea ${n}`).slice(0, 280),
      cantidad: c?.cantidad ?? null,
      unidad: c?.unidad ?? null,
      presupuestoLinea: c?.presupuestoLinea ?? null,
      caracteristicas: t?.caracteristicas.length ?? 0,
      soloTecnica: !c,
    };
  });
}

// ═══ GENERACIÓN ═════════════════════════════════════════════════════════════════

/**
 * Viabilidad v4.0 (P6/P10): traduce el bloque de admisibilidad nuevo a la forma que ya consume
 * el checklist, para no duplicar la generación:
 *  · Grupo 2 (anexos del organismo, `documentos_solicitados` con anexo_del_organismo) y Grupo 3
 *    (documentos a crear, compromisos nuestros) → orden de trabajo de anexos.
 *  · Garantías y contrato con estado EXISTE → exigencias; firma a mano/original → firma.
 *  · Requisitos que dejan fuera → bloqueantes (el "cotizar 100 %" solo si P1 lo derivó).
 * Las citas estructuradas se pasan a texto ("doc · numeral · pág. N · «frase»").
 */
function admDesdeV4(informe: any): any {
  const a = informe?.requisitos_admisibilidad || {};
  const g = a.garantias || {};
  const existe = (x: any) => String(x?.estado || '').toUpperCase() === 'EXISTE';
  const firma = String(a.firma?.estado || '').toUpperCase();
  const requisitos: any[] = Array.isArray(a.requisitos) ? a.requisitos : [];
  const cotizar100 = requisitos.find(r => r?.origen === 'sistema' && /cotizar el 100/i.test(String(r?.que || '')));
  return {
    orden_anexos_propios: [
      ...(Array.isArray(a.documentos_solicitados) ? a.documentos_solicitados : []).filter((d: any) => d?.anexo_del_organismo).map((d: any) => ({
        que_crear: d.nombre, que_debe_contener: [d.copias ? `Copias: ${d.copias}` : '', d.antiguedad_maxima ? `Antigüedad máxima: ${d.antiguedad_maxima}` : ''].filter(Boolean).join(' · '),
        fuente: citaATexto(d.cita), criticidad: 'ADMISIBILIDAD_DURA',
      })),
      ...(Array.isArray(a.documentos_a_crear) ? a.documentos_a_crear : []).map((d: any) => ({
        que_crear: d.que_crear, que_debe_contener: d.contenido_exigido, fuente: citaATexto(d.cita), criticidad: 'COMPROMISO_EJECUCION',
      })),
    ],
    seriedad_oferta: { exige: existe(g.seriedad), fuente: citaATexto(g.seriedad?.cita) },
    fiel_cumplimiento: { exige: existe(g.fiel_cumplimiento), forma: g.fiel_cumplimiento?.monto || '', fuente: citaATexto(g.fiel_cumplimiento?.cita) },
    contrato: { exige: existe(g.contrato), fuente: citaATexto(g.contrato?.cita) },
    firma_puno_y_letra: {
      exigida: firma === 'MANO_Y_ESCANEO' || firma === 'ORIGINAL_NOTARIAL',
      evidencia_textual: firma === 'ORIGINAL_NOTARIAL' ? 'Piden entrega física del original o firma ante notario.' : 'Imprimir, firmar a mano y escanear.',
      fuente: citaATexto(a.firma?.cita),
    },
    cotizar_100: { aplica: !!cotizar100, fuente: citaATexto(cotizar100?.cita) },
    plazo_entrega_rango: informe?.plazos?.plazo_entrega ? {
      min: informe.plazos.plazo_entrega.min || '', max: informe.plazos.plazo_entrega.max || '',
      fuera_de_rango_inadmisible: informe.plazos.plazo_entrega.fuera_de_rango_inadmisible !== false,
      fuente: citaATexto(informe.plazos.plazo_entrega.cita),
    } : null,
    // El 100 % y el rango de plazo ya tienen su propia casilla (arriba y en el bloque comercial).
    bloqueantes: requisitos.filter(r => r?.origen !== 'sistema' || !/cotizar el 100|plazo de entrega dentro/i.test(String(r?.que || '')))
      .map(r => ({ item: String(r?.que || '').trim(), efecto: r?.consecuencia || '', fuente: citaATexto(r?.cita) }))
      .filter(b => b.item),
  };
}

/**
 * Traduce el informe de viabilidad al checklist de trabajo.
 * Tolera v2 y v3: los campos cambiaron de sitio entre versiones (requisitos_admisibilidad vs
 * capa_c_admisibilidad, orden_anexos_propios vs documentos_infaltables) y aquí se leen ambos.
 */
export function generarItemsDesdeViabilidad(informe: any, lineasOfertadas?: number[] | null): ItemGenerado[] {
  const items: ItemGenerado[] = [];
  const adm = informe?._schema === 'v4' ? admDesdeV4(informe) : (informe?.requisitos_admisibilidad || {});
  const capaC = informe?.capa_c_admisibilidad || {};
  let orden = 0;
  const push = (it: Omit<ItemGenerado, 'orden'>) => {
    const completo: ItemGenerado = { ...it, orden: orden++ };
    items.push(completo);
    // Índice de los ANEXOS/FORMATOS reales ya creados (documento a adjuntar, bloque
    // administrativo). Lo usan los bloqueantes de más abajo para pegar su advertencia sobre el
    // anexo que citan en vez de crear una fila suelta que parece otro anexo más.
    if (completo.tipo === 'documento') {
      const n = numeroDeFormatoEn(completo.titulo);
      if (n && !anexosPorNumero.has(n)) anexosPorNumero.set(n, completo);
    }
    return completo;
  };
  const anexosPorNumero = new Map<string, ItemGenerado>();
  const registroAdmin = creaRegistroAdmin();

  // ── BLOQUE ADMINISTRATIVO ─────────────────────────────────────────────────────
  // 1) Anexos propios que la IA mandó crear (v3) — el orden de trabajo de la Fase 4.
  const anexos: any[] = Array.isArray(adm.orden_anexos_propios) ? adm.orden_anexos_propios : [];
  for (const a of anexos) {
    // Un título que agrupa varios anexos ("Anexos Nº 1, 4 y 5") se abre en uno por anexo.
    for (const titulo of separarTituloCombinado(String(a?.que_crear || '').trim())) {
      if (!titulo || registroAdmin.esDuplicado(titulo)) continue;
      registroAdmin.registrar(titulo, push({
        bloque: tituloEsAnexo(titulo) ? bloqueDeAnexo(titulo) : 'ADMINISTRATIVO',
        tipo: tituloEsAnexo(titulo) ? 'documento' : 'dato',
        titulo: titulo.slice(0, 280),
        descripcion: [a?.que_debe_contener, a?.por_que].filter(Boolean).join(' — ') || null,
        criticidad: critDe(a?.criticidad), ponderacion: null,
        fuenteCita: a?.fuente || null, origen: 'viabilidad',
        claveOrigen: `anexo:${slug(titulo)}`,
        generable: true,          // candidato a generarse desde la app (Fase 2)
        lineaNumero: null,
      }));
    }
  }

  // 2) Documentos infaltables (v2.1) — mismo rol que los anexos propios en el informe viejo.
  const infaltables: any[] = Array.isArray(informe?.documentos_infaltables) ? informe.documentos_infaltables : [];
  for (const d of infaltables) {
    for (const titulo of separarTituloCombinado(String(d?.exige || '').trim())) {
      if (!titulo || registroAdmin.esDuplicado(titulo)) continue;   // ya vino por otra fuente
      registroAdmin.registrar(titulo, push({
        bloque: tituloEsAnexo(titulo) ? bloqueDeAnexo(titulo) : 'ADMINISTRATIVO',
        tipo: tituloEsAnexo(titulo) ? 'documento' : 'dato',
        titulo: titulo.slice(0, 280),
        descripcion: d?.cubre || null, criticidad: 'ADMISIBILIDAD_DURA', ponderacion: null,
        fuenteCita: d?.fuente || null, origen: 'viabilidad',
        claveOrigen: `anexo:${slug(titulo)}`, generable: true, lineaNumero: null,
      }));
    }
  }

  // 3) Garantías y formalidades que las bases exigen. Solo se crean si APLICAN: un checklist
  //    con quince "no aplica" no lo lee nadie.
  const exigencias: Array<{ cond: boolean; clave: string; titulo: string; desc: string | null; fuente: string | null; tipo: TipoItem }> = [
    {
      cond: !!adm.seriedad_oferta?.exige,
      clave: 'garantia_seriedad', titulo: 'Garantía de seriedad de la oferta',
      desc: 'Tomar el instrumento y adjuntarlo antes del cierre.', fuente: adm.seriedad_oferta?.fuente || null, tipo: 'documento',
    },
    {
      cond: !!adm.fiel_cumplimiento?.exige,
      clave: 'garantia_fiel_cumplimiento', titulo: 'Garantía de fiel cumplimiento',
      desc: [adm.fiel_cumplimiento?.forma && `Forma: ${adm.fiel_cumplimiento.forma}`, adm.fiel_cumplimiento?.plazo_entrega && `Plazo: ${adm.fiel_cumplimiento.plazo_entrega}`].filter(Boolean).join(' · ') || null,
      // Alerta, no documento a subir con la oferta: la garantía de fiel cumplimiento se entrega
      // DESPUÉS de adjudicar (plazo propio, ver descripción). Mientras se prepara el sobre no hay
      // nada que adjuntar, así que vive abajo, en "Alertas de cumplimiento" (pedido 24-ago-2026).
      fuente: adm.fiel_cumplimiento?.fuente || null, tipo: 'dato',
    },
    {
      cond: !!(adm.boleta?.aplica ?? capaC.boleta_aplica),
      clave: 'boleta_garantia', titulo: 'Boleta de garantía',
      desc: adm.boleta?.detalle || (capaC.umbral_utm ? `Umbral: ${capaC.umbral_utm} UTM` : null),
      fuente: adm.boleta?.fuente || null, tipo: 'dato',   // misma razón que fiel cumplimiento
    },
    {
      cond: !!(adm.firma_puno_y_letra?.exigida ?? capaC.firma_puno_y_letra),
      clave: 'firma_puno_y_letra', titulo: 'Firma de puño y letra en los anexos',
      desc: adm.firma_puno_y_letra?.evidencia_textual || 'Los anexos deben ir firmados a mano, escaneados. Firma digital no sirve.',
      fuente: adm.firma_puno_y_letra?.fuente || null, tipo: 'dato',
    },
    {
      cond: !!adm.contrato?.exige,
      clave: 'contrato', titulo: 'Suscripción de contrato',
      desc: adm.contrato?.plazos ? `Plazos: ${adm.contrato.plazos}` : null,
      fuente: adm.contrato?.fuente || null, tipo: 'dato',
    },
    {
      cond: !!(adm.cotizar_100?.aplica ?? capaC.cotizar_100_obligatorio?.aplica ?? informe?.modalidad?.cotizar_100_obligatorio),
      clave: 'cotizar_100', titulo: 'Cotizar el 100% de los ítems',
      desc: 'Si queda un ítem sin cotizar, la oferta se declara inadmisible. Revisar la planilla completa.',
      fuente: adm.cotizar_100?.fuente || capaC.cotizar_100_obligatorio?.fuente || null, tipo: 'dato',
    },
  ];
  for (const e of exigencias) {
    // registroAdmin también, aunque estas 6 tengan clave fija propia (`adm:...`): la IA puede
    // haber listado la MISMA garantía dentro de orden_anexos_propios con otra redacción, y sin
    // este chequeo esta rama la duplicaba siempre — nunca comparaba contra lo ya generado.
    if (!e.cond || registroAdmin.esDuplicado(e.titulo)) continue;
    registroAdmin.registrar(e.titulo, push({
      bloque: 'ADMINISTRATIVO', tipo: e.tipo, titulo: e.titulo, descripcion: e.desc,
      criticidad: 'ADMISIBILIDAD_DURA', ponderacion: null, fuenteCita: e.fuente,
      origen: 'viabilidad', claveOrigen: `adm:${e.clave}`, generable: false, lineaNumero: null,
    }));
  }

  // 4) Bloqueantes sueltos que la IA detectó y no calzan en ninguna casilla fija.
  const bloqueantes: any[] = [
    ...(Array.isArray(adm.bloqueantes) ? adm.bloqueantes : []),
    ...(Array.isArray(capaC.bloqueantes) ? capaC.bloqueantes : []),
  ];
  // OJO: los bloqueantes NO se cruzan contra registroAdmin (a diferencia de las 3 fuentes de
  // arriba). Un bloqueante suele CITAR el número de un anexo como contexto de la advertencia
  // ("No firmar Anexo N°8", "Incumplir características críticas en Anexo N°4 es causal de
  // inadmisibilidad") sin SER ese anexo — es un riesgo/consecuencia, no el documento en sí. El
  // match por N° de formato los fusionaba con el documento real y se perdía la advertencia
  // (caso real: varios negocios el 24-ago-2026). Solo se dedupea contra sí mismo, exacto — el
  // problema que este loop resuelve es que adm.bloqueantes y capaC.bloqueantes pueden repetir la
  // MISMA frase literal.
  const clavesBloqueantes = new Set<string>();
  for (const b of bloqueantes) {
    const titulo = String(typeof b === 'string' ? b : (b?.item || b?.titulo || '')).trim();
    const claveLocal = slug(titulo);
    if (!titulo || clavesBloqueantes.has(claveLocal)) continue;
    clavesBloqueantes.add(claveLocal);
    // Si el bloqueante CITA un Anexo/Formato que ya existe como documento a subir, la advertencia
    // se pega a ESE anexo en vez de abrir una fila propia: como fila suelta se leía como "otro
    // anexo más", y encima aparecía abajo, entre las alertas, lejos del documento del que habla
    // (caso real 2724-35-LP26: los bloqueantes de los Anexos N°3 y N°7 — pedido 24-ago-2026).
    // No se pierde nada: el texto íntegro queda en la descripción del anexo, que ya es
    // ADMISIBILIDAD_DURA.
    const numeroCitado = numeroDeFormatoEn(titulo);
    const anexoCitado = numeroCitado ? anexosPorNumero.get(numeroCitado) : undefined;
    if (anexoCitado) {
      const efecto = (typeof b === 'object' && b?.efecto) || '';
      const aviso = [titulo, efecto].filter(Boolean).join(' — ');
      if (!(anexoCitado.descripcion || '').includes(titulo)) {
        anexoCitado.descripcion = [anexoCitado.descripcion, `⚠ ${aviso}`].filter(Boolean).join(' · ').slice(0, 1000);
      }
      anexoCitado.criticidad = 'ADMISIBILIDAD_DURA';
      continue;
    }
    push({
      bloque: 'ADMINISTRATIVO', tipo: 'dato', titulo: titulo.slice(0, 280),
      descripcion: (typeof b === 'object' && b?.efecto) || null, criticidad: 'ADMISIBILIDAD_DURA',
      ponderacion: null, fuenteCita: (typeof b === 'object' && b?.fuente) || null,
      origen: 'viabilidad', claveOrigen: `bloqueante:${slug(titulo)}`, generable: false, lineaNumero: null,
    });
  }

  // ── BLOQUE TÉCNICO: líneas con características a auditar (Auditor Técnico, Fase 1) ──────────
  // Una cabecera 'linea_tecnica' por cada línea/producto que trae caracteristicas[] en el informe.
  // A diferencia del bloque COMERCIAL (que solo genera filas por línea si esPorLinea(informe)),
  // esto se genera SIEMPRE: la auditoría de especificaciones compara productos, no depende de
  // cómo se factura — en suma alzada puede haber igual varios productos con fichas distintas
  // dentro del mismo total. Las características HIJAS (comparación real) no se generan aquí:
  // sincronizar() sigue siendo puro-DB y rápido (nada de IA en el GET); se disparan bajo demanda
  // desde la UI ("Validar línea"), ver app/lib/auditor-tecnico.ts.
  const lineasTecnicas = lineasTecnicasDelInforme(informe);
  for (const l of lineasTecnicas) {
    if (l.caracteristicas.length === 0) continue;
    push({
      bloque: 'TECNICO', tipo: 'linea_tecnica',
      titulo: tituloDeLineaTecnica(l),
      descripcion: descripcionDeLineaTecnica(l),
      // Marca exclusiva sin equivalente admitido: un incumplimiento aquí puede inhabilitar la
      // oferta, igual que otros puntos duros del checklist. El resto afecta puntaje, no admisibilidad.
      criticidad: l.clasificacion === 'especifico' && l.admiteEquivalente === false ? 'ADMISIBILIDAD_DURA' : 'PUNTAJE_CONDICIONANTE',
      ponderacion: null, fuenteCita: null, origen: 'viabilidad',
      claveOrigen: `tecnico:linea:${l.linea}`, generable: false, lineaNumero: l.linea,
    });
  }

  // ── BLOQUES TÉCNICO Y COMERCIAL: los criterios de evaluación ──────────────────
  // Cada criterio con el que se nos evalúa es un punto que hay que respaldar. Se arrastra
  // la ponderación efectiva y la forma de aplicación para que el asesor vea, al lado del
  // check, cuántos puntos se juega en esa fila.
  // El plazo aparece por dos lados: como criterio evaluado y como rango de admisibilidad. Es UN
  // solo dato a comprometer, así que se fusionan bajo la misma clave — si no, el asistente tiene
  // que escribir el mismo número dos veces y el asesor aprobarlo dos veces.
  const rango = adm.plazo_entrega_rango;
  const hayRango = !!(rango && (rango.min || rango.max));
  const textoRango = hayRango
    ? `Rango admisible: ${rango.min || '—'} a ${rango.max || '—'}.${rango.fuera_de_rango_inadmisible === false ? '' : ' Fuera de rango la oferta es inadmisible.'}`
    : null;
  const CLAVE_PLAZO = 'comercial:plazo_entrega';

  const criterios: any[] = Array.isArray(informe?.criterios_evaluacion?.criterios) ? informe.criterios_evaluacion.criterios : [];
  for (const c of criterios) {
    const nombre = String(c?.nombre || '').trim();
    if (!nombre) continue;
    // El criterio precio NO se convierte en un punto documental: se cubre con el bloque de
    // precios (abajo), que es el que respeta la modalidad. Duplicarlo confunde al asistente.
    if (RE_PRECIO.test(nombre)) continue;

    const pond = num(c?.ponderacion_efectiva) ?? num(c?.ponderacion) ?? num(c?.ponderacion_nominal);
    const esPlazo = RE_PLAZO.test(nombre);
    const desc = c?.forma_aplicacion || c?.medio_verificacion || null;
    // Un criterio que ES un Anexo/Formato ("Anexo N°5: Experiencia") es un documento a llenar y
    // subir: va al bloque ADMINISTRATIVO con el resto de los anexos, y se dedupea contra ellos
    // (la IA lo suele listar por los dos lados). El resto de los criterios (requisitos formales,
    // garantía del producto, mantenciones, programa de integridad, comportamiento contractual…)
    // no tiene documento propio: son condiciones que hay que respaldar, así que bajan a "Alertas
    // de cumplimiento" — regla de oro: arriba SOLO anexos y formularios (pedido 24-ago-2026).
    const criterioEsAnexo = tituloEsAnexo(nombre);
    // El MISMO requisito suele venir por dos lados: como documento a presentar y como criterio
    // con el que se puntúa ("Programa de Integridad y Ética Empresarial" en la lista de anexos +
    // "PROGRAMA DE INTEGRIDAD Y ÉTICA EMPRESARIAL 5%" en los criterios — 986278-14-LE26). Son una
    // sola casilla: se enriquece la que ya existe con la ponderación y la forma de evaluación en
    // vez de abrir una segunda fila que pide lo mismo.
    const yaExiste = registroAdmin.buscar(nombre);
    if (yaExiste) {
      if (yaExiste.ponderacion == null && pond != null) yaExiste.ponderacion = pond;
      if (desc && !(yaExiste.descripcion || '').includes(desc)) {
        yaExiste.descripcion = [yaExiste.descripcion, `Se evalúa: ${desc}`].filter(Boolean).join(' · ').slice(0, 1000);
      }
      if (!yaExiste.fuenteCita && (c?.fuente || c?.cita)) yaExiste.fuenteCita = c?.fuente || citaATexto(c?.cita) || null;
      continue;
    }
    if (criterioEsAnexo) registroAdmin.registrar(nombre);
    push({
      bloque: criterioEsAnexo ? bloqueDeAnexo(nombre) : bloqueDeCriterio(nombre),
      tipo: criterioEsAnexo ? 'documento' : 'dato',
      titulo: nombre.slice(0, 280),
      descripcion: esPlazo ? [desc, textoRango].filter(Boolean).join(' · ') || null : desc,
      // Si el plazo además tiene rango excluyente, manda la admisibilidad: no basta con
      // "sacar menos puntos", fuera de rango la oferta se cae.
      criticidad: esPlazo && hayRango ? 'ADMISIBILIDAD_DURA' : 'PUNTAJE_CONDICIONANTE',
      ponderacion: pond, fuenteCita: c?.fuente || citaATexto(c?.cita) || rango?.fuente || null, origen: 'viabilidad',
      claveOrigen: esPlazo ? CLAVE_PLAZO : `criterio:${slug(nombre)}`,
      generable: criterioEsAnexo, lineaNumero: null,
    });
  }

  // Plazo de entrega cuando NO es criterio evaluado: igual hay que comprometer un número. Antes
  // solo se creaba si el informe traía rango, y cuando la IA no lo encontraba (2736-44-LE26,
  // 28-oct-2026) no había dónde cargar el plazo: toda oferta compromete uno, así que va siempre.
  if (!items.some(i => i.claveOrigen === CLAVE_PLAZO)) {
    push({
      bloque: 'COMERCIAL', tipo: 'dato', titulo: 'Plazo de entrega ofertado',
      descripcion: textoRango ?? 'El informe no trae un rango de plazo: revisar en las bases antes de comprometerlo.',
      criticidad: hayRango ? 'ADMISIBILIDAD_DURA' : 'COMPROMISO_EJECUCION', ponderacion: null,
      fuenteCita: rango?.fuente || null, origen: 'viabilidad',
      claveOrigen: CLAVE_PLAZO, generable: false, lineaNumero: null,
    });
  }

  // ── BLOQUE COMERCIAL: el precio, con la forma que manda la modalidad ──────────
  // suma_alzada → un único precio total. por_linea → un precio por línea, y el asistente
  // marca a cuáles se oferta (se puede postular a un subconjunto).
  if (esPorLinea(informe)) {
    // La MISMA lista que ofrece el selector (ver lineasOfertablesDelInforme): si una línea se
    // puede elegir, tiene que poder cotizarse.
    const lineas = lineasOfertablesDelInforme(informe);
    if (lineas.length > 0) {
      for (const l of lineas) {
        push({
          bloque: 'COMERCIAL', tipo: 'precio',
          titulo: `Línea ${l.linea} — ${l.descripcion}`,
          descripcion: [l.cantidad != null && `Cantidad: ${l.cantidad}`, l.unidad].filter(Boolean).join(' ') || null,
          criticidad: 'ADMISIBILIDAD_DURA', ponderacion: null, fuenteCita: null,
          origen: 'modalidad', claveOrigen: `precio:linea:${l.linea}`, generable: false,
          lineaNumero: l.linea,
        });
      }
    } else {
      // Es por línea pero el manifiesto vino vacío: no inventamos líneas, pedimos el total y
      // que el asesor lo revise. Mejor un punto honesto que un checklist falso.
      push({
        bloque: 'COMERCIAL', tipo: 'precio', titulo: 'Precio ofertado (revisar líneas)',
        descripcion: 'La licitación se cotiza por línea, pero el informe no trajo el detalle de líneas. Cargar el total y verificar el formulario económico.',
        criticidad: 'ADMISIBILIDAD_DURA', ponderacion: null, fuenteCita: null,
        origen: 'modalidad', claveOrigen: 'precio:total', generable: false, lineaNumero: null,
      });
    }
  } else {
    push({
      bloque: 'COMERCIAL', tipo: 'precio', titulo: 'Precio total ofertado',
      descripcion: 'Suma alzada: un único total para toda la licitación.',
      criticidad: 'ADMISIBILIDAD_DURA', ponderacion: null, fuenteCita: null,
      origen: 'modalidad', claveOrigen: 'precio:total', generable: false, lineaNumero: null,
    });
  }

  return filtrarPorLineasOfertadas(items, lineasOfertadas);
}

/**
 * SELECTOR DE LÍNEAS A OFERTAR (migración 78) — en una licitación por línea casi nunca se postula
 * a todas, y hasta ahora el checklist creaba trabajo para TODAS: una fila `linea_tecnica` por cada
 * línea del informe (caso real 986278-14-LE26: se oferta solo la Línea 7 y salían las 7) y un
 * precio por cada línea. Con la decisión guardada, el trabajo se genera solo para lo que se oferta.
 *
 * Se filtra en UN solo lugar, por `lineaNumero`, en vez de meter la condición dentro de cada
 * bloque: así cualquier tipo de ítem por línea que se agregue después queda cubierto solo por
 * traer su número de línea, sin que nadie tenga que acordarse de repetir el filtro.
 *
 * FAIL-OPEN a propósito: sin decisión guardada (undefined/null) — y también con una lista vacía,
 * que solo puede venir de un bug o de datos corruptos — se genera TODO, igual que antes de esta
 * migración. Olvidarse de contestar el banner nunca puede hacer desaparecer trabajo del checklist.
 * Los ítems sin línea (anexos administrativos, plazo, precio total) nunca se filtran.
 */
export function filtrarPorLineasOfertadas(items: ItemGenerado[], lineasOfertadas?: number[] | null): ItemGenerado[] {
  if (!lineasOfertadas || lineasOfertadas.length === 0) return items;
  const ofertadas = new Set(lineasOfertadas);
  return items.filter(it => it.lineaNumero == null || ofertadas.has(it.lineaNumero));
}

/**
 * ¿Esta fila se muestra abajo, en "Alertas de cumplimiento", en vez de dentro de su bloque?
 * Fuente única de la regla: la usan la pantalla del Auditor, el estado por bloque y el decisor
 * de generación de anexos, para que los tres cuenten exactamente lo mismo.
 * El plazo es tipo 'dato' pero NO es alerta: se compromete junto al precio, en el bloque comercial.
 */
export function esAlertaDeCumplimiento(i: { tipo: string; clave_origen?: string | null }): boolean {
  return i.tipo === 'dato' && i.clave_origen !== CLAVE_ITEM_PLAZO;
}

// ═══ RESUMEN Y GATE ═════════════════════════════════════════════════════════════

export interface ResumenChecklist {
  total: number;
  aprobados: number;
  porAprobar: number;          // esperando visto bueno del asesor (CARGADO)
  pendientes: number;
  observados: number;
  bloqueantesPendientes: number;
  listoParaPostular: boolean;
  avance: number;              // 0-100
}

/** Las líneas técnicas salieron del Checklist (27-oct-2026, decisión del dueño): su comparación, firma y aprobación son del
 *  Auditor (compra y técnico). Las filas `linea_tecnica` siguen en la tabla, pero NO cuentan para el avance, el estado del
 *  bloque, el semáforo ni la bandeja de aprobaciones, y la pantalla no las muestra. Los otros ítems técnicos (documentos de
 *  criterios, alertas de cumplimiento) siguen como estaban. */
export const esLineaTecnica = (i: { tipo: string }): boolean => i.tipo === 'linea_tecnica';

export function resumirChecklist(items: Array<Pick<ItemChecklist, 'estado' | 'criticidad' | 'tipo' | 'ofertamos'> & { bloque?: string; clave_origen?: string | null }>): ResumenChecklist {
  // En por-línea, una línea que decidimos NO ofertar no cuenta para el avance: descartarla es
  // una decisión válida, no una tarea pendiente.
  //
  // Antes esto miraba SOLO `tipo === 'precio'`, porque `ofertamos` nacía en el costeo y ahí solo
  // se marcaban precios. Desde el selector de líneas a ofertar (migración 78) la decisión se
  // proyecta sobre TODAS las filas con línea — incluidas las `linea_tecnica` —, así que la regla
  // se generaliza: si una fila está marcada "no ofertamos", no cuenta, sea del tipo que sea.
  // Sin esto, descartar la línea 2 dejaba su línea técnica contada como pendiente para siempre.
  // El Checklist de la pestaña cuenta solo lo que se ve ahí: Comercial, los ítems técnicos que no son líneas y las alertas de
  // cumplimiento. Los ANEXOS administrativos (documentos) se generan y aprueban en Pre-postulación › Anexos a generar y no
  // entran acá (27-oct-2026, decisión del dueño); las alertas del bloque administrativo SÍ, porque se ven en este Checklist.
  const vivos = items.filter(i => i.ofertamos !== false && !esLineaTecnica(i) && !(i.bloque === 'ADMINISTRATIVO' && !esAlertaDeCumplimiento({ tipo: i.tipo, clave_origen: i.clave_origen })));
  const aprobados  = vivos.filter(i => i.estado === 'APROBADO').length;
  const porAprobar = vivos.filter(i => i.estado === 'CARGADO').length;
  const observados = vivos.filter(i => i.estado === 'OBSERVADO').length;
  const pendientes = vivos.filter(i => i.estado === 'PENDIENTE').length;
  const bloqueantesPendientes = vivos.filter(
    i => i.criticidad === 'ADMISIBILIDAD_DURA' && i.estado !== 'APROBADO',
  ).length;

  return {
    total: vivos.length, aprobados, porAprobar, pendientes, observados,
    bloqueantesPendientes,
    listoParaPostular: vivos.length > 0 && bloqueantesPendientes === 0,
    avance: vivos.length ? Math.round((aprobados / vivos.length) * 100) : 0,
  };
}

// ═══ ESTADO POR BLOQUE (Fase 2 — Bandeja de Aprobación Transversal) ══════════════
// La spec pide aprobar el bloque TÉCNICO y el bloque COMERCIAL por separado, no ítem por ítem.
// Deliberadamente NO se persiste un estado de bloque: se computa desde los ítems que ya existen,
// así la regla "cualquier cambio posterior invalida la aprobación" queda resuelta gratis —
// transicion() ya devuelve cualquier ítem a CARGADO al editarlo, así que un bloque "APROBADO"
// vuelve solo a POR_APROBAR en cuanto algo se recarga, sin tocar esta función.
export type EstadoBloque = 'SIN_ITEMS' | 'PENDIENTE' | 'POR_APROBAR' | 'OBSERVADO' | 'APROBADO';

/** Bloques que requieren aprobación exclusiva de CA/asesor (spec §3) — ADMINISTRATIVO queda fuera. */
export const BLOQUES_CON_APROBACION_CA = ['TECNICO', 'COMERCIAL'] as const;
export type BloqueAprobable = typeof BLOQUES_CON_APROBACION_CA[number];

/** Estado agregado de UN bloque de UN negocio, a partir de sus ítems vivos. */
export function estadoDeBloque(
  items: Array<Pick<ItemChecklist, 'estado' | 'tipo' | 'ofertamos'> & { clave_origen?: string | null }>,
): EstadoBloque {
  // Las alertas de cumplimiento NO cuentan para el estado del bloque: se muestran en su propia
  // sección al final y se visan aparte. Contarlas acá dejaba el bloque técnico eternamente
  // "pendiente" por condiciones que no tienen nada que ver con las líneas técnicas, y descuadraba
  // el mensaje del generador contra el contador del encabezado ("Faltan 31" vs "0/28",
  // 986278-14-LE26, 25-ago-2026). Siguen contando en el resumen general y en el semáforo.
  //
  // El `ofertamos === false` se generaliza a CUALQUIER tipo por el mismo motivo que en
  // resumirChecklist: desde el selector de líneas (migración 78) la marca llega también a las
  // `linea_tecnica`, y mirando solo los precios el bloque TÉCNICO quedaba "pendiente" para
  // siempre por una línea a la que ni siquiera nos presentamos.
  const vivos = items.filter(i => i.ofertamos !== false && !esAlertaDeCumplimiento(i) && !esLineaTecnica(i));
  if (vivos.length === 0) return 'SIN_ITEMS';
  if (vivos.some(i => i.estado === 'CARGADO')) return 'POR_APROBAR';   // prioridad: hay algo que revisar
  if (vivos.some(i => i.estado === 'OBSERVADO')) return 'OBSERVADO';   // rebotado, esperando al asistente
  if (vivos.every(i => i.estado === 'APROBADO')) return 'APROBADO';
  return 'PENDIENTE';
}

/**
 * Transiciones válidas de la máquina de estados. Devuelve el estado destino o null si la
 * acción no aplica. El control de QUIÉN puede hacer cada acción va en la ruta API.
 */
/**
 * Acciones que el PATCH de /comercial acepta sobre un ítem.
 *
 * VIVE ACÁ, EXPORTADA, POR UN BUG REAL (26-ago-2026): la lista blanca estaba escrita a mano dentro
 * del route, así que al agregar ACUSAR/DESACUSAR (el acuse de lectura de las alertas) el servidor
 * las rechazaba con un "Petición inválida" que no decía qué faltaba — el botón se veía perfecto y
 * no hacía nada. Con la lista en un módulo puro, un test puede comprobar que todo lo que la
 * pantalla manda está acá. Ver checklist-acciones.test.mts.
 *
 * OJO: no todas pasan por transicion(). ELIMINAR_DOCUMENTO, ELIMINAR_ITEM y ACUSAR/DESACUSAR se
 * resuelven antes, con su propia lógica; transicion() modela solo la doble firma.
 *
 * ELIMINAR_ITEM (08-sep-2026, pedido del usuario): válvula manual para un duplicado que el
 * dedupe automático (ver planDeReconciliacion) no alcanzó a fusionar — pasa lo mismo que
 * ELIMINAR_DOCUMENTO pero para la FILA completa. Solo el asesor puede usarla (mismo permiso que
 * visar), para que un punto de admisibilidad no desaparezca por una acción unilateral del
 * asistente.
 */
export const ACCIONES_ITEM = [
  'CARGAR', 'APROBAR', 'OBSERVAR', 'REABRIR', 'ELIMINAR_DOCUMENTO', 'ELIMINAR_ITEM', 'ACUSAR', 'DESACUSAR',
] as const;
export type AccionItem = typeof ACCIONES_ITEM[number];

export function transicion(actual: EstadoItem, accion: 'CARGAR' | 'APROBAR' | 'OBSERVAR' | 'REABRIR'): EstadoItem | null {
  switch (accion) {
    // Cargar siempre deja el punto listo para visar, incluso si venía OBSERVADO (es el rebote
    // corregido) o APROBADO (editar algo aprobado lo devuelve a revisión: un dato aprobado que
    // cambió sin que nadie lo vea es exactamente el error que este módulo existe para evitar).
    case 'CARGAR':  return 'CARGADO';
    case 'APROBAR': return actual === 'CARGADO' ? 'APROBADO' : null;
    case 'OBSERVAR': return (actual === 'CARGADO' || actual === 'APROBADO') ? 'OBSERVADO' : null;
    case 'REABRIR': return actual === 'APROBADO' ? 'PENDIENTE' : null;
    default: return null;
  }
}

// ═══ PLAZO DE ENTREGA: nunca por sobre el máximo ════════════════════════════════
// El plazo se ofertó a mano y nadie lo cruzaba contra el rango que las bases declaran
// inadmisible: en 2724-35-LP26 se cargó "31 dias habiles" con el máximo en 30, y el asesor lo
// aprobó igual — la oferta se cae por eso. El rango ya viaja en la descripción del ítem (lo
// escribe generarItemsDesdeViabilidad más arriba), así que se lee de ahí: no hay columna nueva
// ni migración, y sirve también para las filas ya guardadas.
export const CLAVE_ITEM_PLAZO = 'comercial:plazo_entrega';

export interface RangoPlazo { min: number | null; max: number | null; inadmisibleFuera: boolean }

/** "31 dias habiles" → 31 · "hasta 30 días" → 30 · "" → null. Toma el PRIMER número del texto. */
export function diasDeTexto(texto: string | null | undefined): number | null {
  const m = /(\d{1,4})/.exec(String(texto || ''));
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

/** Lee "Rango admisible: 1 día hábil a 30 días hábiles. Fuera de rango la oferta es inadmisible." */
export function rangoPlazoDeDescripcion(desc: string | null | undefined): RangoPlazo | null {
  const t = String(desc || '');
  const m = /Rango admisible:\s*(.+?)\s+a\s+([^.·]+)/i.exec(t);
  if (!m) return null;
  const min = diasDeTexto(m[1]);
  const max = diasDeTexto(m[2]);
  if (min == null && max == null) return null;
  return { min, max, inadmisibleFuera: /fuera de rango/i.test(t) };
}

export interface VeredictoPlazo { nivel: 'ok' | 'aviso' | 'error'; mensaje: string | null }

/**
 * Veredicto del plazo comprometido contra el rango de las bases.
 *  · sobre el máximo → 'error' cuando las bases lo declaran inadmisible (se bloquea la carga);
 *    'aviso' si el informe no dijo que fuera excluyente.
 *  · bajo el mínimo → siempre 'aviso': entregar antes suele aceptarse, pero hay que mirarlo.
 */
export function validarPlazoOfertado(texto: string | null | undefined, rango: RangoPlazo | null): VeredictoPlazo {
  const dias = diasDeTexto(texto);
  if (!rango || dias == null) return { nivel: 'ok', mensaje: null };
  if (rango.max != null && dias > rango.max) {
    return {
      nivel: rango.inadmisibleFuera ? 'error' : 'aviso',
      mensaje: `El plazo máximo que aceptan las bases es ${rango.max} y estás ofertando ${dias}.`
        + (rango.inadmisibleFuera ? ' Fuera de rango la oferta es inadmisible: baja el plazo antes de cargarlo.' : ''),
    };
  }
  if (rango.min != null && dias < rango.min) {
    return { nivel: 'aviso', mensaje: `Estás ofertando ${dias} y el mínimo declarado es ${rango.min}. Revísalo con el asesor antes de comprometerlo.` };
  }
  return { nivel: 'ok', mensaje: null };
}

// ═══ RE-CLASIFICAR LO YA GUARDADO ═══════════════════════════════════════════════
// sincronizar() es INSERT IGNORE puro: nunca pisa una fila existente, y está bien — el estado y
// los valores que cargó el asistente son sagrados. Pero `bloque` y `tipo` NO son datos del
// usuario: son la decisión de DÓNDE se muestra la fila. Cuando esa decisión cambia (24-ago-2026:
// arriba solo anexos y formularios; garantías, criterios sin documento y bloqueantes abajo), las
// filas viejas se quedaban en el lugar equivocado hasta borrarlas a mano. Esto las mueve, y solo
// eso: no toca estado, valor, documentos ni firmas.
export function reubicacionDeItemGuardado(
  row: { clave_origen: string | null; titulo: string; bloque: BloqueChecklist; tipo: TipoItem },
): { bloque: BloqueChecklist; tipo: TipoItem } | null {
  const clave = String(row.clave_origen || '');
  const esAnexo = tituloEsAnexo(row.titulo);
  let destino: { bloque: BloqueChecklist; tipo: TipoItem } | null = null;

  if (clave === 'adm:garantia_fiel_cumplimiento' || clave === 'adm:boleta_garantia') {
    destino = { bloque: 'ADMINISTRATIVO', tipo: 'dato' };
  } else if (clave.startsWith('criterio:')) {
    destino = esAnexo
      ? { bloque: bloqueDeAnexo(row.titulo), tipo: 'documento' }
      : { bloque: row.bloque, tipo: 'dato' };
  } else if (clave.startsWith('anexo:')) {
    // Lo que se insertó como "anexo" pero no nombra ningún anexo (programa de integridad,
    // certificado de Tesorería, documentación de experiencia…) baja a las alertas.
    destino = esAnexo ? { bloque: bloqueDeAnexo(row.titulo), tipo: 'documento' } : { bloque: 'ADMINISTRATIVO', tipo: 'dato' };
  } else if (clave === CLAVE_ITEM_PLAZO) {
    destino = { bloque: 'COMERCIAL', tipo: 'dato' };
  }

  if (!destino || (destino.bloque === row.bloque && destino.tipo === row.tipo)) return null;
  return destino;
}

// ═══ ANEXOS QUE EXISTEN COMO ARCHIVO ════════════════════════════════════════════
// El checklist se armaba SOLO con lo que la IA listó en el informe de viabilidad, y cuando el
// informe se saltaba un anexo, ese anexo no existía para nadie — aunque el archivo estuviera
// descargado y a la vista en la pestaña de documentos. Caso real 25-ago-2026 (986278-14-LE26):
// la licitación trae 5 anexos de oferente y el Auditor mostraba 4; faltaba el
// "ANEXO_N°3_DECLARACION_JURADA_SIMPLE_UTP.docx". El archivo descargado de Mercado Público es un
// hecho, no una interpretación: si existe, hay una casilla. Se cruza con lo que ya generó el
// informe (mismo dedupe por N° de formato / núcleo) para no duplicar el que sí venía.
const RE_EXT_DOC = /\.(docx?|xlsx?|pdf|odt|rtf)$/i;

/** "ANEXO_N°3_DECLARACION_JURADA_SIMPLE_UTP.docx" → "Anexo N°3 Declaracion Jurada Simple Utp" */
export function tituloDesdeNombreDeArchivo(nombre: string): string {
  const base = String(nombre || '').replace(RE_EXT_DOC, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base
    .split(' ')
    .map(p => (/^[A-ZÁÉÍÓÚÑ°º\d.,()/-]+$/.test(p) && p.length > 3
      // Nombre en MAYÚSCULAS (como los baja MP): se pasa a Capitalizado para que se lea. Las
      // partes cortas (N°3, UTP, IVA) se dejan tal cual — son siglas o numeración.
      ? p.charAt(0) + p.slice(1).toLowerCase()
      : p))
    .join(' ')
    .slice(0, 280);
}

/** Un archivo suelto «Anexo N°3.pdf» / «Formulario N°2» / «Formato 5» que cayó en la caja catch-all
 *  ANEXOS_OFERENTE: es un anexo individual (no un paquete apilado, cuyo nombre no es así), así que
 *  tiene casilla sin que haya que arrastrarlo a mano a Anexos Administrativos (1090-17-LE26). */
export function esArchivoDeAnexoSuelto(nombre: string): boolean {
  const base = String(nombre || '').replace(RE_EXT_DOC, '').trim();
  // «FORMULARIOS N°2» (plural) es suelto; «FORMULARIOS N°1, N°3, N°4 y N°5» es un paquete: no.
  if ((base.match(/n[°º]\s*\d+/gi) ?? []).length > 1) return false;
  return /^(?:anexo|formulario|formato)s?[\s_.-]*n?[°º.]*[\s_.-]*\d+[a-z]?(?:[\s_.-]|$)/i.test(base);
}

/** Los archivos de «Documentos» que alimentan las casillas de anexo: las 3 cajas de anexos ya
 *  clasificados + los anexos sueltos de Anexos Oferente. */
export function nombresDeArchivosConCasilla(docs: Array<{ documento_nombre: string; categoria: string }>): string[] {
  return docs
    .filter(d => d.categoria !== 'ANEXOS_OFERENTE' || esArchivoDeAnexoSuelto(d.documento_nombre))
    .map(d => d.documento_nombre);
}

/**
 * Una casilla por cada archivo de anexo de la licitación que todavía no tenga la suya.
 * `yaGenerados` son los ítems que salieron del informe en esta misma corrida; el filtro contra lo
 * ya PERSISTIDO lo sigue haciendo excluirYaExistentes() en sincronizar().
 */
export function itemsDesdeArchivosDeAnexo(
  nombresArchivo: string[], yaGenerados: ItemGenerado[], ordenInicial = 900,
): ItemGenerado[] {
  const registro = creaRegistroAdmin();
  for (const it of yaGenerados) {
    if (it.tipo === 'documento') registro.registrar(it.titulo);
  }
  const out: ItemGenerado[] = [];
  let orden = ordenInicial;
  for (const nombre of nombresArchivo) {
    const titulo = tituloDesdeNombreDeArchivo(nombre);
    // Solo archivos que de verdad son un anexo/formulario: en esas cajas también caen bases y
    // documentos del proceso mal clasificados a mano.
    if (!titulo || !tituloEsAnexo(titulo) || registro.esDuplicado(titulo)) continue;
    registro.registrar(titulo);
    out.push({
      bloque: bloqueDeAnexo(titulo), tipo: 'documento', titulo,
      descripcion: `Anexo de la licitación (${nombre}). El informe no lo listó: revisar en las bases si aplica a esta oferta.`,
      criticidad: 'ADMISIBILIDAD_DURA', ponderacion: null, fuenteCita: nombre,
      origen: 'documentos', claveOrigen: `anexo:archivo:${slug(titulo)}`,
      generable: true, lineaNumero: null, orden: orden++,
    });
  }
  return out;
}

/**
 * Anexos que salieron de «Separar» y comparten número — un «Formulario N°2 Especificaciones Técnicas»
 * por producto (1057922-28-LP26: 7 archivos). Pedido del dueño (04-nov-2026): «si los separo es porque
 * se deben llenar»; con una sola casilla «Formulario N°2» seis de los siete no aparecían en
 * Pre-postulación. Cada archivo tiene su casilla, y la casilla genérica del informe con ese número
 * queda reemplazada (sincronizar() la saca si nadie la trabajó). Solo archivos de Separar: dos archivos
 * con el mismo número bajados de Mercado Público suelen ser el mismo anexo en Word y PDF.
 */
/** Clave de esas casillas: la reconciliación no las funde entre sí aunque compartan número. */
export const CLAVE_ANEXO_SEPARADO = 'anexo:separado:';

export function casillasDeAnexosSeparados(
  nombresSeparados: string[], informe: ItemGenerado[], ordenInicial = 850,
): { items: ItemGenerado[]; nombres: string[]; reemplazados: Set<string> } {
  const grupos = new Map<string, Map<string, string>>();   // número → título → nombre de archivo
  for (const nombre of nombresSeparados) {
    const titulo = tituloDesdeNombreDeArchivo(nombre);
    const numeros = numerosDeFormatoEn(titulo);
    if (!titulo || !tituloEsAnexo(titulo) || numeros.length !== 1) continue;
    const g = grupos.get(numeros[0]) ?? new Map<string, string>();
    if (!g.has(titulo)) g.set(titulo, nombre);
    grupos.set(numeros[0], g);
  }
  const items: ItemGenerado[] = [];
  const nombres: string[] = [];
  const reemplazados = new Set<string>();
  let orden = ordenInicial;
  for (const [numero, porTitulo] of grupos) {
    if (porTitulo.size < 2) continue;
    const base = informe.find(it => it.tipo === 'documento' && numerosDeFormatoEn(it.titulo).includes(numero));
    for (const it of informe) {
      if (it.tipo === 'documento' && it.claveOrigen.startsWith('anexo:') && numerosDeFormatoEn(it.titulo).length === 1
        && numerosDeFormatoEn(it.titulo)[0] === numero) reemplazados.add(it.claveOrigen);
    }
    for (const [titulo, nombre] of porTitulo) {
      nombres.push(nombre);
      items.push({
        bloque: bloqueDeAnexo(titulo), tipo: 'documento', titulo,
        descripcion: base?.descripcion ?? `Anexo separado de la licitación (${nombre}).`,
        criticidad: base?.criticidad ?? 'ADMISIBILIDAD_DURA', ponderacion: null, fuenteCita: nombre,
        origen: 'documentos', claveOrigen: `${CLAVE_ANEXO_SEPARADO}${slug(titulo)}`,
        generable: true, lineaNumero: null, orden: base?.orden ?? orden++,
      });
    }
  }
  return { items, nombres, reemplazados };
}

// ═══ RECONCILIAR LO YA GUARDADO ════════════════════════════════════════════════
// sincronizar() nunca borra ni edita filas existentes, y por eso las decisiones nuevas solo
// aplicaban a negocios nuevos. Dos casos reales quedaron a la vista en 986278-14-LE26 (25-ago-2026):
//  · "Firma de Anexo N°1 autorizada ante Notario" — un BLOQUEANTE que cita el Anexo N°1 y se veía
//    abajo como si fuera otro anexo. Su lugar es la descripción del Anexo N°1.
//  · "Programa de Integridad y Ética Empresarial" (documento) + "PROGRAMA DE INTEGRIDAD Y ÉTICA
//    EMPRESARIAL 5%" (criterio) — el mismo requisito pidiéndose dos veces.
// Esto arma el plan para arreglarlos sobre filas ya guardadas, con una regla estricta: la fila
// absorbida solo se BORRA si está virgen (nadie la cargó, aprobó, observó ni le subió nada). Si
// alguien la trabajó, se deja intacta y no se toca nada — mejor un duplicado visible que perder
// evidencia.
export interface FilaReconciliable {
  id: number;
  bloque: BloqueChecklist;
  tipo: TipoItem;
  titulo: string;
  descripcion: string | null;
  clave_origen: string | null;
  ponderacion: number | null;
  /** ¿Nadie la tocó todavía? (PENDIENTE, sin documentos, sin valor, sin observación, sin firmas) */
  virgen: boolean;
}

export interface PlanReconciliacion {
  /** Ediciones sobre la fila que se conserva. */
  absorber: Array<{ id: number; descripcion?: string; ponderacion?: number }>;
  /** Filas duplicadas/absorbidas que se pueden borrar sin perder nada. */
  borrar: number[];
}

export function planDeReconciliacion(filas: FilaReconciliable[]): PlanReconciliacion {
  const plan: PlanReconciliacion = { absorber: [], borrar: [] };
  const edicionesPorId = new Map<number, { descripcion?: string; ponderacion?: number }>();
  const anexos = filas.filter(f => f.bloque === 'ADMINISTRATIVO' && f.tipo === 'documento');

  const editar = (destino: FilaReconciliable, texto: string | null, ponderacion: number | null) => {
    const previo = edicionesPorId.get(destino.id) || {};
    const descActual = previo.descripcion ?? destino.descripcion ?? '';
    if (texto && !descActual.includes(texto)) {
      previo.descripcion = [descActual, texto].filter(Boolean).join(' · ').slice(0, 1000);
    }
    if (ponderacion != null && destino.ponderacion == null && previo.ponderacion == null) {
      previo.ponderacion = ponderacion;
    }
    if (previo.descripcion !== undefined || previo.ponderacion !== undefined) edicionesPorId.set(destino.id, previo);
  };

  for (const f of filas) {
    const clave = String(f.clave_origen || '');

    // 1) Bloqueante que cita un anexo que existe como documento → se pega a ese anexo.
    if (clave.startsWith('bloqueante:')) {
      const numero = numeroDeFormatoEn(f.titulo);
      const destino = numero ? anexos.find(a => numeroDeFormatoEn(a.titulo) === numero) : undefined;
      if (destino && destino.id !== f.id) {
        editar(destino, `⚠ ${f.titulo}`, null);
        if (f.virgen) plan.borrar.push(f.id);
      }
      continue;
    }

    // 2) Criterio de evaluación que repite un requisito ya listado como documento o alerta.
    if (clave.startsWith('criterio:')) {
      const destino = filas.find(o =>
        o.id !== f.id && !String(o.clave_origen || '').startsWith('criterio:')
        && !String(o.clave_origen || '').startsWith('bloqueante:')
        && coincidenEntradas(
          { numeros: numerosDeFormatoEn(f.titulo), nucleo: nucleoDeTitulo(f.titulo) },
          { numeros: numerosDeFormatoEn(o.titulo), nucleo: nucleoDeTitulo(o.titulo) },
        ));
      if (destino) {
        // La fórmula de puntaje del criterio se traslada al destino: si no, al fusionar se perdía
        // CÓMO se evalúa ese requisito, que es justo lo que el asesor necesita leer.
        editar(destino, f.descripcion ? `Se evalúa: ${f.descripcion}` : null, f.ponderacion);
        if (f.virgen) plan.borrar.push(f.id);
      }
      continue;
    }

    // 3) Un anexo COMBINADO (varios identificadores en el título, "Formatos N°2-A, 2-B, 2-C,
    //    2-D") cuyos identificadores están TODOS cubiertos por anexos individuales del mismo
    //    checklist ("Formato 2-A", "2-B", "2-C", "2-D" cada uno por su lado) se vuelve redundante
    //    y se borra — pedido explícito del usuario (07-sep-2026): "lo ideal es que estén
    //    separadas", una vez que YA separó los archivos reales prefiere trabajar cada Formato por
    //    su cuenta, no un combinado compitiendo al lado.
    //
    //    Antes esta fusión iba al revés (el combinado sobrevivía, los individuales se borraban) —
    //    el usuario lo vio en pantalla y lo corrigió: si separó los documentos, el combinado ya no
    //    aporta nada. GUARDARRAÍL: solo se borra si TODOS sus identificadores tienen un individual
    //    que los cubra — si falta uno (2-A sin separar, por ejemplo), el combinado sigue siendo la
    //    única evidencia de que ese Formato existe y no se toca, para no perder el recordatorio.
    if (clave.startsWith('anexo:') && f.tipo === 'documento') {
      const numerosF = numerosDeFormatoEn(f.titulo);
      if (numerosF.length > 1) {
        const cubiertos = new Set<string>();
        for (const o of anexos) {
          if (o.id === f.id) continue;
          const numerosO = numerosDeFormatoEn(o.titulo);
          // Solo cuenta un individual MÁS ESPECÍFICO (menos identificadores) que cae DENTRO del
          // combinado — otro combinado más grande no "cubre" a este, sería el caso inverso.
          if (numerosO.length && numerosO.length < numerosF.length && numerosO.every(n => numerosF.includes(n))) {
            numerosO.forEach(n => cubiertos.add(n));
          }
        }
        if (numerosF.every(n => cubiertos.has(n)) && f.virgen) plan.borrar.push(f.id);
        continue;
      }

      // 4) Dos filas SUELTAS (un solo identificador cada una, o ninguno) que citan el MISMO
      //    Formato/Anexo por caminos distintos: una nació del informe de viabilidad (clave
      //    'anexo:...', trae ponderación/criticidad y la cita exacta de las bases) y la otra de un
      //    archivo real ya descargado (clave 'anexo:archivo:...', solo el nombre del documento).
      //
      //    BUG REAL (08-sep-2026, reportado por el usuario, tras arreglar el identificador con
      //    código propio ADMI/ECO/TEC): la fusión del caso 3 de arriba solo dispara para un
      //    COMBINADO con VARIOS identificadores ("ADMI-1 a ADMI-4") — nunca existía una regla para
      //    el caso más común, dos filas de a UNA ("Formulario ECO-1 Oferta Económica" del informe +
      //    "2-formulario ECO 1" del archivo). Resincronizar no las tocaba y quedaban duplicadas para
      //    siempre.
      //
      //    Gana la fila con TRABAJO real (no virgen); si ninguna lo tiene, gana la del INFORME —
      //    trae ponderación y criticidad de las bases, que la del archivo no tiene — y se absorbe
      //    en su descripción una referencia al archivo real, para no perder ese dato.
      //    Las casillas de anexos SEPARADOS que comparten número (un Formulario N°2 por producto) son
      //    anexos distintos a propósito: no se funden (1057922-28-LP26).
      if (!plan.borrar.includes(f.id) && numerosF.length <= 1 && !clave.startsWith(CLAVE_ANEXO_SEPARADO)) {
        const pareja = anexos.find(o => o.id !== f.id && !plan.borrar.includes(o.id)
          && String(o.clave_origen || '').startsWith('anexo:') && !String(o.clave_origen || '').startsWith(CLAVE_ANEXO_SEPARADO)
          && numerosDeFormatoEn(o.titulo).length <= 1
          && coincidenEntradas(
            { numeros: numerosF, nucleo: nucleoDeTitulo(f.titulo) },
            { numeros: numerosDeFormatoEn(o.titulo), nucleo: nucleoDeTitulo(o.titulo) },
          ));
        if (pareja) {
          const parejaClave = String(pareja.clave_origen || '');
          const fEsArchivo = clave.startsWith('anexo:archivo:');
          const parejaEsArchivo = parejaClave.startsWith('anexo:archivo:');
          let destino: FilaReconciliable, sobrante: FilaReconciliable;
          if (!f.virgen && pareja.virgen) [destino, sobrante] = [f, pareja];
          else if (f.virgen && !pareja.virgen) [destino, sobrante] = [pareja, f];
          else if (fEsArchivo === parejaEsArchivo) [destino, sobrante] = f.id < pareja.id ? [f, pareja] : [pareja, f];
          else if (parejaEsArchivo) [destino, sobrante] = [f, pareja];
          else [destino, sobrante] = [pareja, f];

          if (sobrante.virgen) {
            const sobranteEsArchivo = String(sobrante.clave_origen || '').startsWith('anexo:archivo:');
            const texto = sobranteEsArchivo ? `Coincide con el archivo real "${sobrante.titulo}".` : sobrante.descripcion;
            editar(destino, texto, sobrante.ponderacion);
            plan.borrar.push(sobrante.id);
          }
        }
      }
    }
  }

  // No se edita una fila que en la misma pasada se va a borrar.
  const aBorrar = new Set(plan.borrar);
  for (const [id, cambios] of edicionesPorId) {
    if (!aBorrar.has(id)) plan.absorber.push({ id, ...cambios });
  }
  return plan;
}

// ═══ RECONCILIACIÓN DE LÍNEAS TÉCNICAS ══════════════════════════════════════════
//
// POR QUÉ EXISTE (03-sep-2026, caso real 1271359-92-LE26 traído por el usuario: "el auditor no
// detecta las líneas ni los ítems de las líneas… yo seleccioné la línea 2 y no me muestra nada").
//
// Las filas `linea_tecnica` se materializan UNA vez, con la numeración que el informe tenía ese
// día. Esa numeración puede cambiar después — por un re-análisis de la viabilidad, o porque el
// checklist se generó antes del fix de numeración del 26-ago-2026 (`Number("L7")` = NaN caía al
// ÍNDICE del array, así que una licitación de 2 canastas con 6 productos dejaba 6 filas
// numeradas 1..6). Nadie limpiaba esas filas viejas, y el desfase envenena todo lo que viene
// después:
//   · el selector de líneas ofrece las líneas REALES (2), pero el checklist muestra 6;
//   · la proyección de `ofertamos` se abstiene (fail-open, ver lineas-oferta.ts) porque la
//     numeración no calza — así que elegir "ofertamos solo la línea 2" no atenúa nada y el
//     asistente sigue viendo arriba la línea 1, que no vamos a ofertar;
//   · la línea que SÍ se oferta se ve incompleta: su fila conserva el título de UN producto
//     ("Línea 2 — Locker metálicos colores") cuando el informe actual dice que esa canasta son 5
//     productos con 55 características.
// Medido en producción: 31 de 243 negocios con checklist técnico estaban así, y solo 2 tenían
// trabajo cargado en las filas sobrantes.
//
// La reconciliación es deliberadamente conservadora: borra SOLO filas vírgenes de líneas que ya
// no existen (nadie pierde trabajo) y refresca título/descripción de las que sí existen (son
// datos derivados del informe, no trabajo humano). Una fila huérfana CON trabajo no se toca: se
// devuelve en `conflictivas` para avisarlo en pantalla y que lo resuelva una persona.

/** El título de la fila de una línea técnica. Fuente única: la usan el generador y la
 *  reconciliación, para que no puedan divergir y "refrescar" no reescriba en loop. */
export function tituloDeLineaTecnica(l: { linea: number; nombre: string }): string {
  return `Línea ${l.linea} — ${l.nombre}`.slice(0, 300);
}

/** La descripción de la fila de una línea técnica (cuántas especificaciones hay que verificar). */
export function descripcionDeLineaTecnica(l: { caracteristicas: unknown[] }): string {
  return `${l.caracteristicas.length} característica(s) técnica(s) a verificar.`;
}

export interface FilaLineaTecnicaExistente {
  id: number;
  lineaNumero: number | null;
  titulo: string;
  descripcion: string | null;
  /** ¿Nadie la tocó todavía? (PENDIENTE, sin documentos, sin características comparadas, sin firmas) */
  virgen: boolean;
}

export interface PlanLineasTecnicas {
  /** Filas de líneas que ya no existen y que nadie trabajó: se pueden borrar sin perder nada. */
  borrar: number[];
  /** Filas de líneas que SÍ existen pero con el título/descripción de una versión vieja del informe. */
  retitular: Array<{ id: number; titulo: string; descripcion: string }>;
  /** Filas de líneas que ya no existen pero que YA TIENEN TRABAJO: no se tocan, se avisan. */
  conflictivas: Array<{ id: number; lineaNumero: number | null; titulo: string }>;
}

export function planDeLineasTecnicas(filas: FilaLineaTecnicaExistente[], informe: any): PlanLineasTecnicas {
  const plan: PlanLineasTecnicas = { borrar: [], retitular: [], conflictivas: [] };
  // Las líneas REALES son las mismas que generaría el checklist hoy: las que traen
  // características (ver generarItemsDesdeViabilidad). Sin ninguna no hay con qué comparar —
  // fail-open, no se toca nada: un informe que se quedó sin productos (re-análisis fallido,
  // lectura incompleta) jamás puede borrar el trabajo del checklist.
  const reales = new Map(lineasTecnicasDelInforme(informe).filter(l => l.caracteristicas.length).map(l => [l.linea, l]));
  if (reales.size === 0) return plan;

  for (const f of filas) {
    const real = f.lineaNumero == null ? undefined : reales.get(f.lineaNumero);
    if (!real) {
      if (f.virgen) plan.borrar.push(f.id);
      else plan.conflictivas.push({ id: f.id, lineaNumero: f.lineaNumero, titulo: f.titulo });
      continue;
    }
    // El título/descripción se refrescan SOLO en filas vírgenes. En una fila ya trabajada el
    // título es la referencia de contra qué se comparó: si un re-análisis corrió la numeración,
    // la línea 5 puede ser hoy otro producto, y renombrarla en silencio dejaría el veredicto de
    // un producto colgando del nombre de otro. Ahí se prefiere el desfase visible.
    if (!f.virgen) continue;
    const titulo = tituloDeLineaTecnica(real);
    const descripcion = descripcionDeLineaTecnica(real);
    if (f.titulo !== titulo || (f.descripcion || '') !== descripcion) {
      plan.retitular.push({ id: f.id, titulo, descripcion });
    }
  }
  return plan;
}

/**
 * ¿Hay filas `linea_tecnica` de líneas que el informe actual ya no tiene? Se calcula en memoria
 * (las líneas reales salen del informe, sin consultas) para que el GET del Auditor pueda
 * auto-sanarse sin pagar una consulta extra en cada carga de pantalla: sincronizar() solo corre
 * cuando el informe es MÁS NUEVO que el checklist, así que un checklist numerado con una escala
 * vieja no se arreglaría nunca solo.
 */
export function hayLineasTecnicasHuerfanas(
  items: Array<{ tipo: string; linea_numero: number | null }>,
  informe: any,
): boolean {
  const reales = new Set(lineasTecnicasDelInforme(informe).filter(l => l.caracteristicas.length).map(l => l.linea));
  if (reales.size === 0) return false; // sin líneas en el informe no hay con qué comparar (fail-open)
  return items.some(i => i.tipo === 'linea_tecnica' && (i.linea_numero == null || !reales.has(Number(i.linea_numero))));
}

// ═══ FILAS DE PRECIO QUE YA NO CORRESPONDEN A LA MODALIDAD ═══════════════════════
//
// POR QUÉ EXISTE (03-sep-2026, 1271359-92-LE26, el usuario mirando su propia pantalla): el bloque
// COMERCIAL mostraba "Total ofertado (2 líneas) $39.112.646" cuando se oferta UNA sola línea de
// $19.556.323. El total salía de sumar la fila por línea CON la fila "Precio total ofertado"
// (`precio:total`), que quedó de cuando el informe clasificaba la licitación como suma alzada: el
// mismo dinero contado dos veces. Y de ahí se contagiaba todo lo demás —el Motor Comercial decía
// "el checklist tiene un precio de $39.112.646… reabre el punto", una alerta falsa sobre una
// cifra que no existía en ninguna parte, y el bloque pedía aprobar un punto de más antes de
// generar el anexo económico.
//
// La modalidad de un informe puede cambiar entre análisis (por_linea ↔ suma_alzada). Las filas de
// precio de la modalidad ANTERIOR no se borran solas y siguen contando en todas partes, porque
// todo el sistema suma "las filas tipo precio que se ofertan".
//
// Se reusa `ofertamos = 0` en vez de inventar un estado nuevo: esa marca YA significa "esta fila
// no entra al total, ni al avance, ni bloquea el anexo" y la respetan la UI, el resumen del
// bloque, el auto-precarga del costeo y las dos consultas que suman el total ofertado. Una fila
// virgen se borra; una con un valor cargado se conserva a la vista, atenuada — nunca se borra un
// número que escribió una persona.

export interface FilaPrecioExistente {
  id: number;
  claveOrigen: string | null;
  ofertamos: boolean | null;
  /** ¿Nadie la tocó todavía? (PENDIENTE, sin valor, sin firmas) */
  virgen: boolean;
}

export interface PlanFilasPrecio {
  /** Filas de la modalidad vieja que nadie trabajó: se borran. */
  borrar: number[];
  /** Filas de la modalidad vieja CON un valor cargado: se marcan `ofertamos = 0` y quedan a la vista. */
  desactivar: number[];
}

const ES_PRECIO_LINEA = /^precio:linea:/;

/** Las filas de precio que sobran para la modalidad actual del informe. */
function filasPrecioObsoletas<T extends { claveOrigen: string | null }>(filas: T[], informe: any): T[] {
  const porLinea = filas.filter(f => ES_PRECIO_LINEA.test(String(f.claveOrigen || '')));
  const totales = filas.filter(f => String(f.claveOrigen || '') === 'precio:total');
  if (!porLinea.length || !totales.length) return []; // solo hay una forma: no hay nada que decidir

  if (esPorLinea(informe)) {
    // OJO: "por línea" sin líneas en el informe es justo el caso en que el generador crea a
    // propósito un `precio:total` ("revisar líneas"). Ahí el total NO sobra.
    return lineasOfertablesDelInforme(informe).length > 0 ? totales : [];
  }
  return porLinea; // suma alzada: el total manda y los precios por línea son los que sobran
}

export function planDeFilasPrecio(filas: FilaPrecioExistente[], informe: any): PlanFilasPrecio {
  const plan: PlanFilasPrecio = { borrar: [], desactivar: [] };
  for (const f of filasPrecioObsoletas(filas, informe)) {
    if (f.virgen) plan.borrar.push(f.id);
    else if (f.ofertamos !== false) plan.desactivar.push(f.id);
  }
  return plan;
}

/**
 * ¿Quedan filas de precio de otra modalidad TODAVÍA ACTIVAS? Se calcula en memoria sobre lo que el
 * GET ya leyó, igual que hayLineasTecnicasHuerfanas: una vez reconciliadas (borradas o con
 * `ofertamos = 0`) deja de dar true y no se vuelve a disparar.
 */
export function hayPreciosObsoletos(
  items: Array<{ tipo: string; clave_origen?: string | null; ofertamos?: boolean | null }>,
  informe: any,
): boolean {
  const filas = items
    .filter(i => i.tipo === 'precio')
    .map(i => ({ claveOrigen: i.clave_origen ?? null, ofertamos: i.ofertamos ?? null }));
  return filasPrecioObsoletas(filas, informe).some(f => f.ofertamos !== false);
}
