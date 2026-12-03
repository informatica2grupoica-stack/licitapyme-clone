import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarVinculos, precioPonderado, vinculosVigentes, lineasOcPorVinculos, cantidadSegunDocumento, numerosDeCotizacion, textoDescuento } from '../compras-vinculos-core';

// 1191688-50-LE26: 150 botines, 145 a $46.490 y 5 (talla 45) a $50.988.
const botines = [
  { texto: 'Botín talla 40', cantidad: 100, precioUnitario: 46490 },
  { texto: 'Botín talla 41', cantidad: 45, precioUnitario: 46490 },
  { texto: 'Botín talla 45', cantidad: 5, precioUnitario: 50988 },
];

test('precio ponderado y vigencia', () => {
  assert.equal(precioPonderado(botines), 46639.93);
  assert.equal(vinculosVigentes(botines, 46639.93).length, 3);
  assert.deepEqual(vinculosVigentes(botines, 46490), []);   // alguien cambió el precio: las líneas se ignoran
});

test('la OC sale con una línea por precio', () => {
  const r = lineasOcPorVinculos(150, botines, [], null);
  assert.deepEqual(r, { lineas: [{ cantidad: 145, precioUnitario: 46490, tramo: null }, { cantidad: 5, precioUnitario: 50988, tramo: 'Botín talla 45' }] });
});

test('los adicionales y el descuento sobre el total van en cada precio', () => {
  const r = lineasOcPorVinculos(150, botines, [{ concepto: 'Despacho del proveedor', cantidad: 1, precioUnitario: 100 }], 10) as { lineas: Array<{ precioUnitario: number }> };
  assert.deepEqual(r.lineas.map(l => l.precioUnitario), [41941, 45989.2]);
});

test('mismo precio en todas: una sola línea; cantidad que no calza: falta', () => {
  assert.equal(lineasOcPorVinculos(145, botines.slice(0, 2), [], null), null);
  assert.match((lineasOcPorVinculos(150, botines.slice(0, 2), [], null) as { falta: string }).falta, /suman 145 y se compran 150/);
});

test('validación: cubrir menos se permite, pasarse no', () => {
  assert.equal(validarVinculos(botines.slice(0, 1), 150).length, 1);
  assert.throws(() => validarVinculos(botines, 140), /se piden 140/);
  assert.throws(() => validarVinculos([{ texto: 'x', cantidad: 0, precioUnitario: 1 }], 10), /cantidad/);
  assert.throws(() => validarVinculos([{ texto: '', cantidad: 1, precioUnitario: 1 }], 10), /nombre/);
});

test('cantidad según el documento', () => {
  assert.equal(cantidadSegunDocumento([{ productoId: 1, tipo: 'producto', cotizado: 100 }, { productoId: 1, tipo: 'adicional', cotizado: 7 }], 1), 100);
  assert.equal(cantidadSegunDocumento([{ productoId: 1, tipo: 'producto', cotizado: null }], 1), null);
  assert.equal(cantidadSegunDocumento([], 1), null);
});

test('número por orden de subida y texto del descuento', () => {
  assert.deepEqual([...numerosDeCotizacion([{ id: 543 }, { id: 343 }, { id: 400 }])], [[343, 1], [400, 2], [543, 3]]);
  assert.equal(textoDescuento(null), 'Sin descuento general');
  assert.equal(textoDescuento(7.5, true), '7,5 % · sobre el total');
  assert.equal(textoDescuento(10, false), '10 % · ya en el precio');
});
