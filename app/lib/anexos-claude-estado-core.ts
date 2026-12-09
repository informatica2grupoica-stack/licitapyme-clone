// app/lib/anexos-claude-estado-core.ts
// Estado de un negocio para el conector de Claude: en qué etapa está, si todavía se puede trabajar y qué falta.
// Puro (sin base de datos) para poder probarlo. La consulta vive en anexos-claude-mcp.ts.
import { getEstadoPipeline, normalizarEstado } from '@/app/lib/pipeline';

export interface EntradaEstado {
  etapa: string | null;
  cierre: Date | null;
  postuladaEn: Date | null;
  ahora: Date;
  encargado: string | null;
  empresaQuePostula: string | null;
  estadoMercadoPublico: string | null;
  /** El Auditor ya quedó congelado para quien consulta (ya se postuló y no es admin). */
  congelado: boolean;
  /** Pendientes de Pre-postulación; null = el negocio no usa el Auditor unificado. */
  causalesPrePostulacion: string[] | null;
}

export type Fase = 'en_preparacion' | 'postulada' | 'con_resultado' | 'descartada';

const CON_RESULTADO = ['ADJUDICADA', 'POSIBLE_ADJ', 'PERDIDA', 'REVOCADA', 'DESIERTA'];

export function faseDe(etapa: string | null): Fase {
  const e = normalizarEstado(etapa);
  if (e === 'DESCARTADA') return 'descartada';
  if (e === 'POSTULADA') return 'postulada';
  return CON_RESULTADO.includes(e) ? 'con_resultado' : 'en_preparacion';
}

export function armarEstado(x: EntradaEstado) {
  const etapa = normalizarEstado(x.etapa);
  const fase = faseDe(x.etapa);
  const yaPostulada = fase === 'postulada' || fase === 'con_resultado';
  const msParaCierre = x.cierre ? x.cierre.getTime() - x.ahora.getTime() : null;
  const cerro = msParaCierre !== null && msParaCierre <= 0;

  const falta: string[] = [];
  if (!x.empresaQuePostula) falta.push('Elegir en LICITANK la empresa que postula a esta licitación.');
  for (const c of x.causalesPrePostulacion ?? []) falta.push(c);

  const avisos: string[] = [];
  if (!x.cierre) avisos.push('La licitación no tiene fecha de cierre registrada.');
  else if (cerro && fase === 'en_preparacion') avisos.push('La fecha de cierre ya pasó y el negocio no figura postulado: revisar si se postuló fuera de LICITANK o si ya no corresponde.');
  if (fase === 'descartada') avisos.push('El negocio está descartado: no se prepara oferta.');
  if (yaPostulada) avisos.push('El negocio ya figura postulado en LICITANK (la oferta ya salió).');

  let puedeCrearAnexos = true;
  let motivo: string | null = null;
  if (x.congelado) { puedeCrearAnexos = false; motivo = 'Este negocio ya se postuló: no se pueden crear más anexos.'; }
  else if (fase === 'descartada') { puedeCrearAnexos = false; motivo = 'El negocio está descartado.'; }
  else if (!x.empresaQuePostula) { puedeCrearAnexos = false; motivo = 'Falta elegir la empresa que postula.'; }

  return {
    etapa,
    etapa_nombre: getEstadoPipeline(etapa)?.label ?? etapa,
    fase,
    ya_postulada: yaPostulada,
    postulada_en: x.postuladaEn ? x.postuladaEn.toISOString() : null,
    cierre: x.cierre ? x.cierre.toISOString() : null,
    cerro_el_plazo: cerro,
    horas_para_cierre: msParaCierre === null ? null : Math.round(msParaCierre / 3_600_000),
    encargado: x.encargado,
    empresa_que_postula: x.empresaQuePostula ?? 'sin elegir',
    estado_en_mercado_publico: x.estadoMercadoPublico,
    puede_crear_anexos: puedeCrearAnexos,
    motivo_si_no_puede: motivo,
    prepostulacion_activa: x.causalesPrePostulacion !== null,
    falta,
    avisos,
  };
}
