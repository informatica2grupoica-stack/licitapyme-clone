'use client';

// Conversación de un ticket, estilo chat: tus mensajes a la derecha, los del otro lado a la izquierda, notas internas aparte.
// Enter envía, Shift+Enter hace salto de línea. Queda siempre a la vista el último mensaje. La usan la bandeja de la app y el seguimiento público.
import { useEffect, useRef, useState } from 'react';
import { IconSend as Send } from '@tabler/icons-react';

export interface MensajeTicket { id: number; autor_tipo: string; autor_nombre: string | null; cuerpo: string; adjunto_url?: string | null; interno: number | boolean; creado_en: string }

const hora = (s: string) => new Date(s).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const CAMPO = 'w-full rounded-lg border border-linea bg-white px-3 py-2 text-sm text-tinta outline-none transition-colors placeholder:text-tinta-3 hover:border-slate-300 focus:border-marca focus:ring-2 focus:ring-marca/30 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100';

export function Conversacion({ mensajes, onEnviar, soy = 'cliente', puedeNota = false, cerrado = false, nombreSoporte = 'Soporte LICITANK' }: {
  mensajes: MensajeTicket[];
  onEnviar: (texto: string, interno: boolean) => Promise<boolean>;
  /** Desde qué lado se mira: el equipo ve sus respuestas a la derecha; el cliente, las suyas. */
  soy?: 'cliente' | 'soporte';
  puedeNota?: boolean;
  cerrado?: boolean;
  nombreSoporte?: string;
}) {
  const [texto, setTexto] = useState('');
  const [nota, setNota] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const fin = useRef<HTMLDivElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const ultimo = useRef(0);

  // Baja al último mensaje solo cuando llega uno nuevo (no cada vez que se refresca la lista).
  useEffect(() => {
    const id = mensajes.at(-1)?.id ?? 0;
    if (id !== ultimo.current) { ultimo.current = id; if (caja.current) caja.current.scrollTop = caja.current.scrollHeight; }
  }, [mensajes]);

  const enviar = async () => {
    if (texto.trim().length < 2 || enviando) return;
    setEnviando(true);
    const ok = await onEnviar(texto.trim(), nota);
    setEnviando(false);
    if (ok) { setTexto(''); setNota(false); }
  };

  return (
    <div>
      <div ref={caja} className="max-h-[52vh] min-h-[160px] overflow-y-auto rounded-xl bg-slate-50 p-3 dark:bg-slate-950/40" role="log" aria-live="polite" aria-label="Conversación">
        <ol className="space-y-3">
          {mensajes.map(m => {
            const interna = !!m.interno;
            const mio = m.autor_tipo === soy;
            const nombre = interna ? 'Nota interna' : m.autor_tipo === 'soporte' ? nombreSoporte : (m.autor_nombre || 'Cliente');
            const burbuja = interna
              ? 'border border-amber-200 bg-amber-50 text-tinta dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-slate-100'
              : mio ? 'bg-marca text-white' : 'border border-linea bg-white text-tinta dark:bg-slate-900 dark:border-slate-800 dark:text-slate-100';
            return (
              <li key={m.id} className={`flex ${mio || interna ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 shadow-tarjeta ${burbuja} ${mio || interna ? 'rounded-br-md' : 'rounded-bl-md'}`}>
                  <p className={`mb-0.5 text-[11px] ${mio && !interna ? 'text-white/80' : 'text-tinta-2 dark:text-slate-400'}`}>
                    <span className="font-semibold">{mio && !interna ? 'Tú' : nombre}</span>{interna && ' · solo el equipo de LICITANK la ve'} · <span className="tabular-nums">{hora(m.creado_en)}</span>
                  </p>
                  <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed">{m.cuerpo}</p>
                  {m.adjunto_url && (
                    <a href={m.adjunto_url} target="_blank" rel="noreferrer" title="Abrir captura en tamaño completo" className="mt-2 block">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={m.adjunto_url} alt="Captura adjunta" className="max-h-64 w-auto rounded-lg border border-black/10" />
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        <div ref={fin} />
      </div>

      <div className="mt-3">
        {cerrado && <p className="mb-2 text-xs text-tinta-2 dark:text-slate-400">Este ticket está cerrado. Si escribes, se vuelve a abrir.</p>}
        <div className={`flex items-end gap-2 rounded-xl border bg-white p-2 dark:bg-slate-900 ${nota ? 'border-amber-300' : 'border-linea dark:border-slate-700'}`}>
          <textarea aria-label={nota ? 'Nota interna' : 'Escribe tu mensaje'} rows={2} value={texto} maxLength={5000} onChange={e => setTexto(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); } }}
            placeholder={nota ? 'Nota interna: solo la ve el equipo de LICITANK' : 'Escribe un mensaje… (Enter envía, Shift+Enter salto de línea)'}
            className="min-h-[44px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-tinta outline-none placeholder:text-tinta-3 dark:text-slate-100" />
          <button type="button" onClick={enviar} disabled={enviando || texto.trim().length < 2} aria-label={nota ? 'Guardar nota' : 'Enviar mensaje'}
            className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-lg bg-marca text-white transition-colors hover:bg-marca-fuerte disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 focus-visible:ring-offset-1">
            <Send size={16} stroke={1.75} />
          </button>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-tinta-2 dark:text-slate-400">
          {puedeNota
            ? <label className="flex items-center gap-2"><input type="checkbox" checked={nota} onChange={e => setNota(e.target.checked)} /> Nota interna (el cliente no la ve)</label>
            : <span>{soy === 'cliente' ? 'Cada respuesta del equipo también te llega a tu correo.' : ''}</span>}
          {puedeNota && !nota && <span>Tu respuesta también le llega al cliente por correo.</span>}
        </div>
      </div>
    </div>
  );
}
