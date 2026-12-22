// Control del cupo de Obuma y modo pruebas (2-dic-2026: tres métodos agotados en un día). Sin red ni base: `pedir` es falso.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { leerConCupo, motivoParaNoLlamar, conOrigenObuma, metodoObuma, RESERVA_OBUMA } from '../obuma-cupo';
import { ocSinMovimiento } from '../obuma-compras';

delete process.env.DB_HOST;
const BUENA = JSON.stringify({ data: [], 'endpoint-rate-limit': 1500, 'endpoint-rate-limit-used': 10 });
const BLOQUEO = JSON.stringify('Error 005... Bloqueo por exceder limite de consultas diario para el metodo : x');

test('el método sale de la ruta, con o sin id', () => {
  assert.equal(metodoObuma('/comprasOc.listItems.json'), 'comprasOc.listItems');
  assert.equal(metodoObuma('/proveedores.findById.json/12'), 'proveedores.findById');
});

test('la reserva frena a la pantalla, no al botón', () => {
  const e = { usadas: 1500 - RESERVA_OBUMA, limite: 1500, bloqueadoEn: null };
  assert.match(motivoParaNoLlamar(e, 'pantalla', Date.now())!, /reservadas/);
  assert.equal(motivoParaNoLlamar(e, 'boton', Date.now()), null);
});

test('un método bloqueado no se vuelve a llamar, y a los 30 minutos se reintenta', () => {
  const e = { usadas: 1500, limite: 1500, bloqueadoEn: 1_000_000 };
  assert.ok(motivoParaNoLlamar(e, 'boton', 1_000_000 + 60_000));
  assert.equal(motivoParaNoLlamar(e, 'boton', 1_000_000 + 31 * 60_000), null);
});

test('tras un bloqueo la siguiente llamada ni sale a la red', async () => {
  let llamadas = 0;
  const pedir = async () => { llamadas++; return BLOQUEO; };
  await leerConCupo('/prueba.bloqueo.json', '', pedir);
  await assert.rejects(() => leerConCupo('/prueba.bloqueo.json', '', pedir), /limite de consultas diario/);
  assert.equal(llamadas, 1);
});

test('la pantalla deja de llamar al entrar en la reserva', async () => {
  const casiLleno = async () => JSON.stringify({ data: [], 'endpoint-rate-limit': 1500, 'endpoint-rate-limit-used': 1400 });
  await leerConCupo('/prueba.reserva.json', '', casiLleno);
  await assert.rejects(() => conOrigenObuma('pantalla', () => leerConCupo('/prueba.reserva.json', '', casiLleno)), /reservadas/);
  await conOrigenObuma('boton', () => leerConCupo('/prueba.reserva.json', '', casiLleno));
});

test('modo pruebas: se pide una vez y después se repite grabada; los errores no se graban', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'obuma-'));
  process.env.OBUMA_MODO = 'pruebas';
  process.env.OBUMA_GRABADO_DIR = dir;
  try {
    let llamadas = 0;
    const pedir = async () => { llamadas++; return BUENA; };
    await leerConCupo('/prueba.grabada.json', 'page=1', pedir);
    assert.equal(await leerConCupo('/prueba.grabada.json', 'page=1', pedir), BUENA);
    assert.equal(llamadas, 1);
    await leerConCupo('/prueba.grabada.json', 'page=2', pedir);
    assert.equal(llamadas, 2);
    let fallas = 0;
    await leerConCupo('/prueba.error.json', '', async () => { fallas++; return 'no es json'; });
    await leerConCupo('/prueba.error.json', '', async () => { fallas++; return 'no es json'; });
    assert.equal(fallas, 2);
  } finally {
    delete process.env.OBUMA_MODO;
    delete process.env.OBUMA_GRABADO_DIR;
    await rm(dir, { recursive: true, force: true });
  }
});

test('la pantalla salta la OC sin movimiento solo si sus líneas se leyeron hace menos de un día', () => {
  const oc = { compra_oc_estado: 'FACTURADA', compra_oc_neto: '1' } as any;
  const fila = (hace: number) => ({ items_json: '[]', proveedor_rut: '1-9', raw_json: JSON.stringify({ ...oc, leida_at: new Date(Date.now() - hace).toISOString() }) });
  const dia = 24 * 3600_000;
  assert.equal(ocSinMovimiento(oc, fila(3600_000), dia), true);
  assert.equal(ocSinMovimiento(oc, fila(2 * dia), dia), false);
  assert.equal(ocSinMovimiento(oc, fila(2 * dia)), true);   // el cron no cambia
  assert.equal(ocSinMovimiento(oc, { items_json: '[]', proveedor_rut: '1-9', raw_json: JSON.stringify(oc) }, dia), false);   // fila antigua: se relee una vez
});

test('el bloqueo real llega como texto plano (no JSON) y también corta', async () => {
  let llamadas = 0;
  const pedir = async () => { llamadas++; return 'Error 005... Bloqueo por exceder limite de consultas diario para el metodo : y'; };
  await leerConCupo('/prueba.texto.json', '', pedir);
  await assert.rejects(() => leerConCupo('/prueba.texto.json', '', pedir), /limite de consultas diario/);
  assert.equal(llamadas, 1);
});

test('la pasada de cada 5 minutos no relee una facturada sin documento, pero sí lo cambiado o a medias', async () => {
  const { ocYaLeida } = await import('@/app/lib/obuma-compras');
  const oc: any = { compra_oc_estado: 'FACTURADA', compra_oc_total: '100', compra_oc_facturada_tipo_dcto: '914#1' };
  assert.equal(ocYaLeida(oc, { raw_json: JSON.stringify(oc) }), true);
  assert.equal(ocYaLeida({ ...oc, compra_oc_total: '200' }, { raw_json: JSON.stringify(oc) }), false);
  assert.equal(ocYaLeida(oc, { raw_json: JSON.stringify({ ...oc, lectura_incompleta: 1 }) }), false);
  assert.equal(ocYaLeida(oc, undefined), false);
});
