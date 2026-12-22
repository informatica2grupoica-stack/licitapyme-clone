import test from 'node:test';
import assert from 'node:assert/strict';
import { siguientePasoNegocio as paso, type AvanceNegocio } from '../negocio-siguiente-paso';

const listo: AvanceNegocio = { productos: 85, sinCosto: 0, sinCotizacion: 0, sinAprobar: 0, sobrePresupuesto: false };

test('cada pendiente lleva a donde se resuelve, en orden', () => {
  assert.equal(paso('ASIGNADO', false, null)?.destino, 'viabilidad');
  assert.equal(paso('ASIGNADO', true, null)?.destino, 'gestion');
  assert.equal(paso('EN_PROCESO', true, { ...listo, productos: 0 })?.destino, 'costeo');
  assert.match(paso('EN_PROCESO', true, { ...listo, sinCosto: 1, sinCotizacion: 85 })!.titulo, /1 producto$/);
  assert.equal(paso('EN_PROCESO', true, { ...listo, sinCotizacion: 3, sinAprobar: 85 })?.n, 3);
  assert.equal(paso('EN_PROCESO', true, { ...listo, sinAprobar: 2 })?.n, 4);
  assert.equal(paso('EN_PROCESO', true, listo)?.destino, 'anexos');
  assert.equal(paso('VISADO', true, listo)?.destino, 'postulacion');
});

test('pasar el presupuesto se avisa antes de pedir cotizaciones', () => {
  assert.equal(paso('EN_PROCESO', true, { ...listo, sinCotizacion: 85, sobrePresupuesto: true })?.titulo, 'El precio pasa el presupuesto');
});

test('postulada, cerrada o sin datos: no se guía', () => {
  for (const e of ['POSTULADA', 'ADJUDICADA', 'DESCARTADA']) assert.equal(paso(e, true, listo), null);
  assert.equal(paso('EN_PROCESO', true, null), null);
});
