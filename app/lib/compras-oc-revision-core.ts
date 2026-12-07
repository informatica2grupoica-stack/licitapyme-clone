// REVISAR LAS OC ANTES DE EMITIRLAS — reglas PURAS de qué entra en cada orden y qué la frena. El servidor vuelve a exigirlas al emitir
// (crearOrdenCompraParaProveedor); aquí sirven para decirlo antes de apretar el botón.

export interface ItemRevision {
  productoId: number; descripcion: string; obumaProductoId: string | null; obumaCodigoComercial: string | null;
  aprobado?: boolean; estadoLinea?: 'APROBADA' | 'RECHAZADA' | 'SIN_DECIDIR' | null; compraRapida?: boolean; enOcObuma?: boolean; avisoCantidad?: string;
}
export interface TarjetaRevision { items: ItemRevision[]; ocRealObuma?: unknown; posibleDuplicadoObuma?: unknown }

/** Lo que entra en la orden si nadie toca nada: lo aprobado que hoy se puede emitir; si Obuma ya tiene una OC parcial, solo lo que le falta. */
export function idsPorDefecto(p: TarjetaRevision, { compuertasOk, deCotizacion }: { compuertasOk: boolean; deCotizacion: boolean }): number[] {
  const soloFalta = !!p.ocRealObuma && p.items.some(x => x.enOcObuma === false);
  return p.items.filter(it => it.aprobado !== false && it.estadoLinea !== 'RECHAZADA'
    && (compuertasOk || it.compraRapida || (deCotizacion && it.estadoLinea === 'APROBADA'))
    && !(soloFalta && it.enOcObuma !== false)).map(it => it.productoId);
}

/** ¿Lo marcado repite algo que la OC de Obuma ya trae? Si solo va lo que a esa OC le falta, no es duplicado. */
export function repiteOcDeObuma(p: TarjetaRevision, ids: number[]): boolean {
  return !!p.ocRealObuma && !(ids.length > 0 && ids.every(id => p.items.find(it => it.productoId === id)?.enOcObuma === false));
}

export type EstadoProveedor = 'cargando' | 'existe' | 'no_existe' | 'sin_rut' | 'error';

export interface DatosOrden {
  formaPagoId: string; fechaEntrega: string; metodoDespacho: string;
  incluirFlete: boolean; flete: number | null; internacional: boolean; monedaId: string; tipoCambio: number;
  confirmaDuplicado: boolean;
}

/** Todo lo que impide emitir esta orden, en el orden en que conviene resolverlo. Vacío = lista para emitir. */
export function frenosOc(p: TarjetaRevision, ids: number[], d: DatosOrden, ctx: {
  proyectoOk: boolean; compuertasOk: boolean; deCotizacion: boolean; motivoCotizacion: string | null; proveedor: EstadoProveedor;
}): string[] {
  const marcados = p.items.filter(it => ids.includes(it.productoId));
  const sinSku = marcados.filter(it => !it.obumaProductoId && !it.obumaCodigoComercial).length;
  const f: string[] = [];
  if (!ctx.proyectoOk) f.push('Falta vincular el proyecto de Obuma');
  if (!marcados.length) f.push('No hay productos marcados');
  else if (ctx.deCotizacion) { if (ctx.motivoCotizacion) f.push(ctx.motivoCotizacion); }
  else if (!ctx.compuertasOk && !marcados.every(it => it.compraRapida)) f.push('Falta aprobar la compra y el margen');
  if (sinSku) f.push(sinSku === 1 ? 'Falta el SKU de 1 producto' : `Falta el SKU de ${sinSku} productos`);
  if (ctx.proveedor === 'sin_rut') f.push('Falta el RUT del proveedor');
  if (ctx.proveedor === 'no_existe') f.push('El proveedor no está en Obuma');
  if (ctx.proveedor === 'error') f.push('No se pudo consultar el proveedor en Obuma');
  if (ctx.proveedor === 'cargando') f.push('Buscando el proveedor en Obuma');
  if (marcados.some(it => it.avisoCantidad)) f.push('Hay una cantidad que no cuadra con la cotización');
  if (!d.formaPagoId) f.push('Falta la forma de pago');
  if (!d.fechaEntrega) f.push('Falta la fecha de entrega');
  if (!d.metodoDespacho) f.push('Falta el método de despacho');
  if (d.incluirFlete && !(d.flete! > 0)) f.push('Falta el monto del flete');
  if (d.internacional && (!d.monedaId || !(d.tipoCambio > 0))) f.push('Falta la moneda o el tipo de cambio');
  if (marcados.length && (p.posibleDuplicadoObuma || repiteOcDeObuma(p, ids)) && !d.confirmaDuplicado) f.push('Revisa la posible orden repetida');
  return f;
}

const plano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '');

/** Obuma guarda la forma de pago como texto: se busca su ID en la lista del selector. */
export function formaPagoPorNombre(formas: Array<{ id: string; nombre: string }>, nombre: string | null | undefined): string {
  return nombre ? formas.find(f => plano(f.nombre) === plano(nombre))?.id ?? '' : '';
}
