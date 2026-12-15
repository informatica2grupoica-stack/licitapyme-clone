'use client';

// Avance del análisis de viabilidad: lo que el servidor está haciendo de verdad (documento que se lee, parte de
// las bases que se analiza). Sin tiempo estimado ni porcentaje: solo el tiempo que lleva.
import { motion } from 'framer-motion';
import { IconCheck, IconAlertTriangle } from '@tabler/icons-react';
import type { AvanceViabilidad, EstadoPaso } from '@/app/lib/viabilidad-avance-tipos';

const PASOS = [
  { fases: ['leyendo_documentos'], titulo: 'Leyendo los documentos' },
  { fases: ['analizando_ia'], titulo: 'Analizando las bases' },
  { fases: ['verificando'], titulo: 'Verificando el informe contra los documentos' },
  { fases: ['guardando'], titulo: 'Guardando el resultado' },
];

const PARTES: Record<string, string> = {
  decisiones: 'Presupuesto, adjudicación, plazos y multas',
  productos: 'Productos que se piden',
  admisibilidad_criterios: 'Requisitos para ofertar y criterios de evaluación',
  sintesis: 'Conclusión y estrategia',
};

// Hoja con un barrido que baja: «estoy en esto ahora».
function Hoja() {
  return (
    <span aria-hidden="true" className="relative block h-5 w-4 shrink-0 overflow-hidden rounded-[3px] border border-marca bg-white dark:bg-slate-900">
      <span className="absolute inset-x-[3px] top-[4px] h-px bg-slate-300" />
      <span className="absolute inset-x-[3px] top-[8px] h-px bg-slate-300" />
      <span className="absolute inset-x-[3px] top-[12px] h-px bg-slate-300" />
      <motion.span
        className="absolute inset-x-0 top-0 h-0.5 bg-marca motion-reduce:hidden"
        animate={{ y: [0, 17, 0] }}
        transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
      />
    </span>
  );
}

function Marca({ estado }: { estado: EstadoPaso }) {
  if (estado === 'en_curso') return <Hoja />;
  return (
    <span className="flex h-5 w-4 shrink-0 items-center justify-center">
      {estado === 'listo' && (
        <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="text-exito">
          <IconCheck size={16} stroke={2.25} />
        </motion.span>
      )}
      {estado === 'error' && <IconAlertTriangle size={15} stroke={1.75} className="text-alerta" />}
      {estado === 'pendiente' && <span className="h-1.5 w-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />}
    </span>
  );
}

function Fila({ estado, children }: { estado: EstadoPaso; children: React.ReactNode }) {
  return (
    <motion.li initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-2 text-xs">
      <Marca estado={estado} />
      <span className={`min-w-0 truncate ${estado === 'pendiente' ? 'text-tinta-3' : 'text-tinta-2 dark:text-slate-300'}`}>{children}</span>
    </motion.li>
  );
}

export function AvanceViabilidadIA({ fase, avance, elapsedMs }: { fase: string | null; avance: AvanceViabilidad | null; elapsedMs: number | null }) {
  const segs = elapsedMs != null ? Math.round(elapsedMs / 1000) : null;
  const actual = PASOS.findIndex(p => fase != null && p.fases.includes(fase));
  const docs = avance?.documentos ?? [];
  const terminados = docs.filter(d => d.estado === 'listo' || d.estado === 'error').length;
  // En listas largas solo se ven los documentos alrededor del que se está leyendo.
  const primero = docs.findIndex(d => d.estado === 'en_curso' || d.estado === 'pendiente');
  const desde = Math.max(0, Math.min((primero < 0 ? docs.length : primero) - 2, docs.length - 6));
  const visibles = docs.slice(desde, desde + 6);

  return (
    <div role="status" className="rounded-xl border border-linea bg-white px-4 py-3.5 shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[15px] font-semibold text-tinta dark:text-slate-50">
          {fase === 'en_cola' ? 'En fila: hay otros análisis corriendo' : 'Analizando la licitación'}
        </p>
        {segs != null && <p className="shrink-0 text-xs tabular-nums text-tinta-2">Lleva {Math.floor(segs / 60)}:{String(segs % 60).padStart(2, '0')}</p>}
      </div>
      <p className="mt-0.5 text-xs text-tinta-2">
        {fase === 'en_cola'
          ? 'Espera su turno: el tiempo cuenta desde que lo pediste y el análisis parte solo cuando se libere uno. Puedes seguir navegando.'
          : 'Puedes seguir navegando: la pantalla se actualiza sola cuando termine.'}
      </p>

      <ol className="mt-3 space-y-2">
        {PASOS.map((p, i) => {
          const estado: EstadoPaso = i < actual ? 'listo' : i === actual ? 'en_curso' : 'pendiente';
          return (
            <li key={p.titulo}>
              <div className="flex items-center gap-2 text-[13px]">
                <Marca estado={estado} />
                <span className={estado === 'en_curso' ? 'font-semibold text-tinta dark:text-slate-50' : estado === 'listo' ? 'text-tinta-2 dark:text-slate-300' : 'text-tinta-3'}>{p.titulo}</span>
                {i === 0 && docs.length > 0 && <span className="text-xs tabular-nums text-tinta-2">{terminados} de {docs.length}</span>}
              </div>
              {i === 0 && estado === 'en_curso' && visibles.length > 0 && (
                <ul className="ml-6 mt-1.5 space-y-1">
                  {visibles.map(d => <Fila key={d.nombre} estado={d.estado}>{d.nombre}</Fila>)}
                </ul>
              )}
              {i === 1 && estado === 'en_curso' && !!avance?.partes.length && (
                <ul className="ml-6 mt-1.5 space-y-1">
                  {avance.partes.map(x => <Fila key={x.nombre} estado={x.estado}>{PARTES[x.nombre] ?? x.nombre}</Fila>)}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
