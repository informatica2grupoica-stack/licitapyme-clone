import { conectar } from './scripts/banco-costeos/comun';
const db = await conectar();
const [r]: any = await db.query(`
 SELECT d.licitacion_codigo cod, l.fecha_cierre cierre, LEFT(l.nombre,60) nombre, COUNT(*) docs,
   SUM(CHAR_LENGTH(d.texto_extraido)) chars, GROUP_CONCAT(DISTINCT d.metodo_extraccion) metodos,
   GROUP_CONCAT(DISTINCT LOWER(SUBSTRING_INDEX(d.documento_nombre,'.',-1))) ext, l.monto
 FROM documentos_cache d JOIN licitaciones_cache l ON l.codigo=d.licitacion_codigo
 WHERE d.texto_extraido IS NOT NULL AND CHAR_LENGTH(d.texto_extraido)>500 AND l.fecha_cierre > NOW()
   AND NOT EXISTS (SELECT 1 FROM viabilidad_licitacion v WHERE v.licitacion_codigo=d.licitacion_codigo)
   AND NOT EXISTS (SELECT 1 FROM licitaciones_descartadas x WHERE x.licitacion_codigo=d.licitacion_codigo AND x.cliente_id=1)
   AND d.cliente_id IN (0,1)
 GROUP BY d.licitacion_codigo, l.fecha_cierre, l.nombre, l.monto HAVING chars BETWEEN 15000 AND 250000 AND docs>=2
 ORDER BY l.fecha_cierre LIMIT 60`);
for (const x of r) console.log(x.cod, x.docs, Math.round(x.chars/1000)+'k', x.metodos, x.ext, x.nombre);
console.log(r.length); await db.end();
