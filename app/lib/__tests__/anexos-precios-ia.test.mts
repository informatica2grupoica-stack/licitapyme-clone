// Regresión del respaldo de PRECIOS del Anexo Creator (anexos-precios-ia.ts) — funciones puras,
// sin llamar a la IA. Cubre los dos casos reales documentados en el propio archivo:
//   - normalizarParaMatchExacto: ceros finales en decimales ("0,1" vs "0,10" — MISMO espesor).
//   - compartenPalabra: guard de coherencia que evitó el cruce real "TRAZADO Y NIVELES" ↔ "NIVEL
//     DE ALUMINIO" (1738-18-LE26) solo por compartir la palabra "nivel"/"niveles".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarParaMatchExacto, matchExacto, compartenPalabra, palabrasSignificativas } from '../anexos-precios-ia';
import type { ItemCosteoPrecio } from '../motor-comercial';

test('normalizarParaMatchExacto: mayúsculas, comillas de pulgada y espacios dobles no rompen el match', () => {
  assert.equal(
    normalizarParaMatchExacto('Guantes de Cuero  Reforzado'),
    normalizarParaMatchExacto('guantes de cuero reforzado'),
  );
  assert.equal(normalizarParaMatchExacto(`Perno 3/4´`), normalizarParaMatchExacto(`Perno 3/4'`));
});

test('normalizarParaMatchExacto: un cero final en un decimal no cambia el valor (regresión 1738-18-LE26, e:0,1 vs e:0,10)', () => {
  assert.equal(normalizarParaMatchExacto('HORMIGÓN G-25 e:0,1 METROS'), normalizarParaMatchExacto('HORMIGÓN G-25 e:0,10 METROS'));
  // Un cero que SÍ es la parte significativa (no un simple relleno a la derecha) no se toca.
  assert.notEqual(normalizarParaMatchExacto('e:0,1 METROS'), normalizarParaMatchExacto('e:0,01 METROS'));
});

test('matchExacto: cruza por texto normalizado y separa la etiqueta de "— Precio unitario"', () => {
  const items: ItemCosteoPrecio[] = [
    { descripcion: 'FIERRO Ø 12 ESTRIADO', precioUnitario: 5000, unidad: 'UN', cantidad: 1 },
  ];
  const { matches, sinResolver } = matchExacto(['FIERRO Ø 12 ESTRIADO — Precio unitario', 'MOLDAJE'], items);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].precioUnitario, 5000);
  assert.deepEqual(sinResolver, ['MOLDAJE']);
});

test('matchExacto: sin ningún ítem que calce, todo queda sin resolver (nunca inventa)', () => {
  const items: ItemCosteoPrecio[] = [{ descripcion: 'CASCO DE SEGURIDAD', precioUnitario: 3000, unidad: 'UN', cantidad: 1 }];
  const { matches, sinResolver } = matchExacto(['GUANTES DE LÁTEX'], items);
  assert.equal(matches.length, 0);
  assert.deepEqual(sinResolver, ['GUANTES DE LÁTEX']);
});

test('palabrasSignificativas: descarta conectores y palabras cortas', () => {
  const p = palabrasSignificativas('el TRAZADO y los NIVELES de la obra');
  assert.ok(p.has('trazado'));
  assert.ok(p.has('niveles'));
  assert.ok(!p.has('el'), 'conector "el" no debe quedar');
  assert.ok(!p.has('y'), 'conector "y" no debe quedar');
  assert.ok(!p.has('de'), 'conector "de" no debe quedar');
});

test('compartenPalabra: descarta el cruce real "TRAZADO Y NIVELES" ↔ "NIVEL DE ALUMINIO" (regresión 1738-18-LE26)', () => {
  // "TRAZADO Y NIVELES" (partida de mano de obra, ni siquiera está en el costeo real) no comparte
  // ninguna palabra significativa de ≥3 letras con "NIVEL DE ALUMINIO 48\" GRIS STANLEY" salvo el
  // singular/plural de "nivel" — distinto texto exacto, así que compartenPalabra debe rechazarlo.
  assert.equal(compartenPalabra('TRAZADO Y NIVELES', 'NIVEL DE ALUMINIO 48" GRIS STANLEY'), false);
});

test('compartenPalabra: acepta cuando SÍ hay una palabra real en común (mismo ítem, redactado distinto)', () => {
  assert.equal(compartenPalabra('Casco de seguridad', 'Casco de seguridad industrial Bullard'), true);
});

// ── 2723-79-LE26 (Buin): el costeo guarda «<producto> - <modelo>» y otra puntuación; sin IA el unitario quedaba vacío.
import { matchPorSimilitud } from '../anexos-precios-ia';
test('matchPorSimilitud: el mismo ítem con «- modelo» del costeo y otra puntuación se resuelve sin IA', () => {
  const items = [
    { descripcion: 'BASURERO MODELO ALAMEDA (OCTAGONAL) CON ESCUDO MUNICIPAL ADOSADO POR AMBOS LADOS EN SCROLL EN FE.MACIZO - Modelo Alameda (Octagonal)', precioUnitario: 275500, unidad: 'unidades', cantidad: 24 },
    { descripcion: 'ESCAÑO ANTIVANDÁLICO DE HORMIGÓN PULIDO GRIS SIMILAR A MODELO ALERCE INCLUSIVO - Similar a modelo Alerce Inclusivo', precioUnitario: 303050, unidad: 'unidades', cantidad: 36 },
  ];
  const r = matchPorSimilitud([
    'Basurero modelo alameda (octagonal) con escudo municipal adosado por ambos lados en scroll en fe. Macizo — Valor Neto Unitario',
    'Escaño antivandálico de hormigón pulido gris similar a modelo alerce inclusivo — Valor Neto Unitario',
  ], items);
  assert.deepEqual(r.matches.map(m => m.precioUnitario), [275500, 303050]);
  assert.equal(r.sinResolver.length, 0);
});

test('matchPorSimilitud: nunca adivina — medida distinta, dos candidatos o un ítem ajeno quedan sin resolver', () => {
  const items = [
    { descripcion: 'ESCAÑO DE HORMIGÓN 180 CM CON RESPALDO - Alerce', precioUnitario: 300000, unidad: 'u', cantidad: 5 },
    { descripcion: 'ESCAÑO DE HORMIGÓN 150 CM CON RESPALDO - Alerce', precioUnitario: 250000, unidad: 'u', cantidad: 5 },
  ];
  // 160 cm no está en ninguno: no se elige el «más parecido».
  assert.equal(matchPorSimilitud(['Escaño de hormigón 160 cm con respaldo — Valor Unitario'], items).matches.length, 0);
  // La medida exacta sí lo resuelve, sin confundirlo con el otro.
  assert.equal(matchPorSimilitud(['Escaño de hormigón 150 cm con respaldo — Valor Unitario'], items).matches[0]?.precioUnitario, 250000);
  // Un ítem que no está en el costeo.
  assert.equal(matchPorSimilitud(['Mesa de comedor de madera maciza — Valor Unitario'], items).matches.length, 0);
  // Dos ítems que calzan igual en el costeo = ambiguo.
  const doble = [items[0], { ...items[0], descripcion: 'ESCAÑO DE HORMIGÓN 180 CM CON RESPALDO - Otro', precioUnitario: 1 }];
  assert.equal(matchPorSimilitud(['Escaño de hormigón 180 cm con respaldo — Valor Unitario'], doble).matches.length, 0);
});

// ── Filas con el mismo nombre genérico (1274285-66-L126, Anexo 5: «Tornillos» en cinco filas) ──
import { matchearFilasDePrecio } from '../anexos-precios-ia';
const it = (descripcion: string, precioUnitario: number, cantidad: number): ItemCosteoPrecio => ({ descripcion, precioUnitario, unidad: 'UN', cantidad });
const TORNILLOS = [it('Tornillos concreto de 8"', 255, 100), it('Tornillos hilo grueso de madera', 34, 100), it('Tornillos roscalata', 20, 50)];
const filaT = (cantidad: number) => ({ etiqueta: 'Tornillos — Precio unitario', cantidad });

test('matchearFilasDePrecio: el mismo nombre en varias filas toma el precio de cada ítem, en orden', async () => {
  const r = await matchearFilasDePrecio([filaT(100), filaT(100), filaT(50)], TORNILLOS);
  assert.deepEqual(r.map(m => m?.precioUnitario), [255, 34, 20]);
});

test('matchearFilasDePrecio: si falta un ítem o la cantidad no calza, las repetidas quedan pendientes', async () => {
  assert.deepEqual(await matchearFilasDePrecio([filaT(100), filaT(100), filaT(50)], TORNILLOS.slice(1)), [null, null, null]);
  assert.deepEqual(await matchearFilasDePrecio([filaT(50), filaT(100), filaT(100)], TORNILLOS), [null, null, null]);
});

test('matchearFilasDePrecio: «Puerta» no se confunde con el riel ni el marco de la puerta', async () => {
  const f = { etiqueta: 'Puerta — Precio unitario', cantidad: 1 };
  const items = [it('Puerta corredera pino 90x200 cm', 64304, 1), it('Riel superior de puerta corredera', 9000, 1), it('1 puerta de 80 cm', 27689, 1), it('Marco de puerta', 12000, 1)];
  assert.deepEqual((await matchearFilasDePrecio([f, f], items)).map(m => m?.precioUnitario), [64304, 27689]);
});

test('matchearFilasDePrecio: nombre corto con un solo ítem posible y la misma cantidad se resuelve sin IA', async () => {
  const items = [it('Planchas: Plancha de terciado 12 mm', 19936, 4), it('Plancha terciado 244x122x6 mm', 16317, 1), it('Plancha zinc 3 m', 9000, 4), it('Volcanita ST 10 mm', 7000, 2)];
  const r = await matchearFilasDePrecio([{ etiqueta: 'Planchas — Precio unitario', cantidad: 4 }, { etiqueta: 'Plancha Terciado — Precio unitario', cantidad: 1 }, { etiqueta: 'Plancha zinc — Precio unitario', cantidad: 4 }, { etiqueta: 'Volcanitas — Precio unitario', cantidad: 2 }], items);
  assert.deepEqual(r.map(m => m?.precioUnitario), [19936, 16317, 9000, 7000]);
});

test('matchearFilasDePrecio: la misma fila impresa dos veces (un solo ítem) lleva el mismo precio', async () => {
  const f = { etiqueta: 'MOLDAJE — Precio unitario', cantidad: 4 };
  assert.deepEqual((await matchearFilasDePrecio([f, f], [it('Moldaje', 900, 4)])).map(m => m?.precioUnitario), [900, 900]);
});

test('«de preferencia» y «o similar calidad» ↔ «o equivalente técnico» no impiden cruzar el mismo producto (3797-59-LE26)', async () => {
  const items = [
    { descripcion: 'Basurero, modelo TOR, marca Novatilu, Ref. UP21PT o superior calidad - Novatilu', precioUnitario: 954927, unidad: 'unidad', cantidad: 14 },
    { descripcion: 'Bicicletero, modelo "Moscú" de 180 cm, marca PlayPlaza o equivalente técnico - PlayPlaza (o equivalente técnico)', precioUnitario: 381958, unidad: 'unidad', cantidad: 7 },
  ];
  const r = await matchearFilasDePrecio([
    { etiqueta: 'Basurero, de preferencia, modelo TOR, marca Novatilu, Ref. UP21PT o superior calidad — VALOR CON IVA', cantidad: 14 },
    { etiqueta: 'Bicicletero, de preferencia,  modelo “Moscú” de 180 cm, marca Playplaza o similar calidad. — VALOR CON IVA', cantidad: 7 },
  ], items);
  assert.deepEqual(r.map(m => m?.precioUnitario), [954927, 381958]);
});

test('filas en el mismo orden y cantidades del costeo se cruzan por su lugar, sin IA (2408-179-LE26)', async () => {
  const items = [['Set de plumón 1 plaza', 150, 10], ['Set de plumón 2 plazas', 100, 20], ['Frazada', 300, 30]].map(([descripcion, cantidad, precioUnitario]) => ({ descripcion, cantidad, precioUnitario, unidad: null })) as ItemCosteoPrecio[];
  const filas = [['Set plumón 1 plaza debe incluir sábanas y funda', 150], ['Set plumón 2 plazas debe incluir sábanas y funda', 100], ['Frazada polar hipoalergénica', 300]].map(([t, cantidad]) => ({ etiqueta: `${t} — UNITARIO NETO`, cantidad: cantidad as number }));
  assert.deepEqual((await matchearFilasDePrecio(filas, items)).map(m => m?.precioUnitario), [10, 20, 30]);
});
