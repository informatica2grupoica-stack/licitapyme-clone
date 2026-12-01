import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netoDelDocumento, fleteDeLaCotizacion, CONCEPTO_DESPACHO } from '../compras-precio-vs-costeo';

test('neto del documento: descuento general sobre las líneas y el flete aparte (759-30-LE26)', () => {
  assert.deepEqual(netoDelDocumento(3229980, 3, 15000), { descuento: 96899, neto: 3148081 });   // CALVAC 172679
  assert.deepEqual(netoDelDocumento(6606952, 8, 0), { descuento: 528556, neto: 6078396 });      // IMAHE 418961
  assert.deepEqual(netoDelDocumento(3983377, null, 0), { descuento: 0, neto: 3983377 });        // VENTUS: el descuento ya viene en las líneas
});

test('el flete sale de la cabecera o, si quedó a mano, de lo repartido por lo que se pide', () => {
  const items = [{ productoId: 1, adicionales: [{ concepto: CONCEPTO_DESPACHO, cantidad: 1, precioUnitario: 500 }, { concepto: 'Quemador', cantidad: 1, precioUnitario: 900 }] }];
  assert.equal(fleteDeLaCotizacion({ fleteMonto: 15000, items }, () => 4), 15000);
  assert.equal(fleteDeLaCotizacion({ fleteMonto: null, items }, () => 4), 2000);
});
