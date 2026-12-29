// Repartir una transferencia entre varias órdenes (docs/memoria/bancos.md, 2026-12-28).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorDeReparto, sugerirReparto, tipoDeParte, type OcParaRepartir } from '../banco-reparto-core';

const oc = (folio: string, falta: number, pagado = 0, negocioId = 1): OcParaRepartir => ({ negocioId, licitacion: `L${negocioId}`, folio, proveedorNombre: 'P', total: falta + pagado, pagado, falta });
const p = (ocFolio: string, monto: number, negocioId = 1) => ({ negocioId, ocFolio, monto });

test('caso real: $6.700.000 paga $6.224.000 y $476.000', () => {
  const ocs = [oc('4002', 6224000, 29476000), oc('4027', 476000)];
  const s = sugerirReparto(6700000, ocs)!;
  assert.deepEqual(s, [p('4002', 6224000), p('4027', 476000)]);
  assert.equal(errorDeReparto(6700000, s, ocs), null);
  assert.equal(tipoDeParte(ocs[0], 6224000), 'SALDO');
  assert.equal(tipoDeParte(ocs[1], 476000), 'PAGO_TOTAL');
  assert.equal(tipoDeParte(ocs[1], 100000), 'ANTICIPO');
});

test('la suma tiene que dar exacta y ninguna orden recibe más de lo que le falta', () => {
  const ocs = [oc('1', 1000000), oc('2', 500000), oc('1', 300000, 0, 2)];
  assert.match(errorDeReparto(1500000, [p('1', 900000), p('2', 500000)], ocs)!, /Faltan \$100\.000/);
  assert.match(errorDeReparto(1300000, [p('1', 900000), p('2', 500000)], ocs)!, /pasaste por \$100\.000/);
  assert.match(errorDeReparto(1600000, [p('1', 1000000), p('2', 600000)], ocs)!, /solo le faltan \$500\.000/);
  assert.match(errorDeReparto(1000000, [p('1', 1000000)], ocs)!, /al menos dos/);
  assert.match(errorDeReparto(1000000, [p('1', 500000), p('1', 500000)], ocs)!, /dos veces/);
  assert.match(errorDeReparto(1000000, [p('1', 500000), p('9', 500000)], ocs)!, /ya no está pendiente/);
  assert.match(errorDeReparto(100, [p('1', -100), p('2', 200)], ocs)!, /Escribe el monto/);
  assert.match(errorDeReparto(100, [p('1', NaN), p('2', 100)], ocs)!, /Escribe el monto/);
  assert.equal(errorDeReparto(1300000, [p('1', 1000000), p('1', 300000, 2)], ocs), null);   // mismo folio, otra licitación
});

test('con dos combinaciones posibles no se adivina, y el redondeo queda en la parte mayor', () => {
  assert.equal(sugerirReparto(300, [oc('1', 100000), oc('2', 200000)]), null);
  assert.equal(sugerirReparto(300000, [oc('1', 100000), oc('2', 200000), oc('3', 200000)]), null);
  const s = sugerirReparto(300020, [oc('1', 100000), oc('2', 200000)])!;
  assert.equal(s.reduce((a, x) => a + x.monto, 0), 300020);
  assert.equal(s[1].monto, 200020);
});
