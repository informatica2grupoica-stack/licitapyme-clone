// app/lib/revision-pago-core.ts
// LO QUE HAY QUE REVISAR ANTES DE SUBIR UN PAGO (dueño, 30-dic-2026): señales de la factura y del proveedor que no prueban nada por sí solas.
// Nunca frenan: dejan el pago en amarillo hasta que alguien aprieta «Ya lo revisé». Lo que sí frena está en pauta-pago-core.ts. Sin base de datos.

/** Una factura recibida de ese proveedor. `oc` = la orden a la que ya está unida; null = ninguna. */
export interface FacturaVista { id: string; tipo: string; folio: number; fecha: string; total: number; oc: string | null; anulada: boolean }
/** `id` lleva el dato que la gatilló: si aparece otra, se pide revisar de nuevo. */
export interface AvisoRevision { id: string; corto: string; texto: string }
export interface RevisionHecha { porNombre: string | null; at: string; avisos: string[] }
export interface RevisionPago {
  avisos: AvisoRevision[];
  /** Los que nadie ha revisado todavía. */
  pendientes: AvisoRevision[];
  hecha: RevisionHecha | null;
  /** Lo que dice su última factura, para compararlo con lo que se compró. */
  giro: string | null;
  /** Último día para reclamar la factura (8 días corridos); null = ya pasó o no hay factura. */
  reclamarHasta: string | null;
}

const DIAS_REPETIDA = 30, FOLIO_BAJO = 50, SALTO_MINIMO = 200, DIAS_RECLAMO = 8, TOLERANCIA = 100;
const dias = (desde: string, hasta: string) => Math.round((Date.parse(hasta) - Date.parse(desde)) / 86_400_000);
const dia = (f: string) => f.slice(0, 10).split('-').reverse().join('-');
const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
/** Iguales o casi: hasta $100 o 1 % de diferencia. */
export const casiIgual = (a: number, b: number) => Math.abs(a - b) <= Math.max(TOLERANCIA, Math.max(a, b) * 0.01);
/** El número de la calle: los proveedores escriben la misma dirección de varias formas. */
const numero = (d: string) => Number(/\d+/.exec(d)?.[0] ?? NaN);
export const cambioDireccion = (antes: string | null | undefined, ahora: string | null | undefined) =>
  !!antes && !!ahora && Number.isFinite(numero(antes)) && Number.isFinite(numero(ahora)) && numero(antes) !== numero(ahora);

export function avisosDeRevision(d: {
  folioOc: string; monto: number; /** Total de la orden completa; null = no se sabe. */ totalOc: number | null; extranjero: boolean;
  /** Las facturas vigentes de esta orden. */
  deOc: { id: string; folio: string; total: number | null }[];
  /** Todas las facturas recibidas de ese proveedor. */
  recibidas: FacturaVista[];
  /** Otros pagos a ese proveedor, por otra orden: hechos o en camino. */
  otrosPagos: { ocFolio: string; monto: number; fecha: string }[];
  desde: string; direccion: { antes: string | null | undefined; ahora: string | null | undefined };
}): AvisoRevision[] {
  const out: AvisoRevision[] = [], pon = (id: string, corto: string, texto: string) => { if (!out.some(a => a.id === id)) out.push({ id, corto, texto }); };
  if (!d.deOc.length && !d.extranjero) pon('sin-factura', 'sin factura', 'Todavía no hay factura. Revisa que se haya acordado pagar por adelantado.');
  const sumaOc = d.deOc.reduce((s, f) => s + (f.total ?? 0), 0), calzaOc = d.totalOc != null && sumaOc - d.totalOc <= TOLERANCIA;
  if (d.deOc.length && d.totalOc != null && !calzaOc) pon(`mayor:${Math.round(sumaOc)}`, 'factura mayor que la orden', `Lo facturado suma ${plata(sumaOc)} y la orden es de ${plata(d.totalOc)}. Revisa qué se cobró de más, o si la factura cubre otra orden.`);

  const mias = new Set(d.deOc.map(f => f.id));
  for (const f of d.recibidas.filter(x => mias.has(x.id))) {
    const delTipo = d.recibidas.filter(x => x.tipo === f.tipo && x.id !== f.id);
    // La que ya es de otra orden no es repetida; dos iguales de esta misma orden tampoco, si juntas no pasan de su total.
    const repetidas = delTipo.filter(x => !x.anulada && x.folio !== f.folio && Math.abs(dias(x.fecha, f.fecha)) <= DIAS_REPETIDA && casiIgual(x.total, f.total)
      && (mias.has(x.id) || x.oc === d.folioOc ? !calzaOc : !x.oc));
    if (repetidas.length) pon(`repetida:${[f, ...repetidas].map(x => x.folio).sort((a, b) => a - b).join('-')}`, 'posible factura repetida',
      `Hay otra factura por casi el mismo monto: ${repetidas.slice(0, 3).map(x => `N° ${x.folio} del ${dia(x.fecha)} por ${plata(x.total)}`).join(', ')}. Revisa que no sea la misma compra que la N° ${f.folio}.`);
    if (f.folio < FOLIO_BAJO) pon(`folio:${f.folio}`, 'folio bajo', `La factura es la N° ${f.folio}: el proveedor ha emitido muy pocas.`);
    const antes = delTipo.filter(x => x.fecha < f.fecha).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.folio - b.folio);
    const mayor = antes.findLast(x => x.folio > f.folio && dias(x.fecha, f.fecha) > 3), ultima = antes.at(-1), primera = antes[0];
    if (mayor) pon(`folio:${f.folio}`, 'folio fuera de orden', `La factura N° ${f.folio} es más nueva que la N° ${mayor.folio} del ${dia(mayor.fecha)}, pero su número es menor.`);
    else if (ultima && ultima.folio > primera.folio && dias(primera.fecha, ultima.fecha) >= 30) {
      const esperado = (ultima.folio - primera.folio) / dias(primera.fecha, ultima.fecha) * dias(ultima.fecha, f.fecha), salto = f.folio - ultima.folio;
      if (salto > SALTO_MINIMO && salto > esperado * 10) pon(`folio:${f.folio}`, 'salto de folio', `Su factura anterior era la N° ${ultima.folio} del ${dia(ultima.fecha)} y esta es la N° ${f.folio}: un salto mucho mayor que el de siempre.`);
    }
  }
  const iguales = d.otrosPagos.filter(p => p.ocFolio !== d.folioOc && casiIgual(p.monto, d.monto) && Math.abs(dias(p.fecha, d.desde)) <= DIAS_REPETIDA);
  if (iguales.length) pon(`pago:${[...new Set(iguales.map(p => p.ocFolio))].sort().join('-')}`, 'otro pago igual',
    `A este proveedor también ${iguales.length === 1 ? 'hay un pago' : 'hay pagos'} por casi el mismo monto: ${iguales.slice(0, 3).map(p => `OC ${p.ocFolio} del ${dia(p.fecha)} por ${plata(p.monto)}`).join(', ')}. Revisa que no sea la misma compra.`);
  if (cambioDireccion(d.direccion.antes, d.direccion.ahora)) pon(`direccion:${numero(d.direccion.ahora!)}`, 'cambió de dirección', `En sus facturas cambió la dirección. Antes: ${d.direccion.antes}. Ahora: ${d.direccion.ahora}.`);
  return out;
}

export const pendientesDe = (avisos: AvisoRevision[], hecha: RevisionHecha | null) => avisos.filter(a => !hecha?.avisos.includes(a.id));

/** Se cuenta desde la recepción en el SII; sin ese dato, desde la emisión, que da un plazo más corto y nunca más largo. */
export function reclamarHasta(facturas: { fecha: string | null; recibidaSii: string | null }[], hoy: string): string | null {
  const limites = facturas.map(f => f.recibidaSii ?? f.fecha).filter((x): x is string => !!x).map(f => new Date(Date.parse(f.slice(0, 10)) + DIAS_RECLAMO * 86_400_000).toISOString().slice(0, 10));
  return limites.filter(l => l >= hoy).sort()[0] ?? null;
}
