import test from 'node:test';
import assert from 'node:assert/strict';
import { negocioQueModifica, puedeModificarAjeno, veOrdenesComoCliente } from '../accesos-cliente-core';
import { PERFILES, permisosDePerfil, perfilPorId } from '../equipo-permisos';
import { MODULOS_DEL_PLAN } from '../modulos';

const de = (id: string) => permisosDePerfil(perfilPorId(id)!, MODULOS_DEL_PLAN.PRO);

test('perfil Consulta no modifica negocios ajenos; Gestor sí; Analista y Externo tampoco', () => {
  assert.equal(puedeModificarAjeno(de('consulta')), false);
  assert.equal(puedeModificarAjeno(de('analista')), false);
  assert.equal(puedeModificarAjeno(de('externo')), false);
  assert.equal(puedeModificarAjeno(de('gestor')), true);
  assert.equal(PERFILES.length, 5);
});

test('qué peticiones cuentan como modificar un negocio', () => {
  assert.equal(negocioQueModifica('/api/negocios/12/comentarios', 'POST'), 12);
  assert.equal(negocioQueModifica('/api/negocios/12', 'PATCH'), 12);
  assert.equal(negocioQueModifica('/api/negocios/12/comercial/costeo', 'DELETE'), 12);
  assert.equal(negocioQueModifica('/api/negocios/12/comentarios', 'GET'), null);
  assert.equal(negocioQueModifica('/api/negocios', 'POST'), null);
  assert.equal(negocioQueModifica('/api/negocios/12/comercial/costeo-editor/exportar-excel', 'POST'), null);
});

test('órdenes de compra: Gestor y Consulta de una empresa-cliente las ven; Analista no; en ICA no cambia nada', () => {
  assert.equal(veOrdenesComoCliente(4, de('gestor')), true);
  assert.equal(veOrdenesComoCliente(4, de('consulta')), true);
  assert.equal(veOrdenesComoCliente(4, de('analista')), false);
  assert.equal(veOrdenesComoCliente(1, { ver_otros_negocios: true }), false);
});

test('el Gestor recibe Descartadas, Historial y Empresas', () => {
  const p = de('gestor');
  for (const k of ['ver_descartadas', 'ver_historial', 'config_empresa']) assert.ok(p[k], k);
});
