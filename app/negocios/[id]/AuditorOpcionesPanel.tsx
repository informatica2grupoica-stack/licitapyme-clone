'use client';

// AUDITOR unificado — pestaña "Compra": cotizaciones de Documentos leídas con el Lector (Prompt 6),
// OPCIONES por línea del costeo (línea + producto + proveedor), verificación calculada por código,
// cuadro comparativo de costo por línea y el ciclo firma → aprobación.
// Spec: docs/ESPECIFICACION_AUDITOR_v1.md. Backend: app/api/negocios/[id]/auditor/route.ts.
import { useState, useEffect, useCallback, useMemo, useRef, Fragment, createContext, useContext } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { Modal } from '@/app/components/ui/Modal';
import { Banner } from '@/app/components/ui/Banner';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { useConfirm } from '@/app/components/ui/confirm';
import { resumenLicitacion, type LineaParaResumen } from '@/app/lib/auditor-resumen-licitacion';
import { motivoFichaNoLista } from '@/app/lib/auditor-ficha-propia-core';
import { porUnidadDePieza } from '@/app/lib/auditor-piezas';
import {
  IconLoader2 as Loader2, IconFileText as FileText, IconScan as Escanear, IconChevronDown as ChevronDown,
  IconChevronRight as ChevronRight, IconAlertTriangle as Alerta, IconCircleCheck as Check, IconExternalLink as ExternalLink,
  IconRefresh as Refresh, IconEye as Eye, IconPaperclip as Clip, IconUpload as Upload, IconCopy as Copy, IconDownload as Download, IconTrash as Trash, IconCheck as Visto,
} from '@tabler/icons-react';
import { pedirJson, ultimoJson } from '@/app/lib/pedir-json';
import { AUDITOR_CAMBIO } from '@/app/components/CotizacionesAsistente';
import type { PanelAuditorDTO, LineaAuditorDTO, OpcionDTO, DocumentoCotizacionDTO } from '@/app/lib/auditor-opciones';
import { etiquetasDeItem, nombreDeQuienCotiza, tramosDeItems } from '@/app/lib/auditor-etiquetas';
import { elegidaDeLinea } from '@/app/lib/auditor-eleccion';
import RankingOpcionesAuditor from './RankingOpcionesAuditor';
import { EditorLectura, EstadoCuentas, ResumenCuentas } from './CorregirLectura';
import { PreguntaMoneda } from './PreguntaMoneda';
import { enMoneda, nombreMoneda } from '@/app/lib/moneda-texto';
import { Plegable, useUxV2, TabsV2, claseTabV2, claseBarraTabsV2 } from './uxV2';

// Formatos de una ficha técnica (26-oct-2026: cuando la página del link no trae la ficha, se adjunta foto, PDF, Word, Excel o el texto).
// El Lector los transcribe todos (transcribirDocumento: OCR para imagen/PDF escaneado, mammoth/word-extractor, xlsx→csv, texto plano).
const EXT_FICHA = /\.(pdf|png|jpe?g|webp|docx?|xlsx?|txt|csv)$/i;
const ACCEPT_FICHA = '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv';

// Diferencia contra el costeo (%) desde la que se avisa antes de aprobar.
const DESVIO_AVISO_PCT = 30;
const fmtCLP = (n: number | null | undefined) =>
  n == null ? '—' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);

const ESTADO_OPCION: Record<string, { label: string; cls: string }> = {
  tanteo: { label: 'Tanteo', cls: 'text-zinc-600' },
  formalizada: { label: 'Formalizada', cls: 'text-sky-700' },
  verificada: { label: 'Verificada', cls: 'text-emerald-700' },
  definitiva: { label: 'Definitiva', cls: 'text-teal-700' },
  en_aprobacion: { label: 'En aprobación', cls: 'text-amber-700' },
  aprobada: { label: 'Aprobada', cls: 'text-emerald-700' },
  descartada: { label: 'Descartada', cls: 'bg-zinc-200 text-slate-600 line-through' },
};
const VEREDICTO: Record<string, { label: string; cls: string }> = {
  VERIFICADO: { label: 'Verificado', cls: 'text-emerald-700' },
  VERIFICADO_CON_ALERTAS: { label: 'Verificado con alertas', cls: 'text-lime-800' },
  REQUIERE_HABILITACION: { label: 'Requiere habilitación EM', cls: 'text-amber-800' },
  NO_VERIFICADO: { label: 'No verificado', cls: 'text-red-700' },
  SIN_RESPALDO: { label: 'Sin respaldo', cls: 'text-red-700' },
  PENDIENTE_CRUCE_TECNICO: { label: 'Pendiente cruce técnico', cls: 'text-zinc-600' },
};

async function post(negocioId: number, body: Record<string, unknown>) {
  const res = await fetch(`/api/negocios/${negocioId}/auditor`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(data.error || 'No se pudo completar la acción');
  return data;
}

/** Modo impresión (?imprimir=1): el servidor abre esta MISMA pantalla y la imprime a PDF. Todo se muestra desplegado, tal cual la vista. */
const ImprimirCtx = createContext(false);

type VistaAuditor = 'items' | 'cotizaciones' | 'fichas' | 'costos';

export function AuditorOpcionesPanel({ negocioId, licitacionCodigo, puedeAprobar, panelInicial, onIrAPrePostulacion, puedeERP = true, uxV2 = false, archivosPorSubir, onArchivosTomados }: {
  /** Archivos adjuntados en el asistente: se suben apenas carga el Auditor. */
  archivosPorSubir?: { archivos: File[]; fichas: boolean; unir?: boolean } | null; onArchivosTomados?: () => void;
  negocioId: number; licitacionCodigo: string; puedeAprobar: boolean;
  /** Exportación de datos al ERP (Obuma): solo Grupo ICA; las empresas-cliente no la tienen (plan Pro). */
  puedeERP?: boolean;
  /** Último paso del recorrido: con todas las líneas aprobadas, el «Siguiente paso» lleva a la pestaña Pre-postulación. */
  onIrAPrePostulacion?: () => void;
  /** Solo para revisar la pantalla sin sesión (script de vista previa): si viene, no se pide el panel al servidor. */
  panelInicial?: PanelAuditorDTO;
  /** Prueba visual local (?ux=v2): ítems en tabla compacta paginada con filtros y el detalle en un panel lateral; lo técnico queda plegado. */
  uxV2?: boolean;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [panel, setPanel] = useState<PanelAuditorDTO | null>(panelInicial ?? ultimoJson<PanelAuditorDTO>(`/api/negocios/${negocioId}/auditor`) ?? null);   // lo último visto se pinta al tiro y se refresca por detrás
  const panelRef = useRef<PanelAuditorDTO | null>(null);
  const yaIntentadasCosto = useRef<Set<number>>(new Set());
  const yaIntentadas = useRef<Set<number>>(new Set());   // opciones a las que la verificación automática ya lo intentó en esta sesión
  panelRef.current = panel;
  const [cargando, setCargando] = useState(!panelInicial && !ultimoJson(`/api/negocios/${negocioId}/auditor`));
  const [errorCarga, setErrorCarga] = useState<string | null>(null);   // sin panel no hay nada que mostrar: se dice por qué, no se deja en blanco
  const [leyendo, setLeyendo] = useState<Set<string>>(new Set());
  const [ocupado, setOcupado] = useState<number | null>(null);
  const [accionEnCurso, setAccionEnCurso] = useState<string | null>(null);   // qué hace la opción ocupada (para avisar la pasada final)
  // Líneas en lista a la izquierda y la elegida a la derecha, con pestañas (28-oct-2026: con 39 líneas abrir una desplegaba todo apilado).
  const [lineaSel, setLineaSel] = useState<string | null>(null);
  const [pestanaLinea, setPestanaLinea] = useState<'precios' | 'cotizado' | 'ficha' | 'avanzado'>(uxV2 ? 'precios' : 'cotizado');   // v2: «Precios» primero
  const [opcionVista, setOpcionVista] = useState<number | null>(null);   // v2: opción cuyo detalle se está viendo
  const [paginaItems, setPaginaItems] = useState(0);        // v2: lista de ítems paginada
  const [buscarLinea, setBuscarLinea] = useState('');
  const [filtroItems, setFiltroItems] = useState<'todos' | 'sinCotizar' | 'revisar' | 'listos'>('todos');
  const [detalleMovil, setDetalleMovil] = useState(false);   // en el celular se ve la lista o el ítem elegido, no los dos apilados
  const [agregarEn, setAgregarEn] = useState<Set<string>>(() => new Set<string>());   // líneas con el recuadro «Otra opción» abierto
  const [resolviendoEM, setResolviendoEM] = useState(false);   // el EM aprueba/acepta varias desde el recuadro «Esperan tu aprobación»
  const [docAbierto, setDocAbierto] = useState<number | null>(null);   // cotización abierta en el detalle
  const [imprimir, setImprimir] = useState(false);
  useEffect(() => { if (new URLSearchParams(window.location.search).has('imprimir')) setImprimir(true); }, []);
  const [cotizacionesAbierto, setCotizacionesAbierto] = useState(true);   // la lista de cotizaciones se puede esconder
  const [pestanaDocs, setPestanaDocs] = useState<'cotizaciones' | 'fichas'>('cotizaciones');   // 1 · Cotizaciones | Fichas técnicas
  // v2 (24-dic-2026): los ítems, las cotizaciones, las fichas y los costos van en pestañas aparte; juntos en una página no se entendía qué era qué.
  const [vista, setVista] = useState<VistaAuditor>('items');
  const irAVista = (v: VistaAuditor) => { setVista(v); if (v === 'cotizaciones' || v === 'fichas') setPestanaDocs(v); };
  const [destinoFicha, setDestinoFicha] = useState('');   // a qué opción («o<id>») o línea («l<filaId>») va la ficha que se sube desde la pestaña
  const [destinoManual, setDestinoManual] = useState(false);   // el selector de ítem de la ficha parte escondido
  const inputFichaRef = useRef<HTMLInputElement>(null);
  const [sugiriendo, setSugiriendo] = useState(false);   // «Revisar con IA» de los productos sin línea
  const [mensajesAbierto, setMensajesAbierto] = useState(false);          // la tarjeta de mensajes parte plegada
  const [mensajesAbiertos, setMensajesAbiertos] = useState<Set<string>>(new Set());
  const [traiendo, setTraiendo] = useState<{ actual: number; total: number } | null>(null);
  const [agregandoLink, setAgregandoLink] = useState<string | null>(null);
  const [verificando, setVerificando] = useState<Set<number>>(new Set());
  const [paraEnviar, setParaEnviar] = useState<Set<string>>(new Set());   // ítems con la casilla marcada para enviar a aprobar juntos
  const [enviandoLote, setEnviandoLote] = useState<{ actual: number; total: number } | null>(null);
  const [modal, setModal] = useState<{ tipo: 'descartar' | 'rechazar' | 'retirar' | 'no_ofertar' | 'anular_costo'; ref: number | string } | null>(null);
  const [texto, setTexto] = useState('');

  const cargar = useCallback(async (silencioso = false): Promise<PanelAuditorDTO | null> => {
    if (!silencioso && !ultimoJson(`/api/negocios/${negocioId}/auditor`)) setCargando(true);
    try {
      const data = await pedirJson(`/api/negocios/${negocioId}/auditor`, { fresco: silencioso });   // silencioso = tras una acción: lectura nueva
      if (!data.success) throw new Error(data.error || 'No se pudo cargar');
      setPanel(data);
      return data as PanelAuditorDTO;
    } catch (e: any) {
      setErrorCarga(e.message);
      toast.error('No se pudo cargar el Auditor', e.message);
      return null;
    } finally {
      setCargando(false);
    }
  }, [negocioId, toast]);
  useEffect(() => { if (!panelInicial) cargar(); }, [cargar, panelInicial]);
  // Se eligió una cotización o se llevó su precio al costeo desde el asistente.
  useEffect(() => {
    const alCambiar = () => { void cargar(true); };
    window.addEventListener(AUDITOR_CAMBIO, alCambiar);
    return () => window.removeEventListener(AUDITOR_CAMBIO, alCambiar);
  }, [cargar]);

  // Devuelve cómo quedó según el servidor (no según la pantalla, que se actualiza un instante después). `error` null = leída.
  const leerDocumento = async (d: DocumentoCotizacionDTO, auto = true): Promise<{ error: string | null; doc?: DocumentoCotizacionDTO }> => {
    let falla: string | null = null;
    let data: PanelAuditorDTO | null = null;
    setLeyendo(prev => new Set(prev).add(d.url));
    try {
      const r = await post(negocioId, { accion: 'leer_documento', url: d.url });
      const n = (r.creadas || []).length, sin = (r.sinEmparejar || []).length;
      toast.success(`"${d.nombre}" leída`, `${n} producto${n === 1 ? '' : 's'} emparejado${n === 1 ? '' : 's'} con su ítem${sin ? ` · ${sin} sin emparejar (asígnalos a mano)` : ''}.`);
    } catch (e: any) {
      falla = e?.message || 'no se pudo leer';
      toast.error(`No se pudo leer "${d.nombre}"`, e.message);
    } finally {
      setLeyendo(prev => { const n = new Set(prev); n.delete(d.url); return n; });
      data = await cargar(true);
      if (auto) await autoVerificar(data);
    }
    const doc = data?.documentos.find(x => x.url === d.url);
    return { doc, error: doc ? doc.error || (doc.leido ? null : falla || 'no se pudo leer') : falla };
  };

  // «Volver a leer»: análisis nuevo de UNA cotización con los dos OCR juntos (para cuando el Lector leyó mal, p. ej. una imagen con precios grandes).
  // No repara nada solo: rehace la lectura y, si el producto se reconoce, el respaldo pasa a la lectura nueva (el anterior queda en el historial).
  const releerDocumento = async (d: DocumentoCotizacionDTO) => {
    const ok = await confirmar({
      titulo: `¿Volver a leer «${d.nombre}»?`,
      mensaje: 'Se analiza de nuevo solo esta cotización, usando los dos lectores de texto a la vez. Los productos que ya estaban en una opción pasan a la lectura nueva (con su precio nuevo) y la lectura anterior queda en el historial. Puede tardar un minuto.',
      confirmarLabel: 'Volver a leer',
    });
    if (!ok) return;
    setLeyendo(prev => new Set(prev).add(d.url));
    try {
      const r = await post(negocioId, { accion: 'releer_documento', url: d.url });
      toast.success(`"${d.nombre}" leída de nuevo`, [`${r.actualizadas} respaldo${r.actualizadas === 1 ? '' : 's'} actualizado${r.actualizadas === 1 ? '' : 's'}`, r.creadas ? `${r.creadas} opción(es) nueva(s)` : '', r.sinEmparejar ? `${r.sinEmparejar} producto(s) sin emparejar` : '', r.sinEquivalente ? `${r.sinEquivalente} ya no aparece(n) en la lectura nueva` : ''].filter(Boolean).join(' · ') + '.');
    } catch (e: any) { toast.error(`No se pudo volver a leer "${d.nombre}"`, e.message); }
    finally { setLeyendo(prev => { const n = new Set(prev); n.delete(d.url); return n; }); const data = await cargar(true); await autoVerificar(data); }
  };

  // Eliminar una cotización: borra el documento (caja «Cotizaciones») y todo lo que el Auditor sacó de él (lecturas, respaldos y opciones sin otro respaldo).
  const eliminarDocumento = async (d: DocumentoCotizacionDTO) => {
    const ok = await confirmar({
      titulo: `¿Eliminar «${d.nombre}»?`,
      mensaje: 'Se borra el archivo y todo lo que el Auditor leyó de él: sus productos emparejados y las opciones que solo se apoyaban en esta cotización. No se puede deshacer.',
      confirmarLabel: 'Eliminar',
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/documentos/${encodeURIComponent(licitacionCodigo)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: d.url, nombre: d.nombre }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo eliminar');
      toast.success('Cotización eliminada', d.nombre);
      setDocAbierto(null);
    } catch (e: any) { toast.error(`No se pudo eliminar "${d.nombre}"`, e.message); }
    finally { await cargar(true); }
  };

  // Corregir una lectura sin IA: con los números del documento o con la tabla que dejó la persona.
  const [editandoLectura, setEditandoLectura] = useState(false);
  const corregirLectura = async (d: DocumentoCotizacionDTO, cuerpo: Record<string, unknown>) => {
    if (d.extraccionId == null) return;
    setLeyendo(prev => new Set(prev).add(d.url));
    try {
      const r = await post(negocioId, { accion: 'corregir_lectura', extraccionId: d.extraccionId, ...cuerpo });
      setEditandoLectura(false);
      toast.success('Lectura corregida', r.actualizadas ? `${r.actualizadas} producto${r.actualizadas === 1 ? '' : 's'} en sus ítems quedaron con el precio nuevo.` : undefined);
      await cargar(true);
    } catch (e: any) { toast.error('No se pudo corregir la lectura', e.message); }
    finally { setLeyendo(prev => { const n = new Set(prev); n.delete(d.url); return n; }); }
  };

  // Cotización en otra moneda: pasarla a pesos (valor de hoy) o dejarla como está.
  const responderMoneda = async (d: DocumentoCotizacionDTO, pasar: boolean) => {
    if (d.extraccionId == null || !d.moneda) return;
    setLeyendo(prev => new Set(prev).add(d.url));
    try {
      await post(negocioId, { accion: 'responder_moneda', extraccionId: d.extraccionId, pasar });
      if (pasar) toast.success('Pasada a pesos', 'Con el valor de hoy. Sus precios ya entran al costo.');
      else toast.info(`Queda en ${d.moneda.monedas.map(nombreMoneda).join(' y ')}`, 'No entra al costo. Puedes cambiarlo abriendo la cotización.');
      await cargar(true);
    } catch (e: any) { toast.error('No se pudo guardar la respuesta', e.message); }
    finally { setLeyendo(prev => { const n = new Set(prev); n.delete(d.url); return n; }); }
  };

  // De a 3: el Lector es lo lento; el emparejado lo ordena el servidor (no se duplican opciones).
  const deATres = async <T,>(lista: T[], hacer: (x: T) => Promise<void>) => {
    const cola = [...lista];
    await Promise.all(Array.from({ length: Math.min(3, cola.length) }, async () => { for (let x = cola.shift(); x; x = cola.shift()) await hacer(x); }));
  };
  const leerTodas = async () => {
    await deATres((panel?.documentos || []).filter(x => !x.leido), async d => { await leerDocumento(d, false); });
    await autoVerificar(await cargar(true));
  };

  // Subir cotizaciones (una o varias, con botón o arrastrando): quedan en la caja «Cotizaciones» de Documentos Propios
  // (la misma que usa la pestaña Documentos) y se leen con el Lector en cuanto termina la subida.
  const [subiendo, setSubiendo] = useState<{ actual: number; total: number; nombre: string } | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  // Progreso visible de lo que se acaba de subir: cada archivo pasa por «en cola → subiendo → leyendo → listo/error» y el panel lo muestra.
  type FaseTrabajo = 'cola' | 'subiendo' | 'por_leer' | 'leyendo' | 'listo' | 'error';
  const [trabajo, setTrabajo] = useState<{ nombre: string; fase: FaseTrabajo; detalle?: string }[]>([]);
  const [analizando, setAnalizando] = useState(false);   // verificación automática posterior a la lectura
  const fase = (nombre: string, f: FaseTrabajo, detalle?: string) => setTrabajo(prev => prev.map(t => t.nombre === nombre ? { ...t, fase: f, detalle } : t));
  const inputCotRef = useRef<HTMLInputElement>(null);
  const EXT_OK = /\.(pdf|png|jpe?g|webp|docx?|xlsx?|txt|csv)$/i;

  // Sube UN archivo a Documentos Propios (subcategoría dada) y devuelve su URL pública. Lanza si algo falla.
  const subirADocumentos = async (f: File, subcategoria: 'cotizaciones' | 'fichas_tecnicas' | 'respaldos_auditor'): Promise<string> => {
    if (f.size > 100 * 1024 * 1024) throw new Error(`"${f.name}" supera los 100 MB.`);
    if (f.size === 0) throw new Error(`"${f.name}" está vacío (0 bytes): vuelve a exportarlo o descargarlo.`);
    const tipo = f.type || 'application/octet-stream';
    const pres = await fetch('/api/documentos/presign', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licitacionCodigo, filename: f.name, contentType: tipo, size: f.size }),
    });
    const p = await pres.json();
    if (!pres.ok || !p.uploadUrl) throw new Error(p.error || 'No se pudo preparar la subida');
    const put = await fetch(p.uploadUrl, { method: 'PUT', headers: { 'Content-Type': tipo }, body: f });
    if (!put.ok) throw new Error('Falló la subida del archivo');
    const save = await fetch('/api/documentos/guardar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licitacionCodigo, documentoNombre: f.name, url: p.publicUrl, size: f.size, categoria: 'DOCUMENTOS_PROPIOS', subcategoria }),
    });
    if (!save.ok) throw new Error('No se pudo registrar el documento');
    return p.publicUrl as string;
  };

  const subirCotizaciones = async (archivos: File[], filaDestino?: string) => {
    let validos = archivos.filter(f => EXT_OK.test(f.name));
    const rechazados = archivos.length - validos.length;
    if (rechazados) toast.error(`${rechazados} archivo(s) no se subieron`, 'Solo PDF, imágenes, Word, Excel o texto (.txt).');
    if (!validos.length) return;
    // Fichas técnicas subidas como cotización: se leían sin precio y quedaban en ningún lado. Por el nombre van por el camino de las fichas.
    const esFicha = (f: File) => /ficha|datasheet|hoja[ _-]?t[eé]cnica|cat[aá]logo/i.test(f.name) && !/cotiz|presupuesto|proforma|factura/i.test(f.name);
    const fichas = validos.filter(esFicha);
    if (fichas.length) {
      toast.info(`${fichas.length} archivo(s) se tratan como ficha técnica`, 'Por su nombre. Se revisan contra las bases, no se leen precios.');
      if (filaDestino) await subirFichas(fichas, { filaId: filaDestino }); else await subirFichasEnCola(fichas);
      validos = validos.filter(f => !esFicha(f));
      if (!validos.length) return;
    }
    if (!filaDestino) irAVista('cotizaciones');   // el avance de la lectura se ve ahí
    const subidos: DocumentoCotizacionDTO[] = [];
    setTrabajo(validos.map(f => ({ nombre: f.name, fase: 'cola' as FaseTrabajo })));
    for (let i = 0; i < validos.length; i++) {
      const f = validos[i];
      fase(f.name, 'subiendo');
      setSubiendo({ actual: i + 1, total: validos.length, nombre: f.name });
      try {
        if (f.size > 100 * 1024 * 1024) throw new Error(`"${f.name}" supera los 100 MB.`);
        if (f.size === 0) throw new Error(`"${f.name}" está vacío (0 bytes): vuelve a exportarlo o descargarlo.`);
        const url = await subirADocumentos(f, 'cotizaciones');
        subidos.push({ url, nombre: f.name } as DocumentoCotizacionDTO);
        fase(f.name, 'por_leer');
      } catch (e: any) {
        fase(f.name, 'error', e.message);
        toast.error(`No se pudo subir "${f.name}"`, e.message);
      }
    }
    setSubiendo(null);
    if (!subidos.length) return;
    toast.success(subidos.length === 1 ? 'Cotización subida' : `${subidos.length} cotizaciones subidas`, 'Leyéndolas: cada producto se va solo a su ítem…');
    let fallidas: DocumentoCotizacionDTO[] = [];
    const leerSubida = async (d: DocumentoCotizacionDTO) => {
      fase(d.nombre, 'leyendo');
      const { error: err, doc } = await leerDocumento(d, false);
      if (err) fallidas.push(d);
      if (err) fase(d.nombre, 'error', err); else fase(d.nombre, 'listo');
      // Subida desde un ítem: si tras leerla queda UN solo producto sin ítem, es de este ítem; si hay varios, quedan en «Productos sin ítem» para repartirlos.
      if (filaDestino && !err) {
        const sueltos = (doc?.productos ?? []).filter(x => !x.esCargo && !x.filaId && !x.complementoDe && x.precioDocumento != null && !x.noCorresponde);
        if (doc && sueltos.length === 1) await asignar(doc, sueltos[0].idx, filaDestino);
        else if (doc && sueltos.length > 1) toast.info(`${sueltos.length} productos de la cotización quedaron sin ítem`, 'Asígnalos en la pestaña «Cotizaciones».');
      }
    };
    await deATres(subidos, leerSubida);
    // Nada queda sin leer: lo que falló se intenta otra vez, de a una y con una pausa por si el proveedor de IA pidió esperar.
    if (fallidas.length) {
      const otraVez = fallidas;
      fallidas = [];
      await new Promise(r => setTimeout(r, 15_000));
      for (const d of otraVez) await leerSubida(d);
      const quedan = fallidas.length;
      if (quedan) toast.error(quedan === 1 ? 'Quedó 1 cotización sin leer' : `Quedaron ${quedan} cotizaciones sin leer`, 'El archivo está guardado: ábrela para ver el motivo o usa el botón amarillo «Leer … sin leer».');
    }
    setAnalizando(true);
    try { await autoVerificar(await cargar(true)); } finally { setAnalizando(false); }
    setTimeout(() => setTrabajo(prev => prev.filter(t => t.fase === 'error')), 8000);   // lo terminado se esconde solo; los errores quedan
  };

  const agregarLink = async (filaId: string, url: string, auto = true): Promise<boolean> => {
    setAgregandoLink(filaId);
    try {
      const r = await post(negocioId, { accion: 'agregar_link', filaId, url });
      if (r.estadoLink === 'ya_registrado') toast.success('Ese link ya estaba registrado en este ítem');
      else if (r.estadoLink === 'ficha_agregada') toast.success('El link era una ficha técnica: quedó como ficha de la opción');
      else if (r.opcionId == null) toast.error('No se agregó el link', r.error || 'La página no se pudo leer.');
      else if (r.error) toast.error('Link agregado, pero no se pudo leer el precio', r.error);
      else toast.success('Link agregado como opción de tanteo', 'El precio es el de la web: cuando tengas la cotización del proveedor, súbela y reemplaza este dato.');
      return true;
    } catch (e: any) { toast.error('No se pudo registrar el link', e.message); return false; }
    finally { setAgregandoLink(null); const data = await cargar(true); if (auto) await autoVerificar(data); }
  };


  // ── Ficha técnica: se sube a la OPCIÓN (o a la LÍNEA, y entonces la opción nace de la ficha). El Lector la lee completa y el
  //    verificador técnico la compara contra las bases en cuanto queda cargada. ──
  // Qué opciones (o líneas, si la ficha crea la opción) están leyendo una ficha: cada una muestra su propio «Leyendo ficha…».
  const [subiendoFicha, setSubiendoFicha] = useState<Set<string>>(new Set());
  const claveFicha = (ref: { opcionId?: number; filaId?: string }) => ref.opcionId != null ? `o${ref.opcionId}` : `l${ref.filaId ?? ''}`;
  const marcarFicha = (ref: { opcionId?: number; filaId?: string }, on: boolean) => setSubiendoFicha(prev => { const n = new Set(prev); if (on) n.add(claveFicha(ref)); else n.delete(claveFicha(ref)); return n; });
  // moverDe: la ficha se está cambiando de opción (pestaña Fichas técnicas); el servidor la quita de esa solo si quedó agregada en la nueva.
  const [fichaPorResolver, setFichaPorResolver] = useState<{ res: any; ref: { opcionId?: number; filaId?: string }; url: string; nombre: string; moverDe?: number } | null>(null);
  const procesarResultadoFicha = async (r: any, ref: { opcionId?: number; filaId?: string }, url: string, nombre: string, moverDe?: number) => {
    if (r.estado === 'elegir_producto' || r.estado === 'producto_distinto' || r.estado === 'linea_distinta') { setFichaPorResolver({ res: r, ref, url, nombre, moverDe }); return; }
    setFichaPorResolver(null);
    if (r.movidaDe) {
      const lineaOrigen = etiquetaItem.get(r.movidaDe.filaId);
      toast.success('Ficha cambiada de opción', `Se compara con la nueva. El ítem ${lineaOrigen ?? ''} de donde salió conserva su comparación anterior: usa «Volver a comparar el ítem» ahí.`);
    } else toast.success(r.opcionCreada ? 'Opción creada desde la ficha' : r.elegida ? 'Ficha cargada: esta cotización quedó elegida' : 'Ficha técnica agregada a la opción', [...(r.avisos || []), 'Comparándola con las bases…'].join(' '));
    await cargar(true);
    const opc = (panelRef.current?.lineas || []).flatMap(l => l.opciones).find(o => o.id === r.opcionId);
    if (opc && opc.via === 'completa' && opc.tecnico.requisitosTotal > 0) await verificarTecnico(r.opcionId, true);
  };
  // origen: captura de dónde se copió una ficha en texto (obligatoria para .txt desde el 28-oct-2026; el servidor también la exige).
  const subirFichas = async (archivos: File[], ref: { opcionId?: number; filaId?: string }, origen?: File) => {
    let validos = archivos.filter(f => EXT_FICHA.test(f.name));
    if (validos.length < archivos.length) toast.error('La ficha técnica puede ser PDF, foto (JPG, PNG, WEBP), Word, Excel o texto (.txt).');
    if (!origen && validos.some(f => /\.txt$/i.test(f.name))) {
      toast.error('Una ficha en texto necesita la captura de dónde la copiaste', 'Usa «Pegar el texto de la ficha»: pega el texto y adjunta (o pega con Ctrl+V) la captura de la página o del correo.');
      validos = validos.filter(f => !/\.txt$/i.test(f.name));
    }
    let origenImagen: string | undefined;
    if (origen && validos.length) {
      try { origenImagen = await subirADocumentos(origen, 'respaldos_auditor'); }
      catch (e: any) { toast.error('No se pudo subir la captura', e.message); return; }
    }
    for (const f of validos) {
      marcarFicha(ref, true);
      try {
        const url = await subirADocumentos(f, 'fichas_tecnicas');
        const r = await post(negocioId, { accion: 'agregar_ficha', url, ...ref, origenImagen });
        await procesarResultadoFicha(r, ref, url, f.name);
      } catch (e: any) { toast.error(`No se pudo agregar "${f.name}"`, e.message); }
      finally { marcarFicha(ref, false); await cargar(true); }
    }
  };
  // Varias fichas sin elegir destino (una o 150): se suben de a 4 en paralelo y pasan a la COLA del servidor, que las lee, las asigna a su ítem y las
  // compara con las bases por capas, con topes (migration-230, app/lib/auditor-cola-fichas.ts). El avance vive en la base: se puede cerrar la página.
  type ColaDTO = {
    total: number; enCola: number; leyendo: number; asignando: number; comparando: number; listas: number; sinAsignar: number; conError: number;
    cumplen: number; noCumplen: number; revisar: number; manuales: number; pendientes: number; terminado: boolean;
    problemas: { url: string; nombre: string; estado: 'SIN_ASIGNAR' | 'ERROR'; motivo: string; filaId: string | null }[];
  };
  const [cola, setCola] = useState<ColaDTO | null>(null);
  const [colaOculta, setColaOculta] = useState(false);
  const [subiendoCola, setSubiendoCola] = useState<{ actual: number; total: number } | null>(null);
  const [pistaFicha, setPistaFicha] = useState<Record<string, string>>({});   // por url: por qué quedó sin asignar y de qué línea parece
  const urlCola = `/api/negocios/${negocioId}/auditor/cola-fichas`;
  const leerCola = useCallback(async (): Promise<ColaDTO | null> => {
    try {
      const res = await fetch(urlCola, { cache: 'no-store' });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) return null;
      setCola(j as ColaDTO);
      return j as ColaDTO;
    } catch { return null; }
  }, [urlCola]);
  const encolarEnServidor = async (items: { url: string; nombre: string }[]) => {
    const res = await fetch(urlCola, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.success) throw new Error(j.error || 'No se pudieron poner las fichas en cola');
    setCola(j as ColaDTO); setColaOculta(false);
    return j as ColaDTO & { encoladas: number; yaEstaban: number; rechazadas: { nombre: string; motivo: string }[] };
  };
  const subirFichasEnCola = async (archivos: File[]) => {
    const validos = archivos.filter(f => EXT_FICHA.test(f.name) && !/\.txt$/i.test(f.name));
    if (validos.length < archivos.length) toast.error('Algunos archivos no se subieron', 'Sirven PDF, foto, Word o Excel. La ficha en texto se pega con su captura, en la opción.');
    if (!validos.length) return;
    irAVista('fichas');   // el avance de la revisión se ve ahí
    const subidos: { url: string; nombre: string }[] = [];
    let siguiente = 0, hechos = 0;
    setSubiendoCola({ actual: 0, total: validos.length });
    const hilo = async () => {
      while (siguiente < validos.length) {
        const f = validos[siguiente++];
        try { subidos.push({ url: await subirADocumentos(f, 'fichas_tecnicas'), nombre: f.name }); }
        catch (e: any) { toast.error(`No se pudo subir "${f.name}"`, e.message); }
        setSubiendoCola({ actual: ++hechos, total: validos.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, validos.length) }, hilo));
    setSubiendoCola(null);
    if (!subidos.length) return;
    try {
      const r = await encolarEnServidor(subidos);
      r.rechazadas.forEach(x => toast.error(`No se revisó "${x.nombre}"`, x.motivo));
      if (r.encoladas > 0) toast.success(`${r.encoladas} ficha${r.encoladas === 1 ? '' : 's'} en revisión`, 'Se leen y se comparan solas. Puedes seguir trabajando o cerrar la página.');
      else if (r.yaEstaban > 0) toast.info('Esas fichas ya estaban en revisión');
    } catch (e: any) { toast.error('No se pudo iniciar la revisión', e.message); }
    await cargar(true);
  };
  const reintentarFicha = async (p: { url: string; nombre: string }) => {
    try { await encolarEnServidor([{ url: p.url, nombre: p.nombre }]); toast.success('Revisando de nuevo', p.nombre); }
    catch (e: any) { toast.error('No se pudo reintentar', e.message); }
  };
  const tomados = useRef<typeof archivosPorSubir>(null);
  useEffect(() => {
    if (!panel || !archivosPorSubir || tomados.current === archivosPorSubir) return;
    tomados.current = archivosPorSubir;
    onArchivosTomados?.();
    const { archivos, fichas, unir } = archivosPorSubir;
    if (unir) { void sugerirLineasIA(); return; }
    if (!fichas) { void subirCotizaciones(archivos); return; }
    const cotizaciones = archivos.filter(f => /cotiz|presupuesto|proforma|factura/i.test(f.name));
    void subirFichasEnCola(archivos.filter(f => !cotizaciones.includes(f))).then(() => { if (cotizaciones.length) return subirCotizaciones(cotizaciones); });
  });
  // Al abrir la pantalla se retoma lo que ya estaba en curso (se subió y se cerró la página); mientras haya algo en camino se consulta cada 4 s.
  useEffect(() => { if (!panelInicial) void leerCola(); }, [leerCola, panelInicial]);
  const colaPendiente = (cola?.pendientes ?? 0) > 0;
  useEffect(() => {
    if (!colaPendiente || panelInicial) return;
    let tics = 0;
    const t = setInterval(async () => {
      const j = await leerCola();
      tics++;
      if (!j) return;
      if (j.pendientes === 0) {
        await cargar(true);
        const partes = [j.cumplen && `${j.cumplen} cumple${j.cumplen === 1 ? '' : 'n'}`, j.noCumplen && `${j.noCumplen} no cumple${j.noCumplen === 1 ? '' : 'n'}`, j.revisar && `${j.revisar} por revisar`, j.manuales && `${j.manuales} a mano`, j.sinAsignar && `${j.sinAsignar} sin ítem`, j.conError && `${j.conError} con problema`].filter(Boolean);
        toast.success('Revisión de fichas lista', partes.join(' · ') || undefined);
      } else if (tics % 5 === 0) await cargar(true);   // cada ~20 s se refrescan las tarjetas con lo que ya salió
    }, 4000);
    return () => clearInterval(t);
  }, [colaPendiente, leerCola, cargar, toast, panelInicial]);
  // Lo que quedó sin ítem o con problema: el porqué sale del servidor (queda aunque se cierre la página).
  useEffect(() => {
    if (!cola?.problemas?.length) return;
    setPistaFicha(prev => {
      const n = { ...prev };
      for (const p of cola.problemas) {
        const item = p.filaId ? etiquetaItem.get(p.filaId) : null;
        n[p.url] = `${p.motivo}${item ? ` Parece del ítem ${item}.` : ''}`.trim();
      }
      return n;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cola]);
  // Pestaña «Fichas técnicas»: cambiar una ficha de opción (o crear una opción nueva en otra línea con ella), o dejar de usarla.
  // respaldoId null = ficha sin asignar: solo se agrega al destino.
  const moverFicha = async (respaldoId: number | null, url: string, nombre: string, destino: { opcionId?: number; filaId?: string }) => {
    marcarFicha(destino, true);
    const moverDe = respaldoId ?? undefined;
    try { const r = await post(negocioId, { accion: 'agregar_ficha', url, ...destino, moverDe }); await procesarResultadoFicha(r, destino, url, nombre, moverDe); }
    catch (e: any) { toast.error('No se pudo cambiar la ficha', e.message); }
    finally { marcarFicha(destino, false); await cargar(true); }
  };
  // Eliminar la FICHA (el archivo): mismo borrado que una cotización (DELETE /api/documentos), que limpia lo que el Auditor sacó de ella y se
  // niega si respalda una opción firmada o en aprobación. Distinto de «Dejar de usar»: aquí el archivo desaparece de Documentos.
  const eliminarFicha = async (url: string, nombre: string, usos: number) => {
    const ok = await confirmar({
      titulo: `¿Eliminar la ficha «${nombre}»?`,
      mensaje: usos > 0
        ? `Se borra el archivo y deja de respaldar ${usos === 1 ? 'la opción donde está' : `las ${usos} opciones donde está`}. Si una opción se había creado solo con esta ficha, esa opción también se borra. Se quita la comparación técnica hecha con ella: vuelve a comparar el ítem para ver cómo queda sin la ficha. No se puede deshacer.`
        : 'Se borra el archivo de Documentos. No se puede deshacer.',
      confirmarLabel: 'Eliminar la ficha',
      peligro: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/documentos/${encodeURIComponent(licitacionCodigo)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, nombre }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo eliminar');
      toast.success('Ficha eliminada', nombre);
    } catch (e: any) { toast.error(`No se pudo eliminar «${nombre}»`, e.message); }
    finally { await cargar(true); }
  };
  const quitarFicha = async (respaldoId: number, nombre: string, filaId: string) => {
    const ok = await confirmar({
      titulo: `¿Dejar de usar «${nombre}»?`,
      mensaje: `La ficha deja de respaldar esta opción (el archivo sigue en Documentos y se puede volver a asignar). Se quita la comparación técnica hecha con ella: vuelve a comparar el ítem ${etiquetaItem.get(filaId) ?? ''} para ver cómo queda sin la ficha.`,
      confirmarLabel: 'Dejar de usarla',
    });
    if (!ok) return;
    try { await post(negocioId, { accion: 'quitar_ficha', respaldoId }); toast.success('Ficha quitada de la opción'); }
    catch (e: any) { toast.error('No se pudo quitar la ficha', e.message); }
    finally { await cargar(true); }
  };
  // Complemento de UN requisito: texto, documento/imagen, o ambos (la nota va con cada archivo). Queda en la celda para que el EM lo vea; no cierra nada.
  const respaldarCelda = async (opcionId: number, n: number, archivos: File[], nota = ''): Promise<boolean> => {
    const clave = `r${opcionId}-${n}`;
    setSubiendoFicha(prev => new Set(prev).add(clave));
    let ok = true;
    try {
      // Todo complemento lleva al menos una captura (imagen) de dónde salió el dato (28-oct-2026); el servidor rechaza la nota sola.
      if (!archivos.some(esCaptura)) {
        toast.error('Falta la captura', 'Adjunta una imagen (PNG, JPG o WEBP) de dónde sacaste el dato: la página, el correo del proveedor…');
        return false;
      }
      for (const f of archivos) {
        try {
          const url = await subirADocumentos(f, 'respaldos_auditor');
          await post(negocioId, { accion: 'respaldar_celda', opcionId, n, url, nombre: f.name, nota });
          toast.success('Respaldo adjuntado', `«${f.name}» quedó en el requisito ${n}. Lo revisa el EM.`);
        } catch (e: any) { ok = false; toast.error(`No se pudo adjuntar "${f.name}"`, e.message); }
      }
    } finally { setSubiendoFicha(prev => { const x = new Set(prev); x.delete(clave); return x; }); await cargar(true); }
    return ok;
  };
  // Producto genérico o sin ficha (dueño, 24-dic-2026): la persona escribe las medidas o el dato que falta, varios requisitos de una vez.
  // Mismas reglas de siempre: lo que puede dejarnos fuera lo cierra el EM; el asistente lo deja escrito con su captura para que el EM lo acepte.
  const completarDatos = async (opcionId: number, datos: Array<{ n: number; valor: string; paraEM: boolean }>, motivo: string, captura: File | null): Promise<boolean> => {
    setOcupado(opcionId);
    try {
      const url = captura && datos.some(d => d.paraEM) ? await subirADocumentos(captura, 'respaldos_auditor') : '';
      for (const d of datos) await post(negocioId, d.paraEM
        ? { accion: 'respaldar_celda', opcionId, n: d.n, url, nombre: captura?.name, nota: d.valor }
        : { accion: 'confirmar_celda', opcionId, n: d.n, confirmada: true, valor: d.valor, motivo });
      const em = datos.filter(d => d.paraEM).length;
      toast.success(datos.length === 1 ? 'Dato guardado' : `${datos.length} datos guardados`, em ? `${em === 1 ? 'Uno lo tiene' : `${em} los tiene`} que aceptar el EM antes de enviar el ítem.` : undefined);
      return true;
    } catch (e: any) { toast.error('No se pudieron guardar todos los datos', e.message); return false; }
    finally { setOcupado(null); await cargar(true); }
  };
  // Foto para NUESTRA ficha técnica, por opción: cuando la ficha del proveedor es solo texto no hay de dónde sacarla (27-oct-2026).
  const subirFotoFicha = async (opcionId: number, f: File) => {
    const clave = `foto${opcionId}`;
    if (!['image/png', 'image/jpeg'].includes(f.type)) { toast.error('Sube una imagen PNG o JPG', 'La ficha es un Word, y Word no muestra otros formatos.'); return; }
    setSubiendoFicha(prev => new Set(prev).add(clave));
    try {
      const url = await subirADocumentos(f, 'respaldos_auditor');
      await post(negocioId, { accion: 'poner_foto_ficha', opcionId, url });
      toast.success('Foto puesta para la ficha', 'Va primero en nuestra ficha técnica: vuelve a generarla.');
    } catch (e: any) { toast.error('No se pudo subir la foto', e.message); }
    finally { setSubiendoFicha(prev => { const x = new Set(prev); x.delete(clave); return x; }); await cargar(true); }
  };
  const subirFichasDesdeUrl = async (url: string, nombre: string, ref: { opcionId?: number; filaId?: string }, moverDe?: number) => {
    marcarFicha(ref, true);
    try { const r = await post(negocioId, { accion: 'agregar_ficha', url, ...ref, productoIdx: fichaPorResolver?.res.productoIdx, moverDe }); await procesarResultadoFicha(r, ref, url, nombre, moverDe); }
    catch (e: any) { toast.error('No se pudo agregar la ficha', e.message); }
    finally { marcarFicha(ref, false); await cargar(true); }
  };
  const resolverFicha = async (extra: { productoIdx?: number; forzar?: boolean }) => {
    if (!fichaPorResolver) return;
    const { ref, url, nombre, moverDe } = fichaPorResolver;
    marcarFicha(ref, true);
    try {
      const r = await post(negocioId, { accion: 'agregar_ficha', url, ...ref, ...extra, moverDe });
      await procesarResultadoFicha(r, ref, url, nombre, moverDe);
    } catch (e: any) { toast.error('No se pudo agregar la ficha', e.message); }
    finally { marcarFicha(ref, false); await cargar(true); }
  };
  const crearOpcionManual = async (filaId: string, d: { marca: string; modelo: string; proveedor: string }): Promise<boolean> => {
    try { await post(negocioId, { accion: 'crear_opcion', filaId, ...d }); toast.success('Opción creada', 'Sube su ficha técnica para compararla con las bases.'); return true; }
    catch (e: any) { toast.error('No se pudo crear la opción', e.message); return false; }
    finally { await cargar(true); }
  };

  // Comparador técnico (Prompt 4 v3.0): UNA llamada por LÍNEA compara todas sus opciones contra los requisitos. Puede tardar 1-3 minutos.
  // `solo`: compara únicamente esa opción (la que recibió una ficha o un link): más rápido y no toca el resultado de las demás.
  const verificarTecnico = async (opcionId: number, solo = false, enLote = false) => {
    const linea = (panelRef.current?.lineas || []).find(l => l.opciones.some(o => o.id === opcionId));
    const ids = solo || !linea ? [opcionId] : linea.opciones.filter(o => o.via === 'completa' && o.estado !== 'descartada').map(o => o.id);
    setVerificando(prev => new Set([...prev, ...ids]));
    try {
      let r: any;
      try { r = await post(negocioId, { accion: 'verificar_tecnico', opcionId, solo }); }
      catch (e: any) {
        // La IA a veces se cae por tiempo (caso real: «Request timed out»): se reintenta UNA vez antes de molestar al asistente.
        if (!/timed? ?out|timeout|tiempo|429|502|503|504|fetch failed|Failed to fetch/i.test(String(e?.message))) throw e;
        toast.info('La IA tardó demasiado', 'Reintentando la comparación técnica…');
        r = await post(negocioId, { accion: 'verificar_tecnico', opcionId, solo });
      }
      const ops: Array<{ estado: string }> = r.opciones || [];
      const n = (e: string) => ops.filter(x => x.estado === e).length;
      if (!enLote) toast.success(solo ? 'Opción comparada' : 'Ítem comparado', `${n('CUMPLE')} cumple${n('CUMPLE') === 1 ? '' : 'n'} · ${n('FALTA_DATO')} con falta de dato · ${n('NO_CUMPLE')} no cumple${n('NO_CUMPLE') === 1 ? '' : 'n'}.`);
    } catch (e: any) { toast.error('No se pudo comparar el ítem', e.message); }
    finally { setVerificando(prev => { const n = new Set(prev); for (const id of ids) n.delete(id); return n; }); await cargar(true); }
  };

  // Verificador de costo con IA (Prompt 5 v2.0, L1-C): costos ocultos, unidad/empaque, producto distinto, plazo y la ayuda de cinco campos.
  const [verificandoCosto, setVerificandoCosto] = useState<Set<number>>(new Set());
  const verificarCostoIA = async (opcionId: number, silencioso = false) => {
    setVerificandoCosto(prev => new Set(prev).add(opcionId));
    try {
      const r = await post(negocioId, { accion: 'verificar_costo_ia', opcionId });
      if (!silencioso) toast.success('Verificación de costo lista', `${r.alertas} alerta${r.alertas === 1 ? '' : 's'} nueva${r.alertas === 1 ? '' : 's'}${r.descartados ? ` · ${r.descartados} hallazgo(s) descartado(s) por no tener cita en el documento` : ''}.`);
    } catch (e: any) { if (!silencioso) toast.error('No se pudo verificar el costo con la IA', e.message); }
    finally { setVerificandoCosto(prev => { const n = new Set(prev); n.delete(opcionId); return n; }); await cargar(true); }
  };

  // Mercado (Prompt 5 V9/V10/V10-b/V10-c): busca referencias del MISMO producto en la web, el historial del proveedor en MercadoPúblico y precios de mercado público.
  const [buscandoMercado, setBuscandoMercado] = useState<Set<number>>(new Set());
  const buscarMercado = async (opcionId: number) => {
    setBuscandoMercado(prev => new Set(prev).add(opcionId));
    try {
      const r = await post(negocioId, { accion: 'verificar_mercado', opcionId });
      if (r.error) toast.error('Mercado: no se pudo completar la búsqueda', r.error);
      else toast.success(`Mercado revisado: ${r.referencias} referencia${r.referencias === 1 ? '' : 's'} del mismo producto`, r.descartadas ? `${r.descartadas} descartada${r.descartadas === 1 ? '' : 's'} por no ser el mismo modelo.` : undefined);
    } catch (e: any) { toast.error('No se pudo revisar el mercado', e.message); }
    finally { setBuscandoMercado(prev => { const n = new Set(prev); n.delete(opcionId); return n; }); await cargar(true); }
  };

  // Informe COMPLETO (todo desplegado, sin que falte nada): «Copiar todo» lo deja como texto en el portapapeles y «PDF» lo descarga. Salen del servidor,
  // de los mismos datos que la pantalla, así que no dependen de qué esté plegado.
  const [exportando, setExportando] = useState<'copiar' | 'pdf' | null>(null);
  const copiarInforme = async () => {
    setExportando('copiar');
    try {
      const res = await fetch(`/api/negocios/${negocioId}/auditor/informe?formato=texto`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'No se pudo armar el informe');
      const texto = await res.text();
      await navigator.clipboard.writeText(texto);
      toast.success('Informe completo copiado', `${texto.length.toLocaleString('es-CL')} caracteres, con todo desplegado.`);
    } catch (e: any) { toast.error('No se pudo copiar el informe', e.message); }
    finally { setExportando(null); }
  };
  const descargarInformePdf = async () => {
    setExportando('pdf');
    try {
      const res = await fetch(`/api/negocios/${negocioId}/auditor/informe?formato=pdf`);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d.alternativa) { toast.error(d.error || 'No se pudo generar el PDF', 'Se descarga la versión en documento.'); window.open(d.alternativa, '_blank', 'noopener,noreferrer'); return; }
        throw new Error(d.error || 'No se pudo generar el PDF');
      }
      const blob = await res.blob();
      const nombre = res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || `Auditor_${licitacionCodigo}.pdf`;
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e: any) { toast.error('No se pudo descargar el PDF', e.message); }
    finally { setExportando(null); }
  };

  const [calculandoPosicion, setCalculandoPosicion] = useState(false);
  const calcularPosicion = async () => {
    setCalculandoPosicion(true);
    try { await post(negocioId, { accion: 'posicion_precio' }); toast.success('Posición de precio calculada'); }
    catch (e: any) { toast.error('No se pudo calcular la posición de precio', e.message); }
    finally { setCalculandoPosicion(false); await cargar(true); }
  };

  // Verificación automática (spec: cada documento nuevo dispara el verificador técnico de su opción): corre sola sobre las opciones de
  // vía completa que todavía no se verificaron. Sin ficha NO corre sola (dueño, 29-dic-2026: 9 de cada 10 gastaban IA para decir «falta dato»): espera la ficha,
  // y quien quiera compararla solo con su cotización tiene el botón. Se llama después de agregar un link, leer una cotización o subir una ficha.
  // De a 3 ítems a la vez, con el avance a la vista y un solo aviso al final: de a uno, 84 ítems tomaban cerca de 40 minutos (1274285-66-L126).
  const [avanceComparar, setAvanceComparar] = useState<{ hechos: number; total: number } | null>(null);
  const [avancePrecios, setAvancePrecios] = useState<{ hechos: number; total: number } | null>(null);
  const compararLineas = async (lineas: LineaAuditorDTO[], comparar: (l: LineaAuditorDTO) => Promise<void>) => {
    if (!lineas.length) return;
    setAvanceComparar(p => ({ hechos: p?.hechos ?? 0, total: (p?.total ?? 0) + lineas.length }));
    await deATres(lineas, async l => { await comparar(l); setAvanceComparar(p => p && { ...p, hechos: p.hechos + 1 }); });
    setAvanceComparar(p => (p && p.hechos >= p.total ? null : p));
    if (lineas.length > 1) toast.success(`${lineas.length} ítems comparados con las bases`, 'Revisa los que quedaron «Por revisar».');
  };
  const autoVerificar = async (data: PanelAuditorDTO | null) => {
    if (!data) return;
    // Una llamada por LÍNEA: si varias opciones de la misma línea esperan, se compara la línea una sola vez.
    const porComparar: Array<{ l: LineaAuditorDTO; pend: number[] }> = [];
    for (const l of data.lineas) {
      const pend = l.opciones.filter(o => o.via === 'completa' && o.estado !== 'descartada' && !['aprobada', 'en_aprobacion'].includes(o.estado) && conFicha(o)
        && o.tecnico.estado === 'NO_CORRIDO' && !o.tecnico.error && o.tecnico.requisitosTotal > 0 && o.respaldos.some(r => r.extraccionId != null) && !yaIntentadas.current.has(o.id));
      if (!pend.length) continue;
      for (const o of pend) yaIntentadas.current.add(o.id);
      // Si la línea ya tenía comparación, o alguna sigue sin ficha, solo se compara lo nuevo; si no, va completa (una sola llamada).
      porComparar.push({ l, pend: pend.map(o => o.id) });
    }
    const enLote = porComparar.length > 1;
    await compararLineas(porComparar.map(x => x.l), async l => {
      const { pend } = porComparar.find(x => x.l === l)!;
      if (l.opciones.some(o => o.tecnico.resultado || (o.via === 'completa' && o.estado !== 'descartada' && !conFicha(o)))) { for (const id of pend) await verificarTecnico(id, true, enLote); } else await verificarTecnico(pend[0], false, enLote);
    });
    // El verificador de costo con IA corre sobre las opciones con un respaldo de costo leído que todavía no pasaron por él.
    const sinCosto = data.lineas.flatMap(l => l.opciones.filter(o => o.via === 'completa' && o.estado !== 'descartada' && !['aprobada', 'en_aprobacion'].includes(o.estado)
      && o.costoIA == null && o.respaldos.some(r => r.tipo !== 'ficha_tecnica' && r.extraccionId != null) && !yaIntentadasCosto.current.has(o.id)));
    for (const o of sinCosto) yaIntentadasCosto.current.add(o.id);
    // Sin esperarla: solo agrega avisos (lo que bloquea lo calcula el código). Esperándola, «Aprobar» quedaba apagado unos 8 minutos más con 111 cotizaciones.
    if (!sinCosto.length) return;
    setAvancePrecios(p => ({ hechos: p?.hechos ?? 0, total: (p?.total ?? 0) + sinCosto.length }));
    void deATres(sinCosto, async o => {
      const hoy = panelRef.current?.lineas.flatMap(l => l.opciones).find(x => x.id === o.id);
      if (hoy && !['aprobada', 'en_aprobacion', 'descartada'].includes(hoy.estado)) await verificarCostoIA(o.id, true);
      setAvancePrecios(p => p && (p.hechos + 1 >= p.total ? null : { ...p, hechos: p.hechos + 1 }));
    });
  };

  const verificarTodoTecnico = async () => {
    const pendiente = (l: LineaAuditorDTO) => l.opciones.find(o => o.via === 'completa' && o.estado !== 'descartada' && o.tecnico.estado === 'NO_CORRIDO' && o.tecnico.requisitosTotal > 0 && o.respaldos.some(r => r.extraccionId != null));
    const lineas = (panel?.lineas || []).filter(pendiente);
    await compararLineas(lineas, l => verificarTecnico(pendiente(l)!.id, false, lineas.length > 1));
  };

  // Registra de a uno los links que el Costeo ya trae (link1..link3 de cada fila): cada uno se visita, se captura y se lee.
  const traerLinksDelCosteo = async () => {
    const lista = panel?.linksPendientes || [];
    for (let i = 0; i < lista.length; i++) {
      setTraiendo({ actual: i + 1, total: lista.length });
      await agregarLink(lista[i].filaId, lista[i].url, false);
    }
    setTraiendo(null);
    await autoVerificar(await cargar(true));
  };

  // Antes de aprobar o enviar a aprobar: opciones cuyo costo verificado se aleja mucho del costeo, hacia arriba o abajo (1548962-3-LE26: se aprobó a $8.000 lo costeado en $118.000).
  const costosLejosDelCosteo = (ids: number[]) => (panelRef.current?.lineas || []).flatMap(l => l.opciones
    .filter(o => ids.includes(o.id) && Math.abs(o.verificacion?.diffPct ?? 0) > DESVIO_AVISO_PCT)
    .map(o => `${l.detalle.slice(0, 48)}: cotizado ${fmtCLP(o.verificacion!.costoNetoUnitario)} · costeo ${fmtCLP(o.verificacion!.costeadoNeto)} (${o.verificacion!.diffPct! > 0 ? '+' : ''}${o.verificacion!.diffPct}%)`));
  const avisoCosto = { titulo: 'El costo no cuadra con el costeo', mensaje: `Hay más de ${DESVIO_AVISO_PCT} % de diferencia. Revisa el precio en la cotización antes de seguir.`, peligro: true };

  const accion = async (opcionId: number, a: string, extra: Record<string, unknown> = {}, ok?: string) => {
    if (['aprobar', 'firmar_y_enviar', 'solicitar_aprobacion'].includes(a)) {
      const lista = costosLejosDelCosteo([opcionId]);
      if (lista.length && !await confirmar({ ...avisoCosto, lista, confirmarLabel: 'Seguir igual' })) return;
    }
    setOcupado(opcionId); setAccionEnCurso(a);
    try {
      const r = await post(negocioId, { accion: a, opcionId, ...extra });
      if (a === 'generar_ficha_propia' && r.url) {
        window.open(r.url, '_blank', 'noopener');
        const avisos = [r.sinCompletar ? `${r.sinCompletar} casilla${r.sinCompletar === 1 ? '' : 's'} sin dato ofertado: complétala${r.sinCompletar === 1 ? '' : 's'} antes de presentar.` : '',
          r.sinFoto ? `${r.sinFoto === 1 ? 'Un producto salió' : `${r.sinFoto} productos salieron`} sin foto: la ficha del proveedor no trae imagen. Súbela con «Foto para la ficha» y vuelve a generarla.` : '',
          r.fotoSinConfirmar ? 'La foto salió de la ficha del proveedor: revisa que sea el equipo (o sube una con «Foto para la ficha»).' : '',
          // La ficha es de toda la línea: los ítems sin opción lista no entraron y hay que volver a generarla cuando lo estén.
          Array.isArray(r.faltan) && r.faltan.length ? `No entraron (vuelve a generarla cuando estén listos): ${r.faltan.join('; ')}.` : ''].filter(Boolean);
        toast.success(`Ficha técnica lista: ${r.nombre}`, avisos.join(' ') || 'Quedó en Documentos › Anexos Técnicos.');
        return;
      }
      if (ok) toast.success(ok, Array.isArray(r.cambios) && r.cambios.length ? r.cambios.join(' ') : undefined);
    }
    catch (e: any) { toast.error('No se pudo completar', e.message); }
    finally { setOcupado(null); await cargar(true); }
  };

  const emparejarDeNuevo = async (d: DocumentoCotizacionDTO) => {
    if (d.extraccionId == null) return;
    try {
      const r = await post(negocioId, { accion: 'emparejar_documento', extraccionId: d.extraccionId });
      const n = (r.creadas || []).length;
      toast.success(n ? `${n} producto${n === 1 ? '' : 's'} emparejado${n === 1 ? '' : 's'}` : 'No hay productos nuevos que emparejar');
    } catch (e: any) { toast.error('No se pudo emparejar', e.message); }
    finally { await cargar(true); }
  };

  // Recuadro del EM: aprobar varias opciones o dar por cumplidos varios requisitos complementados de una vez (cada una con la regla de siempre).
  const enLoteEM = async (pasos: Array<() => Promise<unknown>>, ok: (n: number) => string) => {
    setResolviendoEM(true);
    let bien = 0; const errores: string[] = [];
    for (const paso of pasos) { try { await paso(); bien++; } catch (e: any) { errores.push(e.message); } }
    setResolviendoEM(false);
    if (errores.length) toast.error(`${bien} listo${bien === 1 ? '' : 's'}, ${errores.length} con problema`, errores[0]);
    else toast.success(ok(bien));
    await cargar(true);
  };
  const aprobarOpcionesEM = async (ids: number[]) => {
    const lista = costosLejosDelCosteo(ids);
    const si = await confirmar(lista.length ? { ...avisoCosto, lista, confirmarLabel: `Aprobar ${ids.length} igual` } : {
      titulo: ids.length === 1 ? '¿Aprobar esta opción?' : `¿Aprobar ${ids.length} opciones?`,
      mensaje: 'Quedan aprobadas como la oferta de su ítem y al asistente le llega el aviso en la campana.',
      confirmarLabel: ids.length === 1 ? 'Aprobar' : `Aprobar ${ids.length}`,
    });
    if (si) await enLoteEM(ids.map(id => () => post(negocioId, { accion: 'aprobar', opcionId: id })), n => n === 1 ? 'Opción aprobada' : `${n} opciones aprobadas`);
  };
  const aceptarRequisitosEM = async (items: Array<{ opcionId: number; n: number }>) => {
    const si = await confirmar({
      titulo: items.length === 1 ? '¿Dar este requisito por cumplido?' : `¿Dar ${items.length} requisitos por cumplidos?`,
      mensaje: 'Queda como cumplido a tu nombre, con el complemento del asistente como respaldo. Después el asistente puede enviar la opción a aprobar.',
      confirmarLabel: items.length === 1 ? 'Dar por cumplido' : `Dar por cumplidos (${items.length})`,
    });
    if (si) await enLoteEM(items.map(it => () => post(negocioId, { accion: 'confirmar_celda', opcionId: it.opcionId, n: it.n, confirmada: true, exigirValor: false, motivo: 'Aceptado por el EM con el complemento del asistente.' })),
      n => n === 1 ? 'Requisito dado por cumplido' : `${n} requisitos dados por cumplidos`);
  };

  // Acciones que no son de una opción (líneas y costos asociados).
  const accionLinea = async (a: string, extra: Record<string, unknown>, ok?: string) => {
    try { await post(negocioId, { accion: a, ...extra }); if (ok) toast.success(ok); }
    catch (e: any) { toast.error('No se pudo completar', e.message); }
    finally { await cargar(true); }
  };

  const asignar = async (d: DocumentoCotizacionDTO, productoIdx: number, filaId: string) => {
    if (!filaId || d.extraccionId == null) return;
    try { await post(negocioId, { accion: 'asignar_producto', extraccionId: d.extraccionId, productoIdx, filaId }); toast.success('Producto asignado al ítem'); void leerCola(); }
    catch (e: any) { toast.error('No se pudo asignar', e.message); }
    finally { await cargar(true); }
  };

  const sumarComoComplemento = async (d: DocumentoCotizacionDTO, productoIdx: number, opcionId: string) => {
    if (!opcionId || d.extraccionId == null) return;
    try { await post(negocioId, { accion: 'poner_complemento', opcionId: Number(opcionId), clave: `x:${d.extraccionId}:${productoIdx}` }); toast.success('Producto sumado como complemento'); }
    catch (e: any) { toast.error('No se pudo sumar', e.message); }
    finally { await cargar(true); }
  };

  const sugerirLineasIA = async () => {
    setSugiriendo(true);
    try {
      const r = await post(negocioId, { accion: 'sugerir_lineas' });
      if (r.error) toast.error('La IA no pudo revisar los productos', r.error);
      else toast.success('Productos revisados', `${r.asignados} con su ítem · ${r.sugeridos} con sugerencia · ${r.ninguna} que no van en ningún ítem`);
    } catch (e: any) { toast.error('No se pudo sugerir', e.message); }
    finally { setSugiriendo(false); await cargar(true); void leerCola(); }
  };
  const ignorarProducto = async (d: DocumentoCotizacionDTO, productoIdx: number, ignorado: boolean) => {
    if (d.extraccionId == null) return;
    try { await post(negocioId, { accion: 'ignorar_producto', extraccionId: d.extraccionId, productoIdx, ignorado }); }
    catch (e: any) { toast.error('No se pudo guardar', e.message); }
    finally { await cargar(true); }
  };

  const confirmarModal = async () => {
    if (!modal) return;
    const { tipo, ref } = modal;
    if (!texto.trim()) { toast.error(({ descartar: 'Indica el motivo del descarte', rechazar: 'El rechazo requiere un comentario', retirar: 'Indica por qué se retira la aprobación', no_ofertar: 'Indica el motivo por el que no se oferta el ítem', anular_costo: 'Anular un costo asociado exige un comentario' })[tipo]); return; }
    setModal(null);
    if (tipo === 'descartar') await accion(Number(ref), 'descartar', { motivo: texto }, 'Opción descartada');
    else if (tipo === 'rechazar') await accion(Number(ref), 'rechazar', { comentario: texto }, 'Opción devuelta a verificada');
    else if (tipo === 'retirar') await accion(Number(ref), 'retirar_aprobacion', { motivo: texto }, 'Aprobación retirada: la opción volvió a verificada');
    else if (tipo === 'no_ofertar') await accionLinea('no_ofertar', { filaId: String(ref), motivo: texto }, 'Ítem marcado como NO OFERTADO');
    else await accionLinea('anular_costo_asociado', { id: Number(ref), comentario: texto }, 'Costo asociado anulado');
    setTexto('');
  };

  // Varias filas del costeo pueden compartir el número de ítem (caso real 2427-98-LE26: tomógrafo y notebook, ambos «#1»): se numeran 1.1, 1.2…
  const etiquetaItem = etiquetasDeItem(panel?.lineas || []);
  const lineasSinAsignar = (panel?.lineas || []).map(l => ({ id: l.filaId, label: `Ítem ${etiquetaItem.get(l.filaId)} · ${l.detalle.slice(0, 48)}` }));
  // Opciones a las que se les puede sumar un producto de OTRA cotización (accesorios de otro proveedor): con precio y sin firmar.
  const principalesParaComplemento = (panel?.lineas || []).flatMap(l => l.opciones
    .filter(o => !['descartada', 'definitiva', 'en_aprobacion', 'aprobada'].includes(o.estado) && o.producto?.precio != null)
    .map(o => ({ id: o.id, label: `Ítem ${etiquetaItem.get(l.filaId)} · ${([o.marca, o.modelo].filter(Boolean).join(' ') || o.producto?.nombre || 'opción').slice(0, 40)}` })));

  if (cargando) {
    return <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta p-10 flex items-center justify-center gap-2 text-slate-500"><Loader2 size={18} className="animate-spin" /> Cargando Auditor…</div>;
  }
  if (!panel) return <Banner variante="error" accion={{ label: 'Reintentar', onClick: () => { void cargar(); } }}>No se pudo cargar el Auditor. {errorCarga}</Banner>;
  if (panel.sinCosteo) {
    return <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta p-10 text-center text-[13px] text-slate-600">Este negocio todavía no tiene un Costeo guardado: el Auditor trabaja sobre sus ítems.</div>;
  }

  const sinLeer = panel.documentos.filter(d => !d.leido).length;
  const porResponderMoneda = panel.documentos.filter(d => d.moneda?.estado === 'pendiente').length;
  // Cotizaciones que dan precio a algún ítem pero cuyo archivo no está en la caja «Cotizaciones» de Documentos: también se muestran (no se esconde nada).
  const cotizacionesFuera = [...panel.lineas.flatMap(l => l.opciones.filter(o => o.estado !== 'descartada').flatMap(o => o.respaldos
    .filter(r => r.vigente && r.tipo !== 'ficha_tecnica' && r.documentoUrl && !panel.documentos.some(d => d.url === r.documentoUrl)).map(r => ({ r, o, l }))))
    .reduce((m, x) => { const k = x.r.documentoUrl!; const e = m.get(k) ?? { url: k, nombre: x.r.documentoNombre || 'Cotización', proveedor: x.o.proveedorRazonSocial, filas: new Set<string>() }; e.filas.add(x.l.filaId); return m.set(k, e); },
      new Map<string, { url: string; nombre: string; proveedor: string | null; filas: Set<string> }>()).values()];
  // Fichas técnicas en uso: una tarjeta por ficha y opción (la misma ficha puede respaldar dos opciones).
  const fichasCargadas = panel.lineas.flatMap(l => l.opciones.filter(o => o.estado !== 'descartada')
    .flatMap(o => o.respaldos.filter(r => r.tipo === 'ficha_tecnica' && r.vigente).map(r => ({ r, o, l }))));
  const fichasSinAsignar = panel.fichasSinAsignar ?? [];   // ?? []: un panel guardado en caché de antes de este campo
  const ocupadoGeneral = !!subiendo || leyendo.size > 0 || analizando || verificando.size > 0 || !!traiendo;
  const pendientesComparar = panel.lineas.filter(l => l.opciones.some(o => o.via === 'completa' && o.estado !== 'descartada' && o.tecnico.estado === 'NO_CORRIDO' && o.tecnico.requisitosTotal > 0 && o.respaldos.some(r => r.extraccionId != null))).length;
  // 11-dic-2026 (3017-105-LE26, 88 líneas de ferretería): enviar a aprobar de a una era un clic por línea. En lote solo van las
  // líneas con UNA opción que ya cumple todo (comparada, sin ❓ ni bloqueos de costo); con dos o más candidatas se elige a mano.
  // v2 (24-dic-2026, pedido del dueño): se envía SOLO la cotización elegida de cada ítem, y solo los ítems con la casilla marcada.
  const envioDe = (l: LineaAuditorDTO): { opcion: OpcionDTO | null; falta: string | null; aMano: boolean } | null => {
    if (l.noOfertada) return null;
    const e = elegidaDeLinea(l, tienePrecio);
    if (!e) return { opcion: null, falta: l.opciones.some(o => o.estado !== 'descartada') ? 'Elige una cotización' : 'Falta una cotización', aMano: false };
    if (['en_aprobacion', 'aprobada'].includes(e.opcion.estado)) return null;
    // Sin requisitos sacados de las bases no hay nada comparado (1945: spray por esmalte): «Marcar los listos» no las toma, se marcan una a una.
    return { opcion: e.opcion, falta: faltaParaEnviar(e.opcion), aMano: e.opcion.via !== 'liviana' && !e.opcion.tecnico.resultado };
  };
  const enviables = panel.lineas.flatMap(l => { const e = envioDe(l); return e?.opcion && !e.falta
    ? [{ filaId: l.filaId, opcionId: e.opcion.id, accion: e.opcion.estado === 'definitiva' ? 'solicitar_aprobacion' : 'firmar_y_enviar', aMano: e.aMano }] : []; });
  const marcadosParaEnviar = enviables.filter(x => paraEnviar.has(x.filaId));
  const listasParaEnviar: Array<{ filaId: string; opcionId: number; accion: string }> = uxV2 ? enviables.filter(x => !x.aMano) : panel.lineas.filter(l => !l.noOfertada).flatMap(l => {
    const elegida = l.opciones.find(o => o.estado === 'definitiva');
    // Elegida pero sin comparar (la comparación quedó desactualizada): no cuenta como «cumple».
    if (elegida) return elegida.tecnico.estado !== 'NO_CORRIDO' && (elegida.tecnico.resultado?.bloqueos.length ?? 0) === 0 && !(elegida.verificacion?.bloqueos.length) ? [{ filaId: l.filaId, opcionId: elegida.id, accion: 'solicitar_aprobacion' }] : [];
    if (l.opcionDefinitivaId != null) return [];
    const listas = l.opciones.filter(o => ['tanteo', 'formalizada', 'verificada'].includes(o.estado) && !motivoNoFirmable(o) && !precioPendiente(o)
      // Sin requisitos sacados de las bases no hay nada comparado: en 1945 eran justo las de pintura (spray por esmalte, galón por tarro de 1 L): van a mano.
      && (o.via === 'liviana' || (!!o.tecnico.resultado && o.tecnico.resultado.bloqueos.length === 0)));
    return listas.length === 1 ? [{ filaId: l.filaId, opcionId: listas[0].id, accion: 'firmar_y_enviar' }] : [];
  });
  const enviarListasAAprobar = async () => {
    const envios = uxV2 ? marcadosParaEnviar : listasParaEnviar;
    const total = envios.length;
    if (!total) return;
    const lista = costosLejosDelCosteo(envios.map(p => p.opcionId));
    const sinFicha = envios.filter(p => !panel.lineas.some(l => l.opciones.some(o => o.id === p.opcionId && o.respaldos.some(x => x.vigente && x.tipo === 'ficha_tecnica')))).length;
    // Qué se manda, ítem por ítem: el precio y la ficha de la cotización elegida.
    const detalle = !uxV2 ? undefined : envios.map(p => {
      const o = panel.lineas.flatMap(l => l.opciones).find(x => x.id === p.opcionId)!;
      const ficha = o.respaldos.filter(x => x.vigente && x.tipo === 'ficha_tecnica').map(x => x.documentoNombre).join(', ');
      return `Ítem ${etiquetaItem.get(p.filaId)} · ${nombreDeQuienCotiza(o)} · ${fmtCLP(precioDeOpcion(o).neto)} · ${ficha ? `ficha: ${ficha}` : 'sin ficha técnica'}`;
    });
    const si = await confirmar(lista.length ? { ...avisoCosto, lista, confirmarLabel: `${puedeAprobar ? 'Aprobar' : 'Enviar'} ${total} igual` } : {
      titulo: puedeAprobar ? `¿Aprobar ${total} ítem${total === 1 ? '' : 's'}?` : `¿Enviar a aprobar ${total} ítem${total === 1 ? '' : 's'}?`,
      mensaje: uxV2 ? `Va el precio y las especificaciones técnicas de la cotización que elegiste en cada ítem.${sinFicha ? ` ${sinFicha === 1 ? '1 ítem va' : `${sinFicha} ítems van`} sin ficha técnica.` : ''}`
        : 'Solo van los ítems cuya opción se comparó contra las bases, cumple todo y tiene el precio confirmado. Las que no cumplen, no tienen requisitos que comparar o tienen más de una opción quedan para revisarlas a mano.',
      lista: detalle,
      confirmarLabel: puedeAprobar ? `Aprobar ${total}` : `Enviar ${total}`,
    });
    if (!si) return;
    let bien = 0; const errores: string[] = [];
    for (const [i, p] of envios.entries()) {
      setEnviandoLote({ actual: i + 1, total });
      try {
        const r = await post(negocioId, { accion: p.accion, opcionId: p.opcionId });
        // Una opción ya elegida pasa a «en aprobación»: si quien envía es EM, la aprueba en el mismo paso (como «Aprobar» de una opción).
        if (p.accion === 'solicitar_aprobacion' && puedeAprobar && !r.aprobada) await post(negocioId, { accion: 'aprobar', opcionId: p.opcionId });
        bien++;
      } catch (e: any) { errores.push(e.message); }
    }
    setEnviandoLote(null); setParaEnviar(new Set());
    const ok = `${bien} ítem${bien === 1 ? '' : 's'} ${puedeAprobar ? 'aprobado' : 'enviado'}${bien === 1 ? '' : 's'}${puedeAprobar ? '' : ' a aprobar'}`;
    if (errores.length) toast.error(`${ok}, ${errores.length} con problema`, errores[0]); else toast.success(ok);
    await cargar(true);
  };
  const recorrido = recorridoAuditor(panel, puedeAprobar, listasParaEnviar.length);
  // Qué está corriendo, dicho junto al «Siguiente paso»: el detalle por archivo vive en un bloque plegado y el botón apagado no decía por qué.
  const leidos = trabajo.filter(t => t.fase === 'listo' || t.fase === 'error').length;
  const enCursoAhora = trabajo.length > leidos ? `Leyendo cotizaciones: ${leidos} de ${trabajo.length} listas. No cierres esta página.`
    : verificando.size > 0 && recorrido.accion.tipo !== 'comparar' ? `Comparando ${avanceComparar && avanceComparar.total > 1 ? `las demás cotizaciones: ${avanceComparar.hechos} de ${avanceComparar.total}` : 'una cotización con las bases'}. El botón se activa al terminar.`
    : avancePrecios ? `Revisando precios: ${avancePrecios.hechos} de ${avancePrecios.total}. Puedes seguir mientras tanto.` : null;

  const sinLineaTodos = panel.documentos.flatMap(d => d.productos.filter(p => !p.filaId && !p.complementoDe && !p.esCargo && p.precioDocumento != null).map(p => ({ d, p })));   // lo sumado como complemento ya tiene dueño
  const productosSinLinea = sinLineaTodos.filter(({ p }) => !p.noCorresponde);          // los que siguen esperando una decisión
  const productosSobrantes = sinLineaTodos.filter(({ p }) => !!p.noCorresponde);        // cotizados de más: no van en ninguna línea
  const resumenDeLinea = new Map(resumenLicitacion(lineasParaResumen(panel), panel.presupuesto?.neto ?? null).filas.map(f => [f.filaId, f]));
  // Ítems que se ofertan y no tienen ningún precio (18-dic-2026, pedido del dueño): se avisa cuáles para que no se vayan sin cotizar.
  const sinCotizar = panel.lineas.filter(l => !l.noOfertada && !l.opciones.some(o => o.estado !== 'descartada' && (o.producto?.precio != null || o.producto?.otraMoneda)));
  // Desde el resumen se salta a la línea: queda elegida y la pantalla baja hasta el detalle.
  const irALinea = (filaId: string) => {
    setVista('items');
    setLineaSel(filaId);
    setDetalleMovil(true);
    setPestanaLinea(uxV2 ? 'precios' : 'cotizado');
    setTimeout(() => document.getElementById('lineas-auditor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  const verFichasSinItem = () => {
    irAVista('fichas');
    setCotizacionesAbierto(true);
    setTimeout(() => document.getElementById('documentos-auditor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  // Estado de una línea en una palabra (lista de líneas): firmada/aprobada, cumple, falta dato, sin comparar…
  const estadoDeLinea = (l: LineaAuditorDTO): { color: string; texto: string; costo?: number | null } => {
    const vivas = l.opciones.filter(o => o.estado !== 'descartada');
    const activas = l.opcionElegidaId ? vivas.filter(o => o.id === l.opcionElegidaId) : vivas;   // con una elegida, el estado del ítem es el de esa
    if (l.noOfertada) return { color: 'bg-slate-400', texto: 'No ofertado' };
    const def = l.opciones.find(o => o.id === l.opcionDefinitivaId);
    if (def) return { color: def.estado === 'aprobada' ? 'bg-emerald-600' : 'bg-teal-600', texto: def.estado === 'aprobada' ? 'Aprobada' : def.estado === 'en_aprobacion' ? 'En aprobación' : 'Elegida' };
    if (uxV2 && vivas.length > 1 && !elegidaDeLinea(l, tienePrecio)) return { color: 'bg-amber-500', texto: `${vivas.length} cotizaciones: elige una` };
    const f = resumenDeLinea.get(l.filaId);
    if (!f?.mejor) {
      if (!activas.length) return { color: 'bg-slate-300', texto: 'Sin cotización' };
      // Aunque aún no se compare, la lista dice que la línea YA tiene cotización y a cuánto: el neto verificado, o lo que dice el documento.
      const precios = activas.map(o => o.verificacion?.costoNetoUnitario ?? o.producto?.precio ?? null).filter((x): x is number => x != null);
      const cotizado = precios.length ? Math.min(...precios) : null;
      const otra = cotizado == null ? activas.find(o => o.producto?.otraMoneda)?.producto?.otraMoneda : null;
      if (otra) return { color: 'bg-amber-500', texto: `Cotizada en ${nombreMoneda(otra.moneda)}` };
      const nunca = activas.some(porComparar) && !activas.some(o => o.tecnico.resultado);
      if (!nunca && activas.some(precioPendiente)) return { color: 'bg-amber-500', texto: 'Falta confirmar el precio', costo: cotizado };
      return { color: nunca ? 'bg-amber-500' : 'bg-slate-400', texto: nunca ? (activas.some(conFicha) ? 'Cotizada · sin comparar' : 'Cotizada · falta la ficha') : 'Cotizada · ninguna cumple', costo: cotizado };
    }
    const abiertos = (l.opciones.find(o => o.id === f.mejor!.opcionId)?.tecnico.resultado?.filas ?? []).filter(x => estadoVisible(x) !== 'CUMPLE').length;
    const falta = !abiertos ? 'Falta dato' : abiertos === 1 ? '1 requisito por confirmar' : `${abiertos} requisitos por confirmar`;
    return { color: f.faltaDato ? 'bg-amber-500' : 'bg-emerald-600', texto: f.faltaDato ? falta : 'Cumple', costo: f.mejor.costoUnitNeto };
  };
  // En qué grupo de la lista cae cada ítem (filtros «Sin cotizar · Por revisar · Listos» y el aviso de la pestaña Ítems).
  const idsSinCotizar = new Set(sinCotizar.map(l => l.filaId));
  const grupoDe = (l: LineaAuditorDTO) => l.noOfertada ? null : idsSinCotizar.has(l.filaId) ? 'sinCotizar' as const
    : ['Aprobada', 'En aprobación', 'Elegida', 'Cumple'].includes(estadoDeLinea(l).texto) ? 'listos' as const : 'revisar' as const;
  // La cotización que representa al ítem frente al costeo: la elegida; si no hay, la mejor del resumen; si tampoco, la más barata.
  const cotizadoDeLinea = (l: LineaAuditorDTO) => {
    const conPrecio = l.opciones.filter(o => o.estado !== 'descartada').map(o => ({ o, ...precioDeOpcion(o) })).filter(x => x.neto != null || x.documento != null)
      .sort((a, b) => (a.neto ?? Infinity) - (b.neto ?? Infinity));
    const mejor = resumenDeLinea.get(l.filaId)?.mejor;
    const elegida = conPrecio.find(x => x.o.id === (l.opcionDefinitivaId ?? l.opcionElegidaId)), sugerida = conPrecio.find(x => x.o.id === mejor?.opcionId);
    const x = elegida ?? sugerida ?? conPrecio[0];
    if (!x) return null;
    return { ...x, cual: elegida ? 'la elegida' : conPrecio.length === 1 ? 'la única' : sugerida && !resumenDeLinea.get(l.filaId)?.faltaDato ? 'la más barata que cumple' : x === conPrecio[0] ? 'la más barata' : 'la más barata sin incumplimientos' };
  };
  // Lo que va dentro de una línea: acciones de la línea y su cuadro (la vista elegida, o todo junto al imprimir).
  const contenidoLinea = (l: LineaAuditorDTO, vista: 'cotizado' | 'ficha' | 'avanzado' | 'todo') => (
    <>
      {l.noOfertada && <p className="text-[13px] text-slate-600 mb-2">No se oferta: {l.motivoNoOfertada}</p>}
      <div className="flex items-center gap-2 flex-wrap mb-3">
        {(() => {
          const comparables = l.opciones.filter(o => o.via === 'completa' && o.tecnico.requisitosTotal > 0 && ['tanteo', 'formalizada', 'verificada', 'definitiva'].includes(o.estado) && o.respaldos.some(r => r.extraccionId != null));
          if (!comparables.length || l.noOfertada) return null;
          if (uxV2 && vista === 'ficha' && comparables.every(o => o.tecnico.resultado)) return null;   // «Volver a comparar» ya está en Cotizaciones
          const ocupada = comparables.some(o => verificando.has(o.id));
          return (
            <button data-no-pdf onClick={() => verificarTecnico(comparables[0].id)} disabled={ocupada}
              title="Compara todas las opciones de este ítem contra sus requisitos (una sola consulta a la IA, tarda 1-3 minutos)"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[13px] font-semibold hover:bg-teal-800 disabled:opacity-60">
              {ocupada ? <><Loader2 size={13} className="animate-spin" /> Comparando… (1-3 min)</> : l.opciones.some(o => o.tecnico.resultado) ? 'Volver a comparar el ítem' : 'Comparar el ítem'}
            </button>
          );
        })()}
        {(() => {
          // Otra alternativa para la línea (otro proveedor o modelo, por link, ficha o a mano). Solo hace falta para comparar alternativas
          // o si la línea no tiene cotización: con opciones ya cargadas queda como un botón chico que abre el recuadro.
          const conOpciones = l.opciones.some(o => o.estado !== 'descartada');
          const abiertoAgregar = !conOpciones || agregarEn.has(l.filaId);
          return <>
            {conOpciones && !l.noOfertada && (
              <button data-no-pdf onClick={() => setAgregarEn(prev => { const s = new Set(prev); if (s.has(l.filaId)) s.delete(l.filaId); else s.add(l.filaId); return s; })}
                title="Sumar otra alternativa (otro proveedor o modelo) para compararla: con su link, su ficha técnica o marca y modelo"
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 text-[13px] font-medium text-slate-700 hover:bg-zinc-50">
                {abiertoAgregar ? '✕ Cerrar' : '＋ Otra opción'}
              </button>
            )}
            {l.noOfertada
              ? <button data-no-pdf onClick={() => accionLinea('reofertar', { filaId: l.filaId }, 'El ítem vuelve a ofertarse')} className="text-[12.5px] font-semibold text-teal-700 hover:underline">Volver a ofertar</button>
              : <button data-no-pdf onClick={() => { setTexto(''); setModal({ tipo: 'no_ofertar', ref: l.filaId }); }} className="text-[12.5px] font-semibold text-slate-600 hover:text-red-600">No ofertar este ítem</button>}
            {abiertoAgregar && !l.noOfertada && (
              <div data-no-pdf className="basis-full mt-1 rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 py-2.5">
                <p className="text-[13px] font-medium text-slate-700">{conOpciones ? 'Agregar otra opción para comparar' : 'Este ítem todavía no tiene cotización'}</p>
                <p className="text-[12.5px] text-slate-600 mb-2">Lo ideal es la cotización del proveedor (súbela en «Cotizaciones»). Si no la tienes, con el link del producto o su ficha técnica igual se compara lo técnico; el precio del link queda como tanteo.</p>
                <div className="flex items-start gap-x-6 gap-y-2 flex-wrap">
                  <AgregarLink filaId={l.filaId} ocupado={agregandoLink === l.filaId} onAgregar={agregarLink} />
                  <OpcionSinLink filaId={l.filaId} ocupadoFicha={subiendoFicha.has(`l${l.filaId}`)} onCrear={crearOpcionManual} onSubirFicha={(f) => subirFichas(f, { filaId: l.filaId })} />
                </div>
              </div>
            )}
          </>;
        })()}
      </div>
      {l.opciones.length === 0 ? (
        <p className="text-[13px] text-slate-600">Este ítem todavía no tiene productos.{l.links.length > 0 && <> Link de referencia del costeo: <a href={l.links[0]} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline inline-flex items-center gap-0.5">abrir <ExternalLink size={10} /></a></>}</p>
      ) : (
        <CuadroLinea opcionVista={opcionVista} onOpcionVista={setOpcionVista} negocioId={negocioId} linea={l} vista={vista} onIrAFicha={() => setPestanaLinea('ficha')} onVerificarSolo={id => verificarTecnico(id, true)} ocupado={ocupado} accionEnCurso={accionEnCurso} onFotoFicha={subirFotoFicha} verificando={verificando} onVerificar={verificarTecnico} puedeAprobar={puedeAprobar}
          subiendoFicha={subiendoFicha} onSubirFicha={(opcionId, f, origen) => subirFichas(f, { opcionId }, origen)} onRespaldarCelda={respaldarCelda}
          buscandoMercado={buscandoMercado} onMercado={buscarMercado} verificandoCosto={verificandoCosto} onCostoIA={(id) => verificarCostoIA(id)}
          onAccion={accion} onModal={(tipo, opcionId) => { setTexto(''); setModal({ tipo, ref: opcionId }); }} />
      )}
    </>
  );
  // Destino de una ficha nueva (pestaña Fichas técnicas): si no se elige, el sistema busca la opción de cada una.
  const destinoFichaEfectivo = destinoFicha || 'auto';
  const subirFichasAlDestino = (fs: File[]) => { const ref = refDestinoFicha(destinoFichaEfectivo); if (ref) subirFichas(fs, ref); else subirFichasEnCola(fs); };
  const cotAbierta = cotizacionesAbierto || imprimir || uxV2;
  const ver = (v: VistaAuditor) => imprimir || !uxV2 || vista === v;   // v2 muestra una pestaña a la vez; el PDF y el diseño anterior, todo
  const msgAbierto = mensajesAbierto || imprimir;
  const msgAbiertos = imprimir ? new Set(panel.mensajes.map(m => m.opcionIds.join('-'))) : mensajesAbiertos;

  return (
    <ImprimirCtx.Provider value={imprimir}>
    <div className={uxV2 ? 'flex flex-col gap-3' : 'space-y-4'} data-auditor-panel data-auditor-listo="1">
      {/* ── Encabezado: lo esencial y las acciones de la pantalla ── */}
      <div className="@container">
      <div className={`bg-white dark:bg-slate-900 border border-linea ${uxV2 ? 'rounded-lg p-3' : 'rounded-2xl shadow-tarjeta p-5'}`}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-3">
          {!uxV2 && <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500"><FileText size={18} /></span>}
          <div>
          {!uxV2 && <h2 className="text-[17px] font-semibold tracking-tight text-zinc-900">Auditor</h2>}
          <p className="text-[13px] text-slate-600">
            {recorrido.total} ítem{recorrido.total === 1 ? '' : 's'} a ofertar{panel.lineas.length > recorrido.total ? ` · ${panel.lineas.length - recorrido.total} no ofertado${panel.lineas.length - recorrido.total === 1 ? '' : 's'}` : ''}
          </p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2 text-[12.5px]">
          <button data-no-pdf onClick={copiarInforme} disabled={exportando !== null} title="Copiar TODO el contenido del Auditor como texto (con todo desplegado)"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 font-semibold hover:bg-zinc-50 disabled:opacity-50">
            {exportando === 'copiar' ? <Loader2 size={13} className="animate-spin" /> : <Copy size={13} />} Copiar todo
          </button>
          <button data-no-pdf onClick={descargarInformePdf} disabled={exportando !== null} title="Descargar TODO el contenido del Auditor en PDF (con todo desplegado)"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 font-semibold hover:bg-zinc-50 disabled:opacity-50">
            {exportando === 'pdf' ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} PDF
          </button>
          <button data-no-pdf onClick={() => cargar(true)} className="text-slate-500 hover:text-zinc-700" title="Actualizar"><Refresh size={16} /></button>
        </div>
      </div>
      {recorrido.total > 0 && (<>
        {/* Recorrido del Auditor: cada paso cuenta líneas a ofertar; el primero sin terminar es el que toca */}
        <details open={imprimir} className="mt-3 group">
        <summary data-no-pdf className="cursor-pointer text-[13px] text-slate-600 hover:text-teal-700 select-none">
          Paso {Math.min(recorrido.actual + 1, 5)} de 5 · <span className="underline">ver todos los pasos</span>
        </summary>
        <ol className="mt-3 grid grid-cols-2 @xl:grid-cols-5 gap-x-3 gap-y-3">
          {recorrido.pasos.map((p, i) => {
            const hecho = p.hechas >= recorrido.total, actual = i === recorrido.actual;
            return (
              <li key={p.titulo} aria-current={actual ? 'step' : undefined}>
                <div className={`h-1.5 rounded-full ${hecho ? 'bg-teal-600' : actual ? 'bg-amber-500' : 'bg-zinc-200'}`} />
                <p className={`mt-1.5 text-[13px] font-medium ${actual ? 'text-slate-900' : 'text-slate-600'}`}>{i + 1} · {p.titulo}</p>
                <p className={`text-xs tabular-nums ${hecho ? 'text-teal-700' : 'text-slate-600'}`}>{hecho ? '✓ ' : ''}{p.hechas} de {recorrido.total}</p>
              </li>
            );
          })}
          <li aria-current={recorrido.actual === recorrido.pasos.length ? 'step' : undefined}>
            <div className={`h-1.5 rounded-full ${recorrido.actual === recorrido.pasos.length ? 'bg-teal-600' : 'bg-zinc-200'}`} />
            <p className={`mt-1.5 text-[13px] font-medium ${recorrido.actual === recorrido.pasos.length ? 'text-slate-900' : 'text-slate-600'}`}>5 · Pre-postulación</p>
            <p className="text-xs text-slate-600">{recorrido.actual === recorrido.pasos.length ? 'lista para seguir' : 'al aprobar todo'}</p>
          </li>
        </ol>
        </details>
        <div data-no-pdf className={`${uxV2 ? 'mt-2 pt-2' : 'mt-4 pt-3'} border-t border-zinc-100 flex flex-wrap items-center gap-3`}>
          <div className="min-w-[16rem] flex-1">
            <p className="text-xs text-slate-600">Siguiente paso</p>
            <p className="text-[13px] font-medium text-slate-800">{recorrido.texto}</p>
            {enCursoAhora && <p role="status" className="mt-1 flex items-center gap-1.5 text-[13px] text-teal-800"><Loader2 size={13} className="shrink-0 animate-spin" />{enCursoAhora}</p>}
          </div>
          {(() => {
            const primario = 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[13px] font-semibold hover:bg-teal-800 disabled:opacity-50';
            const secundario = 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 text-[13px] font-semibold hover:bg-zinc-50 disabled:opacity-50';
            const girando = ocupadoGeneral ? <Loader2 size={13} className="animate-spin" /> : null;
            switch (recorrido.accion.tipo) {
              case 'subir': return <>
                {(panel.linksPendientes?.length ?? 0) > 0 && <button onClick={traerLinksDelCosteo} disabled={ocupadoGeneral} className={secundario}><Escanear size={13} /> Traer {panel.linksPendientes.length} link{panel.linksPendientes.length === 1 ? '' : 's'} del costeo</button>}
                {!(uxV2 && vista === 'cotizaciones') && <button onClick={() => inputCotRef.current?.click()} disabled={ocupadoGeneral} className={primario}>{girando ?? <Upload size={13} />} Subir cotizaciones</button>}
              </>;
              case 'comparar': return pendientesComparar > 0
                ? <button onClick={verificarTodoTecnico} disabled={ocupadoGeneral} className={primario}>{girando}{verificando.size > 0 ? (avanceComparar && avanceComparar.total > 1 ? `Comparando… ${avanceComparar.hechos} de ${avanceComparar.total}` : 'Comparando…') : `Comparar ${pendientesComparar === 1 ? 'el ítem pendiente' : `los ${pendientesComparar} ítems pendientes`}`}</button>
                : <button onClick={() => irALinea(recorrido.accion.filaId!)} className={primario}>Abrir el ítem {etiquetaItem.get(recorrido.accion.filaId!)}</button>;
              case 'lote': return uxV2 ? <button onClick={() => { irAVista('items'); setDetalleMovil(false); setParaEnviar(new Set(listasParaEnviar.map(x => x.filaId))); setTimeout(() => document.getElementById('lineas-auditor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); }} disabled={!!enviandoLote || ocupadoGeneral} className={primario}>{listasParaEnviar.length === 1 ? 'Marcar el ítem listo' : `Marcar los ${listasParaEnviar.length} ítems listos`}</button> : <button onClick={enviarListasAAprobar} disabled={!!enviandoLote || ocupadoGeneral} className={primario}>{enviandoLote ? <><Loader2 size={13} className="animate-spin" /> {puedeAprobar ? 'Aprobando' : 'Enviando'} {enviandoLote.actual} de {enviandoLote.total}…</> : `${puedeAprobar ? 'Aprobar' : 'Enviar a aprobar'} los ${listasParaEnviar.length} ítems que cumplen`}</button>;
              case 'asignar_fichas': return <button onClick={verFichasSinItem} className={primario}>Ver {fichasSinAsignar.length === 1 ? 'la ficha' : `las ${fichasSinAsignar.length} fichas`}</button>;
              case 'fichas': return <>
                <button onClick={() => irALinea(recorrido.accion.filaId!)} className={secundario}>Ver el ítem {etiquetaItem.get(recorrido.accion.filaId!)}</button>
                {!(uxV2 && vista === 'fichas') && <label className={`${primario} cursor-pointer ${subiendoCola || colaPendiente ? 'pointer-events-none opacity-50' : ''}`}>
                  {subiendoCola || colaPendiente ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} {subiendoCola || colaPendiente ? 'Revisando fichas…' : 'Subir fichas'}
                  <input type="file" multiple accept={ACCEPT_FICHA} className="sr-only" onChange={e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) subirFichasEnCola(fs); }} />
                </label>}
              </>;
              case 'linea': return <button onClick={() => irALinea(recorrido.accion.filaId!)} className={primario}>Abrir el ítem {etiquetaItem.get(recorrido.accion.filaId!)}</button>;
              case 'prepostulacion': return onIrAPrePostulacion ? <button onClick={onIrAPrePostulacion} className={primario}>Ir a Pre-postulación</button> : null;
              default: return null;
            }
          })()}
        </div>
      </>)}
      </div>
      </div>

      {panel.bloqueoCosteo && !imprimir && (
        <div data-no-pdf className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13.5px] text-amber-900">
          <Alerta size={16} className="shrink-0 text-amber-700" />
          <span className="min-w-0 flex-1">{panel.bloqueoCosteo}</span>
          <a href={`/negocios/${negocioId}/costeo`} className="rounded-lg bg-amber-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-amber-700">Ir al Costeo</a>
        </div>
      )}

      {/* ── Solo el EM: lo que espera su decisión en ESTE negocio, con los botones ahí mismo (también está en Aprobaciones, junto a los demás negocios) ── */}
      {puedeAprobar && !imprimir && (
        <EsperanAlEM panel={panel} etiquetaItem={etiquetaItem} ocupado={resolviendoEM} onIrALinea={irALinea}
          onAprobar={aprobarOpcionesEM} onRechazar={id => { setTexto(''); setModal({ tipo: 'rechazar', ref: id }); }} onAceptar={aceptarRequisitosEM} />
      )}

      {/* Los selectores de archivo viven fuera de las pestañas: el «Siguiente paso» los abre estés donde estés. */}
      <input ref={inputCotRef} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv" className="hidden"
        onChange={e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) subirCotizaciones(fs); }} />
      {uxV2 && !imprimir && (() => {
        const porRevisar = panel.lineas.filter(l => grupoDe(l) === 'revisar').length, fichasN = fichasCargadas.length + fichasSinAsignar.length;
        const ofertadas = panel.lineas.filter(l => !l.noOfertada).length;
        const aviso = (falta: string | false, bien: string) => falta ? { sub: falta, punto: 'bg-amber-500' } : { sub: bien, punto: 'bg-emerald-600' };
        const gris = (sub: string) => ({ sub, punto: 'bg-slate-300' });
        return (
          <div data-no-pdf className="mt-1"><TabsV2 aria="Partes del Auditor" valor={vista} onCambio={irAVista} items={[
            { key: 'items' as const, label: 'Ítems', count: panel.lineas.length, ...aviso(sinCotizar.length ? `${sinCotizar.length} sin cotizar` : porRevisar > 0 && `${porRevisar} por revisar`, 'todos listos') },
            { key: 'cotizaciones' as const, label: 'Cotizaciones', count: panel.documentos.length + cotizacionesFuera.length, ...(!panel.documentos.length && !cotizacionesFuera.length ? gris('ninguna todavía') : aviso(sinLeer ? `${sinLeer} sin leer` : porResponderMoneda ? `${porResponderMoneda} en otra moneda, por responder` : productosSinLinea.length > 0 && `${productosSinLinea.length} producto${productosSinLinea.length === 1 ? '' : 's'} sin ítem`, 'todo leído')) },
            { key: 'fichas' as const, label: 'Fichas técnicas', count: fichasN, ...(!fichasN ? gris('ninguna todavía') : aviso(fichasSinAsignar.length > 0 && `${fichasSinAsignar.length} sin asignar`, 'todas asignadas')) },
            { key: 'costos' as const, label: 'Costos', ...gris(`${ofertadas - sinCotizar.length} de ${ofertadas} ítems con precio`) },
          ]} /></div>
        );
      })()}

      {/* ── La plata: tope, precio, costo y lo cotizado, antes que los documentos ── */}
      {ver('costos') && <ResumenLicitacionCard panel={panel} etiquetaItem={etiquetaItem} onIrALinea={irALinea} />}

      {/* ── Documentos sin línea (Prompt 4 v3.0, salida 3): lo que se leyó pero no se sabe a qué línea va. Primero, porque espera una decisión. ── */}
      {ver('cotizaciones') && !imprimir && panel.documentos.some(d => d.moneda?.estado === 'pendiente') && <div data-no-pdf>
        {panel.documentos.filter(d => d.moneda?.estado === 'pendiente').map(d => <PreguntaMoneda key={d.documentoId} d={d} conNombre ocupado={leyendo.has(d.url)} onResponder={responderMoneda} />)}
      </div>}

      {ver('cotizaciones') && productosSinLinea.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 px-5 py-3.5">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-[13.5px] font-semibold text-amber-900">Productos sin ítem ({productosSinLinea.length})</p>
              <span className="text-[12.5px] text-amber-800/80">— cotizados por un proveedor pero no se sabe a qué ítem van. La IA los revisa sola al leer la cotización.</span>
              <button data-no-pdf onClick={sugerirLineasIA} disabled={sugiriendo}
                className="ml-auto flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-600 text-white text-[12.5px] font-semibold hover:bg-amber-700 disabled:opacity-60">
                {sugiriendo ? <><Loader2 size={12} className="animate-spin" /> Revisando…</> : <><Escanear size={12} /> Revisar con IA</>}
              </button>
            </div>
            <ul className="mt-2 space-y-2">
              {(uxV2 ? Object.values(productosSinLinea.reduce((m, x) => { (m[x.d.documentoId] ||= []).push(x); return m; }, {} as Record<number, typeof productosSinLinea>)) : [productosSinLinea]).map(grupo => { const cuerpo = grupo.map(({ d, p }) => {
                const linea = p.sugerencia ? panel.lineas.find(l => l.filaId === p.sugerencia!.filaId) : null;
                return (
                  <li key={`${d.documentoId}-${p.idx}`} className="text-[13px] text-zinc-700">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-zinc-900">{p.nombre}</span>
                      {(() => { const x = p.precio != null ? netoYConIva(p.precio, p.iva) : null; return x?.neto != null
                        ? <span className="tabular-nums text-slate-600"><b className="font-semibold text-slate-900">{fmtCLP(x.neto)} neto</b> · {fmtCLP(x.conIva)} con IVA</span>
                        : <span className="tabular-nums text-slate-600">{p.otraMoneda ? `${enMoneda(p.otraMoneda.moneda, p.otraMoneda.precio)} · sin pasar a pesos` : <>{fmtCLP(p.precio)}{p.precio != null && ' · no dice si lleva IVA'}</>}</span>; })()}
                      <span className="text-slate-500 text-xs">de {d.proveedor || d.nombre}</span>
                      <select defaultValue="" onChange={e => asignar(d, p.idx, e.target.value)} className="ml-auto text-[12.5px] border border-amber-300 rounded-md px-1.5 py-0.5 bg-white text-zinc-700">
                        <option value="">Asignar al ítem…</option>
                        {lineasSinAsignar.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                      </select>
                      {principalesParaComplemento.length > 0 && (
                        <select data-no-pdf defaultValue="" onChange={e => sumarComoComplemento(d, p.idx, e.target.value)} title="Es un accesorio que va junto a un producto cotizado: su costo se suma al de esa opción (no compite)"
                          className="text-[12.5px] border border-teal-300 rounded-md px-1.5 py-0.5 bg-white text-zinc-700">
                          <option value="">＋ Sumar como complemento de…</option>
                          {principalesParaComplemento.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                      )}
                      <button data-no-pdf onClick={() => ignorarProducto(d, p.idx, true)} title="Es un producto cotizado de más (accesorio, otra capacidad…): sale de esta lista"
                        className="text-xs text-slate-600 hover:text-red-600 underline">No va en ningún ítem</button>
                    </div>
                    {p.sugerencia && linea && (
                      <div className="mt-1 ml-0 flex items-center gap-2 flex-wrap rounded-md bg-white/70 border border-amber-200 px-2 py-1">
                        <span className="text-[12.5px]">🤖 La IA cree que va en el <b>ítem {p.sugerencia.item}</b>{p.sugerencia.motivo ? <span className="text-slate-600"> — {p.sugerencia.motivo}</span> : null}</span>
                        <button data-no-pdf onClick={() => asignar(d, p.idx, p.sugerencia!.filaId)} className="ml-auto px-2 py-0.5 rounded bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700">Aceptar</button>
                      </div>
                    )}
                  </li>
                );
              });
              if (!uxV2) return cuerpo;
              const d0 = grupo[0].d;
              return (
                <li key={d0.documentoId}>
                  <details open className="group rounded-lg border border-amber-200 bg-white/70">
                    <summary className="flex cursor-pointer select-none list-none items-center gap-2 px-3 py-2 text-[13px] [&::-webkit-details-marker]:hidden">
                      <span className="font-semibold text-amber-900">{d0.proveedor || d0.nombre}</span>
                      <span className="text-slate-700">· {grupo.length} producto{grupo.length === 1 ? '' : 's'} sin ítem</span>
                      <span className="ml-auto text-xs text-teal-700 group-open:hidden">Revisar</span>
                    </summary>
                    <ul className="space-y-2 border-t border-amber-100 px-3 py-2">{cuerpo}</ul>
                  </details>
                </li>
              );
              })}
            </ul>
        </div>
      )}

      {/* ── 1 · Cotizaciones: una fila por archivo; al abrirla se ve y se corrige todo lo de esa cotización ── */}
      {(ver('cotizaciones') || ver('fichas')) && <div id="documentos-auditor"
        onDragOver={e => { if (!subiendo && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setArrastrando(true); } }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setArrastrando(false); }}
        onDrop={e => {
          e.preventDefault(); setArrastrando(false);
          if (subiendo || !e.dataTransfer.files.length) return;
          if (pestanaDocs === 'fichas') { subirFichasAlDestino(Array.from(e.dataTransfer.files)); }
          else subirCotizaciones(Array.from(e.dataTransfer.files));
        }}
        className={`scroll-mt-32 bg-white rounded-2xl border overflow-hidden transition-colors ${arrastrando ? 'border-teal-400 ring-2 ring-teal-200 bg-teal-50/40' : 'border-zinc-200'}`}>
        <div className="px-5 py-3.5 flex items-center gap-x-3 gap-y-2 flex-wrap">
          {uxV2 ? (
            <div className="min-w-0 flex-1 basis-80">
              <h3 className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100">{pestanaDocs === 'fichas' ? 'Fichas técnicas' : 'Cotizaciones de los proveedores'}</h3>
              <p className="mt-0.5 text-[13px] text-tinta-2 dark:text-slate-400">{pestanaDocs === 'fichas'
                ? 'Súbelas todas juntas. Cada ficha busca su ítem y se compara con lo que piden las bases. Puedes cerrar la página: sigue sola.'
                : 'Súbelas todas juntas. Se leen solas y cada producto va a su ítem; lo que no calce queda aquí para que lo asignes. No cierres la página mientras se leen.'}</p>
            </div>
          ) : (<>
          <button onClick={() => setCotizacionesAbierto(v => !v)} className="flex items-center gap-2 text-left min-w-0" title={cotAbierta ? 'Esconder' : 'Mostrar'}>
            {cotAbierta ? <ChevronDown size={14} className="text-slate-500 shrink-0" /> : <ChevronRight size={14} className="text-slate-500 shrink-0" />}
            <FileText size={16} className="text-amber-600 shrink-0" />
            <h3 className="text-[13.5px] font-medium text-zinc-900 whitespace-nowrap">1 · Documentos del proveedor</h3>
          </button>
          <div role="tablist" className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 text-[13px]">
            {([['cotizaciones', 'Cotizaciones · precio', panel.documentos.length], ['fichas', 'Fichas · ¿cumple?', fichasCargadas.length + fichasSinAsignar.length]] as const).map(([k, label, n]) => (
              <button key={k} role="tab" aria-selected={pestanaDocs === k} onClick={() => { setPestanaDocs(k); setCotizacionesAbierto(true); }}
                className={`px-2.5 py-1 rounded-md font-medium ${pestanaDocs === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
                {label} <span className="tabular-nums text-slate-500">{n}</span>
              </button>
            ))}
          </div>
          {pestanaDocs === 'cotizaciones' && <span className="text-[12.5px] text-slate-600">
            {panel.documentos.length} archivo{panel.documentos.length === 1 ? '' : 's'}
            {sinLeer > 0 && <> · <b className="text-amber-700">{sinLeer} sin leer</b></>}
            {productosSinLinea.length > 0 && <> · <b className="text-amber-700">{productosSinLinea.length} producto{productosSinLinea.length === 1 ? '' : 's'} sin ítem</b></>}
            {sinLeer === 0 && productosSinLinea.length === 0 && panel.documentos.length > 0 && <> · <span className="text-emerald-700">{productosSobrantes.length ? 'todo leído' : 'todo leído y con su ítem'}</span></>}
            {productosSobrantes.length > 0 && <> · {productosSobrantes.length} no va{productosSobrantes.length === 1 ? '' : 'n'} en ningún ítem</>}
          </span>}
          </>)}
          {pestanaDocs === 'fichas' ? (
            <div className="ml-auto flex items-center gap-2 flex-wrap">
              {/* Por defecto cada ficha busca sola su ítem; elegir el ítem a mano queda escondido para quien lo necesite. */}
              {destinoManual ? (
                <select value={destinoFichaEfectivo} onChange={e => setDestinoFicha(e.target.value)} aria-label="Ítem de la ficha" className="max-w-[300px] rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[13px] text-slate-700">
                  <option value="auto">Que la ficha busque su ítem sola</option>
                  <OpcionesDestinoFicha panel={panel} etiquetaItem={etiquetaItem} />
                </select>
              ) : (
                <button data-no-pdf onClick={() => setDestinoManual(true)} className="text-[13px] text-slate-600 hover:text-teal-700 hover:underline">Elegir el ítem yo</button>
              )}
              <input ref={inputFichaRef} type="file" multiple accept={ACCEPT_FICHA} className="hidden"
                onChange={e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) subirFichasAlDestino(fs); }} />
              <button data-no-pdf onClick={() => inputFichaRef.current?.click()} disabled={!!subiendoCola || subiendoFicha.size > 0}
                title="Puedes elegir varios archivos a la vez"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[13px] font-medium hover:bg-teal-800 disabled:opacity-50">
                {subiendoCola || subiendoFicha.size > 0 ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} {subiendoCola ? `Subiendo ${subiendoCola.actual} de ${subiendoCola.total}…` : subiendoFicha.size > 0 ? 'Revisando la ficha…' : 'Subir fichas y ver si cumplen'}
              </button>
            </div>
          ) : (
          <div className="ml-auto flex items-center gap-2">
            {sinLeer > 0 && (
              <button data-no-pdf onClick={leerTodas} disabled={leyendo.size > 0 || !!subiendo}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-[13px] font-semibold hover:bg-amber-700 disabled:opacity-50">
                <Escanear size={13} /> Leer {sinLeer} sin leer
              </button>
            )}
            {!(!uxV2 && recorrido.total > 0 && recorrido.accion.tipo === 'subir') && <button data-no-pdf onClick={() => inputCotRef.current?.click()} disabled={!!subiendo || leyendo.size > 0 || analizando}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[13px] font-medium hover:bg-teal-800 disabled:opacity-50">
              {subiendo || leyendo.size > 0 || analizando ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
              {subiendo ? `Subiendo ${subiendo.actual}/${subiendo.total}…` : leyendo.size > 0 ? 'Leyendo…' : analizando ? 'Verificando…' : 'Subir cotizaciones'}
            </button>}
          </div>
          )}
        </div>
        {(trabajo.length > 0 || analizando) && (
          <div data-no-pdf className="mx-5 mb-3 rounded-xl border border-teal-200 bg-teal-50/60 px-4 py-3">
            <p className="text-[13.5px] font-medium text-teal-900">
              {trabajo.some(t => t.fase === 'cola' || t.fase === 'subiendo') ? 'Subiendo…'
                : trabajo.some(t => t.fase === 'por_leer' || t.fase === 'leyendo') ? 'Leyendo (hasta un minuto)…'
                : analizando ? 'Revisando precios…'
                : trabajo.some(t => t.fase === 'error') ? 'Terminó, pero hubo un problema' : 'Listo: ya puedes revisar los ítems'}
            </p>
            <ul className="mt-2 space-y-1">
              {trabajo.map(t => (
                <li key={t.nombre} className="flex items-center gap-2 text-[13px] text-zinc-700">
                  {t.fase === 'listo' ? <Check size={14} className="text-emerald-600 shrink-0" />
                    : t.fase === 'error' ? <Alerta size={14} className="text-red-600 shrink-0" />
                    : t.fase === 'cola' || t.fase === 'por_leer' ? <span className="w-3.5 h-3.5 rounded-full border-2 border-zinc-300 shrink-0" />
                    : <Loader2 size={14} className="animate-spin text-teal-700 shrink-0" />}
                  <span className="font-medium truncate">{t.nombre}</span>
                  <span className="text-slate-600 shrink-0">
                    {t.fase === 'cola' ? 'en espera' : t.fase === 'subiendo' ? 'subiendo…' : t.fase === 'por_leer' ? 'subido, falta leerlo' : t.fase === 'leyendo' ? 'leyendo proveedor, productos y precios…'
                      : t.fase === 'listo' ? 'leído' : (t.detalle || 'no se pudo leer')}
                  </span>
                </li>
              ))}
            </ul>
            {(trabajo.some(t => t.fase !== 'listo' && t.fase !== 'error') || analizando) && (
              <div className="mt-2 h-1 rounded-full bg-teal-100 overflow-hidden">
                {/* Avance real: subir pesa poco, leer la mitad, terminar el resto; la verificación final deja la barra casi llena. */}
                <div className="h-full rounded-full bg-teal-600 transition-[width] duration-500" style={{ width: `${analizando ? 92 : Math.max(6, Math.round(trabajo.reduce((s, t) => s + ({ cola: 0, subiendo: 0.15, por_leer: 0.3, leyendo: 0.5, listo: 1, error: 1 } as Record<FaseTrabajo, number>)[t.fase], 0) / Math.max(1, trabajo.length) * 85))}%` }} />
              </div>
            )}
          </div>
        )}
        {/* Avance de la revisión de fichas: vive en el servidor (se retoma al volver a abrir la página). */}
        {cotAbierta && pestanaDocs === 'fichas' && cola && cola.total > 0 && !colaOculta && (
          <div data-no-pdf className="mx-5 mb-3 rounded-xl border border-teal-200 bg-teal-50/60 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[13.5px] font-medium text-teal-900">
                {cola.pendientes > 0 ? `Revisando ${cola.total} ficha${cola.total === 1 ? '' : 's'}… puedes cerrar la página` : `Revisión lista · ${cola.total} ficha${cola.total === 1 ? '' : 's'}`}
              </p>
              {cola.pendientes === 0 && <button onClick={() => setColaOculta(true)} className="text-xs text-slate-500 hover:text-slate-800">Ocultar</button>}
            </div>
            {cola.pendientes > 0 && (<>
              <p className="mt-1 text-[13px] text-slate-700 tabular-nums">
                {[cola.enCola && `${cola.enCola} en espera`, (cola.leyendo + cola.asignando) > 0 && `${cola.leyendo + cola.asignando} leyendo`, cola.comparando && `${cola.comparando} comparando`, cola.listas + cola.sinAsignar + cola.conError > 0 && `${cola.listas + cola.sinAsignar + cola.conError} terminadas`].filter(Boolean).join(' · ')}
              </p>
              <div className="mt-2 h-1.5 rounded-full bg-teal-100 overflow-hidden">
                <div className="h-full rounded-full bg-teal-600 transition-[width] duration-500" style={{ width: `${Math.max(4, Math.round((cola.total - cola.pendientes) / cola.total * 100))}%` }} />
              </div>
            </>)}
            <div className="mt-2 flex flex-wrap gap-1.5 text-[13px]">
              {cola.cumplen > 0 && <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">{cola.cumplen} cumple{cola.cumplen === 1 ? '' : 'n'}</span>}
              {cola.noCumplen > 0 && <span className="rounded-md border border-red-200 bg-red-50 px-2 py-0.5 font-semibold text-red-800">{cola.noCumplen} no cumple{cola.noCumplen === 1 ? '' : 'n'}</span>}
              {cola.revisar > 0 && <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">{cola.revisar} por revisar</span>}
              {cola.manuales > 0 && <span className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-slate-700">{cola.manuales} se revisan a mano</span>}
              {fichasSinAsignar.length > 0 && <span className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-slate-700">{fichasSinAsignar.length} sin ítem</span>}
              {cola.conError > 0 && <span className="rounded-md border border-red-200 bg-white px-2 py-0.5 font-semibold text-red-700">{cola.conError} con problema</span>}
            </div>
            {cola.problemas.some(p => p.estado === 'ERROR') && (
              <ul className="mt-2 space-y-1">
                {cola.problemas.filter(p => p.estado === 'ERROR').map(p => (
                  <li key={p.url} className="flex flex-wrap items-center gap-x-2 text-[13px] text-slate-700">
                    <Alerta size={14} className="text-red-600 shrink-0" /><span className="font-medium truncate max-w-[260px]">{p.nombre}</span>
                    <span className="text-slate-600">{p.motivo || 'No se pudo revisar.'}</span>
                    <button onClick={() => reintentarFicha(p)} className="font-medium text-teal-700 hover:underline">Reintentar</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {cotAbierta && pestanaDocs === 'fichas' && (fichasCargadas.length + fichasSinAsignar.length === 0 ? (
          <p className="px-5 pb-5 text-[13.5px] text-slate-500">Arrastra aquí las fichas (PDF o foto) o usa el botón. Cada una busca su ítem y te dice si cumple.</p>
        ) : (
          <div className="@container border-t border-zinc-100 px-5 pb-2">
            {/* Sin asignar primero: es lo que hay que resolver */}
            {fichasSinAsignar.length > 0 && <p className="pt-3 text-[13px] font-semibold text-amber-800">{fichasSinAsignar.length === 1 ? 'Esta ficha todavía no se une' : `Estas ${fichasSinAsignar.length} fichas todavía no se unen`} con su cotización</p>}
            <ul className="divide-y divide-zinc-100 dark:divide-slate-800">
              {fichasSinAsignar.map(fsa => {
                const moviendo = [...subiendoFicha].some(k => k.startsWith('o') || k.startsWith('l'));
                // El ítem ya se reconoció y solo falta decir de qué cotización es: un botón por cotización, sin buscar en la lista de todos los ítems.
                const lineaSugerida = panel.lineas.find(l => l.filaId === cola?.problemas?.find(p => p.url === fsa.url)?.filaId);
                const sugeridas = (lineaSugerida?.opciones ?? []).filter(o => !['descartada', 'en_aprobacion', 'aprobada'].includes(o.estado));
                return (
                  <li key={`sa${fsa.documentoId}`} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                    <ArchivoFicha nombre={fsa.nombre} url={fsa.url} por={fsa.subidoPorNombre} at={fsa.subidaAt} />
                    <div className="min-w-0 flex-[2] basis-72 text-[13px]">
                      {pistaFicha[fsa.url] && <p className="mb-1 text-xs text-slate-600">{pistaFicha[fsa.url]}</p>}
                      {fsa.error && <p className="mb-1 text-xs text-red-600">No se pudo leer: {fsa.error}</p>}
                      {lineaSugerida && sugeridas.length > 0 && (
                        <div data-no-pdf className="mb-2">
                          <p className="text-xs text-slate-600">¿De qué cotización es? <span className="font-medium text-slate-800">Ítem {etiquetaItem.get(lineaSugerida.filaId)} · {lineaSugerida.detalle}</span></p>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {sugeridas.map(o => (
                              <button key={o.id} disabled={moviendo} onClick={() => moverFicha(null, fsa.url, fsa.nombre, { opcionId: o.id })}
                                className="rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-left text-[13px] font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-50">
                                {nombreDeQuienCotiza(o)}{(o.marca || o.modelo) ? ` · ${[o.marca, o.modelo].filter(Boolean).join(' ')}` : ''}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <select data-no-pdf value="" disabled={moviendo} aria-label={`Asignar ${fsa.nombre} a un ítem`}
                        onChange={e => { const ref = refDestinoFicha(e.target.value); if (ref) moverFicha(null, fsa.url, fsa.nombre, ref); }}
                        className="h-8 w-full max-w-sm rounded-lg border border-amber-300 bg-white px-2 text-[13px] text-slate-700 disabled:opacity-50">
                        <option value="">{moviendo ? 'Leyendo…' : sugeridas.length > 0 ? 'O asignarla a otro ítem…' : 'Asignar a un ítem…'}</option>
                        <OpcionesDestinoFicha panel={panel} etiquetaItem={etiquetaItem} />
                      </select>
                    </div>
                    <button data-no-pdf onClick={() => eliminarFicha(fsa.url, fsa.nombre, 0)} aria-label={`Eliminar la ficha ${fsa.nombre}`} title="Eliminar esta ficha (borra el archivo)" className="p-1 rounded-md text-slate-500 hover:text-red-600 hover:bg-red-50"><Trash size={15} /></button>
                  </li>
                );
              })}
            </ul>
            {fichasCargadas.length > 0 && (
              <div className="hidden gap-x-4 border-b border-zinc-100 py-2 text-xs text-slate-500 @3xl:flex">
                <span className="flex-1 basis-52">Ficha</span><span className="flex-1 basis-52">Va en</span><span className="flex-1 basis-44">¿Cumple lo que piden las bases?</span><span className="w-[13.5rem]">¿Va en otro ítem?</span>
              </div>
            )}
            <ul className="divide-y divide-zinc-100 dark:divide-slate-800">
              {fichasCargadas.map(({ r, o, l }) => {
                const bloqueada = ['en_aprobacion', 'aprobada'].includes(o.estado);
                const moviendo = [...subiendoFicha].some(k => k.startsWith('o') || k.startsWith('l'));
                return (
                  <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                    <ArchivoFicha nombre={r.documentoNombre || 'Ficha técnica'} url={r.documentoUrl} por={r.cargadoPorNombre} at={r.cargadoAt} origen={r.origenImagen} />
                    <button onClick={() => irALinea(l.filaId)} title="Abrir ese ítem" className="group min-w-0 flex-1 basis-52 text-left text-[13px] text-slate-800">
                      <span className="block group-hover:underline"><b className="font-semibold text-teal-800">Ítem {etiquetaItem.get(l.filaId)}</b> · {[o.marca, o.modelo].filter(Boolean).join(' ') || l.detalle}</span>
                      <span className="block truncate text-xs text-slate-600">{o.proveedorRazonSocial || 'proveedor sin identificar'} · {ESTADO_OPCION[o.estado]?.label}</span>
                    </button>
                    <div className="min-w-0 flex-1 basis-44"><EstadoFicha o={o} r={r} comparando={verificando.has(o.id)} onComparar={() => verificarTecnico(o.id, true)} /></div>
                    <div data-no-pdf className="flex w-[13.5rem] items-center gap-2">
                      <select value="" disabled={bloqueada || moviendo} aria-label={`Cambiar de ítem la ficha ${r.documentoNombre || ''}`}
                        title={bloqueada ? 'La opción está en aprobación: pide rechazarla antes de cambiar sus documentos' : 'Mover la ficha a otra opción u otro ítem'}
                        onChange={e => {
                          const v = e.target.value;
                          if (v === '__quitar') quitarFicha(r.id, r.documentoNombre || 'la ficha', l.filaId);
                          else { const ref = refDestinoFicha(v); if (ref && r.documentoUrl) moverFicha(r.id, r.documentoUrl, r.documentoNombre || 'ficha', ref); }
                        }}
                        className="h-8 min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-2 text-[13px] text-slate-700 disabled:opacity-50">
                        <option value="">{moviendo ? 'Leyendo…' : 'Cambiar de ítem…'}</option>
                        <OpcionesDestinoFicha panel={panel} etiquetaItem={etiquetaItem} excluirOpcionId={o.id} />
                        <option value="__quitar">✕ Dejar de usar esta ficha</option>
                      </select>
                      {r.documentoUrl && (
                        <button disabled={bloqueada} aria-label={`Eliminar la ficha ${r.documentoNombre || ''}`}
                          onClick={() => eliminarFicha(r.documentoUrl!, r.documentoNombre || 'ficha', fichasCargadas.filter(x => x.r.documentoUrl === r.documentoUrl).length)}
                          title={bloqueada ? 'La opción ya está aprobada o en aprobación: el EM tiene que rechazarla antes de eliminar su ficha' : 'Eliminar esta ficha (borra el archivo)'}
                          className="p-1 rounded-md text-slate-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-40"><Trash size={15} /></button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {cotAbierta && pestanaDocs === 'cotizaciones' && (panel.documentos.length === 0 ? (
          uxV2 ? (
          <button type="button" data-no-pdf onClick={() => inputCotRef.current?.click()} className="mx-5 mb-5 flex w-[calc(100%-2.5rem)] flex-col items-center gap-1 rounded-xl border-2 border-dashed border-slate-300 px-4 py-8 text-center hover:border-teal-500 hover:bg-teal-50/40">
            <Upload size={22} className="text-slate-400" />
            <span className="text-[14px] font-semibold text-slate-900">Arrastra aquí tus cotizaciones o haz clic para subirlas</span>
            <span className="text-[13px] text-slate-600">PDF, foto, Word o Excel · puedes subir varias a la vez · se leen solas y cada producto va a su ítem</span>
          </button>
        ) : <p className="px-5 pb-5 text-[13.5px] text-slate-500">Arrastra aquí las cotizaciones (PDF, foto, Word o Excel) o usa el botón. Se leen solas y cada producto va a su ítem.</p>
        ) : (
          <div className="@container border-t border-zinc-100 px-5 pb-2">
          {uxV2 && <div className="hidden gap-x-4 border-b border-zinc-100 py-2 pr-9 text-xs text-slate-500 @2xl:flex">
            <span className="flex-1 pl-7">Cotización · clic para ver y corregir sus productos</span><span className="w-52">Va en</span><span className="w-48">Productos leídos</span>
          </div>}
          <ul className="divide-y divide-zinc-100 dark:divide-slate-800">
            {panel.documentos.map(d => {
              const productos = d.productos.filter(p => !p.esCargo);
              // «No va» = la IA (o una persona) ya decidió que no corresponde a ninguna línea: no es un pendiente, no se cuenta como «sin línea».
              const sinLinea = productos.filter(p => !p.filaId && !p.complementoDe && p.precioDocumento != null && !p.noCorresponde).length;
              const noVan = productos.filter(p => !p.filaId && !p.complementoDe && p.precioDocumento != null && !!p.noCorresponde).length;
              // Leído sin precio: tampoco se esconde (el dueño: «no debe esconder precios ni nada»).
              const sinPrecio = productos.filter(p => !p.filaId && !p.complementoDe && p.precioDocumento == null).length;
              const leyendoEste = leyendo.has(d.url);
              return (
                <li key={d.documentoId} className="flex items-center gap-2">
                  <button onClick={() => setDocAbierto(d.documentoId)} title="Abrir esta cotización"
                    className="min-w-0 flex-1 flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-left rounded-md hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                    <FileText size={16} className="text-slate-500 shrink-0" />
                    <span className="min-w-0 flex-1 basis-[12rem]">
                      <span className="block truncate text-[13px] font-medium text-slate-900">{d.proveedor || d.nombre}</span>
                      {d.proveedorPropio && <span className="block text-xs text-amber-700">Proveedor sin identificar: el documento nombra a nuestra empresa (es el cliente)</span>}
                      <span className="block truncate text-xs text-slate-600">{d.nombre}{d.fechaEmision ? ` · ${d.fechaEmision}` : ''}{d.subidoPorNombre ? ` · subida por ${d.subidoPorNombre}` : ''}{d.subidoAt ? ` · ${d.subidoAt.slice(0, 10).split('-').reverse().join('-')}` : ''}</span>
                    </span>
                    {uxV2 && (() => {
                      const filas = new Set(productos.map(x => x.filaId).filter(Boolean));
                      const tramos = tramosDeItems(panel.lineas.map(l => filas.has(l.filaId) ? etiquetaItem.get(l.filaId) ?? null : null));
                      return <span className="w-full pl-7 text-[13px] text-slate-700 @2xl:w-52 @2xl:pl-0">{filas.size
                        ? <><b className="font-semibold text-slate-900">{filas.size === 1 ? '1 ítem' : `${filas.size} ítems`}</b><span className="block text-xs tabular-nums text-teal-800">{tramos}</span></>
                        : <span className="text-slate-500">{d.leido ? 'Ningún ítem' : '—'}</span>}</span>;
                    })()}
                    <span className={`text-[13px] tabular-nums text-slate-700 ${uxV2 ? 'w-full pl-7 @2xl:w-48 @2xl:pl-0' : ''}`}>
                      {leyendoEste ? <span className="inline-flex items-center gap-1.5 font-medium text-amber-700"><Loader2 size={12} className="animate-spin" /> Leyendo…</span>
                        : d.error ? <span className="font-medium text-red-600">No se pudo leer</span>
                        : !d.leido ? <span className="font-medium text-amber-700">Sin leer</span>
                        : <>{productos.length} producto{productos.length === 1 ? '' : 's'}
                            {sinLinea > 0 && <b className="text-amber-700"> · {sinLinea} sin ítem</b>}
                            {noVan > 0 && ` · ${noVan} no va${noVan === 1 ? '' : 'n'}`}
                            {sinPrecio > 0 && <b className="text-amber-700"> · {sinPrecio} sin precio</b>}
                            {d.formalidad === 'informal' && ' · informal'}</>}
                      {!leyendoEste && <span className="block"><EstadoCuentas d={d} /></span>}
                      {d.moneda && d.moneda.estado !== 'pesos' && <span className="block text-xs font-medium text-amber-700">En {d.moneda.monedas.map(nombreMoneda).join(' y ')}, sin pasar a pesos</span>}
                    </span>
                  </button>
                  <button data-no-pdf onClick={() => eliminarDocumento(d)} title="Eliminar esta cotización y lo que se leyó de ella" disabled={leyendoEste}
                    className="shrink-0 p-1 rounded-md text-slate-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-40"><Trash size={14} /></button>
                </li>
              );
            })}
          </ul>
          </div>
        ))}
      </div>}

      {uxV2 && ver('cotizaciones') && cotizacionesFuera.length > 0 && (
        <div className="@container rounded-2xl border border-zinc-200 bg-white px-5 py-3.5">
          <p className="text-[13.5px] font-semibold text-slate-900">Leídas y en uso en los ítems ({cotizacionesFuera.length})</p>
          <p className="text-[13px] text-slate-600">Sus precios ya están en los ítems, pero el archivo no aparece en Documentos › Cotizaciones.</p>
          <ul className="mt-1 divide-y divide-zinc-100 dark:divide-slate-800">
            {cotizacionesFuera.map(c => (
              <li key={c.url} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                <span className="min-w-0 flex-1 basis-[12rem]"><span className="block truncate text-[13px] font-medium text-slate-900">{c.proveedor || c.nombre}</span>
                  <a href={c.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 text-xs text-teal-700 hover:underline"><Eye size={12} className="shrink-0" /><span className="truncate">{c.nombre}</span></a></span>
                <span className="w-full text-[13px] @2xl:w-52"><b className="font-semibold text-slate-900">{c.filas.size === 1 ? '1 ítem' : `${c.filas.size} ítems`}</b>
                  <span className="block text-xs tabular-nums text-teal-800">{tramosDeItems(panel.lineas.map(l => c.filas.has(l.filaId) ? etiquetaItem.get(l.filaId) ?? null : null))}</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {ver('cotizaciones') && productosSobrantes.length > 0 && (
        <div className="rounded-2xl border border-zinc-200 bg-white px-5 py-3.5">
            <details open={imprimir || uxV2}>
              <summary className="cursor-pointer text-[13px] font-semibold text-zinc-600">{productosSobrantes.length} producto{productosSobrantes.length === 1 ? '' : 's'} cotizado{productosSobrantes.length === 1 ? ' que no va' : 's que no van'} en ningún ítem</summary>
              <ul className="mt-1.5 space-y-1">
                {productosSobrantes.map(({ d, p }) => (
                  <li key={`${d.documentoId}-${p.idx}`} className="flex items-center gap-2 flex-wrap text-[12.5px] text-slate-600">
                    <span className="font-medium text-zinc-700">{p.nombre}</span><span>{p.otraMoneda ? enMoneda(p.otraMoneda.moneda, p.otraMoneda.precio) : fmtCLP(p.precio)}</span><span className="text-slate-500">de {d.proveedor || d.nombre}</span>
                    <span className="italic">— {p.noCorresponde!.motivo}</span>
                    <select data-no-pdf defaultValue="" onChange={e => asignar(d, p.idx, e.target.value)} className="ml-auto text-xs border border-zinc-200 rounded-md px-1.5 py-0.5 bg-white">
                      <option value="">Asignar igual a un ítem…</option>
                      {lineasSinAsignar.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                    </select>
                    {principalesParaComplemento.length > 0 && (
                      <select data-no-pdf defaultValue="" onChange={e => sumarComoComplemento(d, p.idx, e.target.value)} className="text-xs border border-teal-200 rounded-md px-1.5 py-0.5 bg-white">
                        <option value="">＋ Sumar como complemento de…</option>
                        {principalesParaComplemento.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                      </select>
                    )}
                    {p.noCorresponde!.por !== 'la IA' && <button data-no-pdf onClick={() => ignorarProducto(d, p.idx, false)} className="text-xs underline hover:text-zinc-800">deshacer</button>}
                  </li>
                ))}
              </ul>
            </details>
        </div>
      )}

      {/* ── Líneas: lista a la izquierda, la línea elegida a la derecha con pestañas (Cotizado · Ficha y requisitos · Detalle avanzado) ── */}
      {/* 28-oct-2026 (3712-74-LP26, 39 líneas): antes cada línea se desplegaba en su lugar con todo apilado y no se sabía dónde estaba uno. */}
      {ver('items') && <section id="lineas-auditor" className={uxV2 ? 'scroll-mt-32' : 'scroll-mt-4'}>
        <div className="px-1 pb-2.5 flex items-center gap-2 flex-wrap">
          {!uxV2 && <h3 className="text-[14px] font-medium text-zinc-900">2 · Ítems</h3>}
          <span className="hidden sm:inline text-[13px] text-slate-600">{uxV2 ? 'En cada ítem elige una cotización y su ficha. Después marca los ítems y mándalos a aprobar.' : '— elige un ítem para ver lo cotizado, su ficha y enviarla a aprobar'}</span>
          {(() => {
            const pend = pendientesComparar;
            return pend > 0 && recorrido.accion.tipo !== 'comparar' ? (   // si es el siguiente paso, el botón ya está arriba
              <button data-no-pdf onClick={verificarTodoTecnico} disabled={verificando.size > 0}
                className={`${(panel.linksPendientes?.length ?? 0) > 0 ? '' : 'ml-auto'} flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-200 text-teal-700 text-[13px] font-semibold hover:bg-teal-50 disabled:opacity-60`}>
                {verificando.size > 0 ? <><Loader2 size={13} className="animate-spin" /> Comparando…</> : <>{pend === 1 ? 'Comparar el ítem pendiente' : `Comparar los ${pend} ítems pendientes`}</>}
              </button>
            ) : null;
          })()}
          {!uxV2 && (listasParaEnviar.length > 0 || enviandoLote) && recorrido.accion.tipo !== 'lote' && (
            <button data-no-pdf onClick={enviarListasAAprobar} disabled={!!enviandoLote || ocupadoGeneral}
              className={`${(panel.linksPendientes?.length ?? 0) > 0 || pendientesComparar > 0 ? '' : 'ml-auto'} flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[13px] font-semibold hover:bg-teal-800 disabled:opacity-60`}>
              {enviandoLote ? <><Loader2 size={13} className="animate-spin" /> {puedeAprobar ? 'Aprobando' : 'Enviando'} {enviandoLote.actual} de {enviandoLote.total}…</>
                : <>{puedeAprobar ? 'Aprobar' : 'Enviar a aprobar'} {listasParaEnviar.length === 1 ? 'el ítem que cumple' : `los ${listasParaEnviar.length} ítems que cumplen`}</>}
            </button>
          )}
          {(panel.linksPendientes?.length ?? 0) > 0 && recorrido.accion.tipo !== 'subir' && (
            <button onClick={traerLinksDelCosteo} disabled={!!traiendo || leyendo.size > 0}
              className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 text-[13px] font-semibold hover:bg-zinc-50 disabled:opacity-60">
              {traiendo ? <><Loader2 size={13} className="animate-spin" /> Leyendo link {traiendo.actual} de {traiendo.total}…</> : <><Escanear size={13} /> Traer {panel.linksPendientes.length} link{panel.linksPendientes.length === 1 ? '' : 's'} del costeo</>}
            </button>
          )}
        </div>
        {imprimir ? (
          // PDF: todas las líneas, una tras otra, con todo su contenido.
          <ul className="space-y-3">
            {panel.lineas.map(l => (
              <li key={l.filaId} className={`rounded-2xl border border-zinc-200 bg-white overflow-clip ${l.noOfertada ? 'opacity-60' : ''}`}>
                <p className="px-5 py-3 border-b border-zinc-100 text-[13.5px] font-medium text-zinc-800">
                  <span className="font-semibold tabular-nums text-slate-700 mr-2">Ítem {etiquetaItem.get(l.filaId)}</span>{l.detalle}
                  <span className="ml-2 text-[13px] font-normal text-slate-600">x{l.cantidad} · {estadoDeLinea(l).texto}</span>
                </p>
                <div className="px-5 pt-3.5 pb-5">{contenidoLinea(l, 'todo')}</div>
              </li>
            ))}
          </ul>
        ) : (() => {
          const sel = panel.lineas.find(l => l.filaId === lineaSel) ?? panel.lineas[0];
          const q = buscarLinea.trim().toLowerCase();
          const visibles = panel.lineas.filter(l => (filtroItems === 'todos' || grupoDe(l) === filtroItems)
            && (!q || `${etiquetaItem.get(l.filaId) ?? ''} ${l.detalle}`.toLowerCase().includes(q)));
          if (!sel) return <p className="rounded-2xl border border-zinc-200 bg-white px-5 py-4 text-[13px] text-slate-600">Esta licitación no tiene ítems para auditar.</p>;
          const est = estadoDeLinea(sel);
          const vivas = sel.opciones.filter(o => o.estado !== 'descartada');
          const requisitosAbiertos = vivas.reduce((m, o) => Math.max(m, (o.tecnico.resultado?.filas ?? []).filter(f => estadoVisible(f) !== 'CUMPLE').length), 0);
          const idxSel = panel.lineas.indexOf(sel);
          const mover = (d: number) => { const l = panel.lineas[idxSel + d]; if (l) setLineaSel(l.filaId); };
          // Un ítem que no se oferta no tiene «Precios» que decidir; «Detalle avanzado» solo existe en el diseño anterior.
          const vistaItem = uxV2 && ((pestanaLinea === 'precios' && sel.noOfertada) || pestanaLinea === 'avanzado') ? 'cotizado' : pestanaLinea;
          const detalleInterno = (
            <>
                <div className="px-5 pt-4 pb-3 border-b border-zinc-100">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500 tabular-nums"><span>Ítem {etiquetaItem.get(sel.filaId)} · {idxSel + 1} de {panel.lineas.length}</span>
                        {uxV2 && <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-800"><span aria-hidden className={`w-1.5 h-1.5 rounded-full ${est.color}`} />{est.texto}</span>}</p>
                      <h4 className="mt-0.5 text-[15px] font-semibold tracking-tight text-slate-900 leading-snug">{sel.detalle}</h4>
                    </div>
                    <div data-no-pdf className="flex items-center gap-1 shrink-0">
                      <button onClick={() => mover(-1)} disabled={idxSel <= 0} title="Ítem anterior" className="px-2 py-1 rounded-md border border-zinc-200 text-[13px] text-slate-700 hover:bg-zinc-50 disabled:opacity-40">‹</button>
                      <button onClick={() => mover(1)} disabled={idxSel >= panel.lineas.length - 1} title="Ítem siguiente" className="px-2 py-1 rounded-md border border-zinc-200 text-[13px] text-slate-700 hover:bg-zinc-50 disabled:opacity-40">›</button>
                    </div>
                  </div>
                  {uxV2 ? <PreciosDelItem linea={sel} cotizado={cotizadoDeLinea(sel)} /> : <dl className="mt-2.5 flex flex-wrap gap-x-6 gap-y-1.5">
                    <div><dt className="text-[11px] text-slate-500">Cantidad</dt><dd className="text-[13.5px] font-semibold tabular-nums text-slate-900">{sel.cantidad}</dd></div>
                    {sel.costeadoNeto != null && <div><dt className="text-[11px] text-slate-500">Costeo unit. neto</dt><dd className="text-[13.5px] font-semibold tabular-nums text-slate-900">{fmtCLP(sel.costeadoNeto)}</dd></div>}
                    <div><dt className="text-[11px] text-slate-500">Estado</dt><dd className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-slate-800"><span aria-hidden className={`w-1.5 h-1.5 rounded-full ${est.color}`} />{est.texto}{est.costo != null && <span className="tabular-nums text-slate-600">· {fmtCLP(est.costo)}</span>}</dd></div>
                    <div><dt className="text-[11px] text-slate-500">Opciones</dt><dd className="text-[13.5px] font-semibold tabular-nums text-slate-900">{vivas.length}</dd></div>
                  </dl>}
                </div>
                <div className="px-5 pt-3 pb-5">
                  {uxV2 && vivas.length > 0 && (
                    <div data-no-pdf className="mb-4"><TabsV2 aria="Partes del ítem" valor={vistaItem} onCambio={setPestanaLinea} items={[
                      ...(sel.noOfertada ? [] : [{ key: 'precios' as const, label: 'Cotizaciones', count: vivas.length }]),
                      { key: 'ficha' as const, label: 'Ficha y requisitos', count: requisitosAbiertos || null },
                      { key: 'cotizado' as const, label: 'Detalle y correcciones' },
                    ]} /></div>
                  )}
                  {uxV2 && !sel.noOfertada && vistaItem === 'precios' && (() => {
                    const filas = [...vivas].sort((x, y) => (precioDeOpcion(x).neto ?? Infinity) - (precioDeOpcion(y).neto ?? Infinity));
                    const comparables = sel.opciones.filter(o => o.via === 'completa' && o.tecnico.requisitosTotal > 0 && ['tanteo', 'formalizada', 'verificada', 'definitiva'].includes(o.estado) && o.respaldos.some(r => r.extraccionId != null));
                    const elegida = elegidaDeLinea(sel, tienePrecio);
                    const enviada = sel.opciones.some(o => ['en_aprobacion', 'aprobada'].includes(o.estado));
                    // Fichas que se pueden usar en este ítem: las de cualquiera de sus cotizaciones (también las que se dejaron de usar) y, aparte, las que no tienen ítem.
                    const fichasDelItem = [...new Map(vivas.flatMap(o => o.respaldos).filter(x => x.tipo === 'ficha_tecnica' && x.documentoUrl).map(x => [x.documentoUrl!, x])).values()];
                    const fichasSueltas = fichasSinAsignar.filter(x => !fichasDelItem.some(y => y.documentoUrl === x.url));
                    const btnSubir = `inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-linea bg-white px-3 text-[13px] font-medium text-tinta shadow-tarjeta hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800`;
                    const doc = (x: { documentoUrl: string | null; documentoNombre: string | null }) => x.documentoUrl
                      ? <a href={x.documentoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-[240px] items-center gap-1 text-teal-700 hover:underline" title="Abrir el documento"><Eye size={12} className="shrink-0" /><span className="truncate">{x.documentoNombre}</span></a>
                      : <span className="truncate">{x.documentoNombre}</span>;
                    return (<>
                      <div data-no-pdf className="mb-3">
                        <div className="flex flex-wrap items-center gap-2">
                          {(() => {
                            const sinFicha = filas.filter(o => !o.respaldos.some(x => x.vigente && ['ficha_tecnica', 'link_web'].includes(x.tipo)));
                            return <div className="mr-auto min-w-0 text-[13px]">
                              {filas.length > 0 && <p className={sinFicha.length ? 'font-medium text-amber-800 dark:text-amber-200' : 'text-slate-600 dark:text-slate-300'}>{sinFicha.length
                                ? `${filas.length - sinFicha.length} de ${filas.length} con ficha técnica. Falta la de ${sinFicha.slice(0, 3).map(o => nombreDeQuienCotiza(o)).join(', ')}${sinFicha.length > 3 ? ` y ${sinFicha.length - 3} más` : ''}.`
                                : filas.length === 1 ? 'La cotización tiene su ficha técnica.' : `Las ${filas.length} cotizaciones tienen su ficha técnica.`}</p>}
                              {filas.length > 1 && <p className="text-slate-600 dark:text-slate-300">Marca con cuál vas.</p>}
                            </div>;
                          })()}
                          <label className={`${btnSubir} ${subiendo || leyendo.size > 0 ? 'pointer-events-none opacity-60' : ''}`}>
                            <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv" className="hidden"
                              onChange={e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) subirCotizaciones(fs, sel.filaId); }} />
                            <Upload size={14} className="text-slate-400" />Subir cotización
                          </label>
                          {filas.length === 0 && <label className={`${btnSubir} ${subiendoFicha.size > 0 || subiendoCola ? 'pointer-events-none opacity-60' : ''}`}>
                            <input type="file" multiple accept={ACCEPT_FICHA} className="hidden"
                              onChange={e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) subirFichas(fs, { filaId: sel.filaId }); }} />
                            <Upload size={14} className="text-slate-400" />Subir ficha
                          </label>}
                          {comparables.length > 0 && (
                            <button onClick={() => verificarTecnico(comparables[0].id)} disabled={comparables.some(o => verificando.has(o.id))}
                              title="Compara las opciones de este ítem con lo que piden las bases (tarda 1-3 minutos)" className={`${btnSubir} disabled:opacity-60`}>
                              {comparables.some(o => verificando.has(o.id)) ? <><Loader2 size={14} className="animate-spin" />Comparando…</> : sel.opciones.some(o => o.tecnico.resultado) ? 'Volver a comparar' : 'Comparar con las bases'}
                            </button>
                          )}
                        </div>
                        {(subiendo || leyendo.size > 0 || analizando || subiendoFicha.size > 0) && (
                          <p className="mt-2 flex items-center gap-1.5 text-xs text-teal-800"><Loader2 size={12} className="animate-spin" />{subiendo ? `Subiendo ${subiendo.actual} de ${subiendo.total}…` : leyendo.size > 0 ? 'Leyendo la cotización…' : analizando ? 'Revisando precios…' : 'Leyendo la ficha…'}</p>
                        )}
                        {filas.length === 0 && (
                          <p className="mt-2 rounded-xl border border-dashed border-slate-300 px-4 py-5 text-center text-[13px] text-slate-600">Este ítem aún no tiene cotizaciones. Pulsa «Subir cotización» y elige el archivo del proveedor.</p>
                        )}
                      </div>
                      {filas.length > 0 && (
                        <div data-no-pdf className="@container">
                          <div aria-hidden className="hidden gap-x-4 pb-1.5 pl-11 pr-3 text-[11px] text-tinta-2 dark:text-slate-400 @xl:grid @xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_8.5rem_8.5rem]">
                            <span>Cotización</span><span>Ficha técnica</span><span className="text-right">Precio</span><span>Contra las bases</span>
                          </div>
                          <ul className="divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden rounded-xl border border-linea">
                            {filas.map(o => {
                              const { neto: pr, documento } = precioDeOpcion(o);
                              const r = o.tecnico.resultado?.resumen;
                              const cots = o.respaldos.filter(x => x.vigente && x.tipo !== 'ficha_tecnica' && x.documentoNombre);
                              const fichas = o.respaldos.filter(x => x.vigente && x.tipo === 'ficha_tecnica');
                              const esElegida = elegida?.opcion.id === o.id, bloqueada = ['en_aprobacion', 'aprobada'].includes(o.estado);
                              const falta = bloqueada ? null : faltaParaEnviar(o);
                              const faltan = r ? r.total - r.cumple : 0;
                              const estado = o.plazoExcedido && !r?.noCumple ? { c: 'bg-red-600', t: 'Pasa el plazo máximo' } : r ? (faltan === 0 ? { c: 'bg-emerald-600', t: 'Cumple todo' } : r.noCumple ? { c: 'bg-red-600', t: `${r.noCumple} no cumple${r.noCumple === 1 ? '' : 'n'}${faltan > r.noCumple ? ` · faltan ${faltan - r.noCumple} por confirmar` : ''}` } : { c: 'bg-amber-500', t: `Faltan ${faltan} por confirmar` }) : { c: 'bg-slate-300', t: sinCompararTexto(o) };
                              const enCurso = ocupado === o.id, cargandoFicha = subiendoFicha.has(`o${o.id}`);
                              const subirFichaAqui = (
                                <label className={`${btnSubir} ${cargandoFicha || enCurso ? 'pointer-events-none opacity-60' : ''}`} title="La cotización queda elegida al cargarle su ficha">
                                  <input type="file" multiple accept={ACCEPT_FICHA} className="hidden"
                                    onChange={e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) subirFichas(fs, { opcionId: o.id }); }} />
                                  {cargandoFicha ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} className="text-slate-400" />}{cargandoFicha ? 'Leyendo la ficha…' : fichas.length ? 'Agregar un complemento' : 'Cargar su ficha'}
                                </label>
                              );
                              return (
                                <li key={o.id} className={`flex gap-1 py-2 pl-1 pr-3 ${esElegida ? 'bg-teal-50/60 dark:bg-teal-950/30' : ''}`}>
                                  <button type="button" role="checkbox" aria-checked={esElegida} disabled={enviada || enCurso || !!elegida?.unica && esElegida}
                                    aria-label={`Elegir la cotización de ${nombreDeQuienCotiza(o)}`}
                                    title={enviada ? 'El ítem ya se envió a aprobar' : elegida?.unica && esElegida ? 'Es la única cotización del ítem' : esElegida ? 'Quitar la elección' : 'Ir con esta cotización'}
                                    onClick={() => accion(o.id, 'elegir_opcion', { elegir: !esElegida }, esElegida ? 'Elección quitada' : 'Cotización elegida')}
                                    className="grid h-9 w-9 shrink-0 place-items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"><Casilla marcada={esElegida} /></button>
                                  <div className="min-w-0 flex-1 py-1.5">
                                    <div className="grid gap-x-4 gap-y-2 @xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_8.5rem_8.5rem]">
                                      <div className="min-w-0">
                                        <p className="text-[13.5px] font-semibold text-slate-900">{nombreDeQuienCotiza(o)}{[o.marca, o.modelo].filter(Boolean).length > 0 && <span className="font-normal text-slate-600"> · {[o.marca, o.modelo].filter(Boolean).join(' ')}</span>}{esElegida && <span className="ml-2 text-xs font-semibold text-teal-700">Elegida</span>}</p>
                                        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-slate-600">
                                          {cots.length ? cots.map(x => <span key={x.id} className="min-w-0">{doc(x)}</span>) : <span>Sin cotización</span>}
                                        </p>
                                      </div>
                                      <div className="min-w-0 text-xs">
                                        <span className="text-slate-500 @xl:hidden">Ficha técnica</span>
                                        {fichas.length ? fichas.map(x => <p key={x.id} className="min-w-0">{doc(x)}</p>)
                                          : o.respaldos.some(x => x.vigente && x.tipo === 'link_web') ? <p className="text-slate-600 dark:text-slate-300">La página del link</p>
                                          : <p className="font-medium text-amber-700 dark:text-amber-300">Falta su ficha</p>}
                                      </div>
                                      <div className="tabular-nums @xl:text-right"><p className="text-[15px] font-semibold text-slate-900 dark:text-slate-50" title={o.producto?.ivaTexto || undefined}>{o.producto?.otraMoneda ? enMoneda(o.producto.otraMoneda.moneda, o.producto.otraMoneda.precio) : fmtCLP(pr ?? documento)}{pr != null && <span className="text-xs font-medium text-slate-600 dark:text-slate-400"> neto</span>}</p>
                                        <p className="text-xs text-slate-600 dark:text-slate-400"><ConIva neto={pr} documento={documento} /></p>
                                        {pr != null && sel.costeadoNeto ? <p className={`text-xs ${pr > sel.costeadoNeto ? 'font-semibold text-red-700' : pr < sel.costeadoNeto ? 'font-semibold text-emerald-700' : 'text-slate-600'}`}>{pr === sel.costeadoNeto ? 'igual al costeo' : textoDif(pr, sel.costeadoNeto)}</p>
                                          : documento == null && (() => {
                                            const d = o.producto?.otraMoneda ? panel.documentos.find(x => x.moneda && x.moneda.estado !== 'pesos' && o.respaldos.some(y => y.vigente && y.extraccionId != null && y.extraccionId === x.extraccionId)) : null;
                                            if (!d) return <p className="text-xs text-slate-600">{pr != null ? 'sin costeo' : o.producto?.otraMoneda ? 'sin pasar a pesos' : 'sin precio'}</p>;
                                            const enlace = 'font-semibold text-teal-700 underline-offset-2 hover:underline disabled:opacity-50';
                                            return <p className="text-xs text-amber-800 dark:text-amber-200">{d.moneda!.estado === 'dejada' ? <button type="button" disabled={bloqueada || leyendo.has(d.url)} onClick={() => responderMoneda(d, true)} className={enlace}>Pasar a pesos</button>
                                              : <>¿La paso a pesos? <button type="button" disabled={bloqueada || leyendo.has(d.url)} onClick={() => responderMoneda(d, true)} className={enlace}>Sí</button> · <button type="button" disabled={bloqueada || leyendo.has(d.url)} onClick={() => responderMoneda(d, false)} className={enlace}>No</button></>}</p>;
                                          })()}</div>
                                      <div className="text-[13px] text-slate-800 dark:text-slate-100">
                                        <p className="flex items-baseline gap-1.5"><span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${estado.c}`} />{estado.t}</p>
                                        {o.plazoExcedido && <p className="ml-3.5 text-xs text-slate-600 dark:text-slate-300">{o.plazoExcedido}</p>}
                                        {faltan > 0 && <button type="button" onClick={() => { setOpcionVista(o.id); setPestanaLinea('ficha'); }} className="ml-3.5 text-left text-[13px] font-medium text-teal-700 hover:underline dark:text-teal-300">Ver qué falta</button>}
                                      </div>
                                    </div>
                                    {esElegida && (fichas.length === 0 || !bloqueada) && (
                                      <details key={fichas.length ? 'con' : 'sin'} open={!fichas.length} className="mt-2.5 border-t border-linea pt-2.5 dark:border-slate-800">
                                        <summary className="w-fit cursor-pointer text-[13px] font-medium text-tinta dark:text-slate-100">{fichas.length ? 'Cambiar su ficha técnica' : 'Ficha técnica de esta cotización'}</summary>
                                        {fichas.length === 0 && <p className="mt-0.5 text-xs text-amber-700">Sin ficha técnica.{!bloqueada && ' Si es un producto genérico, puedes enviarlo sin ficha completando los datos.'}</p>}
                                        <ul>{fichasDelItem.map(x => {
                                          const enUso = fichas.find(y => y.documentoUrl === x.documentoUrl);
                                          return (
                                            <li key={x.documentoUrl} className="flex min-w-0 items-center gap-1 text-[13px]">
                                              <button type="button" role="checkbox" aria-checked={!!enUso} disabled={bloqueada || cargandoFicha || enCurso} aria-label={`Usar la ficha ${x.documentoNombre || ''}`}
                                                title={enUso ? 'Dejar de usar esta ficha' : 'Usar esta ficha y compararla con las bases'}
                                                onClick={() => enUso ? quitarFicha(enUso.id, x.documentoNombre || 'la ficha', sel.filaId) : moverFicha(null, x.documentoUrl!, x.documentoNombre || 'ficha', { opcionId: o.id })}
                                                className="-ml-2 grid h-9 w-9 shrink-0 place-items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"><Casilla marcada={!!enUso} /></button>
                                              {doc(x)}{!enUso && <span className="text-xs text-slate-500">sin usar</span>}
                                            </li>
                                          );
                                        })}</ul>
                                        {!bloqueada && <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                          {subirFichaAqui}
                                          {fichasSueltas.length > 0 && <select value="" disabled={cargandoFicha} aria-label="Usar una ficha ya subida"
                                            onChange={e => { const x = fichasSueltas.find(y => y.url === e.target.value); if (x) moverFicha(null, x.url, x.nombre, { opcionId: o.id }); }}
                                            className="h-8 min-w-0 max-w-full rounded-lg border border-linea bg-white px-2 text-[13px] text-tinta dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                                            <option value="">Usar una ya subida ({fichasSueltas.length})…</option>
                                            {fichasSueltas.map(x => <option key={x.documentoId} value={x.url}>{x.nombre}</option>)}
                                          </select>}
                                        </div>}
                                      </details>
                                    )}
                                    {esElegida && !bloqueada && sinMarca(o) && (
                                      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-linea pt-2.5 dark:border-slate-800">
                                        <p className="min-w-0 flex-1 basis-[14rem] text-[13px] text-tinta dark:text-slate-100">La cotización no dice marca ni modelo.</p>
                                        <button disabled={enCurso} onClick={() => accion(o.id, 'corregir_producto', { marca: 'Genérico', modelo: '', motivo: 'Producto genérico: la cotización no trae marca ni modelo' }, 'Marcado como producto genérico')}
                                          className={`${btnSubir} disabled:opacity-60`}>Es un producto genérico</button>
                                      </div>
                                    )}
                                    {esElegida && !bloqueada && <CompletarDatos key={`c${o.id}`} o={o} puedeEM={puedeAprobar} ocupado={enCurso} onGuardar={completarDatos} />}
                                    <div className="mt-2.5 flex flex-wrap items-center gap-3">
                                      {enCurso ? <span className="inline-flex items-center gap-1.5 text-[13px] text-slate-600"><Loader2 size={14} className="animate-spin" />Procesando…</span>
                                        : o.estado === 'aprobada' ? <span className="text-[13px] font-semibold text-emerald-700">✓ Aprobada</span>
                                        : o.estado === 'en_aprobacion' ? (puedeAprobar
                                          ? <button onClick={() => accion(o.id, 'aprobar', {}, 'Opción aprobada')} className="h-8 rounded-lg bg-emerald-600 px-3 text-[13px] font-semibold text-white hover:bg-emerald-700">Aprobar</button>
                                          : <span className="text-[13px] text-amber-700">Esperando al EM</span>)
                                        : esElegida ? <button disabled={!!falta} title={falta ?? undefined}
                                            onClick={async () => {
                                              if (!fichas.length && !await confirmar({ titulo: 'Este ítem va sin ficha técnica', mensaje: 'Se envía con la cotización y los datos que completaste a mano.', confirmarLabel: puedeAprobar && o.estado !== 'definitiva' ? 'Aprobar igual' : 'Enviar igual' })) return;
                                              await (o.estado === 'definitiva' ? accion(o.id, 'solicitar_aprobacion', {}, 'En aprobación') : accion(o.id, 'firmar_y_enviar', {}, puedeAprobar ? 'Opción aprobada' : 'Opción enviada a aprobar'));
                                            }}
                                            className="h-8 rounded-lg bg-teal-700 px-3 text-[13px] font-semibold text-white hover:bg-teal-800 disabled:opacity-40">{puedeAprobar && o.estado !== 'definitiva' ? 'Aprobar este ítem' : 'Enviar este ítem a aprobar'}</button>
                                        : !enviada && !fichas.length && subirFichaAqui}
                                      <button onClick={() => { setOpcionVista(o.id); setPestanaLinea('cotizado'); }} className="text-[13px] font-medium text-teal-700 hover:underline">Ver detalle o corregir</button>
                                    </div>
                                    {esElegida && !bloqueada && !falta && (o.verificacion?.alertas ?? []).filter(a => a.nivel === 'rojo' && !(a.codigo === 'V1' && sinMarca(o))).map((a, i) => <p key={i} className="mt-1.5 text-xs text-amber-800">Aviso: {a.mensaje}</p>)}
                                    {esElegida && falta && <p className="mt-1.5 text-xs text-amber-800">Para enviarla: {falta.charAt(0).toLowerCase()}{falta.slice(1)}. {(o.tecnico.resultado?.bloqueos.length ?? 0) > 0 && <button onClick={() => setPestanaLinea('ficha')} className="font-semibold text-teal-700 hover:underline">Ver requisitos</button>}</p>}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </>);
                  })()}
                  {!uxV2 && <RankingOpcionesAuditor opciones={vivas.map(o => ({
                    id: o.id, nombre: [o.marca, o.modelo].filter(Boolean).join(' ') || 'Opción sin nombre', proveedor: o.proveedorRazonSocial,
                    fichas: o.respaldos.filter(x => x.tipo === 'ficha_tecnica' && x.vigente).map(x => x.documentoNombre || 'ficha'),
                    estado: o.tecnico.estado, cumple: o.tecnico.resultado?.resumen.cumple ?? null, total: o.tecnico.resultado?.resumen.total ?? null, noCumple: o.tecnico.resultado?.resumen.noCumple ?? null,
                  }))} />}
                  {!uxV2 && sel.opciones.length > 0 && (
                    <div data-no-pdf className="mb-3">
                      <Pestanas id="linea-auditor" valor={pestanaLinea} onCambio={setPestanaLinea} opciones={[
                        { valor: 'cotizado', etiqueta: 'Cotizado', contador: vivas.filter(tienePrecio).length },
                        { valor: 'ficha', etiqueta: 'Ficha y requisitos', ...(requisitosAbiertos ? { contador: requisitosAbiertos } : {}) },
                        { valor: 'avanzado', etiqueta: 'Detalle avanzado' },
                      ]} />
                    </div>
                  )}
                  {/* Sin cotizaciones no hay pestañas: debajo del aviso van las otras formas de agregar un producto (link, ficha, a mano). */}
                  {(vistaItem !== 'precios' || vivas.length === 0) && contenidoLinea(sel, vistaItem === 'precios' ? 'cotizado' : vistaItem)}
                </div>
            </>
          );

          // v2: la lista se pagina (15 por página, sin scroll anidado) y la comparación del ítem queda siempre a la vista, al lado.
          const POR_PAG = 15;
          const paginas = Math.max(1, Math.ceil(visibles.length / POR_PAG));
          const pg = Math.min(paginaItems, paginas - 1);
          const filasLista = uxV2 ? visibles.slice(pg * POR_PAG, (pg + 1) * POR_PAG) : visibles;
          return (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(240px,300px)_minmax(0,1fr)] items-start">
              {/* Lista de líneas: una fila por línea con su estado; queda fija al bajar por el detalle. */}
              <div className={`rounded-2xl border border-zinc-200 bg-white overflow-hidden ${uxV2 ? 'lg:flex' : 'lg:sticky lg:top-3 lg:flex lg:max-h-[calc(100vh-1.5rem)]'} flex-col ${detalleMovil ? 'hidden' : 'flex'}`}>
                <div data-no-pdf className="flex flex-wrap gap-1 p-2 border-b border-zinc-100">
                  {([['todos', 'Todos'], ['sinCotizar', 'Sin cotizar'], ['revisar', 'Por revisar'], ['listos', 'Listos']] as const).map(([k, rotulo]) => (
                    <button key={k} onClick={() => { setFiltroItems(k); setPaginaItems(0); }} aria-pressed={filtroItems === k}
                      className={`rounded-md px-2 py-1 text-[12.5px] font-medium ${filtroItems === k ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-zinc-100'}`}>
                      {rotulo} <span className="tabular-nums opacity-75">{k === 'todos' ? panel.lineas.length : panel.lineas.filter(l => grupoDe(l) === k).length}</span>
                    </button>
                  ))}
                </div>
                {panel.lineas.length > 8 && (
                  <div className="p-2 border-b border-zinc-100">
                    <input value={buscarLinea} onChange={e => { setBuscarLinea(e.target.value); setPaginaItems(0); }} placeholder={`Buscar entre ${panel.lineas.length} ítems…`}
                      className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-[13px] text-slate-700 outline-none focus:border-teal-500" />
                  </div>
                )}
                {uxV2 && !imprimir && (() => {
                  const listos = listasParaEnviar.length, k = marcadosParaEnviar.length;
                  const todos = listos > 0 && listasParaEnviar.every(x => paraEnviar.has(x.filaId));
                  return (
                    <div data-no-pdf className="border-b border-zinc-100 px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        {listos > 0 && <button type="button" role="checkbox" aria-checked={todos} onClick={() => setParaEnviar(todos ? new Set() : new Set([...paraEnviar, ...listasParaEnviar.map(x => x.filaId)]))}
                          className="inline-flex items-center gap-2 text-[13px] font-medium text-slate-800"><Casilla marcada={todos} />{listos === 1 ? 'El ítem listo' : `Los ${listos} listos`}</button>}
                        {(k > 0 || listos > 0 || enviandoLote) && <button onClick={enviarListasAAprobar} disabled={!k || !!enviandoLote || ocupadoGeneral}
                          className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal-700 px-3 text-[13px] font-semibold text-white hover:bg-teal-800 disabled:opacity-40">
                          {enviandoLote ? <><Loader2 size={13} className="animate-spin" />{enviandoLote.actual} de {enviandoLote.total}…</> : <>{puedeAprobar ? 'Aprobar' : 'Enviar a aprobar'}{k > 0 && ` (${k})`}</>}
                        </button>}
                      </div>
                      <p className="mt-1 text-xs text-slate-600">{k > 0 ? 'Va el precio y la ficha de la cotización elegida.' : enviables.length > 0 ? 'Marca los ítems que quieres enviar.' : 'Cuando un ítem tenga su cotización elegida y completa, márcalo aquí para enviarlo.'}</p>
                    </div>
                  );
                })()}
                <ul className={`${uxV2 ? '' : 'lg:overflow-y-auto'} divide-y divide-zinc-100 dark:divide-slate-800`}>
                  {filasLista.map(l => {
                    const e = estadoDeLinea(l), activa = l.filaId === sel.filaId;
                    const envio = uxV2 ? envioDe(l) : null, marcado = !!envio && !envio.falta && paraEnviar.has(l.filaId);
                    return (
                      <li key={l.filaId} className="relative">
                        {envio && <button type="button" data-no-pdf role="checkbox" aria-checked={marcado} aria-label={`Marcar el ítem ${etiquetaItem.get(l.filaId)} para enviarlo a aprobar`}
                          title={envio.falta ? `Todavía no se puede enviar: ${envio.falta}` : 'Marcar para enviar a aprobar'}
                          onClick={() => {
                            if (envio.falta) { setLineaSel(l.filaId); setPestanaLinea('precios'); setDetalleMovil(true); toast.info(`El ítem ${etiquetaItem.get(l.filaId)} todavía no se puede enviar`, envio.falta); return; }
                            setParaEnviar(prev => { const n = new Set(prev); if (marcado) n.delete(l.filaId); else n.add(l.filaId); return n; });
                          }}
                          className="absolute bottom-1.5 left-1.5 z-10 grid h-9 w-9 place-items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"><Casilla marcada={marcado} tenue={!!envio.falta} /></button>}
                        <button onClick={() => { setLineaSel(l.filaId); setDetalleMovil(true); if (window.innerWidth < 1024) setTimeout(() => document.getElementById('lineas-auditor')?.scrollIntoView({ block: 'start' }), 0); }} aria-current={activa}
                          className={`w-full text-left px-3 py-2.5 border-l-2 transition-colors duration-150 ${activa ? 'bg-teal-50/70 border-teal-600' : 'border-transparent hover:bg-zinc-50'} ${l.noOfertada ? 'opacity-60' : ''}`}>
                          <span className="flex items-baseline gap-2">
                            <span className={`w-8 text-xs font-semibold tabular-nums shrink-0 ${activa ? 'text-teal-800' : 'text-slate-500'}`}>{etiquetaItem.get(l.filaId)}</span>
                            <span className={`text-[13px] leading-snug line-clamp-2 ${activa ? 'font-medium text-slate-900' : 'text-slate-700'}`} title={l.detalle}>{l.detalle}</span>
                          </span>
                          <span className="mt-1 flex items-center gap-1.5 text-xs text-slate-600 pl-10">
                            <span aria-hidden className={`w-1.5 h-1.5 rounded-full shrink-0 ${e.color}`} />
                            <span className="truncate">{e.texto}</span>
                            {!uxV2 && e.costo != null && <span className="ml-auto tabular-nums text-slate-700">{fmtCLP(e.costo)}</span>}
                          </span>
                          {uxV2 && !l.noOfertada && (() => {
                            const c = cotizadoDeLinea(l);
                            return <span className="mt-1 flex flex-wrap gap-x-3 pl-10 text-xs tabular-nums text-slate-600">
                              <span>Costeo <b className="font-semibold text-slate-900">{fmtCLP(l.costeadoNeto)}</b></span>
                              {c && <span>Cotizado <b className={`font-semibold ${c.neto != null && l.costeadoNeto && c.neto > l.costeadoNeto ? 'text-red-700' : 'text-slate-900'}`}>{fmtCLP(c.neto ?? c.documento)}</b></span>}
                            </span>;
                          })()}
                        </button>
                      </li>
                    );
                  })}
                  {visibles.length === 0 && <li className="px-3 py-4 text-[13px] text-slate-600">{q ? `Ningún ítem contiene «${buscarLinea}».` : 'Ningún ítem en este grupo.'}</li>}
                </ul>
                {uxV2 && paginas > 1 && (
                  <div data-no-pdf className="flex items-center justify-between border-t border-zinc-100 px-3 py-1.5 text-xs text-slate-600">
                    <button className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-50 disabled:opacity-40" disabled={pg === 0} onClick={() => setPaginaItems(pg - 1)}>‹</button>
                    <span className="tabular-nums">{pg * POR_PAG + 1}–{Math.min((pg + 1) * POR_PAG, visibles.length)} de {visibles.length}</span>
                    <button className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-50 disabled:opacity-40" disabled={pg >= paginas - 1} onClick={() => setPaginaItems(pg + 1)}>›</button>
                  </div>
                )}
              </div>

              {/* La línea elegida */}
              <div className={`@container rounded-2xl border border-zinc-200 bg-white min-w-0 lg:block ${detalleMovil ? '' : 'hidden'} ${sel.noOfertada ? 'opacity-80' : ''}`}>
                <button data-no-pdf onClick={() => setDetalleMovil(false)} className="lg:hidden block w-full border-b border-zinc-100 px-5 py-2.5 text-left text-[13px] font-semibold text-teal-700">‹ Volver a la lista de ítems</button>
                {detalleInterno}
              </div>
            </div>
          );
        })()}
      </section>}

      {/* ── Mensaje único por proveedor: la tarjeta y cada mensaje se pliegan (la lista es larga) ── */}
      {ver('cotizaciones') && panel.mensajes.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta overflow-hidden">
          <div className="px-5 py-3 flex items-center gap-2">
            <button onClick={() => setMensajesAbierto(v => !v)} className="flex items-center gap-2 text-left flex-1 min-w-0">
              {msgAbierto ? <ChevronDown size={14} className="text-slate-500 shrink-0" /> : <ChevronRight size={14} className="text-slate-500 shrink-0" />}
              <h3 className="text-[13.5px] font-semibold text-zinc-900 whitespace-nowrap">Mensaje al proveedor</h3>
              <span className="text-[12.5px] text-slate-500 truncate">— {panel.mensajes.length} proveedor{panel.mensajes.length === 1 ? '' : 'es'}{panel.mensajes.some(m => m.bloquea) ? ` · ${panel.mensajes.filter(m => m.bloquea).length} con algo que bloquea` : ''}. Lo envías tú.</span>
            </button>
            {msgAbierto && (
              <button onClick={() => setMensajesAbiertos(prev => prev.size === panel.mensajes.length ? new Set() : new Set(panel.mensajes.map(m => m.opcionIds.join('-'))))}
                className="text-[12.5px] font-semibold text-teal-700 hover:underline whitespace-nowrap">
                {msgAbiertos.size === panel.mensajes.length ? 'Plegar todos' : 'Desplegar todos'}
              </button>
            )}
          </div>
          {msgAbierto && (
            <ul className="divide-y divide-zinc-100 dark:divide-slate-800 border-t border-zinc-100">
              {panel.mensajes.map(m => {
                const clave = m.opcionIds.join('-'), abierto = msgAbiertos.has(clave);
                return (
                  <li key={clave} className="px-5 py-2.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button onClick={() => setMensajesAbiertos(prev => { const n = new Set(prev); if (n.has(clave)) n.delete(clave); else n.add(clave); return n; })}
                        className="flex items-center gap-1.5 text-left min-w-0">
                        {abierto ? <ChevronDown size={13} className="text-slate-500 shrink-0" /> : <ChevronRight size={13} className="text-slate-500 shrink-0" />}
                        <span className="text-[13.5px] font-semibold text-zinc-800">{m.proveedor}</span>
                      </button>
                      {m.bloquea && <span className="text-xs font-semibold text-red-700">responde algo que bloquea</span>}
                      <span className="text-xs text-slate-500">{m.preguntas} pregunta{m.preguntas === 1 ? '' : 's'}</span>
                      <span className="text-[12.5px] text-slate-500 truncate">{[m.vendedor, m.email, m.telefono].filter(Boolean).join(' · ')}</span>
                      <button onClick={() => { navigator.clipboard?.writeText(m.texto); toast.success('Mensaje copiado'); }}
                        className="ml-auto px-2.5 py-1 rounded-md border border-zinc-200 text-[12.5px] font-semibold text-zinc-600 hover:bg-zinc-50">Copiar</button>
                    </div>
                    {abierto && <pre className="mt-2 whitespace-pre-wrap text-[13px] text-zinc-600 bg-zinc-50 rounded-lg px-3 py-2 font-sans">{m.texto}</pre>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* ── Más herramientas: lo que NO pide el comparador técnico, guardado aparte para no estorbar ── */}
      {!uxV2 && <details className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta overflow-hidden" open={imprimir}>
        <summary className="cursor-pointer px-5 py-3.5 text-[13.5px] font-semibold text-zinc-900 flex items-center gap-2">
          Más herramientas <span className="text-[12.5px] font-normal text-slate-500">— posición de precio, costos asociados, avance a PRE-POSTULACIÓN y datos para OBUMA</span>
        </summary>
        <div className="p-4 space-y-4 border-t border-zinc-100 bg-zinc-50/40">
          <PosicionPrecioCard posicion={panel.posicion ?? null} calculando={calculandoPosicion} onCalcular={calcularPosicion} />
      {/* ── Avance a PRE-POSTULACIÓN (avance parcial permitido salvo licitación GLOBAL) ── */}
      <div className={`rounded-2xl border px-5 py-3 text-[13.5px] ${panel.avance.puede ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-zinc-200 bg-white text-zinc-600'}`}>
        <span className="font-semibold">{panel.avance.puede ? '✓ Listo para PRE-POSTULACIÓN' : 'Avance a PRE-POSTULACIÓN'}</span>
        <span className="ml-2">{panel.avance.mensaje}</span>
        <span className="ml-2 text-slate-500">({panel.avance.aprobadas} de {panel.avance.ofertadas} ítems ofertados con opción aprobada)</span>
      </div>

      {/* ── Costos asociados (compromisos de las bases con costo) ── */}
      <CostosAsociados costos={panel.costosAsociados} total={panel.totalCostosAsociados} lineas={panel.lineas}
        onAccion={accionLinea} onAnular={id => { setTexto(''); setModal({ tipo: 'anular_costo', ref: id }); }} />

          {puedeERP && (
            <div className="flex items-center gap-3 text-[12.5px]">
              <span className="text-slate-500">Datos OBUMA (opciones firmadas):</span>
              <a href={`/api/negocios/${negocioId}/auditor/obuma?tipo=proveedores&incluir=firmadas`} className="text-teal-700 hover:underline">Proveedores CSV</a>
              <a href={`/api/negocios/${negocioId}/auditor/obuma?tipo=productos&incluir=firmadas`} className="text-teal-700 hover:underline">Productos CSV</a>
            </div>
          )}
        </div>
      </details>}

      <Modal open={docAbierto !== null} onClose={() => { setDocAbierto(null); setEditandoLectura(false); }} size="xl" title={panel.documentos.find(x => x.documentoId === docAbierto)?.nombre || 'Cotización'}
        subtitle={(() => { const d = panel.documentos.find(x => x.documentoId === docAbierto); return d ? [d.proveedor, d.rut, d.fechaEmision, d.formalidad === 'informal' ? 'informal' : d.leido ? 'formal' : ''].filter(Boolean).join(' · ') : undefined; })()}
        footer={(() => {
          const d = panel.documentos.find(x => x.documentoId === docAbierto);
          if (!d) return null;
          const ocupadaDoc = leyendo.has(d.url);
          return (
            <div className="flex items-center gap-2 flex-wrap w-full">
              <a href={d.url} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 text-[13.5px] font-semibold hover:bg-zinc-50 flex items-center gap-1.5"><ExternalLink size={13} /> Ver el archivo</a>
              {!d.leido && <button onClick={() => leerDocumento(d)} disabled={ocupadaDoc} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-[13.5px] font-semibold hover:bg-amber-700 disabled:opacity-60 flex items-center gap-1.5"><Escanear size={13} /> {d.error ? 'Reintentar la lectura' : 'Leer con IA'}</button>}
              {d.leido && <button onClick={() => releerDocumento(d)} disabled={ocupadaDoc} title="Analiza de nuevo esta cotización con los dos lectores de texto a la vez (útil cuando el Lector leyó mal)" className="px-3 py-1.5 rounded-lg border border-teal-200 text-teal-700 text-[13.5px] font-semibold hover:bg-teal-50 disabled:opacity-60">Volver a leer</button>}
              {d.leido && d.productos.some(p => !p.filaId && !p.esCargo && p.precioDocumento != null) && <button onClick={() => emparejarDeNuevo(d)} className="px-3 py-1.5 rounded-lg border border-amber-200 text-amber-800 text-[13.5px] font-semibold hover:bg-amber-50">Emparejar de nuevo</button>}
              {ocupadaDoc && <span className="flex items-center gap-1.5 text-[13px] text-amber-700"><Loader2 size={13} className="animate-spin" /> Leyendo…</span>}
              <button onClick={() => { setDocAbierto(null); setEditandoLectura(false); }} className="ml-auto px-4 py-1.5 text-[13px] font-semibold text-zinc-600 hover:text-zinc-900">Cerrar</button>
            </div>
          );
        })()}>
        {(() => {
          const d = panel.documentos.find(x => x.documentoId === docAbierto);
          if (!d) return null;
          if (d.error) return <p className="text-[13.5px] text-red-600 flex items-center gap-1.5"><Alerta size={14} /> {d.error}</p>;
          if (!d.leido) return <p className="text-[13.5px] text-slate-600">Esta cotización todavía no se lee. Usa «Leer con IA» para que el Lector saque sus productos y precios.</p>;
          const falloRelectura = d.fallaRelectura ? <p className="mb-2 flex items-start gap-1.5 text-[13px] text-amber-800"><Alerta size={14} className="mt-0.5 shrink-0" /> El último intento de volver a leerla falló: {d.fallaRelectura} Se muestra la lectura anterior.</p> : null;
          if (editandoLectura) return <EditorLectura key={d.extraccionId} d={d} ocupado={leyendo.has(d.url)} onGuardar={x => corregirLectura(d, x)} onCancelar={() => setEditandoLectura(false)} />;
          return (<>
            {falloRelectura}
            <PreguntaMoneda d={d} ocupado={leyendo.has(d.url)} onResponder={responderMoneda} />
            <ResumenCuentas d={d} ocupado={leyendo.has(d.url)} onCorregir={x => corregirLectura(d, x)} onEditar={() => setEditandoLectura(true)} />
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead><tr className="text-left text-xs text-slate-500"><th className="py-2 pr-3 font-semibold">Producto</th><th className="py-2 pr-3 font-semibold text-right">Neto</th><th className="py-2 pr-3 font-semibold text-right">Con IVA</th><th className="py-2 pr-3 font-semibold">Cant.</th><th className="py-2 font-semibold">Ítem al que va</th></tr></thead>
                <tbody>
                  {d.productos.map(p => (
                    <tr key={p.idx} className="border-t border-zinc-100 align-top">
                      <td className="py-2 pr-3 font-medium text-zinc-900">{p.nombre}</td>
                      <td className="py-2 pr-3 text-right font-semibold tabular-nums text-zinc-900 whitespace-nowrap">{p.precio != null ? fmtCLP(netoYConIva(p.precio, p.iva).neto ?? p.precio) : p.otraMoneda ? enMoneda(p.otraMoneda.moneda, p.otraMoneda.precio) : <span className="font-normal text-slate-500">sin precio legible</span>}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-slate-600 whitespace-nowrap">{p.otraMoneda ? <span className="text-amber-700">sin pasar a pesos</span> : p.precio == null ? '' : p.iva === 'no_declarado' ? <span className="text-amber-700">no dice si lleva IVA</span> : fmtCLP(netoYConIva(p.precio, p.iva).conIva)}</td>
                      <td className="py-2 pr-3 text-slate-600">{p.cantidad ?? '—'}</td>
                      <td className="py-2">
                        {p.complementoDe ? <span className="text-teal-800">＋ Sumado a <button onClick={() => { setDocAbierto(null); irALinea(p.complementoDe!.filaId); }} className="font-semibold underline">{p.complementoDe.nombre} (ítem {etiquetaItem.get(p.complementoDe.filaId)})</button></span>
                          : p.esCargo ? <span className="text-slate-500">cargo aparte (flete/despacho): no es un producto</span>
                          : p.filaId ? (
                            <select value={p.filaId} title="Cambiar el ítem de este producto, o quitarlo de él"
                              onChange={e => {
                                if (p.opcionId == null) return;
                                if (e.target.value === '__quitar') accion(p.opcionId, 'descartar', { motivo: 'Emparejada con el ítem equivocado: se quitó del ítem (el producto queda libre para asignarlo).' }, 'Producto quitado del ítem');
                                else accion(p.opcionId, 'mover_linea', { filaId: e.target.value }, 'Producto movido a otro ítem');
                              }}
                              className="text-[12.5px] border border-emerald-200 rounded-md px-1.5 py-1 bg-emerald-50/50 text-emerald-700 font-semibold max-w-[320px]">
                              {lineasSinAsignar.map(l => <option key={l.id} value={l.id}>→ {l.label}</option>)}
                              <option value="__quitar">✕ Quitar del ítem</option>
                            </select>
                          ) : p.precioDocumento != null ? (
                            <select defaultValue="" onChange={e => asignar(d, p.idx, e.target.value)} className="text-[12.5px] border border-amber-300 rounded-md px-1.5 py-1 bg-amber-50 text-amber-900 max-w-[320px]">
                              <option value="">Sin ítem — asignar a…</option>
                              {lineasSinAsignar.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                            </select>
                          ) : <span className="text-slate-500">sin precio: no se puede asignar</span>}
                          {!p.complementoDe && !p.esCargo && !p.filaId && p.precio != null && principalesParaComplemento.length > 0 && (
                            <select defaultValue="" onChange={e => sumarComoComplemento(d, p.idx, e.target.value)} title="Accesorio que va junto a un producto cotizado: su costo se suma al de esa opción"
                              className="ml-1.5 text-[12.5px] border border-teal-300 rounded-md px-1.5 py-1 bg-white text-zinc-700 max-w-[320px]">
                              <option value="">＋ Sumar como complemento de…</option>
                              {principalesParaComplemento.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                            </select>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>);
        })()}
      </Modal>
      <Modal open={fichaPorResolver !== null} onClose={() => setFichaPorResolver(null)} title={fichaPorResolver?.res.estado === 'linea_distinta' ? 'La ficha no parece de este ítem' : fichaPorResolver?.res.estado === 'producto_distinto' ? (fichaPorResolver.res.parecido || !fichaPorResolver.res.modelo ? '¿Es el mismo producto?' : 'La ficha es de otro producto') : 'Elige el producto de la ficha'} size="md"
        footer={<button onClick={() => setFichaPorResolver(null)} className="px-4 py-2 text-[13px] font-semibold text-zinc-600 hover:text-zinc-900">Cancelar</button>}>
        {fichaPorResolver?.res.estado === 'linea_distinta' ? (
          <div className="space-y-3 text-[13px] text-zinc-700">
            <p>«{fichaPorResolver.nombre}» es de <b>{[fichaPorResolver.res.marca, fichaPorResolver.res.modelo].filter(Boolean).join(' ') || fichaPorResolver.res.nombre}</b> y no parece ser del ítem <b>{fichaPorResolver.res.lineaElegida}</b>. {fichaPorResolver.res.motivo}</p>
            <div className="flex flex-wrap gap-2">
              {fichaPorResolver.res.lineaSugerida && <button onClick={() => { const { url, nombre, moverDe } = fichaPorResolver; const filaId = fichaPorResolver.res.lineaSugerida.filaId; setFichaPorResolver(null); subirFichasDesdeUrl(url, nombre, { filaId }, moverDe); }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[13.5px] font-semibold hover:bg-emerald-700">Pasarla a «{fichaPorResolver.res.lineaSugerida.detalle}»</button>}
              <button onClick={() => resolverFicha({ forzar: true, productoIdx: fichaPorResolver.res.productoIdx })} className="px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 text-[13.5px] font-semibold hover:bg-zinc-50">Sí es de este ítem: usarla igual</button>
            </div>
          </div>
        ) : fichaPorResolver?.res.estado === 'producto_distinto' ? (
          <div className="space-y-3 text-[13px] text-zinc-700">
            {fichaPorResolver.res.parecido
              ? <p>La ficha «{fichaPorResolver.nombre}» es del modelo <b>{[fichaPorResolver.res.marca, fichaPorResolver.res.modelo].filter(Boolean).join(' ')}</b> y esta opción está como <b>{fichaPorResolver.res.modeloOpcion}</b>. Se diferencian en una sola letra o número: <b>probablemente es el mismo producto</b> y la cotización o la ficha tiene un error de tipeo. Si lo es, úsala igual.</p>
              : !fichaPorResolver.res.modelo
              ? <p>La ficha «{fichaPorResolver.nombre}» no imprime el modelo (dice solo <b>{fichaPorResolver.res.marca || 'la marca'}</b>) y esta opción es <b>{fichaPorResolver.res.modeloOpcion || 'otro producto'}</b>. No se puede confirmar sola: si la bajaste de la página de ese producto, úsala igual.</p>
              : <p>«{fichaPorResolver.nombre}» corresponde a <b>{[fichaPorResolver.res.marca, fichaPorResolver.res.modelo].filter(Boolean).join(' ') || 'otro producto'}</b>, no a <b>{fichaPorResolver.res.modeloOpcion || 'el de esta opción'}</b>. Todavía no se comparó contra ella.</p>}
            <div className="flex flex-wrap gap-2">
              {fichaPorResolver.res.parecido && <button onClick={() => resolverFicha({ forzar: true })} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[13.5px] font-semibold hover:bg-emerald-700">Sí, es el mismo: usar la ficha</button>}
              {fichaPorResolver.ref.opcionId != null && (() => {
                const filaId = (panel?.lineas || []).find(l => l.opciones.some(o => o.id === fichaPorResolver.ref.opcionId))?.filaId;
                return filaId ? <button onClick={() => { const { url, nombre, moverDe } = fichaPorResolver; setFichaPorResolver(null); subirFichasDesdeUrl(url, nombre, { filaId }, moverDe); }}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-[13.5px] font-semibold hover:bg-amber-700">Crear una opción nueva con esta ficha</button> : null;
              })()}
              <button onClick={() => resolverFicha({ forzar: true })} className={`px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 text-[13.5px] font-semibold hover:bg-zinc-50 ${fichaPorResolver.res.parecido ? 'hidden' : ''}`}>Es el mismo producto: usarla igual</button>
            </div>
          </div>
        ) : (
          <div className="space-y-2 text-[13px] text-zinc-700">
            <p>{fichaPorResolver?.res.motivo}</p>
            {(fichaPorResolver?.res.productos || []).map((p: { idx: number; nombre: string }) => (
              <button key={p.idx} onClick={() => resolverFicha({ productoIdx: p.idx })} className="block w-full text-left px-3 py-2 rounded-lg border border-zinc-200 hover:bg-amber-50 hover:border-amber-300">{p.nombre}</button>
            ))}
          </div>
        )}
      </Modal>
      {(() => {
        // Acciones que sacan algo del flujo: el aviso dice qué pasa y el botón dice exactamente qué se hace (no un «Confirmar» genérico).
        const lineaModal = modal?.tipo === 'no_ofertar' ? etiquetaItem.get(String(modal.ref)) : null;
        const t = ({
          no_ofertar: { titulo: `¿Sacar el ítem ${lineaModal ?? ''} de la oferta?`, boton: `Sí, sacar el ítem ${lineaModal ?? ''}`,
            aviso: 'El ítem no se oferta: sale del resumen, del margen y de Pre-postulación, y no se le genera anexo. Si la licitación es global (suma alzada) no se puede postular sin ella. Se puede volver a ofertar después.' },
          descartar: { titulo: '¿Descartar esta opción?', boton: 'Sí, descartarla', aviso: 'La opción sale de la comparación del ítem. Queda en «opciones descartadas» y se puede restaurar.' },
          retirar: { titulo: '¿Retirar la aprobación de esta opción?', boton: 'Sí, retirar la aprobación', aviso: 'La opción vuelve a «verificada», sin firma: podrás sumarle complementos, cambiar documentos o elegir otra, y después volver a aprobarla. Si ya se crearon anexos o se avanzó a Compras con ella, revísalos.' },
          rechazar: { titulo: '¿Rechazar esta opción?', boton: 'Rechazar y devolver', aviso: 'Vuelve al asistente con tu comentario. Tendrá que corregirla y volver a enviarla a aprobar.' },
          anular_costo: { titulo: '¿Anular este costo asociado?', boton: 'Sí, anularlo', aviso: 'Deja de sumarse al costo. Se puede restaurar.' },
        } as Record<string, { titulo: string; boton: string; aviso: string }>)[modal?.tipo || 'descartar'];
        return (
      <Modal open={modal !== null} onClose={() => setModal(null)} title={t.titulo} size="md"
        footer={<>
          <button onClick={() => setModal(null)} className="px-4 py-2 rounded-lg border border-zinc-200 text-[13px] font-semibold text-zinc-700 hover:bg-zinc-50">Cancelar</button>
          <button onClick={confirmarModal} disabled={!texto.trim()} className="px-4 py-2 rounded-lg bg-red-600 text-white text-[13px] font-semibold hover:bg-red-700 disabled:opacity-50">{t.boton}</button>
        </>}>
        <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">{t.aviso}</p>
        <label className="block text-[13px] font-medium text-slate-700 mb-1">{modal?.tipo === 'rechazar' ? 'Comentario para el asistente' : 'Motivo'} <span className="font-normal text-slate-500">(obligatorio)</span></label>
        <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={3} autoFocus
          placeholder={({ descartar: 'Motivo del descarte (obligatorio)…', rechazar: 'Comentario para el asistente (obligatorio)…', retirar: 'Por qué se retira la aprobación (obligatorio)…', no_ofertar: 'Motivo por el que no se oferta este ítem (obligatorio)…', anular_costo: 'Por qué este costo no aplica (obligatorio)…' } as Record<string, string>)[modal?.tipo || 'descartar']}
          className="w-full border border-zinc-200 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-amber-400" />
      </Modal>
        );
      })()}
    </div>
    </ImprimirCtx.Provider>
  );
}

const MATERIAS = ['capacitacion', 'instalacion', 'puesta_en_marcha', 'despacho', 'visitas', 'mantencion', 'garantia_extendida', 'repuestos', 'calibracion', 'personalizacion', 'otro'];

function CostosAsociados({ costos, total, lineas, onAccion, onAnular }: {
  costos: PanelAuditorDTO['costosAsociados']; total: number; lineas: LineaAuditorDTO[];
  onAccion: (accion: string, extra: Record<string, unknown>, ok?: string) => Promise<void>; onAnular: (id: number) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [nuevo, setNuevo] = useState({ materia: 'capacitacion', cuantificacion: '', filaId: '', monto: '' });
  const [montos, setMontos] = useState<Record<number, string>>({});
  const activos = costos.filter(c => !c.anulado), sinMonto = activos.filter(c => c.montoEstimado == null).length;
  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta overflow-hidden">
      <button onClick={() => setAbierto(a => !a)} className="w-full px-5 py-3.5 flex items-center gap-2 text-left hover:bg-zinc-50">
        {abierto ? <ChevronDown size={14} className="text-slate-500" /> : <ChevronRight size={14} className="text-slate-500" />}
        <h3 className="text-[13.5px] font-semibold text-zinc-900">Costos asociados</h3>
        <span className="text-[12.5px] text-slate-500">— compromisos de las bases que cuestan plata: solo suben el costo, sin margen, y los estimas tú</span>
        <span className="ml-auto text-[13px] font-semibold text-zinc-700">{activos.length} activo{activos.length === 1 ? '' : 's'} · {fmtCLP(total)}{sinMonto > 0 && <span className="text-red-600"> · {sinMonto} sin estimar</span>}</span>
      </button>
      {abierto && (
        <div className="px-5 pb-4">
          {costos.length === 0 && <p className="text-[13px] text-slate-500 mb-3">Todavía no hay costos asociados. El verificador técnico los crea al detectar compromisos de las bases; también puedes agregar uno a mano.</p>}
          <ul className="divide-y divide-zinc-100 dark:divide-slate-800 mb-3">
            {costos.map(c => (
              <li key={c.id} className={`py-2 flex items-start gap-3 flex-wrap ${c.anulado ? 'opacity-50' : ''}`}>
                <div className="flex-1 min-w-[240px]">
                  <p className="text-[13.5px] font-semibold text-zinc-800">{c.materia.replace(/_/g, ' ')}{c.cuantificacion ? ` · ${c.cuantificacion}` : ''}
                    <span className="ml-2 text-xs font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">ESTIMACIÓN</span>
                    {c.origen === 'tecnico' && <span className="ml-1 text-xs text-slate-500">detectado por el verificador técnico</span>}</p>
                  {c.exigeBaseLiteral && <p className="text-[12.5px] text-slate-600">«{c.exigeBaseLiteral}»{c.fuenteBases ? ` — ${c.fuenteBases}` : ''}</p>}
                  {c.filaId && <p className="text-xs text-slate-500">Ítem {lineas.find(l => l.filaId === c.filaId)?.item ?? '?'}</p>}
                  {c.anulado && <p className="text-[12.5px] text-slate-600">Anulado: {c.comentarioAnulacion}</p>}
                </div>
                {!c.anulado ? <>
                  <input value={montos[c.id] ?? (c.montoEstimado != null ? String(c.montoEstimado) : '')} placeholder="Monto neto"
                    onChange={e => setMontos(m => ({ ...m, [c.id]: e.target.value }))} inputMode="numeric"
                    onBlur={() => { const v = (montos[c.id] ?? '').replace(/[^\d]/g, ''); if (montos[c.id] !== undefined && (v ? Number(v) : null) !== c.montoEstimado) onAccion('estimar_costo_asociado', { id: c.id, monto: v ? Number(v) : null }, 'Estimación guardada'); }}
                    className="w-32 text-right text-[13.5px] font-semibold text-amber-700 bg-amber-50/60 border border-amber-200 rounded-lg px-2 py-1 outline-none focus:border-amber-400" />
                  <button onClick={() => onAnular(c.id)} className="text-[12.5px] text-slate-600 hover:text-red-600">Anular</button>
                </> : <button onClick={() => onAccion('restaurar_costo_asociado', { id: c.id }, 'Costo restaurado')} className="text-[12.5px] text-teal-700 hover:underline">Restaurar</button>}
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-2 flex-wrap text-[13px]">
            <select value={nuevo.materia} onChange={e => setNuevo(n => ({ ...n, materia: e.target.value }))} className="border border-zinc-200 rounded-md px-2 py-1 bg-white">
              {MATERIAS.map(m => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}
            </select>
            <input value={nuevo.cuantificacion} onChange={e => setNuevo(n => ({ ...n, cuantificacion: e.target.value }))} placeholder="Como lo exigen las bases (ej. 8 horas)" className="w-56 border border-zinc-200 rounded-md px-2 py-1" />
            <select value={nuevo.filaId} onChange={e => setNuevo(n => ({ ...n, filaId: e.target.value }))} className="border border-zinc-200 rounded-md px-2 py-1 bg-white max-w-[180px]">
              <option value="">General (toda la licitación)</option>
              {lineas.map(l => <option key={l.filaId} value={l.filaId}>Ítem {l.item}</option>)}
            </select>
            <input value={nuevo.monto} onChange={e => setNuevo(n => ({ ...n, monto: e.target.value.replace(/[^\d]/g, '') }))} placeholder="Monto neto" inputMode="numeric" className="w-28 text-right border border-zinc-200 rounded-md px-2 py-1" />
            <button onClick={async () => { await onAccion('agregar_costo_asociado', { materia: nuevo.materia, cuantificacion: nuevo.cuantificacion, filaId: nuevo.filaId || null, montoEstimado: nuevo.monto || null }, 'Costo asociado agregado'); setNuevo({ materia: 'capacitacion', cuantificacion: '', filaId: '', monto: '' }); }}
              className="px-3 py-1 rounded-md bg-amber-600 text-white font-semibold hover:bg-amber-700">Agregar</button>
          </div>
        </div>
      )}
    </div>
  );
}

function AgregarLink({ filaId, ocupado, onAgregar }: { filaId: string; ocupado: boolean; onAgregar: (filaId: string, url: string) => Promise<boolean> }) {
  const [url, setUrl] = useState('');
  const enviar = async () => { if (url.trim() && await onAgregar(filaId, url.trim())) setUrl(''); };
  return (
    <div className="flex items-center gap-2 mb-3 ml-6">
      <input value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') enviar(); }} disabled={ocupado}
        placeholder="Pega aquí el link del producto (precio de tanteo + técnico)…"
        className="flex-1 max-w-xl text-[13px] border border-zinc-200 rounded-lg px-3 py-1.5 outline-none focus:border-amber-400 disabled:opacity-50" />
      <button onClick={enviar} disabled={ocupado || !url.trim()}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 text-[13px] font-semibold hover:bg-amber-100 disabled:opacity-40">
        {ocupado ? <><Loader2 size={12} className="animate-spin" /> Leyendo página…</> : 'Agregar link'}
      </button>
    </div>
  );
}

// Verificador de costo con IA de UNA opción: ayuda de cinco campos (solo si no quedó verificada) y qué hallazgos del modelo se descartaron por no tener cita.
function CostoIAOpcion({ o, verificando, onVerificar }: { o: OpcionDTO; verificando: boolean; onVerificar: (opcionId: number) => void }) {
  const imprimirIA = useContext(ImprimirCtx);
  const c = o.costoIA;
  const puede = o.via === 'completa' && o.estado !== 'descartada' && !['aprobada', 'en_aprobacion'].includes(o.estado) && o.respaldos.some(r => r.tipo !== 'ficha_tecnica' && r.extraccionId != null);
  const a = o.verificacion?.veredicto !== 'VERIFICADO' ? c?.ayuda : null;
  return (
    <div className="text-[12.5px] text-zinc-600">
      {!c && <p className="text-slate-500">{o.via !== 'completa' ? 'Vía liviana: no corre' : puede ? 'Aún no se verifica' : 'Sin respaldo de costo leído'}</p>}
      {c?.error && <p className="text-red-600">{c.error}</p>}
      {c && !c.error && <p className="text-slate-500">{c.alertas} alerta{c.alertas === 1 ? '' : 's'} agregada{c.alertas === 1 ? '' : 's'} · {c.creadoAt.slice(0, 16).replace('T', ' ')}</p>}
      {a && (
        <div className="mt-1 rounded-md bg-teal-50/60 border border-teal-100 px-2 py-1.5 space-y-0.5">
          {a.diagnostico && <p><b>Diagnóstico:</b> {a.diagnostico}</p>}
          {a.causaProbable && <p><b>Causa probable:</b> {a.causaProbable}</p>}
          {a.preguntaProveedor && <p><b>Pregunta al proveedor:</b> {a.preguntaProveedor}</p>}
          {a.accionConcreta && <p><b>Qué hacer:</b> {a.accionConcreta}</p>}
          {a.datosParaImpacto && <p className="text-slate-600"><b>Impacto:</b> {a.datosParaImpacto}</p>}
        </div>
      )}
      {c && c.descartados.length > 0 && (
        <details className="mt-1" open={imprimirIA}><summary className="cursor-pointer text-xs text-slate-500">{c.descartados.length} hallazgo{c.descartados.length === 1 ? '' : 's'} de la IA descartado{c.descartados.length === 1 ? '' : 's'} (sin cita en el documento)</summary>
          <ul className="text-xs text-slate-500 list-disc ml-4">{c.descartados.slice(0, 6).map((d, i) => <li key={i}>{d}</li>)}</ul></details>
      )}
      {puede && (
        <button onClick={() => onVerificar(o.id)} disabled={verificando}
          className="mt-1 flex items-center gap-1 px-2 py-0.5 rounded-md border border-teal-200 text-teal-700 text-xs font-semibold hover:bg-teal-50 disabled:opacity-50">
          {verificando ? <><Loader2 size={11} className="animate-spin" /> Verificando…</> : c ? 'Volver a verificar' : 'Verificar costo con IA'}
        </button>
      )}
    </div>
  );
}

// Mercado de UNA opción: referencias del MISMO producto (V10), comparador por costo neto (V10-c) y, si la más barata pesa ≥ 5%, la justificación que exige V10.
function MercadoOpcion({ o, buscando, onBuscar, onAccion }: {
  o: OpcionDTO; buscando: boolean; onBuscar: (opcionId: number) => void;
  onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void;
}) {
  const [justificando, setJustificando] = useState(false);
  const [texto, setTexto] = useState('');
  const m = o.mercado;
  const puede = o.via === 'completa' && o.estado !== 'descartada' && !['aprobada', 'en_aprobacion'].includes(o.estado) && !!(o.modelo || o.sku);
  const pideJustificar = !!o.verificacion?.bloqueos.some(b => b.codigo === 'V10');
  return (
    <div className="text-[12.5px] text-zinc-600">
      {!m && <p className="text-slate-500">{o.via !== 'completa' ? 'Vía liviana: no corre' : !(o.modelo || o.sku) ? 'Sin modelo ni SKU no se puede buscar el mismo producto' : 'Aún no se busca'}</p>}
      {m && (
        <>
          {m.error && <p className="text-slate-600">{m.error}</p>}
          {m.comparador.length > 0 && (
            <ul className="mb-1">
              {m.comparador.slice(0, 5).map((f, i) => (
                <li key={i} className={f.origen === 'opcion' ? 'font-semibold text-zinc-800' : ''}>
                  {fmtCLP(f.precioNeto)} · {f.origen === 'opcion' ? 'esta opción' : f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">{f.nombre}</a> : f.nombre}
                </li>
              ))}
            </ul>
          )}
          {m.medianaReferencias != null && <p className="text-slate-500">Mediana de {m.referencias.length} referencia{m.referencias.length === 1 ? '' : 's'}: {fmtCLP(m.medianaReferencias)}</p>}
          {m.mercadoPublico?.neto != null && m.mercadoPublico.n > 0 && <p className="text-slate-500">Mercado público: {fmtCLP(m.mercadoPublico.neto)} ({m.mercadoPublico.n} OC · {m.mercadoPublico.calidad === 'mismo_producto' ? 'mismo producto' : 'comparable, dato débil'})</p>}
          {m.descartadas.length > 0 && <p className="text-slate-500">{m.descartadas.length} descartada{m.descartadas.length === 1 ? '' : 's'} (no eran el mismo modelo)</p>}
          <p className="text-xs text-slate-500">Buscado {m.creadoAt.slice(0, 16).replace('T', ' ')}</p>
        </>
      )}
      {puede && (
        <button onClick={() => onBuscar(o.id)} disabled={buscando}
          className="mt-1 flex items-center gap-1 px-2 py-0.5 rounded-md border border-teal-200 text-teal-700 text-xs font-semibold hover:bg-teal-50 disabled:opacity-50">
          {buscando ? <><Loader2 size={11} className="animate-spin" /> Buscando…</> : m ? 'Volver a buscar' : 'Buscar referencias de mercado'}
        </button>
      )}
      {pideJustificar && (
        <div className="mt-1.5">
          {!justificando
            ? <button onClick={() => setJustificando(true)} className="text-xs font-semibold text-red-600 hover:underline">Justificar por qué no usaste la referencia más barata</button>
            : <>
                <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={2} placeholder="Plazo, garantía, respaldo formal, confiabilidad, stock, despacho, factura…"
                  className="w-full text-[12.5px] border border-zinc-200 rounded-md px-2 py-1 outline-none focus:border-amber-400" />
                <button onClick={() => { onAccion(o.id, 'justificar_ahorro', { texto }, 'Justificación registrada'); setJustificando(false); setTexto(''); }} disabled={texto.trim().length < 10}
                  className="mt-1 px-2 py-0.5 rounded-md bg-amber-600 text-white text-xs font-semibold disabled:opacity-40">Guardar justificación</button>
              </>}
        </div>
      )}
    </div>
  );
}

/** Recuadro del EM dentro del Auditor del negocio: opciones EN APROBACIÓN y requisitos ❓/❌ que el asistente complementó, con sus botones.
 *  No aparece si no hay nada. Lo mismo, de todos los negocios, está en Aprobaciones → «Opciones del Auditor». */
function EsperanAlEM({ panel, etiquetaItem, ocupado, onIrALinea, onAprobar, onRechazar, onAceptar }: {
  panel: PanelAuditorDTO; etiquetaItem: Map<string, string>; ocupado: boolean; onIrALinea: (filaId: string) => void;
  onAprobar: (ids: number[]) => void; onRechazar: (opcionId: number) => void; onAceptar: (items: Array<{ opcionId: number; n: number }>) => void;
}) {
  const ofertadas = panel.lineas.filter(l => !l.noOfertada);
  const porAprobar = ofertadas.flatMap(l => l.opciones.filter(o => o.estado === 'en_aprobacion').map(o => ({ l, o })));
  const complementados = ofertadas.flatMap(l => l.opciones.filter(o => !['descartada', 'en_aprobacion', 'aprobada'].includes(o.estado))
    .flatMap(o => (o.tecnico.resultado?.filas ?? []).filter(f => {
      const e = estadoVisible(f);
      return (e === 'FALTA_DATO' || e === 'NO_CUMPLE') && (o.tecnico.respaldosCelda?.[f.n]?.length ?? 0) > 0;
    }).map(f => ({ l, o, f }))));
  if (!porAprobar.length && !complementados.length) return null;
  const nombre = (o: OpcionDTO) => [o.marca, o.modelo].filter(Boolean).join(' ') || o.producto?.nombre || 'Producto sin identificar';
  const btnSolido = 'px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[13px] font-semibold hover:bg-teal-800 disabled:opacity-50';
  const btnBorde = 'px-3 py-1.5 rounded-lg border border-zinc-200 bg-white text-[13px] font-semibold text-slate-700 hover:bg-zinc-50 disabled:opacity-50';
  return (
    <div className="rounded-2xl border border-teal-300 bg-white shadow-sm overflow-hidden" data-no-pdf>
      <div className="px-5 py-3 bg-teal-50/60 border-b border-teal-100 flex items-center gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-medium text-slate-900">Esperan tu aprobación</h3>
          <p className="text-[13px] text-slate-600">
            {[porAprobar.length && `${porAprobar.length} opci${porAprobar.length === 1 ? 'ón' : 'ones'} por aprobar`,
              complementados.length && `${complementados.length} requisito${complementados.length === 1 ? '' : 's'} complementado${complementados.length === 1 ? '' : 's'} por el asistente`].filter(Boolean).join(' · ')}
          </p>
        </div>
        {complementados.length > 1 && <button disabled={ocupado} onClick={() => onAceptar(complementados.map(c => ({ opcionId: c.o.id, n: c.f.n })))} className={btnBorde}>Dar por cumplidos los {complementados.length}</button>}
        {porAprobar.length > 1 && <button disabled={ocupado} onClick={() => onAprobar(porAprobar.map(p => p.o.id))} className={btnSolido}>{ocupado ? <Loader2 size={14} className="animate-spin" /> : `Aprobar las ${porAprobar.length}`}</button>}
      </div>
      <ul className="divide-y divide-zinc-100 dark:divide-slate-800">
        {porAprobar.map(({ l, o }) => {
          const c = o.verificacion?.costoNetoUnitario ?? null;
          return (
            <li key={`o${o.id}`} className="px-5 py-3 flex items-start gap-4 flex-wrap">
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] text-slate-900">
                  <button onClick={() => onIrALinea(l.filaId)} className="font-semibold hover:underline">Ítem {etiquetaItem.get(l.filaId)}</button> · {nombre(o)} <span className="text-slate-600">· {o.proveedorRazonSocial || 'proveedor sin identificar'}</span>
                </p>
                <dl className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1">
                  <div><dt className="text-xs text-slate-500">Costo neto unitario</dt><dd className="text-[13px] font-semibold tabular-nums text-slate-900">{fmtCLP(c)}<DifCosteo costo={c} costeo={l.costeadoNeto} /></dd></div>
                  <div><dt className="text-xs text-slate-500">En el costeo</dt><dd className="text-[13px] tabular-nums text-slate-800">{fmtCLP(l.costeadoNeto)}</dd></div>
                  {o.firmadaPorNombre && <div><dt className="text-xs text-slate-500">Enviada por</dt><dd className="text-[13px] text-slate-800">{o.firmadaPorNombre}</dd></div>}
                </dl>
              </div>
              <div className="flex items-center gap-2">
                <button disabled={ocupado} onClick={() => onRechazar(o.id)} className={btnBorde}>Rechazar…</button>
                <button disabled={ocupado} onClick={() => onAprobar([o.id])} className={btnSolido}>Aprobar</button>
              </div>
            </li>
          );
        })}
        {complementados.map(({ l, o, f }) => {
          const comp = o.tecnico.respaldosCelda?.[f.n] ?? [];
          const ultimo = comp[comp.length - 1];
          return (
            <li key={`r${o.id}-${f.n}`} className="px-5 py-3 flex items-start gap-4 flex-wrap">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-slate-600">
                  <button onClick={() => onIrALinea(l.filaId)} className="font-semibold text-slate-800 hover:underline">Ítem {etiquetaItem.get(l.filaId)}</button> · {nombre(o)} · requisito {f.n}
                  {f.rojo && <span className="ml-1.5 font-medium text-red-600">· puede dejarnos fuera</span>}
                </p>
                <p className="text-[13.5px] text-slate-900 leading-snug line-clamp-2" title={f.requeridoTexto}>{f.requeridoTexto}</p>
                {ultimo && (
                  <p className="mt-1 text-[13px] text-slate-700">
                    <span className="text-slate-500">{ultimo.url.startsWith('nota:') ? 'Nota' : 'Archivo'} de {ultimo.por}:</span>{' '}
                    {ultimo.nota ? <span className="italic">«{ultimo.nota}»</span> : !ultimo.url.startsWith('nota:') && <a href={ultimo.url} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">{ultimo.nombre}</a>}
                    {comp.length > 1 && <span className="text-slate-500"> (+{comp.length - 1} más)</span>}
                  </p>
                )}
              </div>
              <button disabled={ocupado} onClick={() => onAceptar([{ opcionId: o.id, n: f.n }])} className={btnSolido}>Dar por cumplido</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Valor del selector de destino de una ficha: «o<id>» = esa opción, «l<filaId>» = la línea (la opción nace de la ficha o se suma a la del mismo producto). */
function refDestinoFicha(v: string): { opcionId?: number; filaId?: string } | null {
  if (v.startsWith('o') && Number.isFinite(Number(v.slice(1)))) return { opcionId: Number(v.slice(1)) };
  if (v.startsWith('l') && v.length > 1) return { filaId: v.slice(1) };
  return null;
}

/** Opciones del selector de destino de una ficha, agrupadas por línea: sus opciones abiertas y «nueva opción con esta ficha». */
function OpcionesDestinoFicha({ panel, etiquetaItem, excluirOpcionId }: { panel: PanelAuditorDTO; etiquetaItem: Map<string, string>; excluirOpcionId?: number }) {
  return <>
    {panel.lineas.filter(l => !l.noOfertada).map(l => (
      <optgroup key={l.filaId} label={`Ítem ${etiquetaItem.get(l.filaId)} · ${l.detalle.slice(0, 50)}`}>
        {l.opciones.filter(o => o.id !== excluirOpcionId && !['descartada', 'en_aprobacion', 'aprobada'].includes(o.estado)).map(o => (
          <option key={o.id} value={`o${o.id}`}>{[o.marca, o.modelo].filter(Boolean).join(' ') || 'Producto sin identificar'} · {o.proveedorRazonSocial || 'sin proveedor'}</option>
        ))}
        <option value={`l${l.filaId}`}>＋ Nueva opción con esta ficha</option>
      </optgroup>
    ))}
  </>;
}

/** Dónde va el Auditor: cuántas líneas a ofertar pasaron cada paso, cuál toca ahora y qué hacer (lo que muestra el encabezado). */
function recorridoAuditor(panel: PanelAuditorDTO, puedeAprobar: boolean, enLote: number) {
  const ofertadas = panel.lineas.filter(l => !l.noOfertada);
  const vivas = (l: LineaAuditorDTO) => l.opciones.filter(o => o.estado !== 'descartada');
  const conOpcion = ofertadas.filter(l => vivas(l).length > 0);
  const comparadas = ofertadas.filter(l => vivas(l).some(o => o.via === 'liviana' || o.tecnico.resultado || sinRequisitos(o)));   // sin requisitos en las bases = nada que comparar
  const firmadas = ofertadas.filter(l => l.opcionDefinitivaId != null);
  const aprobadas = ofertadas.filter(l => l.opciones.some(o => o.estado === 'aprobada'));
  const pasos = [
    { titulo: 'Cotizaciones', hechas: conOpcion.length },
    { titulo: 'Comparar', hechas: comparadas.length },
    { titulo: 'Enviar a aprobar', hechas: firmadas.length },
    { titulo: 'Aprobar', hechas: aprobadas.length },
  ];
  const total = ofertadas.length;
  const actualIdx = pasos.findIndex(p => p.hechas < total);
  const actual = actualIdx === -1 ? pasos.length : actualIdx;
  const et = etiquetasDeItem(panel.lineas);
  const n = (k: number) => `${k} ítem${k === 1 ? '' : 's'}`;
  let texto: string;
  let accion: { tipo: 'subir' | 'comparar' | 'lote' | 'fichas' | 'asignar_fichas' | 'linea' | 'prepostulacion' | 'esperar'; filaId?: string };
  if (actual === 0) {
    const faltan = total - conOpcion.length;
    texto = `Faltan cotizaciones en ${faltan === total ? (total === 1 ? 'el ítem' : `los ${total} ítems`) : `${n(faltan)} de ${total}`}. Súbelas (PDF, foto, Word o Excel): se leen solas y cada producto va a su ítem.`
      + ((panel.linksPendientes?.length ?? 0) > 0 ? ' Si todavía no las tienes, trae los links que ya están en el costeo.' : '');
    accion = { tipo: 'subir' };
  } else if (actual === 1) {
    const l = ofertadas.find(x => !comparadas.includes(x))!;
    texto = `Compara ${total - comparadas.length === 1 ? 'el ítem que falta' : `los ${total - comparadas.length} ítems que faltan`} contra los requisitos de las bases: la IA revisa cada producto, de a tres a la vez. Deja esta página abierta mientras termina.`;
    accion = { tipo: 'comparar', filaId: l.filaId };
  } else if (actual === 2) {
    const l = ofertadas.find(x => x.opcionDefinitivaId == null)!;
    // Si ninguna opción de la línea se puede firmar todavía, se dice por qué (la primera razón de la opción más avanzada).
    const motivos = l.opciones.filter(o => ['tanteo', 'formalizada', 'verificada'].includes(o.estado)).map(motivoNoFirmable);
    const traba = motivos.length && motivos.every(Boolean) ? motivos[0] : null;
    // Ninguna opción cumple todavía y al menos una solo espera un dato: con las fichas se resuelven juntas, no de a una.
    const sinDato = ofertadas.filter(x => x.opcionDefinitivaId == null && !vivas(x).some(o => o.via === 'liviana' || o.tecnico.resultado?.estado === 'CUMPLE')
      && vivas(x).some(o => o.tecnico.resultado && o.tecnico.resultado.estado !== 'NO_CUMPLE')).length;
    if (enLote > 1) {
      texto = `${enLote} ítems ya cumplen todo lo que piden las bases: ${puedeAprobar ? 'apruébalos' : 'envíalos a aprobar'} de una vez.${total - firmadas.length > enLote ? ` Después vemos los otros ${total - firmadas.length - enLote}.` : ''}`;
      accion = { tipo: 'lote' };
    } else if (panel.fichasSinAsignar?.length) {
      const k = panel.fichasSinAsignar.length;
      texto = `${k === 1 ? 'Hay 1 ficha que todavía no se une' : `Hay ${k} fichas que todavía no se unen`} con su cotización. Se ${k === 1 ? 'une sola' : 'unen solas'} cuando su cotización está subida y tiene ítem.`;
      accion = { tipo: 'asignar_fichas' };
    } else if (sinDato > 1) {
      texto = `En ${sinDato} ítems la cotización no dice todo lo que piden las bases (medidas, material…). Sube las fichas técnicas juntas: cada una busca su ítem y se compara sola.`;
      accion = { tipo: 'fichas', filaId: l.filaId };
    } else {
    texto = traba ? `Ítem ${et.get(l.filaId)}: ${traba}. Ábrelo para resolverlo y enviar a aprobar la opción que se oferta.`
      : `Elige la opción que se oferta en el ítem ${et.get(l.filaId)} y envíala a aprobar. Si algo no cumple o falta un dato, se resuelve dentro del ítem.`;
    accion = { tipo: 'linea', filaId: l.filaId };
    }
  } else if (actual === 3) {
    const porSolicitar = ofertadas.find(x => x.opciones.some(o => o.estado === 'definitiva'));
    const porAprobar = ofertadas.find(x => x.opciones.some(o => o.estado === 'en_aprobacion'));
    if (porSolicitar) { texto = `El ítem ${et.get(porSolicitar.filaId)} tiene su opción elegida: envíala a aprobar.`; accion = { tipo: 'linea', filaId: porSolicitar.filaId }; }
    else if (porAprobar && puedeAprobar) { texto = `El ítem ${et.get(porAprobar.filaId)} espera tu aprobación.`; accion = { tipo: 'linea', filaId: porAprobar.filaId }; }
    else { texto = `${n(total - aprobadas.length)} en aprobación: esperando al EM.`; accion = { tipo: 'esperar' }; }
  } else {
    texto = 'Todos los ítems tienen su opción aprobada. Sigue en Pre-postulación: certificado de admisibilidad, compromisos y anexos.';
    accion = { tipo: 'prepostulacion' };
  }
  return { total, pasos, actual, texto, accion };
}

/** Las líneas del panel en la forma que pide el resumen de la licitación (Prompt 4 v3.0, Paso 5). */
function lineasParaResumen(panel: PanelAuditorDTO): LineaParaResumen[] {
  return panel.lineas.map(l => ({
    filaId: l.filaId, item: l.item, nombre: l.detalle.split(' - ')[0] || l.detalle, cantidad: l.cantidad, noOfertada: l.noOfertada,
    // Si alguien ya eligió con qué cotización va el ítem, el costo es el de esa y no el de la más barata.
    opciones: l.opciones.filter(o => o.estado !== 'descartada' && (!l.opcionElegidaId || o.id === l.opcionElegidaId)).map(o => ({
      opcionId: o.id, etiqueta: `${[o.marca, o.modelo].filter(Boolean).join(' ') || 'Producto sin identificar'} · ${o.proveedorRazonSocial || 'proveedor sin identificar'}`,
      costoUnitNeto: o.verificacion?.costoNetoUnitario ?? null,
      // Vía liviana: no pasa por el comparador técnico (compite por precio). Vía completa sin comparar: todavía no compite.
      estado: o.plazoExcedido ? 'NO_CUMPLE' as const : o.via === 'liviana' || sinRequisitos(o) ? 'CUMPLE' as const : o.tecnico.resultado ? (o.tecnico.resultado.estado === 'CUMPLE' ? 'CUMPLE' as const : o.tecnico.resultado.estado === 'NO_CUMPLE' ? 'NO_CUMPLE' as const : 'FALTA_DATO' as const) : 'SIN_VERIFICAR' as const,
    })).filter(o => o.estado !== 'SIN_VERIFICAR'),
  }));
}

// Diferencia de un costo cotizado contra lo que quedó en el Costeo (neto unitario): rojo = más caro que el costeo, verde = más barato.
function DifCosteo({ costo, costeo, conTexto }: { costo: number | null; costeo: number | null; conTexto?: boolean }) {
  if (costo == null || costeo == null || costeo <= 0) return null;
  const pct = Math.round(((costo - costeo) / costeo) * 1000) / 10;
  const cls = pct > 0 ? 'text-red-600' : pct < 0 ? 'text-emerald-600' : 'text-slate-500';
  const txt = pct > 0 ? 'más caro que el costeo' : pct < 0 ? 'más barato que el costeo' : 'igual al costeo';
  return <span className={`${conTexto ? 'block' : 'ml-1.5'} text-xs font-semibold ${cls}`}>{pct > 0 ? '+' : ''}{pct}%{conTexto && <> ({fmtCLP(costo - costeo)}) {txt}</>}</span>;
}

/** «12,5 % más barato» / «7,1 % más caro» que el costeo. */
const textoDif = (neto: number, costeo: number) => `${(Math.round((Math.abs(neto - costeo) / costeo) * 1000) / 10).toLocaleString('es-CL')} % ${neto > costeo ? 'más caro' : 'más barato'}`;

/** Costeo, cotización y diferencia del ítem, siempre a la vista en su encabezado (24-dic-2026: para verlos había que abrir un desplegable). */
function PreciosDelItem({ linea, cotizado }: { linea: LineaAuditorDTO; cotizado: { neto: number | null; documento: number | null; porConfirmar: boolean; cual: string; o: OpcionDTO } | null }) {
  const costeo = linea.costeadoNeto, cant = linea.cantidad || 1, neto = cotizado?.neto ?? null;
  const dif = neto != null && costeo ? neto - costeo : null;
  const dato = (rotulo: string, valor: React.ReactNode, nota: React.ReactNode, color = 'text-tinta dark:text-slate-50') => (
    <div className="min-w-0"><dt className="text-xs text-tinta-2 dark:text-slate-400">{rotulo}</dt>
      <dd className={`mt-0.5 text-[18px] font-semibold tracking-tight tabular-nums ${color}`}>{valor}</dd>
      <dd className="text-xs text-tinta-2 dark:text-slate-400">{nota}</dd></div>
  );
  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 @xl:grid-cols-4">
      {dato('Cantidad', (linea.cantidad ?? 0).toLocaleString('es-CL'), linea.unidad || '')}
      {dato('Costeo por unidad, neto', fmtCLP(costeo), costeo != null ? <><ConIva neto={costeo} documento={null} /><span className="block">{fmtCLP(costeo * cant)} neto en total</span></> : 'sin costeo')}
      {dato(cotizado && neto == null ? 'Cotización por unidad' : 'Cotización por unidad, neto', cotizado ? fmtCLP(neto ?? cotizado.documento) : '—', !cotizado ? 'todavía sin precio'
        : neto == null ? <ConIva neto={null} documento={cotizado.documento} />
          : <><ConIva neto={neto} documento={null} /><span className="block">{fmtCLP(neto * cant)} neto en total</span><span className="block truncate" title={cotizado.o.proveedorRazonSocial || ''}>{cotizado.porConfirmar ? <span className="text-amber-700">por confirmar</span> : cotizado.cual} · {cotizado.o.proveedorRazonSocial || 'sin proveedor'}</span></>)}
      {dato('Diferencia', dif == null ? '—' : dif === 0 ? 'Igual' : `${dif > 0 ? '+' : '−'}${fmtCLP(Math.abs(dif))}`,
        dif == null ? 'falta un precio para comparar' : dif === 0 ? 'cuesta lo mismo que el costeo' : `${textoDif(neto!, costeo!)} · ${fmtCLP(Math.abs(dif) * cant)} en total`,
        dif == null || dif === 0 ? undefined : dif > 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400')}
    </dl>
  );
}

// Resumen de la licitación (Prompt 4 v3.0, Paso 5): por línea la opción más barata que CUMPLE (si no hay, la más barata con FALTA DATO, marcada), y el costo
// total contra el presupuesto del organismo. Lo calcula el código (auditor-resumen-licitacion.ts), nunca el modelo.
function ResumenLicitacionCard({ panel, etiquetaItem, onIrALinea }: { panel: PanelAuditorDTO; etiquetaItem: Map<string, string>; onIrALinea: (filaId: string) => void }) {
  const lineas = lineasParaResumen(panel);
  const r = resumenLicitacion(lineas, panel.presupuesto?.neto ?? null);
  const sinComparar = panel.lineas.filter(l => !l.noOfertada && l.opciones.some(o => o.estado !== 'descartada' && porComparar(o))).length;
  const v2 = useUxV2();   // en su propia pestaña el detalle va siempre abierto y con todos los ítems
  const [verTodas, setVerTodas] = useState(v2);
  // 28-oct-2026 (3712-74-LP26, 39 líneas): la tabla completa ocupaba media pantalla. Arriba quedan los totales; el detalle por línea se despliega.
  const [verDetalle, setVerDetalle] = useState(v2);
  const imprimirResumen = useContext(ImprimirCtx);
  const tieneOpcion = (filaId: string) => (panel.lineas.find(x => x.filaId === filaId)?.opciones || []).some(o => o.estado !== 'descartada');
  const conOpcion = r.filas.filter(f => tieneOpcion(f.filaId));
  const sinOpcion = r.filas.length - conOpcion.length;
  const filasVisibles = verTodas || conOpcion.length === 0 ? r.filas : conOpcion;
  // Lo que ya quedó en el Costeo (neto unitario × cantidad) contra el presupuesto: avisa antes de cotizar si el negocio ya no da.
  const costeoTotal = panel.lineas.filter(l => !l.noOfertada && l.costeadoNeto != null).reduce((s, l) => s + (l.costeadoNeto as number) * (l.cantidad || 1), 0);
  const presupuesto = panel.presupuesto?.neto ?? null;
  // Todo lo que ya tiene precio, comparado o no (lo más barato de cada línea): con solo el «comparado» parecía que faltaba plata (18-dic-2026).
  const cotizadas = panel.lineas.filter(l => !l.noOfertada).flatMap(l => {
    const netos = l.opciones.filter(o => o.estado !== 'descartada').map(o => o.verificacion?.costoNetoUnitario).filter((x): x is number => x != null);
    return netos.length ? [{ cotizado: Math.round(Math.min(...netos) * (l.cantidad || 1)), costeo: (l.costeadoNeto ?? 0) * (l.cantidad || 1) }] : [];
  });
  const totalCotizado = cotizadas.reduce((a, b) => a + b.cotizado, 0);
  const costeoDeCotizadas = Math.round(cotizadas.reduce((a, b) => a + b.costeo, 0));
  const vanOfertadasN = panel.lineas.filter(l => !l.noOfertada).length;
  const ventaCosteo = Math.round(panel.lineas.filter(l => !l.noOfertada).reduce((a, l) => a + (l.precioVentaUnitario ?? 0) * (l.cantidad || 1), 0));
  const nota = (t: string) => <p className="text-[11.5px] text-slate-500">{t}</p>;
  // Detalle por línea de las bases: cada una se oferta entera, así que importa cuál está completa (con una sola línea no aporta).
  const porLinea = [...new Set(panel.lineas.map(l => l.lineaReal).filter((n): n is number => n != null))].sort((a, b) => a - b).map(n => {
    const items = panel.lineas.filter(l => l.lineaReal === n);
    const van = items.filter(l => !l.noOfertada);
    const netos = van.map(l => ({ l, v: l.opciones.filter(o => o.estado !== 'descartada').map(o => o.verificacion?.costoNetoUnitario).filter((x): x is number => x != null) }));
    const conPrecio = netos.filter(x => x.v.length);
    return {
      n, total: items.length, van: van.length, cotizados: conPrecio.length,
      costeo: Math.round(van.reduce((s, l) => s + (l.costeadoNeto ?? 0) * (l.cantidad || 1), 0)),
      cotizado: Math.round(conPrecio.reduce((s, x) => s + Math.min(...x.v) * (x.l.cantidad || 1), 0)),
      porDecidir: van.filter(l => l.opciones.some(o => o.estado !== 'descartada' && o.descuentoGlobal && o.descuentoGlobal.aplicado == null)).length,
    };
  });
  const costeoExcede = presupuesto != null && presupuesto > 0 && costeoTotal > presupuesto;
  const detalleAbierto = verDetalle || imprimirResumen;
  const dato = (rotulo: string, valor: React.ReactNode, extra?: React.ReactNode) => (
    <div><p className="text-[11px] text-slate-500">{rotulo}</p><p className="text-[17px] font-semibold tracking-tight tabular-nums text-slate-900">{valor}</p>{extra}</div>
  );
  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta overflow-hidden">
      <div className="px-5 py-3.5 flex items-center gap-2 flex-wrap">
        <h3 className="text-[13.5px] font-medium text-zinc-900">Resumen de la licitación</h3>
        {conOpcion.length > 0 && <span className="text-[13px] text-slate-600 tabular-nums">· {conOpcion.length} de {r.filas.length} ítems con cotización</span>}
        {conOpcion.length > 0 && !imprimirResumen && !v2 && (
          <button data-no-pdf onClick={() => setVerDetalle(v => !v)} aria-expanded={verDetalle}
            className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 text-[13px] font-medium text-slate-700 hover:bg-zinc-50">
            {verDetalle ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{verDetalle ? 'Ocultar el detalle por ítem' : 'Ver el detalle por ítem'}
          </button>
        )}
      </div>
      {conOpcion.length === 0 ? (
        <p className="px-5 pb-3 text-[13px] text-slate-600">Se arma solo cuando los ítems tengan cotización: aquí verás la mejor opción de cada una y el total contra el presupuesto.</p>
      ) : (<>
      {/* Totales siempre a la vista, cada uno diciendo qué es (18-dic-2026: «total cotizado / comparado» no se entendía). */}
      <div className="px-5 pb-3.5 flex flex-wrap items-start gap-x-10 gap-y-3">
        {r.presupuesto != null && dato('El organismo paga hasta', fmtCLP(r.presupuesto), nota('presupuesto de las bases, sin IVA'))}
        {ventaCosteo > 0 && dato('Tu precio de venta', fmtCLP(ventaCosteo), nota(`costeo con margen · ${vanOfertadasN} ítems`))}
        {costeoTotal > 0 && dato('Tu costo según el costeo', fmtCLP(costeoTotal), nota(`${vanOfertadasN} ítems`))}
        {dato('Lo que cobran los proveedores', fmtCLP(totalCotizado), nota(`${cotizadas.length} de ${vanOfertadasN} ítems · en esos mismos el costeo decía ${fmtCLP(costeoDeCotizadas)}`))}
        <p className="basis-full text-[12.5px] text-slate-700">
          {cotizadas.length < vanOfertadasN ? <b className="text-amber-700">Falta{vanOfertadasN - cotizadas.length === 1 ? '' : 'n'} {vanOfertadasN - cotizadas.length} ítem{vanOfertadasN - cotizadas.length === 1 ? '' : 's'} por cotizar. </b> : <b className="text-emerald-700">Todos los ítems tienen cotización. </b>}
          {cotizadas.length > 0 && costeoDeCotizadas > 0 && <>En los cotizados, los proveedores salen {fmtCLP(Math.abs(costeoDeCotizadas - totalCotizado))} {totalCotizado <= costeoDeCotizadas ? 'más baratos' : 'más caros'} que tu costeo. </>}
          {sinComparar > 0 && <>{sinComparar === 1 ? 'Falta 1 ítem' : `Faltan ${sinComparar} ítems`} por revisar contra las bases.</>}
        </p>
        {r.presupuesto != null && totalCotizado > r.presupuesto && <p className="basis-full text-[13px] font-semibold text-red-600">Lo cotizado supera lo que paga el organismo.</p>}
      </div>
      {/* Con un ítem por línea (84 líneas en 1274285-66-L126) la tabla repetía la lista de ítems y empujaba los documentos fuera de la pantalla. */}
      {porLinea.length > 1 && porLinea.some(x => x.total > 1) && (
        <div className="border-t border-zinc-100 overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="text-left text-xs text-slate-500"><th className="px-5 py-2 font-medium">Línea</th><th className="py-2 pr-3 font-medium">Ítems cotizados</th><th className="py-2 pr-3 font-medium text-right">Costeo neto</th><th className="py-2 pr-3 font-medium text-right">Cotizado neto</th><th className="py-2 pr-5 font-medium">Estado</th></tr></thead>
            <tbody>
              {porLinea.map(x => (
                <tr key={x.n} className="border-t border-zinc-100">
                  <td className="px-5 py-2 font-medium text-slate-800">Línea {x.n}</td>
                  <td className="py-2 pr-3 tabular-nums text-slate-700">{x.cotizados} de {x.total}</td>
                  <td className="py-2 pr-3 text-right tabular-nums text-slate-600">{x.van ? fmtCLP(x.costeo) : '—'}</td>
                  <td className="py-2 pr-3 text-right tabular-nums font-semibold text-slate-900">{x.cotizados ? fmtCLP(x.cotizado) : '—'}</td>
                  <td className="py-2 pr-5">
                    {x.van === 0 ? <span className="text-slate-500">No se oferta</span>
                      : x.van < x.total ? <span className="font-medium text-red-600">Incompleta: hay {x.total - x.van} sacado(s) de la oferta</span>
                        : x.cotizados < x.van ? <span className="font-medium text-amber-700">Incompleta: faltan {x.van - x.cotizados} por cotizar</span>
                          : <span className="font-medium text-emerald-700">Completa</span>}
                    {x.porDecidir > 0 && <span className="block text-xs text-slate-500">{x.porDecidir} con descuento por decidir</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detalleAbierto && <>
      <div className="px-5 py-2 border-t border-zinc-100 flex items-center justify-between gap-3 text-[13px] text-slate-600">
        <span>La cotización elegida o, si no hay, la más barata que cumple en cada ítem · clic en una fila para abrir el ítem</span>
        {sinOpcion > 0 && <button onClick={() => setVerTodas(v => !v)} className="font-medium text-teal-700 hover:underline">{verTodas ? 'Ocultar ítems sin cotización' : `Mostrar ${sinOpcion === 1 ? 'el ítem' : `los ${sinOpcion} ítems`} sin cotización`}</button>}
      </div>
      {/* Con muchas líneas la tabla se recorre dentro de su propio cuadro (encabezado fijo), sin empujar el resto de la pantalla. */}
      <div className={`overflow-x-auto border-t border-zinc-100 ${imprimirResumen || v2 ? '' : 'max-h-[440px] overflow-y-auto'}`}>
        <table className="w-full text-[13px] border-collapse">
          <thead className="sticky top-0 z-10 bg-zinc-50"><tr className="text-left text-xs text-slate-600"><th className="px-5 py-2 font-medium">Ítem</th><th className="py-2 pr-3 font-medium text-right">Cant.</th><th className="py-2 pr-3 font-medium">Mejor opción</th><th className="py-2 pr-3 font-medium">Estado</th><th className="py-2 pr-3 font-medium text-right">Costeo unit.</th><th className="py-2 pr-3 font-medium text-right">Precio cotizado unit.</th><th className="py-2 pr-5 font-medium text-right">Total neto</th></tr></thead>
          <tbody>
            {filasVisibles.map(f => {
              const l = panel.lineas.find(x => x.filaId === f.filaId);
              const vivas = (l?.opciones || []).filter(o => o.estado !== 'descartada');
              const costeo = l?.costeadoNeto ?? null;
              const c = f.mejor?.costoUnitNeto ?? null;
              // Sin costo neto verificado (p. ej. la cotización no dice si el precio lleva IVA): se muestra igual lo que dice el documento.
              const cotizado = c == null ? vivas.filter(o => o.producto?.precio != null).sort((x, y) => (x.producto!.precio as number) - (y.producto!.precio as number))[0] : null;
              return (
              <tr key={f.filaId} onClick={() => onIrALinea(f.filaId)} title="Abrir este ítem" className="border-t border-zinc-100 cursor-pointer hover:bg-teal-50/40">
                <td className="px-5 py-2 text-slate-800"><span className="text-slate-500 font-medium mr-1.5 tabular-nums">#{etiquetaItem.get(f.filaId) ?? f.item}</span>{f.nombre}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-slate-600">{f.cantidad ?? '—'}</td>
                <td className="py-2 pr-3 text-slate-700 max-w-[340px]">{f.mejor ? f.mejor.etiqueta : (() => {
                  if (!vivas.length) return <span className="text-slate-500">Sin cotización</span>;
                  if (vivas.some(porComparar)) return <span className="text-amber-700 font-medium">Falta comparar el ítem</span>;
                  if (vivas.some(precioPendiente)) return <span className="text-amber-700 font-medium">Falta confirmar el precio</span>;
                  return <span className="text-slate-600">Ninguna cumple todavía</span>;
                })()}</td>
                <td className="py-2 pr-3">{f.mejor ? <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 whitespace-nowrap"><span aria-hidden className={`w-1.5 h-1.5 rounded-full ${f.faltaDato ? 'bg-amber-500' : 'bg-emerald-600'}`} />{f.faltaDato ? 'Falta dato' : 'Cumple'}</span> : <span className="text-slate-300">—</span>}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-slate-600">{fmtCLP(costeo)}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-slate-800">
                  {c != null ? <>{fmtCLP(c)}<DifCosteo costo={c} costeo={costeo} /><span className="block text-xs text-slate-500">neto · <ConIva neto={c} documento={null} /></span></>
                    : cotizado ? <>{fmtCLP(cotizado.producto!.precio)}<span className="block text-xs text-amber-700">{cotizado.producto!.iva === 'no_declarado' ? 'IVA sin definir' : 'sin verificar'}</span></>
                    : <span className="text-slate-300">—</span>}
                </td>
                <td className="py-2 pr-5 text-right font-semibold tabular-nums text-slate-900">{f.totalNeto != null ? fmtCLP(f.totalNeto) : <span className="font-normal text-slate-300">—</span>}</td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </>}
      </>)}
      {costeoExcede && (
        <p className="px-5 py-2.5 border-t border-zinc-100 text-[13px] text-red-600">
          <b>Lo costeado ya supera el presupuesto:</b> {fmtCLP(costeoTotal)} neto contra {fmtCLP(presupuesto)} ({Math.round(((costeoTotal - presupuesto!) / presupuesto!) * 100)}% más). Revisa el costeo o busca opciones más baratas antes de seguir.
        </p>
      )}
    </div>
  );
}

// Posición de precio (Prompt 5 Parte IX): presupuesto ≥ precio mercado público > precio mercado privado ≥ nuestro costo. Todo calculado por el sistema.
function PosicionPrecioCard({ posicion, calculando, onCalcular }: { posicion: import('@/app/lib/auditor-posicion').PosicionGuardadaDTO | null; calculando: boolean; onCalcular: () => void }) {
  const p = posicion?.posicion;
  const monto = (n: number | null | undefined) => (n == null ? '—' : fmtCLP(n));
  const color = { rojo: 'text-red-600', amarillo: 'text-amber-700', info: 'text-slate-600', ok: 'text-emerald-600' } as Record<string, string>;
  const icono = { rojo: '🔴', amarillo: '🟡', info: 'ℹ️', ok: '✅' } as Record<string, string>;
  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta overflow-hidden">
      <div className="px-5 py-3.5 border-b border-zinc-100 flex items-center gap-2">
        <h3 className="text-[13.5px] font-semibold text-zinc-900">Posición de precio</h3>
        <span className="text-[12.5px] text-slate-500">— dónde está nuestro costo frente al mercado y al presupuesto, para fijar el precio de venta</span>
        <button onClick={onCalcular} disabled={calculando}
          className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-200 text-teal-700 text-[13px] font-semibold hover:bg-teal-50 disabled:opacity-60">
          {calculando ? <><Loader2 size={13} className="animate-spin" /> Calculando…</> : p ? 'Recalcular' : 'Calcular posición de precio'}
        </button>
      </div>
      {!p ? <p className="px-5 py-4 text-[13px] text-slate-500">Todavía no se calculó. Conviene hacerlo con el mercado ya revisado en las opciones.</p> : (
        <div className="px-5 py-4 space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-2">
            <Stat label={`Presupuesto organismo${p.presupuesto.nivel ? ` (${p.presupuesto.nivel})` : ''}`} valor={monto(p.presupuesto.monto_neto)} />
            <Stat label={`Mercado público${p.mercado_publico.n_datos ? ` · ${p.mercado_publico.n_datos} OC` : ''}`} valor={p.mercado_publico.calidad === 'sin_datos' ? 'sin datos' : monto(p.mercado_publico.monto_neto)} />
            <Stat label={`Mercado privado${p.mercado_privado.lineas_con_referencias ? ` · ${p.mercado_privado.lineas_con_referencias} ítem(s)` : ''}`} valor={monto(p.mercado_privado.monto_neto)} />
            <Stat label={`Nuestro costo${p.costo_verificado.lineas_pendientes ? ` · ${p.costo_verificado.lineas_pendientes} sin verificar` : ''}`} valor={monto(p.costo_verificado.monto_neto)} />
          </div>
          <p className="text-[13px] text-zinc-600">
            Espacio de maniobra: <b>{monto(p.espacio_maniobra.monto)}</b>{p.espacio_maniobra.pct_sobre_costo != null && <> ({p.espacio_maniobra.pct_sobre_costo}% sobre el costo)</>}
            {p.margen.con_precio_venta != null && <> · margen con el precio de venta registrado: <b className={p.margen.con_precio_venta < 20 ? 'text-red-600' : ''}>{p.margen.con_precio_venta}%</b></>}
            {p.orden_sano != null && <> · {p.orden_sano ? '✅ orden sano' : '⚠️ el orden presupuesto ≥ público > privado ≥ costo no se cumple'}</>}
          </p>
          {posicion.provisorias > 0 && <p className="text-[12.5px] text-amber-700">{posicion.provisorias} ítem{posicion.provisorias === 1 ? '' : 's'} sin opción elegida: su costo es PROVISORIO (la opción más avanzada).</p>}
          {p.alertas.length > 0 && <ul className="space-y-0.5">{p.alertas.map((a, i) => <li key={i} className={`text-[13px] ${color[a.nivel]}`}>{icono[a.nivel]} {a.detalle}{a.lineas_que_mas_aportan.length > 0 && <> (ítems que más aportan: {a.lineas_que_mas_aportan.join(', ')})</>}</li>)}</ul>}
          {p.lectura && <p className="text-[13.5px] text-zinc-700 bg-zinc-50 rounded-lg px-3 py-2 whitespace-pre-line">{p.lectura}</p>}
          <p className="text-xs text-slate-500">Calculada {posicion.creadoAt.slice(0, 16).replace('T', ' ')}. No es el precio de venta: es la referencia para fijarlo (lo aprueba el jefe de ventas o el EM).</p>
        </div>
      )}
    </div>
  );
}

// Botón que abre el selector de archivos (o recibe arrastrados) para subir una ficha técnica.
// Ficha técnica que ofrece la página del link: primero se MIRA la página y se listan los archivos; solo se descarga el que la persona acepta.
// «Corregir precio o IVA»: cuando el Lector no pudo decidir (el documento no dice si el precio lleva IVA, o la página muestra un precio de relleno)
// la persona lo fija a mano. El motivo es obligatorio y queda registrado; se puede deshacer.
// «Foto para la ficha»: la ficha del proveedor puede ser solo texto (Word, PDF sin imágenes) y nuestra ficha saldría sin foto.
// La que se sube aquí va primero en nuestra ficha técnica (27-oct-2026, pedido del dueño).
function FotoParaFicha({ o, subiendo, onSubir, onQuitar }: { o: OpcionDTO; subiendo: boolean; onSubir: (f: File) => void; onQuitar: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span data-no-pdf className="mt-1.5 inline-flex items-center gap-2 text-xs">
      <input ref={ref} type="file" accept="image/png,image/jpeg" className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) onSubir(f); e.target.value = ''; }} />
      <button disabled={subiendo} onClick={() => ref.current?.click()} className="font-semibold text-teal-700 hover:underline disabled:opacity-50">
        {subiendo ? 'Subiendo foto…' : o.fotoFicha ? 'Cambiar foto de la ficha' : 'Foto para la ficha…'}</button>
      {o.fotoFicha && !subiendo && <>
        <a href={o.fotoFicha.url} target="_blank" rel="noopener noreferrer" className="text-slate-600 hover:underline">ver (puesta por {o.fotoFicha.por || 'el equipo'})</a>
        <button onClick={onQuitar} className="text-slate-500 underline hover:text-red-600">quitar</button>
      </>}
    </span>
  );
}

function CorregirProducto({ o, editable, ocupado, onAccion }: { o: OpcionDTO; editable: boolean; ocupado: boolean; onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [marca, setMarca] = useState('');
  const [modelo, setModelo] = useState('');
  const [motivo, setMotivo] = useState('');
  // Solo con bloqueo de identidad (V1): el respaldo nombra otro producto, o no dice marca ni modelo.
  const v1 = o.verificacion?.bloqueos.find(b => b.codigo === 'V1') ?? o.verificacion?.alertas.find(a => a.codigo === 'V1' && a.accion === 'pedir_proveedor');
  if (!editable || !v1) return null;
  const sinDato = v1.accion === 'pedir_proveedor';
  const campo = 'text-[12.5px] border border-zinc-200 rounded-md px-2 py-1 outline-none focus:border-amber-400';
  const abrir = () => { setMarca(o.producto?.marca || o.marca || ''); setModelo(o.producto?.modelo || o.modelo || ''); setAbierto(true); };
  if (!abierto) return <button data-no-pdf onClick={abrir} className="mt-1.5 text-xs font-semibold text-teal-700 hover:underline">{sinDato ? 'Escribir marca y modelo…' : 'Corregir marca o modelo…'}</button>;
  const guardar = () => { onAccion(o.id, 'corregir_producto', { marca: marca.trim(), modelo: modelo.trim(), motivo: motivo.trim() }, 'Producto corregido'); setAbierto(false); };
  return (
    <div data-no-pdf className="mt-1.5 space-y-1.5 rounded-md border border-amber-200 bg-amber-50/50 p-2 basis-full">
      <p className="text-xs text-slate-600">{sinDato ? 'El respaldo no los dice. Escríbelos solo si sabes qué producto es.' : 'Solo si es el mismo producto con otro nombre. Si es otro producto, crea una opción nueva.'}</p>
      <input value={marca} onChange={e => setMarca(e.target.value)} placeholder="Marca" className={`${campo} block w-full`} />
      <input value={modelo} onChange={e => setModelo(e.target.value)} placeholder="Modelo" className={`${campo} block w-full`} />
      <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={2} placeholder={sinDato ? 'De dónde lo sabes (obligatorio): ej. «confirmado por teléfono con el vendedor»' : 'Motivo (obligatorio): ej. «mismo SKU, el LTE sobraba en el nombre»'} className={`${campo} block w-full`} />
      <div className="flex gap-2">
        <button onClick={guardar} disabled={ocupado || motivo.trim().length < 8 || (!marca.trim() && !modelo.trim())} className="px-2 py-0.5 rounded bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-40">Guardar</button>
        <button onClick={() => setAbierto(false)} className="text-xs text-slate-500 hover:text-zinc-700">Cancelar</button>
      </div>
    </div>
  );
}

// El descuento global no se aplica solo: quien cotiza decide si rige en este ítem, en todos los de la cotización o en ninguno.
function DescuentoGlobal({ o, editable, ocupado, onAccion }: { o: OpcionDTO; editable: boolean; ocupado: boolean; onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void }) {
  const d = o.descuentoGlobal;
  if (!d) return null;
  const conDescuento = Math.round(d.precioSinDescuento * (1 - d.pct / 100));
  const pct = `${Math.round(d.pct * 100) / 100} %`;
  const elegir = (aplicar: boolean, todas: boolean) => onAccion(o.id, 'descuento_global', { aplicar, todas }, aplicar ? 'Descuento aplicado' : 'Precio sin el descuento');
  const boton = 'px-2 py-0.5 rounded border border-zinc-300 bg-white text-xs font-semibold text-slate-700 hover:bg-zinc-50 disabled:opacity-40';
  return (
    <div data-no-pdf className={`basis-full mt-2 rounded-lg border px-3 py-2 text-[12.5px] ${d.aplicado == null ? 'border-amber-300 bg-amber-50' : 'border-zinc-200'}`}>
      <p className="text-slate-700">
        {d.aplicado == null ? <><b>Decidir:</b> la cotización trae {pct} de descuento global. Hoy se usa {fmtCLP(d.precioSinDescuento)}; con descuento sería {fmtCLP(conDescuento)}.</>
          : d.aplicado ? <>Con {pct} de descuento global: {fmtCLP(conDescuento)} (sin descuento {fmtCLP(d.precioSinDescuento)}). Lo aplicó {d.por}.</>
            : <>Sin el {pct} de descuento global: {fmtCLP(d.precioSinDescuento)}. Lo decidió {d.por}.</>}
        {!d.confirmado && <span className="block text-amber-700">Los totales del documento no lo confirman: revísalo en la cotización.</span>}
      </p>
      {editable && <div className="mt-1.5 flex flex-wrap gap-1.5">
        {d.aplicado !== true && <><button disabled={ocupado} onClick={() => elegir(true, false)} className={boton}>Aplicar a este ítem</button><button disabled={ocupado} onClick={() => elegir(true, true)} className={boton}>Aplicar a toda la cotización</button></>}
        {d.aplicado !== false && <button disabled={ocupado} onClick={() => elegir(false, false)} className={boton}>{d.aplicado ? 'Quitar descuento' : 'No aplicar'}</button>}
      </div>}
    </div>
  );
}

function CorregirCosto({ o, editable, ocupado, onAccion }: { o: OpcionDTO; editable: boolean; ocupado: boolean; onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [precio, setPrecio] = useState('');
  const [iva, setIva] = useState('');
  const [motivo, setMotivo] = useState('');
  const c = o.correccionCosto;
  const campo = 'text-[12.5px] border border-zinc-200 rounded-md px-2 py-1 outline-none focus:border-amber-400';
  if (c) return (
    <div className="mt-1.5 text-xs text-slate-600">
      ✏️ Corregido a mano por {c.por}: {[c.precio != null ? `precio ${fmtCLP(c.precio)}` : '', c.iva ? (c.iva === 'neto' ? 'el precio es NETO' : 'el precio INCLUYE IVA') : ''].filter(Boolean).join(' · ')}
      <span className="block italic">«{c.motivo}»</span>
      {c.leido.otraMoneda ? <span className="block text-slate-500">el documento dice: {enMoneda(c.leido.otraMoneda.moneda, c.leido.otraMoneda.precio)}</span> : c.leido.precio != null ? <span className="block text-slate-500">el documento decía: {fmtCLP(c.leido.precio)} ({c.leido.iva === 'no_declarado' ? 'IVA sin definir' : c.leido.iva})</span> : <span className="block text-amber-700">Sin documento: es un precio de tanteo hasta tener la cotización.</span>}
      {editable && <button data-no-pdf onClick={() => onAccion(o.id, 'quitar_correccion_costo', {}, 'Corrección deshecha')} disabled={ocupado} className="underline hover:text-zinc-800">deshacer</button>}
    </div>
  );
  if (!editable) return null;
  const sinDocumento = !o.producto || o.producto.precio == null;   // no hay cotización ni link con precio: se ingresa el precio a mano
  if (!abierto) return <button data-no-pdf onClick={() => setAbierto(true)} className="mt-1.5 text-xs font-semibold text-teal-700 hover:underline">{sinDocumento ? '＋ Ingresar precio a mano…' : 'Corregir precio o IVA…'}</button>;
  const guardar = () => { onAccion(o.id, 'corregir_costo', { precio: precio ? Number(precio.replace(/\./g, '').replace(',', '.')) : null, iva: iva || null, motivo: motivo.trim() }, 'Costo corregido a mano'); setAbierto(false); };
  return (
    <div data-no-pdf className="mt-1.5 space-y-1.5 rounded-md border border-amber-200 bg-amber-50/50 p-2">
      <label className="block text-xs text-slate-600">{sinDocumento ? '¿El precio que ingresas incluye IVA?' : '¿El precio del documento incluye IVA?'}
        <select value={iva} onChange={e => setIva(e.target.value)} className={`${campo} block w-full mt-0.5 bg-white`}>
          <option value="">— no cambiar —</option><option value="neto">No: es precio NETO (+ IVA)</option><option value="incluido">Sí: ya INCLUYE IVA</option>
        </select></label>
      <label className="block text-xs text-slate-600">{sinDocumento ? 'Precio unitario (obligatorio)' : 'Precio unitario correcto (opcional)'}
        <input value={precio} onChange={e => setPrecio(e.target.value)} inputMode="numeric" placeholder="ej. 346546" className={`${campo} block w-full mt-0.5`} /></label>
      <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={2} placeholder={sinDocumento ? 'Motivo (obligatorio): ej. «precio que me dio el proveedor por teléfono»' : 'Motivo (obligatorio): ej. «la cotización suma el IVA aparte al final»'} className={`${campo} block w-full`} />
      <div className="flex gap-2">
        <button onClick={guardar} disabled={motivo.trim().length < 8 || (sinDocumento ? !(iva && precio) : (!iva && !precio))} className="px-2 py-0.5 rounded bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-40">Guardar</button>
        <button onClick={() => setAbierto(false)} className="text-xs text-slate-500 hover:text-zinc-700">Cancelar</button>
      </div>
    </div>
  );
}

function BuscarFichaLink({ negocioId, opcionId, ocupado, onTraer }: { negocioId: number; opcionId: number; ocupado: boolean; onTraer: (url: string, nombre: string) => void }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [buscando, setBuscando] = useState(false);
  const [fichas, setFichas] = useState<Array<{ url: string; texto: string; nombre: string }> | null>(null);
  const buscar = async () => {
    setBuscando(true);
    try { const r = await post(negocioId, { accion: 'buscar_ficha_link', opcionId }); setFichas(r.fichas || []); }
    catch (e: any) { toast.error('No se pudo revisar la página', e.message); }
    finally { setBuscando(false); }
  };
  const traer = async (f: { url: string; texto: string; nombre: string }) => {
    const ok = await confirmar({
      titulo: `¿Descargar «${f.nombre}»?`,
      mensaje: `La página ofrece este archivo («${f.texto}»). Si aceptas, el sistema lo descarga, lo lee y lo usa como ficha técnica de esta opción. Origen: ${(() => { try { return new URL(f.url).hostname; } catch { return f.url; } })()}`,
      confirmarLabel: 'Sí, descargar',
    });
    if (ok) { setFichas(null); onTraer(f.url, f.nombre); }
  };
  return (
    <div data-no-pdf className="mt-1">
      {fichas === null
        ? <button onClick={buscar} disabled={buscando || ocupado} className="text-xs font-semibold text-teal-700 hover:underline disabled:opacity-50">{buscando ? 'Mirando la página…' : 'Buscar ficha en la página del link'}</button>
        : fichas.length === 0
          ? <span className="text-xs text-slate-600">La página no ofrece una ficha para descargar. <button onClick={() => setFichas(null)} className="underline">cerrar</button></span>
          : <ul className="space-y-1">
              <li className="text-xs text-slate-600">La página ofrece:</li>
              {fichas.map(f => (
                <li key={f.url} className="flex items-center gap-1.5 text-[12.5px]">
                  <span className="truncate max-w-[150px] text-zinc-700" title={f.url}>{f.texto}</span>
                  <button onClick={() => traer(f)} className="px-1.5 py-0.5 rounded border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-700 hover:bg-teal-100">Descargar…</button>
                </li>
              ))}
              <li><button onClick={() => setFichas(null)} className="text-xs text-slate-500 underline">cerrar</button></li>
            </ul>}
    </div>
  );
}

/** Lo que suma la cotización a UNA opción (26-oct-2026, horno Unox de 1414396-26-LP26): el producto solo, los complementos ya sumados (accesorios,
 *  instalación, envío) con «quitar», lo que la misma cotización trae y aún no se suma, y un cargo a mano. El servidor calcula los montos. */
function ComplementosOpcion({ o, editable, ocupado, onAccion, unidades, costeo }: { o: OpcionDTO; editable: boolean; ocupado: boolean;
  onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void; unidades: number; costeo: number | null }) {
  const [elegidas, setElegidas] = useState<Record<string, string> | null>(null);   // clave → cantidad; null = lista cerrada
  const [manual, setManual] = useState<{ nombre: string; monto: string; unidades: string; motivo: string } | null>(null);
  const comps = o.complementos ?? [], piezas = o.piezas ?? [];
  if (!comps.length && !piezas.length && (!editable || !o.producto)) return null;
  const marcadas = piezas.filter(p => elegidas?.[p.clave] != null);
  const extra = marcadas.reduce((s, p) => s + porUnidadDePieza(p.unitario, Number(elegidas?.[p.clave]) || 0, unidades), 0);
  const total = (o.precioBase ?? 0) + comps.reduce((s, c) => s + c.porUnidad, 0);
  const iva = o.producto?.iva;
  const difCosteo = costeo && (iva === 'incluido' || iva === 'neto') ? Math.round((iva === 'incluido' ? (total + extra) / 1.19 : total + extra) - costeo) : null;
  const montoManual = Number((manual?.monto || '').replace(/\./g, '').replace(',', '.'));
  return (
    <div data-no-pdf className="mt-3 rounded-lg border border-zinc-200 px-3 py-2.5">
      <p className="text-xs text-slate-500">Lo que suma la cotización (por unidad)</p>
      <ul className="mt-1 space-y-1 text-[13px]">
        <li className="flex items-baseline justify-between gap-3"><span className="text-slate-700 truncate" title={o.producto?.nombre}>{o.producto?.nombre || 'Producto'}</span><span className="tabular-nums text-slate-900">{fmtCLP(o.precioBase)}</span></li>
        {comps.map(c => (
          <li key={c.clave} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 text-slate-700">
              <span className="text-teal-700">＋</span> {c.nombre}
              <span className="block text-xs text-slate-500">{c.detalle}{c.tipo === 'manual' ? ' · a mano' : ''}</span>
            </span>
            <span className="flex items-baseline gap-2 shrink-0">
              <span className="tabular-nums text-slate-900">{fmtCLP(c.porUnidad)}</span>
              {editable && <button disabled={ocupado} onClick={() => onAccion(o.id, 'quitar_complemento', { clave: c.clave }, 'Complemento quitado')} className="text-xs text-slate-500 underline hover:text-red-600">quitar</button>}
            </span>
          </li>
        ))}
        {comps.length > 0 && (
          <li className="flex items-baseline justify-between gap-3 pt-1 border-t border-zinc-100 font-semibold"><span className="text-slate-800">Total por unidad</span><span className="tabular-nums text-slate-900">{fmtCLP(total)}</span></li>
        )}
      </ul>
      {editable && piezas.length > 0 && (
        <button onClick={() => setElegidas({})} disabled={ocupado}
          className="mt-2 flex h-8 w-full items-center justify-center rounded-lg border border-linea bg-white text-[13px] font-medium text-marca hover:bg-slate-50 disabled:opacity-50">
          Sumar varias piezas ({piezas.length})
        </button>
      )}
      {elegidas && (
        <Modal open onClose={() => setElegidas(null)} size="md" title="Sumar piezas a esta opción"
          subtitle={`Marca lo que va en el ítem y cuántas se compran en total (el ítem son ${unidades}).`}
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] text-tinta-2">
                Total por unidad <b className="text-[15px] tabular-nums text-tinta">{fmtCLP(total + extra)}</b>
                <span className="block text-xs tabular-nums">Ítem completo {fmtCLP((total + extra) * unidades)}
                  {difCosteo != null && <span className={difCosteo > 0 ? 'text-urgente' : 'text-exito'}> · {difCosteo === 0 ? 'igual al costeo' : `${fmtCLP(Math.abs(difCosteo))} ${difCosteo > 0 ? 'sobre' : 'bajo'} el costeo por unidad`}</span>}
                </span>
              </p>
              <div className="flex gap-2">
                <button onClick={() => setElegidas(null)} className="h-9 rounded-lg border border-linea px-3 text-[13px] font-medium text-tinta">Cancelar</button>
                <button disabled={ocupado || !marcadas.length || marcadas.some(p => !(Number(elegidas[p.clave]) > 0))}
                  onClick={() => { onAccion(o.id, 'sumar_piezas', { piezas: marcadas.map(p => ({ clave: p.clave, cantidad: Number(elegidas[p.clave]) })) }, marcadas.length === 1 ? 'Pieza sumada' : `${marcadas.length} piezas sumadas`); setElegidas(null); }}
                  className="h-9 rounded-lg bg-marca px-3 text-[13px] font-semibold text-white hover:bg-marca-fuerte disabled:opacity-40">
                  {marcadas.length > 1 ? `Sumar ${marcadas.length} piezas` : 'Sumar pieza'}
                </button>
              </div>
            </div>
          }>
          <ul className="divide-y divide-linea dark:divide-slate-800 px-5 py-1">
            {piezas.map(p => {
              const marcada = elegidas[p.clave] != null;
              const marcar = () => { const n = { ...elegidas }; if (marcada) delete n[p.clave]; else n[p.clave] = String(p.cantidad); setElegidas(n); };
              return (
                <li key={p.clave} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                  <label className={`flex min-w-0 flex-1 basis-56 items-start gap-2.5 ${p.bloqueo ? 'opacity-70' : 'cursor-pointer'}`}>
                    <input type="checkbox" checked={marcada} disabled={!!p.bloqueo} onChange={marcar} className="mt-0.5 h-4 w-4 accent-teal-700" />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium text-tinta">{p.nombre}</span>
                      <span className="block text-xs text-tinta-2">{p.origen}{p.bloqueo ? '' : ` · ${fmtCLP(Math.round(p.unitario))} c/u`}</span>
                      {p.bloqueo && <span className="block text-xs text-alerta">{p.bloqueo}</span>}
                    </span>
                  </label>
                  {marcada && (
                    <div className="flex items-center gap-3 pl-6">
                      <label className="flex items-center gap-1.5 text-xs text-tinta-2">Cantidad
                        <input value={elegidas[p.clave]} inputMode="numeric" onChange={e => setElegidas({ ...elegidas, [p.clave]: e.target.value.replace(/[^\d]/g, '') })}
                          className="h-8 w-16 rounded-lg border border-linea px-2 text-right text-[13px] tabular-nums" />
                      </label>
                      <span className="w-28 text-right text-[13px] tabular-nums text-tinta">
                        +{fmtCLP(porUnidadDePieza(p.unitario, Number(elegidas[p.clave]) || 0, unidades))}
                        <span className="block text-xs text-tinta-3">por unidad</span>
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Modal>
      )}
      {editable && (manual === null
        ? <button onClick={() => setManual({ nombre: '', monto: '', unidades: '1', motivo: '' })} className="mt-2 text-xs font-medium text-teal-700 hover:underline">＋ Otro cargo (no está en la cotización)…</button>
        : (
          <div className="mt-2 space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              <input value={manual.nombre} onChange={e => setManual({ ...manual, nombre: e.target.value })} placeholder="Qué es (ej. Envío)" className="w-36 rounded-md border border-zinc-200 px-2 py-1 text-xs" />
              <input value={manual.monto} onChange={e => setManual({ ...manual, monto: e.target.value })} inputMode="numeric" placeholder="Monto neto" className="w-28 rounded-md border border-zinc-200 px-2 py-1 text-xs text-right" />
              <label className="flex items-center gap-1 text-xs text-slate-600">entre <input value={manual.unidades} onChange={e => setManual({ ...manual, unidades: e.target.value.replace(/[^\d]/g, '') })} inputMode="numeric" className="w-12 rounded-md border border-zinc-200 px-2 py-1 text-xs text-right" /> unidades</label>
            </div>
            <input value={manual.motivo} onChange={e => setManual({ ...manual, motivo: e.target.value })} placeholder="De dónde sale el monto (obligatorio)" className="w-full rounded-md border border-zinc-200 px-2 py-1 text-xs" />
            <div className="flex gap-2">
              <button disabled={ocupado || manual.nombre.trim().length < 2 || !(montoManual > 0) || manual.motivo.trim().length < 8}
                onClick={() => { onAccion(o.id, 'poner_complemento', { manual: { nombre: manual.nombre, monto: montoManual, unidades: Number(manual.unidades || 1), motivo: manual.motivo } }, 'Cargo agregado'); setManual(null); }}
                className="px-2.5 py-1 rounded-md bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-40">Sumar</button>
              <button onClick={() => setManual(null)} className="text-xs text-slate-500 hover:text-slate-800">Cancelar</button>
            </div>
          </div>
        ))}
    </div>
  );
}

/** Pegar el texto de la ficha (copiado de la página del producto, de un correo del proveedor…): se guarda como un .txt y sigue el mismo camino que
 *  una ficha subida (el Lector lo lee y el comparador lo usa contra las bases). */
function PegarTextoFicha({ ocupado, nombreBase, onArchivo }: { ocupado: boolean; nombreBase: string; onArchivo: (f: File, origen: File) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [captura, setCaptura] = useState<File | null>(null);
  if (!abierto) return <button data-no-pdf onClick={() => setAbierto(true)} disabled={ocupado} className="mt-1.5 text-[13px] font-medium text-teal-700 hover:underline disabled:opacity-50">Pegar el texto de la ficha</button>;
  const listo = texto.trim().length >= 40 && !!captura;
  const guardar = () => {
    const limpio = texto.trim();
    if (limpio.length < 40 || !captura) return;
    const nombre = `Ficha (texto) ${nombreBase}`.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 80).trim() + '.txt';
    onArchivo(new File([limpio], nombre, { type: 'text/plain' }), captura);
    setTexto(''); setCaptura(null); setAbierto(false);
  };
  return (
    <div data-no-pdf className="mt-2 w-full rounded-lg border border-zinc-200 bg-zinc-50/60 p-3">
      <p className="text-[13px] font-medium text-slate-700">Pegar el texto de la ficha técnica</p>
      <p className="text-xs text-slate-600">Cópialo de la página del producto o del correo del proveedor (especificaciones, medidas, normas…).</p>
      <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={6} autoFocus placeholder="Ej.: Material: acero galvanizado · Diámetro: 4&quot; · Espesor: 3 mm · Largo: 6 m · Norma ISO 65 clase media…"
        onPaste={e => { const img = imagenPegada(e, `Captura ficha ${nombreBase}`); if (img) { e.preventDefault(); setCaptura(img); } }}
        className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-[13px] text-slate-700 outline-none focus:border-teal-500" />
      <CapturaOrigen captura={captura} onCambiar={setCaptura} ocupado={ocupado} />
      <div className="mt-2 flex items-center gap-3">
        <span className="text-xs text-slate-500 tabular-nums">{texto.trim().length < 40 ? 'Pega al menos unas líneas' : !captura ? 'Falta la captura de dónde lo copiaste' : `${texto.trim().length.toLocaleString('es-CL')} caracteres`}</span>
        <button onClick={() => { setAbierto(false); setTexto(''); setCaptura(null); }} className="ml-auto text-[13px] text-slate-600 hover:text-slate-900">Cancelar</button>
        <button onClick={guardar} disabled={ocupado || !listo} className="px-3 py-1 rounded-md bg-teal-700 text-white text-[13px] font-semibold hover:bg-teal-800 disabled:opacity-40">Usar como ficha</button>
      </div>
    </div>
  );
}

// Captura de ORIGEN (28-oct-2026, pedido del dueño): la ficha pegada como texto y cada complemento de un requisito llevan una imagen de
// dónde se sacó el dato (la página, el correo del proveedor…), para corroborar que la fuente es fiable. Se adjunta o se pega con Ctrl+V.
const EXT_CAPTURA = /\.(png|jpe?g|webp)$/i;
const esCaptura = (f: File) => EXT_CAPTURA.test(f.name) || /^image\/(png|jpeg|webp)$/.test(f.type);
/** Imagen del portapapeles (Ctrl+V de un recorte de pantalla), con un nombre que sí lleva su extensión. */
function imagenPegada(e: React.ClipboardEvent, base: string): File | null {
  const f = Array.from(e.clipboardData?.files || []).find(x => /^image\/(png|jpeg|webp)$/.test(x.type));
  if (!f) return null;
  const ext = f.type === 'image/jpeg' ? 'jpg' : f.type.split('/')[1];
  return new File([f], `${base.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 70).trim()} ${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`, { type: f.type });
}
function CapturaOrigen({ captura, onCambiar, ocupado }: { captura: File | null; onCambiar: (f: File | null) => void; ocupado: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const vista = useMemo(() => captura ? URL.createObjectURL(captura) : null, [captura]);
  useEffect(() => () => { if (vista) URL.revokeObjectURL(vista); }, [vista]);
  return (
    <div className={`mt-2 rounded-md border px-2.5 py-2 ${captura ? 'border-zinc-200 bg-white' : 'border-amber-300 bg-amber-50/60'}`}>
      <input ref={ref} type="file" accept=".png,.jpg,.jpeg,.webp" className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f && esCaptura(f)) onCambiar(f); e.target.value = ''; }} />
      {captura && vista ? (
        <div className="flex items-center gap-2.5">
          <a href={vista} target="_blank" rel="noopener noreferrer" title="Ver la captura"><img src={vista} alt="Captura de origen" className="h-12 w-16 rounded border border-zinc-200 object-cover" /></a>
          <span className="min-w-0 flex-1 text-[12.5px] text-slate-700"><span className="block font-medium">Captura de dónde lo sacaste</span><span className="block truncate text-xs text-slate-500">{captura.name}</span></span>
          <button onClick={() => onCambiar(null)} disabled={ocupado} className="text-xs text-slate-500 underline hover:text-slate-700">quitar</button>
        </div>
      ) : (
        <p className="text-[12.5px] text-amber-900">
          <span className="font-medium">Obligatorio: una captura (imagen) de dónde sacaste el dato</span> — la página, el correo del proveedor… Pégala con Ctrl+V en el cuadro de texto o{' '}
          <button onClick={() => ref.current?.click()} disabled={ocupado} className="font-medium text-teal-700 underline hover:text-teal-800">adjúntala</button>.
        </p>
      )}
    </div>
  );
}

function BotonSubirFicha({ ocupado, etiqueta, onArchivos, discreto = false }: { ocupado: boolean; etiqueta: string; onArchivos: (f: File[]) => void;
  /** Enlace de texto en vez de botón: para cuando la ficha es opcional (la cotización ya trajo las especificaciones). */
  discreto?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={ACCEPT_FICHA} multiple className="hidden"
        onChange={e => { if (e.target.files?.length) onArchivos(Array.from(e.target.files)); e.target.value = ''; }} />
      <button onClick={() => ref.current?.click()} disabled={ocupado}
        className={discreto
          ? 'mt-1.5 flex items-center gap-1 text-[13px] font-medium text-teal-700 hover:underline disabled:opacity-50'
          : 'mt-1 flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 text-amber-700 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50'}>
        {ocupado ? <><Loader2 size={11} className="animate-spin" /> Leyendo ficha…</> : <><Upload size={11} /> {etiqueta}</>}
      </button>
    </>
  );
}

// Producto que no está en la web: se crea la opción a mano (marca y modelo) o se sube su ficha técnica y la opción nace de ella.
function OpcionSinLink({ filaId, ocupadoFicha, onCrear, onSubirFicha }: {
  filaId: string; ocupadoFicha: boolean; onCrear: (filaId: string, d: { marca: string; modelo: string; proveedor: string }) => Promise<boolean>; onSubirFicha: (f: File[]) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [d, setD] = useState({ marca: '', modelo: '', proveedor: '' });
  const [creando, setCreando] = useState(false);
  const campo = 'text-[13px] border border-zinc-200 rounded-lg px-2.5 py-1.5 outline-none focus:border-amber-400 w-36';
  const crear = async () => { setCreando(true); const ok = await onCrear(filaId, d); setCreando(false); if (ok) { setD({ marca: '', modelo: '', proveedor: '' }); setAbierto(false); } };
  return (
    <div className="flex items-center gap-2 mb-3 flex-wrap">
      <BotonSubirFicha ocupado={ocupadoFicha} etiqueta="Subir la ficha técnica del producto" onArchivos={onSubirFicha} />
      {!abierto
        ? <button onClick={() => setAbierto(true)} className="mt-1 text-[12.5px] font-semibold text-teal-700 hover:underline">+ Opción sin link (marca y modelo)</button>
        : <>
            <input value={d.marca} onChange={e => setD({ ...d, marca: e.target.value })} placeholder="Marca" className={campo} />
            <input value={d.modelo} onChange={e => setD({ ...d, modelo: e.target.value })} placeholder="Modelo" className={campo} />
            <input value={d.proveedor} onChange={e => setD({ ...d, proveedor: e.target.value })} placeholder="Proveedor (opcional)" className={campo} />
            <button onClick={crear} disabled={creando || (!d.marca.trim() && !d.modelo.trim())} className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-[13px] font-semibold hover:bg-amber-700 disabled:opacity-40">{creando ? 'Creando…' : 'Crear opción'}</button>
            <button onClick={() => setAbierto(false)} className="text-[12.5px] text-slate-500 hover:text-zinc-700">Cancelar</button>
          </>}
    </div>
  );
}

function Stat({ label, valor, rojo }: { label: string; valor: string; rojo?: boolean }) {
  return <div><p className="text-xs text-slate-600">{label}</p><p className={`text-[15px] font-semibold tabular-nums ${rojo ? 'text-red-600' : 'text-zinc-800'}`}>{valor}</p></div>;
}

// ── Cuadro comparativo de UNA línea: columnas = opciones, filas = costo y verificación ────────────
function CuadroLinea({ opcionVista = null, onOpcionVista, negocioId, linea, vista = 'todo', onIrAFicha, onVerificarSolo, ocupado, accionEnCurso = null, onFotoFicha, verificando, onVerificar, puedeAprobar, subiendoFicha, onSubirFicha, onRespaldarCelda, buscandoMercado, onMercado, verificandoCosto, onCostoIA, onAccion, onModal }: {
  opcionVista?: number | null; onOpcionVista?: (id: number) => void;
  negocioId: number; linea: LineaAuditorDTO; vista?: 'cotizado' | 'ficha' | 'avanzado' | 'todo'; onIrAFicha?: () => void; onVerificarSolo?: (opcionId: number) => void; ocupado: number | null; accionEnCurso?: string | null; onFotoFicha: (opcionId: number, f: File) => void; verificando: Set<number>; onVerificar: (opcionId: number) => void; puedeAprobar: boolean;
  subiendoFicha: Set<string>; onSubirFicha: (opcionId: number, archivos: File[], origen?: File) => void; onRespaldarCelda: (opcionId: number, n: number, archivos: File[], nota?: string) => Promise<boolean>;
  buscandoMercado: Set<number>; onMercado: (opcionId: number) => void;
  verificandoCosto: Set<number>; onCostoIA: (opcionId: number) => void;
  onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void;
  onModal: (tipo: 'descartar' | 'rechazar' | 'retirar', opcionId: number) => void;
}) {
  const vivas = linea.opciones.filter(o => o.estado !== 'descartada');
  const costos = vivas.map(o => o.verificacion?.costoNetoUnitario).filter((x): x is number => x != null);
  const minimo = costos.length > 1 ? Math.min(...costos) : null;
  const columnas = [...vivas, ...linea.opciones.filter(o => o.estado === 'descartada')];

  const imprimirLinea = useContext(ImprimirCtx);
  // En pestañas (vista ≠ 'todo') cada parte se muestra sola; 'todo' es el PDF: técnico + detalle avanzado uno tras otro.
  const tablaAvanzada = vista === 'avanzado' || vista === 'todo';
  return (
    <div>
      {vista !== 'avanzado' && <CuadroTecnico opcionVista={opcionVista} onOpcionVista={onOpcionVista} negocioId={negocioId} linea={linea} vista={vista === 'todo' ? 'todo' : vista} onIrAFicha={onIrAFicha} onVerificarSolo={onVerificarSolo} ocupado={ocupado} accionEnCurso={accionEnCurso} onFotoFicha={onFotoFicha} puedeAprobar={puedeAprobar} verificando={verificando} subiendoFicha={subiendoFicha} onSubirFicha={onSubirFicha} onRespaldarCelda={onRespaldarCelda} onAccion={onAccion} onModal={onModal} />}
      {tablaAvanzada && <details className={vista === 'todo' ? 'mt-4 rounded-lg border border-zinc-200' : ''} open={imprimirLinea || vista === 'avanzado'}>
        <summary className={vista === 'todo' ? 'cursor-pointer px-3 py-2 text-[13px] font-semibold text-zinc-600 hover:text-zinc-900' : 'hidden'}>Detalle avanzado — respaldos, costo frente a lo costeado, mercado, verificación de costo con IA y vía</summary>
        {vista === 'avanzado' && <p className="mb-2 text-[13px] text-slate-600">Respaldos, costo frente a lo costeado, mercado, verificación de costo con IA y vía, opción por opción.</p>}
        <div className={`overflow-x-auto ${vista === 'todo' ? 'p-3 pt-1' : ''}`}>
      <table className="w-full text-[13px] border-collapse">
        <thead>
          <tr className="text-left align-top">
            <th className="w-32 pr-3 pb-2 text-xs text-slate-500 font-semibold">Opción</th>
            {columnas.map(o => (
              <th key={o.id} className={`pb-2 pr-4 min-w-[210px] font-normal ${o.estado === 'descartada' ? 'opacity-50' : ''}`}>
                <p className="font-semibold text-zinc-800">{nombreDeQuienCotiza(o)}</p>
                <p className="text-slate-600">{[o.marca, o.modelo].filter(Boolean).join(' ') || o.producto?.nombre || 'Producto sin identificar'}</p>
                <span className={`inline-block mt-1 text-xs font-semibold px-2 py-0.5 rounded-full ${ESTADO_OPCION[o.estado]?.cls}`}>{ESTADO_OPCION[o.estado]?.label}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="align-top">
          <Fila etiqueta="Costo unit. neto">
            {columnas.map(o => {
              const c = o.verificacion?.costoNetoUnitario ?? null;
              return <td key={o.id} className="py-1.5 pr-4"><span className={`text-[13px] font-semibold ${c != null && c === minimo ? 'text-emerald-600' : 'text-zinc-800'}`}>{fmtCLP(c)}</span>{c != null && c === minimo && <span className="ml-1 text-xs text-emerald-600 font-semibold">más barata</span>}
                {c == null && o.producto?.precio != null && <span className="block text-xs text-slate-500">el documento dice {fmtCLP(o.producto.precio)} ({o.producto.iva === 'no_declarado' ? 'IVA sin definir' : o.producto.moneda})</span>}
                <ConversionMoneda p={o.producto} compacto />
                {c != null && o.producto?.ivaSupuesto && <span className="block text-xs text-slate-500">precio web {fmtCLP(o.producto.precio)} con IVA (asumido: la página no lo dice): se sacó el IVA</span>}</td>;
            })}
          </Fila>
          <Fila etiqueta="Costeado">
            {columnas.map(o => {
              const v = o.verificacion;
              return <td key={o.id} className="py-1.5 pr-4 text-zinc-600">{fmtCLP(linea.costeadoNeto)}{v?.diffPct != null && <span className={`ml-1.5 font-semibold ${v.direccion === 'MAS_CARO' ? 'text-red-600' : v.direccion === 'MAS_BARATO' ? 'text-emerald-600' : 'text-slate-500'}`}>{v.diffPct > 0 ? '+' : ''}{v.diffPct}%</span>}</td>;
            })}
          </Fila>
          <Fila etiqueta="Veredicto">
            {columnas.map(o => <td key={o.id} className="py-1.5 pr-4">{o.verificacion ? <span className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full ${VEREDICTO[o.verificacion.veredicto]?.cls}`}>{VEREDICTO[o.verificacion.veredicto]?.label}</span> : <span className="text-zinc-300">—</span>}</td>)}
          </Fila>
          <Fila etiqueta="Técnico">
            {columnas.map(o => <td key={o.id} className="py-1.5 pr-4"><EstadoTecnico o={o} ocupado={verificando.has(o.id)} onVerificar={onVerificar} /></td>)}
          </Fila>
          <Fila etiqueta="Respaldo">
            {columnas.map(o => {
              const r = o.respaldos.find(x => x.sostieneCosto) || o.respaldos[0];
              return <td key={o.id} className="py-1.5 pr-4 text-zinc-600">{r ? <a href={r.documentoUrl || r.url || '#'} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">{r.documentoNombre || 'Ver'}</a> : '—'}{o.respaldos.length > 1 && <span className="text-slate-500"> (+{o.respaldos.length - 1})</span>}<br /><span className="text-xs text-slate-500">{o.verificacion?.origenDato === 'RESPALDO_INFORMAL' ? 'informal' : o.respaldos[0]?.tipo?.replace(/_/g, ' ')}</span>
                {o.capturas[0] && <><br /><span className="text-xs text-slate-500">captura {o.capturas[0].capturadoAt.slice(0, 16).replace('T', ' ')} · {o.capturas[0].estado}{o.capturas[0].hayImagen && <> · <a href={`/api/negocios/${negocioId}/auditor/captura/${o.capturas[0].id}`} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">ver</a></>}</span></>}</td>;
            })}
          </Fila>
          <Fila etiqueta="Ficha técnica">
            {columnas.map(o => {
              const fichas = o.respaldos.filter(r => r.tipo === 'ficha_tecnica' && r.vigente);
              const editable = !['descartada', 'en_aprobacion', 'aprobada'].includes(o.estado);
              return (
                <td key={o.id} className="py-1.5 pr-4 text-zinc-600">
                  {fichas.length === 0
                    ? <span className="text-xs text-slate-500">{o.respaldos.some(r => r.tipo === 'link_web') ? 'Se usa la página del link' : 'Sin ficha: sube la del producto'}</span>
                    : fichas.map(f => <a key={f.id} href={f.documentoUrl || '#'} target="_blank" rel="noopener noreferrer" className="block text-teal-700 hover:underline truncate max-w-[200px]">{f.documentoNombre || 'Ficha'}</a>)}
                  {editable && <BotonSubirFicha ocupado={subiendoFicha.has(`o${o.id}`)} etiqueta={fichas.length ? 'Agregar otra ficha' : 'Subir ficha técnica'} onArchivos={f => onSubirFicha(o.id, f)} />}
                  {editable && o.respaldos.some(r => r.tipo === 'link_web' && r.vigente) && <BuscarFichaLink negocioId={negocioId} opcionId={o.id} ocupado={ocupado === o.id} onTraer={(url, nombre) => onAccion(o.id, 'traer_ficha_link', { url }, `Ficha «${nombre}» agregada. Ahora pulsa «Comparar el ítem».`)} />}
                </td>
              );
            })}
          </Fila>
          <Fila etiqueta="Stock · Plazo">
            {columnas.map(o => <td key={o.id} className="py-1.5 pr-4 text-zinc-600">{o.producto?.stock || '—'}<br /><span className="text-xs text-slate-500">{o.producto?.plazoTexto || 'plazo no declarado'}</span></td>)}
          </Fila>
          <Fila etiqueta="Costo (IA)">
            {columnas.map(o => <td key={o.id} className="py-1.5 pr-4"><CostoIAOpcion o={o} verificando={verificandoCosto.has(o.id)} onVerificar={onCostoIA} /></td>)}
          </Fila>
          <Fila etiqueta="Mercado">
            {columnas.map(o => <td key={o.id} className="py-1.5 pr-4"><MercadoOpcion o={o} buscando={buscandoMercado.has(o.id)} onBuscar={onMercado} onAccion={onAccion} /></td>)}
          </Fila>
          <Fila etiqueta="Bloqueos y alertas">
            {columnas.map(o => (
              <td key={o.id} className="py-1.5 pr-4">
                {(o.verificacion?.bloqueos || []).map((b, i) => (
                  <div key={`b${i}`} className="mb-1.5 rounded-md bg-red-50 border border-red-100 px-2 py-1.5">
                    <p className="text-red-700 font-semibold">🔴 {b.codigo} — {b.mensaje}</p>
                    <p className="text-xs text-red-600/80 mt-0.5">Salida: {b.salida}</p>
                  </div>
                ))}
                {(o.verificacion?.alertas || []).filter(a => a.nivel !== 'info').map((a, i) => (
                  <p key={`a${i}`} className={`mb-1 ${a.nivel === 'rojo' ? 'text-red-600' : 'text-amber-700'}`}>{a.nivel === 'rojo' ? '🔴' : '🟡'} {a.codigo} — {a.mensaje}</p>
                ))}
                {(o.verificacion?.alertas || []).filter(a => a.nivel === 'info').map((a, i) => <p key={`i${i}`} className="mb-1 text-slate-600">ℹ️ {a.codigo} — {a.mensaje}</p>)}
                {o.motivoDescarte && <p className="text-slate-600">Descartada: {o.motivoDescarte}</p>}
              </td>
            ))}
          </Fila>
          <Fila etiqueta="Vía de verificación">
            {columnas.map(o => <td key={o.id} className="py-2 pr-4"><Acciones modo="via" o={o} exigeViaCompleta={linea.exigeViaCompleta} ocupado={ocupado === o.id} puedeAprobar={puedeAprobar} onAccion={onAccion} onModal={onModal} /></td>)}
          </Fila>
        </tbody>
      </table>
        </div>
      </details>}
    </div>
  );
}

const CHIP_TECNICO: Record<string, { label: string; cls: string }> = {
  CUMPLE: { label: 'CUMPLE', cls: 'text-emerald-700' },
  CON_PENDIENTES: { label: 'FALTA DATO', cls: 'text-amber-800' },
  NO_CUMPLE: { label: 'NO CUMPLE', cls: 'text-red-700' },
  NO_CORRIDO: { label: 'Sin comparar', cls: 'text-zinc-600' },
  SIN_REQUISITOS: { label: 'Sin requisitos heredados', cls: 'text-slate-600' },
  NO_APLICA: { label: 'Vía liviana: no corre', cls: 'text-slate-600' },
  SIN_EVALUAR: { label: 'Sin evaluar', cls: 'text-zinc-600' },
};
const ICONO_VEREDICTO: Record<string, string> = { CUMPLE: '✅', NO_CUMPLE: '❌', CUMPLE_CON_COMPLEMENTO: '➕', SIN_VEREDICTO: '⏳' };
const MARCA_ORIGEN: Record<string, string> = { FICHA_WEB: '🌐', CONFIRMACION_INFORMAL: '💬', DECLARADO: '✍️', CONTRADICE_FICHA: '⚠️' };

function EstadoTecnico({ o, ocupado, onVerificar }: { o: OpcionDTO; ocupado: boolean; onVerificar: (opcionId: number) => void }) {
  const t = o.tecnico;
  const r = t.resultado;
  const puede = o.via === 'completa' && t.requisitosTotal > 0 && o.estado !== 'descartada' && !['aprobada', 'en_aprobacion'].includes(o.estado);
  return (
    <div>
      <span className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full ${CHIP_TECNICO[t.estado]?.cls}`}>{CHIP_TECNICO[t.estado]?.label}</span>
      {r && <span className="ml-1.5 text-xs text-slate-600">{r.resumen.cumple} ✅ · {r.resumen.noCumple} ❌ · {r.resumen.sinVeredicto} ❓</span>}
      {t.error && <p className="text-xs text-red-600 mt-0.5">{t.error}</p>}
      {t.fallaRecomparar && <p className="mt-0.5 text-xs text-amber-800">El último intento de volver a comparar falló: {t.fallaRecomparar} Se muestra la comparación anterior.</p>}
      {t.corridoAt && <p className="text-xs text-slate-500">Comparado {t.corridoAt.slice(0, 16).replace('T', ' ')}</p>}
      {puede && (
        <button onClick={() => onVerificar(o.id)} disabled={ocupado}
          className="mt-1 flex items-center gap-1 px-2 py-0.5 rounded-md border border-teal-200 text-teal-700 text-xs font-semibold hover:bg-teal-50 disabled:opacity-50">
          {ocupado ? <><Loader2 size={11} className="animate-spin" /> Comparando…</> : t.corridoAt ? 'Volver a comparar el ítem' : 'Comparar el ítem'}
        </button>
      )}
    </div>
  );
}

// ── Cuadro comparativo TÉCNICO de una línea (Prompt 4 v3.0): filas = requisitos (texto de las bases), columnas = opciones ────
// ✅ cumple · 🟩 sobrecumple (dato ofertado entre paréntesis, verde oscuro) · ❌ no cumple (dato entre paréntesis) · ❓ falta dato (se cierra con un clic).
// Penúltima fila: ESTADO del producto. Última fila: COSTO UNIT. NETO. Debajo, máximo 3 notas por producto. La cita NO se muestra (queda guardada para el EM).
/** Respaldos de UN requisito: documentos o imágenes que subió el asistente para complementar el dato. No cierran el requisito: el EM los mira con el «ojo» y decide. */
function RespaldosCelda({ respaldos, editable, subiendo, onSubir, onQuitar, sinSubir = false }: {
  respaldos: { url: string; nombre: string; nota?: string; por: string; at: string }[]; editable: boolean; subiendo: boolean;
  onSubir: (archivos: File[]) => void; onQuitar: (r: { url: string; nombre: string }) => void;
  /** Solo la lista (quitar incluido), sin el botón de adjuntar: el panel del requisito tiene su propio recuadro para complementar. */
  sinSubir?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span className="mt-1.5 block font-normal space-y-1" data-no-pdf>
      {respaldos.map(r => {
        const esNota = r.url.startsWith('nota:');   // complemento solo con texto
        return (
          <span key={r.url} className="block text-[12.5px] text-slate-600">
            <span className="flex items-center gap-1">
              {esNota ? <span aria-hidden className="text-slate-500">💬</span> : <Clip size={11} className="text-slate-500 shrink-0" />}
              {!esNota && <span className="truncate max-w-[180px]" title={r.nombre}>{r.nombre}</span>}
              {!esNota && <a href={r.url} target="_blank" rel="noopener noreferrer" title="Ver el respaldo" className="p-0.5 rounded text-teal-700 hover:bg-teal-50"><Eye size={14} /></a>}
              <span className="text-xs text-slate-500">{esNota ? 'Nota de ' : ''}{r.por}</span>
              {editable && <button onClick={() => onQuitar(r)} title="Quitar" className="ml-1 text-xs text-slate-500 underline hover:text-slate-700">quitar</button>}
            </span>
            {r.nota && <span className="block pl-4 italic text-slate-600">«{r.nota}»</span>}
          </span>
        );
      })}
      {editable && !sinSubir && (<>
        <input ref={ref} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" multiple className="hidden"
          onChange={e => { if (e.target.files?.length) onSubir(Array.from(e.target.files)); e.target.value = ''; }} />
        <button onClick={() => ref.current?.click()} disabled={subiendo}
          className="mt-0.5 flex items-center gap-1 text-[13px] font-medium text-slate-600 hover:text-slate-800 hover:underline disabled:opacity-50">
          {subiendo ? <><Loader2 size={11} className="animate-spin" /> Subiendo…</> : <><Clip size={11} /> Adjuntar respaldo</>}
        </button>
      </>)}
    </span>
  );
}

function CeldaTecnica({ f, editable, puedeEM, onConfirmar, onComplementar, subiendo, respaldos = [], onRespaldar, onQuitarRespaldo, subiendoRespaldo }: { f: any; editable: boolean; puedeEM: boolean; onConfirmar: (confirmada: boolean, motivo?: string, valor?: string) => void; onComplementar?: (archivos: File[]) => void; subiendo?: boolean;
  respaldos?: { url: string; nombre: string; nota?: string; por: string; at: string }[]; onRespaldar?: (archivos: File[]) => void; onQuitarRespaldo?: (r: { url: string; nombre: string }) => void; subiendoRespaldo?: boolean }) {
  const estado: string = f.estadoCelda ?? (f.veredicto === 'NO_CUMPLE' ? 'NO_CUMPLE' : f.veredicto === 'SIN_VEREDICTO' ? 'FALTA_DATO' : f.sobrecumple ? 'SOBRECUMPLE' : 'CUMPLE');
  const dato = f.valorCorto && !f.confirmada ? ` (${f.valorCorto})` : '';
  const aviso = f.revisar ? <span title="Número sin unidad que no calza con lo exigido: revisa el dato." className="ml-1 text-amber-600">⚠</span> : null;
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [valor, setValor] = useState('');
  const v2 = useUxV2();   // variante ?ux=v2: confirmar es de un clic (el dato viene propuesto) y avisa si no hay respaldo
  const corregido = f.confirmada && f.valorCorto === 'corregido a mano';
  // Decisión CA (1-oct-2026): un ❌ (siempre) y un ❓ de una exigencia inadmisible (rojo) solo los cierra el EM.
  const soloEM = estado === 'NO_CUMPLE' || (estado === 'FALTA_DATO' && !!f.rojo);
  if (f.confirmada) return (
    <span className="text-emerald-700">✅ <span className="text-xs text-slate-600">{corregido ? 'corregido' : 'confirmado'} por {f.confirmada.por || 'el asistente'}</span>
      {f.confirmada.valor && <span className="block text-xs text-slate-700"><b className="font-semibold">Ofertamos:</b> {f.confirmada.valor}</span>}
      {f.confirmada.motivo && <span className="block text-xs text-slate-600 italic">«{f.confirmada.motivo}»</span>}
      {corregido && f.partes?.[0]?.ofertadoValor && <span className="block text-xs text-slate-500">el documento decía: {f.partes[0].ofertadoValor}</span>}
      {v2 && respaldos.length === 0 && <span className="block text-xs text-amber-700">⚠ Sin respaldo adjunto · menos viable si se revisa</span>}
      {editable && (puedeEM || !(corregido || f.rojo)) && <button onClick={() => onConfirmar(false)} className="text-xs text-slate-500 underline hover:text-zinc-700">deshacer</button>}
      {respaldos.length > 0 && <RespaldosCelda respaldos={respaldos} editable={false} subiendo={false} onSubir={() => {}} onQuitar={() => {}} />}</span>
  );
  if (estado === 'SOBRECUMPLE') return <span className="font-semibold text-emerald-800">🟩{dato}{aviso}</span>;
  if (estado === 'CUMPLE') return <span className="text-emerald-700">✅{f.valorCorto ? <span className="text-xs text-slate-500"> ({f.valorCorto})</span> : null}{aviso}</span>;
  const noCumple = estado === 'NO_CUMPLE';
  const guardar = () => { onConfirmar(true, motivo.trim(), valor.trim()); setAbierto(false); setMotivo(''); setValor(''); };
  return (
    <span className={noCumple ? 'text-red-600' : 'text-amber-700'}>
      <span className="text-[13px] font-medium">{noCumple ? <>❌ No cumple{dato}{aviso}</> : <>❓ Falta dato</>}</span>
      {editable && !abierto && soloEM && !puedeEM && (<>
        <span title="Esta exigencia puede dejarnos fuera de la licitación: la aprueba el Encargado de Mercado Público (EM). Tú complementas la ficha técnica y el sistema vuelve a revisarla: si la ficha trae el dato, pasa sola; si no, el EM decide." className="ml-1.5 text-xs font-normal text-slate-500">· la aprueba el EM</span>
        {onComplementar && <BotonSubirFicha ocupado={!!subiendo} discreto etiqueta="Complementar con la ficha" onArchivos={onComplementar} />}
      </>)}
      {editable && !abierto && (!soloEM || puedeEM) && <span aria-hidden className="mx-1.5 text-slate-300">·</span>}
      {editable && !abierto && (!soloEM || puedeEM) && (
        <button onClick={() => { if (v2 && !valor) setValor(String(f.requeridoTexto || '').replace(/^[•\s]+/, '').slice(0, 300)); setAbierto(true); }}
          title={noCumple ? 'Si sabes que sí lo cumple (el proveedor te lo confirmó, hay otra ficha…), dalo por cumplido dejando el motivo' : 'Sé que lo cumple: lo doy por cumplido (queda registrado quién y cuándo)'}
          className="text-[13px] font-medium text-teal-700 hover:underline">{noCumple ? 'Sí cumple…' : 'Lo confirmo'}</button>)}
      {editable && abierto && (
        <span className="mt-1.5 block font-normal">
          <label className="block text-xs font-semibold text-slate-700">Lo que ofertamos <span className="font-normal text-slate-500">(obligatorio: se escribe en la ficha técnica y en el anexo técnico)</span></label>
          <textarea value={valor} onChange={e => setValor(e.target.value)} rows={2} autoFocus
            placeholder="Ej.: Litio LiFePO4 12,8 V, 100 Ah, más de 6.000 ciclos. Escribe el dato del producto que entregamos, no la exigencia de las bases."
            className="mb-1.5 w-full min-w-[200px] text-[12.5px] text-zinc-700 border border-zinc-200 rounded-md px-2 py-1 outline-none focus:border-teal-500" />
          <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={2}
            placeholder={soloEM ? 'Motivo y respaldo (obligatorio): ¿cómo se sabe que sí cumple? (ej. «el proveedor lo confirmó por correo; el correo está adjunto en la opción»)' : 'Detalle (opcional): ¿cómo lo sabes?'}
            className="w-full min-w-[200px] text-[12.5px] text-zinc-700 border border-zinc-200 rounded-md px-2 py-1 outline-none focus:border-amber-400" />
          {v2 && respaldos.length === 0 && <span className="mt-1.5 block rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-900">⚠ Sin respaldo adjunto: se da por cumplido solo con tu palabra y es menos viable si el EM o el organismo lo revisan. Adjunta la ficha, un correo o una captura (botón de abajo).</span>}
          <span className="flex gap-2 mt-1">
            <button onClick={guardar} disabled={valor.trim().length < 3 || (soloEM && motivo.trim().length < 8)} className="px-2 py-0.5 rounded bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-40">Dar por cumplido</button>
            <button onClick={() => { setAbierto(false); setMotivo(''); setValor(''); }} className="text-xs text-slate-500 hover:text-zinc-700">Cancelar</button>
          </span>
        </span>
      )}
      <RespaldosCelda respaldos={respaldos} editable={editable && !!onRespaldar} subiendo={!!subiendoRespaldo} onSubir={fs => onRespaldar?.(fs)} onQuitar={r => onQuitarRespaldo?.(r)} />
    </span>
  );
}

// Precio que la lectura dejó como dudoso (caso real 2427-98-LE26: «$ 5.33 0.000» con un espacio del PDF, «USD $36.250» ¿36 mil o 36 dólares?).
// No entra al costo hasta que una persona lo mira en el documento y lo confirma: un clic, queda registrado quién (como «Corregir precio o IVA…»).
function PrecioPorConfirmar({ o, editable, ocupado, onAccion }: { o: OpcionDTO; editable: boolean; ocupado: boolean; onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void }) {
  const p = o.producto!;
  const leido = p.conversion ? `${p.conversion.monedaOriginal} ${p.conversion.precioOriginal.toLocaleString('es-CL')} (${fmtCLP(p.precio)})` : fmtCLP(p.precio);
  const doc = o.respaldos.find(r => r.vigente && r.sostieneCosto) ?? o.respaldos.find(r => r.vigente && r.tipo !== 'ficha_tecnica');
  const href = doc?.documentoUrl || doc?.url;
  return (
    <span className="mt-1 block text-[12.5px] leading-snug text-amber-800">
      <b>Precio por confirmar:</b> el número del documento se leyó dudoso. Se entendió <b className="tabular-nums">{leido}</b>.
      {href && <> <a href={href} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline whitespace-nowrap">Ver el documento</a></>}
      {editable && (
        <button data-no-pdf disabled={ocupado}
          onClick={() => onAccion(o.id, 'corregir_costo', { precio: p.precio, iva: null, motivo: `Precio confirmado contra el documento: ${leido}` }, 'Precio confirmado')}
          className="mt-1 block px-2 py-0.5 rounded-md bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50">
          Sí, es {fmtCLP(p.precio)}{p.conversion ? ' (en pesos)' : ''}
        </button>
      )}
      {editable && <span className="block text-xs text-slate-600">Si no es ese, corrígelo con «Corregir precio o IVA…».</span>}
    </span>
  );
}

// Con qué documentos se comparó la opción. El comparador lee TODO lo que respalda la opción (cotización, ficha, página del link): si la cotización
// trae las especificaciones, el cuadro se llena sin ficha aparte (caso real 2427-98-LE26: cotización GETAC B360 de Comercial MP con CPU, RAM, disco…).
const TIPO_RESPALDO: Record<string, string> = { cotizacion_formal: 'Cotización', cotizacion_informal: 'Cotización informal', ficha_tecnica: 'Ficha técnica', link_web: 'Página web' };
function FuenteTecnica({ o }: { o: OpcionDTO }) {
  const docs = o.respaldos.filter(r => r.vigente);
  if (!docs.length) return null;
  return (
    <span className="mt-1.5 block text-xs leading-snug text-slate-600">
      Comparado con:
      {docs.map(r => {
        const href = r.documentoUrl || r.url;
        const nombre = r.documentoNombre || (r.url ? (() => { try { return new URL(r.url!).hostname.replace(/^www\./, ''); } catch { return 'link'; } })() : 'documento');
        return <span key={r.id} className="block truncate max-w-[260px]" title={nombre}>
          {TIPO_RESPALDO[r.tipo] || r.tipo.replace(/_/g, ' ')} · {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">{nombre}</a> : nombre}
          {r.origenImagen && <> · <a href={r.origenImagen} target="_blank" rel="noopener noreferrer" title="Captura de dónde se copió el texto de la ficha" className="inline-flex items-center gap-0.5 text-teal-700 hover:underline"><Eye size={12} /> captura de origen</a></>}
        </span>;
      })}
      {!docs.some(r => r.tipo === 'ficha_tecnica') && o.tecnico.resultado && <span className="block text-slate-500">Sin ficha aparte: los datos técnicos salen de {docs.some(r => r.tipo.startsWith('cotizacion')) ? 'la cotización' : 'la página del link'}.</span>}
    </span>
  );
}

// Solo para cotizaciones en moneda extranjera: el precio que dice el documento, el tipo de cambio del día de la lectura y el resultado en pesos.
function ConversionMoneda({ p, compacto = false, plano = false }: { p: OpcionDTO['producto']; compacto?: boolean;
  /** Una línea de texto, sin recuadro (dentro de la tarjeta de la opción). */
  plano?: boolean }) {
  const cv = p?.conversion;
  if (!cv || p?.precio == null) return null;
  const simbolo = cv.monedaOriginal === 'EUR' ? '€' : cv.monedaOriginal === 'USD' ? 'US$' : cv.monedaOriginal;
  const nombre = cv.monedaOriginal === 'EUR' ? 'Euro' : cv.monedaOriginal === 'USD' ? 'Dólar' : cv.monedaOriginal;
  const fecha = cv.fecha.split('-').reverse().join('-');
  if (plano) return (
    <p className="mt-1 text-[12.5px] text-slate-600 tabular-nums">
      Cotizado en {cv.monedaOriginal}: <b className="text-slate-800">{simbolo} {cv.precioOriginal.toLocaleString('es-CL')}</b> · {nombre.toLowerCase()} del {fecha}: ${cv.tipoCambio.toLocaleString('es-CL')}
    </p>
  );
  return (
    <span className={`mt-1 block rounded-md border border-teal-200 bg-teal-50 px-2 py-1 leading-snug text-teal-900 ${compacto ? 'text-xs' : 'text-[12.5px]'}`}>
      <b>Cotizado en {cv.monedaOriginal}:</b> {simbolo} {cv.precioOriginal.toLocaleString('es-CL')}<br />
      <b>{nombre} del día ({fecha}):</b> ${cv.tipoCambio.toLocaleString('es-CL')}<br />
      <b>En pesos:</b> {fmtCLP(p.precio)}
    </span>
  );
}

// De dónde sale el precio de una opción, para poder comprobarlo: el link o el documento que sostiene el costo, lo que dice ese precio tal cual
// (con o sin IVA) y la captura de la página con su fecha.
function FuenteCosto({ o, negocioId }: { o: OpcionDTO; negocioId: number }) {
  const costeables = o.respaldos.filter(r => r.vigente && r.tipo !== 'ficha_tecnica');
  const r = costeables.find(x => x.sostieneCosto) ?? costeables[0];
  if (!r) return null;
  const href = r.url || r.documentoUrl;
  const etiqueta = r.url ? (() => { try { return new URL(r.url!).hostname.replace(/^www\./, ''); } catch { return r.url!; } })() : (r.documentoNombre || 'documento');
  const p = o.producto;
  const iva = p?.iva === 'incluido' ? 'con IVA' : p?.iva === 'neto' ? 'neto' : 'IVA sin definir';
  const cap = r.url ? o.capturas[0] : null;
  return (
    <span className="mt-1 block text-xs text-slate-600 leading-snug">
      Fuente: {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline inline-flex items-center gap-0.5 break-all">{etiqueta} <ExternalLink size={10} /></a> : etiqueta}
      {p?.precio != null && <> · dice <b className="text-zinc-700">{p.conversion ? enMoneda(p.conversion.monedaOriginal, p.conversion.precioOriginal) : fmtCLP(p.precio)}</b> {iva}</>}
      {cap && <> · captura {cap.capturadoAt.slice(0, 10)}{cap.hayImagen && <> · <a href={`/api/negocios/${negocioId}/auditor/captura/${cap.id}`} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">ver imagen</a></>}</>}
    </span>
  );
}

function CuadroTecnico({ opcionVista = null, onOpcionVista, negocioId, linea, vista = 'todo', onIrAFicha, onVerificarSolo, ocupado, accionEnCurso = null, onFotoFicha, puedeAprobar, verificando, subiendoFicha, onSubirFicha, onRespaldarCelda, onAccion, onModal }: {
  opcionVista?: number | null; onOpcionVista?: (id: number) => void;
  negocioId: number; linea: LineaAuditorDTO; vista?: 'cotizado' | 'ficha' | 'todo'; onIrAFicha?: () => void; onVerificarSolo?: (opcionId: number) => void; ocupado: number | null; accionEnCurso?: string | null; onFotoFicha: (opcionId: number, f: File) => void; puedeAprobar: boolean; verificando: Set<number>; subiendoFicha: Set<string>;
  onSubirFicha: (opcionId: number, archivos: File[], origen?: File) => void; onRespaldarCelda: (opcionId: number, n: number, archivos: File[], nota?: string) => Promise<boolean>;
  onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void;
  onModal: (tipo: 'descartar' | 'rechazar' | 'retirar', opcionId: number) => void;
}) {
  const v2 = useUxV2();
  const [opLocal, setOpLocal] = useState<number | null>(null);
  const opSel = opcionVista ?? opLocal;   // v2: la cotización elegida en las pestañas (o desde «Ver detalle»)
  const setOpSel = (id: number) => { if (onOpcionVista) onOpcionVista(id); else setOpLocal(id); };
  // Diseño «primero las excepciones» (26-oct-2026): con 50+ requisitos la tabla plana obligaba a recorrer todo para hallar los 5 que importan.
  // Arriba una tarjeta por opción (lo que se decide); abajo los requisitos por gravedad, SOLO PARA LEER; al hacer clic en uno se abre el panel
  // del requisito con el texto completo, la cita del documento y las acciones (confirmar, complementar con texto y/o archivo).
  const [verCumplidos, setVerCumplidos] = useState(false);   // hooks antes del return temprano
  const [soloDifieren, setSoloDifieren] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [detalle, setDetalle] = useState<number | null>(null);   // n del requisito abierto en el panel
  const [verTodas, setVerTodas] = useState(false);
  const imprimirCuadro = useContext(ImprimirCtx);
  const vivas = linea.opciones.filter(o => o.estado !== 'descartada');
  // «Ficha y requisitos» muestra UNA cotización a la vez, con su ficha (dueño, 28-dic-2026: con todas juntas no se sabía qué ficha era de cuál).
  const deAUna = v2 && vista === 'ficha' && vivas.length > 1 && !imprimirCuadro;
  const actual = vivas.find(o => o.id === opSel) ?? vivas.find(o => o.id === (linea.opcionDefinitivaId ?? linea.opcionElegidaId)) ?? vivas[0];
  const columnas = deAUna && !verTodas ? [actual] : vivas;
  const descartadas = linea.opciones.filter(o => o.estado === 'descartada');
  if (columnas.length === 0) return descartadas.length ? <p className="text-[13px] text-slate-600">Todas las opciones de este ítem están descartadas ({descartadas.length}). Restaura una o agrega otro producto.</p> : null;
  const conResultado = columnas.filter(o => o.tecnico.resultado);
  const base = conResultado[0]?.tecnico.resultado!.filas ?? [];
  const fila = (o: OpcionDTO, n: number) => o.tecnico.resultado?.filas.find(f => f.n === n);
  const editable = (o: OpcionDTO) => !['descartada', 'en_aprobacion', 'aprobada'].includes(o.estado);
  const costos = columnas.map(o => o.verificacion?.costoNetoUnitario ?? null).filter((x): x is number => x != null);
  const minimo = costos.length > 1 ? Math.min(...costos) : null;
  // Un ❓/❌ que el asistente ya complementó (nota y/o archivo) sigue abierto hasta que el EM decida, pero NO es lo mismo que uno sin tocar:
  // se cuenta y se muestra aparte («Complementado · espera al EM»). Caso real 26-oct-2026: Consuelo complementó el requisito 9 y la pantalla seguía en «Falta dato».
  const complementada = (o: OpcionDTO, n: number) => (o.tecnico.respaldosCelda?.[n]?.length ?? 0) > 0;
  const cuenta = (o: OpcionDTO) => {
    const fs = o.tecnico.resultado?.filas ?? [];
    const abiertas = fs.filter(f => estadoVisible(f) !== 'CUMPLE');
    return {
      cumple: fs.length - abiertas.length,
      complementadas: abiertas.filter(f => complementada(o, f.n)).length,
      falta: abiertas.filter(f => estadoVisible(f) === 'FALTA_DATO' && !complementada(o, f.n)).length,
      no: abiertas.filter(f => estadoVisible(f) === 'NO_CUMPLE' && !complementada(o, f.n)).length,
    };
  };
  // Gravedad de un requisito = la peor celda entre las opciones (0 = no cumple, 1 = falta un dato, 1.5 = complementado esperando al EM, 2 = cumple).
  const gravedad = (n: number) => Math.min(...columnas.map(o => {
    const e = estadoVisible(fila(o, n));
    if (e === 'CUMPLE' || e == null) return 2;
    if (complementada(o, n)) return 1.5;
    return e === 'NO_CUMPLE' ? 0 : 1;
  }));
  const difieren = (n: number) => new Set(columnas.map(o => estadoVisible(fila(o, n)))).size > 1;
  const q = busqueda.trim().toLowerCase();
  const pendientes = base.filter(f0 => gravedad(f0.n) < 2).sort((a, b) => gravedad(a.n) - gravedad(b.n) || a.n - b.n);
  const cumplidos = base.filter(f0 => gravedad(f0.n) === 2);
  const mostrarCumplidos = verCumplidos || imprimirCuadro || !!q || soloDifieren;
  const filas = [...pendientes, ...(mostrarCumplidos ? cumplidos : [])]
    .filter(f0 => !q || f0.requeridoTexto.toLowerCase().includes(q))
    .filter(f0 => !soloDifieren || difieren(f0.n));
  const nombreCorto = (o: OpcionDTO) => [o.marca, o.modelo].filter(Boolean).join(' ') || o.producto?.nombre || 'Producto sin identificar';
  // Tarjetas de «Cotizado»: solo opciones con precio (el PDF, vista 'todo', las muestra todas).
  const tarjetasTodas = vista === 'cotizado' ? columnas.filter(tienePrecio) : columnas;
  // v2: en «Cotizado» con varias opciones se ve UNA a la vez, elegida en pestañas con el nombre de cada cotización.
  const porPestanas = v2 && vista === 'cotizado' && tarjetasTodas.length > 1;
  const tarjetas = porPestanas ? [tarjetasTodas.find(o => o.id === opSel) ?? tarjetasTodas[0]] : tarjetasTodas;
  // El panel recorre los pendientes en el orden de la lista (si el abierto ya no está pendiente, recorre todo lo visible).
  const recorrido = pendientes.some(f => f.n === detalle) ? pendientes : filas;
  const idx = recorrido.findIndex(f => f.n === detalle);
  const filaDetalle = base.find(f => f.n === detalle) ?? null;

  return (
    <div className="space-y-3">
      {/* ── Una tarjeta por opción: aquí se decide. Tres partes: el producto y su precio · qué falta · respaldo y acciones.
             Con UNA opción la tarjeta usa todo el ancho y las tres partes van lado a lado; con varias, cada tarjeta las apila. ── */}
      {/* En «Cotizado» solo lo que tiene precio; lo que solo trae ficha técnica está en «Ficha y requisitos». */}
      {vista === 'cotizado' && !tarjetas.length && (
        <p className="rounded-xl border border-zinc-200 px-4 py-4 text-[13.5px] text-slate-600">
          Este ítem todavía no tiene cotización. {columnas.length} producto{columnas.length === 1 ? '' : 's'} con ficha técnica: {onIrAFicha
            ? <button data-no-pdf onClick={onIrAFicha} className="font-medium text-teal-700 hover:underline">revísalos en Ficha y requisitos</button>
            : 'revísalos en Ficha y requisitos'}. Sube la cotización del proveedor en «Cotizaciones» o ingresa el precio a mano desde ahí.
        </p>
      )}
      {vista === 'cotizado' && tarjetasTodas.length > 0 && tarjetasTodas.length < columnas.length && (
        <p className="text-[12.5px] text-slate-600">{columnas.length - tarjetasTodas.length} producto{columnas.length - tarjetasTodas.length === 1 ? '' : 's'} solo con ficha técnica (sin precio) {onIrAFicha ? <button data-no-pdf onClick={onIrAFicha} className="font-medium text-teal-700 hover:underline">en Ficha y requisitos</button> : 'en Ficha y requisitos'}.</p>
      )}
      {/* Las columnas salen del ancho real del cuadro, no de la pantalla: con dos menús laterales quedaban aplastadas. */}
      {porPestanas && (
        <div data-no-pdf>
          <TabsV2 aria="Cotizaciones de este ítem" valor={String(tarjetas[0].id)} onCambio={k => setOpSel(Number(k))}
            items={tarjetasTodas.map((o, n) => {
              const pr = o.verificacion?.costoNetoUnitario ?? o.producto?.precio ?? null;
              const repetido = tarjetasTodas.filter(x => (x.proveedorRazonSocial || '') === (o.proveedorRazonSocial || '')).length > 1;
              return { key: String(o.id), label: nombreDeQuienCotiza(o) + (repetido ? ` · ${n + 1}` : ''), sub: pr != null ? fmtCLP(pr) : o.producto?.otraMoneda ? enMoneda(o.producto.otraMoneda.moneda, o.producto.otraMoneda.precio) : 'sin precio',
                punto: o.estado === 'aprobada' ? 'bg-emerald-600' : o.estado === 'en_aprobacion' ? 'bg-teal-600' : 'bg-slate-300' };
            })} />
        </div>
      )}
      {vista !== 'ficha' && tarjetas.length > 0 && <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] items-start gap-3">
        {tarjetas.map(o => {
          const c = o.verificacion?.costoNetoUnitario ?? null, r = o.tecnico.resultado, k = cuenta(o);
          const bloqueos = (o.verificacion?.bloqueos || []).filter(b => !(b.codigo === 'LECTURA' && o.producto?.precioAmbiguo));   // el precio dudoso tiene su propio aviso
          const notas = [...(r?.notas || []).slice(0, 3), ...(r?.alertas.filter(a => a.nivel !== 'info').slice(0, 1).map(a => a.texto) || [])];
          const ancha = tarjetas.length === 1;
          const precioPendiente = c == null && o.producto?.precio != null;
          const sinComparar = !r && (o.tecnico?.requisitosTotal ?? 0) > 0;   // «lista para firmar» solo si ya se comparó contra los requisitos
          const nadaFalta = !sinComparar && !precioPendiente && !bloqueos.length && !notas.length && !(r && (k.falta || k.no || k.complementadas));
          const rotulo = 'text-xs text-slate-600';
          return (
            <div key={o.id} className="@container rounded-xl border border-zinc-200 bg-white shadow-sm">
              <div className={`grid grid-cols-1 ${ancha ? '@3xl:grid-cols-3 @3xl:divide-x' : ''} divide-zinc-100`}>
                {/* 1 · El producto y su precio */}
                <div className="px-4 py-3">
                  <p className="text-[13.5px] font-medium text-slate-900 leading-tight">{nombreCorto(o)}</p>
                  <p className="text-[13px] text-slate-600">{nombreDeQuienCotiza(o)} · {ESTADO_OPCION[o.estado]?.label}</p>
                  {(() => {
                    // Directo al grano (pedido 26-oct-2026): cotización vs costeo, ambos netos unitarios, y si estamos más bajos o no.
                    // Sin costo verificado todavía (precio dudoso, IVA sin definir) se usa lo que dice el documento, marcado «por confirmar».
                    const p = o.producto;
                    const { neto, documento } = precioDeOpcion(o);
                    const costeo = linea.costeadoNeto;
                    const dif = neto != null && costeo ? neto - costeo : null;
                    const pct = dif != null && costeo ? Math.round((dif / costeo) * 1000) / 10 : null;
                    return (
                      <dl className="mt-3 rounded-lg bg-zinc-50 px-3 py-2.5 space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <dt className="text-[13px] text-slate-600">Cotización {neto != null && <span className="text-xs text-slate-500">(neto unit.)</span>}</dt>
                          <dd className="text-right text-[15px] font-semibold tabular-nums text-slate-900">{neto != null ? fmtCLP(neto) : p?.otraMoneda ? enMoneda(p.otraMoneda.moneda, p.otraMoneda.precio) : p?.precio != null ? fmtCLP(p.precio) : '—'}<span className="block text-xs font-normal text-slate-600"><ConIva neto={neto} documento={documento} /></span></dd>
                        </div>
                        <div className="flex items-baseline justify-between gap-3">
                          <dt className="text-[13px] text-slate-600">Costeo <span className="text-xs text-slate-500">(neto unit.)</span></dt>
                          <dd className="text-right text-[15px] font-semibold tabular-nums text-slate-900">{fmtCLP(costeo)}<span className="block text-xs font-normal text-slate-600"><ConIva neto={costeo} documento={null} /></span></dd>
                        </div>
                        <div className="pt-1.5 border-t border-zinc-200">
                          {dif == null
                            ? <p className="text-[13px] text-amber-800">{p?.otraMoneda ? 'No se compara con el costeo: el precio no está en pesos.' : p?.precio != null && neto == null ? 'No se puede comparar: la cotización no dice si el precio lleva IVA.' : 'Sin precio para comparar.'}</p>
                            : <p className={`text-[13.5px] font-semibold tabular-nums ${dif < 0 ? 'text-emerald-700' : dif > 0 ? 'text-red-600' : 'text-slate-700'}`}>
                                {dif < 0 ? `Más barato que el costeo: ${fmtCLP(-dif)} menos (${pct}%)` : dif > 0 ? `Más caro que el costeo: ${fmtCLP(dif)} más (+${pct}%)` : 'Igual al costeo'}
                              </p>}
                          {c == null && dif != null && <p className="text-xs text-amber-800">Precio por confirmar: hasta confirmarlo no entra al costo.</p>}
                          {c != null && c === minimo && <p className="text-xs font-medium text-emerald-700">La más barata del ítem</p>}
                        </div>
                      </dl>
                    );
                  })()}
                  <ConversionMoneda p={o.producto} plano />
                  <ComplementosOpcion o={o} editable={editable(o) && o.estado !== 'definitiva'} ocupado={ocupado === o.id} onAccion={onAccion}
                    unidades={linea.cantidad && linea.cantidad > 0 ? linea.cantidad : 1} costeo={linea.costeadoNeto} />
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                    <div>
                      <dt className={rotulo}>Técnico</dt>
                      <dd className="mt-0.5 text-[13px] text-slate-700">
                        {!r ? (sinRequisitos(o) ? <><span className="font-medium text-slate-700">Sin requisitos técnicos</span><span className="block text-xs text-slate-600">las bases no traen exigencias para este ítem</span></> : <span className="font-medium text-slate-600">{verificando.has(o.id) ? 'Comparando…' : sinCompararTexto(o)}</span>) : (<>
                          <span className="inline-flex items-center gap-1.5 font-medium"><span aria-hidden className={`w-1.5 h-1.5 rounded-full ${k.no ? 'bg-red-600' : k.falta ? 'bg-amber-500' : k.complementadas ? 'bg-teal-600' : 'bg-emerald-600'}`} />{k.no ? `${k.no} no cumple${k.no === 1 ? '' : 'n'}` : k.falta ? `${k.falta} por confirmar` : k.complementadas ? `${k.complementadas} espera${k.complementadas === 1 ? '' : 'n'} al EM` : 'Cumple todo'}</span>
                          {k.complementadas > 0 && (k.no > 0 || k.falta > 0) && <span className="block text-xs text-teal-700">{k.complementadas} complementado{k.complementadas === 1 ? '' : 's'}, espera{k.complementadas === 1 ? '' : 'n'} al EM</span>}
                          <span className="block text-xs text-slate-600 tabular-nums">{k.cumple} de {k.cumple + k.falta + k.no + k.complementadas} cumplen</span>
                        </>)}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* 2 · Qué falta para poder firmarla */}
                <div className={`px-4 py-3 ${ancha ? 'border-t @3xl:border-t-0' : 'border-t'} border-zinc-100`}>
                  <p className={rotulo}>Qué falta</p>
                  {nadaFalta && <p className="mt-1 inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700"><span aria-hidden className="w-1.5 h-1.5 rounded-full bg-emerald-600" />Nada: lista para enviar a aprobar</p>}
                  {precioPendiente && (o.producto!.precioAmbiguo
                    ? <PrecioPorConfirmar o={o} editable={editable(o)} ocupado={ocupado === o.id} onAccion={onAccion} />
                    : <p className="mt-1 text-[12.5px] text-amber-700">Precio del documento · {o.producto!.iva === 'no_declarado' ? 'IVA sin definir, aún no hay costo neto' : 'sin verificar'}
                        {/* 27-oct-2026 (1414396-26-LP26): el equipo veía «Falta confirmar el precio» y no encontraba dónde se resuelve. */}
                        {editable(o) && <span className="block text-slate-600">→ {o.producto!.iva === 'no_declarado' ? 'Indica si es neto o con IVA' : 'Corrígelo'} en «Corregir precio o IVA…», abajo en la columna Respaldo.</span>}</p>)}
                  {c != null && o.producto?.ivaSupuesto && <p className="mt-1 text-xs text-slate-500">IVA asumido (página web): ya descontado</p>}
                  {bloqueos.slice(0, 2).map((b, i) => <p key={i} className="mt-1.5 text-[12.5px] text-red-600 leading-snug">{b.mensaje}<span className="block text-red-500/80">→ {b.salida}</span></p>)}
                  {bloqueos.length > 2 && <p className="text-xs text-slate-500">+{bloqueos.length - 2} más en el detalle avanzado</p>}
                  {r && (k.falta > 0 || k.no > 0) && (() => {
                    // 12-nov-2026 (2981-334-LE26): lo que falta se respalda AQUÍ, sin ir a otra pestaña. Aprobar sigue exigiendo que todo cumpla.
                    const pend = (r.filas || []).filter((f: any) => !f.cerrada && estadoVisible(f) !== 'CUMPLE');
                    return (
                      <div className="mt-1.5 space-y-2">
                        <p className="text-[12.5px] text-slate-600">{k.no > 0 ? `${k.no} requisito${k.no === 1 ? '' : 's'} no cumple${k.no === 1 ? '' : 'n'}` : `${k.falta} requisito${k.falta === 1 ? '' : 's'} por confirmar`}{pend.length ? ': confírmalo o súbele el respaldo aquí mismo.' : '.'}</p>
                        {pend.slice(0, 5).map((f: any) => (
                          <div key={f.n} className="rounded-lg border border-amber-200 bg-amber-50/40 px-2.5 py-2 text-[12.5px]">
                            <p className="text-slate-800 leading-snug line-clamp-2" title={f.requeridoTexto}><span className="tabular-nums text-slate-500 mr-1">{f.n}.</span>{f.requeridoTexto}</p>
                            <div className="mt-1">
                              <CeldaTecnica f={f} editable={editable(o)} puedeEM={puedeAprobar} onConfirmar={(cf, motivo, valor) => onAccion(o.id, 'confirmar_celda', { n: f.n, confirmada: cf, motivo: motivo || '', valor: valor || '' }, cf ? 'Requisito dado por cumplido' : 'Cambio deshecho')}
                                respaldos={o.tecnico.respaldosCelda?.[f.n] ?? []} onRespaldar={fs => { void onRespaldarCelda(o.id, f.n, fs); }}
                                onQuitarRespaldo={rr => onAccion(o.id, 'respaldar_celda', { n: f.n, url: rr.url, nombre: rr.nombre, quitar: true }, 'Complemento quitado')}
                                onComplementar={fs => onSubirFicha(o.id, fs)} subiendo={subiendoFicha.has(`o${o.id}`)} />
                            </div>
                          </div>
                        ))}
                        {pend.length > 5 && onIrAFicha && <button data-no-pdf onClick={onIrAFicha} className="text-[12.5px] font-medium text-teal-700 hover:underline">Ver los {pend.length} en Ficha y requisitos</button>}
                      </div>
                    );
                  })()}
                  {r && k.complementadas > 0 && <p className="mt-1.5 text-[12.5px] text-teal-800">{k.complementadas} requisito{k.complementadas === 1 ? '' : 's'} ya complementado{k.complementadas === 1 ? '' : 's'}: {puedeAprobar ? 'revísalo y acéptalo con «Lo confirmo» (o «Sí cumple…»).' : 'lo revisa el EM.'}</p>}
                  {notas.length > 0 && <ul className="mt-2 space-y-0.5">{notas.map((t, i) => <li key={i} className="text-[12.5px] leading-snug text-slate-600">• {t}</li>)}</ul>}
                  {o.tecnico.legado && <p className="mt-1 text-xs italic text-slate-500">Comparación anterior, hecha antes del comparador nuevo. Se conserva como estaba.</p>}
                </div>

                {/* 3 · Respaldo y acciones */}
                <div className={`px-4 py-3 flex flex-col ${ancha ? 'border-t @3xl:border-t-0' : 'border-t'} border-zinc-100`}>
                  <p className={rotulo}>Respaldo</p>
                  <FuenteTecnica o={o} />
                  {/* De dónde sale el precio: solo si agrega algo (un link con su captura, o varios documentos); con una sola cotización ya está arriba. */}
                  {(o.respaldos.filter(x => x.vigente).length > 1 || o.respaldos.some(x => x.vigente && x.url)) && <FuenteCosto o={o} negocioId={negocioId} />}
                  <div data-no-pdf className="mt-auto pt-3">
                    <Acciones o={o} exigeViaCompleta={linea.exigeViaCompleta} ocupado={ocupado === o.id} puedeAprobar={puedeAprobar} onAccion={onAccion} onModal={onModal} enCurso={accionEnCurso} />
                    <div className="flex flex-wrap items-center gap-x-4">
                      <DescuentoGlobal o={o} editable={editable(o)} ocupado={ocupado === o.id} onAccion={onAccion} />
                      <CorregirCosto o={o} editable={editable(o)} ocupado={ocupado === o.id} onAccion={onAccion} />
                      <CorregirProducto o={o} editable={editable(o)} ocupado={ocupado === o.id} onAccion={onAccion} />
                      {editable(o) && <BotonSubirFicha ocupado={subiendoFicha.has(`o${o.id}`)} discreto etiqueta={o.respaldos.some(x => x.tipo === 'ficha_tecnica') ? 'Agregar otra ficha técnica' : 'Agregar ficha técnica'} onArchivos={f => onSubirFicha(o.id, f)} />}
                      {editable(o) && <PegarTextoFicha ocupado={subiendoFicha.has(`o${o.id}`)} nombreBase={nombreCorto(o)} onArchivo={(f, origen) => onSubirFicha(o.id, [f], origen)} />}
                      {!motivoFichaNoLista(o) && <FotoParaFicha o={o} subiendo={subiendoFicha.has(`foto${o.id}`)} onSubir={f => onFotoFicha(o.id, f)} onQuitar={() => onAccion(o.id, 'poner_foto_ficha', { url: null }, 'Foto quitada de la ficha')} />}
                    </div>
                    {editable(o) && !o.respaldos.some(x => x.tipo === 'ficha_tecnica' && x.vigente) && o.respaldos.some(x => x.tipo === 'link_web' && x.vigente) && (
                      <p className="mt-1.5 text-xs text-slate-600">¿La página no trae la ficha? Adjúntala como foto, PDF, Word o Excel, o pega su texto: se compara igual con las bases.</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>}

      {deAUna && (
        <div data-no-pdf className="space-y-2">
          {!verTodas && <TabsV2 aria="Cotizaciones de este ítem" valor={String(actual.id)} onCambio={k => { setDetalle(null); setOpSel(Number(k)); }}
            items={vivas.map((o, n) => {
              const k = cuenta(o), repetido = vivas.filter(x => (x.proveedorRazonSocial || '') === (o.proveedorRazonSocial || '')).length > 1;
              const [sub, punto] = !o.tecnico.resultado ? [sinCompararTexto(o), 'bg-slate-300'] : k.no ? [`${k.no} no cumple${k.no === 1 ? '' : 'n'}`, 'bg-red-600'] : k.falta + k.complementadas ? [`Faltan ${k.falta + k.complementadas}`, 'bg-amber-500'] : o.plazoExcedido ? ['Pasa el plazo máximo', 'bg-red-600'] : ['Cumple todo', 'bg-emerald-600'];
              return { key: String(o.id), label: nombreDeQuienCotiza(o) + (repetido ? ` · ${n + 1}` : ''), sub, punto };
            })} />}
          <button type="button" onClick={() => { setDetalle(null); setVerTodas(x => !x); }} className="text-[13px] font-medium text-teal-700 hover:underline dark:text-teal-300">{verTodas ? 'Ver una por una' : `Ver las ${vivas.length} lado a lado`}</button>
        </div>
      )}
      {vista === 'ficha' && <FichasDeLaLinea negocioId={negocioId} columnas={columnas} ocupado={ocupado} verificando={verificando} onVerificar={id => onVerificarSolo?.(id)} subiendoFicha={subiendoFicha} onSubirFicha={onSubirFicha} onAccion={onAccion} onModal={onModal} />}

      {/* ── Requisitos: primero lo que falta resolver. Solo lectura: clic en una fila abre su panel ── */}
      {vista !== 'cotizado' && (base.length === 0 ? (
        <p className="rounded-xl border border-zinc-200 px-4 py-4 text-center text-[13.5px] text-slate-600">
          {columnas.length && columnas.every(sinRequisitos) ? <>Las bases no traen <b>requisitos técnicos</b> para este ítem: no hay nada que comparar, compite solo por precio. Si sabes que hay exigencias (por ejemplo en un anexo técnico), revisa la viabilidad del ítem.</> : columnas.some(porComparar) ? <>Este ítem todavía no se compara. Pulsa <b>«Comparar el ítem»</b> (arriba): la IA revisa cada producto contra los requisitos de las bases.</> : 'Las opciones de este ítem van por vía liviana: no pasan por el comparador técnico.'}
        </p>
      ) : (
        // overflow-clip (no hidden): así el encabezado puede quedar fijo al bajar por la página.
        <div className="rounded-xl border border-zinc-200 overflow-clip">
          <table className="w-full text-[13px] border-collapse table-fixed">
            <thead className="sticky top-0 z-10 bg-zinc-50 shadow-[0_1px_0_0_rgb(228_228_231)]">
              <tr><th colSpan={columnas.length + 1} className="px-4 py-2.5 text-left font-normal">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-slate-600">
                  <span><span className="font-medium text-slate-800">Requisitos de las bases</span> · {base.length}</span>
                  {(() => {
                    const esperan = pendientes.filter(f => gravedad(f.n) === 1.5).length, porResolver = pendientes.length - esperan;
                    return <>
                      <span className={porResolver ? 'font-medium text-amber-700' : 'font-medium text-emerald-700'}>{porResolver ? `${porResolver} por resolver` : 'Nada por resolver'}</span>
                      {esperan > 0 && <span className="font-medium text-teal-700">{esperan} complementado{esperan === 1 ? '' : 's'} · espera{esperan === 1 ? '' : 'n'} al EM</span>}
                    </>;
                  })()}
                  {cumplidos.length > 0 && !imprimirCuadro && !q && !soloDifieren ? (
                    <button data-no-pdf onClick={() => setVerCumplidos(v => !v)} aria-expanded={verCumplidos}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-white px-2 py-0.5 font-medium text-emerald-700 hover:bg-emerald-50">
                      {verCumplidos ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      {cumplidos.length} cumple{cumplidos.length === 1 ? '' : 'n'} · {verCumplidos ? 'ocultar' : 'ver'}
                    </button>
                  ) : <span>{cumplidos.length} cumple{cumplidos.length === 1 ? '' : 'n'}</span>}
                  {columnas.length > 1 && (
                    <label data-no-pdf className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600">
                      <input type="checkbox" checked={soloDifieren} onChange={e => setSoloDifieren(e.target.checked)} className="accent-teal-700" /> Solo donde las opciones difieren
                    </label>
                  )}
                  {base.length > 15 && (
                    <input data-no-pdf value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar requisito (pantalla, garantía…)"
                      className="ml-auto w-56 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[13px] text-slate-700 outline-none focus:border-teal-500" />
                  )}
                </div>
              </th></tr>
              <tr className="text-left border-t border-zinc-200">
                <th className={`px-4 py-1.5 font-medium text-slate-600 text-xs ${columnas.length === 1 ? "w-[60%]" : columnas.length === 2 ? "w-[46%]" : "w-[34%]"}`}>Requisito <span className="font-normal text-slate-500">· clic para ver el detalle y resolverlo</span></th>
                {columnas.map(o => <th key={o.id} className="px-3 py-1.5 font-medium text-slate-700 text-xs border-l border-zinc-200 truncate" title={nombreCorto(o)}>{v2
                  ? <><span className="block truncate text-[13px] font-semibold text-slate-900">{o.proveedorRazonSocial || nombreCorto(o)}</span><span className="block truncate font-normal tabular-nums text-slate-600">{(o.verificacion?.costoNetoUnitario ?? o.producto?.precio) != null ? fmtCLP((o.verificacion?.costoNetoUnitario ?? o.producto?.precio)!) : 'sin precio'}</span><MarcaElegida o={o} /></>
                  : nombreCorto(o)}</th>)}
              </tr>
            </thead>
            <tbody className="align-top">
              {filas.map((f0, i) => (<Fragment key={f0.n}>
                {v2 && columnas.length === 1 && (i === 0 || gravedad(filas[i - 1].n) !== gravedad(f0.n)) && (
                  <tr><th colSpan={2} scope="rowgroup" className="border-t border-zinc-200 bg-white px-4 pb-1 pt-3 text-left text-[13px] font-semibold text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-50">
                    {gravedad(f0.n) === 0 ? 'No cumple' : gravedad(f0.n) === 1 ? 'Falta que el proveedor lo confirme' : gravedad(f0.n) === 1.5 ? 'Complementado, espera al EM' : 'Cumple'}
                    <span className="ml-1.5 text-xs tabular-nums text-slate-600 dark:text-slate-400">{filas.filter(x => gravedad(x.n) === gravedad(f0.n)).length}</span></th></tr>
                )}
                <tr onClick={() => setDetalle(f0.n)} aria-selected={detalle === f0.n}
                  className={`border-t border-zinc-100 cursor-pointer ${detalle === f0.n ? 'bg-teal-50/60' : 'hover:bg-zinc-50'}`}>
                  <td className="px-4 py-2 text-slate-700 leading-snug">
                    <span className="line-clamp-2" title={f0.requeridoTexto}><span className="tabular-nums text-slate-500 mr-1">{f0.n}.</span>{f0.requeridoTexto}</span>
                  </td>
                  {columnas.map(o => <td key={o.id} className="px-3 py-2 border-l border-zinc-100"><CeldaCompacta f={fila(o, f0.n)} respaldos={o.tecnico.respaldosCelda?.[f0.n] ?? []} /></td>)}
                </tr>
              </Fragment>))}
              {filas.length === 0 && <tr><td colSpan={columnas.length + 1} className="px-4 py-4 text-center text-[13px] text-slate-600">{q ? `Ningún requisito contiene «${busqueda}».` : 'No hay requisitos en los que las opciones difieran.'}</td></tr>}
            </tbody>
          </table>
          <p className="border-t border-zinc-100 px-4 py-1.5 text-xs text-slate-500">✅ cumple · 🟩 supera lo exigido · ❌ no cumple · ❓ falta dato · 📎 tiene complemento</p>
        </div>
      ))}

      {filaDetalle && !imprimirCuadro && vista !== 'cotizado' && (
        <PanelRequisito f0={filaDetalle} posicion={idx >= 0 ? `${idx + 1} de ${recorrido.length}${recorrido === pendientes ? ' por resolver' : ''}` : ''}
          onAnterior={idx > 0 ? () => setDetalle(recorrido[idx - 1].n) : undefined}
          onSiguiente={idx >= 0 && idx < recorrido.length - 1 ? () => setDetalle(recorrido[idx + 1].n) : undefined}
          onCerrar={() => setDetalle(null)}>
          {columnas.map(o => {
            const f = fila(o, filaDetalle.n);
            const n = filaDetalle.n;
            const respaldos = o.tecnico.respaldosCelda?.[n] ?? [];
            const pendiente = !!f && estadoVisible(f) !== 'CUMPLE';
            const parte = f?.partes?.[0];
            return (
              <section key={o.id} className="border-t border-zinc-100 pt-3">
                <p className="text-[13px] font-medium text-slate-800">{nombreCorto(o)} <span className="font-normal text-slate-600">· {o.proveedorRazonSocial || 'proveedor sin identificar'}</span></p>
                {!f ? <p className="mt-1 text-[13px] text-slate-500">Esta opción todavía no se compara.</p> : (<>
                  <div className="mt-1.5 text-[13px]">
                    <CeldaTecnica f={f} editable={editable(o)} puedeEM={puedeAprobar} onConfirmar={(c, motivo, valor) => onAccion(o.id, 'confirmar_celda', { n, confirmada: c, motivo: motivo || '', valor: valor || '' }, c ? 'Requisito dado por cumplido' : 'Cambio deshecho')}
                      onComplementar={fs => onSubirFicha(o.id, fs)} subiendo={subiendoFicha.has(`o${o.id}`)} />
                  </div>
                  <dl className="mt-2 space-y-1.5 text-[13px]">
                    {parte?.ofertadoValor && <div><dt className="text-xs text-slate-600">Lo que ofrece</dt><dd className="text-slate-800">{parte.ofertadoValor}</dd></div>}
                    {parte?.citaOriginal && <div><dt className="text-xs text-slate-600">Lo que dice el documento</dt><dd className="italic text-slate-700">«{parte.citaOriginal}»</dd></div>}
                    {!!parte?.guardarrailes?.length && <div><dt className="text-xs text-slate-600">Ojo</dt><dd className="text-amber-700">{parte.guardarrailes.join(' · ')}</dd></div>}
                    {pendiente && f.rutaCierre && !respaldos.length && <div><dt className="text-xs text-slate-600">Cómo se cierra</dt><dd className="text-slate-700">{f.rutaCierre}</dd></div>}
                  </dl>
                  {respaldos.length > 0 && (
                    <div className={`mt-3 rounded-lg px-3 py-2.5 ${pendiente ? 'border border-teal-200 bg-teal-50/60' : 'border border-zinc-200'}`}>
                      {pendiente && (() => {
                        const ultimo = respaldos[respaldos.length - 1];
                        const cuando = ultimo.at ? new Date(ultimo.at.replace(' ', 'T')).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : '';
                        return <p className="text-[13px] font-medium text-teal-800">📎 Complementado por {ultimo.por || 'el asistente'}{cuando ? ` · ${cuando}` : ''}
                          <span className="block text-xs font-normal text-slate-600">{puedeAprobar ? 'Revisa el complemento y, si corresponde, acéptalo con «Lo confirmo» (o «Sí cumple…») más arriba.' : 'Queda esperando al EM: él lo revisa y lo acepta.'}</span></p>;
                      })()}
                      {!pendiente && <p className="text-xs text-slate-600">Complementos</p>}
                      <RespaldosCelda respaldos={respaldos} editable={editable(o)} subiendo={false} sinSubir onSubir={() => {}} onQuitar={r => onAccion(o.id, 'respaldar_celda', { n, url: r.url, nombre: r.nombre, quitar: true }, 'Complemento quitado')} />
                    </div>
                  )}
                  {pendiente && editable(o) && (respaldos.length > 0
                    ? <details className="mt-2"><summary className="cursor-pointer text-[13px] font-medium text-teal-700 hover:underline">＋ Agregar otro complemento</summary>
                        <ComplementoRequisito ocupado={subiendoFicha.has(`r${o.id}-${n}`)} onEnviar={(archivos, nota) => onRespaldarCelda(o.id, n, archivos, nota)} /></details>
                    : <ComplementoRequisito ocupado={subiendoFicha.has(`r${o.id}-${n}`)} onEnviar={(archivos, nota) => onRespaldarCelda(o.id, n, archivos, nota)} />)}
                </>)}
              </section>
            );
          })}
        </PanelRequisito>
      )}

      {descartadas.length > 0 && vista !== 'ficha' && (
        <details data-no-pdf>
          <summary className="cursor-pointer text-[12.5px] text-slate-500 hover:text-zinc-700">{descartadas.length} opci{descartadas.length === 1 ? 'ón' : 'ones'} descartada{descartadas.length === 1 ? '' : 's'}</summary>
          <ul className="mt-1 space-y-1">
            {descartadas.map(o => (
              <li key={o.id} className="flex items-center gap-2 text-[12.5px] text-slate-600">
                <span>{o_nombre(o)}{o.motivoDescarte ? ` — ${o.motivoDescarte}` : ''}</span>
                <button onClick={() => onAccion(o.id, 'restaurar', {}, 'Opción restaurada')} className="px-2 py-0.5 rounded-md border border-zinc-200 text-zinc-600 font-semibold hover:bg-zinc-50">Restaurar</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** El archivo de una ficha en la pestaña Fichas: su nombre abre el documento; debajo, quién lo subió y la captura de origen si se copió de una página. */
function ArchivoFicha({ nombre, url, por, at, origen }: { nombre: string; url: string | null; por?: string | null; at?: string | null; origen?: string | null }) {
  return (
    <div className="flex min-w-0 flex-1 basis-52 items-start gap-2">
      <FileText size={16} className="mt-0.5 shrink-0 text-slate-400" />
      <div className="min-w-0">
        {url ? <a href={url} target="_blank" rel="noopener noreferrer" title={`Abrir ${nombre}`} className="block truncate text-[13px] font-medium text-teal-700 hover:underline">{nombre}</a>
          : <p className="truncate text-[13px] font-medium text-slate-900" title={nombre}>{nombre}</p>}
        <p className="text-xs text-slate-600">{por ? `Subida por ${por}` : 'Ficha técnica'}{at ? ` · ${at.slice(0, 10).split('-').reverse().join('-')}` : ''}</p>
        {origen && <a href={origen} target="_blank" rel="noopener noreferrer" className="text-xs text-teal-700 hover:underline">Ver la captura de origen</a>}
      </div>
    </div>
  );
}

/** Qué pasó con una ficha subida: se está comparando, ya se comparó con las bases (y cuánto cumple), o se leyó pero falta compararla.
 *  28-oct-2026 (3712-74-LP26 L1.1): la ficha se leía y comparaba sola, pero la pantalla no lo decía y el equipo no sabía si había pasado. */
function EstadoFicha({ o, r, comparando, onComparar }: { o: OpcionDTO; r: OpcionDTO['respaldos'][number]; comparando: boolean; onComparar: () => void }) {
  const punto = (color: string, texto: React.ReactNode) => <span className="inline-flex items-baseline gap-1.5 text-[13px] text-slate-700"><span aria-hidden className={`w-1.5 h-1.5 rounded-full shrink-0 -translate-y-px ${color}`} /><span>{texto}</span></span>;
  if (comparando) return punto('bg-teal-600', <><Loader2 size={12} className="animate-spin text-teal-700" /> Comparando con las bases… (1-3 min)</>);
  if (r.extraccionId == null) return punto('bg-slate-400', 'Leyendo la ficha…');
  // cargadoAt llega en ISO UTC («…T14:23:21.000Z») y corridoAt en hora de Chile («2026-10-28 11:25:28»): se comparan como fechas, no como texto.
  const ms = (s: string) => Date.parse(s.includes('T') ? s : s.replace(' ', 'T'));
  const comparadaDespues = !!o.tecnico.corridoAt && !!r.cargadoAt && ms(o.tecnico.corridoAt) >= ms(r.cargadoAt) && !!o.tecnico.resultado;
  if (comparadaDespues) {
    // Veredicto en una palabra: Cumple / No cumple / Revisar, con cuántos requisitos fallan o faltan.
    const fs = o.tecnico.resultado!.filas, cumple = fs.filter(f => estadoVisible(f) === 'CUMPLE').length;
    const noCumple = fs.filter(f => estadoVisible(f) === 'NO_CUMPLE').length, falta = fs.length - cumple - noCumple;
    const [pal, caja, detalle] = noCumple > 0 ? ['No cumple', 'bg-red-50 text-red-800 border-red-200', `${noCumple} requisito${noCumple === 1 ? '' : 's'} no se cumple${noCumple === 1 ? '' : 'n'}`]
      : falta > 0 ? ['Revisar', 'bg-amber-50 text-amber-800 border-amber-200', `falta${falta === 1 ? '' : 'n'} ${falta} dato${falta === 1 ? '' : 's'} en la ficha`]
      : ['Cumple', 'bg-emerald-50 text-emerald-800 border-emerald-200', `${cumple} de ${fs.length} requisitos`];
    return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[13px] font-semibold ${caja}`}>{pal}</span>
      <span className="text-[13px] text-slate-600 tabular-nums">{detalle}</span></span>;
  }
  if (o.tecnico.requisitosTotal === 0) return punto('bg-slate-400', 'Este ítem no pide requisitos técnicos');
  if (o.via !== 'completa') return punto('bg-slate-400', 'Este ítem se revisa a mano: la ficha queda como respaldo');   // la vía liviana no pasa por el comparador
  return <span className="inline-flex flex-wrap items-center gap-x-2">{punto('bg-amber-500', 'Falta ver si cumple')}
    <button data-no-pdf onClick={onComparar} className="text-[13px] font-medium text-teal-700 hover:underline">Ver si cumple</button></span>;
}

/** ¿La opción ya tiene precio (cotización, link con precio o precio a mano)? Las que solo traen una ficha técnica no son
 *  «cotizado»: se ven en «Ficha y requisitos» hasta que llegue el precio (pedido del dueño, 04-nov-2026, 1057922-28-LP26:
 *  las dos fichas de la camilla salían como tarjetas de cotización vacías y se mezclaba la información). */
export function tienePrecio(o: OpcionDTO): boolean {
  return o.producto?.precio != null || o.verificacion?.costoNetoUnitario != null || o.correccionCosto?.precio != null
    || o.respaldos.some(r => r.vigente && r.tipo !== 'ficha_tecnica');
}

/** Precio de una opción para ponerlo al lado del costeo (neto, por unidad). `porConfirmar`: sale del documento y nadie lo ha verificado.
 *  Si la cotización no dice si lleva IVA no hay neto: queda en `documento` lo que está escrito, sin compararlo. */
function precioDeOpcion(o: OpcionDTO): { neto: number | null; documento: number | null; porConfirmar: boolean } {
  const c = o.verificacion?.costoNetoUnitario ?? null, p = o.producto;
  if (c != null) return { neto: c, documento: null, porConfirmar: false };
  if (p?.precio == null) return { neto: null, documento: null, porConfirmar: false };
  const { neto } = netoYConIva(p.precio, p.iva);
  return { neto, documento: neto == null ? p.precio : null, porConfirmar: true };
}

/** El precio de una cotización, siempre neto y con IVA (dueño, 24-dic-2026: «siempre nos interesa saber el neto»). null si no dice si lleva IVA. */
const netoYConIva = (precio: number, iva: string) => ({
  neto: iva === 'incluido' ? Math.round(precio / 1.19) : iva === 'neto' ? precio : null,
  conIva: iva === 'incluido' ? precio : iva === 'neto' ? Math.round(precio * 1.19) : null,
});

/** «$8.850 con IVA» para acompañar a un neto, o qué falta saber si la cotización no lo dice. */
function ConIva({ neto, documento }: { neto: number | null; documento: number | null }) {
  if (neto != null) return <>{fmtCLP(Math.round(neto * 1.19))} con IVA</>;
  return documento != null ? <span className="text-amber-700">no dice si lleva IVA{' '}<span className="whitespace-nowrap">(si lo lleva, neto {fmtCLP(Math.round(documento / 1.19))})</span></span> : null;
}

/** Marca de la opción elegida (definitiva / en aprobación / aprobada); null si aún no se eligió. */
function MarcaElegida({ o }: { o: OpcionDTO }) {
  const texto = o.estado === 'aprobada' ? '✓ Aprobada' : o.estado === 'en_aprobacion' ? 'En aprobación' : o.estado === 'definitiva' ? '✓ Elegida' : null;
  if (!texto) return null;
  return <span className={`mt-0.5 inline-flex items-center gap-1.5 text-xs font-semibold ${o.estado === 'aprobada' ? 'text-emerald-700' : 'text-teal-700'}`}><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${o.estado === 'aprobada' ? 'bg-emerald-600' : 'bg-teal-600'}`} />{texto}</span>;
}

/** Pestaña «Ficha y requisitos»: de dónde sale lo técnico de cada opción (su ficha o la página del link), con abrir y agregar ficha. */
function FichasDeLaLinea({ negocioId, columnas, ocupado, verificando, onVerificar, subiendoFicha, onSubirFicha, onAccion, onModal }: {
  negocioId: number; columnas: OpcionDTO[]; ocupado: number | null; verificando: Set<number>; onVerificar: (opcionId: number) => void; subiendoFicha: Set<string>;
  onSubirFicha: (opcionId: number, archivos: File[], origen?: File) => void;
  onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void;
  onModal: (tipo: 'descartar' | 'rechazar' | 'retirar', opcionId: number) => void;
}) {
  return (
    <div className="rounded-xl border border-zinc-200 divide-y divide-zinc-100 dark:divide-slate-800">
      {columnas.map(o => {
        const fichas = o.respaldos.filter(r => r.tipo === 'ficha_tecnica' && r.vigente);
        const links = o.respaldos.filter(r => r.tipo === 'link_web' && r.vigente && r.url);
        const editable = !['descartada', 'en_aprobacion', 'aprobada'].includes(o.estado);
        const nombre = [o.marca, o.modelo].filter(Boolean).join(' ') || o.producto?.nombre || 'Producto sin identificar';
        return (
          <div key={o.id} className="px-4 py-3 flex flex-wrap items-start gap-x-6 gap-y-2">
            <div className="min-w-[180px] flex-1">
              <p className="text-[13.5px] font-medium text-slate-900 leading-tight">{nombre}</p>
              <p className="text-[13px] text-slate-600">{nombreDeQuienCotiza(o)}</p>
              <MarcaElegida o={o} />
            </div>
            {o.respaldos.some(r => r.vigente && r.documentoUrl && r.tipo !== 'ficha_tecnica') && <div className="min-w-0 flex-1 basis-[180px]">
              <p className="text-[11px] text-slate-500">Cotización</p>
              {o.respaldos.filter(r => r.vigente && r.documentoUrl && r.tipo !== 'ficha_tecnica').map(r => <a key={r.id} href={r.documentoUrl!} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-1 text-[13px] text-teal-700 hover:underline dark:text-teal-300"><ExternalLink size={11} className="shrink-0" /><span className="truncate">{r.documentoNombre || 'Cotización'}</span></a>)}
              {precioDeOpcion(o).neto != null && <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-slate-50">{fmtCLP(precioDeOpcion(o).neto)} neto</p>}
            </div>}
            <div className="min-w-[200px] flex-1">
              <p className="text-[11px] text-slate-500">Ficha técnica</p>
              {fichas.length === 0 && links.length === 0 && <p className="text-[13px] text-amber-700">Sin ficha: súbela para comparar con las bases</p>}
              {fichas.map(f => <div key={f.id} className="mb-1">
                <a href={f.documentoUrl || '#'} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[13px] text-teal-700 hover:underline truncate"><ExternalLink size={11} className="shrink-0" /> {f.documentoNombre || 'Ficha'}</a>
                <EstadoFicha o={o} r={f} comparando={verificando.has(o.id)} onComparar={() => onVerificar(o.id)} />
              </div>)}
              {fichas.length === 0 && links.map(r => <a key={r.id} href={r.url!} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[13px] text-teal-700 hover:underline truncate"><ExternalLink size={11} className="shrink-0" /> Página del link</a>)}
              {fichas.length === 0 && links.length > 0 && <p className="text-xs text-slate-500">Sin ficha aparte: lo técnico sale de la página</p>}
            </div>
            {!tienePrecio(o) && (
              // Solo ficha: todavía no es una cotización. Cuando llega el precio pasa a «Cotizado», donde se firma y aprueba.
              <div className="basis-full -mt-1">
                <p className="text-[12.5px] text-amber-800">Sin cotización todavía: sube la cotización del proveedor en «Cotizaciones» o ingresa el precio. Con precio ya se puede elegir y aprobar.</p>
                {editable && <div data-no-pdf className="flex flex-wrap items-center gap-x-4">
                  <CorregirCosto o={o} editable={editable} ocupado={ocupado === o.id} onAccion={onAccion} />
                  <button onClick={() => onModal('descartar', o.id)} className="mt-1.5 text-xs font-semibold text-slate-600 hover:text-red-600">Descartar</button>
                </div>}
              </div>
            )}
            {editable && (
              <div data-no-pdf className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <BotonSubirFicha ocupado={subiendoFicha.has(`o${o.id}`)} discreto etiqueta={fichas.length ? 'Agregar otra ficha' : 'Subir ficha técnica'} onArchivos={f => onSubirFicha(o.id, f)} />
                <PegarTextoFicha ocupado={subiendoFicha.has(`o${o.id}`)} nombreBase={nombre} onArchivo={(f, origen) => onSubirFicha(o.id, [f], origen)} />
                {links.length > 0 && <BuscarFichaLink negocioId={negocioId} opcionId={o.id} ocupado={ocupado === o.id} onTraer={(url, n) => onAccion(o.id, 'traer_ficha_link', { url }, `Ficha «${n}» agregada. Ahora pulsa «Comparar el ítem».`)} />}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Estado de una celda tal como se ve: confirmada a mano = cumple; «supera lo exigido» cuenta como cumple. */
function estadoVisible(f: any): 'NO_CUMPLE' | 'FALTA_DATO' | 'CUMPLE' | null {
  if (!f) return null;
  if (f.confirmada) return 'CUMPLE';
  const e = f.estadoCelda ?? (f.veredicto === 'NO_CUMPLE' ? 'NO_CUMPLE' : f.veredicto === 'SIN_VEREDICTO' ? 'FALTA_DATO' : 'CUMPLE');
  return e === 'NO_CUMPLE' || e === 'FALTA_DATO' ? e : 'CUMPLE';
}

/** Celda de la tabla, solo para leer: el estado y el dato ofertado. Las acciones viven en el panel del requisito. */
function CeldaCompacta({ f, respaldos: lista }: { f: any; respaldos: { url: string; nombre: string; nota?: string; por: string; at: string }[] }) {
  if (!f) return <span className="text-zinc-300">—</span>;
  const e = estadoVisible(f);
  const respaldos = lista.length;
  // Qué complementó el asistente, a la vista en la tabla (nota o nombre del archivo), sin abrir el panel del requisito.
  const queComplemento = respaldos > 0 ? (
    <span className="mt-0.5 block space-y-0.5 text-xs font-normal text-slate-600">
      {lista.slice(0, 2).map(r => {
        const esNota = r.url.startsWith('nota:');
        const texto = [!esNota && r.nombre, r.nota && `«${r.nota}»`].filter(Boolean).join(' · ') || (esNota ? 'Nota' : 'Archivo');
        return <span key={r.url} className="block line-clamp-2" title={`${texto} — ${r.por}`}>{esNota ? '💬' : '📎'} {texto}</span>;
      })}
      {respaldos > 2 && <span className="block text-slate-500">+{respaldos - 2} más</span>}
    </span>
  ) : null;
  // ❓/❌ con complemento del asistente: ya no es «falta dato», está en manos del EM.
  if (e !== 'CUMPLE' && respaldos > 0) return (
    <span className="text-[13px] font-medium text-teal-700">📎 Complementado <span className="font-normal text-slate-600">· espera al EM</span>
      {e === 'NO_CUMPLE' && <span className="block text-xs font-normal text-red-600">la IA lo marcó como «no cumple»</span>}{queComplemento}</span>
  );
  const dato = f.valorCorto && !f.confirmada ? f.valorCorto : '';
  const clip = respaldos > 0 ? <span title={`${respaldos} complemento${respaldos === 1 ? '' : 's'}`} className="ml-1.5 text-xs text-slate-600">📎{respaldos}</span> : null;
  if (f.confirmada) return <span className="text-[13px] text-emerald-700">✅ <span className="text-slate-600">confirmado por {f.confirmada.por || 'el asistente'}</span>{clip}
    {f.confirmada.valor && <span className="block text-xs text-slate-700"><b className="font-semibold">Ofertamos:</b> {f.confirmada.valor}</span>}{queComplemento}</span>;
  if (e === 'NO_CUMPLE') return <span className="text-[13px] font-medium text-red-600">❌ No cumple{dato && <span className="font-normal"> ({dato})</span>}{clip}</span>;
  if (e === 'FALTA_DATO') return <span className="text-[13px] font-medium text-amber-700">❓ Falta dato{f.rojo && <span className="font-normal text-slate-600"> · lo aprueba el EM</span>}{clip}</span>;
  return <span className="text-[13px] text-slate-600">{f.sobrecumple || f.estadoCelda === 'SOBRECUMPLE' ? '🟩' : '✅'}{dato && <> ({dato})</>}{f.revisar && <span title="Número sin unidad que no calza con lo exigido: revisa el dato." className="ml-1 text-amber-600">⚠</span>}{clip}{queComplemento}</span>;
}

/** Panel lateral de UN requisito: texto completo de la base, la cita del documento por opción y las acciones. No tapa la tabla (sin fondo oscuro), se recorre con Anterior/Siguiente. */
function PanelRequisito({ f0, posicion, onAnterior, onSiguiente, onCerrar, children }: {
  f0: { n: number; requeridoTexto: string; fuenteBases?: string; criticidad?: string; rojo?: boolean }; posicion: string;
  onAnterior?: () => void; onSiguiente?: () => void; onCerrar: () => void; children: React.ReactNode;
}) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onCerrar]);
  const btn = 'px-2.5 py-1 rounded-md border border-zinc-200 text-[13px] font-medium text-slate-700 hover:bg-zinc-50 disabled:opacity-40';
  return (
    <aside data-no-pdf role="dialog" aria-label={`Requisito ${f0.n}`}
      className="fixed inset-y-0 right-0 z-50 w-full sm:w-[460px] bg-white border-l border-zinc-200 shadow-flotante flex flex-col">
      <div className="px-5 py-3 border-b border-zinc-200 flex items-center gap-2">
        <p className="text-[13px] text-slate-600">Requisito {f0.n}{posicion ? ` · ${posicion}` : ''}</p>
        <div className="ml-auto flex items-center gap-1.5">
          <button onClick={onAnterior} disabled={!onAnterior} className={btn}>‹ Anterior</button>
          <button onClick={onSiguiente} disabled={!onSiguiente} className={btn}>Siguiente ›</button>
          <button onClick={onCerrar} title="Cerrar (Esc)" className="ml-1 px-2 py-1 text-slate-500 hover:text-slate-700">✕</button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
        <div>
          <p className="text-[13.5px] leading-snug text-slate-900">{f0.requeridoTexto}</p>
          <p className="mt-1 text-xs text-slate-600">
            {f0.rojo ? <span className="font-medium text-red-600">Puede dejarnos fuera de la licitación</span> : f0.criticidad ? f0.criticidad.toLowerCase().replace(/_/g, ' ') : ''}
            {f0.fuenteBases ? `${f0.rojo || f0.criticidad ? ' · ' : ''}${f0.fuenteBases}` : ''}
          </p>
        </div>
        {children}
      </div>
    </aside>
  );
}

/** Complementar un requisito con texto, con archivo o con ambos (el asistente explica lo que sabe y/o adjunta el respaldo). No lo cierra: lo revisa el EM. */
function ComplementoRequisito({ ocupado, onEnviar }: { ocupado: boolean; onEnviar: (archivos: File[], nota: string) => Promise<boolean> }) {
  const [nota, setNota] = useState('');
  const [archivos, setArchivos] = useState<File[]>([]);
  const ref = useRef<HTMLInputElement>(null);
  // Desde el 28-oct-2026 (pedido del dueño) todo complemento lleva una imagen de dónde salió el dato: la nota sola ya no basta.
  const hayCaptura = archivos.some(esCaptura);
  const puede = !ocupado && hayCaptura;
  const enviar = async () => { if (await onEnviar(archivos, nota.trim())) { setNota(''); setArchivos([]); } };
  return (
    <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50/60 p-3">
      <p className="text-[13px] font-medium text-slate-700">Complementar</p>
      <p className="text-xs text-slate-600">Escribe lo que sabes y adjunta la captura de dónde lo sacaste (puedes sumar otros archivos). No cierra el requisito: lo revisa el EM.</p>
      <textarea value={nota} onChange={e => setNota(e.target.value)} rows={3}
        onPaste={e => { const img = imagenPegada(e, 'Captura complemento'); if (img) { e.preventDefault(); setArchivos(prev => [...prev, img]); } }}
        placeholder="Ej.: el proveedor confirmó por correo que trae Wi-Fi 6 y pantalla de 1.000 nits"
        className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-[13px] text-slate-700 outline-none focus:border-teal-500" />
      {!hayCaptura && (
        <p className="mt-1.5 rounded-md border border-amber-300 bg-amber-50/60 px-2.5 py-1.5 text-[12.5px] text-amber-900">
          <span className="font-medium">Obligatorio: una captura (imagen PNG, JPG o WEBP) de dónde sacaste el dato.</span> Pégala con Ctrl+V en el cuadro de texto o adjúntala abajo.
        </p>
      )}
      <input ref={ref} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" multiple className="hidden"
        onChange={e => { if (e.target.files?.length) setArchivos(prev => [...prev, ...Array.from(e.target.files!)]); e.target.value = ''; }} />
      {archivos.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {archivos.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 text-[12.5px] text-slate-600">
              <Clip size={11} className="text-slate-500" /><span className="truncate max-w-[260px]">{f.name}</span>
              <button onClick={() => setArchivos(prev => prev.filter((_, j) => j !== i))} className="text-xs text-slate-500 underline hover:text-slate-700">quitar</button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex items-center gap-3">
        <button onClick={() => ref.current?.click()} disabled={ocupado} className="flex items-center gap-1 text-[13px] font-medium text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-50"><Clip size={12} /> Adjuntar archivo</button>
        <button onClick={enviar} disabled={!puede} className="ml-auto flex items-center gap-1.5 px-3 py-1 rounded-md bg-teal-700 text-white text-[13px] font-semibold hover:bg-teal-800 disabled:opacity-40">
          {ocupado ? <><Loader2 size={12} className="animate-spin" /> Guardando…</> : hayCaptura ? 'Agregar al requisito' : 'Falta la captura'}
        </button>
      </div>
    </div>
  );
}

const o_nombre = (o: OpcionDTO) => [o.proveedorRazonSocial, [o.marca, o.modelo].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || `Opción #${o.id}`;

function Fila({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return <tr className="border-t border-zinc-100"><td className="pr-3 py-1.5 text-xs text-slate-500 font-semibold align-top">{etiqueta}</td>{children}</tr>;
}

/** Vía completa y las bases no traen requisitos técnicos para su línea: no hay nada que comparar (compite solo por precio). */
function sinRequisitos(o: OpcionDTO): boolean { return o.via === 'completa' && o.tecnico.estado === 'SIN_REQUISITOS'; }
/** Falta correr el comparador: vía completa, con requisitos, y sin resultado todavía. */
function porComparar(o: OpcionDTO): boolean { return o.via === 'completa' && o.tecnico.requisitosTotal > 0 && !o.tecnico.resultado; }
/** Tiene ficha, catálogo o página del producto: lo mismo que el comparador toma por ficha. */
function conFicha(o: OpcionDTO): boolean { return o.respaldos.some(r => r.vigente && ['ficha_tecnica', 'link_web'].includes(r.tipo)) || /ficha|catalogo/.test(o.documentoInfo?.tipo ?? ''); }
const sinCompararTexto = (o: OpcionDTO): string => porComparar(o) && !conFicha(o) ? 'Falta la ficha' : 'Sin comparar';

/** La opción ya se comparó y no está descartada por técnica, pero su costo no entra porque falta confirmar el precio o el IVA del documento. */
function precioPendiente(o: OpcionDTO): boolean {
  return o.estado !== 'descartada' && !!o.tecnico.resultado && o.tecnico.resultado.estado !== 'NO_CUMPLE'
    && o.verificacion?.costoNetoUnitario == null && o.producto?.precio != null;
}

/** Cuadro de marcar, igual en toda la pantalla. Es solo el dibujo: el botón que lo contiene lleva role="checkbox". */
function Casilla({ marcada, tenue }: { marcada: boolean; tenue?: boolean }) {
  return <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-[5px] border-2 transition-colors duration-150 ${marcada ? 'border-teal-700 bg-teal-700 text-white' : tenue ? 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800' : 'border-slate-400 bg-white dark:border-slate-500 dark:bg-slate-900'}`}>{marcada && <Visto size={14} stroke={3} />}</span>;
}

/** Ni la cotización ni la opción dicen marca o modelo: es genérico, o falta la ficha que lo diga. */
/** Ni la cotización ni la persona dicen la marca: se ofrece marcarlo como genérico, frene o solo avise. */
const sinMarca = (o: OpcionDTO) => !o.marca && !o.modelo && [...(o.verificacion?.bloqueos ?? []), ...(o.verificacion?.alertas ?? [])].some(x => x.codigo === 'V1' && x.accion === 'pedir_proveedor');
const sinIdentificar = (o: OpcionDTO) => !o.marca && !o.modelo && !!o.verificacion?.bloqueos.some(b => b.codigo === 'V1');

/** Datos que piden las bases y que ni la cotización ni la ficha traen: se escriben aquí, varios a la vez, sin ir a la tabla de requisitos. */
function CompletarDatos({ o, puedeEM, ocupado, onGuardar }: { o: OpcionDTO; puedeEM: boolean; ocupado: boolean;
  onGuardar: (opcionId: number, datos: Array<{ n: number; valor: string; paraEM: boolean }>, motivo: string, captura: File | null) => Promise<boolean> }) {
  const [valores, setValores] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState('');
  const [captura, setCaptura] = useState<File | null>(null);
  const abiertas = (o.tecnico.resultado?.filas ?? []).filter(f => estadoVisible(f) === 'FALTA_DATO');
  const esperanEM = puedeEM ? [] : abiertas.filter(f => (o.tecnico.respaldosCelda?.[f.n]?.length ?? 0) > 0);
  const filas = abiertas.filter(f => !esperanEM.includes(f));
  if (!abiertas.length) return null;
  const datos = filas.map(f => ({ n: f.n, valor: (valores[f.n] ?? '').trim(), rojo: !!f.rojo })).filter(d => d.valor.length >= 3);
  const rojos = datos.some(d => d.rojo);
  const falta = !datos.length ? 'Escribe al menos un dato' : rojos && puedeEM && motivo.trim().length < 8 ? 'Escribe cómo lo sabes' : rojos && !puedeEM && !captura ? 'Adjunta la captura' : null;
  const campo = 'w-full rounded-lg border border-linea bg-white px-3 text-[13px] text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
  return (
    <div className="mt-2.5 border-t border-linea pt-2.5 dark:border-slate-800">
      {filas.length > 0 && <>
        <p className="text-[13px] font-medium text-tinta dark:text-slate-100">{filas.length === 1 ? 'Falta 1 dato que piden las bases' : `Faltan ${filas.length} datos que piden las bases`}</p>
        <p className="text-xs text-tinta-2 dark:text-slate-400">Escribe la medida o el dato del producto que vas a entregar. Va a nuestra ficha técnica y al anexo.</p>
        <ul className="mt-2 space-y-2.5">{filas.map(f => (
          <li key={f.n} className="grid items-center gap-x-4 gap-y-1 @2xl:grid-cols-2">
            <label htmlFor={`dato-${o.id}-${f.n}`} className="text-[13px] text-tinta dark:text-slate-200">{String(f.requeridoTexto).replace(/^[•\s]+/, '')}</label>
            <input id={`dato-${o.id}-${f.n}`} value={valores[f.n] ?? ''} maxLength={500} placeholder="Lo que entregamos" onChange={e => setValores(v => ({ ...v, [f.n]: e.target.value }))} className={`${campo} h-9`} />
          </li>
        ))}</ul>
        {rojos && (puedeEM ? (
          <div className="mt-2.5"><label htmlFor={`como-${o.id}`} className="text-[13px] font-medium text-tinta dark:text-slate-100">¿Cómo lo sabes?</label>
            <input id={`como-${o.id}`} value={motivo} maxLength={500} placeholder="Ej.: el proveedor confirmó las medidas por correo" onChange={e => setMotivo(e.target.value)} className={`${campo} mt-1 h-9`} /></div>
        ) : (
          <label className="mt-2.5 flex cursor-pointer flex-wrap items-center gap-2 text-[13px] text-tinta dark:text-slate-100">
            <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => { setCaptura(e.target.files?.[0] ?? null); e.target.value = ''; }} />
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-linea bg-white px-3 font-medium shadow-tarjeta dark:border-slate-700 dark:bg-slate-900"><Clip size={14} className="text-slate-400" />{captura ? 'Cambiar la captura' : 'Adjuntar captura'}</span>
            <span className="text-xs text-tinta-2 dark:text-slate-400">{captura?.name ?? 'Imagen de dónde sacaste los datos: la revisa el EM.'}</span>
          </label>
        ))}
        <button disabled={ocupado || !!falta} title={falta ?? undefined}
          onClick={async () => { if (await onGuardar(o.id, datos.map(d => ({ n: d.n, valor: d.valor, paraEM: d.rojo && !puedeEM })), motivo.trim(), captura)) { setValores({}); setMotivo(''); setCaptura(null); } }}
          className="mt-2.5 inline-flex h-8 items-center gap-1.5 rounded-lg border border-teal-700 px-3 text-[13px] font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:border-teal-500 dark:text-teal-300">
          {ocupado && <Loader2 size={13} className="animate-spin" />}{datos.length > 1 ? `Guardar ${datos.length} datos` : 'Guardar dato'}</button>
        {datos.length > 0 && falta && <span className="ml-2 text-xs text-amber-700">{falta}</span>}
      </>}
      {esperanEM.length > 0 && <p className="mt-1.5 text-xs text-amber-700">{esperanEM.length === 1 ? '1 dato espera' : `${esperanEM.length} datos esperan`} que lo acepte el EM.</p>}
    </div>
  );
}

/** Qué le falta a la cotización elegida para poder enviarla a aprobar, o null si está lista. */
function faltaParaEnviar(o: OpcionDTO): string | null {
  if (sinIdentificar(o)) return 'Carga su ficha técnica o marca que es un producto genérico';
  const m = o.estado === 'definitiva' ? (o.verificacion?.bloqueos[0]?.mensaje ?? (o.tecnico.estado === 'NO_CORRIDO' ? 'Falta comparar el ítem' : null)) : motivoNoFirmable(o);
  if (m) return m.split(':')[0];
  if (precioPendiente(o)) return 'Falta confirmar el precio';
  const n = o.tecnico.resultado?.bloqueos.length ?? 0;
  return n > 0 ? `Falta confirmar ${n} requisito${n === 1 ? '' : 's'} de las bases` : null;
}

/** Por qué todavía no se puede firmar esta opción (en lenguaje simple), o null si se puede. */
function motivoNoFirmable(o: OpcionDTO): string | null {
  const v = o.verificacion, t = o.tecnico;
  if (v?.bloqueos.some(b => b.codigo === 'LECTURA')) return 'falta confirmar el precio: el número del documento se leyó dudoso (mira la fila «Costo unit. neto»)';
  if (v?.bloqueos.length) return `${v.bloqueos[0].mensaje}${v.bloqueos[0].salida ? ` ${v.bloqueos[0].salida}` : ''}${v.bloqueos.length > 1 ? ` (y ${v.bloqueos.length - 1} más)` : ''}`;
  if (t.estado === 'NO_CORRIDO') return 'Falta comparar el ítem';
  if (t.resultado?.bloqueos.some(b => b.codigo === 'T_NO_CUMPLE')) return 'No cumple un requisito';
  if (o.estado !== 'verificada' && v?.veredicto !== 'REQUIERE_HABILITACION') return 'Todavía no está verificada';
  return null;
}

function Acciones({ o, exigeViaCompleta, ocupado, puedeAprobar, onAccion, onModal, modo = 'principal', enCurso = null }: {
  o: OpcionDTO; exigeViaCompleta: boolean; ocupado: boolean; puedeAprobar: boolean; enCurso?: string | null;
  onAccion: (opcionId: number, accion: string, extra?: Record<string, unknown>, ok?: string) => void;
  onModal: (tipo: 'descartar' | 'rechazar' | 'retirar', opcionId: number) => void;
  /** 'via' = solo el selector de vía (vive en el detalle avanzado); 'principal' = firmar, aprobar, descartar… */
  modo?: 'principal' | 'via';
}) {
  const btn = 'px-2.5 py-1 rounded-md text-[12.5px] font-semibold disabled:opacity-40';
  if (ocupado) return <span className="inline-flex items-center gap-1.5 text-[12.5px] text-slate-600"><Loader2 size={14} className="animate-spin text-slate-500" />
    {/* La pasada final puede volver a leer el link del proveedor (si su lectura tiene más de 3 días). Sin aviso parecía colgada. */}
    {['firmar_y_enviar', 'solicitar_aprobacion'].includes(enCurso || '') && 'Pasada final: revisando la opción…'}</span>;
  const viaEditable = !['descartada', 'aprobada', 'en_aprobacion', 'definitiva'].includes(o.estado);
  if (modo === 'via') return viaEditable ? (
    <select value={o.via} onChange={e => onAccion(o.id, 'cambiar_via', { via: e.target.value })}
      title={exigeViaCompleta ? 'Este ítem tiene exigencias que pueden dejarnos fuera: requiere verificación completa.' : 'Vía de verificación de esta opción'}
      className="text-xs border border-zinc-200 rounded-md px-1.5 py-1 bg-white text-zinc-600">
      <option value="completa">Vía completa</option>
      <option value="liviana" disabled={exigeViaCompleta}>Vía liviana{exigeViaCompleta ? ' (no permitida)' : ''}</option>
    </select>
  ) : <span className="text-slate-500">{o.via === 'liviana' ? 'Liviana' : 'Completa'}</span>;
  const motivo = ['tanteo', 'formalizada', 'verificada'].includes(o.estado) ? motivoNoFirmable(o) : null;
  const pendTec = (o.tecnico.resultado?.bloqueos ?? []).filter(b => b.codigo !== 'T_NO_CUMPLE').length;   // ❓ abiertos: se firma, pero no se aprueba
  return (
    <div className="flex flex-wrap gap-1.5">
      {o.estado === 'descartada' && <button className={`${btn} border border-zinc-200 text-zinc-600`} onClick={() => onAccion(o.id, 'restaurar')}>Restaurar</button>}
      {['tanteo', 'formalizada', 'verificada'].includes(o.estado) && (
        <button className={`${btn} bg-teal-700 text-white hover:bg-teal-800`} disabled={!!motivo}
          title={motivo ?? (pendTec ? 'Deja esta opción como la que se oferta; se envía a aprobar cuando se confirme lo que falta' : puedeAprobar ? 'Deja esta opción como la que se oferta, hace la pasada final y la aprueba' : 'Deja esta opción como la que se oferta, hace la pasada final y la manda al EM')}
          onClick={() => pendTec ? onAccion(o.id, 'firmar', {}, 'Opción elegida: confirma lo que falta para enviarla a aprobar') : onAccion(o.id, 'firmar_y_enviar', {}, puedeAprobar ? 'Opción aprobada' : 'Opción enviada a aprobar')}>{pendTec ? 'Elegir esta opción' : puedeAprobar ? 'Aprobar' : 'Enviar a aprobar'}</button>
      )}
      {pendTec > 0 && ['tanteo', 'formalizada', 'verificada', 'definitiva'].includes(o.estado) && <span className="basis-full text-xs text-amber-800">Para aprobar falta confirmar {pendTec} requisito{pendTec === 1 ? '' : 's'} (❓).</span>}
      {o.estado === 'definitiva' && <>
        <button className={`${btn} bg-amber-600 text-white hover:bg-amber-700`} onClick={() => onAccion(o.id, 'solicitar_aprobacion', {}, 'Pasada final correcta: en aprobación')}>Enviar a aprobar</button>
        <button className={`${btn} border border-zinc-200 text-zinc-600`} onClick={() => onAccion(o.id, 'quitar_firma')}>Cambiar de opción</button>
      </>}
      {o.estado === 'en_aprobacion' && puedeAprobar && <>
        <button className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`} onClick={() => onAccion(o.id, 'aprobar', {}, 'Opción aprobada')}>Aprobar</button>
        <button className={`${btn} border border-red-200 text-red-600`} onClick={() => onModal('rechazar', o.id)}>Rechazar</button>
      </>}
      {o.estado === 'en_aprobacion' && !puedeAprobar && <span className="text-[12.5px] text-amber-700">Esperando al EM</span>}
      {o.estado === 'aprobada' && <span className="text-[12.5px] text-emerald-700 font-semibold">✓ Aprobada</span>}
      {o.estado === 'aprobada' && puedeAprobar && <button className={`${btn} border border-amber-300 text-amber-800 hover:bg-amber-50`} title="Vuelve la opción a «verificada» para poder cambiarla (por ejemplo, sumarle complementos)" onClick={() => onModal('retirar', o.id)}>Retirar aprobación</button>}
      {!motivoFichaNoLista(o) && (
        <button className={`${btn} border border-teal-200 text-teal-800 hover:bg-teal-50`} title="Arma nuestra ficha técnica de todo el ítem (cada ítem en su página) con lo que ofrecemos en cada requisito; queda en Documentos › Anexos Técnicos"
          onClick={() => onAccion(o.id, 'generar_ficha_propia')}>Generar nuestra ficha técnica</button>
      )}
      {!['descartada', 'aprobada', 'en_aprobacion'].includes(o.estado) && <button className={`${btn} border border-zinc-200 text-slate-600 hover:text-red-600`} onClick={() => onModal('descartar', o.id)}>Descartar</button>}
      {motivo && <p className="w-full text-xs text-slate-500">Aún no se puede enviar a aprobar: {motivo.charAt(0).toLowerCase()}{motivo.slice(1)}</p>}
      {o.firmadaPorNombre && <p className="w-full text-xs text-slate-500">Elegida por {o.firmadaPorNombre}</p>}
    </div>
  );
}
