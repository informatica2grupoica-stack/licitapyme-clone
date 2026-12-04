import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atenderMcp, AvisoMcp, type Herramienta } from '../mcp-protocolo';

const herramientas: Herramienta[] = [
  { name: 'eco', title: 'Eco', description: 'd', inputSchema: { type: 'object', properties: {} }, ejecutar: async a => String(a.t) },
  { name: 'falla', title: 'Falla', description: 'd', inputSchema: { type: 'object', properties: {} }, ejecutar: async () => { throw new AvisoMcp('Falta la empresa.'); } },
];

interface Respuesta {
  result: { protocolVersion?: string; tools?: { name: string }[]; content: { text: string }[]; isError?: boolean };
  error: { code: number };
}
const pedir = async (method: string, params?: object) =>
  (await atenderMcp({ jsonrpc: '2.0', id: 1, method, params }, herramientas, 'instrucciones')) as unknown as Respuesta;

test('MCP: inicia, lista y llama herramientas', async () => {
  assert.equal((await pedir('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.equal((await pedir('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  const lista = (await pedir('tools/list')).result.tools!;
  assert.deepEqual(lista.map(t => t.name), ['eco', 'falla']);
  assert.equal('ejecutar' in lista[0], false);
  assert.equal((await pedir('tools/call', { name: 'eco', arguments: { t: 'hola' } })).result.content[0].text, 'hola');
});

test('MCP: errores y notificaciones', async () => {
  const f = (await pedir('tools/call', { name: 'falla' })).result;
  assert.equal(f.isError, true);
  assert.equal(f.content[0].text, 'Falta la empresa.');
  assert.equal((await pedir('tools/call', { name: 'nada' })).error.code, -32602);
  assert.equal((await pedir('resources/list')).error.code, -32601);
  assert.equal(await atenderMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, herramientas, ''), null);
  assert.equal(((await atenderMcp(null, herramientas, '')) as unknown as Respuesta).error.code, -32600);
});
