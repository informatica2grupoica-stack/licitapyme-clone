'use client';

// COSTEO — editor integrado (pestaña propia, arriba del Auditor Técnico), en pantalla completa.
//
// Reemplaza el ciclo "generar el Excel → bajarlo → llenarlo en Excel de verdad → volver a
// subirlo": acá se edita directo, con la MISMA cadena de fórmulas que trae la plantilla real
// (tabla-costeo-v3.xlsx, hoja "Costeo"):
//   Costo unitario neto   = Valor c/IVA / 1.19
//   Costo total neto      = Cantidad × Costo unitario
//   Precio unitario venta = Costo unitario × (1 + margen)      margen fijo de la plantilla: 27%
//   Precio total neto     = Cantidad × Precio unitario (truncado, sin decimales)
// El margen es UN número editable para todo el costeo (en la plantilla real es la misma
// constante ×1.27 repetida en cada fila) — nunca se tipea el precio de venta a mano, se deriva
// del costo, igual que en el Excel. Cada ítem trae además hasta 3 links (mismas columnas "Link 1/2/3"
// de la plantilla) para dejar dónde se cotizó.
//
// La "SECCIÓN COMPRAS" del Excel real (columnas L, M, N — verificado contra
// COSTEO_1271359-92-LE26, hoja "canasta 2") también está: Costo unit. REAL se tipea al comprar y
// las otras dos se derivan con SUS MISMAS fórmulas (M = L×E, N = (L/G)−1). Es lo que alimenta el
// bloque REAL del cuadro comparativo del costado.
//
// Al guardar, el backend (app/api/negocios/[id]/comercial/costeo-editor/route.ts) lo ingresa como
// una versión más del Motor Comercial — mismas 4 alertas, mismo auto-precarga del checklist que si
// se hubiera subido un .xlsx.
//
// Los ítems iniciales salen del manifiesto de viabilidad (adaptarViabilidadACosteo, mismo
// adaptador que usa generar-costeo.ts): una sola hoja si la licitación es global (suma alzada), o
// una hoja por línea si es por línea — el backend ya decide cuál corresponde.
import { Fragment, useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '@/app/components/ui/toast';
import { useSession } from '@/app/lib/session-context';
import { useConfirm } from '@/app/components/ui/confirm';
import { useCosteoFlotante, type CosteoEstadoHeredado } from '@/app/components/CosteoFlotanteContext';
// Cuadro comparativo (venta/costo/utilidad/margen, estimado vs real, distancia al presupuesto):
// misma aritmética que el bloque que el comercial arma a mano al pie del Excel. Módulo sin
// dependencias, compartido — acá NO se duplica ninguna de esas fórmulas.
import { calcularComparativo, entradaComparativoDeFilas, costoRealDeFila, alertasDeDesvio, recargoParaMargen, margenDeRecargo, parsearMargenVenta, valorConIvaParaPrecio, truncarPrecio, esLinkDeProducto, tieneRespaldoLink, IVA, type Comparativo } from '@/app/lib/costeo-comparativo';
import { IconFilter, IconChevronDown, IconSortAscending, IconSortDescending, IconCalculator as Calculator,IconLoader2 as Loader2, IconPlus as Plus, IconTrash as Trash2, IconRefresh as RefreshCw, IconDeviceFloppy as Save, IconAlertTriangle as AlertTriangle, IconShieldCheck as ShieldCheck, IconWand as Sparkles, IconMaximize as Maximize2, IconX as X, IconExternalLink as ExternalLink, IconArrowLeft as ArrowLeft, IconLayoutBoardSplit as SplitSquareHorizontal, IconArrowMerge as Combine, IconFileSearch as FileSearch, IconLink as LinkIcon, IconPictureInPicture as PictureInPicture2, IconMinimize as Minimize2, IconEye as Eye, IconPhotoPlus as PhotoPlus, IconFileSpreadsheet as FileSpreadsheet, IconDownload as Download, IconHistory as History } from '@tabler/icons-react';

import { mezclarCosteos } from '@/app/lib/costeo-editor-mezcla';
import { leerNumeroCL, formatearPesosDigitado, posicionCursor } from '@/app/lib/costeo-numeros';
import { corregirDesdeViabilidad, fusionarConViabilidad, filasQueViabilidadYaNoTrae, quitarFilasQueViabilidadYaNoTrae, itemsFaltantes, separarPorLinea, unirEnUnaHoja, separarPorSecciones, seccionesDelCosteo, type ItemsEsperados } from '@/app/lib/costeo-editor-fusion';
import { alertasIntegridad, type ReferenciaIntegridad } from '@/app/lib/costeo-integridad';
import { CitasCantidad } from './CitasCantidad';
import { validarCosteo, resumenValidacion, huellaCosteo, controlDeCosteo, type FuenteDocumento, type ItemDocumento, type Confirmacion } from '@/app/lib/costeo-validacion';

const MARGEN_VENTA_DEFECTO = 27;

interface FilaEditor {
  id: string;
  item: number;
  // Número REAL de línea de la licitación — puede diferir de `item` (que es solo la posición
  // visual dentro de la hoja). Se usa para cruzar contra el Auditor Técnico; editable por si la
  // detección automática se equivoca o para etiquetar una fila agregada a mano.
  lineaReal: number | null;
  detalle: string;
  // Texto original del detalle antes de complementarlo a mano; lo agregado se pinta en rojo. Ver FilaEditorCosteo.
  detalleBase?: string | null;
  // Texto largo que complementa el detalle (columna «Complemento»). Ver FilaEditorCosteo.
  complemento?: string | null;
  unidad: string;
  skuProveedor: string;
  cantidad: number | null;
  valorConIva: number | null;
  // Costo unitario NETO realmente pagado, cuando se sabe (factura/OC). Alimenta el bloque "REAL"
  // del cuadro comparativo. Vacío mientras no se conozca — nunca se copia del estimado.
  costoRealUnitario: number | null;
  // Recargo sobre el costo de ESTA fila, en %. null/undefined = hereda el de la hoja, y esa el del
  // costeo completo. El global sigue siendo el que manda: esto es el clic puntual sobre un ítem
  // que se vende con otro margen, como en el Excel del asistente (1114-12-LE26: ×2,1 la plataforma
  // satelital y ×2,0 el sensor, en la misma hoja) — ver FilaEditorCosteo en costeo-editor.ts.
  margenVenta?: number | null;
  // Foto del producto (URL pública en R2) — columna «Imagen», justo después del detalle. Ver FilaEditorCosteo.
  imagenUrl?: string | null;
  link1: string; link2: string; link3: string;
  // Fila agregada por el perfil de Compras: solo esas puede editar y borrar (ver costeo-compras.ts).
  agregadoPorCompras?: boolean;
  // Fila (ofertada o costo adicional) que agregó Compras con el permiso correspondiente: Compras puede editarla y borrarla.
  propiaCompras?: boolean;
  // Costo adicional a mano (flete, despacho…): se escribe el «Costo total neto» directo. Suma al costo y al margen, no se vende.
  // Ver FilaEditorCosteo en costeo-editor.ts.
  esCostoAdicional?: boolean;
  costoAdicionalNeto?: number | null;
}
// ofertamos: ¿se oferta esta hoja/línea? default true. Apagarla la saca de los totales y de lo
// que "Actualizar" vuelve a traer — ver GrupoEditorCosteo en app/lib/costeo-editor.ts (misma idea,
// duplicada acá porque este archivo es un Client Component y se mantiene autocontenido).
interface GrupoEditor {
  nombre: string; linea: number | null; ofertamos: boolean; filas: FilaEditor[];
  // Tope (presupuesto NETO) de ESTA línea/canasta — ver GrupoEditorCosteo en costeo-editor.ts.
  // null/undefined = el que resuelva presupuestoDeHoja (el de su línea, o el global si el costeo
  // es de una sola hoja). El presupuesto casi nunca es uno solo para todo.
  presupuestoNeto?: number | null;
  // Recargo sobre el costo de ESTA hoja, en %. null = usa el del costeo completo. En el Excel real
  // cada canasta tiene el suyo (×1,25 en una, ×1,34 en la otra) — ver GrupoEditorCosteo.
  margenVenta?: number | null;
}
// Exportado: CosteoFlotanteContext.tsx lo usa para tipar el traspaso de lo editado (sin guardar)
// de la instancia embebida a la instancia flotante global — ver `estadoHeredado` más abajo.
export interface EstadoEditor {
  modalidad: 'suma_alzada' | 'por_linea' | 'por_categoria';
  margenVenta: number;
  grupos: GrupoEditor[];
}
interface Alerta { codigo: string; descripcion: string; detalle: string }

const fmtCLP = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);

const nuevaFila = (item: number): FilaEditor => ({
  id: Math.random().toString(36).slice(2, 10), item, lineaReal: null, detalle: '', unidad: 'UN', skuProveedor: '',
  cantidad: null, valorConIva: null, costoRealUnitario: null, link1: '', link2: '', link3: '',
});

/** MISMA cadena de fórmulas que la plantilla real (F→G→H→I→J→K) — ver cabecera del archivo. */
function calcularFormulas(f: FilaEditor, margenVenta: number) {
  const costoUnitario = f.valorConIva != null ? f.valorConIva / 1.19 : null;
  const costoTotal = f.cantidad != null && costoUnitario != null ? f.cantidad * costoUnitario : null;
  const precioUnitario = costoUnitario != null ? costoUnitario * (1 + margenVenta / 100) : null;
  const precioUnitarioSinDecimales = precioUnitario != null ? truncarPrecio(precioUnitario) : null;
  const precioTotal = f.cantidad != null && precioUnitarioSinDecimales != null ? f.cantidad * precioUnitarioSinDecimales : null;
  return { costoUnitario, costoTotal, precioUnitarioSinDecimales, precioTotal };
}

/** Recargo con el que vende ESTA hoja: el suyo si lo tiene, si no el del costeo completo. */
function margenDeGrupo(grp: GrupoEditor, general: number): number {
  return Number.isFinite(grp.margenVenta as number) ? (grp.margenVenta as number) : general;
}
/** …y el de UNA fila: el suyo, si no el de su hoja, si no el global. Misma cascada de tres niveles
 *  que margenDeFila en app/lib/costeo-editor.ts (el backend recalcula todo con ella al guardar). */
function margenDeFila(f: FilaEditor, grp: GrupoEditor, general: number): number {
  return Number.isFinite(f.margenVenta as number) ? (f.margenVenta as number) : margenDeGrupo(grp, general);
}
/** El link del producto es obligatorio en toda fila ya COTIZADA (con "Valor c/IVA" cargado): sin
 *  él, el precio con el que se oferta no tiene de dónde volver a revisarse. Las filas todavía sin
 *  cotizar se pueden guardar igual — el costeo se llena de a poco. Espejo de filasSinLink en
 *  app/lib/costeo-editor.ts, que es donde el guardado se corta de verdad. */
function faltaLink(f: FilaEditor): boolean {
  return !f.agregadoPorCompras && !f.esCostoAdicional && f.valorConIva != null && !tieneRespaldoLink(f.link1);
}

/** ¿Cuántas filas de la hoja tienen recargo propio? Solo para avisarlo en el cuadro comparativo:
 *  ahí el "% Margen" es un promedio ponderado y no coincide con ningún número tipeado. */
function filasConMargenPropio(grp: GrupoEditor): number {
  return grp.filas.filter(f => Number.isFinite(f.margenVenta as number)).length;
}

// Los ítems que agrega Compras son gasto extra: no se venden, así que no entran a venta ni a costo
// estimado (solo a "gastos adicionales" del comparativo real).
function totalGrupo(grp: GrupoEditor, general: number) {
  return grp.filas.reduce((s, f) => s + (f.agregadoPorCompras || f.esCostoAdicional ? 0 : (calcularFormulas(f, margenDeFila(f, grp, general)).precioTotal ?? 0)), 0);
}
function costoGrupo(grp: GrupoEditor, general: number) {
  return grp.filas.reduce((s, f) => s + (f.agregadoPorCompras ? 0 : f.esCostoAdicional ? (f.costoAdicionalNeto ?? 0) : (calcularFormulas(f, margenDeFila(f, grp, general)).costoTotal ?? 0)), 0);
}
/** Productos de las hojas que no se ofertan. */
const filasApagadas = (e: EstadoEditor | null | undefined) =>
  (e?.grupos ?? []).filter(g => g.ofertamos === false).reduce((n, g) => n + g.filas.filter(f => f.detalle?.trim() && !f.esCostoAdicional && !f.agregadoPorCompras).length, 0);
/** ¿Qué tope (presupuesto NETO) le corresponde a ESTA hoja? En la mayoría de las licitaciones el
 *  presupuesto se publica POR LÍNEA y el global es solo la suma, así que comparar una línea contra
 *  el global da una distancia inventada — caso real 1271359-92-LE26: la canasta 2 contra el global
 *  ($33.040.000) parecía tener 40% de holgura, y contra SU tope ($21.478.000 c/IVA = $18.048.739
 *  neto) iba 8% por encima. Orden: lo escrito a mano → el de la línea de la hoja → el global, y
 *  este último SOLO si el costeo es de una sola hoja (si hay varias, el global no es tope de
 *  ninguna). Sin tope conocido devuelve null y el cuadro pide escribirlo. */
function presupuestoDeHoja(
  grp: GrupoEditor,
  grupos: GrupoEditor[],
  porLinea: Record<number, number>,
  global: number | null,
): { valor: number | null; fuente: 'manual' | 'linea' | 'global' | null } {
  if (grp.presupuestoNeto != null) return { valor: grp.presupuestoNeto, fuente: 'manual' };
  // Línea de la hoja: la suya, o la única línea real que tengan todas sus filas.
  const lineasDeFilas = new Set(grp.filas.map(f => f.lineaReal).filter((n): n is number => n != null));
  const linea = grp.linea ?? (lineasDeFilas.size === 1 ? [...lineasDeFilas][0] : null);
  if (linea != null && porLinea[linea] != null) return { valor: porLinea[linea], fuente: 'linea' };
  if (grupos.length === 1 && global != null) return { valor: global, fuente: 'global' };
  return { valor: null, fuente: null };
}

/** Costo REAL total de una fila — el que se pagó, no el cotizado. null si todavía no se cargó.
 *  Misma regla que el backend (costoRealDeFila): un gasto extra sin cantidad cuenta como 1. */
function costoRealFila(f: FilaEditor): number | null {
  return costoRealDeFila({ esExtra: !!f.agregadoPorCompras || !!f.esCostoAdicional, cantidad: f.cantidad, costoRealUnitario: f.costoRealUnitario });
}
function costoRealGrupo(grp: GrupoEditor) {
  return grp.filas.reduce((s, f) => s + (costoRealFila(f) ?? 0), 0);
}

// Estética de planilla real (pedido del usuario, 02-sep-2026): líneas de grilla finas en cada
// celda, letras de columna + números de fila como en Excel/Sheets, celda activa con borde azul
// grueso, celdas con fórmula con un tinte gris que las distingue de las que se tipean a mano.
const GRID_BORDE = '#d0d3d8';
// Costeo grande. En computador la planilla ocupa el alto que sobra. En el celular la cabecera y el cuadro se comían todo el alto y solo se
// veían los títulos: ahí la página entera baja con el dedo y la planilla tiene su propio alto.
const CLS_COSTEO_GRANDE = 'hoja-costeo fixed inset-0 z-[100] bg-zinc-100 flex flex-col max-md:block max-md:overflow-y-auto';
const CLS_CUERPO_GRANDE = 'flex-1 min-h-0 p-2 flex flex-col gap-2';
const CLS_HOJA_GRANDE = 'flex-1 min-h-0 min-w-0 flex max-md:flex-none max-md:h-[70vh]';
const FUENTE_HOJA = "Calibri, 'Segoe UI', Arial, sans-serif";
const LETRAS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S'];

function celdaInput(extra = '') {
  return `w-full h-full bg-transparent text-[12.5px] px-1.5 py-1 outline-none disabled:opacity-60 ` +
    `focus:ring-2 focus:ring-inset focus:ring-[#1a73e8] focus:bg-[#e8f0fe]/40 ${extra}`;
}

/** Parte `actual` en [antes, agregado, después] respecto del texto original `base`: prefijo y sufijo
 *  comunes quedan normales, lo del medio es lo que se complementó. */
function partesComplemento(base: string | null | undefined, actual: string): [string, string, string] {
  if (!base || base === actual) return [actual, '', ''];
  let p = 0;
  while (p < base.length && p < actual.length && base[p] === actual[p]) p++;
  let s = 0;
  while (s < base.length - p && s < actual.length - p && base[base.length - 1 - s] === actual[actual.length - 1 - s]) s++;
  return [actual.slice(0, p), actual.slice(p, actual.length - s), actual.slice(actual.length - s)];
}

/** Detalle de producto: al editar es un input normal; en reposo muestra lo complementado en rojo. */
function CeldaDetalle({ value, base, onChange, disabled, placeholder }: {
  value: string; base?: string | null; onChange: (v: string, alEmpezar: string) => void; disabled?: boolean; placeholder?: string;
}) {
  const [editando, setEditando] = useState(false);
  const alEmpezar = useRef(value);
  const [antes, agregado, despues] = partesComplemento(base, value);
  if (!editando && agregado.trim()) {
    return (
      <div tabIndex={disabled ? -1 : 0} onFocus={() => !disabled && setEditando(true)} onClick={() => !disabled && setEditando(true)}
        className="w-full h-full text-[12.5px] px-1.5 py-1 truncate cursor-text" title={value}>
        {antes}<span className="text-red-600 font-medium">{agregado}</span>{despues}
      </div>
    );
  }
  return (
    <input value={value} onChange={e => onChange(e.target.value, alEmpezar.current)} disabled={disabled} className={celdaInput()} placeholder={placeholder}
      autoFocus={editando} onFocus={() => { alEmpezar.current = value; setEditando(true); }} onBlur={() => setEditando(false)} />
  );
}

/** Complemento del detalle: texto largo (pegado o escrito) que no cabe en la celda. Vacío → «+» abre un
 *  modal para escribirlo/pegarlo; con texto → se ve en rojo y al hacer clic abre un globo editable. */
function CeldaComplemento({ value, onChange, disabled }: {
  value: string | null | undefined; onChange: (v: string | null) => void; disabled?: boolean;
}) {
  const [abierto, setAbierto] = useState<'modal' | 'globo' | null>(null);
  const [borrador, setBorrador] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const texto = (value ?? '').trim();
  const abrir = (el: HTMLElement) => {
    setBorrador(value ?? '');
    if (texto) { const r = el.getBoundingClientRect(); setPos({ x: Math.min(r.left, window.innerWidth - 340), y: r.bottom + 4 }); }
    setAbierto(texto ? 'globo' : 'modal');
  };
  const guardar = () => { onChange(borrador.trim() ? borrador.trim() : null); setAbierto(null); };
  const cuerpo = (
    <textarea value={borrador} onChange={e => setBorrador(e.target.value)} autoFocus rows={abierto === 'modal' ? 10 : 6}
      placeholder="Pega o escribe el complemento del detalle del producto"
      className="w-full text-[12.5px] text-red-600 border border-zinc-300 rounded-md p-2 outline-none focus:ring-2 focus:ring-[#1a73e8]" />
  );
  const botones = (
    <div className="flex justify-end gap-2 mt-2">
      <button type="button" onClick={() => setAbierto(null)} className="px-3 py-1 text-[12px] rounded-md border border-zinc-300 text-zinc-600 hover:bg-zinc-50">Cancelar</button>
      <button type="button" onClick={guardar} className="px-3 py-1 text-[12px] rounded-md bg-teal-600 text-white font-semibold hover:bg-teal-700">Guardar</button>
    </div>
  );
  return (
    <>
      <button type="button" disabled={disabled && !texto} onClick={e => abrir(e.currentTarget)} title={texto || 'Agregar complemento al detalle'}
        className="w-full h-full px-1.5 text-left text-[12.5px] truncate text-red-600 hover:bg-[#e8f0fe]/40 disabled:cursor-default">
        {texto || <span className="text-zinc-300">{disabled ? '' : '+ Complemento'}</span>}
      </button>
      {abierto && typeof document !== 'undefined' && createPortal(
        abierto === 'modal' ? (
          <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4" onMouseDown={e => { if (e.target === e.currentTarget) setAbierto(null); }}>
            <div className="bg-white rounded-xl shadow-flotante w-full max-w-xl p-4">
              <p className="text-[13px] font-semibold text-zinc-800 mb-2">Complemento del detalle</p>
              {cuerpo}{botones}
            </div>
          </div>
        ) : (
          <div className="fixed inset-0 z-[100]" onMouseDown={e => { if (e.target === e.currentTarget) setAbierto(null); }}>
            <div className="absolute bg-white rounded-xl shadow-flotante border border-zinc-200 p-3 w-[330px]" style={{ left: pos?.x ?? 0, top: pos?.y ?? 0 }}>
              {cuerpo}{botones}
            </div>
          </div>
        ),
        document.body,
      )}
    </>
  );
}

const pesosDeNumero = (n: number | null) => (n == null ? '' : `$ ${new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(n)}`);

/** Casilla numérica de la planilla. Es de texto a propósito: con type="number" la rueda del ratón cambiaba la cantidad
 *  sin querer y «1.000» quedaba como 1. `onSalir` avisa al dejar la casilla (no en cada tecla). */
function CeldaNumero({ value, onChange, disabled, moneda, onSalir, className, placeholder, title }: {
  value: number | null; onChange: (v: number | null) => void; disabled?: boolean; moneda?: boolean;
  onSalir?: (v: number | null) => void; className?: string; placeholder?: string; title?: string;
}) {
  const [borrador, setBorrador] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (cursor.current != null) ref.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  });
  // La cantidad se muestra sin puntos de miles: así, al seguir escribiendo sobre ella, el punto no pasa a ser decimal.
  const mostrar = (n: number | null) => (moneda ? pesosDeNumero(n) : n == null ? '' : String(n).replace('.', ','));
  return (
    <input
      ref={ref}
      value={borrador ?? mostrar(value)}
      inputMode="decimal"
      disabled={disabled}
      title={title}
      placeholder={placeholder ?? ''}
      className={className ?? celdaInput('text-right tabular-nums')}
      onChange={e => {
        const crudo = e.target.value;
        if (!moneda) {
          const txt = crudo.replace(/[^\d.,]/g, '');
          setBorrador(txt);
          onChange(leerNumeroCL(txt));
          return;
        }
        // Un monto PEGADO puede traer punto decimal («12990.50»); en lo tecleado el punto es de miles.
        const pegado = (e.nativeEvent as InputEvent).inputType === 'insertFromPaste' ? leerNumeroCL(crudo) : null;
        const { texto, valor } = formatearPesosDigitado(pegado != null ? String(pegado).replace('.', ',') : crudo);
        if (pegado == null) cursor.current = posicionCursor(crudo, e.target.selectionStart ?? crudo.length, texto);
        setBorrador(texto);
        onChange(valor);
      }}
      onBlur={() => { if (borrador != null) onSalir?.(value); setBorrador(null); }}
    />
  );
}

/** «Precio unit. venta» editable, solo administradores (14-dic-2026): se escribe el precio y, con el margen de la fila, el sistema
 *  despeja el Valor c/IVA; de ahí salen solos el costo unitario, el costo total y el precio total. Vaciar la celda no cambia nada. */
function CeldaPrecioVenta({ precio, fondo, disabled, onAvisar, onFijarPrecio }: {
  precio: number | null; fondo: string; disabled?: boolean;
  onAvisar: () => Promise<boolean>; onFijarPrecio: (precio: number) => void;
}) {
  const [borrador, setBorrador] = useState<string | null>(null);
  const mostrar = (n: number | null) => (n == null ? '' : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 }).format(n));
  const confirmar = () => {
    const txt = borrador;
    setBorrador(null);
    if (txt == null) return;
    const p = Math.trunc(leerNumeroCL(txt) ?? NaN);
    if (!Number.isFinite(p) || p <= 0 || p === precio) return;              // vacío, basura o sin cambios: no se toca nada
    onFijarPrecio(p);
  };
  return (
    <input
      value={borrador ?? mostrar(precio)}
      disabled={disabled}
      inputMode="numeric"
      tabIndex={-1}                                                       // Tab salta las fórmulas: pasar por ellas no debe abrir el aviso
      onFocus={async e => { const el = e.target; if (!(await onAvisar())) el.blur(); }}
      onChange={e => setBorrador(e.target.value)}
      onBlur={confirmar}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setBorrador(null); }}
      placeholder="—"
      title="Solo administradores: escribe el precio de venta y el sistema calcula el Valor c/IVA y el costo con el % margen de la fila."
      className={celdaInput('text-right tabular-nums text-zinc-600')}
      style={{ background: fondo }}
    />
  );
}

/** «Costo total neto» editable en una fila normal: se escribe el total y el sistema despeja el Valor c/IVA (total ÷ cantidad × 1,19) para que la
 *  fórmula cantidad × costo unitario siga dando justo ese total. Sin cantidad se toma 1 (un flete, un pago único). Vaciarla borra el Valor c/IVA. */
function CeldaCostoTotal({ costoTotal, fondo, disabled, onAvisar, onFijarTotal }: {
  costoTotal: number | null; fondo: string; disabled?: boolean;
  onAvisar: () => Promise<boolean>; onFijarTotal: (total: number | null) => void;
}) {
  const [borrador, setBorrador] = useState<string | null>(null);
  const mostrar = (n: number | null) => (n == null ? '' : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 }).format(n));
  const confirmar = () => {
    const txt = borrador;
    setBorrador(null);
    if (txt == null) return;
    if (txt.trim() === '') { onFijarTotal(null); return; }
    const t = Math.round(leerNumeroCL(txt) ?? NaN);
    if (!Number.isFinite(t) || t <= 0 || (costoTotal != null && t === Math.round(costoTotal))) return;
    onFijarTotal(t);
  };
  return (
    <input
      value={borrador ?? mostrar(costoTotal)}
      disabled={disabled}
      inputMode="numeric"
      tabIndex={-1}                                                       // Tab salta las fórmulas: pasar por ellas no debe abrir el aviso
      onFocus={async e => { const el = e.target; if (!(await onAvisar())) el.blur(); }}
      onChange={e => setBorrador(e.target.value)}
      onBlur={confirmar}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setBorrador(null); }}
      placeholder="—"
      title="Se calcula como cantidad × costo unitario. Si escribes aquí un total, la fila pasa a ser un costo a mano: suma al costo y no se vende."
      className={celdaInput('text-right tabular-nums text-zinc-600')}
      style={{ background: fondo }}
    />
  );
}

/** El % margen sobre la venta se muestra igual en la cabecera, la planilla y el cuadro: un decimal como máximo. */
const txtMargen = (m: number) => String(Math.round(m * 10) / 10).replace('.', ',');

/** Recargo de UNA fila. Vacía = hereda (muestra en gris el que le toca por la hoja/el costeo
 *  completo); con número propio queda en azul, para que se vea de un vistazo cuál se tocó a mano.
 *
 *  Lo tipeado lo lee parsearRecargo (acepta "110" y también "x2,1", que es como está escrito en el
 *  Excel del asistente). Se confirma con Enter o al salir, no en cada tecla: escribiendo "110" el
 *  paso intermedio "1" recalcularía la fila por un instante. Borrar el contenido devuelve la fila
 *  a lo que mande el costeo completo. */
function CeldaMargenFila({ propio, efectivo, onChange, disabled }: {
  propio: number | null;                 // el recargo tipeado en ESTA fila (null = hereda)
  efectivo: number;                      // el que se está aplicando de verdad
  onChange: (v: number | null) => void;
  disabled?: boolean;
}) {
  const [borrador, setBorrador] = useState<string | null>(null);
  const txtDe = (n: number) => txtMargen(margenDeRecargo(n));
  const confirmar = () => {
    const txt = borrador;
    setBorrador(null);
    if (txt == null) return;
    const r = parsearMargenVenta(txt);
    if (r === undefined) return;                                 // basura: se descarta, queda lo que había
    onChange(r);                                                 // null = vaciar, vuelve a heredar
  };
  return (
    <input
      value={borrador ?? (propio == null ? '' : txtDe(propio))}
      disabled={disabled}
      onChange={e => setBorrador(e.target.value)}
      onBlur={confirmar}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setBorrador(null); }}
      placeholder={txtDe(efectivo)}
      title={propio == null
        ? `Hereda ${txtDe(efectivo)}% sobre la venta (×${(1 + efectivo / 100).toFixed(2).replace('.', ',')} del costo). Escribe un número acá para venderle a ESTE ítem con otro margen — también vale "x2,1". Vacío = vuelve a heredar.`
        : `Margen propio de este ítem: ${txtDe(propio)}% sobre la venta (×${(1 + propio / 100).toFixed(2).replace('.', ',')} del costo). Borra la celda para volver al del costeo completo.`}
      className={`w-full h-full bg-transparent text-right text-[12.5px] tabular-nums px-1.5 py-1 outline-none disabled:opacity-60 ` +
        `focus:ring-2 focus:ring-inset focus:ring-[#1a73e8] focus:bg-[#e8f0fe]/40 ` +
        (propio == null ? 'text-zinc-400 placeholder:text-zinc-400' : 'font-semibold text-[#1a73e8]')}
    />
  );
}

// Foto del producto: miniatura + «ojo» para verla grande; sin foto, un botón para subirla. Quitarla/cambiarla solo si la fila se puede editar.
function CeldaImagen({ url, subiendo, disabled, onSubir, onQuitar, onVer }: {
  url: string | null | undefined; subiendo: boolean; disabled?: boolean;
  onSubir: (f: File) => void; onQuitar: () => void; onVer: () => void;
}) {
  const input = (
    <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
      onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onSubir(f); }} />
  );
  if (subiendo) return <div className="w-full h-full flex items-center justify-center text-teal-400"><Loader2 size={13} className="animate-spin" /></div>;
  if (!url) return disabled
    ? <div className="w-full h-full flex items-center justify-center text-zinc-300" title="Sin imagen">—</div>
    : (
      <label className="w-full h-full flex items-center justify-center cursor-pointer text-zinc-400 hover:text-teal-600" title="Subir una foto del producto (PNG, JPG o WEBP, hasta 5 MB)">
        <PhotoPlus size={15} />{input}
      </label>
    );
  return (
    <div className="w-full h-full flex items-center justify-center gap-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" className="h-5 w-5 object-cover rounded-sm border border-zinc-200" />
      <button type="button" onClick={onVer} title="Ver la imagen" className="p-0.5 text-zinc-500 hover:text-teal-600"><Eye size={14} /></button>
      {!disabled && (
        <>
          <label className="p-0.5 text-zinc-300 hover:text-teal-600 cursor-pointer" title="Cambiar la imagen"><PhotoPlus size={12} />{input}</label>
          <button type="button" onClick={onQuitar} title="Quitar la imagen" className="p-0.5 text-zinc-300 hover:text-rose-600"><X size={12} /></button>
        </>
      )}
    </div>
  );
}

const urlCompleta = (v: string) => { const t = v.trim(); return /^https?:\/\//i.test(t) ? t : `https://${t}`; };

function CeldaLink({ value, onChange, disabled, label }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; label: string;
}) {
  return (
    <div className="relative w-full h-full flex items-center">
      <input
        value={value}
        onChange={e => onChange(e.target.value)}
        disabled={disabled}
        placeholder={label}
        className={celdaInput('pr-5 truncate')}
      />
      {esLinkDeProducto(value) && (
        <button
          type="button"
          onClick={() => window.open(urlCompleta(value), '_blank', 'noopener,noreferrer')}
          title={value}
          className="absolute right-0.5 p-0.5 text-zinc-400 hover:text-teal-600"
        >
          <ExternalLink size={11} />
        </button>
      )}
    </div>
  );
}

// ── Cuadro comparativo ────────────────────────────────────────────────────────────────────────
// El mismo bloque que el comercial arma a mano al pie del Excel (pedido del usuario, 03-sep-2026,
// con la planilla real a la vista): a la izquierda lo ESTIMADO que sale del costeo, a la derecha lo
// REAL una vez comprado, y la distancia contra el presupuesto de la licitación. Los números salen
// todos de calcularComparativo (app/lib/costeo-comparativo.ts) — acá solo se pintan.
const CUADRO_AZUL = '#dbe5f1';
const CUADRO_SALMON = '#fbdac4';
const CUADRO_VERDE = '#d9ead3';
const CUADRO_AMARILLO = '#fff3b0';

const fmtPct = (n: number | null) =>
  n == null ? '—' : `${n.toFixed(1).replace('.', ',')}%`;

// ── Filtros por columna, como el autofiltro de Excel ─────────────────────────────────────────
// Solo de vista: no se guardan, no reordenan los ítems de verdad y no cambian los totales, el
// anexo ni el Excel exportado. Igual que en Excel, el filtro es una foto: una fila que se edita y
// deja de calzar no desaparece mientras se escribe, y una fila nueva se ve hasta volver a filtrar.
type TipoFiltro = 'texto' | 'numero' | 'dato';
interface FiltroColumna { excluidos: string[]; min: number | null; max: number | null }
interface OrdenColumna { col: string; dir: 'asc' | 'desc' }
interface VistaFiltrada { visibles: string[]; conocidas: string[] }
const VACIAS = '(Vacías)';

function variacionFila(f: FilaEditor, costoUnitario: number | null): number | null {
  return !f.agregadoPorCompras && !f.esCostoAdicional && f.costoRealUnitario != null && costoUnitario ? (f.costoRealUnitario / costoUnitario - 1) * 100 : null;
}
const formulasDe = (f: FilaEditor, grp: GrupoEditor, general: number) => calcularFormulas(f, margenDeFila(f, grp, general));
// Mismo valor que muestra cada celda de la grilla (un costo adicional no tiene valor c/IVA ni precio).
const COLUMNAS_FILTRO: Record<string, { tipo: TipoFiltro; valor: (f: FilaEditor, grp: GrupoEditor, general: number) => string | number | null | undefined }> = {
  'Ítem': { tipo: 'numero', valor: f => f.item },
  'Detalle de producto': { tipo: 'texto', valor: f => f.detalle },
  'Complemento': { tipo: 'texto', valor: f => f.complemento },
  'Imagen': { tipo: 'dato', valor: f => f.imagenUrl },
  'Unidad': { tipo: 'texto', valor: f => f.unidad },
  'Sku proveedor': { tipo: 'texto', valor: f => f.skuProveedor },
  'Cantidad': { tipo: 'numero', valor: f => f.cantidad },
  'Valor c/IVA': { tipo: 'numero', valor: f => (f.esCostoAdicional ? null : f.valorConIva) },
  'Costo unit. neto': { tipo: 'numero', valor: (f, g, m) => (f.esCostoAdicional ? null : formulasDe(f, g, m).costoUnitario) },
  'Costo total neto': { tipo: 'numero', valor: (f, g, m) => (f.esCostoAdicional ? f.costoAdicionalNeto : formulasDe(f, g, m).costoTotal) },
  '% margen': { tipo: 'numero', valor: (f, g, m) => (f.esCostoAdicional || f.agregadoPorCompras ? null : margenDeRecargo(margenDeFila(f, g, m))) },
  'Precio unit. venta': { tipo: 'numero', valor: (f, g, m) => (f.esCostoAdicional ? null : formulasDe(f, g, m).precioUnitarioSinDecimales) },
  'Precio total neto': { tipo: 'numero', valor: (f, g, m) => (f.esCostoAdicional ? null : formulasDe(f, g, m).precioTotal) },
  'Costo unit. REAL': { tipo: 'numero', valor: f => f.costoRealUnitario },
  'Costo total REAL': { tipo: 'numero', valor: f => costoRealFila(f) },
  'VARIACIÓN': { tipo: 'numero', valor: (f, g, m) => variacionFila(f, formulasDe(f, g, m).costoUnitario) },
  'Link 1': { tipo: 'dato', valor: f => f.link1 },
  'Link 2': { tipo: 'dato', valor: f => f.link2 },
  'Link 3': { tipo: 'dato', valor: f => f.link3 },};

function valorFiltro(col: string, f: FilaEditor, grp: GrupoEditor, general: number): string | number | null {
  const v = COLUMNAS_FILTRO[col].valor(f, grp, general);
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  return typeof v === 'string' ? v.trim() : v;
}
function claveFiltro(tipo: TipoFiltro, v: string | number | null): string {
  if (v == null) return VACIAS;
  if (tipo === 'dato') return 'Con dato';
  return typeof v === 'number' ? new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 }).format(v) : v;
}
function compararFiltro(a: string | number | null, b: string | number | null): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'es', { numeric: true, sensitivity: 'base' });
}
function pasaFiltro(tipo: TipoFiltro, v: string | number | null, flt: FiltroColumna): boolean {
  if (flt.excluidos.includes(claveFiltro(tipo, v))) return false;
  if (flt.min == null && flt.max == null) return true;
  return typeof v === 'number' && (flt.min == null || v >= flt.min) && (flt.max == null || v <= flt.max);
}
/** Valores distintos de la columna en la hoja (lista de casillas del menú), en orden, vacías al final. */
function valoresDeColumna(col: string, grp: GrupoEditor, general: number): { clave: string; n: number }[] {
  const { tipo } = COLUMNAS_FILTRO[col];
  const porClave = new Map<string, { clave: string; n: number; v: string | number | null }>();
  for (const f of grp.filas) {
    const v = valorFiltro(col, f, grp, general);
    const clave = claveFiltro(tipo, v);
    const prev = porClave.get(clave);
    if (prev) prev.n++; else porClave.set(clave, { clave, n: 1, v });
  }
  return [...porClave.values()].sort((a, b) => compararFiltro(a.v, b.v)).map(({ clave, n }) => ({ clave, n }));
}
function calcularVista(grp: GrupoEditor, general: number, filtros: Record<string, FiltroColumna>, orden: OrdenColumna | null): VistaFiltrada {
  let filas = grp.filas.filter(f => Object.entries(filtros).every(([col, flt]) => pasaFiltro(COLUMNAS_FILTRO[col].tipo, valorFiltro(col, f, grp, general), flt)));
  if (orden) {
    const s = orden.dir === 'asc' ? 1 : -1;
    filas = [...filas].sort((a, b) => {
      const va = valorFiltro(orden.col, a, grp, general), vb = valorFiltro(orden.col, b, grp, general);
      return va == null || vb == null ? compararFiltro(va, vb) : compararFiltro(va, vb) * s; // vacías siempre al final
    });
  }
  return { visibles: filas.map(f => f.id), conocidas: grp.filas.map(f => f.id) };
}
const numeroDeTexto = (t: string): number | null => {
  const n = Number(t.replace(/[$\s.]/g, '').replace(',', '.'));
  return t.trim() && Number.isFinite(n) ? n : null;
};

/** Menú de la flechita del encabezado: ordenar, buscar, casillas por valor y (en números) un rango. */
function MenuFiltroColumna({ col, valores, filtro, orden, x, y, onAplicar, onCerrar }: {
  col: string; valores: { clave: string; n: number }[]; filtro: FiltroColumna | undefined; orden: 'asc' | 'desc' | null;
  x: number; y: number; onAplicar: (filtro: FiltroColumna | null, orden: 'asc' | 'desc' | null) => void; onCerrar: () => void;
}) {
  const { tipo } = COLUMNAS_FILTRO[col];
  const [excluidos, setExcluidos] = useState(() => new Set(filtro?.excluidos ?? []));
  const [buscar, setBuscar] = useState('');
  const [desde, setDesde] = useState(filtro?.min != null ? String(filtro.min).replace('.', ',') : '');
  const [hasta, setHasta] = useState(filtro?.max != null ? String(filtro.max).replace('.', ',') : '');
  const q = buscar.trim().toLowerCase();
  const visibles = valores.filter(v => v.clave.toLowerCase().includes(q));
  const todos = visibles.every(v => !excluidos.has(v.clave));
  const alternar = (clave: string) => { const s = new Set(excluidos); if (s.has(clave)) s.delete(clave); else s.add(clave); setExcluidos(s); };
  const alternarTodos = () => { const s = new Set(excluidos); visibles.forEach(v => (todos ? s.add(v.clave) : s.delete(v.clave))); setExcluidos(s); };
  const aceptar = () => {
    // Con algo escrito en el buscador, como Excel: quedan solo los valores que calzan y están marcados.
    const exc = new Set(excluidos);
    if (q) valores.forEach(v => { if (!v.clave.toLowerCase().includes(q)) exc.add(v.clave); });
    const min = tipo === 'numero' ? numeroDeTexto(desde) : null;
    const max = tipo === 'numero' ? numeroDeTexto(hasta) : null;
    onAplicar(exc.size || min != null || max != null ? { excluidos: [...exc], min, max } : null, orden);
  };
  const etiquetasOrden = tipo === 'numero' ? ['De menor a mayor', 'De mayor a menor'] : ['Ordenar de A a Z', 'Ordenar de Z a A'];
  const itemMenu = 'w-full flex items-center gap-2 px-2 py-1 rounded text-left text-[12px] text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 disabled:hover:bg-transparent';
  return createPortal(
    <div className="fixed inset-0 z-[100]" onMouseDown={e => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="absolute bg-white rounded-md shadow-flotante border border-zinc-300 p-1.5 w-[260px] font-normal"
        style={{ left: Math.max(4, Math.min(x, window.innerWidth - 264)), top: Math.min(y, window.innerHeight - 420) }}
        onKeyDown={e => { if (e.key === 'Escape') onCerrar(); if (e.key === 'Enter') aceptar(); }}>
        <button type="button" className={itemMenu} onClick={() => onAplicar(filtro ?? null, orden === 'asc' ? null : 'asc')}>
          <IconSortAscending size={14} className={orden === 'asc' ? 'text-[#1a73e8]' : 'text-zinc-400'} />{etiquetasOrden[0]}
        </button>
        <button type="button" className={itemMenu} onClick={() => onAplicar(filtro ?? null, orden === 'desc' ? null : 'desc')}>
          <IconSortDescending size={14} className={orden === 'desc' ? 'text-[#1a73e8]' : 'text-zinc-400'} />{etiquetasOrden[1]}
        </button>
        <button type="button" className={itemMenu} disabled={!filtro} onClick={() => onAplicar(null, orden)}>
          <IconFilter size={14} className="text-zinc-400" />Borrar filtro de «{col}»
        </button>
        <div className="border-t border-zinc-200 my-1.5" />
        {tipo === 'numero' && (
          <div className="flex items-center gap-1.5 px-1 pb-1.5 text-[11.5px] text-zinc-500">
            <input value={desde} onChange={e => setDesde(e.target.value)} placeholder="Desde" inputMode="decimal"
              className="w-0 flex-1 border border-zinc-300 rounded px-1.5 py-1 text-[12px] text-zinc-800 outline-none focus:ring-2 focus:ring-[#1a73e8]" />
            a
            <input value={hasta} onChange={e => setHasta(e.target.value)} placeholder="Hasta" inputMode="decimal"
              className="w-0 flex-1 border border-zinc-300 rounded px-1.5 py-1 text-[12px] text-zinc-800 outline-none focus:ring-2 focus:ring-[#1a73e8]" />
          </div>
        )}
        {tipo !== 'dato' && (
          <input value={buscar} onChange={e => setBuscar(e.target.value)} placeholder="Buscar" autoFocus
            className="w-full border border-zinc-300 rounded px-1.5 py-1 text-[12px] outline-none focus:ring-2 focus:ring-[#1a73e8]" />
        )}
        <div className="mt-1.5 max-h-[220px] overflow-y-auto border border-zinc-200 rounded py-0.5">
          <label className="flex items-center gap-2 px-2 py-0.5 text-[12px] text-zinc-700 cursor-pointer hover:bg-zinc-50">
            <input type="checkbox" checked={todos} onChange={alternarTodos} />(Seleccionar todo)
          </label>
          {visibles.map(v => (
            <label key={v.clave} title={v.clave} className="flex items-center gap-2 px-2 py-0.5 text-[12px] text-zinc-700 cursor-pointer hover:bg-zinc-50">
              <input type="checkbox" checked={!excluidos.has(v.clave)} onChange={() => alternar(v.clave)} />
              <span className="flex-1 truncate">{v.clave}</span>
              <span className="text-[11px] text-zinc-400 tabular-nums">{v.n}</span>
            </label>
          ))}
          {visibles.length === 0 && <p className="px-2 py-1 text-[12px] text-zinc-400">Sin coincidencias</p>}
        </div>
        <div className="flex justify-end gap-1.5 mt-2">
          <button type="button" onClick={onCerrar} className="px-3 py-1 text-[12px] rounded-md border border-zinc-300 text-zinc-600 hover:bg-zinc-50">Cancelar</button>
          <button type="button" onClick={aceptar} className="px-3 py-1 text-[12px] rounded-md bg-[#1a73e8] text-white font-semibold hover:bg-[#1765cc]">Aceptar</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function FilaCuadro({ etiqueta, valor, fondo, fuerte, titulo, tono }: {
  etiqueta: string; valor: string; fondo?: string; fuerte?: boolean; titulo?: string;
  tono?: 'ok' | 'malo' | 'neutro';
}) {
  const color = tono === 'malo' ? 'text-rose-700' : tono === 'ok' ? 'text-emerald-700' : 'text-zinc-800';
  return (
    <tr title={titulo}>
      <td className="px-2 py-[3px] text-[11px] text-zinc-700 text-right whitespace-nowrap"
          style={{ border: `1px solid ${GRID_BORDE}`, background: fondo }}>{etiqueta}</td>
      <td className={`px-2 py-[3px] text-[11.5px] text-right tabular-nums ${fuerte ? 'font-semibold' : 'font-semibold'} ${color}`}
          style={{ border: `1px solid ${GRID_BORDE}` }}>{valor}</td>
    </tr>
  );
}

/** El "% Margen s/venta" del cuadro es un RESULTADO… pero es el número por el que se decide, así
 *  que también se puede fijar al revés: escribes el margen que quieres y el editor despeja el
 *  recargo de esa hoja (03-sep-2026 — el usuario intentaba editar el 20% y no pasaba nada, porque
 *  era texto). Se confirma con Enter o al salir del campo, no en cada tecla: escribiendo "25" el
 *  paso intermedio "2" recalcularía todo el costeo por un instante. */
function CeldaMargenObjetivo({ valor, onFijar, disabled }: {
  valor: number | null; onFijar: (m: number) => void; disabled?: boolean;
}) {
  const [borrador, setBorrador] = useState<string | null>(null);
  const confirmar = () => {
    const txt = borrador;
    setBorrador(null);
    if (txt == null || txt.trim() === '') return;
    const m = Number(txt.replace(',', '.'));
    if (recargoParaMargen(m) == null) return; // fuera de rango: se descarta y queda el valor real
    onFijar(m);
  };
  return (
    <input
      value={borrador ?? (valor == null ? '' : txtMargen(valor))}
      disabled={disabled}
      onChange={e => setBorrador(e.target.value)}
      onBlur={confirmar}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } if (e.key === 'Escape') setBorrador(null); }}
      placeholder="—"
      title="Editable: escribe el margen que quieres sobre la venta y el recargo sobre el costo se despeja solo (20% s/venta = 25% s/costo). Enter para confirmar."
      className="w-full bg-transparent text-right text-[11.5px] font-semibold text-zinc-800 tabular-nums outline-none focus:ring-2 focus:ring-inset focus:ring-[#1a73e8] focus:bg-[#e8f0fe]/40 disabled:opacity-60"
    />
  );
}

/** Input numérico con coma decimal (convención chilena) y al menos 2 decimales de precisión —
 *  pedido del usuario, 03-sep-2026: con type="number" no se podía escribir "14,45" (la coma no es
 *  un carácter válido ahí, y el separador que ese input entiende es el punto). Mismo patrón de
 *  borrador+confirmar-al-salir que CeldaMargenObjetivo: si se recalculara en cada tecla, escribir
 *  "14,45" pasaría por el estado intermedio "14," y el campo se pelearía con lo que el usuario está
 *  tipeando. El valor que se GUARDA conserva toda la precisión escrita; solo la que se MUESTRA se
 *  redondea a 2 decimales, para no ensuciar la celda con colas de punto flotante. */
function InputDecimalCL({ valor, onFijar, disabled, className, title }: {
  valor: number; onFijar: (v: number) => void; disabled?: boolean; className?: string; title?: string;
}) {
  const [borrador, setBorrador] = useState<string | null>(null);
  const confirmar = () => {
    const txt = borrador;
    setBorrador(null);
    if (txt == null) return;                                  // entrar y salir sin escribir no cambia nada
    if (txt.trim() === '') return;                            // vaciar y salir no puede dejar el costeo en 0 %
    const n = Number(txt.replace(',', '.'));
    if (!Number.isFinite(n)) return; // ilegible: se descarta y queda el valor anterior
    onFijar(n);
  };
  const mostrar = (n: number) => n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
  return (
    <input
      inputMode="decimal"
      value={borrador ?? mostrar(valor)}
      disabled={disabled}
      title={title}
      onChange={e => setBorrador(e.target.value)}
      onBlur={confirmar}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } if (e.key === 'Escape') setBorrador(null); }}
      className={className}
    />
  );
}

function CuadroComparativo({ comp, titulo, fuente, presupuestoManual, onPresupuesto, congelado, apagada, itemsConRecargoPropio, onMargenObjetivo, ancho = false }: {
  comp: Comparativo;
  titulo: string;                                   // qué línea/hoja es este cuadro
  fuente: 'manual' | 'linea' | 'global' | null;     // de dónde salió el tope que se está usando
  presupuestoManual: number | null;                 // lo escrito a mano en ESTA hoja (null = heredado)
  onPresupuesto: (v: number | null) => void;
  congelado: boolean;
  apagada: boolean;                                 // hoja marcada "no ofertamos"
  itemsConRecargoPropio: number;                    // filas que se venden con SU propio recargo
  onMargenObjetivo: (m: number) => void;            // fijar el margen s/venta → despeja el recargo
  /** DEBAJO de la planilla (pantalla completa): los mismos datos, apretados y en columnas, para que
   *  la planilla se lleve el alto en un notebook. Sin esto, la tarjeta apilada del panel. */
  ancho?: boolean;
}) {
  return (
    <div className={`bg-white border border-[#c6c6c6] shadow-sm ${ancho ? 'px-2 py-1 space-y-1 [&_td]:!py-0' : 'p-2.5 space-y-2.5'} ${apagada ? 'opacity-60' : ''}`} style={{ fontFamily: FUENTE_HOJA }}>
      {/* Un cuadro POR HOJA: cada línea/canasta se compara contra SU tope, nunca las dos juntas
          contra el global (pedido del usuario, 03-sep-2026, con el Excel de 1271359-92-LE26 a la
          vista: ahí cada canasta tiene su propia celda "Presupuesto iva incluido"). */}
      <p className="text-[10.5px] font-semibold text-zinc-500 px-1 flex items-center gap-1.5">
        <span className="truncate">{titulo}</span>
        {apagada && <span className="text-[9.5px] font-semibold text-zinc-400 flex-shrink-0">· no se oferta</span>}
      </p>
      <div className={ancho ? 'grid gap-x-3 gap-y-1 grid-cols-[repeat(auto-fit,minmax(260px,1fr))] items-start' : 'space-y-2.5'}>
      {/* ── Estimado: lo que sale del costeo ───────────────────────────────────────────────── */}
      <div className={ancho ? 'min-w-0 space-y-1' : 'space-y-2.5'}>
      <table className="border-collapse w-full">
        <tbody>
          {/* Neto arriba, junto al bloque del presupuesto neto, para compararlos de un vistazo
              (pedido del usuario, 20-oct-2026); el costo neto vive bajo el presupuesto, más abajo. */}
          <FilaCuadro etiqueta="Total neto venta" valor={fmtCLP(Math.round(comp.ventaNeta))} fondo={CUADRO_AZUL} fuerte titulo="Suma de la columna Precio total neto (solo hojas ofertadas)" />
          <FilaCuadro etiqueta="Venta IVA" valor={fmtCLP(Math.round(comp.ventaIva))} fondo={CUADRO_AZUL} titulo="IVA de la venta" />
          <FilaCuadro etiqueta="Total venta C/IVA" valor={fmtCLP(Math.round(comp.ventaConIva))} fondo={CUADRO_AZUL} titulo="= Precio total neto × 1,19" />
        </tbody>
      </table>
      {/* Segundo cuadro: utilidad y márgenes, separado de la venta (azules) a pedido del usuario. */}
      <table className="border-collapse w-full">
        <tbody>
          <FilaCuadro etiqueta="Utilidad total neta" valor={fmtCLP(Math.round(comp.utilidadEstimada))} fondo={CUADRO_VERDE} fuerte
                      tono={comp.utilidadEstimada < 0 ? 'malo' : 'ok'} titulo="= Total neto venta − Total costo neto" />
          {/* Única fila EDITABLE del bloque estimado: fijar acá el margen despeja el recargo. */}
          <tr title="Utilidad SOBRE LA VENTA. Se puede escribir: el recargo sobre el costo se ajusta solo.">
            <td className="px-2 py-[3px] text-[11px] text-zinc-700 text-right whitespace-nowrap" style={{ border: `1px solid ${GRID_BORDE}` }}>% Margen s/venta</td>
            <td className="px-2 py-[3px]" style={{ border: `1px solid ${GRID_BORDE}`, background: congelado ? undefined : '#fffdf3' }}>
              <CeldaMargenObjetivo valor={comp.margenEstimado} onFijar={onMargenObjetivo} disabled={congelado} />
            </td>
          </tr>
          <FilaCuadro etiqueta="% distancia del tope" valor={fmtPct(comp.distanciaPresupuesto)}
                      titulo="= 1 − (venta neta / presupuesto neto), igual que K20 del Excel. Negativo = la oferta se pasó del tope."
                      tono={comp.distanciaPresupuesto == null ? 'neutro' : comp.distanciaPresupuesto < 0 ? 'malo' : 'ok'} />
        </tbody>
      </table>

      {/* Con ítems de margen propio el "% Margen s/venta" de arriba es el promedio ponderado de la hoja. */}
      {itemsConRecargoPropio > 0 && (
        <p className={`text-[10px] text-[#1a73e8] px-1 ${ancho ? 'leading-tight' : '-mt-1.5'}`} title="Esos ítems tienen su propio margen en la columna '% margen' de la planilla. Al escribir el margen aquí o arriba puedes aplicarlo también a ellos.">
          {itemsConRecargoPropio} ítem{itemsConRecargoPropio === 1 ? '' : 's'} con margen propio
        </p>
      )}
      </div>


      {/* Presupuesto de la licitación. Se TIPEA CON IVA y el neto se deriva — igual que el Excel
          ("Presupuesto iva incluido" en F15, y K14 = F15/1,19): las bases publican el monto con
          IVA, así que pedir el neto obligaba a dividir a mano. Se precarga con el publicado que
          trae la viabilidad (el mismo que usa la alerta "Sobre presupuesto" del Motor Comercial) y
          se corrige cuando el tope real es por canasta y no el global. */}
      {/* El NETO manda: es el número contra el que se compara la oferta (la venta del costeo es
          neta) y el que alimenta "% distancia del tope". Antes vivía en una línea gris de 10 px
          bajo el input y el protagonista era el monto con IVA — al revés de cómo se usa (pedido
          del usuario, 04-sep-2026: "el neto es el que nos importa... dale más presencia"). Ahora
          el neto va grande arriba y el con IVA queda como lo que es: la casilla donde se tipea,
          porque así lo publican las bases. */}
      <div className={ancho ? 'min-w-0 space-y-1' : 'space-y-2.5'}>
      <div className="border border-amber-300" style={{ background: CUADRO_AMARILLO }}>
        <div className={ancho ? 'px-2 py-0.5 flex items-center gap-x-2' : 'px-2 pt-1.5 pb-1'}>
          <p className={`text-[10px] font-semibold text-amber-800/80 leading-none ${ancho ? 'order-1' : ''}`}>
            Presupuesto NETO · tope
          </p>
          <p className={`leading-none tabular-nums font-semibold ${ancho ? 'order-3 ml-auto whitespace-nowrap' : 'mt-1'} ${comp.presupuestoNeto == null ? 'text-[13px] text-amber-700/70' : `${ancho ? 'text-[15px]' : 'text-[19px]'} text-zinc-900`}`}
             title="El tope NETO de esta línea. Es el que se compara contra la oferta (Total neto venta) y del que sale el % de distancia.">
            {comp.presupuestoNeto == null ? 'sin tope' : fmtCLP(Math.round(comp.presupuestoNeto))}
          </p>
          <p className={`text-[10px] text-amber-800/70 ${ancho ? 'order-2 min-w-0 leading-tight' : 'mt-[3px] leading-snug'}`}>
            {comp.presupuestoNeto == null
              ? 'Escribe abajo el monto con IVA para ver la distancia.'
              : <>
                  {fuente === 'linea' && 'presupuesto de esta línea, del informe'}
                  {fuente === 'global' && 'presupuesto global de la licitación'}
                  {fuente === 'manual' && 'escrito a mano'}
                </>}
          </p>
        </div>
        <div className="flex items-center gap-1.5 px-2 py-[3px] bg-white/45 border-t border-amber-200">
          <span className="text-[10.5px] text-zinc-600 flex-1 leading-tight">Con IVA <span className="text-zinc-400">(así lo publican)</span></span>
          <CeldaNumero
            moneda
            value={presupuestoManual != null ? Math.round(presupuestoManual * IVA) : null}
            disabled={congelado}
            placeholder={fuente !== 'manual' && comp.presupuestoConIva != null ? pesosDeNumero(Math.round(comp.presupuestoConIva)) : 'escríbelo'}
            onChange={valor => onPresupuesto(valor == null ? null : valor / IVA)}
            className="w-[110px] bg-white border border-amber-300 text-right text-[11px] font-semibold text-zinc-700 px-1 py-[1px] outline-none tabular-nums disabled:opacity-60"
            title="Tope de ESTA línea, CON IVA. El neto de arriba (el que se compara contra la oferta) se calcula solo: monto / 1,19. Vacío = se usa el presupuesto de la línea que trae el informe."
          />
        </div>
      </div>
      {/* Total costo neto: mismo tamaño que el presupuesto neto, justo debajo, para ver de un
          vistazo cuánto del tope se va en costo. */}
      <div className={`border border-orange-300 px-2 ${ancho ? 'py-1 flex items-center justify-between gap-2' : 'pt-1.5 pb-1.5'}`} style={{ background: CUADRO_SALMON }}
           title="Suma de la columna Costo total neto — lo que se supuso al cotizar">
        <p className="text-[10px] font-semibold text-orange-900/70 leading-none">Total costo neto</p>
        <p className={`leading-none tabular-nums font-semibold text-zinc-900 ${ancho ? 'text-[15px]' : 'mt-1 text-[19px]'}`}>{fmtCLP(Math.round(comp.costoNetoEstimado))}</p>
      </div>
      {/* Utilidad total neta: también se muestra aquí (sigue en el cuadro Costeo de la izquierda). */}
      <div className={`border border-emerald-300 px-2 ${ancho ? 'py-1 flex items-center justify-between gap-2' : 'pt-1.5 pb-1.5'}`} style={{ background: CUADRO_VERDE }}
           title="= Total neto venta − Total costo neto">
        <p className="text-[10px] font-semibold text-emerald-900/70 leading-none">Utilidad total neta</p>
        <p className={`leading-none tabular-nums font-semibold ${ancho ? 'text-[15px]' : 'mt-1 text-[19px]'} ${comp.utilidadEstimada < 0 ? 'text-red-600' : 'text-zinc-900'}`}>{fmtCLP(Math.round(comp.utilidadEstimada))}</p>
      </div>
      </div>

      {/* ── Real: lo que de verdad costó ───────────────────────────────────────────────────── */}
      <div className={ancho ? 'min-w-0' : 'pt-1.5 border-t border-dashed border-zinc-300'}>
        <p className={`text-[10.5px] font-semibold text-zinc-500 px-1 ${ancho ? 'leading-tight' : 'mb-1'}`}
           title='Lo que se ofertó (Total neto) es un dato fijo. Lo demás de este bloque se calcula desde lo que en verdad pagaste al proveedor — se carga ítem por ítem en la planilla, columna "Costo unit. REAL", cuando llega la factura/OC. Mientras esa columna esté vacía, este bloque no tiene de dónde sacar el costo real y se ve en blanco: no es un error.'>
          COMPARATIVO REAL
        </p>
        <table className="border-collapse w-full">
          <tbody>
            <FilaCuadro etiqueta="Total neto" valor={fmtCLP(Math.round(comp.ventaNeta))} fondo={CUADRO_AZUL} titulo="La venta no cambia: es lo que se ofertó" />
            <FilaCuadro etiqueta="Total costo REAL" valor={comp.costoNetoReal != null ? fmtCLP(Math.round(comp.costoNetoReal)) : '—'} fondo={CUADRO_SALMON}
                        titulo="Suma de cantidad × costo real unitario de las filas que ya tienen costo real cargado, más los gastos adicionales" />
            {comp.gastosAdicionales > 0 && (
              <FilaCuadro etiqueta="↳ de eso, gastos adicionales" valor={fmtCLP(Math.round(comp.gastosAdicionales))} fondo={CUADRO_SALMON}
                          titulo="Gastos extra del costeo (flete, horas extra, imprevistos). Suman al costo real pero no a la venta: no se le vendió nada extra al cliente." />
            )}
            <FilaCuadro etiqueta="Utilidad neta REAL" valor={comp.utilidadReal != null ? fmtCLP(Math.round(comp.utilidadReal)) : '—'} fondo={CUADRO_VERDE} fuerte
                        tono={comp.utilidadReal == null ? 'neutro' : comp.utilidadReal < 0 ? 'malo' : 'ok'} />
            <FilaCuadro etiqueta="% Margen s/venta" valor={fmtPct(comp.margenReal)}
                        tono={comp.margenReal == null ? 'neutro' : comp.margenReal < 0 ? 'malo' : 'neutro'} />
            <FilaCuadro etiqueta="% de Variación" valor={fmtPct(comp.variacionCosto)}
                        titulo="= (costo real − costo estimado) / costo estimado. Negativo = se compró más barato de lo cotizado."
                        tono={comp.variacionCosto == null ? 'neutro' : comp.variacionCosto > 0 ? 'malo' : 'ok'} />
          </tbody>
        </table>
        {/* Un costo real a medio cargar da una utilidad inflada — se dice en vez de dejar que el
            número se lea como cierre. El nombre de la columna citado acá tiene que calzar EXACTO
            con el que ve el usuario en la planilla (línea ~837: 'Costo unit. REAL') — antes decía
            "Costo real unit." (orden de palabras invertido) y el usuario, buscando esa columna,
            no la encontraba: reportó "no sé qué es esto, no se llena" el 03-sep-2026. */}
        {alertasDeDesvio(comp).map(a => (
          <p key={a.codigo} className="mt-1 mx-1 px-2 py-1 rounded border border-rose-200 bg-rose-50 text-[10.5px] font-semibold text-rose-700 leading-snug">
            ⚠ {a.mensaje}
          </p>
        ))}
        <p className={`text-[10px] text-zinc-400 px-1 ${ancho ? 'mt-0.5 leading-tight' : 'mt-1 leading-snug'}`}>
          {comp.filasConCostoReal === 0
            ? 'Vacío porque falta el costo REAL: se llena a mano, ítem por ítem, en la columna "Costo unit. REAL" de la planilla (a la derecha de "Precio total neto") cuando compres. Mientras no la llenes, este bloque no tiene qué mostrar — no es un error.'
            : comp.realCompleto
              ? `Costo real completo — los ${comp.filasTotales} ítems cargados.`
              : `Parcial: ${comp.filasConCostoReal} de ${comp.filasTotales} ítems con "Costo unit. REAL" cargado (la utilidad real todavía sale alta).`}
        </p>
      </div>
      </div>
    </div>
  );
}

/** `standalone` = el costeo abierto en su propia pestaña (/negocios/[id]/costeo), no dentro del
 *  panel del negocio. Nace ya en pantalla completa, Escape no lo cierra (no hay nada detrás) y en
 *  vez de la X se ofrece volver al negocio. Existe para poder mirar la viabilidad en una pestaña y
 *  costear en la otra, sin cerrar y guardar cada vez (pedido del usuario, 04-sep-2026).
 *
 *  `modoFlotanteGlobal` = esta instancia ES la burbuja flotante de toda la app (la monta
 *  <CosteoFlotanteHost/> en el layout raíz, nunca una página) — ver CosteoFlotanteContext.tsx.
 *  `estadoHeredado` siembra su estado inicial con lo que ya tenía editado (sin guardar) la
 *  instancia embebida de la página, en vez de perderlo al abrir la burbuja. */
/** Una entrada del registro de cambios del costeo (ver registroDeCambios en la ruta del editor). */
interface EntradaRegistro {
  fecha: string;                 // 'YYYY-MM-DD HH:mm:ss', hora de Chile
  quien: string;
  accion: string;
  cambios: string[] | null;
  totalVenta: number | null;
  totalCosto: number | null;
}

/** '2026-10-13 09:41:00' → '13-10-2026 09:41' (ya viene en hora de Chile, no se convierte). */
function fechaRegistro(f: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(f || '');
  return m ? `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}` : f;
}

/** Apartado «Registro de cambios»: quién guardó o modificó el costeo, cuándo, con qué totales y qué
 *  cambió en cada guardado. Los guardados anteriores a este registro muestran solo quién y cuándo. */
function RegistroCambiosModal({ registro, codigo, onCerrar }: { registro: EntradaRegistro[]; codigo: string; onCerrar: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onCerrar]);
  const pesos = (n: number) => `${Math.round(n).toLocaleString('es-CL')}`;
  return (
    <div className="fixed inset-0 z-[120] bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" onClick={onCerrar}>
      <div className="bg-white rounded-xl shadow-flotante w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-zinc-200">
          <History size={16} className="text-zinc-500" />
          <h3 className="text-[14px] font-semibold text-zinc-900 flex-1">Registro de cambios · {codigo}</h3>
          <button onClick={onCerrar} className="p-1 text-zinc-400 hover:text-zinc-700" title="Cerrar"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {registro.length === 0 ? (
            <p className="text-[12.5px] text-zinc-400 text-center py-8">Todavía nadie ha guardado este costeo.</p>
          ) : (
            <ol className="space-y-3">
              {registro.map((e, i) => (
                <li key={i} className="border-l-2 border-emerald-300 pl-3">
                  <p className="text-[12.5px] text-zinc-800">
                    <span className="font-semibold">{e.quien}</span> · {e.accion}
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    {fechaRegistro(e.fecha)}
                    {e.totalVenta != null && ` · venta neta ${pesos(e.totalVenta)}`}
                    {e.totalCosto != null && ` · costo neto ${pesos(e.totalCosto)}`}
                  </p>
                  {e.cambios && e.cambios.length > 0 && (
                    <ul className="mt-1 space-y-0.5">
                      {e.cambios.map((c, j) => <li key={j} className="text-[11.5px] text-zinc-600">• {c}</li>)}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

export function CosteoEditorCard({
  negocioId, licitacionCodigo, standalone = false, modoFlotanteGlobal = false, estadoHeredado = null,
}: {
  negocioId: number; licitacionCodigo: string; standalone?: boolean;
  modoFlotanteGlobal?: boolean; estadoHeredado?: CosteoEstadoHeredado | null;
}) {
  const toast = useToast();
  const esRolAdmin = useSession().usuario?.rol === 'admin';
  const confirmar = useConfirm();
  const flot = useCosteoFlotante();
  const [cargando, setCargando] = useState(!estadoHeredado);
  const [guardando, setGuardando] = useState(false);
  const [recargando, setRecargando] = useState(false);
  const [estado, setEstado] = useState<EstadoEditor | null>(estadoHeredado?.estado ?? null);
  const [guardado, setGuardado] = useState<EstadoEditor | null>(estadoHeredado ? estadoHeredado.guardado : null); // última versión persistida — para detectar cambios sin guardar
  // Marca del guardado sobre el que se está trabajando (undefined = desconocida, no se controla).
  // El servidor rechaza el guardado si en la BD hay una más nueva: otra pestaña o persona guardó.
  const [baseActualizadoAt, setBaseActualizadoAt] = useState<string | null | undefined>(estadoHeredado?.base);
  const [sinViabilidad, setSinViabilidad] = useState(false);
  const [presupuestoRubros, setPresupuestoRubros] = useState<string | null>(null);
  const [avisoSinIA, setAvisoSinIA] = useState<string | null>(null); // lista armada con código porque la viabilidad no la trajo
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  // Perfil de Compras: el costeo viene bloqueado (congelado) salvo Costo REAL, Links y filas nuevas.
  const [modoCompras, setModoCompras] = useState(false);
  // Presupuesto publicado en el informe de viabilidad — valor por defecto del cuadro comparativo
  // (el mismo que usa la alerta "Sobre presupuesto" del Motor Comercial).
  const [presupuestoPublicado, setPresupuestoPublicado] = useState<number | null>(null);
  // Tope NETO por línea que trae el informe (presupuesto_linea, ya filtrado de los "unitarios" en
  // el backend). Es el que manda: el global casi siempre es solo la suma de estos.
  const [presupuestosPorLinea, setPresupuestosPorLinea] = useState<Record<number, number>>({});
  const [migracionPendiente, setMigracionPendiente] = useState(false);
  const [congelado, setCongelado] = useState(false);
  const [grupoActivo, setGrupoActivo] = useState(0);
  // «Todas juntas»: una pestaña más que muestra las filas de todas las hojas en una sola planilla, separadas por un
  // rótulo con el nombre de cada hoja (A, B…). Solo es una VISTA: cada fila se sigue editando en su hoja.
  const [vistaJunta, setVistaJunta] = useState<boolean | null>(null);   // null = nadie ha elegido vista
  // Filtros por columna (ver COLUMNAS_FILTRO). Atados al nombre de la hoja: al cambiar de hoja no aplican.
  const [autofiltro, setAutofiltro] = useState<{ hoja: string; filtros: Record<string, FiltroColumna>; orden: OrdenColumna | null; vista: VistaFiltrada } | null>(null);
  const [menuFiltro, setMenuFiltro] = useState<{ col: string; x: number; y: number } | null>(null);
  const [alertas, setAlertas] = useState<Alerta[] | null>(null);
  const [ultimoGuardado, setUltimoGuardado] = useState<string | null>(null);
  const [pantallaCompleta, setPantallaCompleta] = useState(standalone);
  // Burbuja flotante (pedido del usuario, 07-sep-2026, ampliada a TODA LA APP y a pantalla
  // completa el 08-sep-2026): en vez de abrir el costeo en otra pestaña del navegador, flota
  // ENCIMA de cualquier página de la app (como el widget de chat de WhatsApp) para poder seguir
  // trabajando mientras se costea. El modo ('grande' = pantalla completa / 'burbuja' minimizada)
  // ya no es estado local — vive en CosteoFlotanteContext (ver `flot`, `enGrandeFlotante`,
  // `esNegocioActivoGlobal` más abajo) para sobrevivir a cualquier navegación, no solo a quedarse
  // en la misma página. `pantallaCompleta` (abajo) queda SOLO para `standalone` — la pestaña
  // propia del costeo, que no participa del sistema de burbuja porque ya es su propia pestaña.
  // Fichas técnicas en proceso (04-sep-2026) — por id de fila, no un solo booleano: varias filas
  // pueden estar generando su ficha a la vez, cada una independiente.
  const [generandoFicha, setGenerandoFicha] = useState<Set<string>>(new Set());
  const [subiendoImagen, setSubiendoImagen] = useState<Set<string>>(new Set());
  // Avisos de «esta columna trabaja con fórmula»: se muestran la primera vez que alguien las toca y no se repiten en la sesión.
  const avisosVistos = useRef<Set<string>>(new Set());
  const avisarFormula = async (clave: 'precio' | 'costo' | 'total'): Promise<boolean> => {
    if (avisosVistos.current.has(clave)) return true;
    const ok = await confirmar(clave === 'total'
      ? {
        titulo: 'Esta columna trabaja con una fórmula',
        mensaje: 'El «Costo total neto» se calcula como cantidad × costo unitario. Si escribes aquí un total, solo se guarda ese costo: NO se llena Valor c/IVA, cantidad ni precio. El monto se suma al costo total del cuadro y baja el margen del proyecto, pero esa fila ya no se vende ni va al anexo económico. Para volver a la fórmula, borra el monto.',
        confirmarLabel: 'Entendido, continuar',
      }
      : clave === 'precio'
      ? {
        titulo: 'Esta columna trabaja con una fórmula',
        mensaje: 'Si escribes aquí un precio, el sistema mantiene el % margen de la fila y calcula el Valor c/IVA y el costo (reemplaza el costo que tenga). Cambia el precio total, el costo del proyecto y lo que se ofrece en el anexo económico.',
        confirmarLabel: 'Entendido, continuar',
      }
      : {
        titulo: 'Un costo a mano puede ser riesgoso',
        mensaje: 'Un costo adicional se suma al costo total y baja el margen del proyecto, pero NO se le cobra al cliente: no entra al precio de venta ni al anexo económico. Úsalo solo para costos reales que no están en los productos (flete, despacho, capacitación…).',
        confirmarLabel: 'Entendido, continuar',
      });
    if (ok) avisosVistos.current.add(clave);
    return !!ok;
  };
  // Las celdas grises son fórmulas: si alguien intenta escribirlas se le explica por dónde sí (una vez cada 4 s, para no apilar avisos).
  const ultimoAvisoGris = useRef(0);
  const explicarCeldaGris = (que: string) => {
    if (Date.now() - ultimoAvisoGris.current < 4000) return;
    ultimoAvisoGris.current = Date.now();
    toast.info(`«${que}» se calcula con una fórmula`, 'Para sumar un costo a mano usa «Agregar costo adicional»; para fijar el precio escribe en «Precio unit. venta».');
  };
  const [verImagen, setVerImagen] = useState<{ url: string; detalle: string } | null>(null);
  const [importando, setImportando] = useState(false);
  const [exportando, setExportando] = useState(false);
  // Exportar a Excel: solo administradores (el servidor también lo corta).
  const [esAdmin, setEsAdmin] = useState(false);
  // Qué botones «Agregar …» puede usar este perfil (permisos costeo_agregar_*; el servidor manda).
  const [puedeAgregar, setPuedeAgregar] = useState({ fila: false, gasto: false, adicional: false });
  // Registro de cambios: quién guardó/modificó el costeo, cuándo y qué cambió. Apartado propio (botón
  // «Registro» de la cabecera), fuera de las tablas.
  const [registro, setRegistro] = useState<EntradaRegistro[]>([]);
  const [verRegistro, setVerRegistro] = useState(false);
  // Señal roja arriba del costeo: la última vez que alguien cambió la cantidad de un ítem (no es parte del registro).
  const [alertaCantidad, setAlertaCantidad] = useState<{ quien: string; fecha: string; cambios: string[] } | null>(null);
  const [itemsEsperados, setItemsEsperados] = useState<ItemsEsperados | null>(null);
  const [integridad, setIntegridad] = useState<ReferenciaIntegridad | null>(null);
  const [controlDoc, setControlDoc] = useState<{ documentos: string[]; fuentes: FuenteDocumento[]; confirmacion: Confirmacion | null; lecturaIA?: ItemDocumento[]; lecturaImagen?: ItemDocumento[] | null; urls?: Record<string, string> }>({ documentos: [], fuentes: [], confirmacion: null });
  const [notaConfirmacion, setNotaConfirmacion] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const [verDetalleControl, setVerDetalleControl] = useState(false);
  const [verAvisos, setVerAvisos] = useState(false); // costeo grande: panel con el detalle de los avisos
  const [totalesPlegados, setTotalesPlegados] = useState(false); // costeo grande: cuadro de abajo plegado a una línea
  const [leyendoImagen, setLeyendoImagen] = useState(false);

  const cargar = useCallback(async (soloSiLimpio = false) => {
    try {
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor`);
      const d = await r.json();
      // Respuesta de error del servidor (sin acceso, sesión vencida, etc.): mostrarla tal cual en vez
      // de caer en "Sin ítems todavía", que hace creer que el manifiesto está vacío.
      if (!r.ok) { setErrorCarga(d?.error || `No se pudo cargar el costeo (error ${r.status}).`); return; }
      setErrorCarga(null);
      if (d.migracionPendiente) { setMigracionPendiente(true); return; }
      setSinViabilidad(!!d.sinViabilidad);
      setAvisoSinIA(d.avisoSinIA ?? null);
      setPresupuestoRubros(d.presupuestoPorRubro ?? null);
      setCongelado(!!d.congelado);
      setModoCompras(!!d.modoCompras);
      setEsAdmin(!!d.esAdmin);
      setPuedeAgregar({ fila: !!d.puedeAgregar?.fila, gasto: !!d.puedeAgregar?.gasto, adicional: !!d.puedeAgregar?.adicional });
      setRegistro(Array.isArray(d.registro) ? d.registro : []);
      setAlertaCantidad(d.alertaCantidad ?? null);
      // El servidor ya descontó las líneas apagadas al cargar; se guarda el total para descontar las que se apaguen aquí.
      setItemsEsperados(d.itemsEsperados?.viabilidad ? { viabilidad: d.itemsEsperados.viabilidad + filasApagadas(d.estado) } : d.itemsEsperados ?? null);
      setIntegridad(d.integridad ?? null);
      if (d.control) setControlDoc(d.control);
      const pub =Number(d.presupuestoPublicado); // ojo: Number(null) es 0, no NaN
      setPresupuestoPublicado(d.presupuestoPublicado != null && Number.isFinite(pub) && pub > 0 ? pub : null);
      setPresupuestosPorLinea(d.presupuestosPorLinea && typeof d.presupuestosPorLinea === 'object' ? d.presupuestosPorLinea : {});
      // `estadoHeredado` (traspaso embebida → burbuja global) manda sobre lo que traiga el
      // fetch: puede ir MÁS ADELANTE que lo guardado en el backend (cambios sin guardar todavía).
      // El resto de la respuesta (viabilidad, congelado, presupuestos) sí se toma siempre — eso
      // no lo trae el traspaso.
      if (d.estado && !estadoHeredado && !(soloSiLimpio && latidoRef.current.dirty)) {
        setEstado(d.estado);
        setGuardado(d.sinGuardar ? null : d.estado);
        setBaseActualizadoAt(d.actualizadoAt ?? null);
      }
    } catch { /* silencioso: no bloquear la pestaña por el costeo */ }
    finally { setCargando(false); }
  }, [negocioId, estadoHeredado]);

  useEffect(() => { cargar(); }, [cargar]);

  // BUG real (1-oct-2026): el editor de la pestaña sigue montado mientras se trabaja en la burbuja flotante. La burbuja guarda y avisa con
  // 'costeo-guardado', pero nadie escuchaba: al cerrarla (o volver a la pestaña) se veía la copia vieja, como si no se hubiera guardado nada.
  // Las instancias que NO son la burbuja recargan lo guardado cuando llega el aviso de ESE negocio. La burbuja no se recarga a sí misma:
  // pisaría lo que se escribió después de guardar.
  useEffect(() => {
    if (modoFlotanteGlobal) return;
    const alGuardar = (e: Event) => { if ((e as CustomEvent).detail?.negocioId === negocioId) void cargar(); };
    window.addEventListener('costeo-guardado', alGuardar);
    return () => window.removeEventListener('costeo-guardado', alGuardar);
  }, [modoFlotanteGlobal, negocioId, cargar]);

  // Escape cierra la pantalla completa — como cualquier editor de verdad. En pestaña propia no:
  // detrás no hay nada que mostrar, cerrarla dejaría la página en blanco.
  useEffect(() => {
    if (!pantallaCompleta || standalone) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPantallaCompleta(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pantallaCompleta, standalone]);

  const dirty = useMemo(() => JSON.stringify(estado) !== JSON.stringify(guardado), [estado, guardado]);

  // Quién más está en este costeo: latido cada 15 s. Si otra persona guardó y acá no hay nada sin guardar, se trae lo suyo.
  const [presencia, setPresencia] = useState<{ yo: number; personas: { id: number; nombre: string; sinGuardar: boolean }[]; actualizadoAt: string | null; por: string | null } | null>(null);
  const latidoRef = useRef({ dirty, base: baseActualizadoAt });
  latidoRef.current = { dirty, base: baseActualizadoAt };
  useEffect(() => {
    let vivo = true;
    const latir = async () => {
      try {
        const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor/presencia`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sinGuardar: latidoRef.current.dirty }),
        });
        if (!r.ok || !vivo) return;
        const d = await r.json();
        setPresencia(d);
        const { dirty: sucio, base } = latidoRef.current;
        if (!sucio && !estadoHeredado && base !== undefined && d.actualizadoAt !== base) void cargar(true);
      } catch { /* la presencia no es crítica */ }
    };
    void latir();
    const t = setInterval(latir, 15_000);
    return () => { vivo = false; clearInterval(t); };
  }, [negocioId, cargar, estadoHeredado]);

  // Cerrar o recargar la pestaña con cambios sin guardar los pierde sin que nadie avise — antes
  // solo se avisaba en pestaña propia (standalone); ahora también en la burbuja flotante y en
  // pantalla completa, porque el riesgo es el mismo. El navegador pregunta antes de irse.
  useEffect(() => {
    if (!dirty) return;
    const onSalir = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onSalir);
    return () => window.removeEventListener('beforeunload', onSalir);
  }, [dirty]);

  // `modoFlotanteGlobal`: esta instancia ES la burbuja (la monta <CosteoFlotanteHost/> en el
  // layout raíz — ver CosteoFlotanteContext.tsx). Todo lo que antes leía el estado LOCAL
  // `flotante` ahora lee el contexto global, que sobrevive a cualquier navegación.
  const enGrandeFlotante = modoFlotanteGlobal && flot.modo === 'grande';
  // ¿El negocio de ESTA página (instancia embebida, no la global) es el que está flotando en
  // otro lado ahora mismo? Si sí, acá no se edita nada — solo se avisa (ver el return de más
  // abajo) para nunca tener dos editores del mismo negocio divergiendo a la vez.
  const esNegocioActivoGlobal = !standalone && !modoFlotanteGlobal && flot.activo?.negocioId === negocioId;
  // Segundo seguro del mismo bug: al cerrarse la burbuja de ESTE negocio, la pestaña lee de nuevo lo guardado (no se queda con su copia de antes).
  const eraActivoGlobal = useRef(false);
  useEffect(() => {
    if (eraActivoGlobal.current && !esNegocioActivoGlobal) void cargar();
    eraActivoGlobal.current = esNegocioActivoGlobal;
  }, [esNegocioActivoGlobal, cargar]);

  // Escape en la burbuja abierta la MINIMIZA, no la cierra: minimizar nunca pierde nada (el
  // componente sigue montado), así que no hace falta pedir confirmación acá.
  // Al cerrar o minimizar con cambios sin guardar se avisa y se guarda solo. `guardar` vive más abajo
  // (después del return de carga), por eso se llega a ella por esta ref, que se asigna en cada render.
  const autoGuardarRef = useRef<(() => Promise<boolean>) | null>(null);
  // Aviso centrado: Aceptar guarda y sigue con la salida; Seguir editando (o Esc) la cancela.
  const autoGuardarAlSalir = useCallback(async (): Promise<'guardado' | 'fallo' | 'cancelado'> => {
    if (!dirty) return 'guardado';
    const ok = await confirmar({
      titulo: 'El costeo no se ha guardado',
      mensaje: 'Tienes cambios sin guardar. Al aceptar, se guarda aquí mismo y sigues.',
      confirmarLabel: 'Aceptar y guardar',
      cancelarLabel: 'Seguir editando',
    });
    if (!ok) return 'cancelado';
    return (await autoGuardarRef.current?.()) ? 'guardado' : 'fallo';
  }, [dirty, confirmar]);
  const minimizarFlotante = useCallback(async () => {
    const r = await autoGuardarAlSalir();
    if (r === 'cancelado') return;
    flot.minimizar(); // si el guardado falló igual se minimiza: el estado sigue vivo en la burbuja
  }, [autoGuardarAlSalir, flot]);

  useEffect(() => {
    if (!enGrandeFlotante) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') void minimizarFlotante(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enGrandeFlotante, minimizarFlotante]);

  // Cerrar la burbuja del todo si hay cambios sin guardar pide confirmar primero (pedido del
  // usuario: "que no se cierre si no se ha guardado"). No es que se pierdan de verdad —el estado
  // sigue vivo en este mismo componente mientras no se recargue la página— pero la confirmación
  // obliga a leer el aviso y guardar antes, en vez de cerrarla sin pensarlo.
  const cerrarFlotante = useCallback(async () => {
    const r = await autoGuardarAlSalir();
    if (r === 'cancelado') return;
    if (r === 'fallo') {
      // No se pudo guardar solo (falta un link, error de red…): ahí sí se pregunta.
      const ok = await confirmar({
        titulo: 'El costeo no se pudo guardar',
        mensaje: 'Los cambios se conservan mientras no cierres o recargues esta pestaña. Revisa los avisos y guarda antes de cerrar.',
        confirmarLabel: 'Cerrar igual',
        cancelarLabel: 'Seguir editando',
        peligro: true,
      });
      if (!ok) return;
    }
    flot.cerrar();
  }, [dirty, autoGuardarAlSalir, confirmar, flot]);

  // La burbuja GLOBAL activa se registra a sí misma como "quien decide si hay algo sin guardar" —
  // así, si el usuario abre el costeo de OTRO negocio mientras este sigue flotando,
  // `flot.abrir()` pregunta ANTES de reemplazarlo (misma lógica que cerrarFlotante, reutilizada).
  useEffect(() => {
    if (!modoFlotanteGlobal) return;
    flot.registrarGuardaAntesDeReemplazar(async () => {
      if (!dirty) return true;
      return confirmar({
        titulo: 'Cambios sin guardar en el costeo',
        mensaje: `Vas a abrir el costeo de otra licitación y la burbuja actual (${licitacionCodigo}) tiene cambios sin guardar. Se pierden si continúas.`,
        confirmarLabel: 'Descartar y continuar',
        cancelarLabel: 'Seguir editando esta',
        peligro: true,
      });
    });
    return () => flot.registrarGuardaAntesDeReemplazar(null);
  }, [modoFlotanteGlobal, dirty, confirmar, licitacionCodigo, flot]);

  // Botón "Abrir costeo" de la instancia EMBEBIDA: le pasa la posta a la burbuja global (que abre
  // en GRANDE — pedido del usuario, 08-sep-2026: "se ve muy pequeño... necesito que se vea
  // grande"), llevándose lo editado en memoria (aunque no esté guardado) para no perder nada en
  // el traspaso — ver `estadoHeredado` más arriba. Reemplaza los dos botones que había antes
  // ("Burbuja flotante" chico + "Pantalla completa" local, sin capacidad de minimizar): ahora es
  // uno solo, siempre grande, y desde ahí "Minimizar" manda a la burbuja cuando haga falta.
  const abrirCosteoGrande = useCallback(() => {
    flot.abrir(negocioId, licitacionCodigo, estado ? { estado, guardado, base: baseActualizadoAt } : undefined);
  }, [flot, negocioId, licitacionCodigo, estado, guardado, baseActualizadoAt]);

  // Siempre por `id`: mientras sube una foto o hay un cuadro abierto, las filas pueden correrse de lugar.
  const actualizarFila = (id: string, patch: Partial<FilaEditor>) => {
    setEstado(prev => prev && ({
      ...prev,
      grupos: prev.grupos.map(g => !g.filas.some(f => f.id === id) ? g : { ...g, filas: g.filas.map(f => f.id !== id ? f : { ...f, ...patch }) }),
    }));
  };

  // `gastoExtra`: ítem que NO se vende (flete, horas extra, un imprevisto) — suma solo al costo real.
  // Compras siempre agrega gastos extra; el admin elige entre agregar una fila ofertada o un gasto.
  const agregarFila = (gi: number, gastoExtra = false) => {
    setEstado(prev => {
      if (!prev) return prev;
      const grupos = prev.grupos.map((g, i) => i !== gi ? g : { ...g, filas: [...g.filas, gastoExtra ? { ...nuevaFila(g.filas.length + 1), cantidad: 1, agregadoPorCompras: true } : { ...nuevaFila(g.filas.length + 1), ...(modoCompras ? { propiaCompras: true } : {}) }] });
      return { ...prev, grupos };
    });
  };

  // Costo adicional a mano (flete, despacho…): fila sin cantidad ni precio, con el «Costo total neto» tipeado. No se vende.
  const agregarCostoAdicional = async (gi: number) => {
    if (!(await avisarFormula('costo'))) return;
    setEstado(prev => {
      if (!prev) return prev;
      const grupos = prev.grupos.map((g, i) => i !== gi ? g : { ...g, filas: [...g.filas, { ...nuevaFila(g.filas.length + 1), unidad: '', esCostoAdicional: true, costoAdicionalNeto: null, ...(modoCompras ? { propiaCompras: true } : {}) }] });
      return { ...prev, grupos };
    });
  };

  const alternarOfertamos = (gi: number) => {
    setEstado(prev => {
      if (!prev) return prev;
      const grupos = prev.grupos.map((g, i) => i !== gi ? g : { ...g, ofertamos: !g.ofertamos });
      return { ...prev, grupos };
    });
  };

  const eliminarFila = async (id: string) => {
    const detalle = estado?.grupos.flatMap(g => g.filas).find(f => f.id === id)?.detalle?.trim();
    const ok = await confirmar({
      titulo: '¿Seguro que quieres eliminar esta línea?',
      mensaje: `${detalle ? `«${detalle.slice(0, 80)}» ` : 'La línea '}se quitará del costeo. Se aplica al guardar y no se puede deshacer una vez guardado.`,
      confirmarLabel: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    setEstado(prev => prev && ({
      ...prev,
      grupos: prev.grupos.map(g => !g.filas.some(f => f.id === id) ? g : {
        ...g, filas: g.filas.filter(f => f.id !== id).map((f, k) => ({ ...f, item: k + 1 })),
      }),
    }));
  };

  // Unir descarta las hojas que no se ofertan: si tienen filas, se pregunta antes.
  const unirHojas = async () => {
    const fuera = estado?.grupos.filter(g => !g.ofertamos && g.filas.length) ?? [];
    if (fuera.length) {
      const ok = await confirmar({
        titulo: 'Unir quita las hojas que no ofertas',
        mensaje: `${fuera.map(g => g.nombre).join(', ')}: sus ${fuera.reduce((n, g) => n + g.filas.length, 0)} ítem(s), con precios y links, se quitan del costeo al guardar. Si quieres conservarlos, márcalas antes.`,
        confirmarLabel: 'Unir y quitar',
        peligro: true,
      });
      if (!ok) return;
    }
    setEstado(prev => prev ? unirEnUnaHoja(prev) : prev);
    setGrupoActivo(0); setVistaJunta(false);
  };

  // Ficha técnica del producto desde su link (04-sep-2026) — usa el PRIMER link no vacío de la
  // fila (link1 → link2 → link3, en ese orden); el backend hace la extracción y sube el PDF a
  // Documentos Propios. No inventa nada: si la tienda no trae datos técnicos aprovechables, el
  // endpoint responde error y acá solo se avisa, sin subir un PDF vacío.
  const generarFichaProducto = async (f: FilaEditor) => {
    const link = [f.link1, f.link2, f.link3].map(l => l?.trim()).find(l => esLinkDeProducto(l));
    if (!link) { toast.info('Esta fila no tiene ningún link cargado'); return; }
    if (!f.detalle?.trim()) { toast.info('Esta fila no tiene descripción de producto'); return; }
    setGenerandoFicha(prev => new Set(prev).add(f.id));
    try {
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor/ficha-producto`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ detalle: f.detalle, link: urlCompleta(link) }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) { toast.error(d.error || 'No se pudo generar la ficha técnica'); return; }
      const detalleExito = d.especificaciones > 0
        ? `${d.especificaciones} especificaci${d.especificaciones === 1 ? 'ón' : 'ones'}`
        : d.tieneDescripcionLibre ? 'descripción del proveedor (sin tabla de specs)' : '';
      toast.success(`Ficha generada — ${d.nombre}`, detalleExito || undefined);
    } catch (e: any) {
      toast.error(e?.message || 'Error de red al generar la ficha');
    } finally {
      setGenerandoFicha(prev => { const next = new Set(prev); next.delete(f.id); return next; });
    }
  };

  // Foto del ítem: se sube a R2 al tiro y la URL queda en la fila; se guarda con el botón «Guardar» como todo lo demás.
  const subirImagenFila = async (f: FilaEditor, archivo: File) => {
    setSubiendoImagen(prev => new Set(prev).add(f.id));
    try {
      const fd = new FormData(); fd.append('file', archivo);
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor/imagen`, { method: 'POST', body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) { toast.error(d.error || 'No se pudo subir la imagen'); return; }
      actualizarFila(f.id, { imagenUrl: d.url });
      toast.success('Imagen subida', 'Se guarda con el botón «Guardar».');
    } catch (e: any) {
      toast.error(e?.message || 'Error de red al subir la imagen');
    } finally {
      setSubiendoImagen(prev => { const next = new Set(prev); next.delete(f.id); return next; });
    }
  };

  // Importar un Excel de costeo (el llenado a mano) a este costeo digital: rellena SOLO lo vacío, nunca pisa lo ya cargado.
  // La fusión la hace el servidor (fusionarDesdeExcel) y deja el resultado en pantalla, sin guardar, para revisarlo.
  const importarExcel = async (archivo: File) => {
    if (!estado) return;
    setImportando(true);
    try {
      const fd = new FormData(); fd.append('file', archivo); fd.append('estado', JSON.stringify(estado));
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor/importar-excel`, { method: 'POST', body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) { toast.error(d.error || 'No se pudo leer el Excel'); return; }
      if (!d.rellenadas && !d.creadas) {
        toast.info('No había nada que traer', d.sinPareja?.length ? `${d.sinPareja.length} fila(s) del Excel no calzan con ninguna del costeo.` : 'Todo lo que trae el Excel ya está cargado.');
        return;
      }
      setEstado(d.estado);
      const partes = [
        d.rellenadas > 0 && `${d.rellenadas} fila(s) rellenada(s)`,
        d.creadas > 0 && `${d.creadas} fila(s) creada(s)`,
        d.recargoAdoptado && `recargo ${String(d.recargoExcel).replace('.', ',')}%`,
        d.sinPareja?.length > 0 && `${d.sinPareja.length} sin pareja (${d.sinPareja.slice(0, 2).join(', ')}${d.sinPareja.length > 2 ? '…' : ''})`,
      ].filter(Boolean);
      toast.success('Excel importado — revisa y guarda', partes.join(' · '));
    } catch (e: any) {
      toast.error(e?.message || 'Error de red al importar el Excel');
    } finally { setImportando(false); }
  };

  // Exportar este costeo digital (lo que está en pantalla, guardado o no) al MISMO Excel que el costeo
  // automático: plantilla V3, una hoja por línea/categoría, resumen y AUDITORIA (ver exportar-excel).
  const exportarExcel = async () => {
    if (!estado) return;
    setExportando(true);
    try {
      const presupuestos = estado.grupos.map(g => presupuestoDeHoja(g, estado.grupos, presupuestosPorLinea, presupuestoPublicado).valor);
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor/exportar-excel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ estado, presupuestos }),
      });
      if (!r.ok) { const d = await r.json().catch(() => ({})); toast.error(d.error || 'No se pudo exportar el Excel'); return; }
      const nombre = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `COSTEO_${licitacionCodigo}.xlsx`;
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a'); a.href = url; a.download = nombre; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) {
      toast.error(e?.message || 'Error de red al exportar el Excel');
    } finally { setExportando(false); }
  };

  // Tras guardar: solo el registro de cambios (recargar todo pisaría lo escrito después de guardar).
  const refrescarRegistro = async () => {
    try {
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor`);
      const d = await r.json();
      if (r.ok && Array.isArray(d.registro)) setRegistro(d.registro);
      if (r.ok) setAlertaCantidad(d.alertaCantidad ?? null);
    } catch { /* el registro no es crítico */ }
  };

  const recargarDesdeViabilidad = async () => {
    if (!estado) return;
    setRecargando(true);
    try {
      // Trae SOLO la propuesta fresca de viabilidad (sin merge del servidor) y fusiona contra lo
      // que hay EN PANTALLA ahora mismo — así un "Separar por línea" recién hecho, o cualquier
      // otro cambio sin guardar, no se pierde al apretar Actualizar.
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor?soloViabilidad=1`);
      const d = await r.json();
      if (!r.ok || !d.estado) { toast.error('No se pudo leer la viabilidad'); return; }
      // 1) Lo que el documento ya no trae y nadie trabajó se ofrece quitar ANTES de fusionar: una fila
      //    cortada o sucia («MONTURA DE PRUEBA DE») calza por prefijo con el producto bueno y evita que se agregue.
      //    Misma lógica que el re-análisis (app/lib/costeo-editor-fusion.ts, una sola copia).
      const { quitables, trabajadas } = filasQueViabilidadYaNoTrae(estado, d.estado);
      let base: EstadoEditor = estado;
      let hojasVaciadas: string[] = [];
      let quitadas = 0;
      if (quitables.length) {
        const ok = await confirmar({
          titulo: `La viabilidad ya no trae ${quitables.length} fila(s) del costeo`,
          mensaje: `Ninguna tiene precio, link, SKU, costo real, complemento ni foto. Se quitan al guardar.${trabajadas ? ` Otras ${trabajadas} que tampoco vienen ya tienen trabajo cargado y se dejan.` : ''}`,
          lista: quitables.map(f => `${f.cantidad ?? '—'} · ${f.detalle.replace(/&quot;/g, '"')}`),
          confirmarLabel: 'Quitar',
          cancelarLabel: 'Dejarlas',
          peligro: true,
        });
        if (ok) {
          const q = quitarFilasQueViabilidadYaNoTrae(estado, d.estado);
          base = q.estado; hojasVaciadas = q.hojasVaciadas; quitadas = q.quitadas.length;
        }
      }
      // 2) Se agrega lo que falta y se reubica lo que cambió de línea.
      const fus = fusionarConViabilidad(base, d.estado);
      const fusionado: EstadoEditor = hojasVaciadas.length
        ? { ...fus.estado, grupos: fus.estado.grupos.filter(g => g.filas.length > 0 || !hojasVaciadas.includes(g.nombre)) }
        : fus.estado;
      // 3) El nombre es siempre el del documento, salvo lo escrito a mano.
      const cor = corregirDesdeViabilidad(fusionado, d.estado, null);
      setEstado(cor.estado);
      const partes = [
        quitadas > 0 && `${quitadas} fila(s) quitadas`,
        fus.agregados > 0 && `${fus.agregados} ítem(s) nuevo(s)`,
        fus.reclasificados > 0 && `${fus.reclasificados} reclasificado(s) a su línea correcta`,
        cor.corregidos > 0 && `${cor.corregidos} nombre(s) o cantidad(es) como en el documento`,
      ].filter(Boolean);
      toast.success(partes.length ? `${partes.join(' · ')}${quitadas || cor.corregidos ? ' — falta guardar' : ''}` : 'Ya estaba al día con la viabilidad');
    } finally { setRecargando(false); }
  };

  const guardar = async (): Promise<boolean> => {
    if (!estado) return false;
    setGuardando(true);
    try {
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor`, {
        method: modoCompras ? 'PATCH' : 'PUT', headers: { 'Content-Type': 'application/json' },
        // `base` = lo que se tenía al cargar: con eso el servidor junta este trabajo con el de otra persona.
        body: JSON.stringify(baseActualizadoAt === undefined ? estado : { ...estado, baseActualizadoAt, base: guardado }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (d.conflicto) toast.error('No se guardó: esta pantalla tiene una copia vieja', d.error);
        else toast.error(d.error || 'No se pudo guardar el costeo');
        return false;
      }
      if (d.actualizadoAt !== undefined) setBaseActualizadoAt(d.actualizadoAt);
      if (d.junto) {
        // Se juntó con lo de otra persona: en pantalla queda la mezcla, más lo tecleado mientras se guardaba.
        setEstado(prev => prev ? mezclarCosteos(estado, prev, d.estado as EstadoEditor).estado : d.estado);
        setGuardado(d.estado);
        if (d.junto.choques.length) toast.warning(`Guardado junto con lo de ${d.junto.por}. Revisa: cambiaron las mismas casillas y quedó tu valor`, d.junto.choques.slice(0, 6).join(' · '));
        else toast.success(`Guardado junto con lo de ${d.junto.por}`, 'No se perdió nada de ninguno de los dos.');
      }
      if (modoCompras) {
        // El servidor devuelve el estado ya fusionado (lo ajeno intacto): es la fuente de verdad.
        window.dispatchEvent(new CustomEvent('costeo-guardado', { detail: { negocioId } }));
        if (!d.junto) { setEstado(d.estado); setGuardado(d.estado); }
        setUltimoGuardado(new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }));
        toast.success('Costeo de Compras guardado');
        void refrescarRegistro();
        return true;
      }
      window.dispatchEvent(new CustomEvent('costeo-guardado', { detail: { negocioId } }));
      if (!d.junto) setGuardado(estado);
      setAlertas(d.alertas || []);
      setUltimoGuardado(new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }));
      if ((d.alertas || []).length > 0) toast.warning(`Costeo guardado — ${d.alertas.length} alerta(s) del Motor Comercial`, d.alertas.map((a: Alerta) => a.descripcion).join(' · '));
      else toast.success('Costeo guardado sin alertas');
      void refrescarRegistro();
      return true;
    } catch (e) {
      // Sin esto, un corte de red o un error del servidor dejaba el botón en silencio y parecía que había guardado.
      toast.error('No se pudo guardar el costeo', 'Se cortó la conexión o el servidor no respondió. Tus cambios siguen aquí: vuelve a pulsar Guardar.');
      console.error('[costeo] guardar falló:', e);
      return false;
    } finally { setGuardando(false); }
  };

  autoGuardarRef.current = guardar;

  if (cargando) return (
    <div className="flex items-center gap-2 text-[13px] text-zinc-400 py-10 justify-center">
      <Loader2 size={14} className="animate-spin" /> Cargando costeo…
    </div>
  );

  if (migracionPendiente) return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-[13px] text-amber-800">
      Falta aplicar la <strong>migración 85</strong> (<code>docs/migration-85-costeo-editor.sql</code>) en la base de datos.
    </div>
  );

  if (!estado && errorCarga) return (
    <div className="bg-white rounded-xl border border-red-200 p-10 text-center">
      <Calculator size={26} className="text-red-300 mx-auto mb-3" />
      <p className="text-[13px] font-semibold text-red-700 mb-1">No se pudo abrir el costeo</p>
      <p className="text-[12px] text-zinc-500 max-w-sm mx-auto">{errorCarga}</p>
    </div>
  );

  if (!estado && sinViabilidad) return (
    <div className="bg-amber-50 rounded-xl border border-amber-200 p-10 text-center dark:bg-amber-950/30 dark:border-amber-900">
      <AlertTriangle size={26} className="text-alerta mx-auto mb-3" />
      <p className="text-[13px] font-semibold text-amber-900 mb-1 dark:text-amber-200">El costeo no se visualiza porque falta realizar la viabilidad</p>
      <p className="text-[12px] text-amber-800 max-w-sm mx-auto dark:text-amber-300">
        Ojo: no tienes costeo si no realizas la viabilidad. Corre el análisis de viabilidad de esta licitación y vuelve acá.
      </p>
    </div>
  );

  if (!estado) return (
    <div className="bg-white rounded-xl border border-zinc-200 p-10 text-center">
      <Calculator size={26} className="text-zinc-300 mx-auto mb-3" />
      <p className="text-[13px] font-semibold text-zinc-700 mb-1">Sin ítems todavía</p>
      <p className="text-[12px] text-zinc-400 max-w-sm mx-auto">No se encontraron productos en el manifiesto de esta licitación.</p>
    </div>
  );

  const grupos = estado.grupos;
  const margen = estado.margenVenta ?? MARGEN_VENTA_DEFECTO;
  // Regla del dueño (11-dic-2026): el costeo nunca queda con menos ítems que la lista de la viabilidad sin avisarlo.
  const faltanItems = itemsFaltantes(estado, itemsEsperados?.viabilidad ? { viabilidad: itemsEsperados.viabilidad - filasApagadas(estado) } : itemsEsperados);
  const cruce = validarCosteo(estado, controlDoc.fuentes, controlDoc.lecturaIA, controlDoc.lecturaImagen ?? []);
  const validacion = resumenValidacion(cruce);
  // Si los documentos cuadran uno a uno, el «conteo declarado» por la IA ya no dice nada.
  const avisosIntegridad = alertasIntegridad(estado, integridad).filter(a => !(validacion.nivel === 'ok' && a.corto.startsWith('Revisar conteo')));
  const control = controlDeCosteo({
    validacion: cruce, incompleto: avisosIntegridad.some(a => a.nivel === 'incompleto'),
    huella: huellaCosteo(estado, controlDoc.documentos), confirmacion: controlDoc.confirmacion,
  });
  // El control solo avisa (regla del dueño, 21-dic-2026): rojo/ámbar si hay diferencias o falta verificar, nunca bloquea.
  const avisa = control.estado === 'diferencias' || control.estado === 'por_confirmar';

  // Segunda lectura: un modelo mira las páginas escaneadas de las bases. Solo avisa; no cambia el costeo.
  const revisarImagen = async () => {
    setLeyendoImagen(true);
    try {
      if (!congelado && !(await guardar())) return;
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor/lectura-imagen`, { method: 'POST' });
      const d = await r.json();
      if (!r.ok) { toast.error(d.error || 'No se pudo leer la imagen'); return; }
      setControlDoc(c => ({ ...c, lecturaImagen: d.items }));
      toast.success('Imagen del PDF revisada', `${d.paginas} página(s) leída(s)${d.sinLeer ? `; ${d.sinLeer} sin leer` : ''}.`);
    } catch (e: any) {
      toast.error(e?.message || 'Error de red al leer la imagen');
    } finally { setLeyendoImagen(false); }
  };

  // Se firma lo GUARDADO: primero se guarda lo que está en pantalla.
  const confirmarCosteo = async () => {
    setConfirmando(true);
    try {
      if (!congelado && !(await guardar())) return;
      const r = await fetch(`/api/negocios/${negocioId}/comercial/costeo-editor/confirmar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nota: notaConfirmacion }),
      });
      const d = await r.json();
      if (!r.ok) { toast.error(d.error || 'No se pudo confirmar'); return; }
      setControlDoc(c => ({ ...c, confirmacion: d.confirmacion }));
      setNotaConfirmacion('');
    } catch (e: any) {
      toast.error(e?.message || 'Error de red al confirmar');
    } finally { setConfirmando(false); }
  };
  // Los totales de arriba reflejan SOLO lo que se va a guardar de verdad — las hojas apagadas
  // (ofertamos=false) no cuentan, igual que en editorAFilasCosteo del backend.
  const gruposOfertados = grupos.filter(g => g.ofertamos);
  // Cada hoja vende con SU recargo (o el general si no tiene uno propio) — igual que el Excel, que
  // usa ×1,25 en una canasta y ×1,34 en la otra.
  const totalGeneral = gruposOfertados.reduce((s, grp) => s + totalGrupo(grp, margen), 0);
  const costoGeneral = gruposOfertados.reduce((s, grp) => s + costoGrupo(grp, margen), 0);
  // ¿Alguien pisó el recargo global más adentro? (una hoja, o un ítem suelto). Solo cambia cómo se
  // rotula el número de arriba: pasa a ser la BASE de la que cuelgan las excepciones, no "el"
  // recargo del costeo.
  // En por_linea / por_categoria el campo de arriba edita SOLO la hoja abierta: el global movía a
  // todas las hojas que no tuvieran recargo propio, y la línea 1 cambiaba al ajustar la 2.
  // En «Todas juntas» el margen de arriba es el de todo el costeo, no el de una hoja.
  // Un producto por línea (1274285-66-L126: 85 hojas de una fila): se abre en «Todas juntas», que es donde se puede trabajar.
  const unaFilaPorHoja = grupos.length >= 8 && grupos.every(g => g.filas.length <= 1);
  const juntas = (vistaJunta ?? unaFilaPorHoja) && grupos.length > 1;
  const porHoja = estado.modalidad !== 'suma_alzada' && grupos.length > 1 && !juntas;
  const giCabecera = Math.min(grupoActivo, grupos.length - 1);
  const grpCabecera = grupos[giCabecera];
  // Ítems cotizados a los que les falta el link — el guardado queda bloqueado hasta completarlos
  // (el backend corta igual, ver filasSinLink). Solo se miran las hojas que SÍ se ofertan.
  const sinLink = gruposOfertados.flatMap(grp =>
    grp.filas.filter(faltaLink).map(f => ({ hoja: grp.nombre, detalle: (f.detalle || '').trim() || `fila ${f.item}` })),
  );
  // ¿Vale la pena ofrecer "Separar por línea"? Solo si sigue todo en una sola hoja, esa hoja
  // mezcla ≥2 líneas reales distintas, Y ADEMÁS al menos 2 de esas líneas tienen su PROPIO
  // presupuesto independiente (presupuestosPorLinea) — la señal real de que las bases las tratan
  // como canastas separadas (caso 1271359-92-LE26: canasta 1 tope $17.839.600, canasta 2 tope
  // $21.478.000, cada una con su propio máximo).
  //
  // Sin ese segundo chequeo, un manifiesto con varias "líneas" dispara el aviso aunque sean puro
  // artefacto del documento fuente: caso real 2408-162-LE26 (mobiliario Municipalidad de Los
  // Ángeles), el Anexo Económico numera los ítems "1.1..1.8" / "2.1..2.20" por EDIFICIO de
  // entrega (Oficinas Fomento / Dirección de Medio Ambiente), no por lote licitable — la
  // licitación es GLOBAL con un solo presupuesto de $24M para todo, sin tope por edificio, y
  // "separar por línea" ahí rompería el costeo en vez de ayudarlo.
  const lineasEnUnaHoja = grupos.length === 1
    ? new Set(grupos[0].filas.map(f => f.lineaReal).filter((n): n is number => n != null))
    : new Set<number>();
  const lineasConPresupuestoPropio = [...lineasEnUnaHoja].filter(n => presupuestosPorLinea[n] != null).length;
  const hayCanastasSeparables = lineasEnUnaHoja.size >= 2 && lineasConPresupuestoPropio >= 2;

  // ── Cuadro comparativo, UNO POR HOJA ────────────────────────────────────────────────────────
  // El presupuesto se publica por línea, así que cada línea/canasta se compara contra SU tope: un
  // cuadro que mezclara las dos contra el global daría una distancia que no existe (pedido del
  // usuario, 03-sep-2026). Solo filas con algún dato, igual que editorAFilasCosteo del backend
  // (una fila recién agregada y vacía no debe contar como "ítem sin costo real").
  const entradasDeHoja = (grp: GrupoEditor) => grp.filas.map(f => ({
    esExtra: !!f.agregadoPorCompras,
    soloCosto: !!f.esCostoAdicional,
    tieneDatos: f.detalle.trim() !== '' || f.cantidad != null || f.valorConIva != null || (!!f.esCostoAdicional && f.costoAdicionalNeto != null),
    venta: f.esCostoAdicional ? 0 : (calcularFormulas(f, margenDeFila(f, grp, margen)).precioTotal ?? 0),
    costoEstimado: f.esCostoAdicional ? (f.costoAdicionalNeto ?? 0) : (calcularFormulas(f, margenDeFila(f, grp, margen)).costoTotal ?? 0),
    cantidad: f.cantidad, costoRealUnitario: f.costoRealUnitario,
  }));
  const compDeHoja = (grp: GrupoEditor) => calcularComparativo(entradaComparativoDeFilas(
    entradasDeHoja(grp),
    presupuestoDeHoja(grp, grupos, presupuestosPorLinea, presupuestoPublicado).valor,
  ));
  // Todas las hojas ofertadas juntas contra el presupuesto publicado de toda la licitación (A + B).
  const compJunto = calcularComparativo(entradaComparativoDeFilas(gruposOfertados.flatMap(entradasDeHoja), presupuestoPublicado));

  // El margen de arriba es el MISMO del cuadro de abajo: el que de verdad queda, con los ítems de margen propio incluidos
  // (14-dic-2026: mostraba el margen base, 21,9, mientras la hoja estaba en 30,6). Sin venta todavía, el base.
  const margenCabecera = Math.round(((juntas ? compJunto : compDeHoja(grpCabecera)).margenEstimado ?? margenDeRecargo(margenDeGrupo(grpCabecera, margen))) * 10) / 10;

  const cuadroDeHoja = (grp: GrupoEditor, gi: number, ancho = false) => {
    const { fuente } = presupuestoDeHoja(grp, grupos, presupuestosPorLinea, presupuestoPublicado);
    const comp = compDeHoja(grp);
    return (
      <CuadroComparativo
        key={grp.nombre}
        ancho={ancho}
        comp={comp}
        titulo={grp.linea != null ? `Línea ${grp.linea}` : grp.nombre}
        fuente={fuente}
        presupuestoManual={grp.presupuestoNeto ?? null}
        apagada={!grp.ofertamos}
        congelado={congelado}
        itemsConRecargoPropio={filasConMargenPropio(grp)}
        onPresupuesto={v => setEstado(prev => prev ? {
          ...prev, grupos: prev.grupos.map((x, i) => i !== gi ? x : { ...x, presupuestoNeto: v }),
        } : prev)}
        onMargenObjetivo={m => fijarMargen(porHoja ? gi : null, m)}
      />
    );
  };

  // Todas las hojas ofertadas sumadas (A + B) contra el presupuesto publicado de TODA la licitación. Solo lectura: el tope
  // se escribe en el cuadro de cada hoja, y el margen se cambia arriba.
  const cuadroJunto = (ancho = false) => (
    <CuadroComparativo
      key="juntas"
      ancho={ancho}
      comp={compJunto}
      titulo={`Todas juntas · ${gruposOfertados.length > 6 ? `${gruposOfertados.length} líneas` : gruposOfertados.map(x => x.nombre).join(' + ')}`}
      fuente={presupuestoPublicado != null ? 'global' : null}
      presupuestoManual={null}
      apagada={false}
      congelado
      itemsConRecargoPropio={gruposOfertados.reduce((n, x) => n + filasConMargenPropio(x), 0)}
      onPresupuesto={() => {}}
      onMargenObjetivo={() => {}}
    />
  );

  // Escribir el margen (cabecera o cuadro) es para que el costeo quede EN ese margen (pedido del dueño, 14-dic-2026): si hay
  // ítems con margen propio se pregunta si también van. `gi` = solo esa hoja (por línea); null = todo el costeo.
  const fijarMargen = async (gi: number | null, m: number) => {
    const r = recargoParaMargen(m);
    if (r == null) return;
    // El Enter que confirmó el campo no puede responder la pregunta: se abre en la vuelta siguiente.
    await new Promise(res => setTimeout(res, 0));
    const propios = grupos.reduce((n, g, i) => n + (gi == null || i === gi ? filasConMargenPropio(g) : 0), 0);
    const aTodos = propios > 0 && !!(await confirmar({
      titulo: `¿Aplicar ${txtMargen(m)} % a todos los ítems?`,
      mensaje: `${propios === 1 ? '1 ítem tiene' : `${propios} ítems tienen`} un margen propio. Si lo aplicas a todos, el costeo queda en ${txtMargen(m)} % sobre la venta.`,
      confirmarLabel: 'Aplicar a todos',
      cancelarLabel: 'Dejar el propio',
    }));
    const limpiar = (g: GrupoEditor) => aTodos ? g.filas.map(f => ({ ...f, margenVenta: null })) : g.filas;
    setEstado(prev => prev && (gi == null
      ? { ...prev, margenVenta: r, grupos: prev.grupos.map(g => ({ ...g, margenVenta: null, filas: limpiar(g) })) }
      : { ...prev, grupos: prev.grupos.map((g, i) => i !== gi ? g : { ...g, margenVenta: r, filas: limpiar(g) }) }));
  };

  // Aviso de quién está en el costeo: solo aparece cuando hay alguien además de uno.
  const otrosEnCosteo = (presencia?.personas ?? []).filter(p => p.id !== presencia?.yo);
  // Solo si lo del servidor es MÁS NUEVO: el latido (cada 15 s) queda atrás tras guardar uno mismo y avisaba de «otra persona».
  const guardoOtro = dirty && baseActualizadoAt !== undefined && (presencia?.actualizadoAt ?? '') > (baseActualizadoAt ?? '');

  // ── Avisos del costeo ──────────────────────────────────────────────────────────────────────
  // En el costeo grande NO van como cajas encima de la planilla: le quitaban la mitad del alto (dueño, 24-dic-2026). Ahí se
  // ven en una línea junto a los totales (`resumenAvisos`) y el detalle completo se abre flotando, sin empujar nada.
  const grande = pantallaCompleta || enGrandeFlotante;
  const avisosArriba = (
    <>
      {(otrosEnCosteo.length > 0 || guardoOtro) && (
        <div role="status" className="mb-2 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-[12px] leading-snug text-sky-900">
          {otrosEnCosteo.length > 0 && (
            <p className="font-bold">
              {otrosEnCosteo.length + 1} personas en este costeo: tú y {otrosEnCosteo.map(p => `${p.nombre}${p.sinGuardar ? ' (con cambios sin guardar)' : ''}`).join(', ')}.
            </p>
          )}
          <p>{guardoOtro ? `${presencia?.por || 'Otra persona'} guardó cambios. ` : ''}Al guardar se juntan los trabajos; si dos cambian la misma casilla, queda el último guardado y se avisa.</p>
        </div>
      )}
      {avisoSinIA && (
        <p role="alert" className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-bold leading-snug text-amber-900">{avisoSinIA}</p>
      )}
      {/* Una sola línea: el detalle, la revisión de la imagen y la confirmación viven en un modal (pantallas chicas). */}
      <div role={avisa ? 'alert' : 'status'} className={`mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-1.5 text-[12px] leading-snug ${!avisa ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : control.estado === 'diferencias' ? 'border-red-300 bg-red-50 text-red-800' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
        <p className="min-w-0 flex-1 font-bold truncate" title={control.estado === 'confirmado' ? undefined : validacion.titulo}>
          {control.estado === 'confirmado'
            ? `Confirmado por ${controlDoc.confirmacion?.por ?? 'una persona'}${controlDoc.confirmacion?.en ? ` el ${controlDoc.confirmacion.en}` : ''}${controlDoc.confirmacion?.nota ? `: ${controlDoc.confirmacion.nota}` : ''}`
            : validacion.titulo}
          {control.estado !== 'confirmado' && validacion.lineas.length > 0 && ` · ${validacion.lineas.length} aviso${validacion.lineas.length === 1 ? '' : 's'}`}
        </p>
        <button type="button" onClick={() => setVerDetalleControl(true)}
          className="shrink-0 rounded border border-current bg-white px-2 py-0.5 font-semibold">
          {avisa ? 'Ver detalle' : 'Ver control'}
        </button>
      </div>
      <CitasCantidad citas={cruce.citas} urls={controlDoc.urls ?? {}} />
      {avisosIntegridad.length > 0 && (() => {
        const incompleto = avisosIntegridad.some(a => a.nivel === 'incompleto');
        return (
          <div role="alert" className={`mb-3 rounded-lg border px-3 py-2 text-[12px] leading-snug ${incompleto ? 'border-red-300 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
            <p className="flex items-center gap-1.5 font-bold text-[12.5px]">
              <AlertTriangle size={14} />
              {incompleto ? 'COSTEO INCOMPLETO: no cotices ni postules todavía' : 'Revisa el costeo contra las bases'}
            </p>
            <ul className="mt-1 space-y-0.5">
              {avisosIntegridad.map(a => <li key={a.corto}><b>{a.corto}.</b> {a.detalle}</li>)}
            </ul>
          </div>
        );
      })()}
    </>
  );
  const avisosAbajo = (
    <>
      {/* Todo ítem cotizado tiene que decir DE DÓNDE salió su precio. Se avisa acá, con nombre y
          apellido de los que faltan, en vez de dejar que el usuario descubra el bloqueo recién al
          apretar Guardar. */}
      {!congelado && sinLink.length > 0 && (
        <div className="mt-2 flex items-start gap-2 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
          <LinkIcon size={13} className="text-rose-500 flex-shrink-0 mt-0.5" />
          <p className="text-[11.5px] text-rose-800 flex-1">
            <span className="font-semibold">Falta respaldo en {sinLink.length} ítem(s) cotizado(s).</span>{' '}
            Escribe un link, o un comentario de al menos 5 caracteres, en <span className="font-semibold">Link 1</span> de cada uno (Link 2 y 3 son opcionales) — sin eso no se puede guardar el costeo.
            <span className="block text-[11px] text-rose-600/90 mt-0.5">
              {sinLink.slice(0, 4).map(f => f.detalle.slice(0, 45)).join(' · ')}{sinLink.length > 4 ? ` · y ${sinLink.length - 4} más` : ''}
            </span>
          </p>
        </div>
      )}

      {/* Las bases pueden armar canastas/líneas con total propio aunque el análisis haya
          clasificado la licitación como global — caso real 1271359-92-LE26. Separar deja cada
          línea en su hoja, con su propio interruptor "¿ofertamos?". Solo se ofrece cuando esas
          líneas tienen presupuesto propio (ver hayCanastasSeparables arriba) — si no, lo más
          probable es que sean solo un artefacto de numeración del documento fuente. */}
      {!congelado && hayCanastasSeparables && (
        <div className="mt-2 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          <AlertTriangle size={13} className="text-amber-500 flex-shrink-0" />
          <p className="text-[11.5px] text-amber-800 flex-1">
            Esta hoja mezcla {lineasEnUnaHoja.size} líneas distintas ({[...lineasEnUnaHoja].sort((a, b) => a - b).join(', ')}). Si las bases las tratan por separado (ej. "Canasta N°"), sepáralas para poder ofertar solo algunas.
          </p>
          <button
            onClick={() => setEstado(prev => prev ? separarPorLinea(prev) : prev)}
            className="flex items-center gap-1 flex-shrink-0 text-[11.5px] font-semibold text-amber-800 hover:text-amber-950 bg-white border border-amber-300 rounded px-2 py-1"
          >
            <SplitSquareHorizontal size={12} /> Separar por línea
          </button>
        </div>
      )}

      {/* Las bases traen varios presupuestos en una misma lista («A) …», «B) …»): cada uno pasa a su hoja y queda la pestaña
          «Todas juntas» para verlos a la vez. Los rótulos «A)/B)» se usan de corte y salen de la lista. */}
      {!congelado && seccionesDelCosteo(estado).length >= 1 && (
        <div className="mt-2 flex items-center gap-2 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
          <AlertTriangle size={13} className="text-teal-600 flex-shrink-0" />
          <p className="text-[11.5px] text-teal-900 flex-1">
            La lista trae secciones ({seccionesDelCosteo(estado).map(l => `${l})`).join(' ')}). Sepáralas en una hoja cada una para costear y revisar por sección; con «Todas juntas» las ves a la vez.
          </p>
          <button
            onClick={() => { setEstado(prev => prev ? separarPorSecciones(prev) : prev); setGrupoActivo(0); setVistaJunta(false); }}
            className="flex items-center gap-1 flex-shrink-0 text-[11.5px] font-semibold text-teal-800 hover:text-teal-950 bg-white border border-teal-300 rounded px-2 py-1"
          >
            <SplitSquareHorizontal size={12} /> Separar por sección
          </button>
        </div>
      )}

      {alertas && alertas.length > 0 && (
        <div className="mt-2 space-y-1">
          {alertas.map(a => (
            <p key={a.codigo} className="text-[11.5px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
              <AlertTriangle size={12} className="flex-shrink-0 mt-0.5" />
              <span><span className="font-semibold">{a.descripcion}.</span> {a.detalle}</span>
            </p>
          ))}
        </div>
      )}
    </>
  );
  // Lo rojo primero: si la línea no cabe entera, lo que se corta es lo menos grave.
  const resumenAvisos = [
    ...avisosIntegridad.map(a => ({ rojo: a.nivel === 'incompleto', texto: a.nivel === 'incompleto' ? `COSTEO INCOMPLETO: ${a.corto}` : a.corto })),
    ...(!congelado && sinLink.length > 0 ? [{ rojo: true, texto: `Falta respaldo en ${sinLink.length} ítem(s): no se puede guardar` }] : []),
    ...(alertas ?? []).map(a => ({ rojo: true, texto: a.descripcion })),
    ...(avisa ? [{ rojo: control.estado === 'diferencias', texto: validacion.titulo }] : []),
    ...(avisoSinIA ? [{ rojo: false, texto: avisoSinIA }] : []),
    ...(!congelado && hayCanastasSeparables ? [{ rojo: false, texto: `La hoja mezcla ${lineasEnUnaHoja.size} líneas` }] : []),
    ...(!congelado && seccionesDelCosteo(estado).length >= 1 ? [{ rojo: false, texto: 'La lista trae secciones para separar' }] : []),
  ].sort((a, b) => Number(b.rojo) - Number(a.rojo));
  const tonoAvisos = resumenAvisos.some(a => a.rojo) ? 'border-red-300 bg-red-50 text-red-800'
    : resumenAvisos.length > 0 ? 'border-amber-300 bg-amber-50 text-amber-900'
    : 'border-emerald-200 bg-emerald-50 text-emerald-800';

  // ── Cabecera + resumen (siempre visible, dentro o fuera de pantalla completa) ──────────────
  const Cabecera = (
    <div className={`bg-white ${grande ? 'relative z-20 px-3 py-2' : 'p-4'}`} style={pantallaCompleta ? { borderBottom: `1px solid ${GRID_BORDE}` } : undefined}
      onKeyDown={e => { if (e.key === 'Escape' && grande && verAvisos) { e.stopPropagation(); setVerAvisos(false); } }}>
      {!grande && avisosArriba}
      {verDetalleControl && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[120] bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" onClick={() => setVerDetalleControl(false)}>
          <div className="bg-white rounded-xl shadow-flotante w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-start gap-2 px-4 py-3 border-b border-zinc-200">
              <h3 className="text-[14px] font-semibold text-zinc-900 flex-1">{control.estado === 'confirmado' ? 'Costeo confirmado' : validacion.titulo}</h3>
              <button onClick={() => setVerDetalleControl(false)} className="p-1 text-zinc-400 hover:text-zinc-700" title="Cerrar"><X size={16} /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3 text-[12.5px] text-zinc-800">
              {control.estado === 'confirmado' && (
                <p className="mb-2 font-semibold">{`Confirmado por ${controlDoc.confirmacion?.por ?? 'una persona'}${controlDoc.confirmacion?.en ? ` el ${controlDoc.confirmacion.en}` : ''}${controlDoc.confirmacion?.nota ? `: ${controlDoc.confirmacion.nota}` : ''}`}</p>
              )}
              {validacion.lineas.length > 0
                ? <ul className="space-y-1">{validacion.lineas.map((t, i) => <li key={i}>{t}</li>)}</ul>
                : <p className="text-zinc-500">Sin avisos.</p>}
            </div>
            <div className="border-t border-zinc-200 px-4 py-3 space-y-2 text-[12px]">
              {!congelado && (
                <button type="button" onClick={revisarImagen} disabled={leyendoImagen}
                  className="rounded border border-zinc-300 bg-white px-2 py-1 font-semibold disabled:opacity-40">
                  {leyendoImagen ? 'Mirando el PDF…' : controlDoc.lecturaImagen ? 'Volver a revisar la imagen del PDF' : 'Revisar contra la imagen del PDF'}
                </button>
              )}
              {avisa && !congelado && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-zinc-600">Es solo un aviso: no bloquea exportar ni enviar a aprobar.</span>
                  {control.estado === 'diferencias' && (
                    <input value={notaConfirmacion} onChange={e => setNotaConfirmacion(e.target.value)} aria-label="Por qué el costeo está bien"
                      placeholder="Si está bien así, escribe por qué" className="min-w-[220px] flex-1 rounded border border-red-300 bg-white px-2 py-1 text-zinc-800" />
                  )}
                  <button type="button" onClick={confirmarCosteo} disabled={confirmando || (control.estado === 'diferencias' && notaConfirmacion.trim().length < 10)}
                    className="rounded border border-zinc-300 bg-white px-2 py-1 font-semibold disabled:opacity-40">
                    {confirmando ? 'Confirmando…' : 'Lo comparé con las bases: dejar constancia'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>, document.body)}
      <div className="flex items-start justify-between gap-3 flex-wrap mb-1">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center flex-shrink-0">
            <Calculator size={16} className="text-emerald-600" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[15px] font-semibold text-zinc-900 leading-tight">Costeo · {licitacionCodigo}</h2>
              {alertaCantidad && (
                // El detalle completo va en el globo; clic abre el registro de cambios.
                <button type="button" onClick={() => setVerRegistro(true)}
                  title={`Se modificó la cantidad de ítems · ${alertaCantidad.quien} · ${fechaRegistro(alertaCantidad.fecha)}\n${alertaCantidad.cambios.join('\n')}`}
                  className="flex items-center gap-1 px-1.5 py-px rounded border border-red-200 bg-red-50 hover:bg-red-100 text-[11px] font-semibold text-red-700 leading-tight">
                  <AlertTriangle size={11} /> Cantidad de ítems modificada
                </button>
              )}
              {faltanItems && (
                <span role="alert"
                  title={`El costeo tiene ${faltanItems.tiene} ítems y la viabilidad trae ${faltanItems.esperado}. Revisa qué falta contra las bases y agrégalo antes de postular.`}
                  className="flex items-center gap-1 px-1.5 py-px rounded border border-red-200 bg-red-50 text-[11px] font-semibold text-red-700 leading-tight">
                  <AlertTriangle size={11} /> Faltan {faltanItems.esperado - faltanItems.tiene} ítem(s): {faltanItems.tiene} de {faltanItems.esperado}
                </span>
              )}
            </div>
            <p className="text-[11.5px] text-zinc-400">
              {estado.modalidad === 'suma_alzada' ? 'Global (suma alzada)' : estado.modalidad === 'por_linea' ? `Por línea — ${grupos.length} línea(s)` : `Por categoría — ${grupos.length} grupo(s)`}
              {ultimoGuardado && ` · guardado ${ultimoGuardado}`}
              {registro[0] && ` · último cambio: ${registro[0].quien}, ${fechaRegistro(registro[0].fecha)}`}
              {dirty && <span className="text-amber-600 font-semibold"> · cambios sin guardar</span>}
              {modoCompras && <span className="text-teal-600 font-semibold"> · modo Compras: costo real, links y las filas que tu perfil puede agregar</span>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Se rotula "Recargo s/costo" y no "Margen" a secas (03-sep-2026): es un multiplicador
              del costo (×1,25), NO la utilidad sobre la venta que muestra el cuadro comparativo.
              Con el rótulo viejo, un recargo de 25% arriba y un margen de 20% abajo parecían una
              contradicción. El equivalente se muestra al lado para que se lean juntos. */}
          <label className="flex items-center gap-1.5 text-[11.5px] font-semibold text-zinc-500 px-2 py-1.5 border border-zinc-200 rounded-lg" title="Margen SOBRE LA VENTA: 25 % significa que un cuarto del precio es utilidad.">
            {porHoja ? `Margen · ${grpCabecera.linea != null ? `Línea ${grpCabecera.linea}` : grpCabecera.nombre}` : 'Margen s/venta'}
            <InputDecimalCL
              valor={margenCabecera}
              disabled={congelado}
              onFijar={m => fijarMargen(porHoja ? giCabecera : null, m)}
              title="Admite decimales con coma, ej. 14,45"
              className="w-14 bg-transparent text-right font-semibold text-zinc-800 outline-none disabled:opacity-60"
            />
            %
          </label>
          {porHoja && (
            <button
              onClick={() => fijarMargen(null, margenCabecera)}
              disabled={congelado}
              title="Deja todas las líneas con el margen de esta. Si hay ítems con margen propio, pregunta si también van."
              className="px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-lg border border-zinc-200 transition-colors disabled:opacity-50"
            >
              Aplicar a todas
            </button>
          )}
          <button
            onClick={recargarDesdeViabilidad}
            disabled={recargando || congelado}
            title="Trae los ítems nuevos que tenga la viabilidad, sin tocar lo que ya llenaste"
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-lg border border-zinc-200 transition-colors disabled:opacity-50"
          >
            {recargando ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            Actualizar
          </button>
          <label
              title="Trae a este costeo los precios, cantidades y links de un Excel de costeo ya llenado. Solo rellena lo que está vacío y no guarda: revisas y luego «Guardar»."
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold rounded-lg border border-zinc-200 transition-colors ${importando || (congelado && !modoCompras) ? 'opacity-50 cursor-not-allowed text-zinc-400' : 'cursor-pointer text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50'}`}
            >
              {importando ? <Loader2 size={12} className="animate-spin" /> : <FileSpreadsheet size={12} />}
              Importar Excel
              <input type="file" accept=".xlsx,.xlsm" className="hidden" disabled={importando || (congelado && !modoCompras)}
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importarExcel(f); }} />
            </label>
          <button
            onClick={() => setVerRegistro(true)}
            title="Quién guardó o modificó el costeo, cuándo y qué cambió"
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-lg border border-zinc-200 transition-colors"
          >
            <History size={12} />
            Registro{registro.length > 0 && ` (${registro.length})`}
          </button>
          {esAdmin && <button
            onClick={exportarExcel}
            disabled={exportando}
            title={"Descarga este costeo en el mismo Excel que el costeo automático (plantilla, hojas por línea, resumen y AUDITORIA), con lo que está en pantalla aunque no esté guardado"}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-lg border border-zinc-200 transition-colors disabled:opacity-50"
          >
            {exportando ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
            Exportar Excel
          </button>}
          <button
            onClick={guardar}
            disabled={guardando || (congelado && !modoCompras) || !dirty || (!modoCompras && sinLink.length > 0)}
            title={sinLink.length > 0
              ? `Falta en Link 1 un link o un comentario de al menos 5 caracteres en ${sinLink.length} ítem(s) ya cotizado(s). Complétalos para poder guardar.`
              : undefined}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors disabled:opacity-40"
          >
            {guardando ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
            Guardar
          </button>
          {standalone ? (
            <a
              href={`/negocios/${negocioId}`}
              title="Volver a la ficha del negocio en esta misma pestaña"
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-lg border border-zinc-200 transition-colors"
            >
              <ArrowLeft size={12} /> Volver al negocio
            </a>
          ) : enGrandeFlotante ? (
            // Grande y flotante a la vez: minimizar a burbuja es gratis (no pierde nada, el
            // componente sigue montado), pero cerrarla del todo pasa por cerrarFlotante(), que
            // pregunta si hay cambios sin guardar (pedido del usuario, 07-sep-2026).
            <>
              <button
                onClick={() => void minimizarFlotante()}
                title="Minimizar a burbuja (Esc) — sigue editando cuando quieras desde el botón redondo, no se pierde nada"
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-lg border border-zinc-200 transition-colors"
              >
                <Minimize2 size={12} /> Minimizar
              </button>
              <button onClick={cerrarFlotante} title="Cerrar" className="p-1.5 text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 rounded-lg transition-colors">
                <X size={16} />
              </button>
            </>
          ) : (
            // Burbuja flotante (pedido del usuario, 07-sep-2026; ampliada a TODA LA APP y a
            // pantalla completa el 08-sep-2026: "se ve muy pequeño... necesito que se vea
            // grande... cuando esté en grande también quiero poder mandarlo a la burbuja").
            // Un solo botón: abre GRANDE (pantalla completa) y flotante a la vez — se mantiene
            // abierto aunque navegues a otra página, y desde ahí "Minimizar" lo manda a la
            // burbuja (botón redondo) sin perder nada.
            <button
              onClick={abrirCosteoGrande}
              title="Abre el costeo grande — se mantiene abierto aunque navegues a otra página de la app; minimízalo a una burbuja cuando quieras seguir trabajando en otra parte"
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors"
            >
              <Maximize2 size={12} /> Abrir costeo
            </button>
          )}
        </div>
      </div>

      <div className={`flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-zinc-500 ${grande ? 'items-center mt-1' : 'mt-2'}`}>
        <span>Costo total: <span className="font-semibold text-zinc-700">{fmtCLP(costoGeneral)}</span></span>
        <span>Precio total: <span className="font-semibold text-emerald-700">{fmtCLP(totalGeneral)}</span></span>
        {gruposOfertados.length < grupos.length && (
          <span className="text-zinc-400">({grupos.length - gruposOfertados.length} línea(s) apagada(s), no cuentan)</span>
        )}
        {presupuestoRubros && <span className="font-semibold text-amber-800">Las bases reparten el presupuesto: {presupuestoRubros} (con IVA). Revisa que cada parte quede bajo su tope.</span>}
        {grande && (
          <button type="button" onClick={() => setVerAvisos(v => !v)} aria-expanded={verAvisos}
            title={resumenAvisos.map(a => a.texto).join('\n') || validacion.titulo}
            className={`flex min-w-0 flex-[1_1_320px] items-center gap-1.5 rounded border px-2 py-0.5 text-left text-[11.5px] font-semibold focus-visible:ring-2 focus-visible:ring-marca/60 ${tonoAvisos}`}>
            {resumenAvisos.length > 0 ? <AlertTriangle size={13} className="shrink-0" /> : <ShieldCheck size={13} className="shrink-0" />}
            <span role={resumenAvisos.length > 0 ? 'alert' : 'status'} className="min-w-0 flex-1 truncate">
              {resumenAvisos.map(a => a.texto).join(' · ') || (control.estado === 'confirmado' ? 'Costeo confirmado' : validacion.titulo)}
            </span>
            <span className="shrink-0 underline">
              {verAvisos ? 'Cerrar' : resumenAvisos.length > 1 ? `Ver ${resumenAvisos.length} avisos` : 'Ver detalle'}
            </span>
          </button>
        )}
        {grande && (otrosEnCosteo.length > 0 || guardoOtro) && (
          <button type="button" role="status" onClick={() => setVerAvisos(v => !v)}
            title={`${otrosEnCosteo.map(p => `${p.nombre}${p.sinGuardar ? ' (con cambios sin guardar)' : ''}`).join(', ')}\nAl guardar se juntan los trabajos; si dos cambian la misma casilla, queda el último guardado y se avisa.`}
            className="max-w-full truncate rounded border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11.5px] font-semibold text-sky-900 focus-visible:ring-2 focus-visible:ring-marca/60">
            {guardoOtro ? `${presencia?.por || 'Otra persona'} guardó cambios`
              : otrosEnCosteo.length === 1 ? `También aquí: ${otrosEnCosteo[0].nombre}${otrosEnCosteo[0].sinGuardar ? ' (sin guardar)' : ''}`
              : `${otrosEnCosteo.length + 1} personas en este costeo`}
          </button>
        )}
      </div>

      {!grande && avisosAbajo}
      {grande && verAvisos && (
        <div className="absolute inset-x-3 top-full mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-3 shadow-flotante">
          {avisosArriba}
          {avisosAbajo}
        </div>
      )}
      {verRegistro && createPortal(
        <RegistroCambiosModal registro={registro} codigo={licitacionCodigo} onCerrar={() => setVerRegistro(false)} />,
        document.body,
      )}
    </div>
  );

  const giActivo = Math.min(grupoActivo, grupos.length - 1);
  // «Todas juntas»: una hoja VIRTUAL con las filas de las hojas ofertadas (las mismas filas, no copias); cada fila guarda
  // en `posicion` de qué hoja y qué lugar es, para que editarla actúe sobre la hoja de verdad.
  const posicion = new Map<string, { gi: number; fi: number }>();
  grupos.forEach((grp, gi) => grp.filas.forEach((f, fi) => posicion.set(f.id, { gi, fi })));
  const g: GrupoEditor = juntas
    ? { nombre: 'Todas juntas', linea: null, ofertamos: true, filas: gruposOfertados.flatMap(x => x.filas) }
    : grupos[giActivo];
  // Totales de la fila de abajo: los de la hoja abierta, o la suma de las ofertadas (cada una con su margen) en «Todas juntas».
  const costoDeEstaHoja = juntas ? costoGeneral : costoGrupo(g, margen);
  const ventaDeEstaHoja = juntas ? totalGeneral : totalGrupo(g, margen);
  const costoRealDeEstaHoja = costoRealGrupo(g);
  const af = autofiltro?.hoja === g.nombre ? autofiltro : null;
  const aplicarAutofiltro = (filtros: Record<string, FiltroColumna>, orden: OrdenColumna | null) =>
    setAutofiltro(Object.keys(filtros).length || orden ? { hoja: g.nombre, filtros, orden, vista: calcularVista(g, margen, filtros, orden) } : null);
  // Filas a dibujar con su índice REAL en la hoja (actualizarFila/eliminarFila trabajan con él):
  // las de la foto del filtro, en su orden, y al final las agregadas después de filtrar.
  let filasVista = g.filas.map((f, i) => ({ f, fi: posicion.get(f.id)?.fi ?? i, gi: posicion.get(f.id)?.gi ?? giActivo }));
  if (af) {
    const pos = new Map(af.vista.visibles.map((id, i) => [id, i]));
    const conocidas = new Set(af.vista.conocidas);
    filasVista = [
      ...filasVista.filter(x => pos.has(x.f.id)).sort((a, b) => pos.get(a.f.id)! - pos.get(b.f.id)!),
      ...filasVista.filter(x => !conocidas.has(x.f.id)),
    ];
  }

  // ── La "hoja" ────────────────────────────────────────────────────────────────────────────
  const Hoja = (
    <div className="border border-[#c6c6c6] bg-white shadow-sm flex-1 min-h-0 min-w-0 flex flex-col" style={{ fontFamily: FUENTE_HOJA }}>
      {verImagen && createPortal(
        <div className="fixed inset-0 z-[400] bg-black/70 flex items-center justify-center p-6" onClick={() => setVerImagen(null)} role="dialog" aria-modal="true" aria-label="Imagen del producto">
          <div className="relative max-w-[92vw] max-h-[90vh] bg-white rounded-xl p-3 shadow-flotante flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2 pb-2">
              <p className="flex-1 min-w-0 text-[12.5px] font-semibold text-zinc-800 truncate" title={verImagen.detalle}>{verImagen.detalle || 'Imagen del producto'}</p>
              <a href={verImagen.url} target="_blank" rel="noopener noreferrer" title="Abrir en una pestaña nueva" className="p-1 text-zinc-400 hover:text-teal-600"><ExternalLink size={14} /></a>
              <button onClick={() => setVerImagen(null)} title="Cerrar" className="p-1 text-zinc-400 hover:text-zinc-800"><X size={16} /></button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={verImagen.url} alt={verImagen.detalle} className="max-w-full max-h-[78vh] object-contain mx-auto rounded" />
          </div>
        </div>,
        document.body,
      )}
      {menuFiltro && (
        <MenuFiltroColumna
          key={menuFiltro.col} col={menuFiltro.col} x={menuFiltro.x} y={menuFiltro.y}
          valores={valoresDeColumna(menuFiltro.col, g, margen)}
          filtro={af?.filtros[menuFiltro.col]}
          orden={af?.orden?.col === menuFiltro.col ? af.orden.dir : null}
          onCerrar={() => setMenuFiltro(null)}
          onAplicar={(flt, dir) => {
            const col = menuFiltro.col;
            const filtros = { ...af?.filtros };
            if (flt) filtros[col] = flt; else delete filtros[col];
            const orden = dir ? { col, dir } : af?.orden?.col === col ? null : af?.orden ?? null;
            aplicarAutofiltro(filtros, orden);
            setMenuFiltro(null);
          }}
        />
      )}
      {af && (
        <div className="px-2 py-1 border-b border-[#c6c6c6] flex items-center gap-3 text-[11.5px] text-zinc-600 flex-shrink-0" style={{ background: '#e8f0fe' }}>
          <IconFilter size={12} className="text-[#1a73e8]" />
          <span>
            Mostrando <b>{filasVista.length}</b> de {g.filas.length} filas
            {af.orden && <> · ordenado por «{af.orden.col}»</>}. Los totales siguen sumando todas las filas.
          </span>
          {/* Volver a filtrar: reaplica la foto con los datos editados (y suma las filas nuevas al filtro). */}
          <button type="button" onClick={() => aplicarAutofiltro(af.filtros, af.orden)} className="font-semibold text-[#1a73e8] hover:underline">Volver a aplicar</button>
          <button type="button" onClick={() => setAutofiltro(null)} className="font-semibold text-[#1a73e8] hover:underline">Quitar filtros</button>
        </div>
      )}
      <div className="overflow-auto flex-1">
        <table className="border-collapse w-full" style={{ minWidth: 1672 }}>
          <colgroup>
            <col style={{ width: 34 }} />{/* # de fila */}
            <col style={{ width: 56 }} />{/* A Línea */}
            <col style={{ minWidth: 220 }} />{/* B Detalle */}
            <col style={{ width: 150 }} />{/* Complemento (texto largo del detalle) */}
            <col style={{ width: 70 }} />{/* Imagen (foto del producto, después del detalle) */}
            <col style={{ width: 64 }} />{/* C Unidad */}
            <col style={{ width: 110 }} />{/* D Sku */}
            <col style={{ width: 76 }} />{/* E Cantidad */}
            <col style={{ width: 100 }} />{/* F Valor c/IVA */}
            <col style={{ width: 96 }} />{/* G Costo unit. neto */}
            <col style={{ width: 96 }} />{/* H Costo total neto */}
            <col style={{ width: 72 }} />{/* I % margen (por fila) */}
            <col style={{ width: 96 }} />{/* J Precio unit. venta */}
            <col style={{ width: 100 }} />{/* K Precio total neto */}
            <col style={{ width: 104 }} />{/* L Costo unitario REAL */}
            <col style={{ width: 104 }} />{/* M Costo total neto REAL */}
            <col style={{ width: 78 }} />{/* N VARIACION */}
            <col style={{ width: 100 }} />{/* O Link 1 */}
            <col style={{ width: 100 }} />{/* P Link 2 */}
            <col style={{ width: 100 }} />{/* Q Link 3 */}
            <col style={{ width: 28 }} />{/* borrar fila */}
          </colgroup>
          <thead className="sticky top-0 z-10">
            {/* Fila de letras de columna — puro decorado, como el chrome de Excel/Sheets. */}
            <tr style={{ background: '#f3f2f1' }}>
              <th className="h-[18px] text-[9px] font-normal text-zinc-400" style={{ border: `1px solid ${GRID_BORDE}` }} />
              {LETRAS.map(l => (
                <th key={l} className="h-[18px] text-[9px] font-normal text-zinc-400 text-center select-none" style={{ border: `1px solid ${GRID_BORDE}` }}>{l}</th>
              ))}
            </tr>
            {/* Fila 1 de la hoja: los encabezados de columna, iguales a la plantilla real. */}
            <tr style={{ background: '#f3f2f1' }}>
              <th className="text-[11px] font-normal text-zinc-500 text-center" style={{ border: `1px solid ${GRID_BORDE}` }}>1</th>
              {([
                ['Ítem', 'Número del producto dentro de la hoja. Las líneas de la licitación son las hojas de abajo.'], ['Detalle de producto', ''], ['Complemento', 'Texto largo que complementa el detalle: haz clic para pegarlo o escribirlo; si ya hay texto, se abre en un globo que puedes editar.'], ['Imagen', 'Foto del producto: súbela aquí y mírala con el ojo. Se guarda con el costeo.'], ['Unidad', ''], ['Sku proveedor', ''],
                ['Cantidad', ''], ['Valor c/IVA', ''],
                ['Costo unit. neto', ''], ['Costo total neto', ''],
                // Margen POR ÍTEM: normalmente vacío (hereda el del costeo completo, que es el que
                // manda). Se llena solo cuando un producto se vende con otro recargo, como en el
                // Excel del asistente — 1114-12-LE26 tiene =G4*2.1 en la plataforma satelital y
                // =G5*2 en el sensor, en la misma hoja.
                ['% margen', 'Recargo sobre el costo de ESTE ítem. Vacío = usa el margen del costeo completo (el número gris es el que se está aplicando). Escribe otro número —o "x2,1"— para venderle a este ítem con margen propio.'],
                ['Precio unit. venta', ''], ['Precio total neto', ''],
                // Único encabezado con tooltip propio: es la ÚNICA columna que se tipea a mano en
                // esta sección y de la que depende todo el bloque "COMPARATIVO REAL" del costado —
                // el usuario no la ubicaba porque el aviso de ese bloque la nombraba al revés
                // ("Costo real unit.") hasta el 03-sep-2026.
                ['Costo unit. REAL', 'Se tipea a mano cuando llega la factura/OC del proveedor. Alimenta el bloque "COMPARATIVO REAL" del costado — mientras esté vacía, ese bloque no tiene costo real que mostrar.'],
                ['Costo total REAL', ''], ['VARIACIÓN', ''], ['Link 1', ''], ['Link 2', ''], ['Link 3', ''],              ] as const).map(([h, tip]) => {
                const filtrada = !!af?.filtros[h];
                const dir = af?.orden?.col === h ? af.orden.dir : null;
                const Icono = filtrada ? IconFilter : dir === 'asc' ? IconSortAscending : dir === 'desc' ? IconSortDescending : IconChevronDown;
                return (
                  <th key={h} title={tip || undefined} className="px-1.5 py-1 text-left text-[11.5px] font-semibold text-zinc-800 whitespace-nowrap" style={{ border: `1px solid ${GRID_BORDE}` }}>
                    <div className="flex items-center gap-1">
                      <span className="flex-1">{h}</span>
                      {/* Flechita del autofiltro, como la de Excel: azul cuando la columna filtra u ordena. */}
                      <button type="button" title="Filtrar u ordenar esta columna"
                        onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setMenuFiltro({ col: h, x: r.left, y: r.bottom + 2 }); }}
                        className={`flex-shrink-0 w-4 h-4 flex items-center justify-center rounded-sm border ${filtrada || dir ? 'border-[#1a73e8] bg-[#e8f0fe] text-[#1a73e8]' : 'border-zinc-300 bg-white text-zinc-500 hover:border-zinc-500'}`}>
                        <Icono size={10} stroke={2.5} />
                      </button>
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {filasVista.map(({ f, fi, gi }, pos) => {
              const hojaDeFila = grupos[gi] ?? g;
              const margenFila = margenDeFila(f, hojaDeFila, margen);
              const leFaltaLink = hojaDeFila.ofertamos && faltaLink(f);
              const { costoUnitario, costoTotal, precioUnitarioSinDecimales, precioTotal } = calcularFormulas(f, margenFila);
              const bajoCosto = costoTotal != null && precioTotal != null && precioTotal < costoTotal;
              // VARIACIÓN de la fila — misma fórmula que la columna N del Excel: =(L/G)−1, en %.
              const variacion = variacionFila(f, costoUnitario);
              // Compras: lo ajeno queda bloqueado; solo Costo REAL y Links se habilitan, y sus propias filas nuevas por completo.
              const esAdic = !!f.esCostoAdicional;
              const baseBloq = congelado && !(modoCompras && (f.agregadoPorCompras || f.propiaCompras));
              const realBloq = congelado && !modoCompras;
              const celda = { border: `1px solid ${GRID_BORDE}`, height: 24 };
              const celdaFormula = { ...celda, background: bajoCosto ? '#fdeceb' : '#f8f9fb' };
              // «Todas juntas»: rótulo con el nombre de la hoja cada vez que cambia (A, B…), con su cantidad de ítems.
              const rotuloHoja = juntas && !unaFilaPorHoja && (pos === 0 || filasVista[pos - 1].gi !== gi) ? (
                <tr key={`hoja-${gi}`}>
                  <td colSpan={21} className="px-2 py-1 text-[11.5px] font-semibold text-teal-800" style={{ border: `1px solid ${GRID_BORDE}`, background: '#e6f4f1' }}>
                    {hojaDeFila.nombre} <span className="font-normal text-teal-700/70">· {hojaDeFila.filas.length} ítem(s)</span>
                  </td>
                </tr>
              ) : null;
              return (
                <Fragment key={f.id}>
                {rotuloHoja}
                <tr className="group">
                  {/* Número de fila real; en azul mientras hay filtro, como Excel. */}
                  <td className={`text-[11px] text-center ${af ? 'text-[#1a73e8]' : 'text-zinc-400'}`} style={{ ...celda, background: '#f3f2f1' }}>{(unaFilaPorHoja ? pos : fi) + 2}</td>
                  <td style={celda} className="text-[12px] text-center tabular-nums text-zinc-700" title={f.lineaReal != null ? `Línea ${f.lineaReal} de la licitación` : undefined}>{unaFilaPorHoja ? f.lineaReal ?? f.item : f.item}</td>
                  <td style={celda} className="p-0">
                    <CeldaDetalle value={f.detalle} base={f.detalleBase} disabled={baseBloq}
                      onChange={(v, alEmpezar) => actualizarFila(f.id, { detalle: v, detalleBase: f.detalleBase == null ? (alEmpezar.trim() && !esAdic ? alEmpezar : null) : f.detalleBase.startsWith(v) ? v : f.detalleBase })}
                      placeholder={esAdic ? 'Costo adicional (ej. Flete a Punta Arenas)' : 'Descripción del ítem'} />
                  </td>
                  <td style={celda} className="p-0">
                    <CeldaComplemento value={f.complemento} onChange={v => actualizarFila(f.id, { complemento: v })} disabled={baseBloq} />
                  </td>
                  <td style={celda} className="p-0">
                    <CeldaImagen url={f.imagenUrl} subiendo={subiendoImagen.has(f.id)} disabled={baseBloq}
                      onSubir={archivo => subirImagenFila(f, archivo)}
                      onQuitar={() => actualizarFila(f.id, { imagenUrl: null })}
                      onVer={() => setVerImagen({ url: f.imagenUrl as string, detalle: f.detalle })} />
                  </td>
                  <td style={celda} className="p-0">
                    <input value={f.unidad} onChange={e => actualizarFila(f.id, { unidad: e.target.value })} disabled={baseBloq || esAdic} className={celdaInput()} />
                  </td>
                  <td style={celda} className="p-0">
                    <input value={f.skuProveedor} onChange={e => actualizarFila(f.id, { skuProveedor: e.target.value })} disabled={baseBloq || esAdic} className={celdaInput()} placeholder={esAdic ? '' : 'Tienda / SKU'} />
                  </td>
                  <td style={celda} className="p-0"><CeldaNumero value={f.cantidad} onChange={v => actualizarFila(f.id, { cantidad: v })} disabled={baseBloq || esAdic} /></td>
                  <td style={celda} className="p-0" title={f.agregadoPorCompras ? 'Gasto extra de Compras: no se vende, solo tiene costo real.' : esAdic ? 'Costo adicional: no tiene valor de mercado, se escribe el Costo total neto.' : undefined}><CeldaNumero value={esAdic ? null : f.valorConIva} moneda onChange={v => actualizarFila(f.id, { valorConIva: v, ...(v != null && f.agregadoPorCompras ? { agregadoPorCompras: false } : {}) })} disabled={baseBloq || (modoCompras && !!f.agregadoPorCompras) || esAdic} /></td>
                  <td style={celdaFormula} onClick={() => !esAdic && explicarCeldaGris('Costo unit. neto')} className="px-1.5 text-right text-[12.5px] tabular-nums text-zinc-600" title="= Valor c/IVA / 1.19">{esAdic ? '—' : fmtCLP(costoUnitario != null ? Math.round(costoUnitario) : null)}</td>
                  {/* COSTO TOTAL NETO: en un ítem normal es una fórmula (cantidad × costo unitario) y no se escribe. En un COSTO ADICIONAL es lo único
                      que se tipea: el monto a mano que suma al costo total y baja el margen (no se vende). */}
                  {esAdic ? (
                    <td style={{ ...celda, background: '#fff7e6' }} className="p-0" title="Costo adicional escrito a mano: suma al costo total y baja el margen del proyecto, pero NO se vende ni va al anexo económico.">
                      <CeldaNumero value={f.costoAdicionalNeto ?? null} moneda disabled={baseBloq}
                        onChange={v => actualizarFila(f.id, { costoAdicionalNeto: v })}
                        // Vaciada y abandonada, la fila vuelve a la fórmula (no mientras se corrige: la casilla desaparecía al borrar).
                        onSalir={v => { if (v == null && f.cantidad != null) actualizarFila(f.id, { esCostoAdicional: false }); }} />
                    </td>
                  ) : (
                    <td style={celda} className="p-0">
                      <CeldaCostoTotal
                        costoTotal={costoTotal} fondo={celdaFormula.background as string}
                        disabled={baseBloq || (modoCompras && !!f.agregadoPorCompras)}
                        onAvisar={() => avisarFormula('total')}
                        onFijarTotal={t => {
                          // Solo el costo total neto: no se rellena Valor c/IVA, cantidad ni precio. La fila pasa a costo a mano (suma al costo, no se vende).
                          if (t == null) { actualizarFila(f.id, { valorConIva: null }); return; }
                          actualizarFila(f.id, { esCostoAdicional: true, costoAdicionalNeto: t, agregadoPorCompras: false });
                        }}
                      />
                    </td>
                  )}
                  {/* Margen de ESTA fila — la única celda de la cadena de fórmulas que se puede
                      pisar a mano. Vacía = hereda; con número propio, azul. */}
                  <td style={{ ...celda, background: f.margenVenta != null ? '#e8f0fe' : undefined }} className="p-0">
                    <CeldaMargenFila
                      propio={Number.isFinite(f.margenVenta as number) ? (f.margenVenta as number) : null}
                      efectivo={margenFila}
                      onChange={v => actualizarFila(f.id, { margenVenta: v, ...(v != null && f.agregadoPorCompras ? { agregadoPorCompras: false } : {}) })}
                      disabled={baseBloq || (modoCompras && !!f.agregadoPorCompras) || esAdic}
                    />
                  </td>
                  {/* PRECIO UNIT. VENTA: se puede escribir. Calcula solo el % margen de la fila (con aviso de que es una columna con fórmula). */}
                  {esAdic ? (
                    <td style={celdaFormula} className="px-1.5 text-right text-[12.5px] tabular-nums text-zinc-400" title="Un costo adicional no se vende">—</td>
                  ) : (
                    <td style={{ ...celda, background: f.margenVenta != null ? '#e8f0fe' : celdaFormula.background }} className="p-0">
                      <CeldaPrecioVenta
                        precio={precioUnitarioSinDecimales} fondo="transparent"
                        disabled={!esRolAdmin || baseBloq || (modoCompras && !!f.agregadoPorCompras)}
                        onAvisar={() => avisarFormula('precio')}
                        onFijarPrecio={p => actualizarFila(f.id, { valorConIva: valorConIvaParaPrecio(p, margenFila), ...(f.agregadoPorCompras ? { agregadoPorCompras: false } : {}) })}
                      />
                    </td>
                  )}
                  <td style={celdaFormula} onClick={() => !esAdic && explicarCeldaGris('Precio total neto')} className={`px-1.5 text-right text-[12.5px] font-semibold tabular-nums ${bajoCosto ? 'text-rose-600' : 'text-emerald-700'}`} title="= Cantidad × Precio unitario">{esAdic ? '—' : fmtCLP(precioTotal)}</td>
                  {/* "SECCIÓN COMPRAS" del Excel (columnas L, M y N de la plantilla real): el costo
                      unitario REAL se tipea cuando llega la factura/OC —es el único dato del cuadro
                      que no se deriva de nada— y las otras dos salen solas, con las MISMAS fórmulas:
                        M = L × E (costo total real)     N = (L / G) − 1 (variación contra lo cotizado) */}
                  <td style={{ ...celda, background: f.costoRealUnitario != null && f.cantidad == null && !f.agregadoPorCompras ? '#fdeceb' : f.costoRealUnitario != null ? '#fff7e6' : undefined }} className="p-0"
                      title={f.costoRealUnitario != null && f.cantidad == null && !f.agregadoPorCompras
                        ? 'Falta la Cantidad de esta fila: sin ella el costo real no se puede sumar al comparativo. Si es un costo que no se vendió (flete, horas extra), bórrala y usa "Agregar gasto extra".'
                        : 'Costo unitario NETO realmente pagado al proveedor. Se llena después de comprar; alimenta el bloque REAL del cuadro comparativo.'}>
                    <CeldaNumero value={f.costoRealUnitario} moneda onChange={v => actualizarFila(f.id, { costoRealUnitario: v })} disabled={realBloq} />
                  </td>
                  <td style={celdaFormula} className="px-1.5 text-right text-[12.5px] tabular-nums text-zinc-600" title="= Cantidad × Costo unitario REAL">{fmtCLP(costoRealFila(f))}</td>
                  <td style={celdaFormula} className={`px-1.5 text-right text-[12.5px] tabular-nums font-semibold ${variacion == null ? 'text-zinc-400' : variacion > 0 ? 'text-rose-600' : 'text-emerald-700'}`}
                      title="= (Costo unitario REAL / Costo unitario neto) − 1. Positivo = salió más caro de lo cotizado.">{fmtPct(variacion)}</td>
                  {/* Link 1 en rojo mientras la fila esté cotizada y sin respaldo: es la celda que
                      hay que llenar para poder guardar (ver faltaLink). */}
                  {(['link1', 'link2', 'link3'] as const).map((k, n) => {
                    const vacio = leFaltaLink && k === 'link1';
                    return (
                      <td key={k} style={{ ...celda, background: vacio ? '#fdeceb' : undefined }} className="p-0"
                          title={vacio ? 'Este ítem ya tiene precio: escribe aquí un link o un comentario (Link 2 y 3 son opcionales) — sin eso el costeo no se guarda.' : undefined}>
                        <CeldaLink value={f[k]} onChange={v => actualizarFila(f.id, { [k]: v })} disabled={realBloq} label={vacio ? 'Link o comentario' : `Link ${n + 1}`} />
                      </td>
                    );
                  })}
                  <td style={{ border: `1px solid ${GRID_BORDE}` }} className="text-center whitespace-nowrap">
                    {(f.link1 || f.link2 || f.link3) && (
                      generandoFicha.has(f.id) ? (
                        <span className="inline-block p-0.5 text-teal-400" title="Generando ficha técnica…">
                          <Loader2 size={11} className="animate-spin" />
                        </span>
                      ) : (
                        <button
                          onClick={() => generarFichaProducto(f)}
                          title="Generar ficha técnica desde el primer link cargado (sube un PDF a Documentos Propios)"
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-zinc-300 hover:text-teal-600 transition-opacity"
                        >
                          <FileSearch size={11} />
                        </button>
                      )
                    )}
                    {/* Una fila sin precio de mercado que en realidad es un costo que no se vendió (flete, horas
                        extra) se pasa a "gasto extra" en un clic, sin tener que borrarla y volver a escribirla. */}
                    {!congelado && !modoCompras && !f.agregadoPorCompras && !esAdic && f.valorConIva == null && (
                      <button onClick={() => actualizarFila(f.id, { agregadoPorCompras: true, margenVenta: null, cantidad: f.cantidad ?? 1 })}
                        title="Convertir en gasto extra: un costo que no se le vendió al cliente. Suma al costo real (gastos adicionales) y deja de contar como ítem ofertado."
                        className="opacity-0 group-hover:opacity-100 px-1 text-[9.5px] font-semibold text-zinc-400 hover:text-teal-600 transition-opacity">
                        GASTO
                      </button>
                    )}
                    {(!congelado || (modoCompras && (f.agregadoPorCompras || f.propiaCompras))) && (
                      <button onClick={() => eliminarFila(f.id)} className="opacity-0 group-hover:opacity-100 p-0.5 text-zinc-300 hover:text-rose-600 transition-opacity">
                        <Trash2 size={11} />
                      </button>
                    )}
                  </td>
                </tr>
                </Fragment>
              );
            })}
            {g.filas.length === 0 && (
              <tr><td colSpan={21} className="px-4 py-6 text-center text-zinc-400 text-[12px]" style={{ border: `1px solid ${GRID_BORDE}` }}>Sin ítems en esta hoja</td></tr>
            )}
            {g.filas.length > 0 && filasVista.length === 0 && (
              <tr><td colSpan={21} className="px-4 py-6 text-center text-zinc-400 text-[12px]" style={{ border: `1px solid ${GRID_BORDE}` }}>Ninguna fila calza con el filtro</td></tr>
            )}
            {/* Fila de totales — mismo lugar que la fila SUMA() de la plantilla de Excel. Cada
                suma queda justo bajo SU columna (Costo total neto / Precio total neto). */}
            <tr>
              <td className="text-[11px] text-zinc-400 text-center" style={{ border: `1px solid ${GRID_BORDE}`, background: '#f3f2f1', height: 26 }}>{g.filas.length + 2}</td>
              <td colSpan={8} className="px-1.5 text-[11.5px] font-semibold text-zinc-500" style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5' }}>{juntas ? 'TOTAL DE TODAS LAS HOJAS JUNTAS' : 'TOTALES DE ESTA HOJA'}</td>
              <td style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5' }} />
              <td className="px-1.5 text-right text-[12.5px] font-semibold text-zinc-800 tabular-nums" style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5', borderTop: `2px solid ${GRID_BORDE}` }}>{fmtCLP(costoDeEstaHoja)}</td>
              <td colSpan={2} style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5' }} />
              <td className="px-1.5 text-right text-[12.5px] font-semibold text-emerald-700 tabular-nums" style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5', borderTop: `2px solid ${GRID_BORDE}` }}>{fmtCLP(ventaDeEstaHoja)}</td>
              <td style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5' }} />
              <td className="px-1.5 text-right text-[12.5px] font-semibold text-amber-700 tabular-nums" title="Costo REAL total de esta hoja (solo las filas que ya tienen costo real cargado)" style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5', borderTop: `2px solid ${GRID_BORDE}` }}>{costoRealDeEstaHoja > 0 ? fmtCLP(costoRealDeEstaHoja) : '—'}</td>
              {/* Variación de la hoja: sobre los TOTALES, no el promedio de las filas (el AVERAGE
                  del Excel le da el mismo peso a un ítem de $80.000 que a uno de $3.000.000). */}
              <td className="px-1.5 text-right text-[12.5px] font-semibold tabular-nums text-zinc-600" title="= (Costo total REAL / Costo total neto) − 1, sobre los totales de la hoja" style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5', borderTop: `2px solid ${GRID_BORDE}` }}>
                {costoRealDeEstaHoja > 0 && costoDeEstaHoja > 0 ? fmtPct((costoRealDeEstaHoja / costoDeEstaHoja - 1) * 100) : '—'}
              </td>
              <td colSpan={4} style={{ border: `1px solid ${GRID_BORDE}`, background: '#eef1f5' }} />
            </tr>
          </tbody>
        </table>
      </div>
      {!juntas && (!congelado || modoCompras) && (puedeAgregar.fila || puedeAgregar.gasto || puedeAgregar.adicional) && (
        <div className="px-2 py-1.5 border-t border-[#c6c6c6] flex-shrink-0" style={{ background: '#f9fafb' }}>
          <div className="flex items-center gap-4">
            {puedeAgregar.fila && (
              <button onClick={() => agregarFila(giActivo, false)} className="flex items-center gap-1 text-[11.5px] font-semibold text-zinc-500 hover:text-teal-700">
                <Plus size={12} /> Agregar fila
              </button>
            )}
            {puedeAgregar.gasto && (
              <button onClick={() => agregarFila(giActivo, true)}
                title="Un costo que no se le vendió al cliente (flete, horas extra, un imprevisto): suma al costo real y a los gastos adicionales del comparativo, pero no a la venta."
                className="flex items-center gap-1 text-[11.5px] font-semibold text-zinc-500 hover:text-teal-700">
                <Plus size={12} /> Agregar gasto extra
              </button>
            )}
            {puedeAgregar.adicional && (
              <button onClick={() => agregarCostoAdicional(giActivo)}
                title="Un costo que se suma a mano al costo total (flete, despacho, capacitación…): baja el margen pero no se vende ni va al anexo económico. Escribes directo el Costo total neto."
                className="flex items-center gap-1 text-[11.5px] font-semibold text-amber-700 hover:text-amber-900">
                <Plus size={12} /> Agregar costo adicional
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Pestañas de hoja, abajo — igual que Excel/Sheets. Cada una trae su propio check
          "¿ofertamos?" — como el selector de líneas a ofertar del resto de la app, pero acá
          alcanza con marcar la hoja: ver GrupoEditor.ofertamos. ─────────────────────────── */}
      {grupos.length > 1 && (
        <div className="flex items-end gap-1 px-1.5 pt-1.5 pb-1 border-t border-[#c6c6c6] overflow-x-auto flex-shrink-0" style={{ background: '#f3f2f1' }}>
          {grupos.map((grp, i) => (
            <div
              key={grp.nombre}
              className={`flex-shrink-0 flex items-center gap-1.5 pl-2 pr-3 py-1.5 text-[11.5px] font-semibold transition-colors cursor-pointer ${
                !juntas && i === grupoActivo
                  ? 'bg-white text-zinc-900 border border-b-0 border-[#c6c6c6] rounded-t-sm -mb-px'
                  : 'text-zinc-500 hover:text-zinc-800 hover:bg-white/60 rounded-t-sm'
              } ${!grp.ofertamos ? 'opacity-50' : ''}`}
              onClick={() => { setGrupoActivo(i); setVistaJunta(false); }}
            >
              {!congelado && (
                <input
                  type="checkbox"
                  checked={grp.ofertamos}
                  onClick={e => e.stopPropagation()}
                  onChange={() => alternarOfertamos(i)}
                  title="¿Ofertamos esta línea?"
                  className="h-3 w-3 accent-emerald-600"
                />
              )}
              <span className={!grp.ofertamos ? 'line-through' : ''}>{grp.linea != null ? `Línea ${grp.linea}` : grp.nombre}</span>
            </div>
          ))}
          {/* Vista de todas las hojas a la vez (A + B): no mueve nada, solo las muestra juntas con un rótulo por hoja. */}
          <div
            className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] font-semibold transition-colors cursor-pointer ${unaFilaPorHoja ? 'order-first' : ''} ${
              juntas
                ? 'bg-white text-teal-800 border border-b-0 border-[#c6c6c6] rounded-t-sm -mb-px'
                : 'text-teal-700 hover:text-teal-900 hover:bg-white/60 rounded-t-sm'
            }`}
            onClick={() => setVistaJunta(true)}
            title="Ver las filas de todas las hojas juntas, con el total de todas"
          >
            Todas juntas
          </div>
          {!congelado && (
            <button
              onClick={unirHojas}
              title="Vuelve a juntar todas las hojas ofertadas en una sola"
              className="flex-shrink-0 flex items-center gap-1 ml-auto px-2 py-1 text-[11px] font-semibold text-zinc-400 hover:text-zinc-700"
            >
              <Combine size={11} /> Unir en una hoja
            </button>
          )}
        </div>
      )}
    </div>
  );

  // Cuadro de abajo del costeo grande: abierto y completo por defecto; plegarlo lo decide quien costea (dueño, 24-dic-2026).
  // Plegado deja a la vista utilidad, margen y distancia del tope, para no pasarse del presupuesto sin notarlo.
  const compAbajo = juntas ? compJunto : compDeHoja(g);
  // Plegado va junto a las cifras y no a la derecha: ahí lo tapan los botones flotantes del chat y de reportar error.
  const botonTotales = (
    <button type="button" onClick={() => setTotalesPlegados(v => !v)} aria-expanded={!totalesPlegados}
      className={`${totalesPlegados ? '' : 'absolute right-2 top-1'} flex items-center gap-1 rounded px-1.5 text-[11.5px] font-semibold text-teal-700 hover:underline focus-visible:ring-2 focus-visible:ring-marca/60`}>
      <IconChevronDown size={13} className={totalesPlegados ? 'rotate-180' : ''} /> {totalesPlegados ? 'Mostrar totales' : 'Plegar totales'}
    </button>
  );
  const totalesAbajo = (
    <div className="relative flex-shrink-0">
      {totalesPlegados ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-0.5 border border-[#c6c6c6] bg-white py-1 px-3 text-[11.5px] text-zinc-500 shadow-sm">
          <span className="font-semibold">{juntas ? 'Todas juntas' : g.linea != null ? `Línea ${g.linea}` : g.nombre}{!g.ofertamos && ' · no se oferta'}</span>
          <span>Utilidad neta: <span className={`font-semibold tabular-nums ${compAbajo.utilidadEstimada < 0 ? 'text-red-600' : 'text-zinc-800'}`}>{fmtCLP(Math.round(compAbajo.utilidadEstimada))}</span></span>
          <span>Margen s/venta: <span className="font-semibold tabular-nums text-zinc-800">{fmtPct(compAbajo.margenEstimado)}</span></span>
          <span>Distancia del tope: <span className={`font-semibold tabular-nums ${(compAbajo.distanciaPresupuesto ?? 0) < 0 ? 'text-red-600' : 'text-zinc-800'}`}>{fmtPct(compAbajo.distanciaPresupuesto)}</span></span>
          {botonTotales}
        </div>
      ) : juntas ? cuadroJunto(true) : cuadroDeHoja(g, giActivo, true)}
      {!totalesPlegados && botonTotales}
    </div>
  );

  // ── Burbuja flotante GLOBAL ──────────────────────────────────────────────────────────────────
  // Esta instancia ES la burbuja (la montó <CosteoFlotanteHost/> en el layout raíz — nunca una
  // página). Es un portal puro: no tiene "hueco" propio en ningún lado, así que jamás cae al
  // return de abajo (el embebido normal) ni a `pantallaCompleta` (esa es solo para `standalone`).
  // Al vivir en el layout raíz de Next.js (que no se desmonta al navegar), sobrevive a cualquier
  // cambio de página — a diferencia de la versión anterior (07-sep-2026), que era la MISMA
  // instancia embebida en la página del negocio y desaparecía en cuanto se cambiaba de sección o
  // de ruta. 'grande' = pantalla completa (pedido del usuario, 08-sep-2026: "se ve muy
  // pequeño... necesito que se vea grande" — reemplaza el panel chico de 880×640 que tenía
  // antes), 'burbuja' = minimizada a un botón redondo.
  if (modoFlotanteGlobal) {
    return createPortal(
      flot.modo === 'grande' ? (
        <div className={CLS_COSTEO_GRANDE}>
          {Cabecera}
          <div className={CLS_CUERPO_GRANDE}>
            {/* La planilla toma todo el alto que sobra; el resumen queda fijo debajo. */}
            <div className={CLS_HOJA_GRANDE}>{Hoja}</div>
            {totalesAbajo}
          </div>
        </div>
      ) : (
        // Minimizada: solo el botón redondo, como el chat head de WhatsApp — un clic la
        // vuelve a abrir grande, tal cual quedó.
        <button
          onClick={() => flot.expandir()}
          title={dirty ? `Costeo · ${licitacionCodigo} — cambios sin guardar, clic para volver a abrirlo` : `Costeo · ${licitacionCodigo} — clic para volver a abrirlo`}
          className="fixed bottom-5 right-5 z-[90] w-14 h-14 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-flotante flex items-center justify-center transition-colors"
        >
          <Calculator size={22} />
          {dirty && <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-amber-400 border-2 border-white" />}
        </button>
      ),
      document.body,
    );
  }

  // Solo alcanza este punto `standalone` (la pestaña propia /negocios/[id]/costeo): ya no hay
  // ningún botón que ponga `pantallaCompleta` en `true` para la instancia embebida — ese camino
  // ahora es SIEMPRE el global de arriba (`abrirCosteoGrande` → modoFlotanteGlobal, modo 'grande').
  if (pantallaCompleta) {
    return createPortal(
      <div className={CLS_COSTEO_GRANDE}>
        {Cabecera}
        {/* LA PLANILLA ARRIBA, A TODO EL ANCHO, Y EL CUADRO COMPARATIVO DEBAJO (03-sep-2026).
            Antes el cuadro era una columna fija de 268 px al costado —imitando dónde vive en el
            Excel del comercial—, y en un notebook le quitaba ese ancho justo a lo que se está
            editando: la planilla (1.380 px de columnas) quedaba apretada y encima se desbordaba
            POR ENCIMA del cuadro, porque el contenedor de la hoja no tenía `min-w-0` y un flex
            child con una tabla adentro no se encoge sin eso. Abajo, el mismo cuadro se reparte en
            columnas que se adaptan al ancho disponible y ocupa menos alto que la tira vertical. */}
        <div className={CLS_CUERPO_GRANDE}>
          <div className={CLS_HOJA_GRANDE}>{Hoja}</div>
          {/* El cuadro de la hoja que se está mirando — el de las otras líneas se ve al cambiar de
              pestaña, para no comparar dos topes distintos en el mismo lugar. */}
          {totalesAbajo}
        </div>
      </div>,
      document.body,
    );
  }

  // El negocio de ESTA página ya está flotando en otro lado (la instancia global de arriba) —
  // acá no queda espacio en blanco, solo el aviso y un acceso directo. Nunca se edita dos veces
  // el mismo negocio a la vez.
  if (esNegocioActivoGlobal) {
    return (
      <div className="bg-white rounded-xl border border-dashed border-zinc-300 p-4 flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[12.5px] text-zinc-500 flex items-center gap-1.5">
          <PictureInPicture2 size={14} className="text-zinc-400 flex-shrink-0" />
          El costeo está abierto en una burbuja flotante
        </p>
        <button
          onClick={() => flot.expandir()}
          className="text-[11.5px] font-semibold text-teal-700 hover:underline flex-shrink-0"
        >
          Traer al frente
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 fade-in">
      {congelado && (
        <div className="bg-zinc-800 text-white rounded-xl px-4 py-3 flex items-center gap-2.5">
          <ShieldCheck size={16} className="text-zinc-300 flex-shrink-0" />
          <p className="text-[12.5px] font-semibold">Congelado — esta licitación ya se postuló, el costeo quedó de solo lectura.</p>
        </div>
      )}

      <div className="bg-white rounded-xl border border-zinc-200">{Cabecera}</div>

      {/* Vista previa chica — el editor de verdad vive grande y flotante (pedido del usuario,
          02-sep-2026: una planilla de más de 8 columnas no cabe cómoda en el panel angosto del
          negocio; 08-sep-2026: además queda flotando y sobrevive a la navegación — ver
          `abrirCosteoGrande`). Clic en cualquier parte abre lo mismo que "Abrir costeo" de arriba. */}
      <button
        onClick={abrirCosteoGrande}
        className="w-full bg-white rounded-xl border border-dashed border-zinc-300 hover:border-teal-300 hover:bg-teal-50/30 transition-colors p-8 flex flex-col items-center gap-2 text-center"
      >
        <Maximize2 size={20} className="text-zinc-400" />
        <p className="text-[13px] font-semibold text-zinc-700">Abrir la planilla de costeo</p>
        <p className="text-[11.5px] text-zinc-400 max-w-sm">
          {grupos.reduce((s, x) => s + x.filas.length, 0)} ítem(s)
          {grupos.length > 1 ? ` en ${grupos.length} hoja(s)` : ''} · se edita en pantalla completa, como el Excel, y se puede minimizar a una burbuja
        </p>
      </button>

      {/* Los cuadros comparativos se ven también acá, sin abrir la planilla: es el resumen que el
          comercial mira para decidir. Uno por línea, cada uno contra SU tope. */}
      {/* Una tarjeta por hoja, en columnas que se adaptan al panel (antes eran 272 px fijos: en un
          panel angosto sobraba espacio a la derecha y en uno ancho no se aprovechaba). */}
      <div className="grid gap-3 items-start grid-cols-[repeat(auto-fill,minmax(min(100%,272px),1fr))]">
        {grupos.map((grp, i) => <div key={grp.nombre} className="min-w-0">{cuadroDeHoja(grp, i)}</div>)}
      </div>

      <p className="flex items-start gap-1.5 text-[11px] text-zinc-400 px-1">
        <Sparkles size={11} className="flex-shrink-0 mt-0.5" />
        Costo y precio se calculan solos desde el valor con IVA y el margen — misma fórmula que la plantilla de Excel. Al guardar, el Motor Comercial recalcula sus alertas con estos mismos datos.
      </p>
    </div>
  );
}
