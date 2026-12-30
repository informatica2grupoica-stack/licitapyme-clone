import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limpiarPendientes, otraCuenta, limpiarTransferencias, limpiarCompras, fechaIso } from '../banco-estado-recibir-core';

test('normaliza la fila que manda la extensión', () => {
  const [t] = limpiarTransferencias([{ numero: '7045188', fecha: '04/12/2026', monto: 731433, nombre: ' Proveedor  Uno ', rut: '077550061-1', banco: 'BANCO X', cuenta: '00-123.456', tipoCuenta: 'CCT', concepto: 'F29332OC4047PR206' }]);
  assert.deepEqual(t, { numero: '7045188', fecha: '2026-12-04', monto: 731433, nombre: 'Proveedor Uno', rut: '775500611', banco: 'BANCO X', cuenta: '00123456', tipoCuenta: 'CCT', concepto: 'F29332OC4047PR206' });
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

test('por aprobar: vacía no es lo mismo que «no llegó», y una fila rara la deja incompleta', () => {
  const ok = { numero: '0890475633', monto: 1487500, nombre: 'X', rut: '0772324308', cuenta: '3358712', concepto: 'OC 4179 PR 214' };
  assert.deepEqual(limpiarPendientes([ok]), [{ ...ok, rut: '772324308' }]); assert.deepEqual(limpiarPendientes([]), []);
  assert.equal(limpiarPendientes(undefined), null); assert.equal(limpiarPendientes([ok, { ...ok, monto: 0 }]), null);
});
test('lo cargado va a otra cuenta', () => {
  assert.equal(otraCuenta([{ cuenta: '0071898849' }], '7189884-9'), null); assert.equal(otraCuenta([{ cuenta: '' }], '1234'), null); assert.equal(otraCuenta([{ cuenta: '99' }], null), null);
  assert.match(otraCuenta([{ cuenta: '3358712' }], '111222')!, /termina en 8712/);
});
