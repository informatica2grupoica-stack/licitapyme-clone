import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizarProductos } from '../auditor-opciones-core';

type Salida = Parameters<typeof normalizarProductos>[0];
const leer = (precios: [string, string, string][], iva: string, frase: string, esWeb = false, cantidad?: number) => normalizarProductos({
  productos: [{ producto: { tipo: 'Producto', modelo: 'X-1' }, comercial: {
    precios: precios.map(([condicion, valor, detalle_condicion]) => ({ condicion, valor, detalle_condicion })), iva, iva_texto_literal: frase,
    condiciones_generales: cantidad ? [{ texto: `cantidad cotizada: ${cantidad}` }] : [] } }],
} as unknown as Salida, '', esWeb)[0];

test('Cencosud (693-36-LE26): la cotización trae el precio con y sin IVA; el neto no se vuelve a descontar', () => {
  const p = leer([['actual', '$59.990', 'Precio Web'], ['actual', '$59.990', 'Precio c/IVA'], ['otro', '$50.412', 'Precio s/IVA'], ['otro', '$6.049.412', 'Total de la línea']],
    'incluido', 'Se indica Precio con I.V.A. INCLUIDO 19% Y NETO + I.V.A.', false, 120);
  assert.equal(p.precio, 50_412); assert.equal(p.iva, 'neto');
});

test('tienda que muestra los dos precios (1233623-58-LP26): el IVA ya no se supone', () => {
  const p = leer([['otro', '349209', 'Each (Sin IVA)'], ['otro', '415559', 'Each (IVA Inc.)'], ['otro', '415558.71', 'JSON-LD']], 'no_declarado', '', true);
  assert.equal(p.iva, p.precio === 349_209 ? 'neto' : 'incluido'); assert.equal(p.ivaSupuesto, false);
});

test('un solo precio, o dos que no difieren en 19 %, siguen la regla de siempre', () => {
  assert.equal(leer([['actual', '$59.990', '']], 'incluido', 'IVA incluido').iva, 'incluido');
  assert.equal(leer([['actual', '$59.990', ''], ['otro', '$52.000', 'transferencia']], 'incluido', 'IVA incluido').iva, 'incluido');
  assert.equal(leer([['actual', '$50.412', ''], ['tachado', '$59.990', 'antes']], 'incluido', 'IVA incluido').iva, 'incluido', 'el tachado es un descuento, no el IVA');
  assert.equal(leer([['actual', '$59.990', '']], 'no_declarado', '').iva, 'no_declarado');
});
