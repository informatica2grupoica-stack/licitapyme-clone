'use client';

// Bandeja de errores reportados por los perfiles con el botón flotante "Reportar error"
// (components/ReportarErrorBoton). Solo admin (proxy.ts bloquea /admin/*). Cada reporte trae la
// captura marcada, la observación del usuario y el contexto técnico (navegador, errores de
// consola). El admin lo pasa a "En revisión" y lo cierra como Resuelto (escribiendo cómo se
// solucionó) o Descartado (escribiendo por qué). En cada cambio de estado al que lo reportó le
// llega aviso; el switch "Visible para" decide si ve el TEXTO de la solución o si queda solo
// para los administradores (migration-124). Al anotar/cerrar, el admin puede adjuntar archivos de
// respaldo (PDF, Word, TXT, imágenes…; subirlos o pegar una captura con Ctrl+V) que quien lo
// reportó ve con el ícono de ojo en /mis-reportes (migration-148).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { IconBug as Bug, IconLoader2 as Loader2, IconExternalLink as ExternalLink, IconCircleCheck as CheckCircle, IconDeviceFloppy as Save, IconPaperclip as Paperclip } from '@tabler/icons-react';
import { AdjuntosReporte, pesoLegible, type AdjuntoReporte } from '@/app/components/AdjuntosReporte';
import { useToast } from '@/app/components/ui/toast';
import { Switch } from '@/app/components/ui/Switch';
import { suscribirRealtime } from '@/app/lib/use-realtime';

type Estado = 'abierto' | 'en_revision' | 'resuelto' | 'descartado';
interface Reporte {
  id: number;
  usuario_nombre: string | null;
  usuario_email: string | null;
  url: string;
  titulo: string;
  que_paso: string;
  que_esperaba: string;
  pasos: string | null;
  gravedad: 'bloqueante' | 'alta' | 'media' | 'baja';
  imagen_url: string | null;
  contexto: { tituloPagina?: string; navegador?: string; pantalla?: string; tema?: string; erroresConsola?: string[] } | string | null;
  estado: Estado;
  solucion: string | null;
  solucion_visible: number | boolean;
  adjuntos: AdjuntoReporte[];
  resuelto_por_nombre: string | null;
  resuelto_at: string | null;
  created_at: string;
  cliente_id?: number;
  empresa?: string | null;
}

const ESTADOS: { key: Estado; label: string; cls: string }[] = [
  { key: 'abierto',     label: 'Abierto',     cls: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300' },
  { key: 'en_revision', label: 'En revisión', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
  { key: 'resuelto',    label: 'Resuelto',    cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' },
  { key: 'descartado',  label: 'Descartado',  cls: 'bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-400' },
];
const GRAVEDAD_CLS: Record<Reporte['gravedad'], string> = {
  bloqueante: 'bg-red-600 text-white',
  alta: 'bg-orange-500 text-white',
  media: 'bg-amber-400 text-amber-950',
  baja: 'bg-slate-300 text-slate-800',
};
const GRAVEDADES: Reporte['gravedad'][] = ['bloqueante', 'alta', 'media', 'baja'];
const PERIODOS = [{ k: 'todo', t: 'Todo el tiempo', dias: 0 }, { k: '7', t: 'Últimos 7 días', dias: 7 }, { k: '30', t: 'Últimos 30 días', dias: 30 }, { k: '90', t: 'Últimos 90 días', dias: 90 }];
const ORDENES = [{ k: 'estado', t: 'Pendientes primero' }, { k: 'recientes', t: 'Más recientes' }, { k: 'antiguos', t: 'Más antiguos' }, { k: 'graves', t: 'Más graves' }];
type Filtro = 'pendientes' | Estado | 'realizados' | 'todos';
const SELECT = 'h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-[12.5px] text-slate-700 dark:bg-white/[0.04] dark:text-slate-200 dark:border-white/10';
const estadoInfo = (e: Estado) => ESTADOS.find(x => x.key === e)!;
const duracion = (h: number | null) => h == null ? '—' : h < 1 ? 'menos de 1 h' : h < 48 ? `${Math.round(h)} h` : `${(h / 24).toLocaleString('es-CL', { maximumFractionDigits: 1 })} días`;
const fecha = (s: string | null) => s ? new Date(s).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : '';
const ctx = (r: Reporte) => (typeof r.contexto === 'string' ? (() => { try { return JSON.parse(r.contexto as string); } catch { return null; } })() : r.contexto) || {};

export default function ErroresReportadosPage() {
  const toast = useToast();
  const [reportes, setReportes] = useState<Reporte[]>([]);
  const [cargando, setCargando] = useState(true);
  const [filtro, setFiltro] = useState<Filtro>('pendientes');
  const [busqueda, setBusqueda] = useState('');
  const [empresa, setEmpresa] = useState('');
  const [gravedad, setGravedad] = useState('');
  const [periodo, setPeriodo] = useState('todo');
  const [orden, setOrden] = useState('estado');
  const [selId, setSelId] = useState<number | null>(null);

  const cargar = useCallback(async () => {
    try {
      const d = await fetch('/api/admin/reportes-error').then(r => r.json());
      if (d.success) setReportes(d.reportes || []);
    } catch { /* silencioso */ } finally { setCargando(false); }
  }, []);

  useEffect(() => {
    cargar();
    return suscribirRealtime(ev => {
      if (ev.tipo === 'cambio' || (ev.tipo === 'notificacion' && (ev.datos as { tipo?: string })?.tipo === 'REPORTE_ERROR')) cargar();
    });
  }, [cargar]);

  const empresas = useMemo(() => {
    const m = new Map<number, string>();
    for (const r of reportes) if (r.cliente_id != null) m.set(r.cliente_id, r.empresa || `Empresa ${r.cliente_id}`);
    return [...m.entries()].sort((x, y) => x[1].localeCompare(y[1], 'es'));
  }, [reportes]);
  const estaEn = (r: Reporte, f: Filtro) =>
    f === 'todos' ? true : f === 'pendientes' ? r.estado === 'abierto' || r.estado === 'en_revision' : f === 'realizados' ? r.estado === 'resuelto' || r.estado === 'descartado' : r.estado === f;
  // Todos los filtros menos el de estado: así los contadores de las pestañas respetan lo demás que se haya elegido.
  const base = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const dias = PERIODOS.find(x => x.k === periodo)?.dias || 0;
    const desde = dias ? Date.now() - dias * 86_400_000 : 0;
    return reportes.filter(r =>
      (!empresa || String(r.cliente_id) === empresa) && (!gravedad || r.gravedad === gravedad) && (!desde || new Date(r.created_at).getTime() >= desde)
      && (!q || `#${r.id} ${r.titulo} ${r.usuario_nombre || ''} ${r.usuario_email || ''} ${r.url} ${r.empresa || ''}`.toLowerCase().includes(q)));
  }, [reportes, busqueda, empresa, gravedad, periodo]);
  const visibles = useMemo(() => {
    const l = base.filter(r => estaEn(r, filtro));
    const t = (r: Reporte) => new Date(r.created_at).getTime();
    if (orden === 'recientes') l.sort((x, y) => t(y) - t(x));
    else if (orden === 'antiguos') l.sort((x, y) => t(x) - t(y));
    else if (orden === 'graves') l.sort((x, y) => GRAVEDADES.indexOf(x.gravedad) - GRAVEDADES.indexOf(y.gravedad) || t(y) - t(x));
    return l;
  }, [base, filtro, orden]);
  const sel = visibles.find(r => r.id === selId) ?? visibles[0] ?? null;
  const cuenta = (f: Filtro) => base.filter(r => estaEn(r, f)).length;
  // KPIs de arriba: respetan solo la empresa elegida (no la búsqueda ni las pestañas) y cada uno lleva a su vista.
  const kpis = useMemo(() => {
    const l = reportes.filter(r => !empresa || String(r.cliente_id) === empresa);
    const hace30 = Date.now() - 30 * 86_400_000;
    const pend = l.filter(r => r.estado === 'abierto' || r.estado === 'en_revision');
    const res30 = l.filter(r => r.estado === 'resuelto' && r.resuelto_at && new Date(r.resuelto_at).getTime() >= hace30);
    const horas = res30.map(r => (new Date(r.resuelto_at!).getTime() - new Date(r.created_at).getTime()) / 3_600_000).filter(h => h >= 0);
    const medio = horas.length ? horas.reduce((a, b) => a + b, 0) / horas.length : null;
    return {
      pendientes: pend.length, sinAtender: pend.filter(r => r.estado === 'abierto').length,
      bloqueantes: pend.filter(r => r.gravedad === 'bloqueante').length, altas: pend.filter(r => r.gravedad === 'alta').length,
      resueltos30: res30.length, recibidos30: l.filter(r => new Date(r.created_at).getTime() >= hace30).length, medio,
    };
  }, [reportes, empresa]);
  const irA = (f: Filtro, g = '', per = 'todo') => { setFiltro(f); setGravedad(g); setPeriodo(per); setBusqueda(''); setSelId(null); };
  const hayFiltros = !!(busqueda || empresa || gravedad || periodo !== 'todo');
  const limpiar = () => { setBusqueda(''); setEmpresa(''); setGravedad(''); setPeriodo('todo'); setSelId(null); };

  return (
    <AppLayout breadcrumb={[{ label: 'Admin', href: '/admin/usuarios' }, { label: 'Errores reportados' }]}>
      <div className="p-4 sm:p-6 lg:p-8">
        <div className="mb-5">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Bug size={24} className="text-red-600" /> Errores reportados
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Lo que los perfiles reportan con el botón rojo flotante: captura marcada + observación. Resuélvelos dejando escrito cómo se solucionó.
          </p>
        </div>

        {!cargando && reportes.length > 0 && (
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
            <Kpi rotulo="Pendientes" valor={String(kpis.pendientes)} detalle={`${kpis.sinAtender} sin atender`} alerta={kpis.sinAtender > 0} onClick={() => irA('pendientes')} />
            <Kpi rotulo="Bloqueantes pendientes" valor={String(kpis.bloqueantes)} detalle={`y ${kpis.altas} de gravedad alta`} alerta={kpis.bloqueantes > 0} onClick={() => irA('pendientes', 'bloqueante')} />
            <Kpi rotulo="Resueltos en 30 días" valor={String(kpis.resueltos30)} detalle={`de ${kpis.recibidos30} recibidos en 30 días`} onClick={() => irA('resuelto', '', '30')} />
            <Kpi rotulo="Tiempo medio de resolución" valor={duracion(kpis.medio)} detalle={kpis.medio == null ? 'Sin resueltos en 30 días' : `en ${kpis.resueltos30} reportes resueltos`} />
          </div>
        )}

        <div className="flex flex-wrap gap-1.5 mb-4">
          {(['pendientes', 'abierto', 'en_revision', 'realizados', 'resuelto', 'descartado', 'todos'] as const).map(f => (
            <button key={f} onClick={() => { setFiltro(f); setSelId(null); }}
              className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold transition-colors ${filtro === f
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 dark:bg-white/[0.04] dark:text-slate-300 dark:border-white/10'}`}>
              {f === 'pendientes' ? 'Pendientes' : f === 'realizados' ? 'Ya realizados' : f === 'todos' ? 'Todos' : estadoInfo(f).label} <span className="opacity-60">({cuenta(f)})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-4">
          <input value={busqueda} onChange={e => { setBusqueda(e.target.value); setSelId(null); }} placeholder="Buscar por título, persona, página o N.º" aria-label="Buscar reportes"
            className={`${SELECT} w-full sm:w-72`} />
          {empresas.length > 1 && (
            <select aria-label="Empresa" value={empresa} onChange={e => { setEmpresa(e.target.value); setSelId(null); }} className={SELECT}>
              <option value="">Todas las empresas</option>
              {empresas.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
            </select>
          )}
          <select aria-label="Gravedad" value={gravedad} onChange={e => { setGravedad(e.target.value); setSelId(null); }} className={SELECT}>
            <option value="">Toda gravedad</option>
            {GRAVEDADES.map(g => <option key={g} value={g}>{g.charAt(0).toUpperCase() + g.slice(1)}</option>)}
          </select>
          <select aria-label="Período" value={periodo} onChange={e => { setPeriodo(e.target.value); setSelId(null); }} className={SELECT}>
            {PERIODOS.map(x => <option key={x.k} value={x.k}>{x.t}</option>)}
          </select>
          <select aria-label="Ordenar" value={orden} onChange={e => setOrden(e.target.value)} className={SELECT}>
            {ORDENES.map(x => <option key={x.k} value={x.k}>{x.t}</option>)}
          </select>
          {hayFiltros && <button onClick={limpiar} className="text-[12.5px] font-semibold text-slate-600 hover:underline dark:text-slate-300">Quitar filtros</button>}
        </div>

        {cargando ? (
          <div className="flex justify-center py-16"><Loader2 className="animate-spin text-slate-400" /></div>
        ) : visibles.length === 0 ? (
          <div className="text-center py-16 text-slate-400 text-sm bg-white dark:bg-white/[0.03] rounded-xl border border-slate-200 dark:border-white/[0.07]">
            <CheckCircle size={32} className="mx-auto mb-2 text-emerald-500" /> No hay reportes en esta vista.{hayFiltros && <> <button onClick={limpiar} className="font-semibold text-slate-600 hover:underline dark:text-slate-300">Quitar filtros</button></>}
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-4 items-start">
            <div className="bg-white dark:bg-white/[0.03] rounded-xl border border-slate-200 dark:border-white/[0.07] divide-y divide-slate-100 dark:divide-white/[0.06] overflow-hidden">
              {visibles.map(r => (
                <button key={r.id} onClick={() => setSelId(r.id)}
                  className={`w-full text-left px-4 py-3 transition-colors ${sel?.id === r.id ? 'bg-indigo-50 dark:bg-indigo-500/10' : 'hover:bg-slate-50 dark:hover:bg-white/[0.04]'}`}>
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${GRAVEDAD_CLS[r.gravedad]}`}>{r.gravedad}</span>
                    <span className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded ${estadoInfo(r.estado).cls}`}>{estadoInfo(r.estado).label}</span>
                    <span className="ml-auto text-[10.5px] text-slate-400">#{r.id} · {fecha(r.created_at)}</span>
                  </div>
                  <p className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 line-clamp-1">{r.titulo}</p>
                  <p className="text-[11.5px] text-slate-500 truncate">{r.usuario_nombre || r.usuario_email}{r.empresa ? ` · ${r.empresa}` : ''} · {new URL(r.url, 'http://x').pathname}</p>
                </button>
              ))}
            </div>
            {sel && <DetalleReporte key={sel.id} r={sel} onGuardado={cargar} toast={toast} />}
          </div>
        )}
      </div>
    </AppLayout>
  );
}

/** KPI del sistema (skill licitank-ui): rótulo, número grande y contexto debajo; con onClick lleva a esa vista filtrada. */
function Kpi({ rotulo, valor, detalle, alerta, onClick }: { rotulo: string; valor: string; detalle?: string; alerta?: boolean; onClick?: () => void }) {
  const cuerpo = (
    <>
      <p className="text-[13px] text-tinta-2 dark:text-slate-400">{rotulo}</p>
      <p className={`mt-1.5 text-[26px] leading-none font-semibold tracking-tight tabular-nums ${alerta ? 'text-urgente' : 'text-tinta dark:text-slate-50'}`}>{valor}</p>
      {detalle && <p className="mt-2 text-xs text-tinta-2 dark:text-slate-400 tabular-nums">{detalle}</p>}
    </>
  );
  const clases = 'rounded-xl border border-linea bg-white px-4 py-3.5 text-left shadow-tarjeta dark:bg-slate-900 dark:border-slate-800';
  return onClick
    ? <button onClick={onClick} className={`${clases} transition-shadow duration-150 hover:shadow-tarjeta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60`}>{cuerpo}</button>
    : <div className={clases}>{cuerpo}</div>;
}

function DetalleReporte({ r, onGuardado, toast }: { r: Reporte; onGuardado: () => Promise<void>; toast: ReturnType<typeof useToast> }) {
  const [estado, setEstado] = useState<Estado>(r.estado);
  const [solucion, setSolucion] = useState(r.solucion || '');
  const [visible, setVisible] = useState(r.solucion_visible !== 0 && r.solucion_visible !== false);
  const [guardando, setGuardando] = useState(false);
  // Adjuntos: archivos nuevos por subir y ids de los ya guardados que se van a quitar.
  const [nuevos, setNuevos] = useState<File[]>([]);
  const [quitados, setQuitados] = useState<number[]>([]);
  const guardados = r.adjuntos.filter(a => !quitados.includes(a.id));
  const agregarArchivos = (fs: File[]) => {
    const ok = fs.filter(f => f.size <= 10 * 1024 * 1024);
    if (ok.length < fs.length) toast.error('Hay archivos de más de 10 MB', 'Se omitieron.');
    setNuevos(prev => [...prev, ...ok].slice(0, 5));
  };
  // Cerrado (resuelto/descartado) se muestra como tarjeta de solo lectura: antes el formulario
  // quedaba igual tras guardar y parecía que no se había guardado nada (23-sep-2026).
  const cerradoEnBD = r.estado === 'resuelto' || r.estado === 'descartado';
  const [editando, setEditando] = useState(!cerradoEnBD);
  const c = ctx(r);
  const cierra = estado === 'resuelto' || estado === 'descartado';
  const faltaSolucion = cierra && solucion.trim().length < 10;

  const guardar = async () => {
    setGuardando(true);
    try {
      const fd = new FormData();
      fd.append('estado', estado);
      fd.append('solucion', solucion);
      fd.append('solucion_visible', visible ? '1' : '0');
      fd.append('quitar_adjuntos', JSON.stringify(quitados));
      for (const f of nuevos) fd.append('archivos', f, f.name);
      const res = await fetch(`/api/admin/reportes-error/${r.id}`, { method: 'PATCH', body: fd });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || `Error ${res.status}`);
      toast.success(cierra ? 'Reporte cerrado y guardado' : 'Reporte actualizado',
        d.avisado ? `Se le avisó a ${r.usuario_nombre || 'quien lo reportó'}.` : undefined);
      await onGuardado();
      setNuevos([]); setQuitados([]);
      if (cierra) setEditando(false);
    } catch (e) {
      toast.error('No se pudo guardar', String((e as Error).message || e));
    } finally { setGuardando(false); }
  };

  const bloque = 'bg-white dark:bg-white/[0.03] rounded-xl border border-slate-200 dark:border-white/[0.07] p-4';
  const titulo = 'text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-1';
  const texto = 'text-[13px] text-slate-700 dark:text-slate-200 whitespace-pre-wrap';

  return (
    <div className="space-y-4 min-w-0">
      <div className={bloque}>
        <div className="flex items-start gap-2 mb-2">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex-1">{r.titulo}</h2>
          <span className={`text-[10.5px] font-bold uppercase px-2 py-1 rounded ${GRAVEDAD_CLS[r.gravedad]}`}>{r.gravedad}</span>
        </div>
        <p className="text-[12px] text-slate-500">
          Reportado por <b className="text-slate-700 dark:text-slate-300">{r.usuario_nombre || r.usuario_email}</b> ({r.usuario_email}){r.empresa ? <> · {r.empresa}</> : null} · {fecha(r.created_at)}
        </p>
        <a href={r.url} target="_blank" rel="noreferrer" className="text-[12px] text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 break-all mt-1">
          {r.url} <ExternalLink size={12} className="flex-shrink-0" />
        </a>
      </div>

      {r.imagen_url && (
        <a href={r.imagen_url} target="_blank" rel="noreferrer" className="block" title="Abrir captura en tamaño completo">
          <img src={r.imagen_url} alt={`Captura del reporte #${r.id}`} className="w-full rounded-xl border border-slate-200 dark:border-white/[0.07] shadow-sm" />
        </a>
      )}

      <div className={`${bloque} grid gap-4 md:grid-cols-2`}>
        <div><p className={titulo}>Qué pasó</p><p className={texto}>{r.que_paso}</p></div>
        <div><p className={titulo}>Qué esperaba</p><p className={texto}>{r.que_esperaba}</p></div>
        {r.pasos && <div className="md:col-span-2"><p className={titulo}>Qué estaba haciendo</p><p className={texto}>{r.pasos}</p></div>}
      </div>

      <details className={bloque}>
        <summary className="text-[12.5px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
          Contexto técnico {c.erroresConsola?.length ? `· ${c.erroresConsola.length} error(es) de consola` : ''}
        </summary>
        <div className="mt-3 space-y-1 text-[12px] text-slate-600 dark:text-slate-400">
          {c.tituloPagina && <p><b>Página:</b> {c.tituloPagina}</p>}
          {c.pantalla && <p><b>Pantalla:</b> {c.pantalla} · tema {c.tema}</p>}
          {c.navegador && <p className="break-all"><b>Navegador:</b> {c.navegador}</p>}
          {c.erroresConsola?.length ? (
            <pre className="mt-2 p-2 rounded-lg bg-slate-900 text-red-300 text-[11px] overflow-x-auto whitespace-pre-wrap">{c.erroresConsola.join('\n')}</pre>
          ) : <p className="text-slate-400">Sin errores de JavaScript registrados en la pestaña.</p>}
        </div>
      </details>

      <div className={bloque}>
        <p className="text-[13px] font-bold text-slate-800 dark:text-slate-100 mb-3">Gestión</p>
        {!editando && cerradoEnBD ? (
          <div className={`rounded-lg p-3 ${r.estado === 'resuelto'
            ? 'bg-emerald-50 border border-emerald-200 dark:bg-emerald-500/10 dark:border-emerald-500/30'
            : 'bg-slate-50 border border-slate-200 dark:bg-white/[0.04] dark:border-white/10'}`}>
            <p className="text-[12.5px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <CheckCircle size={16} className={r.estado === 'resuelto' ? 'text-emerald-600' : 'text-slate-400'} />
              {estadoInfo(r.estado).label} por {r.resuelto_por_nombre} el {fecha(r.resuelto_at)}
            </p>
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mt-3 mb-1">
              {r.estado === 'resuelto' ? 'Cómo se solucionó' : 'Por qué se descartó'}
            </p>
            <p className="text-[13px] text-slate-700 dark:text-slate-200 whitespace-pre-wrap">{r.solucion}</p>
            {r.adjuntos.length > 0 && <div className="mt-3"><AdjuntosReporte adjuntos={r.adjuntos} /></div>}
            <p className="text-[11.5px] text-slate-500 mt-3">
              {visible
                ? `${r.usuario_nombre || 'Quien lo reportó'} ve este texto en "Mis reportes".`
                : `🔒 Solo administradores: ${r.usuario_nombre || 'quien lo reportó'} ve el estado, pero no este texto.`}
            </p>
            <button onClick={() => setEditando(true)}
              className="mt-3 text-[12.5px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
              Editar / reabrir
            </button>
          </div>
        ) : (<>
        {r.resuelto_at && (
          <p className="text-[12px] text-slate-500 mb-3">
            {estadoInfo(r.estado).label} por <b>{r.resuelto_por_nombre}</b> el {fecha(r.resuelto_at)}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5 mb-3">
          {ESTADOS.map(e => (
            <button key={e.key} onClick={() => setEstado(e.key)}
              className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold border transition-colors ${estado === e.key
                ? `${e.cls} border-current` : 'border-slate-200 dark:border-white/10 text-slate-500 hover:bg-slate-50 dark:hover:bg-white/[0.04]'}`}>
              {e.label}
            </button>
          ))}
        </div>
        <label className="block text-[12px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
          {estado === 'descartado' ? 'Por qué se descarta *' : estado === 'resuelto' ? 'Cómo se solucionó *' : 'Notas / cómo se está solucionando'}
        </label>
        <textarea value={solucion} onChange={e => setSolucion(e.target.value)} rows={4}
          onPaste={e => {
            const fs = Array.from(e.clipboardData.files);
            if (fs.length) { e.preventDefault(); agregarArchivos(fs); }
          }}
          placeholder="Ej: El guardado fallaba porque el precio venía con puntos de miles; se corrigió el parser y se re-guardaron los 3 costeos afectados."
          className="w-full rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.04] px-3 py-2 text-[13px] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40" />
        {faltaSolucion && <p className="text-[11.5px] text-amber-600 mt-1">Escribe al menos 10 caracteres para cerrarlo.</p>}
        <div className="mt-3 space-y-2">
          <AdjuntosReporte adjuntos={guardados} onQuitar={a => setQuitados(q => [...q, a.id])} />
          {nuevos.length > 0 && (
            <ul className="space-y-1">
              {nuevos.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-[12.5px] text-slate-600 dark:text-slate-300">
                  <Paperclip size={14} className="text-emerald-600" /> <span className="truncate">{f.name}</span>
                  <span className="text-[11px] text-slate-400">{pesoLegible(f.size)} · se sube al guardar</span>
                  <button type="button" onClick={() => setNuevos(n => n.filter((_, j) => j !== i))} className="ml-auto text-[11.5px] text-red-600 hover:underline">Quitar</button>
                </li>
              ))}
            </ul>
          )}
          <label className="inline-flex items-center gap-2 cursor-pointer rounded-lg border border-dashed border-slate-300 dark:border-white/20 px-3 py-2 text-[12.5px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04]">
            <Paperclip size={16} /> Adjuntar archivos de respaldo
            <input type="file" multiple className="hidden" data-testid="adjuntar-archivos"
              accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.gif,.webp,.xls,.xlsx,.csv"
              onChange={e => { agregarArchivos(Array.from(e.target.files || [])); e.target.value = ''; }} />
          </label>
          <p className="text-[11.5px] text-slate-400">Opcional · PDF, Word, Excel, TXT o imágenes · hasta 5 archivos de 10 MB. También puedes pegar una captura con Ctrl+V dentro del texto. Siguen la misma visibilidad que la solución.</p>
        </div>
        <div className="mt-3 flex items-center gap-2.5">
          <Switch checked={visible} onChange={() => setVisible(v => !v)} label="Solución visible para quien lo reportó" />
          <span className="text-[12.5px] text-slate-700 dark:text-slate-300">
            {visible
              ? <>Visible para <b>todos</b> — {r.usuario_nombre || 'quien lo reportó'} verá este texto</>
              : <>🔒 <b>Solo administradores</b> — {r.usuario_nombre || 'quien lo reportó'} recibe el aviso del estado, sin el texto</>}
          </span>
        </div>
        <button onClick={guardar} disabled={guardando || faltaSolucion || (estado === r.estado && solucion.trim() === (r.solucion || '') && visible === (r.solucion_visible !== 0 && r.solucion_visible !== false) && nuevos.length === 0 && quitados.length === 0)}
          className="mt-3 inline-flex items-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[13px] font-semibold px-4 py-2">
          {guardando ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar
        </button>
        </>)}
      </div>
    </div>
  );
}
