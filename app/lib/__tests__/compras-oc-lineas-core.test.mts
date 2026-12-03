import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emparejarLineasOc } from '../compras-oc-lineas-core';

const item = (descripcion: string, cantidad: number, precioUnitario: number, cod: string) => ({ descripcion, cantidad, precioUnitario, obumaProductoId: null, obumaCodigoComercial: cod });
const linea = (nombre: string, cantidad: number, precio: number, cod: string) => ({ nombre, cantidad, precio, productoId: '0', codigoComercial: cod });

test('296: con SKU compartido, la línea que queda va al producto de su nombre, no al primero de la lista', () => {
  const items = [item('LENTES TRANSPARENTES', 200, 990, '6026767207'), item('LENTES PROTECCIÓN UV', 200, 2853, '6026767207')];
  assert.deepEqual(emparejarLineasOc(items, [linea('LENTES PROTECCION UV', 200, 2853, '6026767207')]), [1]);
});

test('mismo nombre y código en dos tramos: manda la cantidad y el precio', () => {
  const items = [item('GUANTE', 100, 500, 'A'), item('GUANTE', 20, 650, 'A')];
  assert.deepEqual(emparejarLineasOc(items, [linea('GUANTE', 20, 650, 'A'), linea('GUANTE', 100, 500, 'A')]), [1, 0]);
});

test('renombrada en Obuma calza por código; sin calce es nueva', () => {
  const items = [item('GUANTE', 100, 500, 'A')];
  assert.deepEqual(emparejarLineasOc(items, [linea('GUANTE CABRITILLA', 90, 480, 'A'), linea('CASCO', 1, 10, 'B')]), [0, -1]);
});
