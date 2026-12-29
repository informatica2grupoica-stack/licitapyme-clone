import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarCosteo, resumenValidacion, huellaCosteo, controlDeCosteo, lecturaDeInforme, filasDeImagen } from '../costeo-validacion';
import { fuentesDeDocumentos } from '../costeo-validacion-fuentes';

const anexo = ['LÍNEA N° 01 – Mobiliario', 'Código', 'Producto tipo', 'Cantidad (a)', 'EQP-L01-P01', 'Silla escolar normada N°5', '590', '$31.585',
  'EQP-L01-P02', 'Pupitre unipersonal', '420', '$45.124', 'LÍNEA N° 02 – Deportes', 'Código', 'Producto tipo', 'Cantidad (a)', 'EQP-L02-P01', 'Balón de vóleibol', '20', '$9.000'].join('\n');
const fuentes = fuentesDeDocumentos([{ nombre: 'Anexo 7.docx', texto: anexo }]);
const estado = (...f: [number, string, number][]) => ({ modalidad: 'por_linea', margenVenta: 25, grupos: [{ nombre: 'x', linea: null, filas: f.map(([lineaReal, detalle, cantidad]) => ({ lineaReal, detalle, cantidad })) }] }) as any;
const completo: [number, string, number][] = [[1, 'Silla escolar normada N°5 - Sillas; Ergo', 590], [1, 'Pupitre unipersonal', 420], [2, 'Balón de vóleibol - Molten', 20]];

test('cuadra: mismos productos y cantidades', () => {
  const v = validarCosteo(estado(...completo), fuentes);
  assert.equal(v.estado, 'cuadra');
  assert.equal(v.comprobados, 3);
  assert.equal(resumenValidacion(v).nivel, 'ok');
});

test('falta, sobra y cantidad distinta salen con nombre', () => {
  const v = validarCosteo(estado([1, 'Silla escolar normada N°5', 500], [2, 'Balón de vóleibol', 20], [2, 'GARANTIA', 1]), fuentes);
  assert.equal(v.estado, 'diferencias');
  assert.deepEqual(v.faltan.map(f => f.nombre), ['Pupitre unipersonal']);
  assert.deepEqual(v.cantidadDistinta.map(c => [c.documento, c.costeo]), [[590, 500]]);
  assert.deepEqual(v.noAparecen, ['GARANTIA']);
});

test('sin una lista legible, o contra el Excel de costeo propio, nunca dice que cuadra', () => {
  assert.equal(validarCosteo(estado(...completo), []).estado, 'sin_validar');
  assert.deepEqual(fuentesDeDocumentos([{ nombre: 'COSTEO_123.xlsx', texto: anexo }]), []);
  assert.equal(resumenValidacion(validarCosteo(estado(...completo), [])).nivel, 'sin_validar');
});

test('el N° de ítem correlativo no se toma como cantidad', () => {
  const t = ['N°', 'Producto', 'Cantidad', 'Tubo de rescate', '2', 'Aletas de rescate', '3', 'Casco piloto', '4', 'Visera lisa', '5', 'Silbato marino', '6'].join('\n');
  assert.deepEqual(fuentesDeDocumentos([{ nombre: 'a.docx', texto: t }]).filter(f => f.items[0].cantidad === 2), []);
});

test('nombre mal tipeado es el mismo producto; un número distinto no', () => {
  const f = [{ documento: 'd', items: [{ linea: null, nombre: 'MARTILLO REFLEJO', cantidad: 5 }, { linea: null, nombre: 'GATA CAIMAN 30 TONELADAS', cantidad: 1 }] }];
  const v = validarCosteo(estado([1, 'MARTIN REFLEJO', 5], [1, 'GATA CAIMAN 3 TONELADAS', 1], [1, 'MARTILLO REFLEJO extra', 5]), f);
  assert.ok(!v.noAparecen.includes('MARTIN REFLEJO') || !v.noAparecen.includes('MARTILLO REFLEJO extra'));
});

test('un costeo muy incompleto (menos de la mitad) sale «faltan», no «sin validar»', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ linea: null, nombre: `Producto modelo ${'ABCDEFGHIJKLMNOPQRST'[i]}`, cantidad: 3 }));
  const v = validarCosteo(estado(...items.slice(0, 7).map(i => [1, i.nombre, 3] as [number, string, number])), [{ documento: 'd', items }]);
  assert.equal(v.estado, 'diferencias');
  assert.equal(v.faltan.length, 13);
});

test('compara TODOS los documentos: unidad distinta, contradicción y producto que solo trae el segundo', () => {
  const base = [{ linea: null, nombre: 'Silla escolar', cantidad: 10 }, { linea: null, nombre: 'Pupitre unipersonal', cantidad: 5 }, { linea: null, nombre: 'Balón de vóleibol', cantidad: 2, unidad: 'CAJA' }, { linea: null, nombre: 'Red de vóleibol', cantidad: 1 }, { linea: null, nombre: 'Arco de fútbol', cantidad: 4 }];
  const otro = base.map((i, k) => (k === 0 ? { ...i, cantidad: 12 } : { ...i, unidad: undefined }));
  const v = validarCosteo(estado(...base.map(i => [1, i.nombre, i.cantidad] as [number, string, number])), [{ documento: 'anexo', items: base }, { documento: 'bases', items: [...otro, { linea: null, nombre: 'Colchoneta gimnasia', cantidad: 3 }] }]);
  assert.equal(v.unidadDistinta.length, 1);
  assert.equal(v.contradicciones.length, 1);
  assert.deepEqual(v.faltan.map(f => f.nombre), ['Colchoneta gimnasia']);
  assert.equal(v.estado, 'diferencias');
});

test('estados: sin verificar no sale; la firma vale mientras no cambien filas ni documentos', () => {
  const e = estado(...completo);
  const v = validarCosteo(e, []);
  const huella = huellaCosteo(e, ['a.pdf']);
  const conf = { huella, por: 'Ana', en: null, nota: null };
  assert.deepEqual(controlDeCosteo({ validacion: v, incompleto: false, huella, confirmacion: null }), { estado: 'por_confirmar', permitido: true });
  assert.deepEqual(controlDeCosteo({ validacion: v, incompleto: false, huella, confirmacion: conf }), { estado: 'confirmado', permitido: true });
  assert.equal(controlDeCosteo({ validacion: validarCosteo(e, fuentes), incompleto: false, huella, confirmacion: null }).estado, 'verificado');
  assert.equal(controlDeCosteo({ validacion: validarCosteo(e, fuentes), incompleto: true, huella, confirmacion: null }).permitido, true); // solo avisa, nunca bloquea
  assert.notEqual(huellaCosteo(estado([1, 'Pupitre unipersonal', 421]), ['a.pdf']), huellaCosteo(estado([1, 'Pupitre unipersonal', 420]), ['a.pdf']));
  assert.notEqual(huellaCosteo(e, ['a.pdf', 'aclaracion.pdf']), huella);
});

test('tablas: cantidad antes del nombre, HTML por columnas y lista de firmantes que no es producto', () => {
  const plana = ['CANT', 'U.MEDIDA', 'DETALLE', 'VALOR TOTAL NETO', '1500', 'Unidad', 'Pino 2 x 3 cepillado', '2000', 'Unidad', 'Pino 1 x 4 cepillado'].join('\n');
  assert.deepEqual(fuentesDeDocumentos([{ nombre: 'a.docx', texto: plana }])[0].items.map(i => [i.nombre, i.cantidad]), [['Pino 2 x 3 cepillado', 1500], ['Pino 1 x 4 cepillado', 2000]]);
  const html = '<table><tr><td>N</td><td>Descripción</td><td>Cantidad</td><td>Unidad</td></tr><tr><td>1</td><td>Aluminio compuesto 4 mm</td><td>100</td><td>Set</td></tr></table>'
    + '<table><tr><td>2</td><td>Perno coche inoxidable</td><td>30</td><td>Set</td></tr></table>'
    + '<table><tr><td colspan="4">COMISIÓN EVALUADORA</td></tr><tr><td>1</td><td>Ricardo Jopia</td><td>15</td><td>Referente</td></tr></table>';
  const items = fuentesDeDocumentos([{ nombre: 'b.pdf', texto: html }])[0].items;
  assert.deepEqual(items.map(i => [i.nombre, i.cantidad, i.unidad]), [['Aluminio compuesto 4 mm', 100, 'Set'], ['Perno coche inoxidable', 30, 'Set']]);
});

// 633-90-LP26 (17-dic-2026): el lector de código y el costeo decían 100; la IA, 1000.
test('la lectura de la IA objeta una cantidad que el documento leído por código da por buena', () => {
  const items = [{ linea: null, nombre: 'Cable solar bipolar', cantidad: 100 }, { linea: null, nombre: 'Conector MC4', cantidad: 200 }];
  const ia = lecturaDeInforme({ manifiesto_productos: [{ descripcion: 'Cable solar bipolar', cantidad: 1000, unidad_medida: 'Metro' }, { descripcion: 'Conector MC4', cantidad: 200 }] });
  const e = estado([1, 'Cable solar bipolar', 100], [1, 'Conector MC4', 200]);
  const v = validarCosteo(e, [{ documento: 'd', items }], ia);
  assert.equal(v.estado, 'diferencias');
  assert.match(v.ia[0], /la IA leyó 1000 y el costeo tiene 100/);
  assert.equal(validarCosteo(e, [], ia).estado, 'diferencias');
  // La IA de acuerdo no basta para dar por verificado.
  assert.equal(validarCosteo(estado([1, 'Cable solar bipolar', 1000], [1, 'Conector MC4', 200]), [], ia.map(i => ({ ...i, unidad: null }))).estado, 'sin_validar');
});

test('tablas: la cantidad con la unidad pegada («1000 mt.») no se salta', () => {
  const html = '<table><tr><td>N</td><td>Descripción</td><td>Cantidad</td></tr><tr><td>1</td><td>Cable solar bipolar</td><td>1000 mt.</td></tr><tr><td>2</td><td>Conector MC4</td><td>200</td></tr></table>';
  const items = fuentesDeDocumentos([{ nombre: 'b.docx', texto: html }])[0].items;
  assert.deepEqual(items.map(i => [i.cantidad, i.unidad]), [[1000, 'mt'], [200, undefined]]);
});

test('cada cantidad trae la fila de las bases donde está escrita; si no dice esa cantidad, queda sin cita', () => {
  const html = '<table><tr><td>N</td><td>Descripción</td><td>Cantidad</td></tr><tr><td>6</td><td>Cable solar bipolar</td><td>1000 mt.</td></tr><tr><td>7</td><td>Conector MC4</td><td>200</td></tr></table>';
  const f = fuentesDeDocumentos([{ nombre: 'b.docx', texto: html }]);
  assert.equal(validarCosteo(estado([1, 'Cable solar bipolar', 1000], [1, 'Conector MC4', 200]), f).citas[0].cita, '6 · Cable solar bipolar · 1000 mt.');
  assert.equal(validarCosteo(estado([1, 'Cable solar bipolar', 100], [1, 'Conector MC4', 200]), f).citas[0].cita, null);
});

// Planillas con «DETALLE DEL PRODUCTO» (1754-65-LE26) y tablas «Implemento | Cantidad» (2929-27-LE26) quedaban sin leer.
test('fuentes: la columna ÍTEM no es el nombre, se lee «Implemento» y las celdas de varias líneas no cortan la tabla', () => {
  const csv = ['ITEM,FORMATO,CANTIDAD,INFORMACIÓN DEL PRODUCTO OFERTADO,DETALLE DEL PRODUCTO SOLICITADO,VALOR', '1,UNIDAD,80,,POST IT TACO,',
    '2,CAJA,3,,"LAPIZ DE COLOR,\nCAJA DE MADERA",', '3,UNIDAD,300,,PENDRIVE 64 GB,'].join('\n');
  const tabla = '<table><tr><td>Implemento</td><td>Cantidad</td></tr><tr><td>Segadora de discos</td><td>1</td></tr><tr><td>Enfardadora</td><td>2</td></tr></table>';
  const [a] = fuentesDeDocumentos([{ nombre: 'Anexo.xlsx', texto: csv }]);
  const [b] = fuentesDeDocumentos([{ nombre: 'Bases.pdf', texto: tabla }]);
  assert.deepEqual(a.items.map(i => [i.cantidad, i.unidad]), [[80, 'UNIDAD'], [3, 'CAJA'], [300, 'UNIDAD']]);
  assert.deepEqual(b.items.map(i => i.cantidad), [1, 2]);
});

// 1548962-3-LE26 (17-dic-2026): el rubro delante del nombre («MOBILIARIO: …») dejaba el costeo entero «sin validar»
// y la mesa de centro en 2 (el anexo pide 1) pasaba sin aviso.
test('el rubro repetido delante del nombre no impide cruzar con el documento', () => {
  const anexo = fuentesDeDocumentos([{ nombre: 'Anexo 7.xlsx', texto: ['Especie,Cantidad Requierida,Monto maximo,Monto oferta,Total',
    'LOCKER 1 PUERTA,8,1,,', 'MESA PING PONG,3,1,,', 'MESA DE CENTRO RECTANGULAR,1,1,,', 'KARDEX METALICO,2,1,,'].join('\n') }]);
  const v = validarCosteo(estado([1, 'MOBILIARIO: LOCKER 1 PUERTA', 8], [1, 'MOBILIARIO: MESA PING PONG', 3], [1, 'MOBILIARIO: MESA DE CENTRO RECTANGULAR', 2], [1, 'MOBILIARIO: KARDEX METALICO', 2]), anexo);
  assert.equal(v.comprobados, 3);
  assert.deepEqual(v.cantidadDistinta.map(c => [c.nombre, c.documento, c.costeo]), [['MOBILIARIO: MESA DE CENTRO RECTANGULAR', 1, 2]]);
});

test('«%» sin número delante se marca como mal leído, y la fila corregida sigue cruzando (3477-112-LE26)', () => {
  const docs = [{ documento: 'bases', items: [{ linea: null, nombre: 'GRAVILLA %', cantidad: 30 }, { linea: null, nombre: 'Alcohol 70 % litro', cantidad: 5 }] }];
  const malo = validarCosteo(estado([1, 'GRAVILLA %', 30], [1, 'Alcohol 70 % litro', 5]), docs);
  assert.deepEqual([malo.estado, malo.malLeidos], ['diferencias', ['GRAVILLA %']]);
  assert.match(resumenValidacion(malo).lineas[0], /^REVISA: «GRAVILLA %»/);
  assert.equal(validarCosteo(estado([1, 'GRAVILLA 3/4', 30], [1, 'Alcohol 70 % litro', 5]), [{ documento: 'ttr', items: [{ linea: null, nombre: 'GRAVILLA 3%', cantidad: 30 }, docs[0].items[1]] }]).estado, 'cuadra');
  for (const nombre of ['GRAVILLA ¾', 'GRAVILLA 3/4']) {
    const v = validarCosteo(estado([1, nombre, 30], [1, 'Alcohol 70 % litro', 5]), docs);
    assert.deepEqual([v.estado, v.malLeidos], ['cuadra', []]);
  }
});

test('lectura por imagen: avisa fracción, unidad y producto de más; ½ y 1/2 son lo mismo (3477-112-LE26)', () => {
  const imagen = filasDeImagen('GRAVILLA ¾ | M3 | 30\nCLAVO DE TECHO 2 ½" | KG | 10\nSolerilla 1 MT | UN | 1.650\n[ilegible] | M2 | 16\nPerno | UN | 300');
  const e = estado([1, 'GRAVILLA %', 30], [1, 'CLAVO DE TECHO 2 1/2"', 10], [1, 'Solerilla 1 MT', 1650]);
  const v = validarCosteo(e, [], [], imagen);
  assert.equal(v.estado, 'diferencias');
  assert.ok(v.imagen.some(t => t === 'IMAGEN: «GRAVILLA %»: en el PDF se lee «GRAVILLA ¾»'), v.imagen.join('\n'));
  assert.ok(v.imagen.some(t => /Perno.*no en el costeo/.test(t)));
  assert.ok(!v.imagen.some(t => /TECHO»: en el PDF se lee «|ilegible|SOLERILLA.*cantidad/i.test(t)), v.imagen.join('\n'));
});

test('galón: sus escrituras son la misma unidad, y nunca pasa por «unidad» (ni escrito «GL»)', () => {
  const con = (unidad: string) => ({ modalidad: 'suma_alzada', margenVenta: 25, grupos: [{ nombre: 'x', linea: null, filas: [{ detalle: 'Esmalte sintético blanco', cantidad: 4, unidad }] }] }) as any;
  const doc = (unidad: string) => [{ documento: 'd', items: [{ linea: null, nombre: 'Esmalte sintético blanco', cantidad: 4, unidad }] }];
  assert.equal(validarCosteo(con('Galones'), doc('gal')).unidadDistinta.length, 0);
  assert.equal(validarCosteo(con('UN'), doc('galón')).unidadDistinta.length, 1);
  assert.equal(validarCosteo(con('UN'), doc('GL')).unidadDistinta.length, 1);
  assert.equal(validarCosteo(con('uni'), doc('unidad')).unidadDistinta.length, 0);
  // La unidad que infiere la IA no cuenta: solo vale la que escriben los documentos.
  assert.equal(validarCosteo(con('UN'), [], [{ linea: null, nombre: 'Esmalte sintético blanco', cantidad: 4, unidad: 'galón' }]).ia.length, 0);
});

test('nombre: cualquier diferencia se marca; mayúsculas, tildes y la especificación tras « - » no', () => {
  const items = ['Martillo reflejo', 'Riñón de acero', 'Camilla de examen', 'Balón de vóleibol'].map(nombre => ({ linea: null, nombre, cantidad: 2 }));
  const de = (...n: string[]) => validarCosteo(estado(...n.map(x => [1, x, 2] as [number, string, number])), [{ documento: 'd', items }]);
  assert.equal(de('MARTILLO REFLEJO', 'Riñon de Acero', 'Camilla de examen - tapiz azul', 'Balón de vóleibol').estado, 'cuadra');
  const v = de('Martillo reflejos', 'Riñón acero', 'Camilla de examen ginecológico', 'Balón de vóleibol');
  assert.equal(v.nombreDistinto.length, 3);
  assert.equal(v.estado, 'diferencias');
  assert.equal(v.comprobados, 1);
});

test('el anexo de reparto por colegio no agrega productos a la lista (1414396-34-LE26)', () => {
  const fila = (...c: string[]) => '<tr>' + c.map(x => '<td>' + x + '</td>').join('') + '</tr>';
  const texto = '<table>' + fila('N°', 'Nombre Producto', 'Cantidad') + fila('1', 'Dixit', '79') + fila('2', 'Laberinto Mágico', '79') + fila('3', 'Jenga gigante', '79') + '</table>'
    + '<table>' + fila('RBD', 'Unidad Educativa', 'Productos', 'Cantidad') + fila('9583', 'Liceo El Roble', 'Dixit Jenga gigante', '1') + fila('9591', 'Escuela Capitán Ávalos', 'Dixit', '1') + '</table>';
  const nombres = fuentesDeDocumentos([{ nombre: 'bases.pdf', texto }]).flatMap(f => f.items.map(i => i.nombre));
  assert.deepEqual([...new Set(nombres)].sort(), ['Dixit', 'Jenga gigante', 'Laberinto Mágico']);
});

test('el cuadro resumen de rubros al final del anexo no se lee como productos (1430525-7-LP26)', () => {
  const fila = (...c: string[]) => '<tr>' + c.map(x => '<td>' + x + '</td>').join('') + '</tr>';
  const rubros = ['Materiales eléctricos', 'Materiales de construcción', 'Fierro y perfiles', 'Herramientas y accesorios', 'Áridos', 'Gomas y adhesivos'];
  const texto = '<table>' + fila('N°', 'Nombre Producto', 'Cantidad') + fila('1', 'Alambre blanco 1,5 de 100 metros', '3') + fila('2', 'Cemento de 25 kg', '60') + fila('3', 'Arena m3', '23') + fila('4', 'Traslado al complejo', '1')
    + '</table><table>' + fila('Rubro', 'Cantidad') + '</table>'
    + '<table>' + fila('N°', 'Nombre Producto', 'Cantidad') + rubros.map((r, i) => fila(String(i + 1), r, String(i + 2))).join('') + '</table>';
  const nombres = fuentesDeDocumentos([{ nombre: 'anexo7.docx', texto }]).flatMap(f => f.items.map(i => i.nombre));
  assert.ok(!nombres.some(n => rubros.includes(n)), nombres.join(' | '));
  assert.ok(nombres.includes('Traslado al complejo'));
});

test('alinearConAnexo: el anexo manda en nombre y cantidad; sobra lo que no está y entra lo que falta', async () => {
  const { alinearConAnexo } = await import('../costeo-validacion-fuentes');
  const nombres = ['Silla azul', 'Mesa de reunión', 'Escritorio gerencial', 'Estante metálico', 'Lámpara de pie', 'Casillero doble', 'Pizarra blanca', 'Papelero plástico'];
  const anexo = nombres.map((nombre, i) => ({ linea: null, nombre, cantidad: i + 2 }));
  const ia = anexo.slice(0, 7).map((a, i) => ({ linea: i < 4 ? 1 : 2, descripcion: i === 0 ? 'Silla azul ergonómica con ruedas' : a.nombre, cantidad: i === 1 ? 9 : a.cantidad }))
    .concat([{ linea: 2, descripcion: 'Producto inventado por la IA', cantidad: 1 }]);
  const r = alinearConAnexo(ia, anexo, (it, linea) => ({ linea, descripcion: it.nombre, cantidad: it.cantidad }))!;
  assert.equal(r.lista.length, 8);
  assert.deepEqual(r.lista.map(x => x.descripcion), nombres);
  assert.equal(r.lista[1].cantidad, 3);
  assert.equal(r.lista[7].linea, 2); // el que entra hereda la línea del anterior
  assert.deepEqual(r.sobran, ['Producto inventado por la IA']);
  assert.deepEqual(r.agregados, ['Papelero plástico']);
  // Una tabla que no es la misma lista no se usa.
  assert.equal(alinearConAnexo(ia, nombres.map((_, i) => ({ linea: null, nombre: 'Otra cosa distinta número ' + 'abcdefgh'[i], cantidad: 1 })), (it, linea) => ({ linea, descripcion: it.nombre, cantidad: it.cantidad })), null);
});

test('la marca tras « - » en el documento no hace distinto el nombre (1430525-7-LP26)', () => {
  const items = [{ linea: null, nombre: 'Siding metal 1.6x38x380 cm avellana - Coimsa', cantidad: 30 }, ...['A', 'B', 'C'].map((x, i) => ({ linea: null, nombre: 'Producto ' + x + ' largo', cantidad: i + 2 }))];
  const v = validarCosteo(estado([1, 'Siding metal 1.6x38x380 cm avellana', 30], ...['A', 'B', 'C'].map((x, i) => [1, 'Producto ' + x + ' largo', i + 2] as [number, string, number])), [{ documento: 'd', items }]);
  assert.equal(v.nombreDistinto.length, 0);
});

// Caso real 1274565-23-LE26 (21-dic-2026): la tabla de integrantes de la UTP («N° | Razón social | RUT | Calidad»
// con «1 Apoderado UTP, 2 Miembro UTP, 3 Miembro UTP») salía como productos «Calidad», «Apoderado UTP», «Miembro UTP»
// y el control gritaba «FALTA» de cosas que no se cotizan.
test('fuentesDeDocumentos: la tabla de integrantes de la UTP no son productos', () => {
  const texto = ['FORMATO N° 5-B', 'ACUERDO UNIÓN TEMPORAL DE PROVEEDORES', 'N°', 'Razón social', 'RUT', 'Calidad',
    '1', 'Apoderado UTP', '2', 'Miembro UTP', '3', 'Miembro UTP'].join('\n');
  const f = fuentesDeDocumentos([{ nombre: 'Formato 5-B - Acuerdo Unión Temporal.docx', categoria: 'ANEXOS_ADMINISTRATIVOS', texto }]);
  const nombres = f.flatMap(x => x.items.map(i => i.nombre));
  assert.ok(!nombres.some(n => /calidad|apoderado|miembro/i.test(n)), `no debe leer integrantes como productos: ${nombres.join(', ')}`);
});

test('«Línea | Material | Cantidad | Descripción»: el N° de línea no se lee como cantidad (564953-95-LP26)', () => {
  const cab = 'Línea\nMaterial (ítem)\nCantidad\nDescripción técnica genérica\nGarantía ofertada en meses\n¿ADJUNTA FICHA TÉCNICA O CATALOGO?\n';
  const texto = `${cab}6\nTablero de alumbrado\n7\nEntrenador modular de instalaciones.\nGarantía mínima: 12 meses.\n${cab}7\nPartidor suave\n1\nArrancador suave.\nGarantía mínima: 12 meses.\nVariador de frecuencia\n2\nVariador trifásico.\nGarantía mínima: 12 meses.\n13\nMesón de trabajo\n5\nMesón armable.\n`;
  assert.deepEqual(fuentesDeDocumentos([{ nombre: 'Anexo 6.docx', texto }]).map(f => f.items.map(i => [i.nombre, i.cantidad])),
    [[['Tablero de alumbrado', 7], ['Partidor suave', 1], ['Variador de frecuencia', 2], ['Mesón de trabajo', 5]]]);
});
