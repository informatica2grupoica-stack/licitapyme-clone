import { test } from 'node:test';
import assert from 'node:assert/strict';
const m: any = await import('../compras-oc-revision-core');
const { idsPorDefecto, repiteOcDeObuma, frenosOc, formaPagoPorNombre } = m.default ?? m;

const it = (productoId: number, extra: object = {}) => ({ productoId, descripcion: `P${productoId}`, obumaProductoId: '1', obumaCodigoComercial: '60001', aprobado: true, estadoLinea: 'APROBADA', ...extra });
const datos = { formaPagoId: '1', fechaEntrega: '2026-12-20', metodoDespacho: 'Sin despacho', incluirFlete: false, flete: null, internacional: false, monedaId: '', tipoCambio: 0, confirmaDuplicado: false };
const ctx = { proyectoOk: true, compuertasOk: false, deCotizacion: true, motivoCotizacion: null, proveedor: 'existe' };

test('sin las dos compuertas solo entra por cotización lo aprobado', () => {
  const p = { items: [it(1), it(2, { estadoLinea: 'SIN_DECIDIR', aprobado: false }), it(3, { estadoLinea: 'RECHAZADA' })] };
  assert.deepEqual(idsPorDefecto(p, { compuertasOk: false, deCotizacion: true }), [1]);
  assert.deepEqual(idsPorDefecto(p, { compuertasOk: false, deCotizacion: false }), []);
});

test('con una OC parcial en Obuma solo entra lo que le falta y no cuenta como repetida', () => {
  const p = { ocRealObuma: {}, items: [it(1, { enOcObuma: true }), it(2, { enOcObuma: false })] };
  assert.deepEqual(idsPorDefecto(p, { compuertasOk: true, deCotizacion: false }), [2]);
  assert.equal(repiteOcDeObuma(p, [2]), false);
  assert.equal(repiteOcDeObuma(p, [1, 2]), true);
});

test('una orden completa no tiene frenos', () => {
  assert.deepEqual(frenosOc({ items: [it(1)] }, [1], datos, ctx), []);
});

test('frena sin SKU, sin proveedor, sin datos y con posible repetida sin revisar', () => {
  const p = { posibleDuplicadoObuma: {}, items: [it(1, { obumaProductoId: null, obumaCodigoComercial: null })] };
  const f = frenosOc(p, [1], { ...datos, formaPagoId: '', fechaEntrega: '' }, { ...ctx, proveedor: 'sin_rut', proyectoOk: false });
  assert.deepEqual(f, ['Falta vincular el proyecto de Obuma', 'Falta el SKU de 1 producto', 'Falta el RUT del proveedor', 'Falta la forma de pago', 'Falta la fecha de entrega', 'Revisa la posible orden repetida']);
});

test('la forma de pago se reconoce por nombre', () => {
  assert.equal(formaPagoPorNombre([{ id: '7', nombre: 'Transferencias BES' }], 'TRANSFERENCIAS BES'), '7');
  assert.equal(formaPagoPorNombre([{ id: '7', nombre: 'EFECTIVO' }], '2824'), '');
});
