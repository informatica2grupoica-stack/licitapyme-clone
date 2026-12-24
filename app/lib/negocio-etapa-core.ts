// app/lib/negocio-etapa-core.ts
// Reglas puras de los datos editables de un negocio (monto ofertado, empresa que postula). Sin BD, para probarlas solas.
import { normalizarEstado } from './pipeline';

/** La oferta ya salió (incluye los resultados). */
const OFERTA_ENVIADA = ['POSTULADA', 'ADJUDICADA', 'POSIBLE_ADJ', 'PERDIDA', 'REVOCADA', 'DESIERTA'];

/** Monto ofertado que llega de la pantalla: vacío = 0 (borrar el monto); letras o negativo = error, nunca «guardado». */
export function montoOfertadoValido(v: unknown): { monto: number } | { error: string } {
  if (v === null || v === '') return { monto: 0 };
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return { error: 'El monto ofertado debe ser un número, sin letras.' };
  if (n < 0) return { error: 'El monto ofertado no puede ser negativo.' };
  return { monto: n };
}

/** Texto del registro «quién cambió qué». null = no cambió nada. */
export function cambioDeDato(p: { campo: string; antes: string; despues: string; licitacion: string; estado: string | null }): { descripcion: string; yaPostulada: boolean } | null {
  if (p.antes === p.despues) return null;
  const yaPostulada = OFERTA_ENVIADA.includes(normalizarEstado(p.estado) ?? '');
  return { yaPostulada, descripcion: `Cambió ${p.campo} de "${p.licitacion}": ${p.antes} → ${p.despues}${yaPostulada ? ' (ya estaba postulada)' : ''}` };
}
