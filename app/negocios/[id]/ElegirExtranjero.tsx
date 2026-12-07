'use client';

// Todos los proveedores extranjeros están en Obuma con el RUT 55.555.555-5: el RUT no dice cuál es, hay que elegirlo por nombre.
import { useEffect, useState } from 'react';
import { Boton } from '@/app/components/ui/kit/Boton';

export interface Extranjero { obumaId: string; nombre: string; activo: boolean }

export function ElegirExtranjero({ nombre, disabled, onElegir }: { nombre: string; disabled?: boolean; onElegir: (p: Extranjero) => void }) {
  const [lista, setLista] = useState<Extranjero[] | null>(null);
  const [elegido, setElegido] = useState('');
  useEffect(() => {
    fetch('/api/compras/proveedores?validarRut=55.555.555-5').then(r => r.json())
      .then(d => setLista(d.validacion?.candidatos ?? [])).catch(() => setLista([]));
  }, []);
  const p = lista?.find(x => x.obumaId === elegido);
  return (
    <div className="space-y-1 text-xs" data-testid="elegir-extranjero">
      <p className="text-tinta dark:text-slate-200">El RUT 55.555.555-5 lo comparten todos los extranjeros. Si «{nombre}» ya está en Obuma, elígelo; si no, es uno nuevo y hay que crearlo.</p>
      <div className="flex items-center gap-2 flex-wrap">
        <select className="h-9 w-full max-w-md min-w-0 rounded-lg border border-linea bg-white px-2 text-[13px] text-tinta dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700"
          aria-label={`Proveedor extranjero de Obuma para ${nombre}`} value={elegido} disabled={disabled || !lista} onChange={e => setElegido(e.target.value)}>
          <option value="">{!lista ? 'Cargando la lista…' : lista.length ? `Elegir entre ${lista.length} extranjeros…` : 'No se pudo leer la lista'}</option>
          {lista?.map(x => <option key={x.obumaId} value={x.obumaId}>{x.nombre}{x.activo ? '' : ' (inactivo)'}</option>)}
        </select>
        <Boton tamano="sm" disabled={disabled || !p} onClick={() => { if (p) onElegir(p); }}>Usar este</Boton>
      </div>
    </div>
  );
}
