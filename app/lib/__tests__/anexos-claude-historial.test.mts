// Historial de resultados para el conector de Claude: efectividad, competidores y detalle de una licitación.
//   npx tsx --test app/lib/__tests__/anexos-claude-historial.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarHistorial, armarDetalleResultado } from '../anexos-claude-historial-core';

const neg = (o: Record<string, unknown>) => ({ id: 1, licitacion_codigo: 'A-1', licitacion_nombre: 'Guantes', licitacion_organismo: 'Hospital X', estado_pipeline: 'PERDIDA', empresa_nombre: 'Empresa Uno', ...o }) as never;
const adj = (o: Record<string, unknown>) => ({
  esAdjudicada: true, ganamos: false, fechaAdjudicacion: '2026-11-01T00:00:00Z', adjudicacion: { numeroOferentes: 4 },
  montoAdjudicadoTotal: 1_000_000, urlActa: 'https://acta', tipoAdjudicacion: 2,
  lineasAdjudicadas: [{ producto: 'Guante', cantidad: 10, montoUnitario: 100_000, rutProveedor: '76.111.111-1', proveedor: 'Rival SA', esNuestra: false }], ...o,
}) as never;

test('panorama: cuenta ganadas y perdidas, efectividad y quién nos ganó', () => {
  const negocios = [
    neg({ id: 1, licitacion_codigo: 'A-1' }),
    neg({ id: 2, licitacion_codigo: 'A-2', estado_pipeline: 'ADJUDICADA' }),
    neg({ id: 3, licitacion_codigo: 'A-3', estado_pipeline: 'POSTULADA' }),
  ];
  const a = { 'A-1': adj({}), 'A-2': adj({ ganamos: true, montoNuestro: 500_000, lineasAdjudicadas: [{ montoUnitario: 50_000, cantidad: 10, rutProveedor: '1-9', proveedor: 'Nosotros', esNuestra: true }] }), 'A-3': null };
  const r = armarHistorial(negocios, a);
  assert.equal(r.resumen.ganadas, 1);
  assert.equal(r.resumen.perdidas, 1);
  assert.equal(r.resumen.efectividad_pct, 50);
  assert.equal(r.resumen.resueltas, 2);               // A-3 sigue sin resultado
  assert.equal(r.competidores_que_nos_ganaron[0].nombre, 'Rival SA');
  assert.equal(r.competidores_que_nos_ganaron[0].monto, 1_000_000);
  assert.equal(r.organismos[0].organismo, 'Hospital X');
});

test('panorama: el filtro por organismo y el límite se respetan', () => {
  const negocios = [neg({ id: 1, licitacion_codigo: 'A-1' }), neg({ id: 2, licitacion_codigo: 'B-1', licitacion_organismo: 'Municipalidad Y' })];
  const a = { 'A-1': adj({}), 'B-1': adj({}) };
  assert.equal(armarHistorial(negocios, a, { organismo: 'municipalidad' }).resumen.resueltas, 1);
  assert.equal(armarHistorial(negocios, a, { limite: 1 }).ultimas_resueltas.length, 1);
  assert.equal(armarHistorial(negocios, a, { limite: 999 }).ultimas_resueltas.length, 2);
});

test('detalle: perdimos toda la licitación → compara nuestro monto con lo adjudicado', () => {
  const r = armarDetalleResultado(neg({ monto_ofertado: 1_200_000 }), adj({}));
  assert.equal(r.resultado, 'perdida');
  assert.equal(r.nuestro_precio_vs_adjudicado_pct, 20);   // ofertamos 20 % más caro que el ganador
  assert.equal(r.lineas_adjudicadas[0].proveedor, 'Rival SA');
  assert.equal(r.acta, 'https://acta');
  assert.equal(r.tipo_adjudicacion, 'total');
});

test('detalle: perdida con varias líneas adjudicadas NO compara contra el total (2730-133-LE26)', () => {
  const varias = adj({ lineasAdjudicadas: [
    { producto: 'A', cantidad: 1, montoUnitario: 600, rutProveedor: '2-7', proveedor: 'Rival', esNuestra: false },
    { producto: 'B', cantidad: 1, montoUnitario: 400, rutProveedor: '2-7', proveedor: 'Rival', esNuestra: false },
  ] });
  const r = armarDetalleResultado(neg({ monto_ofertado: 700 }), varias);
  assert.equal(r.resultado, 'perdida');
  assert.equal(r.nuestro_precio_vs_adjudicado_pct, null);
  assert.equal(r.lineas_adjudicadas.length, 2);
});

test('detalle: con adjudicación parcial no inventa una comparación de precio total', () => {
  const parcial = adj({ ganamos: true, lineasAdjudicadas: [
    { producto: 'A', cantidad: 1, montoUnitario: 10, rutProveedor: '1-9', proveedor: 'Nosotros', esNuestra: true },
    { producto: 'B', cantidad: 1, montoUnitario: 20, rutProveedor: '2-7', proveedor: 'Otro', esNuestra: false },
  ] });
  const r = armarDetalleResultado(neg({ estado_pipeline: 'ADJUDICADA', monto_ofertado: 100 }), parcial);
  assert.equal(r.resultado, 'ganada');
  assert.equal(r.nuestro_precio_vs_adjudicado_pct, null);
});

test('detalle: sin acta todavía no hay resultado y lo dice', () => {
  const r = armarDetalleResultado(neg({ estado_pipeline: 'POSTULADA' }), null);
  assert.equal(r.resuelta, false);
  assert.equal(r.resultado, null);
  assert.match(r.nota, /Todavía no hay resultado/);
});
