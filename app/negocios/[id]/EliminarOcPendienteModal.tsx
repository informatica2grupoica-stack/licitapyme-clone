'use client';
// «Eliminar» una orden pendiente cuyos productos ya se compraron en otra OC del mismo proveedor. Muestra en qué línea va cada uno antes de confirmar.
import { useEffect, useState } from 'react';
import { IconLoader2 as Loader2 } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { useToast } from '@/app/components/ui/toast';
import type { YaIncluido } from '@/app/lib/compras-oc-lineas-core';

interface Vista { incluidos: YaIncluido[]; sinCalce: { productoId: number; descripcion: string }[] }

export function EliminarOcPendienteModal({ negocioId, ocId, folio, proveedor, productoIds, onCerrar, onListo }: {
  negocioId: number; ocId: string; folio: string | null; proveedor: string; productoIds: number[]; onCerrar: () => void; onListo: () => void;
}) {
  const toast = useToast();
  const [vista, setVista] = useState<Vista | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const claveIds = productoIds.join(',');
  const n = (x: number) => x.toLocaleString('es-CL', { maximumFractionDigits: 2 });

  const pedir = async (confirmar: boolean) => {
    const res = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/modificar`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ocId, yaIncluidos: claveIds.split(',').map(Number), confirmar }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo revisar la orden');
    return data as Vista;
  };

  useEffect(() => {
    let vivo = true;
    pedir(false).then(d => { if (vivo) setVista(d); }).catch(e => { if (vivo) setError(e.message); });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [negocioId, ocId, claveIds]);

  const eliminar = async () => {
    setGuardando(true);
    try {
      await pedir(true);
      toast.success('Orden pendiente eliminada', `Sus productos quedaron comprados en la OC ${folio ?? ''}.`);
      onListo();
    } catch (e: any) { toast.error('No se pudo eliminar', e.message); setGuardando(false); }
  };

  return (
    <Modal open onClose={onCerrar} size="md" title={`Eliminar orden pendiente · ${proveedor}`}
      subtitle={`Sus productos ya están comprados en la OC ${folio ?? ''}.`}
      footer={<>
        <Boton variante="fantasma" onClick={onCerrar}>Cancelar</Boton>
        <Boton variante="peligro" onClick={() => void eliminar()} disabled={guardando || !vista || vista.sinCalce.length > 0} data-testid="oc-eliminar-confirmar">
          {guardando ? 'Eliminando…' : 'Eliminar'}
        </Boton>
      </>}>
      {error ? <p className="text-[13px] text-red-700">{error}</p>
        : !vista ? <p className="text-[13px] text-slate-500 flex items-center gap-1.5"><Loader2 size={14} className="animate-spin" /> Buscando los productos en la OC {folio}…</p>
        : <div className="space-y-3 text-[13px] text-slate-700">
          {vista.incluidos.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {vista.incluidos.map(i => (
                <li key={i.productoId} className="px-3 py-2.5">
                  <p className="font-medium text-slate-900">{i.descripcion.split(' - ')[0]}</p>
                  <p className="text-[12px] text-slate-500">Va en la línea «{i.lineaDescripcion.split(' - ')[0]}»: {n(i.cantidad)} de las {n(i.cantidadLinea)} unidades.</p>
                </li>
              ))}
            </ul>
          )}
          {vista.sinCalce.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-amber-900">
              <p className="font-medium">No se puede eliminar: la OC {folio} no trae cantidad de más para estos productos.</p>
              <ul className="mt-1 list-disc pl-5">{vista.sinCalce.map(s => <li key={s.productoId}>{s.descripcion.split(' - ')[0]}</li>)}</ul>
              <p className="mt-1">Si la orden cambió en Obuma, usa «Actualizar desde Obuma» en la OC {folio} y vuelve a intentar.</p>
            </div>
          )}
          <p className="text-[12px] text-slate-500">En Obuma no cambia nada. Los productos siguen en la licitación, como comprados en la OC {folio}.</p>
        </div>}
    </Modal>
  );
}
