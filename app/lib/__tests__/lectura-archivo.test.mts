import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { transcribirArchivo, tipoDeArchivo, ErrorLectura } from '../lectura-archivo';
import { preciosAusentes, precioRebajado } from '../lectura-verificar';
import { normalizarExtraccion, evaluarAvance } from '../auditor-opciones-core';
import { envioDe, descuentoGlobalDe } from '../auditor-complementos-core';
import { vigenciaDelTexto } from '../compras-cotizacion-lectura';

// Los formatos con texto propio se leen sin red ni IA.
const leer = (nombre: string, contenido: string | Buffer) => transcribirArchivo({ buffer: Buffer.from(contenido as string), nombre });

test('csv chileno con punto y coma → celdas separadas', async () => {
  const r = await leer('cot.csv', 'Producto;Cantidad;Precio\nTaladro Makita;2;45.990');
  assert.match(r.texto, /Taladro Makita \| 2 \| 45\.990/);
});
test('texto de Windows (latin1) conserva los acentos', async () => {
  const r = await leer('cot.txt', Buffer.from('Cotización de señalética por $ 12.000', 'latin1'));
  assert.match(r.texto, /Cotización de señalética/);
});
test('excel con dos hojas → una fila por línea, con nombre de hoja', async () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Producto', '', 'Precio'], ['Silla ergonómica', '', 39990]]), 'Oferta');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Condiciones', 'Pago contado']]), 'Notas');
  const r = await leer('cot.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  assert.match(r.texto, /HOJA: Oferta\nProducto \| Precio\nSilla ergonómica \| 39990/);
  assert.match(r.texto, /HOJA: Notas/);
});
test('«.xls» que en realidad es una tabla HTML', async () => {
  const r = await leer('cot.xls', '<html><table><tr><td>Lija 180 autoadhesiva</td><td>$ 4.622</td></tr></table></html>');
  assert.match(r.texto, /Lija 180 autoadhesiva \| \$ 4\.622/);
});
test('rtf', async () => {
  const r = await leer('cot.rtf', "{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 Cotizaci\\'f3n n\\'famero 45\\par Total neto $ 90.000\\par}");
  assert.match(r.texto, /Cotización número 45\nTotal neto \$ 90\.000/);
  assert.doesNotMatch(r.texto, /Arial/);
});
test('correo .eml con tabla HTML y adjunto csv', async () => {
  const eml = ['From: ventas@proveedor.cl', 'Subject: =?utf-8?B?' + Buffer.from('Cotización 12').toString('base64') + '?=', 'Content-Type: multipart/mixed; boundary="zz"', '',
    '--zz', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', '<table><tr><td>Mesa</td><td>$ 50.=\r\n000</td></tr></table>',
    '--zz', 'Content-Type: text/csv; name="det.csv"', 'Content-Disposition: attachment; filename="det.csv"', 'Content-Transfer-Encoding: base64', '', Buffer.from('Silla;1;20.000;bodega central').toString('base64'), '--zz--', ''].join('\r\n');
  const r = await leer('cot.eml', eml);
  assert.match(r.texto, /Subject: Cotización 12/);
  assert.match(r.texto, /Mesa \| \$ 50\.000/);
  assert.match(r.texto, /ADJUNTO «det\.csv»\nSilla \| 1 \| 20\.000/);
});
test('zip con un archivo legible y otro no', async () => {
  const z = new JSZip(); z.file('a.txt', 'Cotización: martillo $ 5.000 neto'); z.file('b.msg', 'x'.repeat(30));
  const r = await leer('cot.zip', await z.generateAsync({ type: 'nodebuffer' }));
  assert.match(r.texto, /martillo \$ 5\.000/);
  assert.match(r.texto, /b\.msg» \(no se pudo leer/);
});
test('lo que no se puede leer dice POR QUÉ', async () => {
  for (const [n, c, re] of [['a.msg', 'x', /\.eml/], ['a.rar', 'Rar!xx', /zip/], ['a.heic', 'x', /JPG/], ['a.xyz', 'x', /No se reconoce/], ['a.pdf', '', /vacío/]] as const) {
    await assert.rejects(leer(n, c), (e: Error) => e instanceof ErrorLectura && re.test(e.message), n);
  }
});
test('el contenido manda sobre el nombre', () => {
  assert.equal(tipoDeArchivo({ buffer: Buffer.from('%PDF-1.4'), nombre: 'foto.jpg' }), 'pdf');
});
test('precios que no están en el documento', () => {
  assert.deepEqual(preciosAusentes(['$ 45.990', '12.345', '', 'consultar'], 'Taladro $45.990'), ['12.345']);
});
test('word: tabla en filas y el encabezado (donde va el proveedor) también se lee', async () => {
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const p = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0"?><w:document ${w}><w:body><w:tbl><w:tr><w:tc>${p('Generador 5 kVA')}</w:tc><w:tc>${p('$ 450.000')}</w:tc></w:tr></w:tbl></w:body></w:document>`);
  z.file('word/header1.xml', `<?xml version="1.0"?><w:hdr ${w}>${p('Ferretería Ejemplo Ltda.')}</w:hdr>`);
  const r = await leer('cot.docx', await z.generateAsync({ type: 'nodebuffer' }));
  assert.match(r.texto, /Ferretería Ejemplo Ltda\./);
  assert.match(r.texto, /Generador 5 kVA \| \$ 450\.000/);
});

// Casos de las cotizaciones de prueba del 18-dic-2026 (scripts/banco-lectura).
test('precio con descuento y cantidad 1: rige el final, no el de lista', () => {
  const salida = { productos: [{ producto: {}, comercial: { precios: [
    { valor: '1250000', condicion: 'otro', detalle_condicion: 'precio lista' }, { valor: '1150000', condicion: 'otro', detalle_condicion: 'precio con 8% dcto' },
    { valor: '1150000', condicion: 'otro', detalle_condicion: 'total línea (1 unidades)' }], condiciones_generales: [{ texto: 'cantidad cotizada: 1' }] } }] };
  assert.equal(normalizarExtraccion({ salida, texto: '' } as any)[0].precio, 1150000);
});
test('flete escrito sin «$» se detecta y un plazo no se toma como flete', () => {
  assert.equal(envioDe({ observaciones: ['Flete a obra cobrado como línea general: 185000 (Hoja Cotizacion).'] }), 185000);
  assert.equal(envioDe({ observaciones: ['Plazo de despacho: 10 días corridos.'] }), null);
});
test('«Validez: 10 días» con dos puntos', () => {
  assert.equal(vigenciaDelTexto('Fecha: 18-12-2026\nValidez: 10 días'), '2026-12-28');
});

test('descuento global: se ofrece cuando los totales lo prueban y no cuando es por línea', () => {
  const item = (valor: string, n: number) => ({ producto: {}, comercial: { precios: [{ valor, condicion: 'otro' }], condiciones_generales: [{ texto: `cantidad cotizada: ${n}` }] } });
  const salida = { productos: [item('134500', 2), item('100000', 1)] };
  assert.deepEqual(descuentoGlobalDe({ salida, texto: 'Subtotal $ 369.000\nDescuento 5% -$ 18.450\nNeto $ 350.550' } as any), { pct: 5, confirmado: true });
  assert.equal(descuentoGlobalDe({ salida, texto: 'Producto | Precio lista | Dcto % | Total' } as any), null);
});

test('descuento por línea: rige el unitario que da el total, aunque el de lista venga como «actual»', () => {
  const con = (lista: string, final: string, cant: number, total: number) => normalizarExtraccion({ salida: { productos: [{ producto: {}, comercial: { precios: [
    { valor: lista, condicion: 'actual', detalle_condicion: 'Precio lista' }, { valor: final, condicion: 'otro', detalle_condicion: `Precio con descuento; total línea: ${total}` }],
    condiciones_generales: [{ texto: `cantidad cotizada: ${cant}` }] } }] }, texto: '' } as any)[0].precio;
  assert.equal(con('189900', '170910', 2, 341820), 170910);
  assert.equal(con('1250000', '1150000', 1, 1150000), 1150000);
});

test('avance: una línea no puede quedar con parte de sus ítems fuera; la línea entera sí', () => {
  const it = (item: number, lineaReal: number, noOfertada: boolean) => ({ filaId: `${lineaReal}-${item}`, item, lineaReal, noOfertada, tieneAprobada: true });
  assert.equal(evaluarAvance({ modalidad: 'por_linea', lineas: [it(1, 1, false), it(2, 1, true)] }).puede, false);
  assert.equal(evaluarAvance({ modalidad: 'por_linea', lineas: [it(1, 1, false), it(1, 2, true), it(2, 2, true)] }).puede, true);
});

test('captura de tienda: rige el precio de oferta y no el tachado; sin «OFF» no se toca', () => {
  const texto = '$ 97.999\n$ 91.139 7% OFF\n6 cuotas de $ 15.190';
  assert.equal(precioRebajado(97999, texto), 91139);
  assert.equal(precioRebajado(91139, texto), 91139);
  assert.equal(precioRebajado(97999, 'Precio $ 97.999, descuento 7% sobre $ 91.139'), 97999);
});
