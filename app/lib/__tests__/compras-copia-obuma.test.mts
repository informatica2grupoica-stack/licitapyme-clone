// La copia de proyectos de Obuma: una lectura fallida no reemplaza una buena (falla real del 1-dic-2026, 13:25).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lectorConCopia, fuentesFallidas, textoAvisoLectura, PAUSA_TRAS_FALLA_MS, type MetaLectura, type Lectura } from '../compras-copia-obuma-core';

type R = Lectura<number, MetaLectura>;
const buena = (n = 1): R => ({ proyectos: [n], meta: { completo: true, fuentesConError: [], leidoDeObuma: { oc: 4119, documentos: 17358, proyectos: 221 } } });
// Tal cual quedó guardada el 1-dic: «completo» en true, con la fuente fallida.
const sinCompras = (): R => ({ proyectos: [0], meta: { completo: true, fuentesConError: ['facturas/compras'], leidoDeObuma: { oc: 4119, documentos: 0, proyectos: 221 } } });

function armar(guardadaInicial: (R & { generadoAt: Date }) | null = null) {
  const s = { guardada: guardadaInicial, respuesta: buena() as R, lecturas: 0, guardados: 0, reloj: Date.parse('2026-12-01T16:00:00Z') };
  const listar = lectorConCopia<number, MetaLectura>({
    calcular: async () => { s.lecturas++; return structuredClone(s.respuesta); },
    leer: async () => s.guardada && structuredClone(s.guardada),
    guardar: async (r, generadoAt) => { s.guardados++; s.guardada = { ...structuredClone(r), generadoAt }; },
    viejaMs: 30 * 60_000, ahora: () => s.reloj,
  });
  return { s, listar };
}
const esperarFondo = () => new Promise(r => setTimeout(r, 5));

test('fallan las compras con una copia buena: se conserva y se avisa', async () => {
  const { s, listar } = armar();
  await listar(true);
  s.reloj += 60_000; s.respuesta = sinCompras();
  const r = await listar(true);
  assert.deepEqual(r.proyectos, [1]);
  assert.equal(s.guardados, 1);
  assert.equal(r.meta.incompleta, undefined);
  assert.match(textoAvisoLectura(r.meta)!, /No se pudo leer facturas\/compras.*datos anteriores/);
  // El aviso sigue al entrar de nuevo a la pantalla, y no se guarda dentro de la copia.
  assert.ok((await listar()).meta.fallaUltimaLectura);
  assert.equal(s.guardada!.meta.fallaUltimaLectura, undefined);
});

test('cero documentos sin error también es falla; una fuente de solo nombres no', () => {
  assert.deepEqual(fuentesFallidas({ completo: true, fuentesConError: [], leidoDeObuma: { oc: 10, documentos: 0, proyectos: 3 } }), ['facturas/compras']);
  assert.deepEqual(fuentesFallidas({ completo: true, fuentesConError: ['clientes'] }), []);
  assert.deepEqual(fuentesFallidas({ completo: true, fuentesConError: ['proveedores'] }), ['proveedores']);
});

test('sin copia buena: no se guarda, queda incompleta y no repite la lectura durante la pausa', async () => {
  const { s, listar } = armar();
  s.respuesta = sinCompras();
  const r = await listar();
  assert.equal(r.meta.incompleta, true);
  assert.equal(r.meta.completo, false);
  assert.match(textoAvisoLectura(r.meta)!, /No hay una copia anterior completa/);
  assert.equal(s.guardados, 0);
  await listar(); await listar();
  assert.equal(s.lecturas, 1);
  s.reloj += PAUSA_TRAS_FALLA_MS + 1;
  await listar();
  assert.equal(s.lecturas, 2);
});

test('la siguiente lectura buena se guarda y quita el aviso', async () => {
  const { s, listar } = armar();
  s.respuesta = sinCompras(); await listar();
  s.reloj += 1000; s.respuesta = buena(2);
  const r = await listar(true);
  assert.deepEqual(r.proyectos, [2]);
  assert.equal(textoAvisoLectura(r.meta), null);
  assert.equal(s.guardados, 1);
  assert.equal(textoAvisoLectura((await listar()).meta), null);
});

test('una copia mala ya guardada se vuelve a leer y se reemplaza sola', async () => {
  const { s, listar } = armar({ ...sinCompras(), generadoAt: new Date('2026-12-01T15:59:00Z') });
  s.respuesta = buena(3);
  assert.deepEqual((await listar()).proyectos, [3]);
  assert.equal(s.guardados, 1);
});

test('copia vieja y Obuma fallando: se entrega la copia y no se reintenta en cada visita', async () => {
  const { s, listar } = armar({ ...buena(), generadoAt: new Date('2026-12-01T15:00:00Z') });
  s.respuesta = sinCompras();
  assert.deepEqual((await listar()).proyectos, [1]);
  await esperarFondo();
  assert.deepEqual((await listar()).proyectos, [1]);
  await esperarFondo();
  assert.equal(s.lecturas, 1);
  assert.equal(s.guardados, 0);
});
