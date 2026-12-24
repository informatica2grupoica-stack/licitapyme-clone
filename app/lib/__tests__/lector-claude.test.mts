import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarMensajes, claudeORespaldo, costoHaiku, hojaSirveParaClaude, lectorClaudeActivo, tipoParaClaude } from '../lector-claude';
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

// Va al final: deja a Claude marcado sin saldo en este proceso.
test('si Claude falla sigue el respaldo, y sin saldo ni siquiera se intenta', async () => {
  process.env.ANTHROPIC_API_KEY ||= 'x'; delete process.env.LECTOR_DOCUMENTOS;
  assert.equal(await claudeORespaldo(async () => 'claude', async () => 'kimi', 'prueba'), 'claude');
  assert.equal(await claudeORespaldo(async () => { throw new Error('529'); }, async () => 'kimi', 'prueba'), 'kimi');
  assert.equal(esMensajeSinSaldo('Your credit balance is too low to access the Anthropic API.'), true);
  marcarSinSaldo('claude');
  assert.equal(lectorClaudeActivo(), false);
  let intentos = 0;
  assert.equal(await claudeORespaldo(async () => { intentos++; return 'claude'; }, async () => 'kimi', 'prueba'), 'kimi');
  assert.equal(intentos, 0);
});
