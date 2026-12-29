// app/lib/anexos-pauta.ts
// Reúne lo aprobado (Auditor, Pre-postulación, viabilidad) y arma la pauta para los anexos. Reglas: anexos-pauta-core.ts. Sin IA.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { armarPauta, type PautaAnexos } from '@/app/lib/anexos-pauta-core';
import { armarPanelAuditorCompartido } from '@/app/lib/auditor-opciones';
import { armarPrePostulacion } from '@/app/lib/auditor-prepostulacion';
import { extraccionesPorIds } from '@/app/lib/auditor-lector';
import { leerInforme } from '@/app/lib/auditor-tecnico-v2';

/** Quien llama ya comprobó que el negocio es de la empresa de la persona. */
export async function pautaDelNegocio(negocioId: number, codigo: string): Promise<PautaAnexos> {
  const [panel, informe, [comerciales]] = await Promise.all([
    armarPanelAuditorCompartido(negocioId, codigo), leerInforme(codigo, negocioId),
    pool.query<RowDataPacket[]>(`SELECT titulo, valor_texto FROM checklist_comercial WHERE negocio_id = ? AND bloque = 'COMERCIAL' AND estado = 'APROBADO'`, [negocioId]),
  ]);
  const aprobadas = panel.lineas.filter(l => !l.noOfertada).flatMap(l => l.opciones.filter(o => o.estado === 'aprobada'));
  const idsDe = (o: typeof aprobadas[number]) => o.respaldos.filter(r => r.vigente && r.extraccionId != null).map(r => r.extraccionId!);
  const [prepost, exts] = await Promise.all([
    // Sin la Pre-postulación habilitada la pauta sale igual, con lo del Auditor.
    armarPrePostulacion(negocioId, codigo, panel).catch(e => { console.warn('[anexos-pauta] pre-postulación:', String(e).slice(0, 200)); return null; }),
    extraccionesPorIds(aprobadas.flatMap(idsDe)),
  ]);
  const generales = (informe?.productos?.requisitos_generales ?? []) as Array<{ producto?: string; texto?: string }>;
  return armarPauta({
    panel, prepost, maximo: informe?.plazos?.plazo_entrega,
    comerciales: comerciales.map(c => ({ titulo: String(c.titulo ?? ''), valorTexto: c.valor_texto })),
    exigencias: generales.map(g => g.texto ?? '').filter(Boolean),
    textos: new Map(aprobadas.map(o => [o.id, idsDe(o).map(i => exts.get(i)?.data?.texto ?? '').join('\n')])),
  });
}
