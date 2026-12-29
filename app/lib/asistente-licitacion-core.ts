// app/lib/asistente-licitacion-core.ts
// Asistente de la licitación, parte PURA (sin red ni BD): arma las fuentes que puede leer, busca en ellas y las entrega por partes.
// Leer por partes es lo que permite que vea TODO sin pasar de 100.000 tokens por llamada (sobre eso Haiku cobra 5 veces más).

import type { PasoNegocio } from '@/app/lib/negocio-siguiente-paso';

export interface Fuente { nombre: string; texto: string; advertencia?: string }

export const TROZO = 16_000;
const VENTANA = 900;
const MAX_HALLAZGOS = 8;

/** Sin tildes ni mayúsculas, letra por letra: conserva el largo, así una posición sirve en los dos textos. */
export const plano = (s: string): string => Array.from({ length: s.length }, (_, i) => {
  const c = s[i].normalize('NFD')[0].toLowerCase();
  return c.length === 1 ? c : s[i];
}).join('');

/** Página del documento en la posición `i` (marcas [[PÁGINA n]] de la lectura); null = el documento no las trae. */
export function paginaEn(texto: string, i: number): number | null {
  const marcas = [...texto.slice(0, i + 1).matchAll(/\[\[PÁGINA (\d+)\]\]/g)];
  return marcas.length ? Number(marcas[marcas.length - 1][1]) : null;
}

/** El contexto del proyecto (bloques «[[ANÁLISIS: …]]») → una fuente por bloque. El informe de viabilidad va por sección. */
export function fuentesDeAnalisis(contexto: string): Fuente[] {
  const salida: Fuente[] = [];
  for (const bloque of contexto.split(/\n\n(?=\[\[ANÁLISIS: )/)) {
    const m = bloque.match(/^\[\[ANÁLISIS: ([^\]]+)\]\]\n([\s\S]*)$/);
    if (!m) continue;
    const [, titulo, cuerpo] = m;
    // El costeo no va crudo: se lee con su herramienta, que respeta los permisos y trae las sumas hechas.
    if (titulo.startsWith('COSTEO GUARDADO')) continue;
    if (!titulo.startsWith('VIABILIDAD')) { salida.push({ nombre: titulo, texto: cuerpo }); continue; }
    const llave = cuerpo.indexOf('{');
    let informe: Record<string, unknown> | null = null;
    try { informe = JSON.parse(cuerpo.slice(llave)); } catch { /* no es JSON: va entero */ }
    if (!informe) { salida.push({ nombre: titulo, texto: cuerpo }); continue; }
    const v3 = informe._informe_ia_v3 as Record<string, unknown> | undefined;
    if (llave > 0) salida.push({ nombre: `${titulo} · tipo de adjudicación`, texto: cuerpo.slice(0, llave).trim() });
    for (const [k, v] of Object.entries(v3 ?? informe)) {
      const texto = JSON.stringify(v) ?? '';
      if (!k.startsWith('_') && texto.length > 4) salida.push({ nombre: `${titulo} · ${k.replaceAll('_', ' ')}`, texto });
    }
  }
  return salida;
}

export function leerFuente(fuentes: Fuente[], nombre: string, desde: unknown) {
  const buscado = plano(nombre).trim();
  const f = fuentes.find(x => plano(x.nombre) === buscado) ?? fuentes.find(x => buscado.length > 3 && plano(x.nombre).includes(buscado));
  if (!f) return null;
  const i = Math.min(Math.max(0, Math.trunc(Number(desde)) || 0), f.texto.length);
  const fin = i + TROZO;
  return {
    fuente: f.nombre, ...(f.advertencia ? { advertencia: f.advertencia } : {}), pagina_donde_parte: paginaEn(f.texto, i),
    largo_total: f.texto.length, sigue_desde: fin < f.texto.length ? fin : null, texto: f.texto.slice(i, fin),
  };
}

const VACIAS = new Set(['que', 'los', 'las', 'del', 'por', 'con', 'para', 'una', 'uno', 'como', 'este', 'esta', 'cual', 'cuales', 'son', 'hay', 'piden', 'pide']);

/** Los trozos donde aparecen más de las palabras buscadas; una palabra rara pesa más que una que sale en todas partes. */
export function buscarEnFuentes(fuentes: Fuente[], consulta: string) {
  const palabras = [...new Set(plano(consulta).split(/[^a-z0-9ñ]+/).filter(p => p.length > 2 && !VACIAS.has(p)))];
  if (!palabras.length) return [];
  const ventanas = fuentes.flatMap(f => {
    const t = plano(f.texto), v: { f: Fuente; i: number; hay: string[] }[] = [];
    for (let i = 0; i < t.length; i += VENTANA / 2) {
      const trozo = t.slice(i, i + VENTANA), hay = palabras.filter(p => trozo.includes(p));
      if (hay.length) v.push({ f, i, hay });
      if (i + VENTANA >= t.length) break;
    }
    return v;
  });
  const veces = new Map(palabras.map(p => [p, ventanas.filter(v => v.hay.includes(p)).length]));
  const puntaje = (hay: string[]) => hay.reduce((s, p) => s + 1 / Math.log2(2 + (veces.get(p) ?? 0)), 0);
  const elegidas: typeof ventanas = [];
  for (const v of ventanas.map(x => ({ x, n: puntaje(x.hay) })).sort((a, b) => b.n - a.n).map(o => o.x)) {
    if (elegidas.length >= MAX_HALLAZGOS) break;
    if (!elegidas.some(e => e.f === v.f && Math.abs(e.i - v.i) < VENTANA)) elegidas.push(v);
  }
  return elegidas.map(({ f, i }) => ({ fuente: f.nombre, pagina: paginaEn(f.texto, i), desde: i, texto: f.texto.slice(i, i + VENTANA) }));
}

const sinPuntos = (s: string) => s.replace(/\D/g, '');
const MONTO = /\d{1,3}(?:\.\d{3})+/g;

/** Cada monto de la respuesta junto al texto de donde salió, para que el modelo se corrija. Medido: Haiku le puso a la línea 4 el monto de la línea 1. */
export function montosARevisar(respuesta: string, leido: string): string {
  const donde = new Map<string, string[]>();
  for (const m of leido.matchAll(/\d{1,3}(?:\.\d{3})+|\d{4,}/g)) {
    const n = sinPuntos(m[0]), citas = donde.get(n) ?? [];
    if (citas.length < 3) donde.set(n, [...citas, leido.slice(Math.max(0, m.index - 90), m.index + m[0].length + 30).replace(/\s+/g, ' ')]);
  }
  return [...new Set(respuesta.match(MONTO) ?? [])].map(monto => {
    const citas = donde.get(sinPuntos(monto));
    return `- ${monto}: ${citas ? citas.map(c => `«…${c}…»`).join(' | ') : 'NO aparece en lo que leíste; solo vale si es el neto de un monto con IVA o una suma que puedas mostrar'}`;
  }).join('\n');
}

/** US$ de una llamada a Haiku 5.5 con caché: por millón, entrada 0,10 · escribir caché 0,125 · leerlo 0,01 · salida 0,50; sobre 100.000 de entrada, 5 veces más. */
export function costoConCache(u: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }) {
  const lee = u.cache_read_input_tokens ?? 0, escribe = u.cache_creation_input_tokens ?? 0, entrada = u.input_tokens + lee + escribe;
  return { entrada, usd: (u.input_tokens * 0.1 + escribe * 0.125 + lee * 0.01 + u.output_tokens * 0.5) * (entrada > 100_000 ? 5 : 1) / 1_000_000 };
}

// ── Las cotizaciones de cada producto, para elegir desde el asistente ──────────────────────────────
export interface CotizacionPaso {
  id: number; proveedor: string; neto: number | null; ficha: boolean; elegida: boolean;
  /** Requisitos de las bases: null = todavía no se compara (o las bases no piden nada). */
  total: number | null; noCumple: number; falta: number;
  /** Ofrece más días que el máximo de las bases: queda fuera aunque su ficha cumpla. */
  plazo?: string | null;
  /** La cotización no dice en cuánto entrega. No la deja fuera, pero hay que confirmarlo antes de mandarla a aprobar. */
  sinPlazo?: boolean;
  /** % sobre la venta que queda con el precio de venta de hoy. */
  margen: number | null;
  /** Cómo quedaría el costeo con este precio; null = ya es el del costeo, o no hay precio. */
  alCosteo: { venta: number; margen: number | null; pasaPresupuesto: boolean } | null;
}
export interface ItemPaso { filaId: string; item: number; producto: string; costeo: number | null; cotizaciones: CotizacionPaso[] }

// ── Paso «Cotizar»: a qué ítem va lo dudoso y qué precios pasan al costeo ─────────────────────────
/** Un producto cotizado que el sistema no se atrevió a poner solo en un ítem. `filaId` = el que propone; null = no propone ninguno. */
export interface Duda { extraccionId: number; idx: number; producto: string; proveedor: string; neto: number | null; filaId: string | null; motivo: string }
/** `frena`: hace dudar del precio, así que no parte marcado. */
export interface AvisoPrecio { texto: string; frena: boolean }
export interface OpcionCosto { id: number; proveedor: string; /** null = no hay un precio que se pueda usar. */ neto: number | null; elegida: boolean; avisos: AvisoPrecio[] }
/** Un producto sin costo que ya tiene cotización. */
export interface ItemCosto { filaId: string; item: string; producto: string; cantidad: number | null; opciones: OpcionCosto[] }
/** El costo de un producto es, al peso, el precio cotizado de OTRO. Puede ser correcto (un kit, el mismo producto en dos partes): se pregunta, no se corrige solo. */
export interface CostoCruzado { filaId: string; item: string; producto: string; costo: number; deItem: string; deProducto: string; proveedor: string }
export interface Cotizar { /** Costos que parecen puestos en el producto equivocado. */ cruces?: CostoCruzado[]; dudas: Duda[]; costos: ItemCosto[]; /** Los ítems a los que se puede mandar una duda. */ destinos: Array<{ filaId: string; item: string; producto: string }> }

export interface LineaConCosto { filaId: string; item: string; producto: string; costo: number | null; cotizado: Array<{ neto: number | null; nombre: string; proveedor: string }> }
const raices = (s: string) => new Set(plano(s).split(/[^a-zñ]+/).filter(p => p.length >= 4 && !VACIAS.has(p)).map(p => p.slice(0, 5)));
const seParecen = (a: string, b: string) => { const de = raices(b); return [...raices(a)].some(r => de.has(r)); };

/** Curvadora costeada en $6.299, que era el precio del desguarnizador (564953-95-LP26). Todo en neto. */
export function costosCruzados(lineas: LineaConCosto[]): CostoCruzado[] {
  const igual = (a: number | null, b: number) => a != null && Math.abs(a - b) <= 1.5;
  return lineas.flatMap(l => {
    const costo = l.costo;
    if (!costo || l.cotizado.some(c => igual(c.neto, costo))) return [];
    for (const x of lineas) {
      if (x === l || seParecen(l.producto, x.producto)) continue;
      const c = x.cotizado.find(q => igual(q.neto, costo) && !seParecen(l.producto, q.nombre));
      if (c) return [{ filaId: l.filaId, item: l.item, producto: l.producto, costo, deItem: x.item, deProducto: x.producto, proveedor: c.proveedor }];
    }
    return [];
  });
}

/** Una ficha ya comparada con las bases, para que el asistente no diga que no hay ni recomiende algo que no cumple. */
export interface FichaRevisada { item: string; producto: string; proveedor: string; ficha: string; resultado: string; no_cumple?: string[] }
/** Primero las que no cumplen. Con tope de letras, y diciendo cuántas quedaron fuera. */
export function fichasRevisadas(fichas: FichaRevisada[], maximo = 14_000) {
  let letras = 0;
  const caben = [...fichas].sort((a, b) => Number(!a.no_cumple) - Number(!b.no_cumple)).filter(f => (letras += JSON.stringify(f).length) <= maximo);
  return { total: fichas.length, no_cumplen: fichas.filter(f => f.no_cumple).length, detalle: caben, ...(caben.length < fichas.length ? { no_cupieron: fichas.length - caben.length } : {}) };
}

/** De lo que revisó el Auditor, solo lo que hace dudar del PRECIO. Flete, stock, marca o datos del proveedor se ven al aprobar: aquí solo estorban. */
export function avisosDePrecio(o: { plazo?: string | null; noCumple: number; bloqueos: Array<{ codigo: string; mensaje: string }>; alertas: Array<{ codigo: string; nivel: string; mensaje: string }> }): AvisoPrecio[] {
  const revisado = [...o.bloqueos, ...o.alertas.filter(a => a.nivel !== 'info')];
  return [
    ...(o.plazo ? [{ texto: o.plazo, frena: true }] : []),
    ...(o.noCumple ? [{ texto: `No cumple ${o.noCumple} de lo que piden las bases`, frena: true }] : []),
    ...revisado.filter(a => ['SIN_RESPALDO', 'V2', 'V3', 'V4', 'LECTURA'].includes(a.codigo) || (a.codigo === 'V1' && /otro producto/.test(a.mensaje)) || (a.codigo === 'V5' && /otros precios|cambia según/.test(a.mensaje))).map(a => ({ texto: a.mensaje, frena: !a.mensaje.startsWith('Documento leído parcialmente') })),
    ...revisado.filter(a => a.codigo === 'V7').map(a => ({ texto: a.mensaje, frena: false })),   // vencida: el precio es ese, pero hay que revalidarlo
  ];
}

/** Cuál va marcada al abrir la lista: la única (o la elegida) si no hay nada que mirarle. Con dos o más y ninguna elegida, decide la persona. */
export function marcadaAlPartir(i: ItemCosto): number | null {
  const con = i.opciones.filter(o => o.neto != null), una = i.opciones.find(o => o.elegida) ?? (i.opciones.length === 1 ? con[0] : undefined);
  return una && una.neto != null && !una.avisos.some(a => a.frena) ? una.id : null;
}

/** Con las listas a la vista, el paso dice lo que se hace en ellas y su botón sobra. */
export function pasoCotizar<P extends Omit<PasoNegocio, 'n'>>(paso: P, c: Cotizar): P {
  const auditor = { destino: 'auditor' as const, boton: 'Verlo en el Auditor' };
  if (paso.boton === 'Ver propuestas' && c.dudas.length) return { ...paso, detalle: 'El sistema propone un ítem, pero no está seguro. Dime si va ahí o cámbialo, uno por uno, aquí abajo.', boton: '', otro: auditor };
  if (paso.boton !== 'Abrir costeo' || !c.costos.length) return paso;
  const listos = c.costos.filter(i => i.opciones.some(o => o.neto != null)).length;
  return { ...paso, titulo: `Pasa al costeo el precio de ${listos === 1 ? '1 producto' : `${listos} productos`}`, detalle: 'Revisa la lista aquí abajo, desmarca lo que no vaya y pásalos todos juntos. Nada se guarda hasta que confirmes.', boton: '', otro: { destino: 'costeo', boton: 'Poner precios a mano' } };
}

const leFalta = (c: CotizacionPaso) => [
  c.plazo && `no cumple el plazo (${c.plazo.charAt(0).toLowerCase()}${c.plazo.slice(1)})`,
  c.noCumple && `no cumple ${c.noCumple === 1 ? '1 requisito' : `${c.noCumple} requisitos`}`,
  c.falta && `${c.falta === 1 ? 'falta 1 dato' : `faltan ${c.falta} datos`} por confirmar`,
].filter(Boolean).join('; ');
export const cumpleTodo = (c: CotizacionPaso) => !c.noCumple && !c.falta && !c.plazo;

/** La que manda en un producto: la elegida; si no hay, la que está más cerca de cumplir y, a igualdad, la más barata. */
const laMejor = (cs: CotizacionPaso[]) => cs.find(c => c.elegida) ?? [...cs].sort((a, b) => Number(a.neto == null) - Number(b.neto == null) || Number(!!a.plazo) - Number(!!b.plazo)
  || a.noCumple - b.noCumple || Number(a.total == null) - Number(b.total == null) || a.falta - b.falta || Number(!!a.sinPlazo) - Number(!!b.sinPlazo) || (a.neto ?? 0) - (b.neto ?? 0))[0];

/** En qué va cada producto, en el orden en que conviene trabajarlos. */
export const GRUPOS_ITEM = {
  listos: 'cumplen todo', confirmar_plazo: 'cumplen, falta confirmar el plazo', faltan_datos: 'con datos por confirmar', no_cumplen: 'no cumplen algo', sin_comparar: 'sin comparar con las bases',
  sin_precio: 'sin precio leído', sin_cotizacion: 'sin cotización', en_aprobacion: 'esperando aprobación', aprobados: 'aprobados',
} as const;
export type GrupoItem = keyof typeof GRUPOS_ITEM;
export interface ItemResumen { /** Solo si el número de ítem se repite entre líneas. */ linea?: number | null; item: number; producto: string; aprobacion?: 'aprobados' | 'en_aprobacion' | null; cotizaciones: CotizacionPaso[] }

export function grupoDelItem(i: Pick<ItemResumen, 'aprobacion' | 'cotizaciones'>): GrupoItem {
  if (i.aprobacion) return i.aprobacion;
  const c = laMejor(i.cotizaciones);
  return !c ? 'sin_cotizacion' : c.neto == null ? 'sin_precio' : c.plazo || c.noCumple ? 'no_cumplen' : c.total == null ? 'sin_comparar' : c.falta ? 'faltan_datos' : c.sinPlazo ? 'confirmar_plazo' : 'listos';
}

const rotulo = (i: ItemResumen) => `${i.linea ? `línea ${i.linea} ` : ''}ítem ${i.item}`;

/** Licitación grande: un renglón por producto, agrupado por lo que le falta. Van TODOS: si alguno no cupiera, se dice cuántos. */
export function resumenPorGrupos(items: ItemResumen[], maximo = 45_000) {
  const conteo: Record<string, number> = {}, grupos: Partial<Record<GrupoItem, string[]>> = {};
  let letras = 0, fuera = 0;
  for (const g of Object.keys(GRUPOS_ITEM) as GrupoItem[]) for (const i of items.filter(x => grupoDelItem(x) === g)) {
    conteo[GRUPOS_ITEM[g]] = (conteo[GRUPOS_ITEM[g]] ?? 0) + 1;
    const c = laMejor(i.cotizaciones);
    const linea = `${rotulo(i)} · ${i.producto.replace(/\s+/g, ' ').slice(0, 60)}${c ? ` · ${c.proveedor.slice(0, 30)}${c.neto != null ? ` $${Math.round(c.neto).toLocaleString('es-CL')} neto` : ''}${c.margen != null ? `, margen ${c.margen} %` : ''}${g !== 'aprobados' && leFalta(c) ? ` · ${leFalta(c)}` : ''}${i.cotizaciones.length > 1 ? ` · ${i.cotizaciones.length} cotizaciones` : ''}` : ''}`;
    if ((letras += linea.length + 3) > maximo) fuera++; else (grupos[g] ??= []).push(linea);
  }
  // A quién pedirle el plazo: se pide una vez por proveedor, no producto por producto.
  const sinPlazoDe: Record<string, string[]> = {};
  for (const i of items) { const c = i.aprobacion === 'aprobados' ? null : laMejor(i.cotizaciones); if (c?.sinPlazo) (sinPlazoDe[c.proveedor] ??= []).push(rotulo(i)); }
  const pedirPlazo = Object.entries(sinPlazoDe).map(([proveedor, de]) => ({ proveedor, cuantos_productos: de.length, items: de.join(', ') }));
  return { total_productos: items.length, conteo, grupos, proveedores_que_no_dicen_el_plazo: { proveedores: pedirPlazo.length, productos: pedirPlazo.reduce((n, p) => n + p.cuantos_productos, 0), detalle: pedirPlazo }, ...(fuera ? { productos_que_no_cupieron: fuera } : {}) };
}

/** «44 productos. Cumplen todo: 3 · con datos por confirmar: 12…» */
export function fraseDeGrupos(items: ItemResumen[]): string {
  const { conteo } = resumenPorGrupos(items);
  const t = Object.entries(conteo).map(([k, n]) => `${k}: ${n}`).join(' · ');
  return `${items.length} productos por aprobar. ${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
}

/** Ajusta el paso «elegir» o «enviar a aprobar» a lo que de verdad muestran las cotizaciones: no se manda a elegir ni a aprobar algo incompleto sin decirlo. */
export function pasoConCotizaciones<P extends Omit<PasoNegocio, 'n'>>(paso: P, items: ItemPaso[]): P {
  const elegidas = items.flatMap(i => i.cotizaciones.filter(c => c.elegida));
  const malas = elegidas.filter(c => !cumpleTodo(c)), mala = malas[0];
  const de = (c: CotizacionPaso) => { const i = items.length > 1 ? items.find(x => x.cotizaciones.includes(c)) : null; return i ? `Ítem ${i.item} (${i.producto.slice(0, 50)}), ` : ''; };
  if (mala) return { ...paso, titulo: malas.length > 1 ? `${malas.length} cotizaciones elegidas todavía no están listas` : 'La cotización elegida todavía no está lista', detalle: `${malas.length > 1 ? 'La primera: ' : ''}${de(mala)}${mala.proveedor}: ${leFalta(mala)}. Pídele esos datos al proveedor y sube la ficha corregida, o elige otra.`, boton: 'Subir fichas', pregunta: '¿Qué le falta a la elegida?' };
  const sinElegir = items.find(i => !i.cotizaciones.some(c => c.elegida));
  if (sinElegir && sinElegir.cotizaciones.length && !sinElegir.cotizaciones.some(cumpleTodo)) {
    const cerca = [...sinElegir.cotizaciones].sort((a, b) => Number(!!a.plazo) - Number(!!b.plazo) || a.noCumple - b.noCumple || a.falta - b.falta || (a.neto ?? Infinity) - (b.neto ?? Infinity))[0];
    return { ...paso, titulo: items.length > 1 ? `Ítem ${sinElegir.item}: ninguna cotización cumple todo todavía` : 'Ninguna cotización cumple todo todavía', detalle: `${items.length > 1 ? `${sinElegir.producto.slice(0, 60)}. ` : ''}La que está más cerca es ${cerca.proveedor}: ${leFalta(cerca)}. Pide lo que falta y sube la ficha corregida.`, boton: 'Subir fichas', pregunta: '¿Qué le falta a cada una?' };
  }
  if (!sinElegir && elegidas.some(c => c.alCosteo)) return { ...paso, titulo: 'Pon en el costeo el precio de la cotización elegida', detalle: 'El costeo tiene otro precio. Llévalo aquí abajo antes de mandar a aprobar, para que el margen sea el real.', boton: '', pregunta: '¿Cómo queda el margen?' };
  if (items.length === 1 && elegidas.length === 1 && paso.boton === 'Enviar a aprobar') {
    const c = elegidas[0];
    return { ...paso, titulo: c.sinPlazo ? `Confirma el plazo de ${c.proveedor} y manda a aprobar` : `Manda a aprobar la de ${c.proveedor}`, detalle: `Es la que elegiste y cumple ${c.sinPlazo ? 'los requisitos, pero su cotización no deja claro el plazo de entrega: pídeselo antes de mandarla' : 'todo lo que comparó el Auditor'}${c.margen != null ? `. Margen: ${c.margen.toLocaleString('es-CL')} %` : ''}.` };
  }
  return paso;
}

/** Lo que dice el asistente al terminar de leer y comparar. Sin IA. */
export function resumenAlTerminar(paso: Omit<PasoNegocio, 'n'>, items: ItemPaso[], conteo = ''): string {
  const uno = items.length === 1 ? items[0] : null;
  const filas = uno?.cotizaciones.map(c => `- **${c.proveedor}**: ${c.neto != null ? `$${c.neto.toLocaleString('es-CL')} neto` : 'sin precio'}, ${!c.ficha ? 'sin ficha técnica' : c.total == null && !c.plazo ? 'ficha sin comparar' : cumpleTodo(c) ? (c.sinPlazo ? 'cumple los requisitos, pero no deja claro el plazo de entrega' : 'cumple todo') : leFalta(c)}`) ?? [];
  // Con varias listas para elegir no se repite «el asistente te dice»: es él quien habla.
  const cierre = paso.boton === 'Ver cotizaciones' ? 'Pregúntame **¿Cuál cotización conviene?** y te digo cuál mandar a aprobar. Tú eliges.' : `**${paso.titulo}.** ${paso.detalle}`;
  return ['Listo, ya terminé de leer y comparar.', ...(conteo ? [conteo] : []), ...filas, cierre].join('\n');
}
