// Cotización en dólares u otra moneda (dueño, 24-dic-2026): no se convierte sola, se pregunta. Correr: npx tsx --test app/lib/__tests__/auditor-moneda.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarProductos, verificarOpcion, conPrecioLeido, precioDelDocumento } from '../auditor-opciones-core';
import { sugerenciasDeComplementos, sugerenciaDeOtraCotizacion } from '../auditor-complementos-core';
import { corregirAMano } from '../auditor-lector-tabla';
import { enMoneda } from '../moneda-texto';

const prod = (modelo: string, valor: string, moneda: string, extra: any = {}) => ({ producto: { tipo: 'Equipo', marca: 'X', modelo },
  comercial: { moneda, iva: 'neto', precios: [{ valor, condicion: 'actual' }, ...(extra.precios ?? [])], condiciones_generales: [{ texto: 'cantidad cotizada: 2' }] } });
const cot = (...productos: any[]): any => ({ documento: { tipo: 'cotizacion' }, productos });
const DOLAR = { USD: { valor: 950, fecha: '2026-12-24' } };

test('sin respuesta: el precio queda en dólares, a la vista, y ningún cálculo lo toma por pesos', () => {
  const [p] = normalizarProductos(cot(prod('A1', '36,5', 'USD')));
  assert.equal(p.precio, null);
  assert.deepEqual(p.otraMoneda, { moneda: 'USD', precio: 36.5 });
  assert.equal(p.conversion, undefined);
  assert.equal(conPrecioLeido(p), true);
  assert.equal(precioDelDocumento(p), 36.5);
  assert.equal(enMoneda('USD', 36.5), 'US$ 36,5');
});

test('sí: pasa a pesos con el valor guardado y conserva el precio del documento', () => {
  const [p] = normalizarProductos(cot(prod('A1', '36', 'USD')), '', false, DOLAR);
  assert.equal(p.precio, 34_200);
  assert.equal(p.moneda, 'CLP');
  assert.equal(p.otraMoneda, undefined);
  assert.equal(p.conversion?.tipoCambio, 950);
  assert.equal(precioDelDocumento(p), 36);
});

test('cotización mixta: lo que viene en pesos no cambia ni espera respuesta', () => {
  const [a, b] = normalizarProductos(cot(prod('A1', '36', 'USD'), prod('B2', '15.000', 'CLP')));
  assert.equal(a.precio, null);
  assert.equal(b.precio, 15_000);
  assert.equal(b.otraMoneda, undefined);
});

test('proforma de importación: sigue en dólares con su propia fórmula, no se pregunta', () => {
  const [p] = normalizarProductos({ ...cot(prod('A1', '2000', 'USD')), documento: { tipo: 'proforma_importacion' } });
  assert.equal(p.precio, 2000);
  assert.equal(p.moneda, 'USD');
  assert.equal(p.otraMoneda, undefined);
});

test('verificar: pendiente bloquea diciendo la moneda y el precio, sin costo neto', () => {
  const [p] = normalizarProductos(cot(prod('A1', '36', 'USD')));
  const linea: any = { id: 'f1', item: 1, lineaReal: 1, grupo: '', detalle: 'Equipo', unidad: 'Unidad', sku: '', cantidad: 2, valorConIva: 50_000, costoRealUnitario: null, links: [], esGastoExtra: false, ofertamos: true, costoEstimadoNeto: 42_000, costoRegistradoNeto: 42_000, precioVentaUnitario: 60_000 };
  const r = verificarOpcion({ linea, lineasProyecto: [linea], producto: p, documento: { formalidad: 'formal', fecha_emision: '2026-12-20', vigencia: '15 días', legibilidad: 'completa' }, proveedor: {}, opcion: { marca: null, modelo: null }, hoyISO: '2026-12-24' } as any);
  assert.equal(r.costoNetoUnitario, null);
  assert.deepEqual(r.bloqueos.map(b => b.codigo), ['V3']);
  assert.match(r.bloqueos[0].mensaje, /dólares \(US\$ 36\)/);
});

test('complementos: no se suma nada mientras esté en dólares; pasada a pesos, la instalación también va en pesos', () => {
  const salida = cot(prod('A1', '100', 'USD', { precios: [{ valor: '10', condicion: 'otro', detalle_condicion: 'instalación' }] }), prod('B2', '5', 'USD'));
  assert.deepEqual(sugerenciasDeComplementos({ salida, texto: '' }, 0), []);
  const x = sugerenciaDeOtraCotizacion({ salida, texto: '' } as any, 7, 1, 'neto', 1, 'Prov');
  assert.ok('error' in x && /dólares/.test(x.error));
  const inst = sugerenciasDeComplementos({ salida, texto: '', tiposCambio: DOLAR } as any, 0).find(s => s.clave.startsWith('i:'));
  assert.equal(inst?.porUnidad, 9_500);
  assert.equal(inst?.montoDoc, 19_000);   // 2 unidades cotizadas
});

test('corregir a mano: la fila agregada va en la moneda del documento', () => {
  const { salida } = corregirAMano(cot(prod('A1', '36', 'USD')), [
    { origen: 0, tipo: 'Equipo', marca: 'X', modelo: 'A1', cantidad: 2, precio: 40, cargo: false }, { origen: null, tipo: 'Base', marca: '', modelo: '', cantidad: 1, precio: 8, cargo: false }], 'neto', 'Ana');
  assert.deepEqual(normalizarProductos(salida).map(p => p.otraMoneda), [{ moneda: 'USD', precio: 40 }, { moneda: 'USD', precio: 8 }]);
});
