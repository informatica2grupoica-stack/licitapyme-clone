// El editor tipo Word reescribe solo lo que la persona cambió, sobre el .docx original.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { aplicarEdicionWord, aplicarParrafos, vistaEditable } from '../anexos-word-editor';
import { verificarXmlBienFormado } from '../anexos-docx';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
const doc = (cuerpo: string) => `<w:document ${NS}><w:body>${cuerpo}<w:sectPr/></w:body></w:document>`;
const p = (id: string, dentro: string) => `<w:p w14:paraId="${id}">${dentro}</w:p>`;
const consolas = '<w:rPr><w:rFonts w:ascii="Consolas"/><w:color w:val="FF0000"/><w:sz w:val="18"/></w:rPr>';
const r = (t: string, rPr = '') => `<w:r>${rPr}<w:t>${t}</w:t></w:r>`;
const bien = (xml: string) => assert.equal(verificarXmlBienFormado(xml).valido, true, xml);

test('cambiar una palabra conserva la letra de cada trozo y no toca los demás párrafos', () => {
  const xml = doc(p('0000000A', r('Plazo: ') + r('5 días', consolas)) + p('0000000B', r('Intacto')));
  const s = aplicarParrafos(xml, [{ id: '0000000A', partes: [{ tramos: [{ r: '0000000A:0', t: 'Plazo: ' }, { r: '0000000A:1', t: '15 días' }] }] }]);
  bien(s);
  assert.ok(s.includes(`<w:r>${consolas}<w:t xml:space="preserve">15 días</w:t></w:r>`));
  assert.ok(s.includes(p('0000000B', r('Intacto'))));
});

test('negrita, tamaño, tabulación y salto quedan en el orden que pide Word', () => {
  const s = aplicarParrafos(doc(p('0000000A', r('Hola', consolas))), [{ id: '0000000A', partes: [{ alinear: 'centro', tramos: [{ r: '0000000A:0', t: 'a\tb\nc', b: true, u: true, pt: 14 }] }] }]);
  bien(s);
  assert.ok(s.includes('<w:rFonts w:ascii="Consolas"/><w:b w:val="1"/><w:color w:val="FF0000"/><w:sz w:val="28"/><w:szCs w:val="28"/><w:u w:val="single"/>'), s);
  assert.ok(/a<\/w:t><w:tab\/><w:t[^>]*>b<\/w:t><w:br\/><w:t[^>]*>c</.test(s));
  assert.ok(s.includes('<w:jc w:val="center"/>'));
});

test('escribir en un párrafo vacío usa la letra de la marca de párrafo', () => {
  const xml = doc(p('0000000A', `<w:pPr>${consolas}</w:pPr>`));
  assert.match(vistaEditable(xml).xml, /lk-0000000A-1v"\/><w:r><w:rPr><w:rFonts w:ascii="Consolas"/);
  const s = aplicarParrafos(xml, [{ id: '0000000A', partes: [{ tramos: [{ r: null, t: 'Nuevo & <listo>' }] }] }]);
  bien(s);
  assert.ok(s.includes(`<w:r>${consolas}<w:t xml:space="preserve">Nuevo &amp; &lt;listo&gt;</w:t></w:r>`));
});

test('Enter parte el párrafo con el mismo formato; borrar lo quita, salvo el último de una celda', () => {
  const pPr = '<w:pPr><w:jc w:val="both"/></w:pPr>';
  const xml = doc(p('0000000A', pPr + r('uno dos')) + p('0000000B', r('fuera')) + `<w:tbl><w:tr><w:tc>${p('0000000C', r('celda'))}</w:tc></w:tr></w:tbl>`);
  const s = aplicarParrafos(xml, [
    { id: '0000000A', partes: [{ tramos: [{ r: '0000000A:0', t: 'uno' }] }, { tramos: [{ r: '0000000A:0', t: 'dos' }] }] },
    { id: '0000000B', partes: [] }, { id: '0000000C', partes: [] },
  ]);
  bien(s);
  assert.ok(s.includes(`</w:p><w:p>${pPr}<w:r><w:t xml:space="preserve">dos</w:t></w:r></w:p>`));
  assert.ok(!s.includes('fuera') && !s.includes('0000000B'));
  assert.ok(s.includes('<w:tc><w:p w14:paraId="0000000C"></w:p></w:tc>'));
});

test('campos e imágenes de un párrafo editado no se pierden', () => {
  const campo = '<w:r><w:fldChar w:fldCharType="begin"/></w:r>';
  const s = aplicarParrafos(doc(p('0000000A', r('Hoja ') + campo + r('1'))), [{ id: '0000000A', partes: [{ tramos: [{ r: '0000000A:0', t: 'Página ' }, { r: '0000000A:2', t: '1' }] }] }]);
  assert.match(s, /Página <\/w:t><\/w:r><w:r><w:fldChar w:fldCharType="begin"\/><\/w:r><w:r>/);
});

test('la firma se agrega, se mueve a otro párrafo, cambia de tamaño y se borra', async () => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types></Types>');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const base = doc(p('0000000A', r('Nombre')) + p('0000000B', r('Firma')));
  const con = await aplicarEdicionWord(zip, base, { parrafos: [], quitar: [], poner: [{ imagen: 'firma:7', id: '0000000B', x: 10, y: -40, ancho: 100, alto: 50 }] }, c => (c === 'firma:7' ? png : null)) ?? '';
  bien(con);
  const [sello] = vistaEditable(con).sellos;
  assert.deepEqual({ ...sello, r: '' }, { r: '', ancho: 100, alto: 50, x: 10, y: -40 });

  // Se edita el párrafo donde estaba y a la vez se lleva la firma al otro.
  const movida = await aplicarEdicionWord(zip, con, {
    parrafos: [{ id: '0000000B', partes: [{ tramos: [{ r: '0000000B:1', t: 'Firma del representante' }] }] }],
    quitar: [], poner: [{ r: sello.r, id: '0000000A', x: 5, y: 6, ancho: 200, alto: 100 }],
  }, () => null) ?? '';
  bien(movida);
  assert.equal(movida.match(/<w:drawing>/g)?.length, 1);
  assert.ok(movida.indexOf('<w:drawing>') < movida.indexOf('Nombre') && movida.includes('Firma del representante'));
  const [otra] = vistaEditable(movida).sellos;
  assert.deepEqual({ ...otra, r: '' }, { r: '', ancho: 200, alto: 100, x: 5, y: 6 });

  const sin = await aplicarEdicionWord(zip, movida, { parrafos: [], quitar: [otra.r], poner: [] }, () => null) ?? '';
  bien(sin);
  assert.ok(!sin.includes('<w:drawing>'));
  assert.equal(await aplicarEdicionWord(zip, base, { parrafos: [{ id: '0000000F', partes: [] }], quitar: [], poner: [] }, () => null), null);
});
