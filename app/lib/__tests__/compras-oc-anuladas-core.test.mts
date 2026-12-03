import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productosSoloEnOcAnuladas } from '../compras-oc-anuladas-core';

const p = (productoId: number, obumaCodigoComercial: string | null) => ({ productoId, obumaProductoId: null, obumaCodigoComercial });
const oc = (compraOcId: string, estado: string | null, ...cods: string[]) => ({ compraOcId, estado, items: cods.map(codigoComercial => ({ codigoComercial })) });

test('296: OC hechas en Obuma y anuladas devuelven a «Pendiente» lo que no está en otra vigente', () => {
  // 265 comparte SKU con la careta (263), que va en la 4136 emitida desde Licitank: esa no lo protege.
  const r = productosSoloEnOcAnuladas([p(252, '6026767204'), p(265, '6026767216')],
    [oc('284736', 'ANULADA', '6026767204', '6026767216'), oc('284796', 'SOLICITADA', '6026767216')], new Set(['284796']));
  assert.deepEqual([...r], [252, 265]);
});

test('con otra OC vigente hecha en Obuma, sin SKU o con SKU genérico no se toca', () => {
  const r = productosSoloEnOcAnuladas([p(1, '6026767204'), p(2, null), p(3, '100'), p(4, '6026767999')],
    [oc('1', 'ANULADA', '6026767204', '100'), oc('2', 'FACTURADA', '6026767204')], new Set());
  assert.equal(r.size, 0);
});
