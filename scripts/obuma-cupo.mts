// Cuánto cupo de Obuma se ha gastado hoy, por método y por quién. SOLO lee nuestra base: no llama a Obuma.
//   npx tsx scripts/obuma-cupo.mts            → hoy
//   npx tsx scripts/obuma-cupo.mts 2026-12-03 → otro día
import fs from 'fs';

for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) {
    let v = m[2].trim();
    if (!/^["']/.test(v)) v = v.replace(/\s+#.*$/, '').trim();
    process.env[m[1]] = v.replace(/^["']|["']$/g, '');
  }
}

async function main() {
  const pool = (await import('@/app/lib/db')).default;
  const fecha = process.argv[2] || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const [rows]: any = await pool.query(
    `SELECT metodo, origen, llamadas, usadas_obuma, limite, bloqueado_at FROM obuma_cupo WHERE cliente_id = 1 AND fecha = ? ORDER BY metodo, llamadas DESC`, [fecha]);
  console.log(`Cupo de Obuma del ${fecha}:`);
  console.table(rows);
  await pool.end();
}
main().catch(e => { console.error(e.code === 'ER_NO_SUCH_TABLE' ? 'Todavía no hay consumo anotado.' : e); process.exit(1); });
