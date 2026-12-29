'use client';

// Vista de la conciliación (recibe los datos ya leídos). Dos miradas de lo mismo: por licitación → orden → pago → factura, o pago por pago.
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { IconBuildingBank as Banco, IconChevronDown as Abrir, IconExternalLink as Ir, IconSearch as Search, IconX as X } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { Select } from '@/app/components/ui/Select';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Vacio } from '@/app/components/ui/kit/Estructura';
import { FacturaVisor } from '@/app/negocios/[id]/FacturaVisor';
import { LOGO_BANCO } from '@/app/negocios/[id]/BuscarPagosBanco';
import { OcVisor } from '../facturas-recibidas/OcVisor';
import { agrupar, ESTADOS, facturado, NOMBRE_BANCO, ORDEN_ESTADOS, resumir, type Egreso, type EstadoEgreso, type GrupoLicitacion, type OcConciliada } from '@/app/lib/conciliacion-core';
import type { Conciliacion } from '@/app/lib/conciliacion';

const TANDA_GRUPOS = 30, TANDA_FILAS = 100;
const clp = (n: number | null) => (n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const nombreMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
function fecha(f: string) {
  const [a, m, d] = f.slice(0, 10).split('-').map(Number);
  return a && m && d ? `${DIAS[new Date(a, m - 1, d).getDay()]} ${d} ${MESES[m - 1].slice(0, 3)}` : '—';
}
const pagos = (n: number) => `${n} pago${n === 1 ? '' : 's'}`;
const rutLindo = (r: string) => `${r.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${r.slice(-1)}`;
const FOCO = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60';
const ENLACE = `rounded font-medium text-marca underline-offset-2 hover:underline dark:text-teal-400 ${FOCO}`;
const CAJA = 'rounded-xl border border-linea bg-white shadow-tarjeta dark:border-slate-800 dark:bg-slate-900';
const TINTA = 'text-tinta dark:text-slate-100', TINTA2 = 'text-tinta-2 dark:text-slate-400';

type Ver = { oc: (folio: string) => void; factura: (id: string) => void; pago: (e: Egreso) => void };

/** Cuánta plata tiene respaldo y cuánta no. Cada estado se toca para filtrar. */
function Portada({ egresos, estado, onEstado }: { egresos: Egreso[]; estado: EstadoEgreso | null; onEstado: (e: EstadoEgreso | null) => void }) {
  const r = useMemo(() => resumir(egresos), [egresos]);
  const aTerceros = r.total - r.traspasos, pct = aTerceros ? Math.round((r.sinRespaldo / aTerceros) * 100) : 0;
  return (
    <section className={`${CAJA} overflow-hidden`} aria-label="Resumen">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 bg-teal-800 px-5 py-4 text-white">
        <div>
          <p className="text-[13px] text-teal-50">Plata que salió sin respaldo completo</p>
          <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">{clp(r.sinRespaldo)}</p>
          <p className="mt-1 text-[13px] text-teal-50">{pct} % de lo pagado a terceros</p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3 text-[13px]">
          <div><dt className="text-teal-50">Salió de los bancos</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{clp(r.total)}</dd></div>
          <div><dt className="text-teal-50">Entre empresas propias</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{clp(r.traspasos)}</dd></div>
          <div><dt className="text-teal-50">Pagado a terceros</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{clp(aTerceros)}</dd></div>
          <div><dt className="text-teal-50">Con respaldo</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{clp(r.conRespaldo)}</dd></div>
          <div><dt className="text-teal-50">Pagos revisados</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{egresos.length.toLocaleString('es-CL')}</dd></div>
        </dl>
      </div>
      <div className="px-5 pt-4" aria-hidden>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          {ORDEN_ESTADOS.map(e => r.porEstado[e].monto > 0 && (
            <span key={e} style={{ width: `${(r.porEstado[e].monto / r.total) * 100}%`, backgroundColor: ESTADOS[e].color }} className={`transition-opacity duration-150 ${estado && estado !== e ? 'opacity-25' : ''}`} />
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-1 p-3 @xl:grid-cols-2 @3xl:grid-cols-3 @7xl:grid-cols-6">
        {ORDEN_ESTADOS.map(e => {
          const activo = estado === e, d = r.porEstado[e];
          return (
            <button key={e} type="button" aria-pressed={activo} onClick={() => onEstado(activo ? null : e)}
              className={`flex flex-col items-start rounded-lg px-3 py-2.5 text-left transition-colors duration-150 ${FOCO} ${activo ? 'bg-marca-suave dark:bg-teal-500/15' : 'hover:bg-slate-50 dark:hover:bg-white/[0.04]'}`}>
              <span className={`text-[13px] font-medium ${TINTA}`}><Estado color={ESTADOS[e].color}>{ESTADOS[e].titulo}</Estado></span>
              <span className={`mt-1 block text-lg font-semibold tabular-nums ${TINTA}`}>{clp(d.monto)}</span>
              <span className={`block text-xs ${TINTA2}`}>{pagos(d.n)}. {ESTADOS[e].explica}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Pago({ e, ver }: { e: Egreso; ver: Ver }) {
  return (
    <div>
      <p className={`text-[13px] ${TINTA}`}><button type="button" className={`${ENLACE} tabular-nums`} onClick={() => ver.pago(e)}>Pago {clp(e.monto)}</button> · {fecha(e.fecha)}</p>
      <p className={`text-xs ${TINTA2}`}>{NOMBRE_BANCO[e.banco] ?? e.banco} · {e.confirmado ? 'confirmado' : 'sin confirmar'}</p>
    </div>
  );
}

function Facturas({ oc, ver }: { oc: OcConciliada; ver: Ver }) {
  if (!oc.facturas.length) return <p className="text-[13px] text-tinta-3">Sin factura</p>;
  return (
    <div className="space-y-1.5">
      {oc.facturas.map(f => (
        <div key={f.id}>
          <p className={`text-[13px] ${TINTA}`}>
            {f.id.startsWith('propia-') ? <span className="font-medium">N° {f.folio}</span> : <button type="button" className={ENLACE} onClick={() => ver.factura(f.id)}>N° {f.folio}</button>}
            {f.fecha && ` · ${fecha(f.fecha)}`}
          </p>
          <p className={`text-xs tabular-nums ${TINTA2}`}>{clp(f.vigente)}{f.vigente < f.total && ` (${f.vigente <= 0 ? 'anulada' : 'rebajada'} por nota de crédito)`}</p>
        </div>
      ))}
    </div>
  );
}

function FolioOc({ folio, ver }: { folio: string; ver: Ver }) {
  return /^\d+$/.test(folio) ? <button type="button" className={`${ENLACE} block text-[13px]`} onClick={() => ver.oc(folio)}>OC {folio}</button> : <span className={`text-[13px] font-medium ${TINTA}`}>OC {folio}</span>;
}

/** Lo que falta de un conjunto de pagos, sin repetir. */
function Resultado({ egresos }: { egresos: Egreso[] }) {
  const peor = ORDEN_ESTADOS.find(s => egresos.some(e => e.estado === s))!;
  const falta = [...new Set(egresos.flatMap(e => e.falta))];
  return (
    <div>
      <p className={`text-[13px] font-medium ${TINTA}`}><Estado color={ESTADOS[peor].color}>{ESTADOS[peor].titulo}</Estado></p>
      {falta.map(f => <p key={f} className={`text-xs ${TINTA2}`}>{f}</p>)}
    </div>
  );
}

/** El pago tal como lo entregó el banco. */
function FichaPago({ e, onCerrar }: { e: Egreso; onCerrar: () => void }) {
  const logo = LOGO_BANCO[e.banco];
  const datos: [string, string][] = [
    ['Fecha', `${fecha(e.fecha)} ${e.fecha.slice(0, 4)}`], [e.debito ? 'Comercio' : 'A quién', e.aQuien],
    ...(e.debito ? [['Forma de pago', 'Tarjeta de débito'] as [string, string]] : [['RUT', e.rut ? rutLindo(e.rut) : '—'], ['Banco de destino', e.bancoDestino ?? '—'], ['Asunto', e.asunto ?? 'Sin asunto']] as [string, string][]),
    ['N° de transacción', e.documento || '—'], ['Orden de compra', e.oc ? `OC ${e.oc}` : 'Sin orden'], ['Confirmado en Pagos por OC', e.confirmado ? 'Sí' : 'No'],
  ];
  return (
    <Modal open onClose={onCerrar} size="sm" title={e.debito ? 'Compra con débito' : 'Transferencia'}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {logo && <img src={logo.src} alt={logo.alt} className="h-6 w-auto dark:rounded dark:bg-white dark:p-0.5" />}
      <p className={`mt-2 text-[22px] font-semibold tracking-tight tabular-nums ${TINTA}`}>{clp(e.monto)}</p>
      <dl className="mb-3 mt-2 divide-y divide-linea dark:divide-slate-800">
        {datos.map(([rotulo, valor]) => (
          <div key={rotulo} className="flex justify-between gap-4 py-2 text-[13px]"><dt className={`shrink-0 ${TINTA2}`}>{rotulo}</dt><dd className={`min-w-0 break-words text-right font-medium ${TINTA}`}>{valor}</dd></div>
        ))}
      </dl>
      <Resultado egresos={[e]} />
    </Modal>
  );
}

/** Rótulo de columna que en pantalla angosta va sobre cada dato. */
const Celda = ({ rotulo, children }: { rotulo: string; children: React.ReactNode }) => (
  <div className="min-w-0"><p className={`mb-0.5 text-[11px] @4xl:hidden ${TINTA2}`}>{rotulo}</p>{children}</div>
);
const COLUMNAS = '@4xl:grid-cols-[1.4fr_1fr_1fr_1.3fr]';

function Grupo({ g, abierto, onAbrir, ver }: { g: GrupoLicitacion; abierto: boolean; onAbrir: () => void; ver: Ver }) {
  const [limite, setLimite] = useState(TANDA_FILAS);
  const { sinRespaldo, total } = g.resumen;
  return (
    <article className={CAJA}>
      <button type="button" aria-expanded={abierto} onClick={onAbrir} className={`flex w-full flex-wrap items-center gap-x-6 gap-y-2 rounded-xl px-4 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] ${FOCO}`}>
        <span className="min-w-0 flex-1 basis-[calc(100%-3rem)] @2xl:basis-60">
          <span className={`block text-[15px] font-semibold ${TINTA} ${g.tipo === 'LICITACION' ? 'font-mono' : ''}`}>{g.titulo}</span>
          {g.nombre && <span className={`line-clamp-2 text-[13px] ${TINTA2}`}>{g.nombre}</span>}
        </span>
        <span className="order-2 w-28 @2xl:order-none"><span className={`block text-[11px] ${TINTA2}`}>Pagado</span><span className={`block text-sm font-medium tabular-nums ${TINTA}`}>{clp(total)}</span></span>
        <span className="order-2 w-36 @2xl:order-none">
          <span className={`block text-[11px] ${TINTA2}`}>Pagos sin respaldo</span>
          <span className={`block text-sm font-medium tabular-nums ${sinRespaldo > 0 ? 'text-urgente dark:text-red-400' : 'text-exito dark:text-green-400'}`}>{sinRespaldo > 0 ? clp(sinRespaldo) : g.tipo === 'TRASPASO' ? 'No aplica' : 'Pagos con respaldo'}</span>
        </span>
        <Abrir size={18} stroke={1.75} className={`text-slate-400 transition-transform duration-150 motion-reduce:transition-none ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && (
        <div className="border-t border-linea px-4 pb-3 dark:border-slate-800">
          {g.ordenes.length > 0 && (
            <>
              <div className={`hidden gap-4 border-b border-linea py-2 text-[11px] @4xl:grid dark:border-slate-800 ${COLUMNAS} ${TINTA2}`}><span>1. Qué se compró (orden)</span><span>2. Qué se pagó (banco)</span><span>3. Qué se facturó</span><span>Resultado</span></div>
              {g.ordenes.map(({ oc, egresos, pagado }) => (
                <div key={oc.folio} className={`grid grid-cols-1 gap-x-4 gap-y-3 border-b border-linea py-3 last:border-0 @xl:grid-cols-2 dark:border-slate-800 ${COLUMNAS}`}>
                  <Celda rotulo="1. Qué se compró (orden)">
                    <FolioOc folio={oc.folio} ver={ver} />
                    <p className={`text-[13px] ${TINTA}`}>{oc.proveedor ?? 'Proveedor sin nombre'}</p>
                    <p className={`text-xs tabular-nums ${TINTA2}`}>Total de la orden {clp(oc.total)}</p>
                  </Celda>
                  <Celda rotulo="2. Qué se pagó (banco)">
                    <div className="space-y-1.5">{egresos.map(e => <Pago key={e.id} e={e} ver={ver} />)}</div>
                    {egresos.length > 1 && <p className={`mt-1.5 text-xs font-medium tabular-nums ${TINTA}`}>Suma {clp(pagado)}</p>}
                  </Celda>
                  <Celda rotulo="3. Qué se facturó">
                    <Facturas oc={oc} ver={ver} />
                    {oc.facturas.length > 1 && <p className={`mt-1.5 text-xs font-medium tabular-nums ${TINTA}`}>Suma {clp(facturado(oc))}</p>}
                  </Celda>
                  <Celda rotulo="Resultado"><Resultado egresos={egresos} /></Celda>
                </div>
              ))}
            </>
          )}
          {g.sueltos.slice(0, limite).map(e => (
            <div key={e.id} className={`grid grid-cols-1 gap-x-4 gap-y-1.5 border-b border-linea py-2.5 last:border-0 @2xl:grid-cols-[1.4fr_1fr_1.6fr] dark:border-slate-800`}>
              <div className="min-w-0"><p className={`text-[13px] font-medium ${TINTA}`}>{e.aQuien}</p><p className={`text-xs ${TINTA2}`}>{e.debito ? 'Compra con débito' : e.asunto ? `Asunto: ${e.asunto}` : 'Transferencia sin asunto'}</p></div>
              <div><p className={`text-[13px] ${TINTA}`}><button type="button" className={`${ENLACE} tabular-nums`} onClick={() => ver.pago(e)}>Pago {clp(e.monto)}</button> · {fecha(e.fecha)}</p><p className={`text-xs ${TINTA2}`}>{NOMBRE_BANCO[e.banco] ?? e.banco}</p></div>
              <p className={`text-xs ${TINTA2}`}>{e.falta.join(' · ')}</p>
            </div>
          ))}
          {g.sueltos.length > limite && <div className="pt-3 text-center"><Boton tamano="sm" onClick={() => setLimite(l => l + TANDA_FILAS)}>Mostrar más ({g.sueltos.length - limite} restantes)</Boton></div>}
          {g.negocioId != null && (
            <div className="flex justify-end border-t border-linea pt-3 dark:border-slate-800">
              <Link href={`/compras/${g.negocioId}`} className={`inline-flex items-center gap-1.5 text-[13px] ${ENLACE}`}>Abrir en Compras <Ir size={16} stroke={1.75} /></Link>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function TablaPagos({ egresos, ocs, ver }: { egresos: Egreso[]; ocs: Map<string, OcConciliada>; ver: Ver }) {
  const [limite, setLimite] = useState(TANDA_FILAS);
  return (
    <div className={CAJA}>
      <div className={`hidden gap-4 border-b border-linea px-4 py-2.5 text-[11px] @4xl:grid @4xl:grid-cols-[88px_1.5fr_112px_1.1fr_1.4fr] dark:border-slate-800 ${TINTA2}`}><span>Fecha</span><span>A quién se pagó</span><span className="text-right">Monto</span><span>Orden y licitación</span><span>Resultado</span></div>
      {egresos.slice(0, limite).map(e => {
        const oc = e.oc ? ocs.get(e.oc) : undefined;
        return (
          <div key={e.id} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 border-b border-linea px-4 py-3 last:border-0 @4xl:grid-cols-[88px_1.5fr_112px_1.1fr_1.4fr] dark:border-slate-800">
            <p className={`text-[13px] ${TINTA} col-span-2 @4xl:col-span-1`}>{fecha(e.fecha)}</p>
            <div className="min-w-0">
              <p className={`text-[13px] font-medium ${TINTA}`}>{e.aQuien}</p>
              <p className={`text-xs ${TINTA2}`}>{NOMBRE_BANCO[e.banco] ?? e.banco}{e.rut && e.rut !== '0' && ` · ${rutLindo(e.rut)}`}{e.debito && ' · débito'}</p>
              {e.asunto && <p className={`break-words text-xs ${TINTA2}`}>Asunto: {e.asunto}</p>}
            </div>
            <p className="text-right text-[13px]"><button type="button" className={`${ENLACE} tabular-nums`} onClick={() => ver.pago(e)}>{clp(e.monto)}</button></p>
            <div className="col-span-2 @4xl:col-span-1">
              {oc ? <><FolioOc folio={oc.folio} ver={ver} /><p className={`text-xs ${TINTA2}`}>{oc.licitacion ?? oc.proyecto ?? 'Sin licitación'}</p></> : <p className="text-[13px] text-tinta-3">Sin orden</p>}
            </div>
            <div className="col-span-2 @4xl:col-span-1"><Resultado egresos={[e]} /></div>
          </div>
        );
      })}
      {egresos.length > limite && <div className="p-3 text-center"><Boton tamano="sm" onClick={() => setLimite(l => l + TANDA_FILAS)}>Mostrar más ({egresos.length - limite} restantes)</Boton></div>}
    </div>
  );
}

export function VistaConciliacion({ datos }: { datos: Conciliacion }) {
  const [mes, setMes] = useState('todos');
  const [banco, setBanco] = useState('todos');
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState<EstadoEgreso | null>(null);
  const [vista, setVista] = useState<'licitacion' | 'pagos'>('licitacion');
  const [cerrados, setCerrados] = useState<Set<string>>(new Set());
  const [limite, setLimite] = useState(TANDA_GRUPOS);
  const [viendoOc, setViendoOc] = useState<string | null>(null);
  const [viendoFactura, setViendoFactura] = useState<string | null>(null);
  const [viendoPago, setViendoPago] = useState<Egreso | null>(null);
  const ver: Ver = { oc: setViendoOc, factura: setViendoFactura, pago: setViendoPago };

  const ocs = useMemo(() => new Map(datos.ocs.map(o => [o.folio, o])), [datos]);
  const contar = (clave: (e: Egreso) => string) => { const m = new Map<string, number>(); for (const e of datos.egresos) m.set(clave(e), (m.get(clave(e)) ?? 0) + 1); return m; };
  const meses = [...contar(e => e.fecha.slice(0, 7))].sort((a, b) => b[0].localeCompare(a[0]));
  const bancos = [...contar(e => e.banco)];

  // El resumen responde al mes, banco y búsqueda; el estado elegido solo filtra las listas de abajo.
  const base = useMemo(() => {
    const t = q.trim().toLowerCase(), digitos = t.replace(/[.\-$ ]/g, '');
    return datos.egresos.filter(e => {
      if (mes !== 'todos' && !e.fecha.startsWith(mes)) return false;
      if (banco !== 'todos' && e.banco !== banco) return false;
      if (!t) return true;
      const oc = e.oc ? ocs.get(e.oc) : undefined;
      return `${e.aQuien} ${e.asunto ?? ''} ${e.oc ?? ''} ${oc?.proveedor ?? ''} ${oc?.licitacion ?? ''} ${oc?.proyecto ?? ''} ${oc?.negocioNombre ?? ''} ${oc?.facturas.map(f => f.folio).join(' ') ?? ''}`.toLowerCase().includes(t)
        || (/^\d{4,}k?$/.test(digitos) && (String(e.monto) === digitos || (e.rut ?? '').toLowerCase().includes(digitos)));
    });
  }, [datos, ocs, mes, banco, q]);
  const visibles = useMemo(() => (estado ? base.filter(e => e.estado === estado) : base), [base, estado]);
  const grupos = useMemo(() => agrupar(visibles, ocs), [visibles, ocs]);
  const filtrando = mes !== 'todos' || banco !== 'todos' || !!q.trim() || !!estado;
  const limpiar = () => { setMes('todos'); setBanco('todos'); setQ(''); setEstado(null); };
  const alternar = (k: string) => setCerrados(s => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; });
  const todosAbiertos = grupos.every(g => !cerrados.has(g.clave));

  if (!datos.egresos.length) return <Vacio icono={<Banco size={28} stroke={1.5} />} titulo="Todavía no hay pagos leídos del banco" texto="Aparecen aquí cuando alguien usa «Buscar pagos» en una licitación o la extensión de BancoEstado." />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={mes} onChange={setMes} minWidth={200} options={[{ value: 'todos', label: 'Todos los meses', count: datos.egresos.length }, ...meses.map(([m, n]) => ({ value: m, label: nombreMes(m), count: n }))]} />
        <Select value={banco} onChange={setBanco} minWidth={180} options={[{ value: 'todos', label: 'Todos los bancos', count: datos.egresos.length }, ...bancos.map(([b, n]) => ({ value: b, label: NOMBRE_BANCO[b] ?? b, count: n }))]} />
        <div className="relative w-full @xl:w-80">
          <Search size={16} stroke={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={ev => setQ(ev.target.value)} aria-label="Buscar pagos" placeholder="Licitación, OC, proveedor, RUT o monto"
            className={`h-9 w-full rounded-lg border border-linea bg-white pl-9 pr-3 text-sm placeholder:text-tinta-3 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ${FOCO}`} />
        </div>
        {filtrando && <Boton variante="fantasma" tamano="sm" icono={<X size={16} stroke={1.75} />} onClick={limpiar}>Quitar filtros</Boton>}
      </div>

      <Portada egresos={base} estado={estado} onEstado={setEstado} />

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <Pestanas id="conciliacion" valor={vista} onCambio={setVista} opciones={[{ valor: 'licitacion', etiqueta: 'Por licitación', contador: grupos.length }, { valor: 'pagos', etiqueta: 'Pago por pago', contador: visibles.length }]} />
        <div className="flex flex-wrap items-center gap-2">
          {estado && <Boton tamano="sm" icono={<X size={16} stroke={1.75} />} onClick={() => setEstado(null)}>Solo «{ESTADOS[estado].titulo}»</Boton>}
          {vista === 'licitacion' && grupos.length > 0 && <Boton variante="fantasma" tamano="sm" onClick={() => setCerrados(todosAbiertos ? new Set(grupos.map(g => g.clave)) : new Set())}>{todosAbiertos ? 'Contraer todas' : 'Expandir todas'}</Boton>}
        </div>
      </div>

      {!visibles.length ? <Vacio titulo="Ningún pago calza con estos filtros" accion={<Boton onClick={limpiar}>Ver todo</Boton>} />
        : vista === 'pagos' ? <TablaPagos egresos={visibles} ocs={ocs} ver={ver} />
          : (
            <div className="space-y-2">
              {grupos.slice(0, limite).map(g => <Grupo key={g.clave} g={g} abierto={!cerrados.has(g.clave)} onAbrir={() => alternar(g.clave)} ver={ver} />)}
              {grupos.length > limite && <div className="pt-2 text-center"><Boton onClick={() => setLimite(l => l + TANDA_GRUPOS)}>Mostrar más ({grupos.length - limite} restantes)</Boton></div>}
            </div>
          )}

      {viendoPago && <FichaPago e={viendoPago} onCerrar={() => setViendoPago(null)} />}
      {viendoOc && <OcVisor folio={viendoOc} onCerrar={() => setViendoOc(null)} />}
      {viendoFactura && <FacturaVisor negocioId={0} urlDatos={`/api/compras/facturas-recibidas/visor?id=${encodeURIComponent(viendoFactura)}`} onCerrar={() => setViendoFactura(null)} />}
    </div>
  );
}
