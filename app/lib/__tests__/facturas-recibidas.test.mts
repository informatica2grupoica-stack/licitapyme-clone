import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textoFacturas } from '../facturas-recibidas-core';

const base = { id: '1', tipo: '33', folio: '1860', proveedor: 'VEGA', rut: '13788880-7', fecha: '2026-11-26', total: 831016, registrada: true, ocs: ['4106'] };

test('una factura con OC', () => {
  const r = textoFacturas([base]);
  assert.equal(r.asunto, 'Llegó una factura de VEGA');
  assert.match(r.texto, /Factura 1860[\s\S]*\$831\.016 con IVA · emitida el 26-11-2026[\s\S]*con la OC 4106/);
  assert.doesNotMatch(r.texto, /Todavía no está ingresada/);
});

test('varias: sin OC, sin registrar y nota de crédito', () => {
  const r = textoFacturas([{ ...base, ocs: [], registrada: false }, { ...base, id: '2', tipo: '61' }]);
  assert.equal(r.asunto, 'Llegaron 2 facturas');
  assert.match(r.texto, /No encontré una OC[\s\S]*Todavía no está ingresada[\s\S]*nota de crédito/);
});
