// app/lib/anexos-rellenar.ts
// Frente E.1 — orquestador de alto nivel: junta detección + motor de IA + relleno.
// Expone dos funciones puras (buffer → resultado, sin DB ni R2 — eso vive en anexos-datos.ts):
//
//   analizarAnexoParaUI()  — SOLO LECTURA. Para la pantalla: qué se completaría solo y qué le
//                            falta a un humano (con motivo), con un id ESTABLE por cada
//                            pendiente para que el formulario pueda mandarlo de vuelta en
//                            generarAnexoFinal().
//   generarAnexoFinal()    — aplica el auto-relleno (IA + costeo) MÁS las respuestas del
//                            humano, y devuelve el .docx final.
//
// Como no hay estado entre una llamada HTTP y la otra (analizar y generar son requests
// separados), los ids de los pendientes NO pueden depender del w14:paraId que
// normalizarParaIds() inventa para párrafos que no traían uno — ese id es aleatorio y cambia
// en cada llamada. En cambio, el ÍNDICE de aparición (posición en el documento, calculado por
// simple orden de un regex.matchAll) es determinístico para el mismo documento sin importar
// qué string de paraId le haya tocado esta vez — por eso los ids usan índice, nunca paraId.
//
// Decisión de arquitectura (3-ago-2026): QUÉ valor va en cada casilla lo decide un motor 100%
// IA (ver anexos-ia-motor.ts) — no hay diccionario de regex. Esta capa se limita a juntar los 3
// tipos de candidato detectados (celda, "Etiqueta:" en la misma línea, blanco inline) en una
// sola llamada al motor, y a aplicar por separado lo que NO es "dato de la ficha de empresa":
// precios del Motor Comercial (anexos-precios-ia.ts) y totales por sección
// (anexos-totales-seccion.ts) — eso nunca fue "el diccionario", sigue igual.
import { fetchConTimeout } from '@/app/lib/fetch-timeout';
import { quitarFondoBlanco } from '@/app/lib/imagen-sin-fondo';
import {
  normalizarParaIds, unificarRunsDeMarcadores, rellenarCeldaVacia, rellenarRunPorIndice,
  insertarImagenEnParrafo, rellenarFinDeParrafo, reemplazarTextoDeParrafo, verificarParrafos, abrirDocx, guardarDocx,
  eliminarRespaldoVmlDuplicado, sustituirCamposFormularioLegado, compactarVaciosDeRelleno, marcarKeepNext, agregarTextoBajoLineaFirma, marcarCheckbox, marcarParentesis, listarParrafos, type Parrafo,
} from '@/app/lib/anexos-docx';
import {
  analizarAnexo, extraerTablasCrudo,
  type CandidatoCelda, type CandidatoInline, type TablaCruda, type AvisoNoAplica, type RolFechaTriplete,
} from '@/app/lib/anexos-detectar';
import {
  resolverAnexoConIA, resolverEspecificacionesDesdeBasesConIA, resolverExperienciaDesdeOrdenesCompra,
  type EmpresaCampos, type Resolucion, type AlertaInadmisibilidad,
} from '@/app/lib/anexos-ia-motor';
import { repasarConIA, repasoActivado } from '@/app/lib/anexos-repaso-ia';
import { matchearFilasDePrecio } from '@/app/lib/anexos-precios-ia';
import { esCandidatoDePrecioUnitario, esPrecioUnitarioConIva } from '@/app/lib/anexos-precios-columnas';
import { resolverTablaProductosEnBlanco, RE_DESCRIPCION_DE_PRODUCTOS_OFERTADOS, textoDescripcionDeProductosOfertados } from '@/app/lib/anexos-oferta-tecnica-tabla';
import { resolverTablaPorOrden, resolverDescripcionDeItems } from '@/app/lib/anexos-tabla-por-orden';
import { resolverMontoUnicoOferta, resolverPieApilado, porcentajeIvaDeclarado, totalNetoDeItemsCosteo, montoEnPalabras } from '@/app/lib/anexos-monto-oferta';
import {
  resolverTablaConAuditor, resolverCamposSueltosConAuditor, plazoSinUnidadImpresa, resolverFichaTecnicaConAuditor,
  type DatosAuditorAnexo,
} from '@/app/lib/anexos-auditor-fuente';
import type { TotalEscrito } from '@/app/lib/anexos-total-costeo';
import { calcularTotalesPorSeccion, calcularTotalesAlPie, conTotalSueltoBajoLaTabla, calcularTotalesPorLinea, calcularMontosTotalesPorLineaSinUnitario, celdasDeRellenoDelPie, anotarCantidadDeFila, resolverTablaResumen, tituloDeTabla, encabezadosLibres, type TituloCercano } from '@/app/lib/anexos-totales-seccion';
import { detectarFormularios, RE_ENCABEZADO_FORMULARIO, type FormularioDetectado } from '@/app/lib/anexos-dividir';
import { construirDocumentoUI, leerNumeracion, type BloqueUI, type Resuelto } from '@/app/lib/anexos-documento-ui';
import { analizarSeccionesEscaneadas, type SeccionEscaneada } from '@/app/lib/anexos-imagen-escaneada';
import { cargarReglasAprendidasAnexo, cargarOverridesAprendidosAnexo } from '@/app/lib/anexos-feedback';
import { diagnosticarCobertura, type DiagnosticoCobertura } from '@/app/lib/anexos-cobertura';
import type { ItemCosteoPrecio } from '@/app/lib/motor-comercial';

export type { SeccionEscaneada } from '@/app/lib/anexos-imagen-escaneada';

export type { EmpresaCampos } from '@/app/lib/anexos-ia-motor';

const fmtNumeroCL = (n: number) => new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 }).format(n);

// El costeo y el Auditor guardan el unitario NETO. Si la columna lo pide CON IVA («VALOR UNITARIO
// CON IVA», 4844-24-LE26 Anexo N°5) va neto × (1 + IVA) redondeado al peso: el total de la línea
// (cantidad × este unitario) y el pie salen de este mismo número, así el papel cuadra a la vista.
function precioSegunColumna(etiqueta: string, neto: number, parrafos: Parrafo[]): number {
  if (!esPrecioUnitarioConIva(etiqueta)) return neto;
  const pct = porcentajeIvaDeclarado(parrafos.map(p => p.texto || '')) ?? IVA_CHILE_POR_DEFECTO;
  return Math.round(neto * (1 + pct / 100));
}

export interface CampoCompletado {
  etiqueta: string; campo: string; valor: string; via: 'ia' | 'costeo' | 'bases' | 'ordenes_compra' | 'auditor';
  formulario?: string; // a qué "FORMULARIO N°X" pertenece, para agruparlo igual que los pendientes
  // Índice de párrafo de la celda de origen (candidatosCelda) — no lo usa el modal, solo las
  // herramientas de medición (scripts/anexos-golden.mts) para alinear contra el humano por celda.
  indice?: number;
}
export interface PendienteCelda {
  id: string; etiqueta: string; formulario?: string;
  categoria?: string; motivo?: string;
  // Casilla ambigua entre dos datos reales de la ficha (hoy solo representante_nombre vs.
  // razon_social — ver la sección "NOMBRE pelado ambiguo" en anexos-determinista.ts). La pantalla
  // precarga alternativas[0] y deja cambiar a la otra con un clic.
  alternativas?: { campo: string; etiqueta: string; valor: string }[];
}
export interface PendienteInline {
  id: string; contexto: string; formulario?: string;
  parrafoCompleto?: string; posEnParrafo?: number; largoBlanco?: number;
  categoria?: string; motivo?: string;
}
export interface SeccionInfo { tipo: string; decision: string; textoEncabezado: string }

// Vista de "tabla real" (ver TablaUI abajo): a diferencia de PendienteCelda (una lista plana de
// "etiqueta: input"), esto reconstruye la tabla del Word tal cual es — todas las columnas, todas
// las filas — para que en pantalla se vea igual que el documento y quede claro a qué celda
// corresponde cada input.
// Un blanco INLINE dentro de una celda con texto propio ("SI ____ NO ____ declaro...", "Plazo de
// entrega" con relleno de puntos al lado) — mismo shape que SegmentoUI en el modal, pero acá vive
// en el backend porque lo arma construirTablaUI, no la réplica de párrafo.
export type SegmentoCeldaUI =
  | { t: 'texto'; v: string }
  | { t: 'auto'; v: string; via: 'ia' | 'costeo' | 'bases' | 'ordenes_compra' | 'auditor'; etiqueta?: string; id?: string }
  | { t: 'input'; id: string };

export interface CeldaTablaUI {
  texto: string;                                   // texto ya existente en el Word (columna, dato fijo)
  // `etiqueta` — de dónde viene este valor (ver ResolucionMostrada) — viaja hasta el frontend para
  // que el botón "corregir" (ver anexos-feedback.ts) sepa a qué TIPO de casilla enseñarle la regla.
  // `id`: la misma clave que llevaría si estuviera pendiente — con ella la pantalla puede corregir
  // el valor sin enseñarle nada al motor (ver SegmentoUI en anexos-documento-ui.ts).
  auto?: { valor: string; via: 'ia' | 'costeo' | 'bases' | 'ordenes_compra' | 'auditor'; etiqueta?: string; id?: string };   // se completó sola — se muestra el valor, sin input
  input?: { id: string };                          // blanco real pendiente — el mismo id que usa generarAnexoFinal
  // BUG REAL (3713-7-LE26): una celda con texto propio que además trae un blanco INLINE adentro
  // ("SI ____ NO ____ declaro...", "Plazo de entrega ……… días hábiles") nunca calzaba con
  // `indiceGlobal` (la celda no está vacía) — el patrón de tabla la mostraba como texto fijo de
  // solo lectura y el blanco desaparecía de la réplica, aunque el detector SÍ lo hubiera
  // encontrado (blancosInline). Cuando existe, la UI debe pintar ESTO en vez de `texto` plano.
  segmentosInline?: SegmentoCeldaUI[];
}
export interface TablaUI {
  filas: CeldaTablaUI[][]; formulario?: string;
  titulo?: string;
}

// A qué formulario ("FORMULARIO N°X") pertenece un párrafo, si el documento tiene varios
// pegados — mismo detector que usa anexos-dividir.ts para separarlos en archivos.
function formularioDe(indiceParrafo: number, formularios: FormularioDetectado[]): string | undefined {
  return formularios.find(f => indiceParrafo >= f.indiceInicio && indiceParrafo <= f.indiceFin)?.titulo;
}

export interface CampoResuelto {
  c: CandidatoCelda; campo: string; valor: string; via: 'ia' | 'costeo' | 'bases' | 'ordenes_compra' | 'auditor';
  // true si viene de camposConDosPuntos ("Etiqueta:" con el valor en la misma línea) — ese
  // párrafo YA tiene texto (la etiqueta misma), así que se escribe con rellenarFinDeParrafo
  // (agrega al final), nunca con rellenarCeldaVacia (que exige la celda vacía y revienta si no).
  dosPuntos?: boolean;
  itemCosteo?: string; // descripción del ítem del costeo de donde salió el precio unitario
}

// ── Resolución unificada: celda + "Etiqueta:" + inline en UNA sola llamada al motor ──────────
// Los candidatos de una sección que no corresponde (Persona Natural / UTP, ver
// analisis.indicesSoloManual, detección ESTRUCTURAL — no es "el diccionario") ni siquiera se
// mandan a la IA: van pendientes de una, con motivo fijo, ahorrando la llamada y garantizando
// que nunca se autocompletan por error de juicio del modelo.
// Nombre del campo con que se marca la casilla de MONTO TOTAL DE LA OFERTA resuelta desde el
// costeo (anexo económico sin tabla de ítems, ver anexos-monto-oferta.ts). Se usa además al
// generar, para que ese monto entre a `totalesEscritos` y lo revise el guardarraíl bloqueante
// (auditor-verificacion-total.ts) igual que los totales al pie de una tabla.
export const CAMPO_MONTO_TOTAL_OFERTA = 'monto_total_oferta';

const MOTIVO_SOLO_MANUAL = 'Bloque de Persona Natural o UTP — no aplica (esta empresa postula como persona jurídica individual).';
/** Ficha de empresa de persona jurídica (SPA, Ltda., S.A., EIRL…): todas las de hoy lo son. */
function esPersonaJuridica(empresa: EmpresaCampos): boolean {
  const t = String(empresa.tipo_persona_juridica || '');
  return !!t.trim() && !/persona\s+natural/i.test(t);
}
const RE_COLUMNA_DE_RESPUESTA_DEL_OFERENTE = /\bcumple\b|cat[aá]logo|datasheet|data\s*sheet|p[aá]gina|observaci|respaldo|puntaje|folleto|brochure/i;
const RE_COMPROMISO_DEL_OFERENTE =/garant[ií]a|plazo\s+de\s+entrega|d[ií]as\s+(corridos|h[aá]biles)|marcar\s+con\s+una?\s+x|\bcumple\b/i;
// Casilla de MONTO de nuestra oferta. Nunca sale de las bases: ahí solo está el presupuesto del organismo. BUG REAL
// (4170-63-LE26, Anexo Nº4, 06-nov-2026): la IA de bases escribió el «presupuesto máximo» de cada ítem ($19.063.800, el
// «$ 7-514-850» del OCR, $3.927.000) en «Monto total Neto» y en el pie. Los montos salen del costeo / Auditor o quedan pendientes.
const RE_MONTO_DE_LA_OFERTA = /\b(monto|montos|precio|precios|valor(es)?\s+(unitario|total|neto|bruto|ofertado)|sub\s*total|total\s+(neto|bruto|general|oferta|ofertado|con\s+iva|iva)|i\.?\s?v\.?\s?a\.?|neto|bruto)\b|\$/i;

interface ResultadoResolucion {
  matcheados: CampoResuelto[];
  pendientes: CandidatoCelda[];
  pendientesConMotivo: Map<number, { categoria: string; motivo: string; alternativas?: PendienteCelda['alternativas'] }>;
  inlineAuto: { b: CandidatoInline; valor: string; etiqueta: string; via: 'ia' | 'bases' | 'ordenes_compra' | 'auditor' | 'costeo'; pegadoALaIzquierda?: boolean; montoOferta?: boolean }[];
  inlinePendientes: { b: CandidatoInline; categoria: string; motivo: string }[];
  alertasInadmisibilidad: AlertaInadmisibilidad[];
  checklistPendientes: string[];
  faltantesFicha: { campo: string; nombre: string; etiqueta: string; origen: 'ficha' | 'licitacion' }[];
  // Cada ítem del costeo encontró su línea en el anexo: una línea que quedó sin precio es una a la
  // que no se postula (adjudicación por línea), no un precio que falta. Ver calcularTotalesAlPie.
  costeoCubierto: boolean;
}

// Anexo que el documento declara que NO nos corresponde presentar (ver detectarAvisoNoAplica):
// no se llama a la IA y NADA se autocompleta. Todo queda como pendiente editable con el motivo a
// la vista, para que igual se pueda llenar a mano si la situación cambia (ej. sí se postula en UTP,
// que es lo que habilita el interruptor de la pantalla).
function todoPendientePorNoAplicar(
  candidatosCelda: CandidatoCelda[], blancosInline: CandidatoInline[], motivo: string,
): ResultadoResolucion {
  return {
    matcheados: [],
    pendientes: candidatosCelda,
    pendientesConMotivo: new Map(candidatosCelda.map(c => [c.indice, { categoria: 'no_aplica_al_oferente', motivo }])),
    inlineAuto: [],
    inlinePendientes: blancosInline.map(b => ({ b, categoria: 'no_aplica_al_oferente', motivo })),
    alertasInadmisibilidad: [],
    checklistPendientes: [],
    faltantesFicha: [],
    costeoCubierto: false,
  };
}

// Valor de una casilla de fecha partida — ver detectarTripletesFecha en anexos-detectar.ts. Nunca
// pasa por la IA: es siempre la fecha de hoy, en el mismo orden, sin excepción.
function valorTripleteFecha(rol: RolFechaTriplete, empresa: EmpresaCampos): string | null {
  const valor = rol === 'dia' ? empresa.fecha_hoy_dia
    : rol === 'mes_numero' ? empresa.fecha_hoy_mes
    : rol === 'mes_palabra' ? empresa.fecha_hoy_mes_palabra
    // El siglo ya está impreso en la plantilla ("… DE  20____"): va SOLO el resto del año, si no
    // el papel queda con "20 2026" — ver RE_CONECTOR_DE_CON_SIGLO en anexos-detectar.ts.
    : rol === 'anio_2digitos' ? String(empresa.fecha_hoy_anio ?? '').slice(-2)
    : rol === 'anio_1digito' ? String(empresa.fecha_hoy_anio ?? '').slice(-1)
    : empresa.fecha_hoy_anio;
  return valor && String(valor).trim() ? String(valor) : null;
}

// ¿El motor reconoció que esta casilla pide un dato concreto (de la ficha, de la licitación o de
// la oferta) aunque no haya podido completarlo? Solo esas merecen mostrarse como pendiente cuando
// vienen del patrón 5 — ver el uso más abajo.
// Categorías que el motor NO puede resolver desde la ficha de empresa, por diseño — ver
// `casillasFueraDeAlcance` en anexos-cobertura.ts. No son fallos: son el trabajo que le toca al
// asistente (o que resuelven el costeo y la ficha técnica).
const CATEGORIAS_FUERA_DE_ALCANCE = new Set([
  'especifico_licitacion', 'decision_del_usuario', 'declaracion_tercero', 'firma_timbre',
]);

const CATEGORIAS_QUE_PIDEN_UN_DATO = new Set([
  'perfil_empresa', 'perfil_representante_legal', 'perfil_contacto', 'perfil_bancario',
  'datos_licitacion', 'especifico_licitacion',
]);
function esPendienteQueSiPideUnDato(res: Resolucion | undefined): boolean {
  return res?.tipo === 'pendiente' && CATEGORIAS_QUE_PIDEN_UN_DATO.has(res.categoria);
}

async function resolverTodo(
  candidatosCelda: CandidatoCelda[],
  camposConDosPuntos: CandidatoCelda[],
  blancosInline: CandidatoInline[],
  empresa: EmpresaCampos,
  soloManual: Set<number> | undefined,
  parrafos: Parrafo[],
  itemsCosteo: ItemCosteoPrecio[] | undefined,
  basesTexto: string | undefined,
  datosAuditor: DatosAuditorAnexo | undefined,
  tituloAnexos: string[] | undefined,
  postulaComoUTP: boolean,
  tripletesFecha: Map<string, RolFechaTriplete>,
  alternativasExcluyentes: Set<string>,
  haySeccionUtpOmitida: boolean,
  ocsTexto: string | undefined,
  // El barrido de riesgos de inadmisibilidad sobre las bases (Paso 1) es SOLO informativo: se
  // pinta en el modal y no interviene en ninguna decisión de relleno. `generarAnexoFinal` lo
  // descartaba sin mirarlo y pagaba igual la llamada — medido en un anexo real: entre 3 y 16
  // segundos de espera pura, en el click que el usuario siente como "se demora en generar".
  omitirAlertas = false,
): Promise<ResultadoResolucion> {
  // Rótulos de neto / IVA / total apilados en una celda: los resuelve el costeo más abajo, junto
  // al monto único — nunca el diccionario ni la IA (ver detectarPieApiladoEnCelda).
  const pieApilado = candidatosCelda.filter(c => c.pieApilado && !soloManual?.has(c.indice));
  const elegibles = candidatosCelda.filter(c => !c.pieApilado && !soloManual?.has(c.indice));
  const soloManualCandidatos = candidatosCelda.filter(c => soloManual?.has(c.indice));
  const indicesDosPuntos = new Set(camposConDosPuntos.map(c => c.indice));

  // Fecha partida en 3 casillas ("Fecha: __/__/__" o "___ de ___ de ___"): la respuesta NUNCA
  // depende del documento (es la fecha de hoy, mismo orden siempre), así que se resuelve acá y
  // esos blancos ni siquiera se le mandan a la IA — bug real corregido (608-156-LP26): con 5
  // ocurrencias casi idénticas del mismo párrafo en un documento, el motor mezclaba el valor del
  // día en la casilla del mes en una de las cinco, y escribía el mes en NÚMERO donde el formato
  // pide la palabra ("agosto"). Si por algo el valor no está disponible (defensivo, no debería
  // pasar: conCamposDerivados siempre los calcula), cae al camino normal — mejor pendiente que nada.
  //
  // Alternativa excluyente en prosa ("___registra..." / "___no registra...", ver
  // detectarAlternativasExcluyentes): tampoco se le manda a la IA — no es un dato de la ficha, es
  // una decisión del oferente, y dejarla a la IA daba un resultado distinto según qué otros
  // candidatos le tocaran de vecinos en el lote (bug real 4999-8-LE26). Va derecho a pendiente.
  const inlineFecha: { b: CandidatoInline; valor: string; pegadoALaIzquierda?: boolean }[] = [];
  const inlineAlternativa: CandidatoInline[] = [];
  const blancosParaIA: CandidatoInline[] = [];
  const inlineAjenos = blancosInline.filter(b => soloManual?.has(b.indiceParrafo));
  for (const b of blancosInline) {
    if (soloManual?.has(b.indiceParrafo)) continue;
    const rol = tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`);
    const valor = rol ? valorTripleteFecha(rol, empresa) : null;
    // 'anio_2digitos'/'anio_1digito': el SIGLO ya viene IMPRESO justo a la izquierda del blanco
    // ("del 20___") — el guardarraíl anti-atropello de rellenarRunPorIndice (que antepone un
    // espacio cuando el texto de al lado termina en dígito) escribiría "20 26" en vez de "2026".
    // Acá el pegado es exactamente lo correcto, no un atropello.
    if (rol && valor) inlineFecha.push({ b, valor, pegadoALaIzquierda: rol === 'anio_2digitos' || rol === 'anio_1digito' });
    else if (alternativasExcluyentes.has(`${b.indiceRun}:${b.posEnTexto}`)) inlineAlternativa.push(b);
    else blancosParaIA.push(b);
  }

  // Reglas del feedback loop (ver anexos-feedback.ts): correcciones que el usuario ya hizo antes
  // sobre casillas parecidas, por TIPO de etiqueta. Resiliente — si falla la consulta, el análisis
  // sigue igual sin reglas (nunca bloquea el relleno).
  // Las correcciones del experto viajan en DOS formas, a propósito: `reglasAprendidas` es texto
  // para el prompt del respaldo IA (apagado por defecto), y `overridesAprendidos` es el par
  // (etiqueta → campo) que sí entiende el motor determinista — el que está encendido. Antes solo
  // existía la primera, así que el lápiz de corrección no cambiaba ningún anexo (auditoría
  // 28-ago-2026). Las dos son resilientes: si la consulta falla, el análisis sigue sin ellas.
  const [reglasAprendidas, overridesAprendidos] = await Promise.all([
    cargarReglasAprendidasAnexo().catch(() => []),
    cargarOverridesAprendidosAnexo().catch(() => []),
  ]);

  const { celda, inline, alertasInadmisibilidad, checklistPendientes, faltantesFicha } = await resolverAnexoConIA({
    candidatos: [...elegibles, ...camposConDosPuntos],
    blancosInline: blancosParaIA,
    parrafos,
    empresa,
    basesTexto,
    tituloAnexos,
    postulaComoUTP,
    haySeccionUtpOmitida,
    reglasAprendidas,
    overridesAprendidos,
    omitirAlertas,
  });

  // SEGUNDA PASADA: la IA repasa lo que el diccionario rellenó (ver anexos-repaso-ia.ts). Va acá y
  // no dentro de resolverAnexoConIA porque opera sobre el resultado YA consolidado de la primera
  // pasada, sea quien sea que lo haya producido — el determinista hoy, el respaldo IA si alguna
  // vez se enciende. Apagado (ANEXOS_IA_REPASO≠1) no cuesta ni una llamada.
  if (repasoActivado()) {
    await repasarConIA({
      celda, inline,
      candidatos: [...elegibles, ...camposConDosPuntos],
      blancosInline: blancosParaIA,
      parrafos, empresa,
    });
  }

  const matcheados: CampoResuelto[] = [];
  const pendientes: CandidatoCelda[] = [];
  const pendientesConMotivo = new Map<number, { categoria: string; motivo: string; alternativas?: PendienteCelda['alternativas'] }>();

  for (const c of soloManualCandidatos) {
    pendientes.push(c);
    pendientesConMotivo.set(c.indice, { categoria: 'no_aplica_al_oferente', motivo: MOTIVO_SOLO_MANUAL });
  }

  for (const c of [...elegibles, ...camposConDosPuntos]) {
    const res = celda.get(c.indice);
    // `c.dosPuntos` cubre el caso NUEVO (celda de tabla con solo un prefijo de moneda, "$" — ver
    // detectarCandidatosTabla): a diferencia del patrón 5 clásico (título terminado en ":",
    // indicesDosPuntos), este SÍ debe seguir alimentando `pendientes` si la IA no lo resuelve —
    // por eso el chequeo de abajo sigue siendo solo `indicesDosPuntos`, nunca `c.dosPuntos`.
    if (res?.tipo === 'auto') {
      matcheados.push({ c, campo: res.categoria, valor: res.valor, via: 'ia', dosPuntos: c.dosPuntos || indicesDosPuntos.has(c.indice) });
    } else if (!indicesDosPuntos.has(c.indice) || esPendienteQueSiPideUnDato(res) || c.campoEnCelda) {
      // "Etiqueta:" (patrón 5) casi nunca alimenta la lista de pendientes — ver el comentario de
      // detectarCamposConDosPuntos en anexos-detectar.ts: muchos títulos terminan en dos puntos y
      // mostrarlos todos llenaría la pantalla de campos que no existen.
      //
      // La excepción (6-ago-2026) es la que hacía DESAPARECER campos reales: cuando el motor sí
      // reconoció que la casilla pide un dato de la ficha o de la licitación pero no pudo
      // completarlo, descartarla en silencio deja el documento incompleto sin que nadie se entere.
      // Caso real 1227338-6-LE26: de los seis "RUT:" al pie de firma, uno quedó sin resolver y
      // simplemente no existió — ni relleno ni casilla donde escribirlo. Los títulos siguen fuera:
      // esos el motor los clasifica como no_aplica_al_oferente / firma_fecha, que no entran acá.
      // `dosPuntos` viaja con el pendiente para que, si el humano lo escribe, el valor se agregue al
      // FINAL del párrafo ("RUT: 6.736.698-0") en vez de intentar rellenar una celda vacía que no
      // existe — rellenarCeldaVacia revienta si encuentra texto donde esperaba una celda libre.
      pendientes.push(indicesDosPuntos.has(c.indice) ? { ...c, dosPuntos: true } : c);
      if (res?.tipo === 'pendiente') pendientesConMotivo.set(c.indice, { categoria: res.categoria, motivo: res.motivo, alternativas: res.alternativas });
    }
  }

  // AUDITOR (checklist_comercial ya aprobado): fuente PRIMERA para técnico/comercial — ya pasó
  // por Aprobaciones, así que es más autoritativa que el Costeo, y hoy es la ÚNICA fuente para el
  // anexo técnico (ver anexos-auditor-fuente.ts). Corre ANTES del Costeo: lo que el Auditor ya
  // resolvió no llega siquiera al paso de abajo. Los PRECIOS no salen de acá: el Auditor guarda el total
  // de la línea, titulado con su primer producto, y quedaba como unitario de esa fila (3797-59-LE26).
  let pendientesTrasAuditor = pendientes;
  if (datosAuditor && (datosAuditor.lineasTecnicas.length || datosAuditor.itemsComerciales.length || datosAuditor.lineasNoOfertadas?.length)) {
    const etiquetasPendientes = pendientes.map(c => c.etiqueta);
    const matchesAuditor = [
      ...resolverTablaConAuditor(etiquetasPendientes, datosAuditor),
      ...resolverCamposSueltosConAuditor(etiquetasPendientes, datosAuditor),
    ];
    const mapaAuditor = new Map(matchesAuditor.map(m => [m.etiqueta, m]));
    pendientesTrasAuditor = [];
    for (const c of pendientes) {
      const m = mapaAuditor.get(c.etiqueta);
      if (m) { matcheados.push({ c, campo: 'auditor_tecnico_comercial', valor: m.valor, via: 'auditor', ...(c.dosPuntos ? { dosPuntos: true } : {}) }); pendientesConMotivo.delete(c.indice); }
      else pendientesTrasAuditor.push(c);
    }
  }
  // Ficha de especificaciones (marca, modelo, CUMPLE/CATÁLOGO/OBSERVACIONES) desde el Auditor NUEVO:
  // opción aprobada + comparación técnica. Lo que no se puede llenar queda con el motivo a la vista.
  const indicesDeFichaAuditor = new Set<number>();
  if (datosAuditor?.fichas?.length) {
    const { matches, motivos } = resolverFichaTecnicaConAuditor(pendientesTrasAuditor.map(c => c.etiqueta), datosAuditor, tituloAnexos ?? []);
    const porEtiqueta = new Map(matches.map(m => [m.etiqueta, m.valor]));
    const quedan: typeof pendientesTrasAuditor = [];
    for (const c of pendientesTrasAuditor) {
      const valor = porEtiqueta.get(c.etiqueta);
      if (valor) { matcheados.push({ c, campo: 'auditor_tecnico_comercial', valor, via: 'auditor' }); pendientesConMotivo.delete(c.indice); continue; }
      const motivo = motivos.get(c.etiqueta);
      if (motivo) { pendientesConMotivo.set(c.indice, { categoria: 'especifico_licitacion', motivo }); indicesDeFichaAuditor.add(c.indice); }
      quedan.push(c);
    }
    pendientesTrasAuditor = quedan;
    // Las casillas de una tabla no muestran motivo propio: el porqué va arriba, en «Antes de generar».
    const conteo = new Map<string, number>();
    for (const m of motivos.values()) conteo.set(m, (conteo.get(m) || 0) + 1);
    for (const [m, n] of conteo) checklistPendientes.push(n > 1 && /^El Auditor|^La ficha t[eé]cnica no trae este/.test(m) ? `Ficha técnica (${n} casillas): ${m}` : `Ficha técnica: ${m}`);
  }

  // «Descripción de los productos ofertados» (cuadro de texto libre del anexo técnico): lo que ofertamos
  // = productos del costeo + lo aprobado en el Auditor. Antes quedaba vacío como «no aplica al oferente».
  if (itemsCosteo && itemsCosteo.length > 0 && pendientesTrasAuditor.some(c => RE_DESCRIPCION_DE_PRODUCTOS_OFERTADOS.test(c.etiqueta.trim()))) {
    const desc = textoDescripcionDeProductosOfertados(itemsCosteo, datosAuditor?.fichas);
    if (desc) {
      const quedan: typeof pendientesTrasAuditor = [];
      for (const c of pendientesTrasAuditor) {
        if (!RE_DESCRIPCION_DE_PRODUCTOS_OFERTADOS.test(c.etiqueta.trim())) { quedan.push(c); continue; }
        // El cuadro trae el rótulo y debajo párrafos vacíos: un producto por párrafo (si faltan párrafos, el
        // resto va junto en el último). Sin párrafo vacío debajo, se agrega al final del rótulo.
        const vacios: { paraId: string; indice: number }[] = [];
        for (let k = c.indice + 1; k < parrafos.length && parrafos[k].vacio && vacios.length < desc.partes.length; k++) vacios.push({ paraId: parrafos[k].paraId, indice: parrafos[k].indice });
        if (vacios.length) {
          vacios.forEach((v, k) => {
            const valor = k === vacios.length - 1 ? desc.partes.slice(k).join(' ') : desc.partes[k];
            matcheados.push({ c: { etiqueta: c.etiqueta, paraId: v.paraId, indice: v.indice }, campo: 'auditor_tecnico_comercial', valor, via: 'auditor' });
          });
        } else {
          matcheados.push({ c, campo: 'auditor_tecnico_comercial', valor: desc.texto, via: 'auditor', ...(c.dosPuntos ? { dosPuntos: true } : {}) });
        }
        pendientesConMotivo.delete(c.indice);
      }
      pendientesTrasAuditor = quedan;
      if (desc.sinEspecificacion.length) {
        checklistPendientes.push(`Descripción de los productos: ${desc.sinEspecificacion.length === itemsCosteo.length ? 'ningún producto' : `${desc.sinEspecificacion.join('; ')} no tiene`} ficha aprobada en el Auditor, quedó solo con el nombre del costeo y la cantidad. Aprobar la opción en el Auditor para que se llene con lo que ofertamos.`);
      }
    }
  }

  // Precios del Motor Comercial: no es un dato de la ficha de empresa, sale del .xlsx del
  // costeo (ver anexos-precios-ia.ts) — se cruza sobre lo que el Auditor dejó pendiente.
  let pendientesTrasPrecio = pendientesTrasAuditor;
  let costeoCubierto = false;
  if (itemsCosteo && itemsCosteo.length > 0) {
    const matchesPrecio = await matchearFilasDePrecio(pendientesTrasAuditor.map(c => ({ etiqueta: c.etiqueta, cantidad: c.cantidadFila })), itemsCosteo);
    costeoCubierto = itemsCosteo.every(it => matchesPrecio.some(m => m?.itemDescripcion === it.descripcion));
    pendientesTrasPrecio = [];
    for (const [k, c] of pendientesTrasAuditor.entries()) {
      const m = matchesPrecio[k];
      if (m) { matcheados.push({ c, campo: 'precio_unitario_costeo', valor: fmtNumeroCL(precioSegunColumna(c.etiqueta, m.precioUnitario, parrafos)), via: 'costeo', itemCosteo: m.itemDescripcion, ...(c.dosPuntos ? { dosPuntos: true } : {}) }); pendientesConMotivo.delete(c.indice); }
      else pendientesTrasPrecio.push(c);
    }
  }

  // EL ANEXO ECONÓMICO SIN TABLA DE ÍTEMS: una sola casilla que pide el monto total de la oferta
  // ("OFERTA VALOR", caso real 2585-87-LE26) — ver anexos-monto-oferta.ts. Va DESPUÉS del motor de
  // precios unitarios y solo cuando ese motor no tenía dónde trabajar: si el documento trae una
  // columna de precio unitario, el total lo calcula calcularTotalesAlPie sumando la columna del
  // propio anexo, nunca el costeo.
  if (itemsCosteo && itemsCosteo.length > 0) {
    const hayTablaDeItems = candidatosCelda.some(c => esCandidatoDePrecioUnitario(c.etiqueta));
    const montos = resolverMontoUnicoOferta(
      pendientesTrasPrecio.map(c => c.etiqueta),
      totalNetoDeItemsCosteo(itemsCosteo),
      { hayTablaDeItems, porcentajeIva: porcentajeIvaDeclarado(parrafos.map(p => p.texto || '')) ?? IVA_CHILE_POR_DEFECTO },
    );
    const mapaMonto = new Map(montos.map(m => [m.etiqueta, m]));
    const restantes: CandidatoCelda[] = [];
    for (const c of pendientesTrasPrecio) {
      const m = mapaMonto.get(c.etiqueta);
      if (m) { matcheados.push({ c, campo: CAMPO_MONTO_TOTAL_OFERTA, valor: m.valor, via: 'costeo' }); pendientesConMotivo.delete(c.indice); }
      else restantes.push(c);
    }
    pendientesTrasPrecio = restantes;
  }
  if (pieApilado.length) {
    const hayTablaDeItems = candidatosCelda.some(c => esCandidatoDePrecioUnitario(c.etiqueta));
    const valores = resolverPieApilado(
      pieApilado.map(c => ({ rol: c.pieApilado!, texto: c.etiqueta })),
      itemsCosteo?.length ? totalNetoDeItemsCosteo(itemsCosteo) : null,
      { hayTablaDeItems },
    );
    pieApilado.forEach((c, i) => {
      // Si el papel ya imprime el «$» al final del rótulo («NETO: $»), va solo el número.
      const valor = /\$\s*$/.test(c.etiqueta) ? valores[i]?.replace(/^\$\s*/, '') : valores[i];
      // El neto y el total entran a `totalesEscritos` (guardarraíl contra el costeo aprobado); el IVA no.
      if (valor) matcheados.push({ c, campo: c.pieApilado === 'iva' ? 'iva_calculado' : CAMPO_MONTO_TOTAL_OFERTA, valor, via: 'costeo', dosPuntos: true });
      else pendientesTrasPrecio.push(c);
    });
  }

  const inlineAuto: ResultadoResolucion['inlineAuto'] = [];
  const inlinePendientes: { b: CandidatoInline; categoria: string; motivo: string }[] = [];
  for (const { b, valor, pegadoALaIzquierda } of inlineFecha) {
    inlineAuto.push({ b, valor, etiqueta: (b.contexto || '').replace(/\s*:\s*$/, ''), via: 'ia', pegadoALaIzquierda });
  }
  for (const b of inlineAjenos) inlinePendientes.push({ b, categoria: 'no_aplica_al_oferente', motivo: MOTIVO_SOLO_MANUAL });
  for (const b of inlineAlternativa) {
    inlinePendientes.push({
      b, categoria: 'decision_del_usuario',
      motivo: 'Hay que marcar cuál de las dos alternativas aplica — es una decisión del oferente, no un dato de la ficha.',
    });
  }
  for (const b of blancosParaIA) {
    const res = inline.get(`${b.indiceRun}:${b.posEnTexto}`);
    // Mismo criterio que 'anio_2digitos' en inlineFecha, otro camino de llegada: campoDeFechaEnFormula
    // (anexos-determinista.ts) atrapa "del 20___" cuando el blanco vive dentro de una oración larga
    // que detectarTripletesFecha descarta por su tope de longitud (ver ese comentario).
    if (res?.tipo === 'auto') inlineAuto.push({ b, valor: res.valor, etiqueta: (b.contexto || '').replace(/\s*:\s*$/, ''), via: 'ia', pegadoALaIzquierda: res.campo === 'fecha_hoy_anio_corto' });
    else if (res?.tipo === 'pendiente') inlinePendientes.push({ b, categoria: res.categoria, motivo: res.motivo });
    else inlinePendientes.push({ b, categoria: 'decision_del_usuario', motivo: 'No se pudo clasificar automáticamente esta casilla.' });
  }

  // Segunda oportunidad para lo que quedó pendiente con categoría "especifico_licitacion"
  // (cantidad, plazo, especificación exigida): puede que las BASES lo digan literal, aunque la
  // ficha de empresa no lo tenga (ver resolverEspecificacionesDesdeBasesConIA). Ninguna otra
  // categoría entra acá — firma/tercero/no_aplica/decisión del usuario nunca los responde un
  // texto de bases, así que ni se intenta (ahorra la llamada).
  let pendientesFinal = pendientesTrasPrecio;
  let inlinePendientesFinal = inlinePendientes;
  // Lo que COMPROMETE la oferta (plazo de entrega a elegir, meses de garantía, «marcar con una X») y
  // las casillas de la ficha técnica que el Auditor dejó pendientes con motivo NO pasan por la IA de
  // bases ni por la de órdenes de compra: la de bases elegía «15 días» y la garantía mínima por su
  // cuenta, y la de OC escribía «SI» en «CUMPLE SI/NO» (1057922-28-LP26). Quedan para el equipo.
  for (const p of inlinePendientes) {
    if (p.categoria === 'especifico_licitacion' && RE_COMPROMISO_DEL_OFERENTE.test(`${p.b.contexto || ''} ${p.b.parrafoCompleto || ''}`)) {
      p.categoria = 'decision_del_usuario';
      p.motivo = 'Plazo, garantía u opción a marcar: lo compromete el oferente — se define en el Auditor o a mano.';
    }
  }
  // Las columnas donde el OFERENTE responde sobre su propio producto («CUMPLE», «CATÁLOGO / PÁGINA / DATASHEET»,
  // «OBSERVACIONES», «PUNTAJE…») nunca se responden con un texto de bases: ahí está lo que EXIGE el organismo, no lo
  // que ofertamos. 1180747-16-LE26, Formulario 3: sin ficha aprobada en el Auditor, la IA de bases copiaba el requisito
  // («Esterilizable en autoclave», «OBLIGATORIO») en esas columnas — un dato equivocado, no un pendiente.
  const columnaDe = (etiqueta: string) => { const p = etiqueta.split(' — '); return p.length > 1 ? p[p.length - 1] : ''; };
  const puedeIrALaIA = (c: CandidatoCelda) => !indicesDeFichaAuditor.has(c.indice) && !RE_COMPROMISO_DEL_OFERENTE.test(c.etiqueta)
    && !RE_COLUMNA_DE_RESPUESTA_DEL_OFERENTE.test(columnaDe(c.etiqueta));
  // Montos: fuera solo de la IA de BASES (en la de órdenes de compra el «Monto» de la experiencia sí es un dato real de la OC).
  if (basesTexto && basesTexto.trim()) {
    const celdaEspecifico = pendientesTrasPrecio.filter(c => pendientesConMotivo.get(c.indice)?.categoria === 'especifico_licitacion' && puedeIrALaIA(c) && !RE_MONTO_DE_LA_OFERTA.test(c.etiqueta));
    const inlineEspecifico = inlinePendientes.filter(p => p.categoria === 'especifico_licitacion' && !RE_MONTO_DE_LA_OFERTA.test(p.b.contexto || '')).map(p => p.b);
    if (celdaEspecifico.length || inlineEspecifico.length) {
      const desdeBases = await resolverEspecificacionesDesdeBasesConIA(celdaEspecifico, inlineEspecifico, parrafos, basesTexto);
      pendientesFinal = [];
      for (const c of pendientesTrasPrecio) {
        const res = desdeBases.celda.get(c.indice);
        if (res?.tipo === 'auto') { matcheados.push({ c, campo: res.categoria, valor: res.valor, via: 'bases' }); pendientesConMotivo.delete(c.indice); }
        else pendientesFinal.push(c);
      }
      inlinePendientesFinal = [];
      for (const p of inlinePendientes) {
        const res = desdeBases.inline.get(`${p.b.indiceRun}:${p.b.posEnTexto}`);
        if (res?.tipo === 'auto') inlineAuto.push({ b: p.b, valor: res.valor, etiqueta: (p.b.contexto || '').replace(/\s*:\s*$/, ''), via: 'bases' });
        else inlinePendientesFinal.push(p);
      }
    }
  }

  // Tercera oportunidad, SOLO para lo que sigue pendiente como "especifico_licitacion" tras
  // bases: una tabla de "Experiencia del Oferente" (N° OC, fecha, cliente, objeto, monto) no la
  // resuelven las bases (piden un dato NUESTRO, no algo que publicó el organismo) — la resuelve la
  // base real de Órdenes de Compra (ver resolverExperienciaDesdeOrdenesCompra). El propio prompt
  // de ese paso exige que la etiqueta calce con una tabla de experiencia antes de proponer nada, así
  // que no hace falta filtrar más acá — una casilla ajena (ej. "Plazo de entrega") simplemente
  // vuelve con valor null y sigue pendiente igual que antes.
  if (ocsTexto && ocsTexto.trim()) {
    const celdaEspecifico = pendientesFinal.filter(c => pendientesConMotivo.get(c.indice)?.categoria === 'especifico_licitacion' && puedeIrALaIA(c));
    const inlineEspecifico = inlinePendientesFinal.filter(p => p.categoria === 'especifico_licitacion').map(p => p.b);
    if (celdaEspecifico.length || inlineEspecifico.length) {
      const desdeOc = await resolverExperienciaDesdeOrdenesCompra(celdaEspecifico, inlineEspecifico, parrafos, ocsTexto);
      const pendientesTrasOc: CandidatoCelda[] = [];
      for (const c of pendientesFinal) {
        const res = desdeOc.celda.get(c.indice);
        if (res?.tipo === 'auto') { matcheados.push({ c, campo: res.categoria, valor: res.valor, via: 'ordenes_compra' }); pendientesConMotivo.delete(c.indice); }
        else pendientesTrasOc.push(c);
      }
      pendientesFinal = pendientesTrasOc;
      const inlinePendientesTrasOc: typeof inlinePendientesFinal = [];
      for (const p of inlinePendientesFinal) {
        const res = desdeOc.inline.get(`${p.b.indiceRun}:${p.b.posEnTexto}`);
        if (res?.tipo === 'auto') inlineAuto.push({ b: p.b, valor: res.valor, etiqueta: (p.b.contexto || '').replace(/\s*:\s*$/, ''), via: 'ordenes_compra' });
        else inlinePendientesTrasOc.push(p);
      }
      inlinePendientesFinal = inlinePendientesTrasOc;
    }
  }

  inlinePendientesFinal = resolverMontoYPlazoInline(
    inlinePendientesFinal, inlineAuto, candidatosCelda, parrafos, itemsCosteo, datosAuditor,
  );

  return {
    matcheados, pendientes: pendientesFinal, pendientesConMotivo, inlineAuto,
    inlinePendientes: inlinePendientesFinal, alertasInadmisibilidad, checklistPendientes,
    faltantesFicha: faltantesFicha || [], costeoCubierto,
  };
}

// ── Monto de la oferta y plazo escritos como RAYA dentro de un párrafo ──────────────────────
// 2827-102-LE26, «FORMULARIO PROPUESTA ECONÓMICA»: «1.-VALOR TOTAL OFERTA EN PESOS (CON IVA)$____»,
// «2.-VALOR TOTAL OFERTA EN PALABRAS:____» y «PLAZO DE ENTREGA………». El monto único y el plazo del
// Auditor solo miraban casillas de TABLA; como raya en prosa quedaban vacíos teniendo el costeo y
// el Auditor aprobados.
//   · El monto usa las mismas reglas que la casilla de tabla (resolverMontoUnicoOferta), pero la
//     condición «sin tabla de ítems» se mira en el MISMO anexo: este documento trae la tabla de
//     precios en el Anexo 4 y el monto pelado en el Anexo 3.
//   · «En palabras» es el monto que se acaba de escribir arriba (hasta 3 párrafos, mismo anexo),
//     con letras. Sin monto arriba no se escribe nada.
const IVA_CHILE_POR_DEFECTO = 19; // decisión del dueño, 26-oct-2026 (ver anexos-totales-seccion.ts)

const DISTANCIA_MAX_MONTO_EN_PALABRAS = 3;

function resolverMontoYPlazoInline(
  pendientes: ResultadoResolucion['inlinePendientes'],
  inlineAuto: ResultadoResolucion['inlineAuto'],
  candidatosCelda: CandidatoCelda[],
  parrafos: Parrafo[],
  itemsCosteo: ItemCosteoPrecio[] | undefined,
  datosAuditor: DatosAuditorAnexo | undefined,
): ResultadoResolucion['inlinePendientes'] {
  if (!pendientes.length) return pendientes;
  const inicios = parrafos.filter(p => RE_ENCABEZADO_FORMULARIO.test((p.texto || '').trim())).map(p => p.indice);
  const anexoDe = (indice: number) => inicios.filter(i => i <= indice).at(-1) ?? -1;
  const anexosConTablaDeItems = new Set(candidatosCelda.filter(c => esCandidatoDePrecioUnitario(c.etiqueta)).map(c => anexoDe(c.indice)));
  const neto = itemsCosteo?.length ? totalNetoDeItemsCosteo(itemsCosteo) : null;
  const porcentajeIva = porcentajeIvaDeclarado(parrafos.map(p => p.texto || '')) ?? IVA_CHILE_POR_DEFECTO;
  // «1.-VALOR TOTAL…(CON IVA)$» → «VALOR TOTAL…(CON IVA)»: sin viñeta ni el «$» impreso al lado.
  const etiquetaDe = (b: CandidatoInline) => (b.contexto || '').replace(/^[\s\d.)-]+/, '').replace(/[\s:$]+$/, '');

  const restantes: typeof pendientes = [];
  let montoArriba: { anexo: number; indice: number; monto: number } | null = null;
  for (const p of pendientes) {
    const etiqueta = etiquetaDe(p.b);
    const anexo = anexoDe(p.b.indiceParrafo);
    const plazo = datosAuditor ? resolverCamposSueltosConAuditor([etiqueta], datosAuditor)[0] : undefined;
    if (plazo) {
      const valor = plazoSinUnidadImpresa(plazo.valor, p.b.parrafoCompleto.slice(p.b.posEnParrafo + p.b.largo));
      if (valor == null) { restantes.push(p); continue; }
      inlineAuto.push({ b: p.b, valor, etiqueta, via: 'auditor' });
      continue;
    }
    const [monto] = resolverMontoUnicoOferta([etiqueta], neto, { hayTablaDeItems: anexosConTablaDeItems.has(anexo), porcentajeIva });
    if (monto) {
      const numero = Number(monto.valor.replace(/\D/g, ''));
      // Si el papel ya trae el «$» impreso pegado a la raya, va solo el número.
      const valor = /\$\s*$/.test(p.b.contexto || '') ? new Intl.NumberFormat('es-CL').format(numero) : monto.valor;
      inlineAuto.push({ b: p.b, valor, etiqueta, via: 'costeo', montoOferta: true });
      montoArriba = { anexo, indice: p.b.indiceParrafo, monto: numero };
      continue;
    }
    if (/\ben\s+(palabras|letras)\b/i.test(etiqueta) && montoArriba && montoArriba.anexo === anexo
      && p.b.indiceParrafo - montoArriba.indice <= DISTANCIA_MAX_MONTO_EN_PALABRAS) {
      const palabras = montoEnPalabras(montoArriba.monto);
      if (palabras) {
        inlineAuto.push({ b: p.b, valor: palabras, etiqueta, via: 'costeo' });
        continue;
      }
    }
    restantes.push(p);
  }
  return restantes;
}

// Una casilla que el costeo calcula (total de línea, pie, total de sección) no la disputa otra
// capa: la segunda pasada con IA sobre las bases le daba un monto propio a «Total con IVA» al
// generar (4844-24-LE26), y por ir antes en la lista ese valor le ganaba al total calculado.
function sinCasillasCalculadas(matcheados: CampoResuelto[], calculados: CampoResuelto[]): CampoResuelto[] {
  const paraIds = new Set(calculados.map(m => m.c.paraId));
  return matcheados.filter(m => !paraIds.has(m.c.paraId));
}

// ── Totales por sección (LÍNEA/LOTE/ÍTEM...) — ver anexos-totales-seccion.ts ─────────────────
function aplicarTotalesPorSeccion(
  tablasCrudo: TablaCruda[], parrafos: Parrafo[], indicesEnTablas: Set<number>,
  matcheados: CampoResuelto[], pendientes: CandidatoCelda[], costeoCubierto: boolean, respuestas?: Record<string, string>,
  itemsCosteo?: ItemCosteoPrecio[], datosAuditor?: DatosAuditorAnexo,
): { matcheadosExtra: CampoResuelto[]; pendientesFiltrados: CandidatoCelda[]; titulos: TituloCercano[]; totalesPie: TotalEscrito[] } {
  const titulos: TituloCercano[] = encabezadosLibres(parrafos, indicesEnTablas);
  const valoresPrecio = new Map(
    matcheados.filter(m => m.via === 'costeo').map(m => [m.c.indice, Number(m.valor.replace(/\./g, '').replace(',', '.'))]),
  );
  const valorResuelto = (i: number): number | null => {
    const deCosteo = valoresPrecio.get(i);
    if (deCosteo != null) return deCosteo;
    const escrito = respuestas?.[`celda:${i}`];
    if (!escrito || !escrito.trim()) return null;
    const n = Number(escrito.replace(/\./g, '').replace(',', '.').trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const totalesSeccion = calcularTotalesPorSeccion(tablasCrudo, titulos, valorResuelto);
  const rellenos = resolverTablaResumen(tablasCrudo, totalesSeccion);

  const matcheadosExtra: CampoResuelto[] = [];
  const paraIdsResueltos = new Set<string>();

  // TOTAL NETO / IVA / TOTAL IVA INCLUIDO al pie de la MISMA tabla de precios (539119-76-LP26) —
  // ver calcularTotalesAlPie. Son celdas distintas de las de la tabla resumen de abajo, pero la
  // deduplicación por paraId vale igual: una celda se escribe UNA vez o no se escribe.
  // Total de cada línea (cantidad × precio) — ver calcularTotalesPorLinea. No va a `totalesPie`:
  // ese es solo el total de la oferta, contra el que se compara el costeo aprobado.
  for (const r of calcularTotalesPorLinea(tablasCrudo, valorResuelto)) {
    paraIdsResueltos.add(r.paraId);
    matcheadosExtra.push({
      c: { etiqueta: r.etiqueta, paraId: r.paraId, indice: r.indiceGlobal },
      campo: 'total_linea_calculado', valor: r.valor, via: 'costeo', ...(r.dosPuntos ? { dosPuntos: true } : {}),
    });
  }
  // Tabla de solo totales por línea («MONTO TOTAL NETO | MONTO TOTAL IVA INCLUIDO», sin unitario).
  for (const r of calcularMontosTotalesPorLineaSinUnitario(tablasCrudo, itemsCosteo ?? [])) {
    if (paraIdsResueltos.has(r.paraId)) continue;
    paraIdsResueltos.add(r.paraId);
    matcheadosExtra.push({
      c: { etiqueta: r.etiqueta, paraId: r.paraId, indice: r.indiceGlobal },
      campo: 'total_linea_calculado', valor: r.valor, via: 'costeo',
    });
  }
  // Tabla «PRODUCTO | ESPECIFICACIÓN | CANTIDAD» en blanco del anexo técnico: la lista de lo que
  // ofrecemos sale del costeo (ver anexos-oferta-tecnica-tabla.ts).
  for (const r of resolverTablaProductosEnBlanco(tablasCrudo, itemsCosteo ?? [], datosAuditor?.fichas)) {
    paraIdsResueltos.add(r.paraId);
    matcheadosExtra.push({
      c: { etiqueta: r.etiqueta, paraId: r.paraId, indice: r.indiceGlobal },
      campo: 'producto_oferta_tecnica', valor: r.valor, via: 'costeo',
    });
  }
  // Neto del costeo de los productos que suma un total: con anexos separados por línea, ese total se compara con lo suyo.
  const itemDePrecio = new Map(matcheados.filter(m => m.itemCosteo).map(m => [m.c.indice, itemsCosteo?.find(i => i.descripcion === m.itemCosteo)]));
  const netoDeSusItems = (indices: number[] = []) => {
    const items = indices.map(i => itemDePrecio.get(i));
    return items.length && items.every(i => i?.cantidad) ? items.reduce((s, i) => s + i!.cantidad! * i!.precioUnitario, 0) : undefined;
  };
  const totalesPie: TotalEscrito[] = [];
  // Tabla con solo el N.º de ítem (2013-22-LE26): la línea N del costeo va en la fila N — ver
  // anexos-tabla-por-orden.ts. Los totales neto y bruto entran al guardarraíl contra el costeo.
  for (const r of [...resolverTablaPorOrden(tablasCrudo, itemsCosteo ?? []), ...resolverDescripcionDeItems(tablasCrudo, itemsCosteo ?? [])]) {
    if (paraIdsResueltos.has(r.paraId)) continue;
    paraIdsResueltos.add(r.paraId);
    if (r.total) totalesPie.push({ etiqueta: r.etiqueta, valor: r.valor });
    matcheadosExtra.push({
      c: { etiqueta: r.etiqueta, paraId: r.paraId, indice: r.indiceGlobal },
      campo: 'costeo_por_orden', valor: r.valor, via: 'costeo',
    });
  }
  for (const r of calcularTotalesAlPie(conTotalSueltoBajoLaTabla(tablasCrudo, parrafos), valorResuelto, { lineasSinPrecioNoOfertadas: costeoCubierto })) {
    paraIdsResueltos.add(r.paraId);
    // Se guarda lo que de verdad quedó escrito en la casilla de TOTAL del anexo: es el número que
    // va a leer el organismo, y contra el que se compara el costeo aprobado antes de subir el
    // archivo (ver auditor-verificacion-total.ts).
    totalesPie.push({ etiqueta: r.etiqueta, valor: r.valor, netoDeSusItems: netoDeSusItems(r.indicesPrecio), ...(r.holguraRedondeoIva ? { holguraRedondeoIva: r.holguraRedondeoIva } : {}) });
    matcheadosExtra.push(r.anexar && r.indiceParrafoReal != null
      ? { c: { etiqueta: r.etiqueta, paraId: r.paraId, indice: r.indiceParrafoReal }, campo: 'total_calculado', valor: r.valor, via: 'costeo', dosPuntos: true }
      : { c: { etiqueta: r.etiqueta, paraId: r.paraId, indice: r.indiceGlobal }, campo: 'total_calculado', valor: r.valor, via: 'costeo', ...(r.dosPuntos ? { dosPuntos: true } : {}) });
  }

  for (const r of rellenos) {
    if (paraIdsResueltos.has(r.paraId)) continue;
    // `r.anexar` (celda del monto NO técnicamente vacía, ej. trae un "$" fijo) usaba antes un
    // camino aparte (`anexarDirecto`) que escribía directo al generar el documento, SIN pasar por
    // `matcheadosExtra` — invisible en el análisis y sin lápiz de corrección en el modal (hallazgo
    // de la auditoría 12-ago-2026: el único total de la oferta económica que el usuario no podía
    // corregir ahí). Con `dosPuntos: true` entra al mismo mecanismo que "Etiqueta:" (patrón 5):
    // `rellenarFinDeParrafo` en vez de `rellenarCeldaVacia`, mismo resultado en el .docx, ahora
    // visible y corregible como cualquier otro campo. `r.indiceParrafoReal` (a diferencia de
    // `r.indiceGlobal`, que es null justo en este caso) es el párrafo real de la celda — mismo
    // mecanismo que ya usa `construirTablaUI` para una celda "Etiqueta:" con texto propio.
    if (r.anexar) {
      if (r.indiceParrafoReal == null) continue; // defensivo: no debería pasar, pero sin párrafo no hay dónde anclar la corrección
      paraIdsResueltos.add(r.paraId);
      matcheadosExtra.push({
        c: { etiqueta: `Monto total — ${r.etiqueta}`, paraId: r.paraId, indice: r.indiceParrafoReal },
        campo: 'monto_total_seccion', valor: r.valor, via: 'costeo', dosPuntos: true,
      });
    } else if (r.indiceGlobal != null) {
      paraIdsResueltos.add(r.paraId);
      matcheadosExtra.push({
        c: { etiqueta: `Monto total — ${r.etiqueta}`, paraId: r.paraId, indice: r.indiceGlobal },
        campo: 'monto_total_seccion', valor: r.valor, via: 'costeo',
      });
    }
  }
  // El renglón vacío que sigue a un «VALOR TOTAL $» ya escrito no es otra casilla.
  const totalesEnSuRotulo = matcheadosExtra.filter(m => m.campo === 'total_calculado' && m.dosPuntos).map(m => m.c);
  const pendientesFiltrados = pendientes.filter(c => !paraIdsResueltos.has(c.paraId)
    && !totalesEnSuRotulo.some(t => t.etiqueta.trim() === c.etiqueta.trim() && c.indice > t.indice && c.indice - t.indice <= 3));
  return { matcheadosExtra, pendientesFiltrados, titulos, totalesPie };
}

// Descarga una imagen de identidad de la empresa (firma escaneada o timbre) desde su URL pública
// (R2) y detecta su extensión real por Content-Type. null si falla o no hay nada cargado.
// Exportada: la reusa anexos-pdf-firma.ts (flujo de firma libre sobre PDF) para bajar la MISMA
// imagen con el mismo criterio de extensión — no duplicar el detector de Content-Type.
export async function descargarFirma(firmaUrl: string): Promise<{ buffer: Buffer; extension: string } | null> {
  try {
    const res = await fetchConTimeout(firmaUrl);
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    const sinFondo = await quitarFondoBlanco(buffer);
    if (sinFondo) return { buffer: sinFondo, extension: 'png' };
    const contentType = res.headers.get('content-type') || '';
    const extension = /png/i.test(contentType) ? 'png'
      : /jpe?g/i.test(contentType) ? 'jpg'
      : (firmaUrl.split('.').pop() || 'png').split('?')[0].toLowerCase();
    return { buffer, extension };
  } catch {
    return null;
  }
}

export interface FirmaInfo {
  detectada: boolean; disponible: boolean;
  // Igual que los dos de arriba pero para el TIMBRE: `timbreDetectado` = alguna leyenda del
  // documento dice "FIRMA Y TIMBRE"; `timbreDisponible` = la ficha de la empresa tiene un timbre
  // cargado. La combinación detectado && !disponible es la que el modal avisa — era exactamente la
  // duda del usuario ("no sé si el timbre lo tengo cargado a la empresa").
  timbreDetectado: boolean; timbreDisponible: boolean;
  // URLs de las imágenes, para que el modal muestre la miniatura de CADA una: el usuario pidió
  // "poder ver cuál de las dos" antes de generar.
  firmaUrl: string | null; timbreUrl: string | null;
  // TODAS las firmas de la empresa (migration-84), la principal primero — el modal muestra una
  // miniatura arrastrable por cada una y el usuario elige cuál va en cada lugar del documento.
  // La llena la RUTA (/api/anexos/analizar), no este archivo: acá solo se conoce la ficha ya
  // aplanada (EmpresaCampos), que a propósito no lleva la lista (entraría a los prompts de IA
  // como si fuera un campo de texto más — ver el filtro de firma_url en anexos-ia-motor.ts).
  // `firmaUrl` sigue siendo la PRINCIPAL: es el default y lo que usa el camino .docx.
  firmas?: FirmaDisponible[];
  // Un lugar por cada bloque de firma detectado en el documento, con la leyenda real ("FIRMA Y
  // TIMBRE REPRESENTANTE LEGAL") para que se sepa cuál es cuál. El modal manda de vuelta, por cada
  // uno, qué estampar y con qué alineación — ver LugarFirma y las claves `firma:N` / `firmaPos:N`.
  lugares: LugarFirmaUI[];
}

// `id` es el índice de párrafo, igual que el resto de los ids del modal (ver el comentario de
// arriba del archivo sobre por qué NUNCA se usa el paraId, que es aleatorio en cada llamada).
// `porDefecto` lo calcula el BACKEND y la pantalla solo lo muestra — así lo que se ve marcado es
// exactamente lo que va a pasar si el usuario no toca nada, sin que la UI tenga que reimplementar
// la regla (que es justo como se desincronizó la vista previa de los marcadores).
/** Una firma escaneada de la empresa, tal como la ve el modal para elegir cuál estampar. */
export interface FirmaDisponible { id: number; etiqueta: string; url: string; esPrincipal: boolean }

export interface LugarFirmaUI { id: string; contexto: string; pideTimbre: boolean; porDefecto: QueEstampar }

export type QueEstampar = 'ambas' | 'firma' | 'timbre' | 'ninguna';
export type PosicionFirma = 'izquierda' | 'centro' | 'derecha';

// Qué se estampa por defecto en un lugar: lo que la leyenda pide y la empresa tiene. Es la misma
// decisión que tomaba el generador antes de que esto fuera configurable, así que no cambia el
// resultado de nadie que no toque los controles.
function porDefectoEnLugar(pideTimbre: boolean, hayFirma: boolean, hayTimbre: boolean, aplica = true): QueEstampar {
  // Un anexo que el propio documento dice que no debemos presentar no se firma solo. Antes se
  // firmaba y se timbraba igual, y ese era el detalle que hacía parecer un error de relleno lo que
  // en realidad era "este anexo no va" — ver detectarAvisoNoAplica en anexos-detectar.ts.
  if (!aplica) return 'ninguna';
  const timbre = pideTimbre && hayTimbre;
  if (hayFirma && timbre) return 'ambas';
  if (hayFirma) return 'firma';
  if (timbre) return 'timbre';
  return 'ninguna';
}

// Arma la vista de UNA tabla (todas sus filas/columnas, no solo las vacías) — la usan tanto
// `tablas` (lista plana filtrada, para las herramientas de medición) como `tablasPorIndice` (sin
// filtrar, para que la réplica del documento muestre también las tablas que no tienen blancos).
// Arma los segmentos de una celda con blancos INLINE adentro (ver SegmentoCeldaUI) — mismo
// criterio de corte que la réplica de párrafo (construirDocumentoUI): recorre los párrafos de la
// celda EN ORDEN, ubica cada blanco por su posición dentro del párrafo (posEnParrafo/largo, que
// ya calculó detectarBlancosInline) y lo resuelve contra `porBlancoInline` — la MISMA clave
// `${indiceRun}:${posEnTexto}` que usa el resto del pipeline, así nunca puede desalinearse.
// Devuelve null si ninguno de los párrafos de la celda tiene un blanco (caso normal: la celda
// sigue mostrándose como `texto` plano, sin cambiar nada de lo que ya funcionaba).
function segmentosDeCelda(
  indicesParrafos: number[], blancosPorParrafo: Map<number, CandidatoInline[]>,
  porBlancoInline: Map<string, Resuelto>, parrafos: Parrafo[],
): SegmentoCeldaUI[] | null {
  const conBlancos = indicesParrafos.filter(i => (blancosPorParrafo.get(i)?.length ?? 0) > 0);
  if (!conBlancos.length) return null;

  const segmentos: SegmentoCeldaUI[] = [];
  indicesParrafos.forEach((indice, i) => {
    if (i > 0) segmentos.push({ t: 'texto', v: ' ' }); // mismo separador que usaba el texto plano (join(' '))
    const textoParrafo = parrafos[indice]?.texto ?? '';
    const blancos = [...(blancosPorParrafo.get(indice) ?? [])].sort((a, b) => a.posEnParrafo - b.posEnParrafo);
    let cursor = 0;
    for (const b of blancos) {
      const res = porBlancoInline.get(`${b.indiceRun}:${b.posEnTexto}`);
      if (!res) continue; // no debería pasar (todo blanco termina auto o pendiente) — defensivo
      if (b.posEnParrafo > cursor) segmentos.push({ t: 'texto', v: textoParrafo.slice(cursor, b.posEnParrafo) });
      segmentos.push(res.tipo === 'auto' ? { t: 'auto', v: res.valor, via: res.via, etiqueta: res.etiqueta } : { t: 'input', id: res.id });
      cursor = b.posEnParrafo + b.largo;
    }
    if (cursor < textoParrafo.length) segmentos.push({ t: 'texto', v: textoParrafo.slice(cursor) });
  });
  return segmentos;
}

function construirTablaUI(
  t: TablaCruda, formularios: FormularioDetectado[], titulos: TituloCercano[],
  resolucionPorIndice: Map<number, ResolucionMostrada>,
  blancosPorParrafo: Map<number, CandidatoInline[]>, porBlancoInline: Map<string, Resuelto>, parrafos: Parrafo[],
): TablaUI {
  return {
    formulario: t.indicePrimero != null ? formularioDe(t.indicePrimero, formularios) : undefined,
    titulo: tituloDeTabla(t.indicePrimero, titulos)?.texto,
    filas: t.filas.map(f => f.celdas.map((c): CeldaTablaUI => {
      // BUG REAL (1426039-8-LE26, 10-ago-2026): una celda "Etiqueta: " (patrón 5 — extraerCeldasDeFila
      // no la marca `vacía`, porque SÍ tiene texto propio, así que `c.indiceGlobal` queda null) se
      // resolvía bien de verdad (el .docx generado la traía completa) pero la vista previa nunca
      // cruzaba esa resolución — mostraba solo la etiqueta, sin el valor, como si no se hubiera
      // completado. `resolucionPorIndice` guarda la resolución bajo el índice del párrafo de la
      // ETIQUETA (así es como camposConDosPuntos identifica la celda), que SIGUE viviendo en
      // `c.indicesParrafos` aunque la celda no cuente como "vacía". Antes de caer al texto plano, se
      // busca ahí — mismo criterio en las DOS ramas (con y sin indiceGlobal), así la vista previa
      // nunca vuelve a mostrar "sin completar" algo que el documento real sí trae.
      if (c.indiceGlobal == null) {
        // Varias casillas en la MISMA celda, una por párrafo (neto / IVA / total apilados, ver
        // detectarPieApiladoEnCelda): cada párrafo con su valor, si no solo se vería el primero.
        const conResolucion = c.indicesParrafos.filter(idx => resolucionPorIndice.has(idx));
        if (conResolucion.length > 1) {
          const segmentos: SegmentoCeldaUI[] = [];
          for (const idx of c.indicesParrafos) {
            const textoParrafo = (parrafos[idx]?.texto ?? '').trim();
            if (!textoParrafo) continue;
            if (segmentos.length) segmentos.push({ t: 'texto', v: ' ' });
            segmentos.push({ t: 'texto', v: `${textoParrafo} ` });
            const res = resolucionPorIndice.get(idx);
            if (res?.tipo === 'auto') segmentos.push({ t: 'auto', v: res.valor, via: res.via, etiqueta: res.etiqueta, id: res.id });
            else if (res) segmentos.push({ t: 'input', id: res.id });
          }
          return { texto: c.texto, segmentosInline: segmentos };
        }
        for (const idx of c.indicesParrafos) {
          const res = resolucionPorIndice.get(idx);
          if (!res) continue;
          if (res.tipo === 'auto') return { texto: c.texto, auto: { valor: res.valor, via: res.via, etiqueta: res.etiqueta, id: res.id } };
          return { texto: c.texto, input: { id: res.id } };
        }
        const segmentosInline = segmentosDeCelda(c.indicesParrafos, blancosPorParrafo, porBlancoInline, parrafos);
        return segmentosInline ? { texto: c.texto, segmentosInline } : { texto: c.texto };
      }
      const res = resolucionPorIndice.get(c.indiceGlobal);
      if (!res) {
        const segmentosInline = segmentosDeCelda(c.indicesParrafos, blancosPorParrafo, porBlancoInline, parrafos);
        return segmentosInline ? { texto: c.texto, segmentosInline } : { texto: c.texto };
      }
      // `c.texto` sigue siendo '' para una celda realmente vacía (sin cambio de comportamiento) —
      // pero conserva el prefijo de moneda ("$") en una celda dosPuntos, que si no desaparecía de
      // la vista aunque el .docx generado sí lo mantuviera (ver detectarCandidatosTabla).
      if (res.tipo === 'auto') return { texto: c.texto, auto: { valor: res.valor, via: res.via, etiqueta: res.etiqueta, id: res.id } };
      return { texto: c.texto, input: { id: res.id } };
    })),
  };
}

export interface AnalisisAnexo {
  completadosAuto: CampoCompletado[];
  pendientesCelda: PendienteCelda[];
  pendientesInline: PendienteInline[];
  tablas: TablaUI[];
  // El documento COMPLETO en orden, listo para dibujarse como una copia del Word en pantalla
  // (ver anexos-documento-ui.ts). Es lo que realmente se muestra: `completadosAuto`/`pendientes*`
  // quedan como resumen/contadores y para las herramientas de medición (scripts/anexos-golden).
  documento: BloqueUI<TablaUI>[];
  secciones: SeccionInfo[];
  firma: FirmaInfo;
  ordenFormularios: string[];
  alertasInadmisibilidad: AlertaInadmisibilidad[];
  checklistPendientes: string[];
  // El propio documento dice que este anexo no nos corresponde (ver detectarAvisoNoAplica). Cuando
  // viene, NADA se autocompletó: la pantalla lo avisa y ofrece el interruptor "sí nos corresponde".
  avisoNoAplica: AvisoNoAplica | null;
  // Secciones pegadas como FOTO/ESCANEO (ver anexos-imagen-escaneada.ts) — nunca se autocompletan
  // (no se puede editar una imagen), pero se le muestra al usuario qué piden y con qué dato de su
  // ficha las llenaría a mano. Vacío si el documento no tiene ninguna imagen sustancial.
  seccionesEscaneadas: SeccionEscaneada[];
  // AUTODIAGNÓSTICO: ¿el motor entendió este documento, o se quedó ciego ante un formato nuevo?
  // Ver anexos-cobertura.ts. No cambia nada del análisis; es la red que convierte un fallo
  // silencioso ("no hay nada que llenar") en un aviso.
  cobertura: DiagnosticoCobertura;
  /**
   * Campos de la ficha de la empresa que ESTE anexo pide y están vacíos. Es lo que hay que
   * completar UNA vez para que el documento salga entero a la primera — ver `faltantesFicha` en
   * anexos-determinista.ts. La pantalla lo muestra ARRIBA del botón de generar, a propósito:
   * descubrir el hueco después, con el .docx ya generado, obliga a rehacer el anexo entero.
   */
  faltantesFicha: { campo: string; nombre: string; etiqueta: string; origen: 'ficha' | 'licitacion' }[];
  // Checkboxes NATIVOS de Word en grupo (ver detectarGruposCheckbox, anexos-detectar.ts) — el
  // usuario elige UNA opción por grupo desde la pantalla; NUNCA se autocompletan solos (no hay
  // forma determinista de saber cuál marcar sin adivinar, y adivinar mal en un checkbox de
  // "Cumple/No cumple" es peor que dejarlo pendiente).
  gruposCheckbox: GrupoCheckboxUI[];
}

export interface GrupoCheckboxUI {
  id: string;
  contexto: string;
  formulario?: string;
  opciones: { id: string; etiqueta: string; marcado: boolean }[];
  /** Opción que la pantalla trae elegida de entrada (el usuario la puede cambiar). */
  sugerida?: string;
  /** «( ) opción» con paréntesis: se elige tocando el paréntesis dentro del documento, no en un recuadro aparte. */
  parentesis?: boolean;
}

type ResolucionMostrada =
  | { tipo: 'auto'; etiqueta: string; campo: string; valor: string; via: 'ia' | 'costeo' | 'bases' | 'ordenes_compra' | 'auditor'; id: string }
  | { tipo: 'pendiente'; etiqueta: string; id: string };

export async function analizarAnexoParaUI(
  bufferOriginal: Buffer, empresa: EmpresaCampos, itemsCosteo?: ItemCosteoPrecio[], basesTexto?: string,
  datosAuditor?: DatosAuditorAnexo,
  // El usuario dijo explícitamente "sí, este anexo nos corresponde" (ej. esta vez SÍ postulamos en
  // UTP) — se ignora el aviso del documento y se autocompleta normal.
  forzarAplica = false,
  // Órdenes de compra reales de esta empresa (Aceptada/Recepción conforme), como texto — candidatos
  // para la tabla de "Experiencia del Oferente" (ver resolverExperienciaDesdeOrdenesCompra y
  // obtenerExperienciaOcParaAnexo en anexos-datos.ts). Opcional: sin esto, esas casillas quedan
  // pendientes igual que antes, nunca rompe el resto del análisis.
  experienciaOcTexto = '',
): Promise<AnalisisAnexo> {
  const { zip, xml: xmlCrudoSinNormalizar } = await abrirDocx(bufferOriginal);
  // eliminarRespaldoVmlDuplicado va PRIMERO, antes que nada más — ver su comentario en
  // anexos-docx.ts. Redefine qué cuenta como "el original" para las DOS rutas por igual, así que
  // xmlCrudo (el que compara verificarParrafos) ya nace sin el duplicado.
  // sustituirCamposFormularioLegado va justo al lado, misma razón: campos "Formularios" viejos
  // de Word (FORMTEXT) son blancos invisibles para el resto del módulo si no se traducen antes a
  // una raya de "_" — ver su comentario en anexos-docx.ts.
  const xmlSinCamposLegados = sustituirCamposFormularioLegado(eliminarRespaldoVmlDuplicado(xmlCrudoSinNormalizar));
  // unificarRunsDeMarcadores va SIEMPRE junto a normalizarParaIds y en las DOS rutas (analizar y
  // generar): junta en un solo <w:t> los marcadores "<<NOMBRE …>>" que Word dejó partidos entre
  // runs, sin cambiar el conteo de párrafos ni de runs — ver su comentario en anexos-docx.ts. Si
  // una de las dos rutas se lo saltara, los ids de los pendientes (que son índices de aparición) no
  // calzarían entre el análisis y la generación.
  const { xml: xmlConIds } = normalizarParaIds(xmlSinCamposLegados);
  const xmlNormalizado = unificarRunsDeMarcadores(xmlConIds);
  const analisis = analizarAnexo(xmlNormalizado, { postulaComoUTP: forzarAplica });
  const formularios = detectarFormularios(xmlNormalizado);
  const numeracion = await leerNumeracion(zip);

  const tablasCrudo = extraerTablasCrudo(xmlNormalizado);
  const indicesEnTablas = new Set(
    tablasCrudo.flatMap(t => t.filas.flatMap(f => f.celdas.map(c => c.indiceGlobal).filter((i): i is number => i != null))),
  );
  const completadosAuto: CampoCompletado[] = [];
  const resolucionPorIndice = new Map<number, ResolucionMostrada>();
  // Relleno del pie de la tabla de precios — ver celdasDeRellenoDelPie. Se saca ANTES de resolver:
  // dejarlo llegar a los motores (bases por IA) terminó con "Total Neto" escrito en la columna
  // Producto de la fila del pie (1414396-26-LP26, ANEXO N°5, 27-oct-2026).
  const rellenoDelPie = celdasDeRellenoDelPie(tablasCrudo);
  anotarCantidadDeFila(analisis.candidatosCelda, tablasCrudo);
  analisis.candidatosCelda = analisis.candidatosCelda.filter(c => !rellenoDelPie.has(c.indice));

  const avisoNoAplica = forzarAplica ? null : analisis.avisoNoAplica;
  // Las secciones-imagen se analizan EN PARALELO con la resolución normal (extracción+OCR+IA
  // corren aparte, no comparten nada con el resto del pipeline) — ahorra el tiempo de espera de
  // uno detrás del otro. Nunca puede fallar el análisis completo: si algo revienta ahí, el resto
  // del anexo sigue funcionando igual (ver el try/catch adentro de analizarSeccionesEscaneadas).
  const [resolucion, seccionesEscaneadas] = await Promise.all([
    avisoNoAplica
      ? Promise.resolve(todoPendientePorNoAplicar(analisis.candidatosCelda, analisis.blancosInline, avisoNoAplica.motivo))
      : resolverTodo(
        analisis.candidatosCelda, analisis.camposConDosPuntos, analisis.blancosInline,
        empresa, analisis.indicesSoloManual, analisis.parrafos, itemsCosteo, basesTexto, datosAuditor,
        formularios.map(f => f.titulo), forzarAplica, analisis.tripletesFecha, analisis.alternativasExcluyentes,
        analisis.secciones.some(s => s.tipo === 'UTP' && s.decision === 'OMITIR'),
        experienciaOcTexto,
      ),
    analizarSeccionesEscaneadas(zip, xmlNormalizado, empresa).catch(e => {
      console.error('[anexos-rellenar] Falló el análisis de secciones escaneadas, se omite sin bloquear el resto:', String(e).slice(0, 200));
      return [];
    }),
  ]);
  const {
    matcheados, pendientes, pendientesConMotivo, inlineAuto, inlinePendientes,
    alertasInadmisibilidad, checklistPendientes, costeoCubierto,
  } = resolucion;
  const { matcheadosExtra, pendientesFiltrados, titulos }
    = aplicarTotalesPorSeccion(tablasCrudo, analisis.parrafos, indicesEnTablas, matcheados, pendientes, costeoCubierto, undefined, itemsCosteo, datosAuditor);
  const matcheadosTodos = [...sinCasillasCalculadas(matcheados, matcheadosExtra), ...matcheadosExtra];
  for (const m of matcheadosTodos) {
    completadosAuto.push({
      etiqueta: m.c.etiqueta, campo: m.campo, valor: m.valor, via: m.via,
      formulario: formularioDe(m.c.indice, formularios), indice: m.c.indice,
    });
    // El id es el MISMO que tendría esta casilla si hubiera quedado pendiente — así una corrección
    // escrita desde la pantalla entra por el canal que el generador ya respeta (ver el bucle de
    // `matcheados` en generarAnexoFinal: lo que escribió el humano manda sobre lo automático).
    resolucionPorIndice.set(m.c.indice, { tipo: 'auto', etiqueta: m.c.etiqueta, campo: m.campo, valor: m.valor, via: m.via, id: `celda:${m.c.indice}` });
  }

  const pendientesCeldaTodos: PendienteCelda[] = pendientesFiltrados.map(c => {
    const id = `celda:${c.indice}`;
    resolucionPorIndice.set(c.indice, { tipo: 'pendiente', etiqueta: c.etiqueta, id });
    const motivo = pendientesConMotivo.get(c.indice);
    return {
      id, etiqueta: c.etiqueta, formulario: formularioDe(c.indice, formularios),
      categoria: motivo?.categoria, motivo: motivo?.motivo, alternativas: motivo?.alternativas,
    };
  });

  // Se arma ACÁ (antes de las tablas) porque construirTablaUI ahora también lo necesita — una
  // celda con texto propio puede traer un blanco inline adentro (ver segmentosDeCelda arriba).
  const porBlancoInline = new Map<string, Resuelto>();
  for (const a of inlineAuto) {
    porBlancoInline.set(`${a.b.indiceRun}:${a.b.posEnTexto}`, {
      tipo: 'auto', valor: a.valor, via: a.via, etiqueta: a.etiqueta,
      id: `inline:${a.b.indiceRun}:${a.b.posEnTexto}`,
    });
  }
  for (const { b } of inlinePendientes) {
    porBlancoInline.set(`${b.indiceRun}:${b.posEnTexto}`, { tipo: 'pendiente', id: `inline:${b.indiceRun}:${b.posEnTexto}` });
  }
  const blancosPorParrafo = new Map<number, CandidatoInline[]>();
  for (const b of analisis.blancosInline) {
    if (!blancosPorParrafo.has(b.indiceParrafo)) blancosPorParrafo.set(b.indiceParrafo, []);
    blancosPorParrafo.get(b.indiceParrafo)!.push(b);
  }

  // Reconstruye cada tabla del Word COMPLETA (todas las celdas, no solo las vacías). `tablasPorIndice`
  // queda SIN filtrar (todas, incluidas las que no tienen ningún blanco) porque la réplica del
  // documento (`documento`, ver más abajo) necesita mostrarlas igual que en el Word aunque no haya
  // nada que llenar en ellas; `tablas` sigue filtrada (solo las que tienen algo por completar) para
  // las herramientas de medición (scripts/anexos-golden) que ya dependían de ese recorte.
  const tablasUI = tablasCrudo.map(t => ({
    t, ui: construirTablaUI(t, formularios, titulos, resolucionPorIndice, blancosPorParrafo, porBlancoInline, analisis.parrafos),
  }));
  const tablasPorIndice = new Map<number, TablaUI>();
  for (const { t, ui } of tablasUI) {
    if (t.indicePrimero != null) tablasPorIndice.set(t.indicePrimero, ui);
  }
  const tablas: TablaUI[] = tablasUI.map(({ ui }) => ui).filter(t => t.filas.some(f => f.some(c => c.input || c.auto)));

  const pendientesCelda = pendientesCeldaTodos.filter(p => {
    const indice = Number(p.id.split(':')[1]);
    return !indicesEnTablas.has(indice);
  });

  for (const a of inlineAuto) {
    completadosAuto.push({
      etiqueta: a.etiqueta, campo: 'perfil', valor: a.valor, via: a.via,
      formulario: formularioDe(a.b.indiceParrafo, formularios), indice: a.b.indiceParrafo,
    });
  }
  const pendientesInline: PendienteInline[] = inlinePendientes.map(({ b, categoria, motivo }) => ({
    id: `inline:${b.indiceRun}:${b.posEnTexto}`,
    contexto: b.contexto || '(sin contexto)',
    formulario: formularioDe(b.indiceParrafo, formularios),
    parrafoCompleto: b.parrafoCompleto,
    posEnParrafo: b.posEnParrafo,
    largoBlanco: b.largo,
    categoria, motivo,
  }));

  const firma: FirmaInfo = {
    detectada: analisis.lineasFirma.length > 0,
    disponible: !!empresa.firma_url,
    timbreDetectado: analisis.lineasFirma.some(l => l.pideTimbre),
    timbreDisponible: !!empresa.timbre_url,
    firmaUrl: empresa.firma_url || null,
    timbreUrl: empresa.timbre_url || null,
    lugares: analisis.lineasFirma.map(l => ({
      id: `firma:${l.indice}`,
      contexto: l.contexto,
      pideTimbre: !!l.pideTimbre,
      porDefecto: porDefectoEnLugar(!!l.pideTimbre, !!empresa.firma_url, !!empresa.timbre_url, !avisoNoAplica),
    })),
  };
  // Firma/timbre YA NO cuentan como "completado automático" (29-ago-2026, pedido explícito del
  // usuario): el usuario las arrastra a mano sobre el lugar detectado en el modal — ver
  // `firma.lugares` más arriba y el default 'ninguna' en el paso 3 de `generarAnexoFinal`.

  // Mismo criterio que pendientesCelda unas líneas arriba: lo que ya se muestra DENTRO de una
  // celda de tabla (ver `tablas`, vista réplica) no se repite además en la lista/grilla de "se
  // completó solo" — antes de que las tablas de formulario (DATOS DEL PROPONENTE...) se mostraran
  // como tabla, este filtro no hacía falta porque esos campos NUNCA aparecían en `tablas` (bug
  // corregido en indiceFilaEncabezado); ahora que sí aparecen, sin este filtro cada campo salía
  // duplicado: una vez adentro de la tabla, otra vez como tarjeta suelta más abajo.
  const completadosAutoFinal = completadosAuto.filter(c => c.indice == null || !indicesEnTablas.has(c.indice));

  // La réplica del documento (ver anexos-documento-ui.ts): un `Resuelto` por cada blanco YA
  // resuelto, en las dos formas en que puede estar — por PÁRRAFO (`resolucionPorIndice`, mismo
  // mapa que arma las tablas de arriba) y por BLANCO INLINE (`porBlancoInline`, armado más arriba
  // porque las tablas también lo necesitan). Los índices que caen DENTRO de una tabla no hacen
  // daño acá: `construirDocumentoUI` nunca los consulta porque una tabla se dibuja entera a
  // través de `tablasPorIndice`, no párrafo por párrafo.
  const porParrafo = new Map<number, Resuelto>();
  for (const [indice, res] of resolucionPorIndice) {
    porParrafo.set(indice, res.tipo === 'auto'
      ? { tipo: 'auto', valor: res.valor, via: res.via, etiqueta: res.etiqueta, id: res.id }
      : { tipo: 'pendiente', id: res.id });
  }
  const documento = construirDocumentoUI({
    xml: xmlNormalizado, porParrafo, porBlancoInline, tablasPorIndice, numeracion,
  });

  const gruposCheckbox: GrupoCheckboxUI[] = analisis.gruposCheckbox.map(g => ({
    id: `checkbox:${g.id}`,
    contexto: g.contexto,
    formulario: formularioDe(analisis.parrafos.find(p => p.paraId === g.id)?.indice ?? -1, formularios),
    opciones: g.opciones.map(o => ({ id: o.paraId, etiqueta: o.etiqueta, marcado: o.marcado })),
    ...(g.parentesis ? { parentesis: true } : {}),
    // «( ) Persona Natural / ( ) Persona Jurídica»: viene elegida la de la empresa (dato de la ficha),
    // pero el usuario la puede cambiar en la pantalla — no se escribe sola en el documento.
    ...(g.parentesis && esPersonaJuridica(empresa) && g.opciones.some(o => /persona\s+natural/i.test(o.etiqueta))
      ? { sugerida: g.opciones.find(o => /persona\s+jur[ií]dica/i.test(o.etiqueta))?.paraId }
      : {}),
  }));

  return {
    completadosAuto: completadosAutoFinal,
    pendientesCelda,
    pendientesInline,
    tablas,
    documento,
    gruposCheckbox,
    secciones: analisis.secciones.map(s => ({ tipo: s.tipo, decision: s.decision, textoEncabezado: s.textoEncabezado })),
    firma,
    ordenFormularios: formularios.map(f => f.titulo),
    alertasInadmisibilidad,
    checklistPendientes,
    avisoNoAplica,
    seccionesEscaneadas,
    faltantesFicha: resolucion.faltantesFicha,
    cobertura: diagnosticarCobertura({
      textoPlano: analisis.parrafos.map(p => p.texto).join('\n'),
      parrafosConTexto: analisis.parrafos.filter(p => p.texto && !p.vacio).length,
      // + bloquesFirmaAmbiguos: firmas que el motor identificó pero NUNCA estampa (leyenda nombra
      // a las dos partes a la vez, no se adivina cuál raya es cuál — ver su comentario en
      // anexos-detectar.ts). Se suman como DETECTADAS y no como resueltas a propósito: antes eran
      // invisibles para este diagnóstico entero, así que un anexo con 16 casillas bien resueltas y
      // una firma obligatoria sin estampar salía "ok" (26-ago-2026, auditoría, caso real
      // 1057480-41-LP26/ANEXO_N°7 — advierte "SU PROPUESTA SERÁ DECLARADA INADMISIBLE").
      casillasDetectadas: completadosAuto.length + pendientesCelda.length + pendientesInline.length
        + analisis.bloquesFirmaAmbiguos.length
        + tablas.reduce((acc, t) => acc + t.filas.reduce((m, f) => m + f.filter(c => c.auto || c.input).length, 0), 0),
      casillasResueltas: completadosAuto.length
        + tablas.reduce((acc, t) => acc + t.filas.reduce((m, f) => m + f.filter(c => c.auto).length, 0), 0),
      // Precios, cantidades, marcas, plazos ofertados, decisiones del usuario y firmas de terceros
      // NO salen de la ficha de empresa: que queden en blanco es lo correcto. Las celdas de tabla
      // entran enteras acá porque son, casi siempre, el cuadro económico o la ficha técnica.
      casillasFueraDeAlcance:
        [...pendientesCelda, ...pendientesInline].filter(p => p.categoria && CATEGORIAS_FUERA_DE_ALCANCE.has(p.categoria)).length
        + tablas.reduce((acc, t) => acc + t.filas.reduce((m, f) => m + f.filter(c => c.input).length, 0), 0),
    }),
  };
}

export interface ResultadoGeneracion {
  buffer: Buffer;
  completados: number;
  respondidos: number;
  integridad: { parrafosIguales: boolean; parrafosAntes: number; parrafosDespues: number };
  // Firma/timbre que DEBÍAN estamparse (la empresa tiene la URL cargada y algún lugar del
  // documento los pedía) pero la descarga desde R2 falló — antes esto se tragaba en silencio y
  // el .docx salía "exitoso" sin la imagen (auditoría ago-2026). Vacío si todo se estampó bien.
  avisos: string[];
  /**
   * Lo que quedó escrito en las casillas de TOTAL del anexo ("TOTAL NETO", "IVA", "TOTAL IVA
   * INCLUIDO"…). Es el número que va a leer el organismo, y contra el que el auditor compara el
   * costeo aprobado antes de subir el archivo — ver auditor-verificacion-total.ts. Vacío si el
   * documento no tiene tabla de precios (todos los anexos administrativos).
   */
  totalesEscritos: TotalEscrito[];
  /** true si el documento tiene al menos un lugar de firma detectado (analisis.lineasFirma) — ver
   *  el guardarraíl en /api/anexos/generar: ese endpoint nunca estampa firma, así que si el
   *  documento la requiere, generar ahí en vez de por /api/anexos/generar-firmado dejaría un
   *  anexo final sin firmar en silencio. */
  firmaRequerida: boolean;
}

export async function generarAnexoFinal(
  bufferOriginal: Buffer,
  empresa: EmpresaCampos,
  respuestas: Record<string, string>,
  itemsCosteo?: ItemCosteoPrecio[],
  basesTexto?: string,
  datosAuditor?: DatosAuditorAnexo,
  // Ver el mismo parámetro en analizarAnexoParaUI — candidatos de experiencia desde OC reales.
  experienciaOcTexto = '',
): Promise<ResultadoGeneracion> {
  const { zip, xml: xmlCrudoSinNormalizar } = await abrirDocx(bufferOriginal);
  // eliminarRespaldoVmlDuplicado y sustituirCamposFormularioLegado van PRIMERO, antes que nada
  // más — ver sus comentarios en anexos-docx.ts. Redefinen qué cuenta como "el original" para las
  // DOS rutas por igual, así que xmlCrudo (el que compara verificarParrafos más abajo) ya nace
  // sin el duplicado ni los campos legados — sin esto, la comparación de integridad marcaría como
  // "perdido" un párrafo que nunca fue contenido real.
  const xmlCrudo = sustituirCamposFormularioLegado(eliminarRespaldoVmlDuplicado(xmlCrudoSinNormalizar));
  // unificarRunsDeMarcadores va SIEMPRE junto a normalizarParaIds y en las DOS rutas (analizar y
  // generar): junta en un solo <w:t> los marcadores "<<NOMBRE …>>" que Word dejó partidos entre
  // runs, sin cambiar el conteo de párrafos ni de runs — ver su comentario en anexos-docx.ts. Si
  // una de las dos rutas se lo saltara, los ids de los pendientes (que son índices de aparición) no
  // calzarían entre el análisis y la generación.
  const { xml: xmlConIds } = normalizarParaIds(xmlCrudo);
  const xmlNormalizado = unificarRunsDeMarcadores(xmlConIds);
  const analisis = analizarAnexo(xmlNormalizado, { postulaComoUTP: respuestas.anexoAplica === '1' });
  const formularios = detectarFormularios(xmlNormalizado);
  // Mismo recorte que en el análisis — ver celdasDeRellenoDelPie.
  const rellenoDelPie = celdasDeRellenoDelPie(extraerTablasCrudo(xmlNormalizado));
  anotarCantidadDeFila(analisis.candidatosCelda, extraerTablasCrudo(xmlNormalizado));
  analisis.candidatosCelda = analisis.candidatosCelda.filter(c => !rellenoDelPie.has(c.indice));

  // Misma decisión que en el análisis, y por el mismo canal `respuestas`: si el documento avisa
  // que este anexo no nos corresponde, no se autocompleta nada — salvo que el usuario haya marcado
  // en la pantalla que esta vez SÍ corresponde (interruptor "anexoAplica").
  const avisoNoAplica = respuestas.anexoAplica === '1' ? null : analisis.avisoNoAplica;
  const {
    matcheados, pendientes, inlineAuto, inlinePendientes, costeoCubierto,
  } = avisoNoAplica
    ? todoPendientePorNoAplicar(analisis.candidatosCelda, analisis.blancosInline, avisoNoAplica.motivo)
    : await resolverTodo(
      analisis.candidatosCelda, analisis.camposConDosPuntos, analisis.blancosInline,
      empresa, analisis.indicesSoloManual, analisis.parrafos, itemsCosteo, basesTexto, datosAuditor,
      formularios.map(f => f.titulo), respuestas.anexoAplica === '1', analisis.tripletesFecha, analisis.alternativasExcluyentes,
      analisis.secciones.some(s => s.tipo === 'UTP' && s.decision === 'OMITIR'),
      experienciaOcTexto,
      // Generar NO necesita las alertas de inadmisibilidad: son informativas, ya se mostraron en
      // la pantalla durante el análisis, y acá el valor de retorno se descarta. Ver `omitirAlertas`.
      true,
    );

  let xml = xmlNormalizado;
  let respondidos = 0;
  const avisos: string[] = [];

  // FIRMA AMBIGUA sin estampar (26-ago-2026, auditoría): el motor no adivina cuál raya es del
  // oferente cuando la leyenda nombra a las dos partes a la vez — decisión correcta, pero antes
  // desaparecía en silencio. Se avisa acá, en el MISMO canal que ya llega al usuario (avisos →
  // actividad_usuario → pantalla), sin tocar la decisión de no estampar.
  for (const b of analisis.bloquesFirmaAmbiguos) {
    avisos.push(`El pie de firma "${b.contexto.slice(0, 90)}" nombra a dos firmantes a la vez — no se pudo `
      + 'determinar cuál raya es la del oferente, así que quedó SIN completar. Revísalo a mano antes de presentar.');
  }

  // 1) Blancos inline PRIMERO — mismo orden y misma razón que antes: este paso solo EDITA texto
  //    de runs que ya existían, nunca agrega/quita un <w:t>, así que el índice de aparición no
  //    se corre para el paso 2.
  let completadosInline = 0;
  const porRun = new Map<number, { pos: number; largo: number; valor: string; pegadoALaIzquierda?: boolean }[]>();
  // Texto que el DETECTOR vio en cada run — se le pasa a rellenarRunPorIndice para que verifique
  // que está escribiendo donde cree. Ver el cinturón de seguridad en anexos-docx.ts.
  const textoEsperadoPorRun = new Map<number, string>();
  // `absorber`: además del blanco se reemplaza el rótulo-placeholder que lo precede ("NOMBRE
  // APELLIDO ____" → el nombre ocupa los dos). Solo para valores que se llenan solos — si la
  // casilla queda pendiente, el rótulo se conserva porque es la única pista de qué escribir ahí.
  const anotar = (b: CandidatoInline, valor: string, pegadoALaIzquierda?: boolean, absorber = false) => {
    const corrimiento = absorber ? (b.absorbeAntes ?? 0) : 0;
    if (!porRun.has(b.indiceRun)) porRun.set(b.indiceRun, []);
    porRun.get(b.indiceRun)!.push({
      pos: b.posEnTexto - corrimiento, largo: b.largo + corrimiento, valor, pegadoALaIzquierda,
    });
    if (b.textoRunOriginal != null) textoEsperadoPorRun.set(b.indiceRun, b.textoRunOriginal);
  };
  for (const a of inlineAuto) {
    // LO QUE ESCRIBIÓ EL HUMANO MANDA, también acá. Las CELDAS ya lo hacían (ver el bucle de
    // `matcheados` más abajo); los blancos inline no, así que una corrección hecha sobre un valor
    // que el motor había completado solo se perdía en silencio y el documento salía con el valor
    // viejo. Pedido explícito del usuario (1-sep-2026): poder editar lo automático "para no
    // cometer errores", sin que eso enseñe ninguna regla.
    const corregido = respuestas[`inline:${a.b.indiceRun}:${a.b.posEnTexto}`];
    if (corregido && corregido.trim() && corregido.trim() !== a.valor) {
      anotar(a.b, corregido.trim(), a.pegadoALaIzquierda, true);
      respondidos++;
      continue;
    }
    anotar(a.b, a.valor, a.pegadoALaIzquierda, true);
    completadosInline++;
  }
  for (const { b } of inlinePendientes) {
    const respuesta = respuestas[`inline:${b.indiceRun}:${b.posEnTexto}`];
    if (!respuesta || !respuesta.trim()) continue;
    anotar(b, respuesta.trim());
    respondidos++;
  }
  for (const [indiceRun, ediciones] of porRun) {
    try {
      xml = rellenarRunPorIndice(xml, indiceRun, ediciones, textoEsperadoPorRun.get(indiceRun));
    } catch (error) {
      // Una escritura que no se puede hacer con seguridad se salta y se avisa — nunca tumba el
      // resto del documento, y nunca se escribe "por si acaso" en un run que no es el que
      // corresponde. Mismo criterio que ya usan las celdas y la firma más abajo.
      console.error(`[anexos-rellenar] No se pudo escribir el run ${indiceRun}:`, String(error).slice(0, 200));
      completadosInline -= ediciones.length;
      avisos.push(
        `${ediciones.length} casilla(s) de este párrafo no se pudieron completar automáticamente `
        + '(el texto del documento no calzó con lo analizado) — revísalas a mano en el documento generado.',
      );
    }
  }

  // 2) Celdas de tabla: IA → costeo → lo que escribió el humano.
  let completados = completadosInline;
  const tablasCrudo = extraerTablasCrudo(xmlNormalizado);
  const indicesEnTablasGen = new Set(
    tablasCrudo.flatMap(t => t.filas.flatMap(f => f.celdas.map(c => c.indiceGlobal).filter((i): i is number => i != null))),
  );
  const { matcheadosExtra, pendientesFiltrados, totalesPie } = aplicarTotalesPorSeccion(tablasCrudo, analisis.parrafos, indicesEnTablasGen, matcheados, pendientes, costeoCubierto, respuestas, itemsCosteo, datosAuditor);
  // BUG REAL (1954-1-LE26, 11-ago-2026): "El párrafo <paraId> ya tiene contenido" tumbaba la
  // generación ENTERA del anexo — un solo campo en conflicto (ej. dos candidatos estructuralmente
  // distintos que, por lo que sea, terminan apuntando al mismo w14:paraId; o `analizar`/`generar`
  // categorizando distinto la MISMA casilla entre sus dos llamadas separadas a la IA, ya que no
  // comparten estado) dejaba sin generar los otros 20+ campos que sí estaban bien. Mismo criterio
  // que ya usan firma/timbre más abajo (`avisos`): una escritura que falla se reporta y se salta,
  // nunca bloquea el resto del documento. `paraIdsCeldaEscritos` además previene el conflicto MÁS
  // común de raíz (dos entradas de `matcheados`/`matcheadosExtra` con el mismo paraId) sin
  // necesitar la excepción para detectarlo.
  const paraIdsCeldaEscritos = new Set<string>();
  // Monto único de la oferta (anexo económico sin tabla de ítems): se anota lo que DE VERDAD quedó
  // escrito —lo del humano si corrigió— para que el guardarraíl de total lo compare contra el
  // costeo, igual que los totales al pie. Ver CAMPO_MONTO_TOTAL_OFERTA.
  const totalesMontoUnico: { etiqueta: string; valor: string }[] = [];
  // El monto escrito como raya en prosa (resolverMontoYPlazoInline) pasa por el mismo guardarraíl.
  for (const a of inlineAuto) {
    if (!a.montoOferta) continue;
    const escrito = respuestas[`inline:${a.b.indiceRun}:${a.b.posEnTexto}`];
    totalesMontoUnico.push({ etiqueta: a.etiqueta, valor: escrito?.trim() ? escrito.trim() : a.valor });
  }
  for (const m of [...sinCasillasCalculadas(matcheados, matcheadosExtra), ...matcheadosExtra]) {
    if (m.campo === CAMPO_MONTO_TOTAL_OFERTA) {
      const escrito = respuestas[`celda:${m.c.indice}`];
      totalesMontoUnico.push({ etiqueta: m.c.etiqueta, valor: escrito?.trim() ? escrito.trim() : m.valor });
    }
    // LO QUE ESCRIBIÓ EL HUMANO MANDA (auditoría 28-ago-2026). `analizar` y `generar` son dos
    // requests separados y no comparten estado, así que una casilla puede quedar PENDIENTE en la
    // pantalla (el usuario la ve vacía y la escribe) y resolverse AUTOMÁTICA al generar — pasa con
    // las capas que consultan un modelo (precios contra el costeo, especificaciones desde las
    // bases, experiencia desde las OC), que no devuelven lo mismo en las dos llamadas. Cuando eso
    // ocurría, la casilla salía por `matcheados`, nunca llegaba al bucle de respuestas de abajo, y
    // el valor tecleado se descartaba SIN UN AVISO: el usuario veía en el documento un número que
    // él no puso, en la casilla donde sí había escrito otro. Se antepone acá, en el único punto que
    // ve las dos cosas a la vez.
    // reemplazarTexto se trata como dosPuntos para efectos de "¿hay que exigir la celda vacía y
    // llevar la cuenta de duplicados?": el párrafo destino es el PROPIO placeholder, único por
    // definición (no hay una celda vecina que otro candidato pueda disputar).
    const noEsCeldaVacia = m.dosPuntos || m.c.reemplazarTexto;
    const escritoPorElHumano = respuestas[`celda:${m.c.indice}`];
    if (escritoPorElHumano && escritoPorElHumano.trim() && escritoPorElHumano.trim() !== m.valor) {
      if (!noEsCeldaVacia && paraIdsCeldaEscritos.has(m.c.paraId)) continue;
      try {
        xml = m.c.reemplazarTexto ? reemplazarTextoDeParrafo(xml, m.c.paraId, escritoPorElHumano.trim())
          : m.dosPuntos ? rellenarFinDeParrafo(xml, m.c.paraId, escritoPorElHumano.trim())
          : rellenarCeldaVacia(xml, m.c.paraId, escritoPorElHumano.trim());
        if (!noEsCeldaVacia) paraIdsCeldaEscritos.add(m.c.paraId);
        respondidos++;
        avisos.push(`"${m.c.etiqueta}" se resolvió sola al generar, pero se respetó lo que escribiste ("${escritoPorElHumano.trim().slice(0, 40)}").`);
      } catch (error) {
        console.error(`[anexos-rellenar] No se pudo escribir la respuesta del humano en "${m.c.etiqueta}" (paraId ${m.c.paraId}):`, String(error).slice(0, 200));
        avisos.push(`No se pudo escribir lo que ingresaste en "${m.c.etiqueta}" — revísalo a mano en el documento generado.`);
      }
      continue;
    }
    if (!noEsCeldaVacia && paraIdsCeldaEscritos.has(m.c.paraId)) {
      avisos.push(`Campo duplicado detectado ("${m.c.etiqueta}") — se dejó pendiente para revisar a mano en vez de arriesgar el documento.`);
      continue;
    }
    try {
      // "Etiqueta:" (patrón 5) NO es una celda vacía — el párrafo ya trae la etiqueta como texto,
      // así que el valor se agrega al FINAL de ese mismo párrafo, nunca reemplazando/exigiendo que
      // esté vacío (rellenarCeldaVacia revienta si encuentra texto donde esperaba una celda libre).
      // reemplazarTexto (patrón "REEMPLAZAR ESTE TEXTO POR X") va al otro extremo: el párrafo YA
      // tiene texto y ese texto entero se descarta, no se le agrega nada al final.
      xml = m.c.reemplazarTexto ? reemplazarTextoDeParrafo(xml, m.c.paraId, m.valor)
        : m.dosPuntos ? rellenarFinDeParrafo(xml, m.c.paraId, m.valor)
        : rellenarCeldaVacia(xml, m.c.paraId, m.valor);
      if (!noEsCeldaVacia) paraIdsCeldaEscritos.add(m.c.paraId);
      completados++;
    } catch (error) {
      console.error(`[anexos-rellenar] No se pudo escribir "${m.c.etiqueta}" (paraId ${m.c.paraId}), se omite sin bloquear el resto:`, String(error).slice(0, 200));
      avisos.push(`No se pudo completar "${m.c.etiqueta}" automáticamente — revísalo a mano en el documento generado.`);
    }
  }
  for (const c of pendientesFiltrados) {
    const respuesta = respuestas[`celda:${c.indice}`];
    if (respuesta && respuesta.trim()) {
      const noEsCeldaVaciaP = c.dosPuntos || c.reemplazarTexto;
      if (!noEsCeldaVaciaP && paraIdsCeldaEscritos.has(c.paraId)) {
        avisos.push(`"${c.etiqueta}" ya se había completado automáticamente — lo que escribiste ahí no se aplicó, revisa el documento generado.`);
        continue;
      }
      try {
        // Una celda con prefijo de moneda ("$") ya tiene texto — rellenarCeldaVacia revienta ahí.
        xml = c.reemplazarTexto ? reemplazarTextoDeParrafo(xml, c.paraId, respuesta.trim())
          : c.dosPuntos ? rellenarFinDeParrafo(xml, c.paraId, respuesta.trim())
          : rellenarCeldaVacia(xml, c.paraId, respuesta.trim());
        if (!noEsCeldaVaciaP) paraIdsCeldaEscritos.add(c.paraId);
        respondidos++;
      } catch (error) {
        console.error(`[anexos-rellenar] No se pudo escribir la respuesta de "${c.etiqueta}" (paraId ${c.paraId}):`, String(error).slice(0, 200));
        avisos.push(`No se pudo escribir lo que ingresaste en "${c.etiqueta}" — revísalo a mano en el documento generado.`);
      }
    }
  }

  // 2.5) Checkboxes NATIVOS de Word en grupo (ver detectarGruposCheckbox, anexos-detectar.ts): el
  //      usuario elige UNA opción por grupo desde la pantalla (clave `checkbox:<idDelGrupo>` en
  //      `respuestas`, mismo canal que el resto). Sin elección, el grupo queda tal cual el
  //      original (las dos opciones sin marcar) — nunca se adivina cuál marcar.
  for (const g of analisis.gruposCheckbox) {
    const elegido = respuestas[`checkbox:${g.id}`];
    if (!elegido) continue;
    const opcion = g.opciones.find(o => o.paraId === elegido);
    if (!opcion) {
      avisos.push(`No se pudo marcar la opción elegida en "${g.contexto.slice(0, 60)}" — revísalo a mano en el documento generado.`);
      continue;
    }
    try {
      xml = g.parentesis ? marcarParentesis(xml, opcion.paraId) : marcarCheckbox(xml, opcion.paraId, true);
      respondidos++;
    } catch (error) {
      console.error(`[anexos-rellenar] No se pudo marcar el checkbox "${opcion.etiqueta}" (paraId ${opcion.paraId}):`, String(error).slice(0, 200));
      avisos.push(`No se pudo marcar "${opcion.etiqueta}" en "${g.contexto.slice(0, 60)}" — revísalo a mano en el documento generado.`);
    }
  }

  // 3) Línea de firma: inserta la IMAGEN real si la empresa tiene una firma escaneada cargada, y
  //    el TIMBRE al lado cuando la leyenda lo pide ("FIRMA Y TIMBRE REPRESENTANTE LEGAL", que es
  //    como viene redactado en la mayoría de los anexos de servicios de salud) y la ficha lo tiene.
  //    El timbre va con `conservar: true` para que se sume a la firma en vez de reemplazarla.
  //    Qué va en CADA lugar lo decide el usuario desde el modal, arrastrando la firma/timbre sobre
  //    el lugar detectado (claves `firma:N` y `firmaPos:N` dentro de `respuestas`, el mismo canal
  //    que las casillas de texto). CAMBIO 29-ago-2026 (pedido explícito del usuario, revierte la
  //    automatización del 13-ago): sin elección explícita NO se estampa nada — antes el default sin
  //    elegir era `porDefectoEnLugar` (el mismo criterio automático de siempre); ahora es `ninguna`.
  //    `porDefectoEnLugar` queda solo para el hint informativo `lugares[].porDefecto` que ve el modal.
  if (analisis.lineasFirma.length > 0) {
    const firmarEnWord = respuestas.firmaEnWord === '1';
    const decisiones = analisis.lineasFirma.map(linea => {
      const elegido = respuestas[`firma:${linea.indice}`] as QueEstampar | undefined;
      const que: QueEstampar = elegido && ['ambas', 'firma', 'timbre', 'ninguna'].includes(elegido)
        ? elegido
        : 'ninguna';
      const pos = respuestas[`firmaPos:${linea.indice}`] as PosicionFirma | undefined;
      // Sin elección manual, la imagen heredaría el alineado (o falta de él) del párrafo VACÍO
      // donde se estampa — que casi nunca trae `<w:jc>` propio (default = izquierda). Si la
      // leyenda de arriba está centrada (`centradaLeyenda`, ver LineaFirma), la firma queda pegada
      // al margen izquierdo, suelta debajo de un título centrado — "todo corrido" (3713-7-LE26).
      // Se usa el centrado de la leyenda como default, sin pisar una elección explícita del modal.
      const alineacion = pos && ['izquierda', 'centro', 'derecha'].includes(pos)
        ? pos
        : (linea.centradaLeyenda ? 'centro' : undefined);
      return { linea, que, alineacion };
    });

    // Las imágenes se bajan UNA vez, y solo si alguna decisión las va a usar.
    const usaFirma = decisiones.some(d => d.que === 'ambas' || d.que === 'firma');
    const usaTimbre = decisiones.some(d => d.que === 'ambas' || d.que === 'timbre');
    const firma = usaFirma && empresa.firma_url ? await descargarFirma(empresa.firma_url) : null;
    const timbre = usaTimbre && empresa.timbre_url ? await descargarFirma(empresa.timbre_url) : null;
    // La empresa SÍ tenía la URL cargada y algún lugar la necesitaba: si `descargarFirma` volvió
    // null igual, no fue "no aplica", fue que la descarga falló (red, R2 caído, etc.) — eso hay
    // que decirlo, no dejar que el .docx salga "exitoso" sin la imagen.
    if (usaFirma && empresa.firma_url && !firma) avisos.push('No se pudo descargar la firma guardada — el documento se generó SIN firma.');
    if (usaTimbre && empresa.timbre_url && !timbre) avisos.push('No se pudo descargar el timbre guardado — el documento se generó SIN timbre.');

    for (const { linea, que, alineacion } of decisiones) {
      // linea.pideNombre/pideRut: la leyenda dice "Nombre y Firma..." o "Nombre, RUT y Firma..."
      // (no solo "Firma"). Cada dato que la leyenda pide y SÍ está en la ficha se escribe debajo de
      // la línea — sin el dato correspondiente no se escribe nada de esa línea (no se inventa).
      // BUG REAL (1426039-8-LE26, 10-ago-2026): "Nombre, RUT y Firma Representante Legal" solo
      // entregaba el nombre — el RUT que la leyenda pedía explícito no salía en ningún lugar.
      //
      // SIEMPRE se escribe, sin importar `que` (BUG REAL 2, 29-ago-2026, ANEXO N°2B): antes este
      // texto viajaba como `nombreDebajo` de `insertarImagenEnParrafo`, atado a estampar la
      // imagen en el MISMO paso — desde que la firma se posiciona aparte sobre PDF (ver
      // anexos-pdf-firma.ts), `que` es siempre 'ninguna' acá, así que ese texto dejó de escribirse
      // por completo. Es contenido de la declaración (quién firma), no del estampado de la imagen
      // — no tiene por qué depender de si la imagen se pone ahora, después, o nunca.
      // Si el dato ya quedó escrito justo bajo la raya («<Nombre y firma>» reemplazado, 3797-59-LE26), no se repite.
      const parrafosAhora = listarParrafos(xml);
      const iRaya = parrafosAhora.findIndex(p => p.paraId === linea.paraId);
      const bajoLaRaya = iRaya < 0 ? '' : parrafosAhora.slice(iRaya + 1, iRaya + 3).map(p => p.texto).join('\n');
      const lineasDebajo = [
        linea.pideNombre && empresa.representante_nombre ? empresa.representante_nombre : null,
        linea.pideRut && empresa.representante_rut ? empresa.representante_rut : null,
      ].filter((l): l is string => l != null && !bajoLaRaya.includes(l));
      if (lineasDebajo.length) {
        xml = agregarTextoBajoLineaFirma(xml, linea.paraId, lineasDebajo);
        xml = marcarKeepNext(xml, linea.paraId);
        if (linea.paraIdLeyenda) xml = marcarKeepNext(xml, linea.paraIdLeyenda);
        if (linea.paraIdsRayaAntes) for (const id of linea.paraIdsRayaAntes) xml = marcarKeepNext(xml, id);
      }

      if (que === 'ninguna') continue;
      // De acá para abajo, SOLO la imagen — el texto (si correspondía) ya quedó escrito arriba.
      // La PRIMERA imagen que entra al párrafo es la que limpia la raya; la segunda se suma con
      // `conservar` para no borrarla. Si solo va el timbre, entonces es él el que entra primero.
      // `linea.sinRaya` (patrón 5, "Etiqueta:" sola — ver analizarAnexo) fuerza `conservar` desde
      // la PRIMERA imagen: no hay ninguna raya que limpiar, así que nunca se debe borrar nada del
      // párrafo (la etiqueta "FIRMA REPRESENTANTE LEGAL:" tiene que sobrevivir intacta).
      let primera = true;
      let estampoAlgo = false;
      // «Firmar en Word» (botón del modal, 2026-11-05): firma y timbre FLOTANTES sobre la raya, sin
      // borrarla ni mover texto — el .docx queda con las mismas hojas que el original y el PDF lo
      // saca el equipo desde Word (LibreOffice no pagina igual que Word, ver docs/memoria/anexos.md).
      if (firmarEnWord) {
        if (firma && (que === 'ambas' || que === 'firma')) {
          xml = await insertarImagenEnParrafo(zip, xml, linea.paraId, firma.buffer, firma.extension, { etiqueta: 'firma', alineacion, sobreLaRaya: true });
        }
        if (timbre && (que === 'ambas' || que === 'timbre')) {
          xml = await insertarImagenEnParrafo(zip, xml, linea.paraId, timbre.buffer, timbre.extension,
            { etiqueta: 'timbre', anchoCm: 2.8, sobreLaRaya: true, alineacion: que === 'ambas' ? 'derecha' : alineacion });
        }
        continue;
      }
      if (firma && (que === 'ambas' || que === 'firma')) {
        // linea.saltoAntesDeFirma: SOLO la raya-borde-de-celda lo pide (leyenda larga que envuelve
        // 2+ líneas visuales) — ver el comentario en insertarImagenEnParrafo. El sinRaya "clásico"
        // (patrón 5, leyenda corta de una línea) no lo activa, mismo comportamiento de siempre.
        xml = await insertarImagenEnParrafo(zip, xml, linea.paraId, firma.buffer, firma.extension, {
          etiqueta: 'firma', alineacion, conservar: !!linea.sinRaya,
          saltoAntesDeImagen: !!linea.saltoAntesDeFirma,
          // Misma condición que saltoAntesDeFirma (raya-borde-de-celda): ahí, y SOLO ahí, la
          // línea es un borde real que el contenido en línea nunca puede superar — se necesita
          // flotante para que la firma quede visualmente arriba de verdad.
          flotarSobreLinea: !!linea.saltoAntesDeFirma,
        });
        primera = false;
        estampoAlgo = true;
      }
      if (timbre && (que === 'ambas' || que === 'timbre')) {
        xml = await insertarImagenEnParrafo(
          zip, xml, linea.paraId, timbre.buffer, timbre.extension,
          { etiqueta: 'timbre', anchoCm: 2.8, conservar: !primera || !!linea.sinRaya, alineacion },
        );
        estampoAlgo = true;
      }
      // La leyenda y el párrafo donde se estampó la imagen pueden ser DOS párrafos distintos (ver
      // LineaFirma.paraIdLeyenda) — sin esto Word los separa en un salto de página y la leyenda
      // queda sola, como si no se hubiera firmado. Ver marcarKeepNext en anexos-docx.ts.
      if (estampoAlgo) {
        xml = marcarKeepNext(xml, linea.paraId);
        if (linea.paraIdLeyenda) xml = marcarKeepNext(xml, linea.paraIdLeyenda);
        if (linea.paraIdsRayaAntes) for (const id of linea.paraIdsRayaAntes) xml = marcarKeepNext(xml, id);
      }
    }
  }

  // 4) Placeholders "REEMPLAZAR ESTE TEXTO POR LA FIRMA/EL TIMBRE…" (ver
  //    detectarPlaceholdersFirmaSinTexto): no son un dato de texto — se vacían SIEMPRE, sin
  //    pedirle nada al usuario, para que el párrafo quede en blanco y listo para la firma que se
  //    posiciona a mano sobre el PDF (ver anexos-pdf-firma.ts). Se excluye cualquier paraId que ya
  //    sea un lugar de firma del paso 3 (mismo párrafo) — ahí la leyenda es la etiqueta/caption de
  //    la imagen y tiene que sobrevivir, no vaciarse.
  const paraIdsLineaFirma = new Set(analisis.lineasFirma.map(l => l.paraId));
  for (const ph of analisis.placeholdersFirmaSinTexto) {
    if (paraIdsLineaFirma.has(ph.paraId)) continue;
    try {
      xml = reemplazarTextoDeParrafo(xml, ph.paraId, '');
    } catch (error) {
      console.error(`[anexos-rellenar] No se pudo vaciar el placeholder de firma (paraId ${ph.paraId}):`, String(error).slice(0, 200));
    }
  }

  xml = compactarVaciosDeRelleno(xml);
  const integridad = verificarParrafos(xmlCrudo, xml);
  const buffer = await guardarDocx(zip, xml);

  return {
    buffer, completados, respondidos, integridad, avisos,
    totalesEscritos: [...totalesPie, ...totalesMontoUnico],
    firmaRequerida: analisis.lineasFirma.length > 0,
  };
}

/**
 * Solo determina si el documento pide firma en algún lugar (`analisis.lineasFirma`), sin correr
 * el resto del pipeline (match de campos, motor IA) — se usa en /api/anexos/generar-firmado para
 * bloquear la generación cuando la firma es obligatoria y no se colocó ninguna, sin pagar el
 * costo de un análisis completo (que además llama al motor IA). Misma normalización de XML que
 * analizarAnexoParaUI/generarAnexoFinal, así que ve exactamente los mismos lugares de firma.
 */
export async function documentoRequiereFirma(bufferOriginal: Buffer): Promise<{ requiereFirma: boolean; xmlNormalizado: string }> {
  const { xml: xmlCrudoSinNormalizar } = await abrirDocx(bufferOriginal);
  const xmlSinCamposLegados = sustituirCamposFormularioLegado(eliminarRespaldoVmlDuplicado(xmlCrudoSinNormalizar));
  const { xml: xmlConIds } = normalizarParaIds(xmlSinCamposLegados);
  const xmlNormalizado = unificarRunsDeMarcadores(xmlConIds);
  const analisis = analizarAnexo(xmlNormalizado, { postulaComoUTP: false });
  return { requiereFirma: analisis.lineasFirma.length > 0, xmlNormalizado };
}
