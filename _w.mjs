import mysql from 'mysql2/promise';
const C = ['2831-51-LR26','3477-112-LE26','3842-45-LE26','564953-95-LP26'];
let filas = [];
for (let i = 0; i < 52; i++) {
  try {
    const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
    [filas] = await db.query('SELECT licitacion_codigo c, estado, fase, LEFT(error,200) error FROM viabilidad_jobs WHERE licitacion_codigo IN (?)', [C]);
    await db.end();
    if (!filas.some(f => f.estado === 'procesando')) break;
  } catch (e) { console.log('sin conexión', e.message); }
  await new Promise(r => setTimeout(r, 30000));
}
console.log(filas.length ? JSON.stringify(filas) : 'los 4 terminaron sin error');
