import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tandasDeLineas, sufijoTanda, fusionarTandasProductos, numeroDeLinea, lineasSinProductos } from '../viabilidad-v4/tandas';

test('tandas: pocas líneas no se parten; 21 líneas = 3 tandas de 7 con la última abierta', () => {
  assert.deepEqual(tandasDeLineas(0), []);
  assert.deepEqual(tandasDeLineas(9), []);
  const t = tandasDeLineas(21);
  assert.deepEqual(t.map(x => [x.desde, x.hasta]), [[1, 7], [8, 14], [15, null]]);
  assert.equal(t[2].etiqueta, 'L15+');
});

test('tandas: con 88 líneas nunca más de 6 llamadas y todas las líneas cubiertas', () => {
  const t = tandasDeLineas(88);
  assert.ok(t.length <= 6);
  assert.equal(t[0].desde, 1);
  for (let i = 1; i < t.length; i++) assert.equal(t[i].desde, (t[i - 1].hasta as number) + 1);
  assert.equal(t[t.length - 1].hasta, null);
});

test('sufijo: dice el tramo y que no repita las demás líneas', () => {
  const [a, , c] = tandasDeLineas(21);
  assert.match(sufijoTanda(a), /líneas 1 a 7/);
  assert.match(sufijoTanda(c), /línea 15 en adelante/);
  assert.match(sufijoTanda(a), /NO los repitas/);
});

test('numeroDeLinea: L01, L1, 5, "Línea 3"', () => {
  assert.equal(numeroDeLinea('L01'), 1);
  assert.equal(numeroDeLinea(5), 5);
  assert.equal(numeroDeLinea('Línea 3'), 3);
  assert.equal(numeroDeLinea(''), null);
  assert.equal(numeroDeLinea(undefined), null);
});

test('fusionar: junta en orden de línea, descarta lo que cae fuera del tramo y suma lo declarado', () => {
  const [a, b, c] = tandasDeLineas(21);
  const it = (l: string, n: string) => ({ linea: l, nombre: n, cantidad: 1 });
  const r = fusionarTandasProductos([
    { tanda: c, valor: { productos: { total_items: 2, items: [it('L15', 'o'), it('L21', 'p')], requisitos_generales: ['garantía'] } } },
    { tanda: a, valor: { productos: { total_items: 2, items: [it('L01', 'x'), it('L8', 'repetido de otra tanda')], requisitos_generales: [] } } },
    { tanda: b, valor: { productos: { total_items: 3, items: [it('L8', 'y'), it('L14', 'z')] } } },
  ]);
  assert.deepEqual(r.items.map((i: any) => i.nombre), ['x', 'y', 'z', 'o', 'p']);
  assert.equal(r.total_items, 7); // declarado: 2+2+3 → la tanda B declaró 3 y entregó 2: queda a la vista
  assert.deepEqual(r.requisitos_generales, ['garantía']);
});

test('fusionar: una tanda sin respuesta no rompe; sin totales declarados usa los ítems', () => {
  const [a, b] = tandasDeLineas(14);
  const r = fusionarTandasProductos([
    { tanda: a, valor: null },
    { tanda: b, valor: { productos: { items: [{ linea: 'L9', nombre: 'q' }] } } },
  ]);
  assert.equal(r.items.length, 1);
  assert.equal(r.total_items, 1);
});

test('1002584: la tanda que contesta solo las líneas 1 y 2 queda marcada; la abierta se mide hasta las líneas de MP', () => {
  const [a, , c] = tandasDeLineas(21);
  const val = (...l: string[]) => ({ productos: { items: l.map(x => ({ linea: x })) } });
  assert.deepEqual(lineasSinProductos(a, val('L1', 'L2'), 21), [3, 4, 5, 6, 7]);
  assert.deepEqual(lineasSinProductos(c, val('L15', 'L16', 'L17', 'L18', 'L19', 'L20'), 21), [21]);
});

test('fusionar: un ítem sin línea no se triplica', () => {
  const t = tandasDeLineas(21);
  const r = fusionarTandasProductos(t.map(tanda => ({ tanda, valor: { productos: { items: [{ nombre: 'sin línea' }] } } })));
  assert.equal(r.items.length, 1);
});

test('fusión: el conteo de un tramo en el mapa no se toma como el total; otro número sí se conserva (1274285-66)', () => {
  const [a, b] = tandasDeLineas(12);
  const item = (n: number) => ({ linea: n, descripcion: `P${n}` });
  const rango = (d: number, h: number) => Array.from({ length: h - d + 1 }, (_, i) => item(d + i));
  const mapa = [{ documento: 'Bases', rol: 'espejo', n_items: 7 }, { documento: 'Anexo 5', rol: 'espejo', n_items: 11 }];
  const r = fusionarTandasProductos([
    { tanda: a, valor: { productos: { items: rango(1, 7), total_items: 7, mapa_items: mapa } } },
    { tanda: b, valor: { productos: { items: rango(8, 12), total_items: 5 } } },
  ]);
  assert.equal(r.total_items, 12);
  assert.deepEqual(r.mapa_items.map((m: { n_items: number }) => m.n_items), [0, 11]);
});
