'use client';

// Fila de la cabecera de Compras: a qué proyecto de Obuma (PR-…) pertenece la licitación. Es el mismo vínculo del hito «carpetaProyectoCreada»
// (`carpeta_proyecto_id`). Cambiarlo pide confirmar con una alerta: de ahí cuelgan las compras, gastos y facturas del costo real.
// La API de Obuma no crea proyectos: si no existe, se crea en Obuma y se vincula aquí.
import { useCallback, useEffect, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { useToast } from '@/app/components/ui/toast';
import { useCompras } from './ComprasContext';

interface Opcion { folio: number; nombre: string; referencia: string | null; cliente: string | null; estado: string | null; sugerido: boolean }

/** Aviso a las tarjetas de «Compra y logística» para que relean el vínculo. */
export const EVENTO_PROYECTO_OBUMA = 'compras-proyecto-obuma';

export function ProyectoObumaFila({ negocioId, puedeOperar }: { negocioId: number; puedeOperar: boolean }) {
  const toast = useToast();
  const { recargar } = useCompras();
  const [folio, setFolio] = useState<string | null | undefined>(undefined);   // undefined = cargando
  const [opciones, setOpciones] = useState<Opcion[] | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [elegido, setElegido] = useState('');
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const [r, p] = await Promise.all([
        fetch(`/api/compras/${negocioId}/reparto`).then(x => x.json()),
        fetch(`/api/compras/${negocioId}/proyecto-obuma`).then(x => x.json()).catch(() => null),
      ]);
      setFolio(r?.success && r.reparto?.carpetaProyectoCreadaAt ? String(r.reparto.carpetaProyectoId ?? '') || null : null);
      setOpciones(p?.success ? p.proyectos : []);
    } catch { setFolio(null); setOpciones([]); }
  }, [negocioId]);
  useEffect(() => {
    void cargar();
    window.addEventListener(EVENTO_PROYECTO_OBUMA, cargar);
    return () => window.removeEventListener(EVENTO_PROYECTO_OBUMA, cargar);
  }, [cargar]);

  if (folio === undefined) return null;
  const actual = folio ? opciones?.find(o => String(o.folio) === folio) : undefined;
  const cambia = !!folio;

  const guardar = async () => {
    const nuevo = opciones?.find(o => String(o.folio) === elegido);
    if (!nuevo) return;
    setGuardando(true);
    try {
      const res = await fetch(`/api/compras/${negocioId}/reparto`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hito: 'carpetaProyectoCreada', activo: true, carpetaProyectoId: String(nuevo.folio),
          nota: `${cambia ? `Cambiado del proyecto N° ${folio} al` : 'Vinculado al proyecto'} N° ${nuevo.folio} de Obuma${nuevo.nombre ? ` — ${nuevo.nombre}` : ''}.`,
        }),
      });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo guardar.');
      toast.success(cambia ? 'Proyecto cambiado' : 'Proyecto vinculado', `N° ${nuevo.folio} · ${nuevo.nombre}`);
      setAbierto(false); setElegido('');
      await cargar();
      window.dispatchEvent(new Event(EVENTO_PROYECTO_OBUMA));
      recargar();
    } catch (e: any) { toast.error('No se pudo guardar el proyecto', e.message); }
    finally { setGuardando(false); }
  };

  const pie = (
    <>
      <Boton variante="secundario" onClick={() => setAbierto(false)} disabled={guardando}>Cancelar</Boton>
      <Boton variante={cambia ? 'peligro' : 'primario'} onClick={guardar} disabled={!elegido || elegido === folio || guardando}>
        {guardando ? 'Guardando…' : cambia ? 'Cambiar proyecto' : 'Vincular proyecto'}
      </Boton>
    </>
  );

  return (
    <div className="bg-slate-50 border-t border-linea dark:border-slate-800 px-4 py-2 flex items-center gap-2 flex-wrap text-[12px]" data-testid="proyecto-obuma-fila">
      <span className="text-xs font-medium text-tinta-2 flex-shrink-0">Proyecto Obuma</span>
      {folio ? (
        <span className="font-semibold text-tinta dark:text-slate-100">
          PR-{folio}{actual?.nombre ? <span className="font-normal text-tinta-2"> · {actual.nombre.replace(/^PR-?\s*\d*\s*/i, '')}</span> : null}
          {actual?.estado ? <span className="font-normal text-tinta-2 text-xs"> · {actual.estado}</span> : null}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" /> Sin proyecto de Obuma
          <span className="font-normal text-tinta-2 text-xs">· sin él no se pueden emitir órdenes de compra</span>
        </span>
      )}
      {puedeOperar && (
        <button type="button" onClick={() => { setElegido(''); setAbierto(true); }} className="text-xs font-semibold text-teal-700 hover:text-teal-800">
          {cambia ? 'Cambiar' : 'Vincular'}
        </button>
      )}
      {!folio && (
        <a href="https://app.obuma.cl/obuma2.0/home.php" target="_blank" rel="noreferrer" className="text-xs font-medium text-teal-700 hover:text-teal-800">Crear en Obuma ↗</a>
      )}

      <Modal open={abierto} onClose={() => setAbierto(false)} sinCerrar={guardando} size="md" title={cambia ? 'Cambiar el proyecto de Obuma' : 'Vincular el proyecto de Obuma'} footer={pie}>
        <div className="space-y-3 text-[13px]">
          {cambia && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-amber-900" role="alert">
              <p className="font-semibold">Ojo: esto cambia dónde se cuenta el costo de esta licitación.</p>
              <p className="mt-0.5 text-[12.5px]">
                Hoy está en el proyecto <b>PR-{folio}</b>. Las órdenes de compra ya emitidas siguen en Obuma con su proyecto de siempre; no se mueven solas.
                Cámbialo solo si el vínculo actual está equivocado.
              </p>
            </div>
          )}
          <label className="block">
            <span className="text-xs font-medium text-tinta-2">Proyecto de Obuma</span>
            <select value={elegido} onChange={e => setElegido(e.target.value)} data-testid="proyecto-obuma-fila-select"
              className="mt-1 w-full text-sm border border-linea rounded-lg px-2.5 py-2 outline-none focus:ring-2 focus:ring-marca/40 bg-white">
              <option value="">{opciones == null ? 'Cargando proyectos de Obuma…' : 'Elige el proyecto…'}</option>
              {(opciones ?? []).some(x => x.sugerido) && (
                <optgroup label="Mencionan esta licitación">
                  {(opciones ?? []).filter(x => x.sugerido).map(x => <option key={x.folio} value={x.folio}>N° {x.folio} · {x.nombre}{x.cliente ? ` · ${x.cliente}` : ''}</option>)}
                </optgroup>
              )}
              <optgroup label="Todos los proyectos">
                {(opciones ?? []).filter(x => !x.sugerido).map(x => <option key={x.folio} value={x.folio}>N° {x.folio} · {x.nombre}{x.estado ? ` · ${x.estado}` : ''}</option>)}
              </optgroup>
            </select>
          </label>
          <p className="text-xs text-tinta-2">¿No está? La API de Obuma no deja crear proyectos: créalo en Obuma y vuelve; la lista se actualiza sola cada 30 minutos.</p>
        </div>
      </Modal>
    </div>
  );
}
