// Lista de productos en TANDAS por línea (15-dic-2026, 1002584-15-LR26: 21 líneas, 208 productos).
// El grupo «productos» se pedía en UNA llamada y con ~200 productos la respuesta llena el tope de salida
// (48.000 tokens, finish=length): el JSON sale cortado, se repara y se pierden las últimas líneas SIN
// aviso útil (quedaron 78 y 155 de 208). Con muchas líneas se piden varias llamadas, cada una con un
// tramo de líneas, y se juntan. Puro y sin IA: se prueba aparte.

export const LINEAS_POR_TANDA = 7;
/** Tope de llamadas en paralelo: con muchas líneas (88 en 3017-105) las tandas crecen en vez de multiplicarse. */
export const MAX_TANDAS = 6;
/** Desde cuántas líneas de la API se parte la lista. Con menos, una sola llamada alcanza (no se paga de más). */
export const MIN_LINEAS_PARA_TANDAS = 10;

export interface Tanda { desde: number; hasta: number | null; etiqueta: string }

export function tandasDeLineas(lineasApi: number): Tanda[] {
  if (!Number.isFinite(lineasApi) || lineasApi < MIN_LINEAS_PARA_TANDAS) return [];
  const porTanda = Math.max(LINEAS_POR_TANDA, Math.ceil(lineasApi / MAX_TANDAS));
  const n = Math.ceil(lineasApi / porTanda);
  const out: Tanda[] = [];
  for (let i = 0; i < n; i++) {
    const desde = i * porTanda + 1;
    // La última queda abierta: si las bases traen más líneas que la API, no se pierden.
    const hasta = i < n - 1 ? (i + 1) * porTanda : null;
    out.push({ desde, hasta, etiqueta: hasta ? `L${desde}-L${hasta}` : `L${desde}+` });
  }
  return out;
}

export function sufijoTanda(t: Tanda): string {
  const rango = t.hasta ? `las líneas ${t.desde} a ${t.hasta}` : `la línea ${t.desde} en adelante (hasta la última)`;
  return `

═══ TRAMO DE LÍNEAS DE ESTA LLAMADA ═══
En "productos.items" incluye SOLO los productos de ${rango} (en el campo "linea" ponlo igual que en el resto del informe). Los productos de las demás líneas los producen otras llamadas: NO los repitas. Lista TODOS los productos de ese tramo, sin resumir ni omitir. "productos.total_items" = cuántos ítems emites en ESTA llamada.`;
}

export function numeroDeLinea(linea: unknown): number | null {
  const m = String(linea ?? '').match(/\d+/);
  return m ? Number(m[0]) : null;
}

/** Líneas del tramo de las que la respuesta no trae NINGÚN producto: respondió a medias aunque haya terminado
 *  «bien» (1002584: la tanda L1-L7 contestó solo las líneas 1 y 2). */
export function lineasSinProductos(tanda: Tanda, valor: any, lineasApi: number): number[] {
  const items: any[] = Array.isArray(valor?.productos?.items) ? valor.productos.items : [];
  const presentes = new Set(items.map(i => numeroDeLinea(i?.linea)));
  const faltan: number[] = [];
  for (let n = tanda.desde; n <= (tanda.hasta ?? lineasApi); n++) if (!presentes.has(n)) faltan.push(n);
  return faltan;
}

/** Junta el `productos` de cada tanda: ítems en orden de línea, sin los que el modelo puso fuera de su tramo
 *  (los trae otra tanda), total = suma de lo que declaró cada tanda, lo demás (requisitos generales…) de la primera que lo traiga. */
export function fusionarTandasProductos(parciales: { tanda: Tanda; valor: any }[]): any {
  const items: any[] = [];
  const resto: any = {};
  let declarado = 0, hayDeclarado = false;
  const primera = Math.min(...parciales.map(x => x.tanda.desde));
  for (const { tanda, valor } of parciales) {
    const p = valor?.productos;
    if (!p || typeof p !== 'object') continue;
    // El modelo declara su total al empezar: si una tanda sale cortada, la diferencia contra los ítems que sí
    // llegaron queda a la vista (aviso «declaró N y la lista tiene M»), igual que con una sola llamada.
    if (Number.isFinite(Number(p.total_items))) { declarado += Number(p.total_items); hayDeclarado = true; }
    for (const it of Array.isArray(p.items) ? p.items : []) {
      const n = numeroDeLinea(it?.linea);
      if (n != null && (n < tanda.desde || (tanda.hasta != null && n > tanda.hasta))) continue;
      if (n == null && tanda.desde !== primera) continue; // sin línea lo traerían todas las tandas: solo de la primera
      items.push(it);
    }
    for (const [k, v] of Object.entries(p)) {
      if (k === 'items' || k === 'total_items') continue;
      const vacio = v == null || (Array.isArray(v) && v.length === 0) || v === '';
      if (!vacio && (resto[k] === undefined || (Array.isArray(resto[k]) && resto[k].length === 0))) resto[k] = v;
    }
  }
  items.sort((a, b) => (numeroDeLinea(a?.linea) ?? 0) - (numeroDeLinea(b?.linea) ?? 0));
  return { ...resto, items, total_items: hayDeclarado ? declarado : items.length };
}
