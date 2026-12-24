'use client';

// FICHAS TÉCNICAS · paso 3 de «Costeo y auditoría». Se suben TODAS las fichas juntas (sin decir de qué son) y el sistema
// detecta a qué producto y a qué proveedor corresponde cada una; después se compara lo que dicen contra los requisitos de las
// bases (comparador técnico del Auditor, v3.0). Lógica en app/lib/compras-fichas.ts; este archivo solo la muestra.
import { useCerrarConEsc } from '@/app/lib/use-cerrar-con-esc';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { DocumentViewerModal, type VisorDoc } from '@/app/components/DocumentViewerModal';
import {
  IconLoader2 as Loader2, IconUpload as Upload, IconFolderPlus as FolderPlus, IconCircleCheck as Check, IconAlertTriangle as Alerta,
  IconChevronDown as Chevron, IconFileText as Doc, IconEye as Eye, IconX as X, IconRefresh as Refresh, IconChecklist as Chispa, IconDownload as Descarga, IconTrash as Basura,
} from '@tabler/icons-react';
import { LinksProducto, type LinksCosteo } from './LinksProducto';
import { IncidenciaFichaModal } from './IncidenciaFichaModal';
import { RespuestaCortaLinea } from './RespuestaCortaLinea';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Boton } from '@/app/components/ui/kit/Boton';
import { urlDescarga } from '@/app/lib/descargas-cliente';
import { estadoDeProductoConFichas } from '@/app/lib/compras-fichas-estado';
import { useCompras } from '@/app/compras/[negocioId]/ComprasContext';
import type { PanelFichasDTO, ProductoFichasDTO, OpcionFichaDTO, ResultadoRuteo, ProductoRuteado, FilaRequisito } from '@/app/lib/compras-fichas';

const fmtCLP = (n: number | null | undefined) => n == null ? '' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
const hora = (f: string | null) => f ? f.replace('T', ' ').slice(0, 16).split(' ').map((x, i) => i === 0 ? x.split('-').reverse().join('-') : x).join(' ') : '';

type EstadoCola = 'esperando' | 'leyendo' | 'listo' | 'error';
interface ItemCola { id: number; nombre: string; estado: EstadoCola; resultado?: ResultadoRuteo; error?: string; file?: File; url?: string }
type FiltroFichas = 'conFicha' | 'sinFicha' | 'cumplen' | 'noCumplen' | 'faltan';
interface DocProyecto { nombre: string; url: string; yaLeido: boolean; parece: boolean }

const FORMATOS = /\.(pdf|png|jpe?g|webp|docx?|xlsx?|txt|md|csv|tsv)$/i;

const VERDE = '#059669', ROJO = '#dc2626', AMBAR = '#d97706', GRIS = '#94a3b8';
const ESTADO_TEC: Record<string, { texto: string; color: string }> = {
  CUMPLE: { texto: 'Cumple', color: VERDE },
  NO_CUMPLE: { texto: 'No cumple', color: ROJO },
  CON_PENDIENTES: { texto: 'Falta dato', color: AMBAR },
  SIN_EVALUAR: { texto: 'Sin evaluar', color: GRIS },
  NO_CORRIDO: { texto: 'Sin comparar', color: GRIS },
  SIN_REQUISITOS: { texto: 'Sin requisitos', color: GRIS },
  NO_APLICA: { texto: 'No aplica', color: GRIS },
};
const CELDA: Record<string, { texto: string; clase: string }> = {
  CUMPLE: { texto: 'Cumple', clase: 'text-emerald-700' }, SOBRECUMPLE: { texto: 'Sobrecumple', clase: 'text-emerald-700' },
  NO_CUMPLE: { texto: 'No cumple', clase: 'text-rose-700 font-semibold' }, FALTA_DATO: { texto: 'Falta dato', clase: 'text-amber-700' },
  CUMPLE_CON_COMPLEMENTO: { texto: 'Cumple con complemento', clase: 'text-emerald-700' }, SIN_VEREDICTO: { texto: 'Sin veredicto', clase: 'text-amber-700' },
};

const normP = (x: string | null | undefined) => (x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/** Lo que de verdad se va a comprar: opciones de un proveedor cotizado (o con el proveedor todavía por elegir). Las de links de tiendas o de
 *  comparación de precios del Auditor NO cuentan como «ficha del producto que se compra», aunque tengan ficha. */
export function opcionesDeCompra(p: ProductoFichasDTO): OpcionFichaDTO[] {
  return p.opciones.filter(o => !o.proveedor || p.cotizados.some(c => mismoProveedorFicha(o, c)));
}

const soloRut = (x: string | null | undefined) => (x || '').replace(/[^0-9kK]/g, '').toUpperCase();
/** ¿La opción (ficha) y la cotización son del mismo proveedor? Mismo RUT, o nombre igual / uno dentro del otro («Sodimac» ↔ «SODIMAC S.A.»).
 *  Una compra directa trae su propio nombre y RUT: comparar solo el nombre exacto dejaba la ficha «sin proveedor cotizado». */
export function mismoProveedorFicha(op: { proveedor: string | null; proveedorRut?: string | null }, cot: { proveedor: string; proveedorRut?: string | null }): boolean {
  const ra = soloRut(op.proveedorRut), rb = soloRut(cot.proveedorRut);
  if (ra.length >= 7 && rb.length >= 7) return ra === rb;
  const a = normP(op.proveedor), b = normP(cot.proveedor);
  if (!a || !b) return false;
  return a === b || (Math.min(a.length, b.length) >= 5 && (a.includes(b) || b.includes(a)));
}

function Insignia({ estado }: { estado: string }) {
  const e = ESTADO_TEC[estado] ?? ESTADO_TEC.NO_CORRIDO;
  return <span className="text-[12px] font-medium text-tinta-2 dark:text-slate-300"><Estado color={e.color}>{e.texto}</Estado></span>;
}

export function FichasTecnicasCard({ negocioId, puedeOperar, soloLectura = false }: { negocioId: number; puedeOperar: boolean; soloLectura?: boolean }) {
  const toast = useToast();
  const [panel, setPanel] = useState<PanelFichasDTO | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cola, setCola] = useState<ItemCola[]>([]);
  const [procesando, setProcesando] = useState(false);
  const [comparando, setComparando] = useState<Set<number>>(new Set());
  const [abiertas, setAbiertas] = useState<Set<number>>(new Set());
  const [arrastrando, setArrastrando] = useState(false);
  const [proyecto, setProyecto] = useState<DocProyecto[] | null>(null);
  const [pegando, setPegando] = useState<{ nombre: string; texto: string } | null>(null);
  useCerrarConEsc(() => setPegando(null), !!pegando);
  const [visor, setVisor] = useState<VisorDoc | null>(null);
  const [quitadas, setQuitadas] = useState<Set<number>>(new Set());
  const [verOtros, setVerOtros] = useState(false);
  const [elegidos, setElegidos] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const idCola = useRef(0);
  // «Subir otra ficha» de UN producto: la ficha se asigna a ese producto (sin depender de que el sistema la adivine) y se vuelve a comparar.
  const subirRef = useRef<HTMLInputElement>(null);
  const [destino, setDestino] = useState<ProductoFichasDTO | null>(null);
  const [subiendoA, setSubiendoA] = useState<number | null>(null);
  // «Completar a mano»: no hay ficha del proveedor; una persona escribe las características y se guardan como la ficha de ESE producto.
  const [manual, setManual] = useState<{ p: ProductoFichasDTO; marca: string; modelo: string; texto: string; valores: string[] } | null>(null);
  useCerrarConEsc(() => setManual(null), !!manual);

  const [linksCosteo, setLinksCosteo] = useState<LinksCosteo>({});
  const [incidenciaDe, setIncidenciaDe] = useState<ProductoFichasDTO[]>([]);
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [busqueda, setBusqueda] = useState('');
  const [filtro, setFiltro] = useState<FiltroFichas | null>(null);   // cuadro del resumen pinchado: la lista muestra solo esos productos
  const confirmar = useConfirm();
  const { recargar: recargarCompras } = useCompras();   // las incidencias nacen como tareas: se refresca la lista de tareas

  const cargar = useCallback(async () => {
    try {
      const d = await fetch(`/api/compras/${negocioId}/fichas`).then(r => r.json());
      if (d.success) { setPanel(d.panel); setError(null); } else setError(d.error || 'No se pudieron cargar las fichas.');
      fetch(`/api/compras/${negocioId}/productos`).then(r => r.json()).then(x => setLinksCosteo(x.linksCosteo || {})).catch(() => {});
    } catch { setError('No se pudieron cargar las fichas.'); }
    finally { setCargando(false); }
  }, [negocioId]);
  useEffect(() => { cargar(); }, [cargar]);
  // «Leer todo el proyecto»: lo hace el servidor; aquí solo se muestra el avance (cada 3 s mientras está activo) y se recarga al terminar.
  const [lectura, setLectura] = useState<LecturaProyecto | null>(null);
  const lecturaActiva = lectura?.fase === 'leyendo' || lectura?.fase === 'comparando';
  const toastRef = useRef(toast); toastRef.current = toast;   // el toast cambia en cada render: sin esto el intervalo se reiniciaba antes de disparar
  useEffect(() => {
    fetch(`/api/compras/${negocioId}/fichas?lectura=1`).then(r => r.json()).then(d => { if (d.success) setLectura(d.lectura); }).catch(() => {});
  }, [negocioId]);
  useEffect(() => {
    if (!lecturaActiva) return;
    const t = setInterval(async () => {
      try {
        const d = await fetch(`/api/compras/${negocioId}/fichas?lectura=1`).then(r => r.json());
        if (d.success) { setLectura(d.lectura); if (d.lectura.fase === 'lista') { toastRef.current.success('Lectura del proyecto terminada'); void cargar(); } else void cargar(); }
      } catch { /* se reintenta en 3 s */ }
    }, 3000);
    return () => clearInterval(t);
  }, [lecturaActiva, negocioId, cargar]);
  const leerTodoElProyecto = async () => {
    try {
      const r = await fetch(`/api/compras/${negocioId}/fichas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'leer_proyecto' }) });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo iniciar');
      setLectura(d.lectura);
    } catch (e: any) { toast.error('No se pudo iniciar la lectura', e.message); }
  };
  // Un cambio hecho desde la matriz de precios (complementar, comparar…) también se ve aquí.
  useEffect(() => {
    const h = () => { cargar(); };
    window.addEventListener('compras:fichas-cambio', h);
    return () => window.removeEventListener('compras:fichas-cambio', h);
  }, [cargar]);

  // ── Cola de procesamiento: de a 2 fichas a la vez, con progreso por archivo ───────────────────
  const procesarCola = useCallback(async (items: ItemCola[]) => {
    setProcesando(true);
    const pendientes = [...items];
    const fallidas: ItemCola[] = [];
    const actualizar = (id: number, cambio: Partial<ItemCola>) => setCola(c => c.map(x => x.id === id ? { ...x, ...cambio } : x));
    const trabajador = async () => {
      for (let it = pendientes.shift(); it; it = pendientes.shift()) {
        actualizar(it.id, { estado: 'leyendo' });
        try {
          let res: Response;
          if (it.file) { const fd = new FormData(); fd.set('file', it.file); res = await fetch(`/api/compras/${negocioId}/fichas`, { method: 'POST', body: fd }); }
          else res = await fetch(`/api/compras/${negocioId}/fichas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'procesar_url', url: it.url, nombre: it.nombre }) });
          const d = await res.json();
          if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo procesar');
          const r: ResultadoRuteo = d.resultado;
          actualizar(it.id, r.error ? { estado: 'error', error: r.error, resultado: r } : { estado: 'listo', resultado: r });
          if (r.error) fallidas.push(d.url ? { ...it, file: undefined, url: d.url } : it);   // el archivo ya quedó guardado: se relee ese, sin subirlo de nuevo
        } catch (e: any) { actualizar(it.id, { estado: 'error', error: e.message }); fallidas.push(it); }
      }
    };
    await Promise.all([trabajador(), trabajador()]);
    // Ninguna queda sin leer por una falla pasajera: se insiste una vez, de a una, con una pausa por si la IA pidió esperar.
    if (fallidas.length) {
      await new Promise(r => setTimeout(r, 15_000));
      pendientes.push(...fallidas.splice(0));
      await trabajador();
    }
    setProcesando(false);
    await cargar();
  }, [negocioId, cargar]);

  const agregarArchivos = (files: FileList | File[]) => {
    const validos = [...files].filter(f => FORMATOS.test(f.name));
    if (validos.length === 0) { toast.error('Formato no soportado', 'Sube PDF, imagen (PNG/JPG), Word, Excel o texto (TXT).'); return; }
    if (validos.length < [...files].length) toast.error('Algunos archivos se omitieron', 'Solo se leen PDF, imágenes, Word, Excel y texto.');
    const items: ItemCola[] = validos.map(f => ({ id: ++idCola.current, nombre: f.name, estado: 'esperando', file: f }));
    setCola(c => [...c, ...items]);
    procesarCola(items);
  };

  const reintentar = (nombre: string, url: string) => {
    const item: ItemCola = { id: ++idCola.current, nombre, estado: 'esperando', url };
    setCola(c => [...c, item]);
    procesarCola([item]);
  };

  const enviarTexto = async () => {
    if (!pegando) return;
    const { nombre, texto } = pegando;
    setPegando(null);
    const item: ItemCola = { id: ++idCola.current, nombre: nombre.trim() || 'Ficha pegada', estado: 'leyendo' };
    setCola(c => [...c, item]);
    setProcesando(true);
    try {
      const d = await post({ accion: 'texto', nombre, texto });
      const r: ResultadoRuteo = d.resultado;
      setCola(c => c.map(x => x.id === item.id ? (r.error ? { ...x, estado: 'error', error: r.error, resultado: r } : { ...x, estado: 'listo', resultado: r }) : x));
    } catch (e: any) { setCola(c => c.map(x => x.id === item.id ? { ...x, estado: 'error', error: e.message } : x)); }
    setProcesando(false);
    await cargar();
  };

  const abrirProyecto = async () => {
    setProyecto([]); setElegidos(new Set()); setVerOtros(false);
    try { const d = await fetch(`/api/compras/${negocioId}/fichas?proyecto=1`).then(r => r.json()); setProyecto(d.documentos || []); } catch { setProyecto([]); }
  };
  const traerDelProyecto = () => {
    const docs = (proyecto || []).filter(d => elegidos.has(d.url));
    setProyecto(null);
    if (!docs.length) return;
    const items: ItemCola[] = docs.map(d => ({ id: ++idCola.current, nombre: d.nombre, estado: 'esperando', url: d.url }));
    setCola(c => [...c, ...items]);
    procesarCola(items);
  };

  // ── Acciones ───────────────────────────────────────────────────────────────────────────────────
  const post = async (cuerpo: object) => {
    const r = await fetch(`/api/compras/${negocioId}/fichas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    const d = await r.json();
    if (!r.ok || !d.success) throw Object.assign(new Error(d.error || 'No se pudo completar'), { confirmarSinMarca: !!d.confirmarSinMarca });
    window.dispatchEvent(new Event('compras:fichas-cambio'));   // la matriz de precios (paso 2) también se actualiza
    return d;
  };
  const comparar = async (p: ProductoFichasDTO, silencioso = false) => {
    setComparando(s => new Set(s).add(p.productoId));
    try {
      const d = await post({ accion: 'comparar', productoCompraId: p.productoId });
      if (d.resultado?.aviso) toast.info(`«${p.descripcion}»: comparó el respaldo`, d.resultado.aviso);
      else if (!silencioso) toast.success('Comparación lista', p.descripcion);
      setAbiertas(s => new Set(s).add(p.productoId));
    }
    catch (e: any) { toast.error(`No se pudo comparar «${p.descripcion}»`, e.message); }
    finally { setComparando(s => { const n = new Set(s); n.delete(p.productoId); return n; }); }
    if (!silencioso) await cargar();
  };
  const subirParaProducto = async (p: ProductoFichasDTO, files: FileList | File[]) => {
    const validos = [...files].filter(f => FORMATOS.test(f.name));
    if (validos.length === 0) { toast.error('Formato no soportado', 'Sube PDF, imagen (PNG/JPG), Word, Excel o texto (TXT).'); return; }
    setSubiendoA(p.productoId); setAbiertas(s => new Set(s).add(p.productoId));
    let asignadas = 0;
    try {
      for (const f of validos) {
        const fd = new FormData(); fd.set('file', f);
        const res = await fetch(`/api/compras/${negocioId}/fichas`, { method: 'POST', body: fd });
        const d = await res.json();
        if (!res.ok || !d.success) { toast.error(`No se pudo leer «${f.name}»`, d.error || 'Intenta de nuevo.'); continue; }
        const r: ResultadoRuteo = d.resultado;
        if (r.error) { toast.error(`No se pudo leer «${f.name}»`, r.error); continue; }
        for (const x of r.productos) {
          if (x.resultado === 'ya_asignada' && x.productoCompraId !== p.productoId) {
            // Esa ficha ya vive en OTRO producto: no se mueve sola (le quitaría la ficha a ese producto). Se avisa y, si de verdad va aquí, se cambia a mano.
            toast.error(`«${f.name}» ya está en otro producto`, `Está en «${x.productoNombre || 'otro producto'}». Si también corresponde a este, súbela como texto o cambia el modelo de producto a mano.`);
          } else if (x.resultado === 'asignada' || x.resultado === 'ya_asignada') {
            if (x.productoCompraId !== p.productoId && x.opcionId) await post({ accion: 'mover_modelo', opcionId: x.opcionId, productoCompraId: p.productoId });
            asignadas++;
          } else if ((x.resultado === 'por_confirmar' || x.resultado === 'sin_producto') && r.extraccionId != null) {
            await post({ accion: 'asignar', extraccionId: r.extraccionId, productoIdx: x.idx, productoCompraId: p.productoId, proveedor: null });
            asignadas++;
          } else if (x.resultado === 'no_es_ficha' || x.resultado === 'sin_identificar') {
            toast.error(`«${f.name}» no parece una ficha de producto`, x.motivo || 'Sube la ficha técnica del fabricante.');
          }
        }
      }
      await cargar();
      if (asignadas > 0) { toast.info('Ficha agregada', 'Comparando con las bases…'); await comparar(p, true); toast.success('Comparación lista', 'Mira abajo qué ficha cumple más.'); }
    } catch (e: any) { toast.error('No se pudo agregar la ficha', e.message); }
    finally { setSubiendoA(null); }
  };
  const enviarManual = async () => {
    if (!manual) return;
    const { p, marca, modelo, valores } = manual;
    // Con requisitos de las bases, la especificación es un dato por requisito (lo que se va a ofertar); si no hay, queda el texto libre.
    const texto = p.requisitosBase.length > 0 ? p.requisitosBase.map((r, i) => `${r.texto}: ${valores[i].trim()}`).join('\n') : manual.texto;
    setManual(null);
    // Se guarda como un .txt (igual que «Pegar texto») y entra por el mismo camino que una ficha subida a este producto.
    const cabecera = [marca.trim() && `Marca: ${marca.trim()}`, modelo.trim() && `Modelo: ${modelo.trim()}`, `Producto: ${p.descripcion}`].filter(Boolean).join('\n');
    const cuerpo = `${cabecera}\n\n${texto.trim()}`;
    const nombre = `${p.descripcion.replace(/[^\w\- áéíóúñÁÉÍÓÚÑ]/g, '').trim().slice(0, 60) || 'producto'} - ficha completada a mano.txt`;
    await subirParaProducto(p, [new File([cuerpo], nombre, { type: 'text/plain' })]);
  };
  const compararTodos = async () => {
    const lista = (panel?.productos || []).filter(p => p.opciones.some(o => o.fichas.length > 0));
    for (const p of lista) await comparar(p, true);
    await cargar();
    toast.success('Comparación terminada', `${lista.length} producto(s) comparados contra las bases.`);
  };
  const cambiarProveedor = async (o: OpcionFichaDTO, proveedor: string) => {
    try { await post({ accion: 'proveedor', opcionId: o.opcionId, proveedor: proveedor || null }); await cargar(); }
    catch (e: any) { toast.error('No se pudo cambiar el proveedor', e.message); }
  };
  const cambiarExigencia = async (p: ProductoFichasDTO, tipo: 'FICHA' | 'ESPECIFICACION') => {
    try { await post({ accion: 'exigencia', productoCompraId: p.productoId, tipo }); await cargar(); }
    catch (e: any) { toast.error('No se pudo cambiar lo que se exige', e.message); }
  };
  const confirmarCumple = async (p: ProductoFichasDTO, cumple: boolean | null) => {
    try { await post({ accion: 'cumple_generico', productoCompraId: p.productoId, cumple }); toast.success(cumple === true ? 'Marcado como «cumple»' : cumple === false ? 'Marcado como «no cumple»' : 'Respuesta quitada'); await cargar(); }
    catch (e: any) { toast.error('No se pudo guardar', e.message); }
  };
  // ── Acciones masivas sobre los productos marcados ──────────────────────────────────────────────
  const [masivo, setMasivo] = useState(false);
  const masivoCumple = async (cumple: boolean | null) => {
    const marcadosP = (panel?.productos || []).filter(p => marcados.has(p.productoId));
    const genericos = marcadosP.filter(p => p.exigencia.tipo === 'ESPECIFICACION');
    const omitidos = marcadosP.length - genericos.length;
    if (genericos.length === 0) { toast.error('Ninguno es genérico', 'El Sí/No cumple solo vale para productos genéricos. Cámbialos a «genérico» o sube su ficha.'); return; }
    if (cumple === false && !(await confirmar({ titulo: `¿Marcar ${genericos.length} producto(s) como «no cumple»?`, mensaje: 'No podrán mandarse a aprobar hasta que cambies la respuesta.', confirmarLabel: 'Marcar no cumple', peligro: true }))) return;
    setMasivo(true);
    try {
      await post({ accion: 'cumple_generico', productoCompraIds: genericos.map(p => p.productoId), cumple });
      toast.success(cumple === true ? `${genericos.length} marcados como «cumple»` : cumple === false ? `${genericos.length} marcados como «no cumple»` : 'Respuestas quitadas', omitidos ? `${omitidos} con ficha obligatoria se dejaron igual.` : undefined);
      await cargar();
    } catch (e: any) { toast.error('No se pudo aplicar', e.message); }
    setMasivo(false);
  };
  const masivoExigencia = async (tipo: 'FICHA' | 'ESPECIFICACION') => {
    const ids = (panel?.productos || []).filter(p => marcados.has(p.productoId) && p.exigencia.tipo !== tipo).map(p => p.productoId);
    if (!ids.length) { toast.success('Ya estaban así'); return; }
    setMasivo(true);
    try { await post({ accion: 'exigencia', productoCompraIds: ids, tipo }); toast.success(`${ids.length} producto(s) ahora: ${tipo === 'FICHA' ? 'ficha obligatoria' : 'genérico'}`); await cargar(); }
    catch (e: any) { toast.error('No se pudo aplicar', e.message); }
    setMasivo(false);
  };
  const masivoComparar = async () => {
    const lista = (panel?.productos || []).filter(p => marcados.has(p.productoId) && p.opciones.some(o => o.fichas.length > 0));
    if (!lista.length) { toast.error('Ninguno tiene ficha', 'Solo se comparan los productos que ya tienen ficha asignada.'); return; }
    setMasivo(true);
    for (const p of lista) await comparar(p, true);
    await cargar(); setMasivo(false);
    toast.success('Comparación terminada', `${lista.length} producto(s) comparados contra las bases.`);
  };
  const complementar = async (o: OpcionFichaDTO, n: number, resultado: 'CUMPLE' | 'NO_CUMPLE' | null, dato: string, fuente: string, adjunto: AdjuntoComplemento) => {
    try { await enviarComplemento(negocioId, { opcionId: o.opcionId, n, resultado, dato, fuente, adjunto }); toast.success(resultado ? 'Complemento guardado' : 'Complemento quitado'); await cargar(); }
    catch (e: any) { toast.error('No se pudo guardar el complemento', e.message); throw e; }
  };
  const quitarFicha = async (o: OpcionFichaDTO, url: string) => {
    try {
      await post({ accion: 'quitar_ficha', opcionId: o.opcionId, url });
      toast.success('Ficha quitada', 'Si quedaron otras fichas de este modelo, vuelve a comparar para que cuenten solo esas.', {
        label: 'Deshacer',
        onClick: () => { void post({ accion: 'restaurar_ficha', opcionId: o.opcionId, url }).then(() => cargar()).catch((e: any) => toast.error('No se pudo restaurar la ficha', e.message)); },
      });
      await cargar();
    }
    catch (e: any) { toast.error('No se pudo quitar la ficha', e.message); }
  };
  const quitarModelo = async (o: OpcionFichaDTO) => {
    try {
      await post({ accion: 'quitar_modelo', opcionId: o.opcionId });
      toast.success('Modelo quitado', undefined, { label: 'Deshacer', onClick: () => { void restaurarModelo(o.opcionId); } });
      await cargar();
    } catch (e: any) { toast.error('No se pudo quitar', e.message); }
  };
  const restaurarModelo = async (opcionId: number) => {
    try { await post({ accion: 'restaurar_modelo', opcionId }); toast.success('Modelo restaurado', 'Vuelve a comparar para que cuente contra las bases.'); await cargar(); }
    catch (e: any) { toast.error('No se pudo restaurar', e.message); }
  };
  const mover = async (opcionId: number, productoCompraId: number) => {
    try { await post({ accion: 'mover_modelo', opcionId, productoCompraId }); toast.success('Modelo cambiado de producto', 'Vuelve a comparar para que cuente contra las bases del producto nuevo.');
      const nuevo = panel?.productos.find(x => x.productoId === productoCompraId);
      setCola(c => c.map(it => it.resultado ? { ...it, resultado: { ...it.resultado, productos: it.resultado.productos.map(x => x.opcionId === opcionId ? { ...x, productoCompraId, productoNombre: nuevo?.descripcion.slice(0, 80) ?? x.productoNombre } : x) } } : it));
      await cargar(); }
    catch (e: any) { toast.error('No se pudo cambiar de producto', e.message); }
  };
  const olvidar = async (extraccionId: number) => {
    try { await post({ accion: 'olvidar_documento', extraccionId }); await cargar(); } catch (e: any) { toast.error('No se pudo quitar de la lista', e.message); }
  };
  // Documentos donde ninguna ficha tiene producto sugerido: se quitan de la lista de una vez, con confirmación.
  const descartarSinCoincidencia = async (docs: Array<{ extraccionId: number; documento: string; fichas: number }>) => {
    const ok = await confirmar({
      titulo: `¿Descartar ${docs.length} documento(s) sin coincidencia?`,
      mensaje: 'Son documentos cuyas fichas no calzan con ningún producto de la compra. Salen de esta lista; el documento no se borra.',
      confirmarLabel: 'Descartar', peligro: true, lista: docs.map(d => `${sinExtension(d.documento)} (${d.fichas})`),
    });
    if (!ok) return;
    let hechos = 0;
    for (const d of docs) { try { await post({ accion: 'olvidar_documento', extraccionId: d.extraccionId }); hechos++; } catch (e: any) { toast.error(`No se pudo quitar «${d.documento}»`, e.message); } }
    if (hechos) toast.success(`${hechos} documento(s) quitados de la lista`);
    await cargar();
  };
  // «Eliminar» una o todas las fichas subidas: siempre con confirmación.
  const [porEliminar, setPorEliminar] = useState<FichaSubida[] | null>(null);
  const [eliminando, setEliminando] = useState(false);
  useCerrarConEsc(() => setPorEliminar(null), !!porEliminar && !eliminando);
  const eliminarSubidas = async () => {
    if (!porEliminar) return;
    setEliminando(true);
    try {
      await post({ accion: 'eliminar_documentos', urls: porEliminar.map(d => d.url) });
      toast.success(porEliminar.length === 1 ? 'Ficha eliminada' : `${porEliminar.length} fichas eliminadas`);
      setCola([]);
      setPorEliminar(null);
      await cargar();
    } catch (e: any) { toast.error('No se pudo eliminar', e.message); }
    finally { setEliminando(false); }
  };
  // Ficha sin marca ni modelo: se pregunta al centro de la pantalla y, si se confirma, se asigna igual (el nombre hace de modelo).
  const [confirmaSinMarca, setConfirmaSinMarca] = useState<{ documento: string; responder: (si: boolean) => void } | null>(null);
  const preguntarSinMarca = (documento: string) => new Promise<boolean>(resolve => setConfirmaSinMarca({ documento, responder: si => { setConfirmaSinMarca(null); resolve(si); } }));
  /** Asigna; si el servidor avisa que no hay marca ni modelo, pregunta y reintenta con `sinMarca`. Devuelve false si la persona cancela. */
  const postAsignar = async (cuerpo: { extraccionId: number; productoIdx: number; productoCompraId: number; proveedor: string | null; sinMarca: boolean }, documento: string) => {
    try { await post({ accion: 'asignar', ...cuerpo }); return true; }
    catch (e: any) {
      if (!e?.confirmarSinMarca) throw e;
      if (!(await preguntarSinMarca(documento))) return false;
      await post({ accion: 'asignar', ...cuerpo, sinMarca: true });
      return true;
    }
  };
  const [asignandoSug, setAsignandoSug] = useState(false);
  const asignarSugeridas = async () => {
    setAsignandoSug(true);
    let ok = 0;
    for (const f of panel?.pendientes ?? []) {
      if (!f.sugerencia?.productoCompraId || f.respuesta.luz === 'rojo') continue;   // lo rojo se decide de a uno
      try { if (await postAsignar({ extraccionId: f.extraccionId, productoIdx: f.idx, productoCompraId: f.sugerencia.productoCompraId, proveedor: null, sinMarca: f.sinMarca }, f.documento)) ok++; }
      catch (e: any) { toast.error(`No se pudo asignar «${f.documento}»`, e.message); }
    }
    setAsignandoSug(false);
    if (ok) toast.success(`${ok} ficha(s) asignadas`, 'Revisa en cada producto y usa «Comparar».');
    await cargar();
  };
  const asignar = async (extraccionId: number, idx: number, productoCompraId: number, proveedor: string, sinMarca = false) => {
    const documento = panel?.pendientes.find(f => f.extraccionId === extraccionId && f.idx === idx)?.documento ?? 'esta ficha';
    try { if (await postAsignar({ extraccionId, productoIdx: idx, productoCompraId, proveedor: proveedor || null, sinMarca }, documento)) { toast.success('Ficha asignada'); await cargar(); } }
    catch (e: any) { toast.error('No se pudo asignar', e.message); }
  };

  if (cargando) return <div className="flex items-center gap-2 text-[13px] text-zinc-500 py-6"><Loader2 size={15} className="animate-spin" /> Cargando fichas técnicas…</div>;
  if (error || !panel) return (
    <div className="py-3 flex items-center gap-3 text-[13px] text-rose-700">
      {error || 'No se pudieron cargar las fichas.'}
      <button type="button" onClick={() => { setCargando(true); cargar(); }} className="inline-flex items-center gap-1 font-semibold text-rose-800 hover:text-rose-950"><Refresh size={13} /> Reintentar</button>
    </div>
  );
  if (panel.sinCosteo) return <p className="text-[13px] text-zinc-600 py-3">Este negocio no tiene un costeo con líneas, así que no hay requisitos ni productos contra los que comparar las fichas.</p>;

  const conFicha = panel.productos.filter(p => opcionesDeCompra(p).some(o => o.fichas.length > 0));
  const normalizar = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
  const encontrados = palabras.length === 0 ? panel.productos : panel.productos.filter(p => {
    const texto = normalizar([p.descripcion, ...p.cotizados.map(c => c.proveedor), ...p.opciones.flatMap(o => [o.proveedor ?? '', o.marca ?? '', o.modelo ?? '', ...o.fichas.map(f => f.nombre)])].join(' '));
    return palabras.every(w => texto.includes(w));
  });
  const estadoProducto = (p: ProductoFichasDTO) => estadoDeProductoConFichas(opcionesDeCompra(p).filter(o => o.fichas.length > 0).map(o => o.tecnico.estado));
  // Todos los documentos subidos aquí (asignados o no), para verlos y bajarlos sin abrir producto por producto.
  const subidas = (() => {
    const m = new Map<string, FichaSubida>();
    const poner = (nombre: string, url: string | null, estado: string, color: string, producto: string | null = null) => { if (url && !m.has(url)) m.set(url, { nombre, url, estado, color, producto }); };
    for (const p of panel.productos) for (const o of p.opciones) for (const f of o.fichas) poner(f.nombre, f.url, 'Asignada', VERDE, p.descripcion);
    for (const f of panel.pendientes) poner(f.documento, f.url, 'Por asignar', AMBAR);
    for (const d of panel.noSonFichas) poner(d.documento, d.url, 'No es ficha de un producto', GRIS);
    for (const e of panel.conError) poner(e.documento, e.url, 'No se pudo leer', ROJO);
    return [...m.values()];
  })();
  const descargarTodas = async () => {
    for (const d of subidas) {
      const a = document.createElement('a');
      a.href = urlDescarga(d.url); a.download = d.nombre; document.body.appendChild(a); a.click(); a.remove();
      await new Promise(r => setTimeout(r, 400));
    }
  };
  const grupos: Record<FiltroFichas, ProductoFichasDTO[]> = {
    conFicha,
    sinFicha: panel.productos.filter(p => !conFicha.includes(p)),
    cumplen: conFicha.filter(p => estadoProducto(p) === 'CUMPLE'),
    noCumplen: conFicha.filter(p => estadoProducto(p) === 'NO_CUMPLE'),
    faltan: panel.productos.filter(p => !!p.faltaParaAprobar),
  };
  const productosVisibles = filtro ? encontrados.filter(p => grupos[filtro].includes(p)) : encontrados;

  return (
    <div className="space-y-4" data-testid="fichas-tecnicas">
      {/* 1 · Subir */}
      {soloLectura && <div role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900"><b>Solo lectura.</b> Tu perfil (Auditor de Compras) entra desde la aprobación de la compra; aquí no sube ni modifica cotizaciones ni fichas. Lo hace el encargado o el coencargado del negocio.</div>}
      {puedeOperar && (
        <div
          onDragOver={e => { e.preventDefault(); setArrastrando(true); }} onDragLeave={() => setArrastrando(false)}
          onDrop={e => { e.preventDefault(); setArrastrando(false); if (e.dataTransfer.files.length) agregarArchivos(e.dataTransfer.files); }}
          className={`@container rounded-xl border border-dashed px-5 py-4 shadow-tarjeta transition-colors duration-150 ${arrastrando ? 'border-marca bg-marca-suave' : 'border-slate-300 bg-white dark:bg-slate-900 dark:border-slate-700'}`}>
          <div className="flex items-center gap-4 flex-wrap">
            <span className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center flex-shrink-0"><Upload size={20} className="text-slate-500" /></span>
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-[11px] font-medium text-marca">Paso 1 · Sube las fichas</p>
              <p className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100">Arrastra aquí todas las fichas técnicas juntas</p>
              <p className="text-xs text-tinta-2 dark:text-slate-400 mt-0.5">PDF, imagen, Word, Excel o texto (hasta 100). El sistema detecta solo el producto y el proveedor de cada una.</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Boton variante="primario" onClick={() => inputRef.current?.click()} disabled={procesando} data-testid="fichas-subir" icono={<Upload size={15} />}>Subir fichas</Boton>
              <Boton onClick={() => setPegando({ nombre: '', texto: '' })} disabled={procesando} data-testid="fichas-pegar" icono={<Doc size={15} />}>Pegar texto</Boton>
              <Boton onClick={leerTodoElProyecto} disabled={procesando || lecturaActiva} data-testid="fichas-leer-todo" icono={lecturaActiva ? <Loader2 size={15} className="animate-spin" /> : <FolderPlus size={15} />}>{lecturaActiva ? 'Leyendo el proyecto…' : 'Leer todo el proyecto'}</Boton>
              <Boton onClick={abrirProyecto} disabled={procesando} data-testid="fichas-proyecto" icono={<FolderPlus size={15} />}>Traer del proyecto</Boton>
            </div>
            <input ref={inputRef} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.txt,.md,.csv,.tsv" className="hidden"
              onChange={e => { if (e.target.files?.length) agregarArchivos(e.target.files); e.target.value = ''; }} />
          </div>
        </div>
      )}

      {/* 2 · Progreso */}
      {cola.length > 0 && (
        <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden" data-testid="fichas-cola">
          <div className="flex items-center justify-between px-3 py-2 bg-zinc-50 border-b border-zinc-100">
            <p className="text-[12px] font-semibold text-zinc-600">
              {procesando ? `Leyendo y clasificando… ${cola.filter(c => c.estado === 'listo' || c.estado === 'error').length} de ${cola.length}` : `${cola.length} ficha(s) procesadas`}
            </p>
            {!procesando && <button type="button" onClick={() => setCola([])} className="text-[11.5px] font-semibold text-zinc-500 hover:text-zinc-800">Limpiar</button>}
          </div>
          <ul className="divide-y divide-zinc-100 max-h-[320px] overflow-y-auto">
            {cola.map(it => (
              <li key={it.id} className="px-3 py-2 text-[12.5px]">
                <div className="flex items-center gap-2">
                  {it.estado === 'leyendo' && <Loader2 size={13} className="animate-spin text-teal-600 flex-shrink-0" />}
                  {it.estado === 'esperando' && <span className="w-3 h-3 rounded-full border border-zinc-300 flex-shrink-0" />}
                  {it.estado === 'listo' && <Check size={14} className="text-emerald-600 flex-shrink-0" />}
                  {it.estado === 'error' && <Alerta size={14} className="text-rose-600 flex-shrink-0" />}
                  <span className="font-semibold text-zinc-800 truncate">{it.nombre}</span>
                  {it.estado === 'leyendo' && <span className="text-zinc-400">leyendo…</span>}
                </div>
                {it.error && <p className="ml-6 text-rose-700">{it.error}</p>}
                {it.resultado?.productos.map((p: ProductoRuteado) => (
                  <p key={p.idx} className="ml-6 text-zinc-600">
                    <b className="text-zinc-800">{[p.marca, p.modelo].filter(Boolean).join(' ') || p.nombre}</b>
                    {p.resultado === 'asignada' && <> → <b className="text-teal-700">{p.productoNombre}</b> · {p.proveedor ? <>proveedor <b>{p.proveedor}</b></> : <span className="text-amber-700">proveedor por elegir</span>}</>}
                    {p.resultado === 'asignada' && puedeOperar && p.opcionId != null && panel && !(quitadas.has(p.opcionId)) && (
                      <span className="ml-2 inline-flex items-center gap-2">
                        <select value="" onChange={e => { if (e.target.value) void mover(p.opcionId!, Number(e.target.value)); }} className="text-[11.5px] border border-zinc-200 rounded-md px-1.5 py-0.5 bg-white max-w-[200px]" title="Cambiar a otro producto">
                          <option value="">Cambiar de producto…</option>
                          {panel.productos.filter(x => x.productoId !== p.productoCompraId).map(x => <option key={x.productoId} value={x.productoId}>{x.descripcion.slice(0, 60)}</option>)}
                        </select>
                        <button type="button" onClick={() => { setQuitadas(s => new Set(s).add(p.opcionId!)); void post({ accion: 'quitar_modelo', opcionId: p.opcionId }).then(cargar).catch((e: any) => toast.error('No se pudo quitar', e.message)); }} className="text-[11.5px] font-semibold text-zinc-400 hover:text-rose-700">Quitar</button>
                      </span>
                    )}
                    {p.resultado === 'ya_asignada' && <span className="text-zinc-400"> · ya estaba asignada</span>}
                    {p.resultado === 'por_confirmar' && <span className="text-amber-700"> → por confirmar (abajo)</span>}
                    {p.resultado === 'sin_producto' && <span className="text-amber-700"> → no la pude ubicar (abajo)</span>}
                    {(p.resultado === 'no_es_ficha' || p.resultado === 'sin_identificar') && <span className="text-zinc-500"> → {p.motivo}</span>}
                    {p.resultado === 'error' && <span className="text-rose-700"> → {p.motivo}</span>}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}

      {lectura && lectura.fase !== 'inactiva' && <AvanceLectura l={lectura} />}

      {/* Documentos subidos: ver y descargar todos */}
      {subidas.length > 0 && <FichasSubidas subidas={subidas} onVer={setVisor} onDescargarTodas={descargarTodas} onEliminar={puedeOperar && !procesando ? setPorEliminar : undefined} />}

      {/* 3 · Por asignar */}
      {panel.pendientes.length > 0 && (
        <PendientesPanel negocioId={negocioId} onRecargar={cargar} panel={panel} puedeOperar={puedeOperar} onAsignar={asignar} onDescartar={olvidar} onAsignarSugeridas={asignarSugeridas} asignandoSug={asignandoSug} onDescartarSinCoincidencia={descartarSinCoincidencia} />
      )}
      {panel.noSonFichas.length > 0 && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 px-3 py-2 space-y-0.5" data-testid="fichas-no-son">
          <p className="text-[12px] font-semibold text-zinc-600">Documentos que no son fichas de un producto</p>
          {panel.noSonFichas.map((d, i) => <p key={i} className="text-[11.5px] text-zinc-500"><b className="text-zinc-700">{d.documento}</b> · {d.motivo}{d.url && <a href={d.url} target="_blank" rel="noreferrer" className="ml-2 font-semibold text-teal-700 hover:text-teal-900">Ver</a>}{puedeOperar && <button type="button" onClick={() => olvidar(d.extraccionId)} className="ml-2 font-semibold text-zinc-500 hover:text-rose-700">Quitar</button>}</p>)}
        </div>
      )}
      {panel.quitados.length > 0 && (
        <details className="rounded-xl border border-zinc-200 bg-zinc-50/60" data-testid="fichas-quitadas">
          <summary className="cursor-pointer px-3 py-2 text-[12px] font-semibold text-zinc-600">Fichas de modelos quitados ({panel.quitados.length}): siguen guardadas, se pueden restaurar</summary>
          <div className="px-3 pb-2 space-y-1">
            {panel.quitados.map(q => (
              <p key={q.opcionId} className="text-[11.5px] text-zinc-500">
                <b className="text-zinc-700">{[q.marca, q.modelo].filter(Boolean).join(' ') || 'Modelo sin nombre'}</b> · {q.productoDescripcion}{q.proveedor ? ` · ${q.proveedor}` : ''} · {q.fichas.join(', ')}
                {puedeOperar && <button type="button" onClick={() => restaurarModelo(q.opcionId)} data-testid={`ficha-restaurar-${q.opcionId}`} className="ml-2 font-semibold text-teal-700 hover:text-teal-900">Restaurar</button>}
              </p>
            ))}
          </div>
        </details>
      )}
      {panel.conError.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 space-y-1.5">
          <p className="text-[12.5px] font-semibold text-rose-800">No se pudieron leer</p>
          {panel.conError.map(e => (
            <div key={e.extraccionId} className="flex items-center gap-3 text-[12px] text-rose-900 flex-wrap">
              <span className="font-semibold">{e.documento}</span><span className="min-w-0 flex-1">{e.error}</span>
              {puedeOperar && e.url && <button type="button" onClick={() => reintentar(e.documento, e.url!)}
                className="inline-flex items-center gap-1 font-semibold text-rose-700 hover:text-rose-900"><Refresh size={12} /> Reintentar</button>}
              {puedeOperar && <button type="button" onClick={() => olvidar(e.extraccionId)} className="font-semibold text-zinc-500 hover:text-rose-700">Quitar</button>}
            </div>
          ))}
        </div>
      )}

      {/* 4 · Resultado por producto */}
      <div>
        <p className="text-[11px] font-medium text-marca">Paso 2 · Revisa y compara con las bases</p>
        <div className="@container my-2.5" data-testid="fichas-resumen">
          <div className="grid grid-cols-1 @xl:grid-cols-5 gap-3">
            {([
              { id: 'faltan', rotulo: 'Falta para mandar a aprobar', de: panel.productos.length, color: AMBAR },
              { id: 'conFicha', rotulo: 'Productos con ficha', de: panel.productos.length, color: GRIS },
              { id: 'sinFicha', rotulo: 'Productos sin ficha', de: panel.productos.length, color: AMBAR },
              { id: 'cumplen', rotulo: 'Cumplen las bases', de: null, color: VERDE },
              { id: 'noCumplen', rotulo: 'No cumplen', de: null, color: ROJO },
            ] as const).map(k => {
              const activo = filtro === k.id;
              const valor = grupos[k.id].length;
              return (
                <button key={k.id} type="button" onClick={() => setFiltro(activo ? null : k.id)} disabled={valor === 0 && !activo} aria-pressed={activo} data-testid={`fichas-filtro-${k.id}`}
                  title={activo ? 'Ver todos los productos' : 'Ver solo estos productos'}
                  className={`rounded-xl border text-left shadow-tarjeta px-4 py-3 cursor-pointer outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-amber-400 disabled:cursor-default ${activo ? 'border-marca bg-marca-suave ring-1 ring-marca' : 'border-linea bg-white enabled:hover:border-slate-300 enabled:hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-800 dark:enabled:hover:bg-slate-800'}`}>
                  <span className="text-[11px] text-tinta-2/80 dark:text-slate-400 flex items-center gap-1.5"><span aria-hidden style={{ backgroundColor: k.color }} className="w-1.5 h-1.5 rounded-full" />{k.rotulo}</span>
                  <span className="block mt-1 text-[26px] font-semibold tracking-tight leading-none tabular-nums text-tinta dark:text-slate-100">{valor}{k.de != null && <span className="text-sm font-medium text-tinta-3"> de {k.de}</span>}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
          <p className="text-xs text-tinta-2 dark:text-slate-400">Abre un producto para ver su ficha contra lo que piden las bases.</p>
          {puedeOperar && conFicha.length > 0 && (
            <Boton variante="primario" tamano="sm" onClick={compararTodos} disabled={comparando.size > 0 || procesando} data-testid="fichas-comparar-todos"
              icono={comparando.size > 0 ? <Loader2 size={14} className="animate-spin" /> : <Chispa size={15} />}>Comparar todos con las bases</Boton>
          )}
        </div>
        {puedeOperar && panel.productos.length > 0 && (
          <div className="flex items-center gap-3 flex-wrap mb-2 text-[12.5px]" data-testid="fichas-seleccion">
            <label className="inline-flex items-center gap-1.5 text-zinc-600 cursor-pointer">
              <input type="checkbox" className="w-4 h-4 accent-amber-600" checked={productosVisibles.length > 0 && productosVisibles.every(x => marcados.has(x.productoId))} onChange={e => setMarcados(e.target.checked ? new Set([...marcados, ...productosVisibles.map(x => x.productoId)]) : new Set([...marcados].filter(id => !productosVisibles.some(x => x.productoId === id))))} /> {filtro || busqueda.trim() ? `Marcar los ${productosVisibles.length} que se ven` : 'Marcar todos'}
            </label>
            {marcados.size > 0 && (
              <>
                <span className="text-zinc-500">{marcados.size} marcado(s)</span>
                <span className="inline-flex items-center gap-1.5 flex-wrap" data-testid="fichas-masivo">
                  <Boton tamano="sm" variante="primario" disabled={masivo} onClick={() => void masivoCumple(true)} data-testid="masivo-cumple-si">Sí cumple</Boton>
                  <Boton tamano="sm" disabled={masivo} onClick={() => void masivoCumple(false)} data-testid="masivo-cumple-no">No cumple</Boton>
                  <Boton tamano="sm" variante="fantasma" disabled={masivo} onClick={() => void masivoCumple(null)}>Quitar respuesta</Boton>
                  <span aria-hidden className="w-px h-5 bg-linea mx-0.5" />
                  <Boton tamano="sm" disabled={masivo} onClick={() => void masivoExigencia('ESPECIFICACION')} data-testid="masivo-generico">Marcar genérico</Boton>
                  <Boton tamano="sm" disabled={masivo} onClick={() => void masivoExigencia('FICHA')} data-testid="masivo-ficha">Exigir ficha</Boton>
                  <Boton tamano="sm" disabled={masivo} onClick={() => void masivoComparar()} data-testid="masivo-comparar" icono={masivo ? <Loader2 size={13} className="animate-spin" /> : undefined}>Comparar con las bases</Boton>
                  <span aria-hidden className="w-px h-5 bg-linea mx-0.5" />
                </span>
                <Boton tamano="sm" onClick={() => setIncidenciaDe(panel.productos.filter(x => marcados.has(x.productoId)))} data-testid="fichas-incidencia-varios" icono={<Alerta size={14} />}>Crear incidencias de los marcados</Boton>
                <button type="button" onClick={() => setMarcados(new Set())} className="font-semibold text-zinc-500 hover:text-zinc-800">Quitar marcas</button>
              </>
            )}
          </div>
        )}
        {panel.productos.length > 0 && (
          <div className="mb-2 flex items-center gap-2">
            <input type="search" value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar ficha: nombre del archivo, producto, marca, modelo o proveedor…" aria-label="Buscar ficha" data-testid="fichas-buscador"
              className="w-full sm:w-[28rem] rounded-lg border border-linea bg-white px-3 py-1.5 text-[13px] text-tinta placeholder:text-tinta-3 outline-none focus-visible:ring-2 focus-visible:ring-amber-400 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-100" />
            {(busqueda.trim() || filtro) && <span className="text-[12px] text-tinta-2">{productosVisibles.length} de {panel.productos.length}</span>}
            {filtro && <button type="button" onClick={() => setFiltro(null)} data-testid="fichas-filtro-quitar" className="text-[12px] font-semibold text-zinc-500 hover:text-zinc-800">Ver todos</button>}
          </div>
        )}
        {busqueda.trim() && productosVisibles.length === 0 && <p className="text-[12.5px] text-zinc-400 py-2">Ninguna ficha coincide con «{busqueda.trim()}»{filtro ? ' en este grupo' : ''}.</p>}
        {!busqueda.trim() && filtro && productosVisibles.length === 0 && <p className="text-[12.5px] text-zinc-400 py-2">Ya no quedan productos en este grupo.</p>}
        <div className="space-y-2">
          {productosVisibles.map(p => {
            const est = estadoProducto(p);
            const abierta = abiertas.has(p.productoId);
            const conFichas = opcionesDeCompra(p).filter(o => o.fichas.length > 0);
            return (
              <div key={p.productoId} className="rounded-xl border border-linea bg-white shadow-tarjeta overflow-hidden dark:bg-slate-900 dark:border-slate-800" data-testid={`ficha-producto-${p.productoId}`}>
                <div className="px-3 py-2.5 flex items-center gap-3 flex-wrap">
                  {puedeOperar && <input type="checkbox" checked={marcados.has(p.productoId)} onChange={e => setMarcados(s => { const n = new Set(s); if (e.target.checked) n.add(p.productoId); else n.delete(p.productoId); return n; })} aria-label={`Marcar ${p.descripcion}`} data-testid={`ficha-marcar-${p.productoId}`} className="w-4 h-4 accent-amber-600 flex-shrink-0" />}
                  <button type="button" onClick={() => setAbiertas(s => { const n = new Set(s); if (n.has(p.productoId)) n.delete(p.productoId); else n.add(p.productoId); return n; })} className="flex items-center gap-2 min-w-0 flex-1 text-left">
                    <Chevron size={16} className={`text-zinc-400 transition-transform flex-shrink-0 ${abierta ? 'rotate-180' : ''}`} />
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-semibold text-zinc-900 truncate">{p.descripcion} <span className="font-normal text-zinc-400">· {p.cantidad ?? '?'} un.</span></span>
                      <span className="block text-[11.5px] text-zinc-500 truncate">
                        {p.cotizados.length ? `Cotizado por ${p.cotizados.map(c => c.proveedor).join(', ')}` : 'Sin cotización todavía'}
                        {conFichas.length ? ` · con ficha (${conFichas.reduce((n, o) => n + o.fichas.length, 0)})` : ' · sin ficha'}
                        {conFichas.length > 1 && est === 'CUMPLE' ? ` · cumple: ${conFichas.filter(o => o.tecnico.estado === 'CUMPLE').map(o => `${nombreOpcion(o)}${o.proveedor ? ` (${o.proveedor})` : ''}`).join(', ')}` : ''}
                        {(() => { const ajenas = p.opciones.filter(o => !opcionesDeCompra(p).includes(o) && o.fichas.length > 0); return ajenas.length ? ` · ${ajenas.length} ficha(s) de un proveedor que no cotizó: revisa el proveedor` : ''; })()}
                      </span>
                    </span>
                  </button>
                  <span className="text-[11.5px] px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 whitespace-nowrap" data-testid={`ficha-exigencia-${p.productoId}`}
                    title={p.exigencia.sugerida ? 'Lo propone el sistema según lo que piden las bases. Ábrelo para cambiarlo.' : `Lo definió ${p.exigencia.por ?? 'una persona'}.`}>
                    {p.exigencia.tipo === 'FICHA' ? 'Ficha obligatoria' : 'Genérico · especificación'}
                  </span>
                  {est ? <Insignia estado={est} /> : <span className="text-[12px] font-medium text-tinta-3">{p.exigencia.tipo === 'FICHA' ? 'Sin ficha' : 'Sin especificación'}</span>}
                  {p.faltaParaAprobar
                    ? <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap" title={p.faltaParaAprobar} data-testid={`ficha-falta-${p.productoId}`}>Falta</span>
                    : <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap" data-testid={`ficha-lista-${p.productoId}`}>Listo</span>}
                  {puedeOperar && conFichas.length > 0 && (
                    <Boton tamano="sm" onClick={() => comparar(p)} disabled={comparando.has(p.productoId)} data-testid={`ficha-comparar-${p.productoId}`}
                      icono={comparando.has(p.productoId) ? <Loader2 size={13} className="animate-spin" /> : <Chispa size={14} />}>
                      {est && est !== 'NO_CORRIDO' ? 'Comparar de nuevo' : 'Comparar'}
                    </Boton>
                  )}
                </div>
                {abierta && (
                  <div className="border-t border-linea/80 dark:border-slate-800 px-4 py-3 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
                    <div className="flex items-center gap-2 flex-wrap text-[12.5px]" data-testid={`exigencia-${p.productoId}`}>
                      <span className="text-zinc-600">Para mandar a aprobar se exige:</span>
                      {(['FICHA', 'ESPECIFICACION'] as const).map(t => (
                        <button key={t} type="button" disabled={!puedeOperar} onClick={() => p.exigencia.tipo !== t && void cambiarExigencia(p, t)} aria-pressed={p.exigencia.tipo === t} data-testid={`exigencia-${t.toLowerCase()}-${p.productoId}`}
                          className={`px-2.5 py-1 rounded-full border font-semibold ${p.exigencia.tipo === t ? 'border-marca bg-marca-suave text-marca' : 'border-zinc-200 bg-white text-zinc-500 enabled:hover:border-zinc-300'}`}>
                          {t === 'FICHA' ? 'Ficha técnica obligatoria' : 'Basta la especificación a mano'}
                        </button>
                      ))}
                      {p.exigencia.sugerida && <span className="text-zinc-400">(sugerido por lo que piden las bases)</span>}
                    </div>
                    {p.exigencia.tipo === 'ESPECIFICACION' && (
                      <div className="rounded-lg border border-linea bg-white dark:bg-slate-900 dark:border-slate-800 px-3 py-2.5 space-y-2" data-testid={`cumple-generico-${p.productoId}`}>
                        <p className="text-[13px] font-medium text-tinta dark:text-slate-100">¿Este producto cumple lo que piden las bases?</p>
                        {p.requisitosBase.length > 0 && (
                          <ul className="text-xs text-tinta-2 dark:text-slate-400 list-disc pl-4 space-y-0.5">
                            {p.requisitosBase.slice(0, 6).map(r => <li key={r.n}>{r.texto}</li>)}
                            {p.requisitosBase.length > 6 && <li>y {p.requisitosBase.length - 6} más (ábrelos al escribir la especificación)</li>}
                          </ul>
                        )}
                        <div className="flex items-center gap-2 flex-wrap">
                          <Boton tamano="sm" variante={p.confirmacion?.cumple === true ? 'primario' : 'secundario'} disabled={!puedeOperar} aria-pressed={p.confirmacion?.cumple === true} data-testid={`cumple-si-${p.productoId}`} onClick={() => void confirmarCumple(p, true)}>Sí, cumple</Boton>
                          <Boton tamano="sm" variante={p.confirmacion?.cumple === false ? 'peligro' : 'secundario'} disabled={!puedeOperar} aria-pressed={p.confirmacion?.cumple === false} data-testid={`cumple-no-${p.productoId}`} onClick={() => void confirmarCumple(p, false)}>No cumple</Boton>
                          {p.confirmacion && <Boton tamano="sm" variante="fantasma" disabled={!puedeOperar} onClick={() => void confirmarCumple(p, null)}>Quitar</Boton>}
                          <span className="text-xs text-tinta-2 dark:text-slate-400">{p.confirmacion ? `Lo marcó ${p.confirmacion.por ?? 'una persona'}.` : 'O sube la ficha del proveedor, abajo.'}</span>
                        </div>
                      </div>
                    )}
                    {p.faltaParaAprobar && <p className="text-[12.5px] text-rose-700 font-medium">Falta: {p.faltaParaAprobar}.</p>}
                    <div className="flex items-center gap-2 flex-wrap">
                      {puedeOperar && (
                        <Boton tamano="sm" onClick={() => { setDestino(p); subirRef.current?.click(); }} disabled={subiendoA === p.productoId} data-testid={`ficha-subir-${p.productoId}`}
                          title="Sube otra ficha técnica de este producto: se compara con las bases y se muestra cuál cumple más."
                          icono={subiendoA === p.productoId ? <Loader2 size={13} className="animate-spin" /> : <Upload size={14} />}>{conFichas.length > 0 ? 'Subir otra ficha' : 'Subir ficha'}</Boton>
                      )}
                      {puedeOperar && (
                        <Boton tamano="sm" variante={p.exigencia.tipo === 'FICHA' && conFichas.length === 0 ? 'primario' : 'secundario'} onClick={() => setManual({ p, marca: '', modelo: '', texto: '', valores: p.requisitosBase.map(() => '') })} disabled={subiendoA === p.productoId} data-testid={`ficha-manual-${p.productoId}`}
                          title="Si no tienes la ficha del proveedor, escribe tú las características del producto: se guardan como su ficha y se comparan con las bases."
                          icono={<Doc size={14} />}>{p.exigencia.tipo === 'ESPECIFICACION' ? 'Escribir especificación' : conFichas.length === 0 ? 'No tengo la ficha: completarla a mano' : 'Completar a mano'}</Boton>
                      )}
                      {puedeOperar && (
                        <Boton tamano="sm" variante="fantasma" onClick={() => setIncidenciaDe([p])} data-testid={`ficha-incidencia-${p.productoId}`}
                          title="Levanta una o más incidencias de este ítem: quedan como tareas de la licitación y se avisa a los encargados."
                          icono={<Alerta size={14} />}>Incidencias</Boton>
                      )}
                      <div className="ml-auto min-w-0 max-w-full"><LinksProducto links={linksCosteo[p.productoId]?.links} /></div>
                    </div>
                    {(() => {
                      // Lo que se va a comprar: modelos con ficha o de un proveedor cotizado. El resto (links de tiendas, comparación de precios del Auditor) va aparte.
                      const nombres = p.cotizados.map(c => c.proveedor);
                      const relevantes = opcionesDeCompra(p);
                      const otras = p.opciones.filter(o => !relevantes.includes(o));
                      // La tabla de comparación ya trae cada requisito de las bases: con comparación no se repite la lista de arriba.
                      const hayComparacion = relevantes.some(o => !o.tecnico.sinFicha && !!o.tecnico.resumen && o.tecnico.filas.length > 0);
                      return (
                        <>
                          {!hayComparacion && <div className="rounded-lg border border-teal-200 bg-teal-50/50 px-3 py-2.5" data-testid={`bases-${p.productoId}`}>
                            <p className="text-[12px] font-semibold text-teal-900">Lo que piden las bases para este producto{p.requisitosBase.length > 0 ? ` (${p.requisitosBase.length})` : ''}</p>
                            {p.requisitosBase.length === 0
                              ? <p className="text-[12px] text-zinc-500 mt-1">No hay requisitos técnicos de las bases cargados para este producto.</p>
                              : (
                                <ol className="mt-1.5 space-y-1">
                                  {p.requisitosBase.map(r => (
                                    <li key={r.n} className="flex gap-2 text-[12.5px] text-zinc-800 leading-snug">
                                      <span className="text-zinc-400 tabular-nums w-5 text-right flex-shrink-0">{r.n}.</span>
                                      <span>{r.texto}</span>
                                    </li>
                                  ))}
                                </ol>
                              )}
                          </div>}
                          <RankingFichas opciones={relevantes} />
                          {relevantes.length === 0 &&<p className="text-[12.5px] text-zinc-500">Todavía no hay fichas ni opciones de los proveedores cotizados. Sube la ficha del modelo que se va a comprar.</p>}
                          {relevantes.map(o => <OpcionFila key={o.opcionId} o={o} cotizados={nombres} puedeOperar={puedeOperar} onProveedor={cambiarProveedor} onQuitar={quitarModelo} onQuitarFicha={quitarFicha} onComplementar={complementar} onMover={(op, pid) => mover(op.opcionId, pid)} productosDestino={panel.productos.filter(x => x.productoId !== p.productoId)} />)}
                          {otras.length > 0 && (
                            <details open={otras.some(o => o.fichas.length > 0)} className="rounded-lg border border-zinc-200 bg-white">
                              <summary className="cursor-pointer px-3 py-2 text-[12px] font-semibold text-zinc-500 hover:text-zinc-800">Modelos con proveedor que no cotizó este producto ({otras.length}): no cuentan como lo que se compra hasta que cambies el proveedor</summary>
                              <div className="p-2 space-y-2">{otras.map(o => <OpcionFila key={o.opcionId} o={o} cotizados={nombres} puedeOperar={puedeOperar} onProveedor={cambiarProveedor} onQuitar={quitarModelo} onQuitarFicha={quitarFicha} onComplementar={complementar} onMover={(op, pid) => mover(op.opcionId, pid)} productosDestino={panel.productos.filter(x => x.productoId !== p.productoId)} />)}</div>
                            </details>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <p className="text-[11.5px] text-zinc-400">Solo la ficha técnica sirve para juzgar si un producto cumple, no la cotización. Aquí solo cuentan las fichas subidas en este paso; no modifican las del Auditor.</p>

      <input ref={subirRef} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.txt,.md,.csv" data-testid="ficha-input-producto"
        onChange={e => { const fl = e.target.files ? Array.from(e.target.files) : []; const d = destino; e.target.value = ''; if (fl.length && d) void subirParaProducto(d, fl); }} />
      <DocumentViewerModal doc={visor} onClose={() => setVisor(null)} lista={subidas.map(d => ({ nombre: d.nombre, url: d.url }))} onElegir={setVisor} />
      <IncidenciaFichaModal negocioId={negocioId} productos={incidenciaDe} onClose={() => setIncidenciaDe([])} onCreada={() => { setIncidenciaDe([]); setMarcados(new Set()); void recargarCompras(); }} />

      {/* Modal: confirmar eliminación de fichas */}
      {porEliminar && (
        <div className="fixed inset-0 z-[95] bg-black/50 flex items-center justify-center p-4" role="alertdialog" aria-modal="true" onClick={() => { if (!eliminando) setPorEliminar(null); }}>
          <div className="bg-white rounded-xl shadow-flotante w-full max-w-md" onClick={e => e.stopPropagation()}>
            <div className="px-5 pt-4 pb-3">
              <p className="text-[15px] font-semibold text-zinc-900">{porEliminar.length === 1 ? '¿Eliminar esta ficha?' : `¿Eliminar las ${porEliminar.length} fichas?`}</p>
              <p className="mt-2 text-[13px] text-zinc-600">{porEliminar.length === 1 ? `«${porEliminar[0].nombre}» sale` : 'Salen'} de todos los productos y de la comparación con las bases. Las cotizaciones no se tocan. Para recuperar una ficha hay que subirla de nuevo.</p>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-zinc-200">
              <button type="button" autoFocus disabled={eliminando} onClick={() => setPorEliminar(null)} className="px-3 py-1.5 text-[13px] font-semibold text-zinc-700 hover:text-zinc-950">Cancelar</button>
              <button type="button" disabled={eliminando} onClick={eliminarSubidas} data-testid="fichas-eliminar-confirmar" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50">{eliminando && <Loader2 size={13} className="animate-spin" />} Eliminar</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: confirmar ficha sin marca ni modelo */}
      {confirmaSinMarca && (
        <div className="fixed inset-0 z-[95] bg-black/50 flex items-center justify-center p-4" role="alertdialog" aria-modal="true" onClick={() => confirmaSinMarca.responder(false)}>
          <div className="bg-white rounded-xl shadow-flotante w-full max-w-md" onClick={e => e.stopPropagation()}>
            <div className="px-5 pt-4 pb-3">
              <p className="text-[15px] font-semibold text-zinc-900">La ficha no dice la marca ni el modelo</p>
              <p className="mt-2 text-[13px] text-zinc-600">«{confirmaSinMarca.documento}» no trae marca ni modelo del producto. Si es la ficha del producto que se va a comprar, puedes asignarla igual: el nombre del producto hará de modelo. Si es la propuesta técnica de la oferta, cancela y descártala.</p>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-zinc-200">
              <button type="button" onClick={() => confirmaSinMarca.responder(false)} className="px-3 py-1.5 text-[13px] font-semibold text-zinc-700 hover:text-zinc-950">Cancelar</button>
              <button type="button" autoFocus onClick={() => confirmaSinMarca.responder(true)} className="px-3 py-1.5 rounded-lg text-[13px] font-semibold text-white bg-teal-700 hover:bg-teal-800">Asignar igual</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: completar la ficha de un producto a mano */}
      {manual && (
        <div className="fixed inset-0 z-[90] bg-black/50 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" onClick={() => setManual(null)}>
          <div className="bg-white rounded-xl shadow-flotante w-full max-w-2xl my-10" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-zinc-200">
              <p className="text-[14px] font-semibold text-zinc-800">Completar a mano: {manual.p.descripcion}</p>
              <button onClick={() => setManual(null)} aria-label="Cerrar" className="text-zinc-500 hover:text-zinc-900"><X size={18} /></button>
            </div>
            <div className="p-4 space-y-3">
              {manual.p.requisitosBase.length > 0
                ? <p className="text-[12px] text-zinc-500">Escribe, para cada cosa que piden las bases, lo que vas a ofertar (por ejemplo «Largo total mínimo 90 mm» → «93 mm»). Se guarda como su ficha y se compara con las bases. Todos los datos son obligatorios.</p>
                : <p className="text-[12px] text-zinc-500">Escribe las características del producto que vas a ofertar, una por línea (por ejemplo «Capacidad de soporte: 150 kg»). Se guarda como su ficha y se compara con lo que piden las bases.</p>}
              <div className="grid grid-cols-2 gap-2">
                <input value={manual.marca} onChange={e => setManual(m => m && { ...m, marca: e.target.value })} placeholder="Marca (si la tiene)" data-testid="ficha-manual-marca" className="text-[13px] border border-zinc-200 rounded-lg px-2.5 py-2 outline-none focus:ring-1 focus:ring-teal-500" />
                <input value={manual.modelo} onChange={e => setManual(m => m && { ...m, modelo: e.target.value })} placeholder="Modelo (si lo tiene)" data-testid="ficha-manual-modelo" className="text-[13px] border border-zinc-200 rounded-lg px-2.5 py-2 outline-none focus:ring-1 focus:ring-teal-500" />
              </div>
              {manual.p.requisitosBase.length > 0
                ? (
                  <div className="space-y-2 max-h-[48vh] overflow-y-auto pr-1" data-testid="ficha-manual-requisitos">
                    {manual.p.requisitosBase.map((r, i) => (
                      <label key={r.n} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2 items-center">
                        <span className="text-[12.5px] text-zinc-700 leading-snug"><span className="text-zinc-400 tabular-nums mr-1">{r.n}.</span>{r.texto}</span>
                        <input value={manual.valores[i] ?? ''} onChange={e => setManual(m => m && { ...m, valores: m.valores.map((v, j) => j === i ? e.target.value : v) })} placeholder="Lo que ofertas" data-testid={`ficha-manual-valor-${i}`}
                          className="text-[13px] border border-zinc-200 rounded-lg px-2.5 py-2 outline-none focus:ring-1 focus:ring-teal-500" />
                      </label>
                    ))}
                  </div>
                )
                : <textarea value={manual.texto} onChange={e => setManual(m => m && { ...m, texto: e.target.value })} rows={10} data-testid="ficha-manual-texto" placeholder={'Material: cuero sintético PVC lavable\nRelleno: espuma de alta densidad\nCapacidad de soporte: 150 kg\n…'} className="w-full text-[13px] border border-zinc-200 rounded-lg px-2.5 py-2 outline-none focus:ring-1 focus:ring-teal-500" />}
              <div className="flex items-center justify-end gap-3">
                {manual.p.requisitosBase.length > 0 && <span className="mr-auto text-[12px] text-zinc-500">{manual.valores.filter(v => v.trim()).length} de {manual.p.requisitosBase.length} completos</span>}
                <button onClick={() => setManual(null)} className="text-[13px] text-zinc-500 hover:text-zinc-800">Cancelar</button>
                <button onClick={enviarManual} disabled={manual.p.requisitosBase.length > 0 ? manual.valores.some(v => v.trim().length < 1) : manual.texto.trim().length < 20} data-testid="ficha-manual-guardar" className="text-[13px] font-semibold text-white bg-marca hover:bg-marca-fuerte disabled:opacity-50 px-4 py-2 rounded-lg">Guardar como ficha</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: pegar texto */}
      {pegando && (
        <div className="fixed inset-0 z-[90] bg-black/50 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" onClick={() => setPegando(null)}>
          <div className="bg-white rounded-xl shadow-flotante w-full max-w-xl my-10" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-zinc-200">
              <p className="text-[14px] font-semibold text-zinc-800">Pegar una ficha técnica como texto</p>
              <button onClick={() => setPegando(null)} aria-label="Cerrar" className="text-zinc-500 hover:text-zinc-900"><X size={18} /></button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-[12px] text-zinc-500">Copia las especificaciones desde la web del fabricante o de un correo. Incluye la marca y el modelo para que el sistema identifique el producto.</p>
              <input value={pegando.nombre} onChange={e => setPegando(p => p && { ...p, nombre: e.target.value })} placeholder="Nombre (ej. Samsung UN55U8000 especificaciones)" className="w-full text-[13px] border border-zinc-200 rounded-lg px-2.5 py-2 outline-none focus:ring-1 focus:ring-teal-500" />
              <textarea value={pegando.texto} onChange={e => setPegando(p => p && { ...p, texto: e.target.value })} rows={10} placeholder="Pega aquí el texto de la ficha…" className="w-full text-[13px] border border-zinc-200 rounded-lg px-2.5 py-2 outline-none focus:ring-1 focus:ring-teal-500 font-mono" />
              <div className="flex items-center justify-end gap-3">
                <button onClick={() => setPegando(null)} className="text-[13px] text-zinc-500 hover:text-zinc-800">Cancelar</button>
                <button onClick={enviarTexto} disabled={pegando.texto.trim().length < 40} className="text-[13px] font-semibold text-white bg-marca hover:bg-marca-fuerte disabled:opacity-50 px-4 py-2 rounded-lg">Procesar texto</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: traer del proyecto */}
      {proyecto !== null && (
        <div className="fixed inset-0 z-[90] bg-black/50 flex items-start justify-center overflow-y-auto p-4" onClick={() => setProyecto(null)}>
          <div className="bg-white rounded-xl shadow-flotante w-full max-w-xl my-10" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-zinc-200">
              <p className="text-[14px] font-semibold text-zinc-800">Traer fichas del proyecto</p>
              <button onClick={() => setProyecto(null)} aria-label="Cerrar" className="text-zinc-500 hover:text-zinc-900"><X size={18} /></button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-[12px] text-zinc-500">Documentos del proyecto que parecen fichas técnicas (por su nombre). Usa el ojo para verlos antes de marcarlos. Los anexos, cotizaciones y comprobantes no se muestran aquí.</p>
              {(() => {
                const fichas = proyecto.filter(d => d.parece);
                const otros = proyecto.filter(d => !d.parece);
                const fila = (d: DocProyecto) => (

                  <li key={d.url} className="px-3 py-2 flex items-center gap-2 text-[12.5px]">
                    <input type="checkbox" checked={elegidos.has(d.url)} onChange={e => setElegidos(s => { const n = new Set(s); if (e.target.checked) n.add(d.url); else n.delete(d.url); return n; })} />
                    <Doc size={14} className="text-zinc-400 flex-shrink-0" />
                    <span className="truncate flex-1">{d.nombre}</span>
                    {d.yaLeido && <span className="text-[10.5px] font-semibold text-emerald-700">ya leída</span>}
                    <button type="button" onClick={() => setVisor({ nombre: d.nombre, url: d.url })} title="Ver el documento antes de elegir" aria-label={`Ver ${d.nombre}`} data-testid="fichas-proyecto-ver"
                      className="p-1 rounded-md text-zinc-500 hover:text-teal-700 hover:bg-zinc-100 flex-shrink-0"><Eye size={15} /></button>
                  </li>
                );
                return (
                  <>
                    <ul className="max-h-[320px] overflow-y-auto divide-y divide-zinc-100 rounded-lg border border-zinc-100">
                      {fichas.length === 0 && <li className="px-3 py-3 text-[12.5px] text-zinc-400">Ningún documento del proyecto parece una ficha técnica por su nombre.</li>}
                      {fichas.map(fila)}
                    </ul>
                    {otros.length > 0 && (
                      <div>
                        <button type="button" onClick={() => setVerOtros(v => !v)} className="text-[12px] font-semibold text-zinc-500 hover:text-zinc-800">{verOtros ? 'Ocultar' : 'Mostrar'} otros documentos del proyecto ({otros.length}): anexos, cotizaciones, comprobantes…</button>
                        {verOtros && <ul className="mt-1 max-h-[220px] overflow-y-auto divide-y divide-zinc-100 rounded-lg border border-zinc-100 opacity-80">{otros.map(fila)}</ul>}
                      </div>
                    )}
                  </>
                );
              })()}
              <div className="flex items-center justify-end gap-3">
                <button onClick={() => setProyecto(null)} className="text-[13px] text-zinc-500 hover:text-zinc-800">Cancelar</button>
                <button onClick={traerDelProyecto} disabled={elegidos.size === 0} className="text-[13px] font-semibold text-white bg-marca hover:bg-marca-fuerte disabled:opacity-50 px-4 py-2 rounded-lg">Procesar {elegidos.size || ''} ficha(s)</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface LecturaProyecto {
  fase: 'inactiva' | 'leyendo' | 'comparando' | 'lista'; total: number; hechos: number; actual: string | null;
  asignadas: number; porAsignar: number; soloPrecio: number; yaLeidas: number; comparar: { total: number; hechos: number };
  errores: Array<{ nombre: string; error: string }>;
}

/** Avance (y resumen final) de «Leer todo el proyecto». */
function AvanceLectura({ l }: { l: LecturaProyecto }) {
  const activa = l.fase === 'leyendo' || l.fase === 'comparando';
  const pct = l.fase === 'leyendo' ? (l.total ? Math.round(100 * l.hechos / l.total) : 0) : l.fase === 'comparando' ? (l.comparar.total ? Math.round(100 * l.comparar.hechos / l.comparar.total) : 100) : 100;
  const [verErrores, setVerErrores] = useState(false);
  return (
    <section className="rounded-xl border border-linea bg-white shadow-tarjeta px-4 py-3 space-y-2 dark:bg-slate-900 dark:border-slate-800" data-testid="fichas-avance-lectura">
      <div className="flex items-center gap-2 flex-wrap">
        <h3 className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100">
          {l.fase === 'leyendo' ? `Leyendo el proyecto · ${l.hechos} de ${l.total}` : l.fase === 'comparando' ? `Comparando con las bases · ${l.comparar.hechos} de ${l.comparar.total}` : 'Lectura del proyecto terminada'}
        </h3>
        {activa && <Loader2 size={14} className="animate-spin text-slate-400" />}
      </div>
      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-marca transition-all duration-300" style={{ width: `${pct}%` }} /></div>
      {activa && l.actual && <p className="text-xs text-tinta-2 dark:text-slate-400 truncate">{l.actual}</p>}
      <p className="text-xs text-tinta-2 dark:text-slate-400">
        {l.asignadas} asignadas a su producto · {l.porAsignar} por asignar (te las pregunto abajo) · {l.soloPrecio} sirven solo para el precio{l.yaLeidas ? ` · ${l.yaLeidas} ya estaban leídas` : ''}
        {l.errores.length > 0 && <> · <button type="button" className="font-medium text-rose-700 hover:underline" onClick={() => setVerErrores(v => !v)}>{l.errores.length} con problema</button></>}
      </p>
      {verErrores && (
        <ul className="text-xs text-tinta-2 dark:text-slate-400 space-y-0.5 max-h-40 overflow-y-auto">
          {l.errores.map((e, i) => <li key={i} className="truncate" title={e.error}><span className="font-medium text-tinta dark:text-slate-200">{e.nombre}</span> — {e.error}</li>)}
        </ul>
      )}
    </section>
  );
}

interface FichaSubida { nombre: string; url: string; estado: string; color: string; producto: string | null }
const extension = (nombre: string) => (nombre.match(/\.([a-z0-9]{2,4})$/i)?.[1] || 'doc').toUpperCase();
const sinExtension = (nombre: string) => nombre.replace(/\.[a-z0-9]{2,4}$/i, '');
const VISIBLES = 6;

/** Documentos subidos: una lista densa (una línea por ficha) con Ver, Descargar y Eliminar. Plegada muestra pocas; desplegada, con su propio scroll. */
function FichasSubidas({ subidas, onVer, onDescargarTodas, onEliminar }: { subidas: FichaSubida[]; onVer: (d: VisorDoc) => void; onDescargarTodas: () => Promise<void>; onEliminar?: (docs: FichaSubida[]) => void }) {
  const [todas, setTodas] = useState(false);
  const [bajando, setBajando] = useState(false);
  const mostradas = todas ? subidas : subidas.slice(0, VISIBLES);
  const iconoBtn = 'inline-flex items-center justify-center h-8 w-8 rounded-lg transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-marca/60 outline-none';
  return (
    <section className="@container" data-testid="fichas-subidas">
      <div className="flex items-center gap-3 flex-wrap mb-2">
        <h3 className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100">Fichas subidas <span className="ml-1 text-xs font-semibold tabular-nums text-tinta-3">{subidas.length}</span></h3>
        <div className="ml-auto flex items-center gap-1.5">
          <Boton tamano="sm" variante="fantasma" data-testid="fichas-descargar-todas" disabled={bajando} icono={bajando ? <Loader2 size={14} className="animate-spin" /> : <Descarga size={14} />}
            onClick={async () => { setBajando(true); await onDescargarTodas(); setBajando(false); }}>Descargar todas</Boton>
          {onEliminar && <Boton tamano="sm" variante="fantasma" data-testid="fichas-eliminar-todas" className="!text-rose-700" icono={<Basura size={14} />} onClick={() => onEliminar(subidas)}>Eliminar todas</Boton>}
        </div>
      </div>
      <ul className={`rounded-xl border border-linea bg-white shadow-tarjeta divide-y divide-linea/80 dark:bg-slate-900 dark:border-slate-800 dark:divide-slate-800 ${todas ? 'max-h-[22rem] overflow-y-auto' : ''}`}>
        {mostradas.map(d => (
          <li key={d.url} className="pl-3 pr-1.5 py-1.5 flex items-center gap-2.5 min-h-11">
            <span className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 text-[9.5px] font-semibold text-tinta-2 dark:text-slate-300 flex items-center justify-center flex-shrink-0">{extension(d.nombre)}</span>
            <p title={d.nombre} className="min-w-0 flex-1 text-[13px] text-tinta dark:text-slate-100 truncate">
              <span className="font-medium">{sinExtension(d.nombre)}</span>
              {d.producto && <span className="text-tinta-2 dark:text-slate-400"> · {d.producto}</span>}
            </p>
            <span className="hidden @xl:inline text-xs text-tinta-2 dark:text-slate-400"><Estado color={d.color}>{d.estado}</Estado></span>
            <button type="button" onClick={() => onVer({ nombre: d.nombre, url: d.url })} title="Ver" aria-label={`Ver ${d.nombre}`} className={`${iconoBtn} text-tinta-2 hover:bg-slate-100 hover:text-tinta dark:text-slate-300 dark:hover:bg-slate-800`}><Eye size={16} stroke={1.75} /></button>
            <a href={urlDescarga(d.url)} download={d.nombre} title="Descargar" aria-label={`Descargar ${d.nombre}`} className={`${iconoBtn} text-tinta-2 hover:bg-slate-100 hover:text-tinta dark:text-slate-300 dark:hover:bg-slate-800`}><Descarga size={16} stroke={1.75} /></a>
            {onEliminar && <button type="button" onClick={() => onEliminar([d])} title="Eliminar" aria-label={`Eliminar ${d.nombre}`} data-testid="ficha-eliminar" className={`${iconoBtn} text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40`}><Basura size={16} stroke={1.75} /></button>}
          </li>
        ))}
      </ul>
      {subidas.length > VISIBLES && (
        <div className="mt-1.5 flex justify-center">
          <Boton tamano="sm" variante="fantasma" onClick={() => setTodas(v => !v)}>{todas ? 'Mostrar menos' : `Ver las ${subidas.length} fichas`}</Boton>
        </div>
      )}
    </section>
  );
}

const normBusqueda = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Elige el producto escribiendo (con 100 o más productos una lista desplegable sola no sirve). Lo sugerido sale primero. */
function SelectorProducto({ productos, valor, sugerido, onCambio, disabled }: { productos: ProductoFichasDTO[]; valor: number; sugerido: number | null; onCambio: (id: number) => void; disabled?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState('');
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => { if (!raiz.current?.contains(e.target as Node)) { setAbierto(false); setQ(''); } };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [abierto]);
  const etiqueta = (p: ProductoFichasDTO) => `${p.lineaReal != null ? `L${p.lineaReal} · ` : ''}${p.descripcion}`;
  const actual = productos.find(p => p.productoId === valor);
  const palabras = normBusqueda(q).split(/\s+/).filter(Boolean);
  const lista = productos
    .filter(p => palabras.every(w => normBusqueda(etiqueta(p)).includes(w)))
    .sort((a, b) => Number(b.productoId === sugerido) - Number(a.productoId === sugerido));
  const elegir = (id: number) => { onCambio(id); setAbierto(false); setQ(''); };
  return (
    <div ref={raiz} className="relative min-w-0">
      <input
        value={abierto ? q : (actual ? etiqueta(actual) : '')} disabled={disabled}
        onFocus={() => setAbierto(true)} onChange={e => { setQ(e.target.value); setAbierto(true); }}
        onKeyDown={e => { if (e.key === 'Escape') { setAbierto(false); setQ(''); } if (e.key === 'Enter' && lista[0]) elegir(lista[0].productoId); }}
        placeholder="Buscar producto…" aria-label="Producto de la ficha" title={actual ? etiqueta(actual) : undefined}
        className="w-full h-8 rounded-lg border border-linea bg-white px-2.5 text-[13px] text-tinta outline-none focus:ring-2 focus:ring-marca/60 disabled:opacity-60 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100" />
      {abierto && (
        <ul className="absolute z-30 left-0 right-0 mt-1 max-h-60 overflow-y-auto rounded-lg border border-linea bg-white shadow-flotante py-1 dark:bg-slate-900 dark:border-slate-700" role="listbox">
          {lista.length === 0 && <li className="px-3 py-2 text-xs text-tinta-2">Ningún producto coincide con «{q}».</li>}
          {lista.slice(0, 60).map(p => (
            <li key={p.productoId}>
              <button type="button" role="option" aria-selected={p.productoId === valor} onMouseDown={e => e.preventDefault()} onClick={() => elegir(p.productoId)}
                className="w-full text-left px-3 py-1.5 text-[13px] hover:bg-slate-50 dark:hover:bg-slate-800 flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-tinta dark:text-slate-100">{etiqueta(p)}</span>
                {p.productoId === sugerido && <span className="text-[11px] font-medium text-marca flex-shrink-0">Sugerido</span>}
                {p.opciones.some(o => o.fichas.length > 0) && <span className="text-[11px] text-tinta-3 flex-shrink-0">ya tiene ficha</span>}
              </button>
            </li>
          ))}
          {lista.length > 60 && <li className="px-3 py-1.5 text-[11px] text-tinta-3">Hay {lista.length - 60} más: escribe para acotar.</li>}
        </ul>
      )}
    </div>
  );
}

/** Qué tan segura está la sugerencia: tres barritas (llenas según el nivel) + texto. Nunca solo color. */
function NivelConfianza({ nivel }: { nivel?: string }) {
  const n = nivel === 'alta' ? 3 : nivel === 'media' ? 2 : 1;
  const color = n === 3 ? VERDE : n === 2 ? AMBAR : GRIS;
  const texto = n === 3 ? 'Confianza alta' : n === 2 ? 'Confianza media' : 'Confianza baja';
  return (
    <span className="inline-flex items-center gap-1.5 flex-shrink-0 font-medium text-tinta dark:text-slate-200" title={`${texto}: ${n === 3 ? 'casi seguro que es este producto' : n === 2 ? 'probable, revísalo antes de asignar' : 'dudosa, confirma que sea este producto'}`}>
      <span aria-hidden className="inline-flex items-end gap-0.5 h-3">
        {[1, 2, 3].map(i => <span key={i} className="w-1 rounded-sm" style={{ height: `${4 + i * 3}px`, backgroundColor: i <= n ? color : '#cbd5e1' }} />)}
      </span>
      {texto}
    </span>
  );
}

/** Por asignar: agrupado por documento (una cotización trae decenas de productos), con la sugerencia ya puesta y un clic para asignar. */
function PendientesPanel({ negocioId, onRecargar, panel, puedeOperar, onAsignar, onDescartar, onAsignarSugeridas, asignandoSug, onDescartarSinCoincidencia }: {
  negocioId: number; onRecargar: () => Promise<void>; panel: PanelFichasDTO; puedeOperar: boolean;
  onAsignar: (extraccionId: number, idx: number, productoCompraId: number, proveedor: string, sinMarca?: boolean) => Promise<void>;
  onDescartar: (extraccionId: number) => Promise<void>;
  onAsignarSugeridas: () => Promise<void>; asignandoSug: boolean;
  onDescartarSinCoincidencia: (docs: Array<{ extraccionId: number; documento: string; fichas: number }>) => Promise<void>;
}) {
  const grupos = (() => {
    const m = new Map<number, { extraccionId: number; documento: string; url: string | null; filas: PanelFichasDTO['pendientes'] }>();
    for (const f of panel.pendientes) {
      const g = m.get(f.extraccionId) ?? { extraccionId: f.extraccionId, documento: f.documento, url: f.url, filas: [] };
      g.filas.push(f); m.set(f.extraccionId, g);
    }
    const conSug = (g: { filas: PanelFichasDTO['pendientes'] }) => g.filas.filter(f => f.sugerencia?.productoCompraId).length;
    return [...m.values()].sort((a, b) => conSug(b) - conSug(a));
  })();
  const nSugeridas = panel.pendientes.filter(f => f.sugerencia?.productoCompraId && f.respuesta.luz !== 'rojo').length;
  // Documentos donde NINGUNA ficha tiene producto sugerido: descartarlos de una vez no pierde ninguna sugerencia.
  const sinCoincidencia = grupos.filter(g => !g.filas.some(f => f.sugerencia?.productoCompraId));
  const [abiertos, setAbiertos] = useState<Set<number>>(() => new Set(grupos.filter(g => g.filas.some(f => f.sugerencia?.productoCompraId) || grupos.length <= 2).map(g => g.extraccionId)));
  const alternar = (id: number) => setAbiertos(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <section className="rounded-xl border border-linea bg-white shadow-tarjeta dark:bg-slate-900 dark:border-slate-800" data-testid="fichas-pendientes">
      <div className="px-4 pt-3.5 pb-2.5 flex items-center gap-2 flex-wrap">
        <h3 className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-100"><Estado color={AMBAR}>Por asignar a un producto</Estado> <span className="ml-1 text-xs font-semibold tabular-nums text-tinta-3">{panel.pendientes.length}</span></h3>
        {puedeOperar && (
          <div className="ml-auto flex items-center gap-1.5 flex-wrap">
            {sinCoincidencia.length > 0 && (
              <Boton variante="fantasma" tamano="sm" data-testid="fichas-descartar-sin-coincidencia" icono={<Basura size={14} />}
                onClick={() => onDescartarSinCoincidencia(sinCoincidencia.map(g => ({ extraccionId: g.extraccionId, documento: g.documento, fichas: g.filas.length })))}>
                Descartar las que no calzan ({sinCoincidencia.reduce((n, g) => n + g.filas.length, 0)})
              </Boton>
            )}
            {nSugeridas > 0 && (
              <Boton variante="primario" tamano="sm" onClick={onAsignarSugeridas} disabled={asignandoSug} data-testid="fichas-asignar-sugeridas" icono={asignandoSug ? <Loader2 size={13} className="animate-spin" /> : undefined}>
                Asignar las sugeridas ({nSugeridas})
              </Boton>
            )}
          </div>
        )}
      </div>
      <p className="px-4 pb-2.5 text-xs text-tinta-2 dark:text-slate-400">El sistema asigna solo lo que reconoce con seguridad; esto es lo que quedó. Confirma la sugerencia o busca el producto. Si te equivocas se corrige desde el producto.</p>
      <div className="border-t border-linea/80 dark:border-slate-800 divide-y divide-linea/80 dark:divide-slate-800">
        {grupos.map(g => {
          const abierto = abiertos.has(g.extraccionId);
          const sug = g.filas.filter(f => f.sugerencia?.productoCompraId).length;
          return (
            <div key={g.extraccionId} data-testid={`pendiente-doc-${g.extraccionId}`}>
              <div className="px-4 py-2 flex items-center gap-2.5 min-h-11">
                <button type="button" onClick={() => alternar(g.extraccionId)} aria-expanded={abierto} className="flex items-center gap-2 min-w-0 flex-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-marca/60 rounded-md">
                  <Chevron size={16} stroke={1.75} className={`text-slate-400 flex-shrink-0 transition-transform duration-150 ${abierto ? '' : '-rotate-90'}`} />
                  <span className="min-w-0 truncate text-[13px] font-medium text-tinta dark:text-slate-100" title={g.documento}>{sinExtension(g.documento)}</span>
                  <span className="text-xs tabular-nums text-tinta-2 dark:text-slate-400 flex-shrink-0">{g.filas.length} {g.filas.length === 1 ? 'ficha' : 'fichas'}{sug > 0 ? ` · ${sug} con sugerencia` : ''}</span>
                </button>
                {g.url && <a href={g.url} target="_blank" rel="noreferrer" className="text-xs font-medium text-marca dark:text-teal-400 hover:underline flex-shrink-0">Ver</a>}
                {puedeOperar && <button type="button" onClick={() => onDescartar(g.extraccionId)} title="Quitar este documento de la lista: no era una ficha de un producto" className="text-xs font-medium text-tinta-2 dark:text-slate-300 hover:text-rose-700 flex-shrink-0">Descartar</button>}
              </div>
              {abierto && (
                <ul className="pb-1.5">
                  {g.filas.map(f => <PendienteFila key={`${f.extraccionId}:${f.idx}`} f={f} negocioId={negocioId} onRecargar={onRecargar} panel={panel} puedeOperar={puedeOperar} onAsignar={onAsignar} />)}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function PendienteFila({ f, negocioId, onRecargar, panel, puedeOperar, onAsignar }: {
  negocioId: number; onRecargar: () => Promise<void>;
  f: PanelFichasDTO['pendientes'][number]; panel: PanelFichasDTO; puedeOperar: boolean;
  onAsignar: (extraccionId: number, idx: number, productoCompraId: number, proveedor: string, sinMarca?: boolean) => Promise<void>;
}) {
  const sugeridoId = f.sugerencia?.productoCompraId ?? null;
  const [producto, setProducto] = useState<number>(sugeridoId ?? 0);
  const [enviando, setEnviando] = useState(false);
  const nombre = [f.marca, f.modelo].filter(Boolean).join(' ') || f.nombre;
  return (
    <li className="@container px-4 pl-9 py-1.5" data-testid={`pendiente-${f.extraccionId}-${f.idx}`}>
      <div className="grid grid-cols-1 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_auto] gap-x-3 gap-y-1.5 items-center">
        <div className="min-w-0">
          <p className="text-[13px] text-tinta dark:text-slate-100 truncate" title={f.nombre}>{nombre}{f.sinMarca && <span className="text-tinta-3"> · sin marca ni modelo</span>}</p>
          <p className="text-xs flex items-center gap-1.5 min-w-0" title={f.detalle || undefined}>
            {sugeridoId && f.respuesta.luz !== 'rojo' && <NivelConfianza nivel={f.sugerencia?.confianza} />}
            <span className="truncate text-tinta-2 dark:text-slate-400">{f.detalle}</span>
          </p>
        </div>
        {puedeOperar ? (
          <>
            <SelectorProducto productos={panel.productos} valor={producto} sugerido={sugeridoId} onCambio={setProducto} disabled={enviando} />
            <Boton tamano="sm" variante={sugeridoId && producto === sugeridoId && f.respuesta.luz !== 'rojo' ? "primario" : "secundario"} className="justify-self-start" disabled={!producto || enviando} data-testid={`pendiente-asignar-${f.extraccionId}-${f.idx}`}
              onClick={async () => { setEnviando(true); await onAsignar(f.extraccionId, f.idx, producto, '', f.sinMarca); setEnviando(false); }}
              icono={enviando ? <Loader2 size={13} className="animate-spin" /> : undefined}>Asignar</Boton>
          </>
        ) : null}
      </div>
      <div className="mt-1"><RespuestaCortaLinea negocioId={negocioId} r={f.respuesta} cita={sugeridoId ? f.cita : ''} puedeOperar={puedeOperar} onOlvidada={onRecargar} /></div>
    </li>
  );
}

export type AdjuntoComplemento = { archivo: File | null; quitar: boolean };
const FORMATOS_ADJUNTO = '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv';

/** Guarda un complemento; con archivo adjunto viaja como multipart (se sube a R2), sin él como JSON. Avisa a los demás paneles. */
export async function enviarComplemento(negocioId: number, p: { opcionId: number; n: number; resultado: 'CUMPLE' | 'NO_CUMPLE' | null; dato: string; fuente: string; adjunto?: AdjuntoComplemento }): Promise<void> {
  const { adjunto, ...campos } = p;
  let res: Response;
  if (adjunto?.archivo) {
    const fd = new FormData();
    fd.set('accion', 'complementar'); fd.set('file', adjunto.archivo);
    fd.set('opcionId', String(campos.opcionId)); fd.set('n', String(campos.n)); fd.set('resultado', campos.resultado ?? ''); fd.set('dato', campos.dato); fd.set('fuente', campos.fuente);
    res = await fetch(`/api/compras/${negocioId}/fichas`, { method: 'POST', body: fd });
  } else {
    res = await fetch(`/api/compras/${negocioId}/fichas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'complementar', ...campos, quitarAdjunto: !!adjunto?.quitar }) });
  }
  const d = await res.json();
  if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo completar');
  window.dispatchEvent(new Event('compras:fichas-cambio'));
}

const FUENTES = ['Llamada o correo con el proveedor', 'Manual o ficha del fabricante', 'Otro documento', 'Verificado en terreno', 'Otra'];

/** Aporta el dato que faltaba y decide si cumple. Queda registrado quién lo hizo. */
function ComplementoForm({ f, onGuardar, onCancelar }: { f: FilaRequisito; onGuardar: (resultado: 'CUMPLE' | 'NO_CUMPLE' | null, dato: string, fuente: string, adjunto: AdjuntoComplemento) => Promise<void>; onCancelar: () => void }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [quitarActual, setQuitarActual] = useState(false);
  const adjuntoRef = useRef<HTMLInputElement>(null);
  const actual = f.complemento?.adjuntoUrl && !quitarActual ? f.complemento : null;
  const [dato, setDato] = useState(f.complemento?.dato ?? '');
  const [fuente, setFuente] = useState(f.complemento?.fuente ?? FUENTES[0]);
  const [resultado, setResultado] = useState<'CUMPLE' | 'NO_CUMPLE' | ''>(f.complemento?.resultado ?? '');
  const [guardando, setGuardando] = useState(false);
  const enviar = async (r: 'CUMPLE' | 'NO_CUMPLE' | null) => { setGuardando(true); try { await onGuardar(r, dato, fuente, { archivo, quitar: quitarActual }); } catch { /* el aviso ya se mostró */ } setGuardando(false); };
  return (
    <div className="space-y-2" data-testid={`complemento-form-${f.n}`}>
      <p className="text-[11.5px] text-zinc-600"><b>Requisito {f.n}:</b> {f.requerido}</p>
      <textarea value={dato} onChange={e => setDato(e.target.value)} rows={2} placeholder="¿Qué dato aportas? (ej. «Soporte VESA 400×200, según el manual del fabricante»)"
        className="w-full text-[12px] border border-zinc-200 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-500 bg-white" />
      <div className="flex items-center gap-3 flex-wrap">
        <select value={fuente} onChange={e => setFuente(e.target.value)} className="text-[12px] border border-zinc-200 rounded-lg px-2 py-1.5 bg-white">
          {FUENTES.map(x => <option key={x} value={x}>{x}</option>)}
        </select>
        <span className="text-[12px] font-semibold text-zinc-600">Con este dato el producto:</span>
        {(['CUMPLE', 'NO_CUMPLE'] as const).map(r => (
          <label key={r} className={`inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1 rounded-lg border cursor-pointer ${resultado === r ? (r === 'CUMPLE' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-rose-600 text-white border-rose-600') : 'bg-white text-zinc-600 border-zinc-200'}`}>
            <input type="radio" className="hidden" checked={resultado === r} onChange={() => setResultado(r)} /> {r === 'CUMPLE' ? 'Cumple' : 'No cumple'}
          </label>
        ))}
      </div>
      <div className="flex items-center gap-2 flex-wrap" data-testid={`complemento-adjunto-${f.n}`}>
        <button type="button" onClick={() => adjuntoRef.current?.click()} className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-teal-700 border border-slate-200 hover:bg-slate-50 px-2.5 py-1 rounded-lg"><Upload size={12} /> {archivo || actual ? 'Cambiar adjunto' : 'Adjuntar documento o imagen'}</button>
        <input ref={adjuntoRef} type="file" accept={FORMATOS_ADJUNTO} className="hidden" onChange={e => { const x = e.target.files?.[0]; if (x) { setArchivo(x); setQuitarActual(false); } e.target.value = ''; }} />
        {archivo && <span className="text-[11.5px] text-zinc-700">{archivo.name} <button type="button" onClick={() => setArchivo(null)} className="text-zinc-400 hover:text-rose-700" aria-label="Quitar adjunto nuevo">✕</button></span>}
        {!archivo && actual && <span className="text-[11.5px] text-zinc-700">{actual.adjuntoNombre} <button type="button" onClick={() => setQuitarActual(true)} className="text-zinc-400 hover:text-rose-700" aria-label="Quitar adjunto">✕</button></span>}
        <span className="text-[11px] text-zinc-400">PDF, imagen, Word, Excel o texto (máx. 15 MB). Respalda el dato y se ve en esta misma fila.</span>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" disabled={guardando || !resultado || dato.trim().length < 3} onClick={() => enviar(resultado || null)}
          className="inline-flex items-center gap-1 text-[12px] font-semibold text-white bg-marca hover:bg-marca-fuerte disabled:opacity-50 px-3 py-1.5 rounded-lg">{guardando && <Loader2 size={12} className="animate-spin" />} Guardar complemento</button>
        {f.complemento && <button type="button" disabled={guardando} onClick={() => enviar(null)} className="text-[12px] font-semibold text-rose-700 hover:text-rose-900">Quitar complemento</button>}
        <button type="button" onClick={onCancelar} className="text-[12px] text-zinc-500 hover:text-zinc-800">Cancelar</button>
        <span className="text-[11px] text-zinc-400">Queda registrado quién lo complementó y cuándo.</span>
      </div>
    </div>
  );
}

/** Puntaje de una ficha: proporción de requisitos de las bases que cumple (null si todavía no se comparó). */
const puntajeDe = (o: OpcionFichaDTO): number | null => (o.fichas.length > 0 && o.tecnico.resumen && o.tecnico.resumen.total > 0 ? o.tecnico.resumen.cumple / o.tecnico.resumen.total : null);
const nombreOpcion = (o: OpcionFichaDTO) => [o.marca, o.modelo].filter(Boolean).join(' ') || 'Modelo sin nombre';

/** «¿Qué ficha cumple más?»: ordena las fichas comparadas de un producto por requisitos cumplidos y marca la mejor. */
function RankingFichas({ opciones }: { opciones: OpcionFichaDTO[] }) {
  const comparadas = opciones.filter(o => puntajeDe(o) != null).sort((a, b) => (puntajeDe(b) ?? 0) - (puntajeDe(a) ?? 0) || (a.tecnico.resumen?.noCumple ?? 0) - (b.tecnico.resumen?.noCumple ?? 0));
  if (comparadas.length === 0) return null;
  const top = puntajeDe(comparadas[0])!;
  const empatan = comparadas.filter(o => puntajeDe(o) === top && (o.tecnico.resumen?.noCumple ?? 0) === (comparadas[0].tecnico.resumen?.noCumple ?? 0));
  const ganadora = empatan.length === 1 ? comparadas[0] : null;
  const ningunaCumple = !comparadas.some(o => o.tecnico.estado === 'CUMPLE');
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/40 px-3 py-2.5" data-testid="ranking-fichas">
      <p className="text-[12.5px] font-semibold text-slate-900">
        {comparadas.length === 1 ? 'Resultado de la ficha' : ganadora ? `La ficha que más cumple: ${nombreOpcion(ganadora)}` : `Empatan: ${empatan.map(nombreOpcion).join(' y ')}`}
      </p>
      {ningunaCumple && <p className="text-[11.5px] text-amber-800 mt-0.5">Ninguna ficha cumple todas las bases todavía{comparadas.length === 1 ? '' : ': la de arriba es la más cercana'}. Sube otra ficha o completa los datos que faltan.</p>}
      <ol className="mt-1.5 space-y-1">
        {comparadas.map((o, i) => {
          const r = o.tecnico.resumen!;
          const pct = Math.round((puntajeDe(o) ?? 0) * 100);
          const mejor = ganadora?.opcionId === o.opcionId;
          return (
            <li key={o.opcionId} className="flex items-center gap-3 text-[12.5px]">
              <span className="w-5 text-right tabular-nums text-zinc-400">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate"><b className="text-zinc-900">{nombreOpcion(o)}</b>{o.proveedor ? <span className="text-zinc-500"> · {o.proveedor}</span> : null}{mejor && <span className="ml-1.5 text-[10.5px] font-semibold text-amber-700">★ Mejor</span>}</span>
              <span className="w-28 h-2 rounded-full bg-zinc-200 overflow-hidden flex-shrink-0" role="img" aria-label={`${pct} % de los requisitos cumplen`}><span className={`block h-full ${pct === 100 ? 'bg-emerald-500' : pct >= 70 ? 'bg-amber-400' : 'bg-rose-400'}`} style={{ width: `${pct}%` }} /></span>
              <span className="w-32 text-right tabular-nums text-zinc-700 flex-shrink-0">{r.cumple} de {r.total} cumplen</span>
              <Insignia estado={o.tecnico.estado} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function OpcionFila({ o, cotizados, puedeOperar, onProveedor, onQuitar, onQuitarFicha, onComplementar, onMover, productosDestino }: {
  o: OpcionFichaDTO; cotizados: string[]; puedeOperar: boolean; onProveedor: (o: OpcionFichaDTO, proveedor: string) => Promise<void>; onQuitar: (o: OpcionFichaDTO) => Promise<void>; onQuitarFicha?: (o: OpcionFichaDTO, url: string) => Promise<void>;
  onComplementar: (o: OpcionFichaDTO, n: number, resultado: 'CUMPLE' | 'NO_CUMPLE' | null, dato: string, fuente: string, adjunto: AdjuntoComplemento) => Promise<void>;
  onMover?: (o: OpcionFichaDTO, productoCompraId: number) => Promise<void>; productosDestino?: Array<{ productoId: number; descripcion: string }>;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [fichaPorQuitar, setFichaPorQuitar] = useState<string | null>(null);
  const [editando, setEditando] = useState<number | null>(null);
  const [verAdjunto, setVerAdjunto] = useState<VisorDoc | null>(null);
  const t = o.tecnico;
  const sinFicha = o.fichas.length === 0;
  return (
    <div className="rounded-lg border border-zinc-200 bg-white">
      <div className="px-3 py-2 flex items-center gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-zinc-800">{[o.marca, o.modelo].filter(Boolean).join(' ') || 'Opción sin marca ni modelo'}</p>
          <p className="text-[11.5px] text-zinc-500">
            {sinFicha ? <span className="text-amber-700 font-semibold">Falta la ficha técnica de este modelo</span> : o.fichas.map((f, i) => (
              <span key={i}>{i > 0 && ' · '}{f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline">{f.nombre}</a> : f.nombre}
                {puedeOperar && f.url && onQuitarFicha && (fichaPorQuitar === f.url
                  ? <span className="ml-1 text-[11px] text-zinc-600">¿Quitar esta ficha? <button type="button" onClick={() => { setFichaPorQuitar(null); void onQuitarFicha(o, f.url!); }} className="font-semibold text-rose-700 hover:text-rose-900">Sí</button> · <button type="button" onClick={() => setFichaPorQuitar(null)} className="font-semibold text-zinc-500">No</button></span>
                  : <button type="button" onClick={() => setFichaPorQuitar(f.url)} title="Quitar solo esta ficha (por ejemplo si subiste la equivocada). El modelo y sus otras fichas siguen." className="ml-1 text-zinc-400 hover:text-rose-700">✕</button>)}
              </span>
            ))}
          </p>
        </div>
        {puedeOperar ? (
          <select value={o.proveedor || ''} onChange={e => onProveedor(o, e.target.value)} className="text-[12px] border border-zinc-200 rounded-lg px-2 py-1.5 bg-white max-w-[220px]" title="Proveedor de este modelo">
            <option value="">Proveedor por elegir</option>
            {[...new Set([...(o.proveedor ? [o.proveedor] : []), ...cotizados])].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        ) : <span className="text-[12px] text-zinc-600">{o.proveedor || 'Proveedor por elegir'}</span>}
        {puedeOperar && onMover && productosDestino && productosDestino.length > 0 && (
          <select value="" onChange={e => { if (e.target.value) void onMover(o, Number(e.target.value)); }} className="text-[12px] border border-zinc-200 rounded-lg px-2 py-1.5 bg-white max-w-[200px]" title="Si la ficha quedó en el producto equivocado, cámbiala">
            <option value="">Cambiar de producto…</option>
            {productosDestino.map(x => <option key={x.productoId} value={x.productoId}>{x.descripcion.slice(0, 60)}</option>)}
          </select>
        )}
        {!sinFicha && <Insignia estado={t.estado} />}
        {puedeOperar && (confirmando
          ? <span className="text-[11.5px] text-zinc-600">¿Quitar este modelo y su ficha? <button type="button" onClick={() => onQuitar(o)} className="font-semibold text-rose-700 hover:text-rose-900">Sí, quitar</button> · <button type="button" onClick={() => setConfirmando(false)} className="font-semibold text-zinc-500">No</button></span>
          : <button type="button" onClick={() => setConfirmando(true)} className="text-[11.5px] font-semibold text-zinc-400 hover:text-rose-700">Quitar</button>)}
      </div>
      {!sinFicha && t.error && <p className="px-3 pb-2 text-[12px] text-rose-700">{t.error}</p>}
      {!sinFicha && (t.falloUltimo || t.atrasada || t.avisoRespaldo) && (
        <div className="px-3 pb-2 space-y-1 text-[12px]" data-testid={`avisos-comparacion-${o.opcionId}`}>
          {t.falloUltimo && <p className="text-rose-700">El intento del {hora(t.falloUltimo.at.replace(' ', 'T'))} falló ({t.falloUltimo.motivo}). Abajo sigue la comparación anterior.</p>}
          {t.atrasada && <p className="text-amber-800">Resultado atrasado: se agregó una ficha después de esta comparación. Usa «Comparar de nuevo».</p>}
          {t.avisoRespaldo && <p className="text-amber-800">{t.avisoRespaldo} Revisa los requisitos excluyentes contra la ficha.</p>}
        </div>
      )}
      {!sinFicha && t.resumen && (
        <div className="px-3 pb-2 space-y-2">
          <p className="text-[12px] text-zinc-600">
            {t.resumen.cumple} de {t.resumen.total} requisitos cumplen
            {t.resumen.noCumple > 0 && <> · <b className="text-rose-700">{t.resumen.noCumple} no cumplen</b></>}
            {t.resumen.sinVeredicto > 0 && <> · <b className="text-amber-700">{t.resumen.sinVeredicto} sin dato</b></>}
            {t.corridoAt && <span className="text-zinc-400"> · comparado {hora(t.corridoAt)}</span>}
          </p>
          {t.notas.length > 0 && <ul className="list-disc pl-5 text-[11.5px] text-zinc-500">{t.notas.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          {t.preguntas.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-1.5">
              <p className="text-[11.5px] font-semibold text-amber-900">Preguntas para el proveedor</p>
              <ul className="list-disc pl-5 text-[11.5px] text-amber-900">{t.preguntas.map((q, i) => <li key={i}>{q.texto}</li>)}</ul>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-[11.5px] border-collapse">
              <thead><tr className="text-left text-[10px] text-zinc-400"><th className="py-1 pr-2">#</th><th className="py-1 pr-3">Lo que piden las bases</th><th className="py-1 pr-3">Resultado</th><th className="py-1 pr-3">Lo que dice la ficha</th></tr></thead>
              <tbody>
                {t.filas.map(f => {
                  const c = CELDA[f.estado] ?? { texto: f.estado, clase: 'text-zinc-600' };
                  const sinDato = f.estadoIA === 'FALTA_DATO' || f.estadoIA === 'SIN_VEREDICTO' || f.estadoIA === 'NO_CUMPLE';
                  return (
                    <Fragment key={f.n}>
                      <tr className={`border-t border-zinc-100 align-top ${f.estado === 'NO_CUMPLE' ? 'bg-rose-50/40' : ''}`}>
                        <td className="py-1 pr-2 text-zinc-400 tabular-nums">{f.n}</td>
                        <td className="py-1 pr-3 text-zinc-700 min-w-[220px]">{f.requerido}{f.criticidad === 'INADMISIBLE' && <span className="ml-1 text-[10px] font-semibold text-rose-700">EXCLUYENTE</span>}</td>
                        <td className={`py-1 pr-3 whitespace-nowrap ${c.clase}`}>
                          {c.texto}{f.confirmada && <span className="text-zinc-400 font-normal"> (confirmada)</span>}
                          {f.complemento && <span className="block text-[10px] font-semibold text-teal-700">complementado</span>}
                          {puedeOperar && sinDato && editando !== f.n && (
                            <button type="button" onClick={() => setEditando(f.n)} data-testid={`complementar-${o.opcionId}-${f.n}`} className="block text-[11px] font-semibold text-teal-700 hover:text-slate-900 underline">{f.complemento ? 'Editar complemento' : 'Complementar'}</button>
                          )}
                        </td>
                        <td className="py-1 pr-3 text-zinc-600">
                          {f.valor || '—'}
                          {f.cita && <span className="block text-[10.5px] text-zinc-400 italic">«{f.cita.slice(0, 140)}»</span>}
                          {f.complemento && (
                            <span className="block text-[10.5px] text-teal-700">
                              {f.complemento.fuente ? `${f.complemento.fuente} · ` : ''}complementó <b>{f.complemento.por}</b> el {hora(f.complemento.at.replace(' ', 'T'))}
                            </span>
                          )}
                          {f.complemento?.adjuntoUrl && (
                            <button type="button" onClick={() => setVerAdjunto({ nombre: f.complemento!.adjuntoNombre || 'Adjunto', url: f.complemento!.adjuntoUrl! })} data-testid={`ver-adjunto-${o.opcionId}-${f.n}`}
                              className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-slate-900 underline"><Eye size={12} /> Ver adjunto: {f.complemento.adjuntoNombre || 'documento'}</button>
                          )}
                        </td>
                      </tr>
                      {editando === f.n && (
                        <tr className="bg-slate-50/40">
                          <td colSpan={4} className="px-2 py-2">
                            <ComplementoForm f={f} onCancelar={() => setEditando(null)}
                              onGuardar={async (resultado, dato, fuente, adjunto) => { await onComplementar(o, f.n, resultado, dato, fuente, adjunto); setEditando(null); }} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {!sinFicha && !t.resumen && !t.error && <p className="px-3 pb-2 text-[12px] text-zinc-500">Todavía no se compara contra las bases: usa «Comparar».</p>}
      <DocumentViewerModal doc={verAdjunto} onClose={() => setVerAdjunto(null)} />
    </div>
  );
}
