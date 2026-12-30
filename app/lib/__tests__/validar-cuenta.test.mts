import test from 'node:test';
import assert from 'node:assert/strict';
import { nombresParecidos, validarCuentaDePago, ultimaFueAOtra, nuevaEnBanco } from '../validar-cuenta-core';

const coti = (numero: string, rutTitular: string | null = '76.691.720-8') => ({ numero, rutTitular, documento: 'c.pdf', url: 'https://x/c.pdf', fecha: '2026-12-01' });
const factura = { rut: '76691720-8', razonSocial: 'INGENIERIA INTEGRAL Y CORRETAJE LIMITADA', folio: '10', fecha: '2026-11-02', telefono: '22 333 4444', correo: null };
type D = Parameters<typeof validarCuentaDePago>[0];
const v = (x: Partial<D> = {}) => validarCuentaDePago({ rut: '76.691.720-8', nombre: 'Ingeniería Integral y Corretaje Ltda.', cuenta: { numero: '100685760', rutTitular: '76691720-8' }, nombreSii: 'INGENIERIA INTEGRAL Y CORRETAJE LTDA', factura, cotizaciones: [], obuma: [], pagadas: [], enBancos: null, ...x });

test('sin pagos anteriores queda por confirmar, aunque la cotización calce', () => {
  const r = v({ cotizaciones: [coti('0-100.685.760')] });
  assert.equal(r.color, 'amarillo'); assert.match(r.contacto!, /22 333 4444.*N° 10/);
});
test('ya pagada a esa cuenta: comprobada', () => {
  const una = { cuenta: '100685760', numero: '22853285', fecha: '2026-10-02', banco: 'bancoestado' }, pagadas = [una];
  assert.equal(v({ pagadas }).color, 'verde');
  assert.equal(v({ pagadas, cuenta: { numero: '100685760', rutTitular: null } }).color, 'verde', 'la ficha no dice el RUT, pero el banco sí');
  assert.equal(v({ pagadas: [{ ...una, cuenta: '99955' }] }).color, 'amarillo', 'un pago a otra cuenta no prueba esta');
  assert.ok(v({ pagadas: [{ ...una, cuenta: '99955' }] }).puntos.some(p => p.corto === 'Antes se le pagó a otra cuenta, terminada en 9955' && /BancoEstado/.test(p.texto)));
  assert.equal(v({ pagadas: [{ ...una, cuenta: '99955', fecha: '2026-12-01' }, una] }).color, 'verde', 'tiene dos cuentas y esta es una');
  assert.ok(v({ enBancos: { cantidad: 3, ultima: '2026-11-05', bancos: ['security', 'bancoestado'] } }).puntos.some(p => /3 veces por Security y BancoEstado.*05-11-2026/.test(p.texto)));
  assert.equal(v({ pagadas, cotizaciones: [coti('555666')] }).color, 'verde', 'otra cuenta en la cotización solo se avisa');
  assert.equal(v({ pagadas, cuenta: { numero: '100685760', rutTitular: '11.111.111-1' } }).color, 'rojo');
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
test('pagada antes, pero la última transferencia fue a otra: avisa y sigue comprobada', () => {
  const vieja = { cuenta: '100685760', numero: '1', fecha: '2024-07-29', banco: 'security' }, nueva = { cuenta: '99887662', numero: '2', fecha: '2026-06-03', banco: 'bancoestado' };
  const r = v({ pagadas: [vieja, nueva] });
  assert.equal(r.color, 'verde'); assert.ok(r.puntos.some(p => p.color === 'amarillo' && /última transferencia fue a otra cuenta, terminada en 7662, por BancoEstado, el 03-06-2026/.test(p.texto)));
  assert.equal(ultimaFueAOtra('99887662', [vieja, nueva]), null);
  assert.equal(ultimaFueAOtra('100685760', [vieja, { ...nueva, fecha: vieja.fecha }]), null);   // el mismo día no se sabe cuál fue después
  assert.equal(ultimaFueAOtra('555', [vieja, nueva]), null);
});
test('nombres', () => {
  assert.ok(nombresParecidos('HORMIBAL MAULE SPA', 'Hormibal Maule S.p.A.')); assert.ok(nombresParecidos('DICRAN COM. Y CIA LTDA', 'DICRAN COMERCIALIZADORA Y COMPAÑIA LIMITADA'));
  assert.ok(!nombresParecidos('PROMINENT CHILE SPA', 'INVERSIONES LOS ROBLES SPA')); assert.ok(nombresParecidos('SPA', 'X'));
});
test('cuenta nueva: se mira por banco y por cuenta', () => {
  const p = [{ cuenta: '123456', numero: '1', fecha: '2026-06-03', banco: 'security' }], visto = { cantidad: 1, ultima: '2026-06-03', bancos: ['bancoestado'] };
  assert.equal(nuevaEnBanco('security', '0012-3456', p, null), false);
  assert.equal(nuevaEnBanco('security', '999', p, null), true);
  assert.equal(nuevaEnBanco('bancoestado', '123456', p, null), true);
  assert.equal(nuevaEnBanco('bancoestado', '123456', p, visto), false);   // le transfirió, sin saber a qué cuenta
});
