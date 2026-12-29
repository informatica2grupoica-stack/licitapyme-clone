'use client';
// «Ver detalle» de un pago leído del banco: muestra la transferencia o compra con débito tal como la entregó el banco.
import { useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { fetchJsonReintento } from '@/app/lib/fetch-reintento';
import { partes, LOGO_BANCO, comercioDe } from './BuscarPagosBanco';

interface Mov { fecha: string; descripcion: string; cargo: number; documento: string | null; banco?: string; totalTransferencia?: number | null }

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
  const logo = LOGO_BANCO[mov?.banco ?? 'security'];
  const comercio = mov ? comercioDe(mov.descripcion) : null;
  const datos = !mov ? [] : comercio != null ? [
    ['Fecha', mov.fecha.split('-').reverse().join('-')], ['Comercio', comercio], ['Forma de pago', 'Tarjeta de débito'], ['N° de operación', mov.documento || '—'],
  ] : [
    ['Fecha', mov.fecha.split('-').reverse().join('-')], ['Asunto', d?.asunto || '—'], ['Destinatario', d?.nombre || mov.descripcion],
    ['RUT destinatario', d?.rut || '—'], ['Banco destino', d?.banco || '—'], ['N° de transacción', mov.documento || '—'],
  ];

  return (
    <>
      <button type="button" onClick={abrir} className="inline-flex items-center gap-1.5 font-medium text-teal-700 hover:text-teal-900 focus-visible:ring-2 focus-visible:ring-marca/60 rounded">
        Ver detalle
      </button>
      <Modal open={abierto} onClose={() => setAbierto(false)} size="sm" title={comercio != null ? 'Detalle de la compra con débito' : 'Detalle de la transferencia'}>
        {error ? <p className="text-xs text-red-700">{error}</p> : !mov ? <p className="text-xs text-tinta-2">Cargando…</p> : (
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logo.src} alt={logo.alt} className="h-6 w-auto dark:rounded dark:bg-white dark:p-0.5" />
            <p className="mt-2 text-[22px] font-semibold tracking-tight tabular-nums text-tinta dark:text-slate-50">${Math.round(mov.cargo).toLocaleString('es-CL')}</p>
            {mov.totalTransferencia != null && <p className="text-xs text-tinta-2 dark:text-slate-400">Parte de una transferencia de ${Math.round(mov.totalTransferencia).toLocaleString('es-CL')} repartida entre varias órdenes.</p>}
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
