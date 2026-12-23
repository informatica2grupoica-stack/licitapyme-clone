// Hojas leídas a medias (23-dic-2026, 2446-384-LE26): GLM-OCR devolvió solo la tabla de tallas y perdió las exigencias del pantalón y las botas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completarPaginasPobres, juntarLecturas, letrasLeidas, leyoPoco } from '../ocr-paginas-respaldo';
import { evaluarCoberturaLectura, faltaSegundaLectura, paginasLeidasAMedias, resumirCobertura } from '../lectura-documentos';
import { validarInformeViabilidad } from '../validador-viabilidad';
import { productosSinCaracteristicas } from '../auditor-tecnico-core';
import { construirResultadoTecnico, estadoDeProducto, parsearSalidaV3, type GuardadaV3 } from '../auditor-comparador-v3-core';

const PARRAFO = 'Pantalon tecnico de proteccion para motociclista con certificacion EN 17092 y tejido exterior laminado totalmente elastico o equivalente ';
async function pdfConTexto(paginas: string[][]): Promise<Buffer> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (const lineas of paginas) { const p = d.addPage([612, 792]); lineas.forEach((l, i) => p.drawText(l, { x: 40, y: 740 - i * 16, size: 9, font: f })); }
  return Buffer.from(await d.save());
}
const LLENA = Array.from({ length: 12 }, () => PARRAFO.slice(0, 110));
async function conClave<T>(f: () => Promise<T>): Promise<T> {
  const antes = process.env.ZAI_API_KEY; process.env.ZAI_API_KEY = 'x';
  try { return await f(); } finally { if (antes == null) delete process.env.ZAI_API_KEY; else process.env.ZAI_API_KEY = antes; }
}

test('solo se vuelve a leer la hoja que trajo mucho menos texto que el que se ve', () => conClave(async () => {
  const buf = await pdfConTexto([LLENA, LLENA, []]);
  let veces = 0;
  const texto = `[[PÁGINA 1]]\n${LLENA.join('\n')}\n\n[[PÁGINA 2]]\n<table><tr><td>Talla</td><td>Cantidad</td></tr><tr><td>XXL</td><td>27</td></tr></table>\n\n[[PÁGINA 3]]\n(página sin texto)`;
  const r = await completarPaginasPobres(buf, texto, undefined, async () => { veces++; return LLENA.join('\n'); });
  assert.equal(veces, 1);
  assert.match(r, /\[\[PÁGINA 2\]\]\nPantalon[\s\S]*<td>XXL<\/td><td>27<\/td>[\s\S]*\[\[PÁGINA 3\]\]\n\(página sin texto\)/, 'quedan las dos lecturas juntas, en su página');
  assert.equal(r.split('[[PÁGINA').length - 1, 3);
  assert.deepEqual(paginasLeidasAMedias(r), []);
}));

test('si la segunda lectura falla, el texto se conserva, queda marcado y se reintenta', () => conClave(async () => {
  const r = await completarPaginasPobres(await pdfConTexto([LLENA]), '[[PÁGINA 1]]\nTalla M', undefined, async () => { throw new Error('caído'); });
  assert.match(r, /Talla M/); assert.deepEqual(paginasLeidasAMedias(r), [1]); assert.equal(faltaSegundaLectura(r), true);
}));

test('si con las dos lecturas sigue faltando, se avisa pero no se repite para siempre', () => conClave(async () => {
  const r = await completarPaginasPobres(await pdfConTexto([LLENA]), '[[PÁGINA 1]]\nTalla M', undefined, async () => 'Talla M cantidad dos unidades');
  assert.deepEqual(paginasLeidasAMedias(r), [1]); assert.equal(faltaSegundaLectura(r), false);
}));

test('en un PDF mixto solo se revisan las hojas leídas con OCR', () => conClave(async () => {
  let veces = 0;
  const t = '[[PÁGINA 1]]\ncorto\n\n[[PÁGINA 2]]\ncorto';
  await completarPaginasPobres(await pdfConTexto([LLENA, LLENA]), t, [2], async () => { veces++; return LLENA.join('\n'); });
  assert.equal(veces, 1);
}));

test('juntar no repite productos: lo que ya está en la lectura completa no se agrega', () => {
  const fila = '<table><tr><td>1</td><td>CASCO PARA MOTORISTA modular color negro mate</td><td>16</td></tr></table>';
  const completa = `BOTAS PARA MOTORISTA cuero natural sin puntera de acero suela antideslizante\n${fila}`;
  assert.equal(juntarLecturas(fila, completa), completa);
  assert.equal(juntarLecturas(completa, fila), completa, 'si la segunda trae menos, manda la primera');
  const otra = juntarLecturas(fila.replace('16', '18'), completa);
  assert.match(otra, /cifras distintas[\s\S]*18/); assert.equal(otra.split('<table').length - 1, 1, 'la cifra distinta va como texto, no como otra fila');
});

test('umbral: una hoja bien leída o con pocas letras no se marca', () => {
  assert.equal(leyoPoco(1000, 1050), false); assert.equal(leyoPoco(1000, 800), false); assert.equal(leyoPoco(150, 0), false);
  assert.equal(leyoPoco(878, 21), true); assert.equal(leyoPoco(1231, 757), true);
  assert.equal(letrasLeidas('<td>a b</td>![](page=0,bbox=[1])'), 2);
});

test('el informe dice qué hojas quedaron a medias y qué productos quedaron sin exigencias', () => {
  const c = evaluarCoberturaLectura([{ nombre: 'Bases.pdf', categoria: 'BASES_TECNICAS', texto: `[[PÁGINA 5]]\n[LECTURA_PARCIAL: en esta hoja se ve más texto que el leído — revisar la hoja original]\n${PARRAFO}` }]);
  assert.deepEqual(c.parciales, [{ nombre: 'Bases.pdf', paginas: [5] }]); assert.match(resumirCobertura(c), /a medias: Bases\.pdf pág\. 5/);
  const inf = { _schema: 'v4', _cobertura_lectura: c, productos: { items: [{ linea: 'L1', nombre: 'CASCO', caracteristicas: ['a', 'b', 'c'] }, { linea: 'L2', nombre: 'BOTAS', caracteristicas: [] }] } };
  const h = validarInformeViabilidad(inf).hallazgos;
  assert.match(h.find(x => x.regla === 'V-28')!.mensaje, /Bases\.pdf.*5/); assert.match(h.find(x => x.regla === 'V-29')!.mensaje, /BOTAS/);
  assert.deepEqual(productosSinCaracteristicas({ productos: { items: [{ nombre: 'Clavo 2"' }, { nombre: 'Martillo' }] } }), [], 'una lista de ferretería solo con nombres no es sospechosa');
});

const REQ = [{ n: 1, texto: 'PANTALON PARA MOTORISTAS', fuente: 'x', criticidad: 'INADMISIBLE' as const }];
const SALIDA = { lineas: [{ productos: [{ producto_id: 'P1', celdas: [{ n: 1, estado: 'CUMPLE', dato_ofertado: 'Pantalón TourLine', cita: 'Pantalón TourLine' }] }] }] };
const OP = { opcionId: 1, marca: 'TourLine', modelo: null, proveedor: 'P', proveedorRut: null, docs: [{ texto: 'Pantalón TourLine $90.000', tipo: 'cotizacion_formal' }] };
const resultado = (g: ReturnType<typeof parsearSalidaV3>, conf = new Map()) => construirResultadoTecnico({ version: 'v3.0', requisitos: REQ, opcion: g.get(1)!, motor: 'x' } as GuardadaV3, conf);

test('Auditor: sin ficha no hay «Cumple», y se pide la ficha', () => {
  const g = parsearSalidaV3(SALIDA as any, REQ, [{ ...OP, tieneFicha: false }]);
  const r = resultado(g);
  assert.equal(r.estado, 'CON_PENDIENTES'); assert.equal(r.sinFicha, true); assert.match(r.bloqueos[0].salida, /ficha técnica o el link/);
  assert.match(g.get(1)!.preguntas[0], /ficha técnica/);
  assert.equal(resultado(parsearSalidaV3(SALIDA as any, REQ, [{ ...OP, tieneFicha: true }])).estado, 'CUMPLE');
});

test('Auditor: si de las bases solo se tiene el nombre queda pendiente, y el EM lo puede cerrar', () => {
  const g = parsearSalidaV3(SALIDA as any, REQ, [{ ...OP, tieneFicha: true }], true);
  const r = resultado(g);
  assert.equal(r.estado, 'CON_PENDIENTES'); assert.equal(r.sinFicha, false); assert.match(r.bloqueos[0].salida, /solo se tiene el nombre/);
  assert.equal(estadoDeProducto(g.get(1)!.celdas, new Map([[1, { por: 'EM', at: '' }]])), 'CUMPLE');
});
