// Regresión de los formularios de 3797-59-LE26. Correr con:
//   npx tsx --test app/lib/__tests__/anexos-llenado-3797.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { conCamposDerivados } from '../anexos-derivados';
import { generarAnexoFinal } from '../anexos-rellenar';
import { abrirDocx, agregarTextoBajoLineaFirma, listarParrafos } from '../anexos-docx';
import type { EmpresaCampos } from '../anexos-ia-motor';

const empresa = (direccion: string) => conCamposDerivados({
  razon_social: 'Comercial Prueba SpA', rut: '76.111.222-3', direccion,
  representante_nombre: 'Ana Rosa Pérez Soto', representante_rut: '11.111.111-1', representante_cargo: 'Gerente General',
} as EmpresaCampos);

const LETRA = '<w:rPr><w:rFonts w:ascii="Verdana" w:hAnsi="Verdana"/><w:sz w:val="20"/></w:rPr>';
const P = (t: string) => `<w:p><w:pPr>${LETRA}</w:pPr>${t ? `<w:r>${LETRA}<w:t>${t.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</w:t></w:r>` : ''}</w:p>`;
const celda = (...ps: string[]) => `<w:tc><w:tcPr><w:tcW w:w="2500" w:type="dxa"/></w:tcPr>${ps.map(P).join('')}</w:tc>`;
const fila = (...c: string[]) => `<w:tr>${c.join('')}</w:tr>`;

async function llenar(cuerpo: string, direccion = 'Barros Arana N°492 Of.78, Concepción') {
  const z = new JSZip();
  z.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body>${cuerpo}</w:body></w:document>`);
  const r = await generarAnexoFinal(await z.generateAsync({ type: 'nodebuffer' }), empresa(direccion), {}, [], '');
  const { xml } = await abrirDocx(r.buffer);
  return { xml, textos: listarParrafos(xml).map(p => p.texto.trim()) };
}

const DOMICILIO = P('DOMICILIO DEL OFERENTE:') + `<w:tbl><w:tblPr/>${
  fila(celda('CALLE:'), celda(''), celda('Nº', 'DPTO./OF:'), celda('')) + fila(celda('COMUNA'), celda(''), celda('CIUDAD'), celda(''))}</w:tbl>`;

test('«Nº» y «DPTO./OF:» en la misma celda: van el número y la oficina', async () => {
  assert.ok((await llenar(DOMICILIO)).textos.includes('492, Of. 78'));
  assert.ok((await llenar(DOMICILIO, 'Barros Arana N°492, Concepción')).textos.includes('492'), 'sin oficina, solo el número');
});

test('pie «raya / <Nombre y firma> / <Representante Legal…>»: el nombre va una sola vez', async () => {
  const { textos } = await llenar(P('DECLARACIÓN JURADA') + P('Declaro conocer las bases de la licitación.') + P('________________________________') + P('<Nombre y firma>') + P('<Representante Legal o persona natural según corresponda >'));
  assert.equal(textos.join('\n').split('Ana Rosa Pérez Soto').length - 1, 1);
  assert.equal(textos.at(-1), 'Gerente General');
});

test('el nombre sobre la firma usa la letra del anexo aunque el hueco venga vacío', () => {
  const xml = agregarTextoBajoLineaFirma(P('').replace('<w:p>', '<w:p w14:paraId="4AA90D1B">'), '4AA90D1B', ['Ana Rosa Pérez Soto']);
  assert.match(xml.match(/<w:r>[\s\S]*Ana Rosa Pérez Soto/)?.[0] ?? '', /Verdana[\s\S]*w:sz w:val="20"/);
});
