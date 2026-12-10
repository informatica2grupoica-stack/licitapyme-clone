// Prueba temporal: analiza sin guardar nada. Uso: tsx _ab.mts <codigo> <modelo|-> <salida.json>
import fs from 'fs';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '');
}
const [codigo, modelo, salida] = process.argv.slice(2);
if (modelo !== '-') process.env.VIABILIDAD_MODELO_GRANDE = modelo; else delete process.env.VIABILIDAD_MODELO_GRANDE;
process.env.VIABILIDAD_CHECKPOINT = '0';
const pool = (await import('@/app/lib/db')).default as any;
const { analizarYGuardarViabilidadIA } = await import('@/app/lib/viabilidad-ia');
const original = pool.query.bind(pool);
let informe: any = null;
pool.query = (sql: any, p?: any) => {
  const q = String(sql?.sql ?? sql);
  if (/^\s*(SELECT|SHOW)/i.test(q)) return original(sql, p);
  if (/viabilidad_licitacion/.test(q) && Array.isArray(p)) for (const v of p) if (typeof v === 'string' && v.includes('_informe_ia_v3')) informe = JSON.parse(v)._informe_ia_v3;
  return Promise.reject(new Error('solo lectura (prueba)'));
};
pool.execute = pool.query;
const t0 = Date.now();
try { await analizarYGuardarViabilidadIA(codigo, undefined, { fresco: true }); } catch (e: any) { console.log('fin:', e.message); }
if (informe) fs.writeFileSync(salida, JSON.stringify(informe));
console.log('RESULTADO', codigo, modelo, Math.round((Date.now() - t0) / 1000) + 's', informe ? 'capturado' : 'SIN INFORME');
process.exit(0);
