import test from 'node:test';
import assert from 'node:assert/strict';
import { barrasNegocio, compararPresupuesto, siguientePasoNegocio as paso, tonoBarra, type AvanceNegocio } from '../negocio-siguiente-paso';

const listo: AvanceNegocio = { productos: 85, sinCosto: 0, sinCotizacion: 0, sinAprobar: 0, presupuesto: 'dentro', cotizados: 85, enAprobacion: 0, rechazados: 0, motivoRechazo: null, aviso: null, anexos: [] };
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
  assert.equal(paso('EN_PROCESO', true, { ...listo, sinCotizacion: 85, presupuesto: 'pasa' })?.titulo, 'El precio pasa el presupuesto');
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

test('solo se afirma que el precio cabe si hay tope, están todos los precios y se oferta todo', () => {
  for (const presupuesto of [null, 'incompleto', 'parcial'] as const) {
    const b = barrasNegocio('EN_PROCESO', { ...listo, presupuesto }, undefined, 5);
    for (const i of [1, 4]) assert.ok(!b[i].puntos.some(p => p.ok && /presupuesto/.test(p.texto)));
  }
  const c = { tope: 100, venta: 90, lineaPasa: false, sinPrecio: 0, parcial: false };
  assert.equal(compararPresupuesto(c), 'dentro');
  assert.equal(compararPresupuesto({ ...c, venta: 100 }), 'dentro');
  assert.equal(compararPresupuesto({ ...c, venta: 101, sinPrecio: 3, parcial: true }), 'pasa');
  assert.equal(compararPresupuesto({ ...c, tope: null, lineaPasa: true }), 'pasa');
  assert.equal(compararPresupuesto({ ...c, sinPrecio: 1 }), 'incompleto');
  assert.equal(compararPresupuesto({ ...c, parcial: true }), 'parcial');
  assert.equal(compararPresupuesto({ ...c, tope: null }), null);
});

test('anexo reconocido en Documentos: cuenta, dice qué archivo es y pide confirmarlo antes de postular', () => {
  const a: AvanceNegocio = { ...listo, anexos: [anexo('Anexo 1'), { ...anexo('Anexo 5'), archivo: 'ANEXO N° 5.pdf' }] };
  assert.equal(paso('ANEXOS', true, a, [], 5)?.titulo, 'Confirma los anexos y postula');
  const b = barrasNegocio('ANEXOS', a, undefined, 5)[3];
  assert.equal(b.hechos, 2);
  assert.match(b.puntos[1].texto, /en Documentos: ANEXO N° 5\.pdf/);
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

test('con cotización pero sin ficha: pide la ficha antes de mandar a aprobar', () => {
  const p = (x: Partial<AvanceNegocio>) => paso('EN_PROCESO', true, { ...listo, sinAprobar: 1, ...x })!;
  assert.equal(p({ sinFicha: 1 }).boton, 'Subir fichas');
  assert.equal(p({ sinFicha: 1, fichasSueltas: 2 }).boton, 'Ver fichas');
  assert.equal(p({ sinFicha: 0, fichasSueltas: 1 }).boton, 'Ver fichas');
  assert.equal(p({ sinFicha: 1, sinCotizacion: 1 }).boton, 'Subir cotizaciones');
  assert.equal(p({ porUnir: 1, sinCotizacion: 1, fichasSueltas: 1 }).destino, 'unir');
  assert.equal(p({ porConfirmar: 2, fichasSueltas: 1 }).boton, 'Ver propuestas');
  assert.equal(p({ sinElegir: 1 }).pregunta, '¿Cuál cotización conviene?');
});

test('mientras lee y compara solo espera: no pide elegir ni aprobar', () => {
  const p = (x: Partial<AvanceNegocio>) => paso('EN_PROCESO', true, { ...listo, sinAprobar: 1, ...x })!;
  assert.equal(p({ trabajando: 2, sinElegir: 1, fichasSueltas: 3 }).espera, true);
  assert.equal(p({ trabajando: 0, sinElegir: 1 }).espera, undefined);
});

test('dice cuántas cotizaciones tienen ficha y de quién falta', () => {
  const pendientes = { sinCosto: [], sinCotizacion: [], sinAprobar: [], sinFicha: ['Uno'] };
  const p = paso('EN_PROCESO', true, { ...listo, sinAprobar: 1, sinElegir: 1, sinFicha: 1, cotizaciones: 3, pendientes })!;
  assert.match(p.titulo, /2 de 3/);
  assert.match(p.detalle, /Sin ficha: Uno/);
});

test('sin costo: primero lo cotizado, después pedir cotizaciones y al final escribir precios a mano', () => {
  const p = (x: Partial<AvanceNegocio>) => paso('EN_PROCESO', true, { ...listo, productos: 44, sinCosto: 40, sinAprobar: 44, ...x })!;
  assert.equal(p({ porUnir: 2, porConfirmar: 1, cotizadosSinCosto: 5, sinCotizacion: 35 }).destino, 'unir');
  assert.deepEqual([p({ porConfirmar: 1, cotizadosSinCosto: 5, sinCotizacion: 35 }).boton, p({ porConfirmar: 1 }).n], ['Ver propuestas', 2]);
  assert.match(p({ cotizadosSinCosto: 5, sinCotizacion: 35 }).titulo, /^Pasa al costeo el precio de 5/);
  const subir = p({ sinCotizacion: 40 });
  assert.deepEqual([subir.boton, subir.otro?.destino], ['Subir cotizaciones', 'costeo']);
  assert.match(p({ sinCotizacion: 0 }).titulo, /^Ponle costo a 40/);
});

test('una propuesta dudosa se confirma antes de pedir más cotizaciones, y no tapa un rechazo', () => {
  assert.deepEqual([paso('EN_PROCESO', true, { ...listo, sinAprobar: 5, sinCotizacion: 3, porConfirmar: 1 })!.boton], ['Ver propuestas']);
  assert.match(paso('EN_PROCESO', true, { ...listo, sinAprobar: 5, rechazados: 1, porConfirmar: 1 })!.titulo, /^Rechazaron/);
});
