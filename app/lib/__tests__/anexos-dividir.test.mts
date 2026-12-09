// Regresión de la división de anexos por formulario (5-ago-2026). Correr con:
//   npx tsx --test app/lib/__tests__/anexos-dividir.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarParaIds, verificarXmlBienFormado, eliminarRespaldoVmlDuplicado, abrirDocx } from '../anexos-docx';
import { dividirPorFormularios, detectarFormularios, clasificarAnexo, nombreArchivoDesdeTitulo, nombresDeArchivoDesdeTitulos } from '../anexos-dividir';
import { puntajeCoincidencia } from '../anexos-match';
import JSZip from 'jszip';

const NS = '<w:document xmlns:w="urn:w" xmlns:w14="urn:w14" xmlns:mc="urn:mc"><w:body>';
const FIN = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>';
const p = (texto: string) => `<w:p><w:r><w:t xml:space="preserve">${texto}</w:t></w:r></w:p>`;

async function bufferDe(xml: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="urn:ct"/>');
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'nodebuffer' });
}

// BUG REAL (1227338-6-LE26, "FIRMA REPRESENTANTE LEGAL" en un cuadro de texto flotante): un
// párrafo ancla trae un cuadro de texto (<w:drawing>…<w:txbxContent>) con SUS PROPIOS párrafos
// adentro — listarBloquesCrudos los cuenta como bloques sueltos (a propósito, para no desalinear
// la numeración de índices que comparte con anexos-rellenar.ts — ver el comentario de
// finDeTabla), pero el cierre real del cuadro (`</w:txbxContent>` y lo que venga después del
// ÚLTIMO párrafo interno, en el MISMO <w:p> ancla) caía en el hueco entre un bloque y el
// siguiente y se perdía sin más. El fragmento dividido quedaba con un tag sin cerrar.
test('dividirPorFormularios: un cuadro de texto con párrafos internos no pierde su cierre (regresión 1227338-6-LE26)', async () => {
  const cuadroDeTexto = '<w:p><w:pPr/><w:r><w:drawing><w:txbxContent>'
    + p('FIRMA REPRESENTANTE LEGAL:') + p('RUT:')
    + '</w:txbxContent></w:drawing></w:r>' + p('texto normal después del cuadro, mismo párrafo ancla').replace(/^<w:p>|<\/w:p>$/g, '') + '</w:p>';

  const xml = NS
    + p('ANEXO N°1: IDENTIFICACIÓN')
    + p('Nombre del proponente')
    + p('ANEXO N°2: DECLARACIÓN')
    + cuadroDeTexto
    + p('Último párrafo del formulario 2, después del cuadro')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const buffer = await bufferDe(norm);

  const formularios = await dividirPorFormularios(buffer, norm);
  assert.equal(formularios.length, 2, 'deben salir los 2 formularios');

  for (const f of formularios) {
    const { xml: fxml } = await abrirDocx(f.buffer);
    const abre = (fxml.match(/<w:txbxContent\b/g) || []).length;
    const cierra = (fxml.match(/<\/w:txbxContent>/g) || []).length;
    assert.equal(abre, cierra, `"${f.nombreSufijo}": txbxContent desbalanceado (${abre} abre / ${cierra} cierra)`);
    const chequeo = verificarXmlBienFormado(fxml);
    assert.equal(chequeo.valido, true, `"${f.nombreSufijo}" quedó mal formado: ${chequeo.error}`);
  }
  // Y el texto que vino DESPUÉS del cuadro, en el mismo párrafo ancla, sigue ahí — no solo el
  // tag de cierre, el contenido real también sobrevive.
  const { xml: xmlN2 } = await abrirDocx(formularios[1].buffer);
  assert.match(xmlN2, /texto normal después del cuadro/);
});

// BUG REAL (4777-24-LE26): un cuadro de texto flotante gigante envuelve casi todo el formulario y
// trae, como su PRIMER párrafo interno, el título "ANEXO N°2" — el mismo patrón que
// detectarFormularios usa para marcar el INICIO de un formulario nuevo. El bloque que abre ese
// cuadro (el <w:p> ancla) queda ordinalmente ANTES del título (es un párrafo interno más, contado
// aparte), así que si se usa igual como borde, dividirPorFormularios lo excluye del fragmento por
// rango de ordinales — pero el bloque que se lleva el CIERRE del cuadro sí entra, dejando un
// "</w:txbxContent>" sin su apertura. Un título real nunca debería vivir dentro de un cuadro de
// texto sin cerrar: se ignora como borde de formulario y, al quedar un solo título real, no se
// divide — un solo archivo, nunca corrupto.
test('dividirPorFormularios: un título dentro de un cuadro de texto flotante no se usa como borde (regresión 4777-24-LE26)', async () => {
  // El párrafo vacío ANTES del título es el caso real (4777-24-LE26): el <w:p> ancla se funde con
  // el PRIMER párrafo interno del cuadro (indexOf toma su </w:p>, no el del ancla) — recién el
  // SEGUNDO párrafo interno (el del título) arranca con el cuadro ya "abierto" para el contador de
  // profundidad. Sin este párrafo vacío el título quedaría fundido con el ancla, que sí abre el
  // cuadro dentro de su propio bloque — un falso negativo que no prueba nada.
  const cuadroConTituloDentro = '<w:p><w:pPr/><w:r><w:drawing><w:txbxContent>'
    + p('')
    + p('ANEXO N°2: DECLARACIÓN')
    + p('contenido dentro del cuadro')
    + '</w:txbxContent></w:drawing></w:r>' + p('texto normal después del cuadro, mismo párrafo ancla').replace(/^<w:p>|<\/w:p>$/g, '') + '</w:p>';

  const xml = NS
    + p('ANEXO N°1: IDENTIFICACIÓN')
    + p('Nombre del proponente')
    + cuadroConTituloDentro
    + p('Último párrafo, fuera del cuadro')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);

  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 1, 'el título dentro del cuadro no cuenta como borde — solo queda el real');
  assert.equal(formularios[0].titulo, 'ANEXO N°1: IDENTIFICACIÓN');

  const buffer = await bufferDe(norm);
  const divididos = await dividirPorFormularios(buffer, norm);
  assert.equal(divididos.length, 0, 'con menos de 2 encabezados no se divide — un solo archivo, nunca corrupto');
});

// Cuadro de texto duplicado (DrawingML + respaldo VML) vía mc:AlternateContent — Word escribe
// SIEMPRE las dos versiones del mismo cuadro; solo la primera (mc:Choice) es la que cualquier
// Word real usa. Sin quitar el respaldo, la vista previa mostraba el bloque de firma DOS VECES.
test('eliminarRespaldoVmlDuplicado: se queda con la copia moderna (mc:Choice), tira el respaldo VML (mc:Fallback)', () => {
  const xml = '<mc:AlternateContent><mc:Choice Requires="wps">'
    + '<w:drawing><w:txbxContent>' + p('FIRMA REPRESENTANTE LEGAL:') + '</w:txbxContent></w:drawing>'
    + '</mc:Choice><mc:Fallback>'
    + '<w:pict><v:textbox><w:txbxContent>' + p('FIRMA REPRESENTANTE LEGAL:') + '</w:txbxContent></v:textbox></w:pict>'
    + '</mc:Fallback></mc:AlternateContent>';
  const limpio = eliminarRespaldoVmlDuplicado(xml);
  assert.equal((limpio.match(/FIRMA REPRESENTANTE LEGAL/g) || []).length, 1, 'debe quedar UNA sola copia del texto');
  assert.ok(!limpio.includes('mc:Fallback'), 'el respaldo VML no puede sobrevivir');
  assert.ok(limpio.includes('<w:drawing>'), 'la copia moderna (DrawingML) sí se conserva');
});

// Separación en archivos independientes por título (13-ago-2026): el nombre debe salir del
// TÍTULO real (no solo el número), y cada fragmento debe quedar clasificado por categoría.
test('clasificarAnexo: reconoce administrativo/técnico/económico por palabras clave del título + cuerpo', () => {
  assert.equal(
    clasificarAnexo('ANEXO N°1: DECLARACIÓN JURADA SIMPLE', 'Yo, representante legal, declaro bajo juramento que no tengo inhabilidad para contratar'),
    'administrativo',
  );
  assert.equal(
    clasificarAnexo('ANEXO N°2: ESPECIFICACIONES TÉCNICAS', 'El equipo de trabajo y el cronograma de la propuesta técnica se detallan a continuación'),
    'tecnico',
  );
  assert.equal(
    clasificarAnexo('ANEXO N°3: OFERTA ECONÓMICA', 'Cuadro de precios unitarios, valor total e IVA incluido'),
    'economico',
  );
});

test('clasificarAnexo: sin señal clara (0 coincidencias o empate) no adivina, queda sin_clasificar', () => {
  assert.equal(clasificarAnexo('ANEXO N°4', 'texto sin ninguna palabra clave reconocible'), 'sin_clasificar');
});

// BUG REAL evitado en esta implementación: limpiar el título a un nombre de archivo no puede
// convertir el guion de un sufijo tipo "N°1-A" en "_", porque anexos-match.ts (repartirArchivosGenerados)
// usa ESE guion literal para reconocer el mismo número+letra al repartir cada archivo dividido a
// su punto del checklist del Auditor Técnico — con "_" en vez de "-", el matching de letra se
// pierde en silencio y el archivo cae en el ítem genérico en vez del suyo.
test('nombreArchivoDesdeTitulo: conserva el guion del sufijo de letra ("1-A") para que anexos-match.ts lo siga reconociendo', () => {
  const nombre = nombreArchivoDesdeTitulo('ANEXO Nº 1-A: IDENTIFICACIÓN DEL OFERENTE');
  assert.match(nombre, /1-A/, `debe conservar "1-A" literal, salió: ${nombre}`);
  // Y ese nombre sigue matcheando contra el título del checklist con el mismo número+letra —
  // la prueba de fondo es que repartirArchivosGenerados no lo mande al ítem equivocado.
  assert.ok(puntajeCoincidencia('Anexo N°1-A - Identificación del Oferente', nombre) >= 100, 'debe matchear por número con letra, no solo por número');
});

// BUG REAL (7-sep-2026, pedido explícito del usuario): el nombre completo (hasta 80 caracteres)
// no cabe en el límite de 50 caracteres de Mercado Público al subir el archivo — se recorta a la
// mitad y queda ilegible. Ahora: tipo + número + hasta 4 palabras clave, nunca la categoría (esa
// ya se ve en la caja donde queda el archivo — repetirla era redundante, regresión 1063538-204-LE26).
test('nombreArchivoDesdeTitulo: nombre CORTO — tipo + número + pocas palabras clave, bajo 50 caracteres', () => {
  const nombre = nombreArchivoDesdeTitulo('ANEXO N°3: OFERTA ECONÓMICA');
  assert.equal(nombre, 'Anexo 3 - Oferta Económica');
  assert.ok(nombre.length <= 45, `debe quedar corto (con ".docx" bajo 50): "${nombre}" mide ${nombre.length}`);
});

// Caso real reportado por el usuario (7-sep-2026): título con la licitación entera pegada detrás
// del nombre del formulario — el nombre completo pasaba los 90 caracteres y Mercado Público lo
// cortaba a la mitad al subir.
test('nombreArchivoDesdeTitulo: título largo real de licitación queda muy por debajo del límite de 50 de Mercado Público', () => {
  const nombre = nombreArchivoDesdeTitulo(
    'FORMATO N°2-A DECLARACIÓN SIMPLE HABILIDAD PARA OFERTAR LICITACIÓN PÚBLICA ADQUISICIÓN DE GRÚA HORQUILLA',
  );
  assert.match(nombre, /^Formato 2-A/i);
  assert.ok(nombre.length + '.docx'.length <= 50, `"${nombre}.docx" debe caber en 50 caracteres, mide ${nombre.length + 5}`);
});

test('nombreArchivoDesdeTitulo: letra entre comillas ("ANEXO "A"") y categoría+letra ("FORMULARIO ADMI-1") también dan nombre corto', () => {
  assert.equal(nombreArchivoDesdeTitulo('ANEXO "A" OFERTA TÉCNICA'), 'Anexo A - Oferta Técnica');
  assert.match(nombreArchivoDesdeTitulo('FORMULARIO ADMI-1 DECLARACIÓN JURADA'), /^Formulario ADMI-1/);
});

test('dividirPorFormularios: cada fragmento sale con categoría y nombreArchivo (título limpio, sin prefijo de categoría)', async () => {
  const xml = NS
    + p('ANEXO N°1: DECLARACIÓN JURADA SIMPLE')
    + p('Yo, representante legal, declaro bajo juramento que no tengo inhabilidad para contratar con el Estado')
    + p('ANEXO N°2: OFERTA ECONÓMICA')
    + p('Cuadro de precios unitarios y valor total con IVA incluido')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const buffer = await bufferDe(norm);

  const divididos = await dividirPorFormularios(buffer, norm);
  assert.equal(divididos.length, 2);
  assert.equal(divididos[0].categoria, 'administrativo');
  assert.match(divididos[0].nombreArchivo, /^Anexo 1/);
  assert.equal(divididos[1].categoria, 'economico');
  assert.match(divididos[1].nombreArchivo, /^Anexo 2/);
});

// Regresión real 1063538-204-LE26: encabezado "pelado" (nada más que el número) con el título
// verdadero en el párrafo SIGUIENTE — antes el nombre de archivo salía genérico ("FORMULARIO_N1"),
// indistinguible de los otros 9 formularios del mismo documento.
test('dividirPorFormularios: encabezado pelado toma el título del párrafo siguiente (regresión 1063538-204-LE26)', async () => {
  const xml = NS
    + p('FORMULARIO Nº 1')
    + p('IDENTIFICACION DEL PROPONENTE')
    + p('“SERVICIO DE ARRIENDO LITOTRIPTOR NEUMÁTICO”')
    + p('Nombre completo o Razón Social')
    + p('FORMULARIO Nº 3')
    + p('OFERTA ECONÓMICA')
    + p('“SERVICIO DE ARRIENDO LITOTRIPTOR NEUMÁTICO”')
    + p('Valor unitario')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);

  const formularios = detectarFormularios(norm);
  assert.equal(formularios[0].titulo, 'FORMULARIO Nº 1 IDENTIFICACION DEL PROPONENTE');
  assert.equal(formularios[1].titulo, 'FORMULARIO Nº 3 OFERTA ECONÓMICA');

  const buffer = await bufferDe(norm);
  const divididos = await dividirPorFormularios(buffer, norm);
  assert.match(divididos[0].nombreArchivo, /^Formulario 1 - Identificacion Proponente/i);
  assert.match(divididos[1].nombreArchivo, /^Formulario 3 - Oferta Económica/i);
});

// Regresión real 1063538-204-LE26 (mismo documento, otro bug): el organismo tituló el primer
// formulario "FORMULARIO Nº 7" (sin punto) pero los siguientes "FORMULARIO N.º 8"/"N.º 9" — con
// el punto ANTES del símbolo º, no después. El regex solo aceptaba el punto en el orden símbolo→
// punto, así que detectarFormularios veía un solo encabezado (el Nº 7) y todo el resto del
// documento (8, 9, 10…) quedaba fusionado en ese mismo bloque — "Separar anexos" respondía "no
// trae más de un anexo pegado" en un archivo que en realidad traía cuatro.
test('detectarFormularios: "N.º" con el punto ANTES del símbolo º se reconoce igual que "Nº"/"N°" (regresión 1063538-204-LE26)', () => {
  const xml = NS
    + p('FORMULARIO Nº 7')
    + p('DECLARACION JURADA SIMPLE LEY Nº 20.393')
    + p('FORMULARIO N.º 8')
    + p('DECLARACIÓN JURADA DE INHABILIDAD')
    + p('FORMULARIO N.º 9')
    + p('DECLARACIÓN JURADA DE INDEPENDENCIA')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 3);
  assert.equal(formularios[0].titulo, 'FORMULARIO Nº 7 DECLARACION JURADA SIMPLE LEY Nº 20.393');
  assert.equal(formularios[1].titulo, 'FORMULARIO N.º 8 DECLARACIÓN JURADA DE INHABILIDAD');
  assert.equal(formularios[2].titulo, 'FORMULARIO N.º 9 DECLARACIÓN JURADA DE INDEPENDENCIA');
});

// Encabezado YA descriptivo ("ANEXO N°1: IDENTIFICACIÓN") no debe mirar el párrafo siguiente —
// solo los encabezados PELADOS (nada más que el número) disparan la búsqueda de subtítulo.
test('detectarFormularios: un encabezado ya descriptivo no se contamina con el párrafo siguiente', () => {
  const xml = NS
    + p('ANEXO N°1: IDENTIFICACIÓN')
    + p('Nombre del proponente')
    + p('ANEXO N°2: DECLARACIÓN')
    + p('Yo declaro')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios[0].titulo, 'ANEXO N°1: IDENTIFICACIÓN');
  assert.equal(formularios[1].titulo, 'ANEXO N°2: DECLARACIÓN');
});

// BUG REAL (13-ago-2026, caso 1211839-58-LE26, "FORMULARIOS.doc"): el conversor de producción
// (LibreOffice) fusiona el párrafo del encabezado con el del contenido siguiente SIN dejar
// ningún espacio ni salto entre medio — mismo .doc convertido con Word real sí los separa en
// párrafos distintos. La línea completa queda demasiado larga (LARGO_MAX_ENCABEZADO) y antes se
// descartaba entera: "Separar anexos" detectaba 0 formularios en un documento con 6 reales.
// Strings EXACTOS capturados del log de producción (docker compose logs, mismo caso real).
test('detectarFormularios: encabezado pegado sin espacio al contenido siguiente (regresión 1211839-58-LE26, bug de conversión LibreOffice)', async () => {
  const xml = NS
    + p('FORMULARIO N°1 - AIDENTIFICACIÓN DEL PROPONENTEPROPUESTA PÚBLICA“SERVICIO DE MOVILIZACIÓN')
    + p('FORMULARIO N°1 - BIDENTIFICACIÓN DEL PROPONENTE EN UNIÓN TEMPORAL DE PROVEEDORESPROPUESTA PÚBLICA“SERVICIO DE MOVILIZACIÓN')
    + p('FORMULARIO Nº 2OFERTA ECONÓMICAPROPUESTA PÚBLICA“SERVICIO DE MOVILIZACIÓN PARA EDUCACIÓN')
    + p('FORMULARIO N°3EXPERIENCIA DEL OFERENTE“SERVICIO DE MOVILIZACIÓN PARA EDUCACIÓN MUNICIPAL')
    + p('FORMULARIO N°4LISTADO DE VEHÍCULOS“SERVICIO DE MOVILIZACIÓN PARA EDUCACIÓN MUNICIPAL')
    + p('FORMULARIO N°5DECLARACIÓN JURADA INHABILIDADES DEL ARTÍCULO 35 QUÁTER DE LA LEY N°19.886')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);

  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 6, 'deben detectarse los 6 formularios reales, no 0');
  assert.equal(formularios[0].titulo, 'FORMULARIO N°1 - A');
  assert.equal(formularios[1].titulo, 'FORMULARIO N°1 - B');
  assert.equal(formularios[2].titulo, 'FORMULARIO Nº 2');
  assert.equal(formularios[3].titulo, 'FORMULARIO N°3');
  assert.equal(formularios[4].titulo, 'FORMULARIO N°4');
  assert.equal(formularios[5].titulo, 'FORMULARIO N°5');

  // Y la división real produce 6 fragmentos válidos (no solo la detección de encabezados).
  const buffer = await bufferDe(norm);
  const divididos = await dividirPorFormularios(buffer, norm);
  assert.equal(divididos.length, 6);
  for (const d of divididos) {
    const { xml: fxml } = await abrirDocx(d.buffer);
    assert.equal(verificarXmlBienFormado(fxml).valido, true, `"${d.nombreArchivo}" debe quedar bien formado`);
  }
});

// GUARDARRAÍL: el fallback NO debe reabrir el falso positivo original que motivó
// LARGO_MAX_ENCABEZADO — una oración larga real que MENCIONA "Formulario N°1" (con espacio o
// puntuación normal después, como cualquier prosa) nunca debe contarse como encabezado.
test('detectarFormularios: una oración larga que MENCIONA un formulario (con espacio real) sigue sin contar como encabezado', () => {
  const xml = NS
    + p('ANEXO N°1: IDENTIFICACIÓN')
    + p('Nombre del proponente')
    + p('Formulario N°1 debe presentarse junto con la boleta de garantía correspondiente al proceso licitatorio, dentro del sobre cerrado que se entrega en la oficina de partes')
    + p('ANEXO N°2: DECLARACIÓN')
    + p('Yo declaro')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 2, 'la mención suelta en prosa no debe contarse como un 3er encabezado');
  assert.equal(formularios[0].titulo, 'ANEXO N°1: IDENTIFICACIÓN');
  assert.equal(formularios[1].titulo, 'ANEXO N°2: DECLARACIÓN');
});

// Una tabla de 1 celda con varios párrafos internos (recurso visual para dibujarle un recuadro
// al título — sin esto, cualquier título metido en una tabla era invisible para el detector).
const tabla = (...parrafos: string[]) => `<w:tbl><w:tr><w:tc>${parrafos.map(p).join('')}</w:tc></w:tr></w:tbl>`;

// BUG REAL (14-ago-2026, caso 759-21-LE26): CADA título ("ANEXO Nº 1" a "ANEXO Nº 10") vivía
// dentro de su propia tabla de una celda, "pelado" (sin descripción propia) — el título real y el
// nombre de la licitación (siempre entre comillas) vienen en los párrafos SIGUIENTES, dentro de
// la MISMA tabla. Antes esto daba 0 encabezados: el documento entero quedaba sin dividir.
test('detectarFormularios: título "pelado" dentro de una tabla de 1 celda, con subtítulo en los párrafos siguientes de esa misma tabla (regresión 759-21-LE26)', () => {
  const xml = NS
    + tabla('ANEXO Nº 1', 'IDENTIFICACIÓN DEL OFERENTE', '“SERVICIO DE ARRIENDO”')
    + p('Nombre completo o Razón Social')
    + tabla('ANEXO Nº 2', 'DECLARACIÓN JURADA SIMPLE', '“SERVICIO DE ARRIENDO”')
    + p('Yo declaro')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 2);
  assert.equal(formularios[0].titulo, 'ANEXO Nº 1 IDENTIFICACIÓN DEL OFERENTE');
  assert.equal(formularios[1].titulo, 'ANEXO Nº 2 DECLARACIÓN JURADA SIMPLE');
});

// BUG REAL (14-ago-2026, caso 634-49-LR26): el documento ENTERO (los 10 formularios) vive dentro
// de UNA SOLA tabla gigante, usada como layout de página completo — no una cajita chica por
// título. El detector no debe depender de "la tabla es chica" para revisarla: la seguridad viene
// del propio regex del encabezado, no del tamaño.
test('detectarFormularios: el documento ENTERO adentro de una sola tabla grande, sin tope de tamaño (regresión 634-49-LR26)', () => {
  const filas = ['FORMULARIO N°1', 'texto del formulario 1'.repeat(5), 'FORMULARIO N°2', 'texto del formulario 2'.repeat(5), 'FORMULARIO N°3', 'texto del formulario 3'.repeat(5)];
  const xml = NS + tabla(...filas) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 3);
  assert.equal(formularios[0].titulo.startsWith('FORMULARIO N°1'), true);
  assert.equal(formularios[1].titulo.startsWith('FORMULARIO N°2'), true);
  assert.equal(formularios[2].titulo.startsWith('FORMULARIO N°3'), true);
});

// BUG REAL (14-ago-2026, caso 5827-3-LE26): una tabla de DATOS real puede traer una columna que
// repite literalmente "ANEXO N.° 9" en varias filas (a qué línea/anexo pertenece cada ítem) — cada
// aparición, sola en su celda, calza con el regex de encabezado igual que un título real. Un
// título real aparece UNA sola vez; si el mismo texto se repite dentro de una tabla, se descarta
// entero (todas sus apariciones), porque no hay forma de saber cuál, si alguna, es la real.
test('detectarFormularios: un valor de columna repetido dentro de una tabla NO se confunde con un título (regresión 5827-3-LE26)', () => {
  const xml = NS
    + tabla('ANEXO N.° 9', '26 INSUMOS FARMACÉUTICOS')
    + tabla('ANEXO N.° 9', '27 INSUMOS QUÍMICOS')
    + tabla('ANEXO N.° 9', 'NETO IVA')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 0, 'las 3 repeticiones de "ANEXO N.° 9" se descartan todas');
});

// TERCERA forma de encabezado: letra entre comillas tipográficas en vez de número (regresión
// 761391-104-LE26) — y guardarraíl del falso positivo real que motivó exigir las comillas: el
// plural "ANEXOS"/"FORMULARIOS" (título de portada genérico, sin número) NO debe calzar como si la
// "S" final fuera la letra del anexo.
test('detectarFormularios: anexos rotulados con LETRA entre comillas tipográficas (regresión 761391-104-LE26)', () => {
  const xml = NS
    + p('ANEXO “A”')
    + p('Contenido del anexo A')
    + p('ANEXO “B”')
    + p('Contenido del anexo B')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 2);
  assert.equal(formularios[0].titulo, 'ANEXO “A”');
  assert.equal(formularios[1].titulo, 'ANEXO “B”');
});

test('detectarFormularios: "ANEXOS"/"FORMULARIOS" en plural (portada genérica, sin número) no se confunde con "Anexo + letra S"', () => {
  const xml = NS
    + p('ANEXOS')
    + p('FORMULARIOS')
    + p('ANEXO Nº 1')
    + p('Contenido')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 1);
  assert.equal(formularios[0].titulo, 'ANEXO Nº 1 Contenido');
});

// CUARTA forma de encabezado (14-ago-2026, caso real 1057536-107-LE26, CESFAM Frutillar): el
// organismo rotula por CATEGORÍA + número — "FORMULARIO A-1"/"A-2"/"A-3" (Administrativos),
// "T-1".."T-6" (Técnicos), "E-1"/"E-2" (Económicos) — letra PRIMERO, guion, número, sin "N" y sin
// comillas. Documento real de 10.452 párrafos, 12 formularios así, 0 detectados antes de esto.
test('detectarFormularios: encabezados por categoría + número, "FORMULARIO A-1"/"T-1"/"E-1" sin "N" (regresión 1057536-107-LE26)', () => {
  const xml = NS
    + p('FORMULARIO A-1')
    + p('Nombre completo o Razón Social')
    + p('FORMULARIO T-1')
    + p('Especificaciones técnicas')
    + p('FORMULARIO E-1')
    + p('Oferta económica')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 3);
  assert.equal(formularios[0].titulo, 'FORMULARIO A-1 Nombre completo o Razón Social');
  assert.equal(formularios[1].titulo, 'FORMULARIO T-1 Especificaciones técnicas');
  assert.equal(formularios[2].titulo, 'FORMULARIO E-1 Oferta económica');
});

// QUINTA forma (18-ago-2026, caso real 2296-48-LE26, Municipalidad de Conchalí): la palabra es
// "FORMATO", no "FORMULARIO"/"ANEXO". Documento real de 445 párrafos, 7 formatos pegados,
// 0 detectados — "Separar anexos" no hacía absolutamente nada.
test('detectarFormularios: encabezados con la palabra "FORMATO" (regresión 2296-48-LE26)', () => {
  const xml = NS
    + p('FORMATO Nº1-A')
    + p('IDENTIFICACIÓN DEL OFERENTE')
    + p('FORMATO  Nº2')
    + p('IDENTIFICACIÓN DE SOCIOS Y ACCIONISTAS')
    + p('FORMATO Nº 3')
    + p('OFERTA ECONÓMICA')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 3);
  assert.equal(formularios[0].titulo, 'FORMATO Nº1-A IDENTIFICACIÓN DEL OFERENTE');
  assert.equal(formularios[2].titulo, 'FORMATO Nº 3 OFERTA ECONÓMICA');
  // El sufijo de letra tiene que sobrevivir al nombre de archivo (lo usa anexos-match.ts).
  assert.match(nombreArchivoDesdeTitulo(formularios[0].titulo), /^Formato 1-A/i);
});

// El plural "Formatos" aparece en la prosa real de estos mismos documentos ("las Bases
// Administrativas, Bases Técnicas, Formatos, y demás antecedentes") — no puede contar como
// encabezado, igual que ya pasa con "ANEXOS"/"FORMULARIOS".
test('detectarFormularios: "Formatos" en prosa no se confunde con un encabezado "FORMATO"', () => {
  const xml = NS
    + p('FORMATO Nº1')
    + p('Conocer y aceptar las Bases Administrativas, Bases Técnicas, Formatos, y demás antecedentes')
    + p('FORMATOS')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  assert.equal(detectarFormularios(norm).length, 1);
});

// NOVENA forma (regresión 15-sep-2026, "FORMATOS_ADMINISTRATIVOS.docx" reportado por el usuario:
// "no me deja separar los anexos"): el organismo no numera nada — cada formulario pegado abre con
// "FORMATO TIPO <descripción>", sin N°/letra/comillas de ningún tipo. Documento real: 4 formatos
// pegados, 0 detectados antes de esto (ni siquiera la octava forma alcanzaba: el cierre real es
// "NOMBRE, FIRMA DEL OFERENTE", que no empieza con "FIRMA"/"FECHA").
test('detectarFormularios: encabezados "FORMATO TIPO <descripción>" sin número (regresión FORMATOS_ADMINISTRATIVOS.docx, 15-sep-2026)', () => {
  const xml = NS
    + p('FORMATO TIPO IDENTIFICACIÓN DEL PROPONENTE')
    + p('NOMBRE COMPLETO DEL OFERENTE:')
    + p('NOMBRE, FIRMA DEL OFERENTE')
    + p('FORMATO TIPO DECLARACIÓN JURADA')
    + p('Declaro lo siguiente:')
    + p('NOMBRE, FIRMA DEL OFERENTE')
    + p('FORMATO TIPO DECLARACIÓN JURADA')
    + p('Declaro otra cosa distinta:')
    + p('NOMBRE, FIRMA DEL OFERENTE')
    + p('FORMATO TIPO DECLARACIÓN JURADA PROGRAMA DE INTEGRIDAD')
    + p('Declara que:')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 4);
  assert.equal(formularios[0].titulo, 'FORMATO TIPO IDENTIFICACIÓN DEL PROPONENTE');
  assert.equal(formularios[3].titulo, 'FORMATO TIPO DECLARACIÓN JURADA PROGRAMA DE INTEGRIDAD');
  // Sin número, el nombre de archivo se arma con la palabra "Tipo" como id — nunca el recorte
  // genérico con guiones bajos.
  assert.match(nombreArchivoDesdeTitulo(formularios[0].titulo), /^Formato Tipo/);
});

// Guardarraíl del regex sin flag 'i' (ver RE_FORMATO_TIPO): una oración de prosa real que MENCIONA
// "formato tipo" en minúsculas, dentro de una frase más larga, no puede abrir un fragmento nuevo.
test('detectarFormularios: "formato tipo" mencionado en minúsculas dentro de una oración no es un encabezado', () => {
  const xml = NS
    + p('ANEXO N°1')
    + p('Debe presentarse conforme al formato tipo que se adjunta en las bases administrativas')
    + p('ANEXO N°2')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  assert.equal(detectarFormularios(norm).length, 2);
});

// BUG REAL (18-ago-2026, 2296-48-LE26): ese organismo pone el TÍTULO del formulario entre
// comillas tipográficas, y la regla "una línea entre comillas es el nombre de la licitación,
// corta ahí" dejaba los anexos con nombre pelado ("FORMATO_Nº1-B"). Lo repetido (el nombre de la
// licitación, una vez por formulario) sigue cortando; lo que aparece UNA sola vez es el título.
test('detectarFormularios: un título entre comillas que aparece una sola vez SÍ sirve de subtítulo (regresión 2296-48-LE26)', () => {
  const xml = NS
    + p('FORMATO Nº1-B')
    + p('“IDENTIFICACIÓN DEL OFERENTE”')
    + p('(SÓLO PARA UNIÓN TEMPORAL DE PROVEEDORES)')
    + p('“ADQUISICIÓN DE COMPUTADORES”')
    + p('FORMATO Nº2')
    + p('“IDENTIFICACIÓN DE SOCIOS”')
    + p('“ADQUISICIÓN DE COMPUTADORES”')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 2);
  // El título entrecomillado único entra (sin sus comillas); el nombre de licitación repetido no.
  assert.equal(formularios[0].titulo, 'FORMATO Nº1-B IDENTIFICACIÓN DEL OFERENTE (SÓLO PARA UNIÓN TEMPORAL DE PROVEEDORES)');
  assert.equal(formularios[1].titulo, 'FORMATO Nº2 IDENTIFICACIÓN DE SOCIOS');
});

// SÉPTIMA forma (31-ago-2026, caso real 2585-87-LE26, reportado por el usuario: "no me deja
// separar, eso no me debe trancar las cosas"): ninguno de los títulos dice "FORMULARIO/ANEXO/
// FORMATO" — se rotulan por su función. El organismo sí repite, idéntico, el nombre de la
// propuesta entre comillas justo debajo de cada título; esa repetición ya la usaba
// clavesEntreComillasRepetidas para LIMPIAR subtítulos — acá se reutiliza para ENCONTRAR el título
// mirando hacia atrás desde cada repetición.
test('detectarFormularios: títulos sin "FORMULARIO/ANEXO/FORMATO", detectados por el nombre de la propuesta repetido (regresión 2585-87-LE26)', () => {
  const xml = NS
    + p('CARTA DE GARANTÍA TÉCNICA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + p('Por medio del presente documento…')
    + p('FIRMA DEL OFERENTE O REPRESENTANTE LEGAL')
    + p('DESCRIPCIÓN TECNICA DE LOS PRODUCTOS')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + p('……………………………………………………')
    + p('FIRMA DEL OFERENTE O REPRESENTANTE LEGAL')
    + p('ANEXO Nº6')
    + p('OFERTA ECONÓMICA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 3);
  assert.equal(formularios[0].titulo, 'CARTA DE GARANTÍA TÉCNICA');
  assert.equal(formularios[1].titulo, 'DESCRIPCIÓN TECNICA DE LOS PRODUCTOS');
  // "ANEXO Nº6" ya lo encuentra la forma normal (RE_ENCABEZADO_FORMULARIO) — la séptima forma no
  // debe agregarlo una segunda vez ni partir "OFERTA ECONÓMICA" aparte.
  assert.equal(formularios[2].titulo, 'ANEXO Nº6 OFERTA ECONÓMICA');
});

// El rótulo de campo que casi siempre antecede al nombre repetido no es el título — sin saltarlo,
// cada anexo se habría nombrado "NOMBRE PROPUESTA" en vez de su título real.
test('detectarFormularios: "NOMBRE PROPUESTA"/"NOMBRE DE LA PROPUESTA" se saltan, no son el título (regresión 2585-87-LE26)', () => {
  const xml = NS
    + p('DECLARACIÓN JURADA SIMPLE SOBRE INCOMPATIBLIDADES PARA CONTRATAR')
    + p('NOMBRE PROPUESTA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + p('Declara(n) bajo juramento que…')
    + p('CARTA DE GARANTÍA TÉCNICA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 2);
  assert.equal(formularios[0].titulo, 'DECLARACIÓN JURADA SIMPLE SOBRE INCOMPATIBLIDADES PARA CONTRATAR');
});

// Si el nombre entre comillas NO se repite (aparece una sola vez), no es la señal de "nombre de la
// propuesta" — no debe inventar una sección donde no hay ninguna repetición real que lo respalde.
test('detectarFormularios: un nombre entre comillas que NO se repite no dispara la séptima forma', () => {
  const xml = NS
    + p('ALGO EN MAYÚSCULAS')
    + p('“UN NOMBRE CUALQUIERA QUE APARECE UNA SOLA VEZ”')
    + p('Texto normal de una sola sección, sin nada más pegado.')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  assert.equal(detectarFormularios(norm).length, 0);
});

// BUG REAL (31-ago-2026, caso real 2585-87-LE26, reportado por el usuario: "solo me da 4
// documentos"): el ancla del PRIMER anexo (el nombre de la propuesta repetido) vive DENTRO de la
// tablita de encabezado del formulario, no en párrafos sueltos — y la séptima forma solo miraba
// párrafos. Sin ancla no había título, y ese anexo entero quedaba fusionado dentro del primero
// que sí se detectaba.
test('detectarFormularios: la séptima forma también ve el nombre repetido cuando está dentro de una tabla (regresión 2585-87-LE26)', () => {
  const celda = (texto: string) => `<w:tc>${p(texto)}</w:tc>`;
  const tablaEncabezado = '<w:tbl><w:tr>' + celda('NOMBRE PROPUESTA')
    + celda('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”') + '</w:tr></w:tbl>';
  const xml = NS
    + p('DECLARACIÓN JURADA SIMPLE SOBRE INCOMPATIBLIDADES PARA CONTRATAR')
    + tablaEncabezado
    + p('Declara(n) bajo juramento que…')
    + p('CARTA DE GARANTÍA TÉCNICA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + p('Por medio del presente documento…')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 2);
  assert.equal(formularios[0].titulo, 'DECLARACIÓN JURADA SIMPLE SOBRE INCOMPATIBLIDADES PARA CONTRATAR');
  assert.equal(formularios[1].titulo, 'CARTA DE GARANTÍA TÉCNICA');
});

// Con la tabla adentro de `lineas`, el ancla de "ANEXO Nº6" queda varios ordinales más abajo de su
// propio título, así que el filtro por distancia ya no alcanza: sin el chequeo de "entre el
// encabezado ya detectado y este título solo hay párrafos vacíos", el subtítulo "OFERTA ECONÓMICA"
// abría un fragmento propio y partía ese anexo en dos.
test('detectarFormularios: el subtítulo de un encabezado ya detectado no abre un fragmento aparte (2585-87-LE26)', () => {
  const celda = (texto: string) => `<w:tc>${p(texto)}</w:tc>`;
  const xml = NS
    + p('CARTA DE GARANTÍA TÉCNICA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + p('Por medio del presente documento…')
    + p('ANEXO Nº6')
    + p('')
    + p('OFERTA ECONÓMICA')
    + ('<w:tbl><w:tr>' + celda('NOMBRE DE LA PROPUESTA')
      + celda('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”') + '</w:tr></w:tbl>')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 2);
  assert.equal(formularios[1].titulo, 'ANEXO Nº6 OFERTA ECONÓMICA');
});

// OCTAVA forma (31-ago-2026, mismo caso 2585-87-LE26): "PROGRAMA DE INTEGRIDAD" no se llama
// FORMULARIO/ANEXO/FORMATO y ADEMÁS no trae debajo el nombre de la propuesta repetido, así que
// ninguna de las siete formas anteriores lo veía. Lo único que lo delimita es que la sección
// anterior CIERRA con su línea de firma y él abre justo después, en mayúsculas y solo en su párrafo.
test('detectarFormularios: un título en mayúsculas justo después de la firma que cierra la sección anterior (regresión 2585-87-LE26)', () => {
  const xml = NS
    + p('CARTA DE GARANTÍA TÉCNICA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + p('Por medio del presente documento…')
    + p('FIRMA DEL OFERENTE')
    + p('')
    + p('PROGRAMA DE INTEGRIDAD')
    + p('Yo, &lt;nombre de representante legal&gt;, cédula de identidad N° …')
    + p('DESCRIPCIÓN TECNICA DE LOS PRODUCTOS')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 3);
  assert.equal(formularios[1].titulo, 'PROGRAMA DE INTEGRIDAD');
});

// Guardarraíl de la octava forma: si después de la firma viene contenido real antes de la línea en
// mayúsculas, esa línea NO abre sección (es un rótulo interno del mismo anexo, no un título).
test('detectarFormularios: una línea en mayúsculas que no viene pegada al cierre de la sección anterior no abre nada', () => {
  const xml = NS
    + p('CARTA DE GARANTÍA TÉCNICA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + p('FIRMA DEL OFERENTE')
    + p('Nota: lo que sigue es parte del mismo anexo.')
    + p('OBSERVACIONES DEL OFERENTE')
    + p('Texto de la misma sección.')
    + p('DESCRIPCIÓN TECNICA DE LOS PRODUCTOS')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.equal(formularios.length, 2);
  assert.equal(formularios[1].titulo, 'DESCRIPCIÓN TECNICA DE LOS PRODUCTOS');
});

// BUG REAL (2585-87-LE26): dividirPorFormularios arma cada fragmento solo con lo que cae entre
// indiceInicio e indiceFin — si el primer encabezado detectado no es el primer párrafo del
// documento (ej. una sección anterior sin la señal repetida, como "PROGRAMA DE INTEGRIDAD" en el
// caso real), ese contenido anterior no entraba en el rango de NINGÚN fragmento y desaparecía del
// archivo generado en silencio. Ahora se mezcla con el primer fragmento — nunca se pierde.
test('dividirPorFormularios: el contenido ANTES del primer encabezado detectado no se pierde', async () => {
  const xml = NS
    + p('PROGRAMA DE INTEGRIDAD')
    + p('Contenido que no trae ninguna señal repetida cerca.')
    + p('CARTA DE GARANTÍA TÉCNICA')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + p('Por medio del presente documento…')
    + p('DESCRIPCIÓN TECNICA DE LOS PRODUCTOS')
    + p('“ADQ. DE VEHICULOS ACUATICOS Y TODOTERRENO”')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const totalAntes = (norm.match(/<w:p\b/g) || []).length;
  const buffer = await bufferDe(norm);
  const fragmentos = await dividirPorFormularios(buffer, norm);
  assert.equal(fragmentos.length, 2);
  let totalDespues = 0;
  for (const f of fragmentos) {
    const { xml: fxml } = await abrirDocx(f.buffer);
    assert.equal(verificarXmlBienFormado(fxml).valido, true, f.titulo);
    totalDespues += (fxml.match(/<w:p\b/g) || []).length;
  }
  assert.equal(totalDespues, totalAntes, 'ningún párrafo puede desaparecer, ni el de antes del primer encabezado');
});

// ── Clasificación: los casos reales que caían en la caja genérica (auditoría 28-ago-2026) ──────
// Medido sobre 617 anexos separados de licitaciones reales: 14% quedaba "sin_clasificar". Casi
// ninguno era ambiguo — el título lo decía con todas sus letras y el machote administrativo del
// cuerpo lo empataba. Cada test de acá es un título real de esa lista.
test('clasificarAnexo: el título decide aunque el cuerpo traiga el machote administrativo', () => {
  // Cuerpo típico de CUALQUIER formulario: nombra representante legal, domicilio y declaración
  // jurada. Antes empataba con el título y ganaba nadie.
  const machote = 'Yo, representante legal, con domicilio en ..., declaro jurada y expresamente que';
  assert.equal(clasificarAnexo('ANEXO N° 2 OFERTA ECONOMICA', machote), 'economico');
  assert.equal(clasificarAnexo('ANEXO N°6: ESPECIFICACIONES TÉCNICAS', machote), 'tecnico');
  assert.equal(clasificarAnexo('ANEXO N° 1 “OFERTA ADMINISTRATIVA”', machote), 'administrativo');
  assert.equal(clasificarAnexo('ANEXO N° 2 OFERTA TÉCNICA', machote), 'tecnico');
});

test('clasificarAnexo: tolera el plural del rótulo del organismo (3141-5-LE26)', () => {
  assert.equal(clasificarAnexo('FORMULARIO N° 5 PACTOS DE INTEGRIDAD', ''), 'administrativo');
  assert.equal(clasificarAnexo('FORMULARIO N° 5 PACTO DE INTEGRIDAD', ''), 'administrativo');
});

test('clasificarAnexo: postventa y soporte del equipo son técnicos, no papeleo', () => {
  assert.equal(clasificarAnexo('ANEXO N° 10 SERVICIO POST VENTA', ''), 'tecnico');
  assert.equal(clasificarAnexo('FORMULARIO N°6 ASISTENCIA EN TERRENO', ''), 'tecnico');
  assert.equal(clasificarAnexo('FORMULARIO N°5 GARANTÍA TÉCNICA', ''), 'tecnico');
});

test('clasificarAnexo: los datos bancarios del oferente son administrativos', () => {
  assert.equal(clasificarAnexo('ANEXO N° 7 AUTORIZACIÓN PAGOS A TRAVÉS DE BANCOS', ''), 'administrativo');
  assert.equal(clasificarAnexo('Anexo Nº8: FICHA PARA TRANSFERENCIA ELECTRÓNICA.', ''), 'administrativo');
});

test('clasificarAnexo: un título que nombra DOS categorías no decide solo, cae al cuerpo', () => {
  // Cuando el título nombra las dos categorías, empata a propósito y manda el texto del
  // formulario — que es la única señal que queda para decidir.
  assert.equal(
    clasificarAnexo('ANEXO ADMINISTRATIVO Y ANEXO TÉCNICO',
      'Cronograma, plan de trabajo, metodología y personal técnico del equipo de trabajo propuesto'),
    'tecnico',
  );
});

test('clasificarAnexo: sigue sin adivinar cuando de verdad no hay señal', () => {
  assert.equal(clasificarAnexo('ANEXO N° 10', 'Complete los siguientes datos y adjunte'), 'sin_clasificar');
});

test('clasificarAnexo: la letra del organismo clasifica cuando no hay ninguna palabra clave (1057536-107-LE26)', () => {
  // Ese organismo numera A=Administrativos, T=Técnicos, E=Económicos y no repite la palabra en
  // ningún lado — antes los 12 formularios caían en la caja genérica.
  assert.equal(clasificarAnexo('FORMULARIO A-2', ''), 'administrativo');
  assert.equal(clasificarAnexo('FORMULARIO T-4', ''), 'tecnico');
  assert.equal(clasificarAnexo('FORMULARIO E-1', ''), 'economico');
  // Es la ÚLTIMA red: si el título dice la categoría, manda el título aunque la letra diga otra.
  assert.equal(clasificarAnexo('FORMULARIO A-3 OFERTA ECONÓMICA', ''), 'economico');
});

// DÉCIMA forma + título de varias líneas (27-oct-2026, caso real 4022-19-LE26, Municipalidad de
// Putre: "me recorta mal los anexos"). Títulos con número sin "N°" ("ANEXO ADMINISTRATIVO 1",
// "ANEXO  5") y un membrete «LICITACIÓN PÚBLICA» + nombre entre comillas repetido bajo cada uno.
// Antes se cortaba en «LICITACIÓN PÚBLICA» (8 trozos en vez de 5): el título real de cada anexo
// quedaba al final del anterior y los archivos salían «LICITACIÓN_PÚBLICA_N».
const anexoPutre = (titulo: string, subtitulo: string, cuerpo: string) =>
  p(titulo) + p(subtitulo) + p('LICITACIÓN PÚBLICA') + p('“ADQ. MATERIALES CONSERV.FOTOVOLTAICO”')
  + p(cuerpo) + p('Firma del Proponente, Representante Legal o Apoderado') + p('Fecha');

test('detectarFormularios: "ANEXO ADMINISTRATIVO 1"/"ANEXO  5" sin N° cortan en su título, no en el membrete repetido (regresión 4022-19-LE26)', () => {
  const xml = NS
    + anexoPutre('ANEXO ADMINISTRATIVO 1', 'DECLARACIÓN JURADA DE IDENTIFICACIÓN DEL PROPONENTE', 'Nombre o Razón Social')
    + anexoPutre('ANEXO ADMINISTRATIVO 2', 'DECLARACIÓN JURADA SIMPLE DE NO ESTAR INHABILITADO', 'En … a … días del mes de …')
    + anexoPutre('ANEXO TÉCNICO 3', 'OFERTA TÉCNICA', 'PRODUCTO')
    + anexoPutre('ANEXO CONÓMICO 4', 'OFERTA ECONÓMICA', 'Precio Total')
    + anexoPutre('ANEXO  5', 'PROGRAMA DE INTEGRIDAD', 'Se debe marcar con “X”')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.deepEqual(formularios.map(f => f.titulo), [
    'ANEXO ADMINISTRATIVO 1 DECLARACIÓN JURADA DE IDENTIFICACIÓN DEL PROPONENTE',
    'ANEXO ADMINISTRATIVO 2 DECLARACIÓN JURADA SIMPLE DE NO ESTAR INHABILITADO',
    'ANEXO TÉCNICO 3 OFERTA TÉCNICA',
    'ANEXO CONÓMICO 4 OFERTA ECONÓMICA',
    'ANEXO  5 PROGRAMA DE INTEGRIDAD',
  ]);
  // Cada anexo ocupa exactamente sus 7 párrafos: empieza en su título y termina en su «Fecha».
  assert.deepEqual(formularios.map(f => [f.indiceInicio, f.indiceFin]), [[0, 6], [7, 13], [14, 20], [21, 27], [28, 34]]);
  assert.equal(nombreArchivoDesdeTitulo(formularios[2].titulo), 'Anexo 3 - Oferta Técnica');
});

test('detectarFormularios: la séptima forma sube por TODO el título de varias líneas, no se queda en la de más abajo (regresión 4022-19-LE26)', () => {
  const xml = NS
    + p('DECLARACIÓN JURADA DE IDENTIFICACIÓN') + p('LICITACIÓN PÚBLICA') + p('“ADQ. MATERIALES”')
    + p('Contenido del primero.') + p('Firma del Proponente')
    + p('OFERTA TÉCNICA') + p('LICITACIÓN PÚBLICA') + p('“ADQ. MATERIALES”')
    + p('Contenido del segundo.')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.deepEqual(formularios.map(f => f.titulo), ['DECLARACIÓN JURADA DE IDENTIFICACIÓN', 'OFERTA TÉCNICA']);
  assert.equal(formularios[1].indiceInicio, 5);
});

test('detectarFormularios: "Anexo 1" dentro de una tabla de documentos requeridos NO corta (décima forma solo en párrafos)', () => {
  const celda = (t: string) => `<w:tc>${p(t)}</w:tc>`;
  const xml = NS
    + p('ANEXO N°1') + p('Documentos que debe adjuntar:')
    + `<w:tbl><w:tr>${celda('Anexo 1')}${celda('Identificación')}</w:tr><w:tr>${celda('Anexo 2')}${celda('Declaración')}</w:tr></w:tbl>`
    + p('ANEXO N°2') + p('Texto')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  assert.equal(detectarFormularios(norm).length, 2);
});

test('dividirPorFormularios: sin hoja en blanco por el salto de página ni el relleno entre anexos, pero deja el hueco de la fecha (regresión 4022-19-LE26)', async () => {
  const salto = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const vacio = '<w:p><w:pPr/></w:p>';
  const xml = NS
    + p('ANEXO N°1') + p('Fecha') + vacio + vacio + vacio + vacio + vacio + salto
    + '<w:p><w:r><w:br w:type="page"/><w:t>ANEXO N°2</w:t></w:r></w:p>' + p('Texto del anexo 2')
    + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' + p('Fin del anexo 2')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const divididos = await dividirPorFormularios(await bufferDe(norm), norm);
  assert.equal(divididos.length, 2);
  const [uno, dos] = await Promise.all(divididos.map(async d => (await abrirDocx(d.buffer)).xml));
  assert.equal((uno.match(/w:type="page"/g) || []).length, 0, 'sin salto al final del anexo 1');
  assert.equal((uno.match(/<w:p\b/g) || []).length, 4, 'título + Fecha + 2 vacíos para escribir la fecha');
  assert.equal((dos.match(/w:type="page"/g) || []).length, 1, 'el salto del medio del anexo 2 se respeta');
});

test('detectarFormularios: la segunda línea de la firma del anexo anterior no entra al título del siguiente (regresión 2661-45-LR26)', () => {
  const xml = NS
    + p('A N E X O Nº1') + p('IDENTIFICACIÓN DEL OFERENTE') + p('“ADQUISICIÓN CAMIÓN MULTIPROPÓSITO”')
    // Como en el Word real: la firma va en una celda de tabla, partida en dos párrafos.
    + p('R.U.T.') + p('')
    + `<w:tbl><w:tr><w:tc>${p('FIRMA DEL OFERENTE O REPRESENTANTE')}${p('LEGAL')}</w:tc></w:tr></w:tbl>`
    + p('') + p('')
    + p('A N E X O Nº2') + p('DECLARACIÓN JURADA SIMPLE') + p('“ADQUISICIÓN CAMIÓN MULTIPROPÓSITO”')
    + p('Yo, ________ declaro…')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const formularios = detectarFormularios(norm);
  assert.deepEqual(formularios.map(f => f.titulo), ['ANEXO Nº1 IDENTIFICACIÓN DEL OFERENTE', 'ANEXO Nº2 DECLARACIÓN JURADA SIMPLE']);
  assert.equal(formularios[1].indiceInicio, 9);
  assert.equal(nombreArchivoDesdeTitulo(formularios[1].titulo), 'Anexo 2 - Declaración Jurada Simple');
});

test('dividirPorFormularios: la tabla-membrete con el título del anexo siguiente no queda también al final del anterior (regresión anexos Los Vilos)', async () => {
  // Como en el Word real: el título va en una tabla cuyo primer párrafo está vacío.
  const membrete = (n: string, t: string) => `<w:tbl><w:tr><w:tc>${p('')}${p(`ANEXO N°${n}`)}${p(t)}</w:tc></w:tr></w:tbl>`;
  const xml = NS
    + membrete('1', 'IDENTIFICACIÓN DEL OFERENTE') + p('NOMBRE COMPLETO, RUT Y FIRMA REPRESENTANTE LEGAL') + p('Los Vilos, ____ de ____ 2026.')
    + membrete('2', 'DECLARACIÓN SIMPLE DE HABILIDAD') + p('Por medio de la presente yo ____') + p('Los Vilos, ____ de ____ 2026.')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const divididos = await dividirPorFormularios(await bufferDe(norm), norm);
  assert.equal(divididos.length, 2);
  const [uno, dos] = await Promise.all(divididos.map(async d => (await abrirDocx(d.buffer)).xml));
  assert.ok(!uno.includes('ANEXO N°2'), 'el anexo 1 no termina con el título del 2');
  assert.ok(dos.includes('ANEXO N°2') && !dos.includes('ANEXO N°1'));
});

test('clasificarAnexo: frase clave con artículo tras «de» («DE LAS CONDICIONES… DE LAS BASES») decide por el título (regresión 3712-74-LP26)', () => {
  assert.equal(clasificarAnexo('ANEXO N°3 ACEPTACIÓN DE LAS CONDICIONES DE LA PROPUESTA Y DE LAS BASES ADMINISTRATIVAS',
    'Haber considerado en la Oferta Económica todos los gastos directos e indirectos, valor total'), 'administrativo');
});

test('dividirPorFormularios: el mismo título escrito dos veces seguidas es un solo anexo, y el subtítulo en una tabla con estilo de título lo clasifica (regresión 2827-102-LE26)', async () => {
  const conEstilo = (t: string) => `<w:p><w:pPr><w:pStyle w:val="Ttulo1"/></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
  const xml = NS
    + p('ANEXO N° 1') + p('DECLARACIÓN JURADA SIMPLE') + p('Nombre y Firma del Proponente')
    // Como en el Word real: el subtítulo va en una tabla-recuadro con estilo «Título 1».
    + p('ANEXO N° 3') + p('') + `<w:tbl><w:tr><w:tc>${conEstilo('')}${conEstilo('FORMULARIO PROPUESTA ECONÓMICA')}</w:tc></w:tr></w:tbl>`
    + p('II.-IDENTIFICACION DEL PROPONENTE:') + p('3.-NOMBRE DEL REPRESENTANTE LEGAL:') + p('PLAZO DE ENTREGA……')
    + p('Nombre y Firma del Proponente')
    // «ANEXO N.º 4» dos veces, solo vacíos entre medio.
    + p('ANEXO N.º 4') + p('') + p('') + p('ANEXO N.º 4') + p('REPRESENTANTE LEGAL')
    + `<w:tbl><w:tr><w:tc>${p('Detalle')}</w:tc><w:tc>${p('Valor')}</w:tc></w:tr>`
    + `<w:tr><w:tc>${p('')}</w:tc><w:tc>${p('Valor total')}</w:tc></w:tr><w:tr><w:tc>${p('')}</w:tc><w:tc>${p('Con Iva')}</w:tc></w:tr></w:tbl>`
    + p('Nombre y Firma del Proponente')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const divididos = await dividirPorFormularios(await bufferDe(norm), norm);
  assert.deepEqual(divididos.map(d => [d.titulo, d.categoria]), [
    ['ANEXO N° 1 DECLARACIÓN JURADA SIMPLE', 'administrativo'],
    ['ANEXO N° 3 FORMULARIO PROPUESTA ECONÓMICA', 'economico'],
    ['ANEXO N.º 4', 'economico'],
  ]);
  const cuatro = (await abrirDocx(divididos[2].buffer)).xml;
  assert.equal((cuatro.match(/ANEXO N\.º 4/g) || []).length, 2, 'el anexo 4 lleva sus dos títulos y su tabla');
});

test('detectarFormularios: el mismo número con contenido entre medio sigue siendo dos anexos', () => {
  const xml = NS + p('ANEXO N°2') + p('Declaro conocer las bases') + p('ANEXO N°2') + p('Declaro no tener deudas') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  assert.equal(detectarFormularios(norm).length, 2);
});

// BUG REAL (2483-265-LE26, ANEXOS_1.DOC de Quilicura): cada anexo cierra con «FIRMA…» y, justo debajo, la línea
// de lugar y fecha «QUILICURA……… DE……… DEL 2026.». La octava forma (título tras un cierre) la tomaba por el
// título del anexo siguiente: salían 5 archivos «QUILICURA_DE_DEL_2026» con una sola línea y los anexos reales
// perdían su fecha. Una línea con relleno de puntos o rayas nunca es un título.
test('detectarFormularios: la línea de lugar y fecha con puntos tras la firma no es un título (2483-265-LE26)', () => {
  const cierre = p('________________________') + p('FIRMA OFERENTE Y/O REPRESENTANTE LEGAL EMPRESA') + p('QUILICURA……………….. DE………………………..DEL 2026.');
  const xml = NS
    + p('ANEXO Nº 1') + p('IDENTIFICACIÓN DEL OFERENTE') + p('RUT :') + cierre
    + p('ANEXO N° 2') + p('PROPUESTA TÉCNICA') + p('OFERENTE') + cierre
    + p('ANEXO Nº 3') + p('OFERTA ECONÓMICA') + p('NOMBRE:') + cierre
    + FIN;
  const f = detectarFormularios(normalizarParaIds(xml).xml);
  assert.equal(f.length, 3, f.map(x => x.titulo).join(' | '));
  assert.ok(f.every(x => /^ANEXO/.test(x.titulo)), f.map(x => x.titulo).join(' | '));
});

test('nombres al separar: letra pegada al número («Nº1A») y un mismo formulario por producto (1057922-28-LP26)', () => {
  const nombres = nombresDeArchivoDesdeTitulos([
    'FORMULARIO Nº1A',
    'FORMULARIO Nº1B',
    'FORMULARIO N°2 ESPECIFICACIONES TÉCNICAS CAMILLA DE TRANSPORTE',
    'FORMULARIO N°2 ESPECIFICACIONES TÉCNICAS SET OTO-OFTALMOSCOPIOS',
    'FORMULARIO N°2 ESPECIFICACIONES TÉCNICAS SET REFRIGERADORES CLÍNICOS',
    'ANEXO N°1 DECLARACIÓN JURADA SIMPLE COMPLEMENTARIA SOBRE INHABILIDADES',
  ]);
  assert.deepEqual(nombres, [
    'Formulario 1-A',
    'Formulario 1-B',
    'Formulario 2 - Camilla Transporte',
    'Formulario 2 - Set Oto-oftalmoscopios',
    'Formulario 2 - Set Refrigeradores Clínicos',
    'Anexo 1 - Declaración Jurada Simple',
  ]);
  // Una palabra cualquiera después del número no es letra de sufijo.
  assert.equal(nombreArchivoDesdeTitulo('FORMULARIO N°2 ESPECIFICACIONES TÉCNICAS'), 'Formulario 2 - Especificaciones Técnicas');
});

// BUG REAL (2467-119-LE26, «Anexo N°1 Identificación del oferente»): el banner «ANEXO Nº1 / BASES
// ADMINISTRATIVAS» es un cuadro de texto en <mc:AlternateContent> con su copia en <mc:Fallback>.
// La copia se leía como un segundo formulario, el corte caía a mitad del cuadro y los dos archivos
// salían con XML mal formado (Word no los abre). /api/anexos/separar no quitaba la copia.
test('dividirPorFormularios: la copia mc:Fallback de un banner no parte el anexo ni corrompe el XML (regresión 2467-119-LE26)', async () => {
  const banner = (t1: string, t2: string) => '<w:txbxContent>' + p(t1) + p(t2) + '</w:txbxContent>';
  const ancla = '<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>' + banner('ANEXO Nº1', 'BASES ADMINISTRATIVAS')
    + '</w:drawing></mc:Choice><mc:Fallback><w:pict>' + banner('ANEXO Nº1', 'BASES ADMINISTRATIVAS')
    + '</w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>';
  const xml = NS + ancla + p('FORMULARIO IDENTIFICACIÓN DEL OFERENTE') + p('Nombre o Razón Social') + p('RUT') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const partes = await dividirPorFormularios(await bufferDe(norm), norm);
  for (const f of partes) {
    const { xml: fxml } = await abrirDocx(f.buffer);
    assert.equal(verificarXmlBienFormado(fxml).valido, true, `"${f.nombreSufijo}" quedó con XML mal formado`);
  }
  assert.equal(partes.length, 0, 'un solo anexo no se divide en dos por el banner duplicado');
});

test('dividirPorFormularios: si un fragmento saliera mal formado, no divide (nunca entrega archivos corruptos)', async () => {
  // Un <w:txbxContent> que nunca cierra: cualquier corte deja un fragmento inválido.
  const xml = NS + p('ANEXO N°1: UNO') + p('Nombre') + '<w:p><w:r><w:drawing><w:txbxContent>' + p('ANEXO N°2: DOS') + p('RUT') + '</w:drawing></w:r></w:p>' + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const partes = await dividirPorFormularios(await bufferDe(norm), norm);
  for (const f of partes) {
    const { xml: fxml } = await abrirDocx(f.buffer);
    assert.equal(verificarXmlBienFormado(fxml).valido, true);
  }
});

// Regresión 2981-334-LE26 (ANEXOS_EDITABLES.doc, 12-nov-2026): rótulos «ANEXO A/B» con letra sola,
// «ANEXO» pelado con el título debajo, y banners «ANEXOS A COMPLETAR POR EL OFERENTE».
test('detectarFormularios: «ANEXO A», «ANEXO» pelado y banner de sección separan 5 anexos (2981-334-LE26)', () => {
  const xml = NS
    + p('ANEXO') + p('“CUADRO PRESENTACIÓN DE OFERTA TÉCNICA”') + p('Para completar el siguiente Anexo deberá rellenar cada recuadro con la información solicitada por la entidad.')
    + p('ANEXOS A COMPLETAR POR EL OFERENTE') + p('(OBLIGATORIOS Y EVALUABLES)') + p('') + p('ANEXO A') + p('“PROPUESTA ECONÓMICA”') + p('CANTIDAD')
    + p('ANEXO B') + p('“PLAZO DE ENTREGA”') + p('Plazo __________ días')
    + p('OTROS ANEXOS A COMPLETAR POR EL OFERENTE') + p('') + p('IDENTIFICACIÓN Y DECLARACIÓN JURADA') + p('PERSONAS JURÍDICAS') + p('Razón social:')
    + p('ANEXO') + p('IDENTIFICACIÓN Y DECLARACIÓN JURADA') + p('PERSONAS NATURALES') + p('Razón social:')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const f = detectarFormularios(norm);
  assert.equal(f.length, 5);
  assert.deepEqual(f.map(x => x.indiceInicio), [0, 3, 9, 12, 17]); // el banner viaja con el anexo que presenta
  assert.match(f[1].titulo, /^ANEXO A PROPUESTA ECONÓMICA/);
  assert.match(f[3].titulo, /^IDENTIFICACIÓN Y DECLARACIÓN JURADA/);
  assert.doesNotMatch(f[0].titulo, /Para completar/);
  assert.equal(nombreArchivoDesdeTitulo(f[1].titulo).includes('ANEXO_A'), true);
});

// BUG REAL (2427-115-LE26, Municipalidad de Valparaíso, 7-dic-2026): cada anexo cierra «FIRMA PROPONENTE…» /
// «(NOMBRE FIRMA Y TIMBRE)» / «En Valparaíso a ____ de ____». La aclaración entre paréntesis se tomaba por el
// título del anexo siguiente: 8 archivos «NOMBRE_FIRMA_Y_TIMBRE_N» y los 8 anexos reales sin su fecha.
test('detectarFormularios: «(NOMBRE FIRMA Y TIMBRE)» bajo la firma no es un título (2427-115-LE26)', () => {
  const cierre = p('FIRMA PROPONENTE O REPRESENTANTE LEGAL') + p('(NOMBRE FIRMA Y TIMBRE)') + p('En Valparaíso a ___________ de _______________');
  const xml = NS
    + p('ANEXO N°1: IDENTIFICACIÓN DEL OFERENTE') + p('RUT DEL PARTICIPANTE:') + cierre
    + p('ANEXO N° 7: GARANTÍA ADICIONAL') + p('El oferente deberá informar su servicio técnico.') + cierre
    + FIN;
  const f = detectarFormularios(normalizarParaIds(xml).xml);
  assert.deepEqual(f.map(x => x.titulo), ['ANEXO N°1: IDENTIFICACIÓN DEL OFERENTE', 'ANEXO N° 7: GARANTÍA ADICIONAL']);
  assert.equal(clasificarAnexo(f[1].titulo, 'servicio técnico FIRMA PROPONENTE O REPRESENTANTE LEGAL'), 'tecnico');
});

// Medición del 7-dic-2026 sobre 73 documentos reales: títulos que no se veían y líneas de cierre tomadas por título.
test('detectarFormularios: «Nro.», «ADMINISTRATIVO N°», «1b», título largo y «ANEXO OFERTA ECONÓMICA» separan', () => {
  const xml = NS
    + p('ANEXO Nro. 1A') + p('Antecedentes del oferente')
    + p('ANEXO ADMINISTRATIVO N°2') + p('Datos de la persona jurídica')
    + p('ANEXO 3b') + p('Antecedentes del proponente')
    + p('ANEXO N° 4: PACTO DE INTEGRIDAD Y DECLARACIÓN JURADA LEY N° 20.393 (CRITERIO EVALUABLE 5%)') + p('Declaro lo siguiente')
    + p('ANEXO OFERTA ECONÓMICA') + p('Razón social:')
    + FIN;
  const f = detectarFormularios(normalizarParaIds(xml).xml);
  assert.equal(f.length, 5, f.map(x => x.titulo).join(' | '));
  assert.match(nombreArchivoDesdeTitulo(f[2].titulo), /^Anexo 3-B/);
});

test('detectarFormularios: «NOTA:», «REPRESENTANTE LEGAL» y lugar con fecha bajo la firma no abren anexo', () => {
  const cierre = p('FIRMA PROPONENTE O') + p('REPRESENTANTE LEGAL') + p('NOTA:') + p('LA UNIÓN,DE 2026');
  const xml = NS + p('ANEXO N°1') + p('Nombre del oferente') + cierre + p('ANEXO N°2') + p('Plazo ofertado') + cierre + FIN;
  const f = detectarFormularios(normalizarParaIds(xml).xml);
  assert.equal(f.length, 2, f.map(x => x.titulo).join(' | '));
});

test('detectarFormularios: el membrete repetido sobre cada «ANEXO N°» va con ese anexo, sin archivo aparte', () => {
  const membrete = p('PROPUESTA PUBLICA') + p('“ADQUISICIÓN DE EQUIPOS”');
  const anexo = (n: number) => membrete + p('ANEXO Nº' + n) + p('Declaro lo siguiente') + p('FIRMA DEL OFERENTE');
  const f = detectarFormularios(normalizarParaIds(NS + anexo(1) + anexo(2) + anexo(3) + FIN).xml);
  assert.deepEqual(f.map(x => x.indiceInicio), [0, 5, 10]);
  assert.ok(f.every(x => /^ANEXO/.test(x.titulo)));
});

test('dividirPorFormularios: marca con duda la pieza de 2 líneas y la que trae dos títulos', async () => {
  const celda = (t: string) => '<w:tbl><w:tr><w:tc>' + p(t) + '</w:tc></w:tr></w:tbl>';
  const { xml } = normalizarParaIds(NS
    + p('ANEXO N°1') + p('Nombre') + p('RUT') + celda('ANEXO 5') + celda('ANEXO 6')
    + p('ANEXO N°2') + p('PRESUPUESTO') + FIN);
  const partes = await dividirPorFormularios(await bufferDe(xml), xml);
  assert.match(partes[0].duda ?? '', /sin separar/);
  assert.match(partes[1].duda ?? '', /corte falso/);
});

// Títulos sin número: solo valen al empezar el documento o tras salto de página, firma o «ANEXOS».
test('detectarFormularios: «ANEXO …», «FORMATO …» y «2.-Declaración» sin número se separan donde empieza un anexo', () => {
  const salto = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const a = detectarFormularios(normalizarParaIds(NS
    + p('ANEXOS.') + p('ANEXO IDENTIFICACIÓN DEL PROVEEDOR') + p('Razón social:') + p('Firma del representante legal.')
    + p('FORMATO RECURSO DE REPOSICIÓN') + p('Argumentos de hecho') + FIN).xml);
  assert.deepEqual(a.map(x => x.titulo), ['ANEXO IDENTIFICACIÓN DEL PROVEEDOR', 'FORMATO RECURSO DE REPOSICIÓN']);
  const b = detectarFormularios(normalizarParaIds(NS
    + p('1.-Identificación completa del Oferente') + p('Nombre') + salto
    + p('2.-Declaración Jurada de Pacto de Integridad') + p('Yo, declaro') + FIN).xml);
  assert.equal(b.length, 2);
});

test('detectarFormularios: sin salto ni firma antes, «FORMULARIO …» en mayúsculas es parte del anexo', () => {
  const f = detectarFormularios(normalizarParaIds(NS
    + p('ANEXO N°1') + p('Nombre') + p('RUT') + p('Dirección') + p('FORMULARIO DE EXPERIENCIA') + p('Detalle') + p('Monto')
    + p('ANEXO N°2') + p('Plazo') + FIN).xml);
  assert.equal(f.length, 2, f.map(x => x.titulo).join(' | '));
});

// Casos que fallaron al medir con documentos nuevos (7-dic-2026).
const titulosDe = (cuerpo: string) => detectarFormularios(normalizarParaIds(NS + cuerpo + FIN).xml).map(x => x.titulo);
const relleno = p('Nombre') + p('RUT') + p('Dirección') + p('Teléfono') + p('Correo');

test('detectarFormularios: la lista de anexos a presentar no se corta', () => {
  const lista = p('Anexo N°1: Identificación') + p('Anexo N°2: Declaración') + p('Anexo N°3: Oferta');
  const t = titulosDe(p('ANEXO N°1') + relleno + p('ANEXO N°2') + relleno + p('ANEXO N°3') + relleno + p('ANEXO N°4 CRITERIOS') + lista + p('Puntaje'));
  assert.equal(t.length, 4, t.join(' | '));
});

test('detectarFormularios: errata «FOMULARIO» y rótulo al final del membrete', () => {
  assert.equal(titulosDe(p('FOMULARIO N.º 1') + relleno + p('FORMULARIO N.º 2') + relleno).length, 2);
  const membrete = (n: number) => p(`EJÉRCITO DE CHILE                         ANEXO N.º ${n}`);
  assert.equal(titulosDe(membrete(1) + relleno + membrete(2) + relleno).length, 2);
});

test('detectarFormularios: la nota, la fecha en blanco y «EMPRESA» bajo la firma no son anexos', () => {
  const firma = p('FIRMA DEL REPRESENTANTE LEGAL');
  assert.ok(titulosDe(p('ANEXO N° 3') + relleno + firma + p('ESTE ANEXO SE DEBE INGRESAR AL PORTAL.') + p('AL SER OMITIDO, SERÁ INADMISIBLE.')).length < 2);
  assert.ok(titulosDe(p('ANEXO 9') + p('FECHA (DD/MM/AAAA):') + p('XX/XX/2026.') + relleno).length < 2);
  assert.ok(titulosDe(p('ANEXO N° 04') + relleno + p('FECHA          NOMBRE, FIRMA') + p('EMPRESA')).length < 2);
});

test('detectarFormularios: «ANEXO N.° 10» bajo una cantidad en una tabla es un valor, no un título', () => {
  const celda = (t: string) => '<w:tc>' + p(t) + '</w:tc>';
  const tabla = '<w:tbl><w:tr>' + celda('Panel') + celda('3') + celda('ANEXO N.° 10') + '</w:tr></w:tbl>';
  assert.equal(titulosDe(p('ANEXO N°1') + relleno + tabla + relleno + p('ANEXO N°2') + relleno).length, 2);
});

test('detectarFormularios: el pie «USO EXCLUSIVO…», el título con aclaración y el rótulo repetido no parten el anexo', () => {
  const firma = p('FIRMA DEL REPRESENTANTE:');
  const uso = titulosDe(p('ANEXO N°1') + relleno + p('ANEXO N°2') + relleno + firma + p('USO EXCLUSIVO DEL DEPARTAMENTO DE FINANZAS') + p('Nombre') + firma);
  assert.equal(uso.length, 2, uso.join(' | '));
  const formato = (n: number) => p(`FORMATO Nº ${n}: IDENTIFICACIÓN`) + p('(Para personas naturales o jurídicas)') + p('LICITACIÓN PÚBLICA') + p('“ADQUISICIÓN DE EQUIPOS”') + relleno;
  const a = titulosDe(formato(1) + formato(2) + formato(3));
  assert.equal(a.length, 3, a.join(' | '));
  const brigada = p('VI DIVISIÓN') + p('1ra Brigada “Coraceros”');
  const dos = titulosDe(p('ANEXO N.° 1') + brigada + p('ANEXO N° 1') + relleno + p('ANEXO N.° 2') + brigada + relleno);
  assert.equal(dos.length, 2, dos.join(' | '));
});
