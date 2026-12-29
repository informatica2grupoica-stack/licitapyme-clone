// app/lib/antecedentes.ts
// ANTECEDENTES DEL AUDITOR, capa de BD (solo lee). De cada licitación que se postuló: su costeo, las cotizaciones que el Auditor tenía ANTES del
// cierre (lo de después es de Compras), quién ganó, a qué precio y en qué lugar quedamos. El resultado se arma al leer: no se guarda aparte, así
// siempre es el último que trajo Mercado Público. Sin costeo (las antiguas), los productos son las líneas adjudicadas. Todo filtrado por el cliente. Sin IA.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { lineasDelCosteo } from '@/app/lib/auditor-compras-core';
import { resultadoDe, sinPrecioDeRelleno, type CotizacionAntes, type OfertaRecibida, type Postulada, type ProductoAntes } from '@/app/lib/antecedentes-core';

// Desiertas y revocadas solo cuentan si quedó un monto ofertado: sin él no consta que se haya postulado.
const POSTULADAS = `COALESCE(n.cliente_id, 1) = ? AND n.activo = TRUE AND (n.estado_pipeline IN ('POSTULADA', 'POSIBLE_ADJ', 'ADJUDICADA', 'PERDIDA')
  OR (n.estado_pipeline IN ('DESIERTA', 'REVOCADA') AND n.monto_ofertado > 0))`;

async function cargar(clienteId: number): Promise<Postulada[]> {
  const [[negocios], [opciones], [recibidas]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT n.id, n.asignado_a, n.licitacion_codigo, n.licitacion_nombre, n.licitacion_organismo, DATE_FORMAT(n.licitacion_cierre, '%Y-%m-%d') AS cierre, n.estado_pipeline, n.monto_ofertado, k.datos_json,
              a.monto_adjudicado_total, a.numero_oferentes, a.lineas
         FROM negocios n LEFT JOIN negocio_costeo_editor k ON k.negocio_id = n.id LEFT JOIN adjudicacion_cache a ON a.licitacion_codigo = n.licitacion_codigo
        WHERE ${POSTULADAS} ORDER BY n.licitacion_cierre DESC`, [clienteId]),
    pool.query<RowDataPacket[]>(
      `SELECT o.negocio_id, o.fila_id, o.marca, o.modelo, o.proveedor_razon_social, o.estado, o.motivo_descarte,
              EXISTS (SELECT 1 FROM auditor_respaldo r WHERE r.opcion_id = o.id AND r.vigente = 1 AND r.tipo = 'ficha_tecnica' AND r.cargado_at <= n.licitacion_cierre) AS ficha
         FROM auditor_opcion o JOIN negocios n ON n.id = o.negocio_id
        WHERE ${POSTULADAS} AND o.creado_at <= n.licitacion_cierre AND o.origen <> 'compras'`, [clienteId]),
    // «Nuestra» = del RUT de una empresa de este cliente. Línea 0 = el total de la oferta.
    pool.query<RowDataPacket[]>(
      `SELECT n.id AS negocio_id, o.estado, IF(o.moneda = 'CLP', o.monto, NULL) AS monto,
              EXISTS (SELECT 1 FROM empresas e WHERE COALESCE(e.cliente_id, 1) = COALESCE(n.cliente_id, 1) AND REPLACE(REPLACE(e.rut, '.', ''), ' ', '') = REPLACE(REPLACE(o.proveedor_rut, '.', ''), ' ', '') COLLATE utf8mb4_unicode_ci) AS nuestra
         FROM oferta_competencia o JOIN negocios n ON n.licitacion_codigo = o.licitacion_codigo
        WHERE ${POSTULADAS} AND o.linea_numero = 0`, [clienteId]),
  ]);
  const porFila = new Map<string, CotizacionAntes[]>();
  for (const o of opciones) {
    const clave = `${o.negocio_id}:${o.fila_id}`;
    porFila.set(clave, [...(porFila.get(clave) ?? []), {
      proveedor: o.proveedor_razon_social || null, producto: [o.marca, o.modelo].filter(Boolean).join(' '), estado: o.estado, motivo: o.motivo_descarte || null, ficha: !!o.ficha,
    }]);
  }
  const ofertasDe = new Map<number, OfertaRecibida[]>();
  for (const o of recibidas) ofertasDe.set(o.negocio_id, [...(ofertasDe.get(o.negocio_id) ?? []), { nuestra: !!o.nuestra, rechazada: o.estado === 'Rechazada', monto: Number(o.monto) || null }]);
  const json = (v: unknown) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
  return negocios.flatMap(n => {
    const estado = json(n.datos_json);
    const adj: Array<{ proveedor?: string; producto?: string; descripcion?: string; cantidad?: number; montoUnitario?: number }> = Array.isArray(json(n.lineas)) ? json(n.lineas) : [];
    const ofertas = ofertasDe.get(n.id) ?? [];
    const productos: ProductoAntes[] = Array.isArray(estado?.grupos)
      // El costo es el que se estimó para postular, no el real que después cargó Compras.
      ? lineasDelCosteo(estado).filter(l => l.ofertamos && !l.esGastoExtra && l.detalle).map(l => ({
        nombre: l.detalle, cantidad: l.cantidad, costoNeto: l.costoEstimadoNeto, ventaNeta: l.precioVentaUnitario, adjudicadoNeto: null, cotizaciones: porFila.get(`${n.id}:${l.id}`) ?? [],
      }))
      : sinPrecioDeRelleno(adj).map(l => ({ nombre: l.descripcion || l.producto || '', cantidad: l.cantidad ?? null, costoNeto: null, ventaNeta: null, adjudicadoNeto: Number(l.montoUnitario) || null, cotizaciones: [] }));
    if (!productos.length) return [];
    return [{
      asignadoA: n.asignado_a, licitacion: n.licitacion_codigo, nombre: n.licitacion_nombre ? String(n.licitacion_nombre).slice(0, 120) : null, organismo: n.licitacion_organismo, cierre: n.cierre ?? '', resultado: resultadoDe(n.estado_pipeline),
      ofertadoNeto: Number(n.monto_ofertado) || ofertas.find(o => o.nuestra)?.monto || null, adjudicadoNeto: Number(n.monto_adjudicado_total) || null, oferentes: n.numero_oferentes ?? null,
      ganadores: [...new Set(adj.map(l => l.proveedor).filter((x): x is string => !!x))].slice(0, 4), comparable: adj.length === 1,
      ofertas, productos,
    }];
  });
}

// Cambia poco y se lee entera: 10 minutos por cliente, en memoria del proceso.
const VIDA_MS = 10 * 60_000;
const cache = new Map<number, { hasta: number; datos: Promise<Postulada[]> }>();
/** Las que puede ver esta persona: un admin todas; los demás, solo las suyas (dueño, 29-dic-2026: traen costos y proveedores). */
export const postuladasPara = async (u: { id: number; rol?: string | null; clienteId: number }): Promise<Postulada[]> =>
  (await postuladasDelCliente(u.clienteId)).filter(p => u.rol === 'admin' || p.asignadoA === u.id);

function postuladasDelCliente(clienteId: number): Promise<Postulada[]> {
  const ya = cache.get(clienteId);
  if (ya && ya.hasta > Date.now()) return ya.datos;
  const datos = cargar(clienteId);
  cache.set(clienteId, { hasta: Date.now() + VIDA_MS, datos });
  datos.catch(() => cache.delete(clienteId));
  return datos;
}
