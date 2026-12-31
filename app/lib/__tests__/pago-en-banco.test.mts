import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chocaConManual, lecturaVigente, numerosDeOperacion, porLiberar, sinAparecer, sinRegistrar, textoReserva, textoSinAparecer, verEnBanco, verReserva, yaSalio, seRegistraSolo, type Reserva, type VistoEnBanco as Visto } from '../pago-en-banco-core';
import { descripcionTransferencia, type MovimientoBanco } from '../banco-match-core';

const RUT = '76.086.428-5';
const mov = (id: number, cargo: number, asunto: string, rut = RUT, fecha = '2026-12-29'): MovimientoBanco =>
  ({ id, cargo, fecha, documento: String(1000000 + id), banco: 'security', descripcion: descripcionTransferencia({ banco: 'X', nombre: 'Prov', rut, asunto }) });
const ver = (d: Partial<Parameters<typeof verEnBanco>[0]>) => verEnBanco({ folio: '4157', ruts: [RUT], monto: 19_684_159, falta: 19_684_159, desde: '2026-12-29', abierta: true, faltaOc: 19_684_159, respaldo: [], nuevas: [], libres: [], leido: null, ...d });

test('las que ya salieron y nadie registró frenan la subida, y se pueden registrar', () => {
  const l = [mov(1, 7_000_000, 'OC 4157 PR 1'), mov(2, 7_000_000, 'OC 4157 PR 1'), mov(3, 5_684_159, 'OC 4157 PR 1'), mov(4, 100, 'OC 4158')], { nuevas } = sinRegistrar('4157', l, []);
  assert.deepEqual(nuevas.map(m => m.id), [1, 2, 3]);
  const v = ver({ nuevas, libres: l });
  assert.equal(v.estado, 'SIN_VER'); assert.equal(v.porRegistrar.length, 3); assert.equal(v.registrable, true);
  assert.match(yaSalio(v.porRegistrar)!, /\$7\.000\.000 por Security el 29-12-2026/); assert.equal(yaSalio([]), null);
});
test('no se ofrece registrar si pasa de lo que falta o si nombra dos órdenes, pero igual frena', () => {
  const uno = [mov(1, 7_000_000, 'OC 4157')], dos = [mov(1, 7_000_000, 'OC 4157 OC 4158')];
  for (const v of [ver({ nuevas: uno, libres: uno, faltaOc: 5_000_000 }), ver({ nuevas: dos, libres: dos })]) { assert.equal(v.registrable, false); assert.equal(v.porRegistrar.length, 1); }
});
test('a otro RUT, o sin total de la orden, solo avisa', () => {
  const l = [mov(1, 7_000_000, 'OC 4157', '11.111.111-1')], a = ver({ nuevas: l, libres: l }), b = ver({ nuevas: [mov(1, 5, 'OC 4157')], faltaOc: null });
  assert.equal(a.porRegistrar.length, 0); assert.equal(a.parecidas[0].otroRut, true); assert.equal(b.porRegistrar.length, 0); assert.equal(b.parecidas.length, 1);
});
test('mismo proveedor y monto sin decir la OC: avisa, no frena; si es anterior a la solicitud no cuenta', () => {
  const igual = mov(1, 19_684_159, 'PAGO'), vieja = mov(2, 19_684_159, 'PAGO', RUT, '2026-11-01'), v = ver({ libres: [igual, vieja] });
  assert.deepEqual(v.parecidas.map(t => t.id), [1]); assert.equal(v.porRegistrar.length, 0);
});
test('visto entero, en parte o sin ver', () => {
  const m = mov(1, 19_684_159, 'OC 4157');
  assert.equal(ver({ abierta: false, respaldo: [{ mov: m, usa: 19_684_159 }] }).estado, 'VISTO');
  assert.equal(ver({ respaldo: [{ mov: m, usa: 2_000_000 }] }).estado, 'PARTE');
  assert.equal(ver({ abierta: false }).estado, 'SIN_VER');
});
test('la transferencia que ya se anotó a mano no vuelve a salir como nueva, y solo se descuenta una', () => {
  const l = [mov(1, 1_000_000, 'OC 4157'), mov(2, 1_000_000, 'OC 4157')], r = sinRegistrar('4157', l, [{ id: 9, monto: 1_000_000 }]);
  assert.equal(r.yaAnotadas.get(9)!.id, 1); assert.deepEqual(r.nuevas.map(m => m.id), [2]);
});
test('confirmar desde el banco lo que ya está anotado a mano', () => {
  const mano = [{ monto: 2_000_000, fecha: '2026-12-28' }];
  assert.match(chocaConManual(mano, 2_000_000, 2_000_000, 9_000_000, true)!, /anotado a mano el 28-12-2026/);   // 1 a mano = 2 del banco que suman lo mismo
  assert.match(chocaConManual(mano, 8_000_000, 2_000_000, 9_000_000, false)!, /quítalo primero/);
  assert.equal(chocaConManual(mano, 3_000_000, 2_000_000, 9_000_000, false), null); assert.equal(chocaConManual([], 99, 0, 1, true), null);
});
test('números de operación: el primero de cada línea, sin la cuenta de origen', () => {
  assert.deepEqual(numerosDeOperacion('22872507\t921197332\t168086\r\n22872508\t921197332'), ['22872507', '22872508']);
  assert.deepEqual(numerosDeOperacion('Enviado por el robot. N° 200000001, 200000002'), ['200000001', '200000002']);
  assert.deepEqual(numerosDeOperacion('prueba 123'), []); assert.deepEqual(numerosDeOperacion(null), []);
});
test('la lectura del banco vale 1 hora, y vale la más nueva de las dos', () => {
  assert.equal(lecturaVigente('2026-12-30 10:00:00', '2026-12-30 09:15'), 15);
  assert.equal(lecturaVigente('2026-12-30 10:00:00', '2026-12-30 09:00'), 0); assert.equal(lecturaVigente('2026-12-30 10:00:00', null, undefined), 0);
  assert.equal(lecturaVigente('2026-12-30 10:00:00', '2026-12-29 09:59', '2026-12-30 09:50:00'), 50);
  assert.equal(lecturaVigente('2026-12-30 10:00:00', '2026-12-30 12:00'), 0);   // una hora futura no abre nada
});
test('quien llena un pago lo toma 20 minutos; después los demás tienen que leer el banco', () => {
  const r: Reserva = { por: 7, porNombre: 'Ana', banco: 'security', at: '2026-12-30 10:05:30', partes: [{ i: 0, monto: 7_000_000, at: '2026-12-30 10:00:00' }, { i: 1, monto: 100, at: '2026-12-30 10:05:30' }] };
  const v = verReserva(r, 'security', '2026-12-30 10:25:00', null)!;
  assert.equal(v.paraOtros, 'cargando'); assert.equal(v.hasta, '10:25'); assert.match(textoReserva(v), /Lo está cargando Ana desde las 10:05\. .*10:25/);
  const d = verReserva(r, 'security', '2026-12-30 10:26:00', null)!;
  assert.equal(d.paraOtros, 'leer'); assert.match(textoReserva(d), /no se sabe si quedó cargado/);
  assert.equal(verReserva(r, 'security', '2026-12-30 10:40:00', '2026-12-30 10:20')!.paraOtros, 'leer', 'leído antes de que terminara de cargarlo: no basta');
  assert.equal(verReserva(r, 'security', '2026-12-30 10:40:00', '2026-12-30 10:26'), null, 'leído después: libre');
  assert.equal(verReserva(r, 'bancoestado', '2026-12-30 10:06:00', null), null, 'es de otro banco'); assert.equal(verReserva(null, 'security', '2026-12-30 10:06:00', null), null);
});
test('lo que se llenó antes de la última lectura ya no se marca como llenado', () => {
  const r: Reserva = { por: 7, porNombre: null, banco: 'security', at: '2026-12-30 10:05:30', partes: [{ i: 0, monto: 7, at: '2026-12-30 10:00:00' }, { i: 1, monto: 8, at: '2026-12-30 10:05:30' }] };
  assert.deepEqual(verReserva(r, 'security', '2026-12-30 10:06:00', '2026-12-30 10:03')!.partes.map(x => x.i), [1]);
  assert.equal(verReserva({ ...r, partes: [] }, 'security', '2026-12-30 11:00:00', null), null);
});
test('subido hace 1 día y sin verse: solo dice que no aparece si el banco se leyó después', () => {
  assert.equal(sinAparecer('2026-12-29 10:01', '2026-12-30 10:00:00', '2026-12-30 09:59'), null);
  assert.deepEqual(sinAparecer('2026-12-29 10:00', '2026-12-30 10:00:00', '2026-12-29 11:00'), { dias: 1, leido: false });
  assert.deepEqual(sinAparecer('2026-12-28 09:00', '2026-12-30 10:00:00', '2026-12-30 09:00'), { dias: 2, leido: true });
  assert.equal(sinAparecer(null, '2026-12-30 10:00:00', null), null);
  assert.match(textoSinAparecer({ dias: 1, leido: true }, false), /hace 1 día y no aparece/); assert.match(textoSinAparecer({ dias: 2, leido: false }, false), /falta leer el banco/);
  assert.match(textoSinAparecer({ dias: 2, leido: true }, true), /todavía sin pagar/);
});

test('se registra solo: únicamente Security, sin dudas y por lo justo que falta', () => {
  const t = (monto: number, banco = 'security') => ({ id: monto, banco, fecha: '2026-12-29', monto, numero: null, otroRut: false });
  const v = (porRegistrar: ReturnType<typeof t>[], x: Partial<Visto> = {}): Visto => ({ estado: 'SIN_VER', monto: 0, filas: [], porRegistrar, registrable: true, parecidas: [], leido: null, ...x });
  assert.ok(seRegistraSolo(v([t(7000000), t(7000000), t(5684159)]), 19684159));
  assert.ok(!seRegistraSolo(v([t(2000000)]), 7404996), 'una parte espera');
  assert.ok(!seRegistraSolo(v([t(1000)]), 1050), 'por poco tampoco');
  assert.ok(seRegistraSolo(v([t(1000, 'bancoestado')]), 1000));
  assert.ok(!seRegistraSolo(v([t(1000, 'mercadopago')]), 1000));
  assert.ok(!seRegistraSolo(v([t(1000)], { registrable: false }), 1000));
  assert.ok(!seRegistraSolo(v([t(1000)], { parecidas: [t(1000)] }), 1000));
  assert.ok(!seRegistraSolo(v([]), 0));
});

const ENB = (filas: [number, string][], falta: number, x = {}) => ({ at: '2026-12-30 18:10:08', filas: filas.map(([monto, estado], i) => ({ numero: String(i), fecha: '2026-12-30 18:05:08', monto, estado, creadaPor: '' })), falta, sobra: 0, duda: null, ...x }) as any;
const lib = (d: any, leido: string | null = '2026-12-30 18:20', ahora = '2026-12-30 18:30:00') => porLiberar({ estado: 'SUBIDO', banco: 'security', subidoAt: '2026-12-30 18:05:51', robot: null, extranjero: false, enBanco: null, duda: null, porRegistrar: [], ...d }, ahora, leido);
test('liberar: solo con una lectura completa, posterior a la carga y de menos de 1 hora', () => {
  const e = ENB([[2_000_000, 'PAGADA']], 284_400);   // OC 4189: lo ya pagado se ve, lo eliminado no
  assert.deepEqual(lib({ enBanco: e }), { leer: false, motivo: null });
  for (const leido of [null, '2026-12-30 17:59', '2026-12-30 18:05']) assert.deepEqual(lib({ enBanco: e }, leido), { leer: true, motivo: null });
  assert.equal(lib({ enBanco: e }, '2026-12-30 18:20', '2026-12-30 19:21:00')!.leer, true);
});
test('liberar: no si sigue esperando, si aparece pagado, si ya salió o si hay una duda', () => {
  assert.match(lib({ enBanco: ENB([[2_000_000, 'PAGADA'], [284_400, 'PENDIENTE']], 0) })!.motivo!, /todavía hay \$284\.400 esperando/);
  assert.match(lib({ enBanco: ENB([[7_000_000, 'PENDIENTE']], 7_000_000) })!.motivo!, /esperando/);   // de dos, se eliminó una
  assert.match(lib({ enBanco: ENB([[284_400, 'PAGADA']], 0) })!.motivo!, /aparece pagado/);
  assert.match(lib({ porRegistrar: [{ id: 1, banco: 'security', fecha: '2026-12-30', monto: 5, numero: null, otroRut: false }] })!.motivo!, /Ya salió/);
  assert.equal(lib({ duda: 'Hay una sin OC.' })!.motivo, 'Hay una sin OC.'); assert.match(lib({ extranjero: true })!.motivo!, /extranjero/);
});
test('liberar: nada que liberar si no está cargado; si el robot envió una parte, sí', () => {
  const robot = (estado: string) => ({ at: '2026-12-30 18:05:51', partes: [{ monto: 1, estado, operacion: null }] });
  assert.equal(lib({ estado: 'POR_REVISAR', subidoAt: null }), null); assert.equal(lib({ estado: 'PAGADO' }), null); assert.equal(lib({ estado: 'POR_REVISAR', subidoAt: null, robot: robot('PENDIENTE') }), null);
  assert.deepEqual(lib({ estado: 'POR_REVISAR', subidoAt: null, robot: robot('ENVIADA') }), { leer: false, motivo: null });
  assert.equal(lib({ estado: 'POR_REVISAR', subidoAt: null, robot: robot('ENVIADA') }, '2026-12-30 18:01')!.leer, true);
});
