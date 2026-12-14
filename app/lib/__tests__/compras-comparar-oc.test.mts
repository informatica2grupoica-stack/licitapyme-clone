import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unirFactura, totalEtapa, partirIva, type FilaComparacion } from '../compras-comparar-oc-core';

const celda = (cantidad: number, precio: number) => ({ cantidad, precio, monto: cantidad * precio });
const fila = (producto: string, oc: ReturnType<typeof celda>, costeo: ReturnType<typeof celda> | null): FilaComparacion =>
  ({ producto, sku: null, costeo, cotizacion: oc, oc, factura: null });

// OC 4056 (2736-44-LE26): dos colchones iguales, el despacho sin costo en el costeo.
const filas = [fila('colchón 1 plaza', celda(100, 33613), celda(100, 33613)), fila('colchón 1,5', celda(100, 33613), celda(100, 33613)), fila('despacho', celda(1, 84115), null)];

test('la factura se une por cantidad y precio; lo que no calza queda aparte', () => {
  const r = unirFactura(filas, [
    { descripcion: 'A', cantidad: 100, precio: 33613, monto: 3361300 },
    { descripcion: 'B', cantidad: 100, precio: 33613, monto: 3361300 },
    { descripcion: 'DESPACHO', cantidad: 1, precio: 84115, monto: 84115 },
    { descripcion: 'otro cargo', cantidad: 2, precio: 500, monto: 1000 },
  ]);
  assert.deepEqual(r.map(f => f.factura?.monto), [3361300, 3361300, 84115, 1000]);
  assert.equal(r[3].producto, 'otro cargo');
  assert.equal(filas[0].factura, null); // no modifica la entrada
});

test('combustible: la factura en litros calza por el monto', () => {
  const r = unirFactura([fila('combustible', celda(1, 34318), null), fila('impuesto específico', celda(1, 17138), null)],
    [{ descripcion: 'Gasolina 93', cantidad: 36.19, precio: 948.273, monto: 34318 }]);
  assert.equal(r.length, 2);
  assert.equal(r[0].factura?.monto, 34318);
  assert.equal(r[1].factura, null);
});

test('totales por etapa y reparto del IVA', () => {
  assert.deepEqual(totalEtapa(filas, 'costeo'), { neto: 6722600, faltan: 1 });
  assert.deepEqual(totalEtapa(filas, 'cotizacion'), { neto: 6806715, faltan: 0 });
  assert.deepEqual(partirIva(12074991, { neto: 10147051, total: 12074991 }), { neto: 10147051, iva: 1927940 });
});
