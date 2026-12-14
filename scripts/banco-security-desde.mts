// Lectura de UNA VEZ de Banco Security desde un mes dado; la ejecuta el dueño (entra al banco con la clave de .env.local).
// Antes, el túnel a la BD del VPS en el puerto 3307. Uso: npx tsx scripts/banco-security-desde.mts 2026-08
import { readFileSync } from 'node:fs';
for (const l of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = l.match(/^\s*((?:DB|SECURITY)_[A-Z]+)\s*=\s*(.*?)\s*$/);
  // Sin el comentario al final de la línea («valor  # nota»); un «#» pegado al valor se respeta (claves).
  if (m) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').replace(/^(["'])(.*)\1$/, '$2');
}
const desde = process.argv[2] ?? '';
if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(desde)) throw new Error('Indica el mes inicial, por ejemplo 2026-08');
const { leerTransferencias } = await import('@/app/lib/banco-security');
const { guardarSecurity } = await import('@/app/lib/banco-movimientos');
const { resolverChromium } = await import('@/app/lib/mp-descarga-browser');
const { executablePath, args } = await resolverChromium();
const lec = await leerTransferencias({ rut: process.env.SECURITY_RUT!, clave: process.env.SECURITY_CLAVE!, executablePath, args, headless: true, log: (t: string) => console.log(t) }, desde);
console.log(`${lec.periodo}: ${lec.transferencias.length} leídas, ${await guardarSecurity(1, lec.transferencias)} nuevas guardadas.`);
process.exit(0);
