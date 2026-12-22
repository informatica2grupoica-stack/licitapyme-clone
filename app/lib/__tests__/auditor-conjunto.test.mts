// npx tsx --test app/lib/__tests__/auditor-conjunto.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpretarConjunto, yaIncluido, piezasYaIncluidas } from '../auditor-conjunto';

const r = (tipos: string[]) => interpretarConjunto({ productos: tipos.map((tipo, i) => ({ id: i + 1, tipo })) }, tipos.map((_, i) => i + 1));

test('conjunto: un equipo y sus piezas se juntan; lo dudoso queda fuera', () => {
  assert.deepEqual(r(['equipo', 'pieza', 'duda', 'pieza']), { principalId: 1, piezas: [2, 4] });
});

test('conjunto: con dos equipos, sin equipo o sin piezas no se junta nada', () => {
  assert.equal(r(['equipo', 'equipo', 'pieza']), null);
  assert.equal(r(['pieza', 'pieza']), null);
  assert.equal(r(['equipo', 'duda']), null);
});

test('lo que el equipo ya dice traer no se vuelve a sumar', () => {
  assert.equal(yaIncluido('Doite CG-1 Cocinilla portátil + 4 cartuchos', 'Cartucho de gas butano 227 g'), true);
  assert.equal(yaIncluido('Taladro percutor incluye maletín y brocas', 'Broca para concreto'), true);
  assert.equal(yaIncluido('Proyector incluye soportes', 'Soporte de techo'), true);
  assert.equal(yaIncluido('Cocinilla portátil a gas', 'Cartucho de gas butano'), false);
});

test('la pieza suelta que el equipo ya trae no compite como alternativa; con dos equipos no se toca nada', () => {
  const op = (id: number, nombre: string, precioNeto: number) => ({ id, nombre, precioNeto, proveedor: '' });
  const ops = [op(1, 'Cocinilla a gas portátil 1 quemador + 4 cartuchos', 20992), op(2, 'Cartucho de gas butano 227 g', 1679)];
  const raw = { productos: [{ id: 1, tipo: 'equipo' }, { id: 2, tipo: 'duda' }] };
  assert.deepEqual(piezasYaIncluidas(raw, ops), { principalId: 1, incluidas: [2] });
  assert.equal(piezasYaIncluidas({ productos: [{ id: 1, tipo: 'equipo' }, { id: 2, tipo: 'equipo' }] }, ops), null);
  assert.equal(piezasYaIncluidas(raw, [op(1, 'Cocinilla a gas portátil', 20992), ops[1]]), null);
});
