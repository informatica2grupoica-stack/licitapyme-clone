'use client';

// Notas de venta de Logística: todas las del cliente, para ver qué hay y entrar a la del negocio (donde se editan).
// Compras y admin. Las etiquetas se agregan en la fase siguiente.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AppLayout } from '@/app/components/AppLayout';
import { Encabezado, Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Banner } from '@/app/components/ui/Banner';

interface Resumen {
  id: number; negocioId: number; licitacionCodigo: string | null; estado: 'BORRADOR' | 'EMITIDA' | 'ANULADA'; clienteRazonSocial: string;
  obumaFolio: string | null; lineas: number; total: number; bultos: number; creadaAt: string;
}
type Filtro = 'TODAS' | Resumen['estado'];

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const PUNTO: Record<Resumen['estado'], { texto: string; punto: string }> = {
  BORRADOR: { texto: 'Borrador', punto: 'bg-alerta' }, EMITIDA: { texto: 'Emitida en Obuma', punto: 'bg-exito' }, ANULADA: { texto: 'Anulada', punto: 'bg-slate-400' },
};
const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', timeZone: 'America/Santiago' });

export default function NotasVentaPage() {
  const [notas, setNotas] = useState<Resumen[] | null>(null);
  const [error, setError] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('TODAS');

  useEffect(() => {
    let vivo = true;
    fetch('/api/logistica/notas-venta', { cache: 'no-store' })
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'No se pudieron cargar las notas.'); return d.notas as Resumen[]; })
      .then(n => { if (vivo) setNotas(n); })
      .catch(e => { if (vivo) setError(e instanceof Error ? e.message : 'Error desconocido'); });
    return () => { vivo = false; };
  }, []);

  // Semáforo: borradores (falta emitir) primero, emitidas después, anuladas al final.
  const peso = (e: Resumen['estado']) => e === 'BORRADOR' ? 0 : e === 'EMITIDA' ? 1 : 2;
  const visibles = useMemo(() => (notas ?? []).filter(n => filtro === 'TODAS' || n.estado === filtro).sort((a, b) => peso(a.estado) - peso(b.estado)), [notas, filtro]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cuenta = (e: Resumen['estado']) => (notas ?? []).filter(n => n.estado === e).length;

  return (
    <AppLayout breadcrumb={[{ label: 'Notas de venta' }]}>
      <div className="@container w-full max-w-[1200px] mx-auto px-4 py-4 @3xl:px-8 @3xl:py-6 space-y-4">
        <Encabezado titulo="Notas de venta" descripcion={notas ? `${notas.length} nota${notas.length === 1 ? '' : 's'} · se crean y editan desde «Entrega y cierre» de cada negocio` : 'Cargando…'} />
        {error && <Banner variante="error">{error}</Banner>}
        {!notas && !error && <div className="space-y-2">{[1, 2, 3].map(i => <Esqueleto key={i} className="h-14 rounded-xl" />)}</div>}
        {notas && (
          <>
            <Pestanas id="notas-venta" valor={filtro} onCambio={setFiltro} opciones={[
              { valor: 'TODAS' as Filtro, etiqueta: 'Todas', contador: notas.length }, { valor: 'BORRADOR' as Filtro, etiqueta: 'Borrador', contador: cuenta('BORRADOR') },
              { valor: 'EMITIDA' as Filtro, etiqueta: 'Emitidas', contador: cuenta('EMITIDA') }, { valor: 'ANULADA' as Filtro, etiqueta: 'Anuladas', contador: cuenta('ANULADA') },
            ]} />
            {visibles.length === 0 ? (
              <Vacio titulo={notas.length === 0 ? 'Aún no hay notas de venta' : 'Ninguna nota con ese estado'} texto={notas.length === 0 ? 'Entra a un negocio, a «Entrega y cierre» → «Nota de venta», y crea la primera.' : 'Prueba con otro estado.'} />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-linea bg-white shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-[11px] text-tinta-2 dark:text-slate-400">
                    <th className="px-4 py-2 font-medium">Licitación</th><th className="px-2 py-2 font-medium">Cliente</th><th className="px-2 py-2 font-medium">Estado</th>
                    <th className="px-2 py-2 text-right font-medium">Líneas</th><th className="px-2 py-2 text-right font-medium">Bultos</th><th className="px-2 py-2 text-right font-medium">Total</th><th className="px-4 py-2 text-right font-medium">Creada</th>
                  </tr></thead>
                  <tbody>
                    {visibles.map(n => (
                      <tr key={n.id} className={`h-11 border-t border-linea dark:border-slate-800 ${n.estado === 'BORRADOR' ? 'bg-orange-50 hover:bg-orange-100/70' : n.estado === 'EMITIDA' ? 'bg-emerald-50 hover:bg-emerald-100/70' : 'hover:bg-slate-50 dark:hover:bg-white/[0.04]'}`}>
                        <td className="px-4 font-mono text-xs">
                          <Link href={`/compras/${n.negocioId}`} className="text-marca hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 rounded">{n.licitacionCodigo ?? `Negocio ${n.negocioId}`}</Link>
                        </td>
                        <td className="px-2 max-w-[18rem] truncate" title={n.clienteRazonSocial}>{n.clienteRazonSocial || <span className="text-tinta-3">—</span>}</td>
                        <td className="px-2"><span className="flex items-center gap-1.5 text-xs text-tinta-2 dark:text-slate-300"><span className={`h-1.5 w-1.5 rounded-full ${PUNTO[n.estado].punto}`} />{PUNTO[n.estado].texto}{n.obumaFolio ? ` · ${n.obumaFolio}` : ''}</span></td>
                        <td className="px-2 text-right tabular-nums">{n.lineas}</td>
                        <td className="px-2 text-right tabular-nums">{n.bultos}</td>
                        <td className="px-2 text-right font-semibold tabular-nums">{clp(n.total)}</td>
                        <td className="px-4 text-right text-xs text-tinta-2 dark:text-slate-400">{fecha(n.creadaAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </AppLayout>
  );
}
