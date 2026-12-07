// QA 7-dic-2026: lo que evita SKU cruzados y órdenes de compra duplicadas en Obuma (sin red: fetch simulado).
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.OBUMA_API_TOKEN ||= 'token-de-prueba';
delete process.env.OBUMA_SIMULAR; delete process.env.OBUMA_MODO;
const { crearOrdenCompraObuma, crearProductoObuma, OcRepetidaError } = await import('@/app/lib/obuma');

const llamadas: string[] = [];
function obumaFalso(responder: (url: string) => unknown) {
  llamadas.length = 0;
  globalThis.fetch = (async (url: any) => { llamadas.push(String(url)); const r = responder(String(url)); if (r instanceof Error) throw r; return new Response(JSON.stringify(r)); }) as typeof fetch;
}
const oc = (extra: object = {}) => ({
  proveedorRut: '76.000.000-0', proveedorRazonSocial: 'PROVEEDOR SPA', fecha: '2026-12-07', formaPagoId: '1', referencia: '3489-29-LP26',
  items: [{ nombre: 'balanza', cantidad: 1, precioUnitarioNeto: 1000 }], ...extra,
}) as Parameters<typeof crearOrdenCompraObuma>[0];
const igualEnObuma = { compra_oc_id: '900', compra_oc_folio: '4200', compra_oc_referencia: '3489-29-LP26', compra_oc_total: '1190', rel_proveedor_id: '55', compra_oc_estado: 'Emitida' };
const revisar = (registradas: string[] = []) => ({ revisarRepetida: { proveedorObumaId: '55', ocsRegistradas: new Set(registradas) } });

test('no emite si en Obuma ya hay una orden igual que Licitank no conoce', async () => {
  obumaFalso(() => ({ data: [igualEnObuma] }));
  await assert.rejects(crearOrdenCompraObuma(oc(revisar())), e => e instanceof OcRepetidaError && /4200/.test(e.message));
  assert.ok(!llamadas.some(u => u.includes('comprasOc.create')));
});

test('una orden igual ya registrada en Licitank, anulada o de otro proveedor no frena', async () => {
  for (const [previa, registradas] of [[igualEnObuma, ['900']], [{ ...igualEnObuma, compra_oc_estado: 'Anulada' }, []], [{ ...igualEnObuma, rel_proveedor_id: '56' }, []]] as const) {
    obumaFalso(url => url.includes('comprasOc.create') ? { result: { result: 0, result_detail: 'creada. compra_oc_id: 901' } }
      : url.includes('comprasOc.findById') ? { data: [{ compra_oc_id: '901', compra_oc_folio: '4201' }] } : { data: [previa] });
    assert.equal((await crearOrdenCompraObuma(oc(revisar([...registradas])))).compraOcId, '901');
  }
});

test('lee el ID del texto de respuesta y no pierde la orden si no se puede releer', async () => {
  obumaFalso(url => url.includes('comprasOc.create') ? { result: { result: 0, result_detail: 'orden creada. compra_oc_id:777' } } : new TypeError('corte'));
  const r = await crearOrdenCompraObuma(oc());
  assert.equal(r.compraOcId, '777');
  assert.equal(r.folio, null);
});

test('si Obuma no responde al emitir, avisa que puede haber quedado creada', async () => {
  obumaFalso(() => new TypeError('fetch failed'));
  await assert.rejects(crearOrdenCompraObuma(oc()), /puede haber quedado creada/);
});

const sku = { nombre: 'Camilla ginecológica', codigoComercial: '6026427203', subcategoriaId: '26427', costoClpNeto: 1000 };
const existe = (nombre: string) => obumaFalso(url => url.includes('productos.create') ? { result: { result: 0, result_detail: 'producto existe. producto_id:11' } }
  : { data: [{ producto_id: '11', producto_codigo_comercial: '6026427203', producto_nombre: nombre }] });

test('«producto existe» con otro nombre es un error, no un SKU creado', async () => {
  existe('BALANZA ADULTO');
  await assert.rejects(crearProductoObuma(sku), /ya es de «BALANZA ADULTO»/);
});

test('«producto existe» con el mismo nombre (reintento) se acepta', async () => {
  existe('CAMILLA GINECOLOGICA');
  assert.equal((await crearProductoObuma(sku)).productoId, '11');
});

test('si Obuma no responde al crear un SKU no se culpa al nombre', async () => {
  obumaFalso(() => new TypeError('fetch failed'));
  await assert.rejects(crearProductoObuma(sku), /puede haber quedado creado/);
  obumaFalso(() => ({ success: false }));
  await assert.rejects(crearProductoObuma(sku), /rechazó crear el producto/);
});
