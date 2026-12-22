// npx tsx --test app/lib/__tests__/montos-cotizacion.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsearMonto } from '../auditor-opciones-core';
import { numeroDeTexto, numeroApareceEnTexto } from '../compras-cotizacion-lineas';
import { preciosAusentes } from '../lectura-verificar';

// Cómo llegan escritos los montos en las cotizaciones. Si aparece una forma nueva que se lea mal, agrégala aquí: [como viene, cuánto es].
const MONTOS: Array<[string, number]> = [
  // sin separador, con punto, con coma
  ['$15118', 15118], ['15118', 15118], ['$15.118', 15118], ['$15,118', 15118], ['$850', 850], ['4.990 $', 4990], ['CLP 4.990', 4990],
  ['$1765538', 1765538], ['$1.765.538', 1765538], ['$1,765,538', 1765538],
  // con decimales
  ['$15.118,50', 15118.5], ['$1.765.538,00', 1765538], ['$1,765,538.00', 1765538], ['USD 36.50', 36.5],
  // con adornos
  ['$4.990.-', 4990], ['$4.990,-', 4990], ['$ 2.990 c/IVA', 2990], ["$1'765.538", 1765538],
  // partidos por el PDF
  ['$ 15 118', 15118], ['$15.1 18', 15118], ['$1 5.118', 15118], ['$15 .118', 15118], ['$15. 118', 15118],
  ['$1 765 538', 1765538], ['$1.765 .538', 1765538],
];

test('montos en pesos: todas las formas de escribirlos dan el mismo número', () => {
  for (const [texto, valor] of MONTOS) {
    assert.equal(parsearMonto(texto), valor, 'parsearMonto ' + texto);
    assert.equal(numeroDeTexto(texto), valor, 'numeroDeTexto ' + texto);
    assert.ok(numeroApareceEnTexto(valor, 'Item ' + texto + ' total'), 'no se encuentra en el documento: ' + texto);
  }
});

test('un precio que no está en el documento sigue avisando', () => {
  assert.deepEqual(preciosAusentes(['15118'], 'Cable XLR $12.000 cantidad 4'), ['15118']);
});
