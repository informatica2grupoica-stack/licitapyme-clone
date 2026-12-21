'use client';

// Editar un borrador de Claude: en PDF se mueven y corrigen los textos, la firma y el timbre sobre la hoja;
// en Word y Excel se corrige párrafo por párrafo o celda por celda. Guardar crea un borrador nuevo.
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import type { BorradorEditable, Casilla } from '@/app/lib/anexos-claude-editor';
import type { SelloPdf, TextoPdf } from '@/app/lib/anexos-claude-pdf';

/** Ancho de la hoja en las unidades en que se guardan las posiciones (igual que en el servidor). */
const ANCHO = 1000;
const CAMPO = 'h-9 rounded-lg border border-linea bg-white px-3 text-sm text-tinta focus:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100';

type Marca = ({ clase: 'texto' } & TextoPdf) | ({ clase: 'sello' } & SelloPdf);
type Pdf = Extract<BorradorEditable, { tipo: 'pdf' }>;

export function EditorBorrador({ negocioId, borrador, onClose, onGuardado }: {
  negocioId: number; borrador: { nombre: string; url: string }; onClose: () => void; onGuardado: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [datos, setDatos] = useState<BorradorEditable | null>(null);
  const [marcas, setMarcas] = useState<Marca[]>([]);
  const [cambios, setCambios] = useState<Record<string, string>>({});
  const [tocado, setTocado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const ruta = `/api/negocios/${negocioId}/anexos-claude/editor`;

  useEffect(() => {
    let vigente = true;
    fetch(`${ruta}?url=${encodeURIComponent(borrador.url)}`, { cache: 'no-store' })
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Intenta de nuevo.'); return d as BorradorEditable; })
      .then(d => {
        if (!vigente) return;
        setDatos(d);
        if (d.tipo === 'pdf') setMarcas([...d.textos.map(t => ({ clase: 'texto' as const, ...t })), ...d.sellos.map(s => ({ clase: 'sello' as const, ...s }))]);
      })
      .catch(e => { if (vigente) { toast.error('No se pudo abrir', (e as Error).message); onClose(); } });
    return () => { vigente = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se carga una vez por borrador
  }, [borrador.url]);

  const cerrar = async () => {
    if (!tocado || await confirm({ titulo: '¿Cerrar sin guardar?', mensaje: 'Los cambios se pierden.', confirmarLabel: 'Cerrar', peligro: true })) onClose();
  };

  const guardar = async () => {
    setGuardando(true);
    try {
      const cuerpo = datos?.tipo === 'pdf'
        ? { textos: marcas.filter(m => m.clase === 'texto'), sellos: marcas.filter(m => m.clase === 'sello') }
        : { cambios: Object.entries(cambios).map(([id, texto]) => ({ id, texto })) };
      const res = await fetch(ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: borrador.url, ...cuerpo }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Intenta de nuevo.');
      toast.success('Borrador guardado', 'Quedó como un borrador nuevo.');
      onGuardado();
      onClose();
    } catch (e) { toast.error('No se pudo guardar', (e as Error).message); }
    finally { setGuardando(false); }
  };

  return (
    <Modal open onClose={cerrar} size="xl" title="Editar borrador" subtitle={borrador.nombre.replace(/^BORRADOR_CLAUDE_\d+_/, '').replace(/_+/g, ' ')}
      footer={<div className="flex justify-end gap-2">
        <Boton variante="secundario" onClick={cerrar}>Cancelar</Boton>
        <Boton onClick={guardar} disabled={!tocado || guardando}>{guardando ? 'Guardando…' : 'Guardar como nuevo'}</Boton>
      </div>}>
      <div className="px-5 py-4 overflow-y-auto">
        {!datos ? <p className="text-sm text-tinta-2 py-10 text-center">Abriendo el archivo…</p>
          : datos.tipo === 'pdf'
            ? <Hojas datos={datos} marcas={marcas} setMarcas={m => { setMarcas(m); setTocado(true); }} />
            : <Casillas casillas={datos.casillas} cambios={cambios} excel={datos.tipo === 'excel'} alCambiar={(c, v) => {
              setCambios(prev => { const n = { ...prev }; if (v === c.texto) delete n[c.id]; else n[c.id] = v; return n; });
              setTocado(true);
            }} />}
      </div>
    </Modal>
  );
}

function Hojas({ datos, marcas, setMarcas }: { datos: Pdf; marcas: Marca[]; setMarcas: (m: Marca[]) => void }) {
  const [pagina, setPagina] = useState(1);
  const [elegida, setElegida] = useState<number | null>(null);
  const hoja = useRef<HTMLDivElement>(null);
  const arrastre = useRef<{ i: number; dx: number; dy: number } | null>(null);
  const actual = datos.paginas.find(p => p.pagina === pagina) ?? datos.paginas[0];
  const marca = elegida === null ? null : marcas[elegida] ?? null;

  const aHoja = (e: React.PointerEvent) => {
    const r = hoja.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) * ANCHO / r.width, y: (e.clientY - r.top) * ANCHO / r.width };
  };
  const cambiar = (i: number, c: Partial<TextoPdf> | Partial<SelloPdf>) => setMarcas(marcas.map((m, j) => (j === i ? { ...m, ...c } as Marca : m)));
  const agregar = (m: Marca) => { setMarcas([...marcas, m]); setElegida(marcas.length); };
  const quitar = (i: number) => { setMarcas(marcas.filter((_, j) => j !== i)); setElegida(null); };
  const centro = { pagina: actual.pagina, x: 400, y: Math.round(actual.alto / 2) };

  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-10 flex items-center gap-2 flex-wrap bg-white dark:bg-zinc-900 pb-2">
        {datos.paginas.length > 1 && <>
          <Boton variante="secundario" tamano="sm" disabled={pagina <= 1} onClick={() => { setPagina(pagina - 1); setElegida(null); }}>Anterior</Boton>
          <span className="text-[13px] tabular-nums text-tinta-2">Hoja {pagina} de {datos.paginas.length}</span>
          <Boton variante="secundario" tamano="sm" disabled={pagina >= datos.paginas.length} onClick={() => { setPagina(pagina + 1); setElegida(null); }}>Siguiente</Boton>
        </>}
        <Boton variante="secundario" tamano="sm" onClick={() => agregar({ clase: 'texto', ...centro, texto: 'Texto', tam: 16 })}>Agregar texto</Boton>
        {datos.firma && <Boton variante="secundario" tamano="sm" onClick={() => agregar({ clase: 'sello', tipo: 'firma', ...centro, ancho: 220, alto: 90 })}>Agregar firma</Boton>}
        {datos.timbre && <Boton variante="secundario" tamano="sm" onClick={() => agregar({ clase: 'sello', tipo: 'timbre', ...centro, ancho: 160, alto: 120 })}>Agregar timbre</Boton>}
        {marca && <>
          {marca.clase === 'texto' && <input aria-label="Texto" value={marca.texto} onChange={e => cambiar(elegida!, { texto: e.target.value })} className={`${CAMPO} flex-1 min-w-[200px]`} />}
          <Boton variante="fantasma" tamano="sm" aria-label="Más chico" onClick={() => cambiar(elegida!, marca.clase === 'texto' ? { tam: Math.max(8, (marca.tam ?? 16) - 1) } : { ancho: marca.ancho * 0.9, alto: marca.alto * 0.9 })}>A−</Boton>
          <Boton variante="fantasma" tamano="sm" aria-label="Más grande" onClick={() => cambiar(elegida!, marca.clase === 'texto' ? { tam: Math.min(30, (marca.tam ?? 16) + 1) } : { ancho: marca.ancho * 1.1, alto: marca.alto * 1.1 })}>A+</Boton>
          <Boton variante="peligro" tamano="sm" onClick={() => quitar(elegida!)}>Quitar</Boton>
        </>}
      </div>
      <p className="text-xs text-tinta-2">Arrastra para mover; toca un texto para cambiarlo.</p>
      <div ref={hoja} className="relative mx-auto w-full max-w-[900px] border border-linea select-none" style={{ containerType: 'inline-size' }}
        onPointerDown={() => setElegida(null)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- imagen generada en memoria */}
        <img src={`data:image/jpeg;base64,${actual.jpg}`} alt={`Hoja ${actual.pagina}`} className="block w-full" draggable={false} />
        {marcas.map((m, i) => m.pagina !== actual.pagina ? null : (
          <div key={i} role="button" tabIndex={0}
            aria-label={m.clase === 'texto' ? m.texto : m.tipo}
            className={`absolute cursor-move touch-none whitespace-pre leading-none text-[#0d0d33] ${elegida === i ? 'outline outline-2 outline-marca bg-marca/10' : 'hover:outline hover:outline-1 hover:outline-marca/60'}`}
            style={m.clase === 'texto'
              // La posición guardada es la línea base del texto: la caja empieza un poco más arriba.
              ? { left: `${m.x / 10}%`, top: `${(m.y - (m.tam ?? 16) * 0.8) * 100 / actual.alto}%`, fontSize: `${(m.tam ?? 16) / 10}cqw`, fontFamily: 'Helvetica, Arial, sans-serif' }
              : { left: `${m.x / 10}%`, top: `${m.y * 100 / actual.alto}%`, width: `${m.ancho / 10}%`, height: `${m.alto * 100 / actual.alto}%` }}
            onKeyDown={e => {
              const paso = e.shiftKey ? 10 : 2;
              const d = ({ ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, -paso], ArrowDown: [0, paso] } as Record<string, number[]>)[e.key];
              if (d) { e.preventDefault(); setElegida(i); cambiar(i, { x: m.x + d[0], y: m.y + d[1] }); }
              if (e.key === 'Delete') quitar(i);
            }}
            onPointerDown={e => {
              e.stopPropagation();
              setElegida(i);
              const p = aHoja(e);
              arrastre.current = { i, dx: p.x - m.x, dy: p.y - m.y };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
              if (arrastre.current?.i !== i) return;
              const p = aHoja(e);
              const [x, y] = [Math.round(p.x - arrastre.current.dx), Math.round(p.y - arrastre.current.dy)];
              if (x !== m.x || y !== m.y) cambiar(i, { x, y });
            }}
            onPointerUp={() => { arrastre.current = null; }}>
            {m.clase === 'texto' ? m.texto
              // eslint-disable-next-line @next/next/no-img-element -- imagen en memoria
              : <img src={(m.tipo === 'firma' ? datos.firma : datos.timbre) ?? ''} alt={m.tipo} className="w-full h-full object-contain pointer-events-none" />}
          </div>
        ))}
      </div>
    </div>
  );
}

function Casillas({ casillas, cambios, excel, alCambiar }: {
  casillas: Casilla[]; cambios: Record<string, string>; excel: boolean; alCambiar: (c: Casilla, valor: string) => void;
}) {
  const [buscar, setBuscar] = useState('');
  const [vacias, setVacias] = useState(false);
  const q = buscar.trim().toLowerCase();
  const visibles = casillas.filter(c => (vacias || c.texto !== '' || c.id in cambios) && (!q || (cambios[c.id] ?? c.texto).toLowerCase().includes(q)));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4 flex-wrap">
        <input aria-label="Buscar en el documento" placeholder="Buscar en el documento" value={buscar} onChange={e => setBuscar(e.target.value)} className={`${CAMPO} flex-1 min-w-[200px]`} />
        <label className="flex items-center gap-2 text-[13px] text-tinta dark:text-slate-200">
          <input type="checkbox" checked={vacias} onChange={e => setVacias(e.target.checked)} className="accent-marca" />
          Mostrar {excel ? 'celdas' : 'casillas'} vacías
        </label>
      </div>
      <ul className="space-y-1.5">
        {visibles.map(c => (
          <li key={c.id} className="flex items-start gap-2">
            {excel && <span className="w-32 shrink-0 pt-2 text-xs tabular-nums text-tinta-3 truncate" title={c.id}>{c.id}</span>}
            <textarea aria-label={excel ? c.id : 'Párrafo'} rows={Math.min(5, Math.max(1, Math.ceil((cambios[c.id] ?? c.texto).length / 120)))}
              value={cambios[c.id] ?? c.texto} onChange={e => alCambiar(c, e.target.value.replace(/[\r\n]+/g, ' '))}
              className={`w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-tinta focus:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:bg-slate-900 dark:text-slate-100 ${c.id in cambios ? 'border-marca' : 'border-linea dark:border-slate-700'}`} />
          </li>
        ))}
      </ul>
      {!visibles.length && <p className="text-sm text-tinta-2 text-center py-6">No hay nada que mostrar con ese filtro.</p>}
    </div>
  );
}
