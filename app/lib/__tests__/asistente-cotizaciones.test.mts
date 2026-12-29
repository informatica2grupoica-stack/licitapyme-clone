import test from 'node:test';
import assert from 'node:assert/strict';
import { costosCruzados, fichasRevisadas, fraseDeGrupos, grupoDelItem, avisosDePrecio, marcadaAlPartir, pasoCotizar, type Cotizar, type OpcionCosto, pasoConCotizaciones, resumenPorGrupos, resumenAlTerminar, type CotizacionPaso, type ItemPaso } from '../asistente-licitacion-core';
import { conPrecioDeCotizacion, conPreciosDeCotizaciones, type EstadoCosteoEditor } from '../costeo-editor-fusion';
import type { PasoNegocio } from '../negocio-siguiente-paso';
import { plazoDeCotizacion, plazoExcedido } from '../auditor-opciones-core';
import { lineasDelCosteo } from '../auditor-compras-core';

const c = (proveedor: string, x: Partial<CotizacionPaso> = {}): CotizacionPaso => ({ id: 1, proveedor, neto: 100, ficha: true, elegida: false, total: 10, noCumple: 0, falta: 0, margen: 25, alCosteo: null, ...x });
const item = (...cotizaciones: CotizacionPaso[]): ItemPaso[] => [{ filaId: 'a', item: 1, producto: 'Módulo', costeo: 100, cotizaciones }];
const paso = { titulo: 'Elige', detalle: 'x', destino: 'auditor' as const, boton: 'Ver cotizaciones' };

test('no recomienda a secas una que no está lista', () => {
  const p = pasoConCotizaciones(paso, item(c('Dos', { noCumple: 2 }), c('Uno', { falta: 17 })));
  assert.match(p.titulo, /^Ninguna/);
  assert.match(p.detalle, /Uno: faltan 17 datos/);
  assert.match(pasoConCotizaciones(paso, item(c('Uno', { falta: 1, elegida: true }))).titulo, /no está lista/);
});

test('con una que cumple, deja elegir; elegida con otro precio, pide llevarlo al costeo', () => {
  assert.equal(pasoConCotizaciones(paso, item(c('Dos', { noCumple: 2 }), c('Uno'))).titulo, 'Elige');
  assert.match(pasoConCotizaciones(paso, item(c('Uno', { elegida: true, alCosteo: { venta: 127, margen: 21, pasaPresupuesto: false } }))).titulo, /costeo/);
  assert.equal(pasoConCotizaciones(paso, item(c('Uno', { elegida: true }))).titulo, 'Elige');
});

test('elegida y lista: dice cuál mandar a aprobar', () => {
  const p = pasoConCotizaciones({ ...paso, boton: 'Enviar a aprobar' }, item(c('Uno', { elegida: true, margen: 21.3 }), c('Dos')));
  assert.equal(p.titulo, 'Manda a aprobar la de Uno');
  assert.match(p.detalle, /21,3 %/);
});

test('al terminar dice precio, ficha y veredicto de cada una', () => {
  const t = resumenAlTerminar(paso, item(c('Uno', { neto: 6900000 }), c('Dos', { ficha: false })));
  assert.match(t, /Uno\*\*: \$6\.900\.000 neto, cumple todo/);
  assert.match(t, /Dos\*\*: \$100 neto, sin ficha técnica/);
});

test('el precio neto de la cotización llega al costeo sin perder pesos y sin tocar lo demás', () => {
  const fila = (id: string, link1 = '') => ({ id, item: 1, lineaReal: 1, detalle: id, unidad: 'UN', skuProveedor: '', cantidad: 1, valorConIva: 5390000, costoRealUnitario: null, link1, link2: '', link3: '' });
  const estado: EstadoCosteoEditor = { modalidad: 'suma_alzada', margenVenta: 27, grupos: [{ nombre: 'Costeo', linea: null, ofertamos: true, filas: [fila('a', 'https://tienda.cl/x'), fila('b')] }] };
  for (const neto of [6900000, 6900001, 333333, 7]) {
    const n = conPrecioDeCotizacion(estado, 'a', neto, 'Cotización de Uno')!;
    assert.equal(lineasDelCosteo(n)[0].costoRegistradoNeto, neto);
    assert.deepEqual([n.grupos[0].filas[0].link1, n.grupos[0].filas[0].link2], ['https://tienda.cl/x', 'Cotización de Uno']);
    assert.deepEqual(n.grupos[0].filas[1], estado.grupos[0].filas[1]);
    // Otra vez, con otro proveedor: reemplaza su propio respaldo, no ocupa otro espacio.
    assert.equal(conPrecioDeCotizacion(n, 'a', 5, 'Cotización de Dos')!.grupos[0].filas[0].link2, 'Cotización de Dos');
  }
  assert.equal(estado.grupos[0].filas[0].valorConIva, 5390000);
  assert.equal(conPrecioDeCotizacion(estado, 'zz', 1, ''), null);
});

test('una cotización que pasa el plazo máximo no «cumple todo», aunque su ficha cumpla', () => {
  const q = (plazoTexto: string, plazoDias: number, tipoDias = 'no_declarado') => ({ plazoTexto, plazoDias, tipoDias });
  const max = { max: '5', unidad: 'días hábiles' };
  assert.equal(plazoExcedido(q('25 días hábiles', 25, 'habiles'), max), 'Entrega en 25 días hábiles y el máximo es 5 días hábiles');
  assert.equal(plazoExcedido(q('5 días hábiles', 5, 'habiles'), max), null);
  assert.equal(plazoExcedido(q('7 días corridos', 7, 'corridos'), max), null);
  assert.match(plazoExcedido(q('8 días corridos', 8, 'corridos'), max)!, /8 días corridos/);
  assert.match(plazoExcedido(q('5 días hábiles', 5, 'habiles'), { max: '5', unidad: 'días corridos' })!, /5 días corridos/);
  assert.equal(plazoExcedido(q('7 días', 7), max), null);                       // no dice cuáles: podría alcanzar
  assert.match(plazoExcedido(q('7 días', 7), { max: '5 días' })!, /máximo es 5/);
  for (const m of [null, {}, { max: 'según oferta', unidad: 'días' }]) assert.equal(plazoExcedido(q('25 días', 25), m), null);
  const plazo = 'Entrega en 25 días hábiles y el máximo es 5 días hábiles';
  const p = pasoConCotizaciones(paso, item(c('Dos', { neto: 50, plazo }), c('Uno', { falta: 3 })));
  assert.match(p.detalle, /más cerca es Uno/);
  assert.match(resumenAlTerminar(paso, item(c('Dos', { plazo }))), /Dos.*no cumple el plazo \(entrega en 25/);
});

test('plazos en horas, semanas o meses se entienden igual que en días', () => {
  const p = (t: string, tipo?: string) => plazoDeCotizacion(t, tipo).plazoDias;
  assert.deepEqual(['24 a 48 horas', '48-72 horas', '24-48 HRS.', 'Despacho en Santiago en 24 a 48 horas hábiles', '3 SEMANAS', 'de 4 a 6 semanas', '2 meses', '30 days after full payment'].map(t => p(t)), [2, 3, 2, 2, 21, 42, 60, 30]);
  assert.deepEqual(['Entrega Inmediata', 'Llega Mañana a Santiago', 'Llega hoy (envío a domicilio)'].map(t => p(t)), [1, 1, 1]);
  assert.deepEqual(['sujeto a disponibilidad de stock', '28-09-2026', 'Hecho a pedido', '1 unidad', 'RETIRO EN BODEGA', ''].map(t => p(t)), [null, null, null, null, null, null]);
  assert.equal(p('48 hrs para pedidos antes de las 13:00; 3 días hábiles para el resto'), 3, 'lo escrito en días manda');
  const pasa = (t: string, max: object, tipo?: string) => plazoExcedido({ plazoTexto: t, ...plazoDeCotizacion(t, tipo) }, max);
  assert.match(pasa('3 semanas', { max: '5', unidad: 'días hábiles' })!, /21 días corridos y el máximo es 5 días hábiles/);
  assert.equal(pasa('3 semanas', { max: '15', unidad: 'días hábiles' }), null, '21 corridos alcanzan en 15 hábiles');
  assert.equal(pasa('24 a 48 horas', { max: '5', unidad: 'días hábiles' }), null);
  assert.match(pasa('5 días hábiles', { max: '48 horas', unidad: 'horas hábiles' }, 'habiles')!, /máximo es 2/);
});

test('máximo distinto por línea: solo avisa si pasa el más largo; un tramo de puntaje no es un tope', () => {
  const q = (n: number) => ({ plazoTexto: `${n} días corridos`, plazoDias: n, tipoDias: 'corridos' });
  const porLinea = { max: '15 días corridos (Línea N°1), 30 días corridos (Línea N°2)', unidad: 'días corridos' };
  assert.equal(plazoExcedido(q(20), porLinea), null);
  assert.match(plazoExcedido(q(40), porLinea)!, /máximo es 30/);
  for (const m of [{ max: '10 o más', unidad: 'días hábiles' }, { max: 'Más de 25', unidad: 'días corridos' }, { max: '31 de diciembre de 2026', unidad: 'fecha límite' }]) assert.equal(plazoExcedido(q(90), m), null);
});

test('si la cotización no deja claro el plazo, no dice «cumple todo»: pide confirmarlo', () => {
  const p = pasoConCotizaciones({ ...paso, boton: 'Enviar a aprobar' }, item(c('Uno', { elegida: true, sinPlazo: true })));
  assert.match(p.titulo, /^Confirma el plazo de Uno/); assert.match(p.detalle, /no deja claro el plazo/);
  assert.match(resumenAlTerminar(paso, item(c('Uno', { sinPlazo: true }))), /cumple los requisitos, pero no deja claro/);
  assert.match(pasoConCotizaciones({ ...paso, boton: 'Enviar a aprobar' }, item(c('Uno', { elegida: true }))).titulo, /^Manda a aprobar/);
});

test('licitación grande: van todos los productos, agrupados por lo que les falta, y nada se corta en silencio', () => {
  const p = (n: number, cs: CotizacionPaso[], aprobacion: 'aprobados' | null = null) => ({ item: n, producto: `Producto ${n}`, aprobacion, cotizaciones: cs });
  const items = [p(1, [c('A')]), p(2, [c('B', { sinPlazo: true })]), p(3, [c('C', { falta: 2 }), c('D', { noCumple: 1 })]), p(4, []), p(5, [c('E')], 'aprobados'), p(6, [c('F', { total: null })]), p(7, [c('G', { plazo: 'Entrega en 25 días y el máximo es 20' })])];
  assert.deepEqual(items.map(grupoDelItem), ['listos', 'confirmar_plazo', 'faltan_datos', 'sin_cotizacion', 'aprobados', 'sin_comparar', 'no_cumplen']);
  assert.match(fraseDeGrupos(items), /^7 productos por aprobar. Cumplen todo: 1 · cumplen, falta confirmar el plazo: 1/);
  const grande = Array.from({ length: 237 }, (_, k) => p(k + 1, [c('Proveedor con nombre largo SpA', { falta: 3 })]));
  const r = resumenPorGrupos(grande);
  assert.equal(r.grupos.faltan_datos!.length, 237); assert.equal(r.productos_que_no_cupieron, undefined);
  const dos = resumenPorGrupos([1, 2].map(linea => ({ ...p(1, [c('A', { sinPlazo: true })]), linea }))).proveedores_que_no_dicen_el_plazo;
  assert.deepEqual(dos, { proveedores: 1, productos: 2, detalle: [{ proveedor: 'A', cuantos_productos: 2, items: 'línea 1 ítem 1, línea 2 ítem 1' }] });
  const corto = resumenPorGrupos(grande, 1000);
  assert.equal(corto.grupos.faltan_datos!.length + corto.productos_que_no_cupieron!, 237);
});

test('varios precios de una vez: no pisa lo que ya tiene costo y dice lo que no está', () => {
  const fila = (id: string, valorConIva: number | null) => ({ id, item: 1, lineaReal: 1, detalle: id, unidad: 'UN', skuProveedor: '', cantidad: 2, valorConIva, costoRealUnitario: null, link1: '', link2: '', link3: '' });
  const estado: EstadoCosteoEditor = { modalidad: 'suma_alzada', margenVenta: 27, grupos: [{ nombre: 'Costeo', linea: null, ofertamos: true, filas: [fila('a', null), fila('b', 1190), fila('c', null)] }] };
  const r = conPreciosDeCotizaciones(estado, [{ filaId: 'a', neto: 333333, respaldo: 'Cotización de Uno' }, { filaId: 'b', neto: 5, respaldo: 'x' }, { filaId: 'c', neto: 700, respaldo: 'Cotización de Dos' }, { filaId: 'zz', neto: 5, respaldo: 'x' }]);
  assert.deepEqual([r.puestos, r.conCosto, r.noEstan], [['a', 'c'], ['b'], ['zz']]);
  assert.deepEqual(lineasDelCosteo(r.estado).map(l => l.costoRegistradoNeto), [333333, 1000, 700]);
  assert.equal(r.estado.grupos[0].filas[2].link1, 'Cotización de Dos');
  assert.equal(estado.grupos[0].filas[0].valorConIva, null);
});

test('parte marcada solo la única (o la elegida) sin avisos; con dos y ninguna elegida, pregunta', () => {
  const o = (id: number, x: Partial<OpcionCosto> = {}): OpcionCosto => ({ id, proveedor: 'P', neto: 100, elegida: false, avisos: [], ...x });
  const m = (...opciones: OpcionCosto[]) => marcadaAlPartir({ filaId: 'a', item: '1', producto: 'x', cantidad: 1, opciones });
  assert.equal(m(o(1)), 1);
  assert.equal(m(o(1, { avisos: [{ texto: 'Cotizado por caja', frena: true }] })), null);
  assert.equal(m(o(1, { avisos: [{ texto: 'Venció', frena: false }] })), 1);
  assert.equal(m(o(1), o(2)), null);
  assert.equal(m(o(1), o(2, { elegida: true })), 2);
  assert.equal(m(o(1), o(2, { neto: null })), null);
  assert.equal(m(o(1, { neto: null })), null);
});

test('solo frena lo que hace dudar del precio: ni flete ni datos del proveedor', () => {
  const a = (codigo: string, mensaje: string, nivel = 'amarillo') => ({ codigo, mensaje, nivel });
  const r = avisosDePrecio({ noCumple: 0, bloqueos: [a('V1', 'El respaldo no identifica marca'), a('V1', 'El respaldo es de otro producto (X)')], alertas: [
    a('V5', 'Costo que podría no estar en el costeo: despacho'), a('V6', 'Stock: 0', 'rojo'), a('V2', 'Cotizado por envase de 12'), a('V3', 'Se asumió con IVA', 'info'), a('V7', 'La cotización venció', 'rojo'), a('LECTURA', 'Documento leído parcialmente: membrete cortado')] });
  assert.deepEqual(r.map(x => [x.texto.slice(0, 22), x.frena]), [['El respaldo es de otro', true], ['Cotizado por envase de', true], ['Documento leído parcia', false], ['La cotización venció', false]]);
});

test('con la lista a la vista, el paso cuenta solo los que traen precio y conserva el camino a mano', () => {
  const op = (neto: number | null): OpcionCosto => ({ id: 1, proveedor: 'P', neto, elegida: false, avisos: [] });
  const c: Cotizar = { dudas: [], destinos: [], costos: [op(1), op(2), op(null)].map((o, k) => ({ filaId: String(k), item: String(k), producto: 'x', cantidad: 1, opciones: [o] })) };
  const p = pasoCotizar<Omit<PasoNegocio, 'n'>>({ titulo: 'Pasa 3', detalle: '', destino: 'costeo', boton: 'Abrir costeo' }, c);
  assert.match(p.titulo, /2 productos$/);
  assert.deepEqual([p.boton, p.otro?.destino], ['', 'costeo']);
});

test('costo de un producto que es el precio cotizado de otro (564953-95-LP26): se avisa, salvo que calce con lo suyo o sea el mismo producto', () => {
  const l = (filaId: string, producto: string, costo: number | null, neto: number | null, nombre = producto) => ({ filaId, item: filaId, producto, costo, cotizado: neto == null ? [] : [{ neto, nombre, proveedor: 'Dartel' }] });
  const [c, ...mas] = costosCruzados([l('1', 'Curvadora', 6299, 21990), l('2', 'Desguarnizador', null, 6299)]);
  assert.deepEqual([c.item, c.deItem, c.costo, c.proveedor, mas.length], ['1', '2', 6299, 'Dartel', 0]);
  assert.equal(costosCruzados([l('1', 'Curvadora', 6299, 6299), l('2', 'Desguarnizador', null, 6299)]).length, 0, 'calza con su propia cotización');
  assert.equal(costosCruzados([l('1', 'Guante de cabritilla', 1500, null), l('2', 'Guantes cabritilla', 1500, 1500)]).length, 0, 'el mismo producto en dos partes');
  assert.equal(costosCruzados([l('1', 'Curvadora', null, null), l('2', 'Desguarnizador', null, 6299)]).length, 0, 'sin costo no hay nada que mirar');
});

test('fichas revisadas: primero las que no cumplen, y dice cuántas no cupieron', () => {
  const f = (item: string, mala = false) => ({ item, producto: 'x', proveedor: 'p', ficha: 'f.pdf', resultado: '', ...(mala ? { no_cumple: ['120 mm'] } : {}) });
  const r = fichasRevisadas([f('1'), f('2', true), f('3')]);
  assert.deepEqual([r.total, r.no_cumplen, r.detalle[0].item, 'no_cupieron' in r], [3, 1, '2', false]);
  const corto = fichasRevisadas([f('1'), f('2', true), f('3')], 130);
  assert.deepEqual([corto.detalle.map(x => x.item), corto.no_cupieron], [['2'], 2]);
});
