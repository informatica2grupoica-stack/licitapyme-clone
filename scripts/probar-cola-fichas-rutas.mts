// Prueba REAL de las RUTAS de la cola de fichas (permisos, aislamiento por empresa, encolar y avance) contra la base LOCAL (Docker 3308).
// Sin IA: las tres capas se reemplazan por simuladas. Se niega a correr si la base no es la local.
//   Uso:  npx tsx scripts/probar-cola-fichas-rutas.mts
import assert from 'node:assert/strict';

process.env.DB_HOST = '127.0.0.1'; process.env.DB_PORT = '3308';
process.env.DB_USER = 'licitank'; process.env.DB_PASSWORD = 'licitank_local'; process.env.DB_NAME = 'licitank_dev';

const { NextRequest } = await import('next/server');
const { default: pool } = await import('../app/lib/db');
const { _usarCapasDePrueba, procesarColaFichas } = await import('../app/lib/auditor-cola-fichas');
const ruta = await import('../app/api/negocios/[id]/auditor/cola-fichas/route');
const [[host]] = await pool.query('SELECT DATABASE() d') as any;
assert.equal(String(host.d), 'licitank_dev');

const [negs] = await pool.query(`SELECT id, licitacion_codigo FROM negocios WHERE activo = TRUE AND COALESCE(cliente_id,1) = 1 ORDER BY id DESC LIMIT 1`) as any;
const N = (negs as any[])[0];
const PREF = `test-rutas://${Date.now()}/`;
const url = (i: number) => `${PREF}${i}.pdf`;
const hdr = (o: Record<string, string>) => ({ 'x-user-id': '1', 'x-user-rol': 'admin', 'x-user-nombre': 'Prueba', 'x-cliente-id': '1', ...o });
const llamar = (metodo: 'GET' | 'POST', negocio: number | string, h: Record<string, string>, body?: unknown) => {
  const req = new NextRequest(`http://localhost/api/negocios/${negocio}/auditor/cola-fichas`, { method: metodo, headers: { 'content-type': 'application/json', ...h }, body: body ? JSON.stringify(body) : undefined });
  return (ruta as any)[metodo](req, { params: Promise.resolve({ id: String(negocio) }) }) as Promise<Response>;
};
let ok = 0; const paso = (t: string) => { ok++; console.log(`  ✔ ${t}`); };
const limpiar = async () => {
  await pool.query(`DELETE FROM auditor_cola_ficha WHERE documento_url LIKE ?`, [`${PREF}%`]);
  await pool.query(`DELETE FROM documentos_cache WHERE documento_url_local LIKE ?`, [`${PREF}%`]);
};

try {
  await limpiar();
  for (let i = 0; i < 6; i++) await pool.query(`INSERT INTO documentos_cache (licitacion_codigo, documento_nombre, documento_url_local, subcategoria) VALUES (?, ?, ?, 'fichas_tecnicas')`, [N.licitacion_codigo, `ficha-${i}.pdf`, url(i)]);
  _usarCapasDePrueba({
    leer: (async () => { await new Promise(r => setTimeout(r, 30)); return { extraccionId: 1, productos: [] }; }) as any,
    asignar: (async () => ({ estado: 'asignada', opcionIds: [500001], filaId: 'F1', creada: false })) as any,
    comparar: (async (_n: number, _c: string, opcionId: number) => ({ opciones: [{ opcionId, estado: 'CUMPLE', sinFicha: false }], preguntas: 0 })) as any,
  });

  // Sin sesión
  let res = await llamar('GET', N.id, { 'x-user-id': '' });
  assert.equal(res.status, 401); paso('sin sesión → 401');
  // Otra empresa (cliente 2) con un id de la empresa 1 → «no encontrado», igual que uno que no existe
  res = await llamar('GET', N.id, hdr({ 'x-cliente-id': '2' }));
  assert.equal(res.status, 404, `otra empresa: ${res.status}`); paso('una empresa distinta con el id de este negocio → 404 (no ve nada)');
  res = await llamar('POST', N.id, hdr({ 'x-cliente-id': '2' }), { items: [{ url: url(0) }] });
  assert.equal(res.status, 404);
  assert.equal(Number((await pool.query(`SELECT COUNT(*) n FROM auditor_cola_ficha WHERE documento_url LIKE ?`, [`${PREF}%`]) as any)[0][0].n), 0);
  paso('y tampoco puede encolar en él (no se escribe nada)');
  res = await llamar('GET', 99999999, hdr({}));
  assert.equal(res.status, 404); paso('un negocio que no existe → 404');

  // La empresa dueña: encola y ve el avance
  res = await llamar('POST', N.id, hdr({}), { items: [] });
  assert.equal(res.status, 400); paso('sin fichas → 400 con mensaje claro');
  res = await llamar('POST', N.id, hdr({}), { items: [0, 1, 2, 3, 4, 5].map(i => ({ url: url(i) })).concat([{ url: `${PREF}fantasma.pdf` }]) });
  let j: any = await res.json();
  assert.equal(res.status, 200); assert.equal(j.success, true); assert.equal(j.encoladas, 6); assert.equal(j.rechazadas.length, 1);
  assert.ok(j.total >= 6);
  paso('la empresa dueña encola 6 fichas; la inexistente se rechaza con su motivo');
  res = await llamar('GET', N.id, hdr({}));
  j = await res.json();
  assert.equal(res.status, 200); assert.ok(j.total >= 6 && typeof j.pendientes === 'number' && Array.isArray(j.problemas));
  paso('el avance responde con el formato que lee la pantalla');

  await procesarColaFichas(20_000);
  j = await (await llamar('GET', N.id, hdr({}))).json();
  assert.equal(j.pendientes, 0); assert.equal(j.terminado, true); assert.equal(j.cumplen, 6);
  paso('terminada la revisión, el avance dice «terminado» con 6 cumplen');

  // No se puede leer el avance de otra empresa aunque se conozca el id
  res = await llamar('GET', N.id, hdr({ 'x-cliente-id': '2' }));
  assert.equal(res.status, 404); paso('con la fila ya en la base, la otra empresa sigue sin verla');

  console.log(`\n  ${ok} comprobaciones de rutas OK contra la base local.\n`);
} finally {
  _usarCapasDePrueba(null);
  await limpiar();
  await pool.end();
}
