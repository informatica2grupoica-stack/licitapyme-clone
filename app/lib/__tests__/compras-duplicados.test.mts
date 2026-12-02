// Alertas contra duplicados: casos reales (OC 4058 del 387-55-LE26; gastos de importación del 2705-38-LE26).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gastoRepetido, pagoSospechoso, numerosDeDocumento, NOTA_MINIMA } from '../compras-duplicados-core';

test('OC 4058: un segundo pago total del mismo monto deja la OC pagada de más', () => {
  const r = pagoSospechoso([{ monto: 50151, fecha: '2026-10-23' }], 50151, 50151, { monto: 50151, fecha: '2026-11-20' }, 100);
  assert.equal(r?.motivo, 'EXCEDE');
  assert.match(r!.texto, /\$100\.302 pagados y la OC debe \$50\.151/);
});

test('el mismo monto y fecha es un posible doble clic; un anticipo y su saldo no se frenan', () => {
  assert.equal(pagoSospechoso([{ monto: 1000, fecha: '2026-12-01' }], 1000, 5000, { monto: 1000, fecha: '2026-12-01' }, 100)?.motivo, 'IGUAL');
  assert.equal(pagoSospechoso([{ monto: 2500, fecha: '2026-12-01' }], 2500, 5000, { monto: 2500, fecha: '2026-12-15' }, 100), null);
  assert.equal(pagoSospechoso([], 0, 5000, { monto: 5000, fecha: '2026-12-01' }, 100), null);
  assert.equal(pagoSospechoso([{ monto: 100, fecha: '2026-12-01' }], 100, null, { monto: 999, fecha: '2026-12-02' }, 100), null);   // sin total de la OC no se supone nada
  assert.equal(pagoSospechoso([{ monto: 4950, fecha: '2026-12-01' }], 4950, 5000, { monto: 100, fecha: '2026-12-02' }, 100), null);  // dentro de la tolerancia
});

test('gasto repetido: mismo monto y la misma descripción o el mismo N° de documento', () => {
  const hay = [{ id: 1, descripcion: 'Importación · DHL Express (Chile) Ltda. · Factura N° 4955237', monto: 349097, moneda: 'CLP' }, { id: 2, descripcion: 'Comisión AFEX · Factura N° 762125', monto: 19811, moneda: 'CLP' }];
  assert.equal(gastoRepetido(hay, { descripcion: 'DHL factura 4955237', monto: 349097 })?.id, 1);
  assert.equal(gastoRepetido(hay, { descripcion: 'importacion dhl express chile ltda factura n 4955237', monto: 349097 })?.id, 1);
  assert.equal(gastoRepetido(hay, { descripcion: 'Comisión AFEX · Factura N° 762136', monto: 19811 }), null);   // mismo monto, otro documento
  assert.equal(gastoRepetido(hay, { descripcion: 'Factura N° 4955237', monto: 100 }), null);                    // mismo documento, otro monto
  assert.equal(gastoRepetido([{ id: 3, descripcion: 'flete', monto: 90000, moneda: 'USD' }], { descripcion: 'flete', monto: 90000 }), null);
  assert.deepEqual(numerosDeDocumento('Factura N° 762125 y folio 4955237 (OC 12)'), ['762125', '4955237']);
  assert.ok(NOTA_MINIMA >= 10);
});
