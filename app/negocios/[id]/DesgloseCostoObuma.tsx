'use client';

// «Por qué el costo no es igual»: el cálculo está en compras-desglose-costo-core.ts. Solo lectura.
import type { DesgloseCosto } from '@/app/lib/compras-desglose-costo-core';

const fmt = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
const conSigno = (n: number) => `${n < 0 ? '−' : '+'} ${fmt(Math.abs(n))}`;
const MONTO = 'py-2 px-3 text-right align-top tabular-nums whitespace-nowrap';

export function DesgloseCostoObuma({ d }: { d: DesgloseCosto }) {
  const iguales = d.licitank === d.obuma && !d.conceptos.length && !d.sinExplicar.monto && !d.sinExplicar.detalle.length;
  const detalle = (lineas: string[]) => lineas.length > 0 && (
    <ul className="mt-0.5 space-y-0.5 text-[11px] text-tinta-3">{lineas.map((l, i) => <li key={i}>{l}</li>)}</ul>
  );
  const total = (rotulo: string, monto: number) => (
    <tr className="border-t border-linea/70 font-semibold text-tinta dark:border-slate-800 dark:text-slate-100">
      <td className="py-2 pr-3">{rotulo}</td><td className={MONTO}>{fmt(monto)}</td><td />
    </tr>
  );
  return (
    <div className="rounded-2xl border border-linea bg-white px-5 py-4 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800" data-testid="desglose-costo">
      <p className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100">
        {iguales ? 'El costo es igual en Obuma y Licitank' : 'Por qué el costo no es igual'}
        <span className="ml-2 text-[12px] font-normal text-tinta-3">sin IVA</span>
      </p>
      {d.incompleto && <p className="mt-1.5 text-[12.5px] font-medium text-alerta">Desglose incompleto. {d.incompleto}</p>}
      {d.alertas.map((a, i) => <p key={i} role="alert" className="mt-1.5 text-[12.5px] font-medium text-alerta">{a}</p>)}
      <div className="overflow-x-auto mt-2">
        <table className="w-full text-[12.5px] border-collapse">
          <thead>
            <tr className="text-left text-[11px] text-tinta-2 dark:text-slate-400">
              <th className="py-1.5 pr-3 font-medium">Concepto</th><th className="py-1.5 px-3 font-medium text-right">Monto</th><th className="py-1.5 pl-3 font-medium">Qué hacer</th>
            </tr>
          </thead>
          <tbody className="text-tinta-2 dark:text-slate-300">
            {total('Costo según los documentos de Obuma', d.obuma)}
            {d.conceptos.map(c => (
              <tr key={c.clave} className="border-t border-linea/70 dark:border-slate-800">
                <td className="py-2 pr-3 align-top">{c.texto}{detalle(c.detalle)}</td>
                <td className={`${MONTO} text-tinta dark:text-slate-200`}>{conSigno(c.monto)}</td>
                <td className="py-2 pl-3 align-top">{c.accion}</td>
              </tr>
            ))}
            {(d.sinExplicar.monto !== 0 || d.sinExplicar.detalle.length > 0) && (
              <tr className="border-t border-linea/70 dark:border-slate-800">
                <td className="py-2 pr-3 align-top font-semibold text-alerta">Sin explicar{detalle(d.sinExplicar.detalle)}</td>
                <td className={`${MONTO} font-semibold text-alerta`}>{conSigno(d.sinExplicar.monto)}</td>
                <td className="py-2 pl-3 align-top">Revisar a mano</td>
              </tr>
            )}
            {total('Costo en Licitank', d.licitank)}
          </tbody>
        </table>
      </div>
      {([
        [true, 'Facturas del proveedor que están en el proyecto pero sin enlazar a su orden (no son diferencia; enlázalas en Obuma):', 'sin-enlazar'],
        [false, 'Órdenes que se pagaron con documentos de otro emisor, por ejemplo un agente de pagos (no son diferencia):', 'pagadas-con-documentos'],
      ] as const).map(([mismo, titulo, clave]) => {
        const lista = d.emparejadas.filter(p => p.mismoProveedor === mismo);
        return lista.length > 0 && (
          <div key={clave} className="mt-2 text-[12px] text-tinta-2 dark:text-slate-400" data-testid={`oc-${clave}`}>
            <p className="font-medium">{titulo}</p>
            <ul className="mt-0.5 space-y-0.5 text-tinta-3">
              {lista.map(p => (
                <li key={p.oc}>OC {p.oc}{p.proveedor ? ` · ${p.proveedor}` : ''}: {fmt(p.monto)} = {p.documentos.length > 1 ? 'documentos' : 'documento'} {p.documentos.join(' + ')}{!mismo && p.emisor ? ` de ${p.emisor}` : ''}</li>
              ))}
            </ul>
          </div>
        );
      })}
      <p className="mt-2 text-[12px] text-tinta-3">La ficha del proyecto en Obuma puede mostrar otra cifra: suma además horas e insumos y se actualiza solo al abrirla allá.</p>
    </div>
  );
}
