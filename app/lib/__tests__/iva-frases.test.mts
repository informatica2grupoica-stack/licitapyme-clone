// npx tsx --test app/lib/__tests__/iva-frases.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRASES_IVA_INCLUIDO, FRASES_IVA_NETO, diceIvaIncluido, diceIvaNeto } from '../iva-frases';
import { ivaConfiable } from '../auditor-opciones-core';

// Cómo lo escriben los proveedores. Una línea por caso: frase → lo que el sistema debe entender.
const EJEMPLOS: Array<[string, 'incluido' | 'neto' | 'no_declarado']> = [
  ['Los precios incluyen IVA.', 'incluido'],
  ['Precios con I.V.A. incluido', 'incluido'],
  ['Valor incluye el IVA', 'incluido'],
  ['$4.990 c/IVA', 'incluido'],
  ['IVA incluido, flete no incluido', 'incluido'],
  ['Los precios no incluyen IVA', 'neto'],
  ['IVA no incluido', 'neto'],
  ['Valores más IVA', 'neto'],
  ['Precio Neto Unit.', 'neto'],
  ['$117.563 + I.V.A.', 'neto'],
  ['Validez 15 días', 'no_declarado'],
  ['', 'no_declarado'],
];

test('IVA: ejemplos reales', () => {
  for (const [frase, esperado] of EJEMPLOS) {
    const leido = ivaConfiable(esperado === 'neto' ? 'neto' : 'incluido', frase);
    assert.equal(leido, esperado, `«${frase}» → ${leido}, debía ser ${esperado}`);
  }
});

test('IVA: ninguna frase del diccionario queda en el lado equivocado', () => {
  for (const f of FRASES_IVA_INCLUIDO) assert.ok(diceIvaIncluido(f) && !diceIvaNeto(f), f);
  for (const f of FRASES_IVA_NETO) assert.ok(diceIvaNeto(f) && !diceIvaIncluido(f), f);
});
