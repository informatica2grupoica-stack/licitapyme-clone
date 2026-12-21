// SOLO Docker local (127.0.0.1:3308). Copia las opciones reales del ítem 2.1 del negocio 1844 (con respaldos, lecturas y verificaciones)
// al primer ítem del negocio de prueba 1990, N veces (nombre de proveedor distinto), para ver un ítem con 6 opciones. No toca el 1844.
import mysql from 'mysql2/promise';
const ORIGEN = 1844, DEST = 1990, VECES = 3;
const c = await mysql.createConnection({ host: '127.0.0.1', port: 3308, user: 'root', password: 'licitank_local', database: 'licitank_dev' });
const [[ed]] = await c.query('SELECT datos_json FROM negocio_costeo_editor WHERE negocio_id=?', [DEST]);
const d = typeof ed.datos_json === 'string' ? JSON.parse(ed.datos_json) : ed.datos_json;
const filaDest = d.grupos.find(g => g.ofertamos && g.filas?.length).filas[0].id;
const [ops] = await c.query("SELECT * FROM auditor_opcion WHERE negocio_id=? AND fila_id=(SELECT fila_id FROM auditor_opcion WHERE negocio_id=? ORDER BY id LIMIT 1) AND estado<>'descartada'", [ORIGEN, ORIGEN]);
// limpiar siembras anteriores en el destino
const [prev] = await c.query('SELECT id FROM auditor_opcion WHERE negocio_id=?', [DEST]);
for (const { id } of prev) for (const t of ['auditor_verificacion_tecnica', 'auditor_verificacion_costo', 'auditor_extraccion', 'auditor_respaldo', 'auditor_evento']) await c.query(`DELETE FROM ${t} WHERE opcion_id=?`, [id]);
await c.query('DELETE FROM auditor_opcion WHERE negocio_id=?', [DEST]);
const cp = (row, over) => { const r = { ...row, ...over }; delete r.id; return r; };
const ins = async (t, row) => { const k = Object.keys(row); const [r] = await c.query(`INSERT INTO ${t} (${k.map(x => `\`${x}\``).join(',')}) VALUES (${k.map(() => '?').join(',')})`, k.map(x => { const v = row[x]; return v && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v; })); return r.insertId; };
let n = 0;
for (let v = 0; v < VECES; v++) for (const o of ops) {
  const sufijo = v ? ` (alt. ${v})` : '';
  const nid = await ins('auditor_opcion', cp(o, { negocio_id: DEST, fila_id: filaDest, origen: 'prueba_ux', estado: 'formalizada', proveedor_razon_social: (o.proveedor_razon_social || 'Proveedor') + sufijo }));
  const mapR = new Map(), mapE = new Map();
  const [rs] = await c.query('SELECT * FROM auditor_respaldo WHERE opcion_id=?', [o.id]);
  for (const r of rs) mapR.set(r.id, await ins('auditor_respaldo', cp(r, { opcion_id: nid, negocio_id: DEST, extraccion_id: null })));
  const [es] = await c.query('SELECT * FROM auditor_extraccion WHERE opcion_id=?', [o.id]);
  for (const e of es) mapE.set(e.id, await ins('auditor_extraccion', cp(e, { opcion_id: nid, negocio_id: DEST, respaldo_id: mapR.get(e.respaldo_id) ?? null })));
  for (const r of rs) if (r.extraccion_id && mapE.has(r.extraccion_id)) await c.query('UPDATE auditor_respaldo SET extraccion_id=? WHERE id=?', [mapE.get(r.extraccion_id), mapR.get(r.id)]);
  for (const t of ['auditor_verificacion_tecnica', 'auditor_verificacion_costo']) { const [vs] = await c.query(`SELECT * FROM ${t} WHERE opcion_id=?`, [o.id]); for (const x of vs) await ins(t, cp(x, { opcion_id: nid, negocio_id: DEST })); }
  n++;
}
console.log(`listo: ${n} opciones copiadas al ítem`, filaDest, 'del negocio', DEST);
await c.end();
