// migration-236: banco_cuenta_pagada (cuentas a las que el banco ya transfirió, con su RUT).
// Uso:  node scripts/aplicar-migration-236.mjs              → ESPEJO local (127.0.0.1:3308, licitank_dev)
//       node scripts/aplicar-migration-236.mjs --produccion → la base de .env.local (DB_*) — solo con OK explícito del dueño
// Idempotente. Deja la tabla vacía: la llena «Revisar Security».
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
try {
  console.log(`\n  Base: ${conf.database} (${conf.host}:${conf.port})${produccion ? '  ← PRODUCCIÓN' : '  (espejo local)'}`);
  const antes = (await con.query("SHOW TABLES LIKE 'banco\\_cuenta\\_pagada'"))[0].length;
  console.log(`  Antes: ${antes ? 'ya existía' : 'no existía'}`);
  await con.query(readFileSync('docs/migration-236-cuentas-pagadas.sql', 'utf8'));
  const [cols] = await con.query('SHOW COLUMNS FROM banco_cuenta_pagada');
  const [idx] = await con.query("SHOW INDEX FROM banco_cuenta_pagada WHERE Key_name = 'uq_cuenta_pagada'");
  const [[{ n }]] = await con.query('SELECT COUNT(*) n FROM banco_cuenta_pagada');
  console.log(`  Listo: ${cols.length} columnas (${cols.map(c => c.Field).join(', ')}); clave única: ${idx.map(i => i.Column_name).join(', ')}; ${n} filas.\n`);
} finally { await con.end(); }
