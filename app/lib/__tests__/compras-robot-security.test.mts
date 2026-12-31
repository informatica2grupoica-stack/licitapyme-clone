// Reglas del robot que sube pagos a Banco Security. Correr: npx tsx --test app/lib/__tests__/compras-robot-security.test.mts
import test from 'node:test';
import assert from 'node:assert/strict';
import { alDia, pasaDelTotal, previas, separar, sinPrevias, textoPrevias, conciliar, conciliarCerrado, deMasEnCerrado, dudaAbierta, dejaEsperando, opcionDeBanco, pasoDeLectura, PASOS_LECTURA, situacionRobot, tipoEnSecurity, type CargadaSecurity, type EnBanco, type ParteRobot, type RobotSecurity } from '../compras-robot-security-core';

const parte = (monto: number, estado: ParteRobot['estado']): ParteRobot => ({ monto, estado, operacion: null });
const robot = (estado: RobotSecurity['estado'], partes: ParteRobot[]): RobotSecurity => ({ estado, at: '2026-12-29 10:00:00', por: null, paso: '', error: null, partes });

test('solo sigue con los botones que dejan la transferencia esperando', () => {
  for (const t of [' Enviar a aprobación ', 'Enviar a pago']) assert.ok(dejaEsperando(t), t);
  for (const t of ['Pagar', '', 'Enviar', 'Enviar a pago ahora']) assert.ok(!dejaEsperando(t), t);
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
test('la duda nombra todas las transferencias; si aparece otra, hay que mirarla de nuevo', () => {
  const una = conciliar(pago(), [fila('8', '2026-12-29 10:00:00', 100, 'pago')]).duda!, dos = conciliar(pago(), [fila('9', '2026-12-29 11:00:00', 200, 'abono'), fila('8', '2026-12-29 10:00:00', 100, 'pago')]).duda!;
  assert.match(dos, /2 transferencias .*N° 8\).*N° 9\)/);
  const mirada = { texto: una, porNombre: 'Ana', at: '2026-12-30 10:00:00' };
  assert.equal(dudaAbierta({ duda: una }, null), una); assert.equal(dudaAbierta({ duda: una }, mirada), null); assert.equal(dudaAbierta({ duda: dos }, mirada), dos); assert.equal(dudaAbierta({ duda: null }, null), null);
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

// ── Pago ya cerrado con algo esperando firma (caso real: OC 4172, 29-dic-2026) ──
const f4172 = (numero: string, fecha: string, monto: number, estado: CargadaSecurity['estado'] = 'PAGADA') => fila(numero, fecha, monto, 'OC 4172 PR 224', estado);
const vieja4172 = f4172('22852025', '2026-12-24 00:12:54', 5_000_000, 'PENDIENTE');
const pagadas4172 = [f4172('22871496', '2026-12-29 15:07:00', 7_000_000), f4172('22871945', '2026-12-29 15:47:02', 7_000_000), f4172('22871953', '2026-12-29 15:47:36', 7_000_000), f4172('22871967', '2026-12-29 15:48:17', 1_259_989)];
const visto4172: EnBanco = { at: '2026-12-29 23:45:17', falta: 0, sobra: 5_000_000, duda: null, filas: [vieja4172, ...pagadas4172] };
const cerrado = (x: Partial<Parameters<typeof conciliarCerrado>[0]> = {}) => ({ folio: '4172', ruts: ['76370741-5'], cubierto: 22_259_989, createdAt: '2026-12-29 11:37:00', ajenas: new Set<string>(), antes: visto4172, ...x });
const deMas = (e: ReturnType<typeof conciliarCerrado>) => { const d = deMasEnCerrado(e && { at: '', ...e }); return [d.esperando, d.salio]; };

test('cerrado: lo que sigue esperando firma se avisa, también con lo visto antes de cerrarlo', () => {
  assert.deepEqual([deMasEnCerrado(visto4172).esperando, deMasEnCerrado(visto4172).salio], [5_000_000, 0]);
  assert.deepEqual(deMas(conciliarCerrado(cerrado(), [vieja4172, ...pagadas4172])), [5_000_000, 0]);
});
test('cerrado: si la eliminan se apaga; si después aparece pagada, avisa que salió de más', () => {
  const sin = conciliarCerrado(cerrado(), pagadas4172)!;
  assert.deepEqual(deMas(sin), [0, 0]);
  const pagada = conciliarCerrado(cerrado({ antes: { at: '', ...sin } }), [...pagadas4172, f4172('99', '2026-12-31 10:00:00', 5_000_000)])!;
  assert.deepEqual(deMas(pagada), [0, 5_000_000]);
  assert.deepEqual(deMas(conciliarCerrado(cerrado({ antes: { at: '', ...pagada } }), [])), [0, 5_000_000], 'no se olvida cuando el banco deja de mostrarla');
});
test('cerrado: si la firman no se apaga, dice que salió', () => {
  assert.deepEqual(deMas(conciliarCerrado(cerrado(), [{ ...vieja4172, estado: 'PAGADA' }, ...pagadas4172])), [0, 5_000_000]);
});
test('cerrado: lo que esperaba y se pagó bien no es de más', () => {
  const antes: EnBanco = { ...visto4172, sobra: 0, filas: pagadas4172.map(f => ({ ...f, estado: 'PENDIENTE' as const })) };
  assert.deepEqual([deMasEnCerrado(antes).esperando, deMasEnCerrado(antes).salio], [0, 0]);
  assert.equal(conciliarCerrado(cerrado({ antes }), pagadas4172), null);
});
test('cerrado: no cuenta lo de otro pago, otra OC ni otro proveedor; sí una cargada después', () => {
  assert.equal(conciliarCerrado(cerrado({ antes: null, ajenas: new Set(['22852025']) }), [vieja4172]), null);
  assert.equal(conciliarCerrado(cerrado({ antes: null }), [fila('7', '2026-12-30 10:00:00', 1_000, 'OC 4173'), fila('8', '2026-12-30 10:00:00', 1_000, 'OC 4172', 'PENDIENTE', '76.499.944-4')]), null);
  assert.deepEqual(deMas(conciliarCerrado(cerrado({ antes: null }), [f4172('9', '2026-12-30 10:00:00', 7_000_000, 'PENDIENTE')])), [7_000_000, 0]);
});
test('cerrado: el otro pago de la misma OC, ya pagado, no se toma como de más', () => {
  assert.deepEqual(deMas(conciliarCerrado(cerrado({ cubierto: 44_519_978 }), [...pagadas4172, f4172('50', '2026-12-30 10:00:00', 22_259_989)])), [0, 0]);
});

// ── Transferencias anteriores a este pago (caso real: OC 4148, 31-dic-2026) ──
const f4148 = (numero: string, espera?: 'aprobacion' | 'pago', estado: CargadaSecurity['estado'] = 'PENDIENTE'): CargadaSecurity => ({ ...fila(numero, '2026-12-11 17:42:13', 5_000_000, 'ABONO OC 4148', estado), ...(espera ? { espera } : {}) });
const dos4148 = [f4148('22792005', 'aprobacion'), f4148('22792012', 'pago')];
const mandado = (cargadas: CargadaSecurity[], ajenas: string[] = [], estado = 'POR_REVISAR') => {
  const createdAt = '2026-12-30 18:41:03';
  return { estado, createdAt, enBanco: { at: '2026-12-30 18:43:08', ...conciliar(pago({ folio: '4148', monto: 5_000_000, ocPagado: 900_000, createdAt, ajenas: new Set(ajenas) }), cargadas) } as EnBanco };
};
test('la orden ya tenía dos sin pagar: se preguntan, y este pago sigue entero por subir', () => {
  const p = mandado(dos4148);
  assert.equal(p.enBanco.sobra, 5_000_000);
  assert.deepEqual(previas(p).map(f => [f.numero, f.espera]), [['22792005', 'aprobacion'], ['22792012', 'pago']]);
  assert.equal(sinPrevias(p), null, 'sin ellas no hay nada de este pago en el banco');
  assert.match(textoPrevias(previas(p)), /2 transferencias sin pagar en Security: \$5\.000\.000 del 11-12-2026, N° 22792005, falta aprobarla; .*22792012, aprobada, falta pagarla\./);
});
test('si son otros pagos, no cuentan: falta cargar este completo', () => {
  const p = mandado(dos4148, ['22792005', '22792012']);
  assert.deepEqual([p.enBanco.falta, p.enBanco.sobra, p.enBanco.filas.length, previas(p).length], [5_000_000, 0, 0, 0]);
});
test('no se pregunta por lo cargado después de mandarlo, ni por un pago ya subido, ni por BancoEstado', () => {
  const nueva = { ...f4148('9'), fecha: '2026-12-30 18:50:00' };
  assert.equal(previas(mandado([nueva])).length, 0);
  assert.equal(previas(mandado(dos4148, [], 'SUBIDO')).length, 0);
  const be = mandado(dos4148); be.enBanco.banco = 'bancoestado'; assert.equal(previas(be).length, 0);
  const mezcla = mandado([dos4148[0], nueva]), queda = sinPrevias(mezcla)!;
  assert.deepEqual([queda.falta, queda.sobra, queda.filas.map(f => f.numero)], [0, 0, ['9']], 'separa solo la anterior');
  assert.deepEqual(separar(mezcla.enBanco, []), mezcla.enBanco);
});
test('al volver a mirar dice si siguen, se pagaron o ya no están', () => {
  const a = { filas: [...previas(mandado(dos4148)), { ...f4148('3', 'pago') }], porNombre: 'Ana', at: '' };
  assert.deepEqual(alDia(a, [f4148('22792005', 'pago'), f4148('22792012', undefined, 'PAGADA')]).filas.map(f => [f.numero, f.estado, f.espera]), [['22792005', 'PENDIENTE', 'pago'], ['22792012', 'PAGADA', undefined], ['3', 'NO_ESTA', undefined]]);
});
test('con las otras, cuánto se pasaría del total de la orden (se avisa, no frena)', () => {
  const oc = { total: 45_571_764, pagado: 900_000, pedido: 5_000_000 };
  assert.equal(pasaDelTotal(oc, previas(mandado(dos4148))), 0);
  assert.equal(pasaDelTotal({ ...oc, total: 12_000_000 }, previas(mandado(dos4148))), 3_900_000);
  assert.equal(pasaDelTotal({ ...oc, total: 12_000_000 }, dos4148.map(f => ({ ...f, estado: 'PAGADA' }))), 0, 'las pagadas ya cuentan en lo pagado');
  assert.equal(pasaDelTotal({ ...oc, total: null }, dos4148), 0);
});

test('lectura al abrir un pago: los avisos del robot van en el orden de los pasos', () => {
  const pasos = ['Abriendo la página de ingreso', 'Mirando lo que ya está cargado', 'Abriendo la Cartola de transferencias', 'Cerrando la sesión del banco'].map(pasoDeLectura);
  assert.deepEqual(pasos, [null, 1, 2, 3]); assert.equal(PASOS_LECTURA.length, 4);
});
