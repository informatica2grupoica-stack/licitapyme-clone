import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avanceDePagos } from '../avance-pagos-core';

let id = 0;
const oc = (folio: string, total: number | null) => ({ folio, total, proveedorNombre: `Proveedor ${folio}`, facturas: [] });
const pago = (ocFolio: string, monto: number, tipo = 'ANTICIPO', archivoUrl = 'banco:1') => ({ id: ++id, ocFolio, proveedorNombre: 'Alguien', tipo, monto, fecha: '2026-12-21', archivoUrl, archivoNombre: 'Banco Security' });
const sol = (ocFolio: string, estado: string, monto: number, pagado = 0) => ({ ocFolio, estado, monto, pagado });

test('las partes suman lo que se debe', () => {
  const a = avanceDePagos([oc('1', 1_000_000), oc('2', 500_000)], [pago('1', 400_000)], [sol('1', 'SUBIDO', 200_000), sol('2', 'POR_REVISAR', 100_000), sol('2', 'DEVUELTO', 400_000)], []);
  assert.deepEqual([a.debido, a.pagado, a.enBanco, a.porRevisar, a.sinMandar], [1_500_000, 400_000, 200_000, 100_000, 800_000]);
  assert.equal(a.porciento, 26);
  assert.deepEqual([a.pagadas, a.cantidad], [0, 2]);
});

test('lo pagado de más en una orden no tapa lo que falta en otra, y se dice', () => {
  const a = avanceDePagos([oc('1', 100_000), oc('2', 100_000)], [pago('1', 150_000, 'PAGO_TOTAL')], [], []);
  assert.deepEqual([a.pagado, a.sinMandar, a.deMas, a.porciento], [100_000, 100_000, 50_000, 50]);
});

test('100 % solo cuando no falta nada', () => {
  assert.equal(avanceDePagos([oc('1', 1_000_000)], [pago('1', 999_000, 'PAGO_TOTAL')], [], []).porciento, 99);
  assert.equal(avanceDePagos([oc('1', 1_000_000)], [pago('1', 1_000_000, 'PAGO_TOTAL')], [], []).porciento, 100);
});

test('pagos de órdenes anuladas o de gasto extra se muestran aparte, sin sumar al avance', () => {
  const a = avanceDePagos([oc('1', 100_000), oc('9', 70_000)], [pago('8', 30_000), pago('9', 70_000)], [], ['9']);
  assert.deepEqual([a.debido, a.pagado, a.aparte, a.cantidad], [100_000, 0, 100_000, 1]);
  assert.deepEqual(a.ordenes.map(o => [o.folio, o.cuenta]), [['1', true], ['9', false], ['8', false]]);
});

test('una orden sin total se avisa y no entra al avance', () => {
  const a = avanceDePagos([oc('1', null)], [], [], []);
  assert.deepEqual([a.sinTotal, a.porciento, a.debido], [['1'], null, 0]);
});

test('una solicitud ya pagada en parte cuenta solo lo que falta; el respaldo del banco no es un enlace', () => {
  const a = avanceDePagos([oc('1', 100_000)], [pago('1', 40_000), pago('1', 10_000, 'ANTICIPO', 'https://x/y.pdf')], [sol('1', 'SUBIDO', 100_000, 50_000)], []);
  assert.deepEqual([a.enBanco, a.sinMandar], [50_000, 0]);
  assert.deepEqual(a.ordenes[0].pagos.map(p => p.url), [null, 'https://x/y.pdf']);
});
