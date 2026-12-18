// Lee las cotizaciones de generar-pruebas.mts con los DOS lectores y compara con esperado.json. No guarda nada en la BD (la IA sí cuesta).
//   npx tsx scripts/banco-lectura/leer-pruebas.mts
import fs from 'node:fs';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z_0-9]+)=([^#\r]*)/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim(); }
const DIR = 'scripts/banco-lectura/datos/pruebas-1548962-3';
const { extraerDatosCotizacionDeDocumento } = await import('../../app/lib/compras-cotizacion-ocr');
const { transcribirArchivo } = await import('../../app/lib/lectura-archivo');
const { leerSinGuardar } = await import('../../app/lib/auditor-lector');
const { normalizarExtraccion } = await import('../../app/lib/auditor-opciones-core');   // la misma regla de precio que usa la pantalla
const { default: pool } = await import('../../app/lib/db');

const MIME: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const esperado = JSON.parse(fs.readFileSync(`${DIR}/esperado.json`, 'utf8')) as Record<string, any>;
const solo = process.argv[2];
const detalle: Record<string, unknown> = {};
/** Cuántos precios unitarios esperados aparecen en lo leído (cada leído sirve una sola vez). */
const aciertos = (lineas: any[], leidos: Array<number | null>) => {
  const libres = [...leidos];
  const faltan = lineas.filter(l => { const i = libres.findIndex(x => x != null && Math.abs(x - l.unit) <= 1); if (i < 0) return true; libres.splice(i, 1); return false; });
  return { ok: lineas.length - faltan.length, de: lineas.length, faltan: faltan.map(f => `${f.d.slice(0, 25)}=${f.unit}`) };
};

for (const [archivo, e] of Object.entries(esperado)) {
  if (solo && !archivo.startsWith(solo)) continue;
  const buffer = fs.readFileSync(`${DIR}/${archivo}`);
  console.log(`\n=== ${archivo}  (esperado: ${e.lineas.length} líneas, neto/total ${e.neto}, IVA incluido ${e.iva}, flete ${e.flete}, dcto global ${e.dcto})`);
  try {
    const t0 = Date.now();
    const x = await extraerDatosCotizacionDeDocumento(`${DIR}/${archivo}`, buffer, MIME[archivo.split('.').pop()!]);
    const a = aciertos(e.lineas, x?.lineas.map(l => l.precioUnitario) || []);
    console.log(`COMPRAS  ${Math.round((Date.now() - t0) / 1000)}s  precios ${a.ok}/${a.de} (${x?.lineas.length} líneas) · suman ${x?.precioTotal} cuadra=${x?.lineasCuadran} · IVAincl=${x?.ivaIncluido} flete=${x?.fleteMonto} inclFlete=${x?.incluyeFlete} dcto=${x?.descuentoPct} · «${x?.proveedorNombre}» ${x?.proveedorRut} · vig=${x?.vigenciaAt} min=${x?.minimoVenta}`);
    if (a.faltan.length) console.log('         faltan:', a.faltan.join(' ; '));
    if (x?.avisosLectura.length) console.log('         avisos:', x.avisosLectura.join(' | ').slice(0, 400));
    detalle[`compras ${archivo}`] = x;
  } catch (err) { console.log('COMPRAS  FALLÓ:', String(err).slice(0, 200)); }
  try {
    const t0 = Date.now();
    const t = await transcribirArchivo({ buffer, nombre: archivo }, { ocrSiTextoEscaso: true, modulo: 'auditor' });
    const l = await leerSinGuardar(t.texto, archivo, 'comercial');
    const prods = l.salida.productos || [];
    const a = aciertos(e.lineas, normalizarExtraccion({ salida: l.salida, texto: t.texto } as any).map(p => p.precio));
    console.log(`NEGOCIO  ${Math.round((Date.now() - t0) / 1000)}s  precios ${a.ok}/${a.de} (${prods.length} ítems, ${t.metodo}) · IVA=${[...new Set(prods.map(p => p.comercial?.iva))].join(',')} · «${l.salida.proveedor?.razon_social?.valor}» ${l.salida.proveedor?.rut?.valor}`);
    if (a.faltan.length) console.log('         faltan:', a.faltan.join(' ; '));
    if (l.salida.observaciones?.length) console.log('         observaciones:', l.salida.observaciones.join(' | ').slice(0, 400));
    detalle[`negocio ${archivo}`] = { texto: t.texto, salida: l.salida };
  } catch (err) { console.log('NEGOCIO  FALLÓ:', String(err).slice(0, 200)); }
}
fs.writeFileSync(`${DIR}/resultado.json`, JSON.stringify(detalle, null, 1));
await pool.end();
process.exit(0);
