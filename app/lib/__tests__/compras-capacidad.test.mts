import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capacidadesLitros, conflictosMedibles, mismaCapacidad, puntajeLineaProducto } from '../compras-cotizacion-emparejar';
import { resolverCotizacion } from '../compras-cotizacion-resolver';
import { tablaDeLineas } from '../compras-cotizacion-lineas';

// Caso real 759-30-LE26: la misma línea terminó en tres productos distintos según la subida.
const LINEA = 'VISI-COOLER 2 PTAS CORREDERA LTS VC-1000L INV';
const litros = (a: string, b: string) => conflictosMedibles(a, b).find(c => c.clase === 'litros');

test('lee la capacidad escrita y la del código de modelo; un caudal no', () => {
  assert.deepEqual(capacidadesLitros(LINEA), [1000]);
  assert.deepEqual(capacidadesLitros('REFRIGERADOR 1000 LITROS'), [1000]);
  assert.deepEqual(capacidadesLitros('Basurero de 1.100 litros'), [1100]);
  assert.deepEqual(capacidadesLitros('Bomba 10 lt/min'), []);
  assert.deepEqual(capacidadesLitros('VENTUS VISI-COOLER 1 PTA LG-290LED'), []);
});

test('capacidad muy distinta frena; parecida avisa; igual sugiere', () => {
  assert.equal(litros('VISI-COOLER 290 lt', LINEA)?.grave, true);
  assert.equal(litros('VISI-COOLER 100 lt', LINEA)?.grave, true);
  assert.equal(litros('REFRIGERADOR 1000 LITROS', LINEA), undefined);
  assert.equal(litros('VISI-COOLER 290 lt', 'VITRINA PASTELERA 230 LTS')?.grave, false);
  assert.equal(mismaCapacidad('REFRIGERADOR 1000 LITROS', LINEA), true);
  const l = { descripcion: LINEA, cantidad: 1, unidad: null, precioUnitario: 1011757, descuentoPct: null, total: 1011757 };
  const pt = (d: string) => puntajeLineaProducto(l, { id: 1, descripcion: d }).puntaje;
  assert.ok(pt('REFRIGERADOR 1000 LITROS') > pt('VISI-COOLER 290 lt'));
});

test('si la IA la pone en el visi-cooler de 290 L, el código no la asigna y deja registrada la respuesta de la IA', async () => {
  const doc = tablaDeLineas([{ descripcion: LINEA, cantidad: 1, unidad: null, precioUnitario: 1011757, descuentoPct: null, total: 1011757 }]);
  const productos: any[] = [{ id: 858, descripcion: 'VISI-COOLER 290 lt', cantidad: 15 }, { id: 838, descripcion: 'REFRIGERADOR 1000 LITROS', cantidad: 1 }];
  const R = await resolverCotizacion({
    productos, sobreTotal: false, systemPrompt: 'x', cotiz: { proveedor_nombre: 'X', descripcion_libre: doc, moneda: 'CLP' } as any,
    llamarIA: async () => ({ content: JSON.stringify({ items: [{ producto: 'P1', cumple: 'CUMPLE', precioUnitarioAsignado: 1011757 }] }), finishReason: 'stop' }),
  });
  assert.equal(R.finales.some(f => f.producto.id === 858), false);
  assert.deepEqual(R.respuestaIA, [{ codigo: 'P1', productoId: 858, precio: 1011757, cumple: 'CUMPLE' }]);
  assert.equal(R.porMedida.length, 1);
});
