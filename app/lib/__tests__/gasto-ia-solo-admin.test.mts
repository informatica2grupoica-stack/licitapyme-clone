// El gasto de IA lo ve solo el rol admin (dueño, 24-dic-2026): ni con «Soporte técnico» ni preguntándole al chat.
//   npx tsx --test app/lib/__tests__/gasto-ia-solo-admin.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SECCIONES } from '../chat-secciones';

const leer = (f: string) => readFileSync(f, 'utf8');

test('toda ruta de gasto de IA exige admin', () => {
  const rutas = (readdirSync('app/api/admin/gasto-ia', { recursive: true }) as string[]).filter(f => f.endsWith('route.ts'));
  assert.ok(rutas.length >= 3);
  for (const f of rutas) {
    const src = leer(`app/api/admin/gasto-ia/${f}`);
    assert.match(src, /if \(!\(await esAdmin\(req\)\)\)/, f);
    assert.doesNotMatch(src, /tienePermiso/, f);
  }
});

test('ningún permiso abre la página ni el menú', () => {
  const permisosDeRuta = leer('proxy.ts').match(/const PERMISO_DE_RUTA_ADMIN[\s\S]*?\n\];/)![0];
  assert.doesNotMatch(permisosDeRuta, /gasto-ia/);
  assert.doesNotMatch(leer('app/components/AppLayout.tsx'), /'\/admin\/gasto-ia':/);
});

test('el chat que lee ia_uso es solo para admin', () => {
  const conGasto = SECCIONES.filter(s => s.tablas.includes('ia_uso'));
  assert.ok(conGasto.length > 0);
  for (const s of conGasto) assert.equal(s.soloAdmin, true, s.id);
});
