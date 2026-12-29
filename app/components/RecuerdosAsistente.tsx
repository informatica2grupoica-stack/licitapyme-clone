'use client';

// Lo que el equipo le enseña al asistente (dueño, 28-dic-2026): confirmar lo que propone recordar, y ver o borrar lo que ya recuerda.
import { useEffect, useState } from 'react';
import { IconLoader2, IconTrash } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { useConfirm } from '@/app/components/ui/confirm';

const URL_RECUERDOS = '/api/chat-proyecto/recuerdos';
type Fila = { id: number; texto: string; licitacion: string; por: string | null; fecha: string; puedeBorrar: boolean };

async function pedir(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'No se pudo completar.');
  return d;
}

export function ProponerRecuerdo({ negocioId, texto }: { negocioId: string; texto: string }) {
  const [valor, setValor] = useState(texto);
  const [estado, setEstado] = useState<'pregunta' | 'guardando' | 'guardado' | 'no'>('pregunta');
  const [error, setError] = useState('');
  if (estado === 'no') return null;
  if (estado === 'guardado') return <p className="mt-3 text-xs text-exito dark:text-emerald-400">Lo recordaré en las próximas licitaciones.</p>;
  const guardar = async () => {
    setEstado('guardando'); setError('');
    try {
      await pedir(URL_RECUERDOS, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ negocioId, texto: valor }) });
      setEstado('guardado');
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar.'); setEstado('pregunta'); }
  };
  return (
    <div className="mt-3 rounded-xl border border-linea px-4 py-3.5 dark:border-slate-800">
      <label className="text-[13px] font-medium text-tinta dark:text-slate-100">¿Lo recuerdo para las próximas licitaciones?
        <textarea value={valor} onChange={e => setValor(e.target.value)} rows={3} maxLength={300}
          className="mt-1.5 w-full resize-none rounded-lg border border-linea bg-white px-3 py-2 text-sm font-normal text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
      </label>
      <p className="text-xs text-tinta-2 dark:text-slate-400">Lo verá todo tu equipo. Puedes corregir la frase antes de guardarla.</p>
      {error && <p className="mt-1.5 text-xs text-urgente">{error}</p>}
      <div className="mt-3 flex justify-end gap-2">
        <Boton tamano="sm" variante="secundario" onClick={() => setEstado('no')} disabled={estado === 'guardando'}>No guardar</Boton>
        <Boton tamano="sm" variante="primario" onClick={guardar} disabled={estado === 'guardando' || valor.trim().length < 10}>
          {estado === 'guardando' ? <><IconLoader2 size={16} className="animate-spin motion-reduce:animate-none" />Guardando…</> : 'Recordar'}
        </Boton>
      </div>
    </div>
  );
}

export function ListaRecuerdos() {
  const confirmar = useConfirm();
  const [filas, setFilas] = useState<Fila[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let vivo = true;
    pedir(URL_RECUERDOS).then(d => { if (vivo) setFilas(d.recuerdos); }).catch(e => { if (vivo) setError(e.message); });
    return () => { vivo = false; };
  }, []);
  const borrar = async (f: Fila) => {
    if (!(await confirmar({ titulo: '¿Borrar este recuerdo?', mensaje: `«${f.texto}». El asistente deja de usarlo para todo el equipo.`, confirmarLabel: 'Borrar', peligro: true }))) return;
    try { await pedir(`${URL_RECUERDOS}?id=${f.id}`, { method: 'DELETE' }); setFilas(x => (x ?? []).filter(y => y.id !== f.id)); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo borrar.'); }
  };
  return (
    <div className="max-h-60 overflow-y-auto border-t border-linea px-4 py-3 dark:border-slate-800">
      <p className="text-[13px] font-semibold text-tinta dark:text-slate-100">Lo que tu equipo me enseñó</p>
      {error && <p className="mt-1 text-xs text-urgente">{error}</p>}
      {!filas && !error && <p className="mt-1 text-xs text-tinta-2">Cargando…</p>}
      {filas?.length === 0 && <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Todavía nada. Corrígeme en la conversación y te pregunto si lo recuerdo.</p>}
      <ul className="divide-y divide-linea dark:divide-slate-800">
        {filas?.map(f => (
          <li key={f.id} className="flex items-start gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] text-tinta dark:text-slate-100">{f.texto}</p>
              <p className="text-[11px] text-tinta-2 dark:text-slate-400">{[f.por ?? 'Equipo', f.fecha, f.licitacion].filter(Boolean).join(' · ')}</p>
            </div>
            {f.puedeBorrar && (
              <button type="button" onClick={() => borrar(f)} aria-label={`Borrar: ${f.texto}`} title="Borrar"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-urgente focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-slate-800">
                <IconTrash size={16} stroke={1.75} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
