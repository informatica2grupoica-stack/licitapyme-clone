// app/lib/carga-masiva-core.ts
// CARGA MASIVA DE COTIZACIONES: reglas puras de «no dejar nada sin leer» (dueño, 24-dic-2026). Las usan la pantalla y el servidor.

/** Con esto empieza el aviso de una lectura a medias en las notas de la cotización. */
export const AVISO_LECTURA_INCOMPLETA = 'Lectura incompleta:';

/** Por qué un documento quedó sin leer (o leído a medias); null = se leyó completo. */
export function motivoSinLeer(extraido: { avisosLectura?: string[]; lineas?: unknown[]; precioUnitario?: number | null; precioTotal?: number | null } | null, motivo: string | null): string | null {
  if (!extraido) return motivo || 'no se pudo sacar ningún dato del documento. El archivo está guardado: vuelve a leerlo o complétalo a mano.';
  const aMedias = extraido.avisosLectura?.find(a => a.startsWith(AVISO_LECTURA_INCOMPLETA));
  if (aMedias) return aMedias;
  return extraido.lineas?.length === 0 && extraido.precioUnitario == null && extraido.precioTotal == null ? 'se leyó el documento, pero no se encontró ningún precio.' : null;
}

/** La IA escribe la moneda en texto libre («DOLAR», «€», «pesos chilenos»): el código que el sistema sabe convertir. */
export function monedaDelDocumento(texto: string | null | undefined): 'CLP' | 'USD' | 'EUR' {
  const m = (texto || '').toUpperCase();
  return /USD|D[OÓ]LAR/.test(m) ? 'USD' : /EUR|€/.test(m) ? 'EUR' : 'CLP';
}

/** Si la conexión se cortó justo después de guardar, el archivo YA está en la lista: se reconoce para no subirlo dos veces.
 *  `antes` = las cotizaciones que había al partir la carga; `usadas` = las que ya son de otra fila de esta carga. */
export function yaRegistrada(lista: Array<{ id: number; archivoNombre?: string | null }>, nombre: string, antes: Set<number>, usadas: Set<number>): number | null {
  return lista.find(c => c.archivoNombre === nombre && !antes.has(c.id) && !usadas.has(c.id))?.id ?? null;
}

/** Cuánto se espera a que terminen de asignarse los productos: más archivos, más espera (se leen de a pocos). */
export const esperaAsignacionMs = (cotizaciones: number): number => 120_000 + cotizaciones * 20_000;
