// app/lib/compras-nota-fuentes.ts
// De dónde salen los productos para armar una nota de venta en un negocio de empresa con Obuma: las notas ya hechas, las compras del proyecto
// y el catálogo; y cuánto de la orden de compra de Mercado Público falta anotar. TODO es lectura. Quien llama ya comprobó acceso y negocioEsDeClaro.
import pool from '@/app/lib/db';
import { clienteDeNegocio } from '@/app/lib/tenant';
import { buscarCentroCostoPorLicitacion, catalogoVentaObuma, listarNotasVentaObuma, notaVentaObumaPorId } from '@/app/lib/obuma';
import { combinarProductos, type ProductoSugerido } from '@/app/lib/compras-nota-venta-core';

export interface SaldoOc { totalOc: number; enNotas: number; falta: number; ordenes: string[] }
export interface FuentesNota { productos: ProductoSugerido[]; saldo: SaldoOc | null; avisos: string[] }

async function contexto(negocioId: number) {
  const [rows] = await pool.query('SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1', [negocioId]) as any;
  const codigo: string | null = (rows as any[])[0]?.licitacion_codigo || null;
  const cc = codigo ? await buscarCentroCostoPorLicitacion(codigo) : null;
  return { codigo, centroCostoId: cc?.id ?? null };
}

/** Notas de venta vigentes (no anuladas) del proyecto en Obuma, de la más nueva a la más antigua. */
export async function notasVigentesDeObuma(negocioId: number) {
  const { centroCostoId } = await contexto(negocioId);
  if (!centroCostoId) return [];
  return (await listarNotasVentaObuma()).filter(n => n.centroCostoId === centroCostoId && !n.anulada)
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || Number(b.folio) - Number(a.folio));
}

/**
 * Regla del dueño: las notas de venta de una licitación (una o varias entregas) deben sumar JUSTO lo ganado.
 * Lo ganado = órdenes de compra NUESTRAS de la licitación, sin las canceladas (estado 9 en Mercado Público). null = no hay OC con la que comparar.
 */
export async function saldoDeNota(negocioId: number): Promise<SaldoOc | null> {
  const { codigo } = await contexto(negocioId);
  if (!codigo) return null;
  const { ordenesDeLicitacion } = await import('@/app/lib/ordenes-compra');   // dinámico: evita ciclos de importación
  const ocs = (await ordenesDeLicitacion(codigo, null, await clienteDeNegocio(negocioId))).filter(o => o.esNuestra && o.codigoEstado !== 9 && o.totalNeto);
  const totalOc = Math.round(ocs.reduce((s, o) => s + (o.totalNeto ?? 0), 0));
  if (!(totalOc > 0)) return null;
  const enNotas = (await notasVigentesDeObuma(negocioId)).reduce((s, n) => s + n.neto, 0);
  return { totalOc, enNotas, falta: totalOc - enNotas, ordenes: ocs.map(o => o.codigo) };
}

export async function fuentesDeNota(negocioId: number): Promise<FuentesNota> {
  const { codigo, centroCostoId } = await contexto(negocioId);
  if (!codigo || !centroCostoId) return { productos: [], saldo: null, avisos: ['No encontré el centro de costo de esta licitación en Obuma: busca los productos en el catálogo.'] };
  const avisos: string[] = [];

  const notas = await notasVigentesDeObuma(negocioId);
  const detalles = await Promise.all(notas.map(n => notaVentaObumaPorId(n.id).catch(() => null)));
  if (detalles.some(d => !d)) avisos.push('Obuma no devolvió el detalle de alguna nota: pueden faltar productos. Vuelve a abrir en un momento.');
  const deNotas = detalles.flatMap(d => d?.lineas ?? []);

  const [filas] = await pool.query("SELECT items_json FROM obuma_compras WHERE licitacion_codigo = ? AND COALESCE(estado, '') <> 'ANULADA'", [codigo]) as any;
  const deCompras = (filas as any[]).flatMap(f => {
    try {
      const items = typeof f.items_json === 'string' ? JSON.parse(f.items_json) : f.items_json;
      return (Array.isArray(items) ? items : []).map((i: any) => ({ sku: String(i.codigo_comercial ?? '').replace(/^0$/, ''), nombre: String(i.producto_nombre ?? ''), cantidad: Number(i.cantidad) || 0 }));
    } catch { return []; }
  });

  let precios = new Map<string, number>();
  try { precios = new Map((await catalogoVentaObuma()).map(p => [p.sku, p.precio])); }
  catch { avisos.push('No pude leer el catálogo de Obuma: los productos de compras salen sin precio.'); }

  const saldo = await saldoDeNota(negocioId).catch(() => null);
  if (!saldo) avisos.push('No encontré la orden de compra de esta licitación: no puedo comparar con lo ganado.');

  return { productos: combinarProductos(deNotas, deCompras, sku => precios.get(sku) ?? 0), saldo, avisos };
}

const plano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Búsqueda en el catálogo por nombre o código (todas las palabras). */
export async function buscarEnCatalogo(texto: string, limite = 30) {
  const palabras = plano(texto).split(/\s+/).filter(Boolean);
  if (palabras.join('').length < 3) return [];
  return (await catalogoVentaObuma()).filter(p => { const t = plano(`${p.nombre} ${p.sku}`); return palabras.every(w => t.includes(w)); }).slice(0, limite);
}
