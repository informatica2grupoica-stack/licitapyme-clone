// app/lib/compras-sku-propuesta.ts
// Propuesta de SKU para los productos de un negocio que todavía no lo tienen: subcategoría, nombre, costo, venta y posibles
// duplicados de Obuma. SOLO LEE (Obuma, base y una lectura de IA por tanda): nada se crea hasta que la persona lo revisa.
import pool from '@/app/lib/db';
import { listarProductosCompra } from '@/app/lib/compras';
import { costeadoPorProducto } from '@/app/lib/compras-auditoria-cotizacion';
import { costosEscenarioPorProducto, listarSkus, obtenerAprobaciones } from '@/app/lib/compras-aprobaciones';
import { listarAprobacionesLinea } from '@/app/lib/compras-aprobacion-lineas';
import { productosConCompraRapidaAprobada } from '@/app/lib/compras-compra-rapida';
import { catalogoObumaCompleto, productoActivo, listarSubcategoriasProductos, proximoCorrelativo, OBUMA_CATEGORIA_MERCADO_PUBLICO, type ObumaProducto } from '@/app/lib/obuma';
import { crearChatIA as crearChatIABase } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
import { parseJsonIA } from '@/app/lib/json-ia';
import {
  indexar, parecidos, votoClaro, lineasCotizadas, laQueCalza,mensajesIA, leerRespuestaIA, reponerComillas, pedirPorTandas, nombreObuma, skuFijoDeServicio, verificarNombre, coincidencias, type Coincidencias,
  candidatos, mensajesOtrosNombres, leerOtrosNombres, mensajesMismoArticulo, leerMismoArticulo, type ItemBusqueda, type ItemAJuzgar, type Hallazgo,
  type ItemParaIA, type ProductoCatalogo, type SubcategoriaConEjemplos,
} from '@/app/lib/compras-subcategoria-core';

const crearChatIA = conModuloIA('compras', crearChatIABase);
const TANDA = 22;

export interface FilaPropuestaSku {
  productoId: number; descripcion: string; cantidad: number | null; unidad: string | null; esServicio: boolean;
  /** La compra de este producto ya está aprobada: se puede crear su SKU. */
  puedeCrear: boolean;
  /** `lineas`: las que se usan para el nombre. `mismoPrecio`: todas las de la cotización a ese precio. */
  cotizacion: { proveedor: string; lineas: string[]; mismoPrecio: string[]; precio: number | null; elegida: boolean } | null;
  /** Costo del escenario elegido (el que se manda a Obuma). null = aún no hay compra elegida para este producto. */
  costo: number | null; venta: number | null;
  /** Servicio que usa un SKU que ya existe (flete): no se crea nada en Obuma. */
  fijo: { obumaProductoId: string; codigo: string; nombre: string } | null;
  subcategoriaId: string | null; origen: 'ia' | 'parecidos' | 'servicio' | null;
  nombre: string; marca: string; modelo: string;
  similares: { id: string; codigo: string; nombre: string; subcategoriaId: string; igualdad: number }[];
}
export interface PropuestaSku {
  subcategorias: { id: string; nombre: string }[];
  filas: FilaPropuestaSku[];
  avisos: string[];
}

const aProducto = (p: ObumaProducto): ProductoCatalogo => ({
  id: String(p.producto_id), nombre: String(p.producto_nombre || '').replace(/\s+/g, ' ').trim(),
  codigo: String(p.producto_codigo_comercial || ''), subcategoriaId: String(p.producto_subcategoria),
});
const aSimilar = (s: ProductoCatalogo & { igualdad: number }) => ({ id: s.id, codigo: s.codigo, nombre: s.nombre, subcategoriaId: s.subcategoriaId, igualdad: Math.round(s.igualdad * 100) / 100 });

/** Qué productos del negocio ya pueden crear su SKU (compra aprobada completa, por producto o compra rápida). */
async function aprobadosParaSku(negocioId: number): Promise<(productoId: number) => boolean> {
  const [aprobaciones, lineas, rapidas] = await Promise.all([obtenerAprobaciones(negocioId), listarAprobacionesLinea(negocioId), productosConCompraRapidaAprobada(negocioId)]);
  const compraAprobada = ['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(aprobaciones.compra?.estado ?? '');
  return id => compraAprobada || rapidas.has(id) || lineas.lineas.some(l => l.productoId === id && l.estado === 'APROBADA');
}

export interface VerificacionSku {
  /** Estado AL DÍA de cada producto: lo revisado puede llevar horas guardado en el navegador. */
  filas: { productoId: number; puedeCrear: boolean; conSku: boolean; costo: number | null; /** Proveedor de la compra elegida hoy. */ proveedor: string | null; /** Costo neto unitario del costeo (para lo que no tiene compra elegida). */ costeado: number | null; igual: { id: string; codigo: string; nombre: string } | null; similares: FilaPropuestaSku['similares']; coincidencias: Coincidencias }[];
  /** Próximo correlativo libre de cada subcategoría pedida, para mostrar con qué código quedaría cada producto. */
  correlativos: Record<string, { prefijo: string; numero: number }>;
}

/** Busca en TODO el catálogo de Obuma el nombre que se va a crear. Solo lee, sin IA. */
export async function verificarSkus(negocioId: number, pedidas: { productoId: number; nombre: string; subcategoriaId: string }[]): Promise<VerificacionSku> {
  const [skus, catalogoObuma, costo, puede, costeado] = await Promise.all([listarSkus(negocioId), catalogoObumaCompleto(), costosEscenarioPorProducto(negocioId), aprobadosParaSku(negocioId),
    costeadoPorProducto(negocioId).catch(() => ({} as Record<number, number | null>))]);
  const indice = indexar(catalogoObuma.filter(productoActivo).map(aProducto));
  return {
    filas: pedidas.map(f => {
      const v = verificarNombre(f.nombre, indice);
      return {
        productoId: f.productoId, puedeCrear: puede(f.productoId), conSku: skus.some(s => s.productoId === f.productoId && s.obumaProductoId),
        costo: costo(f.productoId)?.costoUnitario ?? null, proveedor: costo(f.productoId)?.proveedorNombre ?? null, costeado: costeado[f.productoId] ?? null, igual: v.igual && { id: v.igual.id, codigo: v.igual.codigo, nombre: v.igual.nombre }, similares: v.similares.map(aSimilar), coincidencias: coincidencias(f.nombre, indice),
      };
    }),
    correlativos: Object.fromEntries([...new Set(pedidas.map(f => f.subcategoriaId).filter(Boolean))].map(id => [id, proximoCorrelativo(catalogoObuma, id)])),
  };
}

const pedirJson = async (messages: { role: 'system' | 'user'; content: string }[]) => {
  const r: any = await crearChatIA({ messages, temperature: 0, stream: false, max_tokens: 4000, response_format: { type: 'json_object' } },
    { timeoutMs: 90_000, modeloPreferido: 'glm-4.7', soloGlm: true });
  return parseJsonIA(String(r.choices?.[0]?.message?.content ?? ''));
};

/** ¿Alguno de estos productos ya está en Obuma con OTRO nombre? Solo lee. Un producto que no venga en la respuesta quedó sin revisar. */
export async function buscarMismoArticulo(items: ItemBusqueda[]): Promise<Record<number, Hallazgo[]>> {
  const indice = indexar((await catalogoObumaCompleto()).filter(productoActivo).map(aProducto));
  // Sin otros nombres igual se busca por el nombre propio.
  const otros = await pedirJson(mensajesOtrosNombres(items)).then(leerOtrosNombres).catch(e => { console.error('[compras-sku-propuesta] otros nombres:', String(e).slice(0, 200)); return new Map<number, string[]>(); });
  const conCandidatos: ItemAJuzgar[] = items.map(i => ({ ...i, candidatos: candidatos(i.nombre, otros.get(i.id) ?? [], indice) }));
  const { respuestas } = await pedirPorTandas(conCandidatos.filter(i => i.candidatos.length), 4, async tanda => leerMismoArticulo(await pedirJson(mensajesMismoArticulo(tanda)), tanda));
  for (const i of conCandidatos) if (!i.candidatos.length) respuestas.set(i.id, []);
  return Object.fromEntries(respuestas);
}

export async function proponerSkus(negocioId: number, soloProductoId?: number): Promise<PropuestaSku> {
  const [productos, skus, subsObuma, catalogoObuma, costo, puede] = await Promise.all([
    listarProductosCompra(negocioId), listarSkus(negocioId), listarSubcategoriasProductos(), catalogoObumaCompleto(),
    costosEscenarioPorProducto(negocioId), aprobadosParaSku(negocioId),
  ]);
  const pendientes = productos.filter(p => !['RENUNCIADO', 'NO_ADJUDICADA'].includes(p.subestado)
    && !skus.some(s => s.productoId === p.id && s.obumaProductoId)
    && (soloProductoId == null || p.id === soloProductoId));

  const subcategorias = (subsObuma.data || [])
    .filter(s => String(s.rel_producto_categoria_id) === OBUMA_CATEGORIA_MERCADO_PUBLICO)
    .map(s => ({ id: String(s.producto_subcategoria_id), nombre: String(s.producto_subcategoria_nombre) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
  const validas = new Set(subcategorias.map(s => s.id));
  const catalogo = catalogoObuma.filter(productoActivo).map(aProducto);
  const indice = indexar(catalogo.filter(p => validas.has(p.subcategoriaId)));

  const [cots] = await pool.query(
    `SELECT ci.producto_id, ci.precio_unitario, ci.precio_base, c.proveedor_nombre, c.descripcion_libre
       FROM compras_cotizacion_item ci JOIN compras_cotizacion c ON c.id = ci.cotizacion_id
      WHERE c.negocio_id = ? ORDER BY ci.precio_unitario IS NULL, ci.precio_unitario`, [negocioId],
  ) as any;

  const servicios = subcategorias.find(s => /^servicios$/i.test(s.nombre))?.id ?? null;
  const filas: FilaPropuestaSku[] = pendientes.map(p => {
    const c = costo(p.id);
    const propias = (cots as any[]).filter(x => x.producto_id === p.id);
    // La del proveedor elegido; sin compra elegida, la de menor precio (se dice en pantalla).
    const delElegido = c ? propias.find(x => x.proveedor_nombre === c.proveedorNombre) : undefined;
    const q = delElegido ?? propias[0];
    const mismoPrecio = q ? lineasCotizadas(q.descripcion_libre, q.precio_base == null ? null : Number(q.precio_base)) : [];
    const cotizacion = q ? {
      proveedor: String(q.proveedor_nombre || ''), elegida: !!delElegido,
      lineas: laQueCalza(mismoPrecio, p.descripcion), mismoPrecio,
      precio: q.precio_unitario == null ? null : Number(q.precio_unitario),
    } : null;
    const codigoFijo = skuFijoDeServicio(p);
    const fijo = codigoFijo ? catalogo.find(x => x.codigo === codigoFijo) : undefined;
    const similares = fijo ? [] : parecidos(cotizacion?.lineas[0] || p.descripcion.split(' - ')[0], indice);
    return {
      productoId: p.id, descripcion: p.descripcion, cantidad: p.cantidad, unidad: p.unidad, esServicio: p.esServicio,
      puedeCrear: puede(p.id),
      cotizacion, costo: c ? c.costoUnitario : null, venta: p.montoUnitario,
      fijo: fijo ? { obumaProductoId: fijo.id, codigo: fijo.codigo, nombre: fijo.nombre } : null,
      subcategoriaId: p.esServicio ? servicios : votoClaro(similares, validas),
      origen: p.esServicio ? 'servicio' : votoClaro(similares, validas) ? 'parecidos' : null,
      nombre: p.esServicio ? p.descripcion.toUpperCase() : '', marca: '', modelo: '',
      similares: similares.slice(0, 3).map(aSimilar),
    };
  });

  // La subcategoría y el nombre los propone la IA, en tandas de a cuatro a la vez (en serie eran ~8 s cada una); si una falla, esas filas quedan con lo de los parecidos.
  const conEjemplos: SubcategoriaConEjemplos[] = subcategorias.map(s => ({
    ...s, ejemplos: catalogo.filter(p => p.subcategoriaId === s.id).slice(0, 4).map(p => p.nombre.slice(0, 50)),
  }));
  const items: ItemParaIA[] = filas.filter(f => !f.esServicio).map(f => ({ id: f.productoId, licitacion: f.descripcion.slice(0, 200), cotizado: f.cotizacion?.lineas ?? [] }));
  const { respuestas, sinRespuesta } = await pedirPorTandas(items, TANDA, async tanda => {
    const r: any = await crearChatIA({
      messages: mensajesIA(conEjemplos, tanda), temperature: 0, stream: false, max_tokens: 4000, response_format: { type: 'json_object' },
    }, { timeoutMs: 90_000, modeloPreferido: 'glm-4.7', soloGlm: true });
    const texto = String(r.choices?.[0]?.message?.content ?? '');
    const leidas = leerRespuestaIA(parseJsonIA(texto) ?? parseJsonIA(reponerComillas(texto)), tanda, subcategorias);
    // A veces llega una respuesta inservible y hay que pedirla de nuevo: se deja a la vista cómo venía.
    if (!leidas.size) console.error('[compras-sku-propuesta] respuesta inservible:', r.choices?.[0]?.finish_reason, texto.length, JSON.stringify(texto.slice(0, 300)));
    return leidas;
  }, 4);
  for (const f of filas) {
    const r = respuestas.get(f.productoId);
    if (!r) continue;
    if (r.subcategoriaId) { f.subcategoriaId = r.subcategoriaId; f.origen = 'ia'; }
    f.nombre = nombreObuma([r.tipo, r.atributo, r.medida, r.marca, r.modelo]);
    f.marca = r.marca; f.modelo = r.modelo;
  }
  const avisos = sinRespuesta ? [`La IA no respondió para ${sinRespuesta} productos: revisa su subcategoría y su nombre, o vuelve a proponer.`] : [];
  return { subcategorias, filas, avisos };
}
