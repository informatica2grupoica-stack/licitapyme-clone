// Gasto de IA por licitación: de qué licitación es una petición, según su ruta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { licitacionDeRuta } from '../ia-uso';

test('rutas de la API y pantallas de un negocio', () => {
  for (const r of ['/api/negocios/1945/auditor', '/api/compras/1945/parear', '/negocios/1945', '/compras/1945'])
    assert.deepEqual(licitacionDeRuta(r), { negocioId: 1945 }, r);
});

test('rutas con el código de la licitación', () => {
  assert.deepEqual(licitacionDeRuta('/api/licitacion-viabilidad-ia/2446-307-LE26'), { codigo: '2446-307-LE26' });
  assert.deepEqual(licitacionDeRuta('/api/licitacion/1274285-66-L126/chat'), { codigo: '1274285-66-L126' });
  assert.deepEqual(licitacionDeRuta('/licitacion/3712-74-lp26'), { codigo: '3712-74-LP26' });
});

test('un id que no es de un negocio no se confunde con uno', () => {
  for (const r of ['/api/compras/proveedores/12/compras-obuma', '/api/compras/tarea/33', '/api/negocios', '/admin/gasto-ia', '/api/chat-global', '', '/%E0%A4%A'])
    assert.equal(licitacionDeRuta(r), null, r);
});
