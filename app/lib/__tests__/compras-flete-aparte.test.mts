// El flete de la cotización va aparte, con casilla (dueño, 28-dic-2026). Caso real: Hoffens (622) cobra $268.980 de flete por su cotización.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fletesDeCompra, cambiarFleteEnDetalle, fleteParaOrden, type ItemConFlete } from '../compras-flete-core';
import { fletePorSumar, CONCEPTO_DESPACHO } from '../compras-precio-vs-costeo';
import { separarPorCotizacion } from '../compras-oc-cotizacion-core';

const hoffens = (extra: Partial<ItemConFlete> = {}): ItemConFlete =>
  ({ cotizacionId: 622, proveedor: 'Hoffens', incluyeFlete: false, fleteMonto: 268980, fleteElegido: true, despachoModalidad: 'PROVEEDOR', ...extra });
const antes = (proveedor: string, fleteMonto: number | null, extra: Partial<ItemConFlete> = {}): ItemConFlete =>
  ({ cotizacionId: 1, proveedor, incluyeFlete: false, fleteMonto, fleteElegido: null, ...extra });

test('el flete se suma entero y una sola vez, se compren uno o varios productos', () => {
  assert.equal(fletesDeCompra([hoffens()]).costo, 268980);
  assert.deepEqual(fletesDeCompra([hoffens(), hoffens(), hoffens()]), { costo: 268980, sinConfirmar: false, viajes: 0 });
});

test('desmarcado suma $0, no queda «sin confirmar» y el viaje pasa a ser nuestro', () => {
  assert.deepEqual(fletesDeCompra([hoffens({ fleteElegido: false })]), { costo: 0, sinConfirmar: false, viajes: 1 });
});

test('dos cotizaciones del mismo proveedor: cada una con su flete y su casilla', () => {
  assert.equal(fletesDeCompra([hoffens(), hoffens({ cotizacionId: 700, fleteMonto: 10000 })]).costo, 278980);
  assert.equal(fletesDeCompra([hoffens(), hoffens({ cotizacionId: 700, fleteMonto: 10000, fleteElegido: false })]).costo, 268980);
});

test('cotizaciones de antes: igual que siempre (uno por proveedor, el incluido no suma, el servicio no cuenta)', () => {
  assert.deepEqual(fletesDeCompra([antes('A', null), antes('A', 5000), antes('A', 9000), antes('B', null), antes('C', 7000, { incluyeFlete: true }), antes('D', 3000, { esServicio: true })]),
    { costo: 5000, sinConfirmar: true, viajes: 2 });
  assert.deepEqual(fletesDeCompra([antes('A', 0)]), { costo: 0, sinConfirmar: false, viajes: 1 });
});

test('cambiar la casilla actualiza la compra elegida; una cotización de antes no se mueve', () => {
  const compra = [hoffens(), hoffens(), antes('B', 5000, { cotizacionId: 9 })];
  const r = cambiarFleteEnDetalle(compra, 622, false);
  assert.equal(r.diferencia, -268980);
  assert.equal(cambiarFleteEnDetalle(r.porProducto, 622, true).diferencia, 268980);
  assert.deepEqual(cambiarFleteEnDetalle(compra, 9, false).porProducto, compra);
});

test('total de la cotización: marcado suma, desmarcado no, y el repartido de antes no se cuenta dos veces', () => {
  const items = [{ adicionales: [] }];
  assert.equal(fletePorSumar({ fleteMonto: 268980, fleteElegido: true, items }), 268980);
  assert.equal(fletePorSumar({ fleteMonto: 268980, fleteElegido: false, items }), 0);
  assert.equal(fletePorSumar({ fleteMonto: 268980, fleteElegido: null, items: [{ adicionales: [{ concepto: CONCEPTO_DESPACHO }] }] }), 0);
});

test('orden de compra: el flete de cada cotización una vez, y nunca el que ya salió en otra orden', () => {
  const it = (id: number, flete: number | null) => ({ cotizacion: { id, flete } });
  assert.equal(fleteParaOrden([it(622, 268980), it(622, 268980), it(700, 10000)]), 278980);
  assert.equal(fleteParaOrden([it(622, 268980), it(700, 10000)], new Set([622])), 10000);
  assert.equal(fleteParaOrden([it(622, null), { cotizacion: null }]), null);
});

test('al separar por cotización, la compra rápida no se lleva el flete de la cotización', () => {
  const cotizacion = { id: 622, numero: 1, moneda: null, tipoCambio: null, flete: 268980 };
  const r = separarPorCotizacion([{ proveedorNombre: 'Hoffens', subtotal: 0, fleteSugerido: 268980, fleteDirecta: null,
    items: [{ productoId: 1, descripcion: 'Tubo', subtotal: 1, cotizacion }, { productoId: 2, descripcion: 'Llave', subtotal: 1, compraRapida: true }] }]);
  assert.deepEqual(r.map(t => t.fleteSugerido), [268980, null]);
});
