import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tramosDeItems } from '../auditor-etiquetas';

test('los ítems de una cotización se muestran en tramos y en orden', () => {
  assert.equal(tramosDeItems(['1.1', '1.2', '1.3', null, '1.5', '1.6', null, '2.1']), '1.1 a 1.3 · 1.5 · 1.6 · 2.1');
});
test('si la numeración salta, el tramo se corta (43 ítems no son «1 a 44»)', () => {
  assert.equal(tramosDeItems(['30', '31', '32', '34', '35', '36']), '30 a 32 · 34 a 36');
});
test('no junta el último ítem de una línea con el primero de la siguiente', () => {
  assert.equal(tramosDeItems(['1.8', '1.9', '1.10', '2.1', '2.2', '2.3']), '1.8 a 1.10 · 2.1 a 2.3');
  assert.equal(tramosDeItems([null, null]), '');
});
