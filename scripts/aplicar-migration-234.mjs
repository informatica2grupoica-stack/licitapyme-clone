// migration-234: asistente_recuerdo (lo que el equipo le enseña al asistente de la licitación).
// Uso:  node scripts/aplicar-migration-234.mjs              → ESPEJO local (127.0.0.1:3308, licitank_dev)
//       node scripts/aplicar-migration-234.mjs --produccion → la base de .env.local (DB_*) — solo con OK explícito del dueño
// Idempotente (si la tabla ya está, no hace nada).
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
const tablas = async () => (await con.query("SHOW TABLES LIKE 'asistente_recuerdo'"))[0].map(t => Object.values(t)[0]);

try {
  console.log(`\n  Base: ${conf.database} (${conf.host}:${conf.port})${produccion ? '  ← PRODUCCIÓN' : '  (espejo local)'}`);
  const antes = await tablas();
  if (antes.length === 1) console.log('  Ya estaba aplicada: no se hizo nada.\n');
  else {
    await con.query(readFileSync('docs/migration-234-asistente-recuerdos.sql', 'utf8'));
    console.log(`  Listo: ${(await tablas()).join(', ')}.\n`);
  }
} finally {
  await con.end();
}
