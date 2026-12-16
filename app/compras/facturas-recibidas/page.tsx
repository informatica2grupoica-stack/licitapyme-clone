'use client';

// /compras/facturas-recibidas — facturas de proveedores que llegaron este mes, leídas de Obuma (comprasDte) y unidas con la OC
// del mismo proveedor y monto. Solo lectura. Las más nuevas primero. El XML de cada una se abre desde acá.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { Banner } from '@/app/components/ui/Banner';
import { Select } from '@/app/components/ui/Select';
import { Tooltip } from '@/app/components/ui/Tooltip';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Encabezado, Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Boton } from '@/app/components/ui/kit/Boton';
import { IconFileInvoice as FileInvoice, IconRefresh as Refresh, IconFileText as FileText, IconSearch as Search, IconChecks as Verificar } from '@tabler/icons-react';
import { FacturaVisor } from '@/app/negocios/[id]/FacturaVisor';
import { OcVisor } from './OcVisor';
import { Modal } from '@/app/components/ui/Modal';
import { useToast } from '@/app/components/ui/toast';
import type { FacturaDelMes, FacturasDePeriodo, OcResumen } from '@/app/lib/facturas-recibidas-mes';

const LIMITE_FILAS = 300; // un año entero son ~1.800 filas: se muestran por tandas
const clp0 = (n: number) => n.toLocaleString('es-CL');
const clp = (n: number | null) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const TIPO: Record<string, string> = { '33': 'Factura', '34': 'Factura exenta', '56': 'Nota de débito', '61': 'Nota de crédito' };
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function fechaCorta(f: string) {
  const [a, m, d] = f.split('-').map(Number);
  if (!a || !m || !d) return f;
  return `${DIAS[new Date(a, m - 1, d).getDay()]} ${d} ${MESES[m - 1]}${a === new Date().getFullYear() ? '' : ` ${a}`}`;
}
const etiquetaPeriodo = (p: string) => p === 'todas' ? 'Todas las facturas' : /^\d{4}$/.test(p) ? `Todo ${p}` : nombreMes(`${p}-01`);
const nombreMes = (desde: string) => { const [a, m] = desde.split('-').map(Number); return `${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][m - 1]} de ${a}`; };

/** Licitación y proyecto de la OC, y sus montos: siempre neto y con IVA. */
function DatosOc({ o }: { o: OcResumen }) {
  return (
    <>
      <p className="text-xs text-tinta-2 dark:text-slate-400">
        {o.licitacion ? <>Licitación <span className="font-mono text-tinta dark:text-slate-200">{o.licitacion}</span>{o.licitacionPorProyecto && <Tooltip label={`La OC solo dice ${o.proyecto}; la licitación sale de otra OC del mismo proyecto.`}><span className="ml-1 text-tinta-3">(por proyecto)</span></Tooltip>}</> : <span className="text-tinta-3">Sin licitación en la OC</span>}
        {o.proyecto && <span className="ml-1.5">· {o.proyecto}</span>}
      </p>
      <p className="text-xs tabular-nums text-tinta-2 dark:text-slate-400">Neto {clp(o.neto)} · con IVA <span className="font-medium text-tinta dark:text-slate-200">{clp(o.total)}</span></p>
    </>
  );
}

function UnionOc({ f, onVerOc }: { f: FacturaDelMes; onVerOc: (folio: string) => void }) {
  const u = f.union;
  if (u.estado === 'NOTA_CREDITO') return f.afecta
    ? <Estado color="#64748b">{f.afecta.codigo === '1' ? 'Anula' : f.afecta.codigo === '2' ? 'Corrige el texto de' : 'Rebaja'} la factura {f.afecta.folio}</Estado>
    : <Estado color="#d97706">Nota de crédito sin XML: revisa a qué factura afecta</Estado>;
  if (u.estado === 'NINGUNA') return <Tooltip label="No hay una OC del mismo proveedor y monto, ni enlace en Obuma."><span><Estado color="#64748b">Sin OC</Estado></span></Tooltip>;
  const marca = u.estado === 'VARIAS' ? <Estado color="#d97706">Puede ser cualquiera de estas {f.ocs.length} OC</Estado> : null;
  return (
    <div className="space-y-1.5">
      {marca}
      {f.ocs.length === 0 && <Estado color="#d97706">OC {u.ocs[0]}: no está en la copia de Obuma todavía</Estado>}
      {f.ocs.map(o => (
        <div key={o.folio}>
          <p className="text-[13px] font-medium text-tinta dark:text-slate-100">
            <Estado color={u.estado === 'VARIAS' ? '#d97706' : '#16a34a'}><Tooltip label="Ver la OC emitida en Obuma"><button type="button" onClick={() => onVerOc(o.folio)} className="rounded underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">OC {o.folio}</button></Tooltip>{u.estado === 'ASIGNADA' && ' · asignada'}{u.estado === 'OBUMA' && ' · enlazada en Obuma'}</Estado>
          </p>
          <DatosOc o={o} />
        </div>
      ))}
    </div>
  );
}

/** Ventana para elegir a qué OC del proveedor pertenece la factura (o quitar lo asignado). */
function AsignarOcModal({ factura, onCerrar, onCambio, onVerOc }: { factura: FacturaDelMes; onCerrar: () => void; onCambio: () => void; onVerOc: (folio: string) => void }) {
  const { success, error } = useToast();
  const [ocs, setOcs] = useState<OcResumen[] | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/compras/facturas-recibidas/asignar?proveedorId=${encodeURIComponent(factura.proveedorId)}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(j => { if (vivo) setOcs(j.ocs ?? []); })
      .catch(() => { if (vivo) setOcs([]); });
    return () => { vivo = false; };
  }, [factura.proveedorId]);

  const asignar = async (ocFolio: string) => {
    setGuardando(ocFolio);
    try {
      const res = await fetch('/api/compras/facturas-recibidas/asignar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dteId: factura.id, ocFolio }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { error(j.error || 'No se pudo asignar.'); return; }
      success(`Factura ${factura.folio} asignada a la OC ${ocFolio}`);
      onCambio(); onCerrar();
    } finally { setGuardando(null); }
  };
  const quitar = async () => {
    setGuardando('quitar');
    try {
      const res = await fetch(`/api/compras/facturas-recibidas/asignar?dteId=${encodeURIComponent(factura.id)}`, { method: 'DELETE' });
      if (!res.ok) { error('No se pudo quitar la asignación.'); return; }
      success('Asignación quitada'); onCambio(); onCerrar();
    } finally { setGuardando(null); }
  };

  const actual = factura.union.estado === 'ASIGNADA' ? factura.union.ocs[0] : null;
  return (
    <Modal open onClose={onCerrar} title={`Asignar la factura ${factura.folio} a una OC`} subtitle={`${factura.proveedor} · ${clp(factura.total)} con IVA`}>
      {ocs === null ? (
        <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Esqueleto key={i} className="h-11 rounded-lg" />)}</div>
      ) : ocs.length === 0 ? (
        <p className="text-[13px] text-tinta-2 dark:text-slate-400">No encontré OC de este proveedor en la copia de Obuma. Si la OC se creó hoy, aparece mañana.</p>
      ) : (
        <ul className="divide-y divide-linea rounded-xl border border-linea dark:divide-slate-800 dark:border-slate-800">
          {ocs.map(o => {
            const parecida = o.total != null && Math.abs(o.total - factura.total) <= 100;
            return (
              <li key={o.folio} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-tinta dark:text-slate-100"><button type="button" onClick={() => onVerOc(o.folio)} className="rounded underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">OC {o.folio}</button>{o.folio === actual && <span className="ml-2 text-xs font-normal text-[#16a34a]">asignada ahora</span>}</p>
                  <p className="text-xs text-tinta-2 dark:text-slate-400">{o.fecha ? fechaCorta(o.fecha) : 'sin fecha'}{parecida && <span className="ml-1.5 text-[#16a34a]">mismo monto</span>}{o.estado && <span className="ml-1.5 text-tinta-3">{o.estado}</span>}</p>
                  <DatosOc o={o} />
                </div>
                <Boton variante={parecida ? 'primario' : 'secundario'} tamano="sm" disabled={guardando !== null || o.folio === actual} onClick={() => asignar(o.folio)}>
                  {guardando === o.folio ? 'Guardando…' : 'Asignar'}
                </Boton>
              </li>
            );
          })}
        </ul>
      )}
      {actual && <div className="mt-4 flex justify-end"><Boton variante="fantasma" tamano="sm" disabled={guardando !== null} onClick={quitar}>{guardando === 'quitar' ? 'Quitando…' : 'Quitar asignación'}</Boton></div>}
    </Modal>
  );
}

export default function FacturasRecibidasPage() {
  const { success, error: avisoError } = useToast();
  const [datos, setDatos] = useState<FacturasDePeriodo | null>(null);
  const [periodo, setPeriodo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState<'actualizar' | 'verificar' | null>(null);
  const [q, setQ] = useState('');
  const [soloSinOc, setSoloSinOc] = useState(false);
  const [limite, setLimite] = useState(LIMITE_FILAS);
  const [asignando, setAsignando] = useState<FacturaDelMes | null>(null);
  const [viendo, setViendo] = useState<FacturaDelMes | null>(null);
  const [viendoOc, setViendoOc] = useState<string | null>(null);

  // Leer de nuestra base no gasta llamadas a Obuma: se puede cambiar de mes todas las veces que se quiera.
  const leer = useCallback(async (p: string) => {
    try {
      const res = await fetch(`/api/compras/facturas-recibidas${p ? `?periodo=${encodeURIComponent(p)}` : ''}`, { cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'No se pudieron leer las facturas.');
      setDatos(j); setPeriodo(j.periodo); setError(null); setLimite(LIMITE_FILAS);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudieron leer las facturas.'); }
  }, []);
  // Primera lectura: el estado solo cambia cuando llega la respuesta.
  useEffect(() => {
    let vivo = true;
    fetch('/api/compras/facturas-recibidas', { cache: 'no-store' })
      .then(async res => ({ ok: res.ok, j: await res.json().catch(() => ({})) }))
      .then(({ ok, j }) => {
        if (!vivo) return;
        if (ok) { setDatos(j); setPeriodo(j.periodo); } else setError(j.error || 'No se pudieron leer las facturas.');
      })
      .catch(() => { if (vivo) setError('No se pudieron leer las facturas.'); });
    return () => { vivo = false; };
  }, []);

  /** Pide algo a Obuma (gasta cupo): actualizar trae solo lo nuevo (≈2 llamadas); verificar usa 1 llamada para comparar el total. */
  const pedirAObuma = async (accion: 'actualizar' | 'verificar') => {
    setTrabajando(accion);
    try {
      const res = await fetch('/api/compras/facturas-recibidas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.error) { avisoError(j.error || 'Obuma no respondió. Intenta de nuevo.'); return; }
      if (accion === 'actualizar') {
        success(j.nuevas || j.cambiadas ? `Llegaron ${j.nuevas} documento${j.nuevas !== 1 ? 's' : ''} nuevo${j.nuevas !== 1 ? 's' : ''} (${j.llamadas} llamadas a Obuma)` : `Sin novedades en Obuma (${j.llamadas} llamadas)`);
        await leer(periodo);
      } else if (j.faltan == null) avisoError('Obuma no dijo cuántas facturas tiene.');
      else if (j.faltan === 0) success(`Están todas: Obuma tiene ${clp0(j.obuma)} y nosotros ${clp0(j.local)} (1 llamada)`);
      else avisoError(`Faltan ${clp0(j.faltan)}: Obuma tiene ${clp0(j.obuma)} y nosotros ${clp0(j.local)}. Pulsa «Actualizar» para traerlas.`);
    } finally { setTrabajando(null); }
  };

  const filas = datos?.filas ?? null;
  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (filas ?? []).filter(f => (!soloSinOc || (f.union.estado === 'NINGUNA' && f.efecto !== 'ANULADA')) && (!t || `${f.proveedor} ${f.rut} ${f.folio} ${f.union.ocs.join(' ')}`.toLowerCase().includes(t)));
  }, [filas, q, soloSinOc]);
  const totalMes = useMemo(() => (filas ?? []).reduce((s, f) => s + (f.tipo === '61' ? -f.total : f.total), 0), [filas]);
  const sinOc = (filas ?? []).filter(f => f.union.estado === 'NINGUNA' && f.efecto !== 'ANULADA').length;
  // Dos filtros: año (o todas) y, dentro del año, el mes. Ambos arman el período: «todas», «2026» o «2026-12».
  const elegir = (p: string) => { setPeriodo(p); leer(p); };
  const anio = periodo === 'todas' ? 'todas' : periodo.slice(0, 4);
  const opcionesAnio = useMemo(() => {
    const m = datos?.meses ?? [];
    const suma = (l: typeof m) => l.reduce((s, x) => s + x.n, 0);
    return [{ value: 'todas', label: 'Todos los años', count: suma(m) }, ...[...new Set(m.map(x => x.mes.slice(0, 4)))].map(a => ({ value: a, label: a, count: suma(m.filter(x => x.mes.startsWith(a))) }))];
  }, [datos]);
  const opcionesMes = useMemo(() => {
    const del = (datos?.meses ?? []).filter(x => x.mes.startsWith(anio));
    return [{ value: anio, label: 'Todo el año', count: del.reduce((s, x) => s + x.n, 0) }, ...del.map(x => ({ value: x.mes, label: nombreMes(`${x.mes}-01`), count: x.n }))];
  }, [datos, anio]);
  const e = datos?.espejo;

  return (
    <AppLayout breadcrumb={[{ label: 'Compras', href: '/compras' }, { label: 'Facturas recibidas' }]}>
      <div className="@container w-full px-4 py-4 @3xl:px-8 @3xl:py-6 max-w-[1500px] mx-auto space-y-4">
        <Encabezado
          titulo="Facturas recibidas"
          descripcion={filas && datos
            ? `${etiquetaPeriodo(datos.periodo)} · ${filas.length} documento${filas.length !== 1 ? 's' : ''} · ${clp(totalMes)} con IVA${sinOc ? ` · ${sinOc} sin OC` : ''}`
            : 'Facturas de proveedores, con su orden de compra.'}
          acciones={
            <div className="flex items-center gap-2">
              <Tooltip label="Compara con Obuma cuántas facturas tiene en total. Gasta 1 llamada."><span><Boton variante="fantasma" tamano="sm" icono={<Verificar size={16} stroke={1.75} />} disabled={trabajando !== null} onClick={() => pedirAObuma('verificar')}>{trabajando === 'verificar' ? 'Verificando…' : 'Verificar con Obuma'}</Boton></span></Tooltip>
              <Tooltip label="Trae solo lo nuevo desde Obuma. Gasta unas 2 llamadas."><span><Boton variante="secundario" tamano="sm" icono={<Refresh size={16} stroke={1.75} />} disabled={trabajando !== null} onClick={() => pedirAObuma('actualizar')}>{trabajando === 'actualizar' ? 'Actualizando…' : 'Actualizar'}</Boton></span></Tooltip>
            </div>
          }
        />

        {error && <Banner variante="error" accion={{ label: 'Reintentar', onClick: () => leer(periodo) }}>{error}</Banner>}

        <div className="flex flex-wrap items-center gap-2">
          <Select value={anio} onChange={a => elegir(a)} options={opcionesAnio} placeholder="Año" minWidth={180} />
          {anio !== 'todas' && <Select value={periodo} onChange={p => elegir(p)} options={opcionesMes} placeholder="Mes" minWidth={200} />}
          <div className="relative w-full @xl:w-80">
            <Search size={16} stroke={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={ev => setQ(ev.target.value)} aria-label="Buscar facturas" placeholder="Buscar proveedor, RUT, folio u OC…"
              className="h-9 w-full rounded-lg border border-linea bg-white pl-9 pr-3 text-sm placeholder:text-tinta-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:border-slate-700 dark:bg-slate-900" />
          </div>
          <Boton variante={soloSinOc ? 'primario' : 'secundario'} tamano="sm" onClick={() => setSoloSinOc(v => !v)}>{soloSinOc ? 'Mostrando solo sin OC' : 'Solo sin OC'}</Boton>
        </div>

        {!filas && !error ? (
          <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Esqueleto key={i} className="h-11 rounded-lg" />)}</div>
        ) : filas && filas.length === 0 ? (
          <Vacio icono={<FileInvoice size={28} stroke={1.5} />} titulo="No hay facturas en este período" texto="Elige otro mes, o pulsa «Actualizar» para traer lo nuevo de Obuma." />
        ) : filas && (
          <div className="overflow-x-auto rounded-xl border border-linea bg-white shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-[720px] table-fixed text-sm">
              <colgroup><col className="w-[118px]" /><col /><col className="w-[128px]" /><col className="w-[38%]" /><col className="w-[52px]" /></colgroup>
              <thead>
                <tr className="border-b border-linea text-left text-[11px] text-tinta-2 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-3 py-2.5 font-medium">Llegó</th>
                  <th className="px-3 py-2.5 font-medium">Proveedor y documento</th>
                  <th className="px-3 py-2.5 font-medium text-right">Total con IVA</th>
                  <th className="px-3 py-2.5 font-medium">Orden de compra</th>
                  <th className="px-3 py-2.5 font-medium"><span className="sr-only">XML</span></th>
                </tr>
              </thead>
              <tbody>
                {visibles.slice(0, limite).map(f => (
                  <tr key={f.id} className="border-b border-linea align-top last:border-0 dark:border-slate-800 [&>td]:py-2.5">
                    <td className="px-3 text-tinta dark:text-slate-100">
                      <div className="whitespace-nowrap">{fechaCorta((f.recepcion ?? f.fecha).slice(0, 10))}</div>
                      {f.recepcion && <div className="text-xs text-tinta-3">{f.recepcion.slice(11, 16)}</div>}
                      {f.recepcion && f.recepcion.slice(0, 10) !== f.fecha && <div className="text-xs text-tinta-3">emitida {fechaCorta(f.fecha)}</div>}
                    </td>
                    <td className="px-3">
                      <div className="truncate text-tinta dark:text-slate-100" title={f.proveedor}>{f.proveedor || '—'}</div>
                      <div className="text-xs text-tinta-2 dark:text-slate-400">{TIPO[f.tipo] ?? `Documento ${f.tipo}`} <span className="tabular-nums">N° {f.folio}</span> <span className="text-tinta-3">· {f.rut}</span></div>
                      {!f.registrada && <Tooltip label="Obuma la recibió pero nadie la ha ingresado como compra."><span className="text-xs text-[#d97706]">sin ingresar</span></Tooltip>}
                      {f.efecto && <div className="text-xs"><Estado color={f.efecto === 'ANULADA' ? '#dc2626' : f.efecto === 'REBAJADA' ? '#d97706' : '#64748b'}>{f.efecto === 'ANULADA' ? 'Anulada' : f.efecto === 'REBAJADA' ? 'Rebajada' : 'Texto corregido'} por nota de crédito {f.notas.map(n => n.folio).join(', ')}{f.efecto === 'REBAJADA' && ` (−${clp(f.notas.reduce((t, n) => t + n.total, 0))})`}</Estado></div>}
                    </td>
                    <td className="px-3 text-right tabular-nums">
                      <div className={`font-medium ${f.efecto === 'ANULADA' ? 'text-tinta-3 line-through' : 'text-tinta dark:text-slate-100'}`}>{f.tipo === '61' ? '−' : ''}{clp(f.total)}</div>
                      <div className="text-xs text-tinta-3">neto {clp(f.neto)}</div>
                    </td>
                    <td className="px-3">
                      <UnionOc f={f} onVerOc={setViendoOc} />
                      {f.tipo !== '61' && (
                        <button type="button" onClick={() => setAsignando(f)} className="-ml-1.5 mt-0.5 rounded-md px-1.5 py-0.5 text-xs font-medium text-marca hover:bg-marca-suave focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">
                          {f.union.estado === 'ASIGNADA' || f.union.estado === 'OBUMA' || f.union.estado === 'UNA' ? 'Cambiar' : 'Asignar'}
                        </button>
                      )}
                    </td>
                    <td className="px-2 text-right">
                      {f.xmlUrl
                        ? <Tooltip label="Ver la factura"><button type="button" onClick={() => setViendo(f)} aria-label={`Ver la factura ${f.folio}`} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-white/[0.06]"><FileText size={16} stroke={1.75} /></button></Tooltip>
                        : <Tooltip label="Obuma la registró desde el SII, sin el documento XML."><span className="text-xs text-tinta-3">sin XML</span></Tooltip>}
                    </td>
                  </tr>
                ))}
                {visibles.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-[13px] text-tinta-2">{q.trim() ? `Ninguna factura coincide con «${q}».` : 'Ninguna factura de este período está sin OC.'}</td></tr>}
                {visibles.length > limite && <tr><td colSpan={5} className="px-4 py-3 text-center"><Boton variante="secundario" tamano="sm" onClick={() => setLimite(l => l + LIMITE_FILAS)}>Mostrar más ({visibles.length - limite} restantes)</Boton></td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {viendo && <FacturaVisor negocioId={0} urlDatos={`/api/compras/facturas-recibidas/visor?id=${encodeURIComponent(viendo.id)}`} onCerrar={() => setViendo(null)} />}
        {asignando && <AsignarOcModal factura={asignando} onCerrar={() => setAsignando(null)} onCambio={() => leer(periodo)} onVerOc={setViendoOc} />}
        {viendoOc && <OcVisor folio={viendoOc} onCerrar={() => setViendoOc(null)} />}
        {e && (
          <p className="text-xs text-tinta-3">
            Copia de Obuma en Licitank: {clp0(e.filasLocal)}{e.totalObuma != null ? ` de ${clp0(e.totalObuma)}` : ''} documentos
            {e.totalObuma != null && e.filasLocal >= e.totalObuma ? ' · no falta ninguno' : e.totalObuma != null ? ` · faltan ${clp0(e.totalObuma - e.filasLocal)}` : ''}
            {e.ultimaSync && ` · se actualizó ${new Date(e.ultimaSync).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}.
            {' '}Leer o cambiar de mes no gasta llamadas a Obuma; se actualiza sola cada día.
            {e.ultimoError && <span className="text-urgente"> Último error: {e.ultimoError}</span>}
          </p>
        )}
      </div>
    </AppLayout>
  );
}
