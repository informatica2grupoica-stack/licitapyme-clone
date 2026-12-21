// Prueba REAL de la cola de fichas del Auditor (migration-230) contra la base LOCAL (Docker 3308). No usa IA ni toca producción:
// reemplaza solo las tres capas (leer / asignar / comparar) por simuladas con demora, y todo lo demás es el código verdadero
// (base de datos, tomas atómicas, topes, reintentos, abandono, aislamiento). Se niega a correr si la base no es la local.
//   Uso:  npx tsx scripts/probar-cola-fichas.mts
import assert from 'node:assert/strict';

process.env.DB_HOST = '127.0.0.1'; process.env.DB_PORT = '3308';
process.env.DB_USER = 'licitank'; process.env.DB_PASSWORD = 'licitank_local'; process.env.DB_NAME = 'licitank_dev';
if (process.env.DB_PORT !== '3308') throw new Error('Solo contra la base local.');

const { default: pool } = await import('../app/lib/db');
const { encolarFichas, estadoCola, procesarColaFichas, _usarCapasDePrueba } = await import('../app/lib/auditor-cola-fichas');
const { clienteActual } = await import('../app/lib/medidor-cliente');

const [[host]] = await pool.query('SELECT @@port p, DATABASE() d') as any;
assert.equal(String(host.d), 'licitank_dev', 'la base no es licitank_dev');

// Dos negocios reales de la base local (de licitaciones distintas) para probar el aislamiento.
const [negs] = await pool.query(`SELECT id, licitacion_codigo, COALESCE(cliente_id,1) cliente_id FROM negocios WHERE activo = TRUE AND COALESCE(cliente_id,1) = 1 ORDER BY id DESC LIMIT 12`) as any;
const A = (negs as any[])[0];
const B = (negs as any[]).find(n => n.licitacion_codigo !== A.licitacion_codigo);
assert.ok(A && B, 'faltan negocios en la base local');
const actor = { id: 1, nombre: 'Prueba cola' };
const PREF = `test-cola://${Date.now()}/`;

const limpiar = async () => {
  await pool.query(`DELETE FROM auditor_cola_ficha WHERE documento_url LIKE ?`, [`${PREF}%`]);
  await pool.query(`DELETE FROM documentos_cache WHERE documento_url_local LIKE ?`, [`${PREF}%`]);
};
const crearDocs = async (negocio: any, n: number, ext = 'pdf') => {
  const urls: string[] = [];
  for (let i = 0; i < n; i++) {
    const url = `${PREF}${negocio.id}/f${i}.${ext}`;
    await pool.query(`INSERT INTO documentos_cache (licitacion_codigo, documento_nombre, documento_url_local, subcategoria) VALUES (?, ?, ?, 'fichas_tecnicas')`, [negocio.licitacion_codigo, `ficha-${i}.${ext}`, url]);
    urls.push(url);
  }
  return urls;
};
const filas = async (neg: number) => (await pool.query(`SELECT * FROM auditor_cola_ficha WHERE negocio_id = ? AND documento_url LIKE ? ORDER BY id`, [neg, `${PREF}%`]) as any)[0] as any[];
const dormir = (ms: number) => new Promise(r => setTimeout(r, ms));
let ok = 0;
const paso = (t: string) => { ok++; console.log(`  ✔ ${t}`); };

// Medidores de concurrencia
const m = { leer: { act: 0, max: 0 }, asignar: { act: 0, max: 0 }, comparar: { act: 0, max: 0 }, asignarPorNegocio: new Map<number, number>(), maxAsignarMismoNegocio: 0, clientesVistos: new Set<number>() };
const medir = async <T,>(k: 'leer' | 'asignar' | 'comparar', ms: number, f: () => T | Promise<T>) => {
  const x = m[k]; x.act++; x.max = Math.max(x.max, x.act);
  m.clientesVistos.add(await clienteActual());
  try { await dormir(ms); return await f(); } finally { x.act--; }
};

try {
  await limpiar();
  console.log(`\nBase local OK. Negocios de prueba: A=${A.id} (${A.licitacion_codigo}), B=${B.id} (${B.licitacion_codigo})\n`);

  // 1 ── Encolar y validar
  const urlsA = await crearDocs(A, 30);
  const [txt] = await crearDocs(A, 1, 'txt');
  const urlsB = await crearDocs(B, 4);
  let r = await encolarFichas(A, actor, urlsA.map(url => ({ url })));
  assert.equal(r.encoladas, 30); assert.equal(r.yaEstaban, 0); assert.equal(r.rechazadas.length, 0);
  paso('30 fichas puestas en cola');
  r = await encolarFichas(A, actor, urlsA.map(url => ({ url })));
  assert.equal(r.encoladas, 0); assert.equal(r.yaEstaban, 30);
  paso('volver a subir las mismas no duplica nada');
  r = await encolarFichas(A, actor, [{ url: txt }]);
  assert.equal(r.encoladas, 0); assert.match(r.rechazadas[0].motivo, /captura/);
  paso('una ficha en texto se rechaza (pide la captura)');
  r = await encolarFichas(A, actor, [{ url: urlsB[0] }, { url: `${PREF}no-existe.pdf` }]);
  assert.equal(r.encoladas, 0); assert.equal(r.rechazadas.length, 2);
  paso('un archivo de OTRA licitación o que no existe se rechaza (no se mezcla)');
  r = await encolarFichas(B, actor, urlsB.map(url => ({ url })));
  assert.equal(r.encoladas, 4);

  // 2 ── Procesar 34 fichas de 2 negocios con topes, medidos
  const resultados = new Map<string, 'CUMPLE' | 'NO' | 'FALTA'>();
  _usarCapasDePrueba({
    leer: (async (neg: number, url: string) => medir('leer', 40, () => ({ extraccionId: 1, productos: [] as any[] }))) as any,
    asignar: (async (p: any) => {
      const k = Number(p.negocioId);
      m.asignarPorNegocio.set(k, (m.asignarPorNegocio.get(k) || 0) + 1);
      m.maxAsignarMismoNegocio = Math.max(m.maxAsignarMismoNegocio, m.asignarPorNegocio.get(k)!);
      try { return await medir('asignar', 25, () => ({ estado: 'asignada' as const, opcionIds: [900000 + (Number(p.url.split('/f')[1].split('.')[0]) || 0)], filaId: 'F1', creada: false })); }
      finally { m.asignarPorNegocio.set(k, m.asignarPorNegocio.get(k)! - 1); }
    }) as any,
    comparar: (async (neg: number, cod: string, opcionId: number) => medir('comparar', 60, () => {
      const i = opcionId - 900000;
      const estado = i % 5 === 0 ? 'NO_CUMPLE' : i % 7 === 0 ? 'FALTA_DATO' : 'CUMPLE';
      return { opciones: [{ opcionId, estado, sinFicha: false }], preguntas: 0 };
    })) as any,
  });
  const t0 = Date.now();
  const p = await procesarColaFichas(60_000);
  const seg = ((Date.now() - t0) / 1000).toFixed(1);
  const a = await estadoCola(A.id), b = await estadoCola(B.id);
  assert.equal(p.pendientes >= 0, true);
  const fa = (await filas(A.id)).filter(f => !/\.txt$/.test(f.documento_url));
  assert.ok(fa.every(f => f.estado === 'LISTA'), `todas listas: ${fa.filter(f => f.estado !== 'LISTA').map(f => `${f.estado}:${f.motivo}`).join(' | ')}`);
  assert.equal(a.listas, 30); assert.equal(b.listas, 4); assert.equal(a.pendientes, 0); assert.equal(a.terminado, true);
  paso(`34 fichas de 2 negocios terminadas en ${seg} s`);
  assert.ok(m.leer.max <= 3 && m.leer.max >= 2, `leer a la vez: ${m.leer.max}`);
  assert.ok(m.asignar.max <= 2, `asignar a la vez: ${m.asignar.max}`);
  assert.ok(m.comparar.max <= 4 && m.comparar.max >= 2, `comparar a la vez: ${m.comparar.max}`);
  paso(`topes respetados: leer ${m.leer.max}/3 · asignar ${m.asignar.max}/2 · comparar ${m.comparar.max}/4 a la vez`);
  assert.equal(m.maxAsignarMismoNegocio, 1);
  paso('nunca dos asignaciones a la vez del mismo negocio');
  assert.deepEqual([...m.clientesVistos], [1]);
  paso('todo el gasto se atribuyó al cliente dueño del negocio (cliente 1)');
  // Veredictos: opcionId = 900000 + i; NO_CUMPLE si i%5==0, FALTA si i%7==0 (y no %5), si no CUMPLE
  const esp = { no: 0, falta: 0, cumple: 0 };
  for (let i = 0; i < 30; i++) { if (i % 5 === 0) esp.no++; else if (i % 7 === 0) esp.falta++; else esp.cumple++; }
  assert.equal(a.noCumplen, esp.no); assert.equal(a.revisar, esp.falta); assert.equal(a.cumplen, esp.cumple);
  paso(`veredictos exactos: ${a.cumplen} cumplen · ${a.noCumplen} no cumplen · ${a.revisar} por revisar (sin inventar ninguno)`);

  // 3 ── Reintentos
  await limpiar();
  const [u1, u2, u3, u4, u5] = await crearDocs(A, 5);
  await encolarFichas(A, actor, [u1, u2, u3, u4, u5].map(url => ({ url })));
  const intentosLeer = new Map<string, number>();
  _usarCapasDePrueba({
    leer: (async (neg: number, url: string) => {
      const n = (intentosLeer.get(url) || 0) + 1; intentosLeer.set(url, n);
      if (url === u1 && n === 1) throw new Error('Request timed out');                       // transitoria: se reintenta
      if (url === u2) throw new Error('La opción no existe en este negocio.');                // definitiva: error al tiro
      if (url === u3) throw new Error('Request timed out');                                   // siempre cae: 3 intentos y error
      return { extraccionId: 1, productos: [] as any[] };
    }) as any,
    asignar: (async (p: any) => p.url === u4 ? { estado: 'sin_asignar', motivo: 'No queda claro a qué ítem va', filaId: 'F9' } : { estado: 'asignada', opcionIds: [800001], filaId: 'F1', creada: false }) as any,
    comparar: (async (_n: number, _c: string, opcionId: number) => ({ opciones: [{ opcionId, estado: 'CUMPLE', sinFicha: false }], preguntas: 0 })) as any,
  });
  await procesarColaFichas(20_000);
  let f = Object.fromEntries((await filas(A.id)).map(x => [x.documento_url.slice(PREF.length + String(A.id).length + 1), x]));
  assert.equal(f['f0.pdf'].estado, 'EN_COLA'); assert.equal(f['f0.pdf'].intentos, 1); assert.ok(f['f0.pdf'].reintentar_at, 'queda con hora de reintento');
  assert.equal(f['f1.pdf'].estado, 'ERROR'); assert.match(f['f1.pdf'].motivo, /no existe/);
  assert.equal(f['f3.pdf'].estado, 'SIN_ASIGNAR'); assert.match(f['f3.pdf'].motivo, /ítem/); assert.equal(f['f3.pdf'].fila_id, 'F9');
  assert.equal(f['f4.pdf'].estado, 'LISTA');
  paso('falla transitoria → espera y reintenta; definitiva → ERROR con el porqué; sin ítem → SIN_ASIGNAR con el motivo; el resto sigue');
  for (const k of ['f0.pdf', 'f2.pdf']) await pool.query(`UPDATE auditor_cola_ficha SET reintentar_at = NOW() WHERE documento_url = ?`, [`${PREF}${A.id}/${k}`]);
  await procesarColaFichas(20_000);
  f = Object.fromEntries((await filas(A.id)).map(x => [x.documento_url.slice(PREF.length + String(A.id).length + 1), x]));
  assert.equal(f['f0.pdf'].estado, 'LISTA'); assert.equal(f['f0.pdf'].intentos, 1);
  assert.equal(f['f2.pdf'].estado, 'EN_COLA'); assert.equal(f['f2.pdf'].intentos, 2);
  await pool.query(`UPDATE auditor_cola_ficha SET reintentar_at = NOW() WHERE documento_url = ?`, [`${PREF}${A.id}/f2.pdf`]);
  await procesarColaFichas(20_000);
  f = Object.fromEntries((await filas(A.id)).map(x => [x.documento_url.slice(PREF.length + String(A.id).length + 1), x]));
  assert.equal(f['f2.pdf'].estado, 'ERROR'); assert.equal(f['f2.pdf'].intentos, 3);
  paso('al segundo intento la transitoria sale bien; la que siempre cae queda en ERROR tras 3 intentos (no se queda reintentando para siempre)');
  r = await encolarFichas(A, actor, [{ url: u2 }, { url: u4 }]);
  assert.equal(r.encoladas, 2);
  assert.equal((await filas(A.id)).find(x => x.documento_url === u2)!.estado, 'EN_COLA');
  paso('«Reintentar» y volver a subir una sin ítem las devuelve a la cola desde cero');

  // 4 ── Abandono: la app se reinició con una tarea tomada
  await limpiar();
  const [v1] = await crearDocs(A, 1);
  await encolarFichas(A, actor, [{ url: v1 }]);
  await pool.query(`UPDATE auditor_cola_ficha SET estado = 'COMPARANDO', tomada_at = NOW() - INTERVAL 20 MINUTE, opcion_ids = '[800002]', fila_id = 'F1' WHERE documento_url = ?`, [v1]);
  _usarCapasDePrueba({ comparar: (async (_n: number, _c: string, opcionId: number) => ({ opciones: [{ opcionId, estado: 'CUMPLE', sinFicha: false }], preguntas: 0 })) as any });
  await procesarColaFichas(15_000);
  assert.equal((await filas(A.id))[0].estado, 'LISTA');
  paso('una tarea que quedó tomada por una app caída se recupera sola y termina');
  await limpiar();
  const [w1] = await crearDocs(A, 1);
  await encolarFichas(A, actor, [{ url: w1 }]);
  await pool.query(`UPDATE auditor_cola_ficha SET estado = 'COMPARANDO', tomada_at = NOW(), opcion_ids = '[800003]' WHERE documento_url = ?`, [w1]);
  await procesarColaFichas(6_000);
  assert.equal((await filas(A.id))[0].estado, 'COMPARANDO');
  paso('una tarea tomada hace segundos por otro proceso NO se pisa');

  // 5 ── Comparar: «a mano» no es falla, y nunca se da por cumplido lo que no se comparó
  await limpiar();
  const [x1, x2] = await crearDocs(A, 2);
  await encolarFichas(A, actor, [x1, x2].map(url => ({ url })));
  _usarCapasDePrueba({
    leer: (async () => ({ extraccionId: 1, productos: [] })) as any,
    asignar: (async (p: any) => ({ estado: 'asignada', opcionIds: p.url === x1 ? [700001] : [700002, 700003], filaId: 'F1', creada: false })) as any,
    comparar: (async (_n: number, _c: string, opcionId: number) => {
      if (opcionId === 700001) throw new Error('La línea no tiene opciones en vía completa para comparar (las de vía liviana no pasan por el comparador técnico).');
      if (opcionId === 700002) return { opciones: [{ opcionId, estado: 'CUMPLE', sinFicha: false }], preguntas: 0 };
      throw new Error('Esta línea no tiene requisitos técnicos heredados del análisis: no hay contra qué comparar.');
    }) as any,
  });
  await procesarColaFichas(15_000);
  const c = await estadoCola(A.id);
  assert.equal(c.listas, 2); assert.equal(c.conError, 0);
  assert.equal(c.manuales, 1);   // x1: solo «a mano»
  assert.equal(c.revisar, 1);    // x2: una cumple y otra se revisa a mano → no se da por cumplida
  assert.equal(c.cumplen, 0);
  paso('«vía liviana» / «sin requisitos» se cuentan «a mano» (no son error) y una ficha con algo sin comparar jamás sale «cumple»');

  // 6 ── Dos pasadas a la vez comparten trabajo: no se duplica nada
  await limpiar();
  const urlsC = await crearDocs(A, 12);
  await encolarFichas(A, actor, urlsC.map(url => ({ url })));
  let llamadasLeer = 0;
  _usarCapasDePrueba({
    leer: (async () => { llamadasLeer++; await dormir(30); return { extraccionId: 1, productos: [] }; }) as any,
    asignar: (async () => ({ estado: 'asignada', opcionIds: [600001], filaId: 'F1', creada: false })) as any,
    comparar: (async (_n: number, _c: string, opcionId: number) => ({ opciones: [{ opcionId, estado: 'CUMPLE', sinFicha: false }], preguntas: 0 })) as any,
  });
  await Promise.all([procesarColaFichas(20_000), procesarColaFichas(20_000), procesarColaFichas(20_000)]);
  assert.equal(llamadasLeer, 12);
  paso('el cron y el arranque al subir no se pisan: cada ficha se lee exactamente una vez (12 fichas → 12 lecturas)');

  console.log(`\n  ${ok} comprobaciones OK contra la base local.\n`);
} finally {
  _usarCapasDePrueba(null);
  await limpiar();
  await pool.end();
}
