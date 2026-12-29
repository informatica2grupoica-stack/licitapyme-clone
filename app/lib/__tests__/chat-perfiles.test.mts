import test from 'node:test';
import assert from 'node:assert/strict';

const { default: pool } = await import('../db');
// Base de mentira: solo las columnas que deciden el filtro.
const COLUMNAS: Record<string, string[]> = {
  negocios: ['id', 'cliente_id', 'asignado_a'], comentarios_licitacion: ['cliente_id', 'licitacion_codigo', 'usuario_id'], compras_borrador_compra: ['cliente_id', 'negocio_id'],
  search_history: ['cliente_id', 'usuario_id'], obuma_registro: ['cliente_id', 'total'], etiquetas: ['cliente_id', 'nombre'],
};
(pool as unknown as { query: unknown }).query = async () => [Object.entries(COLUMNAS).flatMap(([t, cs]) => cs.map(c => ({ t, c, d: 'int', k: '' })))];
const { filtrosDeAcceso } = await import('../chat-global');

test('un perfil normal solo recibe lo de sus licitaciones; Obuma no se le entrega', async () => {
  const { filtros, accesibles } = await filtrosDeAcceso(Object.keys(COLUMNAS), { clienteId: 1, restringidoUserId: 39 });
  assert.equal(accesibles.includes('obuma_registro'), false);
  assert.match(filtros.comentarios_licitacion, /licitacion_codigo USING utf8mb4\) COLLATE utf8mb4_unicode_ci IN \(SELECT licitacion_codigo FROM negocios .*asignado_a = 39\)/);
  assert.match(filtros.compras_borrador_compra, /negocio_id IN \(SELECT id FROM negocios .*asignado_a = 39\)/);
  assert.match(filtros.search_history, /usuario_id = 39/);
  assert.doesNotMatch(filtros.etiquetas, /39/);
});

test('un administrador sigue viendo todo lo de su empresa', async () => {
  const { filtros, accesibles } = await filtrosDeAcceso(Object.keys(COLUMNAS), { clienteId: 1, restringidoUserId: null });
  assert.deepEqual(accesibles, Object.keys(COLUMNAS));
  assert.equal(filtros.obuma_registro, 'SELECT * FROM obuma_registro WHERE COALESCE(cliente_id, 1) = 1');
  assert.doesNotMatch(Object.values(filtros).join(' '), /asignado_a|usuario_id/);
});
