// Match banco ↔ OC (docs/memoria/bancos.md, 2026-12-11). Descripciones con el formato real de Security.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destinatario, parecido, proponerPagos, foliosDelAsunto, descripcionTransferencia, descripcionCompra, type MovimientoBanco } from '../banco-match-core';

test('salen todas las transferencias que nombran la OC, aunque la factura sume menos que la orden', () => {
  const m = (id: number, fecha: string, cargo: number) => ({ id, fecha, cargo, descripcion: descripcionTransferencia({ banco: 'BCI', nombre: 'PROVEEDOR UNO', rut: '99522260-4', asunto: 'OC4128PR213' }) });
  const [p] = proponerPagos([m(1, '2026-12-02', 5000000), m(2, '2026-12-03', 4651158)], [{ folio: '4128', proveedorNombre: 'Proveedor Uno', proveedorRut: '99522260-4', debido: 8447703, total: 9651158, pagado: 0 }]);
  assert.deepEqual(p.movimientos.map(x => x.id), [1, 2]);
  assert.equal(p.monto, 9651158);
  assert.match(p.motivo, /factura registrada suma \$8\.447\.703/);
});

test('cada propuesta dice qué coincide, el RUT primero', () => {
  const d = (rut: string) => descripcionTransferencia({ banco: 'BCI', nombre: 'PROVEEDOR UNO', rut, asunto: 'OC4128' });
  const oc = { folio: '4128', proveedorNombre: 'Proveedor Uno', proveedorRut: '99522260-4', debido: 1000, pagado: 0 };
  const [bien] = proponerPagos([{ id: 1, fecha: '2026-12-02', cargo: 1000, descripcion: d('99522260-4') }], [oc]);
  assert.deepEqual(bien.coincide, { rut: true, nombre: true, oc: true, monto: true });
  const [otro] = proponerPagos([{ id: 1, fecha: '2026-12-02', cargo: 400, descripcion: d('11111111-1') }], [oc]);
  assert.deepEqual(otro.coincide, { rut: false, nombre: true, oc: true, monto: false });
  assert.equal(otro.confianza, 'media');
});

const mov = (id: number, fecha: string, cargo: number, para: string): MovimientoBanco =>
  ({ id, fecha, cargo, descripcion: `TRANSFERENCIA A Santander PARA ${para}` });

test('destinatario: lo que va después de PARA', () => {
  assert.equal(destinatario('TRANSFERENCIA A Santander PARA Comercial Artículos de Seguridad SpA'), 'Comercial Artículos de Seguridad SpA');
  assert.equal(destinatario('PAGO PREVIRED'), null);
});

test('parecido: ignora SpA/Ltda/acentos y exige palabras del nombre', () => {
  assert.ok(parecido('Comercial Artículos de Seguridad SpA', 'ARTICULOS DE SEGURIDAD LTDA') >= 0.8);
  assert.equal(parecido('Ferretería Prat SpA', 'Comercial Artículos de Seguridad SpA'), 0);
  assert.equal(parecido(null, 'Algo'), 0);
});

test('un movimiento por el monto exacto → pago total', () => {
  const r = proponerPagos([mov(1, '2026-12-10', 595000, 'Ferretería Prat SpA')], [{ folio: '4069', proveedorNombre: 'FERRETERIA PRAT SPA', debido: 595000, pagado: 0 }]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].tipos, ['PAGO_TOTAL']);
  assert.equal(r[0].confianza, 'alta');
});

test('pago partido el mismo día: varios movimientos que suman la OC → anticipo + saldo', () => {
  const movs = [mov(1, '2026-12-10', 300000, 'Comercial Artículos de Seguridad SpA'), mov(2, '2026-12-10', 509000, 'Comercial Artículos de Seguridad SpA'), mov(3, '2026-12-10', 1000, 'Otro Proveedor')];
  const r = proponerPagos(movs, [{ folio: '4070', proveedorNombre: 'Artículos de Seguridad Ltda', debido: 809000, pagado: 0 }]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].movimientos.map(m => m.id), [1, 2]);
  assert.deepEqual(r[0].tipos, ['ANTICIPO', 'SALDO']);
});

test('con un anticipo ya registrado se busca solo el saldo', () => {
  const r = proponerPagos([mov(1, '2026-12-10', 400000, 'Ferretería Prat SpA'), mov(2, '2026-12-11', 195000, 'Ferretería Prat SpA')], [{ folio: '1', proveedorNombre: 'Ferretería Prat', debido: 595000, pagado: 400000 }]);
  assert.deepEqual(r[0].movimientos.map(m => m.id), [2]);
  assert.deepEqual(r[0].tipos, ['SALDO']);
});

test('un monto que no cuadra queda como abono; no propone si el proveedor es otro o el pago es anterior a la OC', () => {
  const oc = { folio: '1', proveedorNombre: 'Ferretería Prat SpA', debido: 100000, pagado: 0, desde: '2026-12-05' };
  assert.deepEqual(proponerPagos([mov(1, '2026-12-10', 99000, 'Ferretería Prat SpA')], [oc])[0].tipos, ['ANTICIPO']);
  assert.equal(proponerPagos([mov(1, '2026-12-10', 100000, 'Otra Empresa SpA')], [oc]).length, 0);
  assert.equal(proponerPagos([mov(1, '2026-12-01', 100000, 'Ferretería Prat SpA')], [oc]).length, 0);
});

test('un movimiento no se reparte entre dos OC del mismo monto', () => {
  const ocs = [{ folio: 'A', proveedorNombre: 'Ferretería Prat', debido: 50000, pagado: 0 }, { folio: 'B', proveedorNombre: 'Ferretería Prat', debido: 50000, pagado: 0 }];
  const r = proponerPagos([mov(1, '2026-12-10', 50000, 'Ferretería Prat SpA')], ocs);
  assert.equal(r.length, 1);
});

test('abonos y OC ya pagadas se ignoran', () => {
  const abono: MovimientoBanco = { id: 9, fecha: '2026-12-10', cargo: 0, descripcion: 'TRANSFERENCIA DE Cliente PARA Ferretería Prat' };
  assert.equal(proponerPagos([abono], [{ folio: '1', proveedorNombre: 'Ferretería Prat', debido: 1000, pagado: 0 }]).length, 0);
  assert.equal(proponerPagos([mov(1, '2026-12-10', 1000, 'Ferretería Prat')], [{ folio: '1', proveedorNombre: 'Ferretería Prat', debido: 1000, pagado: 1000 }]).length, 0);
});

test('abono parcial: un pago menor al total se propone como anticipo y queda saldo por pagar', () => {
  const r = proponerPagos([mov(1, '2026-12-10', 300000, 'Ferretería Prat SpA')], [{ folio: '7', proveedorNombre: 'Ferretería Prat', debido: 1000000, pagado: 0 }]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].tipos, ['ANTICIPO']);
  assert.equal(r[0].monto, 300000);
  assert.equal(r[0].confianza, 'media');
});

test('abono: no se propone un pago que pasa de lo que falta ni de otro proveedor', () => {
  const oc = { folio: '7', proveedorNombre: 'Ferretería Prat', debido: 100000, pagado: 0 };
  assert.equal(proponerPagos([mov(1, '2026-12-10', 150000, 'Ferretería Prat SpA')], [oc]).length, 0);
  assert.equal(proponerPagos([mov(1, '2026-12-10', 30000, 'Otra Empresa')], [oc]).length, 0);
});

test('el pago exacto de una OC no se gasta como abono de otra', () => {
  const ocs = [{ folio: 'A', proveedorNombre: 'Ferretería Prat', debido: 50000, pagado: 0 }, { folio: 'B', proveedorNombre: 'Ferretería Prat', debido: 900000, pagado: 0 }];
  const r = proponerPagos([mov(1, '2026-12-10', 50000, 'Ferretería Prat SpA')], ocs);
  assert.equal(r.length, 1);
  assert.equal(r[0].ocFolio, 'A');
});

// Asuntos reales de la cartola de transferencias (2026-12-14).
const tef = (id: number, monto: number, asunto: string, nombre = 'METALURGICA HUND LTDA', rut = '781021709'): MovimientoBanco =>
  ({ id, fecha: '2026-12-11', cargo: monto, descripcion: descripcionTransferencia({ banco: 'Banco BCI/MACHBANK', nombre, rut, asunto }) });
const hund = { folio: '4148', proveedorNombre: 'METALURGICA HUND LTDA', proveedorRut: '78.102.170-9', debido: 45571764, pagado: 0 };

test('folios del asunto: OC con o sin N°, varias y propias; el proyecto y la factura no cuentan', () => {
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'ABONO 2 OC 4148').descripcion), ['4148']);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'OC 4026 Saldo 50  PR 201 F 493072').descripcion), ['4026']);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'adelanto oc 4136').descripcion), ['4136']);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'pago MP-2026-0001').descripcion), ['MP-2026-0001']);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'traspaso interno').descripcion), []);
  assert.equal(destinatario(tef(1, 1, 'OC 1').descripcion), 'METALURGICA HUND LTDA');
});

test('dos abonos con la OC en el asunto van juntos a esa OC, con confianza alta', () => {
  const r = proponerPagos([tef(1, 500000, 'ABONO OC 4148'), tef(2, 400000, 'ABONO 2 OC 4148')], [hund]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].tipos, ['ANTICIPO', 'ANTICIPO']);
  assert.equal(r[0].monto, 900000);
  assert.equal(r[0].confianza, 'alta');
});

test('el asunto manda: no se asigna a otra OC del mismo proveedor, aunque el monto calce', () => {
  const otra = { ...hund, folio: '4200', debido: 500000 };
  const r = proponerPagos([tef(1, 500000, 'ABONO OC 4148')], [otra, hund]);
  assert.deepEqual(r.map(p => p.ocFolio), ['4148']);
  assert.equal(proponerPagos([tef(1, 500000, 'ABONO OC 4148')], [otra]).length, 0);
});

test('sin OC en el asunto manda el RUT: otro RUT con nombre igual no se propone', () => {
  assert.equal(proponerPagos([tef(1, 500000, 'pago', 'METALURGICA HUND LTDA', '111111111')], [hund]).length, 0);
  assert.equal(proponerPagos([tef(1, 500000, 'pago', 'HUND', '781021709')], [hund]).length, 1);
});

test('un abono ya registrado a mano no se vuelve a proponer; el segundo sí', () => {
  const r = proponerPagos([tef(1, 500000, 'ABONO OC 4148'), tef(2, 400000, 'ABONO 2 OC 4148')], [{ ...hund, pagado: 500000, montosRegistrados: [500000] }]);
  assert.deepEqual(r[0].movimientos.map(m => m.id), [2]);
});

test('la OC se reconoce aunque venga pegada a la factura y al proyecto', () => {
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'F29332OC4047PR206').descripcion), ['4047']);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'OC4121F125PR183').descripcion), ['4121']);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'DESP16371-PR195').descripcion), []);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'OC3995-F25783PR198').descripcion), ['3995']);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'OC 3866-PR169 Pintur').descripcion), ['3866']);
  assert.deepEqual(foliosDelAsunto(tef(1, 1, 'OC 2908-16-SE26').descripcion), []);   // OC de Mercado Público, no de Obuma
});

test('débito: propone por nombre, o por monto exacto solo si es único', async () => {
  const deb = (id: number, comercio: string, cargo: number) => ({ id, fecha: '2026-11-20', descripcion: descripcionCompra(comercio), cargo });
  const oc = (folio: string, proveedorNombre: string, debido: number) => ({ folio, proveedorNombre, proveedorRut: '96.355.000-6', debido, total: debido, pagado: 0, desde: '2026-11-11' });
  assert.equal(proponerPagos([deb(1, 'FERRETERIA PRAT', 32130)], [oc('1', 'Ferretería Prat SpA', 32130)])[0].confianza, 'media');
  assert.equal(proponerPagos([deb(1, 'OTRA TIENDA', 32130)], [oc('1', 'Electrocom S A', 32130)]).length, 1);
  assert.equal(proponerPagos([deb(1, 'OTRA TIENDA', 32130), deb(2, 'UNA MAS', 32130)], [oc('1', 'Electrocom S A', 32130)]).length, 0);
  assert.equal(proponerPagos([deb(1, 'OTRA TIENDA', 32130)], [oc('1', 'Electrocom S A', 32130), oc('2', 'Cemax', 32130)]).length, 0);
  assert.equal(proponerPagos([deb(1, 'OTRA TIENDA', 32180)], [oc('1', 'Electrocom S A', 32130)]).length, 0);
});
