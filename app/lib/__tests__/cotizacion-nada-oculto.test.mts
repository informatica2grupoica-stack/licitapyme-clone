// Regla del dueño (24-dic-2026): de una cotización no se esconde ninguna línea ni ningún precio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explicarLineas, lineasPendientes } from '../../negocios/[id]/ListaCotizaciones';
import { tablaDeLineas, factoresPrecioDeCotizacion } from '../compras-cotizacion-lineas';

const linea = (descripcion: string, precioUnitario: number, cantidad = 1) => ({ descripcion, cantidad, unidad: null, precioUnitario, descuentoPct: null, total: cantidad * precioUnitario });
const cot = (lineas: ReturnType<typeof linea>[], items: Array<[number, number]>, mas = {}) => ({ moneda: 'CLP', descripcionLibre: tablaDeLineas(lineas), fleteMonto: null, notas: null, tipoCambioUsado: null, descuentoPct: null,
  items: items.map(([productoId, precioBase]) => ({ productoId, precioBase, precioUnitario: precioBase, adicionales: [] })), ...mas });

test('dos modelos para el mismo ítem en una cotización con descuento: el que no se usó sale sin asignar y dice de qué ítem es opción', () => {
  const c = cot([linea('SILLA PARVULO FORMALITA BLANCA', 20000), linea('SILLA ADULTO FORMALITA BLANCA', 33193)], [[1, 18400]], { descuentoPct: 8 });
  const p = [{ id: 1, descripcion: 'Silla párvulo formalita blanca', cantidad: 1 }];
  assert.deepEqual(lineasPendientes(c as any, p).map(l => l.precioUnitario), [33193]);
  const e = explicarLineas(c as any, p);
  assert.deepEqual(e.map(x => x.tipo), ['producto', 'sin']);
  assert.match(e[1].nota!, /otra opción para «Silla párvulo/);
});

test('en dólares también se ven las líneas sin usar', () => {
  const c = cot([linea('Electrofusión Connect160', 998.56), linea('Soldadora PT160', 5800)], [[1, 998560]], { moneda: 'USD', tipoCambioUsado: 1000 });
  assert.deepEqual(lineasPendientes(c as any, [{ id: 1, descripcion: 'Máquina de electrofusión' }], { todasLasMonedas: true }).map(l => l.precioUnitario), [5800]);
});

test('precio con IVA guardado en neto: la línea se reconoce, y si el precio guardado es otro se dice', () => {
  const notas = 'El documento informa precios con IVA incluido; se guardaron en neto (÷ 1,19).';
  assert.equal(factoresPrecioDeCotizacion({ moneda: 'CLP', notas }).length, 2);
  const p = [{ id: 1, descripcion: 'Codo de cobre', cantidad: 1 }];
  assert.equal(explicarLineas(cot([linea('Codo de cobre', 1190)], [[1, 1000]], { notas }) as any, p)[0].nota, null);
  assert.match(explicarLineas(cot([linea('Codo de cobre', 1190)], [[1, 5000]], { notas }) as any, p)[0].nota!, /el precio guardado es \$5\.000/);
});
