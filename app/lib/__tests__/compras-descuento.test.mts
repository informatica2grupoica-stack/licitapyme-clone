import test from 'node:test';
import assert from 'node:assert/strict';
import { descuentoDelDocumento, estadoDelDescuento } from '../compras-descuento-core';
import { normalizarLineas, descuentoGlobalPorAplicar } from '../compras-cotizacion-lineas';
import { vigenciaDelTexto } from '../compras-cotizacion-lectura';

// 5300-65-LP26, Garoen #145704.
const GAROEN = `LÍNEAS DEL DOCUMENTO (leídas y verificadas; el precio unitario ya trae el descuento de la línea):
1. Massey Ferguson MF5M-115T4_CL Tractor, Año modelo 2026 | cantidad — | precio unitario 54628200 | total 54628200

No. Cotizacion 145704 | 16-12-2026
Modelo | MF5M-115T4_CL | Valor unitario neto | $ 54.628.200
Descripción | Tractor | Descuento | $7.028.200
Año modelo | 2026 | Total neto | $ 47.600.000
IVA | $ 9.044.000
Total con IVA | $ 56.644.000
Moneda | Peso Chileno | Validez de la Oferta | 18-12-2026`;

test('Garoen: descuento probado por las cifras del documento', () => {
  const d = descuentoDelDocumento(GAROEN)!;
  assert.deepEqual([d.lista, d.monto, d.neto], [54628200, 7028200, 47600000]);
  assert.equal(Math.round(d.lista * (1 - d.pct / 100)), 47600000);   // con 2 decimales daba 47.597.551
});

test('Garoen: dice si lo guardado lo tiene aplicado', () => {
  const d = descuentoDelDocumento(GAROEN)!;
  assert.equal(estadoDelDescuento(d, [47600000]), 'aplicado');
  assert.equal(estadoDelDescuento(d, [47597550.66]), 'aplicado');
  assert.equal(estadoDelDescuento(d, [54628200]), 'no_aplicado');
  assert.equal(estadoDelDescuento(d, [56644000]), 'con_iva');
  assert.equal(estadoDelDescuento(d, [51000000]), 'revisar');
});

// La misma cotización releída en producción: la línea trae el unitario de LISTA y el total ya descontado.
test('Garoen releída: el unitario de lista no se toma por el descontado', () => {
  const d = descuentoDelDocumento(GAROEN.replace('total 54628200', 'total 47600000'))!;
  assert.equal(estadoDelDescuento(d, [54628200]), 'no_aplicado');
  assert.equal(estadoDelDescuento(d, [47600000]), 'aplicado');
  const r = normalizarLineas([{ descripcion: 'Tractor', precioUnitario: 54628200, total: 47600000 }], GAROEN, 47600000);
  assert.equal(r.lineas[0].precioUnitario, 47600000);
  // El paso siguiente de la lectura no vuelve a descontar: la línea ya suma el neto.
  assert.equal(r.suma, 47600000);
  assert.equal(descuentoGlobalPorAplicar(r, null, 7028200, 47600000, GAROEN).pct, null);
});

test('sin descuento, o sin cifras que lo prueben, no avisa', () => {
  assert.equal(descuentoDelDocumento(GAROEN.replace('$7.028.200', '$0').replace('47.600.000', '54.628.200')), null);
  assert.equal(descuentoDelDocumento(GAROEN.replace('47.600.000', '50.000.000')), null);
  assert.equal(descuentoDelDocumento('Cotización sin tabla. Descuento $1.000'), null);
});

test('vigencia escrita como fecha junto al rótulo', () => {
  assert.equal(vigenciaDelTexto(GAROEN), '2026-12-18');
  assert.equal(vigenciaDelTexto('Fecha Emisión: 25 Noviembre 2026\nFecha Vigencia: 30 Noviembre 2026'), '2026-11-30');
  assert.equal(vigenciaDelTexto('Fecha: 07-10-2026. Validez de la oferta: 15 días'), '2026-10-22');
});
