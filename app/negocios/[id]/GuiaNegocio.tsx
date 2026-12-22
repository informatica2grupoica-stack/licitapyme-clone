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
          <p className="text-xs font-semibold text-marca dark:text-teal-300">Vamos en el paso {paso.n} de {PASOS_NEGOCIO.length}: {PASOS_NEGOCIO[paso.n - 1]}</p>
          <p className="mt-0.5 text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">{paso.titulo}</p>
          <p className="mt-0.5 text-[13px] text-tinta-2 dark:text-slate-400">{paso.detalle}</p>
        </div>
        {puedeIr(paso.destino)
          ? <Boton variante="primario" onClick={() => onIr(paso.destino)}>{paso.boton}<IconArrowRight size={16} stroke={1.75} /></Boton>
          : <p className="text-[13px] text-tinta-2 dark:text-slate-400">Lo hace otra persona de tu equipo: tu usuario no tiene ese permiso.</p>}
      </div>
      <ol className="mt-3 hidden gap-2 border-t border-linea pt-3 @xl:flex dark:border-slate-800">
        {PASOS_NEGOCIO.map((nombre, i) => {
          const hecho = i + 1 < paso.n, actual = i + 1 === paso.n;
          return (
            <li key={nombre} aria-current={actual ? 'step' : undefined}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-2 py-2 text-[13px] ${actual ? 'bg-marca font-semibold text-white' : hecho ? 'bg-marca-suave font-medium text-marca dark:bg-teal-950/40 dark:text-teal-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>
              {hecho ? <IconCheck size={16} stroke={2.5} /> : <span className="tabular-nums">{i + 1}</span>}{nombre}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
