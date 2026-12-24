import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import Anthropic from '@anthropic-ai/sdk';
import { armarMensajes, claudeEncendido, claudeORespaldo, costoClaude, costoHaiku, hojaSirveParaClaude, leerConClaude, lectorClaudeActivo, MODELO_COMPARADOR_CLAUDE, tipoParaClaude } from '../lector-claude';
import { motivoLegible } from '../comparador-respaldo-core';
import { textoErrorIA } from '../ia-mensaje';
import { esMensajeSinSaldo, marcarSinSaldo } from '../ia-saldo';

test('encendido por defecto si hay llave; se apaga con LECTOR_DOCUMENTOS=kimi', () => {
  const antes = { l: process.env.LECTOR_DOCUMENTOS, k: process.env.ANTHROPIC_API_KEY };
  delete process.env.LECTOR_DOCUMENTOS; process.env.ANTHROPIC_API_KEY = 'x';
  assert.equal(lectorClaudeActivo(), true);
  process.env.LECTOR_DOCUMENTOS = 'kimi'; assert.equal(lectorClaudeActivo(), false);
  process.env.LECTOR_DOCUMENTOS = 'claude'; assert.equal(lectorClaudeActivo(), true);
  delete process.env.ANTHROPIC_API_KEY; assert.equal(lectorClaudeActivo(), false);
  if (antes.l === undefined) delete process.env.LECTOR_DOCUMENTOS; else process.env.LECTOR_DOCUMENTOS = antes.l;
  if (antes.k !== undefined) process.env.ANTHROPIC_API_KEY = antes.k;
});

test('el documento va en el primer turno de la persona y las instrucciones aparte', () => {
  const doc = { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: 'AA' } };
  const r = armarMensajes([{ role: 'system', content: 'reglas' }, { role: 'user', content: 'lee' }, { role: 'assistant', content: '{}' }, { role: 'user', content: 'sigue' }], doc);
  assert.equal(r.system, 'reglas');
  assert.deepEqual(r.messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.deepEqual(r.messages[0].content, [doc, { type: 'text', text: 'lee' }]);
  assert.equal(r.messages[2].content, 'sigue');
});

test('tipo por contenido y costo con el recargo sobre 100.000 tokens', () => {
  assert.equal(tipoParaClaude(Buffer.from('%PDF-1.7')), 'application/pdf');
  assert.equal(tipoParaClaude(Buffer.from('PK\x03\x04')), null);
  assert.ok(Math.abs(costoHaiku(100_000, 10_000) - 0.015) < 1e-9);
  assert.ok(Math.abs(costoHaiku(200_000, 10_000) - 0.125) < 1e-9);
});

test('imágenes: solo los formatos y el peso que acepta la API', () => {
  assert.equal(hojaSirveParaClaude(Buffer.from('\x89PNG\r\n', 'latin1')), true);
  assert.equal(hojaSirveParaClaude(Buffer.from('BM')), false);
  assert.equal(hojaSirveParaClaude(Buffer.concat([Buffer.from('\xFF\xD8', 'latin1'), Buffer.alloc(8_000_000)])), false);
});

test('la comparación va a Sonnet con su esfuerzo y se cobra a su precio', async () => {
  let pedido: any;
  const falso = { messages: { stream: (p: any) => { pedido = p; return { finalMessage: async () => ({ usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"lineas":[]}' }] }) }; } } };
  const r = await leerConClaude([{ role: 'system', content: 'reglas' }, { role: 'user', content: 'compara' }], { modelo: MODELO_COMPARADOR_CLAUDE, esfuerzo: 'medium' }, falso as unknown as Anthropic);
  assert.equal(r.choices[0].message.content, '{"lineas":[]}');
  assert.equal(pedido.model, 'claude-sonnet-5-6');
  assert.deepEqual(pedido.output_config, { effort: 'medium' });
  assert.equal('temperature' in pedido, false);
  assert.ok(Math.abs(costoClaude(MODELO_COMPARADOR_CLAUDE, 20_000, 5_000) - 0.09) < 1e-9);
  assert.equal(costoClaude('claude-haiku-5-5', 1000, 1000), costoHaiku(1000, 1000));
});

test('si Claude no contesta, el tope corta la llamada con sus reintentos y el motivo se entiende', async () => {
  const mudo = createServer(() => { /* nunca responde */ });
  await new Promise<void>(ok => mudo.listen(0, '127.0.0.1', ok));
  const cliente = new Anthropic({ apiKey: 'x', maxRetries: 5, baseURL: `http://127.0.0.1:${(mudo.address() as AddressInfo).port}` });
  const t0 = Date.now();
  try {
    await assert.rejects(leerConClaude([{ role: 'user', content: 'compara' }], { modelo: MODELO_COMPARADOR_CLAUDE, topeMs: 300 }, cliente), e => { assert.equal(motivoLegible(e), 'no respondió a tiempo'); return true; });
    assert.ok(Date.now() - t0 < 5_000);
  } finally { mudo.closeAllConnections(); mudo.close(); }
});

test('sin saldo en Claude y en Kimi, la persona lee que falta saldo', () => {
  assert.equal(motivoLegible(new Error('400 Your credit balance is too low to access the Anthropic API.')), 'la cuenta no tiene saldo');
  assert.equal(textoErrorIA('No se pudo completar la comparación técnica: Claude: la cuenta no tiene saldo. Kimi: la cuenta no tiene saldo.'),
    'No se pudo comparar el ítem. La IA no tiene saldo disponible. Avísale a un administrador.');
});

// Va al final: deja a Claude marcado sin saldo en este proceso.
test('si Claude falla sigue el respaldo, y sin saldo ni siquiera se intenta', async () => {
  process.env.ANTHROPIC_API_KEY ||= 'x'; delete process.env.LECTOR_DOCUMENTOS;
  assert.equal(await claudeORespaldo(async () => 'claude', async () => 'kimi', 'prueba'), 'claude');
  assert.equal(await claudeORespaldo(async () => { throw new Error('529'); }, async () => 'kimi', 'prueba'), 'kimi');
  assert.equal(esMensajeSinSaldo('Your credit balance is too low to access the Anthropic API.'), true);
  marcarSinSaldo('claude');
  assert.equal(lectorClaudeActivo(), false);
  assert.equal(claudeEncendido(), true);   // el comparador igual lo nombra: avisa que Claude no tiene saldo
  let intentos = 0;
  assert.equal(await claudeORespaldo(async () => { intentos++; return 'claude'; }, async () => 'kimi', 'prueba'), 'kimi');
  assert.equal(intentos, 0);
});
