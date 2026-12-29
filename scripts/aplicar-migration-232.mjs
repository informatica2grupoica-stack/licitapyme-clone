// migration-232: compras_cotizacion.flete_elegido (el flete de la cotización va aparte, con casilla).
// Uso:  node scripts/aplicar-migration-232.mjs              → ESPEJO local (127.0.0.1:3308, licitank_dev)
//       node scripts/aplicar-migration-232.mjs --produccion → la base de .env.local (DB_*) — solo con OK explícito del dueño
// Idempotente (si la columna ya está, no hace nada).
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
const columnas = async () => (await con.query("SHOW COLUMNS FROM compras_cotizacion LIKE 'flete_elegido'"))[0].map(c => c.Field);

try {
  console.log(`\n  Base: ${conf.database} (${conf.host}:${conf.port})${produccion ? '  ← PRODUCCIÓN' : '  (espejo local)'}`);
  const antes = await columnas();
  if (antes.length === 1) console.log('  Ya estaba aplicada: no se hizo nada.\n');
  else {
    await con.query('SET SESSION lock_wait_timeout = 10'); // si la tabla está ocupada, falla en vez de trabar Compras
    await con.query(readFileSync('docs/migration-232-flete-elegido.sql', 'utf8'));
    console.log(`  Listo: ${(await columnas()).join(', ')}.\n`);
  }
} finally {
  await con.end();
}
