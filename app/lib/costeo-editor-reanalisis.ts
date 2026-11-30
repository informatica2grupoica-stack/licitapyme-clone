// Al terminar un (re)análisis de viabilidad, el costeo digital guardado de cada negocio de esa
// licitación se pone al día solo — decisión del dueño (28-oct-2026, 3712-74-LP26), que reemplaza la
// del 27-oct («re-viabilidad no toca el costeo»). Agrega los productos nuevos y reubica líneas
// (fusionarConViabilidad, lo mismo que el botón «Actualizar») y corrige nombre y cantidad de los que
// ya están si el documento cambió y nadie los tocó (corregirDesdeViabilidad). Nunca toca precios,
// links, SKU, costo real ni recargos. Desde el 11-nov-2026 también quita, igual que «Actualizar», las
// filas que la viabilidad ya no trae y nadie trabajó (sin precio/link/SKU/costo/complemento/foto); las
// trabajadas se dejan. No crea versión (eso es del equipo al guardar) y deja huella en el
// registro de cambios del editor. Deja las filas en el orden del documento (ordenarComoViabilidad).
// Un negocio ya postulado (congelado) no se toca.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { adaptarViabilidadACosteo } from '@/app/lib/generar-costeo';
import { datosCosteoAEditor, fusionarConViabilidad, quitarFilasQueViabilidadYaNoTrae, corregirDesdeViabilidad, ordenarComoViabilidad, unirEnUnaHoja, sePuedeRearmarPorLinea, resumenCambiosCosteo, MARGEN_VENTA_DEFECTO, type EstadoCosteoEditor } from '@/app/lib/costeo-editor';
import { yaCongelado } from '@/app/lib/congelamiento';
import { registrarEvento } from '@/app/lib/historial';

export const ACTOR_REANALISIS = 'Re-análisis de viabilidad';

function estadoDeInforme(codigo: string, informe: any): EstadoCosteoEditor | null {
  if (!informe) return null;
  const datos = adaptarViabilidadACosteo(codigo, informe);
  return datos.grupos.some(g => g.items.length > 0) ? datosCosteoAEditor(datos) : null;
}

export async function actualizarCosteosTrasReanalisis(codigo: string, informeAnterior: any, informeNuevo: any): Promise<void> {
  const nuevo = estadoDeInforme(codigo, informeNuevo);
  if (!nuevo) return;
  const anterior = estadoDeInforme(codigo, informeAnterior);
  const [rows] = await pool.query(
    `SELECT e.negocio_id, e.modalidad, e.datos_json FROM negocio_costeo_editor e
       JOIN negocios n ON n.id = e.negocio_id WHERE n.licitacion_codigo = ?`, [codigo]) as any;
  for (const row of rows as any[]) {
    try {
      if (await yaCongelado(row.negocio_id)) continue;
      const datos = typeof row.datos_json === 'string' ? JSON.parse(row.datos_json) : row.datos_json;
      const actual: EstadoCosteoEditor = {
        modalidad: row.modalidad, margenVenta: Number(datos?.margenVenta) || MARGEN_VENTA_DEFECTO,
        grupos: (datos?.grupos || []).map((g: any) => ({ ...g, ofertamos: g.ofertamos !== false })),
      };
      // Si el re-análisis dejó la licitación global (una sola hoja) y el costeo seguía por línea, se unen
      // las hojas: solo mueve filas (no toca precios). Si alguna hoja está apagada a propósito, no se une.
      const unir = actual.modalidad === 'por_linea' && nuevo.modalidad === 'suma_alzada' && actual.grupos.length > 1 && actual.grupos.every(g => g.ofertamos);
      if (sePuedeRearmarPorLinea(actual, nuevo)) {
        const rearmado: EstadoCosteoEditor = { ...nuevo, margenVenta: actual.margenVenta };
        await guardar(codigo, row.negocio_id, actual, rearmado, 'costeo rearmado por línea (nadie lo había trabajado)', {});
        continue;
      }
      // 1) Se sacan las filas que el documento ya no trae y nadie trabajó (sin precio, link, SKU, costo real,
      //    complemento ni foto): son puro espejo del documento y, si se quedan, bloquean el alta de la fila
      //    buena (2410-21-LE26: «MONTURA DE PRUEBA DE» cortada calzaba por prefijo con adulto y pediátrica).
      const base = unir ? unirEnUnaHoja(actual) : actual;
      const q = quitarFilasQueViabilidadYaNoTrae(base, nuevo, { soloDelDocumento: true });
      const f = fusionarConViabilidad(q.estado, nuevo);
      // Una hoja que se vació y el documento no vuelve a llenar ya no aporta nada.
      const sinHojasVacias = q.hojasVaciadas.length
        ? { ...f.estado, grupos: f.estado.grupos.filter(g => g.filas.length > 0 || !q.hojasVaciadas.includes(g.nombre)) }
        : f.estado;
      const c = corregirDesdeViabilidad(sinHojasVacias, nuevo, anterior);
      const o = ordenarComoViabilidad(c.estado, nuevo);
      if (!unir && !q.quitadas.length && !f.agregados && !f.reclasificados && !c.corregidos && !o.reordenados) continue;
      const partes = [unir && 'hojas unidas en una (licitación global)', q.quitadas.length && `${q.quitadas.length} fila(s) sin trabajo que el documento ya no trae, quitadas`, f.agregados && `${f.agregados} producto(s) nuevo(s)`, f.reclasificados && `${f.reclasificados} reubicado(s) de línea`, c.corregidos && `${c.corregidos} corregido(s) en nombre o cantidad`, o.reordenados && `${o.reordenados} fila(s) ordenada(s) como el anexo económico`].filter(Boolean).join(', ');
      await guardar(codigo, row.negocio_id, actual, o.estado, partes, { quitadas: q.quitadas.length, agregados: f.agregados, reclasificados: f.reclasificados, corregidos: c.corregidos, reordenados: o.reordenados });
    } catch (e) {
      console.error(`[costeo-reanalisis] ${codigo} negocio ${row.negocio_id}: no se pudo actualizar el costeo:`, String(e).slice(0, 200));
    }
  }
}

async function guardar(codigo: string, negocioId: number, antes: EstadoCosteoEditor, despues: EstadoCosteoEditor, partes: string, extra: Record<string, number>): Promise<void> {
  const cambios = resumenCambiosCosteo(antes, despues);
  await pool.query(
    `UPDATE negocio_costeo_editor SET modalidad = ?, datos_json = ?, actualizado_por = NULL, actualizado_por_nombre = ?, actualizado_at = ? WHERE negocio_id = ?`,
    [despues.modalidad, JSON.stringify(despues), ACTOR_REANALISIS, ahoraChileSQL(), negocioId]);
  await registrarEvento({
    tipo: 'COSTEO_ACTUALIZADO_VIABILIDAD', licitacionCodigo: codigo, actorNombre: ACTOR_REANALISIS,
    mensaje: `El costeo se actualizó con el re-análisis de viabilidad: ${partes}.`.slice(0, 500),
    metadata: { negocio_id: negocioId, cambios, ...extra },
  });
  console.log(`[costeo-reanalisis] ${codigo} negocio ${negocioId}: ${partes}.`);
}
