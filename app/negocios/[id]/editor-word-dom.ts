// Lo que el editor de Word hace sobre la hoja ya dibujada: marcar cada párrafo y cada run con su origen, y leer de vuelta
// solo lo que cambió. La otra mitad (escribirlo en el .docx) está en app/lib/anexos-word-editor.ts.
import type { ParrafoEditado, Parte, Tramo } from '@/app/lib/anexos-word-editor';

/** Lo que se usa del documento que arma docx-preview. */
interface Nodo { type: string; text?: string; name?: string; break?: string; className?: string; children?: Nodo[] }

const TEXTO = new Set(['text', 'tab']);
const esFijo = (run: Nodo) => !!run.children?.some(c => !TEXTO.has(c.type) && !(c.type === 'break' && c.break === 'textWrapping'));
const runsDe = (n: Nodo): Nodo[] => (n.children ?? []).flatMap(c => (c.type === 'run' ? [c] : c.type === 'paragraph' ? [] : runsDe(c)));
const sumar = (n: Nodo, clases: string) => { n.className = `${n.className ?? ''} ${clases}`.trim(); };

/** Antes de dibujar: pasa a clases los marcadores que puso el servidor (`lk-<id>-<runs>[v]`). */
export function marcarDocumento(n: Nodo) {
  for (const p of n.children ?? []) {
    // Word muestra los saltos y tabulaciones sueltos dentro de un texto como un espacio.
    if (p.type === 'text') p.text = p.text?.replace(/[\r\n\t]+/g, ' ');
    const marca = p.type === 'paragraph' && p.children?.find(c => c.type === 'bookmarkStart' && c.name?.startsWith('lk-'));
    if (marca) {
      p.children = p.children!.filter(c => c !== marca);
      const [, id, total, virtual] = marca.name!.match(/^lk-([0-9A-Fa-f]+)-(\d+)(v?)$/)!;
      const runs = runsDe(p);
      // Si no se ven los mismos runs que tiene el archivo, o trae un salto de hoja, ese párrafo se muestra pero no se edita.
      const seguro = runs.length === Number(total) && !runs.some(r => r.children?.some(c => c.type === 'break' && c.break === 'page'));
      sumar(p, `lk-p lk-p_${id}${seguro ? '' : ' lk-fijo'}`);
      runs.forEach((r, i) => sumar(r, virtual && i === runs.length - 1 ? 'lk-nuevo' : `lk-r_${id}_${i}${esFijo(r) ? ' lk-fijo' : ''}`));
    }
    marcarDocumento(p);
  }
}

interface Estilo { b: boolean; i: boolean; u: boolean; pt: number }
function estiloDe(el: Element, p: Element): Estilo {
  const c = getComputedStyle(el);
  let u = false;
  for (let e: Element | null = el; e && e !== p.parentElement; e = e.parentElement) u ||= getComputedStyle(e).textDecorationLine.includes('underline');
  return { b: Number(c.fontWeight) >= 600, i: c.fontStyle !== 'normal', u, pt: Math.round(parseFloat(c.fontSize) * 1.5) / 2 };
}
const ALINEAR: Record<string, Parte['alinear']> = { left: 'izquierda', start: 'izquierda', center: 'centro', right: 'derecha', end: 'derecha' };
export const alineacionDe = (p: Element) => ALINEAR[getComputedStyle(p).textAlign];

const origen = (el: Element) => el.closest<HTMLElement>('[data-r], .lk-nuevo');

/** La hoja recién dibujada queda editable y recuerda cómo venía. */
export class HojaWord {
  private inicial = new Map<string, string>();
  private estilos = new Map<string, Estilo>();
  private alinear = new Map<string, Parte['alinear']>();
  /** Un run vacío con la letra de cada párrafo: para lo que se escribe cuando se borró todo lo que había. */
  private moldes = new Map<string, HTMLElement>();

  constructor(readonly raiz: HTMLElement) {
    raiz.querySelectorAll<HTMLElement>('.lk-p, [class*="lk-r_"]').forEach(el => {
      const [, tipo, id, n] = el.className.match(/lk-(p|r)_([0-9A-Fa-f]+)(?:_(\d+))?/)!;
      if (tipo === 'p') el.dataset.p = id; else el.dataset.r = `${id}:${n}`;
    });
    raiz.querySelectorAll<HTMLElement>('br').forEach(br => { br.dataset.o = '1'; });
    raiz.querySelectorAll<HTMLElement>('.lk-fijo, .docx-tab-stop').forEach(el => { el.contentEditable = 'false'; });
    raiz.querySelectorAll<HTMLElement>('p.lk-fijo').forEach(el => { el.title = 'Esta parte no se puede editar aquí'; });
    for (const p of this.parrafos()) {
      const id = p.dataset.p!;
      this.alinear.set(id, alineacionDe(p));
      p.querySelectorAll<HTMLElement>('[data-r]:not(.lk-fijo), .lk-nuevo').forEach(r => {
        const texto = document.createTreeWalker(r, NodeFilter.SHOW_TEXT).nextNode();
        this.estilos.set(r.dataset.r ?? `:${id}`, estiloDe(texto?.parentElement ?? r, p));
        if (!this.moldes.has(id)) this.moldes.set(id, r.cloneNode(false) as HTMLElement);
      });
    }
    for (const p of this.parrafos()) this.inicial.set(p.dataset.p!, JSON.stringify([this.leer(p)]));
    raiz.querySelectorAll<HTMLElement>('article').forEach(a => { a.contentEditable = 'true'; a.spellcheck = false; });
  }

  private parrafos = () => [...this.raiz.querySelectorAll<HTMLElement>('article [data-p]:not(.lk-fijo)')];

  private leer(p: HTMLElement): Parte {
    const id = p.dataset.p!;
    const tramos: Tramo[] = [];
    let ultimo = this.moldes.get(id)?.dataset.r ?? null;
    const agregar = (t: string, el: Element) => {
      if (!t) return;
      const o = origen(el);
      if (o) ultimo = o.dataset.r ?? null;
      const base = this.estilos.get(ultimo ?? `:${id}`) ?? this.estilos.get(`:${id}`);
      const e = estiloDe(el, p);
      const tramo: Tramo = { r: ultimo, t };
      // Texto suelto en el párrafo, sin formato propio: hereda el del run, no se le fija nada.
      if (base && el !== p) {
        if (e.b !== base.b) tramo.b = e.b;
        if (e.i !== base.i) tramo.i = e.i;
        if (e.u !== base.u) tramo.u = e.u;
        if (Math.abs(e.pt - base.pt) >= 0.5) tramo.pt = e.pt;
      }
      const previo = tramos.at(-1);
      if (previo && JSON.stringify({ ...previo, t: '' }) === JSON.stringify({ ...tramo, t: '' })) previo.t += t;
      else tramos.push(tramo);
    };
    const recorrer = (n: Node) => {
      if (n instanceof Text) agregar(n.data.replace(/\u200B/g, '').replace(/[\r\n\t]+/g, ' '), n.parentElement!);
      else if (n instanceof HTMLElement) {
        if (n.classList.contains('docx-tab-stop')) agregar('\t', n.parentElement!);
        else if (n.classList.contains('lk-fijo')) return;
        else if (n instanceof HTMLBRElement) { if (n.dataset.o || !this.esRelleno(n, p)) agregar('\n', n.parentElement!); }
        else n.childNodes.forEach(recorrer);
      }
    };
    p.childNodes.forEach(recorrer);
    const a = alineacionDe(p);
    return { ...(a && a !== this.alinear.get(id) ? { alinear: a } : {}), tramos };
  }

  /** El <br> que el navegador deja al final para que el renglón vacío tenga alto: no es un salto de verdad. */
  private esRelleno(br: HTMLElement, p: HTMLElement) {
    const r = document.createRange();
    r.setStartAfter(br);
    r.setEnd(p, p.childNodes.length);
    return !r.toString().replace(/\u200B/g, '') && !r.cloneContents().querySelector('br');
  }

  /** Si se borró todo un párrafo, el navegador escribe el texto suelto: se envuelve con la letra que tenía. */
  adoptarTextoSuelto() {
    const sel = getSelection();
    const n = sel?.anchorNode;
    const p = n?.parentElement;
    if (!(n instanceof Text) || !p?.dataset.p || !this.moldes.has(p.dataset.p)) return;
    const donde = sel!.anchorOffset;
    const run = this.moldes.get(p.dataset.p)!.cloneNode(false) as HTMLElement;
    n.replaceWith(run);
    run.append(n);
    sel!.collapse(n, donde);
  }

  cambios(): ParrafoEditado[] {
    const ahora = new Map<string, Parte[]>();
    for (const p of this.parrafos()) ahora.set(p.dataset.p!, [...ahora.get(p.dataset.p!) ?? [], this.leer(p)]);
    return [...this.inicial].flatMap(([id, antes]) => {
      const partes = ahora.get(id) ?? [];
      return JSON.stringify(partes) === antes ? [] : [{ id, partes }];
    });
  }

  /** El párrafo más cercano a un punto de la pantalla: ahí se ancla la firma. De uno partido con Enter, el primero. */
  parrafoCerca(x: number, y: number): HTMLElement | null {
    const vistos = new Set<string>();
    let mejor: HTMLElement | null = null, menor = Infinity;
    for (const p of this.raiz.querySelectorAll<HTMLElement>('article [data-p]')) {
      if (vistos.has(p.dataset.p!)) continue;
      vistos.add(p.dataset.p!);
      const r = p.getBoundingClientRect();
      if (!r.width) continue;
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < menor) { menor = d; mejor = p; }
    }
    return mejor;
  }
}

/** La columna de Word donde está el párrafo: el interior de la celda o de la hoja. */
export function columnaDe(p: HTMLElement) {
  const caja = p.parentElement!;
  const c = getComputedStyle(caja);
  const izq = parseFloat(c.paddingLeft) + parseFloat(c.borderLeftWidth);
  return { izq: caja.getBoundingClientRect().left + izq, ancho: caja.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) };
}

/** Borrar o escribir encima de una selección que cruza celdas o tablas desarma el formulario. */
export function rompeTabla(e: InputEvent): boolean {
  return e.getTargetRanges().some(s => {
    const lugar = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest('td, article');
    if (lugar(s.startContainer) !== lugar(s.endContainer)) return true;
    const r = document.createRange();
    r.setStart(s.startContainer, s.startOffset);
    r.setEnd(s.endContainer, s.endOffset);
    return !!r.cloneContents().querySelector('table, tr, td');
  });
}
