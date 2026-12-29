// CONCILIACIÓN (docs/memoria/bancos.md, 2026-12-28): ¿cada egreso del banco tiene orden de compra y factura?
// Regla del jefe: todo lo que salió de las cuentas sin respaldo es una desviación. Aquí solo se LEE y se clasifica: los pagos se siguen
// confirmando en «Pagos por OC» de cada licitación. Sin base de datos: lo usan el servidor, la pantalla y las pruebas.
import { comercioDe, destinatario, foliosDelAsunto, parecido, soloRut } from './banco-match-core';
import { TOLERANCIA_PAGO } from './compras-pagos-oc-core';

export type EstadoEgreso = 'SIN_OC' | 'POR_CONFIRMAR' | 'SIN_FACTURA' | 'NO_CUADRA' | 'RESPALDADO' | 'TRASPASO';

/** Cómo se llama y qué significa cada estado: un solo lugar para la pantalla. */
export const ESTADOS: Record<EstadoEgreso, { titulo: string; explica: string; color: string }> = {
  SIN_OC: { titulo: 'Sin orden de compra', explica: 'Salió plata y no se sabe qué orden pagó.', color: '#dc2626' },
  NO_CUADRA: { titulo: 'No cuadra', explica: 'Tiene orden y factura, pero el monto o el RUT no calzan.', color: '#ea580c' },
  SIN_FACTURA: { titulo: 'Falta la factura', explica: 'Se pagó la orden y la factura no ha llegado.', color: '#d97706' },
  POR_CONFIRMAR: { titulo: 'Pago sin confirmar', explica: 'La transferencia nombra la orden, pero nadie confirmó el pago.', color: '#0891b2' },
  RESPALDADO: { titulo: 'Con respaldo', explica: 'Pago confirmado, con orden y factura que calzan.', color: '#16a34a' },
  TRASPASO: { titulo: 'Entre empresas propias', explica: 'Plata que pasó a otra cuenta de la empresa. No cuenta como falta de respaldo.', color: '#64748b' },
};
export const ORDEN_ESTADOS = Object.keys(ESTADOS) as EstadoEgreso[];
export const NOMBRE_BANCO: Record<string, string> = { security: 'Banco Security', bancoestado: 'BancoEstado' };

export interface MovimientoGuardado {
  id: number; fecha: string; banco: string; descripcion: string; cargo: number; documento: string | null;
  pagoId: number | null; ocFolio: string | null; negocioId: number | null;
}
export interface FacturaDeOc { id: string; folio: string; fecha: string; total: number; /** Lo que vale descontando sus notas de crédito. */ vigente: number }
export interface OcConciliada {
  folio: string; proveedor: string | null; rut: string | null; fecha: string | null; total: number | null; anulada: boolean;
  licitacion: string | null; proyecto: string | null; negocioId: number | null; negocioNombre: string | null;
  facturas: FacturaDeOc[];
  /** Facturas del mismo proveedor y monto que también calzan con otra OC: no prueban nada hasta que alguien las asigne. */
  posibles: string[];
}
export interface Egreso {
  id: number; fecha: string; banco: string; monto: number; documento: string | null;
  aQuien: string; rut: string | null; asunto: string | null; bancoDestino: string | null; debito: boolean;
  /** Orden a la que pertenece (confirmada o nombrada en el asunto). null = sin orden. */
  oc: string | null;
  confirmado: boolean; estado: EstadoEgreso;
  /** Qué le falta o qué no calza, en palabras. Vacío = con respaldo. */
  falta: string[];
}

const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
export const facturado = (oc: OcConciliada) => oc.facturas.reduce((s, f) => s + f.vigente, 0);

/**
 * La lectura antigua de Security (transferencias sin RUT ni asunto) dejó filas que están dos veces: esa y su transferencia.
 * Se deja solo la transferencia, con el pago puesto si lo tenía. Sin gemela, la fila se conserva: nunca se esconde plata.
 */
export function sinRepetidos(movs: MovimientoGuardado[]): MovimientoGuardado[] {
  const esAntigua = (m: MovimientoGuardado) => /^TRANSFERENCIA /i.test(m.descripcion) && !/· RUT /.test(m.descripcion);
  const salida = movs.filter(m => !esAntigua(m)).map(m => ({ ...m }));
  for (const v of movs.filter(esAntigua)) {
    const desde = new Date(Date.parse(v.fecha) - 5 * 86_400_000).toISOString().slice(0, 10);
    const gemela = salida.find(m => (v.pagoId == null || m.pagoId == null) && /· RUT /.test(m.descripcion) && m.banco === v.banco && m.cargo === v.cargo && m.fecha >= desde && m.fecha <= v.fecha
      && parecido(destinatario(v.descripcion), destinatario(m.descripcion)) >= 0.5);
    if (gemela && v.pagoId == null) continue;
    if (gemela) Object.assign(gemela, { pagoId: v.pagoId, ocFolio: v.ocFolio, negocioId: v.negocioId });
    else salida.push({ ...v });
  }
  return salida;
}

/** OC de un movimiento: la confirmada; si no, la que nombra el asunto. */
export function foliosDe(m: MovimientoGuardado): string[] {
  return m.pagoId != null && m.ocFolio ? [m.ocFolio] : foliosDelAsunto(m.descripcion);
}

/** `propios`: RUT de las empresas del cliente. Lo que va a ellas sin nombrar una orden es un traspaso, no una compra. */
export function clasificar(movs: MovimientoGuardado[], ocs: Map<string, OcConciliada>, propios: Set<string> = new Set()): Egreso[] {
  // Lo pagado de cada OC suma todos sus movimientos, también los de otros meses.
  const pagado = new Map<string, number>();
  const deEsta = new Map(movs.map(m => [m.id, foliosDe(m)]));
  for (const m of movs) { const f = deEsta.get(m.id)!; if (f.length === 1) pagado.set(f[0], (pagado.get(f[0]) ?? 0) + m.cargo); }

  return movs.map(m => {
    const folios = deEsta.get(m.id)!;
    const conocidos = folios.filter(f => ocs.has(f));
    const oc = conocidos.length ? ocs.get(conocidos[0])! : null;
    const comercio = comercioDe(m.descripcion) ?? /^COMPRA\s+(.+)$/i.exec(m.descripcion)?.[1] ?? null;   // Security las escribe «COMPRA <comercio>»
    const rut = soloRut(/· RUT (\w+)/.exec(m.descripcion)?.[1]) || null;
    const confirmado = m.pagoId != null;
    const falta: string[] = [];
    let noCuadra = false;
    const traspaso = !folios.length && !confirmado && rut != null && propios.has(rut);
    if (traspaso) { /* no le falta nada */ } else if (!oc) {
      falta.push(folios.length ? `Nombra la OC ${folios.join(', ')}, que no está en la copia de Obuma` : comercio != null ? 'Compra con débito: falta su orden o su boleta' : 'El asunto no dice qué orden se pagó');
    } else {
      if (!confirmado) falta.push('Nadie ha confirmado este pago');
      if (conocidos.length > 1) falta.push(`Nombra ${conocidos.length} órdenes: ${conocidos.join(', ')}`);
      if (oc.anulada) { noCuadra = true; falta.push('La orden está anulada'); }
      if (rut && oc.rut && rut !== soloRut(oc.rut)) { noCuadra = true; falta.push('El RUT al que se pagó no es el del proveedor'); }
      const conFactura = facturado(oc), total = pagado.get(oc.folio) ?? 0;
      if (conFactura <= 0) falta.push(oc.posibles.length ? `Sin factura asignada (podría ser la ${oc.posibles.slice(0, 3).join(', ')})` : 'No ha llegado la factura');
      else if (total - conFactura > TOLERANCIA_PAGO) { noCuadra = true; falta.push(`Se pagó ${plata(total - conFactura)} más que lo facturado`); }
      if (oc.total != null && oc.total > 0 && total - oc.total > TOLERANCIA_PAGO) { noCuadra = true; falta.push(`Se pagó ${plata(total - oc.total)} más que la orden`); }
    }
    const estado: EstadoEgreso = traspaso ? 'TRASPASO' : !oc ? 'SIN_OC' : !confirmado ? 'POR_CONFIRMAR' : noCuadra ? 'NO_CUADRA' : facturado(oc) <= 0 ? 'SIN_FACTURA' : 'RESPALDADO';
    return {
      id: m.id, fecha: m.fecha, banco: m.banco, monto: m.cargo, documento: m.documento,
      aQuien: comercio ?? destinatario(m.descripcion) ?? m.descripcion, rut, asunto: /· Asunto:\s*(.*)$/.exec(m.descripcion)?.[1]?.trim() || null,
      bancoDestino: /^TRANSFERENCIA A (.+?) PARA /i.exec(m.descripcion)?.[1] ?? null, debito: comercio != null,
      oc: oc?.folio ?? null, confirmado, estado, falta,
    };
  });
}

/** total = conRespaldo + sinRespaldo + traspasos. */
export interface Resumen { total: number; traspasos: number; conRespaldo: number; sinRespaldo: number; porEstado: Record<EstadoEgreso, { n: number; monto: number }> }
export function resumir(egresos: Egreso[]): Resumen {
  const porEstado = Object.fromEntries(ORDEN_ESTADOS.map(e => [e, { n: 0, monto: 0 }])) as Resumen['porEstado'];
  let total = 0;
  for (const e of egresos) { porEstado[e.estado].n++; porEstado[e.estado].monto += e.monto; total += e.monto; }
  const conRespaldo = porEstado.RESPALDADO.monto, traspasos = porEstado.TRASPASO.monto;
  return { total, traspasos, conRespaldo, sinRespaldo: total - conRespaldo - traspasos, porEstado };
}

export interface GrupoLicitacion {
  clave: string; tipo: 'LICITACION' | 'PROYECTO' | 'OC_SUELTA' | 'SIN_OC' | 'TRASPASO';
  titulo: string; nombre: string | null; negocioId: number | null;
  ordenes: { oc: OcConciliada; egresos: Egreso[]; pagado: number }[];
  /** Pagos sin orden: solo en los grupos SIN_OC y TRASPASO. */
  sueltos: Egreso[];
  resumen: Resumen;
}

/** Junta los egresos por licitación → orden. Lo que no tiene orden queda en su propio grupo: nunca se esconde. */
export function agrupar(egresos: Egreso[], ocs: Map<string, OcConciliada>): GrupoLicitacion[] {
  const grupos = new Map<string, { base: Omit<GrupoLicitacion, 'ordenes' | 'sueltos' | 'resumen'>; egresos: Egreso[] }>();
  for (const e of egresos) {
    const oc = e.oc ? ocs.get(e.oc) : undefined;
    const base: Omit<GrupoLicitacion, 'ordenes' | 'sueltos' | 'resumen'> = e.estado === 'TRASPASO'
      ? { clave: 'TRASPASO', tipo: 'TRASPASO', titulo: 'Entre empresas propias', nombre: 'Plata que pasó de una cuenta de la empresa a otra', negocioId: null }
      : !oc
      ? { clave: 'SIN_OC', tipo: 'SIN_OC', titulo: 'Sin licitación conocida', nombre: 'Pagos que no dicen a qué orden pertenecen', negocioId: null }
      : oc.licitacion ? { clave: oc.licitacion, tipo: 'LICITACION', titulo: oc.licitacion, nombre: oc.negocioNombre, negocioId: oc.negocioId }
        : oc.proyecto ? { clave: oc.proyecto, tipo: 'PROYECTO', titulo: `Proyecto ${oc.proyecto}`, nombre: 'La orden no dice qué licitación es', negocioId: oc.negocioId }
          : { clave: 'OC_SUELTA', tipo: 'OC_SUELTA', titulo: 'Órdenes sin licitación', nombre: 'Compras generales de la empresa', negocioId: null };
    const g = grupos.get(base.clave) ?? { base, egresos: [] };
    if (g.base.negocioId == null && base.negocioId != null) g.base = base;
    g.egresos.push(e);
    grupos.set(base.clave, g);
  }
  return [...grupos.values()].map(({ base, egresos: suyos }) => {
    const porOc = new Map<string, Egreso[]>();
    for (const e of suyos) if (e.oc) porOc.set(e.oc, [...(porOc.get(e.oc) ?? []), e]);
    return {
      ...base,
      ordenes: [...porOc].map(([folio, l]) => ({ oc: ocs.get(folio)!, egresos: l, pagado: l.reduce((s, e) => s + e.monto, 0) })).sort((a, b) => b.pagado - a.pagado),
      sueltos: suyos.filter(e => !e.oc), resumen: resumir(suyos),
    };
  }).sort((a, b) => b.resumen.sinRespaldo - a.resumen.sinRespaldo || b.resumen.total - a.resumen.total);
}
