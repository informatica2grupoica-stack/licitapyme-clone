import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plegarElecciones, elegidaDeLinea } from '../auditor-eleccion';

const ev = (opcionId: number, filaId: string, elegir: boolean) => ({ opcionId, detalle: JSON.stringify({ filaId, elegir }) });
const op = (id: number, precio = true, estado = 'formalizada') => ({ id, estado, precio });
const conPrecio = (o: { precio: boolean }) => o.precio;

test('manda la última elección del ítem y se puede quitar', () => {
  assert.deepEqual([...plegarElecciones([ev(1, 'a', true), ev(2, 'a', true), ev(9, 'b', true)])], [['a', 2], ['b', 9]]);
  assert.equal(plegarElecciones([ev(1, 'a', true), ev(1, 'a', false)]).size, 0);
  assert.equal(plegarElecciones([ev(1, 'a', true), ev(2, 'a', true), ev(1, 'a', false)]).get('a'), 2);   // quitar otra no toca la elegida
  assert.equal(plegarElecciones([{ opcionId: 1, detalle: 'roto' }, { opcionId: 1, detalle: null }]).size, 0);
});

test('con varias cotizaciones y sin marcar ninguna, no se elige sola', () => {
  assert.equal(elegidaDeLinea({ opciones: [op(1), op(2)], opcionDefinitivaId: null }, conPrecio), null);
});

test('la firmada manda sobre la marcada; la marcada sobre la única con precio', () => {
  const l = { opciones: [op(1), op(2, true, 'aprobada'), op(3, false)], opcionDefinitivaId: 2, opcionElegidaId: 1 };
  assert.equal(elegidaDeLinea(l, conPrecio)?.opcion.id, 2);
  assert.equal(elegidaDeLinea({ ...l, opcionDefinitivaId: null }, conPrecio)?.opcion.id, 1);
  assert.deepEqual(elegidaDeLinea({ opciones: [op(1), op(3, false)], opcionDefinitivaId: null }, conPrecio), { opcion: op(1), unica: true });
});

test('una elegida que se descartó o cambió de ítem deja de contar', () => {
  assert.equal(elegidaDeLinea({ opciones: [op(1, true, 'descartada'), op(2), op(3)], opcionDefinitivaId: null, opcionElegidaId: 1 }, conPrecio), null);
  assert.equal(elegidaDeLinea({ opciones: [op(2), op(3)], opcionDefinitivaId: null, opcionElegidaId: 77 }, conPrecio), null);
});
