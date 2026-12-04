// app/lib/anexos-total-costeo.ts
// Guardarraíl del anexo económico, usado al generar un anexo (a mano o con Claude).
import pool from '@/app/lib/db';
import type { RowDataPacket } from 'mysql2';
import { verificarTotalEconomico, montoDesdeTexto, type VerificacionTotal } from '@/app/lib/auditor-verificacion-total';

/**
 * Compara el TOTAL que quedó escrito en el anexo contra el total neto del costeo VIGENTE de esa
 * licitación. Devuelve null cuando no corresponde verificar: documento sin casilla de total (todos
 * los administrativos) o licitación sin costeo cargado.
 *
 * El total del anexo se toma de la casilla "TOTAL NETO" cuando existe; si el formulario solo trae
 * un total con IVA, se usa el mayor de los escritos y `verificarTotalEconomico` ya contempla que
 * calce con el bruto. Nunca se reconstruye sumando celdas: eso dependería de si la columna es
 * precio unitario o total por línea, y equivocarse ahí sería peor que no verificar.
 */
export async function verificarTotalContraCosteo(
  codigo: string, totalesEscritos: { etiqueta: string; valor: string; holguraRedondeoIva?: number }[],
): Promise<VerificacionTotal | null> {
  if (!totalesEscritos?.length) return null;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT c.total_precio_neto FROM checklist_comercial_costeo c
       JOIN negocios n ON n.id = c.negocio_id
      WHERE n.licitacion_codigo = ? AND n.activo = TRUE AND c.vigente = 1
      LIMIT 1`,
    [codigo],
  );
  const totalCosteoNeto = rows[0]?.total_precio_neto;
  if (totalCosteoNeto == null) return null;

  const neto = totalesEscritos.find(t => /neto/i.test(t.etiqueta) && !/iva/i.test(t.etiqueta));
  const totalEnAnexo = neto ? montoDesdeTexto(neto.valor) : Math.max(...totalesEscritos.map(t => montoDesdeTexto(t.valor)));

  const holguraConIva = Math.max(0, ...totalesEscritos.map(t => t.holguraRedondeoIva ?? 0));
  return verificarTotalEconomico({ totalEnAnexo, totalCosteoNeto: Number(totalCosteoNeto), holguraConIva });
}
