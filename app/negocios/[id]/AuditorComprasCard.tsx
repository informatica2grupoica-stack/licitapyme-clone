'use client';

// AUDITOR DE COMPRAS (spec §8) — bandeja de cotizaciones (cualquier formato, sin límite de
// proveedores), cuadro comparativo con huecos visibles, espacio de negociación detectado y los
// 4 escenarios de compra (el de "Más rápido" como principal). Es un SUGERIDOR: nunca excluye un
// proveedor por incumplimiento técnico, solo lo clasifica.
import { netoDesdeBruto } from '@/app/lib/compras-cotizacion-lectura';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { Select } from '@/app/components/ui/Select';
import { Banner } from '@/app/components/ui/Banner';
import { Modal } from '@/app/components/ui/Modal';
import { parsearMontoCL } from '@/app/lib/numeros';
import { useCompras } from '@/app/compras/[negocioId]/ComprasContext';
import { AuditoriaCotizacionPanel, type AuditoriaUI } from './AuditoriaCotizacionPanel';
import { ComparadorPrecios } from './ComparadorPrecios';
import { SetsPorArmar } from './SetsPorArmar';
import { MatrizPrecios, cotizacionesReemplazadas, ESTILO_VEREDICTO, ETIQUETA_ALERTA, type SeleccionCelda } from './MatrizPrecios';
import { compararPrecioConCosteo, vaIncluidoEnOtro } from '@/app/lib/compras-precio-vs-costeo';
import { CotizacionesMasivas } from './CotizacionesMasivas';
import { RevisionCotizaciones } from './RevisionCotizaciones';
import { ProveedorFichaModal, type ProveedorRef } from './ProveedorFichaModal';
import { CompraDirectaPanel,type InicialDirecta } from './CompraDirectaPanel';
import { ListaCotizaciones, agregarLineaComoAdicional } from './ListaCotizaciones';
import { CoberturaCotizaciones } from './CoberturaCotizaciones';
import { EquivalenciasPareo } from './EquivalenciasPareo';
import { PreguntaDolares } from './PreguntaDolares';
import { PorDecidirPareo } from './PorDecidirPareo';
import type { LinksCosteo } from './LinksProducto';
import { useLinksLeidos } from './LinksLeidos';
import { useFichasCompras, tecnicoPorCelda, TecnicoDeCelda } from './FichasEnCotizacion';
import { guardarFleteElegido } from './CasillaFlete';
import { ArmarCompra, type Comb, type Recomendada, type EvaluacionCompra } from './ArmarCompra';
import { lineasDesdeTabla } from '@/app/lib/compras-cotizacion-lineas';
import { dolaresPorConfirmar, fleteEnDolares } from '@/app/lib/compras-cotizacion-dolares-core';
import { FletesCompra } from './FletesCompra';
import { DESPACHO_OPCIONES, condicionesPara, condicionDesdeLegacy, aplicarDespacho } from '@/app/lib/compras-despacho';
import { IconGavel as Gavel, IconLoader2 as Loader2, IconPlus as Plus, IconX as X, IconTrendingDown as TrendingDown, IconTruck as Truck, IconBolt as Zap, IconScale as Scale, IconCurrencyDollar as DollarSign, IconCircleCheck as CheckCircle2, IconPaperclip as Paperclip, IconListCheck as ListChecks, IconDeviceFloppy as Save, IconAlertTriangle as AlertTriangle, IconLink as Link2, IconShieldCheck as ShieldCheck, IconPencil as Pencil, IconTrash as Trash2, IconRobot as Bot, IconEye as Eye } from '@tabler/icons-react';

type Origen = 'pdf' | 'imagen' | 'whatsapp' | 'texto' | 'correo' | 'llamada' | 'directa';
type Cumple = 'CUMPLE' | 'MEJORA' | 'INFERIOR_NEGOCIABLE' | 'INFERIOR_INSALVABLE' | 'NO_ES_EL_PRODUCTO';
type TipoEscenario = 'MAS_RAPIDO' | 'MINIMO_PRECIO' | 'MINIMOS_VIAJES' | 'EQUILIBRADO';

interface Cotizacion {
  id: number; proveedorNombre: string; proveedorRut: string | null; proveedorNuevo: boolean | null;
  origen: Origen; descripcionLibre: string | null; precioUnitario: number | null; precioTotal: number | null; precioTotalClp?: number | null;
  precioUnitarioBruto: number | null; descuentoPct: number | null; descuentoSobreTotal?: boolean; vigenciaAt?: string | null;
  moneda: string; tipoCambioUsado: number | null; notas?: string | null; precioUnitarioClp: number | null;
  plazoEntregaTexto: string | null; incluyeFlete: boolean | null; fleteMonto: number | null; fleteElegido?: boolean | null; despachoModalidad?: string | null; fleteCondicion?: string | null; homologadaAt: string | null; archivoUrl: string | null;
  items: Array<{ productoId: number; precioUnitario: number | null; precioBase: number | null; adicionales: Array<{ id: number; concepto: string; cantidad: number; precioUnitario: number }>; cumple: Cumple; detalleDesviacion: string | null; set?: { unidadesPorSet: number; precioSet: number; modo: 'pieza' | 'sobrante' | 'no' } | null }>;
}
interface Producto { id: number; descripcion: string; subestado: string; cantidad?: number | null; esServicio?: boolean; unidad?: string | null
  /** Cantidad a comprar cambiada desde Compara precios (migration-179): la del costeo y la observación. */
  cantidadCosteo?: number | null; cantidadMotivo?: string | null; cantidadCambiadaPorNombre?: string | null; cantidadCambiadaAt?: string | null }
interface ProveedorSugerido {
  proveedorId: number | null; obumaProveedorId: string; nombreEmpresa: string; rut: string | null;
  productos: Array<{ nombre: string; veces: number; ultimaFecha: string | null }>;
}
interface SugerenciaProducto { productoId: number; descripcion: string; sugerencias: ProveedorSugerido[] }
interface Negociacion { productoId: number; descripcion: string; minimo: number; maximo: number; diferencia: number; proveedorMasCaro: string }
interface AlertaAgente { campo: string; mensaje: string; gravedad: 'info' | 'aviso' | 'critico'; documento: string | null; citaTextual: string | null; citaVerificada: boolean }
interface SugerenciaAgente { campo: string; valor: string; razon: string; documento: string | null; citaTextual: string | null; citaVerificada: boolean }
interface FuenteDocumento { nombre: string; url: string | null }
interface DetalleProductoEscenario { productoId: number; descripcion: string; proveedor: string | null; precioUnitario: number | null; cantidad: number | null; subtotal: number | null; plazoEntregaDias: number | null; incluyeFlete: boolean | null; fleteMonto: number | null }
interface Escenario {
  tipo: TipoEscenario; costoTotal: number; diasEstimados: number | null; viajesEstimados: number; esPrincipal: boolean;
  detalle: { porProducto: DetalleProductoEscenario[]; proveedoresInvolucrados: string[] };
  fleteSinConfirmar: boolean;
}

const ORIGEN_LABEL: Record<Origen, string> = { pdf: 'PDF', imagen: 'Imagen', whatsapp: 'WhatsApp', texto: 'Texto', correo: 'Correo', llamada: 'Llamada', directa: 'Compra directa' };
// Monedas que el backend sabe convertir a CLP (ver app/lib/tipo-cambio.ts) — agregar acá una moneda
// nueva sin fuente de tipo de cambio la dejaría "seleccionable pero sin convertir" en silencio.
const MONEDAS_SOPORTADAS = ['CLP', 'USD', 'EUR'];
const CUMPLE_LABEL: Record<Cumple, string> = {
  CUMPLE: 'Cumple', MEJORA: 'Mejora', INFERIOR_NEGOCIABLE: 'Inferior (negociable)', INFERIOR_INSALVABLE: 'Inferior (insalvable)', NO_ES_EL_PRODUCTO: 'No es el producto',
};
const ESCENARIO_META: Record<TipoEscenario, { label: string; icon: React.ReactNode }> = {
  MAS_RAPIDO: { label: 'Más rápido', icon: <Zap size={14} /> }, MINIMO_PRECIO: { label: 'Mínimo precio', icon: <DollarSign size={14} /> },
  MINIMOS_VIAJES: { label: 'Mínimos viajes', icon: <Truck size={14} /> }, EQUILIBRADO: { label: 'Equilibrado', icon: <Scale size={14} /> },
};
const fmtCLP = (n: number | null) => n == null ? '—' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);

type PasoCotizacion = 'subir' | 'comparar' | 'elegir';

function PasosCotizacion({ vista, onElegir, cotizaciones, paraNegociar, comparado, elegida }: {
  vista: PasoCotizacion; onElegir: (v: PasoCotizacion) => void; cotizaciones: number; paraNegociar: number; comparado: boolean; elegida: boolean;
}) {
  const pasos: Array<{ k: PasoCotizacion; n: number; titulo: string; pregunta: string; chip: string; ok: boolean }> = [
    { k: 'subir', n: 1, titulo: 'Sube las cotizaciones', pregunta: 'Los precios que mandaron tus proveedores', chip: cotizaciones ? `${cotizaciones} recibida${cotizaciones === 1 ? '' : 's'}` : 'Ninguna todavía', ok: cotizaciones > 0 },
    { k: 'comparar', n: 2, titulo: 'Compara los precios', pregunta: 'Mira quién es más barato', chip: comparado ? 'Comparados' : paraNegociar ? `${paraNegociar} para negociar` : 'Ver cuadro', ok: comparado },
    { k: 'elegir', n: 3, titulo: 'Elige a quién comprar', pregunta: 'Define tu compra y pídela a aprobación', chip: elegida ? 'Ya elegida' : 'Sin elegir', ok: elegida },
  ];
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" data-testid="pasos-cotizacion">
      {pasos.map(p => {
        const on = vista === p.k;
        return (
          <button key={p.k} type="button" onClick={() => onElegir(p.k)} aria-current={on ? 'step' : undefined}
            className={`text-left rounded-xl border-2 px-3.5 py-2.5 flex items-center gap-3 transition-colors ${on ? 'border-teal-500 bg-teal-50/60' : 'border-zinc-200 bg-white hover:border-zinc-300'}`}>
            <span className={`w-8 h-8 rounded-full flex items-center justify-center text-[14px] font-semibold flex-shrink-0 ${on ? 'bg-teal-600 text-white' : p.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-zinc-100 text-zinc-500'}`}>{p.ok && !on ? '✓' : p.n}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 flex-wrap">
                <span className={`text-[13.5px] font-semibold ${on ? 'text-teal-900' : 'text-zinc-800'}`}>{p.titulo}</span>
                <span className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full ${p.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-zinc-100 text-zinc-600'}`}>{p.chip}</span>
              </span>
              <span className="block text-[12px] text-zinc-500 leading-snug">{p.pregunta}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Recuadro «Qué hacer ahora» de cada paso: instrucciones cortas en lenguaje simple y el estado real, para que alguien nuevo sepa qué toca sin que se lo expliquen. */
function GuiaPaso({ titulo, pasos, estado }: { titulo: string; pasos: string[]; estado: { ok: boolean; texto: string } }) {
  return (
    <div className="rounded-xl border border-teal-200 bg-teal-50/50 px-4 py-3" data-testid="guia-paso">
      <p className="text-[13.5px] font-semibold text-teal-900">{titulo}</p>
      <ol className="mt-1.5 space-y-1 text-[13px] text-zinc-700 list-decimal pl-5">{pasos.map(t => <li key={t}>{t}</li>)}</ol>
      <p className={`mt-2 text-[12.5px] font-semibold rounded-lg px-2.5 py-1.5 inline-block ${estado.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}>{estado.ok ? '✔ ' : '⚠ '}{estado.texto}</p>
    </div>
  );
}

function SiguientePasoBtn({ texto, onClick }: { texto: string; onClick: () => void }) {
  return (
    <div className="flex justify-end">
      <button type="button" onClick={onClick} className="text-[13px] font-semibold text-white bg-teal-600 hover:bg-teal-700 px-4 py-2 rounded-lg transition-colors">{texto}</button>
    </div>
  );
}

export function AuditorComprasCard({ negocioId, puedeOperar, soloLectura = false }: { negocioId: number; puedeOperar: boolean; soloLectura?: boolean }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const { recargar: recargarCompartido } = useCompras();
  const [cotizaciones, setCotizaciones] = useState<Cotizacion[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [costeado, setCosteado] = useState<Record<number, number | null>>({});
  const [costeoCompras, setCosteoCompras] = useState<Record<number, { costo: number | null; link: string }>>({});
  const [venta, setVenta] = useState<Record<number, number | null>>({});
  const [linksCosteo, setLinksCosteo] = useState<LinksCosteo>({});
  const [seleccion, setSeleccion] = useState<SeleccionCelda | null>(null);
  const fichas = useFichasCompras(negocioId);
  const lecturaLink = useLinksLeidos(negocioId, linksCosteo, true);
  const [negociacion, setNegociacion] = useState<Negociacion[]>([]);
  // Esta pestaña se ve en 3 pasos (pedido 14-oct-2026: «debe entenderlo hasta un niño»); todo sigue montado, solo se oculta.
  const [vista, setVista] = useState<PasoCotizacion>('subir');
  const [escenarios, setEscenarios] = useState<Escenario[]>([]);
  const [elegidoTipo, setElegidoTipo] = useState<TipoEscenario | null>(null);
  // El costo GUARDADO cuando se eligió — no el recalculado ahora. Si una cotización nueva cambia lo
  // que cuesta ese mismo tipo de escenario, comparar solo por `tipo` mostraba "Elegido" sobre un
  // número que nadie confirmó (bug real, 11-sep-2026: "Mínimo precio" pasó de $34.662.844 a
  // $20.529.164 al agregar una cotización de Tecnomaq, y el badge se quedó pegado al tipo).
  const [elegidoCostoGuardado, setElegidoCostoGuardado] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [homologando, setHomologando] = useState<number | null>(null);
  const [eligiendo, setEligiendo] = useState<TipoEscenario | null>(null);
  const [formAbierto, setFormAbierto] = useState(false);
  const [masivaAbierta, setMasivaAbierta] = useState(false);
  // Vista de precios: por producto (escala a muchas cotizaciones) o la matriz clásica (solo con pocas cotizaciones).
  const [vistaMatriz, setVistaMatriz] = useState(false);
  // Compra directa: null = cerrada; objeto = abierta (con datos iniciales si viene de «Comprar por link» de la matriz).
  const [directaAbierta, setDirectaAbierta] = useState<InicialDirecta | null>(null);
  const [guardandoForm, setGuardandoForm] = useState(false);
  const [archivo, setArchivo] = useState<File | null>(null);
  // Pedido explícito del usuario (11-sep-2026): la extracción del documento (spec §8.2) ya existía,
  // pero corría en silencio recién al Guardar — nadie veía qué se leyó hasta que la cotización ya
  // estaba creada. Ahora se lee apenas se elige el archivo y autocompleta lo que esté vacío, para
  // revisar/corregir ANTES de confirmar (mismo criterio que el preview de costo en Aprobaciones).
  const [archivoExtraido, setArchivoExtraido] = useState<
    { estado: 'idle' } | { estado: 'leyendo' } | { estado: 'error' } |
    { estado: 'listo'; url: string; nombre: string; textoCompleto: string | null; huboDatos: boolean; notasAdicionales: string[] }
  >({ estado: 'idle' });
  const [form, setForm] = useState({
    proveedorNombre: '', proveedorRut: '', origen: 'texto' as Origen, descripcionLibre: '',
    precioUnitario: '', descuentoPct: '', moneda: 'CLP', plazoEntregaTexto: '', incluyeFlete: '' as '' | 'true' | 'false', fleteMonto: '', despacho: '', condicion: '', vigenciaAt: '', ivaIncluido: false, ivaNeto: false,
  });
  // Pedido explícito del usuario (11-sep-2026): esta pantalla es para REGISTRAR cotizaciones, no
  // para administrar el catálogo de proveedores (eso vive en /compras/proveedores, aparte). Se
  // tipea nombre + RUT y el backend (obtenerOCrearProveedor) reconoce/reusa el proveedor que ya
  // exista por RUT — sin un selector de catálogo acá adentro.
  //
  // Ampliado (14-sep-2026, pedido explícito): "todo lo que ingresemos debe estar validado" — no
  // alcanza con avisar el HISTORIAL de compras (eso solo dice algo si Obuma YA lo tiene); hace
  // falta decir explícito si el RUT existe o no en Obuma, ANTES de guardar. `validacion` viene de
  // validarProveedorObuma (compras-proveedores.ts): en_catalogo / en_obuma_no_catalogo /
  // no_existe_en_obuma. `historico` (opcional, solo si ya está en Obuma) agrega la última compra.
  const [historicoProveedor, setHistoricoProveedor] = useState<
    { estado: 'idle' } | { estado: 'cargando' } |
    {
      estado: 'listo';
      validacion: 'en_catalogo' | 'en_obuma_no_catalogo' | 'no_existe_en_obuma' | 'rut_generico';
      nombreEmpresa: string | null;
      /** Solo con RUT genérico (55.555.555-5): los proveedores de Obuma con ese RUT, para elegir uno. */
      candidatos?: Array<{ obumaId: string; nombre: string; activo: boolean }>;
      historico: { razonSocial: string; ultimaOcFolio: string | null; ultimaOcFecha: string | null } | null;
    }
  >({ estado: 'idle' });
  // Multi-ítem al crear (§8.7): opcional — si el comprador ya sabe a qué producto(s) corresponde
  // esta cotización, lo marca acá de una vez en vez de crearla y abrir "Asignar productos" después.
  const [itemsCreacion, setItemsCreacion] = useState<Record<number, { activo: boolean; precioUnitario: string; cumple: Cumple }>>({});
  // Pedido explícito del usuario (14-sep-2026): "cuando ingrese una cotización... que me diga el
  // sistema ojo le hemos comprado clavos a este proveedor... según los ítems que tengamos que
  // cotizar". Se calcula UNA vez al cargar la pantalla (consulta 100% local, ya no pega contra
  // Obuma en vivo — ver sugerirProveedoresPorDescripcion en compras-proveedores.ts) y se muestra
  // como aviso, sin que nadie tenga que ir a buscarlo a mano.
  const [sugerenciasHistorial, setSugerenciasHistorial] = useState<SugerenciaProducto[]>([]);
  const [fichaProveedor, setFichaProveedor] = useState<ProveedorRef | null>(null);
  // Editar/eliminar una cotización ya registrada (pedido explícito, 14-sep-2026: "tampoco se pueden
  // eliminar ni editar las cotizaciones y eso es básico"). Editar reusa el MISMO formulario de
  // "Registrar cotización" precargado — sin volver a subir el archivo, solo los campos de texto —
  // y guarda con PATCH en vez de POST. Eliminar pide confirmación inline (acción irreversible).
  const [editandoId, setEditandoId] = useState<number | null>(null);

  // Agente de documentos (pedido explícito, 14-sep-2026: "la IA lea los documentos... y nos vaya
  // guiando... poniendo lo que tenemos que llenar") — cruza el borrador contra bases/anexos/acta
  // ANTES de guardar. Nace del bug real del negocio 1054 (toggle de flete al revés de lo que decía
  // la propia justificación): un aviso acá lo habría pescado antes de aprobar sobre el dato malo.
  const [revisionAgente, setRevisionAgente] = useState<
    { estado: 'idle' } | { estado: 'revisando' } | { estado: 'error'; mensaje: string } |
    { estado: 'listo'; encontroDocumentos: boolean; documentosLeidos: string[]; fuentes: FuenteDocumento[]; resumen: string; alertas: AlertaAgente[]; sugerencias: SugerenciaAgente[] }
  >({ estado: 'idle' });
  // Contador visible del tope diario (pedido explícito, 14-sep-2026) — se carga junto con el resto
  // de la pantalla, sin gastar una revisión real (endpoint GET aparte, solo lee el conteo).
  const [usoAgente, setUsoAgente] = useState<{ llamadas: number; tope: number; agotado: boolean } | null>(null);
  // Dictámenes del auditor (compras-auditoria-cotizacion.ts), uno por cotización × producto.
  const [auditorias, setAuditorias] = useState<AuditoriaUI[]>([]);
  // Todas las combinaciones posibles de compra (una cotización por producto) — ver CombinacionesCompra.tsx.
  const [recomendadas, setRecomendadas] = useState<Recomendada[]>([]);
  const [elegidaComb, setElegidaComb] = useState<Comb | null>(null);
  // La compra que se va armando en la matriz: productoId → cotizacionId. Arranca con la ya elegida, si hay.
  const [compra, setCompra] = useState<Record<number, number>>({});
  // Ref y no estado: `cargar` se memoriza por negocio y con estado veía siempre el valor inicial, así cada recarga pisaba los círculos elegidos sin guardar.
  const compraIniciada = useRef(false);
  const [evaluacion, setEvaluacion] = useState<EvaluacionCompra | null>(null);
  // Compra directa = decisión ya tomada: su proveedor queda elegido en «Tu compra» sin que haya que volver a marcarlo. Se aplica UNA vez
  // por cotización (si después se quita a mano, no se vuelve a poner).
  const [directasAplicadas, setDirectasAplicadas] = useState<number[]>([]);
  useEffect(() => {
    const nuevas = cotizaciones.filter(c => c.origen === 'directa' && !directasAplicadas.includes(c.id));
    if (!nuevas.length) return;
    setCompra(prev => {
      const n = { ...prev };
      for (const c of nuevas) for (const it of c.items) if (n[it.productoId] == null) n[it.productoId] = c.id;
      return n;
    });
    setDirectasAplicadas(a => [...a, ...nuevas.map(c => c.id)]);
  }, [cotizaciones, directasAplicadas]);
  const [evaluando, setEvaluando] = useState(false);
  // Lo que vas marcando en la matriz es un borrador hasta «Elegir esta compra». Es COMPARTIDO (11-nov-2026, migration-190): se guarda en la base
  // por negocio, así todos los del negocio ven las mismas marcas. No toca aprobaciones, SKU ni OC. Se restauran solo las marcas que siguen
  // valiendo (la cotización todavía cubre ese producto). Si no hay borrador en la base se usa el que quedó en este navegador (una sola vez).
  const borradorKey = `compras-borrador-compra:${negocioId}`;
  const borradorPedido = useRef(false);
  const borradorListo = useRef(false);   // true recién cuando se LEYÓ: guardar antes pisaba el borrador del equipo con la compra elegida (727202-72-LP26, servidor lento)
  const cotizacionesRef = useRef(cotizaciones);
  cotizacionesRef.current = cotizaciones;
  const compraRef = useRef(compra);
  compraRef.current = compra;
  const borradorRemotoJson = useRef('{}');   // lo último que sabemos que está en la base (para no guardar lo que acaba de llegar)
  const borradorRemotoAt = useRef<string | null>(null);
  const soloVigentes = useCallback((sel: Record<string, number>) => {
    const vigente: Record<number, number> = {};
    for (const [pid, cid] of Object.entries(sel)) {
      if (cotizacionesRef.current.some(c => c.id === cid && c.items.some(i => i.productoId === Number(pid)))) vigente[Number(pid)] = cid;
    }
    return vigente;
  }, []);
  const json = (o: Record<number, number>) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => Number(a) - Number(b))));
  useEffect(() => {
    if (borradorPedido.current || cotizaciones.length === 0) return;
    borradorPedido.current = true;
    (async () => {
      try {
        const d = await (await fetch(`/api/compras/${negocioId}/borrador-compra`)).json();
        if (!d?.success) throw new Error('sin leer');
        let sel: Record<number, number> = soloVigentes(d.seleccion || {});
        borradorRemotoAt.current = d.at ?? null; borradorRemotoJson.current = json(sel);
        borradorListo.current = true;
        if (Object.keys(sel).length === 0) {
          try { sel = soloVigentes(JSON.parse(localStorage.getItem(borradorKey) || '{}')); } catch { /* sin borrador local */ }
        }
        try { localStorage.removeItem(borradorKey); } catch { /* sin almacenamiento */ }
        // Se SUMA a lo que ya hay (la compra elegida pudo llegar antes): un borrador incompleto no debe borrar productos ya elegidos
        // (387-55-LE26, 12-nov-2026: borrador con 14 de 21 dejaba 7 productos comprados como «Sin elegir»).
        setCompra(prev => ({ ...prev, ...sel }));   // también con el borrador vacío: así se guarda lo marcado mientras se leía
        if (Object.keys(sel).length > 0) compraIniciada.current = true;
      } catch {
        // No se pudo leer: se muestra la compra elegida, no se guarda nada y se vuelve a leer en 5 s (la copia de la lista dispara este efecto).
        borradorPedido.current = false;
        setTimeout(() => setCotizaciones(c => [...c]), 5000);
      }
    })();
  }, [cotizaciones, borradorKey, negocioId, soloVigentes]);
  // Guarda mis cambios (con una pequeña espera para no guardar en cada clic).
  useEffect(() => {
    if (!borradorListo.current || !puedeOperar) return;
    const actual = json(compra);
    if (actual === borradorRemotoJson.current) return;
    const t = setTimeout(async () => {
      try {
        const r = await (await fetch(`/api/compras/${negocioId}/borrador-compra`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seleccion: compra }) })).json();
        if (r?.success) { borradorRemotoJson.current = actual; borradorRemotoAt.current = r.at ?? null; }
      } catch { /* se reintenta con el próximo cambio */ }
    }, 600);
    return () => clearTimeout(t);
  }, [compra, negocioId, puedeOperar]);
  // Trae las marcas de los demás cada 10 s (solo si no tengo cambios sin guardar y la pestaña está a la vista).
  useEffect(() => {
    const t = setInterval(async () => {
      if (!borradorListo.current || document.hidden) return;
      if (json(compraRef.current) !== borradorRemotoJson.current) return;
      try {
        const d = await (await fetch(`/api/compras/${negocioId}/borrador-compra`)).json();
        if (!d?.success || (d.at ?? null) === borradorRemotoAt.current) return;
        if (json(compraRef.current) !== borradorRemotoJson.current) return;
        const sel = soloVigentes(d.seleccion || {});
        borradorRemotoAt.current = d.at ?? null; borradorRemotoJson.current = json(sel);
        setCompra(sel);
      } catch { /* siguiente vuelta */ }
    }, 10000);
    return () => clearInterval(t);
  }, [negocioId, soloVigentes]);

  const cargar = useCallback(async () => {
    // Cada bloque se pinta apenas llega (auditoría 07-oct-2026): antes todo esperaba a la consulta más lenta (las combinaciones
    // de compra) y la lista de cotizaciones recién subidas se veía desfasada hasta recargar la página.
    const traer = (url: string, aplicar: (d: any) => void) =>
      fetch(url).then(r => r.json()).then(d => { if (d?.success) aplicar(d); });
    try {
      await Promise.all([
        traer(`/api/compras/${negocioId}/cotizaciones`, d => { setCotizaciones(d.cotizaciones || []); setAuditorias(d.auditorias || []); setCosteado(d.costeado || {}); setCosteoCompras(d.costeoCompras || {}); setVenta(d.venta || {}); setLoading(false); }),
        traer(`/api/compras/${negocioId}/escenarios`, d => {
          setNegociacion(d.negociacion || []); setEscenarios(d.escenarios || []);
          setElegidoTipo(d.elegidoTipo || null); setElegidoCostoGuardado(d.elegidoCostoGuardado ?? null);
          setRecomendadas(d.combinaciones?.recomendadas || []); setElegidaComb(d.elegida ?? null);
          // La compra elegida siempre completa los productos que el borrador no trae (lo marcado en el borrador manda).
          if (d.elegida) {
            const deLaElegida = Object.fromEntries((d.elegida as Comb).items.map(i => [i.productoId, i.cotizacionId]));
            setCompra(prev => compraIniciada.current ? { ...deLaElegida, ...prev } : deLaElegida);
            compraIniciada.current = true;
          }
        }),
        traer(`/api/compras/${negocioId}/productos`, d => { setProductos((d.productos || []).filter((p: any) => !['RENUNCIADO', 'NO_ADJUDICADA'].includes(p.subestado))); setLinksCosteo(d.linksCosteo || {}); }),
        traer(`/api/compras/${negocioId}/sugerencias-historial`, d => setSugerenciasHistorial(d.productos || [])),
        traer(`/api/compras/${negocioId}/agente-documentos`, d => setUsoAgente(d.usoHoy)),
      ]);
    } catch (e: any) {
      toast.error('No se pudo cargar el Auditor de Compras', e.message);
    } finally {
      setLoading(false);
    }
  }, [negocioId]);

  useEffect(() => { cargar(); }, [cargar]);
  // «Revisado del Auditor» pasó una cotización a Compras: esta lista la muestra sin recargar la página.
  useEffect(() => {
    const h = () => { cargar(); };
    window.addEventListener('compras:cotizaciones-cambio', h);
    return () => window.removeEventListener('compras:cotizaciones-cambio', h);
  }, [cargar]);

  // El auditor corre en segundo plano apenas se asigna/edita una cotización y tarda unos segundos:
  // mientras haya productos asignados sin dictamen, se consulta solo la lista de cotizaciones (liviano)
  // cada 8 s, hasta 2 minutos, para que el veredicto aparezca sin recargar la página.
  const faltanAuditorias = cotizaciones.some(c => c.items.some(it => !auditorias.find(a => a.cotizacionId === c.id && a.productoId === it.productoId)));
  useEffect(() => {
    if (!faltanAuditorias) return;
    let intentos = 0;
    const t = setInterval(async () => {
      if (++intentos > 15) { clearInterval(t); return; }
      try {
        const d = await (await fetch(`/api/compras/${negocioId}/cotizaciones`)).json();
        if (d.success) { setCotizaciones(d.cotizaciones || []); setAuditorias(d.auditorias || []); }
      } catch { /* siguiente vuelta */ }
    }, 8000);
    return () => clearInterval(t);
  }, [faltanAuditorias, negocioId]);

  // Se dispara al salir del campo RUT (no en cada tecla) Y apenas el documento lo autocompleta solo
  // (ver leerArchivo más abajo — antes esto SOLO corría con onBlur, así que un RUT que llegaba del
  // PDF nunca se validaba porque nadie tocaba el campo a mano; bug real reportado en vivo el
  // 14-sep-2026 con la cotización de Trotec Chile). Recibe el RUT explícito en vez de leerlo de
  // `form` porque justo después de `setForm` en leerArchivo el estado todavía no se actualizó.
  const validarProveedor = async (rutParam?: string) => {
    const rut = (rutParam ?? form.proveedorRut).trim();
    if (!rut) { setHistoricoProveedor({ estado: 'idle' }); return; }
    setHistoricoProveedor({ estado: 'cargando' });
    try {
      const [rVal, rHist] = await Promise.all([
        fetch(`/api/compras/proveedores?validarRut=${encodeURIComponent(rut)}`),
        fetch(`/api/compras/proveedores?historicoRut=${encodeURIComponent(rut)}`),
      ]);
      const [dVal, dHist] = await Promise.all([rVal.json(), rHist.json()]);
      if (!dVal.success) throw new Error(dVal.error || 'No se pudo validar');
      setHistoricoProveedor({
        estado: 'listo', validacion: dVal.validacion.estado, nombreEmpresa: dVal.validacion.nombreEmpresa, candidatos: dVal.validacion.candidatos,
        historico: dHist.success && dHist.historico ? {
          razonSocial: dHist.historico.razonSocial, ultimaOcFolio: dHist.historico.ultimaOcFolio, ultimaOcFecha: dHist.historico.ultimaOcFecha,
        } : null,
      });
    } catch {
      setHistoricoProveedor({ estado: 'idle' });
    }
  };

  // Se dispara apenas se elige el archivo — sube el documento y lo lee de una vez, para que el
  // formulario se autocomplete y la persona corrija ANTES de guardar (nunca pisa lo ya tipeado).
  const leerArchivo = async (file: File) => {
    setArchivoExtraido({ estado: 'leyendo' });
    // El tipo ("origen") sale del archivo: antes quedaba en «Texto» aunque se subiera un PDF.
    setForm(f => f.origen !== 'texto' ? f : { ...f, origen: file.type === 'application/pdf' ? 'pdf' : file.type.startsWith('image/') ? 'imagen' : 'texto' });
    try {
      const fd = new FormData();
      fd.set('file', file);
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/extraer`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo leer el documento');
      const ex = data.extraido;
      if (ex) {
        const rutParaValidar = form.proveedorRut.trim() || ex.proveedorRut || null;
        setForm(f => ({
          ...f,
          proveedorNombre: f.proveedorNombre.trim() || ex.proveedorNombre || f.proveedorNombre,
          proveedorRut: f.proveedorRut.trim() || ex.proveedorRut || f.proveedorRut,
          precioUnitario: f.precioUnitario.trim() || (ex.precioUnitario != null ? String(ex.precioUnitario) : f.precioUnitario),
          descuentoPct: f.descuentoPct.trim() || (ex.descuentoPct != null ? String(ex.descuentoPct) : f.descuentoPct),
          fleteMonto: f.fleteMonto.trim() || (ex.fleteMonto != null ? String(ex.fleteMonto) : f.fleteMonto),
          // Cualquier moneda que el backend sepa convertir (ver MONEDAS_SOPORTADAS) — antes solo
          // reconocía "USD" acá mismo, así que una cotización en euros (caso real, 15-sep-2026:
          // proveedor italiano Eter srl) quedaba tipeada como CLP aunque el documento SÍ decía "€".
          moneda: f.moneda === 'CLP' && ex.moneda && MONEDAS_SOPORTADAS.includes(String(ex.moneda).toUpperCase() as any)
            ? String(ex.moneda).toUpperCase() : f.moneda,
          plazoEntregaTexto: f.plazoEntregaTexto.trim() || ex.plazoEntregaTexto || f.plazoEntregaTexto,
          // Lo que el documento dice y antes se descartaba (auditoría 07-oct-2026): vigencia, IVA incluido y flete incluido.
          vigenciaAt: f.vigenciaAt || ex.vigenciaAt || '',
          ivaIncluido: f.precioUnitario.trim() ? f.ivaIncluido : !!ex.ivaIncluido,
          incluyeFlete: f.incluyeFlete || (ex.incluyeFlete != null && ex.fleteMonto == null && !f.fleteMonto.trim() ? (ex.incluyeFlete ? 'true' : 'false') : ''),
        }));
        // BUG REAL (14-sep-2026, reportado en vivo con la cotización de Trotec Chile): la
        // validación contra Obuma solo corría en el onBlur del campo RUT — un RUT que llega SOLO
        // del documento (nadie toca el campo a mano) nunca se validaba, y la persona guardaba sin
        // saber si el proveedor existía en Obuma o se iba a crear uno nuevo.
        if (rutParaValidar) validarProveedor(rutParaValidar);
      }
      const huboDatos = !!(ex && (ex.proveedorNombre || ex.proveedorRut || ex.precioUnitario != null || ex.plazoEntregaTexto));
      // Pedido explícito del usuario (15-sep-2026): "si yo subo la cotización tiene que poder
      // decirme algo... sobre todo si esa cotización tiene información más allá de los precios del
      // producto, algunos traen más cosas, pero solo algunos" — garantía, condiciones de pago,
      // vigencia, etc. Antes se extraían y se tiraban (ver notasAdicionales en compras-cotizacion-ocr.ts).
      const notasAdicionales: string[] = Array.isArray(ex?.notasAdicionales) ? ex.notasAdicionales : [];
      setArchivoExtraido({ estado: 'listo', url: data.archivoUrl, nombre: data.archivoNombre, textoCompleto: ex?.textoCompleto || null, huboDatos, notasAdicionales });
      if (huboDatos) toast.success('Datos leídos del documento', 'Revisa y corrige lo que haga falta antes de guardar.');
      else toast.error('No se pudo leer el documento con certeza', `${data.motivo ? `${data.motivo} ` : ''}Completa los datos a mano — el archivo igual queda adjunto.`);
      if (notasAdicionales.length > 0) toast.success('El documento trae más información', notasAdicionales.join(' · '));
    } catch (e: any) {
      setArchivoExtraido({ estado: 'error' });
      toast.error('No se pudo leer el documento', e.message);
    }
  };

  // Revisa el borrador contra los documentos del proyecto (bases, anexos propios, acta) — llamado
  // manual (botón), no automático: cada llamada lee/audita con Gemini y tiene costo, así que se
  // dispara cuando la persona lo pide, no en cada tecla.
  const revisarConAgente = async () => {
    setRevisionAgente({ estado: 'revisando' });
    try {
      // Pedido explícito del usuario (15-sep-2026: "no tengo dónde poner los días de entrega ni la
      // cantidad de productos... lo podemos sacar del costeo") — BUG REAL: al EDITAR una cotización
      // ya existente, `itemsCreacion` (el checkbox "¿a qué producto corresponde?") nunca se llena —
      // ese bloque solo se muestra al CREAR una cotización nueva — así que `productoElegido` daba
      // siempre `undefined` y la cantidad nunca se mandaba al agente. En modo edición, se saca del
      // propio `items` de la cotización (ya asignada a un producto) en vez del checkbox efímero.
      const cotizacionEnEdicion = editandoId != null ? cotizaciones.find(c => c.id === editandoId) : null;
      const productoIdEnEdicion = cotizacionEnEdicion?.items[0]?.productoId;
      const productoElegido = editandoId != null
        ? productos.find(p => p.id === productoIdEnEdicion)
        : productos.find(p => itemsCreacion[p.id]?.activo);
      const res = await fetch(`/api/compras/${negocioId}/agente-documentos`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productoDescripcion: productoElegido?.descripcion ?? null,
          descripcionLibre: form.descripcionLibre.trim() || null,
          cantidad: productoElegido?.cantidad ?? null,
          proveedorNombre: form.proveedorNombre.trim(),
          precioUnitario: parsearMontoCL(form.precioUnitario),
          descuentoPct: parsearMontoCL(form.descuentoPct),
          incluyeFlete: form.incluyeFlete ? form.incluyeFlete === 'true' : null,
          fleteMonto: parsearMontoCL(form.fleteMonto), despachoModalidad: form.despacho || null, fleteCondicion: form.condicion || null,
          plazoEntregaTexto: form.plazoEntregaTexto.trim() || null,
        }),
      });
      const data = await res.json();
      if (data.usoHoy) setUsoAgente(data.usoHoy);
      if (!res.ok || !data.success) throw new Error(data.error || 'El agente no pudo revisar el borrador.');
      setRevisionAgente({
        estado: 'listo', encontroDocumentos: data.encontroDocumentos, documentosLeidos: data.documentosLeidos || [],
        fuentes: data.fuentes || [],
        resumen: data.resumen || '', alertas: data.alertas || [], sugerencias: data.sugerencias || [],
      });
    } catch (e: any) {
      setRevisionAgente({ estado: 'error', mensaje: e.message });
    }
  };

  // Aplica una sugerencia del agente directo al campo correspondiente del formulario — la persona
  // sigue teniendo la última palabra (puede corregir después de aplicarla, o ignorarla).
  // Pedido explícito del usuario (15-sep-2026: "no me deja poner los días de entrega"): el botón
  // SÍ aplicaba el valor (verificado antes), pero no daba ninguna señal de que había pasado algo —
  // el campo que cambia (ej. "Plazo de entrega") suele estar arriba, fuera de la vista de la
  // sugerencia, así que sin un aviso la persona no tiene cómo saber que funcionó y asume que está
  // roto. Ahora confirma con un toast, mencionando el campo por su nombre legible.
  const CAMPO_LABEL: Record<string, string> = {
    proveedorNombre: 'Proveedor', precioUnitario: 'Precio unitario', descuentoPct: 'Descuento %',
    incluyeFlete: '¿Quién despacha?', fleteMonto: 'Monto de flete', plazoEntregaTexto: 'Plazo de entrega',
  };
  const aplicarSugerenciaAgente = (s: SugerenciaAgente) => {
    setForm(f => {
      switch (s.campo) {
        case 'proveedorNombre': return { ...f, proveedorNombre: s.valor };
        case 'precioUnitario': return { ...f, precioUnitario: s.valor };
        case 'descuentoPct': return { ...f, descuentoPct: s.valor };
        case 'incluyeFlete': return { ...f, incluyeFlete: s.valor === 'true' ? 'true' : s.valor === 'false' ? 'false' : f.incluyeFlete };
        case 'fleteMonto': return { ...f, fleteMonto: s.valor };
        case 'plazoEntregaTexto': return { ...f, plazoEntregaTexto: s.valor };
        default: return f;
      }
    });
    toast.success(`Campo actualizado: ${CAMPO_LABEL[s.campo] || s.campo}`, `Ahora dice "${s.valor}" — revisa arriba en el formulario y guarda cuando esté listo.`);
  };

  // Editar (pedido explícito, 14-sep-2026) — PATCH sobre la cotización existente, solo los campos
  // de cabecera (proveedor, precio, descuento, plazo, flete, vigencia, notas). No toca el archivo
  // ni los ítems ya asignados (eso sigue siendo "Asignar productos", aparte).
  const guardarEdicion = async () => {
    if (!form.proveedorNombre.trim() || editandoId == null) return;
    setGuardandoForm(true);
    try {
      const precioUnitarioBrutoForm = parsearMontoCL(form.precioUnitario);
      const descuentoPctForm = parsearMontoCL(form.descuentoPct);
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${editandoId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proveedorNombre: form.proveedorNombre.trim(), proveedorRut: form.proveedorRut.trim() || null,
          descripcionLibre: form.descripcionLibre.trim() || null,
          precioUnitario: precioUnitarioBrutoForm, descuentoPct: descuentoPctForm,
          moneda: form.moneda,
          plazoEntregaTexto: form.plazoEntregaTexto.trim() || null,
          incluyeFlete: form.incluyeFlete ? form.incluyeFlete === 'true' : null,
          fleteMonto: parsearMontoCL(form.fleteMonto), despachoModalidad: form.despacho || null, fleteCondicion: form.condicion || null,
          vigenciaAt: form.vigenciaAt || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo editar');
      toast.success('Cotización actualizada', 'Si esto cambia lo que ya estaba aprobado, los hitos de aprobación vuelven a pendiente.');
      cancelarFormulario();
      await cargar();
      recargarCompartido();
    } catch (e: any) {
      toast.error('No se pudo editar la cotización', e.message);
    } finally {
      setGuardandoForm(false);
    }
  };

  const cancelarFormulario = () => {
    setForm({ proveedorNombre: '', proveedorRut: '', origen: 'texto', descripcionLibre: '', precioUnitario: '', descuentoPct: '', moneda: 'CLP', plazoEntregaTexto: '', incluyeFlete: '', fleteMonto: '', despacho: '', condicion: '', vigenciaAt: '', ivaIncluido: false, ivaNeto: false });
    setHistoricoProveedor({ estado: 'idle' });
    setArchivo(null);
    setArchivoExtraido({ estado: 'idle' });
    setItemsCreacion({});
    setEditandoId(null);
    setFormAbierto(false);
    // Reset de la revisión del agente (bug encontrado, 14-sep-2026): si no se limpia acá, las
    // alertas/sugerencias de la cotización anterior quedaban pegadas al abrir/editar otra distinta
    // — con el riesgo de que alguien apretara "Usar" sobre una sugerencia que no correspondía.
    setRevisionAgente({ estado: 'idle' });
  };

  const iniciarEdicion = (c: Cotizacion) => {
    // El formulario lee en formato chileno («1187.5» sería 11875): decimales con coma. El flete se guarda en pesos y se edita en la moneda de la cotización.
    const campo = (n: number) => String(n).replace('.', ',');
    const flete = c.fleteMonto != null && c.moneda !== 'CLP' && c.tipoCambioUsado ? Math.round(c.fleteMonto / c.tipoCambioUsado * 100) / 100 : c.fleteMonto ?? fleteEnDolares(c.notas);
    setForm({
      proveedorNombre: c.proveedorNombre, proveedorRut: c.proveedorRut || '',
      origen: c.origen, descripcionLibre: c.descripcionLibre || '',
      precioUnitario: c.precioUnitarioBruto != null ? campo(c.precioUnitarioBruto) : (c.precioUnitario != null ? campo(c.precioUnitario) : ''),
      descuentoPct: c.descuentoPct != null ? campo(c.descuentoPct) : '',
      moneda: c.moneda, plazoEntregaTexto: c.plazoEntregaTexto || '',
      incluyeFlete: c.incluyeFlete == null ? '' : (c.incluyeFlete ? 'true' : 'false'),
      fleteMonto: flete != null ? campo(flete) : '',
      despacho: c.despachoModalidad ?? '', condicion: c.fleteCondicion ?? '',
      vigenciaAt: c.vigenciaAt ?? '', ivaIncluido: false, ivaNeto: false,
    });
    setEditandoId(c.id);
    setFormAbierto(true);
    setHistoricoProveedor({ estado: 'idle' });
    setRevisionAgente({ estado: 'idle' });
  };

  const restaurarCotizacion = async (deshacerId: number) => {
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/restaurar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deshacerId }) });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo restaurar');
      toast.success('Cotización restaurada', data.proveedor ? `${data.proveedor} volvió con sus productos y extras.` : undefined);
      await cargar();
      recargarCompartido();
    } catch (e: any) {
      toast.error('No se pudo restaurar la cotización', e.message);
    }
  };

  const eliminarCotizacion = async (id: number) => {
    const c = cotizaciones.find(x => x.id === id);
    const ok = await confirmar({
      titulo: '¿Eliminar esta cotización?',
      mensaje: `${c?.proveedorNombre ?? 'Cotización'} (#${id}). Se borra también su auditoría. Después puedes apretar «Deshacer» unos segundos.`,
      confirmarLabel: 'Eliminar', peligro: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo eliminar');
      toast.success('Cotización eliminada', undefined, data.deshacerId ? {
        label: 'Deshacer',
        onClick: () => { void restaurarCotizacion(data.deshacerId); },
      } : undefined);
      await cargar();
      recargarCompartido();
    } catch (e: any) {
      toast.error('No se pudo eliminar la cotización', e.message);
    }
  };

  const crearCotizacion = async () => {
    if (!form.proveedorNombre.trim() && !archivo) return;
    setGuardandoForm(true);
    try {
      // Descuento (pedido explícito, 14-sep-2026: cotización de Trotec con 4% de descuento que el
      // sistema no capturaba en ningún lado). El precio del producto (arriba) manda el BRUTO — el
      // backend calcula el neto solo (registrarCotizacion). Acá, además, si dejaste el precio de UN
      // ítem en blanco (checklist de abajo), se le pone el NETO ya calculado por defecto — sin esto
      // el descuento quedaba solo en la cabecera de la cotización y nunca llegaba al cuadro
      // comparativo/escenarios, que leen el precio de cada ítem, no el de la cabecera.
      const precioUnitarioBrutoForm = parsearMontoCL(form.precioUnitario);
      const descuentoPctForm = parsearMontoCL(form.descuentoPct);
      const precioSinDscto = precioUnitarioBrutoForm != null && form.ivaIncluido && form.moneda === 'CLP' ? netoDesdeBruto(precioUnitarioBrutoForm) : precioUnitarioBrutoForm;
      const precioUnitarioNetoForm = (precioSinDscto != null && descuentoPctForm != null && descuentoPctForm > 0 && descuentoPctForm < 100)
        ? Math.round(precioSinDscto * (1 - descuentoPctForm / 100))
        : precioSinDscto;
      const items = Object.entries(itemsCreacion).filter(([, v]) => v.activo)
        .map(([productoId, v]) => ({
          productoId: Number(productoId),
          precioUnitario: v.precioUnitario.trim() ? parsearMontoCL(v.precioUnitario) : precioUnitarioNetoForm,
          cumple: v.cumple,
        }));
      // §8.3: "todos los formatos posibles". Tres caminos:
      //  1. Archivo YA leído (leerArchivo ya lo subió y extrajo) — va por JSON reusando esa URL, sin
      //     volver a subir el mismo documento ni pagar el OCR dos veces.
      //  2. Archivo elegido pero la lectura falló o no alcanzó a correr — respaldo: multipart, como
      //     antes (el backend sube y extrae de nuevo).
      //  3. Sin archivo (texto pegado, correo copiado, llamada telefónica) — JSON directo.
      let res: Response;
      if (archivoExtraido.estado === 'listo') {
        res = await fetch(`/api/compras/${negocioId}/cotizaciones`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            proveedorNombre: form.proveedorNombre.trim(), proveedorRut: form.proveedorRut.trim() || null,
            origen: form.origen,
            descripcionLibre: form.descripcionLibre.trim() || archivoExtraido.textoCompleto || null,
            precioUnitario: precioUnitarioBrutoForm, descuentoPct: descuentoPctForm,
            moneda: form.moneda,
            plazoEntregaTexto: form.plazoEntregaTexto.trim() || null,
            incluyeFlete: form.incluyeFlete ? form.incluyeFlete === 'true' : null,
            fleteMonto: parsearMontoCL(form.fleteMonto), despachoModalidad: form.despacho || null, fleteCondicion: form.condicion || null,
            vigenciaAt: form.vigenciaAt || null, ivaIncluido: form.ivaIncluido || undefined,
            archivoUrl: archivoExtraido.url, archivoNombre: archivoExtraido.nombre,
            items: items.length > 0 ? items : undefined,
          }),
        });
      } else if (archivo) {
        const fd = new FormData();
        fd.set('file', archivo);
        fd.set('proveedorNombre', form.proveedorNombre.trim());
        if (form.proveedorRut.trim()) fd.set('proveedorRut', form.proveedorRut.trim());
        fd.set('origen', form.origen);
        if (form.descripcionLibre.trim()) fd.set('descripcionLibre', form.descripcionLibre.trim());
        if (form.precioUnitario) fd.set('precioUnitario', form.precioUnitario);
        if (form.descuentoPct) fd.set('descuentoPct', form.descuentoPct);
        if (form.moneda !== 'CLP') fd.set('moneda', form.moneda);
        if (form.plazoEntregaTexto.trim()) fd.set('plazoEntregaTexto', form.plazoEntregaTexto.trim());
        if (form.incluyeFlete) fd.set('incluyeFlete', form.incluyeFlete);
        if (form.fleteMonto) fd.set('fleteMonto', form.fleteMonto);
        if (form.despacho) fd.set('despachoModalidad', form.despacho);
        if (form.condicion) fd.set('fleteCondicion', form.condicion);
        if (form.ivaIncluido) fd.set("ivaIncluido", "true");
        else if (form.ivaNeto) fd.set("modoIva", "neto");
        if (form.vigenciaAt) fd.set('vigenciaAt', form.vigenciaAt);
        if (items.length > 0) fd.set('items', JSON.stringify(items));
        res = await fetch(`/api/compras/${negocioId}/cotizaciones`, { method: 'POST', body: fd });
      } else {
        res = await fetch(`/api/compras/${negocioId}/cotizaciones`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            proveedorNombre: form.proveedorNombre.trim(), proveedorRut: form.proveedorRut.trim() || null,
            origen: form.origen, descripcionLibre: form.descripcionLibre.trim() || null,
            precioUnitario: precioUnitarioBrutoForm, descuentoPct: descuentoPctForm,
            moneda: form.moneda,
            plazoEntregaTexto: form.plazoEntregaTexto.trim() || null,
            incluyeFlete: form.incluyeFlete ? form.incluyeFlete === 'true' : null,
            fleteMonto: parsearMontoCL(form.fleteMonto), despachoModalidad: form.despacho || null, fleteCondicion: form.condicion || null,
            vigenciaAt: form.vigenciaAt || null, ivaIncluido: form.ivaIncluido || undefined,
            items: items.length > 0 ? items : undefined,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo registrar');
      if (data.fichaTecnica) toast.warning('Parece una ficha técnica, no una cotización', 'No trae precio ni proveedor. Si lo es, pásala a Fichas técnicas; si es otro documento, no hagas nada.', { label: 'Sí, es una ficha', onClick: () => { fetch(`/api/compras/${negocioId}/cotizaciones/${data.id}/fichas`, { method: 'POST' }).then(r => r.json()).then(d => { if (!d.success) throw new Error(d.error || 'No se pudo leer'); window.dispatchEvent(new CustomEvent('compras:fichas-cambio')); return fetch(`/api/compras/${negocioId}/cotizaciones/${data.id}/validar-ficha`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ esFicha: true }) }); }).then(() => cargar()).catch((e: any) => toast.error('No se pudo pasar a fichas', e.message)); } });
      else toast.success('Cotización registrada');
      cancelarFormulario();
      await cargar();
      recargarCompartido(); // mueve el badge de "Costeo y Auditoría" en el stepper
    } catch (e: any) {
      toast.error('No se pudo registrar la cotización', e.message);
    } finally {
      setGuardandoForm(false);
    }
  };

  const homologar = async (id: number) => {
    setHomologando(id);
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${id}/homologar`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo homologar');
      toast.success('Cotización homologada', `${data.items} producto(s) mapeado(s).`);
      await cargar();
      recargarCompartido();
    } catch (e: any) {
      toast.error('No se pudo homologar', e.message);
    } finally {
      setHomologando(null);
    }
  };

  // «Corregir pareo»: el reparto automático de las líneas de TODAS las cotizaciones entre los productos (pareo global) corre solo después
  // de leer cada cotización; este botón lo repite si quedó mal (no toca lo que una persona asignó ni lo ya aprobado o comprado).
  const [pareando, setPareando] = useState(false);
  const corregirPareo = async () => {
    setPareando(true);
    try {
      const res = await fetch(`/api/compras/${negocioId}/parear`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo corregir el pareo');
      if (!data.ejecutado) toast.info('Sin cambios', data.motivo || 'No se cambió nada.');
      else toast.success('Pareo corregido', `${data.asignados} asignación(es) nuevas o cambiadas, ${data.quitados} reemplazadas, ${data.sinRespaldo || 0} sin respaldo del documento (se dejaron, revísalas), ${data.saltados} sin tocar (de una persona o ya avanzadas).${data.sinCuadrar?.length ? ` Ojo: ${data.sinCuadrar.join(' · ')}.` : ''}`);
      await cargar();
      recargarCompartido();
    } catch (e: any) {
      toast.error('No se pudo corregir el pareo', e.message);
    } finally {
      setPareando(false);
    }
  };

  // Asignación MANUAL de productos a una cotización (§8.7) — corrige o reemplaza lo que decidió la
  // IA, o evita depender de ella cuando el comprador ya sabe con certeza a qué productos corresponde.
  const [asignandoId, setAsignandoId] = useState<number | null>(null);
  const [borradorAsignacion, setBorradorAsignacion] = useState<Record<number, { activo: boolean; precioUnitario: string; cumple: Cumple; incluido?: boolean }>>({});
  const [guardandoAsignacion, setGuardandoAsignacion] = useState(false);

  const abrirAsignacion = (c: Cotizacion) => {
    if (dolaresPorConfirmar(c)) { toast.info('Esta cotización está en dólares', 'Primero responde si se pasa a pesos; después se asigna a los productos.'); return; }
    setAsignandoId(c.id);
    const draft: typeof borradorAsignacion = {};
    for (const p of productos) {
      const existente = c.items.find(it => it.productoId === p.id);
      // Antes, al marcar un producto sin cotizar se le precargaba el precio de la cotización (el del horno al carro). Ahora arranca vacío.
      const base = existente?.precioBase ?? existente?.precioUnitario ?? null;
      draft[p.id] = { activo: !!existente, incluido: existente ? vaIncluidoEnOtro(existente) : false, precioUnitario: base != null && (base !== 0 || (existente?.adicionales.length ?? 0) > 0) ? String(base).replace('.', ',') : '', /* un kit (base $0 + componentes) conserva su 0: en blanco el servidor le ponía el precio de la cotización y la pieza contaba dos veces */ cumple: existente?.cumple || 'CUMPLE' };
    }
    setBorradorAsignacion(draft);
  };

  const guardarAsignacion = async (cotizacionId: number) => {
    setGuardandoAsignacion(true);
    try {
      const items = Object.entries(borradorAsignacion).filter(([, v]) => v.activo)
        .map(([productoId, v]) => ({ productoId: Number(productoId), precioUnitario: v.incluido ? null : parsearMontoCL(v.precioUnitario), cumple: v.cumple, incluido: v.incluido === true }));
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${cotizacionId}/items`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar');
      toast.success('Asignación guardada');
      setAsignandoId(null);
      await cargar();
      recargarCompartido();
    } catch (e: any) {
      toast.error('No se pudo guardar la asignación', e.message);
    } finally {
      setGuardandoAsignacion(false);
    }
  };

  // Antes `window.prompt` para la justificación (spec §8.10.4) — mismo criterio que el resto de la
  // sesión: un campo real en pantalla, no un diálogo nativo sin estilo y fácil de cancelar sin querer.
  const [confirmandoTipo, setConfirmandoTipo] = useState<TipoEscenario | null>(null);
  const [justificacionEscenario, setJustificacionEscenario] = useState('');

  const elegir = async (tipo: TipoEscenario, justificacion: string | null) => {
    setEligiendo(tipo);
    try {
      const res = await fetch(`/api/compras/${negocioId}/escenarios`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo, justificacion }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo elegir');
      toast.success('Escenario elegido', 'Queda registrado para la aprobación de compra.');
      setConfirmandoTipo(null); setJustificacionEscenario('');
      await cargar();
    } catch (e: any) {
      toast.error('No se pudo elegir el escenario', e.message);
    } finally {
      setEligiendo(null);
    }
  };

  // Evalúa (sin guardar) la compra que se va armando: costo, flete, plazo, viajes y avisos. Con una pequeña espera para no consultar en cada clic.
  // Solo si cambió algo de verdad: las cotizaciones se recargan cada 8 s mientras falte un dictamen y, aunque llegaran iguales, se recalculaba.
  const datosCompra = useMemo(() => JSON.stringify([cotizaciones, productos]), [cotizaciones, productos]);
  const marcasCompra = json(compra);
  useEffect(() => {
    if (marcasCompra === '{}') { setEvaluacion(null); setEvaluando(false); return; }
    let vigente = true;   // una respuesta atrasada no pisa a la más nueva
    setEvaluando(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/compras/${negocioId}/escenarios`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seleccion: JSON.parse(marcasCompra) }) });
        const d = await r.json();
        if (vigente && d.success) setEvaluacion({ combinacion: d.combinacion, faltan: d.faltan || [], sinOferta: d.sinOferta || [], errores: d.errores || [], yaEnOtraOc: d.yaEnOtraOc || [] });
      } catch { /* sin evaluación: se reintenta con el próximo cambio */ } finally { if (vigente) setEvaluando(false); }
    }, 250);
    return () => { vigente = false; clearTimeout(t); };
  }, [marcasCompra, negocioId, datosCompra]);

  const cambiarFlete = async (cotizacionId: number, elegido: boolean) => {
    try {
      if (!(await guardarFleteElegido(negocioId, cotizacionId, elegido))) return;
      toast.success(elegido ? 'Flete agregado' : 'Flete quitado', elegido ? 'Se suma aparte de los productos.' : 'Ya no se suma a la compra.');
      await cargar(); recargarCompartido();
    } catch (e: any) { toast.error('No se pudo cambiar el flete', e.message); }
  };

  // Un clic en el precio de un proveedor = «este producto se lo compro a él» (otro clic en el mismo, lo quita).
  const elegirCelda = (productoId: number, cotizacionId: number) =>
    setCompra(c => {
      const n = { ...c };
      if (n[productoId] === cotizacionId) delete n[productoId];
      else n[productoId] = cotizacionId;   // 2-dic (dueño): también se puede elegir una reemplazada por otra más nueva del mismo proveedor
      return n;
    });
  // «Comprar todo aquí»: todo lo que esa cotización cubre, a ese proveedor (los productos que no cubre quedan como estaban).
  const comprarTodoAqui = (cotizacionId: number) => {
    const c = cotizaciones.find(x => x.id === cotizacionId);
    if (!c) return;
    const reemp = cotizacionesReemplazadas(cotizaciones);
    setCompra(prev => { const n = { ...prev }; for (const it of c.items) if (!reemp.has(`${cotizacionId}:${it.productoId}`)) n[it.productoId] = cotizacionId; return n; });
  };

  if (loading) return <div className="flex items-center justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-zinc-400" /></div>;

  return (
    <div className="space-y-3">
      {soloLectura && <div role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900"><b>Solo lectura.</b> Tu perfil (Auditor de Compras) entra desde la aprobación de la compra; aquí no sube ni modifica cotizaciones ni fichas. Lo hace el encargado o el coencargado del negocio.</div>}
      <PasosCotizacion vista={vista} onElegir={setVista} cotizaciones={cotizaciones.length} paraNegociar={negociacion.length}
        comparado={!!elegidaComb || (productos.length > 0 && productos.every(p => compra[p.id] != null))} elegida={!!elegidaComb} />
      <div className={vista === 'subir' ? 'space-y-3' : 'hidden'}>
      {(() => {
        const vigentes = productos.filter(p => p.subestado !== 'RENUNCIADO' && p.subestado !== 'NO_ADJUDICADA');
        const sinPrecio = vigentes.filter(p => !cotizaciones.some(c => c.items.some(i => i.productoId === p.id)));
        return (
          <GuiaPaso titulo="Qué hacer aquí" estado={sinPrecio.length === 0 && vigentes.length > 0
            ? { ok: true, texto: `Los ${vigentes.length} productos ya tienen al menos un precio. Puedes pasar a comparar.` }
            : { ok: false, texto: sinPrecio.length ? `Faltan ${sinPrecio.length} producto${sinPrecio.length === 1 ? '' : 's'} sin precio: ${sinPrecio.slice(0, 3).map(p => p.descripcion.split(' ').slice(0, 4).join(' ')).join(', ')}${sinPrecio.length > 3 ? '…' : ''}.` : 'Todavía no hay cotizaciones cargadas.' }}
            pasos={['Pulsa «Cargar varias cotizaciones» y sube todos los PDF o fotos que te mandaron los proveedores: el sistema los lee solo y detecta proveedor, productos y precios.', 'Revisa abajo que cada cotización quedó con sus productos y precios (si algo está mal, usa «Productos» o «Más»).', 'Cuando todas estén cargadas, pulsa «Siguiente: comparar precios».']} />
        );
      })()}
      <details className="rounded-xl border border-zinc-200 bg-white">
        <summary className="cursor-pointer px-4 py-2.5 text-[12.5px] font-semibold text-zinc-600 hover:text-zinc-900">Ver el resumen de precios por producto (opcional)</summary>
        <div className="p-2"><CoberturaCotizaciones productos={productos} cotizaciones={cotizaciones} costeado={costeado} linksCosteo={linksCosteo} /></div>
      </details>

      {/* Aviso proactivo (pedido explícito, 14-sep-2026): "ojo, le hemos comprado esto antes" —
          cruza los productos de ESTE negocio contra el historial real de compras, 100% local (ya
          no pega contra Obuma en vivo). Se ve apenas se carga la pantalla, sin que nadie lo pida. */}
      {sugerenciasHistorial.length > 0 && (
        <Banner variante="info">
          <details>
          <summary className="cursor-pointer font-semibold">Hay proveedores con compras anteriores parecidas ({sugerenciasHistorial.length} producto{sugerenciasHistorial.length === 1 ? '' : 's'}) — ver</summary>
          <p className="text-[11.5px] text-zinc-500 mt-1">Toca un proveedor para ver sus datos de contacto y lo que le hemos comprado.</p>
          <ul className="mt-1.5 space-y-2">
            {sugerenciasHistorial.map(s => (
              <li key={s.productoId} className="text-[12px]">
                <span className="font-semibold">{s.descripcion}</span>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {s.sugerencias.slice(0, 3).map(prov => (
                    <button key={prov.obumaProveedorId} type="button"
                      onClick={() => setFichaProveedor({ proveedorId: prov.proveedorId, obumaProveedorId: prov.obumaProveedorId, nombreEmpresa: prov.nombreEmpresa, rut: prov.rut, productosParecidos: prov.productos.map(p => p.nombre) })}
                      title="Ver ficha del proveedor"
                      className="text-left text-[11.5px] font-medium text-teal-800 bg-white border border-teal-200 hover:border-teal-500 hover:bg-teal-50 px-2 py-1 rounded-md transition-colors">
                      <span className="font-semibold">{prov.nombreEmpresa}</span> · {prov.productos.reduce((n, p) => n + p.veces, 0)}× “{prov.productos[0]?.nombre}”
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          </details>
        </Banner>
      )}
      <ProveedorFichaModal prov={fichaProveedor} onClose={() => setFichaProveedor(null)} />

      <div className="bg-white rounded-xl border border-zinc-200 overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-zinc-50 border-b border-zinc-100">
          <p className="text-[13.5px] font-semibold text-zinc-700 flex items-center gap-1.5"><Gavel size={15} /> Cotizaciones recibidas{cotizaciones.length > 0 && <span className="text-zinc-400 font-semibold">({cotizaciones.length})</span>}</p>
          {puedeOperar && (
            <div className="flex items-center gap-2 flex-wrap justify-end">
              <button onClick={() => setMasivaAbierta(v => !v)} title="Sube de una vez todas las cotizaciones (PDF, foto, Word o Excel): el sistema lee cada una y detecta proveedor, productos y precios." className="flex items-center gap-2 text-[13.5px] font-semibold text-white bg-teal-600 hover:bg-teal-700 shadow-sm px-5 py-2.5 rounded-xl focus-visible:ring-2 focus-visible:ring-teal-400 outline-none">
                <Paperclip size={17} /> Cargar varias cotizaciones
              </button>
              <button onClick={() => setDirectaAbierta(d => (d ? null : {}))} title="Para ítems que no se cotizan (ferretería, retail): anota a quién se compra y a qué precio, sin documento." className="flex items-center gap-1 text-[12px] font-semibold text-zinc-600 hover:text-zinc-900 border border-zinc-200 bg-white hover:bg-zinc-50 px-2.5 py-1 rounded-lg">
                <Plus size={13} /> Compra directa
              </button>
              <button onClick={() => (formAbierto ? cancelarFormulario() : setFormAbierto(true))} className="flex items-center gap-1 text-[12px] font-semibold text-zinc-600 hover:text-zinc-900 border border-zinc-200 bg-white hover:bg-zinc-50 px-2.5 py-1 rounded-lg">
                <Plus size={13} /> Registrar una a mano
              </button>
            </div>
          )}
        </div>

        {/* Los tres formularios de carga se abren en un modal: dentro de la tarjeta se perdían entre la lista. */}
        <Modal open={!!directaAbierta && puedeOperar} onClose={() => setDirectaAbierta(null)} size="lg" title="Compra rápida — sin cotización">
          {directaAbierta && (
            <CompraDirectaPanel key={directaAbierta.productoId ?? 'nueva'} negocioId={negocioId} inicial={directaAbierta}
              productos={productos.filter(p => p.subestado !== 'RENUNCIADO' && p.subestado !== 'NO_ADJUDICADA').map(p => ({ id: p.id, descripcion: p.descripcion }))}
              onRegistrada={async () => { await cargar(); recargarCompartido(); }} onCerrar={() => setDirectaAbierta(null)} />
          )}
        </Modal>

        <Modal open={masivaAbierta && puedeOperar} onClose={() => setMasivaAbierta(false)} size="lg" title="Cargar varias cotizaciones a la vez">
          <CotizacionesMasivas negocioId={negocioId} productos={productos}
            onTerminado={async () => { await cargar(); recargarCompartido(); }} />
        </Modal>

        <Modal open={formAbierto && puedeOperar} onClose={cancelarFormulario} size="lg" title={editandoId != null ? 'Editar cotización' : 'Registrar cotización a mano'}>
          <div className="space-y-3.5">
            {editandoId != null && (() => {
              // Pedido explícito del usuario (15-sep-2026: "no tengo dónde poner... la cantidad de
              // productos... lo podemos sacar del costeo") — la cantidad NO es un dato de la
              // cotización, es del producto ya asignado (ver "Asignar productos", aparte). Antes
              // esto solo decía "no se toca acá" sin mostrar qué hay — ahora muestra el producto y
              // la cantidad real (de Costeo), para que quede a la vista sin tener que adivinar.
              const cot = cotizaciones.find(c => c.id === editandoId);
              const asignados = (cot?.items || []).map(it => productos.find(p => p.id === it.productoId)).filter((p): p is Producto => !!p);
              return (
                <p className="text-xs font-semibold text-tinta-2 bg-slate-50 border border-linea rounded-lg px-2 py-1">
                  Editando cotización — el archivo no se toca acá.{' '}
                  {asignados.length > 0
                    ? <>Producto/cantidad asignados: {asignados.map(p => `${p.descripcion} (${p.cantidad ?? '?'} un.)`).join(', ')} — para cambiarlo, usa <span className="underline">Asignar productos</span>.</>
                    : <>Todavía no está asignada a ningún producto — usa <span className="underline">Asignar productos</span> para vincularla (ahí se define la cantidad).</>}
                </p>
              );
            })()}
            {editandoId == null && productos.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-tinta">¿A qué producto(s) corresponde? <span className="font-normal text-tinta-3">(opcional)</span></p>
                <p className="text-xs text-tinta-3">Si lo sabes con certeza, márcalo acá y no hará falta «Asignar productos» después. Si no marcas nada, la cotización se homologa sola apenas guardes.</p>
                <div className="border border-linea rounded-lg divide-y divide-linea max-h-56 overflow-y-auto">
                  {productos.map(p => {
                    const draft = itemsCreacion[p.id] || { activo: false, precioUnitario: '', cumple: 'CUMPLE' as Cumple };
                    return (
                      <label key={p.id} className={`flex items-center gap-3 px-3 py-2 cursor-pointer ${draft.activo ? 'bg-marca-suave' : 'hover:bg-slate-50'}`}>
                        <input type="checkbox" checked={draft.activo} className="accent-teal-600 w-4 h-4"
                          onChange={e => setItemsCreacion(b => ({ ...b, [p.id]: { ...draft, activo: e.target.checked } }))} />
                        <span className="text-sm text-tinta flex-1 min-w-0 truncate" title={p.descripcion}>{p.descripcion}</span>
                        {draft.activo && (
                          <input inputMode="numeric" value={draft.precioUnitario} placeholder={`Precio unitario${form.moneda !== 'CLP' ? ` (${form.moneda})` : ''}`}
                            onClick={e => e.preventDefault()}
                            onChange={e => setItemsCreacion(b => ({ ...b, [p.id]: { ...draft, precioUnitario: e.target.value } }))}
                            className="w-40 h-9 text-sm border border-linea rounded-lg px-2.5 bg-white outline-none focus:border-marca focus:ring-2 focus:ring-marca/20" />
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input value={form.proveedorNombre} onChange={e => setForm(f => ({ ...f, proveedorNombre: e.target.value }))}
                placeholder="Proveedor (nombre)" className="h-10 text-sm text-tinta border border-linea rounded-lg px-3 bg-white outline-none transition-colors focus:border-marca focus:ring-2 focus:ring-marca/20 placeholder:text-tinta-3 dark:bg-slate-900 dark:border-slate-700" />
              <input value={form.proveedorRut} onChange={e => setForm(f => ({ ...f, proveedorRut: e.target.value }))} onBlur={() => validarProveedor()}
                placeholder="RUT (opcional)" className="h-10 text-sm text-tinta border border-linea rounded-lg px-3 bg-white outline-none transition-colors focus:border-marca focus:ring-2 focus:ring-marca/20 placeholder:text-tinta-3 dark:bg-slate-900 dark:border-slate-700" />
              <Select value={form.origen} onChange={v => setForm(f => ({ ...f, origen: v as Origen }))}
                options={(Object.keys(ORIGEN_LABEL) as Origen[]).map(o => ({ value: o, label: ORIGEN_LABEL[o] }))} minWidth={120} />
            </div>
            {/* Validación del proveedor contra Obuma (pedido explícito, 14-sep-2026: "todo lo que
                ingresemos debe estar validado") — corre al salir del campo RUT Y apenas el
                documento lo autocompleta solo (ver leerArchivo). Tres estados posibles. */}
            {historicoProveedor.estado === 'cargando' && (
              <p className="text-xs text-tinta-3 flex items-center gap-1"><Loader2 size={10} className="animate-spin" /> Validando el RUT contra Obuma…</p>
            )}
            {historicoProveedor.estado === 'listo' && historicoProveedor.validacion === 'rut_generico' && (
              <div className="text-xs text-tinta-2 bg-slate-50 border border-linea rounded-lg px-2 py-2 space-y-1.5">
                <p className="flex items-center gap-1"><Link2 size={11} /> RUT genérico de proveedores extranjeros: elige cuál es en Obuma.</p>
                {(historicoProveedor.candidatos ?? []).length === 0
                  ? <p className="text-amber-700">No encontré proveedores con este RUT en Obuma: escribe el nombre a mano.</p>
                  : <select value={(historicoProveedor.candidatos ?? []).find(c => c.nombre === form.proveedorNombre.replace(/\s+/g, ' ').trim())?.obumaId ?? ''}
                      onChange={e => { const c = (historicoProveedor.candidatos ?? []).find(x => x.obumaId === e.target.value); if (c) setForm(f => ({ ...f, proveedorNombre: c.nombre })); }}
                      className="w-full h-9 text-sm text-tinta border border-linea rounded-lg px-2 bg-white outline-none focus:border-marca focus:ring-2 focus:ring-marca/20">
                      <option value="">Elige el proveedor ({(historicoProveedor.candidatos ?? []).length} con este RUT)…</option>
                      {(historicoProveedor.candidatos ?? []).map(c => <option key={c.obumaId} value={c.obumaId}>{c.nombre}{c.activo ? '' : ' (inactivo)'}</option>)}
                    </select>}
              </div>
            )}
            {historicoProveedor.estado === 'listo' && historicoProveedor.validacion === 'en_catalogo' && (
              <p className="text-xs text-exito bg-emerald-50/60 border border-emerald-200 rounded-lg px-2 py-1 flex items-center gap-1">
                <ShieldCheck size={11} /> Proveedor validado — reconocido en Obuma como <b>{historicoProveedor.nombreEmpresa}</b>.
                {historicoProveedor.historico && ` Ya le compramos antes${historicoProveedor.historico.ultimaOcFolio ? ` — última OC ${historicoProveedor.historico.ultimaOcFolio}` : ''}${historicoProveedor.historico.ultimaOcFecha ? ` (${historicoProveedor.historico.ultimaOcFecha})` : ''}.`}
              </p>
            )}
            {historicoProveedor.estado === 'listo' && historicoProveedor.validacion === 'en_obuma_no_catalogo' && (
              <p className="text-xs text-tinta-2 bg-slate-50 border border-linea rounded-lg px-2 py-1 flex items-center gap-1">
                <Link2 size={11} /> Existe en Obuma como <b>{historicoProveedor.nombreEmpresa}</b> pero todavía no está en nuestro catálogo — se enlaza solo al guardar.
              </p>
            )}
            {historicoProveedor.estado === 'listo' && historicoProveedor.validacion === 'no_existe_en_obuma' && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 flex items-center gap-1">
                <AlertTriangle size={11} /> Este RUT NO existe en Obuma — al guardar se crea un proveedor nuevo solo en Licitank (no en Obuma).
              </p>
            )}
            <textarea rows={3} value={form.descripcionLibre} onChange={e => setForm(f => ({ ...f, descripcionLibre: e.target.value }))}
              placeholder="Qué cotizó (productos, condiciones)…" className="w-full h-10 text-sm text-tinta border border-linea rounded-lg px-3 bg-white outline-none transition-colors focus:border-marca focus:ring-2 focus:ring-marca/20 placeholder:text-tinta-3 dark:bg-slate-900 dark:border-slate-700" />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <input inputMode="numeric" value={form.precioUnitario} onChange={e => setForm(f => ({ ...f, precioUnitario: e.target.value }))}
                placeholder="Precio unitario" className="h-10 text-sm text-tinta border border-linea rounded-lg px-3 bg-white outline-none transition-colors focus:border-marca focus:ring-2 focus:ring-marca/20 placeholder:text-tinta-3 dark:bg-slate-900 dark:border-slate-700" />
              {/* Descuento (pedido explícito, 14-sep-2026: cotización de Trotec con 4% de descuento
                  que antes no había dónde tipear — se perdía y el precio quedaba con el bruto). */}
              <input inputMode="numeric" value={form.descuentoPct} onChange={e => setForm(f => ({ ...f, descuentoPct: e.target.value }))}
                placeholder="Descuento % (opcional)" className="h-10 text-sm text-tinta border border-linea rounded-lg px-3 bg-white outline-none transition-colors focus:border-marca focus:ring-2 focus:ring-marca/20 placeholder:text-tinta-3 dark:bg-slate-900 dark:border-slate-700" />
              <Select value={form.moneda} onChange={v => setForm(f => ({ ...f, moneda: v }))} minWidth={90}
                options={MONEDAS_SOPORTADAS.map(m => ({ value: m, label: m }))} />
              <input value={form.plazoEntregaTexto} onChange={e => setForm(f => ({ ...f, plazoEntregaTexto: e.target.value }))}
                placeholder="Plazo de entrega" className="h-10 text-sm text-tinta border border-linea rounded-lg px-3 bg-white outline-none transition-colors focus:border-marca focus:ring-2 focus:ring-marca/20 placeholder:text-tinta-3 dark:bg-slate-900 dark:border-slate-700" />
            </div>
            {editandoId == null && form.moneda === 'CLP' && (
              <label className="flex flex-wrap items-center gap-2 text-xs text-tinta-2" data-testid="cotizacion-modo-iva">
                <span className="font-semibold">Los precios del documento son:</span>
                <select value={form.ivaIncluido ? 'iva' : form.ivaNeto ? 'neto' : 'auto'}
                  onChange={e => setForm(f => ({ ...f, ivaIncluido: e.target.value === 'iva', ivaNeto: e.target.value === 'neto' }))}
                  className="h-8 text-xs border border-linea rounded-lg px-2 bg-white">
                  <option value="auto">Que la IA lo deduzca del documento</option>
                  <option value="neto">NETOS (+ IVA aparte)</option>
                  <option value="iva">CON IVA incluido (se pasan a neto ÷ 1,19)</option>
                </select>
                <span className="text-tinta-3">Una hoja a mano o una foto casi nunca lo dice: confírmalo aquí o después con «Son con IVA».</span>
              </label>
            )}
            {form.precioUnitario.trim() && form.descuentoPct.trim() && parsearMontoCL(form.descuentoPct) != null && (parsearMontoCL(form.descuentoPct) as number) > 0 && (
              <p className="text-xs text-exito bg-emerald-50/60 border border-emerald-200 rounded-lg px-2 py-1">
                Bruto {fmtCLP(parsearMontoCL(form.precioUnitario))} − {form.descuentoPct}% de descuento = <b>neto {fmtCLP(Math.round((parsearMontoCL(form.precioUnitario) || 0) * (1 - (parsearMontoCL(form.descuentoPct) || 0) / 100)))}</b> por unidad — este es el precio que entra al cuadro comparativo y los escenarios.
              </p>
            )}
            {editandoId == null && form.moneda === 'USD' ? (
              <p className="text-xs text-amber-600">Se guarda en dólares y te pregunta si la pasas a pesos.</p>
            ) : form.moneda !== 'CLP' && (
              <p className="text-xs text-amber-600">Se convierte a CLP con el tipo de cambio del día (fuente: mindicador.cl) al guardar — la ficha del cuadro comparativo usa el valor convertido.</p>
            )}
            {/* Despacho/flete — REDISEÑADO (pedido explícito, 15-sep-2026: "en ningún lado me
                pusiste para poner retiramos nosotros entonces no pagamos flete queda en cero").
                El selector viejo de 2 opciones ("Incluye flete" / "No incluye flete") obligaba a
                entender una convención implícita — un caso real terminó con el toggle marcado al
                revés de lo que la propia persona describía en la justificación. Ahora son 3
                opciones que describen la situación física tal cual, sin jerga: quién despacha, y
                si el retiro propio tiene costo o no. Por debajo se sigue guardando lo mismo
                (incluyeFlete + fleteMonto), nada cambia en la base de datos ni en los escenarios. */}
            {(() => {
              // Dos preguntas distintas: quién lleva la mercadería y cuánto cuesta el flete (migration-141).
              // Por debajo se sigue guardando incluyeFlete + fleteMonto (lo que lee el motor de escenarios).
              const condEf = form.condicion || condicionDesdeLegacy(form.incluyeFlete === '' ? null : form.incluyeFlete === 'true', form.fleteMonto.trim() === '' ? null : parsearMontoCL(form.fleteMonto));
              const aplicar = (despacho: string, condicion: string, montoTxt: string) => {
                const r = aplicarDespacho(despacho, condicion, parsearMontoCL(montoTxt));
                setForm(f => ({
                  ...f, despacho, condicion,
                  incluyeFlete: r.incluyeFlete == null ? '' : (r.incluyeFlete ? 'true' : 'false'),
                  fleteMonto: condicion === 'APARTE' ? montoTxt : (r.fleteMonto != null ? String(r.fleteMonto) : ''),
                }));
              };
              return (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <Select value={form.despacho} placeholder="¿Quién lleva la mercadería?" minWidth={220}
                      onChange={v => aplicar(v, condEf === 'INCLUIDO' && v !== 'PROVEEDOR' ? '' : condEf, form.fleteMonto)}
                      options={DESPACHO_OPCIONES} />
                    <Select value={condEf} placeholder="¿Cuánto cuesta el flete?" minWidth={220}
                      onChange={v => aplicar(form.despacho, v, form.fleteMonto)}
                      options={condicionesPara(form.despacho)} />
                  </div>
                  {condEf === 'APARTE' && (
                    <input inputMode="numeric" value={form.fleteMonto} onChange={e => aplicar(form.despacho, 'APARTE', e.target.value)}
                      placeholder="Monto neto del flete (uno por cotización, aparte del precio)"
                      className="w-full h-10 text-sm text-tinta border border-linea rounded-lg px-3 bg-white outline-none transition-colors focus:border-marca focus:ring-2 focus:ring-marca/20 placeholder:text-tinta-3 dark:bg-slate-900 dark:border-slate-700" />
                  )}
                  {(condEf === 'POR_CONFIRMAR' || (condEf === 'APARTE' && form.fleteMonto.trim() === '')) && (
                    <p className="text-xs text-amber-600">Si todavía no sabés cuánto cobran, dejalo así — el escenario va a avisar «flete sin confirmar» en vez de inventar un número.</p>
                  )}
                </>
              );
            })()}
            {/* Agente de documentos (pedido explícito, 14-sep-2026) — lee bases/anexos/acta del
                proyecto y cruza contra lo que se está tipeando ANTES de guardar. Manual (no se
                dispara solo): cada revisión tiene costo real de IA. */}
            <div className="border-t border-zinc-200 pt-2 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <button onClick={revisarConAgente}
                  disabled={revisionAgente.estado === 'revisando' || !form.proveedorNombre.trim() || !!usoAgente?.agotado}
                  className="flex items-center gap-1.5 text-[13px] font-medium text-marca hover:text-marca-fuerte disabled:opacity-50">
                  {revisionAgente.estado === 'revisando' ? <Loader2 size={13} className="animate-spin" /> : <Bot size={13} />}
                  Revisar con IA contra los documentos del proyecto
                </button>
                {/* Contador de tope diario (pedido explícito, 14-sep-2026) — cada revisión gasta
                    créditos reales de Gemini, así que se ve cuánto queda antes de apretar. */}
                {usoAgente && (
                  <span className={`text-xs tabular-nums ${usoAgente.agotado ? 'text-urgente' : 'text-tinta-3'}`}>
                    {usoAgente.llamadas}/{usoAgente.tope} hoy
                  </span>
                )}
              </div>
              {usoAgente?.agotado && (
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5">
                  Se alcanzó el tope de revisiones con IA de hoy — vuelve a intentar mañana.
                </p>
              )}
              {revisionAgente.estado === 'error' && (
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5">{revisionAgente.mensaje}</p>
              )}
              {revisionAgente.estado === 'listo' && !revisionAgente.encontroDocumentos && (
                <p className="text-xs text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5">{revisionAgente.resumen}</p>
              )}
              {revisionAgente.estado === 'listo' && revisionAgente.encontroDocumentos && (() => {
                // Cita + link "ver documento" (pedido explícito, 15-sep-2026: "ponele un ojo...
                // para ver los documentos y citas... de dónde sacó esa información"). La URL sale
                // de `fuentes` (mismo nombre de archivo que citó el agente); `citaVerificada` la
                // calculó el backend con un match de texto literal, no otro modelo "opinando".
                const fuentes = revisionAgente.fuentes;
                const urlDeFuente = (nombre: string | null) => nombre ? fuentes.find(f => f.nombre === nombre)?.url ?? null : null;
                const Cita = ({ documento, citaTextual, citaVerificada }: { documento: string | null; citaTextual: string | null; citaVerificada: boolean }) => {
                  if (!documento && !citaTextual) return null;
                  const url = urlDeFuente(documento);
                  return (
                    <div className="mt-1 flex items-start gap-1 text-xs text-zinc-500">
                      {citaTextual && <span className="italic">"{citaTextual}"</span>}
                      {documento && (
                        <span className={`flex-shrink-0 font-semibold ${citaVerificada ? 'text-emerald-600' : 'text-amber-600'}`}>
                          — {documento}{citaVerificada ? ' ✓' : ' (cita sin verificar)'}
                        </span>
                      )}
                      {url && (
                        <a href={url} target="_blank" rel="noopener noreferrer" className="flex-shrink-0 text-marca hover:text-marca-fuerte" title="Ver documento">
                          <Eye size={11} />
                        </a>
                      )}
                    </div>
                  );
                };
                return (
                  <div className="border border-linea bg-slate-50 rounded-lg p-2.5 space-y-2">
                    <p className="text-xs text-tinta-2">{revisionAgente.resumen}</p>
                    {revisionAgente.alertas.map((a, i) => (
                      <div key={i} className={`text-xs rounded-lg px-2 py-1 border ${
                        a.gravedad === 'critico' ? 'text-rose-700 bg-rose-50 border-rose-200' :
                        a.gravedad === 'aviso' ? 'text-amber-700 bg-amber-50 border-amber-200' : 'text-zinc-600 bg-white border-zinc-200'}`}>
                        <p className="flex items-start gap-1"><AlertTriangle size={11} className="flex-shrink-0 mt-0.5" /> {a.mensaje}</p>
                        <Cita documento={a.documento} citaTextual={a.citaTextual} citaVerificada={a.citaVerificada} />
                      </div>
                    ))}
                    {revisionAgente.sugerencias.map((s, i) => (
                      <div key={i} className="text-xs bg-white border border-linea rounded-lg px-2 py-1">
                        <div className="flex items-center gap-2">
                          <span className="text-zinc-600 flex-1">{s.razon} → <b>{s.valor}</b></span>
                          <button onClick={() => aplicarSugerenciaAgente(s)} className="flex-shrink-0 font-semibold text-marca hover:text-marca-fuerte">Usar</button>
                        </div>
                        <Cita documento={s.documento} citaTextual={s.citaTextual} citaVerificada={s.citaVerificada} />
                      </div>
                    ))}
                    {revisionAgente.documentosLeidos.length > 0 && (
                      <p className="text-xs text-tinta-3 flex items-center gap-1 flex-wrap">
                        Fuentes leídas:
                        {fuentes.map((f, i) => (
                          <span key={i} className="inline-flex items-center gap-0.5">
                            {f.nombre}
                            {f.url && (
                              <a href={f.url} target="_blank" rel="noopener noreferrer" className="text-marca hover:text-marca-fuerte" title="Ver documento"><Eye size={10} /></a>
                            )}
                            {i < fuentes.length - 1 && ','}
                          </span>
                        ))}
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
            {editandoId == null && (
              <label className="block text-xs font-medium text-tinta-2">
                Archivo (PDF, imagen, Word, Excel o texto de WhatsApp/correo — opcional)
                <input type="file" accept=".pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,image/*,text/plain" onChange={e => {
                  const f = e.target.files?.[0] || null;
                  setArchivo(f); setArchivoExtraido({ estado: 'idle' });
                  if (f) leerArchivo(f);
                }} className="mt-1.5 w-full text-sm text-tinta-2 file:mr-2 file:text-xs file:font-semibold file:text-teal-700 file:bg-teal-50 file:border-0 file:rounded-lg file:px-2 file:py-1" />
                {archivo && <span className="text-xs text-tinta-3">{archivo.name}</span>}
              </label>
            )}
            {archivoExtraido.estado === 'leyendo' && (
              <p className="text-xs text-marca flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> Leyendo el documento — completando lo que falte…</p>
            )}
            {archivoExtraido.estado === 'listo' && archivoExtraido.huboDatos && (
              <p className="text-xs text-tinta-2 bg-slate-50 border border-linea rounded-lg px-2 py-1 flex items-center gap-1">
                <CheckCircle2 size={11} /> Datos leídos del documento y completados arriba — revísalos antes de guardar.
              </p>
            )}
            {archivoExtraido.estado === 'listo' && !archivoExtraido.huboDatos && (
              <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 flex items-center justify-between gap-2 flex-wrap">
                <span>No se pudo leer con certeza — completa los datos a mano, el archivo queda igual adjunto a la cotización.</span>
                {archivo && (
                  <button onClick={() => leerArchivo(archivo)} className="flex-shrink-0 font-semibold underline hover:text-amber-800">Reintentar lectura</button>
                )}
              </p>
            )}
            {/* Información extra del documento más allá de precio/plazo (pedido explícito,
                15-sep-2026) — garantía, condiciones de pago, vigencia, etc. Persistente (no solo el
                toast, que desaparece) para que quede a la vista mientras se llena el resto. */}
            {archivoExtraido.estado === 'listo' && archivoExtraido.notasAdicionales.length > 0 && (
              <div className="text-xs text-tinta-2 bg-slate-50 border border-linea rounded-lg px-2 py-1.5">
                <p className="font-semibold mb-0.5">El documento también menciona:</p>
                <ul className="list-disc list-inside space-y-0.5">
                  {archivoExtraido.notasAdicionales.map((n, i) => <li key={i}>{n}</li>)}
                </ul>
              </div>
            )}
            {archivoExtraido.estado === 'error' && (
              <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 flex items-center justify-between gap-2 flex-wrap">
                <span>No se pudo leer el documento ahora — se sube igual al guardar e intenta leerse de nuevo.</span>
                {archivo && (
                  <button onClick={() => leerArchivo(archivo)} className="flex-shrink-0 font-semibold underline hover:text-amber-800">Reintentar lectura</button>
                )}
              </p>
            )}
            <p className="text-xs text-tinta-3">
              El proveedor que escribas acá se reconoce (por RUT) o se crea solo en el catálogo — para completarle correo, teléfono, categoría o cuenta bancaria, entra a <a href="/compras/proveedores" target="_blank" rel="noopener noreferrer" className="text-teal-600 hover:text-teal-700 font-semibold">Proveedores</a>.
            </p>
            <div className="flex items-center gap-2">
              {/* Mientras se lee el documento no se guarda: guardar en ese momento lo volvía a subir y a leer con IA desde cero
                  (el doble de espera y de costo, 22-oct-2026). */}
              <button onClick={editandoId != null ? guardarEdicion : crearCotizacion} disabled={(!form.proveedorNombre.trim() && !archivo) || guardandoForm || archivoExtraido.estado === 'leyendo'}
                className="inline-flex items-center justify-center h-9 text-sm font-medium text-white bg-marca hover:bg-marca-fuerte disabled:opacity-50 px-4 rounded-lg shadow-tarjeta">
                {guardandoForm ? <Loader2 size={13} className="animate-spin" /> : archivoExtraido.estado === 'leyendo' ? 'Leyendo…' : editandoId != null ? 'Guardar cambios' : 'Guardar'}
              </button>
              <button onClick={cancelarFormulario} aria-label="Cancelar y cerrar el formulario" className="text-[13px] font-medium text-tinta-2 hover:text-tinta px-2 py-2">Cancelar</button>
            </div>
          </div>
        </Modal>

        {puedeOperar && cotizaciones.length > 0 && (
          <div className="flex items-center gap-3 px-4 py-2 border-b border-zinc-100">
            <button onClick={corregirPareo} disabled={pareando}
              className="inline-flex items-center gap-1.5 h-8 text-[13px] font-medium text-tinta-2 hover:text-tinta border border-zinc-200 hover:bg-zinc-50 disabled:opacity-50 px-3 rounded-lg">
              {pareando ? <Loader2 size={13} className="animate-spin" /> : <Bot size={13} />}{pareando ? 'Corrigiendo el pareo…' : 'Corregir pareo'}
            </button>
            <p className="text-xs text-tinta-3">Después de leer cada cotización, el sistema reparte sus líneas entre los productos mirando todas juntas. Si quedó mal, vuelve a repartir. No toca lo que asignaste a mano ni lo ya aprobado o comprado.</p>
          </div>
        )}
        {puedeOperar && <div className="space-y-2 px-4 py-2 border-b border-zinc-100 empty:hidden">
          {cotizaciones.map(c => <PreguntaDolares key={c.id} negocioId={negocioId} cotizacion={c} soloPendientes onCambio={async () => { await cargar(); recargarCompartido(); }} />)}
        </div>}
        {puedeOperar && cotizaciones.length > 0 && <PorDecidirPareo negocioId={negocioId} onCambio={async () => { await cargar(); recargarCompartido(); }} />}
        {puedeOperar && cotizaciones.length > 0 && <EquivalenciasPareo negocioId={negocioId} />}
        {puedeOperar && <div className="px-4 py-2 empty:hidden"><RevisionCotizaciones negocioId={negocioId} cotizaciones={cotizaciones} productos={productos}
          onCambio={async () => { await cargar(); recargarCompartido(); }}
          onAsignar={(id) => { const c = cotizaciones.find(x => x.id === id); if (c) { abrirAsignacion(c); setTimeout(() => document.getElementById(`cotizacion-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150); } }} /></div>}
        <ListaCotizaciones negocioId={negocioId} onCambio={async () => { await cargar(); recargarCompartido(); }} cotizaciones={cotizaciones} productos={productos} origenLabel={ORIGEN_LABEL} puedeOperar={puedeOperar} homologandoId={homologando}
          avisosPorCotizacion={Object.fromEntries(cotizaciones.map(c => [c.id, auditorias.filter(a => a.cotizacionId === c.id).reduce((n, a) => n + a.revisiones.filter(r => r.resultado === 'NO_CUMPLE' && r.criterio !== 'Precio vs. lo costeado').length, 0)]))}
          onAsignar={(id) => { const c = cotizaciones.find(x => x.id === id); if (c) { abrirAsignacion(c); setTimeout(() => document.getElementById(`cotizacion-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150); } }}
          onHomologar={(id) => homologar(id)}
          onEditar={(id) => { const c = cotizaciones.find(x => x.id === id); if (c) { iniciarEdicion(c); window.scrollTo({ top: 0, behavior: 'smooth' }); } }}
          onEliminar={(id) => eliminarCotizacion(id)} />

        {cotizaciones.length === 0 && (
          <p className="px-4 py-6 text-center text-[12px] text-zinc-400">Sin cotizaciones todavía. Súbelas con «Cargar varias cotizaciones» o «Registrar una a mano». Lo ideal: tres por producto.</p>
        )}

        {asignandoId != null && (() => {
          const c = cotizaciones.find(x => x.id === asignandoId);
          if (!c) return null;
          return (
            <div id={`cotizacion-${c.id}`} className="px-4 py-3 border-t border-zinc-100">
              <p className="text-[12.5px] font-semibold text-zinc-500 mb-1 flex items-center gap-3 flex-wrap">Cotización de {c.proveedorNombre} (#{c.id})
                {c.archivoUrl && <button type="button" onClick={() => window.open(c.archivoUrl!, '_blank', 'noopener,noreferrer')} className="text-[12px] font-semibold text-teal-700 hover:text-teal-900 underline underline-offset-2" data-testid="asignar-ver-documento">Ver el documento</button>}
              </p>
              {(
                  <div className="mt-2 border border-teal-200 rounded-lg p-3 space-y-2 bg-teal-50/40">
                    <p className="text-[12.5px] font-semibold text-zinc-800">¿Qué productos cubre esta cotización?</p>
                    {/* Lo que dice el documento, para decidir sin salir de aquí */}
                    {(() => {
                      const lineas = lineasDesdeTabla(String(c.descripcionLibre || ''));
                      return lineas.length > 0 && (
                        <ul className="text-[11.5px] text-zinc-600 bg-white border border-zinc-200 rounded-lg px-3 py-2 space-y-0.5" data-testid="asignar-lineas-documento">
                          <li className="font-semibold text-zinc-700">El documento trae:</li>
                          {lineas.map((l, i) => <li key={i} className="flex justify-between gap-3"><span className="truncate" title={l.descripcion}>{l.descripcion}</span><b className="text-zinc-800 tabular-nums whitespace-nowrap">{l.cantidad != null ? `${l.cantidad} × ` : ''}{l.precioUnitario != null ? `$${Math.round(l.precioUnitario).toLocaleString('es-CL')}` : '—'}</b></li>)}
                        </ul>
                      );
                    })()}
                    {/* Atajo: la cotización es de UN solo producto (lo típico en transportes y servicios) */}
                    <label className="block text-[12px] font-semibold text-zinc-600">Es de un solo producto: elígelo aquí
                      <select value="" onChange={e => {
                        const pid = Number(e.target.value); if (!pid) return;
                        setBorradorAsignacion(() => {
                          const nuevo: typeof borradorAsignacion = {};
                          for (const p of productos) {
                            const ex = c.items.find(it => it.productoId === p.id);
                            nuevo[p.id] = p.id === pid
                              ? { activo: true, incluido: false, precioUnitario: String(ex?.precioBase ?? ex?.precioUnitario ?? c.precioUnitario ?? ''), cumple: ex?.cumple || 'CUMPLE' }
                              : { activo: false, incluido: false, precioUnitario: '', cumple: 'CUMPLE' };
                          }
                          return nuevo;
                        });
                      }} className="mt-0.5 block w-full sm:w-96 text-[12.5px] font-normal border border-zinc-300 rounded-lg px-2 py-1.5 bg-white">
                        <option value="">— elegir producto (deja solo ese) —</option>
                        {productos.map(p => <option key={p.id} value={p.id}>{p.esServicio ? '[Servicio] ' : ''}{p.descripcion.slice(0, 90)}</option>)}
                      </select>
                    </label>
                    <p className="text-[11.5px] text-zinc-500">Para cada producto elige una opción. Si el proveedor no lo cobra aparte porque va dentro del precio de otro (por ejemplo el carro dentro del horno), elige «Va incluido».</p>
                    {productos.map(p => {
                      const draft = borradorAsignacion[p.id] || { activo: false, precioUnitario: '', cumple: 'CUMPLE' as Cumple };
                      const modo: 'no' | 'precio' | 'incluido' = !draft.activo ? 'no' : draft.incluido ? 'incluido' : 'precio';
                      const poner = (m: 'no' | 'precio' | 'incluido') => setBorradorAsignacion(bd => ({ ...bd, [p.id]: { ...draft, activo: m !== 'no', incluido: m === 'incluido' } }));
                      const btn = (m: 'no' | 'precio' | 'incluido', texto: string) => (
                        <button type="button" onClick={() => poner(m)}
                          className={`text-[11.5px] font-semibold px-2.5 py-1 rounded-lg border transition-colors ${modo === m ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-zinc-600 border-zinc-200 hover:border-teal-400'}`}>{texto}</button>
                      );
                      return (
                        <div key={p.id} className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
                          <p className="text-[12.5px] font-semibold text-zinc-800 line-clamp-2">{p.descripcion}</p>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                            {btn('no', 'No lo cotizó')}
                            {btn('precio', 'Tiene precio')}
                            {btn('incluido', 'Va incluido en otro producto')}
                            {modo === 'precio' && (
                              <input inputMode="numeric" value={draft.precioUnitario} placeholder="Precio neto por unidad"
                                onChange={e => setBorradorAsignacion(bd => ({ ...bd, [p.id]: { ...draft, precioUnitario: e.target.value } }))}
                                className="w-44 text-[12px] border border-zinc-300 rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-teal-500" />
                            )}
                          </div>
                          {modo === 'incluido' && <p className="text-[11px] text-sky-700 mt-1">Queda en $0 porque su costo ya está en el otro producto. Si además cotizó componentes aparte (las bandejas), agrégalos como «adicionales» después.</p>}
                        </div>
                      );
                    })}
                    <div className="flex items-center gap-2 pt-1">
                      <button onClick={() => guardarAsignacion(c.id)} disabled={guardandoAsignacion}
                        className="flex items-center gap-1 text-[12px] font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 px-3 py-1.5 rounded-lg">
                        {guardandoAsignacion ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Guardar
                      </button>
                      <button onClick={() => setAsignandoId(null)} className="text-[12px] text-zinc-500 hover:text-zinc-800">Cancelar</button>
                    </div>
                  </div>
                )}
            </div>
          );
        })()}
      </div>
      <SiguientePasoBtn texto="Siguiente: comparar precios →" onClick={() => setVista('comparar')} />
      </div>

      <div className={vista === 'comparar' ? 'space-y-3' : 'hidden'}>
      {(() => {
        const vigentes = productos.filter(p => p.subestado !== 'RENUNCIADO' && p.subestado !== 'NO_ADJUDICADA');
        const n = vigentes.filter(p => compra[p.id] != null).length;
        return (
          <GuiaPaso titulo="Qué hacer aquí" estado={{ ok: vigentes.length > 0 && n === vigentes.length, texto: `Llevas ${n} de ${vigentes.length} productos con proveedor elegido.` }}
            pasos={['Abre cada producto: verás todas sus ofertas, de la más barata a la más cara. La mejor lleva ★.', 'Marca el círculo del proveedor al que quieres comprarle ese producto. Si prefieres comprar todo a un solo proveedor, usa «Comprar todo aquí» en el cuadro «Por proveedor».', 'Cuando todos tengan proveedor, pulsa «Siguiente: elegir cómo comprar».']} />
        );
      })()}
      {negociacion.length > 0 && (
        <Banner variante="info">
          <details>
            <summary className="cursor-pointer font-semibold flex items-center gap-1"><TrendingDown size={13} /> Hay espacio para negociar en {negociacion.length} producto{negociacion.length === 1 ? '' : 's'} — ver</summary>
            <ul className="mt-1.5 space-y-0.5">
              {negociacion.map(n => (
                <li key={n.productoId} className="text-[12px]">
                  <span className="font-semibold">{n.descripcion}</span>: {fmtCLP(n.minimo)} a {fmtCLP(n.maximo)} — negociar con {n.proveedorMasCaro} (diferencia {fmtCLP(n.diferencia)}).
                </li>
              ))}
            </ul>
          </details>
        </Banner>
      )}

      <FletesCompra negocioId={negocioId} puedeOperar={puedeOperar} productos={productos} cotizaciones={cotizaciones} onCambio={async () => { await cargar(); recargarCompartido(); }} />

      {puedeOperar && <SetsPorArmar negocioId={negocioId} productos={productos} cotizaciones={cotizaciones} onCambio={async () => { await cargar(); recargarCompartido(); }} />}

      {vistaMatriz ? (
        <div className="space-y-2">
          <button type="button" onClick={() => setVistaMatriz(false)} className="text-[12px] font-semibold text-teal-700 hover:text-teal-900 underline underline-offset-2">← Volver a la vista por producto</button>
          <MatrizPrecios productos={productos} cotizaciones={cotizaciones} costeado={costeado} linksCosteo={linksCosteo}
        lecturaLink={lecturaLink}
        onCompraPorLink={puedeOperar ? (productoId, d) => {
          setDirectaAbierta({ productoId, ...d });
          setTimeout(() => document.querySelector('[data-testid="form-compra-directa"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
        } : undefined} seleccion={seleccion} onSeleccionar={setSeleccion}
        tecnico={tecnicoPorCelda(fichas.panel, cotizaciones)}
        onAgregar={puedeOperar ? (cotizacionId) => { const c = cotizaciones.find(x => x.id === cotizacionId); if (c) { setVista('subir'); abrirAsignacion(c); setTimeout(() => document.getElementById(`cotizacion-${cotizacionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150); } } : undefined}
        compra={compra} onElegirCelda={puedeOperar ? elegirCelda : undefined} onComprarTodoAqui={puedeOperar ? comprarTodoAqui : undefined}
        acciones={puedeOperar ? {
          onAsignar: (id) => { const c = cotizaciones.find(x => x.id === id); if (c) { setVista('subir'); abrirAsignacion(c); setTimeout(() => document.getElementById(`cotizacion-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150); } },
          onHomologar: (id) => homologar(id),
          onEditar: (id) => { const c = cotizaciones.find(x => x.id === id); if (c) { setVista('subir'); iniciarEdicion(c); window.scrollTo({ top: 0, behavior: 'smooth' }); } },
          onEliminar: (id) => eliminarCotizacion(id),
          ocupadoId: homologando,
        } : undefined}
        alertas={Object.fromEntries(auditorias.map(a => [`${a.cotizacionId}:${a.productoId}`,
          a.revisiones.filter(r => r.resultado === 'NO_CUMPLE' && r.criterio !== 'Precio vs. lo costeado').map(r => ETIQUETA_ALERTA[r.area] ?? r.criterio)]))} />
        </div>
      ) : (
        <ComparadorPrecios productos={productos} cotizaciones={cotizaciones} costeado={costeado} costeoCompras={costeoCompras} venta={venta} linksCosteo={linksCosteo}
        lecturaLink={lecturaLink}
        onCambiarCantidad={puedeOperar ? async (productoId, cantidad, motivo) => {
          const r = await fetch(`/api/compras/${negocioId}/productos`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'cambiar_cantidad', productoId, cantidad, motivo }) });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo cambiar la cantidad.');
          toast.success('Cantidad a comprar guardada', 'El costeo no se tocó. Si la compra estaba aprobada, hay que volver a mandarla.');
          await cargar(); recargarCompartido();
        } : undefined}
        onEmparejar={puedeOperar ? async (a) => {
          const r = await fetch(`/api/compras/${negocioId}/emparejar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo emparejar.');
          toast.success('Línea asignada a mano', 'Quedó guardado quién y cuándo. El auditor la vuelve a revisar y el pareo automático ya no rehace esa cotización.');
          // El panel se cierra al tiro: recargar la pantalla entera (141 productos) tardaba ~15 s con el botón en «Guardando…».
          void cargar().then(() => recargarCompartido());
        } : undefined}
        onRepartirLineas={puedeOperar ? async (cotizacionId, productoId, lineas, adicionales) => {
          try {
            const r = await fetch(`/api/compras/${negocioId}/cotizaciones/${cotizacionId}/lineas`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productoId, lineas, adicionales }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.success) throw new Error(d.error || 'No se pudieron guardar las líneas.');
            toast.success(lineas.length ? 'Líneas guardadas' : 'Reparto quitado', lineas.length ? 'El precio del producto es el promedio de sus líneas.' : 'El precio quedó como estaba.');
            await cargar(); recargarCompartido();
          } catch (e: any) { toast.error('No se pudieron guardar las líneas', e.message); return false; }
        } : undefined}
        onEditarAdicionales={puedeOperar ? async (cotizacionId, productoId, adicionales, precioBase) => {
          try {
            const r = await fetch(`/api/compras/${negocioId}/cotizaciones/${cotizacionId}/adicionales`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productoId, adicionales, ...(precioBase != null ? { precioBase } : {}) }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo guardar el precio.');
            toast.success('Precio guardado', 'El total del producto ya lo incluye.');
            await cargar(); recargarCompartido();
          } catch (e: any) { toast.error('No se pudo guardar el precio', e.message); return false; }
        } : undefined}
        onCambiarFlete={puedeOperar ? cambiarFlete : undefined}
        onAgregarLinea={puedeOperar ? async (cotizacionId, l, productoId) => {
          const c = cotizaciones.find(x => x.id === cotizacionId); if (!c) return;
          try {
            await agregarLineaComoAdicional(negocioId, c, l, productoId, productos);
            toast.success('Línea agregada', `«${l.descripcion.slice(0, 50)}» se suma al precio de ese producto.`);
            await cargar(); recargarCompartido();
          } catch (e: any) { toast.error('No se pudo agregar la línea', e.message); }
        } : undefined}
        onCompraPorLink={puedeOperar ? (productoId, d) => {
          setDirectaAbierta({ productoId, ...d });
          setTimeout(() => document.querySelector('[data-testid="form-compra-directa"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
        } : undefined} seleccion={seleccion} onSeleccionar={setSeleccion}
        tecnico={tecnicoPorCelda(fichas.panel, cotizaciones)}
        onAgregar={puedeOperar ? (cotizacionId) => { const c = cotizaciones.find(x => x.id === cotizacionId); if (c) { setVista('subir'); abrirAsignacion(c); setTimeout(() => document.getElementById(`cotizacion-${cotizacionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150); } } : undefined}
        compra={compra} onElegirCelda={puedeOperar ? elegirCelda : undefined} onComprarTodoAqui={puedeOperar ? comprarTodoAqui : undefined}
        acciones={puedeOperar ? {
          onAsignar: (id) => { const c = cotizaciones.find(x => x.id === id); if (c) { setVista('subir'); abrirAsignacion(c); setTimeout(() => document.getElementById(`cotizacion-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150); } },
          onHomologar: (id) => homologar(id),
          onEditar: (id) => { const c = cotizaciones.find(x => x.id === id); if (c) { setVista('subir'); iniciarEdicion(c); window.scrollTo({ top: 0, behavior: 'smooth' }); } },
          onEliminar: (id) => eliminarCotizacion(id),
          ocupadoId: homologando,
        } : undefined}
        alertas={Object.fromEntries(auditorias.map(a => [`${a.cotizacionId}:${a.productoId}`,
          a.revisiones.filter(r => r.resultado === 'NO_CUMPLE' && r.criterio !== 'Precio vs. lo costeado').map(r => ETIQUETA_ALERTA[r.area] ?? r.criterio)]))} onVerMatriz={cotizaciones.length <= 6 ? () => setVistaMatriz(true) : undefined} />
      )}

      {seleccion && (() => {
        const c = cotizaciones.find(x => x.id === seleccion.cotizacionId);
        const it = c?.items.find(x => x.productoId === seleccion.productoId);
        if (!c || !it) return null;
        // En un modal (pedido del dueño, 05-nov-2026): antes se dibujaba al final de la lista y no se veía dónde había aparecido.
        return (
          <Modal open onClose={() => setSeleccion(null)} size="lg" title={`Detalle del precio · ${c.proveedorNombre}`}
            subtitle={`${productos.find(p => p.id === it.productoId)?.descripcion || `Producto #${it.productoId}`} · cotización #${c.id}`}>
            <div className="space-y-4">
            <AuditoriaCotizacionPanel
              negocioId={negocioId} cotizacionId={c.id} productoId={it.productoId}
              productoNombre={productos.find(p => p.id === it.productoId)?.descripcion || `#${it.productoId}`}
              auditoria={auditorias.find(a => a.cotizacionId === c.id && a.productoId === it.productoId)}
              item={{ precioUnitario: it.precioUnitario, precioBase: it.precioBase, adicionales: it.adicionales }}
              puedeOperar={puedeOperar} onCambio={async () => { await cargar(); recargarCompartido(); }} />
            <TecnicoDeCelda negocioId={negocioId} productoId={it.productoId} proveedor={c.proveedorNombre} proveedorRut={c.proveedorRut}
              precioVeredicto={compararPrecioConCosteo(it.precioUnitario, costeado[it.productoId] ?? null).veredicto}
              panel={fichas.panel} cargando={fichas.cargando} recargar={fichas.recargar} puedeOperar={puedeOperar} />
            </div>
          </Modal>
        );
      })()}
      <SiguientePasoBtn texto="Siguiente: elegir cómo comprar →" onClick={() => setVista('elegir')} />
      </div>

      <div className={vista === 'elegir' ? 'space-y-3' : 'hidden'}>
      <GuiaPaso titulo="Qué hacer aquí" estado={elegidaComb ? { ok: true, texto: 'Ya hay una compra elegida. Pídela a aprobación en el paso «Aprobación y SKU».' } : { ok: false, texto: 'Todavía no has elegido tu compra.' }}
        pasos={['Mira las compras recomendadas (la más barata, la más rápida, a un solo proveedor) o la que armaste tú en el paso anterior.', 'Toca «Ver detalle» para revisar proveedores, precios y avisos, y pulsa «Elegir esta combinación» (si te apartas de la más rápida, escribe el motivo).', 'Listo: el jefe de ventas la aprueba en «Aprobación y SKU».']} />
      <ArmarCompra negocioId={negocioId} recomendadas={recomendadas} elegida={elegidaComb} costoGuardado={elegidoCostoGuardado} compra={compra} setCompra={setCompra}
        evaluacion={evaluacion} evaluando={evaluando} puedeOperar={puedeOperar} onCambiarFlete={cambiarFlete} onElegida={async () => { await cargar(); recargarCompartido(); }}
        cambiosCantidad={productos.filter(p => p.cantidadMotivo).map(p => ({ productoId: p.id, descripcion: p.descripcion, cantidad: p.cantidad ?? null, costeo: p.cantidadCosteo ?? null, motivo: p.cantidadMotivo!, por: p.cantidadCambiadaPorNombre ?? null }))} />
      </div>
    </div>
  );
}
