import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bancoReconocido, proponerCuenta, tipoReconocido, type LecturaConCuenta, proponerPagada } from '../cuenta-cotizacion-core';

const RUT = '77.398.220-1';
const l = (numero_cuenta: string, x: Partial<LecturaConCuenta> = {}, t = {}): LecturaConCuenta => ({
  rut: '77398220-1', nombre: 'Prueba SpA', documento: 'cot.pdf', url: 'https://x.test/cot.pdf', fecha: '2026-12-01',
  transferencia: { banco: 'Banco Itau', tipo_cuenta: 'Cta. Cte.', numero_cuenta, titular: 'Prueba SpA', rut_titular: RUT, ...t }, ...x,
});

test('bancos y tipos tal como los escriben los proveedores', () => {
  const casos: Record<string, string> = {
    Santander: 'BANCO SANTANDER-CHILE', 'Banco Santander Chile': 'BANCO SANTANDER-CHILE', 'Banco Estado': 'BANCO DEL ESTADO DE CHILE', 'Banco del Estado de Chile': 'BANCO DEL ESTADO DE CHILE',
    BCI: 'BANCO DE CREDITO E INVERSIONES', 'BCI / MACHBANK (Banco de Credito e Inversiones)': 'BANCO DE CREDITO E INVERSIONES', 'Itaú': 'BANCO ITAÚ CHILE', 'Banco Itaú Chile': 'BANCO ITAÚ CHILE',
    CHILE: 'BANCO DE CHILE', 'Banco Chile (Edwards o Citibank)': 'BANCO DE CHILE', 'BANCO DE CHILE': 'BANCO DE CHILE', SECURITY: 'BANCO SECURITY',
    'Banco BCI y Banco Santander': '', 'Banco Security / Banco de Chile': '', 'CHINA EVERBRIGHT BANK CHANGSHA BRANCH': '', '': '',
  };
  for (const [a, b] of Object.entries(casos)) assert.equal(bancoReconocido(a), b, a);
  for (const t of ['Cta. Cte.', 'CTA.CTE.', 'Cta/Cte', 'Corriente', 'CTA CORRIENTE PESOS', 'Cuenta cte.', 'CTA. CTE. (cuenta corriente)']) assert.equal(tipoReconocido(t), 'Cuenta Corriente', t);
  assert.equal(tipoReconocido('Chequera electrónica'), 'Cuenta Vista');
  assert.equal(tipoReconocido('Cuenta Vista / Cuenta Corriente'), '');
  assert.equal(tipoReconocido('CTA'), '');
});

test('propone la más nueva del mismo RUT y avisa si otra cotización trae otra cuenta', () => {
  const r = proponerCuenta(RUT, null, [l('#12-345.678'), l('0012345678'), l('99998888'), l('11112222', { rut: '76.499.944-4' })])!;
  assert.deepEqual(r.cuenta, { banco: 'BANCO ITAÚ CHILE', tipo: 'Cuenta Corriente', numero: '12345678', titular: 'Prueba SpA', rutTitular: RUT, correo: '' });
  assert.deepEqual(r.otras, ['8888']);
});

test('dos cuentas en el mismo texto, IBAN o vacío: no se propone', () => {
  for (const n of ['99999999 (BCI) y 99-99999-9 (Santander)', '12345678 / 99999999999', 'IBAN: DE99999999999999999999', '', '000000']) assert.equal(proponerCuenta(RUT, null, [l(n)]), null, n);
  assert.equal(proponerCuenta('76.499.944-4', null, [l('12345678')]), null);
});

test('conserva el RUT del titular si es otro (la pantalla lo avisa) y usa el del proveedor si el leído no es válido', () => {
  assert.equal(proponerCuenta(RUT, null, [l('12345678', {}, { rut_titular: '76.499.944-4' })])!.cuenta.rutTitular, '76.499.944-4');
  assert.equal(proponerCuenta(RUT, null, [l('12345678', {}, { rut_titular: '76.499.944-9' })])!.cuenta.rutTitular, RUT);
});
test('la cuenta ya pagada se propone, y avisa si la cotización trae otra', () => {
  const fila = { rut: '763707415', banco: 'security', cuenta: '1680863404', nombre: 'Emoch', bancoDestino: 'Banco Chile-Edwards-Citi', tipoCuenta: '', fecha: '2026-12-29' };
  const r = proponerPagada('76.370.741-5', 'EMOCH LTDA', [{ ...fila, banco: 'bancoestado', bancoDestino: 'BANCO DE CHILE', tipoCuenta: 'CCT', fecha: '2026-08-03' }, fila], null)!;
  assert.deepEqual([r.cuenta.banco, r.cuenta.tipo, r.cuenta.numero, r.delBanco, r.fecha, r.otras], ['BANCO DE CHILE', 'Cuenta Corriente', '1680863404', 'security', '2026-12-29', []]);
  assert.deepEqual(proponerPagada('76.370.741-5', null, [fila], { ...r, cuenta: { ...r.cuenta, numero: '55512345' } })!.otras, ['2345']);
  assert.equal(proponerPagada('11.111.111-1', null, [fila], null), null);
});
