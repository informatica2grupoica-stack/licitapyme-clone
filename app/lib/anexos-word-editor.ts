// app/lib/anexos-word-editor.ts
// Editar un .docx como en Word sin reconstruirlo: la pantalla muestra una COPIA con marcas (vistaEditable) y al guardar
// se reescriben sobre el original solo los párrafos y las imágenes que la persona cambió. Sin red ni base de datos.
import type JSZip from 'jszip';
import { conAlineacion, insertarImagenEnParrafo, xmlEscape } from '@/app/lib/anexos-docx';

/** Un trozo de texto con un solo formato. `r` = run del que hereda la letra («idPárrafo:número»); null = la del párrafo. */
export interface Tramo { r: string | null; t: string; b?: boolean; i?: boolean; u?: boolean; pt?: number }
export interface Parte { alinear?: 'izquierda' | 'centro' | 'derecha'; tramos: Tramo[] }
/** Un párrafo editado. Varias partes = se partió con Enter; ninguna = se borró. */
export interface ParrafoEditado { id: string; partes: Parte[] }
/** Firma o timbre ya puestos. Medidas en px (96 por pulgada), desde el borde de la columna y del párrafo. */
export interface SelloPuesto { r: string; ancho: number; alto: number; x?: number | 'left' | 'center' | 'right'; y?: number }
/** Dónde queda una firma o timbre: uno que ya estaba (`r`) o una imagen nueva de la empresa (`imagen`). */
export interface SelloNuevo { r?: string; imagen?: string; id: string; x: number; y: number; ancho: number; alto: number }

const EMU_POR_PX = 9525;

interface Bloque { ini: number; fin: number; xml: string }
/** Los `<w:tag>` de primer nivel de un trozo, sin entrar en los que van dentro de otro (cuadros de texto). */
function bloques(xml: string, tag: string): Bloque[] {
  const salida: Bloque[] = [];
  let hondo = 0, ini = 0;
  for (const m of xml.matchAll(new RegExp(`<w:${tag}(?:\\s[^>]*)?/?>|</w:${tag}>`, 'g'))) {
    const fin = m.index + m[0].length;
    if (m[0].endsWith('/>')) { if (!hondo) salida.push({ ini: m.index, fin, xml: m[0] }); continue; }
    if (m[0][1] !== '/') { if (!hondo++) ini = m.index; }
    else if (!--hondo) salida.push({ ini, fin, xml: xml.slice(ini, fin) });
  }
  return salida;
}

interface Parrafo extends Bloque { id: string; apertura: string; pPr: string; cuerpo: string; runs: (Bloque & { fijo: boolean })[] }
function parrafos(xml: string): Parrafo[] {
  return bloques(xml, 'p').flatMap(p => {
    const apertura = p.xml.match(/^<w:p(?:\s[^>]*)?>/)![0];
    const id = apertura.match(/w14:paraId="([0-9A-Fa-f]+)"/)?.[1];
    if (!id) return [];
    const todo = p.xml.slice(apertura.length, -'</w:p>'.length);
    const pPr = /^\s*<w:pPr>/.test(todo) ? todo.slice(0, bloques(todo, 'pPr')[0].fin) : '';
    const cuerpo = todo.slice(pPr.length);
    return [{ ...p, id, apertura, pPr, cuerpo, runs: bloques(cuerpo, 'r').map(r => ({ ...r, fijo: esFijo(r.xml) })) }];
  });
}

const rPrDe = (xml: string) => xml.replace(/<w:rPrChange\b[\s\S]*?<\/w:rPrChange>/g, '').match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? '';
/** Un run con algo más que texto (imagen, campo, símbolo, salto de hoja) no se edita: se conserva tal cual. */
const esFijo = (run: string) => /<(?!\/)/.test(run.replace(/^<w:r(?:\s[^>]*)?>/, '').replace(/<w:rPr>[\s\S]*?<\/w:rPr>|<w:rPr\/>/, '')
  .replace(/<w:t(?:\s[^>]*)?>|<w:tab\/>|<w:br(?: w:type="textWrapping")?\/>|<w:lastRenderedPageBreak\/>/g, ''));
const conTexto = (p: Parrafo) => p.runs.some(r => !r.fijo && [...r.xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)</g)].some(t => t[1].trim() !== ''));
/** La letra con que se escribe en un párrafo sin texto: la de su último run o la de la marca de párrafo. */
const letraDelParrafo = (p: Parrafo) => (rPrDe(p.runs.filter(r => !r.fijo).at(-1)?.xml ?? '') || rPrDe(p.pPr))
  .replace(/<w:(?:ins|del|moveFrom|moveTo)\b[^>]*\/>/g, '');

const RE_SELLO = /<wp:docPr\b[^>]*\bname="(?:firma|timbre)_/;
const px = (emu: string | undefined) => Math.round(Number(emu ?? 0) / EMU_POR_PX);

/**
 * La copia que se muestra. Cada párrafo de primer nivel lleva un marcador `lk-<id>-<runs>`: la pantalla numera los runs
 * que ve y, si no le dan los mismos, deja ese párrafo sin editar. La «v» final avisa que el último run es de mentira:
 * se agrega en los párrafos sin texto para que al escribir se vea con la letra que va a quedar.
 */
export function vistaEditable(xml: string): { xml: string; sellos: SelloPuesto[] } {
  const sellos: SelloPuesto[] = [];
  let salida = '', pos = 0, saltoAntes = true;
  parrafos(xml).forEach((p, n) => {
    p.runs.forEach((r, i) => {
      if (!RE_SELLO.test(r.xml)) return;
      const [, cx, cy] = r.xml.match(/<wp:extent cx="(\d+)" cy="(\d+)"/) ?? [];
      const h = r.xml.match(/<wp:positionH\b[^>]*>\s*<wp:(?:align>(\w+)|posOffset>(-?\d+))/);
      const v = r.xml.match(/<wp:positionV\b[^>]*>\s*<wp:posOffset>(-?\d+)/);
      sellos.push({ r: `${p.id}:${i}`, ancho: px(cx), alto: px(cy), ...(h && v ? { x: (h[1] as 'center') ?? px(h[2]), y: px(v[1]) } : {}) });
    });
    const virtual = !conTexto(p);
    const marca = `<w:bookmarkStart w:id="${900000 + n}" w:name="lk-${p.id}-${p.runs.length + (virtual ? 1 : 0)}${virtual ? 'v' : ''}"/>`;
    // Word recuerda dónde cortó cada hoja: el corte se pasa al párrafo para que la pantalla muestre las mismas hojas.
    const corte = !saltoAntes && /^<w:r(?:\s[^>]*)?>(?:<w:rPr>[\s\S]*?<\/w:rPr>)?<w:lastRenderedPageBreak\/>/.test(p.runs[0]?.xml ?? '');
    const pPr = !corte ? p.pPr : p.pPr ? p.pPr.replace('<w:pPr>', '<w:pPr><w:pageBreakBefore/>') : '<w:pPr><w:pageBreakBefore/></w:pPr>';
    salida += xml.slice(pos, p.ini) + p.apertura + pPr + marca + p.cuerpo.replace(/<w:lastRenderedPageBreak\/>/g, '')
      + (virtual ? `<w:r><w:rPr>${letraDelParrafo(p)}</w:rPr><w:t>\u200B</w:t></w:r>` : '') + '</w:p>';
    pos = p.fin;
    saltoAntes = /w:type="page"|<w:sectPr\b/.test(p.xml);
  });
  return { xml: salida + xml.slice(pos), sellos };
}

// Orden que exige el esquema dentro de <w:rPr>, hasta donde hace falta.
const ORDEN_RPR = ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike', 'outline', 'shadow', 'emboss', 'imprint',
  'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color', 'spacing', 'w', 'kern', 'position', 'sz', 'szCs', 'highlight', 'u'];
function poner(rPr: string, tag: string, val: string): string {
  const limpio = rPr.replace(new RegExp(`<w:${tag}(?:\\s[^>]*)?/>`), '');
  const antes = ORDEN_RPR.slice(0, ORDEN_RPR.indexOf(tag));
  let corte = 0;
  for (const m of limpio.matchAll(/<w:(\w+)(?:\s[^>]*)?\/>/g)) if (antes.includes(m[1])) corte = m.index + m[0].length;
  return `${limpio.slice(0, corte)}<w:${tag} w:val="${val}"/>${limpio.slice(corte)}`;
}

function runXml(t: Tramo, letra: string): string {
  let rPr = letra;
  if (t.b !== undefined) rPr = poner(rPr, 'b', t.b ? '1' : '0');
  if (t.i !== undefined) rPr = poner(rPr, 'i', t.i ? '1' : '0');
  if (t.u !== undefined) rPr = poner(rPr, 'u', t.u ? 'single' : 'none');
  if (t.pt !== undefined) for (const tag of ['sz', 'szCs']) rPr = poner(rPr, tag, String(Math.min(144, Math.max(8, Math.round(t.pt * 2)))));
  const texto = t.t.replace(/[\u0000-\u0008\u000B-\u001F\u200B\uFFFE\uFFFF]/g, '');
  const cuerpo = texto.split(/(\t|\n)/).map(x => (x === '\t' ? '<w:tab/>' : x === '\n' ? '<w:br/>' : x && `<w:t xml:space="preserve">${xmlEscape(x)}</w:t>`)).join('');
  return cuerpo && `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${cuerpo}</w:r>`;
}

/** Reescribe los párrafos editados. Lo que no es texto (imágenes, marcadores, campos) queda donde estaba. */
export function aplicarParrafos(xml: string, editados: ParrafoEditado[]): string {
  const todos = parrafos(xml);
  const porId = new Map(todos.map(p => [p.id, p]));
  const runDe = (r: string | null) => {
    const [id, n] = r?.split(':') ?? [];
    return id ? porId.get(id)?.runs[Number(n)] : undefined;
  };
  const cambios = new Map(editados.map(e => [e.id, e]));
  let salida = '', pos = 0;
  for (const p of todos) {
    const e = cambios.get(p.id);
    if (!e) continue;
    const letra = (r: string | null) => { const run = runDe(r); return run ? rPrDe(run.xml) : letraDelParrafo(p); };
    const [primera, ...resto] = e.partes;
    salida += xml.slice(pos, p.ini);
    pos = p.fin;

    // Borrado: se quita entero salvo que lleve algo que no es texto, el fin de una sección o sea el cierre de una celda.
    const marcadores = (p.xml.match(/<w:bookmarkStart\b/g)?.length ?? 0) !== (p.xml.match(/<w:bookmarkEnd\b/g)?.length ?? 0);
    const imprescindible = marcadores || p.xml.includes('<w:sectPr') || p.runs.some(r => r.fijo) || /^\s*<\/w:tc>/.test(xml.slice(p.fin));
    if (!primera && !imprescindible) continue;

    // Cada trozo va en el lugar de su run; lo escrito de nuevo o traído de otro párrafo sigue al anterior.
    const en = new Map<number, string>();
    let cual = p.runs.findIndex(r => !r.fijo);
    for (const t of primera?.tramos ?? []) {
      const [id, n] = t.r?.split(':') ?? [];
      if (id === p.id && Number(n) > cual && runDe(t.r) && !p.runs[Number(n)].fijo) cual = Number(n);
      en.set(cual, (en.get(cual) ?? '') + runXml(t, letra(t.r)));
    }
    let cuerpo = '', desde = 0;
    p.runs.forEach((r, i) => {
      cuerpo += p.cuerpo.slice(desde, r.ini) + (r.fijo ? r.xml : en.get(i) ?? '');
      desde = r.fin;
    });
    cuerpo += p.cuerpo.slice(desde) + (en.get(-1) ?? '');

    const conAlinear = (parte: Parte | undefined, c: string) => (parte?.alinear ? conAlineacion(c, parte.alinear) : c);
    salida += p.apertura + conAlinear(primera, p.pPr + cuerpo) + '</w:p>';
    const pPr = p.pPr.replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>|<w:pageBreakBefore\b[^>]*\/>/g, '');
    for (const parte of resto) salida += `<w:p>${conAlinear(parte, pPr + parte.tramos.map(t => runXml(t, letra(t.r))).join(''))}</w:p>`;
  }
  return salida + xml.slice(pos);
}

const RE_DIBUJO = /<w:drawing>(?:(?!<\/w:drawing>)[\s\S])*<\/w:drawing>/g;
const DECLS = Object.entries({
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
}).map(([p, uri]) => ` xmlns:${p}="${uri}"`).join('');

/** Imagen flotante sobre el texto: no mueve ni una línea del documento. */
function dibujoFlotante(tipo: string, embed: string, s: SelloNuevo): string {
  const emu = (n: number) => Math.round(n * EMU_POR_PX);
  const id = Math.floor(Math.random() * 1_000_000) + 100;
  const nombre = `${tipo}_${id}`;
  return `<w:drawing><wp:anchor${DECLS} distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${id}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">`
    + `<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>${emu(s.x)}</wp:posOffset></wp:positionH>`
    + `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${emu(s.y)}</wp:posOffset></wp:positionV>`
    + `<wp:extent cx="${emu(s.ancho)}" cy="${emu(s.alto)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>`
    + `<wp:docPr id="${id}" name="${nombre}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>`
    + `<pic:nvPicPr><pic:cNvPr id="${id}" name="${nombre}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${embed}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(s.ancho)}" cy="${emu(s.alto)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
    + `</pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing>`;
}

export interface EdicionWord { parrafos: ParrafoEditado[]; quitar: string[]; poner: SelloNuevo[] }

/**
 * Aplica toda la edición. `quitar`: firmas o timbres que se borraron o se movieron (los movidos vienen además en `poner`).
 * `imagen` entrega los bytes de una imagen de la empresa por su clave («firma:12», «timbre»). Devuelve null si el
 * documento no tiene uno de los párrafos editados: nada se pierde en silencio.
 */
export async function aplicarEdicionWord(
  zip: JSZip, xml: string, e: EdicionWord, imagen: (clave: string) => Buffer | null | undefined,
): Promise<string | null> {
  const ids = new Set(parrafos(xml).map(p => p.id));
  if ([...e.parrafos, ...e.poner].some(x => !ids.has(x.id))) return null;
  // Primero salen los sellos viejos: el run queda vacío, así los números de run siguen calzando con lo que vio la pantalla.
  const sacados = new Map<string, { tipo: string; embed: string }>();
  const quitar = new Set([...e.quitar, ...e.poner.flatMap(s => (s.r ? [s.r] : []))]);
  let salida = '', pos = 0;
  for (const p of parrafos(xml)) p.runs.forEach((r, i) => {
    if (!quitar.has(`${p.id}:${i}`) || !RE_SELLO.test(r.xml)) return;
    const ini = p.ini + p.apertura.length + p.pPr.length + r.ini;
    sacados.set(`${p.id}:${i}`, { tipo: /name="timbre_/.test(r.xml) ? 'timbre' : 'firma', embed: r.xml.match(/r:embed="([^"]+)"/)?.[1] ?? '' });
    salida += xml.slice(pos, ini) + r.xml.replace(RE_DIBUJO, '');
    pos = ini + r.xml.length;
  });
  xml = aplicarParrafos(salida + xml.slice(pos), e.parrafos);

  for (const [n, s] of e.poner.entries()) {
    let puesto = s.r ? sacados.get(s.r) : undefined;
    const bytes = s.imagen ? imagen(s.imagen) : null;
    if (!puesto && bytes) {
      // La función del motor mete el archivo en el .docx; después se le da la posición y el tamaño elegidos.
      const tipo = s.imagen!.split(':')[0];
      const etiqueta = `${tipo}_e${Date.now()}${n}`;
      xml = await insertarImagenEnParrafo(zip, xml, s.id, bytes, 'png', { etiqueta, sobreLaRaya: true });
      xml = xml.replace(RE_DIBUJO, d => {
        if (!d.includes(`name="${etiqueta}_`)) return d;
        puesto = { tipo, embed: d.match(/r:embed="([^"]+)"/)![1] };
        return dibujoFlotante(tipo, puesto.embed, s);
      });
      continue;
    }
    if (!puesto?.embed) continue;
    const p = parrafos(xml).find(x => x.id === s.id);
    if (!p) return null;
    const donde = p.ini + p.apertura.length + p.pPr.length;
    xml = `${xml.slice(0, donde)}<w:r>${dibujoFlotante(puesto.tipo, puesto.embed, s)}</w:r>${xml.slice(donde)}`;
  }
  return xml;
}
