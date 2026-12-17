import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etapaVisible } from '../pipeline';

const AHORA = new Date('2026-12-17T12:00:00').getTime();
const ayer = '2026-12-16T15:00:00', manana = '2026-12-18T15:00:00';

test('lo que cerró sin postular deja de ser Asignado', () => {
  assert.equal(etapaVisible('ASIGNADO', ayer, null, AHORA), 'SIN_POSTULAR');
  assert.equal(etapaVisible(null, ayer, null, AHORA), 'SIN_POSTULAR');
  assert.equal(etapaVisible('ASIGNADO', manana, null, AHORA), 'ASIGNADO');
  assert.equal(etapaVisible('POSTULADA', ayer, null, AHORA), 'POSTULADA');
});

test('una Perdida desierta o revocada no es pérdida', () => {
  assert.equal(etapaVisible('PERDIDA', ayer, 'Desierta', AHORA), 'DESIERTA');
  assert.equal(etapaVisible('PERDIDA', ayer, 'Adjudicada', AHORA), 'PERDIDA');
});
