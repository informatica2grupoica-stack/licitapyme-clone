// Cotización con dólares y pesos (Hoffens, 622, 28-dic-2026): el flete no se pierde. Claude es un servidor local: no gasta saldo.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extraerDatosCotizacionDeDocumento } from '../compras-cotizacion-ocr';

let servidor: Server, respuesta = '';
const llaves = ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'LECTOR_DOCUMENTOS', 'ZAI_API_KEY'] as const;
const antes = Object.fromEntries(llaves.map(k => [k, process.env[k]]));

before(async () => {
  servidor = createServer((req, res) => {
    req.resume(); req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type: string, x: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
      ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: respuesta } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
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

const COTIZACION = `COTIZACIÓN
N°: COT-HOFFENS-1112
Fecha: 11 de diciembre de 2026
Empresa: Hoffens RUT: 96.548.020-K
1 TUBO PE100 90mm 850 US$ 3,3674 US$ 2.862,29
Neto US$ 2.862,29
1 TUBO PRESION 63 mm 20 $ 9.395 $ 187.900
Neto $ 187.900
Flete rampla $ 268.980`;
const DUDA = "Hoffens aparece en el campo 'Empresa' del encabezado; no se identifica como emisor con certeza, por lo que no se asigna como proveedor.";
const leer = (cambios: object) => {
  respuesta = JSON.stringify({
    proveedorNombre: null, proveedorRut: null, precioUnitario: 3.3674, precioTotal: 2862.29, cantidadPrincipal: 850, fleteMonto: 268980, moneda: 'USD', totalNetoDocumento: null,
    lineas: [{ descripcion: 'TUBO PE100 90mm', cantidad: 850, precioUnitario: 3.3674, total: 2862.29 }, { descripcion: 'TUBO PRESION 63 mm', cantidad: 20, precioUnitario: 9395, total: 187900 }],
    notasAdicionales: ['Validez: 15 días', DUDA, 'Servicio técnico garantizado por proveedor'], ...cambios,
  });
  return extraerDatosCotizacionDeDocumento('https://x.test/cot.txt', Buffer.from(COTIZACION), 'text/plain');
};

test('el flete en pesos se compara con el total en pesos, no con el de dólares', async () => {
  const r = (await leer({}))!;
  assert.equal(r.moneda, 'CLP'); assert.equal(r.precioTotal, 187900);
  assert.equal(r.fleteMonto, 268980);
});

test('un flete disparatado se sigue descartando', async () => {
  assert.equal((await leer({ fleteMonto: 50_000_000 }))!.fleteMonto, null);
});

test('la duda de la IA sobre el emisor no queda en notas si el proveedor quedó puesto; las demás notas siguen', async () => {
  const r = (await leer({}))!;
  assert.equal(r.proveedorNombre, 'Hoffens');
  assert.deepEqual(r.notasAdicionales, ['Validez: 15 días', 'Servicio técnico garantizado por proveedor']);
});
