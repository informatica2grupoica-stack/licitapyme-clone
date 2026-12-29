'use client';

// COTIZACIONES RECIBIDAS, DENSAS: una fila de ~44 px por cotización (proveedor, qué cubre, total, vigencia, avisos, acciones en íconos);
// el detalle (documento, quién la subió, plazo, chips completos, líneas sin asignar) se abre con la flecha. Con muchas cotizaciones
// hay buscador, scroll propio y encabezado fijo. Columnas por ancho del panel (@3xl), no de la pantalla.
import { useState } from 'react';
import { MenuAcciones } from '@/app/components/ui/MenuAcciones';
import { DocumentViewerModal, type VisorDoc } from '@/app/components/DocumentViewerModal';
import { lineasDesdeTabla, lineasSinAsignar, productoQueCubreLaLinea, factoresPrecioDeCotizacion, lineasAlternativas, type LineaCotizacion } from '@/app/lib/compras-cotizacion-lineas';
import { adicionalesDesdeIA, adicionalPorTramo } from '@/app/lib/compras-adicionales-ia';
import { fletePorSumar, fleteDeLaCotizacion, netoDelDocumento, CONCEPTO_DESPACHO } from '@/app/lib/compras-precio-vs-costeo';
import { precioNetoClp } from '@/app/lib/compras-pareo-global-core';
import { mismaCapacidad } from '@/app/lib/compras-cotizacion-emparejar';
import { fichaPorValidar } from '@/app/lib/compras-cotizacion-specs-core';
import type { SetGuardado } from '@/app/lib/compras-sets-core';
import { numerosDeCotizacion, textoDescuento } from '@/app/lib/compras-vinculos-core';
import { parsearMontoCL } from '@/app/lib/numeros';
import { PreguntaDolares } from './PreguntaDolares';
import { dolaresPorConfirmar, MARCA_DOLARES_SIN_PASAR } from '@/app/lib/compras-cotizacion-dolares-core';
import { useToast } from '@/app/components/ui/toast';
import { IconEye as Eye, IconListCheck as ListChecks, IconWand as Sparkles, IconPencil as Pencil, IconTrash as Trash, IconLoader2 as Loader2, IconAlertTriangle as Alerta, IconChevronRight as Flecha, IconCheck as Check, IconFileText as Doc } from '@tabler/icons-react';

export interface CotizacionFilaUI {
  id: number; proveedorNombre: string; proveedorRut: string | null; proveedorNuevo: boolean | null; origen: string;
  precioUnitario: number | null; precioTotalClp?: number | null; precioUnitarioBruto: number | null; descuentoPct: number | null; moneda: string;
  plazoEntregaTexto: string | null; vigenciaAt?: string | null; archivoUrl: string | null; homologadaAt: string | null;
  registradoPorNombre?: string | null; registradoAt?: string | null; archivoNombre?: string | null;
  /** Flete cobrado aparte (neto): se suma al total y se detalla. */
  fleteMonto?: number | null;
  /** Casilla del flete aparte (migration-232); null = cotización de antes. */
  fleteElegido?: boolean | null;
  /** Texto del documento (trae la tabla «LÍNEAS DEL DOCUMENTO»): de ahí salen las líneas que no quedaron en ningún producto. */
  descripcionLibre?: string | null;
  /** Notas de la lectura (incluye «IVA sin confirmar: …» cuando el documento no dice si sus precios llevan IVA). */
  notas?: string | null;
  tipoCambioUsado?: number | null;
  tipoCambioFecha?: string | null; tipoCambioFuente?: string | null;
  descuentoDoc?: { monto: number; lista: number; neto: number; estado: 'aplicado' | 'no_aplicado' | 'con_iva' | 'revisar' } | null;
  items: Array<{ productoId: number; precioUnitario: number | null; precioBase?: number | null; adicionales: unknown[]; set?: SetGuardado | null; vinculos?: Array<{ texto: string; cantidad: number; precioUnitario: number }> }>;
}

/** El producto en que esta línea quedó repartida a mano (migration-216), o null. */
const repartidaEn = (c: Pick<CotizacionFilaUI, 'items'>, l: LineaCotizacion): number | null => {
  const t = l.descripcion.replace(/\s+/g, ' ').trim().slice(0, 255);
  return c.items.find(i => i.vinculos?.some(v => v.texto === t))?.productoId ?? null;
};

/** Por cuánto multiplicar el precio impreso para compararlo con el guardado: moneda, IVA y también el descuento general. Sin el descuento, una
 *  línea que no se usó quedaba tapada por el nombre («silla adulto» como «silla párvulo», 772). */
const factoresDe = (c: { moneda: string; tipoCambioUsado?: number | null; notas?: string | null; descuentoPct?: number | null }): number[] => {
  const fs = factoresPrecioDeCotizacion(c), d = Number(c.descuentoPct);
  return d > 0 && d < 100 ? [...new Set([...fs, ...fs.map(f => f * (1 - d / 100))])] : fs;
};

interface AdicionalFila { concepto: string; cantidad: number; precioUnitario: number }

/** Líneas del documento que no calzan con ningún producto asignado ni adicional. Con flete aparte ya cargado, su línea de flete no se ofrece (se suma sola). */
export function lineasPendientes(c: Pick<CotizacionFilaUI, 'moneda' | 'descripcionLibre' | 'fleteMonto' | 'items' | 'notas' | 'tipoCambioUsado'> & { descuentoPct?: number | null }, productos: Array<{ id: number; descripcion: string }>, opts?: { todasLasMonedas?: boolean; lineas?: LineaCotizacion[] }): LineaCotizacion[] {
  // El botón «Agregar» del comparador guarda precios en CLP: con otra moneda no se ofrece. La lista de cotizaciones sí las muestra todas (con el tipo de cambio),
  // si no, una cotización en USD (Vorwerk) mostraba sus opciones sin usar como «→ EURO-JUNIOR».
  if (c.moneda !== 'CLP' && !opts?.todasLasMonedas) return [];
  // Quien ya leyó las líneas las pasa: se comparan por objeto (Set), y leerlas dos veces daba objetos distintos que nunca coincidían.
  const lineas = opts?.lineas ?? lineasDesdeTabla(String(c.descripcionLibre || ''));
  if (!lineas.length) return [];
  const asignados = [
    // Descripción COMPLETA del producto: cortar en « - » dejaba fuera «vertical extra reforzado 15.000L» y la línea del propio estanque
    // salía como «sin asignar» (2906-19-LE26: al agregarla se sumó el estanque dos veces).
    ...c.items.flatMap(i => { const d = String(productos.find(p => p.id === i.productoId)?.descripcion ?? ''); return [d, d.split(' - ')[0]]; }),
  ];
  // Cada adicional tapa UNA sola línea (la de su mismo precio si hay varias parecidas): por nombre, «ACOPLE RAPIDO DE BOLA … AHNPROC»
  // escondía también «ACOPLE RAPIDO MACHO … AHNPROC» y no se podía agregar (979, cotización AHN 9853).
  const tapadas = new Set<LineaCotizacion>(lineas.filter(l => repartidaEn(c, l) != null));
  for (const a of c.items.flatMap(i => i.adicionales as AdicionalFila[])) {
    const parecidas = lineas.filter(l => !tapadas.has(l) && lineasSinAsignar([l], [String(a.concepto)]).length === 0);
    const fs = factoresDe(c);
    // Sin precio igual (adicional que solo trae la diferencia de un tramo): la línea cuyo texto completo está en el concepto.
    const l = parecidas.find(x => x.precioUnitario != null && fs.some(f => Math.abs((x.precioUnitario as number) * f - Number(a.precioUnitario)) <= Math.max(1, Number(a.precioUnitario) * 0.0005)))
      ?? parecidas.find(x => String(a.concepto).startsWith(x.descripcion)) ?? parecidas[0];
    if (l) tapadas.add(l);
  }
  const fleteAparte = c.fleteMonto != null && c.fleteMonto > 0;
  const prods = productosDeItems(c, productos);
  const factoresPrecio = factoresDe(c);
  const pendientes = lineasSinAsignar(lineas.filter(l => !tapadas.has(l)), asignados)
    .filter(l => !(fleteAparte && /flete|transport|despacho|env[ií]o/i.test(l.descripcion)))
    // Segunda red: la línea con el mismo precio que un producto asignado, o con ese precio × N (metro × 68 = rollo), es ese producto aunque el nombre difiera.
    .filter(l => !productoQueCubreLaLinea(l, prods, { factoresPrecio }));
  // Opciones del proveedor que se parecen a un producto que ya tomó el precio de OTRA línea: no están usadas, se muestran (el nombre las tapaba).
  const alternativas = lineasAlternativas(lineas, prods, { factoresPrecio })
    .filter(l => !tapadas.has(l) && !pendientes.includes(l) && !(fleteAparte && /flete|transport|despacho|env[ií]o/i.test(l.descripcion)));
  return [...pendientes, ...alternativas];
}

function productosDeItems(c: Pick<CotizacionFilaUI, 'items'>, productos: Array<{ id: number; descripcion: string }>) {
  // Con el set armado el precio guardado es por pieza y la línea del documento es por set: se busca la línea con el precio del set.
  return c.items.map(i => ({ id: i.productoId, descripcion: String(productos.find(p => p.id === i.productoId)?.descripcion ?? ''), precioBase: setArmado(i)?.precioSet ?? i.precioBase ?? null }));
}

const setArmado = (i: CotizacionFilaUI['items'][number] | undefined): SetGuardado | null => (i?.set && i.set.modo !== 'no' ? i.set : null);

export interface LineaExplicada { linea: LineaCotizacion; destino: string | null; tipo: 'producto' | 'adicional' | 'doble' | 'sin'; nota: string | null; pedido?: number | null; cotizado?: number | null; productoId?: number | null; /** el flete que se suma aparte (no va en ningún producto) */ esFlete?: boolean }

/** Cómo se leyó el documento, línea por línea: a qué producto fue (y por qué), si es adicional de alguno, o si quedó sin asignar. */
export function explicarLineas(c: Pick<CotizacionFilaUI, 'moneda' | 'descripcionLibre' | 'fleteMonto' | 'items' | 'notas' | 'tipoCambioUsado'> & { descuentoPct?: number | null }, productos: Array<{ id: number; descripcion: string; cantidad?: number | string | null }>): LineaExplicada[] {
  const lineas = lineasDesdeTabla(String(c.descripcionLibre || ''));
  if (!lineas.length) return [];
  // Mismas líneas (mismos objetos) que se recorren abajo: antes se leían dos veces y `pend.has(l)` nunca era cierto (las opciones sin usar salían «→ producto»).
  const pend = new Set(lineasPendientes(c, productos, { todasLasMonedas: true, lineas }));
  const prods = productosDeItems(c, productos);
  const fleteAparte = c.fleteMonto != null && c.fleteMonto > 0;
  const adics = c.items.flatMap(i => (i.adicionales as AdicionalFila[]).map(a => ({ a, productoId: i.productoId })));
  return lineas.map(l => {
    const enReparto = repartidaEn(c, l);
    if (enReparto != null) return { linea: l, destino: prods.find(p => p.id === enReparto)?.descripcion ?? null, tipo: 'producto' as const, nota: 'repartida a mano en este producto', cotizado: l.cantidad, productoId: enReparto };
    // El flete que la cotización cobra aparte se suma una vez al total: no es «sin asignar».
    if (fleteAparte && /flete|transport|despacho|env[ií]o|shipping|freight/i.test(l.descripcion)) return { linea: l, destino: 'Flete del proveedor', tipo: 'producto' as const, nota: 'se suma aparte, una vez, al total', esFlete: true };
    const cob = productoQueCubreLaLinea(l, prods, { factoresPrecio: factoresDe(c) });
    const cubierto = cob ? prods.find(p => p.id === cob.productoId) : undefined;
    // Una cotización guarda UN precio por producto: la otra opción del proveedor se muestra igual, con el producto al que se parece.
    if (pend.has(l)) return { linea: l, destino: null, tipo: 'sin' as const, nota: cubierto ? `otra opción para «${corto(cubierto.descripcion, 50)}», que en esta cotización quedó con ${cubierto.precioBase ? clp(cubierto.precioBase) : 'otro precio'}` : null };
    if (cob) {
      const destino = prods.find(p => p.id === cob.productoId)?.descripcion ?? null;
      // El precio del producto YA incluye esta línea y además hay un adicional con su mismo precio: se está contando dos veces.
      const dup = cob.como !== 'nombre' && adics.some(x => l.precioUnitario != null && Math.abs(Number(x.a.precioUnitario) - l.precioUnitario) <= 1);
      const pedido = Number(productos.find(p => p.id === cob.productoId)?.cantidad);
      const set = cob.como === 'precio' ? setArmado(c.items.find(i => i.productoId === cob.productoId)) : null;
      const cotizado = l.cantidad == null ? null : set ? l.cantidad * set.unidadesPorSet : cob.factor ? l.cantidad / cob.factor : l.cantidad;
      const notaSet = set ? `set de ${set.unidadesPorSet}${cotizado != null ? `: ${l.cantidad} sets = ${cotizado} piezas` : ''}` : null;
      // Un set se compra entero: que sobren piezas de uno para llegar a lo pedido no es una diferencia.
      const sobraDeUnSet = !!set && cotizado != null && cotizado >= pedido && cotizado - pedido < set.unidadesPorSet;
      return { linea: l, destino, tipo: dup ? 'doble' as const : 'producto' as const, nota: dup ? 'ya está dentro del precio del producto y además va sumada como adicional: se cuenta DOS veces, quita ese adicional' : notaSet ?? cob.nota ?? (cob.como === 'nombre' && l.precioUnitario != null && cubierto?.precioBase ? `⚠ el precio guardado es ${clp(cubierto.precioBase)}, no el de esta línea` : null), pedido: Number.isFinite(pedido) && pedido > 0 && !sobraDeUnSet ? pedido : null, cotizado, productoId: cob.productoId };
    }
    const ad = adics.find(x => lineasSinAsignar([l], [String(x.a.concepto)]).length === 0);
    if (ad) return { linea: l, destino: prods.find(p => p.id === ad.productoId)?.descripcion ?? null, tipo: 'adicional' as const, nota: 'va sumada como adicional de ese producto', productoId: ad.productoId };
    return { linea: l, destino: null, tipo: 'sin' as const, nota: null };   // flete aparte u otra que la lista no ofrece
  });
}

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
/** Monto en la moneda del documento. */
const enMoneda = (n: number, moneda: string) => moneda === 'CLP' ? clp(n) : `${moneda} ${n.toLocaleString('es-CL', { maximumFractionDigits: 2 })}`;
const ESTADO_DESCUENTO = {
  aplicado: { corto: 'aplicado', texto: 'Está aplicado: se compara el precio con descuento.', tono: 'text-exito', punto: 'bg-exito' },
  no_aplicado: { corto: 'NO aplicado', texto: 'NO está aplicado: se está comparando el precio de lista.', tono: 'text-alerta', punto: 'bg-alerta' },
  con_iva: { corto: 'precio con IVA', texto: 'Ojo: el precio guardado es el valor CON IVA del documento. Los precios se comparan netos.', tono: 'text-urgente', punto: 'bg-urgente' },
  revisar: { corto: 'revisar', texto: 'No se reconoce si los precios guardados lo tienen aplicado: compáralos con el documento.', tono: 'text-alerta', punto: 'bg-alerta' },
} as const;
const corto = (t: string, n = 60) => (t.length > n ? `${t.slice(0, n).trim()}…` : t);
const hoy = () => new Date().toISOString().slice(0, 10);
/** Nombre legible del archivo subido (la URL trae un prefijo numérico de subida). Conserva la extensión: el visor la usa para elegir cómo mostrarlo. */
const nombreDeArchivo = (url: string) => { try { return decodeURIComponent(url.split('?')[0].split('/').pop() || 'cotizacion').replace(/^\d+_/, ''); } catch { return 'cotizacion'; } };
const fmtFecha = (ymd: string) => `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}`;

/** Agrega UNA línea del documento como adicional del producto en esa cotización. El PUT reemplaza la lista del producto: se manda lo
 *  que ya tenía + la nueva. La usan la lista de cotizaciones y la lista de opciones de cada producto (`ComparadorPrecios`). */
export async function agregarLineaComoAdicional(
  negocioId: number, c: Pick<CotizacionFilaUI, 'id' | 'items' | 'descripcionLibre'>, l: LineaCotizacion, productoId: number,
  productos: Array<{ id: number; cantidad?: number | string | null }>,
): Promise<void> {
  const prod = productos.find(p => p.id === productoId);
  const item = c.items.find(i => i.productoId === productoId);
  const cantProd = prod?.cantidad != null && Number(prod.cantidad) > 0 ? Number(prod.cantidad) : null;
  const tramo = setArmado(item) ? null : adicionalPorTramo(l, lineasDesdeTabla(String(c.descripcionLibre || '')), item?.precioBase ?? item?.precioUnitario ?? null, cantProd);
  const nuevos = tramo ? [tramo] : l.precioUnitario == null || l.cantidad == null ? []
    : adicionalesDesdeIA([{ concepto: l.descripcion, cantidadLinea: l.cantidad, precioUnitario: l.precioUnitario }], cantProd, n => n);
  if (!nuevos.length) throw new Error('La línea no trae cantidad o precio válidos.');
  const previos = ((item?.adicionales ?? []) as AdicionalFila[]).map(a => ({ concepto: a.concepto, cantidad: a.cantidad, precioUnitario: a.precioUnitario }));
  const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${c.id}/adicionales`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productoId, adicionales: [...previos, ...nuevos] }),
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo agregar');
}

export function ListaCotizaciones({ negocioId, cotizaciones, productos, avisosPorCotizacion, origenLabel, puedeOperar, homologandoId, onAsignar, onHomologar, onEditar, onEliminar, onCambio }: {
  negocioId?: number;
  cotizaciones: CotizacionFilaUI[]; productos: Array<{ id: number; descripcion: string; cantidad?: number | string | null; esServicio?: boolean }>;
  avisosPorCotizacion: Record<number, number>; origenLabel: Record<string, string>; puedeOperar: boolean; homologandoId: number | null;
  onAsignar: (id: number) => void; onHomologar: (id: number) => void; onEditar: (id: number) => void; onEliminar: (id: number) => void;
  /** Recarga la lista tras agregar una línea como adicional. Sin esto (o sin negocioId) no se ofrece agregar. */
  onCambio?: () => Promise<void>;
}) {
  const [visor, setVisor] = useState<VisorDoc | null>(null);
  const toast = useToast();
  const [ignoradas, setIgnoradas] = useState<Set<string>>(new Set());   // «cotizaciónId|descripción»: solo de esta vista
  const [destino, setDestino] = useState<Record<string, number>>({});   // línea → producto elegido (si la cotización cubre varios)
  const [agregando, setAgregando] = useState<string | null>(null);
  const [abiertas, setAbiertas] = useState<Set<number>>(new Set());   // filas con el detalle desplegado
  const [convirtiendo, setConvirtiendo] = useState<number | null>(null);
  const [quitando, setQuitando] = useState<string | null>(null);
  const [quitandoFlete, setQuitandoFlete] = useState<number | null>(null);
  const [filtro, setFiltro] = useState('');
  const [cambio, setCambio] = useState<{ id: number; valor: string; guardando: boolean } | null>(null);   // tipo de cambio en edición
  const [leyendoSpecs, setLeyendoSpecs] = useState<number | null>(null);
  const numeroDe = numerosDeCotizacion(cotizaciones);
  /** «Leer specs»: si la cotización trae especificaciones técnicas, esos productos pasan también a Fichas técnicas. */
  const leerSpecs = async (id: number) => {
    if (!negocioId || leyendoSpecs != null) return;   // una lectura a la vez: cada una puede tardar minutos
    setLeyendoSpecs(id);
    toast.info('Leyendo specs…', 'Puede tardar unos minutos. Te aviso cuando termine.');
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${id}/fichas`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo leer');
      if (data.asignadas > 0) toast.success('Fichas agregadas', `${data.asignadas} producto(s) pasaron a Fichas técnicas${data.porAsignar ? `; ${data.porAsignar} quedaron por asignar` : ''}.`);
      else if (data.porAsignar > 0) toast.success('Fichas por asignar', `${data.porAsignar} ficha(s) leídas: asígnalas a su producto en Fichas técnicas.`);
      else if (data.yaEstaban > 0) toast.info('Ya estaban en Fichas técnicas', 'Esta cotización ya se había leído como ficha.');
      else toast.info('Sin especificaciones', data.motivo || 'La cotización no trae especificaciones técnicas de sus productos.');
      window.dispatchEvent(new CustomEvent('compras:fichas-cambio'));   // la pestaña Fichas técnicas ya está montada: que se refresque sin recargar la página
      await onCambio?.();
    } catch (e: any) {
      toast.error('No se pudo leer la cotización', e.message);
    } finally {
      setLeyendoSpecs(null);
    }
  };

  /** Respuesta a «¿es una ficha técnica?». Solo deja anotado que ya se contestó (para no volver a preguntar); «no» no hace nada más. */
  const respuestaFicha = async (id: number, esFicha: boolean) => {
    if (!negocioId) return;
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${id}/validar-ficha`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ esFicha }) });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar');
      if (!esFicha) toast.info('Listo', 'Queda como un documento más; no se hizo ningún cambio.');
      await onCambio?.();
    } catch (e: any) {
      toast.error('No se pudo guardar la respuesta', e.message);
    }
  };
  /** «Sí, es una ficha»: la pasa a Fichas técnicas (misma lectura de «Leer specs como ficha») y deja anotado que ya se contestó. */
  const pasarAFichas = async (id: number) => {
    await leerSpecs(id);
    await respuestaFicha(id, true);
  };

  const agregar = async (c: CotizacionFilaUI, l: LineaCotizacion, productoId: number) => {
    if (negocioId == null || l.precioUnitario == null || l.cantidad == null) return;
    setAgregando(`${c.id}|${l.descripcion}`);
    try {
      await agregarLineaComoAdicional(negocioId, c, l, productoId, productos);
      toast.success('Línea agregada', `«${l.descripcion.slice(0, 50)}» se suma al precio de ese producto.`);
      await onCambio?.();
    } catch (e: any) {
      toast.error('No se pudo agregar la línea', e.message);
    } finally { setAgregando(null); }
  };
  const comoPareo = (c: CotizacionFilaUI) => ({
    id: c.id, proveedor_nombre: c.proveedorNombre, moneda: c.moneda, tipo_cambio_usado: c.tipoCambioUsado ?? null, notas: c.notas ?? null,
    descuento_pct: c.descuentoPct, precio_total: null, flete_monto: null, descripcion_libre: null,
  });
  /** «Es su precio»: la línea ES ese producto (mismo guardado que «Emparejar a mano», sin salir de la cotización). */
  const esSuPrecio = async (c: CotizacionFilaUI, l: LineaCotizacion, productoId: number, precio: number, reemplaza: boolean) => {
    if (negocioId == null || !productoId) return;
    if (reemplaza && !window.confirm('Ese producto ya tiene un precio en esta cotización. ¿Reemplazarlo por el de esta línea?')) return;
    setAgregando(`${c.id}|${l.descripcion}`);
    try {
      const res = await fetch(`/api/compras/${negocioId}/emparejar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cotizacionId: c.id, productoId, precio, linea: l.descripcion, cumple: 'CUMPLE', aviso: null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo asignar');
      toast.success('Línea asignada', 'Quedó como el precio de ese producto, con tu nombre.');
      await onCambio?.();
    } catch (e: any) { toast.error('No se pudo asignar la línea', e.message); } finally { setAgregando(null); }
  };
  /** Quita UN extra (adicional) de un producto en esa cotización: el PUT reemplaza la lista, se manda la que queda. */
  const quitarExtra = async (c: CotizacionFilaUI, productoId: number, indice: number) => {
    if (negocioId == null) return;
    const item = c.items.find(i => i.productoId === productoId);
    const lista = (item?.adicionales ?? []) as AdicionalFila[];
    const a = lista[indice];
    if (!a || !window.confirm(`¿Quitar el extra «${a.concepto}» de esta cotización? El precio del producto vuelve a ser solo el del producto${lista.length > 1 ? ' más los otros extras' : ''}.`)) return;
    setQuitando(`${c.id}|${productoId}|${indice}`);
    try {
      const restantes = lista.filter((_, k) => k !== indice).map(x => ({ concepto: x.concepto, cantidad: x.cantidad, precioUnitario: x.precioUnitario }));
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${c.id}/adicionales`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productoId, adicionales: restantes }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo quitar');
      toast.success('Extra quitado', `«${a.concepto.slice(0, 50)}» ya no se suma al precio.`);
      await onCambio?.();
    } catch (e: any) { toast.error('No se pudo quitar el extra', e.message); } finally { setQuitando(null); }
  };
  /** Quita el flete de una cotización en un clic (antes: Editar datos → cambiar la condición de flete). */
  const quitarFlete = async (c: CotizacionFilaUI) => {
    if (negocioId == null) return;
    if (!window.confirm(`¿Quitar el flete (${clp(c.fleteMonto ?? 0)}) de esta cotización? Deja de sumarse al total.`)) return;
    setQuitandoFlete(c.id);
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${c.id}/flete`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo quitar');
      toast.success('Flete quitado', 'Ya no se suma al total de esta cotización.');
      await onCambio?.();
    } catch (e: any) { toast.error('No se pudo quitar el flete', e.message); } finally { setQuitandoFlete(null); }
  };
  const [descontando, setDescontando] = useState<number | null>(null);
  const cambiarDescuento = async (c: CotizacionFilaUI, aplicar: boolean) => {
    if (negocioId == null || !c.descuentoDoc) return;
    const d = c.descuentoDoc;
    if (!window.confirm(`¿${aplicar ? 'Aplicar' : 'No aplicar'} el descuento de ${enMoneda(d.monto, c.moneda)}? La cotización queda en ${enMoneda(aplicar ? d.neto : d.lista, c.moneda)} y las aprobaciones de compra del negocio quedan por aprobar de nuevo.`)) return;
    setDescontando(c.id);
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${c.id}/descuento`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aplicar }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo cambiar');
      toast.success(aplicar ? 'Descuento aplicado' : 'Descuento quitado', 'Los precios de la cotización se recalcularon.');
      await onCambio?.();
    } catch (e: any) { toast.error('No se pudo cambiar el descuento', e.message); } finally { setDescontando(null); }
  };
  const guardarCambio = async () => {
    if (negocioId == null || !cambio) return;
    const valor = parsearMontoCL(cambio.valor);
    if (valor == null || valor <= 0) { toast.error('Valor no válido', 'Escribe los pesos por unidad, con coma para los decimales.'); return; }
    if (!window.confirm(`¿Usar $${valor.toLocaleString('es-CL')} como tipo de cambio de esta cotización? Se recalculan en pesos sus precios, extras y flete, y las aprobaciones de compra del negocio quedan por aprobar de nuevo.`)) return;
    setCambio({ ...cambio, guardando: true });
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${cambio.id}/tipo-cambio`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ valor }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo cambiar');
      toast.success('Tipo de cambio actualizado', 'Los precios en pesos se recalcularon.');
      setCambio(null);
      await onCambio?.();
    } catch (e: any) {
      toast.error('No se pudo cambiar el tipo de cambio', e.message);
      setCambio(x => x && { ...x, guardando: false });
    }
  };
  const pasarANeto = async (c: CotizacionFilaUI, modo: 'neto' | 'con_iva' = 'con_iva') => {
    if (negocioId == null) return;
    if (modo === 'con_iva' && !window.confirm('¿Los precios de esta cotización incluyen IVA? Se dividirán por 1,19 (precio de cada producto y adicionales) y se invalidarán las aprobaciones de compra del negocio. Solo se puede hacer una vez.')) return;
    setConvirtiendo(c.id);
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${c.id}/iva`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modo }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo convertir');
      toast.success(modo === 'neto' ? 'Precios confirmados como netos' : 'Precios pasados a neto', modo === 'neto' ? 'Quedan tal como los dice el documento.' : 'Se dividieron por 1,19.');
      await onCambio?.();
    } catch (e: any) { toast.error('No se pudo pasar a neto', e.message); } finally { setConvirtiendo(null); }
  };
  if (cotizaciones.length === 0) return null;
  const num = (v: unknown) => { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) && n > 0 ? n : 1; };
  const h = hoy();
  const alternar = (id: number) => setAbiertas(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Todas las cotizaciones con documento, juntas: el visor las muestra con lista lateral y ‹ ›.
  const docsTodos: VisorDoc[] = cotizaciones.filter(c => c.archivoUrl).map(c => ({
    nombre: c.archivoNombre || nombreDeArchivo(c.archivoUrl!), url: c.archivoUrl!, titulo: c.proveedorNombre,
    detalle: `#${c.id}${c.registradoAt ? ` · ${fmtFecha(c.registradoAt.slice(0, 10))}` : ''} · ${c.archivoNombre || nombreDeArchivo(c.archivoUrl!)}`,
  }));
  // Excel comparativo: una fila por ítem, un proveedor por columna (precio unitario; si cotizó más de una vez, el más bajo; el más barato de cada ítem va en verde), y cuántos proveedores cotizaron cada ítem.
  const exportarExcel = async () => {
    try {
      const claveProv = (c: CotizacionFilaUI) => (c.proveedorRut || c.proveedorNombre).trim().toLowerCase();
      const provs: Array<{ clave: string; nombre: string; moneda: string }> = [];
      for (const c of cotizaciones) if (!provs.some(p => p.clave === claveProv(c))) provs.push({ clave: claveProv(c), nombre: c.proveedorNombre, moneda: c.moneda });
      const precio = (p: { id: number }, clave: string): number | null => {
        const ps = cotizaciones.filter(c => claveProv(c) === clave).flatMap(c => c.items.filter(i => i.productoId === p.id && i.precioUnitario != null && i.precioUnitario > 0).map(i => i.precioUnitario as number));
        return ps.length ? Math.min(...ps) : null;
      };
      const filas = productos.map((p, n) => {
        const celdas = provs.map(pv => precio(p, pv.clave));
        const cant = Number(p.cantidad);
        return [n + 1, p.descripcion, Number.isFinite(cant) && cant > 0 ? cant : '', celdas.filter(v => v != null).length, ...celdas.map(v => v ?? '')];
      });
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Cotizaciones', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
      ws.addRow(['Ítem', 'Detalle', 'Cantidad', 'N° proveedores', ...provs.map(p => (p.moneda && p.moneda !== 'CLP' ? `${p.nombre} (${p.moneda})` : p.nombre))]);
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).alignment = { wrapText: true, vertical: 'middle' };
      ws.columns = [{ width: 6 }, { width: 60 }, { width: 10 }, { width: 15 }, ...provs.map(() => ({ width: 22 }))];
      filas.forEach(f => {
        const r = ws.addRow(f);
        // El más barato de cada ítem en verde. Solo se comparan precios en CLP (no se mezclan monedas) y solo si hay dos o más.
        const cmp = provs.map((pv, k) => ({ k, v: pv.moneda === 'CLP' ? f[4 + k] : '' })).filter(x => typeof x.v === 'number') as Array<{ k: number; v: number }>;
        if (cmp.length >= 2) {
          const min = Math.min(...cmp.map(x => x.v));
          for (const x of cmp) if (x.v === min) {
            const c = r.getCell(5 + x.k);
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC6EFCE' } };
            c.font = { bold: true, color: { argb: 'FF006100' } };
          }
        }
        for (let k = 0; k < provs.length; k++) r.getCell(5 + k).numFmt = '#,##0';
      });
      const buf = await wb.xlsx.writeBuffer();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `cotizaciones-por-item${negocioId ? `-${negocioId}` : ''}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e: any) { toast.error('No se pudo exportar', e.message); }
  };
  const q = filtro.trim().toLowerCase();
  const visibles = q
    ? cotizaciones.filter(c => `${c.proveedorNombre} ${c.proveedorRut ?? ''} ${c.items.map(i => productos.find(p => p.id === i.productoId)?.descripcion ?? '').join(' ')}`.toLowerCase().includes(q))
    : cotizaciones;
  // Una sola plantilla de columnas para encabezado y filas (denso: ~44 px por fila; el detalle se abre con la flecha).
  // En celular el proveedor ocupa su propia línea: con las tres columnas juntas quedaban cortados el nombre y el aviso («Sin as…»).
  const COLS = 'grid-cols-[minmax(0,1fr)_auto] @3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_96px_92px_40px_108px_84px]';
  return (
    <div className="@container border-t border-zinc-100">
      <div className="flex items-center gap-3 px-3 py-2 border-b border-zinc-100">
          {cotizaciones.length > 6 && <><input value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Buscar proveedor, RUT o producto…" aria-label="Buscar cotización"
            className="w-full max-w-xs text-[12.5px] border border-zinc-200 rounded-lg px-2.5 py-1.5 outline-none focus:ring-1 focus:ring-teal-500" />
          <span className="text-[11.5px] text-zinc-400 tabular-nums whitespace-nowrap">{visibles.length} de {cotizaciones.length}</span></>}
          <button type="button" onClick={exportarExcel} data-testid="cotizaciones-exportar-excel" title="Excel con cada ítem y un proveedor por columna"
            className="ml-auto inline-flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1 whitespace-nowrap">
            <Doc size={14} /> Exportar Excel
          </button>
          {docsTodos.length > 0 && (
            <button type="button" onClick={() => setVisor(docsTodos[0])} data-testid="cotizaciones-ver-todas"
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-teal-700 hover:text-teal-900 hover:bg-teal-50 border border-teal-200 rounded-md px-2.5 py-1 whitespace-nowrap">
              <Doc size={14} /> Ver todas las cotizaciones ({docsTodos.length})
            </button>
          )}
        </div>
      <div className="max-h-[560px] overflow-y-auto">
        <div className={`hidden @3xl:grid ${COLS} gap-x-3 px-3 py-1.5 sticky top-0 z-10 bg-white border-b border-zinc-200 text-[11px] font-medium text-zinc-500`}>
          <span className="pl-6">Proveedor</span><span>Qué cubre</span><span className="text-right">Total</span><span>Vigencia</span><span className="text-center">Avisos</span><span>Cotización</span><span />
        </div>
        {visibles.length === 0 && <p className="px-4 py-6 text-center text-[12.5px] text-zinc-400">Ninguna cotización calza con la búsqueda.</p>}
        {visibles.map(c => {
          const cubiertos = productos.filter(p => c.items.some(i => i.productoId === p.id));
          const suma = productos.reduce((s, p) => { const it = c.items.find(i => i.productoId === p.id); return s + (it?.precioUnitario != null ? it.precioUnitario * num(p.cantidad) : 0); }, 0);
          // El unitario lleva centavos (52.597 − 7 % = 48.915,21; × 250 = …802,5): si la cotización cubre un solo producto y su total impreso difiere
          // en menos de un peso, se muestra el impreso (el proveedor redondea el descuento, no el unitario).
          const subtotal = cubiertos.length === 1 && c.precioTotalClp != null && Math.abs(suma - c.precioTotalClp) < 1 ? c.precioTotalClp : suma;
          const flete = subtotal > 0 ? fletePorSumar(c) : 0;
          const total = subtotal + flete;
          const fleteDelDocumento = fleteDeLaCotizacion(c, id => num(productos.find(p => p.id === id)?.cantidad));
          // Lo que DICE el documento (suma de sus líneas, tal cual) frente a lo que se compara (precio por unidad × lo que pide la licitación).
          const explicadas = explicarLineas(c, productos);
          // Si el flete se suma desde la cabecera, la línea de flete del documento no se cuenta además.
          const enDolares = dolaresPorConfirmar(c);   // sin responder: sus montos son dólares, no se muestran como pesos
          const totalDoc = explicadas.length && !enDolares
            ? netoDelDocumento(explicadas.filter(x => !(x.esFlete && fleteDelDocumento > 0)).reduce((a, x) => a + (x.linea.total ?? 0), 0) * (factoresPrecioDeCotizacion(c).slice(-1)[0] ?? 1), c.descuentoPct, fleteDelDocumento).neto
            : null;
          const lineaDeProducto = (id: number) => explicadas.find(x => x.productoId === id && x.tipo !== 'adicional')?.linea;
          const pendientes = lineasPendientes(c, productos, { todasLasMonedas: true }).filter(l => !ignoradas.has(`${c.id}|${l.descripcion}`));
          // Lo que el proveedor puso sin precio tampoco se esconde: se avisa junto a lo que quedó sin asignar.
          const sinPrecio = explicadas.filter(x => x.tipo === 'sin' && x.linea.total == null && x.linea.precioUnitario == null).length;
          const avisoLineas = pendientes.length + sinPrecio > 0
            ? <span className="block text-amber-700 font-medium" title="El documento trae líneas que no están en ningún producto o que vienen sin precio">⚠ {[pendientes.length ? `${pendientes.length} sin asignar` : '', sinPrecio ? `${sinPrecio} sin precio` : ''].filter(Boolean).join(' · ')}</span> : null;
          const vencida = c.vigenciaAt != null && c.vigenciaAt < h;
          const avisos = avisosPorCotizacion[c.id] ?? 0;
          const abierta = abiertas.has(c.id);
          const primero = cubiertos[0];
          const itPrimero = primero ? c.items.find(i => i.productoId === primero.id) : undefined;
          const precioPrimero = itPrimero ? (itPrimero.precioBase === 0 && !itPrimero.adicionales.length ? 'incluido' : itPrimero.precioUnitario != null ? clp(itPrimero.precioUnitario) : 'sin precio') : '';
          const esFicha = cubiertos.length === 0 && fichaPorValidar(c.descripcionLibre, c.notas);   // parece una ficha técnica y nadie ha contestado la pregunta
          const resumenCubre = cubiertos.length === 0
            ? <span className="text-amber-600">{enDolares ? (String(c.notas || '').includes(MARCA_DOLARES_SIN_PASAR) ? 'Se dejó en dólares: no entra a la comparación' : 'En dólares: falta decir si se pasa a pesos') : esFicha ? 'Parece una ficha técnica, no una cotización: ¿lo es?' : 'Sin asignar a ningún producto'}</span>
            : <><span className="text-zinc-600" title={cubiertos.map(p => p.descripcion).join('\n')}>{corto(primero.descripcion, 34)}</span> <b className="font-semibold text-zinc-900 tabular-nums">{precioPrimero}</b>{cubiertos.length > 1 && <span className="text-zinc-400"> +{cubiertos.length - 1} más</span>}</>;
          return (
            <div key={c.id} className="border-b border-zinc-100 last:border-0">
              <div className={`grid ${COLS} items-center gap-x-3 px-3 py-1.5 hover:bg-zinc-50/70`}>
                <button type="button" onClick={() => alternar(c.id)} aria-expanded={abierta} title={abierta ? 'Ocultar el detalle' : 'Ver el detalle'} data-testid={`cotizacion-fila-${c.id}`}
                  className="col-span-full @3xl:col-span-1 flex items-center gap-1.5 min-w-0 text-left">
                  <Flecha size={14} className={`flex-shrink-0 text-zinc-400 transition-transform ${abierta ? 'rotate-90' : ''}`} />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-zinc-900 truncate leading-tight"><span className="tabular-nums text-zinc-500 mr-1.5">{numeroDe.get(c.id)}.</span>{c.proveedorNombre}{c.proveedorNuevo != null && <span className="ml-1.5 text-[10px] font-medium text-zinc-400">{c.proveedorNuevo ? 'nuevo' : 'antiguo'}</span>}</span>
                    <span className="block text-[11px] text-zinc-400 truncate leading-tight">#{c.id} · {origenLabel[c.origen] ?? c.origen}{c.proveedorRut ? ` · ${c.proveedorRut}` : ''}</span>
                    {c.descuentoDoc
                      ? <span className={`flex items-center gap-1 text-[11px] leading-tight font-semibold ${ESTADO_DESCUENTO[c.descuentoDoc.estado].tono}`}><span aria-hidden className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${ESTADO_DESCUENTO[c.descuentoDoc.estado].punto}`} /><span className="truncate">Trae descuento {enMoneda(c.descuentoDoc.monto, c.moneda)} · {ESTADO_DESCUENTO[c.descuentoDoc.estado].corto}</span></span>
                      : <span className={`block text-[11px] truncate leading-tight ${c.descuentoPct ? 'font-semibold text-emerald-700' : 'text-zinc-400'}`}>{c.descuentoPct ? `Descuento ${textoDescuento(c.descuentoPct, (c as { descuentoSobreTotal?: boolean }).descuentoSobreTotal)}` : textoDescuento(null)}</span>}
                    <span className="block @3xl:hidden text-[11.5px] leading-tight mt-0.5"><span className="block truncate">{resumenCubre}</span>{avisoLineas}</span>
                  </span>
                </button>
                <div className="hidden @3xl:block min-w-0 text-[12px]">
                  <div className="truncate">{resumenCubre}</div>
                  {avisoLineas}
                </div>
                <div className="pl-5 @3xl:pl-0 @3xl:text-right text-[13px] font-semibold text-zinc-900 tabular-nums whitespace-nowrap">{totalDoc != null && totalDoc > 0 && Math.abs(totalDoc - total) >= 1
                  ? <><div title="Neto del documento: sus líneas, menos el descuento general, más el flete (sin IVA)">{clp(totalDoc)}</div><div className="text-[10.5px] font-normal text-zinc-400" title="Precio por unidad de cada producto × la cantidad que pide la licitación">licitación {clp(total)}</div></>
                  : total > 0 ? clp(total) : <span className="text-zinc-300">—</span>}</div>
                <div title={vencida ? 'Vencida' : undefined} className={`hidden @3xl:block text-[12px] tabular-nums whitespace-nowrap ${vencida ? 'font-semibold text-rose-600' : 'text-zinc-600'}`}>{c.vigenciaAt ? fmtFecha(c.vigenciaAt) : <span className="text-zinc-300">—</span>}</div>
                <div className="hidden @3xl:flex justify-center text-[12px]">{avisos > 0 ? <span className="inline-flex items-center gap-0.5 font-semibold text-rose-600" title={`${avisos} aviso${avisos === 1 ? '' : 's'}`}><Alerta size={13} />{avisos}</span> : <span className="text-emerald-500" title="Sin avisos"><Check size={14} /></span>}</div>
                <div className="hidden @3xl:flex items-center">
                  {c.archivoUrl
                    ? <button type="button" onClick={() => setVisor(docsTodos.find(d => d.url === c.archivoUrl) ?? { nombre: nombreDeArchivo(c.archivoUrl!), url: c.archivoUrl! })} title="Abrir la cotización que se subió" data-testid={`cotizacion-ver-${c.id}`}
                    className="inline-flex items-center gap-1 text-[12px] font-semibold text-teal-700 hover:text-teal-900 hover:bg-teal-50 border border-teal-200 rounded-md px-2 py-1 whitespace-nowrap"><Doc size={14} /> Ver cotización</button>
                    : <span className="text-[11px] text-zinc-400" title="Cargada a mano, sin documento">sin archivo</span>}
                </div>
                <div className="flex items-center justify-end gap-0.5">
                  {avisos > 0 && <span className="@3xl:hidden inline-flex items-center gap-0.5 text-[12px] font-semibold text-rose-600 mr-1"><Alerta size={13} />{avisos}</span>}
                  {puedeOperar && <>
                    {c.archivoUrl && <button type="button" onClick={() => setVisor(docsTodos.find(d => d.url === c.archivoUrl) ?? { nombre: nombreDeArchivo(c.archivoUrl!), url: c.archivoUrl! })} title="Abrir la cotización que se subió" aria-label="Ver cotización"
                      className="@3xl:hidden inline-flex items-center gap-1 text-[11.5px] font-semibold text-teal-700 hover:bg-teal-50 border border-teal-200 rounded-md px-1.5 py-0.5 mr-1"><Doc size={13} /> Ver</button>}
                    {leyendoSpecs === c.id
                      // Mismo hueco que el botón de asignar: así el indicador no ensancha la celda ni tapa «Ver cotización».
                      ? <span role="status" aria-label="Leyendo specs, puede tardar unos minutos" title="Leyendo specs… puede tardar unos minutos" className="p-1.5 inline-flex items-center text-teal-700"><Loader2 size={15} className="animate-spin" /></span>
                      : <button type="button" onClick={() => onAsignar(c.id)} title="Asignar a productos" aria-label="Asignar a productos" className="p-1.5 rounded-md text-teal-700 hover:text-teal-900 hover:bg-teal-50"><ListChecks size={15} /></button>}
                    <MenuAcciones texto="Más" acciones={[
                      { label: homologandoId === c.id ? 'Leyendo con IA…' : c.homologadaAt ? 'Volver a leer con IA' : 'Leer con IA', onClick: () => onHomologar(c.id), disabled: homologandoId === c.id },
                      ...(c.archivoUrl && negocioId ? [{ label: leyendoSpecs === c.id ? 'Leyendo specs…' : 'Leer specs como ficha', onClick: () => leerSpecs(c.id), disabled: leyendoSpecs === c.id }] : []),
                      { label: 'Editar datos', onClick: () => onEditar(c.id) },
                      { label: 'Eliminar cotización', onClick: () => onEliminar(c.id), peligro: true },
                    ]} />
                  </>}
                </div>
              </div>

              {abierta && (
                <div className="px-3 pb-3 pl-[34px] bg-zinc-50/60 space-y-2.5 text-[12px]">
                  <dl className="grid grid-cols-2 @3xl:grid-cols-4 gap-x-6 gap-y-2 pt-2">
                    <div className="min-w-0"><dt className="text-[11px] text-zinc-500">Documento</dt>
                      <dd className="mt-0.5">{c.archivoUrl
                        ? <button type="button" onClick={() => setVisor(docsTodos.find(d => d.url === c.archivoUrl) ?? { nombre: nombreDeArchivo(c.archivoUrl!), url: c.archivoUrl! })} title="Ver el documento que se subió" data-testid={`cotizacion-doc-${c.id}`}
                            className="inline-flex items-center gap-1 max-w-full font-semibold text-teal-700 hover:text-teal-900 underline underline-offset-2"><Eye size={12} className="flex-shrink-0" /><span className="truncate">{c.archivoNombre || nombreDeArchivo(c.archivoUrl)}</span></button>
                        : <span className="text-zinc-400">Sin documento (cargada a mano)</span>}</dd></div>
                    <div className="min-w-0"><dt className="text-[11px] text-zinc-500">Subida por</dt>
                      <dd className="mt-0.5 text-zinc-700" data-testid={`cotizacion-subio-${c.id}`}><b className="font-semibold">{c.registradoPorNombre || 'sin dato'}</b>{c.registradoAt ? ` · ${fmtFecha(c.registradoAt.slice(0, 10))} ${c.registradoAt.slice(11, 16)}` : ''}</dd></div>
                    <div className="min-w-0"><dt className="text-[11px] text-zinc-500">Plazo de entrega</dt>
                      <dd className="mt-0.5 text-zinc-700">{c.plazoEntregaTexto || <span className="text-zinc-400">no dice</span>}</dd></div>
                    <div className="min-w-0 @3xl:hidden"><dt className="text-[11px] text-zinc-500">Vigencia</dt>
                      <dd className={`mt-0.5 ${vencida ? 'font-semibold text-rose-600' : 'text-zinc-700'}`}>{c.vigenciaAt ? <>{fmtFecha(c.vigenciaAt)}{vencida && ' · vencida'}</> : <span className="text-zinc-400">no dice</span>}</dd></div>
                    {flete > 0 && <div className="min-w-0"><dt className="text-[11px] text-zinc-500">Total</dt>
                      <dd className="mt-0.5 text-zinc-700 tabular-nums">Productos {clp(subtotal)} + flete {clp(flete)}</dd></div>}
                    {c.descuentoPct != null && c.precioUnitarioBruto != null && <div className="min-w-0"><dt className="text-[11px] text-zinc-500">Descuento</dt>
                      <dd className="mt-0.5 text-emerald-700 tabular-nums">bruto {clp(c.precioUnitarioBruto)} − {String(Math.round(c.descuentoPct * 100) / 100).replace('.', ',')} %</dd></div>}
                    {c.moneda !== 'CLP' && <div className="min-w-0" data-testid={`cotizacion-cambio-${c.id}`}><dt className="text-[11px] text-zinc-500">Tipo de cambio</dt>
                      <dd className="mt-0.5 text-zinc-700 tabular-nums">
                        {cambio?.id === c.id ? (
                          <form className="flex flex-wrap items-center gap-1.5" onSubmit={e => { e.preventDefault(); void guardarCambio(); }}>
                            <span>1 {c.moneda} = $</span>
                            <input autoFocus inputMode="decimal" value={cambio.valor} onChange={e => setCambio({ ...cambio, valor: e.target.value })} aria-label={`Pesos por 1 ${c.moneda}`}
                              className="w-24 border border-zinc-200 rounded-md px-2 py-0.5 outline-none focus:ring-1 focus:ring-teal-500" />
                            <button type="submit" disabled={cambio.guardando} className="font-semibold text-teal-700 hover:text-teal-900 disabled:opacity-50">{cambio.guardando ? 'Guardando…' : 'Guardar'}</button>
                            <button type="button" disabled={cambio.guardando} onClick={() => setCambio(null)} className="text-zinc-500 hover:text-zinc-700">Cancelar</button>
                          </form>
                        ) : (<>
                          {c.tipoCambioUsado ? <b className="font-semibold">1 {c.moneda} = ${c.tipoCambioUsado.toLocaleString('es-CL')}</b> : <span className="text-amber-700">{c.moneda} sin convertir a pesos</span>}
                          {puedeOperar && negocioId != null && onCambio != null && <button type="button" onClick={() => setCambio({ id: c.id, valor: c.tipoCambioUsado ? String(c.tipoCambioUsado).replace('.', ',') : '', guardando: false })}
                            className="ml-2 inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-900"><Pencil size={12} /> Cambiar</button>}
                          {c.tipoCambioUsado != null && <span className="block text-[11px] text-zinc-400">{c.tipoCambioFecha ? `Valor del ${fmtFecha(c.tipoCambioFecha)} · ${c.tipoCambioFuente}` : 'Puesto a mano'}</span>}
                        </>)}
                      </dd></div>}
                  </dl>

                  {c.descuentoDoc && (
                    <div className="rounded-lg border border-linea bg-white px-2.5 py-2" data-testid={`cotizacion-descuento-${c.id}`}>
                      <p className="text-[12px] text-tinta tabular-nums">El documento trae un descuento: lista {enMoneda(c.descuentoDoc.lista, c.moneda)} − {enMoneda(c.descuentoDoc.monto, c.moneda)} = <b className="font-semibold">{enMoneda(c.descuentoDoc.neto, c.moneda)}</b></p>
                      <p className={`text-[12px] font-semibold ${ESTADO_DESCUENTO[c.descuentoDoc.estado].tono}`}>{ESTADO_DESCUENTO[c.descuentoDoc.estado].texto}</p>
                      {puedeOperar && negocioId != null && onCambio != null && (
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {c.descuentoDoc.estado !== 'aplicado' && <button type="button" disabled={descontando === c.id} onClick={() => cambiarDescuento(c, true)}
                            className="text-[11.5px] font-semibold text-white bg-marca hover:bg-marca-fuerte disabled:opacity-50 rounded-lg px-2.5 py-1">{descontando === c.id ? 'Guardando…' : 'Aplicar descuento'}</button>}
                          {c.descuentoDoc.estado !== 'no_aplicado' && <button type="button" disabled={descontando === c.id} onClick={() => cambiarDescuento(c, false)}
                            className="text-[11.5px] font-semibold text-marca border border-linea hover:bg-marca-suave disabled:opacity-50 rounded-lg px-2.5 py-1">No aplicarlo</button>}
                        </div>
                      )}
                    </div>
                  )}

                  {puedeOperar && negocioId != null && onCambio != null && <PreguntaDolares negocioId={negocioId} cotizacion={c} onCambio={onCambio} />}

                  {String(c.notas || '').includes('IVA sin confirmar:') && !String(c.notas || '').includes('÷ 1,19') && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2" data-testid={`cotizacion-iva-aviso-${c.id}`}>
                      <p className="text-[12px] font-semibold text-amber-900">⚠ El documento no dice si sus precios son netos o con IVA</p>
                      <p className="text-[11px] text-amber-800">Se tomaron como NETOS (sin tocarlos). Mira el documento: si los precios llevan IVA incluido, conviértelos a neto (÷ 1,19) para comparar bien con el costeo.</p>
                      {puedeOperar && negocioId != null && onCambio != null && (
                        <button type="button" disabled={convirtiendo === c.id} onClick={() => pasarANeto(c)}
                          className="mt-1.5 text-[11.5px] font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 disabled:opacity-50 rounded-md px-2 py-0.5">
                          {convirtiendo === c.id ? 'Convirtiendo…' : 'Son con IVA: pasar a neto (÷ 1,19)'}
                        </button>
                      )}
                      {puedeOperar && negocioId != null && onCambio != null && (
                        <button type="button" disabled={convirtiendo === c.id} onClick={() => pasarANeto(c, 'neto')}
                          className="ml-2 mt-1.5 text-[11.5px] font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 disabled:opacity-50 rounded-md px-2 py-0.5">Son netos (quitar este aviso)</button>
                      )}
                    </div>
                  )}

                  <div>
                    <p className="text-[11px] text-zinc-500 mb-1">Qué cubre y a qué precio</p>
                    {cubiertos.length === 0
                      ? (esFicha
                          ? <span className="text-amber-700 inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span>Este documento parece una ficha técnica, no una cotización (no trae precio ni proveedor). ¿Lo es?</span>
                              {puedeOperar && negocioId != null && <>
                                <button type="button" disabled={leyendoSpecs === c.id} onClick={() => pasarAFichas(c.id)} className="inline-flex items-center h-7 px-2.5 text-[12px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50">{leyendoSpecs === c.id ? 'Pasando a fichas…' : 'Sí, pasar a Fichas técnicas'}</button>
                                <button type="button" disabled={leyendoSpecs === c.id} onClick={() => respuestaFicha(c.id, false)} className="inline-flex items-center h-7 px-2.5 text-[12px] font-medium text-zinc-700 border border-zinc-300 hover:bg-zinc-50 rounded-md disabled:opacity-50">No, es otro documento</button>
                              </>}
                            </span>
                          : <span className="text-amber-600">Sin asignar a ningún producto — no entra a la comparación</span>)
                      : <div className="flex flex-wrap gap-1">
                          {cubiertos.map(p => {
                            const it = c.items.find(i => i.productoId === p.id)!;
                            const incluido = it.precioBase === 0;
                            // Otra cotización cubre el mismo SERVICIO (transportes): casi siempre es una cotización mal asignada.
                            const repetido = p.esServicio && cotizaciones.some(o => o.id !== c.id && o.items.some(i => i.productoId === p.id));
                            const Pill = puedeOperar ? 'button' : 'span';
                            return (
                              <Pill key={p.id} {...(puedeOperar ? { type: 'button' as const, onClick: () => onAsignar(c.id) } : {})}
                                title={repetido ? `Otra cotización también está asignada a «${p.descripcion}»: haz clic para cambiar el producto` : puedeOperar ? `${p.descripcion} — clic para cambiar el producto de esta cotización` : p.descripcion}
                                className={`inline-flex items-center gap-1.5 border rounded-md px-1.5 py-0.5 bg-white text-left ${repetido ? 'border-amber-400' : 'border-zinc-200'} ${puedeOperar ? 'hover:border-teal-400 cursor-pointer' : ''}`}>
                                {repetido && <span className="text-amber-600" aria-label="Servicio repetido">⚠</span>}
                                <span className="text-zinc-600">{corto(p.descripcion, 60)}</span>
                                <span className="font-semibold text-zinc-900 tabular-nums">{incluido && !it.adicionales.length ? 'incluido' : it.precioUnitario != null ? clp(it.precioUnitario) : 'sin precio'}</span>
                                {it.adicionales.length > 0 && <span className="text-[10.5px] text-zinc-400">+{it.adicionales.length} adic.</span>}
                                {(() => { const l = lineaDeProducto(p.id); return l && l.cantidad != null && l.precioUnitario != null ? <span className="text-[10.5px] text-zinc-400">· dice {l.cantidad.toLocaleString('es-CL')}{l.unidad ? ' ' + l.unidad : ''} × {clp(l.precioUnitario)}</span> : null; })()}
                              </Pill>
                            );
                          })}
                          {(flete > 0 || (c.fleteElegido === false && (c.fleteMonto ?? 0) > 0)) && (
                            <span className="inline-flex items-center gap-1.5 border border-zinc-200 rounded-md px-1.5 py-0.5 bg-white" data-testid={`cotizacion-flete-${c.id}`}>
                              <span className="text-zinc-600">Flete</span>
                              <span className="font-semibold text-zinc-900 tabular-nums">{clp(flete || c.fleteMonto!)}</span>
                              {flete === 0 && <span className="text-[10.5px] text-zinc-500">no se suma</span>}
                              {puedeOperar && negocioId != null && onCambio != null && (
                                <button type="button" disabled={quitandoFlete === c.id} onClick={() => quitarFlete(c)} title="Quitar este flete" aria-label="Quitar el flete"
                                  className="ml-0.5 inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-rose-600 hover:text-rose-800 disabled:opacity-50">
                                  <Trash size={11} /> {quitandoFlete === c.id ? 'Quitando…' : 'Quitar'}
                                </button>
                              )}
                            </span>
                          )}
                        </div>}
                  </div>

                  {puedeOperar && negocioId != null && onCambio != null && c.items.some(i => i.adicionales.length > 0) && (
                    <div className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5" data-testid={`cotizacion-extras-${c.id}`}>
                      <p className="text-[11.5px] font-semibold text-zinc-700">Extras sumados al precio de un producto</p>
                      <ul className="mt-1 space-y-1">
                        {c.items.flatMap(i => (i.adicionales as AdicionalFila[]).map((a, k) => ({ i, a, k }))).map(({ i, a, k }) => {
                          const prod = productos.find(q => q.id === i.productoId);
                          const clave = `${c.id}|${i.productoId}|${k}`;
                          return (
                            <li key={clave} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 text-[11.5px]">
                              <span className="min-w-0">
                                <span className="font-semibold text-zinc-800" title={a.concepto}>{corto(a.concepto, 60)}</span>
                                <span className="block text-zinc-500 truncate" title={prod?.descripcion}>en «{corto(prod?.descripcion ?? '', 60)}»</span>
                              </span>
                              <span className="text-zinc-500 tabular-nums whitespace-nowrap">{a.cantidad.toLocaleString('es-CL')} × {clp(a.precioUnitario)} = <b className="text-zinc-900">{clp(a.cantidad * a.precioUnitario)}</b></span>
                              <button type="button" disabled={quitando === clave} onClick={() => quitarExtra(c, i.productoId, k)} aria-label={`Quitar el extra ${a.concepto}`}
                                className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-rose-600 hover:text-rose-800 border border-rose-200 hover:bg-rose-50 disabled:opacity-50 rounded-md px-2 py-0.5">
                                <Trash size={12} /> {quitando === clave ? 'Quitando…' : 'Quitar'}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {(() => {
                    const expl = explicarLineas(c, productos);
                    if (!expl.length) return null;
                    const sumaLineas = expl.reduce((a, x) => a + (x.linea.total ?? 0), 0);
                    return (
                      <details open className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5" data-testid={`cotizacion-lectura-${c.id}`}>
                        <summary className="cursor-pointer text-[11.5px] font-semibold text-zinc-700">Cómo se leyó el documento, línea por línea ({expl.length} líneas · suma {enMoneda(sumaLineas, c.moneda)})</summary>
                        <ul className="mt-1.5 space-y-1">
                          {expl.map((x, i) => (
                            <li key={i} className="grid grid-cols-[1fr_auto] gap-x-3 text-[11.5px] border-t border-zinc-100 pt-1 first:border-0 first:pt-0">
                              <div className="min-w-0">
                                <span className="font-semibold text-zinc-800" title={x.linea.descripcion}>{corto(x.linea.descripcion, 70)}</span>
                                <div className={x.tipo === 'sin' || x.tipo === 'doble' ? 'text-amber-700' : 'text-zinc-500'}>
                                  {x.tipo === 'sin' ? '⚠ Sin asignar a ningún producto' : <>{x.tipo === 'doble' ? '⚠ ' : ''}→ {x.tipo === 'adicional' ? 'Adicional de ' : ''}<span className="text-zinc-700">{corto(x.destino ?? '', 60)}</span></>}
                                  {x.nota ? <span> · {x.nota}</span> : null}
                                  {x.pedido != null && x.cotizado != null && Math.abs(x.pedido - x.cotizado) > Math.max(0.5, x.pedido * 0.05)
                                    ? <span className="text-amber-700"> · ⚠ el documento cotiza {x.cotizado.toLocaleString('es-CL', { maximumFractionDigits: 1 })} y la licitación pide {x.pedido.toLocaleString('es-CL')}</span> : null}
                                </div>
                              </div>
                              <span className="text-right text-zinc-500 tabular-nums whitespace-nowrap">{x.linea.cantidad != null && x.linea.precioUnitario != null ? `${x.linea.cantidad.toLocaleString('es-CL')}${x.linea.unidad ? ' ' + x.linea.unidad : ''} × ${enMoneda(x.linea.precioUnitario, c.moneda)}${x.linea.unidad ? ' el ' + x.linea.unidad : ''} = ` : ''}<b className="text-zinc-900">{x.linea.total != null ? enMoneda(x.linea.total, c.moneda) : '—'}</b></span>
                            </li>
                          ))}
                        </ul>
                        {(() => {
                          const filas = c.items.map(i => { const p = productos.find(q => q.id === i.productoId); const cant = num(p?.cantidad); return { d: p?.descripcion ?? '', cant, pu: i.precioUnitario, sub: i.precioUnitario != null ? i.precioUnitario * cant : 0 }; });
                          const totalFila = filas.reduce((a, f) => a + f.sub, 0);
                          // Las líneas del documento vienen en su moneda y, si el documento trae IVA incluido, con IVA; los productos están en CLP neto. Sin pasarlas
                          // a la misma base, una cotización en USD o con IVA incluido mostraba una «diferencia» que era solo moneda o IVA (Makita +IVA, Vorwerk en USD).
                          const fNeto = factoresPrecioDeCotizacion(c).slice(-1)[0] ?? 1;
                          // Solo las líneas que quedaron en algún producto: sumar también las sin asignar (Vorwerk: 6 de 8) daba una «diferencia» de $136 millones
                          // que no era de cantidades. Las sin asignar y el flete aparte se informan por separado.
                          const sumaDe = (f: (x: LineaExplicada) => boolean) => expl.filter(f).reduce((a, x) => a + (x.linea.total ?? 0), 0) * fNeto;
                          const sumaNeta = sumaDe(x => x.tipo !== 'sin' && !x.esFlete);
                          const sumaSin = sumaDe(x => x.tipo === 'sin');
                          // Para comparar con la fila hay que llevar las líneas a su neto: sin el descuento general y con el flete repartido, la
                          // «diferencia» culpaba a las cantidades (CALVAC: era el 3 % y el despacho).
                          const fleteEnFila = c.items.reduce((s, i) => s + (i.adicionales as AdicionalFila[]).filter(a => a.concepto === CONCEPTO_DESPACHO).reduce((t, a) => t + a.cantidad * a.precioUnitario, 0) * num(productos.find(q => q.id === i.productoId)?.cantidad), 0);
                          const { descuento, neto } = netoDelDocumento(sumaNeta, c.descuentoPct, fleteEnFila);
                          const dif = totalFila - neto;
                          return (
                            <div className="mt-2 border-t border-zinc-200 pt-1.5 text-[11.5px]" data-testid={`cotizacion-total-explicado-${c.id}`}>
                              <p className="font-semibold text-zinc-700">Cómo se arma el total de la fila: precio por unidad × cantidad que pide la licitación</p>
                              <ul className="mt-1 space-y-0.5">
                                {filas.map((f, i) => (
                                  <li key={i} className="grid grid-cols-[1fr_auto] gap-x-3 text-zinc-500">
                                    <span className="truncate" title={f.d}>{corto(f.d, 62)}</span>
                                    <span className="tabular-nums whitespace-nowrap">{f.pu != null ? `${f.cant.toLocaleString('es-CL')} × ${clp(f.pu)} = ` : ''}<b className="text-zinc-800">{clp(f.sub)}</b></span>
                                  </li>
                                ))}
                              </ul>
                              <p className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 font-semibold text-zinc-800"><span>Total de la fila</span><span className="tabular-nums">{clp(totalFila)}</span></p>
                              <p className="grid grid-cols-[1fr_auto] gap-x-3 text-zinc-500"><span>Suma de las líneas que quedaron en algún producto (cantidades que cotizó el proveedor){fNeto !== 1 ? ' · en pesos y sin IVA' : ''}</span><span className="tabular-nums">{clp(sumaNeta)}</span></p>
                              {descuento > 0 && <p className="grid grid-cols-[1fr_auto] gap-x-3 text-zinc-500"><span>Descuento general {String(c.descuentoPct).replace('.', ',')} %</span><span className="tabular-nums">−{clp(descuento)}</span></p>}
                              {fleteEnFila > 0 && <p className="grid grid-cols-[1fr_auto] gap-x-3 text-zinc-500"><span>Flete repartido en los productos</span><span className="tabular-nums">+{clp(fleteEnFila)}</span></p>}
                              {(descuento > 0 || fleteEnFila > 0) && <p className="grid grid-cols-[1fr_auto] gap-x-3 font-semibold text-zinc-700"><span>Neto de esas líneas</span><span className="tabular-nums">{clp(neto)}</span></p>}
                              {sumaSin > 0 &&<p className="grid grid-cols-[1fr_auto] gap-x-3 text-zinc-400"><span>Líneas sin asignar (no cuentan en la fila; revísalas arriba)</span><span className="tabular-nums">{clp(sumaSin)}</span></p>}
                              {Math.abs(dif) >= Math.max(2, totalFila * 0.002) && <p className="mt-0.5 text-amber-700">Diferencia {dif > 0 ? '+' : '−'}{clp(Math.abs(dif))}: el proveedor cotizó cantidades distintas a las que pide la licitación (marcadas con ⚠ arriba) o hay precios por metro/kilo convertidos a rollo/caja. Se compara con lo que pide la licitación.</p>}
                            </div>
                          );
                        })()}
                      </details>
                    );
                  })()}

                  {pendientes.length > 0 && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2" data-testid={`cotizacion-lineas-sin-asignar-${c.id}`}>
                      <p className="text-[12px] font-semibold text-amber-900">⚠ El documento trae {pendientes.length === 1 ? 'una línea' : `${pendientes.length} líneas`} que no está{pendientes.length === 1 ? '' : 'n'} en ningún producto ni adicional</p>
                      <p className="text-[11px] text-amber-800">Elige el producto. «Es su precio»: la línea es ese producto. «Sumar como agregado»: es un accesorio o servicio que se suma al precio que ya tiene. Si ya está dentro de otro precio, pulsa «No agregar».</p>
                      <ul className="mt-1.5 space-y-1.5">
                        {pendientes.map(l => {
                          const clave = `${c.id}|${l.descripcion}`;
                          // Sin producto preseleccionado: antes venía el primero y «Agregar» sumaba un visi-cooler al precio de la vitrina.
                          const elegido = destino[clave] ?? 0;
                          const yaCubre = cubiertos.some(p => p.id === elegido);
                          const neto = precioNetoClp(l.precioUnitario, comoPareo(c));
                          const puedeAsignar = puedeOperar && negocioId != null && onCambio != null && neto != null;
                          return (
                            <li key={clave} className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-white border border-amber-200 rounded-md px-2 py-1">
                              <span className="font-semibold text-zinc-800" title={l.descripcion}>{corto(l.descripcion, 40)}</span>
                              <span className="text-zinc-500 tabular-nums">{l.cantidad != null && l.precioUnitario != null ? `${l.cantidad.toLocaleString('es-CL')}${l.unidad ? ' ' + l.unidad : ''} × ${enMoneda(l.precioUnitario, c.moneda)} = ` : ''}<b className="text-zinc-900">{l.total != null ? enMoneda(l.total, c.moneda) : '—'}</b></span>
                              {puedeAsignar && (
                                <span className="ml-auto flex flex-wrap items-center gap-1.5">
                                  <select value={elegido || ''} onChange={e => setDestino(d => ({ ...d, [clave]: Number(e.target.value) }))} aria-label={`Producto para ${l.descripcion}`}
                                    className="max-w-[240px] text-[11.5px] border border-zinc-300 rounded-md px-1 py-0.5 bg-white">
                                    <option value="">Elige el producto…</option>
                                    {/* Primero los de la misma capacidad que la línea: se sugieren, no se eligen solos. */}
                                    {[...productos].sort((a, b) => Number(mismaCapacidad(b.descripcion, l.descripcion)) - Number(mismaCapacidad(a.descripcion, l.descripcion))).map(p => (
                                      <option key={p.id} value={p.id}>{corto(p.descripcion, 40)}{mismaCapacidad(p.descripcion, l.descripcion) ? ' (sugerido: misma capacidad)' : ''}{cubiertos.some(x => x.id === p.id) ? ' (ya tiene precio aquí)' : ''}</option>
                                    ))}
                                  </select>
                                  <button type="button" onClick={() => esSuPrecio(c, l, elegido, neto!, yaCubre)} disabled={agregando != null || !elegido}
                                    title={`Usar ${clp(neto!)} neto por unidad como precio de ese producto`}
                                    className="text-[11.5px] font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-md px-2.5 py-1">
                                    {agregando === clave ? 'Guardando…' : `Es su precio (${clp(neto!)} c/u)`}
                                  </button>
                                  {yaCubre && l.cantidad != null && c.moneda === 'CLP' && (
                                    <button type="button" onClick={() => agregar(c, l, elegido)} disabled={agregando != null}
                                      className="text-[11.5px] font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 disabled:opacity-50 rounded-md px-2 py-0.5">Sumar como agregado</button>
                                  )}
                                  <button type="button" onClick={() => setIgnoradas(s => new Set(s).add(clave))} className="text-[11.5px] text-zinc-500 hover:text-zinc-800 px-1">No agregar</button>
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <DocumentViewerModal doc={visor} onClose={() => setVisor(null)} lista={docsTodos} onElegir={setVisor} descargaMultiple />
    </div>
  );
}
