// app/lib/compras-oc-sin-efecto-core.ts
// «OC SIN EFECTO»: una orden cuyas facturas quedaron TODAS compensadas por notas de crédito y que no tiene factura nueva (cambio de proveedor o
// compra cancelada) no es un gasto: Obuma la suma en cero en el proyecto. Antes Licitank seguía contándola (2392-33-LP26: OC 3850 de Fullen por
// $54.840.000 con su factura 10861 anulada por la NC 1383 → costo real $85,5 M y margen 2,8 % cuando el costo de Obuma era $31 M).
// Si el proveedor vuelve a facturar y la factura nueva queda enlazada a la orden (o hay documentos del mismo emisor que suman la orden), deja de
// ser «sin efecto» sola. Sin imports de base de datos: la usan el servidor y las pruebas.
import { parejasCompensadas } from './compras-gasto-proyecto-core';
import { pagoConDocumentos, type DocObuma } from './compras-desglose-costo-core';

export interface OcEntrada {
  id: string; folio: string; proveedor: string | null; neto: number;
  /** Total con IVA de la OC: el cuadre con IVA la descuenta de lo que Obuma cuenta. */
  total?: number;
  facturas: { folio: string; total: number | null; anulada?: boolean }[];
}
export interface OcSinEfecto { id: string; folio: string; proveedor: string | null; neto: number; total: number; facturas: string[]; notas: string[] }

/** Clave de una factura para saber si está compensada: folio y monto (el folio solo puede repetirse entre proveedores distintos). */
export const claveFactura = (folio: string, total: number | null | undefined) => `${String(folio).trim()}#${Math.round(Math.abs(total ?? 0))}`;

export function evaluarOcsSinEfecto(ocs: OcEntrada[], documentos: DocObuma[]): { sinEfecto: OcSinEfecto[]; compensadas: Set<string> } {
  const enlazadas = new Set(ocs.flatMap(o => o.facturas.map(f => String(f.folio).trim())));
  const pares = parejasCompensadas(documentos, d => enlazadas.has(String(d.folio).trim()));
  const compensadas = new Set([...pares].filter(d => d.tipo !== '61').map(d => claveFactura(d.folio, d.total)));
  const notaDe = (d: DocObuma) => [...pares].find(n => n.tipo === '61' && n.proveedorNombre === d.proveedorNombre && Math.abs(n.total + d.total) <= 2);
  const sinEfecto: OcSinEfecto[] = [];
  for (const o of ocs) {
    if (!o.facturas.length || !(o.neto > 0)) continue;
    // Todas sus facturas, compensadas por una nota de crédito o ya marcadas anuladas en Obuma.
    if (!o.facturas.every(f => f.anulada || compensadas.has(claveFactura(f.folio, f.total)))) continue;
    // ¿Hay documentos libres del mismo emisor que suman la orden? Entonces es una refacturación aún sin enlazar: la orden sigue contando.
    const libres = documentos.filter(d => !pares.has(d) && !d.anulada && !enlazadas.has(String(d.folio).trim()));
    if (pagoConDocumentos(o.neto, libres)) continue;
    const notas = o.facturas.map(f => documentos.find(d => d.tipo !== '61' && String(d.folio).trim() === String(f.folio).trim() && Math.round(Math.abs(d.total)) === Math.round(Math.abs(f.total ?? 0)))).filter((d): d is DocObuma => !!d).map(d => notaDe(d)?.folio).filter((x): x is string => !!x);
    sinEfecto.push({ id: o.id, folio: o.folio, proveedor: o.proveedor, neto: o.neto, total: o.total ?? Math.round(o.neto * 1.19), facturas: o.facturas.map(f => String(f.folio)), notas });
  }
  return { sinEfecto, compensadas };
}
