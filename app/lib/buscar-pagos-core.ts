// Buscador de «Pagos por hacer»: cada palabra tiene que aparecer en algún dato del pago. Sin tildes ni mayúsculas; los números, con o sin puntos.
import type { PagoPorHacer } from './compras-pagos-por-hacer';
import type { OrdenConAvance } from './avance-pagos-core';

type Buscable = Pick<PagoPorHacer, 'proveedorNombre' | 'proveedorRut' | 'ocFolio' | 'codigo' | 'licitacion' | 'razon' | 'creadoPorNombre' | 'monto' | 'pagado'> & { oc: { facturas: string[] } | null };
const llano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const junto = (s: string) => s.replace(/[.$-]/g, '');

function coincide(partes: (string | number | null | undefined)[], texto: string): boolean {
  const datos = llano(partes.filter(x => x != null).join(' ')), juntos = junto(datos);
  return llano(texto).split(/\s+/).filter(Boolean).every(t => datos.includes(t) || (!!junto(t) && /\d/.test(t) && juntos.includes(junto(t))));
}
export const coincidePago = (p: Buscable, texto: string): boolean =>
  coincide([p.proveedorNombre, p.proveedorRut, `oc ${p.ocFolio}`, p.codigo, p.licitacion, p.razon, p.creadoPorNombre, ...(p.oc?.facturas ?? []).map(f => `factura ${f}`), Math.round(p.monto), Math.round(p.monto - p.pagado)], texto);
/** Una orden de la licitación, tenga o no un pago mandado. */
export const coincideOrden = (o: OrdenConAvance, l: { codigo: string; licitacion: string | null }, texto: string): boolean =>
  coincide([o.proveedor, `oc ${o.folio}`, l.codigo, l.licitacion, o.debido, Math.round(o.pagado), Math.round(o.falta), ...o.pagos.map(x => Math.round(x.monto))], texto);
