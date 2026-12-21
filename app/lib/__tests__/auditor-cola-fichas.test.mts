// Cola de fichas técnicas del Auditor: reglas puras (qué se reintenta, cómo se cuenta el avance, cuántas a la vez).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clasificarError, clasificarErrorComparar, esperaReintentoMin, veredictoDe, resumirCola, crearSemaforo, sinResultado,
  esTerminal, ESPERA_DE, TOPES, MAX_INTENTOS,
} from '../auditor-cola-fichas-core';

test('errores de la IA o de red se reintentan; los definitivos no', () => {
  assert.equal(clasificarError('Request timed out'), 'reintentar');
  assert.equal(clasificarError('No se pudo leer la ficha: 429 Too Many Requests'), 'reintentar');
  assert.equal(clasificarError('La opción no existe en este negocio.'), 'error');
  assert.equal(clasificarError('"ficha.pdf" está vacío (0 bytes)'), 'error');
});

test('al comparar: vía liviana y sin requisitos NO son falla, se revisan a mano', () => {
  assert.equal(clasificarErrorComparar('La línea no tiene opciones en vía completa para comparar (las de vía liviana no pasan por el comparador técnico).'), 'manual');
  assert.equal(clasificarErrorComparar('Esta línea no tiene requisitos técnicos heredados del análisis: no hay contra qué comparar.'), 'manual');
  assert.equal(clasificarErrorComparar('Ningún requisito de las bases está rotulado con «Silla»: la línea agrupa varios productos'), 'manual');
});

test('al comparar: lo transitorio se reintenta y lo demás es error', () => {
  assert.equal(clasificarErrorComparar('No se pudo completar la comparación técnica: Request timed out'), 'reintentar');
  assert.equal(clasificarErrorComparar('No se pudo completar la comparación técnica: 503 Service Unavailable'), 'reintentar');
  assert.equal(clasificarErrorComparar('El ítem de esta opción ya no existe en el Costeo.'), 'error');
  assert.equal(clasificarErrorComparar('La IA devolvió un cuadro sin sentido'), 'error');
});

test('la espera crece con los reintentos y tiene techo', () => {
  assert.deepEqual([1, 2, 3, 9].map(esperaReintentoMin), [1, 3, 8, 8]);
  assert.equal(MAX_INTENTOS, 3);
});

test('veredicto de una ficha: una que no cumple manda; solo cumple si todo cumple', () => {
  const r = (p: Partial<ReturnType<typeof sinResultado>>) => ({ ...sinResultado(), ...p });
  assert.equal(veredictoDe(r({ cumple: 2 })), 'CUMPLE');
  assert.equal(veredictoDe(r({ cumple: 2, noCumple: 1 })), 'NO_CUMPLE');
  assert.equal(veredictoDe(r({ cumple: 1, faltaDato: 1 })), 'REVISAR');
  assert.equal(veredictoDe(r({ manual: 1 })), 'MANUAL');
  assert.equal(veredictoDe(r({ cumple: 1, manual: 1 })), 'REVISAR');   // algo no se pudo comparar: no se da por cumplido
  assert.equal(veredictoDe(r({ cumple: 1, errores: 1 })), 'REVISAR');
  assert.equal(veredictoDe(r({})), 'REVISAR');   // nada comparado: jamás «cumple»
});

test('el avance cuenta cada estado y el veredicto de las listas', () => {
  const a = resumirCola([
    { estado: 'EN_COLA' }, { estado: 'LEYENDO' }, { estado: 'LEIDA' }, { estado: 'ASIGNANDO' }, { estado: 'ASIGNADA' }, { estado: 'COMPARANDO' },
    { estado: 'LISTA', resultado: { cumple: 2 } }, { estado: 'LISTA', resultado: { cumple: 1, noCumple: 1 } },
    { estado: 'LISTA', resultado: { faltaDato: 1 } }, { estado: 'LISTA', resultado: { manual: 1 } }, { estado: 'LISTA' },
    { estado: 'SIN_ASIGNAR' }, { estado: 'ERROR' },
  ]);
  assert.equal(a.total, 13);
  assert.deepEqual([a.enCola, a.leyendo, a.asignando, a.comparando], [1, 1, 2, 2]);
  assert.deepEqual([a.listas, a.cumplen, a.noCumplen, a.revisar, a.manuales], [5, 1, 1, 2, 1]);   // la «lista» sin resultado cuenta como revisar, no como cumple
  assert.equal(a.sinAsignar, 1); assert.equal(a.conError, 1);
  assert.equal(a.pendientes, 6); assert.equal(a.terminado, false);
});

test('termina cuando no queda nada en camino; una cola vacía no está «terminada»', () => {
  assert.equal(resumirCola([{ estado: 'LISTA', resultado: { cumple: 1 } }, { estado: 'ERROR' }]).terminado, true);
  assert.equal(resumirCola([]).terminado, false);
});

test('el semáforo nunca deja pasar más del tope y libera al soltar', () => {
  const s = crearSemaforo(2);
  assert.equal(s.tomar(), true); assert.equal(s.tomar(), true); assert.equal(s.tomar(), false);
  assert.equal(s.libres(), 0);
  s.soltar(); assert.equal(s.libres(), 1); assert.equal(s.tomar(), true);
  s.soltar(); s.soltar(); s.soltar();   // soltar de más no deja negativos
  assert.equal(s.activas(), 0); assert.equal(s.libres(), 2);
});

test('estados: los terminales son LISTA, SIN_ASIGNAR y ERROR; cada «trabajando» vuelve a su espera', () => {
  assert.deepEqual(['LISTA', 'SIN_ASIGNAR', 'ERROR', 'EN_COLA', 'COMPARANDO'].map(esTerminal), [true, true, true, false, false]);
  assert.deepEqual(ESPERA_DE, { LEYENDO: 'EN_COLA', ASIGNANDO: 'LEIDA', COMPARANDO: 'ASIGNADA' });
  assert.ok(TOPES.leer >= 1 && TOPES.comparar >= 1 && TOPES.asignar >= 1);
});
