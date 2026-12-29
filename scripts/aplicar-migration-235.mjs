// migration-235: ref_empresa_sii, ref_concursal y ref_fuente (revisar al proveedor antes de pagar).
// Uso:  node scripts/aplicar-migration-235.mjs              → ESPEJO local (127.0.0.1:3308, licitank_dev)
//       node scripts/aplicar-migration-235.mjs --produccion → la base de .env.local (DB_*) — solo con OK explícito del dueño
// Idempotente. Deja las tablas vacías: las llena scripts/cargar-riesgo-proveedores.mts o el cron.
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
const con = await mysql.createConnection({ ...conf, connectTimeout: 20000, multipleStatements: true });
try {
  console.log(`\n  Base: ${conf.database} (${conf.host}:${conf.port})${produccion ? '  ← PRODUCCIÓN' : '  (espejo local)'}`);
  await con.query(readFileSync('docs/migration-235-revision-proveedores.sql', 'utf8'));
  console.log(`  Listo: ${(await con.query("SHOW TABLES LIKE 'ref\\_%'"))[0].map(t => Object.values(t)[0]).join(', ')}.\n`);
} finally { await con.end(); }
