// app/lib/manifiesto-por-linea.ts
// LA LISTA DE PRODUCTOS NO PUEDE PERDER LÍNEAS NI TRAER REQUISITOS COMO PRODUCTOS. Módulo puro (la IA entra como
// función), común a los dos motores de viabilidad.
//
// CASOS REALES (30-nov-2026):
//  · 324-57-LP26, dos líneas con un documento cada una: el lector de tablas solo entendió EETT_LINEA_1.pdf, su lista
//    reemplazó a la de la IA y la línea 2 (3 sedanes y su equipamiento) desapareció; tampoco estaban los vehículos,
//    que las bases describen en prosa.
//  · 3920-26-LR26: «Peso · En el rango entre 9.096 y 10.248 kg» salía como producto (cantidad = número de la fila);
//    lo que se compra son 3 camiones tolva y 1 motoniveladora.

export interface FilaManifiesto { linea: number; descripcion: string }

const normalizar = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// «o superior» y «similar» a secas NO cuentan: son parte del nombre de muchos productos reales («Escáner DS-530 o superior»).
const RE_REQUISITO = /\b(minim[oa]s?|maxim[oa]s?|en el rango|tecnicamente similar|espesor)\b/;
// Un requisito trae la medida que se exige: «mínimo 8 mm», «en el rango entre los 9.096 kg».
const RE_MEDIDA_EXIGIDA = /(en el rango|(minim[oa]|maxim[oa])[\s:]+(de\s+)?[\d.,]+\s*(kg|mm|cm|m3|cc|hp|cv|ltr|lts?|nm|rpm|v|w|kva|bar|psi)\b)/;

/** ¿La «lista de productos» es en realidad la tabla de requisitos técnicos de uno o pocos productos? */
export function pareceTablaDeRequisitos(items: { descripcion: string }[]): boolean {
  if (items.length < 5) return false;
  const textos = items.map(i => normalizar(i.descripcion || ''));
  const parte = (re: RegExp) => textos.filter(t => re.test(t)).length / textos.length;
  return parte(RE_REQUISITO) >= 0.5 && parte(RE_MEDIDA_EXIGIDA) >= 0.35;
}

/**
 * Cuántas líneas tiene que cubrir la lista. Solo con señales firmes: presupuesto propio por línea en las bases, o
 * documentos numerados por línea («EETT_LINEA_1», «EETT_LINEA_2»). Los ítems de la API no cuentan: no siempre son líneas.
 */
/** Número de línea que declara el nombre de un documento («EETT_LINEA_2.pdf» → 2); null si no lo dice o junta varios. */
export function lineaDeNombre(nombre: string): number | null {
  if (nombre.includes(' + ')) return null;
  const n = /(?:^|[^a-z])lineas?[ _.-]*(?:n[°º.]?[ _.-]*)?0?(\d{1,2})(?!\d)/.exec(normalizar(nombre))?.[1];
  return n ? Number(n) : null;
}

export function lineasEsperadas(lineasConPresupuesto: number[], nombresDocs: string[]): number[] {
  const porPresupuesto = [...new Set(lineasConPresupuesto.filter(n => n > 0))];
  const porNombre = [...new Set(nombresDocs.map(lineaDeNombre).filter((n): n is number => n != null))];
  const mejor = porNombre.length > porPresupuesto.length ? porNombre : porPresupuesto;
  return mejor.length >= 2 ? mejor.sort((a, b) => a - b) : [];
}

export function lineasQueFaltan(manifiesto: FilaManifiesto[], esperadas: number[]): number[] {
  const presentes = new Set(manifiesto.map(m => m.linea || 1));
  return esperadas.filter(n => !presentes.has(n));
}

// ─── Lectura dedicada por línea, comprobada contra las bases ──────────────────────────────

export interface ProductoLeido { linea: number; nombre: string; cantidad: number | null; frase: string }

const aplanar = (s: string) => normalizar((s || '').replace(/<\/?[a-z][^<>]{0,300}>/gi, ' ')).replace(/[^a-z0-9]+/g, ' ').trim();

const NUMEROS: Record<number, string[]> = {
  1: ['un', 'una', 'uno'], 2: ['dos'], 3: ['tres'], 4: ['cuatro'], 5: ['cinco'], 6: ['seis'], 7: ['siete'], 8: ['ocho'], 9: ['nueve'], 10: ['diez'],
};

// El OCR pega palabras de celdas y renglones («1.2 mtsColor»): se compara sin espacios.
const compactar = (s: string) => aplanar(s).replace(/ /g, '');
// Basta con que el COMIENZO de la frase (donde se nombra el producto) esté copiado; más allá, la IA suele corregir erratas del OCR.
const LARGO_COMPROBADO = 45;
// Títulos de sección de una ficha técnica, no productos.
const RE_ROTULO_DE_FICHA = /\b(aditamentos?|adicionales|otros elementos|caracteristicas|dimensiones|especificaciones|requerimientos|generalidades|documentacion|garantia)\b/;

function aNumero(t: string): number | null {
  if (/^\d{1,4}$/.test(t)) return Number(t) || null;
  const n = Object.entries(NUMEROS).find(([, formas]) => formas.includes(t));
  return n ? Number(n[0]) : null;
}

/** Las primeras palabras de la frase, EN ORDEN, tolerando hasta dos intrusas entre una y otra (un «7» suelto del OCR). */
function enOrden(frase: string[], doc: string[]): boolean {
  const inicio = frase.slice(0, 10);
  if (inicio.length < 4) return false;
  for (let i = 0; i < doc.length; i++) {
    if (doc[i] !== inicio[0]) continue;
    let j = i, k = 1;
    for (; k < inicio.length; k++) {
      const sig = [1, 2, 3].find(salto => doc[j + salto] === inicio[k]);
      if (!sig) break;
      j += sig;
    }
    if (k === inicio.length) return true;
  }
  return false;
}

/** La cantidad escrita en la frase: «cantidad: 2», «adquisición de 03 camionetas» o la celda que sigue al nombre («BALIZA 3»). */
export function cantidadEnFrase(nombre: string, frase: string): number | null {
  const f = aplanar(frase);
  const rotulada = /\bcantidad (\w+)/.exec(f) || /\badquisicion de (\w+)/.exec(f);
  if (rotulada) { const n = aNumero(rotulada[1]); if (n) return n; }
  const n = aplanar(nombre);
  if (n && f.startsWith(n + ' ')) {
    const sigue = f.slice(n.length + 1).split(' ')[0];
    if (/^\d{1,3}$/.test(sigue)) return Number(sigue) || null;
  }
  return null;
}

/**
 * Un producto vale solo si su frase está copiada de las bases y lo nombra. La cantidad es la que está escrita en esa
 * frase; si no está, queda vacía (la llena una persona): nunca se inventa.
 */
export function comprobarProducto(p: ProductoLeido, textos: string[]): ProductoLeido | null {
  const inicio = compactar(p.frase).slice(0, LARGO_COMPROBADO);
  if (inicio.length < 6) return null;
  if (!textos.some(t => compactar(t).includes(inicio))) {
    const palabrasFrase = aplanar(p.frase).split(' ');
    if (!textos.some(t => enOrden(palabrasFrase, aplanar(t).split(' ')))) return null;
  }
  const nombre = aplanar(p.nombre);
  if (RE_ROTULO_DE_FICHA.test(nombre)) return null;
  const frase = aplanar(p.frase);
  const junta = frase.replace(/ /g, '');
  const palabras = nombre.split(' ').filter(w => w.length >= 4).map(w => w.slice(0, 5));
  if (!palabras.length || palabras.filter(w => junta.includes(w)).length < Math.ceil(palabras.length / 2)) return null;
  let cantidad = p.cantidad != null && p.cantidad > 0 ? p.cantidad : null;
  if (cantidad != null) {
    const formas = [String(cantidad), `0${cantidad}`, ...(NUMEROS[cantidad] || [])];
    const sueltas = new Set(frase.split(' '));
    // «6,5 ml» queda como «6 5» al quitar los signos.
    const decimal = !Number.isInteger(cantidad) && ` ${frase} `.includes(` ${aplanar(String(cantidad))} `);
    if (!decimal && !formas.some(x => sueltas.has(x))) cantidad = null;
  }
  return { ...p, cantidad: cantidad ?? cantidadEnFrase(p.nombre, p.frase) };
}

export const PROMPT_PRODUCTOS_POR_LINEA = `Eres un lector de bases de licitaciones chilenas. Te doy los documentos y los números de línea que tiene la licitación.
TU ÚNICA TAREA: para CADA línea, listar TODOS los productos que el proveedor debe entregar y cotizar.
- Incluye el bien principal (aunque se describa en un párrafo y no en una tabla) y cada equipamiento o accesorio que se pide como producto aparte.
- Lo que la ficha de un bien trae como PARTE de ese bien (aditamentos montados en él, neumáticos, luces, botiquín y demás accesorios de dotación bajo «adicionales» u «otros elementos») NO se lista aparte. SÍ se lista el equipamiento que las bases piden en una tabla de productos con su cantidad, o en una lista de equipamiento a adquirir.
- NO son productos: las filas de requisitos técnicos de un bien (peso, potencia, medidas, garantía), los criterios de evaluación, los documentos a presentar ni los rótulos de un formulario.
- Si dos productos se llaman igual pero van en cosas distintas, lista los dos y diferéncialos en el nombre.
- "cantidad": complétala SIEMPRE que esté escrita (columna de cantidad, «Cantidad: …», o en la frase que pide la adquisición, en número o en palabras); null si no está escrita. NUNCA la supongas.
- "frase": máximo 20 palabras CONTINUAS copiadas letra por letra del documento (sin corregir erratas), que nombren el producto e incluyan la cantidad si está escrita junto a él.
- Los títulos de sección de una ficha («adicionales», «otros elementos», «dimensiones», «aditamento») NO son productos.
- No agregues nada que no esté en los documentos. Si no encuentras productos de una línea, no la inventes.
Devuelve SOLO JSON válido: {"productos":[{"linea":<número>,"nombre":"","cantidad":null,"frase":""}]}.`;

// Sobre estos tamaños la relectura no es confiable (no cabe en una respuesta): se avisa y no se toca la lista.
const MAX_LINEAS_RELECTURA = 12;
const MAX_PRODUCTOS_RELECTURA = 80;

export interface ResultadoCompletar<T extends FilaManifiesto> {
  manifiesto: T[];
  cambiado: boolean;
  /** Líneas que siguen sin productos comprobados. */
  faltan: number[];
  /** Productos que la lectura propuso pero no se pudieron comprobar. */
  descartados: string[];
}

/**
 * De lo que ya había en la línea, lo que la lectura nueva NO trae. Esa lista salió de los documentos: no se pierde
 * (324-57-LP26: la relectura dejó fuera la baliza de las camionetas que la tabla sí tenía).
 */
function sinPareja<T extends FilaManifiesto>(antes: T[], nuevos: ProductoLeido[]): T[] {
  const libres = nuevos.map(n => ({ n, compacto: compactar(n.nombre), usada: false }));
  const pendientes = antes.filter(m => {
    const igual = libres.find(l => !l.usada && l.compacto === compactar(m.descripcion));
    if (igual) igual.usada = true;
    return !igual;
  });
  return pendientes.filter(m => {
    const palabras = aplanar(m.descripcion).split(' ').filter(w => w.length >= 4).map(w => w.slice(0, 5));
    const cantidad = (m as { cantidad?: number | null }).cantidad;
    const pareja = palabras.length ? libres.find(l => !l.usada && palabras.every(w => l.compacto.includes(w))
      && (cantidad == null || l.n.cantidad == null || cantidad === l.n.cantidad)) : undefined;
    if (pareja) pareja.usada = true;
    return !pareja;
  });
}

/**
 * La tabla de un documento de UNA línea se leyó pero no puede reemplazar la lista (le faltan las demás líneas): lo que
 * ella trae y la lista no, SE SUMA a esa línea. Caso real 324-57-LP26: la IA omitió los 9 equipos de la moto y la
 * cuatrimoto que la tabla de EETT_LINEA_1.pdf sí tenía. Si la tabla casi no coincide con la lista, no es la misma y no
 * se toca nada.
 */
export function sumarFaltantesDeTabla<T extends FilaManifiesto & { cantidad?: number | null }>(
  manifiesto: T[],
  tabla: { descripcion: string; cantidad?: number | null }[],
  fuenteDoc: string,
  crearFila: (descripcion: string, cantidad: number | null, linea: number) => T,
): { manifiesto: T[]; agregados: string[] } {
  const linea = lineaDeNombre(fuenteDoc);
  const deLaLinea = manifiesto.filter(m => (m.linea || 1) === linea);
  if (linea == null || !deLaLinea.length) return { manifiesto, agregados: [] };
  const filasTabla = tabla.map(t => ({ ...t, linea }));
  const faltan = sinPareja(filasTabla, deLaLinea.map(m => ({ linea, nombre: m.descripcion, cantidad: m.cantidad ?? null, frase: '' })));
  if (!faltan.length || (tabla.length - faltan.length) < Math.min(3, tabla.length)) return { manifiesto, agregados: [] };
  // Dos filas con el mismo nombre son dos productos (maleta de la moto y de la cuatrimoto): se distinguen con «(2)».
  const vistos = new Map<string, number>();
  for (const m of deLaLinea) vistos.set(compactar(m.descripcion), 1);
  const nuevas = faltan.map(f => {
    const k = compactar(f.descripcion);
    const n = (vistos.get(k) || 0) + 1;
    vistos.set(k, n);
    return crearFila(n > 1 ? `${f.descripcion} (${n})` : f.descripcion, f.cantidad ?? null, linea);
  });
  let corte = 0;
  manifiesto.forEach((m, i) => { if ((m.linea || 1) === linea) corte = i + 1; });
  return { manifiesto: [...manifiesto.slice(0, corte), ...nuevas, ...manifiesto.slice(corte)], agregados: nuevas.map(f => f.descripcion) };
}

/**
 * Si faltan líneas (o la lista es una tabla de requisitos), pide la lectura por línea y usa SOLO lo comprobado.
 * Por cada línea se queda con la lectura si trae al menos tantos productos como lo que había.
 */
export async function completarLineas<T extends FilaManifiesto>(
  manifiesto: T[],
  esperadas: number[],
  textos: string[],
  leer: (lineas: number[]) => Promise<ProductoLeido[]>,
  crearFila: (p: ProductoLeido) => T,
): Promise<ResultadoCompletar<T>> {
  const requisitos = pareceTablaDeRequisitos(manifiesto);
  if (!requisitos && !lineasQueFaltan(manifiesto, esperadas).length) {
    return { manifiesto, cambiado: false, faltan: [], descartados: [] };
  }
  const lineas = esperadas.length ? esperadas : [...new Set(manifiesto.map(m => m.linea || 1))].sort((a, b) => a - b);
  if (lineas.length > MAX_LINEAS_RELECTURA || manifiesto.length > MAX_PRODUCTOS_RELECTURA) {
    return { manifiesto, cambiado: false, faltan: lineasQueFaltan(manifiesto, lineas), descartados: [] };
  }
  const descartados: string[] = [];
  const buenos: ProductoLeido[] = [];
  const vistos = new Set<string>();
  for (const p of await leer(lineas)) {
    const ok = lineas.includes(p.linea) ? comprobarProducto(p, textos) : null;
    if (!ok) { descartados.push(p.nombre); continue; }
    const k = `${ok.linea}|${aplanar(ok.nombre)}`;
    if (!vistos.has(k)) { vistos.add(k); buenos.push(ok); }
  }
  const salida: T[] = [];
  const agregados: ProductoLeido[] = [];
  const conservados: T[] = [];
  for (const n of lineas) {
    const antes = requisitos ? [] : manifiesto.filter(m => (m.linea || 1) === n);
    const nuevos = buenos.filter(b => b.linea === n);
    if (nuevos.length && nuevos.length >= antes.length) {
      const quedan = sinPareja(antes, nuevos);
      salida.push(...nuevos.map(crearFila), ...quedan); agregados.push(...nuevos); conservados.push(...quedan);
    }
    else { salida.push(...antes); conservados.push(...antes); }
  }
  // Si lo «nuevo» de una línea ya estaba en la lista que se conserva (todo junto en la línea 1), sumarlo duplicaría.
  const yaEstaban = new Set(conservados.map(m => aplanar(m.descripcion)));
  if (yaEstaban.size && agregados.filter(p => yaEstaban.has(aplanar(p.nombre))).length > agregados.length * 0.3) {
    return { manifiesto, cambiado: false, faltan: lineasQueFaltan(manifiesto, lineas), descartados };
  }
  // Una lista de requisitos sin reemplazo comprobado se deja a la vista (marcada para revisión), no se borra.
  if (!salida.length) return { manifiesto, cambiado: false, faltan: lineas, descartados };
  return { manifiesto: salida, cambiado: true, faltan: lineasQueFaltan(salida, lineas), descartados };
}

// ── Numeración de líneas contra Mercado Público ──────────────────────────────
// El acta, los anexos y Compras cruzan por número de línea. La IA a veces numera por el orden en que leyó los
// anexos (2785-91-LP26: camión = 1 y minicargador = 2, al revés que las bases y MP, y con los topes cambiados).

const RAICES = (t: string) => new Set(String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(p => p.length >= 4 && !/^\d+$/.test(p)).map(p => p.replace(/(es|s)$/, '')));

export interface AlineacionMP<T> {
  /** 'corregida': se renumeró como MP. 'avisar': no calzan y no hay cómo saber cuál manda; no se toca. */
  estado: 'ok' | 'corregida' | 'avisar';
  manifiesto: T[];
  cambios: { de: number; a: number; nombre: string }[];
}

/** Renumera solo si cada línea de la lista calza con UN ítem de MP y las frases de presupuesto de las bases
 *  confirman la numeración de MP. Sin esa confirmación avisa: las bases pueden numerar distinto que MP. */
export function alinearLineasConMP<T extends FilaManifiesto>(
  manifiesto: T[],
  itemsMP: { nombre?: string; descripcion?: string }[],
  porLinea: { numero: number; cita?: { frase?: string } | null }[],
): AlineacionMP<T> {
  const igual: AlineacionMP<T> = { estado: 'ok', manifiesto, cambios: [] };
  const n = itemsMP.length;
  const lineas = [...new Set(manifiesto.map(m => m.linea || 1))];
  if (n < 2 || lineas.length !== n || !lineas.every(l => l >= 1 && l <= n)) return igual;

  // Solo cuentan las palabras propias de un único ítem de MP.
  const palabrasMP = itemsMP.map(i => RAICES(`${i.nombre || ''} ${i.descripcion || ''}`));
  const propias = palabrasMP.map((s, k) => [...s].filter(p => palabrasMP.every((o, j) => j === k || !o.has(p))));
  const itemDe = (texto: string): number | null => {
    const t = RAICES(texto);
    const puntos = propias.map(ps => ps.filter(p => t.has(p)).length);
    const max = Math.max(...puntos);
    return max > 0 && puntos.filter(x => x === max).length === 1 ? puntos.indexOf(max) + 1 : null;
  };

  const destino = new Map<number, number>();
  for (const l of lineas) {
    const k = itemDe(manifiesto.filter(m => (m.linea || 1) === l).map(m => m.descripcion).join(' '));
    if (k != null) destino.set(l, k);
  }
  if (destino.size !== n || new Set(destino.values()).size !== n) return igual;
  const cambios = lineas.filter(l => destino.get(l) !== l).map(l => ({
    de: l, a: destino.get(l)!, nombre: manifiesto.find(m => (m.linea || 1) === l)!.descripcion,
  }));
  if (!cambios.length) return igual;

  const confirmadas = new Set(porLinea.filter(p => itemDe(p.cita?.frase || '') === p.numero).map(p => p.numero));
  if (confirmadas.size !== n) return { estado: 'avisar', manifiesto, cambios };
  return {
    estado: 'corregida',
    manifiesto: manifiesto.map(m => ({ ...m, linea: destino.get(m.linea || 1)! })).sort((a, b) => a.linea - b.linea),
    cambios,
  };
}

// ── Tabla de las bases con un renglón por línea de Mercado Público ───────────────────────────
// CASO REAL (21-dic-2026, 3268-40-LE26, negocio 1953): las bases traen UN formulario con los 29 ítems numerados
// como las 29 líneas de MP, pero el lector de tablas los deja todos en «línea 1». El código descartaba la tabla por
// «degradar las líneas», la IA había listado solo 22 (faltaban 1 a 7) y la línea 4 (48 rollos de vinilo) se perdía
// sin aviso. Si la tabla tiene exactamente un renglón por línea de MP y las cantidades calzan una a una, el
// número de renglón ES el número de línea.
export function numerarTablaComoLineasMP<T extends { linea: number; descripcion: string; cantidad: number | null }>(
  items: T[],
  itemsMP: { cantidad?: number | null }[],
): T[] | null {
  const n = itemsMP.length;
  if (n < 2 || items.length < n) return null;
  if (new Set(items.map(i => i.linea || 1)).size !== 1) return null;
  // Una celda suelta («CANTIDAD:08 UNIDADES») que el lector tomó por producto no es un renglón.
  const limpios = items.filter(i => !/^\s*cantidad\s*:/i.test(i.descripcion || ''));
  if (limpios.length !== n) return null;
  const calzan = limpios.filter((it, k) => it.cantidad != null && Number(itemsMP[k]?.cantidad) === Number(it.cantidad)).length;
  if (calzan < n * 0.9) return null;
  return limpios.map((it, k) => ({ ...it, linea: k + 1 }));
}
