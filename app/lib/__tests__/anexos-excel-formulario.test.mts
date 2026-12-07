// Formulario de oferta en Excel, con la forma real del ANEXO B de 1434-38-LE26: identificación arriba, plazo en una
// casilla vacía, tabla en la fila 32 con una columna «ITEM» y otra del oferente, pie en la columna del precio y firma.
//   npx tsx --test app/lib/__tests__/anexos-excel-formulario.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { analizarFormularioExcel, problemaDePrecios, rellenarFormularioExcel } from '../anexos-excel-formulario';
import type { ItemCosteoPrecio } from '../motor-comercial';

const ITEMS = ['Mesón mural con puertas correderas 1,6 mt', 'Mesón neutro autoservicio 1,4 mt'];
function libro(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hoja1');
  const celdas: Record<string, ExcelJS.CellValue> = {
    B8: 'ANEXO B - IDENTIFICACIÓN DEL PROPONENTE Y PRESENTACIÓN DE OFERTA ECONÓMICA',
    C10: 'IDENTIFICACIÓN COMPLETA DEL PROPONENTE', D11: 'Rellenar los datos solicitados',
    C12: 'Nombre completo y/o Razón Social del Proponente', C13: 'RUT del Proponente',
    C14: 'Número de Teléfono y Correo Electrónico del Proponente',
    C17: 'PLAZO DE ENTREGA DE LOS BIENES (EN DÍAS HÁBILES) ',
    B32: 'ITEM', C32: 'DESCRIPCIÓN DEL BIEN', D32: 'CANTIDAD', E32: 'DESCRIPCION OFERENTE', F32: 'PRECIO UNITARIO', G32: 'TOTAL',
    B33: 1, C33: ITEMS[0], D33: 1, F33: 0, G33: { formula: 'D33*F33', result: 0 },
    B34: 2, C34: ITEMS[1], D34: 2, F34: 0, G34: { formula: 'D34*F34', result: 0 },
    F35: 'VALOR NETO', G35: { formula: 'SUM(G33:G34)', result: 0 },
    F36: 'I.V.A. 19%', G36: { formula: 'G35*19%', result: 0 },
    F37: 'TOTAL CON IVA', G37: { formula: 'SUM(G35:G36)', result: 0 },
    B44: 'FIRMA CONTRATISTA',
  };
  for (const [ref, v] of Object.entries(celdas)) ws.getCell(ref).value = v;
  for (const r of ['D12:F12', 'D13:F13', 'D14:F14', 'D17:F17', 'B44:G44']) ws.mergeCells(r);
  return wb;
}
const EMPRESA = { razon_social: 'Empresa Prueba SpA', rut: '11.111.111-1', telefono1: '+56 9 1111 1111', email1: 'a@prueba.cl' };
const matches = ITEMS.map((t, i) => ({ fila: 33 + i, texto: t, itemDescripcion: t, precioUnitario: 1000 * (i + 1) }));
const costeo = ITEMS.map((descripcion, i) => ({ descripcion, cantidad: i + 1, precioUnitario: 1000 * (i + 1) })) as ItemCosteoPrecio[];

test('reconoce identificación, plazo, columna del oferente, tabla y firma', () => {
  const f = analizarFormularioExcel(libro(), EMPRESA)!;
  assert.deepEqual(f.datos, [
    { celda: 'D12', valor: 'Empresa Prueba SpA' }, { celda: 'D13', valor: '11.111.111-1' },
    { celda: 'D14', valor: '+56 9 1111 1111 / a@prueba.cl' },
  ]);
  assert.deepEqual(f.pendientes.map(p => p.id), ['celda:D17', 'celda:E33', 'celda:E34']);
  assert.deepEqual(f.tabla.filas.map(x => x.texto), ITEMS);
  assert.equal(f.firma?.fila, 44);
});

test('escribe precios, totales calculados, respuestas y firma, y se puede volver a abrir', async () => {
  const wb = libro();
  const f = analizarFormularioExcel(wb, EMPRESA)!;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const r = rellenarFormularioExcel(wb, f, matches, [{ id: 'celda:D17', valor: '1' }], { buffer: png, extension: 'png', anchoPx: 200, altoPx: 100 }, null);
  assert.equal(r.totalNeto, 5000);

  const otro = new ExcelJS.Workbook();
  await otro.xlsx.load(await wb.xlsx.writeBuffer());
  const ws = otro.worksheets[0];
  assert.equal(ws.getCell('D17').value, 1);
  assert.equal(ws.getCell('F34').value, 2000);
  assert.equal(ws.getCell('G34').result, 4000);
  assert.equal(ws.getCell('G35').result, 5000);
  assert.equal(ws.getCell('G36').result, 950);
  assert.equal(ws.getCell('G37').result, 5950);
  assert.equal(ws.getImages().length, 1);
});

test('la oferta va completa y con las cantidades del costeo', () => {
  const f = analizarFormularioExcel(libro(), EMPRESA)!;
  assert.equal(problemaDePrecios(f, matches, costeo), null);
  assert.match(problemaDePrecios(f, matches.slice(0, 1), costeo)!, /no tiene precio/);
  assert.match(problemaDePrecios(f, matches, [costeo[0], { ...costeo[1], cantidad: 5 }])!, /pide 2 y el costeo tiene 5/);
});

test('la casilla crece para que se lea el correo completo', () => {
  const wb = libro();
  const ws = wb.worksheets[0];
  [13.4, 20, 22.4].forEach((ancho, i) => { ws.getColumn(4 + i).width = ancho; });
  ws.getRow(12).height = ws.getRow(14).height = 18.75;
  ws.getCell('D12').font = ws.getCell('D14').font = { size: 14 };
  const f = analizarFormularioExcel(wb, { ...EMPRESA, telefono1: '+569 7549 1833', email1: 'ventas1@sociedadcomercialmp.cl' })!;
  rellenarFormularioExcel(wb, f, matches, [], null, null);
  assert.ok(ws.getRow(14).height! >= 36);
  assert.equal(ws.getCell('D14').alignment.wrapText, true);
  assert.equal(ws.getRow(12).height, 18.75); // lo que ya cabe no se toca
});
