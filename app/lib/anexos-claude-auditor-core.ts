// app/lib/anexos-claude-auditor-core.ts
// Resumen del Auditor / Pre-postulación de un negocio para el conector de Claude.
// Puro: parte de lo que ya armó la pantalla (PrePostulacionDTO). No entrega marca ni modelo del producto: la regla del conector
// es que eso solo lo escribe el Auditor aprobado, nunca Claude.
import type { PrePostulacionDTO } from '@/app/lib/auditor-prepostulacion';
import { itemAbierto, itemVigente, materiaLegible } from '@/app/lib/auditor-prepostulacion-core';

const MAX_CAUSALES = 40, MAX_COMPROMISOS = 30;
const corto = (t: string, n = 300) => (t.length > n ? `${t.slice(0, n)}…` : t);

export function resumenAuditor(dto: PrePostulacionDTO) {
  const causalesAbiertas = dto.certificado.lineas.flatMap(l => l.causales).filter(c => c.estado !== 'CUMPLIDA');
  const abiertos = dto.items.filter(itemAbierto);
  const vigentes = dto.items.filter(itemVigente);
  const docsFaltan = dto.documentosOferta.filter(d => d.documentos.length === 0 && d.estado !== 'APROBADO');
  const lineaDe = new Map(dto.lineas.map(l => [l.filaId, l.item]));

  // Sin opciones en el Auditor no hay nada revisado: «limpio» sería un falso OK. El candado tampoco aplica (la app no lo exige).
  const sinAuditor = !dto.activo;
  return {
    usa_auditor: dto.activo,
    ...(sinAuditor ? { aviso: 'El Auditor todavía no se usa en este negocio: no hay opciones de producto aprobadas ni nada revisado. Esto NO significa que cumpla; significa que no se ha evaluado.' } : {}),
    lineas: dto.lineas.map(l => ({
      linea: l.item, detalle: corto(l.detalle, 160), ofertada: !l.noOfertada, motivo_si_no_se_oferta: l.motivoNoOfertada,
      tiene_opcion_aprobada: l.opcionAprobadaId != null, proveedor: l.proveedor,
      compromisos_revisados: l.revisada, error_en_la_revision: l.errorRevision,
    })),
    admisibilidad: {
      limpia: sinAuditor ? null : dto.certificado.limpio, cumplidas: dto.certificado.cumplidas, no_cumplen: dto.certificado.noCumplidas, pendientes: dto.certificado.pendientes,
      causales_abiertas: causalesAbiertas.slice(0, MAX_CAUSALES).map(c => ({
        linea: c.linea, exigencia: corto(c.causal), estado: c.estado === 'NO_CUMPLIDA' ? 'NO CUMPLE' : 'PENDIENTE',
        motivo_pendiente: c.motivoPendiente, como_cerrarla: c.rutaCierre, fuente_en_bases: c.fuente,
      })),
      hay_mas_causales: Math.max(0, causalesAbiertas.length - MAX_CAUSALES),
    },
    compromisos_tecnico_administrativos: {
      confirmados: vigentes.filter(i => i.confirmado).length, abiertos: abiertos.length, no_aplica: vigentes.filter(i => i.noAplica).length,
      abiertos_detalle: abiertos.slice(0, MAX_COMPROMISOS).map(i => ({
        linea: i.filaId ? (lineaDe.get(i.filaId) ?? null) : null, materia: materiaLegible(i.materia), exigen_las_bases: corto(i.exigeBaseLiteral), nos_comprometemos_a: corto(i.seCompromete),
        criticidad: i.criticidad,
      })),
    },
    documentos_de_la_oferta: dto.documentosOferta.map(d => ({
      bloque: d.bloque, documento: d.titulo, criticidad: d.criticidad, estado: d.estado, archivos_cargados: d.documentos.length,
    })),
    documentos_sin_archivo: docsFaltan.map(d => d.titulo),
    candado: {
      puede_generar_anexos: sinAuditor ? null : dto.candado.puedeGenerarAnexos,
      pendientes: dto.candado.causales.map(c => ({ que: c.descripcion, como_resolverlo: c.rutaDesbloqueo })),
      alertas: dto.candado.alertas.map(a => ({ nivel: a.nivel, texto: a.texto, veces: a.veces ?? 1 })),
    },
    costos_asociados: dto.costosAsociados,
  };
}
