// Respaldo del comparador de fichas (puro): orden, motivo en palabras de persona y reparto del tiempo.
// Correr con: npx tsx --test app/lib/__tests__/comparador-respaldo.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compararConRespaldo, motivoLegible, TOPE_TOTAL_MS, type MotorRespaldo } from '../comparador-respaldo-core';

const MOTORES: MotorRespaldo[] = [
  { nombre: 'Kimi', modelo: 'k', topeMs: 180_000 }, { nombre: 'GLM-5.2', modelo: 'g', topeMs: 70_000 }, { nombre: 'DeepSeek', modelo: 'd', topeMs: 70_000 },
];

test('motivo: tiempo, saldo, clave y saturación', () => {
  assert.equal(motivoLegible(new Error('Request timed out.')), 'no respondió a tiempo');
  assert.equal(motivoLegible(new Error('429 Your account is suspended due to insufficient balance')), 'la cuenta no tiene saldo');
  assert.equal(motivoLegible(new Error('429 {"code":"1113"}')), 'la cuenta no tiene saldo');
  assert.equal(motivoLegible(new Error('402 Insufficient Balance')), 'la cuenta no tiene saldo');
  assert.equal(motivoLegible(new Error('401 Invalid API key')), 'la clave de la cuenta fue rechazada');
  assert.equal(motivoLegible(new Error('429 rate limit reached')), 'está saturado o llegó a su límite de llamadas');
});

test('si responde el primero no hay aviso', async () => {
  const r = await compararConRespaldo(MOTORES, async m => m.modelo);
  assert.equal(r.valor, 'k');
  assert.equal(r.aviso, null);
});

test('Kimi sin saldo → compara GLM y dice por qué', async () => {
  const r = await compararConRespaldo(MOTORES, async m => { if (m.nombre === 'Kimi') throw new Error('402 insufficient balance'); return m.modelo; });
  assert.equal(r.motor.modelo, 'g');
  assert.equal(r.aviso, 'Comparó GLM-5.2 (respaldo). Kimi: la cuenta no tiene saldo.');
});

test('los tres intentos caben antes de que el navegador corte', async () => {
  let reloj = 0; const topes: number[] = [];
  await assert.rejects(compararConRespaldo(MOTORES, async (_m, tope) => { topes.push(tope); reloj += tope; throw new Error('Request timed out.'); }, { ahora: () => reloj }),
    /Kimi: no respondió a tiempo\. GLM-5\.2: no respondió a tiempo\. DeepSeek: no respondió a tiempo\./);
  assert.deepEqual(topes, [180_000, 70_000, 35_000]);
  assert.ok(reloj <= TOPE_TOTAL_MS && TOPE_TOTAL_MS < 300_000);
});
