// Validación del costeo contra los DOCUMENTOS de la licitación (16-dic-2026, pedido del dueño). Cruza el costeo
// con lo que costeo-validacion-fuentes.ts leyó (sin IA) del anexo económico y de las bases técnicas:
// qué falta, qué cantidad no coincide y qué no aparece. Si no logra leer una lista confiable lo dice
// («sin validar»): nunca da por bueno lo que no pudo comprobar. Puro, se prueba aparte.
import type { EstadoCosteoEditor } from '@/app/lib/costeo-editor-fusion';

export interface ItemDocumento { linea: number | null; nombre: string; cantidad: number }
export interface FuenteDocumento { documento: string; items: ItemDocumento[] }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function puntaje(fila: string, doc: string): number {
  const a = norm(fila), corto = norm(fila.split(' - ')[0]), b = norm(doc);
  if (!a || !b) return 0;
  if (a === b || corto === b) return 3;
  if (a.length >= 12 && a.replace(/ /g, '') === b.replace(/ /g, '')) return 3; // solo cambian los espacios («RH90%aRH99%»)
  const [c, l] = corto.length <= b.length ? [corto, b] : [b, corto];
  // Prefijo de palabras completas; si lo que sobra trae números («Silla N°5» contra «Silla»), no es el mismo.
  if (c.length >= 8 && l.startsWith(c + ' ') && !/\d/.test(l.slice(c.length))) return 2;
  return casiIgual(corto, b) ? 1 : 0;
}

// Mismo producto mal tipeado («MARTIN REFLEJO» / «MARTILLO REFLEJO», «RIÑON ACERO» / «RIÑON DE ACERO»):
// a lo más 2 letras de diferencia sin contar «de» ni plurales, y con los mismos números.
function casiIgual(a: string, b: string): boolean {
  const limpio = (s: string) => s.split(' ').filter(w => !/^(de|del|la|el)$/.test(w)).map(w => w.replace(/(?<=\w{3})s$/, '')).join(' ');
  const x = limpio(a), y = limpio(b);
  if (x.length < 10 || Math.abs(x.length - y.length) > 2 || x.replace(/\D+/g, ' ') !== y.replace(/\D+/g, ' ')) return false;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length] <= 2;
}

export interface ResultadoValidacion {
  estado: 'cuadra' | 'diferencias' | 'sin_validar';
  documentos: string[];
  comprobados: number;
  total: number;
  faltan: ItemDocumento[];
  cantidadDistinta: { nombre: string; linea: number | null; documento: number; costeo: number; fuente: string }[];
  noAparecen: string[];
}

interface Fila { detalle: string; cantidad: number; linea: number | null }

function cruzar(filas: Fila[], fuente: FuenteDocumento) {
  // La línea solo exige coincidir si las dos partes separan líneas.
  const conLineas = new Set(fuente.items.map(i => i.linea)).size > 1 && new Set(filas.map(f => f.linea)).size > 1;
  const pares: { i: number; j: number; p: number }[] = [];
  fuente.items.forEach((it, i) => filas.forEach((f, j) => {
    if (conLineas && it.linea != null && f.linea != null && it.linea !== f.linea) return;
    const p = puntaje(f.detalle, it.nombre);
    if (p) pares.push({ i, j, p: p * 2 + (f.cantidad === it.cantidad ? 1 : 0) });
  }));
  pares.sort((a, b) => b.p - a.p);
  const itemDe = new Map<number, number>(), usados = new Set<number>();
  for (const x of pares) if (!itemDe.has(x.j) && !usados.has(x.i)) { itemDe.set(x.j, x.i); usados.add(x.i); }
  return { fuente, itemDe, usados };
}

export function validarCosteo(estado: EstadoCosteoEditor, fuentes: FuenteDocumento[] | null | undefined): ResultadoValidacion {
  const filas: Fila[] = (estado.grupos || []).flatMap(g => (g.filas || []).map(f => ({ f, linea: f.lineaReal ?? g.linea ?? null })))
    .filter(x => x.f.detalle?.trim() && !x.f.esCostoAdicional && !x.f.agregadoPorCompras)
    .map(x => ({ detalle: x.f.detalle, cantidad: Number(x.f.cantidad) || 0, linea: x.linea }));
  const vacio: ResultadoValidacion = { estado: 'sin_validar', documentos: [], comprobados: 0, total: filas.length, faltan: [], cantidadDistinta: [], noAparecen: [] };
  if (!filas.length) return vacio;

  // Sirve como referencia la lectura que de verdad es la lista de este costeo: contiene el 60 % de las filas. Del
  // documento basta que calce el 30 %: un costeo MUY incompleto (78 de 208) tiene que salir «faltan», no «sin validar».
  const buenas = (fuentes ?? []).map(f => cruzar(filas, f))
    .filter(c => c.usados.size >= c.fuente.items.length * 0.3 && c.usados.size >= filas.length * 0.6)
    .sort((a, b) => b.usados.size - a.usados.size || b.fuente.items.length - a.fuente.items.length);
  if (!buenas.length) return vacio;

  const principal = buenas[0];
  // Un segundo documento solo puede contradecir si se leyó bien: coincide con el costeo en 8 de cada 10 cantidades.
  const fiable = (c: ReturnType<typeof cruzar>) => [...c.itemDe].filter(([j, i]) => filas[j].cantidad === c.fuente.items[i].cantidad).length >= c.itemDe.size * 0.8;
  const porDoc = [principal, ...buenas.slice(1).filter(c => c.fuente.documento !== principal.fuente.documento && fiable(c))
    .filter((c, k, l) => l.findIndex(o => o.fuente.documento === c.fuente.documento) === k)];
  const faltan = principal.fuente.items.filter((_, i) => !principal.usados.has(i));
  const cantidadDistinta: ResultadoValidacion['cantidadDistinta'] = [];
  const noAparecen: string[] = [];
  let comprobados = 0;
  filas.forEach((f, j) => {
    let vista = false, mal = false;
    for (const c of porDoc) {
      const i = c.itemDe.get(j);
      if (i == null) continue;
      vista = true;
      const it = c.fuente.items[i];
      if (it.cantidad !== f.cantidad) {
        mal = true;
        cantidadDistinta.push({ nombre: f.detalle.split(' - ')[0], linea: f.linea, documento: it.cantidad, costeo: f.cantidad, fuente: c.fuente.documento });
      }
    }
    if (!vista) noAparecen.push(f.detalle.split(' - ')[0]);
    else if (!mal) comprobados++;
  });
  return {
    estado: faltan.length || cantidadDistinta.length || noAparecen.length ? 'diferencias' : 'cuadra',
    documentos: porDoc.map(c => c.fuente.documento), comprobados, total: filas.length, faltan, cantidadDistinta, noAparecen,
  };
}

/** Lo que se muestra arriba del costeo. «ok» solo cuando TODO se pudo comprobar contra un documento. */
export function resumenValidacion(v: ResultadoValidacion): { nivel: 'ok' | 'error' | 'sin_validar'; titulo: string; lineas: string[] } {
  if (v.estado === 'sin_validar') return {
    nivel: 'sin_validar', titulo: 'Sin validar contra las bases: compara productos y cantidades a mano',
    lineas: [],
  };
  const doc = v.documentos.join(' y ');
  if (v.estado === 'cuadra') return { nivel: 'ok', titulo: `Validado: ${v.comprobados} de ${v.total} productos y cantidades cuadran con ${doc}`, lineas: [] };
  const L = (n: number | null) => (n == null ? '' : `Línea ${n} · `);
  return {
    nivel: 'error',
    titulo: `El costeo NO cuadra con ${doc}: corrige antes de cotizar`,
    lineas: [
      ...v.faltan.map(f => `FALTA: ${L(f.linea)}${f.nombre} (${f.cantidad})`),
      ...v.cantidadDistinta.map(c => `CANTIDAD: ${L(c.linea)}${c.nombre}: el documento pide ${c.documento} y el costeo tiene ${c.costeo} (${c.fuente})`),
      ...v.noAparecen.map(n => `NO ESTÁ EN EL DOCUMENTO: ${n}`),
    ],
  };
}
