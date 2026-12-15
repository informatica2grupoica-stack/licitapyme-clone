'use client';

// /compras/facturas-recibidas — facturas de proveedores que llegaron este mes, leídas de Obuma (comprasDte) y unidas con la OC
// del mismo proveedor y monto. Solo lectura. Las más nuevas primero. El XML de cada una se abre desde acá.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { Banner } from '@/app/components/ui/Banner';
import { Tooltip } from '@/app/components/ui/Tooltip';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Encabezado, Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Boton } from '@/app/components/ui/kit/Boton';
import { IconFileInvoice as FileInvoice, IconRefresh as Refresh, IconCode as Code, IconSearch as Search } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { useToast } from '@/app/components/ui/toast';
import type { FacturaDelMes, OcCandidata } from '@/app/lib/facturas-recibidas-mes';

const clp = (n: number | null) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const TIPO: Record<string, string> = { '33': 'Factura', '34': 'Factura exenta', '56': 'Nota de débito', '61': 'Nota de crédito' };
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function fechaCorta(f: string) {
  const [a, m, d] = f.split('-').map(Number);
  if (!a || !m || !d) return f;
  return `${DIAS[new Date(a, m - 1, d).getDay()]} ${d} ${MESES[m - 1]}`;
}
const nombreMes = (desde: string) => { const [a, m] = desde.split('-').map(Number); return `${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][m - 1]} de ${a}`; };

function UnionOc({ f }: { f: FacturaDelMes }) {
  const u = f.union;
  if (u.estado === 'ASIGNADA') return <Estado color="#16a34a">OC {u.ocs[0]} · asignada</Estado>;
  if (u.estado === 'NOTA_CREDITO') return <Estado color="#64748b">Nota de crédito: revisa a qué factura afecta</Estado>;
  if (u.estado === 'UNA') return <Estado color="#16a34a">OC {u.ocs[0]}</Estado>;
  if (u.estado === 'VARIAS') return <Tooltip label="Hay más de una OC de este proveedor con el mismo monto: elige a mano la que corresponde."><span><Estado color="#d97706">Puede ser la OC {u.ocs.join(' o ')}</Estado></span></Tooltip>;
  return <Estado color="#64748b">Sin OC del mismo proveedor y monto</Estado>;
}

/** Ventana para elegir a qué OC del proveedor pertenece la factura (o quitar lo asignado). */
function AsignarOcModal({ factura, onCerrar, onCambio }: { factura: FacturaDelMes; onCerrar: () => void; onCambio: () => void }) {
  const { success, error } = useToast();
  const [ocs, setOcs] = useState<OcCandidata[] | null>(null);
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
                  <p className="text-sm font-medium text-tinta dark:text-slate-100">OC {o.folio}{o.folio === actual && <span className="ml-2 text-xs font-normal text-[#16a34a]">asignada ahora</span>}</p>
                  <p className="text-xs text-tinta-2 dark:text-slate-400">{o.fecha ? fechaCorta(o.fecha) : 'sin fecha'} · {clp(o.total)}{parecida && <span className="ml-1.5 text-[#16a34a]">mismo monto</span>}{o.estado && <span className="ml-1.5 text-tinta-3">{o.estado}</span>}</p>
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
  const [filas, setFilas] = useState<FacturaDelMes[] | null>(null);
  const [desde, setDesde] = useState('');
  const [leidoEn, setLeidoEn] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [q, setQ] = useState('');
  const [asignando, setAsignando] = useState<FacturaDelMes | null>(null);

  const leer = useCallback(async (actualizar: boolean) => {
    try {
      const res = await fetch(`/api/compras/facturas-recibidas${actualizar ? '?actualizar=1' : ''}`, { cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'No se pudieron leer las facturas.');
      setFilas(j.filas); setDesde(j.desde); setLeidoEn(j.leidoEn); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudieron leer las facturas.'); }
  }, []);
  const cargar = useCallback(async (actualizar = false) => {
    setCargando(true); setError(null);
    await leer(actualizar);
    setCargando(false);
  }, [leer]);
  // Primera lectura: el estado solo cambia cuando llega la respuesta.
  useEffect(() => {
    let vivo = true;
    fetch('/api/compras/facturas-recibidas', { cache: 'no-store' })
      .then(async res => ({ ok: res.ok, j: await res.json().catch(() => ({})) }))
      .then(({ ok, j }) => {
        if (!vivo) return;
        if (ok) { setFilas(j.filas); setDesde(j.desde); setLeidoEn(j.leidoEn); } else setError(j.error || 'No se pudieron leer las facturas.');
      })
      .catch(() => { if (vivo) setError('No se pudieron leer las facturas.'); });
    return () => { vivo = false; };
  }, []);

  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (filas ?? []).filter(f => !t || `${f.proveedor} ${f.rut} ${f.folio} ${f.union.ocs.join(' ')}`.toLowerCase().includes(t));
  }, [filas, q]);
  const totalMes = useMemo(() => (filas ?? []).reduce((s, f) => s + (f.tipo === '61' ? -f.total : f.total), 0), [filas]);
  const sinOc = (filas ?? []).filter(f => f.union.estado === 'NINGUNA').length;

  return (
    <AppLayout breadcrumb={[{ label: 'Compras', href: '/compras' }, { label: 'Facturas recibidas' }]}>
      <div className="@container w-full px-4 py-4 @3xl:px-8 @3xl:py-6 max-w-[1500px] mx-auto space-y-4">
        <Encabezado
          titulo="Facturas recibidas"
          descripcion={filas
            ? `${desde ? nombreMes(desde) : 'Este mes'} · ${filas.length} documento${filas.length !== 1 ? 's' : ''} · ${clp(totalMes)} con IVA${sinOc ? ` · ${sinOc} sin OC` : ''}`
            : 'Facturas de proveedores que llegaron este mes, con su orden de compra.'}
          acciones={<Boton variante="secundario" tamano="sm" icono={<Refresh size={16} stroke={1.75} />} disabled={cargando} onClick={() => cargar(true)}>{cargando ? 'Leyendo…' : 'Actualizar'}</Boton>}
        />

        {error && <Banner variante="error" accion={{ label: 'Reintentar', onClick: () => cargar() }}>{error}</Banner>}

        <div className="relative w-full @xl:w-80">
          <Search size={16} stroke={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar facturas" placeholder="Buscar proveedor, RUT, folio u OC…"
            className="h-9 w-full rounded-lg border border-linea bg-white pl-9 pr-3 text-sm placeholder:text-tinta-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:border-slate-700 dark:bg-slate-900" />
        </div>

        {!filas && !error ? (
          <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Esqueleto key={i} className="h-11 rounded-lg" />)}</div>
        ) : filas && filas.length === 0 ? (
          <Vacio icono={<FileInvoice size={28} stroke={1.5} />} titulo="Todavía no llegan facturas este mes" texto="Cuando un proveedor facture, aparece acá con su orden de compra." />
        ) : filas && (
          <div className="overflow-x-auto rounded-xl border border-linea bg-white shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b border-linea text-left text-[11px] text-tinta-2 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Llegó</th>
                  <th className="px-4 py-2.5 font-medium">Proveedor</th>
                  <th className="px-4 py-2.5 font-medium">Documento</th>
                  <th className="px-4 py-2.5 text-right font-medium">Neto</th>
                  <th className="px-4 py-2.5 text-right font-medium">Total con IVA</th>
                  <th className="px-4 py-2.5 font-medium">Orden de compra</th>
                  <th className="px-4 py-2.5 font-medium"><span className="sr-only">XML</span></th>
                </tr>
              </thead>
              <tbody>
                {visibles.map(f => (
                  <tr key={f.id} className="h-11 border-b border-linea last:border-0 dark:border-slate-800">
                    <td className="whitespace-nowrap px-4 text-tinta dark:text-slate-100">{fechaCorta(f.fecha)}{f.recepcion && <span className="ml-1.5 text-xs text-tinta-3">{f.recepcion.slice(11, 16)}</span>}</td>
                    <td className="max-w-[320px] px-4"><div className="truncate text-tinta dark:text-slate-100">{f.proveedor || '—'}</div><div className="text-xs text-tinta-3">{f.rut}</div></td>
                    <td className="whitespace-nowrap px-4 text-tinta dark:text-slate-100">{TIPO[f.tipo] ?? `Documento ${f.tipo}`} <span className="tabular-nums">N° {f.folio}</span>{!f.registrada && <Tooltip label="Obuma la recibió pero nadie la ha ingresado como compra."><span className="ml-1.5 text-xs text-[#d97706]">sin ingresar</span></Tooltip>}</td>
                    <td className="px-4 text-right tabular-nums text-tinta-2 dark:text-slate-300">{clp(f.neto)}</td>
                    <td className="px-4 text-right font-medium tabular-nums text-tinta dark:text-slate-100">{f.tipo === '61' ? '−' : ''}{clp(f.total)}</td>
                    <td className="px-4">
                      <div className="flex items-center gap-2.5">
                        <UnionOc f={f} />
                        {f.tipo !== '61' && (
                          <button type="button" onClick={() => setAsignando(f)} className="rounded-md px-1.5 py-0.5 text-xs font-medium text-marca hover:bg-marca-suave focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">
                            {f.union.estado === 'ASIGNADA' || f.union.estado === 'UNA' ? 'Cambiar' : 'Asignar'}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-4 text-right">
                      {f.xmlUrl
                        ? <Tooltip label="Abrir el XML de la factura"><a href={f.xmlUrl} target="_blank" rel="noopener noreferrer" aria-label={`Abrir XML de la factura ${f.folio}`} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-white/[0.06]"><Code size={16} stroke={1.75} /></a></Tooltip>
                        : <Tooltip label="Obuma la registró desde el SII, sin el documento XML."><span className="text-xs text-tinta-3">sin XML</span></Tooltip>}
                    </td>
                  </tr>
                ))}
                {visibles.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-[13px] text-tinta-2">Ninguna factura coincide con «{q}».</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {asignando && <AsignarOcModal factura={asignando} onCerrar={() => setAsignando(null)} onCambio={() => cargar(false)} />}
        {leidoEn && <p className="text-xs text-tinta-3">Leído de Obuma a las {new Date(leidoEn).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}. Se guarda 3 minutos; «Actualizar» vuelve a preguntar.</p>}
      </div>
    </AppLayout>
  );
}
