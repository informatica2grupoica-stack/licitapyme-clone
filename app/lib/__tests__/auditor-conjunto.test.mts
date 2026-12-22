// npx tsx --test app/lib/__tests__/auditor-conjunto.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpretarConjunto } from '../auditor-conjunto';

const r = (tipos: string[]) => interpretarConjunto({ productos: tipos.map((tipo, i) => ({ id: i + 1, tipo })) }, tipos.map((_, i) => i + 1));

test('conjunto: un equipo y sus piezas se juntan; lo dudoso queda fuera', () => {
  assert.deepEqual(r(['equipo', 'pieza', 'duda', 'pieza']), { principalId: 1, piezas: [2, 4] });
});

test('conjunto: con dos equipos, sin equipo o sin piezas no se junta nada', () => {
  assert.equal(r(['equipo', 'equipo', 'pieza']), null);
  assert.equal(r(['pieza', 'pieza']), null);
  assert.equal(r(['equipo', 'duda']), null);
});
