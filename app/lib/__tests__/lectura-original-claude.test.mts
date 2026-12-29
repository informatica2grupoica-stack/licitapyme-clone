// El archivo original llega entero a Claude cuando ningún otro lector sacó texto (28-dic-2026). Claude es un servidor local: no gasta saldo.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { transcribirArchivo, soloRotulosDePagina } from '../lectura-archivo';

let servidor: Server, respuesta = '', corte = 'end_turn';
const pedidos: Array<{ messages: Array<{ content: Array<{ type: string; source: { data: string } }> }> }> = [];
const llaves = ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'LECTOR_DOCUMENTOS', 'ZAI_API_KEY'] as const;
const antes = Object.fromEntries(llaves.map(k => [k, process.env[k]]));

before(async () => {
  servidor = createServer((req, res) => {
    let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
      pedidos.push(JSON.parse(b));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type: string, x: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
      ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: respuesta } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: corte, stop_sequence: null }, usage: { output_tokens: 5 } });
      ev('message_stop', {}); res.end();
    });
  });
  await new Promise<void>(ok => servidor.listen(0, '127.0.0.1', ok));
  process.env.ANTHROPIC_API_KEY = 'x';
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  delete process.env.LECTOR_DOCUMENTOS; delete process.env.ZAI_API_KEY;
});
after(() => {
  servidor.closeAllConnections(); servidor.close();
  for (const k of llaves) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
});

/** PDF sin texto (como un escaneado que el OCR no lee), con más hojas de las que se transcriben una a una. */
async function pdfSinTexto(paginas: number): Promise<Buffer> {
  const { PDFDocument } = await import('pdf-lib');
  const d = await PDFDocument.create();
  for (let i = 0; i < paginas; i++) d.addPage([100, 100]);
  return Buffer.from(await d.save());
}

test('escaneado largo que nadie leyó: Claude recibe el PDF original entero', async () => {
  pedidos.length = 0; corte = 'end_turn';
  respuesta = 'Ferretería Prueba | Martillo | 2 | $5.000 | $10.000\nNeto $10.000';
  const buffer = await pdfSinTexto(9);
  const r = await transcribirArchivo({ buffer, nombre: 'cot.pdf' }, { modulo: 'compras' });
  assert.equal(r.texto, respuesta); assert.equal(r.metodo, 'vision'); assert.equal(r.avisos, undefined);
  assert.equal(pedidos.length, 1);
  const doc = pedidos[0].messages[0].content[0];
  assert.equal(doc.type, 'document'); assert.equal(doc.source.data, buffer.toString('base64'));
});

test('si la transcripción se corta por larga, queda dicho que está incompleta', async () => {
  corte = 'max_tokens'; respuesta = 'Ferretería Prueba | Martillo | 2 | $5.000 | $10.000';
  const r = await transcribirArchivo({ buffer: await pdfSinTexto(9), nombre: 'cot.pdf' }, { modulo: 'auditor' });
  assert.match(r.avisos![0], /^Lectura incompleta:/);
});

test('más de 30 hojas no se manda; sin módulo que pague, tampoco', async () => {
  pedidos.length = 0; corte = 'end_turn';
  const { transcribirOriginalConClaude } = await import('../lectura-vision');
  assert.equal(await transcribirOriginalConClaude(await pdfSinTexto(31), 'compras'), null);
  assert.equal(await transcribirOriginalConClaude(Buffer.from('PK\x03\x04 un excel'), 'compras'), null);
  assert.equal(pedidos.length, 0);
});

test('un documento de verdad en blanco no se inventa', async () => {
  respuesta = 'SIN_TEXTO';
  const { transcribirOriginalConClaude } = await import('../lectura-vision');
  assert.equal(await transcribirOriginalConClaude(await pdfSinTexto(9), 'compras'), null);
});

test('los rótulos de página no cuentan como texto leído', () => {
  assert.equal(soloRotulosDePagina('[[PÁGINA 1]]\n[PÁGINA SIN TEXTO: leída con OCR local, no contiene texto legible]\n\n[[PÁGINA 2-4]]\n[OCR_NO_DISPONIBLE: caído — se repondrá]'), true);
  assert.equal(soloRotulosDePagina('[[PÁGINA 1]]\nMartillo carpintero | 2 | $5.000'), false);
});
