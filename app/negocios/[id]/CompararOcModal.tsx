'use client';

// COMPARACIÓN DE UNA OC: resumen por etapa (neto, IVA y total), una fila por producto y los pagos.
// Lee /comparar-oc. Marca con color donde un precio unitario cambia de una etapa a la siguiente.
// Si Obuma dice FACTURADA y aquí no llegó la factura, sincroniza esa licitación con Obuma una vez al abrir
// (la copia local puede ir atrasada); el botón «Sincronizar con Obuma» lo hace a mano.
import { useCerrarConEsc } from '@/app/lib/use-cerrar-con-esc';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconX as X, IconExternalLink as Ext, IconAlertTriangle as Alerta, IconFileText as Doc, IconRefresh as Refrescar, IconLoader2 as Loader2 } from '@tabler/icons-react';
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

const BLOQUE = 'rounded-xl border border-linea bg-white shadow-tarjeta overflow-hidden dark:bg-slate-900 dark:border-slate-800';
const TITULO = 'px-4 pt-3.5 pb-1.5 text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50';
const TH = 'px-4 py-2 text-[11px] font-medium text-tinta-2 dark:text-slate-400';
const TD = 'px-4 py-2.5 align-top';
const NUM = `${TD} text-right tabular-nums whitespace-nowrap`;
const FILA = 'border-t border-linea dark:border-slate-800';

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

  return (
    <div className="fixed inset-0 z-[80] bg-slate-900/50 flex items-start justify-center overflow-y-auto p-3" role="dialog" aria-modal="true" onClick={onCerrar} data-testid="comparar-oc">
      <div className="@container bg-slate-50 rounded-xl shadow-flotante w-full max-w-[1100px] my-4 dark:bg-slate-950" onClick={e => e.stopPropagation()}>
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
            <Esqueleto className="h-52 rounded-xl" />
            <Esqueleto className="h-56 rounded-xl" />
          </div>
        )}
        {error && <div className="p-8 text-[13px] text-urgente">{error}</div>}

        {c && (
          <div className="p-5 space-y-4 text-[13px] text-tinta-2 dark:text-slate-300">
            {/* 1 · RESUMEN */}
            <section className={BLOQUE} data-testid="comparar-oc-resumen">
              <h3 className={TITULO}>Resumen</h3>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead><tr className="text-left"><th className={TH}>Etapa</th><th className={`${TH} text-right`}>Neto</th><th className={`${TH} text-right`}>IVA</th><th className={`${TH} text-right`}>Total con IVA</th><th className={`${TH} text-right`}>Contra la OC</th></tr></thead>
                  <tbody>
                    {resumen.map(r => (
                      <tr key={r.etapa} className={FILA}>
                        <td className={`${TD} font-medium text-tinta dark:text-slate-100`}>
                          {r.etapa}{r.nota && <span className="ml-2 text-xs font-normal text-alerta">{r.nota}</span>}
                          {r.etapa === 'Factura' && r.total == null && buscandoFactura && <span className="ml-2 text-xs font-normal text-tinta-2">buscando en Obuma…</span>}
                        </td>
                        <td className={NUM}>{fmt(r.neto)}</td>
                        <td className={NUM}>{fmt(r.iva)}</td>
                        <td className={`${NUM} font-semibold text-tinta dark:text-slate-100`}>{fmt(r.total)}</td>
                        <td className={NUM}>{r.etapa === 'Orden de compra' || r.total == null ? '' : r.nota ? 'no comparable' : contra(r.total - c.oc.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {c.avisos.length > 0 && !buscandoFactura && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 dark:bg-amber-950/30 dark:border-amber-900">
                <p className="text-[13px] font-semibold text-alerta flex items-center gap-1.5"><Alerta size={16} stroke={1.75} /> Para revisar</p>
                <ul className="mt-1 list-disc pl-5 text-amber-900 space-y-0.5 dark:text-amber-200">{c.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </div>
            )}

            {/* 2 · PRODUCTOS */}
            <section className={BLOQUE}>
              <h3 className={TITULO}>Productos <span className="text-xs font-normal text-tinta-2">montos netos</span></h3>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead><tr className="text-left"><th className={TH}>Producto</th><th className={`${TH} text-right`}>Cant.</th><th className={`${TH} text-right`}>Costeado</th><th className={`${TH} text-right`}>Cotización</th><th className={`${TH} text-right`}>Orden de compra</th><th className={`${TH} text-right`}>Factura</th></tr></thead>
                  <tbody>
                    {c.filas.map((f, i) => (
                      <tr key={i} className={FILA}>
                        <td className={`${TD} min-w-[220px] text-tinta dark:text-slate-200`}>
                          <span className="line-clamp-2" title={f.producto}>{f.producto}</span>
                          {f.sku && <span className="block text-xs text-tinta-2 tabular-nums">SKU {f.sku}</span>}
                          {!f.oc && <span className="block text-xs text-alerta">Está en la factura y no en la OC</span>}
                        </td>
                        <td className={NUM}>{f.oc?.cantidad ?? f.factura?.cantidad ?? '—'}</td>
                        <CeldaEtapa celda={f.costeo} cantidadOc={f.oc?.cantidad ?? null} />
                        <CeldaEtapa celda={f.cotizacion} antes={f.costeo} cantidadOc={f.oc?.cantidad ?? null} />
                        <CeldaEtapa celda={f.oc} antes={f.cotizacion} cantidadOc={f.oc?.cantidad ?? null} />
                        <CeldaEtapa celda={f.factura} antes={f.oc} cantidadOc={f.oc?.cantidad ?? null} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 3 · PAGOS */}
            {c.pago && (
              <section className={BLOQUE}>
                <h3 className={TITULO}>Pagos <span className="text-xs font-normal text-tinta-2">montos con IVA</span></h3>
                {c.pago.pagos.length === 0 ? <p className="px-4 pb-3.5">Sin pagos registrados. Se traen en «Pagos por OC» → «Buscar pagos».</p> : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse">
                      <thead><tr className="text-left"><th className={TH}>Tipo</th><th className={TH}>Fecha</th><th className={TH}>Comprobante</th><th className={`${TH} text-right`}>Monto</th></tr></thead>
                      <tbody>
                        {c.pago.pagos.map(p => (
                          <tr key={p.id} className={FILA}>
                            <td className={`${TD} font-medium text-tinta dark:text-slate-100 whitespace-nowrap`}>{TIPO_PAGO[p.tipo] ?? p.tipo}</td>
                            <td className={`${TD} whitespace-nowrap tabular-nums`}>{fecha(p.fecha)}</td>
                            <td className={TD}>
                              <div className="flex flex-wrap gap-x-3 gap-y-1">
                                {p.adjuntos.map((a, i) => a.url.startsWith('banco:')
                                  ? <span key={i} className="inline-flex items-center gap-1.5">{a.nombre} <DetallePagoBanco negocioId={negocioId} url={a.url} /></span>
                                  : <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-marca hover:text-marca-fuerte"><Ext size={14} stroke={1.75} /> {a.nombre || 'Comprobante'}</a>)}
                              </div>
                              {p.nota && <p className="mt-0.5 text-xs text-tinta-2">{p.nota}</p>}
                            </td>
                            <td className={`${NUM} font-semibold text-tinta dark:text-slate-100`}>{fmt(p.monto)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <dl className="border-t border-slate-300 px-4 py-3 ml-auto max-w-sm space-y-1 tabular-nums dark:border-slate-600">
                  {([
                    ['Anticipo', anticipo ? `${fmt(anticipo)}${c.oc.total ? ` (${Math.round(anticipo / c.oc.total * 100)} % de la OC)` : ''}` : 'Sin anticipo'],
                    ['Neto pagado', fmt(partirIva(c.pago.pagado, c.oc).neto)],
                    ['IVA pagado', fmt(partirIva(c.pago.pagado, c.oc).iva)],
                  ] as const).map(([r, v]) => <div key={r} className="flex justify-between gap-6"><dt>{r}</dt><dd>{v}</dd></div>)}
                  <div className="flex justify-between gap-6 text-[15px] font-semibold text-tinta dark:text-slate-50"><dt>Total pagado</dt><dd>{fmt(c.pago.pagado)}</dd></div>
                  <div className="flex justify-between gap-6"><dt>Falta pagar</dt><dd className={c.pago.falta > 0 || !c.pago.pagos.length ? 'text-alerta' : 'text-exito'}>{!c.pago.pagos.length ? fmt(c.pago.debido) : c.pago.falta > 0 ? fmt(c.pago.falta) : 'Nada, pagada completa'}</dd></div>
                  {totalFactura != null && c.pago.pagos.length > 0 && <div className="flex justify-between gap-6"><dt>Pagado contra la factura</dt><dd>{contra(c.pago.pagado - totalFactura)}</dd></div>}
                </dl>
              </section>
            )}

            {/* 4 · DOCUMENTOS */}
            <section className={BLOQUE}>
              <h3 className={TITULO}>Documentos</h3>
              <ul>
                {c.cotizaciones.map(q => (
                  <li key={q.id} className={`${FILA} px-4 py-2.5`}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-medium text-tinta dark:text-slate-100">Cotización #{q.id}</span>
                      <span>{q.proveedor} · {q.origen}{q.fecha ? ` · ${fecha(q.fecha)}` : ''}{q.plazo ? ` · plazo: ${q.plazo}` : ''}{q.flete ? ` · ${q.flete}` : ''}</span>
                      {q.archivoUrl ? (
                        <>
                          <button onClick={() => setVerArchivo(v => v === q.id ? null : q.id)} className="ml-auto inline-flex items-center gap-1 font-medium text-marca hover:text-marca-fuerte"><Doc size={14} stroke={1.75} /> {verArchivo === q.id ? 'Ocultar' : 'Ver aquí'}</button>
                          <a href={q.archivoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-marca hover:text-marca-fuerte"><Ext size={14} stroke={1.75} /> Abrir</a>
                        </>
                      ) : <span className="ml-auto text-tinta-2">sin documento</span>}
                    </div>
                    {q.archivoUrl && verArchivo === q.id && <iframe src={q.archivoUrl} title={`Cotización ${q.id}`} className="mt-2 w-full h-[460px] rounded-lg border border-linea bg-white" />}
                  </li>
                ))}
                <li className={`${FILA} px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1`}>
                  <span className="font-medium text-tinta dark:text-slate-100">OC {c.oc.folio}</span>
                  <a href={c.oc.urlObuma} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 font-medium text-marca hover:text-marca-fuerte"><Ext size={14} stroke={1.75} /> Abrir en Obuma</a>
                </li>
                {c.facturas.length === 0 && (
                  <li className={`${FILA} px-4 py-2.5 flex items-center gap-2`}>
                    {buscandoFactura ? <><Loader2 size={14} className="animate-spin text-tinta-3" /> Trayendo la factura desde Obuma…</> : 'Todavía no hay factura enlazada a esta OC.'}
                  </li>
                )}
                {c.facturas.map(f => (
                  <li key={f.dteId} className={`${FILA} px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1`}>
                    <span className="font-medium text-tinta dark:text-slate-100">Factura {f.folio}</span>
                    <span>{f.emisor} · {fecha(f.fecha)} · {fmt(f.total)}</span>
                    {f.estado !== 'OK' && <span className="text-alerta">No se suma: {f.motivo}</span>}
                    {f.estado === 'OK' && f.lineas.length === 0 && <span className="text-alerta">No se pudo leer el detalle</span>}
                    {f.xmlUrl && <a href={f.xmlUrl} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 font-medium text-marca hover:text-marca-fuerte"><Ext size={14} stroke={1.75} /> XML original</a>}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
