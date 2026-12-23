'use client';

// Saldo que queda en cada cuenta de IA (Gasto de IA). Lee /api/admin/gasto-ia/saldos, que pregunta al proveedor en el momento.
// El que no informa su saldo se muestra sin número, con el enlace a su página: nunca se estima.
import { useCallback, useEffect, useState } from 'react';
import { IconExternalLink as Externo, IconRefresh as Refresh } from '@tabler/icons-react';
import { Banner } from '@/app/components/ui/Banner';
import { MetricInfo } from '@/app/components/ui/MetricInfo';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Esqueleto } from '@/app/components/ui/kit/Estructura';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import type { SaldoProveedor } from '@/app/lib/ia-saldos-proveedor';

type Saldo = SaldoProveedor & { porDiaUSD: number };

const usd = (n: number) => `US$ ${n.toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Para cuánto alcanza al ritmo de los últimos 7 días. Rojo: menos de 2 días. Ámbar: menos de 7. */
function duracion(s: Saldo): { texto: string; color: string } {
  if (s.sinSaldo || (s.saldoUSD !== null && s.saldoUSD <= 0)) return { texto: 'Sin saldo, hay que recargar', color: '#dc2626' };
  if (s.saldoUSD === null) return { texto: s.motivo ?? 'Sin dato', color: '#94a3b8' };
  if (s.porDiaUSD < 0.01) return { texto: 'Casi no se usa', color: '#94a3b8' };
  const dias = s.saldoUSD / s.porDiaUSD;
  if (dias < 1) return { texto: 'Alcanza para menos de 1 día', color: '#dc2626' };
  const n = Math.floor(dias);
  return { texto: n > 60 ? 'Alcanza para más de 2 meses' : `Alcanza para ${n} día${n === 1 ? '' : 's'}`, color: dias < 2 ? '#dc2626' : dias < 7 ? '#d97706' : '#059669' };
}

export function SaldosIA() {
  const [saldos, setSaldos] = useState<Saldo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/gasto-ia/saldos');
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `Error ${r.status}`);
      setSaldos(d.saldos); setError(null);
    } catch (e) { setError(String((e as Error).message || e)); } finally { setCargando(false); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);
  const reintentar = () => { setCargando(true); cargar(); };

  if (error) return <Banner variante="warning" accion={{ label: 'Reintentar', onClick: reintentar }}>{error}</Banner>;
  if (!saldos) return <Esqueleto className="h-32 rounded-2xl" />;
  if (!saldos.length) return null;

  return (
    <section aria-label="Saldo de las cuentas de IA" className="rounded-2xl border border-linea bg-white p-5 shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[15px] font-semibold text-tinta dark:text-slate-100">
          Saldo que queda
          <MetricInfo spec={{ mide: 'La plata disponible ahora en cada cuenta de IA.', calculo: 'El saldo lo informa el proveedor en el momento. Los días que alcanza son ese saldo dividido por el gasto diario promedio de los últimos 7 días.', fuente: 'Kimi y DeepSeek (consulta directa) · ia_uso', nota: 'Z.AI y Claude no entregan su saldo a otros sistemas: se ve en su página.' }} />
        </h3>
        <Boton onClick={reintentar} disabled={cargando} aria-label="Actualizar saldos" title="Actualizar saldos" className="!px-0 w-9">
          <Refresh size={16} stroke={1.75} className={`text-slate-400 ${cargando ? 'animate-spin' : ''}`} />
        </Boton>
      </div>
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 @md:grid-cols-2 @4xl:grid-cols-4">
        {saldos.map(s => {
          const d = duracion(s);
          return (
            <div key={s.proveedor} className="min-w-0">
              <p className="text-[13px] text-tinta-2 dark:text-slate-400">{s.nombre}</p>
              <p className="mt-1 text-[22px] font-semibold leading-none tracking-tight tabular-nums text-tinta dark:text-slate-50">
                {s.saldoUSD === null ? '—' : usd(s.saldoUSD)}
              </p>
              <p className="mt-2 text-xs text-tinta-2 dark:text-slate-300"><Estado color={d.color}>{d.texto}</Estado></p>
              <p className="mt-1 text-xs tabular-nums text-tinta-2 dark:text-slate-400">Gasta {usd(s.porDiaUSD)} al día</p>
              <a href={s.recarga} target="_blank" rel="noreferrer"
                className="mt-1.5 inline-flex items-center gap-1 rounded text-xs font-medium text-marca hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">
                {s.saldoUSD === null ? 'Ver saldo' : 'Recargar'} <Externo size={13} stroke={1.75} aria-hidden />
              </a>
            </div>
          );
        })}
      </div>
    </section>
  );
}
