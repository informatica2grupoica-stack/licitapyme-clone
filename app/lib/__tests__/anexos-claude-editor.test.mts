import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { escribirSobrePdf, leerMeta } from '../anexos-claude-pdf';

test('el borrador PDF recuerda lo que se le puso, para poder editarlo', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
  const original = Buffer.from(await doc.save());
  const textos = [{ pagina: 1, x: 100, y: 200, texto: 'Concepción — Ñuñoa' }];
  const salida = await escribirSobrePdf(original, textos, [], {}, { base: 7, textos, sellos: [] });
  assert.deepEqual(await leerMeta(salida), { base: 7, textos, sellos: [] });
  assert.equal(await leerMeta(original), null);
});
