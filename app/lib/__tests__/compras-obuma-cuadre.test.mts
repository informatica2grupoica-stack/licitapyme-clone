// Casos reales de 3789-30-LE26 / proyecto Obuma 210 (auditoría del 1-dic-2026). Resultado esperado = lo que muestra Obuma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { motivoNoSuma, signoCompra, gastoDeCompra, parejasAnuladas } from '../compras-gasto-proyecto-core';
import { asociarNotasAOc } from '../compras-notas-factura';
import { lineaPorSku, skusCompartidos } from '../compras-cruce-sku-core';
import { estadoPagoOc } from '../compras-pagos-oc-core';

// [tipo, folio, neto, total, anulada, cuenta contable]
type Doc = [string, string, number, number, '0' | '1', string];
const compra = ([tipo, folio, neto, total, anulada, cuenta]: Doc) => ({
  compra_tipo_dcto: tipo, compra_folio: folio, compra_neto: String(neto), compra_total_exento: '0', compra_total: String(total), compra_anulada: anulada, compra_concepto_gasto: cuenta,
});
const gasto = (docs: Doc[]) => docs.map(compra).filter(c => !motivoNoSuma(c)).reduce((s, c) => s + signoCompra(c) * gastoDeCompra(c), 0);

const PR210: Doc[] = [
  ['0', '0', 5210, 6200, '0', '120414'], ['0', '0', 3361, 4000, '0', '120414'], ['0', '0', 33613, 40000, '0', '120414'], ['0', '0', 42017, 50000, '0', '120414'],
  ['33', '1861', 698333, 831016, '0', '120414'], ['33', '7818', 18067, 21500, '0', '120414'], ['33', '1205', 179832, 214000, '0', '120414'], ['33', '23341', 306555, 364800, '0', '120414'],
  ['33', '235983', 30876, 49999, '0', '290960'], ['33', '81251', 2630080, 3129795, '0', '120414'], ['61', '9068', 2630080, 3129795, '0', '120414'], ['33', '81227', 2630080, 3129795, '1', '120414'],
  ['33', '13325', 292403, 347960, '0', '120414'], ['33', '13324', 3257636, 3876587, '0', '120414'], ['33', '1137', 544544, 648007, '0', '120414'], ['33', '1199', 5882, 7000, '0', '120414'],
  ['33', '67666', 435800, 518602, '0', '120414'], ['33', '23322', 1181513, 1406000, '0', '120414'], ['33', '3522', 421008, 501000, '0', '120414'], ['33', '1197', 25220, 30012, '0', '120414'],
  ['33', '1196', 468898, 557989, '0', '120414'], ['33', '1131', 1310000, 1558900, '0', '120414'],
];

test('PR-210: facturas $11.806.647 + gastos $100.200 = ficha de Obuma $11.906.847', () => {
  assert.equal(gasto(PR210), 11_906_847);
});

test('boletas y boleta exenta van por el total; sin cuenta contable y guías no suman', () => {
  assert.equal(gasto([['39', '1', 1000, 1190, '0', '1'], ['35', '0', 315, 375, '0', '1'], ['38', '0', 30012, 35714, '0', '1']]), 1190 + 375 + 35714);
  assert.equal(gasto([['33', '8512', 187350, 222947, '0', '0'], ['914', '2', 5000, 5950, '0', '0'], ['52', '3', 7000, 8330, '0', '1']]), 0);
  assert.equal(motivoNoSuma(compra(['33', '8512', 187350, 222947, '0', '0'])), 'SIN_CUENTA');
  assert.equal(motivoNoSuma({ compra_tipo_dcto: '33' }), null);   // si Obuma dejara de mandar la cuenta, no se excluye todo
});

const docsProyecto = [
  { tipo: '33', folio: '81251', total: 3129795, neto: 2630080, proveedorNombre: 'PTM', observacion: null, fecha: null },
  { tipo: '61', folio: '9068', total: -3129795, neto: -2630080, proveedorNombre: 'PTM', observacion: null, fecha: null },
  { tipo: '33', folio: '81227', total: 3129795, neto: 2630080, proveedorNombre: 'PTM', observacion: null, fecha: null, anulada: true },
];
const oc = { folio: '4064', proveedor: 'PTM', facturasNeto: [2630080], facturasFolios: ['81251'] };

test('la nota que anula una factura que ninguna OC tiene no se le resta a la OC', () => {
  assert.equal(parejasAnuladas(docsProyecto).size, 2);
  assert.equal(asociarNotasAOc(docsProyecto, [oc]).size, 0);
});

test('si la OC tiene enlazada la factura anulada, su nota sí le resta', () => {
  const notas = asociarNotasAOc(docsProyecto.slice(1), [{ ...oc, facturasFolios: ['81227'] }]);
  assert.equal(notas.get('4064')?.[0].neto, -2630080);
});

test('SKU: el biombo calza aunque la OC lo traiga como 4 u.', () => {
  const lineas = [
    { productoId: '9', codigoComercial: '6026997207', cantidad: 1, subtotal: 2630080, precio: 2630080, mismoProveedor: true },
    { productoId: '1128587', codigoComercial: '6026997212', cantidad: 4, subtotal: 2630080, precio: 657520, mismoProveedor: true },
  ];
  assert.equal(lineaPorSku({ cantidad: 1, subtotal: 2630080, obumaCodigoComercial: '6026997212' }, lineas, new Set()), 1);
  assert.equal(lineaPorSku({ cantidad: 1, subtotal: 2630080, obumaCodigoComercial: '6026997212' }, lineas, new Set([1])), -1);
});

test('SKU genérico de servicio no identifica un producto, ni por su id de Obuma', () => {
  const lineas = [{ productoId: '1076817', codigoComercial: '101', cantidad: 1, subtotal: 5, precio: 5, mismoProveedor: false }];
  assert.equal(lineaPorSku({ cantidad: 1, subtotal: 5, obumaCodigoComercial: '101', obumaProductoId: '1076817' }, lineas, new Set()), -1);
});

test('un SKU que comparten varios productos no sirve para cruzar (candados del negocio 708)', () => {
  const items = [{ cantidad: 1, subtotal: 136975, obumaCodigoComercial: '60264231367' }, { cantidad: 155, subtotal: 356500, obumaCodigoComercial: '60264231367' }];
  const lineas = [{ codigoComercial: '60264231367', cantidad: 155, subtotal: 356500, precio: 2300, mismoProveedor: false }];
  const compartidos = skusCompartidos(items);
  assert.equal(lineaPorSku(items[0], lineas, new Set(), compartidos), -1);
});

test('OC 4069: $595.000 de $809.000 es pagada en parte', () => {
  const r = estadoPagoOc([{ tipo: 'PAGO_TOTAL', monto: 595000 }], { total: 809000, facturas: [{ total: 557989 }, { total: 30012 }, { total: 7000 }, { total: 214000 }] });
  assert.deepEqual([r.estado, r.falta], ['PARTE', 214000]);
  assert.equal(estadoPagoOc([{ tipo: 'PAGO_TOTAL', monto: 595000 }, { tipo: 'SALDO', monto: 214000 }], { total: 809000 }).estado, 'PAGADA');
});

test('redondeos, factura menor que la OC y anticipos', () => {
  assert.equal(estadoPagoOc([{ tipo: 'PAGO_TOTAL', monto: 3876587 }], { total: 3876604 }).estado, 'PAGADA');
  assert.equal(estadoPagoOc([{ tipo: 'PAGO_TOTAL', monto: 900 }], { total: 1000, facturas: [{ total: 900 }, { total: 100, anulada: true }] }).estado, 'PAGADA');
  const ant = (...m: number[]) => m.map(monto => ({ tipo: 'ANTICIPO', monto }));
  assert.equal(estadoPagoOc(ant(5000000, 1505184), { total: 6505184 }).estado, 'PAGADA');   // entera en dos abonos
  const r = estadoPagoOc(ant(5000000, 1505184), { total: 7171419 });                        // la misma, con la OC modificada después
  assert.deepEqual([r.estado, r.falta], ['ANTICIPO', 666235]);
  assert.equal(estadoPagoOc(ant(500), { total: 1000, facturas: [{ total: 500 }] }).estado, 'ANTICIPO');   // factura parcial: falta otra
  assert.equal(estadoPagoOc(ant(500), undefined).estado, 'ANTICIPO');
  assert.equal(estadoPagoOc([{ tipo: 'PAGO_TOTAL', monto: 1 }], undefined).estado, 'PAGADA');   // sin datos de la OC, como antes
  assert.equal(estadoPagoOc([], { total: 1000 }).estado, 'SIN_PAGO');
});
