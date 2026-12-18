// PRUEBA DE LECTURA DE COTIZACIONES — relee documentos reales SIN guardar nada en ninguna cotización (de la BD solo hace SELECT;
// la IA sí cuesta y queda anotada en ia_uso). Compara con lo que hoy está guardado, para ver si la lectura nueva mejora o empeora.
//
//   npx tsx scripts/probar-lectura.mts --negocio --n=10             → últimos documentos leídos por el Auditor
//   npx tsx scripts/probar-lectura.mts --negocio --fallidas --n=10  → los que HOY fallan
//   npx tsx scripts/probar-lectura.mts --compras --n=10             → últimas cotizaciones de Compras
//   npx tsx scripts/probar-lectura.mts --compras --id=342,351       → unas en particular
//   npx tsx scripts/probar-lectura.mts --carpeta="C:/ruta/archivos" → archivos sueltos (se leen como en Negocio)
//
// El detalle (texto leído incluido) queda en scripts/banco-lectura/datos/ (fuera de git: trae proveedores y precios reales).
import fs from 'node:fs';
import path from 'node:path';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z_0-9]+)=([^#\r]*)/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim(); }

const arg = (n: string) => process.argv.find(a => a === `--${n}` || a.startsWith(`--${n}=`));
const valor = (n: string) => arg(n)?.split('=').slice(1).join('=') || '';
const N = Number(valor('n')) || 5;
const ids = valor('id').split(',').map(Number).filter(Boolean);

const { default: pool } = await import('../app/lib/db');
const { normalizarExtraccion } = await import('../app/lib/auditor-opciones-core');   // la misma regla de precio que usa la pantalla

interface Fila { id: string; nombre: string; ok: boolean; antes: string; ahora: string; metodo: string; avisos: string[]; segundos: number; detalle?: unknown }
const filas: Fila[] = [];
const resumen = (precios: Array<number | null>) => {
  const p = precios.filter((x): x is number => x != null && x > 0).sort((a, b) => a - b);
  return `${precios.length} ítems, suma ${Math.round(p.reduce((a, b) => a + b, 0))}`;
};

async function probar(id: string, nombre: string, antes: string, leer: () => Promise<{ precios: Array<number | null>; metodo: string; avisos: string[]; detalle: unknown }>) {
  const t0 = Date.now();
  process.stdout.write(`· ${id} ${nombre.slice(0, 50)}… `);
  try {
    const r = await leer();
    filas.push({ id, nombre, ok: true, antes, ahora: resumen(r.precios), metodo: r.metodo, avisos: r.avisos, segundos: Math.round((Date.now() - t0) / 1000), detalle: r.detalle });
  } catch (e) {
    filas.push({ id, nombre, ok: false, antes, ahora: `FALLÓ: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`, metodo: '-', avisos: [], segundos: Math.round((Date.now() - t0) / 1000) });
  }
  const f = filas[filas.length - 1];
  console.log(`${f.segundos}s\n    antes: ${f.antes}\n    ahora: ${f.ahora} (${f.metodo})${f.avisos.length ? `\n    avisos: ${f.avisos.join(' | ').slice(0, 300)}` : ''}`);
}

const preciosAuditor = (salida: any): Array<number | null> => normalizarExtraccion({ salida, texto: '' } as any).map(p => p.precio);

if (arg('negocio')) {
  const { leerDocumento } = await import('../app/lib/auditor-lector');
  const [rows] = await pool.query(
    `SELECT id, documento_url, documento_nombre, modo, extraccion_json, error FROM auditor_extraccion
      WHERE documento_url IS NOT NULL AND documento_url LIKE '%.r2.dev%' AND ${ids.length ? 'id IN (?)' : arg('fallidas') ? 'error IS NOT NULL' : 'error IS NULL'}
      ORDER BY id DESC LIMIT ?`, ids.length ? [ids, ids.length] : [N]) as any;
  for (const r of rows) {
    let antes = r.error ? `FALLÓ: ${String(r.error).slice(0, 150)}` : '-';
    try { if (!r.error) antes = resumen(preciosAuditor((typeof r.extraccion_json === 'string' ? JSON.parse(r.extraccion_json) : r.extraccion_json).salida)); } catch { /* sin lectura previa */ }
    await probar(`aud-${r.id}`, r.documento_nombre || r.documento_url, antes, async () => {
      const l = await leerDocumento(r.documento_url, r.documento_nombre || 'documento', r.modo || 'comercial');
      return { precios: preciosAuditor(l.salida), metodo: l.metodo, avisos: l.salida.observaciones || [], detalle: { texto: l.texto, salida: l.salida } };
    });
  }
}

const { extraerDatosCotizacionDeDocumento } = arg('compras') ? await import('../app/lib/compras-cotizacion-ocr') : { extraerDatosCotizacionDeDocumento: null };
if (extraerDatosCotizacionDeDocumento) {
  const [rows] = await pool.query(
    `SELECT id, archivo_url, archivo_nombre, precio_unitario_bruto, precio_unitario, descripcion_libre FROM compras_cotizacion
      WHERE archivo_url IS NOT NULL AND archivo_url LIKE '%.r2.dev%' ${ids.length ? 'AND id IN (?)' : ''} ORDER BY id DESC LIMIT ?`,
    ids.length ? [ids, ids.length] : [N]) as any;
  for (const r of rows) {
    const lineasAntes = String(r.descripcion_libre || '').startsWith('LÍNEAS DEL DOCUMENTO') ? String(r.descripcion_libre).split('\n\n')[0].split('\n').length - 1 : 0;
    await probar(`cot-${r.id}`, r.archivo_nombre || r.archivo_url, `${lineasAntes} líneas, precio principal ${r.precio_unitario_bruto ?? r.precio_unitario ?? '-'}`, async () => {
      const res = await fetch(r.archivo_url);
      if (!res.ok) throw new Error(`no se pudo descargar (HTTP ${res.status})`);
      const x = await extraerDatosCotizacionDeDocumento!(r.archivo_url, Buffer.from(await res.arrayBuffer()), (res.headers.get('content-type') || '').split(';')[0]);
      if (!x) throw new Error('no se reconoció como cotización');
      return { precios: x.lineas.length ? x.lineas.map(l => l.precioUnitario) : [x.precioUnitario], metodo: `${x.lineas.length} líneas, principal ${x.precioUnitario ?? '-'}, cuadra: ${x.lineasCuadran}`, avisos: x.avisosLectura, detalle: x };
    });
  }
}

const carpeta = valor('carpeta');
if (carpeta) {
  const { transcribirArchivo } = await import('../app/lib/lectura-archivo');
  const { leerSinGuardar } = await import('../app/lib/auditor-lector');
  for (const nombre of fs.readdirSync(carpeta).filter(f => fs.statSync(path.join(carpeta, f)).isFile()).slice(0, Number(valor('n')) || 50)) {
    await probar('archivo', nombre, '-', async () => {
      const t = await transcribirArchivo({ buffer: fs.readFileSync(path.join(carpeta, nombre)), nombre }, { ocrSiTextoEscaso: true, modulo: 'auditor' });
      const l = await leerSinGuardar(t.texto, nombre, 'comercial');
      return { precios: preciosAuditor(l.salida), metodo: t.metodo, avisos: [...(t.avisos || []), ...(l.salida.observaciones || [])], detalle: { texto: t.texto, salida: l.salida } };
    });
  }
}

if (!filas.length) console.log('Nada que probar: usa --negocio, --compras o --carpeta="ruta".');
else {
  const dir = 'scripts/banco-lectura/datos';
  fs.mkdirSync(dir, { recursive: true });
  const salida = `${dir}/prueba-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(salida, JSON.stringify(filas, null, 1));
  console.log(`\nLeídos ${filas.filter(f => f.ok).length}/${filas.length}. Detalle: ${salida}`);
}
await pool.end();
process.exit(0);
