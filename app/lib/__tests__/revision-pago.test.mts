import test from 'node:test';
import assert from 'node:assert/strict';
import { avisosDeRevision, cambioDireccion, pendientesDe, reclamarHasta, type FacturaVista } from '../revision-pago-core';

type D = Parameters<typeof avisosDeRevision>[0];
const f = (folio: number, x: Partial<FacturaVista> = {}): FacturaVista => ({ id: `d${folio}`, tipo: '33', folio, fecha: '2026-12-20', total: 100_000, oc: null, anulada: false, ...x });
const base: D = { folioOc: '4000', monto: 100_000, totalOc: 100_000, extranjero: false, deOc: [{ id: 'd1000', folio: '1000', total: 100_000 }], recibidas: [f(1000, { oc: '4000' })], otrosPagos: [], desde: '2026-12-22', direccion: { antes: null, ahora: null } };
const ids = (x: Partial<D> = {}) => avisosDeRevision({ ...base, ...x }).map(a => a.id);
const con = (...otras: FacturaVista[]) => ({ recibidas: [f(1000, { oc: '4000' }), ...otras] });

test('factura normal: nada que revisar', () => assert.deepEqual(ids(), []));
test('sin factura: se revisa, salvo proveedor extranjero', () => {
  assert.deepEqual(ids({ deOc: [], recibidas: [] }), ['sin-factura']);
  assert.deepEqual(ids({ deOc: [], recibidas: [], extranjero: true }), []);
});
test('factura casi igual y cercana: posible repetida', () => {
  assert.deepEqual(ids(con(f(1001, { total: 100_900 }))), ['repetida:1000-1001']);
  assert.deepEqual(ids(con(f(1001, { total: 102_000 }))), [], 'más de 1 % de diferencia');
  assert.deepEqual(ids(con(f(990, { fecha: '2026-11-01' }))), [], 'más de 30 días');
  assert.deepEqual(ids(con(f(1001, { anulada: true }))), [], 'anulada con nota de crédito');
  assert.deepEqual(ids(con(f(1001, { oc: '3999' }))), [], 'es de otra orden');
  assert.deepEqual(ids(con(f(1001, { tipo: '34' }))), [], 'otro tipo de documento');
});
test('dos facturas iguales de la misma orden: solo si juntas pasan de su total', () => {
  const dos = { ...con(f(1001, { oc: '4000' })), deOc: [...base.deOc, { id: 'd1001', folio: '1001', total: 100_000 }] };
  assert.deepEqual(ids({ ...dos, totalOc: 200_000 }), []);
  assert.deepEqual(ids(dos), ['mayor:200000', 'repetida:1000-1001'], 'una sola vez, aunque se miren las dos');
});
test('folio bajo, fuera de orden y salto', () => {
  const n = (folio: number, ...antes: FacturaVista[]) => avisosDeRevision({ ...base, deOc: [{ id: `d${folio}`, folio: String(folio), total: 100_000 }], recibidas: [f(folio, { oc: '4000' }), ...antes] }).map(a => a.corto);
  assert.deepEqual(n(26), ['folio bajo']);
  assert.deepEqual(n(1000, f(1500, { fecha: '2026-11-01', total: 5 })), ['folio fuera de orden']);
  const historia = [f(1000, { fecha: '2026-09-01', total: 5 }), f(1100, { fecha: '2026-11-30', total: 5 })];
  assert.deepEqual(n(1125, ...historia), []);
  assert.deepEqual(n(9000, ...historia), ['salto de folio']);
});
test('otro pago casi igual al mismo proveedor, por otra orden', () => {
  const p = (ocFolio: string, monto = 100_000, fecha = '2026-12-15') => ({ otrosPagos: [{ ocFolio, monto, fecha }] });
  assert.deepEqual(ids(p('3999')), ['pago:3999']);
  assert.deepEqual([ids(p('4000')), ids(p('3999', 50_000)), ids(p('3999', 100_000, '2026-10-01'))], [[], [], []]);
});
test('dirección: la misma escrita distinto no cuenta', () => {
  assert.equal(cambioDireccion('SAN IGNACIO #080, SANTIAGO', 'SAN IGNACIO #80, QUILICURA'), false);
  assert.equal(cambioDireccion('LA MARTINA 455 LC2 - LC3', 'LA MARTINA 455 - PUDAHUEL'), false);
  assert.equal(cambioDireccion('LIRA 669, SANTIAGO', 'ARGOMEDO 363, SANTIAGO'), true);
  assert.equal(cambioDireccion(null, 'ARGOMEDO 363'), false);
});
test('lo revisado no se vuelve a pedir, pero lo nuevo sí', () => {
  const a = avisosDeRevision({ ...base, ...con(f(1001)), otrosPagos: [{ ocFolio: '3999', monto: 100_000, fecha: '2026-12-15' }] });
  assert.equal(pendientesDe(a, null).length, 2);
  assert.deepEqual(pendientesDe(a, { porNombre: 'John', at: '', avisos: ['repetida:1000-1001'] }).map(x => x.id), ['pago:3999']);
});
test('plazo para reclamar: 8 días desde el SII, o desde la emisión', () => {
  assert.equal(reclamarHasta([{ fecha: '2026-12-24', recibidaSii: '2026-12-26 10:00:00' }], '2026-12-30'), '2027-01-03');
  assert.equal(reclamarHasta([{ fecha: '2026-12-24', recibidaSii: null }], '2026-12-30'), '2027-01-01');
  assert.equal(reclamarHasta([{ fecha: '2026-12-01', recibidaSii: null }], '2026-12-30'), null);
});
