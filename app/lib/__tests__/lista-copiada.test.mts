import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copiarLista, leerCantidad, manifiestoCopiado, type DocLista } from '../lista-copiada';

const tabla = (...filas: string[]) => `<table>${filas.map(f => `<tr>${f.split('|').map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
const doc = (texto: string, nombre = 'ANEXO_ECONOMICO.docx', metodo = 'word'): DocLista => ({ nombre, texto, metodo });
const ia = (descripcion: string, cantidad: number | null, linea = 1) => ({ linea, descripcion, cantidad, unidad_medida: '', unidad_inferida: true });
const nueva = (linea: number) => ia('', null, linea);

test('los miles y decimales se leen como los escribe cada formato (3232-54-LE26, 3695-41-LE26)', () => {
  assert.equal(leerCantidad('1.500', false)?.cantidad, 1500);
  assert.equal(leerCantidad('17.00', true)?.cantidad, 17);
  assert.equal(leerCantidad('1,500', true)?.cantidad, 1500);
  assert.deepEqual(leerCantidad('5,11M2', false), { cantidad: 5.11, unidad: 'M2' });
  assert.equal(leerCantidad('30%', false), null);
  assert.equal(leerCantidad('120 días', false), null);
});

test('manda la cantidad y la unidad de la tabla, y el cambio se avisa con nombre', () => {
  const d = doc(tabla('CANTIDAD|UNIDAD|DETALLE', '1.500|Unidad|Pino 2x3x3,20 cepillado', '2.000|Unidad|Pino 1x4x3,20 cepillado', '20|Caja|Clavo corriente 4"'));
  const k = manifiestoCopiado([d], [ia('Pino 2x3x3,20 cepillado', 150), ia('Pino 1x4x3,20 cepillado', 2000), ia('Clavo corriente 4"', 20)], 1, nueva)!;
  assert.deepEqual(k.lista.map(x => [x.cantidad, x.unidad_medida]), [[1500, 'Unidad'], [2000, 'Unidad'], [20, 'Caja']]);
  assert.match(k.aviso, /Pino 2x3x3,20 cepillado: 150 → 1500/);
});

test('la lista que la IA cortó se completa con el resto de la tabla, también en la página siguiente (1057536-159-LE26)', () => {
  const d = doc(tabla('N°|PRODUCTO|CANTIDAD', '1|Taladro percutor|2', '2|Esmeril angular|3', '3|Sierra circular|1')
    + '[[PÁGINA 2]]' + tabla('4|Lijadora orbital|5', '5|Compresor 50 litros|1'));
  const k = manifiestoCopiado([d], [ia('Taladro percutor', 2), ia('Esmeril angular', 3)], 1, nueva)!;
  assert.deepEqual(k.lista.map(x => x.descripcion), ['Taladro percutor', 'Esmeril angular', 'Sierra circular', 'Lijadora orbital', 'Compresor 50 litros']);
  assert.match(k.aviso, /faltar en la lectura de la IA: «Sierra circular»; «Lijadora orbital»/);
});

test('las filas nuevas quedan en la línea que dice el título de su tabla (1002588-102-LP26)', () => {
  const linea = (n: number, ...f: string[]) => `LÍNEA N°${n}` + tabla('ITEM|ESPECIFICACIONES TECNICAS|CANTIDAD', ...f);
  const d = doc(linea(1, '1|Taca taca de madera|4') + linea(2, '1|Silla sensorial reguladora|6') + linea(3, '1|Locker metálico 6 puertas|3'));
  const k = copiarLista([d], [ia('Taca taca de madera', 4, 1), ia('Silla sensorial reguladora', 6, 2)], 3)!;
  assert.deepEqual(k.filas.map(f => f.linea), [1, 2, 3]);
});

test('un producto de la IA que no está en la tabla no se pierde: queda por confirmar; un título sí sale, con aviso', () => {
  const d = doc(tabla('PRODUCTO|UNIDAD|CANTIDAD', 'MATERIALES ELÉCTRICOS||', 'Cable eva 2,5 mm|rollo|4', 'Enchufe doble 10A|un|12', 'Interruptor simple|un|8', 'Canaleta 20x10|tira|15', 'Ampolleta LED 9W|un|40'));
  const k = manifiestoCopiado([d], [ia('MATERIALES ELÉCTRICOS', null), ia('Cable eva 2,5 mm', 4), ia('Enchufe doble 10A', 12), ia('Interruptor simple', 8), ia('Canaleta 20x10', 15), ia('Ampolleta LED 9W', 40), ia('Tablero embutido', 1)], 1, nueva)!;
  assert.deepEqual(k.lista.map(x => x.descripcion), ['Cable eva 2,5 mm', 'Enchufe doble 10A', 'Interruptor simple', 'Canaleta 20x10', 'Ampolleta LED 9W', 'Tablero embutido']);
  assert.match(k.aviso, /POR CONFIRMAR[^.]*«Tablero embutido»/);
  assert.match(k.aviso, /Salieron[^.]*«MATERIALES ELÉCTRICOS»/);
});

test('un nombre corto copiado no borra a otro producto que lo contiene (2424-90-LE26: VISOR y CASCO CON VISOR)', () => {
  const d = doc(tabla('PRODUCTO|CANTIDAD', 'BASTÓN RETRÁCTIL|25', 'ESPOSAS|30', 'VISOR|25'));
  const k = copiarLista([d], [ia('BASTÓN RETRÁCTIL', 25), ia('ESPOSAS', 30), ia('VISOR', 25), ia('CASCO BALÍSTICO CON VISOR ANTIDISTURBIOS', 25)])!;
  assert.deepEqual(k.porConfirmar.map(x => x.descripcion), ['CASCO BALÍSTICO CON VISOR ANTIDISTURBIOS']);
});

test('si la tabla deja la cantidad en blanco se conserva la de la IA y se avisa (2013-24-LP26)', () => {
  const d = doc(tabla('ITEM|DESCRIPCIÓN|CANTIDAD', '1|Cámara de electroforesis horizontal|', '2|Fuente de poder|'));
  const k = manifiestoCopiado([d], [ia('Cámara de electroforesis horizontal', 2), ia('Fuente de poder', 1)], 1, nueva)!;
  assert.deepEqual(k.lista.map(x => x.cantidad), [2, 1]);
  assert.match(k.aviso, /no trae cantidad/);
});

test('el nombre repartido en dos columnas se copia completo (2793-119-LP26)', () => {
  const d = doc(tabla('N°|RECINTO|MOBILIARIO|CANTIDAD', '1|Sala de Espera|Banqueta|4', '2|Sala de Denuncias|Papelero|1', '3|Sala de Denuncias|Locker|2'));
  const k = copiarLista([d], [ia('Sala de Espera Banqueta', 4), ia('Sala de Denuncias Papelero', 1), ia('Sala de Denuncias Locker', 2)])!;
  assert.deepEqual(k.filas.map(f => f.copia.nombre), ['Sala de Espera Banqueta', 'Sala de Denuncias Papelero', 'Sala de Denuncias Locker']);
});

test('con cantidades por sede manda la columna del total (1182860-2-LE26)', () => {
  const d = doc(tabla('PRODUCTO|CANTIDAD HUALPÉN|CANTIDAD CORONEL|CANTIDAD TOTAL', 'Silla de ruedas|2|3|5', 'Camilla plegable|1|1|2', 'Biombo clínico|4|2|6'));
  const k = copiarLista([d], [ia('Silla de ruedas', 5), ia('Camilla plegable', 2), ia('Biombo clínico', 6)])!;
  assert.deepEqual(k.filas.map(f => f.copia.cantidad), [5, 2, 6]);
});

test('sin una tabla de productos no copia nada: criterios de evaluación o texto corrido', () => {
  const lista = [ia('Generador eléctrico 5 kVA', 2), ia('Motobomba 3 pulgadas', 1)];
  assert.equal(copiarLista([doc(tabla('CRITERIO|PONDERACIÓN', 'Precio|60%', 'Plazo de entrega|40%'))], lista), null);
  assert.equal(copiarLista([doc('Se requieren 2 generadores eléctricos de 5 kVA y una motobomba de 3 pulgadas.')], lista), null);
});

test('no se copia del convenio que financia la compra (2711-20-LP26)', () => {
  const t = tabla('PRODUCTO|CANTIDAD', 'Silla para profesor|12', 'Pizarra 240x120|1', 'Escritorio|4'), lista = [ia('Silla para profesor', 15), ia('Pizarra 240x120', 9), ia('Escritorio', 4)];
  assert.equal(copiarLista([doc(t, 'Decreto_3683_Aprueba_Convenio_Mandato.pdf')], lista), null);
  assert.ok(copiarLista([doc(t, 'Res_Aprueba_Bases_Convenio_Suministro.pdf')], lista));
});

// 3797-59-LE26: un anexo económico por línea; la IA respondió la lista vacía, o sin una de las líneas.
const porLinea = [
  doc(tabla('PRODUCTO|UNIDAD|CANTIDAD|VALOR CON IVA', 'Serrucho 22"|unidad|2|', 'Formón 1"|unidad|3|'), 'ANEXO_ECONOMICO_Linea_1.docx'),
  doc(tabla('PRODUCTO|UNIDAD|CANTIDAD|VALOR CON IVA', 'Barniz roble claro|Galón|50|', 'Pintura alto tráfico|Tineta|22|'), 'ANEXO_ECONOMICO_Linea_2.docx'),
  doc(tabla('PRODUCTO|UNIDAD|CANTIDAD|VALOR CON IVA', 'Basurero modelo TOR|unidad|14|', 'Bicicletero 180 cm|unidad|7|'), 'ANEXO_ECONÓMICO_Linea_3.docx'),
];
const deLinea = (ia: Parameters<typeof manifiestoCopiado>[1], docs = porLinea, n = 3) => manifiestoCopiado(docs, ia, n, nueva)?.lista.map(x => `${x.linea}·${x.descripcion}·${x.cantidad}·${x.unidad_medida}`);
const COMPLETA = ['1·Serrucho 22"·2·unidad', '1·Formón 1"·3·unidad', '2·Barniz roble claro·50·Galón', '2·Pintura alto tráfico·22·Tineta', '3·Basurero modelo TOR·14·unidad', '3·Bicicletero 180 cm·7·unidad'];

test('un formulario por línea: la línea que la IA no leyó (o todas) se copia de su formulario', () => {
  assert.deepEqual(deLinea([]), COMPLETA);
  assert.deepEqual(deLinea([ia('Serrucho 22"', 2, 1), ia('Formón 1"', 3, 1), ia('Basurero modelo TOR', 14, 3), ia('Bicicletero 180 cm', 7, 3)]), COMPLETA);
  assert.deepEqual(deLinea(['Serrucho 22"|2', 'Formón 1"|3', 'Barniz roble claro|50', 'Pintura alto tráfico|22', 'Basurero modelo TOR|14', 'Bicicletero 180 cm|7'].map(x => ia(x.split('|')[0], Number(x.split('|')[1]), 1))), COMPLETA);
});

test('un formulario por línea: la IA puso la línea 3 como 2 y no se pierde la 2', () => {
  assert.deepEqual(deLinea([ia('Serrucho 22"', 2, 1), ia('Formón 1"', 3, 1), ia('Basurero modelo TOR', 14, 2), ia('Bicicletero 180 cm', 7, 2)]), COMPLETA);
});

test('si falta el formulario de una línea, no se arma la lista solo con los demás', () => {
  assert.equal(deLinea([], porLinea.slice(0, 2)), undefined);
});

test('el nombre queda como está escrito en las bases o anexos; lo que no se encuentra no se inventa', async () => {
  const { nombresDelDocumento } = await import('../lista-copiada');
  const { marcaQueAgrega } = await import('../costeo-editor-fusion');
  const docs = [
    { nombre: 'bases_administrativas.pdf', texto: 'Se requiere una Máquina para barrer hojas, y Cable Eva 2,5mm evaflex.' },
    { nombre: 'bases_tecnicas.pdf', texto: '<table><tr><td>Micrófono de condensador</td><td>Samson C02</td></tr></table>' },
  ];
  const fila = (descripcion: string, modelo = '') => ({ descripcion, modelo });
  const r = nombresDelDocumento(docs, [fila('MAQUINA BARRER HOJAS'), fila('Micrófono de condensador', 'Samson C02'), fila('Cable Eva 2,5mm evaflex', 'evaflex'), fila('Cable Eva 4mm evaflex', 'Legrand o equivalente')]);
  assert.deepEqual(r.lista.map(x => [x.descripcion, x.modelo]), [['Máquina para barrer hojas', ''], ['Micrófono de condensador', 'Samson C02'], ['Cable Eva 2,5mm evaflex', ''], ['Cable Eva 4mm evaflex', '']]);
  assert.deepEqual(r.sinDocumento, ['Cable Eva 4mm evaflex']);
  assert.equal(marcaQueAgrega('Set de DIU', 'sin marca específica'), '');
  assert.equal(marcaQueAgrega('Set de llaves', 'Norbar 1/2'), 'Norbar 1/2');
});

test('formulario con una tabla por línea: si la IA leyó un solo producto de la línea, la tabla no se bota (564953-95-LP26)', () => {
  const linea = (...filas: string[]) => tabla('Línea|Material (ítem)|Cantidad|Valor Total Neto', ...filas);
  const d = doc(linea('1|Banco de pruebas|1|', '1|Tablero de control|7|')
    + linea('2|Partidor suave|1|', '2|Programador lógico (PLC)|11|', '2|Regulador de factor de potencia|12|', '2|Variador de frecuencia|2|', '2|Sensor de temperatura|12|', 'Total ofertado por línea N°2|||$'));
  const k = manifiestoCopiado([d], [ia('Banco de pruebas', 1), ia('Tablero de control', 7), ia('Partidor suave', 1, 2)], 2, nueva)!;
  assert.deepEqual(k.lista.map(x => [x.linea, x.descripcion, x.cantidad]), [[1, 'Banco de pruebas', 1], [1, 'Tablero de control', 7],
    [2, 'Partidor suave', 1], [2, 'Programador lógico (PLC)', 11], [2, 'Regulador de factor de potencia', 12], [2, 'Variador de frecuencia', 2], [2, 'Sensor de temperatura', 12]]);
  assert.match(k.aviso, /Entraron por estar en la tabla.*Variador de frecuencia/);
});
