'use client';
// «Repartir una transferencia»: un solo pago del banco que cubre varias órdenes del mismo proveedor (también de otras licitaciones).
// Se elige la transferencia, se escribe cuánto va a cada orden y la suma tiene que dar exacta (banco-reparto-core.ts).
import { useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { useToast } from '@/app/components/ui/toast';
import { Boton } from '@/app/components/ui/kit/Boton';
import { fetchJsonReintento } from '@/app/lib/fetch-reintento';
import { parsearMontoCL } from '@/app/lib/numeros';
import { claveOc, errorDeReparto, type OcParaRepartir, type ParteReparto } from '@/app/lib/banco-reparto-core';
import { IconLoader2 as Loader2 } from '@tabler/icons-react';
import { LOGO_BANCO, partes as partesDe } from './BuscarPagosBanco';

interface Transferencia { id: number; fecha: string; descripcion: string; cargo: number; documento?: string | null; banco?: string; ocs: OcParaRepartir[]; sugerido: ParteReparto[] | null }

const fmt = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (f: string) => f.split('-').reverse().join('-');

export function RepartirTransferencia({ negocioId, disabled, onListo }: { negocioId: number; disabled: boolean; onListo: () => void }) {
  const toast = useToast();
  const [abierto, setAbierto] = useState(false);
  const [lista, setLista] = useState<Transferencia[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elegida, setElegida] = useState<Transferencia | null>(null);
  const [montos, setMontos] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);

  const abrir = async () => {
    setAbierto(true); setLista(null); setElegida(null); setError(null);
    try {
      const r = await fetchJsonReintento<{ transferencias?: Transferencia[] }>(`/api/compras/${negocioId}/pagos-oc/banco?repartir=1`);
      setLista([...(r.transferencias ?? [])].sort((a, b) => Number(!!b.sugerido) - Number(!!a.sugerido)));
    } catch (e: any) { setError(e.message); }
  };
  const elegir = (t: Transferencia) => {
    setElegida(t); setError(null);
    setMontos(Object.fromEntries((t.sugerido ?? []).map(p => [claveOc({ negocioId: p.negocioId, folio: p.ocFolio }), p.monto.toLocaleString('es-CL')])));
  };
  const partes: ParteReparto[] = (elegida?.ocs ?? []).filter(o => montos[claveOc(o)]?.trim()).map(o => ({ negocioId: o.negocioId, ocFolio: o.folio, monto: parsearMontoCL(montos[claveOc(o)]) ?? 0 }));
  const problema = !elegida ? null : errorDeReparto(elegida.cargo, partes, elegida.ocs)
    ?? (partes.some(p => p.negocioId === negocioId) ? null : 'Una de las órdenes tiene que ser de esta licitación.');

  const guardar = async () => {
    if (!elegida || problema) return;
    setGuardando(true); setError(null);
    try {
      const res = await fetch(`/api/compras/${negocioId}/pagos-oc/banco`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'repartir', movimientoId: elegida.id, partes }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || d.error) throw new Error(d.error || 'No se pudo repartir la transferencia.');
      toast.success('Transferencia repartida', `${fmt(elegida.cargo)} entre ${partes.length} órdenes.`);
      setAbierto(false); onListo();
    } catch (e: any) { setError(e.message); } finally { setGuardando(false); }
  };

  const ficha = (t: Transferencia) => {
    const d = partesDe(t.descripcion), logo = LOGO_BANCO[t.banco ?? 'security'];
    return (
      <>
        <span className="flex items-baseline gap-2 flex-wrap text-xs">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo.src} alt={logo.alt} className="h-3.5 w-auto self-center dark:rounded dark:bg-white dark:p-px" />
          <span className="font-medium text-tinta dark:text-slate-100">{d?.nombre ?? t.descripcion}</span>
          <span className="text-tinta-2 dark:text-slate-400">{fecha(t.fecha)}</span>
          <span className="ml-auto text-[15px] font-semibold tabular-nums text-tinta dark:text-slate-50">{fmt(t.cargo)}</span>
        </span>
        <span className="mt-0.5 block text-xs text-tinta-2 dark:text-slate-400">Asunto: {d?.asunto || '—'} · N° de transacción {t.documento || '—'}</span>
      </>
    );
  };

  return (
    <>
      <Boton tamano="sm" disabled={disabled} onClick={abrir} data-testid="repartir-transferencia">Repartir una transferencia</Boton>
      <Modal open={abierto} onClose={() => { if (!guardando) setAbierto(false); }} title="Repartir una transferencia" subtitle="Cuando un solo pago del banco cubre varias órdenes del mismo proveedor. Montos con IVA."
        footer={elegida && (
          <>
            <Boton tamano="sm" disabled={guardando} onClick={() => { setElegida(null); setError(null); }}>Elegir otra</Boton>
            <Boton variante="primario" tamano="sm" disabled={guardando || !!problema} onClick={guardar} icono={guardando ? <Loader2 size={13} className="animate-spin" /> : undefined}>{guardando ? 'Guardando…' : 'Registrar los pagos'}</Boton>
          </>
        )}>
        {error && <p className="mb-3 text-xs text-urgente">{error}</p>}
        {!elegida ? (
          lista == null ? (!error && <p className="text-xs text-tinta-2">Buscando transferencias…</p>)
            : !lista.length ? <p className="text-sm text-tinta-2">No hay transferencias libres a un proveedor que tenga dos o más órdenes por pagar. Si acabas de hacer el pago, usa primero «Buscar pagos».</p>
              : (
                <ul className="divide-y divide-linea dark:divide-slate-800">
                  {lista.map(t => (
                    <li key={t.id}>
                      <button type="button" onClick={() => elegir(t)} className="w-full rounded-lg px-2 py-3 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-slate-800">
                        {ficha(t)}
                        <span className="mt-1 inline-flex items-center gap-1.5 text-xs text-tinta-2 dark:text-slate-400">
                          <span className={`h-1.5 w-1.5 rounded-full ${t.sugerido ? 'bg-exito' : 'bg-slate-300'}`} />
                          {t.sugerido ? `Calza justo con ${t.sugerido.length} órdenes` : `${t.ocs.length} órdenes por pagar a este proveedor`}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
        ) : (
          <div>
            <div className="border-b border-linea pb-3 dark:border-slate-800">{ficha(elegida)}</div>
            <ul className="divide-y divide-linea dark:divide-slate-800">
              {elegida.ocs.map(o => {
                const k = claveOc(o);
                return (
                  <li key={k} className="flex items-center gap-4 flex-wrap py-3">
                    <label htmlFor={`parte-${k}`} className="min-w-[200px] flex-1 text-[13px] text-tinta dark:text-slate-100">
                      <span className="block font-medium">{o.licitacion}{o.negocioId === negocioId && <span className="font-normal text-tinta-2 dark:text-slate-400"> · esta licitación</span>}</span>
                      <span className="block text-xs text-tinta-2 tabular-nums dark:text-slate-400">OC {o.folio} · faltan {fmt(o.falta)}</span>
                    </label>
                    <input id={`parte-${k}`} inputMode="numeric" value={montos[k] ?? ''} disabled={guardando} placeholder="0"
                      onChange={e => { const n = e.target.value.replace(/\D/g, ''); setMontos(m => ({ ...m, [k]: n ? Number(n).toLocaleString('es-CL') : '' })); }}
                      className="h-9 w-36 rounded-lg border border-linea bg-white px-3 text-right text-sm tabular-nums text-tinta focus:outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
                  </li>
                );
              })}
            </ul>
            <p role="status" className="mt-2 inline-flex items-center gap-1.5 text-xs text-tinta dark:text-slate-200">
              <span className={`h-1.5 w-1.5 rounded-full ${problema ? 'bg-alerta' : 'bg-exito'}`} />{problema ?? 'La suma calza con la transferencia.'}
            </p>
          </div>
        )}
      </Modal>
    </>
  );
}
