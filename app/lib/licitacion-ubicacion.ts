// Completa organismo, región, comuna y monto de filas de radar/puente desde licitaciones_cache.
// Las alertas nacen del listado de Mercado Público, que no trae esos datos; el detalle (cache) sí.
// Solo rellena lo que falta; si el caché o la columna `comuna` no existen, devuelve las filas como estaban.
import pool from '@/app/lib/db';
import { getMercadoPublicoClient } from '@/app/lib/mercado-publico';
import { guardarCache } from '@/app/lib/licitaciones-cache';
import { conCliente } from '@/app/lib/medidor-cliente';

type Fila = {
  licitacion_codigo: string;
  licitacion_organismo?: string | null;
  licitacion_region?: string | null;
  licitacion_monto?: number | string | null;
  licitacion_comuna?: string | null;
};

async function leer(codigos: string[], conComuna: boolean): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < codigos.length; i += 500) {
    const chunk = codigos.slice(i, i + 500);
    const [rows] = await pool.query(
      `SELECT codigo, organismo, region, ${conComuna ? 'comuna' : 'NULL AS comuna'}, monto
       FROM licitaciones_cache WHERE codigo IN (${chunk.map(() => '?').join(',')})`, chunk) as any[];
    out.push(...(rows as any[]));
  }
  return out;
}

// Pedir el detalle a Mercado Público tarda (de a una, con reintentos): nunca se espera dentro de una pantalla.
const pedidas = new Set<string>();             // en camino: no se piden dos veces
let cadena: Promise<void> = Promise.resolve(); // una consulta a la vez en todo el proceso

/** Pide en segundo plano el detalle de las que no están en el caché y lo guarda una por una. No espera y nunca lanza. */
export function traerDetallesEnSegundoPlano(codigos: string[], clienteId: number): void {
  const nuevas = Array.from(new Set(codigos.filter(c => c && !pedidas.has(c))));
  if (nuevas.length === 0) return;
  nuevas.forEach(c => pedidas.add(c));
  // conCliente: fuera de la petición igual se usa el ticket y el cupo de la empresa que lo pidió.
  cadena = cadena.then(() => conCliente(clienteId, async () => {
    const guardadas = new Set((await leer(nuevas, false)).map(d => d.codigo));
    const cliente = getMercadoPublicoClient();
    for (const c of nuevas) {
      if (!guardadas.has(c)) {
        try {
          const lic = await cliente.obtenerPorCodigo(c);
          if (lic) await guardarCache([lic]);
        } catch { /* sigue con las demás; se vuelve a pedir la próxima vez */ }
      }
      pedidas.delete(c);
    }
  }))
    .catch(e => { console.warn('[licitacion-ubicacion] detalle en segundo plano:', String(e).slice(0, 200)); })
    .finally(() => { nuevas.forEach(c => pedidas.delete(c)); });
}

export async function completarUbicacion<T extends Fila>(filas: T[]): Promise<T[]> {
  const codigos = Array.from(new Set(filas.map(f => f.licitacion_codigo).filter(Boolean)));
  if (codigos.length === 0) return filas;
  let datos: any[];
  try { datos = await leer(codigos, true); }
  catch {
    try { datos = await leer(codigos, false); } catch { return filas; }
  }
  const mapa = new Map(datos.map(d => [d.codigo, d]));
  // Sin monto publicado: el presupuesto que sacó el análisis de viabilidad desde las bases (neto).
  const sinMonto = codigos.filter(c => !(Number(mapa.get(c)?.monto) > 0));
  const presupuestoBases = new Map<string, number>();
  if (sinMonto.length) {
    try {
      const [vr] = await pool.query(
        `SELECT licitacion_codigo, nivel_presupuesto_neto FROM viabilidad_licitacion
         WHERE nivel_presupuesto_neto > 0 AND licitacion_codigo IN (${sinMonto.map(() => '?').join(',')})`, sinMonto) as any[];
      for (const r of vr as any[]) presupuestoBases.set(r.licitacion_codigo, Number(r.nivel_presupuesto_neto));
    } catch { /* sin viabilidad: sin respaldo */ }
  }
  for (const f of filas) {
    const d = mapa.get(f.licitacion_codigo) ?? {};
    if (f.licitacion_monto == null && presupuestoBases.has(f.licitacion_codigo)) f.licitacion_monto = presupuestoBases.get(f.licitacion_codigo)!;
    if (!f.licitacion_organismo && d.organismo) f.licitacion_organismo = d.organismo;
    if (!f.licitacion_region && d.region) f.licitacion_region = d.region;
    if (f.licitacion_monto == null && d.monto != null && Number(d.monto) > 0) f.licitacion_monto = Number(d.monto);
    f.licitacion_comuna = d.comuna || null;
  }
  return filas;
}
