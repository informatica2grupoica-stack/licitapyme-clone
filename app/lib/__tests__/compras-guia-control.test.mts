import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlarGuia, aplicarCantidades, idExternoGuia, guiasNuevasDesdeElBorrador } from '../compras-guia-control-core';

const tinetas = (cantidad: number) => [{ codigo: '60264231349', nombre: 'PINTURA DECK 20L', cantidad }];
const guia = (folio: string, cantidad: number) => ({ folio, fecha: '2026-10-23', neto: cantidad * 302940, lineas: tinetas(cantidad) });
const base = { ocClienteNeto: 25749900, compradoPorCodigo: { '60264231349': 85 } };
const nueva = (cantidad: number) => ({ neto: cantidad * 302940, esVenta: true, lineas: tinetas(cantidad) });

test('sin guías previas se puede crear', () => {
  assert.deepEqual(controlarGuia({ ...base, existentes: [], nueva: nueva(85) }).bloqueos, []);
});

test('609 real: la tercera guía parcial (45) cabe después de 20 + 20', () => {
  const r = controlarGuia({ ...base, existentes: [guia('1901', 20), guia('1904', 20)], nueva: nueva(45) });
  assert.deepEqual(r.bloqueos, []);
  assert.equal(r.netoPendiente, 25749900 - 40 * 302940);
});

test('609 real: con las tres emitidas, una más se bloquea por monto y por cantidad', () => {
  const r = controlarGuia({ ...base, existentes: [guia('1901', 20), guia('1904', 20), guia('1914', 45)], nueva: nueva(20) });
  assert.equal(r.bloqueos.length, 2);
  assert.match(r.bloqueos[0], /1901, 1904, 1914/);
  assert.match(r.bloqueos[1], /ya se despacharon 85/);
});

test('repetir la guía completa de una licitación entregada se bloquea (4179-31-LE26, guía 1879)', () => {
  const r = controlarGuia({ ocClienteNeto: 17480000, compradoPorCodigo: {}, existentes: [{ folio: '1879', fecha: '2026-08-20', neto: 17480000, lineas: [] }], nueva: { neto: 17480000, esVenta: true, lineas: [] } });
  assert.match(r.bloqueos[0], /Se pasaría de lo vendido/);
});

test('con guías previas y sin OC del cliente no se puede saber cuánto falta: se bloquea', () => {
  const r = controlarGuia({ ...base, ocClienteNeto: null, existentes: [guia('1901', 20)], nueva: nueva(1) });
  assert.match(r.bloqueos[0], /no está registrada la OC/);
});

test('si no se puede leer el detalle de una guía previa, se bloquea', () => {
  const r = controlarGuia({ ...base, existentes: [{ ...guia('1901', 20), lineas: null }], nueva: nueva(20) });
  assert.match(r.bloqueos[0], /No se pudo leer el detalle/);
});

test('un traslado que no es venta no se compara contra lo vendido', () => {
  const r = controlarGuia({ ...base, existentes: [guia('1914', 85)], nueva: { ...nueva(5), esVenta: false } });
  assert.deepEqual(r.bloqueos, []);
  assert.equal(r.existentes.length, 1);
});

const oc4026 = [{ clave: 'a', nombre: 'BASURERO 1.100 L', cantidad: 200 }, { clave: 'b', nombre: 'SERIGRAFIA', cantidad: 1 }];

test('guía parcial: 155 basureros y sin la serigrafía', () => {
  const r = aplicarCantidades(oc4026, { a: '155', b: 0 });
  assert.deepEqual([r.incluidas.map(l => [l.clave, l.cantidad, l.cantidadOc]), r.quitadas.map(l => l.clave), r.errores], [[['a', 155, 200]], ['b'], []]);
});

test('sin cambios va la OC completa', () => {
  assert.deepEqual(aplicarCantidades(oc4026, {}).incluidas.map(l => l.cantidad), [200, 1]);
});

test('no deja pasar la cantidad de la OC, ni vacíos, ni una guía sin líneas', () => {
  assert.match(aplicarCantidades(oc4026, { a: 201 }).errores[0], /la OC trae 200/);
  assert.equal(aplicarCantidades(oc4026, { a: '' }).errores.length, 1);
  assert.equal(aplicarCantidades(oc4026, { a: -3 }).errores.length, 1);
  assert.match(aplicarCantidades(oc4026, { a: 0, b: 0 }).errores[0], /al menos una línea/);
});

test('el identificador es estable y cambia con cada guía emitida', () => {
  assert.equal(idExternoGuia(609, '4003', 2), 'LK-GD-609-4003-3');
  assert.equal(idExternoGuia(609, '4003', 2), idExternoGuia(609, '4003', 2));
});

test('una guía hecha a mano entre el borrador y el envío se detecta', () => {
  assert.deepEqual(guiasNuevasDesdeElBorrador(['1901'], ['1901', '1904']), ['1904']);
  assert.deepEqual(guiasNuevasDesdeElBorrador(['1901'], ['1901']), []);
});
