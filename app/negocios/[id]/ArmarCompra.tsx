'use client';

// ARMAR LA COMPRA — reemplaza a la lista de cientos de combinaciones. Tres bloques, de arriba hacia abajo:
//   1. Recomendadas: pocas (todo a un proveedor, más barata, más rápida, equilibrada), cada una con su razón; «Usar esta» las marca en la matriz.
//   2. Tu compra: lo que vas eligiendo en la matriz, con su costo, plazo, viajes y avisos; «Elegir esta compra» la deja para aprobación.
//   3. Compra elegida → costeo: la compra elegida se carga al costeo («Costo unit. REAL» de cada línea) con un clic y a la vista.
import { Fragment, useEffect, useState } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { tieneFleteConCasilla } from '@/app/lib/compras-flete-core';
import { CasillaFlete } from './CasillaFlete';
import { ModalCombinacion, type Comb, type ItemComb } from './CombinacionesCompra';
import { IconCircleCheck as CheckCircle2, IconLoader2 as Loader2, IconAlertTriangle as AlertTriangle, IconTruck as Truck, IconClock as Clock, IconUsers as Users, IconArrowRight as Arrow, IconScale as Scale } from '@tabler/icons-react';

export type { Comb, ItemComb };
export interface Recomendada { comb: Comb; etiquetas: string[] }
export interface EvaluacionCompra { combinacion: Comb | null; faltan: Array<{ productoId: number; descripcion: string }>; sinOferta: Array<{ productoId: number; descripcion: string }>; errores: string[]; yaEnOtraOc?: string[] }
interface LineaTraslado { productoId: number; descripcion: string; proveedor: string; costoNeto: number; incluido: boolean; anterior: number | null; estado: 'CARGA' | 'IGUAL' | 'SIN_FILA' | 'SIN_LINK'; nota?: string | null }

const clp = (n: number | null | undefined) => (n == null ? '—' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n));
const RAZON: Record<string, { t: string; c: string }> = {
  UN_PROVEEDOR: { t: 'Todo a un proveedor', c: 'text-sky-800 bg-sky-50 border-sky-200' },
  EQUILIBRADA: { t: 'Equilibrada', c: 'text-teal-800 bg-teal-50 border-teal-200' },
  MAS_RAPIDA: { t: 'Más rápida', c: 'text-teal-800 bg-teal-50 border-teal-200' },
  MAS_BARATA: { t: 'Más barata', c: 'text-emerald-800 bg-emerald-50 border-emerald-200' },
};
const seleccionDe = (c: Comb): Record<number, number> => Object.fromEntries(c.items.map(i => [i.productoId, i.cotizacionId]));
const mismaSeleccion = (a: Record<number, number>, b: Record<number, number>) => { const ka = Object.keys(a), kb = Object.keys(b); return ka.length === kb.length && ka.every(k => a[Number(k)] === b[Number(k)]); };

const motivoPrecioDeHoy = (guardado: number) => `Actualizada a los precios de hoy (estaba en ${clp(guardado)})`;

/** La compra elegida quedó guardada con un total y hoy, con los mismos proveedores, suma otro. */
function AvisoPrecioViejo({ guardado, hoy, puedeOperar, actualizando, onActualizar }: { guardado: number; hoy: number; puedeOperar: boolean; actualizando: boolean; onActualizar: () => void }) {
  return (
    <div className="space-y-1.5 pt-1" data-testid="compra-precio-viejo">
      <p className="flex items-start gap-1.5 text-[13px] text-amber-800 dark:text-amber-300"><AlertTriangle size={15} className="mt-0.5 flex-shrink-0" />
        <span>Cambió un precio después de elegir esta compra: quedó guardada en <b className="font-semibold tabular-nums">{clp(guardado)}</b> y hoy suma <b className="font-semibold tabular-nums">{clp(hoy)}</b>. Actualízala antes de mandarla a aprobar.</span></p>
      {puedeOperar && (
        <>
          <button type="button" onClick={onActualizar} disabled={actualizando}
            className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 px-3.5 py-2 rounded-lg">
            {actualizando ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} {actualizando ? 'Actualizando…' : 'Actualizar a los precios de hoy'}
          </button>
          <p className="text-[11.5px] text-zinc-500">No cambia ningún proveedor. Si ya la mandaste, vuelve a enviarla; si ya estaba aprobada, hay que aprobarla de nuevo.</p>
        </>
      )}
    </div>
  );
}

/** Avisa, sin impedir seguir, qué hay que mirar antes de comprar. */
function AvisoLista({ titulo, nota, lista, testid }: { titulo: string; nota: string; lista: string[]; testid: string }) {
  if (!lista.length) return null;
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 px-3.5 py-2.5 text-amber-900 dark:text-amber-200" data-testid={testid}>
      <p className="flex items-start gap-1.5 text-[13px] font-semibold"><AlertTriangle size={15} className="mt-0.5 flex-shrink-0" /> {titulo} ({lista.length})</p>
      <ul className="mt-1 space-y-0.5 text-[12.5px]">{lista.slice(0, 8).map(t => <li key={t} className="break-words">{t}</li>)}{lista.length > 8 && <li>y {lista.length - 8} más</li>}</ul>
      <p className="mt-1 text-[12px]">{nota}</p>
    </div>
  );
}
const AvisoOtraOc = ({ lista }: { lista: string[] }) => <AvisoLista testid="aviso-otra-oc" titulo="Ya van en otra orden de compra" nota="Puedes seguir. Revisa que no se compren dos veces." lista={lista} />;

/** El mismo aviso en el paso «Aprobación y SKU», que es donde se manda a aprobar y donde se nota que el total no es el de hoy. */
export function PrecioDeHoy({ negocioId, puedeOperar, refresco, onActualizada }: { negocioId: number; puedeOperar: boolean; refresco: string; onActualizada: () => Promise<void> | void }) {
  const toast = useToast();
  const [dato, setDato] = useState<{ guardado: number; elegida: Comb } | null>(null);
  const [avisos, setAvisos] = useState<{ yaEnOtraOc: string[]; sinProveedor: string[] }>({ yaEnOtraOc: [], sinProveedor: [] });
  const [actualizando, setActualizando] = useState(false);
  useEffect(() => {
    let vivo = true;
    fetch(`/api/compras/${negocioId}/escenarios`).then(r => r.json()).then(d => {
      if (vivo && d.success) setAvisos({ yaEnOtraOc: d.yaEnOtraOc ?? [], sinProveedor: d.sinProveedor ?? [] });
      if (vivo) setDato(d.success && d.elegida && d.elegidoCostoGuardado != null ? { guardado: d.elegidoCostoGuardado, elegida: d.elegida } : null);
    }).catch(() => { /* sin este dato la pantalla se ve igual que antes */ });
    return () => { vivo = false; };
  }, [negocioId, refresco]);

  const alertas = <>
    <AvisoOtraOc lista={avisos.yaEnOtraOc} />
    <AvisoLista testid="aviso-sin-proveedor" titulo="Fuera de esta compra" nota="Puedes seguir con el resto. Estos productos todavía no tienen proveedor elegido." lista={avisos.sinProveedor} />
  </>;
  if (!dato || Math.abs(dato.elegida.costoTotal - dato.guardado) <= 1) return alertas;
  const actualizar = async () => {
    setActualizando(true);
    try {
      const res = await fetch(`/api/compras/${negocioId}/escenarios`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tipo: 'SELECCION', seleccion: seleccionDe(dato.elegida), justificacion: motivoPrecioDeHoy(dato.guardado) }),
      });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo actualizar');
      toast.success('Precio actualizado', 'Ahora envíala a aprobar con el total de hoy.');
      setDato(null);
      await onActualizada();
    } catch (e: any) { toast.error('No se pudo actualizar el precio', e.message); } finally { setActualizando(false); }
  };
  return <>
    <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 px-3.5 py-2.5">
      <AvisoPrecioViejo guardado={dato.guardado} hoy={dato.elegida.costoTotal} puedeOperar={puedeOperar} actualizando={actualizando} onActualizar={actualizar} />
    </div>
    {alertas}
  </>;
}

/** Producto cuya cantidad a comprar se cambió en Compara precios (migration-179): se avisa aquí para que se vea antes de mandar a aprobar. */
export interface CambioCantidad { productoId: number; descripcion: string; cantidad: number | null; costeo: number | null; motivo: string; por: string | null }

export function ArmarCompra({ negocioId, recomendadas, elegida, costoGuardado, compra, setCompra, evaluacion, evaluando, puedeOperar, onElegida, onCambiarFlete, cambiosCantidad = [] }: {
  negocioId: number; recomendadas: Recomendada[]; elegida: Comb | null; /** Total con que quedó guardada la compra elegida (el que se manda a aprobar). */ costoGuardado: number | null; compra: Record<number, number>; setCompra: (s: Record<number, number>) => void;
  evaluacion: EvaluacionCompra | null; evaluando: boolean; puedeOperar: boolean; onElegida: () => Promise<void>; onCambiarFlete?: (cotizacionId: number, elegido: boolean) => Promise<void>; cambiosCantidad?: CambioCantidad[];
}) {
  const cambioDe = new Map(cambiosCantidad.map(c => [c.productoId, c]));
  const toast = useToast();
  const [just, setJust] = useState('');
  const [eligiendo, setEligiendo] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);   // clave de la recomendada cuyo detalle está abierto
  // Compras rápidas (tienda, sin cotización ni ficha) del negocio: «Tu compra» las marca «Ya comprada» o «Por comprar» y con su estado de aprobación.
  const [rapidas, setRapidas] = useState<Record<number, { estado: 'PENDIENTE' | 'APROBADA' | 'RECHAZADA'; yaComprada: boolean }>>({});
  useEffect(() => {
    let vivo = true;
    fetch(`/api/compras/${negocioId}/compra-rapida`).then(r => r.json()).then(d => {
      if (vivo && d.success) setRapidas(Object.fromEntries((d.compras || []).map((c: any) => [c.productoId, { estado: c.estado, yaComprada: !!c.yaComprada }])));
    }).catch(() => { /* sin compras rápidas: la lista se ve igual */ });
    return () => { vivo = false; };
  }, [negocioId, elegida?.clave, compra]);

  const seleccionElegida = elegida ? seleccionDe(elegida) : null;
  const esLaElegida = !!seleccionElegida && mismaSeleccion(compra, seleccionElegida);
  const comb = evaluacion?.combinacion ?? null;
  const esMasRapida = !!comb && comb.etiquetas.includes('MAS_RAPIDO');
  // Mismos proveedores pero otro precio (se corrigió una cotización después de elegir): lo guardado, que es lo que se manda a aprobar, quedó viejo.
  const precioViejo = esLaElegida && !!comb && costoGuardado != null && Math.abs(comb.costoTotal - costoGuardado) > 1;
  const n = Object.keys(compra).length;

  const elegir = async (seleccion: Record<number, number> = compra, justificacion: string | null = esMasRapida ? null : just.trim()) => {
    setEligiendo(true);
    try {
      const res = await fetch(`/api/compras/${negocioId}/escenarios`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo: 'SELECCION', seleccion, justificacion }),
      });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo elegir');
      toast.success('Compra elegida', 'Queda lista para pedir la aprobación.');
      setJust('');
      await onElegida();
    } catch (e: any) { toast.error('No se pudo elegir la compra', e.message); } finally { setEligiendo(false); }
  };

  return (
    <div className="space-y-3">
      {cambiosCantidad.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5" data-testid="cambios-cantidad">
          <p className="text-[13px] font-semibold text-amber-900">Cantidades distintas a las del costeo ({cambiosCantidad.length})</p>
          <p className="text-[12px] text-amber-800">Estas compras ya usan la cantidad a comprar. El costeo no se cambió.</p>
          <ul className="mt-1 space-y-0.5 text-[12.5px] text-amber-900">
            {cambiosCantidad.map(c => (
              <li key={c.productoId}><b>{c.descripcion.length > 60 ? `${c.descripcion.slice(0, 60)}…` : c.descripcion}:</b> se compran <b>{c.cantidad ?? '—'}</b> en vez de {c.costeo ?? '—'} — {c.motivo}{c.por && <span className="text-amber-700/80"> ({c.por})</span>}</li>
            ))}
          </ul>
        </div>
      )}
      {recomendadas.length > 0 && (
        <div className="bg-white rounded-xl border border-zinc-200 p-3.5 space-y-2.5">
          <div>
            <p className="text-[14px] font-semibold text-zinc-900">Compras recomendadas</p>
            <p className="text-[12.5px] text-zinc-500">Las pocas formas que vale la pena mirar. Toca una para ver su detalle (proveedores, cotizaciones, precios y avisos) y elegirla; «Marcar en la matriz» te deja cambiar cualquier producto a mano.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {recomendadas.map(({ comb: c, etiquetas }) => {
              const activa = mismaSeleccion(compra, seleccionDe(c));
              return (
                <div key={c.clave} role="button" tabIndex={0} onClick={() => setAbierta(c.clave)} onKeyDown={e => { if (e.key === 'Enter') setAbierta(c.clave); }}
                  className={`rounded-xl border p-3 cursor-pointer hover:shadow-sm transition ${activa ? 'border-teal-500 ring-1 ring-teal-200 bg-teal-50/30' : 'border-zinc-200 bg-white'}`}>
                  <div className="flex flex-wrap gap-1">
                    {etiquetas.map(e => <span key={e} className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-full border ${RAZON[e]?.c}`}>{RAZON[e]?.t ?? e}</span>)}
                  </div>
                  <p className="text-[12.5px] font-semibold text-zinc-800 mt-1.5 leading-snug">{c.proveedores.join(' + ')}</p>
                  <p className="text-[18px] font-semibold text-zinc-900 tabular-nums">{clp(c.costoTotal)}</p>
                  <div className="flex items-center gap-3 mt-1 text-[12px] text-zinc-500">
                    <span className="flex items-center gap-1"><Users size={12} />{c.nProveedores}</span>
                    <span className="flex items-center gap-1"><Truck size={12} />{c.viajes}</span>
                    <span className="flex items-center gap-1"><Clock size={12} />{c.diasEstimados != null ? `${c.diasEstimados} d` : 'sin plazo'}</span>
                    {c.avisos.length > 0 && <span className="flex items-center gap-1 text-amber-600"><AlertTriangle size={12} />{c.avisos.length}</span>}
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <span className="text-[12px] font-semibold text-teal-700">Ver detalle →</span>
                    <button type="button" onClick={e => { e.stopPropagation(); setCompra(seleccionDe(c)); }} disabled={activa}
                      className="text-[12px] font-semibold text-zinc-500 hover:text-teal-800 disabled:text-zinc-300">{activa ? 'Marcada en la matriz' : 'Marcar en la matriz'}</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {abierta && (() => {
        const r = recomendadas.find(x => x.comb.clave === abierta);
        if (!r) return null;
        const yaElegida = !!seleccionElegida && mismaSeleccion(seleccionDe(r.comb), seleccionElegida);
        return <ModalCombinacion c={r.comb} elegida={yaElegida} puedeOperar={puedeOperar} eligiendo={eligiendo} onClose={() => setAbierta(null)}
          onElegir={async (j) => { await elegir(seleccionDe(r.comb), j); setAbierta(null); }} />;
      })()}

      <div className={`rounded-xl border-2 p-3.5 ${n === 0 ? 'border-dashed border-zinc-200 bg-zinc-50/50' : 'border-teal-200 bg-white'}`}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-[14px] font-semibold text-zinc-900">Tu compra</p>
            {n === 0 && <p className="text-[12.5px] text-zinc-500 mt-0.5">Todavía no elegiste nada. Toca un precio en la matriz, usa «Comprar todo aquí» o «Usar esta» en una recomendada.</p>}
          </div>
          {n > 0 && puedeOperar && (
            <button type="button" onClick={() => setCompra({})} className="text-[12px] font-semibold text-zinc-500 hover:text-zinc-800">Empezar de nuevo</button>
          )}
        </div>

        {n > 0 && (
          <div className="mt-2 space-y-2">
            {evaluando && !comb && <p className="text-[12.5px] text-zinc-400 flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" /> Calculando…</p>}
            {evaluacion?.errores.map((e, i) => <p key={i} className="text-[12.5px] text-rose-800 bg-rose-50 border border-rose-100 rounded px-2 py-1">{e}</p>)}
            {comb && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[12px]">
                  <Caja t="Mercadería" v={clp(comb.costoMercaderia)} nota="sin fletes" />
                  <Caja t="Flete" v={clp(comb.costoLogistico)} nota={comb.fleteSinConfirmar ? 'sin confirmar' : (comb.costoFleteContratado ?? 0) > 0 ? 'confirmado' : undefined} notaOk={!comb.fleteSinConfirmar && (comb.costoFleteContratado ?? 0) > 0} />
                  <Caja t="Total" v={clp(comb.costoTotal)} fuerte />
                  <Caja t="Proveedores / viajes" v={`${comb.nProveedores} / ${comb.viajes}`} />
                  <Caja t="Plazo mayor" v={comb.diasEstimados != null ? `${comb.diasEstimados} días` : 'sin declarar'} />
                </div>
                {(() => {
                  // Qué se le compra a cada proveedor y cuánto es el total de cada uno (mercadería + su flete + servicios de transporte).
                  const grupos = new Map<string, { proveedor: string; items: ItemComb[]; fletes: Map<number, number>; casillas: Map<number, { monto: number; elegido: boolean }> }>();
                  for (const i of comb.items) {
                    const g = grupos.get(i.proveedor) ?? { proveedor: i.proveedor, items: [], fletes: new Map<number, number>(), casillas: new Map<number, { monto: number; elegido: boolean }>() };
                    g.items.push(i);
                    if (!i.esServicio && i.fleteMonto != null && tieneFleteConCasilla(i)) g.casillas.set(i.cotizacionId, { monto: i.fleteMonto, elegido: !!i.fleteElegido });
                    else if (!i.esServicio && i.fleteMonto != null && i.fleteMonto > 0 && i.incluyeFlete !== true) g.fletes.set(i.cotizacionId, i.fleteMonto);   // un flete por cotización
                    grupos.set(i.proveedor, g);
                  }
                  const lista = [...grupos.values()].map(g => {
                    const mercaderia = g.items.filter(i => !i.esServicio).reduce((a, i) => a + (i.subtotal ?? 0), 0);
                    const servicios = g.items.filter(i => i.esServicio).reduce((a, i) => a + (i.subtotal ?? 0), 0);
                    const flete = [...g.fletes.values()].reduce((a, v) => a + v, 0);
                    const conCasilla = [...g.casillas.values()].reduce((a, v) => a + (v.elegido ? v.monto : 0), 0);
                    return { ...g, mercaderia, servicios, flete, total: mercaderia + servicios + flete + conCasilla };
                  }).sort((a, b) => b.total - a.total);
                  const sumaGrupos = lista.reduce((a, g) => a + g.total, 0);
                  const resto = comb.costoTotal - sumaGrupos;
                  return (
                    <div className="space-y-2" data-testid="tu-compra-por-proveedor">
                      <p className="text-[11.5px] text-zinc-400 px-1">Toca un proveedor para ver el detalle de lo que se le compra.</p>
                      {lista.map(g => (
                        <div key={g.proveedor} className="space-y-1.5">
                        <details className="group rounded-lg border border-zinc-200 bg-white [&[open]>summary]:border-b" data-testid={`tu-compra-proveedor-${g.proveedor}`}>
                          <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3 px-3 py-2 bg-zinc-50 border-zinc-200 rounded-lg group-open:rounded-b-none hover:bg-zinc-100 [&::-webkit-details-marker]:hidden">
                            <p className="text-[13px] font-semibold text-zinc-900 truncate"><span className="mr-1.5 inline-block text-zinc-400 transition-transform group-open:rotate-90" aria-hidden>▸</span>{g.proveedor}
                              <span className="ml-2 text-[11.5px] font-normal text-zinc-500">{g.items.filter(i => !i.esServicio).length} producto{g.items.filter(i => !i.esServicio).length === 1 ? '' : 's'}</span></p>
                            <p className="text-[13px] font-semibold text-zinc-900 tabular-nums whitespace-nowrap"><span className="mr-1.5 text-[11px] font-normal text-zinc-500">Total a este proveedor</span>{clp(g.total)}</p>
                          </summary>
                          <ul className="px-3 py-1.5 text-[12.5px] text-zinc-700 divide-y divide-zinc-100">
                            {[...g.items].sort((a, b) => Number(!!a.esServicio) - Number(!!b.esServicio)).map(i => {
                              const r = rapidas[i.productoId];
                              return (
                                <li key={i.productoId} className="grid grid-cols-[1fr_auto] gap-x-4 py-1" data-testid={`tu-compra-${i.productoId}`}>
                                  <span className="min-w-0">
                                    {i.esServicio && <span className="mr-1.5 text-[10.5px] font-semibold px-1.5 py-0.5 rounded border bg-sky-50 text-sky-800 border-sky-200">🚚 FLETE</span>}
                                    <span title={i.descripcion}>{i.descripcion.length > 110 ? `${i.descripcion.slice(0, 110).trim()}…` : i.descripcion}</span>
                                    {r && (
                                      <span className={`ml-2 text-[10.5px] font-semibold px-1.5 py-0.5 rounded border ${r.yaComprada ? 'bg-sky-50 text-sky-800 border-sky-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}
                                        title="Compra rápida: se compró (o se compra) en una tienda, sin cotización ni ficha">
                                        ⚡ {r.yaComprada ? 'Ya comprada' : 'Por comprar'} · {r.estado === 'APROBADA' ? (r.yaComprada ? 'ratificada' : 'aprobada') : r.estado === 'RECHAZADA' ? 'rechazada' : 'por aprobar'}
                                      </span>
                                    )}
                                    {cambioDe.has(i.productoId) && (
                                      <span className="ml-2 text-[10.5px] font-semibold px-1.5 py-0.5 rounded border bg-amber-50 text-amber-800 border-amber-200" title={cambioDe.get(i.productoId)!.motivo}>
                                        {cambioDe.get(i.productoId)!.cantidad} en vez de {cambioDe.get(i.productoId)!.costeo ?? '—'}
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-right tabular-nums whitespace-nowrap text-zinc-500">
                                    {i.cantidad != null && i.precioUnitario != null ? `${i.cantidad.toLocaleString('es-CL')} × ${clp(i.precioUnitario)} = ` : ''}
                                    <b className="font-semibold text-zinc-900">{clp(i.subtotal ?? i.precioUnitario)}</b>
                                  </span>
                                </li>
                              );
                            })}
                            {g.flete > 0 && (
                              <li className="grid grid-cols-[1fr_auto] gap-x-4 py-1 text-zinc-600">
                                <span>Flete que cobra este proveedor <span className="text-zinc-400">(aparte, neto)</span></span>
                                <b className="font-semibold tabular-nums text-zinc-900">{clp(g.flete)}</b>
                              </li>
                            )}
                          </ul>
                        </details>
                        {/* El flete se ve y se elige sin abrir el detalle del proveedor. */}
                        {[...g.casillas].map(([cotId, f]) => (
                          <div key={cotId} className="px-3"><CasillaFlete cotizacionId={cotId} proveedor={g.proveedor} monto={f.monto} elegido={f.elegido} onCambiar={puedeOperar ? onCambiarFlete : undefined} /></div>
                        ))}
                        </div>
                      ))}
                      {Math.abs(resto) >= 1 && (
                        <p className="text-[11.5px] text-zinc-500 px-1">Otros costos de la compra (fletes por viaje u otros ajustes) que no son de un proveedor en particular: {clp(resto)}.</p>
                      )}
                      <p className="flex items-baseline justify-between px-1 text-[13px] font-semibold text-zinc-900">
                        <span>Total de la compra ({lista.length} proveedor{lista.length === 1 ? '' : 'es'})</span><span className="tabular-nums">{clp(comb.costoTotal)}</span>
                      </p>
                    </div>
                  );
                })()}
                <AvisoOtraOc lista={evaluacion?.yaEnOtraOc ?? []} />
                {comb.avisos.map((a, i) => <p key={i} className="text-[12px] text-amber-800 bg-amber-50 border border-amber-100 rounded px-2 py-1">• {a}</p>)}
              </>
            )}
            {evaluacion && evaluacion.faltan.length > 0 && (
              <p className="text-[12.5px] text-amber-800 bg-amber-50 border border-amber-100 rounded px-2 py-1">Todavía sin proveedor ({evaluacion.faltan.length}): {evaluacion.faltan.map(f => f.descripcion.slice(0, 45)).join(', ')}. Puedes elegir esta compra parcial para adelantarla y marcar el resto después.</p>
            )}
            {evaluacion && evaluacion.sinOferta.length > 0 && (
              <p className="text-[12.5px] text-rose-800 bg-rose-50 border border-rose-100 rounded px-2 py-1">Nadie cotizó todavía: {evaluacion.sinOferta.map(f => f.descripcion.slice(0, 45)).join(', ')}.</p>
            )}

            {precioViejo && !evaluando && evaluacion?.errores.length === 0 ? (
              <AvisoPrecioViejo guardado={costoGuardado!} hoy={comb!.costoTotal} puedeOperar={puedeOperar} actualizando={eligiendo}
                onActualizar={() => elegir(compra, motivoPrecioDeHoy(costoGuardado!))} />
            ) : esLaElegida ? (
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-emerald-700"><CheckCircle2 size={15} /> Esta es la compra elegida: pide su aprobación en el paso siguiente.</p>
            ) : puedeOperar && comb && evaluacion && evaluacion.errores.length === 0 && (
              <div className="space-y-1.5 pt-1">
                {!esMasRapida && (
                  <input value={just} onChange={e => setJust(e.target.value)} placeholder="¿Por qué esta compra y no la más rápida? (queda registrado)"
                    className="w-full text-[12.5px] border border-amber-300 rounded-lg px-2.5 py-1.5 outline-none focus:ring-1 focus:ring-amber-500" />
                )}
                <button type="button" onClick={() => elegir()} disabled={eligiendo || (!esMasRapida && !just.trim())}
                  className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 px-3.5 py-2 rounded-lg">
                  {eligiendo ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} {evaluacion.faltan.length > 0 ? 'Elegir esta compra parcial' : 'Elegir esta compra'}
                </button>
                <p className="text-[11.5px] text-zinc-400">Al elegirla se invalida la aprobación de compra previa; las decisiones por producto que no cambiaron se conservan.</p>
              </div>
            )}
          </div>
        )}
      </div>

      {elegida && <CargarCompraAlCosteo negocioId={negocioId} proveedores={elegida.proveedores} costoTotal={elegida.costoTotal} refresco={elegida.clave} puedeOperar={puedeOperar} onCargado={onElegida} />}
    </div>
  );
}

// «Cargarla al costeo»: se usa en el paso 3 de Cotizaciones y también en «Aprobación y SKU», que es donde
// queda el encargado después de pedir la aprobación (pedido 21-oct-2026, negocio 609).
export function CargarCompraAlCosteo({ negocioId, proveedores, costoTotal, refresco, puedeOperar, onCargado }: {
  negocioId: number; proveedores?: string[]; costoTotal?: number | null; refresco?: string; puedeOperar: boolean; onCargado?: () => Promise<void> | void;
}) {
  const toast = useToast();
  const [plan, setPlan] = useState<{ hayCompraElegida: boolean; lineas: LineaTraslado[]; aviso: string | null } | null>(null);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/compras/${negocioId}/costeo-compra`).then(r => r.json()).then(d => {
      if (vivo && d.success) setPlan({ hayCompraElegida: d.hayCompraElegida, lineas: d.lineas || [], aviso: d.aviso ?? null });
    }).catch(() => { /* sin plan: el panel no se muestra */ });
    return () => { vivo = false; };
  }, [negocioId, refresco]);

  const cargarAlCosteo = async () => {
    setCargando(true);
    try {
      const res = await fetch(`/api/compras/${negocioId}/costeo-compra`, { method: 'POST' });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo cargar');
      setPlan({ hayCompraElegida: d.hayCompraElegida, lineas: d.lineas || [], aviso: d.aviso ?? null });
      toast.success('Cargado al costeo', `${d.cargadas} línea(s) con su costo real y respaldo.`);
      await onCargado?.();
    } catch (e: any) { toast.error('No se pudo cargar al costeo', e.message); } finally { setCargando(false); }
  };

  if (!plan || !plan.hayCompraElegida) return null;
  const nombres = proveedores ?? [...new Set(plan.lineas.map(l => l.proveedor))];
  return (
        <div className="bg-white rounded-xl border border-zinc-200 p-3.5 space-y-2">
          <div className="flex items-start gap-2">
            <Scale size={16} className="text-zinc-400 mt-0.5" />
            <div>
              <p className="text-[14px] font-semibold text-zinc-900">Compra elegida{nombres.length > 0 && `: ${nombres.join(' + ')}`}{costoTotal != null && ` · ${clp(costoTotal)}`}</p>
              <p className="text-[12.5px] font-semibold text-zinc-700">Cargarla al costeo</p>
              <p className="text-[12.5px] text-zinc-500">Pone el costo neto de cada proveedor elegido en «Costo unit. REAL» del costeo, con su cotización como respaldo. No toca nada más del costeo. El flete no se carga aquí: va como gasto extra.</p>
            </div>
          </div>
          {plan.aviso && <p className="text-[12.5px] text-amber-800">{plan.aviso}</p>}
          {plan.lineas.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-left text-zinc-400 text-[11px]"><th className="py-1 pr-3">Producto</th><th className="py-1 pr-3">Proveedor</th><th className="py-1 pr-3">Hoy en el costeo</th><th className="py-1 pr-3">Se carga</th><th className="py-1">Estado</th></tr></thead>
                <tbody>
                  {plan.lineas.map(l => (
                    <Fragment key={l.productoId}>
                    <tr className="border-t border-zinc-100">
                      <td className="py-1.5 pr-3 max-w-[260px] truncate" title={l.descripcion}>{l.descripcion}</td>
                      <td className="py-1.5 pr-3">{l.proveedor}</td>
                      <td className="py-1.5 pr-3 text-zinc-500">{l.anterior != null ? clp(l.anterior) : 'vacío'}</td>
                      <td className="py-1.5 pr-3 font-semibold">{clp(l.costoNeto)}{l.incluido && <span className="text-[11px] font-normal text-sky-700"> (incluido)</span>}</td>
                      <td className="py-1.5">
                        {l.estado === 'CARGA' && <span className="text-teal-700 font-semibold">se cargará</span>}
                        {l.estado === 'IGUAL' && <span className="text-emerald-700">ya está cargado</span>}
                        {l.estado === 'SIN_FILA' && <span className="text-amber-700">no encuentro la fila del costeo</span>}
                        {l.estado === 'SIN_LINK' && <span className="text-amber-700">falta el respaldo (archivo de la cotización)</span>}
                      </td>
                    </tr>
                    {l.nota && <tr><td colSpan={5} className="pb-1.5 text-[11.5px] text-amber-800">↳ {l.nota}</td></tr>}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {puedeOperar && plan.lineas.some(l => l.estado === 'CARGA') && (
            <button type="button" onClick={cargarAlCosteo} disabled={cargando}
              className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-white bg-zinc-800 hover:bg-zinc-900 disabled:opacity-50 px-3.5 py-2 rounded-lg">
              {cargando ? <Loader2 size={14} className="animate-spin" /> : <Arrow size={14} />} Cargar al costeo
            </button>
          )}
        </div>
  );
}

function Caja({ t, v, nota, fuerte, notaOk }: { t: string; v: string; nota?: string; fuerte?: boolean; notaOk?: boolean }) {
  return (
    <div className="rounded-lg bg-zinc-50 px-2.5 py-1.5"><p className="text-zinc-400 text-[11px]">{t}</p>
      <p className={`tabular-nums ${fuerte ? 'font-semibold text-zinc-900 text-[14px]' : 'font-semibold text-zinc-800'}`}>{v}{nota && <span className={`ml-1 font-semibold text-[11px] ${notaOk ? 'text-emerald-600' : 'text-amber-600'}`}>{nota}</span>}</p></div>
  );
}
