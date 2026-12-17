import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mezclarCosteos } from '../costeo-editor-mezcla';

const fila = (id: string, extra: any = {}) => ({ id, item: 1, lineaReal: null, detalle: `Producto ${id}`, cantidad: 1, valorConIva: null, link1: '', ...extra });
const costeo = (...filas: any[]) => ({ modalidad: 'suma_alzada', margenVenta: 20, grupos: [{ nombre: 'Costeo', linea: null, ofertamos: true, filas }] });
const filas = (e: any) => e.grupos.flatMap((g: any) => g.filas);

test('cada persona llena filas distintas: quedan las dos', () => {
  const base = costeo(fila('a'), fila('b'));
  const r = mezclarCosteos(base, costeo(fila('a', { valorConIva: 100, link1: 'x.cl/a' }), fila('b')), costeo(fila('a'), fila('b', { valorConIva: 200 })));
  assert.deepEqual(filas(r.estado).map((f: any) => f.valorConIva), [100, 200]);
  assert.equal(filas(r.estado)[0].link1, 'x.cl/a');
  assert.deepEqual(r.choques, []);
});

test('la misma casilla: queda la mía y se informa la otra', () => {
  const r = mezclarCosteos(costeo(fila('a')), costeo(fila('a', { cantidad: 10 })), costeo(fila('a', { cantidad: 100 })));
  assert.equal(filas(r.estado)[0].cantidad, 10);
  assert.equal(r.choques.length, 1);
  assert.match(r.choques[0], /Cantidad.*100/);
});

test('filas agregadas se conservan; borrada sin tocar se va; borrada pero trabajada se queda', () => {
  const base = costeo(fila('a'), fila('b'), fila('c'));
  const mio = costeo(fila('b'), fila('c', { valorConIva: 5 }), fila('mia'));
  const otro = costeo(fila('a'), fila('b'), fila('suya'));
  assert.deepEqual(filas(mezclarCosteos(base, mio, otro).estado).map((f: any) => f.id).sort(), ['b', 'c', 'mia', 'suya']);
});

test('costeo nunca guardado: ids distintos, mismo producto, no se duplica', () => {
  const mio = costeo(fila('m1', { detalle: 'Cable', valorConIva: 50 }));
  const otro = costeo(fila('o1', { detalle: 'Cable', link1: 'x.cl/cable' }));
  const r = mezclarCosteos(null, mio, otro);
  assert.equal(filas(r.estado).length, 1);
  assert.equal(filas(r.estado)[0].valorConIva, 50);
  assert.equal(filas(r.estado)[0].link1, 'x.cl/cable');
});
