// Precio de venta escrito a mano y margen sobre la venta (14-dic-2026).
//   npx tsx --test app/lib/__tests__/costeo-precio-a-mano.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsearMargenVenta, valorConIvaParaPrecio, margenDeRecargo, truncarPrecio } from '../costeo-comparativo';

test('25 escrito es 25 % sobre la venta (33,33 % sobre el costo)', () => {
  assert.ok(Math.abs(parsearMargenVenta('25')! - 33.3333) < 0.001);
  assert.ok(Math.abs(margenDeRecargo(parsearMargenVenta('32,3 %')!) - 32.3) < 1e-9);
  assert.equal(parsearMargenVenta('x2'), 100);
  assert.equal(parsearMargenVenta(''), null);
  assert.equal(parsearMargenVenta('100'), undefined);
});

test('12.000.000 con 25 % s/venta da 10.710.000 con IVA, sin decimales', () => {
  assert.equal(valorConIvaParaPrecio(12000000, parsearMargenVenta('25')!), 10710000);
});

test('el precio escrito vuelve exacto después de calcular el costo', () => {
  for (const recargo of [0, 27, parsearMargenVenta('25')!, 47.69, 110]) {
    for (const precio of [1, 99, 1000, 12410924, 62054621]) {
      const iva = valorConIvaParaPrecio(precio, recargo);
      assert.equal(truncarPrecio((iva / 1.19) * (1 + recargo / 100)), precio, `${precio} con ${recargo}`);
    }
  }
});
