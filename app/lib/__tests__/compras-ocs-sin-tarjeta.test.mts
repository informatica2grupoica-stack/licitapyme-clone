import test from 'node:test';
import assert from 'node:assert/strict';
import { ocsSinTarjeta } from '../compras-pagos-oc-core';

const ocs = [{ folio: '3796' }, { folio: '3795' }, { folio: '3794' }];

test('sin aprobación no hay tarjetas: salen todas las OC de Obuma', () => {
  assert.deepEqual(ocsSinTarjeta(ocs, []).map(o => o.folio), ['3796', '3795', '3794']);
});
test('la que ya está en una tarjeta no se repite', () => {
  assert.deepEqual(ocsSinTarjeta(ocs, ['3795']).map(o => o.folio), ['3796', '3794']);
});
test('una OC que viene dos veces sale una sola vez', () => {
  assert.equal(ocsSinTarjeta([...ocs, { folio: '3796' }], []).length, 3);
});
