// REPARTIR UNA TRANSFERENCIA ENTRE VARIAS ÓRDENES (docs/memoria/bancos.md, 2026-12-28): un solo pago del banco cubre dos o más OC.
// Reglas sin base de datos: las usan el servidor, la pantalla y las pruebas. Todo CON IVA, en pesos enteros.
import { TOLERANCIA_PAGO } from './compras-pagos-oc-core';

export interface OcParaRepartir { negocioId: number; licitacion: string; folio: string; proveedorNombre: string | null; total: number | null; pagado: number; /** Lo que falta pagar. */ falta: number }
export interface ParteReparto { negocioId: number; ocFolio: string; monto: number }

const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
export const claveOc = (o: { negocioId: number; folio: string }) => `${o.negocioId}|${o.folio}`;

/** Por qué no se puede guardar el reparto, en palabras; null = está bien. */
export function errorDeReparto(cargo: number, partes: ParteReparto[], ocs: OcParaRepartir[]): string | null {
  if (partes.length < 2) return 'Elige al menos dos órdenes.';
  if (new Set(partes.map(p => `${p.negocioId}|${p.ocFolio}`)).size !== partes.length) return 'La misma orden está dos veces.';
  for (const p of partes) {
    const oc = ocs.find(o => o.negocioId === p.negocioId && o.folio === p.ocFolio);
    if (!oc) return `La OC ${p.ocFolio} ya no está pendiente de pago o no es del mismo proveedor.`;
    if (!Number.isInteger(p.monto) || p.monto <= 0) return `Escribe el monto de la OC ${p.ocFolio}.`;
    if (p.monto > oc.falta + TOLERANCIA_PAGO) return `A la OC ${p.ocFolio} solo le faltan ${plata(oc.falta)}.`;
  }
  const suma = partes.reduce((s, p) => s + p.monto, 0);
  if (suma < cargo) return `Faltan ${plata(cargo - suma)} por repartir.`;
  if (suma > cargo) return `Te pasaste por ${plata(suma - cargo)}.`;
  return null;
}

export function tipoDeParte(oc: Pick<OcParaRepartir, 'pagado' | 'falta'>, monto: number): 'ANTICIPO' | 'PAGO_TOTAL' | 'SALDO' {
  return oc.falta - monto > TOLERANCIA_PAGO ? 'ANTICIPO' : oc.pagado > 0 ? 'SALDO' : 'PAGO_TOTAL';
}

/** De 2 a 4 órdenes cuyo saldo suma la transferencia. Solo si hay UNA combinación: con dos posibles no se adivina. */
export function sugerirReparto(cargo: number, ocs: OcParaRepartir[]): ParteReparto[] | null {
  const halladas: OcParaRepartir[][] = [];
  const buscar = (desde: number, elegidas: OcParaRepartir[], suma: number) => {
    if (halladas.length > 1) return;
    if (elegidas.length >= 2 && Math.abs(suma - cargo) <= TOLERANCIA_PAGO) halladas.push(elegidas);
    if (elegidas.length === 4 || suma > cargo + TOLERANCIA_PAGO) return;
    for (let i = desde; i < ocs.length; i++) buscar(i + 1, [...elegidas, ocs[i]], suma + ocs[i].falta);
  };
  buscar(0, [], 0);
  if (halladas.length !== 1) return null;
  const partes = halladas[0].map(o => ({ negocioId: o.negocioId, ocFolio: o.folio, monto: Math.round(o.falta) }));
  const mayor = partes.reduce((a, b) => (b.monto > a.monto ? b : a));
  mayor.monto += cargo - partes.reduce((s, p) => s + p.monto, 0);   // el redondeo va a la más grande: la suma tiene que dar exacta
  return partes;
}
