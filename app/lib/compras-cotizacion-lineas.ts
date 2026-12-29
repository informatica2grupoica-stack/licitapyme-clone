// app/lib/compras-cotizacion-lineas.ts
// LECTURA ROBUSTA DE COTIZACIONES — piezas PURAS (sin BD ni IA) para que se puedan probar con cotizaciones reales.
//
// Caso real (negocio 142, 07-oct-2026, 6 cotizaciones de formatos distintos): la lectura confiaba en lo que la IA devolvía sin
// comprobarlo contra el documento y fallaba de cuatro maneras:
//   · tomó a NUESTRA empresa como proveedor (la fila "Empresa:" de una cotización es el cliente);
//   · aplicó el descuento dos veces (el total impreso ya venía con el 10 % descontado);
//   · devolvió el precio de una línea como $109 ("121.000,85" leído como 121,00085);
//   · si no encontraba proveedor, la cotización se descartaba entera.
// Regla de este módulo: lo que lee la IA se VERIFICA contra el texto del documento y contra su propia aritmética
// (cantidad × unitario = total de línea; suma de líneas = neto del documento). Lo que no cuadra no se da por bueno.

import { conflictosMedibles, medidasEnComun, puntajeLineaProducto } from '@/app/lib/compras-cotizacion-emparejar';

export interface LineaCotizacion {
  descripcion: string;
  cantidad: number | null;
  /** Unidad de medida tal como la imprime el documento (MT, KG, BOLS, UND, ROLL…): el precio de la línea es POR esa unidad. */
  unidad?: string | null;
  /** Precio unitario FINAL (con el descuento de la línea ya aplicado), en la base del documento (neto o con IVA, tal como lo imprime). */
  precioUnitario: number | null;
  /** Descuento de la línea tal como lo imprime (solo informativo: el precioUnitario ya lo trae aplicado). */
  descuentoPct: number | null;
  total: number | null;
  /** Solo en una cotización que mezcla monedas: la línea está en dólares y falta que una persona diga si se pasa a pesos (compras-cotizacion-dolares-core.ts). */
  moneda?: 'USD';
  /** Montos en dólares de esa línea; leída de la tabla, su precioUnitario y su total van en null para que nadie los tome por pesos. */
  precioUsd?: number | null; totalUsd?: number | null;
}

/** "121.000,85" → 121000.85 · "2,551,206" → 2551206 · "$ 329.990" → 329990 · "1.80" → 1.8. null si no es un número. */
export function numeroDeTexto(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  // «1'765.538» (apóstrofo de miles) y «4.990.-» (cierre chileno) son el mismo número que sin esos signos.
  let s = String(raw ?? '').replace(/['’](?=\d{3})/g, '.').replace(/[^\d.,-]/g, '').replace(/[.,-]+$/, '');
  if (!s || !/\d/.test(s)) return null;
  const neg = s.startsWith('-'); s = s.replace(/-/g, '');
  const tienePunto = s.includes('.'), tieneComa = s.includes(',');
  if (tienePunto && tieneComa) {
    // El último separador es el decimal ("121.000,85" CL · "1,234.50" US).
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (tieneComa) {
    // "2,551,206" (miles con coma) vs "134,5" (decimal con coma).
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (tienePunto) {
    // "329.990" (miles) vs "1.80" (decimal): 3 dígitos tras el último punto y grupos de 3 = miles.
    s = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s;
  }
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

const UNIDADES = ['MT', 'MTS', 'MTR', 'ML', 'M2', 'M3', 'KG', 'KGS', 'LT', 'LTS', 'UND', 'UNID', 'UN', 'U', 'BOLS', 'BOLSA', 'BOL', 'ROLL', 'ROLLO', 'PLS', 'PL', 'PLANCHA', 'CJ', 'CAJA', 'SACO', 'SET', 'PAR', 'GL', 'GLN', 'PZA', 'PZ', 'TAMB', 'TARRO', 'BDJ', 'PQT', 'PAQ'];
/** «MT.» → «MT». Solo si parece una unidad (corta, letras); el resto se descarta. */
export function limpiarUnidad(raw: unknown): string | null {
  const u = String(raw ?? '').trim().replace(/[.\s]+$/g, '').toUpperCase();
  return u && u.length <= 10 && /^[A-ZÁÉÍÓÚÑ0-9./]+$/.test(u) ? u : null;
}
/** Respaldo sin IA: la unidad (UMED) pegada a la cantidad de la línea en el texto («140.00 MT.», «100.00 BOLS»). */
export function unidadDeLineaEnTexto(texto: string, cantidad: number | null, total: number | null): string | null {
  if (cantidad == null || !(cantidad > 0)) return null;
  const reUnidad = new RegExp('(\\d[\\d.,]*)\\s*\\|?\\s*(' + UNIDADES.join('|') + ')\\.?(?=[\\s|]|$)', 'gi');
  const lineas = String(texto || '').split(/\r?\n/);
  // Primero las líneas que traen el total de ESTA línea (dos líneas pueden tener la misma cantidad: 100 BOLS y 100 UND); si ninguna, por cantidad.
  const conTotal = total != null && total > 0 ? lineas.filter(l => numeroApareceEnTexto(total, l)) : [];
  for (const l of conTotal.length ? conTotal : lineas.filter(x => numeroApareceEnTexto(cantidad, x))) {
    // la unidad va justo después de la cantidad ("140.00 MT."); la de otro número de la línea ("0.8065 KG.") no cuenta
    for (const m of l.matchAll(reUnidad)) if (numeroDeTexto(m[1]) === cantidad) return m[2].toUpperCase();
  }
  return null;
}

/** Todos los números que aparecen en el texto (normalizados), para comprobar que un valor "leído" existe de verdad. */
export function numerosDelTexto(texto: string): number[] {
  const out: number[] = [];
  for (const m of String(texto || '').matchAll(/\d[\d.,]*\d|\d/g)) {
    const n = numeroDeTexto(m[0]);
    if (n != null) out.push(n);
    // 25-nov (727202-72-LP26, Emesa 51636): una celda angosta parte el número en dos filas («1.750.00» y abajo «0» = 1.750.000).
    // Un último grupo de SOLO 2 dígitos tras puntos de miles es un número cortado: se aceptan sus 10 cierres posibles
    // (el control compara con tolerancia, así que lo que importa es que exista el candidato).
    if (/^\d{1,3}(?:\.\d{3})+\.\d{2}$/.test(m[0])) {
      for (let d = 0; d <= 9; d++) { const c = numeroDeTexto(m[0] + d); if (c != null) out.push(c); }
    }
  }
  return out;
}

/** 26-nov (727202-72-LP26, GGH 232.462): el PDF digital imprime «115 .966 CLP» con un espacio antes del punto de miles y la IA no
 *  lo leyó como número (la sierra sable Makita quedó sin precio). Se junta solo un grupo de 1-3 dígitos + espacio + «.ddd» que no
 *  sigue a otro dígito, punto o coma («5 .500» sí; «1.234 .567» y «12,5 .300» no). */
export function juntarMilesConEspacio(texto: string): string {
  return String(texto || '').replace(/(?<![\d.,])(\d{1,3})[ \t  ]+(\.\d{3})(?!\d)/g, '$1$2');
}

/** Montos que el PDF parte con espacios después del signo («$15.1 18», «$ 1 765 538»): todas las formas de juntar sus pedazos.
 *  Solo sirven para COMPROBAR un precio ya leído; el texto del documento no se modifica. */
function montosPartidos(texto: string): number[] {
  const out: number[] = [];
  for (const m of String(texto || '').matchAll(/\$[ \t\u00a0\u202f]*(\d[\d.,'’]*(?:[ \t\u00a0\u202f]+[.,]?\d[\d.,'’]*){1,3})/g)) {
    let junto = '';
    for (const pedazo of m[1].split(/\s+/)) {
      junto += pedazo;
      const n = numeroDeTexto(junto);
      if (n != null) out.push(n);
    }
  }
  return out;
}

/** ¿El número aparece en el documento (con tolerancia de redondeo de ±1 peso o ±0,5 %)? */
export function numeroApareceEnTexto(n: number | null | undefined, texto: string): boolean {
  if (n == null || !Number.isFinite(n) || n <= 0) return false;
  const tol = Math.max(1, Math.abs(n) * 0.005);
  return numerosDelTexto(String(texto || '').replace(/['’](?=\d{3})/g, '.')).some(x => Math.abs(x - n) <= tol) || montosPartidos(texto).some(x => Math.abs(x - n) <= tol);
}

const cerca = (a: number, b: number, pct = 0.02) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * pct);
const CERO_IMPRESO = /\$\s*0(?![\d.,]*\d)/;

export interface LineasNormalizadas {
  lineas: LineaCotizacion[];
  /** Suma de los totales de línea. */
  suma: number | null;
  /** true = la suma cuadra con el neto del documento (o con su total con IVA); false = no cuadra; null = no hay neto con qué comparar. */
  cuadra: boolean | null;
  /** 'neto' = las líneas suman el neto; 'bruto' = suman el TOTAL CON IVA (los precios de línea ya incluyen IVA); null = no se pudo saber. */
  base: 'neto' | 'bruto' | null;
  /** Qué más trae el total impreso además de las líneas: 'descuento' = el descuento global se aplica DESPUÉS (las líneas son de lista); 'flete' = el flete está dentro del total. null = solo las líneas. */
  ajuste: AjusteTotal;
  avisos: string[];
}
export type AjusteTotal = 'descuento' | 'flete' | 'descuento+flete' | null;

/**
 * Deja las líneas que leyó la IA en un estado confiable:
 *  · cantidad y total deben aparecer en el documento; si no, se descartan (la IA los habría inventado o mal leído);
 *  · el precio unitario FINAL sale de total ÷ cantidad cuando ambos existen (es lo que de verdad se paga por unidad,
 *    descuento incluido); si falta uno, se usa el unitario leído solo si aparece en el documento;
 *  · se comprueba que la suma de líneas cuadre con el neto/subtotal del documento.
 */
/**
 * Las líneas son NETAS cuando el documento imprime su suma, el 19 % de esa suma y el total con IVA. Manda sobre cualquier frase del pie
 * (VENTUS, 759-30-LE26: «Precios: Valores incluyen IVA» bajo «Subtotal 2.952.157 · IVA 560.910 · Total 3.513.067»; se dividía otra vez por 1,19).
 */
export function netoProbadoPorTotales(suma: number, textoDoc: string): boolean {
  const impreso = (v: number) => [-1, 0, 1].some(d => numeroApareceEnTexto(Math.round(v) + d, textoDoc));
  return suma > 0 && impreso(suma) && impreso(suma * 0.19) && impreso(suma * 1.19);
}

export function normalizarLineas(entrada: unknown, textoDoc: string, netoDocumento: number | null, extra?: { descuentoPct?: number | null; fleteMonto?: number | null; descuentoMonto?: number | null }): LineasNormalizadas {
  const avisos: string[] = [];
  const bruto = Array.isArray(entrada) ? entrada : [];
  const lineas: LineaCotizacion[] = [];
  for (const x of bruto) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const descripcion = String(o.descripcion ?? '').replace(/\s+/g, ' ').trim();
    if (!descripcion) continue;
    let cantidad = numeroDeTexto(o.cantidad);
    let total = numeroDeTexto(o.total);
    let unit = numeroDeTexto(o.precioUnitario);
    const desc = numeroDeTexto(o.descuentoPct);
    let unidad = limpiarUnidad(o.unidad) ?? unidadDeLineaEnTexto(textoDoc, cantidad, numeroDeTexto(o.total));
    if (cantidad != null && !(cantidad > 0)) cantidad = null;
    // "$0" impreso (despacho gratis, VENTUS EC-1214) es un total real: descartarlo dejaba la suma sin verificar y botaba el descuento.
    if (total === 0 && CERO_IMPRESO.test(textoDoc)) { lineas.push({ descripcion, cantidad, unidad, precioUnitario: 0, descuentoPct: null, total: 0 }); continue; }
    if (total != null && !numeroApareceEnTexto(total, textoDoc)) { avisos.push(`El total de «${descripcion.slice(0, 40)}» (${total}) no aparece en el documento: se ignoró.`); total = null; }
    if (unit != null && !numeroApareceEnTexto(unit, textoDoc)) {
      // Con descuento, el unitario final puede no estar impreso (solo "P. c/Desc"): se recalcula abajo desde el total.
      if (!(total != null && cantidad)) { avisos.push(`El precio de «${descripcion.slice(0, 40)}» (${unit}) no aparece en el documento: se ignoró.`); unit = null; }
    }
    // Sin cantidad, un unitario MAYOR que el total de su línea es el precio de lista (Garoen #145704: unitario 54.628.200, total 47.600.000).
    if (total != null && (cantidad || (total > 0 && unit != null && unit > total * 1.001))) {
      const calc = Math.round((total / (cantidad || 1)) * 100) / 100;
      if (unit != null && !cerca(unit, calc, 0.015) && !(desc && cerca(unit * (1 - desc / 100), calc, 0.015))) {
        avisos.push(`«${descripcion.slice(0, 40)}»: precio × cantidad no cuadra con el total; se usó total ÷ cantidad.`);
      }
      unit = calc;                       // el precio final real por unidad
    } else if (unit != null && cantidad && total == null) {
      const d = desc && desc > 0 && desc < 100 ? desc : 0;
      total = Math.round(unit * (1 - d / 100) * cantidad);
      if (d) unit = Math.round(unit * (1 - d / 100) * 100) / 100;
    }
    // Precio por set/pack/caja: NO se convierte solo (regla del dueño, 1-dic-2026): se pregunta en la pantalla («¿Armar el set?», compras-sets-core.ts).
    lineas.push({ descripcion, cantidad, unidad, precioUnitario: unit, descuentoPct: desc && desc > 0 && desc < 100 ? desc : null, total });
  }
  const conTotal = lineas.filter(l => l.total != null);
  const suma = conTotal.length ? conTotal.reduce((a, l) => a + (l.total as number), 0) : null;
  let cuadra: boolean | null = null;
  let base: 'neto' | 'bruto' | null = null;
  let ajuste: AjusteTotal = null;
  if (suma != null && conTotal.length === lineas.length && netoProbadoPorTotales(suma, textoDoc)) {
    cuadra = true; base = 'neto';
  } else if (suma != null && netoDocumento != null && netoDocumento > 0 && conTotal.length === lineas.length) {
    // El neto impreso puede traer, además de las líneas, un descuento global y/o un flete: se prueban esas combinaciones (la simple primero).
    // El descuento puede venir solo como monto («Descuento 1  96.899», CALVAC): se pasa a % para probarlo contra el neto.
    const m = extra?.descuentoMonto != null && extra.descuentoMonto > 0 && extra.descuentoMonto < suma ? Math.round((extra.descuentoMonto / suma) * 10000) / 100 : null;
    const d = extra?.descuentoPct != null && extra.descuentoPct > 0 && extra.descuentoPct < 100 ? extra.descuentoPct : m;
    const f = extra?.fleteMonto != null && extra.fleteMonto > 0 ? extra.fleteMonto : null;
    const candidatos: Array<{ v: number; ajuste: AjusteTotal }> = [{ v: suma, ajuste: null }];
    if (d != null) candidatos.push({ v: suma * (1 - d / 100), ajuste: 'descuento' });
    if (f != null) candidatos.push({ v: suma + f, ajuste: 'flete' });
    if (d != null && f != null) candidatos.push({ v: suma * (1 - d / 100) + f, ajuste: 'descuento+flete' }, { v: (suma + f) * (1 - d / 100), ajuste: 'descuento+flete' });
    const nota = (a: AjusteTotal) => a ? ` (con ${a === 'descuento' ? 'el descuento' : a === 'flete' ? 'el flete' : 'el descuento y el flete'} del documento)` : '';
    const neto = candidatos.find(c => cerca(c.v, netoDocumento, 0.01));
    const bruto = neto ? undefined : candidatos.find(c => cerca(c.v, netoDocumento * 1.19, 0.01));
    if (neto) { cuadra = true; base = 'neto'; ajuste = neto.ajuste; if (ajuste) avisos.push(`Las líneas cuadran con el neto del documento${nota(ajuste)}.`); }
    else if (bruto) { cuadra = true; base = 'bruto'; ajuste = bruto.ajuste; avisos.push(`Los precios de las líneas ya incluyen IVA (suman el total con IVA del documento${nota(ajuste)}).`); }
    else { cuadra = false; avisos.push(`La suma de las líneas (${Math.round(suma)}) no cuadra con el neto del documento (${Math.round(netoDocumento)}): revisa la lectura.`); }
  }
  return { lineas, suma, cuadra, base, ajuste, avisos };
}

/** Tabla de líneas verificadas, para anteponer al texto del documento que lee la homologación. */
export function tablaDeLineas(lineas: LineaCotizacion[]): string {
  if (!lineas.length) return '';
  const f = (n: number | null) => (n == null ? '—' : String(Math.round(n * 100) / 100));
  return 'LÍNEAS DEL DOCUMENTO (leídas y verificadas; el precio unitario ya trae el descuento de la línea):\n'
    + lineas.map((l, i) => `${i + 1}. ${l.descripcion} | cantidad ${f(l.cantidad)}${l.unidad ? ' ' + l.unidad : ''} | ${l.moneda === 'USD' ? `precio unitario US$ ${l.precioUnitario?.toFixed(4) ?? '—'} | total US$ ${l.total?.toFixed(2) ?? '—'}` : `precio unitario ${f(l.precioUnitario)} | total ${f(l.total)}`}`).join('\n')
    + '\n\n';
}

// ─── Descuento GLOBAL (sobre el subtotal): ¿falta aplicarlo a los precios de línea o ya viene adentro? ─────────────────────────
// Caso real (VENTUS EC-1214, negocio 1333, 21-oct-2026): "Subtotal neto $13.149.250 · Descuento (7%) -$920.448 · Total neto $12.228.802".
// El 7 % se perdió: la línea "Despacho RM $0" dejó la suma sin verificar y, ante la duda, se botaba el descuento → el hervidor quedó a
// $52.597 (lista) en vez de $48.915 y el Auditor avisó una pérdida que no existía. Ahora se decide con PRUEBA, no por omisión.

/** "Descuento 7%", "Descuento (7%)", "Dcto. 7,5 %", "Desc: 10%" → el número. Solo con etiqueta explícita. */
export function descuentoPctDelTexto(texto: string): number | null {
  const m = String(texto || '').match(/(?:descuento|dscto|dcto|desc)\.?\s*[:\-(]?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i);
  if (!m) return null;
  const pct = Number(m[1].replace(',', '.'));
  return Number.isFinite(pct) && pct > 0 && pct < 100 ? pct : null;
}

/** Descuento como MONTO ("Descuento: -$920.448", "Descuento (7%): | -$920.448"). No toma el porcentaje ni un "0". */
export function descuentoMontoDelTexto(texto: string): number | null {
  // «Descuento 1 | 96.899», «Desc. 1  528.556»: el 1 es el número de la casilla, no el monto.
  const limpio = String(texto || '').replace(/\b(?:descuento|dscto|dcto|desc)\b\.?[ \t]*[1-5](?=[ \t]*\|?[ \t]*\$?[ \t]*\d[\d.,]{2,})/gi, 'descuento ');
  // El monto va en el mismo renglón: «después de 15% de descuento ⏎ 230 LTS» (VENTUS) daba un descuento de $230.
  const m = limpio.match(/(?:descuento|dscto|dcto)\.?(?:[ \t]*\([^)]*\))?[ \t]*[:|]?[ \t]*\|?[ \t]*-?[ \t]*\$?[ \t]*(\d[\d.,]{2,})(?![\d.,]*\s*(?:%|lts?\b|litros\b))/i);
  const n = m ? numeroDeTexto(m[1]) : null;
  return n != null && n > 0 ? n : null;
}

/** % de un descuento impreso como monto: con 2 decimales si así vuelve a dar el peso; si no, con 8 (con 2, $7.028.200 quedaba $2.449 corto; migration-226). */
export function pctDeMonto(monto: number, lista: number): number {
  const corto = Math.round((monto / lista) * 10000) / 100;
  return Math.abs(lista * corto / 100 - monto) <= 1 ? corto : Math.round((monto / lista) * 1e10) / 1e8;
}

/**
 * El descuento global que de verdad falta aplicar a los precios de línea (en %), o null si ya viene adentro o no se puede confirmar.
 *  · descuento por línea ("% Desc." / "P. c/Desc.") → ya está en el total de la línea: null (caso 30464, 10 % dos veces);
 *  · monto fijo → se pasa a % solo si el documento lo confirma (subtotal − descuento = neto impreso);
 *  · se aplica si el documento PRUEBA que va después de las líneas: las líneas cuadran restándolo, o imprime el monto descontado y el neto
 *    que resulta (prueba que no depende de qué cifra tomó la IA como "neto");
 *  · si las líneas ya suman el neto impreso, el descuento ya viene adentro: null.
 */
export function descuentoGlobalPorAplicar(
  norm: LineasNormalizadas, pct: number | null, monto: number | null, netoDoc: number | null, textoDoc: string,
): { pct: number | null; aviso: string | null } {
  // Con descuento por línea el global suele ser el mismo repetido (caso 30464), SALVO que los totales prueben que va además, después de
  // las líneas (QA 13-nov, Q03: 10 % y 5 % por línea + «descuento comercial adicional 3 %»; se perdía el 3 %).
  const probadoDespues = norm.ajuste === 'descuento' || norm.ajuste === 'descuento+flete';
  if (norm.lineas.some(l => l.descuentoPct != null) && !probadoDespues) return { pct: null, aviso: null };
  const suma = norm.suma;
  if (pct == null && monto && suma && monto < suma
      && ((netoDoc != null && cerca(suma - monto, netoDoc, 0.005)) || numeroApareceEnTexto(suma - monto, textoDoc))) {
    pct = pctDeMonto(monto, suma);
  }
  if (pct == null || !(pct > 0 && pct < 100)) return { pct: null, aviso: null };
  if (suma == null) return { pct, aviso: null };
  const neto = suma * (1 - pct / 100);
  const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
  const aplicado = { pct, aviso: `Descuento ${Math.round(pct * 100) / 100} % del documento aplicado sobre ${fmt(suma)}: neto ${fmt(netoDoc != null && cerca(neto, netoDoc, 0.01) ? netoDoc : neto)}.` };
  if (norm.ajuste === 'descuento' || norm.ajuste === 'descuento+flete') return aplicado;
  if (netoDoc != null && cerca(neto, netoDoc, 0.01)) return aplicado;
  if (numeroApareceEnTexto(suma - neto, textoDoc) && numeroApareceEnTexto(neto, textoDoc)) return aplicado;
  if (netoDoc != null && cerca(suma, netoDoc, 0.01)) return { pct: null, aviso: null };   // las líneas ya suman el neto: viene adentro
  if (netoDoc == null) return { pct, aviso: `Descuento ${pct} % aplicado; el documento no muestra un neto para confirmarlo.` };
  return { pct: null, aviso: `El documento trae un descuento de ${pct} % pero no cuadra con sus totales: no se aplicó, revísalo.` };
}

// ─── Proveedor: nunca nuestra propia empresa ────────────────────────────────────────────────────────────────────
export interface EmpresasPropias { nombres: string[]; ruts: string[] }

const normNombre = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\b(spa|s\.?a\.?|ltda|limitada|e\.?i\.?r\.?l\.?|sociedad|anonima|de|la|el|y|cia|compania)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const normRutTxt = (s: string) => String(s || '').replace(/[^0-9kK]/g, '').toUpperCase();

export function esEmpresaPropia(nombre: string | null | undefined, rut: string | null | undefined, propias: EmpresasPropias): boolean {
  if (rut && propias.ruts.map(normRutTxt).includes(normRutTxt(rut))) return true;
  const n = normNombre(nombre || '');
  if (n.length < 4) return false;
  return propias.nombres.map(normNombre).some(p => p.length >= 4 && (p === n || n.includes(p) || p.includes(n)));
}

const RE_RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b/;
const RUIDO_ENCABEZADO = /^n\s?[°º]|cotizaci[oó]n|oferta|presupuesto|factura|folio|n[°ºo]\s*\d|fecha|se[ñn]or|cliente|empresa:|r\.?u\.?t|direcci[oó]n|tel[eé]fono|e-?mail|www\.|giro|comuna|ciudad/i;

/**
 * Respaldo SIN IA para encontrar quién EMITE la cotización cuando la IA no lo dio o dio una empresa nuestra:
 *  1) "Razón social: X" con su RUT en datos de facturación (cotizaciones en imagen con membrete como logo);
 *  2) el nombre en mayúsculas de las primeras líneas, seguido (hasta 3 líneas después) de un RUT;
 *  3) «Empresa: X» con su RUT al lado (Hoffens, 622), si no es una empresa nuestra: ahí a veces va el cliente.
 * Nunca devuelve una empresa propia.
 */
export function proveedorDesdeTexto(texto: string, propias: EmpresasPropias): { nombre: string; rut: string | null } | null {
  const lineas = String(texto || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  // 1) Razón social explícita.
  for (let i = 0; i < lineas.length; i++) {
    const m = lineas[i].match(/raz[oó]n\s+social\s*[:|]\s*(.+)$/i);
    if (m) {
      const nombre = m[1].replace(/[|‖].*$/, '').trim();
      const rut = (lineas.slice(i, i + 3).join(' ').match(/\bRUT\s*[:|]?\s*(\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK])\b/i) || [])[1] || null;
      if (nombre.length >= 4 && !esEmpresaPropia(nombre, rut, propias)) return { nombre, rut };
    }
  }
  // 2) Membrete: línea en mayúsculas cerca del comienzo con un RUT en las 3 líneas siguientes.
  for (let i = 0; i < Math.min(lineas.length, 14); i++) {
    const l = lineas[i].replace(/[|‖].*$/, '').trim();
    if (l.length < 4 || l.length > 70 || RUIDO_ENCABEZADO.test(l) || !/[A-ZÁÉÍÓÚÑ]{3}/.test(l) || l !== l.toUpperCase()) continue;
    const contexto = lineas.slice(i, i + 4).join(' ');
    const rut = (contexto.match(RE_RUT) || [])[0] || null;
    if (!rut) continue;
    if (!esEmpresaPropia(l, rut, propias)) return { nombre: l, rut };
  }
  // 3) «Empresa: X … RUT: Y».
  for (let i = 0; i < Math.min(lineas.length, 14); i++) {
    const nombre = (lineas[i].match(/^empresa\s*:\s*([^|‖]+?)\s*(?:[|‖]|\br\.?u\.?t\b|$)/i) || [])[1];
    const rut = (lineas.slice(i, i + 3).join(' ').match(RE_RUT) || [])[0];
    if (nombre && nombre.length >= 3 && rut && !esEmpresaPropia(nombre, rut, propias)) return { nombre, rut };
  }
  return null;
}

/**
 * Último respaldo SIN IA para el emisor: cuando el único nombre del documento es el CLIENTE (nuestra empresa) y el proveedor solo
 * aparece en el correo de quien creó el presupuesto (caso 759-30-LE26, #514/#519: «neyxis…@imegaventus.cl» y ningún membrete).
 * Se compara el dominio de cada correo (sin propios ni correo gratuito) con el nombre de los proveedores YA registrados, sin espacios:
 * «imegaventus» = «IMEGA VENTUS SPA». Solo si calza con UN proveedor; ante la duda devuelve null (queda «por completar»).
 */
export function proveedorDesdeCorreo(texto: string, propias: EmpresasPropias, catalogo: Array<{ nombre: string; rut: string | null }>): { nombre: string; rut: string | null } | null {
  const sinRazon = (n: string) => normNombre(n).replace(/[^a-z0-9]/g, '');
  const gratis = new Set(['gmail', 'hotmail', 'outlook', 'yahoo', 'live', 'icloud', 'googlemail']);
  const propiasSin = propias.nombres.map(sinRazon).filter(n => n.length >= 4);
  const dominios = new Set<string>();
  for (const m of String(texto || '').matchAll(/[\w.+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)*)\.[a-z]{2,}/gi)) {
    const d = m[1].split('.').pop()!.toLowerCase();
    if (d.length < 5 || gratis.has(d) || propiasSin.some(p => p.includes(d) || d.includes(p))) continue;
    dominios.add(d);
  }
  const calzan = new Map<string, { nombre: string; rut: string | null }>();
  for (const d of dominios) for (const p of catalogo) { const n = sinRazon(p.nombre); if (n.length >= 5 && n === d) calzan.set(n, p); }
  return calzan.size === 1 ? [...calzan.values()][0] : null;
}

// ─── Adicionales: la cantidad y el precio salen de la LÍNEA del documento, no de lo que "recuerda" la IA ─────────────────────────
// Caso real (Impulzo 399, 3 sets): la IA devolvió el micrófono y los cables como adicionales del set pero con cantidad 1 en vez de
// la de la línea (3); al dividir por los 3 sets quedó 0,33 por set y el precio del set se subvaloró un 14 %.

/** Lee de vuelta la tabla «LÍNEAS DEL DOCUMENTO» que antepone el extractor al texto de la cotización. */
export function lineasDesdeTabla(texto: string): LineaCotizacion[] {
  const out: LineaCotizacion[] = [];
  const bloque = String(texto || '').split(/\n\s*\n/)[0] || '';
  if (!/^LÍNEAS DEL DOCUMENTO/i.test(bloque.trim())) return out;
  for (const l of bloque.split('\n')) {
    const m = l.match(/^\s*\d+\.\s*(.+?)\s*\|\s*cantidad\s+([\d.,—-]+)(?:\s+([^|\s]{1,12}))?\s*\|\s*precio unitario\s+(US\$ )?([\d.,—-]+)\s*\|\s*total\s+(?:US\$ )?([\d.,—-]+)\s*$/i);
    if (!m) continue;
    const precio = numeroDeTexto(m[5]), total = numeroDeTexto(m[6]);
    out.push({ descripcion: m[1].trim(), cantidad: numeroDeTexto(m[2]), unidad: m[3] || null, descuentoPct: null,
      ...(m[4] ? { precioUnitario: null, total: null, moneda: 'USD' as const, precioUsd: precio, totalUsd: total } : { precioUnitario: precio, total }) });
  }
  return out;
}

const tokens = (s: string) => new Set(normNombre(s).split(' ').filter(t => t.length >= 3));
function parecido(a: string, b: string): number {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const t of A) if (B.has(t)) n++;
  return n / Math.min(A.size, B.size);
}

/** Palabras en común sobre el total de palabras de ambos textos: desempata entre líneas que contienen todo el concepto. */
function jaccard(a: string, b: string): number {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const t of A) if (B.has(t)) n++;
  return n / (A.size + B.size - n);
}

/**
 * Corrige los adicionales que devolvió la IA con las líneas verificadas: si el concepto calza (≥ 60 % de palabras) con una línea del
 * documento, la cantidad de la línea y su precio unitario mandan sobre lo que dijo la IA.
 * @returns los mismos adicionales (crudos, con `cantidadLinea` y `precioUnitario`) y cuántos se corrigieron.
 */
export function corregirAdicionalesConLineas(raw: unknown, lineas: LineaCotizacion[]): { adicionales: unknown; corregidos: number } {
  if (!Array.isArray(raw) || !lineas.length) return { adicionales: raw, corregidos: 0 };
  let corregidos = 0, descartados = 0;
  const out = raw.map((a: any) => {
    if (!a || typeof a !== 'object' || typeof a.concepto !== 'string') return a;
    let mejor: LineaCotizacion | null = null, mejorP = 0, mejorJ = 0;
    // Empate de puntaje (16-nov, Cila #310): «Filtro HEPA aspirador de polvo» calzaba 100 % con la línea del ASPIRADOR (que dice «incluye 1 filtro
    // HEPA») y con la línea exacta del filtro; ganaba la primera y el filtro quedaba al precio del aspirador ($151.261 en vez de $10.084).
    // En un empate manda la línea más específica: la que tiene menos palabras de más (Jaccard).
    for (const l of lineas) {
      const p = parecido(a.concepto, l.descripcion), j = jaccard(a.concepto, l.descripcion);
      if (p > mejorP + 1e-9 || (Math.abs(p - mejorP) <= 1e-9 && p > 0 && j > mejorJ)) { mejorP = p; mejorJ = j; mejor = l; }
    }
    if (!mejor || mejorP < 0.6 || mejor.cantidad == null || mejor.precioUnitario == null) return a;
    // «INCLUYE: Set reducciones + Mordaza + Adaptador de bridas»: son parte de esa línea, no líneas con precio propio. Tomarles el precio de la línea que
    // los menciona los multiplicaba (Vorwerk: una soldadora de $5,3 M quedó en $17,8 M). Se descartan.
    // Solo si el concepto está en la parte DESPUÉS del «incluye» y no en la cabeza de la línea (el «aspirador» es la cabeza de su línea y sí tiene precio).
    const iInc = sinTildes(mejor.descripcion).search(/\bincluy/);
    if (iInc > 0) {
      const cab = mejor.descripcion.slice(0, iInc), cola = mejor.descripcion.slice(iInc);
      if (parecido(a.concepto, cola) >= 0.6 && parecido(a.concepto, cab) < 0.6) { descartados++; return null; }
    }
    const cambia = Number(a.cantidadLinea ?? a.cantidad) !== mejor.cantidad || Math.abs(Number(a.precioUnitario) - mejor.precioUnitario) > 1;
    if (cambia) corregidos++;
    return { ...a, cantidadLinea: mejor.cantidad, cantidad: undefined, precioUnitario: mejor.precioUnitario };
  });
  return { adicionales: descartados ? out.filter(x => x != null) : out, corregidos };
}

/** Líneas del documento que no calzan con ningún producto asignado ni adicional (por palabras en común): se avisan, no se pierden en silencio. */
export function lineasSinAsignar(lineas: LineaCotizacion[], asignados: string[]): LineaCotizacion[] {
  if (!lineas.length) return [];
  // Sin precio no hay nada que perder («ACCESORIOS», resto de una celda «INSTALACIÓN ACCESORIOS» partida en dos renglones).
  // Un nombre parecido NO tapa la línea si la medida es otra (la de 20 mm no queda «asignada» por la tubería de 63 mm: parecido() ignora los números cortos).
  return lineas.filter(l => (l.total ?? l.precioUnitario ?? 0) !== 0 && !asignados.some(a => parecido(l.descripcion, a) >= 0.5 && !conflictosMedibles(a, l.descripcion).some(c => c.grave || c.superior || c.clase === 'modelo')));
}

// ─── Unidad de venta ≠ unidad del producto: línea por METRO/KILO, producto por ROLLO/CAJA ────────────────────────────────────────
// Caso real (2736-44-LE26, negocio 1525, MCT cot. 621206, 10-nov-2026): "FOLIO INCOLORO 2 MTS X 0.20MM … 140 MT. a $2.000" es $2.000 el
// METRO; el producto pedido es «Rollo nylon … 68mts». El sistema guardó $2.000 por rollo (el costeo decía $142.849: «98,6 % más barata»).
// Igual con «CLAVOS VOLCANITA … KG a $3.300» vs «caja de 25 kilos» ($82.500 la caja, salía $3.300). La IA dice la conversión y este código
// la VERIFICA: el factor tiene que estar escrito en la descripción del producto y el precio de la línea en el documento; la multiplicación la hace el código.

export interface ConversionUnidadIA { unidadLinea?: unknown; precioLinea?: unknown; cantidadPorUnidad?: unknown }

/** Medidas en que se vende «por metro / por kilo…»: solo con ellas se acepta convertir (no se multiplica por cualquier número). */
const RE_MEDIDA = /^(?:m|mt|mts|mtr|mtrs|metro|metros|ml|kg|kgs|kilo|kilos|kilogramo|kilogramos|lt|lts|litro|litros|m2|mt2|mts2|m3)\.?$/i;

/**
 * Precio por UNIDAD DEL PRODUCTO (rollo, caja…) a partir del precio por metro/kilo de la línea. null = no se pudo comprobar (no se convierte).
 * Condiciones: la línea se cobra en una medida (MT, KG, LT…); el factor N (>1) aparece como número en la descripción del producto;
 * el precio de línea aparece en el documento.
 */
export function precioPorUnidadDeProducto(conv: ConversionUnidadIA | null | undefined, descProducto: string, textoDoc: string): { precioLinea: number; factor: number; unidadLinea: string; precio: number } | null {
  if (!conv || typeof conv !== 'object') return null;
  const unidad = String(conv.unidadLinea ?? '').trim();
  const precioLinea = numeroDeTexto(conv.precioLinea);
  const factor = numeroDeTexto(conv.cantidadPorUnidad);
  if (!RE_MEDIDA.test(unidad) || precioLinea == null || !(precioLinea > 0) || factor == null || !(factor > 1)) return null;
  if (!numeroApareceEnTexto(factor, descProducto)) return null;
  if (!numeroApareceEnTexto(precioLinea, textoDoc) && !numeroApareceEnTexto(precioLinea * 1.19, textoDoc) && !numeroApareceEnTexto(precioLinea / 1.19, textoDoc)) return null;
  return { precioLinea, factor, unidadLinea: unidad.toUpperCase(), precio: Math.round(precioLinea * factor * 100) / 100 };
}

/**
 * ¿La línea se cobra de verdad POR la medida (metro, kilo, litro) para poder multiplicar por N? Sí, si su unidad impresa es esa medida, o si su
 * cantidad es un múltiplo exacto de N (300 m = 3 rollos de 100 m). No, si la medida es solo un ATRIBUTO del producto: «Basurero de 1.100 litros»
 * (10 unidades), «Transpaleta 2.500 kg» (1 unidad), «Termo 20 LT» (250 unidades) salían × 1.100, × 2.500 y × 20 (banco de cotizaciones reales).
 */
export function conversionCoherenteConLinea(l: LineaCotizacion, factor: number): boolean {
  if (l.unidad && RE_MEDIDA.test(String(l.unidad).trim())) return true;
  const q = l.cantidad != null ? Number(l.cantidad) : NaN;
  if (!(factor > 1) || !Number.isFinite(q) || q < factor) return false;
  const k = q / factor;
  return Math.abs(k - Math.round(k)) < 0.02;
}

const FAMILIA_MEDIDA = (u: string): string | null => {
  const s = u.toLowerCase().replace(/\.$/, '');
  if (/^(m|mt|mts|mtr|mtrs|metro|metros|ml)$/.test(s)) return 'm';
  if (/^(kg|kgs|kilo|kilos|kilogramo|kilogramos)$/.test(s)) return 'kg';
  if (/^(lt|lts|litro|litros)$/.test(s)) return 'l';
  return null;
};

/**
 * Respaldo SIN IA (la IA no siempre devuelve «conversionUnidad»): la línea del documento donde está el precio dice UNA sola medida
 * (KG., MT.…) y la descripción del producto trae UN solo «N <esa medida>» (caja de 25 kilos). Si hay dudas (dos medidas en la línea,
 * dos números en el producto: «68mts … abre a 4 mts») no convierte: ahí manda lo que diga la IA.
 */
/** Palabras que dicen que el producto se compra en un envase de N metros/kilos. */
const RE_ENVASE = /\b(?:rollos?|cajas?|sacos?|bolsas?|bobinas?|tiras?|planchas?|paquetes?|unidad(?:es)? de|r\/\d+)/i;

export function conversionDesdeTexto(precioLinea: number | null | undefined, descProducto: string, textoDoc: string): ConversionUnidadIA | null {
  if (precioLinea == null || !(precioLinea > 0)) return null;
  // «Rollo 100 metros»: la palabra completa también cuenta como medida de la línea.
  const reMedidaLinea = /(?:^|[\s|(])(mts?|mtr|metros?|kgs?|lts?|ml)\.?(?=[\s|)]|$)/gi;
  const lineaDoc = String(textoDoc || '').split(/\r?\n/).find(l => numeroApareceEnTexto(precioLinea, l) && new RegExp(reMedidaLinea.source, 'i').test(l));
  if (!lineaDoc) return null;
  const medidasLinea = new Set([...lineaDoc.matchAll(reMedidaLinea)].map(m => FAMILIA_MEDIDA(m[1])).filter(Boolean));
  if (medidasLinea.size !== 1) return null;
  const fam = [...medidasLinea][0] as string;
  const cands = [...String(descProducto || '').matchAll(/(\d+(?:[.,]\d+)?)\s*(mts?|mtr|metros?|kgs?|kilos?|kilogramos?|lts?|litros?)\b/gi)]
    .filter(m => FAMILIA_MEDIDA(m[2]) === fam).map(m => numeroDeTexto(m[1])).filter((n): n is number => n != null && n > 1);
  // «unidad de 100m», «(50 m)», «R/100»: el producto se vende por rollo/caja… de N metros. Una «m» suelta o «R/N» solo vale si el producto dice que
  // es un envase (rollo, caja, bolsa, tira, «unidad de»…): «Pozómetro de 100 m con carrete» es un largo del aparato, no un rollo de 100 m.
  if (!cands.length && fam === 'm' && (RE_ENVASE.test(String(descProducto || '')) || RE_ENVASE.test(lineaDoc))) {
    for (const m of String(descProducto || '').matchAll(/(\d+(?:[.,]\d+)?)\s*m(?![a-z0-9²³])|\br\/(\d+)/gi)) { const n = numeroDeTexto(m[1] ?? m[2]); if (n != null && n > 1) cands.push(n); }
  }
  if (new Set(cands).size !== 1) return null;
  return { unidadLinea: fam === 'm' ? 'MT' : fam === 'kg' ? 'KG' : 'LT', precioLinea, cantidadPorUnidad: cands[0] };
}

/**
 * CANTIDAD EXACTA: la línea cotiza justo (cantidad del producto × N), con N los metros del rollo o tira que dice el producto (240 m = 40 tiras de 6 m;
 * 300 = 3 rollos de 100 m). Ahí el precio de la línea es por metro aunque no diga la unidad, y vale lo mismo «precio × N» que «total ÷ cantidad».
 * Casos reales (727202-72-LP26): Dicran 45003 (sin unidad) y Hoffens «MANGUERA 1/2" (ROLLO 100 m.)» 300 × $228. Si no calza justo, null (lo decide una persona).
 */
export function conversionPorCantidadExacta(precioLinea: number | null | undefined, producto: { descripcion: string; cantidad?: number | string | null }, lineas: LineaCotizacion[]): ConversionUnidadIA | null {
  const cantidad = Number(producto.cantidad);
  const desc = String(producto.descripcion || '');
  if (precioLinea == null || !(precioLinea > 0) || !(cantidad > 0) || !RE_ENVASE.test(desc)) return null;
  const largos = new Set([...desc.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:mts?|mtrs?|metros?|m)(?![a-z0-9²³])|\br\s*\/\s*(\d+)/gi)].map(m => numeroDeTexto(m[1] ?? m[2])).filter((n): n is number => n != null && n > 1));
  for (const n of largos) {
    if (lineas.some(l => l.precioUnitario != null && Math.abs(l.precioUnitario - precioLinea) <= Math.min(1.5, precioLinea * 0.005) && l.cantidad != null && Math.abs(l.cantidad - cantidad * n) < 0.01))
      return { unidadLinea: 'MT', precioLinea, cantidadPorUnidad: n };
  }
  return null;
}

/**
 * Por cuánto hay que multiplicar el precio impreso de una línea para compararlo con el del producto (CLP neto):
 * el tipo de cambio si el documento está en otra moneda, y ÷ 1,19 si se guardó sin IVA. Sin esto, una cotización en USD o con IVA incluido
 * daba todas sus líneas como «no quedó en ningún producto» aunque sí estuvieran (Vorwerk en USD, Makita con IVA; 727202-72-LP26).
 */
export function factoresPrecioDeCotizacion(c: { moneda?: string | null; tipoCambioUsado?: number | null; notas?: string | null }): number[] {
  const tc = c.moneda && c.moneda !== 'CLP' && c.tipoCambioUsado && c.tipoCambioUsado > 0 ? Number(c.tipoCambioUsado) : 1;
  const conIva = /se guardaron en neto \(÷ 1,19\)/.test(String(c.notas || ''));
  return [...new Set([tc, ...(conIva ? [tc / 1.19] : [])])];
}

export interface CoberturaLinea { productoId: number; como: 'nombre' | 'precio' | 'conversion'; nota: string | null; /** Unidades de medida por unidad del producto (metros por rollo), solo en 'conversion'. */ factor?: number }

/**
 * ¿Qué producto ya cubre esta línea del documento? Tres pruebas, de más a menos fuerte:
 *  · mismo precio unitario que el precio base del producto (la línea ES ese producto aunque el nombre difiera: «PINO IMPREGNADO ROJO 2 X 2» = «Madera pino IPV 2x2»);
 *  · el precio base del producto es el precio de la línea × N, con N escrito en la descripción del producto (metro × 68 = rollo; kilo × 25 = caja);
 *  · nombre parecido (≥ 50 % de palabras).
 * Sirve para no ofrecer como «línea sin asignar» algo que ya está en el precio de un producto (2736-44: el folio por metro se ofrecía de nuevo
 * y se sumaba como adicional encima del rollo; el clavo volcanita aparecía como sin asignar con $82.500 ya cargados).
 */
export function productoQueCubreLaLinea(l: LineaCotizacion, productos: Array<{ id: number; descripcion: string; precioBase: number | null }>, opts?: { factoresPrecio?: number[] }): CoberturaLinea | null {
  const pu0 = l.precioUnitario;
  const f = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
  // El precio de la línea está en la base del documento (otra moneda, con IVA); el del producto, en CLP neto: se prueban las conversiones que el llamador conoce.
  const variantes = pu0 != null && pu0 > 0 ? [...new Set([1, ...(opts?.factoresPrecio ?? [])])].map(k => ({ k, pu: pu0 * k })) : [];
  for (const { k, pu } of variantes) {
    // Con varios productos al mismo precio unitario (clavo 3" y 4" a $1.490) se elige el de nombre más parecido.
    const mismos = productos.filter(p => p.precioBase != null && p.precioBase > 0 && Math.abs(p.precioBase - pu) <= (k === 1 ? 1 : Math.max(2, pu * 0.0005)));
    const nums = (s: string) => new Set(String(s).match(/\d+/g) ?? []);
    const puntaje = (d: string) => parecido(l.descripcion, d) + [...nums(l.descripcion)].filter(n => nums(d).has(n)).length;   // los números (3" vs 4") desempatan
    if (mismos.length) return { productoId: [...mismos].sort((a, b) => puntaje(b.descripcion) - puntaje(a.descripcion))[0].id, como: 'precio', nota: null };
  }
  for (const { pu } of variantes.slice(0, 1)) {
    for (const p of productos) {
      if (p.precioBase == null || !(p.precioBase > pu)) continue;
      const r = p.precioBase / pu;
      const n = Math.round(r);
      // Cociente casi exacto (0,1 %): 1,991 no es «× 2» (el precio de una batería con IVA contra el esmeril sin IVA parecía una conversión por rollo).
      if (n >= 2 && Math.abs(r - n) / n < 0.001 && numeroApareceEnTexto(n, p.descripcion)) return { productoId: p.id, como: 'conversion', factor: n, nota: `${f(pu)} el ${l.unidad ?? 'metro/kilo'} × ${n} ${l.unidad ?? ''} que trae cada unidad del producto = ${f(p.precioBase)} por unidad del producto` };
    }
  }
  // Por nombre. Las palabras de menos de 3 letras («63», «mm») no cuentan en parecido(): una línea de 20 mm se daba por cubierta por la tubería de 63 mm.
  // Por eso una medida física distinta (mm, pulgadas, V, HP…) descarta al producto, y compartir 2 o más medidas rescata un nombre que se parece poco.
  let mejor: { id: number; p: number } | null = null;
  for (const p of productos) {
    const s = parecido(l.descripcion, p.descripcion);
    // Medida física distinta O modelo distinto («AD21P» no es el «PQ128C»): esa línea no cubre a este producto.
    const choques = conflictosMedibles(p.descripcion, l.descripcion).filter(c => c.grave || c.superior || c.clase === 'modelo').length;
    if (choques > 0) continue;
    const ok = s >= 0.5 || (s >= 0.2 && medidasEnComun(p.descripcion, l.descripcion) >= 2);
    if (ok && (!mejor || s > mejor.p)) mejor = { id: p.id, p: s };
  }
  return mejor ? { productoId: mejor.id, como: 'nombre', nota: null } : null;
}

/**
 * ¿La asignación que ya tiene un producto sigue respaldada por el documento? Hay una línea cuyo precio es el del producto (igual, con IVA, en
 * otra moneda o × metros del rollo) y esa línea no choca con él en medida ni en modelo. Sirve para no borrar una asignación buena solo porque la IA
 * se saltó esa línea en una lectura nueva (Pedrollo 4SR12M-9, 363): se borra lo que el documento ya no sostiene, no lo que la IA no repitió.
 * Además del precio, el NOMBRE tiene que parecerse algo (puntaje ≥ 0,3: Pedrollo abreviada 0,39; HST 300 vs Connect160 0,23): el precio de la Connect160 asignado a tres
 * HST 300 (1356) coincidía con una línea y no había choque medible, y se quedaba para siempre. (Ambas son de electrofusión: si es equivalente lo decide la IA al releer, no el precio.)
 */
export function asignacionRespaldadaPorDocumento(descProducto: string, precioBase: number | null, lineas: LineaCotizacion[], opts?: { factoresPrecio?: number[] }): boolean {
  if (precioBase == null || !(precioBase > 0)) return false;
  return lineas.some(l => {
    const c = productoQueCubreLaLinea(l, [{ id: 0, descripcion: descProducto, precioBase }], opts);
    return !!c && c.como !== 'nombre' && !conflictosMedibles(descProducto, l.descripcion).some(x => x.grave || x.superior || x.clase === 'modelo')
      && puntajeLineaProducto(l, { id: 0, descripcion: descProducto }).puntaje >= 0.3;
  });
}

/**
 * Líneas que SE PARECEN a un producto por nombre pero cuyo precio NO es el que quedó en ese producto: el producto ya tomó el precio de OTRA línea.
 * Son opciones del proveedor que no se usaron (Improtek cotizó 3 modelos de detector de fugas; el producto genérico tomó uno y los HIKMicro AD21P a
 * $949.900 quedaban «cubiertos» por el nombre sin que nadie los viera). Hay que avisarlas, no taparlas. Quien llama descarta las que ya son un adicional.
 */
export function lineasAlternativas(lineas: LineaCotizacion[], productos: Array<{ id: number; descripcion: string; precioBase: number | null }>, opts?: { factoresPrecio?: number[] }): LineaCotizacion[] {
  const cob = lineas.map(l => ({ l, c: productoQueCubreLaLinea(l, productos, opts) }));
  // Con dos productos al mismo precio (Easy Weld 180 y «soldar HDPE», ambos a $1.500.000 de la misma línea) la línea «elige» uno solo: se mira producto por producto.
  const conPrecioDeLinea = new Set(productos.filter(p => lineas.some(l => { const c = productoQueCubreLaLinea(l, [p], opts); return !!c && c.como !== 'nombre'; })).map(p => p.id));
  return cob.filter(x => x.c && x.c.como === 'nombre' && conPrecioDeLinea.has(x.c.productoId)).map(x => x.l);
}

// ─── ¿La línea cotizada es de verdad el producto pedido? Talla y tipo de chasis (1110) ────────────────────────────────────────────
// Caso real (1110): "Silla de ruedas activa chasis plegable talla 42" quedó cubierta por "Silla de Ruedas Activa 43 cm Chasis Rígido":
// otra talla y otro chasis, y el sistema la dio por buena. La IA decide por significado; esto es el freno determinista para lo medible.

/** La línea del documento que más se parece al producto (por palabras en común, ≥ 50 %), o null. */
export function lineaDelProducto(descProducto: string, lineas: LineaCotizacion[]): LineaCotizacion | null {
  let mejor: LineaCotizacion | null = null, mejorP = 0;
  for (const l of lineas) { const p = parecido(descProducto, l.descripcion); if (p > mejorP) { mejorP = p; mejor = l; } }
  return mejor && mejorP >= 0.5 ? mejor : null;
}

const sinTildes = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const RE_TALLA = /\btalla\s*(?:n[°º.]?\s*)?(\d{2,3})\b/g;

/** Diferencias medibles entre lo pedido y lo cotizado: talla y chasis (plegable / rígido / fijo). Vacío = no se detectó ninguna. */
export function desajustesProductoLinea(descProducto: string, descLinea: string): string[] {
  const p = sinTildes(descProducto), l = sinTildes(descLinea);
  const out: string[] = [];
  const tallaP = [...p.matchAll(RE_TALLA)][0]?.[1];
  const tallasL = [...l.matchAll(RE_TALLA)].map(m => m[1]);
  // La talla pedida debe aparecer como número suelto en la línea ("3 un 43 cm y 1 un 45cm" cubre 43 y 45); rangos "42 a 54" no cuentan.
  const numerosL = new Set([...l.replace(/\b\d+\s*a\s*\d+\b/g, ' ').matchAll(/(?<![\d.,])\d{2,3}(?![\d.,]\d)/g)].map(m => m[0]));
  if (tallaP && tallasL.length && !numerosL.has(tallaP)) out.push(`talla ${tallaP} pedida, la cotización dice talla ${[...new Set(tallasL)].join('/')}`);
  const chP = /\bchasis\s+(plegable|rigido|fijo)\b/.exec(p)?.[1];
  const chL = [...l.matchAll(/\bchasis\s+(plegable|rigido|fijo)\b/g)].map(m => m[1]);
  if (chP && chL.length && !chL.includes(chP)) out.push(`chasis ${chP} pedido, la cotización dice chasis ${chL[0]}`);
  return out;
}

/**
 * Quita de los adicionales los componentes que ya van DENTRO de la línea del propio producto.
 * Caso real (1110): la línea "Catre clínico eléctrico + Colchón CIC Med Home 8cm + Batería de Emergencia" (4 × $618.000) la IA la partió en
 * catre + 2 adicionales; cada adicional calzó con esa misma línea y tomó su precio ($618.000) → el catre salía a $1.854.000 (3 veces).
 * Un componente nombrado en el título de la línea del producto no tiene precio aparte: está en el precio de la línea.
 */
export function sinComponentesDeLaLineaPropia(raw: unknown, lineaProducto: LineaCotizacion | null): unknown {
  if (!Array.isArray(raw) || !lineaProducto) return raw;
  return raw.filter((a: any) => !(a && typeof a.concepto === 'string' && parecido(a.concepto, lineaProducto.descripcion) >= 0.6));
}
