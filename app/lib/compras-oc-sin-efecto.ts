// app/lib/compras-oc-sin-efecto.ts
// Aplica la regla «OC sin efecto» (compras-oc-sin-efecto-core.ts) a una licitación, con los documentos del proyecto de Obuma que guarda la copia de proyectos.
// Si la copia no está completa o el negocio no tiene proyecto, no se descarta nada (nunca se quita una orden sin poder comprobarlo).
import { listarProyectosObuma } from '@/app/lib/compras-proyectos-obuma';
import type { CompraObumaFila } from '@/app/lib/obuma-compras';
import { evaluarOcsSinEfecto, type OcSinEfecto } from '@/app/lib/compras-oc-sin-efecto-core';

export interface EfectoDeOcs { sinEfecto: OcSinEfecto[]; compensadas: Set<string> }
const VACIO = (): EfectoDeOcs => ({ sinEfecto: [], compensadas: new Set() });

/** `ocs`: las OC de Obuma de la licitación (con sus facturas), sin anuladas. */
export async function efectoDeOcs(negocioId: number, ocs: CompraObumaFila[]): Promise<EfectoDeOcs> {
  try {
    const { proyectos, meta } = await listarProyectosObuma();
    if (meta.incompleta) return VACIO();
    const documentos = proyectos.find(p => p.negociosCoincidentes.some(n => n.negocioId === negocioId))?.documentos ?? [];
    if (!documentos.length) return VACIO();
    return evaluarOcsSinEfecto(
      ocs.filter(c => !/anulad/i.test(c.estado || '')).map(c => ({
        id: String(c.compraOcId), folio: String(c.folio || c.compraOcId), proveedor: c.proveedorRazonSocial, total: Math.round(c.total ?? 0) || undefined, neto: Math.round(c.neto ?? 0) || Math.round((c.total ?? 0) - (c.iva ?? 0)),
        facturas: c.facturas.map(f => ({ folio: String(f.folioDte), total: f.total ?? null, ...(f.anulada ? { anulada: true } : {}) })),
      })),
      documentos,
    );
  } catch { return VACIO(); }
}
