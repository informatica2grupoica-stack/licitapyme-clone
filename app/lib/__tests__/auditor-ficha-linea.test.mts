// Auditor: una ficha subida a una LÍNEA tiene que ser de lo que esa línea pide (probado con 5 fichas puestas a propósito en la línea equivocada, negocio 296).
import { cotizacionDeFicha, destinoDeFicha, mismoProductoDelProveedor } from '../auditor-opciones-core';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../auditor-opciones.ts', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../../negocios/[id]/AuditorOpcionesPanel.tsx', import.meta.url), 'utf8');

test('agregarFichaAOpcion frena la ficha que no es de la línea elegida y se puede forzar', () => {
  const f = src.slice(src.indexOf('export async function agregarFichaAOpcion'), src.indexOf('export async function quitarFichaDeOpcion'));
  assert.match(f, /if \(!opcion && !forzar\)/);
  assert.match(f, /fichaNoEsDeLaLinea\(elegido, lineaElegida, lineasAud\)/);
  assert.match(f, /estado: 'linea_distinta'/);
});
test('la verificación usa primero las palabras (puntuar ≥ 0,5) y la IA solo si no alcanzan; sin IA no bloquea', () => {
  const f = src.slice(src.indexOf('async function fichaNoEsDeLaLinea'), src.indexOf('export type ResultadoFicha'));
  assert.match(f, /puntuar\(p, linea\)\.puntaje >= 0\.5\) return null/);
  assert.match(f, /sugerirLineas\(/);
  assert.match(f, /catch \{ return null; \}/);
});
test('la pantalla del Auditor muestra el aviso «la ficha no parece de esta línea» con «pasarla a la línea correcta» y «usarla igual»', () => {
  assert.match(panel, /r\.estado === 'linea_distinta'/);
  assert.match(panel, /La ficha no parece de este ítem/);
  assert.match(panel, /resolverFicha\(\{ forzar: true, productoIdx/);
  assert.match(panel, /<RankingOpcionesAuditor/);
});

test('ficha sin destino: va a la opción de su marca/modelo; si no, a su línea solo cuando no hay duda', () => {
  const p = [{ marca: 'ProSalon', modelo: 'PS-10' }];
  const op = (id: number, filaId: string, marca = '', modelo = '') => ({ id, filaId, marca, modelo });
  assert.deepEqual(destinoDeFicha(p, [op(1, 'a', 'ProSalon', 'PS-10'), op(2, 'b', 'Otra', 'X1')]), { opcionIds: [1] });
  assert.ok('motivo' in destinoDeFicha(p, [op(1, 'a', 'ProSalon', 'PS-10'), op(2, 'b', 'ProSalon', 'PS-10')]));
  assert.deepEqual(destinoDeFicha(p, [op(1, 'a')]), { buscarLinea: true });
  assert.deepEqual(destinoDeFicha(p, [op(1, 'a')], 'a'), { opcionIds: [1] });
  assert.deepEqual(destinoDeFicha(p, [], 'a'), { filaId: 'a' });
  assert.ok('motivo' in destinoDeFicha(p, [op(1, 'a'), op(2, 'a')], 'a'));
  assert.ok('motivo' in destinoDeFicha(p, [op(1, 'a', 'Otra', 'Z9')], 'a'));
  assert.ok('motivo' in destinoDeFicha(p, [], null));
});

// 2422-194-LE26 (22-dic-2026): 105 de 195 fichas quedaban «Sin asignar» siendo del mismo producto.
test('la ficha con el código precedido por una palabra es la misma de la cotización', () => {
  const o = (id: number, filaId: string, marca: string | null, modelo: string | null, sku: string) => ({ id, filaId, marca, modelo, sku });
  const f = (marca: string, modelo: string, sku: string) => [{ marca, modelo, sku }];
  assert.deepEqual(destinoDeFicha(f('Hoffens', '', 'Easy 1211443'), [o(1, 'a', 'Hoffens', 'Abrazadera tubo de bajada', '1211443'), o(2, 'b', 'Hoffens', null, '237141')]), { opcionIds: [1] });
  assert.deepEqual(destinoDeFicha(f('Lexo', '', 'SKU: 2102'), [o(1, 'a', 'Lexo', null, '2102')]), { opcionIds: [1] });
  // Un trozo del número no es el mismo código, y otra marca tampoco es el mismo producto.
  assert.deepEqual(destinoDeFicha(f('Hoffens', '', 'Easy 1211443'), [o(1, 'a', 'Hoffens', null, '11443')]), { buscarLinea: true });
  assert.deepEqual(destinoDeFicha(f('Tigre', '', 'Easy 1211443'), [o(1, 'a', 'Hoffens', null, '1211443')]), { buscarLinea: true });
});
test('misma marca y medida en dos ítems: decide el código; si no lo trae, no se asigna', () => {
  const ops = [{ id: 1, filaId: 'a', marca: 'Vinilit', modelo: '40mm Gris', sku: '899348' }, { id: 2, filaId: 'b', marca: 'Vinilit', modelo: '40mm Gris', sku: '270636' }];
  assert.deepEqual(destinoDeFicha([{ marca: 'Vinilit', modelo: '40mm Gris', sku: 'Easy 899348' }], ops), { opcionIds: [1] });
  assert.ok('motivo' in destinoDeFicha([{ marca: 'Vinilit', modelo: '40mm Gris', sku: '' }], ops));
});
test('un modelo genérico («Sanitario») contenido en otro no se lleva la ficha si el código apunta a otro ítem', () => {
  const ops = [{ id: 72, filaId: 'a', marca: 'Novoplast', modelo: 'Sanitario', sku: '1505751' }, { id: 195, filaId: 'b', marca: 'Novoplast', modelo: null, sku: '1505782' }];
  assert.deepEqual(destinoDeFicha([{ marca: 'Novoplast', modelo: 'Tee sanitario 110 mm', sku: 'Easy 1505782' }], ops), { opcionIds: [195] });
});
test('mismo proveedor y marca, sin modelo y con códigos distintos: son dos productos', () => {
  const vee = { marca: 'Hoffens', modelo: null, sku: '237111' };
  assert.equal(mismoProductoDelProveedor({ marca: 'Hoffens', modelo: '', sku: '237175' }, vee), false);
  assert.equal(mismoProductoDelProveedor({ marca: 'Hoffens', modelo: '', sku: 'Cód. 237111' }, vee), true);
  assert.equal(mismoProductoDelProveedor({ marca: 'Hoffens', modelo: '', sku: '' }, vee), true);   // sin código que los separe, como antes
});

test('una ficha encuentra su cotización aunque la cotización todavía no tenga ítem', () => {
  const uno = { marca: '', modelo: 'PRUEBA-UNO-1225', sku: '' }, otra = { marca: '', modelo: 'PRUEBA-DOS-12', sku: '' };
  assert.equal(cotizacionDeFicha([{ marca: '', modelo: 'PRUEBA UNO 1225', sku: '' }], [otra, uno]), uno);
  assert.equal(cotizacionDeFicha([{ marca: '', modelo: 'PRUEBA-TRES-40P', sku: '' }], [otra, uno]), null);
  assert.equal(cotizacionDeFicha([{ marca: '', modelo: 'PRUEBA-UNO-1225', sku: '' }], [uno, { ...uno }]), null);   // dos iguales: no se adivina
});
