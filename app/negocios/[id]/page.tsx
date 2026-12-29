'use client';

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AppLayout }  from '@/app/components/AppLayout';
import { useToast }   from '@/app/components/ui/toast';
import { Banner } from '@/app/components/ui/Banner';
import { Modal } from '@/app/components/ui/Modal';
import { useCambiosAjenos } from '@/app/lib/use-cambios-ajenos';
import { useSession, tieneModulo } from '@/app/lib/session-context';
import { ModuloBloqueadoPanel } from '@/app/components/ModuloBloqueadoPanel';
import { ViabilidadIAPanel as ViabilidadIAPanelCliente } from '@/app/components/cv/viabilidad/ViabilidadIAPanel';
import { getEstadoPipeline, esGanado, tieneResultado, normalizarEstado, claveVisibleDeNegocio } from '@/app/lib/pipeline';
import { esClaveEtapa } from '@/app/lib/etapas-core';
import { useEtapasPropias } from '@/app/lib/use-etapas-propias';
import { estadoEfectivoCodigo, estadoEfectivoNombre } from '@/app/lib/estado-mp';

// Colores del badge de estado de Mercado Público (por código efectivo).
const ESTADO_MP_STYLE: Record<number, { bg: string; color: string; border: string }> = {
  5:  { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' }, // Publicada
  6:  { bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' }, // Cerrada
  7:  { bg: '#ffedd5', color: '#c2410c', border: '#fed7aa' }, // Desierta
  8:  { bg: '#ccfbf1', color: '#0f766e', border: '#99f6e4' }, // Adjudicada
  18: { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca' }, // Revocada
  19: { bg: '#fef9c3', color: '#a16207', border: '#fde68a' }, // Suspendida
};
import { ViabilidadIAPanel } from '@/app/licitacion/[codigo]/sections/ViabilidadIAPanel';
import { FranjaNivel, KpisClave } from '@/app/licitacion/[codigo]/sections/VistaViabilidadPro';
import { InteligenciaSection } from '@/app/licitacion/[codigo]/sections/InteligenciaSection';
import { DocumentosSection } from '@/app/licitacion/[codigo]/sections/DocumentosSection';
import { CriteriosSection } from '@/app/licitacion/[codigo]/sections/CriteriosSection';
import { PreguntasSection } from '@/app/licitacion/[codigo]/sections/PreguntasSection';
import { ResultadoSection } from '@/app/licitacion/[codigo]/sections/ResultadoSection';
import { MarcaReadjudicada, InsigniaReadjudicada } from './MarcaReadjudicada';
import { ComentariosSection } from '@/app/licitacion/[codigo]/sections/ComentariosSection';
import { esUrlAnalizable } from '@/app/licitacion/[codigo]/utils';
import { Oportunidad } from '@/app/types/search.types';
import { ResumenNegocio } from './ResumenNegocio';
import { HeaderNegocioV2, UxV2Ctx, useUxV2 } from './uxV2';
import { GuiaNegocio } from './GuiaNegocio';
import { IR_AL_PASO, SUBIR_AL_AUDITOR } from '@/app/components/ChatFlotante';
import type { DestinoPaso } from '@/app/lib/negocio-siguiente-paso';
import { FechasNegocio } from './FechasNegocio';
import { GestionAside } from './GestionAside';
import { MenuNegocioLateral, construirNavSeccionesNegocio, useFlujoNegocio, SeccionTabs } from '@/app/components/MenuNegocioLateral';
import OfertasCompetencia from '@/app/components/OfertasCompetencia';
import DocumentosCompetencia from '@/app/components/DocumentosCompetencia'; //Nueva pestaña de Documentos de Competencia en la sección de negocios
import { InformacionComercialSection } from './InformacionComercialSection';
import { useCosteoFlotante } from '@/app/components/CosteoFlotanteContext';
import { AuditorOpcionesPanel } from './AuditorOpcionesPanel';
import { PrePostulacionPanel } from './PrePostulacionPanel';
import { EmpresaPostulacionCard } from './EmpresaPostulacionCard';
import { PostulacionPanel } from './PostulacionPanel';
import { PaqueteMercadoPublicoCard } from './PaqueteMercadoPublicoCard';
import { ResumenAuditorPanel } from './ResumenAuditorPanel';
import { SelectorLineasOferta } from './SelectorLineasOferta';
import { tieneInformacionComercial } from '@/app/lib/checklist-comercial';
import { registrarVerSeccion } from '@/app/lib/actividad-cliente';
import { PASOS_VIABILIDAD } from '@/app/lib/viabilidad-pasos';
import { abrirPasoViabilidad, usePasosVistos } from '@/app/lib/use-pasos-viabilidad';
import { ReclamosOrganismo } from '@/app/components/ui/ReclamosOrganismo';
import { IconArrowLeft as ArrowLeft, IconCalendar as Calendar, IconCurrencyDollar as DollarSign, IconTag as Tag, IconLoader2 as Loader2, IconAlertCircle as AlertCircle, IconFileText as FileText, IconX as X, IconPackage as Package, IconHash as Hash, IconClock as Clock, IconDownload as Download, IconRobot as Bot, IconBrain as Brain, IconRefresh as RefreshCw, IconChartBar as BarChart3, IconBook2 as BookOpen, IconTrendingUp as TrendingUp, IconCircleCheck as CheckCircle, IconUpload as Upload, IconFiles as Files, IconShieldExclamation as ShieldAlert, IconAward as Award, IconTool as Wrench, IconShoppingCart as ShoppingCart, IconArrowUpRight as ArrowUpRight, IconBuilding as Building2, IconCalculator as Calculator } from '@tabler/icons-react';

// ── Tipos ──────────────────────────────────────────────────────────────────────
interface Etiqueta { id: number; nombre: string; color: string; }

interface Negocio {
  id:                   number;
  licitacion_codigo:    string;
  licitacion_nombre:    string;
  licitacion_organismo: string;
  licitacion_monto:     number | null;
  licitacion_cierre:    string | null;
  licitacion_estado:    string | null;
  licitacion_tipo:      string | null;
  licitacion_region:    string | null;
  licitacion_descripcion: string | null;
  estado_pipeline:      string | null;
  etapa_clave?:         string | null;   // etapa PROPIA de la empresa que se muestra (E<id>)
  monto_ofertado:       number;
  empresa_id:           number | null;
  empresa_nombre:       string | null;
  asignado_a:           number;
  usuario_nombre:       string;
  usuario_email:        string;
  admin_nombre:         string | null;
  etiquetas:            Etiqueta[];
  aperturada?:          number;   // 1 si el poller del portal ya detectó la apertura
  created_at:           string;
  updated_at:           string;
}

interface LicitacionRaw {
  Codigo:                  string;
  Nombre:                  string;
  Descripcion:             string;
  Estado:                  string;
  EstadoNombre:            string;
  FechaPublicacion:        string;
  FechaCierre:             string;
  FechaCreacion?:          string;
  FechaAdjudicacion?:      string;
  FechaInicioPreguntas?:   string;
  FechaFinPreguntas?:      string;
  FechaPublicacionRespuestas?: string;
  FechaAperturaTecnica?:   string;
  FechaAperturaEconomica?: string;
  FechaEstimadaAdjudicacion?: string;
  FechaVisitaTerreno?:     string;
  FechaEntregaAntecedentes?: string;
  Organismo:               string;
  NombreUnidad?:           string;
  RutOrganismo?:           string;
  DireccionUnidad?:        string;
  ComunaUnidad?:           string;
  Region:                  string;
  MontoEstimado?:          number;
  Moneda?:                 string;
  Tipo?:                   string;
  TipoConvocatoria?:       string;
  DiasCierreLicitacion?:   number;
  Items:  Array<{
    CodigoProducto:   string;
    NombreProducto:   string;
    Descripcion?:     string;
    Cantidad:         number;
    Unidad:           string;
  }>;
  Url: string;
}

interface DocumentoLocal {
  nombre: string;
  url: string;
  url_local?: string;
  size?: number;
  ya_descargado?: boolean;
  fecha?: string;
  categoria?: string;
  subcategoria?: string;
  origen_manual?: boolean;
}

interface AnalisisIA {
  presupuesto: { monto: number; moneda: string } | null;
  plazoEjecucionDias: number | null;
  plazoEntregaDias?: number | null;
  modalidadAdjudicacion?: string | null;
  tipoContrato?: string | null;
  lugarEntrega?: string | null;
  criteriosEvaluacion: Array<{ nombre: string; ponderacion: number; tipo?: string; descripcion?: string; formula?: string }>;
  especificacionesTecnicas?: Array<{ item: string; descripcion: string; cantidad?: number; unidad?: string; requisitosMinimos?: string }>;
  documentosAPresenter?: string[];
  requisitos: {
    administrativos?: string[];
    tecnicos?: string[];
    economicos?: string[];
    habilitantes?: string[];
    prohibiciones?: string[];
  } | null;
  garantias: Array<{ tipo: string; porcentaje?: number; montoFijo?: number; momento?: string; devolucion?: string; plazo?: string }>;
  multas: Array<{ concepto: string; valor: string; unidad?: string }>;
  contacto?: { nombre?: string; cargo?: string; email?: string; telefono?: string } | null;
  resumenBasesAdmin?: {
    objeto: string;
    plazo_contrato: string | null;
    modalidad_pago: string | null;
    forma_pago: string | null;
    garantias_exigidas: string[];
    causales_rechazo: string[];
    cronograma: Array<{ etapa: string; fecha: string }>;
    condiciones_contrato: string[];
    penalidades_resumen: string | null;
  } | null;
  resumenBasesTecnicas?: {
    descripcion_general: string;
    alcance: string;
    entregables: string[];
    estandares_calidad: string[];
    condiciones_entrega: string | null;
    requisitos_tecnicos_oferente: string[];
    lugar_ejecucion: string | null;
  } | null;
  analisisExperto: {
    resumenEjecutivo?: string;
    puntosCriticos?: string[];
    oportunidades?: string[];
    riesgosDetectados?: string[];
    recomendaciones?: string[];
    ventajasCompetitivas?: string[];
    aspectosNegociables?: string[];
    complejidad?: string;
    atractivo?: string;
  } | null;
  documentoAnalizado: string | null;
  modelo: string | null;
  actualizado: string;
}

type Seccion = 'resumen' | 'resultado' | 'viabilidad' | 'criterios' | 'fechas' | 'items' | 'documentos' | 'analisis' | 'preguntas' | 'competencia' | 'documentos_competencia' | 'comentarios' | 'costeo' | 'comercial' | 'auditor_compra' | 'prepostulacion' | 'postulacion' | 'resumen_auditor' | 'auditor_anexos' | 'compras';

// ── Helpers ────────────────────────────────────────────────────────────────────
function getFileIcon(nombre: string) {
  const ext = nombre.split('.').pop()?.toLowerCase();
  const icons: Record<string, string> = {
    pdf: '📄', zip: '📦', rar: '📦', doc: '📝', docx: '📝',
    xls: '📊', xlsx: '📊', png: '🖼', jpg: '🖼', dwg: '📐',
  };
  return icons[ext || ''] || '📎';
}

function formatFileSize(bytes?: number) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const TIPO_COLORS: Record<string, string> = {
  LE: '#EF4444', LP: '#3B82F6', LQ: '#64748b',
  CO: '#10B981', L1: '#F97316', SU: '#14B8A6',
};

function getTipo(codigo: string): string | null {
  const m = codigo.match(/-([A-Z]{1,2})\d+$/i);
  return m ? m[1].toUpperCase().slice(0, 2) : null;
}

// ── Pipeline Badge ─────────────────────────────────────────────────────────────
function PipelineBadge({ estadoId }: { estadoId: string | null }) {
  useEtapasPropias();
  const estado = getEstadoPipeline(estadoId);
  if (!estado) return null;
  return (
    <span
      className="inline-flex items-center text-[11px] font-semibold px-2.5 py-1 rounded-full border"
      style={{
        backgroundColor: estado.color + '18',
        color:           estado.color,
        borderColor:     estado.color + '50',
      }}
    >
      {estado.label}
    </span>
  );
}

// ── Sección Ítems ──────────────────────────────────────────────────────────────
function SeccionItems({ licitacion, analisisIA, productos }: { licitacion: LicitacionRaw | null; analisisIA?: AnalisisIA | null; productos?: any[] }) {
  const v2 = useUxV2();
  const itemsMP  = licitacion?.Items || [];
  const itemsIA  = analisisIA?.especificacionesTecnicas ?? [];
  // Solo esperamos si NO hay nada que mostrar todavía (ni API ni IA).
  if (!licitacion && itemsIA.length === 0) {
    return <div className="text-[13px] text-zinc-400 py-8 text-center">Cargando datos…</div>;
  }
  const hayMP    = itemsMP.length > 0;
  const hayIA    = itemsIA.length > 0;
  const total    = itemsMP.length + (hayMP ? 0 : itemsIA.length); // si hay MP no sumamos IA al conteo de título

  // Sin viabilidad se ven solo las líneas de MP. Con viabilidad, una línea que las bases detallan en
  // VARIOS productos los muestra debajo; la que es un solo producto queda igual. Se decide línea por
  // línea, y solo si la numeración de las bases cubre exactamente las líneas de MP.
  const porLinea = new Map<number, any[]>();
  for (const p of productos || []) porLinea.set(Number(p.linea), [...(porLinea.get(Number(p.linea)) || []), p]);
  const calza = porLinea.size === itemsMP.length && itemsMP.every((_, i) => porLinea.has(i + 1));
  const detalleDe = (i: number): any[] => { const d = calza ? porLinea.get(i + 1)! : []; return d.length > 1 ? d : []; };
  const nDetalle = itemsMP.reduce((t, _, i) => t + detalleDe(i).length, 0);

  return (
    <div className="space-y-3">
      {/* ── Ítems de Mercado Público (fuente oficial) ── */}
      {/* Cada línea: número, qué pide (grande), categoría y código (chico) y cuánto, a la derecha. */}
      <div className="bg-white border border-linea rounded-2xl shadow-tarjeta overflow-hidden dark:bg-slate-900 dark:border-slate-800">
        <div className="px-4 sm:px-5 py-4 border-b border-linea dark:border-slate-800">
          <h3 className="text-[17px] font-semibold tracking-tight text-tinta dark:text-slate-50">Líneas y cantidades <span className="tabular-nums text-tinta-3">{itemsMP.length}</span></h3>
          {hayMP && <p className="text-xs text-tinta-2 dark:text-slate-400">Según Mercado Público{nDetalle ? `; debajo de su línea, ${nDetalle} productos que detallan las bases` : ''}</p>}
        </div>
        {!hayMP ? (
          <div className="flex flex-col items-center py-8 text-center">
            <Package size={24} className="text-zinc-300 mb-2" />
            <p className="text-[13px] text-zinc-400">Sin ítems en la API de Mercado Público</p>
            {hayIA && <p className="text-[12px] text-zinc-400 mt-1">Ver ítems extraídos de las bases más abajo</p>}
          </div>
        ) : (
          <ol className="divide-y divide-slate-100 dark:divide-slate-800">
            {itemsMP.map((item, i) => (
              <li key={i} className="px-4 sm:px-5 py-3">
                <div className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-lg bg-slate-100 text-slate-500 text-[13px] font-semibold tabular-nums flex items-center justify-center flex-shrink-0 dark:bg-slate-800 dark:text-slate-400">{i + 1}</span>
                <div className="flex-1 min-w-0 break-words">
                  <p className="text-[14px] font-semibold text-tinta dark:text-slate-100 leading-snug">{item.Descripcion || item.NombreProducto}</p>
                  <p className="text-xs text-tinta-2 dark:text-slate-400 mt-0.5">
                    {item.Descripcion ? item.NombreProducto : ''}{item.Descripcion && item.CodigoProducto ? ' · ' : ''}{item.CodigoProducto ? `Cód. ${item.CodigoProducto}` : ''}
                  </p>
                </div>
                <div className="flex-shrink-0 w-20 sm:w-28 text-right">
                  <p className="text-[18px] font-semibold leading-tight tabular-nums text-tinta dark:text-slate-50">{item.Cantidad}</p>
                  <p className="text-xs text-tinta-2 dark:text-slate-400 break-words">{item.Unidad || 'Unidad'}</p>
                </div>
                </div>
                {detalleDe(i).length > 0 && (() => {
                  const detalle = detalleDe(i);
                  const suma = detalle.reduce((t, p) => t + (Number(p.cantidad) || 0), 0);
                  const difiere = Number(item.Cantidad) > 1 && suma !== Number(item.Cantidad);
                  const textoResumen = `${detalle.length} productos · suman ${suma} unidades${difiere ? `, Mercado Público dice ${item.Cantidad}: revisa las bases` : ''}`;
                  if (v2) return (
                    <details className="group mt-1.5 sm:ml-11">
                      <summary className={`flex cursor-pointer select-none items-center gap-1.5 text-xs ${difiere ? 'font-medium text-alerta' : 'text-tinta-2 dark:text-slate-400'}`}>
                        <span aria-hidden className="inline-block text-[10px] transition-transform group-open:rotate-90">▶</span>{textoResumen}
                      </summary>
                      <ul className="mt-1 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                        {detalle.map((p, k) => (
                          <li key={k} className="flex items-start gap-3 py-2">
                            <span className="min-w-0 flex-1 break-words text-[13px] leading-snug text-slate-700 dark:text-slate-300">{p.descripcion}</span>
                            <span className="w-20 shrink-0 text-right text-[14px] font-semibold tabular-nums text-tinta sm:w-28 dark:text-slate-100">{p.cantidad}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  );
                  return (
                    <div className="mt-2 sm:ml-11">
                      <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                        {detalle.map((p, k) => (
                          <li key={k} className="flex items-start gap-3 py-2">
                            <span className="min-w-0 flex-1 break-words text-[13px] leading-snug text-slate-700 dark:text-slate-300">{p.descripcion}</span>
                            <span className="w-20 shrink-0 text-right text-[14px] font-semibold tabular-nums text-tinta sm:w-28 dark:text-slate-100">{p.cantidad}</span>
                          </li>
                        ))}
                      </ul>
                      <p className={`border-t border-slate-100 pt-2 text-xs dark:border-slate-800 ${difiere ? 'font-medium text-alerta' : 'text-tinta-2 dark:text-slate-400'}`}>
                        {detalle.length} productos · suman {suma} unidades{difiere ? `, Mercado Público dice ${item.Cantidad}: revisa las bases` : ''}
                      </p>
                    </div>
                  );
                })()}
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* ── Ítems extraídos por IA (de documentos/bases) ── */}
      {hayIA && (
        <div className="bg-white border border-cyan-200/60 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-cyan-100 flex items-center justify-between">
            <h3 className="text-[12px] font-semibold text-cyan-500">
              Ítems extraídos de las bases ({itemsIA.length})
            </h3>
            <span className="text-[10px] text-cyan-500 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-full">Fuente: Análisis de documentos</span>
          </div>
          <TablaItems items={itemsIA} />
        </div>
      )}

      {/* ── Ninguno disponible ── */}
      {!hayMP && !hayIA && (
        <div className="bg-white border border-zinc-200/60 rounded-xl py-10 text-center">
          <Package size={24} className="text-zinc-300 mb-2 mx-auto" />
          <p className="text-[13px] text-zinc-400">Sin ítems disponibles</p>
          <p className="text-[12px] text-zinc-400 mt-1">Descarga y analiza los documentos para extraerlos</p>
        </div>
      )}
    </div>
  );
}

// ── Tabla de ítems / especificaciones técnicas ────────────────────────────────
type ItemEspec = {
  item: string;
  descripcion: string;
  cantidad?: number | null;
  unidad?: string | null;
  requisitosMinimos?: string | null;
};

function TablaItems({ items }: { items: ItemEspec[] }) {
  const [busqueda, setBusqueda] = useState('');
  const [expandido, setExpandido] = useState<number | null>(null);

  const filtrados = busqueda.trim()
    ? items.filter(it =>
        it.item.toLowerCase().includes(busqueda.toLowerCase()) ||
        it.descripcion.toLowerCase().includes(busqueda.toLowerCase())
      )
    : items;

  const conCantidad  = items.filter(it => it.cantidad != null).length;
  const sinCantidad  = items.length - conCantidad;

  return (
    <div className="@container bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 bg-teal-50 border-b border-slate-100">
        <div className="flex items-center gap-2 mb-2">
          <Package size={13} className="text-teal-600" />
          <h3 className="text-[12px] font-semibold text-slate-700">
            Ítems / Especificaciones Técnicas
          </h3>
          <span className="ml-auto text-[11px] text-teal-700 font-medium">
            {items.length} ítems
          </span>
        </div>
        {/* Stats */}
        <div className="flex gap-3 mb-2">
          {conCantidad > 0 && (
            <span className="text-[10px] text-teal-700">
              {conCantidad} con cantidad
            </span>
          )}
          {sinCantidad > 0 && (
            <span className="text-[10px] text-slate-500 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-full">
              {sinCantidad} sin cantidad definida
            </span>
          )}
        </div>
        {/* Buscador — aparece si hay más de 8 ítems */}
        {items.length > 8 && (
          <div className="relative">
            <input
              type="text"
              value={busqueda}
              onChange={e => setBusqueda(e.target.value)}
              placeholder={`Buscar entre ${items.length} ítems...`}
              className="w-full text-[12px] px-3 py-1.5 pl-7 rounded-lg border border-teal-200 bg-white focus:outline-none focus:ring-1 focus:ring-teal-300"
            />
            <Hash size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
            {busqueda && (
              <button
                onClick={() => setBusqueda('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Tabla */}
      {filtrados.length === 0 ? (
        <p className="text-[12px] text-slate-400 text-center py-6">Sin resultados para "{busqueda}"</p>
      ) : (
        <>
          {/* Cabecera de columnas */}
          <div className="grid grid-cols-[2rem_1fr_5rem] @md:grid-cols-[2rem_1fr_6rem_5rem] gap-0 px-4 py-1.5 bg-slate-50 border-b border-slate-100">
            <span className="text-[10px] font-semibold text-slate-400">#</span>
            <span className="text-[10px] font-semibold text-slate-400">Ítem / Descripción</span>
            <span className="hidden @md:block text-[10px] font-semibold text-slate-400 text-right">Unidad</span>
            <span className="text-[10px] font-semibold text-slate-400 text-right">Cant.</span>
          </div>

          <div className="divide-y divide-slate-50 max-h-[500px] overflow-y-auto">
            {filtrados.map((it, i) => {
              const idx      = items.indexOf(it);
              const abierto  = expandido === idx;
              const descCorta = it.descripcion.length > 80;

              return (
                <div
                  key={idx}
                  className={`px-4 py-2.5 hover:bg-slate-50/60 transition-colors ${abierto ? 'bg-teal-50/40' : ''}`}
                >
                  <div className="grid grid-cols-[2rem_1fr_5rem] @md:grid-cols-[2rem_1fr_6rem_5rem] gap-0 items-start">
                    {/* Número */}
                    <span className="text-[11px] font-mono text-slate-400 pt-0.5">{i + 1}</span>

                    {/* Nombre + descripción */}
                    <div className="min-w-0 pr-2">
                      <p className="text-[13px] font-semibold text-slate-800 leading-tight">{it.item}</p>
                      {it.descripcion && it.descripcion !== it.item && (
                        <div>
                          <p className={`text-[11px] text-slate-500 mt-0.5 leading-relaxed ${!abierto && descCorta ? 'line-clamp-2' : ''}`}>
                            {it.descripcion}
                          </p>
                          {descCorta && (
                            <button
                              onClick={() => setExpandido(abierto ? null : idx)}
                              className="text-[10px] text-teal-600 hover:text-teal-800 font-semibold mt-0.5"
                            >
                              {abierto ? '▲ menos' : '▼ ver más'}
                            </button>
                          )}
                        </div>
                      )}
                      {abierto && it.requisitosMinimos && (
                        <div className="mt-1.5 p-2 bg-amber-50 rounded-lg border border-amber-100">
                          <p className="text-[10px] font-semibold text-amber-600 mb-0.5">Requisitos mínimos</p>
                          <p className="text-[11px] text-amber-800 leading-relaxed">{it.requisitosMinimos}</p>
                        </div>
                      )}
                    </div>

                    {/* Unidad */}
                    <span className="hidden @md:block text-[12px] text-slate-500 text-right pt-0.5">
                      {it.unidad ?? <span className="text-slate-300">—</span>}
                    </span>

                    {/* Cantidad */}
                    <div className="text-right pt-0.5">
                      {it.cantidad != null ? (
                        <span className="inline-block text-[13px] font-semibold text-teal-700 bg-teal-50 border border-teal-100 px-1.5 py-0 rounded">
                          {it.cantidad.toLocaleString('es-CL')}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-300">s/d</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {busqueda && filtrados.length < items.length && (
            <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 text-center">
              <span className="text-[11px] text-slate-500">
                Mostrando {filtrados.length} de {items.length} ítems
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}


// ── Página principal ───────────────────────────────────────────────────────────
function DetalleContent() {
  const { id }   = useParams<{ id: string }>();
  const router   = useRouter();
  const searchParams = useSearchParams();
  // Prueba visual local (?ux=v2): un solo shell, cabecera compacta y pestañas horizontales. Sin él, la pantalla es la de siempre.
  const uxV2 = searchParams.get('ux') !== 'v1';   // diseño nuevo por defecto (2026-12-21, pedido del dueño); `?ux=v1` vuelve al anterior
  const { usuario } = useSession();
  const toast    = useToast();
  const isAdmin  = usuario?.rol === 'admin';
  // Multi-cliente: módulos contratados por la empresa (Grupo ICA = todos). Lo no contratado se ve en gris y no pide datos al servidor.
  const conViabilidad  = tieneModulo(usuario, 'viabilidad');
  const esICA          = (usuario?.clienteId ?? 1) === 1; // la viabilidad de ICA es solo de ICA; el cliente usa la suya (ViabilidadClientePanel)
  const conAuditor     = tieneModulo(usuario, 'auditor');
  const conAnexos      = tieneModulo(usuario, 'anexos');   // Postulación y la pre-postulación del Auditor: fuera del plan Pro
  const conCosteo      = tieneModulo(usuario, 'costeo');
  const conCompetencia = tieneModulo(usuario, 'competencia');
  const conIA          = tieneModulo(usuario, 'ia_chat');
  const conResultado   = tieneModulo(usuario, 'resultado'); // pestaña Resultado: plan Pro (planes, 2026-11-18)

  const [negocio, setNegocio]       = useState<Negocio | null>(null);
  const [licitacion, setLicitacion] = useState<LicitacionRaw | null>(null);
  const [oportunidad, setOportunidad] = useState<Oportunidad | null>(null);
  const [etiquetas, setEtiquetas]   = useState<Etiqueta[]>([]);
  const [loading, setLoading]       = useState(true);
  const [loadingLic, setLoadingLic] = useState(false);
  const [error, setError]           = useState<string | null>(null);
  // La bandeja de aprobación transversal (/aprobaciones) deep-linkea acá con ?seccion=comercial
  // para llevar directo a la pestaña Auditor Técnico. Cualquier valor fuera del catálogo cae al
  // default en vez de dejar la pantalla en un estado inválido.
  const SECCIONES_VALIDAS = new Set<Seccion>(['resumen', 'resultado', 'viabilidad', 'criterios', 'fechas', 'items', 'documentos', 'analisis', 'preguntas', 'competencia', 'documentos_competencia', 'comentarios', 'costeo', 'comercial', 'auditor_compra', 'prepostulacion', 'postulacion', 'resumen_auditor', 'auditor_anexos', 'compras']);
  const flot = useCosteoFlotante();
  const seccionInicial = searchParams.get('seccion') as Seccion | null;
  const [seccion, setSeccion]       = useState<Seccion>(seccionInicial && seccionInicial !== 'compras' && SECCIONES_VALIDAS.has(seccionInicial) ? seccionInicial : 'resumen');

  // Compras dejó de ser una pestaña de la licitación (es su propio módulo, spec §1.4: el módulo
  // arranca donde termina la postulación). Los links viejos con ?seccion=compras se redirigen ahí.
  useEffect(() => {
    if (seccionInicial === 'compras' && negocio?.id) router.replace(`/compras/${negocio.id}`);
  }, [seccionInicial, negocio?.id, router]);

  // Resultado/Competencia/Preguntas se ocultan del menú hasta que hay resultado (ver
  // tieneResultado): si un link viejo (o un cambio de estado en vivo) deja la pantalla parada en
  // una de esas pestañas sin que ya corresponda, se vuelve a Resumen en vez de quedar en blanco.
  // El costeo ya no es pestaña: un link viejo ?seccion=costeo abre el Auditor y la burbuja del costeo.
  useEffect(() => {
    if (seccion !== 'costeo' || !negocio) return;
    setSeccion('comercial');
    flot.abrir(negocio.id, negocio.licitacion_codigo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seccion, negocio?.id]);

  useEffect(() => {
    if (!negocio) return;
    const gated = seccion === 'resultado' || seccion === 'competencia' || seccion === 'documentos_competencia' || seccion === 'preguntas';
    if (gated && !tieneResultado(negocio.estado_pipeline)) setSeccion('resumen');
    // Plan sin Resultado: un link directo a esas pestañas vuelve a Resumen.
    if ((seccion === 'resultado' || seccion === 'competencia' || seccion === 'documentos_competencia') && !conResultado) setSeccion('resumen');
  }, [negocio, seccion, conResultado]);

  // Documentos
  const [documentos, setDocumentos]           = useState<DocumentoLocal[]>([]);
  const [loadingDocs, setLoadingDocs]         = useState(false);
  const [descargandoAuto, setDescargandoAuto] = useState(false);
  const [clasificando, setClasificando]       = useState(false);
  const [resumenClasificacion, setResumenClasificacion] = useState<{ estado: 'completo' | 'incompleto'; falta: string[] } | null>(null);
  const clasificacionDisparada = useRef(false);

  // Análisis IA
  const [analisisIA, setAnalisisIA]   = useState<AnalisisIA | null>(null);
  const [analisisCargado, setAnalisisCargado] = useState(false); // GET cacheado resuelto
  const analisisYaIntentado           = useRef(false);

  // Viabilidad IA (el corazón) — para enriquecer el resumen
  const [viabIA, setViabIA] = useState<any>(null);
  const [abrirLineas, setAbrirLineas] = useState(0);
  const [lineasVersion, setLineasVersion] = useState(0);

  // Información Comercial — solo el contador para el menú (la sección carga lo suyo).
  const [comercialPorAprobar, setComercialPorAprobar] = useState<number>(0);

  // ── Carga ─────────────────────────────────────────────────────────────────────
  const cargar = useCallback(async () => {
    try {
      const [negRes, etRes] = await Promise.all([
        fetch(`/api/negocios/${id}`),
        fetch('/api/etiquetas'),
      ]);
      const negData = await negRes.json();
      const etData  = await etRes.json();
      if (!negRes.ok) throw new Error(negData.error || 'No encontrado');
      setNegocio(negData.negocio);
      if (etData.success) setEtiquetas(etData.etiquetas || []);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);

  // Trabajo en equipo: si otra persona cambia este negocio, se avisa y «Actualizar» vuelve a pedir todo.
  const vivo = useCambiosAjenos(Number(id));
  const [refrescoKey, setRefrescoKey] = useState(0);
  const actualizarTodo = async () => { await cargar(); setRefrescoKey(k => k + 1); vivo.limpiar(); };

  // Cargar datos completos de MP
  useEffect(() => {
    if (!negocio?.licitacion_codigo) return;
    setLoadingLic(true);
    fetch(`/api/licitacion-detalle/${encodeURIComponent(negocio.licitacion_codigo)}`)
      .then(r => r.json())
      .then(d => {
        if (d.success && d.licitacion_raw) setLicitacion(d.licitacion_raw);
        if (d.success && d.licitacion) setOportunidad(d.licitacion);
      })
      .catch(() => { /* silencioso */ })
      .finally(() => setLoadingLic(false));
  }, [negocio?.licitacion_codigo]);

  // Cargar documentos desde el cache (incluye campo categoria)
  const fetchDocumentos = useCallback(async (codigo?: string) => {
    const cod = codigo || negocio?.licitacion_codigo;
    if (!cod) return;
    setLoadingDocs(true);
    try {
      const res = await fetch(`/api/documentos/cache/${encodeURIComponent(cod)}`);
      const data = await res.json();
      if (data.documentos) {
        setDocumentos(data.documentos.map((d: any) => ({
          id:        d.id,
          nombre:    d.documento_nombre || d.nombre,
          url:       d.documento_url_local || d.url_local || d.url || '',
          url_local: d.documento_url_local || d.url_local || d.url,
          size:      d.size_bytes || d.size,
          categoria: d.categoria ?? undefined,
          subcategoria: d.subcategoria ?? undefined,
          origen_manual: !!d.origen_manual,
          generado_separar: !!d.generado_separar,
          ya_descargado: true,
        })));
      }
    } catch { /* silencioso */ }
    finally { setLoadingDocs(false); }
  }, [negocio?.licitacion_codigo]);

  useEffect(() => {
    if (negocio?.licitacion_codigo) fetchDocumentos(negocio.licitacion_codigo);
  }, [negocio?.licitacion_codigo]); // eslint-disable-line

  // Bitácora: qué SECCIÓN de la licitación revisó cada perfil (resumen, documentos, viabilidad,
  // criterios, ítems, fechas…). Se registra una vez por sección y día — el helper deduplica en
  // memoria y el servidor de nuevo por día, así que ir y volver entre pestañas no ensucia nada.
  useEffect(() => {
    const cod = negocio?.licitacion_codigo;
    if (cod) registrarVerSeccion(cod, seccion);
  }, [negocio?.licitacion_codigo, seccion]);

  // Cargar análisis IA cacheado
  const fetchAnalisisIA = useCallback(async (codigo?: string) => {
    const cod = codigo || negocio?.licitacion_codigo;
    if (!cod || !conIA) { setAnalisisCargado(true); return; }
    try {
      const res = await fetch(`/api/licitacion-ia/${encodeURIComponent(cod)}`);
      const data = await res.json();
      if (data.success && data.analisis) setAnalisisIA(data.analisis);
    } catch { /* silencioso */ }
    finally { setAnalisisCargado(true); }
  }, [negocio?.licitacion_codigo, conIA]);

  useEffect(() => {
    if (negocio?.licitacion_codigo) fetchAnalisisIA(negocio.licitacion_codigo);
  }, [negocio?.licitacion_codigo]); // eslint-disable-line

  // Cargar el informe de viabilidad IA (para el bloque de resumen y el gate de "En proceso").
  // fetchViabIA se re-expone como onComplete al panel de Viabilidad: si no se refresca ahí,
  // terminar un (re)análisis dentro de esta misma sesión deja viabIA con el valor viejo (null en
  // la primera vez) y el botón "En proceso" queda bloqueado aunque el informe YA esté guardado —
  // solo se destrababa recargando la página (que sí vuelve a correr este efecto desde cero).
  const fetchViabIA = useCallback(async () => {
    const cod = negocio?.licitacion_codigo;
    if (!cod || !conViabilidad || !esICA) return;
    try {
      const r = await fetch(`/api/licitacion-viabilidad-ia/${encodeURIComponent(cod)}`);
      const d = await r.json();
      if (d?.informeIA) setViabIA(d.informeIA);
    } catch { /* silencioso */ }
  }, [negocio?.licitacion_codigo, conViabilidad, esICA]);
  useEffect(() => { fetchViabIA(); }, [fetchViabIA]);
  // Un (re)análisis puede terminar con el panel de Viabilidad desmontado (u otra pestaña/usuario):
  // al entrar a Resumen/Criterios se vuelve a leer el informe para mostrar siempre los criterios actuales.
  useEffect(() => {
    if (seccion === 'criterios' || seccion === 'resumen') fetchViabIA();
  }, [seccion, fetchViabIA]);

  // Contador del menú: cuántos puntos comerciales esperan visto bueno. Solo se pide cuando
  // la etapa lo amerita, para no generar el checklist en licitaciones que aún están en análisis.
  // Se consulta para quien trabaje el Auditor (admin, Técnico o de Compra) — 05-oct-2026, antes solo admin.
  const veAuditor = conAuditor && (isAdmin || !!usuario?.permisos?.auditor_tecnico || !!usuario?.permisos?.auditor_compra);
  useEffect(() => {
    if (!veAuditor || !negocio?.id || !tieneInformacionComercial(negocio.estado_pipeline)) { setComercialPorAprobar(0); return; }
    fetch(`/api/negocios/${negocio.id}/comercial`)
      .then(r => r.json())
      .then(d => setComercialPorAprobar(Number(d?.resumen?.porAprobar) || 0))
      .catch(() => { /* silencioso */ });
  }, [veAuditor, negocio?.id, negocio?.estado_pipeline]);

  // Clasificar documentos con Gemini
  const handleClasificar = useCallback(async () => {
    const cod = negocio?.licitacion_codigo;
    if (!cod) return;
    setClasificando(true);
    try {
      const res = await fetch('/api/documentos/clasificar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo: cod }),
      });
      const data = await res.json();
      if (data.success) {
        if (data.resumen_licitacion) setResumenClasificacion(data.resumen_licitacion);
        fetchDocumentos(cod);
      }
    } catch { /* silencioso */ }
    finally { setClasificando(false); }
  }, [negocio?.licitacion_codigo, fetchDocumentos]);

  // Auto-clasificar cuando los docs cargan y ninguno tiene categoría
  useEffect(() => {
    if (loadingDocs) return;
    if (clasificacionDisparada.current) return;
    if (documentos.length === 0) return;
    if (documentos.some(d => d.categoria)) return;
    clasificacionDisparada.current = true;
    handleClasificar();
  }, [loadingDocs, documentos, handleClasificar]);

  // Negocios NO analiza: solo muestra el análisis que ya hizo el Radar (lectura cacheada).
  // Si no existe, simplemente no se muestra (no se dispara cómputo aquí).


  // ── Descarga automática — NO MODIFICAR LÓGICA ────────────────────────────────
  const handleAutoDescargar = useCallback(async () => {
    if (!negocio?.licitacion_codigo) return;
    setDescargandoAuto(true);
    try {
      const res = await fetch('/api/documentos/auto-descargar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licitacionCodigo: negocio.licitacion_codigo }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error('Error', data.error || 'No se pudo iniciar la descarga');
      } else {
        toast.success(data.message || 'Descarga iniciada');
        setTimeout(() => fetchDocumentos(negocio.licitacion_codigo), 3000);
      }
    } catch {
      toast.error('Error de red');
    } finally {
      setDescargandoAuto(false);
    }
  }, [negocio?.licitacion_codigo, fetchDocumentos, toast]);

  // ── Acciones ─────────────────────────────────────────────────────────────────
  const guardarMonto = async (monto: number) => {
    const res = await fetch(`/api/negocios/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ monto_ofertado: monto }),
    }).catch(() => null);
    if (!res?.ok) { toast.error('No se guardó el monto', (await res?.json().catch(() => null))?.error || 'Revisa tu conexión y vuelve a intentarlo.'); return; }
    setNegocio(prev => prev ? { ...prev, monto_ofertado: monto } : prev);
    toast.success('Monto guardado');
  };

  // Sincroniza estado_pipeline en pantalla tras un cambio hecho DESDE otro flujo (comentario con
  // cambio de etapa adjunto). El PATCH real ya lo hizo /api/negocios/[id]/comentarios.
  const sincronizarEstadoPipeline = (estadoId: string) =>
    setNegocio(prev => prev ? { ...prev, estado_pipeline: normalizarEstado(estadoId), etapa_clave: esClaveEtapa(estadoId) ? estadoId : null } : prev);

  // Costeo y Auditor Técnico eran 100% admin-only "mientras se seguía trabajando" (24-jul-2026).
  // 28-sep-2026, pedido explícito: en vez de abrirlos a todos, cada uno se habilita por separado a
  // un asistente puntual con su propio permiso (otorgado desde /admin/usuarios) — mismo patrón que
  // `hayCompras` más abajo. El resto del flujo (subir docs, avanzar de etapa, postular) no depende
  // de esto en ningún punto, así que restringirlos no bloquea nada más.
  //
  // Este bloque va ANTES del guard de loading/error (aunque `negocio` pueda ser null acá) porque
  // useFlujoNegocio es un hook: llamarlo después de un `return` condicional violaría las reglas de
  // hooks (se llamarían menos hooks mientras carga que una vez cargado el negocio).
  // Variante ?ux=v2: Costeo y Auditor recién existen desde «En proceso» (en «Asignado» no se muestran); Resultado solo al ganar o perder.
  const estadoNorm = normalizarEstado(negocio?.estado_pipeline);
  const infoComercialLista = tieneInformacionComercial(negocio?.estado_pipeline) && !(uxV2 && estadoNorm === 'ASIGNADO');
  const mostrarResultadoV2 = ['ADJUDICADA', 'PERDIDA', 'REVOCADA', 'DESIERTA'].includes(estadoNorm);
  const hayCosteo = conCosteo && (isAdmin || !!usuario?.permisos?.costeo_editor || !!usuario?.permisos?.costeo_ver) && infoComercialLista;
  const hayAuditorTecnico = conAuditor && (isAdmin || !!usuario?.permisos?.auditor_tecnico) && infoComercialLista;
  // Costeo en un negocio DESCARTADO (19-oct-2026, pedido explícito): el admin lo sigue viendo en todo el
  // proceso, y lo puede editar igual que en las demás etapas.
  const verCosteoDescartado = isAdmin && conCosteo && normalizarEstado(negocio?.estado_pipeline) === 'DESCARTADA';
  // "Compras" solo aparece cuando el negocio ganó (Módulo de Compras, spec §3.1: "solo las líneas
  // efectivamente adjudicadas") y para quien puede operarlo: jefe de ventas (aprobar_comercial),
  // un Encargado de Compras (permiso compras), o `compras_todo` real — "ser admin" YA NO alcanza
  // solo (pedido explícito, 10-sep-2026, ver ComprasSection.tsx/AppLayout.tsx). El propio encargado
  // asignado a ESTE negocio entra igual aunque no tenga ninguno de estos (lo resuelve la API).
  const hayGanado   = esGanado(negocio?.estado_pipeline);
  const hayCompras  = hayGanado && (!!usuario?.permisos?.compras_todo || !!usuario?.permisos?.compras || !!usuario?.permisos?.aprobar_comercial);
  // Auditor de Compra es un ítem DISTINTO de Auditor Técnico (pedido explícito, 28-sep-2026: "son
  // distintos, que no estén juntos"), pero activo en todo momento igual que él (pedido explícito,
  // 29-sep-2026: "eso no se debe de activar [recién al ganar]... se activa en todo momento al igual
  // que el auditor técnico" — más adelante se verá si se lo condiciona a algún estado puntual).
  const puedeVerAuditorCompra = conAuditor && (isAdmin || !!usuario?.permisos?.auditor_compra) && infoComercialLista;
  const hayAuditorCompra = puedeVerAuditorCompra;
  // PRE-POSTULACIÓN (30-sep-2026, reemplaza a ANEXOS): certificado de admisibilidad + bloque técnico-administrativo sobre las opciones aprobadas del Auditor.
  // Pre-postulación reemplaza a Anexos (1-oct-2026): siempre visible, sin esperar a la etapa «ANEXOS» del pipeline.
  const hayPrePostulacion = (hayAuditorCompra || hayAuditorTecnico) && conAnexos;
  // Resultado/Competencia/Preguntas quedan ocultas hasta que el negocio pase a Ganada o Perdida
  // (antes de eso no hay nada real que mostrar ahí). Fechas, Criterios y Comentarios ya no son
  // ítems propios del menú: son pestañas DENTRO de "Resumen" (ver más abajo, sección de render).
  const hayResultado = tieneResultado(negocio?.estado_pipeline);
  // Al pasar a «En proceso» se suma el Auditor: queda marcado y avisa que hay que trabajar costeo y auditor (variante ?ux=v2).
  const auditorNuevo = uxV2 && normalizarEstado(negocio?.estado_pipeline) === 'EN_PROCESO' && (hayAuditorCompra || hayAuditorTecnico || hayCosteo);
  // Al pasar a «En proceso»: mensaje al centro de la pantalla y la pestaña Auditor resaltada hasta que se abra.
  const [avisoAuditor, setAvisoAuditor] = useState(false);
  const [auditorVisto, setAuditorVisto] = useState(true);
  const estadoPrevioRef = useRef<string | null>(null);
  const claveVisto = negocio?.id != null ? `auditor_visto_${negocio.id}` : null;
  useEffect(() => {
    if (!negocio?.estado_pipeline) return;   // aún cargando: normalizarEstado(undefined) daría «Asignado» y simularía un cambio
    const prev = estadoPrevioRef.current;
    estadoPrevioRef.current = estadoNorm || null;
    if (!uxV2 || !claveVisto) return;
    if (prev && prev !== 'EN_PROCESO' && estadoNorm === 'EN_PROCESO') {
      try { localStorage.removeItem(claveVisto); } catch {}
      setAuditorVisto(false); setAvisoAuditor(true);
    } else if (estadoNorm === 'EN_PROCESO') {
      try { setAuditorVisto(localStorage.getItem(claveVisto) === '1'); } catch { setAuditorVisto(true); }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estadoNorm, uxV2, claveVisto, negocio?.estado_pipeline]);
  const enAuditor = seccion === 'comercial' || seccion === 'auditor_compra' || seccion === 'costeo' || seccion === 'prepostulacion' || seccion === 'auditor_anexos';
  useEffect(() => {
    if (enAuditor && claveVisto && !auditorVisto) { try { localStorage.setItem(claveVisto, '1'); } catch {} setAuditorVisto(true); }
  }, [enAuditor, claveVisto, auditorVisto]);
  const NAV_SECTIONS = construirNavSeccionesNegocio({
    documentosCount: documentos.length,
    hayResultado,
    itemsCount: analisisIA?.especificacionesTecnicas?.length || licitacion?.Items?.length,
    hayCosteo,
    hayAuditorTecnico,
    auditorCount: comercialPorAprobar,
    auditorAlerta: comercialPorAprobar > 0 || auditorNuevo,
    hayGanado,
    puedeVerAuditorCompra,
    hayPostulacion: isAdmin && hayPrePostulacion, // Postulación: solo admin (05-oct-2026, pedido explícito)
    viabilidadBloqueada: !conViabilidad,
    preguntasBloqueadas: !conIA,
    resultadoBloqueado: !conResultado,
  });
  // El sidebar solo tiene "resumen"/"resultado" como ítems clickeables cuyo grupo incluye otras
  // pestañas: Fechas/Criterios/Comentarios y Competencia son pestañas internas de Resumen/Resultado.
  // Auditor Técnico y Auditor de Compra son ítems propios (no agrupados).
  // Pestaña activa dentro del ítem "Auditor": si solo tiene permiso de Compra, cae ahí aunque la
  // sección pedida sea 'comercial' (deep-links de /aprobaciones).
  // El ítem «Auditor» del menú abre la sección de compra si existe; si no, cae en la que el usuario pueda ver.
  const primeraTabAuditor: 'auditor_compra' | 'comercial' = hayAuditorCompra ? 'auditor_compra' : 'comercial';
  const [archivosAuditor, setArchivosAuditor] = useState<{ archivos: File[]; fichas: boolean; unir?: boolean } | null>(null);   // adjuntados en el asistente, por subir
  // A dónde lleva el botón del siguiente paso: lo usan la franja y el asistente.
  const puedeIrAlPaso = (d: DestinoPaso) => d === 'costeo' ? hayCosteo : d === 'unir' ? hayAuditorCompra : d === 'auditor' ? hayAuditorCompra || hayAuditorTecnico : d === 'anexos' ? hayPrePostulacion : d === 'postulacion' ? isAdmin && hayPrePostulacion : true;
  const irAlPaso = (d: DestinoPaso) => {
    if (d === 'costeo') { if (negocio) flot.abrir(negocio.id, negocio.licitacion_codigo); }
    else if (d === 'gestion' || d === 'postular') setSeccion('resumen');   // se decide con los botones de la franja
    else if (d === 'unir') { setArchivosAuditor({ archivos: [], fichas: false, unir: true }); setSeccion('auditor_compra'); }
    else setSeccion(d === 'auditor' ? primeraTabAuditor : d === 'anexos' ? 'prepostulacion' : d);
  };
  useEffect(() => {
    const alIr = (e: Event) => {
      const d = (e as CustomEvent<DestinoPaso>).detail;
      if (puedeIrAlPaso(d)) irAlPaso(d);
      else toast.error('No tienes ese permiso', 'Este paso lo hace otra persona de tu equipo.');
    };
    const alSubir = (e: Event) => {
      if (!hayAuditorCompra) { e.preventDefault(); toast.error('No tienes ese permiso', 'Las cotizaciones las sube otra persona de tu equipo.'); return; }
      setArchivosAuditor((e as CustomEvent<{ archivos: File[]; fichas: boolean }>).detail);
      setSeccion('auditor_compra');
    };
    window.addEventListener(IR_AL_PASO, alIr);
    window.addEventListener(SUBIR_AL_AUDITOR, alSubir);
    return () => { window.removeEventListener(IR_AL_PASO, alIr); window.removeEventListener(SUBIR_AL_AUDITOR, alSubir); };
  });
  const grupoActivo: Seccion = (seccion === 'fechas' || seccion === 'criterios' || seccion === 'comentarios' || (uxV2 && (seccion === 'items' || seccion === 'preguntas'))) ? 'resumen'
    : seccion === 'competencia' || seccion === 'documentos_competencia' ? 'resultado'
    : seccion === 'postulacion' || seccion === 'resumen_auditor' ? 'postulacion'
    : seccion === 'auditor_compra' || seccion === 'costeo' || seccion === 'prepostulacion' || seccion === 'auditor_anexos' ? 'comercial'
    : seccion;
  // Línea de avance del negocio: qué pasos del menú ya se vieron (persistido por licitación) y
  // aviso suave si se entra a uno habiéndose saltado otro anterior sin ver.
  const visitados = useFlujoNegocio({
    negocioKey: negocio?.licitacion_codigo,
    items: NAV_SECTIONS,
    seccionActual: grupoActivo,
    toast,
  });
  // «En proceso» exige haber visto todas las pestañas de la viabilidad (el servidor aplica la misma regla).
  const exigePasos = conViabilidad && esICA && estadoNorm === 'ASIGNADO';
  const pasosVistos = usePasosVistos(negocio?.licitacion_codigo, exigePasos);
  const cambiarEstadoRef = useRef<((estadoId: string) => void) | null>(null);

  // ── Loading / Error ───────────────────────────────────────────────────────────
  if (loading) {
    return (
      <AppLayout breadcrumb={[{ label: 'Negocios', href: '/negocios' }, { label: '…' }]}>
        <div className="flex h-full items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-zinc-400" />
        </div>
      </AppLayout>
    );
  }

  if (error || !negocio) {
    return (
      <AppLayout breadcrumb={[{ label: 'Negocios', href: '/negocios' }, { label: 'Error' }]}>
        <div className="p-8">
          <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-[13px]">
            <AlertCircle size={14} /> {error || 'No encontrado'}
          </div>
          <Link href="/negocios" className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-teal-600 hover:underline">
            <ArrowLeft size={14} /> Volver a Negocios
          </Link>
        </div>
      </AppLayout>
    );
  }

  const tipo = getTipo(negocio.licitacion_codigo);
  const tipoColor = tipo ? (TIPO_COLORS[tipo] || '#6B7280') : null;
  // Ficha pública en MP. SIEMPRE por código (idlicitacion): el formato Details.aspx?qs= exige un
  // querystring encriptado y lleva a una página vacía. Deterministic desde el código → inmune a un
  // licitacion.Url viejo con el formato roto.
  const mpUrl = `https://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=${encodeURIComponent(negocio.licitacion_codigo)}`;


  // Negocios = vista breve para el usuario asignado. El análisis profundo (viabilidad,
  // IA de documentos) vive SOLO en el Radar (admin). Aquí solo brief + ítems + comentarios.
  const documentosAnalizables = documentos.filter(d => esUrlAnalizable(d.url_local || d.url));

  // "Información Comercial" (Costeo/Auditor Técnico), hayGanado/hayCompras, hayResultado,
  const faltaInforme = conViabilidad && esICA && estadoNorm === 'ASIGNADO' && !viabIA;   // sin informe no se puede pasar a «En proceso»
  const conPasos = exigePasos && viabIA?._schema === 'v4';   // los informes antiguos no tienen estas pestañas: basta con abrir Viabilidad
  const pasosPorVer = conPasos ? PASOS_VIABILIDAD.filter(p => !pasosVistos?.includes(p.id)) : [];
  const porVer = conPasos ? pasosPorVer.map(p => p.label) : exigePasos && viabIA && !visitados.has('viabilidad') ? ['Viabilidad'] : [];
  // NAV_SECTIONS, grupoActivo y visitados ya se calcularon ANTES del guard de loading/error
  // (useFlujoNegocio es un hook: ver el comentario ahí arriba).

  return (
    <AppLayout breadcrumb={[
      { label: 'Negocios', href: '/negocios' },
      { label: negocio.licitacion_codigo },
    ]}>
      <UxV2Ctx.Provider value={uxV2}>
      <div className="flex h-full overflow-hidden">

        {/* ── LEFT NAV — menú único compartido con /licitacion/[codigo] ── */}
        {!uxV2 && <MenuNegocioLateral
          items={NAV_SECTIONS.map(x => ({ ...x }))}
          activa={grupoActivo}
          onSelect={k => setSeccion(k === 'comercial' ? primeraTabAuditor : k as Seccion)}
          volverHref="/negocios"
          cargandoContadores={loadingLic}
          visitados={visitados}
          accesoRapido={hayCosteo || verCosteoDescartado ? { label: 'Costeo', onClick: () => flot.abrir(negocio.id, negocio.licitacion_codigo) } : undefined}
        />}

        {/* ── MAIN CONTENT ───────────────────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto min-w-0">
          {/* Sin max-w: cada módulo ocupa todo el ancho disponible entre los dos sidebars (pedido
              del usuario, 28-sep-2026) — el propio grid/flex de cada sección se encarga de
              reacomodarse en pantallas chicas, así que no rompe el responsive. */}
          {uxV2 && (
            <HeaderNegocioV2
              codigo={negocio.licitacion_codigo} nombre={negocio.licitacion_nombre} organismo={negocio.licitacion_organismo}
              tipo={tipo} tipoColor={tipoColor}
              estadoMp={negocio.licitacion_estado ? estadoEfectivoNombre(negocio.licitacion_estado, negocio.licitacion_cierre) : null}
              estadoPipeline={negocio.estado_pipeline} cierre={negocio.licitacion_cierre} responsable={negocio.usuario_nombre}
              nivel={viabIA?.score?.nivel} cargando={loadingLic}
              tabs={['resumen', 'documentos', 'viabilidad', 'comercial', 'postulacion', 'resultado'].map(k => NAV_SECTIONS.find(s => s.key === k)).filter((s): s is NonNullable<typeof s> => !!s && (s.key !== 'resultado' || mostrarResultadoV2)).map(s => ({ destacada: s.key === 'comercial' && auditorNuevo && !auditorVisto, key: s.key, label: s.label, count: s.count, alerta: s.alerta, variante: s.variante, disabled: s.disabled, bloqueado: s.bloqueado }))}
              activa={grupoActivo}
              onSelect={k => setSeccion(k === 'comercial' ? primeraTabAuditor : k as Seccion)}
              onVerViabilidad={() => setSeccion('viabilidad')}
              onCosteo={hayCosteo || verCosteoDescartado ? () => flot.abrir(negocio.id, negocio.licitacion_codigo) : undefined}
              extras={<InsigniaReadjudicada negocioId={negocio.id} />}
              gestion={
                <GestionAside
                  variante="barra"
                  porVer={porVer} cambiarEstadoRef={cambiarEstadoRef}
                  negocio={negocio}
                  onNegocioChange={patch => setNegocio(prev => prev ? { ...prev, ...patch } : prev)}
                  viabIA={viabIA}
                  isAdmin={isAdmin}
                  fechaPublicacion={licitacion?.FechaPublicacion}
                  documentosCount={documentos.length}
                  mpUrl={mpUrl}
                  onDocumentosRefrescar={() => fetchDocumentos(negocio.licitacion_codigo)}
                  onEliminado={() => router.push('/negocios')}
                  onIrAViabilidad={() => setSeccion('viabilidad')}
                  onIrADocumentos={() => setSeccion('documentos')}
                />
              }
            />
          )}
          <div key={refrescoKey} className={`negocio-ejecutivo w-full ${uxV2 ? 'p-4' : 'p-5 sm:p-7'}`}>
            {vivo.hay && (
              <div className="mb-4">
                <Banner variante="warning" accion={{ label: 'Actualizar', onClick: actualizarTodo }}>Otra persona hizo cambios en este negocio. Actualiza para ver lo último.</Banner>
              </div>
            )}
            {uxV2 && seccion !== 'auditor_compra' && !(faltaInforme && seccion === 'viabilidad') && !(conPasos && !pasosVistos) && (  /* el Auditor y la viabilidad sin informe ya traen su propio paso */
              <GuiaNegocio negocioId={negocio.id} etapa={estadoNorm} viabilidadVista={!faltaInforme && (!conViabilidad || (conPasos ? !pasosPorVer.length : visitados.has('viabilidad')))} refresco={seccion}
                porVer={conPasos ? porVer : undefined}
                onSeguirViabilidad={() => { if (pasosPorVer[0]) abrirPasoViabilidad(negocio.licitacion_codigo, pasosPorVer[0].id); setSeccion('viabilidad'); }}
                onDecidir={estado => cambiarEstadoRef.current?.(estado)}
                cierre={negocio.licitacion_cierre}
                codigo={negocio.licitacion_codigo}
                dudosos={Array.isArray(viabIA?.score?.datos_dudosos) ? viabIA.score.datos_dudosos : []}
                puedeElegirLineas={conViabilidad && conCosteo} lineasVersion={lineasVersion}
                onElegirLineas={() => { setSeccion('viabilidad'); setAbrirLineas(n => n + 1); }}
                onVerBases={() => setSeccion('documentos')}
                onRevisarAnalisis={() => setSeccion('viabilidad')}
                onConfirmado={(score, adj) => {
                  setViabIA((v: any) => v && ({ ...v, score, ...(adj ? { adjudicacion: adj } : {}) }));
                  window.dispatchEvent(new CustomEvent('lk:viabilidad', { detail: { score, adjudicacion: adj } }));
                }}
                puedeIr={puedeIrAlPaso} onIr={irAlPaso} />
            )}
            {/* Encabezado (skill licitank-ui): código y estados como texto con punto, título grande. */}
            {!uxV2 && <header className="@container mb-4">
              <Link href="/negocios" className="lg:hidden mb-3 inline-flex items-center gap-1 text-[13px] text-tinta-2 hover:text-tinta">
                <ArrowLeft size={14} /> Volver
              </Link>

              <div className={seccion === 'viabilidad' ? '' : 'overflow-hidden rounded-2xl border border-slate-200/75 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900'}>
              <div className={seccion === 'viabilidad' ? '' : 'bg-teal-800 px-5 py-5 dark:bg-teal-900'}>
              <div className={`flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[13px] ${seccion === 'viabilidad' ? 'text-tinta-2 dark:text-slate-400' : 'text-teal-50'}`}>
                <span className={`rounded-md px-2.5 py-1 font-mono text-xs font-medium ${seccion === 'viabilidad' ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' : 'bg-white/15 text-white'}`}>{negocio.licitacion_codigo}</span>
                {tipo && (
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tipoColor! }} />{tipo}
                  </span>
                )}
                {negocio.licitacion_estado && (() => {
                  // Estado EFECTIVO de MP: si figura "Publicada" pero su cierre ya pasó → "Cerrada".
                  const cod = estadoEfectivoCodigo(negocio.licitacion_estado, negocio.licitacion_cierre);
                  const st = ESTADO_MP_STYLE[cod ?? -1] || { bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' };
                  return (
                    <span className="inline-flex items-center gap-1.5" title="Estado en Mercado Público">
                      <span aria-hidden className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: st.color }} />
                      {estadoEfectivoNombre(negocio.licitacion_estado, negocio.licitacion_cierre)}
                    </span>
                  );
                })()}
                <InsigniaReadjudicada negocioId={negocio.id} />
                {loadingLic && (
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <Loader2 size={12} className="animate-spin" /> Cargando desde Mercado Público…
                  </span>
                )}
              </div>

              <h1 className={`mt-2 text-[22px] sm:text-[24px] font-semibold tracking-tight leading-tight max-w-5xl break-words ${seccion === 'viabilidad' ? 'text-tinta dark:text-slate-50' : 'text-white'}`}>
                {negocio.licitacion_nombre || 'Sin nombre'}
              </h1>
              {negocio.licitacion_organismo && (
                <p className={`mt-1.5 flex items-center gap-1.5 text-sm ${seccion === 'viabilidad' ? 'text-tinta-2 dark:text-slate-400' : 'text-teal-100'}`}>
                  <Building2 size={15} className={`flex-shrink-0 ${seccion === 'viabilidad' ? 'text-slate-400' : 'text-teal-200'}`} />{negocio.licitacion_organismo}
                </p>
              )}
              {oportunidad && (seccion === 'viabilidad' || !viabIA?.score?.nivel) && <div className={seccion === 'viabilidad' ? '' : 'mt-3 w-fit rounded-md bg-white px-2.5 pb-1'}><ReclamosOrganismo cantidad={oportunidad.reclamos_12m} /></div>}
              </div>
              {/* En Viabilidad la propia vista ya trae el nivel y los 4 datos: no se repiten. */}
              {seccion !== 'viabilidad' && viabIA?.score?.nivel && (
                <FranjaNivel score={viabIA.score} onVer={() => setSeccion('viabilidad')}>
                  {oportunidad && <ReclamosOrganismo cantidad={oportunidad.reclamos_12m} />}
                </FranjaNivel>
              )}
              {seccion !== 'viabilidad' && viabIA?.score?.nivel && <KpisClave informe={viabIA} portada />}
              </div>
            </header>}
            {/* v2: el veredicto y los 4 datos clave salen UNA vez, en Resumen; ya no se repiten bajo cada pestaña. */}
            {uxV2 && seccion === 'resumen' && viabIA?.score?.nivel && (
              <div className="mb-4 overflow-hidden rounded-lg border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900">
                <FranjaNivel score={viabIA.score} onVer={() => setSeccion('viabilidad')}>
                  {oportunidad && <ReclamosOrganismo cantidad={oportunidad.reclamos_12m} />}
                </FranjaNivel>
                <KpisClave informe={viabIA} portada />
              </div>
            )}

            {/* Barra de gestión (2026-11-09): antes era la columna derecha; ahora va arriba y queda
                fija al bajar. Estado, responsable, cierre, historial (panel lateral) y más acciones. */}
            {!uxV2 && <div className="sm:sticky top-0 z-20 -mx-1 px-1 pt-1 pb-3 mb-3 bg-slate-50/95 dark:bg-slate-950/95">
              <GestionAside
                variante="barra"
                porVer={porVer}
                negocio={negocio}
                onNegocioChange={patch => setNegocio(prev => prev ? { ...prev, ...patch } : prev)}
                viabIA={viabIA}
                isAdmin={isAdmin}
                fechaPublicacion={licitacion?.FechaPublicacion}
                documentosCount={documentos.length}
                mpUrl={mpUrl}
                onDocumentosRefrescar={() => fetchDocumentos(negocio.licitacion_codigo)}
                onEliminado={() => router.push('/negocios')}
                onIrAViabilidad={() => setSeccion('viabilidad')}
                onIrADocumentos={() => setSeccion('documentos')}
              />
            </div>}

            {/* Pestañas en celular (en escritorio está el menú lateral) */}
            {!uxV2 && (hayCosteo || verCosteoDescartado) && (
              <button onClick={() => flot.abrir(negocio.id, negocio.licitacion_codigo)}
                className="lg:hidden mb-3 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[13px] font-medium text-tinta bg-white border border-linea shadow-tarjeta dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700">
                <Calculator size={15} className="text-slate-500" /> Costeo
              </button>
            )}
            {!uxV2 && <div className="flex gap-1 mb-5 lg:hidden overflow-x-auto pb-1 -mx-1 px-1">
              {NAV_SECTIONS.map(s => s.disabled ? (
                <span
                  key={s.key}
                  title="Se habilita cuando el negocio gane"
                  className="flex-shrink-0 h-8 px-3 inline-flex items-center rounded-lg text-[13px] font-medium text-slate-300 cursor-not-allowed"
                >
                  {s.label}
                </span>
              ) : (
                <button
                  key={s.key}
                  onClick={() => setSeccion(s.key as Seccion)}
                  className={`flex-shrink-0 h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-[13px] font-medium transition-colors duration-150 ${
                    grupoActivo === s.key
                      ? 'bg-marca text-white'
                      : 'bg-slate-100 text-tinta-2 hover:text-tinta dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {s.label}
                  {s.count != null && s.count > 0 && <span className="text-xs font-semibold tabular-nums opacity-70">{s.count}</span>}
                </button>
              ))}
            </div>}

            {/* SELECTOR DE LÍNEAS A OFERTAR — solo en Viabilidad y plegable (la franja resume el estado y
                se despliega a pedido). La decisión la consumen el Auditor Técnico, el costeo y el Motor
                Comercial, pero ya no se pinta sobre todas las secciones. Solo aparece en licitaciones por
                línea; en suma alzada el componente no renderiza nada. */}
            {/* No hace falta pasar un onGuardado que recargue el checklist: el PUT publica
                `publicarCambio('negocio')` y la sección comercial ya escucha con useRealtime. */}
            {seccion === 'viabilidad' && conViabilidad && conCosteo && <SelectorLineasOferta negocioId={negocio.id} abrir={abrirLineas} ocultarCerrado={uxV2 && (estadoNorm === 'ASIGNADO' || estadoNorm === 'EN_PROCESO')} onGuardado={() => setLineasVersion(n => n + 1)} />}

            {/* Compras es su propio módulo (menú lateral), no una pestaña de la licitación —
                este es solo el puente de salida para quien viene de acá. */}
            {seccion === 'resumen' && hayCompras && (
              <Link href={`/compras/${negocio.id}`}
                className="group mb-4 flex items-center gap-3 rounded-2xl border border-linea bg-white px-4 py-3 shadow-tarjeta transition-[box-shadow,transform] duration-150 ease-lk hover:shadow-tarjeta-hover hover:-translate-y-px dark:bg-slate-900 dark:border-slate-800">
                <span className="w-9 h-9 rounded-xl bg-emerald-50 text-exito flex items-center justify-center flex-shrink-0 dark:bg-emerald-950/40"><ShoppingCart size={18} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-tinta dark:text-slate-100">Este negocio ganó</span>
                  <span className="block text-xs text-tinta-2 dark:text-slate-400">La compra y la entrega siguen en el módulo de Compras</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[13px] font-medium text-marca">Ir a Compras <ArrowUpRight size={15} className="transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" /></span>
              </Link>
            )}

            {/* Sections */}
            {/* Resumen agrupa Resumen/Fechas/Criterios/Comentarios en pestañas internas (línea de
                avance del negocio: primero el resumen, luego cuándo pasa cada hito, luego con qué
                se evalúa, y la conversación del equipo sobre esta licitación). */}
            {(seccion === 'resumen' || seccion === 'fechas' || seccion === 'criterios' || seccion === 'comentarios' || (uxV2 && (seccion === 'items' || seccion === 'preguntas'))) && (
              <>
                <SeccionTabs
                  items={[
                    { key: 'resumen', label: 'Resumen' },
                    { key: 'fechas', label: 'Fechas', count: licitacion ? Object.entries(licitacion).filter(([k, v]) => k.startsWith('Fecha') && v).length : null },
                    { key: 'criterios', label: 'Criterios', count: (oportunidad?.criterios_evaluacion?.length || viabIA?.criterios_evaluacion?.criterios?.length || analisisIA?.criteriosEvaluacion?.length) },
                    { key: 'comentarios', label: 'Comentarios' },
                    ...(uxV2 ? [{ key: 'items', label: 'Líneas', count: analisisIA?.especificacionesTecnicas?.length || licitacion?.Items?.length }] : []),
                    ...(uxV2 && conIA ? [{ key: 'preguntas', label: 'Preguntas' }] : []),
                  ]}
                  activo={seccion}
                  onSelect={k => setSeccion(k as Seccion)}
                />
                {seccion === 'resumen' && (
                  <ResumenNegocio
                    negocio={negocio}
                    licitacion={licitacion}
                    oportunidad={oportunidad}
                    onMontoChange={guardarMonto}
                    viabIA={viabIA}
                    onIrViabilidad={() => setSeccion('viabilidad')}
                    analisisIA={analisisIA}
                  />
                )}
                {seccion === 'fechas' && <FechasNegocio licitacion={licitacion} />}
                {seccion === 'criterios' && (
                  <CriteriosSection
                    criterios={oportunidad?.criterios_evaluacion}
                    analisisIA={analisisIA as any}
                    criteriosViabilidad={viabIA?.criterios_evaluacion?.criterios}
                    analizandoIA={false}
                    onIrAInteligencia={() => setSeccion('analisis')}
                  />
                )}
                {seccion === 'comentarios' && (
                  <ComentariosSection
                    codigoDecoded={negocio.licitacion_codigo}
                    negocioId={negocio.id}
                    estadoActual={claveVisibleDeNegocio(negocio)}
                    isAdmin={isAdmin}
                    onEstadoChanged={isAdmin || negocio.asignado_a === usuario?.id || usuario?.permisos?.editar_otros_negocios ? sincronizarEstadoPipeline : undefined}
                  />
                )}
              </>
            )}
            {/* Resultado agrupa Resultado/Competencia; solo existe una vez que el negocio ya
                Ganó o Perdió (hayResultado, ver arriba). */}
            {hayResultado && conResultado && (seccion === 'resultado' || seccion === 'competencia' || seccion === 'documentos_competencia') && (
              <>
                <SeccionTabs
                  items={[
                    { key: 'resultado', label: 'Resultado' },
                    // Competencia solo si está contratada (planes: lo no contratado no aparece).
                    ...(conCompetencia ? [{ key: 'competencia', label: 'Competencia' }] : []),
                    // Solo cuando la licitación ya está Aperturada (licitacion_apertura.aperturada).
                    ...(conCompetencia && negocio.aperturada ? [{ key: 'documentos_competencia', label: 'Documentos de Competencia' }] : []),
                  ]}
                  activo={seccion}
                  onSelect={k => setSeccion(k as Seccion)}
                />
                {seccion === 'resultado' && (
                  <>
                    <ResultadoSection codigo={negocio.licitacion_codigo} mpUrl={mpUrl} />
                    {isAdmin && <MarcaReadjudicada negocioId={negocio.id} />}
                  </>
                )}
                {seccion === 'competencia' && !conCompetencia && <ModuloBloqueadoPanel modulo="competencia" />}
                {seccion === 'competencia' && conCompetencia && (
                  <OfertasCompetencia codigo={negocio.licitacion_codigo} isAdmin={isAdmin} />
                )}
                {seccion === 'documentos_competencia' && !conCompetencia && <ModuloBloqueadoPanel modulo="competencia" />}
                {seccion === 'documentos_competencia' && conCompetencia && !!negocio.aperturada && (
                  <DocumentosCompetencia codigo={negocio.licitacion_codigo} />
                )}
              </>
            )}
            {seccion === 'items' && <SeccionItems licitacion={licitacion} analisisIA={analisisIA} productos={viabIA?.manifiesto_productos} />}
            {seccion === 'viabilidad' && (!conViabilidad
              ? <ModuloBloqueadoPanel modulo="viabilidad" />
              : esICA
                ? <ViabilidadIAPanel codigo={negocio.licitacion_codigo} onComplete={fetchViabIA} />
                : <div className="space-y-3"><div className="text-right"><Link href="/mi-empresa" className="text-xs font-medium text-teal-700 hover:underline">Perfil de mi empresa (lo que la IA usa para dictaminar)</Link></div><ViabilidadIAPanelCliente codigo={negocio.licitacion_codigo} /></div>)}
            {seccion === 'documentos' && (
              <div className="space-y-4">
              {/* Quien revisa los documentos sabe a qué empresa corresponden: la elige aquí, una vez, y los anexos se llenan con sus datos. */}
              <EmpresaPostulacionCard negocioId={negocio.id} empresaId={negocio.empresa_id} onChange={empresa_id => setNegocio(prev => prev ? { ...prev, empresa_id } : prev)} />
              <DocumentosSection
                codigoDecoded={negocio.licitacion_codigo}
                mpUrl={`https://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=${negocio.licitacion_codigo}`}
                documentosCache={documentos as any}
                cargandoDocs={loadingDocs}
                descargandoAuto={descargandoAuto}
                handleAutoDescargar={handleAutoDescargar}
                fetchDocumentos={fetchDocumentos}
                clasificando={clasificando}
                onReClasificar={handleClasificar}
                resumenClasificacion={resumenClasificacion}
                negocioId={negocio.id}
              />
              </div>
            )}
            {seccion === 'analisis' && !conIA && <ModuloBloqueadoPanel modulo="ia_chat" />}
            {seccion === 'analisis' && conIA && (
              <InteligenciaSection codigo={negocio.licitacion_codigo} documentosAnalizables={documentosAnalizables as any} nombreLicitacion={negocio.licitacion_nombre || negocio.licitacion_codigo} />
            )}
            {hayResultado && seccion === 'preguntas' && !conIA && <ModuloBloqueadoPanel modulo="ia_chat" />}
            {hayResultado && seccion === 'preguntas' && conIA && (
              <PreguntasSection codigoDecoded={negocio.licitacion_codigo} mpUrl={mpUrl} />
            )}
            {/* AUDITOR unificado (29-sep-2026): un solo módulo con el flujo en pestañas ARRIBA: Auditor (compra y técnico juntos, cada opción con sus dos
                verificadores) → Costeo → Checklist → Anexos. El checklist y los anexos salen del Auditor Técnico anterior (mismo componente, dos vistas). */}
            {(seccion === 'comercial' || seccion === 'auditor_compra' || seccion === 'costeo' || seccion === 'prepostulacion' || seccion === 'auditor_anexos') && (hayAuditorTecnico || hayAuditorCompra || hayCosteo) && (() => {
              const tab = seccion === 'auditor_compra' && hayAuditorCompra ? 'auditor_compra'
                : (seccion === 'prepostulacion' || seccion === 'auditor_anexos') && hayPrePostulacion ? 'prepostulacion'
                : seccion === 'comercial' && hayAuditorTecnico ? 'comercial'
                : primeraTabAuditor;
              return (
                <div className="space-y-4">
                  <SeccionTabs
                    items={[
                      ...(hayAuditorCompra ? [{ key: 'auditor_compra', label: 'Auditor · compra y técnico' }] : []),
                      ...(hayAuditorTecnico ? [{ key: 'comercial', label: 'Checklist', count: comercialPorAprobar }] : []),
                      ...(hayPrePostulacion ? [{ key: 'prepostulacion', label: 'Pre-postulación' }] : []),
                    ]}
                    activo={tab}
                    onSelect={k => setSeccion(k as Seccion)}
                  />
                  {tab === 'auditor_compra' && hayAuditorCompra && (
                    <AuditorOpcionesPanel archivosPorSubir={archivosAuditor} onArchivosTomados={() => setArchivosAuditor(null)} negocioId={negocio.id} licitacionCodigo={negocio.licitacion_codigo} puedeAprobar={isAdmin || !!usuario?.permisos?.aprobar_comercial || !!usuario?.permisos?.auditor_aprobar}
                      onIrAPrePostulacion={hayPrePostulacion ? () => setSeccion('prepostulacion') : undefined}
                      puedeERP={tieneModulo(usuario, 'compras')} uxV2={uxV2} />
                  )}
                  {tab === 'prepostulacion' && hayPrePostulacion && (
                    <PrePostulacionPanel negocioId={negocio.id} empresaId={negocio.empresa_id} onIrAlAuditor={() => setSeccion('auditor_compra')}
                      documentosSlot={hayAuditorTecnico ? (
                        <InformacionComercialSection key="oferta" vista="oferta" negocioId={negocio.id} licitacionCodigo={negocio.licitacion_codigo} empresaId={negocio.empresa_id}
                          estadoPipeline={negocio.estado_pipeline} onEmpresaChange={empresa_id => setNegocio(prev => prev ? { ...prev, empresa_id } : prev)} />
                      ) : undefined} />
                  )}
                  {tab === 'comercial' && hayAuditorTecnico && (
                    <InformacionComercialSection
                      key={tab}
                      vista="checklist"
                      negocioId={negocio.id}
                      licitacionCodigo={negocio.licitacion_codigo}
                      empresaId={negocio.empresa_id}
                      estadoPipeline={negocio.estado_pipeline}
                      onEmpresaChange={empresa_id => setNegocio(prev => prev ? { ...prev, empresa_id } : prev)}
                    />
                  )}
                </div>
              );
            })()}
            {(seccion === 'postulacion' || seccion === 'resumen_auditor') && isAdmin && hayPrePostulacion && (
              <div className="space-y-4">
                <PostulacionPanel negocioId={negocio.id} codigo={negocio.licitacion_codigo} onIrAPrePostulacion={() => setSeccion('prepostulacion')} />
                <PaqueteMercadoPublicoCard codigo={negocio.licitacion_codigo} />
                <ResumenAuditorPanel negocioId={negocio.id} onIrAlAuditor={() => setSeccion('auditor_compra')} />
              </div>
            )}
          </div>
        </div>

      </div>
      <Modal open={avisoAuditor} onClose={() => setAvisoAuditor(false)} size="sm" title="Se agregó el Auditor" subtitle="La licitación pasó a «En proceso»"
        footer={<div className="flex justify-end gap-2"><button onClick={() => setAvisoAuditor(false)} className="rounded-lg border border-linea px-3 py-1.5 text-sm font-medium text-tinta hover:bg-slate-50">Después</button><button onClick={() => { setAvisoAuditor(false); setSeccion(primeraTabAuditor); }} className="rounded-lg bg-marca px-3 py-1.5 text-sm font-semibold text-white hover:bg-marca-fuerte">Ir al Auditor</button></div>}>
        <p className="text-sm text-tinta">Ahora hay que trabajar el <b>costeo</b> y el <b>auditor</b>.</p>
        <p className="mt-2 text-sm text-tinta-2">En el Auditor subes las cotizaciones y las fichas técnicas de cada ítem, y el sistema revisa si cumplen con lo que piden las bases.</p>
      </Modal>
      </UxV2Ctx.Provider>
    </AppLayout>
  );
}

export default function DetalleNegocioPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-6 h-6 animate-spin text-zinc-400" />
      </div>
    }>
      <DetalleContent />
    </Suspense>
  );
}
