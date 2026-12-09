// app/lib/anexos-dividir.ts
// Divide un anexo YA RELLENADO que trae varios formularios pegados en un solo .docx (patrón
// real visto en documentos de Mercado Público: "FORMULARIO N°1", "FORMULARIO N°1-A",
// "FORMULARIO N°2"…) en un .docx independiente por formulario. Se corre DESPUÉS de rellenar
// (anexos-rellenar.ts) — así el relleno ve el documento completo de una sola vez (un campo
// nunca queda a medias por estar "cortado" en otro fragmento), y esto solo separa el resultado
// final en archivos, sin tocar contenido.
//
// Cada fragmento clona el .docx completo (mismos estilos/tema/imágenes) y le cambia SOLO
// word/document.xml al rango de párrafos de ese formulario + el <w:sectPr> final original (el
// margen/tamaño de página) — así cada archivo abre igual de bien que el original, no una
// versión "pelada".
//
// Si el documento no tiene al menos 2 encabezados "FORMULARIO N°X", no se divide — sigue
// generando un solo archivo como antes (ver `< 2` abajo). Documentos sin ese patrón (la
// mayoría) no se ven afectados.
import JSZip from 'jszip';
import { finDeTabla, compactarVaciosDeRelleno, eliminarRespaldoVmlDuplicado, verificarXmlBienFormado } from '@/app/lib/anexos-docx';

export interface FormularioDetectado { titulo: string; indiceInicio: number; indiceFin: number }

// Los organismos usan indistintamente "FORMULARIO N°X" o "ANEXO N°X" como separador de
// secciones pegadas en un mismo .docx (caso real encontrado: "ANEXO Nº1" / "ANEXO N°2
// ECONOMICO" — antes solo se reconocía "FORMULARIO", así que un documento así no se dividía
// nunca, quedaba como un solo bloque de cientos de párrafos sin segmentar).
//
// Segunda forma (la alternativa después del "|"): a partir de cierto número, el mismo organismo
// puede titular "PAUTA DE EVALUACIÓN TÉCNICA DE INSUMOS CLÍNICOS (ANEXO 11)" — el número va al
// FINAL de una línea descriptiva, entre paréntesis, y SIN el "N°" (caso real 1058086-43-LP26:
// Anexo 1 a 10 usan "ANEXO N°X" al principio de la línea, pero 11, 12 y 13 usan "(ANEXO X)" al
// final). Sin esta segunda forma esos tres anexos no calzaban con ningún encabezado: no se
// dividían en su propio archivo y quedaban fusionados dentro del bloque del ANEXO N°10 anterior.
// BUG REAL (13-ago-2026, caso 1063538-204-LE26): el mismo organismo tituló "FORMULARIO Nº 7" sin
// punto pero "FORMULARIO N.º 8" y "FORMULARIO N.º 9" CON punto ANTES del símbolo º (no después,
// que es el único orden que el regex aceptaba vía el `\.?` al final). Con eso, detectarFormularios
// solo veía el encabezado N°7 y trataba TODO el resto del documento (8, 9, 10…) como si fuera
// parte de ese mismo formulario — "no trae más de un anexo pegado" en un archivo que en realidad
// traía varios. Los signos de puntuación (punto y/o °/º/O) ahora se aceptan en cualquier orden y
// cualquier cantidad entre la "N" y el número.
// TERCERA forma (14-ago-2026, caso real 761391-104-LE26): el mismo organismo puede rotular los
// anexos con LETRA en vez de número — "ANEXO “A”", "ANEXO “B”"… (comillas tipográficas, las que
// pega Word solo). Antes el regex exigía "N" + dígito SIEMPRE, así que un documento así detectaba
// 0 encabezados — el archivo entero (10 anexos con letra) quedaba como un solo bloque sin dividir.
// Anclado a fin de línea (`$`) para no confundir "Anexo A" con el inicio de una oración real
// ("Anexo a la presente declaración…" nunca calza: después de la letra sigue más texto, no el
// fin de la línea) — mismo criterio de "línea sola, nada más" que ya usa el resto del regex.
// Las comillas son OBLIGATORIAS a propósito (no ambas opcionales): sin exigirlas, "ANEXOS" y
// "FORMULARIOS" (el plural, sin número, título genérico de portada) calzaban igual —"ANEXO" +
// la "S" final interpretada como si fuera la letra del anexo— y aparecían como un encabezado
// fantasma antes del primero real. No hay ningún caso real visto con la letra SIN comillas;
// si aparece, mejor perderlo (queda pendiente, sin dividir ese anexo puntual) que arriesgar este
// falso positivo, que contamina TODOS los documentos con un título de portada genérico.
// CUARTA forma (14-ago-2026, caso real 1057536-107-LE26, CESFAM Frutillar): el organismo rotula
// por CATEGORÍA + número — "FORMULARIO A-1"/"A-2"/"A-3" (Administrativos), "FORMULARIO T-1" a
// "T-6" (Técnicos), "FORMULARIO E-1"/"E-2" (Económicos) — letra PRIMERO, guion, número, sin "N"
// en absoluto. Ninguna de las tres formas de arriba lo cubre (todas exigen "N" o comillas
// alrededor de la letra). Documento real de 10.452 párrafos, 12 formularios así, 0 detectados
// antes de esto — el peor caso visto hasta ahora de este mismo bug (título dentro/fuera de tabla
// no aplica acá, esto vive en párrafos sueltos normales; el problema era puramente el regex).
// QUINTA forma (18-ago-2026, caso real 2296-48-LE26, Municipalidad de Conchalí): la palabra puede
// ser "FORMATO" en vez de "FORMULARIO"/"ANEXO" — "FORMATO Nº1-A", "FORMATO  Nº1-B", "FORMATO Nº 3"…
// Es la misma estructura de siempre (palabra + N° + número, con sufijo de letra opcional), solo
// cambia el sustantivo; el documento traía 7 formatos pegados y se detectaban 0. "FORMATO" se suma
// a la alternancia en TODOS los regex del módulo (encabezado, prefijo, pelado y sufijoDeArchivo) —
// si se agrega en uno solo, el encabezado se detecta pero el nombre de archivo sale genérico.
// No reabre el falso positivo del plural ("FORMATOS", que aparece en prosa real de estos mismos
// documentos: "las Bases Administrativas, Bases Técnicas, Formatos, y demás antecedentes"):
// después de la palabra el regex exige N+dígito o comillas+letra, y la "S" del plural no calza
// con ninguno de los dos.
// SEXTA forma (31-ago-2026, caso real 2495-17-B226, Municipalidad de Coyhaique — reportado por el
// usuario como "no me deja separar, ni en local ni en el VPS"): la CATEGORÍA es una palabra, no una
// sola letra — "FORMULARIO ADMI- 1", "FORMULARIO ADMI-2:", "FORMULARIO ADMI- 3", "FORMULARIO
// ADMI-4". Es la CUARTA forma con tres variaciones que ninguna versión previa toleraba: la
// categoría tiene 4 letras (el patrón exigía exactamente UNA), el espacio puede ir DESPUÉS del
// guion ("ADMI- 1", que es como se escribe en 3 de los 4) y el título puede rematar en ":".
// El documento traía los 4 formularios pegados y se detectaban 0, así que la pantalla respondía
// "no trae más de un anexo pegado" — la respuesta indistinguible de un documento que de verdad no
// tiene nada que separar (es justo el fallo silencioso que anexos-cobertura.ts existe para cazar).
// El tope de 8 letras y el anclaje a línea COMPLETA (^…$) son lo que evita que esto se coma prosa.
export const RE_ENCABEZADO_FORMULARIO = /^(?:FORMULARIO|ANEXO|FORMATO)\s*N[.\s]*[°ºO]?[.\s]*\d+|\(\s*ANEXO\s*N?[.\s]*[°ºO]?[.\s]*\d+(?:-[A-Z])?\s*\)\s*$|^(?:FORMULARIO|ANEXO|FORMATO)\s*["“‘'][A-Z]["”’']\s*$|^(?:FORMULARIO|ANEXO|FORMATO)\s*[A-Z]{1,8}\s*-\s*\d+\s*:?\s*$/i;
const LARGO_MAX_ENCABEZADO = 80; // evita falsos positivos: una oración larga que MENCIONA "Formulario N°1" no es un encabezado

// NOVENA forma (15-sep-2026, caso real "FORMATOS_ADMINISTRATIVOS.docx" reportado por el usuario:
// "no me separa los anexos"): el organismo no numera nada — cada formulario pegado abre con
// "FORMATO TIPO <descripción>" ("FORMATO TIPO IDENTIFICACIÓN DEL PROPONENTE", "FORMATO TIPO
// DECLARACIÓN JURADA" ×2, "FORMATO TIPO DECLARACIÓN JURADA PROGRAMA DE INTEGRIDAD"). Ninguna de
// las ocho formas de arriba exige número/letra: sin él, el documento (4 formatos pegados)
// detectaba 0 encabezados. Tampoco calzaba la octava forma (cierre de sección): el cierre real de
// cada formato es "NOMBRE, FIRMA DEL OFERENTE", que empieza con "NOMBRE", no con "FIRMA"/"FECHA"
// (ver RE_CIERRE_SECCION_ANTERIOR) — así que ese fallback tampoco alcanzaba a cubrirlo.
//
// A diferencia de las formas numeradas, "TIPO" no trae ningún ancla estructural (número, comillas)
// que distinga un título real de una mención en prosa ("el formato tipo debe entregarse junto
// con…"). Por eso este regex va SIN el flag 'i' (a propósito, ver esEncabezadoFormulario más abajo)
// y exige mayúsculas reales en toda la línea — la misma convención que usan estos documentos y que
// ya prueba RE_TODO_MAYUSCULAS para la séptima/octava forma. Una oración de prosa real nunca queda,
// ella sola, enteramente en mayúsculas en su propio párrafo.
const RE_FORMATO_TIPO = /^(?:FORMULARIO|ANEXO|FORMATO)\s+TIPO\s+[A-ZÁÉÍÓÚÑÜ0-9][A-ZÁÉÍÓÚÑÜ0-9\s.,()/:_-]*$/;

// Junta la forma con número/letra (case-insensitive, RE_ENCABEZADO_FORMULARIO) con la novena forma
// (case-SENSITIVE a propósito, RE_FORMATO_TIPO) — un solo punto de entrada para las tres funciones
// que antes probaban RE_ENCABEZADO_FORMULARIO directo (loop de tablas, loop de párrafos,
// cortaSubtitulo), así que agregar una décima forma en el futuro no obliga a tocar tres lugares.
function esEncabezadoFormulario(linea: string): boolean {
  return RE_ENCABEZADO_FORMULARIO.test(linea) || RE_FORMATO_TIPO.test(linea);
}

// DÉCIMA forma (27-oct-2026, caso real 4022-19-LE26, Municipalidad de Putre — "me recorta mal los
// anexos"): número SIN "N°", solo o detrás de una palabra de categoría — "ANEXO ADMINISTRATIVO 1",
// "ANEXO TÉCNICO 3", "ANEXO CONÓMICO 4" (sic), "ANEXO  5". Ninguna forma anterior lo cubría (la
// primera exige "N", la cuarta un guion), así que el corte lo hacían los respaldos (séptima y
// octava forma), que caían en «LICITACIÓN PÚBLICA», 2-3 líneas DESPUÉS del título real: el título
// de cada anexo quedaba pegado al final del anterior y los archivos salían «LICITACIÓN_PÚBLICA_N».
// Línea completa (^…$), así que «Anexo 1 debe presentarse…» nunca calza. Solo en párrafos sueltos,
// NO en celdas de tabla: una tabla de «documentos requeridos» trae «Anexo 1», «Anexo 2»… uno por
// celda, sin repetirse, y el filtro de repetidos de candidatosTabla no los atajaría.
const RE_ENCABEZADO_SIN_N_NUMERO = /^(FORMULARIO|ANEXO|FORMATO)\s+(?:\p{L}{3,15}\s+)?(\d+[a-z]?)\s*:?\.?$/iu; // «ANEXO 1b» (587-56-LE26)

// UNDÉCIMA forma (12-nov-2026, caso real 2981-334-LE26, ANEXOS_EDITABLES.doc — «no me separa los
// anexos»): el organismo rotula con UNA LETRA sola, sin «N°» ni número («ANEXO A», «ANEXO B»…, con
// el título «“PROPUESTA ECONÓMICA”» en la línea de abajo) y varios formularios abren con la palabra
// «ANEXO» SOLA en su párrafo y el título debajo. Ninguna de las diez formas anteriores lo cubría:
// 0 encabezados. Sin flag 'i' a propósito (igual que RE_FORMATO_TIPO): una línea que es SOLO
// «ANEXO» o «ANEXO A» en mayúsculas es un rótulo, no prosa. Solo en párrafos sueltos (no tablas),
// porque el índice de «documentos requeridos» trae «ANEXO A», «ANEXO B» uno por celda.
const RE_ENCABEZADO_LETRA_O_SOLO = /^(?:FORMULARIO|ANEXO|FORMATO)(?:\s+[A-Z])?\s*:?\.?$/u;
const RE_ENCABEZADO_SIN_N = { test: (l: string) => RE_ENCABEZADO_SIN_N_NUMERO.test(l) || RE_ENCABEZADO_LETRA_O_SOLO.test(l) };

// Formas medidas el 7-dic-2026 sobre 73 documentos reales, donde quedaban anexos pegados sin separar:
// título numerado largo («ANEXO N° 4: PACTO DE INTEGRIDAD … (CRITERIO EVALUABLE 5%)», o «FORMULARIO 2. CRITERIOS DE
// EVALUACIÓN» sin «N°»), válido solo si lo que sigue al número va TODO en mayúsculas; y «ANEXO OFERTA ECONÓMICA» sin número.
const RE_NUMERO_CON_TITULO = /^(?:FORMULARIO|ANEXO|FORMATO)\s*(?:N[.\s]*[°ºO]?[.\s]*)?\d+(?:\s*-\s*[A-Z])?\s*[:.]\s+(?=\p{L})/iu;
const LARGO_MAX_TITULO_NUMERADO = 160;
const RE_ANEXO_DE_OFERTA = /^ANEXO\s+(?:DE\s+)?(?:OFERTA|PROPUESTA)\s+(?:ECON[ÓO]MICA|T[ÉE]CNICA|ADMINISTRATIVA)$/u;
function esTituloNumeradoOdeOferta(linea: string): boolean {
  if (RE_ANEXO_DE_OFERTA.test(linea)) return true;
  const m = linea.length <= LARGO_MAX_TITULO_NUMERADO ? RE_NUMERO_CON_TITULO.exec(linea) : null;
  return !!m && RE_TODO_MAYUSCULAS.test(linea.slice(m[0].length));
}
// «ANEXO Nro. 1B» (1110404-304-LE26) y «ANEXO ADMINISTRATIVO N°2» (1057891-31-LE26) se leen como «ANEXO N°…».
function canonizarRotulo(linea: string): string {
  return linea
    .replace(/^.*\S\s{10,}(?=(?:ANEXO|FORMULARIO|FORMATO)\s*N[.\s]*[°º][.\s]*\d+\s*$)/i, '') // «EJÉRCITO DE CHILE          ANEXO N.º 2»: el rótulo va al final del membrete
    .replace(/^FOMULARIO\b/i, 'FORMULARIO') // errata real: «FOMULARIO N.º 1»
    .replace(/\s{4,}/g, ' ').trim() // rótulo y título separados por una tira de espacios (1057491-216-LE26)
    .replace(/^(FORMULARIO|ANEXO|FORMATO)\s+(?:ADMINISTRATIVO|T[ÉE]CNICO|ECON[ÓO]MICO)\s+(?=N[.\s°º])/i, '$1 ')
    .replace(/^(FORMULARIO|ANEXO|FORMATO)\s+Nro\b\.?\s*/i, '$1 N°');
}

// Solo la forma "FORMULARIO/ANEXO N°X" al INICIO (sin la alternativa "(ANEXO X)" al final) — se usa
// como fallback cuando la línea completa es demasiado larga para el chequeo normal de arriba. Ver
// RE_ENCABEZADO_PEGADO_SIN_ESPACIO más abajo para el caso real que motiva esto.
const RE_ENCABEZADO_PREFIJO = /^(?:FORMULARIO|ANEXO|FORMATO)\s*N[.\s]*[°ºO]?[.\s]*\d+(?:\s*-\s*[A-Za-z])?|^(?:FORMULARIO|ANEXO|FORMATO)\s*[A-Z]{1,8}\s*-\s*\d+/i;

// BUG REAL (13-ago-2026, caso 1211839-58-LE26, "FORMULARIOS.doc"): el conversor de producción
// (LibreOffice headless, microservicio conversor-doc/) fusiona el párrafo del encabezado con el
// del título/contenido que sigue SIN dejar ningún espacio ni salto entre medio — mismo .doc
// convertido con Word real sí separa cada uno en su propio párrafo. Resultado: la línea completa
// queda gigante ("FORMULARIO N°1 - AIDENTIFICACIÓN DEL PROPONENTEPROPUESTA PÚBLICA…", con el
// nombre de la licitación repetido de yapa) y supera LARGO_MAX_ENCABEZADO, así que el chequeo de
// arriba la descarta entera — 0 formularios detectados, "Separar anexos" no hacía nada.
//
// Guardarraíl clave para no reabrir el falso positivo que motivó LARGO_MAX_ENCABEZADO ("una
// oración larga que MENCIONA 'Formulario N°1' no es un encabezado", ej. "Formulario N°1 debe
// presentarse junto con..."): en prosa real SIEMPRE hay un espacio o signo de puntuación después
// de "Formulario N°1" — nunca queda pegado letra con letra a la palabra siguiente. Los 6 casos
// reales de este bug (1211839-58-LE26) confirman el patrón: "...- AIDENTIFICACIÓN", "N°3EXPERIENCIA",
// "N°4LISTADO", "N°5DECLARACIÓN" — CERO espacio entre el número/letra y lo que sigue. Por eso el
// fallback exige que el carácter INMEDIATAMENTE siguiente al match sea una letra/dígito sin ningún
// espacio antes — eso es estructuralmente imposible en una oración real, así que no puede reabrir
// el falso positivo original.
function pareceEncabezadoPegadoSinEspacio(linea: string): RegExpExecArray | null {
  const m = RE_ENCABEZADO_PREFIJO.exec(linea);
  if (!m || m.index !== 0) return null;
  const siguiente = linea.slice(m[0].length);
  return /^[\p{L}\p{N}]/u.test(siguiente) ? m : null;
}

// Un BLOQUE es un elemento de NIVEL SUPERIOR del body: un párrafo suelto o una tabla completa
// (con todos sus <w:tr>/<w:tc> intactos). Bug real encontrado y corregido acá: la versión
// anterior aplanaba el documento a solo <w:p>, así que una tabla dentro del rango de un
// formulario perdía sus tags <w:tbl>/<w:tr>/<w:tc> al reconstruir el fragmento — quedaban los
// párrafos de sus celdas sueltos, sin filas ni columnas. Los anexos económicos (la mayoría de
// las veces la razón para dividir) son casi puras tablas, así que este caso no es raro.
//
// `ordinalInicio`/`ordinalFin` son la posición del bloque en la MISMA numeración de "índice de
// párrafo" que usa el resto del módulo (anexos-docx.ts listarParrafos, anexos-detectar.ts
// detectarBlancosInline): cada <w:p> del documento cuenta 1, sin importar si está dentro de una
// tabla o no. Una tabla con 6 párrafos en sus celdas ocupa 6 posiciones consecutivas de esa
// numeración — necesario para que detectarFormularios() (que trabaja con esos mismos índices,
// compartidos con anexos-rellenar.ts para agrupar pendientes por formulario) siga calzando.
interface BloqueCrudo {
  tipo: 'parrafo' | 'tabla';
  textoPlano: string;       // solo relevante para párrafos (búsqueda de encabezado)
  xmlCompleto: string;
  ordinalInicio: number;
  ordinalFin: number;
  enCuadroFlotante: boolean; // ver comentario sobre profundidadTxbx más abajo
}

const RE_PARRAFO_CON_ID = /<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>/g;
const RE_INICIO_BLOQUE = /<w:tbl\b[^>]*?(\/?)>|<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>/g;

// finDeTabla (posición donde CIERRA la tabla que abre en `desde`, contando anidamiento) vive
// ahora en anexos-docx.ts, compartida con anexos-documento-ui.ts y con las funciones de detección
// de anexos-detectar.ts que examinan tablas — ver su comentario ahí para el BUG REAL que resuelve
// (caso "Formularios.docx": una tabla dentro de una celda de otra).
//
// Se empareja con pila SOLO las tablas, a propósito. Los <w:p> se siguen cerrando en su primer
// </w:p>, porque hay documentos con párrafos ANIDADOS dentro de un cuadro de texto
// (<w:txbxContent> bajo <mc:AlternateContent> — caso real "ANEXO TÉCNICO.docx", profundidad 2) y
// listarParrafos(), que define la numeración de índices que este módulo comparte con
// anexos-rellenar.ts para ubicar los campos, los cuenta de esa misma forma plana. Emparejarlos con
// pila acá contaría el externo como uno solo y correría los índices de todo lo que viene después:
// los campos se rellenarían en el párrafo equivocado. Mientras listarParrafos cuente plano, esto
// también.

function listarBloquesCrudos(xml: string): BloqueCrudo[] {
  const out: BloqueCrudo[] = [];
  let ordinal = 0;
  let pos = 0;
  // Profundidad de <w:txbxContent> ABIERTOS y aún no cerrados, actualizada con cada trozo de XML
  // consumido (gap entre bloques + xmlCompleto de cada bloque). Un bloque que arranca con
  // profundidad > 0 es un párrafo ANIDADO dentro de un cuadro de texto flotante — ver
  // enCuadroFlotante más abajo y el BUG REAL que resuelve (4777-24-LE26) en detectarFormularios.
  let profundidadTxbx = 0;
  const registrarTxbx = (fragmento: string) => {
    profundidadTxbx += (fragmento.match(/<w:txbxContent\b/g) || []).length;
    profundidadTxbx -= (fragmento.match(/<\/w:txbxContent>/g) || []).length;
  };
  // Tras una TABLA se salta a su cierre real, así los <w:p> de sus celdas quedan dentro del salto y
  // nunca se toman como bloque propio (el ordinal de la tabla ya los cuenta, más abajo).
  for (;;) {
    RE_INICIO_BLOQUE.lastIndex = pos;
    const m = RE_INICIO_BLOQUE.exec(xml);
    if (!m) break;
    // Lo que queda ENTRE el cierre del bloque anterior y la apertura de este NO es basura
    // descartable: puede ser el cierre real de un cuadro de texto flotante (<w:txbxContent>,
    // <wps:txbx>, el propio </w:p> del párrafo ancla) cuyos párrafos INTERNOS (con su propio
    // w14:paraId) ya se contaron como bloques separados más arriba — a propósito, ver el
    // comentario de finDeTabla sobre por qué <w:p> no se empareja con pila. BUG REAL
    // (1227338-6-LE26, "FIRMA REPRESENTANTE LEGAL" en un cuadro de texto flotante): sin esto, ese
    // cierre se perdía en el salto entre el último párrafo interno del cuadro y el siguiente
    // párrafo del cuerpo — el fragmento dividido por formulario (anexos-dividir.ts) quedaba con
    // un "<w:txbxContent>" abierto sin su cierre, y Word se negaba a abrir el archivo entero
    // ("Word detectó un error de contenido"). Se pega al bloque ANTERIOR (el que dejó algo
    // abierto), nunca al siguiente, que es un párrafo/tabla nuevo sin relación con ese cierre.
    if (m.index > pos && out.length) {
      const gap = xml.slice(pos, m.index);
      out[out.length - 1].xmlCompleto += gap;
      registrarTxbx(gap);
    }
    const enCuadroFlotante = profundidadTxbx > 0;
    const esTabla = m[0].startsWith('<w:tbl');
    let fin: number;
    if (esTabla) {
      fin = m[1] === '/' ? m.index + m[0].length : finDeTabla(xml, m.index);
    } else {
      const cierre = xml.indexOf('</w:p>', m.index);
      fin = cierre < 0 ? -1 : cierre + '</w:p>'.length;
    }
    if (fin < 0) break;
    const xmlCompleto = xml.slice(m.index, fin);
    registrarTxbx(xmlCompleto);

    if (esTabla) {
      const numParrafos = (xmlCompleto.match(RE_PARRAFO_CON_ID) || []).length || 1;
      out.push({ tipo: 'tabla', textoPlano: '', xmlCompleto, ordinalInicio: ordinal, ordinalFin: ordinal + numParrafos - 1, enCuadroFlotante });
      ordinal += numParrafos;
    } else {
      // <w:br/> (salto de línea MANUAL, sin párrafo nuevo) se conserva como "\n" — caso real
      // (1058086-43-LP26): el cierre de firma de un anexo ("Santiago, __ de __ de __") y el
      // título del siguiente ("ANEXO N° 5") comparten el mismo <w:p>, separados solo por un
      // <w:br/>. Sin este marcador, textoPlano quedaba como una sola línea pegada y el título
      // nunca calzaba con el encabezado anclado al INICIO del texto (ver detectarFormularios) —
      // el anexo entero desaparecía, absorbido dentro del anterior.
      const texto = [...xmlCompleto.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:(?:br|cr)\b[^>]*\/?>/g)]
        .map(m => (m[1] !== undefined ? m[1] : '\n')).join('').trim();
      out.push({ tipo: 'parrafo', textoPlano: texto, xmlCompleto, ordinalInicio: ordinal, ordinalFin: ordinal, enCuadroFlotante });
      ordinal += 1;
    }
    pos = fin;
  }
  // Cola final: mismo problema que el salto entre bloques de arriba, pero para el ÚLTIMO — ahí
  // no hay ningún "próximo bloque" que dispare esa captura. BUG REAL (1227338-6-LE26): el párrafo
  // ancla de un cuadro de texto trae OTRO run de texto normal DESPUÉS del cuadro, en el MISMO
  // <w:p> (nunca se abre un <w:p> nuevo) — el bucle se quedaba sin más aperturas que encontrar y
  // terminaba (`if (!m) break`) sin haber capturado el cierre real del cuadro ni ese texto final.
  // Se recorta justo antes del <w:sectPr> final (o `</w:body>` si no hay), que es donde termina
  // el contenido real del cuerpo — nunca antes, para no perder ese texto final.
  if (out.length) {
    const sectPrMatch = xml.slice(pos).match(/<w:sectPr\b/);
    const finCuerpo = sectPrMatch ? pos + sectPrMatch.index! : xml.indexOf('</w:body>', pos);
    if (finCuerpo > pos) out[out.length - 1].xmlCompleto += xml.slice(pos, finCuerpo);
  }
  return out;
}

// Un encabezado "PELADO" (nada más que "FORMULARIO Nº 1", sin descripción propia) — caso real
// 1063538-204-LE26: cada Formulario abre con el número solo en su propio párrafo, y el título
// real ("IDENTIFICACION DEL PROPONENTE", "OFERTA ECONÓMICA"…) vive en el PÁRRAFO SIGUIENTE.
// Sin distinguir este caso, el nombre de archivo (nombreArchivoDesdeTitulo) salía genérico
// ("FORMULARIO_N1", "FORMULARIO_N5"…) — indistinguibles entre sí a simple vista, justo lo que el
// usuario reportó (7 anexos separados, todos con el mismo prefijo de categoría y sin forma de
// saber cuál es cuál sin abrirlos). Se usa como GUARDA para no tocar el caso ya-descriptivo
// ("ANEXO N°1: IDENTIFICACIÓN", "ANEXO N°2 ECONOMICO") — ahí no hace falta ni conviene mirar el
// párrafo siguiente (ver buscarSubtituloTrasEncabezadoPelado, que solo se llama cuando esto matchea).
const RE_ENCABEZADO_PELADO = /^(?:FORMULARIO|ANEXO|FORMATO)\s*N[.\s]*[°ºO]?[.\s]*\d+(?:-[A-Za-z])?\.?$|^(?:FORMULARIO|ANEXO|FORMATO)\s*[A-Z]{1,8}\s*-\s*\d+\s*:?\.?$/i;

// El nombre real de la licitación se repite ENTRE COMILLAS al pie de cada formulario ("SERVICIO
// DE ARRIENDO…") — nunca es el título de la sección, así que corta la búsqueda del subtítulo ahí.
const RE_EMPIEZA_CON_COMILLA = /^["“”«]/;

// …PERO no toda línea entre comillas es el nombre de la licitación. BUG REAL (18-ago-2026, caso
// 2296-48-LE26): ese organismo pone el TÍTULO del formulario entre comillas tipográficas
// (“IDENTIFICACIÓN DEL OFERENTE…”, “IDENTIFICACIÓN DE SOCIOS Y ACCIONISTAS”), así que la regla de
// arriba cortaba de inmediato y los anexos quedaban con nombre pelado ("FORMATO_Nº1-B",
// "FORMATO_Nº2") — justo el problema de legibilidad que ya se había corregido para los encabezados
// pelados sin comillas. La señal que SÍ distingue los dos casos, sin IA y sin adivinar: el nombre
// de la licitación se REPITE (una vez al pie de cada formulario), el título de una sección aparece
// UNA sola vez en todo el documento — mismo criterio de "lo repetido es dato, no título" que ya
// usa candidatosTabla más abajo. Se cuentan las líneas entrecomilladas una vez por documento y
// solo las repetidas siguen cortando; la única aparece como subtítulo, sin sus comillas.
const RE_COMILLAS_ALREDEDOR = /^["“”«»']+|["“”«»']+$/g;

function clavesEntreComillasRepetidas(bloques: BloqueCrudo[]): Set<string> {
  const conteo = new Map<string, number>();
  const anotar = (texto: string) => {
    const t = texto.trim();
    if (!t || !RE_EMPIEZA_CON_COMILLA.test(t)) return;
    const clave = t.replace(RE_COMILLAS_ALREDEDOR, '').trim().toUpperCase();
    if (clave) conteo.set(clave, (conteo.get(clave) ?? 0) + 1);
  };
  for (const b of bloques) {
    if (b.tipo === 'tabla') for (const p of parrafosDeTabla(b.xmlCompleto)) anotar(p.texto);
    else for (const linea of b.textoPlano.split('\n')) anotar(linea);
  }
  return new Set([...conteo].filter(([, n]) => n > 1).map(([clave]) => clave));
}

// Líneas sueltas (sin comillas) que se repiten en 3 o más anexos del mismo documento — membrete
// fijo como «LICITACIÓN PÚBLICA» o «Firma del Proponente» (caso 4022-19-LE26). Mismo criterio de
// «lo repetido es dato, no título»: no sirven de subtítulo para nombrar el archivo. Desde 3 y no
// desde 2 a propósito: un anexo puede repetir su propio título dentro («PROGRAMA DE INTEGRIDAD»
// arriba y en la tabla de abajo) y ese sí es su nombre.
function lineasSueltasRepetidas(bloques: BloqueCrudo[]): Set<string> {
  const conteo = new Map<string, number>();
  for (const b of bloques) {
    if (b.tipo !== 'parrafo') continue;
    for (const linea of b.textoPlano.split('\n')) {
      const clave = linea.trim().toUpperCase();
      if (clave && !RE_EMPIEZA_CON_COMILLA.test(clave)) conteo.set(clave, (conteo.get(clave) ?? 0) + 1);
    }
  }
  return new Set([...conteo].filter(([, n]) => n >= 3).map(([clave]) => clave));
}

// SÉPTIMA forma (31-ago-2026, caso real 2585-87-LE26, reportado por el usuario: "no me deja
// separar, eso no me debe trancar las cosas"): ninguno de los 6 anexos pegados de este documento
// se llama "FORMULARIO/ANEXO/FORMATO" — se rotulan por su FUNCIÓN ("PROGRAMA DE INTEGRIDAD",
// "CARTA DE GARANTÍA TÉCNICA", "DESCRIPCIÓN TECNICA DE LOS PRODUCTOS", "DECLARACION DE PLAZO DE
// ENTREGA"…). Ningún regex de título puede generalizar un sustantivo nuevo cada vez — pero el
// organismo repite, IDÉNTICO, el nombre de la propuesta entre comillas justo debajo del título de
// CADA anexo pegado. Eso ya lo detecta clavesEntreComillasRepetidas (hasta ahora solo para
// LIMPIAR el subtítulo); acá se reutiliza la MISMA señal al revés: donde el nombre repetido
// APARECE, buscando hacia ATRÁS tiene que estar el título real de ESE anexo.
//
// Caminar hacia atrás se detiene ante lo primero que ya no pueda ser parte del título: un
// encabezado ya detectado por la vía normal (ANEXO Nº6 de este mismo documento, para no partirlo
// dos veces), una línea de FIRMA/FECHA (siempre CIERRA la sección anterior, nunca antecede al
// título de la siguiente), una línea que NO es mayúscula completa (ahí empieza prosa real), o el
// tope de `VENTANA_TITULO`. El rótulo de campo que casi siempre antecede al nombre repetido
// ("NOMBRE PROPUESTA", "NOMBRE DE LA PROPUESTA") se salta explícitamente — sin eso, el título de
// cada anexo salía "NOMBRE PROPUESTA" en vez del real.
const RE_TODO_MAYUSCULAS = /^[^a-záéíóúñü]*[A-ZÁÉÍÓÚÑÜ][^a-záéíóúñü]*$/;
const RE_ROTULO_NOMBRE = /^nombre\b/i;
const RE_CIERRE_SECCION_ANTERIOR = /^(?:firma|fecha)\b/i;
// Línea de LUGAR Y FECHA con puntos o rayas para completar («QUILICURA……… DE……… DEL 2026.», ANEXOS_1.DOC de
// 2483-265-LE26): va justo después de la firma al cierre de CADA anexo. Un título nunca trae relleno de puntos
// ni rayas, así que esa línea jamás es el título del anexo que sigue — antes se cortaba ahí y salían archivos
// «QUILICURA_DE_DEL_2026» con una sola línea.
const RE_LINEA_CON_RELLENO = /[….·]{3,}|\.{4,}|_{3,}/;
// Líneas que cierran o rellenan un anexo y los respaldos sin palabra clave tomaban por título (7-dic-2026):
// «NOTA:», «NOTARÍA:», «REPRESENTANTE LEGAL», «RUT EMPRESA», «A.- NOMBRE…», «OFERTA ECONOMICA ($)» (columna).
const RE_NUNCA_TITULO = /:$|\(\$\)|^[\dx_\s/.-]+$|^empresa\.?$|\binadmisible\b|^uso (?:exclusivo|interno)\b|^(?:nota\b|notar[ií]a\b|r\.?u\.?[tn]\b|representante\b|apoderado\b|persona\b|legal\b|este (?:anexo|formulario)\b|[a-z0-9]{1,2}\s*[.)]-)/i;
// «LA UNIÓN,DE 2026», «CERRILLOS, ……… 20__»: lugar y fecha.
const RE_LUGAR_Y_FECHA = /,.*(?:\bde(?:l)?\s*|[…._]\s*)20(?:\d{2}|_*)\s*\.?_*$/i;
// Dos ventanas DISTINTAS a propósito, no una sola: VENTANA_CLUSTER (chica) solo pregunta "¿esta
// repetición es la MISMA que ya cubrió un encabezado normal?" ("ANEXO Nº6" + "OFERTA ECONÓMICA" +
// la repetición quedan a 1-2 líneas entre sí) — VENTANA_TITULO (más ancha) es cuánto hay que
// caminar hacia atrás para encontrar el título real cuando SÍ hace falta buscarlo. Usar una sola
// ventana grande para las dos cosas apagaba por error la búsqueda de una sección genuinamente
// distinta solo porque quedaba a pocas líneas de la anterior (se vio en un documento de prueba
// compacto, donde los índices quedan más pegados que en un caso real de cientos de párrafos).
const VENTANA_CLUSTER = 3;
const VENTANA_TITULO = 8;

function detectarEncabezadosPorRepeticion(
  bloques: BloqueCrudo[], repetidas: Set<string>, yaDetectados: { indice: number }[],
): { indice: number; titulo: string }[] {
  if (!repetidas.size) return [];
  const lineas: { indice: number; texto: string }[] = [];
  // BUG REAL (31-ago-2026, caso 2585-87-LE26 reportado por el usuario: "solo me da 4 documentos"):
  // esta función miraba SOLO párrafos sueltos, y el ancla del PRIMER anexo del documento
  // ("DECLARACIÓN JURADA SIMPLE SOBRE INCOMPATIBLIDADES PARA CONTRATAR") vive dentro de la tablita
  // de encabezado ("NOMBRE PROPUESTA" + el nombre repetido entre comillas, en dos celdas). Sin ver
  // esa tabla no había ancla, no se detectaba el título, y ese anexo quedaba FUSIONADO dentro del
  // primero que sí se detectó (`encabezados[0].indice = 0` lo arrastra hasta el ordinal 0). Los
  // párrafos de tabla entran con su ordinal REAL (ordinalInicio + offset), la misma numeración que
  // usa el resto del módulo — ver parrafosDeTabla.
  for (const b of bloques) {
    if (b.tipo === 'tabla') {
      for (const p of parrafosDeTabla(b.xmlCompleto)) lineas.push({ indice: b.ordinalInicio + p.offset, texto: p.texto });
      continue;
    }
    for (const linea of b.textoPlano.split('\n')) lineas.push({ indice: b.ordinalInicio, texto: linea.trim() });
  }
  const vecesPorLinea = new Map<string, number>(); // membrete repetido: no entra al título armado
  for (const l of lineas) if (l.texto) vecesPorLinea.set(l.texto.toUpperCase(), (vecesPorLinea.get(l.texto.toUpperCase()) ?? 0) + 1);
  const cubiertos = [...yaDetectados].map(h => h.indice).sort((a, b) => a - b);
  // DIRECCIONAL a propósito: un encabezado que viene DESPUÉS del ancla (ej. "ANEXO Nº6", más
  // adelante en el documento) no cubre nada acá — solo cuenta el que está ANTES O EN el ancla.
  const techoAntesDe = (indice: number) => {
    let techo = -Infinity;
    for (const c of cubiertos) if (c <= indice) techo = Math.max(techo, c);
    return techo;
  };
  const out: { indice: number; titulo: string }[] = [];
  for (let i = 0; i < lineas.length; i++) {
    const anchor = lineas[i];
    if (!RE_EMPIEZA_CON_COMILLA.test(anchor.texto)) continue;
    const clave = anchor.texto.replace(RE_COMILLAS_ALREDEDOR, '').trim().toUpperCase();
    if (!repetidas.has(clave)) continue;
    const techo = techoAntesDe(anchor.indice);
    if (anchor.indice - techo <= VENTANA_CLUSTER) continue; // esta sección ya tiene su título
    // El título puede ocupar VARIAS líneas en mayúsculas sobre el ancla ("ANEXO ADMINISTRATIVO 2" /
    // "DECLARACIÓN JURADA SIMPLE…" / "LICITACIÓN PÚBLICA" / ancla). BUG REAL (27-oct-2026,
    // 4022-19-LE26): se tomaba la PRIMERA línea en mayúsculas subiendo desde el ancla — la de más
    // abajo, «LICITACIÓN PÚBLICA» — y el corte caía 2 líneas tarde: el título real quedaba al final
    // del anexo anterior. Ahora se sube por todo el bloque y el corte va en su línea de MÁS ARRIBA;
    // si ese bloque llega hasta el encabezado ya detectado, es el mismo título y no se agrega nada.
    const posicionesTitulo: number[] = []; // en `lineas`, de abajo hacia arriba
    let llegaAlTecho = false;
    for (let j = i - 1; j >= 0 && i - j <= VENTANA_TITULO; j--) {
      const cand = lineas[j];
      if (cand.indice <= techo) { llegaAlTecho = true; break; } // se cruzó al encabezado ya detectado
      if (!cand.texto) continue; // línea en blanco, seguir mirando más atrás
      // "NOMBRE PROPUESTA" va justo sobre el ancla: se salta. Sobre un título ya encontrado, en
      // cambio, un "NOMBRE…" es el cierre de la sección anterior ("NOMBRE Y FIRMA").
      if (RE_ROTULO_NOMBRE.test(cand.texto)) { if (posicionesTitulo.length) break; continue; }
      if (RE_CIERRE_SECCION_ANTERIOR.test(cand.texto)) {
        // "FIRMA…"/"FECHA…" cierra la de antes. Lo que está PEGADO debajo de esa línea, sin un
        // párrafo vacío de por medio, es su continuación («FIRMA DEL OFERENTE O REPRESENTANTE» /
        // «LEGAL», caso 2661-45-LR26), no el título del anexo siguiente: se descarta.
        let k = j + 1;
        while (posicionesTitulo.length && posicionesTitulo[posicionesTitulo.length - 1] === k) { posicionesTitulo.pop(); k++; }
        break;
      }
      if (RE_EMPIEZA_CON_COMILLA.test(cand.texto)) break; // otro nombre repetido: sección distinta
      if (!RE_TODO_MAYUSCULAS.test(cand.texto)) break;
      if (RE_LUGAR_Y_FECHA.test(cand.texto) || RE_LINEA_CON_RELLENO.test(cand.texto)) break; // fecha del anexo anterior
      if (/\(\$\)/.test(cand.texto)) { posicionesTitulo.length = 0; break; } // columnas de la tabla de precios, no un título
      if (RE_NUNCA_TITULO.test(cand.texto)) continue;
      // Una línea en mayúsculas demasiado larga para ser título se cruza (puede ser la segunda
      // línea de un título largo, caso 2905-52-LE26: «FORMULARIO N°3» + «DECLARACIÓN DE NO
      // ENCONTRARSE INHABILITADO PARA SUSCRIBIR CONTRATOS…»), pero nunca queda como el título.
      if (cand.texto.length > LARGO_MAX_ENCABEZADO) continue;
      posicionesTitulo.push(j);
    }
    const tope = posicionesTitulo.length ? lineas[posicionesTitulo[posicionesTitulo.length - 1]] : null;
    if (tope && !llegaAlTecho) {
      const cand = tope;
      // ¿El título encontrado es en realidad la CONTINUACIÓN del encabezado ya detectado justo
      // antes? Hace falta desde que las tablas entran a `lineas`: el ancla de "ANEXO Nº6" vive
      // dentro de su tabla de encabezado, varios ordinales más abajo, así que la distancia
      // ancla↔techo se infla y el filtro de VENTANA_CLUSTER de arriba la deja pasar; sin este
      // chequeo, "OFERTA ECONÓMICA" (el subtítulo del propio ANEXO Nº6) abría un séptimo
      // fragmento y partía ese anexo en dos.
      // La señal NO es la distancia en ordinales (en un documento compacto dos secciones
      // genuinamente distintas quedan a 2-3 ordinales, y ahí un tope numérico se come la buena):
      // es que entre el encabezado ya detectado y este título no haya NADA salvo párrafos vacíos.
      // Contenido real de por medio = sección aparte; solo huecos = mismo encabezado, dos líneas.
      // (Sin ningún encabezado previo — techo = -Infinity — no hay nada que continuar: el título
      // encontrado es el primero del documento y se toma tal cual.)
      const soloHuecosDesdeElEncabezado = Number.isFinite(techo) && !lineas.some(
        l => l.indice > techo && l.indice < cand.indice && l.texto,
      );
      if (!soloHuecosDesdeElEncabezado) {
        // El título es el bloque entero, de la línea de más arriba hasta el ancla («A N E X O Nº1»
        // + «IDENTIFICACIÓN DEL OFERENTE», caso 2661-45-LR26), sin los rótulos «NOMBRE…», con las
        // letras espaciadas juntadas para que el nombre de archivo reconozca «ANEXO Nº1».
        const titulo = lineas.slice(lineas.indexOf(cand), i)
          .map(l => l.texto)
          .filter((t, k) => t && !RE_ROTULO_NOMBRE.test(t) && (k === 0 || (vecesPorLinea.get(t.toUpperCase()) ?? 0) < 2))
          .join(' ')
          .replace(/(?<![\p{L}\p{N}])\p{Lu}(?: \p{Lu}){2,}(?![\p{L}\p{N}])/gu, m => m.replace(/ /g, ''))
          .slice(0, 120);
        out.push({ indice: cand.indice, titulo });
        cubiertos.push(cand.indice);
        cubiertos.sort((a, b) => a - b);
      }
    }
  }
  return out;
}

// OCTAVA forma (31-ago-2026, mismo caso 2585-87-LE26): "PROGRAMA DE INTEGRIDAD" no trae NINGUNA
// señal de las anteriores — no se llama FORMULARIO/ANEXO/FORMATO y el organismo tampoco repite
// debajo el nombre de la propuesta entre comillas (la séptima forma no tiene de dónde agarrarse).
// Lo único que lo delimita es la estructura del papeleo chileno: cada anexo CIERRA con su línea de
// firma ("FIRMA DEL OFERENTE", a veces seguida de "FECHA: …") y el siguiente ABRE de inmediato con
// su título en mayúsculas. Así que se lee al revés que en detectarEncabezadosPorRepeticion: donde
// termina una sección, lo primero no vacío que viene después es el título de la siguiente.
//
// Los guardarraíles son los que impiden que esto se coma prosa: entre el cierre y el título solo
// puede haber párrafos VACÍOS (cualquier texto real de por medio apaga la espera — una firma a
// mitad de sección seguida de contenido no abre nada), el candidato tiene que ser una línea corta
// TODA en mayúsculas y sola en su párrafo, y una tabla de por medio también apaga la espera. Lo que
// esta forma encuentra se suma al final, después de las otras siete, y se descarta si cae junto a
// un encabezado ya detectado — nunca parte en dos un anexo que ya tenía su título.
function detectarEncabezadosTrasCierreDeSeccion(
  bloques: BloqueCrudo[], yaDetectados: { indice: number }[],
): { indice: number; titulo: string }[] {
  const cubiertos = yaDetectados.map(h => h.indice);
  const out: { indice: number; titulo: string }[] = [];
  let esperandoTitulo = false;
  for (const b of bloques) {
    if (b.tipo !== 'parrafo' || b.enCuadroFlotante) { esperandoTitulo = false; continue; }
    const texto = b.textoPlano.trim();
    if (!texto) continue; // párrafo vacío: no rompe la espera (es justo el hueco típico entre anexos)
    if (RE_CIERRE_SECCION_ANTERIOR.test(texto)) { esperandoTitulo = true; continue; } // "FIRMA…"/"FECHA…"
    if (!esperandoTitulo) continue;
    if (RE_LINEA_CON_RELLENO.test(texto)) continue; // lugar/fecha por completar: sigue siendo el cierre; el título viene después
    if (/^\(.*\)\.?$/.test(texto)) continue; // aclaración de la firma («(NOMBRE FIRMA Y TIMBRE)», 2427-115-LE26): también es cierre
    // Un campo para llenar bajo «FECHA:» («NOMBRE COMPLETO DEL PROPONENTE:») es cabecera de formulario, no un cierre.
    if (/:$/.test(texto) && !/^(?:nota|notar)/i.test(texto)) { esperandoTitulo = false; continue; }
    if ((RE_NUNCA_TITULO.test(texto) && RE_TODO_MAYUSCULAS.test(texto)) || RE_LUGAR_Y_FECHA.test(texto)) continue; // sigue siendo el cierre
    esperandoTitulo = false;
    if (texto.includes('\n')) continue; // el título real va solo en su párrafo
    if (RE_ROTULO_NOMBRE.test(texto) || RE_EMPIEZA_CON_COMILLA.test(texto)) continue;
    if (texto.length > LARGO_MAX_ENCABEZADO || !RE_TODO_MAYUSCULAS.test(texto)) continue;
    // Dedupe por índice EXACTO, no por cercanía: la línea que abre la sección siguiente es
    // literalmente el mismo párrafo que las otras formas ya detectaron cuando sí lo alcanzaron
    // ("DESCRIPCIÓN TECNICA…", "ANEXO Nº6"). Una ventana de cercanía en cambio se come títulos
    // buenos en documentos compactos, donde dos secciones distintas quedan a 2-3 ordinales.
    if (cubiertos.includes(b.ordinalInicio)) continue; // esta sección ya tiene encabezado
    out.push({ indice: b.ordinalInicio, titulo: texto });
    cubiertos.push(b.ordinalInicio);
  }
  return out;
}

// Estilos de título de Word: «Ttulo1» (Título 1 en español, Word le quita la tilde al id),
// «Heading1», «Title».
const RE_ESTILO_TITULO = /<w:pStyle w:val="(?:Ttulo|Titulo|Heading|Title)\d*"/i;

// ¿Esta línea entre comillas es el nombre de la licitación (corta la búsqueda) o el título real
// del formulario (sirve de subtítulo)? Ver clavesEntreComillasRepetidas.
function cortaSubtitulo(texto: string, repetidas: Set<string>): boolean {
  if (esEncabezadoFormulario(texto) || RE_ENCABEZADO_SIN_N.test(texto)) return true;
  if (!RE_EMPIEZA_CON_COMILLA.test(texto)) return false;
  return repetidas.has(texto.replace(RE_COMILLAS_ALREDEDOR, '').trim().toUpperCase());
}

function sinComillas(texto: string): string {
  return texto.replace(RE_COMILLAS_ALREDEDOR, '').trim();
}

// Busca el título real de un encabezado pelado en los párrafos que le siguen (hasta 3, o hasta
// toparse con la línea entre comillas del nombre de la licitación / una tabla / otro encabezado).
// Se llama SOLO cuando el propio encabezado no trae nada más que el número (ver RE_ENCABEZADO_PELADO) —
// un encabezado ya descriptivo no necesita ni debe mirar más allá de su propio párrafo.
function buscarSubtituloTrasEncabezadoPelado(
  bloques: BloqueCrudo[],
  desdeIndice: number,
  repetidas: Set<string>,
  sueltasRepetidas: Set<string> = new Set(),
): string {
  const partes: string[] = [];
  let respaldo = '';
  for (let i = desdeIndice + 1; i < bloques.length && partes.length < 2; i++) {
    const b = bloques[i];
    // Título del anexo metido en una tabla-recuadro, con estilo de título de Word («ANEXO N° 3» y
    // debajo, en su cajita, «FORMULARIO PROPUESTA ECONÓMICA» — 2827-102-LE26). Sin esto el anexo
    // quedaba con el título pelado y sin clasificar. Solo el estilo de título lo delata: la primera
    // celda de una tabla de datos («Detalle», «NOMBRE») nunca lo trae.
    if (b.tipo === 'tabla' && !partes.length) {
      const primero = [...b.xmlCompleto.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)]
        .find(p => /<w:t(?:\s[^>]*)?>[^<]*[^\s<]/.test(p[0]))?.[0] ?? '';
      const texto = [...primero.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(t => t[1]).join('').trim();
      if (RE_ESTILO_TITULO.test(primero) && texto && !cortaSubtitulo(texto, repetidas)) partes.push(sinComillas(texto));
      break;
    }
    if (b.tipo !== 'parrafo' || b.enCuadroFlotante) break;
    const texto = b.textoPlano.trim();
    if (!texto) continue; // párrafo vacío de por medio: se sigue buscando, no corta
    if (cortaSubtitulo(texto, repetidas)) break;
    if (partes.length && texto.length > LARGO_MAX_ENCABEZADO) break; // prosa tras el título, no subtítulo
    // Membrete repetido («LICITACIÓN PÚBLICA», el nombre de la licitación sin comillas): se salta
    // hasta dar con la primera línea propia del anexo, y después de ella corta. Si no aparece
    // ninguna propia, el repetido ES el título de un anexo que el organismo repite por línea de
    // producto («ANEXO Nº2» / «PLAZO DE ENTREGA» ×3, caso 1028897-42-LP26).
    if (sueltasRepetidas.has(texto.toUpperCase())) {
      if (partes.length) break;
      respaldo ||= sinComillas(texto);
      continue;
    }
    partes.push(sinComillas(texto));
  }
  if (!partes.length && respaldo) partes.push(respaldo);
  return partes.join(' ').slice(0, 120);
}

// Párrafos internos de una tabla, CADA UNO por separado con su propio offset de ordinal —
// nunca aplanados en un solo string (ver el BUG REAL que motiva esto en detectarFormularios: la
// primera versión unía TODAS las celdas con espacios y el resultado, título + subtítulo + nombre
// de la licitación pegados, superaba siempre LARGO_MAX_ENCABEZADO, así que nunca calzaba con
// nada). `offset` cuenta TODOS los <w:p> (incluidos los vacíos, filtrados de la lista pero no del
// contador) para que `b.ordinalInicio + offset` siga apuntando al párrafo real — misma numeración
// que usa listarBloquesCrudos para contar una tabla (un <w:p> = una posición, esté vacío o no).
function parrafosDeTabla(xmlTabla: string): { texto: string; offset: number }[] {
  const out: { texto: string; offset: number }[] = [];
  const re = /<w:p\b[^>]*w14:paraId="[0-9A-Fa-f]+"[^>]*>([\s\S]*?)<\/w:p>/g;
  let m: RegExpExecArray | null;
  let offset = 0;
  while ((m = re.exec(xmlTabla))) {
    const texto = [...m[1].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(t => t[1]).join('').trim();
    if (texto) out.push({ texto, offset });
    offset++;
  }
  return out;
}

// DUODÉCIMA (12-nov-2026, 2981-334-LE26): banners de sección «ANEXOS A COMPLETAR POR EL OFERENTE» /
// «OTROS ANEXOS A COMPLETAR…» (+ «(OBLIGATORIOS Y EVALUABLES)» debajo) que abren un grupo de anexos.
// Sin esto el banner quedaba al final del anexo anterior (título pegado al anterior). Si un
// encabezado ya detectado viene justo después del banner, el corte sube al banner; si no viene
// ninguno (el anexo del grupo no trae «ANEXO» en su título: «IDENTIFICACIÓN Y DECLARACIÓN JURADA»),
// la primera línea con texto tras el banner es el título. Banner en mayúsculas y solo en su párrafo.
const RE_BANNER_SECCION_ANEXOS = /^(?:OTROS\s+)?ANEXOS\s+A\s+COMPLETAR\b[^\n]{0,40}$/u;
function ajustarPorBannersDeSeccion(bloques: BloqueCrudo[], encabezados: { indice: number; titulo: string }[]): void {
  for (let bi = 0; bi < bloques.length; bi++) {
    const b = bloques[bi];
    if (b.tipo !== 'parrafo' || b.enCuadroFlotante || !RE_BANNER_SECCION_ANEXOS.test(b.textoPlano.trim())) continue;
    const siguientes: BloqueCrudo[] = [];
    for (let j = bi + 1; j < bloques.length && siguientes.length < 2; j++) {
      const c = bloques[j];
      if (c.tipo !== 'parrafo' || c.enCuadroFlotante) break;
      const t = c.textoPlano.trim();
      if (!t || /^\(.*\)$/.test(t)) continue; // vacío o «(OBLIGATORIOS Y EVALUABLES)»
      siguientes.push(c);
    }
    if (!siguientes.length) continue;
    const limite = siguientes[0].ordinalInicio;
    const ya = encabezados.find(h => h.indice > b.ordinalInicio && h.indice <= limite);
    if (ya) { ya.indice = b.ordinalInicio; continue; }
    if (encabezados.some(h => h.indice === b.ordinalInicio)) continue;
    const titulo = siguientes.map(c => c.textoPlano.trim()).filter(t => t.length <= LARGO_MAX_ENCABEZADO && !RE_LINEA_CON_RELLENO.test(t)).join(' ').slice(0, 120);
    if (titulo) encabezados.push({ indice: b.ordinalInicio, titulo });
  }
}

// Títulos SIN número que solo valen donde un anexo puede empezar: tras un salto de página, una firma o el rótulo «ANEXOS».
// (7-dic-2026: «ANEXO IDENTIFICACIÓN DEL PROVEEDOR», «FORMATO RECURSO DE REPOSICIÓN», «2.-Declaración Jurada de Pacto…»
// y «ANEXO 6» dentro de una tabla, bajo la firma del anterior.) Fuera de esos lugares la misma línea puede ser prosa.
const RE_TITULO_SIN_NUMERO = /^(?:ANEXO|FORMULARIO|FORMATO)\s+(?!TIPO\b)\p{Lu}[\p{Lu}\p{N}\s,()/.-]{3,90}$/u;
const RE_ITEM_QUE_ES_ANEXO = /^\d{1,2}\s*\.\s*-\s*(?:declaraci[oó]n|identificaci[oó]n|formulario|formato|oferta|propuesta)\b/i;
const RE_FIRMA = /\bfirma\b|^ciudad, fecha/i;
const LINEAS_TRAS_FIRMA = 8; // nombre, RUT, notas: el pie de firma antes de que empiece lo siguiente
function detectarAperturas(bloques: BloqueCrudo[], yaDetectados: { indice: number }[]): { indice: number; titulo: string }[] {
  const cubiertos = new Set(yaDetectados.map(h => h.indice));
  const out: { indice: number; titulo: string }[] = [];
  let abierto = 4; // cuántas líneas con texto más pueden ser el título de un anexo nuevo (el documento recién empieza)
  let alInicio = 4; // y solo ahí vale «Anexo Condiciones Específicas», en minúsculas, como primer anexo
  for (const b of bloques) {
    if (b.enCuadroFlotante) continue;
    if (/<w:br\b[^>]*w:type="page"|<w:pageBreakBefore\/>/.test(b.xmlCompleto)) abierto = Math.max(abierto, 2);
    const lineas = b.tipo === 'tabla'
      ? parrafosDeTabla(b.xmlCompleto).map(p => ({ indice: b.ordinalInicio + p.offset, texto: p.texto }))
      : b.textoPlano.split('\n').map(t => ({ indice: b.ordinalInicio, texto: t.trim() }));
    for (const { indice, texto } of lineas) {
      if (!texto) continue;
      const esPortada = alInicio-- > 0 && b.tipo === 'parrafo' && /^Anexo\s+\p{Lu}[\p{L}\s]{3,60}$/u.test(texto);
      if (/^ANEXOS\.?$/.test(texto)) { abierto = Math.max(abierto, 2); continue; }
      if (abierto > 0) {
        abierto--;
        const es = b.tipo === 'tabla'
          ? RE_ENCABEZADO_SIN_N_NUMERO.test(texto)
          : (RE_TITULO_SIN_NUMERO.test(texto) && !RE_NUNCA_TITULO.test(texto))
            || (!yaDetectados.length && texto.length <= 200 && RE_ITEM_QUE_ES_ANEXO.test(texto)) || esPortada;
        if (es && !cubiertos.has(indice)) { out.push({ indice, titulo: texto.slice(0, 120) }); cubiertos.add(indice); abierto = 0; }
        else if (cubiertos.has(indice)) abierto = 0;
      }
      if (RE_FIRMA.test(texto)) abierto = LINEAS_TRAS_FIRMA;
    }
  }
  return out;
}

// Un título numerado y un respaldo (séptima/octava) a 3 líneas o menos, sin firma ni fecha entre medio, son el MISMO
// encabezado: «ANEXO N°1» / «“IDENTIFICACIÓN…”» / «LICITACIÓN PÚBLICA ID…» salía cortado en dos, y «PROPUESTA PUBLICA» /
// «“nombre”» / «ANEXO Nº2» dejaba un archivo con solo el membrete. Queda el corte de más arriba y el título numerado.
// Después, el membrete repetido que antecede a un título numerado se va con ese anexo, no con el anterior.
const RE_MEMBRETE = /^(?:["“”«]|licitaci[oó]n\b|propuesta\b)/i;
function unirEncabezadosYMembretes(bloques: BloqueCrudo[], encabezados: { indice: number; titulo: string; debil?: boolean }[]): void {
  const lineas = bloques.flatMap(b => b.tipo === 'tabla'
    ? parrafosDeTabla(b.xmlCompleto).map(p => ({ indice: b.ordinalInicio + p.offset, texto: p.texto, tabla: true }))
    : b.textoPlano.split('\n').map(t => ({ indice: b.ordinalInicio, texto: t.trim(), tabla: false }))).filter(l => l.texto);
  encabezados.sort((a, b) => a.indice - b.indice);
  for (let i = encabezados.length - 1; i > 0; i--) {
    const [a, c] = [encabezados[i - 1], encabezados[i]];
    if (!a.debil === !c.debil) continue;
    const entre = lineas.filter(l => l.indice > a.indice && l.indice < c.indice);
    // Solo líneas de encabezado entre medio (membrete, nombre entre comillas, mayúsculas): prosa = dos secciones.
    if (entre.length > 3 || !entre.every(l => RE_MEMBRETE.test(l.texto) || RE_TODO_MAYUSCULAS.test(l.texto) || /^\(.*\)$/.test(l.texto)) || entre.some(l => /^(?:firma|fecha)\b/i.test(l.texto) || RE_LINEA_CON_RELLENO.test(l.texto))) continue;
    encabezados.splice(i - 1, 2, { indice: a.indice, titulo: a.debil ? c.titulo : a.titulo });
  }
  const veces = new Map<string, number>();
  for (const l of lineas) veces.set(l.texto.toUpperCase(), (veces.get(l.texto.toUpperCase()) ?? 0) + 1);
  // El rótulo suelto «ANEXOS» o «(FORMATO TIPO)» sobre un título va con lo que abre, no al final del anterior.
  for (const h of encabezados) {
    const previa = lineas[lineas.findIndex(l => l.indice >= h.indice) - 1];
    if (previa && /^(?:ANEXOS\.?|\((?:FORMATO|FORMULARIO|ANEXO)[^)]*\))$/.test(previa.texto)) h.indice = previa.indice;
  }
  for (const h of encabezados) {
    if (h.debil) continue;
    for (let j = lineas.findIndex(l => l.indice >= h.indice) - 1; j >= 0; j--) {
      const l = lineas[j];
      if (l.tabla || !RE_MEMBRETE.test(l.texto) || (veces.get(l.texto.toUpperCase()) ?? 0) < 3) break;
      h.indice = l.indice;
    }
  }
}

// La LISTA de anexos que hay que presentar («Anexo N°1: …», «Anexo N°2: …», una línea cada uno) no son anexos:
// tres o más títulos casi pegados cuyos números vuelven a aparecer como título en otra parte del documento.
const RE_NUMERO_DE_ANEXO = /^(FORMULARIO|ANEXO|FORMATO)\s*N[.\s]*[°ºO]?[.\s]*(\d+(?:\s*-?\s*[A-Z]\b)?)/i;
const PARRAFOS_ENTRE_ITEMS_DE_LISTA = 4;
const numeroDeAnexo = (t: string) => RE_NUMERO_DE_ANEXO.exec(t)?.slice(1).join('').replace(/[\s-]/g, '').toUpperCase();
function quitarListasDeAnexos(encabezados: { indice: number; titulo: string }[]): void {
  encabezados.sort((a, b) => a.indice - b.indice);
  const grupos: (typeof encabezados)[] = [];
  encabezados.forEach((h, i) => {
    if (i && h.indice - encabezados[i - 1].indice <= PARRAFOS_ENTRE_ITEMS_DE_LISTA) grupos[grupos.length - 1].push(h);
    else grupos.push([h]);
  });
  const listas = grupos.flatMap(g => {
    if (g.length < 3) return [];
    const fuera = new Set(grupos.filter(o => o !== g && o.length < 3).flat().map(h => numeroDeAnexo(h.titulo)));
    const repetidos = g.filter(h => fuera.has(numeroDeAnexo(h.titulo)));
    return repetidos.length * 2 > g.length ? repetidos : [];
  });
  for (const h of listas) encabezados.splice(encabezados.indexOf(h), 1);
}

export function detectarFormularios(xml: string): FormularioDetectado[] {
  const bloques = listarBloquesCrudos(xml);
  const repetidasEntreComillas = clavesEntreComillasRepetidas(bloques);
  const repetidasSueltas = lineasSueltasRepetidas(bloques);
  const encabezados: { indice: number; titulo: string; debil?: boolean }[] = [];
  // BUG REAL (14-ago-2026, caso 5827-3-LE26): al quitar el tope de tamaño de tabla (ver más
  // abajo), una tabla de DATOS real puede traer una columna que repite literalmente "ANEXO N.° 9"
  // en varias filas (qué línea/anexo cubre cada ítem) — cada aparición, sola en su celda, calza
  // con el regex de encabezado igual que un título real. Un título de sección real aparece UNA
  // sola vez en todo el documento; si el mismo texto se repite dentro de una tabla, es un VALOR de
  // columna, no un título — se guardan los candidatos de tabla APARTE y se descartan los que se
  // repiten antes de sumarlos a la lista final (ver el filtro después del loop principal).
  const candidatosTabla: { indice: number; titulo: string; clave: string }[] = [];
  for (let bi = 0; bi < bloques.length; bi++) {
    const b = bloques[bi];
    if (b.tipo !== 'parrafo') {
      // BUG REAL (14-ago-2026, casos 759-21-LE26 y 634-49-LR26): el organismo puede meter los
      // títulos DENTRO de una tabla — a veces una cajita de 1 celda por título (759-21-LE26,
      // recurso puramente visual para dibujarle un recuadro), a veces el documento ENTERO adentro
      // de UNA sola tabla gigante (634-49-LR26, layout de página completo). `listarBloquesCrudos`
      // cuenta cualquier tabla como un bloque tipo "tabla" (textoPlano vacío por diseño), así que
      // el chequeo de encabezado de abajo nunca las veía: en ambos casos, el documento entero
      // quedaba con 0 encabezados detectados pese a traer varios formularios/anexos completos.
      //
      // Se revisan los párrafos INTERNOS uno por uno (ver parrafosDeTabla) — NUNCA aplanados en
      // un solo string, y SIN límite de tamaño de tabla: la seguridad no viene de "la tabla es
      // chica" (un documento entero adentro de una tabla, como 634-49-LR26, rompe cualquier tope
      // razonable) sino del propio regex — una fila de datos real de un anexo económico o técnico
      // nunca es, ELLA SOLA en su párrafo, la línea exacta "FORMULARIO N°X"/"ANEXO N°X" y nada más.
      if (b.tipo === 'tabla') {
        const parrafosTabla = parrafosDeTabla(b.xmlCompleto);
        for (let ti = 0; ti < parrafosTabla.length; ti++) {
          const l = parrafosTabla[ti].texto;
          if (l.length > LARGO_MAX_ENCABEZADO || !esEncabezadoFormulario(l)) continue;
          // «3 | ANEXO N.° 10»: bajo una cantidad es un valor de la fila, no un título.
          if (/^\d+$/.test(parrafosTabla[ti - 1]?.texto ?? '')) continue;
          // Mismo criterio que buscarSubtituloTrasEncabezadoPelado: si el encabezado viene
          // "pelado" (nada más que el número/letra), el título real vive en los párrafos
          // siguientes DE LA MISMA TABLA — se descarta el que empieza con comilla (el nombre de
          // la licitación, siempre entre comillas) y cualquiera que sea OTRO encabezado (el
          // siguiente formulario, si esta tabla los agrupa a todos).
          const subtitulo = RE_ENCABEZADO_PELADO.test(l)
            ? parrafosTabla.slice(ti + 1, ti + 3)
                .map(p => p.texto)
                .filter(t => t && !cortaSubtitulo(t, repetidasEntreComillas))
                .map(sinComillas)
                .join(' ').slice(0, 120)
            : '';
          candidatosTabla.push({
            indice: b.ordinalInicio + parrafosTabla[ti].offset,
            titulo: subtitulo ? `${l} ${subtitulo}` : l,
            clave: l.trim().toUpperCase(),
          });
        }
      }
      continue;
    }
    // BUG REAL (4777-24-LE26, "ANEXO N°2" impreso como título dentro de un cuadro de texto
    // flotante de ~48 KB que envuelve casi todo el formulario, típico de plantillas con un borde
    // decorativo hecho con <w:txbxContent>): el bloque que abre ESE cuadro (el <w:p> ancla con
    // <w:drawing>/<w:txbxContent>) queda con un ordinal ANTERIOR al de este título — es un
    // párrafo interno más, contado aparte a propósito (ver el comentario de finDeTabla). Si se
    // usa este título como borde de un formulario, dividirPorFormularios excluye ese bloque
    // ancla por ordinal (queda ordinalmente ANTES del rango) pero el bloque que se lleva el
    // CIERRE real del cuadro (el gap tras el último párrafo interno) SÍ cae dentro del rango —
    // el fragmento queda con un "</w:txbxContent>" sin su apertura, Word se niega a abrirlo. Un
    // título real de sección nunca vive DENTRO de un cuadro de texto sin cerrar; se ignora acá y,
    // si eso deja menos de 2 encabezados, dividirPorFormularios simplemente no divide (se sigue
    // generando un solo archivo, como antes de existir esta función — nunca corrupto).
    if (b.enCuadroFlotante) continue;
    // El título casi siempre ES el párrafo entero, pero cuando comparte <w:p> con el cierre del
    // anexo anterior (ver el comentario de "\n" en listarBloquesCrudos) queda en una línea
    // interna — se prueba cada línea, no solo el texto completo, para no perder ese caso.
    for (const linea of b.textoPlano.split('\n')) {
      const l = canonizarRotulo(linea);
      if ((l.length <= LARGO_MAX_ENCABEZADO && (esEncabezadoFormulario(l) || RE_ENCABEZADO_SIN_N.test(l))) || esTituloNumeradoOdeOferta(l)) {
        const pelado = RE_ENCABEZADO_PELADO.test(l) || RE_ENCABEZADO_SIN_N.test(l);
        const subtitulo = pelado ? buscarSubtituloTrasEncabezadoPelado(bloques, bi, repetidasEntreComillas, repetidasSueltas) : '';
        encabezados.push({ indice: b.ordinalInicio, titulo: subtitulo ? `${l} ${subtitulo}` : l });
        break; // un párrafo no trae dos encabezados propios
      }
      // Fallback: encabezado real pegado sin espacio al contenido siguiente (ver
      // pareceEncabezadoPegadoSinEspacio) — la línea completa no calzó arriba (casi siempre por
      // ser demasiado larga), pero el INICIO sí es un encabezado real. Se usa solo esa parte
      // pegada (número/letra) como título — el resto quedó mezclado sin separador, no se puede
      // reconstruir un subtítulo limpio de ahí.
      const mPegado = pareceEncabezadoPegadoSinEspacio(l);
      if (mPegado) {
        encabezados.push({ indice: b.ordinalInicio, titulo: mPegado[0].trim() });
        break;
      }
    }
  }
  // Descarta los candidatos de tabla que se REPITEN (ver el comentario de candidatosTabla más
  // arriba) y recién ahí los suma a los de párrafo — después se reordena por índice, porque
  // tablas y párrafos se intercalan en el documento real y cada fuente se empujó en su propio
  // momento del recorrido, no necesariamente en orden final.
  const conteoClave = new Map<string, number>();
  for (const c of candidatosTabla) conteoClave.set(c.clave, (conteoClave.get(c.clave) ?? 0) + 1);
  for (const c of candidatosTabla) {
    if ((conteoClave.get(c.clave) ?? 0) > 1) continue;
    encabezados.push({ indice: c.indice, titulo: c.titulo });
  }
  quitarListasDeAnexos(encabezados);
  // Séptima forma (ver detectarEncabezadosPorRepeticion): solo agrega lo que las formas anteriores
  // no cubrieron — nunca parte un anexo que ya tenía su encabezado "FORMULARIO/ANEXO/FORMATO".
  encabezados.push(...detectarEncabezadosPorRepeticion(bloques, repetidasEntreComillas, encabezados).map(h => ({ ...h, debil: true })));
  // Octava forma (ver detectarEncabezadosTrasCierreDeSeccion): va ÚLTIMA a propósito — es la señal
  // más débil de todas, así que solo recoge lo que ninguna de las siete anteriores alcanzó a cubrir.
  encabezados.push(...detectarEncabezadosTrasCierreDeSeccion(bloques, encabezados).map(h => ({ ...h, debil: true })));
  encabezados.push(...detectarAperturas(bloques, encabezados).map(h => ({ ...h, debil: true })));
  ajustarPorBannersDeSeccion(bloques, encabezados);
  unirEncabezadosYMembretes(bloques, encabezados);
  encabezados.sort((a, b) => a.indice - b.indice);
  // El mismo título escrito dos veces seguidas, sin nada entre medio («ANEXO N.º 4» dos veces,
  // 2827-102-LE26): es un anexo, no dos. Se cortaba en ambos y el primero salía como un archivo con
  // solo el título. Se queda el primero. «Mismo título» = el segundo es el primero, o el primero
  // más un subtítulo (el pelado no alcanzó a tomar subtítulo porque se topó con el repetido);
  // «FORMULARIO N°1 - A» y «- B» son dos anexos.
  const normalizarTitulo = (t: string) => t.replace(/\s+/g, ' ').trim().toUpperCase();
  const textos = bloques.flatMap(b => b.tipo === 'tabla'
    ? parrafosDeTabla(b.xmlCompleto).map(p => ({ indice: b.ordinalInicio + p.offset, texto: p.texto }))
    : [{ indice: b.ordinalInicio, texto: b.textoPlano.trim() }]).filter(l => l.texto);
  // Membrete = texto que se repite en el documento (con o sin las comillas bien puestas).
  const clave = (t: string) => t.replace(/["“”«»]/g, '').toUpperCase();
  const veces = new Map<string, number>();
  for (const l of textos) veces.set(clave(l.texto), (veces.get(clave(l.texto)) ?? 0) + 1);
  const esMembrete = (l: { texto: string }) => veces.get(clave(l.texto))! > 1;
  // «EJÉRCITO DE CHILE | ANEXO N.° 2» en una tabla de membrete: el anexo empieza donde empieza la tabla. Cortando
  // en el título, la tabla entera quedaba también al final del anexo anterior.
  for (const h of encabezados) {
    const t = bloques.find(b => b.tipo === 'tabla' && h.indice > b.ordinalInicio && h.indice <= b.ordinalFin);
    if (!t) continue;
    const antes = textos.filter(l => l.indice >= t.ordinalInicio && l.indice < h.indice);
    if (antes.length && antes.length <= 2 && antes.every(esMembrete)) h.indice = t.ordinalInicio;
  }
  for (let i = encabezados.length - 1; i > 0; i--) {
    const [a, c] = [encabezados[i - 1], encabezados[i]];
    // El mismo número otra vez con solo membrete entre medio («ANEXO N.° 1», «VI DIVISIÓN», «ANEXO N° 1»): un anexo.
    const entre = textos.filter(l => l.indice > a.indice && l.indice < c.indice);
    if (numeroDeAnexo(a.titulo) && numeroDeAnexo(a.titulo) === numeroDeAnexo(c.titulo)
      && entre.length && entre.every(l => esMembrete(l) || numeroDeAnexo(l.texto) === numeroDeAnexo(a.titulo))) {
      encabezados.splice(i, 1);
      continue;
    }
    const [ta, tc] = [normalizarTitulo(a.titulo), normalizarTitulo(c.titulo)];
    if (tc !== ta && !tc.startsWith(`${ta} `)) continue;
    const hayTextoEntreMedio = bloques.some(b => b.ordinalInicio > a.indice && b.ordinalInicio < c.indice
      && /<w:t(?:\s[^>]*)?>[^<]*[^\s<]/.test(b.xmlCompleto));
    if (!hayTextoEntreMedio) encabezados.splice(i, 1);
  }
  const totalOrdinales = bloques.length ? bloques[bloques.length - 1].ordinalFin + 1 : 0;
  // BUG REAL (2585-87-LE26): dividirPorFormularios arma cada fragmento SOLO con lo que cae entre
  // indiceInicio e indiceFin — cualquier contenido ANTES del primer encabezado detectado no entra
  // en el rango de NINGÚN fragmento y se pierde en silencio (nunca fue un problema mientras el
  // primer título casi siempre era el primer párrafo del documento; la séptima forma de arriba
  // puede encontrar su primer encabezado bien entrado el documento si las secciones de más atrás
  // no traen la señal repetida que necesita, ej. quedan dentro de una tabla). Se extiende el primer
  // encabezado hasta el ordinal 0: peor caso, ese contenido queda MEZCLADO con el primer anexo
  // detectado — nunca es aceptable que desaparezca del archivo generado.
  if (encabezados.length) encabezados[0].indice = 0;
  return encabezados.map((h, i) => ({
    titulo: h.titulo,
    indiceInicio: h.indice,
    indiceFin: (encabezados[i + 1]?.indice ?? totalOrdinales) - 1,
  }));
}

// "FORMULARIO N°1-A: IDENTIFICACIÓN..." / "ANEXO N°2 ECONOMICO" → "N1-A" / "N2" (nombre de archivo)
// / "PAUTA... (ANEXO 11)" → "N11" (ver RE_ENCABEZADO_FORMULARIO para la forma "(ANEXO X)").
function sufijoDeArchivo(titulo: string): string {
  const m = titulo.match(/(?:FORMULARIO|ANEXO|FORMATO)\s*N[.\s]*[°ºO]?[.\s]*(\d+(?:-[A-Z])?)/i)
    ?? titulo.match(/\(\s*ANEXO\s*N?[.\s]*[°ºO]?[.\s]*(\d+(?:-[A-Z])?)\s*\)\s*$/i);
  // Rotulación por CATEGORÍA sin "N°" ("FORMULARIO A-1", "FORMULARIO ADMI- 1"): sin esto el nombre
  // caía al recorte genérico de 20 caracteres y salía "FORMULARIO_ADMI-_1" en vez de "ADMI-1". Es
  // el mismo regex que el encabezado — la regla del módulo es que las cuatro formas se agreguen a
  // la vez, si no el encabezado se detecta pero el archivo sale con nombre feo.
  const cat = !m ? titulo.match(/(?:FORMULARIO|ANEXO|FORMATO)\s*([A-Z]{1,8})\s*-\s*(\d+)/i) : null;
  const sinN = !m && !cat ? titulo.match(/^(?:FORMULARIO|ANEXO|FORMATO)\s+(?:\p{L}{3,15}\s+)?(\d+)\b/iu) : null;
  const letra = !m && !cat && !sinN ? titulo.match(/^(?:FORMULARIO|ANEXO|FORMATO)\s+([A-Z])(?![\p{L}\p{N}])/u) : null;
  const base = m ? `N${m[1]}` : cat ? `${cat[1].toUpperCase()}-${cat[2]}` : sinN ? `N${sinN[1]}` : letra ? letra[1] : titulo.slice(0, 20);
  return base.replace(/[^\w-]/g, '_');
}

// ── Clasificación por categoría (administrativo/técnico/económico) ────────────────────────────
// Pedido explícito del usuario (13-ago-2026): al separar un .docx que trae varios anexos pegados,
// además de un archivo por anexo, cada uno debe quedar etiquetado por su categoría real de
// licitación pública — mismo criterio con el que un analista humano los ordena antes de armar la
// oferta. Determinista por palabras clave (mismo espíritu que los 4 regex de contexto de rol en
// anexos-detectar.ts): sin IA, porque el título + el texto del propio anexo casi siempre alcanzan
// y una clasificación equivocada acá es visible/corregible de inmediato (es solo el nombre del
// archivo), a diferencia de un campo mal rellenado. Si ninguna categoría destaca con claridad
// (empate o cero coincidencias), se deja "sin_clasificar" — nunca se adivina.
export type CategoriaAnexo = 'administrativo' | 'tecnico' | 'economico' | 'sin_clasificar';

const PALABRAS_ADMINISTRATIVO = [
  'declaracion jurada', 'declaracion simple', 'identificacion del oferente', 'identificacion del proponente',
  'antecedentes legales', 'antecedentes administrativos', 'oferta administrativa', 'anexo administrativo',
  'formulario administrativo', 'representante legal', 'domicilio',
  'boleta de garantia', 'garantia de seriedad', 'garantia de fiel cumplimiento', 'toma de razon',
  'pacto de integridad', 'inhabilidad', 'union temporal de proveedores', 'utp', 'plazo de entrega',
  'experiencia del oferente', 'vigencia de la oferta', 'certificado de antecedentes',
  'no tener deudas', 'discapacidad', 'responsabilidad penal', 'persona juridica', 'persona natural',
  'constitucion de la sociedad', 'poder del representante',
  // Datos bancarios y de pago del oferente: es tramite administrativo puro, y aparecia seguido en
  // la lista de sin clasificar ("AUTORIZACION PAGOS A TRAVES DE BANCOS", "FICHA PARA TRANSFERENCIA
  // ELECTRONICA" - casos reales 1019-96-LE26 y 1057489-246-LE26).
  'transferencia electronica', 'pagos a traves de banco', 'cuenta corriente', 'datos bancarios',
  'registro de multa', 'aceptacion de condiciones',
  // Segunda ronda de la misma auditoria (bajo el sin_clasificar de 14% a 6%; estos son los que
  // quedaban con un rotulo igual de explicito). "programa de integridad" es la forma que usan la
  // mitad de los organismos donde el resto dice "pacto de integridad" (3764-45-LE26, 4928-23-LP26),
  // y "aceptacion de bases" es un anexo de tramite que aparecia en tres licitaciones distintas.
  'programa de integridad', 'etica empresarial', 'aceptacion de bases', 'conocimiento de ley',
  'identificacion del proveedor', 'identificacion del contratista', 'experiencia en el rubro',
  'declaracion de aceptacion',
];
const PALABRAS_TECNICO = [
  'especificaciones tecnicas', 'ficha tecnica', 'propuesta tecnica', 'oferta tecnica',
  'cumplimiento tecnico', 'anexo tecnico', 'certificado de calidad', 'muestra',
  'capacidad tecnica', 'equipo de trabajo', 'personal tecnico', 'cronograma', 'plan de trabajo',
  'metodologia', 'garantia tecnica del producto', 'ficha de producto', 'catalogo tecnico',
  'memoria tecnica', 'hoja de datos de seguridad', 'certificacion iso',
  // Postventa y soporte del equipo ofertado: son compromisos TECNICOS del bien, no del papeleo.
  // Aparecian repetidos en la lista de sin clasificar (2905-35-LP26, 2013-11-LE26, 1181235-10-LE26).
  'servicio post venta', 'servicio postventa', 'servicio tecnico', 'asistencia en terreno',
  'garantia tecnica', 'soporte tecnico', 'bienes ofertados', 'equipo ofertado',
  'requerimientos tecnicos', 'requisitos tecnicos', 'reporte tecnico', 'informe tecnico',
  'mantenimiento preventivo', 'programa de capacitacion', 'acta de recepcion conforme',
  'acta de verificacion', 'caracteristicas tecnicas',
  // Garantía extendida del bien ofertado («ANEXO N° 7: GARANTÍA ADICIONAL», 2427-115-LE26).
  'garantia adicional',
];
const PALABRAS_ECONOMICO = [
  'oferta economica', 'propuesta economica', 'precio unitario', 'presupuesto detallado',
  'cotizacion', 'valor total', 'monto total', 'estructura de costos', 'forma de pago',
  'precio neto', 'anexo economico', 'cuadro de precios', 'lista de precios', 'iva incluido',
  'valor neto', 'valor unitario', 'precio total', 'formulario economico',
  // Fila de total de la tabla de precios («Neto / Con Iva», 2827-102-LE26): sin esto el anexo
  // empataba con el machote administrativo («representante legal») y quedaba sin clasificar.
  'con iva',
];

function normalizarParaClasificar(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * Un patrón que tolera el PLURAL de cada palabra de la frase. "pacto de integridad" pasa a calzar
 * también con "pactos de integridad" — que es como lo rotula uno de cada tres organismos, y hacía
 * que un anexo tipiquísimo (3141-5-LE26, "FORMULARIO N° 5 PACTOS DE INTEGRIDAD") no calzara con
 * nada. Una "s" opcional solo puede ampliar a la forma plural: nunca hace calzar otra frase.
 */
// También tolera un artículo tras «de»: «ACEPTACIÓN DE LAS CONDICIONES… Y DE LAS BASES» (3712-74-LP26)
// no calzaba con «aceptacion de condiciones» y el cuerpo, que menciona la «Oferta Económica», lo
// dejaba como económico.
function armarPatron(frase: string): RegExp {
  return new RegExp(frase.split(' ').map(p => (p === 'de' ? 'de(?:\\s+(?:la|el)s?)?' : `${p}s?`)).join('\\s+'));
}
const PATRONES: Record<'administrativo' | 'tecnico' | 'economico', RegExp[]> = {
  administrativo: PALABRAS_ADMINISTRATIVO.map(armarPatron),
  tecnico: PALABRAS_TECNICO.map(armarPatron),
  economico: PALABRAS_ECONOMICO.map(armarPatron),
};

function contarCoincidencias(base: string, patrones: RegExp[]): number {
  return patrones.reduce((n, re) => n + (re.test(base) ? 1 : 0), 0);
}

function puntajesDe(texto: string): [CategoriaAnexo, number][] {
  const base = normalizarParaClasificar(texto);
  return [
    ['administrativo', contarCoincidencias(base, PATRONES.administrativo)],
    ['tecnico', contarCoincidencias(base, PATRONES.tecnico)],
    ['economico', contarCoincidencias(base, PATRONES.economico)],
  ];
}

/** El ganador CLARO de un conteo, o null si nadie destaca (empate, o cero coincidencias). */
function ganadorClaro(puntajes: [CategoriaAnexo, number][]): CategoriaAnexo | null {
  const orden = [...puntajes].sort((a, b) => b[1] - a[1]);
  const [categoria, mejor] = orden[0];
  const [, segundo] = orden[1];
  return mejor === 0 || mejor === segundo ? null : categoria;
}

/**
 * Categoría de un anexo, a partir de su TÍTULO y del texto del propio formulario.
 *
 * MEDIDO (auditoría 28-ago-2026, 617 anexos separados de licitaciones reales): el 14% caía en
 * "sin_clasificar" y terminaba en la caja genérica "Anexos Oferente". Revisados uno por uno, casi
 * ninguno era ambiguo de verdad — el organismo los había rotulado con todas sus letras: "ANEXO
 * N° 2 OFERTA ECONOMICA", "ANEXO N°6: ESPECIFICACIONES TÉCNICAS", "ANEXO N° 1 OFERTA
 * ADMINISTRATIVA". La causa era el EMPATE: el cuerpo de CUALQUIER formulario —incluido el
 * económico— arrastra el machote administrativo ("representante legal", "domicilio", "declaración
 * jurada"), así que igualaba al título y no ganaba nadie.
 *
 * Por eso el título decide PRIMERO cuando dice algo. Antes pesaba igual que el resto del texto,
 * con el argumento de que un título como "ANEXO N°3" no aporta nada — cierto, pero eso es razón
 * para ignorar un título MUDO, no uno que nombra la categoría. Cuando el título no decide (mudo, o
 * nombra dos categorías a la vez como "ANEXOS ADMINISTRATIVOS Y TÉCNICOS"), se cae al conteo
 * completo de siempre.
 *
 * Sigue sin adivinar: si ni el título ni el texto dejan un ganador claro, "sin_clasificar".
 */
export function clasificarAnexo(titulo: string, textoPlano: string): CategoriaAnexo {
  return ganadorClaro(puntajesDe(titulo))
    ?? ganadorClaro(puntajesDe(`${titulo} ${textoPlano}`))
    ?? categoriaPorLetraDelOrganismo(titulo)
    ?? 'sin_clasificar';
}

// Hay organismos que codifican la categoría en la propia numeración del formulario: "FORMULARIO
// A-1"/"A-2"/"A-3" son los Administrativos, "T-1" a "T-6" los Técnicos, "E-1"/"E-2" los Económicos
// (caso real 1057536-107-LE26, CESFAM Frutillar — la misma "CUARTA forma" que ya reconoce
// RE_ENCABEZADO_FORMULARIO arriba para DETECTAR el encabezado; acá se aprovecha además para
// clasificarlo). Estos formularios suelen no tener ninguna palabra clave en el título ni en el
// cuerpo, así que sin esto quedaban en la caja genérica pese a venir etiquetados de origen.
//
// Va ÚLTIMO, como red antes de rendirse: si el título o el texto ya dijeron algo, mandan ellos —
// la letra es una convención de ese organismo, no una regla del país.
const RE_LETRA_DE_CATEGORIA = /^(?:FORMULARIO|ANEXO|FORMATO)\s*([ATE])\s*-\s*\d+/i;
function categoriaPorLetraDelOrganismo(titulo: string): CategoriaAnexo | null {
  const letra = titulo.trim().match(RE_LETRA_DE_CATEGORIA)?.[1]?.toUpperCase();
  return letra === 'A' ? 'administrativo' : letra === 'T' ? 'tecnico' : letra === 'E' ? 'economico' : null;
}

// "ANEXO N°1: DECLARACIÓN JURADA DE REQUISITOS PARA OFERTAR" → "ANEXO_N1_DECLARACION_JURADA...".
// Se pega el número al "N" ANTES de la limpieza genérica (si no, "N°1" queda "N_1", separado del
// número por un guion bajo de más — mismo patrón "N{numero}" que ya usa sufijoDeArchivo).
// El guion SÍ se conserva (a diferencia del resto de la puntuación, que cae a "_"): un sufijo de
// letra tipo "N°1-A" solo lo reconoce anexos-match.ts (repartirArchivosGenerados, que empareja
// cada archivo dividido con SU punto del checklist del Auditor Técnico) si queda como "N1-A", con
// el guion literal pegado al número — su regex exige "-" o nada, nunca "_", entre el número y la
// letra. Perder ese guion no rompe nada visualmente, pero silenciosamente hace que un anexo con
// letra (ej. "1-A") deje de encontrar su punto exacto y caiga en el genérico.
function limpiarParaNombreArchivo(texto: string, maxLargo = 80): string {
  const conNumeroPegado = texto.replace(/N[.\s]*[°ºO]?[.\s]*(\d)/gi, 'N$1');
  const limpio = conNumeroPegado
    .replace(/[^\p{L}\p{N}-]+/gu, '_')
    .replace(/-{2,}/g, '-')
    .replace(/^[_-]+|[_-]+$/g, '')
    .toUpperCase();
  return limpio.slice(0, maxLargo).replace(/[_-]+$/, '') || 'ANEXO';
}

// Sin prefijo de categoría a propósito (13-ago-2026, feedback real del usuario: caso
// 1063538-204-LE26, 7 anexos separados todos "administrativos" — con el prefijo, la lista de
// documentos (que trunca nombres largos en la UI) mostraba "ADMINISTRATIVO…" idéntico en los 7,
// sin ninguna forma de distinguirlos a simple vista). La categoría ya se ve en la CAJA donde
// queda cada archivo ("Anexos Administrativos"/"Técnicos"/"Económicos" — ver
// POST /api/anexos/separar), así que repetirla en el nombre era redundante Y rompía la lectura.

// ── Nombre CORTO del archivo dividido (07-sep-2026, pedido explícito del usuario) ────────────
// El título completo de arriba puede llegar a 80 caracteres — Mercado Público solo acepta 50 al
// subir un archivo (CON extensión), así que un nombre largo se corta a la mitad ahí y queda
// ilegible. No hace falta todo el título: con el tipo, el número y 2-4 palabras clave alcanza
// para reconocer de qué se trata ("Formulario 1-A - Identificacion Oferente.docx" en vez de
// "FORMULARIO_N1-A_IDENTIFICACION_DEL_PROPONENTE_LICITACION_PUBLICA_ADQUISICION_DE...docx").
//
// Reusa las MISMAS 4 formas de encabezado que sufijoDeArchivo/RE_ENCABEZADO_FORMULARIO (tipo+N°,
// "(ANEXO X)" al final de la línea, letra entre comillas, categoría+letra) — nunca se reinventa
// la detección, solo se agrega la captura de la PALABRA (Formulario/Anexo/Formato) que
// sufijoDeArchivo no necesitaba para su propio uso interno.
//
// El número y una eventual letra de sufijo quedan SIN espacio entre sí ("1-A", nunca "1 - A"): es
// el mismo formato que ya usan los títulos del checklist del Auditor Técnico ("Anexo N°2-A -
// Declaración jurada simple", ver la cabecera de anexos-match.ts) y el que su regex de
// emparejamiento (RE_NUMERO) sabe leer — un espacio ahí rompería en silencio el reparto
// automático de archivos generados a su punto correcto del checklist.
// La letra también puede venir pegada al número («FORMULARIO Nº1A», 1057922-28-LP26): antes se
// perdía y el 1A y el 1B salían los dos como «Formulario 1». Se escribe igual con guion («1-A»).
const RE_TIPO_NUMERO = /^(FORMULARIO|ANEXO|FORMATO)\s*N[.\s]*[°ºO]?[.\s]*(\d+(?:-[A-Z]|[A-Z]\b)?)/i;
const RE_TIPO_PARENTESIS = /\(\s*(ANEXO)\s*N?[.\s]*[°ºO]?[.\s]*(\d+(?:-[A-Z])?)\s*\)\s*$/i;
const RE_TIPO_LETRA_COMILLAS = /^(FORMULARIO|ANEXO|FORMATO)\s*["“‘']([A-Z])["”’']/i;
const RE_TIPO_CATEGORIA_LETRA = /^(FORMULARIO|ANEXO|FORMATO)\s*([A-Z]{1,8})\s*-\s*(\d+)/i;
// Novena forma (ver RE_FORMATO_TIPO): sin número que usar como id, así que se usa la palabra
// "TIPO" misma — da "Formato Tipo - Identificacion Del Proponente" en vez de caer al recorte
// genérico sin espacios de limpiarParaNombreArchivo ("FORMATO_TIPO_IDENTIFICACION_DEL_PROPONEN").
const RE_TIPO_SIN_NUMERO = /^(FORMULARIO|ANEXO|FORMATO)\s+TIPO\b/i;

function tipoEIdentificador(titulo: string): { palabra: string; id: string; coincidencia: string } | null {
  const t = titulo.trim();
  let m = t.match(RE_TIPO_NUMERO);
  if (m) return { palabra: m[1], id: m[2].replace(/\s+/g, '').replace(/^(\d+)([A-Z])$/i, '$1-$2').toUpperCase(), coincidencia: m[0] };
  m = t.match(RE_TIPO_PARENTESIS);
  if (m) return { palabra: m[1], id: m[2].replace(/\s+/g, ''), coincidencia: m[0] };
  m = t.match(RE_TIPO_LETRA_COMILLAS);
  if (m) return { palabra: m[1], id: m[2].toUpperCase(), coincidencia: m[0] };
  m = t.match(RE_TIPO_CATEGORIA_LETRA);
  if (m) return { palabra: m[1], id: `${m[2].toUpperCase()}-${m[3]}`, coincidencia: m[0] };
  m = t.match(RE_TIPO_SIN_NUMERO);
  if (m) return { palabra: m[1], id: 'Tipo', coincidencia: m[0] };
  // Décima forma ("ANEXO TÉCNICO 3" + subtítulo pegado por detectarFormularios): sin el `$` de
  // RE_ENCABEZADO_SIN_N, porque acá el título ya trae el subtítulo detrás.
  m = t.match(/^(FORMULARIO|ANEXO|FORMATO)\s+(?:\p{L}{3,15}\s+)?(\d+[a-z]?)\b\s*:?/iu);
  if (m) return { palabra: m[1], id: m[2].replace(/^(\d+)([a-z])$/i, '$1-$2').toUpperCase(), coincidencia: m[0] };
  return null;
}

// Artículos, preposiciones y conectores del español burocrático — no aportan nada como palabra
// clave del nombre corto. "n"/"nº" por si algún residuo de la numeración queda pegado al resto.
const PALABRAS_VACIAS_NOMBRE_CORTO = new Set([
  'de', 'del', 'la', 'el', 'los', 'las', 'y', 'o', 'u', 'en', 'para', 'por', 'con', 'a', 'al',
  'su', 'sus', 'un', 'una', 'n', 'nº', 'no',
]);
const MAX_PALABRAS_DESCRIPTOR = 4;
// Deja margen bajo el tope de 50 caracteres de Mercado Público — la extensión ".docx" (5) se
// agrega DESPUÉS de este recorte (ver dividirPorFormularios/api/anexos/separar).
const MAX_LARGO_NOMBRE_CORTO = 42;

function descriptorCorto(resto: string): string {
  const limpio = resto.replace(/^[\s:.\-–—"“”'’]+/, '').replace(/["“”'’]+/g, '').trim();
  if (!limpio) return '';
  const palabras = limpio.split(/\s+/).filter(w => {
    const norm = w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
    return norm.length > 1 && !PALABRAS_VACIAS_NOMBRE_CORTO.has(norm);
  });
  const elegidas: string[] = [];
  let largo = 0;
  for (const w of palabras) {
    if (elegidas.length >= MAX_PALABRAS_DESCRIPTOR) break;
    const nueva = largo + (largo ? 1 : 0) + w.length;
    // -12 deja lugar al prefijo "Tipo 99-A - " que todavía no se sumó a `largo`.
    if (elegidas.length > 0 && nueva > MAX_LARGO_NOMBRE_CORTO - 12) break;
    elegidas.push(w);
    largo = nueva;
  }
  return elegidas.map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

export function nombreArchivoDesdeTitulo(titulo: string): string {
  const info = tipoEIdentificador(titulo);
  // Sin encabezado reconocible (no debería pasar dentro de dividirPorFormularios, que solo llega
  // acá con títulos que YA calzaron con RE_ENCABEZADO_FORMULARIO — ver más abajo) se cae al
  // recorte genérico de siempre, solo que más corto.
  if (!info) return limpiarParaNombreArchivo(titulo, MAX_LARGO_NOMBRE_CORTO);
  return armarNombreCorto(info, titulo.replace(info.coincidencia, ''));
}

function armarNombreCorto(info: { palabra: string; id: string }, resto: string): string {
  const palabra = info.palabra.charAt(0).toUpperCase() + info.palabra.slice(1).toLowerCase();
  const descriptor = descriptorCorto(resto);
  let base = descriptor ? `${palabra} ${info.id} - ${descriptor}` : `${palabra} ${info.id}`;
  base = base.replace(/[^\p{L}\p{N} -]+/gu, '').replace(/\s+/g, ' ').trim();
  if (base.length > MAX_LARGO_NOMBRE_CORTO) base = base.slice(0, MAX_LARGO_NOMBRE_CORTO).replace(/[\s-]+$/, '');
  return base || `${palabra} ${info.id}`;
}

/** Nombres de archivo de todos los anexos de un documento. Cuando varios comparten tipo y número
 *  (un «FORMULARIO N°2 ESPECIFICACIONES TÉCNICAS <producto>» por línea, 1057922-28-LP26), el nombre
 *  corto cortaba justo antes de lo que los distingue y salían «…Técnicas», «…Técnicas_2», «…Técnicas S».
 *  Ahí las palabras clave se toman de lo que viene DESPUÉS de lo que tienen en común: «Formulario 2 -
 *  Camilla Transporte». */
export function nombresDeArchivoDesdeTitulos(titulos: string[]): string[] {
  const infos = titulos.map(t => tipoEIdentificador(t));
  const usados = new Set<string>();
  return titulos.map((titulo, i) => {
    const info = infos[i];
    let base = nombreArchivoDesdeTitulo(titulo);
    if (info) {
      const llave = (x: { palabra: string; id: string }) => `${x.palabra.toUpperCase()} ${x.id.toUpperCase()}`;
      const restos = titulos
        .filter((_, j) => infos[j] && llave(infos[j]!) === llave(info))
        .map(t => t.trim().replace(tipoEIdentificador(t)!.coincidencia, '').trim().split(/\s+/));
      // Sin tildes: «PÚBLICA» y «PUBLICA» no distinguen nada (4610-85-LE26).
      const norm = (w: string) => w.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      if (new Set(restos.map(r => r.map(norm).join(' '))).size > 1) {
        let comunes = 0;
        while (restos.every(r => comunes < r.length - 1 && norm(r[comunes]) === norm(restos[0][comunes]))) comunes++;
        const propio = titulo.trim().replace(info.coincidencia, '').trim().split(/\s+/).slice(comunes).join(' ');
        if (propio) base = armarNombreCorto(info, propio);
      }
    }
    return nombreConDesempate(base, usados);
  });
}

// Mismo criterio de extracción de texto que usa listarBloquesCrudos para el título de un párrafo
// (ver el comentario del "\n" ahí), aplicado al FRAGMENTO completo del formulario — sirve como
// insumo de clasifarAnexo() cuando el título solo no alcanza (ej. "ANEXO N°3" sin descripción).
// Acotado a un largo razonable: alcanza con las primeras etiquetas/oraciones del formulario, no
// hace falta el documento entero para reconocer su categoría.
const LARGO_MAX_TEXTO_CLASIFICACION = 3000;

export function textoPlanoDeXml(xml: string, maxLargo = LARGO_MAX_TEXTO_CLASIFICACION): string {
  const texto = [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m => m[1]).join(' ');
  return texto.slice(0, maxLargo);
}

export interface FormularioDividido {
  nombreSufijo: string;
  titulo: string;
  buffer: Buffer;
  categoria: CategoriaAnexo;
  nombreArchivo: string; // sin extensión — ver nombreArchivoDesdeTitulo
  duda: string | null;   // motivo para que una persona revise este corte (ver dudaDelCorte)
}

// Señales de un corte malo (medidas el 7-dic-2026: saltan en 2 de 54 documentos que se separan). Con una de estas el
// corte automático no guarda nada y la vista previa lo avisa.
const RE_ROTULO_NUMERADO = /^(?:ANEXO|FORMULARIO|FORMATO)\s*(?:N[°º.\s]*)?(\d+\s*-?\s*[A-Z]?)\b/i;
function dudaDelCorte(xmlFragmento: string): string | null {
  const lineas = [...xmlFragmento.matchAll(/<w:p\b[^>]*[^/]>[\s\S]*?<\/w:p>/g)]
    .map(m => [...m[0].matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map(t => t[1]).join('').trim()).filter(Boolean);
  if (lineas.length <= 2) return `Solo trae ${lineas.length} ${lineas.length === 1 ? 'línea' : 'líneas'}: puede ser un corte falso`;
  const numeros = new Set(lineas.filter(l => l.length <= 120 && l === l.toUpperCase())
    .map(l => RE_ROTULO_NUMERADO.exec(l)?.[1].replace(/[\s-]/g, '')).filter(Boolean));
  return numeros.size > 1 ? `Trae los títulos ${[...numeros].join(' y ')}: puede haber quedado un anexo sin separar` : null;
}

// El salto de página que en el original separa un anexo del siguiente cae DENTRO de alguno de los
// dos fragmentos (al final de uno en un párrafo vacío, o al principio del título del otro). BUG REAL
// (27-oct-2026, 4022-19-LE26): el Anexo 1 salía con una hoja en blanco al final y el Anexo 4 con
// una al principio. Se quitan solo los saltos ANTES del primer texto y DESPUÉS del último; los del
// medio son del propio anexo y se respetan.
const RE_SALTO_PAGINA = /<w:br\b[^>]*w:type="page"[^>]*\/>/g;
function quitarSaltosDePaginaEnBordes(cuerpo: string): string {
  const textos = [...cuerpo.matchAll(/<w:t(?:\s[^>]*)?>[^<]*\S[^<]*<\/w:t>/g)];
  if (!textos.length) return cuerpo;
  const inicio = textos[0].index!;
  const ultimo = textos[textos.length - 1];
  const fin = ultimo.index! + ultimo[0].length;
  return cuerpo.slice(0, inicio).replace(RE_SALTO_PAGINA, '')
    + cuerpo.slice(inicio, fin)
    + cuerpo.slice(fin).replace(RE_SALTO_PAGINA, '');
}

// Mismo caso: el organismo rellena el final de cada anexo con párrafos vacíos para empujar el
// siguiente a otra hoja (23 en el Anexo 4 de 4022-19-LE26). Ya cortado, ese relleno solo produce
// una hoja en blanco al final. Vacío de verdad: sin texto, imagen, cuadro, campo ni salto de sección.
const PARRAFOS_VACIOS_QUE_SE_DEJAN = 2;
function esParrafoDeRelleno(b: BloqueCrudo): boolean {
  return b.tipo === 'parrafo' && !b.enCuadroFlotante && !b.textoPlano
    && !/<w:t[\s>]|<w:drawing|<w:pict|<w:object|<mc:|<w:sectPr|<w:fldChar|<w:sym|<w:txbxContent|<\/w:txbxContent>/.test(b.xmlCompleto);
}

// Tabla-membrete cuyo primer texto es el título del anexo SIGUIENTE, con solo celdas vacías antes
// (caso real "anexos-editablles.docx", Los Vilos: «ANEXO N°2» es el 2.º párrafo de su tabla y el 1.º
// está vacío). Su primer ordinal cae en el rango del anexo anterior, así que la tabla entraba en los
// DOS fragmentos: cada anexo terminaba con el título del siguiente. Es del siguiente, no de este.
function tituloAbreLaTabla(b: BloqueCrudo, indiceTitulo: number): boolean {
  if (b.tipo !== 'tabla' || indiceTitulo <= b.ordinalInicio || indiceTitulo > b.ordinalFin) return false;
  const aperturas = [...b.xmlCompleto.matchAll(RE_PARRAFO_CON_ID)];
  const antes = b.xmlCompleto.slice(0, aperturas[indiceTitulo - b.ordinalInicio]?.index ?? 0);
  return !/<w:t(?:\s[^>]*)?>[^<]*[^\s<]/.test(antes);
}

export async function dividirPorFormularios(bufferBase: Buffer, xmlEntrada: string): Promise<FormularioDividido[]> {
  // Sin la copia de respaldo (<mc:Fallback>) de los cuadros de texto: el corte caía a mitad de una
  // de las dos copias y el fragmento quedaba con un <w:txbxContent> sin cerrar (2467-119-LE26,
  // 4-nov-2026). La ruta /api/anexos/separar no limpiaba el duplicado; las de relleno sí.
  const xml = eliminarRespaldoVmlDuplicado(xmlEntrada);
  const bloques = listarBloquesCrudos(xml);
  const formularios = detectarFormularios(xml);
  if (formularios.length < 2) return []; // 0 o 1 no amerita dividir — se mantiene un solo archivo

  const aperturaBodyMatch = xml.match(/<w:body[^>]*>/);
  if (!aperturaBodyMatch) return [];
  const aperturaBody = aperturaBodyMatch[0];
  const preBody = xml.slice(0, aperturaBodyMatch.index);

  // El <w:sectPr> final (margen/tamaño/orientación de página) es hijo directo de <w:body>,
  // justo antes de </w:body> — se repite igual en cada fragmento para que abran igual de bien.
  //
  // BUG REAL encontrado y corregido acá: un documento con salto de sección a mitad (caso real:
  // 1738-18-LE26, "ANEXO Nº1" en una orientación/margen y "ANEXO N°2 ECONOMICO" en otra) trae
  // OTRO <w:sectPr> ANTES del final — ese va INCRUSTADO dentro del <w:pPr> del último párrafo de
  // su sección, no como hijo directo de <w:body>. Buscar con match() (single, no global) empieza
  // desde el PRIMER "<w:sectPr" del documento — que es ese sectPr incrustado de mitad de camino,
  // no el final — y como el lookahead solo calza en el sectPr VERDADERO (el que sí precede a
  // </w:body>), el "[\s\S]*?" no-greedy se ve obligado a extenderse por TODO el resto del
  // documento para satisfacerlo. Resultado: `sectPr` terminaba siendo ~367 KB — básicamente todo
  // el ANEXO N°2 completo metido adentro — y ese bloque gigante se pegaba DUPLICADO en cada
  // fragmento (incluido el propio ANEXO Nº1), corrompiendo el XML (Word no podía ni abrirlo) y
  // dejando campos sin completar porque el documento real quedaba hecho pedazos. La cantidad de
  // <w:sectPr> reales en el documento no importa: buscando TODOS con matchAll (cada uno no-greedy
  // hasta SU PROPIO cierre más cercano, nunca el de otro) y tomando el ÚLTIMO de la lista se
  // obtiene siempre el que de verdad es hijo directo de <w:body> — el orden del documento lo
  // garantiza.
  const sectPrMatches = [...xml.matchAll(/<w:sectPr[^>]*>[\s\S]*?<\/w:sectPr>/g)];
  const sectPr = sectPrMatches.length ? sectPrMatches[sectPrMatches.length - 1][0] : '';

  const resultados: FormularioDividido[] = [];
  const nombres = nombresDeArchivoDesdeTitulos(formularios.map(f => f.titulo));
  for (const [i, f] of formularios.entries()) {
    // Un bloque entra en el fragmento si CUALQUIER parte de su rango de ordinales cae dentro
    // del rango del formulario — así una tabla se incluye COMPLETA (nunca cortada a la mitad)
    // aunque su primer o último párrafo interno coincida justo con el borde.
    const siguiente = formularios[i + 1];
    const delFormulario = bloques.filter(b => b.ordinalInicio <= f.indiceFin && b.ordinalFin >= f.indiceInicio
      && !(siguiente && tituloAbreLaTabla(b, siguiente.indiceInicio)));
    // Se dejan los 2 primeros vacíos tras el último texto: el motor escribe la fecha (y otros
    // datos) en el párrafo vacío que sigue a «Fecha»; quitarlo dejaba el anexo sin fecha.
    let ultimoConContenido = delFormulario.length - 1;
    while (ultimoConContenido > 0 && esParrafoDeRelleno(delFormulario[ultimoConContenido])) ultimoConContenido--;
    delFormulario.splice(ultimoConContenido + 1 + PARRAFOS_VACIOS_QUE_SE_DEJAN);
    const cuerpo = quitarSaltosDePaginaEnBordes(delFormulario.map(b => b.xmlCompleto).join(''));
    const xmlFragmento = compactarVaciosDeRelleno(`${preBody}${aperturaBody}${cuerpo}${sectPr}</w:body></w:document>`);
    // Red de seguridad: un fragmento mal formado es un archivo que Word se niega a abrir. Mejor no
    // dividir (queda un solo archivo, como el original) que entregar piezas corruptas.
    if (!verificarXmlBienFormado(xmlFragmento).valido) return [];

    const zip = await JSZip.loadAsync(bufferBase);
    zip.file('word/document.xml', xmlFragmento);
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    const categoria = clasificarAnexo(f.titulo, textoPlanoDeXml(cuerpo));
    resultados.push({
      nombreSufijo: sufijoDeArchivo(f.titulo),
      titulo: f.titulo,
      buffer,
      categoria,
      nombreArchivo: nombres[i],
      duda: dudaDelCorte(xmlFragmento),
    });
  }
  return resultados;
}

// ── Caja de "Documentos para MP" para el anexo YA GENERADO (rellenado/firmado) ─────────────────
// Pedido explícito del usuario (8-sep-2026): cuando se genera un anexo administrativo/técnico/
// económico, el archivo final tiene que caer solo en Documentos Propios ("Documentos para MP"),
// en una caja con el nombre de su categoría — reusa la MISMA clasificación por título/texto que
// ya usa `dividirPorFormularios` para los anexos separados, así que no hay dos criterios
// distintos para la misma pregunta ("¿de qué tipo es este anexo?").
//
// Esto es un concepto TOTALMENTE DISTINTO de `bloqueDeAnexo()` (checklist-comercial.ts), que
// decide en qué bloque del Auditor Técnico vive el PUNTO del checklist — ese sigue siendo
// SIEMPRE 'ADMINISTRATIVO' por decisión explícita del usuario (revertida el mismo día que se
// intentó repartir), y esto no lo toca ni lo reabre. `sin_clasificar` no crea caja: el archivo
// queda en "Sin clasificar" dentro de Documentos Propios, igual que cualquier otro autogenerado
// hoy (COSTEO_, etc.) — nunca se adivina una categoría que el propio clasificador no encontró.
export const CAJA_DOCUMENTOS_PROPIOS_POR_CATEGORIA: Record<CategoriaAnexo, string | null> = {
  administrativo: 'Anexos Administrativos',
  tecnico: 'Anexos Técnicos',
  economico: 'Anexos Económicos',
  sin_clasificar: null,
};

// Dos anexos del mismo documento rara vez comparten título exacto, pero un título repetido (o dos
// que se limpian al mismo nombre, ej. "ANEXO N°1" y "ANEXO N°1 (continuación)" truncados por
// maxLargo) no puede pisarse en R2/documentos_cache — cada nombre devuelto queda único agregando
// un sufijo numérico a partir del segundo choque.
function nombreConDesempate(base: string, usados: Set<string>): string {
  let candidato = base;
  let n = 2;
  while (usados.has(candidato)) {
    candidato = `${base}_${n}`;
    n += 1;
  }
  usados.add(candidato);
  return candidato;
}
