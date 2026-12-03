import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revisarCotizaciones, pareceOtroDocumento, type CotizacionARevisar } from '../compras-revision-cotizacion-core';
import { adicionalesDesdeIA, baseDeCotizacionPorUnidad } from '../compras-adicionales-ia';
import { tablaDeLineas } from '../compras-cotizacion-lineas';

const cot = (p: Partial<CotizacionARevisar> & { id: number }): CotizacionARevisar => ({ proveedorNombre: 'Prov', items: [], ...p });

// 3489-29-LP26 #560: la línea del precio base (Killian) también entraba repartida en los 3 sets.
// La sexta línea llega a 5 para que se reparta: la revisión tiene que seguir viendo lo ya guardado así (el marcaje ya no reparte).
const lineas = [231341, 303391, 43252, 253539, 69927].map((p, i) => ({ concepto: `Pieza ${i + 1}`, cantidadLinea: 1, precioUnitario: p })).concat({ concepto: 'Accesorio', cantidadLinea: 5, precioUnitario: 3553 });

test('la línea base repartida entre los adicionales deja la base en 0', () => {
  const adic = adicionalesDesdeIA(lineas, 3, n => n);
  assert.equal(baseDeCotizacionPorUnidad(adic, 231341, lineas.map(l => l.precioUnitario)).base, 0);
  // otra pieza distinta con el mismo precio: no se toca
  assert.equal(baseDeCotizacionPorUnidad(adic, 231341, [231341, 231341]).base, 231341);
});

test('no es cotización: solo sin productos y sin la palabra cotización', () => {
  assert.equal(pareceOtroDocumento(cot({ id: 1, archivoNombre: 'orden-de-compra-3855.pdf' })), 'una orden de compra');
  assert.equal(pareceOtroDocumento(cot({ id: 2, archivoNombre: 'CCF_000010.pdf', descripcionLibre: 'COMPROBANTE DE PAGO DE PERMISO DE CIRCULACIÓN' })), 'un permiso de circulación');
  assert.equal(pareceOtroDocumento(cot({ id: 3, archivoNombre: 'Cotizacion 1.pdf', descripcionLibre: 'envíe su orden de compra' })), null);
  assert.equal(pareceOtroDocumento(cot({ id: 4, archivoNombre: 'orden-de-compra.pdf', items: [{ productoId: 1, precioUnitario: 1, adicionales: [] }] })), null);
});

test('avisos: repetida, doble, total mal leído, sin precio y precio raro', () => {
  const texto = tablaDeLineas([{ descripcion: 'Camilla', cantidad: 1, unidad: null, precioUnitario: 100, total: 100, descuentoPct: null }]);
  const r = revisarCotizaciones([
    cot({ id: 2, descripcionLibre: texto, precioTotal: 100 }),
    cot({ id: 1, descripcionLibre: texto, precioTotal: 100 }),
    cot({ id: 3, precioTotal: 98, items: [{ productoId: 7, precioUnitario: 91139, precioBase: 91139, adicionales: [] }] }),
    cot({ id: 4, items: [{ productoId: 8, precioUnitario: 537746, precioBase: 231341, adicionales: adicionalesDesdeIA(lineas, 3, n => n) }, { productoId: 9, precioUnitario: null, adicionales: [] }, { productoId: 10, precioUnitario: 672, adicionales: [], detalleDesviacion: 'Cotizado $672 neto/u contra $24.034 costeado: es MÁS BARATA, ahorras $23.362 por unidad (97,2 % menos).' }, { productoId: 11, precioUnitario: 8000, adicionales: [], detalleDesviacion: 'es MÁS BARATA (66,9 % menos). Una diferencia tan grande…' }] }),
  ], id => `P${id}`);
  assert.deepEqual(r.map(a => [a.cotizacionId, a.tipo, a.accion]), [[2, 'repetida', 'eliminar'], [4, 'linea_doble', 'corregir'], [3, 'total_mal', 'asignar'], [4, 'sin_precio', 'asignar'], [4, 'precio_raro', 'asignar']]);
  assert.match(r[1].texto, /\$306.405/);
});
