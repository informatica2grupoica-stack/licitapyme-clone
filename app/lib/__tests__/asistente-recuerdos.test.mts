import test from 'node:test';
import assert from 'node:assert/strict';

const { default: pool } = await import('../db');
const { borrarRecuerdo, guardarRecuerdo, recuerdosDe, recuerdosParaIA, recuerdoValido, sinOrigenAjeno } = await import('../asistente-recuerdos');

// Base de mentira: guarda cada consulta y responde lo que le digan. No toca ninguna base real.
let consultas: { sql: string; datos: unknown[] }[] = [];
let filas: unknown[] | Error = [];
(pool as unknown as { query: unknown }).query = async (sql: string, datos: unknown[]) => {
  consultas.push({ sql, datos });
  if (/^\s*SELECT/.test(sql)) { if (filas instanceof Error) throw filas; return [filas]; }
  return [{ affectedRows: 1 }];
};
const fila = (texto: string) => ({ id: 1, texto, licitacion_codigo: '1-1-LE26', creado_por: 7, nombre: 'Ana', fecha: '28-12-2026' });

test('solo frases que sirvan para otras licitaciones: sin montos y ni muy cortas ni muy largas', () => {
  assert.ok(recuerdoValido('Ferretería Sur no despacha a regiones'));
  assert.equal(recuerdoValido('El cemento de Ferretería Sur vale $4.500 neto'), false);
  assert.equal(recuerdoValido('no sirve'), false);
  assert.equal(recuerdoValido('a'.repeat(301)), false);
});

test('sin la tabla no hay función, pero otro error no se esconde', async () => {
  filas = Object.assign(new Error('x'), { code: 'ER_NO_SUCH_TABLE' });
  assert.equal(await recuerdosDe(1), null);
  filas = Object.assign(new Error('caída'), { code: 'ECONNRESET' });
  await assert.rejects(recuerdosDe(1), /caída/);
});

test('lee, guarda y borra solo dentro de su empresa', async () => {
  consultas = []; filas = [];
  await recuerdosDe(2);
  await guardarRecuerdo(2, 7, '1-1-LE26', 'Ferretería Sur no despacha a regiones');
  await borrarRecuerdo(2, { id: 7, rol: 'usuario' }, 5);
  assert.match(consultas[0].sql, /cliente_id = \?[\s\S]*borrado_at IS NULL/);
  assert.deepEqual(consultas[0].datos, [2]);
  assert.deepEqual(consultas[2].datos.slice(0, 4), [2, 'Ferretería Sur no despacha a regiones', '1-1-LE26', 7]);
  assert.match(consultas[3].sql, /cliente_id = \?[\s\S]*creado_por = \?/);
  assert.deepEqual(consultas[3].datos.slice(2), [5, 2, 7]);
});

test('un administrador borra lo de otros; lo repetido no se guarda dos veces', async () => {
  consultas = []; filas = [fila('Ferretería Sur no despacha a regiones')];
  await borrarRecuerdo(1, { id: 1, rol: 'admin' }, 5);
  assert.doesNotMatch(consultas[0].sql, /creado_por/);
  await guardarRecuerdo(1, 7, '1-1-LE26', 'ferreteria sur NO despacha a regiones');
  assert.equal(consultas.some(c => /INSERT/.test(c.sql)), false);
});

test('al asistente le llega quién lo dijo, cuándo y en qué licitación', async () => {
  filas = [fila('Ferretería Sur no despacha a regiones')];
  assert.equal(recuerdosParaIA((await recuerdosDe(1))!), '- Ferretería Sur no despacha a regiones (lo dijo Ana el 28-12-2026, en 1-1-LE26)');
});

test('a otro perfil le sirve la frase, pero no ve de quién ni de qué licitación salió', async () => {
  filas = [fila('Ferretería Sur no despacha a regiones')];
  const rs = (await recuerdosDe(1))!;
  assert.equal(recuerdosParaIA(sinOrigenAjeno(rs, { id: 8, rol: 'usuario' })), '- Ferretería Sur no despacha a regiones (lo dijo el equipo el 28-12-2026)');
  assert.deepEqual(sinOrigenAjeno(rs, { id: 7, rol: 'usuario' }), rs);
  assert.deepEqual(sinOrigenAjeno(rs, { id: 1, rol: 'admin' }), rs);
});
