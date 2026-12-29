// Carga SII y Boletín Concursal en la base LOCAL (Docker 3308):  npx tsx scripts/cargar-riesgo-proveedores.mts
// En producción lo hace el cron /api/cron/riesgo-proveedores.
Object.assign(process.env, { DB_HOST: '127.0.0.1', DB_PORT: '3308', DB_USER: 'licitank', DB_PASSWORD: 'licitank_local', DB_NAME: 'licitank_dev' });
const { cargarSii, cargarConcursal } = await import('../app/lib/proveedor-riesgo-carga');
const { default: pool } = await import('../app/lib/db');
const t = Date.now();
for (const r of await Promise.allSettled([cargarConcursal(), cargarSii()])) console.log(r.status === 'fulfilled' ? r.value : String(r.reason), `${Math.round((Date.now() - t) / 1000)} s`);
await pool.end();
