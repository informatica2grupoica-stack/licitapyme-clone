// AVANCE DE LO PAGADO POR LICITACIÓN (dueño, 30-dic-2026): «Pagos por hacer» agrupa los pagos por licitación y dice cuánto se ha pagado de todas sus
// órdenes. Lo que se debe y lo que falta de cada orden sale de `estadoPagoOc`, la misma regla de toda la app. Montos con IVA. Sin base de datos.
import { estadoPagoOc, TOLERANCIA_PAGO, type OcParaEstado } from './compras-pagos-oc-core';

export interface PagoHecho { id: number; fecha: string; monto: number; tipo: string; /** Con qué se respalda. */ respaldo: string | null; /** Solo si es un archivo que se abre: los del banco no lo son. */ url: string | null }
export interface OrdenConAvance {
  folio: string; proveedor: string | null;
  /** Lo que hay que pagar de la orden; null = Obuma no trae el total, o la orden no cuenta. */
  debido: number | null; pagado: number; falta: number;
  /** Mandado a pago y sin pagar: ya subido al banco, o todavía por revisar. */
  enBanco: number; porRevisar: number;
  /** false = tiene pagos, pero la orden está anulada, sin efecto o anotada como gasto extra: no suma al avance. */
  cuenta: boolean;
  pagos: PagoHecho[];
}
export interface AvancePagos {
  /** debido = pagado (sin lo de más) + enBanco + porRevisar + sinMandar. */
  debido: number; pagado: number; enBanco: number; porRevisar: number; sinMandar: number;
  /** De 0 a 100, hacia abajo: 100 solo si no falta nada. null = no hay total con qué comparar. */
  porciento: number | null;
  /** Pagado por sobre lo que se debía de cada orden. */
  deMas: number;
  /** Pagado en órdenes que no cuentan. */
  aparte: number;
  /** Órdenes sin total en Obuma: no están en el avance. */
  sinTotal: string[];
  pagadas: number; cantidad: number;
  ordenes: OrdenConAvance[];
}

type Oc = OcParaEstado & { folio: string; proveedorNombre?: string | null };
type Pago = { id: number; ocFolio: string; proveedorNombre: string | null; tipo: string; monto: number; fecha: string; archivoUrl: string; archivoNombre: string | null };
type Solicitud = { ocFolio: string; estado: string; monto: number; pagado: number };

export function avanceDePagos(ocs: Oc[], pagos: Pago[], solicitudes: Solicitud[], comoGasto: string[]): AvancePagos {
  const hechos = (folio: string): PagoHecho[] => pagos.filter(p => p.ocFolio === folio).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id)
    .map(p => ({ id: p.id, fecha: p.fecha, monto: p.monto, tipo: p.tipo, respaldo: p.archivoNombre, url: /^(https?:)?\//.test(p.archivoUrl) ? p.archivoUrl : null }));
  const abierto = (folio: string, estado: string) => solicitudes.filter(s => s.ocFolio === folio && s.estado === estado).reduce((n, s) => n + Math.max(0, s.monto - s.pagado), 0);
  const deLista = ocs.filter(o => !comoGasto.includes(o.folio));
  const ordenes: OrdenConAvance[] = deLista.map(o => {
    const suyos = hechos(o.folio), { debido, falta } = estadoPagoOc(suyos, o), tope = debido == null ? Infinity : falta;
    // Lo mandado nunca suma más que lo que falta: así las partes calzan con el total aunque la orden haya cambiado después.
    const enBanco = Math.min(tope, abierto(o.folio, 'SUBIDO')), porRevisar = Math.min(tope - enBanco, abierto(o.folio, 'POR_REVISAR'));
    return { folio: o.folio, proveedor: o.proveedorNombre ?? null, debido: debido == null ? null : Math.round(debido), pagado: suyos.reduce((n, p) => n + p.monto, 0), falta: Math.round(falta), enBanco: Math.round(enBanco), porRevisar: Math.round(porRevisar), cuenta: true, pagos: suyos };
  });
  // Un pago cuya orden ya no cuenta se muestra igual: nunca se esconde plata.
  for (const folio of new Set(pagos.map(p => p.ocFolio))) if (!deLista.some(o => o.folio === folio)) {
    const suyos = hechos(folio);
    ordenes.push({ folio, proveedor: pagos.find(p => p.ocFolio === folio)!.proveedorNombre, debido: null, pagado: suyos.reduce((n, p) => n + p.monto, 0), falta: 0, enBanco: 0, porRevisar: 0, cuenta: false, pagos: suyos });
  }
  const conTotal = ordenes.filter(o => o.debido != null), suma = (f: (o: OrdenConAvance) => number) => conTotal.reduce((n, o) => n + f(o), 0);
  const debido = suma(o => o.debido!), falta = suma(o => o.falta), enBanco = suma(o => o.enBanco), porRevisar = suma(o => o.porRevisar);
  return {
    debido, pagado: debido - falta, enBanco, porRevisar, sinMandar: falta - enBanco - porRevisar,
    porciento: debido > 0 ? Math.floor((debido - falta) / debido * 100) : null,
    deMas: suma(o => o.pagado - o.debido! > TOLERANCIA_PAGO ? o.pagado - o.debido! : 0),
    aparte: ordenes.filter(o => !o.cuenta).reduce((n, o) => n + o.pagado, 0),
    sinTotal: ordenes.filter(o => o.cuenta && o.debido == null).map(o => o.folio),
    pagadas: conTotal.filter(o => o.falta === 0).length, cantidad: ordenes.filter(o => o.cuenta).length,
    // Primero lo que falta pagar, de mayor a menor; después lo pagado.
    ordenes: ordenes.sort((a, b) => Number(b.cuenta) - Number(a.cuenta) || b.falta - a.falta || b.pagado - a.pagado),
  };
}
