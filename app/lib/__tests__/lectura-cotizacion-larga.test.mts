import test from 'node:test';
import assert from 'node:assert/strict';
import { completarProductos } from '../lectura-verificar';

// Caso real 22-dic-2026 (2422-194-LE26): Excel de 90 productos → se guardaron 40, sin aviso, porque la respuesta de la IA llegó cortada.
const TODOS = Array.from({ length: 90 }, (_, i) => i + 1);
const tanda = (desde: number, n = 40) => ({ productos: TODOS.slice(desde, desde + n), cortada: desde + n < TODOS.length });

test('una cotización larga se completa por tandas, sin perder ni repetir productos', async () => {
  assert.deepEqual(await completarProductos(tanda(0), async l => tanda(l.length)), TODOS);
});

test('una respuesta entera no pide nada más', async () => {
  assert.deepEqual(await completarProductos({ productos: [1, 2], cortada: false }, async () => { throw new Error('no debía pedir'); }), [1, 2]);
});

test('si no se logra completar, avisa en vez de entregar la lista a medias', async () => {
  await assert.rejects(completarProductos(tanda(0), async () => ({ productos: [], cortada: true })), /más productos de los que se alcanzaron a leer \(39 leídos\)/);
});
