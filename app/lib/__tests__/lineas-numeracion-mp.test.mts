import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alinearLineasConMP } from '../manifiesto-por-linea';

// 2785-91-LP26: la IA numeró camión = 1 y minicargador = 2; bases y MP dicen lo contrario.
const MP = [
  { nombre: 'Cargadores de ruedas', descripcion: 'Minicargador nuevo con pala frontal, según requerimientos técnicos Anexo N° 6' },
  { nombre: 'Camión volcador', descripcion: 'Camión nuevo con polibrazo y 5 bateas incluidas, según requerimientos técnicos Anexo N° 7' },
];
const LISTA = [
  { linea: 1, descripcion: 'Camión 6x4 (Polibrazo)' },
  { linea: 1, descripcion: 'Bateas abiertas' },
  { linea: 2, descripcion: 'Minicargador con pala frontal' },
  { linea: 2, descripcion: 'Servicio técnico en la Provincia de Concepción (Minicargador)' },
];
const TOPES = [
  { numero: 1, cita: { frase: 'Presupuesto máximo disponible minicargador $60.618.600' } },
  { numero: 2, cita: { frase: 'Presupuesto máximo disponible camión polibrazo $173.000.000' } },
];

test('renumera como MP cuando las bases lo confirman', () => {
  const r = alinearLineasConMP(LISTA, MP, TOPES);
  assert.equal(r.estado, 'corregida');
  assert.deepEqual(r.manifiesto.map(m => [m.linea, m.descripcion.split(' ')[0]]),
    [[1, 'Minicargador'], [1, 'Servicio'], [2, 'Camión'], [2, 'Bateas']]);
});

test('sin confirmación de las bases avisa y no toca', () => {
  for (const topes of [[], [{ numero: 1, cita: { frase: 'Línea 1 $60.618.600' } }, TOPES[1]]]) {
    const r = alinearLineasConMP(LISTA, MP, topes);
    assert.equal(r.estado, 'avisar');
    assert.equal(r.manifiesto, LISTA);
  }
});

test('numeración correcta o ítems irreconocibles: nada', () => {
  assert.equal(alinearLineasConMP(alinearLineasConMP(LISTA, MP, TOPES).manifiesto, MP, TOPES).estado, 'ok');
  assert.equal(alinearLineasConMP(LISTA, [{ nombre: 'Maquinaria' }, { nombre: 'Maquinaria' }], TOPES).estado, 'ok');
});
