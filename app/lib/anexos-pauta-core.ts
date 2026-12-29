// app/lib/anexos-pauta-core.ts
// PAUTA PARA LOS ANEXOS, núcleo PURO (dueño, 28-dic-2026): con lo aprobado en el Auditor, qué se oferta, qué plazo y qué garantía se pueden prometer y qué
// sigue sin resolver. La revisa una persona y con eso «Generar con Claude» llena los anexos. Sin IA y sin costos: los precios salen solo del costeo.
// También lo usa la pantalla: no importar nada que llegue a la base de datos.
import type { PanelAuditorDTO } from '@/app/lib/auditor-opciones';
import type { PrePostulacionDTO } from '@/app/lib/auditor-prepostulacion';
import { itemVigente } from '@/app/lib/auditor-prepostulacion-core';
import { plazosDelTexto } from '@/app/lib/plazos-texto';
import { etiquetasDeItem, tramosDeItems } from '@/app/lib/auditor-etiquetas';

type TipoDias = 'hábiles' | 'corridos' | null;
export interface ProductoPauta { /** El número con que se ve en el Auditor: «7» o «7.2». */ numero: string; producto: string; marca: string | null; modelo: string | null }
export interface PlazoLinea { linea: number | null; /** El proveedor aprobado más lento, en la unidad de las bases. */ dias: number; tipo: TipoDias; numero: string }
export interface DudaPauta { texto: string; /** Puede dejar la oferta fuera o prometer algo que no se cumple. */ grave: boolean; /** La lee también Claude: no afirma nada sobre esto. */ paraClaude: boolean }
export interface PautaAnexos {
  usaAuditor: boolean;
  aprobados: ProductoPauta[]; sinAprobar: ProductoPauta[]; noOfertados: ProductoPauta[];
  plazo: { propuesto: string; porque: string; maximo: { dias: number; tipo: TipoDias; texto: string } | null; proveedores: PlazoLinea[] };
  garantia: { propuesta: string; porque: string };
  dudas: DudaPauta[];
}

const tipoDe = (t: string): TipoDias => (/h[aá]bil/i.test(t) ? 'hábiles' : /corrido/i.test(t) ? 'corridos' : null);
const dias = (n: number, tipo: TipoDias) => (n === 1 ? `1 día${tipo ? (tipo === 'hábiles' ? ' hábil' : ' corrido') : ''}` : `${n} días${tipo ? ` ${tipo}` : ''}`);
/** Pasa de una unidad a la otra, siempre hacia el lado que no promete de más. Sin unidad se toma como hábiles, que es lo más largo. */
const pasarA = (n: number, de: TipoDias, a: TipoDias) => (a === 'corridos' && de !== 'corridos' ? Math.ceil(n * 1.4) : a === 'hábiles' && de === 'corridos' ? Math.ceil(n / 1.4) : n);

/** El tope de las bases. Si cambia por línea queda el más largo y se avisa aparte. */
function topeDeBases(m: { max?: unknown; unidad?: unknown } | null | undefined) {
  const texto = `${m?.max ?? ''} ${m?.unidad ?? ''}`.trim();
  if (!texto || /m[aá]s de|o m[aá]s|m[ií]nim/i.test(texto)) return null;
  const todos = plazosDelTexto(texto), mayor = [...todos].sort((a, b) => b.dias - a.dias)[0];
  return mayor ? { dias: mayor.dias, tipo: tipoDe(texto) ?? (mayor.corridos ? 'corridos' as const : null), texto, cambia: new Set(todos.map(x => x.dias)).size > 1 } : null;
}

/** Meses de garantía del producto que dice un texto. El mayor si hay varios: solo se alerta cuando es seguro. null = no lo dice. */
export function mesesDeGarantia(texto: string): number | null {
  const meses: number[] = [];
  for (const m of texto.matchAll(/garant[ií]a/gi)) {
    const cerca = texto.slice(Math.max(0, m.index - 50), m.index + 110);
    // La boleta de garantía de la oferta o del contrato no es la del producto.
    if (/seriedad|fiel|boleta|p[oó]liza|anticipo|vale vista/i.test(cerca)) continue;
    for (const x of cerca.matchAll(/(\d{1,3})\s*(?:\([^)]{1,20}\)\s*)?(mes(?:es)?|años?)(?![a-záéíóú])/gi)) meses.push(Number(x[1]) * (/^a/i.test(x[2]) ? 12 : 1));
  }
  return meses.length ? Math.max(...meses) : null;
}

/** El candado nombra todos los ítems: con 100 no se lee. */
const acortar = (t: string) => t.replace(/\d+(?:\.\d+)?(?:, \d+(?:\.\d+)?){12,}/g, x => { const ns = x.split(', '); return `${ns.slice(0, 8).join(', ')} y ${ns.length - 8} más`; });

/** Revisa el plazo que se va a prometer contra lo que entregan los proveedores aprobados y contra el tope de las bases. '' = bien, o no se puede comparar. */
export function avisoDePlazo(texto: string, plazo: PautaAnexos['plazo']): string {
  // «Línea 1: 5 días; Línea 2: 10 días»: cada parte se compara con su línea.
  const partes = texto.split(/(?=l[ií]nea\s*n?[°º]?\s*\d+)/i).filter(p => p.trim());
  const avisos: string[] = [];
  for (const parte of partes) {
    const linea = /^l[ií]nea\s*n?[°º]?\s*(\d+)/i.exec(parte)?.[1], p = plazosDelTexto(parte.replace(/^l[ií]nea\s*n?[°º]?\s*\d+/i, ''))[0];
    if (!p) continue;
    const tipo = tipoDe(parte) ?? (p.corridos ? 'corridos' : plazo.maximo?.tipo ?? null);
    const lento = plazo.proveedores.filter(x => !linea || x.linea == null || x.linea === Number(linea)).sort((a, b) => b.dias - a.dias)[0];
    if (lento && p.dias < pasarA(lento.dias, lento.tipo, tipo)) avisos.push(`${linea ? `Línea ${linea}: ` : ''}prometes ${dias(p.dias, tipo)}, pero el proveedor aprobado del ítem ${lento.numero} entrega en ${dias(lento.dias, lento.tipo)}`);
    if (plazo.maximo && pasarA(p.dias, tipo, plazo.maximo.tipo) > plazo.maximo.dias) avisos.push(`${dias(p.dias, tipo)} pasa el máximo de las bases (${plazo.maximo.texto})`);
  }
  return avisos.map(a => a.charAt(0).toUpperCase() + a.slice(1)).join('. ');
}

export function armarPauta(p: {
  panel: Pick<PanelAuditorDTO, 'lineas'>; prepost: Pick<PrePostulacionDTO, 'items' | 'candado'> | null; maximo: { max?: unknown; unidad?: unknown } | null | undefined;
  /** Lo que el equipo ya escribió y aprobó en el bloque Comercial. */
  comerciales: { titulo: string; valorTexto: string | null }[];
  /** Exigencias generales de la viabilidad y texto de los archivos de cada opción aprobada. */
  exigencias: string[]; textos: Map<number, string>;
}): PautaAnexos {
  const { lineas } = p.panel, ofertadas = lineas.filter(l => !l.noOfertada);
  const varias = new Set(lineas.map(l => l.lineaReal)).size > 1;
  const etiquetas = etiquetasDeItem(lineas);
  const rotulo = (l: { filaId: string; item: number }) => etiquetas.get(l.filaId) ?? String(l.item);
  const base = (l: typeof lineas[number]): ProductoPauta => ({ numero: rotulo(l), producto: l.detalle.replace(/\s+/g, ' ').trim().slice(0, 120), marca: null, modelo: null });
  const aprobadas = ofertadas.flatMap(l => { const o = l.opciones.find(x => x.estado === 'aprobada'); return o ? [{ l, o }] : []; });
  const sinAprobar = ofertadas.filter(l => !l.opciones.some(x => x.estado === 'aprobada'));
  const dudas: DudaPauta[] = [];
  const duda = (quienes: typeof aprobadas, texto: string, grave: boolean) => {
    const filas = new Set(quienes.map(x => x.l.filaId));
    const cuales = tramosDeItems(lineas.map(l => (filas.has(l.filaId) ? rotulo(l) : null)));
    if (filas.size) dudas.push({ texto: filas.size === 1 ? `Ítem ${cuales}: ${texto}` : `${filas.size} ítems (${cuales}): ${texto}`, grave, paraClaude: true });
  };

  // ── Plazo ──
  const tope = topeDeBases(p.maximo), topeTexto = tope ? (tope.cambia ? tope.texto : dias(tope.dias, tope.tipo)) : '';
  const conPlazo = aprobadas.filter(x => x.o.producto?.plazoDias), sinPlazo = aprobadas.filter(x => !x.o.producto?.plazoDias);
  const porLinea = new Map<number | null, PlazoLinea>();
  for (const { l, o } of conPlazo) {
    const suyo = tipoDe(`${o.producto!.tipoDias} ${o.producto!.plazoTexto}`), linea = varias ? l.lineaReal : null;
    const n = pasarA(o.producto!.plazoDias!, suyo, tope?.tipo ?? suyo), ya = porLinea.get(linea);
    if (!ya || n > ya.dias) porLinea.set(linea, { linea, dias: n, tipo: tope?.tipo ?? suyo, numero: rotulo(l) });
  }
  const proveedores = [...porLinea.values()].sort((a, b) => (a.linea ?? 0) - (b.linea ?? 0));
  const plazo: PautaAnexos['plazo'] = { propuesto: '', porque: '', maximo: tope && { dias: tope.dias, tipo: tope.tipo, texto: topeTexto }, proveedores };
  const lento = [...proveedores].sort((a, b) => b.dias - a.dias)[0];
  const escrito = p.comerciales.find(c => /plazo/i.test(c.titulo) && !/lugar|pago|vigencia|validez|garant|contrato|firma|observacion/i.test(c.titulo) && c.valorTexto?.trim())?.valorTexto?.trim();
  const topeEs = tope ? ` El máximo de las bases es ${topeTexto}.` : ' No tengo el máximo de las bases: revísalo.';
  if (escrito) { plazo.propuesto = escrito; plazo.porque = `Es el que el equipo aprobó en el Auditor.${topeEs}`; }
  else if (!aprobadas.length) plazo.porque = `Todavía no hay productos aprobados.${topeEs}`;
  else if (sinPlazo.length || !lento) plazo.porque = `${sinPlazo.length} de ${aprobadas.length} productos aprobados no dicen cuánto se demoran${lento ? `; el más lento de los que lo dicen entrega en ${dias(lento.dias, lento.tipo)}` : ''}. Confírmalo antes de prometer uno.${topeEs}`;
  else if (tope && lento.dias > tope.dias) plazo.porque = `El proveedor del ítem ${lento.numero} entrega en ${dias(lento.dias, lento.tipo)}.${topeEs}`;
  else {
    const iguales = new Set(proveedores.map(x => x.dias)).size === 1;
    plazo.propuesto = iguales ? dias(lento.dias, lento.tipo) : proveedores.map(x => `Línea ${x.linea}: ${dias(x.dias, x.tipo)}`).join('; ');
    plazo.porque = `Es lo que demora el proveedor aprobado más lento${iguales ? '' : ' de cada línea'}, sin holgura.${topeEs}`;
  }
  duda(sinPlazo, 'la cotización aprobada no dice el plazo de entrega', false);
  duda(aprobadas.filter(x => x.o.plazoExcedido), 'el proveedor aprobado entrega después del máximo de las bases', true);
  if (tope?.cambia) dudas.push({ texto: `El plazo máximo cambia según la línea (${tope.texto}): revisa que cada una quede bajo el suyo`, grave: false, paraClaude: true });

  // ── Garantía ──
  const compromisos = (p.prepost?.items ?? []).filter(i => itemVigente(i) && !i.noAplica && /garantia/.test(i.materia));
  const general = Math.max(0, ...[...p.exigencias, ...compromisos.map(i => `garantía ${i.exigeBaseLiteral}`)].map(t => mesesDeGarantia(t) ?? 0)) || null;
  const garantias = aprobadas.map(x => {
    const suya = (x.o.tecnico.resultado?.filas ?? []).map(f => mesesDeGarantia(f.requeridoTexto)).filter((n): n is number => n != null);
    const declarada = x.o.producto?.garantia ? mesesDeGarantia(`garantía ${x.o.producto.garantia}`) : null;
    return { ...x, exigida: suya.length ? Math.max(...suya) : general, ofrece: declarada ?? mesesDeGarantia(p.textos.get(x.o.id) ?? '') };
  });
  const cortas = garantias.filter(x => x.exigida && x.ofrece && x.ofrece < x.exigida);
  for (const k of new Set(cortas.map(x => `${x.ofrece}/${x.exigida}`))) duda(cortas.filter(x => `${x.ofrece}/${x.exigida}` === k), `el proveedor da ${k.split('/')[0]} meses de garantía y las bases exigen ${k.split('/')[1]}`, true);
  const exigidas = garantias.map(x => x.exigida).filter((n): n is number => !!n), exigida = exigidas.length ? Math.max(...exigidas) : general;
  duda(garantias.filter(x => x.exigida && !x.ofrece), `no encontré la garantía del proveedor (las bases exigen ${exigida} meses)`, false);
  const confirmada = compromisos.find(i => i.confirmado && i.seCompromete.trim());
  const escritaG = p.comerciales.find(c => /garant/i.test(c.titulo) && !/seriedad|fiel|boleta/i.test(c.titulo) && c.valorTexto?.trim())?.valorTexto?.trim();
  const menor = garantias.length && garantias.every(x => x.ofrece) ? Math.min(...garantias.map(x => x.ofrece!)) : null;
  const pide = exigida ? ` Las bases exigen ${exigida} meses.` : ' No encontré una garantía mínima exigida: revísala en las bases.';
  const garantia = escritaG ? { propuesta: escritaG, porque: `Es la que el equipo aprobó en el Auditor.${pide}` }
    : confirmada ? { propuesta: confirmada.seCompromete.trim(), porque: `Es el compromiso confirmado en Pre-postulación.${pide}` }
    : menor && !cortas.length ? { propuesta: `${menor} meses`, porque: `Es la más corta entre los proveedores aprobados.${pide}` }
    : { propuesta: '', porque: `${!aprobadas.length ? 'Todavía no hay productos aprobados.' : cortas.length ? 'Hay proveedores que dan menos de lo exigido.' : `${garantias.filter(x => !x.ofrece).length} de ${aprobadas.length} productos aprobados no dicen su garantía.`}${pide}` };

  // ── Lo demás que sigue abierto ──
  const filasDe = (o: typeof aprobadas[number]['o']) => o.tecnico.resultado?.resumen;
  duda(aprobadas.filter(x => filasDe(x.o)?.noCumple), 'está aprobado, pero el Auditor marca algo que no cumple', true);
  duda(aprobadas.filter(x => { const r = filasDe(x.o); return r && !r.noCumple && r.total - r.cumple - r.noCumple > 0; }), 'está aprobado con requisitos por confirmar', false);
  duda(aprobadas.filter(x => !(x.o.marca || x.o.producto?.marca) && !(x.o.modelo || x.o.producto?.modelo)), 'no tiene marca ni modelo', false);
  for (const c of p.prepost?.candado.causales ?? []) dudas.push({ texto: acortar(c.descripcion), grave: true, paraClaude: false });

  return {
    usaAuditor: lineas.some(l => l.opciones.some(o => o.estado !== 'descartada')),
    aprobados: aprobadas.map(({ l, o }) => ({ ...base(l), marca: o.marca || o.producto?.marca || null, modelo: o.modelo || o.producto?.modelo || null })),
    sinAprobar: sinAprobar.map(base), noOfertados: lineas.filter(l => l.noOfertada).map(base), plazo, garantia,
    dudas: dudas.sort((a, b) => Number(b.grave) - Number(a.grave)),
  };
}

/** Lo que recibe Claude. Sin proveedores ni costos: no van en un anexo. */
export function pautaEnTexto(p: PautaAnexos, revisado: { plazo: string; garantia: string }): string {
  const nombre = (x: ProductoPauta) => `${x.numero}. ${x.producto}`;
  const seccion = (titulo: string, filas: string[]) => (filas.length ? `${titulo}\n${filas.map(f => `- ${f}`).join('\n')}` : '');
  return ['PAUTA DE LA OFERTA, revisada por la persona que pide los anexos:',
    `Plazo de entrega a ofrecer: ${revisado.plazo || 'SIN DEFINIR, deja la casilla en blanco'}`,
    `Garantía de los productos a ofrecer: ${revisado.garantia || 'SIN DEFINIR, deja la casilla en blanco'}`,
    seccion('Productos aprobados que se ofertan:', p.aprobados.map(x => `${nombre(x)} | marca: ${x.marca ?? 'en blanco'} | modelo: ${x.modelo ?? 'en blanco'}`)),
    seccion('Se ofertan, pero todavía sin aprobar (marca, modelo y «cumple» quedan en blanco):', p.sinAprobar.map(nombre)),
    seccion('NO se ofertan:', p.noOfertados.map(nombre)),
    seccion('Sin resolver (no afirmes nada sobre esto; nómbralo en tu informe):', p.dudas.filter(d => d.paraClaude).map(d => d.texto)),
  ].filter(Boolean).join('\n');
}
