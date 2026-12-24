'use client';
// «Esta cotización viene en dólares (entera, o algunas líneas): ¿la paso a pesos?». El sistema no convierte solo: lo decide una persona.
import { useState } from 'react';
import { IconLoader2 as Loader2 } from '@tabler/icons-react';
import { useToast } from '@/app/components/ui/toast';
import { dolaresPorConfirmar, lineasEnDolares, MARCA_DOLARES_SIN_PASAR } from '@/app/lib/compras-cotizacion-dolares-core';
import { lineasDesdeTabla } from '@/app/lib/compras-cotizacion-lineas';

interface Cot { id: number; proveedorNombre: string; descripcionLibre?: string | null; notas?: string | null; moneda?: string | null; tipoCambioUsado?: number | null; precioTotal?: number | null }
const usd = (n: number | null | undefined) => n == null ? '—' : `US$ ${n.toLocaleString('es-CL', { maximumFractionDigits: 4 })}`;

/** `soloPendientes`: no se muestra si alguien ya respondió «no» (en la ficha de la cotización sí, para poder cambiar de opinión). */
export function PreguntaDolares({ negocioId, cotizacion, onCambio, soloPendientes = false }: { negocioId: number; cotizacion: Cot; onCambio?: () => void | Promise<void>; soloPendientes?: boolean }) {
  const toast = useToast();
  const [guardando, setGuardando] = useState<'pesos' | 'dejar' | null>(null);
  const entera = dolaresPorConfirmar(cotizacion);
  const lineas = entera ? lineasDesdeTabla(String(cotizacion.descripcionLibre || '')).map(l => ({ ...l, precioUsd: l.precioUnitario })) : lineasEnDolares(cotizacion.descripcionLibre);
  const dejadas = String(cotizacion.notas || '').includes(MARCA_DOLARES_SIN_PASAR);
  if ((!entera && lineas.length === 0) || (soloPendientes && dejadas)) return null;

  const responder = async (modo: 'pesos' | 'dejar') => {
    setGuardando(modo);
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${cotizacion.id}/dolares`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modo }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar');
      if (modo === 'pesos') toast.success(entera ? 'Pasada a pesos' : 'Pasadas a pesos', `Dólar a $${Number(data.tipoCambio).toLocaleString('es-CL')} · ${data.productos ? `${data.productos} producto(s) con precio.` : 'Falta asignar sus productos.'}`);
      else toast.info(entera ? 'Se deja en dólares' : 'Se dejan en dólares', entera ? 'No entra a la comparación de precios. Puedes cambiarlo en el detalle de la cotización.' : 'No entran a la comparación de precios. Puedes cambiarlo en el detalle de la cotización.');
      await onCambio?.();
    } catch (e: any) { toast.error('No se pudo guardar la respuesta', e.message); } finally { setGuardando(null); }
  };

  const una = lineas.length === 1;
  const titulo = entera
    ? (dejadas ? `${cotizacion.proveedorNombre}: quedó en dólares` : `${cotizacion.proveedorNombre} cotiza todo en dólares${cotizacion.precioTotal ? ` (total ${usd(cotizacion.precioTotal)})` : ''}. ¿La paso a pesos?`)
    : dejadas ? `${cotizacion.proveedorNombre}: ${una ? 'una línea quedó' : `${lineas.length} líneas quedaron`} en dólares`
    : `${cotizacion.proveedorNombre} cotiza ${una ? 'una línea' : `${lineas.length} líneas`} en dólares y el resto en pesos. ¿${una ? 'La paso' : 'Las paso'} a pesos?`;
  const explica = entera
    ? (dejadas ? 'No tiene precios en pesos, así que no entra a la comparación.' : 'Se usa el dólar de hoy y después se asigna a los productos. Mientras no respondas, no entra a la comparación.')
    : dejadas ? 'No tienen precio en pesos, así que no entran a la comparación.' : 'Se usa el dólar de hoy. Lo que viene en pesos no cambia. Mientras no respondas, esas líneas quedan sin precio.';
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5" data-testid={`cotizacion-dolares-${cotizacion.id}`}>
      <p className="text-[13px] font-semibold text-amber-900">{titulo}</p>
      <p className="mt-0.5 text-xs text-amber-900">{explica}</p>
      {lineas.length > 0 && <details className="mt-1 text-xs text-amber-900">
        <summary className="cursor-pointer">Ver {una ? 'la línea' : 'las líneas'}</summary>
        <ul className="mt-1 space-y-0.5">
          {lineas.map((l, i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 truncate" title={l.descripcion}>{l.descripcion}</span><span className="flex-shrink-0 tabular-nums">{l.cantidad ?? '—'} × {usd(l.precioUsd)}</span></li>)}
        </ul>
      </details>}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={guardando !== null} onClick={() => responder('pesos')}
          className="inline-flex items-center gap-1.5 h-8 text-[13px] font-medium px-3 rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50">
          {guardando === 'pesos' && <Loader2 size={13} className="animate-spin" />}{dejadas ? 'Pasar a pesos' : 'Sí, pasar a pesos'}
        </button>
        {!dejadas && <button type="button" disabled={guardando !== null} onClick={() => responder('dejar')}
          className="inline-flex items-center gap-1.5 h-8 text-[13px] font-medium px-3 rounded-lg border border-zinc-200 bg-white text-tinta-2 hover:bg-zinc-50 disabled:opacity-50">
          {guardando === 'dejar' && <Loader2 size={13} className="animate-spin" />}No, dejar en dólares
        </button>}
      </div>
    </div>
  );
}
