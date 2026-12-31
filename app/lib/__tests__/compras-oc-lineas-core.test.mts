import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emparejarLineasOc, repartirLineasOc, ocDistintaDeObuma, cambiosExagerados, ubicarYaIncluidos, lineasParaTarjeta } from '../compras-oc-lineas-core';

const item = (descripcion: string, cantidad: number, precioUnitario: number, cod: string) => ({ descripcion, cantidad, precioUnitario, obumaProductoId: null, obumaCodigoComercial: cod });
const linea = (nombre: string, cantidad: number, precio: number, cod: string) => ({ nombre, cantidad, precio, productoId: '0', codigoComercial: cod });

test('296: con SKU compartido, la línea que queda va al producto de su nombre, no al primero de la lista', () => {
  const items = [item('LENTES TRANSPARENTES', 200, 990, '6026767207'), item('LENTES PROTECCIÓN UV', 200, 2853, '6026767207')];
  assert.deepEqual(emparejarLineasOc(items, [linea('LENTES PROTECCION UV', 200, 2853, '6026767207')]), [1]);
});

test('mismo nombre y código en dos tramos: manda la cantidad y el precio', () => {
  const items = [item('GUANTE', 100, 500, 'A'), item('GUANTE', 20, 650, 'A')];
  assert.deepEqual(emparejarLineasOc(items, [linea('GUANTE', 20, 650, 'A'), linea('GUANTE', 100, 500, 'A')]), [1, 0]);
});

test('renombrada en Obuma calza por código; sin calce es nueva', () => {
  const items = [item('GUANTE', 100, 500, 'A')];
  assert.deepEqual(emparejarLineasOc(items, [linea('GUANTE CABRITILLA', 90, 480, 'A'), linea('CASCO', 1, 10, 'B')]), [0, -1]);
});

// OC 4169 (727202-72-LP26): en Obuma juntaron 717 + 740 en una línea de 2 y borraron la de 740.
const it = (productoId: number, descripcion: string, cantidad: number, precioUnitario: number, cod: string) => ({ ...item(descripcion, cantidad, precioUnitario, cod), productoId, subtotal: cantidad * precioUnitario });
const li = (nombre: string, cantidad: number, precio: number, cod: string) => ({ ...linea(nombre, cantidad, precio, cod), productoId: `9${cod}`, subtotal: cantidad * precio });
const plano = (r: ReturnType<typeof repartirLineasOc>) => r.grupos.flatMap(g => g.items).map(i => [i.productoId ?? null, i.cantidad, i.subtotal, i.unidoA ?? null]);
const cantidadDe = new Map([[701, 1], [717, 1], [740, 1]]);
const lineas4169 = [li('BOMBA SS642', 2, 2829689, '68'), li('BOMBA SS 624', 1, 2646411, '58')];
const antes4169 = [it(701, 'Bomba SS 624', 1, 2646411, '58'), it(717, 'Bomba SS642', 2, 2829689, '68'), it(740, 'Bomba de impulsión 30HP', 1000, 2829689, '58')];
const esperado = [[717, 1, 2829689, null], [740, 1, 2829689, 717], [701, 1, 2646411, null]];

test('4169: dos productos juntados en una línea siguen los dos en la orden', () => {
  const r = repartirLineasOc(antes4169, lineas4169, 1, { cantidadDe });
  assert.deepEqual(plano(r), esperado);
  assert.equal(r.sinLinea.length, 0);
});

test('4169: también si el producto ya se había soltado, y volver a actualizar no cambia nada', () => {
  const r = repartirLineasOc(antes4169.slice(0, 2), lineas4169, 1, { cantidadDe, sueltos: [it(740, 'Bomba de impulsión 30HP', 1, 2829689, '58')] });
  assert.deepEqual(plano(r), esperado);
  assert.deepEqual(plano(repartirLineasOc(r.grupos.flatMap(g => g.items), lineas4169, 1, { cantidadDe })), esperado);
});

test('no se junta si el precio o la cantidad no calzan justo, ni si hay dos lecturas posibles', () => {
  const con = (cant: number, precio: number, extra: ReturnType<typeof it>[] = []) =>
    repartirLineasOc([it(717, 'A', 1, 500, 'A'), it(740, 'B', 1, 500, 'B'), ...extra], [li('A', cant, precio, 'A')], 1, { cantidadDe: new Map([[717, 1], [740, 1], [741, 1]]) });
  assert.deepEqual(plano(con(3, 500)), [[717, 3, 1500, null]]);
  assert.deepEqual(plano(con(2, 480)), [[717, 2, 960, null]]);
  assert.deepEqual(plano(con(2, 500, [it(741, 'C', 1, 500, 'C')])), [[717, 2, 1000, null]]);
  assert.deepEqual(plano(con(3, 500, [it(741, 'C', 1, 500, 'C')])), [[717, 1, 500, null], [740, 1, 500, 717], [741, 1, 500, 717]]);
});

test('4187: de tres productos idénticos entran los que trae la línea y queda fuera solo el que falta', () => {
  const roto = (id: number, cod = '63') => ({ ...it(id, 'Rotomartillo', 1, 42008.33, cod), obumaProductoId: `9${cod}` });
  const cantidades = new Map([[708, 1], [823, 1], [1152, 1]]);
  const con = (cant: number, antes: ReturnType<typeof roto>[], sueltos: ReturnType<typeof roto>[]) => repartirLineasOc(antes, [li('ROTOMARTILLO', cant, 42008, '63')], 1, { cantidadDe: cantidades, sueltos });
  const dos = con(2, [{ ...roto(708), cantidad: 2 }], [roto(823), roto(1152)]);
  assert.deepEqual(plano(dos), [[708, 1, 42008, null], [823, 1, 42008, 708]]);
  const guardados = dos.grupos.flatMap(g => g.items) as ReturnType<typeof roto>[];
  assert.deepEqual(plano(con(2, guardados, [roto(1152)])), plano(dos));   // volver a actualizar no cambia nada
  assert.deepEqual(plano(con(3, guardados, [roto(1152)])), [[708, 1, 42008, null], [823, 1, 42008, 708], [1152, 1, 42008, 708]]);   // la línea sube después
  assert.deepEqual(plano(con(2, [{ ...roto(708), cantidad: 2 }], [roto(823, '70'), roto(1152)])), [[708, 2, 84016, null]]);   // no son idénticos: no se adivina
});

test('4187: en la tarjeta, cantidad, precio y subtotal salen de la misma línea, y el total es el de la orden', () => {
  const copia = (descripcion: string, cantidad: number, precio: number, cod: string) => ({ descripcion, cantidad, precio, subtotal: cantidad * precio, productoId: `9${cod}`, codigoComercial: cod });
  const guardado = (id: number, cod: string, cantidad: number, precio: number, unidoA?: number) => ({ ...it(id, `P${id}`, cantidad, precio, cod), obumaProductoId: `9${cod}`, unidoA });
  const prod = (productoId: number, cod: string) => ({ productoId, obumaProductoId: `9${cod}`, obumaCodigoComercial: cod });
  const lineas = [copia('SIERRA', 2, 54613, '60262'), copia('ROTOMARTILLO', 2, 42008, '60263'), copia('SIERRA INALÁMBRICA', 1, 115084, '60379'), copia('SIERRA 150', 1, 54613, '60294')];
  const guardados = [guardado(707, '60262', 1, 54613), guardado(1153, '60262', 1, 54613, 707), guardado(708, '60263', 2, 42008), guardado(730, '60379', 1, 115084), guardado(824, '60294', 1, 54613)];
  // El 1153 tiene en Licitank el SKU 60294, pero en la orden va en la línea 60262. El 730 se eligió con otro proveedor: no está en la tarjeta.
  const { enOrden, sueltas } = lineasParaTarjeta([prod(707, '60262'), prod(708, '60263'), prod(824, '60294'), prod(1153, '60294')], guardados, lineas);
  assert.deepEqual([...enOrden].map(([id, l]) => [id, l.cantidad, l.precio, l.subtotal, l.codigoComercial]),
    [[707, 1, 54613, 54613, '60262'], [708, 2, 42008, 84016, '60263'], [824, 1, 54613, 54613, '60294'], [1153, 1, 54613, 54613, '60262']]);
  assert.deepEqual(sueltas.map(s => [s.productoId, s.linea.subtotal]), [[730, 115084]]);
  assert.equal([...enOrden.values()].reduce((s, l) => s + l.subtotal, 0) + sueltas[0].linea.subtotal!, lineas.reduce((s, l) => s + l.subtotal, 0));
});

test('una línea borrada de verdad sale de la orden; si la línea junta baja, el agregado se suelta', () => {
  const r = repartirLineasOc(antes4169, [li('BOMBA SS642', 1, 2829689, '68')], 1, { cantidadDe });
  assert.deepEqual(plano(r), [[717, 1, 2829689, null]]);
  assert.deepEqual(r.sinLinea.map(i => i.productoId), [701, 740]);
  const juntos = [it(717, 'Bomba SS642', 1, 100, '68'), { ...it(740, 'B', 1, 100, '68'), unidoA: 717 }];
  const baja = repartirLineasOc(juntos, [li('BOMBA SS642', 1, 100, '68')]);
  assert.deepEqual(plano(baja), [[717, 1, 100, null]]);
  assert.deepEqual(baja.soltados.map(i => i.productoId), [740]);
});

test('OC distinta de Obuma: total o unidades; juntar dos productos o el combustible en dos líneas no cuenta', () => {
  const obuma = { lineas: [{ nombre: 'BOMBA', cantidad: 2, precio: 100 }], total: 238 };
  const g = (items: ReturnType<typeof it>[], total = 238) => ({ items, total, conFlete: false });
  assert.equal(ocDistintaDeObuma(g([it(1, 'a', 1, 100, 'A'), it(2, 'b', 1, 100, 'A')]), obuma), false);
  assert.equal(ocDistintaDeObuma(g([it(1, 'a', 1000, 100, 'A')], 119000), obuma), true);
  assert.equal(ocDistintaDeObuma(g([it(1, 'a', 1, 200, 'A')]), obuma), true);
  assert.equal(ocDistintaDeObuma(g([it(1, 'a', 1, 200, 'A')]), { ...obuma, lineas: [...obuma.lineas, { nombre: 'impuesto especifico', cantidad: 1, precio: 0 }] }), false);
});

test('avisa cantidades y montos exagerados, no un cambio normal', () => {
  assert.equal(cambiosExagerados([{ nombre: 'BOMBA', cantidadAntes: 1, cantidad: 1000 }], 100, 100000).length, 2);
  assert.deepEqual(cambiosExagerados([{ nombre: 'BOMBA', cantidadAntes: 1, cantidad: 2 }], 100, 200), []);
});

// OC 4138 (1191688-50-LE26, negocio 296): el calzado se emitió con el SKU de la careta y en Obuma le cambiaron el producto a la línea.
const calzado = it(265, 'CALZADO DE SEGURIDAD', 150, 46490, '6026767216');
const linea4138 = [li('CALZADO DE SEGURIDAD VARIOS', 150, 46490, '60264231414')];
const conId = (i: ReturnType<typeof it>, id = `9${i.obumaCodigoComercial}`) => ({ ...i, obumaProductoId: id });

test('4138: si en Obuma cambian el producto de la línea, sigue siendo del mismo producto y toma el SKU nuevo', () => {
  const r = repartirLineasOc([conId(calzado)], linea4138, 1, { cantidadDe: new Map([[265, 150]]) });
  assert.deepEqual(plano(r), [[265, 150, 6973500, null]]);
  assert.equal(r.grupos[0].items[0].obumaCodigoComercial, '60264231414');
  assert.deepEqual(r.skuCambiados, [{ productoId: 265, antes: '6026767216', obumaProductoId: '960264231414', codigoComercial: '60264231414' }]);
  assert.equal(r.sinLinea.length, 0);
});

test('4138: también si el producto ya se había soltado, y volver a actualizar no cambia nada', () => {
  const guardado = { descripcion: 'CALZADO DE SEGURIDAD VARIOS', cantidad: 150, precioUnitario: 46490, subtotal: 6973500, obumaProductoId: '960264231414', obumaCodigoComercial: '60264231414' };
  const r = repartirLineasOc([guardado], linea4138, 1, { cantidadDe: new Map([[265, 150]]), sueltos: [conId(calzado)] });
  assert.deepEqual(plano(r), [[265, 150, 6973500, null]]);
  assert.equal(r.skuCambiados.length, 1);
  const otra = repartirLineasOc(r.grupos.flatMap(g => g.items), linea4138, 1, { cantidadDe: new Map([[265, 150]]) });
  assert.deepEqual(otra.grupos, [{ nueva: false, items: r.grupos[0].items }]);
  assert.equal(otra.skuCambiados.length, 0);
});

test('4138: con otra cantidad u otro precio, o dos líneas para un producto, no se adivina', () => {
  const con = (lineas: ReturnType<typeof li>[]) => repartirLineasOc([conId(calzado)], lineas, 1, { cantidadDe: new Map([[265, 150]]) });
  for (const lineas of [[li('OTRO', 100, 46490, 'Z')], [li('OTRO', 150, 40000, 'Z')], [li('OTRO', 150, 46490, 'Z'), li('OTRO MAS', 150, 46490, 'Y')]]) {
    const r = con(lineas);
    assert.deepEqual(r.sinLinea.map(i => i.productoId), [265]);
    assert.ok(r.grupos.every(g => g.nueva));
    assert.equal(r.skuCambiados.length, 0);
  }
});

test('4170: seis pozómetros de 1 en una línea nueva de 6 siguen los seis en la orden, sin cambiar sus SKU', () => {
  const ids = [743, 714, 765];
  const sueltos = ids.map(id => conId(it(id, 'Pozómetro', 1, 536975, id === 714 ? '211' : '209')));
  const r = repartirLineasOc([], [li('POZÓMETRO 100M', 3, 536975, '211')], 1, { cantidadDe: new Map(ids.map(id => [id, 1])), sueltos });
  assert.deepEqual(plano(r), [[714, 1, 536975, null], [743, 1, 536975, 714], [765, 1, 536975, 714]]);
  assert.equal(r.skuCambiados.length, 0);
});

test('OC distinta de Obuma: también si solo cambió el producto de una línea', () => {
  const g = { items: [conId(calzado)], total: 8298465, conFlete: false };
  const con = (productoId: string) => ({ lineas: [{ nombre: 'X', cantidad: 150, precio: 46490, productoId }], total: 8298465 });
  assert.equal(ocDistintaDeObuma(g, con('96026767216')), false);
  assert.equal(ocDistintaDeObuma(g, con('960264231414')), true);
});

test('«Eliminar» 4169: los pendientes van a la línea que trae unidades de más, y la suma de la OC no cambia', () => {
  const items = [{ ...item('BOMBA SS642', 2, 2829689, 'A'), productoId: 717, subtotal: 5659378 }, { ...item('BOMBA F14', 4, 887040, 'B'), productoId: 722, subtotal: 3548160 }];
  const r = ubicarYaIncluidos(items, [{ productoId: 740, descripcion: 'x', cantidad: 1, precioUnitario: 2829689 }, { productoId: 753, descripcion: 'y', cantidad: 2, precioUnitario: 887040 }], new Map([[717, 1], [722, 2]]));
  assert.deepEqual(r.incluidos.map(i => [i.productoId, i.unidoA, i.cantidad, i.cantidadLinea]), [[740, 717, 1, 2], [753, 722, 2, 4]]);
  assert.deepEqual(r.sinCalce, []);
  assert.equal(r.items.reduce((s, i) => s + i.subtotal!, 0), 5659378 + 3548160);
  assert.deepEqual(r.items.map(i => i.cantidad), [1, 2, 1, 2]);
  assert.equal(items[0].cantidad, 2, 'no cambia lo que recibe');
});

test('«Eliminar» 4167: 3 rollos de 100 m van en los 300 m que le sobran a la línea', () => {
  const items = [{ ...item('TUBO 75MM', 600, 2358.06, 'A'), productoId: 706, subtotal: 1414836 }, { ...item('TUBO 63MM', 100, 1671.25, 'B'), productoId: 728, subtotal: 167125 }];
  const r = ubicarYaIncluidos(items, [{ productoId: 757, descripcion: 'rollos', cantidad: 3, precioUnitario: 2350.59 }], new Map([[706, 300], [728, 100]]));
  assert.deepEqual(r.incluidos.map(i => [i.unidoA, i.cantidad, i.cantidadLinea]), [[706, 300, 600]]);
});

test('«Eliminar»: sin unidades de más, o ya usadas por otro pendiente, el producto no se puede sacar', () => {
  const items = [{ ...item('BOMBA', 2, 1000, 'A'), productoId: 1, subtotal: 2000 }];
  const p = (productoId: number) => ({ productoId, descripcion: `p${productoId}`, cantidad: 1, precioUnitario: 1000 });
  assert.deepEqual(ubicarYaIncluidos(items, [p(2)], new Map([[1, 2]])).sinCalce.map(s => s.productoId), [2]);
  assert.deepEqual(ubicarYaIncluidos(items, [p(2), p(3)], new Map([[1, 1]])).sinCalce.map(s => s.productoId), [3]);
});
