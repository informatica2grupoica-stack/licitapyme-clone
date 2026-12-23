import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conMemoriaDePareo } from '../compras-pareo-memoria';

const buena = { content: '{"asignaciones":[]}', finishReason: 'stop' };
function ia(...respuestas: Array<{ content: string; finishReason: string | null }>) {
  const pedidas: string[] = [];
  return { pedidas, llamar: async (_s: string, u: string) => { pedidas.push(u); return respuestas[Math.min(pedidas.length, respuestas.length) - 1]; } };
}

test('la misma pregunta en otra corrida no se vuelve a pagar; una distinta sí', async () => {
  const m = new Map(), x = ia(buena);
  await conMemoriaDePareo(x.llamar, false, m)('s', 'a');
  assert.deepEqual(await conMemoriaDePareo(x.llamar, false, m)('s', 'a'), buena);
  await conMemoriaDePareo(x.llamar, false, m)('s', 'a con otro precio');
  await conMemoriaDePareo(x.llamar, false, m)('otras instrucciones', 'a');
  assert.deepEqual(x.pedidas, ['a', 'a con otro precio', 'a']);
});

test('repetida dentro de la misma corrida se pregunta de nuevo (el pareo insiste por una línea que la IA no nombró)', async () => {
  const x = ia(buena), corrida = conMemoriaDePareo(x.llamar, false, new Map());
  await corrida('s', 'a'); await corrida('s', 'a');
  assert.equal(x.pedidas.length, 2);
});

test('«Corregir pareo» pregunta todo otra vez y deja guardada la respuesta nueva', async () => {
  const nueva = { content: '{"asignaciones":[{"producto":"P1"}]}', finishReason: 'stop' };
  const m = new Map(), x = ia(buena, nueva);
  await conMemoriaDePareo(x.llamar, false, m)('s', 'a');
  await conMemoriaDePareo(x.llamar, true, m)('s', 'a');
  assert.deepEqual(await conMemoriaDePareo(x.llamar, false, m)('s', 'a'), nueva);
  assert.equal(x.pedidas.length, 2);
});

test('una respuesta cortada o ilegible no se recuerda', async () => {
  for (const mala of [{ content: '{"asignaciones":[]}', finishReason: 'length' }, { content: 'no pude', finishReason: 'stop' }]) {
    const m = new Map(), x = ia(mala);
    await conMemoriaDePareo(x.llamar, false, m)('s', 'a');
    await conMemoriaDePareo(x.llamar, false, m)('s', 'a');
    assert.equal(x.pedidas.length, 2);
  }
});
