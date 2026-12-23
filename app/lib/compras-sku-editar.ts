// EDITAR Y ELIMINAR UN SKU YA CREADO (pedido del dueño, 22-dic-2026).
//   · Editar: marca, modelo, proveedor y SKU del proveedor viven en Licitank; nombre, descripción, categoría, precios y opciones, en Obuma.
//     El código no se puede cambiar: la API de Obuma no lo incluye al actualizar.
//   · Eliminar: lo quita de Licitank y lo DESACTIVA en Obuma (su API no borra productos), solo si nadie más lo usa.
// La cuenta de Obuma es la de Grupo ICA (CLIENTE_ICA), igual que en la creación.
import pool from '@/app/lib/db';
import { registrarEvento } from '@/app/lib/historial';
import { conCandado } from '@/app/lib/candado-bd';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { enModoPruebas } from '@/app/lib/obuma-cupo';
import { listarOcPropias } from '@/app/lib/compras-oc-propia';
import { claveNombre } from '@/app/lib/compras-subcategoria-core';
import {
  actualizarProductoObuma, catalogoObumaCompleto, listarSubcategoriasProductos, productoActivo, productoObumaPorId, textoSeguroObuma,
  type CambiosProductoObuma, type ObumaProducto,
} from '@/app/lib/obuma';
import { avisoDeCompartido, hayFecha, motivoParaNoDesactivar, ordenLlevaProducto, type UsoProductoObuma } from '@/app/lib/compras-sku-editar-core';

export interface DatosObumaSku {
  nombre: string; descripcion: string; categoriaId: string; subcategoriaId: string; costoNeto: number; ventaNeta: number;
  paraVenta: boolean; paraCompra: boolean; inventariable: boolean;
}
export interface FichaSku {
  skuPropio: string; marca: string | null; modelo: string | null; proveedorNombre: string | null; skuProveedor: string | null;
  enlazado: boolean;
  /** null = sin enlazar, o el producto ya no existe en Obuma. */
  obuma: DatosObumaSku | null;
  /** Órdenes de compra vigentes de esta licitación que llevan el producto: con alguna, no se elimina. */
  ordenes: string[];
  avisoCompartido: string | null;
  /** Al eliminar: por qué NO se desactiva en Obuma. null = se desactiva (si está enlazado y existe). */
  sigueEnObuma: string | null;
}
export interface CambiosSku {
  skuPropio?: string; marca?: string; modelo?: string; proveedorNombre?: string; skuProveedor?: string;
  obuma?: Partial<DatosObumaSku>;
  confirmaCompartido?: boolean;
}

interface FilaSku {
  id: number; producto_id: number; sku_propio: string; sku_proveedor: string | null; proveedor_nombre: string | null;
  marca: string | null; modelo: string | null; obuma_producto_id: string | null; obuma_codigo_comercial: string | null; licitacion: string | null;
}

async function leerSku(negocioId: number, skuId: number): Promise<FilaSku> {
  const [[sku]] = await pool.query(
    `SELECT s.id, s.producto_id, s.sku_propio, s.sku_proveedor, s.proveedor_nombre, s.marca, s.modelo, s.obuma_producto_id, s.obuma_codigo_comercial,
            n.licitacion_codigo AS licitacion
       FROM compras_sku s JOIN negocios n ON n.id = s.negocio_id WHERE s.id = ? AND s.negocio_id = ?`, [skuId, negocioId]) as any;
  if (!sku) throw new Error('Ese SKU no existe en este negocio. Actualiza la página.');
  return sku;
}

/** Órdenes vigentes que llevan el producto (de esta licitación y de otras) y quién más usa el producto de Obuma. */
async function usoDelSku(negocioId: number, sku: FilaSku, enObuma: ObumaProducto | null): Promise<{ ordenes: string[]; uso: UsoProductoObuma }> {
  const id = sku.obuma_producto_id;
  // Una OC ANULADA ya no amarra el SKU (979, 05-nov-2026).
  const [[emitidas], propias, [otros], [creado], [deObuma]] = await Promise.all([
    pool.query(
      `SELECT o.items_json, o.obuma_folio FROM compras_orden_compra_obuma o LEFT JOIN obuma_compras c ON c.compra_oc_id = o.obuma_compra_oc_id
        WHERE o.negocio_id = ? AND (c.estado IS NULL OR UPPER(c.estado) NOT LIKE '%ANULAD%')`, [negocioId]) as any,
    listarOcPropias(negocioId),
    id ? pool.query(
      `SELECT s.negocio_id, n.licitacion_codigo FROM compras_sku s LEFT JOIN negocios n ON n.id = s.negocio_id WHERE s.obuma_producto_id = ? AND s.id <> ?`, [id, sku.id]) as any : [[]],
    id ? pool.query(
      `SELECT id FROM historial_eventos WHERE tipo = 'COMPRAS_SKU_CREADO' AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.obuma_producto_id')) = ?
          AND mensaje LIKE '%creado en Obuma con código%' LIMIT 1`, [id]) as any : [[]],
    id ? pool.query(
      `SELECT folio, compra_oc_id, licitacion_codigo, items_json FROM obuma_compras
        WHERE (items_json LIKE ? OR items_json LIKE ?) AND (estado IS NULL OR UPPER(estado) NOT LIKE '%ANULAD%')`,
      [`%${id}%`, `%${sku.obuma_codigo_comercial || id}%`]) as any : [[]],
  ]);
  const ordenes = new Set<string>();
  for (const o of emitidas as any[]) {
    try { if ((JSON.parse(o.items_json) as any[]).some(it => it.productoId === sku.producto_id)) ordenes.add(String(o.obuma_folio || 'sin folio')); } catch { /* sin líneas legibles */ }
  }
  for (const o of propias) if (o.estado !== 'ANULADA' && o.items.some(it => it.productoId === sku.producto_id)) ordenes.add(String(o.folio));

  const ocs = (deObuma as any[]).filter(o => ordenLlevaProducto(o.items_json, id!, sku.obuma_codigo_comercial));
  const folio = (o: any) => String(o.folio || o.compra_oc_id);
  // Si otro producto de esta licitación tiene el mismo SKU, la orden hecha a mano puede ser de ese: no amarra a este (979: vínculo equivocado).
  const repetidoAqui = (otros as any[]).some(o => o.negocio_id === negocioId);
  if (!repetidoAqui) for (const o of ocs) if (sku.licitacion && o.licitacion_codigo === sku.licitacion) ordenes.add(folio(o));
  return {
    ordenes: [...ordenes],
    uso: {
      otros: (otros as any[]).map(o => ({ licitacion: o.negocio_id === negocioId ? 'otro producto de esta licitación' : o.licitacion_codigo })),
      creadoEnLicitank: (creado as any[]).length > 0,
      ocsAjenas: ocs.filter(o => o.licitacion_codigo !== sku.licitacion).map(folio),
      conMovimiento: hayFecha(enObuma?.producto_ultimacompra_fecha) || hayFecha(enObuma?.producto_ultimaventa_fecha),
    },
  };
}

const datosDe = (p: ObumaProducto): DatosObumaSku => ({
  nombre: String(p.producto_nombre || '').trim(), descripcion: String(p.producto_descripcion ?? '').trim(),
  categoriaId: String(p.producto_categoria || ''), subcategoriaId: String(p.producto_subcategoria || ''),
  costoNeto: Math.round(Number(p.producto_costo_clp_neto) || 0), ventaNeta: Math.round(Number(p.producto_precio_clp_neto) || 0),
  paraVenta: String(p.producto_para_venta) === '1', paraCompra: String(p.producto_para_compra) === '1', inventariable: String(p.producto_inventariable) === '1',
});

/** Todo lo que muestran «Editar» y «Eliminar». Una consulta a Obuma, a pedido. */
export async function fichaDeSku(negocioId: number, skuId: number): Promise<FichaSku> {
  const sku = await leerSku(negocioId, skuId);
  const enObuma = sku.obuma_producto_id ? await productoObumaPorId(String(sku.obuma_producto_id)) : null;
  const { ordenes, uso } = await usoDelSku(negocioId, sku, enObuma);
  return {
    skuPropio: sku.sku_propio, marca: sku.marca, modelo: sku.modelo, proveedorNombre: sku.proveedor_nombre, skuProveedor: sku.sku_proveedor,
    enlazado: !!sku.obuma_producto_id, obuma: enObuma && datosDe(enObuma), ordenes,
    avisoCompartido: enObuma && avisoDeCompartido(uso), sigueEnObuma: enObuma && motivoParaNoDesactivar(uso),
  };
}

const enTurno = <T>(fn: () => Promise<T>) => conCandado(`sku-obuma-${CLIENTE_ICA}`, 'Otra persona está creando o editando SKU en este momento. Vuelve a intentar en unos segundos.', fn, 30);
function exigirEscritura() {
  if (enModoPruebas() && process.env.OBUMA_SIMULAR !== '1') throw new Error('Modo pruebas: puedes revisar, pero no se guarda ningún cambio en los SKU.');
}

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const ROTULO: Record<keyof DatosObumaSku, string> = {
  nombre: 'nombre', descripcion: 'descripción', categoriaId: 'categoría', subcategoriaId: 'subcategoría', costoNeto: 'costo neto', ventaNeta: 'venta neta',
  paraVenta: 'se puede vender', paraCompra: 'se puede comprar', inventariable: 'se mantiene stock',
};

export async function editarSku(negocioId: number, skuId: number, datos: CambiosSku, actorId: number, actorNombre: string | null): Promise<{ aviso: string | null }> {
  exigirEscritura();
  return enTurno(async () => {
    const sku = await leerSku(negocioId, skuId);
    const hechos: { campo: string; antes: unknown; ahora: unknown }[] = [];
    let aviso: string | null = null;

    // Lo de Licitank se valida antes de escribir en Obuma: un error no debe dejar el cambio a medias.
    const locales: Record<string, string | null> = {};
    const columnas = [['marca', 'marca', 'marca', 150], ['modelo', 'modelo', 'modelo', 150], ['proveedorNombre', 'proveedor_nombre', 'proveedor', 300], ['skuProveedor', 'sku_proveedor', 'SKU del proveedor', 80], ['skuPropio', 'sku_propio', 'SKU', 80]] as const;
    for (const [clave, columna, rotulo, largo] of columnas) {
      if (datos[clave] === undefined) continue;
      const v = datos[clave]!.trim().slice(0, largo) || null;
      if (v === (sku[columna] || null)) continue;
      if (columna === 'sku_propio') {
        if (sku.obuma_producto_id) throw new Error('El código de un SKU creado en Obuma no se puede cambiar.');
        if (!v) throw new Error('El SKU no puede quedar vacío.');
      }
      locales[columna] = v;
      hechos.push({ campo: rotulo, antes: sku[columna], ahora: v });
    }

    if (datos.obuma && Object.keys(datos.obuma).length) {
      if (!sku.obuma_producto_id) throw new Error('Este SKU no está enlazado a Obuma.');
      const id = String(sku.obuma_producto_id);
      const producto = await productoObumaPorId(id);
      if (!producto) throw new Error('Este producto ya no existe en Obuma. Usa «Verificar vínculo» para limpiarlo.');
      const hoy = datosDe(producto);
      const pedido = Object.fromEntries((Object.keys(ROTULO) as (keyof DatosObumaSku)[]).filter(k => datos.obuma![k] !== undefined && datos.obuma![k] !== hoy[k]).map(k => [k, datos.obuma![k]])) as Partial<DatosObumaSku>;
      if (pedido.nombre != null) {
        pedido.nombre = textoSeguroObuma(pedido.nombre).toUpperCase().trim().slice(0, 200);
        if (!claveNombre(pedido.nombre)) throw new Error('El nombre del producto no puede quedar vacío.');
        const igual = (await catalogoObumaCompleto(true)).find(p => String(p.producto_id) !== id && productoActivo(p) && claveNombre(String(p.producto_nombre || '')) === claveNombre(pedido.nombre!));
        if (igual) throw new Error(`Ya existe en Obuma otro producto con ese nombre: SKU ${igual.producto_codigo_comercial} · ${igual.producto_nombre}.`);
      }
      if (pedido.costoNeto != null && !(Number.isFinite(pedido.costoNeto) && pedido.costoNeto > 0)) throw new Error('El costo neto debe ser mayor que cero.');
      if (pedido.ventaNeta != null && !(Number.isFinite(pedido.ventaNeta) && pedido.ventaNeta >= 0)) throw new Error('El precio de venta no es válido.');
      if (pedido.categoriaId != null || pedido.subcategoriaId != null) {
        const sub = ((await listarSubcategoriasProductos()).data || []).find(x => String(x.producto_subcategoria_id) === (pedido.subcategoriaId ?? hoy.subcategoriaId));
        if (!sub || String(sub.rel_producto_categoria_id) !== (pedido.categoriaId ?? hoy.categoriaId)) throw new Error('La subcategoría elegida no pertenece a esa categoría de Obuma.');
      }
      if (Object.keys(pedido).length) {
        const compartido = avisoDeCompartido((await usoDelSku(negocioId, sku, producto)).uso);
        if (compartido && !datos.confirmaCompartido) throw new Error(`${compartido} Confírmalo antes de guardar.`);
        const { costoNeto, ventaNeta, ...resto } = pedido;
        const cambios: CambiosProductoObuma = { ...resto, costoClpNeto: costoNeto, precioVentaClpNeto: ventaNeta };
        const { alterados } = await actualizarProductoObuma(id, cambios);
        if (alterados.length) aviso = `Obuma también cambió datos que no se pidieron (${alterados.map(a => a.replace('producto_', '').replace(/_/g, ' ')).join(', ')}). Revisa el producto en Obuma y avísale al equipo técnico.`;
        for (const k of Object.keys(pedido) as (keyof DatosObumaSku)[]) hechos.push({ campo: ROTULO[k], antes: hoy[k], ahora: pedido[k] });
      }
    }

    if (!hechos.length) return { aviso: null };
    const cols = Object.keys(locales);
    if (cols.length) await pool.query(`UPDATE compras_sku SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ? AND negocio_id = ?`, [...cols.map(c => locales[c]), skuId, negocioId]);
    const valor = (v: unknown) => (typeof v === 'boolean' ? (v ? 'sí' : 'no') : typeof v === 'number' ? pesos(v) : v ? `«${String(v).slice(0, 60)}»` : 'vacío');
    await registrarEvento({
      tipo: 'COMPRAS_SKU_EDITADO', licitacionCodigo: sku.licitacion, actorId, actorNombre,
      mensaje: `Se editó el SKU ${sku.sku_propio}: ${hechos.map(h => (/categoría/.test(h.campo) ? h.campo : `${h.campo} ${valor(h.antes)} → ${valor(h.ahora)}`)).join(', ')}.`.slice(0, 500),
      metadata: { negocio_id: negocioId, producto_id: sku.producto_id, sku_propio: sku.sku_propio, obuma_producto_id: sku.obuma_producto_id, cambios: hechos },
    });
    return { aviso };
  });
}

/** Primero Obuma y después Licitank: si Obuma falla no se elimina nada y se puede reintentar. */
export async function eliminarSku(negocioId: number, skuId: number, actorId: number, actorNombre: string | null): Promise<{ desactivado: boolean; sigueEnObuma: string | null }> {
  exigirEscritura();
  return enTurno(async () => {
    const sku = await leerSku(negocioId, skuId);
    const enObuma = sku.obuma_producto_id ? await productoObumaPorId(String(sku.obuma_producto_id)) : null;
    const { ordenes, uso } = await usoDelSku(negocioId, sku, enObuma);
    if (ordenes.length) throw new Error(`Este producto está en la orden de compra ${ordenes.join(', ')}, que sigue vigente: no se puede eliminar su SKU. Si la anulaste recién en Obuma, espera a que se sincronice y vuelve a intentarlo.`);
    const sigueEnObuma = enObuma && motivoParaNoDesactivar(uso);
    const desactivado = !!enObuma && !sigueEnObuma;
    if (desactivado && productoActivo(enObuma)) await actualizarProductoObuma(String(sku.obuma_producto_id), { activo: false });
    await pool.query(`DELETE FROM compras_sku WHERE id = ? AND negocio_id = ?`, [skuId, negocioId]);
    await registrarEvento({
      tipo: 'COMPRAS_SKU_ELIMINADO', licitacionCodigo: sku.licitacion, actorId, actorNombre,
      mensaje: `Se eliminó el SKU ${sku.sku_propio}${desactivado ? ' y se desactivó en Obuma' : sigueEnObuma ? ` solo de esta licitación: en Obuma sigue activo porque ${sigueEnObuma}` : ''}.`.slice(0, 500),
      metadata: { negocio_id: negocioId, producto_id: sku.producto_id, sku_propio: sku.sku_propio, obuma_producto_id: sku.obuma_producto_id, desactivado_en_obuma: desactivado },
    });
    return { desactivado, sigueEnObuma };
  });
}
