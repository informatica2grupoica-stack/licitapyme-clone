// Saldo de las cuentas de IA: con las respuestas reales de cada proveedor (23-dic-2026).
// Correr con: npx tsx --test app/lib/__tests__/ia-saldos-proveedor.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saldoDeDeepSeek, saldoDeKimi } from '../ia-saldos-proveedor';

test('Kimi: saldo disponible en dólares, también en cero o negativo', () => {
  assert.equal(saldoDeKimi({ code: 0, data: { available_balance: 1.4550899, voucher_balance: 0, cash_balance: 1.4550899 }, status: true }), 1.4550899);
  assert.equal(saldoDeKimi({ data: { available_balance: 0 } }), 0);
});

test('DeepSeek: toma la fila en dólares aunque venga otra moneda antes', () => {
  assert.equal(saldoDeDeepSeek({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.00' }, { currency: 'USD', total_balance: '3.88' }] }), 3.88);
});

test('una respuesta rara queda sin número, nunca en cero', () => {
  for (const j of [null, {}, { data: { available_balance: null } }, { data: { available_balance: '' } }]) assert.equal(saldoDeKimi(j), null);
  for (const j of [null, {}, { balance_infos: 'x' }, { balance_infos: [{ currency: 'CNY', total_balance: '5' }] }]) assert.equal(saldoDeDeepSeek(j), null);
});
