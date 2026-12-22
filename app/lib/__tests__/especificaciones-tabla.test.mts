// npx tsx --test app/lib/__tests__/especificaciones-tabla.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tablasConEspecificacion, especificacionPorProducto, nombreConMedida } from '../especificaciones-tabla';

const tr = (...c: string[]) => `<tr>${c.map(x => `<td>${x}</td>`).join('')}</tr>`;
const tecnica = `<table>${tr('N° Item', 'Cantidad', 'Insumo y/o Equipo', 'Especificaciones Técnicas', 'CUMPLE SI/NO')}${tr('', '60 Mts.', 'Concertina', 'Concertina 300mm, 70 loops', '', '')}${tr('', '100', 'Tornillos', 'Tornillos concreto de 8&quot;', '')}${tr('', '100', 'Tornillos', 'Tornillos punta fina', '')}${tr('', '250 und.', 'Tornillos', 'Tornillos auto perforantes 1 1/4', '')}</table>`;
const economica = `<table>${tr('N° Item', 'Cantidad', 'Insumo y/o Equipo', 'Precio unitario')}${tr('', '100', 'Tornillos', '')}${tr('', '60', 'Concertina', '')}${tr('', '1', 'Puerta', '')}</table>`;
const lista = [{ nombre: 'Concertina', cantidad: 60 }, { nombre: 'Tornillos', cantidad: 100 }, { nombre: 'Tornillos', cantidad: 100 }, { nombre: 'Tornillos', cantidad: 250 }];

test('cada «Tornillos» recibe su propia medida, en el orden de la tabla técnica', () => {
  const tablas = tablasConEspecificacion([tecnica + economica]);
  assert.equal(tablas.length, 1); // la económica no tiene especificación
  assert.deepEqual(especificacionPorProducto(lista, tablas), ['Concertina 300mm, 70 loops', 'Tornillos concreto de 8"', 'Tornillos punta fina', 'Tornillos auto perforantes 1 1/4']);
});

test('si la tabla no trae los mismos, no se adivina', () => {
  const r = especificacionPorProducto([lista[0], lista[1], lista[2]], tablasConEspecificacion([tecnica]));
  assert.deepEqual(r, [null, null, null]);
  const otraCantidad = lista.map((x, i) => i === 3 ? { ...x, cantidad: 300 } : x);
  assert.deepEqual(especificacionPorProducto(otraCantidad, tablasConEspecificacion([tecnica])), [null, null, null, null]);
});

test('el nombre toma la medida sin repetir palabras; lo que ya trae medida queda igual', () => {
  assert.equal(nombreConMedida('Tornillos', 'Tornillos concreto de 8"'), 'Tornillos concreto de 8"');
  assert.equal(nombreConMedida('Perfil Metálico', 'Perfil 75x75x2 (pilares)'), 'Perfil Metálico: Perfil 75x75x2 (pilares)');
  assert.equal(nombreConMedida('Malla Raschel 90%', 'Malla tejida'), 'Malla Raschel 90%');
  assert.equal(nombreConMedida('Bodega', 'x'.repeat(200)), 'Bodega');
});
