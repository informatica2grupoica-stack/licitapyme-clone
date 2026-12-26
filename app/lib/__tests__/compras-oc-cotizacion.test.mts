import { test } from 'node:test';
import assert from 'node:assert/strict';
import { separarPorCotizacion, motivoNoEmitirPorCotizacion, proveedoresRenombrados, type ItemCotizado } from '../compras-oc-cotizacion-core';

const cot = (id: number, numero: number, extra: Partial<{ moneda: string; tipoCambio: number; flete: number }> = {}) => ({ id, numero, moneda: null, tipoCambio: null, flete: null, ...extra });
const item = (productoId: number, c: ReturnType<typeof cot> | null, extra: Partial<ItemCotizado> = {}): ItemCotizado =>
  ({ productoId, descripcion: `Producto ${productoId} - detalle`, subtotal: 1000 * productoId, estadoLinea: 'APROBADA', cotizacion: c, ...extra });
const prov = (items: ItemCotizado[], extra: Record<string, unknown> = {}) =>
  ({ proveedorNombre: 'ACME', items, subtotal: 0, fleteSugerido: 999 as number | null, monedaCotizacion: null as string | null, tipoCambioCotizacion: null as number | null, yaCreada: null as unknown, ocRealObuma: null as unknown, ...extra });

test('cada cotización del proveedor queda en su tarjeta, con su flete y su moneda; la compra rápida aparte', () => {
  const r = separarPorCotizacion([prov([item(1, cot(10, 1, { flete: 5000 })), item(2, cot(11, 2, { moneda: 'USD', tipoCambio: 950 })), item(3, cot(10, 1, { flete: 5000 })), item(4, cot(10, 1), { compraRapida: true })])]);
  assert.deepEqual(r.map(t => [t.clave, t.items.map(i => i.productoId), t.subtotal, t.fleteSugerido, t.monedaCotizacion]), [
    ['ACME#10', [1, 3], 4000, 5000, null], ['ACME#11', [2], 2000, null, 'USD'], ['ACME#sin', [4], 4000, 999, null],
  ]);
});

test('una tarjeta con OC emitida no se parte', () => {
  const r = separarPorCotizacion([prov([item(1, cot(10, 1)), item(2, cot(11, 2))], { yaCreada: { folio: '1' } })]);
  assert.equal(r.length, 1);
  assert.equal(r[0].cotizacion, null);
});

const sinCompuertas = { compraAprobada: false, margenEstado: null, margen: { margenPct: 31.5 }, minimo: 20 };

test('con los productos aprobados y el margen sobre el mínimo se puede emitir', () => {
  assert.equal(motivoNoEmitirPorCotizacion([item(1, cot(10, 1)), item(2, cot(10, 1))], sinCompuertas), null);
});

test('no se mezclan cotizaciones ni entra lo que no aprobó el jefe', () => {
  assert.match(motivoNoEmitirPorCotizacion([item(1, cot(10, 1)), item(2, cot(11, 2))], sinCompuertas)!, /una sola cotización/);
  assert.match(motivoNoEmitirPorCotizacion([item(1, cot(10, 1), { estadoLinea: 'SIN_DECIDIR' })], sinCompuertas)!, /apruebe: «Producto 1»/);
  assert.match(motivoNoEmitirPorCotizacion([item(1, null)], sinCompuertas)!, /sin cotización identificada/);
  // Con la compra completa aprobada no hace falta decidir línea por línea, pero lo rechazado sigue fuera.
  assert.equal(motivoNoEmitirPorCotizacion([item(1, cot(10, 1), { estadoLinea: null })], { ...sinCompuertas, compraAprobada: true }), null);
  assert.match(motivoNoEmitirPorCotizacion([item(1, cot(10, 1), { estadoLinea: 'RECHAZADA' })], { ...sinCompuertas, compraAprobada: true })!, /apruebe/);
});

test('bajo el 20 %, sin costo conocido o rechazado, el margen se aprueba aparte', () => {
  const items = [item(1, cot(10, 1))];
  const bajo = { ...sinCompuertas, margen: { margenPct: 12.4 } };
  assert.match(motivoNoEmitirPorCotizacion(items, bajo)!, /12,4 %.*mínimo 20/);
  assert.equal(motivoNoEmitirPorCotizacion(items, { ...bajo, margenEstado: 'APROBADA' }), null);
  assert.match(motivoNoEmitirPorCotizacion(items, { ...sinCompuertas, margen: { margenPct: 60, fueraDelEscenario: [{ descripcion: 'Mesa', costo: null }] } })!, /sin costo: «Mesa»/);
  assert.match(motivoNoEmitirPorCotizacion(items, { ...sinCompuertas, margen: null })!, /No se puede calcular/);
  assert.match(motivoNoEmitirPorCotizacion(items, { ...sinCompuertas, margenEstado: 'RECHAZADA' })!, /rechazó el margen/);
});

test('cotización renombrada después de elegir la compra (1356): el producto sigue a su cotización; un nombre vigente no se toca', () => {
  const comparable = (n: string) => n.toUpperCase().replace(/[^A-Z0-9]+/g, '');
  const cotizaciones = [{ id: 407, proveedor_nombre: 'DIMACO SAC' }, { id: 435, proveedor_nombre: 'INGAP' }];
  const comprados = [
    { productoId: 721, proveedor: 'DIMACO SpA.' },   // renombrada
    { productoId: 684, proveedor: 'Ingap' },         // su nombre sigue vigente aunque la clave apunte a otra
    { productoId: 999, proveedor: 'Otro' },          // sin cotización elegida: no se adivina
  ];
  assert.deepEqual([...proveedoresRenombrados(comprados, { 721: 407, 684: 407 }, cotizaciones, comparable)], [[721, { antes: 'DIMACO SpA.', ahora: 'DIMACO SAC' }]]);
});
