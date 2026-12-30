// «Sin pagos» vale también para un administrador (dueño, 30-dic-2026): admin en todo, menos pagos.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as poolMod from '../db';
import { alcancePagos, permisosDeUsuario, sinPagos, soloVePagos } from '../api-auth';
import { soloMiraPagos } from '../session-context';

const pool: any = (poolMod as any).default?.query ? (poolMod as any).default : (poolMod as any).default?.default;

const GUARDADO: Record<number, { rol: string; permisos: object }> = {
  9001: { rol: 'admin', permisos: { compras_sin_pagos: true, compras_pagar: true, compras_administracion: true } },
  9002: { rol: 'admin', permisos: {} },
  9003: { rol: 'usuario', permisos: { compras_pagar: true } },
  9004: { rol: 'usuario', permisos: { compras_pagar_propios: true } },
  9005: { rol: 'usuario', permisos: { compras_auditor: true, compras_todo: true, compras_administracion: true, compras_pagos_ver: true } },
  9006: { rol: 'usuario', permisos: { compras_pagar: true, compras_pagos_ver: true } },
  9007: { rol: 'usuario', permisos: { compras_sin_pagos: true, compras_pagos_ver: true } },
  9008: { rol: 'usuario', permisos: { compras_auditor: true, compras_todo: true } },
};
const original = pool.query;
pool.query = async (_sql: string, params: any[]) => {
  const u = GUARDADO[Number(params?.[0])];
  return [u ? [{ ...u, activo: 1, cliente_id: 1, permisos: JSON.stringify(u.permisos) }] : []];
};
after(() => { pool.query = original; });

test('un admin con «Sin pagos» no llega a los pagos, pero conserva lo demás', async () => {
  assert.equal(await sinPagos(9001), true);
  assert.equal(await alcancePagos(9001, 'admin'), null);
  const p = await permisosDeUsuario(9001, 'admin');
  assert.deepEqual([p.compras_sin_pagos, p.compras_pagar, p.compras_pagar_propios, p.compras_administracion], [true, false, false, false]);
  for (const k of ['ver_otros_negocios', 'editar_otros_negocios', 'aprobar_comercial', 'compras_todo', 'costeo_editor', 'admin_usuarios'] as const) assert.equal(p[k], true, k);
});

test('los demás siguen igual', async () => {
  assert.equal(await alcancePagos(9002, 'admin'), 'todos');
  const p = await permisosDeUsuario(9002, 'admin');
  assert.deepEqual([p.compras_sin_pagos, p.compras_pagar, p.compras_administracion], [false, true, true]);
  assert.equal(await alcancePagos(9003, 'usuario'), 'todos');
  assert.equal(await alcancePagos(9004, 'usuario'), 'propios');
});

test('solo lectura: mira los pagos y ninguna ruta que los sube la deja pasar', async () => {
  for (const [id, mira] of [[9001, false], [9002, false], [9003, false], [9004, false], [9005, true], [9006, false], [9007, true], [9008, false]] as const) assert.equal(await soloVePagos(id, GUARDADO[id].rol), mira, String(id));
  assert.equal(await alcancePagos(9005, 'usuario'), null);
  assert.equal(await alcancePagos(9007, 'usuario'), null);
});

test('la pantalla decide igual que el servidor', async () => {
  for (const id of Object.keys(GUARDADO).map(Number)) {
    const rol = GUARDADO[id].rol, u: any = { id, rol, permisos: await permisosDeUsuario(id, rol) };
    assert.equal(soloMiraPagos(u), await soloVePagos(id, rol), String(id));
  }
});
