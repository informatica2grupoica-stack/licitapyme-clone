import test from 'node:test';
import assert from 'node:assert/strict';
import { lineasDesdeProductos, totalesNota, faltantesNota, leerLineas } from '../compras-nota-venta-core';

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
  assert.deepEqual(l, [{ productoId: 7, sku: 'S1', nombre: 'Ok', cantidad: 2, precioNeto: 101 }]);
  assert.deepEqual(leerLineas('no'), []);
});
