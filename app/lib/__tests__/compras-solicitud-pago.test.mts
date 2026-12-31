import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoPrimera, excedePrimerPago, tramosEnBanco, disponibleParaPedir, validarSolicitud, revisarProveedor, type FichaProveedor, type EstadoSolicitud, repartirPagos, estadoSegunPagos, tramosDe, asuntoDePago, leerNota, bancoPago, validarCuenta, completarDatos } from '../compras-solicitud-pago-core';

const oc = { total: 1_000_000, facturas: [] as { total: number; anulada?: boolean }[] };
const sol = (estado: EstadoSolicitud, monto: number) => ({ estado, monto });

test('el saldo descuenta lo pagado y lo ya mandado a pago', () => {
  const d = disponibleParaPedir(oc, [{ tipo: 'ANTICIPO', monto: 300_000 }], [sol('POR_REVISAR', 200_000), sol('SUBIDO', 100_000)]);
  assert.equal(d.disponible, 400_000);
  assert.equal(d.motivo, null);
});

test('lo devuelto y lo anulado liberan el saldo; lo pagado no se cuenta dos veces', () => {
  const d = disponibleParaPedir(oc, [{ tipo: 'ANTICIPO', monto: 300_000 }], [sol('DEVUELTO', 500_000), sol('ANULADO', 500_000), sol('PAGADO', 300_000)]);
  assert.equal(d.disponible, 700_000);
});

test('no se puede mandar dos veces la misma OC completa', () => {
  const d = disponibleParaPedir(oc, [], [sol('POR_REVISAR', 1_000_000)]);
  assert.equal(d.motivo, 'Ya está mandada a pago.');
  assert.ok(validarSolicitud({ tipo: 'COMPLETO' }, d).error);
});

test('pagada, gasto extra o con factura anulada no se manda', () => {
  assert.equal(disponibleParaPedir(oc, [{ tipo: 'PAGO_TOTAL', monto: 999_950 }], []).motivo, 'Ya está pagada.');
  assert.match(disponibleParaPedir(oc, [], [], true).motivo!, /gasto extra/);
  assert.match(disponibleParaPedir({ total: 1000, facturas: [{ total: 1000, anulada: true }] }, [], []).motivo!, /nota de crédito/);
});

test('pago completo: el monto es el saldo, aunque la pantalla mande otro', () => {
  assert.equal(validarSolicitud({ tipo: 'COMPLETO', monto: 5 }, disponibleParaPedir(oc, [], [])).monto, 1_000_000);
});

test('abono: mayor que cero y menor que el saldo', () => {
  const d = disponibleParaPedir(oc, [], []);
  assert.equal(validarSolicitud({ tipo: 'ABONO', monto: 400_000 }, d).monto, 400_000);
  for (const monto of [0, -5, NaN, null, 1_000_000, 1_000_001]) assert.ok(validarSolicitud({ tipo: 'ABONO', monto }, d).error, String(monto));
});

test('el tipo tiene que ser conocido', () => {
  const d = disponibleParaPedir(oc, [], []);
  assert.ok(validarSolicitud({ tipo: 'OTRO' }, d).error);
});

test('la nota de un pago se lee separada, sin repetir la orden', () => {
  assert.deepEqual(leerNota('Asunto: ABONO OC 4168 PROYECTO 214 · N° de transacción 193397302', '4168'), { transaccion: '193397302', texto: null });
  assert.deepEqual(leerNota('Asunto: PAGO FACTURA 334053 · N° de transacción 311680838', '3760'), { transaccion: '311680838', texto: 'PAGO FACTURA 334053' });
  assert.deepEqual(leerNota('Asunto: — · N° de transacción —', '1'), { transaccion: null, texto: null });
  assert.deepEqual(leerNota('pago realizado con efectivo', '1'), { transaccion: null, texto: 'pago realizado con efectivo' });
  assert.deepEqual(leerNota(null, '1'), { transaccion: null, texto: null });
});

test('sin total en Obuma solo se puede pedir un abono', () => {
  const d = disponibleParaPedir({ total: null, facturas: [] }, [], []);
  assert.ok(validarSolicitud({ tipo: 'COMPLETO' }, d).error);
  assert.equal(validarSolicitud({ tipo: 'ABONO', monto: 10 }, d).monto, 10);
});

const ficha: FichaProveedor = {
  id: 1, nombre: 'Proveedor', rut: '76.086.428-5', enObuma: true, compras: { cantidad: 3, monto: 900, ultima: '2026-10-01' },
  banco: { banco: 'Banco X', tipo: 'Corriente', numero: '123', titular: null, rutTitular: null },
};
const deOc = (proveedorRut: string | null) => ({ proveedorNombre: 'Proveedor', proveedorRut });

test('proveedor conocido: sin bloqueo ni avisos', () => {
  const r = revisarProveedor(deOc('76086428-5'), ficha);
  assert.deepEqual([r.bloqueo, r.porConfirmar, r.avisos], [null, [], []]);
});

test('RUT malo, sin RUT o distinto al de la ficha: no deja enviar', () => {
  assert.match(revisarProveedor(deOc('76.086.428-4'), ficha).bloqueo!, /no es válido/);
  assert.match(revisarProveedor(deOc(null), null).bloqueo!, /no trae el RUT/);
  assert.match(revisarProveedor(deOc('11.111.111-1'), ficha).bloqueo!, /la ficha del proveedor dice/);
});

test('proveedor desconocido pide confirmar y avisa primera compra y falta de cuenta', () => {
  const r = revisarProveedor(deOc('76.086.428-5'), null);
  assert.equal(r.bloqueo, null);
  assert.equal(r.porConfirmar.length, 1);
  assert.equal(r.avisos.length, 2);
});

test('cuenta de otro RUT pide confirmar', () => {
  const r = revisarProveedor(deOc('76.086.428-5'), { ...ficha, banco: { ...ficha.banco!, rutTitular: '11.111.111-1' } });
  assert.match(r.porConfirmar[0], /otro RUT/);
});

test('extranjero con RUT genérico: no se compara el RUT', () => {
  const r = revisarProveedor(deOc('55.555.555-5'), { ...ficha, rut: null });
  assert.equal(r.bloqueo, null);
  assert.equal(r.extranjero, true);
});

const pedida = (id: number, monto: number, subidoAt: string | null = '2026-12-28 11:00:00', x: object = {}) => ({ id, monto, estado: subidoAt ? 'SUBIDO' as const : 'POR_REVISAR' as const, createdAt: '2026-12-28 10:00:00', subidoAt, ...x });
const pag = (id: number, monto: number, x: object = {}) => ({ id, monto, fecha: '2026-12-29', createdAt: '2026-12-29 09:00:00', ...x });

test('el jefe la realiza en tramos: queda abierta hasta el último', () => {
  const s = pedida(1, 15624700), dos = repartirPagos([s], [pag(1, 7000000), pag(2, 7000000)]).get(1)!;
  assert.equal(dos, 14000000); assert.equal(estadoSegunPagos(s, dos), 'SUBIDO');
  assert.equal(estadoSegunPagos(s, repartirPagos([s], [pag(1, 7000000), pag(2, 7000000), pag(3, 1624700)]).get(1)!), 'PAGADO');
});
test('quitar el pago la vuelve a abrir donde estaba', () => {
  assert.equal(estadoSegunPagos(pedida(1, 1000000, undefined, { estado: 'PAGADO' }), 0), 'SUBIDO');
  assert.equal(estadoSegunPagos(pedida(1, 1000000, null, { estado: 'PAGADO' }), 0), 'POR_REVISAR');
  assert.equal(estadoSegunPagos(pedida(1, 1000000, undefined, { estado: 'DEVUELTO' }), 1000000), 'DEVUELTO');
});
test('un pago anterior a la solicitud no la cierra, aunque se una después', () => {
  assert.equal(repartirPagos([pedida(1, 1000000)], [pag(1, 1000000, { fecha: '2026-12-20' })]).get(1), 0);
  assert.equal(repartirPagos([pedida(1, 1000000)], [pag(1, 1000000, { fecha: '2026-12-28', createdAt: '2026-12-28 09:00:00' })]).get(1), 0);
});
test('dos solicitudes de la misma OC: el pago va a la del mismo monto; si no calza, a la subida', () => {
  assert.deepEqual([...repartirPagos([pedida(1, 3000000), pedida(2, 5000000)], [pag(1, 5000000)])].sort(), [[1, 0], [2, 5000000]]);
  assert.deepEqual([...repartirPagos([pedida(1, 3000000, null), pedida(2, 5000000)], [pag(1, 4000000)])].sort(), [[1, 0], [2, 4000000]]);
});
test('lo ya pagado de una solicitud no se descuenta dos veces del saldo', () => {
  const d = disponibleParaPedir({ total: 10000000 }, [{ tipo: 'ANTICIPO', monto: 2000000 }], [{ estado: 'SUBIDO', monto: 6000000, pagado: 2000000 }]);
  assert.deepEqual([d.pagado, d.pedido, d.disponible], [2000000, 4000000, 4000000]);
});
test('tramos y asunto', () => {
  assert.deepEqual(tramosDe(15624700, 7000000), [7000000, 7000000, 1624700]);
  assert.deepEqual(tramosDe(7000000, 7000000), [7000000]);
  assert.equal(asuntoDePago('4169', '727202-72-LP26 PR-214'), 'OC 4169 PR 214');
  assert.equal(asuntoDePago('4080', '2446-240-LE26'), 'OC 4080');
});

test('cuenta escrita a mano: se limpia y se revisa antes de guardar', () => {
  const buena = { banco: ' BANCO DE CHILE ', tipo: 'Cuenta Corriente', numero: '00-123.456 7', titular: 'Proveedor', rutTitular: '76.086.428-5', correo: 'pagos@x.cl' };
  assert.deepEqual(validarCuenta(buena).cuenta, { banco: 'BANCO DE CHILE', tipo: 'Cuenta Corriente', numero: '001234567', titular: 'Proveedor', rutTitular: '76.086.428-5', correo: 'pagos@x.cl' });
  for (const malo of [{ banco: '' }, { tipo: 'otra' }, { numero: '12' }, { numero: '12AB56' }, { numero: '0000' }, { titular: '' }, { rutTitular: '76.086.428-6' }, { correo: 'x@' }, { correo: '' }])
    assert.ok(validarCuenta({ ...buena, ...malo }).error, JSON.stringify(malo));
  assert.equal(validarCuenta({ ...buena, numero: 'gb29 nwbk', rutTitular: '', correo: '' }, true).cuenta?.numero, 'GB29NWBK');
});

test('cuenta guardada: tiene que ir completa, con un correo; solo se completa lo vacío', () => {
  const b = { banco: 'BCI', tipo: 'Cuenta Corriente', numero: '123456', titular: null, rutTitular: null, correo: 'a@x.cl' }, c = { banco: 'OTRO', tipo: 'Cuenta Vista', correo: 'a@x.cl' };
  assert.equal(completarDatos(b, c).guardar, null);
  assert.equal(completarDatos(b, null).guardar, null, 'una pantalla vieja no manda la cuenta');
  assert.deepEqual(completarDatos(b, { ...c, correo: ' pagos@x.cl ' }).guardar, { banco: 'BCI', tipo: 'Cuenta Corriente', correo: 'pagos@x.cl' });
  assert.deepEqual(completarDatos({ ...b, banco: null }, { ...c, banco: 'BICE' }).guardar, { banco: 'BICE', tipo: 'Cuenta Corriente', correo: 'a@x.cl' });
  for (const x of [completarDatos({ ...b, correo: null }, null), completarDatos(b, { ...c, correo: '' }), completarDatos(b, { ...c, correo: 'a@x.cl, b@x.cl' }), completarDatos({ ...b, banco: null }, null), completarDatos({ ...b, tipo: null }, { ...c, tipo: 'rara' })])
    assert.ok(x.error);
});

test('banco del pago: solo los que existen, cada uno con su tope', () => {
  assert.equal(bancoPago('security')?.tope, 7000000); assert.equal(bancoPago('bancoestado')?.tope, 5000000);
  assert.equal(bancoPago('otro'), null); assert.equal(bancoPago(null), null);
});

test('primer pago a un proveedor: hasta 2.000.000 sumando sus órdenes y lo ya mandado', () => {
  assert.equal(excedePrimerPago(2_000_000, 0), null);
  assert.match(excedePrimerPago(2_000_001, 0)!, /hasta \$2\.000\.000, sumando/);
  assert.match(excedePrimerPago(1_500_000, 800_000)!, /hasta \$1\.200\.000 \(ya tiene \$800\.000 mandados\)/);
  assert.match(excedePrimerPago(1, 2_500_000)!, /ya tiene mandado su primer pago/);
});
test('la primera transferencia a una cuenta nueva usa el tope de cada banco', () => {
  assert.deepEqual(tramosEnBanco(1_800_000, 'bancoestado', true), [1_000_000, 800_000]);
  assert.deepEqual(tramosEnBanco(1_800_000, 'security', true), [1_800_000]);
  assert.deepEqual(tramosEnBanco(12_000_000, 'security', true), [2_000_000, 7_000_000, 3_000_000]);
  assert.deepEqual(tramosEnBanco(12_000_000, 'bancoestado', false), [5_000_000, 5_000_000, 2_000_000]);
  assert.match(avisoPrimera(1_800_000, 'bancoestado', true)!, /BancoEstado.*\$1\.000\.000.*24 horas/);
  assert.equal(avisoPrimera(1_000_000, 'bancoestado', true), null); assert.equal(avisoPrimera(9_000_000, 'security', false), null);
});
