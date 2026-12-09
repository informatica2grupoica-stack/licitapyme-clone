// app/lib/anexos-claude-historial-core.ts
// Historial de resultados para el conector de Claude: qué ganamos y perdimos, ante quién, dónde y a qué precio.
// Puro: reutiliza el cálculo de «Competencia» (competencia-core), así el conector y la pantalla dicen lo mismo.
import {
  calcularCompetencia, calcularMercado, esResuelta, resultadoDe, universoResuelto, claveProveedor,
  type NegocioComp, type AdjComp,
} from '@/app/lib/competencia-core';

export type NegocioHistorial = NegocioComp & { id: number; monto_ofertado?: number };
export type AdjuntosPorCodigo = Record<string, (AdjComp & { urlActa?: string | null; tipoAdjudicacion?: number | null }) | null>;

const redondear = (n: number | null | undefined, d = 1) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const pct = (x: number | null) => (x == null ? null : redondear(x * 100));

export interface OpcionesHistorial { organismo?: string; limite?: number }

/** Panorama: efectividad, quién nos ganó, dónde perdemos y las últimas licitaciones resueltas. */
export function armarHistorial(todas: NegocioHistorial[], adj: AdjuntosPorCodigo, op: OpcionesHistorial = {}) {
  const limite = Math.min(Math.max(Math.trunc(op.limite ?? 10) || 10, 1), 30);
  const filtro = (op.organismo || '').trim().toLowerCase();
  const universo = universoResuelto(todas).filter(n => !filtro || (n.licitacion_organismo || '').toLowerCase().includes(filtro));
  const { resumen, competidores, porEmpresa } = calcularCompetencia(universo, adj);
  const { organismos, productos } = calcularMercado(universo, adj);

  const resueltas = universo.filter(n => esResuelta(n, adj[n.licitacion_codigo]));
  const recientes = resueltas
    .map(n => ({ n, a: adj[n.licitacion_codigo] ?? null }))
    .sort((x, y) => (Date.parse(y.a?.fechaAdjudicacion || '') || 0) - (Date.parse(x.a?.fechaAdjudicacion || '') || 0))
    .slice(0, limite)
    .map(({ n, a }) => ({
      codigo: n.licitacion_codigo, nombre: n.licitacion_nombre ?? null, organismo: n.licitacion_organismo ?? null, empresa: n.empresa_nombre ?? null,
      resultado: resultadoDe(n, a), fecha_adjudicacion: a?.fechaAdjudicacion ?? null, oferentes: a?.adjudicacion?.numeroOferentes ?? null,
      monto_ofertado: n.monto_ofertado ?? null, monto_adjudicado_total: a?.montoAdjudicadoTotal ?? null,
    }));

  return {
    filtro_organismo: op.organismo?.trim() || null,
    resumen: {
      resueltas: resumen.resueltas, ganadas: resumen.ganadas, perdidas: resumen.perdidas, efectividad_pct: pct(resumen.efectividad),
      monto_ganado: redondear(resumen.montoGanado, 0), perdidas_con_detalle_del_acta: resumen.perdidasConDetalle, perdidas_sin_detalle: resumen.perdidasSinDetalle,
      competidores_distintos: resumen.competidoresDistintos, monto_adjudicado_a_terceros: redondear(resumen.montoAdjudicadoATerceros, 0),
      oferentes_por_licitacion_mediana: resumen.oferentesMediana,
    },
    por_empresa_que_postula: porEmpresa.slice(0, limite).map(e => ({ empresa: e.empresa, ganadas: e.ganadas, perdidas: e.perdidas, efectividad_pct: pct(e.efectividad), monto_ganado: redondear(e.montoGanado, 0) })),
    competidores_que_nos_ganaron: competidores.slice(0, limite).map(c => ({
      nombre: c.nombre, rut: c.rut, licitaciones_que_nos_ganaron: c.licitaciones, monto: redondear(c.monto, 0),
      licitaciones: c.detalle.slice(0, 5).map(d => ({ codigo: d.codigo, organismo: d.organismo, lineas_ganadas: d.lineas, de: d.lineasTotal })),
    })),
    organismos: organismos.slice(0, limite).map(o => ({
      organismo: o.organismo, ganadas: o.ganadas, perdidas: o.perdidas, efectividad_pct: pct(o.efectividad),
      monto_perdido: redondear(o.montoPerdido, 0), oferentes_mediana: o.oferentesMediana,
    })),
    productos_donde_perdemos: productos.slice(0, limite).map(p => ({
      producto: p.producto, lineas: p.lineas, licitaciones: p.licitaciones, monto: redondear(p.monto, 0),
      precio_unitario_mediano_ganador: redondear(p.precioMediano, 0), precio_min: redondear(p.precioMin, 0), precio_max: redondear(p.precioMax, 0),
      quien_se_lo_llevo: p.topProveedores,
    })),
    ultimas_resueltas: recientes,
    nota: 'Resultado según el acta de Mercado Público cuando está completa. «Perdidas sin detalle» no traen las líneas del acta, por eso no entran al ranking de competidores.',
  };
}

/** Una licitación: nuestro resultado, quién ganó cada línea y a qué precio (para entender por qué se ganó o se perdió). */
export function armarDetalleResultado(n: NegocioHistorial, a: AdjuntosPorCodigo[string]) {
  const resuelta = esResuelta(n, a);
  const lineas = (a?.lineasAdjudicadas ?? []).map(l => ({
    producto: l.producto ?? l.descripcion ?? null, cantidad: l.cantidad ?? null, unidad: l.unidad ?? null,
    proveedor: l.proveedor ?? l.rutProveedor ?? null, rut: l.rutProveedor ?? null,
    precio_unitario_adjudicado: l.montoUnitario, es_nuestra: !!l.esNuestra,
  }));
  const deTerceros = (a?.lineasAdjudicadas ?? []).filter(l => !l.esNuestra && claveProveedor(l));
  const montoTerceros = deTerceros.reduce((s, l) => s + (Number(l.montoUnitario) || 0) * (Number(l.cantidad) || 1), 0);
  const ofertado = n.monto_ofertado && n.monto_ofertado > 0 ? n.monto_ofertado : null;
  // Comparar nuestro monto con lo adjudicado solo es honesto cuando es una sola línea y la perdimos: con varias líneas no sabemos a
  // cuáles ofertamos (2730-133-LE26 mostraba «22,9 % más barato» comparando contra el total de 3 líneas) y con adjudicación parcial se mezclan.
  const unaLinea = (a?.lineasAdjudicadas ?? []).length === 1;
  const perdimosTodo = resuelta && resultadoDe(n, a) === 'perdida' && !(a?.lineasAdjudicadas ?? []).some(l => l.esNuestra);
  const diferencia = perdimosTodo && unaLinea && ofertado && montoTerceros > 0 ? ((ofertado - montoTerceros) / montoTerceros) * 100 : null;

  return {
    codigo: n.licitacion_codigo, nombre: n.licitacion_nombre ?? null, organismo: n.licitacion_organismo ?? null, empresa_que_postulo: n.empresa_nombre ?? null,
    resuelta,
    resultado: resuelta ? resultadoDe(n, a) : null,
    estado_en_licitank: n.estado_pipeline,
    fecha_adjudicacion: a?.fechaAdjudicacion ?? null,
    oferentes: a?.adjudicacion?.numeroOferentes ?? null,
    tipo_adjudicacion: a?.tipoAdjudicacion === 1 ? 'por línea' : a?.tipoAdjudicacion === 2 ? 'total' : null,
    nuestro_monto_ofertado: ofertado, monto_adjudicado_total: a?.montoAdjudicadoTotal ?? null, monto_nuestro_adjudicado: a?.montoNuestro ?? null,
    nuestro_precio_vs_adjudicado_pct: redondear(diferencia),
    lineas_adjudicadas: lineas,
    acta: a?.urlActa ?? null,
    nota: !resuelta
      ? 'Todavía no hay resultado: el acta de adjudicación no está publicada o aún no se lee en LICITANK.'
      : diferencia == null ? 'La comparación de precio solo se calcula cuando se perdió una licitación de UNA sola línea y hay monto ofertado; con varias líneas compara línea por línea con "lineas_adjudicadas" y tus precios del costeo.'
        : 'Positivo = nuestra oferta fue más cara que lo adjudicado. Si es negativo (más barata) y perdimos, el criterio decisivo no fue el precio. Verifica que ambos montos estén en la misma base (neto o con IVA).',
  };
}
