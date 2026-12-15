// Une en bloque las transferencias del banco con las OC que nombran (misma lógica del botón «Buscar pagos» → «Confirmar pago»).
// Antes, el túnel a la BD del VPS en el puerto 3307.
//   npx tsx scripts/banco-unir-masivo.mts <carpeta-salida>                       → SOLO MIRA: arma el plan y lo guarda; no escribe en la base
//   npx tsx scripts/banco-unir-masivo.mts <carpeta-salida> --aplicar --actor <id_usuario> "<nombre>"
//        → guarda respaldo (propuestas + filas de banco_movimiento) y confirma cada propuesta del plan que siga vigente
// Solo se unen propuestas de confianza «alta» cuyo RUT no contradiga (coincide.rut !== false) y cuyos movimientos nombren la OC.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
for (const l of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = l.match(/^\s*(DB_[A-Z]+)\s*=\s*(.*?)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').replace(/^(["'])(.*)\1$/, '$2');
}
const salida = process.argv[2];
if (!salida) throw new Error('Indica la carpeta de salida.');
mkdirSync(salida, { recursive: true });
const aplicar = process.argv.includes('--aplicar');
const ia = process.argv.indexOf('--actor');
const actorId = ia > 0 ? Number(process.argv[ia + 1]) : 0;
const actorNombre = ia > 0 ? process.argv[ia + 2] ?? null : null;
if (aplicar && !(actorId > 0)) throw new Error('Para aplicar indica --actor <id_usuario> "<nombre>".');

const { default: pool } = await import('@/app/lib/db');
const { propuestasDeNegocio, confirmarPropuesta } = await import('@/app/lib/banco-movimientos');
const { foliosDelAsunto } = await import('@/app/lib/banco-match-core');

const [neg] = await pool.query(
  `SELECT DISTINCT n.id FROM obuma_compras o JOIN negocios n ON n.licitacion_codigo = o.licitacion_codigo
    WHERE o.fecha_ingreso >= '2026-07-01' AND o.estado NOT LIKE '%nul%' ORDER BY n.id`) as any;
const plan: any[] = [];
for (const { id } of neg as any[]) {
  try {
    const { propuestas } = await propuestasDeNegocio(Number(id));
    for (const p of propuestas) {
      // --sin-oc-en-asunto 3872,3863: OC que se unen por RUT + nombre + monto exacto aunque el asunto no diga la OC (o la diga pegada, «PAGOOC3859»); las demás reglas siguen igual.
      const iSin = process.argv.indexOf('--sin-oc-en-asunto');
      const permitidas = iSin > 0 ? (process.argv[iSin + 1] ?? '').split(',').map(s => s.trim()) : [];
      const nombran = permitidas.includes(String(p.ocFolio)) || p.movimientos.every((m: any) => foliosDelAsunto(m.descripcion).includes(String(p.ocFolio).toUpperCase()));
      const rutOk = p.coincide?.rut !== false;
      plan.push({ negocioId: Number(id), ocFolio: p.ocFolio, proveedor: p.proveedorNombre, monto: p.monto, confianza: p.confianza, nombranOc: nombran, rutOk,
        // Se excluyen las que traen una transferencia de prueba (≤ $100) y las que solo dejan anticipos (la OC no queda completa): esas las decide una persona.
        seUne: p.confianza === 'alta' && nombran && rutOk && !p.movimientos.some((m: any) => m.cargo <= 100) && p.tipos.some((t: string) => t !== 'ANTICIPO'), coincide: p.coincide, tipos: p.tipos,
        movimientos: p.movimientos.map((m: any) => ({ id: m.id, banco: m.banco, fecha: m.fecha, cargo: m.cargo, documento: m.documento, descripcion: m.descripcion })) });
    }
  } catch (e: any) { console.log(`negocio ${id}: ${e.message}`); }
}
const unir = plan.filter(p => p.seUne);
writeFileSync(join(salida, 'plan-union-pagos.json'), JSON.stringify(plan, null, 2));
console.log(`Propuestas: ${plan.length} · se unirían: ${unir.length} (${unir.reduce((a, p) => a + p.movimientos.length, 0)} movimientos, $${unir.reduce((a, p) => a + p.monto, 0).toLocaleString('es-CL')}) · se dejan para revisar: ${plan.length - unir.length}`);
for (const p of unir) console.log(`  ✔ neg ${p.negocioId} OC ${p.ocFolio} ${String(p.proveedor ?? '').slice(0, 26)} $${p.monto} (${p.movimientos.length} mov, ${p.tipos.join('+')})`);
for (const p of plan.filter(x => !x.seUne)) console.log(`  ? neg ${p.negocioId} OC ${p.ocFolio} ${String(p.proveedor ?? '').slice(0, 26)} $${p.monto} conf=${p.confianza} nombraOC=${p.nombranOc} rutOk=${p.rutOk}`);

if (aplicar) {
  const ids = unir.flatMap(p => p.movimientos.map((m: any) => m.id));
  if (ids.length) {
    const [filas] = await pool.query(`SELECT * FROM banco_movimiento WHERE id IN (?)`, [ids]) as any;
    writeFileSync(join(salida, 'respaldo-banco_movimiento-antes.json'), JSON.stringify(filas, null, 2));
  }
  let ok = 0; const fallos: string[] = [];
  for (const p of unir) {
    try { ok += await confirmarPropuesta(p.negocioId, p.ocFolio, p.movimientos.map((m: any) => m.id), actorId, actorNombre); }
    catch (e: any) { fallos.push(`OC ${p.ocFolio}: ${e.message}`); }
  }
  console.log(`\nPagos creados: ${ok}. Fallos: ${fallos.length}`); fallos.forEach(f => console.log('  ' + f));
  writeFileSync(join(salida, 'resultado-union.json'), JSON.stringify({ creados: ok, fallos }, null, 2));
}
process.exit(0);
