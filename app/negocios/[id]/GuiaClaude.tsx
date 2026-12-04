'use client';
// Lo que Claude sabe de la empresa que postula: documentos guardados en Empresas y la guía de llenado que escribe el equipo.
import { useState } from 'react';
import Link from 'next/link';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Modal } from '@/app/components/ui/Modal';
import { useToast } from '@/app/components/ui/toast';

export interface EmpresaClaude { guia: string; documentos: number }

export function GuiaClaude({ negocioId, empresa, recargar }: { negocioId: number; empresa: EmpresaClaude; recargar: () => void }) {
  const [texto, setTexto] = useState<string | null>(null); // null = ventana cerrada
  const [guardando, setGuardando] = useState(false);
  const toast = useToast();

  const guardar = async () => {
    setGuardando(true);
    const r = await fetch(`/api/negocios/${negocioId}/anexos-claude`, { method: 'PUT', body: JSON.stringify({ guia: texto }) }).catch(() => null);
    setGuardando(false);
    if (!r?.ok) {
      toast.error('No se pudo guardar la guía', (await r?.json().catch(() => null))?.error ?? 'Revisa tu conexión e intenta de nuevo.');
      return;
    }
    toast.success('Guía guardada');
    setTexto(null);
    recargar();
  };

  return (
    <div className="px-5 py-3.5 border-t border-linea dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-tinta dark:text-slate-100">Lo que Claude sabe de la empresa</p>
        <p className="text-xs text-tinta-2 dark:text-slate-400">
          {empresa.documentos === 1 ? '1 documento guardado' : `${empresa.documentos} documentos guardados`} en{' '}
          <Link href="/empresas" className="text-marca dark:text-teal-400 hover:underline">Empresas</Link>
          {' · '}{empresa.guia ? 'con guía de llenado' : 'sin guía de llenado'}
        </p>
      </div>
      <Boton variante="secundario" tamano="sm" onClick={() => setTexto(empresa.guia)}>{empresa.guia ? 'Editar guía' : 'Escribir guía'}</Boton>

      {texto !== null && (
        <Modal open onClose={() => setTexto(null)} size="lg" title="Guía de llenado" subtitle="Vale para todas las licitaciones de la empresa que postula."
          footer={<div className="flex justify-end gap-2">
            <Boton variante="secundario" onClick={() => setTexto(null)}>Cancelar</Boton>
            <Boton variante="primario" onClick={guardar} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar guía'}</Boton>
          </div>}>
          <div className="p-5 overflow-y-auto">
            <label htmlFor="guia-claude" className="block text-[13px] font-medium text-tinta dark:text-slate-100">Cómo se llenan los anexos en esta empresa</label>
            <textarea id="guia-claude" rows={14} maxLength={20000} value={texto} onChange={e => setTexto(e.target.value)}
              placeholder={'Ej.:\n- En «contacto del contrato» va siempre el representante legal.\n- El plazo de entrega se escribe en días corridos.\n- La experiencia se redacta con cliente, año y objeto.'}
              className="mt-1 w-full rounded-lg border border-linea bg-white px-3 py-2 text-sm text-tinta focus:outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100" />
          </div>
        </Modal>
      )}
    </div>
  );
}
