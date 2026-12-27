// app/lib/anexos-detectar.ts
// Frente E.1 — detección de campos a rellenar en un anexo real, sin conocimiento previo del
// documento. Probado contra 4 anexos reales de 4 organismos (Chile Chico, Lo Barnechea, y 2
// más) — ver docs/archivo/BITACORA-CAMBIOS-VIABILIDAD.md para el detalle de cada hallazgo.
import { listarParrafos, listarBlancosInline, parrafoEstaVacio, decodificarXml, textoDeRuns, iterarTablas, type Parrafo, absorbeAntesDelBlanco } from '@/app/lib/anexos-docx';
import { RE_ENCABEZADO_FORMULARIO, detectarFormularios } from '@/app/lib/anexos-dividir';
import { esCandidatoDePrecioUnitario } from '@/app/lib/anexos-precios-columnas';
import { rolesPieApilado, type RolPieApilado } from '@/app/lib/anexos-monto-oferta';

// Vocabulario de ROL cercano a una etiqueta duplicada ("<contexto> — <campo>", ver
// desambiguarDuplicados más abajo) — dice A QUIÉN describe un duplicado (representante legal,
// bloque bancario, la misma persona de la ficha bajo otro título, o un tercero ajeno). Vivía en
// el diccionario (anexos-diccionario.ts, borrado — el motor 100% IA ya no lo necesita para
// decidir VALORES), pero esto es detección ESTRUCTURAL: sigue haciendo falta para saber qué
// CONTEXTO mostrarle al motor de IA cuando el mismo texto corto se repite en bloques distintos.
// Mismo patrón que RE_RAYAS en anexos-docx.ts (guiones bajos, puntos ASCII, o el carácter elipsis
// "…" repetido) — usado acá para reconocer "este párrafo YA trae su propio blanco inline" en
// varios puntos de este archivo. BUG REAL (3713-7-LE26): cuando solo se miraba "_{4,}", un párrafo
// como "Garantía ………………… meses" (relleno con elipsis, no guiones) no se reconocía como que ya
// traía su propio blanco — Patrón 1 lo tomaba entero como ETIQUETA de un campo, apuntando al
// párrafo SIGUIENTE (puro espaciado) como si ahí fuera el valor, en vez de a los puntos DENTRO de
// esta misma línea (que ahora sí cubre el patrón 2, inline).
const RE_TIENE_BLANCO_PROPIO = /_{4,}|\.{6,}|…{2,}|(?<![\p{L}\p{N}])X{3,}(?![\p{L}\p{N}])/u;

const RE_SOLO_MARCADORES = /^\s*(?:<[^<>]{2,}>[\s,;.\-–/]*)+$/;

// ── Diagnóstico de exclusiones silenciosas ────────────────────────────────────────────────
// Varias reglas heurísticas de este archivo (ancho de columna, "este blanco antecede un bloque
// no rellenable", etc.) descartan candidatos SIN dejar rastro — auditoría 12-ago-2026: cuando una
// de ellas dispara mal contra un organismo nuevo, el síntoma en pantalla es "faltó una casilla"
// sin ninguna pista de CUÁL regla la comió, y el único diagnóstico posible era reproducir en
// local con breakpoints. `console.debug` (no `warn`/`error`: esto no es un error, es información)
// solo en los puntos donde una regla EXCLUYE algo que de otro modo hubiera sido candidato — nunca
// en el camino feliz, así que el volumen es bajo (unas pocas líneas por documento, no por
// párrafo) y queda visible en los logs de producción (VPS) sin tener que reproducir nada.
function logExclusion(regla: string, detalle: string): void {
  console.debug(`[anexos-detectar] excluido por "${regla}": ${detalle}`);
}

// BUG REAL (27-ago-2026, 611669-17-LE26, ANEXO N°1-A): el encabezado "ANTECEDENTE(S)
// REPRESENTANTE(S) DE LA PERSONA JURIDICA" no dice "representante LEGAL" — dice solo
// "representante(s)". El patrón exigía la palabra "legal" pegada, así que este encabezado NO
// contaba como contexto de representante y contextoDeRolCercano() seguía buscando más atrás,
// hasta encontrar (falso positivo, ver CONTEXTO_TERCERO_AJENO) el encabezado de la tabla de
// participantes UTP varias filas antes — "NOMBRE COMPLETO" del representante terminó prefijado
// con el título de una tabla ajena, sin ningún campo que lo reconociera.
const CONTEXTO_REPRESENTANTE = /(representante(?:s)?\s*(?:\(s\))?\s+legal|rep\.?\s*legal|representante(?:s)?\s*(?:\(s\))?\s+de\s+la\s+persona\s+jur[ií]dica)/i;
const CONTEXTO_BANCARIO = /(banco|cuenta\s+(bancaria|corriente|vista)|entidad\s+bancaria|titular)/i;
const CONTEXTO_MISMA_PERSONA = /(encargado|contacto|administrador(\s+de\s+contrato)?|coordinador|responsable|ejecutivo|apoderado|coordinaci[óo]n|coordinador[ao])/i;
const CONTEXTO_TERCERO_AJENO = /(u\.?t\.?p\.?|uni[óo]n\s+temporal|integrante|socio|accionista|mandante|contraparte|inspector|i\.?t\.?o\.?|participante|capacitaci[óo]n|asistente|testigo|notario|proveedor\s+asociado|subcontrat)/i;

// De quién es una firma/fecha cuando la leyenda o el párrafo cercano lo dice: usado tanto para
// decidir si estampamos la imagen de la firma (más abajo) como para excluir una FECHA que en
// realidad le pertenece al evaluador (ver precedeFirmaContraparte). El lado NEGATIVO
// (CONTRAPARTE) es tan necesario como el positivo: hay leyendas que nombran a los dos a la vez
// ("FIRMA Y TIMBRE REPRESENTANTE LEGAL   FIRMA Y TIMBRE EVALUADOR" en el mismo párrafo) — ahí no
// se adivina, se trata como contraparte para no arriesgar estampar donde no corresponde.
const RE_FIRMA_NUESTRA = /(oferente|proponente|proveedor|contratista|representante\s+legal|rep\.?\s*legal|persona\s+natural)/i;
// Ojo: NO se puede meter acá "uso exclusivo" — "Para uso exclusivo Proveedor Adjudicado" es
// NUESTRO bloque (caso real 4291-38-LP26, cubierto por un test).
const RE_FIRMA_CONTRAPARTE = /(evaluador|entidad\s+licitante|comisi[óo]n\s+evaluadora|ministro\s+de\s+fe|mandante|inspector)/i;

// ── Patrón 1: etiqueta corta + párrafo vacío inmediatamente después ───────────────────────
// (celda de tabla de 2 columnas: "Razón social" | <celda vacía>). Es RUIDOSO a propósito: no
// distingue un título corto ("ANEXO N°1") de un campo real ("RUT") — esa distinción la hace
// después el diccionario (anexos-diccionario.ts): si la etiqueta no cruza con ningún campo
// conocido, no se autocompleta nada, como mucho queda disponible para que un humano la vea.
export interface CandidatoCelda {
  etiqueta: string; paraId: string; indice: number;
  cantidadFila?: number; // cantidad que trae impresa la fila de la tabla (ver anotarCantidadDeFila)
  // «Etiqueta:» sola en una celda de formulario («Tipo de Tributación:»): si no se puede llenar queda
  // como casilla pendiente, en vez de descartarse como cualquier «Título:» suelto (patrón 5).
  campoEnCelda?: boolean;
  // Campo de la ficha resuelto DE FORMA DETERMINISTA por la estructura del documento, sin pasar
  // por la IA — hoy solo lo pone asignarCamposDeBloqueFirma (ver más abajo): un "RUT:" / "NOMBRE:"
  // pegado bajo "FIRMA REPRESENTANTE LEGAL:" es, sin ninguna ambigüedad, el dato de esa persona.
  campoFijo?: string;
  // La celda se muestra para que la llene un humano, pero NUNCA se autocompleta sola. Se usa para
  // las filas en blanco de una tabla que se llena entera (ver detectarCandidatosTabla) y para las
  // secciones de oferente que no nos corresponden (ver analizarAnexo).
  soloManual?: boolean;
  // true si el párrafo YA tiene texto (un prefijo de moneda como "$", o "Etiqueta:") y el valor va
  // PEGADO al final — se escribe con rellenarFinDeParrafo, nunca con rellenarCeldaVacia (que exige
  // la celda vacía y revienta si encuentra texto). Ver detectarCeldaPrefijoMoneda más abajo.
  dosPuntos?: boolean;
  // true si el "valor" reemplaza TODO el texto de este mismo párrafo, en vez de escribirse en una
  // celda vacía al lado o al final de la etiqueta — ver detectarPlaceholdersReemplazar y
  // reemplazarTextoDeParrafo (anexos-docx.ts). `paraId`/`indice` apuntan al PROPIO párrafo de la
  // etiqueta (no hay celda vecina): "REEMPLAZAR ESTE TEXTO POR EL NOMBRE Y RUT DEL REPRESENTANTE
  // LEGAL" es a la vez la etiqueta Y el blanco a llenar.
  reemplazarTexto?: boolean;
  // Rótulo de neto / IVA / total apilado con otros en UNA celda (ver detectarPieApiladoEnCelda):
  // el monto lo pone el costeo al final de la línea, nunca el diccionario ni la IA.
  pieApilado?: RolPieApilado;
}

// Celda de tabla cuyo ÚNICO contenido es un prefijo de moneda ("$", "US$", "CLP$") — el número va
// PEGADO después, en el mismo párrafo. BUG REAL (3713-7-LE26, tabla de "PRODUCTO/CANTIDAD/VALOR
// UNITARIO/VALOR TOTAL"): la celda de VALOR UNITARIO trae "$" ya escrito, así que `vacio` daba
// false (textoCelda !== '') y la celda entera desaparecía — ni se autocompletaba ni quedaba
// pendiente para rellenar a mano, el usuario no tenía CÓMO escribir el precio unitario. El mismo
// prefijo ya se resolvía para las filas de TOTALES (IVA, VALOR TOTAL — ver anexos-totales-seccion.ts,
// que usa `ultimoParaId` con el mismo criterio), pero nunca para las filas de PRODUCTO individuales.
const RE_PREFIJO_MONEDA = /^(?:US\$|CLP\$|\$)$/;

// Versión CRUDA (sin desambiguarDuplicados) — la necesita el clasificador por IA
// (anexos-clasificar-ia.ts): ese módulo reemplaza el heurístico "prefijo con el candidato
// anterior en la lista" por contexto real (fila/columna de tabla, párrafos previos), así que
// necesita la etiqueta TAL CUAL la vio el patrón 1, no ya mezclada con un vecino. El camino
// viejo (determinista) sigue usando `detectarCandidatosCelda` (con desambiguación) sin cambios.
//
// `indicesVacioSinCampo` (ver parrafosQueNuncaSonCampoEnTabla): párrafos vacíos que son puro
// RELLENO dentro de la MISMA celda que una etiqueta — un salto de línea extra que Word deja
// dentro de la celda de la etiqueta, no la celda de valor de al lado. BUG REAL (1227338-6-LE26,
// "IDENTIFICACIÓN DEL PROPONENTE"/"…DEL REPRESENTANTE LEGAL"): la celda de "NOMBRE O RAZÓN
// SOCIAL" trae DOS párrafos —el texto y uno vacío de relleno— antes de llegar a la celda de valor
// real (una tabla de 2 columnas [etiqueta][valor], SIN encabezado, que cubre justamente este
// patrón). Sin este ajuste, `actual`/`siguiente` (mirando solo i, i+1) tomaba ese relleno por el
// valor: la etiqueta apuntaba a un párrafo DENTRO de su propia celda —nunca la celda de al
// lado— y el campo quedaba sin ninguna casilla donde escribir, en TODO el bloque de
// identificación (razón social, RUT, domicilio, representante legal completo). Saltando los
// párrafos de puro relleno se llega al primer vacío de verdad, que es la celda de valor.
const LARGO_MAX_ETIQUETA = 60;
// Ver el comentario dentro de detectarCandidatosCeldaCrudos: dentro de una celda de tabla el largo
// deja de ser evidencia de "texto corrido". El tope sigue existiendo (una celda puede traer un
// párrafo legal de verdad), pero calibrado a la etiqueta más larga vista en el corpus real, no a
// la longitud típica de un rótulo corto.
const LARGO_MAX_ETIQUETA_EN_CELDA = 120;
// Cuántos párrafos vacíos de espaciado se toleran entre la etiqueta y una raya real más abajo antes
// de decidir que patrón 1 NO debe ofrecer el hueco intermedio como candidato — ver el comentario de
// más abajo (BUG REAL, FORMATOS_ADMINISTRATIVOS.docx). 2 alcanza para el patrón real visto (un solo
// párrafo vacío de por medio) con algo de margen, sin arriesgarse a mirar tan lejos que confunda la
// raya de OTRO campo, dos o tres etiquetas más abajo, con la de este.
const LOOKAHEAD_RAYA_TRAS_ETIQUETA = 2;

export function detectarCandidatosCeldaCrudos(
  parrafos: Parrafo[], indicesVacioSinCampo: Set<number> = new Set(), indicesEnCelda: Set<number> = new Set(),
): CandidatoCelda[] {
  const out: CandidatoCelda[] = [];
  for (let i = 0; i < parrafos.length - 1; i++) {
    const actual = parrafos[i];
    let j = i + 1;
    while (j < parrafos.length && parrafos[j].vacio && indicesVacioSinCampo.has(parrafos[j].indice)) j++;
    const siguiente = parrafos[j];
    // Un párrafo CENTRADO seguido de blanco es un encabezado/título de sección (Word centra
    // títulos, nunca etiquetas de campo — esas siempre van alineadas a la izquierda para calzar
    // con su blanco al lado o abajo). Caso real: "IDENTIFICACION DEL OFERENTE" como título de
    // página, centrado y en negrita, antes de la tabla real de identificación — textualmente casi
    // idéntico a la etiqueta real de una fila de esa misma tabla ("IDENTIFICACIÓN DEL OFERENTE"),
    // así que ni el diccionario ni un clasificador de IA por texto puro pueden distinguirlos de
    // forma confiable — pero la alineación SÍ los distingue, sin ambigüedad y sin costo de IA.
    //
    // Ese heurístico NO aplica dentro de una celda de tabla (`indicesEnCelda`, ver
    // indicesDentroDeCelda). BUG REAL (4999-8-LE26, "ANEXO N°1 FORMULARIO DATOS DEL OFERENTE"):
    // una tabla [etiqueta][valor] de 2 columnas SIN encabezado, con la CELDA (no el texto) centrada
    // por estilo del organismo — Nombre/RUT/Representante/Dirección/Ciudad/Teléfono/Correo, las 10
    // filas quedaron con 0 candidatos: ni auto ni pendiente, invisibles por completo en pantalla.
    // Un título de página nunca vive DENTRO de un `<w:tc>` (va antes de que empiece la tabla); una
    // etiqueta de fila sí — es la señal real que distingue los dos casos, no el centrado en sí.
    // El tope de largo es un proxy de "esto es texto corrido (una declaración jurada), no la
    // etiqueta de un campo". Fuera de una tabla es la única señal que hay, y se mantiene en 60.
    // Dentro de una celda NO: ahí la estructura de la fila ([etiqueta][celda vacía de al lado]) ya
    // dice que es una etiqueta, y el largo pasa a ser solo cuánto se explayó el organismo.
    // BUG REAL (2495-17-B226, FORMULARIO ADMI-1): la fila "Identificación completa de documento en
    // que consta personería:" (62 caracteres, dos más que el tope) se caía acá y quedaba con CERO
    // candidatos — ni automática ni pendiente. En pantalla la celda salía vacía y sin ninguna caja
    // donde escribir, así que el usuario tampoco podía llenarla a mano: el dato solo se puede
    // resolver mirando la escritura pública, nunca lo va a saber el motor, y era justamente el que
    // no tenía forma de entrar. Es el mismo criterio que ya rige acá para el centrado (ver
    // 4999-8-LE26 arriba): dentro de un <w:tc> mandan las filas, no la tipografía.
    const topeLargoEtiqueta = indicesEnCelda.has(actual.indice) ? LARGO_MAX_ETIQUETA_EN_CELDA : LARGO_MAX_ETIQUETA;
    if (!actual.texto || actual.texto.length > topeLargoEtiqueta || (actual.centrado && !indicesEnCelda.has(actual.indice)) || !siguiente || !siguiente.vacio) continue;
    // Una etiqueta DENTRO de una celda no se empareja con un vacío FUERA de su tabla (2483-265-LE26, «RUT N°» al
    // final de la tabla de cabecera: el RUT caía en el párrafo vacío de debajo, lejos de su celda).
    if (indicesEnCelda.has(actual.indice) && !indicesEnCelda.has(siguiente.indice)) continue;

    // La LEYENDA de una línea de firma ("Firma del Oferente o Represente Legal.", el párrafo justo
    // debajo de la raya) no es la etiqueta de un campo — el párrafo vacío que le sigue es puro
    // espaciado hasta el siguiente bloque. BUG REAL (4291-38-LP26, visto al exportar el .docx
    // generado a PDF): como la etiqueta menciona "firma", analizarAnexo la mandaba a lineasFirma y
    // estampaba la imagen de la firma en ese espaciado — quedaban DOS firmas seguidas, una sobre la
    // leyenda y otra debajo.
    if (i > 0 && esRayaLarga(parrafos[i - 1].texto) && RE_LEYENDA_FIRMA.test(actual.texto)) continue;

    // Caption breve bajo una firma doble ("(OFERENTE)", junto a su par "(EVALUADOR)" al otro
    // lado del mismo bloque) que solo indica DE QUIÉN es la columna de arriba — nunca pide un
    // dato. BUG REAL (1057480-41-LP26, anexos 7 y 8): "(OFERENTE)" seguido de un párrafo vacío
    // (puro espaciado antes de la línea de Fecha) calzaba con este patrón 1 y la IA, corrida tras
    // corrida, a veces le escribía la razón social ahí — texto suelto en medio del bloque de firma.
    //
    // BUG REAL EN EL OTRO SENTIDO (2-sep-2026, FORMATO N°2 de Chimbarongo, reportado con captura:
    // "cuando diga OFERENTE es la empresa"): la regla descartaba la palabra en CUALQUIER parte del
    // documento, y ese formato abre con una tabla de identificación cuyas cuatro filas son
    // "LICITACIÓN / ID / OFERENTE / RUT". Las otras tres se llenaban y la del oferente ni siquiera
    // aparecía como casilla — la razón social no tenía dónde escribirse.
    //
    // Lo que distingue al caption del campo NO es la palabra, es dónde está: el caption viene
    // ENTRE PARÉNTESIS (que es como se vio siempre en los pies de firma reales) o cuelga de una
    // raya / leyenda de firma. Un "OFERENTE" pelado en medio de una tabla es la etiqueta de un
    // campo, y el diccionario ya sabe que apunta a la razón social.
    const anterior = i > 0 ? parrafos[i - 1] : null;
    const cuelgaDeUnaFirma = !!anterior && (esRayaLarga(anterior.texto) || RE_LEYENDA_FIRMA.test(anterior.texto));
    if (RE_ROL_DE_LA_CONTRAPARTE.test(actual.texto)) continue;
    if (RE_CAPTION_ROL_FIRMA.test(actual.texto) && (RE_CAPTION_ENTRE_PARENTESIS.test(actual.texto) || cuelgaDeUnaFirma)) continue;

    // Una PALABRA SUELTA terminada en punto, o cualquier texto terminado en coma, es el final de
    // una frase — no una etiqueta. Caso real medido (1058086-43-LP26): el párrafo "SANTIAGO." —la
    // ciudad de una línea de fecha, cuyo resto quedó en el párrafo de al lado— seguido de un vacío
    // de espaciado, se ofreció como campo y terminó rellenado con la región de la empresa en medio
    // del pie del anexo.
    // El punto solo descarta si el párrafo es UNA sola palabra, porque en una etiqueta de varias el
    // punto final casi siempre es una abreviatura: "INICIO ACTIV." es un campo real (4291-38-LP26)
    // y descartarlo dejaba esa casilla sin ninguna forma de llenarse.
    //
    // BUG REAL (4928-14-LP26, Carabineros de Chile): "R.U.T." como etiqueta SUELTA de una tabla
    // [Nombre|RUT|Firma] caía en esta misma regla — "sin espacios" también describe una sigla
    // (R-punto-U-punto-T-punto), no solo "SANTIAGO." La diferencia real es CUÁNTOS puntos trae: una
    // frase que termina en punto tiene UNO solo (el punto final); una sigla como "R.U.T."/"I.V.A."
    // trae uno POR CADA LETRA. Exigir un único punto total deja pasar la sigla y sigue rechazando
    // "SANTIAGO." — y de paso, sin esa casilla capturada, el párrafo vacío que le seguía quedaba
    // libre para que detectarLineasFirma (Caso C) lo tomara como el hueco de la firma de LA FILA
    // DE ABAJO: la imagen terminaba estampada en la celda de "R.U.T.", no en la de "Firma".
    // EXCEPCIÓN REAL a la regla de arriba: "Yo," sola en su propio párrafo/celda SÍ es una
    // etiqueta — es la fórmula notarial partida en dos ("Yo," | <nombre> en la celda de al lado),
    // no el final de una frase. BUG REAL (1-sep-2026, FORMATO N°2 DECLARACIÓN SIMPLE DE
    // ACEPTACIÓN DE BASES, 4328-32-LP26, reportado por el usuario con captura: "aquí dice yo y lo
    // dejas vacío... debería ir el nombre del representante legal"): en una tabla
    // [Yo,][ ][C.I. N°][RUT], la coma final descartaba "Yo," ANTES de llegar al diccionario (que
    // ya la reconoce, ver `/(?:^|\s)yo$/` bajo `representante_nombre` — la misma regla que ya
    // resolvía el caso inline "En Arica, Yo:"), así que la casilla del nombre quedaba invisible —
    // ni completada ni ofrecida como pendiente — mientras la de al lado (C.I. N°) sí se llenaba.
    const esYoSolo = /^yo[,:]?$/i.test(actual.texto.trim());
    if (!esYoSolo && (/,$/.test(actual.texto)
      || (/\.$/.test(actual.texto) && !/\s/.test(actual.texto.trim()) && (actual.texto.match(/\./g)?.length ?? 0) === 1))) continue;

    // Un párrafo que YA trae su propio blanco ("Antofagasta,________________") tampoco es la
    // etiqueta de otro campo: ese blanco lo cubre el patrón 2 (inline), y el párrafo vacío
    // siguiente es de nuevo espaciado. Sin esto se pedía el mismo dato dos veces —y, por la
    // desambiguación de duplicados, con el prefijo "Firma del Oferente…" pegado adelante.
    if (RE_TIENE_BLANCO_PROPIO.test(actual.texto)) continue;
    // Igual si el párrafo es solo marcadores («<Ciudad>, <día/mes/año>», 1274285-66-L126): se llenan ahí mismo; con el vacío de
    // abajo como casilla, la fecha y el nombre salían dos veces en el cierre.
    if (!indicesEnCelda.has(actual.indice) && RE_SOLO_MARCADORES.test(actual.texto)) continue;

    // MISMA pregunta que la guarda de arriba, pero cuando la etiqueta y su blanco NO comparten
    // párrafo: "NOMBRE COMPLETO DEL OFERENTE:" / <párrafo vacío, puro espaciado> / "______" en TRES
    // párrafos separados (BUG REAL, FORMATOS_ADMINISTRATIVOS.docx, 15-sep-2026, reportado por el
    // usuario con captura: "me duplica las cosas"). `siguiente` (el vacío inmediato) es aquí solo
    // espaciado visual, no la celda de valor — la raya un párrafo más abajo es el blanco REAL, y el
    // patrón 2 (inline) ya la cubre vía rotuloArribaDelBlanco. Sin esta guarda, patrón 1 ofrecía
    // TAMBIÉN el párrafo vacío como candidato para el MISMO dato: dos casillas independientes que el
    // motor de relleno resuelve cada una por su cuenta, así que el valor terminaba escrito dos veces
    // (o, cuando una de las dos resoluciones fallaba, una casilla llena y la otra pendiente al lado
    // — ambos síntomas reportados en la misma captura).
    // Ventana corta (unos pocos párrafos vacíos de espaciado, nunca más): más allá de eso ya no es
    // razonable asumir que una raya lejana sea EL blanco de esta etiqueta en particular.
    let k = j + 1;
    while (k < parrafos.length && parrafos[k].vacio && k - j <= LOOKAHEAD_RAYA_TRAS_ETIQUETA) k++;
    if (k < parrafos.length && k - j <= LOOKAHEAD_RAYA_TRAS_ETIQUETA + 1 && esRayaLarga(parrafos[k].texto)) continue;

    // "Fecha:" (a la izquierda) / <párrafo vacío CENTRADO> / "_____ Firma" (1414396-26-LP26, ANEXO
    // N°5, 27-oct-2026): el vacío centrado es el aire antes de la firma, no la casilla — la fecha
    // salía centrada encima de la raya. Un rótulo con dos puntos y un vacío de OTRA alineación se
    // deja al patrón 5 (detectarCamposConDosPuntos), que escribe en la misma línea: "Fecha: 28 de…".
    if (siguiente.centrado && !actual.centrado && RE_TERMINA_ETIQUETA.test(actual.texto.trim())
      && !indicesEnCelda.has(siguiente.indice)) continue;

    // Rótulo de celda partido en dos párrafos («Razón social o nombre persona» ⏎ «natural», «… legal (si» ⏎ «procede)»): solo llegaba la
    // cola y la razón social quedaba en blanco (1274285-66-L126). Una cola en minúscula se une a lo de arriba, dentro de la misma tabla.
    const esCola = anterior && !anterior.vacio && indicesEnCelda.has(actual.indice) && indicesEnCelda.has(anterior.indice) && /^[a-záéíóúñ]/.test(actual.texto);
    out.push({ etiqueta: esCola ? `${anterior.texto} ${actual.texto}` : actual.texto, paraId: siguiente.paraId, indice: siguiente.indice });
  }
  return out;
}

export function detectarCandidatosCelda(
  parrafos: Parrafo[], indicesVacioSinCampo: Set<number> = new Set(), indicesEnCelda: Set<number> = new Set(),
): CandidatoCelda[] {
  return desambiguarDuplicados(detectarCandidatosCeldaCrudos(parrafos, indicesVacioSinCampo, indicesEnCelda), parrafos);
}

// PATRÓN "REEMPLAZAR ESTE TEXTO POR X": el propio párrafo ES el blanco, no una etiqueta con una
// celda vacía al lado. BUG REAL (1-sep-2026, FORMATO N°2 DECLARACIÓN SIMPLE, 4328-32-LP26,
// reportado por el usuario con captura y con el reclamo directo "aún sigue así, ¿lo reparaste o
// no?"): "REEMPLAZAR ESTE TEXTO POR EL NOMBRE Y RUT DEL REPRESENTANTE LEGAL" vive SOLA en su
// propia fila de tabla, sin ninguna celda vecina — el patrón 1 exige un párrafo vacío
// INMEDIATAMENTE después, así que esto nunca llegaba a ser candidato: ni completado, ni siquiera
// ofrecido como pendiente.
//
// "REEMPLAZAR ESTE TEXTO POR LA FIRMA…" es la MISMA fórmula pero para la imagen de la firma —
// esa ya la resuelve detectarLineasFirma con su propio mecanismo (una imagen, no texto), así que
// se excluye acá para no ofrecer una casilla de texto encima de donde tiene que ir la firma.
//
// BUG REAL (2-sep-2026, reportado con captura): excluirla acá bastaba para no ofrecerla como
// casilla de texto, pero el párrafo no queda cubierto por NINGÚN otro mecanismo tampoco —
// detectarLineasFirma solo lo reconoce como "lugar de firma" cuando hay un párrafo vacío
// inmediatamente antes (Caso C); sin eso (el caso más común: el placeholder vive solo, pegado a
// lo anterior) la instrucción "REEMPLAZAR ESTE TEXTO POR LA FIRMA DEL REPRESENTANTE LEGAL" queda
// tal cual, visible para siempre en el documento final — el usuario la ve detrás/al lado de la
// firma que estampa a mano. Ver detectarPlaceholdersFirmaSinTexto: se vacía SIEMPRE al generar,
// exista o no un lugar de firma detectado ahí, para que quede en blanco listo para la imagen.
const RE_PLACEHOLDER_REEMPLAZAR = /^reemplazar\s+este\s+texto\s+por\s+(.+?)[.:]?$/i;
const RE_PLACEHOLDER_ES_FIRMA = /\bf[ir]{2}ma\b|\btimbre\b/i;

export function detectarPlaceholdersReemplazar(parrafos: Parrafo[]): CandidatoCelda[] {
  const out: CandidatoCelda[] = [];
  for (const p of parrafos) {
    if (!p.texto) continue;
    const m = RE_PLACEHOLDER_REEMPLAZAR.exec(p.texto.trim());
    if (!m) continue;
    const descripcion = m[1].trim();
    if (RE_PLACEHOLDER_ES_FIRMA.test(descripcion)) continue;
    out.push({ etiqueta: descripcion, paraId: p.paraId, indice: p.indice, reemplazarTexto: true });
  }
  return out;
}

// El otro lado de la exclusión de arriba: los párrafos "REEMPLAZAR ESTE TEXTO POR LA FIRMA/EL
// TIMBRE…" no se ofrecen como campo de texto, pero tampoco pueden sobrevivir intactos en el
// documento final — se vacían solos al generar (ver generarAnexoFinal), sin pedirle nada al
// usuario, igual que cualquier otro placeholder de instrucción.
export function detectarPlaceholdersFirmaSinTexto(parrafos: Parrafo[]): { paraId: string; indice: number }[] {
  const out: { paraId: string; indice: number }[] = [];
  for (const p of parrafos) {
    if (!p.texto) continue;
    const m = RE_PLACEHOLDER_REEMPLAZAR.exec(p.texto.trim());
    if (!m) continue;
    if (!RE_PLACEHOLDER_ES_FIRMA.test(m[1].trim())) continue;
    out.push({ paraId: p.paraId, indice: p.indice });
  }
  return out;
}

// Caso real (1738-18-LE26): una tabla de identificación trae "RUT" DOS veces — una fila para el
// RUT del oferente, otra para el RUT del representante legal. El texto es LITERALMENTE idéntico
// ("RUT") en ambas, así que ni el diccionario ni la IA tienen cómo distinguir cuál es cuál — el
// diccionario asigna el campo `rut` a la primera que ve y la segunda queda sin poder resolverse
// (el campo ya fue "usado"), y la IA recibe dos líneas idénticas sin nada que las diferencie.
//
// Cuando una etiqueta se repite en el documento, se prefija con el ROL más cercano encontrado
// escaneando HACIA ATRÁS en los PÁRRAFOS REALES del documento (representante legal / cuenta
// bancaria / un tercero del que no tenemos datos — mismo vocabulario que usa buscarCampo en
// anexos-diccionario.ts). Reemplaza un heurístico anterior ("prefijar con el candidato
// INMEDIATAMENTE anterior en la lista de candidatos") que fallaba en dos casos reales:
//   1. El "anterior" podía ser ruido de una celda vecina sin relación real (1057472-89-LE26:
//      "Fax —" bloqueaba el correo de la empresa, porque "Fax" no es un rol reconocido y
//      buscarCampo trataba cualquier contexto no reconocido como "tercero desconocido").
//   2. La PRIMERA aparición de una etiqueta duplicada en TODO el documento no tenía ningún
//      "anterior" del cual heredar contexto — el bloque REPRESENTANTE LEGAL completo (Nombre,
//      RUT, Cargo) quedaba vacío por esto, aunque la ficha de empresa SÍ tiene esos datos.
// Escaneando los párrafos reales en vez de la lista de candidatos, "REPRESENTANTE LEGAL:" se
// encuentra sin importar si es la primera vez que aparece "Nombre completo" en el documento.
//
// Compara por texto NORMALIZADO, no literal — caso real encontrado (1058086-43-LP26): "N° de
// Teléfono" (bloque del Administrador de Contrato, sin dos puntos) y "N° de Teléfono:" (bloque
// de la empresa, con dos puntos) son EL MISMO campo con puntuación distinta — comparar el string
// crudo no los reconocía como duplicados, así que ninguno se prefijaba con su contexto, y ambos
// terminaban rellenados con el teléfono de la empresa aunque el primero le pertenece a otra
// persona (de la que no tenemos datos). Normalizar antes de comparar (sin tocar la etiqueta que
// se muestra) hace que este caso SÍ dispare la desambiguación de abajo.
function normalizarParaCompararDuplicados(etiqueta: string): string {
  return etiqueta.trim().toLowerCase().replace(/[:.\s]+$/, '');
}

const RE_CONTEXTO_ROL = new RegExp(
  `(${CONTEXTO_REPRESENTANTE.source})|(${CONTEXTO_BANCARIO.source})|(${CONTEXTO_MISMA_PERSONA.source})|(${CONTEXTO_TERCERO_AJENO.source})`, 'i',
);

// Ventana corta a propósito: un rol mencionado muy lejos (ej. en OTRO formulario, muchos párrafos
// atrás) no describe el bloque actual — solo cuenta el más cercano dentro de una distancia corta,
// que es donde realmente viven los encabezados de sección ("REPRESENTANTE LEGAL:",
// "CONTACTO DEL PROPONENTE:") en los documentos reales vistos.
const VENTANA_CONTEXTO_ROL = 15;

// BUG REAL encontrado (1738-18-LE26): la leyenda de firma del ANEXO N°1 ("FIRMA Y TIMBRE
// OFERENTE O REPRESENTANTE LEGAL") menciona "representante legal" — no porque describa de quién
// es un dato, sino porque dice QUIÉN DEBE FIRMAR. Sin excluirla, se tomaba como si fuera el
// encabezado de un bloque de datos: el RUT del OFERENTE (en el ANEXO N°2, bastante más adelante)
// terminaba prefijado con esa leyenda, resolviendo al RUT DEL REPRESENTANTE (dato de otra
// persona) — y de paso, como la etiqueta resultante contenía la palabra "firma", el candidato se
// reclasificaba entero como "acá va la imagen de la firma" (ver esEtiquetaFirma en analizarAnexo),
// así que la firma escaneada habría terminado estampada en la celda del RUT. Una leyenda de firma
// NUNCA describe de quién es un dato de texto — se descarta como fuente de contexto, se sigue
// buscando más atrás.
function esLeyendaDeFirma(texto: string): boolean {
  return /firma/i.test(texto);
}

function contextoDeRolCercano(parrafos: Parrafo[], antesDeIndice: number): string | null {
  let vistos = 0;
  for (let i = antesDeIndice - 1; i >= 0 && vistos < VENTANA_CONTEXTO_ROL; i--) {
    const p = parrafos[i];
    if (!p?.texto) continue;
    vistos++;
    if (esLeyendaDeFirma(p.texto)) continue;
    if (RE_CONTEXTO_ROL.test(p.texto)) return p.texto;
  }
  return null;
}

// BUG REAL (1057480-41-LP26, anexos 6 y 9): ambos cierran con la MISMA raya + "FIRMA Y TIMBRE
// EVALUADOR" seguida, 1-2 párrafos después, de "FECHA DE EVALUACIÓN: ___/___/___" — un blanco
// que vive en SU PROPIO párrafo, sin ninguna raya de firma adentro. La firma ya se excluía
// (esRayaFirmaPropia/esFirmaPropia), pero esa fecha es un candidato inline más: el motor de IA
// solo ve el párrafo donde vive ("FECHA DE EVALUACIÓN: ___/___/___"), sin la leyenda de la firma
// que la precede, y decidía caso a caso — en el anexo 9 la autocompletó con la fecha de HOY como
// si fuera nuestra, en el anexo 6 (mismo párrafo literal) la dejó pendiente. Ambos documentos son
// del HOSPITAL: esa fecha la escribe el evaluador al firmar, nunca el oferente. Ventana CORTA a
// propósito (a diferencia de VENTANA_CONTEXTO_ROL): solo cuenta si la firma de contraparte está
// PEGADA arriba (raya + leyenda + a lo más un espaciador), no en otro bloque lejano del documento.
//
// SEGUNDO BUG REAL, mismo síntoma (anexos 7 y 8 del mismo documento): la leyenda trae los DOS
// bloques en un solo párrafo ("FIRMA Y TIMBRE REPRESENTANTE LEGAL      FIRMA Y TIMBRE EVALUADOR")
// y la fecha que sigue también junta las DOS casillas en una sola línea ("Fecha: __/__/__
// Fecha: __/__/__", oferente a la izquierda, evaluador a la derecha — el mismo orden que la
// leyenda de arriba). Como ambos grupos de blancos viven en el MISMO párrafo, no hay forma de
// decirle al motor "el primero es tuyo, el segundo no" sin adivinar por posición de texto — y de
// hecho probado dos veces seguidas contra el documento real, el resultado varió: una corrida llenó
// el grupo del evaluador COMPLETO con nuestra fecha, la otra lo llenó A MEDIAS (mes y año sí, día
// no, un dato roto peor que uno vacío). Iguales al caso de la firma ("estampar sería adivinar cuál
// es cuál", ver esRayaFirmaPropia): si la leyenda menciona a la contraparte, aunque sea junto con
// la nuestra en el mismo párrafo, ninguna fecha cercana se autocompleta — la escribe un humano
// mirando cuál casilla es cuál.
const VENTANA_FECHA_CONTRAPARTE = 4;

function precedeFirmaContraparte(parrafos: Parrafo[], indiceParrafo: number): boolean {
  let vistos = 0;
  for (let i = indiceParrafo - 1; i >= 0 && vistos < VENTANA_FECHA_CONTRAPARTE; i--) {
    const p = parrafos[i];
    if (!p?.texto) continue;
    vistos++;
    if (RE_FIRMA_CONTRAPARTE.test(p.texto)) return true;
  }
  return false;
}

function desambiguarDuplicados(candidatos: CandidatoCelda[], parrafos: Parrafo[]): CandidatoCelda[] {
  const conteo = new Map<string, number>();
  for (const c of candidatos) {
    const clave = normalizarParaCompararDuplicados(c.etiqueta);
    conteo.set(clave, (conteo.get(clave) ?? 0) + 1);
  }
  return candidatos.map(c => {
    const clave = normalizarParaCompararDuplicados(c.etiqueta);
    if ((conteo.get(clave) ?? 0) < 2) return c;
    // Sin rol reconocido cerca: se deja tal cual — es el caso NORMAL de un dato de empresa
    // pedido de nuevo en otro formulario del mismo documento, no una ambigüedad real.
    const contexto = contextoDeRolCercano(parrafos, c.indice - 1);
    if (!contexto) return c;
    // BUG REAL (1-sep-2026, 2018-27-LP26, FORMATO DE IDENTIFICACIÓN DEL PROPONENTE): el `.slice(0,
    // 160)` recortaba la CADENA COMBINADA de punta a punta, así que cuando `contexto` ya era una
    // ORACIÓN larga (acá, la fila hermana completa: "Nombre o razón social del proponente / Nombre
    // o razón social de los integrantes de la U.T.P.", 96 caracteres — RE_CONTEXTO_ROL matchea
    // "proponente" en cualquier frase, no solo en encabezados cortos como "REPRESENTANTE LEGAL:"),
    // lo que sobrevivía del propio `c.etiqueta` quedaba cortado a la mitad de una palabra ("…de
    // cada "), sin llegar nunca a "integrantes de la U.T.P." — ni el diccionario ni el strip de
    // alternativa UTP (anexos-determinista.ts) podían verla, y la casilla quedaba pendiente aunque
    // el dato SÍ estaba en la ficha. `etiquetaPropia` (anexos-determinista.ts) de todas formas
    // descarta `contexto` entero al resolver — lo único que importa preservar completo es la
    // etiqueta PROPIA de la celda, nunca el contexto que solo se usa para mostrar a qué bloque
    // pertenece un duplicado.
    let contextoAcotado = contexto.length > LARGO_MAX_ETIQUETA ? contexto.slice(0, LARGO_MAX_ETIQUETA) : contexto;
    // El corte a LARGO_MAX_ETIQUETA es a ciegas y puede caer JUSTO dentro de un paréntesis abierto
    // ("...convencional. (si se tratase de"). BUG REAL (1-sep-2026, mismo documento): ese "(" sin
    // su ")" sobrevive pegado a la etiqueta propia de la celda vecina ("Número de teléfono, correo
    // electrónico (e-mail)."), y el fallback de campoDeEtiquetaInequivoca que prueba la CADENA
    // COMPUESTA completa (ver más abajo en resolverDeterminista, capa 1) le pasa esto entero a
    // normalizarEtiqueta — que borra "TODO lo que hay entre paréntesis" con un regex no-greedy que
    // igual cruza hasta el PRIMER ")" que encuentre, sin importar cuán lejos esté. Como el único
    // ")" que queda es el de "(e-mail)" de la otra celda, se borra la etiqueta de teléfono/correo
    // ENTERA y queda solo "Nombre representante legal o convencional" — que sí calza con el
    // diccionario y llena la casilla de teléfono con el NOMBRE del representante. Cortar el
    // paréntesis sin cerrar (retroceder hasta antes del último "(" desparejado) evita que el corte
    // ciego alguna vez deje basura capaz de fusionarse con el paréntesis de OTRA celda.
    const abiertos = (contextoAcotado.match(/\(/g) || []).length;
    const cerrados = (contextoAcotado.match(/\)/g) || []).length;
    if (abiertos > cerrados) contextoAcotado = contextoAcotado.slice(0, contextoAcotado.lastIndexOf('(')).trimEnd();
    return { ...c, etiqueta: `${contextoAcotado} — ${c.etiqueta}` };
  });
}

// ── Patrón 1b: celdas dentro de TABLAS de 3+ columnas (specs, evaluación técnica…) ────────
// El patrón 1 asume una tabla de 2 columnas "Etiqueta | Valor" — el párrafo justo antes de la
// celda vacía ES la etiqueta. En una tabla de más columnas (N° | Especificación | Criterio |
// SI/NO | Observaciones), el párrafo "justo antes" de una celda vacía es apenas OTRA columna de
// la MISMA fila (ej. "CO", el valor de Criterio) — no describe qué hay que escribir ahí. Acá se
// arma la etiqueta con la celda MÁS LARGA de la fila (heurística: la columna de descripción
// siempre es la más larga en una tabla de requisitos) + el nombre de columna, sacado de la
// primera fila de la tabla (encabezado). Caso real: hallado en un Anexo de Evaluación Técnica
// donde el patrón 1 mostraba "CO" como etiqueta cuatro veces sin poder distinguirlas.
//
// Límite conocido y aceptado: usa regex, no un parser XML real — una tabla ANIDADA dentro de
// una celda puede confundir el emparejamiento de <w:tr>/<w:tc>. Bajo riesgo aquí porque solo
// afecta la ETIQUETA mostrada al humano (nunca escribe el valor solo) — el peor caso es una
// etiqueta rara, no un dato incorrecto en el documento.
function offsetsAIndices(xml: string): Map<number, number> {
  const mapa = new Map<number, number>();
  let indice = 0;
  for (const m of xml.matchAll(/<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>[\s\S]*?<\/w:p>/g)) {
    mapa.set(m.index!, indice);
    indice++;
  }
  return mapa;
}

// Párrafos de tabla que Patrón 1 (detectarCandidatosCelda, ciego a filas/columnas) NUNCA debería
// ofrecer como campo — dos motivos distintos, ambos reales (1738-18-LE26):
//
//  1. Relleno decorativo DENTRO de una celda que YA tiene texto (hábito de Word: Enter después de
//     escribir, dejando un párrafo vacío de más en la misma celda) — ej. la celda de encabezado
//     "CANTIDAD" o la celda de etiqueta "LÍNEA 1: LETRERO DE OBRAS". A nivel de CELDA no están
//     vacías, así que Patrón 1b (detectarCandidatosTabla) las ignora correctamente, pero Patrón 1
//     sí ve "texto corto + párrafo vacío después" y ofrece ESE relleno como si fuera un campo real.
//     El párrafo vacío "de más" puede ir ANTES del texto o DESPUÉS (ej. la celda de encabezado
//     "PRECIO" empieza con un párrafo vacío y el texto viene en el segundo) — cualquier párrafo
//     vacío dentro de una celda que en conjunto SÍ tiene texto es relleno, sea cual sea su posición.
//
//  2. Celdas angostas de puro relleno de layout — MISMO umbral que ya usa Patrón 1b
//     (ANCHO_PCT_MINIMO_COLUMNA_REAL, ver detectarCandidatosTabla): una columna partida en 2-3
//     celdas sueltas en las filas de datos, donde la real mide 400+ de 5000 y las decorativas unas
//     pocas decenas. Patrón 1b ya las descarta aunque estén VACÍAS; Patrón 1, que no conoce el
//     ancho de ninguna celda, las ofrecía igual como campo suelto.
//
// A propósito NO se excluye toda celda vacía normal (esa sigue cubierta por Patrón 1, ver "2
// columnas ya las cubre el patrón 1" en detectarCandidatosTabla) — solo estas dos formas de
// relleno, que nunca son un campo real a llenar en ningún caso.
// Todo párrafo que vive DENTRO de algún `<w:tc>` (celda de tabla), sin importar si es la etiqueta
// o el valor. Única señal que distingue de forma confiable "título de página centrado" (nunca
// vive dentro de una celda — va antes de que empiece la tabla) de "etiqueta de fila centrada por
// estilo del organismo" (sí vive dentro de una celda) — ver el comentario de
// detectarCandidatosCeldaCrudos. Mismo patrón de escaneo que parrafosQueNuncaSonCampoEnTabla.
function indicesDentroDeCelda(xml: string): Set<number> {
  const offsetsIndices = offsetsAIndices(xml);
  const dentro = new Set<number>();
  for (const tc of xml.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
    const cuerpoCelda = tc[1];
    const offsetCelda = tc.index! + tc[0].indexOf(cuerpoCelda);
    for (const p of cuerpoCelda.matchAll(/<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>/g)) {
      const indice = offsetsIndices.get(offsetCelda + p.index!);
      if (indice != null) dentro.add(indice);
    }
  }
  return dentro;
}

// Índices de párrafo que son el PRIMER párrafo de una celda de tabla cuyo borde SUPERIOR
// efectivo es visible — la "raya" de firma en algunos anexos no es texto (`_____`) ni un borde de
// PÁRRAFO (`<w:pBdr>`, ver Parrafo.bordeInferior): es el borde de la CELDA misma, casi siempre
// heredado del borde general de la tabla (`<w:tblBorders>`) y visible porque esa celda en
// particular no lo anula. BUG REAL (1426039-8-LE26, 10-ago-2026): "Nombre, RUT y Firma
// Representante Legal" vive en una tabla de 2 celdas por fila — la celda de la izquierda anula
// los 4 bordes (`nil`), la de la leyenda solo anula izquierda/abajo/derecha, así que el borde
// SUPERIOR (heredado de la tabla) queda como la única línea visible, justo arriba del texto.
//
// "Efectivo" = la propia celda manda si declara `<w:tcBorders><w:top>`; si no lo declara, hereda
// el de `<w:tblBorders><w:top>` de SU tabla. "Visible" = cualquier valor de `w:val` que no sea
// "nil"/"none" (los dos que OOXML usa para "sin borde").
function indicesConBordeSuperiorDeCeldaVisible(xml: string): Set<number> {
  const offsetsIndices = offsetsAIndices(xml);
  const out = new Set<number>();
  const esVisible = (val: string | undefined) => !!val && val !== 'nil' && val !== 'none';
  for (const tabla of iterarTablas(xml)) {
    const cuerpoTabla = tabla.cuerpo;
    const offsetTabla = tabla.indexCuerpo;
    const tblBordersMatch = cuerpoTabla.match(/<w:tblBorders>([\s\S]*?)<\/w:tblBorders>/);
    const tblTop = tblBordersMatch?.[1].match(/<w:top\s+[^>]*w:val="([^"]+)"/)?.[1];
    for (const tc of cuerpoTabla.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
      const cuerpoCelda = tc[1];
      const tcBordersMatch = cuerpoCelda.match(/<w:tcBorders>([\s\S]*?)<\/w:tcBorders>/);
      const tcTop = tcBordersMatch?.[1].match(/<w:top\s+[^>]*w:val="([^"]+)"/)?.[1];
      // La celda manda si declara SU PROPIO top (aunque sea para anularlo); si no lo declara,
      // hereda el de la tabla completa.
      const efectivo = tcTop !== undefined ? tcTop : tblTop;
      if (!esVisible(efectivo)) continue;
      const primerParrafo = cuerpoCelda.match(/<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>/);
      if (!primerParrafo) continue;
      const offsetCelda = offsetTabla + tc.index! + tc[0].indexOf(cuerpoCelda);
      const indice = offsetsIndices.get(offsetCelda + primerParrafo.index!);
      if (indice != null) out.add(indice);
    }
  }
  return out;
}

function parrafosQueNuncaSonCampoEnTabla(xml: string): Set<number> {
  const offsetsIndices = offsetsAIndices(xml);
  const excluidos = new Set<number>();
  for (const tc of xml.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
    const cuerpoCelda = tc[1];
    const anchoMatch = tc[0].match(/<w:tcW\s+w:w="(\d+)"\s+w:type="pct"/);
    const anchoPct = anchoMatch ? Number(anchoMatch[1]) : null;
    const angosta = anchoPct != null && anchoPct < ANCHO_PCT_MINIMO_COLUMNA_REAL;

    const parrafosCelda = [...cuerpoCelda.matchAll(/<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>([\s\S]*?)<\/w:p>/g)];
    const offsetCelda = tc.index! + tc[0].indexOf(cuerpoCelda);
    const textoCelda = parrafosCelda.map(p => textoDeRuns(p[1])).join('').trim();

    if (angosta) {
      // Celda decorativa por ancho: NINGUNO de sus párrafos es un campo real, tenga texto o no.
      let huboVacio = false;
      for (const p of parrafosCelda) {
        const indice = offsetsIndices.get(offsetCelda + (p.index ?? 0));
        if (indice != null) excluidos.add(indice);
        if (parrafoEstaVacio(p[1])) huboVacio = true;
      }
      // Solo se registra cuando el corte por ancho se llevó un párrafo VACÍO (el caso que importa:
      // una casilla que nunca se va a ofrecer como candidato) — una celda angosta con texto propio
      // no pierde nada al excluirse, así que loguearla sería ruido sin valor diagnóstico.
      if (huboVacio) {
        logExclusion('columna angosta',
          `celda de ${anchoPct}‰ (umbral ${ANCHO_PCT_MINIMO_COLUMNA_REAL}‰) con un párrafo vacío descartado como candidato — texto de la celda: "${textoCelda.slice(0, 60) || '(vacía)'}"`);
      }
      continue;
    }
    if (parrafosCelda.length < 2 || !textoCelda) continue; // sin relleno "de más" que excluir
    for (const p of parrafosCelda) {
      if (!parrafoEstaVacio(p[1])) continue;
      const indice = offsetsIndices.get(offsetCelda + (p.index ?? 0));
      if (indice != null) excluidos.add(indice);
    }
  }
  for (const tabla of iterarTablas(xml)) {
    const filas = [...tabla.cuerpo.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)];
    const separadoras = columnasSeparadoras(filas.map(f => f[1]));
    if (!separadoras.size) continue;
    for (const f of filas) {
      const celdas = extraerCeldasDeFila(f[1], tabla.indexCuerpo + f.index! + f[0].indexOf(f[1]), offsetsIndices);
      for (const i of separadoras) for (const idx of celdas[i].indicesParrafos) excluidos.add(idx);
    }
  }
  return excluidos;
}

// BUG REAL (2-sep-2026, FORMATO N°6 PROGRAMAS DE INTEGRIDAD, 4328-32-LP26, reportado por el
// usuario con captura: "esa línea no creo que exista en el original"): OOXML exige que una tabla
// SIEMPRE vaya seguida de un párrafo — Word lo inserta solo, vacío, fuera de cualquier `<w:tc>`.
// El Patrón 1 (`detectarCandidatosCeldaCrudos`, ciego a tablas) no lo sabe: ve "párrafo con texto
// → párrafo vacío" en orden lineal y toma como etiqueta lo último que haya en la ÚLTIMA celda de
// la tabla, sin importar que ese párrafo vacío ya no esté DENTRO de ninguna celda. En este caso la
// última celda era un checkbox "☐" (Cumple/No cumple, casillas `<w14:checkbox>` nativas de Word
// que este motor no sabe marcar) y el candidato fantasma terminó con "SÍ" escrito en un párrafo
// que en el documento real está completamente vacío — una línea que el usuario nunca vio en el
// original porque, de hecho, no existe como campo.
//
// `parrafosQueNuncaSonCampoEnTabla` (arriba) ya cubre el relleno DENTRO de una celda; este es el
// mismo problema mirando hacia AFUERA: el primer párrafo después de `</w:tbl>`, si está vacío, es
// SIEMPRE relleno estructural de Word, nunca un campo — sea cual sea el texto que haya adentro de
// la última celda de la tabla.
function primerParrafoTrasTablaSiEstaVacio(xml: string): Set<number> {
  const offsetsIndices = offsetsAIndices(xml);
  const excluidos = new Set<number>();
  for (const m of xml.matchAll(/<\/w:tbl>\s*(<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>([\s\S]*?)<\/w:p>)/g)) {
    if (!parrafoEstaVacio(m[2])) continue; // párrafo real que retoma el cuerpo del documento
    const offsetParrafo = m.index! + m[0].indexOf(m[1]);
    const indice = offsetsIndices.get(offsetParrafo);
    if (indice != null) excluidos.add(indice);
  }
  return excluidos;
}

interface CeldaCruda {
  texto: string; vacio: boolean; paraId: string | null; indiceGlobal: number | null; anchoPct: number | null;
  // Ancho de la celda en SU unidad (pct o dxa) — solo para ubicar columnas (anchosParaAlinear). anchoPct sigue
  // siendo el único que mide «celda decorativa» (su umbral está en pct).
  anchoGeo: number | null; anchoTipo: string | null;
  // Solo en la PRIMERA celda: espacio que la fila deja vacío antes de ella (<w:wBefore>, con <w:gridBefore>), en la misma unidad.
  antesGeo?: number;
  // El paraId del ÚLTIMO párrafo de la celda, SIEMPRE presente (a diferencia de `paraId`, que
  // solo se llena si la celda está vacía) — lo necesita anexos-totales-seccion.ts para poder
  // escribir en celdas que no son técnicamente "vacías" pero traen un prefijo fijo sin blanco
  // propio (ej. una celda cuyo único contenido es "$", el número va pegado después).
  ultimoParaId: string | null;
  // true si `paraId`/`indiceGlobal` apuntan a un párrafo con texto (el prefijo de moneda) — el
  // candidato que salga de acá necesita rellenarFinDeParrafo, no rellenarCeldaVacia.
  dosPuntos?: boolean;
  // Índice GLOBAL de cada párrafo de la celda (mismo `indice` que usa Parrafo/blancosInline) —
  // BUG REAL (3713-7-LE26): una celda con texto propio ("SI ____ NO ____ declaro...", "Plazo de
  // entrega" con relleno de puntos al lado) NUNCA se marcaba `vacio`, así que el patrón de tabla
  // la trataba como texto fijo de solo lectura — el blanco INLINE que trae adentro (ver
  // blancosInline) desaparecía de la réplica aunque el detector sí lo hubiera encontrado. Con
  // estos índices, construirTablaUI (anexos-rellenar.ts) puede cruzar la celda contra
  // analisis.blancosInline y pintar el input donde corresponde, igual que ya hace con un párrafo
  // normal fuera de tabla.
  indicesParrafos: number[];
}

// Umbral de "celda decorativa": encontrado en un anexo real donde una columna de categoría del
// encabezado ("LETRERO INDICADOR DE OBRAS") venía MERGEADA en el encabezado pero partida en 3
// celdas angostas sueltas en cada fila de datos (sin <w:vMerge>, boradesr) — cada una de ~245
// (4.9% del ancho, escala pct de OOXML es 0-5000) contra columnas reales de 550+ (11%+). Sin
// filtrar esto, esas 3 celdas angostas se ofrecían como blancos a rellenar (con la etiqueta de
// columna mal calzada, ver comentario en detectarCandidatosTabla) — nunca son un dato real, son
// puro relleno visual de layout.
const ANCHO_PCT_MINIMO_COLUMNA_REAL = 400;
const RE_COLUMNA_RESPUESTA_CUMPLE = /\bcumple\b|^s[ií]\s*\/\s*no$|^s[ií]$|^no$/i;
const RE_COLUMNA_DEL_ORGANISMO = /puntaje\s+(asignado|obtenido)|uso\s+(exclusivo\s+)?(de\s+la\s+)?comisi[oó]n|para\s+uso\s+(del|de\s+la)\s+(organismo|comisi[oó]n|evaluador)/i;

// Columnas que NOMBRAN la fila (qué producto/servicio es), distintas de las que la describen de
// otra forma (unidad de medida, cantidad, plazo). Se usan para elegir el texto que identifica a la
// fila cuando la tabla trae encabezado — ver detectarCandidatosTabla. Sin tildes a propósito: la
// comparación normaliza antes (DESCRIPCIÓN / DESCRIPCION / Ítem / item son la misma columna).
// Un número de orden («1», «1.1», «A», «2.3.1», «N°4») no nombra la fila.
const RE_SOLO_NUMERO_DE_ORDEN = /^(?:n[°º.]?\s*)?[a-z]?\d{1,3}(?:[.\-]\d{1,3})*[a-z]?[.)]?$|^[a-z][.)]?$/i;
const RE_COLUMNA_DESCRIPTIVA = /\b(producto|productos|descripcion|descripciones|detalle|detalles|item|items|articulo|articulos|servicio|servicios|glosa|partida|partidas|insumo|insumos|material|materiales|especie|especies)\b/;

function sinTildesMinuscula(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Ubica cada celda de una fila en la columna del encabezado que le corresponde por ANCHO REAL
// (w:tcW, escala pct 0-5000 de OOXML), no por índice de posición simple. Necesario porque una
// columna del encabezado puede venir partida en 2-3 celdas angostas sueltas en las filas de
// datos (sin <w:vMerge>) — CUALQUIER cantidad, y no siempre al principio de la fila (caso real
// visto en 1738-18-LE26: distintas filas de la MISMA tabla traen distinta cantidad de celdas de
// relleno, a veces antes de la descripción, a veces en medio) — alinear por índice (incluso
// "desde la derecha") descuadra la columna real en cuanto el patrón de relleno cambia de fila en
// fila. Comparando la posición ACUMULADA de cada celda contra los límites del encabezado, cada
// celda cae en la columna que geométricamente ocupa, sin importar cuántas haya antes o después.
// Compartida entre detectarCandidatosTabla (qué celda es un candidato a rellenar y con qué
// nombre de columna) y extraerTablasCrudo/alinearFilaConEncabezado (cómo se ve la fila completa
// en la vista de tabla) — antes cada uno tenía su propia lógica de alineación y podían no
// coincidir (un PRECIO real detectado como candidato, pero mostrado bajo la columna equivocada,
// o directamente no detectado porque el índice desde la derecha caía mal).
// Ancho de una celda tal como lo trae el Word: `pct` (0-5000) o `dxa` (twips). Otras unidades (auto, nil) no sirven para medir.
function anchoDeCelda(tcXml: string): { anchoGeo: number | null; anchoTipo: string | null } {
  const tag = tcXml.match(/<w:tcW\b[^>]*>/)?.[0];
  const w = tag?.match(/\bw:w="(\d+)"/)?.[1];
  const tipo = tag?.match(/\bw:type="(\w+)"/)?.[1] ?? null;
  return w && (tipo === 'pct' || tipo === 'dxa') ? { anchoGeo: Number(w), anchoTipo: tipo } : { anchoGeo: null, anchoTipo: null };
}

// Anchos con que se ubica cada celda de la fila bajo su columna. BUG REAL (4170-63-LE26, Anexo Nº4 económico, 06-nov-2026):
// el Word medía en `dxa` y solo se leía `pct` → todas las celdas "sin ancho" → reparto parejo; con 4 columnas en el encabezado
// y 5 celdas por fila (una columna fantasma a la derecha), todo quedó corrido una columna: el unitario del costeo bajo «Monto
// total» y el monto total en la columna fantasma, fuera de la tabla. Si encabezado y fila usan la MISMA unidad se usan los
// anchos reales; si no (mezcla o sin ancho) se sigue como antes, con anchoPct.
// También corre la fila (o el encabezado) que empieza más a la derecha por <w:gridBefore> (antesGeo).
function anchosParaAlinear(
  header: { anchoPct: number | null; anchoGeo?: number | null; anchoTipo?: string | null; antesGeo?: number }[], fila: typeof header,
): [(number | null)[], (number | null)[], number, number] {
  const tipo = header[0]?.anchoTipo;
  const misma = !!tipo && [...header, ...fila].every(c => c.anchoTipo === tipo && c.anchoGeo != null);
  return misma
    ? [header.map(c => c.anchoGeo!), fila.map(c => c.anchoGeo!), header[0]?.antesGeo ?? 0, fila[0]?.antesGeo ?? 0]
    : [header.map(c => c.anchoPct), fila.map(c => c.anchoPct), 0, 0];
}

function columnasPorAncho(anchosHeader: (number | null)[], anchosFila: (number | null)[], inicioHeader = 0, inicioFila = 0): number[] {
  const anchoTotal = anchosHeader.reduce((a: number, w) => a + (w ?? 0), 0) || 5000;
  let acc = inicioHeader;
  const inicios = anchosHeader.map(w => {
    const inicio = acc;
    acc += w ?? (anchoTotal / anchosHeader.length);
    return inicio;
  });

  const resultado: number[] = [];
  let pos = inicioFila;
  for (const w of anchosFila) {
    const ancho = w ?? (anchoTotal / anchosFila.length);
    let col = 0;
    for (let k = 0; k < inicios.length; k++) if (pos >= inicios[k] - 1) col = k;
    resultado.push(col);
    pos += ancho;
  }
  return resultado;
}

// ¿Cuál es la fila de ENCABEZADO de esta tabla, si es que tiene una?
//
// Recibe, por fila y en orden, si TODAS sus celdas traen texto. Devuelve el índice de la última
// fila del bloque inicial que cumple eso, o -1 si ni la primera lo cumple (entonces la tabla no
// tiene encabezado: es una tabla de FORMULARIO, [etiqueta][valor][etiqueta][valor], que maneja el
// patrón 1). Un encabezado real siempre tiene todas sus columnas nombradas; en cuanto aparece una
// celda en blanco, ya empezaron los datos.
//
// Las tres cosas que esto resuelve, todas casos reales:
//  · "INTEGRANTES DE LA UTP", "DATOS DEL REPRESENTANTE O APODERADO", "DATOS DEL EJECUTIVO
//    COORDINADOR" y la tabla de participantes del acta (4291-38-LP26) abren con una fila-TÍTULO de
//    una sola celda mergeada; el encabezado real es la fila siguiente. Tomando el título por
//    encabezado, la tabla quedaba de una columna y alinearFilaConEncabezado colapsaba ahí las 3-5
//    celdas de cada fila de datos: esas cajas salían en pantalla sin una sola casilla donde escribir.
//  · La tabla de cierre del acta ("Para uso exclusivo Proveedor Adjudicado" | "Para uso exclusivo
//    Universidad de Antofagasta") es al revés: ESA primera fila SÍ es el encabezado, y la siguiente
//    ya trae blancos. Quedarse con la de más columnas rompía la distinción entre los dos bloques y
//    el RUT de la empresa terminaba ofrecido también para el lado de la universidad.
//  · BUG REAL (1057472-89-LE26, "DATOS DEL PROPONENTE"): una tabla de FORMULARIO (2 columnas
//    [etiqueta][valor], SIN encabezado real) que abre con una fila-TÍTULO de una sola celda
//    mergeada ("DATOS DEL PROPONENTE:") — sin encabezado real después, solo filas de datos. Antes,
//    esa fila-título de 1 celda (con texto → "completa") se tomaba directo por encabezado de la
//    tabla entera: alinearFilaConEncabezado, con un encabezado de 1 columna, colapsaba cada fila de
//    2 celdas en una sola, perdiendo el indiceGlobal de la celda vacía (queda en la celda de
//    ETIQUETA, que nunca está vacía) — la fila entera desaparecía de la vista de tabla real, y el
//    bloque completo (Nombre, RUT, Domicilio, Teléfono...) cayó a la lista plana de "pendientes/se
//    completa solo" en vez de mostrarse como la tabla que es. Una fila de 1 sola celda NUNCA es un
//    encabezado de columnas real (no hay nada que alinear contra ella) — se salta sin cortar el
//    rastreo, exactamente igual que el caso UTP de arriba, para que el encabezado real (si existe)
//    se seguya buscando en la fila siguiente.
//  · BUG REAL (1057472-89-LE26, "ESPECIFICACIONES TÉCNICAS", ANEXO N°4): la fila que abre cada
//    ítem trae Nº + descripción del producto en 2 celdas normales, MÁS una celda con
//    `<w:gridSpan w:val="4">` que combina las 4 columnas restantes en una sola ("Requisitos
//    excluyentes:") — sus 3 celdas TIENEN texto, así que "todas sus celdas con texto" la marcaba
//    como el encabezado real de la tabla (en vez del la fila 0, la de verdad, con los 6 nombres de
//    columna). Con ese encabezado fantasma de 3 columnas, alinearFilaConEncabezado colapsaba las 6
//    celdas de CADA fila de requisito (Cumple/Catálogo/Observaciones incluidas) contra solo 3
//    columnas — "Cumple (Sí/No)", "Catálogo" y "Observaciones del Proveedor" quedaban fusionadas
//    sin casilla en la mitad de las filas, exactamente lo que no dejaba rellenar el usuario. Una
//    celda combinada (gridSpan) fusiona VARIAS columnas en una — lo opuesto de lo que hace un
//    encabezado real (nombrar cada columna por separado) — así que tampoco cuenta como encabezado.
//
// BUG REAL (1-sep-2026, 2585-87-LE26, DECLARACIÓN JURADA SOBRE INCOMPATIBILIDADES): el bloque de
// identificación que abre cada anexo ("NOMBRE PROPUESTA" | "ADQ. DE VEHÍCULOS ACUÁTICOS Y
// TODOTERRENO…", ya impreso por el organismo) es una fila con SUS DOS celdas llenas — "completa"
// por definición — así que ganaba como encabezado, y la fila real de abajo ("FECHA DECLARACIÓN
// (DÍA/MES/AÑO)" | blanco) se leía como una FILA DE DATOS bajo esa columna fantasma. La etiqueta
// resultante ("FECHA DECLARACIÓN… — ADQ. DE VEHÍCULOS…") no calzaba con nada del diccionario y la
// casilla de fecha, que patrón 1 ya resolvía sola, desaparecía tapada por esta lectura. Un
// encabezado real nombra columnas ("Nombre", "RUT", "SÍ", "NO") — nunca una frase completa. Misma
// familia que el gridSpan de arriba: una celda larga tampoco es una columna, se salta igual.
//
// BUG REAL (7-sep-2026, 2446-225-LR26, FORMULARIO N°3 "PROGRAMA DE INTEGRIDAD"): esa regla asumía
// que "alguna celda larga" siempre significa "una etiqueta corta + una frase ya impresa al lado"
// (el caso 2585-87-LE26 de arriba). Pero acá el encabezado real es "Nombre del Programa de
// Integridad y compliance y fecha de éste" | "Medio (s) de verificación acompañado (s) para
// acreditar que el Programa de Integridad y compliance es conocido por el personal" — DOS nombres
// de columna, cada uno una oración larga por sí sola (61 y 123 caracteres). "some" los marcaba a
// los dos como celdaLarga y la tabla entera se descartaba (`encabezados.length === 0`): las DOS
// celdas de datos de abajo (para escribir el nombre del programa y el medio de verificación)
// quedaban sin un solo candidato — invisibles, sin forma de llenarlas a mano ni de mostrar "sin
// resolver". La señal que sí distingue los dos casos: en la fila de 2585-87-LE26 UNA celda es
// corta (el nombre real de la columna, "NOMBRE PROPUESTA") y la OTRA es la frase larga (el valor
// ya impreso) — con TODAS las celdas largas por igual no hay ninguna corta que sea "la columna
// real": son igual de largas porque el organismo redactó así sus dos nombres de columna.
function filaEsCeldaLarga(textos: string[]): boolean {
  return textos.some(t => t.length > LARGO_MAX_ETIQUETA) && !textos.every(t => t.length > LARGO_MAX_ETIQUETA);
}

export function indiceFilaEncabezado(filas: { completa: boolean; numCeldas: number; tieneCeldaCombinada?: boolean; celdaLarga?: boolean }[]): number {
  let ultimo = -1;
  for (let i = 0; i < filas.length; i++) {
    if (!filas[i].completa) break;
    // fila-título de 1 celda, con alguna celda combinada (gridSpan), o con una celda de texto
    // largo (prosa, no el nombre de una columna): ninguna es el encabezado real — se salta sin
    // cortar el rastreo.
    if (filas[i].numCeldas < 2 || filas[i].tieneCeldaCombinada || filas[i].celdaLarga) continue;
    ultimo = i;
  }
  return ultimo;
}

// Red de respaldo de indiceFilaEncabezado, para cuando esta NO encuentra nada (-1): busca el
// PRÓXIMO bloque de filas completas en CUALQUIER PARTE de lo que queda de la tabla, no solo al
// principio — y aplica el mismo criterio de arriba (saltar título de 1 celda / gridSpan, quedarse
// con la última del bloque) sobre ese bloque.
//
// Caso real (1058086-43-LP26, "PAUTA DE EVALUACIÓN TÉCNICA DE INSUMOS CLÍNICOS (ANEXO 11)"): UN
// SOLO <w:tbl> físico mete tres secciones distintas, una atrás de otra ("1.- DATOS
// INSTITUCIONALES", "2.- CARACTERÍSTICAS ENVASE", "3.- CARACTERÍSTICAS PRODUCTO"), cada una con SU
// PROPIO encabezado de columnas (SÍ | NO | N/A | FUNDAMENTACIÓN) a mitad de tabla — la primera
// fila de la tabla YA es una celda vacía (relleno de layout), así que indiceFilaEncabezado corta
// el rastreo ahí mismo y nunca llega a ver esos encabezados. Sin esto, `detectarCandidatosTabla`
// se saltaba la tabla ENTERA (`iEncabezado < 0`) y cada fila de evaluación ("A) ROTULACIÓN EN
// ESPAÑOL", 4 casillas SÍ/NO/N/A/FUNDAMENTACIÓN) quedaba en manos del patrón 1 (etiqueta + UN
// blanco siguiente): de las 4 casillas por fila, solo la primera (bajo "SÍ") aparecía en pantalla.
//
// Exige 3+ columnas — a diferencia de indiceFilaEncabezado, que sí acepta un encabezado de 2 (ver
// "ANEXO N°6 (MARCAR CON UNA X)" en detectarCandidatosTabla): activar este respaldo con solo 2
// columnas en medio de una tabla de FORMULARIO [etiqueta][valor] arriesgaría tomar una fila
// casualmente llena (ej. una fecha pre-impresa entre dos filas en blanco) como un encabezado
// falso y desalinear todo lo que sigue. Con 3+ columnas ese falso positivo es improbable.
//
// Y a diferencia de indiceFilaEncabezado, NO exige que TODAS las celdas traigan texto — se
// conforma con "como mucho una en blanco". La grilla SÍ/NO/N/A/FUNDAMENTACIÓN real trae la
// PRIMERA columna (la que en las filas de datos lleva la etiqueta "A) ROTULACIÓN...") en blanco
// también en la fila de encabezado — no hay "nombre de columna" para la columna de la etiqueta,
// solo para las que vienen después. Exigir el 100% de las celdas con texto (como si fuera el
// encabezado de arriba de una tabla de datos normal) hacía que esta fila NUNCA calzara.
//
// Tampoco descarta filas con celda combinada (gridSpan) — a diferencia de indiceFilaEncabezado.
// Verificado contra el documento real: la fila SÍ/NO/N/A/FUNDAMENTACIÓN trae un gridSpan (probable
// combinación de layout ajena al significado de las columnas) y sin este ajuste NUNCA calificaba
// como encabezado. El requisito de "como mucho una celda en blanco" ya descarta las filas de DATOS
// de esta misma tabla (traen 1 sola celda con texto de 5), así que no hay riesgo real de tomar una
// fila de datos por encabezado solo por sacar esta condición.
// Fila divisoria de sección dentro de una tabla de especificaciones: «1 | CARACTERÍSTICAS GENERALES»,
// «2. | DIMENSIONES», «IV | ACCESORIOS» — el número de sección en la primera celda y el título combinado
// en la segunda. Tiene 2 celdas con texto y gridSpan, igual que el encabezado ancho de 2 columnas de
// abajo, y se tomaba por encabezado: todas las filas de requisitos quedaban bajo la columna
// «CARACTERÍSTICAS GENERALES» en vez de «CUMPLE SI/NO» / «CATÁLOGO» / «OBSERVACIONES» (1057922-28-LP26).
// Con numeración decimal también («1.1», «1.2», «2.3.1»): 1180747-16-LE26, Formulario 3 — «1.2 | UNIDAD DENTAL (BRAQUET)» se
// tomaba por encabezado y las columnas CUMPLE / CATÁLOGO / OBSERVACIONES se llamaban «UNIDAD DENTAL (BRAQUET)».
const RE_NUMERO_DE_SECCION = /^(?:\d{1,2}(?:\.\d{1,3})*|[IVX]{1,4}|[A-Z])[.)]?$/;

// `numCeldasConTexto` no cuenta las celdas que traen solo «$»: son casillas de monto, no nombres de
// columna. Con el «$» contado, la primera fila de productos de 4844-24-LE26 (Anexo N°5: «| ESCÁNER…
// | 16 | $ | $») pasaba por encabezado y la tabla entera quedaba con la columna «$».
function siguienteEncabezadoTablaExtenso(
  filas: { numCeldas: number; numCeldasConTexto: number; tieneCeldaCombinada?: boolean; primerTexto?: string }[], desde: number,
): number {
  const esCandidata = (f: { numCeldas: number; numCeldasConTexto: number; tieneCeldaCombinada?: boolean; primerTexto?: string }) =>
    (f.numCeldas >= 3 && f.numCeldasConTexto >= f.numCeldas - 1)
    // BUG REAL (2908-16-LE26, 10-ago-2026): "NOMBRE O RAZÓN SOCIAL DEL OFERENTE" | "RUT EMPRESA"
    // — la tabla de identificación más común que existe — usa gridSpan para repartir el ANCHO
    // entre dos columnas REALES, cada una fusionando varias columnas de la grilla. Eso también
    // pone tieneCeldaCombinada=true, así que sin esta rama la tabla entera se descartaba: caía al
    // patrón 1 (celda simple), que solo empareja UNA etiqueta con el ÚNICO párrafo vacío
    // siguiente — como las DOS etiquetas comparten la misma fila, la primera ("NOMBRE...") no
    // tenía con qué emparejarse y la segunda ("RUT EMPRESA") terminaba con la celda vacía de la
    // OTRA columna. Distinto del gridSpan de la rama de arriba (una celda-cajón que fusiona VARIAS
    // columnas conceptuales en una, "Requisitos excluyentes:", ANEXO N°4 1057472-89-LE26): acá
    // exigir EXACTAMENTE 2 celdas y las DOS con texto (no "casi todas") es la diferencia — un
    // encabezado ancho de 2 columnas siempre tiene sus 2 nombres completos; una fila de ítem con
    // gridSpan real trae solo el rótulo del cajón con texto, el resto de sus celdas (Cumple,
    // Catálogo, Observaciones) vienen vacías y esa asimetría ya la descarta esta regla.
    || (f.numCeldas === 2 && f.numCeldasConTexto === 2 && !!f.tieneCeldaCombinada && !RE_NUMERO_DE_SECCION.test(f.primerTexto ?? ''));
  let i = desde;
  while (i < filas.length && !esCandidata(filas[i])) i++;
  if (i >= filas.length) return -1;
  let ultimo = i;
  for (; i < filas.length && esCandidata(filas[i]); i++) ultimo = i;
  return ultimo;
}

function textosDeFila(filaXml: string): string[] {
  return [...filaXml.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map(tc => textoDeRuns(tc[1]).trim());
}

function filaTieneCeldaCombinada(filaXml: string): boolean {
  return /<w:gridSpan\b/.test(filaXml);
}

function filaTieneTodasSusCeldasConTexto(filaXml: string, separadoras: Set<number>): boolean {
  const textos = textosDeFila(filaXml);
  return textos.length > 0 && textos.every((t, i) => t !== '' || separadoras.has(i));
}

// Columnas vacías que solo separan a las de verdad («PRODUCTO | | UNIDAD | | CANTIDAD | | VALOR CON IVA»,
// 3797-59-LE26): con ellas ninguna fila contaba como encabezado, las casillas salían en las columnas
// vacías y la de precio no existía. Solo en una tabla de precios pareja (mismas celdas en todas las
// filas, sin combinar) y si la columna está vacía de arriba abajo, encabezado incluido.
function columnasSeparadoras(filasXml: string[]): Set<number> {
  const filas = filasXml.map(textosDeFila);
  const header = filas[0] ?? [];
  if (filas.length < 2 || header.filter(t => t !== '').length < 3
    || !header.some(t => esCandidatoDePrecioUnitario(`x — ${t}`))
    || filas.some(f => f.length !== header.length) || filasXml.some(filaTieneCeldaCombinada)) return new Set();
  return new Set(header.map((_, i) => i).filter(i => filas.every(f => f[i] === '')));
}

function extraerCeldasDeFila(filaXml: string, offsetFila: number, offsetsIndices: Map<number, number>): CeldaCruda[] {
  const celdas: CeldaCruda[] = [];
  for (const tc of filaXml.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
    const cuerpoCelda = tc[1];
    const anchoMatch = tc[0].match(/<w:tcW\s+w:w="(\d+)"\s+w:type="pct"/);
    const anchoPct = anchoMatch ? Number(anchoMatch[1]) : null;
    const { anchoGeo, anchoTipo } = anchoDeCelda(tc[0]);
    const parrafosCelda = [...cuerpoCelda.matchAll(/<w:p\b[^>]*w14:paraId="([0-9A-Fa-f]+)"[^>]*>([\s\S]*?)<\/w:p>/g)];
    const textoCelda = parrafosCelda.map(p => textoDeRuns(p[2])).join(' ').trim();
    // tc.index es la posición del <w:tc>...</w:tc> completo; cuerpoCelda (tc[1]) arranca DESPUÉS
    // de la apertura "<w:tc...>" — hay que sumar esa diferencia para llegar a la posición real
    // dentro del XML completo (mismo ajuste para cualquier offset relativo a cuerpoCelda).
    const offsetCelda = offsetFila + tc.index! + tc[0].indexOf(cuerpoCelda);
    const indicesParrafos = parrafosCelda
      .map(p => offsetsIndices.get(offsetCelda + (p.index ?? 0)))
      .filter((i): i is number => i != null);
    // Toma el PRIMER párrafo vacío de la celda como candidato a rellenar — casi siempre las celdas
    // de una tabla de specs traen un solo párrafo, así que en la práctica es el único. Se usa
    // parrafoEstaVacio (sin TEXTO) y no "sin runs": con el XML de LibreOffice, que deja un run
    // vacío en cada celda, la regla vieja no encontraba ni una celda libre en todo el documento.
    //
    // BUG REAL (8-sep-2026, FORMULARIO N°3 PROGRAMA DE INTEGRIDAD, 2446-225-LR26, reportado con
    // captura: "están corridas no están bien ubicadas"): antes se tomaba el ÚLTIMO párrafo vacío.
    // Cuando una celda del organismo trae DOS párrafos vacíos (una línea "fantasma" antes de la
    // línea de escritura real — artefacto del template, no algo que el motor pueda evitar), el
    // valor se escribía en el SEGUNDO párrafo y quedaba una línea en blanco arriba: el texto salía
    // un renglón más abajo que el de la celda vecina (que sí trae un solo párrafo), visualmente
    // "corrido"/desalineado respecto a las demás columnas de la misma fila. Escribir en el PRIMER
    // párrafo vacío es lo que hace cualquier humano al tipear en una celda de Word (el cursor
    // arranca ahí) y deja el valor en la misma línea que sus vecinas de fila.
    const parrafoVacio = parrafosCelda.find(p => parrafoEstaVacio(p[2]));
    let paraId: string | null = null;
    let indiceGlobal: number | null = null;
    let dosPuntos = false;
    // Primera columna con numeración automática de Word («1.», «2.»…, 1274285-66-L126): el número se ve en la hoja aunque no sea texto; no es una casilla.
    const numeradaPorWord = celdas.length === 0 && !!parrafoVacio && /<w:numPr\b/.test(parrafoVacio[2]);
    if (parrafoVacio && textoCelda === '' && !numeradaPorWord) {
      paraId = parrafoVacio[1];
      indiceGlobal = offsetsIndices.get(offsetCelda + (parrafoVacio.index ?? 0)) ?? null;
    } else if (RE_PREFIJO_MONEDA.test(textoCelda) && parrafosCelda.length) {
      // Celda con SOLO un prefijo de moneda ("$"): no hay párrafo vacío que ofrecer (el único
      // párrafo ya tiene texto), así que el candidato apunta al ÚLTIMO párrafo de la celda —el que
      // tiene el "$"— para escribir el número PEGADO a continuación (dosPuntos, ver más abajo).
      const ultimo = parrafosCelda[parrafosCelda.length - 1];
      paraId = ultimo[1];
      indiceGlobal = offsetsIndices.get(offsetCelda + (ultimo.index ?? 0)) ?? null;
      dosPuntos = true;
    }
    const ultimoParaId = parrafosCelda.length ? parrafosCelda[parrafosCelda.length - 1][1] : null;
    celdas.push({
      texto: textoCelda, vacio: (textoCelda === '' && paraId != null) || dosPuntos,
      paraId, indiceGlobal, anchoPct, anchoGeo, anchoTipo, ultimoParaId, dosPuntos, indicesParrafos,
    });
  }
  // Fila que empieza más a la derecha (<w:gridBefore> + <w:wBefore>): el pie «NETO | $ | $» de 5827-4-LE26 arranca bajo CANTIDAD.
  const antes = anchoDeCelda(filaXml.match(/<w:wBefore\b[^>]*>/)?.[0].replace('wBefore', 'tcW') ?? '');
  if (celdas[0] && antes.anchoGeo && antes.anchoTipo === celdas[0].anchoTipo) celdas[0].antesGeo = antes.anchoGeo;
  return celdas;
}

const RE_COLUMNA_CONTACTO = /^(?:telefono|fono|celular|movil|e-?\s?mail|correo(?: electronico)?)\b/;

// «EQUIPOS», «MATERIALES»… son subtítulos de grupo DENTRO de la misma tabla de precios (3712-74-LP26,
// Anexo 7: el primero va justo bajo el encabezado y antes dejaba la tabla sin una sola fila de
// datos). Un divisor de una celda NO termina el segmento si la próxima fila con datos tiene tantas
// celdas como el encabezado. Solo con 3+ columnas: con 2, el [etiqueta][valor] de un formulario sí
// puede arrancar otra sub-tabla (611669-17-LE26). detectarCandidatosTabla y el set de tablas
// cubiertas tienen que cortar en el MISMO punto.
function esSubtituloDeGrupo(filasInfo: { numCeldas: number }[], iEncabezado: number, i: number, fin: number): boolean {
  const n = filasInfo[iEncabezado].numCeldas;
  if (n < 3) return false;
  const sig = filasInfo.slice(i + 1, fin).find(f => f.numCeldas >= 2);
  return !!sig && sig.numCeldas === n;
}

export function detectarCandidatosTabla(xml: string): CandidatoCelda[] {
  const out: CandidatoCelda[] = [];
  const offsetsIndices = offsetsAIndices(xml);

  for (const tabla of iterarTablas(xml)) {
    const cuerpoTabla = tabla.cuerpo;
    const offsetTabla = tabla.indexCuerpo;
    const filas = [...cuerpoTabla.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)];
    if (filas.length < 2) continue; // hace falta al menos encabezado + 1 fila de datos

    // El encabezado no es necesariamente la fila 0 — ver indiceFilaEncabezado. Las filas anteriores
    // son títulos de la tabla y no llevan datos. Si no hay encabezado (-1) en el bloque inicial, se
    // intenta el respaldo (siguienteEncabezadoTablaExtenso): puede haber uno o más encabezados más
    // adelante en la MISMA tabla física (ver su comentario — caso real ANEXO 11). Si tampoco
    // encuentra nada, la tabla es de formulario y la cubre el patrón 1.
    const separadoras = columnasSeparadoras(filas.map(f => f[1]));
    const filasInfo = filas.map(f => {
      const textos = textosDeFila(f[1]);
      return {
        completa: filaTieneTodasSusCeldasConTexto(f[1], separadoras), numCeldas: textos.length,
        numCeldasConTexto: textos.filter(t => t !== '' && !RE_PREFIJO_MONEDA.test(t)).length,
        tieneCeldaCombinada: filaTieneCeldaCombinada(f[1]),
        celdaLarga: filaEsCeldaLarga(textos),
        primerTexto: textos[0] ?? '',
      };
    });
    const primerEncabezado = indiceFilaEncabezado(filasInfo);
    const encabezados: number[] = [];
    if (primerEncabezado >= 0) {
      // Camino normal — SIN cambios de comportamiento respecto a antes: un solo encabezado.
      encabezados.push(primerEncabezado);
    } else {
      for (let desde = 0; ;) {
        const i = siguienteEncabezadoTablaExtenso(filasInfo, desde);
        if (i < 0) break;
        encabezados.push(i);
        desde = i + 1;
      }
    }
    if (!encabezados.length) continue;

    // Cada encabezado abre su propio SEGMENTO — sus filas de datos van hasta el próximo encabezado
    // (o el fin de la tabla, para el último). Con un solo encabezado (el caso de siempre) hay un
    // solo segmento y esto es idéntico al comportamiento anterior.
    for (let s = 0; s < encabezados.length; s++) {
      const iEncabezado = encabezados[s];
      const finSegmento = s + 1 < encabezados.length ? encabezados[s + 1] : filas.length;

      // BUG REAL (27-ago-2026, 611669-17-LE26, ANEXO N°1-A): un ÚNICO `<w:tbl>` físico de Word
      // puede contener VARIAS sub-secciones semánticamente distintas separadas por filas
      // divisorias de UNA sola celda (gridSpan a todo el ancho: "ANTECEDENTE(S) REPRESENTANTE(S)
      // DE LA PERSONA JURIDICA", "DATOS BANCARIOS PARA PAGO DE FACTURAS"). Antes de este fix, ese
      // divisor se descartaba EN SILENCIO (lo saca el filtro `celdas.length >= 2` un poco más
      // abajo) sin terminar el segmento — así que el encabezado de la tabla de participantes UTP
      // ("NOMBRE O RAZÓN SOCIAL DE LA PERSONA JURÍDICA O NATURAL MIEMBRO DE LA UTP") seguía
      // "pegado" a TODO lo que venía después en la misma tabla física: la sección del
      // representante legal y la sección bancaria, dos sub-tablas de formulario [etiqueta][valor]
      // sin ningún encabezado propio. Resultado real: "NOMBRE COMPLETO" del representante llegaba
      // a la IA como "NOMBRE COMPLETO — NOMBRE O RAZÓN SOCIAL DE LA PERSONA JURÍDICA O NATURAL
      // MIEMBRO DE LA UTP" — una etiqueta que no describe nada real — y quedaba sin poder
      // resolverse, aunque representante_nombre/representante_rut SÍ estaban en la ficha.
      //
      // La señal es la misma que ya usa el resto del archivo para reconocer un encabezado real
      // ("todas sus columnas nombradas", ver el comentario de más abajo): una fila que NO PUEDE
      // ser un dato de ESTE encabezado —tiene menos de 2 celdas físicas, no puede traer ninguna
      // columna nombrada— termina el segmento ahí mismo. Nunca al revés: no se inventa un
      // encabezado nuevo para lo que sigue, solo se deja de reclamar esas filas para el
      // encabezado VIEJO, así el patrón 1 (formulario simple, sin encabezado) las puede resolver
      // solo, con su propia etiqueta ("NOMBRE COMPLETO" a secas) intacta.
      let finSegmentoReal = finSegmento;
      for (let i = iEncabezado + 1; i < finSegmento; i++) {
        if (filasInfo[i].numCeldas < 2 && !esSubtituloDeGrupo(filasInfo, iEncabezado, i, finSegmento)) { finSegmentoReal = i; break; }
      }

      const primeraFila = filas[iEncabezado];
      const restoFilas = filas.slice(iEncabezado + 1, finSegmentoReal);
      if (!restoFilas.length) continue;
      const celdasEncabezado = extraerCeldasDeFila(primeraFila[1], 0, new Map());
      const nombresColumna = celdasEncabezado.map(c => c.texto);

      // ¿Es una tabla de DATOS (primera fila = nombres de columna, resto = filas de datos) o una
      // tabla de FORMULARIO ([etiqueta][valor][etiqueta][valor], sin encabezado)? Todo lo que sigue
      // asume la primera; aplicado a la segunda produce datos en la celda equivocada.
      //
      // BUG REAL que esto corrige (4291-38-LP26, verificado exportando el .docx generado a PDF): la
      // tabla de identificación del oferente es
      //     [NOMBRE O RAZÓN SOCIAL][  ][RUT          ][  ]
      //     [DIRECCIÓN COMERCIAL  ][  ][INICIO ACTIV.][  ]
      //     [CIUDAD               ][  ][FONO         ][  ]
      // Al tratarla como tabla de datos: (a) `filaContexto` —la celda más larga de la fila— se le
      // asignaba a TODAS las celdas vacías de esa fila, así que la celda de INICIO ACTIV. recibía la
      // etiqueta "DIRECCIÓN COMERCIAL" y terminaba con la dirección escrita adentro, y la del RUT del
      // representante recibía "NOMBRE COMPLETO REP. LEGAL" y terminaba con el nombre; (b) la primera
      // fila se tomaba como encabezado, inventando una columna llamada "RUT" que producía etiquetas
      // fantasma ("CORREO ELECTRÓNICO — RUT") rellenadas con el RUT de la empresa; y (c) al quedar
      // dos celdas bajo una sola etiqueta, CIUDAD, FONO y CONTACTO OFERENTE 2 nunca llegaban a ser
      // candidatos y quedaban vacíos sin avisar.
      //
      // La señal es simple y determinista: un encabezado REAL tiene todas sus columnas nombradas. Si
      // ninguna fila inicial cumple eso, la tabla no tiene encabezado y es de formulario — la cubre el
      // patrón 1, que empareja cada etiqueta con la celda vacía que le sigue en orden de lectura. Ese
      // caso ya salió por el `if (!encabezados.length) continue` de arriba.
      const hayEncabezado = nombresColumna.some(t => t.length > 0);

      // Cuántas filas de este segmento son DATOS reales (≥2 celdas propias — mismo filtro que el
      // `continue` de más abajo, calculado antes para no repetir el parseo dos veces). Determina si
      // esto es una LISTA (varias entidades desconocidas, ej. asistentes a una capacitación —
      // ahí SÍ hay que forzar solo-manual, nunca adivinar de quién es cada fila) o el FORMULARIO DE
      // UNA SOLA ENTIDAD (identificación del propio oferente: Dirección/Teléfono/Representante
      // Legal como bloques de una fila cada uno) — ver el uso más abajo, junto al out.push.
      const filasDeDatos = restoFilas
        .map(fila => {
          // Mismo ajuste que siempre: fila.index es la posición del <w:tr>...</w:tr> completo, pero
          // fila[1] (lo que recibe extraerCeldasDeFila) arranca después de la apertura "<w:tr...>".
          const offsetFila = offsetTabla + fila.index! + fila[0].indexOf(fila[1]);
          return extraerCeldasDeFila(fila[1], offsetFila, offsetsIndices);
        })
        // Antes exigía 3+ columnas ("2 ya las cubre el patrón 1, etiqueta | valor") — pero esa
        // suposición solo vale cuando la tabla NO tiene encabezado (ahí sí la cubre el patrón 1, y
        // ni siquiera se llega hasta acá por el `if (!encabezados.length) continue` de arriba). Con
        // encabezado SÍ detectado (como acá) y solo 2 columnas, el patrón 1 nunca la toca — caso
        // real 1058086-43-LP26, ANEXO N°6 "(MARCAR CON UNA X)": una tabla de 2 columnas [casilla
        // vacía | descripción de la opción] donde la primera fila trae AMBAS celdas con texto (la
        // instrucción "(MARCAR CON UNA X)" comparte fila con la primera opción) — quedaba fuera de
        // los dos patrones a la vez y ninguna casilla de "marcar con X" aparecía nunca en el modal.
        .filter(celdas => celdas.length >= 2);
      // BUG REAL (2908-16-LE26, 10-ago-2026): la tabla de identificación más común que existe trae
      // Dirección Comercial / Teléfono / Representante Legal como bloques de UNA fila cada uno, SIN
      // texto propio (el dato va en una celda vacía bajo el nombre de columna) — antes, "sin texto
      // propio" forzaba SIEMPRE solo-manual, sin distinguir esto de una lista de terceros. Con
      // UNA sola fila de datos bajo el encabezado no hay ambigüedad de "a quién pertenece": el
      // propio nombre de columna ("Nombre"/"Rut"/"Cargo" bajo "REPRESENTANTE LEGAL:") ya lo dice, y
      // el resto del pipeline (contexto de párrafos previos + campoCalzaConLaEtiqueta +
      // CAMPOS_PERMITIDOS_POR_CATEGORIA) es el mismo que ya resuelve bien estos campos cuando vienen
      // por el patrón 5 ("Nombre del Representante Legal:" + valor en la misma línea). Con DOS O MÁS
      // filas de datos sigue siendo una LISTA (asistentes, integrantes) y se mantiene solo-manual.
      // Solo cuentan las filas que traen algo para llenar: en un formulario grande, bajo «Calle | Nº |
      // Ciudad | País» vienen filas de rótulos llenos («Teléfono | Correo», «Giro | Fecha») que no son
      // otra entidad de una lista — con ellas contadas, el domicilio quedaba solo-manual (1057922-28-LP26).
      const esListaDeVariasFilas = filasDeDatos.filter(celdas => celdas.some(c => c.vacio)).length > 1;

      // BUG REAL (4494-69-LE26, FORMATO N°1-A): "TELEFONO | E-MAIL" del oferente va seguido de DOS
      // filas en blanco (la segunda es solo aire de la plantilla) y la regla de "lista de varias
      // filas" dejaba las dos casillas en solo-manual — el teléfono y el correo del oferente
      // salían vacíos. Cuando TODAS las columnas nombradas son datos de contacto de la propia
      // empresa (teléfono/correo), la primera fila es el dato del oferente; las demás siguen
      // solo-manual. Con una columna de nombre/RUT ya es una lista de terceras personas: no aplica.
      const columnasNombradas = nombresColumna.filter(n => n.length > 0);
      const encabezadoSoloContacto = hayEncabezado && columnasNombradas.every(n => RE_COLUMNA_CONTACTO.test(sinTildesMinuscula(n)));

      for (const [idxFila, celdas] of filasDeDatos.entries()) {

        // Alineación por ANCHO REAL, no por índice de posición — ver columnasPorAncho arriba.
        // Reemplaza la alineación "desde la derecha" anterior: esa asumía que el relleno decorativo
        // siempre va al PRINCIPIO de la fila, pero un documento real (1738-18-LE26) trae filas con
        // relleno en cantidad y posición distintas fila a fila — con índices, cualquier fila que no
        // calzara con el patrón asumido perdía su candidato real de PRECIO (o lo etiquetaba con la
        // columna equivocada).
        const columnaDeCadaCelda = separadoras.size
          ? celdas.map((_, i) => i) : columnasPorAncho(...anchosParaAlinear(celdasEncabezado, celdas));

        // Qué texto de la fila la identifica. El criterio "la celda con más texto" funciona en la
        // mayoría de las tablas, pero se equivoca justo donde más duele: BUG REAL
        // (539119-76-LP26, ANEXO N°3) la fila "5 | MASA DE PIZZA | 1 BOLSA CON 2 UNIDADES | ___"
        // se etiquetaba "1 BOLSA CON 2 UNIDADES — VALOR UNITARIO OFERTADO NETO" porque la unidad
        // de medida es más larga que el nombre del producto. La etiqueta es lo que después se
        // cruza contra el costeo (ver anexos-precios-ia.ts), así que perder el nombre del producto
        // es perder el precio: "MASA DE PIZZA" estaba en el costeo, "1 BOLSA CON 2 UNIDADES" no.
        // Con encabezado detectado hay una señal mucho mejor que la longitud: la propia tabla dice
        // cuál es su columna descriptiva ("PRODUCTOS", "DESCRIPCIÓN", "ÍTEM", "DETALLE"…).
        let filaContexto = '';
        // Puede haber VARIAS columnas descriptivas: «Ítem | Descripción | Cantidad…» (2723-79-LE26,
        // Formato 6). «Ítem» trae el número de orden («1.1»), no el nombre: la etiqueta salía «1.1 —
        // Valor Neto Unitario» y el precio nunca se cruzaba con el costeo. Se toma la primera cuyo
        // texto NO es un simple número de orden; si todas lo son, la primera con texto (como antes).
        const columnasDescriptivas = hayEncabezado
          ? nombresColumna.map((n, i) => (RE_COLUMNA_DESCRIPTIVA.test(sinTildesMinuscula(n)) ? i : -1)).filter(i => i >= 0)
          : [];
        const textosDescriptivos = columnasDescriptivas
          .map(col => celdas.find((_, i) => columnaDeCadaCelda[i] === col)?.texto ?? '')
          .filter(t => t);
        const elegido = textosDescriptivos.find(t => !RE_SOLO_NUMERO_DE_ORDEN.test(t.trim()));
        if (elegido) filaContexto = elegido;
        // Sin columna descriptiva (o con esa celda vacía) se mantiene el criterio de siempre.
        // «Ítem | Equipamiento | Cant.» (1274565-23-LE26): si la columna descriptiva solo trae el número de orden, también.
        if (!filaContexto) for (const c of celdas) if (c.texto.length > filaContexto.length) filaContexto = c.texto;
        // Una fila SIN NINGÚN texto propio sigue siendo válida: en una tabla que se llena entera
        // (especificaciones técnicas, participantes de una capacitación) TODAS las filas están en
        // blanco y la etiqueta sale del nombre de la columna. Antes se descartaba la fila completa —
        // caso real 4291-38-LP26: el FORMULARIO N°3 tiene 20 celdas para llenar y no aparecía
        // ninguna, la caja salía en pantalla sin una sola casilla.

        celdas.forEach((c, colIndex) => {
          if (!c.vacio || c.indiceGlobal == null || !c.paraId || separadoras.has(colIndex)) return;
          // Celda angosta a propósito (relleno de layout, ver ANCHO_PCT_MINIMO_COLUMNA_REAL) —
          // nunca es un dato real que pedir, se ignora aunque esté "vacía".
          const nombreColumna = hayEncabezado ? nombresColumna[columnaDeCadaCelda[colIndex]] : '';
          // Salvo la columna de respuesta «CUMPLE SI/NO»: es angosta porque solo lleva «SI», y era la
          // única casilla que importa en una ficha de especificaciones (1057922-28-LP26).
          if (c.anchoPct != null && c.anchoPct < ANCHO_PCT_MINIMO_COLUMNA_REAL && !RE_COLUMNA_RESPUESTA_CUMPLE.test(nombreColumna)) return;
          // La columna que llena el ORGANISMO («PUNTAJE ASIGNADO», «uso exclusivo de la comisión») no es del oferente.
          if (RE_COLUMNA_DEL_ORGANISMO.test(nombreColumna)) return;
          // La etiqueta se acota en la FILA, no al final: con un requisito largo el recorte a 160 se
          // comía « — <columna>» y la casilla quedaba sin saber a qué columna pertenecía.
          const filaAcotada = filaContexto.length > 120 ? filaContexto.slice(0, 120) : filaContexto;
          const etiqueta = filaAcotada && nombreColumna
            ? `${filaAcotada} — ${nombreColumna}`
            : (filaAcotada || nombreColumna);
          if (!etiqueta) return; // ni fila ni columna dan un nombre: no hay cómo describir la celda
          // Si la fila no aporta NINGÚN texto, la etiqueta es solo el nombre de la columna. Si
          // ADEMÁS hay más de una fila así (una LISTA — especificaciones, participantes de una
          // capacitación), son datos de la oferta o de terceros desconocidos: se muestran para
          // llenarlos a mano pero NUNCA se autocompletan — sin esto, la columna "RUT" de la tabla de
          // asistentes del acta de capacitación se rellenaba con el RUT de la empresa en las 8
          // filas. Con UNA sola fila (el FORMULARIO de una sola entidad — ver esListaDeVariasFilas
          // más arriba) no hay esa ambigüedad y se deja resolver normal.
          out.push({
            etiqueta: etiqueta.slice(0, 160), paraId: c.paraId, indice: c.indiceGlobal,
            ...(filaContexto || !esListaDeVariasFilas || (encabezadoSoloContacto && idxFila === 0) ? {} : { soloManual: true }),
            ...(c.dosPuntos ? { dosPuntos: true } : {}),
          });
        });
      }
    }
  }
  return out;
}

// Todos los índices de párrafo que viven en las celdas de DATOS de una tabla que
// detectarCandidatosTabla reconoció con encabezado real — no solo el ÚLTIMO párrafo vacío que ese
// patrón elige como destino de cada celda, sino TODOS (incluidos los blancos "de más" que Word
// deja en la misma celda). Réplica intencional de la búsqueda de segmentos de detectarCandidatosTabla
// (mismas funciones, mismas condiciones) — se mantiene APARTE, sin tocar esa función ni su tipo de
// retorno (ya probado con casos reales), solo para juntar este set más ancho.
//
// BUG REAL (1426039-8-LE26, 10-ago-2026, ANEXO N°6): la celda de valor de "Banco"/"Tipo de
// Cuenta"/"Número de Cuenta" trae DOS párrafos vacíos (línea de más que deja Word). El patrón de
// tabla se queda con el SEGUNDO (mejor contexto: etiqueta "Banco — INFORMACIÓN"), pero el patrón 1
// —que solo mira "la etiqueta y el párrafo QUE LE SIGUE si está vacío"— se quedaba con el PRIMERO,
// un índice DISTINTO. El filtro que ya existía para no duplicar lo que la tabla reclama
// (`!indicesTabla.has(c.indice)`) no los reconocía como el mismo campo porque literalmente
// apuntan a párrafos distintos: quedaban dos candidatos para la misma casilla visual, uno con
// contexto rico (columna de la tabla) y otro sin ninguno — y ese segundo, sin nada que lo ancle,
// podía resolver "no aplica" aunque el dato SÍ estuviera en la ficha. Con este set más ancho, el
// párrafo "de más" también queda fuera del alcance del patrón 1 desde el vamos.
function indicesEnCeldasDeDatosDeTabla(xml: string): Set<number> {
  const out = new Set<number>();
  const offsetsIndices = offsetsAIndices(xml);
  for (const tabla of iterarTablas(xml)) {
    const cuerpoTabla = tabla.cuerpo;
    const offsetTabla = tabla.indexCuerpo;
    const filas = [...cuerpoTabla.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)];
    if (filas.length < 2) continue;
    const separadoras = columnasSeparadoras(filas.map(f => f[1]));
    const filasInfo = filas.map(f => {
      const textos = textosDeFila(f[1]);
      return {
        completa: filaTieneTodasSusCeldasConTexto(f[1], separadoras), numCeldas: textos.length,
        numCeldasConTexto: textos.filter(t => t !== '' && !RE_PREFIJO_MONEDA.test(t)).length,
        tieneCeldaCombinada: filaTieneCeldaCombinada(f[1]),
        celdaLarga: filaEsCeldaLarga(textos),
        primerTexto: textos[0] ?? '',
      };
    });
    const primerEncabezado = indiceFilaEncabezado(filasInfo);
    const encabezados: number[] = [];
    if (primerEncabezado >= 0) {
      encabezados.push(primerEncabezado);
    } else {
      for (let desde = 0; ;) {
        const i = siguienteEncabezadoTablaExtenso(filasInfo, desde);
        if (i < 0) break;
        encabezados.push(i);
        desde = i + 1;
      }
    }
    if (!encabezados.length) continue;
    for (let s = 0; s < encabezados.length; s++) {
      const iEncabezado = encabezados[s];
      const finSegmento = s + 1 < encabezados.length ? encabezados[s + 1] : filas.length;
      // MISMO corte que detectarCandidatosTabla (ver su comentario extenso, bug real
      // 611669-17-LE26): sin esto, este set marca como "ya cubierto por la tabla" TODA la cola de
      // la tabla física —incluidas sub-secciones separadas por un divisor de una sola celda—, así
      // que el patrón 1 las excluye (`!indicesTabla.has`) creyendo que el patrón de tabla ya las
      // resolvió, cuando en realidad NINGUNO de los dos las reclama: la casilla desaparece
      // entera, ni resuelta ni pendiente, sin que nadie pueda verla para llenarla a mano. Las dos
      // funciones tienen que cortar en el MISMO punto exacto o uno "libera" filas que el otro
      // sigue creyendo suyas.
      let finSegmentoReal = finSegmento;
      for (let i = iEncabezado + 1; i < finSegmento; i++) {
        if (filasInfo[i].numCeldas < 2 && !esSubtituloDeGrupo(filasInfo, iEncabezado, i, finSegmento)) { finSegmentoReal = i; break; }
      }
      const restoFilas = filas.slice(iEncabezado + 1, finSegmentoReal);
      for (const fila of restoFilas) {
        const offsetFila = offsetTabla + fila.index! + fila[0].indexOf(fila[1]);
        const celdas = extraerCeldasDeFila(fila[1], offsetFila, offsetsIndices);
        if (celdas.length < 2) continue;
        for (const c of celdas) for (const idx of c.indicesParrafos) out.add(idx);
      }
    }
  }
  return out;
}

// ── Patrón 2: subrayados dentro de una misma oración ──────────────────────────────────────
// indiceRun es GLOBAL (posición entre TODOS los <w:t> del documento — lo que espera
// rellenarRunPorIndice para editar). indiceParrafo ubica en qué párrafo cae (para agrupar por
// formulario después). El CONTEXTO se arma con el texto de TODO el párrafo, no solo del run
// donde cae el blanco — en Word real, la etiqueta ("Proveedor:") y la raya de subrayado
// (`____`) casi siempre son runs SEPARADOS (distinto formato), así que mirar solo el run del
// blanco perdía la etiqueta y mostraba "(sin contexto)" aunque el párrafo sí la tuviera.
export interface CandidatoInline {
  indiceRun: number; indiceParrafo: number;
  textoRunOriginal: string; posEnTexto: number; largo: number; contexto: string;
  // Instrucción literal que el organismo dejó dentro del marcador ("Insertar RUT", "fecha",
  // "indicar en esta casilla el número del documento…") — ver listarBlancosInline / patrón 2b en
  // anexos-docx.ts. Cuando existe, es MEJOR pista que el contexto inferido: dice textualmente qué
  // va en esa casilla, así que se le pasa al motor de IA y se le muestra al humano tal cual.
  textoMarcador?: string;
  // El párrafo ENTERO donde vive el blanco, más dónde cae dentro de él — para que el modal pueda
  // mostrar la oración completa (pedido del usuario, caso real 1058086-43-LP26: con solo
  // "contexto" recortado a 60 caracteres, blancos de una declaración jurada corrida como "de ___
  // de ___" no se entendían sin abrir el Word).
  parrafoCompleto: string; posEnParrafo: number;
  // Cuántos caracteres ANTES del blanco son un rótulo-placeholder que hay que reemplazar JUNTO con
  // él ("Yo, NOMBRE APELLIDO ____" → se escribe sobre "NOMBRE APELLIDO ____", no después). Solo se
  // aplica si la casilla se llena sola; si queda pendiente no se borra nada. Ver
  // RE_PLACEHOLDER_ANTES_DEL_BLANCO.
  absorbeAntes?: number;
  // Campo de la ficha resuelto por la ESTRUCTURA del documento, igual que el `campoFijo` de las
  // celdas: un "NOMBRE_____" / "R.U.T. _____" pegado al bloque de "FIRMA REPRESENTANTE LEGAL" es,
  // sin ninguna ambiguedad, el dato de ESA persona. Ver asignarCamposDeBloqueFirmaInline.
  campoFijo?: string;
  // PIE DE FIRMA ROTULADO: el texto del parrafo de ABAJO cuando este blanco es una raya sola y lo
  // que sigue es el nombre del dato que va escrito sobre ella ("NOMBRE EMPRESA"). Ver el bloque de
  // LARGO_MAX_ROTULO_DEBAJO mas abajo y su uso en campoDeBlancoInline (anexos-determinista.ts).
  rotuloDebajo?: string;
  // ETIQUETA EN SU PROPIO PÁRRAFO ARRIBA: el organismo separa "Plazo Máximo de Entrega en días
  // hábiles:" en su propio párrafo, deja un párrafo vacío de por medio (puro espaciado visual), y
  // recién en el siguiente pone el blanco ("_____10_____ días hábiles"). Ver rotuloArribaDelBlanco.
  rotuloArriba?: string;
}

// BUG REAL (28-ago-2026, reportado por el usuario como "cuando pide 3 veces el correo lo pone una
// sola vez"; medido después en 67 casillas de 1.216, sobre 179 documentos): `indiceRun` tenía DOS
// definiciones distintas que no calzaban entre sí.
//
//   · Acá se contaban los <w:t> RECORRIENDO PÁRRAFOS. Ese regex de párrafo es no-greedy y NO
//     soporta <w:p> ANIDADOS — y los hay: un cuadro de texto (<w:txbxContent>) trae sus propios
//     párrafos DENTRO del párrafo ancla. El match del párrafo externo se corta en el `</w:p>` del
//     interno, así que todos los <w:t> que venían después, hasta el cierre real, NO SE CONTABAN.
//   · `rellenarRunPorIndice` (anexos-docx.ts), que es quien ESCRIBE, cuenta los <w:t> de TODO el
//     documento de corrido.
//
// Desde el primer cuadro de texto los dos índices quedaban corridos, y de ahí en adelante cada
// escritura caía en un run EQUIVOCADO: el marcador original quedaba intacto (nadie lo tocó) y el
// dato se escribía encima de otro texto cualquiera. En 1491-16-LE26 eso dejó literalmente
// "Santiago Osvaldo López Palavecino o>" en medio de un párrafo ajeno. No era una casilla sin
// llenar: era el dato escrito en el lugar incorrecto, que es bastante peor.
//
// El arreglo es que exista UNA sola definición: `indiceRun` ES la posición del <w:t> en la lista
// global del documento, con el MISMO regex que usa quien escribe. Los párrafos se siguen usando
// para el contexto y para `indiceParrafo`, pero ya no para numerar los runs.
// El PIE DE FIRMA ROTULADO: una raya sola en su propio párrafo y, DEBAJO, el nombre del dato que
// va escrito sobre ella ("____________" / "NOMBRE EMPRESA"). Reportado por el usuario el
// 1-sep-2026 con captura (ANEXO N°2, declaración jurada de Cholchol): la tabla de cierre tiene dos
// columnas, "NOMBRE EMPRESA" y "FIRMA REPRESENTANTE LEGAL", cada una con su raya arriba — la de
// firma sí se detectaba (es una línea de firma), la de la empresa quedaba vacía para siempre.
// Es el ESPEJO del patrón 1 (etiqueta arriba, blanco abajo) y no lo cubría ningún detector: el
// blanco no tiene nada a su izquierda, así que `campoDeBlancoInline` lo descartaba de entrada.
//
// Condiciones para tomar el párrafo de abajo como rótulo (todas, a propósito estrechas):
//  · el párrafo del blanco es SOLO la raya (nada de texto alrededor);
//  · el de abajo es corto, sin blanco propio (si tuviera, sería otra casilla, no un rótulo);
//  · no menciona firma ni timbre — ahí va la IMAGEN de la firma, no texto, y escribir el nombre de
//    la empresa sobre la línea donde tiene que ir la firma sería peor que dejarla vacía.
// Aun cumpliéndolas, el rótulo solo resuelve por el DICCIONARIO cerrado (ver campoDeBlancoInline):
// si no calza con un campo conocido, la casilla queda pendiente como antes.
const LARGO_MAX_ROTULO_DEBAJO = 60;
// La MISMA pregunta que RE_LEYENDA_FIRMA ("¿este texto habla de la firma?"), más el timbre. Tener
// dos definiciones distintas fue un bug real (2-sep-2026): "FRIMA OFERENTE / REPRESENTANTE LEGAL"
// era leyenda de firma para detectarLineasFirma (por "representante legal") y NO lo era para el
// rótulo de la raya (por el typo), así que la raya de firma se ofrecía como casilla de texto y el
// documento se quedaba sin lugar donde firmar.
const RE_ROTULO_ES_FIRMA = /f[ir]{2}ma|representante\s+legal|persona\s+natural|timbre/i;
const RE_SOLO_RAYA = /^[\s_.…]+$/;

// Variante de RE_ROTULO_ES_FIRMA SOLO para rotuloArribaDelBlanco (ver más abajo) — a diferencia del
// rótulo DEBAJO de una raya (rotuloEmparejadoDeRaya, arriba), donde "REPRESENTANTE LEGAL"/"PERSONA
// NATURAL" a secas SIEMPRE es un caption de firma, el rótulo ARRIBA de un blanco es, la mayoría de
// las veces, la etiqueta completa de un campo real que PIDE UN DATO de esa persona —"NOMBRE
// COMPLETO REPRESENTANTE LEGAL:", "RUT REPRESENTANTE LEGAL:", "CARGO REPRESENTANTE LEGAL:"— con la
// frase pegada al FINAL, no sola. BUG REAL (FORMATOS_ADMINISTRATIVOS.docx, 15-sep-2026, reportado
// por el usuario: "duplica las cosas... tampoco me lee el nombre del proyecto"): "NOMBRE COMPLETO
// REPRESENTANTE LEGAL:" quedaba "(sin contexto)" porque RE_ROTULO_ES_FIRMA (pensado para el caption
// DEBAJO de una raya de firma) descartaba cualquier mención de "representante legal", sin importar
// si venía sola (ahí sí es un caption de firma) o con un dato real pegado adelante. Solo se excluye
// acá cuando la frase aparece SOLA (nada de dato adelante, que en la práctica siempre es un caption
// de firma) o cuando además menciona firma/timbre explícitamente.
const RE_ROTULO_SOLO_REPRESENTANTE = /^representante(?:s)?\s*(?:\(s\))?\s+legal(?:es)?$|^persona\s+natural$/i;
function esRotuloDeFirmaArribaDelBlanco(texto: string): boolean {
  if (/f[ir]{2}ma|timbre/i.test(texto)) return true;
  return RE_ROTULO_SOLO_REPRESENTANTE.test(texto.replace(/\s*:\s*$/, '').trim());
}

/**
 * El rótulo que le corresponde a la raya del párrafo `indice`, EMPAREJADO POR POSICIÓN. Un pie de
 * firma de dos columnas no alterna raya/rótulo: pone primero las dos rayas y después los dos
 * rótulos —"______" "______" "NOMBRE EMPRESA" "FIRMA REPRESENTANTE LEGAL"—, así que el rótulo de
 * una raya es el que ocupa SU MISMO lugar en la corrida de rótulos, no el párrafo de al lado (que
 * ahí es la otra raya). Con una sola raya y su rótulo debajo —el caso corriente— da exactamente lo
 * mismo que mirar el párrafo siguiente.
 *
 * Devuelve '' salvo que la estructura calce EXACTA (tantos rótulos como rayas, todos cortos, sin
 * blancos propios y sin vacíos en medio): sin esa correspondencia 1:1, emparejar sería adivinar.
 * La usan los dos lados del mismo patrón — detectarBlancosInline (para saber qué dato va escrito
 * sobre la raya) y detectarLineasFirma (para NO reservar para la imagen una raya que es de texto).
 */
/**
 * ¿Esta raya es la CONTINUACIÓN del campo del renglón de arriba? Caso real (FORMATO N°1 de
 * Chimbarongo, 2-sep-2026): el organismo deja dos renglones para un nombre largo —
 *     "NOMBRE O RAZÓN SOCIAL DEL PROPONENTE: ______________"
 *     "______________"
 * — y el segundo renglón se ofrecía como una casilla más, vacía y sin ninguna etiqueta que
 * explicara qué escribir ahí. No es un campo: es el mismo campo que sigue.
 *
 * Se exige que el párrafo de arriba TENGA texto (o sea, es un campo rotulado, no otra raya suelta
 * de un pie de firma de dos columnas) y que TERMINE en su propia raya — que es lo que hace de esto
 * un renglón partido y no dos casillas distintas.
 */
export function esContinuacionDeLaRayaDeArriba(textoDe: (i: number) => string, indice: number): boolean {
  const propio = textoDe(indice);
  if (!propio || !RE_SOLO_RAYA.test(propio)) return false;
  const arriba = textoDe(indice - 1);
  if (!arriba || RE_SOLO_RAYA.test(arriba)) return false;
  return RE_TIENE_BLANCO_PROPIO.test(arriba.slice(-30));
}

export function rotuloEmparejadoDeRaya(textoDe: (i: number) => string, indice: number): string {
  const esRaya = (i: number) => { const t = textoDe(i); return !!t && RE_SOLO_RAYA.test(t); };
  let inicio = indice;
  while (inicio > 0 && esRaya(inicio - 1)) inicio--;
  let fin = indice;
  while (esRaya(fin + 1)) fin++;
  const cuantasRayas = fin - inicio + 1;
  const rotulos: string[] = [];
  for (let i = fin + 1; i < fin + 1 + cuantasRayas; i++) {
    const t = textoDe(i);
    if (!t || t.length > LARGO_MAX_ROTULO_DEBAJO || RE_TIENE_BLANCO_PROPIO.test(t)) break;
    rotulos.push(t);
  }
  if (rotulos.length !== cuantasRayas) return '';
  return rotulos[indice - inicio] || '';
}

// BUG REAL (medido 1-sep-2026 con el banco de 300 anexos: "(sin contexto)" era, con diferencia, la
// categoría más grande de casillas sin resolver — 238 de 2.170). Muestreado contra 3 documentos
// reales (2448-120-LE26, 2018-27-LP26, 2408-162-LE26): en 3 de 4 casos la etiqueta SÍ existía,
// visible para cualquier humano, uno o dos párrafos arriba del blanco — el organismo la puso en su
// propio párrafo y dejó un párrafo vacío de por medio (puro espaciado visual) antes de la línea del
// blanco:
//   "Plazo Máximo de Entrega en días hábiles:"  /  ""  /  "_____10_____ días hábiles"
// El párrafo del blanco YA trae texto propio ("días hábiles"), así que no es una raya pura y
// `rotuloEmparejadoDeRaya` (que mira ABAJO) nunca se activa para este caso — y el patrón 2 solo
// arma el contexto con texto DENTRO del mismo párrafo, que acá no tiene nada antes del blanco.
// Sube hasta LIMITE_SALTOS_ROTULO_ARRIBA párrafos saltando los VACÍOS (puro espaciado) y se detiene
// en el primer párrafo con texto — lo usa solo si es corto y no habla de firma (misma exigencia que
// rotuloEmparejadoDeRaya); si ese párrafo no calza, no sigue subiendo: más allá ya no es de fiar que
// describa este blanco en particular.
const LIMITE_SALTOS_ROTULO_ARRIBA = 3;
export function rotuloArribaDelBlanco(textoDe: (i: number) => string, indiceParrafo: number): string {
  let i = indiceParrafo - 1;
  let saltos = 0;
  while (i >= 0 && saltos < LIMITE_SALTOS_ROTULO_ARRIBA) {
    const t = textoDe(i);
    if (!t) { i--; saltos++; continue; }
    if (RE_TIENE_BLANCO_PROPIO.test(t) || esRotuloDeFirmaArribaDelBlanco(t)) return '';
    return esEtiquetaDeCampo(t) ? t.replace(/\s*:\s*$/, '') : '';
  }
  return '';
}

export function detectarBlancosInline(xml: string): CandidatoInline[] {
  const out: CandidatoInline[] = [];
  // La lista que MANDA: mismo patrón, carácter por carácter, que rellenarRunPorIndice.
  const runsGlobales = [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)];
  const parrafos = [...xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)];
  // Puntero que avanza junto con los párrafos: los dos arreglos vienen en orden de documento y
  // matchAll nunca devuelve matches solapados, así que alcanza con recorrerlos una sola vez.
  let puntero = 0;

  // Texto plano de un párrafo por índice — solo se usa para mirar el rótulo de ABAJO, así que se
  // calcula bajo demanda en vez de precomputar el documento entero.
  const textoDeParrafo = (i: number): string => {
    const m = parrafos[i];
    if (!m) return '';
    return [...m[1].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(x => decodificarXml(x[1])).join('').trim();
  };

  // Un rótulo de FIRMA no es una casilla de texto: ahí va la IMAGEN (lo maneja detectarLineasFirma).
  // Y tampoco lo es una raya que tiene la leyenda de firma ARRIBA, aunque debajo lleve un rótulo
  // que nombre un dato: "Firma del oferente…" / "______" / "NOMBRE DEL OFERENTE" es un bloque de
  // firma con su caption, no una casilla donde escribir la razón social (BUG REAL 1-sep-2026: la
  // razón social se escribía justo encima de la línea donde tiene que ir la firma, y de paso el
  // documento se quedaba sin ningún lugar donde firmar).
  const rotuloDeLaRaya = (indice: number): string => {
    const arriba = textoDeParrafo(indice - 1);
    if (arriba && RE_ROTULO_ES_FIRMA.test(arriba)) return '';
    const propio = rotuloEmparejadoDeRaya(textoDeParrafo, indice);
    return propio && !RE_ROTULO_ES_FIRMA.test(propio) && esEtiquetaDeCampo(propio) ? propio : '';
  };

  parrafos.forEach((parMatch, indiceParrafo) => {
    const desde = parMatch.index ?? 0;
    const hasta = desde + parMatch[0].length;
    while (puntero < runsGlobales.length && (runsGlobales[puntero].index ?? 0) < desde) puntero++;
    const indicesDeEsteParrafo: number[] = [];
    for (let i = puntero; i < runsGlobales.length && (runsGlobales[i].index ?? 0) < hasta; i++) indicesDeEsteParrafo.push(i);

    // DECODIFICADO (ver decodificarXml): las posiciones que se calculan acá son las mismas que
    // usa rellenarRunPorIndice para escribir, y ese también decodifica antes de editar.
    const runsDelParrafo = indicesDeEsteParrafo.map(i => decodificarXml(runsGlobales[i][1]));
    const textoParrafoCompleto = runsDelParrafo.join('');
    // Ver el comentario de LARGO_MAX_ROTULO_DEBAJO: el rótulo de esta raya vive DEBAJO, y solo
    // cuando el párrafo es una raya pelada.
    const rotuloDebajo = RE_SOLO_RAYA.test(textoParrafoCompleto) ? rotuloDeLaRaya(indiceParrafo) : '';
    // Ver rotuloArribaDelBlanco: el rótulo vive en su propio párrafo ARRIBA, con o sin párrafos
    // vacíos de espaciado de por medio. Solo se USA más abajo cuando el contexto DENTRO del propio
    // párrafo salió vacío — si ya hay contexto propio, este cómputo simplemente no se toca.
    const rotuloArriba = rotuloArribaDelBlanco(textoDeParrafo, indiceParrafo);
    let offsetAcumulado = 0;
    let posicionEnParrafo = 0;

    for (const texto of runsDelParrafo) {
      const indiceRunGlobal = indicesDeEsteParrafo[posicionEnParrafo++];
      for (const b of listarBlancosInline(texto)) {
        const posGlobalEnParrafo = offsetAcumulado + b.posEnTexto;
        const previo = textoParrafoCompleto.slice(0, posGlobalEnParrafo);
        // "_{4,}" (el mismo umbral de listarBlancosInline) también corta el contexto — sin esto,
        // dos campos "Etiqueta: ____" seguidos en el mismo párrafo ("Nombre: ____Cargo: ____")
        // dejaban la corrida de guiones del campo ANTERIOR pegada al contexto del siguiente, y el
        // slice(-60) a ciegas cortaba la etiqueta a la mitad ("Cargo:" salía como "rgo:", caso
        // real 1058086-43-LP26, ANEXO N°8).
        // También corta en un MARCADOR anterior (patrón 2b) y en una línea de puntos (ASCII o el
        // carácter elipsis "…", que Word suele meter como un solo glifo en vez de tres puntos —
        // ver RE_RAYAS en anexos-docx.ts), por la misma razón que corta en "_{4,}": el marcador o
        // la raya de la casilla previa no son contexto de esta.
        const contexto = (previo.split(/[,.;]|\(\*+\)|_{4,}|…+|>>|\]/).pop() || previo).trim().slice(-60);
        // Cuánto espacio se recorta por la izquierda al hacer trim() — para correr posEnParrafo
        // en la misma medida y que siga apuntando al blanco real dentro del texto YA recortado.
        const recorteIzquierdo = textoParrafoCompleto.length - textoParrafoCompleto.trimStart().length;
        // El rótulo se busca dentro del MISMO run que el blanco: `posEnTexto`/`largo` son
        // coordenadas de run (es lo que edita rellenarRunPorIndice), así que absorber texto que
        // vive en otro run correría la escritura a un lugar equivocado.
        const rotuloPegado = absorbeAntesDelBlanco(texto, b.posEnTexto);
        // «(NOMBRE DEL PROPONENTE O REPRESENTANTE LEGAL)» en SU PROPIO párrafo, justo bajo la línea donde se
        // escribe el nombre (4844-24-LE26, Anexo N°3): es el pie de esa línea, no una casilla. Tratarlo como
        // marcador borraba el rótulo y repetía el nombre debajo. Solo si el paréntesis ocupa todo el párrafo
        // y el párrafo de arriba (saltando vacíos) termina en una raya o línea de puntos.
        if (b.textoMarcador && textoParrafoCompleto.trim().startsWith('(') && b.largo >= textoParrafoCompleto.trim().length - 1) {
          let arriba = '';
          for (let k = 1; k <= 3 && !arriba; k++) arriba = (textoDeParrafo(indiceParrafo - k) || '').trim();
          if (/(?:_{4,}|\.{4,}|…{2,})\s*[,.;:]?\s*$/.test(arriba)) continue;
        }
        out.push({
          indiceRun: indiceRunGlobal, indiceParrafo,
          textoRunOriginal: texto, posEnTexto: b.posEnTexto, largo: b.largo,
          ...(rotuloPegado ? { absorbeAntes: rotuloPegado } : {}),
          // Con la raya sola, el ROTULO DE ABAJO es el unico contexto que existe — mostrarlo (en la
          // pantalla y en el prompt de la IA) es bastante mejor que "(sin contexto)", que no le
          // dice nada ni al usuario ni al modelo. El ROTULO DE ARRIBA es el mismo respaldo para
          // cuando la etiqueta vive en su propio párrafo antes del blanco (ver rotuloArribaDelBlanco).
          // El "(Sí/No)" va PRIMERO: con "Mi representada ___ (SÍ/NO) posee…" (1414396-26-LP26) el
          // contexto de la izquierda existe pero engaña — la casilla es la pregunta de la derecha.
          contexto: rotuloDeSiNo(textoParrafoCompleto, posGlobalEnParrafo + b.largo) || contexto || rotuloDebajo || rotuloArriba || '(sin contexto)',
          parrafoCompleto: textoParrafoCompleto.trim(),
          posEnParrafo: Math.max(0, posGlobalEnParrafo - recorteIzquierdo),
          ...(b.textoMarcador ? { textoMarcador: b.textoMarcador } : {}),
          ...(rotuloDebajo ? { rotuloDebajo } : {}),
          ...(!contexto && !rotuloDebajo && rotuloArriba ? { rotuloArriba } : {}),
        });
      }
      offsetAcumulado += texto.length;
    }
  });
  return out;
}

// "Que, él o ella, o su representada, ___ (Sí/No) tiene programas de integridad…": la coma corta el
// contexto de la izquierda y no queda nada, pero la PREGUNTA vive a la derecha del blanco. Se usa
// ese trecho como rótulo ("(Sí/No) tiene programas de integridad y ética empresarial") en vez de
// "(sin contexto)", que no le dice nada al asistente que tiene que responderla a mano.
function rotuloDeSiNo(textoParrafo: string, finDelBlanco: number): string {
  const despues = textoParrafo.slice(finDelBlanco).trim();
  return /^\(\s*s[ií]\s*\/\s*no\s*\)/i.test(despues) ? despues.slice(0, 60).trim() : '';
}

// ── Fecha partida en 3 casillas — resuelto DETERMINISTA, sin pasar por la IA ──────────────────
// BUG REAL (608-156-LP26, "Viña del Mar, ___ de ________________ de ________" repetido 5 veces en
// el mismo documento): es SIEMPRE la fecha de hoy, en el mismo orden (día/mes/año), sin excepción
// — no hay nada que "decidir" ahí. Dejárselo a la IA, aun con el prompt explícito, dio dos fallas
// reales corriendo contra el documento: 1) escribió el MES EN NÚMERO ("08") en la casilla que va
// en palabra ("agosto") — formato equivocado para una declaración jurada chilena; 2) con las 5
// ocurrencias casi idénticas en el mismo documento, la categorización se mezcló entre ellas —
// el valor del DÍA apareció en la casilla del MES en una de las 5. Mismo criterio que
// detectarAvisoNoAplica: cuando la respuesta correcta NUNCA depende del contexto del documento,
// resolverla en código es más confiable que pedírsela al modelo.
// 'anio_2digitos': el SIGLO ya viene impreso en la plantilla y la casilla solo espera los dos
// últimos dígitos — ver RE_CONECTOR_DE_CON_SIGLO más abajo.
export type RolFechaTriplete = 'dia' | 'mes_numero' | 'mes_palabra' | 'anio' | 'anio_2digitos' | 'anio_1digito';

// Una línea de fecha siempre es corta ("Viña del Mar, ___ de ___ de ___" son ~55 caracteres). El
// tope descarta un párrafo de declaración jurada larga que solo por casualidad tenga dos "de"
// sueltos entre blancos no relacionados con una fecha.
const LARGO_MAX_LINEA_FECHA = 120;
const RE_CONECTOR_DE = /^de$/i;
// BUG REAL (18-ago-2026, caso 2296-48-LE26, Municipalidad de Conchalí — los 7 formatos del pliego
// cierran igual): "CONCHALÍ,……….DE…………………………DE  20…….." — el SIGLO ("20") viene impreso en la
// plantilla y la casilla del año solo espera los dos últimos dígitos. El conector entre el mes y
// el año no es "de" sino "de 20", así que RE_CONECTOR_DE fallaba y el triplete entero se caía: la
// fecha quedaba pendiente en LOS SIETE anexos del documento. Escribir el año completo ahí daría
// "20 2026" en el papel, así que este caso tiene su propio rol (ver valorTripleteFecha).
const RE_CONECTOR_DE_CON_SIGLO = /^del?\s*(?:19|20)$/i;
// Variante del mismo pliego (2296-48-LE26, FORMATOS Nº1-B y Nº2): el organismo imprimió TRES
// dígitos ("DE  202") y dejó el último para escribir a mano. Se acepta hasta 3 dígitos y NUNCA 4:
// con el año completo impreso ("DE 2026") el blanco que sigue ya no es el año, es otra cosa, y
// completarlo con "" (los últimos 0 dígitos) sería silenciosamente escribir nada donde el humano
// sí tiene que decidir algo.
const RE_CONECTOR_DE_CON_DECADA = /^del?\s*(?:19|20)\d$/i;
// BUG REAL (31-ago-2026, 1042-9-LE26, F4 "Declaración Jurada Simple"): "…del mes de septiembre
// del 20___" — acá el conector es "del" (de + el), no "de", porque la frase completa dice "…del
// mes de <mes> del <año>". La "l" de más hacía que RE_CONECTOR_DE_CON_SIGLO no matcheara y el
// triplete se caía entero — el mismo síntoma del caso Conchalí, con una palabra distinta.

// Clave = `${indiceRun}:${posEnTexto}`, el mismo formato que usa el resto del pipeline
// (resolverAnexoConIA, generarAnexoFinal) para identificar un blanco inline único.
// Además del trío completo (día/mes/año los tres en blanco), hay un segundo formato real, igual
// de determinista: el AÑO ya viene IMPRESO en el propio documento y solo el día y el mes quedan en
// blanco — "Los Vilos, ____________de_______________2026" (caso real 3713-7-LE26, 6 ocurrencias en
// el mismo documento). Se exige que justo después del segundo blanco aparezca un año de 4 dígitos
// (19xx/20xx) suelto — sin eso, "de" es una palabra demasiado común como para bastar por sí sola.
// BUG REAL (1-sep-2026, ANEXO 3 de Cholchol, reportado con captura): "En ______, a __ del mes
// _______ del año______" — la CIUDAD sí se completó, pero día, mes y año quedaron los tres en
// blanco. El organismo no separa con "de" sino que nombra la unidad: "del mes" entre el día y el
// mes, "del año" entre el mes y el año. RE_CONECTOR_DE exige exactamente "de", así que el trío se
// caía entero. Es la MISMA fecha de siempre (la de presentación de la oferta), solo rotulada
// distinto — cuarta forma registrada de escribir la fecha en un anexo chileno.
// Se acepta también el siglo/década ya impresos ("del año 20___"), igual que las otras formas.
// «a ____ días del mes de ____ del año ____» (declaración jurada tipo notarial: 4844-24-LE26, 1002588-102-LP26): el «días» es parte del conector.
const RE_CONECTOR_DEL_MES = /^(?:d[ií]as?\s+)?del?\s+mes(?:\s+de)?$/i;
const RE_CONECTOR_DEL_ANIO = /^del?\s+a[nñ]o(?:\s*(?:19|20)\d{0,2})?$/i;
const RE_CONECTOR_DEL_ANIO_CON_SIGLO = /^del?\s+a[nñ]o\s*(?:19|20)$/i;
const RE_CONECTOR_DEL_ANIO_CON_DECADA = /^del?\s+a[nñ]o\s*(?:19|20)\d$/i;
const RE_ANIO_IMPRESO = /\b(19|20)\d{2}\b/;
const LARGO_COLA_ANIO = 20;

export function detectarTripletesFecha(blancos: CandidatoInline[]): Map<string, RolFechaTriplete> {
  const out = new Map<string, RolFechaTriplete>();
  const porParrafo = new Map<number, CandidatoInline[]>();
  for (const b of blancos) {
    if (!porParrafo.has(b.indiceParrafo)) porParrafo.set(b.indiceParrafo, []);
    porParrafo.get(b.indiceParrafo)!.push(b);
  }
  for (const grupoSinOrdenar of porParrafo.values()) {
    if (grupoSinOrdenar.length < 2) continue;
    const grupo = [...grupoSinOrdenar].sort((a, b) => a.posEnParrafo - b.posEnParrafo);
    const texto = grupo[0].parrafoCompleto;
    // Un párrafo largo (la declaración entera: «En ___ a ___ días del mes de ___ del año ___ comparece…») solo se
    // mira si el conector nombra expresamente «del mes»; con un simple «de» seguiría siendo demasiado ambiguo.
    const parrafoLargo = texto.length > LARGO_MAX_LINEA_FECHA;
    let i = 0;
    while (i < grupo.length) {
      // Trío: día / mes / año, los tres en blanco — se intenta PRIMERO (más específico: dos
      // conectores en vez de uno) para no dejar que la dupla se coma el primer par de un trío.
      if (i + 2 < grupo.length) {
        const [b1, b2, b3] = [grupo[i], grupo[i + 1], grupo[i + 2]];
        const conector1 = texto.slice(b1.posEnParrafo + b1.largo, b2.posEnParrafo).trim();
        const conector2 = texto.slice(b2.posEnParrafo + b2.largo, b3.posEnParrafo).trim();
        const esBarra = conector1 === '/' && conector2 === '/';
        // "de" (lo de siempre) o "del mes" (forma de Cholchol) sirven igual para separar el día del
        // mes: lo que importa es que el conector diga que lo que sigue es el MES, no cómo lo rotula.
        const abreMes = RE_CONECTOR_DE.test(conector1) || RE_CONECTOR_DEL_MES.test(conector1);
        const esDe = abreMes && (RE_CONECTOR_DE.test(conector2) || RE_CONECTOR_DEL_ANIO.test(conector2));
        const esDeConSiglo = abreMes && (RE_CONECTOR_DE_CON_SIGLO.test(conector2) || RE_CONECTOR_DEL_ANIO_CON_SIGLO.test(conector2));
        const esDeConDecada = abreMes && (RE_CONECTOR_DE_CON_DECADA.test(conector2) || RE_CONECTOR_DEL_ANIO_CON_DECADA.test(conector2));
        if ((esBarra || esDe || esDeConSiglo || esDeConDecada) && (!parrafoLargo || RE_CONECTOR_DEL_MES.test(conector1))) {
          out.set(`${b1.indiceRun}:${b1.posEnTexto}`, 'dia');
          out.set(`${b2.indiceRun}:${b2.posEnTexto}`, esBarra ? 'mes_numero' : 'mes_palabra');
          out.set(`${b3.indiceRun}:${b3.posEnTexto}`,
            esDeConSiglo ? 'anio_2digitos' : esDeConDecada ? 'anio_1digito' : 'anio');
          i += 3;
          continue;
        }
      }
      // Dupla: día / mes, con el año ya impreso a continuación.
      if (!parrafoLargo && i + 1 < grupo.length) {
        const [b1, b2] = [grupo[i], grupo[i + 1]];
        const conector = texto.slice(b1.posEnParrafo + b1.largo, b2.posEnParrafo).trim();
        const cola = texto.slice(b2.posEnParrafo + b2.largo, b2.posEnParrafo + b2.largo + LARGO_COLA_ANIO);
        if ((RE_CONECTOR_DE.test(conector) || RE_CONECTOR_DEL_MES.test(conector)) && RE_ANIO_IMPRESO.test(cola)) {
          out.set(`${b1.indiceRun}:${b1.posEnTexto}`, 'dia');
          out.set(`${b2.indiceRun}:${b2.posEnTexto}`, 'mes_palabra');
          i += 2;
          continue;
        }
      }
      i++;
    }
  }
  return out;
}

// ── Alternativa excluyente en prosa: "___registra..." / "___no registra..." — DETERMINISTA ──────
// BUG REAL (4999-8-LE26, "ANEXO N°4-A", encontrado 6-ago-2026 corriendo el banco de pruebas contra
// licitaciones reales): una declaración jurada ofrece DOS blancos, cada uno al principio de su
// propio párrafo, para que el oferente marque una X en la alternativa que le aplica — la MISMA
// frase repetida, una vez en positivo y otra negada con "no":
//   "___registra saldos insolutos de remuneraciones..."
//   "___no registra saldos insolutos de remuneraciones..."
// No es un dato que salga de la ficha de empresa: es una decisión que el oferente declara sobre sí
// mismo (nadie puede saber si tiene deudas laborales mirando su razón social). Dejárselo a la IA
// dio un resultado INCONSISTENTE entre corridas del mismo documento: a veces las dos casillas
// quedaban pendientes (correcto), otras la IA escribió la razón social en una de las dos —un dato
// real, pero del tipo equivocado, en una declaración jurada— solo porque el AGRUPAMIENTO en lotes
// de 8 le tocó distintos vecinos de un lote a otro (con temperature:0 cada llamada es estable, pero
// qué candidatos comparten lote con este par no lo es). Mismo criterio que detectarTripletesFecha:
// cuando la respuesta NUNCA puede salir de la ficha, resolverlo en código —mandándolo derecho a
// "hay que decidirlo"— es más confiable que dejar que la IA adivine lote a lote.
const LARGO_MAX_ALTERNATIVA = 400;
const RE_NEGACION_INICIAL = /^no\s+/i;
// El blanco tiene que vivir prácticamente al INICIO de su párrafo (excluyendo un posible espacio
// previo) — así una negación cualquiera en medio de una oración larga no dispara nada; el patrón
// real siempre abre la frase con la casilla a marcar.
const POS_MAX_INICIO_PARRAFO_ALTERNATIVA = 3;

function normalizarParaComparar(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}

// Devuelve las claves (`${indiceRun}:${posEnTexto}`, mismo formato que usa el resto del pipeline)
// de los blancos que forman un par de alternativa excluyente — para que anexos-rellenar.ts los
// mande derecho a pendiente/decisión del usuario, sin pasar por la IA.
export function detectarAlternativasExcluyentes(blancos: CandidatoInline[]): Set<string> {
  const out = new Set<string>();
  const porParrafo = new Map<number, CandidatoInline[]>();
  for (const b of blancos) {
    if (!porParrafo.has(b.indiceParrafo)) porParrafo.set(b.indiceParrafo, []);
    porParrafo.get(b.indiceParrafo)!.push(b);
  }
  // Solo párrafos con UN blanco al inicio califican — un párrafo con varios blancos ya lo cubre
  // otro patrón (fecha partida, declaración jurada corrida con nombre/RUT/domicilio).
  const candidatoPorIndice = new Map<number, CandidatoInline>();
  for (const [indiceParrafo, grupo] of porParrafo) {
    if (grupo.length !== 1) continue;
    const [b] = grupo;
    if (b.posEnParrafo > POS_MAX_INICIO_PARRAFO_ALTERNATIVA) continue;
    if ((b.parrafoCompleto || '').length > LARGO_MAX_ALTERNATIVA) continue;
    candidatoPorIndice.set(indiceParrafo, b);
  }
  for (const [indiceParrafo, b1] of candidatoPorIndice) {
    // Solo mira el párrafo INMEDIATAMENTE siguiente — el patrón real siempre viene pegado, una
    // alternativa justo debajo de la otra.
    const b2 = candidatoPorIndice.get(indiceParrafo + 1);
    if (!b2) continue;
    const restoA = (b1.parrafoCompleto || '').slice(b1.posEnParrafo + b1.largo).trim();
    const restoB = (b2.parrafoCompleto || '').slice(b2.posEnParrafo + b2.largo).trim();
    if (!restoA || !restoB) continue;
    // ¿Es B la negación de A, o A la negación de B? El orden positivo→negado es lo habitual en
    // estas declaraciones, pero no se asume — se prueban los dos sentidos.
    const esNegacion =
      (RE_NEGACION_INICIAL.test(restoB) && normalizarParaComparar(restoB.replace(RE_NEGACION_INICIAL, '')) === normalizarParaComparar(restoA))
      || (RE_NEGACION_INICIAL.test(restoA) && normalizarParaComparar(restoA.replace(RE_NEGACION_INICIAL, '')) === normalizarParaComparar(restoB));
    if (!esNegacion) continue;
    out.add(`${b1.indiceRun}:${b1.posEnTexto}`);
    out.add(`${b2.indiceRun}:${b2.posEnTexto}`);
  }
  return out;
}

// ── Patrón 5: "Etiqueta:" sin nada después, el valor va en la misma línea ─────────────────
// Ver rellenarFinDeParrafo() en anexos-docx.ts para el caso real que lo motiva (FORMULARIO N°2 de
// 4291-38-LP26: "Nombre o Razón Social       :" y "RUT:", párrafos sueltos sin celda ni subrayado).
//
// A propósito NO alimenta la lista de pendientes del modal: cualquier título que termine en dos
// puntos ("OFERTA ECONÓMICA:", "INTEGRANTES DE LA UTP:") calza con esta forma, y ofrecerlos todos
// llenaría la pantalla de campos que no existen. Solo se usa para AUTO-completar cuando el
// diccionario reconoce la etiqueta con certeza — si no la reconoce, el párrafo queda intacto.
// Una ETIQUETA de campo es una FRASE NOMINAL corta ("RUT:", "Nombre o Razón Social:", "FIRMA
// REPRESENTANTE LEGAL:", "N° de Teléfono:"). Un párrafo que TAMBIÉN termina en ":" pero es una
// ORACIÓN no es un campo: es el texto legal que introduce lo que viene abajo.
//
// BUG REAL GRAVE (1227338-6-LE26, visto en el .docx entregado al usuario): el patrón 5 tomó
// "El oferente que suscribe declara bajo juramento que:" y "Asimismo declara que:" como si fueran
// etiquetas de campo, y como el patrón 5 SÍ autocompleta (nunca queda visible como pendiente,
// ver el comentario de arriba), la IA les pegó el RUT del representante al final:
//   "El oferente que suscribe declara bajo juramento que: 6.736.698-0"
// dentro de una declaración jurada real. Un dato inventado en medio del texto legal es el peor
// resultado posible del sistema — peor que dejarlo en blanco.
//
// Dos filtros, los dos deterministas y baratos:
//  · Cantidad de palabras: una frase nominal corta, aunque sea COMPUESTA ("Firma Persona Natural o
//    Firma Representante Legal", 7 palabras — caso real 4928-14-LP26, ver BUG REAL abajo), no pasa
//    de ~9 palabras.
//  · Vocabulario que SOLO aparece en oraciones (verbos declarativos, conectores, "que"):
//    una frase nominal no los usa nunca.
//
// BUG REAL (4928-14-LP26, Carabineros de Chile, 7-ago-2026): la leyenda de firma cubre los DOS
// casos posibles ("Firma Persona Natural O Firma Representante Legal") en una sola línea en vez de
// la forma corta de un solo caso ("FIRMA REPRESENTANTE LEGAL", 3 palabras) — con el tope viejo (6)
// esEtiquetaDeCampo la rechazaba por "muy larga" (7 palabras), el Caso C de detectarLineasFirma
// (línea 1237) nunca disparaba, y el documento salía SIN FIRMA pese a tener el hueco vacío listo
// arriba — el motor de IA nunca llega a intervenir acá, es puro conteo de palabras. El bloqueo por
// vocabulario de oración (RE_PALABRA_DE_ORACION, más abajo) sigue intacto: "El oferente que
// suscribe declara bajo juramento que:" (el caso que motivó el tope original, 1227338-6-LE26) cae
// por "que"/"suscribe"/"declara" sin importar cuántas palabras tenga — subir el tope no reabre esa
// puerta.
const MAX_PALABRAS_ETIQUETA = 9;
const RE_PALABRA_DE_ORACION = /\b(que|qué|cual|cuales|declaro|declara|declaran|declaramos|declarar|suscribe|suscrito|suscribo|siguiente|siguientes|continuaci[óo]n|manifiesta|manifiesto|expresa|se[ñn]ala|indica|informa|certifica|acredita|compromete|comprometo|obliga|acepta|acepto|conoce|conozco|entiende|solicita|adjunta|cumple|mediante|asimismo|adem[áa]s|por\s+medio|a\s+saber|lo\s+cual)\b/i;

export function esEtiquetaDeCampo(texto: string): boolean {
  const limpio = texto.replace(/\s*:\s*$/, '').trim();
  if (!limpio) return false;
  if (RE_PALABRA_DE_ORACION.test(limpio)) return false;
  return limpio.split(/\s+/).length <= MAX_PALABRAS_ETIQUETA;
}

// BUG REAL GRAVE (2-sep-2026, FORMATO N°6 PROGRAMAS DE INTEGRIDAD, 4328-32-LP26, reportado por el
// usuario con captura de "Nota:SÍ" pegado en el documento generado): "Nota:" es gramaticalmente
// una etiqueta corta y sin vocabulario de oración —RE_PALABRA_DE_ORACION no la para—, así que
// `esEtiquetaDeCampo` la deja pasar y `resolverAnexoConIA` la trata como una casilla real. La IA,
// con el contexto de un párrafo cercano sobre "programa de integridad (SI/NO)", adivinó "SÍ" y lo
// escribió pegado a la palabra "Nota" en el documento final — un dato inventado en medio de una
// aclaración del organismo, el mismo tipo de error que ya paró el BUG REAL GRAVE de 1227338-6-LE26
// más arriba, pero por una palabra SUELTA en vez de una oración completa.
// "Nota"/"Observación"/"Importante"/"Atención"/"Advertencia"/"Aviso" a secas SIEMPRE introducen una
// aclaración del organismo, nunca piden un dato al oferente — es la misma convención burocrática en
// cualquier anexo chileno. Van en su propio blocklist (no en RE_PALABRA_DE_ORACION) porque no son
// vocabulario de ORACIÓN: son sustantivos sueltos, la señal que los delata es el significado de la
// palabra completa, no que traigan un verbo declarativo adentro.
//
// BUG REAL (2-sep-2026, FORMULARIO D "DECLARACIÓN JURADA PROGRAMA DE INTEGRIDAD", 2704-67-LE26,
// reportado con captura: "OBS: me pone un SI lo cual no debe"): "OBS" es la abreviatura de
// "Observación" que el bloqueo de arriba no cubría — solo tenía la palabra completa. Mismo párrafo
// aislado al pie del documento ("OBS: "), misma IA de respaldo, mismo resultado inventado: "SÍ"
// pegado a la abreviatura, adivinado por el tema de "programa de integridad (SI/NO)" que domina el
// resto del documento.
const RE_ETIQUETA_ES_AVISO_DEL_ORGANISMO = /^(?:notas?|obs\.?|observaci[oó]n(?:es)?|importante|atenci[oó]n|advertencia|aviso|ojo)$/i;

// BUG REAL (7-sep-2026, FORMATO N°1 "IDENTIFICACIÓN DEL PROPONENTE", capturado por el usuario: "lo
// más importante, cuando salga fecha tiene que poner la fecha"): el pie de firma cierra con
// "Fecha," (un párrafo suelto, SIN dos puntos, SIN raya ni subrayado — el humano escribiría la
// fecha a mano después de la coma). El patrón exigía ":" exacto, así que esta forma —tan común como
// "Fecha:"— nunca generaba candidato: ni se autocompletaba ni aparecía pendiente, el párrafo
// quedaba intacto como si fuera texto fijo del formulario. La coma cumple exactamente el mismo rol
// estructural que los dos puntos (separa la etiqueta de dónde va la respuesta), así que se acepta
// como alternativa — nunca se activa por sí sola para un dato no reconocido: sigue dependiendo por
// completo de que el diccionario resuelva `limpio` con certeza (ver el comentario de arriba).
const RE_TERMINA_ETIQUETA = /[:,]\s*$/;
// «RUT N°» / «RUN Nº» sin dos puntos: el dato va a continuación, en la misma celda.
const RE_RUT_CON_NUMERO_AL_FINAL = /^\s*(?:r\.?\s*u\.?\s*[tn]\.?)\s*(?:n[°º.]+|nro\.?|n[uú]mero)\s*$/i;

// CASO REAL (2827-102-LE26, ANEXO N°1): el encabezado del formulario es «Nombre Licitación» en una
// línea centrada y «ID: ____» en la siguiente — sin dos puntos ni raya, así que no era casilla y el
// nombre de la licitación quedaba sin escribir. Solo estas tres etiquetas exactas valen sin dos
// puntos: nombran un dato de la licitación y no una oración.
const RE_NOMBRE_LICITACION_SUELTO = /^nombre\s+(?:de\s+(?:la\s+)?)?(?:licitaci[óo]n|proceso|proyecto)$/i;

// ── Rótulo SOLO en su celda, sin dos puntos ni celda vacía al lado ──────────────────────────
// Forma real (1057922-28-LP26, FORMULARIO Nº1A): «Teléfono | Correo Electrónico», «Giro | Fecha
// Escritura», y bajo «REPRESENTANTE LEGAL»: «Nombre | Rut». Cada celda trae SOLO el nombre del dato y
// el valor se escribe a continuación, en la misma celda. Sin «:» el patrón 5 no la veía y sin celda
// vacía tampoco el patrón 1: 16 datos del formulario quedaban invisibles, ni llenos ni pendientes.
// Solo nombres de dato conocidos (lista cerrada, el rótulo ENTERO) y nunca una fila de encabezado de
// columnas (la fila siguiente vacía: «Calle | Nº | Ciudad» sobre una fila en blanco). La etiqueta lleva
// el título de la sección de arriba («REPRESENTANTE LEGAL — Nombre») para saber de quién es el dato.
const RE_ROTULO_DE_DATO = /^(?:nombres?(?:\s+completo)?|apellidos?|r\.?\s*u\.?\s*t\.?|run|c[eé]dula(?:\s+de\s+identidad)?|cargo|profesi[oó]n|nacionalidad|tel[eé]fono(?:\s+(?:fijo|m[oó]vil|celular|de\s+contacto))?|fono|celular|m[oó]vil|correo(?:\s+electr[oó]nico)?|e-?\s?mail|giro|actividad(?:\s+econ[oó]mica)?|direcci[oó]n|domicilio|comuna|ciudad|regi[oó]n|fecha\s+(?:de\s+)?escritura(?:\s*\(si\s+procede\))?|notar[ií]a|banco(?:\s+con\s+(?:el\s+)?(?:que|cual)\s+opera)?|tipo\s+de\s+tributaci[oó]n|afecta\s+o\s+exenta|tipo\s+de\s+cuenta|n[º°o]\.?\s+de\s+cuenta)$/i;

// También «Etiqueta:» sola en su celda («Banco con que opera:», «Tipo de Tributación:», «Afecta o
// Exenta:», «Otros:»): el patrón 5 la descarta si el dato no está en la ficha, y en una celda de
// formulario eso es justo la casilla que hay que dejar para llenar a mano. Sin «marcar»/paréntesis:
// «Naturaleza Jurídica (marcar opción):» pide marcar en la celda de al lado, no escribir.
function esRotuloDeCelda(texto: string): boolean {
  if (RE_ROTULO_DE_DATO.test(texto.replace(/\s*:\s*$/, ''))) return true;
  if (!/:\s*$/.test(texto) || texto.length > 40 || /marcar|\(/i.test(texto)) return false;
  const limpio = texto.replace(/\s*:\s*$/, '').trim();
  // Todo en mayúsculas («DATOS DEL PROPONENTE:») es el título de un bloque, no un campo.
  return limpio.length >= 3 && /[a-záéíóúñ]/.test(limpio) && esEtiquetaDeCampo(limpio) && !RE_ETIQUETA_ES_AVISO_DEL_ORGANISMO.test(limpio);
}

export function detectarRotulosSolosEnCelda(xml: string): CandidatoCelda[] {
  const out: CandidatoCelda[] = [];
  const offsetsIndices = offsetsAIndices(xml);
  for (const tabla of iterarTablas(xml)) {
    const filas = [...tabla.cuerpo.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)];
    let seccion = '';
    filas.forEach((fila, iFila) => {
      const textos = textosDeFila(fila[1]);
      // Fila de título de sección (una sola celda con texto que no es un dato): da el contexto de lo
      // que sigue. «Nombre» / «Correo Electrónico» solos en una fila ancha son campos, no títulos.
      if (textos.length === 1 && !esRotuloDeCelda(textos[0].replace(/\s+/g, ' ').trim())) {
        if (textos[0]) seccion = textos[0].replace(/\s+/g, ' ').replace(/[:\s]+$/, '');
        return;
      }
      if (textos.some(t => t === '')) return;                       // hay celda vacía: la cubre el patrón 1/tabla
      // Encabezado de columnas: la fila de abajo tiene casillas vacías («Calle | Nº | Ciudad» sobre una fila
      // en blanco, «Nombre Integrante | RUT» sobre «1 | ___ | ___»).
      const siguiente = filas[iFila + 1] ? textosDeFila(filas[iFila + 1][1]) : null;
      if (siguiente && siguiente.length > 1 && siguiente.some(t => t === '')) return;
      const offsetFila = tabla.indexCuerpo + fila.index! + fila[0].indexOf(fila[1]);
      for (const tc of fila[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
        const cuerpoCelda = tc[1];
        const conTexto = [...cuerpoCelda.matchAll(/<w:p\b[^>]*w14:paraId="([0-9A-Fa-f]+)"[^>]*>([\s\S]*?)<\/w:p>/g)]
          .filter(p => textoDeRuns(p[2]).trim() !== '');
        if (conTexto.length !== 1) continue;
        const texto = textoDeRuns(conTexto[0][2]).replace(/\s+/g, ' ').trim();
        if (!esRotuloDeCelda(texto)) continue;
        const offsetCelda = offsetFila + tc.index! + tc[0].indexOf(cuerpoCelda);
        const indice = offsetsIndices.get(offsetCelda + (conTexto[0].index ?? 0));
        if (indice == null) continue;
        const rotulo = texto.replace(/\s*:\s*$/, '');
        out.push({ etiqueta: seccion ? `${seccion} — ${rotulo}` : rotulo, paraId: conTexto[0][1], indice, dosPuntos: true });
      }
    });
  }
  return out;
}

export function detectarCamposConDosPuntos(parrafos: Parrafo[]): CandidatoCelda[] {
  const out: CandidatoCelda[] = [];
  for (let i = 0; i < parrafos.length; i++) {
    const p = parrafos[i];
    // Si el párrafo es un ancla con cuadro flotante, la etiqueta es la del cuadro ("OFERENTE:"),
    // no el pegado con el texto del ancla.
    const texto = (p.textoCuadro ?? p.texto).trim();
    if (RE_NOMBRE_LICITACION_SUELTO.test(texto)) {
      out.push({ etiqueta: texto, paraId: p.paraId, indice: p.indice });
      continue;
    }
    if (!(RE_TERMINA_ETIQUETA.test(texto) || RE_RUT_CON_NUMERO_AL_FINAL.test(texto)) || texto.length > 80 || p.centrado) continue;
    if (RE_TIENE_BLANCO_PROPIO.test(texto)) continue;   // tiene su propio blanco → lo cubre el patrón 2
    const limpio = texto.replace(/\s*[:,]\s*$/, '').trim();
    if (!esEtiquetaDeCampo(limpio)) continue;           // es una oración, no una etiqueta
    if (RE_ETIQUETA_ES_AVISO_DEL_ORGANISMO.test(limpio)) continue; // "Nota:" introduce una aclaración, no pide un dato
    out.push({ etiqueta: limpio, paraId: p.paraId, indice: p.indice });
  }
  return out;
}

// ── Patrón 3: secciones por tipo de oferente (Natural / Jurídica / UTP) ───────────────────
// Regla del plan (categoría C): "omitir sin preguntar" Natural y UTP — nuestra empresa
// siempre postula como persona jurídica. Solo se habilita para rellenar la sección jurídica.
//
// Dos exclusiones agregadas después de encontrar falsos positivos reales:
//   1. Párrafos que EMPIEZAN con "firma" ("Firma representante legal o persona natural:") —
//      es un pie de firma que se repite en cada anexo, no un divisor de secciones.
//   2. Coincidencias donde después de la frase sigue más texto real (no solo puntuación) —
//      ej. "Naturaleza Jurídica (Persona Natural, Jurídica, Otra)" es la lista de opciones
//      de UN campo, no el título de una sección nueva.
export type TipoSeccion = 'PERSONA_NATURAL' | 'PERSONA_JURIDICA' | 'UTP';
export interface SeccionOferente { indiceInicio: number; indiceFin: number; tipo: TipoSeccion; decision: 'RELLENAR' | 'OMITIR'; textoEncabezado: string }

const PATRONES: { tipo: TipoSeccion; re: RegExp }[] = [
  { tipo: 'PERSONA_NATURAL', re: /persona\s+natural/i },
  { tipo: 'PERSONA_JURIDICA', re: /persona\s+jur[íi]dica/i },
  { tipo: 'UTP', re: /uni[óo]n\s+temporal\s+de\s+proveedores/i },
];
const LARGO_MAX_ENCABEZADO = 80;
const SOLO_PUNTUACION_FINAL = /^[\s_:"'”)]*$/;
// Un título puede traer una aclaración final entre paréntesis — caso real (6-ago-2026) "FORMATO
// IDENTIFICACIÓN UNION TEMPORAL DE PROVEEDORES (SOLO SI CORRESPONDE)": sin esto, el texto que
// sigue a la frase ("SOLO SI CORRESPONDE" trae letras) no calzaba con SOLO_PUNTUACION_FINAL y el
// título NUNCA se reconocía como encabezado de sección — la sección UTP no se abría ni se omitía,
// simplemente no existía para el resto del pipeline.
const CALIFICADOR_FINAL_ENTRE_PARENTESIS = /^\s*\([^()]{0,60}\)\s*$/;

// BUG REAL GRAVE (2724-35-LP26, ANEXO N°1 "Formulario datos del oferente", 19-ago-2026 — el que
// hacía que ESE anexo saliera 100% en blanco): la PRIMERA fila de la tabla de identificación se
// rotula "Razón social o nombre persona natural" — el organismo nombra las dos formas posibles de
// oferente en la etiqueta de UNA casilla, porque la misma casilla sirve para las dos. Como la
// frase "persona natural" queda al FINAL del párrafo, esEncabezadoDeSeccion la leía como el TÍTULO
// de un bloque de persona natural: se abría una sección PERSONA_NATURAL que —al no haber otro
// encabezado ni otro formulario después— se extendía hasta el final del documento y lo dejaba
// entero en `indicesSoloManual`. Las 15 casillas se mostraban vacías aunque el motor determinista
// resolvía 14 de ellas sin dudar (verificado corriendo resolverDeterminista aparte). Un fallo
// silencioso perfecto: en pantalla se ve igual que "el motor no supo".
//
// La regla que lo separa es la MISMA que ya distingue un campo de un título en el resto del
// archivo (ver esEtiquetaDeCampo, y el freno por RE_TIENE_BLANCO_PROPIO acá abajo): un ENCABEZADO
// dice de QUIÉN es el bloque ("PERSONA NATURAL", "DATOS DEL OFERENTE PERSONA NATURAL",
// "IDENTIFICACIÓN PERSONA JURÍDICA"); una ETIQUETA DE CAMPO empieza nombrando el DATO que se pide
// ("Razón social o nombre persona natural", "RUT persona natural o jurídica", "Domicilio persona
// natural"), y ahí el tipo de persona es solo la aclaración de a quién describe ese dato.
// Por eso el freno se ancla al INICIO del párrafo: los títulos reales del corpus arrancan con una
// palabra ESTRUCTURAL (datos, antecedentes, identificación, formato, formulario, sección, anexo,
// "en caso de", "si el oferente es") o son la frase pelada — ninguno arranca con el nombre de un
// dato de la ficha.
const RE_EMPIEZA_NOMBRANDO_UN_DATO =
  /^\s*(?:\d+\s*[.)\-]*\s*|[a-zA-Z]\s*[.)\-]+\s*)?(?:nombre|raz[oó]n\s+social|r\.?\s*u\.?\s*t\.?|rol\s+[uú]nico|run|c[eé]dula|domicilio|direcci[oó]n|giro|correo|e-?mail|tel[eé]fono|fono|celular|ciudad|comuna|regi[oó]n|representante|apoderado)\b/i;

function esEncabezadoDeSeccion(texto: string): { tipo: TipoSeccion } | null {
  if (texto.length > LARGO_MAX_ENCABEZADO) return null;
  if (/^firma\b/i.test(texto.trim())) return null; // pie de firma, no divisor
  // Etiqueta de campo, no título de bloque — ver RE_EMPIEZA_NOMBRANDO_UN_DATO.
  if (RE_EMPIEZA_NOMBRANDO_UN_DATO.test(texto)) return null;
  // Un párrafo con su propio blanco ("Nombre de la Unión Temporal de Proveedores: __________") es
  // un CAMPO del formulario, no el título de una sección nueva. Caso real 4291-38-LP26: como
  // SOLO_PUNTUACION_FINAL acepta "_", este campo se tomaba por encabezado y abría una sección UTP
  // que —sin el corte por formulario de abajo— se extendía hasta el final del documento.
  if (RE_TIENE_BLANCO_PROPIO.test(texto)) return null;
  for (const pat of PATRONES) {
    const m = texto.match(pat.re);
    if (!m) continue;
    const restante = texto.slice((m.index ?? 0) + m[0].length);
    // La frase es el final real del párrafo (con o sin una aclaración entre paréntesis pegada).
    if (SOLO_PUNTUACION_FINAL.test(restante) || CALIFICADOR_FINAL_ENTRE_PARENTESIS.test(restante)) return { tipo: pat.tipo };
  }
  return null;
}

// `postulaComoUTP` invierte la decisión SOLO para los bloques de Unión Temporal: es el caso en que
// esta licitación sí se presenta en UTP y el usuario lo confirmó en la pantalla. Persona natural
// nunca se habilita — la empresa es una persona jurídica, eso no depende de la licitación.
export function detectarSecciones(parrafos: Parrafo[], postulaComoUTP = false): SeccionOferente[] {
  const encabezados: { indice: number; tipo: TipoSeccion; texto: string }[] = [];
  parrafos.forEach(p => {
    const h = esEncabezadoDeSeccion(p.texto);
    if (h) encabezados.push({ indice: p.indice, tipo: h.tipo, texto: p.texto });
  });

  // Una sección de tipo de oferente vale hasta el siguiente encabezado de sección O hasta que
  // empieza otro FORMULARIO/ANEXO — lo que venga primero. Sin el corte por formulario, una
  // sección se extiende hasta el final del documento.
  //
  // BUG REAL (4291-38-LP26, el que hacía que "lo automático no llegara a los anexos 2, 3 y 4"): el
  // FORMULARIO N°1-A es el de Unión Temporal de Proveedores, así que abre una sección UTP. Como
  // nuestra empresa postula siempre como persona jurídica, esa sección se OMITE — y al no tener
  // corte, "omitir la sección UTP" terminaba omitiendo TODO el resto del documento: los
  // formularios 2, 3 y 4 completos. De los 44 campos detectados en el documento sobrevivían 17,
  // los del formulario 1; los otros 27 se descartaban en silencio y quedaban en blanco.
  const iniciosDeFormulario = parrafos
    .filter(p => p.texto.length <= LARGO_MAX_ENCABEZADO && RE_ENCABEZADO_FORMULARIO.test(p.texto))
    .map(p => p.indice);

  return encabezados.map((h, i) => {
    const finPorSeccion = (encabezados[i + 1]?.indice ?? parrafos.length + 1) - 1;
    const proximoFormulario = iniciosDeFormulario.find(indice => indice > h.indice);
    const finPorFormulario = proximoFormulario != null ? proximoFormulario - 1 : finPorSeccion;
    return {
      indiceInicio: h.indice,
      indiceFin: Math.min(finPorSeccion, finPorFormulario),
      tipo: h.tipo,
      decision: h.tipo === 'PERSONA_JURIDICA' || (postulaComoUTP && h.tipo === 'UTP') ? 'RELLENAR' : 'OMITIR',
      textoEncabezado: h.texto,
    } as SeccionOferente;
  });
}

// Dentro de una sección UTP OMITIDA, un campo SUELTO (no una fila de tabla) se trata por defecto
// como dato del PROPONENTE MISMO, no de un integrante de la unión — "proponente" es sinónimo de
// "oferente": la misma empresa de la ficha, se postule sola o como parte de una unión temporal.
// Regla agregada a pedido explícito del usuario (6-ago-2026), caso real "ANEXO N°1-A FORMATO
// IDENTIFICACIÓN UNIÓN TEMPORAL DE PROVEEDORES (SOLO SI CORRESPONDE)": el TÍTULO del propio
// formulario matchea el regex de sección UTP, así que el documento ENTERO —incluidos "NOMBRE
// COMPLETO DEL PROPONENTE", "ROL ÚNICO TRIBUTARIO" (sin la palabra "proponente" en SU propia
// etiqueta, pero es el mismo bloque A/B/C) y "NOMBRE Y RUT DEL REPRESENTANTE LEGAL DEL
// PROPONENTE"— quedaba marcado soloManual: 0/22 campos completados en un formulario que sí tenía
// de dónde sacar 3 de ellos.
//
// Dos frenos, para no pasarse de largo:
//  1. Solo aplica a secciones UTP, nunca a PERSONA_NATURAL: ahí si el campo dice "del proponente
//     (Persona Natural)" SÍ hay que omitirlo, porque pide datos de una persona natural que la
//     empresa (jurídica) no tiene — es una omisión real, no la misma confusión.
//  2. Si la ETIQUETA del campo suelto ya nombra a un tercero (integrante, socio, u otro miembro
//     de la unión — mismo vocabulario que CONTEXTO_TERCERO_AJENO, declarado arriba), sigue
//     excluido: la excepción es "por defecto es nuestro", no "siempre es nuestro".
//  3. La tabla real de MIEMBROS/INTEGRANTES (una fila por integrante) queda excluida SIEMPRE, sin
//     mirar el nombre de su columna — "Nombre o Razón Social"/"RUT"/"Domicilio" no dicen
//     "proponente" ni "tercero", pero una estructura repetida (varias filas) es la señal real de
//     que pide datos de MÁS de una empresa, que la ficha no tiene.
export function acotarASeccionesHabilitadas(
  candidatos: CandidatoCelda[], secciones: SeccionOferente[], indicesDeTabla: Set<number> = new Set(),
): CandidatoCelda[] {
  if (!secciones.length) return candidatos;
  const rangosOmitidos = secciones.filter(s => s.decision === 'OMITIR');
  if (!rangosOmitidos.length) return candidatos;
  return candidatos.filter(c => {
    const rango = rangosOmitidos.find(r => c.indice >= r.indiceInicio && c.indice <= r.indiceFin);
    if (!rango) return true;
    if (rango.tipo !== 'UTP' || indicesDeTabla.has(c.indice)) return false;
    return !CONTEXTO_TERCERO_AJENO.test(c.etiqueta);
  });
}

// ── Patrón 4: línea de firma ("____________" + "Firma del Oferente...") ──────────────────
// Patrón real visto en TODOS los anexos con firma: un párrafo que es SOLO una raya larga,
// seguido (1-2 párrafos después, a veces con una línea en blanco entre medio) por una leyenda
// que menciona "firma". Es DISTINTO al blanco inline (patrón 2): no se le pide texto al humano,
// se le ofrece insertar la IMAGEN de la firma guardada en la ficha de la empresa (si existe) —
// ver insertarImagenEnParrafo() en anexos-docx.ts.
export interface LineaFirma {
  paraId: string; indice: number; contexto: string;
  // La leyenda pide firma Y TIMBRE ("FIRMA Y TIMBRE REPRESENTANTE LEGAL" — la forma habitual en
  // los anexos de hospitales/servicios públicos). Cuando la empresa tiene un timbre cargado en su
  // ficha, se estampa al lado de la firma; si la leyenda solo dice "firma", no se estampa timbre
  // aunque exista, porque no lo están pidiendo.
  pideTimbre?: boolean;
  // La leyenda pide NOMBRE además de firma ("Nombre y Firma del Oferente o su Representante
  // Legal" — caso real 1057678-2-LE26, repetido en 6 anexos distintos del mismo documento). Antes
  // solo se estampaba la imagen y el "Nombre" de la leyenda quedaba sin ningún dato al lado —
  // como si la leyenda solo pidiera la firma. Cuando la ficha trae representante_nombre, se
  // escribe como texto justo debajo de la imagen (ver insertarImagenEnParrafo, parámetro
  // `nombreDebajo`).
  pideNombre?: boolean;
  // La leyenda pide RUT además de nombre y firma ("Nombre, RUT y Firma Representante Legal" —
  // caso real 1426039-8-LE26, 10-ago-2026, y ya mencionado como ejemplo en el comentario de
  // paraIdLeyenda de más abajo sin que nadie lo hubiera implementado todavía). Mismo mecanismo que
  // pideNombre: se escribe representante_rut como una línea más debajo de la imagen (ver
  // insertarImagenEnParrafo, ahora acepta varias líneas en `nombreDebajo`). Antes la leyenda pedía
  // tres cosas y solo se entregaban dos (firma + nombre) — el RUT no salía en ningún lugar.
  pideRut?: boolean;
  // true cuando el párrafo NO tiene ninguna raya de guiones que limpiar (viene del patrón 5,
  // "Etiqueta:" sola — ver más abajo en analizarAnexo): la imagen se AGREGA al final del párrafo
  // sin tocar nada de lo que ya hay, nunca reemplazando texto. Caso real (1227338-6-LE26): un
  // cuadro de texto flotante trae "FIRMA REPRESENTANTE LEGAL:" impreso directo, sin celda ni raya
  // — insertar limpiando el párrafo (el comportamiento de siempre) borraría esa misma etiqueta.
  sinRaya?: boolean;
  // paraId del párrafo de la LEYENDA cuando es uno DISTINTO del que recibe la imagen (Casos C/D:
  // el hueco de la firma es un párrafo vacío separado, arriba o abajo de la leyenda — ver más
  // abajo). BUG REAL (3713-7-LE26, "Los Vilos"): sin nada que los mantenga juntos, Word paginaba
  // el bloque donde caía — la leyenda quedaba sola al final de una página ("NOMBRE COMPLETO, RUT Y
  // FIRMA REPRESENTANTE LEGAL" sin firma) y la firma+nombre aparecían solos al principio de la
  // siguiente, como flotando. La firma SÍ se estampaba — el bug era de paginación, no de datos —
  // pero se leía exactamente igual a "no se firmó". Con este paraId, generarAnexoFinal marca
  // ambos párrafos con keepNext (ver marcarKeepNext en anexos-docx.ts) para que Word nunca separe
  // la leyenda de su firma.
  paraIdLeyenda?: string;
  // true cuando la leyenda ("NOMBRE COMPLETO, RUT Y FIRMA...") está centrada (`p.centrado`) pero
  // el párrafo donde va la imagen NO trae ningún <w:jc> propio (default = izquierda). BUG REAL
  // (3713-7-LE26): la firma y el nombre salían pegados al margen izquierdo, sueltos debajo de un
  // título centrado — "está todo corrido". generarAnexoFinal usa esto como alineación POR DEFECTO
  // de la imagen (si el usuario no eligió una posición a mano en el modal), para que la firma
  // quede bajo su propio título en vez de heredar el alineado (o falta de él) del párrafo vacío.
  centradaLeyenda?: boolean;
  // paraIds de una corrida de párrafos VACÍOS pegada justo ANTES del bloque leyenda/firma — la
  // "raya negra" en varios anexos de Los Vilos NO es texto (`_____`), es un borde inferior
  // (`<w:pBdr><w:bottom .../></w:pBdr>`) puesto en 6-8 párrafos vacíos consecutivos, así que
  // `esRayaLarga` (que solo mira texto) nunca la ve — para el detector esa corrida es indistinguible
  // de espaciado suelto. BUG REAL (3713-7-LE26, mismo día que paraIdLeyenda): el keepNext entre
  // leyenda y firma alcanzaba para que esas dos no se separaran, pero Word igual podía cortar
  // ENTRE la raya y la leyenda — la línea negra quedaba sola al fondo de una página, sin ningún
  // texto ni firma debajo, y la leyenda+firma aparecían solas en la siguiente. Con esto,
  // generarAnexoFinal encadena keepNext también sobre toda la corrida (orden ascendente = cada
  // párrafo con el siguiente) para que la raya nunca quede separada de lo que anuncia.
  paraIdsRayaAntes?: string[];
  // true SOLO para la raya-borde-de-celda (ver Prioridad -1 más abajo): la leyenda va DENTRO de la
  // misma celda angosta que dibuja la línea, y suele envolver a 2+ líneas visuales por lo angosto
  // de la columna ("Nombre, RUT y Firma Representante" / "Legal"). BUG REAL (1426039-8-LE26,
  // 10-ago-2026): sin este salto, la imagen se agregaba pegada AL FINAL del texto de la leyenda
  // (mismo comportamiento que sinRaya siempre tuvo, pensado para una leyenda corta de una sola
  // línea, "FIRMA REPRESENTANTE LEGAL:") y terminaba superpuesta con "Legal", la segunda línea
  // envuelta. NO se activa en el sinRaya "clásico" (patrón 5, leyenda corta) para no arriesgar un
  // caso ya verificado — ver el uso en insertarImagenEnParrafo/anexos-rellenar.ts.
  saltoAntesDeFirma?: boolean;
}

// Antes exigía que el párrafo fuera UN solo guion largo (^_{10,}$) — pero cuando la raya trae DOS
// columnas de firma lado a lado en el MISMO párrafo ("_________________        __________",
// oferente y evaluador, separadas por espacios en blanco de layout), esta regex no la reconocía
// como raya: caso real 1057480-41-LP26 anexos 7 y 8. Sin reconocerla, ninguna de las dos columnas
// entraba a `todasLasLineasFirma`, así que sus guiones quedaban sueltos como blancos inline
// genéricos (candidatos "(sin contexto)" enviados a la IA sin ningún significado, puro ruido —
// la ambigüedad de A QUIÉN pertenece cada columna ya se resuelve aparte, ver esRayaFirmaPropia).
// Ahora acepta cualquier combinación de guiones bajos y espacios/tabs, siempre que haya al menos
// 10 guiones en total y NINGÚN otro carácter (así nunca confunde texto real con una raya).
function esRayaLarga(texto: string): boolean {
  return /^[_\s]+$/.test(texto) && (texto.match(/_/g)?.length ?? 0) >= 10;
}
// La leyenda bajo la raya no siempre dice "firma" — un caso real dice "Nombre Persona Natural o
// Representante legal..." sin esa palabra. "representante legal" / "persona natural" al pie de
// una raya de 10+ guiones es, en la práctica, siempre un bloque de firma en estos documentos.
// "FRIMA" (sic) es un typo REAL y repetido en los pliegos — FORMATO N°3 de Chimbarongo cierra con
// "FRIMA OFERENTE / REPRESENTANTE LEGAL" (2-sep-2026). Mismo criterio que "representate" sin la "n"
// en anexos-determinista.ts: no existe otra palabra del dominio que se escriba así, y perder el
// bloque de firma por una letra transpuesta deja el anexo sin dónde firmar.
const RE_LEYENDA_FIRMA = /f[ir]{2}ma|representante\s+legal|persona\s+natural/i;
// «3.-NOMBRE DEL REPRESENTANTE LEGAL:» / «4.-R.U.T. DEL REPRESENTANTE LEGAL:», cada uno con su raya
// debajo (2827-102-LE26, formulario económico): nombra al representante pero es la ETIQUETA de un
// campo — termina en dos puntos y no dice «firma». Se tomaba como leyenda de firma y bajo la raya
// del nombre se escribía el RUT. Una leyenda de pie de firma no pide un dato con dos puntos.
function esLeyendaDeFirmaConRaya(texto: string): boolean {
  if (!RE_LEYENDA_FIRMA.test(texto)) return false;
  return !(/:\s*$/.test(texto) && !/f[ir]{2}ma/i.test(texto));
}

// Ver el uso en detectarCandidatosCeldaCrudos: un párrafo que es SOLO uno de estos roles (con o
// sin paréntesis) es un caption de "de quién es la columna de arriba", nunca la etiqueta de un
// campo — anclado con ^...$ para no descartar una etiqueta real que solo MENCIONE la palabra
// ("Nombre del oferente" sigue siendo un campo válido, esto exige que sea la línea COMPLETA).
const RE_CAPTION_ROL_FIRMA = /^\(?\s*(oferente|proponente|evaluador|proveedor|contratista)\s*\)?$/i;
// Los roles de la CONTRAPARTE (quien evalúa, recibe o ministra de fe) nunca son una casilla
// nuestra, con paréntesis o sin ellos: ese dato no lo llena el oferente.
const RE_ROL_DE_LA_CONTRAPARTE = /^\(?\s*(evaluador|receptor|ministro de fe|comisi[oó]n evaluadora)\s*\)?$/i;
// Los PARÉNTESIS son la señal de que es un caption y no una etiqueta de campo — ver el uso en
// detectarCandidatosCeldaCrudos. "(OFERENTE)" rotula la columna de arriba; "OFERENTE" a secas, en
// una tabla de identificación, pide la razón social.
const RE_CAPTION_ENTRE_PARENTESIS = /^\(\s*[^()]+\s*\)$/;

// Caso C (ver abajo): leyenda de firma SIN raya. Es un regex mucho más estrecho que
// RE_LEYENDA_FIRMA a propósito — ahí basta con que el texto MENCIONE "representante legal" porque
// ya se sabe que arriba hay una raya de 10+ guiones, que es la señal fuerte. Sin raya no hay tal
// señal, y "representante legal" aparece en media docena de párrafos de cualquier declaración
// jurada: usarlo estamparía la firma escaneada en mitad del texto legal. Acá se exige que el
// párrafo SEA la leyenda ("FIRMA Y TIMBRE REPRESENTANTE LEGAL", "Firma del oferente") — que empiece
// con la palabra firma y sea corto, como toda leyenda de pie de firma real.
// Antes exigía que el párrafo EMPEZARA con "firma". BUG REAL (3909-9-LE26, ANEXO N°1 de
// identificación del oferente): su pie dice "NOMBRE Y FIRMA" — la palabra está al final, así que
// el documento salía sin ninguna línea de firma detectada y el usuario tenía que estamparla a mano
// en un anexo que se autocompleta entero. Ahora basta con que la leyenda MENCIONE la firma, pero
// se sigue exigiendo que sea una leyenda y no texto corrido: `esEtiquetaDeCampo` (frase nominal
// corta, sin verbos ni conectores) descarta una declaración como "el que suscribe firma en señal
// de aceptación", que es justo lo que el ancla al inicio protegía.
const RE_LEYENDA_FIRMA_SOLA = /\bfirma[ns]?\b/i;
// Rótulos institucionales chilenos a veces escriben la palabra LETRA POR LETRA, separada por un
// espacio simple ("F I R M A    O F E R E N T E" — caso real 2905-36-LR26, Municipalidad de Lanco,
// reportado por el usuario con captura: "solo tengo problemas con la firma en este"). Ni
// RE_LEYENDA_FIRMA_SOLA ("firma" tiene que aparecer JUNTA) ni `esEtiquetaDeCampo` (cuenta 13
// "palabras" de una letra cada una — muy por encima del tope de 9) reconocían esto como leyenda de
// firma: el Caso C de abajo (incluida su Prioridad -1, pensada justo para este layout — la leyenda
// vive en la MISMA celda que el borde superior) nunca se activaba. Sin ningún bloque de firma
// detectado, la imagen terminaba estampada por un heurístico más débil de otra parte del pipeline,
// superpuesta con la fecha en la celda de al lado.
//
// ¿El párrafo ENTERO es una corrida de letras sueltas separadas por espacio? A propósito exige que
// sea TODO el párrafo (no solo un tramo) — eso es lo que permite, más abajo, unir TODO sin espacio
// y buscar "firma" como texto plano: si hubiera alguna palabra real de por medio (como en un párrafo
// normal, "Declaro mi confirmación…"), unir a ciegas metería un falso positivo ("confirmación"
// contiene "firma" como texto corrido). En un párrafo que es puro letra-espacio no hay ninguna
// palabra real que pueda dar ese falso positivo — no hay nada más que letras sueltas.
const RE_CORRIDA_LETRAS_SUELTAS = /^(?:\p{L}[ \t]+){2,}\p{L}$/u;
// REGRESIÓN encontrada por el propio usuario en un documento distinto del mismo organismo,
// reportada con captura ("no es la misma letra ni el mismo formato... FIRMAOFERENTE" pegado sin
// espacio): la primera versión de este fix colapsaba corridas de letras DENTRO del texto y
// reutilizaba ese resultado también para lo que se MUESTRA — cuando el espacio entre "FIRMA" y
// "OFERENTE" es del mismo ancho que el que separa cada letra suelta (a diferencia del caso de
// arriba, con un hueco más ancho entre las dos palabras), no hay forma de saber dónde termina una
// palabra y empieza la otra, así que las dos quedaban pegadas SIN espacio en el contexto mostrado.
// La solución: esto SOLO se usa para la pregunta sí/no "¿es una leyenda de firma?" (nunca para
// mostrar nada — `agregar(...)` más abajo sigue usando siempre `p.texto` tal cual), y ahí no importa
// si dos palabras quedan pegadas: unir TODO el párrafo (sin intentar adivinar límites de palabra) y
// buscar "firma" como texto corrido sigue encontrándola igual, pegada o no.
function pareceLeyendaDeFirmaLetraPorLetra(texto: string): boolean {
  const t = texto.trim();
  if (!RE_CORRIDA_LETRAS_SUELTAS.test(t)) return false;
  return t.replace(/[ \t]+/g, '').toLowerCase().includes('firma');
}
// BUG REAL (29-ago-2026, ANEXO N°2B, 2928-17-LE26): este documento alinea "Nombre:"/"Rut:" a DOS
// columnas rellenando con espacios en vez de tabulaciones o tabla — "Rut:" + su padding llega a 92
// caracteres, apenas por encima del tope de 90. El tope existe para no confundir una leyenda REAL
// (corta) con una oración cualquiera (larga) que caiga cerca de la raya; una etiqueta corta
// PADDEADA a dos columnas puede acercarse a ese límite sin ser texto corrido — se sube a 110 para
// darle margen a ese patrón sin abrir la puerta a un párrafo de verdad largo.
const LARGO_MAX_LEYENDA_FIRMA = 110;
const RE_PIDE_TIMBRE = /timbre/i;
// "Nombre" aparte de "Firma" en la MISMA leyenda ("Nombre y Firma...") — no calza con RE_LEYENDA_
// FIRMA_SOLA (esa exige la palabra "firma") a propósito: una leyenda puede pedir nombre sin pedir
// firma explícitamente en el mismo lugar, pero acá siempre se evalúa junto a una leyenda que YA
// pasó ese filtro, así que basta con la palabra "nombre" sola.
const RE_PIDE_NOMBRE = /\bnombre\b/i;
// Mismo criterio que RE_PIDE_NOMBRE: "RUT" (o "R.U.T", con o sin puntos) suelto en la leyenda,
// evaluado siempre junto a una leyenda que ya mencionó "firma" — nunca se confunde con una celda
// de RUT normal (esas las cubre el motor de IA de siempre, este regex solo mira leyendas de firma).
const RE_PIDE_RUT = /\br\.?\s*u\.?\s*t\b/i;

export function detectarLineasFirma(parrafos: Parrafo[], indicesConBordeSuperiorDeCelda: Set<number> = new Set()): LineaFirma[] {
  const out: LineaFirma[] = [];
  const usados = new Set<number>();
  // Índices de párrafo YA leídos como la LEYENDA de un bloque de firma con raya (Casos A/B) — un
  // párrafo así no puede volver a evaluarse como si fuera una leyenda SIN raya (Casos C/D):
  // BUG REAL (4928-14-LP26, ver Caso D más abajo): "Firma del Oferente…" ya resuelto por la raya
  // de arriba (Caso A) se volvía a examinar en su propia vuelta del loop, y el Caso D (que mira
  // HACIA ADELANTE) le agregaba una SEGUNDA firma fantasma en el párrafo vacío de espaciado que
  // le sigue — dos imágenes por el mismo bloque.
  const leyendasConRaya = new Set<number>();
  // Corrida de párrafos VACÍOS pegada justo antes de `desdeIndice` (tope de 20 — es solo la raya
  // visual, nunca debería ser más larga; el tope evita encadenar un bloque de espaciado enorme si
  // algún documento raro trae una corrida atípica). Devuelve los paraId en orden ascendente
  // (el más antiguo primero) para que keepNext los encadene en cascada hacia la leyenda.
  const corridaVaciosAntes = (desdeIndice: number): string[] => {
    const ids: string[] = [];
    let j = desdeIndice;
    while (j >= 0 && ids.length < 20 && parrafos[j]?.vacio) { ids.unshift(parrafos[j].paraId); j--; }
    return ids;
  };
  const agregar = (
    p: Parrafo, contexto: string, leyenda?: Parrafo, paraIdsRayaAntes?: string[],
    sinRaya?: boolean, saltoAntesDeFirma?: boolean,
  ) => {
    if (usados.has(p.indice)) return;
    usados.add(p.indice);
    out.push({
      paraId: p.paraId, indice: p.indice, contexto,
      pideTimbre: RE_PIDE_TIMBRE.test(contexto), pideNombre: RE_PIDE_NOMBRE.test(contexto),
      pideRut: RE_PIDE_RUT.test(contexto),
      paraIdLeyenda: leyenda && leyenda.paraId !== p.paraId ? leyenda.paraId : undefined,
      centradaLeyenda: leyenda?.centrado,
      paraIdsRayaAntes: paraIdsRayaAntes?.length ? paraIdsRayaAntes : undefined,
      ...(sinRaya ? { sinRaya: true } : {}),
      ...(saltoAntesDeFirma ? { saltoAntesDeFirma: true } : {}),
    });
  };

  for (let i = 0; i < parrafos.length; i++) {
    const p = parrafos[i];

    // Caso A: la raya ES todo el párrafo — la leyenda viene en el/los párrafo(s) siguiente(s)
    // ("____________\nFirma del Oferente...", en párrafos separados).
    if (esRayaLarga(p.texto)) {
      const siguiente1 = parrafos[i + 1]?.texto || '';
      const siguiente2 = parrafos[i + 2]?.texto || '';
      // BUG REAL (29-ago-2026, ANEXO N°2B, 2928-17-LE26): "Firma Oferente N°1" (i+1), "Nombre:"
      // (i+2), "Rut:" (i+3) — TRES párrafos, no dos. Con el lookahead viejo (2), "Nombre:" sí se
      // veía pero "Rut:" quedaba justo un párrafo afuera de la ventana: `pideRut` salía `false`
      // pese a que la línea de firma real pide claramente las dos cosas. Se extiende a un tercer
      // párrafo — mismos filtros de siempre (largo acotado, sin blanco propio), así que no cambia
      // el criterio de qué cuenta como leyenda, solo hasta dónde se mira.
      const siguiente3 = parrafos[i + 3]?.texto || '';
      // La leyenda se lee ENTERA, no solo su primera línea. BUG REAL (3909-9-LE26, ANEXO N°1): el
      // pie es "NOMBRE Y FIRMA" / "REPRESENTANTE LEGAL" en DOS párrafos — quedándose con el primero
      // (el único que trae la palabra "firma"), el contexto no decía de quién era la firma y
      // esRayaFirmaPropia la descartaba por precaución: un anexo que se autocompleta entero salía
      // sin firmar. Juntar las líneas también hace más conservador el caso opuesto — si alguna
      // nombra al evaluador, ahora sí se ve y el bloque se excluye.
      const paginas = [siguiente1, siguiente2, siguiente3];
      const partes = paginas.filter(t => t && t.length <= LARGO_MAX_LEYENDA_FIRMA && !RE_TIENE_BLANCO_PROPIO.test(t));
      const contexto = partes.some(esLeyendaDeFirmaConRaya) ? partes.join(' ').trim() : '';
      // BUG REAL (1-sep-2026, ANEXO N°2 de Cholchol, reportado con captura: "donde dice nombre de
      // la empresa y esta la linea arriba es facil de poner"). El pie es de DOS columnas y el
      // documento pone primero las dos rayas y despues los dos rotulos:
      //     "______"  "______"  "NOMBRE EMPRESA"  "FIRMA REPRESENTANTE LEGAL"
      // La ventana de tres parrafos saltaba por encima de la segunda raya y encontraba la leyenda
      // de la OTRA columna: la raya de la empresa quedaba marcada como linea de firma —reservada
      // para la imagen— y la razon social no tenia donde escribirse. Si esta raya tiene su propio
      // rotulo emparejado por posicion y ese rotulo no habla de firma, la raya es una casilla de
      // TEXTO y esta leyenda es de otra columna. Ver rotuloEmparejadoDeRaya.
      // Ademas de no hablar de firma, el rotulo propio tiene que SER una etiqueta de campo (frase
      // nominal corta, sin verbos): un pie que abajo de la raya escribe el nombre de la persona
      // ("Sr. Juan Perez") no convierte esa raya en una casilla de texto — ahi va la firma igual.
      const rotuloPropio = rotuloEmparejadoDeRaya(i => parrafos[i]?.texto ?? '', i);
      if (contexto && rotuloPropio && !RE_ROTULO_ES_FIRMA.test(rotuloPropio) && esEtiquetaDeCampo(rotuloPropio)) continue;
      if (contexto) {
        agregar(p, contexto, parrafos[i + 1]);
        if (parrafos[i + 1]) leyendasConRaya.add(parrafos[i + 1].indice);
        if (partes.length > 1 && parrafos[i + 2]) leyendasConRaya.add(parrafos[i + 2].indice);
        if (partes.length > 2 && parrafos[i + 3]) leyendasConRaya.add(parrafos[i + 3].indice);
        continue;
      }
    }

    // Caso A-bis: la leyenda va ARRIBA y la raya DEBAJO — "Firma del oferente o de su(s)
    // representante(s), si es persona jurídica" y en el renglón siguiente la línea donde se firma
    // (FORMULARIO N°3 PROGRAMA DE INTEGRIDAD, reportado el 1-sep-2026: "no me da la opción de poner
    // la firma, el botón sale directo a generar documento"). Ninguno de los tres casos lo cubría:
    // el A busca la leyenda DEBAJO de la raya, el B la busca en el MISMO párrafo, y el C es para
    // leyendas SIN raya y además exige `esEtiquetaDeCampo`, que una leyenda de once palabras como
    // esa no pasa. Resultado: el documento salía sin ningún lugar de firma y el paso de firma ni
    // aparecía. Acá no hace falta `esEtiquetaDeCampo`: la señal fuerte es la RAYA pegada abajo,
    // igual que en el Caso A pero al revés.
    if (esRayaLarga(p.texto) && !usados.has(p.indice)) {
      const arriba = parrafos[i - 1];
      const leyendaArriba = arriba && !arriba.vacio && arriba.texto.length <= LARGO_MAX_LEYENDA_FIRMA
        && !RE_TIENE_BLANCO_PROPIO.test(arriba.texto) && esLeyendaDeFirmaConRaya(arriba.texto)
        ? arriba
        : null;
      if (leyendaArriba) {
        agregar(p, leyendaArriba.texto.trim(), leyendaArriba);
        leyendasConRaya.add(leyendaArriba.indice);
        continue;
      }
    }

    // Caso B: la raya y la leyenda comparten el MISMO párrafo — otro patrón real visto
    // ("____________________ Nombre Persona Natural o Representante legal...", todo junto).
    const compuesto = p.texto.match(/^_{10,}\s*(.+)$/);
    if (compuesto && RE_LEYENDA_FIRMA.test(compuesto[1])) {
      agregar(p, compuesto[1].trim());
      continue;
    }

    // Caso C: leyenda de firma SIN NINGUNA RAYA — el espacio para firmar son párrafos VACÍOS.
    // BUG REAL (1057480-41-LP26, Hospital San José de Melipilla): 6 de sus 11 anexos cierran con
    // varios párrafos en blanco y después "FIRMA Y TIMBRE REPRESENTANTE LEGAL / (OFERENTE)", sin un
    // solo guión bajo. Los casos A y B, que arrancan buscando "_{10,}", no veían nada: el documento
    // salía sin firma y el usuario tenía que estamparla a mano en todos ellos.
    //
    // Se exige que el párrafo INMEDIATAMENTE anterior esté vacío, y se sube hasta el primero de la
    // corrida de vacíos (es donde queda el espacio de la firma, arriba de la leyenda, no pegado a
    // ella). Si el anterior TIENE texto no se hace nada: ahí no hay hueco donde estampar sin pisar
    // algo — es justo lo que pasa en los anexos 7 y 8 de esta misma licitación, donde arriba de la
    // leyenda va un párrafo con DOS rayas (la del oferente y la del evaluador) y estampar sería
    // adivinar cuál es cuál.
    // `pareceLeyendaDeFirmaLetraPorLetra` cubre el caso letra-espaciada (ver su comentario); cuando
    // el párrafo ES eso, ya no tiene sentido pedirle a `esEtiquetaDeCampo` que cuente "palabras" (una
    // corrida de letras sueltas siempre pierde esa cuenta) — el propio patrón (letras + espacios,
    // nada más) ya es prueba suficiente de que es una leyenda corta, no una oración.
    const letraPorLetra = pareceLeyendaDeFirmaLetraPorLetra(p.texto);
    if (!leyendasConRaya.has(p.indice) && p.texto.trim().length <= LARGO_MAX_LEYENDA_FIRMA
      && (letraPorLetra || (RE_LEYENDA_FIRMA_SOLA.test(p.texto) && esEtiquetaDeCampo(p.texto)))) {
      // Prioridad -1: la raya NO es texto ni un borde de párrafo (pBdr) — es el borde SUPERIOR de
      // la CELDA de tabla donde vive la leyenda misma (heredado del borde general de la tabla o
      // puesto directo en esa celda). BUG REAL (1426039-8-LE26, 10-ago-2026, "Nombre, RUT y Firma
      // Representante Legal"): no hay ningún párrafo vacío ni antes ni después con el hueco
      // correcto — la única celda de esa fila ES la leyenda, y la línea visual está en el borde de
      // la celda, no en ningún párrafo. Los Casos C/D de abajo terminaban buscando el próximo
      // párrafo vacío disponible, que en esta plantilla cae en la FILA DE ABAJO (una celda vacía
      // separada, pensada como espacio de relleno) — la firma quedaba lejos de la línea, con la
      // leyenda en el medio. Con la celda propia bordeada, se firma en la MISMA celda de la
      // leyenda (imagen primero, la leyenda debajo — mismo mecanismo que sinRaya ya usa para
      // "Etiqueta:" del patrón 5, ver insertarImagenEnParrafo/nombreDebajo): no hay párrafo nuevo
      // que agregar, solo contenido nuevo dentro del que ya existe.
      if (indicesConBordeSuperiorDeCelda.has(p.indice)) {
        agregar(p, p.texto.trim(), undefined, undefined, true, true);
        continue;
      }
      // Prioridad 0: el párrafo INMEDIATAMENTE anterior es la raya de verdad (vacío + borde
      // inferior, ver Parrafo.bordeInferior) — ahí se firma, "sobre la línea", que es el estándar
      // visual chileno (la tinta va justo encima del renglón). BUG REAL (3713-7-LE26, Los Vilos):
      // esta licitación tiene AMBAS cosas a la vez — la raya-borde arriba de la leyenda Y un
      // párrafo vacío suelto (puro espaciado, sin borde) DESPUÉS de la leyenda. El Caso D de abajo
      // (pensado para tablas) tomaba el de abajo por ser "el más específico" y la firma salía
      // flotando sin ninguna línea, mientras la raya de verdad quedaba sin usar. Gana siempre que
      // haya borde real — no compite con el Caso D de tabla porque una celda de valor no trae
      // `pBdr` propio.
      if (parrafos[i - 1]?.vacio && parrafos[i - 1].bordeInferior) {
        agregar(parrafos[i - 1], p.texto.trim(), p, corridaVaciosAntes(i - 2));
        continue;
      }
      // Caso D: "Firma" como ETIQUETA de una fila de tabla [Nombre | RUT | Firma], con su propia
      // celda vacía DESPUÉS (mismo patrón que Nombre/RUT, Patrón 1 — "etiqueta + celda vacía" —
      // solo que esta etiqueta también nombra la firma). BUG REAL (4928-14-LP26, Carabineros de
      // Chile): el Caso C de arriba solo mira HACIA ATRÁS ("el hueco pegado a la leyenda" en un
      // documento que fluye, con la raya/espacio ARRIBA de la leyenda) — en una tabla el hueco de
      // ESTA fila está DESPUÉS de "Firma", no antes; lo de antes es la celda de valor de la fila
      // de ARRIBA (la de "R.U.T."). Se prueba primero porque es la forma más específica: si el
      // siguiente párrafo está vacío, es la propia celda de esta fila, sin ambigüedad.
      if (parrafos[i + 1]?.vacio) { agregar(parrafos[i + 1], p.texto.trim(), p, corridaVaciosAntes(i - 1)); continue; }
      if (!parrafos[i - 1]?.vacio) continue;
      // el hueco pegado a la leyenda, que es donde se firma — y lo que haya ANTES de ese hueco
      // (típicamente la raya-borde, ver paraIdsRayaAntes) también debe quedar pegado a la leyenda.
      agregar(parrafos[i - 1], p.texto.trim(), p, corridaVaciosAntes(i - 2));
    }
  }
  return out;
}

// Un bloque de firma = un lugar donde firmar. BUG REAL (2827-102-LE26, formulario económico):
// «V.-NOMBRE Y FIRMA DEL PROPONENTE:», dos párrafos vacíos y «Nombre y Firma del Proponente»
// salían como CINCO lugares (la etiqueta con dos puntos, el vacío bajo cada leyenda, y ese mismo
// vacío otra vez como celda «Firma + vacío»), y en cada uno se escribía el nombre: el firmante
// quedaba 5 veces. Lugares separados solo por párrafos vacíos o por sus propias leyendas son el
// mismo pie. Manda el lugar que eligió detectarLineasFirma (`principales`: sabe de rayas, bordes
// de celda y leyendas; 1426039-8-LE26 firma DENTRO de la celda de la leyenda, no en la vacía de
// abajo); entre varios de esos, el ÚLTIMO, el más cercano a la leyenda de abajo, que es donde se
// firma. Los otros patrones (celda «Firma + vacío», «Etiqueta:») solo quedan si el pie no tiene
// ninguno principal.
// Con tope de distancia: en el mismo documento, «Firma del Representante» en una fila de la tabla
// de identificación y «Nombre y Firma del Proponente» al pie quedan a 8 párrafos vacíos y son dos
// lugares distintos (el párrafo no sabe si está en una tabla, la distancia sí lo delata).
const DISTANCIA_MAX_MISMO_PIE = 4;
function unaFirmaPorBloque(parrafos: Parrafo[], principales: LineaFirma[], otras: LineaFirma[]): LineaFirma[] {
  const lineas = [...principales, ...otras];
  const esPrincipal = new Set(principales);
  const orden = [...lineas].sort((a, b) => a.indice - b.indice || Number(esPrincipal.has(b)) - Number(esPrincipal.has(a)));
  const leyendas = new Set(lineas.map(l => l.paraIdLeyenda).filter(Boolean));
  const propios = new Set(lineas.map(l => l.indice));
  const bloques: LineaFirma[][] = [];
  for (const l of orden) {
    const anterior = bloques.at(-1)?.at(-1);
    let mismoBloque = !!anterior && l.indice - anterior.indice <= DISTANCIA_MAX_MISMO_PIE;
    for (let i = (anterior?.indice ?? 0) + 1; i < l.indice && mismoBloque; i++) {
      const p = parrafos[i];
      mismoBloque = !p || p.vacio || propios.has(i) || leyendas.has(p.paraId);
    }
    if (mismoBloque) bloques.at(-1)!.push(l); else bloques.push([l]);
  }
  // Para el MISMO párrafo, la detección que más dice de él: «Firma: — Para uso exclusivo Proveedor
  // Adjudicado» y no «Firma:» a secas (de ese texto sale de quién es la firma y si pide nombre o RUT).
  // Entre los principales gana la raya con su leyenda DEBAJO, la firma clásica: en «raya / FIRMA DEL
  // PROPONENTE / raya / NOMBRE / raya / RUT» (1057499-59-LE26) la segunda raya también se veía como
  // firma (leyenda arriba), pero es la del nombre.
  const indicePorParaId = new Map(parrafos.map(p => [p.paraId, p.indice]));
  const leyendaDebajo = (l: LineaFirma) => l.paraIdLeyenda != null && (indicePorParaId.get(l.paraIdLeyenda) ?? -1) > l.indice;
  const quedan = new Set(bloques.map(b => {
    const principalesDelPie = b.filter(l => esPrincipal.has(l));
    const lugar = principalesDelPie.filter(leyendaDebajo).at(-1) ?? principalesDelPie.at(-1) ?? b.at(-1)!;
    return b.filter(l => l.indice === lugar.indice).reduce((x, y) => (y.contexto.length > x.contexto.length ? y : x), lugar);
  }));
  return lineas.filter(l => quedan.has(l));
}

// ── Datos PEGADOS a una línea de firma: de quién son ya lo dice el documento ──────────────
// BUG REAL (1227338-6-LE26): los 6 anexos del documento cierran con el MISMO bloque de tres
// líneas sueltas —"FIRMA REPRESENTANTE LEGAL:" / "RUT:" / "SANTIAGO, ___ DE ___ DEL 2026"— y ese
// "RUT:" se le mandaba a la IA como una etiqueta pelada de dos caracteres. Resultado medido
// contra el documento real: de los 6 "RUT:" idénticos, uno salió con el RUT de la EMPRESA, cuatro
// con el del REPRESENTANTE y uno quedó sin nada. Seis casillas iguales, tres respuestas distintas
// — y como el patrón 5 no alimenta la lista de pendientes, la que no se resolvió desapareció sin
// avisar. No es un problema de prompt: es que la respuesta correcta NO depende de ningún juicio.
// Bajo una leyenda que dice textualmente "FIRMA REPRESENTANTE LEGAL", el RUT/nombre/cargo que se
// escribe al pie es el de ESA persona, siempre. Mismo criterio que detectarTripletesFecha: lo que
// no depende del contexto se resuelve en código, donde el resultado es idéntico las 6 veces.
//
// Se exige que la leyenda NOMBRE al firmante ("representante legal" / "apoderado" / "persona
// natural"). Una leyenda genérica ("Firma del oferente") se deja pasar a la IA como hasta ahora:
// ahí el RUT que corresponde puede ser el de la empresa y no hay por qué adivinarlo en código.
const VENTANA_CAMPOS_BLOQUE_FIRMA = 4;
const RE_LEYENDA_NOMBRA_PERSONA = /(representante\s+legal|rep\.?\s*legal|apoderado|persona\s+natural)/i;

const CAMPOS_FIJOS_BLOQUE_FIRMA: { re: RegExp; campo: string }[] = [
  { re: /^(r\.?u\.?t\.?|rol\s+[úu]nico\s+tributario|c[ée]dula(\s+de\s+identidad)?|c\.?i\.?|r\.?u\.?n\.?)$/i, campo: 'representante_rut' },
  { re: /^(nombre(\s+completo)?|nombre\s+del?\s+(representante|firmante|apoderado))$/i, campo: 'representante_nombre' },
  { re: /^(cargo|cargo\s+del?\s+representante)$/i, campo: 'representante_cargo' },
];

// Marca con `campoFijo` los candidatos que caen dentro del bloque de una firma que nombra a su
// firmante. No borra ni agrega candidatos: solo les adjunta la respuesta ya conocida.
//
// La ventana mira para los DOS LADOS de la leyenda. BUG REAL (1-sep-2026, FORMULARIO N°2
// DECLARACION JURADA, reportado con captura y con la regla del usuario: "las declaraciones juradas
// casi siempre es el nombre y el rut del representante en la firma"): esa declaración cierra con
//     NOMBRE_______ / R.U.T. _______ / ________ / FIRMA REPRESENTANTE LEGAL / Fecha _______
// o sea el nombre y el RUT van ARRIBA de la leyenda, no debajo. Mirando solo hacia abajo, el
// "R.U.T." caia en la regla generica de RUT y se llenaba con el RUT de la EMPRESA — un dato real
// pero de otra persona, en una declaracion jurada.
function anclasDeFirmaQueNombranPersona(lineasFirma: LineaFirma[]): number[] {
  return lineasFirma.filter(f => RE_LEYENDA_NOMBRA_PERSONA.test(f.contexto)).map(f => f.indice);
}
const enBloqueDeFirma = (anclas: number[], indice: number) =>
  anclas.some(i => Math.abs(indice - i) <= VENTANA_CAMPOS_BLOQUE_FIRMA);

export function asignarCamposDeBloqueFirma<T extends CandidatoCelda>(
  candidatos: T[], lineasFirma: LineaFirma[],
): T[] {
  const anclas = anclasDeFirmaQueNombranPersona(lineasFirma);
  if (!anclas.length) return candidatos;
  return candidatos.map(c => {
    if (!enBloqueDeFirma(anclas, c.indice)) return c;
    const limpia = c.etiqueta.replace(/\s*:\s*$/, '').trim();
    const regla = CAMPOS_FIJOS_BLOQUE_FIRMA.find(r => r.re.test(limpia));
    return regla ? { ...c, campoFijo: regla.campo } : c;
  });
}

/**
 * Lo mismo, para los blancos INLINE. En la declaracion jurada del caso real el nombre y el RUT no
 * son celdas de tabla ni "Etiqueta:" con dos puntos: son texto corrido con la raya pegada
 * ("NOMBRE_______", "R.U.T. ________"), que es el patron 2. La etiqueta es lo que hay ANTES del
 * blanco dentro del mismo parrafo — se limpia igual que en las celdas y se compara con la misma
 * lista, para que las dos formas de escribir el mismo pie de firma den el mismo resultado.
 */
export function asignarCamposDeBloqueFirmaInline(
  blancos: CandidatoInline[], lineasFirma: LineaFirma[],
): CandidatoInline[] {
  const anclas = anclasDeFirmaQueNombranPersona(lineasFirma);
  if (!anclas.length) return blancos;
  return blancos.map(b => {
    if (!enBloqueDeFirma(anclas, b.indiceParrafo)) return b;
    const antes = (b.parrafoCompleto || '').slice(0, b.posEnParrafo ?? 0);
    const limpia = antes.replace(/\s*:\s*$/, '').trim();
    const regla = CAMPOS_FIJOS_BLOQUE_FIRMA.find(r => r.re.test(limpia));
    return regla ? { ...b, campoFijo: regla.campo } : b;
  });
}

// Un título/sección seguido de un párrafo vacío que es puro espaciado ANTES de su propia tabla
// ("RESUMEN:" + línea en blanco + <w:tbl>) o de una LISTA NUMERADA por Word ("...declara lo
// siguiente:" + línea en blanco + "a) Haber estudiado...", numeración automática vía <w:numPr>,
// nunca texto literal "a)") no es un campo a llenar — es una leyenda. Caso real encontrado: el
// patrón 1 los tomaba como candidato porque no mira qué viene DESPUÉS del blanco, solo que esté
// vacío. BUG REAL (1057472-89-LE26, ANEXO N°2): "El proponente que suscribe, declara lo
// siguiente:" quedaba como pendiente con un motivo inventado por la IA — no había nada que
// rellenar ahí, lo que sigue es la lista de declaraciones (a, b, c...). Se salta cualquier
// cantidad de párrafos vacíos consecutivos (a veces hay más de uno de puro espaciado) antes de
// decidir qué viene después.
function blancoPrecedeBloqueNoRellenable(xml: string, paraId: string): boolean {
  const m = xml.match(new RegExp(`<w:p\\b[^>]*w14:paraId="${paraId}"[^>]*>[\\s\\S]*?<\\/w:p>`));
  if (!m) return false;
  let pos = (m.index ?? 0) + m[0].length;
  while (true) {
    const resto = xml.slice(pos, pos + 4000);
    const mp = resto.match(/^\s*<w:p\b[^>]*>([\s\S]*?)<\/w:p>/);
    if (mp && !/<w:r[ >]/.test(mp[1])) { pos += mp[0].length; continue; }
    break;
  }
  const siguiente = xml.slice(pos, pos + 4000);
  if (/^\s*<w:tbl\b/.test(siguiente)) return true;
  const siguienteParrafo = siguiente.match(/^\s*<w:p\b[^>]*>([\s\S]*?)<\/w:p>/);
  return !!siguienteParrafo && /<w:numPr\b/.test(siguienteParrafo[1]);
}

// Los párrafos que son el ÚNICO contenido de una fila de tabla con 1 sola celda (fila-título
// mergeada, ver indiceFilaEncabezado) NUNCA son un campo pese a terminar en ":" — completar el
// patrón 5 ahí ("Etiqueta:" + valor al final del MISMO párrafo, ver detectarCamposConDosPuntos)
// pegaría el valor al final del TÍTULO de la sección en vez de llenar ningún dato real. BUG REAL
// (1057472-89-LE26): "CONTACTO DEL PROPONENTE:" —título de la fila que abre ese bloque dentro de
// la tabla de identificación, exactamente igual que "DATOS DEL PROPONENTE:" o "REPRESENTANTE
// LEGAL:" que la comparten— fue tomado como candidato del patrón 5 y la IA lo resolvió con el
// nombre del contacto, aunque nunca se iba a estampar ahí (el dato real vive en las celdas de la
// fila siguiente, ya cubiertas por el patrón de tabla).
const RE_FILA_SOLO_FECHA = /^\s*fecha\s*[:,]\s*$/i;
const RE_FILA_UNICA_ES_CAMPO =
  /^\s*(?:nombre|raz[oó]n\s+social|r\.?\s*u\.?\s*t\.?|rol\s+[uú]nico|run|c[eé]dula|domicilio|direcci[oó]n|giro|correo|e-?mail|tel[eé]fono|fono|celular|ciudad|comuna|regi[oó]n)\b[^:]{0,60}:\s*$|^\s*(?:oferente|proponente)\s*:\s*$/i;

function indicesFilaTituloMergeada(xml: string): Set<number> {
  const offsetsIndices = offsetsAIndices(xml);
  const out = new Set<number>();
  for (const tabla of iterarTablas(xml)) {
    const cuerpoTabla = tabla.cuerpo;
    const offsetTabla = tabla.indexCuerpo;
    const filas = [...cuerpoTabla.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)];
    // BUG REAL (1426039-8-LE26, 10-ago-2026): sin esto, CUALQUIER tabla de una sola columna
    // perdía TODOS sus campos — "NOMBRE O RAZÓN SOCIAL: " y "R.U.T: ", cada una en su propia fila
    // de 1 celda (el valor se escribe pegado al final, mismo patrón que detectarCamposConDosPuntos
    // espera), se trataban como "título mergeado" y desaparecían sin dejar ni una casilla.
    // La señal real del bug original (CONTACTO DEL PROPONENTE:) es que esa fila de 1 celda es
    // REDUNDANTE: el dato de verdad vive en las filas de 2+ celdas que la SIGUEN en la MISMA
    // tabla ([Nombre completo][  ], [Cargo][  ]). Si la tabla entera es de filas de 1 celda, no
    // hay ningún "campo real" del que esta fila sea el título — cada fila de 1 celda ES el campo,
    // vía el patrón "Etiqueta: valor inline", y hay que dejarla pasar.
    const hayFilaConVariasCeldas = filas.some(f => [...f[1].matchAll(/<w:tc\b[^>]*>/g)].length >= 2);
    if (!hayFilaConVariasCeldas) continue;
    for (const fila of filas) {
      const celdas = [...fila[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)];
      if (celdas.length !== 1) continue; // solo filas de 1 celda: título mergeado
      const offsetFila = offsetTabla + fila.index! + fila[0].indexOf(fila[1]);
      const offsetCelda = offsetFila + celdas[0].index! + celdas[0][0].indexOf(celdas[0][1]);
      for (const p of celdas[0][1].matchAll(/<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>[\s\S]*?<\/w:p>/g)) {
        // "FECHA :" a secas en su propia fila (4494-69-LE26): es el campo de la fecha de firma, no
        // el título de una sección — se deja pasar para que el patrón 5 le escriba la fecha.
        if (RE_FILA_SOLO_FECHA.test(textoDeRuns(p[0]))) continue;
        // Tabla MEZCLADA (2483-265-LE26, ANEXO 1): filas de 2 celdas ("DOMICILIO : | COMUNA :") y filas de 1
        // celda que son CAMPOS ("RUT :", "NOMBRE REPRESENTANTE LEGAL :"). Se distinguen de un título
        // ("DATOS DEL PROPONENTE:") porque el campo EMPIEZA nombrando el dato que pide. Sin esto el RUT y el
        // representante legal salían en blanco.
        if (RE_FILA_UNICA_ES_CAMPO.test(textoDeRuns(p[0]))) continue;
        const indice = offsetsIndices.get(offsetCelda + p.index!);
        if (indice != null) out.add(indice);
      }
    }
  }
  return out;
}

// ── ¿Este anexo lo tenemos que presentar, o no nos corresponde? ───────────────────────────
// Muchos anexos traen al pie una nota que dice explícitamente quién debe presentarlos. La más
// común, y el caso que motivó esto (ANEXO N°4 de 1057480-41-LP26):
//
//   "Nota: Todos los representantes de la Unión Temporal de Proveedores deben presentar este
//    anexo, en caso de que el oferente no sea una Unión Temporal de Proveedores NO DEBE PRESENTAR
//    ESTE ANEXO."
//
// Sin leer esa nota, el sistema hacía lo peor de los dos mundos: la IA (con razón) dejaba los
// datos de la UTP sin llenar por no corresponder, pero la fecha, la firma y el timbre SÍ se
// estampaban — el usuario descargaba un documento a medio llenar y parecía una falla del relleno,
// cuando en realidad ese anexo no había que presentarlo. Detectarlo acá permite decirlo de frente
// en la pantalla en vez de entregar un documento ambiguo.
//
// Es deliberadamente ESTRECHO (una frase casi literal, no una inferencia): un falso positivo
// dejaría un anexo obligatorio sin autocompletar, que es peor que no avisar nada. Por eso exige la
// frase completa "no debe/corresponde presentar … anexo" — no alcanza con que el documento
// mencione una UTP.
export interface AvisoNoAplica { motivo: string; evidencia: string }

const RE_NO_PRESENTAR = /no\s+(?:debe|deben|corresponde|correspondera|corresponder[áa])\s+(?:presentar|adjuntar|completar)\s+(?:el\s+|este\s+|dicho\s+|el\s+presente\s+)?anexo/i;
const RE_CONDICION_UTP = /(uni[óo]n\s+temporal|u\.?t\.?p\.?)/i;
const RE_CONDICION_NATURAL = /persona\s+natural/i;

// La misma nota dicha al revés: «ESTE FORMULARIO DEBERÁ SER COMPLETADO EXCLUSIVAMENTE POR PROPONENTES
// QUE PRESENTEN SU OFERTA A TRAVÉS DE UNA UNIÓN TEMPORAL DE PROVEEDORES» (FORMULARIO Nº1B,
// 1057922-28-LP26): se llenaba con la razón social y el RUT como si postuláramos en UTP. Igual de
// estrecha: exige «exclusiva/únicamente» y que lo que sigue nombre a la UTP o a la persona natural.
const RE_SOLO_PARA = /(?:exclusivamente|[uú]nicamente)\s+(?:por|para|a|en\s+caso\s+de)\b[^.]{0,120}?(uni[óo]n(?:es)?\s+temporal(?:es)?|\bu\.?t\.?p\.?\b|persona\s+natural)/i;

export function detectarAvisoNoAplica(parrafos: Parrafo[]): AvisoNoAplica | null {
  for (const p of parrafos) {
    if (!RE_NO_PRESENTAR.test(p.texto) && !RE_SOLO_PARA.test(p.texto)) continue;
    // «firmado exclusivamente por el representante legal…, o bien, persona natural, según proceda» (2785-91-LP26) nos incluye.
    if (!RE_NO_PRESENTAR.test(p.texto) && /\bo\s+bien\b|jur[ií]dica/i.test(p.texto.match(RE_SOLO_PARA)?.[0] ?? '')) continue;
    // Solo interesa la condición que NO cumplimos: la empresa postula como persona jurídica
    // individual. Una nota tipo "las personas jurídicas no deben presentar este anexo" es
    // justamente la que aplica; una que hable de otra cosa se ignora.
    const esUTP = RE_CONDICION_UTP.test(p.texto);
    const esNatural = RE_CONDICION_NATURAL.test(p.texto);
    if (!esUTP && !esNatural) continue;
    return {
      motivo: esUTP
        ? 'Este anexo solo lo presentan las Uniones Temporales de Proveedores (UTP). Esta empresa postula como persona jurídica individual, así que no corresponde presentarlo.'
        : 'Este anexo es para oferentes persona natural. Esta empresa postula como persona jurídica, así que no corresponde presentarlo.',
      evidencia: p.texto.slice(0, 400),
    };
  }
  return null;
}

/** El aviso vale para SU anexo. En un Word con varios pegados, el «solo UTP» de uno dejaba vacíos los demás, precios incluidos
 *  (5040-11-LE26): ahí se devuelven los tramos que no corresponden, y el aviso general solo si no corresponde ninguno. */
export function avisoNoAplicaPorAnexo(xml: string, parrafos: Parrafo[]): { aviso: AvisoNoAplica | null; tramos: { indiceInicio: number; indiceFin: number }[] } {
  const aviso = detectarAvisoNoAplica(parrafos);
  if (!aviso) return { aviso, tramos: [] };
  const anexos = detectarFormularios(xml);
  const tramos = anexos.filter(f => detectarAvisoNoAplica(parrafos.filter(p => p.indice >= f.indiceInicio && p.indice <= f.indiceFin)));
  return anexos.length < 2 || !tramos.length || tramos.length === anexos.length ? { aviso, tramos: [] } : { aviso: null, tramos };
}

// ── Checkboxes NATIVOS de Word (☐/☒, controles de contenido `<w14:checkbox>`) ─────────────
// BUG REAL (2-sep-2026, FORMATO N°6 PROGRAMAS DE INTEGRIDAD, 4328-32-LP26, reportado por el
// usuario: "tampoco me deja marcar en los recuadros"). Estos cuadraditos NO son texto ni un
// blanco: son un `<w:sdt>` con su propio interruptor interno (`<w14:checked w14:val="0|1"/>`),
// un mecanismo de Word completamente distinto al de cualquier otro blanco de este archivo. Hasta
// ahora el motor no los reconocía en absoluto — ni para leerlos ni para marcarlos — así que la
// única señal que veía era el glifo "☐" como texto suelto, y (antes de otro fix del mismo día)
// terminaba tratándolo como la etiqueta de un párrafo vecino.
//
// Alcance a propósito acotado: solo se reconocen PARES/GRUPOS de 2+ checkboxes en la MISMA fila de
// una tabla (el patrón real medido: "Cumple ☐ | No cumple ☐"), donde el usuario elige UNA opción.
// Un checkbox suelto (sin hermanos en su fila) queda fuera de este barrido — no hay como decidir
// solo, así que se deja para cuando aparezca un caso real que lo pida.
export interface OpcionCheckbox { paraId: string; etiqueta: string; marcado: boolean }
export interface GrupoCheckbox {
  id: string; contexto: string; opciones: OpcionCheckbox[];
  /** Opciones escritas con paréntesis vacíos «( ) Persona Natural», no checkboxes de Word: se marcan
   *  escribiendo una X dentro del paréntesis (marcarParentesis), no con marcarCheckbox. */
  parentesis?: boolean;
}

// «( ) Persona Natural / ( ) Persona Jurídica / ( )Otra (Indicar) ____» — una opción por párrafo, con
// el paréntesis (o corchete) vacío al inicio (FORMULARIO Nº1A, 1057922-28-LP26). Dos o más párrafos
// seguidos así forman UN grupo: el usuario elige una opción en la pantalla, igual que con los
// checkboxes de Word. El contexto es el párrafo con texto anterior («Naturaleza Jurídica (marcar opción):»).
const RE_OPCION_PARENTESIS = /^\s*[([](\s*[xX✓✔]?\s*)[)\]]\s*(\S.*)$/;
export function detectarGruposParentesis(parrafos: Parrafo[]): GrupoCheckbox[] {
  const grupos: GrupoCheckbox[] = [];
  let actual: { opciones: OpcionCheckbox[]; contexto: string } | null = null;
  let ultimoTexto = '';
  const cerrar = () => {
    if (actual && actual.opciones.length >= 2) grupos.push({ id: actual.opciones[0].paraId, contexto: actual.contexto, opciones: actual.opciones, parentesis: true });
    actual = null;
  };
  for (const p of parrafos) {
    const texto = (p.texto || '').replace(/\s+$/, '');
    if (!texto.trim()) continue;                      // los vacíos de espaciado no cortan el grupo
    const m = texto.match(RE_OPCION_PARENTESIS);
    // El paréntesis tiene que estar VACÍO (o ya marcado) y ser corto: «(Ley 19.886) …» no es una opción.
    if (m && m[1].length <= 20 && m[2].replace(/_{3,}.*$/, '').trim().length <= 60) {
      if (!actual) actual = { opciones: [], contexto: ultimoTexto };
      actual.opciones.push({ paraId: p.paraId, etiqueta: m[2].replace(/\s*_{3,}.*$/, '').trim(), marcado: /[xX✓✔]/.test(m[1]) });
      continue;
    }
    cerrar();
    ultimoTexto = texto.trim().slice(0, 200);
  }
  cerrar();
  return grupos;
}

// Bloques `<w:sdt>...</w:sdt>` de un tramo de XML. Los checkbox de Word nunca traen otro `<w:sdt>`
// adentro (a diferencia de las tablas, que sí anidan) — el primer `</w:sdt>` que aparece siempre
// cierra el que abrió, así que no hace falta el manejo especial que sí necesita `iterarTablas`.
function bloquesSdt(texto: string): { cuerpo: string; inicio: number }[] {
  const out: { cuerpo: string; inicio: number }[] = [];
  const re = /<w:sdt>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    const finTag = texto.indexOf('</w:sdt>', m.index);
    if (finTag < 0) continue;
    out.push({ cuerpo: texto.slice(m.index, finTag + '</w:sdt>'.length), inicio: m.index });
  }
  return out;
}

const RE_CHECKBOX_MARCADO = /<w14:checked\s+w14:val="(\d)"\s*\/>/;

export function detectarGruposCheckbox(xml: string): GrupoCheckbox[] {
  const grupos: GrupoCheckbox[] = [];
  for (const tabla of iterarTablas(xml)) {
    const filas = [...tabla.cuerpo.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map(m => m[1]);
    if (filas.length < 2) continue; // necesita encabezado + al menos una fila de datos
    // Los rótulos de columna viven en la PRIMERA fila (el encabezado nunca trae checkboxes).
    const celdasEncabezado = [...filas[0].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map(m => textoDeRuns(m[1]).trim());

    for (let f = 1; f < filas.length; f++) {
      const sdts = bloquesSdt(filas[f]).filter(s => /<w14:checkbox>/.test(s.cuerpo));
      if (sdts.length < 2) continue; // menos de 2 opciones no es un grupo de elección (ver alcance arriba)

      // Contexto = el texto ANTES del primer checkbox de la fila — la celda descriptiva de qué se
      // está preguntando ("El/La representante legal... declara que..."), siempre la primera
      // columna, nunca dentro de un `<w:sdt>`.
      const contexto = textoDeRuns(filas[f].slice(0, sdts[0].inicio)).trim();

      const opciones: OpcionCheckbox[] = sdts.map((s, i) => {
        const marcado = RE_CHECKBOX_MARCADO.exec(s.cuerpo)?.[1] === '1';
        const paraId = s.cuerpo.match(/<w:p\b[^>]*w14:paraId="([0-9A-Fa-f]+)"/)?.[1] ?? '';
        // Mismo índice de columna que en el encabezado, saltando la primera celda (la
        // descriptiva). Si el conteo no calza (gridSpan, encabezado distinto) se cae a un rótulo
        // genérico — nunca se inventa el nombre de una columna que no se pudo leer.
        const etiqueta = celdasEncabezado[i + 1] || `Opción ${i + 1}`;
        return { paraId, etiqueta, marcado };
      }).filter(o => o.paraId);

      if (opciones.length < 2) continue;
      grupos.push({ id: opciones[0].paraId, contexto, opciones });
    }
  }
  return grupos;
}

// ── Punto de entrada: analiza un XML completo y devuelve los patrones + secciones ─────────
// Celda de tabla que trae SOLO rótulos de neto / IVA / total uno debajo del otro, sin casilla al
// lado (caso real 4022-19-LE26, Anexo 4: «Valor neto», «Impuesto IVA», «Valor Total» dentro de la
// celda «Precio Total»). Cada rótulo es una casilla que se escribe al final de su propio párrafo.
// `textoCelda` es como la ve el patrón de tabla al usarla de etiqueta de fila para la celda vecina.
const PIE_SUELTO = '\u0000pie-suelto';
function detectarPieApiladoEnCelda(xml: string, parrafos: Parrafo[]): { textoCelda: string; candidatos: CandidatoCelda[] }[] {
  const porIndice = new Map(parrafos.map(p => [p.indice, p]));
  const out: { textoCelda: string; candidatos: CandidatoCelda[] }[] = [];
  for (const tabla of extraerTablasCrudo(xml)) {
    for (const fila of tabla.filas) {
      for (const celda of fila.celdas) {
        const conTexto = celda.indicesParrafos.map(i => porIndice.get(i)).filter((p): p is Parrafo => !!p && p.texto.trim() !== '');
        const roles = rolesPieApilado(conTexto.map(p => p.texto));
        if (!roles) continue;
        out.push({
          textoCelda: celda.texto.replace(/\s+/g, ' ').trim(),
          candidatos: conTexto.map((p, i) => ({ etiqueta: p.texto.trim(), paraId: p.paraId, indice: p.indice, dosPuntos: true, pieApilado: roles[i] })),
        });
      }
    }
  }
  // Lo mismo con párrafos SUELTOS, cada uno con su «$» ya impreso y nada después (808211-6-LE26,
  // Anexo 8: «NETO: $ / IVA: $ / BRUTO: $» bajo «Completar los siguientes datos»). Seguidos, 2 o 3,
  // con el vocabulario cerrado de rolesPieApilado; el monto va pegado al «$».
  const yaTomados = new Set(out.flatMap(o => o.candidatos.map(c => c.indice)));
  const conTextoSuelto = parrafos.filter(p => p.texto.trim() !== '');
  for (let i = 0; i < conTextoSuelto.length; i++) {
    const racha: Parrafo[] = [];
    for (let j = i; j < conTextoSuelto.length && racha.length < 3; j++) {
      const p = conTextoSuelto[j];
      if (!/^[^$]{2,40}\$\s*$/.test(p.texto) || yaTomados.has(p.indice)) break;
      if (racha.length && p.indice !== racha[racha.length - 1].indice + 1) break;
      racha.push(p);
    }
    const roles = racha.length >= 2 ? rolesPieApilado(racha.map(p => p.texto.replace(/[\s:.\-]*\$\s*$/, ''))) : null;
    if (!roles) continue;
    racha.forEach(p => yaTomados.add(p.indice));
    out.push({
      textoCelda: PIE_SUELTO,
      candidatos: racha.map((p, k) => ({ etiqueta: p.texto.trim(), paraId: p.paraId, indice: p.indice, dosPuntos: true, pieApilado: roles[k] })),
    });
    i += racha.length - 1;
  }
  return out;
}

export function analizarAnexo(xml: string, { postulaComoUTP = false }: { postulaComoUTP?: boolean } = {}) {
  const parrafos = listarParrafos(xml);
  const secciones = detectarSecciones(parrafos, postulaComoUTP);
  // Ver tapadoPorCuadroOpaco (anexos-docx.ts, listarParrafos): párrafos NORMALES del cuerpo que
  // quedan tapados detrás de un cuadro de texto flotante opaco dibujado encima — contenido que
  // Word no muestra en la página visible (caso real 4777-24-LE26: el cuadro trae el ANEXO N°2
  // real y visible; "ANEXO N°1-A", debajo, nunca se ve). Se descarta acá, antes de cualquier
  // patrón de detección, para que ninguno de los cinco (celda, tabla, inline, "Etiqueta:", firma)
  // lo ofrezca como casilla.
  const indicesTapadosPorCuadro = new Set(
    parrafos.filter(p => p.tapadoPorCuadroOpaco).map(p => p.indice),
  );

  // El patrón de tabla (1b) va PRIMERO — tiene mejor etiqueta — y el patrón plano (1) solo
  // aporta los índices que la tabla no reclamó, para no mostrar el mismo blanco dos veces con
  // una etiqueta buena y otra mala ("CO").
  const candidatosTabla = detectarCandidatosTabla(xml)
    .filter(c => !indicesTapadosPorCuadro.has(c.indice));
  // Set AMPLIO: no solo los índices que el patrón de tabla eligió como destino final
  // (`indicesTabla`), sino TODOS los párrafos de las celdas de datos de esas tablas — ver
  // indicesEnCeldasDeDatosDeTabla arriba. Evita que el patrón 1 dispute con el patrón de tabla
  // un párrafo "de más" de la MISMA celda con menos contexto que el que la tabla ya tiene.
  const indicesTabla = new Set([
    ...candidatosTabla.map(c => c.indice),
    ...indicesEnCeldasDeDatosDeTabla(xml),
  ]);
  // Relleno de tabla que nunca es un campo real (ver parrafosQueNuncaSonCampoEnTabla): ni como
  // valor apuntado por el candidato (el caso real encontrado), ni celdas angostas de puro layout.
  // Se le suma el párrafo vacío que Word inserta obligatoriamente DESPUÉS de cada tabla (ver
  // primerParrafoTrasTablaSiEstaVacio) — mismo problema, mirando hacia el otro lado.
  const parrafosSinCampo = new Set([
    ...parrafosQueNuncaSonCampoEnTabla(xml),
    ...primerParrafoTrasTablaSiEstaVacio(xml),
  ]);
  const indicesEnCelda = indicesDentroDeCelda(xml);
  const candidatosCeldaCrudos = detectarCandidatosCelda(parrafos, parrafosSinCampo, indicesEnCelda)
    .filter(c => !indicesTabla.has(c.indice))
    .filter(c => !parrafosSinCampo.has(c.indice))
    .filter(c => !indicesTapadosPorCuadro.has(c.indice))
    .filter(c => {
      const precedeBloqueNoRellenable = blancoPrecedeBloqueNoRellenable(xml, c.paraId);
      if (precedeBloqueNoRellenable) {
        logExclusion('blanco antes de tabla/lista numerada',
          `"${c.etiqueta}" (paraId ${c.paraId}) — el párrafo vacío que le seguía es en realidad el inicio de otro bloque, no su valor`);
      }
      return !precedeBloqueNoRellenable;
    });

  // Los campos de una sección OMITIDA (Persona Natural / UTP, cuando postulamos como jurídica) ya
  // no se descartan: se muestran igual para que un humano pueda llenarlos, pero se marcan para que
  // NUNCA se autocompleten solos. Antes desaparecían por completo y las cajas "INTEGRANTES DE LA
  // UTP", "DATOS DEL REPRESENTANTE O APODERADO" y "DATOS DEL EJECUTIVO COORDINADOR" salían en
  // pantalla sin una sola casilla — y si la empresa sí postula en UTP alguna vez, no había forma de
  // completarlas. La regla original ("no rellenar solo lo que no nos corresponde") se mantiene
  // intacta; lo que cambia es que ahora se ven.
  const candidatosPlaceholderReemplazar = detectarPlaceholdersReemplazar(parrafos)
    .filter(c => !indicesTapadosPorCuadro.has(c.indice));
  const placeholdersFirmaSinTexto = detectarPlaceholdersFirmaSinTexto(parrafos)
    .filter(c => !indicesTapadosPorCuadro.has(c.indice));
  const yaCandidatos = new Set([...candidatosTabla, ...candidatosCeldaCrudos, ...candidatosPlaceholderReemplazar].map(c => c.indice));
  // Los «Etiqueta:» que ya ve el patrón 5 siguen siendo suyos (mismo flujo de siempre); solo se marcan
  // para que no desaparezcan si quedan sin dato. Los rótulos sin «:» entran como casillas nuevas.
  const indicesPatron5 = new Set(detectarCamposConDosPuntos(parrafos).map(c => c.indice));
  const rotulosSolos = detectarRotulosSolosEnCelda(xml)
    .filter(c => !yaCandidatos.has(c.indice) && !indicesTapadosPorCuadro.has(c.indice));
  const candidatosRotuloSolo = rotulosSolos.filter(c => !indicesPatron5.has(c.indice));
  const indicesCampoEnCelda = new Set(rotulosSolos.filter(c => indicesPatron5.has(c.indice)).map(c => c.indice));
  const candidatosCeldaTodos = [...candidatosTabla, ...candidatosCeldaCrudos, ...candidatosPlaceholderReemplazar, ...candidatosRotuloSolo];
  const indicesDeTabla = new Set(candidatosTabla.map(c => c.indice));
  const habilitados = new Set(acotarASeccionesHabilitadas(candidatosCeldaTodos, secciones, indicesDeTabla).map(c => c.indice));
  const { aviso: avisoNoAplica, tramos: tramosQueNoAplican } = avisoNoAplicaPorAnexo(xml, parrafos);
  const enAnexoAjeno = (indice: number) => !postulaComoUTP && tramosQueNoAplican.some(t => indice >= t.indiceInicio && indice <= t.indiceFin);
  const indicesSoloManual = new Set(
    candidatosCeldaTodos.filter(c => c.soloManual || !habilitados.has(c.indice) || enAnexoAjeno(c.indice)).map(c => c.indice),
  );

  // Cualquier etiqueta que mencione "firma" (ej. "Firma y Timbre del Oferente o Representante
  // Legal:" seguida de una celda vacía — patrón real visto en anexos reales, DISTINTO de la
  // raya de guiones que cubre detectarLineasFirma) no es un dato de texto: es el lugar donde va
  // la IMAGEN de la firma escaneada. Bug real encontrado en pruebas contra un anexo real: sin
  // esto, caía al flujo normal diccionario→IA y la IA a veces la matcheaba mal contra
  // representante_cargo, escribiendo un cargo inventado ahí en vez de insertar la firma.
  // Se mira la etiqueta COMPLETA a propósito: en una etiqueta compuesta el "firma" puede estar de
  // los dos lados según de dónde venga — "Firma: — Para uso exclusivo Proveedor Adjudicado"
  // (contexto de fila — nombre de columna, de detectarCandidatosTabla) o "… — Firma y Timbre"
  // (contexto — campo, de desambiguarDuplicados).
  const esEtiquetaFirma = (etiqueta: string) => /firma/i.test(etiqueta);

  // …pero que un campo pida UNA firma no significa que pida LA NUESTRA. Mismo principio
  // conservador que el diccionario (ver anexos-diccionario.ts): si la etiqueta no dice de quién es
  // la firma, no se adivina. Caso real 4291-38-LP26, FORMULARIO N°4 (acta de capacitación): trae
  // una columna "Firma" para los asistentes a la capacitación y DOS bloques de cierre, "Para uso
  // exclusivo Proveedor Adjudicado" y "Para uso exclusivo Universidad de Antofagasta" — estampar
  // nuestra firma escaneada en los tres es sencillamente falso. Solo se firma donde la etiqueta
  // dice oferente / proponente / proveedor / contratista / representante legal.
  //
  // El lado NEGATIVO (RE_FIRMA_CONTRAPARTE) es tan necesario como el positivo: hay leyendas que
  // nombran a los dos a la vez ("FIRMA Y TIMBRE REPRESENTANTE LEGAL      FIRMA Y TIMBRE EVALUADOR",
  // los dos bloques en el MISMO párrafo — anexos 7 y 8 de 1057480-41-LP26). Ahí la mención al
  // oferente es real pero no alcanza para saber DÓNDE va nuestra firma dentro del párrafo, así que
  // no se estampa nada y lo firma un humano. (RE_FIRMA_NUESTRA/RE_FIRMA_CONTRAPARTE ahora viven a
  // nivel de módulo — los reusa precedeFirmaContraparte más abajo.)
  const esFirmaPropia = (etiqueta: string) =>
    esEtiquetaFirma(etiqueta) && RE_FIRMA_NUESTRA.test(etiqueta) && !RE_FIRMA_CONTRAPARTE.test(etiqueta);
  // Para una RAYA de firma no se exige la palabra "firma" en la leyenda: la raya de 10+ guiones ya
  // es la señal de que ahí se firma, y hay leyendas reales que no la dicen ("Nombre Persona Natural
  // o Representante legal…", ver RE_LEYENDA_FIRMA). Solo se decide DE QUIÉN es.
  //
  // Y cuando la leyenda no nombra a NADIE ("NOMBRE Y FIRMA", "Firma", a secas) hay una segunda
  // señal, del documento completo, que resuelve la ambigüedad sin adivinar: si en ninguna parte del
  // anexo aparece una contraparte que firme (evaluador, comisión evaluadora, ministro de fe,
  // entidad licitante, mandante, inspector), entonces la única firma que ese documento puede pedir
  // es la nuestra. BUG REAL (3909-9-LE26, ANEXO N°1): un anexo de identificación del oferente que se
  // autocompleta entero, cuyo pie dice solo "NOMBRE Y FIRMA", salía sin firma. La regla conservadora
  // sigue mandando donde de verdad hay dos bloques (ahí sí "no se adivina", ver arriba), y en
  // cualquier caso el usuario decide lugar por lugar desde la pantalla antes de generar.
  const hayContraparteEnElDocumento = parrafos.some(p => RE_FIRMA_CONTRAPARTE.test(p.texto));
  const esRayaFirmaPropia = (contexto: string) => {
    if (RE_FIRMA_CONTRAPARTE.test(contexto)) return false;
    if (RE_FIRMA_NUESTRA.test(contexto)) return true;
    return !hayContraparteEnElDocumento;
  };
  // Las celdas de firma AJENA (ni nuestra firma ni un dato que tengamos) quedan fuera de los dos
  // grupos: no reciben la imagen, y tampoco vuelven al flujo diccionario→IA, que es donde antes
  // terminaban rellenadas con un cargo inventado. Las llena a mano quien corresponda.
  const candidatosFirmaCelda = candidatosCeldaTodos.filter(c => esFirmaPropia(c.etiqueta));
  // Neto / IVA / total apilados en una celda: cada rótulo pasa a ser casilla, y la celda vecina
  // deja de heredarlos como etiqueta de fila (si no, «Descripción» parecía pedir el monto).
  const pieApilado = detectarPieApiladoEnCelda(xml, parrafos);
  const rotulosApilados = new Set(pieApilado.map(p => p.textoCelda));
  const textosPieSuelto = new Set(pieApilado.filter(p => p.textoCelda === PIE_SUELTO).flatMap(p => p.candidatos.map(c => c.etiqueta.replace(/\s+/g, ' '))));
  const candidatosCelda = [
    ...candidatosCeldaTodos.filter(c => !esEtiquetaFirma(c.etiqueta) && !textosPieSuelto.has(c.etiqueta.replace(/\s+/g, ' ').trim())).map(c => {
      const [fila, ...columna] = c.etiqueta.split(' — ');
      return columna.length && rotulosApilados.has(fila.replace(/\s+/g, ' ').trim()) ? { ...c, etiqueta: columna.join(' — ') } : c;
    }),
    ...pieApilado.flatMap(p => p.candidatos),
  ];

  // El patrón 5 ("Etiqueta:" sola, sin celda ni raya al lado — ver más abajo) TAMBIÉN puede pedir
  // una firma. BUG REAL (1227338-6-LE26): un cuadro de texto flotante trae "FIRMA REPRESENTANTE
  // LEGAL:" y "RUT:" impresos directo, sin ninguna celda vacía ni raya de guiones (en el papel
  // original, la firma se estampa a mano ENCIMA de ese texto). Sin esto, "FIRMA REPRESENTANTE
  // LEGAL:" caía al flujo normal diccionario→IA, que no tiene ninguna forma de insertar una
  // IMAGEN — el párrafo quedaba intacto, sin firma y sin siquiera avisar que faltaba. Se separa
  // ACÁ, antes de armar `parrafos` en RAW (detectarCamposConDosPuntos no depende de nada de lo de
  // abajo), para que reciba la imagen igual que cualquier otra firma.
  const camposConDosPuntosCrudo = acotarASeccionesHabilitadas(detectarCamposConDosPuntos(parrafos), secciones)
    .filter(c => !indicesTapadosPorCuadro.has(c.indice))
    .map(c => (indicesCampoEnCelda.has(c.indice) ? { ...c, campoEnCelda: true } : c));
  const camposDosPuntosFirma = camposConDosPuntosCrudo.filter(c => esFirmaPropia(c.etiqueta));
  const camposConDosPuntosSinFirma = camposConDosPuntosCrudo.filter(c => !esEtiquetaFirma(c.etiqueta));

  // El mismo filtro esFirmaPropia que ya se aplicaba a las CELDAS de firma vale igual para las
  // RAYAS y leyendas — antes no se aplicaba y era un bug real: en 1057480-41-LP26 los anexos 6 y 9
  // cierran con "________ / FIRMA Y TIMBRE EVALUADOR", el bloque que llena el HOSPITAL al evaluar
  // la oferta, y ahí se estampaba nuestra firma escaneada. Firmar por el evaluador de la licitación
  // es bastante peor que dejar el documento sin firmar.
  // BUG REAL (4928-14-LP26, tabla [Nombre | RUT | Firma] de 3 filas): el Caso C de
  // detectarLineasFirma sube al párrafo vacío INMEDIATAMENTE anterior a la leyenda "Firma" para
  // usarlo de hueco donde firmar — pero en una tabla ese vacío puede ser la celda de VALOR de la
  // fila de ARRIBA ("R.U.T." + su propio vacío), no espacio libre. Sin este cruce, la imagen de la
  // firma se estampaba en la celda del RUT y la celda de "Firma" quedaba vacía. Un párrafo que YA
  // es el valor reclamado de OTRA etiqueta nunca puede ser también "el hueco para firmar".
  //
  // A propósito `candidatosCelda` (YA sin las etiquetas de firma, ver el filtro de arriba) y NO
  // `candidatosCeldaTodos`: la propia fila "Firma" también calza con el Patrón 1 genérico
  // (etiqueta + celda vacía, `candidatosCeldaTodos` SÍ la trae) — usar esa lista sin filtrar
  // excluía la celda de la firma DE SU PROPIA fila, dejando `todasLasLineasFirma` vacío entero.
  const indicesYaClaimedosPorCandidato = new Set(candidatosCelda.map(c => c.indice));
  const todasLasLineasFirma = detectarLineasFirma(parrafos, indicesConBordeSuperiorDeCeldaVisible(xml))
    .filter(f => !indicesTapadosPorCuadro.has(f.indice))
    .filter(f => !indicesYaClaimedosPorCandidato.has(f.indice))
    .filter(f => !enAnexoAjeno(f.indice));
  // BLOQUES DE FIRMA AMBIGUOS — no se estampan (esRayaFirmaPropia los descarta a propósito, ver
  // arriba: "no se adivina cuál raya es cuál"), pero hasta hoy desaparecían del todo: ni firma, ni
  // aviso. Caso real (26-ago-2026, auditoría, 1057480-41-LP26 ANEXO_N°7): "FIRMA Y TIMBRE
  // REPRESENTANTE LEGAL … FIRMA Y TIMBRE EVALUADOR" en el mismo párrafo, con el propio documento
  // advirtiendo "EN CASO CONTRARIO SU PROPUESTA SERÁ DECLARADA INADMISIBLE" — el usuario vio "0
  // casillas pendientes" dos veces, con dos semanas de diferencia, sin ninguna pista de que ahí
  // faltaba firmar. Se distingue del caso legítimo (un bloque que SOLO nombra al evaluador, sin
  // mención nuestra — ahí no hay nada que nos toque firmar y no corresponde avisar): un bloque
  // AMBIGUO menciona a las DOS partes a la vez, que es justo la condición que hace que
  // esRayaFirmaPropia devuelva false por su primera rama.
  const bloquesFirmaAmbiguos = todasLasLineasFirma.filter(f =>
    RE_FIRMA_CONTRAPARTE.test(f.contexto) && RE_FIRMA_NUESTRA.test(f.contexto));
  // El MISMO bloque de firma puede ser visto por dos patrones a la vez: el caso C de
  // detectarLineasFirma (leyenda sin raya → devuelve el párrafo VACÍO de ARRIBA, donde se firmaría a
  // mano) y el patrón 5 (la leyenda misma, "FIRMA REPRESENTANTE LEGAL:", terminada en dos puntos).
  //
  // BUG REAL (1227338-6-LE26, encontrado abriendo el .docx generado en Word y contando las formas):
  // los 6 anexos cierran con un CUADRO DE TEXTO flotante que contiene las tres líneas del pie
  // ("FIRMA REPRESENTANTE LEGAL:" / "RUT:" / "SANTIAGO, ___"). En 2 de los 6, el párrafo anterior a
  // la leyenda estaba vacío, así que los dos patrones vieron el mismo bloque: se estampaban DOS
  // firmas, y peor — la del caso C caía en ese párrafo vacío, que vive FUERA del cuadro de texto.
  // Resultado en pantalla: dos de los seis anexos aparecían SIN firma en su pie (la imagen quedaba
  // suelta en el cuerpo del documento, arriba del recuadro).
  //
  // Cuando los dos patrones apuntan al mismo bloque manda SIEMPRE el patrón 5: apunta al párrafo que
  // contiene la leyenda, o sea al mismo contenedor donde el pie realmente vive (cuadro de texto,
  // celda o cuerpo), y `sinRaya` hace que la imagen se agregue sin borrar la etiqueta. El hueco de
  // arriba solo se conserva si no hay ninguna leyenda con dos puntos justo debajo.
  // Cuál de los dos gana depende de qué haya arriba de la leyenda:
  //  · un párrafo VACÍO (caso C) → gana el patrón 5, por lo dicho arriba;
  //  · una RAYA de guiones real (casos A y B) → gana la raya, que es el lugar de firma clásico:
  //    la imagen la reemplaza y queda exactamente donde el organismo dibujó la línea.
  const indicesDosPuntosFirma = new Set(camposDosPuntosFirma.map(c => c.indice));
  const lineasFirmaRaya = todasLasLineasFirma
    .filter(f => esRayaFirmaPropia(f.contexto))
    .filter(f => !(parrafos[f.indice]?.vacio && indicesDosPuntosFirma.has(f.indice + 1)));
  const indicesConRayaArriba = new Set(
    lineasFirmaRaya.filter(f => !parrafos[f.indice]?.vacio).map(f => f.indice + 1),
  );
  const lineasFirma: LineaFirma[] = unaFirmaPorBloque(parrafos, lineasFirmaRaya, [
    ...candidatosFirmaCelda.map(c => ({
      paraId: c.paraId, indice: c.indice, contexto: c.etiqueta,
      pideTimbre: /timbre/i.test(c.etiqueta), pideNombre: RE_PIDE_NOMBRE.test(c.etiqueta), pideRut: RE_PIDE_RUT.test(c.etiqueta),
    })),
    ...camposDosPuntosFirma
      .filter(c => !indicesConRayaArriba.has(c.indice))
      .map(c => ({
        paraId: c.paraId, indice: c.indice, contexto: c.etiqueta,
        pideTimbre: /timbre/i.test(c.etiqueta), pideNombre: RE_PIDE_NOMBRE.test(c.etiqueta), pideRut: RE_PIDE_RUT.test(c.etiqueta), sinRaya: true,
      })),
  ]);
  // La raya de una línea de firma también matchea el patrón 2 (blanco inline, "_{4,}") — se
  // excluye de ahí para no ofrecer un input de texto Y la firma para el mismo párrafo. Esto vale
  // para CUALQUIER raya de firma, sea nuestra o ajena: una raya de guiones bajo "FIRMA Y TIMBRE
  // EVALUADOR" no recibe la imagen (esRayaFirmaPropia la excluye de lineasFirma) pero tampoco es
  // texto que rellenar — sin esto quedaba como blanco inline genérico, ofrecido a la IA como si
  // fuera una casilla cualquiera. También se excluye una FECHA que precede directo a una firma de
  // contraparte (ver precedeFirmaContraparte): esa fecha es del evaluador, no nuestra, y antes se
  // ofrecía a la IA sin ese contexto.
  const indicesRayaFirma = new Set(todasLasLineasFirma.map(f => f.indice));
  const textoDeParrafoPorIndice = (i: number) => parrafos.find(p => p.indice === i)?.texto ?? '';
  const blancosInline = asignarCamposDeBloqueFirmaInline(detectarBlancosInline(xml), lineasFirma)
    .filter(b => !indicesRayaFirma.has(b.indiceParrafo))
    // El segundo renglón de un campo que ocupa dos líneas no es otra casilla — ver
    // esContinuacionDeLaRayaDeArriba.
    .filter(b => !esContinuacionDeLaRayaDeArriba(textoDeParrafoPorIndice, b.indiceParrafo))
    .filter(b => !indicesTapadosPorCuadro.has(b.indiceParrafo))
    .filter(b => !(/fecha/i.test(parrafos[b.indiceParrafo]?.texto || '') && precedeFirmaContraparte(parrafos, b.indiceParrafo)));

  // Patrón 5: solo los que caen en una sección habilitada y no pisan un blanco ya detectado por
  // otro patrón (nunca se rellena dos veces el mismo párrafo).
  const yaCubiertos = new Set([
    ...candidatosCeldaTodos.map(c => c.indice),
    ...lineasFirma.map(f => f.indice),
    ...blancosInline.map(b => b.indiceParrafo),
  ]);
  // Se descarta también si el párrafo SIGUIENTE ya es un blanco VACÍO que otro patrón reclamó
  // (una celda de tabla, o la raya de una firma): ahí el valor va en esa celda/párrafo, no al
  // final de la etiqueta, y escribir en los dos lo pondría duplicado. Se mira el resultado real
  // de esos dos patrones y no "¿el siguiente está vacío?": un párrafo vacío puede haber sido
  // descartado como candidato (ej. blancoPrecedeTabla lo filtró por ser el espaciado antes de una
  // tabla), y en ese caso el campo SÍ queda para este patrón — es exactamente el caso del "RUT:"
  // del FORMULARIO N°2 de 4291-38-LP26, que si no queda sin llenar por caer en el hueco entre los
  // dos patrones.
  //
  // A propósito NO se mira blancosInline acá (aunque sí más abajo, para `c.indice` mismo): un
  // párrafo con blanco inline SIEMPRE trae texto propio ("SANTIAGO, ____ DE ____"), nunca es un
  // "hueco vacío que le pertenece a la etiqueta de arriba" — es un campo INDEPENDIENTE con su
  // propia etiqueta adentro. BUG REAL (1227338-6-LE26, cuadro de texto "FIRMA REPRESENTANTE
  // LEGAL:" / "RUT:" / "SANTIAGO, ___ DE ___", tres líneas sueltas sin ninguna relación entre
  // sí): "RUT:" se descartaba entero porque la línea SIGUIENTE (la fecha) tenía su propio blanco
  // inline — el RUT desaparecía sin ninguna casilla, ni siquiera pendiente, por un campo de OTRA
  // línea que no tiene nada que ver.
  const yaCubiertosComoVacio = new Set([...candidatosCeldaTodos.map(c => c.indice), ...lineasFirma.map(f => f.indice)]);
  // Ni siquiera un título de sección real (nunca un campo, ver indicesFilaTituloMergeada arriba).
  const indicesTituloMergeado = indicesFilaTituloMergeada(xml);
  // Etiquetas que un blanco inline YA reclamó como su rótulo de ARRIBA (rotuloArribaDelBlanco) —
  // ese blanco es una raya en su PROPIO párrafo, uno o más espaciados más abajo de la etiqueta, así
  // que ni `yaCubiertos` (mira el índice de la etiqueta) ni `yaCubiertosComoVacio` (mira el índice
  // INMEDIATO siguiente) lo detectan. BUG REAL (FORMATOS_ADMINISTRATIVOS.docx, 15-sep-2026): al
  // dejar de ofrecer el párrafo vacío de espaciado como candidato de patrón 1 (ver el comentario de
  // más arriba, detectarCandidatosCeldaCrudos), este patrón dejó de estar cubierto por
  // `yaCubiertosComoVacio` y "NOMBRE COMPLETO DEL OFERENTE:" volvió a duplicarse — esta vez contra
  // el patrón 2 (inline) directamente, en vez de contra el patrón 1. Misma etiqueta, mismo texto
  // limpio (ambos quitan los dos puntos de la misma forma), así que el cruce es exacto.
  //
  // Acotado a `posEnParrafo === 0` a propósito: un `rotuloArriba` solo prueba que ESTE blanco es EL
  // valor de esa etiqueta cuando el blanco es TODA la raya de su párrafo (nada antes) — la misma
  // forma "etiqueta / espaciado / raya sola" del bug de arriba. REGRESIÓN encontrada por el propio
  // test suite ("el RUT que cuelga de una firma..."): "RUT:" / "SANTIAGO, ____ DE ____ DEL 2026" —
  // el blanco de la FECHA (que empieza a mitad de su párrafo, después de "SANTIAGO, ") también pide
  // rotuloArribaDelBlanco cuando SU contexto local sale vacío (la coma corta el contexto local a
  // nada) y hereda "RUT" como respaldo — pero ese blanco es la FECHA, no el RUT: no reemplaza a la
  // casilla real de "RUT:". Sin este acote, la etiqueta "RUT" del patrón camposConDosPuntos se
  // descartaba por error, perdiendo el campoFijo (representante_rut) que le asigna
  // asignarCamposDeBloqueFirma más abajo.
  const etiquetasYaCubiertasComoRotuloArriba = new Set(
    blancosInline.filter(b => b.rotuloArriba && b.posEnParrafo === 0).map(b => b.rotuloArriba as string),
  );
  const camposConDosPuntos = camposConDosPuntosSinFirma
    .filter(c => !yaCubiertos.has(c.indice) && !yaCubiertosComoVacio.has(c.indice + 1))
    .filter(c => !indicesTituloMergeado.has(c.indice))
    .filter(c => !etiquetasYaCubiertasComoRotuloArriba.has(c.etiqueta))
    .filter(c => !enAnexoAjeno(c.indice));
  for (const b of blancosInline) if (enAnexoAjeno(b.indiceParrafo)) indicesSoloManual.add(b.indiceParrafo);

  return {
    parrafos, secciones, blancosInline, lineasFirma, indicesSoloManual, bloquesFirmaAmbiguos,
    placeholdersFirmaSinTexto,
    // Los datos que viven DENTRO de un bloque de firma que nombra a su firmante quedan resueltos
    // acá mismo (`campoFijo`), sin pasar por la IA — ver asignarCamposDeBloqueFirma.
    candidatosCelda: asignarCamposDeBloqueFirma(candidatosCelda, lineasFirma),
    camposConDosPuntos: asignarCamposDeBloqueFirma(camposConDosPuntos, lineasFirma),
    avisoNoAplica,
    tripletesFecha: detectarTripletesFecha(blancosInline),
    alternativasExcluyentes: detectarAlternativasExcluyentes(blancosInline),
    gruposCheckbox: [...detectarGruposCheckbox(xml), ...detectarGruposParentesis(parrafos)],
  };
}

// ── Extracción de tablas COMPLETAS (todas las celdas, no solo las vacías) ─────────────────
// Para la vista de "tabla real" en la pantalla de relleno: el usuario pidió ver el documento
// tal cual es (filas y columnas reales), no una lista plana de "etiqueta: input" donde no se
// entiende a qué celda corresponde cada blanco. Reutiliza extraerCeldasDeFila (la misma función
// que ya usa detectarCandidatosTabla) para que "qué celda es un blanco real" sea EXACTAMENTE la
// misma lógica en los dos lugares — nunca dos criterios de "vacío" que puedan divergir.
export interface CeldaTablaCruda {
  texto: string; indiceGlobal: number | null; anchoPct: number | null; ultimoParaId: string | null;
  anchoGeo?: number | null; anchoTipo?: string | null; antesGeo?: number; // ver CeldaCruda

  // Índice global de cada párrafo de la celda — permite cruzar contra blancosInline para pintar
  // un blanco DENTRO de una celda con texto propio (ver el comentario en CeldaCruda).
  indicesParrafos: number[];
}
export interface FilaTablaCruda { celdas: CeldaTablaCruda[] }
export interface TablaCruda { indicePrimero: number | null; filas: FilaTablaCruda[] }

// Mismo problema que resuelve patrón 1b para la ETIQUETA de un blanco (ver detectarCandidatosTabla
// más arriba), pero acá aplicado a la fila COMPLETA para la vista de tabla real: una columna del
// encabezado puede venir partida en 2-3 celdas angostas sueltas en las filas de datos (sin
// <w:vMerge>) — si esas celdas de más se renderizan por POSICIÓN simple (un <td> por celda, en
// orden), la fila entera se corre respecto al encabezado: "UN" (unidad) termina bajo la columna
// "CANTIDAD" y el precio real queda literalmente fuera de la tabla, invisible. Caso real que
// expuso esto: 1738-18-LE26, tabla de materiales con 33 filas donde varias traen 6-7 celdas
// contra las 5 del encabezado. Se ubica cada celda por su posición ACUMULADA real dentro del
// ancho total de la fila (w:tcW, escala pct 0-5000 de OOXML) contra los límites de cada columna
// del encabezado — así una celda angosta decorativa cae en la MISMA columna que su vecina real,
// en vez de correr todo lo que viene después. Probado contra el documento real: reconstruye
// exactamente las columnas correctas para las 33 filas, incluidas las que traen celdas de más.
function alinearFilaConEncabezado(header: CeldaTablaCruda[], fila: CeldaTablaCruda[]): CeldaTablaCruda[] {
  if (fila.length === header.length) return fila; // caso normal (la inmensa mayoría) — nada que alinear

  const columnaDeCadaCelda = columnasPorAncho(...anchosParaAlinear(header, fila));
  const grupos: CeldaTablaCruda[][] = header.map(() => []);
  fila.forEach((c, i) => grupos[columnaDeCadaCelda[i]].push(c));

  return grupos.map(grupo => {
    if (grupo.length === 0) return { texto: '', indiceGlobal: null, anchoPct: null, ultimoParaId: null, indicesParrafos: [] };
    if (grupo.length === 1) return grupo[0];
    // Varias celdas cayeron en la misma columna (típico: 2-3 celdas angostas decorativas, a
    // veces junto con la real) — concatena el texto real si lo hay, y usa como referencia (para
    // saber si es un candidato a rellenar) la única celda que NO es decorativa por ancho; si
    // todas son angostas, ninguna era un dato real de todos modos, cualquiera sirve.
    const texto = grupo.map(c => c.texto).filter(Boolean).join(' ').trim();
    const real = grupo.find(c => c.anchoPct == null || c.anchoPct >= ANCHO_PCT_MINIMO_COLUMNA_REAL) ?? grupo[grupo.length - 1];
    return {
      texto, indiceGlobal: real.indiceGlobal, anchoPct: real.anchoPct, ultimoParaId: real.ultimoParaId,
      indicesParrafos: grupo.flatMap(c => c.indicesParrafos),
    };
  });
}

export function extraerTablasCrudo(xml: string): TablaCruda[] {
  const offsetsIndices = offsetsAIndices(xml);
  const tablas: TablaCruda[] = [];

  for (const tabla of iterarTablas(xml)) {
    const cuerpoTabla = tabla.cuerpo;
    const offsetTabla = tabla.indexCuerpo;

    // Posición de la tabla en la numeración de "índice de párrafo" (para poder agruparla por
    // formulario/anexo igual que el resto de los pendientes) — la del primer párrafo que
    // aparece adentro, sea o no el que se vaya a rellenar.
    const primerParrafo = cuerpoTabla.match(/<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>/);
    const indicePrimero = primerParrafo ? (offsetsIndices.get(offsetTabla + primerParrafo.index!) ?? null) : null;

    const filasXml = [...cuerpoTabla.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)];
    const separadoras = columnasSeparadoras(filasXml.map(f => f[1]));
    const filasCrudo: FilaTablaCruda[] = filasXml.map(filaM => {
      const offsetFila = offsetTabla + filaM.index! + filaM[0].indexOf(filaM[1]);
      const celdas = extraerCeldasDeFila(filaM[1], offsetFila, offsetsIndices);
      return { celdas: celdas.map((c, i) => ({ texto: c.texto, indiceGlobal: separadoras.has(i) ? null : c.indiceGlobal, anchoPct: c.anchoPct, anchoGeo: c.anchoGeo, anchoTipo: c.anchoTipo, antesGeo: c.antesGeo, ultimoParaId: separadoras.has(i) ? null : c.ultimoParaId, indicesParrafos: c.indicesParrafos })) };
    });

    // Se alinea contra el encabezado REAL (que puede no ser la fila 0 si la tabla abre con un
    // título mergeado — ver indiceFilaEncabezado): alinear contra el título dejaba la tabla de una
    // sola columna y se perdían todas las casillas de las filas de datos.
    const iEncabezado = indiceFilaEncabezado(
      filasCrudo.map((f, i) => ({
        completa: f.celdas.length > 0 && f.celdas.every((c, j) => c.texto.trim() !== '' || separadoras.has(j)),
        numCeldas: f.celdas.length,
        tieneCeldaCombinada: filaTieneCeldaCombinada(filasXml[i][1]),
      })),
    );
    const header = iEncabezado >= 0 ? filasCrudo[iEncabezado].celdas : [];
    const filas = filasCrudo.map((f, i) =>
      (iEncabezado < 0 || i <= iEncabezado ? f : { celdas: alinearFilaConEncabezado(header, f.celdas) }));

    tablas.push({ indicePrimero, filas });
  }
  return tablas;
}
