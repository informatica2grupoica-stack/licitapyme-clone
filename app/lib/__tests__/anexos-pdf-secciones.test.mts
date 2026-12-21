import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarSecciones, type LineaOcr } from '../anexos-pdf-secciones';
import { nombreDeFormato } from '../anexos-pdf-dividir';
import { esArchivoDeAnexoSuelto } from '../checklist-comercial';

const l = (texto: string, yFrac: number): LineaOcr => ({ texto, yFrac, xIniFrac: 0.35, xFinFrac: 0.65 });

// 3017-105-LE26 (Lota): cuatro formularios escaneados, uno por hoja, tal como los leyó el OCR.
const hojas = [
  [l('FORMULÁRIO N* 4', 0.10), l('FORMATO DE IDENTIFICACIÓN DEL OFERENTE', 0.13)],
  [l('ANEXO N*3', 0.10), l('FORMATO DE DECLARACIÓN JURADA', 0.13)],
  [l('ANEXO N*4', 0.10), l('FORMAS DE PAGO', 0.13)],
  [l('ANEXO N*5', 0.10), l('DETALLE PLAZO OFRECIDO', 0.13)],
];

test('un subtítulo «FORMATO DE …» no cuenta como otro formato', () => {
  assert.equal(armarSecciones(hojas).length, 4);
});

test('un número leído fuera de orden se deduce del anterior', () => {
  assert.deepEqual(armarSecciones(hojas).map(s => s.numero), [1, 3, 4, 5]);
});

test('el archivo lleva la palabra con que el organismo titula el formato', () => {
  assert.deepEqual(armarSecciones(hojas).map(nombreDeFormato), [
    'FORMULARIO_1_FORMATO_DE_IDENTIFICACION_DEL_OFERENTE.pdf', 'ANEXO_3_FORMATO_DE_DECLARACION_JURADA.pdf',
    'ANEXO_4_FORMAS_DE_PAGO.pdf', 'ANEXO_5_DETALLE_PLAZO_OFRECIDO.pdf',
  ]);
});

test('«FORMATO NI» (OCR de «FORMATO N°1») sigue siendo ancla', () => {
  assert.equal(armarSecciones([[l('FORMATO NI', 0.2)], [l('FORMATO N°2', 0.2)]]).length, 2);
});

test('anexo suelto en plural sí; paquete de varios no', () => {
  assert.equal(esArchivoDeAnexoSuelto('FORMULARIOS_N°2__OFERTA_ECONOMICA.pdf'), true);
  assert.equal(esArchivoDeAnexoSuelto('FORMULARIOS_N°1__N°3__N°4_Y_N°5.pdf'), false);
  assert.equal(esArchivoDeAnexoSuelto('Anexo N°3.pdf'), true);
});
