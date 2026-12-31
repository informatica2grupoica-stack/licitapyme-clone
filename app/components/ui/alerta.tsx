'use client';

// Alerta al centro de la pantalla (pedido del dueño, 31-dic-2026): dice si algo importante resultó o no, y por qué. No se va sola: hay que cerrarla.
// Para lo chico sigue el toast; para «¿seguro que quieres borrar?», confirm.tsx. Montada en app/layout.tsx.
//   const avisar = useAlerta();
//   avisar({ tono: 'exito', titulo: 'Pago subido a Security', mensaje: '…' });
//   if (await avisar({ tono: 'atencion', titulo: '…', acciones: [{ id: 'subir', label: 'Subir este pago igual' }] }) === 'subir') …
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { IconAlertTriangle, IconCheck, IconX } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';

export interface AlertaOpciones {
  tono: 'exito' | 'error' | 'atencion'; titulo: string; mensaje?: string;
  /** Lo que hay que mirar, una línea cada uno. */ lista?: string[];
  /** Qué hacer ahora. */ ayuda?: string;
  /** Además de cerrar. La primera es la principal. */ acciones?: { id: string; label: string }[];
  /** El botón que solo cierra. */ cerrar?: string;
}
/** El id de la acción elegida, o null si solo se cerró. */
type Avisar = (o: AlertaOpciones) => Promise<string | null>;
const Ctx = createContext<Avisar | null>(null);

const TONO = {
  exito: { Icono: IconCheck, aro: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400' },
  error: { Icono: IconX, aro: 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400' },
  atencion: { Icono: IconAlertTriangle, aro: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400' },
};

export function AlertaProvider({ children }: { children: ReactNode }) {
  // En fila: si llegan dos, se ve una y después la otra.
  const [fila, setFila] = useState<{ o: AlertaOpciones; listo: (r: string | null) => void }[]>([]), actual = fila[0], boton = useRef<HTMLButtonElement>(null);
  const avisar: Avisar = useCallback(o => new Promise(listo => setFila(f => [...f, { o, listo }])), []);
  const cerrar = useCallback((r: string | null) => { actual?.listo(r); setFila(f => f.slice(1)); }, [actual]);
  useEffect(() => {
    if (!actual) return;
    const antes = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow;
    boton.current?.focus();
    document.body.style.overflow = 'hidden';
    // En captura: Escape cierra solo la alerta, no la ventana de abajo.
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cerrar(null); } };
    window.addEventListener('keydown', tecla, true);
    return () => { window.removeEventListener('keydown', tecla, true); document.body.style.overflow = overflow; antes?.focus?.(); };
  }, [actual, cerrar]);
  const o = actual?.o, T = o && TONO[o.tono];
  return (
    <Ctx.Provider value={avisar}>
      {children}
      {o && T && (
        <div className="overlay-in fixed inset-0 z-[400] flex items-center justify-center p-4" role="alertdialog" aria-modal="true" aria-labelledby="alerta-titulo" aria-describedby="alerta-texto" data-testid={`alerta-${o.tono}`}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" />
          <div className="modal-in relative flex max-h-[92vh] w-full max-w-md flex-col overflow-y-auto rounded-xl bg-white px-6 pb-6 pt-7 text-center shadow-flotante dark:bg-zinc-900">
            <span aria-hidden className={`mx-auto flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-full ${T.aro}`}><T.Icono size={30} stroke={2} /></span>
            <h2 id="alerta-titulo" className="mt-4 text-lg font-semibold leading-snug tracking-tight text-tinta dark:text-slate-50">{o.titulo}</h2>
            <div id="alerta-texto" className="text-sm leading-relaxed text-tinta-2 dark:text-slate-300">
              {o.mensaje && <p className="mt-2 break-words">{o.mensaje}</p>}
              {!!o.lista?.length && <ul className="mt-3 max-h-56 divide-y divide-linea overflow-y-auto rounded-lg border border-linea text-left text-[13px] text-tinta dark:divide-slate-800 dark:border-slate-700 dark:text-slate-100">{o.lista.map(t => <li key={t} className="break-words px-3 py-2 tabular-nums">{t}</li>)}</ul>}
              {o.ayuda && <p className="mt-3 break-words text-[13px]">{o.ayuda}</p>}
            </div>
            <div className="mt-6 flex flex-col gap-2">
              {o.acciones?.map((a, i) => <Boton key={a.id} variante={i ? 'secundario' : 'primario'} onClick={() => cerrar(a.id)} data-testid={`alerta-${a.id}`}>{a.label}</Boton>)}
              {/* El foco parte en «cerrar»: un Enter apurado nunca sube un pago. */}
              <Boton ref={boton} variante={o.acciones?.length ? 'fantasma' : 'primario'} onClick={() => cerrar(null)} data-testid="alerta-cerrar">{o.cerrar ?? 'Entendido'}</Boton>
            </div>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
export function useAlerta(): Avisar {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAlerta va dentro de <AlertaProvider>');
  return c;
}
