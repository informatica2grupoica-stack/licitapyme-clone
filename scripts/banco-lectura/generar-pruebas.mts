// 5 COTIZACIONES FICTICIAS para probar la lectura, con la respuesta correcta en esperado.json. Proveedores inventados y marcadas «PRUEBA».
// Productos: los del costeo de 1548962-3-LE26 (mobiliario peluquería y cocina).   npx tsx scripts/banco-lectura/generar-pruebas.mts
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import * as mupdf from 'mupdf';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const DIR = 'scripts/banco-lectura/datos/pruebas-1548962-3';
fs.mkdirSync(DIR, { recursive: true });
const clp = (n: number) => n.toLocaleString('es-CL');
const suma = (l: number[]) => l.reduce((a, b) => a + b, 0);

type Item = [desc: string, cant: number, lista: number, dcto: number];
const calc = (items: Item[]) => items.map(([d, c, lista, dcto]) => {
  const unit = Math.round(lista * (100 - dcto) / 100);
  return { d, c, lista, dcto, unit, total: unit * c };
});

const PELUQUERIA = calc([
  ['SILLA PELUQUERIA COLOR NEGRO', 5, 89990, 0], ['MUEBLE LAVAPELO PELUQUERIA PROFESIONAL', 2, 245000, 0], ['ESPEJO DE PELUQUERIA CON LUZ INTEGRADA', 5, 64500, 0],
  ['RACK DE APOYO FLOTANTE', 5, 32990, 0], ['CARRO AYUDANTE PELUQUERIA ESTANDAR', 2, 41900, 0], ['MALETA CON RUEDAS PELUQUERIA Y MAQUILLAJE', 3, 57800, 0],
]);
const MOBILIARIO = calc([
  ['ESTACION DE TRABAJO ESCRITORIO MODULAR + CAJONERA', 2, 189900, 10], ['LOCKER 1 PUERTA', 8, 64990, 5], ['LOCKER 2 PUERTAS', 14, 92500, 5], ['MESA PING PONG', 3, 219000, 0],
  ['MESA TACA TACA', 3, 135000, 12], ['MESA CASINO RECTANGULAR MADERA 8 PERSONAS', 30, 148000, 15], ['MESA DE REUNIONES BENCH 12 PERSONAS', 1, 1250000, 8], ['ESCRITORIO PROFESOR ESTANDAR', 17, 79900, 0],
]);
const COCINA = calc([
  ['GABINETE AEREO INOXIDABLE 120x35x60', 4, 134500, 0], ['MODULO ELECTRICO BANO MARIA 4 DEPOSITOS', 4, 389000, 0], ['MESON DE TRABAJO MURAL 150x70', 4, 176000, 0],
  ['MESON MURAL CON PUERTAS 150x70', 2, 298000, 0], ['MESON DE TRABAJO MURAL 190x70', 2, 214000, 0],
]);

// ── PDF digital (base de 1, 4 y 5) ─────────────────────────────────────────────
async function pdf(o: { proveedor: string; rut: string; numero: string; columnas: string[]; anchos: number[]; filas: string[][]; pie: string[]; condiciones: string[] }) {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica), b = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = doc.addPage([612, 792]);
  let y = 750;
  const t = (s: string, x: number, size = 9, bold = false) => p.drawText(s, { x, y, size, font: bold ? b : f, color: rgb(0.05, 0.05, 0.1) });
  t(o.proveedor, 40, 16, true); t('DOCUMENTO DE PRUEBA', 430, 9, true); y -= 16;
  t(`RUT: ${o.rut}   ·   Av. Ficticia 123, Santiago`, 40); y -= 26;
  t(`COTIZACION N° ${o.numero}`, 40, 12, true); t('Fecha: 18-12-2026', 430); y -= 18;
  t('Señores: INVERSIONES CLARO ARZ SPA', 40); y -= 12; t('Ref: Licitación 1548962-3-LE26', 40); y -= 24;
  const xs = o.anchos.map((_, i) => 40 + suma(o.anchos.slice(0, i)));
  o.columnas.forEach((c, i) => t(c, xs[i], 8, true)); y -= 6;
  p.drawLine({ start: { x: 40, y }, end: { x: 572, y }, thickness: 0.7 }); y -= 13;
  for (const fila of o.filas) { fila.forEach((c, i) => t(c, xs[i], 8)); y -= 15; }
  p.drawLine({ start: { x: 40, y: y + 8 }, end: { x: 572, y: y + 8 }, thickness: 0.7 }); y -= 8;
  for (const l of o.pie) { t(l, 390, 9, true); y -= 14; }
  y -= 10;
  for (const l of o.condiciones) { t(l, 40, 8.5); y -= 13; }
  return Buffer.from(await doc.save());
}
/** La hoja como foto: girada, en baja resolución y JPEG comprimido. */
const foto = (buf: Buffer, escala: number, grados: number, calidad: number) => {
  const page = mupdf.Document.openDocument(buf, 'application/pdf').loadPage(0);
  const m = mupdf.Matrix.concat(mupdf.Matrix.rotate(grados), mupdf.Matrix.scale(escala, escala));
  return Buffer.from(page.toPixmap(m, mupdf.ColorSpace.DeviceGray, false).asJPEG(calidad, false));
};

const esperado: Record<string, unknown> = {};
const registrar = (archivo: string, buf: Buffer, items: ReturnType<typeof calc>, extra: Record<string, unknown>) => {
  fs.writeFileSync(`${DIR}/${archivo}`, buf);
  esperado[archivo] = { lineas: items.map(i => ({ d: i.d, cant: i.c, unit: i.unit, total: i.total })), ...extra };
};

// 1) PDF digital simple, sin descuento, netos.
{
  const neto = suma(PELUQUERIA.map(i => i.total)), iva = Math.round(neto * 0.19);
  registrar('1-simple-sin-descuento.pdf', await pdf({
    proveedor: 'MUEBLES DE PRUEBA NORTE SpA', rut: '76.111.111-1', numero: 'P-1001', columnas: ['ITEM', 'DESCRIPCION', 'CANT.', 'P. UNITARIO', 'TOTAL'], anchos: [35, 285, 50, 90, 70],
    filas: PELUQUERIA.map((i, n) => [String(n + 1), i.d, String(i.c), `$ ${clp(i.unit)}`, `$ ${clp(i.total)}`]),
    pie: [`NETO: $ ${clp(neto)}`, `IVA 19%: $ ${clp(iva)}`, `TOTAL: $ ${clp(neto + iva)}`], condiciones: ['Valores netos en pesos chilenos.', 'Plazo de entrega: 10 días hábiles.', 'Validez de la oferta: 15 días.', 'Despacho incluido en Santiago.'],
  }), PELUQUERIA, { neto, proveedor: 'MUEBLES DE PRUEBA NORTE', iva: false, flete: null, dcto: null });
}

// 2) Excel con descuento por línea, dos hojas y flete.
{
  const flete = 185000, neto = suma(MOBILIARIO.map(i => i.total)) + flete, iva = Math.round(neto * 0.19);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['COMERCIAL PRUEBA SUR LTDA', '', '', '', 'DOCUMENTO DE PRUEBA'], ['RUT 77.222.222-2'], ['Cotización N° P-2002', '', 'Fecha', '18-12-2026'], ['Cliente', 'Inversiones Claro ARZ SpA'], [],
    ['Producto', 'Cantidad', 'Precio lista', 'Dcto %', 'Precio c/dcto', 'Total'],
    ...MOBILIARIO.map(i => [i.d, i.c, i.lista, i.dcto, i.unit, i.total]), [],
    ['', '', '', '', 'Flete a obra', flete], ['', '', '', '', 'NETO', neto], ['', '', '', '', 'IVA', iva], ['', '', '', '', 'TOTAL', neto + iva],
  ]), 'Cotizacion');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Condiciones'], ['Valores netos, más IVA'], ['Forma de pago: 30 días'], ['Plazo de entrega: 20 días corridos'], ['Validez: 10 días']]), 'Condiciones');
  registrar('2-excel-descuento-por-linea.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), MOBILIARIO, { neto, proveedor: 'COMERCIAL PRUEBA SUR', iva: false, flete, dcto: null });
}

// 3) Word: proveedor solo en el encabezado, descuento global 5 % y flete.
{
  const sub = suma(COCINA.map(i => i.total)), dctoM = Math.round(sub * 0.05), flete = 95000, neto = sub - dctoM + flete, iva = Math.round(neto * 0.19);
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const p = (s: string) => `<w:p><w:r><w:t xml:space="preserve">${s}</w:t></w:r></w:p>`;
  const tr = (c: (string | number)[]) => `<w:tr>${c.map(x => `<w:tc>${p(String(x))}</w:tc>`).join('')}</w:tr>`;
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/_rels/document.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="h1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>');
  z.file('word/header1.xml', `<?xml version="1.0"?><w:hdr ${w}>${p('INOXIDABLES DE PRUEBA SpA — RUT 78.333.333-3')}${p('DOCUMENTO DE PRUEBA')}</w:hdr>`);
  z.file('word/document.xml', `<?xml version="1.0"?><w:document ${w}><w:body>${p('COTIZACION P-3003 · Fecha 18-12-2026')}${p('Atención: Inversiones Claro ARZ SpA')}<w:tbl>${tr(['Cant.', 'Descripción', 'Valor unitario', 'Valor total'])}${COCINA.map(i => tr([i.c, i.d, `$ ${clp(i.unit)}`, `$ ${clp(i.total)}`])).join('')}${tr(['', '', 'Subtotal', `$ ${clp(sub)}`])}${tr(['', '', 'Descuento 5%', `-$ ${clp(dctoM)}`])}${tr(['', '', 'Flete', `$ ${clp(flete)}`])}${tr(['', '', 'Neto', `$ ${clp(neto)}`])}${tr(['', '', 'IVA 19%', `$ ${clp(iva)}`])}${tr(['', '', 'Total', `$ ${clp(neto + iva)}`])}</w:tbl>${p('Precios netos. Entrega en 25 días hábiles. Validez de la oferta: 20 días.')}<w:sectPr><w:headerReference w:type="default" r:id="h1"/></w:sectPr></w:body></w:document>`);
  registrar('3-word-descuento-global-y-flete.docx', await z.generateAsync({ type: 'nodebuffer' }), COCINA, { neto, proveedor: 'INOXIDABLES DE PRUEBA', iva: false, flete, dcto: 5 });
}

// 4) Foto de celular (girada, gris, comprimida), precios CON IVA incluido.
{
  const items = calc([['SILLA PELUQUERIA COLOR NEGRO', 5, 106900, 0], ['ESPEJO DE PELUQUERIA CON LUZ INTEGRADA', 5, 76750, 0], ['MESA PING PONG', 3, 260610, 0], ['KARDEX METALICO 4 CAJONES', 2, 189000, 0], ['PIZARRA BLANCA 240x120', 17, 58310, 0]]);
  const total = suma(items.map(i => i.total));
  const base = await pdf({
    proveedor: 'DISTRIBUIDORA DE PRUEBA CENTRO', rut: '79.444.444-4', numero: 'P-4004', columnas: ['CANT.', 'DETALLE', 'P. UNIT.', 'TOTAL'], anchos: [50, 300, 100, 82],
    filas: items.map(i => [String(i.c), i.d, clp(i.unit), clp(i.total)]), pie: [`TOTAL: $ ${clp(total)}`], condiciones: ['PRECIOS IVA INCLUIDO.', 'No incluye flete.', 'Entrega inmediata, sujeta a stock.'],
  });
  registrar('4-foto-celular-iva-incluido.jpg', foto(base, 1.5, 2.5, 55), items, { neto: total, proveedor: 'DISTRIBUIDORA DE PRUEBA CENTRO', iva: true, flete: null, dcto: null });
}

// 5) Escaneo complejo: dos columnas de precio según pago, descuento por línea y global.
{
  const items = calc([['LOCKER 1 PUERTA', 8, 61500, 7], ['LOCKER 2 PUERTAS', 14, 88900, 7], ['GABINETE AEREO MELAMINA', 2, 54990, 0], ['BIBLIOTECA CON PUERTAS COMPLETA', 2, 167800, 10], ['MESA DE CENTRO RECTANGULAR', 2, 47500, 0], ['COMEDOR MESA EAMES REDONDA BLANCA', 9, 69900, 3]]);
  const sub = suma(items.map(i => i.total)), dctoM = Math.round(sub * 0.04), neto = sub - dctoM, iva = Math.round(neto * 0.19);
  const base = await pdf({
    proveedor: 'MOBILIARIO PRUEBA BIOBIO LTDA', rut: '80.555.555-5', numero: 'P-5005', columnas: ['CANT', 'PRODUCTO', 'TARJETA', 'TRANSFER.', 'DCTO', 'P. FINAL', 'TOTAL'], anchos: [32, 215, 58, 62, 35, 62, 68],
    filas: items.map(i => [String(i.c), i.d, clp(Math.round(i.lista * 1.035)), clp(i.lista), `${i.dcto}%`, clp(i.unit), clp(i.total)]),
    pie: [`SUBTOTAL: ${clp(sub)}`, `DESCUENTO 4%: -${clp(dctoM)}`, `NETO: ${clp(neto)}`, `IVA: ${clp(iva)}`, `TOTAL: ${clp(neto + iva)}`],
    condiciones: ['Precio final válido pagando por transferencia. Valores netos + IVA.', 'Flete por cuenta del cliente. Mínimo de compra 2 unidades.', 'Plazo de entrega: 15 días hábiles. Validez 7 días.'],
  });
  const jpg = foto(base, 2, -0.8, 65);
  const doc = await PDFDocument.create(); const img = await doc.embedJpg(jpg);
  doc.addPage([img.width / 2, img.height / 2]).drawImage(img, { x: 0, y: 0, width: img.width / 2, height: img.height / 2 });
  registrar('5-escaneo-complejo.pdf', Buffer.from(await doc.save()), items, { neto, proveedor: 'MOBILIARIO PRUEBA BIOBIO', iva: false, flete: null, dcto: 4 });
}

fs.writeFileSync(`${DIR}/esperado.json`, JSON.stringify(esperado, null, 1));
console.log(fs.readdirSync(DIR).join('\n'));
