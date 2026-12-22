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

/** `productos`: el tramo es de PRODUCTOS de una tabla ya leída (una sola línea con cientos de filas), no de líneas. */
export interface Tanda { desde: number; hasta: number | null; etiqueta: string; productos?: { documento: string; nombres: string[]; deOtras: string[] } }

export const PRODUCTOS_POR_TANDA = 50;
/** Desde cuántos productos se parte la lista: a unos 200 tokens cada uno, con 235 la respuesta pasa el tope de salida. */
export const MIN_PRODUCTOS_PARA_TANDAS = 80;

export function tandasDeProductos(documento: string, nombres: string[]): Tanda[] {
  if (nombres.length < MIN_PRODUCTOS_PARA_TANDAS) return [];
  const porTanda = Math.max(PRODUCTOS_POR_TANDA, Math.ceil(nombres.length / MAX_TANDAS));
  const out: Tanda[] = [];
  for (let i = 0; i < nombres.length; i += porTanda) {
    const hasta = Math.min(i + porTanda, nombres.length);
    out.push({ desde: i + 1, hasta, etiqueta: `P${i + 1}-P${hasta}`, productos: { documento, nombres: nombres.slice(i, hasta), deOtras: [...nombres.slice(0, i), ...nombres.slice(hasta)] } });
  }
  return out;
}

const claveNombre = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

/** Cuántos productos del tramo faltan en la respuesta. 0 si no es un tramo de productos o falta menos del 10 %. */
export function productosSinResponder(tanda: Tanda, valor: any): number {
  if (!tanda.productos) return 0;
  const n = Array.isArray(valor?.productos?.items) ? valor.productos.items.length : 0;
  const faltan = tanda.productos.nombres.length - n;
  return faltan > tanda.productos.nombres.length * 0.1 ? faltan : 0;
}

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
  if (t.productos) return `

═══ TRAMO DE PRODUCTOS DE ESTA LLAMADA ═══
La tabla de "${t.productos.documento}" es larga y se reparte entre varias llamadas. En "productos.items" incluye SOLO estos ${t.productos.nombres.length} productos, uno por fila, en este orden y con este nombre; los demás los producen otras llamadas: NO los agregues.
${t.productos.nombres.map((n, i) => `${t.desde + i}. ${n}`).join('\n')}
"productos.total_items" = cuántos ítems emites en ESTA llamada.`;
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
  if (tanda.productos) return [];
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
    const propios = new Set(tanda.productos?.nombres.map(claveNombre)), ajenos = new Set(tanda.productos?.deOtras.map(claveNombre));
    for (const it of Array.isArray(p.items) ? p.items : []) {
      if (tanda.productos) { const k = claveNombre(it?.nombre); if (propios.has(k) || !ajenos.has(k)) items.push(it); continue; }
      const n = numeroDeLinea(it?.linea);
      if (n != null && (n < tanda.desde || (tanda.hasta != null && n > tanda.hasta))) continue;
      if (n == null && tanda.desde !== primera) continue; // sin línea lo traerían todas las tandas: solo de la primera
      items.push(it);
    }
    for (const [k, v] of Object.entries(p)) {
      if (k === 'items' || k === 'total_items') continue;
      // El mapa de fuentes de una tanda cuenta SOLO su tramo: ese número no es el total del documento y daba el aviso
      // falso «las fuentes no coinciden: 85 · 15» (1274285-66-L126). Otro número sí es una diferencia y se conserva.
      if (k === 'mapa_items' && parciales.length > 1 && Array.isArray(v)) {
        const delTramo = Number(p.total_items) || (Array.isArray(p.items) ? p.items.length : 0);
        for (const m of v) if (m && Number(m.n_items) === delTramo) m.n_items = 0;
      }
      const vacio = v == null || (Array.isArray(v) && v.length === 0) || v === '';
      if (!vacio && (resto[k] === undefined || (Array.isArray(resto[k]) && resto[k].length === 0))) resto[k] = v;
    }
  }
  items.sort((a, b) => (numeroDeLinea(a?.linea) ?? 0) - (numeroDeLinea(b?.linea) ?? 0));
  return { ...resto, items, total_items: hayDeclarado ? declarado : items.length };
}
