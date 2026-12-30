// Buscador de «Pagos por hacer»: cada palabra tiene que aparecer en algún dato del pago. Sin tildes ni mayúsculas; los números, con o sin puntos.
import type { PagoPorHacer } from './compras-pagos-por-hacer';

type Buscable = Pick<PagoPorHacer, 'proveedorNombre' | 'proveedorRut' | 'ocFolio' | 'codigo' | 'licitacion' | 'razon' | 'creadoPorNombre' | 'monto' | 'pagado'> & { oc: { facturas: string[] } | null };
const llano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const junto = (s: string) => s.replace(/[.$-]/g, '');

export function coincidePago(p: Buscable, texto: string): boolean {
  const datos = llano([p.proveedorNombre, p.proveedorRut, `oc ${p.ocFolio}`, p.codigo, p.licitacion, p.razon, p.creadoPorNombre, ...(p.oc?.facturas ?? []).map(f => `factura ${f}`), Math.round(p.monto), Math.round(p.monto - p.pagado)].filter(x => x != null).join(' ')), juntos = junto(datos);
  return llano(texto).split(/\s+/).filter(Boolean).every(t => datos.includes(t) || (!!junto(t) && /\d/.test(t) && juntos.includes(junto(t))));
}
