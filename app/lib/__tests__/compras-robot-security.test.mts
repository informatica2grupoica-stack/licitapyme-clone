// Reglas del robot que sube pagos a Banco Security. Correr: npx tsx --test app/lib/__tests__/compras-robot-security.test.mts
import test from 'node:test';
import assert from 'node:assert/strict';
import { enviaAAprobacion, opcionDeBanco, partesDelRobot, situacionRobot, tipoEnSecurity, type ParteRobot, type RobotSecurity } from '../compras-robot-security-core';

const parte = (monto: number, estado: ParteRobot['estado']): ParteRobot => ({ monto, estado, operacion: null });
const robot = (estado: RobotSecurity['estado'], partes: ParteRobot[]): RobotSecurity => ({ estado, at: '2026-12-29 10:00:00', por: null, paso: '', error: null, partes });

test('solo sigue con «Enviar a aprobación»', () => {
  assert.ok(enviaAAprobacion(' Enviar a aprobación '));
  for (const t of ['Pagar', 'Enviar a pago', '', 'Enviar']) assert.ok(!enviaAAprobacion(t), t);
});
test('una parte a medio enviar no se repite sola', () => {
  const r = robot('EN_CURSO', [parte(7_000_000, 'ENVIADA'), parte(1_259_989, 'ENVIANDO')]);
  assert.equal(situacionRobot(r, '2026-12-29 10:05:00'), 'en_curso');
  assert.equal(situacionRobot(r, '2026-12-29 10:11:00'), 'dudoso');
  assert.deepEqual(partesDelRobot(r, 8_259_989, 7_000_000).map(p => p.estado), ['ENVIADA', 'ENVIANDO']);
  assert.deepEqual(partesDelRobot(r, 8_259_989, 7_000_000, true).map(p => p.estado), ['ENVIADA', 'PENDIENTE']);
  assert.throws(() => partesDelRobot(r, 5_000_000, 7_000_000), /monto cambió/);
});
test('si no se envió nada, parte de cero con el monto de ahora', () => {
  assert.deepEqual(partesDelRobot(robot('DETENIDO', [parte(1, 'PENDIENTE')]), 8_000_000, 7_000_000).map(p => p.monto), [7_000_000, 1_000_000]);
  assert.equal(situacionRobot(robot('DETENIDO', [parte(1, 'PENDIENTE')]), '2026-12-29 10:00:01'), 'libre');
});
test('banco y tipo de cuenta: el que no se reconoce no se adivina', () => {
  const lista = ['Seleccione', 'Banco Security', 'Banco BCI/MACHBANK', 'Banco Chile-Edwards-Citi', 'Banco del Desarrollo', 'Banco Estado', 'Banco Itau Chile', 'Scotiabank', 'Tenpo Bank', 'Tenpo Prepago'];
  const de = (b: string) => { const i = opcionDeBanco(b, lista); return i == null ? null : lista[i]; };
  assert.equal(de('BANCO DE CHILE'), 'Banco Chile-Edwards-Citi');
  assert.equal(de('SCOTIABANK CHILE'), 'Scotiabank');
  assert.equal(de('BANCO DEL ESTADO DE CHILE'), 'Banco Estado');
  assert.equal(de('BANCO DE CREDITO E INVERSIONES'), 'Banco BCI/MACHBANK');
  assert.equal(de('BANCO ITAÚ CHILE'), 'Banco Itau Chile');
  assert.equal(de('TENPO'), null);
  assert.deepEqual(['Cuenta Corriente', 'Cuenta RUT', 'Chequera'].map(tipoEnSecurity), ['20', '40', null]);
});
