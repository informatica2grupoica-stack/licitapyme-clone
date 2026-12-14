import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limpiarTransferencias, limpiarCompras, fechaIso } from '../banco-estado-recibir-core';

test('normaliza la fila que manda la extensión', () => {
  const [t] = limpiarTransferencias([{ numero: '7045188', fecha: '04/12/2026', monto: 731433, nombre: ' Proveedor  Uno ', rut: '077550061-1', banco: 'BANCO X', concepto: 'F29332OC4047PR206' }]);
  assert.deepEqual(t, { numero: '7045188', fecha: '2026-12-04', monto: 731433, nombre: 'Proveedor Uno', rut: '775500611', banco: 'BANCO X', concepto: 'F29332OC4047PR206' });
});

test('descarta lo que no se entiende', () => {
  const ok = { numero: '1', fecha: '04/12/2026', monto: 10 };
  for (const mala of [{ ...ok, numero: '' }, { ...ok, numero: "1' OR 1" }, { ...ok, fecha: '31/02/2026' }, { ...ok, monto: -5 }, { ...ok, monto: 'x' }, null])
    assert.equal(limpiarTransferencias([mala]).length, 0);
  assert.equal(limpiarTransferencias('no es lista').length, 0);
  assert.equal(fechaIso('2026-12-04'), null);
});

test('compras: solo líneas COMPRA con datos completos', async () => {
  const base = { numero: '00005181274', fecha: '09/11/2026', monto: 32500, descripcion: 'COMPRA FERRETERIA S CL' };
  assert.deepEqual(limpiarCompras([base]), [{ numero: '00005181274', fecha: '2026-11-09', monto: 32500, comercio: 'FERRETERIA S' }]);
  assert.equal(limpiarCompras([{ ...base, descripcion: 'TEF A ELECTROCOM' }, { ...base, monto: 0 }, { ...base, fecha: '31/02/2026' }, null]).length, 0);
});
