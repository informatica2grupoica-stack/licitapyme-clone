// Carga masiva de cotizaciones: nada queda sin leer ni se sube dos veces, y una cotización larga se guarda con todas sus líneas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AVISO_LECTURA_INCOMPLETA, esperaAsignacionMs, monedaDelDocumento, motivoSinLeer, yaRegistrada } from '../carga-masiva-core';
import { MAX_TEXTO_COTIZACION, textoParaGuardar, textoParaLector } from '../lectura-verificar';

test('motivoSinLeer: sin lectura dice por qué; a medias también; un aviso común no es «sin leer»', () => {
  assert.equal(motivoSinLeer(null, 'El PDF tiene clave.'), 'El PDF tiene clave.');
  assert.match(motivoSinLeer(null, null)!, /está guardado/);
  assert.match(motivoSinLeer({ avisosLectura: ['La suma no cuadra.', `${AVISO_LECTURA_INCOMPLETA} faltan líneas.`] }, null)!, /faltan líneas/);
  assert.equal(motivoSinLeer({ avisosLectura: ['La suma no cuadra.'] }, null), null);
  assert.equal(motivoSinLeer({}, null), null);
  assert.match(motivoSinLeer({ avisosLectura: [], lineas: [], precioUnitario: null, precioTotal: null }, null)!, /ningún precio/);
  assert.equal(motivoSinLeer({ avisosLectura: [], lineas: [], precioUnitario: null, precioTotal: 5000 }, null), null);
});

test('moneda: euros y dólares nunca quedan como pesos', () => {
  assert.deepEqual(['EURO', '€', 'Dólar', 'us$ usd', 'pesos chilenos', null].map(monedaDelDocumento), ['EUR', 'EUR', 'USD', 'USD', 'CLP', 'CLP']);
});

test('yaRegistrada: reconoce el archivo que alcanzó a guardarse, sin confundirlo con uno anterior ni con otra fila', () => {
  const lista = [{ id: 1, archivoNombre: 'a.pdf' }, { id: 7, archivoNombre: 'a.pdf' }, { id: 8, archivoNombre: 'b.pdf' }];
  assert.equal(yaRegistrada(lista, 'a.pdf', new Set([1]), new Set()), 7);
  assert.equal(yaRegistrada(lista, 'a.pdf', new Set([1]), new Set([7])), null);
  assert.equal(yaRegistrada(lista, 'c.pdf', new Set(), new Set()), null);
});

test('mientras más cotizaciones, más se espera la asignación', () => assert.ok(esperaAsignacionMs(80) > esperaAsignacionMs(2)));

test('una cotización larga va entera a la IA y se guarda con toda su tabla', () => {
  const larga = 'línea de producto $1.000\n'.repeat(6_000);
  assert.equal(textoParaLector(larga, MAX_TEXTO_COTIZACION), larga);
  const tabla = 'ñ'.repeat(20_000);   // 40.000 bytes
  const g = textoParaGuardar(tabla, larga);
  assert.ok(g.cabe && g.texto.startsWith(tabla));
  assert.ok(Buffer.byteLength(g.texto) <= 60_000 && !g.texto.includes('\uFFFD'));
  assert.equal(textoParaGuardar('ñ'.repeat(40_000), '').cabe, false);
  assert.equal(textoParaGuardar('tabla\n', 'texto').texto, 'tabla\ntexto');
});
