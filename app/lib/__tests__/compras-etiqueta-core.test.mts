import test from 'node:test';
import assert from 'node:assert/strict';
import { leerOpcionesEtiqueta, textoSeguro, envolverTexto, FORMATOS } from '../compras-etiqueta-core';

const medir = (s: string) => s.length * 10;   // 10 pt por letra

test('opciones: valores por defecto', () => {
  const o = leerOpcionesEtiqueta(new URLSearchParams());
  assert.equal(o.formato, 'carta'); assert.equal(o.bultos, 1);
  assert.equal(o.logo, true); assert.equal(o.sku, true); assert.equal(o.direccion, false); assert.equal(o.licitacion, false);
});

test('opciones: lee el query, acota los bultos y descarta formatos desconocidos', () => {
  const o = leerOpcionesEtiqueta(new URLSearchParams('formato=media_carta&bultos=999&logo=0&sku=false&direccion=1&licitacion=true'));
  assert.equal(o.formato, 'media_carta'); assert.equal(o.bultos, 200);
  assert.equal(o.logo, false); assert.equal(o.sku, false); assert.equal(o.direccion, true); assert.equal(o.licitacion, true);
  const x = leerOpcionesEtiqueta({ formato: 'gigante', bultos: 'abc' });
  assert.equal(x.formato, 'carta'); assert.equal(x.bultos, 1);
  assert.equal(leerOpcionesEtiqueta({ bultos: 0 }).bultos, 1);
});

test('formatos: media carta es la mitad de la carta', () => {
  assert.equal(FORMATOS.media_carta.ancho, FORMATOS.carta.ancho);
  assert.equal(FORMATOS.media_carta.alto * 2, FORMATOS.carta.alto);
});

test('textoSeguro: deja tildes y ½, cambia lo que la fuente no dibuja', () => {
  assert.equal(textoSeguro('TERMINAL 1½” HI. Ñandú\n90°'), 'TERMINAL 1½” HI. Ñandú 90°');
  assert.equal(textoSeguro('A ≥ B → ok ✓'), 'A >= B ? ok ?');
  assert.equal(textoSeguro('  dos   espacios  '), 'dos espacios');
});

test('envolverTexto: ajusta por palabras', () => {
  assert.deepEqual(envolverTexto('uno dos tres cuatro', 90, medir), ['uno dos', 'tres', 'cuatro']);
});

test('envolverTexto: corta una palabra más larga que la línea', () => {
  assert.deepEqual(envolverTexto('abcdefghij', 50, medir), ['abcde', 'fghij']);
});

test('envolverTexto: respeta el máximo de líneas con puntos suspensivos', () => {
  const l = envolverTexto('uno dos tres cuatro cinco', 70, medir, 2);
  assert.equal(l.length, 2); assert.ok(l[1].endsWith('…'));
});
