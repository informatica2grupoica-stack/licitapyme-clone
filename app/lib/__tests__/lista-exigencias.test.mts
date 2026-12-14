import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exigenciasEnLista } from '../viabilidad-v4/productos';

const fila = (descripcion: string, linea = 1) => ({ linea, descripcion });
const nombres = (l: { descripcion: string }[]) => l.map(m => m.descripcion);

test('saca el servicio técnico exigido y la garantía mínima', () => {
  const lista = [fila('Minicargador con pala frontal'), fila('Servicio técnico en la Provincia de Concepción (Minicargador)'), fila('Garantía mínima de 12 meses')];
  assert.deepEqual(nombres(exigenciasEnLista(lista, [{ nombre: 'Cargadores de ruedas' }])), nombres(lista.slice(1)));
});

test('no saca lo que se vende, lo que pide MP ni lo único de una línea', () => {
  const vende = [fila('Camión'), fila('Servicio técnico de mantención anual'), fila('Garantía extendida 2 años')];
  assert.deepEqual(exigenciasEnLista(vende, []), []);
  const enMP = [fila('Equipo'), fila('Servicio técnico autorizado')];
  assert.deepEqual(exigenciasEnLista(enMP, [{ nombre: 'Servicio técnico en terreno' }]), []);
  assert.deepEqual(exigenciasEnLista([fila('Camión', 1), fila('Servicio técnico en Concepción', 2)], []), []);
});
