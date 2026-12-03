'use client';

// AVISOS DE LAS COTIZACIONES CARGADAS, CON SU ARREGLO AL LADO (dueño, 3-dic). Se usa sobre la lista y en la carga masiva.
import { useState } from 'react';
import { IconAlertTriangle as Alerta } from '@tabler/icons-react';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { revisarCotizaciones, type AvisoCotizacion, type CotizacionARevisar } from '@/app/lib/compras-revision-cotizacion-core';
import { numerosDeCotizacion } from '@/app/lib/compras-vinculos-core';

const VISIBLES = 6;

export function RevisionCotizaciones({ negocioId, cotizaciones, productos, soloIds, onCambio, onAsignar }: {
  negocioId: number; cotizaciones: CotizacionARevisar[]; productos: Array<{ id: number; descripcion: string }>;
  /** Mostrar solo los avisos de estas (la tanda recién subida); se comparan igual contra todas. */
  soloIds?: number[];
  onCambio: () => void | Promise<void>; onAsignar?: (cotizacionId: number) => void;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [ocupado, setOcupado] = useState(false);
  const [todos, setTodos] = useState(false);
  const numeroDe = numerosDeCotizacion(cotizaciones);
  const avisos = revisarCotizaciones(cotizaciones, id => productos.find(p => p.id === id)?.descripcion ?? `#${id}`)
    .filter(a => !soloIds || soloIds.includes(a.cotizacionId));
  if (!avisos.length) return null;
  const sobran = avisos.filter(a => a.accion === 'eliminar');
  const arreglables = avisos.filter(a => a.accion === 'corregir');

  const pedir = async (url: string, init: RequestInit) => {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar');
    return data;
  };
  const corregir = async (a: AvisoCotizacion) => {
    const item = cotizaciones.find(c => c.id === a.cotizacionId)?.items.find(i => i.productoId === a.productoId);
    if (!item) return;
    await pedir(`/api/compras/${negocioId}/cotizaciones/${a.cotizacionId}/adicionales`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productoId: a.productoId, precioBase: 0, adicionales: item.adicionales }) });
  };
  const hacer = async (tarea: () => Promise<void>, listo: string) => {
    setOcupado(true);
    try { await tarea(); toast.success(listo); }
    catch (e) { toast.error('No se pudo completar', e instanceof Error ? e.message : String(e)); }
    finally { await onCambio(); setOcupado(false); }
  };
  const eliminar = async (lista: AvisoCotizacion[]) => {
    const nombre = (id: number) => `${numeroDe.get(id)}. ${cotizaciones.find(c => c.id === id)?.proveedorNombre ?? ''} (#${id})`;
    const ok = await confirmar({ titulo: lista.length > 1 ? `¿Eliminar ${lista.length} cotizaciones?` : '¿Eliminar esta cotización?', mensaje: 'Se borran con su auditoría.', lista: lista.map(a => `${nombre(a.cotizacionId)} · ${a.texto}`), confirmarLabel: 'Eliminar', peligro: true });
    if (!ok) return;
    await hacer(async () => { for (const a of lista) await pedir(`/api/compras/${negocioId}/cotizaciones/${a.cotizacionId}`, { method: 'DELETE' }); }, lista.length > 1 ? 'Cotizaciones eliminadas' : 'Cotización eliminada');
  };

  const boton = 'h-7 px-2.5 text-xs font-medium rounded-lg border border-linea bg-white text-tinta hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap focus-visible:ring-2 focus-visible:ring-marca/60 outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100';
  return (
    <section className="rounded-xl border border-linea bg-white px-4 py-3 dark:bg-slate-900 dark:border-slate-800" data-testid="revision-cotizaciones">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto flex items-center gap-1.5 text-[13px] font-semibold text-tinta dark:text-slate-50"><Alerta size={16} stroke={1.75} className="text-amber-600" />Por revisar <span className="tabular-nums">{avisos.length}</span></h3>
        {arreglables.length > 1 && <button type="button" disabled={ocupado} className={boton} onClick={() => hacer(async () => { for (const a of arreglables) await corregir(a); }, 'Precios corregidos')}>Corregir los {arreglables.length}</button>}
        {sobran.length > 1 && <button type="button" disabled={ocupado} className={boton} onClick={() => eliminar(sobran)}>Eliminar las {sobran.length} que sobran</button>}
      </div>
      <ul className="mt-2 max-h-72 overflow-y-auto">
        {(todos ? avisos : avisos.slice(0, VISIBLES)).map((a, k) => (
          <li key={`${a.cotizacionId}-${a.tipo}-${a.productoId ?? k}`} className="flex items-center gap-3 border-t border-linea py-2 dark:border-slate-800">
            <p className="min-w-0 flex-1 text-xs text-tinta-2 dark:text-slate-300">
              <span className="font-semibold text-tinta dark:text-slate-100">{numeroDe.get(a.cotizacionId)}. {cotizaciones.find(c => c.id === a.cotizacionId)?.proveedorNombre} <span className="font-normal text-tinta-3">#{a.cotizacionId}</span></span>
              <span className="block">{a.texto}</span>
            </p>
            {a.accion === 'corregir' && <button type="button" disabled={ocupado} className={boton} onClick={() => hacer(() => corregir(a), 'Precio corregido')}>Corregir</button>}
            {a.accion === 'eliminar' && <button type="button" disabled={ocupado} className={boton} onClick={() => eliminar([a])}>Eliminar</button>}
            {a.accion === 'asignar' && onAsignar && <button type="button" disabled={ocupado} className={boton} onClick={() => onAsignar(a.cotizacionId)}>Revisar productos</button>}
          </li>
        ))}
      </ul>
      {avisos.length > VISIBLES && <button type="button" onClick={() => setTodos(v => !v)} className="mt-1 text-xs font-medium text-marca underline underline-offset-2">{todos ? 'Ver menos' : `Ver los ${avisos.length}`}</button>}
    </section>
  );
}
