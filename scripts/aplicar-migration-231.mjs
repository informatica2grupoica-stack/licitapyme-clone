// migration-231: permiso `anexos` para todos los perfiles no administradores de Grupo ICA.
// Uso:  node scripts/aplicar-migration-231.mjs              → ESPEJO local (127.0.0.1:3308, licitank_dev)
//       node scripts/aplicar-migration-231.mjs --produccion → la base de .env.local (DB_*) — solo con OK explícito del dueño
// Idempotente. En una transacción: si cambia algo distinto de `anexos`, se deshace.
import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';

const produccion = process.argv.includes('--produccion');
const env = {};
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*([^#\r\n]*)/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
}
const conf = produccion
  ? { host: env.DB_HOST, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME, port: parseInt(env.DB_PORT || '3306') }
  : { host: '127.0.0.1', user: 'licitank', password: 'licitank_local', database: 'licitank_dev', port: 3308 };
const con = await mysql.createConnection({ ...conf, connectTimeout: 20000 });
const leer = async () => (await con.query('SELECT id, cliente_id, rol, permisos FROM usuarios ORDER BY id FOR UPDATE'))[0]
  .map(u => ({ ...u, permisos: (typeof u.permisos === 'string' ? JSON.parse(u.permisos) : u.permisos) ?? {} }));
const sinAnexos = us => JSON.stringify(us.map(({ permisos: { anexos, ...p }, ...u }) => [u.id, u.rol, Object.entries(p).sort()]));

try {
  console.log(`\n  Base: ${conf.database} (${conf.host}:${conf.port})${produccion ? '  ← PRODUCCIÓN' : '  (espejo local)'}`);
  await con.beginTransaction();
  const antes = await leer();
  await con.query(readFileSync('docs/migration-231-anexos-todos-los-perfiles.sql', 'utf8'));
  const despues = await leer();
  const alcanza = u => u.rol !== 'admin' && Number(u.cliente_id) === 1;
  const bien = sinAnexos(antes) === sinAnexos(despues)
    && despues.every((u, i) => (alcanza(u) ? u.permisos.anexos === true : u.permisos.anexos === antes[i].permisos.anexos));
  if (!bien) throw new Error('Cambió algo que no debía: no se guardó nada.');
  await con.commit();
  const nuevos = despues.filter((u, i) => u.permisos.anexos === true && antes[i].permisos.anexos !== true);
  console.log(`  Listo: ${despues.filter(alcanza).length} con Anexos, ${nuevos.length} nuevos (ids ${nuevos.map(u => u.id).join(', ') || '—'}).\n`);
} catch (e) {
  await con.rollback();
  throw e;
} finally {
  await con.end();
}
