'use client';

// MÓDULO DE COMPRAS — listado transversal (Fase 1, spec §3-§5). Un negocio ganado por fila: quién
// lo tiene, si vence el plazo de asignación, si es urgente y cuánto avanzó de sus tareas. El
// detalle completo (resumen ejecutivo + tareas) vive en la pestaña "Compras" de cada negocio.
import { useCerrarConEsc } from '@/app/lib/use-cerrar-con-esc';
import { Fragment, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import dayjs from 'dayjs';
import { AppLayout } from '@/app/components/AppLayout';
import { useSession } from '@/app/lib/session-context';
import { useToast } from '@/app/components/ui/toast';
import { Banner } from '@/app/components/ui/Banner';
import { MultiSelect } from '@/app/components/ui/MultiSelect';
import { Select } from '@/app/components/ui/Select';
import { ModalElegirEncargado } from './[negocioId]/ModalElegirEncargado';
import { colorUsuario, inicialesUsuario } from '@/app/lib/user-color';
import { useRealtime } from '@/app/lib/use-realtime';
import { fechaHoraParaExcel, hojaDeFilas } from '@/app/lib/exportar-fechas';
import { GanttComprasCard } from '@/app/negocios/[id]/GanttComprasCard';
import type { FaseTarea, HitosGantt as HitosPlan } from '@/app/lib/compras-plan';
import { IconShoppingCart as ShoppingCart, IconLoader2 as Loader2, IconBuilding as Building2, IconArrowUpRight as ArrowUpRight, IconSearch as Search, IconFilter as Filter, IconX as X, IconCalendar as Calendar, IconUsers as Users, IconArrowsUpDown as ArrowUpDown, IconAlertTriangle as AlertTriangle, IconClock as Clock, IconUserPlus as UserPlus, IconCircleCheck as CheckCircle2, IconChartBar as BarChart3, IconChevronLeft as ChevronLeft, IconChevronRight as ChevronRight, IconChevronsLeft as ChevronsLeft, IconChevronsRight as ChevronsRight, IconList as List, IconPackage as PackageCheck, IconCircleX as XCircle, IconArrowBackUp as Undo2, IconPencil as Pencil, IconTimeline as GanttChart, IconChartLine as LineChart, IconZoomIn as ZoomIn, IconZoomOut as ZoomOut, IconDiamond as Diamond, IconDownload as Download, IconShieldCheck as ShieldCheck, IconReceipt as Receipt } from '@tabler/icons-react';
import { Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Estado } from '@/app/components/ui/kit/Tarjeta';

type CierreLegado = 'ENTREGADA' | 'NO_REALIZADA' | 'PRECOMPRA_SIN_ADJUDICAR' | 'OC_CANCELADA';
type EstadoTareaGantt = 'PENDIENTE' | 'EN_CURSO' | 'HECHA';

interface TareaGantt {
  id: number; titulo: string; categoria: string; estado: EstadoTareaGantt; responsableNombre: string | null;
  plazoAt: string | null; creadoAt: string; cerradoAt: string | null; vencida: boolean;
  fase: FaseTarea | null; planInicioAt: string | null; planFinAt: string | null;
}


interface ComprasFila {
  negocioId: number; licitacionCodigo: string; licitacionNombre: string | null; licitacionOrganismo: string | null;
  licitacionRegion: string | null;
  empresaId: number | null; empresaNombre: string | null;
  urgente: boolean; asignadoA: number | null; asignadoNombre: string | null; asignadoAt: string | null;
  vencimientoAsignacionAt: string; ganadoAt: string; montoNuestro: number | null;
  tareasTotal: number; tareasHechas: number; tareasVencidas: number;
  ocFecha: string | null;
  cierreLegado: CierreLegado | null;
  facturasVenta?: number;   // facturas de venta cargadas en la ficha (compras_factura_venta)
  estadoCompra: EstadoDeLaCompra;   // Abierta / En proceso / Entregada / Pagada / Cancelada (migration-203)
  precompra: boolean;
  adjudicacionEstimadaAt: string | null;
  plazoEntregaDias: number | null;
  fielCumplimiento?: boolean;
  postuladoPorNombre: string | null;
  postuladaAt: string | null;
  plazoAceptacionOCDias: number | null;
  hitoInicioPlazo: string | null;
  hitosGantt: HitosPlan | null;
  tareasGantt: TareaGantt[];
}
interface Candidato { id: number; nombre: string | null; carga: number }

// Pestaña «Licitaciones por avances»: negocios abiertos con su avance = tareas hechas / tareas totales.
function VistaAvancesCompras({ negocios }: { negocios: ComprasFila[] }) {
  const filas = negocios
    .map(f => ({ f, pct: f.tareasTotal > 0 ? Math.round((f.tareasHechas / f.tareasTotal) * 100) : 0 }))
    .sort((a, b) => b.pct - a.pct || b.f.tareasHechas - a.f.tareasHechas);
  const promedio = filas.length ? Math.round(filas.reduce((s, x) => s + x.pct, 0) / filas.length) : 0;
  const color = (pct: number, venc: number) => venc > 0 ? 'bg-rose-500' : pct >= 100 ? 'bg-emerald-600' : pct >= 50 ? 'bg-teal-600' : 'bg-amber-500';
  return (
    <div className="rounded-xl border border-linea dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-linea dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40">
        <span className="text-[12px] font-semibold text-tinta-2 dark:text-slate-400">{filas.length} licitaciones en trabajo</span>
        <span className="text-[12px] text-tinta-2 dark:text-slate-400">Avance promedio <b className="text-tinta dark:text-slate-100 tabular-nums">{promedio}%</b></span>
      </div>
      <ul className="divide-y divide-linea dark:divide-slate-800">
        {filas.map(({ f, pct }) => (
          <li key={f.negocioId}>
            <Link href={`/compras/${f.negocioId}`} className="flex items-center gap-4 px-4 py-3 hover:bg-slate-50 transition-colors">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold text-tinta dark:text-slate-100 truncate">{f.licitacionNombre || f.licitacionCodigo}</span>
                <span className="block text-xs text-tinta-2 dark:text-slate-400 truncate">
                  {f.licitacionCodigo}{f.asignadoNombre ? ` · ${f.asignadoNombre}` : ' · Sin asignar'}
                  {f.tareasVencidas > 0 ? ` · ${f.tareasVencidas} tarea(s) vencida(s)` : ''}
                </span>
              </span>
              <span className="hidden sm:block w-48 h-2 rounded-full bg-slate-100 overflow-hidden flex-shrink-0">
                <span className={`block h-full ${color(pct, f.tareasVencidas)}`} style={{ width: `${pct}%` }} />
              </span>
              <span className="w-24 text-right flex-shrink-0">
                <span className="block text-[15px] font-semibold tabular-nums text-tinta dark:text-slate-100">{pct}%</span>
                <span className="block text-xs text-tinta-2 dark:text-slate-400 tabular-nums">{f.tareasTotal > 0 ? `${f.tareasHechas}/${f.tareasTotal} tareas` : 'sin tareas'}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

import { EstadoCompraControl, EtiquetaEstadoCompra } from './EstadoCompraControl';
import { ETIQUETA_ESTADO_COMPRA, type EstadoCompra as EstadoDeLaCompra } from '@/app/lib/compras-estado-core';

// Marca «Factura» (pedido del dueño, 23-nov-2026): a simple vista se ve qué licitaciones ya tienen factura de venta; el clic lleva
// a Entrega y cierre → Factura y cierre, donde está (y donde se abre).
function MarcaFactura({ f }: { f: { negocioId: number; facturasVenta?: number } }) {
  const n = f.facturasVenta ?? 0;
  if (n <= 0) return null;
  return (
    <Link href={`/compras/${f.negocioId}?fase=entrega&pestana=costoreal`} title={`${n} factura(s) de venta cargada(s): abrir`} data-testid="marca-factura"
      className="inline-flex items-center gap-1 flex-shrink-0 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-full px-2 py-0.5 whitespace-nowrap">
      <Receipt size={11} /> Factura{n > 1 ? ` ×${n}` : ''}
    </Link>
  );
}

// Etiqueta de la empresa que postuló (pedido del dueño, 24-nov-2026): se ve en la lista si la licitación es de Inversiones Claro o de
// Comercial MP sin abrirla (importa porque solo Claro factura por este Obuma).
function EtiquetaEmpresa({ f }: { f: { empresaNombre: string | null } }) {
  const n = f.empresaNombre?.trim();
  if (!n) return null;
  const claro = /claro/i.test(n), mp = /comercial\s*mp/i.test(n);
  const corto = claro ? 'Claro' : mp ? 'Comercial MP' : n.split(/\s+/)[0];
  // licitank-ui: texto con punto de color (nada de pastillas ni violeta). Claro = cian, Comercial MP = pizarra, otra = gris claro.
  const color = claro ? '#0891b2' : mp ? '#64748b' : '#94a3b8';
  return (
    <span title={`Empresa: ${n}`} data-testid="etiqueta-empresa"
      className="flex-shrink-0 text-xs font-medium text-tinta-2 dark:text-slate-400"><Estado color={color}>{corto}</Estado></span>
  );
}

const SS_COMPRAS_FILTROS = 'compras:filtros:v1';
// Pestañas de Compras (11-nov-2026): abierta = sin marca de cierre; cerrada = entregada; cancelada = OC cancelada por el organismo o no realizada.
type EstadoCompra = 'abiertas' | 'en_proceso' | 'entregadas' | 'cerradas' | 'pagadas' | 'canceladas' | 'todas';
// Estado de la compra (23-nov-2026): Abierta → En proceso → Entregada → Cerrada (= Pagada) o Cancelada.
const estadoDeCompra = (f: { estadoCompra: EstadoDeLaCompra }): Exclude<EstadoCompra, 'todas'> =>
  f.estadoCompra === 'EN_PROCESO' ? 'en_proceso' : f.estadoCompra === 'ENTREGADA' ? 'entregadas'
    : f.estadoCompra === 'CERRADA' ? 'cerradas' : f.estadoCompra === 'PAGADA' ? 'pagadas' : f.estadoCompra === 'CANCELADA' ? 'canceladas' : 'abiertas';

// Semáforo de la lista (2-dic-2026): 0 = la OC del cliente aún no llega, 1 = falta encargado o hay tareas vencidas, 2 = al día.
// null = pre-compra o compra ya cerrada/cancelada/pagada: no compite ni se pinta.
const nivelCompra = (f: ComprasFila): 0 | 1 | 2 | null => {
  if (f.precompra || f.cierreLegado || f.estadoCompra === 'CERRADA' || f.estadoCompra === 'PAGADA' || f.estadoCompra === 'CANCELADA') return null;
  if (!f.ocFecha) return 0;
  return !f.asignadoA || f.tareasVencidas > 0 ? 1 : 2;
};

// "Urgente" = Cadena de Urgencia (§3.7/§15.2): el plazo de entrega OFERTADO es menor a 3 días —
// no es una cuenta regresiva desde hoy, es que el compromiso mismo era muy corto. Un solo texto
// para no repetir la frase en cada lugar donde se explica.
const explicacionUrgente = (f: ComprasFila) =>
  f.plazoEntregaDias != null
    ? `Urgente: el plazo de entrega ofertado es de ${f.plazoEntregaDias} día(s) — menos de 3, entra en la Cadena de Urgencia.`
    : 'Urgente: el plazo de entrega ofertado es menor a 3 días (Cadena de Urgencia).';

// Lugar corto de la licitación: la comuna si el organismo es una municipalidad («Ilustre Municipalidad de
// Futrono» → «Futrono»); si no, la región sin el prefijo («Región de Coquimbo» → «Coquimbo»).
function lugarCorto(f: Pick<ComprasFila, 'licitacionOrganismo' | 'licitacionRegion'>): string | null {
  const m = f.licitacionOrganismo?.match(/municipalidad\s+de\s+(.+)$/i);
  if (m) return m[1].trim().toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase());
  const r = f.licitacionRegion?.replace(/^regi[oó]n\s+(?:de\s+los\s+|de\s+las\s+|de\s+la\s+|del\s+|de\s+)?/i, '').trim();
  return r || null;
}

type Orden = 'reciente' | 'antiguo' | 'monto_desc' | 'monto_asc';
type Vista = 'gantt' | 'lista' | 'mes';

// Chip de perfil asignado — mismo par color+iniciales que Negocios (app/lib/user-color.ts), para
// reconocer a la misma persona de un vistazo entre módulos, pero acá en círculo relleno (no punto)
// porque en Compras el encargado es UN dato central de la fila, no un filtro de fondo.
function AvatarAsignado({ nombre, seed, size = 22 }: { nombre: string | null; seed: string | number | null; size?: number }) {
  if (!nombre) return null;
  return (
    <span
      style={{ background: colorUsuario(seed), width: size, height: size, fontSize: size * 0.4 }}
      className="inline-flex items-center justify-center rounded-full text-white font-semibold flex-shrink-0"
      title={nombre}
    >
      {inicialesUsuario(nombre, null)}
    </span>
  );
}

const fmtCLP = (n: number | null) => n == null ? '—' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
// Versión abreviada del monto para las tarjetas compactas (vista de 2/3 meses) — el monto completo
// no cabía y se cortaba a la mitad ("$2..."), que es justo el dato que no puede perderse. Redondea
// a 1 decimal en millones/miles.
const fmtCLPCorto = (n: number | null) => {
  if (n == null) return '—';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(1).replace('.0', '')}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(1).replace('.0', '')}K`;
  return `$${n}`;
};
const fmtFecha = (s: string) => {
  try { return new Date(s.replace(' ', 'T')).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  catch { return s; }
};
// ocFecha viene solo con día (la OC trae fecha, no hora) — formato corto aparte para no mostrar
// "00:00" como si fuera una hora real.
const fmtFechaCorta = (s: string) => {
  try { return new Date(`${s}T00:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
  catch { return s; }
};

// Cuándo se ganó, en palabras («hoy», «ayer», «hace 3 días») y con día y hora corta, para ubicar la más nueva de un vistazo.
const haceCuanto = (ganadoAt: string): string => {
  const d = dayjs(ganadoAt.slice(0, 10)); const n = dayjs().startOf('day').diff(d, 'day');
  return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : `hace ${n} días`;
};
const diaHoraCorta = (ganadoAt: string): string => `${ganadoAt.slice(8, 10)}-${ganadoAt.slice(5, 7)} ${ganadoAt.slice(11, 16)}`;
const ChipUltimaGanada = () => (
  <span title="La licitación que se ganó más recientemente"
    className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 flex-shrink-0"><span className="w-1.5 h-1.5 rounded-full bg-rose-500" />Última ganada</span>
);

// Botones de cierre legado (backlog histórico) — deliberadamente separados del flujo de
// Entrega/Fracaso (ver app/lib/compras.ts, marcarCierreLegado). Solo jefe de ventas.
function AccionesCierreLegado({ f, onCambio }: { f: ComprasFila; onCambio: () => void }) {
  const toast = useToast();
  const [cargando, setCargando] = useState(false);
  const [confirmar, setConfirmar] = useState<CierreLegado | null>(null);

  const marcar = async (estado: CierreLegado) => {
    setCargando(true);
    try {
      const res = await fetch(`/api/compras/${f.negocioId}/cierre-legado`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ estado }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo marcar');
      toast.success(estado === 'ENTREGADA' ? 'Marcada como entregada' : 'Marcada como no realizada');
      onCambio();
    } catch (e: any) {
      toast.error('No se pudo marcar', e.message);
    } finally {
      setCargando(false);
    }
  };

  const deshacer = async () => {
    setCargando(true);
    try {
      const res = await fetch(`/api/compras/${f.negocioId}/cierre-legado`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo deshacer');
      onCambio();
    } catch (e: any) {
      toast.error('No se pudo deshacer', e.message);
    } finally {
      setCargando(false);
    }
  };

  if (f.cierreLegado) {
    return (
      <div className="flex items-center gap-2">
        <span className={`inline-flex items-center gap-1 text-xs font-medium ${
          f.cierreLegado === 'ENTREGADA' ? 'text-emerald-700' : 'text-tinta-2 dark:text-slate-400'
        }`}>
          {f.cierreLegado === 'ENTREGADA' ? <PackageCheck size={11} /> : <XCircle size={11} />}
          {f.cierreLegado === 'ENTREGADA' ? 'Licitación cerrada' : f.cierreLegado === 'PRECOMPRA_SIN_ADJUDICAR' ? 'Pre-compra sin adjudicar' : f.cierreLegado === 'OC_CANCELADA' ? 'Cancelada (OC cancelada)' : 'Cancelada (no realizada)'}
        </span>
        <button onClick={deshacer} disabled={cargando} title="Deshacer"
          className="text-tinta-2 hover:text-zinc-600 disabled:opacity-50"><Undo2 size={13} /></button>
      </div>
    );
  }

  // Una pre-compra (aún sin adjudicación firme) no se entrega ni se da por no realizada: se cierra sola según el estado de la licitación.
  if (f.precompra) return null;

  // Auditoría 07-oct-2026: estos dos eran botones de UN clic con aspecto de etiqueta de estado y cerraban el negocio sin preguntar.
  // Ahora dicen que son acciones y piden confirmar (sin diálogos del navegador: segundo clic dentro de 5 s).
  const pedir = (estado: CierreLegado) => {
    if (confirmar === estado) { setConfirmar(null); marcar(estado); return; }
    setConfirmar(estado);
    setTimeout(() => setConfirmar(c => (c === estado ? null : c)), 5000);
  };
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs text-tinta-2 mr-0.5">Solo tú:</span>
      <button onClick={() => pedir('ENTREGADA')} disabled={cargando} title="Cierra la licitación (queda en la pestaña Cerradas). Se puede deshacer."
        className={`inline-flex items-center gap-1 text-xs font-semibold disabled:opacity-50 px-2 py-1 rounded-lg transition-colors ${confirmar === 'ENTREGADA' ? 'text-white bg-emerald-600' : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'}`}>
        <PackageCheck size={11} /> {confirmar === 'ENTREGADA' ? '¿Confirmar cierre?' : 'Cerrar licitación'}
      </button>
      <button onClick={() => pedir('NO_REALIZADA')} disabled={cargando} title="Marca la licitación como cancelada (queda en la pestaña Canceladas). Se puede deshacer."
        className={`inline-flex items-center gap-1 text-xs font-semibold disabled:opacity-50 px-2 py-1 rounded-lg transition-colors ${confirmar === 'NO_REALIZADA' ? 'text-white bg-zinc-600' : 'text-tinta-2 dark:text-slate-400 bg-slate-100 hover:bg-slate-200'}`}>
        <XCircle size={11} /> {confirmar === 'NO_REALIZADA' ? '¿Confirmar cancelación?' : 'Licitación cancelada'}
      </button>
    </div>
  );
}

// Datos de Obuma de una licitación cerrada/cancelada (11-nov-2026): así su fila no sale vacía. Viene de /api/compras/cerradas (snapshot de proyectos + OC sincronizadas).
interface ObumaDeCerrada {
  proyecto: { folio: number | null; estado: string | null; nombre: string | null; cliente: string | null; fechaIngreso: string | null;
    presupuesto: number | null; costo: number | null; precioNeto: number | null; facturadoMonto: number | null;
    totalGastado: number; cantidadOc: number; totalFacturado: number; cantidadFacturas: number } | null;
  ocs: { folio: string | null; fecha: string | null; estado: string | null; proveedor: string | null; total: number;
    facturas: { tipo: string; folio: string; total: number | null; fecha: string | null; proveedor: string | null; xml: string | null }[] }[];
  totalOc: number;
  documentos: { folio: string; tipo: string; proveedor: string | null; total: number; fecha: string | null; observacion: string | null }[];
}
function PanelObumaCerrada({ o, negocioId }: { o: ObumaDeCerrada | undefined; negocioId: number }) {
  if (!o) return <p className="text-xs text-tinta-2 border-t border-linea dark:border-slate-800 pt-2">Cargando datos de Obuma…</p>;
  const p = o.proyecto;
  if (!p && o.ocs.length === 0) return <p className="text-xs text-tinta-2 border-t border-linea dark:border-slate-800 pt-2">Sin datos en Obuma: no hay proyecto ni órdenes de compra de esta licitación.</p>;
  const margen = p && p.precioNeto && p.costo != null ? p.precioNeto - p.costo : null;
  const dato = (etq: string, v: string) => (
    <div className="min-w-[92px]"><p className="text-xs text-tinta-2">{etq}</p><p className="text-[12.5px] font-semibold text-tinta dark:text-slate-100 tabular-nums">{v}</p></div>
  );
  return (
    <div className="border-t border-linea dark:border-slate-800 pt-2 space-y-2">
      <p className="text-xs text-tinta-2 dark:text-slate-400">
        <span className="font-semibold text-tinta dark:text-slate-200">Obuma</span>
        {p ? <> · Proyecto <span className="font-semibold text-tinta dark:text-slate-200">#{p.folio ?? '—'}</span> · {p.estado ?? 'sin estado'}{p.fechaIngreso ? ` · creado ${fmtFecha(p.fechaIngreso)}` : ''}</> : ' · sin proyecto asociado'}
        {p?.cliente ? <> · {p.cliente}</> : null}
      </p>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5">
        {p && dato('Presupuesto', fmtCLP(p.presupuesto))}
        {p && dato('Costo', fmtCLP(p.costo))}
        {p && dato('Precio neto', fmtCLP(p.precioNeto))}
        {p && dato('Facturado', fmtCLP(p.facturadoMonto))}
        {margen != null && dato('Margen neto', fmtCLP(margen))}
        {dato('OC a proveedores', `${o.ocs.length} · ${fmtCLP(o.totalOc)}`)}
        {p && p.cantidadFacturas > 0 && dato('Facturas de compra', `${p.cantidadFacturas} · ${fmtCLP(p.totalFacturado)}`)}
      </div>
      {o.ocs.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-teal-700 font-semibold">Ver las {o.ocs.length} orden(es) de compra y sus facturas</summary>
          <div className="mt-1.5 divide-y divide-linea dark:divide-slate-800 border border-linea dark:border-slate-800 rounded-lg">
            {o.ocs.map((c, i) => (
              <div key={i} className="px-2.5 py-1.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-tinta dark:text-slate-200 truncate">OC {c.folio ?? '—'}{c.fecha ? ` · ${fmtFecha(c.fecha)}` : ''} · {c.proveedor ?? 'sin proveedor'}{c.estado ? ` · ${c.estado}` : ''}</span>
                  <span className="font-semibold text-tinta dark:text-slate-100 tabular-nums flex-shrink-0">{fmtCLP(c.total)}</span>
                </div>
                {c.facturas.map((fa, j) => (
                  <div key={j} className="flex items-center justify-between gap-3 pl-4 text-tinta-2 dark:text-slate-400">
                    <span className="truncate">Factura {fa.tipo ? `T${fa.tipo} ` : ''}N° {fa.folio}{fa.fecha ? ` · ${fmtFecha(fa.fecha)}` : ''}{fa.xml ? <> · <a href={fa.xml} target="_blank" rel="noreferrer" className="text-teal-700 hover:underline">XML</a></> : null}</span>
                    <span className="tabular-nums flex-shrink-0">{fmtCLP(fa.total)}</span>
                  </div>
                ))}
                {c.facturas.length === 0 && <p className="pl-4 text-tinta-2">Sin factura enlazada en Obuma</p>}
              </div>
            ))}
          </div>
        </details>
      )}
      {o.documentos.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-teal-700 font-semibold">Ver los {o.documentos.length} documento(s) contabilizados en el proyecto</summary>
          <div className="mt-1.5 divide-y divide-linea dark:divide-slate-800 border border-linea dark:border-slate-800 rounded-lg">
            {o.documentos.map((d, i) => (
              <div key={i} className="flex items-center justify-between gap-3 px-2.5 py-1.5">
                <span className="text-tinta-2 dark:text-slate-400 truncate">{d.tipo === '61' ? 'Nota de crédito' : d.tipo === '33' ? 'Factura' : d.tipo === '0' ? 'Gasto' : `Doc ${d.tipo}`} {d.folio}{d.fecha ? ` · ${fmtFecha(d.fecha)}` : ''} · {d.proveedor ?? d.observacion ?? 'gasto propio'}</span>
                <span className="font-semibold text-tinta dark:text-slate-100 tabular-nums flex-shrink-0">{fmtCLP(d.total)}</span>
              </div>
            ))}
          </div>
        </details>
      )}
      <Link href={`/compras/${negocioId}`} className="inline-block text-xs font-semibold text-teal-700 hover:underline">Abrir el resumen del negocio →</Link>
    </div>
  );
}

function FilaCompras({ f, esJefeDeVentas, esAdmin, puedeCerrar, puedeEstado, candidatos, onAsignado, ultimaUrgente, obuma }: {
  f: ComprasFila; esJefeDeVentas: boolean; esAdmin: boolean; puedeCerrar: boolean; puedeEstado: boolean; candidatos: Candidato[]; onAsignado: () => void; ultimaUrgente?: boolean; obuma?: ObumaDeCerrada;
}) {
  const toast = useToast();
  const [asignando, setAsignando] = useState(false);
  // Reasignar (pedido explícito del usuario, 15-sep-2026): antes solo se podía elegir encargado
  // mientras el negocio estaba "sin asignar" — una vez asignado no había forma de cambiarlo desde
  // acá. El endpoint /asignar ya soportaba reasignar (no valida "ya tiene encargado"), solo faltaba
  // la UI.
  const [modalEncargado, setModalEncargado] = useState(false);
  const vencimientoPasado = new Date(f.vencimientoAsignacionAt.replace(' ', 'T')).getTime() < Date.now();

  const asignar = async (encargadoId: number) => {
    setAsignando(true);
    try {
      const res = await fetch(`/api/compras/${f.negocioId}/asignar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ encargadoId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo asignar');
      toast.success('Encargado asignado');
      setModalEncargado(false);
      onAsignado();
    } catch (e: any) {
      toast.error('No se pudo asignar', e.message);
    } finally {
      setAsignando(false);
    }
  };

  return (
    <div data-nivel={nivelCompra(f) ?? undefined} className={`rounded-xl border overflow-hidden ${nivelCompra(f) === 2 ? 'bg-emerald-50 dark:bg-emerald-950/30' : nivelCompra(f) != null ? 'bg-orange-50 dark:bg-orange-950/30' : 'bg-white dark:bg-slate-900'} ${f.urgente ? 'border-rose-200' : nivelCompra(f) === 2 ? 'border-emerald-200' : nivelCompra(f) != null ? 'border-orange-200' : 'border-linea dark:border-slate-800'}`}>
      <ModalElegirEncargado open={modalEncargado} onClose={() => setModalEncargado(false)} candidatos={candidatos}
        actualId={f.asignadoA ?? null} guardando={asignando} onConfirmar={asignar} />
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-xs font-mono text-tinta-2">{f.licitacionCodigo}</p>
            {ultimaUrgente && <ChipUltimaGanada />}
            {f.precompra && (
              <span title="Posible adjudicación: se puede cotizar y costear, pero aún no emitir órdenes de compra ni crear SKU en Obuma."
                className="inline-flex items-center gap-1.5 text-xs font-medium text-tinta-2 dark:text-slate-400 cursor-help">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />Pre-compra
              </span>
            )}
            <span className="text-xs text-tinta-2 dark:text-slate-400" title={f.precompra ? 'Fecha estimada de adjudicación según Mercado Público' : `Ganado ${fmtFecha(f.ganadoAt)}`}>{f.precompra
                ? (f.adjudicacionEstimadaAt ? <>Adjudicación estimada <b className="font-semibold">{fmtFechaCorta(f.adjudicacionEstimadaAt)}</b></> : 'Sin fecha de adjudicación informada')
                : <>Ganada <b className="font-semibold">{haceCuanto(f.ganadoAt)}</b> · {diaHoraCorta(f.ganadoAt)}</>}</span>
            {f.postuladaAt && (
              <span className="text-xs text-tinta-2 dark:text-slate-400" title={f.postuladoPorNombre ? `Postuló ${f.postuladoPorNombre}` : undefined}>
                Postulada <b className="font-semibold">{fmtFecha(f.postuladaAt)}</b>
              </span>
            )}
            {f.ocFecha && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                <PackageCheck size={11} /> OC {fmtFechaCorta(f.ocFecha)}
              </span>
            )}
            {f.urgente ? (
              <span title={explicacionUrgente(f)}
                className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 cursor-help">
                <AlertTriangle size={10} /> Urgente{f.plazoEntregaDias != null ? ` · entrega en ${f.plazoEntregaDias} día(s)` : ''}
              </span>
            ) : f.plazoEntregaDias != null && (
              // Plazo de entrega visible siempre, no solo cuando es urgente — pedido explícito del
              // usuario, 16-sep-2026: necesita ver los días de TODAS las licitaciones de Compras
              // para transcribirlos al Auditor Técnico.
              <span title="Plazo de entrega ofertado"
                className="inline-flex items-center gap-1 text-xs text-tinta-2 dark:text-slate-400">
                <Clock size={10} /> Entrega: {f.plazoEntregaDias} día(s)
              </span>
            )}
          </div>
          <div className="flex items-start gap-2 mt-0.5">
            <Link href={`/compras/${f.negocioId}`} className="block text-[13.5px] font-semibold text-tinta dark:text-slate-100 hover:text-teal-700 leading-snug min-w-0">
              {f.licitacionNombre || f.licitacionCodigo}
            </Link>
            <MarcaFactura f={f} />
          </div>
          <div className="flex items-center gap-3 mt-1 text-xs text-tinta-2 dark:text-slate-400 flex-wrap">
            {f.licitacionOrganismo && <span className="flex items-center gap-1"><Building2 size={11} /> {f.licitacionOrganismo}</span>}
            {f.tareasTotal > 0 && (
              <span className={`flex items-center gap-1 ${f.tareasVencidas > 0 ? 'text-rose-600 font-semibold' : ''}`}>
                <CheckCircle2 size={11} /> {f.tareasHechas}/{f.tareasTotal} tareas
                {f.tareasVencidas > 0 && ` · ${f.tareasVencidas} vencida(s)`}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3 flex-shrink-0">
          <span className="text-[12px] font-semibold text-tinta-2 dark:text-slate-400">{fmtCLP(f.montoNuestro)}</span>
          <Link href={`/compras/${f.negocioId}`} className="text-tinta-2 hover:text-teal-600"><ArrowUpRight size={16} /></Link>
        </div>
      </div>

      <div className="border-t border-linea dark:border-slate-800 px-4 py-2.5 bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
        {f.asignadoA ? (
          <p className="text-[12px] text-tinta-2 dark:text-slate-400 flex items-center gap-1.5">
            <AvatarAsignado nombre={f.asignadoNombre} seed={f.asignadoA} />
            <span className="font-semibold text-tinta dark:text-slate-100">{f.asignadoNombre}</span>
            <span className="text-tinta-2"> — asignado {fmtFecha(f.asignadoAt || f.ganadoAt)}</span>
            {esAdmin && (
              <button onClick={() => setModalEncargado(true)} title="Cambiar encargado"
                className="text-tinta-2 hover:text-teal-600"><Pencil size={12} /></button>
            )}
          </p>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-xs flex items-center gap-1 ${vencimientoPasado ? 'text-rose-600 font-semibold' : 'text-amber-600'}`}>
              <Clock size={12} /> {vencimientoPasado ? 'Plazo vencido — se asigna solo' : `Sin asignar (vence ${fmtFecha(f.vencimientoAsignacionAt)})`}
            </span>
            {esJefeDeVentas && (
              <>
                <button onClick={() => setModalEncargado(true)} disabled={asignando}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 px-2.5 py-1.5 rounded-lg">
                  <UserPlus size={12} /> Elegir encargado
                </button>
              </>
            )}
          </div>
        )}
        {/* Estado de la compra (23-nov-2026): Abierta → En proceso → Entregada → Pagada, o Cancelada con motivo. */}
        {!f.precompra && !f.cierreLegado && <EstadoCompraControl negocioId={f.negocioId} estado={f.estadoCompra} puede={puedeEstado} onCambio={onAsignado} />}
        {/* Deshacer un cierre/cancelación: solo el dueño. */}
        {puedeCerrar && !!f.cierreLegado && <AccionesCierreLegado f={f} onCambio={onAsignado} />}
      </div>
      {f.cierreLegado && !f.precompra && <div className="px-4 pb-3"><PanelObumaCerrada o={obuma} negocioId={f.negocioId} /></div>}
    </div>
  );
}

// ── Vista mensual (por fecha de ganado_at) ──────────────────────────────────────────
// Pasó por dos anclas antes de esta (11-sep-2026): fecha de cierre (no sirve, el negocio ya se
// ganó — la licitación cerró hace semanas) y fecha de la OC (§3.6, `oc_aceptada_at`/
// `oc_emitida_at`) — se descartó porque esa fecha varía según lo que pida cada organismo en sus
// propias bases, no es comparable entre negocios. `ganado_at` (fecha real de adjudicación) es la
// única segura y consistente para todos — pedido explícito del usuario. La fecha de la OC se
// sigue mostrando como dato informativo en cada tarjeta ("OC dd-mm-aaaa"), solo que ya no ordena
// el calendario.
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

// Tarjeta de negocio dentro de un cuadro del mes — mismos campos que FilaCompras (lista), apilados
// en vertical porque la columna del día es angosta. Pedido explícito del usuario: "quiero que me
// entregue la misma info que me entregaba en lista, pero en el cuadro del día".
function TarjetaDiaCompras({ f, compacta = false }: { f: ComprasFila; compacta?: boolean }) {
  // Variante compacta (vista de 2/3 meses a la vez, pedido explícito del usuario 16-sep-2026):
  // el cuadro del día es mucho más chico, así que se corta a lo esencial — nombre, monto,
  // plazo/urgente y encargado — pero sin perder el dato que importa (código, organismo y tareas
  // se sacrifican, se ven completos abriendo el "+N más" o entrando al negocio).
  if (compacta) {
    return (
      <Link href={`/compras/${f.negocioId}`}
        title={`${f.licitacionNombre || f.licitacionCodigo} — ${fmtCLP(f.montoNuestro)}`}
        className={`block rounded-md border border-linea dark:border-slate-800 bg-white dark:bg-slate-900 px-1.5 py-1 shadow-tarjeta transition-all hover:shadow-tarjeta-hover ${f.urgente ? 'ring-1 ring-rose-100' : ''}`}>
        <p className="text-xs font-semibold text-tinta dark:text-slate-100 leading-snug line-clamp-2">{f.licitacionNombre || f.licitacionCodigo}</p>
        <div className="flex items-center justify-between gap-1 mt-0.5">
          <span className="text-[9.5px] font-semibold text-teal-700 flex-shrink-0">{fmtCLPCorto(f.montoNuestro)}</span>
          {f.urgente ? (
            <span title={explicacionUrgente(f)} className="inline-flex items-center gap-0.5 text-xs font-medium text-rose-700 flex-shrink-0 cursor-help">
              <AlertTriangle size={7} /> {f.plazoEntregaDias != null ? `${f.plazoEntregaDias}d` : 'Urg'}
            </span>
          ) : f.plazoEntregaDias != null && (
            <span title="Plazo de entrega ofertado" className="text-xs text-tinta-2 flex-shrink-0">{f.plazoEntregaDias}d</span>
          )}
        </div>
        <div className="flex items-center gap-1 mt-0.5">
          <AvatarAsignado nombre={f.asignadoNombre} seed={f.asignadoA ?? f.asignadoNombre} size={13} />
          <span className="text-xs font-medium text-tinta-2 dark:text-slate-400 truncate">{f.asignadoNombre || 'Sin asignar'}</span>
        </div>
      </Link>
    );
  }
  return (
    <Link href={`/compras/${f.negocioId}`}
      className={`block rounded-lg border border-linea dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 shadow-tarjeta transition-all hover:shadow-tarjeta-hover hover:-translate-y-0.5 ${f.urgente ? 'ring-1 ring-rose-100' : ''}`}>
      <div className="flex items-center justify-between gap-1">
        <p className="text-[9.5px] font-mono text-tinta-2">{f.licitacionCodigo}</p>
        {f.cierreLegado ? (
          <span className={`inline-flex items-center gap-0.5 text-xs font-medium flex-shrink-0 ${
            f.cierreLegado === 'ENTREGADA' ? 'text-emerald-700' : 'text-tinta-2 dark:text-slate-400'
          }`}>
            {f.cierreLegado === 'ENTREGADA' ? <PackageCheck size={8} /> : <XCircle size={8} />}
            {f.cierreLegado === 'ENTREGADA' ? 'Cerrada' : 'Cancelada'}
          </span>
        ) : f.urgente ? (
          <span title={explicacionUrgente(f)}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-rose-700 flex-shrink-0 cursor-help">
            <AlertTriangle size={8} /> Urgente{f.plazoEntregaDias != null ? ` · ${f.plazoEntregaDias}d` : ''}
          </span>
        ) : f.plazoEntregaDias != null && (
          <span title="Plazo de entrega ofertado"
            className="inline-flex items-center gap-0.5 text-xs text-tinta-2 dark:text-slate-400 flex-shrink-0">
            <Clock size={8} /> {f.plazoEntregaDias}d
          </span>
        )}
      </div>
      <p className="text-[12px] font-semibold text-tinta dark:text-slate-100 leading-snug line-clamp-2 mt-0.5">{f.licitacionNombre || f.licitacionCodigo}</p>
      {f.licitacionOrganismo && (
        <p className="text-[9.5px] text-tinta-2 dark:text-slate-400 flex items-center gap-1 mt-0.5 truncate"><Building2 size={9} className="flex-shrink-0" /> {f.licitacionOrganismo}</p>
      )}
      <div className="flex items-center justify-between gap-1 mt-1.5">
        <span className="text-xs font-semibold text-teal-700">{fmtCLP(f.montoNuestro)}</span>
        {f.tareasTotal > 0 && (
          <span className={`text-xs tabular-nums ${f.tareasVencidas > 0 ? 'text-rose-700 font-medium' : 'text-tinta-2 dark:text-slate-400'}`}>{f.tareasHechas}/{f.tareasTotal} tareas</span>
        )}
      </div>
      <div className="flex items-center gap-1.5 mt-1.5 pt-1.5 border-t border-linea dark:border-slate-800">
        <AvatarAsignado nombre={f.asignadoNombre} seed={f.asignadoA ?? f.asignadoNombre} size={17} />
        <span className="text-xs font-semibold text-tinta-2 dark:text-slate-400 truncate">{f.asignadoNombre || 'Sin asignar'}</span>
      </div>
      {/* Quien postuló/preparó la licitación en Negocios (negocios.asignado_a) — persona distinta
         del encargado de Compras de arriba, que la ejecuta recién después de ganada. Pedido
         explícito del usuario, 15-sep-2026. */}
      {(f.postuladoPorNombre || f.postuladaAt) && (
        <div className="flex items-center gap-1.5 mt-1 text-[9.5px] text-tinta-2">
          <Users size={11} className="flex-shrink-0" />
          <span className="min-w-0">
            {f.postuladoPorNombre ? <>Postuló: <span className="font-semibold text-tinta-2 dark:text-slate-400">{f.postuladoPorNombre}</span></> : 'Postulada'}
            {f.postuladaAt && <span className="tabular-nums"> · {fmtFechaCorta(f.postuladaAt.slice(0, 10))}</span>}
          </span>
        </div>
      )}
    </Link>
  );
}

// Grilla plana de urgentes (Cadena de Urgencia, §3.7/§15.2) — pedido explícito del usuario:
// con el filtro "Urgentes" activo NO quiere el calendario (agrupar por día no ayuda acá, lo que
// importa es verlas TODAS juntas), quiere cuadros como los del mes pero sin organizar por fecha.
// Reusa la misma tarjeta que el calendario — mismo nivel de detalle, mismo criterio visual.
function VistaUrgentesCompras({ negocios }: { negocios: ComprasFila[] }) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-rose-600 flex items-center gap-1.5">
        <AlertTriangle size={12} /> {explicacionUrgente({ plazoEntregaDias: null } as ComprasFila)}
      </p>
      <div className="grid grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3 gap-3">
        {negocios.map(f => <TarjetaDiaCompras key={f.negocioId} f={f} />)}
      </div>
    </div>
  );
}

// Grilla de UN mes — extraída para poder repetirla 1, 2 o 3 veces lado a lado (vista de varios
// meses) sin duplicar la lógica de armado del calendario.
function GrillaMesCompras({ mes, porDia, hoy, compacta, onAbrirDia }: {
  mes: dayjs.Dayjs; porDia: Map<string, ComprasFila[]>; hoy: string; compacta: boolean; onAbrirDia: (key: string) => void;
}) {
  const inicio = mes.startOf('month');
  const offset = (inicio.day() + 6) % 7; // lunes = 0
  const gridStart = inicio.subtract(offset, 'day');
  const dias = Array.from({ length: 42 }, (_, i) => gridStart.add(i, 'day'));
  const MOSTRAR_MAX = compacta ? 1 : 2; // con varios meses a la vista, un cupo por día basta — el resto queda en "+N más"

  return (
    <div className="bg-white dark:bg-slate-900 border border-linea dark:border-slate-800 rounded-2xl shadow-tarjeta overflow-hidden">
      <div className={`text-center border-b border-linea dark:border-slate-800 ${compacta ? 'py-1.5' : 'py-2.5'}`}>
        <span className={`font-semibold tracking-tight text-tinta dark:text-slate-100 capitalize ${compacta ? 'text-[12.5px]' : 'text-[14px]'}`}>{MESES[mes.month()]} {mes.year()}</span>
      </div>
      <div className={compacta ? 'p-1.5' : 'p-3'}>
        <div className={`grid grid-cols-7 ${compacta ? 'gap-1 mb-1' : 'gap-1.5 mb-1.5'}`}>
          {SEMANA.map(d => (
            <div key={d} className={`text-center font-medium text-tinta-2 ${compacta ? 'text-xs py-0.5' : 'text-xs py-1'}`}>
              {compacta ? d[0] : d}
            </div>
          ))}
        </div>
        <div className={`grid grid-cols-7 ${compacta ? 'gap-1' : 'gap-1.5'}`}>
          {dias.map(d => {
            const k = d.format('YYYY-MM-DD');
            const items = porDia.get(k) || [];
            const fueraMes = d.month() !== mes.month();
            const esHoy = k === hoy;
            const hayUrgente = items.some(f => f.urgente);
            const visibles = items.slice(0, MOSTRAR_MAX);
            const resto = items.length - visibles.length;
            return (
              <div key={k}
                className={`${compacta ? 'min-h-[86px]' : 'min-h-[150px]'} rounded-lg border p-1 flex flex-col gap-1 transition-colors ${
                  fueraMes ? 'bg-slate-50 border-linea dark:border-slate-800'
                  : esHoy ? 'border-teal-400 bg-teal-50/40 ring-1 ring-teal-200'
                  : items.length > 0 ? 'border-linea dark:border-slate-800 bg-white dark:bg-slate-900 shadow-tarjeta' : 'border-linea dark:border-slate-800 bg-slate-50'
                }`}>
                <div className="flex items-center justify-between px-0.5">
                  <span className={esHoy
                    ? `bg-teal-600 text-white rounded-full inline-flex items-center justify-center font-semibold shadow-tarjeta ${compacta ? 'w-4.5 h-4.5 text-[9.5px]' : 'w-5.5 h-5.5 text-[11px]'}`
                    : `font-semibold ${fueraMes ? 'text-tinta-2' : 'text-tinta-2 dark:text-slate-400'} ${compacta ? 'text-xs' : 'text-xs'}`}>{d.date()}</span>
                  {items.length > 0 && (
                    <span className={`font-semibold tabular-nums ${hayUrgente ? 'text-rose-700' : 'text-tinta-2 dark:text-slate-400'} ${compacta ? 'text-xs' : 'text-xs'}`}>{items.length}</span>
                  )}
                </div>
                <div className="flex flex-col gap-1 flex-1 min-h-0">
                  {visibles.map(f => <TarjetaDiaCompras key={f.negocioId} f={f} compacta={compacta} />)}
                  {resto > 0 && (
                    <button onClick={() => onAbrirDia(k)}
                      className={`font-semibold text-teal-700 hover:bg-teal-50 rounded-md transition-colors ${compacta ? 'text-xs py-0.5' : 'text-xs py-1'}`}>
                      +{resto} más
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

type MesesVista = 1 | 2 | 3;

// Vista mensual — pedido explícito del usuario (16-sep-2026): poder ver 2 o 3 meses a la vez para
// planificar entregas con más rango, con cuadros más chicos (variante `compacta` de la tarjeta)
// pero sin perder los datos clave (nombre, monto, plazo de entrega, encargado).
function VistaMensualCompras({ negocios, onAbrirDia, mesesVista }: {
  negocios: ComprasFila[]; onAbrirDia: (key: string) => void; mesesVista: MesesVista;
}) {
  const [mes, setMes] = useState(() => dayjs().startOf('month'));

  // Ancla en ganado_at (fecha real de adjudicación) — pedido explícito del usuario, 11-sep-2026:
  // la fecha de la OC varía según lo que pida cada organismo en sus bases, ganado_at es la única
  // que es segura y consistente para todos los negocios. Como es NOT NULL, todo negocio SIEMPRE
  // cae en algún día — ya no hay bucket de "sin fecha".
  const porDia = useMemo(() => {
    const m = new Map<string, ComprasFila[]>();
    for (const f of negocios) {
      const k = f.ganadoAt.slice(0, 10);
      (m.get(k) || m.set(k, []).get(k)!).push(f);
    }
    return m;
  }, [negocios]);

  const hoy = dayjs().format('YYYY-MM-DD');
  const esMesActual = mes.format('YYYY-MM') === dayjs().format('YYYY-MM');
  const compacta = mesesVista > 1;

  // Meses que SÍ tienen algún negocio (por ganado_at), para saltar directo en vez de ir mes a mes.
  const mesesConDatos = useMemo(() => {
    const s = new Set<string>();
    for (const f of negocios) s.add(f.ganadoAt.slice(0, 7));
    return [...s].sort();
  }, [negocios]);
  const actualYYYYMM = mes.format('YYYY-MM');
  const mesAnteriorConDatos = [...mesesConDatos].reverse().find(m => m < actualYYYYMM) || null;
  const mesSiguienteConDatos = mesesConDatos.find(m => m > actualYYYYMM) || null;

  const rango = mesesVista === 1 ? MESES[mes.month()] + ' ' + mes.year()
    : `${MESES[mes.month()]} ${mes.year()} – ${MESES[mes.add(mesesVista - 1, 'month').month()]} ${mes.add(mesesVista - 1, 'month').year()}`;
  const mesesARenderizar = Array.from({ length: mesesVista }, (_, i) => mes.add(i, 'month'));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-5 py-3 bg-white dark:bg-slate-900 border border-linea dark:border-slate-800 rounded-xl shadow-tarjeta">
        <div className="flex items-center gap-0.5">
          <button onClick={() => mesAnteriorConDatos && setMes(dayjs(`${mesAnteriorConDatos}-01`))} disabled={!mesAnteriorConDatos}
            title="Saltar al mes anterior con negocios ganados" aria-label="Ganada anterior"
            className="p-1.5 rounded-lg hover:bg-slate-100 text-tinta-2 dark:text-slate-400 hover:text-tinta disabled:opacity-30 disabled:hover:bg-transparent transition-colors"><ChevronsLeft size={16} /></button>
          <button onClick={() => setMes(m => m.subtract(1, 'month'))} aria-label="Mes anterior"
            className="p-1.5 rounded-lg hover:bg-slate-100 text-tinta-2 dark:text-slate-400 hover:text-tinta transition-colors"><ChevronLeft size={18} /></button>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100 capitalize">{rango}</span>
          {/* Siempre visible (antes se ocultaba en el mes actual y eso confundía — parecía que
              "Hoy" fallaba justo en septiembre). Acá queda deshabilitado en vez de desaparecer. */}
          <button onClick={() => setMes(dayjs().startOf('month'))} disabled={esMesActual}
            className={`text-xs font-semibold px-2 py-1 rounded-md transition-colors ${
              esMesActual ? 'text-tinta-2 cursor-default' : 'text-teal-700 hover:bg-teal-50'
            }`}>Hoy</button>
          {/* Saltar directo a cualquier mes — pedido explícito del usuario, 16-sep-2026: antes solo
              se podía avanzar/retroceder de a uno. Con la ventana de varios meses este mes elegido
              queda como el PRIMERO del rango. */}
          <input type="month" value={mes.format('YYYY-MM')} onChange={e => e.target.value && setMes(dayjs(`${e.target.value}-01`))}
            title="Ir a un mes específico" aria-label="Ir a un mes específico"
            className="text-xs font-medium text-tinta dark:text-slate-200 border border-linea dark:border-slate-800 rounded-md px-2 py-1 outline-none cursor-pointer" />
        </div>
        <div className="flex items-center gap-0.5">
          <button onClick={() => setMes(m => m.add(1, 'month'))} aria-label="Mes siguiente"
            className="p-1.5 rounded-lg hover:bg-slate-100 text-tinta-2 dark:text-slate-400 hover:text-tinta transition-colors"><ChevronRight size={18} /></button>
          <button onClick={() => mesSiguienteConDatos && setMes(dayjs(`${mesSiguienteConDatos}-01`))} disabled={!mesSiguienteConDatos}
            title="Saltar al mes siguiente con negocios ganados" aria-label="Ganada siguiente"
            className="p-1.5 rounded-lg hover:bg-slate-100 text-tinta-2 dark:text-slate-400 hover:text-tinta disabled:opacity-30 disabled:hover:bg-transparent transition-colors"><ChevronsRight size={16} /></button>
        </div>
      </div>
      <div className={`grid gap-3 ${
        mesesVista === 1 ? 'grid-cols-1' : mesesVista === 2 ? 'grid-cols-1 @4xl:grid-cols-2' : 'grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3'
      }`}>
        {mesesARenderizar.map(m => (
          <GrillaMesCompras key={m.format('YYYY-MM')} mes={m} porDia={porDia} hoy={hoy} compacta={compacta} onAbrirDia={onAbrirDia} />
        ))}
      </div>
    </div>
  );
}

function ModalDiaCompras({ dia, negocios, onClose }: { dia: string; negocios: ComprasFila[]; onClose: () => void }) {
  useCerrarConEsc(onClose);
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-flotante max-w-2xl w-full max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 bg-white dark:bg-slate-900 border-b border-linea dark:border-slate-800 sticky top-0">
          <p className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100">{dayjs(dia).date()} de {MESES[dayjs(dia).month()]}</p>
          <button onClick={onClose} aria-label="Cerrar" className="text-tinta-2 hover:text-tinta"><X size={16} /></button>
        </div>
        <div className="p-3 space-y-2">
          {negocios.map(f => <TarjetaDiaCompras key={f.negocioId} f={f} />)}
        </div>
      </div>
    </div>
  );
}

// ── Carta Gantt (vista principal de /compras) ───────────────────────────────────────────────────
// Pedido explícito del usuario, 16-sep-2026: quiere entrar al módulo y ver de entrada TODAS las
// licitaciones ganadas en una sola línea de tiempo, con sus hitos (adjudicación → aceptación de
// OC → entrega) y las tareas intermedias marcadas encima. Reemplaza a Lista/Mes como pestaña por
// defecto (esas siguen existiendo, ver el selector de arriba).
//
// Cálculo de fechas de cada tramo (ninguna se inventa si el dato no existe, ver
// feedback_datos_reales_nunca_inventados):
//   1. Adjudicación = ganadoAt (siempre existe, es NOT NULL en la tabla).
//   2. Aceptación de OC = adjudicación + N días. N es `plazoAceptacionOCDias` (parseado del texto
//      de ESTAS bases en el resumen ejecutivo) si el informe lo identificó; si no, se usa el tope
//      LEGAL de 5 días corridos como estimado (mismo criterio que ya usa el Resumen Ejecutivo,
//      app/lib/compras.ts) — marcado visualmente distinto (línea punteada) para no pasar una
//      estimación por un dato real.
//   3. Entrega = punto de partida (la OC real `ocFecha` si ya llegó, si no el límite de aceptación
//      de OC del punto 2) + `plazoEntregaDias`. Si no hay plazo de entrega identificado, no se
//      dibuja el tramo — no hay fecha que inventar.
const PX_DIA: Record<'compacta' | 'normal' | 'amplia', number> = { compacta: 16, normal: 26, amplia: 40 };
const ANCHO_ETIQUETA_GANTT = 430;
const ALTO_FILA_GANTT = 172;
const CENTRO_FILA_GANTT = ALTO_FILA_GANTT / 2;
const ALTO_REGLA_MESES = 26;
const ALTO_REGLA_DIAS = 22;
const TOPE_LEGAL_ACEPTACION_OC_DIAS = 5;

function diasEntre(desde: dayjs.Dayjs, hasta: dayjs.Dayjs): number {
  return hasta.startOf('day').diff(desde.startOf('day'), 'day');
}

interface HitosGantt {
  adjudicacion: dayjs.Dayjs;
  aceptacionOCLimite: dayjs.Dayjs;
  aceptacionOCEstimada: boolean;
  ocReal: dayjs.Dayjs | null;
  inicioEntrega: dayjs.Dayjs;
  entrega: dayjs.Dayjs | null;
  entregaVencida: boolean;
  // true = el plazo de entrega todavía no empezó a correr (falta que llegue o se acepte la OC, según
  // las bases): no hay fecha de entrega que mostrar.
  esperandoOC: boolean;
  // true = las bases no dicen desde cuándo corre el plazo: el inicio queda por validar.
  porValidar: boolean;
  // true = la OC llegó pero las bases cuentan el plazo desde su aceptación y falta aceptarla.
  faltaAceptar: boolean;
  // true = la OC ya debió aceptarse (pasó el límite) y no llegó.
  ocAtrasada: boolean;
}

// Los hitos (adjudicación, OC, inicio del plazo según las bases, entrega) los calcula el servidor con
// app/lib/compras-plan.ts — la misma fuente que el Gantt de tareas. El plazo de entrega corre desde
// donde digan las bases (llegada o aceptación de la OC); si no lo aclaran queda "por validar".
function calcularHitosGantt(f: ComprasFila): HitosGantt {
  const p = f.hitosGantt;
  const adjudicacion = dayjs((p?.adjudicacion ?? f.ganadoAt).slice(0, 10));
  const aceptacionOCLimite = p ? dayjs(p.ocLimite.slice(0, 10)) : adjudicacion.add(f.plazoAceptacionOCDias ?? TOPE_LEGAL_ACEPTACION_OC_DIAS, 'day');
  const ocReal = p?.ocEmitida ? dayjs(p.ocEmitida.slice(0, 10)) : null;
  const inicioEntrega = p?.inicioPlazo ? dayjs(p.inicioPlazo.slice(0, 10)) : (ocReal || aceptacionOCLimite);
  const entrega = p?.entrega ? dayjs(p.entrega.slice(0, 10)) : null;
  const entregaVencida = !!entrega && entrega.isBefore(dayjs(), 'day') && f.cierreLegado !== 'ENTREGADA' && f.cierreLegado !== 'NO_REALIZADA';
  const sinFecha = !entrega && f.plazoEntregaDias != null;
  const porValidar = sinFecha && !!p && p.inicioPlazoTipo == null;
  const esperandoOC = sinFecha && !porValidar;
  const ocAtrasada = !ocReal && aceptacionOCLimite.isBefore(dayjs(), 'day');
  const faltaAceptar = esperandoOC && !!ocReal && p?.inicioPlazoTipo === 'OC_ACEPTADA';
  return { adjudicacion, aceptacionOCLimite, aceptacionOCEstimada: p ? p.ocLimiteEstimado : f.plazoAceptacionOCDias == null, ocReal, inicioEntrega, entrega, entregaVencida, esperandoOC, porValidar, faltaAceptar, ocAtrasada };
}

// Estado de la entrega en palabras. Va en la columna fija de la izquierda: así cada fila se entiende aunque sus barras queden fuera de la
// parte visible de la línea de tiempo (licitaciones viejas, o lejos en el futuro).
// Estado sin pastilla: texto con punto de color (skill licitank-ui, regla 2).
function mk(texto: string, clase: string) {
  const tono = /rose/.test(clase) ? ['text-rose-700', 'bg-rose-500'] : /amber/.test(clase) ? ['text-amber-700', 'bg-amber-500']
    : /emerald/.test(clase) ? ['text-emerald-700', 'bg-emerald-500'] : /teal/.test(clase) ? ['text-teal-700', 'bg-teal-600'] : ['text-tinta-2 dark:text-slate-400', 'bg-zinc-400'];
  return { texto, clase, texto_clase: tono[0], punto: tono[1] };
}
function estadoEntregaGantt(f: ComprasFila, h: HitosGantt): { texto: string; clase: string; texto_clase: string; punto: string } {
  if (f.cierreLegado === 'ENTREGADA') return mk('Entregada', 'bg-emerald-50 text-emerald-700 border-emerald-200');
  if (f.cierreLegado === 'NO_REALIZADA') return mk('No realizada', 'bg-slate-100 text-tinta-2 dark:text-slate-400 border-linea dark:border-slate-800');
  if (f.cierreLegado === 'OC_CANCELADA') return mk('OC cancelada', 'bg-rose-50 text-rose-700 border-rose-200');
  if (f.cierreLegado === 'PRECOMPRA_SIN_ADJUDICAR') return mk('Pre-compra sin adjudicar', 'bg-slate-100 text-tinta-2 dark:text-slate-400 border-linea dark:border-slate-800');
  if (f.precompra) return mk('Pre-compra (sin adjudicar aún)', 'bg-slate-50 dark:bg-slate-950/40 text-tinta dark:text-slate-200 border-linea dark:border-slate-800');
  if (h.porValidar) return mk('Inicio del plazo por validar', 'bg-slate-100 text-tinta-2 dark:text-slate-400 border-linea dark:border-slate-800');
  if (h.faltaAceptar) return mk('Falta aceptar la OC', 'bg-amber-50 text-amber-800 border-amber-200');
  if (h.esperandoOC) return h.ocAtrasada
    ? mk(`OC atrasada ${diasEntre(h.aceptacionOCLimite, dayjs())} d`, 'bg-rose-50 text-rose-700 border-rose-200')
    : mk('Esperando OC', 'bg-amber-50 text-amber-800 border-amber-200');
  if (!h.entrega) return mk('Sin plazo de entrega', 'bg-slate-50 dark:bg-slate-950/40 text-tinta-2 border-linea dark:border-slate-800');
  const d = h.entrega.diff(dayjs().startOf('day'), 'day');
  if (d < 0) return mk(`Vencida hace ${-d} d`, 'bg-rose-50 text-rose-700 border-rose-200');
  if (d === 0) return mk('Entrega hoy', 'bg-rose-50 text-rose-700 border-rose-200');
  return mk(`Entrega en ${d} d`, d <= 3 ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-teal-50 text-teal-700 border-teal-200');
}

function colorEstadoTareaGantt(t: TareaGantt): string {
  if (t.vencida) return '#e11d48';       // rose-600
  if (t.estado === 'HECHA') return '#10b981'; // emerald-500
  if (t.estado === 'EN_CURSO') return '#f59e0b'; // amber-500
  return '#a1a1aa';                       // zinc-400
}

// Cuadrícula de fondo de cada fila: una línea por día y sábado/domingo sombreados, alineados con
// los números de la regla de arriba (la regla parte en `inicioRango`, que no siempre es domingo).
function cuadriculaDias(inicioRango: dayjs.Dayjs, pxDia: number): React.CSSProperties {
  const dow = inicioRango.day();
  const FINDE = 'rgba(100,116,139,0.10)';
  const franja = (idx: number) =>
    `linear-gradient(to right, transparent ${idx * pxDia}px, ${FINDE} ${idx * pxDia}px, ${FINDE} ${(idx + 1) * pxDia}px, transparent ${(idx + 1) * pxDia}px)`;
  return {
    backgroundImage: [
      'linear-gradient(to right, rgba(100,116,139,0.28) 1px, transparent 1px)',
      franja((6 - dow + 7) % 7),
      franja((0 - dow + 7) % 7),
    ].join(', '),
    backgroundSize: `${pxDia}px 100%, ${7 * pxDia}px 100%, ${7 * pxDia}px 100%`,
    backgroundRepeat: 'repeat-x',
  };
}

function FilaGantt({ f, inicioRango, pxDia, onSeleccionar, seleccionada, ultimaUrgente }: {
  f: ComprasFila; inicioRango: dayjs.Dayjs; pxDia: number;
  onSeleccionar: () => void; seleccionada: boolean; ultimaUrgente?: boolean;
}) {
  const h = calcularHitosGantt(f);
  const x = (d: dayjs.Dayjs) => diasEntre(inicioRango, d) * pxDia;
  const xAdj = x(h.adjudicacion);
  const xAceptOC = x(h.aceptacionOCLimite);
  const xInicioEntrega = x(h.inicioEntrega);
  const xEntrega = h.entrega ? x(h.entrega) : null;
  const entregada = f.cierreLegado === 'ENTREGADA';
  const noRealizada = f.cierreLegado === 'NO_REALIZADA';

  const colorBarraEntrega = noRealizada ? '#a1a1aa' : entregada ? '#10b981' : h.entregaVencida || f.urgente ? '#e11d48' : '#0d9488';

  return (
    <div className={`flex border-b border-linea transition-colors ${seleccionada ? 'bg-teal-50/60' : 'hover:bg-teal-50/30'}`} style={{ height: ALTO_FILA_GANTT }}>
      <div
        className={`sticky left-0 z-10 flex items-stretch gap-3 px-4 py-3 border-r border-linea dark:border-slate-800 flex-shrink-0 overflow-hidden ${seleccionada ? 'bg-teal-50/60' : 'bg-white dark:bg-slate-900'}`}
        style={{ width: ANCHO_ETIQUETA_GANTT }}>
        <div className="min-w-0 flex-1 flex flex-col">
          <div className="flex items-start justify-between gap-2">
            {lugarCorto(f)
              ? <p className="flex items-center gap-1.5 text-[12px] font-semibold text-tinta dark:text-slate-100 min-w-0" title={[f.licitacionOrganismo, f.licitacionRegion].filter(Boolean).join(' · ')}>
                  <Building2 size={13} className="flex-shrink-0 text-slate-400" />
                  <span className="truncate">{lugarCorto(f)}</span>
                  <EtiquetaEmpresa f={f} />
                </p>
              : <EtiquetaEmpresa f={f} />}
            {(() => {
              const e = estadoEntregaGantt(f, h);
              return (
                <span className="flex items-center gap-2 flex-shrink-0">
                  <MarcaFactura f={f} />
                  {!f.precompra && !f.cierreLegado && <EtiquetaEstadoCompra estado={f.estadoCompra} />}
                  <span className={`flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${e.texto_clase}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${e.punto}`} />{e.texto}
                  </span>
                </span>
              );
            })()}
          </div>
          <Link href={`/compras/${f.negocioId}`} title="Abrir la licitación de compra"
            className="mt-1.5 h-[38px] text-[13px] font-semibold leading-[19px] line-clamp-2 overflow-hidden text-tinta dark:text-slate-100 hover:text-teal-700 hover:underline">{f.licitacionNombre || f.licitacionCodigo}</Link>
          <div className="mt-auto grid grid-cols-[repeat(4,auto)] justify-between gap-x-2 pt-1.5">
            <div className="min-w-0">
              <p className="text-xs text-slate-400">Código</p>
              <p className="flex items-center gap-1 text-xs font-mono text-tinta dark:text-slate-200 truncate">{f.licitacionCodigo}
                {f.urgente && <AlertTriangle size={11} className="text-rose-600 flex-shrink-0" aria-label="Entrega rápida" />}</p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-slate-400">Monto</p>
              <p className="text-xs font-semibold tabular-nums text-tinta dark:text-slate-100">{fmtCLPCorto(f.montoNuestro)}</p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-slate-400">Postulada</p>
              <p className="text-xs tabular-nums text-tinta dark:text-slate-200 truncate" title={f.postuladaAt ? `Se postuló el ${fmtFecha(f.postuladaAt)}` : 'Sin registro de la fecha de postulación'}>
                {f.postuladaAt ? dayjs(f.postuladaAt.slice(0, 10)).format('DD-MM-YY') : '—'}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-slate-400">{f.precompra ? 'Adjudicación est.' : ultimaUrgente ? 'Última ganada' : 'Ganada'}</p>
              <p className="text-xs text-tinta dark:text-slate-200 truncate" title={f.precompra ? 'Fecha estimada de adjudicación según Mercado Público' : `Ganado ${fmtFecha(f.ganadoAt)}`}>
                {f.precompra ? (f.adjudicacionEstimadaAt ? dayjs(f.adjudicacionEstimadaAt.slice(0, 10)).format('DD-MM-YYYY') : 'Sin fecha') : haceCuanto(f.ganadoAt)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 mt-2 pt-2 border-t border-linea dark:border-slate-800">
            <AvatarAsignado nombre={f.asignadoNombre} seed={f.asignadoA ?? f.asignadoNombre} size={20} />
            <span className="text-xs text-tinta-2 dark:text-slate-400 truncate flex-1" title="Encargado">{f.asignadoNombre || 'Sin asignar'}</span>
            {f.tareasTotal > 0 && (
              <span className="flex items-center gap-1.5 flex-shrink-0" title="Tareas hechas / total">
                <span className="w-14 h-1 rounded-full bg-slate-100 overflow-hidden"><span className={`block h-full ${f.tareasVencidas > 0 ? 'bg-rose-500' : 'bg-teal-600'}`} style={{ width: `${Math.round((f.tareasHechas / f.tareasTotal) * 100)}%` }} /></span>
                <span className={`text-xs tabular-nums ${f.tareasVencidas > 0 ? 'text-rose-600 font-medium' : 'text-tinta-2 dark:text-slate-400'}`}>{f.tareasHechas}/{f.tareasTotal}{f.tareasVencidas > 0 ? ` · ${f.tareasVencidas} venc.` : ''}</span>
              </span>
            )}
          </div>
        </div>
        <button type="button" onClick={onSeleccionar} title="Ver el detalle del Gantt (todas las tareas)" aria-label="Ver el detalle del Gantt"
          className="self-start flex-shrink-0 p-1.5 rounded-md text-tinta-2 hover:text-teal-700 hover:bg-teal-50 transition-colors"><GanttChart size={15} /></button>
      </div>
      <div className="relative flex-1" style={{ minWidth: 0, ...cuadriculaDias(inicioRango, pxDia) }}>
        {(() => {
          // UNA sola barra por licitación, con texto: primero «esperando la OC» (o «OC recibida»), después el plazo de entrega.
          // Antes había barra, puntos, rombo y fechas sueltas sin rótulo y no se entendían. Las tareas se ven en el panel (clic en la fila).
          // Pre-compra: aún no hay adjudicación, así que NO se arma la secuencia OC → entrega. Solo se marca la fecha estimada que informa Mercado Público.
          if (f.precompra) {
            if (!f.adjudicacionEstimadaAt) return <span className="absolute text-xs text-tinta-2 whitespace-nowrap" style={{ left: 12, top: CENTRO_FILA_GANTT - 7 }}>Mercado Público no informa fecha de adjudicación</span>;
            const dAdj = dayjs(f.adjudicacionEstimadaAt.slice(0, 10));
            const xa = x(dAdj);
            const dd = dAdj.diff(dayjs().startOf('day'), 'day');
            return (
              <>
                <Diamond size={18} className="absolute text-tinta-2 dark:text-slate-400 fill-slate-100" style={{ left: xa - 9, top: CENTRO_FILA_GANTT - 9 }} />
                <span className="absolute text-xs font-semibold text-tinta dark:text-slate-200 whitespace-nowrap" style={{ left: xa + 14, top: CENTRO_FILA_GANTT - 7 }}>
                  {`Adjudicación estimada ${dAdj.format('DD-MM')} · ${dd < 0 ? `atrasada ${-dd} d` : dd === 0 ? 'hoy' : `en ${dd} d`}`}
                </span>
              </>
            );
          }
          // UNA línea por licitación, en orden y sin tramos encimados: espera de OC → aceptación de la OC → plazo de entrega.
          // Cada tramo lleva color por situación (verde = ya pasó, amarillo = en curso, rojo = vencido, punteado = sin dato) y un rótulo corto
          // con su fecha, alternando arriba y abajo para que no se pisen. El detalle fino va en el tooltip y en el modal del Gantt.
          const hoy = dayjs().startOf('day');
          const pl = f.hitosGantt;
          const ocAcept = pl?.ocAceptada ? dayjs(pl.ocAceptada.slice(0, 10)) : null;
          const limiteConocido = !!pl && !pl.ocLimiteEstimado && !!h.ocReal;
          const fmtD = (d: dayjs.Dayjs) => d.format('DD-MM');
          const VERDE = '#34d399', AMARILLO = '#fbbf24', ROJO = '#e11d48', GRIS = '#a1a1aa', TEAL = '#0d9488';

          // Posiciones siempre crecientes (si un dato viene desordenado, la barra no se da vuelta; el rótulo igual dice la fecha real).
          const x0 = xAdj;
          const xOC = Math.max(h.ocReal ? x(h.ocReal) : x(hoy), x0);
          const xAcept = Math.max(ocAcept ? x(ocAcept) : limiteConocido ? x(h.aceptacionOCLimite) : x(hoy), xOC);
          const aceptVencida = !ocAcept && limiteConocido && h.aceptacionOCLimite.isBefore(hoy, 'day');
          const aceptaAntes = !!h.entrega && x(h.entrega) <= xAcept;       // las bases hacen correr la entrega antes de aceptar la OC
          const diasEsperando = Math.max(0, hoy.diff(h.adjudicacion.startOf('day'), 'day'));
          const desde = pl?.inicioPlazoTipo === 'OC_ACEPTADA' ? 'desde aceptar la OC' : pl?.inicioPlazoTipo === 'OC_EMITIDA' ? 'desde la OC' : pl?.inicioPlazoTipo === 'ADJUDICACION' ? 'desde la adjudicación' : '';
          const colorEntrega = noRealizada ? GRIS : entregada ? '#10b981' : h.entregaVencida ? ROJO : h.entrega && h.entrega.diff(hoy, 'day') <= 3 ? '#f59e0b' : TEAL;

          const Tramo = ({ left, width, color, texto, title, borde }: { left: number; width: number; color: string; texto: string; title: string; borde?: boolean }) => (
            <div title={title} className="absolute flex items-center justify-center overflow-hidden rounded-md text-xs font-medium whitespace-nowrap"
              style={{ left, width: Math.max(width, 6), top: CENTRO_FILA_GANTT - 11, height: 22, background: borde ? 'transparent' : color, border: borde ? `1.5px dashed ${color}` : undefined, color: borde ? color : '#fff' }}>
              {width >= 80 ? texto : ''}
            </div>
          );
          // Rótulo corto con fecha. Cada fase tiene su propia altura (dos arriba, dos abajo), así nunca se pisan ni se cortan.
          const Rotulo = ({ left, lado, texto, color, title }: { left: number; lado: number; texto: string; color: string; title?: string }) => (
            <span title={title ?? texto} className="absolute text-xs font-medium leading-[14px] whitespace-nowrap"
              style={{ left, top: CENTRO_FILA_GANTT + lado, color }}>{texto}</span>
          );

          const rAdj = { left: x0, lado: -30, texto: `Adjudicación ${fmtD(h.adjudicacion)}`, color: '#52525b' };
          return (
            <>
              {/* Tramos */}
              <Tramo left={x0} width={xOC - x0} color={h.ocReal ? VERDE : AMARILLO}
                texto={h.ocReal ? 'Espera de OC' : `Espera de OC · ${diasEsperando} d`}
                title={h.ocReal ? `La OC llegó el ${h.ocReal.format('DD-MM-YYYY')}` : `Sin OC: ${diasEsperando} día(s) desde la adjudicación del ${h.adjudicacion.format('DD-MM-YYYY')}`} />
              {h.ocReal && (
                <Tramo left={xOC} width={xAcept - xOC} borde={!ocAcept && !limiteConocido}
                  color={ocAcept ? VERDE : aceptVencida ? ROJO : limiteConocido ? AMARILLO : GRIS} texto="Aceptación de la OC"
                  title={ocAcept ? `OC aceptada el ${ocAcept.format('DD-MM-YYYY')}` : limiteConocido ? `Plazo para aceptar la OC según las bases: hasta el ${h.aceptacionOCLimite.format('DD-MM-YYYY')}` : 'Las bases no dicen cuántos días hay para aceptar la OC'} />
              )}
              {h.entrega && !aceptaAntes && (
                <Tramo left={xAcept} width={x(h.entrega) - xAcept} color={colorEntrega} texto={entregada ? 'Entregada' : 'Plazo de entrega'}
                  title={`Plazo de entrega: ${h.inicioEntrega.format('DD-MM-YYYY')} → ${h.entrega.format('DD-MM-YYYY')} (estimado según las bases)`} />
              )}
              {!h.entrega && (
                <Tramo left={xAcept} width={pxDia * 14} color={GRIS} borde
                  texto={h.porValidar ? 'Inicio del plazo por validar' : f.plazoEntregaDias != null ? `Entrega: ${f.plazoEntregaDias} d ${desde}`.trim() : 'Sin plazo de entrega'}
                  title={h.porValidar ? 'Las bases no dicen desde cuándo corre el plazo de entrega: por eso no hay fecha.' : f.plazoEntregaDias != null ? `El plazo de entrega (${f.plazoEntregaDias} días) corre ${desde || 'según las bases'}. Aún no ocurre, por eso no hay fecha de entrega.` : 'Plazo de entrega: sin dato — cárgalo en el Auditor Técnico o corre la auditoría con IA.'} />
              )}

              {/* Rótulos: adjudicación y aceptación arriba; OC y entrega abajo */}
              <Rotulo {...rAdj} />
              <Rotulo left={xOC} lado={17}
                texto={h.ocReal ? `OC llegó ${fmtD(h.ocReal)}` : 'OC sin llegar'} color={h.ocReal ? '#059669' : '#b45309'}
                title={h.ocReal && h.ocReal.isBefore(h.adjudicacion, 'day') ? 'La OC figura recibida antes de la adjudicación: revisa la fecha.' : undefined} />
              {h.ocReal && (
                <Rotulo left={xAcept} lado={-47}
                  texto={ocAcept ? `OC aceptada ${fmtD(ocAcept)}` : limiteConocido ? `Aceptar hasta ${fmtD(h.aceptacionOCLimite)}${aceptVencida ? ' · vencido' : ''}` : 'Plazo de aceptación sin dato'}
                  color={ocAcept ? '#059669' : aceptVencida ? '#be123c' : '#71717a'} />
              )}
              {h.entrega && (
                <Rotulo left={aceptaAntes ? xAcept : x(h.entrega)} lado={34}
                  texto={`Entrega ${fmtD(h.entrega)}${aceptaAntes ? ` · corre ${desde || 'antes de aceptar la OC'}` : ''} · ${estadoEntregaGantt(f, h).texto} (estimado)`}
                  color={colorEntrega} title={`Entrega ${h.entrega.format('DD-MM-YYYY')}${desde ? `, ${desde}` : ''}`} />
              )}
            </>
          );
        })()}
      </div>
    </div>
  );
}

// Panel de detalle — pedido explícito del usuario (16-sep-2026): "a simple vista no lo entiendo
// mucho, tiene que ser todas las tareas de la licitación". Un punto de 6px por tarea en la barra
// no alcanza para leer nada; clic en una fila abre este panel con la lista COMPLETA, reusando el
// Gantt de tareas ya existente (GanttComprasCard, mismo componente del detalle del negocio) en vez
// de construir una segunda versión más pobre.
function PanelDetalleGantt({ f, onClose }: { f: ComprasFila; onClose: () => void }) {
  const h = calcularHitosGantt(f);
  return (
    <div className="flex flex-col bg-white dark:bg-slate-900 border border-linea dark:border-slate-800 rounded-xl shadow-flotante overflow-hidden w-full max-w-5xl" style={{ maxHeight: '92vh' }} onClick={e => e.stopPropagation()}>
      <div className="flex items-start justify-between gap-2 px-6 py-4 border-b border-linea dark:border-slate-800">
        <div className="min-w-0">
          <p className="text-[17px] font-semibold tracking-tight text-tinta dark:text-slate-100 leading-snug">{f.licitacionNombre || f.licitacionCodigo}</p>
          <p className="text-xs font-mono text-tinta-2 mt-0.5">{f.licitacionCodigo}</p>
        </div>
        <button onClick={onClose} title="Cerrar" className="text-tinta-2 hover:text-tinta flex-shrink-0"><X size={16} /></button>
      </div>
      <div className="overflow-y-auto px-6 py-4 space-y-4">
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="bg-slate-50 dark:bg-slate-950/40 rounded-lg py-1.5">
            <p className="text-xs text-tinta-2">Adjudicación</p>
            <p className="text-xs font-semibold text-tinta dark:text-slate-200">{h.adjudicacion.format('DD-MM-YY')}</p>
          </div>
          <div className="bg-amber-50 rounded-lg py-1.5">
            <p className="text-xs text-amber-500">Aceptar OC</p>
            <p className="text-xs font-semibold text-amber-700">{h.aceptacionOCLimite.format('DD-MM-YY')}{h.aceptacionOCEstimada && '*'}</p>
          </div>
          <div className={`rounded-lg py-1.5 ${h.entregaVencida ? 'bg-rose-50' : 'bg-teal-50'}`}>
            <p className={`text-xs ${h.entregaVencida ? 'text-rose-500' : 'text-teal-600'}`}>Entrega</p>
            <p className={`text-xs font-semibold ${h.entregaVencida ? 'text-rose-700' : 'text-teal-800'}`}>{h.entrega ? h.entrega.format('DD-MM-YY') : h.porValidar ? 'Por validar' : h.esperandoOC ? (h.faltaAceptar ? 'Al aceptar la OC' : 'Al llegar la OC') : '— sin dato'}</p>
          </div>
        </div>
        {h.aceptacionOCEstimada && <p className="text-xs text-tinta-2">*Estimado — tope legal (5 días corridos), sin dato en las bases.</p>}

        {/* La fecha de entrega sale solo de las bases y la OC: siempre es una estimación. */}
        <div className="rounded-lg border border-linea dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-3 py-2">
          <p className="text-xs text-tinta-2 dark:text-slate-400">
            {h.porValidar
              ? <>Las bases no dicen desde cuándo corre el plazo de entrega ({f.plazoEntregaDias} días): por eso no hay fecha.</>
              : h.esperandoOC
              ? <>El plazo de entrega ({f.plazoEntregaDias} días) corre desde {f.hitosGantt?.inicioPlazoTipo === 'OC_ACEPTADA' ? 'que se acepta la OC' : 'que llega la OC'} (según las bases), y aún no ocurre. La fecha de entrega se calcula apenas pase.</>
              : <>La fecha de entrega de arriba es un <strong>estimado</strong> según las bases y la orden de compra.</>}
            {' '}Detalle en <Link href={`/compras/${f.negocioId}`} className="text-teal-700 font-semibold hover:underline">el negocio</Link>.
          </p>
        </div>

        <div>
          <p className="text-xs text-tinta-2 dark:text-slate-400 mb-1.5">Todas las tareas ({f.tareasGantt.length})</p>
          <GanttComprasCard tareas={f.tareasGantt} hitos={f.hitosGantt} plegable={false} />
        </div>

        <Link href={`/compras/${f.negocioId}`} className="flex items-center justify-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg py-2 transition-colors">
          Ver negocio completo <ArrowUpRight size={13} />
        </Link>
      </div>
    </div>
  );
}

// Franja que separa «entrega rápida» (urgentes) del resto. Se queda pegada a la izquierda mientras se desliza la línea de tiempo.
function SeparadorGrupoCompras({ urgente, n }: { urgente: boolean; n: number }) {
  return (
    <div className={`flex items-center border-b ${urgente ? 'bg-rose-50 border-rose-100' : 'bg-slate-50 dark:bg-slate-950/40 border-linea dark:border-slate-800'}`} style={{ height: 28 }}>
      <div className={`sticky left-0 z-10 flex items-center gap-2 px-3 text-xs font-semibold ${urgente ? 'text-rose-700' : 'text-tinta-2 dark:text-slate-400'}`}>
        {urgente ? <AlertTriangle size={12} /> : <ShoppingCart size={12} />}
        {urgente ? 'Entrega rápida' : 'Resto de las licitaciones'} · {n}
        {urgente && <span className="font-medium normal-case tracking-normal text-rose-500">plazo menor a 3 días · la más reciente primero</span>}
      </div>
    </div>
  );
}

// Pestaña «Fases de la OC»: la licitación en el orden real del proceso — adjudicación → llega la OC → se acepta la OC → plazo de entrega.
// Solo se muestra lo que existe: una fecha real o un plazo que dicen las bases. Si las bases no lo dicen, «sin dato» (no se estima).
function FaseOC({ n, estado, titulo, fecha, nota }: { n: number; estado: 'ok' | 'curso' | 'atraso' | 'sin'; titulo: string; fecha: string; nota: string }) {
  const barra = estado === 'ok' ? 'bg-teal-600' : estado === 'curso' ? 'bg-amber-500' : estado === 'atraso' ? 'bg-rose-500' : 'bg-zinc-200';
  return (
    <div className="min-w-0 pr-3">
      <div className={`h-1 rounded-full mb-2 ${barra}`} />
      <p className="text-xs text-tinta-2 dark:text-slate-400"><span className="font-semibold text-tinta dark:text-slate-200 tabular-nums mr-1">{n}.</span>{titulo}</p>
      <p className={`text-sm font-semibold tabular-nums ${estado === 'atraso' ? 'text-rose-700' : estado === 'sin' ? 'text-tinta-2' : 'text-tinta dark:text-slate-100'}`}>{fecha}</p>
      <p className={`text-xs ${estado === 'atraso' ? 'text-rose-600' : 'text-tinta-2 dark:text-slate-400'}`}>{nota}</p>
    </div>
  );
}

function FilaFasesCompras({ f, onDetalle }: { f: ComprasFila; onDetalle: () => void }) {
  const h = calcularHitosGantt(f);
  const p = f.hitosGantt;
  const hoy = dayjs().startOf('day');
  const fmt = (d: dayjs.Dayjs | null | undefined) => (d ? d.format('DD-MM-YYYY') : '—');
  const dias = (n: number) => `${n} día${n === 1 ? '' : 's'}`;
  const e = estadoEntregaGantt(f, h);
  const desde = p?.inicioPlazoTipo === 'OC_ACEPTADA' ? 'la aceptación de la OC' : p?.inicioPlazoTipo === 'OC_EMITIDA' ? 'la llegada de la OC' : p?.inicioPlazoTipo === 'ADJUDICACION' ? 'la adjudicación' : null;

  // 1 · Adjudicación
  const fase1 = f.precompra
    ? <FaseOC n={1} estado="sin" titulo="Adjudicación estimada" fecha={f.adjudicacionEstimadaAt ? fmt(dayjs(f.adjudicacionEstimadaAt.slice(0, 10))) : 'Sin fecha'} nota="Según Mercado Público" />
    : <FaseOC n={1} estado="ok" titulo="Adjudicación" fecha={fmt(h.adjudicacion)} nota="Fecha real" />;

  // 2 · Llega la OC
  const fase2 = f.precompra ? <FaseOC n={2} estado="sin" titulo="Llegada de la OC" fecha="—" nota="Aún no adjudicada" />
    : h.ocReal ? <FaseOC n={2} estado="ok" titulo="Llegó la OC" fecha={fmt(h.ocReal)} nota="Fecha real" />
    : <FaseOC n={2} estado="curso" titulo="Espera de OC" fecha="En espera" nota={`${dias(Math.max(0, hoy.diff(h.adjudicacion.startOf('day'), 'day')))} desde la adjudicación`} />;

  // 3 · Aceptación de la OC
  const diasAceptar = f.plazoAceptacionOCDias;
  const fase3 = f.precompra ? <FaseOC n={3} estado="sin" titulo="Aceptación de la OC" fecha="—" nota="Aún no adjudicada" />
    : p?.ocAceptada ? <FaseOC n={3} estado="ok" titulo="OC aceptada" fecha={fmt(dayjs(p.ocAceptada.slice(0, 10)))} nota="Fecha real" />
    : h.ocReal && p && !p.ocLimiteEstimado
      ? <FaseOC n={3} estado={h.aceptacionOCLimite.isBefore(hoy, 'day') ? 'atraso' : 'curso'} titulo="Aceptar la OC" fecha={`hasta ${fmt(h.aceptacionOCLimite)}`}
          nota={`${diasAceptar != null ? dias(diasAceptar) : 'Plazo'} desde que llegó${h.aceptacionOCLimite.isBefore(hoy, 'day') ? ' · vencido' : ''}`} />
      : <FaseOC n={3} estado="sin" titulo="Aceptar la OC" fecha={h.ocReal ? 'Sin dato' : '—'}
          nota={diasAceptar != null ? `${dias(diasAceptar)} desde que llega` : 'Las bases no dicen el plazo'} />;

  // 4 · Plazo de entrega
  const entregada = f.cierreLegado === 'ENTREGADA';
  const fase4 = f.precompra ? <FaseOC n={4} estado="sin" titulo="Plazo de entrega" fecha="—" nota="Aún no adjudicada" />
    : h.entrega
      ? <FaseOC n={4} estado={entregada ? 'ok' : h.entregaVencida ? 'atraso' : 'curso'} titulo={entregada ? 'Entregada' : 'Plazo de entrega'}
          fecha={`${h.entregaVencida && !entregada ? 'venció ' : ''}${fmt(h.entrega)}`}
          nota={`${f.plazoEntregaDias != null ? dias(f.plazoEntregaDias) : 'Plazo'}${desde ? ` desde ${desde}` : ''} · estimado`} />
      : <FaseOC n={4} estado="sin" titulo="Plazo de entrega" fecha="—"
          nota={h.porValidar ? 'Las bases no dicen desde cuándo' : f.plazoEntregaDias != null ? `${dias(f.plazoEntregaDias)} desde ${desde ?? 'la OC'}` : 'Sin plazo de entrega'} />;

  return (
    <div className="bg-white dark:bg-slate-900 border border-linea dark:border-slate-800 rounded-xl shadow-tarjeta px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {lugarCorto(f) && (
            <p className="flex items-center gap-1.5 text-[12px] font-semibold text-tinta dark:text-slate-100" title={[f.licitacionOrganismo, f.licitacionRegion].filter(Boolean).join(' · ')}>
              <Building2 size={13} className="text-slate-400 flex-shrink-0" />{lugarCorto(f)}
            </p>
          )}
          <Link href={`/compras/${f.negocioId}`} title="Abrir la licitación de compra" className="block text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100 hover:text-teal-700 hover:underline">
            {f.licitacionNombre || f.licitacionCodigo}
          </Link>
          <p className="text-xs text-tinta-2 dark:text-slate-400 mt-0.5"><span className="font-mono">{f.licitacionCodigo}</span> · <span className="tabular-nums">{fmtCLPCorto(f.montoNuestro)}</span> · {f.asignadoNombre || 'Sin asignar'}</p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className={`flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${e.texto_clase}`}><span className={`w-1.5 h-1.5 rounded-full ${e.punto}`} />{e.texto}</span>
          <button type="button" onClick={onDetalle} title="Ver el detalle del Gantt (todas las tareas)" aria-label="Ver el detalle del Gantt"
            className="p-1.5 rounded-md text-tinta-2 hover:text-teal-700 hover:bg-teal-50 transition-colors"><GanttChart size={15} /></button>
        </div>
      </div>
      <div className="grid grid-cols-2 @3xl:grid-cols-4 gap-y-3 mt-3">{fase1}{fase2}{fase3}{fase4}</div>
      {f.tareasTotal > 0 && (
        <div className="flex items-center gap-4 mt-3 pt-3 border-t border-linea dark:border-slate-800 text-xs text-tinta-2 dark:text-slate-400">
          <span className="tabular-nums">Tareas {f.tareasHechas}/{f.tareasTotal}</span>
          {f.tareasVencidas > 0 && <span className="text-rose-600 font-medium tabular-nums">{f.tareasVencidas} vencidas</span>}
        </div>
      )}
    </div>
  );
}

type ModoGantt = 'plazos' | 'ultimas' | 'fases';

// Orden de las filas según la pestaña del Gantt: la misma regla para la pantalla y para el Excel.
const ordenarSegunModoGantt = (negocios: ComprasFila[], modo: ModoGantt) =>
  modo !== 'plazos' ? [...negocios].sort((a, b) => b.ganadoAt.localeCompare(a.ganadoAt)) : negocios;

function VistaGanttCompras({ negocios, ultimaUrgenteId, modo, setModo }: { negocios: ComprasFila[]; ultimaUrgenteId: number | null; modo: ModoGantt; setModo: (m: ModoGantt) => void }) {
  const [densidad, setDensidad] = useState<'compacta' | 'normal' | 'amplia'>('normal');
  const [seleccionadoId, setSeleccionadoId] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const yaCentrado = useRef(false);
  const pxDia = PX_DIA[densidad];
  // Ancho visible: la línea de tiempo se alarga hasta llenarlo, para que no quede un corte en blanco a la derecha.
  const [anchoVisible, setAnchoVisible] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const medir = () => setAnchoVisible(el.clientWidth);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [modo, negocios.length]);

  const { inicioRango, totalDias, meses } = useMemo(() => {
    const hitos = negocios.map(calcularHitosGantt);
    const fechas = hitos.flatMap(h => [h.adjudicacion, h.aceptacionOCLimite, h.entrega].filter((d): d is dayjs.Dayjs => !!d));
    for (const f of negocios) for (const t of f.tareasGantt) if (t.plazoAt) fechas.push(dayjs(t.plazoAt.slice(0, 10)));
    fechas.push(dayjs()); // "hoy" siempre entra en el rango, aunque no haya negocios con hitos ahí
    const min = fechas.length ? fechas.reduce((a, b) => (a.isBefore(b) ? a : b)) : dayjs().subtract(15, 'day');
    const max = fechas.length ? fechas.reduce((a, b) => (a.isAfter(b) ? a : b)) : dayjs().add(45, 'day');
    const inicioRango = min.subtract(7, 'day').startOf('week');
    const finRango = max.add(16, 'day');
    const totalDias = Math.max(diasEntre(inicioRango, finRango), 30, Math.ceil((anchoVisible - ANCHO_ETIQUETA_GANTT) / pxDia));
    const meses: { label: string; x: number; w: number; par: boolean }[] = [];
    let cursor = inicioRango.startOf('month');
    let i = 0;
    while (cursor.isBefore(inicioRango.add(totalDias, 'day'))) {
      const inicioMes = cursor.isBefore(inicioRango) ? inicioRango : cursor;
      const finMes = cursor.add(1, 'month').startOf('month');
      const x = diasEntre(inicioRango, inicioMes) * pxDia;
      const w = diasEntre(inicioMes, finMes) * pxDia;
      meses.push({ label: `${MESES[cursor.month()]} ${cursor.year()}`, x, w, par: i % 2 === 0 });
      cursor = finMes; i++;
    }
    return { inicioRango, totalDias, meses };
  }, [negocios, pxDia, anchoVisible]);

  const anchoTimeline = totalDias * pxDia;
  const xHoy = diasEntre(inicioRango, dayjs()) * pxDia;

  const irAHoy = useCallback((suave: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    // La línea de tiempo empieza después de la columna fija, así que "hoy" queda al centro del espacio libre.
    const left = Math.max(0, xHoy - (el.clientWidth - ANCHO_ETIQUETA_GANTT) / 2);
    el.scrollTo({ left, behavior: suave ? 'smooth' : 'auto' });
  }, [xHoy]);

  // Pestaña «Desde las últimas ganadas»: las filas van de la más reciente a la más antigua y la línea de tiempo
  // arranca en el día de la última ganada (lo anterior queda hacia la izquierda).
  const lista = useMemo(() => ordenarSegunModoGantt(negocios, modo), [negocios, modo]);
  const xUltima = useMemo(() => {
    const ult = negocios.reduce<string | null>((m, f) => (m == null || f.ganadoAt > m ? f.ganadoAt : m), null);
    return ult ? diasEntre(inicioRango, dayjs(ult.slice(0, 10))) * pxDia : 0;
  }, [negocios, inicioRango, pxDia]);
  const irAUltima = useCallback((suave: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    // La última ganada queda a ~35 % del espacio libre (después de la columna fija): se ve lo que viene y también los días anteriores.
    el.scrollTo({ left: Math.max(0, xUltima - (el.clientWidth - ANCHO_ETIQUETA_GANTT) * 0.35), behavior: suave ? 'smooth' : 'auto' });
  }, [xUltima]);
  const modoPrevio = useRef(modo);
  useEffect(() => {
    if (modoPrevio.current === modo) return;
    modoPrevio.current = modo;
    if (modo === 'ultimas') irAUltima(false); else irAHoy(false);
  }, [modo, irAHoy, irAUltima]);

  // Centrar el scroll en "hoy" al entrar — solo una vez, para no pelear con el usuario si después
  // se mueve solo (llega tiempo real vía SSE) o cambia de densidad.
  useEffect(() => {
    if (yaCentrado.current) return;
    irAHoy(false);
    yaCentrado.current = true;
  }, [irAHoy]);

  if (negocios.length === 0) return null;
  const seleccionado = seleccionadoId != null ? negocios.find(f => f.negocioId === seleccionadoId) || null : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1 border-b border-linea dark:border-slate-800" role="tablist">
        {([
          { key: 'plazos', label: 'Por plazo de entrega', ayuda: 'Primero las de entrega rápida; la línea de tiempo se centra en hoy' },
          { key: 'ultimas', label: 'Desde las últimas ganadas', ayuda: 'De la más reciente a la más antigua; la línea de tiempo parte en la última ganada' },
          { key: 'fases', label: 'Fases de la OC', ayuda: 'Adjudicación → llega la OC → se acepta la OC → plazo de entrega, solo con datos reales' },
        ] as const).map(t => (
          <button key={t.key} role="tab" aria-selected={modo === t.key} onClick={() => setModo(t.key)} title={t.ayuda}
            className={`text-[13px] font-semibold px-3.5 py-2 -mb-px border-b-2 transition-colors ${modo === t.key ? 'border-teal-600 text-teal-700' : 'border-transparent text-tinta-2 dark:text-slate-400 hover:text-tinta'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {modo === 'fases' ? (
        <div className="@container space-y-3">
          {lista.map(f => <FilaFasesCompras key={f.negocioId} f={f} onDetalle={() => setSeleccionadoId(f.negocioId)} />)}
        </div>
      ) : (<>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-xs text-tinta-2">
          {negocios.length} licitación(es) · adjudicación → aceptación de OC → entrega, con tareas marcadas en el camino. Usa el botón del Gantt de cada tarjeta para ver todas sus tareas.
        </p>
        <div className="flex items-center gap-2">
          <button onClick={() => irAUltima(true)} title="Ir al día de la última licitación ganada"
            className="text-xs font-semibold text-teal-700 hover:bg-teal-50 px-2.5 py-1.5 rounded-md transition-colors">Última ganada</button>
          <button onClick={() => irAHoy(true)} title="Volver a centrar en hoy"
            className="text-xs font-semibold text-teal-700 hover:bg-teal-50 px-2.5 py-1.5 rounded-md transition-colors">Hoy</button>
          <div className="inline-flex items-center bg-slate-100 rounded-lg p-0.5">
            <button onClick={() => setDensidad('compacta')} title="Zoom compacto"
              className={`p-1.5 rounded-md transition-colors ${densidad === 'compacta' ? 'bg-white dark:bg-slate-900 text-teal-700 shadow-tarjeta' : 'text-tinta-2 dark:text-slate-400 hover:text-tinta'}`}><ZoomOut size={14} /></button>
            <button onClick={() => setDensidad('normal')}
              className={`text-xs font-semibold px-2 py-1.5 rounded-md transition-colors ${densidad === 'normal' ? 'bg-white dark:bg-slate-900 text-teal-700 shadow-tarjeta' : 'text-tinta-2 dark:text-slate-400 hover:text-tinta'}`}>Normal</button>
            <button onClick={() => setDensidad('amplia')} title="Zoom amplio"
              className={`p-1.5 rounded-md transition-colors ${densidad === 'amplia' ? 'bg-white dark:bg-slate-900 text-teal-700 shadow-tarjeta' : 'text-tinta-2 dark:text-slate-400 hover:text-tinta'}`}><ZoomIn size={14} /></button>
          </div>
        </div>
      </div>

      <div className="flex items-start gap-3">
        <div className="flex-1 bg-white dark:bg-slate-900 border border-linea dark:border-slate-800 rounded-2xl shadow-tarjeta overflow-hidden min-w-0">
          <div ref={scrollRef} className="overflow-x-auto">
            <div style={{ width: ANCHO_ETIQUETA_GANTT + anchoTimeline, overflowX: 'clip' }}>
              {/* Regla de meses + días — sticky arriba mientras se hace scroll vertical. */}
              <div className="sticky top-0 z-20 flex bg-white dark:bg-slate-900 border-b border-linea dark:border-slate-800" style={{ height: ALTO_REGLA_MESES + ALTO_REGLA_DIAS }}>
                <div className="sticky left-0 z-30 bg-white dark:bg-slate-900 border-r border-linea dark:border-slate-800 flex-shrink-0" style={{ width: ANCHO_ETIQUETA_GANTT }} />
                <div className="relative flex-1">
                  {/* Días: un número por casilla; fin de semana sombreado, hoy resaltado. */}
                  <div className="absolute inset-x-0 bottom-0 border-t border-linea dark:border-slate-800" style={{ height: ALTO_REGLA_DIAS }}>
                    {Array.from({ length: totalDias }, (_, i) => {
                      const d = inicioRango.add(i, 'day');
                      const finde = d.day() === 0 || d.day() === 6;
                      const esHoy = d.isSame(dayjs(), 'day');
                      return (
                        <div key={i} title={d.format('dddd DD-MM-YYYY')}
                          className={`absolute inset-y-0 flex items-center justify-center text-xs leading-none ${
                            esHoy ? 'bg-rose-500 text-white font-semibold rounded-sm' : finde ? 'bg-slate-100 text-tinta-2' : 'text-tinta-2 dark:text-slate-400'
                          }`}
                          style={{ left: i * pxDia, width: pxDia }}>
                          {d.date()}
                        </div>
                      );
                    })}
                  </div>
                  {meses.map(m => (
                    <div key={m.label} className={`absolute top-0 ${m.par ? 'bg-slate-50 dark:bg-slate-950/40' : 'bg-white dark:bg-slate-900'}`}
                      style={{ left: m.x, width: m.w, height: ALTO_REGLA_MESES, borderLeft: '1px solid #f4f4f5' }}>
                      {/* Etiqueta "pegajosa": al desplazarse dentro de un mes ancho, su nombre se queda
                          pegado al borde de la columna fija en vez de desaparecer por la izquierda —
                          pero sin salirse de los límites de SU mes (se lo pasa al siguiente al llegar). */}
                      <div className={`sticky h-full flex items-center px-2 text-xs font-semibold capitalize ${m.par ? 'text-tinta-2 dark:text-slate-400' : 'text-tinta-2'}`}
                        style={{ left: ANCHO_ETIQUETA_GANTT + 8 }}>
                        {m.label}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {/* Filas */}
              <div className="relative">
                {lista.map((f, i) => (
                  <Fragment key={f.negocioId}>
                    {modo === 'plazos' && (i === 0 || lista[i - 1].urgente !== f.urgente) && (
                      <SeparadorGrupoCompras urgente={f.urgente} n={negocios.filter(x => x.urgente === f.urgente).length} />
                    )}
                    <FilaGantt f={f} inicioRango={inicioRango} pxDia={pxDia} ultimaUrgente={f.negocioId === ultimaUrgenteId}
                      seleccionada={seleccionadoId === f.negocioId}
                      onSeleccionar={() => setSeleccionadoId(id => id === f.negocioId ? null : f.negocioId)} />
                  </Fragment>
                ))}
                {/* Línea de "hoy", detrás de las barras pero sobre el fondo. */}
                <div className="absolute top-0 bottom-0 border-l-2 border-dashed border-rose-300 pointer-events-none z-[1]"
                  style={{ left: ANCHO_ETIQUETA_GANTT + xHoy }} />
              </div>
            </div>
          </div>
        </div>
      </div>
      </>)}
      {seleccionado && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" onClick={() => setSeleccionadoId(null)}>
          <PanelDetalleGantt f={seleccionado} onClose={() => setSeleccionadoId(null)} />
        </div>
      )}

      {modo !== 'fases' && <div className="flex items-center gap-4 flex-wrap text-xs text-tinta-2 dark:text-slate-400">
        <span className="font-semibold text-tinta-2 dark:text-slate-400">Cada barra empieza el día que se ganó:</span>
        <span className="flex items-center gap-1.5"><span className="w-4 h-3 rounded-sm" style={{ background: '#fbbf24' }} /> Esperando la OC del cliente</span>
        <span className="flex items-center gap-1.5"><span className="w-4 h-3 rounded-sm" style={{ background: '#34d399' }} /> OC ya recibida</span>
        <span className="flex items-center gap-1.5"><span className="w-4 h-3 rounded-sm bg-teal-600" /> Plazo de entrega (naranja si quedan 3 días o menos, rojo si venció)</span>
        <span className="flex items-center gap-1.5"><span className="border-l-2 border-dashed border-rose-300 h-3" /> Hoy</span>
        <span>· Las tareas de cada licitación se ven con el botón del Gantt de cada tarjeta.</span>
      </div>}
    </div>
  );
}

export default function ComprasPage() {
  const { usuario, cargando: cargandoSesion } = useSession();
  const router = useRouter();
  const [negocios, setNegocios] = useState<ComprasFila[]>([]);
  const [candidatos, setCandidatos] = useState<Candidato[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Vista principal = Gantt (pedido explícito del usuario, 16-sep-2026): lo primero que se ve al
  // entrar a Compras son todas las licitaciones con sus hitos (adjudicación → aceptación de OC →
  // entrega) y tareas en una sola línea de tiempo. Lista y Mes siguen disponibles como pestañas.
  const [vista, setVista] = useState<Vista>('gantt');
  const [mesesVista, setMesesVista] = useState<MesesVista>(1);
  const [diaSel, setDiaSel] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [fAsignado, setFAsignado] = useState<string[]>([]);
  const [fOrganismo, setFOrganismo] = useState<string[]>([]);
  const [fEmpresa, setFEmpresa] = useState<string[]>([]);   // empresa que postuló (Inversiones Claro / Comercial MP), por razón social
  const [fRegion, setFRegion] = useState<string[]>([]);
  // "Postuló" = quién preparó/postuló la licitación en Negocios (negocios.asignado_a) — persona
  // distinta del "Encargado" de Compras (fAsignado), que la ejecuta recién después de ganada.
  // Filtro pedido explícito del usuario, 16-sep-2026.
  const [fPostulador, setFPostulador] = useState<string[]>([]);
  const [fOC, setFOC] = useState<'todos' | 'con' | 'sin'>('todos');
  const [montoMin, setMontoMin] = useState('');
  const [montoMax, setMontoMax] = useState('');
  const [plazoMin, setPlazoMin] = useState('');
  const [plazoMax, setPlazoMax] = useState('');
  const [soloTareasVencidas, setSoloTareasVencidas] = useState(false);
  const [soloUrgentes, setSoloUrgentes] = useState(false);
  const [soloSinAsignar, setSoloSinAsignar] = useState(false);
  const [soloFielCumplimiento, setSoloFielCumplimiento] = useState(false);
  // Pestaña de estado: null = automática (Abiertas si hay alguna; si no, En proceso). Solo se recuerda la que se elige a mano.
  const [estadoElegido, setEstadoElegido] = useState<EstadoCompra | null>(null);
  const [obumaCierre, setObumaCierre] = useState<Record<number, ObumaDeCerrada> | null>(null);
  const toast = useToast();
  const [exportando, setExportando] = useState(false);
  const [modoGantt, setModoGantt] = useState<ModoGantt>('plazos');
  // Pestaña: ganadas en firme o pre-compras (POSIBLE ADJ, sin adjudicación firme).
  const [ambito, setAmbito] = useState<'ganadas' | 'precompras' | 'avances'>('ganadas');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [orden, setOrden] = useState<Orden>('reciente');
  // Hidratado = ya restauramos los filtros guardados; evita persistir el default antes de leerlos.
  const [hidratado, setHidratado] = useState(false);

  // Restaurar filtros guardados al montar (persisten al volver de otro módulo — pedido explícito
  // del usuario, 11-sep-2026: "no se deben salir"). Mismo patrón que app/negocios/page.tsx
  // (SS_NEG_FILTROS) — sessionStorage, no localStorage: se limpia solo al cerrar la pestaña, no
  // se arrastra para siempre entre sesiones distintas.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(SS_COMPRAS_FILTROS);
      if (raw) {
        const f = JSON.parse(raw);
        if (typeof f.q === 'string') setQ(f.q);
        if (Array.isArray(f.fAsignado)) setFAsignado(f.fAsignado.map(String));
        if (Array.isArray(f.fOrganismo)) setFOrganismo(f.fOrganismo.map(String));
        if (Array.isArray(f.fEmpresa)) setFEmpresa(f.fEmpresa.map(String));
        if (Array.isArray(f.fRegion)) setFRegion(f.fRegion.map(String));
        if (Array.isArray(f.fPostulador)) setFPostulador(f.fPostulador.map(String));
        if (f.fOC === 'con' || f.fOC === 'sin' || f.fOC === 'todos') setFOC(f.fOC);
        if (typeof f.montoMin === 'string') setMontoMin(f.montoMin);
        if (typeof f.montoMax === 'string') setMontoMax(f.montoMax);
        if (typeof f.plazoMin === 'string') setPlazoMin(f.plazoMin);
        if (typeof f.plazoMax === 'string') setPlazoMax(f.plazoMax);
        if (typeof f.soloTareasVencidas === 'boolean') setSoloTareasVencidas(f.soloTareasVencidas);
        if (typeof f.soloUrgentes === 'boolean') setSoloUrgentes(f.soloUrgentes);
        if (typeof f.soloSinAsignar === 'boolean') setSoloSinAsignar(f.soloSinAsignar);
        if (typeof f.soloFielCumplimiento === 'boolean') setSoloFielCumplimiento(f.soloFielCumplimiento);
        if (['abiertas', 'en_proceso', 'entregadas', 'cerradas', 'pagadas', 'canceladas', 'todas'].includes(f.estadoElegido)) setEstadoElegido(f.estadoElegido);
        if (typeof f.fechaDesde === 'string') setFechaDesde(f.fechaDesde);
        if (typeof f.fechaHasta === 'string') setFechaHasta(f.fechaHasta);
        if (f.orden === 'reciente' || f.orden === 'antiguo' || f.orden === 'monto_desc' || f.orden === 'monto_asc') setOrden(f.orden);
        if (f.ambito === 'ganadas' || f.ambito === 'precompras' || f.ambito === 'avances') setAmbito(f.ambito);
        if (f.vista === 'lista' || f.vista === 'mes' || f.vista === 'gantt') setVista(f.vista);
        if (f.mesesVista === 1 || f.mesesVista === 2 || f.mesesVista === 3) setMesesVista(f.mesesVista);
      }
    } catch { /* sin persistencia */ }
    setHidratado(true);
  }, []);

  // Persistir cada vez que cambian (después de hidratar, para no pisar lo guardado con el default).
  useEffect(() => {
    if (!hidratado) return;
    try {
      sessionStorage.setItem(SS_COMPRAS_FILTROS, JSON.stringify({
        q, fAsignado, fOrganismo, fEmpresa, fRegion, fPostulador, fOC, montoMin, montoMax, plazoMin, plazoMax, soloTareasVencidas,
        soloUrgentes, soloSinAsignar, soloFielCumplimiento, estadoElegido, fechaDesde, fechaHasta, orden, vista, mesesVista, ambito,
      }));
    } catch { /* cuota llena */ }
  }, [hidratado, q, fAsignado, fOrganismo, fEmpresa, fRegion, fPostulador, fOC, montoMin, montoMax, plazoMin, plazoMax, soloTareasVencidas,
      soloUrgentes, soloSinAsignar, soloFielCumplimiento, estadoElegido, fechaDesde, fechaHasta, orden, vista, mesesVista, ambito]);

  const nPorEstado = useMemo(() => {
    const n = { abiertas: 0, en_proceso: 0, entregadas: 0, cerradas: 0, pagadas: 0, canceladas: 0, todas: 0 };
    for (const f of negocios) { if (f.precompra) continue; n[estadoDeCompra(f)]++; n.todas++; }
    return n;
  }, [negocios]);
  const estadoPredeterminado: EstadoCompra = nPorEstado.abiertas > 0 ? 'abiertas' : 'en_proceso';
  const estado = estadoElegido ?? estadoPredeterminado;
  // Con texto en el buscador se busca en todas las pestañas (incluidas pre-compras).
  const buscando = q.trim() !== '';
  const ambitoVista = buscando ? 'ganadas' : ambito;
  // Datos de Obuma de lo cerrado/cancelado: se piden una sola vez, cuando se busca o se abre una pestaña con compras cerradas.
  useEffect(() => {
    if (obumaCierre || (!buscando && (estado === 'abiertas' || estado === 'en_proceso' || estado === 'entregadas'))) return;
    let vivo = true;
    fetch('/api/compras/cerradas').then(r => r.json()).then(d => { if (vivo) setObumaCierre(d?.obuma ?? {}); }).catch(() => { if (vivo) setObumaCierre({}); });
    return () => { vivo = false; };
  }, [estado, buscando, obumaCierre]);
  const nGanadas = nPorEstado.abiertas + nPorEstado.en_proceso + nPorEstado.entregadas;   // todo lo que sigue vivo (aún no pagada ni cancelada)
  const nPrecompras = useMemo(() => negocios.filter(f => f.precompra && !f.cierreLegado).length, [negocios]);
  const hayFiltro = fAsignado.length > 0 || fOrganismo.length > 0 || fEmpresa.length > 0 || fRegion.length > 0 || fPostulador.length > 0 || fOC !== 'todos'
    || !!montoMin || !!montoMax || !!plazoMin || !!plazoMax || soloTareasVencidas
    || soloUrgentes || soloSinAsignar || soloFielCumplimiento || !!fechaDesde || !!fechaHasta;
  const limpiar = () => {
    setFAsignado([]); setFOrganismo([]); setFEmpresa([]); setFRegion([]); setFPostulador([]); setFOC('todos');
    setMontoMin(''); setMontoMax(''); setPlazoMin(''); setPlazoMax(''); setSoloTareasVencidas(false);
    setSoloUrgentes(false); setSoloSinAsignar(false); setSoloFielCumplimiento(false); setFechaDesde(''); setFechaHasta('');
  };

  // "Ser admin" ya no alcanza solo (pedido explícito, 10-sep-2026) — mismo criterio que el backend
  // (app/api/compras/route.ts, app/api/compras/[negocioId]/asignar/route.ts).
  const puedeVer = !!usuario?.permisos?.compras_todo || !!usuario?.permisos?.compras || !!usuario?.permisos?.aprobar_comercial
    || !!usuario?.permisos?.compras_administracion || !!usuario?.permisos?.compras_bodega || !!usuario?.permisos?.compras_ver || !!usuario?.permisos?.compras_auditor;
  const esJefeDeVentas = !!usuario?.permisos?.compras_todo || !!usuario?.permisos?.aprobar_comercial;
  const puedeCerrar = !!usuario?.permisos?.cerrar_licitaciones;   // solo el dueño: cerrar o cancelar una licitación a mano
  // Pedido explícito del usuario, 15-sep-2026: CAMBIAR un encargado que ya tiene otro asignado
  // es solo de admin (el backend en /api/compras/[negocioId]/asignar/route.ts hace el mismo
  // corte) — la asignación inicial (negocio sin nadie encima todavía) la sigue haciendo el jefe
  // de ventas.
  const esAdmin = usuario?.rol === 'admin' || !!usuario?.permisos?.reasignar_negocios;

  const cargar = useCallback(async () => {
    try {
      const res = await fetch('/api/compras');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo cargar');
      setNegocios(data.negocios || []);
      setCandidatos(data.candidatos || []);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (cargandoSesion) return;
    if (!puedeVer) { router.replace('/dashboard'); return; }
    cargar();
  }, [cargandoSesion, puedeVer, router, cargar]);

  // Tiempo real (pedido explícito, 11-sep-2026): cuando llega/se acepta una OC en Mercado
  // Público, esta pantalla se refresca sola — mismo bus SSE que ya usa el resto de los
  // tableros de la app (publicarCambio('compras') en app/lib/compras.ts).
  useRealtime(cargar);

  const opciones = useMemo(() => {
    const asig = new Map<string, { nombre: string; n: number }>();
    const org = new Map<string, number>();
    const reg = new Map<string, number>();
    const post = new Map<string, number>();
    const emp = new Map<string, number>();
    for (const f of negocios) {
      if (f.empresaNombre) emp.set(f.empresaNombre, (emp.get(f.empresaNombre) || 0) + 1);
      if (f.asignadoNombre) {
        const key = String(f.asignadoA || f.asignadoNombre);
        const cur = asig.get(key) || { nombre: f.asignadoNombre, n: 0 }; cur.n++; asig.set(key, cur);
      }
      if (f.licitacionOrganismo) org.set(f.licitacionOrganismo, (org.get(f.licitacionOrganismo) || 0) + 1);
      const lugar = lugarCorto(f);
      if (lugar) reg.set(lugar, (reg.get(lugar) || 0) + 1);
      if (f.postuladoPorNombre) post.set(f.postuladoPorNombre, (post.get(f.postuladoPorNombre) || 0) + 1);
    }
    return {
      asignado: [...asig.entries()].sort((a, b) => b[1].n - a[1].n)
        .map(([v, o]) => ({ value: v, label: o.nombre, color: colorUsuario(v), count: o.n })),
      empresa: [...emp.entries()].sort((a, b) => b[1] - a[1])
        .map(([v, n]) => ({ value: v, label: v, count: n })),
      organismo: [...org.entries()].sort((a, b) => b[1] - a[1])
        .map(([v, n]) => ({ value: v, label: v, count: n })),
      region: [...reg.entries()].sort((a, b) => b[1] - a[1])
        .map(([v, n]) => ({ value: v, label: v, count: n })),
      postulador: [...post.entries()].sort((a, b) => b[1] - a[1])
        .map(([v, n]) => ({ value: v, label: v, color: colorUsuario(v), count: n })),
    };
  }, [negocios]);

  const filtrados = useMemo(() => {
    const qn = q.trim().toLowerCase();
    const nMontoMin = montoMin ? Number(montoMin) : null;
    const nMontoMax = montoMax ? Number(montoMax) : null;
    const nPlazoMin = plazoMin ? Number(plazoMin) : null;
    const nPlazoMax = plazoMax ? Number(plazoMax) : null;
    const arr = negocios.filter(f => {
      if (!qn && (ambito === 'precompras') !== !!f.precompra) return false;
      if (qn) {
        const hay = [f.licitacionNombre, f.licitacionCodigo, f.licitacionOrganismo, f.asignadoNombre]
          .filter(Boolean).some(v => String(v).toLowerCase().includes(qn));
        if (!hay) return false;
      }
      if (fAsignado.length > 0 && !fAsignado.includes(String(f.asignadoA || f.asignadoNombre || ''))) return false;
      if (fOrganismo.length > 0 && !fOrganismo.includes(f.licitacionOrganismo || '')) return false;
      if (fEmpresa.length > 0 && !fEmpresa.includes(f.empresaNombre || '')) return false;
      if (fRegion.length > 0 && !fRegion.includes(lugarCorto(f) || '')) return false;
      if (fPostulador.length > 0 && !fPostulador.includes(f.postuladoPorNombre || '')) return false;
      if (fOC === 'con' && !f.ocFecha) return false;
      if (fOC === 'sin' && f.ocFecha) return false;
      if (nMontoMin != null && (f.montoNuestro == null || f.montoNuestro < nMontoMin)) return false;
      if (nMontoMax != null && (f.montoNuestro == null || f.montoNuestro > nMontoMax)) return false;
      if (nPlazoMin != null && (f.plazoEntregaDias == null || f.plazoEntregaDias < nPlazoMin)) return false;
      if (nPlazoMax != null && (f.plazoEntregaDias == null || f.plazoEntregaDias > nPlazoMax)) return false;
      if (soloTareasVencidas && f.tareasVencidas <= 0) return false;
      if (soloUrgentes && !f.urgente) return false;
      if (soloSinAsignar && f.asignadoA != null) return false;
      if (soloFielCumplimiento && !f.fielCumplimiento) return false;
      // Pestañas Abiertas / Cerradas / Canceladas / Todas (11-nov-2026): lo cerrado o cancelado no compite con el trabajo activo.
      if (qn) { /* la búsqueda no se limita a la pestaña */ }
      else if (ambito === 'precompras' || ambito === 'avances') { if (f.cierreLegado) return false; }
      else if (estado !== 'todas' && estadoDeCompra(f) !== estado) return false;
      const dia = f.ganadoAt.slice(0, 10);
      if (fechaDesde && dia < fechaDesde) return false;
      if (fechaHasta && dia > fechaHasta) return false;
      return true;
    });
    const t = (s: string) => new Date(s.replace(' ', 'T')).getTime();
    arr.sort((a, b) => {
      switch (orden) {
        case 'antiguo':    return t(a.ganadoAt) - t(b.ganadoAt);
        case 'monto_desc': return (b.montoNuestro ?? -1) - (a.montoNuestro ?? -1);
        case 'monto_asc':  return (a.montoNuestro ?? -1) - (b.montoNuestro ?? -1);
        default:           return t(b.ganadoAt) - t(a.ganadoAt);
      }
    });
    // Semáforo: lo que falta algo primero (sin OC, luego pendientes), lo al día después; el orden elegido se respeta dentro de cada grupo.
    arr.sort((a, b) => (nivelCompra(a) ?? 1.5) - (nivelCompra(b) ?? 1.5));
    // Urgentes siempre primero, dentro del orden elegido.
    arr.sort((a, b) => Number(b.urgente) - Number(a.urgente));
    return arr;
  }, [negocios, q, fAsignado, fOrganismo, fEmpresa, fRegion, fPostulador, fOC, montoMin, montoMax, plazoMin, plazoMax, soloTareasVencidas,
      soloUrgentes, soloSinAsignar, soloFielCumplimiento, estado, fechaDesde, fechaHasta, orden, ambito]);
  // Exporta la MISMA lista que se ve (filtros + pestaña Ganadas/Pre-compras), una fila por negocio.
  const exportarExcel = async () => {
    if (exportando) return;
    if (filtrados.length === 0) { toast.error('No hay negocios para exportar', 'Ajusta o limpia los filtros.'); return; }
    setExportando(true);
    try {
      const XLSX = await import('xlsx');
      // Mismo orden que se ve: en Gantt manda la pestaña activa (por plazo / desde las últimas ganadas / fases).
      const enGantt = ambitoVista === 'ganadas' && !soloUrgentes && vista === 'gantt';
      const lista = enGantt ? ordenarSegunModoGantt(filtrados, modoGantt) : filtrados;
      const fmtD = (d: dayjs.Dayjs | null | undefined) => (d ? d.format('DD-MM-YYYY') : '');
      const filas = lista.map(f => {
        const h = calcularHitosGantt(f);
        const p = f.hitosGantt;
        return {
          'Lugar': lugarCorto(f) || '',
          'Licitación': f.licitacionNombre || '',
          'Código': f.licitacionCodigo,
          'Empresa': f.empresaNombre || '',
          'Estado': estadoEntregaGantt(f, h).texto,
          'Monto nuestro': f.montoNuestro ?? '',
          'Ganado (fecha)': fechaHoraParaExcel(f.ganadoAt).fecha,
          'Encargado': f.asignadoNombre || 'Sin asignar',
          'Tareas': `${f.tareasHechas}/${f.tareasTotal}`,
          'Tareas vencidas': f.tareasVencidas,
          'Adjudicación': f.precompra ? '' : fmtD(h.adjudicacion),
          'Llegó la OC': fmtD(h.ocReal),
          'OC aceptada': p?.ocAceptada ? fmtD(dayjs(p.ocAceptada.slice(0, 10))) : '',
          'Plazo entrega (días)': f.plazoEntregaDias ?? '',
          'Fecha de entrega': fmtD(h.entrega),
          'Organismo': f.licitacionOrganismo || '',
          'Región': f.licitacionRegion || '',
          'Postuló': f.postuladoPorNombre || '',
          'Postulada (fecha)': fechaHoraParaExcel(f.postuladaAt).fecha,
          'Postulada (hora)': fechaHoraParaExcel(f.postuladaAt).hora,
          'Urgente': f.urgente ? 'Sí' : 'No',
          'Estado de la compra': f.precompra ? 'Pre-compra' : ETIQUETA_ESTADO_COMPRA[f.estadoCompra],
          'Cierre': f.cierreLegado === 'ENTREGADA' ? 'Cerrada' : f.cierreLegado ? 'Cancelada' : 'Abierta',
        };
      });
      const ws = hojaDeFilas(XLSX, filas);
      ws['!cols'] = [{ wch: 16 }, { wch: 52 }, { wch: 16 }, { wch: 24 }, { wch: 26 }, { wch: 14 }, { wch: 14 }, { wch: 22 }, { wch: 9 }, { wch: 10 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 12 }, { wch: 15 }, { wch: 30 }, { wch: 22 }, { wch: 22 }, { wch: 16 }, { wch: 15 }, { wch: 9 }, { wch: 20 }, { wch: 12 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, ambitoVista === 'precompras' ? 'Pre-compras' : 'Compras');
      XLSX.writeFile(wb, `compras-${dayjs().format('DD-MM-YYYY')}.xlsx`);
      toast.success(`Exportados ${filas.length} negocio(s)`, 'Se descargó el Excel con los filtros actuales.');
    } catch (e: any) {
      toast.error('No se pudo exportar el Excel', String(e?.message || e));
    } finally {
      setExportando(false);
    }
  };
  const urgentes = useMemo(() => filtrados.filter(f => f.urgente), [filtrados]);
  // La licitación que se ganó más recientemente (sea cual sea el orden elegido), urgente o no.
  const ultimaUrgente = useMemo(
    () => filtrados.reduce<ComprasFila | null>((m, f) => (!m || f.ganadoAt > m.ganadoAt ? f : m), null), [filtrados]);

  if (cargandoSesion || (!puedeVer && loading)) {
    return (
      <AppLayout breadcrumb={[{ label: 'Compras' }]}>
        <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-3"><Esqueleto className="h-7 w-40" />{[1, 2, 3, 4].map(i => <Esqueleto key={i} className="h-24 rounded-xl" />)}</div>
      </AppLayout>
    );
  }
  if (!puedeVer) return null;

  return (
    <AppLayout breadcrumb={[{ label: 'Compras' }]}>
      <div className={`p-4 sm:p-6 mx-auto space-y-4 ${
        vista === 'gantt' ? 'max-w-[1700px]' : vista === 'mes' && mesesVista > 1 ? 'max-w-[1600px]' : vista === 'mes' ? 'max-w-7xl' : 'max-w-5xl'
      }`}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight leading-tight text-tinta dark:text-slate-50">Compras</h1>
            <p className="mt-1 text-sm text-tinta-2 dark:text-slate-400">
              {negocios.length === 0 ? (loading ? 'Cargando negocios…' : 'Sin negocios ganados todavía')
                : buscando ? `${filtrados.length} resultado(s) en todas las pestañas`
                : hayFiltro || estadoElegido ? `${filtrados.length} negocio(s)`
                : `${nGanadas} negocio(s) abierto(s)${nPrecompras > 0 ? ` · ${nPrecompras} pre-compra(s)` : ''}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {negocios.length > 0 && (
              <button onClick={exportarExcel} disabled={exportando || filtrados.length === 0}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-linea bg-white px-3.5 text-sm font-medium text-tinta shadow-tarjeta transition-colors hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                title="Descargar en Excel los negocios que se ven con los filtros actuales">
                {exportando ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} stroke={1.75} />} Exportar Excel
              </button>
            )}
            {esJefeDeVentas && (
              <Link href="/compras/dashboard"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-linea bg-white px-3.5 text-sm font-medium text-tinta shadow-tarjeta transition-colors hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                title="Cuellos de botella y estadística de gestión — solo jefatura">
                <BarChart3 size={16} stroke={1.75} /> Dashboard
              </Link>
            )}
            {esJefeDeVentas && (
              <Link href="/compras/analitica"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-linea bg-white px-3.5 text-sm font-medium text-tinta shadow-tarjeta transition-colors hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                title="Gráficos de todo Compras: ganado, entregas, encargados, OC, tareas, gastos y proveedores">
                <LineChart size={16} stroke={1.75} /> Analítica
              </Link>
            )}
            {negocios.length > 0 && (
              <Pestanas id="vista-compras" valor={vista} onCambio={setVista}
                opciones={[{ valor: 'gantt', etiqueta: 'Gantt' }, { valor: 'lista', etiqueta: 'Lista' }, { valor: 'mes', etiqueta: 'Mes' }]} />
            )}
            {negocios.length > 0 && vista === 'mes' && !soloUrgentes && (
              // Ver varios meses a la vez — pedido explícito del usuario, 16-sep-2026: planificar
              // entregas con más rango sin ir mes a mes. Con 2 o 3 meses las tarjetas del día pasan
              // a la variante compacta (ver TarjetaDiaCompras) para que quepan sin perder los datos.
              <div className="inline-flex items-center bg-slate-100 rounded-lg p-0.5" title="Meses a la vez">
                {([1, 2, 3] as const).map(n => (
                  <button key={n} onClick={() => setMesesVista(n)}
                    className={`text-[12px] font-semibold px-2.5 py-1.5 rounded-md transition-colors ${
                      mesesVista === n ? 'bg-white dark:bg-slate-900 text-teal-700 shadow-tarjeta' : 'text-tinta-2 dark:text-slate-400 hover:text-tinta'
                    }`}>
                    {n} mes{n > 1 ? 'es' : ''}
                  </button>
                ))}
              </div>
            )}
            {negocios.length > 0 && (
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2" />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar nombre, código, organismo o encargado…"
                  className="pl-8 pr-3 py-2 text-[13px] border border-linea dark:border-slate-800 rounded-lg focus:ring-1 focus:ring-teal-500 outline-none w-72" />
              </div>
            )}
          </div>
        </div>

        {error && <Banner variante="error" accion={{ label: 'Reintentar', onClick: cargar }}>{error}</Banner>}

        {!loading && negocios.length > 0 && (
          <div className="flex items-center gap-1 border-b border-linea dark:border-slate-800" role="tablist">
            {([
              { key: 'abiertas', label: 'Abiertas', n: nPorEstado.abiertas, clase: 'border-teal-600 text-teal-700' },
              { key: 'en_proceso', label: 'En proceso', n: nPorEstado.en_proceso, clase: 'border-teal-600 text-teal-700' },
              { key: 'entregadas', label: 'Entregadas', n: nPorEstado.entregadas, clase: 'border-amber-500 text-amber-700' },
              { key: 'cerradas', label: 'Cerradas', n: nPorEstado.cerradas, clase: 'border-sky-600 text-sky-700' },
              { key: 'pagadas', label: 'Pagadas', n: nPorEstado.pagadas, clase: 'border-emerald-600 text-emerald-700' },
              { key: 'canceladas', label: 'Canceladas', n: nPorEstado.canceladas, clase: 'border-rose-600 text-rose-700' },
              { key: 'todas', label: 'Todas', n: nPorEstado.todas, clase: 'border-zinc-700 text-tinta dark:text-slate-100' },
              { key: 'precompras', label: 'Pre-compras (POSIBLE ADJ)', n: nPrecompras, clase: 'border-slate-600 text-tinta dark:text-slate-200' },
              { key: 'avances', label: 'Licitaciones por avances', n: nGanadas, clase: 'border-teal-600 text-teal-700' },
            ] as const).map(t => {
              const activa = buscando ? false : t.key === 'precompras' ? ambito === 'precompras' : t.key === 'avances' ? ambito === 'avances' : ambito === 'ganadas' && estado === t.key;
              return (
              <button key={t.key} role="tab" aria-selected={activa}
                onClick={() => { setQ(''); if (t.key === 'precompras') setAmbito('precompras'); else if (t.key === 'avances') setAmbito('avances'); else { setAmbito('ganadas'); setEstadoElegido(t.key === estadoPredeterminado ? null : t.key); } }}
                className={`inline-flex items-center gap-2 text-[13px] font-semibold px-3.5 py-2 -mb-px border-b-2 transition-colors ${
                  activa ? t.clase : 'border-transparent text-tinta-2 dark:text-slate-400 hover:text-tinta'
                }`}>
                {t.label}
                <span className={`text-xs font-semibold tabular-nums`}>{t.n}</span>
              </button>
              );
            })}
          </div>
        )}

        {!loading && negocios.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-tinta-2 font-medium flex items-center gap-1"><Filter size={13} /> Filtrar:</span>
            {opciones.empresa.length > 1 && (
              <MultiSelect label="Empresa" icon={<Building2 size={13} />} options={opciones.empresa} selected={fEmpresa} onChange={setFEmpresa} minWidth={240} />
            )}
            {opciones.asignado.length > 0 && (
              <MultiSelect label="Encargado" icon={<Users size={13} />} options={opciones.asignado} selected={fAsignado} onChange={setFAsignado} minWidth={220} />
            )}
            {opciones.postulador.length > 0 && (
              <MultiSelect label="Postuló" icon={<Users size={13} />} options={opciones.postulador} selected={fPostulador} onChange={setFPostulador} minWidth={220} />
            )}
            {opciones.organismo.length > 0 && (
              <MultiSelect label="Organismo" icon={<Building2 size={13} />} options={opciones.organismo} selected={fOrganismo} onChange={setFOrganismo} minWidth={240} />
            )}
            {opciones.region.length > 0 && (
              <MultiSelect label="Comuna / región" icon={<Building2 size={13} />} options={opciones.region} selected={fRegion} onChange={setFRegion} minWidth={240} />
            )}
            <div className="inline-flex items-center bg-slate-100 rounded-lg p-0.5" title="Orden de compra">
              {([
                { key: 'todos', label: 'OC: todas' },
                { key: 'con', label: 'Con OC' },
                { key: 'sin', label: 'Sin OC' },
              ] as const).map(o => (
                <button key={o.key} onClick={() => setFOC(o.key)}
                  className={`text-xs font-semibold px-2 py-1.5 rounded-md transition-colors ${
                    fOC === o.key ? 'bg-white dark:bg-slate-900 text-teal-700 shadow-tarjeta' : 'text-tinta-2 dark:text-slate-400 hover:text-tinta'
                  }`}>{o.label}</button>
              ))}
            </div>
            <button onClick={() => setSoloTareasVencidas(v => !v)}
              className={`inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-2 rounded-lg border transition-colors ${
                soloTareasVencidas ? 'text-rose-700 bg-rose-50 border-rose-200' : 'text-tinta-2 dark:text-slate-400 bg-white dark:bg-slate-900 border-linea dark:border-slate-800 hover:bg-slate-50'
              }`}>
              <CheckCircle2 size={12} /> Tareas vencidas
            </button>
            <button onClick={() => setSoloUrgentes(v => !v)}
              className={`inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-2 rounded-lg border transition-colors ${
                soloUrgentes ? 'text-rose-700 bg-rose-50 border-rose-200' : 'text-tinta-2 dark:text-slate-400 bg-white dark:bg-slate-900 border-linea dark:border-slate-800 hover:bg-slate-50'
              }`}>
              <AlertTriangle size={12} /> Urgentes
            </button>
            <button onClick={() => setSoloSinAsignar(v => !v)}
              className={`inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-2 rounded-lg border transition-colors ${
                soloSinAsignar ? 'text-amber-700 bg-amber-50 border-amber-200' : 'text-tinta-2 dark:text-slate-400 bg-white dark:bg-slate-900 border-linea dark:border-slate-800 hover:bg-slate-50'
              }`}>
              <Clock size={12} /> Sin asignar
            </button>
            <button onClick={() => setSoloFielCumplimiento(v => !v)}
              title="Solo licitaciones cuyas bases exigen boleta de garantía de fiel cumplimiento"
              className={`inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-2 rounded-lg border transition-colors ${
                soloFielCumplimiento ? 'text-teal-700 bg-teal-50 border-teal-200' : 'text-tinta-2 dark:text-slate-400 bg-white dark:bg-slate-900 border-linea dark:border-slate-800 hover:bg-slate-50'
              }`}>
              <ShieldCheck size={12} /> Fiel cumplimiento
            </button>
            <div className="flex items-center gap-1.5 border border-linea dark:border-slate-800 rounded-lg px-2.5 py-1">
              <Calendar size={13} className="text-tinta-2 flex-shrink-0" />
              <span className="text-xs font-semibold text-tinta-2 dark:text-slate-400">Ganado</span>
              <input type="date" value={fechaDesde} onChange={e => setFechaDesde(e.target.value)}
                max={fechaHasta || undefined}
                className="text-[12px] text-tinta dark:text-slate-200 bg-transparent outline-none w-[118px]" title="Ganado desde" />
              <span className="text-tinta-2">–</span>
              <input type="date" value={fechaHasta} onChange={e => setFechaHasta(e.target.value)}
                min={fechaDesde || undefined}
                className="text-[12px] text-tinta dark:text-slate-200 bg-transparent outline-none w-[118px]" title="Ganado hasta" />
              {(fechaDesde || fechaHasta) && (
                <button onClick={() => { setFechaDesde(''); setFechaHasta(''); }}
                  title="Quitar rango de fecha" className="text-tinta-2 hover:text-red-600 flex-shrink-0"><X size={12} /></button>
              )}
            </div>
            <div className="flex items-center gap-1.5 border border-linea dark:border-slate-800 rounded-lg px-2.5 py-1">
              <span className="text-xs font-semibold text-tinta-2 dark:text-slate-400">Monto</span>
              <input type="number" min={0} placeholder="Mín" value={montoMin} onChange={e => setMontoMin(e.target.value)}
                className="text-[12px] text-tinta dark:text-slate-200 bg-transparent outline-none w-[72px]" title="Monto mínimo" />
              <span className="text-tinta-2">–</span>
              <input type="number" min={0} placeholder="Máx" value={montoMax} onChange={e => setMontoMax(e.target.value)}
                className="text-[12px] text-tinta dark:text-slate-200 bg-transparent outline-none w-[72px]" title="Monto máximo" />
              {(montoMin || montoMax) && (
                <button onClick={() => { setMontoMin(''); setMontoMax(''); }}
                  title="Quitar rango de monto" className="text-tinta-2 hover:text-red-600 flex-shrink-0"><X size={12} /></button>
              )}
            </div>
            <div className="flex items-center gap-1.5 border border-linea dark:border-slate-800 rounded-lg px-2.5 py-1">
              <Clock size={13} className="text-tinta-2 flex-shrink-0" />
              <span className="text-xs font-semibold text-tinta-2 dark:text-slate-400">Entrega</span>
              <input type="number" min={0} placeholder="Mín" value={plazoMin} onChange={e => setPlazoMin(e.target.value)}
                className="text-[12px] text-tinta dark:text-slate-200 bg-transparent outline-none w-[50px]" title="Días de entrega mínimo" />
              <span className="text-tinta-2">–</span>
              <input type="number" min={0} placeholder="Máx" value={plazoMax} onChange={e => setPlazoMax(e.target.value)}
                className="text-[12px] text-tinta dark:text-slate-200 bg-transparent outline-none w-[50px]" title="Días de entrega máximo" />
              <span className="text-xs text-tinta-2">días</span>
              {(plazoMin || plazoMax) && (
                <button onClick={() => { setPlazoMin(''); setPlazoMax(''); }}
                  title="Quitar rango de plazo de entrega" className="text-tinta-2 hover:text-red-600 flex-shrink-0"><X size={12} /></button>
              )}
            </div>
            {hayFiltro && (
              <button onClick={limpiar}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-red-600 bg-red-50 border border-red-200 hover:bg-red-100 px-2.5 py-2 rounded-lg transition-colors">
                <X size={12} /> Limpiar
              </button>
            )}
            <div className="inline-flex items-center gap-1.5 ml-auto">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-tinta-2"><ArrowUpDown size={12} /> Ordenar</span>
              <Select value={orden} onChange={v => setOrden(v as Orden)}
                options={[
                  { value: 'reciente', label: 'Ganado reciente' },
                  { value: 'antiguo', label: 'Ganado más antiguo' },
                  { value: 'monto_desc', label: 'Monto (mayor)' },
                  { value: 'monto_asc', label: 'Monto (menor)' },
                ]} />
            </div>
          </div>
        )}

        {!loading && ultimaUrgente && !buscando && ambito === 'ganadas' && (
          <Link href={`/compras/${ultimaUrgente.negocioId}`} data-testid="ultima-urgente"
            className="flex items-center gap-3 flex-wrap rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100/70 px-4 py-2.5 transition-colors">
            <AlertTriangle size={18} className="text-rose-600 flex-shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-semibold text-rose-700">{ultimaUrgente.urgente ? 'Entrega rápida · ' : ''}La última que se ganó{urgentes.length > 0 ? ` · ${urgentes.length} de entrega rápida` : ''}</span>
              <span className="block text-[13px] font-semibold text-tinta dark:text-slate-100 truncate">{ultimaUrgente.licitacionNombre || ultimaUrgente.licitacionCodigo}</span>
              <span className="block text-xs text-tinta-2 dark:text-slate-400">{ultimaUrgente.licitacionCodigo} · ganada {haceCuanto(ultimaUrgente.ganadoAt)} ({diaHoraCorta(ultimaUrgente.ganadoAt)}){ultimaUrgente.plazoEntregaDias != null ? ` · entrega en ${ultimaUrgente.plazoEntregaDias} día(s)` : ''}</span>
            </span>
            <span className="text-[12px] font-semibold text-rose-700 flex-shrink-0 inline-flex items-center gap-1">Abrir <ArrowUpRight size={14} /></span>
          </Link>
        )}

        {loading ? (
          <div className="space-y-3">{[1, 2, 3, 4].map(i => <Esqueleto key={i} className="h-24 rounded-xl" />)}</div>
        ) : negocios.length === 0 ? (
          <Vacio icono={<ShoppingCart size={28} stroke={1.75} />} titulo="Todavía no hay ningún negocio ganado" texto="Cuando Mercado Público confirme que ganamos, aparece acá para asignar encargado." />
        ) : filtrados.length === 0 ? (
          <Vacio icono={<Search size={28} stroke={1.75} />} titulo={ambitoVista === 'precompras' && nPrecompras === 0 ? 'No hay pre-compras abiertas' : 'Sin resultados'} texto={ambitoVista === 'precompras' && nPrecompras === 0 ? 'Se abren solas cuando una licitación pasa a POSIBLE ADJ.' : 'Ningún negocio coincide con la búsqueda o los filtros.'} />
        ) : ambitoVista === 'avances' ? (
          <VistaAvancesCompras negocios={filtrados} />
        ) : soloUrgentes ? (
          <VistaUrgentesCompras negocios={filtrados} />
        ) : vista === 'gantt' ? (
          <VistaGanttCompras negocios={filtrados} ultimaUrgenteId={ambitoVista === 'ganadas' ? (ultimaUrgente?.negocioId ?? null) : null} modo={modoGantt} setModo={setModoGantt} />
        ) : vista === 'mes' ? (
          <VistaMensualCompras negocios={filtrados} onAbrirDia={setDiaSel} mesesVista={mesesVista} />
        ) : (
          <div className="space-y-3">
            {filtrados.map((f, i) => (
              <Fragment key={f.negocioId}>
                {(i === 0 || filtrados[i - 1].urgente !== f.urgente) && (
                  <p className={`text-xs font-semibold pt-1 flex items-center gap-1.5 ${f.urgente ? 'text-rose-700' : 'text-tinta-2 dark:text-slate-400'}`}>
                    {f.urgente ? <><AlertTriangle size={12} /> Entrega rápida · {urgentes.length}</> : <>Resto de las licitaciones · {filtrados.length - urgentes.length}</>}
                  </p>
                )}
                <FilaCompras f={f} esJefeDeVentas={esJefeDeVentas} esAdmin={esAdmin} puedeCerrar={puedeCerrar} puedeEstado={esJefeDeVentas || esAdmin || puedeCerrar || (!!f.asignadoA && f.asignadoA === usuario?.id)} candidatos={candidatos} onAsignado={cargar} ultimaUrgente={f.negocioId === ultimaUrgente?.negocioId} obuma={obumaCierre?.[f.negocioId]} />
              </Fragment>
            ))}
          </div>
        )}

        {diaSel && (
          <ModalDiaCompras dia={diaSel}
            negocios={filtrados.filter(f => f.ganadoAt.slice(0, 10) === diaSel)}
            onClose={() => setDiaSel(null)} />
        )}
      </div>
    </AppLayout>
  );
}
