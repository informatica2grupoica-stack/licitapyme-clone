// Lo que se resuelve solo: fichas por la cotización, ítems repetidos, mismo modelo y la lista «Por decidir» sin absurdos. Casos reales de Vicuña (1356 / 2041).
import test from 'node:test';
import assert from 'node:assert/strict';
import { codigosDeFicha, destinosPorCotizacion, lineaNombra, type OfertaCotizada } from '@/app/lib/fichas-por-cotizacion-core';
import { completarPareo, mismaMedida, mismoItem } from '@/app/lib/compras-pareo-completar-core';
import { detectarPorDecidir } from '@/app/lib/compras-por-decidir-core';
import { type CotizacionPareo } from '@/app/lib/compras-pareo-global-core';

const of = (productoId: number, pedido: string, linea: string, proveedor = 'Prov'): OfertaCotizada => ({ productoId, pedido, linea, proveedor });
const ids = (d: Array<{ productoId: number }>) => [...new Set(d.map(x => x.productoId))].sort();

test('ficha: el modelo de la cotización la lleva a TODOS los productos donde se cotizó', () => {
  const ofertas = [of(1, 'Geófono para detección de fugas.', 'Geófono PQWT-L30 detector'), of(2, 'Geófono detector de fugas interior/exterior', 'Geófono PQWT-L30 detector'), of(3, 'Pozómetro de 100 m', 'Pozómetro Y100')];
  assert.deepEqual(ids(destinosPorCotizacion({ marca: 'PQWT', modelo: 'PQWT-L30', nombre: 'Detector de fugas' }, ofertas)), [1, 2]);
});
test('ficha: con dos códigos manda la línea que nombra más («BB 080» también lo dice el medidor)', () => {
  const ofertas = [of(1, 'Medidor de caudal con brida, DN80.', 'MEDREM0BB075 MEDIDOR AGUA BB 080'), of(2, 'Válvula reductora de presión, DN80.', 'VALRED0BB080 VALVULA REDUCTORA DE PRESION BB 080')];
  assert.deepEqual(ids(destinosPorCotizacion({ marca: '', modelo: 'BB 080', sku: 'VALRED0BB080', nombre: 'Válvula reductora de presión BB 080' }, ofertas)), [2]);
});
test('ficha: una medida menor o sin candidato claro no se asigna', () => {
  assert.deepEqual(destinosPorCotizacion({ marca: 'X', modelo: 'TB6300', nombre: 'Tubería HDPE 63 mm' }, [of(1, 'Tubería HDPE de 90 mm', 'Tubería HDPE TB6300')]), []);
  assert.deepEqual(destinosPorCotizacion({ marca: '', modelo: '', nombre: 'Tubería HDPE lisa' }, [of(1, 'Tubería HDPE 63 mm', 'Tubería HDPE lisa 63 mm'), of(2, 'Tubería HDPE 90 mm', 'Tubería HDPE lisa 90 mm')]), []);
});
test('ficha: las medidas no son códigos y un código no calza dentro de otro', () => {
  assert.deepEqual(codigosDeFicha({ marca: '', modelo: 'TUBO PE100 75mm PN10', nombre: '' }), []);
  assert.equal(lineaNombra('Taladro GSB130', 'gsb13'), false);
  assert.equal(lineaNombra('Taladro GSB-13 RE', 'gsb13'), true);
});

test('mismaMedida: misma medida escrita distinto sí; otra medida no', () => {
  assert.equal(mismaMedida('Tubería HDPE de 63 mm', 'HDPE TUBERIA PE100 D63 pn10'), true);
  assert.equal(mismaMedida('Tubería HDPE de 75 mm', 'HDPE TUBERIA PE100 D63 pn10'), false);
  assert.equal(mismaMedida('Llave de paso de bronce de1/2".', 'LLAVE PASO SO SO 1/2'), true);
  assert.equal(mismaMedida('Llave de paso de bronce de3/4".', 'LLAVE PASO SO SO 1/2'), false);
  assert.equal(mismaMedida('Generador 6.000 W', 'Generador 6 kW'), true);
  assert.equal(mismaMedida('Esmeril de 4 1/2"', 'Esmeril 4-1/2'), true);
  assert.equal(mismaMedida('Rotomartillo. Solo entrega', 'Rotomartillo PT0402'), true);
});

const cot = (id: number, lineas: Array<[string, number, number]>): CotizacionPareo => ({ id, proveedor_nombre: `Prov ${id}`, moneda: 'CLP', tipo_cambio_usado: null, notas: null, descuento_pct: null, precio_total: null, flete_monto: null, archivo_nombre: null,
  descripcion_libre: lineas.map(([d, q, p]) => `${d} | ${q} | ${p} | ${q * p}`).join('\n') } as any);
const prod = (id: number, descripcion: string, subestado = 'COTIZANDO') => ({ id, descripcion, cantidad: 1, unidad: 'UN', subestado });
const lin = (cotizacionId: number, codigo: string, descripcion: string, precio: number): any => ({ codigo, cotizacionId, proveedor: 'Prov', descripcion, cantidad: 1, unidad: 'UN', precioNeto: precio, precioDoc: precio, totalNeto: precio, esFlete: false,
  linea: { descripcion, cantidad: 1, precioUnitario: precio, descuentoPct: null, total: precio } });
const base = (x: any) => ({ cotizacionesDeUnaPersona: new Set<number>(), cotizaciones: [cot(9, [])], ...x });

test('ítem repetido: toma el precio del otro, sin tocar lo que movió una persona, lo ya avanzado ni lo rechazado', () => {
  const productos = [prod(1, 'Rotomartillo. Solo entrega'), prod(2, 'Rotomartillo.Solo entrega'), prod(3, 'Sierra sable. Solo entrega')];
  const e = base({ productos, lineas: [], items: [{ cotizacionId: 9, productoId: 1, precioBase: 47101 }] });
  assert.equal(mismoItem(productos[0], productos[1]), true);
  assert.deepEqual(completarPareo(e).map(r => [r.productoId, r.precioBase, r.por]), [[2, 47101, 'REPETIDO']]);
  assert.deepEqual(completarPareo({ ...e, cotizacionesDeUnaPersona: new Set([9]) }), []);
  assert.deepEqual(completarPareo({ ...e, noSirve: new Set(['9:2']) }), []);
  assert.deepEqual(completarPareo({ ...e, productos: [productos[0], prod(2, 'Rotomartillo.Solo entrega', 'COMPRADO')] }), []);
});
test('ítem repetido con dos precios distintos en la misma cotización: no elige', () => {
  const productos = [1, 2, 3].map(i => prod(i, 'Geófono para detección de fugas'));
  assert.deepEqual(completarPareo(base({ productos, lineas: [], items: [{ cotizacionId: 9, productoId: 1, precioBase: 949900 }, { cotizacionId: 9, productoId: 2, precioBase: 1799900 }] })), []);
});
test('mismo modelo: una sola línea lo trae → se asigna; dos líneas u otra potencia → no', () => {
  const productos = [prod(1, 'Bomba sumergible F14-17 M, motor 4 HP, 220 V.')];
  const una = lin(9, 'L1', 'BOMBA POZO PROFUNDO SUBLINE F14-17 4 HP 220V', 887040);
  assert.deepEqual(completarPareo(base({ productos, lineas: [una], items: [] })).map(r => [r.productoId, r.precioBase, r.por]), [[1, 887040, 'MODELO']]);
  assert.deepEqual(completarPareo(base({ productos, lineas: [una, lin(9, 'L2', 'BOMBA F14-17 4 HP con tablero', 990000)], items: [] })), []);
  assert.deepEqual(completarPareo(base({ productos, lineas: [lin(9, 'L1', 'BOMBA POZO SUBLINE F14-17 2 HP 220V', 500000)], items: [] })), []);
});

test('Por decidir: no pregunta lo absurdo y junta los ítems iguales en una pregunta', () => {
  const casos = (productos: any[], l: any, itemsGuardados: any[] = []) => detectarPorDecidir({ productos, lineas: [l], itemsGuardados, decididas: new Set() });
  // un accesorio de $7.183 no es el medidor de $469.600
  assert.deepEqual(casos([prod(1, 'Medidor de cloro HACH DR300')], lin(9, 'L1', 'Medidor de cloro juego terminales', 7183), [{ cotizacionId: 8, productoId: 1, precioBase: 469600 }]), []);
  // la línea de 90 mm ya usada no se ofrece para la de 75 mm
  assert.deepEqual(casos([prod(1, 'Tubería HDPE de 90 mm PN10'), prod(2, 'Tubería HDPE de 75 mm PN10')], lin(9, 'L1', 'Tubería HDPE 90 mm PN10', 168), [{ cotizacionId: 9, productoId: 1, precioBase: 168 }]).filter(c => c.tipo === 'MISMA_LINEA'), []);
  const r = casos([prod(1, 'Martillo demoledor Makita HM0810T 900 W'), prod(2, 'Martillo demoledor Makita HM0810T, 900 W')], lin(9, 'L1', 'Martillo Demoledor Ronix 2806 950W', 99790));
  assert.equal(r.length, 1);
  assert.equal(r[0].iguales.length, 1);
});

test('varias cotizaciones por ítem: la alternativa validada y el mismo modelo de otro proveedor quedan guardados', () => {
  const productos = [prod(1, 'Geófono para detección de fugas')], cotizaciones = [cot(8, []), cot(9, [])];
  const l8 = lin(8, 'L1', 'Detector de fugas PQ128C', 1000000), l9 = lin(9, 'L2', 'Leak detector PQ128C', 1100000), items = [{ cotizacionId: 8, productoId: 1, precioBase: 1000000 }];
  const ver = (x: any) => completarPareo(base({ productos, cotizaciones, lineas: [l8, l9], items, ...x })).map(r => [r.cotizacionId, r.precioBase, r.por]);
  assert.deepEqual(ver({}), [[9, 1100000, 'MISMA_OFERTA']]);
  assert.deepEqual(ver({ alternativas: [{ productoId: 1, linea: 'L2', cotizacionId: 9, precioUnitarioClp: 1100000, motivo: '' }] }), [[9, 1100000, 'OTRA_OPCION']]);
  assert.deepEqual(ver({ noSirve: new Set(['9:1']) }), []);
  assert.deepEqual(ver({ lineas: [l8, lin(9, 'L2', 'Funda para PQ128C', 20000)] }), []);
});

test('«PE100» es un material: dos tubos distintos no son «el mismo modelo»', () => {
  const productos = [prod(1, 'Manguera de 1/2", unidades de 100m')], cotizaciones = [cot(8, []), cot(9, [])];
  const l8 = lin(8, 'L1', 'Manguera planza PE100 rollo', 200), l9 = lin(9, 'L2', 'TUBO PE100 63mm', 300);
  assert.deepEqual(completarPareo(base({ productos, cotizaciones, lineas: [l8, l9], items: [{ cotizacionId: 8, productoId: 1, precioBase: 200 }] })), []);
});
