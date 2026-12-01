import test from 'node:test';
import assert from 'node:assert/strict';
import { lineasDesdeProductos, totalesNota, faltantesNota, leerLineas, combinarProductos } from '../compras-nota-venta-core';

test('borrador: deja fuera los productos sin cantidad y redondea el precio', () => {
  const l = lineasDesdeProductos([
    { id: 1, sku: ' A1 ', nombre: ' Tubo ', cantidad: 3, precioNeto: 1000.4 },
    { id: 2, sku: null, nombre: 'Sin cantidad', cantidad: null, precioNeto: 500 },
    { id: 3, sku: 'B', nombre: 'Cero', cantidad: 0, precioNeto: 500 },
  ]);
  assert.deepEqual(l, [{ productoId: 1, sku: 'A1', nombre: 'Tubo', cantidad: 3, precioNeto: 1000 }]);
});

test('totales: redondea por línea y el IVA es 19 % del neto', () => {
  const t = totalesNota([{ cantidad: 45, precioNeto: 229099 }]);
  assert.deepEqual(t, { neto: 10309455, iva: 1958796, total: 12268251 });   // nota real 1012 de Obuma
});

test('totales: cantidad decimal', () => {
  assert.equal(totalesNota([{ cantidad: 2.5, precioNeto: 1001 }]).neto, 2503);
});

test('faltantes: lista lo que impide enviar', () => {
  const d = { clienteRut: '', clienteRazonSocial: 'X', clienteDireccion: '', direccionDespacho: '', bultos: 0 };
  const f = faltantesNota(d, [{ productoId: 1, sku: '', nombre: 'a', cantidad: 1, precioNeto: 0 }]);
  assert.deepEqual(f, ['RUT del cliente', 'dirección de despacho', '1 línea(s) sin SKU', '1 línea(s) sin precio de venta', 'cantidad de bultos (1 a 500)']);
});

test('productos: manda el precio de la nota más nueva y lo comprado sin nota usa el del catálogo', () => {
  const r = combinarProductos(
    [{ sku: 'A', nombre: 'Copla', cantidad: 5, precio: 120 }, { sku: 'A', nombre: 'Copla vieja', cantidad: 2.5, precio: 90 }, { sku: '', nombre: 'sin código', cantidad: 1, precio: 1 }],
    [{ sku: 'A', nombre: 'COPLA', cantidad: 20 }, { sku: 'B', nombre: 'Buje', cantidad: 800 }, { sku: 'B', nombre: 'Buje', cantidad: 200 }, { sku: 'C', nombre: 'Anulada', cantidad: 0 }],
    s => (s === 'B' ? 676.6 : 999),
  );
  assert.deepEqual(r, [
    { sku: 'B', nombre: 'Buje', precio: 677, origen: 'compra', anotado: 0, comprado: 1000 },
    { sku: 'A', nombre: 'Copla', precio: 120, origen: 'nota', anotado: 7.5, comprado: 20 },
  ]);
});

test('faltantes: nota completa no falta nada', () => {
  const d = { clienteRut: '1-9', clienteRazonSocial: 'X', clienteDireccion: 'd', direccionDespacho: 'd', bultos: 2 };
  assert.deepEqual(faltantesNota(d, [{ productoId: null, sku: 'S', nombre: 'a', cantidad: 1, precioNeto: 10 }]), []);
});

test('leerLineas: descarta basura y cantidad 0, no confía en tipos', () => {
  const l = leerLineas([
    { productoId: '7', sku: 'S1', nombre: 'Ok', cantidad: '2', precioNeto: '100.6' },
    { nombre: 'Cero', cantidad: 0, precioNeto: 5 },
    { nombre: '', cantidad: 1, precioNeto: 5 },
    null, 'x', { nombre: 'Neg', cantidad: 1, precioNeto: -1 },
  ]);
  assert.deepEqual(l, [{ productoId: 7, sku: 'S1', nombre: 'Ok', cantidad: 2, precioNeto: 100.6 }]);
  assert.deepEqual(leerLineas('no'), []);
});
