// El lector de frases por línea/global, con frases reales de 950 bases contrastadas con lo que Mercado Público adjudicó (22-dic-2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ica from '../viabilidad-v4/adjudicacion';
import * as cv from '../cv/v4/adjudicacion';
import { frasesDeAdjudicacion } from '../adjudicacion-frases';
import { modalidadSinIA } from '../modalidad-costeo';

const lee = (texto: string, api = 5) => modalidadSinIA([{ nombre: 'Bases.pdf', texto }], api).resultado;
const todas = (r: ica.ResultadoAdj, frases: string[]) => { for (const f of frases) assert.equal(lee(f), r, f); };

test('formas reales de decir POR LÍNEA', () => todas('POR_LINEAS', [
  'El oferente podrá presentar oferta por algunas o todas las líneas de la licitación.', // 1002588-102-LP26
  'El oferente podrá presentar oferta a una o ambas líneas, pero deberá incluir todos los ítems y cantidades de cada línea ofertada.', // 387-55-LE26
  'El proveedor interesado en ofertar deberá hacerlo por las líneas que desee.', // 3179-37-LE26
  'Con adjudicación por la totalidad de productos por línea de producto, a uno o más oferentes, pudiendo ofertar por una, dos, tres, cuatro o las cinco líneas de servicio.', // 2378-117-LP26
  'Las empresas podrán ofertar por todos o alguno de los productos licitados.', // 3268-40-LE26
  'La Adjudicación de la presente licitación será realizada en dos líneas.', // 3982-7-LE26
  'Este proceso licitatorio se evaluará y adjudicará por 6 (seis) líneas.', // 1389183-75-LP26
  'Los bienes se agrupan en dos líneas de adjudicación independiente.', // 387-55-LE26
  'La oferta que logre puntuación más alta por ítem, será propuesta para adjudicación.', // 1057900-2-LE26
  'La presente licitación se realizará por líneas.', // 1079694-51-LE26
  'La Municipalidad podrá declarar desierta la licitación, o una o más de sus líneas.', // 3986-60-LP26
  'Se podr· adjudicar sÛlo a un proveedor por cada Ìtem requerido.', // 1180747-16-LE26, tildes rotas del PDF
  'La entidad podrá adjudicar total o parcialmente, a uno o más proponentes, los ítems definidos.', // 1537592-23-LE26
  'CADA OFERENTE DEBERÁ OFERTAR TODAS LAS LÍNEAS DEL ÍTEM AL QUE DESEA OFERTAR PARA QUE SU OFERTA SEA ADMISIBLE.', // 1110404-77-LP26: 3 proveedores
  'Las ofertas podrán considerar 1, 2 o 3 lotes.', // 1037-7-LE26
  'Los oferentes deberán llenar sólo las líneas a las cuales postulen.', // 2460-61-LE26
  'Cada línea de producto se adjudicará de forma independiente a uno o más proveedores.', // 1057499-37-LE26
  'La entidad se reserva el derecho de adjudicar una o ambas líneas a uno o más proveedores.', // 2289-48-LE26
  'Se permitirá la adjudicación múltiple de acuerdo a las necesidades del hospital.', // 1057501-407-LR26
  'Podrán presentar sus ofertas por cada línea, pudiendo ofertar en todas ellas o solo en la o las que le interese postular.', // 1596-16-LP26
]));

test('formas reales de decir GLOBAL', () => todas('GLOBAL', [
  'Los Productos serán Adjudicados a un solo proveedor.', // 3000-39-LE26
  'Se adjudicará a un solo proveedor la adquisición total de las líneas licitadas.', // 4236-19-LE26
  'No se adjudicarán productos por separado.', // 1028-52-LE26
  'Los oferentes deberán presentar oferta por la totalidad de los implementos, no aceptándose ofertas parciales.', // 2929-23-LE26
  'Se adjudicará esta licitación, al oferente que presente la totalidad de los ítems y que obtenga el mayor puntaje.', // 1000-12-LP26
  'Las ofertas deben ser por el total de los productos licitados.', // 2263-75-LE26
  'La licitación será adjudicada por el todo.', // 1057429-98-LE26
  'No se admitirán ofertas parciales.', // 812799-63-LE26
  'La licitación será de tipo Simple, es decir, se adjudicará a un oferente.', // 1057937-19-LE26
  'La evaluación y adjudicación se realizará por la totalidad de los productos.', // 1271359-70-LE26
  'La presente licitación contempla una forma de adjudicación total.', // 1947-107-LP26
  'No se aceptarán ofertas parciales, incompletas o que excluyan alguno de los accesorios.', // 2831-30-LE26
]));

test('lo que no lo dice queda NO_CLARO', () => todas('NO_CLARO', [
  'Los insumos (Ítem Nº1.1 al N°1.22) serán adjudicados a un sólo proveedor.', // 1057472-83-LR26: 12 proveedores
  'La adjudicación para insumos y comodato de equipos, se hará a un solo proveedor.', // 1057501-377-LP26: 2 proveedores
  'Los proveedores que no oferten la totalidad de los insumos en las líneas que aparezcan 2 o más insumos.', // 1057422-27-LE26: 13 proveedores
  'Se debe ofertar a todos los ítems para postular a una línea?', // 1057780-6-LP26: pregunta sin «¿»
  'En la licitación anterior se adjudicó la compra, declarándose desierta la Línea N° 2 del referido procedimiento.', // 1346279-6-LE26
  'La modalidad de la presente licitación es mediante "adjudicación simple".', // 1057858-3-LP26: adjudicada a 4 proveedores
  'El precio ofertado deberá considerar todos los materiales, accesorios, mano de obra y traslado.', // 703036-19-LP26
  'El adjudicatario deberá incluir todos los elementos, accesorios e insumos necesarios para la puesta en marcha.', // 1057900-2-LE26
  'Presentar una declaración jurada de requisitos para ofertar, generada completamente en línea a través de www.mercadopublico.cl.',
  '¿La adjudicación será por línea de producto o por el total?', // 2426-21-LP26: es una pregunta del foro
  'Se aplicará una multa del 0,4% del valor adjudicado por ítem, por día hábil de retraso.', // 4777-30-LP26
  'Adjudicación simple o por línea: En el caso de las Licitaciones simples, los oferentes ofertarán todo. En consecuencia, la Entidad Licitante, adjudicará a un solo proveedor.', // 2981-123-LE26
]));

test('negar no es afirmar, y completar cada línea no es ofertar todas', () => {
  assert.equal(lee('El oferente no podrá presentar oferta por una o más líneas por separado.'), 'NO_CLARO');
  assert.equal(lee('La adjudicación será por línea. Las empresas que no oferten la totalidad de productos correspondientes a la línea a ofertar serán inadmisibles.'), 'POR_LINEAS'); // 2446-336-LE26
  assert.equal(lee('La adjudicación será por línea. No se aceptarán ofertas parciales.'), 'POR_LINEAS');
});

test('1 línea en Mercado Público es global, salvo que las bases muestren varias', () => {
  assert.equal(lee('Se adjudicará a un solo oferente por línea de producto.', 1), 'GLOBAL'); // 1057891-31-LE26
  assert.equal(lee('Cada oferente podrá presentar oferta respecto de una o ambas líneas.', 1), 'POR_LINEAS'); // 2793-182-LE26
  // 1057509-345-LE26: 1 línea en Mercado Público, 3 en las bases, adjudicada a 2 proveedores.
  const ev = (tipo: ica.TipoEvidencia, frase: string, origen: 'modelo' | 'detector') => ({ tipo, origen, cita: { frase, verificada: true, semantica: 'SI' } });
  for (const m of [ica, cv]) assert.equal(m.decidirAdjudicacion(m.marcarEvidenciasQueCuentan([
    ev('ADJUDICA_POR_LINEA', 'Se adjudicará a un solo proveedor por línea', 'modelo'), ev('PRESUPUESTO_POR_LINEA', 'MONTO TOTAL REFERENCIAL LÍNEA N°1 $17.835.482', 'detector')]), 1).resultado, 'POR_LINEAS');
});

test('la frase leída por el código cuenta aunque la IA dude, y guarda su cita', () => {
  const [e] = frasesDeAdjudicacion([{ nombre: 'Bases.pdf', texto: 'Se puede postular a una o ambas líneas.' }]);
  assert.equal(e.cita.documento, 'Bases.pdf'); assert.match(e.cita.frase!, /una o ambas líneas/);
  for (const m of [ica, cv]) assert.equal(m.marcarEvidenciasQueCuentan([{ ...e, cita: { ...e.cita, semantica: 'NO' } }])[0].cuenta, true);
});
