import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarPauta, avisoDePlazo, mesesDeGarantia, pautaEnTexto } from '../anexos-pauta-core';

type Op = { estado?: string; marca?: string; plazo?: [number, string] | null; garantia?: string; exige?: string; noCumple?: number };
let id = 0;
const linea = (item: number, op: Op | null, extra: object = {}) => ({
  filaId: `f${item}`, item, lineaReal: 1, detalle: `Producto ${item}`, noOfertada: false,
  opciones: op ? [{
    id: ++id, estado: op.estado ?? 'aprobada', marca: op.marca ?? 'Acme', modelo: 'X1', plazoExcedido: null,
    producto: { plazoDias: op.plazo?.[0] ?? null, plazoTexto: op.plazo ? op.plazo.join(' ') : '', tipoDias: op.plazo?.[1] ?? 'no_declarado', garantia: op.garantia ?? '', marca: '', modelo: '' },
    tecnico: { resultado: { filas: op.exige ? [{ requeridoTexto: op.exige }] : [], resumen: { cumple: 1, noCumple: op.noCumple ?? 0, total: 1 + (op.noCumple ?? 0) } } },
  }] : [], ...extra,
});
const pauta = (lineas: object[], maximo: object | null = { max: 20, unidad: 'días hábiles' }, mas: object = {}) =>
  armarPauta({ panel: { lineas } as never, prepost: null, maximo, comerciales: [], exigencias: [], textos: new Map(), ...mas });

test('pauta: el plazo es el del proveedor más lento, y nunca se propone uno que no se cumple', () => {
  assert.equal(pauta([linea(1, { plazo: [5, 'hábiles'] }), linea(2, { plazo: [12, 'hábiles'] })]).plazo.propuesto, '12 días hábiles');
  // Uno no dice el plazo, o pasa el máximo: queda en blanco y se explica.
  assert.equal(pauta([linea(1, { plazo: [5, 'hábiles'] }), linea(2, { plazo: null })]).plazo.propuesto, '');
  const pasado = pauta([linea(1, { plazo: [25, 'hábiles'] })]);
  assert.equal(pasado.plazo.propuesto, '');
  assert.match(pasado.plazo.porque, /25 días hábiles.*máximo de las bases es 20 días hábiles/);
  // Hábiles del proveedor contra corridos de las bases.
  assert.equal(pauta([linea(1, { plazo: [10, 'hábiles'] })], { max: 20, unidad: 'días corridos' }).plazo.propuesto, '14 días corridos');
});

test('pauta: lo que el equipo ya aprobó manda, pero se avisa si el proveedor no llega', () => {
  const p = pauta([linea(1, { plazo: [25, 'hábiles'] })], undefined, { comerciales: [{ titulo: 'Plazo de vigencia de la oferta', valorTexto: '90 días' }, { titulo: 'Plazo de entrega', valorTexto: '15 días hábiles' }] });
  assert.equal(p.plazo.propuesto, '15 días hábiles');
  assert.match(avisoDePlazo(p.plazo.propuesto, p.plazo), /Prometes 15 días hábiles.*entrega en 25/);
});

test('pauta: revisa lo que la persona escribe', () => {
  const { plazo } = pauta([linea(1, { plazo: [10, 'hábiles'] })]);
  assert.equal(avisoDePlazo('10 días hábiles', plazo), '');
  assert.match(avisoDePlazo('5 días hábiles', plazo), /entrega en 10 días/);
  assert.match(avisoDePlazo('30 días hábiles', plazo), /pasa el máximo/);
  assert.equal(avisoDePlazo('', plazo), '');
});

test('pauta: la garantía se compara con la exigida y no se inventa', () => {
  assert.equal(mesesDeGarantia('Garantía mínima de 2 años'), 24);
  assert.equal(mesesDeGarantia('Boleta de garantía de fiel cumplimiento por 12 meses'), null);
  assert.equal(mesesDeGarantia('Entrega en 6 meses'), null);
  const corta = pauta([linea(1, { garantia: '6 meses', exige: 'Garantía de 12 meses' })]);
  assert.equal(corta.garantia.propuesta, '');
  assert.ok(corta.dudas.some(d => d.grave && /6 meses de garantía y las bases exigen 12/.test(d.texto)));
  assert.equal(pauta([linea(1, { garantia: '2 años', exige: 'Garantía de 12 meses' }), linea(2, { garantia: '18 meses' })]).garantia.propuesta, '18 meses');
  assert.equal(pauta([linea(1, { exige: 'Garantía de 12 meses' })]).garantia.propuesta, '');
});

test('pauta: a Claude le llega qué se oferta, qué no y qué queda en blanco, sin proveedores ni precios', () => {
  const p = pauta([linea(1, { plazo: [5, 'hábiles'] }), linea(2, { estado: 'verificada' }), linea(3, null, { noOfertada: true })]);
  const t = pautaEnTexto(p, { plazo: '8 días hábiles', garantia: '' });
  assert.match(t, /Plazo de entrega a ofrecer: 8 días hábiles/);
  assert.match(t, /Garantía de los productos a ofrecer: SIN DEFINIR/);
  assert.match(t, /1\.1\. Producto 1 \| marca: Acme \| modelo: X1/);
  assert.match(t, /sin aprobar[^\n]*\n- 1\.2\. Producto 2/);
  assert.match(t, /NO se ofertan:\n- 1\.3\. Producto 3/);
  assert.doesNotMatch(t, /proveedor.*\$|\$/);
});
