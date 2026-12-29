'use client';

// Editar un borrador Word viéndolo como en Word: se escribe sobre la hoja y la firma o el timbre se arrastran y se agrandan
// con el mouse. Solo viajan los cambios; el servidor los pone en el .docx original (app/lib/anexos-word-editor.ts).
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { IconAlignCenter, IconAlignLeft, IconAlignRight, IconArrowBackUp, IconArrowForwardUp, IconBold, IconItalic, IconUnderline } from '@tabler/icons-react';
import { useToast } from '@/app/components/ui/toast';
import { Boton } from '@/app/components/ui/kit/Boton';
import type { BorradorEditable, ImagenEmpresa } from '@/app/lib/anexos-claude-editor';
import type { EdicionWord } from '@/app/lib/anexos-word-editor';
import { HojaWord, alineacionDe, columnaDe, marcarDocumento, rompeTabla } from './editor-word-dom';
import { PonerSello } from './PonerSello';

type Word = Extract<BorradorEditable, { tipo: 'word' }>;
export interface ManejoWord { obtener: () => EdicionWord }
/** Firma o timbre sobre la hoja. (x, y) se mide desde la columna y el borde de arriba de su párrafo, igual que en Word. */
interface Sello { k: number; r?: string; imagen?: string; src: string; p: HTMLElement; x: number; y: number; ancho: number; alto: number; tocado: boolean; hueco?: HTMLElement }

const OPCIONES = { className: 'docx', experimental: true, ignoreLastRenderedPageBreak: false };
// Los estilos de la app no entran a la hoja: ahí manda solo el documento.
const CSS = `
:where(.lk-word .docx-wrapper, .lk-word .docx-wrapper *) { all: revert }
.lk-word .docx-wrapper { background: #e2e8f0; padding: 20px; width: max-content; min-width: 100%; box-sizing: border-box }
.lk-word .docx-wrapper > section.docx { box-shadow: 0 1px 4px rgb(15 23 42 / .2); margin-bottom: 20px }
.lk-word .docx { hyphens: manual }
.lk-word .docx p { white-space: pre-wrap }
.lk-word article { outline: none }
.lk-word p.lk-fijo { cursor: not-allowed }`;
const COMANDOS = new Set(['formatBold', 'formatItalic', 'formatUnderline', 'formatJustifyLeft', 'formatJustifyCenter', 'formatJustifyRight', 'historyUndo', 'historyRedo']);
const MUY_GRANDE = '[style*="xxx-large"]';

function BotonBarra({ rotulo, listo, activo, hacer, children }: { rotulo: string; listo: boolean; activo?: boolean; hacer: () => void; children: React.ReactNode }) {
  // onMouseDown: que el clic no le quite la selección a la hoja.
  return (
    <button type="button" aria-label={rotulo} title={rotulo} aria-pressed={activo} disabled={!listo} onMouseDown={e => e.preventDefault()} onClick={hacer}
      className={`grid h-8 w-8 place-items-center rounded-lg text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 disabled:opacity-50 ${activo
        ? 'bg-marca-suave text-marca dark:bg-teal-950' : 'text-tinta-2 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{children}</button>
  );
}

export function EditorWord({ datos, alCambiar, ref }: { datos: Word; alCambiar: () => void; ref: Ref<ManejoWord> }) {
  const toast = useToast();
  const [lista, setLista] = useState(false);
  const [sellos, setSellos] = useState<Sello[]>([]);
  const [elegido, setElegido] = useState<number | null>(null);
  const [letra, setLetra] = useState({ b: false, i: false, u: false, pt: 0, alinear: '' });
  const rueda = useRef<HTMLDivElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const papel = useRef<HTMLDivElement>(null);
  const hoja = useRef<HojaWord | null>(null);
  const quitados = useRef<string[]>([]);
  const cajas = useRef(new Map<number, HTMLDivElement>());
  const siguiente = useRef(1);
  const tamPendiente = useRef<number | null>(null);
  const mano = useRef<{ k: number; modo: 'mover' | 'agrandar'; x: number; y: number; s: Sello } | null>(null);

  useEffect(() => {
    let vigente = true;
    const donde = papel.current!;
    (async () => {
      const { parseAsync, renderDocument } = await import('docx-preview');
      const doc = await parseAsync(Uint8Array.from(atob(datos.docx), c => c.charCodeAt(0)), OPCIONES);
      marcarDocumento(doc.documentPart.body);
      const nodos = await renderDocument(doc, OPCIONES);
      if (!vigente) return;
      donde.replaceChildren(...nodos);
      await Promise.all([...donde.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
      // La ventana entra con una animación que la agranda: medir antes daría posiciones corridas.
      await Promise.all(donde.closest('.modal-in')?.getAnimations().map(a => a.finished.catch(() => {})) ?? []);
      if (!vigente) return;
      hoja.current = new HojaWord(donde);
      setSellos(datos.sellos.flatMap(s => {
        const run = donde.querySelector<HTMLElement>(`[data-r="${s.r}"]`);
        const img = run?.querySelector('img');
        const p = run?.closest<HTMLElement>('[data-p]');
        if (!run || !img || !p) return [];
        const col = columnaDe(p);
        const base = { k: siguiente.current++, r: s.r, src: img.src, p, ancho: s.ancho, alto: s.alto, tocado: false };
        if (s.y === undefined) { // va dentro del renglón: ocupa lugar hasta que se mueva
          const m = img.getBoundingClientRect();
          run.style.visibility = 'hidden';
          return [{ ...base, x: m.left - col.izq, y: m.top - p.getBoundingClientRect().top, hueco: run }];
        }
        run.style.display = 'none';
        const libre = col.ancho - s.ancho;
        const x = typeof s.x === 'number' ? s.x : s.x === 'center' ? libre / 2 : s.x === 'right' ? libre : 0;
        return [{ ...base, x, y: s.y }];
      }));
      document.execCommand('defaultParagraphSeparator', false, 'p');
      document.execCommand('styleWithCSS', false, 'true');
      setLista(true);
    })().catch(e => { console.error('[editor-word]', e); if (vigente) toast.error('No se pudo mostrar el Word', 'Descárgalo para editarlo.'); });
    return () => { vigente = false; donde.replaceChildren(); hoja.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se dibuja una vez por borrador
  }, [datos]);

  /** Deja cada firma junto a su párrafo, que se corre al escribir. */
  const acomodar = useCallback(() => {
    if (!caja.current) return;
    const c = caja.current.getBoundingClientRect();
    for (const s of sellos) {
      const el = cajas.current.get(s.k);
      if (!el || !s.p.isConnected) continue;
      el.style.left = `${columnaDe(s.p).izq - c.left + s.x}px`;
      el.style.top = `${s.p.getBoundingClientRect().top - c.top + s.y}px`;
    }
  }, [sellos]);
  useLayoutEffect(acomodar);
  useEffect(() => {
    const o = new ResizeObserver(acomodar);
    o.observe(papel.current!);
    return () => o.disconnect();
  }, [acomodar]);

  /** Vuelve a anclar la firma al párrafo que le queda más cerca, sin moverla en la pantalla. */
  const anclar = useCallback((s: Sello): Sello => {
    const el = cajas.current.get(s.k)?.getBoundingClientRect();
    const p = el && hoja.current?.parrafoCerca(el.left + el.width / 2, el.bottom - 4);
    return p ? { ...s, p, x: el.left - columnaDe(p).izq, y: el.top - p.getBoundingClientRect().top, tocado: true } : s;
  }, []);

  useImperativeHandle(ref, () => ({
    obtener: () => ({
      parrafos: hoja.current?.cambios() ?? [],
      quitar: quitados.current,
      // Si se borró el párrafo donde estaba, se ancla al vecino.
      poner: sellos.map(s => (s.p.isConnected ? s : anclar(s))).filter(s => s.tocado)
        .map(({ r, imagen, p, x, y, ancho, alto }) => ({ r, imagen, id: p.dataset.p!, x, y, ancho, alto })),
    }),
  }), [sellos, anclar]);

  const cambiarSello = (k: number, c: Partial<Sello>) => { setSellos(l => l.map(s => (s.k === k ? { ...s, ...c, tocado: true } : s))); alCambiar(); };
  const quitarSello = (s: Sello) => {
    if (s.r) quitados.current.push(s.r);
    if (s.hueco) s.hueco.style.display = 'none';
    setSellos(l => l.filter(x => x.k !== s.k));
    setElegido(null);
    alCambiar();
  };
  const agregarSello = (i: ImagenEmpresa, proporcion: number) => {
    const v = rueda.current!.getBoundingClientRect();
    const [ancho, x, y] = [i.tipo === 'firma' ? 170 : 130, v.left + v.width / 2, v.top + v.height / 2];
    const p = hoja.current?.parrafoCerca(x, y);
    if (!p) return;
    const k = siguiente.current++;
    setSellos(l => [...l, {
      k, imagen: i.clave, src: i.src, p, ancho, alto: ancho * proporcion, tocado: true,
      x: x - ancho / 2 - columnaDe(p).izq, y: y - ancho * proporcion / 2 - p.getBoundingClientRect().top,
    }]);
    setElegido(k);
    alCambiar();
  };

  const alTomar = (e: React.PointerEvent<HTMLElement>, s: Sello, modo: 'mover' | 'agrandar') => {
    e.preventDefault();
    e.stopPropagation();
    setElegido(s.k);
    cajas.current.get(s.k)?.focus();
    mano.current = { k: s.k, modo, x: e.clientX, y: e.clientY, s };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const alMover = (e: React.PointerEvent) => {
    const m = mano.current;
    if (!m) return;
    const [dx, dy] = [e.clientX - m.x, e.clientY - m.y];
    if (!dx && !dy) return;
    if (m.s.hueco && m.s.hueco.style.display !== 'none') { // deja de ocupar lugar en el renglón: la hoja se acomoda sola
      const antes = m.s.p.getBoundingClientRect();
      m.s.hueco.style.display = 'none';
      m.s = { ...m.s, y: m.s.y + antes.top - m.s.p.getBoundingClientRect().top };
    }
    if (m.modo === 'mover') cambiarSello(m.k, { x: m.s.x + dx, y: m.s.y + dy });
    else {
      const ancho = Math.max(24, m.s.ancho + dx);
      cambiarSello(m.k, { x: m.s.x, y: m.s.y, ancho, alto: ancho * m.s.alto / m.s.ancho });
    }
  };
  const alSoltar = () => {
    const m = mano.current;
    mano.current = null;
    if (m) setSellos(l => l.map(s => (s.k === m.k && s.tocado ? anclar(s) : s)));
  };
  const conTeclas = (e: React.KeyboardEvent, s: Sello) => {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); quitarSello(s); return; }
    const paso = e.shiftKey ? 10 : 1;
    const d = ({ ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, -paso], ArrowDown: [0, paso] } as Record<string, number[]>)[e.key];
    if (d) { e.preventDefault(); cambiarSello(s.k, { x: s.x + d[0], y: s.y + d[1] }); }
  };

  // ── Texto ──
  const tamanoNuevo = () => papel.current!.querySelectorAll<HTMLElement>(MUY_GRANDE).forEach(el => { el.style.fontSize = `${tamPendiente.current}pt`; });
  const orden = (comando: string, valor?: string) => { document.execCommand(comando, false, valor); leerLetra(); };
  const cambiarTamano = (cuanto: number) => {
    if (!letra.pt) return;
    // El navegador solo conoce siete tamaños: se marca con el más grande y se cambia por los puntos exactos.
    tamPendiente.current = Math.min(72, Math.max(4, letra.pt + cuanto));
    document.execCommand('fontSize', false, '7');
    tamanoNuevo();
    leerLetra();
  };
  const leerLetra = useCallback(() => {
    const n = getSelection()?.focusNode;
    const el = n instanceof Element ? n : n?.parentElement;
    const p = el?.closest<HTMLElement>('[data-p]');
    if (!el || !p || !papel.current?.contains(p)) return;
    setLetra({
      b: document.queryCommandState('bold'), i: document.queryCommandState('italic'), u: document.queryCommandState('underline'),
      pt: Math.round(parseFloat(getComputedStyle(el).fontSize) * 1.5) / 2, alinear: alineacionDe(p) ?? '',
    });
  }, []);
  useEffect(() => {
    document.addEventListener('selectionchange', leerLetra);
    return () => document.removeEventListener('selectionchange', leerLetra);
  }, [leerLetra]);

  // `beforeinput` nativo: el de React no trae el tipo de cambio ni el rango afectado.
  const avisar = useRef({ toast, alCambiar, acomodar });
  useEffect(() => { avisar.current = { toast, alCambiar, acomodar }; });
  useEffect(() => {
    const el = papel.current!;
    const antes = (e: InputEvent) => {
      const permitido = /^(insert(Text|Paragraph|LineBreak|CompositionText|ReplacementText)|delete)/.test(e.inputType) || COMANDOS.has(e.inputType) || e.inputType === 'formatFontSize';
      if (!permitido) { e.preventDefault(); return; }
      if (!/^(insert|delete)/.test(e.inputType) || e.inputType === 'insertCompositionText' || !rompeTabla(e)) return;
      e.preventDefault();
      if (!getSelection()?.isCollapsed) avisar.current.toast.info('Selecciona dentro de una sola celda', 'Así no se desarma la tabla del organismo.');
    };
    const despues = () => {
      if (tamPendiente.current && el.querySelector(MUY_GRANDE)) tamanoNuevo();
      hoja.current?.adoptarTextoSuelto();
      avisar.current.alCambiar();
      avisar.current.acomodar();
    };
    const pegar = (e: ClipboardEvent) => { // solo el texto: la letra la pone el anexo
      e.preventDefault();
      const t = e.clipboardData?.getData('text/plain').replace(/\r/g, '');
      if (t) document.execCommand('insertText', false, t);
    };
    const enlace = (e: MouseEvent) => { if ((e.target as Element).closest('a')) e.preventDefault(); };
    el.addEventListener('beforeinput', antes);
    el.addEventListener('input', despues);
    el.addEventListener('paste', pegar);
    el.addEventListener('click', enlace);
    return () => { el.removeEventListener('beforeinput', antes); el.removeEventListener('input', despues); el.removeEventListener('paste', pegar); el.removeEventListener('click', enlace); };
  }, []);

  const ic = { size: 18, stroke: 1.75 };
  const sello = sellos.find(s => s.k === elegido);

  return (
    <div className="space-y-2">
      <style>{CSS}</style>
      <div className="flex items-center gap-x-3 gap-y-2 flex-wrap" role="toolbar" aria-label="Formato">
        <div className="flex">
          <BotonBarra rotulo="Deshacer" listo={lista} hacer={() => orden('undo')}><IconArrowBackUp {...ic} /></BotonBarra>
          <BotonBarra rotulo="Rehacer" listo={lista} hacer={() => orden('redo')}><IconArrowForwardUp {...ic} /></BotonBarra>
        </div>
        <div className="flex">
          <BotonBarra rotulo="Negrita" listo={lista} hacer={() => orden('bold')} activo={letra.b}><IconBold {...ic} /></BotonBarra>
          <BotonBarra rotulo="Cursiva" listo={lista} hacer={() => orden('italic')} activo={letra.i}><IconItalic {...ic} /></BotonBarra>
          <BotonBarra rotulo="Subrayado" listo={lista} hacer={() => orden('underline')} activo={letra.u}><IconUnderline {...ic} /></BotonBarra>
        </div>
        <div className="flex items-center">
          <BotonBarra rotulo="Letra más chica" listo={lista} hacer={() => cambiarTamano(-1)}>A−</BotonBarra>
          <span className="w-9 text-center text-[13px] tabular-nums text-tinta-2 dark:text-slate-300" title="Tamaño de letra">{letra.pt ? String(letra.pt).replace('.', ',') : '—'}</span>
          <BotonBarra rotulo="Letra más grande" listo={lista} hacer={() => cambiarTamano(1)}>A+</BotonBarra>
        </div>
        <div className="flex">
          <BotonBarra rotulo="A la izquierda" listo={lista} hacer={() => orden('justifyLeft')} activo={letra.alinear === 'izquierda'}><IconAlignLeft {...ic} /></BotonBarra>
          <BotonBarra rotulo="Al centro" listo={lista} hacer={() => orden('justifyCenter')} activo={letra.alinear === 'centro'}><IconAlignCenter {...ic} /></BotonBarra>
          <BotonBarra rotulo="A la derecha" listo={lista} hacer={() => orden('justifyRight')} activo={letra.alinear === 'derecha'}><IconAlignRight {...ic} /></BotonBarra>
        </div>
        {lista && <PonerSello imagenes={datos.imagenes} alPoner={agregarSello} />}
        {sello && <Boton variante="peligro" tamano="sm" onClick={() => quitarSello(sello)}>Quitar imagen</Boton>}
      </div>
      <p className="text-xs text-tinta-2 dark:text-slate-400">Haz clic en la hoja y escribe. Arrastra la firma o el timbre para moverlos y tira de la esquina para cambiar el tamaño.</p>
      <div ref={rueda} className="h-[calc(92vh-17rem)] min-h-[320px] overflow-auto rounded-lg border border-linea bg-slate-200 dark:border-slate-700">
        {!lista && <p className="py-10 text-center text-sm text-slate-600">Abriendo el Word…</p>}
        <div ref={caja} className={`relative w-max min-w-full ${lista ? '' : 'invisible'}`} onPointerDown={() => setElegido(null)}>
          <div ref={papel} className="lk-word" />
          {sellos.map(s => (
            <div key={s.k} ref={el => { if (el) cajas.current.set(s.k, el); else cajas.current.delete(s.k); }} role="button" tabIndex={0} aria-label="Firma o timbre: arrastra para mover"
              className={`absolute z-10 cursor-move touch-none outline-marca focus:outline-2 ${s.k === elegido ? 'outline-2' : 'hover:outline-1'}`} style={{ width: s.ancho, height: s.alto }}
              onPointerDown={e => alTomar(e, s, 'mover')} onPointerMove={alMover} onPointerUp={alSoltar} onPointerCancel={alSoltar} onFocus={() => setElegido(s.k)} onKeyDown={e => conTeclas(e, s)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen en memoria */}
              <img src={s.src} alt="" draggable={false} className="pointer-events-none h-full w-full max-w-none" />
              {s.k === elegido && <span aria-hidden onPointerDown={e => alTomar(e, s, 'agrandar')}
                className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize touch-none rounded-full border-2 border-white bg-marca shadow" />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
