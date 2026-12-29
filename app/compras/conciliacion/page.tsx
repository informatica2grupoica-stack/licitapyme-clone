'use client';

// /compras/conciliacion — todo lo que salió de los bancos y si tiene orden y factura (docs/memoria/bancos.md, 2026-12-28).
// Solo lectura: los pagos se confirman en «Pagos por OC» de cada licitación.
import { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { Banner } from '@/app/components/ui/Banner';
import { Encabezado, Esqueleto } from '@/app/components/ui/kit/Estructura';
import { NOMBRE_BANCO } from '@/app/lib/conciliacion-core';
import type { Conciliacion } from '@/app/lib/conciliacion';
import { VistaConciliacion } from './VistaConciliacion';

const momento = (s: string) => new Date(s.replace(' ', 'T')).toLocaleString('es-CL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function ConciliacionPage() {
  const [datos, setDatos] = useState<Conciliacion | null>(null);
  const [error, setError] = useState<string | null>(null);

  const leer = useCallback(() => fetch('/api/compras/conciliacion', { cache: 'no-store' })
    .then(async r => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
    .then(({ ok, j }) => { if (ok) { setDatos(j); setError(null); } else setError(j.error || 'No se pudo leer la conciliación.'); })
    .catch(() => setError('No se pudo leer la conciliación. Revisa tu conexión.')), []);
  useEffect(() => { leer(); }, [leer]);

  return (
    <AppLayout breadcrumb={[{ label: 'Compras', href: '/compras' }, { label: 'Conciliación' }]}>
      <div className="@container mx-auto w-full max-w-[1500px] px-4 py-4 @3xl:px-8 @3xl:py-6">
        <Encabezado titulo="Conciliación" descripcion="Cada pago que salió del banco, con la orden que lo pidió y la factura que lo respalda. Montos con IVA." />
        {error && <Banner variante="error" accion={{ label: 'Reintentar', onClick: leer }}>{error}</Banner>}
        {!datos && !error && <div className="space-y-3"><Esqueleto className="h-9 w-80 rounded-lg" /><Esqueleto className="h-56 rounded-xl" />{Array.from({ length: 5 }).map((_, i) => <Esqueleto key={i} className="h-16 rounded-xl" />)}</div>}
        {datos && <VistaConciliacion datos={datos} />}
        {datos && datos.lecturas.length > 0 && (
          <p className="mt-4 text-xs text-tinta-2 dark:text-slate-400">
            Última lectura: {datos.lecturas.map(l => `${NOMBRE_BANCO[l.banco] ?? l.banco}, ${momento(l.ultima)}`).join(' · ')}.
            {' '}Incluye transferencias y compras con débito de BancoEstado. Todavía no incluye las compras con débito de Security, comisiones del banco ni pagos automáticos.
          </p>
        )}
      </div>
    </AppLayout>
  );
}
