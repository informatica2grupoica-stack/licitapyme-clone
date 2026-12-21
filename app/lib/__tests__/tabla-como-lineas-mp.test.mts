import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numerarTablaComoLineasMP } from '../manifiesto-por-linea';

// 3268-40-LE26: un formulario con 29 renglones = las 29 líneas de MP, todo leído como «línea 1»; la línea 4 (48 rollos) se perdía.
const CANT = [8, 12, 18, 48, 6, 8];
const MP = CANT.map(cantidad => ({ cantidad }));
const tabla = () => CANT.map((cantidad, i) => ({ linea: 1, descripcion: `Producto ${i + 1}`, cantidad }));

test('un renglón por línea de MP y cantidades iguales: el renglón es la línea', () => {
  const r = numerarTablaComoLineasMP(tabla(), MP)!;
  assert.deepEqual(r.map(i => i.linea), [1, 2, 3, 4, 5, 6]);
  assert.equal(r[3].cantidad, 48);
});

test('una celda suelta «CANTIDAD:08 UNIDADES» no cuenta como renglón', () => {
  const r = numerarTablaComoLineasMP([...tabla(), { linea: 1, descripcion: 'CANTIDAD:08 UNIDADES', cantidad: null as any }], MP);
  assert.equal(r?.length, 6);
});

test('cantidades que no calzan, otro largo o ya con líneas: no se toca', () => {
  assert.equal(numerarTablaComoLineasMP(tabla(), CANT.map(c => ({ cantidad: c + 1 }))), null);
  assert.equal(numerarTablaComoLineasMP(tabla().slice(0, 5), MP), null);
  assert.equal(numerarTablaComoLineasMP(tabla().map((t, i) => ({ ...t, linea: i < 3 ? 1 : 2 })), MP), null);
});
