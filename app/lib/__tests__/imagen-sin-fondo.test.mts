import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { quitarFondoBlanco } from '../imagen-sin-fondo';

// 40×20: fondo de un color y un «trazo» azul al medio, guardado como JPEG (como la firma real).
async function firma(fondo: { r: number; g: number; b: number }) {
  const trazo = await sharp({ create: { width: 20, height: 6, channels: 3, background: { r: 30, g: 50, b: 150 } } }).png().toBuffer();
  return sharp({ create: { width: 40, height: 20, channels: 3, background: fondo } })
    .composite([{ input: trazo, left: 10, top: 7 }]).jpeg({ quality: 95 }).toBuffer();
}
const alfa = async (png: Buffer, x: number, y: number) =>
  (await sharp(png).raw().toBuffer())[(y * 40 + x) * 4 + 3];

test('fondo blanco queda transparente y el trazo se conserva', async () => {
  const png = await quitarFondoBlanco(await firma({ r: 255, g: 255, b: 255 }));
  assert.ok(png);
  assert.equal(await alfa(png, 1, 1), 0);
  assert.equal(await alfa(png, 20, 10), 255);
});

test('no toca una imagen sin borde blanco, ni una que ya es transparente, ni basura', async () => {
  assert.equal(await quitarFondoBlanco(await firma({ r: 90, g: 120, b: 90 })), null);
  const transparente = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  assert.equal(await quitarFondoBlanco(transparente), null);
  assert.equal(await quitarFondoBlanco(Buffer.from('no es imagen')), null);
});
