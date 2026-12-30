// LOS CUATRO CUADROS DE UNA LICITACIÓN EN «PAGOS POR HACER» (dueño, 30-dic-2026): por subir → en proceso de pago → pagado, y lo que no se ha mandado a pago.
// Una orden sale en cada cuadro donde tiene plata: así lo que suma la lista es el monto del cuadro. Sin base de datos.
import type { AvancePagos, OrdenConAvance } from './avance-pagos-core';

export type Cuadro = 'subir' | 'proceso' | 'pagado' | 'sin';
export const esCuadro = (v: string | null): v is Cuadro => v === 'subir' || v === 'proceso' || v === 'pagado' || v === 'sin';
export const sinMandarDe = (o: OrdenConAvance) => o.falta - o.enBanco - o.porRevisar;

export interface Cuadros<P> {
  /** Lo mandado a pago y sin pagar, un renglón por pago. */
  subir: P[]; proceso: P[];
  /** Órdenes con plata mandada en un pago que esta persona no ve (lo mandó otra): se muestran igual, sin abrir el pago. */
  subirAjenas: OrdenConAvance[]; procesoAjenas: OrdenConAvance[];
  completas: OrdenConAvance[]; enParte: OrdenConAvance[];
  /** Falta mandarlas a pago, enteras o en parte; también las que no traen total en Obuma. */
  sin: OrdenConAvance[];
}

export function cuadrosDePago<P extends { ocFolio: string; estado: string }>(a: AvancePagos, pagos: P[]): Cuadros<P> {
  const de = (estado: string) => pagos.filter(p => p.estado === estado), subir = de('POR_REVISAR'), proceso = de('SUBIDO');
  const ajenas = (parte: 'porRevisar' | 'enBanco', vistos: P[]) => a.ordenes.filter(o => o[parte] > 0 && !vistos.some(p => p.ocFolio === o.folio));
  const enParte = (o: OrdenConAvance) => o.cuenta && (o.debido == null || o.falta > 0);
  return {
    subir, proceso, subirAjenas: ajenas('porRevisar', subir), procesoAjenas: ajenas('enBanco', proceso),
    completas: a.ordenes.filter(o => o.pagado > 0 && !enParte(o)), enParte: a.ordenes.filter(o => o.pagado > 0 && enParte(o)),
    sin: a.ordenes.filter(o => o.cuenta && (o.debido == null ? !o.enBanco && !o.porRevisar : sinMandarDe(o) > 0)),
  };
}

/** Cuántos renglones tiene cada cuadro. */
export const cuantosEn = (c: Cuadros<unknown>): Record<Cuadro, number> => ({
  subir: c.subir.length + c.subirAjenas.length, proceso: c.proceso.length + c.procesoAjenas.length, pagado: c.completas.length + c.enParte.length, sin: c.sin.length,
});
/** El cuadro con que se abre una licitación: el primero que tiene algo por hacer. */
export const cuadroInicial = (n: Record<Cuadro, number>): Cuadro => (['subir', 'proceso', 'sin'] as const).find(k => n[k] > 0) ?? 'pagado';
