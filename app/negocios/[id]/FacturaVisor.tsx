'use client';

// Visor de factura de compra: la dibuja Licitank con los datos del XML (emisor, receptor, líneas, totales).
// No es el PDF oficial del SII: es una vista para revisar rápido; el XML original se abre desde el mismo cuadro.
// Diseño: skill licitank-ui. La hoja se queda blanca también en modo oscuro (es un documento, y así se imprime).
import { useCerrarConEsc } from '@/app/lib/use-cerrar-con-esc';
import { useEffect, useState } from 'react';
import { IconX as X, IconPrinter as Printer, IconCode as Code } from '@tabler/icons-react';
import type { FacturaLeida } from '@/app/lib/factura-xml';
import { Esqueleto } from '@/app/components/ui/kit/Estructura';
import { Tooltip } from '@/app/components/ui/Tooltip';

const clp = (n: number | null) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (f: string | null) => f ? f.slice(0, 10).split('-').reverse().join('-') : '—';
const BOTON_ICONO = 'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-tinta-2 hover:bg-slate-100 hover:text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:text-slate-300 dark:hover:bg-white/[0.06]';

export function FacturaVisor({ negocioId, dteId, urlDatos, onCerrar }: { negocioId: number; dteId?: string; urlDatos?: string; onCerrar: () => void }) {
  const [f, setF] = useState<FacturaLeida | null>(null);
  const [xmlUrl, setXmlUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useCerrarConEsc(onCerrar);
  useEffect(() => {
    let vivo = true;
    fetch(urlDatos ?? `/api/compras/${negocioId}/factura?dte=${encodeURIComponent(dteId ?? '')}`)
      .then(async r => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => { if (!vivo) return; if (ok && j.factura) { setF(j.factura); setXmlUrl(j.xmlUrl); } else setError(j.error || 'No se pudo abrir la factura.'); })
      .catch(() => vivo && setError('No se pudo abrir la factura.'));
    return () => { vivo = false; };
  }, [negocioId, dteId, urlDatos]);

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/50 p-4 print:bg-white print:p-0" role="dialog" aria-modal="true" aria-label="Vista de factura" onClick={onCerrar} data-testid="factura-visor">
      <div className="my-6 w-full max-w-3xl rounded-xl border border-linea bg-white shadow-flotante print:my-0 print:border-0 print:shadow-none dark:border-slate-800 dark:bg-slate-900 print:dark:bg-white" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-linea px-4 py-2.5 print:hidden dark:border-slate-800">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">{f ? `${f.tipoNombre} N° ${f.folio}` : 'Factura'}</p>
            <p className="text-xs text-tinta-2 dark:text-slate-400">Vista armada por Licitank desde el XML; no es el documento oficial del SII.</p>
          </div>
          <div className="flex items-center gap-1">
            {f && <button type="button" onClick={() => window.print()} className={BOTON_ICONO}><Printer size={16} stroke={1.75} /> Imprimir</button>}
            {xmlUrl && <a href={xmlUrl} target="_blank" rel="noopener noreferrer" className={BOTON_ICONO}><Code size={16} stroke={1.75} /> XML original</a>}
            <Tooltip label="Cerrar"><button type="button" onClick={onCerrar} aria-label="Cerrar" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-white/[0.06]"><X size={18} stroke={1.75} /></button></Tooltip>
          </div>
        </div>
        {!f && !error && <div className="space-y-3 p-6"><Esqueleto className="h-16 rounded-lg" /><Esqueleto className="h-20 rounded-lg" /><Esqueleto className="h-32 rounded-lg" /></div>}
        {error && <div className="p-6 text-[13px] text-urgente">{error}</div>}
        {f && (
          <div className="m-4 rounded-lg bg-white p-6 text-slate-800 ring-1 ring-slate-200 print:m-0 print:p-0 print:ring-0">
            <div className="flex flex-wrap justify-between gap-5">
              <div className="min-w-0 flex-1">
                <p className="text-[18px] font-semibold leading-tight tracking-tight">{f.emisor.razonSocial}</p>
                {f.emisor.giro && <p className="mt-0.5 text-xs text-slate-500">{f.emisor.giro}</p>}
                {f.emisor.direccion && <p className="text-xs text-slate-500">{f.emisor.direccion}</p>}
              </div>
              {/* El recuadro rojo es el de toda factura chilena: se mantiene para que se reconozca como documento. */}
              <div className="min-w-[200px] rounded-md border-2 border-red-600 px-5 py-3 text-center text-red-700">
                <p className="text-xs font-semibold">R.U.T.: {f.emisor.rut}</p>
                <p className="text-[13px] font-semibold">{f.tipoNombre}</p>
                <p className="text-[13px] font-semibold tabular-nums">N° {f.folio}</p>
              </div>
            </div>
            <div className="mt-4 grid gap-x-6 gap-y-1 rounded-lg border border-slate-200 p-3 text-[13px] sm:grid-cols-2">
              <p><span className="text-slate-500">Señor(es):</span> <b className="font-semibold">{f.receptor.razonSocial}</b></p>
              <p><span className="text-slate-500">Fecha emisión:</span> <b className="font-semibold">{fecha(f.fechaEmision)}</b></p>
              <p><span className="text-slate-500">R.U.T.:</span> {f.receptor.rut}</p>
              <p><span className="text-slate-500">Vencimiento:</span> {fecha(f.fechaVenc)}</p>
              {f.receptor.direccion && <p className="sm:col-span-2"><span className="text-slate-500">Dirección:</span> {f.receptor.direccion}</p>}
              {f.receptor.giro && <p className="sm:col-span-2"><span className="text-slate-500">Giro:</span> {f.receptor.giro}</p>}
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead><tr className="border-b border-slate-200 text-left text-[11px] text-slate-500"><th className="w-8 px-2 py-2 font-medium">N°</th><th className="px-2 py-2 font-medium">Código</th><th className="px-2 py-2 font-medium">Descripción</th><th className="px-2 py-2 text-right font-medium">Cant.</th><th className="px-2 py-2 text-right font-medium">Precio</th><th className="px-2 py-2 text-right font-medium">Total</th></tr></thead>
                <tbody>{f.lineas.map(l => (
                  <tr key={l.n} className="border-b border-slate-100 align-top"><td className="px-2 py-2 text-slate-400">{l.n}</td><td className="px-2 py-2 text-slate-500">{l.codigo || ''}</td><td className="px-2 py-2">{l.descripcion}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{l.cantidad ?? '—'}</td><td className="px-2 py-2 text-right tabular-nums">{clp(l.precio)}</td><td className="px-2 py-2 text-right font-semibold tabular-nums">{clp(l.monto)}</td></tr>
                ))}</tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end">
              <table className="min-w-[260px] text-[13px]"><tbody>
                {f.totales.neto != null && <tr><td className="py-0.5 pr-6 text-slate-500">Monto neto</td><td className="text-right tabular-nums">{clp(f.totales.neto)}</td></tr>}
                {f.totales.exento != null && <tr><td className="py-0.5 pr-6 text-slate-500">Monto exento</td><td className="text-right tabular-nums">{clp(f.totales.exento)}</td></tr>}
                {f.totales.iva != null && <tr><td className="py-0.5 pr-6 text-slate-500">IVA {f.totales.tasaIva ?? 19}%</td><td className="text-right tabular-nums">{clp(f.totales.iva)}</td></tr>}
                <tr className="border-t border-slate-300"><td className="pr-6 pt-1.5 text-[15px] font-semibold">Total</td><td className="pt-1.5 text-right text-[15px] font-semibold tabular-nums">{clp(f.totales.total)}</td></tr>
              </tbody></table>
            </div>
            {f.referencias.length > 0 && <p className="mt-4 text-xs text-slate-500">Referencias: {f.referencias.map(r => `${r.tipoDoc === '801' ? 'Orden de compra' : `Doc. ${r.tipoDoc}`} ${r.folio}${r.fecha ? ` (${fecha(r.fecha)})` : ''}`).join(' · ')}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
