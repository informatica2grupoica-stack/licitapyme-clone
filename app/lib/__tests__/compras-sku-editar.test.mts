// Editar y eliminar un SKU ya creado (sin red ni base: fetch simulado).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoDeCompartido, hayFecha, motivoParaNoDesactivar, ordenLlevaProducto } from '@/app/lib/compras-sku-editar-core';

process.env.OBUMA_API_TOKEN ||= 'token-de-prueba';
delete process.env.OBUMA_SIMULAR; delete process.env.OBUMA_MODO; delete process.env.DB_HOST;
const { actualizarProductoObuma, buscarProductosObumaPorNombre, proximoCorrelativo } = await import('@/app/lib/obuma');

const libre = { otros: [], creadoEnLicitank: true, ocsAjenas: [], conMovimiento: false };

test('solo se desactiva en Obuma lo que creó Licitank y nadie más usa', () => {
  assert.equal(motivoParaNoDesactivar(libre), null);
  assert.match(motivoParaNoDesactivar({ ...libre, otros: [{ licitacion: '1-2-LE26' }, { licitacion: '1-2-LE26' }] })!, /lo usa 1-2-LE26$/);
  assert.match(motivoParaNoDesactivar({ ...libre, ocsAjenas: ['4169'] })!, /4169/);
  assert.match(motivoParaNoDesactivar({ ...libre, creadoEnLicitank: false })!, /ya existía/);
  assert.match(motivoParaNoDesactivar({ ...libre, conMovimiento: true })!, /compras o ventas/);
});

test('editar pide confirmar solo si el producto se comparte, no por haberse comprado', () => {
  assert.equal(avisoDeCompartido({ ...libre, conMovimiento: true }), null);
  assert.match(avisoDeCompartido({ ...libre, otros: [{ licitacion: null }] })!, /otro producto/);
});

test('la orden se reconoce por el id exacto y, sin id, por el código', () => {
  const orden = JSON.stringify([{ producto_id: '11293', codigo_comercial: 'A1' }, { producto_id: '0', codigo_comercial: 'B2' }]);
  assert.equal(ordenLlevaProducto(orden, '1129', 'X'), false);
  assert.equal(ordenLlevaProducto(orden, '11293', null), true);
  assert.equal(ordenLlevaProducto(orden, '9', 'B2'), true);
  assert.equal(ordenLlevaProducto(orden, '9', 'A1'), false);
  assert.equal(ordenLlevaProducto('roto', '9', 'A1'), false);
  assert.deepEqual(['0000-00-00', '', null, '2026-11-03'].map(hayFecha), [false, false, false, true]);
});

const base = {
  producto_id: '11', producto_codigo_comercial: '6026427203', producto_nombre: 'CAMILLA', producto_descripcion: 'Con ruedas', producto_activo: '1', producto_categoria: '13255',
  producto_subcategoria: '26427', producto_costo_clp_neto: '1000', producto_costo_clp_neto_estandar: '1000', producto_precio_clp_neto: '2000', producto_precio_clp_iva: '380',
  producto_precio_clp_total: '2380', producto_exento_iva: '0', producto_para_compra: '1', producto_campoextra1: 'dato propio',
};
/** Como el Obuma real (comprobado el 22-dic-2026): un "0" o un vacío se ignoran; "00" queda como 0. */
const aplicar = (g: any, e: any) => { for (const [k, v] of Object.entries<string>(e)) if (v !== '0' && v !== '') g[k] = v === '00' ? '0' : v; };
/** Obuma de mentira: guarda lo que le mandan. `alGuardar` permite que falle o que altere otra cosa. */
function obuma(alGuardar: (guardado: any, enviado: any) => unknown = aplicar) {
  const guardado: any = { ...base }; const enviados: any[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    if (!String(url).includes('productos.update')) return new Response(JSON.stringify({ data: [guardado] }));
    enviados.push(JSON.parse(init.body));
    const r = alGuardar(guardado, enviados.at(-1));
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r ?? { result: { result: 0, result_detail: 'producto actualizado' } }));
  }) as typeof fetch;
  return { guardado, enviados };
}

test('al editar manda también lo que no cambia, sin tocarlo, y nunca el código', async () => {
  const o = obuma();
  const r = await actualizarProductoObuma('11', { nombre: "camilla 1' acero", precioVentaClpNeto: 3000 });
  assert.deepEqual(r.alterados, []);
  const e = o.enviados[0];
  assert.equal(e.producto_nombre, 'CAMILLA 1" ACERO');
  assert.deepEqual([e.producto_precio_clp_neto, e.producto_precio_clp_iva, e.producto_precio_clp_total], ['3000', '570', '3570']);
  assert.deepEqual([e.producto_id, e.producto_campoextra1, e.producto_costo_clp_neto, e.producto_descripcion], ['11', 'dato propio', '1000', 'Con ruedas']);
  assert.ok(!('producto_codigo_comercial' in e));
});

test('desactivar, desmarcar, dejar en $0 y borrar un texto sí quedan guardados aunque Obuma ignore los ceros y los vacíos', async () => {
  const o = obuma();
  await actualizarProductoObuma('11', { activo: false, paraCompra: false, costoClpNeto: 0, descripcion: '' });
  assert.deepEqual([o.guardado.producto_activo, o.guardado.producto_para_compra, o.guardado.producto_costo_clp_neto, o.guardado.producto_descripcion.trim()], ['0', '0', '0', '']);
});

test('avisa si Obuma cambió algo que no se pidió', async () => {
  obuma((g, e) => { aplicar(g, e); g.producto_campoextra1 = ''; });
  assert.deepEqual((await actualizarProductoObuma('11', { activo: false })).alterados, ['producto_campoextra1']);
});

test('si el cambio no quedó guardado es un error; si Obuma no responde pero quedó, vale', async () => {
  obuma(() => undefined);
  await assert.rejects(actualizarProductoObuma('11', { activo: false }), /no quedó guardado completo/);
  obuma(() => new TypeError('fetch failed'));
  await assert.rejects(actualizarProductoObuma('11', { activo: false }), /no respondió y el cambio no quedó/);
  obuma((g, e) => { aplicar(g, e); return new TypeError('fetch failed'); });
  assert.equal((await actualizarProductoObuma('11', { activo: false })).producto.producto_activo, '0');
  obuma(() => ({ success: false }));
  await assert.rejects(actualizarProductoObuma('11', { activo: false }), /rechazó el cambio/);
});

test('un producto desactivado no se ofrece como duplicado, pero su código sigue ocupado', async () => {
  const o = obuma(); o.guardado.producto_activo = '0';
  assert.deepEqual(await buscarProductosObumaPorNombre('camilla'), []);
  assert.equal(proximoCorrelativo([o.guardado], '26427').numero, 204);
});
