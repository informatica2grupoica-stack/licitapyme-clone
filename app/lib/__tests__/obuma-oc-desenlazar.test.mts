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

// Le cambiaron el proyecto en Obuma (OC 4020: PR-183 → PR-171, referencia ya escrita con otro texto).
import { ocCambioDeProyecto } from '../obuma-compras';
const ocC = (ref: string, centro: string, obs = '') => ({ compra_oc_referencia: ref, compra_oc_observacion: obs, compra_oc_centro_costo: centro });
const conProyecto = new Set(['23604', '23322']);

test('4020: otra referencia y centro movido a otro proyecto real → ya no es de la licitación', () => {
  assert.equal(ocCambioDeProyecto(ocC('PR-171 BARREDORA ANGULAR', '23322'), '1095439-8-LP26', null, '23604', conProyecto), true);
});

test('no se desenlaza si la referencia, la observación o el centro todavía la nombran', () => {
  assert.equal(ocCambioDeProyecto(ocC('1095439-8-LP26 PR 183', '23322'), '1095439-8-LP26', null, '23604', conProyecto), false);
  assert.equal(ocCambioDeProyecto(ocC('PR-171', '23322', 'para 1095439-8-LP26'), '1095439-8-LP26', null, '23604', conProyecto), false);
  assert.equal(ocCambioDeProyecto(ocC('PR-199CONSTITUCI', '23604'), '1095439-8-LP26', '1095439-8-LP26', '23604', conProyecto), false);
});

test('sin cambio de centro, sin foto vieja o centro sin proyecto real → no toca nada', () => {
  assert.equal(ocCambioDeProyecto(ocC('otra cosa', '23604'), '1095439-8-LP26', null, '23604', conProyecto), false);
  assert.equal(ocCambioDeProyecto(ocC('otra cosa', '23322'), '1095439-8-LP26', null, null, conProyecto), false);
  assert.equal(ocCambioDeProyecto(ocC('otra cosa', '21044'), '1095439-8-LP26', null, '23604', conProyecto), false);
});
