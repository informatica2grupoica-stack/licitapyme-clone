import test from 'node:test';
import assert from 'node:assert/strict';
import { coincidePago } from '../buscar-pagos-core';

const p = { proveedorNombre: 'Ingeniería Integral Ltda.', proveedorRut: '77.634.159-2', ocFolio: '4189', codigo: '727202-72-LP26', licitacion: 'ADQUISICIÓN DE EQUIPOS', razon: 'Procesar despacho', creadoPorNombre: 'María Elena', monto: 3284400, pagado: 3000000, oc: { facturas: ['555'] } };
test('busca por cualquier dato, sin tildes ni puntos', () => {
  for (const t of ['', '  ', 'ingenieria', 'INTEGRAL ltda', 'oc 4189', 'factura 555', '77634159', '77.634.159-2', '727202-72', 'adquisicion', 'maria', '$284.400', '3284400', 'integral 4189']) assert.ok(coincidePago(p, t), t);
});
test('todas las palabras tienen que estar', () => {
  for (const t of ['hoffens', 'integral 4190', '999', '$', '-- x']) assert.equal(coincidePago(p, t), false, t);
  assert.ok(coincidePago({ ...p, oc: null, proveedorNombre: null }, '4189'));
});
