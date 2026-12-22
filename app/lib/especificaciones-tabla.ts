// app/lib/especificaciones-tabla.ts
// MEDIDA DE CADA PRODUCTO DESDE LA TABLA TÉCNICA (1274285-66-L126, 21-dic-2026): el anexo económico pedía «Tornillos» siete
// veces y la medida («Tornillos concreto de 8"») solo estaba en la columna «Especificaciones Técnicas» del anexo técnico.
// Sin ella no se puede cotizar, y al cruzar por nombre todos quedaban con la medida del último. Puro: sin IA ni base de datos.

export interface FilaEspecificada { nombre: string; cantidad: number | null; especificacion: string }

const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const texto = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const RE_ESPEC = /^especificaci|^caracteristica|^descripcion tecnica/;
const RE_NOMBRE = /insumo|equipo|producto|articulo|material|^nombre|^detalle$|^descripcion$/;
const RE_CANTIDAD = /^cant/;

/** Filas de las tablas que tienen producto, cantidad Y especificación en columnas separadas. Una lista por tabla. */
export function tablasConEspecificacion(textos: string[]): FilaEspecificada[][] {
  const tablas: FilaEspecificada[][] = [];
  for (const t of textos) {
    let col: { n: number; c: number; e: number; total: number } | null = null, actual: FilaEspecificada[] = [];
    for (const tr of t.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
      const celdas = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m => texto(m[1]));
      const cab = celdas.map(plano);
      const e = cab.findIndex(x => RE_ESPEC.test(x)), n = cab.findIndex((x, i) => i !== e && RE_NOMBRE.test(x)), c = cab.findIndex(x => RE_CANTIDAD.test(x));
      if (c >= 0 && n >= 0) { col = e >= 0 ? { n, c, e, total: celdas.length } : null; actual = []; if (col) tablas.push(actual); continue; }
      // La fila puede traer más celdas que el encabezado («CUMPLE SI/NO» partido en dos), nunca menos.
      if (!col || celdas.length < col.total || celdas.length > col.total + 2 || !celdas[col.n] || !celdas[col.e]) continue;
      const cant = /^\D*(\d+(?:[.,]\d+)?)/.exec(celdas[col.c]);
      actual.push({ nombre: celdas[col.n], cantidad: cant ? Number(cant[1].replace(',', '.')) : null, especificacion: celdas[col.e] });
    }
  }
  return tablas.filter(x => x.length >= 3);
}

/** La especificación de cada producto de la lista, o null. Los de igual nombre se reparten por orden, y solo si la tabla trae los
 *  mismos (igual número de veces y mismas cantidades): ante la duda no se asigna nada. */
export function especificacionPorProducto(lista: { nombre: string; cantidad: number | null }[], tablas: FilaEspecificada[][]): (string | null)[] {
  let mejor: (string | null)[] = lista.map(() => null), puntos = 0;
  for (const tabla of tablas) {
    const res: (string | null)[] = lista.map(() => null);
    for (const k of new Set(lista.map(x => plano(x.nombre)))) {
      const mios = lista.map((x, i) => ({ x, i })).filter(y => plano(y.x.nombre) === k), suyas = tabla.filter(f => plano(f.nombre) === k);
      if (mios.length !== suyas.length || mios.some((y, j) => y.x.cantidad != null && suyas[j].cantidad != null && y.x.cantidad !== suyas[j].cantidad)) continue;
      mios.forEach((y, j) => { res[y.i] = suyas[j].especificacion; });
    }
    const p = res.filter(Boolean).length;
    if (p > puntos) { mejor = res; puntos = p; }
  }
  return puntos >= lista.length * 0.6 ? mejor : lista.map(() => null);
}

/** «Tornillos» + «Tornillos concreto de 8"» → «Tornillos concreto de 8"»; «Perfil Metálico» + «Perfil 75x75x2» → «Perfil Metálico: Perfil 75x75x2».
 *  Un nombre que ya trae medidas, o una especificación larga, se deja tal cual. */
export function nombreConMedida(nombre: string, especificacion: string): string {
  if (/\d/.test(nombre) || especificacion.length > 90 || plano(nombre) === plano(especificacion)) return nombre;
  const e = new Set(plano(especificacion).split(' '));
  return plano(nombre).split(' ').every(w => e.has(w)) ? especificacion : `${nombre}: ${especificacion}`;
}
