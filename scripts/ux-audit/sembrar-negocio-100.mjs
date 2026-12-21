// Prueba visual (skill licitank-ux-audit): copia el costeo de un negocio del Docker LOCAL a otro con ~100 líneas inventadas.
// Solo contra 127.0.0.1:3308 (nunca producción). Uso: node scripts/ux-audit/sembrar-negocio-100.mjs <origen=1844> <destino=1990>
import mysql from 'mysql2/promise';
const [origen = 1844, destino = 1990] = process.argv.slice(2).map(Number);
const c = await mysql.createConnection({ host: '127.0.0.1', port: 3308, user: 'licitank', password: 'licitank_local', database: 'licitank_dev' });
const [[row]] = await c.query('SELECT modalidad, datos_json, actualizado_por, actualizado_por_nombre FROM negocio_costeo_editor WHERE negocio_id=?', [origen]);
const j = JSON.parse(row.datos_json);
const g0 = j.grupos[0];
for (const g of j.grupos) g.ofertamos = true;   // en la copia se ofertan todos los grupos
let n = Math.max(...j.grupos.flatMap(g => g.filas.map(f => f.item || 0)));
const mat = ['Escritorio modular', 'Silla ergonómica', 'Estante metálico', 'Mesa de trabajo', 'Cajonera móvil', 'Pizarra blanca', 'Casillero 6 puertas', 'Banca de camarín', 'Lavamanos industrial', 'Espejo con marco', 'Carro de peluquería', 'Sillón de corte', 'Lava cabezas', 'Secador de pie', 'Gabinete de acero'];
for (let i = 0; i < 82; i++) {
  n++;
  g0.filas.push({ lineaReal: g0.filas[0].lineaReal, detalle: `${mat[i % mat.length]} — modelo ${100 + i} (dato de prueba UX)`.toUpperCase(), unidad: 'Unidad', skuProveedor: '', cantidad: 1 + (i % 6),
    valorConIva: 20000 + i * 3150, costoRealUnitario: null, link1: '', link2: '', link3: '', id: `ux${String(i).padStart(4, '0')}z`, item: n });
}
await c.query('DELETE FROM negocio_costeo_editor WHERE negocio_id=?', [destino]);
await c.query('INSERT INTO negocio_costeo_editor (negocio_id, modalidad, datos_json, actualizado_por, actualizado_por_nombre, actualizado_at) VALUES (?,?,?,?,?,NOW())',
  [destino, row.modalidad, JSON.stringify(j), row.actualizado_por, row.actualizado_por_nombre]);
console.log('filas en el primer grupo:', g0.filas.length);
await c.end();
