// app/lib/compras-desglose-costo-core.ts
// «POR QUÉ EL COSTO NO ES IGUAL»: separa la diferencia entre el costo de un proyecto según los documentos de Obuma y el costo
// real de Licitank. Solo explica: no cambia ningún costo. Cada peso va a UNA causa; lo que no se puede demostrar queda «sin
// explicar» (nunca se fuerza a cero). Caso 3789-30-LE26: $3.071 = impuesto adicional $13.257 + redondeo $14 − gastos $10.200.
// El impuesto se reconoce por los datos tributarios de la factura, nunca por el texto de la línea.
import { parejasCompensadas } from './compras-gasto-proyecto-core';

/** Diferencia entre una OC y sus facturas que se toma como redondeo de precios. */
export const TOLERANCIA_REDONDEO = 20;

export interface DocObuma {
  folio: string; tipo: string; proveedorNombre: string | null;
  /** Con IVA y con signo (nota de crédito en negativo). */
  total: number;
  /** Lo que suma al gasto del proyecto, con signo. */
  neto?: number;
  observacion: string | null; anulada?: boolean;
  /** Impuesto adicional comprobado contra el total (con signo). 0 = no tiene · null = el total no calza · undefined = la copia no lo trae. */
  impuesto?: number | null;
  /** Parte de ese impuesto que Obuma marca «con crédito». */
  impuestoConCredito?: number;
}
export interface OcCosto {
  folio: string; proveedor: string | null; neto: number; propia?: boolean;
  /** Neto de unidades de la OC marcadas «no son de este negocio». */
  excluidoNeto?: number;
  facturas: { folio: string; total: number | null }[];
  /** Notas de crédito/débito que Licitank le asoció (ya descontadas de lo facturado). */
  notas: { tipo: string; folio: string }[];
}
export interface GastoCosto { descripcion: string; monto: number; garantia?: boolean }

export type ClaveConcepto = 'impuesto' | 'redondeo' | 'oc-sin-factura' | 'factura-fuera' | 'sin-cuenta' | 'unidades-ajenas' | 'orden-propia'
  | 'factura-sin-oc' | 'obuma-sin-registrar' | 'solo-licitank' | 'garantia';
export interface ConceptoCosto { clave: ClaveConcepto; texto: string; accion: string; monto: number; detalle: string[] }
export interface DesgloseCosto {
  obuma: number; licitank: number;
  conceptos: ConceptoCosto[];
  sinExplicar: { monto: number; detalle: string[] };
  alertas: string[];
  /** Órdenes que se pagaron con documentos del proyecto (no son diferencia). */
  emparejadas: { oc: string; proveedor: string | null; emisor: string | null; documentos: string[]; monto: number; /** El documento es del mismo proveedor de la orden: solo falta enlazarlo en Obuma. Si no, la pagó un tercero (agente de pagos). */ mismoProveedor: boolean }[];
  /** Motivo por el que el desglose no está completo; null = completo. */
  incompleto: string | null;
}

const TEXTOS: Record<ClaveConcepto, [string, string]> = {
  'impuesto': ['Impuesto adicional que Licitank suma y el proyecto no', 'Confirmar con el contador'],
  'redondeo': ['Redondeo entre órdenes, facturas y gastos', 'Nada'],
  'oc-sin-factura': ['Órdenes sin factura', 'Pedir la factura o enlazarla en Obuma'],
  'factura-fuera': ['Facturas de una orden que no están en el proyecto de Obuma', 'En Obuma, asignarlas al proyecto'],
  'sin-cuenta': ['Facturas sin cuenta contable (Obuma no las suma)', 'En Obuma, asignarles la cuenta'],
  'unidades-ajenas': ['Unidades de una orden que no son de este negocio', 'Nada si están bien marcadas'],
  'orden-propia': ['Órdenes propias que no están en Obuma', 'Nada si se compró por fuera de Obuma'],
  'factura-sin-oc': ['Documentos del proyecto que no cuelgan de ninguna orden', 'Enlazarlos a su orden en Obuma o registrar el gasto'],
  'obuma-sin-registrar': ['Gastos de Obuma sin registrar en Licitank', 'Registrar en «Gastos extra»'],
  'solo-licitank': ['Gastos de Licitank que no están en Obuma', 'Registrarlos en Obuma o revisar si sobran'],
  'garantia': ['Garantía que no está en los documentos del proyecto', 'Revisar en Obuma'],
};

const r0 = (n: number) => Math.round(n);
const clp = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(r0(n)).toLocaleString('es-CL')}`;
const netoDe = (d: DocObuma) => d.neto ?? d.total / 1.19;
const nombreSimple = (s: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const esGastoPropio = (d: DocObuma) => !d.proveedorNombre && (d.folio === '' || d.folio === '0');

/** Documentos de UN mismo emisor (hasta 3) cuya suma es el monto de la orden (±redondeo). Si hay más de una combinación posible, ninguna. */
export function pagoConDocumentos(monto: number, libres: DocObuma[]): DocObuma[] | null {
  if (r0(monto) <= 0) return null;
  const porEmisor = new Map<string, DocObuma[]>();
  for (const d of libres) {
    if (!d.proveedorNombre || d.anulada || d.tipo === '61' || netoDe(d) <= 0) continue;
    porEmisor.set(d.proveedorNombre, [...(porEmisor.get(d.proveedorNombre) ?? []), d]);
  }
  const encontradas: DocObuma[][] = [];
  const cerca = (suma: number) => Math.abs(suma - monto) <= TOLERANCIA_REDONDEO;
  for (const ds of porEmisor.values()) {
    for (let i = 0; i < ds.length; i++) {
      const a = netoDe(ds[i]);
      if (cerca(a)) encontradas.push([ds[i]]);
      for (let j = i + 1; j < ds.length; j++) {
        const b = a + netoDe(ds[j]);
        if (cerca(b)) encontradas.push([ds[i], ds[j]]);
        for (let k = j + 1; k < ds.length; k++) if (cerca(b + netoDe(ds[k]))) encontradas.push([ds[i], ds[j], ds[k]]);
      }
    }
  }
  return encontradas.length === 1 ? encontradas[0] : null;
}

export function desglosarCosto(e: {
  /** Gasto del proyecto según sus documentos. */
  obuma: number;
  /** Costo real de Licitank: OC + gastos extra que suman. */
  licitank: number;
  documentos: DocObuma[]; documentosTruncados?: boolean;
  ocs: OcCosto[]; gastos: GastoCosto[];
  /** Folios del proyecto sin cuenta contable. */
  foliosSinCuenta?: string[];
}): DesgloseCosto {
  const montos = new Map<ClaveConcepto, { monto: number; detalle: string[] }>();
  const anotar = (clave: ClaveConcepto, monto: number, detalle?: string) => {
    const c = montos.get(clave) ?? { monto: 0, detalle: [] };
    c.monto += monto; if (detalle) c.detalle.push(detalle);
    montos.set(clave, c);
  };
  const dudas: string[] = [];
  const alertas: string[] = [];
  let faltaImpuesto = false;
  const usados = new Set<DocObuma>();
  const sinFactura: { o: OcCosto; nombre: string }[] = [];
  const sinCuenta = new Set(e.foliosSinCuenta ?? []);

  // Factura y nota de crédito del mismo proveedor y monto suman cero, estén o no marcadas «anuladas» (los documentos de una OC vigente no se tocan).
  const parejas = parejasCompensadas(e.documentos.filter(d => !e.ocs.some(o => o.facturas.some(f => f.folio === d.folio) || o.notas.some(n => n.folio === d.folio))));
  for (const d of parejas) usados.add(d);
  const restoParejas = [...parejas].reduce((s, d) => s + netoDe(d), 0);
  if (r0(restoParejas)) anotar('redondeo', -restoParejas);

  const buscar = (folio: string, total: number | null) => e.documentos.find(d => !usados.has(d) && d.folio === folio && d.tipo !== '61' && !esGastoPropio(d)
    && (total == null || Math.abs(Math.abs(d.total) - Math.abs(total)) <= 2));

  for (const o of e.ocs) {
    const nombre = `OC ${o.folio}${o.proveedor ? ` · ${o.proveedor}` : ''}`;
    const docs: DocObuma[] = [];
    const fuera: string[] = [];
    for (const f of o.facturas) {
      const d = buscar(f.folio, f.total);
      if (d) { usados.add(d); docs.push(d); } else fuera.push(f.folio);
    }
    for (const n of o.notas) {
      const d = e.documentos.find(x => !usados.has(x) && x.tipo === n.tipo && x.folio === n.folio);
      if (d) { usados.add(d); docs.push(d); }
    }
    const facturado = docs.reduce((s, d) => s + netoDe(d), 0);
    const dif = o.neto - facturado;

    // Se decide al final: primero las órdenes con factura enlazada se quedan con sus documentos.
    if (!o.facturas.length && !docs.length) { sinFactura.push({ o, nombre }); continue; }
    if (fuera.length) {
      // Solo se atribuye entero cuando NINGUNA de sus facturas está en el proyecto; a medias no se sabe cuánto es de cada causa.
      if (!docs.length) {
        const clave: ClaveConcepto = o.propia ? 'orden-propia' : fuera.every(f => sinCuenta.has(f)) ? 'sin-cuenta' : 'factura-fuera';
        anotar(clave, o.neto, `${nombre}: factura ${fuera.join(', ')}`);
      } else dudas.push(`${nombre}: la factura ${fuera.join(', ')} no está en el proyecto (${clp(dif)} de diferencia)`);
      continue;
    }
    const sinDato = docs.some(d => d.impuesto === undefined);
    if (sinDato) faltaImpuesto = true;
    const impuesto = sinDato || docs.some(d => d.impuesto === null) ? null : docs.reduce((s, d) => s + (d.impuesto ?? 0), 0);

    if (Math.abs(dif) <= TOLERANCIA_REDONDEO) {
      anotar('redondeo', dif);
      if (impuesto != null && Math.abs(impuesto) > TOLERANCIA_REDONDEO) alertas.push(`${nombre}: su factura trae ${clp(impuesto)} de impuesto adicional que no está en la orden: ni Licitank ni el proyecto lo suman al costo. Confirmar con el contador.`);
    } else if (impuesto != null && Math.abs(impuesto) > TOLERANCIA_REDONDEO && Math.abs(dif - impuesto) <= TOLERANCIA_REDONDEO) {
      const credito = docs.reduce((s, d) => s + (d.impuestoConCredito ?? 0), 0);
      anotar('impuesto', impuesto, `${nombre}: factura ${docs.map(d => d.folio).join(', ')}, ${clp(impuesto)}${credito ? ` (Obuma marca ${clp(credito)} con crédito)` : ' (Obuma no lo marca con crédito)'}`);
      anotar('redondeo', dif - impuesto);
    } else if (o.excluidoNeto && Math.abs(dif + o.excluidoNeto) <= TOLERANCIA_REDONDEO) {
      anotar('unidades-ajenas', dif, `${nombre}: ${clp(o.excluidoNeto)}`);
    } else {
      dudas.push(`${nombre}: la orden suma ${clp(o.neto)} y sus documentos en el proyecto ${clp(facturado)}`);
    }
  }

  // Orden sin factura enlazada que SE PAGÓ con documentos del proyecto (compra internacional: el agente de pagos factura el giro, y las
  // facturas del proveedor extranjero no existen): se reconoce solo si UNA combinación de hasta 3 documentos de un mismo emisor suma la orden.
  const emparejadas: DesgloseCosto['emparejadas'] = [];
  for (const { o, nombre } of sinFactura) {
    const par = o.propia ? null : pagoConDocumentos(o.neto, e.documentos.filter(d => !usados.has(d)));
    if (par) {
      for (const d of par) usados.add(d);
      const dif = o.neto - par.reduce((s, d) => s + netoDe(d), 0);
      if (r0(dif)) anotar('redondeo', dif);
      emparejadas.push({ oc: o.folio, proveedor: o.proveedor, emisor: par[0].proveedorNombre, documentos: par.map(d => d.folio), monto: r0(o.neto),
        mismoProveedor: !!o.proveedor && nombreSimple(o.proveedor) === nombreSimple(par[0].proveedorNombre) });
    } else if (r0(o.neto)) anotar(o.propia ? 'orden-propia' : 'oc-sin-factura', o.neto, `${nombre}: ${clp(o.neto)}`);
  }

  // Cada gasto de Licitank tapa UN documento libre del proyecto del mismo monto (neto o con IVA).
  const libres = [...e.gastos].map(g => ({ ...g, usado: false }));
  const resto = e.documentos.filter(d => !usados.has(d));
  for (const d of [...resto.filter(esGastoPropio), ...resto.filter(d => !esGastoPropio(d))]) {
    const neto = netoDe(d);
    const par = d.tipo === '61' ? undefined
      : libres.find(g => !g.usado && Math.abs(g.monto - neto) <= 1) ?? libres.find(g => !g.usado && Math.abs(g.monto - d.total) <= 1);
    if (par) {
      par.usado = true;
      const dif = par.monto - neto;
      if (Math.abs(dif) <= TOLERANCIA_REDONDEO) anotar('redondeo', dif);
      else dudas.push(`«${par.descripcion}»: en Licitank ${clp(par.monto)} y el documento ${d.folio} suma ${clp(neto)} (parece registrado con IVA)`);
    } else if (esGastoPropio(d)) {
      anotar('obuma-sin-registrar', -neto, `${d.observacion || 'gasto propio'}: ${clp(neto)}`);
    } else {
      anotar('factura-sin-oc', -neto, `${d.tipo === '61' ? 'Nota de crédito' : 'Documento'} ${d.folio} ${d.proveedorNombre || ''}: ${clp(neto)}`);
    }
  }
  for (const g of libres) if (!g.usado) anotar(g.garantia ? 'garantia' : 'solo-licitank', g.monto, `${g.descripcion}: ${clp(g.monto)}`);

  const conceptos: ConceptoCosto[] = (Object.keys(TEXTOS) as ClaveConcepto[])
    .filter(k => montos.has(k) && r0(montos.get(k)!.monto) !== 0)
    .map(k => ({ clave: k, texto: TEXTOS[k][0], accion: TEXTOS[k][1], monto: r0(montos.get(k)!.monto), detalle: montos.get(k)!.detalle }));
  const explicado = conceptos.reduce((s, c) => s + c.monto, 0);
  let sinExplicar = r0(e.licitank) - r0(e.obuma) - explicado;
  // Los centavos que quedan al redondear cada concepto no son una diferencia.
  if (!dudas.length && Math.abs(sinExplicar) <= 2) {
    const red = conceptos.find(c => c.clave === 'redondeo');
    if (red) red.monto += sinExplicar;
    else if (sinExplicar) conceptos.push({ clave: 'redondeo', texto: TEXTOS.redondeo[0], accion: TEXTOS.redondeo[1], monto: sinExplicar, detalle: [] });
    sinExplicar = 0;
  }
  const incompleto = e.documentosTruncados ? 'El proyecto tiene más documentos de los que guarda la copia: no se puede separar la diferencia completa.'
    : faltaImpuesto ? 'La copia de Obuma todavía no trae el dato de los impuestos: pulsa «Actualizar» en Proyectos (Obuma).'
    : null;
  return { obuma: r0(e.obuma), licitank: r0(e.licitank), conceptos, sinExplicar: { monto: sinExplicar, detalle: dudas }, alertas, emparejadas, incompleto };
}
