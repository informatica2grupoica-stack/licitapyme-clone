// Achica un archivo de docs/memoria/ sin perder nada: mueve las entradas anteriores a una fecha a
// docs/memoria/historial/<modulo>.md (texto íntegro) y deja arriba lo vigente y las reglas de lo archivado.
// Uso: node .claude/skills/memoria-proyecto/archivar.mjs <modulo> <AAAA-MM-DD>            (muestra qué haría)
//      node .claude/skills/memoria-proyecto/archivar.mjs <modulo> <AAAA-MM-DD> --aplicar
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [modulo, corte, aplicar] = process.argv.slice(2);
if (!modulo || !/^\d{4}-\d{2}-\d{2}$/.test(corte || '')) throw new Error('Uso: archivar.mjs <modulo> <AAAA-MM-DD> [--aplicar]');
const ruta = `docs/memoria/${modulo}.md`, rutaHist = `docs/memoria/historial/${modulo}.md`;
const TITULO_REGLAS = '## Reglas que salieron de entradas archivadas';
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const original = readFileSync(ruta, 'utf8');
const texto = original.replace(/\r\n/g, '\n');
const partir = t => t.split(/^(?=## )/m);
const titulo = s => s.split('\n', 1)[0];
const peso = s => Buffer.byteLength(s);
function fecha(h) {
  const iso = h.match(/20\d\d-\d\d-\d\d/);
  if (iso) return iso[0];
  const m = h.match(/\b(\d{1,2})-(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)(?:-(20\d\d))?/i);
  return m ? `${m[3] || corte.slice(0, 4)}-${String(MESES.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
// Una regla va desde «**Regla…**» hasta la siguiente viñeta, párrafo o título.
function reglas(entrada) {
  const out = [], ls = entrada.split('\n');
  for (let i = 1; i < ls.length; i++) {
    if (!/\*\*(Reglas?|Decisi[oó]n(es)?|Decidido)\b[^*]*\*\*/i.test(ls[i])) continue;
    const b = [ls[i].trim().replace(/^[-*] /, '')];
    while (i + 1 < ls.length && ls[i + 1].trim() && !/^\s*([-*] |\d+\. |\*\*|#|\|)/.test(ls[i + 1])) b.push(ls[++i].trim());
    out.push(b.join(' '));
  }
  return out;
}

const [intro, ...secciones] = partir(texto);
const previas = secciones.find(s => titulo(s) === TITULO_REGLAS);
const resto = secciones.filter(s => s !== previas);
const vigentes = resto.filter(s => !fecha(titulo(s)));
const recientes = resto.filter(s => fecha(titulo(s)) && fecha(titulo(s)) >= corte)
  .sort((a, b) => fecha(titulo(b)).localeCompare(fecha(titulo(a)))); // lo más nuevo arriba
const viejas = resto.filter(s => fecha(titulo(s)) && fecha(titulo(s)) < corte);
if (vigentes.length + recientes.length + viejas.length !== resto.length) throw new Error('se perdería una sección');

const nuevas = viejas.flatMap(s => reglas(s).map(r => `- ${fecha(titulo(s))} · ${r}`));
const seccionReglas = nuevas.length || previas
  ? `${TITULO_REGLAS}\n\nLa más nueva manda. Si una contradice «Decisiones vigentes» o una entrada de más abajo, mandan esas.\n\n${[...nuevas, ...(previas ? previas.split('\n').filter(l => l.startsWith('- ')) : [])].join('\n')}\n\n` : '';
const cierra = s => s.replace(/\n*$/, '\n\n');
const AVISO = `> Historial: \`docs/memoria/historial/${modulo}.md\` (no leerlo entero: buscar con grep el código de licitación, negocio o archivo).\n> «Sin commit / sin desplegar» vale solo para el día en que se escribió: comprobar con \`git log\`.\n\n`;
const nuevo = cierra(intro.includes('> Historial:') ? intro : cierra(intro) + AVISO) + vigentes.map(cierra).join('') + seccionReglas + recientes.map(cierra).join('');

const histAntes = existsSync(rutaHist) ? readFileSync(rutaHist, 'utf8').replace(/\r\n/g, '\n') : '';
const cab = `# Historial de ${modulo}\n\nEntradas archivadas, texto íntegro. Es historia: lo que manda está en \`docs/memoria/${modulo}.md\`.\n\n`;
const hist = cab + viejas.map(cierra).join('') + (histAntes ? partir(histAntes).slice(1).join('') : '');
for (const s of viejas) if (!hist.includes(s.trimEnd())) throw new Error('entrada perdida: ' + titulo(s));
for (const s of [...vigentes, ...recientes]) if (!nuevo.includes(s.trimEnd())) throw new Error('sección perdida: ' + titulo(s));

console.log(`${modulo}: ${(peso(texto) / 1024) | 0} KB → ${(peso(nuevo) / 1024) | 0} KB (vigente ${(peso(vigentes.join('')) / 1024) | 0}, reglas ${(peso(seccionReglas) / 1024) | 0}/${nuevas.length}, recientes ${recientes.length}) · archiva ${viejas.length}`);
if (aplicar === '--aplicar') {
  if (readFileSync(ruta, 'utf8') !== original) throw new Error('otra sesión cambió el archivo: repetir');
  mkdirSync('docs/memoria/historial', { recursive: true });
  const nl = original.includes('\r\n') ? '\r\n' : '\n';
  writeFileSync(rutaHist, hist.replace(/\n/g, nl));
  writeFileSync(ruta, nuevo.trimEnd().replace(/\n/g, nl) + nl);
}
