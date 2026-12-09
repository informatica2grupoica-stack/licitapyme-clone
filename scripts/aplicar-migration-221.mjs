// migration-221: tablas soporte_tickets y soporte_mensajes, usuarios.google_sub y password_resets.enviado.
// Uso:  node scripts/aplicar-migration-221.mjs              → ESPEJO local (127.0.0.1:3308, licitank_dev)
//       node scripts/aplicar-migration-221.mjs --produccion → la base de .env.local (DB_*) — solo con OK explícito del dueño
// Idempotente (IF NOT EXISTS en cada paso).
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
const pool = mysql.createPool({ ...conf, multipleStatements: true, connectTimeout: 20000 });

try {
  console.log(`\n  Base: ${conf.database} (${conf.host}:${conf.port})${produccion ? '  ← PRODUCCIÓN' : '  (espejo local)'}`);
  await pool.query(readFileSync('docs/migration-221-soporte-tickets-google.sql', 'utf8'));
  console.log('  Listo: soporte_tickets, soporte_mensajes, usuarios.google_sub, password_resets.enviado.\n');
} finally {
  await pool.end();
}
