// app/lib/compras-gastos.ts
// REGISTRO DE GASTOS — pedido explícito del usuario (09-sep-2026): "aparte de los productos que
// tiene la licitación a veces salen gastos extras... aplicar más ítems si es necesario como el
// mismo flete, horas extras o productos" y verlos TODOS juntos para saber cuánto se gastó de
// verdad en el negocio. Es la primera vez que el módulo registra un costo REAL incurrido — todo lo
// anterior (escenarios §8.10, costo aterrizado §12.3) es una ESTIMACIÓN para decidir/comparar, no
// un gasto que de verdad se pagó. Por eso vive aparte de EntregaCard (que es sobre la entrega
// física, no sobre plata) y aparte de los escenarios (que son antes de comprar, no después).
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { comprasObumaDeLicitacion, netoDeCompra } from '@/app/lib/obuma-compras';
import { gastoRepetido } from '@/app/lib/compras-duplicados-core';
import { ocsDisponiblesParaGasto, type OcDisponibleParaGasto } from '@/app/lib/compras-gastos-oc';
import { obtenerTipoCambio } from '@/app/lib/tipo-cambio';
import { validarMontoCLP } from '@/app/lib/numeros';

async function licitacionDeNegocio(negocioId: number): Promise<string | null> {
  const [rows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  return (rows as any[])[0]?.licitacion_codigo ?? null;
}
const fmtMonto = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);

export interface CategoriaGasto { clave: string; etiqueta: string }

export async function listarCategoriasGasto(): Promise<CategoriaGasto[]> {
  const [rows] = await pool.query(`SELECT clave, etiqueta FROM compras_gasto_categoria WHERE activo = 1 ORDER BY orden`) as any;
  return rows as CategoriaGasto[];
}

/** §1.3.5 — "lo escrito en texto libre debe poder promoverse a categoría estable cuando se repite." */
export async function promoverCategoriaGasto(etiquetaLibre: string): Promise<string> {
  const clave = etiquetaLibre.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64) || `otro_${Date.now()}`;
  await pool.query(
    `INSERT IGNORE INTO compras_gasto_categoria (clave, etiqueta, orden, promovido_de_texto_libre) VALUES (?, ?, 500, 1)`,
    [clave, etiquetaLibre.trim().slice(0, 150)],
  );
  return clave;
}

export interface DatosGasto {
  categoriaClave?: string | null; descripcion: string; monto: number; moneda?: string;
  fechaGasto?: string | null; comprobanteUrl?: string | null; notas?: string | null;
  /** Folio de la OC de Obuma que ya respalda este gasto (se enlaza, no se crea otra). */
  ocObumaFolio?: string | null;
  /** Cantidad y precio neto por unidad (migration-211). `monto` es siempre el total. Solo cuando la cantidad es mayor que 1. */
  cantidad?: number | null; precioUnitario?: number | null;
  /** Se guarda aunque ya haya un gasto igual (la persona confirmó que es otro). */
  confirmarRepetido?: boolean;
}

/** Ya hay un gasto igual registrado (mismo monto y misma descripción o mismo N° de documento): la pantalla pide confirmar. */
export class GastoRepetidoError extends Error { duplicado = true; }

/** Las líneas de gasto (transporte, flete, armado…) de las OC vigentes de Obuma que aún no tienen gasto anotado. */
export async function listarOcsDisponiblesParaGasto(negocioId: number): Promise<OcDisponibleParaGasto[]> {
  const codigo = await licitacionDeNegocio(negocioId);
  if (!codigo) return [];
  const [compras, [propias], vinculados] = await Promise.all([
    comprasObumaDeLicitacion(codigo),
    pool.query(`SELECT obuma_folio, flete_monto FROM compras_orden_compra_obuma WHERE negocio_id = ?`, [negocioId]) as Promise<any>,
    listarGastos(negocioId),
  ]);
  return ocsDisponiblesParaGasto(
    compras.map(c => ({
      folio: c.folio || c.compraOcId, proveedor: c.proveedorRazonSocial, estado: c.estado, fecha: c.fechaIngreso,
      lineas: c.items.map(i => ({ descripcion: i.descripcion, subtotal: i.subtotal })), netoOc: netoDeCompra(c),
    })),
    (propias as any[]).map(p => ({ folio: p.obuma_folio, fleteMonto: Number(p.flete_monto) || 0 })),
    vinculados.map(g => ({ ocObumaFolio: g.ocObumaFolio, monto: g.monto })),
  );
}

export async function registrarGasto(
  negocioId: number, datos: DatosGasto, actorId: number, actorNombre: string | null,
): Promise<number> {
  const ocFolio = datos.ocObumaFolio?.trim() || null;
  if (ocFolio) {
    // Solo se enlaza a una OC que de verdad existe para esta licitación y cuya línea de gasto sigue libre: nunca se inventa el vínculo.
    const libres = await listarOcsDisponiblesParaGasto(negocioId);
    if (!libres.some(o => o.folio === ocFolio && o.monto === Math.round(datos.monto)))
      throw new Error(`La OC ${ocFolio} no tiene una línea de gasto libre por ese monto: revisa el folio y el monto, o si ya está anotada.`);
  }
  // QA 13-nov: una clave que no existe se guardaba igual y salía «Sin categoría».
  if (datos.categoriaClave) {
    const [cat] = await pool.query(`SELECT 1 FROM compras_gasto_categoria WHERE clave = ? AND activo = 1 LIMIT 1`, [datos.categoriaClave]) as any;
    if (!(cat as any[]).length) throw new Error('Esa categoría de gasto no existe.');
  }
  // QA 13-nov: un gasto en USD/EUR quedaba fuera del total (y del costo real) sin que nadie lo notara. Se guarda en pesos
  // con el dólar/euro del día y el monto original en las notas; sin tipo de cambio no se registra (nunca un valor inventado).
  const moneda = (datos.moneda || 'CLP').toUpperCase();
  if (moneda !== 'CLP') {
    const tc = await obtenerTipoCambio(moneda);
    if (!tc) throw new Error(`No hay tipo de cambio de ${moneda} para hoy: registra el gasto en pesos.`);
    const original = `Monto original: ${moneda} ${datos.monto} × ${tc.valor} (${tc.fuente}, ${tc.fecha}).`;
    datos = { ...datos, monto: Math.round(datos.monto * tc.valor), moneda: 'CLP', notas: [datos.notas, original].filter(Boolean).join(' · ') };
  }
  datos = { ...datos, monto: validarMontoCLP(datos.monto, 'El monto en pesos') };   // ya convertido a pesos: nada que la base recorte en silencio
  // Alerta contra duplicados: el mismo gasto dos veces suma doble al costo real y nadie lo nota.
  if (!datos.confirmarRepetido) {
    const igual = gastoRepetido((await listarGastos(negocioId)).map(g => ({ id: g.id, descripcion: g.descripcion, monto: g.monto, moneda: g.moneda })), datos);
    if (igual) throw new GastoRepetidoError(`Ya hay un gasto igual registrado: «${igual.descripcion}» por $${Math.round(igual.monto).toLocaleString('es-CL')}. Si es otro gasto distinto, confírmalo para guardarlo igual.`);
  }
  const ahora = ahoraChileSQL();
  // La columna del enlace solo entra al INSERT cuando hay OC: sin migration-176 los gastos normales se siguen guardando.
  // Cantidad y unitario (migration-211) también entran solo cuando hay cantidad > 1. En USD el unitario se pasa a pesos con el mismo tipo de cambio.
  const cant = datos.cantidad != null && Number.isFinite(datos.cantidad) && datos.cantidad > 1 ? Math.round(datos.cantidad * 100) / 100 : null;
  const unitarioCLP = cant ? Math.round((datos.monto / cant) * 100) / 100 : null;
  const [r] = await pool.query(
    `INSERT INTO compras_gasto
       (negocio_id, categoria_clave, descripcion, monto, ${cant ? 'cantidad, precio_unitario, ' : ''}moneda, fecha_gasto, comprobante_url, ${ocFolio ? 'oc_obuma_folio, ' : ''}notas,
        registrado_por, registrado_por_nombre, created_at)
     VALUES (?,?,?,?,${cant ? '?,?,' : ''}?,?,?,${ocFolio ? '?,' : ''}?,?,?,?)`,
    [
      negocioId, datos.categoriaClave || null, datos.descripcion.slice(0, 500), datos.monto, ...(cant ? [cant, unitarioCLP] : []),
      datos.moneda || 'CLP', datos.fechaGasto || null, datos.comprobanteUrl || null, ...(ocFolio ? [ocFolio] : []), datos.notas || null,
      actorId, actorNombre, ahora,
    ],
  ) as any;
  const id = r.insertId as number;

  await registrarEvento({
    tipo: 'COMPRAS_GASTO_REGISTRADO', licitacionCodigo: await licitacionDeNegocio(negocioId),
    actorId, actorNombre,
    mensaje: `Se registró un gasto: "${datos.descripcion}" — ${fmtMonto(datos.monto)}.`,
    metadata: { negocio_id: negocioId, gasto_id: id, categoria: datos.categoriaClave, monto: datos.monto, oc_obuma_folio: ocFolio },
  });
  return id;
}

export async function eliminarGasto(negocioId: number, gastoId: number, actorId: number, actorNombre: string | null): Promise<void> {
  const [rows] = await pool.query(`SELECT descripcion, monto FROM compras_gasto WHERE id = ? AND negocio_id = ?`, [gastoId, negocioId]) as any;
  const g = (rows as any[])[0];
  if (!g) throw new Error('Gasto no encontrado para este negocio.');
  await pool.query(`DELETE FROM compras_gasto WHERE id = ?`, [gastoId]);
  await registrarEvento({
    tipo: 'COMPRAS_GASTO_ELIMINADO', licitacionCodigo: await licitacionDeNegocio(negocioId),
    actorId, actorNombre,
    mensaje: `Se eliminó el gasto: "${g.descripcion}" — ${fmtMonto(Number(g.monto))}.`,
    metadata: { negocio_id: negocioId, gasto_id: gastoId },
  });
}

export interface GastoFila {
  id: number; categoriaClave: string | null; categoriaEtiqueta: string | null;
  descripcion: string; monto: number; moneda: string; fechaGasto: string | null;
  comprobanteUrl: string | null; notas: string | null; ocObumaFolio: string | null;
  cantidad: number | null; precioUnitario: number | null;
  registradoPorNombre: string | null; createdAt: string;
}

export async function listarGastos(negocioId: number): Promise<GastoFila[]> {
  const consulta = (colOc: string, colCant = 'NULL AS cantidad, NULL AS precio_unitario') => pool.query(
    `SELECT g.id, g.categoria_clave, c.etiqueta AS categoria_etiqueta, g.descripcion, g.monto, g.moneda, ${colCant},
            DATE_FORMAT(g.fecha_gasto, '%Y-%m-%d') AS fecha_gasto, g.comprobante_url, ${colOc} AS oc_obuma_folio, g.notas,
            g.registrado_por_nombre, DATE_FORMAT(g.created_at, '%Y-%m-%d %H:%i:%s') AS created_at
       FROM compras_gasto g LEFT JOIN compras_gasto_categoria c ON c.clave = g.categoria_clave
       WHERE g.negocio_id = ? ORDER BY g.created_at DESC`,
    [negocioId],
  ) as Promise<any>;
  // migration-176 pendiente en un entorno viejo: la lista carga igual, sin el enlace a la OC.
  // Igual con migration-211 (cantidad/precio_unitario): se prueba con todo y se va cayendo a lo que la base tenga.
  const COL_CANT = 'g.cantidad, g.precio_unitario';
  const [rows] = await consulta('g.oc_obuma_folio', COL_CANT)
    .catch(() => consulta('g.oc_obuma_folio'))
    .catch(() => consulta('NULL', COL_CANT))
    .catch(() => consulta('NULL'));
  return (rows as any[]).map(r => ({
    id: r.id, categoriaClave: r.categoria_clave, categoriaEtiqueta: r.categoria_etiqueta,
    descripcion: r.descripcion, monto: Number(r.monto), moneda: r.moneda, fechaGasto: r.fecha_gasto,
    comprobanteUrl: r.comprobante_url, notas: r.notas, ocObumaFolio: r.oc_obuma_folio ?? null,
    cantidad: r.cantidad != null ? Number(r.cantidad) : null, precioUnitario: r.precio_unitario != null ? Number(r.precio_unitario) : null,
    registradoPorNombre: r.registrado_por_nombre, createdAt: r.created_at,
  }));
}

export interface ResumenGastos { total: number; porCategoria: Array<{ clave: string | null; etiqueta: string; total: number }> }

/** Solo suma gastos en CLP — un gasto en otra moneda sin convertir queda visible en la lista pero
 *  fuera del total, mismo criterio de "nunca inventar" que usa tipo-cambio.ts para cotizaciones. */
export async function resumenGastos(negocioId: number): Promise<ResumenGastos> {
  const gastos = await listarGastos(negocioId);
  const clp = gastos.filter(g => g.moneda === 'CLP');
  const total = clp.reduce((s, g) => s + g.monto, 0);
  const porCategoriaMap = new Map<string, { etiqueta: string; total: number }>();
  for (const g of clp) {
    const clave = g.categoriaClave || '__sin_categoria__';
    const etiqueta = g.categoriaEtiqueta || 'Sin categoría';
    const actual = porCategoriaMap.get(clave) || { etiqueta, total: 0 };
    actual.total += g.monto;
    porCategoriaMap.set(clave, actual);
  }
  return {
    total,
    porCategoria: [...porCategoriaMap.entries()].map(([clave, v]) => ({ clave: clave === '__sin_categoria__' ? null : clave, ...v })),
  };
}
