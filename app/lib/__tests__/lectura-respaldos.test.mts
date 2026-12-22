// Respaldos de lectura (21-dic-2026): lista del costeo sin IA, páginas releídas como imagen y formatos nuevos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listaSinIA } from '../costeo-lista-sin-ia';
import { leerPaginasConRespaldo } from '../ocr-paginas-respaldo';
import { rellenarHuecos, paginasConHueco } from '../zai-ocr';
import { esFormatoLegible } from '../lectura-documentos';
import { validarCosteo, listaCorroborada, listasAparte } from '../costeo-validacion';
import { modalidadSinIA } from '../modalidad-costeo';
import { decidirAdjudicacion, marcarEvidenciasQueCuentan } from '../viabilidad-v4/adjudicacion';
import * as cv from '../cv/v4/adjudicacion';

const tabla = (n: number) => `<table><tr><td>N°</td><td>Producto</td><td>Unidad</td><td>Cantidad</td></tr>${Array.from({ length: n }, (_, i) =>
  `<tr><td>${i + 1}</td><td>Martillo carpintero modelo ${String.fromCharCode(65 + i)}</td><td>Unidad</td><td>${(i + 2) * 5}</td></tr>`).join('')}</table>`;
const MP = [{ NombreProducto: 'Barreras', Descripcion: 'Barrera metálica de seguridad', Cantidad: 40, UnidadMedida: 'Metro' }, { NombreProducto: 'Grava', Descripcion: '', Cantidad: 3000 }];

test('sin IA: la tabla de los documentos manda sobre Mercado Público, con sus cantidades', () => {
  const r = listaSinIA('1-1-LE26', [{ nombre: 'Anexo económico.pdf', categoria: 'ANEXOS_ECONOMICOS', texto: tabla(12) }], MP)!;
  assert.notEqual(r.origen, 'mercado_publico');
  assert.equal(r.cantidad, 12);
  assert.deepEqual(r.datos.grupos.flatMap(g => g.items.map(i => i.cantidad)), Array.from({ length: 12 }, (_, i) => (i + 2) * 5));
  assert.match(r.aviso, /sin IA/);
});

test('sin IA y sin tabla: líneas de Mercado Público, y el aviso dice que puede venir resumida', () => {
  const r = listaSinIA('1-1-LE26', [{ nombre: 'Bases.pdf', texto: 'Se requiere la compra según lo indicado en estas bases administrativas.' }], MP)!;
  assert.equal(r.origen, 'mercado_publico');
  assert.deepEqual(r.datos.grupos.flatMap(g => g.items.map(i => [i.linea, i.descripcion, i.cantidad])), [[1, 'Barrera metálica de seguridad', 40], [2, 'Grava', 3000]]);
  assert.match(r.aviso, /resumida/);
});

test('sin IA: si la tabla trae más «líneas» que Mercado Público, va todo en una hoja y no se pierde nada', () => {
  const bloque = (n: number) => `<p>LINEA ${n}</p>${tabla(8)}`;
  const r = listaSinIA('1-1-LE26', [{ nombre: 'Anexo económico.pdf', categoria: 'ANEXOS_ECONOMICOS', texto: bloque(1) + bloque(2) + bloque(3) }], [MP[0]])!;
  assert.equal(r.datos.grupos.length, 1);
  assert.equal(r.datos.grupos[0].items.length, r.cantidad);
});

test('sin IA: no usa documentos propios y sin ninguna fuente devuelve null', () => {
  assert.equal(listaSinIA('1-1-LE26', [{ nombre: 'Oferta económica.pdf', categoria: 'DOCUMENTOS_PROPIOS', texto: tabla(12) }], []), null);
});

async function pdf(paginas: number): Promise<Buffer> {
  const { PDFDocument } = await import('pdf-lib');
  const d = await PDFDocument.create();
  for (let i = 0; i < paginas; i++) d.addPage([200, 200]);
  return Buffer.from(await d.save());
}

test('página que el primer lector no saca, la saca el segundo; la que nadie lee queda fuera (sigue Tesseract)', async () => {
  const antes = process.env.ZAI_API_KEY; process.env.ZAI_API_KEY = 'x';
  try {
    let n = 0;
    const r = await leerPaginasConRespaldo(await pdf(1), [1, 9], [async () => { throw new Error('429'); }, async () => { n++; return 'Precio 60 % · Plazo 40 %'; }]);
    assert.deepEqual([...r], [[1, 'Precio 60 % · Plazo 40 %']]); assert.equal(n, 1);
    assert.equal((await leerPaginasConRespaldo(await pdf(2), [1, 2], [async () => '', async () => { throw new Error('caído'); }])).size, 0);
    assert.deepEqual([...await leerPaginasConRespaldo(await pdf(1), [1], [async () => 'PAGINA_EN_BLANCO'])], [[1, '(página sin texto)']]);
  } finally { if (antes == null) delete process.env.ZAI_API_KEY; else process.env.ZAI_API_KEY = antes; }
});

test('lo no recuperado sigue marcado como hueco y lo leído por GLM no dice «calidad menor»', () => {
  const t = '[[PÁGINA 1]]\n[OCR_NO_DISPONIBLE: x]\n\n[[PÁGINA 2]]\n[OCR_NO_DISPONIBLE: x]';
  const r = rellenarHuecos(t, new Map([[1, 'hola']]), '');
  assert.match(r, /^\[\[PÁGINA 1\]\]\nhola/); assert.deepEqual(paginasConHueco(r), [2]);
});

test('texto, planillas y presentaciones que quedan sin leer cuentan como falla', () => {
  for (const f of ['a.txt', 'a.csv', 'a.ods', 'a.rtf', 'a.pptx']) assert.equal(esFormatoLegible(f), true, f);
  assert.equal(esFormatoLegible('FORMATOS.rar'), false);
});

// ── Por línea o global: la misma regla de la viabilidad ──
const dosLineas = `${[1, 2].map(n => `<p>LINEA ${n}</p>${tabla(8).replaceAll('Martillo', n === 1 ? 'Martillo' : 'Casco')}`).join('')}`;
const economico = (texto: string) => [{ nombre: 'Anexo económico.pdf', categoria: 'ANEXOS_ECONOMICOS', texto }];

test('Mercado Público con 1 línea = global, aunque la tabla venga separada', () => {
  const r = listaSinIA('1-1-LE26', economico(dosLineas), [MP[0]])!;
  assert.equal(r.datos.modalidad, 'suma_alzada'); assert.equal(r.datos.grupos.length, 1); assert.match(r.aviso, /Global\./);
});

test('regla 1: la excepción reconoce «13 líneas» y «dos líneas» solo por la frase (no la leía)', () => {
  const ev = (frase: string) => marcarEvidenciasQueCuentan([{ tipo: 'ADJUDICA_POR_LINEA', origen: 'detector', cita: { documento: '', numeral: '', frase } }]);
  for (const mod of [decidirAdjudicacion, cv.decidirAdjudicacion]) {
    assert.equal(mod(ev('Se licita en 13 líneas, cada línea se adjudica por separado'), 1).resultado, 'POR_LINEAS');
    assert.equal(mod(ev('Son dos líneas y cada línea se adjudica por separado'), 1).resultado, 'POR_LINEAS');
    assert.equal(mod(ev('Se adjudicará por línea'), 1).resultado, 'GLOBAL');
  }
});

test('orden de ofertar todo = global aunque Mercado Público traiga varias líneas', () => {
  const m = modalidadSinIA([{ nombre: 'Bases.pdf', texto: 'El oferente deberá cotizar la totalidad de los productos solicitados, de lo contrario quedará fuera.' }], 5);
  assert.deepEqual([m.resultado, m.porLinea], ['GLOBAL', false]);
});

// ── Ítems repartidos en varios documentos ──
const fuente = (documento: string, base: string, n: number) => ({ documento, items: Array.from({ length: n }, (_, i) => ({ linea: null, nombre: `${base} tipo ${String.fromCharCode(65 + i)}`, cantidad: i + 3 })) });
const costeoDe = (...fs: ReturnType<typeof fuente>[]) => ({ margenVenta: 20, grupos: [{ nombre: 'Costeo', linea: null, filas: fs.flatMap(f => f.items.map((x, i) => ({ item: i + 1, detalle: x.nombre, cantidad: x.cantidad, unidad: 'UN' }))) }] }) as never;

test('costeo repartido en dos anexos: los del anexo chico también se comprueban', () => {
  const a = fuente('Anexo 2.xlsx', 'Pino cepillado', 20), b = fuente('Anexo 1.xlsx', 'Interruptor eléctrico', 6);
  const v = validarCosteo(costeoDe(a, b), [a, b]);
  assert.deepEqual([v.estado, v.comprobados, v.noAparecen.length, v.faltan.length], ['cuadra', 26, 0, 0]);
  // y si el costeo trae uno que ningún documento pide, sigue saliendo
  assert.equal(validarCosteo(costeoDe(a, b, fuente('x', 'Taladro percutor', 1)), [a, b]).noAparecen.length, 1);
});

test('lista que dos documentos traen igual; con cantidades distintas no vale', () => {
  const a = fuente('Bases.pdf', 'Podadora', 5);
  assert.equal(listaCorroborada([a, { ...a, documento: 'Formato.docx' }])?.otro, 'Formato.docx');
  assert.equal(listaCorroborada([a, { documento: 'Formato.docx', items: a.items.map(i => ({ ...i, cantidad: i.cantidad + 1 })) }]), null);
  assert.equal(listasAparte(['Podadora tipo A'], [fuente('Otro.pdf', 'Casco', 6)]).length, 1);
});
