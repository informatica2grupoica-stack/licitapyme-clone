// 8 COTIZACIONES FICTICIAS para Compras (licitación 2428-42-LE26, equipamiento de plaza), con la respuesta correcta en esperado.json.
//   npx tsx scripts/banco-lectura/generar-pruebas-compras.mts
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import * as mupdf from 'mupdf';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const DIR = 'scripts/banco-lectura/datos/pruebas-compras-2428-42';
fs.mkdirSync(DIR, { recursive: true });
const clp = (n: number) => n.toLocaleString('es-CL');
const suma = (l: number[]) => l.reduce((a, b) => a + b, 0);

type Item = [desc: string, cant: number, lista: number, dcto: number];
const calc = (items: Item[]) => items.map(([d, c, lista, dcto]) => {
  const unit = Math.round(lista * (100 - dcto) / 100);
  return { d, c, lista, dcto, unit, total: unit * c };
});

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
  t('Señores: INVERSIONES CLARO ARZ SPA', 40); y -= 12; t('Ref: Licitación 2428-42-LE26', 40); y -= 24;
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


// [descripción, cantidad, precio base]
const BASE: Array<[string, number, number]> = [
  ['Mesa de ajedrez de acero', 2, 185000], ['Máquina ejercicio infantil volantes giratorios', 1, 420000], ['Máquina ejercicio infantil bicicleta estática de acero', 3, 310000],
  ['Máquina ejercicio 3 pedestales giratorios', 1, 465000], ['Circuito de calistenia de acero', 1, 1890000], ['Juego giratorio infantil uso público', 1, 690000],
  ['Juego Infantil Metálico forma de auto', 1, 540000], ['Toldo vela (HDPE) 9x7 mts', 1, 380000], ['Juego modular metálico con plataformas y resbalines', 1, 2750000],
  ['Columpio circular tipo nido', 1, 395000], ['Juego infantil de resortes de uso público', 4, 148000], ['Juego giratorio de 4 asientos', 1, 610000],
  ['Columpio metálico con asiento inclusivo', 1, 720000], ['Toldo vela de 9 x 7 metros', 1, 365000],
];
/** Precios de un proveedor: factor sobre el base, ítems que cotiza (1..14) y descuento de línea. */
const prov = (factor: number, cuales: number[], dcto = 0) => calc(cuales.map(n => [BASE[n - 1][0], BASE[n - 1][1], Math.round(BASE[n - 1][2] * factor / 10) * 10, dcto] as Item));
const todos = BASE.map((_, i) => i + 1);
const rango = (a: number, b: number) => todos.slice(a - 1, b);
const totales = (items: ReturnType<typeof calc>, dcto = 0, flete = 0) => { const sub = suma(items.map(i => i.total)), d = Math.round(sub * dcto / 100), neto = sub - d + flete, iva = Math.round(neto * 0.19); return { sub, d, neto, iva, total: neto + iva }; };
const esperado: Record<string, unknown> = {};
const registrar = (archivo: string, buf: Buffer, items: ReturnType<typeof calc>, extra: Record<string, unknown>) => {
  fs.writeFileSync(`${DIR}/${archivo}`, buf);
  esperado[archivo] = { lineas: items.map(i => ({ d: i.d, cant: i.c, unit: i.unit, total: i.total })), ...extra };
};
const simple = (proveedor: string, rut: string, numero: string, items: ReturnType<typeof calc>, t: ReturnType<typeof totales>, extraPie: string[], condiciones: string[]) => pdf({
  proveedor, rut, numero, columnas: ['ITEM', 'DESCRIPCION', 'CANT.', 'P. UNITARIO', 'TOTAL'], anchos: [35, 285, 50, 90, 70],
  filas: items.map((i, n) => [String(n + 1), i.d, String(i.c), `$ ${clp(i.unit)}`, `$ ${clp(i.total)}`]),
  pie: [...extraPie, `NETO: $ ${clp(t.neto)}`, `IVA 19%: $ ${clp(t.iva)}`, `TOTAL: $ ${clp(t.total)}`], condiciones,
});
const hoja = (filas: unknown[][], tipo: 'xlsx' | 'biff8') => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), 'Cotizacion'); return XLSX.write(wb, { type: 'buffer', bookType: tipo }) as Buffer; };

{ const i = prov(1, todos), t = totales(i);
  registrar('1-pdf-completo.pdf', await simple('PLAZAS DE PRUEBA NORTE SpA', '76.111.111-1', 'N-101', i, t, [], ['Valores netos en pesos chilenos.', 'Plazo de entrega: 30 días corridos.', 'Validez de la oferta: 15 días.', 'Despacho incluido.']), i, { neto: t.neto }); }

{ const i = prov(1.08, todos, 8), t = totales(i, 0, 420000);
  registrar('2-excel-descuento-por-linea-y-flete.xlsx', hoja([['JUEGOS PRUEBA SUR LTDA', '', '', '', '', 'DOCUMENTO DE PRUEBA'], ['RUT 77.222.222-2'], ['Cotización N° S-202', '', 'Fecha', '18-12-2026'], [],
    ['Producto', 'Cantidad', 'Precio lista', 'Dcto %', 'Precio c/dcto', 'Total'], ...i.map(x => [x.d, x.c, x.lista, x.dcto, x.unit, x.total]), [],
    ['', '', '', '', 'Flete a obra', 420000], ['', '', '', '', 'NETO', t.neto], ['', '', '', '', 'IVA', t.iva], ['', '', '', '', 'TOTAL', t.total], ['Valores netos. Plazo de entrega 25 días. Validez: 10 días.']], 'xlsx'), i, { neto: t.neto, flete: 420000 }); }

{ const i = prov(0.96, rango(9, 14)), t = totales(i, 5, 150000);
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const p = (s: string) => `<w:p><w:r><w:t xml:space="preserve">${s}</w:t></w:r></w:p>`;
  const tr = (c: (string | number)[]) => `<w:tr>${c.map(x => `<w:tc>${p(String(x))}</w:tc>`).join('')}</w:tr>`;
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0"?><w:document ${w}><w:body>${p('METALJUEGOS DE PRUEBA SpA — RUT 78.333.333-3 — DOCUMENTO DE PRUEBA')}${p('COTIZACION M-303 · Fecha 18-12-2026')}<w:tbl>${tr(['Cant.', 'Descripción', 'Valor unitario', 'Valor total'])}${i.map(x => tr([x.c, x.d, `$ ${clp(x.unit)}`, `$ ${clp(x.total)}`])).join('')}${tr(['', '', 'Subtotal', `$ ${clp(t.sub)}`])}${tr(['', '', 'Descuento 5%', `-$ ${clp(t.d)}`])}${tr(['', '', 'Flete', '$ 150.000'])}${tr(['', '', 'Neto', `$ ${clp(t.neto)}`])}${tr(['', '', 'IVA 19%', `$ ${clp(t.iva)}`])}${tr(['', '', 'Total', `$ ${clp(t.total)}`])}</w:tbl>${p('Precios netos. Solo cotizamos juegos. Entrega en 35 días hábiles. Validez de la oferta: 20 días.')}</w:body></w:document>`);
  registrar('3-word-descuento-global-y-flete.docx', await z.generateAsync({ type: 'nodebuffer' }), i, { neto: t.neto, flete: 150000, dcto: 5 }); }

{ const i = prov(1.19 * 1.04, rango(1, 7)), total = suma(i.map(x => x.total));
  const base = await pdf({ proveedor: 'FERRETERIA DE PRUEBA CENTRO', rut: '79.444.444-4', numero: 'C-404', columnas: ['CANT.', 'DETALLE', 'P. UNIT.', 'TOTAL'], anchos: [50, 300, 100, 82],
    filas: i.map(x => [String(x.c), x.d, clp(x.unit), clp(x.total)]), pie: [`TOTAL: $ ${clp(total)}`], condiciones: ['PRECIOS IVA INCLUIDO.', 'No incluye flete.', 'Entrega inmediata, sujeta a stock.'] });
  registrar('4-foto-celular-iva-incluido.jpg', foto(base, 1.5, 2.5, 55), i, { neto: total, iva: true }); }

{ const i = prov(1.02, [1, 3, 5, 8, 11, 14], 7), t = totales(i, 4);
  const base = await pdf({ proveedor: 'RECREACION PRUEBA BIOBIO LTDA', rut: '80.555.555-5', numero: 'B-505', columnas: ['CANT', 'PRODUCTO', 'TARJETA', 'TRANSFER.', 'DCTO', 'P. FINAL', 'TOTAL'], anchos: [32, 215, 58, 62, 35, 62, 68],
    filas: i.map(x => [String(x.c), x.d, clp(Math.round(x.lista * 1.035)), clp(x.lista), `${x.dcto}%`, clp(x.unit), clp(x.total)]),
    pie: [`SUBTOTAL: ${clp(t.sub)}`, `DESCUENTO 4%: -${clp(t.d)}`, `NETO: ${clp(t.neto)}`, `IVA: ${clp(t.iva)}`, `TOTAL: ${clp(t.total)}`], condiciones: ['Precio final válido pagando por transferencia. Valores netos + IVA.', 'Flete por cuenta del cliente. Plazo de entrega: 15 días hábiles. Validez 7 días.'] });
  const doc = await PDFDocument.create(); const img = await doc.embedJpg(foto(base, 2, -0.8, 65));
  doc.addPage([img.width / 2, img.height / 2]).drawImage(img, { x: 0, y: 0, width: img.width / 2, height: img.height / 2 });
  registrar('5-escaneo-dos-precios.pdf', Buffer.from(await doc.save()), i, { neto: t.neto, dcto: 4 }); }

{ const i = prov(0.93, [2, 4, 6, 7, 10, 12, 13]), t = totales(i);
  const base = await simple('IMPORTADORA DE PRUEBA AUSTRAL', '81.666.666-6', 'A-606', i, t, [], ['Valores netos.', 'Entrega: 45 días (importado).']);
  const page = mupdf.Document.openDocument(base, 'application/pdf').loadPage(0);
  registrar('6-captura-pantalla.png', Buffer.from(page.toPixmap(mupdf.Matrix.scale(1.6, 1.6), mupdf.ColorSpace.DeviceRGB, false).asPNG()), i, { neto: t.neto }); }

{ const i = prov(1.12, rango(1, 8)), t = totales(i);
  registrar('7-excel-antiguo.xls', hoja([['MAESTRANZA DE PRUEBA LTDA'], ['RUT: 82.777.777-7'], ['COTIZACION X-707'], [], ['Cant', 'Detalle', 'Unitario', 'Subtotal'], ...i.map(x => [x.c, x.d, x.unit, x.total]), ['', '', 'Neto', t.neto], ['', '', 'IVA', t.iva], ['', '', 'Total', t.total]], 'biff8'), i, { neto: t.neto }); }

{ const i = prov(1.05, [9, 11]), t = totales(i, 0, 95000);
  registrar('8-correo-texto.txt', Buffer.from(`De: ventas@pruebasur.cl\nAsunto: cotizacion (DOCUMENTO DE PRUEBA)\n\nEstimados, somos DISTRIBUIDORA PRUEBA MAULE, rut 83.888.888-8. Les cotizo:\n\n${i.map(x => `- ${x.c} x ${x.d}: $${clp(x.unit)} c/u + IVA`).join('\n')}\n\nFlete a la comuna $95.000 neto. Entrega en 3 semanas. Precios válidos por 10 días.\n\nSaludos\n`, 'utf8'), i, { neto: t.neto, flete: 95000 }); }

fs.writeFileSync(`${DIR}/esperado.json`, JSON.stringify(esperado, null, 1));
console.log(fs.readdirSync(DIR).join('\n'));
