// Cuándo una OC ya enlazada deja de ser de la licitación (OC 3811 de 4152-22-LE26). Sin red ni base.
// Correr con: npx tsx --test app/lib/__tests__/obuma-oc-desenlazar.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ocPerdioLaLicitacion } from '../obuma-compras';

const oc = (compra_oc_referencia: string, compra_oc_observacion = '') => ({ compra_oc_referencia, compra_oc_observacion });

test('3811: le quitaron la referencia y nada más la relaciona', () => {
  assert.equal(ocPerdioLaLicitacion(oc(''), '4152-22-LE26', null), true);
});

test('sigue enlazada si la nombra la observación o el centro de costo', () => {
  assert.equal(ocPerdioLaLicitacion(oc('', 'Compra para licitación 4152-22-LE26'), '4152-22-LE26', null), false);
  assert.equal(ocPerdioLaLicitacion(oc(''), '759-21-LE26', '759-21-LE26'), false);
});

test('una referencia reemplazada por otro texto no basta (Obuma la cambia sola al facturar)', () => {
  assert.equal(ocPerdioLaLicitacion(oc('PR-199CONSTITUCI'), '4152-22-LE26', null), false);
});
