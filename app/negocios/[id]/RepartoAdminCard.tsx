'use client';

// PROCESO ADMINISTRATIVO POST-APROBACIÓN (spec §11) — §11.1 dice "el módulo controla y registra el
// estado, no los ejecuta", pero soporte de Obuma confirmó (10-sep-2026, correo directo) que
// /comprasOc.create.json SÍ permite emitir la orden de compra de verdad desde la API. Por eso el
// hito "Orden de compra emitida" ahora tiene dos caminos: el checkbox manual de siempre (para OC
// que se emiten desde Obuma directamente, sin pasar por acá) y el bloque de arriba, que SÍ ejecuta
// la creación real, una orden por proveedor del escenario elegido (pedido explícito del usuario).
// El resto de los hitos (pago, anticipo, factura, carpeta, provisión) siguen siendo checklist
// manual — esos de verdad no tienen todavía un endpoint de creación confirmado.
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { parsearMontoCL } from '@/app/lib/numeros';
import { estadoPagoOc, ocsSinTarjeta, TOLERANCIA_PAGO } from '@/app/lib/compras-pagos-oc-core';
import { useCompras } from '@/app/compras/[negocioId]/ComprasContext';
import { irAFase } from '@/app/compras/[negocioId]/comprasNavegacion';
import { fetchJsonReintento } from '@/app/lib/fetch-reintento';
import { METODOS_DESPACHO_OBUMA } from '@/app/lib/obuma-despacho';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { FacturaVisor } from './FacturaVisor';
import { BuscarPagosBanco } from './BuscarPagosBanco';
import { DetallePagoBanco } from './DetallePagoBanco';
import { useMandarAPago } from './MandarAPago';
import { OrdenCompraVisor } from './OrdenCompraVisor';
import { ModificarOcObumaModal } from './ModificarOcObumaModal';
import { EliminarOcPendienteModal } from './EliminarOcPendienteModal';
import { CrearProveedorObumaModal, type FormProveedor } from './CrearProveedorObumaModal';
import { ElegirExtranjero } from './ElegirExtranjero';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';
import { useAgrupar, SelectorAgrupar } from './AgruparCompra';
import { textoOtraOc, type OtraOc } from '@/app/lib/compras-en-otra-oc-core';
import { CompraAsistida, type PasoCompra } from './CompraAsistida';
import { soloMiraPagos, useSession } from '@/app/lib/session-context';
import { idsPorDefecto, repiteOcDeObuma } from '@/app/lib/compras-oc-revision-core';
import { separarPorCotizacion, motivoNoEmitirPorCotizacion, type CotizacionDeItem, type MargenProyecto } from '@/app/lib/compras-oc-cotizacion-core';
import { IconClipboardList as ClipboardList, IconLoader2 as Loader2, IconCircleCheck as CheckCircle2, IconFileText as FileText, IconBolt as Zap, IconTruck as Truck, IconPaperclip as Paperclip, IconX as X } from '@tabler/icons-react';

interface Reparto {
  ocEmitidaAt: string | null; ocNumero: string | null; ocMonto: number | null;
  pagoRegistradoAt: string | null;
  anticipoPagadoAt: string | null; anticipoMonto: number | null;
  facturaCompraRegistradaAt: string | null;
  carpetaProyectoCreadaAt: string | null; carpetaProyectoId: string | null;
  provisionFondosAt: string | null; provisionFondosMonto: number | null; cuentaOrigen: string | null;
}
type Hito = 'ocEmitida' | 'pagoRegistrado' | 'anticipoPagado' | 'facturaCompraRegistrada' | 'carpetaProyectoCreada' | 'provisionFondos';

interface ItemOC { productoId: number; descripcion: string; nombreSku?: string; cantidad: number; precioUnitario: number; subtotal: number; obumaProductoId: string | null; obumaCodigoComercial: string | null; aprobado?: boolean; estadoLinea?: 'APROBADA' | 'RECHAZADA' | 'SIN_DECIDIR' | null; compraRapida?: boolean; enOcObuma?: boolean; foliosOc?: string[]; cantidadOc?: number; precioOc?: number; enOtraOc?: OtraOc[]; avisoCantidad?: string; lineasReales?: Array<{ descripcion: string; cantidad: number; precioUnitario: number; subtotal: number }>; cotizacion?: CotizacionDeItem | null }
interface ProveedorOC {
  /** Solo en la pantalla: identifica la tarjeta (el proveedor, o proveedor + cotización) y la cotización si es una sola. */
  clave?: string; cotizacion?: CotizacionDeItem | null;
  proveedorNombre: string; proveedorId: number | null; proveedorRut: string | null; proveedorObumaId?: string | null;
  proveedorDireccion: string | null; proveedorComuna: string | null; proveedorEmail: string | null; proveedorTelefono: string | null;
  proveedorGiro: string | null; proveedorContacto: string | null;
  items: ItemOC[]; subtotal: number; fleteSugerido?: number | null;
  lineasOc?: Array<{ descripcion: string; sku: string | null; cantidad: number; precio: number; subtotal: number; productos: number[]; otroProveedor: string | null; otrasOc: string[] }>;
  monedaCotizacion?: string | null; tipoCambioCotizacion?: number | null;
  yaCreada: { obumaCompraOcId: string; folio: string | null; total: number; fechaOc: string; estado?: string | null; creadoPor?: string | null } | null;
  posibleDuplicadoObuma: { folio: string | null; referencia: string; fecha: string; total: number } | null;
  ocRealObuma?: { folios: string[]; totalNeto: number; estados: string[]; fecha: string | null } | null;
}
interface FormaPago { id: string; codigo: string; nombre: string }
interface ItemOCVista { descripcion: string; cantidad: number; precioUnitario: number; subtotal: number }
interface OrdenCompraVista {
  origen: 'LICITANK' | 'OBUMA_MANUAL'; folio: string | null; obumaCompraOcId: string | null;
  proveedorNombre: string; proveedorRut: string | null;
  proveedorDireccion: string | null; proveedorComuna: string | null; proveedorGiro: string | null; proveedorContacto: string | null;
  proveedorEmail: string | null; proveedorTelefono: string | null;
  fecha: string | null; centroCosto: string | null; formaPago: string | null;
  items: ItemOCVista[]; subtotal: number; flete: number; total: number; error?: string;
}
interface RespaldoHito {
  hito: Hito; estado: 'HECHO' | 'NO_APLICA'; nota: string; archivoUrl: string | null; archivoNombre: string | null;
  actualizadoPorNombre: string | null; updatedAt: string;
}
// Pagos por OC (migration-157) y OC reales de Obuma con sus facturas — ver app/lib/compras-pagos-oc.ts.
type TipoPago = 'ANTICIPO' | 'PAGO_TOTAL' | 'SALDO';
interface PagoOc { id: number; ocFolio: string; proveedorNombre: string | null; tipo: TipoPago; monto: number; fecha: string; archivoUrl: string; archivoNombre: string | null; nota: string | null; adjuntos?: Array<{ url: string; nombre: string | null }> }
interface OcObuma { folio: string; estado: string | null; total: number | null; proveedorNombre?: string | null; fecha?: string | null; facturas: Array<{ dteId: string; folio: string; fecha: string | null; total: number | null; s3Link: string | null; anulada?: boolean }> }
interface ProyectoOpcion { folio: number; nombre: string | null; referencia: string | null; cliente: string | null; estado: string | null; sugerido: boolean }
const TIPOS_PAGO: Array<{ key: TipoPago; label: string; ayuda: string }> = [
  { key: 'PAGO_TOTAL', label: 'Pago total', ayuda: 'Se pagó la orden completa de una vez.' },
  { key: 'ANTICIPO', label: 'Anticipo', ayuda: 'Una parte por adelantado. Cuando pagues el resto, registra el saldo.' },
  { key: 'SALDO', label: 'Saldo', ayuda: 'Lo que faltaba después del anticipo.' },
];
const fechaCorta = (f: string | null) => f ? f.slice(0, 10).split('-').reverse().join('-') : '';
const conPunto = (color: string, label: string) => (
  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap">
    <span aria-hidden style={{ backgroundColor: color }} className="w-1.5 h-1.5 rounded-full flex-shrink-0" />{label}
  </span>
);
const fmtCLP = (n: number | null) => n == null ? '—' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
// Monto en moneda extranjera (OC internacional), con 2 decimales.
const fmtMoneda = (n: number | null) => n == null ? '—' : n.toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Tipo de cambio escrito a mano: acepta «943,52» o «943.52».
const tcNumero = (s: string) => Number(s.trim().replace(',', '.'));

type EstadoProveedorObuma = 'idle' | 'cargando' | 'existe' | 'no_existe' | 'sin_rut' | 'error';


const normNombre = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const normRut = (s: string | null | undefined) => String(s ?? '').replace(/[^0-9kK]/g, '').toLowerCase();
/** El proveedor del grupo con OC propia: por RUT, o por sus dos primeras palabras del nombre (la fila puede venir sin RUT). */
function esProveedorOcultado(p: { proveedorNombre: string; proveedorRut: string | null }, o: { nombre: string; rut: string } | null | undefined): boolean {
  if (!o) return false;
  if (normRut(p.proveedorRut) && normRut(p.proveedorRut) === normRut(o.rut)) return true;
  const raiz = normNombre(o.nombre).split(' ').slice(0, 2).join(' ');
  // `includes` y no `startsWith`: una cotización cargada sin RUT queda con el nombre del archivo («(por completar) cotizacion-inversiones-claro-a-comercial-mp»).
  return raiz.length > 5 && normNombre(p.proveedorNombre).includes(raiz);
}

export function RepartoAdminCard({ negocioId, puedeOperar, parte = 'todo', ocultarProveedor = null, ocultarProductos = [] }: { negocioId: number; puedeOperar: boolean; parte?: 'todo' | 'oc' | 'hitos'; /** Proveedor del grupo cuya compra va por OC propia (Comercial MP → Inversiones Claro): no se ofrece emitirle OC por Obuma. */ ocultarProveedor?: { nombre: string; rut: string } | null; /** Productos que ya van en una OC propia vigente: una fila de proveedor cuyos productos están todos ahí no se ofrece (cotización cargada sin RUT, etc.). */ ocultarProductos?: number[] }) {
  const toast = useToast();
  const { recargar: recargarCompartido } = useCompras();
  const [visible, setVisible] = useState(false);
  const [margenAprobado, setMargenAprobado] = useState(false);
  const [compraOk, setCompraOk] = useState(false);
  const [reparto, setReparto] = useState<Reparto | null>(null);
  const [loading, setLoading] = useState(true);
  const [guardando, setGuardando] = useState<Hito | null>(null);
  // Respaldo por hito (pedido explícito, 14-sep-2026: "esos deben poder tener un respaldo, archivo
  // y texto obligatorio") — se abre un mini-formulario ANTES de marcar el hito, nunca se marca a
  // ciegas con un solo clic. `hitoNoAplica` es aparte porque pedido explícito distinto (14-sep-2026,
  // segundo mensaje): "qué pasa con las que no se realizan" — anticipo que nunca se paga, etc.
  const [respaldos, setRespaldos] = useState<RespaldoHito[]>([]);
  const [hitoAbierto, setHitoAbierto] = useState<Hito | null>(null);
  const [modoNoAplica, setModoNoAplica] = useState(false);
  const [notaHito, setNotaHito] = useState('');
  const [archivoHito, setArchivoHito] = useState<File | null>(null);
  const [guardandoRespaldo, setGuardandoRespaldo] = useState(false);

  // "Ver OC" (pedido explícito, 14-sep-2026: "podemos rescatar el documento de obuma para poder ver
  // la OC") — vista propia de Licitank con los mismos datos de la orden, no el PDF oficial de Obuma
  // (Obuma no confirma tener un endpoint de descarga, ver nota en compras-oc-obuma.ts).
  const [verOcAbierto, setVerOcAbierto] = useState(false);
  const [cargandoVerOc, setCargandoVerOc] = useState(false);
  const [ordenesVista, setOrdenesVista] = useState<OrdenCompraVista[]>([]);
  // Monto de la OC — controlado (en vez de defaultValue) para poder mostrar la conversión a IVA en
  // vivo mientras se tipea (pedido explícito, 15-sep-2026: "le puse NETO pero igual tienes que
  // hacer la conversión a con IVA para que tengamos todo eso visible"). Mismo factor 1.19 que usa
  // el resto del proyecto (ver IVA en costeo-comparativo.ts) — se guarda solo el NETO en la base
  // (como ya se hacía), el "con IVA" es siempre calculado, nunca un campo aparte que se desincronice.
  const [proveedoresOCTodos, setProveedoresOC] = useState<ProveedorOC[]>([]);
  // Se filtra al dibujar (no al cargar): el proveedor a ocultar llega después, cuando la tarjeta de OC propia termina de cargar.
  const [agrupar, setAgrupar] = useAgrupar(negocioId);
  const porCot = agrupar === 'cotizacion' && parte !== 'hitos';
  // Estado de las compuertas y margen proyectado: solo se usan agrupando por cotización.
  const [aprob, setAprob] = useState<{ compraEstado: string | null; margenEstado: string | null; margen: MargenProyecto | null }>({ compraEstado: null, margenEstado: null, margen: null });
  const proveedoresOC = useMemo(() => {
    const visibles = proveedoresOCTodos.filter(p => !esProveedorOcultado(p, ocultarProveedor) && !(ocultarProductos.length > 0 && p.items.length > 0 && p.items.every(i => ocultarProductos.includes(i.productoId))));
    return porCot ? separarPorCotizacion<ItemOC, ProveedorOC>(visibles) : visibles.map(p => ({ ...p, clave: p.proveedorNombre, cotizacion: null }));
  }, [proveedoresOCTodos, ocultarProveedor, ocultarProductos, porCot]);
  const claveDe = (p: ProveedorOC) => p.clave ?? p.proveedorNombre;
  // La tarjeta es la orden de UNA cotización pendiente: usa las reglas de «Por cotización».
  const esDeCotizacion = (p: ProveedorOC) => porCot && !!p.cotizacion && !p.yaCreada && !p.ocRealObuma;
  const motivoCot = (p: ProveedorOC, ids: number[]) => motivoNoEmitirPorCotizacion(p.items.filter(it => ids.includes(it.productoId)), {
    compraAprobada: ['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(aprob.compraEstado ?? ''), margenEstado: aprob.margenEstado, margen: aprob.margen, minimo: 20,
  });
  // Pagos por OC con comprobante (pedido del dueño, 21-oct-2026) y las OC de Obuma con su factura.
  const [pagosOc, setPagosOc] = useState<PagoOc[]>([]);
  const [ocsObuma, setOcsObuma] = useState<OcObuma[]>([]);
  const { usuario } = useSession(), soloVePagos = soloMiraPagos(usuario), veBanco = soloVePagos || !usuario?.permisos?.compras_sin_pagos;
  const aPago = useMandarAPago(negocioId, puedeOperar && veBanco && parte !== 'hitos'); // «Mandar a pago» (MandarAPago.tsx)
  const [comoGasto, setComoGasto] = useState<string[]>([]);
  const [pagoAbierto, setPagoAbierto] = useState<string | null>(null); // folio de la OC
  const [ocDocAbierta, setOcDocAbierta] = useState<string | null>(null); // folio de la OC de Obuma que se ve como documento
  const [facturaAbierta, setFacturaAbierta] = useState<string | null>(null); // dteId de la factura que se ve como documento
  const [pagoTipo, setPagoTipo] = useState<TipoPago>('PAGO_TOTAL');
  const [pagoMonto, setPagoMonto] = useState('');
  const [pagoFecha, setPagoFecha] = useState('');
  const [pagoNota, setPagoNota] = useState('');
  const [pagoArchivos, setPagoArchivos] = useState<File[]>([]);
  const [guardandoPago, setGuardandoPago] = useState(false);
  // Proyecto de Obuma para vincular (la API de Obuma no deja crearlo).
  const [proyectos, setProyectos] = useState<ProyectoOpcion[] | null>(null);
  const [proyectoElegido, setProyectoElegido] = useState('');
  const [centroCosto, setCentroCosto] = useState<{ id: string; nombre: string } | null>(null);
  // Centros de costo de Obuma (para el selector del formulario) y el elegido; por defecto el que se detecta por el código de la licitación.
  const [centrosCosto, setCentrosCosto] = useState<Array<{ id: string; nombre: string }>>([]);
  const [centroElegido, setCentroElegido] = useState('');
  const [formasPago, setFormasPago] = useState<FormaPago[]>([]);
  const [cargandoFormasPago, setCargandoFormasPago] = useState(false);
  const [ocAbierta, setOcAbierta] = useState<string | null>(null); // clave de la tarjeta
  const [formaPagoId, setFormaPagoId] = useState('');
  // Obuma los pide en la OC; sin ellos había que editarla a mano después (OC 4005).
  const [fechaEntrega, setFechaEntrega] = useState('');
  const [metodoDespacho, setMetodoDespacho] = useState('');
  const [conceptoOc, setConceptoOc] = useState<'inventario' | 'gasto' | 'activo'>('inventario');
  const [incluirFlete, setIncluirFlete] = useState(false);
  const [fleteMonto, setFleteMonto] = useState('');
  // OC nacional (pesos, con IVA) o internacional (moneda extranjera, exenta). Se precarga internacional si la cotización vino en otra moneda.
  const [ocInternacional, setOcInternacional] = useState(false);
  const [monedaOcId, setMonedaOcId] = useState('');
  const [tipoCambioOc, setTipoCambioOc] = useState('');
  const [monedasObuma, setMonedasObuma] = useState<Array<{ id: string; codigo: string; nombre: string }>>([]);
  const [tiposCambioHoy, setTiposCambioHoy] = useState<Record<string, number>>({});
  const [confirmadoOC, setConfirmadoOC] = useState(false);
  const [observacionOc, setObservacionOc] = useState('');
  // Pedido explícito del usuario (14-sep-2026, caso real: el encargado de compras ya había creado
  // esta OC directo en Obuma) — segunda casilla, solo aparece cuando hay un posible duplicado real.
  const [confirmadoPeseADuplicado, setConfirmadoPeseADuplicado] = useState(false);
  const [creandoOC, setCreandoOC] = useState<string | null>(null);
  const [revisandoOc, setRevisandoOc] = useState<PasoCompra | null>(null);
  // Se llega con ?oc=revisar (u ?oc=proveedores) desde «Aprobación y SKU»: abre la compra asistida en ese paso y limpia la dirección.
  useEffect(() => {
    if (parte === 'hitos') return;
    const url = new URL(window.location.href);
    const pedido = url.searchParams.get('oc');
    if (pedido !== 'revisar' && pedido !== 'proveedores') return;
    setRevisandoOc(pedido === 'revisar' ? 'oc' : 'proveedores');
    url.searchParams.delete('oc');
    window.history.replaceState(window.history.state, '', url);
  }, [parte]);
  // Productos marcados para cada orden (por proveedor). Si el proveedor no está aquí, se usan los aprobados.
  const [seleccion, setSeleccion] = useState<Record<string, number[]>>({});

  const [estadoProveedorObuma, setEstadoProveedorObuma] = useState<EstadoProveedorObuma>('idle');
  // ¿Cada proveedor ya existe en Obuma? Se consulta apenas se ve la lista (pedido 14-oct-2026: que se vea de entrada si falta crear el proveedor).
  const [estadoProvs, setEstadoProvs] = useState<Record<string, EstadoProveedorObuma>>({});
  const [rutEscrito, setRutEscrito] = useState<Record<string, string>>({});   // proveedor → RUT que se está escribiendo (proveedor sin RUT)
  const [buscandoRut, setBuscandoRut] = useState<string | null>(null);
  const [modalProveedorAbierto, setModalProveedorAbierto] = useState(false);
  const [provInicial, setProvInicial] = useState<Partial<FormProveedor>>({});
  const [ocModificando, setOcModificando] = useState<{ obumaCompraOcId: string; folio: string | null; proveedor: string } | null>(null);
  const [ocSincronizando, setOcSincronizando] = useState<string | null>(null);
  const [ocAgregando, setOcAgregando] = useState<string | null>(null);
  const [ocEliminando, setOcEliminando] = useState<{ ocId: string; folio: string | null; proveedor: string; productoIds: number[] } | null>(null);
  const [trayendo, setTrayendo] = useState(false);
  const sincronizarOc = async (ocId: string) => {
    setOcSincronizando(ocId);
    try {
      const res = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/modificar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ocId, sincronizar: true }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo actualizar');
      toast.success(data.cambio ? 'Orden actualizada con lo de Obuma' : 'La orden ya estaba al día', `OC ${data.folio ?? ''}: ${data.lineas} línea(s), total ${fmtCLP(data.total)}.`);
      void cargar();
    } catch (e: any) { toast.error('No se pudo actualizar la orden', e.message); } finally { setOcSincronizando(null); }
  };

  // Una sola OC por proveedor: los productos que quedaron sin OC se SUMAN a la que ya existe (Obuma: comprasOc.update; el servidor arma las líneas desde la compra elegida).
  const agregarAOc = async (ocId: string, productoIds: number[], proveedor: string) => {
    setOcAgregando(proveedor);
    try {
      const res = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/modificar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ocId, agregarProductos: productoIds }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo agregar a la orden');
      toast.success('Productos agregados a la orden', `OC ${data.folio ?? ''}: +${data.agregados} producto(s), total ${fmtCLP(data.total)}.`);
      void cargar();
    } catch (e: any) { toast.error('No se pudo agregar a la orden', e.message); } finally { setOcAgregando(null); }
  };

  const cargar = useCallback(async () => {
    try {
      const [dApr, dRep, dOC]: any[] = await Promise.all([
        fetchJsonReintento(`/api/compras/${negocioId}/aprobaciones`), fetchJsonReintento(`/api/compras/${negocioId}/reparto`),
        fetchJsonReintento(`/api/compras/${negocioId}/orden-compra-obuma`),
      ]);
      const compraAprobada = dApr.success && ['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(dApr.compra?.estado);
      setCompraOk(!!compraAprobada);
      if (dApr.success) setAprob({ compraEstado: dApr.compra?.estado ?? null, margenEstado: dApr.margen?.estado ?? null, margen: dApr.margenActual ?? null });
      // Una compra rápida aprobada por el jefe de ventas también abre esta sección (solo para esos productos), aunque la compra completa no esté aprobada.
      setVisible(!!compraAprobada || (dOC.success && (dOC.proveedores || []).some((pv: any) => (pv.items || []).some((it: any) => it.compraRapida || it.estadoLinea === 'APROBADA'))));
      // Control de gasto: la OC real en Obuma exige AMBAS compuertas (ver compras-oc-obuma.ts) —
      // se avisa acá ANTES de que la persona llene todo el formulario y recién ahí se entere.
      setMargenAprobado(dApr.success && ['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(dApr.margen?.estado));
      if (dRep.success) { setReparto(dRep.reparto); setRespaldos(dRep.respaldos || []); }
      if (dOC.success) { setProveedoresOC(dOC.proveedores || []); setCentroCosto(dOC.centroCosto || null); setCentrosCosto(dOC.centrosCosto || []); setCentroElegido(prev => prev || dOC.centroCosto?.id || ''); setMonedasObuma(dOC.monedas || []); setTiposCambioHoy(dOC.tiposCambioHoy || {}); }
    } catch (e: any) {
      toast.error('No se pudo cargar el proceso administrativo', e.message);
    } finally {
      setLoading(false);
    }
  }, [negocioId]);

  useEffect(() => { cargar(); }, [cargar]);

  // Las dos partes de la pantalla («oc» y «hitos») son instancias aparte: un pago registrado en una
  // avisa a la otra con el evento 'compras-pagos-oc' para que se recargue.
  const cargarPagos = useCallback(async () => {
    try {
      const d: any = await fetchJsonReintento(`/api/compras/${negocioId}/pagos-oc`);
      if (d.success) { setPagosOc(d.pagos || []); setOcsObuma(d.ocs || []); setComoGasto(d.comoGasto || []); }
    } catch { /* sin pagos a la vista: no bloquea el resto de la sección */ }
  }, [negocioId]);
  useEffect(() => {
    void cargarPagos();
    const recargar = () => { void cargarPagos(); };
    window.addEventListener('compras-pagos-oc', recargar);
    return () => window.removeEventListener('compras-pagos-oc', recargar);
  }, [cargarPagos]);
  // El proyecto de Obuma se vincula o cambia desde la cabecera (ProyectoObumaFila): se vuelve a leer aquí.
  useEffect(() => {
    const releer = () => { void cargar(); };
    window.addEventListener('compras-proyecto-obuma', releer);
    return () => window.removeEventListener('compras-proyecto-obuma', releer);
  }, [cargar]);
  useEffect(() => {
    fetchJsonReintento(`/api/compras/${negocioId}/proyecto-obuma`)
      .then((d: any) => setProyectos(d.success ? d.proyectos || [] : []))
      .catch(() => setProyectos([]));
  }, [negocioId, parte]);

  const verificarTodosProveedores = useCallback(async (lista: ProveedorOC[]) => {
    setEstadoProvs(Object.fromEntries(lista.map(p => [p.proveedorNombre, p.proveedorRut ? 'cargando' : p.proveedorObumaId ? 'existe' : 'sin_rut'])) as Record<string, EstadoProveedorObuma>);   // extranjero sin RUT pero vinculado a Obuma: puede emitir
    await Promise.all(lista.filter(p => p.proveedorRut).map(async p => {
      let e: EstadoProveedorObuma = 'error';
      try {
        const d = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/proveedor?rut=${encodeURIComponent(p.proveedorRut!)}&nombre=${encodeURIComponent(p.proveedorNombre)}`).then(r => r.json());
        if (d.success) e = d.existe ? 'existe' : 'no_existe';
      } catch { /* queda «error»: sin respuesta no se sabe si existe */ }
      setEstadoProvs(prev => ({ ...prev, [p.proveedorNombre]: e }));
    }));
  }, [negocioId]);
  useEffect(() => {
    if (parte === 'hitos' || !visible || proveedoresOC.length === 0) return;
    void verificarTodosProveedores(proveedoresOC.filter(p => !p.yaCreada && !p.ocRealObuma));
  }, [visible, parte, proveedoresOC.length, verificarTodosProveedores]);   // eslint-disable-line react-hooks/exhaustive-deps

  const cargarFormasPago = async () => {
    if (formasPago.length || cargandoFormasPago) return;
    setCargandoFormasPago(true);
    try {
      const res = await fetch('/api/compras/obuma-formas-pago');
      const data = await res.json();
      if (data.success) setFormasPago(data.formas || []);
    } catch { /* el selector queda vacío — no bloquea el resto */ }
    finally { setCargandoFormasPago(false); }
  };

  // Verificar (nunca crear a ciegas) al proveedor en Obuma por RUT — pedido explícito: la creación
  // solo pasa si la persona la confirma a mano en el modal, ver crearProveedorObuma().
  const verificarProveedor = async (rut: string | null, nombre: string) => {
    if (!rut) { setEstadoProveedorObuma('sin_rut'); return; }
    setEstadoProveedorObuma('cargando');
    try {
      const res = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/proveedor?rut=${encodeURIComponent(rut)}&nombre=${encodeURIComponent(nombre)}`);
      const data = await res.json();
      setEstadoProveedorObuma(!data.success ? 'error' : data.existe ? 'existe' : 'no_existe');
    } catch {
      setEstadoProveedorObuma('error');
    }
  };

  /** Proveedor sin RUT: se escribe aquí, se guarda y se busca en Obuma. Si no existe, se abre «Crear proveedor» ya con ese RUT. No bloquea la orden. */
  const guardarRutYBuscar = async (p: ProveedorOC, extranjero?: { obumaId: string }) => {
    const rut = extranjero ? '55.555.555-5' : (rutEscrito[p.proveedorNombre] || '').trim();
    if (!rut) { toast.error('Escribe el RUT del proveedor', ''); return; }
    setBuscandoRut(p.proveedorNombre);
    try {
      const res = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/proveedor`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proveedorNombre: p.proveedorNombre, rut, ...extranjero }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar el RUT');
      setEstadoProvs(prev => ({ ...prev, [data.nombre || p.proveedorNombre]: data.existe ? 'existe' : 'no_existe' }));
      if (proveedoresOC.some(x => claveDe(x) === ocAbierta && x.proveedorNombre === p.proveedorNombre)) setEstadoProveedorObuma(data.existe ? 'existe' : 'no_existe');
      toast.success(data.existe ? 'Proveedor encontrado en Obuma' : 'RUT guardado: el proveedor no está en Obuma todavía', data.existe ? `Se llama «${data.nombre}» en Obuma: Licitank usará ese nombre. Ya puedes crear la orden.` : 'Puedes crearlo con el botón «Crear proveedor en Obuma».');
      await cargar();
      if (!data.existe && !extranjero) { setProvInicial({ rut: data.rut, razonSocial: p.proveedorNombre, giro: p.proveedorGiro || '', contacto: p.proveedorContacto || '', direccion: p.proveedorDireccion || '', comuna: p.proveedorComuna || '', telefono: p.proveedorTelefono || '', email: p.proveedorEmail || '' }); setModalProveedorAbierto(true); }
    } catch (e: any) { toast.error('No se pudo guardar el RUT', e.message); } finally { setBuscandoRut(null); }
  };

  const abrirOC = (p: ProveedorOC) => {
    setOcAbierta(claveDe(p)); setFormaPagoId(''); setIncluirFlete(!!p.fleteSugerido); setFleteMonto(p.fleteSugerido ? String(Math.round(p.fleteSugerido)) : ''); setConfirmadoOC(false); setConfirmadoPeseADuplicado(false); setObservacionOc('');
    const monedaCot = p.monedaCotizacion ? monedasObuma.find(m => m.codigo === p.monedaCotizacion) : undefined;
    setOcInternacional(!!monedaCot); setMonedaOcId(monedaCot?.id ?? '');
    const tcInicial = p.tipoCambioCotizacion ?? (monedaCot ? tiposCambioHoy[monedaCot.codigo] : undefined);
    setTipoCambioOc(tcInicial ? String(tcInicial) : '');
    setEstadoProveedorObuma('idle');
    cargarFormasPago();
    verificarProveedor(p.proveedorRut, p.proveedorNombre);
  };

  const abrirModalProveedor = (p: ProveedorOC) => {
    setProvInicial({
      rut: p.proveedorRut || '', razonSocial: p.proveedorNombre,
      giro: p.proveedorGiro || '', contacto: p.proveedorContacto || '',
      direccion: p.proveedorDireccion || '', comuna: p.proveedorComuna || '',
      telefono: p.proveedorTelefono || '', email: p.proveedorEmail || '',
    });
    setModalProveedorAbierto(true);
  };

  const crearOC = async (proveedorNombre: string, hayDuplicado: boolean, productoIds: number[], deCotizacion: boolean) => {
    if (!formaPagoId) { toast.error('Falta la forma de pago', 'Elige una antes de crear la orden.'); return; }
    if (!fechaEntrega || !metodoDespacho) { toast.error('Faltan datos de entrega', 'Elige la fecha de entrega y el método de despacho.'); return; }
    if (incluirFlete && !fleteMonto.trim()) { toast.error('Falta el monto del flete', ''); return; }
    if (ocInternacional && (!monedaOcId || !(tcNumero(tipoCambioOc) > 0))) { toast.error('Faltan datos de la OC internacional', 'Elige la moneda y escribe el tipo de cambio.'); return; }
    if (!confirmadoOC) { toast.error('Falta confirmar', 'Revisa los datos y marca la casilla de confirmación.'); return; }
    if (hayDuplicado && !confirmadoPeseADuplicado) { toast.error('Falta confirmar el posible duplicado', 'Revisa la OC real que encontramos antes de seguir.'); return; }
    setCreandoOC(proveedorNombre);
    try {
      const res = await fetch(`/api/compras/${negocioId}/orden-compra-obuma`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proveedorNombre, porCotizacion: deCotizacion || undefined, formaPagoId, incluirFlete, fleteMonto: incluirFlete ? fleteMonto : null, productoIds, centroCostoId: centroElegido || undefined,
          fechaEntrega, metodoDespacho, concepto: conceptoOc, observacion: observacionOc.trim() || undefined,
          internacional: ocInternacional, monedaId: ocInternacional ? monedaOcId : undefined, tipoCambio: ocInternacional ? tipoCambioOc : undefined,
          confirmarPeseADuplicado: hayDuplicado ? confirmadoPeseADuplicado : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo crear');
      toast.success('Orden de compra creada en Obuma', `Folio ${data.folio ?? data.obumaCompraOcId} — ${data.monedaCodigo && data.monedaCodigo !== 'CLP' ? `${data.monedaCodigo} ${fmtMoneda(data.totalMoneda)} (≈ ${fmtCLP(data.total)})` : fmtCLP(data.total)}`);
      if (data.advertencia) toast.error('Revisa el proveedor de la OC en Obuma', data.advertencia);
      setOcAbierta(null);
      await cargar();
    } catch (e: any) {
      toast.error('No se pudo crear la orden de compra', e.message);
    } finally {
      setCreandoOC(null);
    }
  };

  const alternar = async (hito: Hito, activo: boolean, extra?: Record<string, any>) => {
    setGuardando(hito);
    try {
      const res = await fetch(`/api/compras/${negocioId}/reparto`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hito, activo, ...extra }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo actualizar');
      setReparto(data.reparto);
      if (data.respaldos) setRespaldos(data.respaldos);
      recargarCompartido(); // mueve el badge de "Compra, Importación y Logística" en el stepper
    } catch (e: any) {
      toast.error('No se pudo actualizar', e.message);
    } finally {
      setGuardando(null);
    }
  };

  // Respaldo por hito (pedido explícito, 14-sep-2026) — se abre un mini-formulario ANTES de marcar
  // un hito pendiente: nota obligatoria, archivo opcional. Deshacer (hito ya marcado o "no aplica")
  // sigue siendo un solo clic, mismo criterio de siempre ("por si se marcó por error").
  const abrirRespaldo = (hito: Hito, noAplica: boolean) => {
    setHitoAbierto(hito); setModoNoAplica(noAplica); setNotaHito(''); setArchivoHito(null);
  };
  const cerrarRespaldo = () => { setHitoAbierto(null); setModoNoAplica(false); setNotaHito(''); setArchivoHito(null); };

  const guardarRespaldo = async () => {
    if (!hitoAbierto) return;
    if (!notaHito.trim()) { toast.error('Falta la nota', modoNoAplica ? 'Explica por qué este hito no aplica.' : 'Deja una nota de respaldo.'); return; }
    setGuardandoRespaldo(true);
    try {
      let res: Response;
      if (archivoHito) {
        const fd = new FormData();
        fd.set('hito', hitoAbierto);
        fd.set(modoNoAplica ? 'noAplica' : 'activo', 'true');
        fd.set('nota', notaHito.trim());
        fd.set('file', archivoHito);
        res = await fetch(`/api/compras/${negocioId}/reparto`, { method: 'PATCH', body: fd });
      } else {
        res = await fetch(`/api/compras/${negocioId}/reparto`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hito: hitoAbierto, [modoNoAplica ? 'noAplica' : 'activo']: true, nota: notaHito.trim() }),
        });
      }
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar');
      setReparto(data.reparto); setRespaldos(data.respaldos || []);
      recargarCompartido();
      toast.success(modoNoAplica ? 'Marcado como no aplica' : 'Hito marcado con respaldo');
      cerrarRespaldo();
    } catch (e: any) {
      toast.error('No se pudo guardar el respaldo', e.message);
    } finally {
      setGuardandoRespaldo(false);
    }
  };

  const abrirPago = (folio: string) => {
    const oc = ocsObuma.find(o => o.folio === folio);
    const pagos = pagosOc.filter(x => x.ocFolio === folio);
    const pagado = pagos.reduce((s, x) => s + x.monto, 0);
    setPagoAbierto(folio);
    setPagoTipo(pagos.length ? 'SALDO' : 'PAGO_TOTAL');
    setPagoMonto(oc?.total ? String(Math.max(0, Math.round(oc.total - pagado))) : '');
    setPagoFecha(new Date().toLocaleDateString('sv-SE')); // AAAA-MM-DD en hora local
    setPagoNota(''); setPagoArchivos([]);
  };

  const guardarPago = async (proveedorNombre: string, folio: string) => {
    if (pagoArchivos.length === 0) { toast.error('Falta el comprobante', 'Adjunta el comprobante de la transferencia o del pago.'); return; }
    if (!(parsearMontoCL(pagoMonto) && parsearMontoCL(pagoMonto)! > 0)) { toast.error('Falta el monto', ''); return; }
    setGuardandoPago(true);
    try {
      const fd = new FormData();
      fd.set('ocFolio', folio); fd.set('proveedorNombre', proveedorNombre); fd.set('tipo', pagoTipo);
      fd.set('monto', pagoMonto); fd.set('fecha', pagoFecha); fd.set('nota', pagoNota.trim());
      for (const f of pagoArchivos) fd.append('file', f);
      const res = await fetch(`/api/compras/${negocioId}/pagos-oc`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar');
      setPagosOc(data.pagos || []); setPagoAbierto(null);
      window.dispatchEvent(new Event('compras-pagos-oc'));
      recargarCompartido();
      toast.success('Pago registrado', `OC ${folio} · ${fmtCLP(parsearMontoCL(pagoMonto))}`);
    } catch (e: any) {
      toast.error('No se pudo registrar el pago', e.message);
    } finally {
      setGuardandoPago(false);
    }
  };

  // Formulario de pago de una OC (la de un proveedor de Obuma o la propia de Comercial MP): mismo formulario para las dos.
  const formularioPago = (folio: string, nombre: string) => (
    <div className="mt-2.5 rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2.5 max-w-xl" data-testid={`oc-form-pago-${folio}`}>
      <p className="text-xs font-medium text-slate-800">Registrar pago de la OC {folio} · {nombre}</p>
      <div className="flex gap-4 flex-wrap">
        {TIPOS_PAGO.map(t => (
          <label key={t.key} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
            <input type="radio" name={`tipo-${folio}`} checked={pagoTipo === t.key} onChange={() => setPagoTipo(t.key)} className="accent-teal-700" />{t.label}
          </label>
        ))}
      </div>
      <p className="text-[11px] text-slate-500">{TIPOS_PAGO.find(t => t.key === pagoTipo)?.ayuda}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[11px] text-slate-500">Monto pagado (con IVA)
          <input value={pagoMonto} onChange={e => setPagoMonto(e.target.value)} inputMode="numeric"
            className="mt-0.5 block w-full text-xs text-slate-800 border border-slate-300 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-600 bg-white" />
        </label>
        <label className="text-[11px] text-slate-500">Fecha del pago
          <input type="date" value={pagoFecha} onChange={e => setPagoFecha(e.target.value)}
            className="mt-0.5 block w-full text-xs text-slate-800 border border-slate-300 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-600 bg-white" />
        </label>
      </div>
      <div className="text-[11px] text-slate-500">
        <label className="block">Comprobantes del pago (al menos uno; puedes agregar varios)
          {/* Cada selección se suma a la lista; value='' deja volver a elegir el mismo archivo. */}
          <input type="file" multiple accept="application/pdf,image/*"
            onChange={e => { const nuevos = Array.from(e.target.files ?? []); setPagoArchivos(prev => [...prev, ...nuevos]); e.target.value = ''; }}
            className="mt-0.5 block text-xs text-transparent file:mr-2 file:text-xs file:font-medium file:text-teal-800 file:bg-teal-50 file:border-0 file:rounded-lg file:px-2.5 file:py-1" />
        </label>
        {pagoArchivos.length > 0 && (
          <ul className="mt-1.5 space-y-1">
            {pagoArchivos.map((f, i) => (
              <li key={i} className="flex items-center gap-1.5 text-xs text-slate-700">
                <Paperclip size={11} className="text-slate-400 shrink-0" />
                <span className="truncate">{f.name}</span>
                <button type="button" onClick={() => setPagoArchivos(prev => prev.filter((_, j) => j !== i))}
                  className="ml-auto text-[11px] text-slate-400 hover:text-red-600">Quitar</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <label className="block text-[11px] text-slate-500">Nota (opcional)
        <input value={pagoNota} onChange={e => setPagoNota(e.target.value)} placeholder="Ej: transferencia N° 123 desde la cuenta Santander"
          className="mt-0.5 block w-full text-xs text-slate-800 border border-slate-300 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-600 bg-white" />
      </label>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => guardarPago(nombre, folio)} disabled={guardandoPago}
          className="text-[12px] font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5">
          {guardandoPago && <Loader2 size={12} className="animate-spin" />} Guardar pago
        </button>
        <button type="button" onClick={() => setPagoAbierto(null)} className="text-[12px] font-medium text-slate-500 hover:text-slate-800">Cancelar</button>
      </div>
    </div>
  );

  const quitarPago = async (pago: PagoOc) => {
    if (!window.confirm(`¿Quitar el pago de ${fmtCLP(pago.monto)} de la OC ${pago.ocFolio}? Úsalo solo si se registró por error.`)) return;
    try {
      const res = await fetch(`/api/compras/${negocioId}/pagos-oc?id=${pago.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo quitar');
      setPagosOc(data.pagos || []);
      window.dispatchEvent(new Event('compras-pagos-oc'));
      recargarCompartido();
    } catch (e: any) {
      toast.error('No se pudo quitar el pago', e.message);
    }
  };

  const vincularProyecto = () => {
    const pr = proyectos?.find(x => String(x.folio) === proyectoElegido);
    if (!pr) return;
    void alternar('carpetaProyectoCreada', true, { carpetaProyectoId: String(pr.folio), nota: `Vinculado al proyecto N° ${pr.folio} de Obuma${pr.nombre ? ` — ${pr.nombre}` : ''}.` });
  };

  const verOc = async () => {
    setVerOcAbierto(true);
    if (ordenesVista.length) return; // ya cargadas — no repetir la consulta en vivo por cada abierta/cerrada
    setCargandoVerOc(true);
    try {
      const res = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/detalle`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo cargar');
      setOrdenesVista(data.ordenes || []);
    } catch (e: any) {
      toast.error('No se pudo cargar la orden de compra', e.message);
      setVerOcAbierto(false);
    } finally {
      setCargandoVerOc(false);
    }
  };

  if (loading) return <p className="text-[12.5px] text-zinc-400 px-1">Cargando…</p>;
  if (!reparto) return (
    <div className="text-[13px] text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 flex items-center gap-3 flex-wrap">
      <span className="flex-1 min-w-[220px]"><b className="text-zinc-800">No se pudo cargar esta sección.</b> Suele ser un fallo momentáneo de conexión; no significa que falte algo por hacer.</span>
      <button type="button" onClick={() => { setLoading(true); void cargar(); }} className="text-[12.5px] font-semibold text-teal-700 hover:text-teal-900">Reintentar</button>
    </div>
  );
  // Selección de productos de una orden: lo marcado a mano, o por defecto lo aprobado (nunca lo rechazado).
  // Sin las dos compuertas de la compra, por defecto solo entran las compras rápidas aprobadas (lo único que se puede emitir antes).
  const compuertasOk = compraOk && margenAprobado;
  // Con una OC ya hecha en Obuma que solo cubre parte de los productos, por defecto se marca lo que le falta (enOcObuma === false).
  const rutComp = (v: string | null | undefined) => String(v || '').replace(/[^0-9kK]/g, '').toUpperCase();
  const idsSel = (p: ProveedorOC): number[] => seleccion[claveDe(p)] ?? idsPorDefecto(p, { compuertasOk, deCotizacion: esDeCotizacion(p) });
  // ¿Se puede emitir esta orden? Con las dos compuertas, siempre; si no, solo si TODO lo marcado es compra rápida aprobada.
  // Además hace falta el proyecto de Obuma vinculado (dueño, 30-nov-2026): así toda OC nace en su proyecto (el servidor también lo exige).
  const proyectoOk = !!reparto.carpetaProyectoCreadaAt;
  const puedeEmitirOC = (p: ProveedorOC) => proyectoOk && (esDeCotizacion(p)
    ? idsSel(p).length > 0 && !motivoCot(p, idsSel(p))
    : compuertasOk || (idsSel(p).length > 0 && idsSel(p).every(id => p.items.find(it => it.productoId === id)?.compraRapida)));
  // Lo marcado que aún no tiene SKU de Obuma: no se puede emitir (el servidor también lo rechaza).
  const marcadosSinSku = (p: ProveedorOC) => p.items.filter(it => idsSel(p).includes(it.productoId) && !it.obumaProductoId && !it.obumaCodigoComercial);
  // Productos DISTINTOS marcados con el mismo SKU: se avisa (no bloquea), porque al editar esa OC en la web de Obuma queda una sola línea (296).
  const skuRepetidos = (p: ProveedorOC) => {
    const porSku = new Map<string, Set<number>>();
    for (const it of p.items.filter(x => idsSel(p).includes(x.productoId))) {
      const sku = it.obumaCodigoComercial || it.obumaProductoId;
      if (sku && !/^d{1,4}$/.test(sku)) porSku.set(sku, (porSku.get(sku) ?? new Set()).add(it.productoId));
    }
    return [...porSku].filter(([, ids]) => ids.size > 1).map(([sku]) => sku);
  };
  // ¿Lo marcado repite algo que la OC de Obuma ya trae? Si solo va lo que a esa OC le falta, no es duplicado.
  const ocRealDuplica = (p: ProveedorOC) => repiteOcDeObuma(p, idsSel(p));
  const subtotalSel = (p: ProveedorOC) => p.items.filter(it => idsSel(p).includes(it.productoId)).reduce((s, it) => s + it.subtotal, 0);
  // Las OC de un proveedor (la hecha en Obuma y/o la emitida desde Licitank), para mostrarlas rotuladas.
  const ocsDe = (p: ProveedorOC) => [
    ...(p.ocRealObuma ? [{ folio: p.ocRealObuma.folios.join(', '), origen: 'Hecha en Obuma', estado: p.ocRealObuma.estados.join(' / '), monto: p.ocRealObuma.totalNeto, montoNota: 'neto' }] : []),
    ...(p.yaCreada ? [{ folio: p.yaCreada.folio ?? p.yaCreada.obumaCompraOcId, origen: p.ocRealObuma ? 'Emitida desde Licitank (adicional)' : 'Emitida desde Licitank', estado: p.yaCreada.estado || 'Emitida', monto: p.yaCreada.total, montoNota: 'con IVA', creadoPor: p.yaCreada.creadoPor ?? null }] : []),
  ];
  const foliosDe = (p: ProveedorOC) => [...(p.ocRealObuma?.folios ?? []), ...(p.yaCreada ? [p.yaCreada.folio ?? p.yaCreada.obumaCompraOcId] : [])];
  // Semáforo: 0 = falta crear la OC, 1 = tiene OC pero falta factura o pago, 2 = todo al día. Se ordena en ese orden y 0/1 van en naranjo, 2 en verde.
  const nivelProv = (p: ProveedorOC): 0 | 1 | 2 => {
    const folios = foliosDe(p);
    if (folios.length === 0) return 0;
    const completo = folios.every(f => {
      const oc = ocsObuma.find(o => o.folio === f);
      if (/anulad/i.test(oc?.estado || '')) return true;
      const conFactura = !!oc?.facturas.length || /factur/i.test(oc?.estado || '');
      const anulada = !!oc?.facturas.length && oc.facturas.every(x => x.anulada);
      return anulada || (conFactura && estadoPagoOc(pagosOc.filter(x => x.ocFolio === f), oc).estado === 'PAGADA');
    });
    return completo ? 2 : 1;
  };
  const estadoTexto = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  const colorEstado = (s: string) => /anulad/i.test(s) ? '#94a3b8' : /factur/i.test(s) ? '#059669' : '#0f766e';
  const alternarItem = (p: ProveedorOC, id: number) => setSeleccion(prev => {
    const act = prev[claveDe(p)] ?? idsSel(p);
    return { ...prev, [claveDe(p)]: act.includes(id) ? act.filter(x => x !== id) : [...act, id] };
  });
  // Lo recién hecho directo en Obuma (proyecto u orden), sin esperar la pasada automática.
  const traerDeObuma = async () => {
    setTrayendo(true);
    try {
      const r = await fetch(`/api/compras/${negocioId}/sincronizar-obuma?auto=1`, { method: 'POST' }).then(x => x.json());
      if (r.error) throw new Error(r.error);
      const d = await fetch(`/api/compras/${negocioId}/proyecto-obuma?fresco=1`).then(x => x.json());
      if (d.success) setProyectos(d.proyectos || []);
      await cargar();
      if (r.resumen?.aviso) toast.error('Obuma no se leyó completo', r.resumen.aviso);
      else toast.success('Traído de Obuma', 'Proyectos y órdenes de compra al día.');
    } catch (e: any) { toast.error('No se pudo traer de Obuma', e.message); }
    finally { setTrayendo(false); }
  };
  const botonTraer = puedeOperar && (
    <div className="flex justify-end">
      <Boton tamano="sm" onClick={() => void traerDeObuma()} disabled={trayendo} data-testid="traer-de-obuma"
        icono={trayendo ? <Loader2 size={14} className="animate-spin" /> : undefined}>{trayendo ? 'Trayendo…' : 'Traer de Obuma'}</Boton>
    </div>
  );
  // Tarjeta «Primero el proyecto de Obuma»: se ve desde el principio (también antes de aprobar la compra) y encima de las órdenes.
  const tarjetaProyecto = (
    <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3" data-testid="proyecto-obuma-primero">
      <p className="text-[13.5px] font-semibold text-amber-900">Primero el proyecto de Obuma</p>
      <p className="text-[12.5px] text-amber-900/80 mt-0.5">
        Toda compra de esta licitación va con su proyecto de Obuma (PR-…): así las órdenes, los gastos y las facturas quedan juntos desde el principio. Hasta vincularlo no se pueden emitir órdenes de compra.
        Si todavía no existe, créalo en Obuma (desde aquí no se puede), vuelve y aprieta «Traer de Obuma».
      </p>
      {puedeOperar ? (
        <div className="mt-2.5 flex items-center gap-2 flex-wrap">
          <select value={proyectoElegido} onChange={e => setProyectoElegido(e.target.value)} data-testid="proyecto-obuma-select-primero"
            className="min-w-0 w-full sm:w-[420px] text-xs border border-amber-300 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-600 bg-white">
            <option value="">{proyectos == null ? 'Cargando proyectos de Obuma…' : 'Elige el proyecto de Obuma…'}</option>
            {(proyectos ?? []).some(x => x.sugerido) && (
              <optgroup label="Mencionan esta licitación">
                {(proyectos ?? []).filter(x => x.sugerido).map(x => <option key={x.folio} value={x.folio}>N° {x.folio} · {x.nombre}{x.cliente ? ` · ${x.cliente}` : ''}</option>)}
              </optgroup>
            )}
            <optgroup label="Todos los proyectos">
              {(proyectos ?? []).filter(x => !x.sugerido).map(x => <option key={x.folio} value={x.folio}>N° {x.folio} · {x.nombre}{x.estado ? ` · ${x.estado}` : ''}</option>)}
            </optgroup>
          </select>
          <button type="button" onClick={vincularProyecto} disabled={!proyectoElegido || guardando === 'carpetaProyectoCreada'}
            className="text-[12px] font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-40 px-3 py-1.5 rounded-lg">Vincular</button>
          <a href="https://app.obuma.cl/obuma2.0/home.php" target="_blank" rel="noreferrer" className="text-[12px] font-medium text-teal-700 hover:text-teal-900">Crear el proyecto en Obuma ↗</a>
        </div>
      ) : (
        <p className="mt-2 text-[12px] text-amber-900/80">Lo vincula quien lleva esta compra.</p>
      )}
    </div>
  );
  // Órdenes con su factura y su «Registrar pago», para las que no tienen tarjeta de proveedor: las OC propias y las hechas directo en Obuma.
  const listaPagos = (ocs: OcObuma[], testid: string, deObuma: boolean, nombreDe: (oc: OcObuma) => string) => (
    <div className="rounded-lg border border-slate-200 divide-y divide-slate-100" data-testid={testid}>
      {ocs.map(oc => {
        const folio = oc.folio;
        const nombre = nombreDe(oc);
        // Todas sus facturas tienen nota de crédito en Obuma: no hay nada que pagar hasta que llegue una vigente.
        const anulada = oc.facturas.length > 0 && oc.facturas.every(x => x.anulada);
        const gasto = comoGasto.includes(folio) && !pagosOc.some(x => x.ocFolio === folio);
        const sinPago = gasto || (anulada && !pagosOc.some(x => x.ocFolio === folio));
        const pagos = pagosOc.filter(x => x.ocFolio === folio);
        const pago = estadoPagoOc(pagos, oc);
        const pagado = pago.pagado;
        const pagada = pago.estado === 'PAGADA';
        return (
          <div key={folio} className="px-3 py-2.5">
            <dl className="grid grid-cols-2 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_9rem] gap-x-4 gap-y-2">
              <div>
                <dt className="text-[11px] text-slate-500">{deObuma ? 'Orden' : 'Orden propia'}</dt>
                <dd className="mt-0.5 text-xs font-semibold tabular-nums text-slate-900">{aPago.casilla(folio)}OC {folio}</dd>
                <dd className="text-[11px] text-slate-500 break-words">{nombre}</dd>
                {deObuma && <dd className="text-[11px] text-slate-500">Hecha en Obuma{oc.fecha && ` el ${fechaCorta(oc.fecha)}`}</dd>}
                {deObuma && <dd><button type="button" onClick={() => setOcDocAbierta(folio)} data-testid={`oc-ver-${folio}`} className="text-[11.5px] font-medium text-teal-700 hover:text-teal-900">Ver OC</button></dd>}
              </div>
              <div>
                <dt className="text-[11px] text-slate-500">Factura del proveedor</dt>
                <dd className="mt-0.5 text-xs text-slate-700">
                  {oc.facturas.length ? oc.facturas.map(fa => (
                    <div key={fa.dteId} className="flex items-center gap-1.5 flex-wrap">
                      {fa.anulada ? conPunto('#dc2626', `N° ${fa.folio} · Anulada con nota de crédito`) : conPunto('#059669', `N° ${fa.folio}`)}
                      {fa.fecha && <span className="text-slate-500">{fechaCorta(fa.fecha)}</span>}
                      {fa.total != null && <span className="tabular-nums text-slate-500">{fmtCLP(fa.total)}</span>}
                      {fa.s3Link && (deObuma
                        ? <button type="button" onClick={() => setFacturaAbierta(fa.dteId)} data-testid={`factura-ver-${fa.folio}`} className="font-medium text-teal-700 hover:text-teal-900">Ver factura</button>
                        : <a href={fa.s3Link} target="_blank" rel="noopener noreferrer" className="font-medium text-teal-700 hover:text-teal-900">Ver factura</a>)}
                    </div>
                  )) : /factur/i.test(oc.estado || '') ? conPunto('#059669', 'Facturada en Obuma') : conPunto('#94a3b8', 'Todavía no factura')}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-500">Pago</dt>
                <dd className="mt-0.5 flex items-center gap-2 flex-wrap">
                  {sinPago ? conPunto('#94a3b8', gasto ? 'Anotada como gasto extra' : 'No se paga') : pagada ? conPunto('#059669', 'Pagada') : pago.estado === 'PARTE' ? conPunto('#d97706', `Pagada en parte: faltan ${fmtCLP(pago.falta)}`) : pagos.length ? conPunto('#d97706', pago.falta > TOLERANCIA_PAGO ? `Con abonos: faltan ${fmtCLP(pago.falta)}` : 'Con abonos') : conPunto('#94a3b8', 'Sin pagar')}
                  <span className="text-xs text-slate-500"><b className="tabular-nums text-slate-800">{fmtCLP(pagado)}</b>{oc.total != null && <> de {fmtCLP(oc.total)} con IVA</>}</span>
                </dd>
              </div>
              <div className="self-center flex flex-wrap gap-2 sm:flex-col sm:items-end">
                {pagoAbierto !== folio && aPago.boton(folio)}
                {aPago.puedePagar && !pagada && !anulada && !gasto && pagoAbierto !== folio && (
                  <button type="button" onClick={() => abrirPago(folio)} data-testid={`oc-registrar-pago-${folio}`}
                    className="text-[12px] font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 px-3 py-1.5 rounded-lg whitespace-nowrap">
                    Registrar pago
                  </button>
                )}
              </div>
            </dl>
            {pagos.length > 0 && (
              <ul className="mt-2 space-y-1">
                {pagos.map(x => (
                  <li key={x.id} className={`flex items-center gap-2 flex-wrap text-xs text-slate-600${x.archivoUrl?.startsWith('banco:') ? ' rounded-lg border border-linea bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900' : ''}`}>
                    <span className="font-medium text-slate-800">{TIPOS_PAGO.find(t => t.key === x.tipo)?.label}</span>
                    <b className="tabular-nums text-slate-900">{fmtCLP(x.monto)}</b>
                    <span>{fechaCorta(x.fecha)}</span>
                    {(x.adjuntos ?? [{ url: x.archivoUrl, nombre: x.archivoNombre }]).map((adj, i) => (
                      adj.url.startsWith("banco:") ? <DetallePagoBanco key={i} negocioId={negocioId} url={adj.url} /> : adj.url.startsWith('texto:') ? null : <a key={i} href={adj.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-teal-700 hover:text-teal-900">
                        <Paperclip size={11} /> {adj.nombre || 'comprobante'}
                      </a>
                    ))}
                    {x.nota && <span className="text-slate-500">· {x.nota}</span>}
                    {aPago.puedePagar && <button type="button" onClick={() => quitarPago(x)} className="ml-auto text-[11px] text-slate-400 hover:text-red-600">Quitar</button>}
                  </li>
                ))}
              </ul>
            )}
            {aPago.estado(folio)}
            {pagoAbierto === folio && formularioPago(folio, nombre)}
          </div>
        );
      })}
    </div>
  );
  // OC de Obuma que ninguna tarjeta muestra (compra hecha sin pasar por la aprobación de Licitank): igual se ven y se registra su pago (dueño, 28-dic-2026).
  const esPropia = (o: OcObuma) => /^MP-[0-9]{4}-[0-9]+$/.test(o.folio);
  const sinTarjeta = ocsSinTarjeta(ocsObuma.filter(o => !esPropia(o)), visible ? proveedoresOC.flatMap(foliosDe) : []);
  const bloqueSinTarjeta = parte !== 'hitos' && sinTarjeta.length > 0 && (
    <div className="bg-white rounded-xl border border-zinc-200 overflow-hidden" data-testid="oc-obuma-sin-tarjeta">
      <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-100">
        <p className="text-[14px] font-medium text-slate-800 flex items-center gap-1.5">
          <FileText size={15} /> Órdenes hechas directo en Obuma
          <span className="ml-1 text-xs font-semibold tabular-nums text-slate-500">{sinTarjeta.length}</span>
        </p>
        <p className="text-[12.5px] text-slate-500 mt-0.5">No están en la compra aprobada en Licitank.{!soloVePagos && ' Aquí las mandas a pago.'}</p>
      </div>
      <div className="p-3">{listaPagos(sinTarjeta, 'oc-pagos-obuma', true, oc => oc.proveedorNombre || 'Proveedor sin nombre')}</div>
    </div>
  );
  const visores = <>
    {aPago.modal}
    {ocEliminando && <EliminarOcPendienteModal negocioId={Number(negocioId)} {...ocEliminando} onCerrar={() => setOcEliminando(null)}
      onListo={() => { setOcEliminando(null); void cargar(); recargarCompartido(); }} />}
    {ocDocAbierta && <OrdenCompraVisor negocioId={negocioId} folio={ocDocAbierta} onCerrar={() => setOcDocAbierta(null)} />}
    {facturaAbierta && <FacturaVisor negocioId={negocioId} dteId={facturaAbierta} onCerrar={() => setFacturaAbierta(null)} />}
  </>;
  // El avance (pagos y facturas) también se cuenta sin aprobación si ya hay OC hechas en Obuma.
  if (!visible && (parte === 'oc' || sinTarjeta.length === 0)) return parte === 'oc'
    ? <div className="space-y-3">
      {visores}
      {botonTraer}
      {!proyectoOk && tarjetaProyecto}
      <div className="text-[13px] text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 flex items-center gap-3 flex-wrap">
        <span className="flex-1 min-w-[220px]"><b className="text-zinc-800">Aún no se pueden emitir órdenes de compra.</b> Primero el jefe de ventas debe aprobar la compra y el margen.</span>
        <button type="button" onClick={() => irAFase('aprobacion')} className="text-[12.5px] font-semibold text-teal-700 hover:text-teal-900">Ir a Aprobación y SKU →</button>
      </div>
      {puedeOperar && veBanco && sinTarjeta.length > 0 && <BuscarPagosBanco negocioId={Number(negocioId)} />}
      {bloqueSinTarjeta}
      {aPago.barra}
      </div>
    : <div className="text-[13px] text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3">
        <b className="text-zinc-800">Aún no hay nada que marcar.</b> El pago, la factura y la carpeta del proyecto aparecen cuando la compra está aprobada (después de «Aprobación y SKU»).
      </div>;

  return (
    <div className="space-y-3">
      {visores}
      {parte !== 'hitos' && botonTraer}
      {parte !== 'hitos' && !proyectoOk && tarjetaProyecto}
      {revisandoOc && <CompraAsistida negocioId={Number(negocioId)} puedeOperar={puedeOperar} inicial={revisandoOc} onCerrar={() => setRevisandoOc(null)} onCambio={() => { void cargar(); recargarCompartido(); }}
        oculta={x => esProveedorOcultado(x, ocultarProveedor) || (ocultarProductos.length > 0 && x.items.length > 0 && x.items.every(i => ocultarProductos.includes(i.productoId)))} />}
      {parte === 'oc' && proveedoresOC.length === 0 && (
        <p className="text-[12.5px] text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3">Todavía no hay una forma de comprar elegida: las órdenes de compra salen del escenario elegido en «Costeo y auditoría».</p>
      )}
      {parte !== 'hitos' && puedeOperar && veBanco && ocsObuma.length > 0 && <BuscarPagosBanco negocioId={Number(negocioId)} />}
      {parte !== 'hitos' && proveedoresOC.length > 0 && <SelectorAgrupar id="ordenes" valor={agrupar} onCambio={v => { setAgrupar(v); setSeleccion({}); setOcAbierta(null); }} />}
      {parte !== 'hitos' && proveedoresOC.length > 0 && (
        <div className="bg-white rounded-xl border border-zinc-200 overflow-hidden">
          <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-100">
            <p className="text-[14px] font-medium text-slate-800 flex items-center gap-1.5">
              <FileText size={15} /> Órdenes de compra a proveedores
              <span className="ml-1 text-xs font-semibold tabular-nums text-slate-500">{proveedoresOC.filter(p => p.yaCreada || p.ocRealObuma).length} de {proveedoresOC.length} emitidas</span>
            </p>
            {puedeOperar && proveedoresOC.some(p => !p.yaCreada && !p.ocRealObuma) && (
              <Boton variante="primario" tamano="sm" className="float-right ml-3" onClick={() => setRevisandoOc('oc')} data-testid="oc-revisar-todas">Revisar las OC</Boton>
            )}
            <p className="text-[12.5px] text-slate-500 mt-0.5">{porCot ? 'Una orden por cotización, con los productos que el jefe de ventas aprobó.' : 'Una orden por proveedor, con lo que le compramos.'} Para emitirla, el proveedor tiene que existir en Obuma: si no está, lo creas aquí mismo. La orden se crea de verdad en Obuma.</p>
          </div>
          {!porCot && !compuertasOk && proveedoresOC.some(pv => pv.items.some(it => it.compraRapida)) && (
            <p className="mx-4 mt-2 text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5" data-testid="oc-aviso-compra-rapida">
              ✔ Los productos con «compra rápida» ya los aprobó el jefe de ventas: puedes crear su proveedor en Obuma y emitir su orden de compra ya, sin esperar la aprobación de la compra completa.
            </p>
          )}
          {!porCot && !compuertasOk && !proveedoresOC.some(pv => pv.items.some(it => it.compraRapida)) && (
            <p className="mx-4 mt-2 text-[10.5px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              Falta aprobar la compra y el margen — control de gasto: no se puede emitir dinero real en Obuma sin los dos hitos aprobados. Solo se pueden emitir antes las compras rápidas aprobadas por el jefe de ventas.
            </p>
          )}
          <div className="p-3 mt-3 space-y-3 bg-slate-50/70 border-t border-slate-100">
            {[...proveedoresOC].sort((a, b) => nivelProv(a) - nivelProv(b)).map(p => {
              const nivel = nivelProv(p);
              const previewFlete = incluirFlete ? parsearMontoCL(fleteMonto) : null;
              const total = subtotalSel(p) + (ocAbierta === claveDe(p) && !p.yaCreada && previewFlete ? previewFlete : 0);
              const ocs = ocsDe(p);
              return (
                <div key={`${claveDe(p)}#${p.yaCreada?.obumaCompraOcId ?? 'pendiente'}`} data-nivel={nivel} className={`rounded-xl border shadow-sm px-4 py-3 ${nivel === 2 ? 'bg-emerald-50 border-emerald-200' : 'bg-orange-50 border-orange-200'}`}>
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-[220px] sm:w-80 flex-shrink-0">
                      <p className="text-[13.5px] font-medium text-slate-900">{porCot && p.cotizacion ? `Cotización ${p.cotizacion.numero} · ` : ''}{p.proveedorNombre}</p>
                      <p className="text-[11px] text-slate-500">{p.proveedorRut && <>RUT {p.proveedorRut} · </>}{p.yaCreada || p.ocRealObuma ? p.lineasOc ? `${p.lineasOc.length} línea(s) en la orden` : `${p.items.length} producto(s)` : `${idsSel(p).length} de ${p.items.length} productos en la orden`}</p>
                    </div>
                    {/* La OC de este proveedor, rotulada: número, estado, origen y monto. */}
                    <dl className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1.5 min-w-[320px]">
                      <div>
                        <dt className="text-[11px] text-slate-500">Orden de compra</dt>
                        <dd className="mt-0.5">{ocs.length ? ocs.map(o => <div key={o.folio} className="text-[15px] font-semibold tabular-nums text-slate-900 leading-tight">OC {o.folio}</div>) : <span className="text-xs font-medium text-amber-700">Sin emitir</span>}</dd>
                      </div>
                      {ocs.length > 0 && (<>
                        <div>
                          <dt className="text-[11px] text-slate-500">Estado</dt>
                          <dd className="mt-0.5">{ocs.map(o => (
                            <div key={o.folio} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap"><span aria-hidden style={{ backgroundColor: colorEstado(o.estado) }} className="w-1.5 h-1.5 rounded-full flex-shrink-0" />{estadoTexto(o.estado)}</div>
                          ))}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Origen</dt>
                          <dd className="mt-0.5">{ocs.map(o => <div key={o.folio} className="text-xs text-slate-700">{o.origen}{(o as any).creadoPor && <span className="block text-[11px] text-slate-500">Creada por <b className="font-semibold text-slate-800">{(o as any).creadoPor}</b></span>}</div>)}</dd>
                        </div>
                      </>)}
                      <div>
                        <dt className="text-[11px] text-slate-500">Monto</dt>
                        <dd className="mt-0.5">{ocs.length
                          ? ocs.map(o => <div key={o.folio} className="text-xs whitespace-nowrap"><b className="tabular-nums text-slate-900">{fmtCLP(o.monto)}</b> <span className="text-slate-500">{o.montoNota}</span></div>)
                          : <div className="text-xs whitespace-nowrap"><b className="tabular-nums text-slate-900">{fmtCLP(subtotalSel(p))}</b> <span className="text-slate-500">neto</span></div>}</dd>
                      </div>
                    </dl>
                    <div className="sm:min-w-[10rem] flex justify-end items-center gap-2 self-center">
                    {p.yaCreada && puedeOperar && (
                      <button onClick={() => void sincronizarOc(p.yaCreada!.obumaCompraOcId)} disabled={ocSincronizando === p.yaCreada.obumaCompraOcId}
                        title="Si cambiaron esta orden directo en Obuma, trae esos cambios a Licitank"
                        className="self-center text-[12.5px] font-medium text-slate-600 hover:text-teal-700 disabled:opacity-50 whitespace-nowrap">
                        {ocSincronizando === p.yaCreada.obumaCompraOcId ? 'Actualizando…' : 'Actualizar desde Obuma'}
                      </button>
                    )}
                    {p.yaCreada && puedeOperar && (
                      <button onClick={() => setOcModificando({ obumaCompraOcId: p.yaCreada!.obumaCompraOcId, folio: p.yaCreada!.folio, proveedor: p.proveedorNombre })}
                        data-testid={`oc-modificar-${p.yaCreada.folio ?? p.yaCreada.obumaCompraOcId}`}
                        title="Cambiar cantidades, precios, descripciones, entrega o despacho de esta orden en Obuma"
                        className="self-center text-[12.5px] font-semibold text-teal-700 hover:text-teal-800 border border-teal-200 hover:bg-teal-50 px-3 py-1.5 rounded-lg whitespace-nowrap">
                        Modificar OC
                      </button>
                    )}
                    {p.ocRealObuma && !p.yaCreada && puedeOperar && ocAbierta !== claveDe(p) ? (
                      <button onClick={() => abrirOC(p)} disabled={!puedeEmitirOC(p)} data-testid={`oc-crear-otra-${p.proveedorNombre}`}
                        title="Ya hay una OC de este proveedor en Obuma. Esto crea OTRA orden aparte (compra adicional o de prueba)."
                        className="self-center text-[12px] font-medium text-slate-500 hover:text-teal-700 disabled:opacity-40 whitespace-nowrap">
                        {p.items.some(it => it.enOcObuma === false) ? `Crear OC de lo que falta (${p.items.filter(it => it.enOcObuma === false).length})` : '+ Otra orden adicional'}
                      </button>
                    ) : !p.yaCreada && !p.ocRealObuma && puedeOperar && ocAbierta !== claveDe(p) ? (
                      <div className="self-center flex-shrink-0 flex items-center gap-2">
                        {p.posibleDuplicadoObuma && (
                          <span title={`Posible OC real ya existente: ${p.posibleDuplicadoObuma.referencia}`}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
                            <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-red-600" />Posible duplicado
                          </span>
                        )}
                        {(() => {
                          const ocExistente = proveedoresOC.find(q => q.yaCreada && q !== p && ((rutComp(q.proveedorRut) && rutComp(q.proveedorRut) === rutComp(p.proveedorRut)) || q.proveedorNombre.trim().toUpperCase() === p.proveedorNombre.trim().toUpperCase()));
                          if (!ocExistente) return null;
                          return (<>
                            <button type="button" onClick={() => setOcEliminando({ ocId: ocExistente.yaCreada!.obumaCompraOcId, folio: ocExistente.yaCreada!.folio, proveedor: p.proveedorNombre, productoIds: p.items.map(it => it.productoId) })}
                              data-testid={`oc-eliminar-pendiente-${p.proveedorNombre}`}
                              title={`Saca esta orden pendiente porque sus productos ya se compraron en la OC ${ocExistente.yaCreada!.folio ?? ''}`}
                              className="text-[12.5px] font-semibold text-red-700 border border-red-200 hover:bg-red-50 px-3.5 py-2 rounded-lg whitespace-nowrap">
                              Eliminar
                            </button>
                            {!porCot && <button onClick={() => void agregarAOc(ocExistente.yaCreada!.obumaCompraOcId, idsSel(p), p.proveedorNombre)} disabled={idsSel(p).length === 0 || !puedeEmitirOC(p) || ocAgregando === p.proveedorNombre}
                              data-testid={`oc-agregar-${ocExistente.yaCreada!.folio ?? ocExistente.yaCreada!.obumaCompraOcId}`}
                              title="Este proveedor ya tiene una orden: suma estos productos a ella en Obuma (una sola orden por proveedor)"
                              className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-40 disabled:cursor-not-allowed px-3.5 py-2 rounded-lg whitespace-nowrap">
                              {ocAgregando === p.proveedorNombre ? 'Agregando…' : `Agregar a la OC ${ocExistente.yaCreada!.folio ?? ''}`}
                            </button>}
                          </>);
                        })()}
                        <button onClick={() => abrirOC(p)} disabled={idsSel(p).length === 0 || !puedeEmitirOC(p)}
                          title={!puedeEmitirOC(p) ? (esDeCotizacion(p) ? motivoCot(p, idsSel(p)) ?? 'Marca al menos un producto' : 'Falta aprobar la compra y el margen (o la compra rápida de estos productos)') : undefined}
                          className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-40 disabled:cursor-not-allowed px-3.5 py-2 rounded-lg">
                          <Zap size={13} /> Crear orden de compra
                        </button>
                      </div>
                    ) : null}
                    </div>
                  </div>

                  {esDeCotizacion(p) && idsSel(p).length === 0 && <p className="mt-1.5 text-xs text-alerta">El jefe de ventas todavía no aprueba productos de esta cotización.</p>}
                  {esDeCotizacion(p) && idsSel(p).length > 0 && motivoCot(p, idsSel(p)) && <p className="mt-1.5 text-xs text-alerta" data-testid={`oc-motivo-${p.cotizacion!.id}`}>{motivoCot(p, idsSel(p))}</p>}

                  {!p.yaCreada && !p.ocRealObuma && (() => {
                    const e = estadoProvs[p.proveedorNombre];
                    if (!e || e === 'idle') return null;
                    if (e === 'cargando') return <p className="mt-1.5 text-[12px] text-zinc-400 flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Verificando si el proveedor está en Obuma…</p>;
                    if (e === 'existe') return <p className="mt-1.5 text-[12px] font-semibold text-emerald-700 flex items-center gap-1"><CheckCircle2 size={13} /> El proveedor ya está en Obuma. Puedes crear la orden.</p>;
                    if (e === 'error') return <p className="mt-1.5 text-[12px] text-amber-700">No se pudo consultar el proveedor en Obuma. <button type="button" onClick={() => void verificarTodosProveedores(proveedoresOC.filter(x => !x.yaCreada && !x.ocRealObuma))} className="font-semibold underline">Consultar de nuevo</button></p>;
                    return (
                      <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 flex items-center gap-3 flex-wrap">
                        <p className="flex-1 min-w-[220px] text-[12.5px] text-amber-900">
                          <b>{e === 'sin_rut' ? 'Falta el RUT de este proveedor.' : 'Este proveedor todavía no está en Obuma.'}</b>{' '}
                          {e === 'sin_rut' ? 'Escríbelo y lo busco en Obuma: si ya está, uso su nombre real; si no, lo puedes crear. No necesitas salir de aquí.' : 'Créalo y después emites la orden.'}
                        </p>
                        {puedeOperar && e === 'sin_rut' && (
                          <span className="flex items-center gap-1.5">
                            <input value={rutEscrito[p.proveedorNombre] ?? ''} onChange={ev => setRutEscrito(r => ({ ...r, [p.proveedorNombre]: ev.target.value }))}
                              onKeyDown={ev => { if (ev.key === 'Enter') void guardarRutYBuscar(p); }} placeholder="RUT, ej. 76.123.456-7" aria-label={`RUT de ${p.proveedorNombre}`}
                              className="w-44 text-[12.5px] border border-amber-300 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:ring-1 focus:ring-amber-500" />
                            <button type="button" onClick={() => guardarRutYBuscar(p)} disabled={buscandoRut === p.proveedorNombre || !(rutEscrito[p.proveedorNombre] ?? '').trim()}
                              className="text-[12.5px] font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 px-3 py-1.5 rounded-lg">
                              {buscandoRut === p.proveedorNombre ? 'Buscando…' : 'Buscar en Obuma'}
                            </button>
                          </span>
                        )}
                        {puedeOperar && e === 'no_existe' && <button type="button" onClick={() => abrirModalProveedor(p)} className="text-[12.5px] font-semibold text-white bg-amber-600 hover:bg-amber-700 px-3 py-1.5 rounded-lg">Crear proveedor en Obuma</button>}
                        {puedeOperar && e === 'no_existe' && esRutGenericoExtranjero(p.proveedorRut) && (
                          <div className="w-full">
                            <ElegirExtranjero nombre={p.proveedorNombre} disabled={buscandoRut === p.proveedorNombre} onElegir={x => void guardarRutYBuscar(p, { obumaId: x.obumaId })} />
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  {/* Tabla de productos de la orden: qué se compra, a qué precio, si tiene SKU y quién lo aprobó. Con la orden pendiente se marcan con la casilla; emitida, es solo lectura. */}
                  {(() => {
                    const editable = !p.yaCreada && (!p.ocRealObuma || ocAbierta === claveDe(p));
                    const chipAprob = (it: ItemOC) => it.estadoLinea === 'RECHAZADA' ? conPunto('#dc2626', 'Rechazado')
                      : it.compraRapida ? conPunto('#059669', 'Compra rápida aprobada')
                      : it.estadoLinea === 'APROBADA' || it.aprobado ? conPunto('#059669', 'Aprobado')
                      : conPunto('#d97706', 'Aún sin aprobar');
                    const folios = ocsDe(p).map(o => o.folio).join(' · ');
                    // Emitida: la tabla son las líneas de Obuma. Un producto que no está en ninguna sale después y no suma.
                    const lineasOc = editable ? undefined : p.lineasOc;
                    return (
                      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200" data-testid={`oc-productos-${p.proveedorNombre}`}>
                        <table className="w-full text-[12px] min-w-[760px]">
                          <thead>
                            <tr className="text-left text-[11px] font-medium text-slate-500 bg-slate-50 border-b border-slate-200">
                              {editable && <th className="px-3 py-2 w-8" title="Marcado = va en la orden"></th>}
                              <th className="px-2 py-2">OC</th>
                              <th className="px-2 py-2">Producto</th>
                              <th className="px-2 py-2">SKU Obuma</th>
                              <th className="px-2 py-2 text-right">Cant.</th>
                              <th className="px-2 py-2 text-right">Precio neto c/u</th>
                              <th className="px-2 py-2 text-right">Subtotal neto</th>
                              <th className="px-2 py-2">Aprobación</th>
                              {editable && <th className="px-2 py-2 text-right">En la orden</th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {lineasOc?.map((l, i) => {
                              const suyos = p.items.filter(it => l.productos.includes(it.productoId));
                              const nombre = (it: ItemOC) => it.descripcion.split(' - ')[0];
                              const otroPrecio = [...new Set(suyos.filter(it => it.precioOc != null && Math.abs(it.precioOc - it.precioUnitario) > 1).map(it => it.precioUnitario))];
                              const pide = suyos.length === 1 && suyos[0].cantidadOc != null && Math.abs(l.cantidad - suyos[0].cantidad) > 0.001 && lineasOc.filter(x => x.productos.includes(suyos[0].productoId)).length === 1;
                              return (
                                <tr key={`linea-${i}`} data-testid={suyos.length ? 'oc-linea' : 'oc-linea-suelta'}>
                                  <td className="px-2 py-2 whitespace-nowrap font-semibold tabular-nums text-slate-900">{p.yaCreada?.folio ?? folios}</td>
                                  <td className="px-2 py-2 font-medium text-slate-800">{l.descripcion}
                                    {suyos.length === 1 && nombre(suyos[0]) !== l.descripcion && <div className="text-[10.5px] font-normal text-slate-500">En la licitación: {nombre(suyos[0])}</div>}
                                    {suyos.length > 1 && <div className="text-[10.5px] font-normal text-slate-500">Cubre {suyos.length} productos de la licitación: {suyos.map(it => `${nombre(it)} (${it.cantidad})`).join(' + ')}</div>}
                                    {suyos.filter(it => it.enOtraOc).map(it => <div key={it.productoId} className="text-[10.5px] font-medium text-amber-700">{textoOtraOc(it.enOtraOc!)}: revisa que no se compre dos veces</div>)}
                                    {suyos.length > 0 ? null
                                      : l.otrasOc.length > 0 ? <div className="text-[10.5px] font-medium text-amber-700">También está en la OC {l.otrasOc.join(' · ')}: revisa que no se compre dos veces</div>
                                      : l.otroProveedor ? <div className="text-[10.5px] font-medium text-amber-700">En la compra elegida va con {l.otroProveedor}</div>
                                      : <div className="text-[10.5px] font-normal text-slate-500">Está en la orden de Obuma, pero no en la compra elegida</div>}
                                  </td>
                                  <td className="px-2 py-2 whitespace-nowrap tabular-nums text-slate-700">{l.sku || '—'}</td>
                                  <td className="px-2 py-2 text-right tabular-nums">{l.cantidad}
                                    {pide && <div className="text-[10.5px] font-normal text-amber-700" title="La cantidad de la orden en Obuma es distinta a la de la compra elegida">se piden: {suyos[0].cantidad}</div>}
                                  </td>
                                  <td className="px-2 py-2 text-right tabular-nums">{fmtCLP(l.precio)}
                                    {otroPrecio.length > 0 && <div className="text-[10.5px] font-normal text-amber-700" title="El precio de la orden en Obuma es distinto al de la cotización elegida">cotización: {otroPrecio.map(fmtCLP).join(' · ')}</div>}
                                  </td>
                                  <td className="px-2 py-2 text-right tabular-nums font-semibold">{fmtCLP(l.subtotal)}</td>
                                  <td className="px-2 py-2">{suyos.length ? chipAprob(suyos.find(it => it.estadoLinea === 'RECHAZADA') ?? suyos.find(it => !it.compraRapida && it.estadoLinea !== 'APROBADA' && !it.aprobado) ?? suyos[0]) : conPunto('#d97706', 'Revisar')}</td>
                                </tr>
                              );
                            })}
                            {p.items.filter(it => !lineasOc?.some(l => l.productos.includes(it.productoId))).map(it => {
                              const rech = it.estadoLinea === 'RECHAZADA';
                              const marcado = idsSel(p).includes(it.productoId);
                              return (
                                <tr key={it.productoId} className={rech ? 'bg-rose-50/40' : editable && marcado ? 'bg-teal-50/30' : ''}>
                                  {editable && (
                                    <td className="px-3 py-2"><input type="checkbox" checked={marcado} disabled={rech || !puedeOperar} onChange={() => alternarItem(p, it.productoId)} className="accent-teal-600" aria-label={`Incluir ${it.descripcion.split(' - ')[0]} en la orden`} /></td>
                                  )}
                                  <td className="px-2 py-2 whitespace-nowrap">{(it.foliosOc ? it.foliosOc.join(' · ') : folios) ? <span className="font-semibold tabular-nums text-slate-900">{it.foliosOc ? it.foliosOc.join(' · ') : folios}</span> : <span className="text-amber-700 font-medium">Sin emitir</span>}</td>
                                  <td className="px-2 py-2 font-medium text-slate-800">{it.nombreSku || it.descripcion.split(' - ')[0]}{it.nombreSku && <div className="text-[10.5px] font-normal text-slate-500">En la licitación: {it.descripcion.split(' - ')[0]}</div>}{it.lineasReales && <div className="text-[10.5px] font-normal text-slate-500">Sale en {it.lineasReales.length} líneas en la orden</div>}{lineasOc && <div className="text-[10.5px] font-medium text-amber-700">No está en la orden de Obuma: no suma en el total</div>}{it.enOtraOc && <div className="text-[10.5px] font-medium text-amber-700">{textoOtraOc(it.enOtraOc)}: revisa que no se compre dos veces</div>}{it.avisoCantidad && <div className="text-[10.5px] font-medium text-amber-700">No se puede emitir: {it.avisoCantidad}</div>}</td>
                                  <td className="px-2 py-2 whitespace-nowrap tabular-nums">{it.obumaCodigoComercial ? <span className="text-slate-700">{it.obumaCodigoComercial}</span> : <span className="text-amber-700">sin SKU todavía</span>}</td>
                                  <td className="px-2 py-2 text-right tabular-nums">{it.lineasReales ? it.lineasReales.map((l, i) => <div key={i}>{l.cantidad}</div>) : it.cantidad}</td>
                                  <td className="px-2 py-2 text-right tabular-nums">
                                    {it.lineasReales ? it.lineasReales.map((l, i) => <div key={i}>{fmtCLP(l.precioUnitario)}</div>) : fmtCLP(it.precioUnitario)}</td>
                                  <td className="px-2 py-2 text-right tabular-nums font-semibold">{it.lineasReales ? it.lineasReales.map((l, i) => <div key={i}>{fmtCLP(l.subtotal)}</div>) : fmtCLP(it.subtotal)}</td>
                                  <td className="px-2 py-2">{chipAprob(it)}</td>
                                  {editable && <td className={`px-2 py-2 text-right text-[11px] font-semibold ${marcado ? 'text-teal-700' : 'text-zinc-400'}`}>{marcado ? 'Sí, va' : 'No va'}</td>}
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="bg-slate-50 font-semibold text-slate-800 border-t border-slate-200">
                              <td className="px-3 py-2" colSpan={editable ? 6 : 5}>{editable ? `Total de la orden (${idsSel(p).length} de ${p.items.length} productos marcados)` : 'Total'}</td>
                              <td className="px-2 py-2 text-right tabular-nums">{fmtCLP(editable ? subtotalSel(p) : (lineasOc ?? p.items).reduce((s, x) => s + x.subtotal, 0))}</td>
                              <td className="px-2 py-2 text-[11px] font-normal text-zinc-500" colSpan={editable ? 2 : 1}>neto, sin IVA</td>
                            </tr>
                          </tfoot>
                        </table>
                        {editable && <p className="px-3 py-1.5 text-[11px] text-zinc-500 border-t border-zinc-100">Marca con la casilla lo que va en la orden. Se emite <b>una sola orden por {porCot ? 'cotización' : 'proveedor'}</b>. Un producto sin aprobar o rechazado no puede ir. Cuando esté lista, aprieta «Crear orden de compra».</p>}
                      </div>
                    );
                  })()}

                  {/* Factura y pagos de cada OC del proveedor (21-oct-2026): la factura llega sola desde
                      Obuma; los pagos se registran aquí, cada uno con su comprobante. */}
                  {foliosDe(p).length > 0 && (
                    <div className="mt-3 rounded-lg border border-slate-200 divide-y divide-slate-100" data-testid={`oc-pagos-${p.proveedorNombre}`}>
                      {foliosDe(p).map(folio => {
                        const oc = ocsObuma.find(o => o.folio === folio);
                        const pagos = pagosOc.filter(x => x.ocFolio === folio);
                        const pagado = pagos.reduce((s, x) => s + x.monto, 0);
                        const pago = estadoPagoOc(pagos, oc);
                        const pagada = pago.estado === 'PAGADA';
                        // Todas sus facturas tienen nota de crédito en Obuma: no hay nada que pagar hasta que llegue una factura vigente.
                        const anulada = !!oc?.facturas.length && oc.facturas.every(f => f.anulada);
                        return (
                          <div key={folio} className="px-3 py-2.5">
                            <dl className="grid grid-cols-2 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_9rem] gap-x-4 gap-y-2">
                              <div>
                                <dt className="text-[11px] text-slate-500">Orden</dt>
                                <dd className="mt-0.5 text-xs font-semibold tabular-nums text-slate-900">{aPago.casilla(folio)}OC {folio}</dd>
                                <dd className="text-[11px] text-slate-500">{p.yaCreada && folio === (p.yaCreada.folio ?? p.yaCreada.obumaCompraOcId) ? 'Emitida desde Licitank' : 'Hecha en Obuma'}{p.yaCreada?.creadoPor && folio === (p.yaCreada.folio ?? p.yaCreada.obumaCompraOcId) ? <> por <b className="font-semibold text-slate-700">{p.yaCreada.creadoPor}</b></> : null}</dd>
                                {oc && <dd><button type="button" onClick={() => setOcDocAbierta(folio)} data-testid={`oc-ver-${folio}`} className="text-[11.5px] font-medium text-teal-700 hover:text-teal-900">Ver OC</button></dd>}
                              </div>
                              <div>
                                <dt className="text-[11px] text-slate-500">Factura del proveedor</dt>
                                <dd className="mt-0.5 text-xs text-slate-700">
                                  {oc?.facturas.length ? oc.facturas.map(f => (
                                    <div key={f.folio} className="flex items-center gap-1.5 flex-wrap">
                                      {f.anulada ? conPunto('#dc2626', `N° ${f.folio} · Anulada con nota de crédito`) : conPunto('#059669', `N° ${f.folio}`)}
                                      {f.fecha && <span className="text-slate-500">{fechaCorta(f.fecha)}</span>}
                                      {f.total != null && <span className={`tabular-nums text-slate-500${f.anulada ? ' line-through' : ''}`}>{fmtCLP(f.total)}</span>}
                                      {/* Factura de una OC propia (subida a mano en Licitank): no está en Obuma, se abre el archivo tal cual. */}
                                      {f.s3Link && f.dteId.startsWith('propia-') && <a href={f.s3Link} target="_blank" rel="noopener noreferrer" data-testid={`factura-ver-${f.folio}`} className="font-medium text-teal-700 hover:text-teal-900">Ver factura</a>}
                                      {f.s3Link && !f.dteId.startsWith('propia-') && <button type="button" onClick={() => setFacturaAbierta(f.dteId)} data-testid={`factura-ver-${f.folio}`} className="font-medium text-teal-700 hover:text-teal-900">Ver factura</button>}
                                      {f.s3Link && !f.dteId.startsWith('propia-') && <a href={f.s3Link} target="_blank" rel="noopener noreferrer" className="text-slate-400 hover:text-slate-600" title="Descargar el XML original">XML</a>}
                                    </div>
                                  )) : /factur/i.test(oc?.estado || '') ? conPunto('#059669', 'Facturada en Obuma')
                                    : conPunto('#94a3b8', 'Todavía no factura')}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[11px] text-slate-500">Pago</dt>
                                <dd className="mt-0.5 flex items-center gap-2 flex-wrap">
                                  {anulada && !pagos.length ? conPunto('#94a3b8', 'No se paga')
                                    : pagada ? conPunto('#059669', 'Pagada') : pago.estado === 'PARTE' ? conPunto('#d97706', `Pagada en parte: faltan ${fmtCLP(pago.falta)}`) : pagos.length ? conPunto('#d97706', pago.falta > TOLERANCIA_PAGO ? `Con abonos: faltan ${fmtCLP(pago.falta)}` : 'Con abonos') : conPunto('#94a3b8', 'Sin pagar')}
                                  {anulada && !pagos.length
                                    ? <span className="text-xs text-slate-500">La factura tiene nota de crédito en Obuma; se paga cuando llegue una vigente.</span>
                                    : <span className="text-xs text-slate-500"><b className="tabular-nums text-slate-800">{fmtCLP(pagado)}</b>{oc?.total != null && <> de {fmtCLP(oc.total)} con IVA</>}</span>}
                                </dd>
                              </div>
                              <div className="self-center flex flex-wrap gap-2 sm:flex-col sm:items-end">
                                {pagoAbierto !== folio && aPago.boton(folio)}
                                {aPago.puedePagar && !pagada && !anulada && pagoAbierto !== folio && (
                                  <button type="button" onClick={() => abrirPago(folio)} data-testid={`oc-registrar-pago-${folio}`}
                                    className="text-[12px] font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 px-3 py-1.5 rounded-lg whitespace-nowrap">
                                    Registrar pago
                                  </button>
                                )}
                              </div>
                            </dl>
                            {pagos.length > 0 && (
                              <ul className="mt-2 space-y-1">
                                {pagos.map(x => (
                                  <li key={x.id} className={`flex items-center gap-2 flex-wrap text-xs text-slate-600${x.archivoUrl?.startsWith('banco:') ? ' rounded-lg border border-linea bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900' : ''}`}>
                                    <span className="font-medium text-slate-800">{TIPOS_PAGO.find(t => t.key === x.tipo)?.label}</span>
                                    <b className="tabular-nums text-slate-900">{fmtCLP(x.monto)}</b>
                                    <span>{fechaCorta(x.fecha)}</span>
                                    {(x.adjuntos ?? [{ url: x.archivoUrl, nombre: x.archivoNombre }]).map((adj, i) => (
                                      adj.url.startsWith("banco:") ? <DetallePagoBanco key={i} negocioId={negocioId} url={adj.url} /> : adj.url.startsWith('texto:') ? null : <a key={i} href={adj.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-teal-700 hover:text-teal-900">
                                        <Paperclip size={11} /> {adj.nombre || 'comprobante'}
                                      </a>
                                    ))}
                                    {x.nota && <span className="text-slate-500">· {x.nota}</span>}
                                    {aPago.puedePagar && <button type="button" onClick={() => quitarPago(x)} className="ml-auto text-[11px] text-slate-400 hover:text-red-600">Quitar</button>}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {aPago.estado(folio)}
                            {pagoAbierto === folio && formularioPago(folio, p.proveedorNombre)}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {ocAbierta === claveDe(p) && !p.yaCreada && (
                    <Modal open onClose={() => setOcAbierta(null)} size="md" title={`Crear orden de compra en Obuma · ${p.proveedorNombre}`}
                      subtitle="Revisa los datos: al confirmar se crea de verdad en Obuma."
                      footer={<>
                        <Boton variante="fantasma" onClick={() => setOcAbierta(null)}>Cancelar</Boton>
                        {skuRepetidos(p).length > 0 && (
                          <span className="text-[12px] text-amber-700 dark:text-amber-400 self-center" data-testid="oc-sku-repetido">El SKU {skuRepetidos(p).join(', ')} va en productos distintos: si después editas la orden en la web de Obuma, puede quedar una sola línea.</span>
                        )}
                        {marcadosSinSku(p).length > 0 && (
                          <span className="text-[12px] text-amber-700 self-center">Falta el SKU de {marcadosSinSku(p).length} producto(s): créalo en «Aprobación y SKU».</span>
                        )}
                        {estadoProveedorObuma === 'existe' && (
                          <Boton variante="primario" onClick={() => crearOC(p.proveedorNombre, !!p.posibleDuplicadoObuma || ocRealDuplica(p), idsSel(p), esDeCotizacion(p))}
                            icono={creandoOC === p.proveedorNombre ? <Loader2 size={15} className="animate-spin" /> : undefined}
                            disabled={creandoOC === p.proveedorNombre || idsSel(p).length === 0 || marcadosSinSku(p).length > 0 || !formaPagoId || !fechaEntrega || !metodoDespacho || !confirmadoOC || (ocInternacional && (!monedaOcId || !(tcNumero(tipoCambioOc) > 0))) || !puedeEmitirOC(p) || ((!!p.posibleDuplicadoObuma || ocRealDuplica(p)) && !confirmadoPeseADuplicado)}>
                            Crear en Obuma
                          </Boton>
                        )}
                      </>}>
                    <div className="space-y-2">
                      {estadoProveedorObuma === 'cargando' && (
                        <p className="text-[11px] text-zinc-400 flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> Verificando si el proveedor ya está en Obuma…</p>
                      )}
                      {estadoProveedorObuma === 'sin_rut' && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 space-y-1.5">
                          <p className="text-[11px] text-amber-800">Falta el RUT de este proveedor. Escríbelo: lo busco en Obuma y, si ya está, la orden se crea con su nombre real.</p>
                          <div className="flex items-center gap-1.5">
                            <input value={rutEscrito[p.proveedorNombre] ?? ''} onChange={ev => setRutEscrito(r => ({ ...r, [p.proveedorNombre]: ev.target.value }))}
                              onKeyDown={ev => { if (ev.key === 'Enter') void guardarRutYBuscar(p); }} placeholder="RUT, ej. 76.123.456-7" aria-label="RUT del proveedor"
                              className="w-48 text-[12px] border border-amber-300 rounded-lg px-2 py-1 bg-white outline-none focus:ring-1 focus:ring-amber-500" />
                            <button type="button" onClick={() => guardarRutYBuscar(p)} disabled={buscandoRut === p.proveedorNombre || !(rutEscrito[p.proveedorNombre] ?? '').trim()}
                              className="text-[11.5px] font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 px-2.5 py-1 rounded-lg">
                              {buscandoRut === p.proveedorNombre ? 'Buscando…' : 'Buscar en Obuma'}
                            </button>
                          </div>
                        </div>
                      )}
                      {estadoProveedorObuma === 'error' && (
                        <p className="text-[11px] text-amber-700">No se pudo consultar el proveedor en Obuma. <button type="button" onClick={() => void verificarProveedor(p.proveedorRut, p.proveedorNombre)} className="font-semibold underline">Consultar de nuevo</button></p>
                      )}
                      {estadoProveedorObuma === 'no_existe' && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 flex items-center justify-between gap-2">
                          <p className="text-[11px] text-amber-700">Este proveedor todavía no está registrado en Obuma.</p>
                          <button onClick={() => abrirModalProveedor(p)}
                            className="flex-shrink-0 text-[11px] font-semibold text-teal-600 hover:text-teal-700">Crear proveedor en Obuma</button>
                        </div>
                      )}
                      {estadoProveedorObuma === 'existe' && (
                        <p className="text-[10.5px] text-emerald-600 flex items-center gap-1"><CheckCircle2 size={11} /> Proveedor confirmado en Obuma.</p>
                      )}

                      {/* Pedido explícito, 14-sep-2026: caso real donde el encargado de compras ya
                          había creado esta misma OC directo en Obuma — Licitank no se enteraba
                          porque solo miraba su propia tabla, nunca las OC reales de Obuma. */}
                      {p.ocRealObuma && !ocRealDuplica(p) && (
                        <p className="text-[11px] text-emerald-700">La OC {p.ocRealObuma.folios.join(', ')} de Obuma no incluye estos productos: esta orden cubre solo lo que falta, no es un duplicado.</p>
                      )}
                      {ocRealDuplica(p) && (
                        <div className="bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-2 space-y-1" data-testid="oc-aviso-adicional">
                          <p className="text-[11px] font-semibold text-rose-700">⚠ Este proveedor ya tiene la OC {p.ocRealObuma!.folios.join(', ')} en Obuma ({fmtCLP(p.ocRealObuma!.totalNeto)} neto). Esto crea OTRA orden aparte, de verdad, en Obuma.</p>
                          <label className="flex items-center gap-1.5 text-[10.5px] text-rose-700 pt-0.5">
                            <input type="checkbox" checked={confirmadoPeseADuplicado} onChange={e => setConfirmadoPeseADuplicado(e.target.checked)} className="accent-rose-600" />
                            Entiendo que ya existe esa OC: esta es una compra adicional o una prueba, igual quiero crearla
                          </label>
                        </div>
                      )}
                      {p.posibleDuplicadoObuma && !p.ocRealObuma && (
                        <div className="bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-2 space-y-1">
                          <p className="text-[11px] font-semibold text-rose-700">⚠ Ya existe una OC real en Obuma que menciona algo parecido — revisa antes de seguir:</p>
                          <p className="text-[11px] text-rose-700">
                            "{p.posibleDuplicadoObuma.referencia}" — folio {p.posibleDuplicadoObuma.folio ?? '—'}, {p.posibleDuplicadoObuma.fecha.slice(0, 10)}, {fmtCLP(p.posibleDuplicadoObuma.total)}
                          </p>
                          <label className="flex items-center gap-1.5 text-[10.5px] text-rose-700 pt-0.5">
                            <input type="checkbox" checked={confirmadoPeseADuplicado} onChange={e => setConfirmadoPeseADuplicado(e.target.checked)} className="accent-rose-600" />
                            Ya revisé esa OC — esta es una compra distinta, igual quiero crearla
                          </label>
                        </div>
                      )}

                      {estadoProveedorObuma === 'existe' && (<>
                      <div className="space-y-1.5" data-testid="oc-tipo">
                        <div className="inline-flex rounded-lg border border-zinc-200 p-0.5 bg-zinc-50" role="radiogroup" aria-label="Tipo de orden de compra">
                          {([['nacional', 'Nacional'], ['internacional', 'Internacional']] as const).map(([v, txt]) => {
                            const activo = (v === 'internacional') === ocInternacional;
                            return (
                              <button key={v} type="button" role="radio" aria-checked={activo} data-testid={`oc-tipo-${v}`}
                                onClick={() => {
                                  setOcInternacional(v === 'internacional');
                                  if (v === 'internacional' && !monedaOcId) {
                                    const usd = monedasObuma.find(m => m.codigo === 'USD');
                                    if (usd) { setMonedaOcId(usd.id); if (!tipoCambioOc && tiposCambioHoy.USD) setTipoCambioOc(String(tiposCambioHoy.USD)); }
                                  }
                                }}
                                className={`text-[11.5px] px-3 py-1 rounded-md transition-colors ${activo ? 'bg-white text-teal-700 font-semibold shadow-sm' : 'text-zinc-500 hover:text-zinc-700'}`}>
                                {txt}
                              </button>
                            );
                          })}
                        </div>
                        {ocInternacional && (
                          <div className="flex gap-1.5">
                            <label className="flex-1 text-[10.5px] text-zinc-500">Moneda
                              <select value={monedaOcId} data-testid="oc-moneda"
                                onChange={e => {
                                  setMonedaOcId(e.target.value);
                                  const cod = monedasObuma.find(m => m.id === e.target.value)?.codigo;
                                  setTipoCambioOc(cod && p.monedaCotizacion === cod && p.tipoCambioCotizacion ? String(p.tipoCambioCotizacion) : cod && tiposCambioHoy[cod] ? String(tiposCambioHoy[cod]) : '');
                                }}
                                className="mt-0.5 w-full text-[11.5px] text-zinc-800 border border-zinc-200 rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-teal-500 bg-white">
                                <option value="">{monedasObuma.length ? 'Elegir…' : 'Sin monedas leídas de Obuma'}</option>
                                {monedasObuma.map(m => <option key={m.id} value={m.id}>{m.codigo} — {m.nombre}</option>)}
                              </select>
                            </label>
                            <label className="flex-1 text-[10.5px] text-zinc-500">Tipo de cambio (CLP por 1)
                              <input value={tipoCambioOc} onChange={e => setTipoCambioOc(e.target.value)} inputMode="decimal" placeholder="Ej. 943,52" data-testid="oc-tipo-cambio"
                                className="mt-0.5 w-full text-[11.5px] text-zinc-800 border border-zinc-200 rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-teal-500" />
                            </label>
                          </div>
                        )}
                        {ocInternacional && (
                          <p className="text-[10.5px] text-zinc-500">
                            {p.monedaCotizacion && p.tipoCambioCotizacion && monedasObuma.find(m => m.id === monedaOcId)?.codigo === p.monedaCotizacion
                              ? `Tipo de cambio de la cotización de ${p.monedaCotizacion}. `
                              : 'Tipo de cambio de hoy (dólar/euro observado); puedes cambiarlo. '}
                            Los precios van en la moneda elegida (precio en pesos ÷ tipo de cambio), exentos y sin IVA, igual que las OC internacionales hechas a mano en Obuma.
                          </p>
                        )}
                      </div>

                      <select value={formaPagoId} onChange={e => setFormaPagoId(e.target.value)}
                        className="w-full text-[11.5px] border border-zinc-200 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-500">
                        <option value="">{cargandoFormasPago ? 'Cargando formas de pago…' : 'Elegir forma de pago…'}</option>
                        {formasPago.map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}
                      </select>

                      <div className="flex gap-1.5">
                        <label className="flex-1 text-[10.5px] text-zinc-500">Fecha de entrega
                          <input type="date" value={fechaEntrega} onChange={e => setFechaEntrega(e.target.value)} data-testid="oc-fecha-entrega"
                            className="mt-0.5 w-full text-[11.5px] text-zinc-800 border border-zinc-200 rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-teal-500" />
                        </label>
                        <label className="flex-1 text-[10.5px] text-zinc-500">Método de despacho
                          <select value={metodoDespacho} onChange={e => setMetodoDespacho(e.target.value)} data-testid="oc-metodo-despacho"
                            className="mt-0.5 w-full text-[11.5px] text-zinc-800 border border-zinc-200 rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-teal-500 bg-white">
                            <option value="">Elegir…</option>
                            {METODOS_DESPACHO_OBUMA.map(m => <option key={m} value={m}>{m}</option>)}
                          </select>
                        </label>
                      </div>

                      <label className="block text-[10.5px] text-zinc-500">Concepto de la orden (como en Obuma)
                        <select value={conceptoOc} onChange={e => setConceptoOc(e.target.value as 'inventario' | 'gasto' | 'activo')} data-testid="oc-concepto"
                          className="mt-0.5 w-full text-[11.5px] text-zinc-800 border border-zinc-200 rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-teal-500 bg-white">
                          <option value="inventario">Inventario</option>
                          <option value="gasto">Gasto</option>
                          <option value="activo">Activo</option>
                        </select>
                      </label>

                      <label className="block text-[10.5px] text-zinc-500">Observación (opcional)
                        <textarea value={observacionOc} onChange={e => setObservacionOc(e.target.value)} rows={2} maxLength={500} placeholder="Ej. Cotización N° 205734" data-testid="oc-observacion"
                          className="mt-0.5 w-full text-[11.5px] text-zinc-800 border border-zinc-200 rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-teal-500" />
                        <span>Es lo que sale impreso en la orden de Obuma; vacía, la orden sale sin observación. Después se cambia con «Modificar OC».</span>
                      </label>

                      <label className="flex items-center gap-2 text-[11px] text-zinc-700">
                        <input type="checkbox" checked={incluirFlete} onChange={e => setIncluirFlete(e.target.checked)} className="accent-teal-600" />
                        <span className="flex items-center gap-1"><Truck size={11} /> Incluir flete/despacho en esta orden</span>
                      </label>
                      {incluirFlete && (
                        <input value={fleteMonto} onChange={e => setFleteMonto(e.target.value)} placeholder={ocInternacional ? 'Monto del flete en pesos (se convierte)' : 'Monto del flete'}
                          className="w-full text-[11.5px] border border-zinc-200 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-500" />
                      )}

                      <div className="bg-white border border-teal-100 rounded-lg px-2.5 py-2 space-y-1">
                        <p className="text-[10px] font-semibold text-teal-600">Esto es lo que se va a mandar a Obuma</p>
                        <p className="text-[11px] text-zinc-700"><span className="text-zinc-400">Proveedor: </span><b>{p.proveedorNombre}</b>{p.proveedorRut && ` (${p.proveedorRut})`}</p>
                        <p className="text-[11px] text-zinc-700"><span className="text-zinc-400">Tipo: </span>{ocInternacional ? `Internacional (${monedasObuma.find(m => m.id === monedaOcId)?.codigo ?? 'falta moneda'})` : 'Nacional'} · {conceptoOc.charAt(0).toUpperCase() + conceptoOc.slice(1)}</p>
                        <p className="text-[11px] text-zinc-700"><span className="text-zinc-400">Entrega: </span>{fechaEntrega ? fechaEntrega.split('-').reverse().join('-') : <span className="text-rose-500">falta fecha</span>} · {metodoDespacho || <span className="text-rose-500">falta método de despacho</span>}</p>
                        <p className="text-[11px] text-zinc-700">
                          <span className="text-zinc-400">Centro de costo: </span>
                          <select value={centroElegido} onChange={e => setCentroElegido(e.target.value)} data-testid="oc-centro-costo"
                            className="mt-0.5 w-full max-w-[520px] text-[11.5px] border border-zinc-200 rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-teal-500 bg-white">
                            <option value="">{centrosCosto.length === 0 ? 'Sin centros de costo leídos de Obuma' : 'Sin centro de costo'}</option>
                            {centrosCosto.map(c => <option key={c.id} value={c.id}>{c.nombre}{centroCosto?.id === c.id ? ' (el de esta licitación)' : ''}</option>)}
                          </select>
                          <span className="block text-[10.5px] text-amber-700 mt-0.5">Se manda a Obuma, pero la API de Obuma hasta ahora no lo guarda (probado): si la orden queda «Ninguno», elígelo a mano en Obuma.</span>
                        </p>
                        <p className="text-[11px] text-zinc-700"><span className="text-zinc-400">Mercadería ({idsSel(p).length} producto(s)): </span>{fmtCLP(subtotalSel(p))}</p>
                        {p.items.some(it => idsSel(p).includes(it.productoId) && it.aprobado === false) && <p className="text-[11px] font-semibold text-amber-700">⚠ Incluye productos que aún no están aprobados.</p>}
                        {incluirFlete && <p className="text-[11px] text-zinc-700"><span className="text-zinc-400">Flete: </span>{previewFlete != null ? fmtCLP(previewFlete) : <span className="text-rose-500">monto inválido</span>}</p>}
                        {ocInternacional ? (() => {
                          const tc = tcNumero(tipoCambioOc);
                          const cod = monedasObuma.find(m => m.id === monedaOcId)?.codigo;
                          return (
                            <p className="text-[11px] text-zinc-700" data-testid="oc-total-internacional">
                              <span className="text-zinc-400">Total exento (sin IVA): </span>
                              {cod && tc > 0 ? <><b>{cod} {fmtMoneda(Math.round(total / tc * 100) / 100)}</b> <span className="text-zinc-400">≈ {fmtCLP(total)} con TC {tipoCambioOc}</span></> : <span className="text-rose-500">falta moneda o tipo de cambio</span>}
                            </p>
                          );
                        })() : (
                          <p className="text-[11px] text-zinc-700"><span className="text-zinc-400">Neto total: </span><b>{fmtCLP(total)}</b> <span className="text-zinc-400">+ IVA</span></p>
                        )}
                        <label className="flex items-center gap-1.5 text-[10.5px] text-teal-700 pt-0.5">
                          <input type="checkbox" checked={confirmadoOC} onChange={e => setConfirmadoOC(e.target.checked)} className="accent-teal-600" />
                          Confirmo estos datos — se va a crear de verdad en Obuma
                        </label>
                      </div>

                      </>)}
                    </div>
                    </Modal>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {bloqueSinTarjeta}

      {/* Pago de las OC propias de Comercial MP (MP-año-n): no están en la lista de proveedores de Obuma, así que su «Registrar pago» vive aquí
          (4152-22-LE26, 30-nov-2026: la OC MP-2026-0002 quedaba como pendiente sin dónde registrar su pago). */}
      {parte !== 'hitos' && (() => {
        const propias = ocsObuma.filter(o => esPropia(o) && !/anulad/i.test(o.estado || ''));
        return propias.length > 0 && listaPagos(propias, 'oc-pagos-propias', false, () => ocultarProveedor?.nombre ?? 'proveedor del grupo');
      })()}

      {aPago.barra}

      {parte !== 'oc' && (() => {
        // Avance administrativo (rehecho 21-oct-2026): ya no son 6 casillas a marcar a mano. Las OC,
        // los pagos y las facturas se cuentan solos desde cada orden; solo el proyecto de Obuma se vincula aquí.
        // Las OC propias de Comercial MP (MP-año-n) no son un proveedor del plan: vienen en la lista de OC con sus facturas y también cuentan aquí.
        const foliosPropios = ocsObuma.filter(o => /^MP-[0-9]{4}-[0-9]+$/.test(o.folio) && !/anulad/i.test(o.estado || '')).map(o => o.folio);
        const enTarjeta = proveedoresOC.flatMap(foliosDe);
        const sueltas = ocsSinTarjeta(sinTarjeta, enTarjeta).map(o => o.folio);
        const todosFolios = [...enTarjeta, ...foliosPropios, ...sueltas].filter(x => !comoGasto.includes(x));
        const totalOrdenes = proveedoresOC.length + foliosPropios.length + sueltas.length;
        const conOc = proveedoresOC.filter(p => p.yaCreada || p.ocRealObuma).length + foliosPropios.length + sueltas.length;
        const pagadas = todosFolios.filter(f => estadoPagoOc(pagosOc.filter(x => x.ocFolio === f), ocsObuma.find(o => o.folio === f)).estado === 'PAGADA').length;
        const facturadas = todosFolios.filter(f => { const o = ocsObuma.find(x => x.folio === f); return !!o && (o.facturas.some(x => !x.anulada) || (!o.facturas.length && /factur/i.test(o.estado || ''))); }).length;
        const totalPagado = pagosOc.reduce((s, x) => s + x.monto, 0);
        const proyNoAplica = respaldos.find(r => r.hito === 'carpetaProyectoCreada')?.estado === 'NO_APLICA';
        const proyVinculado = reparto.carpetaProyectoCreadaAt ? proyectos?.find(x => String(x.folio) === reparto.carpetaProyectoId) : null;
        const color = (listo: boolean, alguno: boolean) => listo ? '#059669' : alguno ? '#d97706' : '#94a3b8';
        const fila = (titulo: string, estado: React.ReactNode, ayuda: React.ReactNode, accion?: React.ReactNode, extra?: React.ReactNode) => (
          <div className="px-4 py-3">
            <div className="flex items-start gap-4 flex-wrap">
              <div className="w-48 flex-shrink-0">
                <p className="text-[13px] font-medium text-slate-900">{titulo}</p>
                <div className="mt-1">{estado}</div>
              </div>
              <p className="flex-1 min-w-[220px] text-xs text-slate-500 leading-snug">{ayuda}</p>
              {accion && <div className="flex-shrink-0 flex items-center gap-2">{accion}</div>}
            </div>
            {extra}
          </div>
        );
        return (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden" data-testid="avance-administrativo">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-100">
              <p className="text-[13px] font-medium text-slate-800 flex items-center gap-1.5"><ClipboardList size={14} /> Avance administrativo</p>
              <p className="mt-0.5 text-xs text-slate-500">Se completa solo a medida que avanzan las órdenes. Lo único que se hace aquí es vincular el proyecto de Obuma.</p>
            </div>
            <div className="divide-y divide-slate-100">
              {fila('Órdenes de compra',
                conPunto(color(conOc === totalOrdenes && conOc > 0, conOc > 0), `${conOc} de ${totalOrdenes} emitidas`),
                'Una por proveedor. Se emiten arriba; las que se hicieron directo en Obuma aparecen solas.',
                conOc > 0 ? <button type="button" onClick={verOc} className="text-[12px] font-medium text-teal-700 hover:text-teal-900">Ver órdenes</button> : undefined)}
              {fila('Pagos a proveedores',
                <div>{conPunto(color(pagadas === todosFolios.length && pagadas > 0, pagosOc.length > 0), `${pagadas} de ${todosFolios.length} pagadas`)}<p className="mt-0.5 text-xs text-slate-500"><b className="tabular-nums text-slate-800">{fmtCLP(totalPagado)}</b> pagado</p></div>,
                aPago.puedePagar ? <>Cada pago se registra en su orden, arriba, con el botón <b className="font-medium text-slate-700">«Registrar pago»</b>: eliges si es anticipo, pago total o saldo, y adjuntas el comprobante.</>
                  : 'Se mandan a pago en su orden, arriba. El contador los sube al banco y aquí ves cuándo quedan pagados.')}
              {fila('Facturas de los proveedores',
                conPunto(color(facturadas === todosFolios.length && facturadas > 0, facturadas > 0), `${facturadas} de ${todosFolios.length} facturadas`),
                'No se registran a mano: cuando el proveedor factura y la factura entra a Obuma, aparece sola en su orden (con el XML).')}
              {fila('Proyecto en Obuma',
                reparto.carpetaProyectoCreadaAt ? conPunto('#059669', `Proyecto N° ${reparto.carpetaProyectoId ?? '—'}`)
                  : proyNoAplica ? conPunto('#94a3b8', 'No aplica') : conPunto('#d97706', 'Sin vincular'),
                <>
                  El proyecto de Obuma junta todas las compras y gastos de esta licitación, para saber cuánto costó de verdad.
                  {reparto.carpetaProyectoCreadaAt && proyVinculado?.nombre && <span className="block mt-0.5 text-slate-700">{proyVinculado.nombre}{proyVinculado.estado && ` · ${proyVinculado.estado}`}</span>}
                  {!reparto.carpetaProyectoCreadaAt && !proyNoAplica && <span className="block mt-0.5">Obuma no deja crearlo desde aquí: si todavía no existe, créalo en Obuma y vuelve; la lista se actualiza sola cada 30 minutos.</span>}
                  {proyNoAplica && <span className="block mt-0.5 italic">Motivo: {respaldos.find(r => r.hito === 'carpetaProyectoCreada')?.nota}</span>}
                </>,
                puedeOperar && (reparto.carpetaProyectoCreadaAt || proyNoAplica)
                  ? <button type="button" onClick={() => alternar('carpetaProyectoCreada', false)} disabled={guardando === 'carpetaProyectoCreada'}
                      className="text-[12px] font-medium text-slate-500 hover:text-slate-800">{proyNoAplica ? 'Deshacer' : 'Cambiar'}</button>
                  : undefined,
                puedeOperar && !reparto.carpetaProyectoCreadaAt && !proyNoAplica && (
                  hitoAbierto === 'carpetaProyectoCreada' ? (
                    <div className="mt-2.5 sm:ml-52 space-y-1.5 bg-slate-50 border border-slate-200 rounded-lg p-2.5 max-w-md">
                      <p className="text-[11px] text-slate-600">¿Por qué esta compra no tiene proyecto en Obuma?</p>
                      <textarea rows={2} value={notaHito} onChange={e => setNotaHito(e.target.value)} placeholder="Ej: compra chica, se carga al proyecto general"
                        className="w-full text-xs border border-slate-300 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-600" />
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={guardarRespaldo} disabled={guardandoRespaldo || !notaHito.trim()}
                          className="text-[12px] font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-3 py-1.5 rounded-lg">Guardar</button>
                        <button type="button" onClick={cerrarRespaldo} className="text-[12px] font-medium text-slate-500 hover:text-slate-800">Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2.5 sm:ml-52 flex items-center gap-2 flex-wrap">
                      <select value={proyectoElegido} onChange={e => setProyectoElegido(e.target.value)} data-testid="proyecto-obuma-select"
                        className="min-w-0 w-full sm:w-[420px] text-xs border border-slate-300 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-600 bg-white">
                        <option value="">{proyectos == null ? 'Cargando proyectos de Obuma…' : 'Elige el proyecto de Obuma…'}</option>
                        {(proyectos ?? []).some(x => x.sugerido) && (
                          <optgroup label="Mencionan esta licitación">
                            {(proyectos ?? []).filter(x => x.sugerido).map(x => <option key={x.folio} value={x.folio}>N° {x.folio} · {x.nombre}{x.cliente ? ` · ${x.cliente}` : ''}</option>)}
                          </optgroup>
                        )}
                        <optgroup label="Todos los proyectos">
                          {(proyectos ?? []).filter(x => !x.sugerido).map(x => <option key={x.folio} value={x.folio}>N° {x.folio} · {x.nombre}{x.estado ? ` · ${x.estado}` : ''}</option>)}
                        </optgroup>
                      </select>
                      <button type="button" onClick={vincularProyecto} disabled={!proyectoElegido || guardando === 'carpetaProyectoCreada'}
                        className="text-[12px] font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-40 px-3 py-1.5 rounded-lg">Vincular</button>
                      <button type="button" onClick={() => abrirRespaldo('carpetaProyectoCreada', true)}
                        className="text-[12px] font-medium text-slate-500 hover:text-slate-800">No aplica</button>
                    </div>
                  )
                ))}
            </div>
          </div>
        );
      })()}

      {ocModificando && (
        <ModificarOcObumaModal negocioId={negocioId} obumaCompraOcId={ocModificando.obumaCompraOcId} folio={ocModificando.folio} proveedor={ocModificando.proveedor}
          onCerrar={() => setOcModificando(null)} onGuardado={() => { void cargar(); }} />
      )}

      {modalProveedorAbierto && (
        <CrearProveedorObumaModal negocioId={negocioId} inicial={provInicial} onCerrar={() => setModalProveedorAbierto(false)}
          onCreado={(creado) => {
            setModalProveedorAbierto(false); setEstadoProveedorObuma('existe');
            const norm = (r: string) => r.replace(/[^0-9kK]/g, '').toLowerCase();
            const prov = proveedoresOC.find(x => x.proveedorRut && norm(x.proveedorRut) === norm(creado.rut));
            if (prov) setEstadoProvs(prev => ({ ...prev, [prov.proveedorNombre]: 'existe' }));
          }} />
      )}

      {verOcAbierto && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4 print:static print:bg-white print:p-0" onClick={() => setVerOcAbierto(false)}>
          <div className="bg-white rounded-xl border border-zinc-200 shadow-flotante w-full max-w-5xl max-h-[90vh] overflow-y-auto print:max-h-none print:max-w-none print:shadow-none print:border-0" onClick={e => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-zinc-100 flex items-center justify-between print:hidden">
              <p className="text-[12px] font-semibold text-zinc-800 flex items-center gap-1.5"><FileText size={13} className="text-teal-600" /> Orden(es) de compra</p>
              <div className="flex items-center gap-3">
                {ordenesVista.length > 0 && <button onClick={() => window.print()} className="text-[11px] font-semibold text-teal-600 hover:text-teal-700">Imprimir</button>}
                <button onClick={() => setVerOcAbierto(false)} className="text-zinc-400 hover:text-zinc-600"><X size={14} /></button>
              </div>
            </div>
            <div className="p-4 space-y-5">
              {cargandoVerOc && <p className="text-[11px] text-zinc-400 flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Cargando...</p>}
              {!cargandoVerOc && ordenesVista.length === 0 && (
                <p className="text-[11px] text-zinc-400">No hay ninguna orden de compra registrada para este negocio.</p>
              )}
              {!cargandoVerOc && ordenesVista.length > 0 && (
                <p className="text-[10px] text-zinc-400 bg-zinc-50 border border-zinc-200 rounded-lg px-2.5 py-1.5 print:hidden">
                  Vista propia de Licitank armada con los datos de la orden — no es el documento oficial que emite Obuma (mismo contenido, distinto formato).
                </p>
              )}
              {ordenesVista.map((oc, i) => (
                <div key={i} className="border border-zinc-200 rounded-lg overflow-hidden break-inside-avoid">
                  <div className="px-3 py-2 bg-zinc-50 border-b border-zinc-100 flex items-center justify-between flex-wrap gap-1">
                    <p className="text-[12px] font-semibold text-zinc-800">
                      Orden de compra N° {oc.folio || oc.obumaCompraOcId || '—'}
                      {oc.origen === 'OBUMA_MANUAL' && <span className="ml-1.5 text-[9.5px] font-semibold text-zinc-400 bg-zinc-200 px-1.5 py-0.5 rounded-full align-middle">registrada directo en Obuma</span>}
                    </p>
                    {oc.fecha && <p className="text-[10.5px] text-zinc-400">{oc.fecha}</p>}
                  </div>
                  {oc.error ? (
                    <p className="px-3 py-3 text-[11px] text-amber-700 bg-amber-50">{oc.error}</p>
                  ) : (
                    <div className="p-3 space-y-2.5">
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                        <p><span className="text-zinc-400">Proveedor:</span> <span className="font-semibold text-zinc-700">{oc.proveedorNombre || '—'}</span></p>
                        <p><span className="text-zinc-400">RUT:</span> {oc.proveedorRut || '—'}</p>
                        {(oc.proveedorDireccion || oc.proveedorComuna) && <p className="col-span-2"><span className="text-zinc-400">Dirección:</span> {[oc.proveedorDireccion, oc.proveedorComuna].filter(Boolean).join(', ')}</p>}
                        <p><span className="text-zinc-400">Centro de costo:</span> {oc.centroCosto || '—'}</p>
                        <p><span className="text-zinc-400">Forma de pago:</span> {oc.formaPago || '—'}</p>
                      </div>
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="text-left text-zinc-400 border-b border-zinc-100">
                            <th className="py-1 font-semibold">Ítem</th>
                            <th className="py-1 font-semibold text-right">Cant.</th>
                            <th className="py-1 font-semibold text-right">Precio unit.</th>
                            <th className="py-1 font-semibold text-right">Subtotal</th>
                          </tr>
                        </thead>
                        <tbody>
                          {oc.items.map((it, j) => (
                            <tr key={j} className="border-b border-zinc-50">
                              <td className="py-1 pr-2 text-zinc-700">{it.descripcion}</td>
                              <td className="py-1 text-right text-zinc-500">{it.cantidad}</td>
                              <td className="py-1 text-right text-zinc-500">{fmtCLP(it.precioUnitario)}</td>
                              <td className="py-1 text-right text-zinc-700">{fmtCLP(it.subtotal)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {(() => {
                        // Licitank guarda el total NETO (mercadería + flete); la registrada directo en Obuma trae el total con IVA.
                        const neto = oc.origen === 'LICITANK' ? oc.total : oc.subtotal;
                        const iva = oc.origen === 'LICITANK' ? Math.round(neto * 0.19) : Math.max(0, oc.total - neto);
                        return (
                          <div className="flex justify-between items-end gap-3 flex-wrap">
                            {oc.folio ? <button type="button" onClick={() => { setVerOcAbierto(false); setOcDocAbierta(oc.folio!); }} className="text-[11.5px] font-medium text-teal-700 hover:text-teal-900 print:hidden">Ver como documento de Obuma</button> : <span />}
                            <div className="w-56 space-y-0.5 text-[11px]">
                              <div className="flex justify-between"><span className="text-zinc-400">Subtotal mercadería</span><span className="tabular-nums">{fmtCLP(oc.subtotal)}</span></div>
                              {oc.flete > 0 && <div className="flex justify-between"><span className="text-zinc-400">Flete</span><span className="tabular-nums">{fmtCLP(oc.flete)}</span></div>}
                              <div className="flex justify-between"><span className="text-zinc-400">Descuento</span><span className="tabular-nums">{fmtCLP(0)}</span></div>
                              <div className="flex justify-between border-t border-zinc-200 pt-0.5"><span className="text-zinc-500">Neto</span><span className="tabular-nums">{fmtCLP(neto)}</span></div>
                              <div className="flex justify-between"><span className="text-zinc-400">IVA 19%</span><span className="tabular-nums">{fmtCLP(iva)}</span></div>
                              <div className="flex justify-between font-semibold text-zinc-800 border-t border-zinc-200 pt-0.5"><span>Total con IVA</span><span className="tabular-nums">{fmtCLP(neto + iva)}</span></div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
