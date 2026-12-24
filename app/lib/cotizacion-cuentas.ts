// app/lib/cotizacion-cuentas.ts
// LEER LA TABLA DE UNA COTIZACIÓN SIN IA, y comprobarla con sus propias cuentas (funciones puras, 23-dic-2026).
// Una lectura solo vale («probada») si cantidad × precio = total en cada fila Y la suma calza con el neto o el total escrito en el
// documento. Si no calza no se adivina: la lee la IA y pasa por la misma comprobación (cuentasDe).
export interface FilaCotizacion {
  linea: number;            // renglón del documento (índice en `lineas`)
  descripcion: string; cantidad: number;
  precio: number;           // precio unitario impreso
  total: number;            // lo que cobra la fila, ya con su descuento
  dcto: number | null;      // % de descuento de la fila
  cargo: boolean;           // flete, despacho, instalación
}
export interface LecturaTabla {
  filas: FilaCotizacion[]; lineas: string[];
  neto: number | null; iva: number | null; total: number | null;
  /** Cómo vienen los precios de las filas según las sumas del documento (null = solo hay un total y no se sabe). */
  precios: 'neto' | 'incluido' | null;
  /** Descuento general escrito al pie, que los precios por fila NO tienen aplicado. */
  dctoGlobal: number | null;
  probada: boolean; motivo: string;
}
type Fila = FilaCotizacion & { cp?: boolean };
type Orden = 'cp' | 'pc' | null;     // cantidad antes que precio, o al revés

/** Todos los valores posibles de un número escrito: «6,500» puede ser 6500 o 6,5; lo decide la multiplicación. */
export function valoresPosibles(s: string): number[] {
  const t = s.replace(/[^\d.,]/g, '').replace(/[.,]+$/, '');
  if (!/\d/.test(t)) return [];
  const out = new Set<number>();
  if (/^\d+$/.test(t)) out.add(Number(t));
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) out.add(Number(t.replace(/[.,]/g, '')));
  let m = t.match(/^(\d{1,3}(?:\.\d{3})*|\d+),(\d{1,4})$/); if (m) out.add(Number(m[1].replace(/\./g, '') + '.' + m[2]));
  m = t.match(/^(\d{1,3}(?:,\d{3})*|\d+)\.(\d{1,4})$/); if (m) out.add(Number(m[1].replace(/,/g, '') + '.' + m[2]));
  return [...out].filter(Number.isFinite);
}
/** El PDF a veces parte un número por el espaciado de las letras: «87.81 1», «878.1 10». Solo se une si queda un grupo de miles exacto. */
const unirPartidos = (s: string) => s
  .replace(/([.,]\d) (\d{2})(?!\d)/g, '$1$2').replace(/([.,]\d{2}) (\d)(?!\d)/g, '$1$2').replace(/([.,]\d) (\d) (\d)(?!\d)/g, '$1$2$3')
  .replace(/(\d) ([.,]\d{3})(?!\d)/g, '$1$2').replace(/(\d[.,]) (\d{3})(?!\d)/g, '$1$2').replace(/(\d{3}) (,\d{2})(?!\d)/g, '$1$2');

interface Num { vals: number[]; ini: number; fin: number; pegado: boolean }   // pegado: «100m», «12UN»
const numerosDe = (l: string): Num[] => [...l.matchAll(/(?<![\w.,/-])\$?\s?(\d[\d.,]*)(?![\w/]*[a-zA-Z/]\w*\d)/g)]
  .map(m => ({ vals: valoresPosibles(m[1]), ini: m.index, fin: m.index + m[0].length, pegado: /^[a-zA-Z]/.test(l.slice(m.index + m[0].length)) })).filter(n => n.vals.length);
const cerca = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.0006);

/** cantidad × precio = total, aceptando que el precio impreso venga redondeado («300 × $319 = $95.849»). */
const multiplica = (q: number, p: number, t: number) => Math.abs(q * p - t) <= Math.max(1, t * 0.0006, Math.min(q * 0.5, t * 0.002));

const CARGO = 'despacho|desp\\b|flete|env[ií]o|transporte|traslado|embalaje|instalaci[oó]n|shipping|log[ií]stic[oa]';
/** «5 FLE-VTA FLETE», «DP1002 SERVICIO LOGISTICO»: tras los códigos, la fila PARTE con el cargo («Camilla de transporte» es un producto). */
const ES_FILA_CARGO = new RegExp(String.raw`^(?:\W|\S*\d\S*(?=\s)|[A-Z]{2,5}-[A-Z]+\s)*(?:costos?|serv(?:icio)?s?\.?|cargo|valor|gastos?)?\s*(?:de|del|por)?\s*(?:${CARGO})`, 'i');
const CON_CARGO = new RegExp(CARGO, 'i');
const CON_DESCUENTO = /\bdesc(?!r)|dcto|dsct|rebaja/i;

interface Terna { q: number; p: number; t: number; d: number | null; ini: number; cp: boolean }
/** cantidad × precio (menos descuento) = total, con el total a la derecha. Devuelve la mejor terna del renglón. */
function terna(l: string, orden: Orden, implicito: boolean): Terna | null {
  const ns = numerosDe(l); if (ns.length < 3) return null;
  let mejor: (Terna & { pts: number }) | null = null;
  for (let k = ns.length - 1; k >= 2; k--) for (const t of ns[k].vals) {
    if (t < 50 || ns[k].pegado) continue;
    for (let j = k - 1; j >= 0; j--) for (const p of ns[j].vals) for (let i = k - 1; i >= 0; i--) if (i !== j) for (const q of ns[i].vals) {
      if (q <= 0 || p <= 0 || q > 200_000 || p < q * 0.0001) continue;
      const poner = (d: number | null, base: number) => {
        const pts = base + (orden ? ((orden === 'cp') === (i < j) ? 2 : 0) : i < j ? 0.5 : 0) - (k - Math.min(i, j)) * 0.3 - (ns.length - 1 - k) * 1.6
          + (Number.isInteger(q) ? 1 : 0) + (/\$/.test(l.slice(ns[j].ini, ns[j].fin)) ? 0.3 : 0) + (p >= 100 ? 0.4 : 0);
        if (!mejor || pts > mejor.pts) mejor = { pts, q, p, t, d, ini: Math.min(ns[i].ini, ns[j].ini), cp: i < j };
      };
      if (multiplica(q, p, t)) poner(null, 3);
      else for (let x = 0; x < k; x++) if (x !== i && x !== j) for (const d of ns[x].vals)
        if (d > 0 && d < 100 && cerca(q * p * (1 - d / 100), t)) poner(d, 2);
        else if (d >= 100 && d < q * p && cerca(q * p - d, t)) poner(Math.round(d / (q * p) * 10_000) / 100, 1.5);
      // Descuento escrito en otro renglón: total algo menor que cantidad × precio. Solo vale si después la suma del documento calza.
      if (implicito && k === ns.length - 1 && Math.abs(i - j) === 1 && t >= 500 && Number.isInteger(q) && t < q * p && t > q * p * 0.4) poner(Math.round((1 - t / (q * p)) * 10_000) / 100, 0.5);
    }
  }
  return mejor;
}
/** Fila de regalo o componente de un kit: «2 | $ 0 | $ 0». */
function filaEnCero(l: string): Terna | null {
  const m = l.match(/[|‖ ](\d{1,4})(?:[ |‖]+[A-Za-z.]{1,8})?[ |‖]+\$? ?0(?:[.,]0+)?(?:[ |‖]+\$? ?0(?:[.,]0+)? ?%?)+\s*$/)
    ?? l.match(/\$ ?0[ |‖]+(\d{1,4})[ |‖]+(?:0(?:[.,]0+)? ?%[ |‖]+)?\$ ?0\s*$/);
  return m && /[a-zA-Z]{4,}/.test(l.slice(0, m.index)) ? { q: Number(m[1]), p: 0, t: 0, d: null, ini: m.index! + 1, cp: true } : null;
}

const RE = {
  neto: /\b(sub\s?-?\s?total|total\s+neto|monto\s+neto|valor\s+neto|neto|afecto|base imponible|total\s+afecto|suma)\b/i,
  iva: /\bi\.?\s?v\.?\s?a\b\.?/i,
  total: /\b(total(?!\s*(?:neto|afecto|exento|desc|unidades|[ií]tems?))|monto total|valor total|total a pagar)\b/i,
};
const ultimoMonto = (l: string): number[] => numerosDe(l.replace(/\(?\s*19\s*(?:[.,]0+)?\s*%\s*\)?/g, ' ').replace(/%\s*19\b/g, ' ')).at(-1)?.vals ?? [];
const limpiar = (l: string) => l.replace(/[|‖$]/g, ' ').replace(/\s+/g, ' ').trim();
const letras = (s: string) => (s.match(/[a-zA-ZáéíóúñÁÉÍÓÚÑ]{3,}/g) ?? []).length;

interface Pie { tipo: 'neto' | 'iva' | 'total' | 'descuento'; v: number[]; linea: number; neto?: boolean }
function recorrer(lineas: string[], orden: Orden, implicito: boolean): { filas: Fila[]; pies: Pie[] } {
  const filas: Fila[] = [], pies: Pie[] = [];
  let sueltas: string[] = [];
  lineas.forEach((l, i) => {
    const limpio = l.replace(/T ?OT ?AL/gi, 'TOTAL').replace(/NET ?O\b/gi, 'NETO');
    const t = terna(l, orden, implicito) ?? filaEnCero(l);
    const antes = t ? l.slice(0, t.ini) : '';
    // «1 | -$10.210 | -$10.210»: una fila que resta es un descuento, no un producto.
    const resta = l.match(/[-−–] ?\$ ?([\d.,]+)\s*$/);
    if (resta) { pies.push({ tipo: 'descuento', v: valoresPosibles(resta[1]), linea: i }); return; }
    const esPie = (RE.iva.test(limpio) || RE.neto.test(limpio) || RE.total.test(limpio))
      && !(t && /[a-zA-Z]{4,}.*[|‖]/.test(antes) && !RE.iva.test(antes) && !/total|neto/i.test(antes));
    if (t && !esPie) {
      const propia = limpiar(antes), n = letras(propia);
      const cola = limpiar(l.slice(t.ini).replace(/[\d.,%]/g, ' '));
      const descripcion = [...(n >= 3 ? [] : n === 2 ? sueltas.slice(-1) : sueltas.slice(-6)), propia, n ? '' : cola].filter(Boolean).join(' ').trim();
      filas.push({ linea: i, descripcion, cantidad: t.q, precio: t.p, total: t.t, dcto: t.d, cp: t.cp, cargo: ES_FILA_CARGO.test(n ? propia : descripcion) });
      sueltas = [];
      return;
    }
    for (const trozo of [limpio, ...limpio.split('‖')]) {
      const v = ultimoMonto(trozo); if (!v.length) continue;
      if (RE.iva.test(trozo) && !RE.total.test(trozo)) pies.push({ tipo: 'iva', v, linea: i });
      else if (RE.neto.test(trozo)) pies.push({ tipo: 'neto', v, linea: i, neto: /neto|afecto/i.test(trozo) });
      else if (RE.total.test(trozo)) pies.push({ tipo: 'total', v, linea: i });
    }
    if (esPie) sueltas = []; else if (/[a-zA-Z]{3,}/.test(l)) sueltas.push(limpiar(l));
  });
  return { filas, pies };
}

/** ¿Las filas suman lo que dice el documento? Prueba también descuento general, flete al pie y documento impreso dos veces. */
function cerrar(filas: FilaCotizacion[], pies: Pie[], lineas: string[]): LecturaTabla {
  const base = { filas, lineas, neto: null, iva: null, total: null, precios: null, dctoGlobal: null } as const;
  if (!filas.length) return { ...base, probada: false, motivo: 'sin filas' };
  const vals = (t: Pie['tipo']) => [...new Set(pies.filter(p => p.tipo === t).flatMap(p => p.v))].filter(v => v >= 50);
  const firma = (f: FilaCotizacion) => `${f.cantidad}|${f.precio}|${f.total}`;
  const versiones = [filas];
  for (const n of [2, 3]) if (filas.length % n === 0) {
    const m = filas.length / n, partes = Array.from({ length: n }, (_, k) => filas.slice(k * m, k * m + m).map(firma).join());
    if (partes.every(x => x === partes[0])) versiones.push(filas.slice(0, m));
  }
  // Después del neto, una frase de la letra chica («garantía 1 año o 500 hrs») no es una fila. Si viene en celdas SÍ puede serlo
  // (otra sección de la cotización): entonces no se descarta nada.
  const primerNeto = pies.find(p => p.tipo === 'neto' && p.linea > filas[0].linea)?.linea;
  if (primerNeto != null) { const antes = filas.filter(f => f.linea < primerNeto); if (antes.length && antes.length < filas.length && !filas.some(f => f.linea > primerNeto && /[|‖]/.test(lineas[f.linea]))) versiones.push(antes); }
  const ivas = vals('iva'), todos = [...new Set([...vals('neto'), ...vals('total')])];
  // Neto + IVA = total, con cifras del propio documento.
  const trios: Array<{ n: number; i: number; t: number }> = [];
  for (const n of todos) for (const t of todos) if (t > n && cerca(n * 1.19, t)) trios.push({ n, i: ivas.find(i => cerca(i, t - n)) ?? t - n, t });
  for (const n of todos) for (const i of ivas) if (cerca(n * 0.19, i) && !trios.some(x => x.n === n)) trios.push({ n, i, t: n + i });
  const escrito = (n: number, re: RegExp) => lineas.findIndex(l => re.test(l) && numerosDe(l.replace(/[-−–](?=[ $\d])/g, ' ')).some(x => x.vals.some(v => Math.abs(v - n) <= 1.5)));
  for (const fs of versiones) {
    const suma = fs.reduce((a, f) => a + f.total, 0), tol = Math.max(2, fs.length, suma * 1e-6);
    const si = (x: Partial<LecturaTabla>, motivo: string): LecturaTabla => ({ ...base, filas: fs, ...x, probada: true, motivo });
    for (const x of trios) {
      const pie = { neto: x.n, iva: x.i, total: x.t };
      if (Math.abs(suma - x.n) <= tol) return si({ ...pie, precios: 'neto' }, 'las filas suman el neto');
      if (Math.abs(suma - x.t) <= tol) return si({ ...pie, precios: 'incluido' }, 'las filas suman el total con IVA');
    }
    for (const x of trios) {
      const pie = { neto: x.n, iva: x.i, total: x.t, precios: 'neto' as const }, dif = x.n - suma;
      if (dif < 0 && -dif < suma * 0.6 && (escrito(-dif, CON_DESCUENTO) >= 0 || vals('descuento').some(v => Math.abs(v + dif) <= 1.5))) return si({ ...pie, dctoGlobal: -dif }, 'las filas menos el descuento general suman el neto');
      const k = dif > 0 ? escrito(dif, CON_CARGO) : -1;
      if (k >= 0 && !fs.some(f => f.linea === k)) return si({ ...pie, filas: [...fs, { linea: k, descripcion: limpiar(lineas[k].replace(/[\d.,]{3,}/g, '')), cantidad: 1, precio: dif, total: dif, dcto: null, cargo: true }] }, 'las filas más el flete suman el neto');
    }
    if (!trios.length) {
      for (const v of todos) if (Math.abs(suma * 1.19 - v) <= 2) return si({ neto: Math.round(suma), iva: v - Math.round(suma), total: v, precios: 'neto' }, 'las filas más 19 % suman el total');
      for (const p of pies) if (p.neto && p.v.some(v => Math.abs(suma - v) <= tol)) return si({ neto: Math.round(suma * 100) / 100, precios: 'neto' }, 'las filas suman el neto');
      for (const v of todos) if (Math.abs(suma - v) <= tol) return si({ total: v }, 'las filas suman el total; no se sabe si incluye IVA');
    }
  }
  // Varias secciones, cada una con su neto («1. Tuberías… Neto», «2. Llaves… Neto»).
  const cortes = pies.filter(p => p.tipo === 'neto' && p.v.some(v => trios.some(x => x.n === v)));
  if (cortes.length > 1 && filas[0].linea >= 0) {
    let desde = -1, neto = 0, iva = 0, total = 0, ok = 0; const usadas: FilaCotizacion[] = [];
    for (const k of cortes) {
      const fs = filas.filter(f => f.linea > desde && f.linea < k.linea); if (!fs.length) continue;
      const suma = fs.reduce((a, f) => a + f.total, 0), x = trios.find(x => k.v.includes(x.n) && Math.abs(suma - x.n) <= Math.max(2, fs.length));
      if (!x) { ok = 0; break; }
      ok++; neto += x.n; iva += x.i; total += x.t; usadas.push(...fs); desde = k.linea;
    }
    if (ok > 1) return { ...base, filas: usadas, neto, iva, total, precios: 'neto', probada: true, motivo: 'cada sección suma su neto' };
  }
  return { ...base, neto: trios[0]?.n ?? null, iva: trios[0]?.i ?? null, total: trios[0]?.t ?? null, probada: false, motivo: todos.length ? 'la suma no calza' : 'sin total' };
}

/** Las tablas del OCR vienen en HTML con todas las filas en un renglón: una fila por renglón, celdas con «|». */
const lineasDe = (texto: string) => texto.replace(/<\/tr>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(/<[^<>\n]{1,80}>/g, ' ').split('\n').map(l => unirPartidos(l.replace(/\u00a0/g, ' ')));
/** Un archivo leído por dos lectores trae el mismo documento dos veces: basta con que uno calce. */
const versionesDelTexto = (texto: string) => { const p = texto.split(/^(?=(?:TEXTO DIGITAL DEL PDF|TRANSCRIPCI[ÓO]N \d))/m).filter(x => x.trim()); return p.length > 1 ? p : [texto]; };

/** El encabezado «Cant. | P. Unit. | Total» dice qué columna va primero. */
function ordenDelEncabezado(lineas: string[]): Orden {
  for (const l of lineas) {
    const c = l.search(/\b(cant|cdad|qty)/i), p = l.search(/\b(precio|p\.? ?unit|p\.u|valor|unit\. price|unitario)/i);
    if (c >= 0 && p >= 0 && l.length < 200) return c < p ? 'cp' : 'pc';
  }
  return null;
}

export function leerTablaCotizacion(texto: string): LecturaTabla {
  let mejor: LecturaTabla | null = null;
  for (const version of versionesDelTexto(texto || '')) {
    const lineas = lineasDe(version);
    const leer = (orden: Orden, implicito = false) => { const r = recorrer(lineas, orden, implicito); return { ...cerrar(r.filas, r.pies, lineas), crudas: r.filas }; };
    const una = leer(null), cp = una.crudas.filter(f => f.cp).length;
    const orden = ordenDelEncabezado(lineas) ?? (una.crudas.length ? (cp * 2 >= una.crudas.length ? 'cp' : 'pc') : null);
    const dos = leer(orden);
    const { crudas: _, ...r } = dos.probada ? dos : [leer(orden, true), una].find(x => x.probada) ?? dos;
    if (r.probada) return r;
    if (!mejor || r.filas.length > mejor.filas.length) mejor = r;
  }
  return mejor!;
}

export interface Cuentas {
  estado: 'calzan' | 'no_calzan' | 'sin_total';
  suma: number;                              // lo que suman los productos leídos
  neto: number | null; total: number | null; // lo que dice el documento
  precios: 'neto' | 'incluido' | null; dctoGlobal: number | null; motivo: string;
}
/** La misma comprobación para una lectura ya hecha (por la IA o corregida a mano): sus productos contra el neto o total del documento. */
export function cuentasDe(productos: Array<{ precio: number | null; cantidad: number | null; cargo?: boolean }>, texto: string): Cuentas {
  const filas = productos.filter(p => p.precio != null).map(p => ({ linea: -1, descripcion: '', cantidad: p.cantidad ?? 1, precio: p.precio!, total: p.precio! * (p.cantidad ?? 1), dcto: null, cargo: !!p.cargo }));
  let r: LecturaTabla | null = null;
  for (const v of versionesDelTexto(texto || '')) { const lineas = lineasDe(v), x = cerrar(filas, recorrer(lineas, null, false).pies, lineas); if (!r || x.probada) r = x; if (x.probada) break; }
  return {
    estado: r!.probada ? 'calzan' : r!.motivo === 'sin total' ? 'sin_total' : 'no_calzan', suma: filas.reduce((a, f) => a + f.total, 0),
    neto: r!.neto, total: r!.total, precios: r!.precios, dctoGlobal: r!.dctoGlobal, motivo: r!.motivo,
  };
}
