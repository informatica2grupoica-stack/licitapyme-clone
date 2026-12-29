// app/lib/proveedor-riesgo.ts
// Lee lo que dicen el SII y el Boletín Concursal de un RUT (tablas ref_*, migration-235) y lo evalúa con proveedor-riesgo-core.ts.
// Si puede emitir factura electrónica se le pregunta al SII en el momento (proveedor-sii-dte.ts).
// Si las tablas no están, o la base o el SII fallan, el resultado es gris («sin revisar»): nunca frena un pago ni lo da por bueno.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { rutPlanoProveedor, rutProveedorValido } from '@/app/lib/compras-proveedores-validar';
import { puedeFacturar } from '@/app/lib/proveedor-sii-dte';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';
import { evaluarRiesgo, type CausaConcursal, type DatosRiesgo, type Riesgo } from '@/app/lib/proveedor-riesgo-core';

export async function revisarRiesgoRut(rut: string | null, preguntarSii: typeof puedeFacturar = puedeFacturar): Promise<Riesgo> {
  const hoy = ahoraChileSQL().slice(0, 10);
  const d: DatosRiesgo = { sii: null, causas: [], puedeFacturar: null, alDia: { sii: null, concursal: null } };
  if (rutProveedorValido(rut)) {
    const alSii = esRutGenericoExtranjero(rut) ? null : preguntarSii(rut!);
    const n = Number(rutPlanoProveedor(rut).slice(0, -1));
    try {
      const [[fuentes], [sii], [causas]] = await Promise.all([
        pool.query(`SELECT fuente, DATE_FORMAT(datos_al, '%Y-%m-%d') AS al FROM ref_fuente`),
        pool.query(`SELECT razon_social AS razonSocial, DATE_FORMAT(inicio, '%Y-%m-%d') AS inicio, DATE_FORMAT(termino_giro, '%Y-%m-%d') AS terminoGiro FROM ref_empresa_sii WHERE rut = ?`, [n]),
        pool.query(`SELECT rol, tribunal, clase, procedimiento, DATE_FORMAT(primera, '%Y-%m-%d') AS primera, DATE_FORMAT(ultima, '%Y-%m-%d') AS ultima FROM ref_concursal WHERE rut = ? ORDER BY ultima DESC`, [n]),
      ]) as any;
      for (const f of fuentes as { fuente: 'sii' | 'concursal'; al: string }[]) d.alDia[f.fuente] = f.al;
      d.sii = sii[0] ?? null;
      d.causas = causas as CausaConcursal[];
    } catch (e) { console.error('[proveedor-riesgo]', String(e).slice(0, 200)); }
    d.puedeFacturar = await alSii;
  }
  return evaluarRiesgo(rut, d, hoy);
}
