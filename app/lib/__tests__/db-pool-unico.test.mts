// Un solo grupo de conexiones por proceso, también en producción: la compilación trae varias copias de db.ts y cada una abría el suyo
// (22-dic-2026: 60 conexiones con DB_POOL_LIMIT=30 y MySQL con tope 100). No se conecta a ninguna base.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('en producción, dos copias de db.ts comparten el mismo grupo de conexiones', async () => {
  (process.env as Record<string, string>).NODE_ENV = 'production';
  const ruta = '../db.ts';
  const a = await import(`${ruta}?copia=1`);
  const b = await import(`${ruta}?copia=2`);
  assert.notEqual(a.testConnection, b.testConnection);   // son dos copias de verdad del módulo
  assert.equal(a.default, b.default);
});
