import test from 'node:test';
import assert from 'node:assert/strict';
import { PASOS_VIABILIDAD, enLista, faltaVerViabilidad, seccionDePaso } from '../viabilidad-pasos';
import { SECCIONES_ACTIVIDAD } from '../actividad';

test('hay que ver todas las pestañas: cada una descuenta y en cualquier orden', () => {
  const todas = PASOS_VIABILIDAD.map(p => seccionDePaso(p.id));
  assert.equal(faltaVerViabilidad(true, ['viabilidad']).length, PASOS_VIABILIDAD.length);
  assert.deepEqual(faltaVerViabilidad(true, todas.slice(2)), ['¿Conviene?', 'Requisitos']);
  assert.deepEqual(faltaVerViabilidad(true, [...todas].reverse()), []);
});

test('un informe antiguo no tiene pestañas: basta con abrir Viabilidad', () => {
  assert.deepEqual(faltaVerViabilidad(false, []), ['Viabilidad']);
  assert.deepEqual(faltaVerViabilidad(false, ['viabilidad']), []);
});

test('el servidor acepta registrar todas las pestañas (si no, la barra nunca se llenaría)', () => {
  for (const p of PASOS_VIABILIDAD) assert.ok((SECCIONES_ACTIVIDAD as readonly string[]).includes(seccionDePaso(p.id)), p.id);
});

test('lista en palabras', () => {
  assert.equal(enLista(['A']), 'A');
  assert.equal(enLista(['A', 'B', 'C']), 'A, B y C');
});
