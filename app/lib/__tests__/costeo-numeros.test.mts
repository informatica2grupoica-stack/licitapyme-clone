import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerNumeroCL, formatearPesosDigitado, posicionCursor } from '../costeo-numeros';
import { separarPorLinea, unirEnUnaHoja, editorAFilasCosteo, type EstadoCosteoEditor } from '../costeo-editor';
import { valorConIvaParaPrecio, truncarPrecio, IVA } from '../costeo-comparativo';

test('leerNumeroCL: punto de miles, coma decimal, y lo pegado en inglés', () => {
  for (const [t, n] of [['1.000', 1000], ['1.234.567', 1234567], ['1000', 1000], ['2,5', 2.5], ['2.5', 2.5], ['0.500', 0.5],
    ['0,75', 0.75], ['$ 12.990', 12990], ['12990.50', 12990.5], ['1,234.56', 1234.56], ['1,234,567', 1234567], ['1.234,5', 1234.5], ['1.', 1], [' 46\t\n', 46]] as const) {
    assert.equal(leerNumeroCL(t), n, t);
  }
  for (const t of ['', '  ', '-5', 'abc', '1e3', ',', '.', '$']) assert.equal(leerNumeroCL(t), null, t);
});

test('cantidad escrita tecla a tecla: «1.000» termina en 1000, no en 1', () => {
  let txt = '';
  for (const c of '1.000') txt += c;
  assert.equal(leerNumeroCL(txt), 1000);
});

test('insertar dígitos en medio de un monto no manda el cursor al final', () => {
  // «$ 91.234» con el cursor detrás del 9; se teclean 5 y 7.
  let texto = '$ 91.234', cursor = 3;
  for (const c of '57') {
    const crudo = texto.slice(0, cursor) + c + texto.slice(cursor);
    const r = formatearPesosDigitado(crudo);
    cursor = posicionCursor(crudo, cursor + 1, r.texto);
    texto = r.texto;
  }
  assert.equal(texto, '$ 9.571.234');
});

test('precio de venta a mano: el valor c/IVA despejado devuelve exactamente ese precio', () => {
  for (let i = 0; i < 20000; i++) {
    const precio = 1 + Math.floor(Math.random() * (i % 2 ? 100000000 : 2000));
    const recargo = Math.round((Math.random() * 300 - 50) * 100) / 100;
    const v = valorConIvaParaPrecio(precio, recargo);
    assert.equal(truncarPrecio((v / IVA) * (1 + recargo / 100)), precio, `${precio} @ ${recargo}`);
  }
});

test('separar por línea y volver a unir no cambia ningún precio ni pierde filas', () => {
  const fila = (i: number, lineaReal: number | null) => ({ id: `f${i}`, item: i, lineaReal, detalle: `P${i}`, unidad: 'UN', skuProveedor: '', cantidad: i, valorConIva: 1000 * i, costoRealUnitario: null, link1: 'sodimac.cl/x', link2: '', link3: '' });
  const estado: EstadoCosteoEditor = { modalidad: 'suma_alzada', margenVenta: 27, grupos: [{ nombre: 'Costeo', linea: null, ofertamos: true, margenVenta: 50, filas: [fila(1, 1), fila(2, 2), fila(3, null), fila(4, 1)] }] };
  const precios = (e: EstadoCosteoEditor) => editorAFilasCosteo(e).map(f => [f.detalle, f.precioTotalNeto]).sort();
  const separado = separarPorLinea(estado);
  assert.deepEqual(precios(separado), precios(estado));
  assert.deepEqual(precios(unirEnUnaHoja(separado)), precios(estado));
});
