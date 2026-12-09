'use client';

// "Mis reportes de error": los reportes que el usuario hizo con el botón rojo flotante
// (components/ReportarErrorBoton) y en qué quedó cada uno — sobre todo CÓMO se solucionó, que el
// admin escribe en /admin/errores. Visible para todo perfil, incluido externo (proxy.ts).
// Diseño: lista a la izquierda y detalle a la derecha; en el detalle, la captura a un lado y lo que se
// escribió + la solución al otro. Todo por ancho del panel (@container), sin ancho máximo fijo.
import { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { IconBug as Bug, IconExternalLink as ExternalLink, IconCircleCheck as CheckCircle } from '@tabler/icons-react';
import { suscribirRealtime } from '@/app/lib/use-realtime';
import { AdjuntosReporte, type AdjuntoReporte } from '@/app/components/AdjuntosReporte';
import { Encabezado, Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Estado as EstadoPunto } from '@/app/components/ui/kit/Tarjeta';

type Estado = 'abierto' | 'en_revision' | 'resuelto' | 'descartado';
interface Reporte {
  id: number;
  url: string;
  titulo: string;
  que_paso: string;
  que_esperaba: string;
  pasos: string | null;
  gravedad: string;
  imagen_url: string | null;
  estado: Estado;
  solucion: string | null;
  solucion_privada?: number | boolean;
  adjuntos: AdjuntoReporte[];
  resuelto_por_nombre: string | null;
  resuelto_at: string | null;
  created_at: string;
}

// El color va en el punto; el texto siempre dice el estado.
const ESTADO: Record<Estado, { label: string; color: string }> = {
  abierto:     { label: 'Recibido',    color: '#dc2626' },
  en_revision: { label: 'En revisión', color: '#d97706' },
  resuelto:    { label: 'Resuelto',    color: '#16a34a' },
  descartado:  { label: 'Descartado',  color: '#64748b' },
};
const fecha = (s: string | null) => s ? new Date(s).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : '';
const rutaDe = (u: string) => { try { return new URL(u, 'http://x').pathname; } catch { return u; } };
type Filtro = 'todos' | 'pendientes' | 'resuelto' | 'descartado';
const PERIODOS = [{ k: 'todo', t: 'Todo el tiempo', dias: 0 }, { k: '30', t: 'Últimos 30 días', dias: 30 }, { k: '90', t: 'Últimos 90 días', dias: 90 }];
const CAMPO = 'h-9 rounded-lg border border-linea bg-white px-3 text-sm text-tinta placeholder:text-tinta-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-100';
const SUPERFICIE = 'rounded-xl border border-linea bg-white shadow-tarjeta dark:bg-slate-900 dark:border-slate-800';
const ROTULO = 'mb-1 text-xs font-medium text-tinta-2 dark:text-slate-400';
const TEXTO = 'whitespace-pre-wrap break-words text-[13px] text-tinta dark:text-slate-200';

export default function MisReportesPage() {
  const [reportes, setReportes] = useState<Reporte[]>([]);
  const [cargando, setCargando] = useState(true);
  const [abierto, setAbierto] = useState<number | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [busqueda, setBusqueda] = useState('');
  const [periodo, setPeriodo] = useState('todo');

  // Los contadores de las pestañas respetan la búsqueda y el período; la pestaña elige el estado.
  const base = reportes.filter(r => {
    const dias = PERIODOS.find(x => x.k === periodo)?.dias || 0;
    const q = busqueda.trim().toLowerCase();
    return (!dias || new Date(r.created_at).getTime() >= Date.now() - dias * 86_400_000)
      && (!q || `#${r.id} ${r.titulo} ${r.url} ${r.que_paso}`.toLowerCase().includes(q));
  });
  const enFiltro = (r: Reporte, f: Filtro) => f === 'todos' ? true : f === 'pendientes' ? r.estado === 'abierto' || r.estado === 'en_revision' : r.estado === f;
  const visibles = base.filter(r => enFiltro(r, filtro));
  const cuenta = (f: Filtro) => base.filter(r => enFiltro(r, f)).length;
  const sel = visibles.find(r => r.id === abierto) || visibles[0] || null;
  const hayFiltros = !!busqueda || periodo !== 'todo' || filtro !== 'todos';
  const limpiar = () => { setBusqueda(''); setPeriodo('todo'); setFiltro('todos'); };

  const cargar = useCallback(async () => {
    try {
      const d = await fetch('/api/reportes-error').then(r => r.json());
      if (d.success) setReportes(d.reportes || []);
    } catch { /* silencioso */ } finally { setCargando(false); }
  }, []);

  useEffect(() => {
    cargar();
    return suscribirRealtime(ev => {
      if (ev.tipo === 'cambio' || (ev.tipo === 'notificacion' && (ev.datos as { tipo?: string })?.tipo?.startsWith('REPORTE_ERROR_'))) cargar();
    });
  }, [cargar]);

  return (
    <AppLayout breadcrumb={[{ label: 'Mis reportes de error' }]}>
      <div className="@container p-4 sm:p-6 lg:p-8">
        <Encabezado
          titulo="Mis reportes de error"
          descripcion="Los errores que reportaste con el botón rojo de abajo a la derecha, y cómo se solucionó cada uno."
        />

        {cargando ? (
          <div className="grid gap-4 @4xl:grid-cols-[minmax(16rem,22rem)_1fr]">
            <div className="space-y-2">{[1, 2, 3].map(i => <Esqueleto key={i} className="h-[72px] rounded-xl" />)}</div>
            <Esqueleto className="hidden h-80 rounded-xl @4xl:block" />
          </div>
        ) : reportes.length === 0 ? (
          <Vacio icono={<Bug size={28} stroke={1.75} />} titulo="Aún no has reportado errores"
            texto="Si encuentras uno, aprieta el botón rojo de abajo a la derecha." />
        ) : (
          <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Pestanas id="mis-reportes-filtro" valor={filtro} onCambio={f => setFiltro(f)}
              opciones={[
                { valor: 'todos', etiqueta: 'Todos', contador: cuenta('todos') },
                { valor: 'pendientes', etiqueta: 'Pendientes', contador: cuenta('pendientes') },
                { valor: 'resuelto', etiqueta: 'Ya solucionados', contador: cuenta('resuelto') },
                { valor: 'descartado', etiqueta: 'Descartados', contador: cuenta('descartado') },
              ]} />
            <input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar por título, página o N.º" aria-label="Buscar reportes" className={`${CAMPO} w-full sm:w-64`} />
            <select aria-label="Período" value={periodo} onChange={e => setPeriodo(e.target.value)} className={CAMPO}>
              {PERIODOS.map(x => <option key={x.k} value={x.k}>{x.t}</option>)}
            </select>
            {hayFiltros && <button onClick={limpiar} className="text-sm font-medium text-marca hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">Quitar filtros</button>}
          </div>
          {visibles.length === 0 ? (
            <Vacio icono={<Bug size={28} stroke={1.75} />} titulo="No hay reportes en esta vista" texto="Cambia la pestaña o quita los filtros para ver los demás." />
          ) : (
          <div className="grid gap-4 @4xl:min-h-[calc(100vh-12rem)] @4xl:grid-cols-[minmax(16rem,22rem)_1fr]">
            {/* Lista: en pantallas anchas queda fija a la izquierda y con su propio scroll. */}
            <section aria-label="Mis reportes" className={`${SUPERFICIE} divide-y divide-linea overflow-hidden dark:divide-slate-800 @4xl:overflow-y-auto`}>
              {visibles.map(r => (
                <button key={r.id} onClick={() => setAbierto(r.id)} aria-current={sel?.id === r.id}
                  className={`w-full px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-marca/60 ${sel?.id === r.id ? 'bg-marca-suave dark:bg-teal-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}>
                  <p className="mb-1 flex items-center justify-between gap-2 text-xs text-tinta-2 dark:text-slate-400">
                    <span className="font-medium text-tinta dark:text-slate-200"><EstadoPunto color={ESTADO[r.estado].color}>{ESTADO[r.estado].label}</EstadoPunto></span>
                    <span className="tabular-nums">#{r.id} · {fecha(r.created_at)}</span>
                  </p>
                  <p className="line-clamp-2 text-[14px] font-semibold text-tinta dark:text-slate-100">{r.titulo}</p>
                  <p className="mt-0.5 truncate text-xs text-tinta-2 dark:text-slate-400">{rutaDe(r.url)}</p>
                </button>
              ))}
            </section>

            {sel && <Detalle key={sel.id} r={sel} />}
          </div>
          )}
          </>
        )}
      </div>
    </AppLayout>
  );
}

function Detalle({ r }: { r: Reporte }) {
  const cerrado = r.estado === 'resuelto' || r.estado === 'descartado';
  const tituloSolucion = r.estado === 'resuelto' ? 'Cómo se solucionó' : r.estado === 'descartado' ? 'Por qué se descartó' : 'Nota del administrador';
  const hayRespuesta = !!r.solucion || r.adjuntos.length > 0;

  const textos = (
    <div className="space-y-4">
      <div><p className={ROTULO}>Qué pasó</p><p className={TEXTO}>{r.que_paso}</p></div>
      <div><p className={ROTULO}>Qué esperabas</p><p className={TEXTO}>{r.que_esperaba}</p></div>
      {r.pasos && <div><p className={ROTULO}>Qué estabas haciendo</p><p className={TEXTO}>{r.pasos}</p></div>}

      {/* La respuesta del admin: separada con una línea, sin caja dentro de la caja. */}
      {hayRespuesta && (
        <div className="border-t border-linea pt-4 dark:border-slate-800">
          <p className={`${ROTULO} flex items-center gap-1.5`}>
            {r.estado === 'resuelto' && <CheckCircle size={16} stroke={1.75} className="text-exito" />}
            {tituloSolucion}
          </p>
          {r.solucion && <p className={TEXTO}>{r.solucion}</p>}
          {r.adjuntos.length > 0 && <div className="mt-3"><AdjuntosReporte adjuntos={r.adjuntos} /></div>}
          {cerrado && r.resuelto_por_nombre && <p className="mt-2 text-xs text-tinta-2 dark:text-slate-400">— {r.resuelto_por_nombre}, {fecha(r.resuelto_at)}</p>}
        </div>
      )}
      {/* Solución marcada "solo administradores": el perfil sabe que se atendió, sin el texto. */}
      {!r.solucion && !!r.solucion_privada && (
        <p className="border-t border-linea pt-4 text-xs text-tinta-2 dark:border-slate-800 dark:text-slate-400">
          {r.estado === 'resuelto' ? 'Solucionado' : r.estado === 'descartado' ? 'Descartado' : r.estado === 'en_revision' ? 'En revisión' : 'Recibido'} por el equipo de administración
          {cerrado && r.resuelto_por_nombre ? ` (${r.resuelto_por_nombre}, ${fecha(r.resuelto_at)})` : ''}.
        </p>
      )}
    </div>
  );

  return (
    <article className={`${SUPERFICIE} min-w-0 p-5 @4xl:h-full`}>
      <header className="mb-4 border-b border-linea pb-4 dark:border-slate-800">
        <p className="mb-1 flex flex-wrap items-center gap-x-3 text-xs text-tinta-2 dark:text-slate-400">
          <span className="font-medium text-tinta dark:text-slate-200"><EstadoPunto color={ESTADO[r.estado].color}>{ESTADO[r.estado].label}</EstadoPunto></span>
          <span className="tabular-nums">#{r.id} · {fecha(r.created_at)}</span>
        </p>
        <h2 className="text-[17px] font-semibold tracking-tight text-tinta dark:text-slate-50">{r.titulo}</h2>
        <a href={r.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 break-all text-xs text-marca hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">
          {r.url} <ExternalLink size={14} stroke={1.75} className="flex-shrink-0" />
        </a>
      </header>

      {/* Con captura: la imagen ocupa el lado ancho y los textos van al lado; en un panel angosto se apilan. */}
      {r.imagen_url ? (
        <div className="grid gap-5 @3xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <a href={r.imagen_url} target="_blank" rel="noreferrer" className="block self-start" title="Abrir captura en tamaño completo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={r.imagen_url} alt={`Captura del reporte #${r.id}`} className="w-full rounded-lg border border-linea dark:border-slate-700" />
          </a>
          {textos}
        </div>
      ) : textos}
    </article>
  );
}
