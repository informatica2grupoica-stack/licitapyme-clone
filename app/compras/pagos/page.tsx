'use client';

// /compras/pagos — «Pagos por hacer» (docs/plan-mandar-a-pago.md): cada asistente revisa los pagos que mandó, los sube al banco y los marca (los de
// todos, un administrador o quien tenga `compras_pagar`); el administrador lo paga en el banco. LICITANK no transfiere plata. Montos con IVA.
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppLayout } from '@/app/components/AppLayout';
import { Banner } from '@/app/components/ui/Banner';
import { Encabezado, TarjetaCargando } from '@/app/components/ui/kit/Estructura';
import { suscribirRealtime } from '@/app/lib/use-realtime';
import { soloMiraPagos, subeSoloLosSuyos, useSession } from '@/app/lib/session-context';
import type { PagoPorHacer } from '@/app/lib/compras-pagos-por-hacer';
import { esCuadro } from '@/app/lib/cuadros-pago-core';
import { VistaPagos } from './VistaPagos';

function Pagina() {
  // ?licitacion=<negocio>&ver=<cuadro>: cada licitación tiene su enlace. Sin eso, la lista.
  const params = useSearchParams(), licitacion = Number(params.get('licitacion')) || null, ver = params.get('ver');
  const { usuario } = useSession(), propios = subeSoloLosSuyos(usuario), soloVer = soloMiraPagos(usuario);
  const [pagos, setPagos] = useState<PagoPorHacer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const leer = useCallback(() => fetch('/api/compras/pagos-por-hacer', { cache: 'no-store' })
    .then(async r => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
    .then(({ ok, j }) => { if (ok) { setPagos(j.pagos); setError(null); } else setError(j.error || 'No se pudieron cargar los pagos.'); })
    .catch(() => setError('No se pudieron cargar los pagos. Revisa tu conexión.')), []);
  useEffect(() => {
    leer();
    // Llega un pago nuevo (o alguien subió uno) con la pantalla abierta: la lista se pone al día sola. «pagos» = se leyó el banco;
    // llega también a quien hizo la lectura, que no recibe notificación de lo suyo.
    return suscribirRealtime(ev => { if ((ev.tipo === 'cambio' && ev.que === 'pagos') || (ev.tipo === 'notificacion' && (ev.datos as { tipo?: string })?.tipo === 'COMPRAS_SOLICITUD_PAGO')) leer(); });
  }, [leer]);
  return (
    <div className="@container/pagina w-full px-4 py-4 @3xl:px-8 @3xl:py-6">
      {!licitacion && <Encabezado titulo="Pagos por hacer" descripcion={soloVer ? 'Los pagos que mandó el equipo y en qué va cada uno. Tu perfil es de solo lectura. Montos con IVA.' : `${propios ? 'Los pagos que mandaste. ' : ''}Abre una licitación, sube el pago de cada orden al banco y márcalo aquí. El administrador lo paga en el banco. Montos con IVA.`} />}
      {error && <Banner variante="error" accion={{ label: 'Reintentar', onClick: leer }}>{error}</Banner>}
      {!pagos && !error && <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <TarjetaCargando key={i} />)}</div>}
      {pagos && <VistaPagos pagos={pagos} licitacion={licitacion} ver={esCuadro(ver) ? ver : null} onCambio={l => { setPagos(l); window.dispatchEvent(new Event('pagos-por-hacer')); }} />}
    </div>
  );
}

export default function PagosPorHacerPage() {
  return (
    <AppLayout breadcrumb={[{ label: 'Compras', href: '/compras' }, { label: 'Pagos por hacer' }]}>
      <Suspense fallback={null}><Pagina /></Suspense>
    </AppLayout>
  );
}
