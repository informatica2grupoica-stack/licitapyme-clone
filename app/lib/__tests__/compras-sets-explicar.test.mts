import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explicarLineas, lineasPendientes } from '../../negocios/[id]/ListaCotizaciones';
import { tablaDeLineas } from '../compras-cotizacion-lineas';

// IMAHE #510 (759-30-LE26): los tres sets de vajilla, ya convertidos a precio por pieza.
const linea = (descripcion: string, cantidad: number, precioUnitario: number) => ({ descripcion, cantidad, unidad: null, precioUnitario, descuentoPct: null, total: cantidad * precioUnitario });
const doc = tablaDeLineas([
  linea('SET 6 PLATO PORCELANA BORDE ANCHO 15 CMS PADUA', 14, 3726),
  linea('SET DE 6 PLATO BORDE ANCHO PORCELANA 30 CMS PADUA', 14, 11923),
  linea('SET 6 PLATO Y TAZA PORCELANA 220 ML PADUA TEA', 7, 8011),
]);
const productos = [
  { id: 1, descripcion: 'VAJILLA - Plato porcelana pan', cantidad: 84 },
  { id: 2, descripcion: 'VAJILLA - Plato base', cantidad: 84 },
  { id: 3, descripcion: 'VAJILLA - Taza de té con platillo', cantidad: 84 },
];
const item = (productoId: number, precioSet: number, precioBase: number, modo: 'pieza' | 'sobrante' = 'pieza') =>
  ({ productoId, precioUnitario: precioBase, precioBase, adicionales: [], set: { unidadesPorSet: 6, precioSet, modo } });
const cot = { moneda: 'CLP', descripcionLibre: doc, fleteMonto: null, notas: null, tipoCambioUsado: null, items: [item(1, 3726, 621), item(2, 11923, 1987.17, 'sobrante'), item(3, 8011, 1335.17)] };

test('cada línea por set va al producto que tiene su precio, no al de nombre parecido', () => {
  assert.deepEqual(explicarLineas(cot, productos).map(x => x.productoId), [1, 2, 3]);
  assert.equal(lineasPendientes(cot, productos).length, 0);
});

test('la cantidad se compara en piezas: 14 sets son 84; 7 sets son 42 y faltan', () => {
  const [pan, base, taza] = explicarLineas(cot, productos);
  assert.deepEqual([pan.cotizado, base.cotizado, taza.cotizado], [84, 84, 42]);
  assert.equal(pan.nota, 'set de 6: 14 sets = 84 piezas');
  assert.equal(taza.pedido, 84);
});

test('si para llegar a lo pedido sobran piezas de un set, no es una diferencia', () => {
  const [pan] = explicarLineas(cot, productos.map(p => ({ ...p, cantidad: 79 })));
  assert.equal(pan.cotizado, 84);
  assert.equal(pan.pedido, null);
});

test('«no es set» deja la línea como estaba: precio y cantidad del documento', () => {
  const c = { ...cot, items: [{ productoId: 1, precioUnitario: 3726, precioBase: 3726, adicionales: [], set: { unidadesPorSet: 6, precioSet: 3726, modo: 'no' as const } }] };
  const [pan] = explicarLineas(c, productos);
  assert.equal(pan.cotizado, 14);
  assert.equal(pan.nota, null);
});
