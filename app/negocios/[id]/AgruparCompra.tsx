'use client';

// Cómo se agrupa la compra en «Aprobación y SKU» y en «Órdenes»: por proveedor (lo de siempre) o por cotización. Se recuerda por negocio.
import { useCallback, useEffect, useState } from 'react';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';

export type Agrupar = 'proveedor' | 'cotizacion';

export function useAgrupar(negocioId: number): [Agrupar, (v: Agrupar) => void] {
  const [valor, setValor] = useState<Agrupar>('proveedor');
  const clave = `compras:agrupar:${negocioId}`;
  useEffect(() => {
    // El aviso al jefe de ventas trae «?agrupar=cotizacion»: manda sobre lo recordado.
    const pedido = new URLSearchParams(window.location.search).get('agrupar') ?? window.localStorage.getItem(clave);
    if (pedido === 'cotizacion') setValor('cotizacion');
  }, [clave]);
  const cambiar = useCallback((v: Agrupar) => { setValor(v); window.localStorage.setItem(clave, v); }, [clave]);
  return [valor, cambiar];
}

export function SelectorAgrupar({ id, valor, onCambio }: { id: string; valor: Agrupar; onCambio: (v: Agrupar) => void }) {
  return (
    <div className="flex items-center gap-2 flex-wrap" data-testid="selector-agrupar">
      <span className="text-[13px] font-medium text-tinta dark:text-slate-100">Agrupar</span>
      <Pestanas id={`agrupar-${id}`} valor={valor} onCambio={onCambio} opciones={[{ valor: 'proveedor', etiqueta: 'Por proveedor' }, { valor: 'cotizacion', etiqueta: 'Por cotización' }]} />
    </div>
  );
}
