'use client';

// Encabezado de cada licitación en «Pagos por hacer»: a qué proyecto pertenece, cuánto se ha pagado de sus órdenes y, al abrirlo, cada orden con sus pagos.
// Las cifras son de TODA la licitación, también lo que no pasó por esta pantalla. Montos con IVA.
import { useState } from 'react';
import Link from 'next/link';
import { IconChevronDown as Chevron } from '@tabler/icons-react';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import type { AvancePagos, OrdenConAvance } from '@/app/lib/avance-pagos-core';
import { TOLERANCIA_PAGO } from '@/app/lib/compras-pagos-oc-core';
import type { PagoPorHacer } from '@/app/lib/compras-pagos-por-hacer';

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (s: string) => s.slice(0, 10).split('-').reverse().join('-');
const ENLACE = 'rounded font-medium text-teal-700 hover:text-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:text-teal-400 dark:hover:text-teal-300';
/** Las partes de la barra, en el orden en que avanza un pago. Suman lo que se debe. */
const PARTES: { id: 'pagado' | 'enBanco' | 'porRevisar' | 'sinMandar'; titulo: string; color: string }[] = [
  { id: 'pagado', titulo: 'Pagado', color: 'bg-emerald-600' }, { id: 'enBanco', titulo: 'En el banco, sin realizar', color: 'bg-teal-300' },
  { id: 'porRevisar', titulo: 'Por revisar', color: 'bg-amber-400' }, { id: 'sinMandar', titulo: 'Sin mandar a pago', color: 'bg-slate-200 dark:bg-slate-700' },
];

export function AvanceLicitacion({ p }: { p: PagoPorHacer }) {
  const [abierto, setAbierto] = useState(false), a = p.avance, id = `ordenes-${p.negocioId}`;
  return (
    <div className="rounded-xl border border-linea bg-white px-4 py-3.5 shadow-tarjeta dark:border-slate-800 dark:bg-slate-900" data-testid={`licitacion-${p.negocioId}`}>
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold tracking-tight text-tinta dark:text-slate-50">
            <Link href={`/compras/${p.negocioId}?fase=compra`} className={`!font-semibold ${ENLACE}`}>{p.codigo}</Link>
            <span className="ml-2 whitespace-nowrap">{p.proyecto ? `Proyecto ${p.proyecto}` : <span className="text-[13px] font-medium"><Estado color="#d97706">Sin proyecto de Obuma</Estado></span>}</span>
          </h2>
          {p.licitacion && <p className="mt-0.5 break-words text-[13px] text-tinta-2 dark:text-slate-400">{p.licitacion}</p>}
        </div>
        {a.porciento != null && <p className="flex-shrink-0 text-right text-[22px] font-semibold leading-6 tabular-nums text-tinta dark:text-slate-50">{a.porciento} %<span className="block text-xs font-normal leading-5 text-tinta-2 dark:text-slate-400">pagado</span></p>}
      </div>
      {a.debido > 0 && <>
        <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" role="img" aria-label={`Pagado ${clp(a.pagado)} de ${clp(a.debido)}`}>
          {PARTES.map(x => a[x.id] > 0 && <span key={x.id} title={`${x.titulo}: ${clp(a[x.id])}`} className={x.color} style={{ width: `${a[x.id] / a.debido * 100}%` }} />)}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 @3xl:grid-cols-4">
          {PARTES.map(x => (
            <div key={x.id} className="min-w-0">
              <dt className="flex items-center gap-1.5 text-xs text-tinta-2 dark:text-slate-400"><span aria-hidden className={`h-2 w-2 flex-shrink-0 rounded-full ${x.color}`} />{x.titulo}</dt>
              <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-tinta dark:text-slate-100">{clp(a[x.id])}{x.id === 'pagado' && <span className="block text-xs font-normal text-tinta-2 dark:text-slate-400">de {clp(a.debido)}</span>}</dd>
            </div>
          ))}
        </dl></>}
      <Avisos a={a} />
      <button type="button" onClick={() => setAbierto(!abierto)} aria-expanded={abierto} aria-controls={id} data-testid={`ver-ordenes-${p.negocioId}`} className={`mt-3 inline-flex flex-wrap items-center gap-x-1.5 text-left text-[13px] ${ENLACE}`}>
        {abierto ? 'Ocultar órdenes y pagos' : 'Ver órdenes y pagos'} <span className="font-normal text-tinta-2 dark:text-slate-400">{a.pagadas} de {a.cantidad} {a.cantidad === 1 ? 'orden pagada' : 'órdenes pagadas'}</span>
        <Chevron size={16} stroke={1.75} aria-hidden className={`text-slate-400 transition-transform duration-150 motion-reduce:transition-none ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && <Ordenes id={id} ordenes={a.ordenes} />}
    </div>
  );
}

/** Lo que el avance no alcanza a decir con sus cifras. */
function Avisos({ a }: { a: AvancePagos }) {
  const deMas = a.ordenes.filter(o => o.debido != null && o.pagado - o.debido > TOLERANCIA_PAGO).map(o => o.folio);
  const textos = [
    a.deMas > 0 && `Además se pagaron ${clp(a.deMas)} de más: OC ${deMas.join(', ')}.`,
    a.aparte > 0 && `Hay ${clp(a.aparte)} pagados en órdenes anuladas o anotadas como gasto extra: no suman aquí.`,
    a.sinTotal.length > 0 && `Sin total en Obuma, fuera del avance: OC ${a.sinTotal.join(', ')}.`,
  ].filter(Boolean);
  return textos.length ? <p className="mt-3 text-[13px] text-alerta">{textos.join(' ')}</p> : null;
}

const COLUMNAS = '@4xl:grid @4xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_7.5rem_7.5rem_7.5rem] @4xl:gap-x-4';
function Ordenes({ id, ordenes }: { id: string; ordenes: OrdenConAvance[] }) {
  return (
    <div id={id} className="mt-3 border-t border-linea text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200">
      <div aria-hidden className={`hidden py-2 text-[11px] text-tinta-2 dark:text-slate-400 ${COLUMNAS}`}><span>Orden de compra</span><span>Pagos hechos</span><span className="text-right">A pagar</span><span className="text-right">Pagado</span><span className="text-right">Falta</span></div>
      <ul className="divide-y divide-linea dark:divide-slate-800 @4xl:border-t @4xl:border-linea dark:@4xl:border-slate-800">
        {ordenes.map(o => (
          <li key={o.folio} className={`py-2.5 ${COLUMNAS}`} data-testid={`orden-${o.folio}`}>
            <div className="min-w-0">
              <p className="break-words font-medium">OC {o.folio} · {o.proveedor ?? 'Proveedor sin nombre'}</p>
              <p className="mt-0.5 text-xs text-tinta-2 dark:text-slate-400 [&_span]:whitespace-normal"><SituacionOrden o={o} /></p>
            </div>
            <ul className="mt-1.5 min-w-0 space-y-0.5 tabular-nums @4xl:mt-0">
              {o.pagos.map(x => (
                <li key={x.id}>{fecha(x.fecha)} · <b className="font-semibold">{clp(x.monto)}</b>{x.url ? <> · <a href={x.url} target="_blank" rel="noopener noreferrer" className={ENLACE}>Ver comprobante</a></> : x.respaldo && <span className="text-tinta-2 dark:text-slate-400"> · {x.respaldo.split(' · ')[0]}</span>}</li>
              ))}
              {!o.pagos.length && <li className="text-tinta-2 dark:text-slate-400">Ninguno todavía</li>}
            </ul>
            <dl className="mt-2 grid grid-cols-3 gap-x-4 tabular-nums @4xl:contents">
              {([['A pagar', o.debido], ['Pagado', o.pagado], ['Falta', o.debido == null ? null : o.falta]] as const).map(([rotulo, n]) => (
                <div key={rotulo} className="@4xl:text-right"><dt className="text-[11px] text-tinta-2 @4xl:sr-only dark:text-slate-400">{rotulo}</dt><dd className={rotulo === 'Falta' && n ? 'font-semibold' : ''}>{n == null ? '—' : clp(n)}</dd></div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SituacionOrden({ o }: { o: OrdenConAvance }) {
  const camino = [o.enBanco > 0 && `${clp(o.enBanco)} en el banco`, o.porRevisar > 0 && `${clp(o.porRevisar)} por revisar`].filter(Boolean).join(' · ');
  const [color, texto] = !o.cuenta ? ['#d97706', 'La orden está anulada o anotada como gasto extra'] : o.debido == null ? ['#d97706', 'Sin total en Obuma']
    : o.falta === 0 ? ['#059669', 'Pagada'] : o.pagado > 0 ? ['#d97706', 'Pagada en parte'] : ['#64748b', 'Sin pagos'];
  return <Estado color={color}>{texto}{camino && ` · ${camino}`}</Estado>;
}
