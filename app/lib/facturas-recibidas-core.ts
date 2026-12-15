// Texto del aviso «cayó una factura» (app/api/cron/facturas-recibidas). Sin imports: lo usan la ruta y las pruebas.

export interface FacturaRecibida {
  id: string; tipo: string; folio: string; proveedor: string; rut: string; fecha: string; total: number;
  /** false = Obuma la recibió pero nadie la ha ingresado como compra. */
  registrada: boolean;
  /** Folios de OC del mismo proveedor y monto. */
  ocs: string[];
}

/** Primer día del mes (aaaa-mm-dd) de una fecha aaaa-mm-dd o ISO. */
export function inicioDeMes(fecha: string): string { return `${fecha.slice(0, 7)}-01`; }

export type UnionOc = { estado: 'ASIGNADA' | 'OBUMA' | 'UNA' | 'VARIAS' | 'NINGUNA' | 'NOTA_CREDITO'; ocs: string[] };

/** Une una factura con las OC del mismo proveedor y monto (±$100). Manda lo que una persona asignó a mano; luego el enlace que Obuma ya hizo; al final la búsqueda por proveedor y monto.
 *  Una nota de crédito no se une: afecta a una factura. */
export function unirConOc(tipo: string, ocs: string[], asignada?: string | null, enlazadaEnObuma?: string | null): UnionOc {
  if (asignada) return { estado: 'ASIGNADA', ocs: [asignada] };
  if (enlazadaEnObuma) return { estado: 'OBUMA', ocs: [enlazadaEnObuma] };
  if (tipo === '61') return { estado: 'NOTA_CREDITO', ocs: [] };
  if (ocs.length === 0) return { estado: 'NINGUNA', ocs: [] };
  return { estado: ocs.length === 1 ? 'UNA' : 'VARIAS', ocs };
}

/** La OC de Obuma lleva la licitación en su texto de referencia («611669-17-LE26 PR-195», «PR-195 ID611669-17-LE26 LUMINANCIMETROS»). */
export function leerReferenciaOc(referencia: string | null | undefined): { licitacion: string | null; proyecto: string | null } {
  const t = String(referencia ?? '').toUpperCase();
  return {
    licitacion: t.match(/(?<!\d)\d{3,8}-\d{1,3}-[A-Z]{1,3}\d{2,3}(?!\d)/)?.[0] ?? null,
    proyecto: t.match(/\bPR-\d+\b/)?.[0] ?? null,
  };
}

/** Las más nuevas primero (por fecha y luego por hora de recepción) y solo las del mes que parte en `desde`. */
export function delMes<T extends { fecha: string; recepcion?: string | null }>(filas: T[], desde: string): T[] {
  return filas.filter(f => f.fecha.slice(0, 10) >= desde)
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || String(b.recepcion ?? '').localeCompare(String(a.recepcion ?? '')));
}

const TIPOS: Record<string, string> = { '33': 'Factura', '34': 'Factura exenta', '56': 'Nota de débito', '61': 'Nota de crédito', '52': 'Guía de despacho' };
/** Los documentos que avisan: facturas y sus notas (una guía no se paga). */
export const TIPOS_QUE_AVISAN = ['33', '34', '56', '61'];

export function textoFacturas(facturas: FacturaRecibida[]): { asunto: string; texto: string } {
  const bloques = facturas.map(f => {
    const [a, m, d] = f.fecha.slice(0, 10).split('-');
    return [
      `${TIPOS[f.tipo] ?? `Documento ${f.tipo}`} ${f.folio} · ${f.proveedor} (${f.rut})`,
      `$${Math.round(f.total).toLocaleString('es-CL')} con IVA · emitida el ${d}-${m}-${a}`,
      f.tipo === '61' ? 'Es nota de crédito: revisa a qué factura afecta.'
        : f.ocs.length ? `Calza por proveedor y monto con la OC ${f.ocs.join(' o ')}.` : 'No encontré una OC del mismo proveedor y monto.',
      f.registrada ? null : 'Todavía no está ingresada como compra en Obuma.',
    ].filter(Boolean).join('\n');
  });
  const asunto = facturas.length === 1
    ? `Llegó ${facturas[0].tipo === '61' ? 'una nota de crédito' : 'una factura'} de ${facturas[0].proveedor}`
    : `Llegaron ${facturas.length} facturas`;
  return { asunto, texto: `${bloques.join('\n\n')}\n\nPara rechazar una factura hay 8 días desde que llega al SII.` };
}
