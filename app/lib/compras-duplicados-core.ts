// app/lib/compras-duplicados-core.ts
// ALERTAS CONTRA DUPLICADOS en Compras. Hoy nada impedía registrar dos veces el mismo pago (OC 4058 del 387-55-LE26: dos pagos totales de $50.151) ni el
// mismo gasto extra (suma doble al costo). No bloquean de plano: piden una nota o una confirmación a propósito. Sin imports: servidor y pruebas.

/** Mínimo de letras de la nota que justifica un pago repetido o excedido (comisión, diferencia de cambio, anticipo…). */
export const NOTA_MINIMA = 10;

const limpio = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** N° de documento que menciona un texto («Factura N° 762125», «folio 4955237», «boleta 12345»). */
export function numerosDeDocumento(texto: string): string[] {
  return [...new Set([...texto.matchAll(/(?:factura|boleta|folio|documento|dte|nota de credito|n[°º]|nro\.?|numero)\s*[:#]?\s*(\d{3,})/gi)].map(m => m[1]))];
}

export interface GastoExistente { id: number; descripcion: string; monto: number; moneda: string }

/** ¿Ya hay un gasto igual? Mismo monto (en pesos) y la misma descripción o el mismo N° de documento. */
export function gastoRepetido(existentes: GastoExistente[], nuevo: { descripcion: string; monto: number }): GastoExistente | null {
  const monto = Math.round(nuevo.monto);
  const desc = limpio(nuevo.descripcion);
  const docs = numerosDeDocumento(nuevo.descripcion);
  return existentes.find(g => (g.moneda || 'CLP').toUpperCase() === 'CLP' && Math.round(g.monto) === monto
    && (limpio(g.descripcion) === desc || numerosDeDocumento(g.descripcion).some(n => docs.includes(n)))) ?? null;
}

export interface PagoSospechoso { motivo: 'IGUAL' | 'EXCEDE'; texto: string }

/** Un pago nuevo sospechoso: igual a otro ya registrado (mismo monto y fecha) o que dejaría lo pagado sobre lo debido. */
export function pagoSospechoso(
  previos: { monto: number; fecha: string }[], pagadoAntes: number, debido: number | null,
  nuevo: { monto: number; fecha: string }, tolerancia: number,
): PagoSospechoso | null {
  const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
  if (previos.some(p => Math.round(p.monto) === Math.round(nuevo.monto) && p.fecha === nuevo.fecha))
    return { motivo: 'IGUAL', texto: `Ya hay un pago de ${clp(nuevo.monto)} registrado el ${nuevo.fecha.split('-').reverse().join('-')} en esta OC.` };
  if (debido != null && pagadoAntes + nuevo.monto > debido + tolerancia)
    return { motivo: 'EXCEDE', texto: `Con este pago se llevaría ${clp(pagadoAntes + nuevo.monto)} pagados y la OC debe ${clp(debido)} (ya había ${clp(pagadoAntes)}).` };
  return null;
}
