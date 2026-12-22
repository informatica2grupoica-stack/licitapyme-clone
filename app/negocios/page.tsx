'use client';

import { diasCalendarioChile } from '@/app/lib/tz';
import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import Link from 'next/link';
import { AppLayout } from '@/app/components/AppLayout';
import { useSession } from '@/app/lib/session-context';
import { fechaHoraParaExcel, ordenarPorFecha, hojaDeFilas } from '@/app/lib/exportar-fechas';
import { useConfirm } from '@/app/components/ui/confirm';
import { useToast } from '@/app/components/ui/toast';
import { Select } from '@/app/components/ui/Select';
import { IconBriefcase as Briefcase, IconPlus as Plus, IconSearch as Search, IconTrash as Trash2, IconCalendar as Calendar, IconCurrencyDollar as DollarSign, IconAlertCircle as AlertCircle, IconLoader2 as Loader2, IconChevronDown as ChevronDown, IconX as X, IconRefresh as RefreshCw, IconUsers as Users, IconList as List, IconLayoutGrid as LayoutGrid, IconCalendarWeek as CalendarDays, IconChevronLeft as ChevronLeft, IconChevronRight as ChevronRight, IconArrowRight as ArrowRight, IconFileText as FileText, IconAdjustmentsHorizontal as SlidersHorizontal, IconClock as Clock, IconCheck as Check, IconDownload as Download, IconSortAscending2 as ArrowUpNarrowWide, IconSortDescending2 as ArrowDownWideNarrow, IconTrophy as Trophy } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { getEstadoPipeline, ESTADOS_PIPELINE, normalizarEstado, claveVisibleDeNegocio, etapaVisible, ETAPA_SIN_POSTULAR } from '@/app/lib/pipeline';
import { useEtapasPropias } from '@/app/lib/use-etapas-propias';
import { estadoEfectivoNombre } from '@/app/lib/estado-mp';
import { extractTipoFromCodigo, getTipoLicitacion, TIPOS_LICITACION } from '@/app/lib/tipos-licitacion';
import { colorUsuario, inicialesUsuario } from '@/app/lib/user-color';
import { semaforoRevision } from '@/app/lib/asignacion';
import { Datos, Dato, Estado } from '@/app/components/ui/kit/Tarjeta';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Banner } from '@/app/components/ui/Banner';

interface Etiqueta { id: number; nombre: string; color: string; }


interface Negocio {
  id: number;
  licitacion_codigo: string;
  licitacion_nombre: string;
  licitacion_organismo: string;
  licitacion_monto: number | null;
  licitacion_cierre: string | null;
  licitacion_estado: string | null;
  licitacion_tipo: string | null;
  licitacion_region: string | null;
  estado_pipeline: string | null;
  adj_estado?: string | null;
  etapa_clave?: string | null;   // etapa PROPIA de la empresa que se muestra (E<id>)
  monto_ofertado: number;
  usuario_nombre: string;
  usuario_email: string;
  etiquetas: Etiqueta[];
  comentarios_count: number;
  created_at: string;
  updated_at: string;
  tiene_documentos?: number;
  viabilidad_semaforo?: string | null;
  viabilidad_score?: number | null;
  viabilidad_nivel?: string | null;  // nivel de la viabilidad v4 (MUY_ALTO … EXCLUIDO)
  // Adjudicación REAL desde la API (misma fuente que Postuladas: por RUT). El endpoint las
  // rellena desde adjudicacion_cache. Definen "Ganada"/"Perdida" sin suposiciones.
  adj_es_adjudicada?: number;   // MP ya adjudicó el proceso (a alguien)
  adj_ganamos?: number;         // una de NUESTRAS empresas ganó ≥1 línea (RUT)
  adj_monto_nuestro?: number | null;
  adj_fecha_adjudicacion?: string | null;  // fecha del acta de adjudicación (solo si MP adjudicó)
  postulada_en?: string | null;
  empresa_nombre?: string | null;
  // Apertura detectada por el poller del portal (tabla licitacion_apertura, migración 41).
  // El endpoint la rellena para TODAS las asignadas, no solo las postuladas.
  aperturada?: number;
  apertura_detectada_en?: string | null;
  // Cierre OFICIAL de preguntas de la API de Mercado Público (columna de migración 46 en
  // `negocios`, rellenada por refrescar-estados.ts — NO el foro de preguntas/respuestas de
  // preguntas_respuestas_cache, que es otra cosa y va más lento).
  fecha_fin_preguntas?: string | null;
}

interface Usuario { id: number; nombre: string; email: string; }
interface Carga { usuario_id: number; nombre?: string; email?: string; total: number; descartadas?: number; vencidas?: number; resueltas?: number; porEstado?: Record<string, number>; }

// Estados del pipeline que "cierran el ciclo": ya no cuentan como carga vigente ni salen
// en el calendario/semana (son historia, no trabajo pendiente).
const RESUELTOS_NEGOCIO = new Set(['POSTULADA', 'DESCARTADA', 'ADJUDICADA', 'POSIBLE_ADJ', 'PERDIDA', 'REVOCADA', 'DESIERTA']);

// Semáforo de viabilidad (colores/labels compactos para las tarjetas).
const SEMAFORO: Record<string, { label: string; color: string; bg: string; text: string }> = {
  VERDE:     { label: 'Viable',     color: '#10b981', bg: 'bg-emerald-50', text: 'text-emerald-700' },
  AMARILLO:  { label: 'Media-alta', color: '#eab308', bg: 'bg-yellow-50',  text: 'text-yellow-700' },
  NARANJA:   { label: 'Media',      color: '#f97316', bg: 'bg-orange-50',  text: 'text-orange-700' },
  ROJO:      { label: 'Baja',       color: '#ef4444', bg: 'bg-red-50',     text: 'text-red-700' },
  ROJO_DURO: { label: 'Descartar',  color: '#b91c1c', bg: 'bg-red-100',    text: 'text-red-800' },
};

// Nivel de la viabilidad v4, de peor a mejor (mismo nivel que la pestaña Viabilidad y el Resumen).
const ESCALA_V4 = ['EXCLUIDO', 'BAJO', 'MEDIO_BAJO', 'MEDIO', 'MEDIO_ALTO', 'ALTO', 'MUY_ALTO'];
const NIVEL_V4: Record<string, { label: string; color: string }> = {
  MUY_ALTO:   { label: 'Muy alto',   color: '#059669' },
  ALTO:       { label: 'Alto',       color: '#10b981' },
  MEDIO_ALTO: { label: 'Medio alto', color: '#eab308' },
  MEDIO:      { label: 'Medio',      color: '#eab308' },
  MEDIO_BAJO: { label: 'Medio bajo', color: '#f97316' },
  BAJO:       { label: 'Bajo',       color: '#ef4444' },
  EXCLUIDO:   { label: 'Excluido',   color: '#b91c1c' },
};

// La v4 deja semáforo y puntaje vacíos: manda su nivel; si no hay, el semáforo anterior.
function viabilidadDe(n: Negocio): { label: string; color: string; puntaje: number | null; tramos: number } | null {
  const v4 = n.viabilidad_nivel ? NIVEL_V4[n.viabilidad_nivel] : null;
  if (v4) return { ...v4, puntaje: null, tramos: ESCALA_V4.indexOf(n.viabilidad_nivel!) + 1 };
  const s = n.viabilidad_semaforo ? SEMAFORO[n.viabilidad_semaforo] : null;
  if (!s) return null;
  const puntaje = n.viabilidad_score ?? null;
  return { label: s.label, color: s.color, puntaje, tramos: puntaje != null ? Math.max(1, Math.ceil(puntaje / 100 * 7)) : 0 };
}

// Etapa calculada (cerró sin postular / desierta / revocada) y clave que se pinta en tarjetas y Excel.
const etapaDe = (n: Negocio) => etapaVisible(n.estado_pipeline, n.licitacion_cierre, n.adj_estado);
const claveMostrada = (n: Negocio) => etapaDe(n) !== (n.estado_pipeline || 'ASIGNADO') ? etapaDe(n) : claveVisibleDeNegocio(n);

// Todos los tipos ordenados por uso típico (públicos primero)
const TIPOS_FILTRO = TIPOS_LICITACION.map(t => t.codigo);

function PipelineBadge({ estadoId }: { estadoId: string | null }) {
  useEtapasPropias();
  const e = getEstadoPipeline(estadoId || 'ASIGNADO');
  if (!e) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap">
      <span aria-hidden style={{ backgroundColor: e.color }} className="w-1.5 h-1.5 rounded-full flex-shrink-0" />
      {e.label.charAt(0) + e.label.slice(1).toLowerCase()}
    </span>
  );
}

// Estilo por estado MP terminal (mismos colores que el detalle del negocio) + Ganada/Perdida.
const ESTADO_MP_STYLE: Record<string, { bg: string; color: string; border: string }> = {
  Cerrada:    { bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' },
  Desierta:   { bg: '#ffedd5', color: '#c2410c', border: '#fed7aa' },
  Adjudicada: { bg: '#ccfbf1', color: '#0f766e', border: '#99f6e4' },
  Revocada:   { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca' },
  Suspendida: { bg: '#fef9c3', color: '#a16207', border: '#fde68a' },
  Ganada:     { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  Perdida:    { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca' },
};
// Badge del estado REAL en Mercado Público. Solo se muestra cuando es TERMINAL — así el dueño ve
// de un vistazo las que MP ya resolvió; las activas (Publicada) no lo muestran.
//
// FUENTE DE VERDAD para el resultado de una adjudicación: `adjEsAdjudicada`/`adjGanamos`, que el
// endpoint calcula desde `adjudicacion_cache` (la MISMA data que Postuladas: por línea, con el RUT
// del adjudicado). NO se infiere "ganada" por estar postulada:
//   · adjudicada + ganamos ≥1 línea (RUT nuestro) → "Ganada" (verde, 🏆)  ← dato real de la API
//   · adjudicada a terceros                        → "Perdida" (rojo)      ← dato real de la API
//   · resto de terminales (Cerrada/Desierta/Revocada/Suspendida) → tal cual el estado efectivo
// Si MP ya adjudicó pero el cache aún no tiene el detalle por línea, se muestra "Adjudicada" neutro.
function EstadoMpBadge({ estado, cierre, adjEsAdjudicada, adjGanamos, rotulo }: {
  estado: string | null; cierre?: string | null; adjEsAdjudicada?: number; adjGanamos?: number; rotulo?: boolean;
}) {
  const nombre = estadoEfectivoNombre(estado, cierre);
  const adjudicada = adjEsAdjudicada === 1 || nombre === 'Adjudicada';
  // Resultado real de adjudicación (por RUT) tiene prioridad sobre el estado genérico.
  let label: string | null;
  if (adjEsAdjudicada === 1) label = adjGanamos === 1 ? 'Ganada' : 'Perdida';
  else if (adjudicada)       label = 'Adjudicada';       // MP adjudicó, cache por línea aún no
  else                       label = nombre;
  if (!label || label === 'Publicada') return null;
  const st = ESTADO_MP_STYLE[label] || { bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' };
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      {rotulo && <span className="text-[11px] text-slate-500">En Mercado Público</span>}
      <span style={{ color: st.color }} className="inline-flex items-center gap-1 font-semibold">
        {label === 'Ganada' && <Trophy size={12} />}
        {label}
      </span>
    </span>
  );
}

function formatMonto(n: number | null): string {
  // "$0" leía como si la licitación valiera cero; en realidad es "MP no informó monto".
  if (!n) return '—';
  return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
}

// Cierre para la lista: «Hoy», «Mañana», «En 3 días» (rojo hoy/mañana, ámbar hasta 3 días).
function cierreEnPalabras(dias: string): { texto: string; color: string } {
  if (!dias) return { texto: '', color: '#64748b' };
  if (dias === 'Vencida') return { texto: 'Vencida', color: '#94a3b8' };
  if (dias === 'Hoy') return { texto: 'Hoy', color: '#dc2626' };
  const n = parseInt(dias);
  if (n === 1) return { texto: 'Mañana', color: '#dc2626' };
  return { texto: `En ${n} días`, color: n <= 3 ? '#d97706' : '#64748b' };
}

function diasRestantes(fecha: string | null): string {
  if (!fecha) return '';
  const diff = Math.ceil((new Date(fecha).getTime() - Date.now()) / 86400000);
  if (diff < 0) return 'Vencida';
  if (diff === 0) return 'Hoy';
  return `${diff}d`;
}

// ── Modal para asignar nueva licitación ──────────────────────────────────────
function ModalAsignar({
  open, onClose, onSuccess, usuarios, etiquetas,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  usuarios: Usuario[];
  etiquetas: Etiqueta[];
}) {
  const [form, setForm] = useState({
    codigo: '', asignado_a: '', etiqueta_ids: [] as number[],
  });
  const [buscando, setBuscando] = useState(false);
  const [licitacion, setLicitacion] = useState<any>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const buscarLicitacion = async () => {
    if (!form.codigo.trim()) return;
    setBuscando(true);
    setError('');
    setLicitacion(null);
    try {
      const res = await fetch(`/api/licitacion-completa/${encodeURIComponent(form.codigo.trim())}`);
      const data = await res.json();
      if (!res.ok || !data.licitacion) throw new Error(data.error || 'No encontrada');
      setLicitacion(data.licitacion);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBuscando(false);
    }
  };

  const guardar = async () => {
    if (!form.codigo || !form.asignado_a) {
      setError('Código y usuario son requeridos'); return;
    }
    setGuardando(true);
    try {
      const res = await fetch('/api/negocios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licitacion_codigo: form.codigo.trim(),
          asignado_a: parseInt(form.asignado_a),
          etiqueta_ids: form.etiqueta_ids,
          licitacion_nombre: licitacion?.nombre,
          licitacion_organismo: licitacion?.organismo,
          licitacion_monto: licitacion?.monto_estimado || licitacion?.monto_total,
          licitacion_cierre: licitacion?.fecha_cierre,
          licitacion_estado: licitacion?.estado,
          licitacion_tipo: licitacion?.tipo_licitacion,
          licitacion_region: licitacion?.region,
          licitacion_descripcion: licitacion?.descripcion,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onSuccess();
      onClose();
      setForm({ codigo: '', asignado_a: '', etiqueta_ids: [] });
      setLicitacion(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
      <div className="bg-white rounded-xl shadow-flotante w-full max-w-3xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 rounded-t-2xl">
          <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <Plus size={20} className="text-teal-700" /> Asignar licitación
          </h2>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg text-gray-400">
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-3 py-2.5 rounded-lg text-sm">
              <AlertCircle size={15} /> {error}
            </div>
          )}

          {/* Buscar código */}
          <div>
            <label className="text-sm font-medium text-gray-700 mb-1.5 block">Código de licitación</label>
            <div className="flex gap-2">
              <input
                value={form.codigo}
                onChange={e => setForm(p => ({ ...p, codigo: e.target.value }))}
                onKeyDown={e => e.key === 'Enter' && buscarLicitacion()}
                placeholder="ej: 1234-56-LE26"
                className="flex-1 px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none font-mono"
              />
              <button
                onClick={buscarLicitacion}
                disabled={buscando}
                className="px-4 py-2.5 bg-slate-100 hover:bg-gray-200 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              >
                {buscando ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
              </button>
            </div>
          </div>

          {/* Preview licitación */}
          {licitacion && (
            <div className="bg-teal-50 border border-teal-200 rounded-xl p-3 text-sm">
              <p className="font-semibold text-gray-900 line-clamp-2">{licitacion.nombre}</p>
              <p className="text-gray-500 mt-0.5">{licitacion.organismo}</p>
              <p className="text-teal-700 font-medium mt-1">
                {formatMonto(licitacion.monto_estimado || licitacion.monto_total)}
              </p>
            </div>
          )}

          {/* Asignar a */}
          <div>
            <label className="text-sm font-medium text-gray-700 mb-1.5 block">Asignar a usuario</label>
            <Select
              value={form.asignado_a}
              onChange={v => setForm(p => ({ ...p, asignado_a: v }))}
              placeholder="Seleccionar usuario..."
              options={usuarios.map(u => ({ value: String(u.id), label: u.nombre || u.email, description: u.email }))} />
          </div>

          {/* Etiquetas */}
          <div>
            <label className="text-sm font-medium text-gray-700 mb-1.5 block">Líneas de negocio</label>
            <div className="flex flex-wrap gap-2">
              {etiquetas.map(et => {
                const sel = form.etiqueta_ids.includes(et.id);
                return (
                  <button
                    key={et.id}
                    onClick={() => setForm(p => ({
                      ...p,
                      etiqueta_ids: sel
                        ? p.etiqueta_ids.filter(x => x !== et.id)
                        : [...p.etiqueta_ids, et.id],
                    }))}
                    style={sel ? { backgroundColor: et.color, borderColor: et.color } : {}}
                    className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${
                      sel ? 'text-white' : 'bg-white border-slate-200 text-gray-600 hover:border-gray-400'
                    }`}
                  >
                    {et.nombre}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-6 pb-5 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-slate-100 rounded-lg transition-colors">
            Cancelar
          </button>
          <button
            onClick={guardar}
            disabled={guardando || !form.codigo || !form.asignado_a}
            className="flex items-center gap-2 px-5 py-2 bg-teal-700 text-white rounded-lg text-sm font-medium hover:bg-teal-800 disabled:bg-gray-300 transition-colors"
          >
            {guardando ? <Loader2 size={14} className="animate-spin" /> : null}
            Asignar
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Tarjeta compacta de negocio (vista agrupada por categoría) ────────────────
function NegocioCard({ neg, isAdmin, onEliminar }: {
  neg: Negocio; isAdmin: boolean; onEliminar: (id: number) => void;
}) {
  const tipo  = extractTipoFromCodigo(neg.licitacion_codigo || '');
  const dias = diasRestantes(neg.licitacion_cierre);
  const diasCls = dias === 'Vencida' ? 'text-gray-400'
    : dias.replace('d', '') !== '' && parseInt(dias) <= 3 ? 'text-red-500 font-semibold'
    : parseInt(dias) <= 7 ? 'text-orange-500' : 'text-gray-500';
  const col = colorUsuario(neg.usuario_email || neg.usuario_nombre);
  const sem = (neg.estado_pipeline || '') !== 'DESCARTADA' ? semaforoRevision(neg.updated_at) : null;
  const viab = viabilidadDe(neg);
  return (
    <Link
      href={`/negocios/${neg.id}`}
      className="block bg-white rounded-xl border border-slate-200 p-3 hover:border-teal-300 hover:shadow-sm transition-all group"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-mono text-gray-500 font-semibold">{neg.licitacion_codigo}</p>
        <div className="flex items-center gap-1" onClick={e => e.preventDefault()}>
          {tipo && <span className="text-xs font-mono text-slate-400">{tipo}</span>}
          {isAdmin && (
            <button onClick={e => { e.preventDefault(); onEliminar(neg.id); }}
              className="p-1 hover:bg-red-50 rounded text-gray-300 hover:text-red-500 transition-colors">
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>
      <p className="text-[13px] text-gray-800 font-medium line-clamp-2 mt-1 group-hover:text-teal-700 transition-colors">
        {neg.licitacion_nombre || 'Sin nombre'}
      </p>
      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
        <PipelineBadge estadoId={claveMostrada(neg)} />
        <EstadoMpBadge estado={neg.licitacion_estado} cierre={neg.licitacion_cierre} />
        {viab && (
          <span
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700"
            title={`Viabilidad: ${viab.label}`}
          >
            <span style={{ background: viab.color }} className="w-1.5 h-1.5 rounded-full" />
            {viab.label}{viab.puntaje != null ? ` ${viab.puntaje}` : ''}
          </span>
        )}
        {neg.tiene_documentos ? (
          <span className="inline-flex items-center gap-1 text-xs text-slate-400" title="Tiene documentos descargados">
            <FileText size={12} /> Docs
          </span>
        ) : null}
        {isAdmin && (
          <span className="inline-flex items-center gap-1 text-[10px] text-gray-500 font-medium">
            <span style={{ background: col }} className="inline-flex items-center justify-center w-4 h-4 rounded-full text-white text-[8px] font-semibold">
              {inicialesUsuario(neg.usuario_nombre, neg.usuario_email)}
            </span>
            {neg.usuario_nombre || neg.usuario_email}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-50 gap-2">
        <span className="text-[12px] text-gray-700 font-medium truncate">{formatMonto(neg.licitacion_monto)}</span>
        {dias && <span className={`text-[11px] flex-shrink-0 ${diasCls}`}>{dias}</span>}
      </div>
      {sem && (
        <div className="flex items-center justify-between gap-2 mt-1.5 text-[10px]">
          {neg.created_at && (
            <span className="text-slate-400 inline-flex items-center gap-1" title={`Asignada el ${dayjs(neg.created_at).format('DD/MM/YYYY HH:mm')}`}>
              <Clock size={10} /> Asignada {dayjs(neg.created_at).format('DD/MM/YY')}
            </span>
          )}
          <span className={`ml-auto inline-flex items-center gap-1.5 text-xs font-semibold ${sem.text}`}
            title={`${sem.dias} día${sem.dias === 1 ? '' : 's'} sin cambio de estado`}>
            <span style={{ background: sem.color }} className="w-1.5 h-1.5 rounded-full" />
            {sem.etiqueta} sin cambios
          </span>
        </div>
      )}
    </Link>
  );
}

// ── Fila de lista (vista "lista") — mismo layout limpio y alineado que el Radar,
// pero con los datos del negocio (perfil, pipeline, semáforo de frescura). Segmentos
// de ancho fijo → todo queda en columnas alineadas (a diferencia de la tabla anterior).
function NegocioListItem({ neg, isAdmin, onEliminar }: {
  neg: Negocio; isAdmin: boolean; onEliminar: (id: number) => void;
}) {
  const tipo   = extractTipoFromCodigo(neg.licitacion_codigo || '');
  const col    = colorUsuario(neg.usuario_email || neg.usuario_nombre);
  const descartada = (neg.estado_pipeline || '') === 'DESCARTADA';
  const dias   = diasRestantes(neg.licitacion_cierre);
  const cierre = cierreEnPalabras(dias);
  const viab   = viabilidadDe(neg);
  const sem    = !descartada ? semaforoRevision(neg.updated_at) : null;
  const iniciales = inicialesUsuario(neg.usuario_nombre, neg.usuario_email);

  return (
    <Link
      href={`/negocios/${neg.id}`}
      className={`group relative flex items-center gap-3 rounded-xl px-4 py-3 border shadow-tarjeta transition-[box-shadow,border-color,background-color] duration-150 hover:shadow-tarjeta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 ${
        descartada ? 'bg-red-50/40 border-red-200 hover:bg-red-50 dark:bg-red-950/20 dark:border-red-900' : 'bg-white border-linea hover:border-teal-300 dark:bg-slate-900 dark:border-slate-800'
      }`}
    >
      {/* Tipo + código (+ perfil para admin) */}
      <div className="flex-shrink-0 w-40">
        <div className="flex items-center gap-1.5 mb-0.5 text-xs font-mono text-tinta-2 dark:text-slate-400">
          {tipo && <span className="font-semibold text-tinta dark:text-slate-200">{tipo}</span>}
          <span className="truncate" title={neg.licitacion_codigo}>{neg.licitacion_codigo}</span>
        </div>
        {isAdmin && (
          <span className="inline-flex items-center gap-1.5 text-xs text-tinta-2 dark:text-slate-400 max-w-full truncate" title={neg.usuario_nombre || neg.usuario_email}>
            <span style={{ background: col }} className="inline-flex items-center justify-center w-4 h-4 rounded-full text-white text-[8px] font-semibold flex-shrink-0">{iniciales}</span>
            <span className="truncate">{neg.usuario_nombre || neg.usuario_email}</span>
          </span>
        )}
      </div>

      {/* Nombre + organismo + pipeline/etiquetas */}
      <div className="flex-1 min-w-0">
        <p className="text-[13px] font-medium text-tinta dark:text-slate-100 truncate group-hover:text-marca transition-colors" title={neg.licitacion_nombre}>
          {neg.licitacion_nombre || neg.licitacion_codigo}
        </p>
        <div className="flex items-center gap-x-3 gap-y-0.5 mt-1 flex-wrap">
          <PipelineBadge estadoId={claveMostrada(neg)} />
          <EstadoMpBadge estado={neg.licitacion_estado} cierre={neg.licitacion_cierre} adjEsAdjudicada={neg.adj_es_adjudicada} adjGanamos={neg.adj_ganamos} />
          {neg.licitacion_organismo && (
            <span className="text-xs text-tinta-2 dark:text-slate-400 truncate max-w-[240px]" title={neg.licitacion_organismo}>{neg.licitacion_organismo}</span>
          )}
          {neg.etiquetas.slice(0, 2).map(et => (
            <span key={et.id} className="inline-flex items-center gap-1.5 text-xs text-tinta-2 dark:text-slate-300 flex-shrink-0">
              <span aria-hidden style={{ backgroundColor: et.color }} className="h-1.5 w-1.5 rounded-full" />{et.nombre}
            </span>
          ))}
        </div>
      </div>

      {/* Monto + cierre (fecha + hora Chile) */}
      <div className="flex-shrink-0 w-44 text-right hidden sm:block whitespace-nowrap">
        <p className="text-[13px] font-semibold text-tinta dark:text-slate-50 tabular-nums">{formatMonto(neg.licitacion_monto)}</p>
        {neg.monto_ofertado > 0 && <p className="text-xs text-tinta-2 dark:text-slate-400 tabular-nums">Ofertó {formatMonto(neg.monto_ofertado)}</p>}
        {neg.licitacion_cierre && (
          <p className="text-xs text-tinta-2 dark:text-slate-400 mt-0.5 tabular-nums">
            {new Date(neg.licitacion_cierre).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'short' }).replace('.', '')}
            {' · '}
            {new Date(neg.licitacion_cierre).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit' })}
            {cierre.texto && <span className="ml-1.5 font-medium" style={{ color: cierre.color }}>{cierre.texto}</span>}
          </p>
        )}
      </div>

      {/* Viabilidad + docs + semáforo de frescura */}
      <div className="flex-shrink-0 hidden @5xl:flex items-center justify-end gap-3 w-[280px] whitespace-nowrap">
        {viab && (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-tinta dark:text-slate-200 flex-shrink-0" title={`Viabilidad: ${viab.label}`}>
            <span style={{ background: viab.color }} className="w-1.5 h-1.5 rounded-full" />
            {viab.label}{viab.puntaje != null ? ` ${viab.puntaje}` : ''}
          </span>
        )}
        {neg.tiene_documentos ? (
          <span className="inline-flex items-center gap-1 text-xs text-tinta-2 dark:text-slate-400 flex-shrink-0">
            <FileText size={16} stroke={1.75} /> Docs
          </span>
        ) : null}
        {sem && (
          <span className={`inline-flex items-center gap-1.5 text-xs font-medium flex-shrink-0 ${sem.text}`}
            title={`${sem.dias} día${sem.dias === 1 ? '' : 's'} sin cambio de estado`}>
            <span style={{ background: sem.color }} className="w-1.5 h-1.5 rounded-full" />
            {sem.dias === 0 ? sem.etiqueta : `${sem.etiqueta} sin cambios`}
          </span>
        )}
      </div>

      {/* Acciones */}
      <div className="flex-shrink-0 flex items-center gap-1" onClick={e => e.preventDefault()}>
        <span className="inline-flex items-center gap-1 text-[13px] font-medium text-marca">
          Ver <ArrowRight size={16} stroke={1.75} />
        </span>
        {isAdmin && (
          <button onClick={e => { e.preventDefault(); onEliminar(neg.id); }}
            aria-label="Quitar de Negocios"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:text-urgente hover:bg-red-50 transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-red-950/40"
            title="Quitar de Negocios">
            <Trash2 size={16} stroke={1.75} />
          </button>
        )}
      </div>
    </Link>
  );
}

// ── Vista calendario (por fecha de cierre) ───────────────────────────────────────
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function VistaCalendario({ negocios, onAbrirDia }: { negocios: Negocio[]; onAbrirDia: (key: string) => void }) {
  const [mes, setMes] = useState(() => dayjs().startOf('month'));

  const porDia = useMemo(() => {
    const m = new Map<string, Negocio[]>();
    for (const n of negocios) {
      if (!n.licitacion_cierre) continue;
      const k = dayjs(n.licitacion_cierre).format('YYYY-MM-DD');
      (m.get(k) || m.set(k, []).get(k)!).push(n);
    }
    return m;
  }, [negocios]);

  const inicio = mes.startOf('month');
  const offset = (inicio.day() + 6) % 7; // lunes = 0
  const gridStart = inicio.subtract(offset, 'day');
  const dias = Array.from({ length: 42 }, (_, i) => gridStart.add(i, 'day'));
  const hoy = dayjs().format('YYYY-MM-DD');

  return (
    <div className="bg-white border border-linea rounded-xl p-5 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <div className="flex items-center justify-between mb-4">
        <button onClick={() => setMes(m => m.subtract(1, 'month'))} aria-label="Mes anterior" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-tinta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-slate-800"><ChevronLeft size={18} stroke={1.75} /></button>
        <span className="text-[15px] font-semibold text-tinta dark:text-slate-50">{MESES[mes.month()]} {mes.year()}</span>
        <button onClick={() => setMes(m => m.add(1, 'month'))} aria-label="Mes siguiente" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-tinta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-slate-800"><ChevronRight size={18} stroke={1.75} /></button>
      </div>
      <div className="grid grid-cols-7 gap-1 mb-1">
        {SEMANA.map(d => <div key={d} className="text-center text-xs font-medium text-tinta-2 dark:text-slate-400 py-1">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {dias.map(d => {
          const k = d.format('YYYY-MM-DD');
          const items = porDia.get(k) || [];
          const fueraMes = d.month() !== mes.month();
          const esHoy = k === hoy;
          return (
            <button key={k} disabled={items.length === 0} onClick={() => items.length && onAbrirDia(k)}
              className={`min-h-[70px] rounded-lg border p-1.5 text-left align-top transition-colors ${fueraMes ? 'bg-slate-50/40 border-transparent dark:bg-slate-950/30' : 'border-linea dark:border-slate-800'} ${items.length ? 'hover:border-teal-300 hover:bg-teal-50/50 dark:hover:bg-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60' : 'cursor-default'}`}>
              <div className="flex items-center justify-between">
                <span className={esHoy ? 'bg-marca text-white rounded-full w-6 h-6 inline-flex items-center justify-center text-xs font-semibold' : `text-xs tabular-nums ${fueraMes ? 'text-tinta-3' : 'text-tinta dark:text-slate-200'}`}>{d.date()}</span>
                {items.length > 0 && <span className="text-xs font-semibold text-marca tabular-nums">{items.length}</span>}
              </div>
              <div className="flex flex-wrap gap-1 mt-1.5">
                {items.slice(0, 6).map((n, i) => {
                  const estadoItem = normalizarEstado(n.estado_pipeline);
                  return (
                    <span key={i}
                      title={`${n.usuario_nombre || n.usuario_email}${estadoItem === 'DESCARTADA' ? ' · Descartada' : estadoItem === 'POSTULADA' ? ' · Postulada' : ''}`}
                      style={{ background: estadoItem === 'DESCARTADA' ? '#DC2626' : estadoItem === 'POSTULADA' ? '#059669' : colorUsuario(n.usuario_email || n.usuario_nombre) }}
                      className="w-2.5 h-2.5 rounded-full" />
                  );
                })}
                {items.length > 6 && <span className="text-xs text-tinta-2 leading-none self-center tabular-nums">+{items.length - 6}</span>}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Tarjeta de carga de trabajo por perfil (con mini-gráfico por tipo) ────────────
function CargaCard({ c, nombre, email, activo, isAdmin, onClick }: {
  c: Carga; nombre: string | null; email: string | null; activo: boolean; isAdmin: boolean; onClick: () => void;
}) {
  const col = colorUsuario(email || c.usuario_id);
  // Desglose por ESTADO del pipeline (Asignado, En proceso, ...) sobre las VIGENTES.
  const estados = Object.entries(c.porEstado || {})
    .map(([id, n]) => ({ id, n, cfg: getEstadoPipeline(id) }))
    .sort((a, b) => b.n - a.n);
  const colorEstado = (id: string) => getEstadoPipeline(id)?.color || '#94a3b8';
  return (
    <div
      onClick={isAdmin ? onClick : undefined}
      style={{ borderColor: activo ? col : undefined, borderWidth: activo ? 2 : 1, cursor: isAdmin ? 'pointer' : 'default' }}
      className={`bg-white rounded-lg border border-slate-200 p-3 ${isAdmin ? 'transition-shadow hover:shadow-sm' : ''}`}
    >
      <div className={`flex items-center justify-between gap-2 ${estados.length ? 'mb-2' : ''}`}>
        <div className="flex items-center gap-2 min-w-0">
          <span style={{ background: col }} className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-white text-[11px] font-semibold flex-shrink-0">
            {inicialesUsuario(nombre, email)}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{nombre || email || 'Tú'}</p>
            <p className="text-xs text-slate-400">
              vigentes
              {(c.vencidas ?? 0) > 0 && (
                <span> · <span className="text-amber-500">{c.vencidas} vencida{c.vencidas !== 1 ? 's' : ''}</span></span>
              )}
              {(c.descartadas ?? 0) > 0 && (
                <span> · <span className="text-rose-400">{c.descartadas} descartada{c.descartadas !== 1 ? 's' : ''}</span></span>
              )}
            </p>
          </div>
        </div>
        <span style={{ color: col }} className="text-2xl font-semibold tabular-nums flex-shrink-0 leading-none">{c.total}</span>
      </div>
      {estados.length > 0 && (
        <>
          <div className="flex h-2 rounded overflow-hidden">
            {estados.map(({ id, n }) => (
              <div key={id} style={{ width: `${(n / c.total) * 100}%`, background: colorEstado(id) }} />
            ))}
          </div>
          <div className="flex flex-wrap gap-2 mt-1.5">
            {estados.slice(0, 6).map(({ id, n, cfg }) => (
              <span key={id} className="inline-flex items-center gap-1 text-[10.5px] text-gray-600">
                <span style={{ background: colorEstado(id) }} className="w-2 h-2 rounded-sm flex-shrink-0" />
                <strong>{cfg?.label || id}</strong> {n}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── Slider de "Destacadas" — cierre de preguntas, nuevas asignaciones y adjudicadas ──
// Una sola tira horizontal con lo que más urge revisar. Usa SIEMPRE `negocios` (no la lista
// filtrada por búsqueda): esto debe verse pase lo que pase con los filtros activos. El permiso
// ya lo resuelve `/api/negocios` (admin = todos, perfil = solo los suyos), así que el mismo
// componente sirve para ambos: cada quien ve su propio conjunto sin lógica extra acá.
type TipoDestacada = 'preguntas' | 'nueva' | 'adjudicada';
interface Destacada { tipo: TipoDestacada; neg: Negocio }

// Mismo lenguaje visual que PipelineBadge/EstadoMpBadge (un color base + punto + texto,
// no íconos sueltos): así la tarjeta se siente parte de la app, no un componente aparte.
const DESTACADA_META: Record<TipoDestacada, { label: string; color: string }> = {
  preguntas:  { label: 'Preguntas cierran', color: '#dc2626' },
  nueva:      { label: 'Nueva asignación',  color: '#0d9488' },
  adjudicada: { label: 'Resultado MP',      color: '#059669' },
};

function DestacadaCard({ d, isAdmin }: { d: Destacada; isAdmin: boolean }) {
  const { neg, tipo } = d;
  const tipoCodigo = extractTipoFromCodigo(neg.licitacion_codigo || '');
  const col = colorUsuario(neg.usuario_email || neg.usuario_nombre);
  const m = DESTACADA_META[tipo];
  const diasPreguntas = tipo === 'preguntas' && neg.fecha_fin_preguntas
    ? Math.max(0, dayjs(neg.fecha_fin_preguntas).startOf('day').diff(dayjs().startOf('day'), 'day'))
    : null;
  const esAlerta = tipo === 'preguntas'; // cierre de preguntas: siempre dentro de 1-2 días → destaca

  return (
    <Link
      href={`/negocios/${neg.id}`}
      className={`flex-shrink-0 w-[230px] snap-start rounded-xl border p-3 hover:shadow-sm transition-all group ${
        esAlerta ? 'bg-red-50/40 border-red-200 hover:border-red-300' : 'bg-white border-slate-200 hover:border-teal-300'
      }`}
    >
      <div className="flex items-center justify-between gap-1 mb-1.5">
        <span style={{ color: m.color }} className="inline-flex items-center gap-1.5 text-xs font-semibold flex-shrink-0">
          <span style={{ backgroundColor: m.color }} className="w-1.5 h-1.5 rounded-full flex-shrink-0" />
          {m.label}
        </span>
        {tipoCodigo && <span className="text-xs font-mono text-slate-400 flex-shrink-0">{tipoCodigo}</span>}
      </div>
      <p className="text-[12px] font-semibold text-slate-800 line-clamp-2 leading-snug group-hover:text-teal-700 transition-colors" title={neg.licitacion_nombre}>
        {neg.licitacion_nombre || neg.licitacion_codigo}
      </p>
      {neg.licitacion_organismo && (
        <p className="text-[10px] text-slate-400 truncate mt-1">{neg.licitacion_organismo}</p>
      )}
      <div className="mt-2 pt-2 border-t border-slate-50 flex items-center justify-between gap-1.5 min-h-[18px]">
        {tipo === 'preguntas' && neg.fecha_fin_preguntas && (
          <span className={`text-[10px] font-semibold flex items-center gap-1 ${diasPreguntas !== null && diasPreguntas <= 1 ? 'text-red-600' : 'text-amber-600'}`}>
            <Clock size={10} />
            {dayjs(neg.fecha_fin_preguntas).format('DD/MM HH:mm')}
            {diasPreguntas !== null && ` (${diasPreguntas === 0 ? 'hoy' : `${diasPreguntas}d`})`}
          </span>
        )}
        {tipo === 'nueva' && neg.created_at && (
          <span className="text-[10px] text-slate-400">Asignada {dayjs(neg.created_at).format('DD/MM')}</span>
        )}
        {tipo === 'adjudicada' && (
          <EstadoMpBadge estado={neg.licitacion_estado} cierre={neg.licitacion_cierre} adjEsAdjudicada={neg.adj_es_adjudicada} adjGanamos={neg.adj_ganamos} />
        )}
        {isAdmin && (
          <span style={{ background: col }} className="ml-auto inline-flex items-center justify-center w-4 h-4 rounded-full text-white text-[8px] font-semibold flex-shrink-0" title={neg.usuario_nombre || neg.usuario_email}>
            {inicialesUsuario(neg.usuario_nombre, neg.usuario_email)}
          </span>
        )}
      </div>
    </Link>
  );
}

function DestacadasSlider({ items, isAdmin }: { items: Destacada[]; isAdmin: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pausadoRef = useRef(false);
  const scrollBy = (dx: number) => scrollRef.current?.scrollBy({ left: dx, behavior: 'smooth' });

  // Avance automático: cada ~4s desliza una tarjeta a la derecha; al llegar al final vuelve
  // suavemente al inicio (loop). Se pausa mientras el mouse está encima, para poder leer o
  // hacer clic sin que la tarjeta se mueva bajo el cursor.
  const ANCHO_TARJETA = 246; // 230px de tarjeta + 16px de gap
  useEffect(() => {
    if (items.length <= 1) return;
    const id = setInterval(() => {
      const el = scrollRef.current;
      if (!el || pausadoRef.current) return;
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 4) return; // caben todas: nada que desplazar
      if (el.scrollLeft >= maxScroll - 4) el.scrollTo({ left: 0, behavior: 'smooth' });
      else el.scrollBy({ left: ANCHO_TARJETA, behavior: 'smooth' });
    }, 4000);
    return () => clearInterval(id);
  }, [items.length]);

  if (items.length === 0) return null;
  return (
    <div className="mb-5">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-gray-400 font-semibold">Destacadas</span>
        <div className="hidden sm:flex items-center gap-1">
          <button onClick={() => scrollBy(-ANCHO_TARJETA)} aria-label="Desplazar a la izquierda" className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <ChevronLeft size={16} />
          </button>
          <button onClick={() => scrollBy(ANCHO_TARJETA)} aria-label="Desplazar a la derecha" className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <div
        ref={scrollRef}
        onMouseEnter={() => { pausadoRef.current = true; }}
        onMouseLeave={() => { pausadoRef.current = false; }}
        className="destacadas-scroll flex gap-3 overflow-x-auto snap-x snap-mandatory"
      >
        {items.map(d => <DestacadaCard key={`${d.tipo}-${d.neg.id}`} d={d} isAdmin={isAdmin} />)}
      </div>
      <style jsx>{`
        .destacadas-scroll { scrollbar-width: none; -ms-overflow-style: none; }
        .destacadas-scroll::-webkit-scrollbar { display: none; }
      `}</style>
    </div>
  );
}

// Clave de sessionStorage: persiste los filtros para que al volver de un negocio
// (o de una licitación) el panel conserve búsqueda, vista y filtros aplicados.
// v2: los filtros de estado/tipo/líneas pasaron de un valor a MÚLTIPLES (arrays).
const SS_NEG_FILTROS = 'negocios:filtros:v2';

// Filtro de SELECCIÓN MÚLTIPLE (dropdown con checkboxes). Reemplaza al <select> de un solo valor:
// permite marcar varios estados/tipos/líneas a la vez. Cierra al hacer clic fuera.
function MultiSelect({ label, options, selected, onChange }: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const cerrar = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, [open]);
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]);
  const n = selected.length;
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen(o => !o)}
        className={`flex items-center gap-1.5 px-3 py-2 border rounded-lg text-sm outline-none transition-colors ${n ? 'border-teal-300 bg-teal-50 text-teal-700 font-semibold' : 'border-slate-200 text-slate-600 hover:border-slate-400'}`}>
        {label}
        {n > 0 && <span className="text-[11px] font-semibold bg-teal-700 text-white rounded-full px-1.5 leading-5">{n}</span>}
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 min-w-[210px] max-h-72 overflow-auto bg-white border border-slate-200 rounded-lg shadow-lg p-1">
          {options.length === 0 ? (
            <p className="text-xs text-slate-400 px-2 py-1.5">Sin opciones</p>
          ) : options.map(o => {
            const on = selected.includes(o.value);
            return (
              <button key={o.value} type="button" onClick={() => toggle(o.value)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-50 text-sm text-left">
                <span className={`w-4 h-4 flex-shrink-0 rounded border flex items-center justify-center ${on ? 'bg-teal-700 border-teal-700' : 'border-slate-300'}`}>
                  {on && <Check size={11} className="text-white" />}
                </span>
                <span className="text-slate-700">{o.label}</span>
              </button>
            );
          })}
          {n > 0 && (
            <button type="button" onClick={() => onChange([])}
              className="w-full text-left text-[11px] text-red-500 hover:bg-red-50 rounded-md px-2 py-1.5 mt-0.5">
              Limpiar selección
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── Mini tarjeta para el calendario semanal ──────────────────────────────────
function NegocioMiniCard({ neg, onClick }: { neg: Negocio; onClick: () => void }) {
  const col    = colorUsuario(neg.usuario_email || neg.usuario_nombre);
  const descartada = (neg.estado_pipeline || '') === 'DESCARTADA';
  const postulada = (neg.estado_pipeline || '') === 'POSTULADA';
  const viab     = viabilidadDe(neg);
  const iniciales = inicialesUsuario(neg.usuario_nombre, neg.usuario_email);
  const nombrePerfil = neg.usuario_nombre || neg.usuario_email || '';
  // Semáforo de frescura: tiempo sin cambio de estado (no aplica a descartadas). Siempre visible;
  // el mismo día se muestra en horas.
  const sem = !descartada ? semaforoRevision(neg.updated_at) : null;
  // Urgencia en días de CALENDARIO (antes Math.ceil sobre ms: "cierra hoy 15:00" salía como "1d").
  let urg: { texto: string; cls: string } | null = null;
  if (neg.licitacion_cierre) {
    const d = diasCalendarioChile(neg.licitacion_cierre) ?? 0;
    if (new Date(neg.licitacion_cierre).getTime() < Date.now()) urg = { texto: 'Cerrada', cls: 'text-slate-400' };
    else if (d <= 0) urg = { texto: 'Hoy', cls: 'text-red-600' };
    else if (d === 1) urg = { texto: 'Mañana', cls: 'text-red-600' };
    else if (d <= 3) urg = { texto: `${d} días`, cls: 'text-amber-600' };
    else urg = { texto: `${d} días`, cls: 'text-slate-500' };
  }
  const montoVisible = neg.licitacion_monto != null && neg.licitacion_monto > 0;
  let textoSem = '';
  if (sem) {
    const horas = neg.updated_at ? dayjs().diff(dayjs(neg.updated_at), 'hour') : 0;
    textoSem = sem.dias > 0
      ? `${sem.etiqueta} sin cambios de etapa`
      : horas < 1 ? 'Cambio de etapa hace menos de 1 h' : `${horas} h sin cambios de etapa`;
  }
  // Tinte de la tarjeta = color de la etapa del pipeline (suave, para que el texto se lea igual).
  const colorEtapa = getEstadoPipeline(claveMostrada(neg))?.color || '#94a3b8';

  return (
    <button
      onClick={onClick}
      aria-label={`Ver detalle de ${neg.licitacion_codigo}: ${neg.licitacion_nombre || ''}`}
      style={{ '--etapa': colorEtapa } as React.CSSProperties}
      className="group w-full text-left rounded-xl border px-3.5 py-3 shadow-sm transition-all duration-150 hover:shadow-md hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 dark:bg-[color-mix(in_srgb,var(--etapa)_12%,#17191f)] dark:border-[color-mix(in_srgb,var(--etapa)_32%,#17191f)] bg-[color-mix(in_srgb,var(--etapa)_8%,white)] border-[color-mix(in_srgb,var(--etapa)_28%,white)] hover:bg-[color-mix(in_srgb,var(--etapa)_12%,white)] hover:border-[color-mix(in_srgb,var(--etapa)_45%,white)]"
    >
      {/* Cierre: hora + urgencia; responsable (único color de identidad) a la derecha */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-shrink-0">
          <span className="text-sm font-semibold tabular-nums leading-none text-slate-900">
            {neg.licitacion_cierre ? dayjs(neg.licitacion_cierre).format('HH:mm') : '—'}
          </span>
          {descartada ? (
            <span className="text-xs font-semibold text-red-700">Descartada</span>
          ) : postulada ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><Check size={13} /> Postulada</span>
          ) : urg && (
            <span className={`text-xs font-semibold ${urg.cls}`}>{urg.texto}</span>
          )}
        </div>
        <span className="flex items-center justify-end gap-1.5 min-w-0 flex-1" title={nombrePerfil}>
          <span className="text-xs font-medium text-slate-600 truncate">{nombrePerfil}</span>
          <span style={{ background: col }} className="w-[22px] h-[22px] rounded-full flex items-center justify-center text-white text-[9.5px] font-semibold flex-shrink-0">
            {iniciales}
          </span>
        </span>
      </div>

      <p className="mt-2 text-[13px] font-medium leading-snug text-slate-900 line-clamp-2 group-hover:text-teal-700 transition-colors" title={neg.licitacion_nombre}>
        {neg.licitacion_nombre || neg.licitacion_codigo}
      </p>
      <p className="mt-1 text-xs text-slate-400 truncate" title={neg.licitacion_organismo || neg.licitacion_codigo}>
        <span className="font-mono">{neg.licitacion_codigo}</span>
        {neg.licitacion_organismo ? ` · ${neg.licitacion_organismo}` : ''}
      </p>

      {/* Datos rotulados: cada valor dice qué es */}
      <dl className="mt-3 pt-3 border-t border-[color-mix(in_srgb,var(--etapa)_22%,white)] grid grid-cols-2 gap-x-3 gap-y-2">
        <div>
          <dt className="text-[11px] text-slate-500">Etapa</dt>
          <dd className="mt-0.5"><PipelineBadge estadoId={claveMostrada(neg)} /></dd>
        </div>
        {viab && (
          <div>
            <dt className="text-[11px] text-slate-500">Viabilidad</dt>
            <dd className="mt-0.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700" title={`Viabilidad: ${viab.label}`}>
              <span aria-hidden style={{ background: viab.color }} className="w-1.5 h-1.5 rounded-full" />{viab.label}
            </dd>
          </div>
        )}
        {montoVisible && (
          <div>
            <dt className="text-[11px] text-slate-500">Monto</dt>
            <dd className="mt-0.5 text-xs font-semibold tabular-nums text-slate-800">{formatMonto(neg.licitacion_monto)}</dd>
          </div>
        )}
        {neg.tiene_documentos ? (
          <div>
            <dt className="text-[11px] text-slate-500">Documentos</dt>
            <dd className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-slate-700" title="Tiene documentos descargados">
              <FileText size={12} className="text-slate-400" /> Descargados
            </dd>
          </div>
        ) : null}
        <div className="col-span-2 empty:hidden">
          <EstadoMpBadge rotulo estado={neg.licitacion_estado} cierre={neg.licitacion_cierre} adjEsAdjudicada={neg.adj_es_adjudicada} adjGanamos={neg.adj_ganamos} />
        </div>
        {sem && (
          <div className="col-span-2">
            <dt className="sr-only">Actividad</dt>
            <dd className={`inline-flex items-center gap-1.5 text-xs font-semibold ${sem.text}`}
              title={neg.updated_at ? `Último cambio: ${dayjs(neg.updated_at).format('DD/MM/YYYY HH:mm')}` : undefined}>
              <span aria-hidden style={{ background: sem.color }} className="w-1.5 h-1.5 rounded-full" />
              {textoSem}
            </dd>
          </div>
        )}
      </dl>
    </button>
  );
}

// ── Modal de detalle para el calendario semanal ───────────────────────────────
interface NegocioDetalle {
  licitacion_descripcion?: string | null;
  viabilidad_informe?: { resumen?: string; recomendacion?: string; ventaja_competitiva?: string; riesgos?: string[] } | null;
  viabilidad_area?: string | null;
  documentos?: { nombre_archivo: string; url_local?: string; url_original?: string; size_bytes?: number; categoria?: string }[];
  total_documentos?: number;
}

function NegocioDetalleModal({ negocio: neg, isAdmin, onClose }: { negocio: Negocio; isAdmin: boolean; onClose: () => void }) {
  const [extra, setExtra]       = useState<NegocioDetalle | null>(null);
  const [loadingEx, setLoadingEx] = useState(true);

  useEffect(() => {
    fetch(`/api/negocios/${neg.id}`)
      .then(r => r.json())
      .then(d => { if (d.success) setExtra(d.negocio); })
      .catch(() => {})
      .finally(() => setLoadingEx(false));
  }, [neg.id]);

  // Escape cierra (el clic fuera ya está en el overlay).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tipo   = extractTipoFromCodigo(neg.licitacion_codigo || '');
  const col    = colorUsuario(neg.usuario_email || neg.usuario_nombre);
  const cierre = neg.licitacion_cierre ? dayjs(neg.licitacion_cierre) : null;
  const dias   = cierre ? diasCalendarioChile(neg.licitacion_cierre) : null;
  const e = getEstadoPipeline(claveMostrada(neg));
  const viab = viabilidadDe(neg);
  const inf  = extra?.viabilidad_informe;

  // Urgencia en días de calendario: Hoy, Mañana o el día de la semana.
  const cierreTexto = !cierre || dias === null ? null
    : dias < 0 ? 'Vencida'
    : dias === 0 ? 'Hoy'
    : dias === 1 ? 'Mañana'
    : cierre.toDate().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric' });
  const cierreColor = dias === null || dias < 0 ? 'text-slate-400' : dias <= 1 ? 'text-urgente' : dias <= 3 ? 'text-alerta' : '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog" aria-modal="true" aria-label={neg.licitacion_nombre || 'Detalle del negocio'}>
      <div className="bg-white dark:bg-slate-900 border border-linea dark:border-slate-800 rounded-xl shadow-flotante w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden" onClick={ev => ev.stopPropagation()}>
        {/* Encabezado */}
        <div className="flex items-start gap-3 px-5 pt-5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-x-2.5 gap-y-1 flex-wrap text-xs text-tinta-2 dark:text-slate-400">
              <span className="font-mono">{neg.licitacion_codigo}</span>
              {tipo && <span>{tipo}</span>}
              {e && <Estado color={e.color}><span className="text-tinta dark:text-slate-200">{e.label}</span></Estado>}
            </div>
            <h3 className="mt-1.5 text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100 leading-snug line-clamp-2">
              {neg.licitacion_nombre || neg.licitacion_codigo}
            </h3>
            {(neg.licitacion_organismo || neg.licitacion_region) && (
              <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400 truncate">
                {[neg.licitacion_organismo, neg.licitacion_region].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <button onClick={onClose} aria-label="Cerrar" className="flex-shrink-0 -mr-1 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 transition-colors duration-150">
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto px-5 pb-5">
          {/* Datos clave */}
          <Datos columnas={3}>
            {cierreTexto && cierre && (
              <Dato rotulo="Cierre">
                <span className={`capitalize ${cierreColor}`}>{cierreTexto}</span>
                <span className="text-tinta-2 dark:text-slate-400 font-normal"> · {cierre.toDate().toLocaleDateString('es-CL', { day: 'numeric', month: 'short' })}</span>
              </Dato>
            )}
            {neg.licitacion_monto != null && neg.licitacion_monto > 0 && <Dato rotulo="Presupuesto">{formatMonto(neg.licitacion_monto)}</Dato>}
            {neg.monto_ofertado > 0 && <Dato rotulo="Ofertado">{formatMonto(neg.monto_ofertado)}</Dato>}
            {!loadingEx && extra && <Dato rotulo="Documentos">{extra.total_documentos ? `${extra.total_documentos} descargados` : 'Sin descargar'}</Dato>}
            {isAdmin && (neg.usuario_nombre || neg.usuario_email) && (
              <Dato rotulo="Responsable">
                <span className="inline-flex items-center gap-1.5">
                  <span style={{ background: col }} className="w-4 h-4 rounded-full flex items-center justify-center text-white text-[8px] font-semibold flex-shrink-0">
                    {inicialesUsuario(neg.usuario_nombre, neg.usuario_email)}
                  </span>
                  {neg.usuario_nombre || neg.usuario_email}
                </span>
              </Dato>
            )}
          </Datos>

          {/* Viabilidad: nivel, medidor y lo esencial del análisis */}
          {viab && (
            <div className="mt-4 rounded-xl border border-linea dark:border-slate-800 p-4">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[11px] text-tinta-2/80 dark:text-slate-400">Viabilidad{extra?.viabilidad_area ? ` · ${extra.viabilidad_area.toLowerCase()}` : ''}</p>
                <p className="text-lg font-semibold tracking-tight leading-none" style={{ color: viab.color }}>
                  {viab.label}
                  {viab.puntaje != null && <span className="ml-1.5 text-xs font-medium text-slate-400 tabular-nums">{viab.puntaje}/100</span>}
                </p>
              </div>
              {viab.tramos > 0 && (
                <div className="mt-2.5 grid grid-cols-7 gap-1" aria-hidden>
                  {Array.from({ length: 7 }, (_, k) => (
                    <span key={k} className={`h-1.5 rounded-full ${k < viab.tramos ? '' : 'bg-slate-100 dark:bg-slate-800'}`}
                      style={k < viab.tramos ? { background: viab.color } : undefined} />
                  ))}
                </div>
              )}
              {loadingEx && !inf && (
                <div className="mt-3 space-y-1.5" aria-label="Cargando análisis">
                  <div className="h-3 rounded bg-slate-100 dark:bg-slate-800" />
                  <div className="h-3 w-2/3 rounded bg-slate-100 dark:bg-slate-800" />
                </div>
              )}
              {inf?.resumen && (
                <p className="mt-3 text-[13px] text-tinta dark:text-slate-200 leading-relaxed line-clamp-2" title={inf.resumen}>{inf.resumen}</p>
              )}
              {inf?.recomendacion && (
                <p className="mt-2.5 pt-2.5 border-t border-linea/80 dark:border-slate-800 text-[13px] text-tinta-2 dark:text-slate-300 leading-relaxed line-clamp-2" title={inf.recomendacion}>
                  <span className="font-medium text-tinta dark:text-slate-100">Recomendación: </span>{inf.recomendacion}
                </p>
              )}
              {inf?.riesgos && inf.riesgos.length > 0 && (
                <p className="mt-2 text-xs text-urgente">
                  {inf.riesgos.length} {inf.riesgos.length === 1 ? 'riesgo identificado' : 'riesgos identificados'} · detalle en el negocio
                </p>
              )}
            </div>
          )}

          {/* Etiquetas */}
          {neg.etiquetas.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-tinta-2 dark:text-slate-300">
              {neg.etiquetas.map(et => <Estado key={et.id} color={et.color}>{et.nombre}</Estado>)}
            </div>
          )}
        </div>

        {/* Pie */}
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-linea dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900">
          <Boton variante="fantasma" tamano="sm" onClick={onClose}>Cerrar</Boton>
          <Link
            href={`/negocios/${neg.id}`}
            className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-marca hover:bg-marca-fuerte text-white text-[13px] font-medium shadow-tarjeta transition-colors duration-150 ease-lk active:translate-y-px"
            onClick={onClose}
          >
            Abrir negocio <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    </div>
  );
}

// ── Vista calendario semanal ──────────────────────────────────────────────────
function VistaSemana({ negocios, onAbrirNegocio }: { negocios: Negocio[]; onAbrirNegocio: (n: Negocio) => void }) {
  const [semana, setSemana] = useState<Date>(() => {
    const now = new Date();
    const day = now.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diff);
    monday.setHours(0, 0, 0, 0);
    return monday;
  });

  const dias = useMemo(() => Array.from({ length: 5 }, (_, i) => {
    const d = new Date(semana);
    d.setDate(semana.getDate() + i);
    return d;
  }), [semana]);

  const fmtKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const porDia = useMemo(() => {
    const m = new Map<string, Negocio[]>();
    for (const n of negocios) {
      if (!n.licitacion_cierre) continue;
      const k = fmtKey(new Date(n.licitacion_cierre));
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(n);
    }
    return m;
  }, [negocios]);

  const hoyKey  = fmtKey(new Date());
  const prevSem = () => { const d = new Date(semana); d.setDate(d.getDate() - 7); setSemana(d); };
  const nextSem = () => { const d = new Date(semana); d.setDate(d.getDate() + 7); setSemana(d); };

  const DIAS_NOMBRES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
  const totalSem = dias.reduce((acc, d) => acc + (porDia.get(fmtKey(d))?.length || 0), 0);

  return (
    <div>
      {/* Navegación */}
      <div className="flex items-center justify-between mb-4 bg-white border border-slate-200 rounded-xl px-4 py-3">
        <button onClick={prevSem} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition-colors" title="Semana anterior">
          <ChevronLeft size={18} />
        </button>
        <div className="text-center">
          <p className="text-[13px] font-semibold text-slate-800">
            {dias[0].toLocaleDateString('es-CL', { day: 'numeric', month: 'long' })} — {dias[4].toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          {totalSem > 0 && (
            <p className="text-[11px] text-slate-400 mt-0.5">{totalSem} cierre{totalSem !== 1 ? 's' : ''} esta semana</p>
          )}
        </div>
        <button onClick={nextSem} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition-colors" title="Semana siguiente">
          <ChevronRight size={18} />
        </button>
      </div>

      {/* Grid 5 columnas */}
      <div className="grid grid-cols-5 gap-3">
        {dias.map((dia, i) => {
          const k     = fmtKey(dia);
          const items = porDia.get(k) || [];
          const esHoy = k === hoyKey;

          return (
            <div key={k} className={`rounded-xl border flex flex-col ${esHoy ? 'border-teal-300 bg-teal-50/20' : 'border-slate-200 bg-white'}`}>
              {/* Header día */}
              <div className={`px-3 py-2.5 border-b flex-shrink-0 ${esHoy ? 'border-teal-200 bg-teal-50/50' : 'border-slate-100'}`}>
                <p className="text-xs text-slate-500">{DIAS_NOMBRES[i]}</p>
                <div className="flex items-baseline justify-between">
                  <p className={`text-lg font-semibold leading-tight ${esHoy ? 'text-teal-700' : 'text-slate-800'}`}>
                    {dia.getDate()}
                    <span className="text-[10px] font-normal text-slate-400 ml-1">
                      {dia.toLocaleDateString('es-CL', { month: 'short' })}
                    </span>
                  </p>
                  {items.length > 0 && (
                    <span className={`text-xs font-semibold tabular-nums ${esHoy ? 'text-teal-700' : 'text-slate-500'}`}>
                      {items.length}
                    </span>
                  )}
                </div>
              </div>

              {/* Licitaciones del día */}
              <div className="p-2 space-y-2.5 flex-1 min-h-[180px] bg-slate-50/70 rounded-b-xl">
                {items.length === 0 ? (
                  <p className="text-[10px] text-slate-300 text-center pt-6">Sin cierres</p>
                ) : (
                  items.map((n, i) => (
                    <div key={n.id} className="stagger-item" style={{ '--stagger-i': Math.min(i, 8) } as React.CSSProperties}>
                      <NegocioMiniCard neg={n} onClick={() => onAbrirNegocio(n)} />
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Página principal ──────────────────────────────────────────────────────────
function NegociosContent() {
  const { usuario } = useSession();
  const confirmar = useConfirm();
  const toast = useToast();
  const isAdmin = usuario?.rol === 'admin';

  const [negocios, setNegocios]     = useState<Negocio[]>([]);
  const [usuarios, setUsuarios]     = useState<Usuario[]>([]);
  const [etiquetas, setEtiquetas]   = useState<Etiqueta[]>([]);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState<string | null>(null);
  const [search, setSearch]         = useState('');
  // Filtro por perfil/usuario: SELECCIÓN MÚLTIPLE por email (cliente). El admin carga todos
  // los negocios y filtra aquí, así compone con el resto de filtros y con el exportador.
  const [filtroUsuarios, setFiltroUsuarios] = useState<string[]>([]);
  // La API solo manda la lista de personas a quien puede ver negocios ajenos (admin o permiso).
  const veEquipo = usuarios.length > 0;
  const [filtroEtiqueta, setFiltroEtiqueta] = useState<string[]>([]);
  const [filtroTipo, setFiltroTipo]         = useState<string[]>([]);
  const [filtroEstado, setFiltroEstado]     = useState<string[]>([]);
  const [filtroRegion, setFiltroRegion]     = useState<string[]>([]);
  // Rango por FECHA DE CIERRE (YYYY-MM-DD; '' = sin límite).
  const [filtroFechaDesde, setFiltroFechaDesde] = useState('');
  const [filtroFechaHasta, setFiltroFechaHasta] = useState('');
  const [showModal, setShowModal]       = useState(false);
  const [vista, setVista]               = useState<'lista' | 'calendario' | 'semana'>('semana');
  // Orden de la vista LISTA por fecha de cierre: false = próxima a cerrar primero (asc).
  const [ordenCierreDesc, setOrdenCierreDesc] = useState(false);
  const [carga, setCarga]               = useState<Carga[]>([]);
  const [diaSel, setDiaSel]             = useState<string | null>(null);
  const [negocioModal, setNegocioModal] = useState<Negocio | null>(null);
  const [yaActualizado, setYaActualizado] = useState(false);
  const [filtrosOpen, setFiltrosOpen]   = useState(false);
  const [exportando, setExportando]     = useState(false);
  // Refresco de estados MP en curso (badge sutil "actualizando…"; no bloquea la vista).
  const [refrescandoEstados, setRefrescandoEstados] = useState(false);
  // Hidratado = ya restauramos los filtros guardados; evita persistir el default antes.
  const [hidratado, setHidratado]       = useState(false);

  // Restaurar filtros guardados al montar (persisten al volver de un negocio/licitación).
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(SS_NEG_FILTROS);
      if (raw) {
        const f = JSON.parse(raw);
        if (typeof f.search === 'string')        setSearch(f.search);
        if (Array.isArray(f.filtroUsuarios)) setFiltroUsuarios(f.filtroUsuarios.map(String));
        if (Array.isArray(f.filtroEtiqueta)) setFiltroEtiqueta(f.filtroEtiqueta.map(String));
        if (Array.isArray(f.filtroTipo))     setFiltroTipo(f.filtroTipo.map(String));
        if (Array.isArray(f.filtroEstado))   setFiltroEstado(f.filtroEstado.map(String));
        if (Array.isArray(f.filtroRegion))   setFiltroRegion(f.filtroRegion.map(String));
        if (typeof f.filtroFechaDesde === 'string') setFiltroFechaDesde(f.filtroFechaDesde);
        if (typeof f.filtroFechaHasta === 'string') setFiltroFechaHasta(f.filtroFechaHasta);
        if (f.vista === 'lista' || f.vista === 'calendario' || f.vista === 'semana') setVista(f.vista);
        if (typeof f.ordenCierreDesc === 'boolean') setOrdenCierreDesc(f.ordenCierreDesc);
      }
    } catch { /* sin persistencia */ }

    // Filtros que vienen en la URL (p. ej. desde un gráfico del Dashboard: /negocios?estado=PERDIDA&analista=correo).
    // Si la URL trae alguno, MANDA sobre lo guardado: se parte de cero para que la lista sea exactamente la pedida.
    //   estado   → ids de etapa separados por coma (ASIGNADO, EN_PROCESO, PERDIDA…); solo se aceptan los que existen
    //   analista → correos separados por coma
    //   vista    → lista | semana | calendario (con `estado` y sin `vista` se abre en lista: el calendario esconde las resueltas)
    try {
      const p = new URLSearchParams(window.location.search);
      const lista = (k: string) => (p.get(k) || '').split(',').map(s => s.trim()).filter(Boolean);
      const estados = lista('estado').map(e => e === ETAPA_SIN_POSTULAR.id ? e : normalizarEstado(e)).filter(e => [...ESTADOS_PIPELINE, ETAPA_SIN_POSTULAR].some(x => x.id === e));
      const analistas = lista('analista');
      const vistaUrl = p.get('vista');
      if (estados.length || analistas.length) {
        setSearch(''); setFiltroEtiqueta([]); setFiltroTipo([]); setFiltroRegion([]);
        setFiltroFechaDesde(''); setFiltroFechaHasta('');
        setFiltroEstado(estados);
        setFiltroUsuarios(analistas);
        setVista(vistaUrl === 'semana' || vistaUrl === 'calendario' || vistaUrl === 'lista' ? vistaUrl : 'lista');
        setFiltrosOpen(true); // el panel abierto muestra qué filtros están puestos
      } else if (vistaUrl === 'semana' || vistaUrl === 'calendario' || vistaUrl === 'lista') {
        setVista(vistaUrl);
      }
    } catch { /* URL sin parámetros válidos */ }
    setHidratado(true);
  }, []);

  // Persistir los filtros cada vez que cambian (después de hidratar, para no pisar lo guardado).
  useEffect(() => {
    if (!hidratado) return;
    try {
      sessionStorage.setItem(SS_NEG_FILTROS, JSON.stringify({ search, filtroUsuarios, filtroEtiqueta, filtroTipo, filtroEstado, filtroRegion, filtroFechaDesde, filtroFechaHasta, vista, ordenCierreDesc }));
    } catch { /* cuota llena */ }
  }, [hidratado, search, filtroUsuarios, filtroEtiqueta, filtroTipo, filtroEstado, filtroRegion, filtroFechaDesde, filtroFechaHasta, vista, ordenCierreDesc]);

  const cargar = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      // Se cargan TODOS los negocios visibles según el rol (admin = todos); el filtro por
      // perfil es en cliente (multi-select) para que componga con el resto de filtros.
      const [negRes, etRes] = await Promise.all([
        fetch('/api/negocios'),
        fetch('/api/etiquetas'),
      ]);
      const negData = await negRes.json();
      const etData = await etRes.json();
      if (!negData.success) throw new Error(negData.error);
      setNegocios(negData.negocios || []);
      setUsuarios(negData.usuarios || []);
      setCarga(negData.carga || []);
      if (etData.success) setEtiquetas(etData.etiquetas || []);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
      setYaActualizado(true);
    }
  }, []);

  // Solo cargar DESPUÉS de restaurar los filtros guardados. Si no, al montar se dispara
  // una carga con el filtro vacío (todos) y otra con el filtro restaurado (filtrados): la
  // primera puede resolver última y pisar a la segunda → se ven "todos" con el filtro
  // marcado. Esperar a `hidratado` deja una sola carga, ya con el filtro correcto.
  useEffect(() => { if (hidratado) cargar(); }, [cargar, hidratado]);

  // Refresco AUTORITATIVO de estados desde la API de MP para las asignadas vivas — SOLO manual
  // (botón "Actualizar"). Jala Cerrada/Desierta/Adjudicada/Revocada/Suspendida y, si hubo cambios,
  // recarga en silencio para pintar los badges. Best-effort: si MP no responde, la vista sigue
  // con lo cacheado.
  //
  // (sep-2026, auditoría de tiempo real): antes esto TAMBIÉN se disparaba solo con abrir /negocios
  // (acotado a 1 vez cada 2h por navegador) — y esa llamada notifica (campana+correo) en cada
  // transición real que encuentra. El dueño fue explícito: ninguna consulta a MP, y menos una que
  // puede avisar, puede depender de que alguien abra una pantalla. El barrido automático de 5 min
  // (estados-asignadas, vía scheduler.mjs) ya cubre exactamente este mismo universo — este botón
  // queda solo para un pull manual explícito, cuando alguien quiere el dato al instante sin
  // esperar el próximo tick del cron.
  const refrescarEstadosMP = useCallback(async () => {
    if (refrescandoEstados) return;
    setRefrescandoEstados(true);
    try {
      const res = await fetch('/api/negocios/refrescar-estados', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data?.success && (data.actualizadas ?? 0) > 0) {
        await cargar(true); // recarga silenciosa: los badges cambian sin parpadeo de "Cargando…"
      }
    } catch { /* nunca bloquea la vista */ }
    finally { setRefrescandoEstados(false); }
  }, [cargar, refrescandoEstados]);

  const eliminar = async (id: number) => {
    const ok = await confirmar({
      titulo: '¿Quitar esta licitación?',
      mensaje: 'Se quitará del panel de negocios. Podrás volver a asignarla después.',
      confirmarLabel: 'Quitar',
      peligro: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/negocios/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setNegocios(prev => prev.filter(n => n.id !== id));
      toast.info('Licitación removida del panel');
    } catch {
      toast.error('No se pudo quitar la licitación');
    }
  };

  const negociosFiltrados = useMemo(() => {
    const q = search.toLowerCase();
    return negocios.filter(n => {
      const matchSearch = q === '' ||
        n.licitacion_nombre?.toLowerCase().includes(q) ||
        n.licitacion_codigo?.toLowerCase().includes(q) ||
        n.licitacion_organismo?.toLowerCase().includes(q);
      const matchEt = filtroEtiqueta.length === 0 ||
        n.etiquetas.some(e => filtroEtiqueta.includes(String(e.id)));
      const tipoDelCodigo = extractTipoFromCodigo(n.licitacion_codigo || '');
      const matchTipo = filtroTipo.length === 0 || filtroTipo.includes(tipoDelCodigo);
      // REVOCADA (Revocada/Desierta en MP) queda invisible en el listado: solo aparece si se filtra
      // explícitamente por ese estado.
      const matchEstado = filtroEstado.length === 0
        ? !(n.estado_pipeline === 'REVOCADA' || n.estado_pipeline === 'DESIERTA')
        : filtroEstado.includes(etapaDe(n));
      const matchUsuario = filtroUsuarios.length === 0 || (!!n.usuario_email && filtroUsuarios.includes(n.usuario_email));
      const matchRegion = filtroRegion.length === 0 || (!!n.licitacion_region && filtroRegion.includes(n.licitacion_region));
      // Rango por fecha de cierre (inclusive). Sin cierre → se excluye si hay filtro de fecha.
      const cierre = n.licitacion_cierre ? dayjs(n.licitacion_cierre) : null;
      const matchDesde = !filtroFechaDesde || (!!cierre && !cierre.isBefore(dayjs(filtroFechaDesde), 'day'));
      const matchHasta = !filtroFechaHasta || (!!cierre && !cierre.isAfter(dayjs(filtroFechaHasta), 'day'));
      return matchSearch && matchEt && matchTipo && matchEstado && matchUsuario && matchRegion && matchDesde && matchHasta;
    });
  }, [negocios, search, filtroEtiqueta, filtroTipo, filtroEstado, filtroUsuarios, filtroRegion, filtroFechaDesde, filtroFechaHasta]);

  // VIGENTES: para el calendario/semana solo interesan las que siguen "vivas": cierre no
  // vencido y sin resolver (fuera descartadas, postuladas, adjudicadas y ya vencidas).
  const negociosVigentes = useMemo(() => {
    const ahora = Date.now();
    return negociosFiltrados.filter(n => {
      const estado = n.estado_pipeline || 'ASIGNADO';
      if (RESUELTOS_NEGOCIO.has(estado)) return false;
      const cierreMs = n.licitacion_cierre ? new Date(n.licitacion_cierre).getTime() : NaN;
      if (!Number.isNaN(cierreMs) && cierreMs < ahora) return false; // vencida
      return true;
    });
  }, [negociosFiltrados]);

  // CALENDARIO (semana/mes): las VIGENTES + las POSTULADAS. Las postuladas ya se ofertaron
  // (no son trabajo pendiente), pero el usuario quiere VERLAS en el calendario por su fecha de
  // cierre; entran aunque estén vencidas (la oferta se hace antes del cierre). El resto de
  // resueltas (descartada/adjudicada/perdida) sigue fuera. La vista LISTA las muestra todas.
  const negociosCalendario = useMemo(() => {
    const ahora = Date.now();
    return negociosFiltrados.filter(n => {
      const estado = n.estado_pipeline || 'ASIGNADO';
      if (estado === 'POSTULADA') return !!n.licitacion_cierre; // postuladas SÍ, con fecha de cierre
      if (RESUELTOS_NEGOCIO.has(estado)) return false;
      const cierreMs = n.licitacion_cierre ? new Date(n.licitacion_cierre).getTime() : NaN;
      if (!Number.isNaN(cierreMs) && cierreMs < ahora) return false; // vencida
      return true;
    });
  }, [negociosFiltrados]);

  // LISTA: ordena por fecha de cierre. Por defecto la más próxima a cerrar primero (asc);
  // el botón invierte a la que cierra más lejos primero (desc). Las sin cierre van al final.
  const negociosLista = useMemo(() => {
    const arr = [...negociosFiltrados];
    arr.sort((a, b) => {
      const ta = a.licitacion_cierre ? new Date(a.licitacion_cierre).getTime() : NaN;
      const tb = b.licitacion_cierre ? new Date(b.licitacion_cierre).getTime() : NaN;
      const na = Number.isNaN(ta), nb = Number.isNaN(tb);
      if (na && nb) return 0;
      if (na) return 1;   // sin cierre siempre al final
      if (nb) return -1;
      return ordenCierreDesc ? tb - ta : ta - tb;
    });
    return arr;
  }, [negociosFiltrados, ordenCierreDesc]);

  // ── Destacadas (slider) — SIEMPRE sobre `negocios` completo (no `negociosFiltrados`): tiene
  // que verse pase lo que pase con la búsqueda/filtros activos. Prioridad pedida por el usuario:
  // 1) cierre de preguntas próximo (lo más urgente), 2) nuevas asignaciones (unas pocas),
  // 3) adjudicadas (si hay alguna). Un negocio no se repite: si ya entró por preguntas, no
  // vuelve a aparecer como "nueva" aunque también califique.
  const destacadas = useMemo<Destacada[]>(() => {
    const ahora = Date.now();
    const usados = new Set<number>();
    const out: Destacada[] = [];

    // Alerta: SOLO cuando el cierre de preguntas está a 1-2 días (48h) — antes de eso no urge
    // y después ya no sirve de nada avisar. Ventana angosta a propósito, pedida por el usuario.
    const VENTANA_ALERTA_MS = 2 * 86400000;
    const conPreguntas = negocios
      .filter(n => {
        if (normalizarEstado(n.estado_pipeline) === 'DESCARTADA' || !n.fecha_fin_preguntas) return false;
        const faltan = new Date(n.fecha_fin_preguntas).getTime() - ahora;
        return faltan >= 0 && faltan <= VENTANA_ALERTA_MS;
      })
      .sort((a, b) => new Date(a.fecha_fin_preguntas!).getTime() - new Date(b.fecha_fin_preguntas!).getTime())
      .slice(0, 8);
    for (const n of conPreguntas) { out.push({ tipo: 'preguntas', neg: n }); usados.add(n.id); }

    // Unas pocas (no todas): para que no le gane espacio a las alertas de preguntas.
    const recienAsignadas = negocios
      .filter(n => !usados.has(n.id) && n.created_at && dayjs().diff(dayjs(n.created_at), 'day') <= 7)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 3);
    for (const n of recienAsignadas) { out.push({ tipo: 'nueva', neg: n }); usados.add(n.id); }

    const adjudicadas = negocios
      .filter(n => !usados.has(n.id) && n.adj_es_adjudicada === 1)
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .slice(0, 5);
    for (const n of adjudicadas) { out.push({ tipo: 'adjudicada', neg: n }); usados.add(n.id); }

    return out;
  }, [negocios]);

  // ── Exportar Excel ────────────────────────────────────────────────────────────
  // Exporta la VISTA ACTUAL (negociosLista: respeta búsqueda y TODOS los filtros activos
  // —etiqueta, tipo, estado, usuario, región, rango de cierre— y sale en el mismo orden por
  // cierre que la lista en pantalla). Una fila por licitación. Incluye el estado EFECTIVO de
  // MP (Publicada vencida → Cerrada).
  const exportarExcel = async () => {
    if (exportando) return;
    if (negociosLista.length === 0) {
      toast.error('No hay licitaciones para exportar', 'Ajusta o limpia los filtros e inténtalo de nuevo.');
      return;
    }
    setExportando(true);
    try {
      const XLSX = await import('xlsx');
      // Una fila por licitación, ya ordenada por día de cierre (pedido del usuario 18-ago-2026):
      // las del mismo día quedan juntas y las sin cierre al final. Se ordena ANTES de armar las
      // filas porque las fechas del Excel son fechas reales (no texto ordenable).
      const ordenadas = ordenarPorFecha(negociosLista,
        n => fechaHoraParaExcel(n.licitacion_cierre).iso, n => fechaHoraParaExcel(n.licitacion_cierre).hora);
      const filas = ordenadas.map(n => {
        // Fecha (dd-mm-aaaa, fecha real de Excel) y hora en columnas SEPARADAS — ver app/lib/exportar-fechas.ts.
        const cierre = fechaHoraParaExcel(n.licitacion_cierre);
        const apertura = fechaHoraParaExcel(n.apertura_detectada_en);
        const preguntas = fechaHoraParaExcel(n.fecha_fin_preguntas);
        const asignada = fechaHoraParaExcel(n.created_at);
        const postulada = fechaHoraParaExcel(n.postulada_en);
        const adjudicacion = fechaHoraParaExcel(n.adj_fecha_adjudicacion);
        const actualizada = fechaHoraParaExcel(n.updated_at);
        return ({
        'Código':            n.licitacion_codigo,
        'Nombre':            n.licitacion_nombre || '',
        'Organismo':         n.licitacion_organismo || '',
        'Tipo':              extractTipoFromCodigo(n.licitacion_codigo || '') || '',
        'Estado MP':         estadoEfectivoNombre(n.licitacion_estado, n.licitacion_cierre) || '',
        // Resultado del ACTA (adjudicacion_cache, por RUT). El "Estado MP" dice si el proceso se
        // adjudicó/quedó desierto; esta columna dice si ganamos NOSOTROS. Vacía mientras MP no publica.
        'Resultado MP':      n.adj_es_adjudicada ? (n.adj_ganamos ? 'Ganada' : 'Adjudicada a terceros') : '',
        // Apertura del acto: la detecta el poller del portal, no la API. Es lo que se pidió poder
        // filtrar en el Excel junto con el estado (Cerrada / Desierta / Adjudicada / …).
        'Aperturada':        n.aperturada ? 'Sí' : 'No',
        'Apertura detectada (fecha)': apertura.fecha,
        'Apertura detectada (hora)':  apertura.hora,
        'Estado gestión':    getEstadoPipeline(claveMostrada(n))?.label || n.estado_pipeline || '',
        'Viabilidad':        viabilidadDe(n)?.label ?? (n.viabilidad_semaforo || ''),
        'Score viabilidad':  n.viabilidad_score ?? '',
        'Tiene documentos':  n.tiene_documentos ? 'Sí' : 'No',
        'Monto (CLP)':       n.licitacion_monto ?? '',
        'Monto ofertado':    n.monto_ofertado ?? '',
        'Monto adjudicado a nosotros': n.adj_monto_nuestro ?? '',
        'Asignada (fecha)':  asignada.fecha,
        'Fin de preguntas (fecha)': preguntas.fecha,
        'Fin de preguntas (hora)':  preguntas.hora,
        'Cierre (fecha)':    cierre.fecha,
        'Cierre (hora)':     cierre.hora,
        'Postulada (fecha)': postulada.fecha,
        'Postulada (hora)':  postulada.hora,
        'Fecha adjudicación': adjudicacion.fecha,
        'Última actualización (fecha)': actualizada.fecha,
        'Región':            n.licitacion_region || '',
        'Líneas de negocio': (n.etiquetas || []).map(e => e.nombre).join(', '),
        'Asignada a':        n.usuario_nombre || n.usuario_email || '',
        'Empresa':           n.empresa_nombre || '',
        'URL':               `https://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=${encodeURIComponent(n.licitacion_codigo)}`,
      });
      });
      const ws = hojaDeFilas(XLSX, filas);
      // Anchos en el MISMO orden que las claves de `filas` (si se agrega una columna, va también aquí).
      ws['!cols'] = [
        { wch: 18 }, { wch: 48 }, { wch: 30 }, { wch: 8 },  { wch: 12 },  // código…estado MP
        { wch: 22 }, { wch: 11 }, { wch: 20 }, { wch: 20 },               // resultado, aperturada, apertura detectada
        { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 12 },               // estado gestión, viabilidad, score, documentos
        { wch: 16 }, { wch: 16 }, { wch: 22 },                            // montos
        { wch: 16 }, { wch: 20 }, { wch: 20 }, { wch: 16 }, { wch: 16 },  // asignada, preguntas, cierre, postulada (fecha/hora)
        { wch: 20 }, { wch: 24 }, { wch: 22 }, { wch: 28 }, { wch: 22 }, { wch: 28 }, { wch: 60 },  // adjudicación…URL
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Negocios');
      const hoy = new Date().toLocaleDateString('es-CL').replace(/\//g, '-');
      XLSX.writeFile(wb, `negocios-${hoy}.xlsx`, { cellDates: true });
      toast.success(`Exportadas ${filas.length} ${filas.length !== 1 ? 'licitaciones' : 'licitación'}`, 'Se descargó el Excel con los filtros actuales.');
    } catch (e) {
      console.error('[negocios] exportar Excel falló:', e);
      toast.error('No se pudo exportar el Excel', String((e as any)?.message || e));
    } finally {
      setExportando(false);
    }
  };

  // Tipos presentes (para el select de filtro), en orden canónico.
  const tiposPresentes = useMemo(() => {
    const s = new Set<string>();
    for (const n of negocios) { const t = extractTipoFromCodigo(n.licitacion_codigo || ''); if (t) s.add(t); }
    return TIPOS_FILTRO.filter(t => s.has(t));
  }, [negocios]);

  // Regiones presentes (para el filtro múltiple de región).
  const regionesPresentes = useMemo(() => {
    const s = new Set<string>();
    for (const n of negocios) { if (n.licitacion_region) s.add(n.licitacion_region); }
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'es'));
  }, [negocios]);

  const ESTADO_COLOR: Record<string, string> = {
    'Publicada': 'bg-green-100 text-green-700',
    'Adjudicada': 'bg-blue-100 text-teal-700',
    'Cerrada': 'bg-slate-100 text-gray-500',
  };

  // Licitaciones que cierran el día seleccionado (para el modal del calendario).
  const itemsDia = diaSel
    ? negociosFiltrados.filter(n => n.licitacion_cierre && dayjs(n.licitacion_cierre).format('YYYY-MM-DD') === diaSel)
    : [];

  return (
    <AppLayout breadcrumb={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Negocios' }]}>
      <div className="@container p-4 sm:p-6 lg:p-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-semibold text-gray-900 flex items-center gap-2">
              <Briefcase size={24} className="text-teal-700" /> Negocios
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">
              {loading ? 'Cargando...' : `${negociosFiltrados.length} licitacion${negociosFiltrados.length !== 1 ? 'es' : ''} asignada${negociosFiltrados.length !== 1 ? 's' : ''}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={async () => { setYaActualizado(false); await cargar(); refrescarEstadosMP(); }}
              disabled={loading || refrescandoEstados}
              title="Recargar y consultar Mercado Público (Cerrada/Desierta/Adjudicada/Revocada) para las asignadas"
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold transition-all ${
                loading || refrescandoEstados ? 'bg-slate-100 text-slate-400 cursor-not-allowed' :
                yaActualizado ? 'bg-red-50 border border-red-200 text-red-600 hover:bg-red-100' :
                'bg-emerald-600 text-white hover:bg-emerald-500 shadow-sm'
              }`}
            >
              <RefreshCw size={14} className={loading || refrescandoEstados ? 'animate-spin' : ''} />
              {loading ? 'Cargando…' : refrescandoEstados ? 'Estados MP…' : yaActualizado ? 'Actualizado ✓' : 'Actualizar'}
            </button>
            <button
              onClick={exportarExcel}
              disabled={exportando}
              title="Exportar a Excel las licitaciones con los filtros actuales"
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {exportando ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              Exportar
            </button>
            {isAdmin && (
              <button
                onClick={() => setShowModal(true)}
                className="flex items-center gap-2 px-4 py-2 bg-teal-700 text-white rounded-lg text-sm font-medium hover:bg-teal-800 transition-colors"
              >
                <Plus size={15} /> Asignar licitación
              </button>
            )}
          </div>
        </div>

        {/* Destacadas: cierre de preguntas próximo + nuevas asignaciones + adjudicadas */}
        <DestacadasSlider items={destacadas} isAdmin={isAdmin} />

        {/* Carga de trabajo por perfil (recuadros con mini-gráfico por tipo) */}
        {carga.length > 0 && (
          <div className="mb-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-gray-400 font-semibold">
                {veEquipo ? 'Carga de trabajo por perfil' : 'Tu carga de trabajo'}
              </span>
              {veEquipo && filtroUsuarios.length > 0 && (
                <button onClick={() => setFiltroUsuarios([])} className="text-xs text-teal-700 hover:underline font-semibold">Ver todos</button>
              )}
            </div>
            <div className="grid grid-cols-1 @xl:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4 gap-3">
              {carga.map(c => {
                const nombre = c.nombre || (c.usuario_id === usuario?.id ? usuario?.nombre : null) || null;
                const email  = c.email  || (c.usuario_id === usuario?.id ? usuario?.email  : null) || null;
                const activo = !!email && filtroUsuarios.includes(email);
                return (
                  <CargaCard
                    key={c.usuario_id} c={c} nombre={nombre} email={email}
                    activo={activo} isAdmin={veEquipo}
                    onClick={() => { if (!email) return; setFiltroUsuarios(prev => prev.includes(email) ? prev.filter(x => x !== email) : [...prev, email]); }}
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* Barra de herramientas: vistas + filtros */}
        <div className="mb-4 space-y-2">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            {/* Selector de vista */}
            <Pestanas id="vista-negocios" valor={vista} onCambio={setVista}
              opciones={[
                { valor: 'semana', etiqueta: 'Semana' },
                { valor: 'lista', etiqueta: 'Lista' },
                { valor: 'calendario', etiqueta: 'Mes' },
              ]} />

            {/* Orden por fecha de cierre (solo vista lista) */}
            {vista === 'lista' && (
              <Boton
                onClick={() => setOrdenCierreDesc(v => !v)}
                title={ordenCierreDesc ? 'Ordenado: cierra más lejos primero — clic para invertir' : 'Ordenado: próxima a cerrar primero — clic para invertir'}
                icono={ordenCierreDesc ? <ArrowDownWideNarrow size={16} stroke={1.75} /> : <ArrowUpNarrowWide size={16} stroke={1.75} />}
              >
                Cierre: {ordenCierreDesc ? 'más lejano' : 'más próximo'}
              </Boton>
            )}

            {/* Filtros toggle + limpiar */}
            <div className="flex items-center gap-2">
              {(search || filtroUsuarios.length || filtroEtiqueta.length || filtroTipo.length || filtroEstado.length || filtroRegion.length || filtroFechaDesde || filtroFechaHasta) ? (
                <Boton
                  variante="fantasma"
                  onClick={() => { setSearch(''); setFiltroUsuarios([]); setFiltroEtiqueta([]); setFiltroTipo([]); setFiltroEstado([]); setFiltroRegion([]); setFiltroFechaDesde(''); setFiltroFechaHasta(''); }}
                  icono={<X size={16} stroke={1.75} />}
                >
                  Limpiar filtros
                </Boton>
              ) : null}
              <Boton
                onClick={() => setFiltrosOpen(v => !v)}
                aria-expanded={filtrosOpen}
                className={filtrosOpen ? '!border-marca !bg-marca-suave !text-marca' : ''}
                icono={<SlidersHorizontal size={16} stroke={1.75} />}
              >
                Filtros
                <ChevronDown size={16} stroke={1.75} className={`transition-transform ${filtrosOpen ? 'rotate-180' : ''}`} />
              </Boton>
            </div>
          </div>

          {/* Panel de filtros colapsable */}
          {filtrosOpen && (
            <div className="bg-white border border-linea rounded-xl p-3 shadow-tarjeta flex flex-wrap gap-2 dark:bg-slate-900 dark:border-slate-800">
              <div className="relative">
                <Search size={16} stroke={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Buscar..."
                  aria-label="Buscar" className="h-9 pl-9 pr-3 border border-linea rounded-lg text-sm text-tinta placeholder:text-tinta-3 outline-none focus-visible:ring-2 focus-visible:ring-marca/60 w-48 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              {veEquipo && (
                <MultiSelect
                  label={filtroUsuarios.length ? 'Perfiles' : 'Todos los perfiles'}
                  options={usuarios.map(u => ({ value: u.email, label: u.nombre || u.email }))}
                  selected={filtroUsuarios}
                  onChange={setFiltroUsuarios}
                />
              )}
              {etiquetas.length > 0 && (
                <MultiSelect
                  label={filtroEtiqueta.length ? 'Líneas' : 'Todas las líneas'}
                  options={etiquetas.map(e => ({ value: String(e.id), label: e.nombre }))}
                  selected={filtroEtiqueta}
                  onChange={setFiltroEtiqueta}
                />
              )}
              <MultiSelect
                label={filtroTipo.length ? 'Tipos' : 'Todos los tipos'}
                options={tiposPresentes.map(t => ({ value: t, label: `${t} · ${getTipoLicitacion(t)?.label || t}` }))}
                selected={filtroTipo}
                onChange={setFiltroTipo}
              />
              <MultiSelect
                label={filtroEstado.length ? 'Estados' : 'Todos los estados'}
                options={[...ESTADOS_PIPELINE, ETAPA_SIN_POSTULAR].map(e => ({ value: e.id, label: e.label }))}
                selected={filtroEstado}
                onChange={setFiltroEstado}
              />
              {regionesPresentes.length > 0 && (
                <MultiSelect
                  label={filtroRegion.length ? 'Regiones' : 'Todas las regiones'}
                  options={regionesPresentes.map(r => ({ value: r, label: r }))}
                  selected={filtroRegion}
                  onChange={setFiltroRegion}
                />
              )}
              {/* Rango por fecha de cierre */}
              <div className="flex items-center gap-1.5 h-9 border border-linea rounded-lg px-2.5 dark:border-slate-700">
                <Calendar size={16} stroke={1.75} className="text-slate-400 flex-shrink-0" />
                <span className="text-[13px] text-tinta-2 dark:text-slate-400">Cierre</span>
                <input type="date" value={filtroFechaDesde} onChange={e => setFiltroFechaDesde(e.target.value)}
                  max={filtroFechaHasta || undefined}
                  className="text-[13px] text-tinta dark:text-slate-100 bg-transparent outline-none w-[118px]" title="Cierre desde" aria-label="Cierre desde" />
                <span className="text-tinta-3">–</span>
                <input type="date" value={filtroFechaHasta} onChange={e => setFiltroFechaHasta(e.target.value)}
                  min={filtroFechaDesde || undefined}
                  className="text-[13px] text-tinta dark:text-slate-100 bg-transparent outline-none w-[118px]" title="Cierre hasta" aria-label="Cierre hasta" />
                {(filtroFechaDesde || filtroFechaHasta) && (
                  <button onClick={() => { setFiltroFechaDesde(''); setFiltroFechaHasta(''); }}
                    title="Quitar rango de fecha" aria-label="Quitar rango de fecha" className="text-slate-400 hover:text-urgente flex-shrink-0"><X size={16} stroke={1.75} /></button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4">
            <Banner variante="error" accion={{ label: 'Reintentar', onClick: () => cargar() }}>{error}</Banner>
          </div>
        )}

        {/* Tabla */}
        {!loading && !error && (
          negociosFiltrados.length === 0 ? (
            <Vacio icono={<Briefcase size={28} stroke={1.75} />}
              titulo={search || filtroEtiqueta.length || filtroTipo.length || filtroEstado.length ? 'Sin resultados' : 'No hay licitaciones asignadas'}
              texto={search || filtroEtiqueta.length || filtroTipo.length || filtroEstado.length
                ? 'Cambia o quita los filtros para ver más licitaciones.'
                : isAdmin ? 'Usa «Asignar licitación» para agregar un proyecto al panel.' : 'El administrador aún no te ha asignado licitaciones.'} />
          ) : vista === 'semana' ? (
            /* ── Vista calendario semanal (vigentes + postuladas) ── */
            <VistaSemana negocios={negociosCalendario} onAbrirNegocio={setNegocioModal} />
          ) : vista === 'calendario' ? (
            /* ── Vista calendario mensual (vigentes + postuladas) ── */
            <VistaCalendario negocios={negociosCalendario} onAbrirDia={setDiaSel} />
          ) : (
            <div className="space-y-2">
              {negociosLista.map(neg => (
                <NegocioListItem key={neg.id} neg={neg} isAdmin={isAdmin} onEliminar={eliminar} />
              ))}
            </div>
          )
        )}

        {/* Skeleton loading */}
        {loading && (
          <div className="space-y-2">
            {[1, 2, 3, 4].map(i => <Esqueleto key={i} className="h-[72px] rounded-xl" />)}
          </div>
        )}
      </div>

      {/* Modal del día del calendario */}
      {!!diaSel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl shadow-flotante w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-linea dark:border-slate-800 flex-shrink-0">
              <p className="text-[15px] font-semibold text-tinta dark:text-slate-50">
                Cierres del {dayjs(diaSel).format('DD/MM/YYYY')}
                <span className="text-sm font-normal text-tinta-2 dark:text-slate-400 ml-2">· {itemsDia.length} {itemsDia.length !== 1 ? 'licitaciones' : 'licitación'}</span>
              </p>
              <button onClick={() => setDiaSel(null)} aria-label="Cerrar" className="flex h-8 w-8 items-center justify-center hover:bg-slate-100 rounded-lg text-slate-400 transition-colors dark:hover:bg-slate-800">
                <X size={18} stroke={1.75} />
              </button>
            </div>
            <div className="overflow-y-auto p-4 space-y-2">
              {itemsDia.map(neg => {
                const col = colorUsuario(neg.usuario_email || neg.usuario_nombre);
                const tipo = extractTipoFromCodigo(neg.licitacion_codigo || '');
                return (
                  <div key={neg.id} className="bg-white border border-linea rounded-xl p-3.5 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 mb-1.5">
                          <span className="text-xs font-mono text-tinta-2 dark:text-slate-400">{neg.licitacion_codigo}</span>
                          {tipo && <span className="text-xs font-semibold text-tinta dark:text-slate-200">{tipo}</span>}
                          <PipelineBadge estadoId={claveMostrada(neg)} />
                          <EstadoMpBadge estado={neg.licitacion_estado} cierre={neg.licitacion_cierre} />
                        </div>
                        <p className="text-sm font-medium text-tinta dark:text-slate-100 line-clamp-2">{neg.licitacion_nombre || 'Sin nombre'}</p>
                        {neg.licitacion_organismo && <p className="text-xs text-tinta-2 dark:text-slate-400 truncate mt-0.5">{neg.licitacion_organismo}</p>}
                        <div className="flex items-center gap-3 mt-1.5">
                          <span className="text-xs font-semibold text-tinta dark:text-slate-100 tabular-nums">{formatMonto(neg.licitacion_monto)}</span>
                          {isAdmin && (
                            <span className="flex items-center gap-1 text-xs text-tinta-2 dark:text-slate-400">
                              <span style={{ background: col }} className="inline-flex items-center justify-center w-4 h-4 rounded-full text-white text-[8px] font-semibold">
                                {inicialesUsuario(neg.usuario_nombre, neg.usuario_email)}
                              </span>
                              {neg.usuario_nombre || neg.usuario_email}
                            </span>
                          )}
                        </div>
                      </div>
                      <Link href={`/negocios/${neg.id}`} onClick={() => setDiaSel(null)}
                        className="flex-shrink-0 flex items-center gap-1 h-8 text-[13px] px-3 bg-marca text-white rounded-lg font-medium hover:bg-marca-fuerte transition-colors shadow-tarjeta">
                        Entrar <ArrowRight size={16} stroke={1.75} />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {negocioModal && (
        <NegocioDetalleModal negocio={negocioModal} isAdmin={isAdmin} onClose={() => setNegocioModal(null)} />
      )}

      {isAdmin && (
        <ModalAsignar
          open={showModal}
          onClose={() => setShowModal(false)}
          onSuccess={() => cargar()}
          usuarios={usuarios}
          etiquetas={etiquetas}
        />
      )}
    </AppLayout>
  );
}

export default function NegociosPage() {
  return <Suspense><NegociosContent /></Suspense>;
}

