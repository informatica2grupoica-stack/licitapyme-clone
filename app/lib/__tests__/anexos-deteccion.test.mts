// Regresión de la detección de campos en anexos (30-jul-2026). Correr con:
//   npx tsx --test app/lib/__tests__/anexos-deteccion.test.mts
//
// Todos los casos salen de UN documento real: FORMULARIOS_OBLIGATORIOS.doc de 4291-38-LP26, cinco
// formularios pegados en un archivo. Se encontraron generando el .docx y exportándolo a PDF para
// mirarlo — ninguno se veía en el XML ni en los conteos, solo al ver la hoja terminada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizarParaIds, listarParrafos, rellenarFinDeParrafo, rellenarCeldaVacia, parrafoEstaVacio,
  unificarRunsDeMarcadores, rellenarRunPorIndice, verificarParrafos, verificarXmlBienFormado, marcarParentesis,
} from '../anexos-docx';
import { analizarAnexo, detectarSecciones, detectarCandidatosCelda, detectarBlancosInline, indiceFilaEncabezado, extraerTablasCrudo, detectarCandidatosTabla, detectarTripletesFecha, detectarAlternativasExcluyentes, esEtiquetaDeCampo } from '../anexos-detectar';
import { valorExisteEnFicha, campoCalzaConLaEtiqueta, type EmpresaCampos } from '../anexos-ia-motor';
import { resolverDeterminista, campoDeBlancoInline } from '../anexos-determinista';
import { tipoDeMontoDeOferta } from '../anexos-monto-oferta';
import { resolverTablaPorOrden, resolverDescripcionDeItems } from '../anexos-tabla-por-orden';
import { esCandidatoDePrecioUnitario, esPrecioUnitarioConIva } from '../anexos-precios-columnas';
import { calcularTotalesAlPie, pareceFilaDePie, calcularTotalesPorSeccion, resolverTablaResumen, calcularTotalesPorLinea, cantidadDeCelda, celdasDeRellenoDelPie, conTotalSueltoBajoLaTabla, anotarCantidadDeFila } from '../anexos-totales-seccion';

const NS = '<w:document xmlns:w="urn:w" xmlns:w14="urn:w14"><w:body>';
const FIN = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>';
const p = (texto: string) => texto === ''
  ? '<w:p/>'
  : `<w:p><w:r><w:t xml:space="preserve">${texto}</w:t></w:r></w:p>`;
const celda = (texto: string) => `<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr>${p(texto)}</w:tc>`;
const fila = (...textos: string[]) => `<w:tr>${textos.map(celda).join('')}</w:tr>`;
const tabla = (...filas: string[]) => `<w:tbl><w:tblPr/>${filas.join('')}</w:tbl>`;

// El conversor de .doc de producción es LibreOffice, que escribe las celdas vacías con un <w:r>
// que carga el formato pero sin <w:t>; Word las deja sin ningún run. Con la regla vieja ("vacío =
// sin runs") el documento real de producción no mostraba ni una celda libre: cero candidatos, sin
// vista de tabla y sin autocompletar nada. Los dos estilos tienen que dar lo mismo.
test('celda vacía: da igual si la generó Word o LibreOffice (regresión conversor VPS)', () => {
  const celdaWord = '<w:p/>';
  const celdaLibreOffice = '<w:p><w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="20"/></w:rPr></w:r></w:p>';
  const celdaConTVacio = '<w:p><w:r><w:t></w:t></w:r></w:p>';

  for (const [estilo, vacia] of [['Word', celdaWord], ['LibreOffice', celdaLibreOffice], ['<w:t> vacío', celdaConTVacio]] as [string, string][]) {
    const xml = NS + tabla(fila('NOMBRE O RAZÓN SOCIAL', '', 'RUT', '')).replace(/<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"\/><\/w:tcPr><w:p\/><\/w:tc>/g,
      `<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr>${vacia}</w:tc>`) + FIN;
    const { xml: norm } = normalizarParaIds(xml);
    const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);
    assert.deepEqual(etiquetas, ['NOMBRE O RAZÓN SOCIAL', 'RUT'], `estilo ${estilo}: ${JSON.stringify(etiquetas)}`);
  }

  // Un párrafo con una IMAGEN no tiene texto pero NO es un blanco: ahí ya se estampó una firma.
  assert.equal(parrafoEstaVacio('<w:r><w:drawing><wp:inline/></w:drawing></w:r>'), false);
  assert.equal(parrafoEstaVacio('<w:r><w:rPr><w:b/></w:rPr></w:r>'), true);
  assert.equal(parrafoEstaVacio('<w:r><w:t>algo</w:t></w:r>'), false);
});

// Espacio duro U+00A0: se declara con escape porque en el codigo fuente es invisible.
const NBSP = '\u00a0';

test('rellenarCeldaVacia escribe en los dos estilos y no pisa un dato existente', () => {
  const conParaId = (cuerpo: string) => `<w:document xmlns:w="urn:w" xmlns:w14="urn:w14"><w:body><w:p w14:paraId="AAAA0001">${cuerpo}</w:p></w:body></w:document>`;

  // Estilo LibreOffice: el <w:t> entra DENTRO del run que ya existe, sin agregar párrafos.
  const lo = rellenarCeldaVacia(conParaId('<w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="20"/></w:rPr></w:r>'), 'AAAA0001', 'Comercial MP SpA');
  assert.match(lo, /<w:r><w:rPr><w:sz w:val="20"\/><\/w:rPr><w:t xml:space="preserve">Comercial MP SpA<\/w:t><\/w:r>/);
  assert.equal((lo.match(/<w:p\b/g) || []).length, 1, 'no agrega párrafos');

  // Estilo Word: se crea el run.
  const word = rellenarCeldaVacia(conParaId(''), 'AAAA0001', 'Comercial MP SpA');
  assert.match(word, /<w:t xml:space="preserve">Comercial MP SpA<\/w:t>/);

  // Y sigue negándose a pisar un dato real.
  assert.throws(() => rellenarCeldaVacia(conParaId('<w:r><w:t>ya escrito</w:t></w:r>'), 'AAAA0001', 'x'), /ya tiene contenido/);

  // REGRESIÓN 1058086-43-LP26 (FORMULARIO N°1 no abría en Word): el párrafo vacío declara
  // tabulaciones en su <w:pPr>. El regex de "¿hay un <w:t/> vacío que llenar?" empezaba con
  // `<w:t[^>]*/>`, que también calza <w:tab .../> — el valor se escribía DENTRO de <w:tabs>,
  // XML bien formado pero inválido contra el esquema, y Word rechazaba el documento entero.
  const conTabs = rellenarCeldaVacia(
    conParaId('<w:pPr><w:tabs><w:tab w:val="left" w:pos="567"/></w:tabs><w:jc w:val="both"/></w:pPr>'),
    'AAAA0001', 'Inversiones Claro ARZ SPA',
  );
  assert.match(conTabs, /<w:tabs><w:tab w:val="left" w:pos="567"\/><\/w:tabs>/, 'la tabulación queda intacta');
  assert.match(conTabs, /<\/w:pPr><w:r>(<w:rPr>[\s\S]*?<\/w:rPr>)?<w:t xml:space="preserve">Inversiones Claro ARZ SPA<\/w:t><\/w:r>/,
    'el valor va en un run propio, DESPUÉS de las propiedades del párrafo');
  assert.equal(verificarXmlBienFormado(conTabs).valido, true, 'y el gate de esquema lo aprueba');

  // El gate tiene que cazar el XML corrupto que producía el bug, no solo confiar en el fix.
  const corrupto = conParaId('<w:pPr><w:tabs><w:t xml:space="preserve">valor</w:t></w:tabs></w:pPr>');
  const chequeo = verificarXmlBienFormado(corrupto);
  assert.equal(chequeo.valido, false);
  assert.match(chequeo.error || '', /w:t.*colgando/);

  // REGRESION ANEXO N 01 IDENTIFICACION DEL OFERENTE (3-sep-2026, auditado contra el .docx del
  // organismo): la celda a rellenar no viene vacia, viene con un ESPACIO DURO (U+00A0). Antes el
  // valor se AGREGABA detras de ese espacio y en el PDF salia " Comercial MP SpA", corrido un
  // espacio respecto a los cuadros cuyas celdas si venian vacias. Tiene que quedar exacto.
  const conNbsp = rellenarCeldaVacia(
    conParaId('<w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>' + NBSP + '</w:t></w:r>'),
    'AAAA0001', 'Comercial MP SpA',
  );
  assert.match(conNbsp, /<w:t xml:space="preserve">Comercial MP SpA<\/w:t>/);
  assert.equal(conNbsp.includes(NBSP), false, 'el espacio duro no puede sobrevivir delante del valor');
  assert.equal((conNbsp.match(/<w:t\b/g) || []).length, 1, 'un solo <w:t>: se reemplaza, no se agrega otro');
  assert.match(conNbsp, /<w:rPr><w:sz w:val="20"\/><\/w:rPr>/, 'el formato de la celda queda intacto');

  // Mismo caso, pero con el NBSP escrito como ENTIDAD (asi lo guardan algunos generadores).
  const conEntidad = rellenarCeldaVacia(
    conParaId('<w:r><w:t xml:space="preserve">&#160;</w:t></w:r>'), 'AAAA0001', 'Banco de Chile',
  );
  assert.match(conEntidad, /<w:t xml:space="preserve">Banco de Chile<\/w:t>/);
  assert.equal(conEntidad.includes('&#160;'), false, 'la entidad tampoco puede quedar delante del valor');
});

// La tabla de identificación del oferente: [etiqueta][valor][etiqueta][valor], SIN fila de
// encabezado. Tratada como tabla de datos, la etiqueta más larga de cada fila se le asignaba a las
// DOS celdas vacías: la dirección terminaba escrita también en "INICIO ACTIV." y el nombre del
// representante en su "RUT"; y CIUDAD/FONO no llegaban a ser candidatos, así que quedaban en
// blanco sin avisar.
// 1414396-26-LP26, ANEXO N°5 (27-oct-2026): "Fecha:" / <vacío CENTRADO> / raya de firma. La
// fecha se escribía en el vacío centrado, encima de la firma; va en la línea del rótulo.
test('"Fecha:" con un vacío centrado debajo: la casilla es la misma línea, no el vacío', () => {
  const vacioCentrado = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p>';
  const xml = NS + p('Nota: se adjudica por línea.') + p('Fecha:') + vacioCentrado
    + '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>________________________________________</w:t></w:r>'
    + '<w:r><w:br/><w:t>Firma</w:t></w:r><w:r><w:br/><w:t>Nombre de representante legal o persona natural según corresponda</w:t></w:r></w:p>' + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(norm);
  const fecha = [...a.candidatosCelda, ...a.camposConDosPuntos].filter(c => /fecha/i.test(c.etiqueta));
  assert.equal(fecha.length, 1, JSON.stringify(fecha));
  const parrafoFecha = a.parrafos.find(x => x.texto === 'Fecha:')!;
  assert.equal(fecha[0].indice, parrafoFecha.indice, 'se escribe en el párrafo de "Fecha:", no en el vacío centrado');
});

test('tabla de formulario: cada etiqueta se queda con SU celda (regresión 4291-38-LP26)', () => {
  const xml = NS + tabla(
    fila('NOMBRE O RAZÓN SOCIAL', '', 'RUT', ''),
    fila('DIRECCIÓN COMERCIAL', '', 'INICIO ACTIV.', ''),
    fila('CIUDAD', '', 'FONO', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);

  for (const esperada of ['NOMBRE O RAZÓN SOCIAL', 'DIRECCIÓN COMERCIAL', 'INICIO ACTIV.', 'CIUDAD', 'FONO']) {
    assert.ok(etiquetas.some(e => e.includes(esperada)), `falta el candidato "${esperada}": ${JSON.stringify(etiquetas)}`);
  }
  // Y ninguna etiqueta se reparte entre dos celdas: la dirección aparece una sola vez.
  assert.equal(etiquetas.filter(e => e === 'DIRECCIÓN COMERCIAL').length, 1,
    `"DIRECCIÓN COMERCIAL" no puede etiquetar dos celdas: ${JSON.stringify(etiquetas)}`);
  // La primera fila NO es un encabezado, así que no puede inventar una columna "RUT" para el resto.
  assert.equal(etiquetas.filter(e => /DIRECCIÓN COMERCIAL — RUT|CIUDAD — RUT/.test(e)).length, 0,
    `no debe inventar columnas desde la primera fila: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (2-sep-2026, FORMATO N°6 PROGRAMAS DE INTEGRIDAD, 4328-32-LP26, reportado por el
// usuario con captura: "esa línea no creo que exista en el original"). OOXML exige un párrafo
// DESPUÉS de toda tabla — Word lo inserta solo, vacío, fuera de cualquier celda. El Patrón 1
// (ciego a tablas) tomaba como etiqueta de ESE párrafo fantasma lo último que hubiera en la
// ÚLTIMA celda de la tabla (acá, un checkbox "☐" de una fila Cumple/No cumple) y terminaba
// escribiendo un valor donde en el documento real no hay ninguna casilla.
test('párrafo vacío que Word inserta obligatoriamente DESPUÉS de una tabla nunca es candidato', () => {
  const xml = NS + tabla(
    fila('Requerimientos del Servicio', 'Cumple', 'No cumple'),
    fila('texto largo del requisito', '☐', '☐'),
  ) + p('') + p('A fin de comprobar que posee un Programa de Integridad...') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);

  assert.ok(!etiquetas.some(e => e.includes('☐')),
    `el párrafo fantasma después de la tabla no debe salir como candidato: ${JSON.stringify(etiquetas)}`);

  // Control: un párrafo que SÍ retoma el cuerpo del documento (tiene texto propio) después de la
  // tabla sigue siendo texto normal, no se descarta nada de él.
  const parrafos = listarParrafos(norm);
  const textoTrasTabla = parrafos.find(pp => pp.texto.startsWith('A fin de comprobar'));
  assert.ok(textoTrasTabla, 'el párrafo real después de la tabla se sigue leyendo');
});

// BUG REAL GRAVE (2-sep-2026, mismo documento, reportado por el usuario con captura de "Nota:SÍ"
// en el .docx generado): "Nota:" es gramaticalmente una etiqueta corta sin vocabulario de oración,
// así que camposConDosPuntos la ofrecía como casilla real y la IA le pegó un valor inventado al
// lado — un dato falso en medio de una aclaración del organismo.
test('"Nota:" y sinónimos de aviso del organismo NUNCA son una casilla, aunque parezcan una etiqueta corta', () => {
  const xml = NS
    + p('Nota:') + p('El presente formato debe consolidarse en un único archivo.')
    + p('Observación:') + p('Ver anexo técnico adjunto.')
    + p('Importante:') + p('Los precios deben incluir IVA.')
    + p('OBS:') + p('Ver punto 4.2 de las bases técnicas.')
    + p('Cargo:')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).camposConDosPuntos.map(c => c.etiqueta);

  // BUG REAL (2-sep-2026, FORMULARIO D "DECLARACIÓN JURADA PROGRAMA DE INTEGRIDAD", 2704-67-LE26,
  // reportado con captura): "OBS:" es la abreviatura de "Observación" y el blocklist original solo
  // tenía la palabra completa — la IA le pegó un "SÍ" inventado al lado, igual que a "Nota:".
  for (const aviso of ['Nota', 'Observación', 'Importante', 'OBS']) {
    assert.ok(!etiquetas.includes(aviso), `"${aviso}:" no debe ofrecerse como casilla: ${JSON.stringify(etiquetas)}`);
  }
  // Control: una etiqueta real corta (no un aviso del organismo) sigue funcionando igual.
  assert.ok(etiquetas.includes('Cargo'), `"Cargo:" sigue siendo una casilla real: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (4999-8-LE26, "ANEXO N°1 FORMULARIO DATOS DEL OFERENTE", encontrado 6-ago-2026 corriendo
// el banco de pruebas contra licitaciones reales): misma tabla [etiqueta][valor] de 2 columnas SIN
// encabezado que el caso de arriba, pero acá la CELDA de la etiqueta viene centrada por estilo del
// organismo (`<w:jc w:val="center"/>`, no negrita ni nada que la distinga de un campo real). El
// heurístico "centrado = título de página, nunca etiqueta de campo" (protege contra un título como
// "IDENTIFICACION DEL OFERENTE" antes de la tabla) descartaba TODAS las filas por igual — 10 de 10
// candidatos perdidos: Nombre/RUT/Representante/Dirección/Ciudad/Teléfono/Correo, ninguno auto, ninguno
// pendiente, invisibles por completo en pantalla.
test('tabla de formulario: una etiqueta CENTRADA por estilo sigue siendo candidato (regresión 4999-8-LE26)', () => {
  const celdaCentrada = (texto: string) =>
    `<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">${texto}</w:t></w:r></w:p></w:tc>`;
  const xml = NS + tabla(
    `<w:tr>${celdaCentrada('Nombre o Razón Social del Oferente')}${celda('')}</w:tr>`,
    `<w:tr>${celdaCentrada('RUT del Oferente')}${celda('')}</w:tr>`,
    `<w:tr>${celdaCentrada('Dirección')}${celda('')}</w:tr>`,
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);
  for (const esperada of ['Nombre o Razón Social del Oferente', 'RUT del Oferente', 'Dirección']) {
    assert.ok(etiquetas.includes(esperada), `falta el candidato centrado "${esperada}": ${JSON.stringify(etiquetas)}`);
  }

  // El caso ORIGINAL que el heurístico protege sigue intacto: un título de página centrado, FUERA
  // de cualquier celda de tabla, antes de la tabla real — no puede colarse como candidato.
  const tituloCentrado = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">IDENTIFICACION DEL OFERENTE</w:t></w:r></w:p>';
  const xmlConTitulo = NS
    + tituloCentrado
    + p('')
    + tabla(fila('NOMBRE O RAZÓN SOCIAL', ''))
    + FIN;
  const { xml: normTitulo } = normalizarParaIds(xmlConTitulo);
  const etiquetasConTitulo = analizarAnexo(normTitulo).candidatosCelda.map(c => c.etiqueta);
  assert.equal(etiquetasConTitulo.filter(e => e === 'IDENTIFICACION DEL OFERENTE').length, 0,
    `un título de página centrado sigue sin ser candidato: ${JSON.stringify(etiquetasConTitulo)}`);
});

// BUG REAL (1227338-6-LE26, "IDENTIFICACIÓN DEL PROPONENTE"/"…DEL REPRESENTANTE LEGAL"): la celda
// de la ETIQUETA trae un párrafo vacío de relleno DESPUÉS del texto (un salto de línea extra que
// Word deja dentro de la celda) — con la regla vieja (mirar solo el párrafo i+1), el patrón 1
// tomaba ese relleno por el valor: la razón social, el RUT y el domicilio del proponente, y el
// bloque ENTERO del representante legal (nombre/RUT/domicilio/teléfono) quedaban sin ninguna
// casilla donde escribir — ni auto, ni pendiente, directamente invisibles.
test('patrón 1: la etiqueta no se queda pegada al relleno de su PROPIA celda (regresión 1227338-6-LE26)', () => {
  const celdaConRelleno = (texto: string) => `<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr>${p(texto)}<w:p/></w:tc>`;
  const xml = NS + tabla(
    `<w:tr>${celdaConRelleno('NOMBRE O RAZÓN SOCIAL')}${celda('')}</w:tr>`,
    `<w:tr>${celdaConRelleno('RUT DEL PROPONENTE')}${celda('')}</w:tr>`,
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const candidatos = analizarAnexo(norm).candidatosCelda;
  const etiquetas = candidatos.map(c => c.etiqueta).sort();
  assert.deepEqual(etiquetas, ['NOMBRE O RAZÓN SOCIAL', 'RUT DEL PROPONENTE'].sort(),
    `deben sobrevivir las dos etiquetas: ${JSON.stringify(etiquetas)}`);

  // Y cada candidato apunta a la celda de VALOR (la segunda de su fila), nunca al relleno que
  // vive dentro de la celda de la etiqueta: rellenar no puede terminar escribiendo el valor
  // pegado bajo la propia etiqueta en la primera celda.
  for (const c of candidatos) {
    const rellenado = rellenarCeldaVacia(norm, c.paraId, 'Comercial MP SpA');
    const filaConEtiqueta = rellenado.split('</w:tr>').find(f => f.includes(c.etiqueta))! + '</w:tr>';
    const celdas = filaConEtiqueta.split('</w:tc>');
    assert.ok(!celdas[0].includes('Comercial MP SpA'), `"${c.etiqueta}": el valor no puede quedar en la celda de la etiqueta`);
    assert.ok(celdas[1]?.includes('Comercial MP SpA'), `"${c.etiqueta}": el valor debe quedar en la celda de al lado`);
  }
});

// La fila de encabezado no es siempre la 0: hay tablas que abren con un TÍTULO mergeado, y otras
// donde la fila 0 SÍ es el encabezado y la 1 ya trae blancos. Las dos formas conviven en el mismo
// documento (4291-38-LP26) y elegir mal rompe cosas distintas en cada una.
test('indiceFilaEncabezado: última fila inicial con todas sus celdas con texto', () => {
  // "INTEGRANTES DE LA UTP" (título, 1 celda) → [N°|Nombre|RUT] (encabezado, 3 celdas) → blancos
  assert.equal(indiceFilaEncabezado([
    { completa: true, numCeldas: 1 }, { completa: true, numCeldas: 3 },
    { completa: false, numCeldas: 2 }, { completa: false, numCeldas: 2 },
  ]), 1);
  // "Para uso exclusivo Proveedor | Universidad" (encabezado, 2 celdas) → filas con blancos
  assert.equal(indiceFilaEncabezado([
    { completa: true, numCeldas: 2 }, { completa: false, numCeldas: 2 },
    { completa: false, numCeldas: 2 }, { completa: false, numCeldas: 2 },
  ]), 0);
  // Tabla de formulario: la fila 0 ya trae celdas vacías → no hay encabezado
  assert.equal(indiceFilaEncabezado([
    { completa: false, numCeldas: 2 }, { completa: false, numCeldas: 2 }, { completa: false, numCeldas: 2 },
  ]), -1);
  // BUG REAL (1057472-89-LE26): tabla de FORMULARIO que abre con un título de 1 celda
  // ("DATOS DEL PROPONENTE:") pero SIN encabezado real después — solo filas [etiqueta][valor].
  // La fila-título de 1 celda no puede contarse como el encabezado (no hay nada que alinear).
  assert.equal(indiceFilaEncabezado([
    { completa: true, numCeldas: 1 }, { completa: false, numCeldas: 2 }, { completa: false, numCeldas: 2 },
  ]), -1);
  // BUG REAL (1057472-89-LE26, ANEXO N°4): la fila que abre cada ítem (N° + descripción + UNA
  // celda combinada de 4 columnas "Requisitos excluyentes:") tiene TODAS sus celdas con texto —
  // pero al traer una celda combinada (gridSpan) nunca es el encabezado real; el de verdad es la
  // fila 0, con los 6 nombres de columna sueltos.
  assert.equal(indiceFilaEncabezado([
    { completa: true, numCeldas: 6 },
    { completa: true, numCeldas: 3, tieneCeldaCombinada: true },
    { completa: false, numCeldas: 6 },
  ]), 0);
  // BUG REAL (1-sep-2026, 2585-87-LE26): "NOMBRE PROPUESTA" | "ADQ. DE VEHÍCULOS…" (ya impreso por
  // el organismo, sus DOS celdas con texto) seguida de "FECHA DECLARACIÓN (DÍA/MES/AÑO)" | blanco.
  // La fila 0 es "completa" pero su segunda celda es una frase larga, no el nombre de una columna
  // — no puede ser el encabezado. Sin nada más completo, no hay encabezado: -1, para que patrón 1
  // (que YA resuelve bien "FECHA DECLARACIÓN…" sola) se haga cargo.
  assert.equal(indiceFilaEncabezado([
    { completa: true, numCeldas: 2, celdaLarga: true },
    { completa: false, numCeldas: 2 },
  ]), -1);
});

// BUG REAL (7-sep-2026, 2446-225-LR26, FORMULARIO N°3 "PROGRAMA DE INTEGRIDAD", reportado por el
// usuario: "el cuadro de más abajo no me deja poner nada manual"): a diferencia del caso de
// 2585-87-LE26 (arriba), acá las DOS celdas del encabezado son largas — "Nombre del Programa de
// Integridad y compliance y fecha de éste" | "Medio (s) de verificación acompañado (s) para
// acreditar que el Programa de Integridad y compliance es conocido por el personal" — porque el
// organismo redactó así sus DOS nombres de columna, no porque una sea la etiqueta y la otra un
// valor ya impreso. Con la regla vieja ("alguna celda larga → nunca encabezado") la tabla entera
// se descartaba y sus celdas de datos (para escribir el nombre del programa y el medio de
// verificación) no generaban NINGÚN candidato: invisibles, sin forma de llenarlas a mano.
test('encabezado con SUS DOS celdas largas (ambas son nombres de columna reales) sí se detecta (regresión 2446-225-LR26)', () => {
  const COL1 = 'Nombre del Programa de Integridad y compliance y fecha de éste';
  const COL2 = 'Medio (s) de verificación acompañado (s) para acreditar que el Programa de Integridad y compliance es conocido por el personal';
  const xml = NS + tabla(
    fila(COL1, COL2),
    fila('', ''),
    fila('', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(norm);
  const etiquetas = a.candidatosCelda.map(c => c.etiqueta);
  assert.ok(etiquetas.includes(COL1), `falta candidato para la columna del nombre del programa: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.includes(COL2), `falta candidato para la columna del medio de verificación: ${JSON.stringify(etiquetas)}`);
  // Dos filas de datos bajo el encabezado (una lista, no una sola entidad): manual, nunca inventado.
  for (const c of a.candidatosCelda.filter(c => etiquetas.includes(c.etiqueta))) {
    assert.ok(a.indicesSoloManual.has(c.indice), `queda para llenar a mano, nunca se inventa: ${c.etiqueta}`);
  }
});

test('tabla que abre con una fila-título mergeada: el encabezado es la siguiente (regresión cajas sin casillas)', () => {
  const xml = NS + tabla(
    fila('INTEGRANTES DE LA UTP'),
    fila('N°', 'Nombre Integrante/Razón Social', 'RUT'),
    fila('1', '', ''),
    fila('2', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);
  assert.ok(etiquetas.some(e => e.includes('Nombre Integrante')), `debe usar el encabezado real: ${JSON.stringify(etiquetas)}`);
  assert.equal(etiquetas.filter(e => e.includes('INTEGRANTES DE LA UTP')).length, 0,
    `el título mergeado no es un nombre de columna: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (1057472-89-LE26, "ANEXO N°1"): tabla de FORMULARIO (2 columnas [etiqueta][valor], sin
// encabezado de columnas) que abre con un título de 1 celda mergeada ("DATOS DEL PROPONENTE:").
// Antes, esa fila-título se tomaba por el encabezado de la tabla entera (1 columna) y
// alinearFilaConEncabezado colapsaba cada fila de datos (2 celdas) en una sola, perdiendo el
// indiceGlobal de la celda vacía — la tabla entera desaparecía de la vista "réplica visual" del
// documento (ver TablaReal en AnexoRellenoModal.tsx) y esos campos caían a la lista plana.
test('tabla de formulario con título mergeado de 1 celda: sigue viéndose como tabla (regresión 1057472-89-LE26)', () => {
  const xml = NS + tabla(
    fila('DATOS DEL PROPONENTE:'),
    fila('Nombre completo o Razón Social', ''),
    fila('N° Cédula de Identidad o RUT', ''),
    fila('Teléfono', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);

  // Patrón 1 (celdas planas) sigue encontrando cada campo con SU propia etiqueta, no una
  // etiqueta fantasma tipo "Nombre completo o Razón Social — DATOS DEL PROPONENTE:".
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);
  assert.ok(etiquetas.includes('Nombre completo o Razón Social'), `falta el candidato: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.includes('Teléfono'), `falta el candidato: ${JSON.stringify(etiquetas)}`);
  assert.equal(etiquetas.filter(e => e.includes('DATOS DEL PROPONENTE')).length, 0,
    `el título mergeado no debe fusionarse con la etiqueta de cada fila: ${JSON.stringify(etiquetas)}`);

  // Y la vista de tabla real (extraerTablasCrudo, la que arma la réplica visual) mantiene cada
  // fila con SUS 2 celdas propias — no las colapsa en 1 sola con el indiceGlobal perdido.
  const tablas = extraerTablasCrudo(norm);
  assert.equal(tablas.length, 1);
  const filaTelefono = tablas[0].filas.find(f => f.celdas[0]?.texto === 'Teléfono');
  assert.ok(filaTelefono, `no se encontró la fila de Teléfono: ${JSON.stringify(tablas[0].filas)}`);
  assert.equal(filaTelefono!.celdas.length, 2, `la fila debe conservar sus 2 celdas: ${JSON.stringify(filaTelefono)}`);
  assert.ok(filaTelefono!.celdas[1].indiceGlobal != null, 'la celda vacía debe conservar su indiceGlobal para poder rellenarse');
});

// Una tabla que se llena ENTERA (especificaciones técnicas, participantes de una capacitación)
// tiene todas sus filas en blanco: la etiqueta sale del nombre de columna. Antes se descartaba la
// fila completa y esas cajas salían sin una sola casilla. Pero como la etiqueta es solo la columna,
// esas celdas NO pueden autocompletarse: la columna "RUT" de una tabla de asistentes no es el RUT
// de la empresa — sin esta marca, el RUT se escribía en las 8 filas de participantes.
test('filas en blanco: dan casilla con el nombre de columna, pero nunca se autocompletan', () => {
  const xml = NS + tabla(
    fila('Nombre', 'RUT', 'Cargo/Profesión'),
    fila('', '', ''),
    fila('', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(norm);
  const rut = a.candidatosCelda.filter(c => c.etiqueta === 'RUT');
  assert.equal(rut.length, 2, `una casilla de RUT por fila de datos: ${JSON.stringify(a.candidatosCelda.map(c => c.etiqueta))}`);
  for (const c of rut) {
    assert.ok(a.indicesSoloManual.has(c.indice), 'la columna RUT de una tabla de asistentes no puede autocompletarse');
  }
});

// Una tabla de datos REAL (encabezado con todas las columnas nombradas) tiene que seguir usando el
// nombre de columna — es lo que hace legible un anexo económico de 160 blancos.
test('tabla de datos con encabezado real sigue etiquetando por columna', () => {
  const xml = NS + tabla(
    fila('ÍTEM', 'BIEN O SERVICIO', 'CANT.', 'VALOR UNITARIO'),
    fila('1', '', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);
  assert.ok(etiquetas.some(e => e.includes('BIEN O SERVICIO')), `debe usar el nombre de columna: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (1426039-8-LE26, 10-ago-2026, ANEXO N°6): la celda de VALOR de una fila de tabla trae
// DOS párrafos vacíos (una línea de más que deja Word) en vez de uno. El patrón de tabla se queda
// con el segundo (mejor contexto: "Banco — INFORMACIÓN"), pero el patrón 1 —que solo mira "la
// etiqueta y el párrafo QUE LE SIGUE si está vacío"— se quedaba con el PRIMERO, un candidato
// DISTINTO y sin contexto de tabla para el MISMO campo visual. Con dos candidatos por el mismo
// dato, uno resolvía bien (el de la tabla) y el otro podía resolver "no aplica" — y en la
// pantalla o el documento final, cuál ganaba dependía de qué índice mirara cada parte del código.
test('celda de valor con un párrafo vacío "de más": no genera un segundo candidato sin contexto (regresión 1426039-8-LE26)', () => {
  const filaConDosVacios = '<w:tr>'
    + celda('Banco')
    + '<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr><w:p/><w:p/></w:tc>'
    + '</w:tr>';
  const xml = NS + tabla(
    fila('Dato solicitado', 'INFORMACIÓN'),
    filaConDosVacios,
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);
  const conBanco = analisis.candidatosCelda.filter(c => /Banco/i.test(c.etiqueta));
  assert.equal(conBanco.length, 1, `debe haber UN solo candidato para "Banco", no uno por cada párrafo vacío: ${JSON.stringify(conBanco)}`);
  assert.ok(conBanco[0].etiqueta.includes('INFORMACIÓN'), `el único candidato debe ser el de la tabla (con contexto de columna): ${JSON.stringify(conBanco[0])}`);
});

// El FORMULARIO N°1-A es el de Unión Temporal de Proveedores; como la empresa postula siempre como
// persona jurídica, esa sección se omite. Sin corte por formulario, "omitir la sección UTP"
// terminaba omitiendo los formularios 2, 3 y 4 completos — de 44 campos del documento sobrevivían
// 17, y el resto se descartaba en silencio.
test('la sección UTP no se come los formularios siguientes (regresión 4291-38-LP26)', () => {
  const xml = NS
    + p('FORMULARIO N°1-A:') + p('IDENTIFICACIÓN OFERENTE UNIÓN TEMPORAL DE PROVEEDORES')
    + p('Nombre Integrante') + p('')
    + p('FORMULARIO N°2.') + p('OFERTA ECONÓMICA.')
    + p('Nombre o Razón Social') + p('')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const parrafos = listarParrafos(norm);
  const secciones = detectarSecciones(parrafos);

  assert.equal(secciones.length, 1);
  assert.equal(secciones[0].tipo, 'UTP');
  const inicioF2 = parrafos.find(x => x.texto.startsWith('FORMULARIO N°2'))!.indice;
  assert.ok(secciones[0].indiceFin < inicioF2,
    `la sección UTP termina en ${secciones[0].indiceFin} y el FORMULARIO N°2 empieza en ${inicioF2}`);

  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);
  assert.ok(etiquetas.some(e => e.includes('Nombre o Razón Social')),
    `el campo del FORMULARIO N°2 debe sobrevivir: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (6-ago-2026, "ANEXO N°1-A FORMATO IDENTIFICACIÓN UNIÓN TEMPORAL DE PROVEEDORES (SOLO SI
// CORRESPONDE)"): el TÍTULO del propio formulario matchea el regex de sección UTP, así que el
// documento entero quedaba soloManual — incluidos los campos A/B/C ("NOMBRE COMPLETO DEL
// PROPONENTE", "ROL UNICO TRIBUTARIO", "NOMBRE Y RUT DEL REPRESENTANTE LEGAL DEL PROPONENTE"), que
// son los MISMOS datos que cualquier otro anexo de identificación (perfil_empresa/
// perfil_representante_legal). Pedido explícito del usuario: "proponente" es lo mismo que
// "oferente", son los mismos datos, y están en la ficha.
test('sección UTP: los campos sueltos (A/B/C) son del proponente por defecto; la tabla de integrantes no (regla 6-ago-2026)', () => {
  const xml = NS
    + p('ANEXO N° 1 - A')
    + p('FORMATO IDENTIFICACIÓN UNION TEMPORAL DE PROVEEDORES (SOLO SI CORRESPONDE)')
    + p('A. NOMBRE COMPLETO DEL PROPONENTE:') + p('')
    + p('B. ROL UNICO TRIBUTARIO') + p('')
    + p('C. NOMBRE Y RUT DEL REPRESENTANTE LEGAL DEL PROPONENTE:') + p('')
    + p('D. IDENTIFICACION DE MIEMBROS UNION DE PROVEEDORES')
    + tabla(
      fila('Nombre o Razón Social', 'Representante Legal', 'RUT', 'Domicilio', 'Correo Electrónico'),
      fila('', '', '', '', ''),
    )
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);
  const etiquetas = analisis.candidatosCelda.map(c => c.etiqueta);

  // A, B y C siguen siendo candidatos Y no quedan marcados soloManual — se autocompletan normal.
  for (const esperada of ['NOMBRE COMPLETO DEL PROPONENTE', 'ROL UNICO TRIBUTARIO', 'NOMBRE Y RUT DEL REPRESENTANTE LEGAL DEL PROPONENTE']) {
    const c = analisis.candidatosCelda.find(x => x.etiqueta.includes(esperada));
    assert.ok(c, `"${esperada}" debe seguir siendo candidato: ${JSON.stringify(etiquetas)}`);
    assert.ok(!analisis.indicesSoloManual.has(c!.indice), `"${esperada}" no debe quedar soloManual (es el proponente mismo)`);
  }

  // La tabla de integrantes SIGUE excluida — su columna no dice "proponente" ni "tercero", pero
  // es una estructura repetida (una fila por integrante): datos de OTRAS empresas que la ficha no
  // tiene.
  const columnaMiembro = analisis.candidatosCelda.find(c => c.etiqueta.includes('Nombre o Razón Social'));
  assert.ok(columnaMiembro, 'la tabla de integrantes debe seguir detectándose (para mostrarla)');
  assert.ok(analisis.indicesSoloManual.has(columnaMiembro!.indice), 'pero queda soloManual — son datos de otra empresa');
});

// "Nombre de la Unión Temporal de Proveedores: ______" es un CAMPO, no el título de una sección.
test('un párrafo con su propio blanco no abre una sección', () => {
  const { xml: norm } = normalizarParaIds(NS + p('Nombre de la Unión Temporal de Proveedores: ___________') + FIN);
  assert.equal(detectarSecciones(listarParrafos(norm)).length, 0);
});

// Bloque de firma real: raya + leyenda. La leyenda NO es la etiqueta del párrafo vacío que le
// sigue (que es espaciado): tomarla como tal estampaba una segunda firma encima del espaciado.
test('la leyenda de una firma no genera un campo fantasma (regresión 3 firmas apiladas)', () => {
  const xml = NS
    + p('____________________________')
    + p('Firma del Oferente o Represente Legal.')
    + p('')
    + p('Antofagasta,________________')
    + p('')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = detectarCandidatosCelda(listarParrafos(norm)).map(c => c.etiqueta);
  assert.equal(etiquetas.filter(e => /Firma del Oferente/i.test(e)).length, 0,
    `la leyenda de firma no es un campo: ${JSON.stringify(etiquetas)}`);
  assert.equal(etiquetas.filter(e => /Antofagasta/i.test(e)).length, 0,
    `un párrafo con su propio blanco tampoco: ${JSON.stringify(etiquetas)}`);

  const analisis = analizarAnexo(norm);
  assert.equal(analisis.lineasFirma.length, 1, 'una sola línea de firma, la de la raya');
});

// El acta de capacitación trae una columna "Firma" para los asistentes y dos bloques de cierre:
// el del proveedor (nuestro) y el de la universidad (ajeno). Estampar la firma escaneada en los
// tres es falso.
test('solo se firma donde la etiqueta dice que la firma es nuestra', () => {
  const xml = NS + tabla(
    fila('Bloque', 'Para uso exclusivo Proveedor Adjudicado', 'Para uso exclusivo Universidad de Antofagasta', 'Otro'),
    fila('Firma:', '', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);
  const contextos = analisis.lineasFirma.map(f => f.contexto);
  assert.ok(contextos.some(c => /Proveedor Adjudicado/i.test(c)), `debe firmar el bloque del proveedor: ${JSON.stringify(contextos)}`);
  assert.equal(contextos.filter(c => /Universidad/i.test(c)).length, 0,
    `no se firma el bloque ajeno: ${JSON.stringify(contextos)}`);
  // Y la celda ajena tampoco vuelve al flujo de texto, donde se rellenaba con un cargo inventado.
  assert.equal(analisis.candidatosCelda.filter(c => /firma/i.test(c.etiqueta)).length, 0);
});

// BUG REAL (1426039-8-LE26, 10-ago-2026): la leyenda pide TRES cosas ("Nombre, RUT y Firma
// Representante Legal") — antes solo existía pideNombre, así que el RUT que la leyenda pide
// explícito no se detectaba y nunca se escribía en el documento generado (ver anexos-rellenar.ts,
// que ahora lee pideRut para agregar representante_rut como línea aparte bajo la imagen).
test('la leyenda "Nombre, RUT y Firma..." marca pideNombre Y pideRut (regresión 1426039-8-LE26)', () => {
  const xml = NS
    + p('____________________________________')
    + p('Nombre, RUT y Firma Representante Legal')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);
  const linea = analisis.lineasFirma.find(f => /Representante Legal/i.test(f.contexto));
  assert.ok(linea, `no se encontró la línea de firma: ${JSON.stringify(analisis.lineasFirma)}`);
  assert.equal(linea!.pideNombre, true, 'debe pedir nombre');
  assert.equal(linea!.pideRut, true, 'debe pedir RUT');
});

// BUG REAL (1426039-8-LE26, 10-ago-2026): en esta plantilla la "línea" no es texto ni un borde de
// PÁRRAFO — es el borde SUPERIOR de la CELDA de tabla donde vive la leyenda misma, heredado del
// borde general de la tabla (la celda de al lado anula sus 4 bordes; la de la leyenda solo anula
// izquierda/abajo/derecha, así que el de arriba queda visible). Sin reconocer esto, la firma
// terminaba en la fila de ABAJO (una celda vacía separada, pensada como relleno), lejos de la
// línea real — con este fix se estampa en la MISMA celda de la leyenda, justo debajo del borde.
test('línea de firma = borde superior de celda de tabla (no texto, no borde de párrafo) (regresión 1426039-8-LE26)', () => {
  const xml = NS + '<w:tbl><w:tblPr><w:tblBorders>'
    + '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '</w:tblBorders></w:tblPr>'
    + '<w:tr>'
    + '<w:tc><w:tcPr><w:tcBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tcBorders></w:tcPr><w:p/></w:tc>'
    + '<w:tc><w:tcPr><w:tcBorders><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tcBorders></w:tcPr>'
    + p('Nombre, RUT y Firma Representante Legal') + '</w:tc>'
    + '</w:tr>'
    + '<w:tr><w:tc><w:tcPr><w:tcBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tcBorders></w:tcPr><w:p/></w:tc></w:tr>'
    + '</w:tbl>' + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);
  const linea = analisis.lineasFirma.find(f => /Representante Legal/i.test(f.contexto));
  assert.ok(linea, `no se encontró la línea de firma: ${JSON.stringify(analisis.lineasFirma)}`);
  assert.equal(linea!.contexto, 'Nombre, RUT y Firma Representante Legal');
  assert.equal(linea!.sinRaya, true, 'se estampa DENTRO de la celda de la leyenda, sin raya que limpiar');
  assert.equal(linea!.paraIdLeyenda, undefined, 'la leyenda y el lugar de la firma son EL MISMO párrafo');
});

// BUG REAL (2905-36-LR26, Municipalidad de Lanco, reportado por el usuario con dos capturas: "solo
// tengo problemas con la firma en este"): MISMO patrón que 1426039-8-LE26 arriba (leyenda en una
// celda con borde superior visible), pero la leyenda viene escrita LETRA POR LETRA, separada por un
// espacio ("F I R M A    O F E R E N T E") — la forma en que este organismo tipografía sus
// encabezados. Ni RE_LEYENDA_FIRMA_SOLA ni esEtiquetaDeCampo (13 "palabras" de una letra cada una,
// sobre el tope de 9) reconocían esto como una leyenda de firma: el bloque quedaba invisible y la
// imagen terminaba estampada por un heurístico más débil, superpuesta con la fecha en la celda de
// al lado — justo lo que se ve en el PDF exportado que trajo el usuario.
test('línea de firma con la leyenda escrita LETRA POR LETRA ("F I R M A   O F E R E N T E") (regresión 2905-36-LR26)', () => {
  const xml = NS + '<w:tbl><w:tblPr><w:tblBorders>'
    + '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '</w:tblBorders></w:tblPr>'
    + '<w:tr>'
    + '<w:tc><w:tcPr><w:tcBorders><w:top w:val="nil"/></w:tcBorders></w:tcPr><w:p/></w:tc>'
    + '<w:tc><w:tcPr></w:tcPr>'
    + p('F I R M A    O F E R E N T E') + p('') + p('') + '</w:tc>'
    + '</w:tr>'
    + '</w:tbl>' + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);
  assert.equal(analisis.lineasFirma.length, 1, `no se encontró la línea de firma: ${JSON.stringify(analisis.lineasFirma)}`);
  assert.equal(analisis.lineasFirma[0].sinRaya, true, 'se estampa DENTRO de la celda de la leyenda, sin raya que limpiar');
  // El contexto guardado/mostrado es el texto ORIGINAL, con sus espacios intactos — solo la
  // CONDICIÓN de detección usa la versión "sin letras espaciadas" (regresión encontrada después:
  // mostrar el texto colapsado unía "FIRMA" y "OFERENTE" en una sola palabra sin espacio cuando el
  // hueco entre palabras es del mismo ancho que el hueco entre letras).
  assert.equal(analisis.lineasFirma[0].contexto, 'F I R M A    O F E R E N T E');
});

// BUG REAL (regresión del fix anterior, mismo organismo, OTRO documento — reportado por el usuario
// con captura: "no es la misma letra ni el mismo formato... FIRMAOFERENTE" pegado sin espacio en la
// vista previa): cuando el espacio entre "FIRMA" y "OFERENTE" es de UN SOLO carácter (igual que el
// que separa cada letra suelta, sin el hueco más ancho del caso de arriba), la primera versión de
// este fix mostraba las dos palabras UNIDAS sin espacio — porque usaba el texto YA colapsado
// también para lo que se guarda como contexto, no solo para decidir si es una leyenda de firma.
test('línea de firma letra por letra CON UN SOLO ESPACIO entre palabras: se detecta, pero el contexto mostrado conserva el original (regresión del fix de 2905-36-LR26)', () => {
  const xml = NS + '<w:tbl><w:tblPr><w:tblBorders>'
    + '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '</w:tblBorders></w:tblPr>'
    + '<w:tr>'
    + '<w:tc><w:tcPr><w:tcBorders><w:top w:val="nil"/></w:tcBorders></w:tcPr><w:p/></w:tc>'
    + '<w:tc><w:tcPr></w:tcPr>'
    + p('F I R M A O F E R E N T E') + p('') + p('') + '</w:tc>'
    + '</w:tr>'
    + '</w:tbl>' + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);
  assert.equal(analisis.lineasFirma.length, 1, `no se encontró la línea de firma: ${JSON.stringify(analisis.lineasFirma)}`);
  // NUNCA "FIRMAOFERENTE" pegado — el contexto es siempre el texto tal cual vino del documento.
  assert.equal(analisis.lineasFirma[0].contexto, 'F I R M A O F E R E N T E');
});

// El motor 100% IA (anexos-ia-motor.ts) reemplazó el diccionario, pero el guardarraíl
// anti-invención sigue siendo obligatorio: la IA elige el valor y, ante la duda, puede
// "mejorarlo" o inventar uno parecido — regresión real (diseño anterior): a "CIUDAD" le asignó
// el correo de pagos y el anexo salía con un email escrito en la casilla de la ciudad. Ahora la
// condición es más simple y más dura: el valor propuesto tiene que existir LITERAL en la ficha
// (normalizado), sea cual sea el campo — si no existe, se descarta sin importar qué tan
// plausible suene la etiqueta.
test('valorExisteEnFicha descarta valores inventados por la IA (regresión CIUDAD → banco_email)', () => {
  const empresa: EmpresaCampos = {
    razon_social: 'Inversiones Claro ARZ SPA', rut: '76.902.659-2', direccion: 'Barros Arana N°492',
    region: 'Región del Bío Bío', giro: 'Venta de Maquinaria', tipo_persona_juridica: 'SpA',
    fecha_sociedad: null, fecha_escritura: null, notaria: null, numero_repertorio: null, fojas_numero_anio: null,
    representante_nombre: 'Santiago López', representante_rut: '15.875.453-3', representante_cargo: 'Ingeniero',
    email1: 'ventas@grupoica.cl', telefono1: '+569 3146 2445',
    banco_tipo_cuenta: 'Cuenta corriente', banco_numero: '921197332', banco_nombre: 'Banco Security',
    banco_email: 'pagos@grupoica.cl', banco_titular_nombre: null, banco_titular_rut: null, firma_url: null, timbre_url: null,
  };
  // Inventado / de otro dominio por completo: no existe en ningún campo de la ficha.
  assert.equal(valorExisteEnFicha('Concepción', empresa), false);
  assert.equal(valorExisteEnFicha('Chile', empresa), false);
  // …sin bloquear los valores que SÍ son reales, aunque vengan con distinta puntuación/mayúsculas.
  assert.equal(valorExisteEnFicha('ventas@grupoica.cl', empresa), true);
  assert.equal(valorExisteEnFicha('76902659-2', empresa), true);
  assert.equal(valorExisteEnFicha('SANTIAGO LOPEZ', empresa), true);
});

// "Nombre o Razón Social       :" y "RUT:" del FORMULARIO N°2 son párrafos sueltos sin celda ni
// subrayado: el valor va escrito a continuación, en la misma línea.
test('campo "Etiqueta:" con el valor en la misma línea (regresión FORMULARIO N°2)', () => {
  const xml = NS + p('Nombre o Razón Social               :') + p('RUT:') + p('otra cosa') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).camposConDosPuntos.map(c => c.etiqueta);
  assert.deepEqual(etiquetas, ['Nombre o Razón Social', 'RUT']);

  const objetivo = analizarAnexo(norm).camposConDosPuntos[1];
  const relleno = rellenarFinDeParrafo(norm, objetivo.paraId, '78.388.175-6');
  assert.match(relleno, /RUT:<\/w:t><\/w:r><w:r>[\s\S]*?78\.388\.175-6/,
    'el valor se agrega al final del MISMO párrafo');
  assert.equal((relleno.match(/<w:p\b/g) || []).length, (norm.match(/<w:p\b/g) || []).length,
    'nunca cambia el conteo de párrafos');
});

// BUG REAL (1057472-89-LE26, ANEXO N°1): "CONTACTO DEL PROPONENTE:" es el título de la fila que
// abre ese bloque dentro de la tabla de identificación (1 sola celda mergeada, igual que "DATOS
// DEL PROPONENTE:" y "REPRESENTANTE LEGAL:" que comparten la misma tabla) — terminaba tomado como
// candidato del patrón 5 ("Etiqueta:" con el valor en la misma línea) y la IA le pegaba el nombre
// del contacto al final del TÍTULO de la sección, en vez de dejarlo intacto.
test('el título de una fila de tabla mergeada nunca es candidato del patrón "Etiqueta:" (regresión 1057472-89-LE26)', () => {
  const xml = NS + tabla(
    fila('CONTACTO DEL PROPONENTE:'),
    fila('Nombre completo', ''),
    fila('Cargo o función', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).camposConDosPuntos.map(c => c.etiqueta);
  assert.equal(etiquetas.includes('CONTACTO DEL PROPONENTE'), false,
    `el título de la fila no debe ofrecerse como campo suelto: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (1426039-8-LE26, 10-ago-2026, ANEXO N°5): "NOMBRE O RAZÓN SOCIAL: " y "R.U.T: " venían
// cada una en su PROPIA fila de tabla de 1 sola celda (una tabla de una sola columna, sin ninguna
// fila de 2+ celdas al lado) — la regla de arriba, pensada para un título REDUNDANTE con datos
// reales en las filas siguientes, las descartaba igual aunque acá cada fila de 1 celda ES el
// campo completo (el valor se escribe pegado al final, "NOMBRE O RAZÓN SOCIAL: Inversiones..."),
// sin ninguna fila de repuesto que las vuelva innecesarias. Nombre y RUT — los dos datos más
// básicos que hay — desaparecían sin dejar ni una casilla, ni auto ni pendiente.
test('tabla de una sola columna: cada fila de 1 celda ES un campo, no un título (regresión 1426039-8-LE26)', () => {
  const xml = NS + tabla(
    fila('NOMBRE O RAZÓN SOCIAL:'),
    fila('R.U.T:'),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).camposConDosPuntos.map(c => c.etiqueta);
  assert.ok(etiquetas.includes('NOMBRE O RAZÓN SOCIAL'), `falta razón social: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.includes('R.U.T'), `falta RUT: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (1057472-89-LE26, ANEXO N°2): "El proponente que suscribe, declara lo siguiente:" va
// seguido de un párrafo vacío de espaciado y luego la lista de declaraciones (a, b, c...) con
// numeración AUTOMÁTICA de Word (<w:numPr> — el "a)" nunca es texto literal en el XML). El patrón 1
// tomaba el espaciado por un blanco a llenar y la casilla quedaba pendiente con un motivo inventado
// por la IA, cuando en realidad no hay ningún dato que pedir ahí.
test('"Etiqueta:" antes de una lista numerada de Word no es un campo (regresión 1057472-89-LE26 ANEXO N°2)', () => {
  const xml = NS
    + p('El proponente que suscribe, declara lo siguiente:')
    + '<w:p/>'
    + '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Haber estudiado las bases.</w:t></w:r></w:p>'
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);
  assert.equal(etiquetas.some(e => e.includes('declara lo siguiente')), false,
    `el enunciado antes de una lista numerada no debe ofrecerse como campo: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (1057472-89-LE26, ANEXO N°4, "ESPECIFICACIONES TÉCNICAS"): la fila que abre cada ítem
// trae Nº + descripción en celdas normales MÁS una celda combinada (gridSpan) con el rótulo
// "Requisitos excluyentes:" — sus celdas SÍ tienen texto, así que se tomaba por el encabezado real
// (en vez de la fila 0, con los 6 nombres de columna). Con ese encabezado falso de 3 columnas, cada
// fila de requisito (con sus 6 celdas reales, 3 vacías: Cumple/Catálogo/Observaciones) se colapsaba
// contra solo 3 columnas y esas 3 casillas quedaban sin input — exactamente lo que no dejaba
// rellenar al usuario.
test('fila de ítem con celda combinada (gridSpan) no es el encabezado (regresión 1057472-89-LE26 ANEXO N°4)', () => {
  const celdaCombinada = (texto: string, span: number) =>
    `<w:tc><w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr>${p(texto)}</w:tc>`;
  const xml = NS + tabla(
    fila('ÍTEM', 'DESCRIPCIÓN PRODUCTO', 'ESPECIFICACIONES TÉCNICAS', 'Cumple (Sí/No)', 'Catálogo', 'Observaciones'),
    `<w:tr>${celda('1')}${celda('Butacas clínicas')}${celdaCombinada('Requisitos excluyentes:', 4)}</w:tr>`,
    fila('', '', '1.Ofrece butacas con ruedas', '', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);

  const tablas = extraerTablasCrudo(norm);
  const tablaSpecs = tablas.find(t => t.filas[0]?.celdas[0]?.texto === 'ÍTEM');
  assert.ok(tablaSpecs, 'no se encontró la tabla de especificaciones');
  const filaRequisito = tablaSpecs!.filas.find(f => f.celdas.some(c => c.texto.includes('Ofrece butacas')));
  assert.ok(filaRequisito, `no se encontró la fila del requisito: ${JSON.stringify(tablaSpecs!.filas)}`);
  assert.equal(filaRequisito!.celdas.length, 6,
    `la fila debe conservar sus 6 columnas, no colapsarse: ${JSON.stringify(filaRequisito)}`);
  // Cumple / Catálogo / Observaciones (columnas 3, 4 y 5) deben seguir siendo celdas vacías con su
  // propio indiceGlobal — es decir, casillas que el usuario SÍ puede rellenar.
  for (const col of [3, 4, 5]) {
    assert.ok(filaRequisito!.celdas[col].indiceGlobal != null,
      `columna ${col} (Cumple/Catálogo/Observaciones) debe quedar como casilla vacía rellenable: ${JSON.stringify(filaRequisito!.celdas[col])}`);
  }

  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);
  for (const esperada of ['Cumple (Sí/No)', 'Catálogo', 'Observaciones']) {
    assert.ok(etiquetas.some(e => e.includes(esperada)), `falta candidato para "${esperada}": ${JSON.stringify(etiquetas)}`);
  }
});

// BUG REAL (2908-16-LE26, 10-ago-2026): la tabla de identificación del oferente más común que
// existe usa gridSpan para repartir el ANCHO entre dos columnas REALES ("NOMBRE O RAZÓN SOCIAL DEL
// OFERENTE" | "RUT EMPRESA"), cada una fusionando varias columnas de la grilla — DISTINTO del
// gridSpan del test de arriba (una celda-cajón que fusiona VARIAS columnas conceptuales en una
// sola, "Requisitos excluyentes:"). Con la regla vieja ("cualquier gridSpan → nunca encabezado"),
// la tabla entera se descartaba y caía al patrón 1 (celda simple: etiqueta + el ÚNICO párrafo
// vacío siguiente) — como las DOS etiquetas viven en la MISMA fila, "NOMBRE..." nunca se
// emparejaba con nada (su "siguiente" párrafo es "RUT EMPRESA", que no está vacío) y "RUT EMPRESA"
// terminaba emparejado con la celda vacía que en realidad estaba bajo "NOMBRE...". Razón social se
// perdía sin ni siquiera quedar pendiente; RUT se escribía en la celda equivocada.
test('tabla de identificación con encabezado ancho por gridSpan: se detecta y se autocompleta (regresión 2908-16-LE26)', () => {
  const celdaAncha = (texto: string, span: number) =>
    `<w:tc><w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr>${p(texto)}</w:tc>`;
  const xml = NS + tabla(
    `<w:tr>${celdaAncha('NOMBRE O RAZÓN SOCIAL DEL OFERENTE', 5)}${celdaAncha('RUT EMPRESA', 2)}</w:tr>`,
    `<w:tr>${celdaAncha('', 5)}${celdaAncha('', 2)}</w:tr>`,
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(norm);
  const etiquetas = a.candidatosCelda.map(c => c.etiqueta);
  assert.ok(etiquetas.includes('NOMBRE O RAZÓN SOCIAL DEL OFERENTE'), `falta razón social: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.includes('RUT EMPRESA'), `falta RUT: ${JSON.stringify(etiquetas)}`);
  for (const c of a.candidatosCelda.filter(c => etiquetas.includes(c.etiqueta))) {
    assert.ok(!a.indicesSoloManual.has(c.indice),
      `una tabla de UNA sola fila de datos (identificación propia, no una lista de terceros) sí debe poder autocompletarse: ${c.etiqueta}`);
  }
});

// Misma forma (gridSpan de ancho) pero con VARIAS filas de datos: sigue siendo una LISTA de
// entidades desconocidas (no la identificación de una sola), así que sigue solo manual — el fix de
// arriba no debe reabrir el bug original (RUT de la tabla de asistentes rellenado con el nuestro).
test('tabla con gridSpan de ancho pero VARIAS filas de datos: sigue solo manual (no es un formulario de una sola entidad)', () => {
  const celdaAncha = (texto: string, span: number) =>
    `<w:tc><w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr>${p(texto)}</w:tc>`;
  const xml = NS + tabla(
    `<w:tr>${celdaAncha('Nombre', 5)}${celdaAncha('RUT', 2)}</w:tr>`,
    `<w:tr>${celdaAncha('', 5)}${celdaAncha('', 2)}</w:tr>`,
    `<w:tr>${celdaAncha('', 5)}${celdaAncha('', 2)}</w:tr>`,
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(norm);
  const rut = a.candidatosCelda.filter(c => c.etiqueta === 'RUT');
  assert.equal(rut.length, 2, `una casilla de RUT por fila de datos: ${JSON.stringify(a.candidatosCelda.map(c => c.etiqueta))}`);
  for (const c of rut) {
    assert.ok(a.indicesSoloManual.has(c.indice), 'una LISTA de varias filas (varias entidades) nunca se autocompleta sola, tenga o no gridSpan');
  }
});

// ── Anexo de OFERTA ECONÓMICA: la fila la nombra su producto, no su celda más larga ──────────
// REGRESIÓN 539119-76-LP26 ("los anexos donde hay que poner precio no los detecta"): en el ANEXO
// N°3, la fila "5 | MASA DE PIZZA | 1 BOLSA CON 2 UNIDADES | ___" se etiquetaba con la UNIDAD DE
// MEDIDA porque ese texto es más largo que el nombre del producto. Esa etiqueta es la que después
// se cruza contra el costeo, así que la fila perdía su precio: "MASA DE PIZZA" está en el costeo,
// "1 BOLSA CON 2 UNIDADES" no.
test('la etiqueta de una fila de precios sale de la columna descriptiva, no de la más larga', () => {
  const xml = NS + tabla(
    fila('N°', 'PRODUCTOS', 'UNIDAD DE MEDIDA', 'VALOR UNITARIO OFERTADO NETO'),
    fila('1', 'EMPANADA PINO', 'UNIDAD', ''),
    fila('5', 'MASA DE PIZZA', '1 BOLSA CON 2 UNIDADES', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);

  assert.ok(etiquetas.includes('MASA DE PIZZA — VALOR UNITARIO OFERTADO NETO'),
    `la fila debe nombrarse por el producto: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.includes('EMPANADA PINO — VALOR UNITARIO OFERTADO NETO'),
    `la fila con unidad corta tampoco debe cambiar: ${JSON.stringify(etiquetas)}`);
});

// ── Tabla ANIDADA dentro de una celda de otra tabla — regresión del regex no-greedy ──────────
// El regex `<w:tbl…>[\s\S]*?<\/w:tbl>` que usaban las 5 funciones de anexos-detectar.ts que
// examinan tablas cerraba la tabla EXTERIOR en el PRIMER </w:tbl> que encontraba — el de la tabla
// ANIDADA dentro de una celda — así que TODO lo que viene después de la anidada (más filas de la
// exterior, y cualquier tabla HERMANA que venga más adelante en el documento) podía quedar mal
// delimitado o mezclado con contenido ajeno. Ahora esas funciones usan iterarTablas (anexos-docx.ts,
// que cuenta anidamiento con pila vía finDeTabla) para encontrar el RANGO de cada tabla — esto es lo
// que se arregló y se prueba acá.
//
// LÍMITE CONOCIDO, a propósito no cubierto por este fix: la extracción de FILAS/CELDAS *dentro* de
// una tabla (`<w:tr>…</w:tr>` / `<w:tc>…</w:tc>`, no-greedy en varios puntos del archivo) tiene la
// MISMA clase de problema un nivel más abajo — si la tabla exterior en sí trae una anidada dentro
// de una de sus celdas, esa fila de la exterior sale con datos mezclados de la anidada. No hay
// ningún caso real documentado de esto (a diferencia del de arriba, que sí tiene un caso real —
// "Formularios.docx" — y motivó el finDeTabla original en anexos-dividir.ts); arreglarlo bien exige
// la misma lógica de "saltar tablas anidadas" aplicada a filas y celdas en ~11 puntos del archivo,
// con sus propios fixtures reales antes de tocarlo — se deja pendiente a propósito, documentado acá
// en vez de arreglado a medias.
test('tabla con OTRA tabla anidada en una celda: la tabla exterior y la anidada salen como DOS entidades propias (regresión finDeTabla/iterarTablas)', () => {
  const filaConAnidada = '<w:tr>'
    + '<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr>'
      + '<w:tbl><w:tblPr/><w:tr><w:tc><w:tcPr/><w:p><w:r><w:t>interna</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
      + '<w:p><w:r><w:t>2</w:t></w:r></w:p>'
    + '</w:tc>'
    + celda('Producto con tabla anidada en su celda')
    + celda('')
    + '</w:tr>';
  const xml = NS + `<w:tbl><w:tblPr/>${fila('N°', 'PRODUCTO', 'PRECIO NETO')}${filaConAnidada}</w:tbl>` + FIN;
  const { xml: norm } = normalizarParaIds(xml);

  // Antes del fix esto producía UN solo match corrupto (mezcla de exterior truncada + anidada) en
  // vez de dos tablas limpias — extraerTablasCrudo comparte la misma delimitación que las otras 4
  // funciones, así que probarlo acá cubre a las 5.
  const tablas = extraerTablasCrudo(norm);
  assert.equal(tablas.length, 2, `la exterior y la anidada deben salir como DOS tablas propias: ${JSON.stringify(tablas)}`);
  assert.equal(tablas[0].indicePrimero, 0, 'la tabla exterior empieza en el encabezado (párrafo 0)');
  assert.equal(tablas[1].indicePrimero, 3, 'la tabla anidada se reconoce por separado, desde su propio primer párrafo ("interna")');
});

// El caso que sí tiene un disparador real (ver el comentario de arriba): una tabla HERMANA que
// viene DESPUÉS, en el documento, de una tabla con una anidada adentro — antes, el corte prematuro
// de la exterior podía arrastrar basura hasta la siguiente tabla real. Con iterarTablas, la
// hermana se sigue viendo limpia y completa, con su propio candidato detectable.
test('una tabla hermana DESPUÉS de una con anidada adentro se sigue detectando limpia', () => {
  const filaConAnidada = '<w:tr>'
    + '<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr>'
      + '<w:tbl><w:tblPr/><w:tr><w:tc><w:tcPr/><w:p><w:r><w:t>interna</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
      + '<w:p><w:r><w:t>2</w:t></w:r></w:p>'
    + '</w:tc>'
    + celda('Producto con tabla anidada en su celda')
    + '</w:tr>';
  const xml = NS
    + `<w:tbl><w:tblPr/>${fila('N°', 'PRODUCTO')}${filaConAnidada}</w:tbl>`
    + tabla(fila('NOMBRE O RAZÓN SOCIAL', 'RUT'), fila('', ''))
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);

  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);
  assert.ok(etiquetas.some(e => e.includes('RUT')),
    `la tabla hermana (después de la que tiene la anidada) debe seguir dando su candidato: ${JSON.stringify(etiquetas)}`);
});

// Segunda mitad del mismo bug: aunque la etiqueta sea correcta, el cruce con el costeo solo se
// intentaba si la columna se llamaba EXACTAMENTE "precio unitario" / "valor unitario" / "monto
// unitario". El anexo real dice "VALOR UNITARIO OFERTADO NETO" y quedaba fuera, así que
// matchearPreciosConIA cortaba en la primera línea con cero candidatos.
test('esCandidatoDePrecioUnitario reconoce los encabezados reales y sigue excluyendo los totales', () => {
  for (const columna of [
    'VALOR UNITARIO OFERTADO NETO',   // 539119-76-LP26 ANEXO N°3 línea 2
    'PRECIO NETO',                    // 539119-76-LP26 ANEXO N°3 línea 1
    'Precio unitario',
    'PRECIO UNITARIO NETO',
    'Monto unitario (sin IVA)',
    'Valor Unitario',
    'PRECIO',
  ]) {
    assert.equal(esCandidatoDePrecioUnitario(`EMPANADA PINO — ${columna}`), true, `debería aceptar "${columna}"`);
  }

  // La columna TOTAL nunca se autocompleta (la cantidad del Word no tiene por qué ser la del
  // costeo), y una columna que no habla de plata tampoco entra. Los casos con "unitario" Y "total"
  // (o "con IVA") son los que importan: solo se rechazan si la exclusión funciona de verdad — sin
  // ellos el test pasaba igual por el camino del encabezado neutro, y así se coló el bug del
  // cuantificador (`totales?` = "totale"+"s"?, que nunca calzó con "total").
  for (const columna of [
    'PRECIO TOTAL', 'VALOR TOTAL', 'TOTAL NETO', 'MONTO TOTAL OFERTADO', 'SUBTOTAL',
    'CANTIDAD', 'UNIDAD DE MEDIDA', 'PLAZO DE ENTREGA', 'IVA 19%',
    // Todos estos existen tal cual en los anexos ya descargados:
    'Precio Unitario Total (Neto )',                                   // dice unitario Y total
    'VALOR TOTAL CON IVA',                                             // total, aunque diga con IVA
    'Precio unitario BRUTO (Precio unitario neto + IVA)',              // neto Y bruto en el mismo rótulo: queda al equipo
    'PRECIO MÁXIMO DISPONIBLE (INCLUYE IMPUESTOS Y FLETE) POR UNIDAD', // presupuesto del organismo
  ]) {
    assert.equal(esCandidatoDePrecioUnitario(`EMPANADA PINO — ${columna}`), false, `NO debería aceptar "${columna}"`);
  }

  // Unitario CON IVA: es candidata, pero marcada para escribir neto × 1,19 (4844-24-LE26, Anexo N°5).
  for (const columna of [
    'Valor Unitario (Impuestos incluidos)', 'VALOR UNITARIO CON IVA $', 'VALOR UNITARIO CON IVA', 'Valor bruto',
  ]) {
    assert.equal(esCandidatoDePrecioUnitario(`EMPANADA PINO — ${columna}`), true, `debería aceptar "${columna}"`);
    assert.equal(esPrecioUnitarioConIva(`EMPANADA PINO — ${columna}`), true, `"${columna}" pide el valor con IVA`);
  }
  for (const columna of ['PRECIO UNITARIO NETO', 'Monto unitario (sin IVA)', 'Precio unitario']) {
    assert.equal(esPrecioUnitarioConIva(`EMPANADA PINO — ${columna}`), false, `"${columna}" va neto`);
  }

  // Y estos SÍ, sacados del mismo corpus.
  for (const columna of ['Costo Unitario Neto', 'Valor Neto precio unitario ($) (*)', 'Valor Unitario (Sin IVA)', 'Precio Unitario Neto (CLP)']) {
    assert.equal(esCandidatoDePrecioUnitario(`EMPANADA PINO — ${columna}`), true, `debería aceptar "${columna}"`);
  }

  // Sin la forma "<ítem> — <columna>" no hay tabla de precios que cruzar.
  assert.equal(esCandidatoDePrecioUnitario('PRECIO UNITARIO'), false);
});

// ── TOTAL NETO / IVA / TOTAL IVA INCLUIDO al pie de la tabla de precios (539119-76-LP26) ─────
// Con los precios ya puestos desde el costeo, estas tres casillas quedaban vacías y había que
// sumar 33 números a mano. El costeo no trae estos totales: se calculan de la propia columna.
test('totales al pie: suma la columna, aplica el IVA que declara la fila y cuadra a la vista', () => {
  const xml = NS + tabla(
    fila('N°', 'PRODUCTOS', 'UNIDAD DE MEDIDA', 'VALOR UNITARIO OFERTADO NETO'),
    fila('1', 'EMPANADA PINO', 'UNIDAD', ''),
    fila('2', 'MASA DE PIZZA', '1 BOLSA', ''),
    fila('TOTAL NETO', '', '', ''),
    fila('IVA 19%', '', '', ''),
    fila('TOTAL IVA INCLUIDO', '', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);
  // Los índices de las dos celdas de precio, en orden de aparición.
  const preciosIdx = tablas[0].filas.slice(1, 3).map(f => f.celdas[3].indiceGlobal!);
  const valores = new Map([[preciosIdx[0], 3941], [preciosIdx[1], 6531]]);

  const rellenos = calcularTotalesAlPie(tablas, i => valores.get(i) ?? null);
  const porRotulo = new Map(rellenos.map(r => [r.etiqueta.trim(), r.valor]));
  assert.equal(porRotulo.get('TOTAL NETO'), '10.472', JSON.stringify([...porRotulo]));
  assert.equal(porRotulo.get('IVA 19%'), '1.990');
  // 10.472 + 1.990 = 12.462 exacto: el papel tiene que cuadrar con las dos líneas de arriba.
  assert.equal(porRotulo.get('TOTAL IVA INCLUIDO'), '12.462');

  // Regla dura: si UN ítem quedó sin precio, no se escribe NINGÚN total de esa tabla.
  const incompleto = calcularTotalesAlPie(tablas, i => (i === preciosIdx[0] ? 3941 : null));
  assert.deepEqual(incompleto, [], `con un ítem sin precio no se escribe nada: ${JSON.stringify(incompleto)}`);
});

// "Total" es una MARCA de herramientas muy usada en Chile: filas de ítem reales dicen "marca
// equivalente a: Total" (3825-20-LE26, 2322-27-LE26, 2735-55-LE26). Tomarlas por fila de pie las
// dejaba fuera de la suma Y les escribía el total encima de su precio.
test('totales al pie: una fila de ítem que menciona la marca "Total" no es el pie de la tabla', () => {
  const xml = NS + tabla(
    fila('N°', 'DESCRIPCIÓN', 'CANTIDAD', 'PRECIO UNITARIO'),
    fila('1', 'SIERRA CALADORA, 570w, marca equivalente a: Total', '2', ''),
    fila('2', 'HUINCHA DE MEDIR 10M. Marca equivalente a TOTAL', '10', ''),
    fila('TOTAL NETO', '', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);
  const idx = tablas[0].filas.slice(1, 3).map(f => f.celdas[3].indiceGlobal!);
  const valores = new Map([[idx[0], 50_000], [idx[1], 3_000]]);

  const rellenos = calcularTotalesAlPie(tablas, i => valores.get(i) ?? null);
  assert.equal(rellenos.length, 1, `solo la fila TOTAL NETO es pie: ${JSON.stringify(rellenos)}`);
  assert.equal(rellenos[0].etiqueta.trim(), 'TOTAL NETO');
  // Y las dos sierras/huinchas entraron a la suma con su cantidad: 2×50.000 + 10×3.000 = 130.000.
  assert.equal(rellenos[0].valor, '130.000');
});

// Una fila de pie con TRES casillas vacías (neto | IVA | total en la misma fila) es ambigua: no
// hay forma de saber cuál es cuál, y adivinar escribe un número donde no va.
test('totales al pie: fila de pie con más de una casilla vacía se deja al humano', () => {
  const xml = NS + tabla(
    fila('N°', 'PRODUCTO', 'PRECIO NETO'),
    fila('1', 'PAN AMASADO', ''),
    fila('Total Neto IVA Total con IVA', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);
  const idx = tablas[0].filas[1].celdas[2].indiceGlobal!;
  assert.deepEqual(calcularTotalesAlPie(tablas, i => (i === idx ? 1689 : null)), []);
});

// Los rótulos de acá salieron de auditar los 300 anexos .docx ya descargados — no son inventados.
test('pareceFilaDePie: rótulos reales del corpus, a favor y en contra', () => {
  const c = (texto: string) => ({ texto, indiceGlobal: null, anchoPct: null, ultimoParaId: null, indicesParrafos: [] }) as any;

  for (const rotulo of [
    'TOTAL NETO', 'IVA 19%', 'TOTAL IVA INCLUIDO', 'IMPUESTO AL VALOR AGREGADO 19%',
    'Total Valor Neto (*)', 'TOTAL IVA INC.', 'VALOR NETO TOTAL (*) $', 'VALOR TOTAL (**) $',
    'Total a ofertar $', 'TOTAL C/IVA $', 'VALOR TOTAL, IMPUESTOS INCLUIDOS $',
    'TOTAL NETO DE LA CONTRATACIÓN', 'I.V.A (19%) $ ___________ .-',
    'SUMATORIA TOTAL NETA (ÍTEM I + ÍTEM II) $ ___________ .-',
  ]) {
    assert.equal(pareceFilaDePie([c(rotulo)], rotulo), true, `debería ser pie de tabla: "${rotulo}"`);
  }

  for (const rotulo of [
    // "Total" es marca de herramientas: estas son filas de ÍTEM, no el pie.
    '2 UNIDAD Se solicita SIERRA CALADORA, 570w, marca equivalente a: Total',
    'HUINCHA DE MEDIR, 10MX25MM. Marca equivalente a TOTAL',
    '18 LLAVES ALLEN Y TORX TOTAL, CROMO VANADIO 01 SET',
    // Este pide el total escrito EN PALABRAS: el número ahí sería incorrecto.
    'Valor Total de la Oferta IVA incluido (en Palabras):',
    // Un IVA condicional lo decide un humano (puede facturar exento).
    'IVA (si aplicará)',
    'Impuesto (19%) (en caso de facturación exenta, dejar en blanco) $',
  ]) {
    assert.equal(pareceFilaDePie([c(rotulo)], rotulo), false, `NO debería ser pie de tabla: "${rotulo}"`);
  }
});

// Cambio de regla (26-oct-2026, decisión del usuario, 1414396-26-LP26 ANEXO N°5): "IVA" pelado,
// sin porcentaje en ninguna fila, usa el 19% chileno en vez de quedar pendiente.
test('totales al pie: sin porcentaje declarado el IVA usa el 19% chileno', () => {
  const xml = NS + tabla(
    fila('N°', 'PRODUCTO', 'PRECIO NETO'),
    fila('1', 'PAN AMASADO', ''),
    fila('IVA', '', ''),
    fila('TOTAL', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);
  const idx = tablas[0].filas[1].celdas[2].indiceGlobal!;
  const rellenos = calcularTotalesAlPie(tablas, i => (i === idx ? 1689 : null));
  const rotulos = rellenos.map(r => r.etiqueta.trim());

  assert.ok(rotulos.includes('TOTAL'), `el neto sí se calcula: ${JSON.stringify(rellenos)}`);
  assert.equal(rellenos.find(r => r.etiqueta.trim() === 'IVA')?.valor, '321', JSON.stringify(rellenos));
});

// 1414396-26-LP26, ANEXO N°5: adjudicación por línea, el costeo trae solo una de las líneas.
// Antes: precio puesto, total de la línea vacío y ningún total al pie (una línea sin precio
// bloqueaba todo), más tres celdas de relleno por fila de pie ofrecidas como casillas.
test('anexo económico por línea: total por línea, líneas no ofertadas, IVA 19% y relleno del pie', () => {
  const xml = NS + tabla(
    fila('Línea', 'Producto', 'Cantidad(A)', 'Precio Unitario(B)', 'Total Neto(A*B)'),
    fila('Línea 1', 'Agitador de tamices', '1', '', ''),
    fila('Línea 7', 'Horno convector semi industrial', '4', '', ''),
    fila('', '', '', 'Total Neto', ''),
    fila('', '', '', 'IVA', ''),
    fila('', '', '', 'Total Bruto', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);
  const precioHorno = tablas[0].filas[2].celdas[3].indiceGlobal!;
  const valor = (i: number) => (i === precioHorno ? 4_762_352 : null);

  const porLinea = calcularTotalesPorLinea(tablas, valor);
  assert.equal(porLinea.length, 1, JSON.stringify(porLinea));
  assert.equal(porLinea[0].indiceGlobal, tablas[0].filas[2].celdas[4].indiceGlobal);
  assert.equal(porLinea[0].valor, '19.049.408');

  // Sin saber que el costeo está cubierto, la línea 1 sin precio sigue bloqueando el total.
  assert.deepEqual(calcularTotalesAlPie(tablas, valor), []);
  const pie = new Map(calcularTotalesAlPie(tablas, valor, { lineasSinPrecioNoOfertadas: true }).map(r => [r.etiqueta.trim(), r]));
  assert.equal(pie.get('Total Neto')?.valor, '19.049.408');
  assert.equal(pie.get('IVA')?.valor, '3.619.388');
  assert.equal(pie.get('Total Bruto')?.valor, '22.668.796');
  assert.equal(pie.get('Total Neto')?.indiceGlobal, tablas[0].filas[3].celdas[4].indiceGlobal, 'el monto va bajo la columna del total');

  const relleno = celdasDeRellenoDelPie(tablas);
  for (const f of tablas[0].filas.slice(3)) {
    for (const c of f.celdas.slice(0, 3)) assert.ok(relleno.has(c.indiceGlobal!), 'celda a la izquierda del rótulo = relleno');
    assert.ok(!relleno.has(f.celdas[4].indiceGlobal!), 'la casilla del monto no es relleno');
  }
});

// Auditoría 12-ago-2026: la celda de una tabla RESUMEN que cruza el total de una sección
// (resolverTablaResumen) podía llegar NO técnicamente vacía (ej. ya trae un rótulo o símbolo
// propio) — antes ese caso ("anexar") se escribía directo al generar el .docx, invisible en el
// análisis y sin lápiz de corrección en el modal (el único total de la oferta económica sin
// forma de corregirse ahí). Ahora trae su propio `etiqueta` (el título real de la sección, no un
// genérico) y un `indiceParrafoReal` para poder registrarse como cualquier otro campo.
test('resolverTablaResumen: una celda de monto no vacía también trae etiqueta y párrafo real (regresión "anexar" invisible)', () => {
  const xml = NS
    + p('LÍNEA 1')
    + tabla(fila('N°', 'CANTIDAD', 'PRECIO UNITARIO'), fila('1', '2', ''))
    + tabla(fila('SECCIÓN', 'MONTO'), fila('LÍNEA 1', 'Ref.'))
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);

  const titulos = [{ texto: 'LÍNEA 1', indice: 0 }];
  const idxPrecio = tablas[0].filas[1].celdas[2].indiceGlobal!;
  const totalesSeccion = calcularTotalesPorSeccion(tablas, titulos, i => (i === idxPrecio ? 1000 : null));
  assert.equal(totalesSeccion.length, 1, `no se calculó el total de la sección: ${JSON.stringify(totalesSeccion)}`);
  assert.equal(totalesSeccion[0].total, 2000);

  const rellenos = resolverTablaResumen(tablas, totalesSeccion);
  assert.equal(rellenos.length, 1, `se esperaba un cruce con la tabla resumen: ${JSON.stringify(rellenos)}`);
  const [r] = rellenos;
  assert.equal(r.anexar, true, 'la celda "Ref." no está vacía: debe ir por el camino de anexar, no de reemplazar');
  assert.equal(r.etiqueta, 'LÍNEA 1', 'debe traer el título REAL de la sección, no un rótulo genérico');
  assert.ok(r.indiceParrafoReal != null, 'debe traer un párrafo real para poder registrarse como campo corregible en el modal');
  assert.equal(r.valor, '2.000');
});

// ── Patrón 2b: marcadores de relleno (1057480-41-LP26, Hospital San José de Melipilla) ────────
// Sus 11 anexos casi no usan "____": usan "<<NOMBRE …>>", "[Insertar RUT]" y líneas de puntos. Sin
// esto, 5 de los 11 entraban al motor con CERO casillas y salían idénticos al original.
test('marcadores <<…>> / […] / línea de puntos se detectan como blancos', () => {
  const xml = NS
    // El marcador PARTIDO entre runs, tal cual lo dejó Word en el anexo 3 real: sin
    // unificarRunsDeMarcadores ningún patrón lo ve (vive a caballo entre dos <w:t>).
    + '<w:p><w:r><w:t xml:space="preserve">Por la presente, el Oferente, </w:t></w:r>'
    + '<w:r><w:t xml:space="preserve">&lt;&lt;NOMBRE PERSONA NATURAL O PERSONA JURIDICA</w:t></w:r>'
    + '<w:r><w:t xml:space="preserve">&gt;&gt;, declara bajo juramento:</w:t></w:r></w:p>'
    + p('NOMBRE DEL OFERENTE: [Insertar Nombre o Razón Social]')
    + p('Yo, ...........................RUT N°..........................., declaro:')
    + p('Nota al pie [1] y una referencia [2-4] no son casillas.')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(unificarRunsDeMarcadores(norm));
  const marcadores = a.blancosInline.filter(b => b.textoMarcador).map(b => b.textoMarcador);
  assert.deepEqual(marcadores, ['NOMBRE PERSONA NATURAL O PERSONA JURIDICA', 'Insertar Nombre o Razón Social'],
    `marcadores detectados: ${JSON.stringify(marcadores)}`);
  assert.equal(a.blancosInline.filter(b => !b.textoMarcador).length, 2, 'las dos líneas de puntos del "Yo, …"');
});

// BUG REAL (10-ago-2026): una declaración jurada corrida usa PARÉNTESIS en vez de "[...]" para
// decir qué va en cada casilla — "Yo (nombre), cédula de identidad Nº (RUT), en mi calidad de
// adjudicatario o representante legal del adjudicatario, (razón social empresa), RUT N° (RUT
// empresa), con domicilio en (domicilio), (comuna), (ciudad), declaro bajo juramento que:". Antes
// la frase ENTERA (7 marcadores) era invisible — cero blancos, ni auto ni pendiente.
test('marcadores entre paréntesis: "(nombre)"/"(RUT)"/"(razón social empresa)" se detectan (regresión declaración jurada corrida)', () => {
  const xml = NS + p('Yo (nombre), cédula de identidad Nº (RUT), en mi calidad de adjudicatario o '
    + 'representante legal del adjudicatario, (razón social empresa), RUT N° (RUT empresa), con '
    + 'domicilio en (domicilio), (comuna), (ciudad), declaro bajo juramento que:') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(unificarRunsDeMarcadores(norm));
  const marcadores = a.blancosInline.map(b => b.textoMarcador);
  assert.deepEqual(marcadores, ['nombre', 'RUT', 'razón social empresa', 'RUT empresa', 'domicilio', 'comuna', 'ciudad'],
    `marcadores detectados: ${JSON.stringify(marcadores)}`);
});

// BUG REAL (28-ago-2026, ANEXO N°2B "DECLARACIÓN JURADA... UTP", 2928-17-LE26): el test de arriba
// ya cubría "(nombre)"/"(RUT)" a secas, pero esta declaración real los redacta con una palabra de
// más en cada uno — "nombre COMPLETO representante legal" (no solo "nombre"), "RUN representante
// legal" (RUN, no RUT — el organismo también usa el término correcto para persona natural), "razón
// social DE LAS empresa QUE REPRESENTA" (no el calificador corto esperado), "RUT empresaS" (plural)
// y "indique dirección, comuna y región" (verbo de instrucción + tres campos a la vez). El match
// COMPLETO contra una gramática rígida fallaba en los 6, y el documento entero salía "sin marcas de
// relleno" — 0 candidatos, ni uno pendiente. Ahora basta con que EMPIECE por el nombre del campo.
test('marcadores entre paréntesis: redacción real más verbosa también se detecta (regresión 2928-17-LE26, ANEXO N°2B)', () => {
  const xml = NS + p('Yo, (nombre completo representante legal), RUN (RUN representante legal), con domicilio '
    + 'en (indique dirección, comuna y región) en representación de las empresa (razón social de las '
    + 'empresa que representa), RUT (RUT empresas) del mismo domicilio, declaro bajo juramento que:') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(unificarRunsDeMarcadores(norm));
  const marcadores = a.blancosInline.map(b => b.textoMarcador);
  assert.deepEqual(marcadores, [
    'nombre completo representante legal', 'RUN representante legal', 'indique dirección, comuna y región',
    'razón social de las empresa que representa', 'RUT empresas',
  ], `marcadores detectados: ${JSON.stringify(marcadores)}`);
});

// El paréntesis es MUY común en prosa legal chilena para incisos que NO son casillas a llenar —
// a diferencia de "[...]"/"<<...>>" (raros ahí), blanket-matching cualquier "(...)" inundaría el
// documento de falsos positivos. Ninguna de estas frases reales debe generar un solo marcador.
test('marcadores entre paréntesis: incisos legales normales NO se confunden con casillas', () => {
  const frasesReales = [
    'de acuerdo a la Ley N° 19.886 (en adelante, "la Ley de Compras")',
    'el oferente (en adelante "el Proponente")',
    'el valor total (IVA incluido) asciende a $500.000',
    'según lo dispuesto en las letras a), b) y c) del artículo 4°',
    'remitido por correo certificado a la dirección indicada',
    'el documento (Resolución Exenta N°251) aprueba las bases',
    'la garantía (Boleta Bancaria) debe presentarse antes de la apertura',
  ];
  for (const frase of frasesReales) {
    const xml = NS + p(frase) + FIN;
    const { xml: norm } = normalizarParaIds(xml);
    const a = analizarAnexo(unificarRunsDeMarcadores(norm));
    assert.equal(a.blancosInline.length, 0, `"${frase}" no debería generar ningún marcador: ${JSON.stringify(a.blancosInline)}`);
  }
});

// Escritura: el marcador se reemplaza ENTERO (no queda medio ">>" suelto), el texto no se
// doble-escapa y el conteo de párrafos no se mueve.
test('rellenar un marcador lo reemplaza entero y deja el XML sano', () => {
  const xml = NS
    + '<w:p><w:r><w:t xml:space="preserve">El Oferente, </w:t></w:r>'
    + '<w:r><w:t xml:space="preserve">&lt;&lt;NOMBRE PERSONA JURIDICA</w:t></w:r>'
    + '<w:r><w:t xml:space="preserve">&gt;&gt;, con giro &amp; comercio, declara.</w:t></w:r></w:p>'
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  let final = unificarRunsDeMarcadores(norm);
  const b = analizarAnexo(final).blancosInline[0];
  final = rellenarRunPorIndice(final, b.indiceRun, [{ pos: b.posEnTexto, largo: b.largo, valor: 'Inversiones Claro ARZ SPA' }]);
  assert.equal(listarParrafos(final)[0].texto, 'El Oferente, Inversiones Claro ARZ SPA, con giro & comercio, declara.');
  assert.equal(verificarParrafos(norm, final).parrafosIguales, true);
  assert.equal(verificarXmlBienFormado(final).valido, true);
});

// Firma sin raya de guiones: el espacio para firmar son párrafos vacíos y abajo la leyenda. Y la
// leyenda del EVALUADOR (que llena el organismo al evaluar) nunca recibe nuestra firma.
test('firma: leyenda sin raya sí se firma, la del evaluador no', () => {
  const conLeyenda = (leyenda: string) => p('texto previo') + p('') + p('') + p(leyenda) + p('(OFERENTE)');
  const nuestra = analizarAnexo(normalizarParaIds(NS + conLeyenda('FIRMA Y TIMBRE REPRESENTANTE LEGAL') + FIN).xml);
  assert.equal(nuestra.lineasFirma.length, 1, 'la leyenda del oferente se firma aunque no haya raya');
  assert.equal(nuestra.lineasFirma[0].pideTimbre, true, 'la leyenda dice "Y TIMBRE"');

  const ajena = analizarAnexo(normalizarParaIds(NS + conLeyenda('FIRMA Y TIMBRE EVALUADOR') + FIN).xml);
  assert.equal(ajena.lineasFirma.length, 0, 'la firma del evaluador es del organismo, no nuestra');

  // Misma regla para el patrón viejo (raya + leyenda debajo), que antes NO filtraba por dueño.
  const conRaya = analizarAnexo(normalizarParaIds(NS + p('_'.repeat(40)) + p('FIRMA Y TIMBRE EVALUADOR') + FIN).xml);
  assert.equal(conRaya.lineasFirma.length, 0, 'una raya bajo la leyenda del evaluador tampoco se firma');
});

// BUG REAL (4928-14-LP26, Carabineros de Chile): la leyenda cubre los DOS casos posibles en una
// sola línea ("Firma Persona Natural o Firma Representante Legal", 7 palabras) en vez de la forma
// corta de un solo caso — con el tope de palabras viejo (6), esEtiquetaDeCampo la rechazaba por
// "muy larga" y el documento salía SIN FIRMA pese al hueco vacío listo arriba. No es un problema
// de la IA (que ni siquiera interviene acá): es puro conteo de palabras determinista.
test('firma: la leyenda compuesta ("Persona Natural o Representante Legal") sí se firma (regresión 4928-14-LP26)', () => {
  const xml = NS + p('texto previo') + p('') + p('') + p('Firma Persona Natural o Firma Representante Legal') + FIN;
  const analisis = analizarAnexo(normalizarParaIds(xml).xml);
  assert.equal(analisis.lineasFirma.length, 1, 'la leyenda compuesta debe detectarse como firma propia');

  // El bloqueo por vocabulario de oración (el caso que motivó el tope original, 1227338-6-LE26)
  // sigue intacto: subir el tope de palabras no reabre esa puerta.
  const oracion = NS + p('texto previo') + p('') + p('') + p('El oferente que suscribe declara bajo juramento que firma') + FIN;
  const conOracion = analizarAnexo(normalizarParaIds(oracion).xml);
  assert.equal(conOracion.lineasFirma.length, 0, 'una oración real (con "que"/"declara"/"suscribe") sigue sin firmarse');
});

// BUG REAL (4928-14-LP26, Carabineros de Chile): tabla de 3 filas [Nombre | RUT | Firma], cada
// una con su propia celda vacía A LA DERECHA (mismo patrón que Nombre/RUT). Dos fallas juntas:
// 1) "R.U.T." (una sola "palabra" sin espacios que termina en punto) caía en la regla de "fin de
//    oración" (pensada para "SANTIAGO."), así que su celda vacía quedaba libre;
// 2) el Caso C de detectarLineasFirma, que solo mira HACIA ATRÁS, tomaba esa celda libre (la de
//    RUT, la fila de ARRIBA) como si fuera el hueco para firmar — la imagen quedaba en la fila
//    de RUT y la fila de Firma se quedaba vacía.
test('firma en tabla [Nombre|RUT|Firma]: cada fila usa su PROPIA celda, no la de la fila de arriba (regresión 4928-14-LP26)', () => {
  const xml = NS + p('Nombre') + p('') + p('R.U.T.') + p('') + p('Firma') + p('') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const parrafos = listarParrafos(norm);
  const analisis = analizarAnexo(norm);

  const etiquetas = analisis.candidatosCelda.map(c => c.etiqueta);
  assert.ok(etiquetas.includes('R.U.T.'), `"R.U.T." debe seguir siendo una etiqueta válida: ${JSON.stringify(etiquetas)}`);

  assert.equal(analisis.lineasFirma.length, 1, 'una sola línea de firma');
  const indiceRUT = parrafos.findIndex(p => p.texto === 'R.U.T.') + 1; // su celda vacía
  const indiceFirma = parrafos.findIndex(p => p.texto === 'Firma') + 1; // su propia celda vacía
  assert.equal(analisis.lineasFirma[0].indice, indiceFirma, 'la firma va en la celda de la fila "Firma", no en la de "R.U.T."');
  assert.notEqual(analisis.lineasFirma[0].indice, indiceRUT, 'nunca en la celda de RUT');
});

// BUG REAL (1057480-41-LP26, anexos 6 y 9 — MISMO párrafo literal en los dos): la firma del
// evaluador ya no se estampa (test de arriba), pero la "FECHA DE EVALUACIÓN" que sigue 1-2
// párrafos después es un blanco APARTE, en su propio párrafo, sin ninguna raya de firma adentro —
// el motor de IA solo veía ESE párrafo aislado, sin la leyenda de arriba, y decidía distinto según
// la corrida: en el anexo 9 la autocompletó con la fecha de HOY (como si fuera nuestra), en el
// anexo 6 la dejó pendiente. Ambas son del HOSPITAL evaluando, nunca del oferente.
test('fecha que sigue a una firma de contraparte no se ofrece como blanco nuestro', () => {
  const bloqueEvaluador = p('_'.repeat(75)) + p('FIRMA Y TIMBRE EVALUADOR') + p('') + p('FECHA DE EVALUACIÓN: _____/______/______');
  const ajena = analizarAnexo(normalizarParaIds(NS + bloqueEvaluador + FIN).xml);
  assert.equal(ajena.blancosInline.length, 0, 'la fecha del evaluador no debe llegar como candidato inline');

  // Control: la MISMA etiqueta de fecha, sin ninguna firma de contraparte cerca, sigue detectándose
  // normal (no es que "fecha de evaluación" quedó bloqueada como frase — depende del contexto real).
  const sola = analizarAnexo(normalizarParaIds(NS + p('FECHA DE EVALUACIÓN: _____/______/______') + FIN).xml);
  assert.equal(sola.blancosInline.length, 3, 'sin firma de contraparte cerca, los 3 blancos (día/mes/año) siguen ofreciéndose');

  // Control: una fecha NUESTRA (tras la firma del representante legal) tampoco se bloquea.
  const nuestra = analizarAnexo(normalizarParaIds(
    NS + p('_'.repeat(75)) + p('FIRMA Y TIMBRE REPRESENTANTE LEGAL') + p('') + p('FECHA: _____/______/______') + FIN,
  ).xml);
  assert.equal(nuestra.blancosInline.length, 3, 'la fecha tras la firma del representante legal sigue siendo nuestra');
});

// SEGUNDO BUG REAL (anexos 7 y 8, mismo documento): la leyenda junta los DOS bloques en un
// párrafo ("FIRMA Y TIMBRE REPRESENTANTE LEGAL      FIRMA Y TIMBRE EVALUADOR") y la fecha que
// sigue también junta las dos casillas en una línea ("Fecha: __/__/__      Fecha: __/__/__").
// Probado dos veces contra el documento real: una corrida llenó el grupo del evaluador COMPLETO
// con nuestra fecha, la otra lo llenó a medias (mes/año sí, día no) — un dato roto. Como con la
// firma, si la leyenda menciona a la contraparte (aunque sea junto con la nuestra), la fecha
// tampoco se autocompleta: no hay forma de saber cuál de los dos grupos es cuál sin adivinar.
test('fecha doble (oferente + evaluador en la misma línea) no se autocompleta ninguna', () => {
  const bloqueDual = p('_'.repeat(75) + '                        ' + '_'.repeat(30))
    + p('FIRMA Y TIMBRE REPRESENTANTE LEGAL                     FIRMA Y TIMBRE EVALUADOR')
    + p('(OFERENTE)')
    + p('')
    + p('Fecha: _________ /_________ /_________                                    Fecha: ________ /________ /_______');
  const a = analizarAnexo(normalizarParaIds(NS + bloqueDual + FIN).xml);
  assert.equal(a.blancosInline.length, 0, 'ninguna de las dos fechas se ofrece: no se puede saber cuál es la nuestra sin adivinar');
  assert.equal(a.candidatosCelda.some(c => c.etiqueta === '(OFERENTE)'), false,
    'el caption "(OFERENTE)" bajo la firma doble no es un campo — corrida a corrida, la IA a veces le escribía la razón social ahí');
});

// TERCER BUG REAL, mismo bloque: "(OFERENTE)" es un caption ("de quién es la columna de arriba"),
// no la etiqueta de un campo — pero como es corto y el párrafo siguiente está vacío, calzaba con
// el patrón 1 (etiqueta + celda vacía) y quedaba disponible para que la IA le escribiera algo.
test('caption de rol bajo una firma ("(OFERENTE)") no es un campo, pero un campo real que lo mencione sigue siéndolo', () => {
  const conCaption = analizarAnexo(normalizarParaIds(NS + p('(OFERENTE)') + p('') + p('siguiente') + FIN).xml);
  assert.equal(conCaption.candidatosCelda.length, 0, '"(OFERENTE)" solo, sin paréntesis o no, nunca es un campo');

  const sinParentesis = analizarAnexo(normalizarParaIds(NS + p('EVALUADOR') + p('') + p('siguiente') + FIN).xml);
  assert.equal(sinParentesis.candidatosCelda.length, 0,
    'el EVALUADOR es la contraparte: ese dato no lo llena el oferente, con paréntesis o sin ellos');

  // BUG REAL EN EL OTRO SENTIDO (2-sep-2026, FORMATO N°2 de Chimbarongo — "cuando diga OFERENTE es
  // la empresa"): la regla descartaba la palabra en TODO el documento, y ese formato abre con una
  // tabla "LICITACIÓN / ID / OFERENTE / RUT". Las otras tres filas se llenaban y la del oferente ni
  // siquiera aparecía como casilla. Sin paréntesis y sin una firma arriba, es la etiqueta de un
  // campo — y el diccionario ya sabe que apunta a la razón social.
  const enTabla = analizarAnexo(normalizarParaIds(NS + p('OFERENTE') + p('') + p('RUT') + FIN).xml);
  assert.equal(enTabla.candidatosCelda.length, 1, '"OFERENTE" pelado en una tabla SÍ es un campo');

  // …pero colgando de una raya de firma sigue siendo un caption, aunque no lleve paréntesis.
  const bajoLaFirma = analizarAnexo(normalizarParaIds(
    NS + p('_'.repeat(40)) + p('OFERENTE') + p('') + p('siguiente') + FIN,
  ).xml);
  assert.equal(bajoLaFirma.candidatosCelda.some(c => c.etiqueta === 'OFERENTE'), false);

  // Control: una etiqueta real que solo MENCIONA el rol sigue detectándose (el regex está anclado).
  const campoReal = analizarAnexo(normalizarParaIds(NS + p('Nombre del oferente') + p('') + p('siguiente') + FIN).xml);
  assert.equal(campoReal.candidatosCelda.length, 1, 'una etiqueta real que menciona "oferente" no se descarta');
});

// ── Fecha partida en 3 casillas — resuelta en código, nunca por la IA ─────────────────────────
// BUG REAL (608-156-LP26): "Viña del Mar, ___ de ________________ de ________" repetido 5 veces en
// el mismo documento. La IA escribió el mes EN NÚMERO donde el formato pide la palabra ("agosto"),
// y con las 5 ocurrencias casi idénticas mezcló el valor del día en la casilla del mes. Como la
// respuesta NUNCA depende del documento (es la fecha de hoy, mismo orden), se resuelve en código.
test('detectarTripletesFecha: barra = mes en número, "de" = mes en palabra', () => {
  const conBarra = analizarAnexo(normalizarParaIds(NS + p('Fecha: _________ /_________ /_________') + FIN).xml);
  const rolesBarra = [...conBarra.blancosInline].map(b => conBarra.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.deepEqual(rolesBarra, ['dia', 'mes_numero', 'anio']);

  const conDe = analizarAnexo(normalizarParaIds(NS + p('Viña del Mar, _____   de ________________ de ________') + FIN).xml);
  const rolesDe = [...conDe.blancosInline].map(b => conDe.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.deepEqual(rolesDe, ['dia', 'mes_palabra', 'anio']);

  // Dos fechas seguidas en el mismo párrafo (oferente + evaluador, separadas por espacios de
  // layout): cada trío se resuelve por separado, sin que el primero contamine al segundo.
  const doble = analizarAnexo(normalizarParaIds(
    NS + p('Fecha: _________ /_________ /_________                                    Fecha: ________ /________ /_______') + FIN,
  ).xml);
  const rolesDoble = [...doble.blancosInline].map(b => doble.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.deepEqual(rolesDoble, ['dia', 'mes_numero', 'anio', 'dia', 'mes_numero', 'anio']);

  // Control: un blanco suelto que NO forma un trío de fecha no se marca (ej. un solo "Nombre: ___").
  const suelto = analizarAnexo(normalizarParaIds(NS + p('Nombre: ____________________') + FIN).xml);
  assert.equal(suelto.tripletesFecha.size, 0);

  // Control: 3 blancos separados por texto que NO es "/" ni "de" no se confunden con una fecha.
  const noFecha = analizarAnexo(normalizarParaIds(NS + p('A: ____ B: ____ C: ____') + FIN).xml);
  assert.equal(noFecha.tripletesFecha.size, 0);
});

// SEGUNDO FORMATO REAL (3713-7-LE26, 6 ocurrencias del mismo párrafo): el año viene YA IMPRESO en
// el documento y solo el día y el mes quedan en blanco — "Los Vilos, ___de___2026". Sin esto caía
// al camino de la IA y ahí SÍ mezclaba: en una corrida escribió el mes en número ("08") donde el
// formato pide la palabra, en otra intercambió día↔mes entre ocurrencias distintas del documento.
test('detectarTripletesFecha: dupla día/mes con el año ya impreso en el documento', () => {
  const conAnioImpreso = analizarAnexo(normalizarParaIds(NS + p('Los Vilos, ____________de_______________2026') + FIN).xml);
  const roles = [...conAnioImpreso.blancosInline].map(b => conAnioImpreso.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.deepEqual(roles, ['dia', 'mes_palabra']);

  // Control: la palabra "de" entre dos blancos SIN un año de 4 dígitos después no es una fecha —
  // la señal de un solo "de" es débil por sí sola (es una palabra común), así que se exige el año.
  const sinAnio = analizarAnexo(normalizarParaIds(NS + p('Cargo____________de____________Departamento') + FIN).xml);
  assert.equal(sinAnio.tripletesFecha.size, 0);
});

// CUARTO FORMATO REAL (1-sep-2026, ANEXO 3 de Cholchol, reportado por el usuario con captura):
// "En ______, a __ del mes________ del año______". Dos cosas lo rompían a la vez:
//   1) el blanco del DÍA trae solo DOS guiones bajos, bajo el umbral de 4 de RE_RAYAS — invisible;
//   2) los conectores no son "de" sino "del mes" y "del año".
// Resultado real: la ciudad se completaba y el día, el mes y el año quedaban los tres pendientes.
test('detectarTripletesFecha: "a __ del mes ___ del año ___" (ciudad + día corto + mes + año)', () => {
  const cholchol = analizarAnexo(normalizarParaIds(
    NS + p('En ________, a __ del mes_________ del año______') + FIN,
  ).xml);
  const roles = [...cholchol.blancosInline].map(b => cholchol.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  // El primer blanco es la CIUDAD (no forma parte del trío) y los tres siguientes, la fecha.
  assert.deepEqual(roles, [undefined, 'dia', 'mes_palabra', 'anio']);

  // El mismo formato con el siglo ya impreso ("del año 20___").
  const conSiglo = analizarAnexo(normalizarParaIds(
    NS + p('En Cholchol, a __ del mes_________ del año 20______') + FIN,
  ).xml);
  const rolesSiglo = [...conSiglo.blancosInline].map(b => conSiglo.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.deepEqual(rolesSiglo, ['dia', 'mes_palabra', 'anio_2digitos']);

  // Control: el blanco corto SOLO se acepta encajado en la fórmula de fecha. Suelto en cualquier
  // otro lugar sigue siendo invisible — bajar el umbral general a 2 llenaría de casillas falsas
  // cualquier subrayado decorativo del documento.
  const cortoSuelto = analizarAnexo(normalizarParaIds(NS + p('Marca __ Modelo __') + FIN).xml);
  assert.equal(cortoSuelto.blancosInline.length, 0);
});

// TERCER FORMATO REAL (2296-48-LE26, Municipalidad de Conchalí — los 7 formatos del pliego cierran
// igual): el organismo imprime el SIGLO ("DE  20____") o la DÉCADA ("DE  202__") y deja el resto
// del año para escribir a mano. El conector entre el mes y el año deja de ser "de" a secas, así
// que el trío entero no se reconocía y la fecha quedaba pendiente en LOS SIETE anexos. El rol es
// distinto del 'anio' normal a propósito: escribir el año completo daría "20 2026" en el papel.
test('detectarTripletesFecha: siglo o década del año ya impresos (regresión 2296-48-LE26)', () => {
  const conSiglo = analizarAnexo(normalizarParaIds(NS + p('CONCHALÍ,……….DE…………………………DE  20……..') + FIN).xml);
  const rolesSiglo = [...conSiglo.blancosInline].map(b => conSiglo.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.deepEqual(rolesSiglo, ['dia', 'mes_palabra', 'anio_2digitos']);

  const conDecada = analizarAnexo(normalizarParaIds(NS + p('CONCHALÍ,……… DE ………………………… DE  202……') + FIN).xml);
  const rolesDecada = [...conDecada.blancosInline].map(b => conDecada.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.deepEqual(rolesDecada, ['dia', 'mes_palabra', 'anio_1digito']);

  // Control: con el año COMPLETO impreso, el blanco que sigue ya no es el año — es otra cosa, y
  // completarlo con "los últimos 0 dígitos" sería escribir nada donde el humano debe decidir.
  const anioCompleto = analizarAnexo(normalizarParaIds(NS + p('CONCHALÍ,……… DE ………………… DE 2026 ………') + FIN).xml);
  const roles = [...anioCompleto.blancosInline].map(b => anioCompleto.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.equal(roles.filter(r => r === 'anio_2digitos' || r === 'anio_1digito').length, 0);
});

// CUARTA VARIANTE del mismo síntoma (1042-9-LE26, F4 "Declaración Jurada Simple", 31-ago-2026): el
// conector entre mes y año es "del 20", no "de 20" — "…a 01 de septiembre del 20___" — porque la
// frase completa es "del mes de <mes> del <año>". La "l" de más hacía que RE_CONECTOR_DE_CON_SIGLO
// no matcheara y el triplete se caía entero, igual que en Conchalí pero con otra palabra.
test('detectarTripletesFecha: conector "del 20" (con "l"), no solo "de 20" (regresión 1042-9-LE26)', () => {
  const conDel = analizarAnexo(normalizarParaIds(NS + p('Concepción, a ____ de ____ del 20____') + FIN).xml);
  const roles = [...conDel.blancosInline].map(b => conDel.tripletesFecha.get(`${b.indiceRun}:${b.posEnTexto}`));
  assert.deepEqual(roles, ['dia', 'mes_palabra', 'anio_2digitos']);
});

// BUG REAL (4999-8-LE26, "ANEXO N°4-A", encontrado 6-ago-2026): una declaración jurada ofrece dos
// blancos, cada uno al inicio de su propio párrafo, para marcar la alternativa que aplica — la
// MISMA frase, una vez en positivo y otra negada. Antes se le mandaban a la IA como cualquier otro
// blanco suelto y el resultado variaba de corrida en corrida (a veces pendiente, a veces con la
// razón social escrita ahí) según qué otros candidatos le tocaran de vecinos en el lote.
test('detectarAlternativasExcluyentes: "___registra" / "___no registra" se resuelve determinista, sin IA', () => {
  const par = analizarAnexo(normalizarParaIds(
    NS
    + p('_____registra saldos insolutos de remuneraciones o cotizaciones de seguridad social con sus trabajadores.')
    + p('_____no registra saldos insolutos de remuneraciones o cotizaciones de seguridad social con sus trabajadores.')
    + FIN,
  ).xml);
  assert.equal(par.alternativasExcluyentes.size, 2, `debe marcar los DOS blancos del par: ${par.alternativasExcluyentes.size}`);
  for (const b of par.blancosInline) {
    assert.ok(par.alternativasExcluyentes.has(`${b.indiceRun}:${b.posEnTexto}`), 'cada blanco del par debe estar marcado');
  }

  // El orden no importa: negado primero, positivo después, sigue siendo el mismo par.
  const parInvertido = analizarAnexo(normalizarParaIds(
    NS
    + p('_____no cumple con el requisito de experiencia mínima exigido en las bases.')
    + p('_____cumple con el requisito de experiencia mínima exigido en las bases.')
    + FIN,
  ).xml);
  assert.equal(parInvertido.alternativasExcluyentes.size, 2);

  // Control: un blanco suelto sin par no se marca (lo sigue resolviendo la IA normal).
  const suelto = analizarAnexo(normalizarParaIds(NS + p('_____registra deudas previsionales con sus trabajadores.') + FIN).xml);
  assert.equal(suelto.alternativasExcluyentes.size, 0);

  // Control: dos blancos consecutivos SIN relación de negación entre sí (frases distintas) no se
  // confunden con el patrón — cada uno sigue su camino normal (IA o el patrón que le corresponda).
  const sinRelacion = analizarAnexo(normalizarParaIds(
    NS + p('_____Nombre completo del representante.') + p('_____Cédula de identidad del representante.') + FIN,
  ).xml);
  assert.equal(sinRelacion.alternativasExcluyentes.size, 0);
});

// ── Raya de relleno con el carácter ELIPSIS "…" (U+2026), no puntos ASCII ─────────────────────
// BUG REAL (3713-7-LE26): "Plazo de entrega" / "Garantía" rellenan con "…………………" (7 elipsis, un
// solo carácter cada uno) — invisible para el regex viejo (solo conocía "_{4,}" y ".{6,}" ASCII),
// así que el campo entero desaparecía: ni se autocompletaba NI quedaba pendiente para rellenar a
// mano. Nadie escribía ahí porque el sistema nunca vio que había algo que llenar.
test('raya de elipsis "…" se detecta igual que guiones bajos o puntos ASCII', () => {
  const conElipsis = analizarAnexo(normalizarParaIds(NS + p('Plazo de entrega: ………………… días hábiles') + FIN).xml);
  assert.equal(conElipsis.blancosInline.length, 1, 'la raya de elipsis debe verse como un blanco');

  // Control: dos elipsis SUELTOS (puntos suspensivos reales, "etc…") no son una raya — mismo
  // umbral que los puntos ASCII (6+, acá 2+ porque cada glifo ya "vale" 3).
  const puntosSuspensivos = analizarAnexo(normalizarParaIds(NS + p('Etcétera… fin de la frase') + FIN).xml);
  assert.equal(puntosSuspensivos.blancosInline.length, 0, 'un solo "…" es puntuación normal, no una raya');
});

// ── Raya de puntos PARTIDA entre varios <w:r> por Word (revisión ortográfica) ─────────────────
// BUG REAL (4928-15-LE26, "EMPRESA……………………………(Indicar)" / "PLAZO DE ENTREGA…….… (Días hábiles)"):
// Word reparte una sola línea de puntos en 8-9 runs distintos (cada uno con 1-5 caracteres,
// separados por <w:proofErr> de revisión ortográfica, mezclando "." ASCII con el glifo "…").
// detectarBlancosInline mira UN run a la vez, así que sin unificar antes salían 4-9 "blancos"
// duplicados para lo que en el papel es UNA sola casilla — el usuario veía la misma respuesta
// repetida varias veces, partida por puntos sueltos. Reproduce la forma exacta del XML real: en
// "EMPRESA" la etiqueta y el primer tramo de puntos viven en el MISMO run; en "PLAZO DE ENTREGA"
// la etiqueta es un run aparte del primer tramo de puntos (ese caso además prueba que
// rellenarRunPorIndice antepone el espacio mirando el run VECINO cuando el blanco ocupa el suyo
// entero, o el resultado sale pegado: "PLAZO DE ENTREGA30").
const proofErr = '<w:proofErr w:type="gramStart"/>';
const runB = (t: string) => `<w:r><w:rPr><w:b/></w:rPr><w:t>${t}</w:t></w:r>`;
const parrafoEmpresa = '<w:p>'
  + runB('EMPRESA…………………………………………') + proofErr + runB('…….') + proofErr + runB('.………………')
  + proofErr + runB('…….') + proofErr + runB('.……') + proofErr + runB('…') + runB('….') + proofErr
  + runB('.(Indicar)') + '</w:p>';
const parrafoPlazo = '<w:p>'
  + runB('PLAZO DE ENTREGA') + proofErr + runB('…….') + proofErr + runB('……………………') + proofErr
  + runB('…….') + proofErr + runB('……') + proofErr + runB('…….') + proofErr + runB('.………')
  + proofErr + runB('…….') + proofErr + runB('.………') + proofErr + runB('…….') + proofErr
  + runB('. (Días hábiles)') + '</w:p>';

test('raya de puntos partida en varios <w:r> se unifica en UN solo blanco (regresión 4928-15-LE26)', () => {
  const { xml: norm } = normalizarParaIds(NS + parrafoEmpresa + parrafoPlazo + FIN);
  const unificado = unificarRunsDeMarcadores(norm);
  const det = analizarAnexo(unificado);
  assert.equal(det.blancosInline.length, 2, 'una sola casilla por línea, no una por fragmento de puntos');
  assert.equal(det.blancosInline[0].contexto, 'EMPRESA');
  assert.equal(det.blancosInline[1].contexto, 'PLAZO DE ENTREGA');

  let final = unificado;
  const empresa = det.blancosInline[0];
  const plazo = det.blancosInline[1];
  final = rellenarRunPorIndice(final, empresa.indiceRun, [{ pos: empresa.posEnTexto, largo: empresa.largo, valor: 'Comercial MP SpA' }]);
  final = rellenarRunPorIndice(final, plazo.indiceRun, [{ pos: plazo.posEnTexto, largo: plazo.largo, valor: '30' }]);
  const textos = listarParrafos(final).map(p => p.texto);
  assert.equal(textos[0], 'EMPRESA Comercial MP SpA(Indicar)');
  assert.equal(textos[1], 'PLAZO DE ENTREGA 30 (Días hábiles)', 'espacio antepuesto aunque la etiqueta viva en el run vecino');
  assert.equal(verificarXmlBienFormado(final).valido, true);
});

// MISMO bug que el de arriba pero con GUIONES BAJOS — el separador más común de todos, y por eso el
// más caro. BUG REAL (13-ago-2026, 1063538-204-LE26, FORMULARIO N°5): "Mediante el presente
// Formulario, la empresa______________________" es UNA raya en el papel, pero Word la parte en 3
// runs. Se detectaban TRES casillas y el motor de IA llenaba cada una con un campo distinto —
// "la empresa Comercial MP SpA 78.388.175-6 Lidia Valenzuela": razón social, RUT y representante
// legal concatenados donde la oración pide SOLO el nombre de la empresa. Los tramos de abajo son
// los largos EXACTOS del documento real (28 + 6 + 6 guiones).
test('raya de guiones bajos partida en varios <w:r> se unifica en UN solo blanco (regresión 1063538-204-LE26)', () => {
  const run = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const parrafo = '<w:p>'
    + run('Mediante el presente Formulario, la empresa' + '_'.repeat(28))
    + run('_'.repeat(6))
    + run('_'.repeat(6))
    + '</w:p>';
  const { xml: norm } = normalizarParaIds(NS + parrafo + FIN);
  const det = analizarAnexo(unificarRunsDeMarcadores(norm));

  assert.equal(det.blancosInline.length, 1, 'una sola casilla, no una por fragmento de guiones');
  assert.equal(det.blancosInline[0].contexto, 'la empresa',
    'el contexto debe nombrar a la EMPRESA — es lo que le permite al motor responder razón social y no otro campo');
  assert.equal(det.blancosInline[0].largo, 40, 'la casilla abarca la raya COMPLETA (28+6+6)');

  // Y al rellenarla queda un solo valor, no tres concatenados.
  const b = det.blancosInline[0];
  const final = rellenarRunPorIndice(unificarRunsDeMarcadores(norm), b.indiceRun,
    [{ pos: b.posEnTexto, largo: b.largo, valor: 'Comercial MP SpA' }]);
  assert.equal(listarParrafos(final)[0].texto, 'Mediante el presente Formulario, la empresa Comercial MP SpA');
  assert.equal(verificarXmlBienFormado(final).valido, true);
});

// ── Celda de tabla con SOLO un prefijo de moneda ("$") — el número va pegado después ──────────
// BUG REAL (3713-7-LE26, tabla PRODUCTO/CANTIDAD/VALOR UNITARIO/VALOR TOTAL): la celda de VALOR
// UNITARIO trae "$" ya escrito. Como la celda no está técnicamente vacía, desaparecía por completo
// — ni auto ni pendiente — y el usuario no tenía dónde escribir el precio unitario del producto.
test('celda de tabla con solo "$" se ofrece como candidato (dosPuntos) en vez de desaparecer', () => {
  const xml = NS + tabla(
    fila('Nº', 'PRODUCTO', 'CANTIDAD', 'VALOR UNITARIO', 'VALOR TOTAL'),
    fila('1', 'Contenedores Modulares', '7', '$', ''),
  ) + FIN;
  const a = analizarAnexo(normalizarParaIds(xml).xml);
  const conValorUnitario = a.candidatosCelda.find(c => c.etiqueta.includes('VALOR UNITARIO'));
  assert.ok(conValorUnitario, 'la celda "$" debe aparecer como candidato');
  assert.equal(conValorUnitario?.dosPuntos, true, 'debe marcarse para escribirse con rellenarFinDeParrafo (append), no rellenarCeldaVacia');

  // La celda de VALOR TOTAL (realmente vacía, sin "$") sigue funcionando como siempre.
  const conValorTotal = a.candidatosCelda.find(c => c.etiqueta.includes('VALOR TOTAL'));
  assert.ok(conValorTotal, 'la celda de VALOR TOTAL sigue detectándose');
  assert.equal(conValorTotal?.dosPuntos, undefined, 'una celda realmente vacía no lleva dosPuntos');
});

// ── Anexo que el propio documento dice que NO nos corresponde presentar ───────────────────────
// ANEXO N°4 de 1057480-41-LP26: es de Unión Temporal de Proveedores y cierra con la nota. Antes se
// entregaba a medio llenar (los datos de la UTP en blanco, pero la fecha, la firma y el timbre
// estampados), que parece una falla del relleno cuando en realidad ese anexo no va.
test('la nota "no debe presentar este anexo" se detecta y frena el auto-relleno', () => {
  const conNota = (nota: string) => analizarAnexo(normalizarParaIds(
    NS + p('ANEXO N°4') + p('En [ciudad], a [fecha] <<NOMBRE PERSONA JURIDICA>>, declaro:') + p(nota) + FIN,
  ).xml).avisoNoAplica;

  const utp = conNota('Nota: Todos los representantes de la Unión Temporal de Proveedores deben presentar este anexo, en caso de que el oferente no sea una Unión Temporal de Proveedores no debe presentar este anexo.');
  assert.ok(utp, 'la nota de UTP tiene que detectarse');
  assert.match(utp!.motivo, /Uniones Temporales de Proveedores/i);

  // Estrecho a propósito: mencionar una UTP NO basta, ni tampoco una nota genérica sin condición.
  assert.equal(conNota('Este anexo lo puede presentar una Unión Temporal de Proveedores.'), null);
  assert.equal(conNota('Nota: este formulario no debe presentar tachaduras ni enmendaduras.'), null);
  assert.equal(conNota('NOTA: ESTE FORMULARIO DEBERÁ ADJUNTARLO OBLIGATORIAMENTE.'), null);
});

// El escape: cuando la licitación SÍ se presenta en UTP, los bloques de UTP dejan de omitirse.
test('postulaComoUTP habilita las secciones de Unión Temporal', () => {
  const xml = NS + p('UNIÓN TEMPORAL DE PROVEEDORES') + p('Nombre del integrante') + p('')
    + p('PERSONA JURÍDICA') + p('Razón social') + p('') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const decision = (utp: boolean) => Object.fromEntries(
    detectarSecciones(listarParrafos(norm), utp).map(s => [s.tipo, s.decision]),
  );
  assert.equal(decision(false).UTP, 'OMITIR');
  assert.equal(decision(true).UTP, 'RELLENAR');
  assert.equal(decision(true).PERSONA_JURIDICA, 'RELLENAR');   // la jurídica nunca cambia
});

// ── Regresión 1227338-6-LE26 (6-ago-2026) ─────────────────────────────────────────────────────
// Los seis anexos de ese documento cierran con el MISMO pie de tres líneas dentro de un cuadro de
// texto flotante: "FIRMA REPRESENTANTE LEGAL:" / "RUT:" / "SANTIAGO, ___ DE ___ DEL 2026". Todo lo
// que sigue salió de comparar el .docx entregado al usuario contra el documento original.

test('una ORACIÓN terminada en ":" no es una etiqueta de campo (patrón 5)', () => {
  // El bug más grave del lote: el patrón 5 autocompleta sin dejar rastro en pantalla, así que
  // "El oferente que suscribe declara bajo juramento que:" terminó con el RUT del representante
  // pegado al final, DENTRO de una declaración jurada real.
  for (const oracion of [
    'El oferente que suscribe declara bajo juramento que:',
    'Asimismo declara que:',
    'Mediante el presente formulario declaro:',
    'Asimismo, mediante el presente formulario declaro:',
    'El proponente que suscribe, declara lo siguiente:',
  ]) {
    assert.equal(esEtiquetaDeCampo(oracion), false, `debería descartarse: ${oracion}`);
  }
  // …y las etiquetas reales del mismo documento (y de los otros del banco) siguen pasando.
  for (const etiqueta of [
    'RUT:', 'FIRMA REPRESENTANTE LEGAL:', 'Nombre o Razón Social:', 'N° de Teléfono:',
    'CONTACTO DEL PROPONENTE:', 'RUT DEL REPRESENTANTE LEGAL:', 'Entidad Bancaria:',
  ]) {
    assert.equal(esEtiquetaDeCampo(etiqueta), true, `debería pasar: ${etiqueta}`);
  }

  const xml = normalizarParaIds(
    NS + p('El oferente que suscribe declara bajo juramento que:') + p('RUT:') + FIN,
  ).xml;
  const etiquetas = analizarAnexo(xml).camposConDosPuntos.map(c => c.etiqueta);
  assert.deepEqual(etiquetas, ['RUT']);
});

// BUG REAL (7-sep-2026, FORMATO N°1 "IDENTIFICACIÓN DEL PROPONENTE", capturado por el usuario: "lo
// más importante, cuando salga fecha tiene que poner la fecha"): el pie de firma real cierra con
// "Fecha," — un párrafo suelto que termina en COMA, no en dos puntos, y sin raya ni subrayado
// (el humano escribiría la fecha a mano después de la coma). El patrón 5 exigía ":" exacto, así
// que esta forma nunca generaba candidato: el párrafo quedaba intacto como si fuera texto fijo,
// sin autocompletarse ni aparecer pendiente.
test('patrón 5 con COMA en vez de dos puntos: "Fecha," se detecta y se completa igual que "Fecha:"', () => {
  const xml = normalizarParaIds(NS + p('Fecha,') + FIN).xml;
  const etiquetas = analizarAnexo(xml).camposConDosPuntos.map(c => c.etiqueta);
  assert.deepEqual(etiquetas, ['Fecha']);
});

test('patrón 5 con coma: una oración legal que termina en coma sigue sin confundirse con una etiqueta', () => {
  const xml = normalizarParaIds(
    NS + p('El oferente que suscribe declara bajo juramento, sin excepción,') + FIN,
  ).xml;
  assert.deepEqual(analizarAnexo(xml).camposConDosPuntos, []);
});

test('el RUT que cuelga de una firma es el del firmante que la leyenda nombra, siempre', () => {
  // Seis "RUT:" idénticos en el mismo documento daban tres respuestas distintas cuando lo decidía
  // la IA (uno con el RUT de la empresa, cuatro con el del representante, uno sin nada). No es un
  // problema de prompt: bajo "FIRMA REPRESENTANTE LEGAL" la respuesta no depende de ningún juicio.
  const pie = () => p('FIRMA REPRESENTANTE LEGAL:') + p('RUT:') + p('SANTIAGO, ____ DE ____________ DEL 2026');
  const xml = normalizarParaIds(NS + p('ANEXO N°1') + pie() + p('ANEXO N°2') + pie() + FIN).xml;
  const campos = analizarAnexo(xml).camposConDosPuntos;
  const ruts = campos.filter(c => c.etiqueta === 'RUT');
  assert.equal(ruts.length, 2);
  for (const r of ruts) assert.equal(r.campoFijo, 'representante_rut');

  // Una leyenda que NO nombra al firmante se sigue dejando a la IA: ahí el RUT bien puede ser el
  // de la empresa y no hay por qué adivinarlo en código.
  const generico = normalizarParaIds(NS + p('Firma del oferente:') + p('RUT:') + FIN).xml;
  assert.equal(analizarAnexo(generico).camposConDosPuntos.find(c => c.etiqueta === 'RUT')?.campoFijo, undefined);
});

test('un pie de firma da UN solo lugar de firma, y es el párrafo de la leyenda', () => {
  // Con un párrafo vacío justo encima de la leyenda, dos patrones veían el mismo bloque: se
  // estampaban dos firmas y la del hueco caía FUERA del cuadro de texto — dos de los seis anexos
  // salían visualmente sin firma. Manda el patrón 5: apunta al párrafo de la leyenda, o sea al
  // mismo contenedor donde vive el pie.
  const xml = normalizarParaIds(
    NS + p('NOTAS') + p('') + p('FIRMA REPRESENTANTE LEGAL:') + p('RUT:') + FIN,
  ).xml;
  const firmas = analizarAnexo(xml).lineasFirma;
  assert.equal(firmas.length, 1, JSON.stringify(firmas));
  assert.equal(firmas[0].sinRaya, true);
  assert.equal(listarParrafos(xml)[firmas[0].indice].texto, 'FIRMA REPRESENTANTE LEGAL:');

  // Una RAYA de guiones real sigue ganando: ese es el lugar de firma clásico.
  const conRaya = normalizarParaIds(NS + p('_'.repeat(20)) + p('FIRMA REPRESENTANTE LEGAL:') + FIN).xml;
  const deRaya = analizarAnexo(conRaya).lineasFirma;
  assert.equal(deRaya.length, 1);
  assert.equal(deRaya[0].sinRaya, undefined);
});

test('una etiqueta que termina en punto o coma no recibe datos', () => {
  // "SANTIAGO." (la ciudad de una línea de fecha partida entre dos párrafos) seguida de un vacío de
  // espaciado se ofrecía como campo, y terminó rellenada con la región de la empresa.
  const xml = normalizarParaIds(NS + p('SANTIAGO.') + p('') + p('DOMICILIO') + p('') + FIN).xml;
  assert.deepEqual(analizarAnexo(xml).candidatosCelda.map(c => c.etiqueta), ['DOMICILIO']);
});

test('campoCalzaConLaEtiqueta: ataja el valor real puesto en la casilla equivocada', () => {
  // Reemplaza lo que antes protegía el corte por categoría (que costaba más aciertos de los que
  // salvaba): se mira la FORMA del dato contra lo que la etiqueta pide.
  assert.equal(campoCalzaConLaEtiqueta('Cédula de identidad', 'Lidia Valenzuela'), false);
  assert.equal(campoCalzaConLaEtiqueta('Cédula de identidad', '6.736.698-0'), true);
  assert.equal(campoCalzaConLaEtiqueta('NOMBRE O RAZÓN SOCIAL', '78.388.175-6'), false);
  assert.equal(campoCalzaConLaEtiqueta('MAIL', '+569 7549 1833'), false);
  assert.equal(campoCalzaConLaEtiqueta('MAIL', 'ventas@sociedadcomercialmp.cl'), true);
  assert.equal(campoCalzaConLaEtiqueta('TELÉFONO', '+569 7549 1833'), true);
  assert.equal(campoCalzaConLaEtiqueta('Nombre y RUT del representante', '6.736.698-0'), true);
  // Sin nada que contradecir, no opina — nunca puede ser la razón de que un dato correcto se pierda.
  assert.equal(campoCalzaConLaEtiqueta('Giro Comercial', 'Venta de equipos'), true);
  assert.equal(campoCalzaConLaEtiqueta('Marca Ofertada', 'cualquier cosa'), true);
});

// BUG REAL (4777-24-LE26, ANEXO_2.docx): un cuadro de texto flotante de 7,6" x 11,1" (más alto
// que la página, relleno BLANCO SÓLIDO, dibujado EN FRENTE del texto — behindDoc="0") traía
// adentro el formulario COMPLETO y bien formado de "ANEXO N°2" — verificado exportando el
// documento real a PDF con Word: ESE es el que un humano ve al abrir el archivo. El contenido
// normal del cuerpo, DEBAJO del cuadro ("ANEXO N°1-A" completo, con sus propias casillas), queda
// tapado por el cuadro opaco — nunca se ve, aunque el XML lo trae como texto legible. Ojo: es lo
// CONTRARIO de lo que parece a primera vista — no hay que ignorar lo de ADENTRO del cuadro (eso
// es justo lo que SÍ se ve), hay que ignorar el contenido normal que queda TAPADO detrás.
test('analizarAnexo ignora las casillas normales tapadas detrás de un cuadro flotante opaco (regresión 4777-24-LE26)', () => {
  const cuadroOpacoGrande = '<w:p><w:pPr/><w:r><w:drawing><wp:anchor behindDoc="0"><wp:extent cx="6934200" cy="10172700"/>'
    + '<wps:spPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></wps:spPr><w:txbxContent>'
    + p('ANEXO N°2 — OFERTA ECONOMICA')
    + '</w:txbxContent></wp:anchor></w:drawing></w:r></w:p>';
  const xml = normalizarParaIds(
    NS + cuadroOpacoGrande + p('A.NOMBRE COMPLETO DEL PROPONENTE:') + p('') + FIN,
  ).xml;
  const analisis = analizarAnexo(xml);
  const etiquetas = [...analisis.candidatosCelda.map(c => c.etiqueta), ...analisis.camposConDosPuntos.map(c => c.etiqueta)];
  assert.ok(!etiquetas.some(e => e.includes('PROPONENTE')), `la casilla tapada detrás del cuadro no debía verse: ${JSON.stringify(etiquetas)}`);

  // Con un salto de página REAL entre el cuadro y el contenido siguiente, ese contenido ya no
  // queda tapado — el cuadro no puede cubrir una página que no es la suya.
  const conSaltoDePagina = normalizarParaIds(
    NS + cuadroOpacoGrande + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
      + p('A.NOMBRE COMPLETO DEL PROPONENTE:') + p('') + FIN,
  ).xml;
  const conSalto = analizarAnexo(conSaltoDePagina);
  const etiquetasConSalto = [...conSalto.candidatosCelda.map(c => c.etiqueta), ...conSalto.camposConDosPuntos.map(c => c.etiqueta)];
  assert.ok(etiquetasConSalto.some(e => e.includes('PROPONENTE')), `con salto de página real, la casilla siguiente SÍ debía verse: ${JSON.stringify(etiquetasConSalto)}`);

  // Un cuadro de firma chico y legítimo (1227338-6-LE26) no llega al umbral de altura — nada
  // detrás de él se considera tapado.
  const cuadroFirmaChico = '<w:p><w:pPr/><w:r><w:drawing><wp:anchor behindDoc="0"><wp:extent cx="2000000" cy="900000"/>'
    + '<wps:spPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></wps:spPr><w:txbxContent>'
    + p('FIRMA REPRESENTANTE LEGAL:')
    + '</w:txbxContent></wp:anchor></w:drawing></w:r></w:p>';
  const conFirmaChica = analizarAnexo(normalizarParaIds(NS + cuadroFirmaChico + p('DOMICILIO:') + p('') + FIN).xml);
  assert.equal(conFirmaChica.lineasFirma.length, 1, 'un cuadro chico de firma sigue detectándose igual que antes');
  assert.ok(
    [...conFirmaChica.candidatosCelda.map(c => c.etiqueta), ...conFirmaChica.camposConDosPuntos.map(c => c.etiqueta)].some(e => e.includes('DOMICILIO')),
    'un cuadro chico no tapa nada detrás',
  );
});

// ── Regresión 2724-35-LP26 (19-ago-2026) ─────────────────────────────────────────────────────
// El ANEXO N°1 "Formulario datos del oferente" salía COMPLETO en blanco (0 de 15 casillas) aunque
// el motor determinista resolvía 14 de ellas: la etiqueta de la PRIMERA fila de la tabla —"Razón
// social o nombre persona natural"— se leía como el TÍTULO de una sección de persona natural. Al
// no haber otro encabezado ni otro formulario después, esa sección OMITIR se estiraba hasta el
// final del documento y lo dejaba entero en `indicesSoloManual`.
test('una etiqueta de campo que nombra el tipo de persona NO abre una sección (regresión 2724-35-LP26)', () => {
  const xml = NS
    + p('A) DATOS DEL OFERENTE')
    + p('Razón social o nombre persona natural') + p('')
    + p('RUT oferente') + p('')
    + p('Dirección') + p('')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);

  assert.deepEqual(detectarSecciones(listarParrafos(norm)), [],
    '"Razón social o nombre persona natural" es una etiqueta de campo, no el título de un bloque');

  const analisis = analizarAnexo(norm);
  for (const c of analisis.candidatosCelda) {
    assert.ok(!analisis.indicesSoloManual.has(c.indice),
      `"${c.etiqueta}" no puede quedar soloManual: no hay ninguna sección de persona natural en este anexo`);
  }
});

// El otro lado de la misma moneda: los títulos REALES de bloque siguen abriendo su sección y
// siguen omitiéndose. El freno se ancla al inicio del párrafo justamente para no tocarlos.
test('los encabezados reales de sección siguen detectándose (contraparte del fix anterior)', () => {
  for (const titulo of [
    'PERSONA NATURAL',
    'A) PERSONA NATURAL',
    'DATOS DEL OFERENTE PERSONA NATURAL',
    'IDENTIFICACIÓN DEL OFERENTE PERSONA NATURAL',
    'En caso de persona natural',
    'ANTECEDENTES DE LA PERSONA NATURAL',
  ]) {
    const { xml: norm } = normalizarParaIds(NS + p(titulo) + p('Nombre') + p('') + FIN);
    const secciones = detectarSecciones(listarParrafos(norm));
    assert.equal(secciones.length, 1, `"${titulo}" debe seguir abriendo una sección: ${JSON.stringify(secciones)}`);
    assert.equal(secciones[0].tipo, 'PERSONA_NATURAL');
    assert.equal(secciones[0].decision, 'OMITIR');
  }
});

// ─── BLOQUE DE FIRMA AMBIGUO — se avisa en vez de desaparecer en silencio ─────────────────
// (26-ago-2026, auditoría técnica.) esRayaFirmaPropia hace bien en no adivinar cuál raya es
// nuestra cuando la leyenda nombra al oferente Y al evaluador en el mismo párrafo — pero hasta
// hoy ese bloque desaparecía por completo: ni firma, ni rastro. Caso real reproducido con
// documento real (1057480-41-LP26, ANEXO_N°7 "Servicio Post Venta"): el pie decía "FIRMA Y TIMBRE
// REPRESENTANTE LEGAL … FIRMA Y TIMBRE EVALUADOR (OFERENTE)" y el propio documento advertía
// "ESTE FORMULARIO DEBERA ADJUNTARLO OBLIGATORIAMENTE, EN CASO CONTRARIO SU PROPUESTA SERÁ
// DECLARADA INADMISIBLE". El usuario vio "0 casillas pendientes" dos veces, dos semanas aparte.
test('bloque de firma que nombra a oferente Y evaluador a la vez queda registrado como ambiguo (regresión 1057480-41-LP26/ANEXO_N°7)', () => {
  const xml = NS
    + p('_'.repeat(35) + '                        ' + '_'.repeat(30))
    + p('FIRMA Y TIMBRE REPRESENTANTE LEGAL                     FIRMA Y TIMBRE EVALUADOR')
    + p('(OFERENTE)')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);

  assert.equal(analisis.lineasFirma.length, 0,
    'sigue sin adivinar cuál raya es nuestra — eso no debe cambiar');
  assert.equal(analisis.bloquesFirmaAmbiguos.length, 1,
    'el bloque debe quedar registrado como ambiguo para poder avisar, no desaparecer');
  assert.match(analisis.bloquesFirmaAmbiguos[0].contexto, /REPRESENTANTE LEGAL/);
  assert.match(analisis.bloquesFirmaAmbiguos[0].contexto, /EVALUADOR/);
});

// El reverso: un bloque que SOLO nombra al evaluador (nada nuestro que firmar ahí — p.ej. una
// pauta de evaluación exclusiva del comprador) NO debe generar un aviso falso.
test('bloque de firma SOLO del evaluador no genera un aviso ambiguo (sin falso positivo)', () => {
  const xml = NS
    + p('_'.repeat(40))
    + p('FIRMA Y TIMBRE EVALUADOR')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);

  assert.equal(analisis.bloquesFirmaAmbiguos.length, 0,
    'nada nuestro que firmar acá — no debe registrarse como bloque ambiguo');
});

// Y el caso normal (solo la nuestra, sin mención del evaluador) sigue resolviéndose como firma
// de verdad, no como ambiguo — el fix no debe volverse más conservador de lo necesario.
test('bloque de firma solo nuestra sigue yendo a lineasFirma, no a ambiguos', () => {
  const xml = NS
    + p('_'.repeat(40))
    + p('FIRMA Y TIMBRE REPRESENTANTE LEGAL')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);

  assert.equal(analisis.lineasFirma.length, 1, 'un bloque sin mención del evaluador debe resolverse normal');
  assert.equal(analisis.bloquesFirmaAmbiguos.length, 0);
});

// El aviso tiene que LLEGAR al usuario, no solo calcularse. anexos-rellenar.ts no tiene test file
// propio (es un módulo grande de orquestación, difícil de fixturar completo); se fija por fuente
// el punto exacto que conecta el dato con el canal que sí llega a pantalla (avisos →
// actividad_usuario → /api/anexos/generar), mismo patrón que ya usa este proyecto para lógica de
// pipeline no cubierta por tests funcionales.
test('el bloque de firma ambiguo llega a "avisos", el canal que SÍ ve el usuario', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const src = readFileSync(fileURLToPath(new URL('../anexos-rellenar.ts', import.meta.url)), 'utf8');
  assert.match(src, /for \(const b of analisis\.bloquesFirmaAmbiguos\)/,
    'generarAnexoFinal debe recorrer bloquesFirmaAmbiguos, si no el aviso se calcula pero no se usa');
  assert.match(src, /avisos\.push\(`El pie de firma/,
    'el bloque ambiguo debe empujarse a avisos, el mismo array que ya llega a actividad_usuario');
});

// ─── Un `<w:tbl>` con VARIAS sub-secciones (bug real 27-ago-2026, 611669-17-LE26) ───────────────
// El ANEXO N°1-A "Identificación de Oferente" es UNA sola tabla física de Word con varias
// sub-secciones separadas por filas divisorias de una sola celda (gridSpan a todo el ancho):
//
//   [ANTECEDENTES ... — divisor, 1 celda]
//   NOMBRE O RAZÓN SOCIAL | (vacío)          ← empresa, patrón 1 (sin encabezado propio)
//   [ANTECEDENTES DE LOS PROPONENTES ... UTP — divisor, 1 celda]
//   NOMBRE O RAZÓN SOCIAL...MIEMBRO DE LA UTP | N° DE RUT O CÉDULA DE IDENTIDAD   ← ESTE SÍ es un
//                                                                                   encabezado real
//   1 | (vacío)                                                                  ← datos del UTP
//   [ANTECEDENTE(S) REPRESENTANTE(S) DE LA PERSONA JURIDICA — divisor, 1 celda]
//   NOMBRE COMPLETO | (vacío)                ← representante, DEBE ser patrón 1 otra vez
//
// Antes del fix, el encabezado UTP (el único que detectarCandidatosTabla encuentra) se quedaba
// "pegado" a TODO lo que sigue en la tabla física — incluida la sección del representante, muchas
// filas después — y "NOMBRE COMPLETO" llegaba a la IA como
// "NOMBRE COMPLETO — NOMBRE O RAZÓN SOCIAL DE LA PERSONA JURÍDICA O NATURAL MIEMBRO DE LA UTP":
// una etiqueta que no describe nada real, y que además NINGÚN campo del diccionario reconoce.
const UTP_HEADER = 'NOMBRE O RAZÓN SOCIAL DE LA PERSONA JURÍDICA O NATURAL MIEMBRO DE LA UTP';
const TABLA_UN_SOLO_TBL_CON_SUBSECCIONES = NS + tabla(
  fila('ANTECEDENTES PERSONAS NATURALES, JURÍDICAS O REPRESENTANTE DE LA UTP'),
  fila('NOMBRE O RAZÓN SOCIAL', ''),
  fila('ANTECEDENTES DE LOS PROPONENTES PARTICIPANTES DE LA UTP'),
  fila(UTP_HEADER, 'N° DE RUT O CÉDULA DE IDENTIDAD'),
  fila('1', ''),
  fila('2', ''),
  fila('ANTECEDENTE(S) REPRESENTANTE(S) DE LA PERSONA JURIDICA'),
  fila('NOMBRE COMPLETO', ''),
  fila('CÉDULA DE IDENTIDAD', ''),
) + FIN;

// NOTA: en este fixture reducido a mano, indiceFilaEncabezado() no siempre reconoce la fila UTP
// como encabezado real (esa detección se apoya en detalles del XML real de Word —gridSpan,
// anchos— que un fixture simplificado no reproduce fielmente). Da igual: lo que importa —y lo que
// SÍ se verificó contra el .docx REAL con scripts/scratch/_diag-determinista.mts (611669-17-LE26,
// negocio 994)— es que NINGÚN campo de una sub-sección ajena quede pegado a NOMBRE COMPLETO, y
// que las casillas SIGAN siendo visibles (ni resueltas de más ni invisibles). El test de abajo
// prueba exactamente eso, a través de analizarAnexo() (el punto de entrada real), sea cual sea el
// patrón (1 o 1b) que termine resolviendo cada campo en este fixture reducido.
test('la etiqueta de las casillas del representante llega LIMPIA, sin importar qué patrón la resuelva', () => {
  const { xml: norm } = normalizarParaIds(TABLA_UN_SOLO_TBL_CON_SUBSECCIONES);
  const analisis = analizarAnexo(norm);
  const etiquetas = analisis.candidatosCelda.map(c => c.etiqueta);
  // Antes del fix estas dos NO aparecían con su nombre propio en ningún lado — ni resueltas ni
  // pendientes: quedaban invisibles, reclamadas por el segmento viejo pero sin ningún candidato
  // real que las representara.
  assert.ok(etiquetas.some(e => /^nombre completo$/i.test(e.trim())),
    `"NOMBRE COMPLETO" debe aparecer con su propio nombre, no: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.some(e => /^c[ée]dula de identidad$/i.test(e.trim())));
});

// ── indiceRun: UNA sola definición (28-ago-2026) ──────────────────────────────────────────────
// BUG REAL reportado por el usuario ("cuando pide 3 veces el correo lo pone una sola vez"), medido
// después en 67 casillas de 1.216 sobre 179 documentos reales. `detectarBlancosInline` numeraba
// los runs recorriendo párrafos con un regex no-greedy que NO soporta <w:p> anidados — y un cuadro
// de texto (<w:txbxContent>) trae párrafos adentro del párrafo ancla. Desde el primer cuadro de
// texto el índice quedaba corrido respecto del que usa quien ESCRIBE (rellenarRunPorIndice), así
// que el dato terminaba escrito encima de un run ajeno.
//
// Los marcadores van escapados (&lt;…&gt;) igual que en un .docx real: dentro de <w:t> un "<"
// literal rompería el XML, y el pipeline los decodifica antes de mirarlos.
const runsDecodificados = (xml: string) =>
  [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>'));

test('detectarBlancosInline: el indiceRun apunta al run REAL aunque haya cuadros de texto anidados', () => {
  const t = (s: string) => `<w:r><w:t xml:space="preserve">${s}</w:t></w:r>`;
  // Párrafo ancla que ENVUELVE a otros dos párrafos (el caso del cuadro de texto), y después un
  // párrafo normal con el marcador que hay que llenar.
  const xml = '<w:document xmlns:w="urn:w" xmlns:w14="urn:w14"><w:body>'
    + `<w:p w14:paraId="00000001">${t('ancla antes')}`
    + `<w:drawing><w:txbxContent><w:p w14:paraId="00000002">${t('dentro del cuadro uno')}</w:p>`
    + `<w:p w14:paraId="00000003">${t('dentro del cuadro dos')}</w:p></w:txbxContent></w:drawing>`
    + `${t('ancla despues')}</w:p>`
    + `<w:p w14:paraId="00000004">${t('Yo, &lt;NOMBRE DEL OFERENTE&gt;, declaro')}</w:p>`
    + '</w:body></w:document>';

  const blancos = detectarBlancosInline(xml);
  const marcador = blancos.find(b => (b.textoMarcador || '').includes('NOMBRE DEL OFERENTE'));
  assert.ok(marcador, 'el marcador tiene que detectarse');

  // EL CONTRATO: el run apuntado, en la enumeración GLOBAL de <w:t> (la misma que usa
  // rellenarRunPorIndice para escribir), tiene que ser el que de verdad contiene el marcador.
  const runs = runsDecodificados(xml);
  assert.equal(runs[marcador!.indiceRun], 'Yo, <NOMBRE DEL OFERENTE>, declaro');
  // Y la posición dentro de ese run tiene que caer justo sobre el marcador, no al lado.
  assert.equal(
    runs[marcador!.indiceRun].slice(marcador!.posEnTexto, marcador!.posEnTexto + marcador!.largo),
    '<NOMBRE DEL OFERENTE>',
  );
});

test('detectarBlancosInline: el contrato vale para TODOS los blancos de un documento con cuadros', () => {
  const t = (s: string) => `<w:r><w:t xml:space="preserve">${s}</w:t></w:r>`;
  const xml = '<w:document xmlns:w="urn:w" xmlns:w14="urn:w14"><w:body>'
    + `<w:p w14:paraId="00000001">${t('En &lt;CIUDAD&gt;, a &lt;FECHA DE HOY&gt;')}`
    + `<w:drawing><w:txbxContent><w:p w14:paraId="00000002">${t('cuadro')}</w:p></w:txbxContent></w:drawing>`
    + `${t('cola del ancla')}</w:p>`
    + `<w:p w14:paraId="00000003">${t('RUT &lt;RUT DEL OFERENTE&gt; y correo &lt;CORREO ELECTRONICO&gt;')}</w:p>`
    + `<w:p w14:paraId="00000004">${t('firma ____________')}</w:p>`
    + '</w:body></w:document>';

  const runs = runsDecodificados(xml);
  const blancos = detectarBlancosInline(xml);
  assert.ok(blancos.length >= 5, `se esperaban al menos 5 blancos, hubo ${blancos.length}`);
  for (const b of blancos) {
    const run = runs[b.indiceRun];
    assert.ok(run != null, `indiceRun ${b.indiceRun} fuera de rango`);
    const fragmento = run.slice(b.posEnTexto, b.posEnTexto + b.largo);
    // Lo apuntado tiene que ser un blanco de verdad (marcador o raya), nunca texto corriente.
    assert.match(fragmento, /^(<[^<>]+>|_{4,})$/,
      `el run ${b.indiceRun} no tiene un blanco en la posición ${b.posEnTexto}, tiene "${fragmento}"`);
  }
});

// BUG REAL (2495-17-B226, FORMULARIO ADMI-1, 31-ago-2026): la fila "Identificación completa de
// documento en que consta personería:" tiene 62 caracteres — dos más que el tope de largo con que
// el Patrón 1 descarta el texto corrido. Quedaba con CERO candidatos: ni se autocompletaba (nunca
// iba a poder: el dato sale de la escritura pública, no de la ficha) ni aparecía como pendiente,
// así que en pantalla la celda salía vacía y sin ninguna caja donde escribir. Justo la casilla que
// SIEMPRE se llena a mano era la única sin espacio para hacerlo.
test('etiqueta larga dentro de una celda: sigue siendo un campo (regresión 2495-17-B226)', () => {
  const larga = 'Identificación completa de documento en que consta personería:';
  assert.ok(larga.length > 60, 'el caso pierde sentido si la etiqueta deja de pasar los 60 chars');

  const xml = NS + tabla(
    fila('Tipo de sociedad', ''),
    fila(larga, ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);

  assert.ok(etiquetas.includes(larga), `la etiqueta larga debería ofrecer casilla: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.includes('Tipo de sociedad'), 'la fila corta de al lado no debe perderse');
});

// El contrapeso del caso de arriba: subir el tope DENTRO de la celda no puede reabrir la puerta a
// las declaraciones juradas sueltas del cuerpo del documento (1227338-6-LE26, "El oferente que
// suscribe declara bajo juramento que:" rellenado con el RUT del representante). Fuera de una
// tabla el largo sigue siendo la única señal disponible, y sigue valiendo 60.
test('fuera de una celda, el párrafo largo sigue sin ser una etiqueta', () => {
  const declaracion = 'El oferente que suscribe declara bajo juramento lo siguiente respecto de su oferta:';
  const xml = NS + p(declaracion) + p('') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).candidatosCelda.map(c => c.etiqueta);

  assert.ok(!etiquetas.includes(declaracion), `no debería ofrecerse como campo: ${JSON.stringify(etiquetas)}`);
});

// PIE DE FIRMA DE DOS COLUMNAS (1-sep-2026, ANEXO N°2 de Cholchol, reportado con captura: "donde
// dice nombre de la empresa y esta la linea arriba es facil de poner"). El documento pone PRIMERO
// las dos rayas y DESPUES los dos rotulos:
//     "______"  "______"  "NOMBRE EMPRESA"  "FIRMA REPRESENTANTE LEGAL"
// Dos fallas encadenadas: (1) la ventana de leyenda de detectarLineasFirma saltaba por encima de
// la segunda raya y marcaba la PRIMERA como linea de firma —o sea reservada para la imagen—, y
// (2) aun sin eso, una raya sola no tiene nada a su izquierda con que identificarse. La razon
// social no tenia donde escribirse en ningun caso.
test('blancos inline: pie de dos columnas — cada raya toma el rotulo de SU columna', () => {
  const doc = analizarAnexo(normalizarParaIds(
    NS
    + p('____________________________________')
    + p('_______________________________________')
    + p('NOMBRE EMPRESA')
    + p('FIRMA REPRESENTANTE LEGAL')
    + FIN,
  ).xml);

  // La raya de la primera columna queda como casilla de texto, rotulada con su propio rotulo.
  const conRotulo = doc.blancosInline.filter(b => b.rotuloDebajo);
  assert.equal(conRotulo.length, 1);
  assert.equal(conRotulo[0].rotuloDebajo, 'NOMBRE EMPRESA');
  assert.equal(conRotulo[0].contexto, 'NOMBRE EMPRESA');

  // La de la segunda columna NO es una casilla de texto: es donde va la imagen de la firma.
  assert.equal(doc.lineasFirma.length, 1);
});

// ETIQUETA EN SU PROPIO PARRAFO ARRIBA (1-sep-2026, banco de 300 anexos: "(sin contexto)" era la
// categoria mas grande de casillas sin resolver — 238 de 2.170, medido en 44 licitaciones reales).
// Caso real 2448-120-LE26, Formulario_Oferta_Economica.docx: el organismo pone la etiqueta en su
// propio parrafo, deja un parrafo VACIO de espaciado visual, y recien despues viene el blanco —que
// ya trae texto propio ("dias habiles"), asi que no es una raya pura y el rotulo de ABAJO nunca se
// activa para este caso.
test('blancos inline: la etiqueta vive en su propio parrafo ARRIBA, saltando el vacio de espaciado', () => {
  const doc = analizarAnexo(normalizarParaIds(
    NS
    + p('Correo electrónico de contacto:')
    + p('')
    + p('________________ (formato nombre@dominio.cl)')
    + FIN,
  ).xml);

  const candidato = doc.blancosInline.find(b => b.rotuloArriba);
  assert.ok(candidato, `debia encontrar el rotulo de arriba: ${JSON.stringify(doc.blancosInline)}`);
  assert.equal(candidato!.rotuloArriba, 'Correo electrónico de contacto');
  assert.notEqual(candidato!.contexto, '(sin contexto)');
});

// Control 1: si lo que hay arriba (saltando el vacio) es una leyenda de firma, NO se usa como
// rotulo — ahi va la imagen de la firma, no un dato de texto (mismo criterio que rotuloDebajo).
test('blancos inline: el rotulo de arriba NO cruza una leyenda de firma', () => {
  const doc = analizarAnexo(normalizarParaIds(
    NS
    + p('Firma')
    + p('')
    + p('Los Ángeles, ___________________________ (día/mes/año)')
    + FIN,
  ).xml);

  assert.equal(doc.blancosInline.filter(b => b.rotuloArriba).length, 0);
});

// Control 2: si el parrafo inmediatamente arriba YA tiene su propio blanco, es OTRO campo — no hay
// que seguir subiendo a buscar una etiqueta mas lejana que no le pertenece a este blanco.
test('blancos inline: el rotulo de arriba no salta por encima de OTRO campo con blanco propio', () => {
  const doc = analizarAnexo(normalizarParaIds(
    NS
    + p('Correo electrónico de contacto:')
    + p('Teléfono ____________')
    + p('________________ (formato nombre@dominio.cl)')
    + FIN,
  ).xml);

  const candidato = doc.blancosInline.find(b => /formato nombre/.test(b.parrafoCompleto));
  assert.ok(candidato);
  assert.ok(!candidato!.rotuloArriba, `no debia heredar la etiqueta de dos parrafos arriba: ${candidato!.rotuloArriba}`);
});

// EDITAR LO QUE SE LLENO SOLO (1-sep-2026, pedido explicito del usuario: "que nos deje editar las
// cosas que ponemos automaticas... no para que aprenda a llenar sino para no cometer errores").
// La correccion viaja por `respuestas[id]`, el mismo canal de las casillas escritas a mano. Las
// CELDAS ya lo respetaban; los blancos INLINE no, asi que la correccion se perdia en silencio y el
// documento salia con el valor viejo. Mismo patron de fijacion por fuente que el test de arriba:
// generarAnexoFinal no tiene fixture completo, y lo que hay que garantizar es que ese cruce exista.
test('generarAnexoFinal: una correccion del humano pisa el valor automatico tambien en los inline', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const src = readFileSync(fileURLToPath(new URL('../anexos-rellenar.ts', import.meta.url)), 'utf8');
  assert.match(src, /for \(const a of inlineAuto\) \{[\s\S]{0,600}respuestas\[`inline:\$\{a\.b\.indiceRun\}:\$\{a\.b\.posEnTexto\}`\]/,
    'el bucle de inlineAuto debe mirar la respuesta del humano antes de escribir su propio valor');
  // Y cada valor automatico tiene que salir CON su id: sin id, la pantalla no tiene por donde
  // mandar la correccion y el boton de editar no puede existir.
  assert.match(src, /id: `celda:\$\{m\.c\.indice\}`/);
  assert.match(src, /id: `inline:\$\{a\.b\.indiceRun\}:\$\{a\.b\.posEnTexto\}`/);
});

// LEYENDA ARRIBA, RAYA ABAJO (1-sep-2026, FORMULARIO N°3 PROGRAMA DE INTEGRIDAD, reportado con
// captura: "no me da la opcion de poner la firma, el boton sale directo a generar documento").
// El pie es "Firma del oferente o de su(s) representante(s), si es persona juridica" y DEBAJO la
// linea. El Caso A busca la leyenda debajo de la raya, el B en el mismo parrafo y el C exige
// `esEtiquetaDeCampo`, que una leyenda de once palabras no pasa: el documento salia con CERO
// lugares de firma y el paso de firma ni aparecia.
test('lineas de firma: la leyenda ARRIBA y la raya DEBAJO tambien es un bloque de firma', () => {
  const doc = analizarAnexo(normalizarParaIds(
    NS
    + p('Firma del oferente o de su(s) representante(s), si es persona juridica')
    + p('__________________________')
    + p('NOMBRE DEL OFERENTE')
    + p('RUT DEL OFERENTE')
    + FIN,
  ).xml);

  assert.equal(doc.lineasFirma.length, 1);
  assert.match(doc.lineasFirma[0].contexto, /Firma del oferente/);

  // Y esa raya NO es una casilla de texto: el rotulo de abajo ("NOMBRE DEL OFERENTE") no la
  // convierte en el lugar donde escribir la razon social — ahi va la imagen de la firma.
  assert.equal(doc.blancosInline.filter(b => b.rotuloDebajo).length, 0);
});

// ROTULO-PLACEHOLDER PEGADO AL BLANCO (mismo documento, mismo reporte: "dice Yo, NOMBRE APELLIDOS
// y despues pones el nombre del representante, y eso no puede ser"). El organismo escribe en
// MAYUSCULAS que va en la casilla; al rellenar solo el blanco quedaba la instruccion impresa en
// medio de la declaracion jurada.
test('blancos inline: el rotulo en MAYUSCULAS pegado antes del blanco se reemplaza con el valor', () => {
  const doc = analizarAnexo(normalizarParaIds(
    NS + p('Yo, NOMBRE APELLIDO ______________, cedula de identidad N° _____________,') + FIN,
  ).xml);

  const [nombre, cedula] = doc.blancosInline;
  assert.equal(nombre.absorbeAntes, 'NOMBRE APELLIDO '.length);
  // "cedula de identidad N°" va en minusculas y ES parte de la oracion: no se toca, o el dato
  // quedaria suelto sin decir que es.
  assert.equal(cedula.absorbeAntes, undefined);
});

// DESAMBIGUAR DUPLICADOS: EL CORTE CIEGO NO PUEDE TRAGARSE LA ETIQUETA VECINA (1-sep-2026,
// 2018-27-LP26, FORMATO DE IDENTIFICACIÓN DEL PROPONENTE, reportado con captura). Esta tabla real
// repite "Nombre o razón social del proponente / …U.T.P." y "Cédula de identidad del proponente /
// …U.T.P." dos veces cada una (proponente + representante), así que desambiguarDuplicados les
// antepone la fila vecina como contexto ("… — Cédula de identidad del…"). Dos bugs encadenados:
//   1. El corte ciego a 160 recortaba la CADENA COMBINADA completa, así que la propia etiqueta de
//      la celda perdía su cola ("…de los integrantes de la U.T.P.") y ningún patrón calzaba.
//   2. Si el corte caía justo dentro de un paréntesis sin cerrar de la fila vecina ("(si se
//      tratase de"), ese "(" sobrevivía pegado a la fila SIGUIENTE y el borrador de paréntesis de
//      normalizarEtiqueta cruzaba hasta el ")" de esa otra celda, borrando su etiqueta entera.
test('resolverDeterminista: la tabla real de proponente/UTP resuelve las 7 casillas, sin filtrar nombres donde va el teléfono', () => {
  const xml = NS + tabla(
    fila('Nombre o razón social del proponente / Nombre o razón social de los integrantes de la U.T.P.', ''),
    fila('Cédula de identidad del proponente / cédula de identidad de cada uno de los integrantes de la U.T.P.', ''),
    fila('Domicilio del proponente.', ''),
    fila('Número de teléfono, correo electrónico (e-mail).', ''),
    fila('Nombre representante legal o convencional. (si se tratase de persona jurídica o de UTP)', ''),
    fila('Cédula de identidad del representante del proponente', ''),
    fila('Domicilio del representante del proponente', ''),
    fila('Número de teléfono, correo electrónico (e-mail).', ''),
    fila('Nombre o razón social del proponente / Nombre o razón social de los integrantes de la U.T.P.', ''),
    fila('Cédula de identidad del proponente / cédula de identidad de cada uno de los integrantes de la U.T.P.', ''),
  ) + FIN;
  const doc = analizarAnexo(normalizarParaIds(xml).xml);
  const empresa: EmpresaCampos = {
    razon_social: 'Inversiones Claro ARZ SPA', rut: '76.902.659-2', direccion: 'Barros Arana N°492, Concepción',
    region: 'Región del Bío Bío', giro: 'Venta de Maquinaria', tipo_persona_juridica: 'SpA',
    fecha_sociedad: null, fecha_escritura: null, notaria: null, numero_repertorio: null, fojas_numero_anio: null,
    representante_nombre: 'Santiago López', representante_rut: '15.875.453-3', representante_cargo: 'Ingeniero',
    email1: 'ventas@grupoica.cl', telefono1: '+569 3146 2445',
    banco_tipo_cuenta: null, banco_numero: null, banco_nombre: null, banco_email: null,
    banco_titular_nombre: null, banco_titular_rut: null, firma_url: null, timbre_url: null,
  };
  const r = resolverDeterminista({
    candidatos: doc.candidatosCelda, blancosInline: doc.blancosInline, parrafos: doc.parrafos, empresa,
  });
  const valores = doc.candidatosCelda.map(c => (r.celda.get(c.indice)?.tipo === 'auto' ? (r.celda.get(c.indice) as any).valor : null));
  assert.deepEqual(valores, [
    'Inversiones Claro ARZ SPA', '76.902.659-2', 'Barros Arana N°492, Concepción', null,
    'Santiago López', '15.875.453-3', 'Barros Arana N°492, Concepción', null,
    'Inversiones Claro ARZ SPA', '76.902.659-2',
  ], 'las 7 casillas de proponente/representante se llenan; el teléfono/correo combinado sigue pendiente (sin dictamen), no con un nombre');
});

// PLACEHOLDER "REEMPLAZAR ESTE TEXTO POR X" (1-sep-2026, FORMATO N°2 DECLARACIÓN SIMPLE,
// 4328-32-LP26, reportado por el usuario). El párrafo vive SOLO, sin ninguna celda vacía al lado
// (el patrón 1 exige un párrafo vacío INMEDIATAMENTE después) — sin un detector propio, era
// invisible: ni completado, ni siquiera ofrecido como pendiente.
test('celdas: "REEMPLAZAR ESTE TEXTO POR X" es candidato con reemplazarTexto=true, salvo la firma', () => {
  const xml = NS
    + tabla(fila('REEMPLAZAR ESTE TEXTO POR EL NOMBRE Y RUT DEL REPRESENTANTE LEGAL'))
    + tabla(fila('REEMPLAZAR ESTE TEXTO POR LA FIRMA DEL REPRESENTANTE LEGAL'))
    + FIN;
  const candidatos = analizarAnexo(normalizarParaIds(xml).xml).candidatosCelda;
  const nombreYRut = candidatos.find(c => c.etiqueta === 'EL NOMBRE Y RUT DEL REPRESENTANTE LEGAL');
  assert.ok(nombreYRut, `debía detectarse como candidato: ${JSON.stringify(candidatos.map(c => c.etiqueta))}`);
  assert.equal(nombreYRut!.reemplazarTexto, true);

  // La firma NO se ofrece como casilla de texto — ahí va la imagen (mecanismo aparte).
  assert.ok(!candidatos.some(c => /firma/i.test(c.etiqueta)), 'la firma no debe ofrecerse como texto a reemplazar');
});

// BUG REAL (2-sep-2026, reportado con captura): excluir la firma de arriba de `candidatosCelda`
// bastaba para no ofrecerla como casilla de texto, pero el párrafo quedaba sin NINGÚN mecanismo
// que lo vaciara — "REEMPLAZAR ESTE TEXTO POR LA FIRMA DEL REPRESENTANTE LEGAL" sobrevivía tal
// cual en el documento final (detectarLineasFirma solo lo reconoce como lugar de firma cuando hay
// un párrafo vacío justo antes — Caso C — y este placeholder vive SOLO, pegado a lo anterior, que
// es el caso más común). `placeholdersFirmaSinTexto` lo captura igual, para vaciarlo siempre al
// generar (ver generarAnexoFinal), exista o no un lugar de firma detectado ahí.
test('placeholdersFirmaSinTexto: "REEMPLAZAR ESTE TEXTO POR LA FIRMA…" se captura aunque no haya ningún párrafo vacío alrededor', () => {
  const xml = NS + tabla(fila('REEMPLAZAR ESTE TEXTO POR LA FIRMA DEL REPRESENTANTE LEGAL')) + FIN;
  const analisis = analizarAnexo(normalizarParaIds(xml).xml);
  assert.equal(analisis.candidatosCelda.length, 0, 'no se ofrece como casilla de texto');
  assert.equal(analisis.lineasFirma.length, 0, 'sin un vacío alrededor, tampoco es un lugar de firma clásico');
  assert.equal(analisis.placeholdersFirmaSinTexto.length, 1, 'pero SÍ se captura para vaciarlo al generar');
  assert.match(analisis.placeholdersFirmaSinTexto[0].paraId, /^[0-9A-F]{8}$/);
});

test('placeholdersFirmaSinTexto: reconoce "EL TIMBRE" además de "LA FIRMA"', () => {
  const xml = NS + tabla(fila('REEMPLAZAR ESTE TEXTO POR EL TIMBRE DE LA EMPRESA')) + FIN;
  const analisis = analizarAnexo(normalizarParaIds(xml).xml);
  assert.equal(analisis.placeholdersFirmaSinTexto.length, 1);
});

// "YO," EN SU PROPIA CELDA (1-sep-2026, FORMATO N°2 DECLARACIÓN SIMPLE DE ACEPTACIÓN DE BASES,
// 4328-32-LP26, reportado por el usuario con captura: "aquí dice yo y lo dejas vacío... debería
// ir el nombre del representante legal"). Tabla [Yo,][ ][C.I. N°][RUT]: "Yo," termina en coma, y
// la regla que descarta un párrafo terminado en coma (pensada para no confundir el final de una
// oración con una etiqueta real) la sacaba ANTES de llegar al diccionario — la casilla del nombre
// quedaba invisible (ni auto ni pendiente) mientras "C.I. N°" al lado sí se llenaba.
test('celdas: "Yo," en su propia celda es candidato — no se confunde con el final de una oración', () => {
  const xml = NS + tabla(
    fila('Yo,', '', 'C.I. N°', ''),
  ) + FIN;
  const candidatos = analizarAnexo(normalizarParaIds(xml).xml).candidatosCelda;
  const etiquetas = candidatos.map(c => c.etiqueta);
  assert.ok(etiquetas.includes('Yo,'), `"Yo," debía ofrecerse como candidato: ${JSON.stringify(etiquetas)}`);

  // Control: un párrafo que de verdad termina una oración ("SANTIAGO.", con punto — o cualquier
  // texto terminado en coma que NO sea "Yo,") sigue descartándose como siempre.
  const xmlControl = NS + tabla(fila('Contacto,', '')) + FIN;
  const candidatosControl = analizarAnexo(normalizarParaIds(xmlControl).xml).candidatosCelda;
  assert.ok(!candidatosControl.some(c => c.etiqueta === 'Contacto,'), 'una coma que no es "Yo," se sigue descartando');
});

// CHECKBOXES NATIVOS DE WORD EN GRUPO (2-sep-2026, FORMATO N°6 PROGRAMAS DE INTEGRIDAD,
// 4328-32-LP26, reportado por el usuario: "tampoco me deja marcar en los recuadros"). Tabla
// [Requerimientos del Servicio | Cumple | No cumple] con una fila de datos cuyas dos últimas
// celdas son controles de contenido `<w:sdt>` con `<w14:checkbox>`, no texto ni un blanco normal.
const filaConCheckbox = (requisito: string, marcadoCumple = '0', marcadoNoCumple = '0') => `<w:tr>
  <w:tc><w:p><w:r><w:t xml:space="preserve">${requisito}</w:t></w:r></w:p></w:tc>
  <w:sdt><w:sdtPr><w:id w:val="1"/><w14:checkbox>
    <w14:checked w14:val="${marcadoCumple}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/>
  </w14:checkbox></w:sdtPr><w:sdtContent><w:tc><w:p w14:paraId="AAAAAAAA"><w:r><w:t>☐</w:t></w:r></w:p></w:tc></w:sdtContent></w:sdt>
  <w:sdt><w:sdtPr><w:id w:val="2"/><w14:checkbox>
    <w14:checked w14:val="${marcadoNoCumple}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/>
  </w14:checkbox></w:sdtPr><w:sdtContent><w:tc><w:p w14:paraId="BBBBBBBB"><w:r><w:t>☐</w:t></w:r></w:p></w:tc></w:sdtContent></w:sdt>
</w:tr>`;

test('checkboxes: un par Cumple/No cumple en la misma fila se detecta como UN grupo de elección', () => {
  const xml = NS
    + `<w:tbl><w:tblPr/><w:tr><w:tc><w:p><w:r><w:t>Requerimientos del Servicio</w:t></w:r></w:p></w:tc>`
    + `<w:tc><w:p><w:r><w:t>Cumple</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>No cumple</w:t></w:r></w:p></w:tc></w:tr>`
    + filaConCheckbox('El oferente posee un programa de integridad.')
    + `</w:tbl>` + FIN;
  const grupos = analizarAnexo(normalizarParaIds(xml).xml).gruposCheckbox;

  assert.equal(grupos.length, 1);
  assert.equal(grupos[0].contexto, 'El oferente posee un programa de integridad.');
  assert.deepEqual(grupos[0].opciones.map(o => o.etiqueta), ['Cumple', 'No cumple']);
  assert.deepEqual(grupos[0].opciones.map(o => o.marcado), [false, false]);
  assert.equal(grupos[0].opciones[0].paraId, 'AAAAAAAA');
  assert.equal(grupos[0].opciones[1].paraId, 'BBBBBBBB');
});

test('checkboxes: refleja cuál opción viene YA marcada en el documento', () => {
  const xml = NS
    + `<w:tbl><w:tblPr/><w:tr><w:tc><w:p><w:r><w:t>Req</w:t></w:r></w:p></w:tc>`
    + `<w:tc><w:p><w:r><w:t>Cumple</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>No cumple</w:t></w:r></w:p></w:tc></w:tr>`
    + filaConCheckbox('Requisito', '1', '0')
    + `</w:tbl>` + FIN;
  const grupos = analizarAnexo(normalizarParaIds(xml).xml).gruposCheckbox;
  assert.deepEqual(grupos[0].opciones.map(o => o.marcado), [true, false]);
});

test('checkboxes: un checkbox SUELTO (sin hermano en su fila) no forma grupo — fuera de alcance a propósito', () => {
  const filaUnSoloCheckbox = `<w:tr><w:tc><w:p><w:r><w:t>Acepto los términos</w:t></w:r></w:p></w:tc>
    <w:sdt><w:sdtPr><w:id w:val="1"/><w14:checkbox><w14:checked w14:val="0"/>
      <w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/>
    </w14:checkbox></w:sdtPr><w:sdtContent><w:tc><w:p w14:paraId="CCCCCCCC"><w:r><w:t>☐</w:t></w:r></w:p></w:tc></w:sdtContent></w:sdt>
  </w:tr>`;
  const xml = NS
    + `<w:tbl><w:tblPr/><w:tr><w:tc><w:p><w:r><w:t>Encabezado</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Marca</w:t></w:r></w:p></w:tc></w:tr>`
    + filaUnSoloCheckbox
    + `</w:tbl>` + FIN;
  const grupos = analizarAnexo(normalizarParaIds(xml).xml).gruposCheckbox;
  assert.equal(grupos.length, 0);
});

// BUG REAL (FORMATOS_ADMINISTRATIVOS.docx, 15-sep-2026, reportado por el usuario con captura:
// "me duplica las cosas... tampoco me lee el nombre del proyecto ni el id"): "NOMBRE COMPLETO DEL
// OFERENTE:" / <párrafo vacío, puro espaciado> / "______" en TRES párrafos separados generaba DOS
// candidatos independientes para el MISMO dato — uno de patrón 1 (etiqueta + celda vacía,
// apuntando al párrafo de espaciado) y otro de patrón 2 (inline, la raya real, vía
// rotuloArribaDelBlanco) — así que el motor de relleno escribía el mismo valor dos veces.
test('etiqueta / párrafo vacío de espaciado / raya, en TRES párrafos: un solo candidato, no dos (regresión FORMATOS_ADMINISTRATIVOS.docx)', () => {
  const xml = unificarRunsDeMarcadores(normalizarParaIds(
    NS + p('NOMBRE COMPLETO DEL OFERENTE:') + p('') + p('_'.repeat(70)) + FIN,
  ).xml);
  const analisis = analizarAnexo(xml);
  assert.equal(analisis.candidatosCelda.length, 0, 'patrón 1 no debe ofrecer el párrafo vacío de espaciado');
  assert.equal(analisis.camposConDosPuntos.length, 0, 'tampoco patrón "campo con dos puntos"');
  assert.equal(analisis.blancosInline.length, 1);
  assert.equal(analisis.blancosInline[0].rotuloArriba, 'NOMBRE COMPLETO DEL OFERENTE');

  const empresa = { razon_social: 'Inversiones Claro ARZ SPA' } as unknown as EmpresaCampos;
  const resultado = resolverDeterminista({
    candidatos: analisis.candidatosCelda, blancosInline: analisis.blancosInline,
    parrafos: analisis.parrafos, empresa,
  });
  assert.equal(resultado.inline.size, 1);
  assert.equal(([...resultado.inline.values()][0] as any).valor, 'Inversiones Claro ARZ SPA');
});

// BUG REAL (mismo caso): "NOMBRE COMPLETO REPRESENTANTE LEGAL:" quedaba "(sin contexto)" porque
// RE_ROTULO_ES_FIRMA (pensada para el caption DEBAJO de una raya de firma, ej. "FIRMA REPRESENTANTE
// LEGAL") se reusaba también para el rótulo ARRIBA de un blanco, donde "representante legal" casi
// siempre es la COLA de una etiqueta real que pide un dato de esa persona, no un caption de firma.
test('rotuloArribaDelBlanco: "NOMBRE COMPLETO REPRESENTANTE LEGAL:" resuelve, no queda "(sin contexto)" (regresión FORMATOS_ADMINISTRATIVOS.docx)', () => {
  const xml = unificarRunsDeMarcadores(normalizarParaIds(
    NS + p('NOMBRE COMPLETO REPRESENTANTE LEGAL:') + p('') + p('_'.repeat(70)) + FIN,
  ).xml);
  const analisis = analizarAnexo(xml);
  assert.equal(analisis.blancosInline[0].rotuloArriba, 'NOMBRE COMPLETO REPRESENTANTE LEGAL');

  const empresa = { representante_nombre: 'Santiago Osvaldo López Palavecino' } as unknown as EmpresaCampos;
  const resultado = resolverDeterminista({
    candidatos: [], blancosInline: analisis.blancosInline, parrafos: analisis.parrafos, empresa,
  });
  assert.equal(([...resultado.inline.values()][0] as any).valor, 'Santiago Osvaldo López Palavecino');
});

// Guardarraíl: un rótulo ARRIBA que SÍ es puramente un caption de firma (sin ningún dato pegado
// adelante) se sigue descartando — esto no debe reabrirse.
test('rotuloArribaDelBlanco: "REPRESENTANTE LEGAL" a secas sigue sin contexto (no es un campo, es un caption de firma)', () => {
  const xml = unificarRunsDeMarcadores(normalizarParaIds(
    NS + p('REPRESENTANTE LEGAL') + p('') + p('_'.repeat(70)) + FIN,
  ).xml);
  const analisis = analizarAnexo(xml);
  assert.equal(analisis.blancosInline[0].rotuloArriba, undefined);
});

// BUG REAL (id licitación en orden invertido, mismo caso): el organismo copia el rótulo tal cual lo
// muestra el propio portal de Mercado Público, con "adquisición" AL PRINCIPIO en vez de "ID"/"N°"
// primero — ninguna entrada previa del diccionario lo cubría.
test('campoDeEtiquetaInequivoca: "ADQUISICIÓN CHILE COMPRA ID N°" (orden invertido) resuelve a licitacion_codigo', async () => {
  const { campoDeEtiquetaInequivoca } = await import('../anexos-determinista');
  assert.equal(campoDeEtiquetaInequivoca('ADQUISICIÓN CHILE COMPRA ID N°:'), 'licitacion_codigo');
  assert.equal(campoDeEtiquetaInequivoca('Adquisición ID'), 'licitacion_codigo');
});

// 21-sep-2026 (1340-50-LE26, ANEXO N°5, reportado con captura): "En Valdivia a ___ de ______del 20__,
// don/doña…" — el organismo imprime el siglo y deja DOS guiones bajos para "26". Bajo el umbral de 4
// era invisible: día y mes salían llenos y el año quedaba "20__".
test('año corto: "del 20__" con solo dos guiones se detecta y se resuelve como los 2 últimos dígitos', () => {
  const texto = 'En Valdivia a _____ de ________del 20__, don/doña ______________, RUT __________, viene en declarar:';
  const a = analizarAnexo(normalizarParaIds(NS + p(texto) + FIN).xml);
  const anio = a.blancosInline.find(b => b.contexto === 'del 20');
  assert.ok(anio, 'el blanco del año debe detectarse');
  assert.equal(anio!.largo, 2);
  assert.equal(a.blancosInline.length, 5, 'día, mes, año, nombre y RUT');

  const r = resolverDeterminista({
    candidatos: [], parrafos: a.parrafos, blancosInline: a.blancosInline, empresa: { fecha_hoy_anio_corto: '26' } as any,
  });
  const resueltos = [...r.inline.values()] as Array<{ campo?: string; valor?: string }>;
  assert.equal(resueltos.find(v => v.campo === 'fecha_hoy_anio_corto')?.valor, '26');
  assert.ok(!resueltos.some(v => v.campo === 'fecha_hoy_anio'), 'no debe escribirse "2026" detrás del "20" impreso');
});

test('año corto: el blanco de 2 guiones NO se acepta fuera de la fórmula de fecha', () => {
  for (const texto of ['Código 20__ del proveedor', 'Se ha cede 20__ unidades', 'Sección 20__']) {
    const a = analizarAnexo(normalizarParaIds(NS + p(texto) + FIN).xml);
    assert.equal(a.blancosInline.length, 0, texto);
  }
});

// 21-sep-2026 (1340-50-LE26, ANEXO N°6, reportado con captura): "…o su representada, ___ (Sí/No) tiene
// programas de integridad…". La raya de 2-3 guiones no existía como casilla y el asistente no tenía
// dónde responder. La respuesta es decisión suya: se detecta y NO se autocompleta.
test('pregunta Sí/No: la raya corta antes de "(Sí/No)" es una casilla, con la pregunta como rótulo y sin autollenar', () => {
  for (const n of [2, 3, 4]) {
    const texto = `Que, él o ella, o su representada, ${'_'.repeat(n)} (Sí/No) tiene programas de integridad y ética empresarial.`;
    const a = analizarAnexo(normalizarParaIds(NS + p(texto) + FIN).xml);
    assert.equal(a.blancosInline.length, 1, `${n} guiones`);
    assert.equal(a.blancosInline[0].largo, n);
    assert.match(a.blancosInline[0].contexto, /^\(Sí\/No\) tiene programas de integridad/);
    const r = resolverDeterminista({ candidatos: [], parrafos: a.parrafos, blancosInline: a.blancosInline, empresa: { programa_integridad_respuesta: 'SÍ' } as any });
    assert.equal(r.inline.size, 0, 'la respuesta de integridad nunca se autocompleta');
  }
  // Control: una raya corta que NO va seguida de "(Sí/No)" sigue sin ser casilla.
  assert.equal(analizarAnexo(normalizarParaIds(NS + p('Marca ___ Modelo ___') + FIN).xml).blancosInline.length, 0);
});

// Caso real 4022-19-LE26 (Municipalidad de Putre), Anexo 4: «Descripción | Precio Total» con
// «Valor neto», «Impuesto IVA», «Valor Total» apilados en la celda de Precio Total, sin casilla al
// lado. El neto terminaba en la celda «Descripción» (heredaba los tres rótulos como etiqueta).
test('Neto / IVA / total apilados en una celda: cada rótulo es su casilla y la vecina no los hereda', () => {
  const celdaApilada = `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="pct"/></w:tcPr>${p('')}${p('')}${p('Valor neto')}${p('Impuesto IVA')}${p('Valor Total')}</w:tc>`;
  const xml = NS + tabla(
    fila('Descripción', 'Precio Total'),
    `<w:tr>${celda('')}${celdaApilada}</w:tr>`,
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const cands = analizarAnexo(norm).candidatosCelda;
  assert.deepEqual(cands.filter(c => c.pieApilado).map(c => [c.etiqueta, c.pieApilado, c.dosPuntos]),
    [['Valor neto', 'neto', true], ['Impuesto IVA', 'iva', true], ['Valor Total', 'bruto', true]]);
  assert.ok(cands.some(c => c.etiqueta === 'Descripción'), cands.map(c => c.etiqueta).join(' | '));
  assert.ok(!cands.some(c => !c.pieApilado && /valor neto/i.test(c.etiqueta)));
});

test('Una celda con un rótulo apilado y texto ajeno no se toma como pie apilado', () => {
  const celdaMixta = `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="pct"/></w:tcPr>${p('Valor neto')}${p('Incluye flete a bodega municipal')}</w:tc>`;
  const xml = NS + tabla(fila('Descripción', 'Precio Total'), `<w:tr>${celda('')}${celdaMixta}</w:tr>`) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  assert.ok(!analizarAnexo(norm).candidatosCelda.some(c => c.pieApilado));
});

// 2827-102-LE26, «FORMULARIO PROPUESTA ECONÓMICA». Dos errores en el mismo anexo:
//  · «3.-NOMBRE DEL REPRESENTANTE LEGAL:» + raya y «4.-R.U.T. DEL REPRESENTANTE LEGAL:» + raya se
//    tomaban como leyendas de firma (dicen «representante legal») y bajo la raya del NOMBRE salía el RUT.
//  · «V.-NOMBRE Y FIRMA DEL PROPONENTE:», vacíos y «Nombre y Firma del Proponente» eran 5 lugares
//    de firma y el nombre del firmante se escribía 5 veces.
test('etiqueta con dos puntos no es leyenda de firma, y un pie = un lugar de firma (regresión 2827-102-LE26)', () => {
  const xml = NS
    + p('3.-NOMBRE DEL REPRESENTANTE LEGAL: ') + p('______________________________________')
    + p('4.-R.U.T. DEL REPRESENTANTE LEGAL: ') + p('______________________________________')
    + p('5.-DIRECCION DEL PROPONENTE')
    + p('') + p('V.-NOMBRE Y FIRMA DEL PROPONENTE:') + p('') + p('') + p('')
    + p('Nombre y Firma del Proponente') + p('') + p('')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const analisis = analizarAnexo(norm);
  assert.equal(analisis.lineasFirma.length, 1, JSON.stringify(analisis.lineasFirma.map(f => [f.indice, f.contexto])));
  assert.equal(analisis.lineasFirma[0].contexto, 'Nombre y Firma del Proponente');
  // Las dos rayas quedan como casillas de texto, con su etiqueta de arriba.
  const rayas = analisis.blancosInline.filter(b => /^_+$/.test((b.parrafoCompleto ?? '').trim()));
  assert.deepEqual(rayas.map(b => b.rotuloArriba?.trim()), ['3.-NOMBRE DEL REPRESENTANTE LEGAL', '4.-R.U.T. DEL REPRESENTANTE LEGAL']);
});

test('pie con raya de firma y raya de NOMBRE debajo: se firma en la de la leyenda de abajo (regresión 1057499-59-LE26)', () => {
  const xml = NS
    + p('Declaro conocer las bases.') + p('')
    + p('_______________________________________') + p('FIRMA DEL PROPONENTE O REPRESENTANTE LEGAL')
    + p('_________________________________________') + p('NOMBRE')
    + p('_____________________________________') + p('RUT')
    + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const firmas = analizarAnexo(norm).lineasFirma;
  assert.equal(firmas.length, 1);
  assert.equal(firmas[0].indice, 2, 'la raya de arriba, la que tiene «FIRMA…» debajo');
});

test('totales al pie «Valor total / Neto / Con Iva»: el neto en «Neto», el total con IVA en «Con Iva» y «Valor total» vacío (regresión 2827-102-LE26)', () => {
  // Como en el Word real: el rótulo va en la columna «Valor» y la casilla del monto queda a la izquierda.
  const xml = NS + tabla(
    fila('Detalle', 'Valor'),
    fila('barredora industrial', ''),
    fila('barredora manual', ''),
    fila('', 'Valor total'),
    fila('', 'Neto'),
    fila('', 'Con Iva'),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);
  const idx = tablas[0].filas.slice(1, 3).map(f => f.celdas[1].indiceGlobal!);
  const valores = new Map([[idx[0], 19_773_000], [idx[1], 609_989]]);
  const porRotulo = new Map(calcularTotalesAlPie(tablas, i => valores.get(i) ?? null).map(r => [r.etiqueta.trim(), r.valor]));
  assert.equal(porRotulo.get('Neto'), '20.382.989', JSON.stringify([...porRotulo]));
  assert.equal(porRotulo.get('Con Iva'), '24.255.757');
  assert.equal(porRotulo.has('Valor total'), false);
});

test('«Nombre Licitación» centrado y sin dos puntos es una casilla (2827-102-LE26, Anexo 1)', async () => {
  const { detectarCamposConDosPuntos } = await import('../anexos-detectar');
  const p = (indice: number, texto: string, centrado = false) => ({ indice, paraId: `P${indice}`, texto, centrado }) as any;
  const r = detectarCamposConDosPuntos([p(0, 'IDENTIFICACIÓN DEL OFERENTE', true), p(1, 'Nombre Licitación ', true), p(2, 'ID: ____')]);
  assert.deepEqual(r.map(c => c.etiqueta), ['Nombre Licitación']);
});

test('compactarVaciosDeRelleno: baja los vacíos de antes de la firma y del final sin quitar párrafos (2827-102-LE26, Anexo 1)', async () => {
  const { compactarVaciosDeRelleno, listarParrafos } = await import('../anexos-docx');
  const vacio = '<w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="right"/></w:pPr></w:p>';
  const xml = '<w:document><w:body>'
    + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Firma</w:t></w:r></w:p><w:p></w:p><w:p></w:p><w:p></w:p><w:p></w:p><w:p></w:p></w:tc></w:tr></w:tbl>'
    + vacio.repeat(8)
    + '<w:p><w:r><w:t>__________________ Nombre y Firma del Proponente</w:t></w:r></w:p>'
    + vacio.repeat(4)
    + '<w:sectPr><w:pgSz w:w="12240" w:h="18720"/></w:sectPr></w:body></w:document>';
  const n = compactarVaciosDeRelleno(xml);
  assert.equal(listarParrafos(n).length, listarParrafos(xml).length);                 // ningún párrafo se pierde
  assert.equal((n.match(/w:line="80" w:lineRule="exact"/g) || []).length, 5 + 4);       // 8-3 antes de la firma + 4 al final
  assert.ok(n.includes('Nombre y Firma del Proponente'));
  assert.equal(compactarVaciosDeRelleno(n), n);                                        // idempotente
  const celda = n.slice(n.indexOf('<w:tbl>'), n.indexOf('</w:tbl>'));
  assert.ok(!celda.includes('w:line="80"'));                                           // los vacíos de una tabla no se tocan
  const conSalto = xml.replace(vacio.repeat(4), vacio + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' + vacio);
  assert.ok(compactarVaciosDeRelleno(conSalto).includes('<w:br w:type="page"/>'));      // un salto de página queda como está
});

test('pie «Valor total / Neto / Con Iva» bajo la columna Valor: el monto va en la celda del rótulo, no a su izquierda (2827-102-LE26, Anexo 4)', async () => {
  const { calcularTotalesAlPie } = await import('../anexos-totales-seccion');
  const celda = (texto: string, indiceGlobal: number | null, paraId: string, parrafo: number) =>
    ({ texto, indiceGlobal, anchoPct: 50, ultimoParaId: paraId, indicesParrafos: [parrafo] });
  const tabla = { indicePrimero: 0, filas: [
    { celdas: [celda('Detalle', null, 'h1', 0), celda('Valor', null, 'h2', 1)] },
    { celdas: [celda('barredora industrial', null, 'a1', 2), celda('', 3, 'a2', 3)] },
    { celdas: [celda('barredora manual', null, 'b1', 4), celda('', 5, 'b2', 5)] },
    { celdas: [celda('', 6, 'c1', 6), celda('Valor total', null, 'c2', 7)] },
    { celdas: [celda('', 8, 'd1', 8), celda('Neto', null, 'd2', 9)] },
    { celdas: [celda('', 10, 'e1', 10), celda('Con Iva', null, 'e2', 11)] },
  ] } as any;
  const precios: Record<number, number> = { 3: 19773000, 5: 774687 };
  const r = calcularTotalesAlPie([tabla], i => precios[i] ?? null);
  const neto = r.find(x => /neto/i.test(x.etiqueta))!, bruto = r.find(x => /iva/i.test(x.etiqueta))!;
  assert.equal(neto.valor, '20.547.687');
  assert.equal(neto.paraId, 'd2');            // la celda del rótulo, no la vacía de la izquierda (d1)
  assert.equal(neto.anexar, true);
  assert.equal(bruto.valor, '24.451.748');
  assert.equal(bruto.paraId, 'e2');
});

// BUG REAL (2483-265-LE26, ANEXO Nº 1): tabla MEZCLADA — filas de 2 celdas («DOMICILIO : | COMUNA :») y filas de
// 1 celda que SON campos («RUT :», «NOMBRE REPRESENTANTE LEGAL :»). Como la tabla tiene filas de varias celdas, las
// de 1 celda se tomaban por título mergeado y el RUT y el representante legal salían en blanco. Un título real
// («DATOS DEL PROPONENTE:») no empieza nombrando el dato que pide.
test('tabla mezclada: una fila de 1 celda «RUT :» es un campo, «DATOS DEL PROPONENTE:» sigue siendo título (2483-265-LE26)', () => {
  const xml = NS + tabla(
    fila('DATOS DEL PROPONENTE:'),
    fila('RUT :'),
    fila('DOMICILIO :', 'COMUNA :'),
    fila('NOMBRE REPRESENTANTE LEGAL :'),
    fila('RUT REPRESENTANTE LEGAL :'),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = analizarAnexo(norm).camposConDosPuntos.map(c => c.etiqueta);
  assert.ok(etiquetas.includes('RUT'), `falta RUT: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.includes('NOMBRE REPRESENTANTE LEGAL'), `falta el representante: ${JSON.stringify(etiquetas)}`);
  assert.ok(etiquetas.includes('RUT REPRESENTANTE LEGAL'), `falta el RUT del representante: ${JSON.stringify(etiquetas)}`);
  assert.ok(!etiquetas.some(e => e.includes('DATOS DEL PROPONENTE')), `el título no es un campo: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (2483-265-LE26, ANEXO Nº 1): «OFERENTE:» es la primera fila de una tabla que vive en un cuadro de
// texto flotante anclado en el párrafo «El arriba firmante declara bajo juramento:». El regex de párrafo se corta
// en el </w:p> del primero de adentro y la etiqueta quedaba pegada a la oración del ancla ("…juramento:OFERENTE:"),
// que no es una etiqueta: la razón social nunca se llenaba.
test('cuadro flotante anclado en un párrafo con texto: la etiqueta de adentro («OFERENTE:») es un campo (2483-265-LE26)', () => {
  const ancla = '<w:p><w:r><w:t>El arriba firmante declara bajo juramento:</w:t></w:r><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:wsp><wps:txbx><w:txbxContent>'
    + tabla(fila('OFERENTE:'), fila('RUT :'), fila('DOMICILIO :', 'COMUNA :'))
    + '</w:txbxContent></wps:txbx></wps:wsp></w:drawing></mc:Choice></mc:AlternateContent></w:r></w:p>';
  const { xml: norm } = normalizarParaIds(NS + ancla + FIN);
  const etiquetas = analizarAnexo(norm).camposConDosPuntos.map(c => c.etiqueta);
  assert.ok(etiquetas.includes('OFERENTE'), `falta OFERENTE: ${JSON.stringify(etiquetas)}`);
});

// BUG REAL (2483-265-LE26, ANEXO Nº 4 Programa de Integridad): el organismo deja el NOMBRE del dato SUBRAYADO dentro de la
// oración ("Yo, _nombre de representante legal o persona natural_, cédula N° _RUT_ _representante legal…_"). Se traduce
// a marcador; un título subrayado solo en su línea ("Nombre y firma…") no es placeholder.
test('placeholders subrayados en medio de una oración se vuelven marcadores; un título subrayado no (2483-265-LE26)', async () => {
  const { marcarPlaceholdersSubrayados } = await import('../anexos-docx');
  const run = (t: string, u = false) => `<w:r>${u ? '<w:rPr><w:u w:val="single"/></w:rPr>' : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;
  const oracion = `<w:p>${run('Yo, ')}${run('nombre de representante legal o persona natural', true)}${run(', cédula N° ')}${run('RUT', true)}${run(' ')}${run('representante legal o de persona natural', true)}${run(', fin')}</w:p>`;
  const titulo = `<w:p>${run('Nombre y firma del proponente', true)}</w:p>`;
  const salida = marcarPlaceholdersSubrayados(NS + oracion + titulo + FIN);
  const textos = listarParrafos(normalizarParaIds(salida).xml).map(x => x.texto);
  assert.equal(textos[0], 'Yo, <nombre de representante legal o persona natural>, cédula N° <RUT representante legal o de persona natural>, fin');
  assert.equal(textos[1], 'Nombre y firma del proponente');
});

// BUG REAL (2483-265-LE26, ANEXO Nº 3): tabla «Cantidad | DESCRIPCIÓN | MONTO TOTAL NETO | MONTO TOTAL IVA INCLUIDO» SIN
// columna de precio unitario: el neto (cantidad × costeo) y el total con IVA (×1,19) quedaban vacíos.
test('totales por línea sin precio unitario: neto = cantidad × costeo y con IVA = neto × 1,19 (2483-265-LE26)', async () => {
  const { calcularMontosTotalesPorLineaSinUnitario } = await import('../anexos-totales-seccion');
  const c = (texto: string, i: number | null, id: string) => ({ texto, indiceGlobal: i, anchoPct: 25, ultimoParaId: id, indicesParrafos: [0] });
  const tabla = { indicePrimero: 0, filas: [
    { celdas: [c('Cantidad', null, 'h1'), c('DESCRIPCIÓN', null, 'h2'), c('MONTO TOTAL NETO', null, 'h3'), c('MONTO TOTAL IVA INCLUIDO', null, 'h4')] },
    { celdas: [c('2', null, 'a1'), c('Tomógrafo sónico 2D/3D', null, 'a2'), c('', 10, 'a3'), c('', 11, 'a4')] },
  ] } as any;
  const r = calcularMontosTotalesPorLineaSinUnitario([tabla], [{ descripcion: 'Tomógrafo sónico 2D/3D completo', precioUnitario: 1000000, cantidad: 2 }]);
  assert.equal(r.find(x => x.paraId === 'a3')?.valor, '2.000.000');
  assert.equal(r.find(x => x.paraId === 'a4')?.valor, '2.380.000');
});

// BUG REAL (2483-265-LE26, ANEXO Nº 3 económico): (1) «RUT N°» (sin dos puntos) al final de una tabla se emparejaba con el
// párrafo vacío de DEBAJO de la tabla y el RUT caía lejos de su celda; (2) el hueco de «PLAZO DE ENTREGA ⇥ DÍAS HABILES» /
// «GARANTÍA …    MESES» es un tabulador o una tira de espacios y no se podía llenar.
test('«RUT N°» en una celda es un campo de su propia celda y plazo/garantía tienen casilla (2483-265-LE26)', async () => {
  const { marcarHuecosDeUnidad } = await import('../anexos-docx');
  const xml = NS + tabla(fila('NOMBRE: '), fila('RUT N°')) + p('') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(norm);
  assert.ok(a.camposConDosPuntos.some(c => c.etiqueta === 'RUT N°'), 'RUT N° debe ser un campo');
  assert.ok(!a.candidatosCelda.some(c => /RUT/.test(c.etiqueta)), 'no debe emparejarse con el vacío de afuera de la tabla');
  const hueco = marcarHuecosDeUnidad(NS
    + '<w:p><w:r><w:t xml:space="preserve">PLAZO DE ENTREGA </w:t><w:tab/><w:t xml:space="preserve"> DÍAS HABILES</w:t></w:r></w:p>'
    + p('GARANTÍA DE LOS PRODUCTOS                                 MESES') + p('RUT N°') + FIN);
  const textos = listarParrafos(normalizarParaIds(hueco).xml).map(x => x.texto);
  assert.match(textos[0], /PLAZO DE ENTREGA\s+_{4,}\s+DÍAS HABILES/);
  assert.match(textos[1], /PRODUCTOS\s+_{4,}\s+MESES/);
  assert.equal(textos[2], 'RUT N°');
});

// ── 1057922-28-LP26 (04-nov-2026): Formulario 2 de especificaciones y Formulario Nº1A ─────────
const celdaAncho = (texto: string, ancho: number, span = 0) =>
  `<w:tc><w:tcPr><w:tcW w:w="${ancho}" w:type="pct"/>${span ? `<w:gridSpan w:val="${span}"/>` : ''}</w:tcPr>${p(texto)}</w:tc>`;

test('ficha de especificaciones: la fila «1 | CARACTERÍSTICAS GENERALES» no es encabezado, «CUMPLE SI/NO» angosta sí es casilla y «PUNTAJE ASIGNADO» no (1057922-28-LP26)', () => {
  const xml = NS + `<w:tbl><w:tblPr/>`
    + `<w:tr>${celdaAncho('', 300)}${celdaAncho('NOMBRE DEL EQUIPO: CAMILLA', 2500, 4)}${celdaAncho('OFERENTE', 2200, 3)}</w:tr>`
    + `<w:tr>${celdaAncho('', 300)}${celdaAncho('ESPECIFICACIONES TÉCNICAS', 1500)}${celdaAncho('TIPO DE REQUERIMIENTO', 500)}${celdaAncho('PUNTAJE EETT', 350)}${celdaAncho('CUMPLE SI/NO', 345)}${celdaAncho('CATÁLOGO/ PÁGINA PROVEEDOR/ DATASHEET', 900)}${celdaAncho('OBSERVACIONES', 700)}${celdaAncho('PUNTAJE ASIGNADO', 405)}</w:tr>`
    + `<w:tr>${celdaAncho('1', 300)}${celdaAncho('CARACTERÍSTICAS GENERALES', 4700, 7)}</w:tr>`
    + `<w:tr>${celdaAncho('1.1', 300)}${celdaAncho('Camilla de transporte para traslado de pacientes', 1500)}${celdaAncho('OBLIGATORIO', 500)}${celdaAncho('', 350)}${celdaAncho('', 345)}${celdaAncho('', 900)}${celdaAncho('', 700)}${celdaAncho('', 405)}</w:tr>`
    + `<w:tr>${celdaAncho('2', 300)}${celdaAncho('DIMENSIONES Y MOVIMIENTO', 4700, 7)}</w:tr>`
    + `<w:tr>${celdaAncho('2.1', 300)}${celdaAncho('Largo total: 215 [cm] ±5 [cm]', 1500)}${celdaAncho('OBLIGATORIO', 500)}${celdaAncho('', 350)}${celdaAncho('', 345)}${celdaAncho('', 900)}${celdaAncho('', 700)}${celdaAncho('', 405)}</w:tr>`
    + `</w:tbl>` + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);
  const columnas = new Set(etiquetas.map(e => e.split(' — ').at(-1)));
  assert.deepEqual([...columnas].sort(), ['CATÁLOGO/ PÁGINA PROVEEDOR/ DATASHEET', 'CUMPLE SI/NO', 'OBSERVACIONES'], JSON.stringify(etiquetas));
  assert.ok(etiquetas.includes('Largo total: 215 [cm] ±5 [cm] — CUMPLE SI/NO'));
  // «[cm]» es una unidad, no un campo entre corchetes.
  assert.equal(detectarBlancosInline(norm).length, 0, JSON.stringify(detectarBlancosInline(norm).map(b => b.contexto)));
});

test('Formulario Nº1A: rótulos solos en su celda («Teléfono», «Nombre» bajo REPRESENTANTE LEGAL) son casillas; un encabezado de columnas no (1057922-28-LP26)', () => {
  const una = (t: string) => `<w:tr>${celdaAncho(t, 5000, 2)}</w:tr>`;
  const dos = (a: string, b: string) => `<w:tr>${celdaAncho(a, 2500)}${celdaAncho(b, 2500)}</w:tr>`;
  const xml = NS + `<w:tbl><w:tblPr/>`
    + una('DOMICILIO LEGAL') + dos('Calle', 'Ciudad') + dos('', '') + dos('Teléfono', 'Correo Electrónico')
    + una('REPRESENTANTE LEGAL') + dos('Nombre', 'Rut')
    + una('RESPONSABLE DE TECNOVIGILANCIA') + una('Nombre')
    + una('RELACIONES EXTERNAS') + dos('DATOS DEL PROPONENTE:', 'Tipo de Tributación:')
    + `</w:tbl>` + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const a = analizarAnexo(norm);
  const celdas = a.candidatosCelda.map(c => c.etiqueta);
  for (const e of ['DOMICILIO LEGAL — Teléfono', 'DOMICILIO LEGAL — Correo Electrónico', 'REPRESENTANTE LEGAL — Nombre', 'REPRESENTANTE LEGAL — Rut', 'RESPONSABLE DE TECNOVIGILANCIA — Nombre']) {
    assert.ok(celdas.includes(e), `falta ${e}: ${JSON.stringify(celdas)}`);
  }
  assert.ok(!celdas.some(e => /— (Calle|Ciudad)$/.test(e) && !e.includes(' — ')), 'Calle/Ciudad son encabezados de columna');
  assert.ok(!celdas.some(e => /DATOS DEL PROPONENTE$/.test(e)), 'un título en mayúsculas no es casilla');
  assert.ok(a.camposConDosPuntos.some(c => c.etiqueta === 'Tipo de Tributación' && c.campoEnCelda), 'el «Etiqueta:» en celda queda marcado para no desaparecer');
});

test('anexo «deberá ser completado EXCLUSIVAMENTE por proponentes que presenten su oferta a través de una UTP» no corresponde (Formulario Nº1B, 1057922-28-LP26)', () => {
  const xml = NS + p('FORMULARIO Nº1B') + p('(ESTE FORMULARIO DEBERÁ SER COMPLETADO EXCLUSIVAMENTE POR PROPONENTES QUE PRESENTEN SU OFERTA A TRAVÉS DE UNA UNIÓN TEMPORAL DE PROVEEDORES).') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  assert.ok(analizarAnexo(norm).avisoNoAplica, 'debe avisar que no corresponde');
  // Mencionar la UTP sin «exclusivamente» no basta.
  const otro = normalizarParaIds(NS + p('Los integrantes de la Unión Temporal de Proveedores deberán firmar.') + FIN).xml;
  assert.equal(analizarAnexo(otro).avisoNoAplica, null);
});

test('escribir tras un rótulo sin «:» agrega los dos puntos pegados («Giro » → «Giro: …») y un resto de raya borrado no pega palabras', () => {
  const xml = NS + `<w:p w14:paraId="0000AAAA"><w:r><w:t xml:space="preserve">Giro </w:t></w:r></w:p>` + FIN;
  const salida = rellenarFinDeParrafo(xml, '0000AAAA', 'Venta de equipos');
  assert.match(salida.replace(/<[^>]+>/g, ''), /^Giro: Venta de equipos$/);
  const fecha = NS + `<w:p><w:r><w:t>a……de…………</w:t></w:r><w:r><w:t>……</w:t></w:r><w:r><w:t>de 2026.</w:t></w:r></w:p>` + FIN;
  let x = rellenarRunPorIndice(fecha, 1, [{ pos: 0, largo: 2, valor: '' }]);
  x = rellenarRunPorIndice(x, 0, [{ pos: 8, largo: 4, valor: 'noviembre' }]);
  assert.match(x.replace(/<[^>]+>/g, ''), /noviembre de 2026/);
});

test('«( ) Persona Natural / ( ) Persona Jurídica / ( ) Otra» es un grupo para elegir; se marca la X en la elegida sin cambiar el largo (Formulario Nº1A, 1057922-28-LP26)', () => {
  const xml = normalizarParaIds(NS + p('Naturaleza Jurídica (marcar opción):')
    + `<w:p><w:r><w:t xml:space="preserve">(</w:t></w:r><w:r><w:t xml:space="preserve">        ) Persona Natural</w:t></w:r></w:p>`
    + p('(        ) Persona Jurídica') + p('(        )Otra (Indicar) _____________') + FIN).xml;
  const g = analizarAnexo(xml).gruposCheckbox.find(x => x.parentesis)!;
  assert.ok(g, 'debe haber un grupo de opciones con paréntesis');
  assert.equal(g.contexto, 'Naturaleza Jurídica (marcar opción):');
  assert.deepEqual(g.opciones.map(o => o.etiqueta), ['Persona Natural', 'Persona Jurídica', 'Otra (Indicar)']);
  // Nada se marca solo: la X la pone la elección del usuario.
  assert.equal(listarParrafos(xml)[2].texto, '(        ) Persona Jurídica');
  const marcado = listarParrafos(marcarParentesis(xml, g.opciones[1].paraId)).map(x => x.texto).slice(1);
  assert.deepEqual(marcado, ['(        ) Persona Natural', '(    X   ) Persona Jurídica', '(        )Otra (Indicar) _____________']);
  // «(Ley 19.886) …» no es una opción.
  const leyes = normalizarParaIds(NS + p('(Ley 19.886) aplica') + p('(Decreto 250) aplica') + FIN).xml;
  assert.equal(analizarAnexo(leyes).gruposCheckbox.length, 0);
});

// 4844-24-LE26, ANEXO N°5 (2026-11-05): «DESCRIPCION | CANTIDAD | VALOR UNITARIO CON IVA | VALOR
// TOTAL CON IVA», con la primera fila de productos y el pie trayendo «$» + espacios de relleno.
// Antes: la fila del escáner se tomaba por encabezado (las demás quedaban bajo la columna «$»),
// la columna «CON IVA» no recibía el precio del costeo y el pie quedaba vacío.
test('unitario CON IVA con celdas «$»: encabezado real, total por línea y pie con IVA (4844-24-LE26)', () => {
  const PESOS = '$                      ';
  const xml = NS + tabla(
    fila('', 'DESCRIPCION', 'CANTIDAD', 'VALOR UNITARIO CON IVA', 'VALOR TOTAL CON IVA'),
    fila('', 'ESCANER DE DOCUMENTOS DS-530', '16', PESOS, PESOS),
    fila('', 'IMPRESORA CANNON MAXIFY GX7110', '12', '', ''),
    fila('Total con IVA', PESOS, PESOS),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);
  const [f1, f2, pie] = tablas[0].filas.slice(1);

  const porIndice = new Map(detectarCandidatosTabla(norm).map(c => [c.indice, c]));
  const unitarioEscaner = porIndice.get(f1.celdas[3].indiceGlobal!);
  assert.match(unitarioEscaner?.etiqueta ?? '', /— VALOR UNITARIO CON IVA$/, 'la fila con «$» no es el encabezado');
  assert.equal(unitarioEscaner?.dosPuntos, true);
  assert.match(porIndice.get(f2.celdas[4].indiceGlobal!)?.etiqueta ?? '', /— VALOR TOTAL CON IVA$/);

  // Los unitarios ya vienen con IVA (neto × 1,19 redondeado, ver precioSegunColumna).
  const valores = new Map([[f1.celdas[3].indiceGlobal!, 602_771], [f2.celdas[3].indiceGlobal!, 553_826]]);
  const valor = (i: number) => valores.get(i) ?? null;
  assert.deepEqual(calcularTotalesPorLinea(tablas, valor).map(r => [r.valor, !!r.dosPuntos]), [['9.644.336', true], ['6.645.912', false]]);

  const pieR = calcularTotalesAlPie(tablas, valor);
  assert.equal(pieR.length, 2, JSON.stringify(pieR));
  // Bajo el unitario: la suma de los unitarios con IVA (regla del dueño, misma licitación).
  assert.equal(pieR[1].valor, '1.156.597');
  assert.equal(pieR[1].indiceGlobal, pie.celdas[1].indiceGlobal);
  assert.equal(pieR[1].dosPuntos, true);
  assert.equal(pieR[0].valor, '16.290.248', 'la suma de los totales con IVA, sin volver a sumar IVA');
  assert.equal(pieR[0].indiceGlobal, pie.celdas[2].indiceGlobal, 'bajo la columna del total');
  assert.equal(pieR[0].dosPuntos, true);
  assert.equal(pieR[0].holguraRedondeoIva, 14, '½ peso por unidad (28 unidades)');

  // En el papel el número reemplaza los espacios de relleno y va pegado al «$».
  const escrito = rellenarFinDeParrafo(norm, f1.celdas[3].ultimoParaId!, '602.771');
  const desde = escrito.indexOf(`w14:paraId="${f1.celdas[3].ultimoParaId}"`);
  const parrafo = escrito.slice(desde, escrito.indexOf('</w:p>', desde));
  assert.equal([...parrafo.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map(t => t[1]).join(''), '$602.771');
});

// BUG REAL (2013-22-LE26, Anexo N°11 «Servicio Post Venta»): «Quien suscribe (razón social) ______»
// — el paréntesis pegado a la raya es su RÓTULO. Se leía como una casilla más: la razón social salía
// dos veces y el rótulo desaparecía («Quien suscribe Inversiones X Inversiones X, proponente…»).
test('listarBlancosInline: un paréntesis pegado a una raya es su rótulo, no otra casilla (regresión 2013-22-LE26)', async () => {
  const { listarBlancosInline } = await import('../anexos-docx');
  const b = listarBlancosInline('Quien suscribe (razón social) __________________________________, proponente de la licitación ID _____________________, declara');
  assert.equal(b.length, 2, 'una raya para la razón social y otra para el ID');
  assert.equal(b[0].contexto, 'Quien suscribe (razón social)');
  assert.equal(b[0].textoMarcador, undefined);
  // sin raya a continuación, el paréntesis SÍ es el marcador (declaración corrida de siempre)
  const c = listarBlancosInline('Yo (nombre), cédula de identidad (RUT), declaro');
  assert.deepEqual(c.map(x => x.textoMarcador), ['nombre', 'RUT']);
});

// BUG REAL (2013-22-LE26, Anexos 5/10/11): el pie decía «(Ciudad) DD/MM/AA». La ciudad se llenaba y
// «DD/MM/AA» quedaba escrito tal cual en el documento que se sube. El formato suelto es un marcador.
test('listarBlancosInline: «DD/MM/AA» escrito tal cual es una casilla de fecha (regresión 2013-22-LE26)', async () => {
  const { listarBlancosInline } = await import('../anexos-docx');
  const b = listarBlancosInline('(Ciudad) DD/MM/AA');
  assert.deepEqual(b.map(x => x.textoMarcador), ['Ciudad', 'DD/MM/AA']);
  assert.deepEqual(listarBlancosInline('Fecha: dd/mm/aaaa').map(x => x.textoMarcador), ['dd/mm/aaaa']);
  // el marcador con ángulos no se cuenta dos veces
  assert.equal(listarBlancosInline('Santiago, <dd/mm/aaaa>').length, 1);
  // texto normal con barras no es un formato de fecha
  assert.equal(listarBlancosInline('Resolución 12/05/2026 del servicio').length, 0);
});

// ── Columnas por ancho en `dxa` y filas con <w:gridBefore> (4170-63-LE26 / 5827-4-LE26, 06-nov-2026) ─────────────
// Solo se leían anchos en `pct`: con anchos en `dxa` todo caía al reparto parejo, y con 4 columnas en el encabezado y 5
// celdas por fila (una columna fantasma a la derecha) el unitario del costeo quedaba bajo «Monto total» y el total afuera.
const celdaDxa = (w: number, texto: string, span = 1) =>
  `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}</w:tcPr>${p(texto)}</w:tc>`;
const filaDxa = (celdas: string[], antes?: { columnas: number; ancho: number }) =>
  `<w:tr>${antes ? `<w:trPr><w:gridBefore w:val="${antes.columnas}"/><w:wBefore w:w="${antes.ancho}" w:type="dxa"/></w:trPr>` : ''}${celdas.join('')}</w:tr>`;

test('tabla con anchos en dxa y columna fantasma: unitario y total quedan en su columna, el pie suma cantidad × unitario', () => {
  const xml = NS + tabla(
    filaDxa([celdaDxa(1276, 'Cantidad'), celdaDxa(4678, 'Descripción de los productos'), celdaDxa(1842, 'Valor Unitario Neto $'), celdaDxa(1702, 'Monto total Neto $')]),
    filaDxa([celdaDxa(1276, '180'), celdaDxa(4678, 'tubo hormigón 1000 mm x 1m'), celdaDxa(1842, ''), celdaDxa(1702, ''), celdaDxa(10208, '')]),
    filaDxa([celdaDxa(1276, '150'), celdaDxa(4678, 'tubo hormigón 600 mm x 1m'), celdaDxa(1842, ''), celdaDxa(1702, ''), celdaDxa(10208, '')]),
    filaDxa([celdaDxa(7796, 'IVA', 3), celdaDxa(1702, '$'), celdaDxa(10264, '', 2)]),
    filaDxa([celdaDxa(7796, 'Monto Total IVA Incluido', 3), celdaDxa(1702, '$'), celdaDxa(10264, '', 2)]),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const [t] = extraerTablasCrudo(norm);
  assert.deepEqual(t.filas[1].celdas.slice(0, 2).map(c => c.texto), ['180', 'tubo hormigón 1000 mm x 1m'], 'cantidad y descripción, cada una en su columna');
  const unit = t.filas.slice(1, 3).map(f => f.celdas[2].indiceGlobal);
  assert.ok(unit.every(i => i != null), 'la celda vacía bajo «Valor Unitario» es casilla');

  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);
  assert.ok(etiquetas.includes('tubo hormigón 1000 mm x 1m — Valor Unitario Neto $'), JSON.stringify(etiquetas));

  const precios = new Map([[unit[0]!, 86400], [unit[1]!, 39600]]);
  const porLinea = calcularTotalesPorLinea([t], i => precios.get(i) ?? null).map(r => r.valor);
  assert.deepEqual(porLinea, ['15.552.000', '5.940.000']);
  const pie = new Map(calcularTotalesAlPie([t], i => precios.get(i) ?? null).map(r => [r.etiqueta.trim(), r.valor]));
  // 15.552.000 + 5.940.000 = 21.492.000 neto → IVA 4.083.480 → total 25.575.480 (antes: 19% de la suma de los unitarios).
  assert.equal(pie.get('IVA $'), '4.083.480', JSON.stringify([...pie]));
  assert.equal(pie.get('Monto Total IVA Incluido $'), '25.575.480');
});

test('fila de pie que empieza más a la derecha (gridBefore): NETO bajo CANTIDAD y los montos bajo sus columnas', () => {
  const anchos = [868, 2485, 1365, 1231, 1365, 1271, 938];
  const nombres = ['N.° LÍNEA', 'REPUESTOS', 'GARANTÍA POST VENTA', 'PLAZO DE ENTREGA', 'CANTIDAD', 'VALOR UNITARIO', 'VALOR TOTAL'];
  const xml = NS + tabla(
    filaDxa(nombres.map((n, i) => celdaDxa(anchos[i], n))),
    filaDxa(['1', 'CAMILLA CLÍNICA', '', '', '2', '', ''].map((n, i) => celdaDxa(anchos[i], n))),
    filaDxa([celdaDxa(1365, 'NETO'), celdaDxa(1271, ''), celdaDxa(938, '')], { columnas: 4, ancho: 5949 }),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const [t] = extraerTablasCrudo(norm);
  const pie = t.filas[2].celdas;
  assert.equal(pie[4].texto, 'NETO', JSON.stringify(pie.map(c => c.texto)));
  assert.ok(pie[5].indiceGlobal != null && pie[6].indiceGlobal != null, 'casillas bajo VALOR UNITARIO y VALOR TOTAL');
  assert.ok(pie.slice(0, 4).every(c => c.indiceGlobal == null && c.texto === ''), 'nada bajo las 4 primeras columnas');
});


// 3712-74-LP26, Anexo 7: «EQUIPOS» (subtítulo de grupo de UNA celda) va justo bajo el encabezado de 5
// columnas y cortaba la tabla: ni un precio se ofrecía. Un divisor no termina la tabla si la fila que
// sigue tiene tantas celdas como el encabezado.
test('Subtítulo de grupo de una celda dentro de una tabla de precios: las filas de abajo siguen siendo suyas', () => {
  const xml = NS + tabla(
    fila('N°', 'INSUMO', 'CANTIDAD', 'VALOR UNITARIO NETO', 'VALOR TOTAL NETO'),
    fila('EQUIPOS'),
    fila('1', 'Generador eléctrico diésel portátil 4 kw', '9', '', ''),
    fila('2', 'Estanque Quimitank 150 (Lt)', '9', '', ''),
    fila('MATERIALES'),
    fila('3', 'Cable 10 mm', '100', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);
  assert.ok(etiquetas.includes('Generador eléctrico diésel portátil 4 kw — VALOR UNITARIO NETO'), etiquetas.join(' | '));
  assert.ok(etiquetas.includes('Cable 10 mm — VALOR TOTAL NETO'), 'también después del segundo subtítulo');
  assert.equal(etiquetas.length, 6);
});

test('Un divisor de una celda sí termina la tabla cuando lo que sigue tiene otra forma (sub-tabla de formulario)', () => {
  const xml = NS + tabla(
    fila('PARTICIPANTE', 'RUT', 'CARGO'),
    fila('Ana Pérez', '', ''),
    fila('DATOS BANCARIOS'),
    fila('Banco', ''),
    fila('Cuenta', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);
  assert.ok(!etiquetas.some(e => /Banco|Cuenta/.test(e)), etiquetas.join(' | '));
});

// 808211-6-LE26, Anexo 8: «NETO: $ / IVA: $ / BRUTO: $» como párrafos sueltos. El BRUTO tomaba como
// valor el párrafo vacío de la firma y NETO e IVA no eran casillas.
test('Neto / IVA / bruto en párrafos sueltos con «$» impreso: tres casillas con su rol, sin duplicar el último', () => {
  const xml = NS + p('Completar los siguientes datos:') + p('NETO:    $') + p('IVA:        $') + p('BRUTO: $')
    + p('') + p('Oferente o Representante legal, Firma y Timbre') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const cands = analizarAnexo(norm).candidatosCelda;
  assert.deepEqual(cands.filter(c => c.pieApilado).map(c => [c.pieApilado, c.dosPuntos]), [['neto', true], ['iva', true], ['bruto', true]]);
  assert.ok(!cands.some(c => !c.pieApilado && /BRUTO/.test(c.etiqueta)), cands.map(c => c.etiqueta).join(' | '));
});

test('Dos párrafos con «$» que no son neto/IVA/total no se toman como pie', () => {
  const xml = NS + p('Anticipo: $') + p('Garantía: $') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  assert.ok(!analizarAnexo(norm).candidatosCelda.some(c => c.pieApilado));
});

test('«por el VALOR NETO de $» es el monto de la oferta; «por el valor agregado» no', () => {
  assert.equal(tipoDeMontoDeOferta('por el             VALOR     NETO      de $'), 'neto');
  assert.equal(tipoDeMontoDeOferta('por el valor agregado'), null);
});

// 3712-74-LP26, Anexo 7: «VALOR TOTAL NETO / IVA / VALOR TOTAL». El «VALOR TOTAL» a secas llevaba el
// mismo monto que el neto; con neto e IVA explícitos es neto + IVA.
test('pie «NETO / IVA / VALOR TOTAL»: el total a secas es neto + IVA, no el neto repetido', () => {
  const xml = NS + tabla(
    fila('N°', 'INSUMO', 'CANTIDAD', 'VALOR UNITARIO NETO', 'VALOR TOTAL NETO'),
    fila('1', 'Generador', '9', '', ''),
    fila('2', 'Bomba', '2', '', ''),
    fila('', 'VALOR TOTAL NETO', '', '', ''),
    fila('', 'IVA', '', '', ''),
    fila('', 'VALOR TOTAL', '', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const tablas = extraerTablasCrudo(norm);
  const idx = tablas[0].filas.slice(1, 3).map(f => f.celdas[3].indiceGlobal!);
  const valores = new Map([[idx[0], 1000], [idx[1], 500]]);
  const porRotulo = new Map(calcularTotalesAlPie(tablas, i => valores.get(i) ?? null).map(r => [r.etiqueta.trim(), r.valor]));
  assert.equal(porRotulo.get('VALOR TOTAL NETO'), '10.000', JSON.stringify([...porRotulo]));
  assert.equal(porRotulo.get('IVA'), '1.900');
  assert.equal(porRotulo.get('VALOR TOTAL'), '11.900');
});

// 2013-22-LE26, Anexo 6: «ITEM | DESCRIPCIÓN | CANTIDAD | VALOR TOTAL NETO» con solo el N.º de ítem y
// el pie «TOTAL NETO / IVA / TOTAL IMPUESTO INCLUIDO». Regla del dueño: la línea N del costeo va en
// la fila N (nombre, cantidad y valor neto del costeo).
const itemsPorOrden = [
  { descripcion: 'Multímetro digital', precioUnitario: 1000, unidad: 'UN', cantidad: 2 },
  { descripcion: 'Pinza amperimétrica', precioUnitario: 500, unidad: 'UN', cantidad: 3 },
];
const tablaPorOrden = (...filasDatos: string[][]) => NS + tabla(
  fila('ITEM', 'DESCRIPCIÓN', 'CANTIDAD', 'VALOR TOTAL NETO'),
  ...filasDatos.map(f => fila(...f)),
  fila('VALOR TOTAL NETO', '', '', ''),
  fila('TOTAL, NETO', ''),
  fila('19 % IVA u otro Impuesto', ''),
  fila('TOTAL, IMPUESTO INCLUIDO', ''),
) + FIN;

test('tabla con solo el N.º de ítem: nombre, cantidad y valor neto del costeo por orden, y el pie sumado', () => {
  const { xml } = normalizarParaIds(tablaPorOrden(['1', '', '', ''], ['2', '', '', '']));
  const r = resolverTablaPorOrden(extraerTablasCrudo(xml), itemsPorOrden);
  const por = new Map(r.map(x => [x.etiqueta, x.valor]));
  assert.equal(por.get('1 — DESCRIPCIÓN'), 'Multímetro digital', JSON.stringify([...por]));
  assert.equal(por.get('1 — CANTIDAD'), '2');
  assert.equal(por.get('1 — VALOR TOTAL NETO'), '2.000');
  assert.equal(por.get('2 — VALOR TOTAL NETO'), '1.500');
  assert.equal(por.get('VALOR TOTAL NETO'), '3.500');
  assert.equal(por.get('TOTAL, NETO'), '3.500');
  assert.equal(por.get('19 % IVA u otro Impuesto'), '665');
  assert.equal(por.get('TOTAL, IMPUESTO INCLUIDO'), '4.165');
});

test('tabla por orden: no se toca si faltan/sobran filas, si ya hay texto o si alguna línea no trae cantidad', () => {
  const dos = [['1', '', '', ''], ['2', '', '', '']];
  const un = normalizarParaIds(tablaPorOrden(['1', '', '', ''])).xml;
  assert.equal(resolverTablaPorOrden(extraerTablasCrudo(un), itemsPorOrden).length, 0, 'una fila y dos líneas de costeo');
  const conTexto = normalizarParaIds(tablaPorOrden(['1', 'Otro producto', '', ''], ['2', '', '', ''])).xml;
  assert.equal(resolverTablaPorOrden(extraerTablasCrudo(conTexto), itemsPorOrden).length, 0, 'el organismo ya escribió en una fila');
  const ok = normalizarParaIds(tablaPorOrden(...dos)).xml;
  assert.equal(resolverTablaPorOrden(extraerTablasCrudo(ok), [itemsPorOrden[0], { ...itemsPorOrden[1], cantidad: null }]).length, 0, 'línea sin cantidad');
  const salteada = normalizarParaIds(tablaPorOrden(['1', '', '', ''], ['3', '', '', ''])).xml;
  assert.equal(resolverTablaPorOrden(extraerTablasCrudo(salteada), itemsPorOrden).length, 0, 'numeración 1,3');
});

// 4022-19-LE26, Anexo 4: «Descripción | Precio Total» con UNA fila; la Descripción quedaba en blanco.
// Ahí van los nombres de los ítems del costeo (el encabezado también puede decir Ítem o Producto).
test('económico de una fila: la Descripción lleva los nombres de los ítems del costeo', () => {
  for (const col of ['Descripción', 'Ítem', 'Producto', 'Detalle']) {
    const { xml } = normalizarParaIds(NS + tabla(fila(col, 'Precio Total'), fila('', 'Valor neto')) + FIN);
    const r = resolverDescripcionDeItems(extraerTablasCrudo(xml), itemsPorOrden);
    assert.equal(r.length, 1, col);
    assert.equal(r[0].valor, 'Multímetro digital; Pinza amperimétrica');
  }
});

test('Descripción de una fila: no se toca con varias filas, con columna de precio unitario o si ya hay texto', () => {
  const dos = normalizarParaIds(NS + tabla(fila('Descripción', 'Precio Total'), fila('', 'a'), fila('', 'b')) + FIN).xml;
  assert.equal(resolverDescripcionDeItems(extraerTablasCrudo(dos), itemsPorOrden).length, 0);
  const unit = normalizarParaIds(NS + tabla(fila('Descripción', 'Precio Unitario', 'Precio Total'), fila('', '', '')) + FIN).xml;
  assert.equal(resolverDescripcionDeItems(extraerTablasCrudo(unit), itemsPorOrden).length, 0);
  const lleno = normalizarParaIds(NS + tabla(fila('Descripción', 'Precio Total'), fila('Lo escribió una persona', 'x')) + FIN).xml;
  assert.equal(resolverDescripcionDeItems(extraerTablasCrudo(lleno), itemsPorOrden).length, 0);
});

// ── 2723-79-LE26 (Buin), Formato 6 «Oferta económica»: «Ítem | Descripción | Cantidad | Valor Neto⏎Unitario | Valor Neto Total»
// El encabezado «Valor Neto⏎Unitario» trae un salto de línea suave (<w:br/>) y se leía «Valor NetoUnitario»: la
// regla de precio unitario no lo reconocía y el unitario quedaba vacío. Además la etiqueta de la fila salía «1.1 —
// Valor Neto Unitario» (la columna «Ítem» es un número de orden) y el precio nunca se cruzaba con el costeo.
test('Buin Formato 6: salto de línea en el encabezado = espacio y la fila se nombra por «Descripción», no por «Ítem»', async () => {
  const { textoDeRuns } = await import('../anexos-docx');
  assert.equal(textoDeRuns('<w:r><w:t>Valor Neto</w:t></w:r><w:r><w:br/><w:t>Unitario</w:t></w:r>'), 'Valor Neto Unitario');
  // Un salto al final o de página no agrega espacios; un espacio que ya existe no se duplica.
  assert.equal(textoDeRuns('<w:r><w:t>Total</w:t><w:br/></w:r>'), 'Total');
  assert.equal(textoDeRuns('<w:r><w:t>Uno </w:t><w:br/><w:t>dos</w:t></w:r>'), 'Uno dos');
  assert.equal(textoDeRuns('<w:r><w:t>Uno</w:t><w:br w:type="page"/><w:t>dos</w:t></w:r>'), 'Unodos');

  const encabezado = '<w:tr>' + ['Ítem', 'Descripción', 'Cantidad'].map(celda).join('')
    + '<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr><w:p><w:r><w:t>Valor Neto</w:t></w:r><w:r><w:br/><w:t>Unitario</w:t></w:r></w:p></w:tc>'
    + celda('Valor Neto Total') + '</w:tr>';
  const xml = NS + tabla(
    encabezado,
    fila('1.1', 'Basurero modelo alameda (octagonal) con escudo municipal', '24', '', ''),
    fila('1.2', 'Escaño antivandálico de hormigón pulido gris', '36', '', ''),
  ) + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);
  assert.deepEqual(etiquetas, [
    'Basurero modelo alameda (octagonal) con escudo municipal — Valor Neto Unitario',
    'Basurero modelo alameda (octagonal) con escudo municipal — Valor Neto Total',
    'Escaño antivandálico de hormigón pulido gris — Valor Neto Unitario',
    'Escaño antivandálico de hormigón pulido gris — Valor Neto Total',
  ]);
  assert.equal(esCandidatoDePrecioUnitario(etiquetas[0]), true);
  assert.equal(esCandidatoDePrecioUnitario(etiquetas[1]), false);
});

// ── 4844-24-LE26, Anexo N°3 «Declaración jurada de inhabilidad» (formato notarial con puntos suspensivos) ──
// 1) «(NOMBRE DEL PROPONENTE O REPRESENTANTE LEGAL)» va en SU párrafo, bajo la línea donde se escribe el nombre: es el
//    pie de la línea, no una casilla. Se tomaba por marcador: borraba el rótulo y repetía el nombre debajo.
// 2) «En ……… a ……… días del mes de ……… del año ………comparece…» está en un párrafo largo y con «días del mes de»: la fecha
//    quedaba sin llenar.
test('4844 Anexo 3: el rótulo entre paréntesis bajo la raya no es casilla (pero sin raya arriba sí lo es)', () => {
  const raya = '_'.repeat(60);
  const xml = NS + p('  YO,' + raya + ',') + p('(NOMBRE DEL PROPONENTE O REPRESENTANTE LEGAL)') + p('') + p('Texto intermedio') + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const blancos = detectarBlancosInline(norm);
  assert.equal(blancos.length, 1, JSON.stringify(blancos.map(b => b.contexto)));
  assert.equal(blancos[0].contexto, 'YO,');

  // Sin raya ni puntos arriba, el paréntesis a párrafo completo sigue siendo el marcador de siempre.
  const suelto = NS + p('Declaro bajo juramento lo siguiente') + p('(NOMBRE DEL PROPONENTE O REPRESENTANTE LEGAL)') + FIN;
  const { xml: norm2 } = normalizarParaIds(suelto);
  assert.equal(detectarBlancosInline(norm2).length, 1);
});

test('4844 Anexo 3: «a …… días del mes de …… del año ……» en un párrafo largo = día / mes / año', () => {
  const linea = 'En……………………………..a…………………………días del mes de……………….…..del año…………comparece………..…. de nacionalidad..……………..……profesión………………………………………….., RUT N°…………………………… con domicilio en………………… en representación de………………… quien bajo Juramento expone lo siguiente:';
  const { xml: norm } = normalizarParaIds(NS + p(linea) + FIN);
  const blancos = detectarBlancosInline(norm);
  const roles = detectarTripletesFecha(blancos);
  const porContexto = (c: string) => roles.get(`${blancos.find(b => b.contexto === c)!.indiceRun}:${blancos.find(b => b.contexto === c)!.posEnTexto}`);
  assert.equal(porContexto('a'), 'dia');
  assert.equal(porContexto('días del mes de'), 'mes_palabra');
  assert.equal(porContexto('del año'), 'anio');
  // Un párrafo largo con solo «de» entre blancos sigue sin interpretarse como fecha.
  const ambiguo = 'Que el monto de ______ pesos, de ______ unidades, de ______ días, se compromete a pagar dentro del plazo señalado en las bases de licitación y sus anexos respectivos.';
  const { xml: norm3 } = normalizarParaIds(NS + p(ambiguo) + FIN);
  assert.equal(detectarTripletesFecha(detectarBlancosInline(norm3)).size, 0);
});

// ── 1180747-16-LE26, Formulario 3 (Rx / unidad dental): subsecciones con numeración decimal «1.2 | UNIDAD DENTAL (BRAQUET)» ──
// «1.2» no calzaba como número de sección: la fila se tomaba por encabezado y las columnas CUMPLE / CATÁLOGO / OBSERVACIONES
// pasaban a llamarse «UNIDAD DENTAL (BRAQUET)». Sin ficha aprobada en el Auditor, la IA de bases copiaba entonces el texto
// del requisito en esas celdas (dato equivocado, en producción también).
test('ficha de especificaciones: «1.2 | UNIDAD DENTAL (BRAQUET)» (numeración decimal) no es encabezado', () => {
  const xml = NS + `<w:tbl><w:tblPr/>`
    + `<w:tr>${celdaAncho('', 300)}${celdaAncho('NOMBRE DEL EQUIPO: UNIDAD DENTAL', 2500, 4)}${celdaAncho('OFERENTE', 2200, 3)}</w:tr>`
    + `<w:tr>${celdaAncho('', 300)}${celdaAncho('ESPECIFICACIONES TÉCNICAS', 1500)}${celdaAncho('TIPO DE REQUERIMIENTO', 500)}${celdaAncho('PUNTAJE EETT', 350)}${celdaAncho('CUMPLE SI/NO', 345)}${celdaAncho('CATÁLOGO/ PÁGINA PROVEEDOR/ DATASHEET', 900)}${celdaAncho('OBSERVACIONES', 700)}${celdaAncho('PUNTAJE ASIGNADO', 405)}</w:tr>`
    + `<w:tr>${celdaAncho('1.1', 300)}${celdaAncho('CARACTERÍSTICAS GENERALES', 4700, 7)}</w:tr>`
    + `<w:tr>${celdaAncho('1.1.1', 300)}${celdaAncho('Sillón odontológico electromecánico', 1500)}${celdaAncho('OBLIGATORIO', 500)}${celdaAncho('', 350)}${celdaAncho('', 345)}${celdaAncho('', 900)}${celdaAncho('', 700)}${celdaAncho('', 405)}</w:tr>`
    + `<w:tr>${celdaAncho('1.2', 300)}${celdaAncho('UNIDAD DENTAL (BRAQUET)', 4700, 7)}</w:tr>`
    + `<w:tr>${celdaAncho('1.2.1', 300)}${celdaAncho('Bandeja de instrumentos amplia', 1500)}${celdaAncho('OBLIGATORIO', 500)}${celdaAncho('', 350)}${celdaAncho('', 345)}${celdaAncho('', 900)}${celdaAncho('', 700)}${celdaAncho('', 405)}</w:tr>`
    + `</w:tbl>` + FIN;
  const { xml: norm } = normalizarParaIds(xml);
  const etiquetas = detectarCandidatosTabla(norm).map(c => c.etiqueta);
  const columnas = new Set(etiquetas.map(e => e.split(' — ').at(-1)));
  assert.deepEqual([...columnas].sort(), ['CATÁLOGO/ PÁGINA PROVEEDOR/ DATASHEET', 'CUMPLE SI/NO', 'OBSERVACIONES'], JSON.stringify(etiquetas));
  assert.ok(etiquetas.includes('Bandeja de instrumentos amplia — CUMPLE SI/NO'));
});

test('total por línea: «60 Mts.» es 60, «1.000» es mil, y la columna con IVA sale del neto (1274285-66-L126)', () => {
  assert.deepEqual(['60 Mts.', '100', '1.000', '2,5 kg', '1 und.', '3 m2', '2 sacos (10 kg)'].map(cantidadDeCelda), [60, 100, 1000, 2.5, 1, 3, 2]);
  assert.ok([cantidadDeCelda('10 cajas de 50'), cantidadDeCelda('')].every(Number.isNaN));
  const w = [1000, 1000, 2000, 1500, 1500, 2000];
  const xml = NS + tabla(
    filaDxa(['N° Item', 'Cantidad', 'Insumo', 'Precio unitario', 'Precio total', 'precio total ofertado con IVA'].map((n, i) => celdaDxa(w[i], n))),
    filaDxa(['1', '60 Mts.', 'Concertina', '', '', ''].map((n, i) => celdaDxa(w[i], n))),
  ) + FIN;
  const [t] = extraerTablasCrudo(normalizarParaIds(xml).xml);
  const unit = t.filas[1].celdas[3].indiceGlobal;
  assert.deepEqual(calcularTotalesPorLinea([t], i => (i === unit ? 1834 : null)).map(r => r.valor), ['110.040', '130.948']);
});

// 1274285-66-L126, ANEXO N°5: el cierre salía con la fecha dos veces y el nombre repetido.
test('cierre «<Ciudad>, <día/mes/año>» + «<Nombre y firma> <Representante Legal…>»: cada dato una sola vez', () => {
  const { xml } = normalizarParaIds(NS + p('&lt;Ciudad&gt;, &lt;día/mes/año&gt;') + p('') + p('')
    + p('&lt;Nombre y firma&gt; &lt;Representante Legal o persona natural según corresponda&gt;') + p('') + p(''));
  const parrafos = listarParrafos(xml);
  assert.deepEqual(detectarCandidatosCelda(parrafos).map(c => c.etiqueta), [], 'el renglón vacío de abajo no es otra casilla');
  const analisis = analizarAnexo(xml);
  assert.deepEqual(analisis.blancosInline.map(b => campoDeBlancoInline(b)), ['licitacion_comuna', 'fecha_hoy', 'representante_nombre', 'representante_cargo']);
});

test('columna «N° Item» con numeración automática de Word: no se ofrece como casilla', () => {
  const num = '<w:tc><w:tcPr><w:tcW w:w="1250" w:type="pct"/></w:tcPr><w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr></w:p></w:tc>';
  const { xml } = normalizarParaIds(NS + tabla(fila('N° Item', 'Cantidad', 'Insumo', 'Precio unitario'),
    ...['Pala', 'Rastrillo'].map(x => `<w:tr>${num}${celda('2')}${celda(x)}${celda('')}</w:tr>`)));
  const filas = extraerTablasCrudo(xml)[0].filas;
  for (const f of filas.slice(1)) { assert.equal(f.celdas[0].indiceGlobal, null); assert.notEqual(f.celdas[3].indiceGlobal, null); }
});

// 3797-59-LE26, ANEXO ECONÓMICO Líneas 2 a 4: columnas vacías entre las de verdad y «VALOR TOTAL $» fuera de la tabla.
test('columnas vacías intercaladas: la casilla es la del precio, y el total suelto suma cantidad × precio con IVA', () => {
  const vacias = ['PRODUCTO', '', 'UNIDAD', '', 'CANTIDAD', '', 'VALOR CON IVA'];
  const { xml } = normalizarParaIds(NS + p('LINEA 3') + tabla(fila(...vacias), fila('Bolardo', '', 'unidad', '', '52', '', ''),
    fila('Soleras', '', 'ml', '', '15', '', ''), fila('', '', '', '', '', '', '')) + p('VALOR TOTAL $') + p('') + p('Firma') + FIN);
  const analisis = analizarAnexo(xml);
  assert.deepEqual(analisis.candidatosCelda.map(c => c.etiqueta).filter(e => e.includes(' — ')), ['Bolardo — VALOR CON IVA', 'Soleras — VALOR CON IVA']);
  const tablas = extraerTablasCrudo(xml);
  const separadores = new Set(tablas[0].filas.flatMap(f => [1, 3, 5].flatMap(i => f.celdas[i].indicesParrafos)));
  assert.ok(analisis.candidatosCelda.every(c => !separadores.has(c.indice)), 'ninguna casilla en las columnas vacías');
  assert.ok(tablas[0].filas.every(f => [1, 3, 5].every(i => f.celdas[i].indiceGlobal === null && f.celdas[i].ultimoParaId === null)));
  const [bolardo, soleras] = [1, 2].map(i => tablas[0].filas[i].celdas[6].indiceGlobal);
  const total = (precios: Record<number, number>) => calcularTotalesAlPie(conTotalSueltoBajoLaTabla(tablas, listarParrafos(xml)), i => precios[i] ?? null);
  const [r] = total({ [bolardo!]: 1190, [soleras!]: 100 });
  assert.equal(r.valor, '63.380');
  assert.equal(r.anexar, true);
  assert.equal(listarParrafos(xml)[r.indiceParrafoReal!].texto, 'VALOR TOTAL $');
  assert.deepEqual(r.indicesPrecio, [bolardo, soleras]);
  assert.deepEqual(total({ [bolardo!]: 1190 }), [], 'con un producto sin precio no se escribe el total');
});

test('una columna sin título pero con datos no es separadora', () => {
  const { xml } = normalizarParaIds(NS + tabla(fila('', 'PRODUCTO', 'CANTIDAD', 'VALOR CON IVA'), fila('a)', 'Pala', '2', '')) + FIN);
  assert.equal(extraerTablasCrudo(xml)[0].filas[0].celdas[0].ultimoParaId !== null, true);
});

// 3797-59-LE26: la casilla del precio venía en Calibri 5 azul; el resto de la fila en Consolas 10.
test('el valor de una celda va con la letra, el tamaño y el color de su fila', () => {
  const conLetra = (rPr: string, texto: string, id: string) => `<w:tc><w:p w14:paraId="${id}"><w:pPr><w:rPr>${rPr}</w:rPr></w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t>${texto}</w:t></w:r></w:p></w:tc>`;
  const consolas = '<w:rFonts w:ascii="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/>';
  const calibri5 = '<w:rFonts w:ascii="Calibri"/><w:color w:val="0F04FB"/><w:sz w:val="10"/><w:szCs w:val="10"/><w:lang w:val="es-CL"/>';
  const doc = (vecina: string) => `${NS}<w:tbl><w:tr>${conLetra(vecina, 'Pala', 'AAAA0001')}${conLetra(calibri5, NBSP, 'AAAA0002')}</w:tr></w:tbl>${FIN}`;
  const run = (xml: string) => xml.match(/<w:r><w:rPr>((?:(?!<\/w:rPr>).)*)<\/w:rPr><w:t xml:space="preserve">1\.000<\/w:t>/)?.[1];
  assert.equal(run(rellenarCeldaVacia(doc(consolas), 'AAAA0002', '1.000')), consolas + '<w:lang w:val="es-CL"/>');
  // La negrita del rótulo no se copia; lo que el rótulo hereda del estilo, el valor también.
  assert.equal(run(rellenarCeldaVacia(doc('<w:b/>'), 'AAAA0002', '1.000')), '<w:lang w:val="es-CL"/>');
});

const precios = (xmlTabla: string, valores: number[]) => {
  const { xml } = normalizarParaIds(NS + xmlTabla + FIN);
  const tablas = extraerTablasCrudo(xml);
  const cands = detectarCandidatosTabla(xml).filter(c => esCandidatoDePrecioUnitario(c.etiqueta));
  const mapa = new Map(cands.map((c, i) => [c.indice, valores[i]]));
  const de = (i: number) => mapa.get(i) ?? null;
  const v = (rs: { etiqueta: string; valor: string }[]) => rs.map(r => [r.etiqueta.trim(), r.valor]);
  return { cands, tablas, linea: v(calcularTotalesPorLinea(tablas, de)), pie: v(calcularTotalesAlPie(tablas, de)) };
};

test('columnas IVA y total por línea, y su suma al pie (1035-27-LE26, 1173467-1-LE26)', () => {
  const r = precios(tabla(fila('PRODUCTO', 'CANTIDAD', 'VALOR UNITARIO NETO', 'VALOR TOTAL NETO', 'IVA 19% ($)', 'VALOR TOTAL OFERTADO'),
    fila('Pala', '2', '', '', '', ''), fila('Pico', '1', '', '', '', ''), fila('TOTAL', '', '', '', '', '')), [100, 1000]);
  assert.deepEqual(r.linea.map(x => x[1]), ['200', '38', '238', '1.000', '190', '1.190', '228', '1.428']);
});

test('«CANT | VALOR NETO | IVA | TOTAL CON IVA» sin total neto (1197594-19-LP26)', () => {
  assert.deepEqual(precios(tabla(fila('MAQUINARIA', 'CANT', 'VALOR NETO', 'IVA', 'TOTAL CON IVA'), fila('Rastra', '1', '', '', '')), [1000]).linea.map(x => x[1]), ['190', '1.190']);
});

test('«TOTAL LÍNEA N°1 · Neto / Iva / Total»: el total después del IVA es con IVA (1030177-16-LE26)', () => {
  const items = [fila('Producto', 'Cantidad', '', 'Precio unitario neto', 'Total neto').replace('<w:p/>', p('Unidad')), fila('Juego', '2', 'un', '', '')];
  const pie = (rotulo: string) => precios(tabla(...items, fila(rotulo, '', '', 'Neto', ''), fila('', '', '', 'Iva', ''), fila('', '', '', 'Total', '')), [1000]).pie.map(x => x[1]);
  assert.deepEqual(pie('TOTAL LÍNEA N°1'), ['2.000', '380', '2.380']);
  // Aunque el rótulo del neto no se reconozca, el total nunca repite el neto.
  assert.equal(pie('RESUMEN ZZ').at(-1), undefined);
});

test('títulos de una celda sobre el encabezado: «UNITARIO NETO» se reconoce y los totales salen (2408-179-LE26)', () => {
  const r = precios(tabla(fila('ANEXO 4 OFERTA'), fila('EQUIPAMIENTO'), fila('PRODUCTO REQUERIDO', 'CANTIDAD', 'UNITARIO NETO', 'TOTAL NETO'), fila('Frazada', '3', '', ''), fila('TOTAL NETO', '', '', ''), fila('IVA', '', '', '')), [100]);
  assert.deepEqual([...r.linea, ...r.pie].map(x => x[1]), ['300', '300', '57']);
  const c = r.cands.map(x => ({ ...x })); anotarCantidadDeFila(c, r.tablas);
  assert.equal(c[0].cantidadFila, 3);
});

test('si la columna descriptiva solo trae el número, la fila se nombra por su texto (1274565-23-LE26)', () => {
  assert.equal(precios(tabla(fila('Ítem', 'Equipamiento', 'Cant.', 'Precio unitario neto'), fila('1', 'Subwoofer activo', '2', '')), [1]).cands[0].etiqueta, 'Subwoofer activo — Precio unitario neto');
});

test('varios anexos en un Word: el «solo UTP» de uno no deja vacíos los demás (5040-11-LE26)', () => {
  const doc = (primero: string) => normalizarParaIds(NS + p('FORMULARIO N°1') + p(primero) + tabla(fila('RUT', '')) + p('texto')
    + p('FORMULARIO N°2') + p('(ESTE ANEXO DEBERÁ SER COMPLETADO EXCLUSIVAMENTE POR PROPONENTES QUE PRESENTEN SU OFERTA A TRAVÉS DE UNA UNIÓN TEMPORAL DE PROVEEDORES)')
    + tabla(fila('RUT', '')) + p('Yo ____________ declaro') + FIN).xml;
  const a = analizarAnexo(doc('IDENTIFICACIÓN DEL OFERENTE'));
  assert.equal(a.avisoNoAplica, null);
  const ruts = a.candidatosCelda.filter(c => /RUT/.test(c.etiqueta)).map(c => a.indicesSoloManual.has(c.indice));
  assert.deepEqual(ruts, [false, true]);
  assert.ok(a.blancosInline.every(b => a.indicesSoloManual.has(b.indiceParrafo)));
});

test('«firmado exclusivamente por el representante legal…, o bien, persona natural» sí nos corresponde (2785-91-LP26)', () => {
  const { xml } = normalizarParaIds(NS + p('ANEXO N° 5') + p('Asimismo, este anexo deberá ser firmado exclusivamente por el representante legal del adjudicatario o apoderado con poder suficiente, o bien, persona natural, según proceda.') + FIN);
  assert.equal(analizarAnexo(xml).avisoNoAplica, null);
});

test('dos «TOTAL LÍNEA N°…» en la misma tabla: no se escribe la suma de todo en cada uno', () => {
  const r = precios(tabla(fila('Producto', 'Cantidad', 'Precio unitario neto'), fila('Juego', '1', ''), fila('TOTAL LÍNEA N°1', '', ''), fila('Piano', '1', ''), fila('TOTAL LÍNEA N°2', '', '')), [1000, 500]);
  assert.deepEqual(r.pie, []);
});
