import test from 'node:test';
import assert from 'node:assert/strict';
import { seAsignaSola } from '../auditor-sugerir-linea';

test('con un solo producto basta confianza media; con varios, alta', () => {
  assert.equal(seAsignaSola({ filaId: 'a', confianza: 'media' }, 1), true);
  assert.equal(seAsignaSola({ filaId: 'a', confianza: 'media' }, 2), false);
  assert.equal(seAsignaSola({ filaId: 'a', confianza: 'alta' }, 2), true);
  assert.equal(seAsignaSola({ filaId: null, confianza: 'alta' }, 1), false);
});
