// app/lib/compras-gasto-proyecto-core.ts
// QUÉ SUMA OBUMA COMO GASTO DE UN PROYECTO (su resumen «Facturas + Gastos»), a partir de compras.list.
// Regla medida el 1-dic-2026 contra la ficha y la web de Obuma (159 de 177 proyectos al peso, todos los no
// cerrados; docs/plan-obuma-a-la-par.md). Obuma suma además insumos y horas, que esa lista no trae.
// Sin imports: la usan el servidor y las pruebas.

/** Gasto sin documento (0), boletas (35, 39) y boleta exenta (38): Obuma los cuenta por el TOTAL. */
const TIPOS_POR_TOTAL = new Set(['0', '35', '38', '39']);
const TIPO_GUIA = '52';

export type MotivoNoSuma = 'SIN_CUENTA' | 'GUIA';

interface CompraCruda {
  compra_tipo_dcto?: unknown; compra_neto?: unknown; compra_total_exento?: unknown; compra_total?: unknown; compra_concepto_gasto?: unknown;
}

const n = (v: unknown) => Number(v) || 0;

/** null = Obuma lo suma. Las ANULADAS sí suman: su nota de crédito (que resta) las compensa. */
export function motivoNoSuma(c: CompraCruda): MotivoNoSuma | null {
  if (String(c.compra_tipo_dcto) === TIPO_GUIA) return 'GUIA';
  // Sin cuenta contable Obuma no lo lleva al proyecto (ahí caen también las declaraciones de importación). Si el campo no viniera, no se excluye.
  if (String(c.compra_concepto_gasto) === '0') return 'SIN_CUENTA';
  return null;
}

/** La nota de crédito (61) resta. */
export const signoCompra = (c: CompraCruda): 1 | -1 => (String(c.compra_tipo_dcto) === '61' ? -1 : 1);

/** Lo que este documento aporta al gasto del proyecto, sin signo. */
export function gastoDeCompra(c: CompraCruda): number {
  return TIPOS_POR_TOTAL.has(String(c.compra_tipo_dcto)) ? n(c.compra_total) : n(c.compra_neto) + n(c.compra_total_exento);
}

interface CompraConImpuestos extends CompraCruda { compra_iva?: unknown; compra_impuestos_adicionales?: unknown; compra_impuestos_adicionales_concredito?: unknown }

/** Impuesto adicional (p. ej. el específico de los combustibles) que el proyecto NO suma. Obuma usa dos campos y no siempre igual
 *  (el «con crédito» viene dentro del otro, solo o aparte), así que solo vale el monto con el que calza el total de la factura.
 *  null = no se puede comprobar. En los tipos que van por el total ya está sumado: 0. */
export function impuestoDeCompra(c: CompraConImpuestos): { impuesto: number | null; conCredito: number } {
  if (TIPOS_POR_TOTAL.has(String(c.compra_tipo_dcto))) return { impuesto: 0, conCredito: 0 };
  if (c.compra_impuestos_adicionales === undefined && c.compra_impuestos_adicionales_concredito === undefined) return { impuesto: null, conCredito: 0 };
  const adicional = n(c.compra_impuestos_adicionales), credito = n(c.compra_impuestos_adicionales_concredito);
  if (!adicional && !credito) return { impuesto: 0, conCredito: 0 };
  const resto = n(c.compra_total) - n(c.compra_neto) - n(c.compra_total_exento) - n(c.compra_iva);
  const calza = [adicional, credito, adicional + credito].find(x => x > 0 && Math.abs(resto - x) <= 3);
  return calza == null ? { impuesto: null, conCredito: 0 } : { impuesto: calza, conCredito: Math.min(credito, calza) };
}

interface DocConAnulacion { tipo: string; total: number; proveedorNombre: string | null; anulada?: boolean }

/** Facturas compensadas por una nota de crédito del MISMO proveedor y monto (una a una), estén o no marcadas «anuladas» en Obuma: la nota de
 *  crédito es un documento aparte y la factura puede seguir sin marca (OC 3850 de 2392-33-LP26: factura 10861 y NC 1383 por $65.259.600, el
 *  proyecto las suma en cero). `total` viene con signo. Devuelve los documentos de las parejas (factura y nota). */
export function parejasCompensadas<T extends { tipo: string; total: number; proveedorNombre: string | null; anulada?: boolean }>(documentos: T[], enlazada?: (d: T) => boolean): Set<T> {
  const salida = new Set<T>();
  const igual = (a: string | null, b: string | null) => !!a && !!b && a === b;
  // Con varias facturas del mismo monto (una anulada y su reemplazo) la nota compensa primero la que Obuma marcó anulada, luego la que NINGUNA orden tiene
  // enlazada: nunca la factura vigente (PTM del 1089: la nota 9068 es de la 81227 anulada y no de la 81251, que es la de la OC 4064).
  const prioridad = (d: T) => (d.anulada ? 0 : enlazada?.(d) ? 2 : 1);
  const facturas = documentos.filter(d => d.tipo !== '61' && d.total > 0 && d.proveedorNombre).sort((x, y) => prioridad(x) - prioridad(y));
  for (const f of facturas) {
    if (salida.has(f)) continue;
    const nc = documentos.find(d => d.tipo === '61' && !salida.has(d) && igual(d.proveedorNombre, f.proveedorNombre) && Math.abs(d.total + f.total) <= 2);
    if (nc) { salida.add(f); salida.add(nc); }
  }
  return salida;
}

/** Facturas anuladas con SU nota de crédito en la misma lista (mismo proveedor y monto, una a una): juntas suman cero.
 *  `total` viene con signo (la nota de crédito en negativo). Devuelve los documentos de las parejas. */
export function parejasAnuladas<T extends DocConAnulacion>(documentos: T[]): Set<T> {
  const salida = new Set<T>();
  for (const f of documentos) {
    if (!f.anulada || f.tipo === '61') continue;
    const nc = documentos.find(d => d.tipo === '61' && !salida.has(d) && d.proveedorNombre === f.proveedorNombre && Math.abs(d.total + f.total) <= 2);
    if (nc) { salida.add(f); salida.add(nc); }
  }
  return salida;
}
