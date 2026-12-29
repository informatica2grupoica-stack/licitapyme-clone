import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agrupar, clasificar, resumir, sinRepetidos, type MovimientoGuardado, type OcConciliada } from '../conciliacion-core';

let n = 0;
const tef = (cargo: number, asunto: string, x: Partial<MovimientoGuardado> = {}, rut = '761234567'): MovimientoGuardado => ({
  id: ++n, fecha: '2026-12-01', banco: 'security', descripcion: `TRANSFERENCIA A BCI PARA Metalurgica Hund SpA · RUT ${rut} · Asunto: ${asunto}`, cargo, documento: '1', pagoId: null, ocFolio: null, negocioId: null, ...x,
});
const pagada = (cargo: number, folio: string, x: Partial<MovimientoGuardado> = {}, rut?: string) => tef(cargo, `OC ${folio}`, { pagoId: 9, ocFolio: folio, negocioId: 5, ...x }, rut);
const oc = (folio: string, x: Partial<OcConciliada> = {}): OcConciliada => ({
  folio, proveedor: 'Metalurgica Hund', rut: '76.123.456-7', fecha: '2026-11-20', total: 1000000, anulada: false, licitacion: '2908-16-LE26', proyecto: 'PR-1', negocioId: 5, negocioNombre: 'Camillas',
  facturas: [{ id: '1', folio: '77', fecha: '2026-12-02', total: 1000000, vigente: 1000000 }], posibles: [], ...x,
});
const mapa = (...l: OcConciliada[]) => new Map(l.map(o => [o.folio, o]));
const uno = (m: MovimientoGuardado, o: OcConciliada) => clasificar([m], mapa(o))[0];

test('pago confirmado con orden y factura que calzan: con respaldo', () => {
  const e = uno(pagada(1000000, '4001'), oc('4001'));
  assert.equal(e.estado, 'RESPALDADO'); assert.deepEqual(e.falta, []);
});
test('nombra la orden pero nadie confirmó: no cuenta como respaldado', () => assert.equal(uno(tef(1000000, 'OC 4001 PR 1'), oc('4001')).estado, 'POR_CONFIRMAR'));
test('confirmado sin factura, o con la factura anulada por nota de crédito: falta la factura', () => {
  assert.equal(uno(pagada(1000000, '4001'), oc('4001', { facturas: [] })).estado, 'SIN_FACTURA');
  assert.equal(uno(pagada(1000000, '4001'), oc('4001', { facturas: [{ id: '1', folio: '77', fecha: '2026-12-02', total: 1000000, vigente: 0 }] })).estado, 'SIN_FACTURA');
});
test('una factura que calza con varias órdenes no prueba nada, pero se menciona', () => {
  const e = uno(pagada(1000000, '4001'), oc('4001', { facturas: [], posibles: ['88'] }));
  assert.equal(e.estado, 'SIN_FACTURA'); assert.match(e.falta.join(), /88/);
});
test('RUT distinto, orden anulada o pagado de más: no cuadra', () => {
  assert.equal(uno(pagada(1000000, '4001', {}, '111111111'), oc('4001')).estado, 'NO_CUADRA');
  assert.equal(uno(pagada(1000000, '4001'), oc('4001', { anulada: true })).estado, 'NO_CUADRA');
  const dos = clasificar([pagada(1000000, '4001'), pagada(1000000, '4001', { fecha: '2026-10-01' })], mapa(oc('4001')));
  assert.ok(dos.every(e => e.estado === 'NO_CUADRA')); assert.match(dos[0].falta.join(), /\$1\.000\.000 más que lo facturado/);
});
test('anticipo y saldo que suman la factura: ambos con respaldo', () => assert.ok(clasificar([pagada(400000, '4001'), pagada(600000, '4001')], mapa(oc('4001'))).every(e => e.estado === 'RESPALDADO')));
test('sin orden: débito, asunto mudo y orden que no existe', () => {
  const deb = tef(20000, '', { descripcion: 'COMPRA CON DÉBITO EN COPEC CL', banco: 'bancoestado' });
  const r = clasificar([deb, tef(5000, 'pago varios'), tef(7000, 'OC 9999')], mapa(oc('4001')));
  assert.ok(r.every(e => e.estado === 'SIN_OC')); assert.equal(r[0].aQuien, 'COPEC CL'); assert.ok(r[0].debito); assert.match(r[2].falta[0], /9999/);
});
test('traspaso a una empresa propia: aparte, sin contarlo como falta de respaldo; si nombra una orden, sigue siendo una compra', () => {
  const propios = new Set(['769999999']), ocs = mapa(oc('4001'));
  const r = clasificar([tef(800000, 'traspaso interno', {}, '769999999'), tef(1000000, 'OC 4001', {}, '769999999'), tef(5000, 'varios')], ocs, propios);
  assert.deepEqual(r.map(e => e.estado), ['TRASPASO', 'POR_CONFIRMAR', 'SIN_OC']);
  const s = resumir(r); assert.equal(s.traspasos, 800000); assert.equal(s.sinRespaldo, 1005000); assert.equal(s.total, s.conRespaldo + s.sinRespaldo + s.traspasos);
  assert.equal(agrupar(r, ocs).find(g => g.tipo === 'TRASPASO')!.resumen.total, 800000);
});
test('la fila antigua y su transferencia se cuentan una sola vez', () => {
  const vieja: MovimientoGuardado = { ...pagada(500000, '4001'), fecha: '2026-12-03', descripcion: 'TRANSFERENCIA A BCI PARA Metalurgica Hund SpA' };
  const r = sinRepetidos([vieja, tef(500000, 'OC 4001')]);
  assert.equal(r.length, 1); assert.equal(r[0].pagoId, 9); assert.match(r[0].descripcion, /RUT/);
  assert.equal(sinRepetidos([vieja]).length, 1);                            // sin gemela se conserva: hay un pago confirmado
  assert.equal(sinRepetidos([{ ...vieja, pagoId: null }, pagada(500000, '4001')]).length, 1);   // su transferencia ya está
  assert.equal(sinRepetidos([{ ...vieja, pagoId: null }]).length, 1);       // sin gemela no se esconde
  const compra = { ...vieja, pagoId: null, ocFolio: null, descripcion: 'COMPRA COPEC ASISTIDO' };
  assert.equal(sinRepetidos([compra]).length, 1); assert.equal(clasificar([compra], mapa())[0].aQuien, 'COPEC ASISTIDO');
});
test('por licitación: ningún peso se pierde y lo que no tiene orden queda aparte', () => {
  const ocs = mapa(oc('4001'), oc('4002', { licitacion: null }), oc('4003', { licitacion: null, proyecto: null }));
  const eg = clasificar([pagada(1000000, '4001'), pagada(300000, '4002'), pagada(200000, '4003'), tef(5000, 'varios')], ocs);
  const g = agrupar(eg, ocs);
  assert.deepEqual(g.map(x => x.tipo).sort(), ['LICITACION', 'OC_SUELTA', 'PROYECTO', 'SIN_OC']);
  assert.equal(g.reduce((s, x) => s + x.resumen.total, 0), resumir(eg).total);
  assert.equal(g[0].tipo, 'SIN_OC');                                        // lo que más falta respaldar, primero
});
