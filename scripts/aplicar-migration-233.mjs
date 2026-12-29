// migration-233: compras_solicitud_pago («Mandar a pago» en cada OC).
// Uso:  node scripts/aplicar-migration-233.mjs              → ESPEJO local (127.0.0.1:3308, licitank_dev)
//       node scripts/aplicar-migration-233.mjs --produccion → la base de .env.local (DB_*) — solo con OK explícito del dueño
// Idempotente. Si encuentra la primera versión (sin `banco`) y está VACÍA, la pone al día; con filas, se detiene sin tocar nada.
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
const columnas = async () => (await con.query('SHOW COLUMNS FROM compras_solicitud_pago'))[0].map(c => c.Field);
const tablas = async () => (await con.query("SHOW TABLES LIKE 'compras_solicitud_pago'"))[0].map(t => Object.values(t)[0]);

try {
  console.log(`\n  Base: ${conf.database} (${conf.host}:${conf.port})${produccion ? '  ← PRODUCCIÓN' : '  (espejo local)'}`);
  const antes = await tablas();
  if (antes.length === 1 && (await columnas()).includes('banco')) console.log('  Ya estaba aplicada: no se hizo nada.\n');
  else if (antes.length === 1) {
    const [[{ n }]] = await con.query('SELECT COUNT(*) AS n FROM compras_solicitud_pago');
    if (Number(n) > 0) throw new Error(`Es la versión antigua y tiene ${n} filas: no se tocó nada.`);
    // Una sola orden: o queda completa o no cambia nada.
    await con.query(`ALTER TABLE compras_solicitud_pago
      MODIFY estado ENUM('POR_REVISAR','SUBIDO','PAGADO','DEVUELTO','ANULADO') NOT NULL DEFAULT 'POR_REVISAR',
      DROP COLUMN pago_id,
      ADD COLUMN banco VARCHAR(20) NULL AFTER motivo,
      ADD COLUMN subido_por INT NULL AFTER banco,
      ADD COLUMN subido_por_nombre VARCHAR(160) NULL AFTER subido_por,
      ADD COLUMN subido_at DATETIME NULL AFTER subido_por_nombre,
      ADD COLUMN subido_texto VARCHAR(500) NULL AFTER subido_at,
      ADD COLUMN subido_adjuntos_json TEXT NULL AFTER subido_texto,
      ADD COLUMN pagado_at DATETIME NULL AFTER subido_adjuntos_json`);
    console.log('  Era la versión antigua y estaba vacía: quedó al día.\n');
  }
  else {
    await con.query(readFileSync('docs/migration-233-solicitud-pago.sql', 'utf8'));
    console.log(`  Listo: ${(await tablas()).join(', ')}.\n`);
  }
} finally {
  await con.end();
}
