'use client';

// Franja «Siguiente paso» del negocio (antes de postular): en qué paso va de los 6, qué falta y UN botón que lleva a hacerlo.
// La decisión vive en app/lib/negocio-siguiente-paso.ts.
import { useEffect, useState } from 'react';
import { IconArrowRight, IconCheck } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { PASOS_NEGOCIO, siguientePasoNegocio, type AvanceNegocio, type DestinoPaso } from '@/app/lib/negocio-siguiente-paso';

export function GuiaNegocio({ negocioId, etapa, viabilidadVista, refresco, puedeIr, onIr }: {
  negocioId: number; etapa: string; viabilidadVista: boolean;
  /** Cambia cuando hay que volver a contar (p. ej. al cambiar de sección). */
  refresco: string;
  puedeIr: (d: DestinoPaso) => boolean; onIr: (d: DestinoPaso) => void;
}) {
  const [avance, setAvance] = useState<AvanceNegocio | null>(null);
  useEffect(() => {
    if (etapa === 'ASIGNADO') return;
    let vivo = true;
    const contar = () => fetch(`/api/negocios/${negocioId}/avance`).then(r => (r.ok ? r.json() : null)).then(d => { if (vivo && d?.avance) setAvance(d.avance); }).catch(() => { /* sin conteo, la franja no se muestra */ });
    contar();
    window.addEventListener('focus', contar);   // al volver de la ventana del costeo
    return () => { vivo = false; window.removeEventListener('focus', contar); };
  }, [negocioId, etapa, refresco]);

  const paso = siguientePasoNegocio(etapa, viabilidadVista, avance);
  if (!paso) return null;
  return (
    <section aria-label="Siguiente paso" className="@container mb-4 rounded-xl border border-linea bg-white px-4 py-3.5 shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-[14rem] flex-1">
          <p className="text-xs text-tinta-2 dark:text-slate-400">Siguiente paso · {paso.n} de {PASOS_NEGOCIO.length}</p>
          <p className="mt-0.5 text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">{paso.titulo}</p>
          <p className="mt-0.5 text-[13px] text-tinta-2 dark:text-slate-400">{paso.detalle}</p>
        </div>
        {puedeIr(paso.destino)
          ? <Boton variante="primario" onClick={() => onIr(paso.destino)}>{paso.boton}<IconArrowRight size={16} stroke={1.75} /></Boton>
          : <p className="text-[13px] text-tinta-2 dark:text-slate-400">Lo hace otra persona de tu equipo: tu usuario no tiene ese permiso.</p>}
      </div>
      <ol className="mt-3 hidden gap-2 border-t border-linea pt-2.5 @xl:flex dark:border-slate-800">
        {PASOS_NEGOCIO.map((nombre, i) => {
          const hecho = i + 1 < paso.n, actual = i + 1 === paso.n;
          return (
            <li key={nombre} aria-current={actual ? 'step' : undefined}
              className={`flex flex-1 items-center gap-1.5 text-xs ${actual ? 'font-semibold text-marca' : hecho ? 'text-tinta-2 dark:text-slate-400' : 'text-slate-500'}`}>
              {hecho ? <IconCheck size={14} stroke={2} className="text-marca" /> : <span className="tabular-nums">{i + 1}</span>}{nombre}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
