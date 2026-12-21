import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, degrees } from 'pdf-lib';
import sharp from 'sharp';
import { escribirSobrePdf, hojasDePdf } from '../anexos-claude-pdf';

// Lo que se pide en píxeles de la vista tiene que aparecer ahí, también en hojas escaneadas giradas.
for (const giro of [0, 90, 180, 270]) {
  test(`escribe donde se pide con la hoja girada ${giro}°`, async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([600, 800]);
    p.setRotation(degrees(giro));
    p.setCropBox(10, 20, 560, 740);
    const salida = await escribirSobrePdf(Buffer.from(await doc.save()), [{ pagina: 1, x: 300, y: 200, texto: 'MMMMMM', tam: 30 }], [], {});
    const { hojas: [h] } = await hojasDePdf(salida, [1]);
    const { data, info } = await sharp(Buffer.from(h.jpg, 'base64')).greyscale().raw().toBuffer({ resolveWithObject: true });
    const xs: number[] = [], ys: number[] = [];
    for (let i = 0; i < data.length; i++) if (data[i] < 128) { xs.push(i % info.width); ys.push(Math.floor(i / info.width)); }
    assert.ok(xs.length, 'no quedó nada escrito');
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    assert.ok(Math.abs(x0 - 300) <= 5 && x1 > 420 && Math.abs(y1 - 200) <= 4 && y0 > 170, `cayó en x ${x0}-${x1}, y ${y0}-${y1}`);
  });
}
