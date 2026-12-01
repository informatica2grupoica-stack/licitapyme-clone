import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unidadesDelSet, seVendePorUnidad, calcularSet, preguntasDeSet } from '../compras-sets-core';
import { netoProbadoPorTotales, descuentoMontoDelTexto, normalizarLineas, descuentoGlobalPorAplicar, tablaDeLineas } from '../compras-cotizacion-lineas';

test('reconoce el set escrito en la línea y no confunde medidas', () => {
  assert.equal(unidadesDelSet('SET 6 PLATO PORCELANA BORDE ANCHO 15 CMS')?.unidades, 6);
  assert.equal(unidadesDelSet('SET DE 6 PLATO BORDE ANCHO PORCELANA 30 CMS')?.unidades, 6);
  assert.deepEqual(unidadesDelSet('THERMO HERVIDOR DE 4,6 LITROS (6 UN. X CAJA)'), { unidades: 6, soloEmbalaje: true });
  assert.equal(unidadesDelSet('CAJA 25 KILOS CLAVOS'), null);
  assert.equal(unidadesDelSet('Pack 500 ml'), null);
  assert.equal(unidadesDelSet('CUCHILLERIA 24 PZAS. 1.8 MM'), null);
});

test('un producto pedido por juego no se divide', () => {
  assert.equal(seVendePorUnidad('MENAJE', 'Juego'), false);
  assert.equal(seVendePorUnidad('VAJILLA - Plato base', 'Unidad'), true);
});

test('cuentas: 80 platos en sets de 6 a $3.726', () => {
  assert.deepEqual(calcularSet(3726, 6, 80), { sets: 14, piezas: 84, sobran: 4, porPieza: 621, conSobrante: 652.05 });
});

test('pregunta mientras el precio sea el del set; convertido o respondido no vuelve a preguntar', () => {
  const doc = tablaDeLineas([{ descripcion: 'SET 6 PLATO 15 CMS', cantidad: 7, unidad: null, precioUnitario: 3726, descuentoPct: null, total: 26082 }]);
  const productos = [{ id: 1, descripcion: 'Plato pan', cantidad: 80, unidad: 'Unidad' }];
  const cot = (precioBase: number, set: any = null) => [{ id: 9, proveedorNombre: 'X', descripcionLibre: doc, items: [{ productoId: 1, precioBase, set }] }];
  const q = preguntasDeSet(productos, cot(3726));
  assert.equal(q.length, 1);
  assert.equal(q[0].setsCotizados, 7);
  assert.equal(preguntasDeSet(productos, cot(621)).length, 0);
  assert.equal(preguntasDeSet(productos, cot(3726, { unidadesPorSet: 6, precioSet: 3726, modo: 'no' })).length, 0);
});

test('«Valores incluyen IVA» no manda si el documento suma Subtotal + 19 % = Total', () => {
  const texto = 'Equipo | 1 | 198.186\nSubtotal 198.186\nIVA 19% 37.655\nTotal 235.841\nPrecios: Valores incluyen IVA.';
  assert.equal(netoProbadoPorTotales(198186, texto), true);
  const r = normalizarLineas([{ descripcion: 'Equipo', cantidad: 1, precioUnitario: 198186, total: 198186 }], texto, 166543);
  assert.equal(r.base, 'neto');
});

test('descuento en casilla numerada, solo como monto (CALVAC)', () => {
  const texto = 'MARMITA | 1 | 3,229,980\nSub Total | 3,229,980\nDescuento 1 | 96,899\nDescuento 2 | 0\nSubTotal | 3,133,081\nFlete | 15,000';
  assert.equal(descuentoMontoDelTexto(texto), 96899);
  assert.equal(descuentoMontoDelTexto('Desc. descuento\n230 LTS'), null);
  const n = normalizarLineas([{ descripcion: 'MARMITA', cantidad: 1, precioUnitario: 3229980, total: 3229980 }], texto, 3133081, { descuentoMonto: 96899, fleteMonto: 15000 });
  assert.equal(n.cuadra, true);
  assert.equal(descuentoGlobalPorAplicar(n, null, 96899, 3133081, texto).pct, 3);
});
