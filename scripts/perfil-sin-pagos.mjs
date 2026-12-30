// Pasa a un administrador a perfil normal con todo habilitado MENOS los pagos (dueño, 29-dic-2026). Los avisos siguen iguales (`avisos_admin`).
// Uso:  node scripts/perfil-sin-pagos.mjs --usuario=ID                         → espejo local, solo muestra el cambio
//       … --aplicar                                                           → lo guarda (deja lo anterior en scripts/scratch para volver atrás)
//       … --produccion                                                        → la base de .env.local (con --aplicar, solo con OK explícito del dueño y DESPUÉS del despliegue)
import mysql from 'mysql2/promise';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const id = Number(process.argv.find(a => a.startsWith('--usuario='))?.split('=')[1]);
const produccion = process.argv.includes('--produccion'), aplicar = process.argv.includes('--aplicar');
if (!id) throw new Error('Falta --usuario=ID');
// Lo mismo que hoy recibe por ser administrador, para que no se quede atrás si se agrega un permiso.
const bloque = readFileSync('app/lib/api-auth.ts', 'utf8').match(/const PERMISOS_ADMIN[^{]*\{([\s\S]*?)\n\};/)[1].replace(/\/\/.*$/gm, '');
const deAdmin = Object.fromEntries([...bloque.matchAll(/(\w+):\s*(true|false)/g)].map(m => [m[1], m[2] === 'true']));
delete deAdmin.reglas_ia;   // se queda como la tenga guardada
const env = {};
for (const line of readFileSync('.env.local', 'utf8').split('\n')) { const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*([^#\r\n]*)/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim(); }
const con = await mysql.createConnection({ connectTimeout: 20000, ...(produccion
  ? { host: env.DB_HOST, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME, port: parseInt(env.DB_PORT || '3306') }
  : { host: '127.0.0.1', user: 'licitank', password: 'licitank_local', database: 'licitank_dev', port: 3308 }) });
try {
  const [[u]] = await con.query('SELECT id, nombre, rol, es_superadmin, permisos FROM usuarios WHERE id = ?', [id]);
  if (!u) throw new Error('No existe ese usuario');
  if (u.es_superadmin) throw new Error('Es el dueño del sistema: no se cambia');
  const antes = typeof u.permisos === 'string' ? JSON.parse(u.permisos) : u.permisos ?? {};
  const despues = { ...antes, ...deAdmin, compras_pagar: false, compras_administracion: false, compras_sin_pagos: true };
  const si = Object.keys(despues).filter(k => despues[k]), no = Object.keys(despues).filter(k => !despues[k]);
  console.log(`\n  ${produccion ? 'PRODUCCIÓN' : 'Espejo local'} — ${u.nombre} (${u.id}): rol ${u.rol} → usuario\n  Con (${si.length}): ${si.join(', ')}\n  Sin (${no.length}): ${no.join(', ')}`);
  if (aplicar) {
    mkdirSync('scripts/scratch', { recursive: true });
    const respaldo = `scripts/scratch/perfil-${id}-${produccion ? 'prod' : 'local'}-${Date.now()}.json`;
    writeFileSync(respaldo, JSON.stringify({ id, rol: u.rol, permisos: antes }, null, 1));
    const [r] = await con.query("UPDATE usuarios SET rol = 'usuario', permisos = ? WHERE id = ? AND rol = ?", [JSON.stringify(despues), id, u.rol]);
    console.log(`  Guardado: ${r.affectedRows} fila. Lo anterior quedó en ${respaldo}\n`);
  } else console.log('  Simulación: no se guardó nada.\n');
} finally { await con.end(); }
