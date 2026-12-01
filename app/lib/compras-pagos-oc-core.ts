// app/lib/compras-pagos-oc-core.ts
// ¿UNA OC ESTÁ PAGADA? Bastaba un «pago total» o «saldo», por cualquier monto: la OC 4069 de 3789-30-LE26 salía pagada con
// $595.000 de $809.000. Ahora además la plata tiene que alcanzar. Sin imports: la usan el servidor, la pantalla y las pruebas.

/** Diferencia que se perdona (redondeos entre la OC, la factura y la transferencia). */
export const TOLERANCIA_PAGO = 100;

export type EstadoPagoOc = 'SIN_PAGO' | 'ANTICIPO' | 'PARTE' | 'PAGADA';

export interface PagoParaEstado { tipo: string; monto: number }
export interface OcParaEstado { total?: number | null; facturas?: { total?: number | null; anulada?: boolean }[] }

export function estadoPagoOc(pagos: PagoParaEstado[], oc: OcParaEstado | null | undefined): { estado: EstadoPagoOc; pagado: number; debido: number | null; falta: number } {
  const pagado = pagos.reduce((s, p) => s + p.monto, 0);
  // Lo que hay que pagar: el total de la OC; si las facturas vigentes suman menos, lo facturado.
  const facturado = (oc?.facturas ?? []).filter(f => !f.anulada).reduce((s, f) => s + (f.total ?? 0), 0);
  const total = oc?.total != null && oc.total > 0 ? Math.round(oc.total) : null;
  const debido = total == null ? (facturado > 0 ? facturado : null) : facturado > 0 ? Math.min(total, facturado) : total;
  const falta = debido == null ? 0 : Math.max(0, debido - pagado);
  if (!pagos.length) return { estado: 'SIN_PAGO', pagado, debido, falta };
  if (pagos.every(p => p.tipo === 'ANTICIPO')) return { estado: 'ANTICIPO', pagado, debido, falta };
  return { estado: falta > TOLERANCIA_PAGO ? 'PARTE' : 'PAGADA', pagado, debido, falta: falta > TOLERANCIA_PAGO ? falta : 0 };
}
