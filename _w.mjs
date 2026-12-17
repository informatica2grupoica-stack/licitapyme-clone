import mysql from 'mysql2/promise';
let filas = [];
for (let i = 0; i < 52; i++) {
  try {
    const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
    [filas] = await db.query("SELECT estado, fase, LEFT(error,200) error, iniciado_at, TIMESTAMPDIFF(SECOND, actualizado_at, UTC_TIMESTAMP()) sin_latido_s FROM viabilidad_jobs WHERE licitacion_codigo='3842-45-LE26'");
    await db.end();
    if (!filas.some(f => f.estado === 'procesando' && f.sin_latido_s < 180)) break;
  } catch (e) { console.log('sin conexión', e.message); }
  await new Promise(r => setTimeout(r, 30000));
}
console.log(filas.length ? JSON.stringify(filas) : 'terminó sin error');
