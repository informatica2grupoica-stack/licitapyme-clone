import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertasIntegridad, referenciaIntegridad } from '../costeo-integridad';

const fila = (lineaReal: number, detalle: string, cantidad: number | null = 1) => ({ lineaReal, detalle, cantidad }) as any;
const estado = (filas: any[]) => ({ modalidad: 'por_linea', margenVenta: 25, grupos: [{ nombre: 'x', linea: null, filas }] }) as any;
const informe = (extra: any = {}) => ({
  modalidad: { tipo: 'por_linea' },
  productos: { conteo_cruzado: { declarado: 208, api_lineas: 3 } },
  manifiesto_productos: [{}, {}],
  ...extra,
});

test('1002584: líneas que faltan y lista cortada = incompleto', () => {
  const a = alertasIntegridad(estado([fila(1, 'silla')]), referenciaIntegridad(informe({ _json_reparado: true })));
  assert.deepEqual(a.map(x => x.nivel), ['incompleto', 'incompleto']);
  assert.match(a[0].detalle, /2, 3/);
});

test('costeo completo y conteo cuadrado: sin avisos', () => {
  const i = informe({ productos: { conteo_cruzado: { declarado: 2, api_lineas: 2 } } });
  assert.deepEqual(alertasIntegridad(estado([fila(1, 'a'), fila(2, 'b')]), referenciaIntegridad(i)), []);
});

test('suma alzada: no se exigen líneas; el conteo distinto solo pide revisar', () => {
  const i = informe({ modalidad: { tipo: 'suma_alzada' } });
  const a = alertasIntegridad(estado([fila(1, 'a')]), referenciaIntegridad(i));
  assert.deepEqual(a.map(x => x.nivel), ['revisar']);
});

test('sin cantidad y repetidas piden revisar; adicionales y filas de Compras no cuentan', () => {
  const i = informe({ productos: {}, modalidad: {} });
  const filas = [fila(1, 'a', null), fila(1, 'b'), fila(1, 'B '), { ...fila(1, 'flete', null), esCostoAdicional: true }];
  const a = alertasIntegridad(estado(filas), referenciaIntegridad(i));
  assert.deepEqual(a.map(x => x.corto), ['1 ítem(s) sin cantidad', '1 fila(s) repetida(s)']);
});

test('una fila por cada ítem de MP (2585-174, 3017-105): no inventa líneas faltantes', () => {
  const i = informe({ productos: { conteo_cruzado: { declarado: 3, api_lineas: 3 } }, manifiesto_productos: [{}, {}, {}] });
  assert.deepEqual(alertasIntegridad(estado([fila(1, 'a'), fila(1, 'b'), fila(1, 'c')]), referenciaIntegridad(i)), []);
});
