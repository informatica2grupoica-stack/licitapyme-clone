// Claude corrige cualquier parte del anexo sin romper el formato ni tocar montos o RUT.
//   npx tsx --test app/lib/__tests__/anexos-claude-corregir.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { corregirParrafos, corregirCeldas, documentoNumerado, loEscrito, reglaValida } from '../anexos-claude-corregir';
import { analizarFormularioExcel } from '../anexos-excel-formulario';

const XML = '<w:document><w:body>'
  + '<w:p w14:paraId="00000009"/>'
  + '<w:p w14:paraId="0000000A"><w:r><w:t>Fecha: a 17 </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>días del mes de diciembre</w:t></w:r></w:p>'
  + '<w:p w14:paraId="0000000B"><w:r><w:t>RUT: 11.111.111-1, total $5.000</w:t></w:r></w:p>'
  + '<w:p w14:paraId="0000000C"><w:r><w:t></w:t></w:r></w:p>'
  + '</w:body></w:document>';
const FICHA = 'rut: 22.222.222-2';

test('lee el documento por párrafos sin tragarse los autocerrados', () => {
  assert.equal(documentoNumerado(XML), '0000000A|Fecha: a 17 días del mes de diciembre\n0000000B|RUT: 11.111.111-1, total $5.000');
});

test('corrige, inserta y llena un vacío conservando los runs', () => {
  const r = corregirParrafos(XML, [{ id: '0000000A', texto: 'Fecha: a 17 del mes de diciembre' }, { id: '0000000C', texto: 'correo@prueba.cl' }], FICHA);
  assert.equal(r.aplicadas, 2);
  assert.match(r.xml, /<w:b\/>/);
  assert.deepEqual(loEscrito(XML, r.xml), ['0000000A|Fecha: a 17 del mes de diciembre', '0000000C|correo@prueba.cl']);
  const inserta = corregirParrafos(XML, [{ id: '0000000A', texto: 'Fecha: a 17 días del mes de diciembre de 2026' }], FICHA);
  assert.deepEqual(loEscrito(XML, inserta.xml), ['0000000A|Fecha: a 17 días del mes de diciembre de 2026']);
});

test('no deja cambiar montos ni inventar un RUT', () => {
  const r = corregirParrafos(XML, [
    { id: '0000000B', texto: 'RUT: 11.111.111-1, total $6.000' },
    { id: '0000000B', texto: 'RUT: 33.333.333-3, total $5.000' },
  ], FICHA);
  assert.equal(r.aplicadas, 0);
  assert.equal(r.rechazadas.length, 2);
  assert.equal(corregirParrafos(XML, [{ id: '0000000B', texto: 'RUT: 22.222.222-2, total $5.000' }], FICHA).aplicadas, 1);
});

test('en Excel se corrige todo menos precios, fórmulas y el itemizado', () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('H');
  const celdas = { C12: 'Razón Social del Proponente', B32: 'ITEM', C32: 'DESCRIPCIÓN DEL BIEN', D32: 'CANTIDAD', E32: 'DESCRIPCION OFERENTE', F32: 'PRECIO UNITARIO', G32: 'TOTAL', B33: 1, C33: 'Mesón', D33: 1, F33: 0, G33: { formula: 'D33*F33', result: 0 } };
  for (const [ref, v] of Object.entries(celdas)) ws.getCell(ref).value = v;
  const form = analizarFormularioExcel(wb, { razon_social: 'Prueba SpA' })!;
  const r = corregirCeldas(form, ['D12', 'E33', 'F33', 'G33', 'C33', 'zz'].map(id => ({ id, texto: 'x' })), '');
  assert.deepEqual(r.aceptadas.map(a => a.id), ['celda:D12', 'celda:E33']);
  assert.equal(r.rechazadas.length, 4);
});

test('una regla aprendida es una frase sin montos', () => {
  assert.ok(reglaValida('La fecha se escribe «a 17 del mes de…».'));
  assert.ok(!reglaValida('El mesón se oferta a $1.103.008'));
  assert.ok(!reglaValida('corta'));
  assert.ok(!reglaValida('Pagos a la cuenta vista 12345678 de la empresa'));
  assert.ok(!reglaValida('La cuenta vigente es Mercado Pago 12345678'));
  assert.ok(reglaValida('En forma de pago se marca «Depósito en cuenta bancaria».'));
});
