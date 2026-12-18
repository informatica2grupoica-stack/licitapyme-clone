import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectarPorDecidir } from '../compras-por-decidir-core';
import { resolverCotizacion } from '../compras-cotizacion-resolver';
import { tablaDeLineas } from '../compras-cotizacion-lineas';

test('dos ítems casi iguales: cada uno toma el precio de la línea que se llama como él, aunque la IA repita uno', async () => {
  const linea = (descripcion: string, precioUnitario: number) => ({ descripcion, cantidad: 1, unidad: null, precioUnitario, total: precioUnitario });
  const lineas = [linea('Toldo vela (HDPE) 9x7 mts', 380000), linea('Toldo vela de 9 x 7 metros', 365000)];
  const R = await resolverCotizacion({
    productos: [{ id: 1, descripcion: 'Toldo vela (HDPE) 9x7 mts', cantidad: 1 }, { id: 2, descripcion: 'Toldo vela de 9 x 7 metros', cantidad: 1 }] as any,
    cotiz: { proveedor_nombre: 'Prueba', descripcion_libre: tablaDeLineas(lineas as any), moneda: 'CLP' } as any,
    sobreTotal: false, systemPrompt: '', preciosPrevios: {},
    llamarIA: async () => ({ content: JSON.stringify({ items: [1, 2].map(n => ({ producto: `P${n}`, cumple: 'CUMPLE', precioUnitarioAsignado: 365000, adicionales: [] })) }), finishReason: 'stop' }),
  });
  assert.deepEqual(R.finales.map(f => [f.producto.id, f.precioClp]).sort(), [[1, 380000], [2, 365000]]);
});

const correr = async (productos: Array<{ id: number; descripcion: string; cantidad: number }>, lineas: Array<[string, number, number]>) => resolverCotizacion({
  productos: productos as any,
  cotiz: { proveedor_nombre: 'Prueba', descripcion_libre: tablaDeLineas(lineas.map(([descripcion, cantidad, precioUnitario]) => ({ descripcion, cantidad, unidad: null, precioUnitario, total: precioUnitario * cantidad })) as any), moneda: 'CLP' } as any,
  sobreTotal: false, systemPrompt: '', preciosPrevios: {},
  llamarIA: async () => ({ content: JSON.stringify({ items: productos.map((_, n) => ({ producto: `P${n + 1}`, cumple: 'CUMPLE', precioUnitarioAsignado: lineas[0][2], adicionales: [] })) }), finishReason: 'stop' }),
});

test('una línea de 1 unidad no le pone precio a dos productos distintos: queda el de nombre idéntico y se pregunta por el otro', async () => {
  const R = await correr([{ id: 1, descripcion: 'Toldo vela (HDPE) 9x7 mts', cantidad: 1 }, { id: 2, descripcion: 'Toldo vela de 9 x 7 metros', cantidad: 1 }], [['Toldo vela de 9 x 7 metros', 1, 365000]]);
  assert.deepEqual(R.finales.map(f => f.producto.id), [2]);
  assert.deepEqual(R.compartidas, [1]);
  assert.match(R.desajustes.join(' '), /confírmalo en «Por decidir»/);
});

test('la misma cosa en dos renglones, o una línea que alcanza para ambos, sí comparte precio', async () => {
  const iguales = await correr([{ id: 1, descripcion: 'Silla plástica negra', cantidad: 2 }, { id: 2, descripcion: 'Silla plástica negra', cantidad: 3 }], [['Silla plástica negra', 1, 9000]]);
  assert.equal(iguales.finales.length, 2);
  const alcanza = await correr([{ id: 1, descripcion: 'Toldo vela (HDPE) 9x7 mts', cantidad: 1 }, { id: 2, descripcion: 'Toldo vela de 9 x 7 metros', cantidad: 1 }], [['Toldo vela de 9 x 7 metros', 2, 365000]]);
  assert.equal(alcanza.finales.length, 2);
});

const conIA = async (producto: { descripcion: string; cantidad: number }, lineas: Array<[string, number, number | null]>, item: Record<string, unknown>) => resolverCotizacion({
  productos: [{ id: 1, ...producto }] as any,
  cotiz: { proveedor_nombre: 'Prueba', descripcion_libre: tablaDeLineas(lineas.map(([descripcion, cantidad, precioUnitario]) => ({ descripcion, cantidad, unidad: null, precioUnitario, total: precioUnitario == null ? null : precioUnitario * cantidad })) as any), moneda: 'CLP' } as any,
  sobreTotal: false, systemPrompt: '', preciosPrevios: {},
  llamarIA: async () => ({ content: JSON.stringify({ items: [{ producto: 'P1', cumple: 'CUMPLE', adicionales: [], ...item }] }), finishReason: 'stop' }),
});

test('capacidad: entre un hervidor de 17 L y uno de 23 L, pidiendo 20, va el de 23', async () => {
  const R = await conIA({ descripcion: 'Termo hervidor de agua eléctrico 20LT', cantidad: 1 }, [['Hervidor de Agua 17 Lt.', 1, 43689], ['Hervidor de Agua 23 Lt.', 1, 58815]], { precioUnitarioAsignado: 43689 });
  assert.equal(R.finales[0].precioClp, 58815);
});

test('un equipo no queda en $0 con su único precio puesto como adicional', async () => {
  const R = await conIA({ descripcion: 'Generador eléctrico diesel 22 KVA', cantidad: 1 }, [['Grupo electrógeno GS 22 kVA', 1, null], ['Carro de arrastre para grupo electrógeno', 1, 3590000]],
    { precioUnitarioAsignado: null, adicionales: [{ concepto: 'Carro de arrastre para grupo electrógeno', cantidad: 1, precioUnitario: 3590000 }] });
  assert.deepEqual([R.finales[0].precioClp, R.finales[0].adic.length], [3590000, 0]);
});

test('por decidir: ofrece la línea ya usada en un ítem parecido y el rollo por metro, sin elegir solo', () => {
  const productos = [{ id: 1, descripcion: 'Toldo vela (HDPE) 9x7 mts', cantidad: 1, unidad: null, subestado: 'PENDIENTE' }, { id: 2, descripcion: 'Toldo vela de 9 x 7 metros', cantidad: 1, unidad: null, subestado: 'PENDIENTE' },
    { id: 3, descripcion: 'Rollo nylon negro 70mts', cantidad: 2, unidad: null, subestado: 'PENDIENTE' }];
  const linea = (codigo: string, descripcion: string, cantidad: number, precio: number) => ({ codigo, cotizacionId: 9, proveedor: 'P', descripcion, cantidad, unidad: 'UN', precioDoc: precio, precioNeto: precio, totalNeto: precio * cantidad, esFlete: false, linea: { descripcion, cantidad, precioUnitario: precio, total: precio * cantidad } });
  const casos = detectarPorDecidir({
    productos: productos as any, lineas: [linea('L1', 'Toldo vela de 9 x 7 metros', 1, 365000), linea('L2', 'FOLIO NEGRO', 152, 1400)] as any,
    itemsGuardados: [{ cotizacionId: 9, productoId: 2, precioBase: 365000 }, { cotizacionId: 9, productoId: 3, precioBase: 98000 }], decididas: new Set(),
  });
  assert.deepEqual(casos.map(c => [c.tipo, c.productoId, c.precioNeto]).sort(), [['MISMA_LINEA', 1, 365000], ['POR_METRO', 3, 106400]]);
});
