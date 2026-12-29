// app/lib/auditor-opciones-core.ts
// AUDITOR unificado · la parte que decide el CÓDIGO sobre lo que extrajo el Lector (Prompt 6):
//   · normalizar montos/plazos que el Lector copió TAL CUAL del documento,
//   · emparejar cada producto de una cotización con una línea del costeo,
//   · verificar la opción por código (vía liviana + V1..V4, V6, V7, V11 del Prompt 5 v2.0) y calcular el
//     veredicto y los bloqueos con su ruta de salida (Parte VIII: "el veredicto lo calcula el SISTEMA").
// Puro (sin base de datos ni red) para poder probarlo entero. Reutiliza las reglas de costo que ya usa el
// Auditor de Compras del módulo Compras (auditor-compras-core.ts): normalización neto/IVA, margen del
// proyecto con R1/R2, tokens de modelo. Spec: docs/ESPECIFICACION_AUDITOR_v1.md §5 y §8.
import { diceIvaIncluido, diceIvaNeto } from './iva-frases';
import {
  PARAMS, precioNetoUnitario, margenProyecto, mesesEntre, tokensDeProducto, costoRutaB,
  type LineaCosteo, type Veredicto, type Bloqueo, type Alerta, type MargenProyecto, numerosDelTexto,
} from '@/app/lib/auditor-compras-core';
import type { SalidaLector, ProductoLector } from '@/app/lib/auditor-lector';
import { enMoneda, monedaDeTexto, nombreMoneda } from '@/app/lib/moneda-texto';
import { etiquetasDeItem, listaCorta } from '@/app/lib/auditor-etiquetas';
import { plazosDelTexto } from '@/app/lib/plazos-texto';

// ── Montos y plazos ──────────────────────────────────────────────────────────────────────────────
/** "$1.234.567" → 1234567 · "1.234,56" → 1234.56 · "12,5" → 12.5 · "US$ 1,400" → 1400. null si no hay número. */
export function parsearMonto(v: string | number | null | undefined): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const limpio = v.replace(/[^\d.,]/g, '');
  if (!/\d/.test(limpio)) return null;
  const puntos = (limpio.match(/\./g) || []).length, comas = (limpio.match(/,/g) || []).length;
  let n: number;
  if (puntos && comas) {
    const dec = limpio.lastIndexOf('.') > limpio.lastIndexOf(',') ? '.' : ',';
    n = Number(limpio.split(dec === '.' ? ',' : '.').join('').replace(dec, '.'));
  } else if (puntos + comas > 1) {
    n = Number(limpio.replace(/[.,]/g, ''));            // varios separadores iguales = miles
  } else if (puntos + comas === 1) {
    const sep = puntos ? '.' : ',';
    const dec = limpio.length - limpio.indexOf(sep) - 1;
    n = dec === 3 ? Number(limpio.replace(sep, '')) : Number(limpio.replace(sep, '.'));
  } else n = Number(limpio);
  return Number.isFinite(n) ? n : null;
}

const MESES: Record<string, string> = { enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06', julio: '07', agosto: '08', septiembre: '09', setiembre: '09', octubre: '10', noviembre: '11', diciembre: '12' };

export function fechaISO(t: string | null | undefined): string | null {
  if (!t) return null;
  // "22 de Septiembre de 2026" / "4 septiembre 2026"
  const txt = t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const mm = txt.match(/(\d{1,2})\s*(?:de\s+)?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s*(?:de\s+|del\s+)?(\d{4})/);
  if (mm) return `${mm[3]}-${MESES[mm[2]]}-${mm[1].padStart(2, '0')}`;
  let m = t.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})\b/);
  if (m) return `20${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
function sumarDias(iso: string, dias: number): string | null {
  const d = new Date(iso + 'T00:00:00Z'); if (isNaN(d.getTime())) return null; d.setUTCDate(d.getUTCDate() + dias); return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}
function diasDelTexto(t: string | null | undefined): number | null {
  if (!t) return null;
  const m = t.match(/(\d{1,3})\s*(?:d[ií]as?|d\.)/i) || t.match(/^\s*(\d{1,3})\s*$/);
  return m ? Number(m[1]) : null;
}

/** Plazo de entrega de una cotización en días. Lo escrito en días manda; si no, horas, semanas o meses; «inmediata», «hoy» o «mañana» = 1. null = no lo dice. */
export function plazoDeCotizacion(texto: string, tipoDias?: string): { plazoDias: number | null; tipoDias: string } {
  const tipo = tipoDias || 'no_declarado', dias = diasDelTexto(texto);
  if (dias != null) return { plazoDias: dias, tipoDias: tipo };
  const otros = plazosDelTexto(texto).sort((a, b) => b.dias - a.dias)[0];
  if (otros) return { plazoDias: otros.dias, tipoDias: otros.corridos ? 'corridos' : tipo };
  return { plazoDias: /\b(?:inmediat[ao]s?|hoy|ma[ñn]ana)(?![a-z])/i.test(texto) ? 1 : null, tipoDias: tipo };
}

/** «Entrega en 25 días hábiles y el máximo es 5 días hábiles»: el proveedor ofrece más que el plazo máximo de las bases (viabilidad → plazos.plazo_entrega).
 *  Si el máximo cambia por línea («15 días (L1), 30 días (L2)») se compara con el más largo: pasa seguro. null = alcanza, o no hay con qué comparar. Si un lado no dice hábiles o corridos, se lee de la forma que lo deja dentro: solo avisa cuando es seguro. */
export function plazoExcedido(p: { plazoDias: number | null; plazoTexto: string; tipoDias: string } | null, maximo: { max?: unknown; unidad?: unknown } | null | undefined): string | null {
  const unidad = `${maximo?.max ?? ''} ${maximo?.unidad ?? ''}`;
  if (!p?.plazoDias || /m[aá]s de|o m[aá]s|m[ií]nim/i.test(unidad)) return null;   // «10 o más» es un tramo de puntaje, no un tope
  const mayor = plazosDelTexto(unidad).sort((a, b) => b.dias - a.dias)[0], max = mayor?.dias;
  if (!max) return null;
  const tipo = (t: string) => (/h[aá]bil/i.test(t) ? 'hábiles' : /corrido/i.test(t) ? 'corridos' : null);
  const suyo = tipo(`${p.tipoDias} ${p.plazoTexto}`), pedido = tipo(unidad) ?? (mayor.corridos ? 'corridos' : null);
  const a = suyo ?? (pedido ? 'corridos' : 'hábiles'), b = pedido ?? 'hábiles';
  const pasa = a === b ? p.plazoDias > Number(max) : a === 'hábiles' ? p.plazoDias * 1.4 > Number(max) : p.plazoDias > Math.ceil(Number(max) * 1.4);
  return pasa ? `Entrega en ${p.plazoDias} días${suyo ? ` ${suyo}` : ''} y el máximo es ${max} días${pedido ? ` ${pedido}` : ''}` : null;
}

// ── Producto normalizado (lo que salió del Lector, con números ya interpretados) ─────────────────
export interface ProductoNormalizado {
  idx: number;
  nombre: string;                 // "tipo marca modelo versión" para mostrar
  tipo: string; marca: string; modelo: string; version: string; sku: string;
  precio: number | null;          // el precio que rige (ver elegirPrecio)
  preciosMultiples: string[];     // otros precios visibles con su condición (para alertar)
  precioAmbiguo: boolean;
  moneda: string; iva: 'incluido' | 'neto' | 'no_declarado'; ivaTexto: string;
  /** El documento venía en moneda extranjera: `precio` ya está en CLP (al tipo de cambio del día de la lectura). Aquí queda lo original para mostrarlo. */
  conversion?: { monedaOriginal: string; precioOriginal: number; tipoCambio: number; fecha: string };
  /** Cotización en otra moneda que nadie ha pasado a pesos: aquí va su precio y `precio` queda en null, para que ningún cálculo lo tome por pesos. */
  otraMoneda?: { moneda: string; precio: number };
  /** Precio de un LINK de tienda sin IVA declarado: se asumió CON IVA (así publican las tiendas) y el costo neto se calcula sacándoselo. */
  ivaSupuesto?: boolean;
  unidadPrecio: string; contenidoEmpaque: string; unidadesPorEmpaque: number | null;
  cantidadCotizada: number | null; moq: number | null;
  stock: string; plazoTexto: string; plazoDias: number | null; tipoDias: string; despacho: string; incoterm: string;
  costosAdicionales: Array<{ detalle: string; monto: number | null; texto: string }>;
  garantia: string; condiciones: string[];
  /** Flete, despacho, instalación… cobrado como línea aparte: no es un producto y no se empareja con una línea. */
  esCargo: boolean;
  /** El código corrigió lo que leyó el Lector (p. ej. precio pegado a la cantidad); se muestra como alerta. */
  correccion?: string | null;
  /** Solo links: precios que la propia tienda declara en sus datos estructurados (JSON-LD / meta), para cruzarlos con lo que leyó la IA. */
  preciosDeLaPagina?: number[];
}

/** Tiene precio, aunque todavía no esté en pesos. */
export const conPrecioLeido = (p: Pick<ProductoNormalizado, 'precio' | 'otraMoneda'>) => p.precio != null || !!p.otraMoneda;
/** El precio tal como está escrito en el documento, en su moneda. */
export const precioDelDocumento = (p: Pick<ProductoNormalizado, 'precio' | 'otraMoneda' | 'conversion'>) => p.otraMoneda?.precio ?? p.conversion?.precioOriginal ?? p.precio;

/** Precios que una tienda declara en sus datos estructurados. La captura los deja en el texto como «JSON-LD Oferta: precio=17990» y «META precio: 7,990 | …».
 *  Admite 1529990, 7,990, 7.990 y 29.99 (algunas tiendas publican en miles: 29.99 = $29.990). Devuelve los valores distintos, sin ceros. */
export function preciosEstructuradosDeLaPagina(texto: string): number[] {
  const valor = (s: string): number | null => {
    const t = s.trim();
    if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return Number(t.replace(/,/g, ''));
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
    return null;
  };
  const crudos = [...texto.matchAll(/JSON-LD Oferta: precio=([\d.,]+)/g)].map(m => m[1])
    .concat([...texto.matchAll(/^META precio: (.+)$/gm)].flatMap(m => m[1].split('|')));
  const out = new Set<number>();
  for (const c of crudos) { const v = valor(c); if (v != null && v > 0) { out.add(v); if (v < 1000 && !Number.isInteger(v)) out.add(Math.round(v * 1000)); } }
  return [...out];
}

const CONDICIONES_NO_RIGEN = new Set(['tachado', 'tarjeta', 'desde']);
const ES_CARGO = /\b(despacho|flete|env[ií]o|transporte|instalaci[oó]n|shipping|freight|embalaje)\b/i;

/** Guardarraíl sobre el IVA: el Lector puede marcar "incluido" o "neto" por inferencia (ej. viendo "I.V.A 19%"
 *  al pie de una cotización cuyos precios unitarios son netos). El código solo lo acepta si la frase literal
 *  que copió lo dice de verdad; si no, queda no_declarado y la opción pide confirmarlo con el proveedor
 *  (Prompt 5 v2.0: "PROHIBIDO suponer si un precio incluye IVA"). */
export function ivaConfiable(iva: string | undefined, frase: string | undefined): 'incluido' | 'neto' | 'no_declarado' {
  if (iva === 'incluido' && diceIvaIncluido(frase || '')) return 'incluido';
  if (iva === 'neto' && diceIvaNeto(frase || '')) return 'neto';
  return 'no_declarado';
}

/** Regla 3b del IVA (dueño, 27-oct-2026; cotización del horno Unox de 1414396-26-LP26): la cotización no dice con palabras si
 *  sus precios son netos, pero su pie trae «Subtotal $3.953.475 · IVA $751.160 · Total $4.704.635». Si el IVA es el 19% del
 *  subtotal y subtotal + IVA = total, los precios del documento son NETOS. Es aritmética del propio documento, no un supuesto:
 *  sin las tres cifras, o si no cuadran (±$2 por redondeo), se devuelve null y sigue la regla 3. */
export function ivaPorTotalesDelDocumento(texto: string): string | null {
  // TODAS las coincidencias de cada cifra, no solo la primera: un encabezado «Total Neto | Cantidad 100» o un «Total» pegado a otra frase hacían fallar la regla
  // (Locker Plus, mesas y sillas, Presupuesto S26799). Vale el trío que cuadra: IVA = 19 % del neto y neto + IVA = total.
  const montos = (re: RegExp) => [...texto.matchAll(re)].map(m => parsearMonto(m[1])).filter((n): n is number => n != null && n > 0).slice(0, 12);
  const CIFRA = String.raw`[|‖:\s]*\$?\s*([\d.,]+)`;
  const netos = montos(new RegExp(String.raw`\b(?:sub\s*-?\s*total|total\s+neto|monto\s+neto|neto)\b` + CIFRA, 'gi'));
  const ivas = montos(new RegExp(String.raw`\bi\.?v\.?a\.?(?:\s*\(?19\s*%\)?)?` + CIFRA, 'gi'));
  const totales = montos(new RegExp(String.raw`\btotal(?:\s+a\s+pagar|\s+general|\s+con\s+i\.?v\.?a\.?)?` + CIFRA, 'gi'));
  const f = (n: number) => `$${n.toLocaleString('es-CL')}`;
  // Hay sistemas que suman el IVA fila por fila y el pie queda unos pesos corrido (Dartel, 564953-95-LP26: $17 en 17 millones). Vale si neto + IVA da el total al peso.
  const ivaCorrido = (neto: number, iva: number) => Math.abs(neto * 0.19 - iva) <= neto * 0.00002;
  for (const neto of netos) {
    if (neto < 1000) continue;
    for (const iva of ivas) {
      const justo = Math.abs(neto * 0.19 - iva) <= 2;
      if (!justo && !ivaCorrido(neto, iva)) continue;
      const total = totales.find(t => Math.abs(neto + iva - t) <= (justo ? 2 : 0));
      if (total != null) return `Subtotal ${f(neto)} + IVA 19% ${f(iva)} = Total ${f(total)}: los precios del documento son netos`;
    }
  }
  // Sin rótulos que sirvan («Impuesto» en vez de «IVA», o las cifras impresas ANTES de sus rótulos: PDF 86884 de 1090-17-LE26, «7.370.158 | 1.400.330 | 8.770.488 | SubTotal: Impuesto: Total:»):
  // vale el trío de cifras con puntos de miles que cuadra solo, neto + 19 % = total (±$2). Que tres cifras cuadren así sin ser el IVA es casi imposible.
  const cifras = [...new Set([...texto.matchAll(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+)(?![\d,]|\.\d)/g)].map(m => parsearMonto(m[1])).filter((n): n is number => n != null && n >= 10000))].slice(0, 400);
  const hay = (v: number) => cifras.some(c => Math.abs(c - v) <= 2);
  for (const neto of cifras) if (hay(neto * 0.19) && hay(neto * 1.19)) return `Neto ${f(neto)} + IVA 19% ${f(Math.round(neto * 0.19))} = Total ${f(Math.round(neto * 1.19))}: los precios del documento son netos`;
  for (const neto of cifras) {
    const iva = cifras.find(c => ivaCorrido(neto, c) && cifras.includes(neto + c));
    if (iva) return `Neto ${f(neto)} + IVA 19% ${f(iva)} = Total ${f(neto + iva)}: los precios del documento son netos`;
  }
  return null;
}

/** Regla 3c del IVA: con «Precio c/IVA $59.990 | Precio s/IVA $50.412» la frase del documento vale para uno solo de los dos, y al elegir el otro se
 *  descontaba el IVA dos veces (Cencosud, 693-36-LE26: $42.363). Que dos precios del producto difieran justo en 19 % (±$1) dice cuál es cuál. */
export function ivaPorParDePrecios(p: ProductoLector, precio: number | null): 'incluido' | 'neto' | null {
  if (precio == null || precio < 1000) return null;
  const otros = (p.comercial?.precios || []).filter(x => !CONDICIONES_NO_RIGEN.has(x.condicion || '')).map(x => parsearMonto(x.valor)).filter((n): n is number => n != null && n > 0);
  const esNeto = otros.some(n => Math.abs(precio * 1.19 - n) <= 1), esBruto = otros.some(n => Math.abs(n * 1.19 - precio) <= 1);
  return esNeto === esBruto ? null : esNeto ? 'neto' : 'incluido';
}

/** El MONTO del IVA del pie («IVA 19%: $2.552»): no es un precio del producto. «IVA incluido», «con IVA» o «+ IVA» sí describen un precio y no calzan. */
const ES_MONTO_IVA = /^\s*(?:monto\s+(?:del?\s+)?)?(?:i\.?v\.?a\.?|impuesto)(?:\s*\(?\s*19\s*%\s*\)?)?\s*(?:del\s+(?:documento|total))?\s*(?:[:=]\s*\$?\s*[\d.,]*)?\s*$/i;

function elegirPrecio(p: ProductoLector, cantidad: number | null): { precio: number | null; ambiguo: boolean; otros: string[] } {
  const todos = (p.comercial?.precios || []).map(x => ({ ...x, n: parsearMonto(x.valor) })).filter(x => x.n != null && x.n > 0);
  // Un código de producto no es un precio: el Lector leyó «10304040004» (código de la barrera DEF-61A) como $10.304 millones (Locker Plus, ext 473).
  const codigos = [p.producto?.sku_proveedor, p.producto?.sku_fabricante, p.producto?.ean].map(s => String(s || '').replace(/\D/g, '')).filter(s => s.length >= 6);
  const sinCodigos = todos.filter(x => !(x.n! >= 1e9 && todos.some(y => y.n! < 1e9)) && !codigos.includes(String(Math.round(x.n!))));
  const candidatosReales = sinCodigos.length ? sinCodigos : todos;
  // Con un solo producto cotizado, el Lector anota también el pie: el IVA ($2.552) le ganaba al unitario ($1.679) por ser «el más alto».
  const sinIva = candidatosReales.filter(x => !ES_MONTO_IVA.test(x.detalle_condicion || ''));
  const lista = sinIva.length ? sinIva : candidatosReales;
  if (lista.length === 0) return { precio: null, ambiguo: false, otros: [] };
  let elegido = lista.find(x => x.seleccionada) || lista.find(x => x.condicion === 'actual')
    || lista.find(x => !CONDICIONES_NO_RIGEN.has(x.condicion || '')) || lista[0];
  // Regla del dueño (30-oct-2026): si la tienda da dos precios vigentes (transferencia/efectivo vs otros medios), rige el MÁS ALTO como costo.
  // Solo entre precios vigentes del producto (actual, internet, otro): nunca tachado, tarjeta, desde, volumen, variante ni totales.
  if (!lista.some(x => x.seleccionada)) {
    const vigentes = lista.filter(x => ['actual', 'internet', 'otro', ''].includes(x.condicion || '') && !/total/i.test(`${x.condicion || ''} ${x.detalle_condicion || ''}`));
    // Un precio que es múltiplo exacto de otro (precio × cantidad) es el total de la línea, no otro precio del producto.
    const esMultiplo = (x: { n: number | null }) => vigentes.some(y => y.n! < x.n! && x.n! / y.n! >= 2 && Math.abs(x.n! - Math.round(x.n! / y.n!) * y.n!) <= Math.max(2, x.n! / y.n!))
      || (cantidad != null && cantidad > 1 && vigentes.some(y => y.n! < x.n! && Math.abs(x.n! - y.n! * cantidad) <= Math.max(2, cantidad)));
    const candidatos = vigentes.filter(x => !esMultiplo(x));
    if (candidatos.length > 1) elegido = candidatos.reduce((a, b) => (b.n! > a.n! ? b : a));
  }
  // Aritmética sobre el propio documento: con un total de línea a la vista, el precio unitario es el que lo divide exacto (52.990 con 7 % → 49.281; 100 × 49.281 = 4.928.100).
  const esTotal = (x: { condicion?: string; detalle_condicion?: string }) => /total/i.test(`${x.condicion || ''} ${x.detalle_condicion || ''}`);
  const totales = lista.filter(esTotal), unitarios = lista.filter(x => !esTotal(x));
  if (totales.length === 1 && unitarios.length > 1 && !lista.some(x => x.seleccionada)) {
    const t = totales[0].n!;
    let exactos = unitarios.filter(u => t > u.n! && Math.abs(t - Math.round(t / u.n!) * u.n!) <= 2);
    // Cantidad 1 con descuento: el total ES el precio con descuento (1.250.000 lista, 1.150.000 final y total: quedaba el de lista).
    if (!exactos.length && cantidad === 1) exactos = unitarios.filter(u => Math.abs(t - u.n!) <= 2);
    if (exactos.length === 1) elegido = exactos[0];
  }
  // Con cantidad y total de línea a la vista manda el unitario que multiplicado da el total, aunque otro venga marcado «actual» (el de lista).
  // El total puede venir como precio aparte o anotado en el detalle de otro («Precio con 10% de descuento; total línea: 341820»): 18-dic-2026.
  const soloTotal = (x: { condicion?: string; detalle_condicion?: string }) => /total/i.test(x.condicion || '') || /^\s*total/i.test(x.detalle_condicion || '');
  const totalAnotado = (x: { detalle_condicion?: string }) => parsearMonto(x.detalle_condicion?.match(/total(?:\s+(?:de\s+)?l[ií]nea)?\s*[:=]?\s*\$?\s*(\d[\d.]*)/i)?.[1]?.replace(/\.$/, ''));
  const sumas = new Set([...lista.filter(soloTotal).map(x => x.n!), ...lista.map(totalAnotado).filter((n): n is number => n != null && n > 0)]);
  if (cantidad != null && cantidad > 0 && sumas.size === 1 && !lista.some(x => x.seleccionada)) {
    const [t] = sumas;
    const cuadran = lista.filter(x => !soloTotal(x) && Math.abs(x.n! * cantidad - t) <= Math.max(2, cantidad));
    if (new Set(cuadran.map(x => x.n)).size === 1) elegido = cuadran[0];
  }
  // Otros precios "distintos": no cuenta el total de la línea (precio × cantidad), que no es otro precio.
  const esTotalDeLinea = (n: number) => cantidad != null && cantidad > 1 && Math.abs(n - (elegido.n as number) * cantidad) <= Math.max(2, cantidad);
  const otros = lista.filter(x => x !== elegido && x.n !== elegido.n && !esTotalDeLinea(x.n as number) && !/total/i.test(x.detalle_condicion || ''))
    .map(x => `${x.condicion || 'otro'}: ${x.valor}`);
  return { precio: elegido.n as number, ambiguo: !!elegido.numero_ambiguo, otros };
}

/** Cuando la capa de texto de un PDF pega la cantidad con el precio unitario ("17" + "374.000" → "17374.000"), el Lector lee $17.374.000. Se detecta con
 *  ARITMÉTICA sobre el propio documento: si el precio es «cantidad ‖ unitario» y la cantidad × el unitario aparece como número en el texto (el total
 *  de la línea), el precio real es el unitario. Sin ese total en el documento no se toca nada (un precio dudoso se deja como está). */
export function separarPrecioPegadoACantidad(texto: string, precio: number): { cantidad: number; precioUnitario: number; total: number } | null {
  if (!Number.isInteger(precio) || precio < 10_000) return null;
  const digitos = String(precio);
  // La huella de lo pegado: el documento lo escribe con un primer grupo de 4 o más cifras («17374.000»). Un «118.000» bien escrito es el precio tal cual,
  // aunque 11 × $8.000 cuadre con el total de otra fila (cotización de sillas de 1548962-3-LE26, 17-dic-2026).
  const malEscritos = texto.match(/(?<![\d.,])\d{4,}(?:\.\d{3})+(?!\d)/g) || [];
  if (!malEscritos.some(n => n.replace(/\./g, '') === digitos)) return null;
  const numeros = new Set(numerosDelTexto(texto));
  for (let k = 1; k <= 3 && k < digitos.length - 3; k++) {
    const cantidad = Number(digitos.slice(0, k)), resto = digitos.slice(k);
    if (cantidad < 2 || resto[0] === '0') continue;
    const unitario = Number(resto), total = cantidad * unitario;
    if (unitario >= 1 && numeros.has(total)) return { cantidad, precioUnitario: unitario, total };
  }
  return null;
}

/** Un set, kit o juego se vende como UNA unidad: sus piezas no son «unidades por empaque». Si el Lector las anotó como tales,
 *  se ignoran; dividir el precio del set por sus piezas daba un costo 14 veces menor (Makita D-71956, 2446-307-LE26: $15.118 → $1.080).
 *  Solo cuenta como multipack si el texto habla de VARIOS sets («caja de 6 sets», «pack 3 juegos»). */
export function unidadesPorEmpaqueValidas(n: number | null, textos: string[]): number | null {
  if (n == null || n <= 1) return n;
  // Sin ningún texto que describa un empaque (contenido vacío y unidad de precio genérica «unid.») el número es la CANTIDAD de la fila, no un empaque:
  // PC Factory ext 472 (5 notebooks a $909.655) salía a $181.931 y Locker Plus ext 473 (100 barreras) a un centésimo.
  const [contenido = '', unidadPrecio = ''] = textos;
  if (!contenido.trim() && !/\b(caja|pack|paquete|bolsa|bulto|docena|display|cart[oó]n|set|kit|juego|rollo)s?\b/i.test(unidadPrecio)) return null;
  const t = textos.join(' ');
  const esConjunto = /\b(set|kit|juego|surtido|estuche|maleta|conjunto)\b/i.test(t);
  const variosConjuntos = /\b\d+\s*(sets?|kits?|juegos?|conjuntos?|estuches?)\b/i.test(t) || /\b(caja|bulto|display|cart[oó]n|docena)s?\b/i.test(t);
  return esConjunto && !variosConjuntos ? null : n;
}

/** Si la línea de la licitación pide el empaque entero («Caja de 100 un de tornillo», «Pack 10 unidades de disco», «set de 14 piezas»), el precio
 *  del empaque YA es el de la unidad pedida: no se divide (2446-307-LE26 L31: $8.657 por caja salía $87). */
export function factorSegunLinea(n: number | null | undefined, detalleLinea: string | null | undefined): number | null {
  if (n == null || n <= 1) return n ?? null;
  const t = detalleLinea || '';
  const pideEmpaque = new RegExp(`\\b(caja|pack|paquete|bolsa|bulto|set|juego|kit)\\b[^.;]{0,25}\\b${n}\\b|\\b${n}\\s*(un|uds?|unid|unidad|unidades|piezas|pzas?|pz|pcs)\\b`, 'i').test(t);
  // «PARES DE POMELES»: la línea se cuenta por par, así que el pack de 2 ES la unidad pedida (3017-105-LE26, 11-dic-2026).
  const pidePar = n === 2 && /\bpar(es)?\b/i.test(t);
  return pideEmpaque || pidePar ? null : n;
}

/** La línea se pide por metros (o m²) y el proveedor cotiza rollos o cajas enteras: «1380 metros de cable» contra «14 × rollo 100 m». Sin esto el precio
 *  del rollo se tomaba como precio del metro ($55 millones de más en una línea, 2422-194-LE26). Devuelve cuántos metros trae cada rollo o caja, y SOLO
 *  cuando la cuenta cuadra: las unidades cotizadas son justo las que hacen falta para cubrir lo pedido. */
export function medidaPorEnvase(p: Pick<ProductoNormalizado, 'nombre' | 'contenidoEmpaque' | 'unidadPrecio' | 'cantidadCotizada'>, linea: Pick<LineaCosteo, 'unidad' | 'cantidad'>): number | null {
  const unidad = /^\s*(m2|m²|mt2|mts2|metros?\s+cuadrados?)/i.test(linea.unidad) ? '(?:m2|m²|mt2|mts2)' : /^\s*(m|mt|mts|ml|metros?(\s+lineal(es)?)?)\.?\s*$/i.test(linea.unidad) ? '(?:m|mt|mts|metros?)' : null;
  if (!unidad || !linea.cantidad || !p.cantidadCotizada) return null;
  const texto = `${p.nombre} ${p.contenidoEmpaque} ${p.unidadPrecio}`;
  for (const m of texto.matchAll(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*${unidad}(?![\\w²])`, 'gi'))) {
    const n = Number(m[1].replace(',', '.'));
    if (n > 1 && Math.ceil(linea.cantidad / n) === p.cantidadCotizada) return n;
  }
  return null;
}

/** «$5,691» deja de ser ambiguo si el propio documento muestra que ese signo separa miles: el precio está escrito así, y todos los montos con «$» que
 *  llevan ese signo (3 o más distintos) traen justo 3 cifras detrás. La IA a veces lo marca y a veces no, y al volver a leer bloqueaba un precio bueno (2422-194-LE26). */
export function separadorDeMilesClaro(texto: string, precio: number): boolean {
  if (!Number.isInteger(precio) || precio < 1000) return false;
  const montos = [...new Set([...texto.matchAll(/\$\s*(\d[\d.,]*\d|\d)/g)].map(m => m[1]))];
  return [',', '.'].some(s => {
    const con = montos.filter(m => m.includes(s)), escrito = String(precio).replace(/\B(?=(\d{3})+$)/g, s);
    return con.length >= 3 && con.includes(escrito) && con.every(m => new RegExp(`^\\d{1,3}(?:\\${s}\\d{3})+$`).test(m));
  });
}

/**
 * REGLA ÚNICA DE IVA (decisión CA, 1-oct-2026). Es la ÚNICA: el comparador técnico v3.0 (Paso 3 del prompt) y el verificador de costo (V3) se rigen por esto,
 * porque el costo sale del código con la extracción del Lector, no del modelo.
 *   1. El documento DICE si el precio incluye IVA («+ IVA», «neto», «IVA incluido»…) → se respeta tal cual.
 *   2. Link de tienda web SIN declararlo → se asume CON IVA (así publican las tiendas chilenas), se descuenta y queda marcado «IVA asumido».
 *   3b. Cotización cuyo pie cuadra «Subtotal + IVA 19% = Total» → los precios son NETOS (ivaPorTotalesDelDocumento, 27-oct-2026).
 *   3c. El documento muestra el MISMO precio con y sin IVA (uno es el otro × 1,19) → el menor es el neto y el mayor lo incluye (ivaPorParDePrecios, 28-dic-2026).
 *   3. Cotización o documento SIN declararlo (ni 3b) → NO se supone: el costo queda bloqueado (V3) hasta que se declare. Quien cotiza lo declara con
 *      «Corregir precio o IVA…» (motivo obligatorio, queda registrado) o se le pregunta al proveedor.
 *   4. Precio ingresado a mano: siempre con su IVA declarado (neto o incluido) y motivo.
 */
export function normalizarProductos(salida: SalidaLector, texto?: string, esWeb = false, tiposCambio?: Record<string, { valor: number; fecha: string }>): ProductoNormalizado[] {
  return (salida.productos || []).map((p, idx) => {
    const c = p.comercial || {};
    // La IA a veces devuelve un dato como {valor, cita} o un número en vez de texto (visto: modelo «LB205» en 759-30-LE26): se baja a texto
    // aquí para que ningún paso de abajo (puntuar, tokens) se caiga y deje el panel de fichas en error.
    const aTexto = (v: unknown): string => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : (v && typeof v === 'object' && 'valor' in v) ? aTexto((v as { valor: unknown }).valor) : '';
    const d = { ...(p.producto || {}) } as NonNullable<typeof p.producto>;
    for (const k of ['tipo', 'marca', 'modelo', 'version', 'sku_fabricante', 'sku_proveedor'] as const) if (d[k] != null) (d as any)[k] = aTexto(d[k]);
    const condiciones = (c.condiciones_generales || []).map(x => x.texto || '').filter(Boolean);
    const cantTexto = condiciones.map(t => t.match(/cantidad\s*cotizada\s*[:=]?\s*([\d.,]+)/i)?.[1]).find(Boolean);
    const elegido = elegirPrecio(p, parsearMonto(cantTexto));
    let { precio } = elegido; const { ambiguo, otros } = elegido;
    if (p.probado) precio = p.probado.precio || null;   // comprobado con las sumas del documento: no se vuelve a interpretar
    let cantidadCorregida: number | null = null, correccion: string | null = null;
    // Solo documentos: en una página web no se pega la cantidad al precio, y el texto trae precios de productos relacionados que "confirman" cualquier partición (donlocker 119.000 → 11 × 9.000, por el 99.000 de otro producto).
    const pegado = texto && precio != null && !esWeb && !p.probado ? separarPrecioPegadoACantidad(texto, precio) : null;   // si la cuenta cuadra con el total del documento, deja de ser ambiguo
    if (pegado) {
      correccion = `El precio venía pegado a la cantidad («${precio!.toLocaleString('es-CL')}»): se separó en ${pegado.cantidad} unidades × $${pegado.precioUnitario.toLocaleString('es-CL')}, porque el total del documento ($${pegado.total.toLocaleString('es-CL')}) lo confirma.`;
      precio = pegado.precioUnitario; cantidadCorregida = pegado.cantidad;
    }
    let iva = ivaConfiable(c.iva, c.iva_texto_literal), ivaSupuesto = false;
    // Regla del usuario (30-sep-2026): las páginas de tienda publican el precio CON IVA salvo que digan lo contrario; las cotizaciones formales traen su IVA explícito
    // y NO se suponen. Si el Lector vio "neto" pero sin frase válida, tampoco se supone: queda pendiente de confirmar.
    if (esWeb && iva === 'no_declarado' && c.iva !== 'neto') { iva = 'incluido'; ivaSupuesto = true; }
    const ivaPorTotales = !esWeb && iva === 'no_declarado' && texto ? ivaPorTotalesDelDocumento(texto) : null;
    if (ivaPorTotales) iva = 'neto';
    const ivaPorPar = ivaPorParDePrecios(p, precio);
    if (ivaPorPar) { iva = ivaPorPar; ivaSupuesto = false; }   // lo prueba el documento: ya no es un supuesto
    // Moneda extranjera → CLP solo si una persona dijo que sí (dueño, 24-dic-2026: «debe preguntarme si realizamos el cambio»): recién ahí la lectura
    // trae `tiposCambio`, con el valor de ese día. Mientras tanto el precio queda en `otraMoneda`. Una proforma de importación (Ruta B) conserva su USD: se costea con su propia fórmula.
    let monedaDoc = monedaDeTexto(c.moneda);   // el Lector a veces escribe una frase, no un código (ver moneda-texto.ts)
    let conversion: ProductoNormalizado['conversion'], otraMoneda: ProductoNormalizado['otraMoneda'];
    const tc = tiposCambio?.[monedaDoc];
    if (tc && precio != null && tc.valor > 0 && salida.documento?.tipo !== 'proforma_importacion') {
      conversion = { monedaOriginal: monedaDoc, precioOriginal: precio, tipoCambio: tc.valor, fecha: tc.fecha };
      precio = Math.round(precio * tc.valor);
      monedaDoc = 'CLP';
    } else if (monedaDoc !== 'CLP' && precio != null && !esWeb && salida.documento?.tipo !== 'proforma_importacion') {
      otraMoneda = { moneda: monedaDoc, precio };
      precio = null;
    }
    const plazoTexto = c.plazo_entrega || '';
    const nombre = [d.tipo, d.marca, d.modelo, d.version].filter(Boolean).join(' ').trim() || d.sku_proveedor || `Producto ${idx + 1}`;
    return {
      idx,
      esCargo: p.probado?.cargo ?? (ES_CARGO.test(nombre) && !d.modelo),
      nombre,
      tipo: d.tipo || '', marca: d.marca || '', modelo: d.modelo || '', version: d.version || '',
      sku: d.sku_fabricante || d.sku_proveedor || '',
      precio, preciosMultiples: otros, precioAmbiguo: ambiguo && !pegado && !p.probado && !(texto && !esWeb && precio != null && monedaDoc === 'CLP' && !conversion && separadorDeMilesClaro(texto, precio)),
      moneda: monedaDoc, conversion, otraMoneda,
      preciosDeLaPagina: esWeb && texto ? preciosEstructuradosDeLaPagina(texto) : undefined,
      iva, ivaSupuesto, ivaTexto: ivaPorTotales ?? (c.iva_texto_literal || ''),
      unidadPrecio: c.unidad_precio || '', contenidoEmpaque: c.contenido_empaque || '',
      unidadesPorEmpaque: unidadesPorEmpaqueValidas(parsearMonto(c.unidades_por_empaque), [c.contenido_empaque || '', c.unidad_precio || '', nombre]),
      cantidadCotizada: p.probado?.cantidad ?? parsearMonto(cantTexto) ?? cantidadCorregida, moq: parsearMonto(c.moq), correccion,
      stock: c.stock || '', plazoTexto, ...plazoDeCotizacion(plazoTexto, c.tipo_dias),
      despacho: c.despacho || '', incoterm: (c.incoterm || '').trim(),
      costosAdicionales: (c.costos_adicionales || []).map(x => ({ detalle: x.detalle || '', monto: parsearMonto(x.monto), texto: x.monto || '' })),
      garantia: c.garantia || '', condiciones,
    };
  });
}

/** Igual que normalizarProductos, sabiendo si la extracción viene de la captura de un link (ahí el IVA sin declarar se asume incluido). */
// El panel lo pide una vez por OPCIÓN: con una cotización de 90 productos eran 180 lecturas completas y el servidor se congelaba 2-5 s en cada
// refresco (2422-194-LE26, 22-dic-2026). Se calcula una vez por extracción; se entregan copias para que nadie altere lo guardado.
const normalizadas = new WeakMap<object, ProductoNormalizado[]>();
export function normalizarExtraccion(d: { salida: SalidaLector; texto: string; metodoTexto?: string; tiposCambio?: Record<string, { valor: number; fecha: string }> }): ProductoNormalizado[] {
  let r = normalizadas.get(d);
  if (!r) normalizadas.set(d, r = normalizarProductos(d.salida, d.texto, d.metodoTexto === 'captura-web', d.tiposCambio));
  return r.map(p => ({ ...p }));
}

// ── Emparejar producto de la cotización ↔ línea del costeo ──────────────────────────────────────
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'para', 'por', 'sin', 'una', 'uno', 'y', 'o', 'en', 'al', 'tipo', 'set', 'kit', 'sistema', 'equipo', 'unidad', 'incluye', 'marca', 'modelo']);
/** «mesas plegables» y «mesa plegable» son lo mismo: sin esto un producto en singular no calzaba con una línea en plural (caso real #415). */
function singular(w: string): string {
  if (w.length < 5 || /d/.test(w) || !w.endsWith('s') || w.endsWith('ss') || w.endsWith('us') || w.endsWith('is')) return w;
  return w.endsWith('es') && /(or|on|ad|ez)es$/.test(w) ? w.slice(0, -2) : w.slice(0, -1);
}
function palabras(s: string): string[] {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/(\d)[.,](\d{3})(?!\d)/g, '$1$2').replace(/\bde(\d)/g, 'de $1').replace(/(\d)(mm|cm|hp|hz|kw|kva)\b/g, '$1 $2').replace(/["”“']/g, ' pulg ').replace(/[^a-z0-9]+/g, ' ').split(' ')
    .filter(w => w.length >= 2 && !STOP.has(w)).map(singular);
}

export interface Emparejamiento { productoIdx: number; filaId: string; puntaje: number; confianza: 'alta' | 'media'; motivos: string[] }

// «Mango de reemplazo para rastrillo» y «Rastrillo» comparten casi todas las palabras pero son cosas distintas: una pieza de repuesto
// (mango, astil, repuesto…) no es la herramienta completa. Se mira la cabeza del nombre (2 primeras palabras) o «reemplazo/repuesto» en cualquier parte.
const PIEZA = new Set(['mango', 'astil', 'repuesto', 'reemplazo', 'recambio']);
function esPieza(ws: string[]): boolean { return ws.slice(0, 2).some(w => PIEZA.has(w)) || ws.some(w => w === 'repuesto' || w === 'reemplazo' || w === 'recambio'); }

const MEDIDA = new Set(['mm', 'cm', 'mt', 'mts', 'kg', 'gr', 'ml', 'lt', 'cc', 'oz', 'un', 'und', 'pulg']);
export function puntuar(prod: ProductoNormalizado, linea: LineaCosteo): { puntaje: number; motivos: string[] } {
  const wp = new Set(palabras(`${prod.tipo} ${prod.marca} ${prod.modelo} ${prod.version} ${prod.nombre}`));
  const textoLinea = `${linea.detalle} ${linea.sku}`;
  const wl = new Set(palabras(textoLinea));
  if (wp.size === 0 || wl.size === 0) return { puntaje: 0, motivos: [] };
  const motivos: string[] = [];
  // Cobertura de palabras del producto dentro del detalle de la línea (las líneas son largas, los productos cortos).
  const comunes = [...wp].filter(w => wl.has(w));
  let puntaje = comunes.length / wp.size;
  if (comunes.length) motivos.push(`palabras en común: ${comunes.slice(0, 5).join(', ')}`);
  // Categoría de la línea ("PROYECTOR - Proyector XGA…" → "proyector"): peso extra si el producto es de esa categoría.
  const categoria = palabras(linea.detalle.split(/\s[-–—]\s/)[0] || '');
  if (categoria.length && linea.detalle.includes(' - ')) {
    const frac = categoria.filter(w => wp.has(w)).length / categoria.length;
    if (frac > 0) { puntaje += 0.4 * frac; motivos.push(`categoría: ${categoria.join(' ')}`); }
  }
  // Números (55 vs 70 pulgadas, 9000 BTU): si el producto trae un número y la línea trae OTROS distintos, penaliza.
  const numsP = [...wp].filter(w => /^\d+$/.test(w)), numsL = new Set([...wl].filter(w => /^\d+$/.test(w)));
  const numsCoinciden = numsP.filter(n => numsL.has(n)), numsChocan = numsP.filter(n => !numsL.has(n) && numsL.size > 0);
  if (numsCoinciden.length) { puntaje += 0.25 * numsCoinciden.length; motivos.push(`mismo valor: ${numsCoinciden.join(', ')}`); }
  if (numsChocan.length && !numsCoinciden.length) { puntaje -= 0.3; motivos.push(`número distinto: ${numsChocan.join(', ')}`); }
  // Modelo/SKU escrito en la línea.
  // Un número suelto ("12000" de "12.000 BTUH") no es un modelo: el token debe mezclar letras y dígitos, o coincidiría con cualquier «12,000 horas».
  // Tampoco lo es una medida: «25kg» está en todos los sacos de 25 kg.
  const tk = tokensDeProducto(prod.modelo, prod.sku).filter(k => /[a-z]/.test(k) && !/^[\dx]+(mm|cm|mts?|kg|grs?|ml|lts?|cc|w|v|hp|un)$/.test(k));
  const tl = textoLinea.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (tk.some(k => tl.includes(k))) { puntaje += 0.5; motivos.push('modelo/SKU coincide'); }
  // Pieza de repuesto vs herramienta completa (solo uno de los dos es pieza): no son la misma línea.
  if (esPieza(palabras(prod.tipo || prod.nombre)) !== esPieza(palabras(linea.detalle.split(/\s[-–—]\s/)[0] || ''))) { puntaje -= 0.5; motivos.push('uno es pieza/repuesto y el otro la herramienta completa'); }
  // Las dos son piezas (astil = mango) y nombran la misma herramienta: «Astil para McLeod» y «Mango de reemplazo para rastrillo McLeod» (607-84-LE26).
  else if (esPieza(palabras(prod.tipo || prod.nombre)) && comunes.some(w => /^[a-z]{4,}$/.test(w) && !PIEZA.has(w))) { puntaje += 0.3; motivos.push('las dos son piezas de la misma herramienta'); }
  // Sin UNA palabra de verdad en común (ni modelo/SKU) no es el mismo producto: un número o una unidad sueltos bastaban para cruzar el
  // umbral («Soldadura 6011 3/32» caía en «Frascos (Pack 32 un.)»; «Puerta 80 cm» en «Maceteros (Pack 80)»). Prueba QA 2026-12-21.
  if (!motivos.includes('modelo/SKU coincide') && !comunes.some(w => /^[a-z]{2,}$/.test(w) && !MEDIDA.has(w))) return { puntaje: 0, motivos: [] };
  // Cantidad y precio solo SUMAN si ya hay parecido de nombre: sin él, «Mueble colgante de cocina» (1 palabra común: «mueble») cruzaba el umbral
  // con la sola ayuda de la cantidad 2 y un precio del mismo orden, y caía en «Mueble lavapelo» sin aviso (QA producción 2026-12-21).
  const hayParecidoDeNombre = puntaje >= 0.5;
  // Cantidad cotizada = cantidad de la línea.
  if (hayParecidoDeNombre && prod.cantidadCotizada != null && linea.cantidad != null && prod.cantidadCotizada === linea.cantidad) { puntaje += 0.2; motivos.push(`cantidad ${linea.cantidad}`); }
  // Precio en el mismo orden de magnitud que lo costeado.
  const neto = prod.precio != null ? precioNetoUnitario({ precio: prod.precio, iva: prod.iva, moneda: prod.moneda, factor_unidades: factorSegunLinea(prod.unidadesPorEmpaque, linea.detalle) }).neto : null;
  if (neto != null && linea.costoEstimadoNeto) {
    const r = neto / linea.costoEstimadoNeto;
    if (r > 0.4 && r < 2.5 && hayParecidoDeNombre) { puntaje += 0.15; motivos.push('precio en el orden de lo costeado'); }
    else if (r < 0.1 || r > 10) { puntaje -= 0.3; motivos.push('precio fuera de orden de magnitud'); }
  }
  return { puntaje: Math.round(puntaje * 100) / 100, motivos };
}

// Medidas de un texto por familia, en una unidad común: «3 mts» y «300 cm» son lo mismo, «3 mts» y «6 mt» no.
const MEDIDAS: Record<string, [string, number]> = {
  mm: ['largo', 1], cm: ['largo', 10], m: ['largo', 1000], mt: ['largo', 1000], mts: ['largo', 1000], metro: ['largo', 1000], metros: ['largo', 1000], '"': ['largo', 25.4], pulgada: ['largo', 25.4], pulgadas: ['largo', 25.4],
  g: ['peso', 1], gr: ['peso', 1], grs: ['peso', 1], kg: ['peso', 1000], kilo: ['peso', 1000], kilos: ['peso', 1000],
  ml: ['volumen', 1], cc: ['volumen', 1], l: ['volumen', 1000], lt: ['volumen', 1000], lts: ['volumen', 1000], litro: ['volumen', 1000], litros: ['volumen', 1000],
  w: ['potencia', 1], watt: ['potencia', 1], watts: ['potencia', 1], kw: ['potencia', 1000], btu: ['btu', 1], v: ['voltaje', 1], a: ['corriente', 1], awg: ['calibre', 1],
};
const NUMERO = '\\d+ \\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?', UNIDAD = `(?:${Object.keys(MEDIDAS).sort((a, b) => b.length - a.length).join('|')})(?![a-z])`;
const RE_CADENA = new RegExp(`(?<![\\d/.a-z])(?:${NUMERO})(?: ?${UNIDAD})?(?: ?x ?(?:${NUMERO})(?: ?${UNIDAD})?)*`, 'g'), RE_PASO = new RegExp(`(${NUMERO})(?: ?(${UNIDAD}))?`, 'g');
export function medidasDe(s: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const t = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/½/g, ' 1/2').replace(/¼/g, ' 1/4').replace(/¾/g, ' 3/4').replace(/''|’’|´´|[”“]/g, '"')
    .replace(/(\d),(\d)/g, '$1.$2').replace(/(\d)[×*](?=\d)/g, '$1x').replace(/\s+/g, ' ');
  for (const [cadena] of t.matchAll(RE_CADENA)) {
    const pasos = [...cadena.matchAll(RE_PASO)];
    pasos.forEach((p, i) => {
      const n = p[1].split(' ').reduce((a, x) => a + (x.includes('/') ? Number(x.split('/')[0]) / Number(x.split('/')[1]) : Number(x)), 0);
      // «90x200 cm»: el 90 también son cm. Una fracción sola son pulgadas. En «2 x 3 x 3,2 m» el 2 y el 3 no son metros: no se adivina.
      const heredada = pasos.slice(i + 1).find(x => x[2])?.[2];
      const u = p[2] ?? (p[1].includes('/') ? '"' : heredada === 'mm' || heredada === 'cm' ? heredada : undefined);
      if (!u || !(n > 0)) return;
      const [familia, factor] = MEDIDAS[u];
      out.set(familia, [...(out.get(familia) ?? []), n * factor]);
    });
  }
  return out;
}

/** El producto y el ítem traen medidas distintas del mismo tipo (tira de 3 m contra 6 m, 40 mm contra 75 mm). */
export function chocaMedida(producto: string, item: string): boolean {
  const p = medidasDe(producto), l = medidasDe(item);
  const falta = (de: number[], en: number[]) => de.some(x => !en.some(y => Math.abs(x - y) <= 0.03 * Math.max(x, y)));
  return [...p].some(([familia, v]) => l.has(familia) && falta(v, l.get(familia)!) && falta(l.get(familia)!, v));
}

const cabeza = (s: string) => palabras(s.split(/\s[-–—]\s/)[0] || '').find(w => !/\d/.test(w)) ?? '';
/** Comparten palabras pero no son la misma cosa: «Tapa PVC sanitario 40 mm» y «Codo PVC sanitario 40 mm», o la medida no calza. */
export function noEsLoPedido(prod: ProductoNormalizado, linea: LineaCosteo): boolean {
  const nombreItem = cabeza(linea.detalle), suyas = palabras(`${prod.tipo} ${prod.nombre}`);
  // «EQUIPO CLIMATIZACIÓN - Aire acondicionado split…»: lo de antes del guion es la categoría, vale que el ítem nombre al producto más adelante.
  const loNombra = suyas.includes(nombreItem) || (linea.detalle.includes(' - ') && palabras(linea.detalle).includes(cabeza(prod.tipo || prod.nombre)))
    || (PIEZA.has(nombreItem) && esPieza(suyas));
  return (!!nombreItem && !loNombra) || chocaMedida(`${prod.nombre} ${prod.version}`, `${linea.detalle} ${linea.pide ?? ''}`);
}

/** Las bases piden este producto en OTRO ítem («Tapa PVC 40 mm» cotizada junto al codo): no es una pieza de este. */
export function esDeOtroItem(prod: ProductoNormalizado, filaId: string, lineas: LineaCosteo[]): boolean {
  const nombre = cabeza(prod.tipo || prod.nombre);
  return !!nombre && lineas.some(l => l.id !== filaId && cabeza(l.detalle) === nombre && !chocaMedida(`${prod.nombre} ${prod.version}`, `${l.detalle} ${l.pide ?? ''}`));
}

/** Empareja los productos de UNA cotización con líneas del costeo. Cada línea se usa una vez por documento
 *  (la mejor coincidencia gana). Las palabras solo deciden lo claro: si el ítem es otra cosa, la medida no calza o hay dos ítems
 *  casi iguales, el producto queda sin emparejar y lo mira la IA (2422-194-LE26: 33 de 303 productos caían en un ítem ajeno). */
export function emparejarProductos(productos: ProductoNormalizado[], lineas: LineaCosteo[], umbral = 0.55): { asignaciones: Emparejamiento[]; sinEmparejar: number[] } {
  const candidatos: Emparejamiento[] = [];
  for (const p of productos.filter(x => !x.esCargo)) for (const l of lineas) {
    const { puntaje, motivos } = puntuar(p, l);
    if (puntaje >= umbral && (motivos.includes('modelo/SKU coincide') || !noEsLoPedido(p, l))) candidatos.push({ productoIdx: p.idx, filaId: l.id, puntaje, confianza: puntaje >= 0.9 ? 'alta' : 'media', motivos });
  }
  candidatos.sort((a, b) => b.puntaje - a.puntaje);
  const productosUsados = new Set<number>(), lineasUsadas = new Set<string>(), asignaciones: Emparejamiento[] = [];
  for (const c of candidatos) {
    if (productosUsados.has(c.productoIdx) || lineasUsadas.has(c.filaId)) continue;
    // Otro ítem calza igual de bien (o mejor, y ya se lo llevó otro producto): no se elige por descarte.
    if (candidatos.some(o => o.productoIdx === c.productoIdx && o.filaId !== c.filaId && o.puntaje > c.puntaje - 0.1)) continue;
    productosUsados.add(c.productoIdx); lineasUsadas.add(c.filaId); asignaciones.push(c);
  }
  return { asignaciones, sinEmparejar: productos.filter(p => !p.esCargo && !productosUsados.has(p.idx)).map(p => p.idx) };
}

// ── Verificación de UNA opción por código ────────────────────────────────────────────────────────
export interface EntradaVerificacion {
  linea: LineaCosteo;
  lineasProyecto: LineaCosteo[];
  producto: ProductoNormalizado | null;            // null = la opción no tiene respaldo con precio
  documento: SalidaLector['documento'] | null;
  proveedor: SalidaLector['proveedor'] | null;
  /** `declarada`: una persona escribió la marca o el modelo con su motivo («corregir_producto»). */
  opcion: { marca: string | null; modelo: string | null; declarada?: boolean };
  /** Cómo nombraron este producto las lecturas anteriores del MISMO documento (botón «Volver a leer»). */
  lecturasPrevias?: MarcaYModelo[];
  hoyISO: string;
  /** Solo si el respaldo que sostiene el costo es un link: cómo lo encontró la última captura del sistema. */
  estadoLink?: 'activo' | 'caido' | 'redirige' | 'login' | 'precio_variable_region' | null;
  /** Fecha de la captura del link (un link no tiene vigencia: su precio vale a esa fecha). */
  capturadoAt?: string | null;
  /** Suma de los costos asociados activos (estimados por el asistente): entran al margen de R1/R2. */
  costosAsociadosNeto?: number;
  /** Dólar observado BCCh del día + $10 (Ruta B: importación con proforma en USD). */
  dolar?: { usado: number | null; fecha: string | null } | null;
}
export type OrigenDato = 'RESPALDO_FORMAL' | 'RESPALDO_INFORMAL';
export interface ResultadoVerificacion {
  veredicto: Veredicto;
  bloqueos: Bloqueo[];
  alertas: Alerta[];
  costoNetoUnitario: number | null;
  costeadoNeto: number | null;
  diffMonto: number | null; diffPct: number | null; direccion: 'MAS_CARO' | 'MAS_BARATO' | 'IGUAL' | null;
  margen: MargenProyecto | null;
  origenDato: OrigenDato | null;
  requiereHabilitacion: boolean;
  faltantesProveedor: string[];
}

const CAMPOS_PROVEEDOR: Array<[keyof NonNullable<SalidaLector['proveedor']>, string]> = [
  ['razon_social', 'razón social'], ['rut', 'RUT'], ['giro', 'giro'], ['direccion', 'dirección'], ['comuna', 'comuna'],
  ['region', 'región'], ['vendedor', 'vendedor'], ['telefono', 'teléfono'], ['email', 'correo'], ['condiciones_pago', 'condiciones de pago'],
];
export function faltantesProveedor(prov: SalidaLector['proveedor'] | null | undefined): string[] {
  const p: any = prov || {};
  const f = CAMPOS_PROVEEDOR.filter(([k]) => !(p[k]?.valor || '').trim()).map(([, n]) => n);
  if (!(p.transferencia?.numero_cuenta || '').trim()) f.push('cuenta bancaria');
  return f;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Los COSTOS ASOCIADOS (capacitación, instalación, despacho a región…) suben el costo total del proyecto sin llevar
 *  margen propio (spec §8.3): bajan el margen REAL. Se suman al costo base y al final por igual, así R1 (caída vs el
 *  costeo) no se altera por ellos y R2 (piso del 20%) sí los considera. */
export function margenConAsociados(m: MargenProyecto, asociadosNeto: number): MargenProyecto {
  if (!asociadosNeto || asociadosNeto <= 0 || m.ventaNeta <= 0) return m;
  const mb = (1 - (m.costoBase + asociadosNeto) / m.ventaNeta) * 100, mf = (1 - (m.costoFinal + asociadosNeto) / m.ventaNeta) * 100;
  const caida = mb - mf;
  return {
    ...m, costoBase: Math.round(m.costoBase + asociadosNeto), costoFinal: Math.round(m.costoFinal + asociadosNeto),
    margenBase: r1(mb), margenFinal: r1(mf), caidaPuntos: r1(caida),
    r1: caida >= PARAMS.caidaMargenBloqueo - 1e-9, r2: mf < PARAMS.margenMinimo,
  };
}

/** Margen total del proyecto reemplazando el costo de cada línea que ya tiene opción definitiva por su
 *  costo verificado (misma fórmula del "% Margen" del costeo) y sumando los costos asociados. */
export function margenProyectoConOpciones(lineas: LineaCosteo[], verificados: Array<{ filaId: string; neto: number }>, asociadosNeto = 0): MargenProyecto {
  const m: Record<string, number> = {};
  for (const v of verificados) m[v.filaId] = v.neto;
  return margenConAsociados(margenProyecto(lineas, m), asociadosNeto);
}

// ── Avance parcial a PRE-POSTULACIÓN (spec §11.4) ────────────────────────────────────────────────
export interface EntradaAvance {
  modalidad: string | null;                                   // 'suma_alzada' = licitación GLOBAL
  lineas: Array<{ filaId: string; item: number; lineaReal?: number | null; noOfertada: boolean; tieneAprobada: boolean }>;
}
export interface ResultadoAvance { puede: boolean; mensaje: string; ofertadas: number; aprobadas: number; sinResolver: number[]; noOfertadas: number[] }
export function evaluarAvance(e: EntradaAvance): ResultadoAvance {
  const ofertadas = e.lineas.filter(l => !l.noOfertada);
  const sinResolver = ofertadas.filter(l => !l.tieneAprobada).map(l => l.item);
  const noOfertadas = e.lineas.filter(l => l.noOfertada).map(l => l.item);
  // En los mensajes va el número que la persona ve: por línea, el ítem de cada una suele ser 1 y salía «1, 1, 1, 1…» (1274285-66-L126).
  const et = etiquetasDeItem(e.lineas), nombrar = (ls: EntradaAvance['lineas']) => listaCorta(ls.map(l => et.get(l.filaId)!));
  const txtSinResolver = nombrar(ofertadas.filter(l => !l.tieneAprobada)), txtNoOfertadas = nombrar(e.lineas.filter(l => l.noOfertada));
  // Una línea de las bases se oferta entera o no se oferta: con parte de sus ítems fuera, esa línea no vale (dueño, 18-dic-2026).
  const incompletas = [...new Set(e.lineas.filter(l => l.noOfertada && l.lineaReal != null).map(l => l.lineaReal))]
    .filter(n => ofertadas.some(l => l.lineaReal === n));
  const base = { ofertadas: ofertadas.length, aprobadas: ofertadas.length - sinResolver.length, sinResolver, noOfertadas };
  if (ofertadas.length === 0) return { ...base, puede: false, mensaje: 'No hay ningún ítem ofertado.' };
  if (e.modalidad === 'suma_alzada' && noOfertadas.length > 0)
    return { ...base, puede: false, mensaje: `Esta licitación exige ofertar todos los ítems (es GLOBAL): ${noOfertadas.length === 1 ? 'el ítem' : 'los ítems'} ${txtNoOfertadas} no se puede${noOfertadas.length === 1 ? '' : 'n'} dejar fuera.` };
  if (incompletas.length > 0)
    return { ...base, puede: false, mensaje: `La línea ${incompletas.join(', ')} quedaría incompleta: una línea se oferta con todos sus ítems o no se oferta. Vuelve a ofertar los que sacaste, o saca la línea entera.` };
  if (sinResolver.length > 0)
    return { ...base, puede: false, mensaje: `Faltan ítems sin opción aprobada: ${txtSinResolver}. Apruébalos o márcalos como NO OFERTADO (con motivo).` };
  return { ...base, puede: true, mensaje: noOfertadas.length ? `Listo para PRE-POSTULACIÓN con ${ofertadas.length} ítem${ofertadas.length === 1 ? '' : 's'} (no ofertado${noOfertadas.length === 1 ? '' : 's'}: ${txtNoOfertadas}).` : 'Todos los ítems tienen su opción aprobada.' };
}

const sinTildes = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');   // «Volcán» y «Volcan» son la misma marca
const palabrasDeNombre = (x: string) => sinTildes(x).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
type MarcaYModelo = { marca?: string | null; modelo?: string | null };
/** ¿`b` es el producto `a` escrito por otra lectura? Cada una reparte distinto la marca, el modelo y la versión: «jofa RaceGuard» + «RG-20» llega como
 *  «jofa» + «RaceGuard RG-20 negro» o «RaceGuard» + «RG-20 negro» (2446-384-LE26). «GSB 120-LI» y «GSR 120-LI» siguen siendo distintos. */
export function mismoProductoReescrito(a: MarcaYModelo, b: MarcaYModelo): boolean {
  const deA = palabrasDeNombre(`${a.marca || ''} ${a.modelo || ''}`), deB = palabrasDeNombre(`${b.marca || ''} ${b.modelo || ''}`);
  if (deA.length && deA.join('') === deB.join('')) return true;
  // Un nombre completo dentro del otro, con algún número.
  const [corto, largo] = deA.length <= deB.length ? [deA, deB] : [deB, deA];
  if (corto.length >= 3 && corto.some(t => /\d/.test(t)) && corto.every(t => largo.includes(t))) return true;
  // Todo el modelo, con su código, más una palabra de la marca.
  const modelo = palabrasDeNombre(a.modelo || '');
  const conCodigo = modelo.some(t => t.length >= 3 && /\d/.test(t)) || /[a-z]-\d{2}|\d{2}-[a-z]/.test(sinTildes(a.modelo || ''));
  return conCodigo && modelo.every(t => deB.includes(t)) && (!a.marca || !b.marca || palabrasDeNombre(a.marca).some(t => t.length >= 4 && deB.includes(t)));
}

export function verificarOpcion(e: EntradaVerificacion): ResultadoVerificacion {
  const { linea, producto: p } = e;
  const bloqueos: Bloqueo[] = [], alertas: Alerta[] = [];
  const costeadoNeto = linea.costoRegistradoNeto;
  const base: ResultadoVerificacion = {
    veredicto: 'SIN_RESPALDO', bloqueos, alertas, costoNetoUnitario: null, costeadoNeto,
    diffMonto: null, diffPct: null, direccion: null, margen: null, origenDato: null, requiereHabilitacion: false,
    faltantesProveedor: faltantesProveedor(e.proveedor),
  };

  // Un link que no carga, que redirige a otro producto o que pide iniciar sesión NO es respaldo (Prompt 5 Parte III).
  if (e.estadoLink === 'caido' || e.estadoLink === 'redirige' || e.estadoLink === 'login') {
    const motivo = { caido: 'no carga o el producto ya no existe', redirige: 'redirige a otro producto o a un listado', login: 'pide iniciar sesión' }[e.estadoLink];
    bloqueos.push({ codigo: 'SIN_RESPALDO', mensaje: `El link ${motivo}: no sirve como respaldo del costo.`, salida: 'Reemplaza el link por el de la ficha del producto, o pide la cotización formal al proveedor.', accion: 'subir' });
    return base;
  }
  if (p?.otraMoneda && p.precio == null) {
    bloqueos.push({ codigo: 'V3', mensaje: `La cotización está en ${nombreMoneda(p.otraMoneda.moneda)} (${enMoneda(p.otraMoneda.moneda, p.otraMoneda.precio)}) y no se ha pasado a pesos.`, salida: 'Abre la cotización y pulsa «Pasar a pesos», o ingresa el precio en pesos a mano.', accion: 'corregir_costeo' });
    return base;
  }
  if (!p || p.precio == null) {
    bloqueos.push({ codigo: 'SIN_RESPALDO', mensaje: 'La opción no tiene un respaldo con precio legible.', salida: 'Sube la cotización del proveedor (lo ideal), pega el link del producto o, si solo tienes el dato, usa «Ingresar precio a mano».', accion: 'subir' });
    return base;
  }
  if (e.documento?.tipo === 'precio_manual') alertas.push({ codigo: 'V3', nivel: 'amarillo', mensaje: 'Precio ingresado a mano, sin documento que lo respalde: sirve para tantear, pero antes de firmar hace falta la cotización del proveedor.', accion: 'pedir_proveedor' });
  if (e.estadoLink === 'precio_variable_region') alertas.push({ codigo: 'V5', nivel: 'amarillo', mensaje: 'El precio del link cambia según la región o comuna: confirma el valor con despacho a Talagante.', accion: 'pedir_proveedor' });

  // ── V1 identidad ──
  const marcaOpc = (e.opcion.marca || '').trim().toLowerCase(), modeloOpc = (e.opcion.modelo || '').trim().toLowerCase();
  // «Volver a leer» ya reconoció el producto en el mismo documento: si una lectura anterior calzaba con la opción, otra redacción no lo vuelve otro producto
  // («THHN 14 rojo x100» → «THHN 14 AWG rojo rollo 100 m», 2422-194-LE26).
  const igualOVacio = (a: string, b?: string | null) => !a || !b || a === b.trim().toLowerCase();
  const yaIdentificado = (e.lecturasPrevias || []).some(l => mismoProductoReescrito(e.opcion, l) || (!!(l.marca || l.modelo) && igualOVacio(marcaOpc, l.marca) && igualOVacio(modeloOpc, l.modelo)));
  if (!p.marca && !p.modelo && !p.sku && e.opcion.declarada && (marcaOpc || modeloOpc)) {
    alertas.push({ codigo: 'V1', nivel: 'amarillo', mensaje: `El respaldo no dice marca ni modelo: se usan los escritos a mano (${[e.opcion.marca, e.opcion.modelo].filter(Boolean).join(' ')}). Revisa que sea ese producto.`, accion: 'revisar' });
  } else if (!p.marca && !p.modelo && !p.sku && !yaIdentificado) {
    bloqueos.push({ codigo: 'V1', mensaje: 'El respaldo no identifica marca, modelo ni SKU: no se puede verificar que sea el producto que se evalúa.', salida: 'Escribe la marca y el modelo en la opción (con de dónde lo sabes) o pide al proveedor la cotización que los traiga.', accion: 'pedir_proveedor' });
  } else if (palabrasDeNombre(`${p.marca || ''} ${p.modelo || ''}`).join('') === palabrasDeNombre(`${marcaOpc} ${modeloOpc}`).join('')) {
    // Mismo nombre completo: cada lectura reparte distinto la marca y el modelo («jofa RaceGuard» + «RG-20» / «jofa» + «RaceGuard RG-20»).
  } else if ((marcaOpc && p.marca && marcaOpc !== p.marca.trim().toLowerCase()) || (modeloOpc && p.modelo && modeloOpc !== p.modelo.trim().toLowerCase())) {
    // 12-nov-2026 (2981-334-LE26): «TK905 4G LTE» vs «TK905 4G» es el mismo producto con una palabra de más. Si la marca calza y las
    // palabras de un modelo están todas en el otro, solo se avisa (amarillo); bloquea solo cuando de verdad es otro modelo o marca.
    const tok = palabrasDeNombre;
    // El modelo más corto tiene que traer un código propio (letras+número, ≥3), para no aceptar «4G» contra cualquier cosa.
    const contenido = (a: string, b: string) => { const ta = tok(a), tb = tok(b); if (!ta.length || !tb.length || ta.join('') === tb.join('')) return true; const [c, l] = ta.length <= tb.length ? [ta, new Set(tb)] : [tb, new Set(ta)]; return c.some(t => t.length >= 3 && /\d/.test(t)) && c.every(t => l.has(t)); };
    // «jofa RaceGuard» y «RaceGuard» son la misma marca: todas las palabras de la corta están en la larga (y alguna es un nombre, no una sigla).
    const marcaEnOtra = (a: string[], b: string[]) => a.some(t => t.length >= 4) && a.every(t => b.includes(t));
    const mA = tok(marcaOpc), mB = tok(p.marca || '');
    const mismaMarca = !marcaOpc || !p.marca || mA.join('') === mB.join('') || (mA.length <= mB.length ? marcaEnOtra(mA, mB) : marcaEnOtra(mB, mA));
    if (yaIdentificado || mismoProductoReescrito(e.opcion, p) || (mismaMarca && contenido(e.opcion.modelo || '', p.modelo || '') && (e.opcion.modelo || p.modelo)))
      alertas.push({ codigo: 'V1', nivel: 'amarillo', mensaje: `El respaldo nombra el producto distinto (${[p.marca, p.modelo].filter(Boolean).join(' ')}) que la opción (${[e.opcion.marca, e.opcion.modelo].filter(Boolean).join(' ')}), pero es el mismo modelo.`, accion: 'revisar' });
    else
      bloqueos.push({ codigo: 'V1', mensaje: `El respaldo es de otro producto (${[p.marca, p.modelo].filter(Boolean).join(' ')}) que el de la opción (${[e.opcion.marca, e.opcion.modelo].filter(Boolean).join(' ')}).`, salida: 'Corrige la opción o crea una opción nueva con este producto (evento producto_cambiado).', accion: 'corregir_costeo' });
  }

  // ── V3 IVA y moneda ──
  const moneda = p.moneda || 'CLP';
  // RUTA B (importación): proforma en USD. El costo lo calcula el SISTEMA: FOB × (dólar observado del día + $10) × 1,06 × 1,3 (queda neto).
  const esRutaB = moneda === 'USD' && e.documento?.tipo === 'proforma_importacion';
  let netoRutaB: number | null = null;
  if (esRutaB) {
    if ((p.incoterm || '').toUpperCase() !== 'FOB') {
      bloqueos.push({ codigo: 'V3', mensaje: `El Incoterm de la proforma es ${p.incoterm || 'no declarado'}: la fórmula de importación asume precio FOB.`, salida: 'Pide al proveedor el precio FOB, o que un humano decida cómo costear este Incoterm.', accion: 'pedir_proveedor' });
    } else if (!e.dolar?.usado) {
      bloqueos.push({ codigo: 'V3', mensaje: 'No se pudo obtener el dólar observado del día para calcular la importación.', salida: 'Reintenta en unos minutos o costea a mano con el dólar del día.', accion: 'corregir_costeo' });
    } else {
      netoRutaB = costoRutaB(p.precio, e.dolar.usado).neto;
      alertas.push({ codigo: 'V3', nivel: 'info', mensaje: `Ruta B: US$${p.precio.toLocaleString('es-CL')} FOB × dólar $${e.dolar.usado.toLocaleString('es-CL')} (observado + $10${e.dolar.fecha ? `, ${e.dolar.fecha}` : ''}) × 1,06 × 1,3 = $${netoRutaB.toLocaleString('es-CL')} neto.`, accion: 'revisar' });
    }
    if (p.moq != null && linea.cantidad != null && p.moq > linea.cantidad) alertas.push({ codigo: 'V2', nivel: 'rojo', mensaje: `El MOQ del proveedor (${p.moq}) es mayor que nuestra cantidad (${linea.cantidad}).`, accion: 'pedir_proveedor' });
  } else if (moneda !== 'CLP') {
    bloqueos.push({ codigo: 'V3', mensaje: `El precio está en ${moneda}, no en CLP.`, salida: 'Convierte el costo a CLP con el tipo de cambio del día (o costea por Ruta B si es importación con proforma en USD).', accion: 'corregir_costeo' });
  } else if (p.iva === 'no_declarado') {
    bloqueos.push({ codigo: 'V3', mensaje: 'El respaldo no dice si el precio incluye IVA (no se supone).', salida: 'Pregunta al proveedor si el precio es neto o con IVA incluido.', accion: 'pedir_proveedor' });
  }

  // ── V2 unidad y cantidad ──
  if (p.moq != null && linea.cantidad != null && p.moq > linea.cantidad) {
    bloqueos.push({ codigo: 'V2', mensaje: `El proveedor exige un mínimo de compra de ${p.moq} y la licitación pide ${linea.cantidad}.`, salida: 'Confirma con el proveedor si vende la cantidad pedida o busca otra opción.', accion: 'pedir_proveedor' });
  }
  const medida = medidaPorEnvase(p, linea);
  if (p.cantidadCotizada != null && linea.cantidad != null && p.cantidadCotizada !== linea.cantidad && !medida) {
    alertas.push({ codigo: 'V2', nivel: p.cantidadCotizada < linea.cantidad ? 'rojo' : 'amarillo',
      mensaje: `La cotización es por ${p.cantidadCotizada} unidades y la licitación pide ${linea.cantidad}: el precio unitario puede cambiar con otra cantidad.`, accion: 'pedir_proveedor' });
  }
  const pareceEmpaque = /(caja|pack|pack\.|docena|set|kit|rollo|bolsa|display)/i.test(p.contenidoEmpaque + ' ' + p.unidadPrecio);
  const lineaPideConjunto = /\b(set|kit|juego|conjunto|surtido)\b/i.test(linea.detalle || '');
  const factorEmpaque = medida ?? factorSegunLinea(p.unidadesPorEmpaque, linea.detalle);
  if (medida && p.precio != null) {
    alertas.push({ codigo: 'V2', nivel: 'amarillo', mensaje: `Cotizado por envase de ${medida.toLocaleString('es-CL')} y las bases piden ${linea.cantidad!.toLocaleString('es-CL')} ${linea.unidad}: el precio ($${p.precio.toLocaleString('es-CL')}) se dividió por ${medida.toLocaleString('es-CL')}. Hay que comprar ${p.cantidadCotizada} enteros.`, accion: 'revisar' });
  } else if (factorEmpaque && factorEmpaque > 1 && p.precio != null) {
    alertas.push({ codigo: 'V2', nivel: 'amarillo', mensaje: `El precio del respaldo ($${p.precio.toLocaleString('es-CL')}) se dividió por ${factorEmpaque} unidades del empaque «${(p.contenidoEmpaque || p.unidadPrecio).trim()}». Confirma que la licitación pide la unidad suelta.`, accion: 'revisar' });
  }
  if (pareceEmpaque && !lineaPideConjunto && !(p.unidadesPorEmpaque && p.unidadesPorEmpaque >= 1)) {
    alertas.push({ codigo: 'V2', nivel: 'amarillo', mensaje: `El precio parece ser por "${(p.contenidoEmpaque || p.unidadPrecio).trim()}": confirma cuántas unidades trae para calcular el costo unitario.`, accion: 'pedir_proveedor' });
  }

  // ── V4 precio (regla por impacto en el margen) ──
  const norm = precioNetoUnitario({ precio: p.precio, iva: p.iva, moneda: p.moneda, factor_unidades: factorEmpaque });
  const neto = esRutaB ? netoRutaB : norm.neto;
  if (p.ivaSupuesto && !esRutaB && norm.neto != null) {
    alertas.push({ codigo: 'V3', nivel: 'info', mensaje: `Precio del link $${p.precio.toLocaleString('es-CL')}: la página no dice si incluye IVA y las tiendas publican con IVA, así que se asumió CON IVA y se le sacó → neto $${norm.neto.toLocaleString('es-CL')}.`, accion: 'revisar' });
  }
  // Cruce con lo que la tienda declara en sus datos estructurados: si la IA leyó otro precio, se avisa (descuento por transferencia, otra variante, otro producto).
  const declarados = p.preciosDeLaPagina || [];
  // Algunas tiendas (enertik, maquipan) declaran el precio NETO en sus datos y muestran el precio con IVA: d × 1,19 también cuenta como coincidencia.
  const coincide = (d: number) => [d, d * 1.19].some(v => Math.abs(v - p.precio!) <= Math.max(2, p.precio! * 0.002));
  if (p.precio != null && declarados.length && !declarados.some(coincide)) {
    const lista = declarados.slice(0, 4).map(d => `$${d.toLocaleString('es-CL')}`).join(', ');
    alertas.push({ codigo: 'V4', nivel: 'amarillo', accion: 'revisar', mensaje: declarados.length > 1
      ? `La página declara varios precios en sus datos (${lista}: suele ser una por variante) y se leyó $${p.precio.toLocaleString('es-CL')}. Confirma que ese es el de la variante que ofertamos.`
      : `La página declara ${lista} en sus datos y se leyó $${p.precio.toLocaleString('es-CL')}: suele ser el descuento por transferencia u otro medio de pago. Confirma cuál rige.` });
  }
  // Un precio AMBIGUO (¿1.022.000 o 1.022? ¿miles o decimales?) no se usa para nada: ni costo, ni diferencia, ni margen. Si entrara,
  // una mala lectura hunde el margen del proyecto entero (caso real: un proyector leído a $840 millones). Se bloquea y pide confirmarlo.
  if (p.precio != null && p.precio >= 99_999_999 && /^9+$/.test(String(Math.round(p.precio)))) {
    // Las tiendas ponen $999.999.999 cuando el producto está agotado o sin precio: no es un precio real.
    bloqueos.push({ codigo: 'LECTURA', mensaje: `La página muestra $${p.precio.toLocaleString('es-CL')}: es un precio de relleno (producto agotado o sin precio), no un valor real.`,
      salida: 'Escribe el precio correcto con «Corregir precio o IVA», o pide la cotización al proveedor.', accion: 'revisar' });
  } else if (p.precioAmbiguo) {
    bloqueos.push({ codigo: 'LECTURA', mensaje: 'El precio es ambiguo (¿el punto o la coma son de miles?): no se usa hasta confirmarlo.',
      salida: 'Compáralo con el documento original, o pide la cotización con el precio claro.', accion: 'revisar' });
  } else if (!(p.precio != null && p.precio >= 99_999_999 && /^9+$/.test(String(Math.round(p.precio))))) base.costoNetoUnitario = neto;
  if (!p.precioAmbiguo && !(p.precio != null && p.precio >= 99_999_999 && /^9+$/.test(String(Math.round(p.precio)))) && neto != null && costeadoNeto != null && costeadoNeto > 0) {
    base.diffMonto = neto - costeadoNeto; base.diffPct = r1((base.diffMonto / costeadoNeto) * 100);
    base.direccion = Math.abs(base.diffPct) < 0.5 ? 'IGUAL' : base.diffMonto > 0 ? 'MAS_CARO' : 'MAS_BARATO';
    base.margen = margenConAsociados(margenProyecto(e.lineasProyecto, { [linea.id]: neto }), e.costosAsociadosNeto || 0);
    if (base.direccion === 'MAS_CARO') {
      const m = base.margen;
      const detalle = m.margenBase != null && m.margenFinal != null ? ` Margen del proyecto: ${m.margenBase}% → ${m.margenFinal}% (${m.caidaPuntos != null ? `−${m.caidaPuntos}` : '?'} pts).` : '';
      if (m.r1 || m.r2) {
        bloqueos.push({ codigo: 'V4', mensaje: `Alza importante: el respaldo cuesta ${base.diffPct}% más que lo costeado (+$${Math.round(base.diffMonto).toLocaleString('es-CL')} por unidad).${detalle} ${m.r2 ? 'Queda bajo el 20% (regla dura).' : 'Cae 2 puntos o más (R1).'}`,
          salida: 'Actualiza el costo, pide otra cotización o busca otro proveedor; con el precio de venta vigente la oferta pierde demasiado margen.', accion: 'corregir_costeo' });
      } else {
        alertas.push({ codigo: 'V4', nivel: 'amarillo', mensaje: `El respaldo cuesta ${base.diffPct}% más que lo costeado (+$${Math.round(base.diffMonto).toLocaleString('es-CL')} por unidad), sin comprometer el margen.${detalle}`, accion: 'corregir_costeo' });
      }
    } else if (base.direccion === 'MAS_BARATO') {
      alertas.push({ codigo: 'V4', nivel: 'info', mensaje: `El respaldo cuesta ${Math.abs(base.diffPct)}% menos que lo costeado: quizá se sobrecosteó.`, accion: 'corregir_costeo' });
    }
  }
  if (p.correccion) alertas.push({ codigo: 'LECTURA', nivel: 'amarillo', mensaje: p.correccion, accion: 'revisar' });
  if (p.preciosMultiples.length) alertas.push({ codigo: 'V5', nivel: 'amarillo', mensaje: `El documento muestra otros precios para este producto (${p.preciosMultiples.slice(0, 3).join(' · ')}): confirma cuál rige.`, accion: 'revisar' });

  // ── V5 costos ocultos (los que el documento cobra aparte) ──
  for (const c of p.costosAdicionales) {
    alertas.push({ codigo: 'V5', nivel: 'amarillo', mensaje: `Costo aparte en el documento: ${c.detalle || 'cargo adicional'}${c.texto ? ` (${c.texto})` : ''}. Suma al costo real de compra.`, accion: 'corregir_costeo' });
  }
  if (/no incluye (flete|despacho)|despacho no incluido|flete aparte/i.test(p.despacho)) alertas.push({ codigo: 'V5', nivel: 'amarillo', mensaje: `Despacho: "${p.despacho}". Verifica que el flete esté en el costeo.`, accion: 'corregir_costeo' });

  // ── V6 stock (informativo, nunca bloquea) ──
  if (/sin\s+stock|agotad/i.test(p.stock)) alertas.push({ codigo: 'V6', nivel: 'rojo', mensaje: `Stock: "${p.stock}". VALIDAR STOCK CON EL PROVEEDOR (no bloquea).`, accion: 'pedir_proveedor' });

  // ── V7 vigencia (informativo) ──
  const emision = fechaISO(e.documento?.fecha_emision), vigTexto = e.documento?.vigencia || '';
  if (e.documento?.tipo === 'link_web') {
    alertas.push({ codigo: 'V7', nivel: 'info', mensaje: `Es un link: su precio vale a la fecha de la captura${e.capturadoAt ? ` (${e.capturadoAt.slice(0, 16).replace('T', ' ')})` : ''}. Pide la cotización formal para congelarlo.`, accion: 'pedir_proveedor' });
  } else if (emision) {
    const dias = diasDelTexto(vigTexto), fin = fechaISO(vigTexto) || (dias != null ? sumarDias(emision, dias) : null);
    if (fin && fin < e.hoyISO) alertas.push({ codigo: 'V7', nivel: 'rojo', mensaje: `La cotización venció el ${fin} (emitida el ${emision}): REVALIDAR PRECIO.`, accion: 'pedir_proveedor' });
    else if (!fin) {
      const meses = mesesEntre(emision, e.hoyISO);
      if (meses != null && meses > PARAMS.vigenciaSinDeclararMeses) alertas.push({ codigo: 'V7', nivel: 'amarillo', mensaje: `Cotización de hace ${Math.round(meses)} meses y sin vigencia declarada: REVALIDAR PRECIO.`, accion: 'pedir_proveedor' });
    }
  } else {
    alertas.push({ codigo: 'V7', nivel: 'info', mensaje: 'El documento no trae fecha de emisión: no se puede medir la vigencia.', accion: 'revisar' });
  }

  // ── V11 datos del proveedor (solo alerta) ──
  if (base.faltantesProveedor.length) alertas.push({ codigo: 'V11', nivel: 'info', mensaje: `Faltan datos del proveedor para crearlo en OBUMA: ${base.faltantesProveedor.join(', ')}.`, accion: 'pedir_proveedor' });

  // ── Origen del dato y veredicto ──
  base.origenDato = e.documento?.formalidad === 'informal' ? 'RESPALDO_INFORMAL' : 'RESPALDO_FORMAL';
  base.requiereHabilitacion = base.origenDato === 'RESPALDO_INFORMAL';
  if (e.documento?.legibilidad === 'parcial') alertas.push({ codigo: 'LECTURA', nivel: 'amarillo', mensaje: `Documento leído parcialmente${e.documento.no_legible_detalle ? `: ${e.documento.no_legible_detalle}` : ''}.`, accion: 'revisar' });

  if (bloqueos.length) base.veredicto = 'NO_VERIFICADO';
  else if (base.requiereHabilitacion) base.veredicto = 'REQUIERE_HABILITACION';
  else if (alertas.some(a => a.nivel !== 'info')) base.veredicto = 'VERIFICADO_CON_ALERTAS';
  else base.veredicto = 'VERIFICADO';
  return base;
}

/** Regla del dueño (29-dic-2026): con cotización y ficha que cumple las bases se puede aprobar; marca, margen, mínimo de compra y ahorro solo avisan.
 *  Sigue frenando lo que deja a la opción sin cotización útil: sin un precio en pesos que se pueda usar, o la cotización es de OTRO producto. */
export function soloAvisar(v: ResultadoVerificacion): ResultadoVerificacion {
  const frena = (b: Bloqueo) => v.costoNetoUnitario == null || ['SIN_RESPALDO', 'V3', 'LECTURA'].includes(b.codigo) || (b.codigo === 'V1' && b.accion !== 'pedir_proveedor');
  const avisos = v.bloqueos.filter(b => !frena(b));
  if (!avisos.length) return v;
  const bloqueos = v.bloqueos.filter(frena);
  return {
    ...v, bloqueos, alertas: [...avisos.map((b): Alerta => ({ codigo: b.codigo, nivel: 'rojo', mensaje: b.mensaje, accion: b.accion })), ...v.alertas],
    veredicto: bloqueos.length ? 'NO_VERIFICADO' : v.requiereHabilitacion ? 'REQUIERE_HABILITACION' : 'VERIFICADO_CON_ALERTAS',
  };
}

// ── Identidad ficha ↔ opción (Prompt 4 v2.0 Parte III ②) ────────────────────────────────────────────
// ¿La ficha que se sube a una opción es del MISMO producto? Compara marca, modelo y SKU sin distinguir mayúsculas, tildes ni
// separadores ("LS-150" = "LS150"). Un modelo contenido en el otro ("EOS Rebel T7" ⊂ "Canon EOS Rebel T7 Kit") cuenta como el mismo.
export type CoincidenciaProducto = 'coincide' | 'distinto' | 'sin_dato';
const idNorm = (v: string | null | undefined) => (v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
const mismoOContiene = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a)));
/** Mismo código aunque uno venga con una palabra delante («SKU 85278», «Cód. 216679», «Easy 1211443» = «1211443»): palabra completa, nunca un trozo del número. */
const mismoCodigo = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const na = idNorm(a), nb = idNorm(b);
  const trae = (texto: string | null | undefined, codigo: string) => codigo.length >= 4 && /\d/.test(codigo) && (texto || '').split(/[\s:°º]+/).some(t => idNorm(t) === codigo);
  return !!na && !!nb && (na === nb || trae(a, nb) || trae(b, na));
};
/** ¿El producto de una cotización nueva es el de una opción del MISMO proveedor? Sin modelo solo queda la marca: ahí dos códigos distintos son dos
 *  productos (2422-194-LE26: una pileta entró como «respaldo nuevo» de la vee Hoffens del ítem y le puso su precio). */
export function mismoProductoDelProveedor(prod: { marca?: string | null; modelo?: string | null; sku?: string | null }, o: { marca?: string | null; modelo?: string | null; sku?: string | null }): boolean {
  const igual = (a?: string | null, b?: string | null) => (a || '').toLowerCase() === (b || '').toLowerCase();
  return (!!prod.modelo && !!o.modelo && igual(prod.modelo, o.modelo)) || (!!prod.sku && !!o.sku && igual(prod.sku, o.sku))
    || (!prod.modelo && !o.modelo && igual(prod.marca, o.marca) && !(prod.sku && o.sku && !mismoCodigo(prod.sku, o.sku)));
}

export function coincidenciaIdentidad(
  opcion: { marca?: string | null; modelo?: string | null; sku?: string | null },
  ficha: { marca?: string | null; modelo?: string | null; sku?: string | null },
): CoincidenciaProducto {
  // La marca que lee el Lector a veces trae acotaciones («Council Tool (escrito 'Coucil Tool' en el documento)»): se comparan sin lo que va entre paréntesis.
  const marcaNorm = (v: string | null | undefined) => idNorm((v || '').replace(/\([^)]*\)/g, ''));
  // Un «modelo» que solo repite la marca («ERGO ERGO») no es un modelo: es un dato que falta.
  const modeloNorm = (modelo: string | null | undefined, marca: string) => { const m = idNorm(modelo); return m === marca ? '' : m; };
  const oMarca = marcaNorm(opcion.marca), oModelo = modeloNorm(opcion.modelo, oMarca), oSku = idNorm(opcion.sku);
  const fMarca = marcaNorm(ficha.marca), fModelo = modeloNorm(ficha.modelo, fMarca), fSku = idNorm(ficha.sku);
  if (!oMarca && !oModelo && !oSku) return 'sin_dato';
  if (!fMarca && !fModelo && !fSku) return 'sin_dato';
  // Mismo código del proveedor (≥5 caracteres) y sin modelos que choquen: es el mismo producto aunque la marca esté mal escrita en uno de los dos («Coucil Tool»).
  if (oSku.length >= 5 && oSku === fSku && !(oModelo && fModelo && !mismoOContiene(oModelo, fModelo))) return 'coincide';
  if (oMarca && fMarca && !mismoOContiene(oMarca, fMarca)) return 'distinto';
  // El mismo código leído en un documento como «modelo» y en otro como «SKU» (ficha en texto vs foto de la etiqueta): es el mismo producto si la marca no choca.
  // Va ANTES de comparar modelos: una foto puede leer «FPS 50+» como modelo y dejar el código real (DS-F50-1L) en el SKU.
  const cruce = [oModelo, oSku].filter(x => x.length >= 4).some(x => [fModelo, fSku].includes(x));
  if (cruce || mismoCodigo(opcion.sku, ficha.sku)) return 'coincide';
  if (oModelo && fModelo) return mismoOContiene(oModelo, fModelo) ? 'coincide' : 'distinto';
  if (oSku && fSku) return oSku === fSku ? 'coincide' : 'distinto';
  return 'sin_dato';
}

/** Misma marca (o una sin dato) y modelos que difieren en UN solo carácter (p. ej. WM-2802V / WM-2802W): casi seguro es el mismo producto con un error de tipeo en uno de los documentos. */
export function modelosParecidos(a: { marca?: string | null; modelo?: string | null }, b: { marca?: string | null; modelo?: string | null }): boolean {
  const ma = idNorm(a.modelo), mb = idNorm(b.modelo);
  if (!ma || !mb || ma === mb || Math.min(ma.length, mb.length) < 5 || Math.abs(ma.length - mb.length) > 1) return false;
  const mA = idNorm(a.marca), mB = idNorm(b.marca);
  if (mA && mB && !mismoOContiene(mA, mB)) return false;
  // distancia de edición ≤ 1
  let i = 0, j = 0, dif = 0;
  while (i < ma.length && j < mb.length) {
    if (ma[i] === mb[j]) { i++; j++; continue; }
    if (++dif > 1) return false;
    if (ma.length === mb.length) { i++; j++; } else if (ma.length > mb.length) i++; else j++;
  }
  return dif + (ma.length - i) + (mb.length - j) <= 1;
}

/** Un link del costeo que apunta a un ARCHIVO (la ficha en PDF o una imagen), no a la página de un producto. Al traerlo se suma como ficha
 *  de la opción de esa misma tienda; antes nacía una opción fantasma «Producto sin identificar» (1434-38-LE26, RAC Chile). */
export const esLinkDeArchivo = (url: string): boolean => /\.(pdf|png|jpe?g|webp)(\?|#|$)/i.test(url);

const RE_FICHA = /ficha|datasheet|data sheet|especificaci|manual|brochure|cat[aá]logo|hoja t[eé]cnica|technical/i;
// 11-dic-2026 (3017-105-LE26): Easy y Sodimac enlazan en TODAS sus páginas un «protocolo-ingreso-mascotas», el código de ética y una «guía como calcular m2».
const RE_NO_FICHA = /pol[ií]tica|t[eé]rminos|condiciones|devoluci|garant[ií]a|privacidad|reclamos|cambios|despacho|bases|boleta|factura|protocolo|c[oó]digo[-_ ]?(?:digital|de[-_ ]?[eé]tica|[eé]tica)|como[-_ ]calcular/i;
const ultimoTramo = (href: string) => { try { return decodeURIComponent(href).split('/').pop() || ''; } catch { return href.split('/').pop() || ''; } };
/** ¿Este enlace de una página de producto es una ficha técnica descargable? WordPress enlaza el PDF como «/?attachment_id=4112» (redirige al archivo):
 *  sin reconocerlo, «Buscar ficha en la página del link» decía que la página no ofrecía ninguna (RAC Chile). */
export function esEnlaceDeFicha(href: string, texto: string): boolean {
  const esPdf = /\.pdf(\?|#|$)/i.test(href);
  const pareceFicha = RE_FICHA.test(texto) || RE_FICHA.test(ultimoTramo(href));
  if (!(esPdf || pareceFicha) || RE_NO_FICHA.test(texto) || RE_NO_FICHA.test(ultimoTramo(href))) return false;
  return esPdf || /\.(pdf|docx?)/i.test(href) || /download|descarg|file|archivo|media|uploads|assets|attachment_id=\d+/i.test(href);
}

/** Una ficha que no imprime el modelo (solo la marca y un código interno, como «Cód. 216679») se rechazaba como «de otro producto» aunque el archivo
 *  se llame «FT-HY1200RV…» y venga del enlace de esa misma página. Solo vale cuando la ficha NO trae modelo propio. */
export function fichaCitaElModeloEnElNombre(nombreArchivo: string, opcion: { modelo?: string | null; sku?: string | null }, ficha: { modelo?: string | null }): boolean {
  if (idNorm(ficha.modelo)) return false;
  const n = idNorm(nombreArchivo);
  return [opcion.modelo, opcion.sku].map(idNorm).some(x => x.length >= 4 && n.includes(x));
}

/** A dónde va una ficha subida sin elegir destino (17-dic-2026). Primero por marca/modelo contra las opciones; si no calza ninguna, por la línea que corresponde
 *  al producto (`filaSugerida`: undefined = todavía no se preguntó, null = no se supo). Ante la duda no se asigna: la persona elige. */
export type DestinoFicha = { opcionIds: number[] } | { filaId: string } | { buscarLinea: true } | { motivo: string; filaId?: string };
export function destinoDeFicha(
  productos: Array<{ marca?: string | null; modelo?: string | null; sku?: string | null }>,
  opciones: Array<{ id: number; filaId: string; marca?: string | null; modelo?: string | null; sku?: string | null }>,
  filaSugerida?: string | null,
): DestinoFicha {
  let calzan = opciones.filter(o => productos.some(p => coincidenciaIdentidad(o, p) === 'coincide'));
  // Misma marca y medida en varios ítems («Vinilit 40mm Gris» en la abrazadera y en la copla): decide el código, si apunta a uno solo.
  const porCodigo = calzan.filter(o => productos.some(p => mismoCodigo(o.sku, p.sku)));
  if (new Set(porCodigo.map(o => o.filaId)).size === 1) calzan = porCodigo;
  if (calzan.length) {
    return new Set(calzan.map(o => o.filaId)).size === 1 ? { opcionIds: calzan.map(o => o.id) }
      : { motivo: 'El modelo calza con opciones de varios ítems.' };
  }
  if (productos.length !== 1) return { motivo: 'El documento trae varios modelos.' };
  if (filaSugerida === undefined) return { buscarLinea: true };
  if (filaSugerida === null) return { motivo: 'No se supo a qué ítem corresponde.' };
  const deLaLinea = opciones.filter(o => o.filaId === filaSugerida);
  if (!deLaLinea.length) return { filaId: filaSugerida };
  if (deLaLinea.length === 1 && coincidenciaIdentidad(deLaLinea[0], productos[0]) !== 'distinto') return { opcionIds: [deLaLinea[0].id] };
  return { motivo: deLaLinea.length === 1 ? 'La opción de su ítem es de otra marca o modelo.' : 'Su ítem tiene varias opciones y ninguna dice esa marca y modelo.', filaId: filaSugerida };
}

/** La cotización que trae el producto de la ficha entre las que todavía no tienen ítem. null = ninguna, o más de una (no se adivina). */
export function cotizacionDeFicha<T extends { marca?: string | null; modelo?: string | null; sku?: string | null }>(
  productos: Array<{ marca?: string | null; modelo?: string | null; sku?: string | null }>, sinItem: T[],
): T | null {
  const calzan = sinItem.filter(c => productos.some(p => coincidenciaIdentidad(c, p) === 'coincide'));
  return calzan.length === 1 ? calzan[0] : null;
}

/** Lo que la bases piden que HAGAMOS (despacho, instalación, puesta en marcha, capacitación): ninguna ficha de producto lo demuestra. */
export function esCompromisoDelOferente(texto: string): boolean {
  return /^\s*(?:incluye|incluyen|incluir|con|debe incluir)\b[^.]{0,60}\b(despacho|flete|transporte|instalaci[oó]n|puesta en marcha|capacitaci[oó]n|entrega)/i.test(texto);
}

const palabrasDe = (t: string) => new Set((t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 3));
/** ¿Alguna de las preguntas ya cubre este requisito? (comparten al menos dos palabras de 3+ letras o cifras: «alimentación», «220», «50»). */
export function preguntaCubreRequisito(preguntas: string[], requisito: string): boolean {
  const r = palabrasDe(requisito);
  return preguntas.some(q => [...palabrasDe(q)].filter(w => r.has(w)).length >= 2);
}
/** Pregunta al proveedor sobre un requisito que la ficha no resolvió. */
export const preguntaDeRequisito = (texto: string): string => `¿Nos confirman por escrito que cumple: ${texto.replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '').slice(0, 220)}?`;

// ── Re-análisis de un documento: ¿qué producto de la lectura nueva es el que ya estaba en una opción? ──
const nombreNorm = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/(\d)[.,](\d{3})(?!\d)/g, '$1$2').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');
/** Devuelve el idx del producto NUEVO que corresponde al VIEJO (mismo nombre, o mismo modelo/SKU con la misma marca), o null si no hay equivalente. */
export function emparejarProductoReleido(viejo: Pick<ProductoNormalizado, 'nombre' | 'marca' | 'modelo' | 'sku'> & { precio?: number | null }, nuevos: Array<Pick<ProductoNormalizado, 'idx' | 'nombre' | 'marca' | 'modelo' | 'sku'> & { precio?: number | null }>): number | null {
  const n = nombreNorm(viejo.nombre);
  if (n) { const igual = nuevos.find(x => nombreNorm(x.nombre) === n); if (igual) return igual.idx; }
  if (viejo.modelo || viejo.sku) {
    const cand = nuevos.filter(x => coincidenciaIdentidad(viejo, x) === 'coincide');
    if (cand.length === 1) return cand[0].idx;
  }
  // Es el mismo documento: además del nombre reescrito basta con el mismo código («RG-20», no una medida), una palabra en común y el mismo precio.
  const deNombre = (x: MarcaYModelo) => `${x.marca || ''} ${x.modelo || ''}`;
  const codigos = (x: MarcaYModelo) => sinTildes(deNombre(x)).match(/\b[a-z]+-?\d{2,}[a-z0-9]*\b/g) as string[] | null || [];
  // Los números del nombre no pueden contradecirse: «36.000 BTUH» no es «24.000 BTUH» aunque compartan marca, modelo y precio.
  const numeros = (x: { nombre: string }) => nombreNorm(x.nombre).split(' ').filter(w => /\d/.test(w));
  const sinContradiccion = (x: { nombre: string }) => { const [c, l] = [numeros(viejo), numeros(x)].sort((p, q) => p.length - q.length); return c.every(w => l.includes(w)); };
  const comparten = (x: MarcaYModelo) => viejo.precio != null && codigos(viejo).some(c => codigos(x).includes(c))
    && palabrasDeNombre(deNombre(viejo)).some(w => /^[a-z]{4,}$/.test(w) && palabrasDeNombre(deNombre(x)).includes(w));
  const reescrito = nuevos.filter(x => sinContradiccion(x) && (mismoProductoReescrito(viejo, x) || mismoProductoReescrito(x, viejo) || comparten(x)) && (viejo.precio == null || x.precio == null || viejo.precio === x.precio));
  if (reescrito.length === 1) return reescrito[0].idx;
  // La lectura nueva a veces reescribe nombre y marca («Council Tool» → «Coucil Tool (sic…)») o corta el código («FFSHOSS38 FSS» → «FFSHOSS3»):
  // el mismo código del proveedor (igual o uno dentro del otro) con el mismo precio es el mismo producto.
  const sku = idNorm(viejo.sku);
  if (sku.length >= 5) {
    const cand = nuevos.filter(x => { const s = idNorm(x.sku); return s.length >= 5 && mismoOContiene(sku, s) && (viejo.precio == null || x.precio == null || viejo.precio === x.precio); });
    if (cand.length === 1) return cand[0].idx;
  }
  return null;
}
