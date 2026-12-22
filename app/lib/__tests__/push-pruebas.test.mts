// Las pruebas y la base local no mandan avisos a teléfonos reales (21-dic-2026: llegaron cientos de «Ticket nuevo… de Tope»).
// Ni la base ni Expo se tocan: pool.query y fetch son falsos.
import './_bd-local.mts';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import poolMod from '../db';
import { enviarPushAUsuario } from '../push';
const pool: any = (poolMod as any).query ? poolMod : (poolMod as any).default;

const antes = { ctx: process.env.NODE_TEST_CONTEXT, bd: process.env.DB_NAME, fetch: globalThis.fetch };
let envios = 0;
pool.query = async () => [[{ token: 'ExponentPushToken[falso]' }]];
globalThis.fetch = (async () => { envios++; return new Response(JSON.stringify({ data: [{ status: 'ok' }] })); }) as any;
const mandar = async (ctx: string | undefined, bd: string) => {
  envios = 0;
  if (ctx) process.env.NODE_TEST_CONTEXT = ctx; else delete process.env.NODE_TEST_CONTEXT;
  process.env.DB_NAME = bd;
  await enviarPushAUsuario(1, { titulo: 't', cuerpo: 'c' });
  return envios;
};
after(async () => {
  if (antes.ctx) process.env.NODE_TEST_CONTEXT = antes.ctx;
  process.env.DB_NAME = antes.bd; globalThis.fetch = antes.fetch;
  await pool.end();
});

test('dentro de una prueba no sale ningún aviso, sea cual sea la base', async () => assert.equal(await mandar('child-v8', 'otra_base'), 0));
test('con la base local tampoco, aunque no sea una prueba', async () => assert.equal(await mandar(undefined, 'licitank_dev'), 0));
test('en producción el aviso sí sale', async () => assert.equal(await mandar(undefined, 'otra_base'), 1));
