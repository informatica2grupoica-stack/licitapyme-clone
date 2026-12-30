// Reglas del robot que sube pagos a Banco Security. Correr: npx tsx --test app/lib/__tests__/compras-robot-security.test.mts
import test from 'node:test';
import assert from 'node:assert/strict';
import { conciliar, enviaAAprobacion, opcionDeBanco, situacionRobot, tipoEnSecurity, type CargadaSecurity, type ParteRobot, type RobotSecurity } from '../compras-robot-security-core';

const parte = (monto: number, estado: ParteRobot['estado']): ParteRobot => ({ monto, estado, operacion: null });
const robot = (estado: RobotSecurity['estado'], partes: ParteRobot[]): RobotSecurity => ({ estado, at: '2026-12-29 10:00:00', por: null, paso: '', error: null, partes });

test('solo sigue con «Enviar a aprobación»', () => {
  assert.ok(enviaAAprobacion(' Enviar a aprobación '));
  for (const t of ['Pagar', 'Enviar a pago', '', 'Enviar']) assert.ok(!enviaAAprobacion(t), t);
});
test('una parte a medio enviar queda marcada hasta mirar el banco', () => {
  const r = robot('EN_CURSO', [parte(7_000_000, 'ENVIADA'), parte(1_259_989, 'ENVIANDO')]);
  assert.equal(situacionRobot(r, '2026-12-29 10:05:00'), 'en_curso');
  assert.equal(situacionRobot(r, '2026-12-29 10:11:00'), 'dudoso');
  assert.equal(situacionRobot(robot('DETENIDO', [parte(1, 'PENDIENTE')]), '2026-12-29 10:00:01'), 'libre');
});

const fila = (numero: string, fecha: string, monto: number, referencia = 'OC 4157 PR 215', estado: CargadaSecurity['estado'] = 'PENDIENTE', rut = '76.370.741-5'): CargadaSecurity => ({ numero, fecha, monto, estado, rut, referencia, creadaPor: 'X', cuenta: '1680863404', nombre: '', bancoDestino: '', tipoCuenta: '' });
const pago = (x: Partial<Parameters<typeof conciliar>[0]> = {}) => ({ folio: '4157', ruts: ['76370741-5'], monto: 19_684_159, pagado: 0, ocPagado: 0, createdAt: '2026-12-29 09:00:00', ajenas: new Set<string>(), otroSinNumero: false, ...x });
const del24 = [fila('1', '2026-12-24 10:18:20', 7_000_000), fila('2', '2026-12-24 10:18:42', 7_000_000), fila('3', '2026-12-24 10:19:16', 5_684_159)];

test('cargadas a mano antes de mandarlo a pago: no falta nada', () => {
  const r = conciliar(pago(), [...del24, fila('9', '2026-12-29 10:00:00', 7_000_000, 'OC 4172 PR 224'), fila('8', '2026-12-29 10:00:00', 7_000_000, 'OC 4157', 'PENDIENTE', '76.499.944-4')]);
  assert.deepEqual([r.falta, r.sobra, r.duda, r.filas.length], [0, 0, null, 3]);
});
test('cargadas dos veces: avisa cuánto sobra', () => {
  const r = conciliar(pago(), [...del24, fila('4', '2026-12-29 15:54:40', 7_000_000), fila('5', '2026-12-29 15:55:13', 7_000_000)]);
  assert.deepEqual([r.falta, r.sobra], [0, 14_000_000]);
});
test('una parte cargada: falta el resto', () => {
  assert.equal(conciliar(pago({ folio: '4183', monto: 7_404_996 }), [fila('7', '2026-12-29 16:07:50', 2_000_000, 'OC 4183 PR 214')]).falta, 5_404_996);
});
test('las pagadas cuentan una sola vez, registradas o no', () => {
  const vieja = fila('a', '2026-12-24 10:00:00', 5_000_000, 'ABONO OC 4157', 'PAGADA'), nueva = fila('b', '2026-12-29 12:00:00', 7_000_000, 'OC 4157', 'PAGADA');
  assert.equal(conciliar(pago({ ocPagado: 5_000_000 }), [vieja]).falta, 19_684_159, 'abono anterior ya registrado: no es de este pago');
  assert.equal(conciliar(pago({ ocPagado: 0 }), [vieja]).falta, 14_684_159, 'pagada y sin registrar: descuenta');
  assert.equal(conciliar(pago({ ocPagado: 5_000_000 }), [vieja, nueva]).falta, 12_684_159, 'nueva sin registrar');
  assert.equal(conciliar(pago({ ocPagado: 12_000_000, pagado: 7_000_000 }), [vieja, nueva]).falta, 12_684_159, 'nueva ya registrada');
});
test('lo que no se puede saber no se adivina', () => {
  assert.equal(conciliar(pago({ ajenas: new Set(['1']) }), del24).falta, 7_000_000, 'la de otro pago no cuenta');
  assert.match(conciliar(pago({ otroSinNumero: true }), del24).duda!, /otro pago abierto/);
  assert.match(conciliar(pago(), [fila('1', '2026-12-29 10:00:00', 7_000_000, 'pago proveedor')]).duda!, /sin número de OC/);
  assert.equal(conciliar(pago(), [fila('1', '2026-12-29 10:00:00', 7_000_000, 'OC 14157 PR 41570')]).filas.length, 0, 'otro número parecido');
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
