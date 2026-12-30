import test from 'node:test';
import assert from 'node:assert/strict';
import { coincideOrden, coincidePago } from '../buscar-pagos-core';

const p = { proveedorNombre: 'Ingeniería Integral Ltda.', proveedorRut: '77.634.159-2', ocFolio: '4189', codigo: '727202-72-LP26', licitacion: 'ADQUISICIÓN DE EQUIPOS', razon: 'Procesar despacho', creadoPorNombre: 'María Elena', monto: 3284400, pagado: 3000000, oc: { facturas: ['555'] } };
test('busca por cualquier dato, sin tildes ni puntos', () => {
  for (const t of ['', '  ', 'ingenieria', 'INTEGRAL ltda', 'oc 4189', 'factura 555', '77634159', '77.634.159-2', '727202-72', 'adquisicion', 'maria', '$284.400', '3284400', 'integral 4189']) assert.ok(coincidePago(p, t), t);
});
test('todas las palabras tienen que estar', () => {
  for (const t of ['hoffens', 'integral 4190', '999', '$', '-- x']) assert.equal(coincidePago(p, t), false, t);
  assert.ok(coincidePago({ ...p, oc: null, proveedorNombre: null }, '4189'));
});
test('busca una orden aunque nadie la haya mandado a pago', () => {
  const o = { folio: '4186', proveedor: 'EMESA S A', debido: 5789202, pagado: 0, falta: 5789202, enBanco: 0, porRevisar: 0, cuenta: true, pagos: [] }, l = { codigo: '727202-72-LP26', licitacion: 'ADQUISICIÓN DE EQUIPOS' };
  for (const t of ['emesa', 'oc 4186', '5.789.202', '727202-72', 'adquisicion']) assert.ok(coincideOrden(o, l, t), t);
  assert.equal(coincideOrden(o, l, 'hoffens'), false);
});
