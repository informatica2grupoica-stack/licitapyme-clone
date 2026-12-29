import test from 'node:test';
import assert from 'node:assert/strict';
import { mencionaLicitacion } from '../obuma-compras';

test('la readjudicación (R126) cuenta como la misma licitación', () => {
  assert.ok(mencionaLicitacion('PR-197 ID 1271359-92-R126', '1271359-92-LE26'));
  assert.ok(mencionaLicitacion('PR-197 ID 1271359-92-LE26', '1271359-92-LE26'));
});
test('otra licitación u otro año no calza', () => {
  assert.ok(!mencionaLicitacion('ID 1271359-92-R125', '1271359-92-LE26'));
  assert.ok(!mencionaLicitacion('ID 1271359-93-R126', '1271359-92-LE26'));
  assert.ok(!mencionaLicitacion('ID 1596-16-LP16', '1596-16-LP26'));
});
