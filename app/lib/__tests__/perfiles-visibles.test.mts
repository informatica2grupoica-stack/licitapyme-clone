import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limiteDePerfiles } from '../perfiles-visibles-core';

test('sin lista o admin: sin límite', () => {
  assert.equal(limiteDePerfiles({ ver_otros_negocios: true }, 5, 'usuario'), null);
  assert.equal(limiteDePerfiles({ perfiles_visibles: [] }, 5, 'usuario'), null);
  assert.equal(limiteDePerfiles({ perfiles_visibles: [7] }, 5, 'admin'), null);
});

test('con lista: los marcados más el propio', () => {
  assert.deepEqual(limiteDePerfiles('{"perfiles_visibles":[11,21,5]}', 5, 'usuario'), [5, 11, 21]);
});
