// Pasa TODOS los proveedores del catálogo LOCAL por la revisión de SII y quiebras:  npx tsx scripts/probar-riesgo-proveedores.mts
// Solo lee, y no le pregunta al SII por la factura electrónica: serían miles de consultas seguidas. Antes: node scripts/aplicar-migration-235.mjs  y  npx tsx scripts/cargar-riesgo-proveedores.mts
Object.assign(process.env, { DB_HOST: '127.0.0.1', DB_PORT: '3308', DB_USER: 'licitank', DB_PASSWORD: 'licitank_local', DB_NAME: 'licitank_dev' });
const { revisarRiesgoRut } = await import('../app/lib/proveedor-riesgo');
const { default: pool } = await import('../app/lib/db');
const [filas] = await pool.query('SELECT rut, MIN(nombre_empresa) AS nombre FROM compras_proveedor WHERE rut IS NOT NULL GROUP BY rut') as any;
const t = Date.now(), cuenta: Record<string, number> = {}, motivos: Record<string, number> = {}, ver: string[] = [];
for (let i = 0; i < filas.length; i += 10) await Promise.all(filas.slice(i, i + 10).map(async (p: any) => {
  const r = await revisarRiesgoRut(p.rut, async () => true);
  cuenta[r.color] = (cuenta[r.color] ?? 0) + 1;
  for (const m of [...r.graves, ...r.alertas, ...r.sinRevisar]) { const k = `${r.color}: ${m.texto.slice(0, 34)}`; motivos[k] = (motivos[k] ?? 0) + 1; }
  if (r.color === 'rojo' || r.color === 'amarillo') ver.push(`${r.color.padEnd(8)} ${p.rut}  ${p.nombre}: ${[...r.graves, ...r.alertas].map(m => m.texto).join(' ')}`);
}));
console.log(ver.sort().reverse().join('\n'), '\n', cuenta, motivos, `${filas.length} RUT en ${Date.now() - t} ms`);
await pool.end();
