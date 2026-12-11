// Tests de los arreglos del Auditor de 1434-38-LE26 (dic-2026): ficha por link, PDF como link, compromisos y preguntas de respaldo.
// Correr con: npx tsx --test app/lib/__tests__/auditor-ficha-link.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  esEnlaceDeFicha, esLinkDeArchivo, fichaCitaElModeloEnElNombre, esCompromisoDelOferente, preguntaCubreRequisito, preguntaDeRequisito,
} from '../auditor-opciones-core';
import { parsearSalidaV3, construirResultadoTecnico, type RequisitoV3, type OpcionParaV3 } from '../auditor-comparador-v3-core';

test('esEnlaceDeFicha: reconoce un adjunto de WordPress con «ficha técnica» y descarta políticas', () => {
  assert.equal(esEnlaceDeFicha('https://tienda.cl/?attachment_id=4112', 'FICHA TÉCNICA HY1200RV'), true);
  assert.equal(esEnlaceDeFicha('https://tienda.cl/politica-de-privacidad', 'Política de privacidad'), false);
});

test('esEnlaceDeFicha: descarta los PDF de la tienda que salen en todas sus páginas (3017-105-LE26)', () => {
  assert.equal(esEnlaceDeFicha('https://www.easy.cl/files/protocolo-ingreso-mascotas-easy.pdf', ''), false);
  assert.equal(esEnlaceDeFicha('https://www.easy.cl/files/cencosud_codigo_digital_espanol.pdf', 'Código de ética'), false);
  assert.equal(esEnlaceDeFicha('https://www.sodimac.cl/static/Guia_como_calcular_m2.pdf', ''), false);
  assert.equal(esEnlaceDeFicha('https://vitel.cl/media/ficha-luminaria-60w.pdf', 'Descargar ficha'), true);
});

test('esLinkDeArchivo', () => {
  assert.equal(esLinkDeArchivo('https://x.cl/f/ficha.pdf'), true);
  assert.equal(esLinkDeArchivo('https://x.cl/f/ficha.PDF?v=2'), true);
  assert.equal(esLinkDeArchivo('https://x.cl/producto/refri'), false);
});

test('fichaCitaElModeloEnElNombre: solo si la ficha no trae modelo y el archivo nombra el de la opción', () => {
  const op = { modelo: 'HY1200RV', sku: null };
  assert.equal(fichaCitaElModeloEnElNombre('FT-HY1200RV-RAC-Chile.pdf', op, { modelo: '' } as any), true);
  assert.equal(fichaCitaElModeloEnElNombre('FT-OTRO.pdf', op, { modelo: '' } as any), false);
  assert.equal(fichaCitaElModeloEnElNombre('FT-HY1200RV.pdf', op, { modelo: 'ZZ99' } as any), false);
});

test('esCompromisoDelOferente', () => {
  assert.equal(esCompromisoDelOferente('Incluye despacho, instalación y puesta en marcha.'), true);
  assert.equal(esCompromisoDelOferente('Alimentación eléctrica: 220 V / 50 Hz.'), false);
});

test('preguntaCubreRequisito / preguntaDeRequisito', () => {
  assert.equal(preguntaCubreRequisito(['¿Su alimentación es 220 V / 50 Hz?'], 'Alimentación eléctrica: 220 V / 50 Hz.'), true);
  assert.equal(preguntaCubreRequisito(['¿Cuál es el color?'], 'Alimentación eléctrica: 220 V / 50 Hz.'), false);
  assert.match(preguntaDeRequisito('Descongelamiento automático'), /^¿Nos confirman por escrito que cumple: .*\?$/);
});

const REQ: RequisitoV3[] = [
  { n: 1, texto: 'Descongelamiento automático', fuente: 'Bases', criticidad: 'INADMISIBLE' },
  { n: 2, texto: 'Incluye despacho, instalación y puesta en marcha.', fuente: 'Bases', criticidad: 'INADMISIBLE' },
];
const OPC: OpcionParaV3[] = [{ opcionId: 7, marca: 'Hyundai', modelo: 'HY1200RV', proveedor: 'RAC', proveedorRut: null, docs: [{ texto: 'ficha', tipo: 'ficha' }] }];

test('parsearSalidaV3: pregunta por lo pendiente del producto, no por compromisos propios', () => {
  const salida = { lineas: [{ productos: [{ producto_id: '7', celdas: [{ n: 1, estado: 'FALTA_DATO' }, { n: 2, estado: 'FALTA_DATO' }, ] }] }] } as any;
  // una celda con dato para que no cuente como «sin ficha»
  salida.lineas[0].productos[0].celdas.push({ n: 3, estado: 'CUMPLE', dato_ofertado: 'x' });
  const reqs = [...REQ, { n: 3, texto: 'Tipo de gas R600a', fuente: 'Bases', criticidad: 'NO_INADMISIBLE' as any }];
  const m = parsearSalidaV3(salida, reqs, OPC);
  const q = m.get(7)!.preguntas;
  assert.equal(q.length, 1);
  assert.match(q[0], /Descongelamiento/);
});

test('construirResultadoTecnico: el compromiso nuestro tiene su propia ruta de cierre', () => {
  const salida = { lineas: [{ productos: [{ producto_id: '7', celdas: [{ n: 1, estado: 'CUMPLE', dato_ofertado: 'sí' }] }] }] } as any;
  const m = parsearSalidaV3(salida, REQ, OPC);
  const r = construirResultadoTecnico({ version: 'v3.0', requisitos: REQ, opcion: m.get(7)!, motor: 't' });
  assert.match(r.filas[1].rutaCierre, /compromiso nuestro/);
});
