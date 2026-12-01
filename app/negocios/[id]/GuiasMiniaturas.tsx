'use client';

// «Entrega y acta»: las guías de despacho de Obuma del negocio en miniatura, debajo de las órdenes de compra (misma forma). Cada una dice si
// está en el centro de costo del proyecto o en otro. «Enlazar» anota sus folios como N° de guía de la entrega; los PDF no se guardan.
// Solo aparece donde la empresa usa Obuma (la ruta responde 403 en las demás).
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconLoader2 as Loader2 } from '@tabler/icons-react';
import { MiniaturaDoc } from './MiniaturaDoc';
import { Boton } from '@/app/components/ui/kit/Boton';
import { useConfirm } from '@/app/components/ui/confirm';
import { useToast } from '@/app/components/ui/toast';

interface Guia { folio: string; fecha: string; neto: number; anulada: boolean; xml: string | null; pdf: string | null; centroNombre: string | null; delProyecto: boolean; esVenta: boolean }
interface Datos { guias: Guia[]; proyecto: { folio: string | null; centro: string | null }; consultadoAt: string }

// Las guías quedan guardadas en LICITANK: Obuma se consulta solo con los botones «Extraer guías desde Obuma» / «Actualizar desde Obuma».
const LISTAS = new Map<number, Datos>();
const BLOBS = new Map<string, string>();

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const fechaCorta = (f: string) => f.split('-').reverse().join('-');

// El PDF es la copia de consulta armada desde el XML (sin timbre del SII): se pide solo cuando la tarjeta se ve.
function MiniaturaGuia({ url, guia, enEntrega, onSacar }: { url: string; guia: Guia; enEntrega: boolean; onSacar?: () => void }) {
  const clave = `${url}:${guia.folio}`;
  const [src, setSrc] = useState<string | null>(BLOBS.get(clave) ?? null);
  const [visible, setVisible] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  const verPdf = `${url}?pdf=${encodeURIComponent(guia.folio)}`;
  useEffect(() => {
    const el = caja.current; if (!el) return;
    const o = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { setVisible(true); o.disconnect(); } }, { rootMargin: '200px' });
    o.observe(el); return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || !guia.xml || BLOBS.has(clave)) return;
    let vivo = true;
    fetch(verPdf).then(r => (r.ok ? r.blob() : Promise.reject()))
      .then(b => { const u = URL.createObjectURL(b); BLOBS.set(clave, u); if (vivo) setSrc(u); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [visible, guia.xml, verPdf, clave]);
  return (
    <div ref={caja} className="flex-shrink-0 w-[114px]">
      <MiniaturaDoc src={src} titulo={`Guía ${guia.folio}${guia.anulada ? ' (anulada)' : ''}`} detalle={fechaCorta(guia.fecha)}
        onAbrir={() => { const destino = guia.xml ? verPdf : guia.pdf; if (destino) window.open(destino, '_blank', 'noopener'); }} />
      <p className="mt-1 text-[11px] font-semibold tabular-nums leading-snug text-tinta dark:text-slate-200">{clp(guia.neto)} neto</p>
      <p title={guia.centroNombre || undefined} className={`text-[10.5px] leading-snug ${guia.delProyecto ? 'text-teal-700' : 'text-amber-700'}`}>
        {guia.delProyecto ? 'Centro de costo del proyecto' : guia.centroNombre ? 'Otro centro de costo' : 'Sin centro de costo'}
      </p>
      {!guia.esVenta && <p className="text-[10.5px] font-semibold leading-snug text-zinc-500">No se enlaza: $0 o traslado que no es venta</p>}
      {enEntrega && <p className="text-[10.5px] font-semibold text-teal-800">En la entrega</p>}
      {onSacar && <button onClick={onSacar} className="text-[10.5px] leading-snug text-tinta-2 underline hover:text-rose-700 dark:text-slate-400">No es de esta</button>}
    </div>
  );
}

export function GuiasMiniaturas({ negocioId, actuales, puedeOperar, guardando, onEnlazar }: {
  negocioId: number; actuales: string | null; puedeOperar: boolean; guardando: boolean; onEnlazar: (numeros: string) => void;
}) {
  const url = `/api/compras/${negocioId}/guia-despacho-obuma`;
  const [datos, setDatos] = useState<Datos | null>(LISTAS.get(negocioId) ?? null);
  const [error, setError] = useState(false);
  const [noAplica, setNoAplica] = useState(false);

  const [actualizando, setActualizando] = useState(false);
  const [sinExtraer, setSinExtraer] = useState(false);

  const cargar = useCallback(async (actualizar: boolean) => {
    setError(false); setActualizando(actualizar);
    try {
      const r = await fetch(`${url}?guias=1${actualizar ? '&actualizar=1' : ''}`);
      if (r.status === 403) { setNoAplica(true); return; }
      const d = await r.json();
      if (!d?.success) throw new Error();
      if (d.sinExtraer) { setSinExtraer(true); return; }
      setSinExtraer(false);
      // Al actualizar, las miniaturas se vuelven a pedir.
      if (actualizar) for (const k of BLOBS.keys()) if (k.startsWith(`${url}:`)) BLOBS.delete(k);
      LISTAS.set(negocioId, d); setDatos(d);
    } catch { setError(true); }
    finally { setActualizando(false); }
  }, [url, negocioId]);
  useEffect(() => { cargar(false); }, [cargar]);

  const confirmar = useConfirm();
  const toast = useToast();
  const sacar = async (folio: string, enEntrega: boolean) => {
    const ok = await confirmar({
      titulo: `¿La guía ${folio} no es de esta licitación?`,
      mensaje: `Sale de este negocio y queda en «Guías sin licitación». En Obuma no cambia nada. Deja de contar en el control de guías repetidas de este negocio.${enEntrega ? ' Su número sigue anotado en la entrega: corrígelo ahí.' : ''}`,
      confirmarLabel: 'Sacar de aquí', peligro: true,
    });
    if (!ok) return;
    try {
      const r = await fetch(`${url}?folio=${encodeURIComponent(folio)}`, { method: 'DELETE' });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo sacar.');
      await cargar(false);
    } catch (e) { toast.error('No se pudo sacar la guía', e instanceof Error ? e.message : ''); }
  };

  if (noAplica) return null;
  // Lo ya anotado (a mano o leído del escaneo) se conserva: solo se agregan los folios vigentes de Obuma que falten.
  const anotados: string[] = actuales?.match(/\d+/g) ?? [];
  const guias = [...(datos?.guias ?? [])].sort((a, b) => Number(a.folio) - Number(b.folio));
  const porEnlazar = guias.filter(g => !g.anulada && g.esVenta && !anotados.includes(g.folio)).map(g => g.folio);
  const proyecto = [datos?.proyecto.folio && `Proyecto PR-${datos.proyecto.folio}`, datos?.proyecto.centro && `centro de costo ${datos.proyecto.centro}`].filter(Boolean).join(' · ');

  return (
    <div className="bg-white border border-linea rounded-2xl shadow-tarjeta dark:bg-slate-900 dark:border-slate-800 p-5 mb-3" data-testid="guias-miniaturas">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <p className="text-[12.5px] font-medium text-tinta-2 dark:text-slate-300">Guías de despacho en Obuma{proyecto && <span className="text-xs font-normal text-tinta-3 dark:text-slate-500"> · {proyecto}</span>}</p>
        <div className="flex items-center gap-3 flex-wrap">
        {datos && (
          <span className="text-[11px] text-zinc-400">
            Traídas de Obuma el {fechaCorta(datos.consultadoAt.slice(0, 10))} {datos.consultadoAt.slice(11, 16)} ·{' '}
            <button onClick={() => cargar(true)} disabled={actualizando} className="font-semibold text-teal-700 hover:underline disabled:opacity-50">
              {actualizando ? 'Actualizando…' : 'Actualizar desde Obuma'}
            </button>
          </span>
        )}
        {puedeOperar && porEnlazar.length > 0 && (
          <button onClick={() => onEnlazar([...(actuales ? [actuales] : []), ...porEnlazar].join(', '))} disabled={guardando}
            className="inline-flex items-center gap-2 text-[12px] font-semibold px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50">
            {guardando && <Loader2 size={13} className="animate-spin" />}
            {porEnlazar.length === 1 ? `Enlazar guía ${porEnlazar[0]} a la entrega` : `Enlazar ${porEnlazar.length} guías a la entrega`}
          </button>
        )}
        </div>
      </div>
      {!datos && !error && !sinExtraer && <p className="inline-flex items-center gap-2 text-[12px] text-zinc-500"><Loader2 size={13} className="animate-spin" /> Cargando guías…</p>}
      {!datos && !error && sinExtraer && (
        <div className="flex items-center gap-3 flex-wrap">
          <Boton variante="primario" tamano="sm" onClick={() => cargar(true)} disabled={actualizando} data-testid="extraer-guias"
            icono={actualizando ? <Loader2 size={14} className="animate-spin" /> : undefined}>
            {actualizando ? 'Extrayendo…' : 'Extraer guías desde Obuma'}
          </Boton>
          <p className="text-[12px] text-tinta-2 dark:text-slate-400">Busca las guías del proyecto de esta licitación y las guarda en LICITANK. Tarda unos 20 segundos.</p>
        </div>
      )}
      {error && <p className="text-[12px] text-zinc-500">No se pudieron consultar las guías en Obuma. <button onClick={() => cargar(!!datos || sinExtraer)} className="font-semibold text-teal-700 hover:underline">Reintentar</button></p>}
      {datos && guias.length === 0 && <p className="text-[12px] text-zinc-500">No se encontraron guías de esta licitación entre las más recientes de Obuma. Puedes subir la guía firmada más abajo.</p>}
      {guias.length > 0 && <div className="flex gap-3 overflow-x-auto pb-1">{guias.map(g => <MiniaturaGuia key={g.folio} url={url} guia={g} enEntrega={anotados.includes(g.folio)} onSacar={puedeOperar ? () => sacar(g.folio, anotados.includes(g.folio)) : undefined} />)}</div>}
    </div>
  );
}
