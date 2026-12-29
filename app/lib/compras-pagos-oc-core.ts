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
  // Solo anticipos: pagada si ya suman el TOTAL de la OC (OC pagada en dos abonos, 727202-72-LP26). No basta lo facturado: puede venir otra factura.
  const entera = total ?? debido;
  if (pagos.every(p => p.tipo === 'ANTICIPO') && (entera == null || entera - pagado > TOLERANCIA_PAGO)) return { estado: 'ANTICIPO', pagado, debido, falta };
  return { estado: falta > TOLERANCIA_PAGO ? 'PARTE' : 'PAGADA', pagado, debido, falta: falta > TOLERANCIA_PAGO ? falta : 0 };
}

const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

/** Lo que no cuadra entre los pagos de una OC, su factura y su total (todo CON IVA). */
export function avisosDePago(
  pagos: { monto: number; fecha: string; tipo: string }[],
  oc: { total?: number | null; facturas?: { total?: number | null; anulada?: boolean; fecha?: string | null }[] },
): string[] {
  if (!pagos.length) return ['Esta OC no tiene ningún pago registrado.'];
  const vigentes = (oc.facturas ?? []).filter(f => !f.anulada);
  const { pagado, falta } = estadoPagoOc(pagos, oc);
  const avisos: string[] = [];
  if (!vigentes.length) avisos.push(`Hay ${plata(pagado)} pagados y todavía no hay factura.`);
  if (falta > TOLERANCIA_PAGO) avisos.push(`Falta pagar ${plata(falta)}.`);
  const total = oc.total ?? 0;
  if (total > 0 && pagado - total > TOLERANCIA_PAGO) avisos.push(`Se pagaron ${plata(pagado - total)} más que el total de la OC.`);
  const primeraFactura = vigentes.map(f => f.fecha?.slice(0, 10)).filter(Boolean).sort()[0];
  const primerPago = pagos.map(p => p.fecha).sort()[0];
  if (primeraFactura && primerPago < primeraFactura) avisos.push('El primer pago salió antes de la fecha de la factura.');
  return avisos;
}

/** OC que ningún proveedor de la pantalla muestra: las hechas directo en Obuma en compras que nunca pasaron por la aprobación, o de un proveedor que
 *  no está en la compra elegida. Se listan aparte para poder registrar su pago. Cada orden sale una sola vez. */
export function ocsSinTarjeta<T extends { folio: string }>(ocs: T[], foliosEnTarjeta: string[]): T[] {
  const vistos = new Set(foliosEnTarjeta.map(String));
  return ocs.filter(o => !vistos.has(String(o.folio)) && !!vistos.add(String(o.folio)));
}
