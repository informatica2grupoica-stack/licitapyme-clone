// «Por qué el costo no es igual»: caso real 3789-30-LE26 / proyecto 210 (cifras del 1-dic-2026) y sus variantes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { desglosarCosto, type DocObuma, type OcCosto } from '../compras-desglose-costo-core';
import { impuestoDeCompra } from '../compras-gasto-proyecto-core';

const fac = (folio: string, neto: number, total: number, impuesto: number | null | 'sin-dato' = 0, extra: Partial<DocObuma> = {}): DocObuma =>
  ({ folio, tipo: '33', proveedorNombre: `P${folio}`, total, neto, observacion: null, ...(impuesto === 'sin-dato' ? {} : { impuesto }), ...extra });
const propio = (monto: number, observacion: string): DocObuma => ({ folio: '0', tipo: '0', proveedorNombre: null, total: monto, neto: monto, observacion, impuesto: 0 });
const oc = (folio: string, neto: number, facturas: [string, number][], extra: Partial<OcCosto> = {}): OcCosto =>
  ({ folio, proveedor: null, neto, facturas: facturas.map(([f, total]) => ({ folio: f, total })), notas: [], ...extra });
const montos = (r: ReturnType<typeof desglosarCosto>) => Object.fromEntries(r.conceptos.map(c => [c.clave, c.monto]));

const combustible = fac('235983', 30876, 49999, 13257);
const sinergia = fac('13324', 3257636, 3876587);
const gastos = [propio(6200, 'COLACIÓN'), propio(4000, 'BOLSAS'), propio(40000, 'SALIDA'), propio(50000, 'HORAS')];
const base = () => ({
  documentos: [combustible, sinergia, ...gastos],
  ocs: [oc('4081', 44133, [['235983', 50000]].map(([f]) => [f as string, 49999])), oc('4062', 3257650, [['13324', 3876587]])],
  gastos: [{ descripcion: 'SALIDA', monto: 40000 }, { descripcion: 'HORAS', monto: 50000 }],
  obuma: 30876 + 3257636 + 100200,
  licitank: 44133 + 3257650 + 90000,
});

test('el 210: impuesto $13.257, redondeo $14, gastos sin registrar −$10.200 y nada sin explicar', () => {
  const r = desglosarCosto(base());
  assert.deepEqual(montos(r), { impuesto: 13257, redondeo: 14, 'obuma-sin-registrar': -10200 });
  assert.equal(r.licitank - r.obuma, 3071);
  assert.equal(r.sinExplicar.monto, 0);
  assert.equal(r.incompleto, null);
});

test('al registrar los dos gastos queda solo impuesto y redondeo (no se cuentan dos veces)', () => {
  const e = base();
  const r = desglosarCosto({ ...e, gastos: [...e.gastos, { descripcion: 'COLACIÓN', monto: 6200 }, { descripcion: 'BOLSAS', monto: 4000 }], licitank: e.licitank + 10200 });
  assert.deepEqual(montos(r), { impuesto: 13257, redondeo: 14 });
  assert.equal(r.sinExplicar.monto, 0);
});

test('impuesto en la factura que la orden no incluye: alerta, sin sumarlo', () => {
  const r = desglosarCosto({ documentos: [combustible], ocs: [oc('1', 30876, [['235983', 49999]])], gastos: [], obuma: 30876, licitank: 30876 });
  assert.deepEqual(r.conceptos, []);
  assert.equal(r.sinExplicar.monto, 0);
  assert.match(r.alertas[0], /ni Licitank ni el proyecto lo suman/);
});

test('una diferencia que el impuesto no demuestra queda sin explicar, no se fuerza a cero', () => {
  const r = desglosarCosto({ documentos: [fac('9', 1000, 1190)], ocs: [oc('1', 6000, [['9', 1190]])], gastos: [], obuma: 1000, licitank: 6000 });
  assert.deepEqual(r.conceptos, []);
  assert.equal(r.sinExplicar.monto, 5000);
  assert.match(r.sinExplicar.detalle[0], /OC 1/);
});

test('copia sin el dato del impuesto: desglose incompleto y la diferencia no se atribuye', () => {
  const r = desglosarCosto({ documentos: [fac('235983', 30876, 49999, 'sin-dato')], ocs: [oc('4081', 44133, [['235983', 49999]])], gastos: [], obuma: 30876, licitank: 44133 });
  assert.match(r.incompleto!, /Actualizar/);
  assert.equal(r.sinExplicar.monto, 13257);
});

test('orden sin factura, factura sin orden, orden propia, gasto solo en Licitank y nota de crédito', () => {
  const r = desglosarCosto({
    documentos: [fac('5', 700, 833), fac('N1', -200, -238, 0, { tipo: '61' })],
    ocs: [oc('1', 1000, []), oc('MP-1', 3000, [], { propia: true })], gastos: [{ descripcion: 'flete', monto: 450 }], obuma: 500, licitank: 4450,
  });
  assert.deepEqual(montos(r), { 'oc-sin-factura': 1000, 'orden-propia': 3000, 'factura-sin-oc': -500, 'solo-licitank': 450 });
  assert.equal(r.sinExplicar.monto, 0);
});

test('factura anulada con su nota suma cero; factura sin cuenta contable y unidades de otro negocio', () => {
  const r = desglosarCosto({
    documentos: [fac('A', 900, 1071, 0, { proveedorNombre: 'X', anulada: true }), fac('N', -900, -1071, 0, { tipo: '61', proveedorNombre: 'X' }), fac('7', 2000, 2380)],
    ocs: [oc('1', 800, [['SC', 952]]), oc('2', 1500, [['7', 2380]], { excluidoNeto: 500 })], gastos: [], foliosSinCuenta: ['SC'], obuma: 2000, licitank: 2300,
  });
  assert.deepEqual(montos(r), { 'sin-cuenta': 800, 'unidades-ajenas': -500 });
  assert.equal(r.sinExplicar.monto, 0);
});

test('impuesto adicional: solo cuando el total de la factura calza', () => {
  const c = (adic: string, cred: string, total: string) => ({ compra_tipo_dcto: '33', compra_neto: '30078', compra_total_exento: '0', compra_iva: '5715', compra_impuestos_adicionales: adic, compra_impuestos_adicionales_concredito: cred, compra_total: total });
  assert.deepEqual(impuestoDeCompra(c('0', '0', '35793')), { impuesto: 0, conCredito: 0 });
  assert.deepEqual(impuestoDeCompra(c('10395', '10395', '46188')), { impuesto: 10395, conCredito: 10395 });   // el crédito viene DENTRO del adicional
  assert.deepEqual(impuestoDeCompra(c('0', '643', '36436')), { impuesto: 643, conCredito: 643 });            // o viene solo
  assert.deepEqual(impuestoDeCompra(c('10395', '100', '46288')), { impuesto: 10495, conCredito: 100 });      // o aparte
  assert.equal(impuestoDeCompra(c('0', '1', '99999')).impuesto, null);
  assert.equal(impuestoDeCompra({ compra_tipo_dcto: '33', compra_total: '10' }).impuesto, null);            // Obuma no mandó los campos
  assert.equal(impuestoDeCompra({ ...c('10395', '0', '46188'), compra_tipo_dcto: '39' }).impuesto, 0);      // boleta: ya va por el total
});
