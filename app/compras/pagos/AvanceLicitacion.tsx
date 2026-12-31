'use client';

// «Pagos por hacer» por licitación (dueño, 30-dic-2026): la lista tiene una tarjeta por licitación, cada una abre su propia pantalla y cada orden abre una ventana.
// Nada se despliega hacia abajo. Las cifras son de TODA la licitación, también lo que no pasó por esta pantalla. Montos con IVA.
import Link from 'next/link';
import { IconArrowLeft as Volver, IconChevronRight as Chevron } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Dato, Estado } from '@/app/components/ui/kit/Tarjeta';
import type { AvancePagos, OrdenConAvance } from '@/app/lib/avance-pagos-core';
import { cuantosEn, sinMandarDe, type Cuadro, type Cuadros } from '@/app/lib/cuadros-pago-core';
import { TOLERANCIA_PAGO } from '@/app/lib/compras-pagos-oc-core';
import type { PagoPorHacer } from '@/app/lib/compras-pagos-por-hacer';

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (s: string) => s.slice(0, 10).split('-').reverse().join('-');
const ENLACE = 'rounded font-medium text-teal-700 hover:text-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:text-teal-400 dark:hover:text-teal-300';
const SUAVE = 'text-tinta-2 dark:text-slate-400';
/** Los cuatro cuadros. Suman lo que se debe. */
const CUADROS: { id: Cuadro; parte: 'pagado' | 'enBanco' | 'porRevisar' | 'sinMandar'; titulo: string; fondo: string; punto: string }[] = [
  { id: 'subir', parte: 'porRevisar', titulo: 'Por subir', fondo: 'bg-amber-400', punto: '#d97706' }, { id: 'proceso', parte: 'enBanco', titulo: 'En proceso de pago', fondo: 'bg-teal-300', punto: '#14b8a6' },
  { id: 'pagado', parte: 'pagado', titulo: 'Pagado', fondo: 'bg-emerald-600', punto: '#059669' }, { id: 'sin', parte: 'sinMandar', titulo: 'Sin mandar a pago', fondo: 'bg-slate-300 dark:bg-slate-600', punto: '#94a3b8' },
];
const EN_BARRA = [CUADROS[2], CUADROS[1], CUADROS[0]];   // en el orden en que avanza un pago
const ORDENES = (n: number) => n === 1 ? 'orden' : 'órdenes';

function Barra({ a }: { a: AvancePagos }) {
  if (!a.debido) return null;
  return (
    <span className="flex h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" role="img" aria-label={`Pagado ${clp(a.pagado)} de ${clp(a.debido)}`}>
      {EN_BARRA.map(x => a[x.parte] > 0 && <span key={x.id} title={`${x.titulo}: ${clp(a[x.parte])}`} className={x.fondo} style={{ width: `${a[x.parte] / a.debido * 100}%` }} />)}
    </span>
  );
}
const Proyecto = ({ p }: { p: PagoPorHacer }) => p.proyecto ? <>Proyecto {p.proyecto}</> : <span className="text-[13px] font-medium"><Estado color="#d97706">Sin proyecto de Obuma</Estado></span>;

export interface Problema { folio: string; texto: string }

/** Una tarjeta de la lista: qué licitación es y qué le queda por hacer. Es un enlace: también se abre en otra pestaña. */
export function TarjetaLicitacion({ p, cuadros, problemas }: { p: PagoPorHacer; cuadros: Cuadros<PagoPorHacer>; problemas: Problema[] }) {
  const a = p.avance, n = cuantosEn(cuadros), pendientes = CUADROS.filter(x => x.id !== 'pagado' && x.id !== 'sin' && n[x.id] > 0);
  return (
    <li className="min-w-0">
      <Link href={`/compras/pagos?licitacion=${p.negocioId}`} data-testid={`licitacion-${p.negocioId}`} className="flex h-full flex-col rounded-xl border border-linea bg-white px-4 py-3.5 shadow-tarjeta transition-[box-shadow,transform] duration-150 hover:-translate-y-px hover:shadow-tarjeta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 motion-reduce:transform-none dark:border-slate-800 dark:bg-slate-900">
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0 break-words text-[15px] font-semibold text-tinta dark:text-slate-50">{p.codigo}<span className={`block text-[13px] font-medium ${SUAVE}`}><Proyecto p={p} /></span></span>
          <Chevron size={16} stroke={1.75} aria-hidden className="mt-1 flex-shrink-0 text-slate-400" />
        </span>
        {p.licitacion && <span className={`mt-1.5 break-words text-xs ${SUAVE}`}>{p.licitacion}</span>}
        <span className="mb-4 mt-3 space-y-1 text-[13px] font-medium tabular-nums text-tinta dark:text-slate-100 [&_span]:whitespace-normal">
          {pendientes.map(x => <span key={x.id} className="block"><Estado color={x.punto}>{n[x.id]} {x.titulo.toLowerCase()} · {clp(a[x.parte])}</Estado></span>)}
          {!pendientes.length && (n.sin ? <span className="block"><Estado color={CUADROS[3].punto}>Nada por subir · {n.sin} sin mandar a pago</Estado></span> : <span className="block"><Estado color={CUADROS[2].punto}>Todo pagado</Estado></span>)}
          {problemas.slice(0, 2).map(x => <span key={x.folio + x.texto} className="block break-words text-urgente">OC {x.folio}: {x.texto}</span>)}
          {problemas.length > 2 && <span className="block text-urgente">Y {problemas.length - 2} más.</span>}
        </span>
        <span className="mt-auto block">
          {a.porciento != null && <span className={`mb-1.5 flex items-baseline justify-between gap-2 text-xs tabular-nums ${SUAVE}`}><span><b className="text-[15px] font-semibold text-tinta dark:text-slate-50">{a.porciento} %</b> pagado</span><span>de {clp(a.debido)}</span></span>}
          <Barra a={a} />
        </span>
      </Link>
    </li>
  );
}

/** Arriba de la pantalla de una licitación: cuál es, cuánto lleva pagado y los cuatro cuadros, que eligen la lista de abajo. */
export function CabeceraLicitacion({ p, cuadro, cuentas, acciones, onCuadro }: { p: PagoPorHacer; cuadro: Cuadro; cuentas: Record<Cuadro, number>; acciones: React.ReactNode; onCuadro: (c: Cuadro) => void }) {
  const a = p.avance;
  return (
    <div data-testid={`ficha-${p.negocioId}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Link href="/compras/pagos" data-testid="volver-pagos" className={`inline-flex items-center gap-1.5 text-[13px] ${ENLACE}`}><Volver size={16} stroke={1.75} aria-hidden />Pagos por hacer</Link>
        {acciones}
      </div>
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold leading-tight tracking-tight text-tinta dark:text-slate-50"><Link href={`/compras/${p.negocioId}?fase=compra`} className={`!font-semibold ${ENLACE}`}>{p.codigo}</Link> <span className="ml-1 whitespace-nowrap"><Proyecto p={p} /></span></h1>
          {p.licitacion && <p className={`mt-1 break-words text-sm ${SUAVE}`}>{p.licitacion}</p>}
        </div>
        {a.porciento != null && <p className="flex-shrink-0 text-right text-[22px] font-semibold leading-tight tabular-nums text-tinta dark:text-slate-50">{a.porciento} %<span className={`mt-1 block text-xs font-normal ${SUAVE}`}>{a.pagadas} de {a.cantidad} {ORDENES(a.cantidad)} {a.pagadas === 1 ? 'pagada' : 'pagadas'}</span></p>}
      </div>
      <div className="mt-3"><Barra a={a} /></div>
      <div className="mt-4 grid grid-cols-2 gap-3 @3xl:grid-cols-4" role="group" aria-label="Órdenes según en qué va su pago">
        {CUADROS.map(x => (
          <button key={x.id} type="button" aria-pressed={x.id === cuadro} onClick={() => onCuadro(x.id)} data-testid={`cuadro-${x.id}`}
            className={`flex min-w-0 flex-col rounded-xl border bg-white px-4 py-3 text-left transition-[box-shadow,border-color] duration-150 hover:shadow-tarjeta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:bg-slate-900 ${x.id === cuadro ? 'border-marca shadow-[inset_0_0_0_1px_var(--color-marca)] dark:border-teal-400' : 'border-linea dark:border-slate-800'}`}>
            <span className={`flex items-center gap-1.5 text-xs ${SUAVE}`}><span aria-hidden className={`h-2 w-2 flex-shrink-0 rounded-full ${x.fondo}`} /><span className="min-w-0">{x.titulo}</span> <b className="font-semibold tabular-nums text-tinta dark:text-slate-100">{cuentas[x.id]}</b></span>
            <span className="mt-0.5 block text-[17px] font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(a[x.parte])}</span>
            {x.id === 'pagado' && <span className={`block text-xs tabular-nums ${SUAVE}`}>de {clp(a.debido)}</span>}
          </button>
        ))}
      </div>
      <Avisos a={a} />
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

/** Órdenes en renglones; cada una abre su ventana. `nota` = lo que dicen sus pagos ya cerrados. */
export function ListaOrdenes({ titulo, ordenes, cuadro, nota, onAbrir }: { titulo?: string; ordenes: OrdenConAvance[]; cuadro: Cuadro; nota: (o: OrdenConAvance) => React.ReactNode; onAbrir: (folio: string) => void }) {
  if (!ordenes.length) return null;
  const monto = (o: OrdenConAvance) => cuadro === 'pagado' ? o.pagado : cuadro === 'sin' ? o.debido == null ? null : sinMandarDe(o) : cuadro === 'subir' ? o.porRevisar : o.enBanco;
  return (
    <section>
      {titulo && <h2 className="mb-2 flex items-baseline justify-between gap-4 px-1 text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50"><span>{titulo} <span className={`ml-1 text-xs tabular-nums ${SUAVE}`}>{ordenes.length}</span></span><span className={`text-[13px] tabular-nums ${SUAVE}`}>{clp(ordenes.reduce((s, o) => s + (monto(o) ?? 0), 0))}</span></h2>}
      <ul className="divide-y divide-linea overflow-hidden rounded-xl border border-linea bg-white shadow-tarjeta dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        {ordenes.map(o => { const m = monto(o); return (
          <li key={o.folio}>
            <button type="button" onClick={() => onAbrir(o.folio)} data-testid={`orden-${o.folio}`} className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-marca/60 dark:hover:bg-slate-800/60">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium text-tinta dark:text-slate-100">OC {o.folio} · {o.proveedor ?? 'Proveedor sin nombre'}</span>
                <span className={`mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums [&_span]:whitespace-normal ${SUAVE}`}><DetalleOrden o={o} cuadro={cuadro} />{nota(o)}</span>
              </span>
              <span className="flex-shrink-0 text-[15px] font-semibold tabular-nums text-tinta dark:text-slate-50">{m == null ? '—' : clp(m)}</span>
              <Chevron size={16} stroke={1.75} aria-hidden className="mt-0.5 flex-shrink-0 text-slate-400" />
            </button>
          </li>); })}
      </ul>
    </section>
  );
}

/** Lo que hay que saber de la orden sin abrirla, según el cuadro en que se mira. */
function DetalleOrden({ o, cuadro }: { o: OrdenConAvance; cuadro: Cuadro }) {
  if (!o.cuenta) return <span className="text-alerta">La orden está anulada o anotada como gasto extra</span>;
  const deMas = o.debido != null && o.pagado - o.debido > TOLERANCIA_PAGO ? o.pagado - o.debido : 0;
  return <>
    {cuadro === 'pagado' && o.pagos.length > 0 && <span>{o.pagos.length} {o.pagos.length === 1 ? 'pago' : 'pagos'}, el último el {fecha(o.pagos[o.pagos.length - 1].fecha)}</span>}
    {o.debido == null ? <span className="text-alerta">Sin total en Obuma</span> : o.falta > 0 && o.pagado > 0 && <span>{cuadro === 'pagado' ? `Falta ${clp(o.falta)} de ${clp(o.debido)}` : `Pagado ${clp(o.pagado)} de ${clp(o.debido)}`}</span>}
    {cuadro === 'sin' && o.porRevisar > 0 && <span>Además {clp(o.porRevisar)} por subir</span>}
    {cuadro === 'sin' && o.enBanco > 0 && <span>Además {clp(o.enBanco)} en proceso de pago</span>}
    {(cuadro === 'subir' || cuadro === 'proceso') && <span>Lo mandó otra persona</span>}
    {deMas > 0 && <span className="text-alerta">Pagado {clp(deMas)} de más</span>}
  </>;
}

/** Los pagos ya hechos de una orden, con su comprobante. */
export const PagosHechos = ({ o }: { o: OrdenConAvance }) => (
  <ul className="mt-1.5 space-y-1 tabular-nums" data-testid={`pagos-hechos-${o.folio}`}>
    {o.pagos.map(x => <li key={x.id}>{fecha(x.fecha)} · <b className="font-semibold">{clp(x.monto)}</b>{x.url ? <> · <a href={x.url} target="_blank" rel="noopener noreferrer" className={ENLACE}>Ver comprobante</a></> : x.respaldo && <span className={SUAVE}> · {x.respaldo.split(' · ')[0]}</span>}</li>)}
    {!o.pagos.length && <li className={SUAVE}>Ninguno todavía</li>}
  </ul>
);

/** La ventana de una orden: cuánto se debe, sus pagos con comprobante y, en `children`, lo que pasó con cada pago mandado. */
export function VentanaOrden({ l, o, children, onCerrar }: { l: PagoPorHacer; o: OrdenConAvance; children?: React.ReactNode; onCerrar: () => void }) {
  const montos: [string, number | null][] = [['Total a pagar', o.debido], ['Pagado', o.pagado], ['En proceso de pago', o.enBanco || null], ['Por subir', o.porRevisar || null], ['Sin mandar a pago', o.cuenta && o.debido != null && sinMandarDe(o) > 0 ? sinMandarDe(o) : null]];
  return (
    <Modal open onClose={onCerrar} title={`OC ${o.folio} · ${o.proveedor ?? 'Proveedor sin nombre'}`} subtitle={[l.codigo, l.proyecto && `Proyecto ${l.proyecto}`].filter(Boolean).join(' · ')} footer={<>
      <Link href={`/compras/${l.negocioId}?fase=compra`} className={`mr-auto text-[13px] ${ENLACE}`}>Ir a la orden</Link>
      <Boton variante="secundario" onClick={onCerrar}>Cerrar</Boton>
    </>}>
      <div className="@container text-[13px] text-tinta dark:text-slate-200" data-testid={`ventana-orden-${o.folio}`}>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @md:grid-cols-3">{montos.filter(([, n]) => n != null).map(([rotulo, n]) => <Dato key={rotulo} rotulo={rotulo}>{clp(n!)}</Dato>)}</dl>
        {!o.cuenta ? <p className="mt-3 text-alerta">La orden está anulada o anotada como gasto extra: no suma al avance.</p> : o.debido == null && <p className="mt-3 text-alerta">Sin total en Obuma: no se sabe cuánto falta.</p>}
        <h3 className="mt-4 border-t border-linea pt-3 font-medium dark:border-slate-800">Pagos hechos</h3>
        <PagosHechos o={o} />
        {children}
      </div>
    </Modal>
  );
}
