// «OC sin efecto»: casos reales de 2392-33-LP26 (retroexcavadora), 759-21-LE26 (refacturación) y 1126922-52-LE25 (NC total).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarOcsSinEfecto, claveFactura } from '../compras-oc-sin-efecto-core';
import { parejasCompensadas } from '../compras-gasto-proyecto-core';
import type { DocObuma } from '../compras-desglose-costo-core';

const doc = (tipo: string, folio: string, proveedor: string, neto: number, extra: Partial<DocObuma> = {}): DocObuma =>
  ({ tipo, folio, proveedorNombre: proveedor, total: Math.round(neto * 1.19) * (tipo === '61' ? -1 : 1), neto: neto * (tipo === '61' ? -1 : 1), observacion: null, ...extra });
const oc = (id: string, folio: string, proveedor: string, neto: number, facturas: [string, number][]) =>
  ({ id, folio, proveedor, neto, facturas: facturas.map(([f, total]) => ({ folio: f, total })) });

test('la retroexcavadora: OC 3850 con su factura 10861 compensada por la NC 1383 queda sin efecto', () => {
  const docs = [doc('33', '10861', 'FULLEN', 54840000), doc('61', '1383', 'FULLEN', 54840000), doc('33', '1356', 'PRIETO', 30000000)];
  const ocs = [oc('1', '3850', 'FULLEN', 54840000, [['10861', 65259600]]), oc('2', '4002', 'PRIETO', 30000000, [['1356', 35700000]])];
  const r = evaluarOcsSinEfecto(ocs, docs);
  assert.deepEqual(r.sinEfecto.map(x => [x.folio, x.neto, x.notas]), [['3850', 54840000, ['1383']]]);
  assert.ok(r.compensadas.has(claveFactura('10861', 65259600)));
  assert.ok(!r.compensadas.has(claveFactura('1356', 35700000)));
});

test('si la factura nueva queda enlazada a la orden, la orden vuelve a contar', () => {
  const docs = [doc('33', '1529337', 'RICARDO', 10550240), doc('61', '66791', 'RICARDO', 10550240), doc('33', '1529420', 'RICARDO', 10550240)];
  const r = evaluarOcsSinEfecto([oc('1', '3965', 'RICARDO', 10550240, [['1529337', 12554786], ['1529420', 12554786]])], docs);
  assert.deepEqual(r.sinEfecto, []);
  assert.ok(r.compensadas.has(claveFactura('1529337', 12554786)));   // la anulada se descarta y la nueva se queda con la orden
});

test('refacturación sin enlazar: documentos libres del mismo emisor que suman la orden → sigue contando', () => {
  const docs = [doc('33', 'A', 'RICARDO', 1000000), doc('61', 'N', 'RICARDO', 1000000), doc('33', 'B', 'RICARDO', 1000000)];
  assert.deepEqual(evaluarOcsSinEfecto([oc('1', '9', 'RICARDO', 1000000, [['A', 1190000]])], docs).sinEfecto, []);
});

test('NC parcial, orden sin facturas o sin proyecto: no se descarta nada', () => {
  const parcial = [doc('33', '771', 'CONSTRU', 13990000), doc('61', '45', 'CONSTRU', 250000)];
  assert.deepEqual(evaluarOcsSinEfecto([oc('1', '3975', 'CONSTRU', 13990000, [['771', 16648100]])], parcial).sinEfecto, []);
  assert.deepEqual(evaluarOcsSinEfecto([oc('1', '4122', 'IMPRESIONES', 43000, [])], []).sinEfecto, []);
  assert.deepEqual(evaluarOcsSinEfecto([oc('1', '1', 'X', 500, [['9', 595]])], []).sinEfecto, []);
});

test('el mismo monto de otro proveedor no compensa; una factura marcada anulada también cuenta', () => {
  assert.equal(parejasCompensadas([doc('33', '1', 'A', 100), doc('61', '2', 'B', 100)]).size, 0);
  assert.equal(parejasCompensadas([doc('33', '1', 'A', 100), doc('61', '2', 'A', 100), doc('33', '3', 'A', 100)]).size, 2);   // una nota compensa UNA factura
  const marcada = [doc('33', '76', 'JC', 200000, { anulada: true })];
  assert.equal(evaluarOcsSinEfecto([{ ...oc('1', '4016', 'JC', 200000, [['76', 238000]]), facturas: [{ folio: '76', total: 238000, anulada: true }] }], marcada).sinEfecto.length, 1);
});
