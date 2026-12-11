'use client';
// «Buscar pagos» (docs/memoria/bancos.md, 2026-12-11): lee el banco con la cuenta del servidor (nadie escribe la clave),
// cruza los movimientos con las OC de la licitación y muestra PROPUESTAS. El pago solo se registra al confirmar.
import { useState, useEffect, useCallback } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { Boton } from '@/app/components/ui/kit/Boton';
import { IconLoader2 as Loader2, IconBuildingBank as Banco } from '@tabler/icons-react';

interface Mov { id: number; fecha: string; descripcion: string; cargo: number }
interface Propuesta { ocFolio: string; proveedorNombre: string | null; monto: number; confianza: 'alta' | 'media'; tipos: string[]; motivo: string; movimientos: Mov[] }
interface Lectura { estado: string; fin: string | null; inicio: string; error: string | null; leidos: number | null; nuevos: number | null; periodo: string | null }

const fmt = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
const fecha = (f: string) => f.slice(0, 10).split('-').reverse().join('-');
const ETIQ: Record<string, string> = { ANTICIPO: 'Anticipo', PAGO_TOTAL: 'Pago total', SALDO: 'Saldo' };

async function llamar(negocioId: number, cuerpo?: object) {
  const res = await fetch(`/api/compras/${negocioId}/pagos-oc/banco`, cuerpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) } : undefined);
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.error) throw new Error(d.error || 'No se pudo completar.');
  return d as { lectura: Lectura | null; propuestas: Propuesta[]; sinCuadrar: number; leyoAhora?: boolean };
}

export function BuscarPagosBanco({ negocioId }: { negocioId: number }) {
  const toast = useToast();
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [propuestas, setPropuestas] = useState<Propuesta[]>([]);
  const [sinCuadrar, setSinCuadrar] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null); // 'buscar' o folio que se confirma
  const [aviso, setAviso] = useState<string | null>(null);

  const aplicar = (d: { lectura: Lectura | null; propuestas: Propuesta[]; sinCuadrar: number }) => { setLectura(d.lectura); setPropuestas(d.propuestas); setSinCuadrar(d.sinCuadrar); };
  const cargar = useCallback(async () => { try { aplicar(await llamar(negocioId)); } catch { /* sin banco a la vista: el botón sigue disponible */ } }, [negocioId]);
  useEffect(() => { void cargar(); }, [cargar]);

  const buscar = async (forzar = false) => {
    setOcupado('buscar'); setAviso(null);
    try {
      const d = await llamar(negocioId, { accion: 'buscar', forzar });
      aplicar(d);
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
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3" data-testid="buscar-pagos-banco">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-[220px]">
          <p className="text-[13px] font-medium text-slate-900 flex items-center gap-1.5"><Banco size={14} /> Pagos desde el banco</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Lee la cuenta corriente de Banco Security y propone qué transferencia pagó cada orden. Nada se registra hasta que confirmes.
            {cuando && lectura?.estado === 'OK' && <> Última lectura: {cuando}{lectura.periodo ? ` · ${lectura.periodo}` : ''}.</>}
          </p>
        </div>
        {puedeForzar && <Boton tamano="sm" disabled={!!ocupado || minDesde! < 10} onClick={() => buscar(true)} title={minDesde! < 10 ? `Disponible en ${10 - minDesde!} min (se espera entre lecturas para cuidar la cuenta del banco)` : 'Entra al banco ahora para traer los pagos más nuevos'}>Leer de nuevo ahora</Boton>}
        <Boton variante="primario" tamano="sm" disabled={!!ocupado} onClick={() => buscar(false)} icono={ocupado === 'buscar' ? <Loader2 size={13} className="animate-spin" /> : undefined}>
          {ocupado === 'buscar' ? 'Leyendo el banco… (~30 s)' : 'Buscar pagos'}
        </Boton>
      </div>
      {aviso && <p className="mt-2 text-xs text-red-700">{aviso}</p>}
      {propuestas.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
          {propuestas.map(p => (
            <li key={p.ocFolio} className="py-2.5 flex items-start gap-3 flex-wrap">
              <div className="flex-1 min-w-[240px]">
                <p className="text-[13px] text-slate-900"><b className="font-semibold">OC {p.ocFolio}</b> · {p.proveedorNombre ?? 'proveedor'} · <b className="tabular-nums">{fmt(p.monto)}</b>
                  <span className={`ml-2 text-[11px] font-medium ${p.confianza === 'alta' ? 'text-emerald-700' : 'text-amber-700'}`}>{p.confianza === 'alta' ? 'Calza bien' : 'Revísalo'}</span></p>
                <p className="mt-0.5 text-[11px] text-slate-500">{p.motivo}</p>
                <ul className="mt-1 space-y-0.5">
                  {p.movimientos.map((m, i) => (
                    <li key={m.id} className="text-xs text-slate-600"><span className="font-medium text-slate-800">{ETIQ[p.tipos[i]] ?? p.tipos[i]}</span> · {fmt(m.cargo)} · {fecha(m.fecha)} · <span className="text-slate-500">{m.descripcion}</span></li>
                  ))}
                </ul>
              </div>
              <Boton tamano="sm" disabled={!!ocupado} onClick={() => confirmar(p)} icono={ocupado === p.ocFolio ? <Loader2 size={13} className="animate-spin" /> : undefined}>Confirmar pago</Boton>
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
