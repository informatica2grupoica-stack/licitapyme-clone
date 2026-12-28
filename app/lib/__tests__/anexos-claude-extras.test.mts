// Casillas que el motor no ve, con la forma real de los anexos E y G de 1434-38-LE26.
//   npx tsx --test app/lib/__tests__/anexos-claude-extras.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { casillasExtra, completarMarcadores, escribirExtras, sinLlenar } from '../anexos-claude-extras';
import { conDescripcion } from '../anexos-claude-core';
import { listarParrafos } from '../anexos-docx';

let id = 0;
const p = (...runs: string[]) => {
  const pid = (++id).toString(16).padStart(8, '0').toUpperCase();
  return `<w:p w14:paraId="${pid}">${runs.map(t => `<w:r><w:t>${t}</w:t></w:r>`).join('')}</w:p>`;
};
const celda = (t: string) => `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${t ? p(t) : p()}</w:tc>`;
const XML = `<w:document><w:body>${[
  p('para la Licitación ', 'ID (debe indicar ', 'Id de la licitación)', ' declaro:'),
  p('Marque con una X el criterio que acredita:'),
  p('___ Se cuenta con convenio de reciclaje.'),
  p('___ Sello de excelencia.'),
  `<w:tbl><w:tr>${celda('Programa de integridad')}${celda('Indicar en qué documento se encuentra')}</w:tr><w:tr>${celda('Cuenta con programa de integridad')}${celda('')}</w:tr></w:tbl>`,
  p('_________________________'),
  p('Fecha: En Providencia a XX días del mes de diciembre de 2026'),
].join('')}</w:body></w:document>`;
const textos = (xml: string) => listarParrafos(xml).map(x => x.texto);

test('pone el ID y el día aunque vengan partidos, sin cambiar la cantidad de párrafos', () => {
  const r = completarMarcadores(XML, { codigo: '1434-38-LE26', dia: '17' });
  assert.equal(r.completados, 2);
  assert.ok(textos(r.xml).includes('para la Licitación ID 1434-38-LE26 declaro:'));
  assert.ok(textos(r.xml).includes('Fecha: En Providencia a 17 del mes de diciembre de 2026'));
  assert.equal(textos(r.xml).length, textos(XML).length);
  assert.deepEqual(sinLlenar(r.xml), []);
  assert.equal(sinLlenar(XML).length, 2);
});

test('ofrece las rayas para marcar y la celda vacía (no la raya de la firma)', () => {
  const c = casillasExtra(XML);
  assert.deepEqual(c.map(x => x.id.split(':')[0]), ['marca', 'marca', 'vacia']);
  assert.match(c[2].etiqueta, /Indicar en qué documento.*Cuenta con programa/);
});

test('marca solo lo elegido y llena la celda', () => {
  const c = casillasExtra(XML);
  const r = escribirExtras(XML, [{ id: c[0].id, valor: 'X' }, { id: c[1].id, valor: 'NO' }, { id: c[2].id, valor: 'Programa.pdf' }]);
  assert.equal(r.completados, 2);
  assert.ok(textos(r.xml).includes('_X_ Se cuenta con convenio de reciclaje.'));
  assert.ok(textos(r.xml).includes('___ Sello de excelencia.'));
  assert.ok(textos(r.xml).includes('Programa.pdf'));
});

test('quita «(SI/NO)» solo cuando ya está respondido', () => {
  const xml = `<w:document><w:body>${p('Mi representada SÍ', '(SI/NO) posee un programa')}${p('La empresa NO (Si/No) tiene')}${p('Mi representada _____ (SI/NO) posee')}</w:body></w:document>`;
  assert.deepEqual(textos(completarMarcadores(xml, { codigo: '1-1-LE26' }).xml), [
    'Mi representada SÍ posee un programa', 'La empresa NO tiene', 'Mi representada _____ (SI/NO) posee',
  ]);
});

test('sobre un .docx sin ids de párrafo (como sale de la pantalla): pone ID y día; si no hay nada que poner, devuelve el mismo archivo', async () => {
  const JSZip = (await import('jszip')).default;
  const { completarMarcadoresDeDocx } = await import('../anexos-claude-extras');
  const { abrirDocx } = await import('../anexos-docx');
  const docx = async (cuerpo: string) => {
    const zip = new JSZip();
    zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body>${cuerpo}</w:body></w:document>`);
    return zip.generateAsync({ type: 'nodebuffer' });
  };
  const sinIds = await docx('<w:p><w:r><w:t>Licitación </w:t></w:r><w:r><w:t>ID (debe indicar Id de la licitación)</w:t></w:r></w:p><w:p><w:r><w:t>Fecha: En Providencia a XX días del mes de diciembre de 2026</w:t></w:r></w:p>');
  const listo = await completarMarcadoresDeDocx(sinIds, '1434-38-LE26', { fecha_hoy_dia: '9' });
  assert.deepEqual(textos((await abrirDocx(listo)).xml), ['Licitación ID 1434-38-LE26', 'Fecha: En Providencia a 9 del mes de diciembre de 2026']);

  const nada = await docx('<w:p><w:r><w:t>Nada que completar</w:t></w:r></w:p>');
  assert.equal(await completarMarcadoresDeDocx(nada, '1-1-LE26', { fecha_hoy_dia: '9' }), nada);
});

test('Documento de la empresa: la descripción revisada va antes que un escaneo dañado, y sola si no hay texto', () => {
  const t = conDescripcion('RUT 76.902.659-2', 'R~T: l6.902.659~2')!;
  assert.ok(t.indexOf('76.902.659-2') < t.indexOf('l6.902.659~2'));
  assert.match(conDescripcion('Vigencia: indefinida', null)!, /Vigencia: indefinida/);
  assert.equal(conDescripcion(null, 'texto'), 'texto');
  assert.equal(conDescripcion(null, ''), null);
});
