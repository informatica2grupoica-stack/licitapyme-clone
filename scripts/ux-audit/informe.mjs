// Genera artifacts/ux-audit/report.md (tabla antes/después) a partir de los metricas.json. Uso: node scripts/ux-audit/informe.mjs
import fs from 'node:fs';
const a = JSON.parse(fs.readFileSync('artifacts/ux-audit/before/metricas.json', 'utf8'));
const b = JSON.parse(fs.readFileSync('artifacts/ux-audit/after/metricas.json', 'utf8'));
const nombres = { resumen: 'Resumen', documentos: 'Documentos', lineas: 'Líneas', viabilidad: 'Viabilidad', preguntas: 'Preguntas', auditor: 'Auditor (negocio 1844, 6 ítems)', 'auditor-112-items': 'Auditor (negocio de prueba, 112 ítems)', postulacion: 'Postulación' };
let tabla = '';
for (const vp of ['1280x720', '1440x900']) {
  tabla += `\n### Viewport ${vp}\n\n| Módulo | Antes (px) | Después (px) | Cambio | Pantallas antes → después |\n|---|---:|---:|---:|---:|\n`;
  for (const k of Object.keys(nombres)) {
    const x = a.find(m => m.viewport === vp && m.modulo === k), y = b.find(m => m.viewport === vp && m.modulo === k);
    const d = Math.round((y.scrollHeight - x.scrollHeight) / x.scrollHeight * 100);
    tabla += `| ${nombres[k]} | ${x.scrollHeight} | ${y.scrollHeight} | ${d > 0 ? '+' : ''}${d} % | ${(x.scrollHeight / x.clientHeight).toFixed(1)} → ${(y.scrollHeight / y.clientHeight).toFixed(1)} |\n`;
  }
}
fs.writeFileSync('artifacts/ux-audit/tabla.md', tabla);
console.log(tabla);
