'use client';
// De dónde sale cada cantidad del costeo: la frase de las bases, por línea. La cita abre el documento y la resalta.
import { useState } from 'react';
import { IconChevronDown, IconEye } from '@tabler/icons-react';
import { VisorPagina } from '@/app/licitacion/[codigo]/sections/ViabilidadIAPanel';
import type { VisorOpts } from '@/app/licitacion/[codigo]/sections/viabilidad-ui-comun';
import type { CitaFila } from '@/app/lib/costeo-validacion';

export function CitasCantidad({ citas, urls }: { citas: CitaFila[]; urls: Record<string, string> }) {
  const [abierto, setAbierto] = useState(false);
  const [visor, setVisor] = useState<VisorOpts | null>(null);
  if (!citas.length) return null;
  const sinCita = citas.filter(c => !c.cita).length;

  return (
    <div className="mb-3 rounded-lg border border-linea bg-white text-xs dark:border-slate-800 dark:bg-slate-900">
      <button type="button" onClick={() => setAbierto(a => !a)} aria-expanded={abierto}
        className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left font-semibold text-tinta focus-visible:ring-2 focus-visible:ring-marca/60 dark:text-slate-100">
        <span>De dónde sale cada cantidad
          <span className="ml-2 font-normal text-tinta-2 dark:text-slate-400">
            {sinCita ? `${sinCita} de ${citas.length} sin cita: revísalas en las bases` : `${citas.length} con cita`}
          </span>
        </span>
        <IconChevronDown size={16} stroke={1.75} className={`shrink-0 text-slate-400 transition-transform ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && (
        <ul className="max-h-64 overflow-y-auto border-t border-linea dark:border-slate-800">
          {citas.map((c, i) => {
            const url = c.documento ? urls[c.documento] : undefined;
            return (
              <li key={i} className="flex items-start gap-3 border-b border-linea px-3 py-2 last:border-b-0 dark:border-slate-800">
                <span className="w-16 shrink-0 text-right font-semibold tabular-nums text-tinta dark:text-slate-100">{c.cantidad.toLocaleString('es-CL')}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-tinta dark:text-slate-100">{c.linea != null ? `Línea ${c.linea} · ` : ''}{c.nombre}</span>
                  {!c.cita ? <span className="block text-alerta">Sin cita: compárala a mano</span>
                    : url ? (
                      <button type="button" title={c.documento!}
                        onClick={() => setVisor({ url, pagina: null, q: c.cita!.replace(/ · /g, ' '), titulo: c.nombre })}
                        className="flex items-start gap-1.5 rounded text-left text-marca hover:underline focus-visible:ring-2 focus-visible:ring-marca/60">
                        <IconEye size={16} stroke={1.75} className="shrink-0" /><span className="break-words">«{c.cita}»</span>
                      </button>
                    ) : <span className="block break-words text-tinta-2 dark:text-slate-400" title={c.documento ?? undefined}>«{c.cita}»</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {visor && <VisorPagina estado={visor} onClose={() => setVisor(null)} />}
    </div>
  );
}
