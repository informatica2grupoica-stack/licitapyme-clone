// npx tsx scripts/banco-costeos/correr.mts            → compara el lector con la lista esperada de cada caso; sale con 1 si algo cambia.
// npx tsx scripts/banco-costeos/correr.mts --bajar    → primero trae de la BD (solo lectura) los textos que falten en datos/.
// Los textos quedan en datos/ (fuera de git); las listas esperadas, en casos.json. Correrlo antes y después de tocar el lector.
// «a_mano»: comparada con la tabla de las bases. «sin_revisar»: lo que hoy lee el código; avisa cambios, no prueba que esté bien.
import fs from 'fs';
import { DIR, leer, conectar, documentos, type Caso } from './comun';

const casos: Caso[] = JSON.parse(fs.readFileSync(`${DIR}/casos.json`, 'utf8'));
const ruta = (c: string) => `${DIR}/datos/${c}.json`;
fs.mkdirSync(`${DIR}/datos`, { recursive: true });
if (process.argv.includes('--bajar')) {
  const db = await conectar();
  for (const c of casos) if (!fs.existsSync(ruta(c.codigo))) fs.writeFileSync(ruta(c.codigo), JSON.stringify(await documentos(db, c.codigo)));
  await db.end();
}

let malos = 0, omitidos = 0, lineas = 0;
for (const c of casos) {
  if (!fs.existsSync(ruta(c.codigo))) { omitidos++; continue; }
  const leido = leer(JSON.parse(fs.readFileSync(ruta(c.codigo), 'utf8')));
  lineas += c.items.length;
  const difs: string[] = [];
  for (let i = 0; i < Math.max(leido.length, c.items.length); i++) {
    const a = c.items[i], b = leido[i];
    if (a?.nombre !== b?.nombre || a?.cantidad !== b?.cantidad || a?.unidad !== b?.unidad)
      difs.push(`   #${i + 1} esperado ${a ? `${a.cantidad} ${a.unidad} ${a.nombre.slice(0, 40)}` : '(nada)'} | leído ${b ? `${b.cantidad} ${b.unidad} ${b.nombre.slice(0, 40)}` : '(nada)'}`);
  }
  if (difs.length) { malos++; console.log(`✗ ${c.codigo} (${c.revisado}): ${difs.length} diferencia(s)\n${difs.slice(0, 6).join('\n')}`); }
}
console.log(`\n${casos.length - malos - omitidos} de ${casos.length - omitidos} casos iguales · ${lineas} ítems · ${omitidos} sin textos (usa --bajar)`);
process.exit(malos || omitidos ? 1 : 0);
