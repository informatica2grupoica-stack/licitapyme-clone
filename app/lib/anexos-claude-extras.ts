// app/lib/anexos-claude-extras.ts
// Casillas que el motor de Word no ve y que el borrador de Claude sí tiene que completar: las rayas «___» para marcar
// con X, las celdas de tabla que quedaron vacías, «(debe indicar el ID)», el día en «XX días» y el «(SI/NO)» que
// sobra una vez respondido. Trabaja sobre el Word que ya salió del motor y solo toca texto: no agrega ni quita
// párrafos, filas ni columnas.
import { listarParrafos, rellenarCeldaVacia, abrirDocx, guardarDocx, normalizarParaIds } from '@/app/lib/anexos-docx';
import { extraerTablasCrudo } from '@/app/lib/anexos-detectar';
import type { Pendiente } from '@/app/lib/anexos-claude-core';

const RE_MARQUE_CON_X = /marque.{0,40}\b(x|equis)\b/i;
const RE_RAYA_AL_INICIO = /^[\s\-•]*_{2,}(?!_)\s*\S/;
const RE_PIDE_ID = /[(<[]\s*(?:debe\s+)?(?:indicar|ingresar|anotar|se[ñn]alar)\s+(?:el\s+)?(?:n[°º]\s*)?id\b[^)>\]]*[)>\]]/i;
const RE_DIA_SIN_LLENAR = /\bX{2}\s+d[ií]as?(?=\s+del\s+mes)/; // se va con el «días»: «a 17 del mes de…»
const RE_SI_NO_RESPONDIDO = /(?<=(?:^|[\s_:])(?:S[IÍií]|NO|No)_*)\s*\(\s*S[IÍií]\s*\/\s*N[Oo]\s*\)/;
const RE_SIN_LLENAR = /\(\s*debe\s+indicar[^)]*\)|\bX{2,}\b|<[^<>]{3,60}>|\(\s*s[ií]\s*\/\s*no\s*\)/i;

// El `(?<!\/)` deja fuera los párrafos vacíos autocerrados, que si no se tragan el siguiente.
export const RE_PARRAFO = /<w:p\b[^>]*?w14:paraId="([0-9A-Fa-f]+)"[^>]*(?<!\/)>[\s\S]*?<\/w:p>/g;
const RE_T = /(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/g;
const decodificar = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const codificar = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const textoDeParrafoXml = (parrafo: string) => [...parrafo.matchAll(RE_T)].map(t => decodificar(t[2])).join('');
export const parrafoPorId = (xml: string, paraId: string) =>
  xml.match(new RegExp(`<w:p\\b[^>]*?w14:paraId="${paraId}"[^>]*(?<!\\/)>[\\s\\S]*?<\\/w:p>`));

/** Cambia un tramo del texto de un párrafo aunque venga partido en varios runs; el formato de cada run se conserva. */
export function reemplazarTramo(xml: string, paraId: string, desde: number, hasta: number, valor: string): string {
  const pm = parrafoPorId(xml, paraId);
  if (!pm) return xml;
  let pos = 0;
  const nuevo = pm[0].replace(RE_T, (todo, a: string, cuerpo: string, c: string) => {
    const t = decodificar(cuerpo);
    const ini = pos;
    pos += t.length;
    if (pos <= desde || ini >= hasta) return todo;
    const parte = t.slice(0, Math.max(0, desde - ini)) + (ini <= desde ? valor : '') + t.slice(Math.max(0, hasta - ini));
    return `${a.includes('xml:space') ? a : a.replace('<w:t', '<w:t xml:space="preserve"')}${codificar(parte)}${c}`;
  });
  return xml.slice(0, pm.index) + nuevo + xml.slice(pm.index! + pm[0].length);
}

function reemplazarEnParrafo(xml: string, paraId: string, re: RegExp, valor: string): string {
  const pm = parrafoPorId(xml, paraId);
  const m = pm && textoDeParrafoXml(pm[0]).match(re);
  return m ? reemplazarTramo(xml, paraId, m.index!, m.index! + m[0].length, valor) : xml;
}

/** Lo que se completa sin preguntar: el ID donde el documento lo pide, el día de la fecha y el «(SI/NO)» sobrante. */
export function completarMarcadores(xml: string, datos: { codigo: string; dia?: string | null }): { xml: string; completados: number } {
  let completados = 0;
  for (const p of listarParrafos(xml)) {
    for (const [re, valor] of [[RE_PIDE_ID, datos.codigo], [RE_DIA_SIN_LLENAR, datos.dia ?? '']] as const) {
      if (!valor || !re.test(p.texto)) continue;
      const antes = xml;
      xml = reemplazarEnParrafo(xml, p.paraId, re, valor);
      if (xml !== antes) completados++;
    }
  }
  for (const p of listarParrafos(xml)) {
    if (RE_SI_NO_RESPONDIDO.test(p.texto)) xml = reemplazarEnParrafo(xml, p.paraId, RE_SI_NO_RESPONDIDO, '');
  }
  return { xml, completados };
}

/** Lo mismo sobre un .docx ya generado (pantalla de Pre-postulación y vista previa de firma, sin Claude): el ID de la
 *  licitación y el día se escriben solos. El día es `fecha_hoy_dia`, que en cargarEmpresaEnriquecida se calcula con la
 *  FECHA DE CIERRE de la licitación (regla del dueño); solo sin cierre disponible cae al reloj. Solo reescribe el archivo
 *  si algo cambió. */
export async function completarMarcadoresDeDocx(buffer: Buffer, codigo: string, empresa: object): Promise<Buffer> {
  const { zip, xml } = await abrirDocx(buffer);
  const base = normalizarParaIds(xml).xml;
  const dia = String((empresa as { fecha_hoy_dia?: unknown }).fecha_hoy_dia ?? '');
  const { xml: nuevo } = completarMarcadores(base, { codigo, dia });
  return nuevo === base ? buffer : guardarDocx(zip, nuevo);
}

/** Rayas para marcar con X (id `marca:`) y celdas vacías junto a un texto (id `vacia:`). */
export function casillasExtra(xml: string): Pendiente[] {
  const parrafos = listarParrafos(xml);
  const salida: Pendiente[] = [];

  const desde = parrafos.findIndex(p => RE_MARQUE_CON_X.test(p.texto));
  if (desde >= 0) {
    for (const p of parrafos.slice(desde + 1)) {
      if (RE_RAYA_AL_INICIO.test(p.texto)) salida.push({ id: `marca:${p.paraId}`, etiqueta: `Marque con una X: ${p.texto.replace(/^[\s\-•_]+/, '')}`, categoria: 'decision_del_usuario' });
    }
  }

  for (const tabla of extraerTablasCrudo(xml)) {
    const titulos = tabla.filas[0]?.celdas ?? [];
    tabla.filas.slice(1).forEach(fila => fila.celdas.forEach((celda, c) => {
      const rotulo = fila.celdas.slice(0, c).map(x => x.texto.trim()).filter(Boolean).join(' · ');
      if (!rotulo || celda.texto.trim() || !celda.ultimoParaId) return;
      salida.push({ id: `vacia:${celda.ultimoParaId}`, etiqueta: [titulos[c]?.texto.trim(), rotulo].filter(Boolean).join(' · ') });
    }));
  }
  return salida;
}

export function escribirExtras(xml: string, respuestas: { id: string; valor: string }[]): { xml: string; completados: number } {
  let completados = 0;
  for (const r of respuestas) {
    const [tipo, paraId] = r.id.split(':');
    const antes = xml;
    if (tipo === 'marca') {
      // «No» deja la raya como está. La X va en el centro de la raya, sin cambiar su largo.
      if (!/^\s*(x|s[ií])\s*$/i.test(r.valor)) continue;
      const raya = listarParrafos(xml).find(p => p.paraId === paraId)?.texto.match(/_{2,}/)?.[0];
      if (raya) {
        const medio = Math.floor(raya.length / 2);
        xml = reemplazarEnParrafo(xml, paraId, /_{2,}/, raya.slice(0, medio) + 'X' + raya.slice(medio + 1));
      }
    } else if (tipo === 'vacia') {
      xml = rellenarCeldaVacia(xml, paraId, r.valor);
    }
    if (xml !== antes) completados++;
  }
  return { xml, completados };
}

/** Lo que el documento sigue pidiendo y nadie llenó, para avisarlo. */
export const sinLlenar = (xml: string): string[] =>
  listarParrafos(xml).filter(p => RE_SIN_LLENAR.test(p.texto)).map(p => p.texto.slice(0, 160));
