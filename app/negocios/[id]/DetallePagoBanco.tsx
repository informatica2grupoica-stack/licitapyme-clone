'use client';
// «Ver detalle» de un pago leído del banco: muestra la transferencia tal como la entregó Security.
import { useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { fetchJsonReintento } from '@/app/lib/fetch-reintento';
import { partes } from './BuscarPagosBanco';

interface Mov { fecha: string; descripcion: string; cargo: number; documento: string | null }

export function DetallePagoBanco({ negocioId, url }: { negocioId: number; url: string }) {
  const [abierto, setAbierto] = useState(false);
  const [mov, setMov] = useState<Mov | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abrir = async () => {
    setAbierto(true); setError(null);
    try {
      const r = await fetchJsonReintento<{ movimiento?: Mov }>(`/api/compras/${negocioId}/pagos-oc/banco?movimiento=${url.slice('banco:'.length)}`);
      if (!r.movimiento) throw new Error('No se pudo cargar el detalle.');
      setMov(r.movimiento);
    } catch (e: any) { setError(e.message); }
  };
  const d = mov && partes(mov.descripcion);
  const datos = mov ? [
    ['Fecha', mov.fecha.split('-').reverse().join('-')], ['Asunto', d?.asunto || '—'], ['Destinatario', d?.nombre || mov.descripcion],
    ['RUT destinatario', d?.rut || '—'], ['Banco destino', d?.banco || '—'], ['N° de transacción', mov.documento || '—'],
  ] : [];

  return (
    <>
      <button type="button" onClick={abrir} className="inline-flex items-center gap-1.5 font-medium text-teal-700 hover:text-teal-900 focus-visible:ring-2 focus-visible:ring-marca/60 rounded">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/bancos/security.svg" alt="Banco Security" className="h-3.5 w-auto" /> Ver detalle
      </button>
      <Modal open={abierto} onClose={() => setAbierto(false)} size="sm" title="Detalle de la transferencia">
        {error ? <p className="text-xs text-red-700">{error}</p> : !mov ? <p className="text-xs text-tinta-2">Cargando…</p> : (
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/bancos/security.svg" alt="Banco Security" className="h-6 w-auto dark:rounded dark:bg-white dark:p-0.5" />
            <p className="mt-2 text-[22px] font-semibold tracking-tight tabular-nums text-tinta dark:text-slate-50">${Math.round(mov.cargo).toLocaleString('es-CL')}</p>
            <dl className="mt-2 divide-y divide-linea dark:divide-slate-800">
              {datos.map(([rotulo, valor]) => (
                <div key={rotulo} className="flex justify-between gap-4 py-2 text-xs">
                  <dt className="text-tinta-2 dark:text-slate-400">{rotulo}</dt>
                  <dd className="text-right font-medium tabular-nums text-tinta dark:text-slate-100">{valor}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </Modal>
    </>
  );
}
