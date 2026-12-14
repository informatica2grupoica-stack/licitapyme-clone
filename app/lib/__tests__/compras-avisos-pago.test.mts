import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisosDePago } from '../compras-pagos-oc-core';

const oc = { total: 831016, facturas: [{ total: 831016, fecha: '2026-11-26' }] };

test('pago completo después de la factura: sin avisos', () => {
  assert.deepEqual(avisosDePago([{ tipo: 'PAGO_TOTAL', monto: 831016, fecha: '2026-11-27' }], oc), []);
});

test('sin pago, anticipo antes de la factura, pagado de más y sin factura', () => {
  assert.equal(avisosDePago([], oc).length, 1);
  assert.match(avisosDePago([{ tipo: 'ANTICIPO', monto: 400000, fecha: '2026-11-24' }], oc).join(' '), /Falta pagar \$431\.016.*antes de la fecha/);
  assert.match(avisosDePago([{ tipo: 'PAGO_TOTAL', monto: 900000, fecha: '2026-11-27' }], oc).join(' '), /más que el total/);
  assert.match(avisosDePago([{ tipo: 'PAGO_TOTAL', monto: 831016, fecha: '2026-11-27' }], { total: 831016 }).join(' '), /no hay factura/);
});
