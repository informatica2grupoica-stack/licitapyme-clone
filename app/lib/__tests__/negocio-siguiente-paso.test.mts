import test from 'node:test';
import assert from 'node:assert/strict';
import { barrasNegocio, siguientePasoNegocio as paso, tonoBarra, type AvanceNegocio } from '../negocio-siguiente-paso';

const listo: AvanceNegocio = { productos: 85, sinCosto: 0, sinCotizacion: 0, sinAprobar: 0, sobrePresupuesto: false, cotizados: 85, conPresupuesto: true, enAprobacion: 0, rechazados: 0, motivoRechazo: null, aviso: null, anexos: [] };
const anexo = (titulo: string, ok = true) => ({ titulo, listo: ok, observado: false });

test('cada pendiente lleva a donde se resuelve, en orden', () => {
  assert.equal(paso('ASIGNADO', false, null)?.destino, 'viabilidad');
  assert.equal(paso('ASIGNADO', true, null)?.destino, 'gestion');
  assert.equal(paso('EN_PROCESO', true, { ...listo, productos: 0 })?.destino, 'costeo');
  assert.match(paso('EN_PROCESO', true, { ...listo, sinCosto: 1, sinCotizacion: 85 })!.titulo, /1 producto$/);
  assert.equal(paso('EN_PROCESO', true, { ...listo, sinCotizacion: 3, sinAprobar: 85 })?.n, 2);
  assert.equal(paso('EN_PROCESO', true, { ...listo, sinAprobar: 2 })?.n, 3);
  assert.equal(paso('EN_PROCESO', true, listo)?.destino, 'anexos');
  assert.equal(paso('VISADO', true, listo)?.destino, 'postulacion');
});

test('sin ver toda la viabilidad no se ofrece decidir', () => {
  const p = paso('ASIGNADO', false, null, ['Qué cotizar', 'Preparar'])!;
  assert.equal(p.destino, 'viabilidad');
  assert.equal(p.boton, 'Seguir: Qué cotizar');
  assert.match(p.detalle, /Qué cotizar y Preparar/);
});

test('pasar el presupuesto se avisa antes de pedir cotizaciones', () => {
  assert.equal(paso('EN_PROCESO', true, { ...listo, sinCotizacion: 85, sobrePresupuesto: true })?.titulo, 'El precio pasa el presupuesto');
});

test('postulada, cerrada o sin datos: no se guía', () => {
  for (const e of ['POSTULADA', 'ADJUDICADA', 'DESCARTADA']) assert.equal(paso(e, true, listo), null);
  assert.equal(paso('EN_PROCESO', true, null), null);
});

test('aprobar: rechazo, espera y aviso del Auditor se dicen distinto', () => {
  const p = (x: Partial<AvanceNegocio>) => paso('EN_PROCESO', true, { ...listo, ...x })!;
  assert.match(p({ sinAprobar: 3, enAprobacion: 2, rechazados: 1, motivoRechazo: 'No cumple la medida' }).detalle, /No cumple la medida/);
  assert.match(p({ sinAprobar: 2, enAprobacion: 2 }).titulo, /^Esperando/);
  assert.equal(p({ sinAprobar: 2, enAprobacion: 1 }).boton, 'Enviar a aprobar');
  assert.equal(p({ aviso: 'Es global: hay que ofertar todo.' }).n, 3);
  assert.equal(p({ productos: 0, aviso: 'No hay ningún ítem ofertado.' }).n, 3);
});

test('anexos: nombra los que faltan y, completos, pasa solo a postular', () => {
  const con = (...anexos: AvanceNegocio['anexos']) => paso('ANEXOS', true, { ...listo, anexos }, [], 5)!;
  assert.match(con(anexo('A', false), anexo('B', false), anexo('C', false), anexo('D', false), anexo('E', false)).detalle, /A, B, C y 2 más/);
  assert.equal(con(anexo('A'), anexo('B', false)).n, 4);
  assert.equal(con(anexo('A')).destino, 'postular');
});

test('postular: se ofrece marcarla aunque ya haya cerrado, y no si falta algo', () => {
  const a = { ...listo, anexos: [anexo('Anexo 1'), anexo('Garantía de seriedad de la oferta', false)] };
  assert.equal(paso('VISADO', true, a, [], 5)?.destino, 'postulacion');
  assert.deepEqual(barrasNegocio('VISADO', a, undefined, 5)[4].puntos.filter(p => p.ok === false).map(p => p.texto), ['Anexos con su archivo (falta 1)', 'Garantía de seriedad de la oferta']);
  assert.match(paso('VISADO', true, { ...listo, anexos: [anexo('A')] }, [], -1)!.titulo, /ya cerró/);
});

test('sin presupuesto escrito no se afirma que el precio está dentro', () => {
  const b = barrasNegocio('EN_PROCESO', { ...listo, conPresupuesto: false }, undefined, 5);
  for (const i of [1, 4]) assert.ok(!b[i].puntos.some(p => /dentro del presupuesto/.test(p.texto)));
});

test('barras: cuentan lo hecho; la de decidir va por pestañas', () => {
  const b = barrasNegocio('EN_PROCESO', { ...listo, productos: 10, cotizados: 7, sinAprobar: 6 }, undefined, null);
  assert.deepEqual([b[1].hechos, b[1].total, b[2].hechos, b[2].total], [7, 10, 4, 10]);
  assert.deepEqual([barrasNegocio('ASIGNADO', null, ['Preparar'], 9)[0].hechos, barrasNegocio('ASIGNADO', null, ['Preparar'], 9)[0].total], [5, 6]);
});

test('color: rojo hoy, mañana o cerrada; ámbar a 2 o 3 días; tranquilo si está todo listo', () => {
  assert.deepEqual([-1, 0, 1, 2, 3, 4, null].map(d => tonoBarra(d, false)), ['rojo', 'rojo', 'rojo', 'ambar', 'ambar', 'normal', 'normal']);
  assert.equal(tonoBarra(1, true), 'normal');
});
