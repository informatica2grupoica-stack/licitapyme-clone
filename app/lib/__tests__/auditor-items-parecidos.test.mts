// npx tsx --test app/lib/__tests__/auditor-items-parecidos.test.mts
// Prueba en producción con 2422-194-LE26 (237 ítems, 22-dic-2026): cada caso cayó en un ítem ajeno o se comparó con la ficha de otro.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chocaMedida, emparejarProductos, esDeOtroItem, medidasDe, type ProductoNormalizado } from '../auditor-opciones-core';
import { lineasDelCosteo, type LineaCosteo } from '../auditor-compras-core';
import { soloElRepetido } from '../auditor-tecnico-v2';
import { construirListaUnica } from '../viabilidad-v4/productos';
import { construirListaUnica as construirListaUnicaCv } from '../cv/v4/productos';

const linea = (item: number, detalle: string, x: Partial<LineaCosteo> = {}): LineaCosteo => ({ id: `f${item}`, item, lineaReal: 1, grupo: '', detalle, unidad: 'Unidad', sku: '', cantidad: 1, valorConIva: null,
  costoRealUnitario: null, links: [], esGastoExtra: false, ofertamos: true, costoEstimadoNeto: null, costoRegistradoNeto: null, precioVentaUnitario: null, ...x });
const prod = (idx: number, nombre: string, cantidad = 1) => ({ idx, esCargo: false, nombre, tipo: nombre, marca: '', modelo: '', version: '', sku: '', precio: 1000, iva: 'neto', moneda: 'CLP', cantidadCotizada: cantidad } as unknown as ProductoNormalizado);
const adonde = (p: ProductoNormalizado, ls: LineaCosteo[]) => emparejarProductos([p], ls).asignaciones[0]?.filaId ?? null;

test('medidas: misma familia y misma unidad', () => {
  assert.deepEqual(medidasDe('Puerta 90x200 cm').get('largo'), [900, 2000]);
  assert.deepEqual(medidasDe('Perno 1/2" x 3 3/4"').get('largo'), [12.7, 95.25]);
  assert.deepEqual(medidasDe('Malla 2 x 3 x 3,2 m').get('largo'), [3200]);
  assert.equal(chocaMedida('Cañería cobre 1/2 x 3 mts', 'Cañería 1/2" x 6mt'), true);
  assert.equal(chocaMedida('Tubo 300 cm', 'Tubo de 3 mt'), false);
  assert.equal(chocaMedida('Saco 25 kg', 'Tubo de 3 mt'), false, 'familias distintas no chocan');
  assert.equal(chocaMedida('Pileta 110x50x40 mm', 'Pileta'), false, 'el ítem no dice medida');
});

test('emparejar: la tira de 3 m no va al ítem de 6 m, ni la tapa al codo, ni el cemento al hormigón', () => {
  const ls = [linea(47, 'Cañería cobre 1/2" x 6mt tipo L'), linea(68, 'Codo PVC Sanitario 45º de 40 mm'), linea(93, 'Hormigón Preparado H20 saco 25 Kg.')];
  assert.equal(adonde(prod(0, 'Cañería cobre tipo L 1/2 x 3 mts'), ls), null);
  assert.equal(adonde(prod(0, 'Tapa PVC Sanitario Gris 40mm'), ls), null);
  assert.equal(adonde(prod(0, 'Cemento especial TX saco 25 kg'), ls), null);
  assert.equal(adonde(prod(0, 'Cañería cobre tipo L 1/2 x 6 mts'), ls), 'f47');
});

test('emparejar: usa la medida de las bases cuando el nombre del ítem no la trae', () => {
  const ls = [linea(221, 'Tubo PVC Alcantarillado gris 110mm', { pide: 'Tubo gris 110mm (3 Metros)' }), linea(224, 'Tubo Sanitario PVC Alcantarillado Gris 110mm', { pide: 'Tubo gris 110mm (6 Metros)' })];
  assert.equal(adonde(prod(0, 'Tubo PVC sanitario gris 110 mm x 3 mts'), ls), 'f221');
});

test('conjunto: lo que las bases piden en otro ítem no es una pieza de este', () => {
  const ls = [linea(68, 'Codo PVC Sanitario 45º de 40 mm'), linea(187, 'Tapa PVC-S Cementar 40 mm'), linea(1, 'Parlante activo 12"')];
  assert.equal(esDeOtroItem(prod(0, 'Tapa PVC Sanitario Gris 40mm'), 'f68', ls), true);
  assert.equal(esDeOtroItem(prod(0, 'Tapa PVC Sanitario Gris 75mm'), 'f68', ls), false);
  assert.equal(esDeOtroItem(prod(0, 'Soporte para parlante'), 'f68', ls), false, 'nombrar al equipo no lo hace otro ítem');
});

test('ítems con el mismo nombre: cada uno con su ficha', () => {
  const fila = (id: string, cantidad: number) => ({ id, item: 1, lineaReal: 1, detalle: 'Tubo PVC-U gris 110mm', cantidad, unidad: 'Unidad', valorConIva: 1000 });
  const ls = lineasDelCosteo({ margenVenta: 20, grupos: [{ nombre: 'g', filas: [fila('a', 1), fila('b', 2), { ...fila('c', 3), detalle: 'Codo' }] }] } as any);
  assert.deepEqual(ls.map(l => l.repetida), [{ k: 0, de: 2 }, { k: 1, de: 2 }, undefined]);
  const p = (cantidad: number, c: string) => ({ linea: 1, nombre: 'Tubo PVC-U gris 110mm', cantidad, caracteristicas: [c] }) as any;
  assert.deepEqual(soloElRepetido([p(2, '3 Metros'), p(1, '1 Metro')], ls[1].detalle, ls[1]).map(x => x.caracteristicas[0]), ['3 Metros'], 'manda la cantidad sobre el orden');
  assert.deepEqual(soloElRepetido([p(5, '1 Metro'), p(5, '3 Metros')], ls[1].detalle, ls[1]).map(x => x.caracteristicas[0]), ['3 Metros']);
  assert.equal(soloElRepetido([p(1, 'x')], ls[1].detalle, ls[1]).length, 1, 'el informe no trae los mismos repetidos: queda como estaba');
});

for (const [cual, armar] of [['propia', construirListaUnica], ['otras empresas', construirListaUnicaCv]] as const) test(`viabilidad (${cual}): las filas repetidas no reciben todas la primera ficha`, () => {
  const fila = (cantidad: number | null, linea = 1) => ({ linea, descripcion: 'Perno de Anclaje', cantidad, unidad_medida: 'Unidad', presupuesto_linea: null }) as any;
  const ficha = (cantidad: number, c: string, l = 'L1') => ({ nombre: 'Perno de anclaje', linea: l, cantidad, caracteristicas: [c] });
  const c = (m: any[], f: any[]) => armar(m, f).map((x: any) => x.caracteristicas[0]);
  assert.deepEqual(c([fila(6), fila(10)], [ficha(6, '3 3/4"'), ficha(10, '4 1/4"')]), ['3 3/4"', '4 1/4"']);
  assert.deepEqual(c([fila(10), fila(6)], [ficha(6, '3 3/4"'), ficha(10, '4 1/4"')]), ['4 1/4"', '3 3/4"']);
  assert.deepEqual(c([fila(null), fila(null)], [ficha(6, 'a'), ficha(10, 'b')]), ['a', 'b']);
  assert.deepEqual(c([fila(1, 2), fila(1, 1)], [ficha(1, 'de L1', 'L1'), ficha(1, 'de L2', 'L2')]), ['de L2', 'de L1']);
  assert.deepEqual(c([fila(1), fila(2)], [ficha(1, 'única')]), ['única', 'única'], 'una sola ficha vale para todas');
});
