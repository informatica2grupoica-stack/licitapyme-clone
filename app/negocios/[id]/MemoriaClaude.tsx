'use client';
// Memoria de Claude dentro de «Anexos con tu Claude»: lo que debe recordar y lo que él propone para aprobar.
import { useState } from 'react';
import { IconTrash } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { useConfirm } from '@/app/components/ui/confirm';
import { useToast } from '@/app/components/ui/toast';

type Alcance = 'licitacion' | 'empresa';
export interface NotaClaude { id: number; texto: string; alcance: Alcance; aprobada: boolean; deClaude: boolean; autor: string | null }

const VALE_PARA: Record<Alcance, string> = { licitacion: 'Esta licitación', empresa: 'Toda la empresa' };

export function MemoriaClaude({ negocioId, notas, tieneEmpresa, recargar }: {
  negocioId: number; notas: NotaClaude[]; tieneEmpresa: boolean; recargar: () => void;
}) {
  const [texto, setTexto] = useState('');
  const [alcance, setAlcance] = useState<Alcance>('licitacion');
  const [guardando, setGuardando] = useState(false);
  const confirmar = useConfirm();
  const toast = useToast();
  const url = `/api/negocios/${negocioId}/anexos-claude`;

  const pedir = async (destino: string, opciones: RequestInit, hecho: string) => {
    const r = await fetch(destino, opciones).catch(() => null);
    if (!r?.ok) {
      toast.error('No se pudo', (await r?.json().catch(() => null))?.error ?? 'Revisa tu conexión e intenta de nuevo.');
      return false;
    }
    toast.success(hecho);
    recargar();
    return true;
  };
  const agregar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    if (await pedir(url, { method: 'POST', body: JSON.stringify({ texto, alcance }) }, 'Nota guardada')) setTexto('');
    setGuardando(false);
  };
  const quitar = async (n: NotaClaude) => {
    if (!(await confirmar({
      titulo: n.aprobada ? '¿Quitar la nota?' : '¿Descartar la propuesta?', mensaje: n.texto,
      confirmarLabel: n.aprobada ? 'Quitar' : 'Descartar', cancelarLabel: 'Cancelar', peligro: true,
    }))) return;
    await pedir(`${url}?id=${n.id}`, { method: 'DELETE' }, n.aprobada ? 'Nota quitada' : 'Propuesta descartada');
  };

  return (
    <div className="px-5 py-3.5 border-t border-linea dark:border-slate-800 space-y-3">
      <div>
        <p className="text-[13px] font-medium text-tinta dark:text-slate-100">
          Memoria de Claude <span className="text-xs font-semibold tabular-nums text-tinta-3">{notas.length}</span>
        </p>
        <p className="text-xs text-tinta-2 dark:text-slate-400">Claude lee estas notas antes de trabajar. Las que él proponga esperan tu aprobación.</p>
      </div>

      {notas.length > 0 && (
        <ul className="max-h-60 overflow-y-auto divide-y divide-linea dark:divide-slate-800">
          {notas.map(n => (
            <li key={n.id} className="flex items-start justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="text-[13px] text-tinta dark:text-slate-100 break-words">{n.texto}</p>
                <p className="mt-0.5 flex items-center gap-3 flex-wrap text-xs text-tinta-2 dark:text-slate-400">
                  <span>{VALE_PARA[n.alcance]}</span>
                  <span>{n.deClaude ? 'De Claude' : n.autor ?? 'Del equipo'}</span>
                  {!n.aprobada && <Estado color="#d97706">Por aprobar</Estado>}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {!n.aprobada && <Boton variante="secundario" tamano="sm" onClick={() => pedir(url, { method: 'PATCH', body: JSON.stringify({ id: n.id }) }, 'Nota aprobada')}>Aprobar</Boton>}
                <button type="button" aria-label={n.aprobada ? 'Quitar nota' : 'Descartar propuesta'} title={n.aprobada ? 'Quitar nota' : 'Descartar propuesta'} onClick={() => quitar(n)}
                  className="grid place-items-center h-8 w-8 rounded-lg text-slate-400 hover:text-urgente hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">
                  <IconTrash size={16} stroke={1.75} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={agregar} className="space-y-2">
        <label htmlFor="nota-claude" className="block text-[13px] font-medium text-tinta dark:text-slate-100">Nueva nota</label>
        <textarea id="nota-claude" rows={2} maxLength={600} value={texto} onChange={e => setTexto(e.target.value)}
          placeholder="Ej.: en este organismo el plazo se ofrece en días hábiles."
          className="w-full rounded-lg border border-linea bg-white px-3 py-2 text-sm text-tinta focus:outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100" />
        <div className="flex items-center justify-between gap-3 flex-wrap">
          {tieneEmpresa
            ? <Pestanas<Alcance> id="claude-alcance" valor={alcance} onCambio={setAlcance}
                opciones={[{ valor: 'licitacion', etiqueta: VALE_PARA.licitacion }, { valor: 'empresa', etiqueta: VALE_PARA.empresa }]} />
            : <span className="text-xs text-tinta-2 dark:text-slate-400">Vale para esta licitación.</span>}
          <Boton type="submit" variante="secundario" tamano="sm" disabled={guardando || texto.trim().length < 5}>{guardando ? 'Guardando…' : 'Agregar nota'}</Boton>
        </div>
      </form>
    </div>
  );
}
