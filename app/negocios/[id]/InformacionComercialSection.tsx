'use client';

// SECCIÓN "INFORMACIÓN COMERCIAL" — el Auditor Técnico.
//
// El asistente arma la oferta (precio, respaldo técnico, anexos con los datos de la empresa) y
// el asesor VISA punto por punto. El checklist no se escribe a mano: sale del informe de
// viabilidad, así que cada fila trae su ponderación, su criticidad y la cita a las bases —
// el asesor ve, al lado del check, cuántos puntos se juega ahí.
//
// Los 3 bloques NO se trabajan al mismo tiempo (ver tieneAnexosAuditor en checklist-comercial.ts):
// COMERCIAL (precio/plazo) es lo PRIMERO, apenas se asigna la licitación y corre la viabilidad —
// ahí el asesor fija el precio. ADMINISTRATIVO/TECNICO (los anexos) recién se muestran cuando la
// licitación entra a la etapa ANEXOS — ya están generados desde antes, solo colapsados hasta
// entonces.
//
// Tiempo real: cualquier carga o visado se refleja al instante en la pantalla del otro (SSE).
import { useState, useEffect, useCallback, useRef } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { Banner } from '@/app/components/ui/Banner';
import { urlDescarga } from '@/app/lib/descargas-cliente';
import { Select } from '@/app/components/ui/Select';
import { Modal } from '@/app/components/ui/Modal';
import { pedirJson, ultimoJson } from '@/app/lib/pedir-json';
import { useRealtime } from '@/app/lib/use-realtime';
import { useSession, tieneModulo } from '@/app/lib/session-context';
import { DocumentViewerModal, type VisorDoc } from '@/app/components/DocumentViewerModal';
import { AnexoRellenoModal, type AnexoDoc } from '@/app/components/AnexoRellenoModal';
import { etiquetasDistinguibles, type DecisionGeneracion, type DocumentoCandidato } from '@/app/lib/auditor-generacion';
import { SelectorDocumentoAnexo } from '@/app/components/SelectorDocumentoAnexo';
import { AnexoFormularioExcelModal } from '@/app/components/AnexoFormularioExcelModal';
import { repartirArchivosGenerados } from '@/app/lib/anexos-match';
import { MotorComercialCard } from './MotorComercialCard';
import { TraerDocumentosModal, type ModoTraer } from './TraerDocumentosModal';
import { documentosPropiosDeOferta, esDocumentoSuelto, type DocPropio } from '@/app/lib/anexos-traer';
import {
  CLAVE_ITEM_PLAZO, rangoPlazoDeDescripcion, validarPlazoOfertado,
  esAlertaDeCumplimiento, esLineaTecnica,
} from '@/app/lib/checklist-comercial';
import { IconShieldCheck as ShieldCheck, IconBuilding as Building2, IconCheck as Check, IconX as X, IconUpload as Upload, IconLoader2 as Loader2, IconAlertTriangle as AlertTriangle, IconCopy as Copy, IconFileText as FileText, IconCurrencyDollar as DollarSign, IconTool as Wrench, IconClipboardCheck as ClipboardCheck, IconRefresh as RefreshCw, IconArrowBackUp as Undo2, IconWand as Sparkles, IconEye as Eye, IconDownload as Download, IconTrash as Trash2, IconHistory as History } from '@tabler/icons-react';

// ── Tipos (espejo de lo que devuelve /api/negocios/[id]/comercial) ──────────────
interface Documento {
  id: number;
  url: string;
  nombre: string;
  subidoPorNombre: string | null;
  subidoAt: string | null;
}

interface ResumenTecnico { total: number; cumplen: number; noCumplen: number; conComplemento: number; sinEvaluar: number; pendientesProveedor: number }

interface CausalBloqueo { codigo: string; descripcion: string; rutaDesbloqueo: string }
type Semaforo = 'VERDE' | 'AMARILLO' | 'ROJO';

interface Item {
  id: number;
  bloque: 'ADMINISTRATIVO' | 'TECNICO' | 'COMERCIAL';
  tipo: 'documento' | 'dato' | 'precio' | 'linea_tecnica';
  clave_origen: string | null;
  titulo: string;
  descripcion: string | null;
  criticidad: string;
  ponderacion: number | null;
  fuente_cita: string | null;
  generable: boolean;
  linea_numero: number | null;
  ofertamos: boolean | null;
  estado: 'PENDIENTE' | 'CARGADO' | 'APROBADO' | 'OBSERVADO';
  valor_texto: string | null;
  valor_numero: number | null;
  documentos: Documento[];
  observacion: string | null;
  cargado_por_nombre: string | null;
  cargado_at: string | null;
  aprobado_por_nombre: string | null;
  aprobado_at: string | null;
  resumen_tecnico: ResumenTecnico | null;
}

interface Resumen {
  total: number; aprobados: number; porAprobar: number; pendientes: number;
  observados: number; bloqueantesPendientes: number; listoParaPostular: boolean; avance: number;
}

interface Empresa {
  id: number; razon_social: string; rut: string; direccion: string | null; region: string | null;
  giro: string | null; tipo_persona_juridica: string | null;
  representante_nombre: string | null; representante_rut: string | null; representante_cargo: string | null;
  email1: string | null; telefono1: string | null;
  banco_tipo_cuenta: string | null; banco_numero: string | null; banco_nombre: string | null;
}

const BLOQUES = [
  { key: 'ADMINISTRATIVO', label: 'Administrativo', icon: FileText,   hint: 'Anexos y garantías — se llenan con los datos de la empresa' },
  { key: 'TECNICO',        label: 'Técnico',        icon: Wrench,     hint: 'Respaldo de los criterios con que nos evalúan' },
  { key: 'COMERCIAL',      label: 'Comercial',      icon: DollarSign, hint: 'Precio y plazo ofertados' },
] as const;

/**
 * ¿Esta fila va abajo, en "Alertas de cumplimiento", o dentro de su bloque?
 * Regla: arriba solo lo que se prepara y se adjunta (anexos, formularios, precios, líneas
 * técnicas) más el plazo ofertado, que se compromete junto al precio. Todo lo demás tipo 'dato'
 * (cotizar el 100%, garantías post-adjudicación, criterios sin documento propio, bloqueantes)
 * es una condición a tener presente y baja al final.
 */
const esAlerta = esAlertaDeCumplimiento;

const CRIT_STYLE: Record<string, { bg: string; text: string; label: string }> = {
  ADMISIBILIDAD_DURA:    { bg: 'bg-rose-100',    text: 'text-rose-700',    label: 'Admisibilidad' },
  PUNTAJE_CONDICIONANTE: { bg: 'bg-amber-100',   text: 'text-amber-700',   label: 'Puntaje' },
  COMPROMISO_EJECUCION:  { bg: 'bg-sky-100',     text: 'text-sky-700',     label: 'Ejecución' },
  INFORMATIVO:           { bg: 'bg-zinc-100',    text: 'text-zinc-500',    label: 'Informativo' },
};

// Semáforo del Auditor Técnico (spec §9.4) — ver app/lib/semaforo-auditor.ts para las reglas.
const SEMAFORO_BADGE: Record<'VERDE' | 'AMARILLO' | 'ROJO', { bg: string; text: string; label: string }> = {
  VERDE:    { bg: 'bg-emerald-100', text: 'text-emerald-700', label: 'Verde' },
  AMARILLO: { bg: 'bg-amber-100',   text: 'text-amber-700',   label: 'Amarillo' },
  ROJO:     { bg: 'bg-rose-100',    text: 'text-rose-700',    label: 'Rojo' },
};

const ESTADO_STYLE: Record<Item['estado'], { bg: string; text: string; label: string }> = {
  PENDIENTE: { bg: 'bg-zinc-100',    text: 'text-zinc-500',    label: 'Pendiente' },
  CARGADO:   { bg: 'bg-teal-100',  text: 'text-teal-700',  label: 'Por aprobar' },
  APROBADO:  { bg: 'bg-emerald-100', text: 'text-emerald-700', label: 'Aprobado' },
  OBSERVADO: { bg: 'bg-orange-100',  text: 'text-orange-700',  label: 'Observado' },
};

const fmtCLP = (n: number | null | undefined) =>
  n == null ? '—' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);

const fmtFecha = (s: string | null) => {
  if (!s) return '';
  try {
    return new Date(s.replace(' ', 'T')).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
};

// Banner de "las bases cambiaron desde el análisis de viabilidad" (spec §11.1). Es informativo:
// se puede cerrar, y solo vuelve a aparecer si `ultimoDeltaAt` cambia (un delta nuevo de verdad), no en
// cada recarga de la página.
function BannerCambioForo({ negocioId, snapshot }: {
  negocioId: number;
  snapshot: { ultimoDelta: Array<{ tipo: string; numero: number | null; detalle: string }>; ultimoDeltaAt: string | null; bloquesRevertidos: string[] };
}) {
  const clave = `foro-cambio-visto-${negocioId}-${snapshot.ultimoDeltaAt}`;
  const [cerrado, setCerrado] = useState(false);

  useEffect(() => {
    try { setCerrado(sessionStorage.getItem(clave) === '1'); } catch { setCerrado(false); }
  }, [clave]);

  if (cerrado || snapshot.ultimoDelta.length === 0) return null;

  const cerrar = () => {
    try { sessionStorage.setItem(clave, '1'); } catch { /* no bloquear por storage */ }
    setCerrado(true);
  };

  return (
    <div className="bg-sky-50 border border-sky-200 rounded-xl px-4 py-3 flex items-start gap-2.5">
      <History size={15} className="text-sky-600 flex-shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-[12.5px] font-semibold text-sky-800">Las bases cambiaron desde el análisis de viabilidad</p>
        <ul className="mt-1 space-y-0.5">
          {snapshot.ultimoDelta.map((d, i) => (
            <li key={i} className="text-xs text-sky-700">{d.detalle}</li>
          ))}
        </ul>
        {snapshot.bloquesRevertidos.length > 0 && (
          <p className="text-xs text-sky-800 font-semibold mt-1">
            Se revirtió la aprobación de {snapshot.bloquesRevertidos.map(b => b === 'TECNICO' ? 'técnico' : 'comercial').join(' y ')} — vuelve a la bandeja del asesor.
          </p>
        )}
      </div>
      <button onClick={cerrar} className="p-1 rounded-lg text-sky-500 hover:text-sky-700 hover:bg-sky-100 transition-colors flex-shrink-0" aria-label="Cerrar">
        <X size={14} />
      </button>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════════
export function InformacionComercialSection({ negocioId, licitacionCodigo, empresaId, estadoPipeline, onEmpresaChange, vista = 'todo' }: {
  /** 'checklist' = bloque Comercial (y los ítems técnicos que no son líneas) + alertas; las líneas técnicas son del Auditor · 'anexos' = bloque Administrativo (anexos) y la empresa · 'todo' = como siempre. */
  vista?: 'todo' | 'checklist' | 'anexos' | 'oferta';
  negocioId: number;
  licitacionCodigo: string;
  empresaId: number | null;
  estadoPipeline: string | null;
  onEmpresaChange: (id: number) => void;
}) {
  const toast = useToast();
  // El "Generar" (creador de anexos): admin o permiso "Anexos", mismo criterio que en Documentos
  // (05-oct-2026; antes admin-only).
  const { usuario } = useSession();
  const puedeAnexos = usuario?.rol === 'admin' || !!usuario?.permisos?.anexos;
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [semaforo, setSemaforo] = useState<Semaforo>('VERDE');
  const [causalesBloqueo, setCausalesBloqueo] = useState<CausalBloqueo[]>([]);
  // Decisión de "¿ya se puede generar el anexo de este bloque?" — la calcula el backend con
  // auditor-generacion.ts y trae también el documento de la licitación pre-seleccionado.
  const [generacion, setGeneracion] = useState<Record<string, DecisionGeneracion> | null>(null);
  const [foroSnapshot, setForoSnapshot] = useState<{ ultimoDelta: Array<{ tipo: string; numero: number | null; detalle: string }>; ultimoDeltaAt: string | null; bloquesRevertidos: string[] } | null>(null);
  const [congelado, setCongelado] = useState<{ congeladoAt: string; congeladoPorNombre: string | null } | null>(null);
  const [empresa, setEmpresa] = useState<Empresa | null>(null);
  const [modalidad, setModalidad] = useState<{ porLinea: boolean; dudosa: boolean; tipo: string | null; comoSeAdjudica: string | null } | null>(null);
  const [puedeAprobar, setPuedeAprobar] = useState(false);
  const [sinViabilidad, setSinViabilidad] = useState(false);
  const [migracionPendiente, setMigracionPendiente] = useState(false);
  const [empresas, setEmpresas] = useState<Array<{ id: number; razon_social: string }>>([]);
  const [ocupado, setOcupado] = useState<number | null>(null);   // itemId con acción en curso
  const [resincronizando, setResincronizando] = useState(false);
  const [visorDoc, setVisorDoc] = useState<VisorDoc | null>(null);
  // Flujo "Generar" (E.1 ↔ Auditor Técnico): el ítem que abrió el flujo se mantiene mientras se
  // elige el documento fuente Y mientras se rellena — se necesita al final para saber dónde
  // caen los archivos que ningún punto matcheó con confianza (ver repartirArchivosGenerados).
  const [generandoItem, setGenerandoItem] = useState<Item | null>(null);
  const [anexoDocSeleccionado, setAnexoDocSeleccionado] = useState<AnexoDoc | null>(null);
  const [excelDocSeleccionado, setExcelDocSeleccionado] = useState<AnexoDoc | null>(null);
  // «Traer desde Documentos» (solo en Pre-postulación): los archivos propios de la licitación, para
  // enlazar a su punto un anexo hecho fuera de la app (ver TraerDocumentosModal).
  const [docsPropios, setDocsPropios] = useState<DocPropio[]>([]);
  const [modoTraer, setModoTraer] = useState<ModoTraer | null>(null);
  const aplicar = useCallback((d: any) => {
    setItems(d.items || []);
    setResumen(d.resumen || null);
    setSemaforo(d.semaforo || 'VERDE');
    setGeneracion(d.generacion || null);
    setCausalesBloqueo(d.causalesBloqueo || []);
    setForoSnapshot(d.foroSnapshot || null);
    setCongelado(d.congelado || null);
    setEmpresa(d.empresa || null);
    setModalidad(d.modalidad || null);
    setPuedeAprobar(!!d.puedeAprobar);
    setSinViabilidad(!!d.sinViabilidad);
    setMigracionPendiente(!!d.migracionPendiente);
    setError(null);
  }, []);

  const cargar = useCallback(async () => {
    try {
      const d = await pedirJson(`/api/negocios/${negocioId}/comercial`, { fresco: true });   // siempre lectura nueva; guarda lo último visto
      if (!d.success) { setError(d.error || 'No se pudo cargar'); return; }
      aplicar(d);
    } catch (e) {
      setError(String(e));
    } finally {
      setCargando(false);
    }
  }, [negocioId, aplicar]);

  // Al volver a la pestaña se pinta al tiro lo último que se vio y se refresca por detrás (ya no «Cargando…» desde cero).
  useEffect(() => {
    const visto = ultimoJson(`/api/negocios/${negocioId}/comercial`);
    if (visto) { aplicar(visto); setCargando(false); }
    cargar();
  }, [cargar, aplicar, negocioId]);
  // El asesor tiene que poder aprobar el mismo día, en el momento: si el asistente carga algo
  // mientras esta pantalla está abierta, aparece solo.
  useRealtime(cargar);

  const cargarDocsPropios = useCallback(() => {
    if (vista !== 'oferta') return;
    fetch(`/api/documentos/cache/${encodeURIComponent(licitacionCodigo)}`).then(r => r.json())
      .then(d => { if (d.success) setDocsPropios(documentosPropiosDeOferta(d.documentos || [])); })
      .catch(() => {});   // sin la lista no se ofrece traer; la pantalla sigue
  }, [vista, licitacionCodigo]);
  useEffect(() => { cargarDocsPropios(); }, [cargarDocsPropios]);
  useRealtime(cargarDocsPropios);   // alguien subió un archivo en Documentos con esta pantalla abierta

  useEffect(() => {
    fetch('/api/empresas').then(r => r.json()).then(d => setEmpresas(d.empresas || [])).catch(() => {});
  }, []);

  // ── Acciones ─────────────────────────────────────────────────────────────────
  const accionar = useCallback(async (itemId: number, accion: string, extra: Record<string, unknown> = {}) => {
    setOcupado(itemId);
    try {
      const r = await fetch(`/api/negocios/${negocioId}/comercial`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, accion, ...extra }),
      });
      const d = await r.json();
      if (!r.ok) { toast.error(d.error || 'No se pudo completar la acción'); return false; }
      setItems(d.items || []);
      setResumen(d.resumen || null);
      return true;
    } catch (e) {
      toast.error('Error de red', String(e));
      return false;
    } finally {
      setOcupado(null);
    }
  }, [negocioId, toast]);

  const resincronizar = async () => {
    setResincronizando(true);
    try {
      const r = await fetch(`/api/negocios/${negocioId}/comercial`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'resincronizar' }),
      });
      const d = await r.json();
      if (!r.ok) { toast.error(d.error || 'No se pudo resincronizar'); return; }
      setItems(d.items || []);
      setResumen(d.resumen || null);
      toast.success(d.nuevos ? `${d.nuevos} punto${d.nuevos === 1 ? '' : 's'} nuevo${d.nuevos === 1 ? '' : 's'}` : 'Ya estaba al día');
    } finally {
      setResincronizando(false);
    }
  };

  // ── Cierre del flujo "Generar" (E.1 ↔ Auditor Técnico) ──────────────────────────
  // El .docx que se generó ya quedó subido a R2 + Documentos Propios (lo hizo /api/anexos/generar
  // dentro del modal) — acá solo falta ADJUNTARLO al punto correcto del checklist, con la misma
  // acción CARGAR que usa la carga manual. Si el documento fuente traía varios formularios
  // pegados, cada archivo dividido va a SU propio punto (repartirArchivosGenerados), no todos al
  // que abrió el modal.
  const handleAnexoGenerado = async (archivos: { nombre: string; url: string }[]) => {
    const itemOrigen = generandoItem;
    setAnexoDocSeleccionado(null);
    setGenerandoItem(null);
    if (!itemOrigen || archivos.length === 0) return;

    const elegibles = items.filter(i => i.bloque === 'ADMINISTRATIVO' && i.tipo === 'documento' && i.generable);
    const reparto = repartirArchivosGenerados(archivos, elegibles, itemOrigen.id);

    // accionar() ya muestra su propio toast.error por cada PATCH que falle (congelamiento, red,
    // etc.) — antes este bucle ignoraba el resultado y SIEMPRE mostraba "listo, quedó en
    // CARGADO" abajo, aunque uno de los puntos hubiera fallado en silencio. Ahora se cuentan los
    // fallos y el toast final dice la verdad: éxito solo si los N puntos quedaron cargados.
    let fallidos = 0;
    for (const [itemId, docs] of reparto) {
      const ok = await accionar(itemId, 'CARGAR', { documentos: docs });
      if (!ok) fallidos++;
    }
    const puntos = reparto.size;
    if (fallidos === 0) {
      toast.success(
        archivos.length > 1 ? `${archivos.length} anexos generados` : 'Anexo generado',
        puntos > 1 ? `Se repartieron en ${puntos} puntos del checklist — quedaron en CARGADO` : 'Quedó en CARGADO, listo para que el asesor lo apruebe',
      );
    } else {
      // El/los archivos igual quedaron subidos a Documentos Propios (eso ya lo confirmó el modal
      // antes de llegar acá) — lo que falló es solo adjuntarlos al checklist, así que no se
      // pierde nada: se pueden adjuntar a mano desde "Adjuntar" en el punto correspondiente.
      toast.error(
        fallidos === puntos ? 'No se pudo adjuntar al checklist' : `${puntos - fallidos}/${puntos} puntos quedaron cargados`,
        'El archivo ya está en Documentos Propios — puedes adjuntarlo a mano en el punto que falló.',
      );
    }
  };

  // Formulario en Excel generado por /api/anexos/generar-formulario-excel: ya quedó en Documentos Propios;
  // acá solo se adjunta al punto desde donde se pidió (nunca se reparte por nombre).
  const handleExcelGenerado = async (archivo: { nombre: string; url: string }) => {
    const itemOrigen = generandoItem;
    setExcelDocSeleccionado(null);
    setGenerandoItem(null);
    if (!itemOrigen) return;
    if (await accionar(itemOrigen.id, 'CARGAR', { documentos: [archivo] })) {
      toast.success('Anexo generado', 'Quedó en CARGADO, listo para que el asesor lo apruebe');
    } else {
      toast.error('No se pudo adjuntar al checklist', 'El archivo ya está en Documentos Propios — puedes adjuntarlo a mano en el punto.');
    }
  };

  const elegirEmpresa = async (id: string) => {
    const r = await fetch(`/api/negocios/${negocioId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ empresa_id: Number(id) }),
    });
    if (!r.ok) { toast.error('No se pudo guardar la empresa'); return; }
    onEmpresaChange(Number(id));
    toast.success('Empresa asignada');
    cargar();
  };

  // ── «Traer desde Documentos» ───────────────────────────────────────────────────
  const cargarDesdeDocumentos = async (itemId: number, archivos: Array<{ nombre: string; url: string }>) => {
    const ok = await accionar(itemId, 'CARGAR', { documentos: archivos });
    if (ok) toast.success(archivos.length > 1 ? `${archivos.length} archivos cargados` : 'Archivo cargado', 'Quedó «Por aprobar»');
    return ok;
  };
  // Un archivo que no calza con ningún punto (el Anexo 5 de 4022-19-LE26, la ficha técnica) igual tiene
  // que llegar a Postulación: se crea un punto manual con su nombre.
  const crearPuntoDocumento = async (titulo: string): Promise<number | null> => {
    try {
      const r = await fetch(`/api/negocios/${negocioId}/comercial`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'agregar', titulo, bloque: 'ADMINISTRATIVO', tipo: 'documento' }),
      });
      const d = await r.json();
      if (!r.ok || !d.itemId) { toast.error(d.error || 'No se pudo crear el punto'); return null; }
      setItems(d.items || []);
      setResumen(d.resumen || null);
      return Number(d.itemId);
    } catch (e) {
      toast.error('Error de red', String(e));
      return null;
    }
  };

  // ── Render ───────────────────────────────────────────────────────────────────
  if (cargando) {
    return <div className="flex items-center gap-2 text-[13px] text-slate-500 py-10 justify-center">
      <Loader2 size={14} className="animate-spin" /> Cargando información comercial…
    </div>;
  }

  if (error) return <Banner variante="error" accion={{ label: 'Reintentar', onClick: cargar }}>{error}</Banner>;

  // Las migraciones se aplican a mano en phpMyAdmin: decirlo claro vale más que un 500 opaco.
  if (migracionPendiente) {
    return (
      <Banner variante="warning" accion={{ label: 'Reintentar', onClick: cargar }}>
        Falta aplicar la <strong>migración 48</strong> (<code>docs/migration-48-checklist-comercial.sql</code>) en la
        base de datos. Sin las tablas <code>checklist_comercial</code>, el módulo no puede guardar nada.
      </Banner>
    );
  }

  const sinEmpresa = !empresa;
  // Puntos que pueden recibir un archivo traído desde Documentos y lo que ya está cargado en cada uno.
  const puntosAnexo = items.filter(i => i.bloque === 'ADMINISTRATIVO' && i.tipo === 'documento' && !esAlerta(i) && !esLineaTecnica(i));
  const puntoDeUrl = new Map<string, { id: number; titulo: string }>();
  for (const i of items) for (const d of i.documentos) puntoDeUrl.set(d.url, { id: i.id, titulo: i.titulo });
  const sueltos = docsPropios.filter(d => esDocumentoSuelto(d, new Set(puntoDeUrl.keys())));
  // Postulado: solo un admin puede seguir enlazando (mismo bypass que ya tiene todo el checklist, ver congelamiento.ts).
  const traerBloqueado = congelado ? 'Ya se postuló: el checklist quedó congelado. Pídele a un admin que enlace los archivos.' : null;

  return (
    <div className="space-y-5 fade-in">

      {congelado ? (
        <div className="bg-zinc-800 text-white rounded-xl px-4 py-3 flex items-center gap-2.5">
          <ShieldCheck size={16} className="text-zinc-300 flex-shrink-0" />
          <div>
            <p className="text-[12.5px] font-semibold">Congelado — registro histórico, de solo lectura</p>
            <p className="text-xs text-slate-500">
              Se postuló el {fmtFecha(congelado.congeladoAt)}{congelado.congeladoPorNombre ? ` · ${congelado.congeladoPorNombre}` : ''}. Ya no se puede cargar, aprobar ni corregir nada acá.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Antes acá iba un popup modal "Esta licitación está en rojo" que había que reconocer
              antes de trabajar. Se eliminó (19-ago-2026, a pedido del usuario): no aportaba nada
              que no dijeran ya los avisos de causales de bloqueo que se listan más abajo en la
              propia sección, y obligaba a un clic extra en cada entrada al auditor. */}
          {foroSnapshot && <BannerCambioForo negocioId={negocioId} snapshot={foroSnapshot} />}
        </>
      )}

      {vista !== 'oferta' && (<>
      {/* ── Cabecera + avance ────────────────────────────────────────────────── */}
      <div className="@container">
      <div className="grid gap-3 @3xl:grid-cols-[1.6fr_1fr]">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta p-5 @3xl:row-span-2">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
              <ShieldCheck size={18} className="text-slate-500" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[17px] font-semibold tracking-tight text-zinc-900 leading-tight">Checklist</h2>
                <span className={`text-xs font-semibold ${SEMAFORO_BADGE[semaforo].text}`}>
                  {SEMAFORO_BADGE[semaforo].label}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                El asistente carga · el asesor aprueba
              </p>
            </div>
          </div>
          <button
            onClick={resincronizar}
            disabled={resincronizando}
            title="Trae al checklist los puntos nuevos del informe de viabilidad, sin tocar lo ya aprobado"
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-lg border border-zinc-200 transition-colors disabled:opacity-50"
          >
            {resincronizando ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            Resincronizar
          </button>
        </div>

        {causalesBloqueo.length > 0 && (
          <div className={`rounded-lg px-3 py-2 space-y-1 border ${semaforo === 'ROJO' ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'}`}>
            {causalesBloqueo.map(c => (
              <p key={c.codigo} className={`text-xs leading-snug ${semaforo === 'ROJO' ? 'text-rose-700' : 'text-amber-800'}`}>
                <span className="font-semibold">{c.descripcion}.</span> {c.rutaDesbloqueo}
              </p>
            ))}
          </div>
        )}
        {vista === 'checklist' && (
          <p className="mt-3 text-xs text-slate-500">
            Aquí se cuentan el bloque Comercial y las Alertas de cumplimiento.{tieneModulo(usuario ?? null, 'anexos') && <> Los anexos administrativos se generan y se aprueban en la pestaña <b className="font-medium text-slate-700">Pre-postulación</b>, sección «Anexos a generar».</>}
          </p>
        )}
      </div>
      {resumen && resumen.total > 0 && (<>
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta p-5">
          <p className="text-xs text-slate-600 flex items-center gap-2"><span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500"><ShieldCheck size={15} /></span>Puntos aprobados</p>
          <p className="mt-3 text-[28px] leading-none font-semibold tracking-tight tabular-nums text-zinc-900">{resumen.aprobados}<span className="text-base font-normal text-slate-500"> de {resumen.total}</span></p>
          <div className="mt-3 h-1.5 rounded-full bg-zinc-100 dark:bg-slate-800 overflow-hidden">
            <div className={`h-full rounded-full transition-all duration-500 ${resumen.listoParaPostular ? 'bg-emerald-600' : 'bg-teal-600'}`} style={{ width: `${resumen.avance}%` }} />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta p-5">
          <p className="text-xs text-slate-600">Admisibilidad</p>
          <p className={`mt-2 text-[15px] font-semibold ${resumen.listoParaPostular ? 'text-emerald-700' : 'text-zinc-900'}`}>
            {resumen.listoParaPostular
              ? 'Listo para postular'
              : <>Faltan <span className="text-rose-600 tabular-nums">{resumen.bloqueantesPendientes}</span> punto{resumen.bloqueantesPendientes === 1 ? '' : 's'}</>}
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-xs">
            {resumen.porAprobar > 0 && <span className="text-teal-700 font-semibold">{resumen.porAprobar} por aprobar</span>}
            {resumen.observados > 0 && <span className="text-orange-600 font-semibold">{resumen.observados} observado{resumen.observados === 1 ? '' : 's'}</span>}
            {resumen.pendientes > 0 && <span className="text-slate-500">{resumen.pendientes} sin cargar</span>}
          </div>
        </div>
      </>)}
      </div>
      </div>
      </>)}

      {sinViabilidad && (
        <Banner variante="warning">
          Esta licitación aún no tiene informe de viabilidad, así que el checklist no se puede armar solo.
          Corre el análisis de viabilidad y vuelve, o agrega los puntos a mano.
        </Banner>
      )}

      {modalidad?.dudosa && !sinViabilidad && (
        <Banner variante="warning">
          La modalidad no quedó confirmada en el informe{modalidad.tipo ? ` (dice «${modalidad.tipo === 'suma_alzada' ? 'suma alzada' : modalidad.tipo === 'por_linea' ? 'por línea' : modalidad.tipo}»)` : ''}. Antes de cargar precios,
          confirma en las bases si se oferta un total único (suma alzada) o línea por línea — el bloque comercial
          se armó con lo que dice el informe.
        </Banner>
      )}

      {/* ── Empresa con la que se postula ────────────────────────────────────── */}
      {(vista === 'todo' || vista === 'anexos') && (
        <BloqueEmpresa
          empresa={empresa}
          empresas={empresas}
          onElegir={elegirEmpresa}
          toast={toast}
          bloqueado={!!congelado}
        />
      )}

      {/* El plazo comprometido es tipo 'dato' pero NO es una alerta: es lo que se oferta junto
          con el precio, y el asistente lo llena en el mismo momento. Vivía abajo, entre las
          alertas, separado del precio que lo acompaña (pedido 24-ago-2026). */}
      {/* ── Los tres bloques ─────────────────────────────────────────────────── */}
      {/* tipo 'dato' (alertas de cumplimiento sin documento propio: cotizar 100%, suscripción de
          contrato, bloqueantes sueltos, plazo comprometido…) se saca de acá y se agrupa aparte,
          debajo de todo — ver la sección "Alertas de cumplimiento". Antes vivían mezcladas con
          los anexos reales a subir, en la misma lista, y no había forma de distinguir "esto hay
          que adjuntarlo" de "esto solo hay que tenerlo presente" (pedido 24-ago-2026). */}
      {BLOQUES.filter(b => vista === 'todo' || (vista === 'anexos' || vista === 'oferta' ? b.key === 'ADMINISTRATIVO' : b.key !== 'ADMINISTRATIVO')).map(b => {
        const delBloque = items.filter(i => i.bloque === b.key && !esAlerta(i) && !esLineaTecnica(i));
        if (delBloque.length === 0) return null;
        const Icono = b.icon;
        const bloqueadoPorEmpresa = b.key === 'ADMINISTRATIVO' && sinEmpresa;
        // Comercial: las líneas que decidimos no ofertar no estorban la lista; quedan plegadas al final (ahí mismo se pueden «Incluir»).
        const fueraDeOferta = b.key === 'COMERCIAL' ? delBloque.filter(i => i.tipo === 'precio' && i.ofertamos === false) : [];
        const enLista = fueraDeOferta.length ? delBloque.filter(i => !fueraDeOferta.includes(i)) : delBloque;
        const filaDe = (item: Item) => (
          <FilaItem
            key={item.id}
            tarjeta={b.key !== 'COMERCIAL'}
            item={item}
            licitacionCodigo={licitacionCodigo}
            puedeAprobar={puedeAprobar}
            bloqueado={bloqueadoPorEmpresa}
            ocupado={ocupado === item.id}
            onAccion={accionar}
            onVer={setVisorDoc}
            onGenerar={puedeAnexos ? setGenerandoItem : undefined}
            onTraer={vista === 'oferta' && item.tipo === 'documento' ? () => setModoTraer({ tipo: 'punto', punto: item }) : undefined}
            traerBloqueado={traerBloqueado}
            toast={toast}
          />
        );

        // Sin restricción por etapa (1-oct-2026): los bloques Administrativo y Técnico se trabajan siempre.
        return (
          <div key={b.key} className="bg-white rounded-xl border border-zinc-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-100 flex items-center gap-2">
              <Icono size={14} className="text-slate-500" />
              <h3 className="text-[13px] font-semibold text-zinc-800">{b.label}</h3>
              <span className="text-xs text-slate-500">{b.hint}</span>
              <span className="ml-auto text-xs font-semibold text-slate-500">
                {enLista.filter(i => i.estado === 'APROBADO').length}/{enLista.length}
              </span>
            </div>

            {bloqueadoPorEmpresa && (
              <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-100 text-xs text-amber-800 flex items-center gap-1.5">
                <AlertTriangle size={13} /> Elige primero la empresa: sin eso no se pueden llenar los anexos.
              </div>
            )}

            {/* Generar el anexo ECONÓMICO / TÉCNICO desde el bloque, no desde una fila: es UN
                documento que consume TODAS las líneas del bloque (12 líneas de precio = un solo
                anexo económico). El backend ya decidió si se puede y con qué documento de la
                LICITACIÓN — nunca una plantilla nuestra. Ver app/lib/auditor-generacion.ts.
                28-oct-2026 (dueño): el anexo ECONÓMICO ya no se genera desde el bloque Comercial; se hace en
                Pre-postulación › Anexos a generar. Aquí queda solo el técnico. */}
            {puedeAnexos && b.key === 'TECNICO' && generacion?.[b.key] && (
              <GenerarAnexoDeBloque
                decision={generacion[b.key]!}
                etiqueta="técnico"
                onGenerar={doc => setAnexoDocSeleccionado({ id: doc.id, nombre: doc.nombre, url: doc.url || '' })}
              />
            )}

            {b.key === 'COMERCIAL' && <MotorComercialCard negocioId={negocioId} licitacionCodigo={licitacionCodigo} />}

            {/* Anexos hechos fuera de la app (firma a puño y letra) que se subieron a Documentos y no
                quedaron en ninguna casilla: sin esto Postulación sale vacía (4022-19-LE26). */}
            {vista === 'oferta' && b.key === 'ADMINISTRATIVO' && sueltos.length > 0 && (
              <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/40 border-b border-linea flex items-center gap-3 flex-wrap">
                <p className="text-xs text-slate-700 flex-1 min-w-[14rem]">
                  <span className="font-semibold tabular-nums">{sueltos.length}</span> archivo{sueltos.length === 1 ? '' : 's'} en Documentos no {sueltos.length === 1 ? 'está' : 'están'} en ninguna casilla
                  {' '}({sueltos.slice(0, 3).map(d => d.documento_nombre).join(', ')}{sueltos.length > 3 ? '…' : ''}).
                  {traerBloqueado && <> {traerBloqueado}</>}
                </p>
                {!traerBloqueado && (
                  <button type="button" onClick={() => setModoTraer({ tipo: 'repartir' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-teal-700 text-white hover:bg-teal-800">
                    Repartir en las casillas
                  </button>
                )}
              </div>
            )}

            <div className={b.key === 'COMERCIAL' ? '' : '@container'}>
            <div className={b.key === 'COMERCIAL' ? 'divide-y divide-zinc-100' : 'grid gap-3 p-4 @3xl:grid-cols-2'}>
              {enLista.map(filaDe)}
            </div>
            {fueraDeOferta.length > 0 && (
              <details className="border-t border-zinc-100 group">
                <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-slate-600 hover:text-zinc-900 list-none flex items-center gap-2">
                  <span className="text-slate-400 group-open:rotate-90 transition-transform">▸</span>
                  {fueraDeOferta.length} línea{fueraDeOferta.length === 1 ? '' : 's'} fuera de la oferta
                  <span className="font-normal text-slate-500">— no se ofertan; ábrelas si quieres incluir alguna</span>
                </summary>
                <div className="divide-y divide-zinc-100 border-t border-zinc-100">
                  {fueraDeOferta.map(filaDe)}
                </div>
              </details>
            )}
            </div>

            {/* Total de la oferta, solo en el bloque comercial por línea */}
            {b.key === 'COMERCIAL' && modalidad?.porLinea && (
              <div className="px-4 py-3 bg-zinc-50 border-t border-zinc-100 flex items-center justify-between">
                <span className="text-[12px] font-semibold text-zinc-500">
                  Total ofertado ({delBloque.filter(i => i.tipo === 'precio' && i.ofertamos !== false).length} línea(s))
                </span>
                <span className="text-[15px] font-semibold text-emerald-700">
                  {fmtCLP(delBloque
                    .filter(i => i.tipo === 'precio' && i.ofertamos !== false)
                    .reduce((s, i) => s + (i.valor_numero || 0), 0))}
                </span>
              </div>
            )}
          </div>
        );
      })}

      {/* ── Alertas de cumplimiento: condiciones sin documento propio ───────────
          Todo lo tipo 'dato' de cualquier bloque (cotizar 100%, contrato, plazo comprometido,
          bloqueantes sueltos) va acá, debajo de lo económico. No se borran ni se ocultan: el
          asistente marca que las LEYÓ y ahí termina el trámite.
          POR QUÉ NO PASAN POR EL ASESOR (feedback del usuario, 26-ago-2026): no hay nada que
          auditar en "no despachar con cobro adicional" o "cotizar el 100%" — no es un entregable,
          es algo que hay que tener presente. Hacerlas pasar por la doble firma llenaba la cola del
          asesor con 14 filas por licitación que solo podía aprobar a ciegas. El check deja la
          firma de quién y cuándo, que es para lo que sirve: que nadie pueda decir "no lo vi". */}
      {(() => {
        // Mismo criterio de "¿ya toca mostrar esto?" que cada bloque de origen: una alerta que
        // nació del informe administrativo no debe aparecer antes de que la licitación entre a
        // Anexos, aunque ya esté generada.
        const bloqueVisible = (_bq: Item['bloque']) => true;   // sin restricción por etapa
        const alertas = items.filter(i => esAlerta(i) && bloqueVisible(i.bloque));
        if (alertas.length === 0 || vista === 'anexos' || vista === 'oferta') return null;
        return (
          <div className="bg-white rounded-xl border border-zinc-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-100 flex items-center gap-2">
              <AlertTriangle size={14} className="text-slate-500" />
              <h3 className="text-[13px] font-semibold text-zinc-800">Alertas de cumplimiento</h3>
              <span className="text-xs text-slate-500">Condiciones a tener en cuenta — el asistente confirma que las leyó</span>
              <span className="ml-auto text-xs font-semibold text-slate-500">
                {alertas.filter(i => i.estado === 'APROBADO').length}/{alertas.length} vistas
              </span>
            </div>
            <div className="divide-y divide-zinc-100">
              {alertas.map(item => (
                <FilaItem
                  key={item.id}
                  item={item}
                  licitacionCodigo={licitacionCodigo}
                  puedeAprobar={puedeAprobar}
                  bloqueado={congelado != null}
                  ocupado={ocupado === item.id}
                  modoAcuse
                  onAccion={accionar}
                  onVer={setVisorDoc}
                  toast={toast}
                />
              ))}
            </div>
          </div>
        );
      })()}

      {items.length === 0 && !sinViabilidad && (
        <div className="bg-white rounded-xl border border-zinc-200 p-10 text-center">
          <ClipboardCheck size={26} className="text-zinc-300 mx-auto mb-3" />
          <p className="text-[13px] font-semibold text-zinc-700 mb-1">Sin puntos todavía</p>
          <p className="text-[12px] text-slate-500 mb-4 max-w-sm mx-auto">
            El checklist se arma desde el informe de viabilidad. Si el informe existe, resincroniza.
          </p>
          <button onClick={resincronizar} className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white text-[12px] font-semibold rounded-lg">
            Armar checklist
          </button>
        </div>
      )}

      <DocumentViewerModal doc={visorDoc} onClose={() => setVisorDoc(null)} />

      <TraerDocumentosModal
        modo={modoTraer}
        docs={docsPropios}
        sueltos={sueltos}
        puntos={puntosAnexo}
        puntoDeUrl={puntoDeUrl}
        onCargar={cargarDesdeDocumentos}
        onCrearPunto={crearPuntoDocumento}
        onClose={() => setModoTraer(null)}
      />

      {/* Flujo "Generar" — paso 1: elegir a cuál Word real de la licitación corresponde este
          anexo. Se oculta en cuanto se elige uno (paso 2, el modal de relleno, toma el relevo). */}
      <SelectorDocumentoAnexo
        codigo={generandoItem && !anexoDocSeleccionado && !excelDocSeleccionado ? licitacionCodigo : null}
        tituloItem={generandoItem && !anexoDocSeleccionado && !excelDocSeleccionado ? generandoItem.titulo : null}
        onSeleccionar={doc => (/\.xlsx$/i.test(doc.nombre) ? setExcelDocSeleccionado(doc) : setAnexoDocSeleccionado(doc))}
        onClose={() => setGenerandoItem(null)}
      />

      {/* Flujo "Generar" — paso 2 si el anexo es un formulario en Excel (ver handleExcelGenerado). */}
      <AnexoFormularioExcelModal
        doc={excelDocSeleccionado}
        codigo={licitacionCodigo}
        onClose={() => { setExcelDocSeleccionado(null); setGenerandoItem(null); }}
        onGenerado={handleExcelGenerado}
      />

      {/* Flujo "Generar" — paso 2 si es Word: mismo modal que usa Documentos, pero al terminar el archivo
          se adjunta directo al punto del checklist en vez de solo refrescar una lista. */}
      <AnexoRellenoModal
        doc={anexoDocSeleccionado}
        codigo={licitacionCodigo}
        empresaId={empresaId}
        onClose={() => { setAnexoDocSeleccionado(null); setGenerandoItem(null); }}
        onGenerado={handleAnexoGenerado}
      />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════════
// Bloque de empresa: sin esto no se pueden llenar los anexos, así que va arriba y bloquea.
function BloqueEmpresa({ empresa, empresas, onElegir, toast, bloqueado }: {
  empresa: Empresa | null;
  empresas: Array<{ id: number; razon_social: string }>;
  onElegir: (id: string) => void;
  toast: ReturnType<typeof useToast>;
  bloqueado?: boolean;
}) {
  const [cambiando, setCambiando] = useState(false);
  const [verDatos, setVerDatos] = useState(false);

  const copiar = (valor: string | null, etiqueta: string) => {
    if (!valor) return;
    navigator.clipboard.writeText(valor).then(
      () => toast.success(`${etiqueta} copiado`),
      () => toast.error('No se pudo copiar'),
    );
  };

  const elegirYCerrar = (id: string) => {
    onElegir(id);
    setCambiando(false);
  };

  if (!empresa || cambiando) {
    return (
      <div className="bg-amber-50 rounded-xl border border-amber-200 p-4">
        <div className="flex items-center gap-2 mb-2">
          <Building2 size={15} className="text-amber-600" />
          <h3 className="text-[13px] font-semibold text-amber-900">¿Con qué empresa se postula?</h3>
        </div>
        <p className="text-[12px] text-amber-800 mb-3">
          Los anexos administrativos se llenan con los datos de la empresa. Elige antes de empezar.
        </p>
        <div className="flex items-center gap-2">
          <div className="flex-1">
            <Select
              value={empresa ? String(empresa.id) : ''}
              onChange={elegirYCerrar}
              placeholder="Elegir empresa…"
              options={empresas.map(e => ({ value: String(e.id), label: e.razon_social }))}
            />
          </div>
          {empresa && (
            <button
              onClick={() => setCambiando(false)}
              className="text-[12px] font-semibold text-amber-800 hover:text-amber-900 px-2 py-2"
            >
              Cancelar
            </button>
          )}
        </div>
      </div>
    );
  }

  const campos: Array<[string, string | null]> = [
    ['Razón social', empresa.razon_social],
    ['RUT', empresa.rut],
    ['Dirección', empresa.direccion],
    ['Giro', empresa.giro],
    ['Representante', empresa.representante_nombre],
    ['RUT representante', empresa.representante_rut],
    ['Cargo', empresa.representante_cargo],
    ['Email', empresa.email1],
    ['Teléfono', empresa.telefono1],
    ['Banco', [empresa.banco_nombre, empresa.banco_tipo_cuenta, empresa.banco_numero].filter(Boolean).join(' · ') || null],
  ];

  return (
    <div className="bg-white rounded-xl border border-zinc-200 px-4 py-3">
      <div className="flex items-center gap-2 flex-wrap">
        <Building2 size={15} className="text-slate-500" />
        <h3 className="text-[13px] font-semibold text-zinc-800">Se postula con {empresa.razon_social}</h3>
        <button onClick={() => setVerDatos(true)} className="text-xs font-semibold text-teal-600 hover:text-teal-700">Ver datos</button>
        {!bloqueado && (
          <button onClick={() => setCambiando(true)} className="ml-auto text-xs font-semibold text-zinc-500 hover:text-zinc-800">Cambiar empresa</button>
        )}
      </div>
      <Modal open={verDatos} onClose={() => setVerDatos(false)} title={empresa.razon_social} size="md"
        footer={<button onClick={() => setVerDatos(false)} className="px-4 py-2 text-[13px] font-semibold text-zinc-600 hover:text-zinc-900">Cerrar</button>}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {campos.filter(([, v]) => v).map(([label, valor]) => (
            <button key={label} onClick={() => copiar(valor, label)} className="group flex items-center gap-2 text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-50 transition-colors" title={`Copiar ${label.toLowerCase()}`}>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-slate-500 font-semibold">{label}</p>
                <p className="text-[12px] text-zinc-700 font-medium break-words">{valor}</p>
              </div>
              <Copy size={12} className="text-zinc-300 group-hover:text-zinc-500 flex-shrink-0" />
            </button>
          ))}
        </div>
      </Modal>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════════
// Una fila del checklist: el punto, su evidencia, y las acciones según quién mira.
/**
 * Botón para generar el anexo ECONÓMICO / TÉCNICO del bloque completo.
 *
 * Va en la cabecera del bloque y no en cada fila porque el anexo es UNO solo que consume todas las
 * líneas (12 líneas de precio = un anexo económico). Cuando todavía no se puede, en vez de un botón
 * deshabilitado y mudo se muestra EXACTAMENTE qué falta — es lo que diferencia a un auditor de una
 * lista de tareas. Ver app/lib/auditor-generacion.ts.
 */
function GenerarAnexoDeBloque({ decision, etiqueta, onGenerar }: {
  decision: DecisionGeneracion;
  etiqueta: string;
  onGenerar: (doc: DocumentoCandidato) => void;
}) {
  if (!decision.puede) {
    return (
      <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-100 text-xs text-zinc-600 flex items-start gap-1.5">
        <AlertTriangle size={13} className="text-slate-500 mt-px flex-shrink-0" />
        <span><b className="text-zinc-700">Anexo {etiqueta}:</b> {decision.motivo}</span>
      </div>
    );
  }
  const docs = [decision.documentoSugerido!, ...decision.alternativas];
  // Etiquetas por lo que DISTINGUE a cada documento. Antes se cortaba el nombre a 40 caracteres y
  // en una licitación con 7 "FORMULARIO_N3_ESPECIFICACIONES_TÉCNICAS_<producto>" —cuyo prefijo
  // común mide justo 40— los 7 botones salían idénticos. Ver etiquetasDistinguibles().
  const etiquetas = etiquetasDistinguibles(docs.map(d => d.nombre));
  return (
    <div className="px-4 py-2.5 bg-teal-50 border-b border-teal-100">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-teal-900"><b>Anexo {etiqueta} listo para generar.</b> {decision.motivo}</span>
      </div>
      <div className="flex items-center gap-2 flex-wrap mt-2">
        {docs.map((d, i) => (
          <button key={d.id} onClick={() => onGenerar(d)}
            title={d.nombre}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold rounded-lg transition-colors">
            <Sparkles size={12} /> {docs.length > 1 ? etiquetas[i] : `Generar anexo ${etiqueta}`}
          </button>
        ))}
      </div>
      {/* El documento es SIEMPRE el que publicó el organismo; el motor escribe dentro de ese
          archivo y verifica que no cambió su estructura antes de subirlo. */}
      <p className="text-xs text-teal-700/80 mt-1.5">Se rellena el documento original de la licitación, no una plantilla.</p>
    </div>
  );
}

const MSG_CONGELADO = 'Este negocio ya se postuló: el checklist quedó congelado y ya no se puede marcar como visto.';

function FilaItem({ tarjeta = false, item, licitacionCodigo, puedeAprobar, bloqueado, ocupado, modoAcuse = false, onAccion, onVer, onGenerar, onTraer, traerBloqueado, toast }: {
  tarjeta?: boolean;
  item: Item;
  licitacionCodigo: string;
  puedeAprobar: boolean;
  bloqueado: boolean;
  ocupado: boolean;
  /** Alerta de cumplimiento: no es un documento que alguien entregue ni algo que el asesor pueda
   *  auditar, es una condición de las bases que hay que tener presente. El asistente marca que la
   *  LEYÓ y ahí termina — no entra en la cola del asesor. Ver la acción ACUSAR en el route. */
  modoAcuse?: boolean;
  onAccion: (itemId: number, accion: string, extra?: Record<string, unknown>) => Promise<boolean>;
  onVer: (doc: VisorDoc) => void;
  onGenerar?: (item: Item) => void;
  /** «Traer desde Documentos»: enlaza un archivo que ya está en Documentos (anexo hecho fuera de la app). */
  onTraer?: () => void;
  /** Motivo por el que no se puede traer (negocio postulado), o null. */
  traerBloqueado?: string | null;
  toast: ReturnType<typeof useToast>;
}) {
  const confirmar = useConfirm();
  // Postulado = checklist congelado. Antes el botón quedaba gris sin explicar nada (26-oct-2026): ahora dice por qué.
  const avisoCongelado = () => toast.info('Este negocio ya se postuló', 'El checklist quedó congelado como registro de lo que se presentó: ya no se puede marcar como visto. Las alertas se marcan antes de postular.');
  const [editando, setEditando] = useState(false);
  const [valorTexto, setValorTexto] = useState(item.valor_texto || '');
  const [valorNumero, setValorNumero] = useState(item.valor_numero != null ? String(item.valor_numero) : '');
  const [observando, setObservando] = useState(false);
  const [observacion, setObservacion] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const [eliminando, setEliminando] = useState<number | null>(null);   // documentoId en curso
  const fileRef = useRef<HTMLInputElement>(null);
  const cargadoAtRef = useRef(item.cargado_at);

  // El flujo "Generar" adjunta el archivo desde AFUERA de esta fila (el modal vive en el
  // componente padre, para poder repartir varios archivos entre varios ítems) — sin esto, tras
  // generar el panel de edición se quedaba abierto con el textarea vacío y el documento nuevo
  // no se veía (la lista de adjuntos solo se muestra con editando=false). cargado_at cambia en
  // CUALQUIER CARGAR exitoso (manual o generado), así que cerrar acá cubre los dos caminos.
  useEffect(() => {
    if (item.cargado_at !== cargadoAtRef.current) {
      cargadoAtRef.current = item.cargado_at;
      setEditando(false);
    }
  }, [item.cargado_at]);

  const crit = CRIT_STYLE[item.criticidad] || CRIT_STYLE.INFORMATIVO;
  const avisoPlazo = (() => {
    if (item.clave_origen !== CLAVE_ITEM_PLAZO || !item.valor_texto) return null;
    const v = validarPlazoOfertado(item.valor_texto, rangoPlazoDeDescripcion(item.descripcion));
    return v.nivel === 'ok' ? null : v;
  })();
  const est = ESTADO_STYLE[item.estado];
  const noOfertada = item.tipo === 'precio' && item.ofertamos === false;

  const guardar = async () => {
    const extra: Record<string, unknown> = {};
    if (item.tipo === 'precio') {
      const n = Number(String(valorNumero).replace(/[^\d.-]/g, ''));
      if (!Number.isFinite(n) || n <= 0) { toast.error('Escribe un precio válido'); return; }
      extra.valorNumero = n;
      extra.ofertamos = true;
    } else {
      // 'dato' es una alerta de cumplimiento, no un documento: basta con que el asistente la haya
      // visto y la mande a visar — no todas tienen un valor propio que anotar (ej. "Cotizar el
      // 100% de los ítems" no tiene "dato" que escribir, solo hay que tenerlo presente).
      if (item.tipo === 'documento' && !valorTexto.trim() && item.documentos.length === 0) { toast.error('Escribe el dato o adjunta el documento'); return; }
      // El plazo NO puede pasarse del máximo que declaran las bases: fuera de rango la oferta se
      // cae entera, y hasta ahora se guardaba y se aprobaba sin que nadie lo cruzara.
      if (item.clave_origen === CLAVE_ITEM_PLAZO) {
        const v = validarPlazoOfertado(valorTexto, rangoPlazoDeDescripcion(item.descripcion));
        if (v.nivel === 'error') { toast.error(v.mensaje || 'El plazo está fuera del rango admisible'); return; }
        if (v.nivel === 'aviso' && v.mensaje) toast.warning(v.mensaje);
      }
      extra.valorTexto = valorTexto.trim() || null;
    }
    if (await onAccion(item.id, 'CARGAR', extra)) setEditando(false);
  };

  // Suben TODOS los archivos elegidos en una sola llamada; se AGREGAN a los que ya tenía el
  // punto (nunca se reemplazan) — un punto puede necesitar más de una evidencia.
  const subirArchivo = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setSubiendo(true);
    try {
      const fd = new FormData();
      fd.append('licitacionCodigo', licitacionCodigo);
      for (const f of Array.from(files)) fd.append('files', f);
      const r = await fetch('/api/documentos/subir', { method: 'POST', body: fd });
      const d = await r.json();
      if (!r.ok || !d.documentos?.length) { toast.error(d.error || 'No se pudo subir el archivo'); return; }
      await onAccion(item.id, 'CARGAR', {
        documentos: (d.documentos as Array<{ url: string; nombre: string }>).map(doc => ({ url: doc.url, nombre: doc.nombre })),
        valorTexto: valorTexto.trim() || null,
      });
      setEditando(false);
    } finally {
      setSubiendo(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  // Corrige un error de carga: cualquiera que pueda cargar puede borrar un documento subido de
  // más. Con confirmación porque no hay deshacer.
  const eliminarDocumento = async (doc: Documento) => {
    const ok = await confirmar({
      titulo: '¿Eliminar este documento?',
      mensaje: doc.nombre,
      confirmarLabel: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    setEliminando(doc.id);
    try {
      await onAccion(item.id, 'ELIMINAR_DOCUMENTO', { documentoId: doc.id });
    } finally {
      setEliminando(null);
    }
  };

  // Válvula manual del asesor (08-sep-2026, pedido del usuario): el dedupe automático fusiona la
  // gran mayoría, pero no todas las bases redactan sus Formatos de un modo que el detector
  // reconozca — esto es lo que queda para el duplicado que se le escapó. Irreversible, por eso el
  // aviso cambia si el punto ya tiene evidencia cargada: no es lo mismo borrar una fila vacía que
  // una con un documento aprobado adentro.
  const [eliminandoItem, setEliminandoItem] = useState(false);
  const eliminarItem = async () => {
    const tieneEvidencia = item.documentos.length > 0 || item.estado === 'APROBADO' || item.estado === 'CARGADO';
    const ok = await confirmar({
      titulo: '¿Eliminar este punto del checklist?',
      mensaje: tieneEvidencia
        ? `"${item.titulo}" tiene evidencia cargada que se perderá. Úsalo solo si es un duplicado de otro punto.`
        : `"${item.titulo}" — no se puede deshacer.`,
      confirmarLabel: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    setEliminandoItem(true);
    try {
      await onAccion(item.id, 'ELIMINAR_ITEM');
    } finally {
      setEliminandoItem(false);
    }
  };

  const observar = async () => {
    if (!observacion.trim()) { toast.error('Escribe qué hay que corregir'); return; }
    if (await onAccion(item.id, 'OBSERVAR', { observacion: observacion.trim() })) {
      setObservando(false); setObservacion('');
    }
  };

  const botonesAnexo = ((item.generable && item.tipo === 'documento' && onGenerar) || onTraer) && !editando && (
            <div className={tarjeta ? 'mt-3 pt-3 border-t border-linea flex items-center gap-2 flex-wrap' : 'mt-2 flex items-center gap-2 flex-wrap'}>
              {item.generable && item.tipo === 'documento' && onGenerar && (<>
              <button type="button" disabled={bloqueado}
                onClick={async () => {
                  // Un anexo ya aprobado se puede generar de nuevo (p. ej. para probar o corregir), pero vuelve a «Por aprobar».
                  if (item.estado === 'APROBADO' && !(await confirmar({ titulo: '¿Generar este anexo de nuevo?', mensaje: `«${item.titulo}» ya está aprobado. Si lo generas otra vez, el archivo nuevo se suma y el punto vuelve a «Por aprobar».`, confirmarLabel: 'Sí, generar' }))) return;
                  onGenerar(item);
                }}
                title={bloqueado ? 'Elige primero la empresa con la que se postula (en Documentos)' : 'Rellena el anexo con los datos de la empresa y la firma; queda cargado aquí'}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${tarjeta ? 'flex-1 min-w-[9rem] justify-center' : ''} ${item.estado === 'APROBADO' ? 'border border-teal-200 text-teal-600 hover:bg-teal-50' : 'bg-teal-600 text-white hover:bg-teal-700'}`}>
                <ClipboardCheck size={13} /> {item.documentos.length > 0 ? 'Volver a generar' : 'Generar anexo'}
              </button>
              {bloqueado && <span className="text-xs text-amber-700">Elige primero la empresa (en Documentos).</span>}
              </>)}
              {/* No depende de la empresa: el archivo ya está hecho y firmado, solo falta enlazarlo. */}
              {onTraer && (
                <button type="button"
                  onClick={() => traerBloqueado ? toast.info('Este negocio ya se postuló', traerBloqueado) : onTraer()}
                  title={traerBloqueado || 'Enlaza un archivo que ya subiste en Documentos (por ejemplo, un anexo firmado a mano)'}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-teal-700 hover:bg-slate-50 ${tarjeta ? 'flex-1 min-w-[9rem] justify-center' : ''} ${traerBloqueado ? 'opacity-50' : ''}`}>
                  <FileText size={13} /> Traer desde Documentos
                </button>
              )}
            </div>
          );

  return (
    <div className={`${tarjeta ? 'rounded-xl border border-linea bg-white dark:bg-slate-900 shadow-tarjeta p-4 flex flex-col' : 'px-4 py-3'} ${noOfertada ? 'opacity-50' : ''} ${!tarjeta && item.estado === 'OBSERVADO' ? 'bg-orange-50/40' : ''}`}>
      <div className="flex items-start gap-3 flex-1">

        {/* Estado */}
        <div className="pt-0.5">
          {item.estado === 'APROBADO'
            ? <div className="w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center"><Check size={12} className="text-white" /></div>
            : item.estado === 'OBSERVADO'
              ? <div className="w-5 h-5 rounded-full bg-orange-500 flex items-center justify-center"><X size={12} className="text-white" /></div>
              : <div className={`w-5 h-5 rounded-full border-2 ${item.estado === 'CARGADO' ? 'border-teal-400 bg-teal-50' : 'border-zinc-200'}`} />}
        </div>

        {/* Contenido */}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2 flex-wrap">
            <p className={`text-[13px] font-semibold text-zinc-800 leading-snug ${tarjeta ? 'line-clamp-2' : ''}`} title={tarjeta ? item.titulo : undefined}>{item.titulo}</p>
            {/* Mismo chip que la fila técnica (FilaLineaTecnica): una línea que se decidió no
                ofertar se lee igual en los dos bloques. Solo atenuarla no alcanzaba — se veía como
                una fila más, apagada, sin decir por qué. */}
            {noOfertada && (
              <span className="text-xs font-semibold text-slate-500">
                {/* El "precio total" de una licitación que hoy se cotiza por línea no está "fuera
                    de la oferta": quedó reemplazado por las filas por línea (ver
                    planDeFilasPrecio). Decirlo con las palabras correctas evita que alguien lo
                    vuelva a incluir y duplique el total otra vez. */}
                {item.clave_origen === 'precio:total' ? 'Reemplazado por las líneas' : 'Fuera de la oferta'}
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center gap-x-3 gap-y-0.5 flex-wrap text-xs font-semibold">
            <span className={crit.text}>{crit.label}</span>
            {item.ponderacion != null && item.ponderacion > 0 && <span className="text-teal-700 tabular-nums">{item.ponderacion}% del puntaje</span>}
            <span className={`inline-flex items-center gap-1.5 ${est.text}`}><span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />{est.label}</span>
          </div>

          {item.descripcion && <p className={`text-xs text-zinc-500 leading-snug mt-0.5 ${tarjeta ? 'line-clamp-3' : ''}`} title={tarjeta ? item.descripcion : undefined}>{item.descripcion}</p>}
          {item.fuente_cita && <p className="text-xs text-slate-500 truncate mt-0.5" title={item.fuente_cita}>Fuente: {item.fuente_cita}</p>}

          {/* Evidencia cargada */}
          {(item.valor_numero != null || item.valor_texto) && !editando && (
            <div className="mt-1.5 flex items-center gap-2 flex-wrap">
              {item.valor_numero != null && (
                <span className="text-[13px] font-semibold text-emerald-700">{fmtCLP(item.valor_numero)}</span>
              )}
              {item.valor_texto && <span className="text-[12px] text-zinc-700">{item.valor_texto}</span>}
            </div>
          )}

          {/* Plazo fuera de rango YA guardado (o aprobado antes de que existiera este cruce):
              se marca en rojo en la fila, no solo al escribirlo. */}
          {avisoPlazo && (
            <p className={`mt-1.5 text-xs font-semibold flex items-start gap-1 ${avisoPlazo.nivel === 'error' ? 'text-rose-600' : 'text-amber-600'}`}>
              <AlertTriangle size={12} className="flex-shrink-0 mt-px" /> {avisoPlazo.mensaje}
            </p>
          )}

          {/* Documentos adjuntos — puede haber varios; cada uno con Ver (visor inline) y Descargar */}
          {item.documentos.length > 0 && !editando && (
            <div className="mt-1.5 space-y-1">
              {item.documentos.map(doc => (
                <div key={doc.id} className="flex items-center gap-1 max-w-full">
                  <FileText size={11} className="text-slate-500 flex-shrink-0" />
                  <span className="text-xs text-zinc-700 truncate" title={doc.nombre}>{doc.nombre}</span>
                  <button
                    onClick={() => onVer({ nombre: doc.nombre, url: doc.url })}
                    title="Ver documento"
                    className="p-0.5 text-slate-500 hover:text-teal-600 hover:bg-teal-50 rounded transition-colors flex-shrink-0"
                  >
                    <Eye size={12} />
                  </button>
                  <a
                    href={urlDescarga(doc.url)} download={doc.nombre}
                    title="Descargar"
                    className="p-0.5 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 rounded transition-colors flex-shrink-0"
                  >
                    <Download size={12} />
                  </a>
                  {!bloqueado && (
                    <button
                      onClick={() => eliminarDocumento(doc)}
                      disabled={eliminando === doc.id}
                      title="Eliminar (subido por error)"
                      className="p-0.5 text-zinc-300 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors flex-shrink-0 disabled:opacity-50"
                    >
                      {eliminando === doc.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* «Generar anexo» A LA VISTA (antes solo aparecía dentro del modo edición): abre el mismo modal de Documentos, lo rellena con los datos de la
              empresa y la firma, y el archivo queda cargado aquí mismo. */}
          {!tarjeta && botonesAnexo}

          {/* Observación del asesor */}
          {item.estado === 'OBSERVADO' && item.observacion && (
            <div className="mt-2 text-xs text-orange-800 bg-orange-100/60 rounded-lg px-2.5 py-1.5">
              <span className="font-semibold">Observado:</span> {item.observacion}
            </div>
          )}

          {/* Firmas. En una alerta de cumplimiento la firma NO dice "cargó" ni "aprobó": nadie
              entregó ni visó nada, alguien declaró que lo leyó. Decirlo con las palabras del
              flujo normal haría creer que un asesor lo revisó. */}
          {(item.cargado_por_nombre || item.aprobado_por_nombre) && (
            <p className="text-xs text-slate-500 mt-1.5">
              {modoAcuse
                ? item.cargado_por_nombre && <>Visto por {item.cargado_por_nombre} · {fmtFecha(item.cargado_at)}</>
                : <>
                    {item.cargado_por_nombre && <>Cargó {item.cargado_por_nombre} · {fmtFecha(item.cargado_at)}</>}
                    {item.aprobado_por_nombre && <> · Aprobó {item.aprobado_por_nombre} · {fmtFecha(item.aprobado_at)}</>}
                  </>}
            </p>
          )}

          {/* ── Edición ────────────────────────────────────────────────────── */}
          {editando && (
            <div className="mt-2.5 space-y-2">
              {item.tipo === 'precio' ? (
                <input
                  type="text" inputMode="numeric" autoFocus
                  value={valorNumero}
                  onChange={e => setValorNumero(e.target.value)}
                  placeholder="Precio neto ofertado"
                  className="w-full px-3 py-2 text-[13px] border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-200"
                />
              ) : (
                <textarea
                  value={valorTexto} autoFocus
                  onChange={e => setValorTexto(e.target.value)}
                  // El texto SOLO ya bastaba para cargar un punto (ver `guardar`: exige texto O
                  // documento, nunca los dos), pero el placeholder decía "y adjunta el documento"
                  // y el usuario entendía que el archivo era obligatorio — no había forma visible
                  // de argumentar por qué un punto no aplica. Es lo mismo que ya se guarda en
                  // valor_texto; solo faltaba decirlo.
                  placeholder={item.tipo === 'dato'
                    ? 'Escribe el dato comprometido (opcional) — o guarda para confirmar que quedó tomado en cuenta'
                    : 'Adjunta el documento, o explica acá por qué no aplica o no lo tienes'}
                  rows={2}
                  className="w-full px-3 py-2 text-[13px] border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-200 resize-none"
                />
              )}
              <div className="flex items-center gap-2 flex-wrap">
                <button onClick={guardar} disabled={ocupado}
                  className="px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold rounded-lg disabled:opacity-50">
                  {ocupado ? <Loader2 size={12} className="animate-spin" /> : 'Guardar y enviar a visar'}
                </button>
                {/* El adjunto también existe en las alertas: varias piden evidencia real
                    (certificado de Tesorería, F30, documentación de experiencia, programa de
                    integridad) aunque no sean un anexo de las bases. Sigue siendo OPCIONAL — un
                    'dato' se puede confirmar sin subir nada, y guardar() no lo exige. */}
                {item.tipo !== 'precio' && (
                  <>
                    <input ref={fileRef} type="file" multiple className="hidden" onChange={e => subirArchivo(e.target.files)} />
                    <button onClick={() => fileRef.current?.click()} disabled={subiendo}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-zinc-200 text-zinc-600 hover:bg-zinc-50 text-xs font-semibold rounded-lg disabled:opacity-50">
                      {subiendo ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
                      {item.documentos.length > 0 ? 'Adjuntar más' : item.tipo === 'dato' ? 'Adjuntar (opcional)' : 'Adjuntar'}
                    </button>
                  </>
                )}
                {item.generable && onGenerar && (
                  <button
                    type="button"
                    onClick={() => onGenerar(item)}
                    title="Rellenar este anexo con los datos de la empresa"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-teal-200 text-teal-600 hover:bg-teal-50 text-xs font-semibold rounded-lg transition-colors"
                  >
                    <Sparkles size={12} /> Generar
                  </button>
                )}
                <button onClick={() => setEditando(false)} className="text-xs text-slate-500 hover:text-zinc-600 px-1">Cancelar</button>
              </div>
            </div>
          )}

          {/* ── Observar (asesor) ──────────────────────────────────────────── */}
          {observando && (
            <div className="mt-2.5 space-y-2">
              <textarea
                value={observacion} autoFocus
                onChange={e => setObservacion(e.target.value)}
                placeholder="¿Qué hay que corregir? (obligatorio)"
                rows={2}
                className="w-full px-3 py-2 text-[13px] border border-orange-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-200 resize-none"
              />
              <div className="flex items-center gap-2">
                <button onClick={observar} disabled={ocupado}
                  className="px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold rounded-lg disabled:opacity-50">
                  Devolver al asistente
                </button>
                <button onClick={() => setObservando(false)} className="text-xs text-slate-500 hover:text-zinc-600 px-1">Cancelar</button>
              </div>
            </div>
          )}
        </div>

        {/* ── Acciones ─────────────────────────────────────────────────────── */}
        {!editando && !observando && modoAcuse && (
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {item.estado === 'APROBADO' ? (
              <button
                onClick={() => bloqueado ? avisoCongelado() : onAccion(item.id, 'DESACUSAR')}
                disabled={ocupado}
                title={bloqueado ? MSG_CONGELADO : 'Deshacer: volver a marcarlo como no leído'}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 disabled:opacity-50"
              >
                {ocupado ? <Loader2 size={11} className="animate-spin" /> : <Check size={12} />} Visto
              </button>
            ) : (
              <button
                onClick={() => bloqueado ? avisoCongelado() : onAccion(item.id, 'ACUSAR')}
                disabled={ocupado}
                title={bloqueado ? MSG_CONGELADO : 'Confirmo que leí esta condición y la voy a tener en cuenta'}
                className={`inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${bloqueado ? 'text-slate-500 cursor-not-allowed' : 'text-zinc-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700'}`}
              >
                {ocupado ? <Loader2 size={11} className="animate-spin" /> : <Check size={12} />} Marcar como visto
              </button>
            )}
          </div>
        )}

        {!editando && !observando && !modoAcuse && (
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {/* Asistente: cargar / corregir */}
            {!bloqueado && item.estado !== 'APROBADO' && (
              <button
                onClick={() => setEditando(true)}
                className="px-2.5 py-1 text-xs font-semibold text-teal-600 hover:bg-teal-50 rounded-lg transition-colors"
              >
                {item.estado === 'PENDIENTE' ? 'Cargar' : 'Corregir'}
              </button>
            )}

            {/* Línea que decidimos no ofertar (solo en por-línea) */}
            {item.tipo === 'precio' && item.linea_numero != null && item.estado !== 'APROBADO' && (
              <button
                onClick={() => onAccion(item.id, 'CARGAR', { ofertamos: !noOfertada ? false : true })}
                title={noOfertada ? 'Volver a incluir esta línea en la oferta' : 'No ofertamos esta línea'}
                className="px-2.5 py-1 text-xs font-semibold text-slate-500 hover:text-zinc-700 hover:bg-zinc-50 rounded-lg transition-colors"
              >
                {noOfertada ? 'Incluir' : 'No ofertar'}
              </button>
            )}

            {/* Asesor: visar */}
            {puedeAprobar && item.estado === 'CARGADO' && (
              <>
                <button
                  onClick={() => {
                    // Un plazo sobre el máximo no se puede visar: aprobarlo es firmar una oferta
                    // inadmisible (pasó en 2724-35-LP26 con 31 días contra un tope de 30).
                    if (avisoPlazo?.nivel === 'error') { toast.error(avisoPlazo.mensaje || 'Plazo fuera de rango'); return; }
                    onAccion(item.id, 'APROBAR');
                  }}
                  disabled={ocupado}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg disabled:opacity-50 transition-colors"
                >
                  {ocupado ? <Loader2 size={11} className="animate-spin" /> : <Check size={12} />} Aprobar
                </button>
                <button
                  onClick={() => setObservando(true)}
                  className="px-2.5 py-1 text-xs font-semibold text-orange-600 hover:bg-orange-50 rounded-lg transition-colors"
                >
                  Observar
                </button>
              </>
            )}

            {/* Asesor: deshacer una aprobación */}
            {puedeAprobar && item.estado === 'APROBADO' && (
              <button
                onClick={() => onAccion(item.id, 'REABRIR')}
                title="Reabrir este punto"
                className="p-1.5 text-zinc-300 hover:text-zinc-600 hover:bg-zinc-50 rounded-lg transition-colors"
              >
                <Undo2 size={13} />
              </button>
            )}

            {/* Asesor: eliminar un duplicado que el dedupe automático no fusionó (ver
                planDeReconciliacion). Respeta el mismo congelamiento que el resto de las acciones
                — el servidor igual lo rechazaría con 409 si la licitación ya se postuló. */}
            {puedeAprobar && !bloqueado && (
              <button
                onClick={eliminarItem}
                disabled={eliminandoItem}
                title="Eliminar este punto (duplicado)"
                className="p-1.5 text-zinc-300 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-50"
              >
                {eliminandoItem ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
              </button>
            )}
          </div>
        )}
      </div>
      {tarjeta && botonesAnexo}
    </div>
  );
}
