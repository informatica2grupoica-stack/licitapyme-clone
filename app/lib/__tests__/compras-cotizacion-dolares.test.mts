// Cotización que mezcla dólares y pesos (Hoffens 11-12) y precio por metro contra tira o rollo (Dicran 45003, Hoffens 39003). Casos reales de 727202-72-LP26.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marcarLineasEnDolares, lineasEnDolares, pasarTextoAPesos, detalleEnDolares, dolaresDelDetalle, dolaresPorConfirmar, notaFleteEnDolares, fleteEnDolares, notasSinMarcasDeDolares, MARCA_DOLARES_SIN_PASAR } from '../compras-cotizacion-dolares-core';
import { tablaDeLineas, lineasDesdeTabla, conversionPorCantidadExacta, type LineaCotizacion } from '../compras-cotizacion-lineas';
import { resolverCotizacion } from '../compras-cotizacion-resolver';
import { lineasDelNegocio, precioNetoClp, reparacionesDeUnidad, validarPareoGlobal, type CotizacionPareo } from '../compras-pareo-global-core';

const l = (descripcion: string, cantidad: number, precioUnitario: number, total: number): LineaCotizacion => ({ descripcion, cantidad, precioUnitario, total, unidad: null, descuentoPct: null });
// la lectura entrega el unitario redondeado a 2 decimales
const TUBO = l('TUBO PE100 90mm PN10 (ROLLO 50m) - Tubería HDPE de 90 mm, PN10, unidades de 50 m', 850, 3.37, 2862.29);
const LLAVE = l('LLAVE PASO SO-SO 1/2" LATÓN MANILLA AZUL PN16 - Llave de paso de bronce de 1/2"', 40, 1771, 70840);
const DOC = `1. Tuberías HDPE (valores en dólares, precio por metro)
850 Disponible US$ 3,3674 | US$ 2.862,29
2. PVC y llaves de paso (valores en pesos)
40 Disponible | $ 1.771 | $ 70.840
Flete (CLP) ‖ $ 268.980`;
const mixta = () => tablaDeLineas(marcarLineasEnDolares([TUBO, LLAVE], DOC).lineas) + DOC;

test('una cotización con líneas en US$ y en pesos marca solo las de dólares', () => {
  const r = marcarLineasEnDolares([TUBO, LLAVE], DOC);
  assert.equal(r.mixta, true);
  assert.deepEqual(r.lineas.map(x => x.moneda), ['USD', undefined]);
});

test('no pregunta si todo viene en pesos (aunque muestre el US$ al lado) ni si todo viene en dólares', () => {
  // Hoffens 649: «P. Unit. US$ | P. Unit. $ | Total $»
  const pesos = [l('Tubería 90 mm', 850, 3400.37, 2890312), LLAVE];
  assert.equal(marcarLineasEnDolares(pesos, 'Dólar del día: $1.009,79\nUS$ 3,367 | $ 3.400,37 | $ 2.890.312\n$ 1.771 | $ 70.840').mixta, false);
  assert.equal(marcarLineasEnDolares([TUBO], 'US$ 3,3674 | US$ 2.862,29').mixta, false);
});

test('mientras no se confirme, la línea en dólares no tiene precio en pesos para nadie', () => {
  const [tubo, llave] = lineasDesdeTabla(mixta());
  assert.deepEqual([tubo.precioUnitario, tubo.total, tubo.precioUsd, tubo.totalUsd], [null, null, 3.3674, 2862.29]);
  assert.equal(llave.precioUnitario, 1771);
  const c: CotizacionPareo = { id: 1, proveedor_nombre: 'X', moneda: 'CLP', tipo_cambio_usado: null, notas: null, descuento_pct: null, precio_total: null, flete_monto: null, descripcion_libre: mixta() };
  assert.deepEqual(lineasDelNegocio([c]).map(x => x.precioNeto), [1771]);
});

test('al confirmar se convierten solo los dólares, en la tabla y en el texto, y no se puede convertir dos veces', () => {
  const t = pasarTextoAPesos(mixta(), 1000);
  assert.deepEqual(lineasDesdeTabla(t).map(x => [x.precioUnitario, x.total]), [[3367.4, 2862290], [1771, 70840]]);
  assert.equal(lineasEnDolares(t).length, 0);
  assert.ok(!/US\$/.test(t));
  assert.ok(t.includes('$ 268.980'));
  assert.equal(pasarTextoAPesos(t, 1000), t);
});

test('el aviso del producto guarda el monto en dólares', () => {
  for (const n of [168.37, 0.3164, 1187.5, 12345.67]) assert.equal(dolaresDelDetalle(detalleEnDolares(n)), n);
  assert.equal(dolaresDelDetalle('Cumple y está 5 % bajo el costeo'), null);
});

test('homologar: el producto en dólares queda sin precio y con aviso (× metros del rollo); el que viene en pesos queda igual', async () => {
  const r = await resolverCotizacion({
    productos: [{ id: 10, descripcion: 'Tubería HDPE de 90 mm, PN10, unidades de 50 m', cantidad: 17, unidad: 'UN', montoUnitario: 148655 }, { id: 11, descripcion: 'Llave de paso de bronce de 1/2"', cantidad: 40, unidad: 'UN', montoUnitario: 148655 }] as any,
    cotiz: { proveedor_nombre: 'Hoffens', descripcion_libre: mixta(), moneda: 'CLP', tipo_cambio_usado: null, precio_unitario: 1771, precio_total: 70840, precio_unitario_clp: 1771, precio_unitario_bruto: null, descuento_pct: null, notas: null, flete_monto: null } as any,
    sobreTotal: false, systemPrompt: '',
    llamarIA: async () => ({ finishReason: 'stop', content: JSON.stringify({ items: [{ producto: 'P1', precioUnitarioAsignado: 3.3674, cumple: 'CUMPLE' }, { producto: 'P2', precioUnitarioAsignado: 1771, cumple: 'CUMPLE' }], faltantes: [] }) }),
  });
  const tubo = r.finales.find(f => f.producto.id === 10)!, llave = r.finales.find(f => f.producto.id === 11)!;
  assert.equal(tubo.precioClp, null);
  assert.equal(tubo.it.cumple, 'INFERIOR_NEGOCIABLE');
  assert.equal(dolaresDelDetalle(tubo.it.detalle), 168.37);
  assert.equal(llave.precioClp, 1771);
});

test('en dólares: la IA ya multiplicó por el rollo, o se pide por metro (100 para 100)', async () => {
  const doc = 'US$ 0,3164 | US$ 94,92\nUS$ 1,6498 | US$ 164,98\n$ 1.771 | $ 70.840';
  const texto = tablaDeLineas(marcarLineasEnDolares([l('TUBO PE100 20mm PN20 (ROLLO 100m) - Manguera de 1/2"', 300, 0.32, 94.92), l('TUBO PE100 63mm PN10 (ROLLO 100 M) - Tubería HDPE de 63 mm', 100, 1.65, 164.98), LLAVE], doc).lineas) + doc;
  const correr = async (item: object) => (await resolverCotizacion({
    productos: [{ id: 1, descripcion: 'Manguera de 1/2", unidades de 100m', cantidad: 3, montoUnitario: 148655 }, { id: 2, descripcion: 'Tubería HDPE de 63 mm, PE100, PN10 (R/100).', cantidad: 100, montoUnitario: 148655 }] as any,
    cotiz: { proveedor_nombre: 'Hoffens', descripcion_libre: texto, moneda: 'CLP', tipo_cambio_usado: null, precio_unitario: 1771, precio_total: 70840, precio_unitario_clp: 1771, precio_unitario_bruto: null, descuento_pct: null, notas: null, flete_monto: null } as any,
    sobreTotal: false, systemPrompt: '', llamarIA: async () => ({ finishReason: 'stop', content: JSON.stringify({ items: [item], faltantes: [] }) }),
  })).finales[0];
  const manguera = await correr({ producto: 'P1', precioUnitarioAsignado: 31.64, cumple: 'CUMPLE' });
  assert.deepEqual([manguera.precioClp, dolaresDelDetalle(manguera.it.detalle)], [null, 31.64]);
  const tubo = await correr({ producto: 'P2', precioUnitarioAsignado: null, cumple: 'CUMPLE', conversionUnidad: { unidadLinea: 'MT', precioLinea: 1.6498, cantidadPorUnidad: 100 } });
  assert.deepEqual([tubo.precioClp, dolaresDelDetalle(tubo.it.detalle)], [null, 1.6498]);
});

const MANGUERA = l('40027 - MANGUERA 1/2" POLIETILENO (ROLLO 100 m.)', 300, 228, 68400);
const P_MANGUERA = { id: 1363, descripcion: 'Manguera de 1/2", unidades de 100m', cantidad: 3, unidad: 'UN', montoUnitario: null };
test('rollo: 300 m para 3 rollos de 100 m es precio por metro aunque la línea diga «100 m.»', () => {
  assert.equal(conversionPorCantidadExacta(228, P_MANGUERA, [MANGUERA])?.cantidadPorUnidad, 100);
  const c: CotizacionPareo = { id: 663, proveedor_nombre: 'Hoffens', moneda: 'CLP', tipo_cambio_usado: null, notas: null, descuento_pct: null, precio_total: null, flete_monto: null, descripcion_libre: tablaDeLineas([MANGUERA]) };
  const r = validarPareoGlobal({ productos: [P_MANGUERA], lineas: lineasDelNegocio([c]), cotizaciones: [c], equivalencias: [] }, { asignaciones: [{ producto: 'P1', linea: 'L1', cantidad: 3, precioUnitario: 228, confianza: 'alta', motivo: '' }] });
  assert.equal(r.asignaciones[0]?.precioUnitarioClp, 22800);
});

test('si la cantidad no calza justo, o el número es un atributo y no un envase, no se multiplica', () => {
  assert.equal(conversionPorCantidadExacta(228, { ...P_MANGUERA, cantidad: 4 }, [MANGUERA]), null);
  assert.equal(conversionPorCantidadExacta(500, { descripcion: 'Pozómetro de 100 m con carrete', cantidad: 1 }, [l('Pozómetro', 100, 500, 50000)]), null);
  assert.equal(conversionPorCantidadExacta(1990, { descripcion: 'Tubería HDPE 63 mm (R/100)', cantidad: 100 }, [l('Tubería HDPE 63 mm', 400, 1990, 796000)]), null);
});

test('la reparación de unidad no deshace la tira de 6 m cuando otra línea trae justo 240 = 40 × 6', () => {
  const tira = l('HDPE TUBERIA PE100 D90 (VALOR X MT) TIRA 6MT', 240, 6928.6, 1662864);
  const rollo = { ...l('HDPE TUBERIA PE100 D90 ROLLO 50MT', 50, 6928.6, 346430), unidad: 'MT' };
  const cot = (ls: LineaCotizacion[]): CotizacionPareo => ({ id: 617, proveedor_nombre: 'Dicran', moneda: 'CLP', tipo_cambio_usado: null, notas: null, descuento_pct: null, precio_total: null, flete_monto: null, descripcion_libre: tablaDeLineas(ls) });
  const productos = [{ id: 1330, descripcion: 'Tubería HDPE PE100 de 90 mm, tiras de6m', cantidad: 40, unidad: 'UN' }];
  const itemsGuardados = [{ cotizacionId: 617, productoId: 1330, precioBase: 41571.6 }];
  assert.equal(reparacionesDeUnidad({ itemsGuardados, productos, lineas: lineasDelNegocio([cot([tira, rollo])]) }).length, 0);
  assert.equal(reparacionesDeUnidad({ itemsGuardados, productos, lineas: lineasDelNegocio([cot([rollo])]) }).length, 1);   // sin esa línea sigue reparando
});

test('entera en dólares: sin tipo de cambio está por confirmar; con tipo de cambio, en pesos o en euros no', () => {
  assert.equal(dolaresPorConfirmar({ moneda: 'USD', tipoCambioUsado: null }), true);
  assert.equal(dolaresPorConfirmar({ moneda: 'USD', tipoCambioUsado: 0 }), true);
  assert.equal(dolaresPorConfirmar({ moneda: 'USD', tipoCambioUsado: '1010.87' }), false);
  assert.equal(dolaresPorConfirmar({ moneda: 'CLP', tipoCambioUsado: null }), false);
  assert.equal(dolaresPorConfirmar({ moneda: 'EUR', tipoCambioUsado: null }), false);
});

test('entera en dólares sin responder: US$ 100 nunca se lee como $100', () => {
  const c = { id: 1, moneda: 'USD', tipo_cambio_usado: null } as unknown as CotizacionPareo;
  assert.equal(precioNetoClp(100, c), null);
  assert.equal(precioNetoClp(100, { ...c, tipo_cambio_usado: 1000 } as CotizacionPareo), 100000);
});

test('entera en dólares: el flete espera en las notas y las marcas se limpian al pasarla a pesos', () => {
  const notas = ['Entrega en Santiago', `${MARCA_DOLARES_SIN_PASAR} lo decidió Ana.`, notaFleteEnDolares(45.5)].join(' · ');
  assert.equal(fleteEnDolares(notas), 45.5);
  assert.equal(fleteEnDolares('Entrega en Santiago'), null);
  assert.equal(fleteEnDolares(null), null);
  assert.deepEqual(notasSinMarcasDeDolares(notas), ['Entrega en Santiago']);
});
