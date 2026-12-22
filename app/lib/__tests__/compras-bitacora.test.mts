import test from 'node:test';
import assert from 'node:assert/strict';
import { describirAccionCompras, conBitacoraCompras, sinAccionesRepetidas } from '../compras-bitacora';

test('describe en español lo que hizo la persona', () => {
  const d = describirAccionCompras;
  assert.equal(d('POST', '/api/compras/1191/cotizaciones', {}), 'Registró una cotización');
  assert.equal(d('DELETE', '/api/compras/1191/cotizaciones/57', null), 'Eliminó la cotización #57');
  assert.equal(d('PATCH', '/api/compras/1191/aprobaciones', { tipo: 'COMPRA', decision: 'APROBAR' }), 'Aprobó la aprobación de compra');
  assert.equal(d('PATCH', '/api/compras/1191/aprobaciones', { tipo: 'MARGEN', decision: 'RECHAZAR' }), 'Rechazó la aprobación de margen');
  assert.equal(d('POST', '/api/compras/1191/fichas', { accion: 'complementar' }), 'Complementó un dato técnico de una ficha');
  assert.equal(d('POST', '/api/compras/1191/asignar', { coencargadoIds: [3] }), 'Cambió los otros encargados del negocio');
  assert.equal(d('POST', '/api/compras/1191/asignar', { encargadoId: 3 }), 'Asignó o cambió al encargado principal');
  assert.equal(d('PATCH', '/api/compras/1191/escenarios', { tipo: 'SELECCION' }), 'Armó la compra a mano (proveedor por producto)');
  assert.equal(d('PATCH', '/api/compras/1191/escenarios', { tipo: 'MAS_RAPIDO' }), 'Eligió el escenario de compra');
  assert.equal(d('POST', '/api/compras/1191/gastos', {}), 'Agregó un gasto extra');
  assert.match(d('PUT', '/api/compras/1191/algo-nuevo', {}), /Modificó «algo-nuevo»/);
});

test('el wrapper devuelve tal cual la respuesta del handler y no registra si hubo error', async () => {
  const resp = new Response('{"error":"x"}', { status: 400 });
  const h = conBitacoraCompras(async (_r: Request, _c: unknown) => resp, 'POST');
  const out = await h(new Request('http://x/api/compras/1/gastos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), { params: Promise.resolve({ negocioId: '1' }) });
  assert.equal(out, resp);
});

test('actividad: la acción genérica se oculta solo si la misma persona dejó un evento específico a 20 s o menos', () => {
  const e = (id: number, tipo: string, actor: string | null, hora: string) => ({ id, tipo, actor, creadoAt: `2026-12-22 ${hora}` });
  const eventos = [
    e(1, 'COMPRAS_ACCION', 'Ana', '09:59:40'),      // 20 s antes: repetida
    e(2, 'COMPRAS_SKU_CREADO', 'Ana', '10:00:00'),
    e(3, 'COMPRAS_ACCION', 'Beto', '10:00:00'),     // otra persona: queda
    e(4, 'COMPRAS_ACCION', null, '10:00:00'),       // sin persona: queda
    e(5, 'COMPRAS_ACCION', 'Ana', '10:00:20'),      // 20 s después: repetida
    e(6, 'COMPRAS_ACCION', 'Ana', '10:00:21'),      // 21 s después: queda
    e(7, 'COMPRAS_SKU_CREADO', null, '10:05:00'),
    e(8, 'COMPRAS_ACCION', null, '10:05:00'),       // el específico tampoco tiene persona: queda
  ];
  assert.deepEqual(sinAccionesRepetidas(eventos).map(x => x.id), [2, 3, 4, 6, 7, 8]);
});
