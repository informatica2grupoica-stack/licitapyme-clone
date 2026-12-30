import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avanceDePagos } from '../avance-pagos-core';
import { cuadroInicial, cuadrosDePago, cuantosEn, sinMandarDe } from '../cuadros-pago-core';

let id = 0;
const oc = (folio: string, total: number | null) => ({ folio, total, proveedorNombre: `Proveedor ${folio}`, facturas: [] });
const pago = (ocFolio: string, monto: number) => ({ id: ++id, ocFolio, proveedorNombre: 'Alguien', tipo: 'ANTICIPO', monto, fecha: '2026-12-21', archivoUrl: 'banco:1', archivoNombre: 'Banco Security' });
const sol = (ocFolio: string, estado: string, monto: number, pagado = 0) => ({ ocFolio, estado, monto, pagado });
const folios = (l: { folio: string }[]) => l.map(o => o.folio).sort();

test('cada cuadro lista las órdenes que tienen plata ahí, y la lista suma el monto del cuadro', () => {
  const sols = [sol('1', 'POR_REVISAR', 300_000), sol('2', 'SUBIDO', 1_000), sol('4', 'DEVUELTO', 50_000)];
  const a = avanceDePagos([oc('1', 1_000_000), oc('2', 457_830), oc('3', 200_000), oc('4', 90_000)], [pago('1', 700_000), pago('3', 200_000)], sols, []), c = cuadrosDePago(a, sols);
  assert.deepEqual([c.subir.length, c.proceso.length, folios(c.completas), folios(c.enParte), folios(c.sin)], [1, 1, ['3'], ['1'], ['2', '4']]);
  assert.equal(c.sin.reduce((s, o) => s + sinMandarDe(o), 0), a.sinMandar);
  assert.equal([...c.completas, ...c.enParte].reduce((s, o) => s + o.pagado, 0), a.pagado);
  assert.deepEqual(cuantosEn(c), { subir: 1, proceso: 1, pagado: 2, sin: 2 });
});

test('lo que mandó otra persona se muestra como orden, no se esconde', () => {
  const todas = [sol('1', 'POR_REVISAR', 100_000), sol('2', 'SUBIDO', 100_000)], a = avanceDePagos([oc('1', 100_000), oc('2', 100_000)], [], todas, []);
  const c = cuadrosDePago(a, [todas[0]]);
  assert.deepEqual([folios(c.subirAjenas), folios(c.procesoAjenas), cuantosEn(c).proceso], [[], ['2'], 1]);
});

test('ninguna orden con plata queda fuera: anulada con pagos, y sin total en Obuma', () => {
  const a = avanceDePagos([oc('1', null)], [pago('8', 30_000)], [], []), c = cuadrosDePago(a, []);
  assert.deepEqual([folios(c.completas), folios(c.sin)], [['8'], ['1']]);
});

test('se abre donde hay algo por hacer', () => {
  assert.equal(cuadroInicial({ subir: 1, proceso: 2, pagado: 3, sin: 1 }), 'subir');
  assert.equal(cuadroInicial({ subir: 0, proceso: 0, pagado: 3, sin: 1 }), 'sin');
  assert.equal(cuadroInicial({ subir: 0, proceso: 0, pagado: 3, sin: 0 }), 'pagado');
});
