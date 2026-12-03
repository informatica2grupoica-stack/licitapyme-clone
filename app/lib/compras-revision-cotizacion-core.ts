// REVISIÓN DE LAS COTIZACIONES CARGADAS — funciones PURAS (3489-29-LP26, dueño 3-dic: «cuando se carguen, darme el aviso y corregirlo altiro»).
// Trabaja sobre lo ya guardado: sirve para las recién subidas y para las antiguas, sin volver a leer ni a subir nada.
import { lineasDesdeTabla } from '@/app/lib/compras-cotizacion-lineas';
import { baseRepartidaTambien } from '@/app/lib/compras-adicionales-ia';

export interface CotizacionARevisar {
  id: number; proveedorNombre: string; proveedorRut?: string | null; archivoNombre?: string | null; descripcionLibre?: string | null;
  moneda?: string | null; precioTotal?: number | null; precioTotalClp?: number | null; tipoCambioUsado?: number | null; homologadaAt?: string | null;
  items: Array<{ productoId: number; precioUnitario: number | null; precioBase?: number | null; adicionales: unknown[]; detalleDesviacion?: string | null }>;
}

export type TipoAviso = 'no_es_cotizacion' | 'repetida' | 'linea_doble' | 'total_mal' | 'sin_precio' | 'precio_raro';
export interface AvisoCotizacion {
  cotizacionId: number; tipo: TipoAviso; texto: string; productoId?: number;
  /** Lo que se puede hacer de un clic. «corregir» solo cuando el arreglo se calcula sin adivinar. */
  accion: 'eliminar' | 'corregir' | 'asignar';
}

const sinTildes = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const OTROS_DOCUMENTOS: Array<[RegExp, string]> = [
  [/orden[\s\-_]*de[\s\-_]*compra/, 'una orden de compra'],
  [/permiso de circulacion/, 'un permiso de circulación'],
  [/comprobante de pago/, 'un comprobante de pago'],
  [/guia[\s\-_]*de[\s\-_]*despacho/, 'una guía de despacho'],
  [/factura/, 'una factura'],
];

/** Solo si no quedó en ningún producto y en ninguna parte dice que sea una cotización. null = no hay motivo para dudar. */
export function pareceOtroDocumento(c: CotizacionARevisar): string | null {
  if (c.items.length) return null;
  const t = sinTildes(`${c.archivoNombre ?? ''}\n${c.descripcionLibre ?? ''}`);
  if (/cotiza|presupuesto|proforma/.test(t)) return null;
  return OTROS_DOCUMENTOS.find(([re]) => re.test(t))?.[1] ?? null;
}

/** Mismo proveedor, mismo total y las mismas líneas (cantidad y precio): el mismo documento subido dos veces. */
const firma = (c: CotizacionARevisar): string | null => {
  const lineas = lineasDesdeTabla(String(c.descripcionLibre || ''));
  if (!(Number(c.precioTotal) > 0) || !lineas.length) return null;
  return [c.proveedorRut || sinTildes(c.proveedorNombre), Number(c.precioTotal), ...lineas.map(l => `${l.cantidad}x${l.precioUnitario}`).sort()].join('|');
};

/** Solo las diferencias EXTREMAS con lo costeado (90 % más barato o 6 veces más caro). El aviso de la auditoría salta mucho antes y con las
 *  25 cotizaciones de 3489-29 eran 38 líneas: nadie las revisaría. */
const precioExtremo = (detalle: string): boolean => {
  const m = /\(([\d.]+(?:,\d+)?) % (más|menos)\)/.exec(detalle);
  if (!m) return false;
  const pct = Number(m[1].replace(/\./g, '').replace(',', '.'));
  return m[2] === 'menos' ? pct >= 90 : pct >= 500;
};

const ORDEN: TipoAviso[] = ['no_es_cotizacion', 'repetida', 'linea_doble', 'total_mal', 'sin_precio', 'precio_raro'];

export function revisarCotizaciones(cotizaciones: CotizacionARevisar[], nombreProducto: (id: number) => string): AvisoCotizacion[] {
  const avisos: AvisoCotizacion[] = [];
  const vistas = new Map<string, number>();
  const corto = (id: number) => { const n = nombreProducto(id).split(' - ')[0].trim(); return n.length > 60 ? `${n.slice(0, 58)}…` : n; };
  const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
  for (const c of [...cotizaciones].sort((a, b) => a.id - b.id)) {
    const otro = pareceOtroDocumento(c);
    if (otro) { avisos.push({ cotizacionId: c.id, tipo: 'no_es_cotizacion', accion: 'eliminar', texto: `No parece una cotización: es ${otro}.` }); continue; }
    const f = firma(c);
    const primera = f ? vistas.get(f) : undefined;
    if (primera != null) { avisos.push({ cotizacionId: c.id, tipo: 'repetida', accion: 'eliminar', texto: `Está repetida: mismo proveedor, total y líneas que la #${primera}.` }); continue; }
    if (f) vistas.set(f, c.id);
    const factor = c.moneda && c.moneda !== 'CLP' ? Number(c.tipoCambioUsado) || 1 : 1;
    const preciosDoc = lineasDesdeTabla(String(c.descripcionLibre || '')).flatMap(l => l.precioUnitario != null ? [l.precioUnitario * factor] : []);
    const total = Number(c.precioTotalClp ?? c.precioTotal);
    const mayor = Math.max(0, ...c.items.map(i => Number(i.precioBase) || 0));
    if (total > 0 && mayor > total * 1.01) avisos.push({ cotizacionId: c.id, tipo: 'total_mal', accion: 'asignar', texto: `El total leído (${pesos(total)}) es menor que el precio de un producto (${pesos(mayor)}): revisa el documento.` });
    for (const i of c.items) {
      const base = Number(i.precioBase) || 0;
      if (baseRepartidaTambien(i.adicionales as Array<{ concepto: string }>, base, preciosDoc)) {
        avisos.push({ cotizacionId: c.id, tipo: 'linea_doble', accion: 'corregir', productoId: i.productoId, texto: `«${corto(i.productoId)}»: la línea de ${pesos(base)} está sumada dos veces. Corregido queda en ${pesos(Number(i.precioUnitario) - base)} por unidad.` });
      } else if (i.precioUnitario == null) {
        avisos.push({ cotizacionId: c.id, tipo: 'sin_precio', accion: 'asignar', productoId: i.productoId, texto: `«${corto(i.productoId)}» quedó sin precio.` });
      } else if (precioExtremo(i.detalleDesviacion ?? '')) {
        avisos.push({ cotizacionId: c.id, tipo: 'precio_raro', accion: 'asignar', productoId: i.productoId, texto: `«${corto(i.productoId)}» a ${pesos(Number(i.precioUnitario))}: muy lejos de lo costeado, puede ser otro producto u otra unidad.` });
      }
    }
  }
  return avisos.sort((a, b) => ORDEN.indexOf(a.tipo) - ORDEN.indexOf(b.tipo));
}
