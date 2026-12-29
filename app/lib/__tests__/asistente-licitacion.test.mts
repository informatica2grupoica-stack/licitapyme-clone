import test from 'node:test';
import assert from 'node:assert/strict';
import { TROZO, buscarEnFuentes, costoConCache, montosARevisar, fuentesDeAnalisis, leerFuente, paginaEn, plano } from '../asistente-licitacion-core';

const bases = { nombre: 'bases_administrativas.pdf', texto: `[[PÁGINA 1]]\n${'Texto general de la licitación. '.repeat(60)}\n[[PÁGINA 2]]\n${'Otros antecedentes. '.repeat(60)}GARANTÍA de seriedad de la oferta: $500.000.` };

test('plano conserva el largo, también con tildes, ñ y símbolos', () => {
  for (const s of ['Garantía N° 5 — Ñuñoa', 'İ ﬁ ½ €', '']) assert.equal(plano(s).length, s.length);
  assert.equal(plano('GARANTÍA'), 'garantia');
});

test('buscar encuentra sin tildes y dice la página', () => {
  const [h] = buscarEnFuentes([{ nombre: 'otro', texto: 'oferta económica' }, bases], 'garantia seriedad oferta');
  assert.equal(h.fuente, bases.nombre);
  assert.equal(h.pagina, 2);
  assert.match(h.texto, /\$500\.000/);
  assert.deepEqual(buscarEnFuentes([bases], 'de la que'), []);
  assert.deepEqual(buscarEnFuentes([bases], 'autoclave'), []);
});

test('un documento largo se lee completo por partes', () => {
  const texto = 'x'.repeat(TROZO * 2 + 7);
  let leido = '', desde: number | null = 0;
  while (desde !== null) { const r: { texto: string; sigue_desde: number | null } = leerFuente([{ nombre: 'Bases', texto }], 'bases', desde)!; leido += r.texto; desde = r.sigue_desde; }
  assert.equal(leido, texto);
  assert.equal(leerFuente([bases], 'no existe', 0), null);
  assert.equal(paginaEn('sin marcas', 3), null);
});

test('la viabilidad queda por secciones, entera, y el costeo crudo no entra', () => {
  const informe = { _informe_ia_v3: { _schema: 'x', productos: ['a'.repeat(90_000)], multas: [{ monto: '1 UTM' }] } };
  const f = fuentesDeAnalisis(`[[ANÁLISIS: VIABILIDAD (generada 2026-12-28)]]\nTIPO DE ADJUDICACIÓN: total\n${JSON.stringify(informe)}\n\n[[ANÁLISIS: COSTEO GUARDADO (modalidad x)]]\n{"margen":1}\n\n[[ANÁLISIS: FORO]]\n[1]`);
  assert.deepEqual(f.map(x => x.nombre.replace(/^VIABILIDAD \([^)]*\) · /, '')), ['tipo de adjudicación', 'productos', 'multas', 'FORO']);
  assert.ok(f[1].texto.length > 90_000);
});

test('costo: el caché vale menos y sobre 100.000 tokens se paga 5 veces', () => {
  assert.equal(costoConCache({ input_tokens: 1000, output_tokens: 1000 }).usd, 0.0006);
  assert.equal(costoConCache({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 100_000 }).usd, 0.001);
  assert.ok(Math.abs(costoConCache({ input_tokens: 200_000, output_tokens: 0 }).usd - 0.1) < 1e-9);
});

test('cada monto de la respuesta se pone junto a su texto; el que no existe se avisa', () => {
  const r = montosARevisar('Línea 4: $1.027.446 y $9.999.999; línea 1: $1.027.446', 'Herramientas manuales $1.027.446 IVA inc. {"neto":863400}');
  assert.equal(r.split('\n').length, 2);
  assert.match(r, /1\.027\.446: «…Herramientas manuales/);
  assert.match(r, /9\.999\.999: NO aparece/);
  assert.match(montosARevisar('$863.400 neto', '{"neto":863400}'), /neto/);
  assert.equal(montosARevisar('Cierra el 5 de enero, pág. 12', 'x'), '');
});
