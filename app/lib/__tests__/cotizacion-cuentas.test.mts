// Leer una cotización con código y comprobarla con sus propias sumas (23-dic-2026). Datos inventados con las formas vistas en cotizaciones reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leerTablaCotizacion, cuentasDe } from '../cotizacion-cuentas';
import { aplicarTabla, armarDesdeRotulos, corregirAMano, cuentasDeLaLectura, sirveSoloConRotulos } from '../auditor-lector-tabla';
import { normalizarProductos } from '../auditor-opciones-core';
import { descuentoGlobalDe } from '../auditor-complementos-core';
import type { SalidaLector } from '../auditor-lector';

const filas = (t: string) => leerTablaCotizacion(t).filas.map(f => [f.cantidad, f.precio, f.total]);
const SIMPLE = `COTIZACIÓN 100
Código | Descripción | Cant. | P. Unit. | Total
AB-101 | MESA PLEGABLE ACME M20 | 3 | $ 20.000 | $ 60.000
AB-202 | SILLA APILABLE ACME S7 | 10 | $ 9.990 | $ 99.900
Neto | $ 159.900
IVA 19% | $ 30.381
Total | $ 190.281`;
const CON_DCTO = `Código | Descripción | Cantidad | Precio | % Desc | Total
AB-101 | MESA PLEGABLE ACME M20 | 4 | 100.000 | 15 | 340.000
AB-202 | SILLA APILABLE ACME S7 | 10 | 10.000 | 15 | 85.000
NETO | 425.000
IVA | 80.750
TOTAL | 505.750`;

test('lee las filas y las acepta solo si suman el neto', () => {
  const t = leerTablaCotizacion(SIMPLE);
  assert.equal(t.probada, true); assert.equal(t.precios, 'neto'); assert.equal(t.neto, 159900);
  assert.deepEqual(filas(SIMPLE), [[3, 20000, 60000], [10, 9990, 99900]]);
  assert.equal(leerTablaCotizacion(SIMPLE.replace('$ 99.900', '$ 99.900\nAB-303 | BANCO | 2 | $ 5.000 | $ 10.000')).probada, false, 'una fila de más no calza: no se adivina');
});
test('si la tabla suma el neto, los precios son netos aunque el texto diga «incluyen IVA»', () => {
  assert.equal(leerTablaCotizacion(SIMPLE + '\nValores incluyen IVA').precios, 'neto');
  assert.equal(leerTablaCotizacion('MESA ACME | 2 | 59.500 | 119.000\nNeto | 100.000\nIVA | 19.000\nTotal | 119.000').precios, 'incluido');
});
test('precio antes que la cantidad, miles con coma y números partidos por el PDF', () => {
  assert.deepEqual(filas('SKU | ITEM | VALOR UNITARIO | CANTIDAD | SUBTOTAL\nA1 | GASA ESTERIL ACME | $ 58,82 | 1 | $ 59\nA2 | PINZA RECTA ACME | $ 3.487,39 | 2 | $ 6.975\nNETO | $ 7.034\nIVA 19% | $ 1.336\nTOTAL | $ 8.370'), [[1, 58.82, 59], [2, 3487.39, 6975]]);
  assert.deepEqual(filas('Descripcion | Cantidad | Precio | Total\nBOMBA ACME 310 | 2 | 964 .955 | 1,929,9 10\nTOTAL NETO | 1,929,910\nIVA | 366,683\nTOTAL | 2,296,593'), [[2, 964955, 1929910]]);
});
test('descuento general, flete al pie, documento repetido y filas que restan', () => {
  const g = leerTablaCotizacion('LOCKER ACME | 2 | 50.000 | 100.000\nDescuento 10% | -10.000\nNeto | 90.000\nIVA | 17.100\nTotal | 107.100');
  assert.equal(g.probada, true); assert.equal(g.dctoGlobal, 10000);
  const f = leerTablaCotizacion('LOCKER ACME | 2 | 50.000 | 100.000\nDespacho a Talagante | $ 15.000\nNeto | 115.000\nIVA | 21.850\nTotal | 136.850');
  assert.equal(f.probada, true); assert.deepEqual(f.filas.map(x => x.cargo), [false, true]);
  assert.equal(leerTablaCotizacion(SIMPLE + '\n' + SIMPLE).filas.length, 2);
  assert.equal(leerTablaCotizacion('PARLANTE ACME X1 | 4 | $15.000 | $60.000\n- | - | 1 | -$6.000 | -$6.000\nTotal Neto | $54.000\nIVA | $10.260\nTotal | $64.260').dctoGlobal, 6000);
});
test('dos secciones con su propio neto: no se pierde ninguna', () => {
  const t = leerTablaCotizacion('1 | TUBO ACME 63 | 10 | 5.000 | 50.000\nNeto | 50.000\nIVA | 9.500\nTotal | 59.500\n1 | LLAVE ACME 1/2 | 4 | 2.500 | 10.000\nNeto | 10.000\nIVA | 1.900\nTotal | 11.900');
  assert.equal(t.probada, true); assert.equal(t.filas.length, 2); assert.equal(t.neto, 60000);
});
test('la letra chica después del neto no es una fila', () => {
  assert.equal(leerTablaCotizacion(SIMPLE + '\n2. Garantía de 1 año o 500 hrs (equipo mayor: 1.000 hrs, 2 x 500 = 1.000).').filas.length, 2);
});

const ia = (productos: SalidaLector['productos']): SalidaLector => ({ productos });
const prod = (tipo: string, valor: string, cant: number, modelo = '') => ({ producto: { tipo, marca: 'ACME', modelo }, comercial: { precios: [{ valor, condicion: 'actual' }], iva: 'incluido' as const, iva_texto_literal: 'IVA incluido', condiciones_generales: [{ texto: `cantidad cotizada: ${cant}` }] } });

test('una lectura de la IA con precio de lista queda con el precio que cobra el documento, y el descuento no se ofrece otra vez', () => {
  const s = ia([prod('Mesa plegable', '100.000', 4, 'M20'), prod('Silla apilable', '10.000', 10, 'S7')]);
  const antes = cuentasDeLaLectura(normalizarProductos(s, CON_DCTO).map(p => ({ precio: p.precio, cantidad: p.cantidadCotizada, cargo: p.esCargo })), CON_DCTO);
  assert.equal(antes.estado, 'no_calzan'); assert.equal(antes.corregible, true);
  const { salida, origen } = aplicarTabla(s, leerTablaCotizacion(CON_DCTO));
  const ps = normalizarProductos(salida, CON_DCTO);
  assert.deepEqual(ps.map(p => [p.precio, p.cantidadCotizada, p.iva, p.modelo]), [[85000, 4, 'neto', 'M20'], [8500, 10, 'neto', 'S7']]);
  assert.deepEqual(origen, [0, 1]);
  assert.equal(descuentoGlobalDe({ salida, texto: CON_DCTO + '\nDescuento 15%' }), null);
});
test('las filas que la IA se saltó se agregan, y lo que ya estaba conserva su lugar', () => {
  const s = ia([prod('Silla apilable', '9.990', 1, 'S7')]);
  const { salida, origen } = aplicarTabla(s, leerTablaCotizacion(SIMPLE), true);
  assert.deepEqual(origen, [0, null]);
  assert.deepEqual(normalizarProductos(salida, SIMPLE).map(p => [p.precio, p.cantidadCotizada]), [[9990, 10], [20000, 3]]);
});

const t = leerTablaCotizacion(SIMPLE);
const R = [{ n: 1, tipo: 'MESA PLEGABLE', marca: 'ACME', modelo: 'M20', sku_proveedor: 'AB-101' }, { n: 2, tipo: 'SILLA APILABLE', marca: 'ACME', modelo: 'S7', sku_proveedor: 'AB-202' }];
test('la IA solo nombra: los números son los del código', () => {
  const r = armarDesdeRotulos(t, { proveedor: { rut: { valor: '1-9' } }, filas: R }, SIMPLE);
  assert.ok('salida' in r);
  assert.deepEqual(normalizarProductos(r.salida, SIMPLE).map(p => [p.marca, p.modelo, p.sku, p.precio, p.cantidadCotizada, p.iva]), [['ACME', 'M20', 'AB-101', 20000, 3, 'neto'], ['ACME', 'S7', 'AB-202', 9990, 10, 'neto']]);
});
test('una respuesta que no calza con el documento se descarta', () => {
  const mal = (x: object) => 'error' in armarDesdeRotulos(t, x, SIMPLE);
  assert.ok(mal({ filas: R.slice(1) }), 'falta una fila');
  assert.ok(mal({ filas: [{ ...R[1], n: 1 }, { ...R[0], n: 2 }] }), 'nombres corridos de fila');
  assert.ok(mal({ filas: [{ n: 1, tipo: 'Refrigerador industrial' }, R[1]] }), 'nombre que no está');
  assert.ok(mal({ filas: R, otros_productos: [{ comercial: { precios: [{ valor: '777.777' }] } }] }), 'precio inventado');
  const r = armarDesdeRotulos(t, { filas: [{ ...R[0], marca: 'Inventada' }, R[1]] }, SIMPLE);
  assert.ok('salida' in r && !r.salida.productos![0].producto!.marca, 'una marca que no está escrita se borra');
});
test('con otra moneda de por medio se hace la lectura completa', () => {
  assert.equal(sirveSoloConRotulos(t, SIMPLE), true);
  assert.equal(sirveSoloConRotulos(t, SIMPLE + '\nPrecios en US$'), false);
});

test('sin total no se da por comprobada, y la corrección a mano manda', () => {
  assert.equal(cuentasDe([{ precio: 5000, cantidad: 2 }], 'Mesa ACME $5.000').estado, 'sin_total');
  const { salida, origen } = corregirAMano(ia([prod('Mesa', '1', 1)]), [{ origen: 0, tipo: 'Mesa', marca: 'ACME', modelo: 'M20', cantidad: 3, precio: 20000 }, { origen: null, tipo: 'Silla', marca: '', modelo: 'S7', cantidad: 10, precio: 9990 }], 'neto', 'Prueba');
  assert.deepEqual(origen, [0, null]);
  const ps = normalizarProductos(salida, SIMPLE);
  assert.deepEqual(ps.map(p => [p.precio, p.cantidadCotizada, p.iva]), [[20000, 3, 'neto'], [9990, 10, 'neto']]);
  assert.equal(cuentasDeLaLectura(ps.map(p => ({ precio: p.precio, cantidad: p.cantidadCotizada, cargo: p.esCargo })), SIMPLE).estado, 'calzan');
  assert.throws(() => corregirAMano(ia([]), [{ origen: null, tipo: 'Mesa', marca: '', modelo: '', cantidad: 0, precio: 1 }], null, 'Prueba'), /cantidad/);
});
