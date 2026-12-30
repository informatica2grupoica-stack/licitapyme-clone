'use client';
// «Buscar pagos» (docs/memoria/bancos.md, 2026-12-11): lee el banco con la cuenta del servidor (nadie escribe la clave),
// cruza los movimientos con las OC de la licitación y muestra PROPUESTAS. El pago solo se registra al confirmar.
import { useState, useEffect, useCallback } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { Boton } from '@/app/components/ui/kit/Boton';
import { comercioDe } from '@/app/lib/banco-match-core';
import { soloMiraPagos, useSession } from '@/app/lib/session-context';
import { IconLoader2 as Loader2 } from '@tabler/icons-react';
import { RepartirTransferencia } from './RepartirTransferencia';

interface Mov { id: number; fecha: string; descripcion: string; cargo: number; documento?: string | null; banco?: string }
interface Propuesta { ocFolio: string; proveedorNombre: string | null; monto: number; confianza: 'alta' | 'media'; tipos: string[]; motivo: string; movimientos: Mov[]; coincide?: { rut: boolean | null; nombre: boolean; oc: boolean; monto: boolean } }
interface Lectura { estado: string; fin: string | null; inicio: string; error: string | null; leidos: number | null; nuevos: number | null; periodo: string | null }

const fmt = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
const fecha = (f: string) => f.slice(0, 10).split('-').reverse().join('-');
const ETIQ: Record<string, string> = { ANTICIPO: 'Anticipo', PAGO_TOTAL: 'Pago total', SALDO: 'Saldo' };

const rutCl = (r: string) => `${Number(r.slice(0, -1)).toLocaleString('es-CL')}-${r.slice(-1)}`;
export { comercioDe };
export const LOGO_BANCO: Record<string, { src: string; alt: string }> = {
  security: { src: '/bancos/security.svg', alt: 'Banco Security' },
  bancoestado: { src: '/bancos/bancoestado.svg', alt: 'BancoEstado' },
};

/** «TRANSFERENCIA A <banco> PARA <nombre> · RUT <rut> · Asunto: <texto>» (banco-match-core.ts) → sus partes, para mostrarlas rotuladas. */
export function partes(d: string) {
  const m = /^TRANSFERENCIA A (.+?) PARA (.+?) · RUT (\w+) · Asunto: ?(.*)$/.exec(d);
  return m ? { banco: m[1], nombre: m[2], rut: rutCl(m[3]), asunto: m[4] } : null;
}

async function llamar(negocioId: number, cuerpo?: object) {
  const res = await fetch(`/api/compras/${negocioId}/pagos-oc/banco`, cuerpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) } : undefined);
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.error) throw new Error(d.error || 'No se pudo completar.');
  return d as { bancoEstado?: Lectura | null; lectura: Lectura | null; propuestas: Propuesta[]; sinCuadrar: number; leyoAhora?: boolean };
}

export function BuscarPagosBanco({ negocioId }: { negocioId: number }) {
  const toast = useToast(), soloVer = soloMiraPagos(useSession().usuario);
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [propuestas, setPropuestas] = useState<Propuesta[]>([]);
  const [sinCuadrar, setSinCuadrar] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null); // 'buscar' o folio que se confirma
  const [aviso, setAviso] = useState<string | null>(null);
  const [bancoEstado, setBancoEstado] = useState<Lectura | null>(null);

  const aplicar = (d: { bancoEstado?: Lectura | null; lectura: Lectura | null; propuestas: Propuesta[]; sinCuadrar: number }) => { if (d.bancoEstado !== undefined) setBancoEstado(d.bancoEstado); setLectura(d.lectura); setPropuestas(d.propuestas); setSinCuadrar(d.sinCuadrar); };
  const cargar = useCallback(async () => { try { aplicar(await llamar(negocioId)); } catch { /* sin banco a la vista: el botón sigue disponible */ } }, [negocioId]);
  useEffect(() => { void cargar(); }, [cargar]);

  const buscar = async (forzar = false) => {
    setOcupado('buscar'); setAviso(null);
    try {
      const d = await llamar(negocioId, { accion: 'buscar', forzar });
      aplicar(d);
      window.dispatchEvent(new Event('compras-pagos-oc'));
      toast.success(d.leyoAhora ? 'Banco leído' : 'Usé la lectura reciente del banco', d.propuestas.length ? `${d.propuestas.length} pago(s) por confirmar.` : 'No encontré pagos que calcen con las órdenes.');
    } catch (e: any) { setAviso(e.message); toast.error('No se pudo leer el banco', e.message); } finally { setOcupado(null); }
  };

  const confirmar = async (p: Propuesta) => {
    setOcupado(p.ocFolio);
    try {
      aplicar(await llamar(negocioId, { accion: 'confirmar', ocFolio: p.ocFolio, movimientoIds: p.movimientos.map(m => m.id) }));
      window.dispatchEvent(new Event('compras-pagos-oc'));
      toast.success('Pago registrado', `OC ${p.ocFolio}: ${fmt(p.monto)}.`);
    } catch (e: any) { toast.error('No se pudo registrar', e.message); } finally { setOcupado(null); }
  };

  // Minutos desde que empezó la última lectura (hora de pared de Chile, igual que la guarda el servidor). Forzar otra pide 10 como mínimo.
  const ahoraCl = new Date(new Date().toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T') + 'Z').getTime();
  const minDesde = lectura ? Math.floor((ahoraCl - new Date(lectura.inicio.replace(' ', 'T') + 'Z').getTime()) / 60000) : null;
  const puedeForzar = lectura?.estado === 'OK' && minDesde != null && minDesde < 30;
  const cuando = lectura?.fin ? fecha(lectura.fin) + ' ' + lectura.fin.slice(11, 16) : null;
  return (
    <div className="rounded-xl border border-linea bg-white px-4 py-3.5 shadow-tarjeta dark:border-slate-800 dark:bg-slate-900" data-testid="buscar-pagos-banco">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-[220px]">
          <p className="flex items-center gap-2.5 flex-wrap">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/bancos/security.svg" alt="Banco Security" width={106} height={24} className="h-6 w-auto dark:rounded dark:bg-white dark:p-0.5" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={LOGO_BANCO.bancoestado.src} alt={LOGO_BANCO.bancoestado.alt} className="h-6 w-auto dark:rounded dark:bg-white dark:p-0.5" />
            <span className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">Pagos desde el banco</span>
          </p>
          <p className="mt-1.5 text-xs text-tinta-2 dark:text-slate-400">
            Cruza las transferencias y las compras con débito con las órdenes, partiendo por la OC escrita en el asunto. {soloVer ? 'Lo que calza espera que alguien lo confirme.' : 'Nada se registra hasta que confirmes.'}
            {cuando && lectura?.estado === 'OK' && <> Última lectura de Security: {cuando}{lectura.periodo ? ` · ${lectura.periodo}` : ''}.</>}
            {bancoEstado?.fin ? <> BancoEstado: actualizado el {fecha(bancoEstado.fin)} a las {bancoEstado.fin.slice(11, 16)}.</> : <> BancoEstado: todavía no se han enviado movimientos desde la extensión.</>}
          </p>
        </div>
        {!soloVer && <><RepartirTransferencia negocioId={negocioId} disabled={!!ocupado} onListo={() => { void cargar(); window.dispatchEvent(new Event('compras-pagos-oc')); }} />
        {puedeForzar && <Boton tamano="sm" disabled={!!ocupado || minDesde! < 10} onClick={() => buscar(true)} title={minDesde! < 10 ? `Disponible en ${10 - minDesde!} min (se espera entre lecturas para cuidar la cuenta del banco)` : 'Entra al banco ahora para traer los pagos más nuevos'}>Leer de nuevo ahora</Boton>}
        <Boton variante="primario" tamano="sm" disabled={!!ocupado} onClick={() => buscar(false)} icono={ocupado === 'buscar' ? <Loader2 size={13} className="animate-spin" /> : undefined}>
          {ocupado === 'buscar' ? 'Leyendo el banco… (~30 s)' : 'Buscar pagos'}
        </Boton></>}
      </div>
      {aviso && <p className="mt-2 text-xs text-red-700">{aviso}</p>}
      {propuestas.length > 0 && (
        <ul className="mt-3 divide-y divide-linea border-t border-linea dark:divide-slate-800 dark:border-slate-800">
          {propuestas.map(p => (
            <li key={p.ocFolio} className="pt-3 pb-1">
              <div className="flex items-start gap-3 flex-wrap">
                <div className="flex-1 min-w-[240px]">
                  <p className="text-[13px] text-tinta dark:text-slate-100"><b className="font-semibold">OC {p.ocFolio}</b> · {p.proveedorNombre ?? 'proveedor'}</p>
                  <p className="mt-0.5 flex items-baseline gap-2 flex-wrap">
                    <span className="text-[22px] font-semibold tracking-tight tabular-nums text-tinta dark:text-slate-50">{fmt(p.monto)}</span>
                    <span className="inline-flex items-center gap-1.5 text-xs text-tinta-2 dark:text-slate-400"><span className={`h-1.5 w-1.5 rounded-full ${p.confianza === 'alta' ? 'bg-exito' : 'bg-alerta'}`} />{p.confianza === 'alta' ? 'Calza bien' : 'Revísalo'}</span>
                  </p>
                  <p className="text-xs text-tinta-2 dark:text-slate-400">{p.motivo}</p>
                  {p.coincide && (
                    <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                      {([['RUT', p.coincide.rut], ['Nombre', p.coincide.nombre], ['N° de OC', p.coincide.oc], ['Monto', p.coincide.monto]] as const).filter(([r]) => !p.movimientos.every(m => comercioDe(m.descripcion) != null) || r === 'Nombre' || r === 'Monto').map(([r, ok]) => (
                        <li key={r} className="inline-flex items-center gap-1.5 text-xs text-tinta-2 dark:text-slate-400">
                          <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-exito' : 'bg-alerta'}`} />
                          {r}: {ok == null ? 'sin dato' : ok ? 'coincide' : 'no coincide'}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {!soloVer && <Boton tamano="sm" disabled={!!ocupado} onClick={() => confirmar(p)} icono={ocupado === p.ocFolio ? <Loader2 size={13} className="animate-spin" /> : undefined}>Confirmar pago</Boton>}
              </div>
              <ul className="mt-2">
                {p.movimientos.map((m, i) => {
                  const d = partes(m.descripcion);
                  return (
                    <li key={m.id} className="border-t border-linea py-2 text-xs dark:border-slate-800">
                      <p className="flex items-baseline gap-2 flex-wrap">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={LOGO_BANCO[m.banco ?? 'security'].src} alt={LOGO_BANCO[m.banco ?? 'security'].alt} className="h-3.5 w-auto self-center dark:rounded dark:bg-white dark:p-px" />
                        <span className="font-medium text-tinta dark:text-slate-100">{ETIQ[p.tipos[i]] ?? p.tipos[i]}</span>
                        <span className="text-tinta-2 dark:text-slate-400">{fecha(m.fecha)}</span>
                        <span className="ml-auto font-semibold tabular-nums text-tinta dark:text-slate-100">{fmt(m.cargo)}</span>
                      </p>
                      {d ? (
                        <dl className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
                          {[['Asunto', d.asunto || '—'], ['RUT destinatario', d.rut], ['Destinatario', d.nombre], ['Banco destino', d.banco], ['N° de transacción', m.documento || '—']].map(([r, v]) => (
                            <div key={r}><dt className="text-[11px] text-tinta-2 dark:text-slate-400">{r}</dt><dd className="text-tinta tabular-nums dark:text-slate-100">{v}</dd></div>
                          ))}
                        </dl>
                      ) : (
                        <p className="mt-1 text-tinta-2 dark:text-slate-400">
                          {comercioDe(m.descripcion) != null ? `Compra con débito en ${comercioDe(m.descripcion)} · N° de operación ${m.documento || '—'}` : m.descripcion}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {propuestas.length === 0 && sinCuadrar != null && lectura?.estado === 'OK' && (
        <p className="mt-2 text-xs text-slate-500">{sinCuadrar > 0 ? `${sinCuadrar} orden(es) sin pago registrado y sin transferencia que calce todavía.` : 'No quedan órdenes por pagar.'}</p>
      )}
    </div>
  );
}
