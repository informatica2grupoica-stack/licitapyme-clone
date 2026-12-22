import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emparejarLineasOc, repartirLineasOc, ocDistintaDeObuma, cambiosExagerados } from '../compras-oc-lineas-core';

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
