'use client';

// COMPARACIÓN DE UNA OC: el ciclo hacia el lado (costeo · cotización · OC · factura · pagos), una fila por producto y totales al pie.
// Lee /comparar-oc. Marca con color donde un precio unitario cambia de una etapa a la siguiente.
// Si Obuma dice FACTURADA y aquí no llegó la factura, sincroniza esa licitación con Obuma una vez al abrir
// (la copia local puede ir atrasada); el botón «Sincronizar con Obuma» lo hace a mano.
import { useCerrarConEsc } from '@/app/lib/use-cerrar-con-esc';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconX as X, IconExternalLink as Ext, IconAlertTriangle as Alerta, IconFileText as Doc, IconRefresh as Refrescar } from '@tabler/icons-react';
import type { ComparacionOc } from '@/app/lib/compras-comparar-oc';
import { totalEtapa, partirIva, type Celda } from '@/app/lib/compras-comparar-oc-core';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Esqueleto } from '@/app/components/ui/kit/Estructura';
import { useToast } from '@/app/components/ui/toast';
import { DetallePagoBanco } from './DetallePagoBanco';

const TIPO_PAGO: Record<string, string> = { ANTICIPO: 'Anticipo', PAGO_TOTAL: 'Pago total', SALDO: 'Saldo' };

const fmt = (n: number | null | undefined) => n == null ? '—'
  : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
const fecha = (f: string | null) => f ? f.slice(0, 10).split('-').reverse().join('-') : '—';
const contra = (dif: number) => dif === 0 ? 'igual' : `${fmt(Math.abs(dif))} ${dif > 0 ? 'más' : 'menos'}`;

/** Color del punto del estado de una OC de Obuma: facturada = verde, anulada = rojo, el resto gris. */
export function colorEstadoOc(estado: string | null) {
  if (/facturad/i.test(estado || '')) return '#15803d';
  if (/anulad/i.test(estado || '')) return '#dc2626';
  return '#94a3b8';
}
const estadoLegible = (e: string | null) => e ? e.charAt(0) + e.slice(1).toLowerCase() : '—';

const TD = 'px-3 py-2 align-top';
const NUM = `${TD} text-right tabular-nums whitespace-nowrap border-l border-linea dark:border-slate-800`;
const FILA = 'border-t border-linea dark:border-slate-800';
const ENLACE = 'inline-flex items-center gap-1 font-medium text-marca hover:text-marca-fuerte focus-visible:ring-2 ring-marca/60 rounded';

/** Subtotal y, debajo, el unitario. En rojo o verde si el unitario cambió respecto de la etapa anterior. */
function CeldaEtapa({ celda, antes, cantidadOc }: { celda: Celda | null; antes?: Celda | null; cantidadOc: number | null }) {
  if (!celda) return <td className={`${NUM} text-tinta-3`}>—</td>;
  const dif = celda.precio != null && antes?.precio != null && celda.cantidad === antes.cantidad ? Math.round(celda.precio - antes.precio) : 0;
  return (
    <td className={NUM}>
      <span className="font-semibold text-tinta dark:text-slate-100">{fmt(celda.monto)}</span>
      <span className={`block text-xs ${Math.abs(dif) >= 2 ? (dif > 0 ? 'text-urgente' : 'text-exito') : 'text-tinta-2 dark:text-slate-400'}`}>
        {celda.cantidad != null && celda.cantidad !== cantidadOc ? `${celda.cantidad} × ` : ''}{fmt(celda.precio)} c/u
      </span>
    </td>
  );
}

export function CompararOcModal({ negocioId, ocFolio, onCerrar, onSincronizado }: {
  negocioId: number; ocFolio: string; onCerrar: () => void;
  /** Avisa a la tabla de atrás que la copia de Obuma cambió, para que se vuelva a armar. */
  onSincronizado?: () => void;
}) {
  const [c, setC] = useState<ComparacionOc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verArchivo, setVerArchivo] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const [sincronizando, setSincronizando] = useState(false);
  const autoSincronizada = useRef(false);
  const toast = useToast();

  useCerrarConEsc(onCerrar);

  const sincronizar = useCallback(async (silencioso = false) => {
    setSincronizando(true);
    try {
      const r = await fetch(`/api/compras/${negocioId}/sincronizar-obuma${silencioso ? '?auto=1' : ''}`, { method: 'POST' }).then(x => x.json());
      if (r.error) throw new Error(r.error);
      if (r.resumen?.aviso) toast.error('Obuma no se sincronizó completo', r.resumen.aviso);
      else if (!silencioso) toast.success('Obuma sincronizado', 'Se volvieron a traer las OC y facturas de esta licitación.');
      setVersion(v => v + 1);
      onSincronizado?.();
    } catch (e) { toast.error('No se pudo sincronizar con Obuma', e instanceof Error ? e.message : String(e)); }
    finally { setSincronizando(false); }
  }, [negocioId, onSincronizado, toast]);
  const sincronizarRef = useRef(sincronizar);
  useEffect(() => { sincronizarRef.current = sincronizar; }, [sincronizar]);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/compras/${negocioId}/comparar-oc?oc=${encodeURIComponent(ocFolio)}`)
      .then(async r => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => {
        if (!vivo) return;
        if (!ok || !j.comparacion) { setError(j.error || 'No se pudo armar la comparación.'); return; }
        const comp = j.comparacion as ComparacionOc;
        setC(comp); setError(null);
        // Obuma dice FACTURADA pero la factura no llegó: se trae una vez sola, sin que nadie apriete nada.
        if (!autoSincronizada.current && /facturad/i.test(comp.oc.estado || '') && comp.facturas.length === 0) {
          autoSincronizada.current = true;
          sincronizarRef.current(true);
        }
      })
      .catch(() => vivo && setError('No se pudo armar la comparación.'));
    return () => { vivo = false; };
  }, [negocioId, ocFolio, version]);

  const buscandoFactura = sincronizando && !!c && c.facturas.length === 0;

  // Totales por etapa: neto, IVA y total. El IVA de costeo y cotización se calcula con la proporción de la OC.
  const resumen = (() => {
    if (!c) return [];
    const conIva = (neto: number | null) => neto == null ? { neto: null, iva: null, total: null }
      : (() => { const iva = c.oc.neto ? Math.round(neto * c.oc.iva / c.oc.neto) : 0; return { neto, iva, total: neto + iva }; })();
    const cos = totalEtapa(c.filas, 'costeo'), cot = totalEtapa(c.filas, 'cotizacion');
    const facts = c.facturas.filter(f => f.estado === 'OK');
    const fTotal = facts.reduce((s, f) => s + (f.total ?? 0), 0);
    const fIva = facts.reduce((s, f) => s + (f.iva ?? Math.round((f.total ?? 0) - (f.total ?? 0) / 1.19)), 0);
    const falta = (n: number) => n ? `sin ${n} producto${n > 1 ? 's' : ''}` : null;
    const filas = [
      { etapa: 'Costeado', ...conIva(cos.neto), nota: falta(cos.faltan) },
      { etapa: 'Cotización elegida', ...conIva(cot.neto), nota: falta(cot.faltan) },
      { etapa: 'Orden de compra', neto: c.oc.neto, iva: c.oc.iva, total: c.oc.total, nota: null },
      { etapa: 'Factura', ...(facts.length ? { neto: fTotal - fIva, iva: fIva, total: fTotal } : { neto: null, iva: null, total: null }), nota: null },
    ];
    if (c.pago) filas.push({ etapa: 'Pagado', ...(c.pago.pagos.length ? { ...partirIva(c.pago.pagado, c.oc), total: c.pago.pagado } : { neto: null, iva: null, total: null }), nota: null });
    return filas;
  })();
  const totalFactura = resumen.find(r => r.etapa === 'Factura')?.total ?? null;
  const anticipo = c?.pago?.pagos.filter(p => p.tipo === 'ANTICIPO').reduce((s, p) => s + p.monto, 0) ?? 0;
  const [costeado, cotizado, orden, factura, pagado] = resumen;
  const etapas = [costeado, cotizado, orden, factura].filter(Boolean);
  const contraOc = (r: (typeof resumen)[number]) => !c || r.total == null ? 'sin datos' : r.nota ? r.nota : `${contra(r.total - c.oc.total)} que la OC`.replace('igual que la OC', 'igual a la OC');

  // Los documentos van en la cabecera de su etapa.
  const documentos = (etapa: string) => {
    if (!c) return null;
    if (etapa === 'Cotización elegida') return c.cotizaciones.map(q => q.archivoUrl
      ? <button key={q.id} onClick={() => setVerArchivo(v => v === q.id ? null : q.id)} className={ENLACE} title={`${q.proveedor} · ${q.origen}${q.plazo ? ` · plazo: ${q.plazo}` : ''}`}><Doc size={14} stroke={1.75} /> #{q.id}</button>
      : <span key={q.id} title={`${q.proveedor} · ${q.origen} · sin documento`}>#{q.id}</span>);
    if (etapa === 'Orden de compra') return <a href={c.oc.urlObuma} target="_blank" rel="noopener noreferrer" className={ENLACE}><Ext size={14} stroke={1.75} /> Obuma</a>;
    if (etapa === 'Factura') {
      if (!c.facturas.length) return <span>{buscandoFactura ? 'buscando en Obuma…' : 'sin factura'}</span>;
      return c.facturas.map(f => (
        <span key={f.dteId} title={`${f.emisor} · ${fecha(f.fecha)} · ${fmt(f.total)}`} className={f.estado !== 'OK' ? 'text-alerta' : ''}>
          {f.xmlUrl ? <a href={f.xmlUrl} target="_blank" rel="noopener noreferrer" className={ENLACE}><Ext size={14} stroke={1.75} /> N° {f.folio}</a> : `N° ${f.folio}`}
          {f.estado !== 'OK' && ' no se suma'}{f.estado === 'OK' && f.lineas.length === 0 && ' sin detalle'}
        </span>
      ));
    }
    return null;
  };
  const cotizacionAbierta = c?.cotizaciones.find(q => q.id === verArchivo && q.archivoUrl);

  return (
    <div className="fixed inset-0 z-[80] bg-slate-900/50 flex items-start justify-center overflow-y-auto p-3" role="dialog" aria-modal="true" onClick={onCerrar} data-testid="comparar-oc">
      <div className="@container bg-slate-50 rounded-xl shadow-flotante w-full max-w-[1320px] my-4 dark:bg-slate-950" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-linea bg-white rounded-t-xl dark:bg-slate-900 dark:border-slate-800">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50 truncate">
              OC {ocFolio}{c?.oc.proveedor ? ` · ${c.oc.proveedor}` : ''}
            </p>
            {c && (
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-xs text-tinta-2 dark:text-slate-400">
                <Estado color={colorEstadoOc(c.oc.estado)}>{estadoLegible(c.oc.estado)}</Estado>
                <span>{fecha(c.oc.fecha)}</span>
                {c.oc.rut && <span>{c.oc.rut}</span>}
                <span className="font-mono">{c.oc.referencia}</span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <Boton tamano="sm" onClick={() => sincronizar()} disabled={sincronizando} data-testid="comparar-oc-sincronizar"
              icono={<Refrescar size={14} className={sincronizando ? 'animate-spin' : ''} />}>
              {sincronizando ? 'Sincronizando…' : 'Sincronizar con Obuma'}
            </Boton>
            <button onClick={onCerrar} aria-label="Cerrar" className="w-8 h-8 rounded-lg flex items-center justify-center text-tinta-3 hover:bg-slate-100 hover:text-tinta dark:hover:bg-slate-800"><X size={18} /></button>
          </div>
        </div>

        {!c && !error && (
          <div className="p-5 space-y-3" aria-label="Armando la comparación">
            <Esqueleto className="h-24 rounded-xl" />
            <Esqueleto className="h-56 rounded-xl" />
          </div>
        )}
        {error && <div className="p-8 text-[13px] text-urgente">{error}</div>}

        {c && (
          <div className="p-4 space-y-3 text-[13px] text-tinta-2 dark:text-slate-300">
            {c.avisos.length > 0 && !buscandoFactura && (
              <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-amber-900 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
                <Alerta size={16} stroke={1.75} className="mt-0.5 flex-shrink-0 text-alerta" />
                <ul>{c.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </div>
            )}

            {/* El ciclo hacia el lado: una columna por etapa, una fila por producto, totales al pie. */}
            <div className="rounded-xl border border-linea bg-white shadow-tarjeta overflow-x-auto dark:bg-slate-900 dark:border-slate-800">
              <table className="w-full min-w-[960px] border-collapse" data-testid="comparar-oc-resumen">
                <thead>
                  <tr>
                    <th className={`${TD} text-left align-bottom text-[11px] font-medium text-tinta-2`}>Producto</th>
                    {etapas.map((r, i) => (
                      <th key={r.etapa} className={`${NUM} w-[13%] font-normal`}>
                        <span className="block text-[11px] font-medium text-tinta-2 dark:text-slate-400">{i + 1} · {r.etapa}</span>
                        <span className="block text-xl font-semibold tracking-tight text-tinta dark:text-slate-50">{fmt(r.total)}</span>
                        <span className={`block text-xs ${r.nota ? 'text-alerta' : ''}`}>{r.etapa === 'Orden de compra' ? 'con IVA' : contraOc(r)}</span>
                        <span className="mt-0.5 flex flex-wrap justify-end gap-x-2 text-xs">{documentos(r.etapa)}</span>
                      </th>
                    ))}
                    {pagado && (
                      <th className={`${NUM} w-[19%] font-normal`}>
                        <span className="block text-[11px] font-medium text-tinta-2 dark:text-slate-400">5 · Pagado</span>
                        <span className="block text-xl font-semibold tracking-tight text-tinta dark:text-slate-50">{fmt(pagado.total)}</span>
                        <span className={`block text-xs ${c.pago!.falta > 0 || !c.pago!.pagos.length ? 'text-alerta' : 'text-exito'}`}>
                          {!c.pago!.pagos.length ? `falta ${fmt(c.pago!.debido)}` : c.pago!.falta > 0 ? `falta ${fmt(c.pago!.falta)}` : 'pagada completa'}
                        </span>
                        {totalFactura != null && c.pago!.pagos.length > 0 && <span className="block text-xs">{contra(c.pago!.pagado - totalFactura)} que la factura</span>}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {c.filas.map((f, i) => (
                    <tr key={i} className={FILA}>
                      <td className={`${TD} min-w-[200px] text-tinta dark:text-slate-200`}>
                        <span className="line-clamp-2 text-xs" title={f.producto}>{f.producto}</span>
                        <span className="block text-xs text-tinta-2 tabular-nums">{f.oc?.cantidad ?? f.factura?.cantidad ?? '—'} un.{f.sku ? ` · SKU ${f.sku}` : ''}</span>
                        {!f.oc && <span className="block text-xs text-alerta">En la factura y no en la OC</span>}
                      </td>
                      <CeldaEtapa celda={f.costeo} cantidadOc={f.oc?.cantidad ?? null} />
                      <CeldaEtapa celda={f.cotizacion} antes={f.costeo} cantidadOc={f.oc?.cantidad ?? null} />
                      <CeldaEtapa celda={f.oc} antes={f.cotizacion} cantidadOc={f.oc?.cantidad ?? null} />
                      <CeldaEtapa celda={f.factura} antes={f.oc} cantidadOc={f.oc?.cantidad ?? null} />
                      {pagado && i === 0 && (
                        <td rowSpan={c.filas.length} className={`${TD} border-l border-linea dark:border-slate-800`}>
                          {c.pago!.pagos.length === 0 && <p className="text-xs">Sin pagos. Se traen en «Pagos por OC» → «Buscar pagos».</p>}
                          <ul className="space-y-3">
                            {c.pago!.pagos.map(p => (
                              <li key={p.id}>
                                <p className="flex justify-between gap-2 tabular-nums">
                                  <span className="font-medium text-tinta dark:text-slate-100">{TIPO_PAGO[p.tipo] ?? p.tipo}</span>
                                  <span className="font-semibold text-tinta dark:text-slate-100">{fmt(p.monto)}</span>
                                </p>
                                <p className="flex flex-wrap items-center justify-between gap-x-2 text-xs" title={p.nota ?? undefined}>
                                  <span className="tabular-nums">{fecha(p.fecha)}</span>
                                  {p.adjuntos.map((a, k) => a.url.startsWith('banco:')
                                    ? <DetallePagoBanco key={k} negocioId={negocioId} url={a.url} />
                                    : a.url.startsWith('texto:') ? <span key={k} className="truncate">{a.nombre}</span>
                                    : <a key={k} href={a.url} target="_blank" rel="noopener noreferrer" className={ENLACE} title={a.nombre ?? undefined}><Ext size={14} stroke={1.75} /> Comprobante</a>)}
                                </p>
                              </li>
                            ))}
                          </ul>
                          {anticipo > 0 && c.oc.total > 0 && <p className="mt-3 text-xs">Anticipo: {Math.round(anticipo / c.oc.total * 100)} % de la OC</p>}
                          {c.pago!.pagos.length > 0 && anticipo === 0 && <p className="mt-3 text-xs">Sin anticipo</p>}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-300 dark:border-slate-600">
                  {([['Neto', 'neto'], ['IVA', 'iva'], ['Total', 'total']] as const).map(([rotulo, k]) => (
                    <tr key={k} className={k === 'total' ? 'font-semibold text-tinta dark:text-slate-50' : ''}>
                      <td className="px-3 py-1 text-right">{rotulo}</td>
                      {resumen.map(r => <td key={r.etapa} className={`${NUM} !py-1`}>{fmt(r[k])}</td>)}
                    </tr>
                  ))}
                </tfoot>
              </table>
            </div>

            {cotizacionAbierta && <iframe src={cotizacionAbierta.archivoUrl!} title={`Cotización ${cotizacionAbierta.id}`} className="w-full h-[460px] rounded-lg border border-linea bg-white" />}
          </div>
        )}
      </div>
    </div>
  );
}
