import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esRelleno } from '../compras-proveedores-validar';
import { armarPropuestas, correosDe, personaDe, revisarAceptado, telefonoDe, type FichaVacia, type LecturaProveedor } from '../completar-proveedores-core';

const RUT = '77.398.220-1', PLANO = '773982201', OTRO = '76.499.944-4';
const propio = { ruts: ['76.086.428-5'], correos: ['ventas@empresa.test', 'persona@gmail.com'], telefonos: ['+569 1111 2222'] };
const f = (x: Partial<FichaVacia> = {}): FichaVacia => ({ id: 1, rut: RUT, nombre: 'Prueba SpA', correo: null, telefono: null, contactoNombre: null, tieneCuenta: false, ultimaCompra: null, compras: 0, ...x });
const pag = (cuenta: string, x = {}) => ({ rut: PLANO, banco: 'security', cuenta, nombre: 'PRUEBA', bancoDestino: 'Banco Itau', tipoCuenta: 'CCT', fecha: '2026-11-01', ...x });
const lec = (x: Partial<LecturaProveedor> = {}): LecturaProveedor => ({ rut: RUT, nombre: 'Prueba SpA', correo: '', telefono: '', contacto: '', transferencia: null, documento: 'cot.pdf', url: 'https://x.test/c.pdf', fecha: '2026-12-01', ...x });
const tr = (numero_cuenta: string, x = {}) => ({ banco: 'Banco de Chile', tipo_cuenta: 'Corriente', numero_cuenta, titular: 'Prueba', rut_titular: RUT, ...x });

test('la cuenta ya pagada manda sobre la cotización, y avisa si no calzan', () => {
  const [p] = armarPropuestas([f()], [pag('12345678')], [lec({ transferencia: tr('99998888') })], propio);
  assert.equal(p.cuentas.length, 1);
  assert.equal(p.cuentas[0].cuenta.numero, '12345678');
  assert.equal(p.cuentas[0].delBanco, 'security');
  assert.match(p.avisos[0], /8888/);
  const [q] = armarPropuestas([f()], [pag('12345678')], [lec({ transferencia: tr('0012345678') })], propio);
  assert.deepEqual(q.avisos, []);
});
test('varias cuentas pagadas: salen todas', () => {
  assert.equal(armarPropuestas([f()], [pag('12345678'), pag('55556666')], [], propio)[0].cuentas.length, 2);
});
test('no propone cuenta si la ficha ya tiene, ni nada para extranjeros, RUT malo o empresas propias', () => {
  assert.deepEqual(armarPropuestas([f({ tieneCuenta: true })], [pag('12345678')], [], propio), []);
  for (const rut of ['55.555.555-5', '77.398.220-2', null]) {
    const [p] = armarPropuestas([f({ rut })], [pag('12345678', { rut: String(rut).replace(/\D/g, '') })], [], propio);
    assert.equal(p.cuentas.length, 0); assert.equal(p.porPedir, true);
  }
  assert.deepEqual(armarPropuestas([f({ rut: '76.086.428-5' })], [pag('1234567', { rut: '760864285' })], [], propio), []);
});
test('cuenta de otro titular en la cotización: se avisa', () => {
  assert.match(armarPropuestas([f()], [], [lec({ transferencia: tr('12345678', { rut_titular: OTRO }) })], propio)[0].avisos[0], /otro RUT/);
});
test('contacto: solo lo que falta, sin lo nuestro y sin repetir', () => {
  assert.deepEqual(correosDe('ventas@x.cl (cotización); finanzas@x.cl', propio), ['ventas@x.cl', 'finanzas@x.cl']);
  assert.deepEqual(correosDe('VENTAS@EMPRESA.TEST otra@empresa.test persona@gmail.com otra@gmail.com', propio), ['otra@gmail.com']);
  assert.equal(telefonoDe('+56 9 1111 2222', propio), null);
  assert.equal(telefonoDe('(+56) 223070060', propio), '(+56) 223070060');
  assert.equal(telefonoDe('123', propio), null);
  for (const t of ['NO DEFINIDO', 'Equipo Ventas']) assert.equal(personaDe(t), null);
  assert.equal(personaDe('Ana Pérez (Ejecutivo)'), 'Ana Pérez');
  assert.equal(personaDe('Ana Pérez, Ejecutiva de Ventas — División'), 'Ana Pérez');
  const [p] = armarPropuestas([f({ correo: 'ya@x.cl' })], [], [lec({ correo: 'a@x.cl', telefono: '+569 42910214' }), lec({ telefono: '(+56) 9 4291 0214' })], propio);
  assert.equal(p.contacto.correo, undefined);
  assert.equal(p.contacto.telefono!.length, 1);
});
test('relleno: solo lo que no dice nada; un dato mal escrito no se toca', () => {
  for (const v of ['xxxxxx', 'XXXXXX@XXXXX', 'a@a.cl', 'A', '.', 'SIN CONTACTO', 'SIN E-MAIL', 'sin inf', 'SIN INFORMACIÓN', 'N/A', 'NN', '000000000', '1', 'POR COMPLETAR']) assert.equal(esRelleno(v), true, v);
  for (const v of ['', null, 'LUIS.FIJSAT.CL', 'ventas@proexi,ck', 'ana@a.cl', 'MAX', 'WEB', '张伟', 'Sinforosa Díaz', '+56 2 2222 2222', 'lpalma@x.cl; ventas@x.cl']) assert.equal(esRelleno(v), false, String(v));
});
test('la factura completa vacíos y relleno, después de la cotización, y lo del contador queda dudoso', () => {
  const fac = (x: Partial<LecturaProveedor>) => lec({ documento: 'factura 10', url: '', dteId: '55', ...x });
  const [p] = armarPropuestas([f({ correo: 'xxxxxx@xxxxx', telefono: 'SIN INF' })], [], [lec({ correo: 'ventas@x.cl' }), fac({ correo: 'CONTADOR@y.cl', telefono: '228381509' })], propio);
  assert.deepEqual(p.contacto.correo!.map(o => [o.valor, !!o.dudoso, o.dteId]), [['ventas@x.cl', false, undefined], ['contador@y.cl', true, '55']]);
  assert.equal(p.contacto.telefono![0].dteId, '55');
  assert.deepEqual(p.relleno, { correo: 'xxxxxx@xxxxx', telefono: 'SIN INF' });
  assert.equal(p.correo, null);
  assert.equal(armarPropuestas([f({ correo: 'LUIS.FIJSAT.CL', tieneCuenta: true, telefono: '228381509' })], [], [fac({ correo: 'a@x.cl' })], propio).length, 0);
  assert.equal(armarPropuestas([f()], [], [fac({ correo: 'contacto@y.cl' })], propio)[0].contacto.correo![0].dudoso, false);
});
test('al guardar solo pasa lo que se propuso', () => {
  const [p] = armarPropuestas([f()], [pag('12345678', { tipoCuenta: null })], [lec({ correo: 'a@x.cl' })], propio);
  assert.match(revisarAceptado({ id: 1, numero: '99999999' }, p).error!, /propuestas/);
  assert.match(revisarAceptado({ id: 1, contacto: { correo: 'otro@x.cl' } }, p).error!, /Correo/);
  assert.match(revisarAceptado({ id: 1 }, p).error!, /nada/);
  assert.match(revisarAceptado({ id: 1, numero: '12345678' }, undefined).error!, /cambiaron/);
  const r = revisarAceptado({ id: 1, numero: '12345678', banco: 'BANCO DE CHILE', tipo: 'Cuenta Vista', contacto: { correo: 'a@x.cl' } }, p);
  assert.ok(r.error === undefined && r.cuenta);
  assert.equal(r.cuenta.banco, 'BANCO ITAÚ CHILE');   // el del banco no se cambia desde la pantalla
  assert.equal(r.cuenta.tipo, 'Cuenta Vista');
  assert.equal(r.contacto.correo, 'a@x.cl');
  assert.ok(!revisarAceptado({ id: 1, numero: '12345678', tipo: 'inventado' }, p).error);
  const [c] = armarPropuestas([f()], [], [lec({ transferencia: tr('12345678', { tipo_cuenta: '' }) })], propio);
  assert.match(revisarAceptado({ id: 1, numero: '12345678' }, c).error!, /tipo/);
});
