// Prueba de punta a punta del 22-dic-2026 con 3 licitaciones reales: lo que se perdía o salía mal en la lista de productos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsearPlanillaCosteo } from '../planilla-costeo-parser';
import { formulariosPorLinea, igualarAFormularios } from '../costeo-validacion-fuentes';
import { listaSinIA } from '../costeo-lista-sin-ia';
import { comprobarProducto } from '../manifiesto-por-linea';
import { descartarItemsInventados } from '../viabilidad-v4/productos';
import { descartarItemsInventados as descartarCv } from '../cv/v4/productos';
import { tandasDeProductos, sufijoTanda, fusionarTandasProductos, productosSinResponder, lineasSinProductos } from '../viabilidad-v4/tandas';

const tabla = (filas: (string | number)[][]) => `<table><tr><td>N°</td><td>Producto</td><td>Cantidad</td><td>Unidad de medida</td></tr>${filas.map(f => `<tr>${f.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
const leer = (filas: (string | number)[][]) => parsearPlanillaCosteo([{ nombre: 'FORMULARIO_N°4_OFERTA_ECONOMICA.docx', texto: tabla(filas) } as any])!.items;
const base = ['Abrazadera Caddy', 'Abrazadera gris', 'Abrazadera metálica', 'Abrazadera tubo', 'Abrazadera hidráulico'].map((n, i) => [i + 1, n, 40 + i, 'Unidad']);
const resto = ['Aditivo adherencia', 'Aguarrás mineral', 'Ampolleta LED', 'Ángulo de acero', 'Aplique muro'].map((n, i) => [i + 6, n, 30 + i, 'Unidad']);

test('2422-194-LE26: el organismo repite los números 4 y 5 con otros productos y no se pierde ninguno', () => {
  const items = leer([...base, [4, 'Adhesivo AC en Pasta 25 kg', 25, 'Tineta'], [5, 'Adhesivo en Pote para PVC', 12, 'Pote'], ...resto]);
  assert.equal(items.length, 12);
  assert.ok(items.some(i => i.descripcion.startsWith('Adhesivo AC') && i.cantidad === 25));
});

test('la misma tabla copiada más abajo sigue sin duplicarse', () => {
  assert.equal(leer([...base, ...resto, ...base, ...resto]).length, 10);
});

test('una cantidad decimal no se lee diez veces mayor ni se trunca', () => {
  const html = leer([...base, ...resto, [11, 'Cubierta staron', '6.5', 'ml'], [12, 'Hormigón pilares', '37,66', 'm3'], [13, 'Clavos', '1.500', 'Unidad']]);
  assert.deepEqual(html.slice(-3).map(i => i.cantidad), [6.5, 37.66, 1500]);
});

const formulario = (letra: string, titulo: string, filas: string[]) => ({
  nombre: `FORMULARIO_N°6_${letra}.xlsx`,
  texto: `--- Hoja: FORMULARIO OFERTA ECONOMICA ---\nFORMULARIO N°6 ${letra} OFERTA ECONÓMICA,,,,,,\n${titulo},,,,,,\nItem,Punto Bases Tecnicas,Descripción,Unidad de Medida,Cantidad, Valor unitario ,Valor total\n${filas.join('\n')}\n,, Valor neto ,,,, $ -\n,, Valor total ,,,, $ -`,
});
const FILAS = ['1,Punto 2,Instalación de faenas,gl,1,, $ -', '2,Punto 3,Melamina blanca 18mm,ml,10,, $ -', ',,Cubierta staron o similar,ml,6.5,, $ -', ',,Griferia,,,, $ -', ',,Bimando,uni,2,, $ -', ',,Gasfiteria,,,, $ -', ',,Sifon ,uni,2,, $ -'];
const DOCS = [
  formulario('C', 'REPARACIÓN DE MUEBLES PSIQUIATRIA INFANTO JUVENIL', FILAS.map(f => f.replace(',10,', ',20,'))),
  formulario('A', 'REPARACIÓN DE MOBILIARIO EN HOSPITAL DE DIA ADULTO', FILAS),
  formulario('B', 'REPARACIÓN DE MUEBLES PSIQUIATRIA ADULTO', FILAS),
];
const MP = ['MEJORAS MOBILIARIO HOSPITAL DE DÍA ADULTO', 'MEJORAS DE MOBILIARIO EN UNIDAD DE PSIQUIATRÍA ADULTO', 'MEJORAS DE MOBILIARIO EN UNIDAD DE PSIQUIATRÍA INFANTO JUVENIL'];

test('1057417-293-LE26: cada línea toma su formulario por el título, no por el orden, con cantidad y unidad', () => {
  const f = formulariosPorLinea(DOCS, MP)!;
  assert.deepEqual(f.map(x => x.documento), ['FORMULARIO_N°6_A.xlsx', 'FORMULARIO_N°6_B.xlsx', 'FORMULARIO_N°6_C.xlsx']);
  assert.deepEqual(f[0].items.map(i => [i.nombre, i.cantidad, i.unidad]), [['Instalación de faenas', 1, 'gl'], ['Melamina blanca 18mm', 10, 'ml'], ['Cubierta staron o similar', 6.5, 'ml'], ['Bimando', 2, 'uni'], ['Sifon', 2, 'uni']]);
  assert.equal(f[2].items[1].cantidad, 20);
});

test('si un formulario no calza con una sola línea, no se adivina', () => {
  assert.equal(formulariosPorLinea(DOCS, ['Mobiliario', 'Mobiliario', 'Mobiliario']), null);
  assert.equal(formulariosPorLinea(DOCS.slice(0, 2), MP), null);
});

test('la lista de la IA se iguala al formulario de su línea y dice qué salió y qué entró', () => {
  const nuevo = (it: any, linea: number) => ({ linea, descripcion: it.nombre, cantidad: it.cantidad, unidad_medida: it.unidad ?? '' });
  const r = igualarAFormularios([{ linea: 1, descripcion: 'Mueble base área limpia (M1)', cantidad: 1, unidad_medida: 'Unidad' }, { linea: 1, descripcion: 'Melamina blanca 18mm', cantidad: 10, unidad_medida: '' }], formulariosPorLinea(DOCS, MP)!, nuevo);
  assert.equal(r.lista.length, 15);
  assert.deepEqual(r.sobran, ['Mueble base área limpia (M1) (línea 1)']);
  assert.ok(r.agregados.includes('Bimando (línea 1)'));
});

test('sin IA el costeo también toma los tres formularios, una hoja por línea', () => {
  const bases = { nombre: 'BASES.pdf', texto: 'La adjudicación será solo a un oferente por línea, que haya obtenido el mayor puntaje. Se podrá ofertar a una o más líneas.' };
  const l = listaSinIA('1057417-293-LE26', [...DOCS, bases], MP.map(d => ({ NombreProducto: 'Mobiliario', Descripcion: d, Cantidad: 1 })))!;
  assert.equal(l.cantidad, 15);
  assert.deepEqual(l.datos.grupos.map(g => g.items.length), [5, 5, 5]);
});

test('«Bimando (Grifería)» no es invento si las dos partes están en las bases; lo que no está, sí', () => {
  const textos = [`Formulario de oferta económica\n${'Griferia\nBimando, uni, 2\nGasfiteria\nSifon, uni, 2\n'.repeat(6)}`];
  for (const f of [descartarItemsInventados, descartarCv]) {
    const items = [{ nombre: 'Melamina', caracteristicas: ['18 mm'] }, { nombre: 'Bimando (Grifería)' }, { nombre: 'Embarcación a motor (uso personal)' }];
    assert.deepEqual(f(items, textos).map((x: any) => x.nombre), ['Embarcación a motor (uso personal)']);
  }
});

test('la relectura por línea conserva la cantidad decimal si está escrita', () => {
  const p = { linea: 1, nombre: 'Cubierta staron o similar', cantidad: 6.5, frase: 'Cubierta staron o similar,ml,6.5' };
  assert.equal(comprobarProducto(p, [DOCS[1].texto])?.cantidad, 6.5);
  assert.equal(comprobarProducto({ ...p, cantidad: 7.5 }, [DOCS[1].texto])?.cantidad, null);
});

test('una lista larga de una sola línea se reparte en tramos de productos, completa y sin repetir', () => {
  const nombres = Array.from({ length: 237 }, (_, i) => `Producto ${i + 1}`);
  assert.deepEqual(tandasDeProductos('F4.docx', nombres.slice(0, 79)), []);
  const t = tandasDeProductos('F4.docx', nombres);
  assert.deepEqual(t.flatMap(x => x.productos!.nombres), nombres);
  assert.ok(t.length <= 6);
  assert.match(sufijoTanda(t[1]), /51\. Producto 51\n/);
  const valor = (x: typeof t[number], extra: string[] = []) => ({ productos: { total_items: x.productos!.nombres.length, items: [...x.productos!.nombres, ...extra].map(nombre => ({ linea: 'L1', nombre })) } });
  const r = fusionarTandasProductos(t.map((tanda, i) => ({ tanda, valor: valor(tanda, i ? ['Producto 1'] : []) })));
  assert.equal(r.items.length, 237);
  assert.equal(r.total_items, 237);
  assert.deepEqual(lineasSinProductos(t[1], valor(t[1]), 1), []);
  assert.equal(productosSinResponder(t[0], { productos: { items: [{}] } }), 49);
  assert.equal(productosSinResponder(t[0], valor(t[0])), 0);
});
