// Estado del negocio para el conector de Claude: etapa, fase, plazo y qué falta.
//   npx tsx --test app/lib/__tests__/anexos-claude-estado.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarEstado, faseDe } from '../anexos-claude-estado-core';

const ahora = new Date('2026-12-09T12:00:00Z');
const base = {
  etapa: 'EN_PROCESO', cierre: new Date('2026-12-12T12:00:00Z'), postuladaEn: null, ahora, encargado: 'Ana',
  empresaQuePostula: 'Empresa X', estadoMercadoPublico: 'Publicada', congelado: false, causalesPrePostulacion: null,
};

test('en preparación con empresa: se puede trabajar y faltan 72 horas', () => {
  const r = armarEstado(base);
  assert.equal(r.fase, 'en_preparacion');
  assert.equal(r.puede_crear_anexos, true);
  assert.equal(r.horas_para_cierre, 72);
  assert.deepEqual(r.falta, []);
});

test('POSTULADA: figura postulada y NO dice «no se puede postular» por error (caso 2446-330-LE26)', () => {
  const r = armarEstado({ ...base, etapa: 'POSTULADA', postuladaEn: new Date('2026-12-08T10:00:00Z') });
  assert.equal(r.ya_postulada, true);
  assert.equal(r.fase, 'postulada');
  assert.equal(r.etapa_nombre, 'POSTULADA');
  assert.ok(r.avisos.some(a => /ya figura postulado/.test(a)));
});

test('congelado (no admin) bloquea anexos; un admin no está congelado y sí puede', () => {
  assert.equal(armarEstado({ ...base, etapa: 'POSTULADA', congelado: true }).puede_crear_anexos, false);
  assert.equal(armarEstado({ ...base, etapa: 'POSTULADA', congelado: false }).puede_crear_anexos, true);
});

test('sin empresa: no puede y lo dice en «falta»', () => {
  const r = armarEstado({ ...base, empresaQuePostula: null });
  assert.equal(r.puede_crear_anexos, false);
  assert.match(r.falta[0], /empresa que postula/);
  assert.equal(r.empresa_que_postula, 'sin elegir');
});

test('pendientes de Pre-postulación aparecen en «falta»', () => {
  const r = armarEstado({ ...base, causalesPrePostulacion: ['2 compromisos sin confirmar'] });
  assert.deepEqual(r.falta, ['2 compromisos sin confirmar']);
  assert.equal(r.prepostulacion_activa, true);
});

test('plazo vencido sin postular avisa; sin fecha de cierre también', () => {
  assert.ok(armarEstado({ ...base, cierre: new Date('2026-12-01T00:00:00Z') }).avisos.some(a => /ya pasó/.test(a)));
  const s = armarEstado({ ...base, cierre: null });
  assert.equal(s.horas_para_cierre, null);
  assert.ok(s.avisos.some(a => /sin fecha|no tiene fecha/.test(a)));
});

test('etapas antiguas se normalizan y las ganadas/perdidas son «con resultado»', () => {
  assert.equal(faseDe('7POSTULADO_JV'), 'postulada');
  assert.equal(faseDe('ADJUDICADA'), 'con_resultado');
  assert.equal(faseDe('9PERDIDA'), 'con_resultado');
  assert.equal(faseDe('DESCARTADA'), 'descartada');
  assert.equal(faseDe(null), 'en_preparacion');
});
