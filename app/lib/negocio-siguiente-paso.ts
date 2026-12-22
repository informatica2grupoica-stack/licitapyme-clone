// «¿QUÉ HAGO AHORA?» de un negocio que todavía no se postula: decisión PURA (sin red ni BD), igual que
// compras-siguiente-paso.ts en Compras. Mira en qué va y devuelve UN solo paso, con el botón que lleva a hacerlo.

export const PASOS_NEGOCIO = ['Decidir', 'Costear', 'Cotizar', 'Aprobar', 'Anexos', 'Postular'] as const;

/** Conteos del negocio (GET /api/negocios/[id]/avance). Solo cantidades: nunca montos. */
export interface AvanceNegocio { productos: number; sinCosto: number; sinCotizacion: number; sinAprobar: number; sobrePresupuesto: boolean }
export type DestinoPaso = 'viabilidad' | 'gestion' | 'costeo' | 'auditor' | 'anexos' | 'postulacion';
export interface PasoNegocio { n: number; titulo: string; detalle: string; destino: DestinoPaso; boton: string }

const cuantos = (n: number) => (n === 1 ? '1 producto' : `${n} productos`);

/** `etapa` = estado_pipeline ya normalizado. null = no hay nada que guiar (postulada, cerrada o sin datos aún). */
export function siguientePasoNegocio(etapa: string, viabilidadVista: boolean, a: AvanceNegocio | null): PasoNegocio | null {
  if (etapa === 'ASIGNADO') {
    return viabilidadVista
      ? { n: 1, titulo: '¿Vamos con esta licitación?', detalle: 'Si conviene, cámbiala a «En proceso»: ahí se abren el Costeo y el Auditor. Si no, descártala con su motivo.', destino: 'gestion', boton: 'Decidir' }
      : { n: 1, titulo: 'Revisa si conviene participar', detalle: 'Qué piden, qué te deja fuera, cuánto pagan y cuándo cierra.', destino: 'viabilidad', boton: 'Ver viabilidad' };
  }
  if (!['EN_PROCESO', 'ANEXOS', 'ANEXO_LISTO', 'VISADO'].includes(etapa) || !a) return null;
  if (a.productos === 0) return { n: 2, titulo: 'Arma la lista de productos', detalle: 'Abre el costeo y trae los productos que piden las bases.', destino: 'costeo', boton: 'Abrir costeo' };
  if (a.sinCosto > 0) return { n: 2, titulo: `Ponle costo a ${cuantos(a.sinCosto)}`, detalle: `De ${a.productos} en total. Busca el precio en tiendas o proveedores y pega el link de donde lo sacaste.`, destino: 'costeo', boton: 'Abrir costeo' };
  if (a.sobrePresupuesto) return { n: 2, titulo: 'El precio pasa el presupuesto', detalle: 'Así la oferta puede quedar fuera. Busca costos más bajos o ajusta el margen antes de seguir.', destino: 'costeo', boton: 'Ajustar costeo' };
  if (a.sinCotizacion > 0) return { n: 3, titulo: `Falta cotización para ${cuantos(a.sinCotizacion)}`, detalle: 'Sube todas las cotizaciones juntas: el sistema las lee y las reparte en cada producto.', destino: 'auditor', boton: 'Subir cotizaciones' };
  if (a.sinAprobar > 0) return { n: 4, titulo: `Falta aprobar ${cuantos(a.sinAprobar)}`, detalle: 'Compara cada producto con lo que piden las bases y mándalo a aprobar.', destino: 'auditor', boton: 'Revisar productos' };
  if (etapa === 'EN_PROCESO' || etapa === 'ANEXOS') return { n: 5, titulo: 'Prepara los anexos', detalle: 'Los productos están aprobados: ahora se llenan los formularios de la licitación.', destino: 'anexos', boton: 'Ir a los anexos' };
  return { n: 6, titulo: 'Postula en Mercado Público', detalle: 'Los anexos están listos. Revisa el resumen final y sube la oferta.', destino: 'postulacion', boton: 'Ver la postulación' };
}

// ── Revisiones antes de seguir ───────────────────────────────────────────────
// Lo que antes eran avisos sueltos (elegir líneas, confirmar un dato dudoso) pasa por la MISMA tarjeta guía, de a uno.
export interface DatoDudoso { clave: string; dato?: string; razon?: string }
export interface Revision { clave: string; tipo: 'lineas' | 'dato' | 'adjudicacion'; titulo: string; detalle: string }

export function revisionesPendientes(etapa: string, lineasPorElegir: number, dudosos: DatoDudoso[]): Revision[] {
  if (etapa !== 'ASIGNADO' && etapa !== 'EN_PROCESO') return [];
  const out: Revision[] = [];
  if (lineasPorElegir > 0) out.push({ clave: 'lineas', tipo: 'lineas', titulo: 'Elige a qué líneas vamos', detalle: `La licitación es por línea (${lineasPorElegir}). Lo que marques manda en el costeo y en el Auditor.` });
  for (const d of dudosos) {
    const dato = String(d.dato || 'un dato');
    out.push({
      clave: d.clave, tipo: d.clave === 'adjudicacion' ? 'adjudicacion' : 'dato',
      titulo: `Confirma ${dato.charAt(0).toLowerCase()}${dato.slice(1)}`,
      detalle: `${String(d.razon || '').charAt(0).toUpperCase()}${String(d.razon || '').slice(1)}`.replace(/\.?$/, '.'),
    });
  }
  return out;
}
