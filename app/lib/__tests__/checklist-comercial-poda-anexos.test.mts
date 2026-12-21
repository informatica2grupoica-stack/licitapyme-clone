// La poda no debe borrar la casilla vieja de un anexo que el informe nuevo sigue pidiendo con otras palabras.
//   npx tsx --test app/lib/__tests__/checklist-comercial-poda-anexos.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anexoSigueVigente } from '../checklist-comercial';

const NUEVOS = [
  'Formulario N°1 - Individualización/Identificación del Oferente',
  'Formulario N°2 - Detalle Oferta Económica (valores unitarios IVA incluido, moneda nacional)',
  'Anexo N°3 - Declaración Jurada (conocer y aceptar bases, mantener oferta 60 días)',
  'Anexo N°4 - Formas de Pago (seleccionar una alternativa bancaria)',
  'Anexo N°5 - Detalle Plazo Ofrecido',
];

test('3017-105-LE26: los títulos viejos siguen vigentes con la redacción nueva', () => {
  for (const viejo of ['Formulario N° 1 (Identificación del Oferente)', 'Formulario N° 2 (Oferta Económica)',
    'Anexo N° 3 (Declaración Jurada)', 'Anexo N° 4 (Formas de Pago)', 'Anexo N° 5 (Detalle Plazo Ofrecido)'])
    assert.ok(anexoSigueVigente(viejo, NUEVOS), viejo);
});

test('un anexo que el informe ya no pide sí se poda', () => {
  assert.equal(anexoSigueVigente('Anexo N° 7 (Programa de integridad)', NUEVOS), false);
});

test('una casilla combinada no se protege: la reemplazan las sueltas', () => {
  assert.equal(anexoSigueVigente('Anexos N° 3, 4 y 5', NUEVOS), false);
});
