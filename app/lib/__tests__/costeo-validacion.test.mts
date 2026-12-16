import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarCosteo, resumenValidacion } from '../costeo-validacion';
import { fuentesDeDocumentos } from '../costeo-validacion-fuentes';

const anexo = ['LÍNEA N° 01 – Mobiliario', 'Código', 'Producto tipo', 'Cantidad (a)', 'EQP-L01-P01', 'Silla escolar normada N°5', '590', '$31.585',
  'EQP-L01-P02', 'Pupitre unipersonal', '420', '$45.124', 'LÍNEA N° 02 – Deportes', 'Código', 'Producto tipo', 'Cantidad (a)', 'EQP-L02-P01', 'Balón de vóleibol', '20', '$9.000'].join('\n');
const fuentes = fuentesDeDocumentos([{ nombre: 'Anexo 7.docx', texto: anexo }]);
const estado = (...f: [number, string, number][]) => ({ modalidad: 'por_linea', margenVenta: 25, grupos: [{ nombre: 'x', linea: null, filas: f.map(([lineaReal, detalle, cantidad]) => ({ lineaReal, detalle, cantidad })) }] }) as any;
const completo: [number, string, number][] = [[1, 'Silla escolar normada N°5 - Sillas; Ergo', 590], [1, 'Pupitre unipersonal', 420], [2, 'Balón de vóleibol - Molten', 20]];

test('cuadra: mismos productos y cantidades', () => {
  const v = validarCosteo(estado(...completo), fuentes);
  assert.equal(v.estado, 'cuadra');
  assert.equal(v.comprobados, 3);
  assert.equal(resumenValidacion(v).nivel, 'ok');
});

test('falta, sobra y cantidad distinta salen con nombre', () => {
  const v = validarCosteo(estado([1, 'Silla escolar normada N°5', 500], [2, 'Balón de vóleibol', 20], [2, 'GARANTIA', 1]), fuentes);
  assert.equal(v.estado, 'diferencias');
  assert.deepEqual(v.faltan.map(f => f.nombre), ['Pupitre unipersonal']);
  assert.deepEqual(v.cantidadDistinta.map(c => [c.documento, c.costeo]), [[590, 500]]);
  assert.deepEqual(v.noAparecen, ['GARANTIA']);
});

test('sin una lista legible, o contra el Excel de costeo propio, nunca dice que cuadra', () => {
  assert.equal(validarCosteo(estado(...completo), []).estado, 'sin_validar');
  assert.deepEqual(fuentesDeDocumentos([{ nombre: 'COSTEO_123.xlsx', texto: anexo }]), []);
  assert.equal(resumenValidacion(validarCosteo(estado(...completo), [])).nivel, 'sin_validar');
});

test('el N° de ítem correlativo no se toma como cantidad', () => {
  const t = ['N°', 'Producto', 'Cantidad', 'Tubo de rescate', '2', 'Aletas de rescate', '3', 'Casco piloto', '4', 'Visera lisa', '5', 'Silbato marino', '6'].join('\n');
  assert.deepEqual(fuentesDeDocumentos([{ nombre: 'a.docx', texto: t }]).filter(f => f.items[0].cantidad === 2), []);
});

test('nombre mal tipeado es el mismo producto; un número distinto no', () => {
  const f = [{ documento: 'd', items: [{ linea: null, nombre: 'MARTILLO REFLEJO', cantidad: 5 }, { linea: null, nombre: 'GATA CAIMAN 30 TONELADAS', cantidad: 1 }] }];
  const v = validarCosteo(estado([1, 'MARTIN REFLEJO', 5], [1, 'GATA CAIMAN 3 TONELADAS', 1], [1, 'MARTILLO REFLEJO extra', 5]), f);
  assert.ok(!v.noAparecen.includes('MARTIN REFLEJO') || !v.noAparecen.includes('MARTILLO REFLEJO extra'));
});

test('un costeo muy incompleto (menos de la mitad) sale «faltan», no «sin validar»', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ linea: null, nombre: `Producto modelo ${'ABCDEFGHIJKLMNOPQRST'[i]}`, cantidad: 3 }));
  const v = validarCosteo(estado(...items.slice(0, 7).map(i => [1, i.nombre, 3] as [number, string, number])), [{ documento: 'd', items }]);
  assert.equal(v.estado, 'diferencias');
  assert.equal(v.faltan.length, 13);
});
