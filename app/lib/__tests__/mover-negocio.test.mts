// Reasignar mueve el mismo negocio y nunca borra el de otra persona (759-38-LE26, 24-dic-2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as db from '../db';
import { moverNegocio } from '../mover-negocio';

type Fila = { id: number; asignado_a: number; licitacion_codigo: string; activo: boolean };

/** Base mínima en memoria: respeta la unique (asignado_a, licitacion_codigo), que es la que obliga al intercambio. */
function baseFalsa(filas: Fila[], fallarEn?: RegExp) {
  const sqls: string[] = [], fin: string[] = [];
  const poner = (id: number, cambio: Partial<Fila>) => {
    const f = { ...filas.find(x => x.id === id)!, ...cambio };
    if (filas.some(x => x.id !== id && x.asignado_a === f.asignado_a && x.licitacion_codigo === f.licitacion_codigo)) throw new Error('ER_DUP_ENTRY');
    filas[filas.findIndex(x => x.id === id)] = f;
  };
  const conn = {
    beginTransaction: async () => {}, commit: async () => { fin.push('commit'); }, rollback: async () => { fin.push('rollback'); }, release: () => { fin.push('release'); },
    query: async (sql: string, v: any[]) => {
      sqls.push(sql);
      if (fallarEn?.test(sql)) throw new Error('se cortó');
      if (/^SELECT asignado_a/.test(sql)) return [filas.filter(f => f.id === v[0])];
      if (/^SELECT id/.test(sql)) return [filas.filter(f => f.licitacion_codigo === v[0] && f.asignado_a === v[1] && f.id !== v[2])];
      if (/activo = FALSE/.test(sql)) poner(v[0], { activo: false, licitacion_codigo: `~${v[0]}` });
      else if (/asignado_por/.test(sql)) poner(v[3], { asignado_a: v[0] });
      else if (/^UPDATE negocios SET asignado_a = \?, licitacion_codigo/.test(sql)) poner(v[2], { asignado_a: v[0], licitacion_codigo: v[1] });
      return [{ affectedRows: 1 }];
    },
  };
  // Según cómo se cargue el módulo, el pool viene en default o en default.default.
  const d = (db as any).default;
  (d.default ?? d).getConnection = async () => conn;
  return { sqls, fin };
}

test('el negocio conserva su id y sigue activo: solo cambia el responsable', async () => {
  const filas: Fila[] = [{ id: 1631, asignado_a: 11, licitacion_codigo: 'X', activo: true }];
  const { fin } = baseFalsa(filas);
  await moverNegocio(1631, 12, 7);
  assert.deepEqual(filas, [{ id: 1631, asignado_a: 12, licitacion_codigo: 'X', activo: true }]);
  assert.deepEqual(fin, ['commit', 'release']);
});

test('si quien recibe ya tuvo la licitación, su fila se conserva inactiva y no se borra', async () => {
  const filas: Fila[] = [{ id: 1631, asignado_a: 11, licitacion_codigo: 'X', activo: false }, { id: 2057, asignado_a: 12, licitacion_codigo: 'X', activo: true }];
  const { sqls } = baseFalsa(filas);
  await moverNegocio(2057, 11, 7);
  assert.deepEqual(filas, [{ id: 1631, asignado_a: 12, licitacion_codigo: 'X', activo: false }, { id: 2057, asignado_a: 11, licitacion_codigo: 'X', activo: true }]);
  assert.ok(!sqls.some(s => /DELETE/i.test(s)));
});

test('si algo falla se deshace todo y el error llega a quien reasigna', async () => {
  const { fin } = baseFalsa([{ id: 1, asignado_a: 11, licitacion_codigo: 'X', activo: true }], /asignado_por/);
  await assert.rejects(moverNegocio(1, 12, 7), /se cortó/);
  assert.deepEqual(fin, ['rollback', 'release']);
});
