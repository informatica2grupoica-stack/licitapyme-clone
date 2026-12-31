import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productosEnOtraOc, textoOtraOc } from '../compras-en-otra-oc-core';

const oc = (folio: string, proveedor: string, rut: string | null, productos: number[] | null, skus: string[] = []) => ({ folio, proveedor, rut, productos, skus });

test('727202-72-LP26: la sierra elegida con VAL avisa que ya va en la OC 4187 de MARSELLA, y no por la suya', () => {
  const r = productosEnOtraOc([{ productoId: 730, proveedor: 'REPRESENTACIONES VAL SPA', rut: '2' }, { productoId: 732, proveedor: 'Marsella SpA', rut: null }],
    [oc('4187', 'MARSELLA SPA', '1', [730, 732]), oc('4188', 'REPRESENTACIONES VAL SPA', '2', [730])], new Map());
  assert.deepEqual([...r], [[730, [{ folio: '4187', proveedor: 'MARSELLA SPA' }]]]);
  assert.equal(textoOtraOc(r.get(730)!), 'Ya va en la OC 4187 de MARSELLA SPA');
});

test('una OC hecha en Obuma se reconoce por el SKU, salvo que lo compartan dos productos o sea genérico', () => {
  const elegidos = [1, 2, 3, 4].map(productoId => ({ productoId, proveedor: 'A', rut: '1' }));
  const skus = new Map([[1, ['60261']], [2, ['60262']], [3, ['60262']], [4, ['100']]]);
  assert.deepEqual([...productosEnOtraOc(elegidos, [oc('9', 'B', '2', null, ['60261', '60262', '100'])], skus).keys()], [1]);
});

test('el mismo proveedor escrito distinto no avisa', () => {
  assert.equal(productosEnOtraOc([{ productoId: 1, proveedor: 'DIMACO SpA.', rut: '5' }], [oc('9', 'DIMACO SAC', '5', [1])], new Map()).size, 0);
  const avisa = (elegido: string, rut: string | null, enOc: string) => productosEnOtraOc([{ productoId: 1, proveedor: elegido, rut }], [oc('9', enOc, '5', [1])], new Map()).size === 1;
  assert.equal(avisa('Dercomaq', null, 'DERCOMAQ SPA'), false);
  assert.equal(avisa('Henan Saloni Machinery Eq', null, 'HENAN SALONI MACHENARY EQ'), false);
  assert.equal(avisa('COMERCIAL E INDUSTRIAL HOFFENS', null, 'COMERCIAL E IMPORTADORA SUR'), true);
  assert.equal(avisa('DERCOMAQ', '6', 'DERCOMAQ SPA'), true);   // con los dos RUT manda el RUT
});
