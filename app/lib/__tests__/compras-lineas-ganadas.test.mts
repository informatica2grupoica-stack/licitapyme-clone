import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidirLineasGanadas, actaEnNumeracionDelCosteo } from '../compras-lineas-ganadas-core';

const fila = (linea: number | null, venta: number) => ({ linea, venta });
const nuestra = (c: number, monto: number) => ({ correlativo: c, esNuestra: true, rutProveedor: '76.902.659-2', cantidad: 1, montoUnitario: monto });
const ajena = (c: number) => ({ correlativo: c, esNuestra: false, rutProveedor: '85.067.500-7', cantidad: 1, montoUnitario: 1 });

test('609: se ganó solo la línea 4 de 4; venta = OC y las otras tres salen', () => {
  const d = decidirLineasGanadas({
    filas: [fila(1, 32558400), fila(2, 73324355), fila(3, 13575894), fila(4, 25749900)],
    acta: [ajena(1), ajena(2), ajena(3), nuestra(4, 25749900)], ocNeto: 25749900, manual: null,
  });
  assert.equal(d.modo, 'acta');
  assert.deepEqual(d.excluir, [1, 2, 3]);
  assert.equal(d.venta, 25749900);
  assert.equal(d.fuenteVenta, 'oc');
  assert.deepEqual(d.avisos, []);
});

test('1385: diferencia de redondeo (0,05 %) igual cuadra', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 51609659), fila(5, 36413835)], acta: [ajena(1), nuestra(5, 36395628)], ocNeto: 36398961, manual: null });
  assert.equal(d.modo, 'acta');
  assert.deepEqual(d.excluir, [1]);
});

test('1382: el acta numera distinto que el costeo, pero la venta ya es la OC → no se descarta nada', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 24954390)], acta: [nuestra(3, 24954390), ajena(1)], ocNeto: 24954390, manual: null });
  assert.equal(d.modo, 'completo');
  assert.deepEqual(d.excluir, []);
  assert.equal(d.venta, 24954390);
});

test('457: el acta no marca ninguna nuestra y el costeo cuadra con la OC → no se descarta nada', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 10000000), fila(2, 14800411)], acta: [ajena(1), ajena(2)], ocNeto: 24800411, manual: null });
  assert.equal(d.modo, 'completo');
  assert.deepEqual(d.excluir, []);
});

test('acta y OC no coinciden y el costeo no se reconoce → se pregunta y no se descarta ninguna línea', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 17880374), fila(2, 4232546)], acta: [nuestra(1, 25000000), ajena(2)], ocNeto: 26000000, manual: null });
  assert.equal(d.modo, 'revisar');
  assert.deepEqual(d.excluir, []);
  assert.equal(d.venta, 26000000);
  assert.match(d.avisos[0], /qué líneas ganamos/);
});

test('245: sin OC y sin líneas nuestras en el acta → se pregunta y la venta queda la del costeo', () => {
  const d = decidirLineasGanadas({ filas: [fila(6, 100), fila(8, 200000)], acta: [ajena(6), ajena(8)], ocNeto: null, manual: null });
  assert.equal(d.modo, 'revisar');
  assert.equal(d.venta, null);
});

const prod = (linea: number, venta: number, cantidad: number, detalle: string) => ({ linea, venta, cantidad, detalle });
const enActa = (c: number, mia: boolean, cantidad: number, unit: number, descripcion: string) => ({ ...(mia ? nuestra(c, unit) : ajena(c)), cantidad, montoUnitario: unit, descripcion });

test('138 real: los precios del costeo no cuadran, pero las líneas se reconocen por cantidad y descripción', () => {
  const d = decidirLineasGanadas({
    filas: [prod(1, 17767000, 1000, 'Cielo Falso CF-100 PVC GYP-C Lavable'), prod(2, 1535520, 12, 'Pintura Exterior EAA RL HIDROFACH SATIN'),
      prod(9, 93824, 8, 'Agarras mineral 5 lt., dale vida a los proyectos de pintura')],
    acta: [enActa(1, true, 1000, 20565, 'CIELO FALSO CF-100 PVC GYP-C SEGÚN BASES TÉCNICAS ADJUNTAS'), enActa(2, false, 12, 83790, 'PINTURA EXTERIOR SEGÚN BASES TÉCNICAS ADJUNTAS.'),
      enActa(9, true, 8, 13575, 'AGUARRAS MINERAL SEGÚN BASES TÉCNICAS ADJUNTAS.')],
    ocNeto: 20673600, manual: null,
  });
  assert.equal(d.modo, 'acta');
  assert.deepEqual(d.ganadas, [1, 9]);
  assert.equal(d.venta, 20673600);
});

test('1382 real: el costeo la llama línea 1 y en el acta es la 3 (ganada)', () => {
  const d = decidirLineasGanadas({
    filas: [prod(1, 24954390, 30, 'Gafas de Realidad virtual 512GB 4K + Complementos gafas')],
    acta: [enActa(1, false, 2, 8234444, 'Equipo Soldadura MIG, incluye accesorios'), enActa(3, true, 30, 831813, 'Gafas de Realidad virtual 512GB 4K + Complementos gafas')],
    ocNeto: null, manual: null,
  });
  assert.deepEqual([d.modo, d.excluir.length, d.opciones[0].segunActa, d.opciones[0].lineaActa], ['completo', 0, 'nuestra', 3]);
});

test('245 real: todas las líneas reconocidas y ninguna nuestra → no se descarta todo, se avisa', () => {
  const d = decidirLineasGanadas({
    filas: [prod(6, 2924336, 1, 'Telurómetro o Medidor de mallas de tierra'), prod(8, 30220924, 1, 'Equipo análisis de Vibraciones')],
    acta: [enActa(6, false, 1, 1680000, 'Telurómetro o Medidor de mallas de tierra, de acuerdo con especificaciones'), enActa(8, false, 1, 36537878, 'Equipo análisis de Vibraciones de acuerdo con especificaciones')],
    ocNeto: null, manual: null,
  });
  assert.deepEqual([d.modo, d.excluir.length], ['ninguna', 0]);
});

test('acta y OC coinciden en el total y la numeración está completa: automático aunque el costeo tenga otros precios y varias filas', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 100000), fila(1, 50000), fila(2, 300000), fila(3, 70000)], acta: [nuestra(1, 220000), ajena(2), ajena(3)], ocNeto: 220000, manual: null });
  assert.deepEqual([d.modo, d.ganadas, d.excluir], ['acta', [1], [2, 3]]);
});

test('1382: el acta pasa a la numeración del costeo, así el producto ganado no queda «No adjudicada»', () => {
  const acta = [enActa(1, false, 2, 8234444, 'Equipo Soldadura MIG'), enActa(2, false, 2, 6216792, 'Analizador de Energía'), enActa(3, true, 30, 831813, 'Gafas de Realidad virtual 512GB 4K')];
  const d = decidirLineasGanadas({ filas: [prod(1, 24954390, 30, 'Gafas de Realidad virtual 512GB 4K + Complementos')], acta, ocNeto: 24954390, manual: null });
  const r = actaEnNumeracionDelCosteo(acta, d);
  assert.deepEqual(r.map(l => [l.correlativo, l.esNuestra]), [[1, true], [2, false]]);
});

test('la respuesta de una persona manda sobre el acta', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 100000), fila(2, 200000)], acta: [nuestra(2, 200000), ajena(1)], ocNeto: null, manual: [1] });
  assert.equal(d.modo, 'manual');
  assert.deepEqual(d.excluir, [2]);
});

test('OC parcial: es menor que lo adjudicado → no se usa como venta total', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 600000), fila(2, 400000), fila(3, 500000)], acta: [nuestra(1, 600000), nuestra(2, 400000), ajena(3)], ocNeto: 300000, manual: null });
  assert.equal(d.modo, 'acta');
  assert.deepEqual(d.excluir, [3]);
  assert.equal(d.venta, null);
  assert.match(d.avisos[0], /solo una parte/);
});

test('sin acta ni OC (todavía no adjudicada): todo queda como estaba', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 100), fila(2, 200)], acta: [], ocNeto: null, manual: null });
  assert.deepEqual([d.modo, d.venta, d.excluir.length], ['completo', null, 0]);
});

test('las filas sin número de línea nunca se descartan', () => {
  const d = decidirLineasGanadas({ filas: [fila(1, 500000), fila(2, 300000), fila(null, 10000)], acta: [nuestra(2, 310000), ajena(1)], ocNeto: 310000, manual: null });
  assert.equal(d.modo, 'acta');
  assert.deepEqual(d.excluir, [1]);
});
