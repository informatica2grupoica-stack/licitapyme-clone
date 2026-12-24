// app/lib/anexos-total-costeo.ts
// Guardarraíl del anexo económico, usado al generar un anexo (a mano o con Claude).
import pool from '@/app/lib/db';
import type { RowDataPacket } from 'mysql2';
import { verificarTotalEconomico, montoDesdeTexto, type VerificacionTotal } from '@/app/lib/auditor-verificacion-total';

export interface TotalEscrito { etiqueta: string; valor: string; holguraRedondeoIva?: number; netoDeSusItems?: number }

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
  codigo: string, totalesEscritos: TotalEscrito[],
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

  // Licitación por línea con un anexo (o una tabla) por línea: cada total se compara con el costeo de sus propios productos.
  if (totalesEscritos.every(t => t.netoDeSusItems != null) && await esLicitacionPorLinea(codigo)) {
    const grupos = [...new Set(totalesEscritos.map(t => t.netoDeSusItems!))]
      .map(neto => comparar(totalesEscritos.filter(t => t.netoDeSusItems === neto), neto));
    return grupos.find(g => !g.calza) ?? grupos[0];
  }
  return comparar(totalesEscritos, Number(totalCosteoNeto));
}

async function esLicitacionPorLinea(codigo: string): Promise<boolean> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(DISTINCT c.clave_origen) AS n FROM checklist_comercial c
       JOIN negocios n ON n.id = c.negocio_id
      WHERE n.licitacion_codigo = ? AND n.activo = TRUE AND c.clave_origen LIKE 'precio:linea:%'`,
    [codigo],
  );
  return Number(rows[0]?.n) > 1;
}

function comparar(totalesEscritos: TotalEscrito[], totalCosteoNeto: number): VerificacionTotal {
  const neto = totalesEscritos.find(t => /neto/i.test(t.etiqueta) && !/iva/i.test(t.etiqueta));
  const totalEnAnexo = neto ? montoDesdeTexto(neto.valor) : Math.max(...totalesEscritos.map(t => montoDesdeTexto(t.valor)));

  const holguraConIva = Math.max(0, ...totalesEscritos.map(t => t.holguraRedondeoIva ?? 0));
  return verificarTotalEconomico({ totalEnAnexo, totalCosteoNeto, holguraConIva });
}
