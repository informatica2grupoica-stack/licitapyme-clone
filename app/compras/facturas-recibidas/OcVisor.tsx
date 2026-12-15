'use client';

// Ventana para ver una OC ya emitida en Obuma: cabecera, licitación, ítems y montos (neto, IVA y total). Solo lectura.
import { useEffect, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Banner } from '@/app/components/ui/Banner';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Esqueleto } from '@/app/components/ui/kit/Estructura';
import type { OcDetalle } from '@/app/lib/facturas-recibidas-mes';

const clp = (n: number | null) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (f: string | null) => f ? f.slice(0, 10).split('-').reverse().join('-') : '—';
const colorEstado = (e: string | null) => /anulad|cancel/i.test(e ?? '') ? '#dc2626' : /factur|recib|cerrad/i.test(e ?? '') ? '#16a34a' : '#64748b';

function Dato({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return <div className="min-w-0"><p className="text-[11px] text-tinta-2 dark:text-slate-400">{rotulo}</p><div className="text-[13px] text-tinta dark:text-slate-100">{children}</div></div>;
}

export function OcVisor({ folio, onCerrar }: { folio: string; onCerrar: () => void }) {
  const [oc, setOc] = useState<OcDetalle | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/compras/facturas-recibidas/oc?folio=${encodeURIComponent(folio)}`, { cache: 'no-store' })
      .then(async r => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => { if (!vivo) return; if (ok && j.oc) setOc(j.oc); else setError(j.error || 'No se pudo leer la OC.'); })
      .catch(() => { if (vivo) setError('No se pudo leer la OC.'); });
    return () => { vivo = false; };
  }, [folio]);

  return (
    <Modal open onClose={onCerrar} size="lg" title={`Orden de compra ${folio}`} subtitle={oc?.proveedor ?? 'Emitida en Obuma'}>
      {error ? <Banner variante="error">{error}</Banner>
        : !oc ? <div className="space-y-2"><Esqueleto className="h-16 rounded-lg" /><Esqueleto className="h-24 rounded-lg" /></div>
        : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              <Dato rotulo="Estado"><Estado color={colorEstado(oc.estado)}>{oc.estado ?? '—'}</Estado></Dato>
              <Dato rotulo="Emitida">{fecha(oc.fecha)}</Dato>
              <Dato rotulo="Entrega">{oc.entrega ?? '—'}</Dato>
              <Dato rotulo="Licitación">{oc.licitacion ? <><span className="font-mono">{oc.licitacion}</span>{oc.licitacionPorProyecto && <span className="ml-1 text-xs text-tinta-3">(por proyecto)</span>}</> : <span className="text-tinta-3">—</span>}</Dato>
              <Dato rotulo="Proyecto">{oc.proyecto ?? <span className="text-tinta-3">—</span>}</Dato>
              <Dato rotulo="Forma de pago">{oc.formaPago ?? '—'}</Dato>
              {oc.rut && <Dato rotulo="Proveedor">{oc.rut}</Dato>}
            </div>
            <div className="overflow-x-auto rounded-xl border border-linea dark:border-slate-800">
              <table className="w-full min-w-[480px] text-[13px]">
                <thead><tr className="border-b border-linea text-left text-[11px] text-tinta-2 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-3.5 py-2 font-medium">Producto</th><th className="px-3.5 py-2 text-right font-medium">Cant.</th><th className="px-3.5 py-2 text-right font-medium">Precio</th><th className="px-3.5 py-2 text-right font-medium">Subtotal</th>
                </tr></thead>
                <tbody>
                  {oc.items.map((i, k) => (
                    <tr key={k} className="border-b border-linea last:border-0 dark:border-slate-800">
                      <td className="px-3.5 py-2 text-tinta dark:text-slate-100">{i.producto || '—'}</td>
                      <td className="px-3.5 py-2 text-right tabular-nums">{i.cantidad ?? '—'}</td>
                      <td className="px-3.5 py-2 text-right tabular-nums">{clp(i.precio)}</td>
                      <td className="px-3.5 py-2 text-right font-medium tabular-nums">{clp(i.subtotal)}</td>
                    </tr>
                  ))}
                  {oc.items.length === 0 && <tr><td colSpan={4} className="px-3.5 py-5 text-center text-tinta-2">Obuma no devolvió los ítems de esta OC.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end">
              <dl className="min-w-[240px] text-[13px] tabular-nums">
                <div className="flex justify-between gap-8 py-0.5"><dt className="text-tinta-2 dark:text-slate-400">Neto</dt><dd>{clp(oc.neto)}</dd></div>
                <div className="flex justify-between gap-8 py-0.5"><dt className="text-tinta-2 dark:text-slate-400">IVA</dt><dd>{clp(oc.iva)}</dd></div>
                <div className="flex justify-between gap-8 border-t border-linea pt-1.5 text-[15px] font-semibold dark:border-slate-800"><dt>Total con IVA</dt><dd>{clp(oc.total)}</dd></div>
              </dl>
            </div>
            {oc.condiciones && <details className="text-xs text-tinta-2 dark:text-slate-400"><summary className="cursor-pointer text-[13px] font-medium text-tinta dark:text-slate-200">Condiciones de la OC</summary><p className="mt-2 whitespace-pre-line">{oc.condiciones}</p></details>}
          </div>
        )}
    </Modal>
  );
}
