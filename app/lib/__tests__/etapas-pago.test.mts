import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etapasDelPago } from '../etapas-pago-core';
import type { EnBanco, FilaEnBanco } from '../compras-robot-security-core';
import type { TransferenciaVista, VistoEnBanco } from '../pago-en-banco-core';

const fila = (numero: string, monto: number, estado: FilaEnBanco['estado'] = 'PENDIENTE', fecha = '2026-12-29 16:07:50'): FilaEnBanco => ({ numero, monto, estado, fecha, creadaPor: 'Carolina' });
const banco = (filas: FilaEnBanco[], falta = 0, d: Partial<EnBanco> = {}): EnBanco => ({ at: '2026-12-30 11:57:00', filas, falta, sobra: 0, duda: null, ...d });
const mov = (id: number, monto: number, fecha = '2026-12-29'): TransferenciaVista => ({ id, banco: 'security', fecha, monto, numero: `2165${id}`, otroRut: false });
const visto = (filas: TransferenciaVista[], d: Partial<VistoEnBanco> = {}): VistoEnBanco => ({ estado: 'PARTE', monto: filas.reduce((s, f) => s + f.monto, 0), filas, porRegistrar: [], registrable: false, parecidas: [], leido: '2026-12-30 12:56', ...d });
const ver = (d: Partial<Parameters<typeof etapasDelPago>[0]>) => etapasDelPago({ estado: 'SUBIDO', banco: 'security', monto: 100, pagado: 0, subidoTexto: null, enBanco: null, visto: visto([], { estado: 'SIN_VER' }), ...d });
const montos = (e: ReturnType<typeof ver>) => [e.porSubir, e.pendiente.monto, e.realizado.monto];

test('OC 4183: la misma transferencia sale una vez, realizada, y el resto falta subir', () => {
  const e = ver({ monto: 7_404_996, pagado: 2_000_000, enBanco: banco([fila('22872229', 2_000_000, 'PAGADA')], 5_404_996), visto: visto([mov(1, 2_000_000)]), subidoTexto: '22872229 921197332 1592030007 2.000.000 29/12/2026 16:07:50' });
  assert.deepEqual(montos(e), [5_404_996, 0, 2_000_000]);
  assert.equal(e.realizado.filas.length, 1); assert.equal(e.realizado.filas[0].numero, '22872229'); assert.equal(e.realizado.filas[0].cartola, '21651'); assert.equal(e.realizado.sinVer, 0);
  assert.equal(e.comentario, null);   // solo repetía el N° que ya se ve
});
test('marcado subido y sin verlo en el banco: todo pendiente, declarado', () => {
  const e = ver({ subidoTexto: 'Nómina 4521' });
  assert.deepEqual(montos(e), [0, 100, 0]); assert.equal(e.pendiente.declarado, true); assert.equal(e.comentario, 'Nómina 4521');
});
test('parte pendiente, parte realizada y parte sin subir suman el pago', () => {
  const e = ver({ pagado: 30, enBanco: banco([fila('1', 30, 'PAGADA'), fila('2', 50)], 20), visto: visto([mov(1, 30)]) });
  assert.deepEqual(montos(e), [20, 50, 30]); assert.equal(e.pendiente.declarado, false);
});
test('una pendiente pasa a realizada solo si los movimientos se leyeron después', () => {
  const d = { pagado: 100, enBanco: banco([fila('2', 100)]) };
  assert.deepEqual(montos(ver({ ...d, visto: visto([mov(1, 100)]) })), [0, 0, 100]);
  const antes = ver({ pagado: 50, monto: 100, enBanco: banco([fila('2', 50)]), visto: visto([mov(1, 50)], { leido: '2026-12-30 09:00' }) });
  assert.deepEqual(montos(antes), [0, 50, 50]); assert.equal(antes.realizado.filas.length, 1);
});
test('dos del mismo monto, una pagada y otra pendiente, no se confunden', () => {
  const e = ver({ pagado: 50, enBanco: banco([fila('2', 50), fila('1', 50, 'PAGADA')]), visto: visto([mov(1, 50)]) });
  assert.deepEqual(montos(e), [0, 50, 50]); assert.equal(e.pendiente.filas[0].numero, '2'); assert.equal(e.realizado.filas[0].numero, '1');
});
test('salió del banco sin registrar: realizado, marcado, y nada por subir', () => {
  const e = ver({ estado: 'POR_REVISAR', visto: visto([], { estado: 'SIN_VER', porRegistrar: [mov(1, 100)] }) });
  assert.deepEqual(montos(e), [0, 0, 100]); assert.equal(e.realizado.filas[0].sinRegistrar, true);
});
test('pagada en el banco y todavía fuera de los movimientos cuenta como realizada', () => {
  const e = ver({ enBanco: banco([fila('1', 100, 'PAGADA')]) });
  assert.deepEqual(montos(e), [0, 0, 100]); assert.equal(e.realizado.filas[0].enMovimientos, false);
});
test('cargado de más: no dice que falte subir', () => {
  assert.deepEqual(montos(ver({ enBanco: banco([fila('1', 100), fila('2', 100)], 0, { sobra: 100 }) })), [0, 200, 0]);
});
test('pagado y cerrado: solo realizado, y dice lo que se anotó sin verlo en el banco', () => {
  const e = ver({ estado: 'PAGADO', monto: 5_000, pagado: 5_000, enBanco: banco([fila('9', 5_000)]) });
  assert.deepEqual(montos(e), [0, 0, 5_000]); assert.equal(e.realizado.sinVer, 5_000); assert.equal(e.pendiente.filas.length, 0);
});
