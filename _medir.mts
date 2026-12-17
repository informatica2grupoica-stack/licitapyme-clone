// Temporal: viabilidad + costeo contra la copia Docker (3308). Se borra al terminar.
import fs from 'fs';
for (const f of ['.env.development.local', '.env.local']) for (const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '').trim();
}
Object.assign(process.env, { DB_HOST: '127.0.0.1', DB_PORT: '3308', DB_USER: 'licitank', DB_PASSWORD: 'licitank_local', DB_NAME: 'licitank_dev', TZ: 'America/Santiago' });
for (const k of ['SMTP_HOST', 'SMTP_PASS', 'EVOLUTION_API_URL', 'EVOLUTION_API_KEY', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) process.env[k] = '';
const [out, parte] = process.argv.slice(2);
const cods = fs.readFileSync(`${out}/cods.txt`, 'utf8').trim().split(/\s+/).filter((_, i) => i % 3 === Number(parte));
const { default: pool } = await import('@/app/lib/db');
const [[w]] = await pool.query('SELECT DATABASE() db') as any;
if (w.db !== 'licitank_dev') throw new Error('no es la copia local');
const { analizarYGuardarViabilidadIA } = await import('@/app/lib/viabilidad-ia');
const { leerInformeViabilidad } = await import('@/app/lib/informe-viabilidad');
const { adaptarViabilidadACosteo } = await import('@/app/lib/generar-costeo');
const { datosCosteoAEditor } = await import('@/app/lib/costeo-editor');
const { documentosDelNegocio } = await import('@/app/lib/costeo-control');
const { validarCosteo, lecturaDeInforme } = await import('@/app/lib/costeo-validacion');
for (const c of cods) {
  try {
    await analizarYGuardarViabilidadIA(c);
    const informe: any = await leerInformeViabilidad(c, 1);
    const estado: any = datosCosteoAEditor(adaptarViabilidadACosteo(c, informe));
    const { fuentes } = await documentosDelNegocio({ id: 0, licitacion_codigo: c, cliente_id: 1 });
    const validacion = validarCosteo(estado, fuentes, lecturaDeInforme(informe));
    fs.writeFileSync(`${out}/res/${c}.json`, JSON.stringify({ informe, estado, validacion }));
    console.log('FIN', c, validacion.estado);
  } catch (e: any) { console.log('FIN', c, 'ERROR', String(e?.message).slice(0, 200)); }
}
process.exit(0);
