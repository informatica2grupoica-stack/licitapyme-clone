// app/lib/compras-resumen-comparativo.ts
// ¿LO QUE SE COSTEÓ, LO QUE SE PLANEÓ COMPRAR EN LICITANK Y LO QUE SE COMPRÓ DE VERDAD EN OBUMA
// COINCIDEN? Junta, por producto, las cuatro fuentes del proyecto (todo NETO):
//   venta (lo ganado) · costeo (lo que costeó el asistente) · plan (escenario de compra elegido en
//   Licitank) · Obuma (OC reales hechas directo + sus facturas). Solo lee de base; no llama a Obuma.
import { listarProductosCompra } from '@/app/lib/compras';
import { costeadoPorProducto } from '@/app/lib/compras-auditoria-cotizacion';
import { resumenGastosCompra } from '@/app/lib/compras-oc-obuma';
import { emparejarPlanConObuma } from '@/app/lib/compras-sku-obuma';
import { netoDeCompra, esOcDeGarantia } from '@/app/lib/obuma-compras';
import { listarProyectosObuma, type DocumentoDelProyecto } from '@/app/lib/compras-proyectos-obuma';
import { textoAvisoLectura } from '@/app/lib/compras-copia-obuma-core';
import { facturasSueltasDeProveedores } from '@/app/lib/obuma-facturas-sueltas';
import { asociarNotasAOc, type NotaDeOc } from '@/app/lib/compras-notas-factura';
import { parejasCompensadas } from '@/app/lib/compras-gasto-proyecto-core';
import { desglosarCosto, pagoConDocumentos, type DesgloseCosto } from '@/app/lib/compras-desglose-costo-core';
import { listarGastos } from '@/app/lib/compras-gastos';
import { listarOcPropias } from '@/app/lib/compras-oc-propia';
import pool from '@/app/lib/db';

export interface FilaComparativa {
  productoId: number; producto: string; cantidad: number;
  ventaUnit: number | null; ventaNeto: number | null;
  costeoUnit: number | null; costeoNeto: number | null;
  planProveedor: string | null; planUnit: number | null; planNeto: number | null;
  obumaProveedor: string | null; obumaOc: string | null; obumaEstado: string | null; obumaSku: string | null;
  obumaUnit: number | null; obumaNeto: number | null;
  /** Unidades que dice la línea de la OC (puede no ser la cantidad del producto: Obuma 4 u., Licitank 1). */
  obumaCantidad?: number | null;
  /** La OC de Obuma es de un proveedor distinto al del plan de compra. */
  otroProveedor: boolean;
  /** Lo comprado viene de una OC propia (Comercial MP, emitida en Licitank, no pasa por Obuma). */
  ocPropia?: boolean;
}
export interface FilaPorOc {
  ocFolio: string; proveedor: string | null; estado: string | null;
  planNeto: number | null; obumaNeto: number; /** Neto de las facturas de la OC, ya con sus notas de crédito (restan) y de débito (suman). */ facturadoNeto: number; facturas: number;
  /** Notas de crédito/débito del proyecto de Obuma asociadas a esta OC (ya incluidas en facturadoNeto). */
  notas?: NotaDeOc[];
  ocPropia?: boolean;
  /** OC interna a una empresa del grupo: neto que es solo respaldo (los productos ya tienen OC externa) y no suma. */
  respaldoInternoNeto?: number;
  /** Solo para mostrar: neto y factura reales de esa OC interna (obumaNeto y facturadoNeto ya descuentan el respaldo y es lo que suma). */
  internoNeto?: number; internoFacturadoNeto?: number; internoFacturaFolio?: string | null;
  /** OC externa (ej. NINGBO) cuyo producto ya está respaldado por una OC interna del grupo con factura: no se pide factura aparte. */
  cubiertaPorInterna?: { ocFolio: string; facturaFolio: string | null };
  /** N° de DIN (declaración de ingreso, importación) enlazada a la OC: no es factura. */
  din?: string[];
  /** Compra internacional: la OC se «factura» con una DIN y la pagan documentos del proyecto (agente de pagos); estos son su «facturado». */
  pagadaCon?: { documentos: string[]; emisor: string | null };
}
/** Cuadre entre lo que dice el PROYECTO en Obuma y lo que cuenta Licitank (todo con IVA, tal como lo muestra Obuma). */
export interface DiferenciaCuadre {
  concepto: string;
  /** Con signo: + = Obuma tiene ese monto de MÁS que Licitank; − = de menos (una nota de crédito). */
  monto: number;
  /** Un gasto propio de Obuma (horas extras, retiros…) que debería estar en «Gastos extra». */
  gastoPropio?: { descripcion: string; categoria: string };
}
export interface CuadreLado {
  obumaCantidad: number; obumaTotal: number; licitankCantidad: number; licitankTotal: number;
  diferencias: DiferenciaCuadre[]; sinExplicar: number;
}
export interface CuadreObuma {
  proyectoFolio: number | null; proyectoNombre: string | null;
  oc: CuadreLado; facturas: CuadreLado;
  /** Facturas que Licitank no suma y que en Obuma NO están contabilizadas en el proyecto (solo mal enlazadas en una OC). */
  soloEnOc: string[];
  /** Facturas anuladas que se compensan con su nota de crédito (informativo). */
  compensadas: string[];
  /** Folios del proyecto sin cuenta contable: Obuma no los suma. */
  sinCuenta: string[];
  /** DIN (declaración de ingreso de una importación) del proyecto: Obuma no las suma, no se pide cuenta. */
  declaracionesIngreso: string[];
  cuadra: boolean;
  /** Por qué el costo de Licitank no es igual al de los documentos del proyecto (neto). */
  costo: DesgloseCosto;
}

export interface ResumenComparativo {
  /** null = este negocio no tiene un Proyecto identificable en Obuma. */
  cuadre: CuadreObuma | null;
  filas: FilaComparativa[];
  /** Líneas de OC de Obuma que no son un producto del plan (transporte, extras). */
  lineasSinPlan: { ocFolio: string; proveedor: string | null; producto: string; sku: string | null; cantidad: number | null; neto: number | null }[];
  porOc: FilaPorOc[];
  /** Gastos extra del negocio (módulo «Gastos extra»: flete cobrado aparte, puesta en marcha…). Solo los en CLP suman. */
  gastosExtra: { id: number; categoria: string; descripcion: string; monto: number; moneda: string; fecha: string | null; origen: 'licitank' | 'obuma'; /** Folio de la OC de Obuma que ya contiene este gasto: se muestra pero NO suma al costo (ya está en las OC). */ enOc?: string }[];
  totales: { venta: number; /** Lo que paga el cliente: su OC de Mercado Público (neto) o, si no hay, la suma del costeo. */ ventaGanada: number; costeo: number; plan: number; obumaOc: number; facturado: number; gastosExtra: number; margenRealNeto: number; margenRealPct: number | null };
  avisos: string[];
  /** false = la mayoría de los productos no tiene costeo propio (kit): la comparación con el costeo es solo por el total. */
  comparaPorProducto: boolean;
  /** OC cuya factura quedó anulada por nota de crédito y sin factura nueva: no suman al costo (compras-oc-sin-efecto-core.ts). */
  ocsSinEfecto: { oc: string; proveedor: string | null; neto: number; notas: string[] }[];
  /** La última lectura de Obuma falló. incompleta = no hay copia anterior completa: no se cuadra. */
  lecturaObuma: { texto: string; incompleta: boolean } | null;
}

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const corto = (s: string) => s.replace(/\s+/g, ' ').trim().split(' - ')[0].slice(0, 70);
const r0 = (n: number) => Math.round(n);
const nombreSimple = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** true/false si se pueden comparar los dos nombres; null si falta alguno. */
const mismoNombre = (a: string | null | undefined, b: string | null | undefined): boolean | null =>
  a && b ? nombreSimple(a) === nombreSimple(b) : null;

export async function resumenComparativoCompra(negocioId: number): Promise<ResumenComparativo> {
  const [productos, costeo, emp, gastos, gastosRows, propiasTodas, ocCliente] = await Promise.all([
    listarProductosCompra(negocioId),
    costeadoPorProducto(negocioId).catch(() => ({} as Record<number, number | null>)),
    emparejarPlanConObuma(negocioId),
    resumenGastosCompra(negocioId, null),
    listarGastos(negocioId).catch(() => []),
    listarOcPropias(negocioId).catch(() => []),
    pool.query(`SELECT oc_total_neto, oc_codigo_mp FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId])
      .then(([r]: any) => r[0] ?? null).catch(() => null),
  ]);
  // OC propias vigentes (Comercial MP): lo que se compró por fuera de Obuma. 979: la vacuolavadora salía «sin OC en Obuma».
  const propias = propiasTodas.filter(o => o.estado !== 'ANULADA');
  const propiaDe = new Map<number, { folio: string; proveedor: string; estado: string; codigo: string | null; cantidad: number; neto: number }>();
  for (const o of propias) for (const it of o.items) {
    if (it.productoId == null) continue;
    const prev = propiaDe.get(it.productoId);
    propiaDe.set(it.productoId, {
      folio: prev ? `${prev.folio}, ${o.folio}` : o.folio, proveedor: o.proveedor.nombre, estado: o.estado, codigo: it.codigo,
      cantidad: (prev?.cantidad ?? 0) + it.cantidad, neto: (prev?.neto ?? 0) + it.cantidad * it.precio,
    });
  }
  const vigentes = productos.filter(p => !['RENUNCIADO', 'NO_ADJUDICADA'].includes(p.subestado));
  const parDe = new Map(emp.pares.map(p => [p.item.productoId, p]));
  const planDe = new Map<number, { grupo: string; unit: number; neto: number }>();
  for (const p of emp.pares) planDe.set(p.item.productoId, { grupo: p.grupo.proveedorNombre, unit: p.item.precioUnitario, neto: p.item.subtotal });
  for (const p of emp.planSinOc) planDe.set(p.item.productoId, { grupo: p.grupo.proveedorNombre, unit: p.item.precioUnitario, neto: p.item.subtotal });

  const filas: FilaComparativa[] = vigentes.map(p => {
    const cant = p.cantidad ?? 0;
    const par = parDe.get(p.id); const plan = planDe.get(p.id);
    const cUnit = costeo[p.id] ?? null;
    const obumaUnit = par?.linea.precio ?? null;
    const pr = !par ? propiaDe.get(p.id) : undefined;
    if (pr) {
      return {
        productoId: p.id, producto: corto(p.descripcion), cantidad: cant,
        ventaUnit: p.montoUnitario, ventaNeto: p.montoUnitario != null ? r0(cant * p.montoUnitario) : null,
        costeoUnit: cUnit, costeoNeto: cUnit != null ? r0(cant * cUnit) : null,
        planProveedor: plan?.grupo ?? null, planUnit: plan?.unit ?? null, planNeto: plan ? r0(plan.neto) : null,
        obumaProveedor: pr.proveedor, obumaOc: pr.folio, obumaEstado: pr.estado, obumaSku: pr.codigo,
        obumaUnit: pr.cantidad > 0 ? r0(pr.neto / pr.cantidad) : null, obumaNeto: r0(pr.neto),
        otroProveedor: !!plan && plan.grupo !== pr.proveedor, ocPropia: true,
      };
    }
    return {
      productoId: p.id, producto: corto(p.descripcion), cantidad: cant,
      ventaUnit: p.montoUnitario, ventaNeto: p.montoUnitario != null ? r0(cant * p.montoUnitario) : null,
      costeoUnit: cUnit, costeoNeto: cUnit != null ? r0(cant * cUnit) : null,
      planProveedor: plan?.grupo ?? null, planUnit: plan?.unit ?? null, planNeto: plan ? r0(plan.neto) : null,
      obumaProveedor: par?.oc.proveedorRazonSocial ?? null, obumaOc: par ? (par.oc.folio || par.oc.compraOcId) : null,
      obumaEstado: par?.oc.estado ?? null, obumaSku: par?.linea.codigoComercial ?? null,
      obumaCantidad: par ? (par.linea.cantidadNegocio ?? par.linea.cantidad ?? null) : null,
      obumaUnit,obumaNeto: par?.linea.cantidadNegocio != null && obumaUnit != null ? r0(par.linea.cantidadNegocio * obumaUnit)
        : par?.linea.subtotal != null ? r0(par.linea.subtotal) : (obumaUnit != null ? r0(cant * obumaUnit) : null),
      // Mismo nombre = mismo proveedor aunque Obuma lo tenga creado dos veces (NINGBO «SinRut» y 55.555.555-5 en 4152-22-LE26).
      otroProveedor: !!par && !par.exacto && mismoNombre(par.oc.proveedorRazonSocial, plan?.grupo) === false,
    };
  });

  // La OC de una garantía (boleta de fiel cumplimiento) no es una compra de productos: se muestra como gasto del proyecto.
  const ocGarantia = emp.ocs.filter(esOcDeGarantia);
  const esGarantia = (folio: string) => ocGarantia.some(o => (o.folio || o.compraOcId) === folio);

  const lineasSinPlan = emp.lineasSinPlan.filter(({ oc }) => !esGarantia(oc.folio || oc.compraOcId)).map(({ oc, linea }) => ({
    ocFolio: oc.folio || oc.compraOcId, proveedor: oc.proveedorRazonSocial, producto: linea.descripcion.replace(/\s+/g, ' ').trim(),
    sku: linea.codigoComercial ?? null, cantidad: linea.cantidad, neto: linea.subtotal != null ? r0(linea.subtotal) : null,
  }));

  const planPorOc = new Map<string, number>();
  for (const p of emp.pares) { const k = p.oc.folio || p.oc.compraOcId; planPorOc.set(k, (planPorOc.get(k) || 0) + p.item.subtotal); }
  const porOc: FilaPorOc[] = emp.ocs.filter(oc => !esOcDeGarantia(oc)).map(oc => {
    const folio = oc.folio || oc.compraOcId;
    const fs = gastos.facturas.detalle.filter(f => f.ocFolio === folio);
    return {
      ocFolio: folio, proveedor: oc.proveedorRazonSocial, estado: oc.estado,
      planNeto: planPorOc.has(folio) ? r0(planPorOc.get(folio)!) : null,
      obumaNeto: netoDeCompra(oc),
      facturadoNeto: r0(fs.reduce((s, f) => s + (f.neto ?? (f.total || 0) / 1.19), 0)), facturas: fs.length, din: oc.din,
    };
  });
  // OC interna (empresa del grupo) por productos que ya tienen OC externa: se muestra, pero su respaldo no suma al costo ni al facturado.
  const respaldo = propias.length ? await (await import('@/app/lib/compras-oc-propia-respaldo')).netoRespaldoInterno(negocioId, propias) : new Map<string, number>();
  for (const o of propias) {
    const resp = respaldo.get(o.folio) ?? 0;
    const facNeto = o.factura ? r0(o.factura.neto ?? (o.factura.total != null ? o.factura.total / 1.19 : 0)) : 0;
    porOc.push({
      ocFolio: o.folio, proveedor: o.proveedor.nombre, estado: o.estado, planNeto: null, obumaNeto: r0(o.neto - resp),
      facturadoNeto: o.neto > 0 ? r0(facNeto * (1 - resp / o.neto)) : facNeto, facturas: o.factura ? 1 : 0, ocPropia: true,
      ...(resp > 0 ? { respaldoInternoNeto: resp, internoNeto: r0(o.neto), internoFacturadoNeto: facNeto, internoFacturaFolio: o.factura?.folio ?? null } : {}),
    });
  }
  // Productos cuya compra pasó por una OC interna del grupo (Comercial MP → Claro): el proveedor de la OC externa es el de Claro, no un cambio
  // de proveedor, y su factura es la interna (4152-22-LE26, 30-nov-2026).
  const cubiertos = new Map<number, { ocFolio: string; facturaFolio: string | null }>();
  for (const o of propias) if ((respaldo.get(o.folio) ?? 0) > 0 && o.factura)
    for (const it of o.items) if (it.productoId != null && parDe.has(it.productoId)) cubiertos.set(it.productoId, { ocFolio: o.folio, facturaFolio: o.factura.folio });
  for (const f of filas) if (cubiertos.has(f.productoId)) f.otroProveedor = false;
  for (const p of emp.pares) {
    const c = cubiertos.get(p.item.productoId);
    const fila = c && porOc.find(x => !x.ocPropia && x.ocFolio === (p.oc.folio || p.oc.compraOcId));
    if (fila && c) fila.cubiertaPorInterna = c;
  }

  const pagoDocs = new Map<string, DocumentoDelProyecto[]>();
  // Notas de crédito/débito del proyecto de Obuma: una factura anulada o corregida no puede seguir contando entera como «facturado».
  try {
    const { proyectos, meta } = await listarProyectosObuma();
    const documentos = meta.incompleta ? [] : proyectos.find(p => p.negociosCoincidentes.some(n => n.negocioId === negocioId))?.documentos ?? [];
    const notasPorOc = asociarNotasAOc(documentos, porOc.map(o => ({
      folio: o.ocFolio, proveedor: o.proveedor, ocPropia: o.ocPropia,
      facturasNeto: gastos.facturas.detalle.filter(f => f.ocFolio === o.ocFolio).map(f => r0(f.neto ?? (f.total || 0) / 1.19)),
      facturasFolios: gastos.facturas.detalle.filter(f => f.ocFolio === o.ocFolio).map(f => `${f.folio}`),
    })),await facturasSueltasDeProveedores(emp.ocs.map(oc => ({ proveedor: oc.proveedorRazonSocial, rut: oc.proveedorRut, facturasFolios: oc.facturas.map(f => f.folioDte) }))));
    for (const o of porOc) {
      const notas = notasPorOc.get(o.ocFolio);
      if (!notas?.length) continue;
      o.notas = notas;
      o.facturadoNeto += notas.reduce((s, n) => s + n.neto, 0);
    }
    // Compra internacional: la OC no trae factura sino una DIN. Lo que la paga son documentos del proyecto (agente de pagos, exentos) que juntos
    // suman la orden: se reconocen solo si UNA combinación de hasta 3 documentos de un mismo emisor calza (compras-desglose-costo-core.ts).
    const yaEnlazadas = new Set(gastos.facturas.detalle.map(f => `${f.folio}`));
    for (const o of porOc) {
      if (o.ocPropia || o.facturas > 0 || !o.din?.length) continue;
      const ocupados = new Set([...pagoDocs.values()].flat().map(x => `${x.tipo}#${x.folio}#${Math.round(x.total)}`));
      const par = pagoConDocumentos(o.obumaNeto, documentos.filter(d => !ocupados.has(`${d.tipo}#${d.folio}#${Math.round(d.total)}`) && !yaEnlazadas.has(d.folio)));
      if (!par) continue;
      pagoDocs.set(o.ocFolio, par as DocumentoDelProyecto[]);
      o.facturas = par.length;
      o.facturadoNeto = Math.round(par.reduce((s, d) => s + (d.neto ?? d.total / 1.19), 0));
      o.pagadaCon = { documentos: par.map(d => d.folio), emisor: par[0].proveedorNombre };
    }
  } catch { /* sin snapshot de Obuma: se muestra lo facturado sin notas */ }

  const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
  const venta = sum(filas.map(f => f.ventaNeto));
  const costeoTot = sum(filas.map(f => f.costeoNeto));
  const planTot = sum(filas.map(f => f.planNeto));
  const obumaOc = sum(porOc.map(o => o.obumaNeto));
  const facturado = sum(porOc.map(o => o.facturadoNeto));
  const gastosExtra: ResumenComparativo['gastosExtra'] = [
    ...gastosRows.map(g => ({ id: g.id, categoria: g.categoriaEtiqueta || 'Sin categoría', descripcion: g.descripcion, monto: g.monto, moneda: g.moneda, fecha: g.fechaGasto, origen: 'licitank' as const,
      // Gasto enlazado a una OC de Obuma que ya cuenta en `obumaOc` (combustible, transporte): se muestra, no se suma otra vez (margen de 2736-44-LE26 bajaba $225.070).
      ...(g.ocObumaFolio && porOc.some(o => !o.ocPropia && o.ocFolio === g.ocObumaFolio) ? { enOc: g.ocObumaFolio } : {}) })),
    ...ocGarantia.map(o => ({ id: -Number(o.compraOcId), categoria: 'Garantía de fiel cumplimiento', descripcion: `OC ${o.folio || o.compraOcId} · ${o.proveedorRazonSocial || 'Obuma'} (exenta de IVA)`, monto: netoDeCompra(o), moneda: 'CLP', fecha: o.fechaIngreso ? new Date(o.fechaIngreso as unknown as string).toISOString().slice(0, 10) : null, origen: 'obuma' as const })),
  ];
  const gastosExtraClp = gastosExtra.filter(g => g.moneda === 'CLP' && !g.enOc).reduce((s, g) => s + g.monto, 0);
  const costoReal = obumaOc + gastosExtraClp;
  // La venta por producto sale del costeo; lo que de verdad paga el cliente es su OC de Mercado Público. El margen real se calcula
  // sobre esa OC cuando existe (el mismo número que usa la aprobación del margen), no sobre la suma del costeo.
  const ventaOc = ocCliente?.oc_total_neto != null && Number(ocCliente.oc_total_neto) > 0 ? Number(ocCliente.oc_total_neto) : null;
  const ventaGanada = ventaOc ?? venta;
  const totales = {
    venta, ventaGanada, costeo: costeoTot, plan: planTot, obumaOc, facturado, gastosExtra: r0(gastosExtraClp),
    margenRealNeto: ventaGanada - costoReal, margenRealPct: ventaGanada > 0 ? Math.round(((ventaGanada - costoReal) / ventaGanada) * 1000) / 10 : null,
  };

  const avisos: string[] = [];
  // Si no calzan, los números por producto están mal (979: costeo $34.680.000 contra OC del cliente $40.560.000; la línea 2 valía la
  // mitad en el costeo).
  // Sin costeo digital (venta $0 en todo) no hay nada que «no calce»: se dice una vez y se usa la OC del cliente (4152-22-LE26, 13-nov-2026).
  const sinCosteo = venta === 0 && filas.every(f => f.ventaNeto == null);
  if (sinCosteo) {
    if (ventaOc) avisos.push(`Este negocio no tiene costeo digital: la venta se toma de la OC del cliente (${clp(ventaOc)} neto) y el costo, de las OC.`);
  } else if (ventaOc != null && ventaOc > 0 && Math.abs(ventaOc - venta) > 1) {
    avisos.push(`La venta del costeo (${clp(venta)}) no calza con la OC del cliente${ocCliente?.oc_codigo_mp ? ` ${ocCliente.oc_codigo_mp}` : ''} (${clp(ventaOc)} neto): diferencia de ${clp(Math.abs(ventaOc - venta))}. Revisa los precios de venta del costeo; el margen real depende de eso.`);
  }
  const sinVenta = sinCosteo ? [] : filas.filter(f => f.ventaNeto == null);
  if (sinVenta.length) avisos.push(`${sinVenta.length} producto(s) sin precio de venta en el costeo (no suman a la venta): ${sinVenta.map(f => f.producto).join(', ')}.`);
  const sinOc = filas.filter(f => !f.obumaOc);
  if (sinOc.length) avisos.push(`${sinOc.length} producto(s) de la cotización elegida no tienen OC (ni en Obuma ni propia): ${sinOc.map(f => f.producto).join(', ')}.`);
  const otro = filas.filter(f => f.otroProveedor);
  if (otro.length) avisos.push(`${otro.length} producto(s) se compraron a un proveedor distinto al de la cotización elegida: ${otro.map(f => `${f.producto} (cotización ${f.planProveedor}, Obuma ${f.obumaProveedor})`).join('; ')}.`);
  // Una OC en $0 (p. ej. la garantía de seriedad de FINFAST) no es una compra: no necesita factura.
  const sinFactura = porOc.filter(o => o.facturas === 0 && o.obumaNeto > 0 && !o.din?.length && !o.cubiertaPorInterna);
  const anuladas = porOc.filter(o => o.notas?.length && o.obumaNeto > 0 && Math.abs(o.facturadoNeto) <= 2);
  if (gastos.ocsSinEfecto.length) avisos.push(`${gastos.ocsSinEfecto.length} OC sin efecto (su factura quedó anulada por una nota de crédito y no hay factura nueva, así que no suman al costo): ${gastos.ocsSinEfecto.map(o => `OC ${o.folio} ${o.proveedor || ''} (${clp(o.neto)})`).join('; ')}. Si el proveedor va a volver a facturar, enlaza la factura nueva a la OC en Obuma y vuelve a contar sola.`);
  if (anuladas.length) avisos.push(`${anuladas.length} OC con la factura anulada por nota de crédito y sin factura nueva: ${anuladas.map(o => `OC ${o.ocFolio} ${o.proveedor || ''}`).join('; ')}.`);
  if (sinFactura.length) avisos.push(`${sinFactura.length} OC sin factura todavía: ${sinFactura.map(o => `OC ${o.ocFolio} ${o.proveedor || ''} (${o.estado || '—'})`).join('; ')}.`);
  if (gastos.facturas.descartadas.length) avisos.push(`${gastos.facturas.descartadas.length} factura(s) no se suman por estar mal enlazadas o duplicadas en Obuma (ver el recuadro de arriba).`);
  // Si solo algunos productos tienen costeo, se compara solo lo comprado de esos (el costeo no incluye fletes ni extras de otras líneas).
  const todosConCosteo = filas.length > 0 && filas.every(f => f.costeoNeto != null);
  // Cuando la mayoría de los productos no tiene costeo propio (kit: el costeo va en la línea del set y las piezas se compran sueltas),
  // comparar producto por producto da ahorros falsos (3789-30-LE26: «−88 %» en la Unidad Podológica): se compara solo el total.
  const comparaPorProducto = filas.filter(f => f.costeoNeto == null).length <= filas.filter(f => f.costeoNeto != null).length;
  const compradoComparable = todosConCosteo || !comparaPorProducto ? costoReal : sum(filas.filter(f => f.costeoNeto != null).map(f => f.obumaNeto));
  if (costeoTot > 0 && compradoComparable > costeoTot) avisos.push(`Lo comprado (${clp(compradoComparable)}${todosConCosteo || !comparaPorProducto ? ' entre OC de Obuma y gastos extra' : ' de los productos costeados'}) supera lo costeado (${clp(costeoTot)}).`);
  const garantiasManuales = gastosExtra.filter(g => g.origen === 'licitank' && /garant[ií]a|boleta|p[oó]liza/i.test(`${g.categoria} ${g.descripcion}`));
  if (garantiasManuales.length && ocGarantia.length) avisos.push('La garantía aparece dos veces: una OC en Obuma y un gasto cargado a mano. Deja solo una para no contarla doble.');
  if (gastosExtra.some(g => /flete|transporte|despacho/i.test(`${g.categoria} ${g.descripcion}`)) && lineasSinPlan.some(l => /transporte|flete|despacho/i.test(l.producto)))
    avisos.push('Hay un flete en Gastos extra y también una línea de transporte en una OC de Obuma: revisa que no sea el mismo gasto contado dos veces.');
  if (totales.margenRealPct != null && totales.margenRealPct < 20) avisos.push(`El margen real con lo comprado hasta ahora es ${totales.margenRealPct}% (piso del 20%).`);

  // ── Cuadre con el proyecto de Obuma ──
  let cuadre: CuadreObuma | null = null;
  let lecturaObuma: ResumenComparativo['lecturaObuma'] = null;
  try {
    const { proyectos, meta } = await listarProyectosObuma();
    const texto = textoAvisoLectura(meta);
    if (texto) lecturaObuma = { texto: meta.incompleta ? `No se puede cuadrar. ${texto}` : texto, incompleta: !!meta.incompleta };
    // Con datos incompletos no se cuadra: saldrían diferencias falsas y hasta un «Cuadra».
    const proy = meta.incompleta ? undefined : proyectos.find(p => p.negociosCoincidentes.some(n => n.negocioId === negocioId));
    if (proy) {
      const vigentes = emp.ocs;                                   // sin anuladas
      const licOcTotal = Math.round(vigentes.reduce((s, o) => s + (o.total ?? 0), 0));
      const anuladas = proy.ocs.filter(o => /anulad/i.test(o.estado || ''));
      const ocDif: DiferenciaCuadre[] = anuladas.map(o => ({ concepto: `OC ${o.folio} ${o.proveedorNombre || ''} — ANULADA en Obuma, no es gasto`, monto: Math.round(o.total) }));
      // OC vigente que Obuma tiene en este proyecto pero que es de OTRA licitación (su referencia/licitación en la OC es otra): Obuma la enlazó mal.
      const foliosVigentes = new Set(vigentes.map(o => String(o.folio || o.compraOcId)));
      const ajenas = proy.ocs.filter(o => !/anulad/i.test(o.estado || '') && !foliosVigentes.has(String(o.folio)));
      if (ajenas.length) {
        const [[neg]]: any = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]);
        const [filas]: any = await pool.query(`SELECT folio, licitacion_codigo FROM obuma_compras WHERE folio IN (${ajenas.map(() => '?').join(',')})`, ajenas.map(o => String(o.folio)));
        const codigoDe = new Map<string, string | null>((filas as any[]).map(r => [String(r.folio), r.licitacion_codigo ?? null]));
        for (const o of ajenas) {
          const cod = codigoDe.get(String(o.folio));
          if (cod && neg?.licitacion_codigo && cod !== neg.licitacion_codigo) ocDif.push({ concepto: `OC ${o.folio} ${o.proveedorNombre || ''} — es de otra licitación (${cod}): Obuma la tiene en este proyecto por error, no es gasto de este negocio`, monto: Math.round(o.total) });
        }
      }
      // Unidades de una OC marcadas «no son de este negocio» (stock u otro uso, migration-184): Obuma las suma, Licitank no. Explicadas, no «sin explicar»
      // (4152-22-LE26: OC 3811 con 2 rodillos + repuestos, se usa 1 rodillo → +$3.641.845 salía «sin explicar», 13-nov-2026).
      for (const o of vigentes) if (o.excluidoNeto) ocDif.push({ concepto: `OC ${o.folio || o.compraOcId} ${o.proveedorRazonSocial || ''} — unidades que no son de este negocio (stock u otro uso, marcadas en «Para este negocio»)`, monto: Math.round((o.totalOriginal ?? 0) - (o.total ?? 0)) });
      // Al revés: OC que Licitank liga a este negocio (la referencia nombra la licitación) pero que en Obuma NO están en el centro de costo de
      // este proyecto: Obuma no las cuenta aquí. Caso 708 / proyecto #201 (sin centro de costo) con la OC 4026 guardada en el centro de otro proyecto.
      if (!proy.ocsTruncadas) {
        const enProyecto = new Set(proy.ocs.map(o => String(o.folio)));
        const enOtroCentro = new Map((proy.ocEnOtroCentro?.ocs ?? []).map(o => [String(o.folio), o]));
        for (const o of vigentes) {
          const folio = String(o.folio || o.compraOcId);
          if (enProyecto.has(folio)) continue;
          const otro = enOtroCentro.get(folio);
          const donde = otro
            ? (otro.centroNombre ? `está en Obuma en el centro de costo «${otro.centroNombre}» de otro proyecto` : 'está en Obuma sin centro de costo, no asignada a ningún proyecto')
            : (proy.centros.length === 0 ? 'el proyecto de Obuma no tiene centro de costo' : 'en Obuma no está en el centro de costo de este proyecto');
          ocDif.push({ concepto: `OC ${folio} ${o.proveedorRazonSocial || ''} — ${donde}: Obuma no la cuenta aquí; se corrige en Obuma`, monto: -Math.round(o.total ?? 0) });
        }
      }
      // OC «sin efecto»: Obuma aún la tiene en el proyecto como orden, pero su factura quedó anulada y no es gasto (se descuenta de lo que cuenta Obuma).
      for (const o of gastos.ocsSinEfecto) ocDif.push({ concepto: `OC ${o.folio} ${o.proveedor || ''} — sin efecto: su factura quedó anulada por la nota de crédito N° ${o.notas.join(', ') || '—'}; Obuma sigue mostrándola como orden pero no es gasto`, monto: o.total });
      const ocSin = Math.round(proy.totalGastado - ocDif.reduce((s, d) => s + d.monto, 0) - licOcTotal);

      // Facturas: se compara documento a documento lo que Obuma contabilizó en el centro de costo del proyecto.
      // Solo las facturas de Obuma: las de OC propias (dteId vacío) no existen en el proyecto de Obuma y descuadrarían.
      const facObuma = gastos.facturas.detalle.filter(f => !!f.dteId);
      const licFacTotal = Math.round(facObuma.reduce((s, f) => s + (f.total || 0), 0));
      const enLicitank = new Set(facObuma.map(f => `${f.folio}`));
      const descartada = new Map(gastos.facturas.descartadas.map(f => [`${f.folio}`, f]));
      const facDif: DiferenciaCuadre[] = [];
      const foliosObuma = new Set<string>();
      // Factura anulada que Licitank no tiene + su nota de crédito: juntas suman cero, no son diferencia.
      // Las notas de crédito siempre pueden compensar (Obuma suele enlazarlas a la OC como si fueran una factura); las facturas, solo las que ninguna OC vigente tiene.
      const parejas = parejasCompensadas(proy.documentos.filter(d => d.tipo === '61' || !enLicitank.has(d.folio)));
      const compensadas = [...parejas].filter(d => d.tipo !== '61').map(d => `La factura ${d.folio} ${d.proveedorNombre || ''} está anulada y la compensa su nota de crédito: juntas suman $0.`);
      const sinCuentaTodos = proy.documentosSinSumar ?? [];
      // La DIN no suma al proyecto en Obuma: se informa aparte y no se pide cuenta contable.
      const declaracionesIngreso = sinCuentaTodos.filter(d => d.tipo === '914').map(d => d.folio);
      const sinCuenta = new Set(sinCuentaTodos.filter(d => d.tipo !== '914').map(d => d.folio));
      // Cada gasto ya anotado en «Gastos extra» tapa UN gasto propio de Obuma del mismo monto: no se vuelve a ofrecer registrarlo.
      const anotados = gastosRows.filter(g => g.moneda === 'CLP').map(g => ({ monto: g.monto, usado: false }));
      // Primero los gastos propios (sin documento): que un gasto registrado no se lo lleve una factura del mismo monto.
      for (const d of [...proy.documentos.filter(x => !x.proveedorNombre), ...proy.documentos.filter(x => !!x.proveedorNombre)]) {
        foliosObuma.add(d.folio);
        if (parejas.has(d)) continue;
        const monto = Math.round(d.total);
        const quien = d.proveedorNombre || '';
        if (d.tipo === '61') { facDif.push({ concepto: `Nota de crédito ${d.folio} ${quien} — resta en Obuma`, monto }); continue; }
        if (!d.proveedorNombre && (d.folio === '' || d.folio === '0')) {
          const obs = d.observacion || 'gasto propio';
          const ya = anotados.find(g => !g.usado && Math.abs(g.monto - monto) <= 1);
          if (ya) { ya.usado = true; facDif.push({ concepto: `Gasto propio en Obuma: ${obs} — ya está en Gastos extra`, monto }); continue; }
          facDif.push({ concepto: `Gasto propio en Obuma: ${obs}`, monto, gastoPropio: { descripcion: obs, categoria: /horas?\s*extra/i.test(obs) ? 'Horas extras' : /retiro|entrega|flete|transporte/i.test(obs) ? 'Flete / transporte' : '' } });
          continue;
        }
        // La copia de proyectos se lee dos veces (JSON distinto en cada lectura): se compara por documento, no por objeto.
        const oPaga = [...pagoDocs].find(([, ds]) => ds.some(x => x.folio === d.folio && x.tipo === d.tipo && Math.round(x.total) === Math.round(d.total)));
        if (oPaga) { facDif.push({ concepto: `Documento ${d.folio} ${quien} — paga la OC ${oPaga[0]} (compra internacional: esa OC se factura con una DIN)`, monto }); continue; }
        if (enLicitank.has(d.folio)) continue;
        const desc = descartada.get(d.folio);
        const ya = desc ? undefined : anotados.find(g => !g.usado && (Math.abs(g.monto - Math.round(d.neto ?? d.total / 1.19)) <= 1 || Math.abs(g.monto - monto) <= 1));
        if (ya) { ya.usado = true; facDif.push({ concepto: `Factura ${d.folio} ${quien} — ya está en Gastos extra`, monto }); continue; }
        facDif.push({ concepto: desc ? `Factura ${d.folio} ${quien} — ${desc.motivo}` : `Factura ${d.folio} ${quien} — está en el proyecto pero no cuelga de ninguna OC`, monto });
      }
      // Facturas que Licitank tiene enlazadas a una OC de este negocio pero que en Obuma NO están contabilizadas en el centro de costo del proyecto.
      if (!proy.documentosTruncados) {
        for (const fa of facObuma) {
          if (foliosObuma.has(`${fa.folio}`)) continue;
          const motivo = sinCuenta.has(`${fa.folio}`)
            ? 'en Obuma no tiene cuenta contable, por eso no suma al proyecto: asígnale la cuenta en Obuma'
            : 'Licitank la tiene enlazada a la OC, pero en Obuma NO está contabilizada en el centro de costo de este proyecto';
          facDif.push({ concepto: `Factura ${fa.folio} ${fa.proveedor || ''}${fa.ocFolio ? ` (de la OC ${fa.ocFolio})` : ''} — ${motivo}`, monto: -Math.round(fa.total || 0) });
        }
      }
      const soloEnOc = gastos.facturas.descartadas.filter(f => !foliosObuma.has(`${f.folio}`)).map(f => `Factura ${f.folio} ${f.proveedor || ''} (${clp(f.total ?? 0)}): en Obuma NO está contabilizada en este proyecto; solo aparece enlazada a una OC por error. ${f.motivo}`);
      const facSin = Math.round(proy.totalFacturado - facDif.reduce((s, d) => s + d.monto, 0) - licFacTotal);
      const excluido = new Map(emp.ocs.map(o => [String(o.folio || o.compraOcId), o.excluidoNeto]));
      const costo = desglosarCosto({
        obuma: proy.documentosNeto ?? 0, licitank: costoReal,
        documentos: proy.documentos, documentosTruncados: proy.documentosTruncados,
        ocs: porOc.map(o => ({
          folio: o.ocFolio, proveedor: o.proveedor, neto: o.obumaNeto, propia: o.ocPropia,
          excluidoNeto: o.ocPropia ? 0 : excluido.get(o.ocFolio),
          facturas: gastos.facturas.detalle.filter(f => f.ocFolio === o.ocFolio).map(f => ({ folio: `${f.folio}`, total: f.total })),
          notas: o.notas ?? [],
        })),
        // Los mismos gastos extra que suman al costo (los que ya van dentro de una OC o están en otra moneda no).
        gastos: gastosExtra.filter(g => g.moneda === 'CLP' && !g.enOc).map(g => ({ descripcion: g.descripcion, monto: g.monto, garantia: g.origen === 'obuma' })),
        foliosSinCuenta: [...sinCuenta],
      });
      cuadre = {
        costo,
        proyectoFolio: proy.folio, proyectoNombre: proy.nombre,
        oc: { obumaCantidad: proy.cantidadOc, obumaTotal: Math.round(proy.totalGastado), licitankCantidad: vigentes.length, licitankTotal: licOcTotal, diferencias: ocDif, sinExplicar: ocSin },
        facturas: { obumaCantidad: proy.cantidadFacturas, obumaTotal: Math.round(proy.totalFacturado), licitankCantidad: facObuma.length, licitankTotal: licFacTotal, diferencias: facDif, sinExplicar: facSin },
        soloEnOc, compensadas, sinCuenta: [...sinCuenta], declaracionesIngreso, cuadra: Math.abs(ocSin) <= 2 && Math.abs(facSin) <= 2,
      };
    }
  } catch { /* Obuma/snapshot no disponible: el comparativo sigue sin el cuadre */ }

  return { cuadre, filas, lineasSinPlan, porOc, gastosExtra, totales, avisos, comparaPorProducto, lecturaObuma, ocsSinEfecto: gastos.ocsSinEfecto.map(o => ({ oc: o.folio, proveedor: o.proveedor, neto: o.neto, notas: o.notas })) };
}
