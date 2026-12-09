// La extensión de Chrome (extension-mp/) NUNCA debe avanzar de paso, guardar, salir, firmar ni enviar la oferta.
//   npx tsx --test app/lib/__tests__/extension-mp-segura.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.cwd(), 'extension-mp');
const content = readFileSync(join(dir, 'content.js'), 'utf8');
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
// El código sin comentarios, para no confundir lo que se dice con lo que se hace.
const codigo = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

test('no toca los botones de navegación ni de envío de Mercado Público', () => {
  for (const prohibido of ['btnNext', 'btnPrevious', 'btnSalir', 'btnSave', 'btnGuardar', 'trvWizard', '__doPostBack', 'Declarar', 'Confirmar e Ingresar', 'hlHow']) {
    assert.ok(!codigo.includes(prohibido), `content.js no debe usar «${prohibido}»`);
  }
});

test('solo hace clic en las opciones Sí/No oferto y en la flecha de subir un archivo', () => {
  const clics = [...codigo.matchAll(/\.click\(\)/g)].length;
  assert.equal(clics, 2, 'los únicos clics son marcar() y la subida de un anexo');
  assert.match(codigo, /const marcar = |function marcar\(/);
  assert.match(codigo, /marcar\(d\.getElementById\(f\.k \+ 'rblBids_[01]'\)\)/);
});

test('no maneja contraseñas ni la Clave Única', () => {
  assert.ok(!/password|clave\s*unica|claveunica|type=["']password/i.test(codigo));
});

test('el manifiesto limita los sitios y no pide permisos de más', () => {
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.deepEqual(manifest.host_permissions, ['https://www.mercadopublico.cl/*', 'https://licitank.cl/*', 'https://*.r2.dev/*']);
  assert.equal(manifest.manifest_version, 3);
});
