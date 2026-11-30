import test from 'node:test';
import assert from 'node:assert/strict';
import { leerTextoDocTarea, resumenLectura } from '../compras-tarea-archivo-lectura';

test('boleta: emisión, vencimiento y monto con etiquetas', () => {
  const r = leerTextoDocTarea('BOLETA DE GARANTÍA N° 123456\nMonto: $ 1.207.850\nFecha de emisión: 10 de noviembre de 2026\nFecha de vencimiento: 08-02-2027', 'boleta');
  assert.deepEqual(r, { fecha: '2026-11-10', vencimiento: '2027-02-08', monto: 1207850 });
});

test('boleta: «setiembre» y vigencia hasta', () => {
  const r = leerTextoDocTarea('Emitida el 3 de setiembre de 2026. Válida hasta el 1 de diciembre de 2026. Por la cantidad de $500.000', 'boleta');
  assert.equal(r.fecha, '2026-09-03');
  assert.equal(r.vencimiento, '2026-12-01');
  assert.equal(r.monto, 500000);
});

test('boleta: sin etiquetas toma la primera fecha, y no inventa lo que falta', () => {
  const r = leerTextoDocTarea('Banco X 12/11/2026', 'boleta');
  assert.deepEqual(r, { fecha: '2026-11-12', vencimiento: null, monto: null });
});

test('contrato: fecha de firma en el encabezado', () => {
  const r = leerTextoDocTarea('CONTRATO DE SUMINISTRO\nEn Hualpén, a 12 de noviembre de 2026, entre la Municipalidad…', 'contrato');
  assert.equal(r.fecha, '2026-11-12');
  assert.equal(r.vencimiento, null);
  assert.equal(r.monto, null);
});

test('texto vacío o escaneado (sin texto) da todo en null', () => {
  assert.deepEqual(leerTextoDocTarea('', 'boleta'), { fecha: null, vencimiento: null, monto: null });
  assert.deepEqual(leerTextoDocTarea('   \n ', 'contrato'), { fecha: null, vencimiento: null, monto: null });
});

test('fechas imposibles se descartan', () => {
  assert.equal(leerTextoDocTarea('Fecha de emisión: 31-02-2026', 'boleta').fecha, null);
});

test('resumen legible', () => {
  assert.equal(resumenLectura({ fecha: '2026-11-10', vencimiento: '2027-02-08', monto: 1207850 }), 'fecha 10-11-2026 · vence 08-02-2027 · monto $1.207.850');
  assert.equal(resumenLectura({ fecha: null, vencimiento: null, monto: null }), '');
});
