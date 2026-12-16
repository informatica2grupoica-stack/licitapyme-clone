import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inicioDeMes, unirConOc, delMes, leerReferenciaOc, rangoDePeriodo, porLlegada, efectoNotas } from '../facturas-recibidas-core';

test('inicioDeMes toma el día 1 del mes de la fecha', () => {
  assert.equal(inicioDeMes('2026-12-15'), '2026-12-01');
  assert.equal(inicioDeMes('2026-01-31T10:00:00'), '2026-01-01');
});

test('unirConOc: una, varias, ninguna y nota de crédito', () => {
  assert.deepEqual(unirConOc('33', ['4056']), { estado: 'UNA', ocs: ['4056'] });
  assert.deepEqual(unirConOc('33', ['4056', '4057']), { estado: 'VARIAS', ocs: ['4056', '4057'] });
  assert.deepEqual(unirConOc('33', []), { estado: 'NINGUNA', ocs: [] });
  assert.deepEqual(unirConOc('61', ['4056']), { estado: 'NOTA_CREDITO', ocs: [] });
});

test('unirConOc: lo asignado a mano manda sobre lo automático', () => {
  assert.deepEqual(unirConOc('33', ['4056', '4057'], '4057'), { estado: 'ASIGNADA', ocs: ['4057'] });
  assert.deepEqual(unirConOc('33', [], '4060'), { estado: 'ASIGNADA', ocs: ['4060'] });
  assert.deepEqual(unirConOc('33', ['4056'], null), { estado: 'UNA', ocs: ['4056'] });
});

test('unirConOc: el enlace de Obuma manda sobre la búsqueda por monto, y lo manual sobre ambos', () => {
  assert.deepEqual(unirConOc('33', [], null, '4128'), { estado: 'OBUMA', ocs: ['4128'] });
  assert.deepEqual(unirConOc('33', ['4056'], null, '4128'), { estado: 'OBUMA', ocs: ['4128'] });
  assert.deepEqual(unirConOc('33', [], '4130', '4128'), { estado: 'ASIGNADA', ocs: ['4130'] });
});

test('leerReferenciaOc saca la licitación y el proyecto del texto de la OC', () => {
  assert.deepEqual(leerReferenciaOc('611669-17-LE26 PR-195'), { licitacion: '611669-17-LE26', proyecto: 'PR-195' });
  assert.deepEqual(leerReferenciaOc('PR-195 ID611669-17-LE26 LUMINANCIMETROS'), { licitacion: '611669-17-LE26', proyecto: 'PR-195' });
  assert.deepEqual(leerReferenciaOc('2495-17-B226 PR-222'), { licitacion: '2495-17-B226', proyecto: 'PR-222' });
  assert.deepEqual(leerReferenciaOc('pago planes moviles diciembre 2026'), { licitacion: null, proyecto: null });
  assert.deepEqual(leerReferenciaOc(null), { licitacion: null, proyecto: null });
});

test('delMes deja solo el mes y ordena lo más nuevo primero', () => {
  const filas = [
    { fecha: '2026-11-30', recepcion: null, n: 'vieja' },
    { fecha: '2026-12-10', recepcion: '2026-12-10 09:00:00', n: 'b' },
    { fecha: '2026-12-14', recepcion: '2026-12-14 12:00:00', n: 'c' },
    { fecha: '2026-12-14', recepcion: '2026-12-14 17:00:00', n: 'd' },
  ];
  assert.deepEqual(delMes(filas, '2026-12-01').map(f => f.n), ['d', 'c', 'b']);
});

test('rangoDePeriodo: mes, año, diciembre y valores inválidos', () => {
  assert.deepEqual(rangoDePeriodo('2026-03'), { periodo: '2026-03', desde: '2026-03-01', hasta: '2026-04-01' });
  assert.deepEqual(rangoDePeriodo('2026-12'), { periodo: '2026-12', desde: '2026-12-01', hasta: '2027-01-01' });
  assert.deepEqual(rangoDePeriodo('2026'), { periodo: '2026', desde: '2026-01-01', hasta: '2027-01-01' });
  assert.equal(rangoDePeriodo('basura', '2026-12-15').periodo, '2026-12');
  assert.equal(rangoDePeriodo(undefined, '2026-07-02').periodo, '2026-07');
  assert.equal(rangoDePeriodo('2026-13', '2026-07-02').periodo, '2026-07');
  assert.deepEqual(rangoDePeriodo('todas'), { periodo: 'todas', desde: '2000-01-01', hasta: '2100-01-01' });
});

test('porLlegada: manda la hora en que llegó, no la emisión; sin recepción usa la emisión y desempata el id', () => {
  const filas = [
    { id: '1', fecha: '2026-12-14', recepcion: '2026-12-14 10:00:00' },
    { id: '2', fecha: '2026-12-01', recepcion: '2026-12-15 09:00:00' },
    { id: '3', fecha: '2026-12-14', recepcion: null },
    { id: '4', fecha: '2026-12-14', recepcion: null },
  ];
  assert.deepEqual(porLlegada(filas).map(f => f.id), ['2', '1', '4', '3']);
});

test('efectoNotas: anula si las notas cubren el total, rebaja si no, y CodRef 2 solo corrige texto', () => {
  assert.equal(efectoNotas(1000, []), null);
  assert.equal(efectoNotas(100000, [{ total: 100000, codigo: '1' }]), 'ANULADA');
  assert.equal(efectoNotas(100000, [{ total: 60000, codigo: '3' }, { total: 40000, codigo: '3' }]), 'ANULADA');
  assert.equal(efectoNotas(100000, [{ total: 30000, codigo: '3' }]), 'REBAJADA');
  assert.equal(efectoNotas(100000, [{ total: 100000, codigo: '2' }]), 'TEXTO');
});
