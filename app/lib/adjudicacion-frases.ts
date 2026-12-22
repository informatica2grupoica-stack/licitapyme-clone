// app/lib/adjudicacion-frases.ts
// Las FRASES con que las bases dicen si se adjudica por línea o global, leídas por código. Módulo puro.
// Salen de revisar 950 bases completas y contrastarlas con lo que Mercado Público adjudicó de verdad (22-dic-2026). Solo entran frases
// que lo dicen con todas sus letras; lo dudoso no se agrega: queda NO_CLARO y lo confirma una persona.
import { hablaDeTotalidad, totalidadDentroDeLinea, type EvidenciaAdj, type TipoEvidencia } from '@/app/lib/viabilidad-v4/adjudicacion';

const U = '(?:lineas?|items?|lotes?|rubros?|grupos?|familias?|listados?)';
const NUM = '(?:[2-9]|[1-9]\\d|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince)(?: ?\\(\\w+\\))?';
const COSA = '(?:componentes|productos|bienes|articulos|equipos|equipamiento|materiales|implementos|insumos|elementos)';
const UNO = '(?:un|una) (?:solo|sola|unico|unica) (?:oferente|proveedor|proponente|adjudicatario|empresa|oferta)';
const VARIOS = '(?:mas de un|uno o mas|uno o varios|uno o dos) (?:oferente|proveedor|proponente|adjudicatario)';
const OFERTA = '(?:ofertar|ofertas?|ofertando|propuestas|postular|cotizar|participar)';

const SIN_PARCIALES = /\bno (?:se )?(?:acept|admit|permit)\w+ (?:las )?ofertas? parcial(?:es)?\b/;

// La frase se compara sin tildes, en minúsculas y con los espacios juntos.
const PATRONES: [TipoEvidencia, RegExp][] = [
  // ── Se puede elegir qué ofertar ──
  ['OFERTA_POR_BIEN', new RegExp(`\\b${OFERTA}\\b[^.;]{0,40}\\b(?:una|uno|un) (?:o|y/o|u) (?:mas|varias|varios|ambas|ambos|todas|todos|algunas|algunos)\\b[^.;]{0,20}\\b${U}\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b${OFERTA}\\b[^.;]{0,40}\\b(?:una sola|un solo) ${U} o (?:a |en |por )?(?:ambas|ambos|todas|todos|mas|varias|varios)\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b${OFERTA}\\b[^.;]{0,40}\\b(?:algunas?|algunos?) o (?:todas|todos|la totalidad de) (?:las |los )?(?:${U}|${COSA})\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b${OFERTA}\\b[^.;]{0,40}\\b(?:todas|todos|la totalidad de) (?:las |los )?(?:${U} |${COSA} )?o (?:por |a |en |solo )*(?:algunas?|algunos?|una|uno|parte)\\b[^.;]{0,20}\\b(?:${U}|${COSA})\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b(?:ofert\\w*|postul\\w*)[^.;]{0,40}\\b(?:las|los) ${U}(?: de \\w+)? que (?:se )?(?:desee|estime|le interese|considere|requiera)`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b${OFERTA}\\b[^.;]{0,40}\\b(?:una|uno), (?:a )?(?:varias|varios|algunas|algunos|a mas de una)\\b[^.;]{0,40}\\b${U}\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\bofertar (?:total o )?parcialmente (?:por )?(?:el|los|las) (?:${U}|${COSA})\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b${OFERTA}\\b (?:por|a|en) una, dos\\b[^.;]{0,40}\\b${U}\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\bmodalidad\\b[^.;]{0,50}\\b(?:es|de|sera) (?:ofertas? |postulacion )?por ${U}\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b${OFERTA}\\b[^.;]{0,30}\\b1, 2[^.;]{0,12} ${U}\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\bpodran? (?:ofertar|postular|cotizar) por ${U}\\b|\\bofertas? por ${U}(?: de \\w+)? o en (?:ambas|todas|ambos|todos)\\b|\\bpostular a (?:ambas|ambos) ${U}\\b`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b${U}\\b(?: de \\w+)? a (?:la|las|el|los) (?:que|cual|cuales) (?:se )?(?:postul|ofert)\\w*|\\b${U} al que (?:se )?(?:desea |desee )?(?:postul|ofert)\\w*`)],
  ['OFERTA_POR_BIEN', new RegExp(`\\b${OFERTA}\\b[^.;]{0,20}\\btod[oa]s ell[oa]s o solo\\b`)],
  // ── Cada parte se adjudica aparte ──
  ['ADJUDICA_POR_LINEA', new RegExp(`\\badjudicad[oa]s? de (?:manera|forma) (?:independiente|separada|individual)\\b|\\badjudicad[oa] (?:exclusivamente|solo|unicamente) en la linea\\b`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\b(?:adjudicar|adjudicacion de) (?:una|uno) (?:o|y/o) (?:mas|ambas|ambos|varias|varios) ${U}\\b|\\badjudicando a un (?:oferente|proveedor) por (?:la |cada )?linea\\b`)],
  ['ADJUDICA_POR_LINEA', /\b(?:se permitira|podra ser)(?: la)? adjudicacion multiple\b/],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\bcada (?:${U}|item o linea)\\b(?: de \\w+)?[^.;]{0,50}\\b(?:se adjudicara|adjudicarse|(?:sera|ser|es|evaluad[oa] y|evaluara y) (?:se )?(?:adjudicara|adjudicad[oa]))\\b`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\b(?:se adjudicara|adjudicara|adjudicar|adjudicacion de) (?:a )?cada ${U}\\b`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\b(?:adjudicara|adjudicarse|adjudicad[oa]|adjudicar|adjudicando(?:se)?|adjudicacion)\\b[^.;:?]{0,45}\\b(?:por (?:cada )?(?:${NUM} )?|en ${NUM} )${U}\\b`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\badjudicar(?:se)? (?:una|uno), (?:varias|varios|algunas|algunos)\\b[^.;]{0,30}\\b${U}\\b`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\badjudic\\w*\\b[^.;]{0,90}\\b(?:(?:distintos|diferentes) (?:oferentes|proveedores)|(?:oferentes|proveedores) distintos)\\b`)],
  ['ADJUDICA_POR_LINEA', /\b(?:licitacion|modalidad|proceso|tipo)\b[^.;]{0,60}\b(?:adjudicacion multiple|multiple adjudicacion)\b|\btipo de adjudicacion:? multiple\b/],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\b(?:licitacion|adquisicion)(?: publica)?,? (?:es |sera |se realizara |se licitara |se hara )?por (?:cada )?${U}\\b|\\bse licitara por ${U}\\b`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\badjudicacion\\b[^.;]{0,50}\\b(?:sera realizada|se realizara|se hara) en ${NUM} ${U}\\b`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\b${NUM} ${U}(?: de \\w+)?(?: de adjudicacion|(?: de adjudicacion)? independientes?)\\b`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\b(?:mayor|mejor|mas alt[oa]) (?:puntaje|puntuacion|oferta|nota)(?: mas alta)? (?:por|de|en|para) (?:cada )?${U}\\b[^.;]{0,60}\\badjudic|\\badjudic[^.;]{0,120}\\b(?:(?:mayor|mejor|mas alto|mas alta) (?:puntaje|puntuacion|oferta)|puntaje mas alto) (?:por|de|en|para) (?:cada )?${U}\\b|\\bpuntuacion mas alta por ${U}\\b[^.;]{0,40}\\badjudic`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\b(?:se podra|podra|podran|pudiendo|sera)\\b[^.;]{0,25}\\b(?:adjudic\\w+|realizar|ser)\\b[^.;]{0,10}\\ba ${VARIOS}`)],
  ['ADJUDICA_POR_LINEA', new RegExp(`\\badjudicar (?:total o parcialmente,? )?a ${VARIOS}\\w*,? [^.;]{0,15}\\b(?:${U}|${COSA})\\b`)],
  ['TOTAL_O_PARCIAL', new RegExp(`\\badjudicar (?:total o )?parcialmente (?:los|las) (?:${U}|${COSA})\\b`)],
  ['DESIERTA_POR_LINEA', new RegExp(`\\bdesiert[oa]s?\\b[^.;]{0,40}\\b(?:la linea|las lineas|(?:algun[oa]s?|determinad[oa]s|un[oa] o mas) (?:de )?(?:sus |las |los )?${U})\\b`)],
  // ── Todo a uno ──
  ['ADJUDICA_GLOBAL', /\badjudicacion (?:sera )?global\b|\badjudicad[oa] por el (?:todo|total)\b|\bse adjudicara por el total\b|\bsimple, es decir,? (?:esta |se )?(?:adjudicara|sera adjudicada) (?:a )?(?:un|una) (?:oferente|proveedor|proponente|oferta)\b|\blinea unica e indivisible\b/],
  ['ADJUDICA_GLOBAL', new RegExp(`\\b(?:se adjudicara|sera adjudicad[oa]|seran adjudicad[oa]s|se adjudican|adjudicara|permitira adjudicar|adjudicacion)\\b[^.;]{0,60}\\ba ${UNO}\\b`)],
  ['ADJUDICA_GLOBAL', new RegExp(`\\bno (?:se|procedera|podran?|corresponde)\\b[^.;]{0,20}\\badjudic\\w*[^.;]{0,15}\\b(?:${COSA}|${U}) (?:por separado|separad[oa]s)|\\badjudicacion no (?:es|sera) por ${U}\\b`)],
  ['ADJUDICA_GLOBAL', /\b(?:forma|tipo|modalidad) de adjudicacion:? ?(?:es |sera )?(?:por el )?total\b|\badjudicacion\b[^.;]{0,50}\b(?:sera|se realizara|se efectuara|recaera) (?:por|al|sobre) (?:el |la )?(?:monto )?total(?:idad)?\b/],
  ['ADJUDICA_GLOBAL', new RegExp(`\\badjudicando\\b[^.;]{0,40}\\ba ${UNO}\\b|\\badjudicadas a ${UNO}\\b|\\badjudicacion de ${UNO}\\b`)],
  // ── Hay que ofertar todo ──
  ['COTIZAR_TOTALIDAD', new RegExp(`\\bno (?:oferten?|coticen?|consideren?|presenten?) (?:la totalidad de|tod[oa]s|la cantidad total de|el total de) (?:las |los )?(?:${U}|${COSA})\\b`)],
  ['COTIZAR_TOTALIDAD', new RegExp(`\\bofertas? (?:debe|deben|debera|deberan) ser por (?:el total|la totalidad) de (?:las |los )?(?:${U}|${COSA})\\b|\\boferta para (?:todos|todas) (?:las|los) ${U}\\b`)],
  ['COTIZAR_TOTALIDAD', SIN_PARCIALES],
  ['COTIZAR_TOTALIDAD', new RegExp(`\\b(?:debe|deben|debera|deberan|debiendo|obligacion de|obligatorio)\\b[^.;]{0,50}\\b(?:ofertar|ofrecer|cotizar|presentar oferta|presentar ofertas)\\b[^.;]{0,35}\\b(?:la totalidad de|todas|todos|el 100 ?% de) (?:las |los |el )?(?:${U}|${COSA})\\b`)],
  ['COTIZAR_TOTALIDAD', new RegExp(`\\b(?:oferta|propuesta)s?\\b[^.;]{0,15}\\b(?:debe|deben|debera|deberan)\\b[^.;]{0,20}\\b(?:incluir|contemplar|considerar)\\b[^.;]{0,20}\\b(?:la totalidad de|todas|todos|el 100 ?% de) (?:las |los |el )?(?:${U}|${COSA})\\b`)],
  ['COTIZAR_TOTALIDAD', new RegExp(`\\badjudicara\\b[^.;]{0,30}\\bal oferente,? que (?:presente|oferte|cotice) (?:la totalidad de|todas|todos) (?:las |los |lo )?(?:${U}|${COSA}|requerid[oa]s?|solicitad[oa]s?)\\b`)],
];

// Hablan de otra cosa aunque nombren líneas u oferentes: definiciones de la ley, pagos, multas, entregas, empates, actas de otra licitación.
const OTRO_TEMA = /retraso|atraso|en el evento de|presupuestari|susceptible de|simple o multiple|si se dispone|causal de|acto administrativo (?:fundado )?por|se entendera|definicion|multa|sancion|garantia|boleta|poliza|factura|estados? de pago|orden de compra|subcontrat|ceder|cesion|empate|recepcion|declaracion jurada|empresarial|en linea a traves|experiencia|que adjudica|adjudica la linea|adjudica las lineas|presentar mas de una oferta|simple o (?:simple )?por linea|ya sea que|exced/;
// «Todos los materiales, mano de obra, traslado…» es lo que cubre el precio, no la obligación de ofertar cada producto (703036-19-LP26).
const CUBRE_EL_PRECIO = /mano de obra|accesorios|traslado|trabajos|servicios, obras|necesari|que hagan/;
const NIEGA = /\bno (?:se )?(?:podra|podran|puede|pueden|permit\w+|acept\w+|admit\w+|sera|seran|es)\b[^.;]{0,40}$/;

const oraciones = (texto: string) => texto
  .replace(/\[\[[^\]]*\]\]/g, ' ').replace(/<\/t[dhr]>|<br\s*\/?>/gi, '. ').replace(/<[^>]+>|[*#|]+/g, ' ').replace(/\s+/g, ' ')
  .split(/[.;]\s+(?=[^a-záéíóúñ])|[•✓]/);
// Algunos PDF traen las tildes rotas: «adjudicaciÛn», «deber· presentar» (1057922-28-LP26).
const plano = (s: string) => s.normalize('NFC').replace(/Û/g, 'o').replace(/(?<=[a-z])·/g, 'a').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Una evidencia por tipo y documento, con su frase literal. `literal: true`: decide el código, no el chequeo de sentido con IA. */
export function frasesDeAdjudicacion(docs: { nombre: string; texto: string }[]): EvidenciaAdj[] {
  const out: EvidenciaAdj[] = [];
  for (const d of docs) {
    const vistos = new Set<TipoEvidencia>();
    for (const o of oraciones(d.texto || '')) {
      if (o.length < 15 || o.length > 1500 || /¿/.test(o) || !/adjudic|ofert|postul|cotiz|modalidad|licitaci|desiert/i.test(o)) continue;
      const p = plano(o);
      for (const [tipo, re] of PATRONES) {
        if (vistos.has(tipo)) continue;
        const m = re.exec(p);
        if (!m) continue;
        const cerca = p.slice(Math.max(0, m.index - 90), m.index + m[0].length + 60);
        if (OTRO_TEMA.test(cerca)) continue;
        // Preguntas del foro sin el «¿» inicial: «Se debe ofertar a todos los ítems para postular a una línea?» (1057780-6-LP26).
        if (/\?/.test(p.slice(m.index, m.index + 220))) continue;
        if (tipo !== 'ADJUDICA_GLOBAL' && NIEGA.test(p.slice(0, m.index))) continue;
        if (tipo === 'ADJUDICA_POR_LINEA' && /\bno (?:es|sera|se)\b|\bsino\b|\bglobal\b/.test(m[0])) continue;
        if (tipo === 'OFERTA_POR_BIEN' && /adjudic|proponente/.test(m[0])) continue;
        // El relato de una licitación anterior: «declarándose desierta la Línea N° 2 del referido procedimiento» (1346279-6-LE26).
        if (tipo === 'DESIERTA_POR_LINEA' && /declarandose|referido|se declaro/.test(cerca)) continue;
        if (tipo === 'COTIZAR_TOTALIDAD' && re !== SIN_PARCIALES && CUBRE_EL_PRECIO.test(p.slice(m.index, m.index + m[0].length + 80))) continue;
        // «En consecuencia, adjudicará a un solo proveedor»: cierra un «en el caso de las licitaciones simples» de plantilla (2981-123-LE26).
        if (tipo === 'ADJUDICA_GLOBAL' && /en consecuencia/.test(cerca)) continue;
        if (tipo === 'ADJUDICA_GLOBAL' && /\b(?:por|en|de|para|toda) (?:cada |una |la )?(?:una de las )?(?:linea|item|lote|grupo|familia|rubro)\b|\bcada\b|alguna de las lineas|comodato|por bloque|item n?[^a-z]{0,8} al? n?[^a-z]{0,6}\d/.test(cerca)) continue;
        const frase = o.slice(Math.max(0, m.index - 60), m.index + m[0].length + 220).trim();
        if (tipo === 'COTIZAR_TOTALIDAD' && (!hablaDeTotalidad(frase) || totalidadDentroDeLinea(o.slice(m.index, m.index + m[0].length + 120)) || totalidadDentroDeLinea(o.slice(Math.max(0, m.index - 200), m.index + m[0].length + 120)))) continue;
        vistos.add(tipo);
        out.push({ tipo, origen: 'detector', literal: true, cita: { documento: d.nombre, numeral: '', frase } });
      }
    }
  }
  // «No se aceptan ofertas parciales» a secas, en bases que se adjudican por línea, es completar cada línea: ahí no se usa.
  const porLinea = out.some(e => e.tipo === 'ADJUDICA_POR_LINEA' || e.tipo === 'OFERTA_POR_BIEN' || e.tipo === 'DESIERTA_POR_LINEA');
  return porLinea ? out.filter(e => e.tipo !== 'COTIZAR_TOTALIDAD' || !SIN_PARCIALES.test(plano(e.cita.frase || ''))) : out;
}
