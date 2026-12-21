import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sugerirExigenciaFicha, veredictoFicha, normalizarExigencia } from '../compras-exigencia-ficha';

const reqs = (...t: string[]) => t.map(texto => ({ texto }));

test('productos genéricos: solo medidas o material → especificación a mano', () => {
  assert.equal(sugerirExigenciaFicha(reqs('Diámetro 6 mm', 'Material acero rápido HSS', 'Largo total mínimo 90 mm')), 'ESPECIFICACION');
  assert.equal(sugerirExigenciaFicha(reqs('Disco de 115 mm de diámetro', 'Espesor 1,0 mm', 'Para acero inoxidable')), 'ESPECIFICACION');
});

test('productos específicos: potencia, marca, norma o certificación → ficha obligatoria', () => {
  assert.equal(sugerirExigenciaFicha(reqs('Potencia mínima 750 W')), 'FICHA');
  assert.equal(sugerirExigenciaFicha(reqs('Diámetro 6 mm', 'Certificación SEC')), 'FICHA');
  assert.equal(sugerirExigenciaFicha(reqs('Cumple norma NCh 1234')), 'FICHA');
  assert.equal(sugerirExigenciaFicha(reqs('Marca y modelo del fabricante')), 'FICHA');
  assert.equal(sugerirExigenciaFicha(reqs('Presión máxima 8 bar')), 'FICHA');
});

test('un equipo con controlador, tanque o capacidad, o con más de 4 requisitos, exige ficha (freidora industrial del 891)', () => {
  assert.equal(sugerirExigenciaFicha(reqs('Freidora de un tanque de 28 Litros y dos cestas', 'Construcción de acero inoxidable', '4 patas ajustables', 'Controlador de temperatura de la cesta y sistema de protección', 'dimensiones 80X40X110 cm')), 'FICHA');
  assert.equal(sugerirExigenciaFicha(reqs('Largo 5 m', 'Cinta de acero', 'Ancho 19 mm', 'Con freno', 'Estuche incluido')), 'FICHA');
});

test('sin requisitos de las bases no hay con qué verificar una especificación: se exige ficha', () => {
  assert.equal(sugerirExigenciaFicha([]), 'FICHA');
});

test('solo FICHA o ESPECIFICACION son valores válidos', () => {
  assert.equal(normalizarExigencia('FICHA'), 'FICHA');
  assert.equal(normalizarExigencia('ESPECIFICACION'), 'ESPECIFICACION');
  assert.equal(normalizarExigencia('otra'), null);
  assert.equal(normalizarExigencia(null), null);
});

test('ficha obligatoria: sin ficha, sin comparar, con datos que faltan o que no cumple NO pasa; cumple pasa', () => {
  assert.equal(veredictoFicha('FICHA', []).pasa, false);
  assert.equal(veredictoFicha('FICHA', ['NO_CORRIDO']).pasa, false);
  assert.equal(veredictoFicha('FICHA', ['CON_PENDIENTES']).pasa, false);
  assert.equal(veredictoFicha('FICHA', ['NO_CUMPLE']).pasa, false);
  assert.equal(veredictoFicha('FICHA', ['NO_CUMPLE', 'CUMPLE']).pasa, true);
  assert.match(veredictoFicha('FICHA', []).motivo || '', /Falta la ficha/);
});

test('especificación a mano: pasa con la especificación escrita, salvo que incumpla las bases', () => {
  assert.equal(veredictoFicha('ESPECIFICACION', []).pasa, false);
  assert.match(veredictoFicha('ESPECIFICACION', []).motivo || '', /confirmar que cumple/);
  assert.equal(veredictoFicha('ESPECIFICACION', ['NO_CORRIDO']).pasa, true);
  assert.equal(veredictoFicha('ESPECIFICACION', ['CON_PENDIENTES']).pasa, true);
  assert.equal(veredictoFicha('ESPECIFICACION', ['NO_CUMPLE']).pasa, false);
});

test('genérico: una persona dice «cumple» sí/no y eso manda; para FICHA no cuenta', () => {
  assert.equal(veredictoFicha('ESPECIFICACION', [], true).pasa, true);
  assert.equal(veredictoFicha('ESPECIFICACION', ['NO_CUMPLE'], true).pasa, true);
  const no = veredictoFicha('ESPECIFICACION', ['NO_CORRIDO'], false);
  assert.equal(no.pasa, false);
  assert.match(no.motivo || '', /no cumple/);
  assert.equal(veredictoFicha('FICHA', [], true).pasa, false);
});
