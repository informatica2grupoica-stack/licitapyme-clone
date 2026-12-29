'use client';

// CASILLA DEL FLETE (dueño, 28-dic-2026): el flete que cobra la cotización va aparte de los productos y se elige si se le compra.
import { useState } from 'react';

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

/** Marca o desmarca el flete de una cotización. Con la compra ya aprobada, el servidor pide confirmarlo antes. Devuelve false si no se cambió. */
export async function guardarFleteElegido(negocioId: number, cotizacionId: number, elegido: boolean): Promise<boolean> {
  const enviar = async (confirmar: boolean) => {
    const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${cotizacionId}/flete`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ elegido, confirmar }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo cambiar el flete.');
    return d as { requiereConfirmar?: boolean };
  };
  if (!(await enviar(false)).requiereConfirmar) return true;
  if (!window.confirm(`La compra ya está aprobada. Si ${elegido ? 'agregas' : 'quitas'} este flete, cambia el total y hay que aprobarla de nuevo. ¿Continuar?`)) return false;
  await enviar(true);
  return true;
}

export function CasillaFlete({ cotizacionId, proveedor, monto, elegido, onCambiar }: {
  cotizacionId: number; proveedor: string; monto: number; elegido: boolean;
  /** Sin esta función solo se muestra (quien mira no puede cambiarlo). */
  onCambiar?: (cotizacionId: number, elegido: boolean) => Promise<void>;
}) {
  const [guardando, setGuardando] = useState(false);
  return (
    <label className={`inline-flex max-w-full items-center gap-2 text-[12.5px] ${onCambiar ? 'cursor-pointer' : ''} ${elegido ? 'text-tinta dark:text-slate-100' : 'text-tinta-2 dark:text-slate-400'}`} data-testid={`casilla-flete-${cotizacionId}`}>
      <input type="checkbox" checked={elegido} disabled={!onCambiar || guardando} className="h-4 w-4 flex-shrink-0 accent-teal-700 focus-visible:ring-2 focus-visible:ring-marca/60"
        onChange={async e => { setGuardando(true); try { await onCambiar?.(cotizacionId, e.target.checked); } finally { setGuardando(false); } }} />
      <span className="min-w-0 text-left">Flete de {proveedor} <b className={`font-semibold tabular-nums ${elegido ? '' : 'line-through'}`}>{clp(monto)}</b>
        <span className="text-tinta-2 dark:text-slate-400"> {guardando ? '· Guardando…' : elegido ? 'neto, aparte' : '· no se suma'}</span></span>
    </label>
  );
}
