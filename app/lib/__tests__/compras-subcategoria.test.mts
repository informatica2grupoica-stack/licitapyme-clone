import test from 'node:test';
import assert from 'node:assert/strict';
import { skuFijoDeServicio, indexar, parecidos, votoClaro, lineasCotizadas, laQueCalza,leerRespuestaIA, nombreObuma, verificarNombre, codigoQueTocaria, candidatos, leerMismoArticulo, nombreDeLicitacion, coincidencias, pedirPorTandas, reponerComillas } from '../compras-subcategoria-core';

test('el flete reutiliza el SKU de Obuma; un producto que dice transporte no', () => {
  assert.equal(skuFijoDeServicio({ esServicio: true, servicioTipo: 'FLETE', descripcion: 'Flete Santiago - Temuco' }), '101');
  assert.equal(skuFijoDeServicio({ esServicio: true, servicioTipo: null, descripcion: 'Flete internacional' }), '102');
  assert.equal(skuFijoDeServicio({ esServicio: true, servicioTipo: 'ADICIONAL', descripcion: 'Grúa' }), null);
  assert.equal(skuFijoDeServicio({ esServicio: false, servicioTipo: null, descripcion: 'CARRO DE TRANSPORTE' }), null);
});

test('la subcategoría por parecidos solo se propone con voto claro', () => {
  const cat = ['SILLA COMEDOR', 'SILLA OFICINA', 'SILLA PLEGABLE'].map((nombre, i) => ({ id: String(i), nombre, codigo: String(i), subcategoriaId: 'MOB' }));
  const indice = indexar([...cat, { id: '9', nombre: 'TALADRO PERCUTOR', codigo: '9', subcategoriaId: 'FER' }]);
  assert.equal(votoClaro(parecidos('Silla de espera', indice), new Set(['MOB', 'FER'])), 'MOB');
  assert.equal(votoClaro(parecidos('Taladro inalámbrico', indice), new Set(['MOB', 'FER'])), null);
});

test('la línea cotizada es la que tiene el precio base asignado', () => {
  const doc = 'LÍNEAS DEL DOCUMENTO:\n1. A1 - Balanza Seca 700 | cantidad 3 UNIDADES | precio unitario 403353 | total 1210059\n2. B - Biombo 3 secciones | cantidad 2 | precio unitario 57143 | total 114286';
  assert.deepEqual(lineasCotizadas(doc, 403353), ['A1 - Balanza Seca 700']);
  assert.deepEqual(lineasCotizadas(doc, 5), []);
});

test('con varias líneas al mismo precio manda la que calza con el producto; sin una clara quedan las tres primeras', () => {
  const lineas = ['Tijera iris recta 110 mm', 'Pinza anatómica 14 cm', 'Porta agujas 16 cm', 'Bandeja metálica 20x10'];
  assert.deepEqual(laQueCalza(lineas, 'BANDEJA ACERO INOXIDABLE - 20 x 10 cm, tijera aparte'), ['Bandeja metálica 20x10']);
  assert.deepEqual(laQueCalza(lineas, 'SET DE CURACION'), lineas.slice(0, 3));
  assert.deepEqual(laQueCalza(['Pinza magil adulto', 'Pinza magil pediátrica'], 'PINZA MAGIL'), ['Pinza magil adulto', 'Pinza magil pediátrica']);
  assert.deepEqual(laQueCalza([], 'BANDEJA'), []);
});

test('de la IA se descarta la subcategoría inventada y la marca que no está en la cotización', () => {
  const items = [{ id: 1, licitacion: 'BALANZA', cotizado: ['Balanza mecánica Seca 700'] }, { id: 2, licitacion: 'BIOMBO', cotizado: [] }];
  const r = leerRespuestaIA({ items: [{ id: 1, subcategoria: '5', tipo: 'Balanza', marca: 'Seca', modelo: '999' }, { id: 2, subcategoria: '77', tipo: 'Biombo' }] }, items, [{ id: '5', nombre: 'INSTRUMENTOS' }]);
  assert.equal(leerRespuestaIA({ items: [{ id: 1, subcategoria: 'Instrumentos' }] }, items, [{ id: '5', nombre: 'INSTRUMENTOS' }]).get(1)!.subcategoriaId, '5');
  assert.deepEqual(r.get(1), { subcategoriaId: '5', tipo: 'Balanza', atributo: '', medida: '', marca: 'Seca', modelo: '' });
  assert.equal(r.get(2)!.subcategoriaId, null);
  assert.equal(r.get(2)!.tipo, '');
  assert.equal(nombreObuma(['Balanza Seca', '', 'seca', '700']), 'BALANZA SECA 700');
});

test('el nombre final se busca en Obuma: igual (sin acentos ni mayúsculas), parecido o no existe', () => {
  const indice = indexar([{ id: '1', nombre: 'BALANZA MECÁNICA SECA 700', codigo: '6026427203', subcategoriaId: 'INS' }]);
  assert.equal(verificarNombre('balanza  mecanica seca 700', indice).igual?.codigo, '6026427203');
  const v = verificarNombre('BALANZA MECANICA SECA 750', indice);
  assert.equal(v.igual, null);
  assert.equal(v.similares[0].id, '1');
  assert.deepEqual(verificarNombre('BIOMBO 3 CUERPOS', indice), { igual: null, similares: [] });
  assert.equal(codigoQueTocaria('6026427', 204, 2), '6026427206');
});

test('mismo artículo con otro nombre: entran los de su tipo y los de otros nombres; la IA no puede inventar productos', () => {
  const nombres = ['PERNO ANCLAJE 3/8X3 3/4', 'PERNOS TIRAFONDO DE 2" X 1/4"', 'BULON HEXAGONAL 1/2', 'SILLA PLEGABLE'];
  const indice = indexar(nombres.map((nombre, i) => ({ id: String(i), nombre, codigo: 'c' + i, subcategoriaId: 'F' })));
  const c = candidatos('PERNO DE ANCLAJE 3/8" X 3 3/4"', ['BULON DE ANCLAJE'], indice);
  assert.deepEqual(c.map(p => p.id).sort(), ['0', '1', '2']);
  const items = [{ id: 7, nombre: 'x', detalle: '', candidatos: c }, { id: 8, nombre: 'y', detalle: '', candidatos: c }];
  const r = leerMismoArticulo({ items: [{ id: 7, candidatos: [{ id: '1', veredicto: 'PARECIDO' }, { id: '999', veredicto: 'MISMO' }, { id: '0', veredicto: 'mismo' }] }] }, items);
  assert.deepEqual(r.get(7)!.map(h => [h.codigo, h.veredicto]), [['c0', 'MISMO'], ['c1', 'PARECIDO']]);
  assert.equal(r.has(8), false);
});

test('sin línea cotizada el nombre parte con el de la licitación, sin la ficha', () => {
  assert.equal(nombreDeLicitacion('Cama  domestica 2 plazas - colchón y base'), 'CAMA DOMESTICA 2 PLAZAS');
});

test('lo escrito muestra todo lo que hay en Obuma con esas palabras; si nada las tiene todas, lo de su tipo', () => {
  const indice = indexar(['REFRIGERADOR CLINICO 100 LTS', 'REFRIGERADOR 300 LTS', 'SILLA'].map((nombre, i) => ({ id: String(i), nombre, codigo: String(i), subcategoriaId: 'E' })));
  assert.deepEqual([coincidencias('REFRIGERADOR', indice).total, coincidencias('REFRIGERADOR', indice).por], [2, 'nombre']);
  assert.deepEqual([coincidencias('refrigerador domestico', indice).total, coincidencias('refrigerador domestico', indice).por], [2, 'tipo']);
  assert.equal(coincidencias('BIOMBO', indice).total, 0);
});

test('con varias tandas a la vez no se pierde ningún producto y no pasa del tope', async () => {
  let activas = 0, tope = 0;
  const { respuestas, sinRespuesta } = await pedirPorTandas(Array.from({ length: 30 }, (_, i) => i), 5, async tanda => {
    tope = Math.max(tope, ++activas);
    await new Promise(r => setTimeout(r, 5));
    activas--;
    return new Map(tanda.map(i => [i, i]));
  }, 4);
  assert.equal(respuestas.size, 30);
  assert.equal(sinRespuesta, 0);
  assert.equal(tope, 4);
});

test('repone la comilla que la IA se come, sin tocar una respuesta buena', () => {
  const roto = '{"items":[{"id":1,"subcategoria":"2","tipo":Silla Comedor","atributo":null,"medida":200RT","marca": "MGM","modelo": null}]}';
  assert.deepEqual(JSON.parse(reponerComillas(roto)).items[0], { id: 1, subcategoria: '2', tipo: 'Silla Comedor', atributo: null, medida: '200RT', marca: 'MGM', modelo: null });
  const bueno = '{"items":[{"id":1,"subcategoria": "2","tipo": "Silla","atributo": null,"medida":"1/2\\"","marca":"","modelo":null}]}';
  assert.equal(reponerComillas(bueno), bueno);
});
