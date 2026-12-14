// scripts/banco-security-prueba.mts
// PRUEBA del robot de Banco Security (app/lib/banco-security.ts; docs/memoria/bancos.md, 2026-12-11).
// No guarda nada: muestra en pantalla lo que leyó y comprueba que cuadre con los totales del banco.
//
//  · En tu PC (Chrome visible):   npx tsx scripts/banco-security-prueba.mts
//      lee SECURITY_RUT y SECURITY_CLAVE de .env.local (git lo ignora).
//  · En el VPS (sin ventana):     docker exec --env-file .env licitapyme npx tsx scripts/banco-security-prueba.mts --sin-ventana
//      las variables llegan desde el .env del VPS; usa el Chromium del contenedor.
import { readFileSync, existsSync } from 'node:fs';
import { leerSecurity, leerTransferencias, ErrorBanco } from '../app/lib/banco-security';

if (existsSync('.env.local')) {
  for (const l of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
  }
}
const RUT = process.env.SECURITY_RUT || '';
const CLAVE = process.env.SECURITY_CLAVE || '';
if (!RUT || !CLAVE) { console.error('Falta SECURITY_RUT o SECURITY_CLAVE (en .env.local en el PC, o en el .env del VPS).'); process.exit(1); }

const sinVentana = process.argv.includes('--sin-ventana');
const chrome = [
  (process.env.CHROME_EXECUTABLE_PATH || '').replace(/^["']|["']$/g, ''),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  `${process.env.LOCALAPPDATA || ''}\\Google\\Chrome\\Application\\chrome.exe`,
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(p => p && existsSync(p));
if (!chrome) { console.error('No encontré Chrome/Chromium.'); process.exit(1); }

const peso = (n: number | null | undefined) => n == null ? '-' : `$ ${n.toLocaleString('es-CL')}`;
const inicio = Date.now();
// Con --transferencias prueba lo que usa la app: la cartola de transferencias (mes actual y anterior).
if (process.argv.includes('--transferencias')) {
  const r = await leerTransferencias({
    rut: RUT, clave: CLAVE, executablePath: chrome, headless: sinVentana,
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] : [],
    log: t => console.log(`\n▶ ${t}`),
  });
  console.log(`\n✔ ${r.periodo}: ${r.transferencias.length} transferencias en ${Math.round((Date.now() - inicio) / 1000)} s`);
  console.log(`   Con RUT: ${r.transferencias.filter(t => t.rut).length} de ${r.transferencias.length}`);
  for (const t of r.transferencias.slice(-10)) console.log(`   ${t.fecha} | ${t.nombre.slice(0, 40)} | RUT ${t.rut || '(sin RUT)'} | ${peso(t.monto)} | ${t.asunto}`);
  process.exit(0);
}

try {
  const r = await leerSecurity({
    rut: RUT, clave: CLAVE, executablePath: chrome, headless: sinVentana,
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] : [],
    log: t => console.log(`\n▶ ${t}`),
  });
  console.log(`\n✔ Listo en ${Math.round((Date.now() - inicio) / 1000)} s`);
  console.log('  Período:', r.periodo);
  for (const [k, v] of Object.entries(r.saldos)) console.log(`  ${k}: ${peso(v)}`);

  const cargos = r.movimientos.reduce((s, m) => s + m.cargo, 0);
  const abonos = r.movimientos.reduce((s, m) => s + m.abono, 0);
  const cuadra = (a: number, b: number | null | undefined) => b == null ? '(el banco no lo muestra)' : a === Math.abs(b) ? '✔ cuadra' : '✖ NO cuadra';
  console.log('\n  Comprobación contra el banco:');
  console.log(`   Movimientos leídos: ${r.movimientos.length} · el banco dice: ${r.totalRegistrosBanco ?? '?'} ${r.totalRegistrosBanco == null ? '' : r.movimientos.length === r.totalRegistrosBanco ? '✔' : '✖'}`);
  console.log(`   Suma de cargos: ${peso(cargos)} · Total cargos: ${peso(r.saldos['Total cargos'])} ${cuadra(cargos, r.saldos['Total cargos'])}`);
  console.log(`   Suma de abonos: ${peso(abonos)} · Total abonos: ${peso(r.saldos['Total abonos'])} ${cuadra(abonos, r.saldos['Total abonos'])}`);

  console.log('\n  Primeros 5 y últimos 2 movimientos:');
  const muestra = r.movimientos.length > 7 ? [...r.movimientos.slice(0, 5), null, ...r.movimientos.slice(-2)] : r.movimientos;
  for (const m of muestra)
    console.log(m ? `   ${m.fecha} | ${m.descripcion.slice(0, 70)} | cargo ${m.cargo ? peso(m.cargo) : '-'} | abono ${m.abono ? peso(m.abono) : '-'}` : '   …');
} catch (e) {
  const tipo = e instanceof ErrorBanco ? ` [${e.tipo}]` : '';
  console.log(`\n✖ La prueba se detuvo${tipo}: ${(e as Error).message}`);
  process.exitCode = 1;
}
