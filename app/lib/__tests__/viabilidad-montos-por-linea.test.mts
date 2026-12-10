import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completarMontosPorLinea } from '../viabilidad-v4/presupuesto';

// 1057390-80-LE26: es por línea y el análisis grande no trajo los montos.
const TEXTO = 'Presupuesto disponible= $ 300.000\nDistribuci6n del presupuesto par lfnea:\n1 SSD 2 $100.000\n2 Cable 5 $200.000';
const base = { lineas: [1, 2], porLinea: [], totalBruto: 300_000, exento: false, textos: [TEXTO] };
const responde = (lineas: unknown) => async () => ({ lineas });

test('montos por línea: relee los que faltan y los acepta si suman el total', async () => {
  const r = await completarMontosPorLinea({ ...base, pedir: responde([{ linea: 1, monto: 100000 }, { linea: 2, monto: 200000 }]) });
  assert.equal(r.releido, true);
  assert.deepEqual(r.porLinea.map(l => l.monto_pesos), [100000, 200000]);
  assert.deepEqual(r.faltan, []);
});

test('montos por línea: un monto que no está en las bases no entra y queda como faltante', async () => {
  const r = await completarMontosPorLinea({ ...base, pedir: responde([{ linea: 1, monto: 150000 }, { linea: 2, monto: 150000 }]) });
  assert.equal(r.releido, false);
  assert.deepEqual(r.faltan, [1, 2]);
});

test('montos por línea: si las bases no hablan de montos por línea no gasta IA, pero avisa', async () => {
  const r = await completarMontosPorLinea({ ...base, textos: ['Plazo de entrega 5 días'], pedir: async () => assert.fail('no debe llamar') });
  assert.deepEqual(r.faltan, [1, 2]);
});
