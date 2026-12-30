import test from 'node:test';
import assert from 'node:assert/strict';
import { nombresParecidos, validarCuentaDePago } from '../validar-cuenta-core';

const coti = (numero: string, rutTitular: string | null = '76.691.720-8') => ({ numero, rutTitular, documento: 'c.pdf', url: 'https://x/c.pdf', fecha: '2026-12-01' });
const factura = { rut: '76691720-8', razonSocial: 'INGENIERIA INTEGRAL Y CORRETAJE LIMITADA', folio: '10', fecha: '2026-11-02', telefono: '22 333 4444', correo: null };
type D = Parameters<typeof validarCuentaDePago>[0];
const v = (x: Partial<D> = {}) => validarCuentaDePago({ rut: '76.691.720-8', nombre: 'Ingeniería Integral y Corretaje Ltda.', cuenta: { numero: '100685760', rutTitular: '76691720-8' }, nombreSii: 'INGENIERIA INTEGRAL Y CORRETAJE LTDA', factura, cotizaciones: [], obuma: [], pagada: null, ...x });

test('sin pagos anteriores queda por confirmar, aunque la cotización calce', () => {
  const r = v({ cotizaciones: [coti('0-100.685.760')] });
  assert.equal(r.color, 'amarillo'); assert.match(r.contacto!, /22 333 4444.*N° 10/);
});
test('ya pagada a esa cuenta: comprobada', () => {
  const pagada = { cuenta: '100685760', numero: '22853285', fecha: '2026-10-02' };
  assert.equal(v({ pagada }).color, 'verde');
  assert.equal(v({ pagada, cuenta: { numero: '100685760', rutTitular: null } }).color, 'verde', 'la ficha no dice el RUT, pero el banco sí');
  assert.equal(v({ pagada: { ...pagada, cuenta: '999' } }).color, 'amarillo', 'un pago a otra cuenta no prueba esta');
  assert.equal(v({ pagada, cotizaciones: [coti('555666')] }).color, 'verde', 'otra cuenta en la cotización solo se avisa');
  assert.equal(v({ pagada, cuenta: { numero: '100685760', rutTitular: '11.111.111-1' } }).color, 'rojo');
});
test('rojo: otro RUT u otra cuenta', () => {
  assert.equal(v({ cuenta: { numero: '100685760', rutTitular: '11.111.111-1' } }).color, 'rojo');
  assert.equal(v({ cotizaciones: [coti('555666')] }).color, 'rojo');
  assert.equal(v({ cotizaciones: [coti('100685760', '11.111.111-1')] }).color, 'rojo');
  assert.equal(v({ cotizaciones: [coti('555666'), coti('100685760')] }).color, 'amarillo', 'dos cuentas suyas');
});
test('lo que no se pudo leer no deja en verde ni en rojo', () => {
  const r = v({ factura: undefined, cotizaciones: undefined });
  assert.equal(r.color, 'amarillo'); assert.equal(r.puntos.filter(p => /No se pud/.test(p.texto)).length, 2);
});
test('la cuenta de Obuma se compara, pero sola no la da por comprobada', () => {
  const igual = v({ obuma: ['100685760'] }), otra = v({ obuma: ['555666'] });
  assert.equal(igual.color, 'amarillo'); assert.ok(igual.puntos.some(p => p.color === 'verde' && /Obuma/.test(p.texto)));
  assert.equal(otra.color, 'amarillo'); assert.ok(otra.puntos.some(p => /terminada en 5666/.test(p.texto)));
});
test('nombres', () => {
  assert.ok(nombresParecidos('HORMIBAL MAULE SPA', 'Hormibal Maule S.p.A.')); assert.ok(nombresParecidos('DICRAN COM. Y CIA LTDA', 'DICRAN COMERCIALIZADORA Y COMPAÑIA LIMITADA'));
  assert.ok(!nombresParecidos('PROMINENT CHILE SPA', 'INVERSIONES LOS ROBLES SPA')); assert.ok(nombresParecidos('SPA', 'X'));
});
