import { readFileSync } from 'node:fs';
for (const l of readFileSync('.env.local','utf8').split(/\r?\n/)) { const m = /^([A-Z0-9_]+)=(.*)$/.exec(l); if (m) process.env[m[1]] = m[2].replace(/\s+#.*$/,'').trim().replace(/^["']|["']$/g,''); }
(async () => {
const pool = (await import('./app/lib/db')).default;
const { obtenerAdjudicacion } = await import('./app/lib/adjudicacion');
for (const c of ['2827-72-LP26','2827-72-R126']) {
  const a: any = await obtenerAdjudicacion(c, { sinRed: true, clienteId: 1 }).catch((e:any)=>{console.log(c,'error',String(e).slice(0,200)); return null;});
  console.log('== acta', c, a ? {esAdjudicada: a.esAdjudicada, claves: Object.keys(a).join(',')} : null);
  for (const l of a?.lineasAdjudicadas || []) console.log('  L', l.correlativo, l.esNuestra ? 'NUESTRA' : 'otro', l.proveedor, l.rutProveedor, 'cant', l.cantidad, 'unit', l.montoUnitario, String(l.producto||'').slice(0,40), '|', String(l.descripcion||'').split(/\n/)[0].slice(0,70));
}
const [p] = await pool.query("SELECT correlativo, subestado, es_servicio, COUNT(*) n, ROUND(SUM(cantidad*IFNULL(monto_unitario,0))) venta FROM compras_producto WHERE negocio_id=609 GROUP BY correlativo, subestado, es_servicio") as any;
console.log(p);
const [o] = await pool.query("SELECT codigo, licitacion_codigo, es_nuestra, empresa_id, total_neto, proveedor_nombre, proveedor_rut FROM ordenes_compra WHERE licitacion_codigo LIKE '2827-72-%'") as any; console.log(o);
const [t] = await pool.query("SELECT * FROM negocios WHERE id=609") as any;
console.log(Object.fromEntries(Object.entries(t[0]).filter(([k,v])=>v!=null && String(v).length<200)));
await pool.end();
})();
