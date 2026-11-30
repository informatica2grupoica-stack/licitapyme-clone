import test from 'node:test';
import assert from 'node:assert/strict';
import { leerOpcionesEtiqueta, textoSeguro, envolverTexto, FORMATOS, leerArmado, asignado, armadoCalza, revisarArmado, unidadesSinAsignar } from '../compras-etiqueta-core';

const medir = (s: string) => s.length * 10;   // 10 pt por letra

test('opciones: valores por defecto', () => {
  const o = leerOpcionesEtiqueta(new URLSearchParams());
  assert.equal(o.formato, 'carta');
  assert.equal(o.logo, true); assert.equal(o.sku, true); assert.equal(o.licitacion, true);
});

test('opciones: lee el query y descarta formatos desconocidos', () => {
  const o = leerOpcionesEtiqueta(new URLSearchParams('formato=media_carta&logo=0&sku=false&licitacion=0'));
  assert.equal(o.formato, 'media_carta');
  assert.equal(o.logo, false); assert.equal(o.sku, false); assert.equal(o.licitacion, false);
  assert.equal(leerOpcionesEtiqueta({ formato: 'gigante' }).formato, 'carta');
});

const LINEAS = [{ sku: 'A', nombre: 'Terminal', cantidad: 500 }, { sku: 'B', nombre: 'Copla', cantidad: 2.5 }];
const DEST = { nombre: 'Cliente', direccion: 'Calle 1' };

test('armado: limpia basura, junta ítems repetidos y nunca lanza', () => {
  assert.deepEqual(leerArmado(null).bultos, []);
  const a = leerArmado({ destinatario: { nombre: '  X  ' }, bultos: [{ items: [
    { linea: 0, sku: 'A', cantidad: 100 }, { linea: 0, sku: 'A', cantidad: 50 }, { linea: -1, sku: 'A', cantidad: 1 },
    { linea: 1, sku: 'B', cantidad: 0 }, { linea: 1.5, sku: 'B', cantidad: 3 }, { linea: 1, sku: 'B', cantidad: 'x' },
  ] }, null] });
  assert.equal(a.destinatario.nombre, 'X');
  assert.deepEqual(a.bultos, [{ items: [{ linea: 0, sku: 'A', cantidad: 150 }] }, { items: [] }]);
});

test('armado: completo en dos bultos no tiene problemas', () => {
  const a = leerArmado({ destinatario: DEST, bultos: [
    { items: [{ linea: 0, sku: 'A', cantidad: 300 }, { linea: 1, sku: 'B', cantidad: 2.5 }] }, { items: [{ linea: 0, sku: 'A', cantidad: 200 }] }] });
  assert.equal(asignado(a.bultos, 0), 500);
  assert.deepEqual(revisarArmado(LINEAS, a), []);
});

test('armado: avisa sobrantes, bulto vacío y destinatario incompleto', () => {
  const a = leerArmado({ bultos: [{ items: [{ linea: 0, sku: 'A', cantidad: 501 }] }, { items: [] }] });
  const p = revisarArmado(LINEAS, a).join(' ');
  for (const t of [/destinatario/, /dirección/, /bulto 2 está vacío/, /Hay 1 unidades de más/]) assert.match(p, t);
});

test('armado: un reparto parcial se puede imprimir y cuenta lo que queda fuera', () => {
  const a = leerArmado({ destinatario: DEST, bultos: [{ items: [{ linea: 0, sku: 'A', cantidad: 200 }] }] });
  assert.deepEqual(revisarArmado(LINEAS, a), []);
  assert.equal(unidadesSinAsignar(LINEAS, a.bultos), 302.5);
});

test('armado: si la nota cambió en Obuma no se imprime', () => {
  const a = leerArmado({ destinatario: DEST, bultos: [{ items: [{ linea: 0, sku: 'OTRO', cantidad: 500 }] }] });
  assert.equal(armadoCalza(LINEAS, a.bultos), false);
  assert.match(revisarArmado(LINEAS, a)[0], /cambió en Obuma/);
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
