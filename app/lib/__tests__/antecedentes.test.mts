import test from 'node:test';
import assert from 'node:assert/strict';
import { balancePerdidas, comoQuedamos, historialProveedor, parecido, productosParecidos, resultadoDe, sinPrecioDeRelleno, type Postulada } from '../antecedentes-core';

const post = (licitacion: string, x: Partial<Postulada> = {}, producto = {}): Postulada => ({
  licitacion, organismo: null, cierre: '2026-10-01', resultado: 'perdida', ofertadoNeto: 1_435_000, adjudicadoNeto: 1_000_000, ganadores: ['Otro SPA'], oferentes: 3, comparable: true, ofertas: [],
  productos: [{ nombre: 'Cemento especial de 25 kg - Melon', cantidad: 10, costoNeto: 5000, ventaNeta: 6250, adjudicadoNeto: null, cotizaciones: [
    { proveedor: 'MELON S.A.', producto: 'Melon Plus', estado: 'formalizada', motivo: null, ficha: true },
    { proveedor: 'Bueno Ltda', producto: 'X', estado: 'descartada', motivo: 'No llega a la resistencia que piden las bases', ficha: false },
    { proveedor: 'Malo', producto: 'Y', estado: 'descartada', motivo: 'error', ficha: false },
  ], ...producto }], ...x });

test('trae el producto parecido con margen, diferencia con el ganador y cotizaciones útiles', () => {
  const [r] = productosParecidos('Cemento 25 kg', [post('1-1-LE26')]);
  assert.equal(r.margen_pct, 20);
  assert.equal(r.ofertamos_sobre_el_ganador_pct, 43.5);
  assert.deepEqual(r.cotizaciones_que_vio_el_auditor.map(c => c.proveedor), ['MELON S.A.', 'Bueno Ltda']);   // «error» no es una decisión sobre el producto
});

test('no compara con el ganador si la licitación se adjudicó por varias líneas o no hay monto', () => {
  assert.equal(productosParecidos('Cemento 25 kg', [post('a', { comparable: false })])[0].ofertamos_sobre_el_ganador_pct, undefined);
  assert.equal('adjudicado_total_neto' in productosParecidos('Cemento 25 kg', [post('a', { comparable: false })])[0], false);
  assert.equal(productosParecidos('Cemento 25 kg', [post('a', { ofertadoNeto: null })])[0].ofertamos_sobre_el_ganador_pct, undefined);
});

test('tiene que ser el mismo producto, no solo compartir palabras', () => {
  assert.equal(parecido('Abrazadera para tubo de PVC', 'Tijera corta tubo PVC 64 (mm)'), 0);
  assert.equal(parecido('TEATRO DE TITERES MULTIFUNCIONAL', 'IMPRESORA MULTIFUNCIONAL'), 0);
  assert.ok(parecido('MOBILIARIO: LOCKER 1 PUERTA', 'LOCKERS') > 0);
  assert.ok(parecido('PAR DE GUANTES PARA MOTORISTAS - Alpinestars', 'Par de guantes IGX 620 térmico anti impacto, Iron x') > 0);
});

test('no inventa parecidos y salta lo que no tiene costo', () => {
  assert.equal(parecido('Contenedor modular de oficina', 'Cemento 25 kg'), 0);
  assert.deepEqual(productosParecidos('Cemento 25 kg', [post('a', {}, { costoNeto: null })]), []);
});

test('historial del proveedor: mismo nombre escrito distinto, sin contar lo descartado', () => {
  const h = historialProveedor('Melon SA', [post('a'), post('b', { resultado: 'ganada' })])!;
  assert.deepEqual([h.licitaciones_en_que_lo_cotizamos, h.ganadas, h.perdidas], [2, 1, 1]);
  assert.equal(historialProveedor('Bueno Limitada', [post('a')])!.licitaciones_en_que_lo_cotizamos, 0);
  assert.equal(historialProveedor('abc', [post('a')]), null);
});

test('cómo quedamos: lugar por precio y si ganó la más barata', () => {
  const of = (monto: number | null, nuestra = false, rechazada = false) => ({ monto, nuestra, rechazada });
  const ofertas = [of(900_000), of(1_000_000), of(1_435_000, true), of(2_000_000), of(500_000, false, true)];
  assert.deepEqual(comoQuedamos(post('a', { ofertas })), { nuestro_lugar_por_precio: '3 de 4 (1 = la más barata)', oferta_mas_baja_neto: 900_000, la_oferta_ganadora_era_la_mas_barata: false });
  assert.deepEqual(comoQuedamos(post('a', { ofertas, comparable: false })), {});
  assert.deepEqual(comoQuedamos(post('a', { ofertas, adjudicadoNeto: 3_000_000 })), {});   // no calza con ninguna oferta: se adjudicó otra cosa
  assert.match(comoQuedamos(post('a', { ofertas: [of(null, true, true), of(900_000)] })).nuestra_oferta!, /rechazada/);
});

test('sin costeo sirve lo adjudicado por línea', () => {
  const [r] = productosParecidos('Tomógrafo sónico', [post('a', {}, { nombre: 'ADQUISICIÓN DE TOMÓGRAFO SÓNICO', costoNeto: null, ventaNeta: null, adjudicadoNeto: 35_224_000, cotizaciones: [] })]);
  assert.equal(r.adjudicado_unitario_neto, 35_224_000);
  assert.equal(r.margen_pct, null);
});

test('dice con todas sus letras quién ganó', () => {
  const quien = (x: Partial<Postulada>) => productosParecidos('Cemento 25 kg', [post('a', x)])[0].quien_gano;
  assert.equal(quien({ resultado: 'ganada' }), 'NOSOTROS');
  assert.equal(quien({}), 'otro: Otro SPA');
});

test('un mismo precio en tres líneas o más es relleno', () => {
  assert.deepEqual(sinPrecioDeRelleno([12972, 12972, 12972, 500].map(montoUnitario => ({ montoUnitario }))), [{ montoUnitario: 500 }]);
  assert.equal(sinPrecioDeRelleno([{ montoUnitario: 5 }, { montoUnitario: 5 }]).length, 2);
});

test('el balance cuenta cuándo éramos más baratos y calla con pocos casos', () => {
  const p = post('a', { ofertas: [{ monto: 900_000, nuestra: true, rechazada: false }, { monto: 1_000_000, nuestra: false, rechazada: false }] });
  assert.equal(balancePerdidas(Array(9).fill(p)), '');
  assert.match(balancePerdidas(Array(10).fill(p)), /De 10 .* en 0 ganó .* en 10 la nuestra/);
});

test('resultado según la etapa', () => {
  assert.deepEqual(['ADJUDICADA', 'PERDIDA', 'POSTULADA', 'REVOCADA'].map(resultadoDe), ['ganada', 'perdida', 'esperando resultado', 'desierta o revocada']);
});

test('el antecedente dice de qué era la licitación, para no confundir un carro de notebooks con uno de árboles', () => {
  const p = { licitacion: '1-1-LE26', nombre: 'SISTEMA DE TRASPLANTE DE ÁRBOL', organismo: null, cierre: '2026-10-01', resultado: 'ganada' as const, ofertadoNeto: 1000, adjudicadoNeto: 1000, ganadores: [], oferentes: 1, comparable: true, ofertas: [],
    productos: [{ nombre: 'CARRO DE TRANSPORTE', cantidad: 1, costoNeto: 500, ventaNeta: 1000, adjudicadoNeto: null, cotizaciones: [] }] };
  assert.equal(productosParecidos('CARRO DE TRANSPORTE', [p])[0].licitacion_de, 'SISTEMA DE TRASPLANTE DE ÁRBOL');
});
