// Con qué forma de pago y despacho se le compra a cada proveedor, para que la OC llegue llena a la revisión (se puede cambiar).
// Forma de pago: la de la ficha del proveedor y, si no tiene, la de su última OC. Despacho: el de su última OC. Solo lectura de la base.
import pool from '@/app/lib/db';
import { METODOS_DESPACHO_OBUMA } from '@/app/lib/obuma-despacho';

export interface SugerenciaOc { formaPago: string | null; formaPagoDe: 'ficha' | 'ultima' | null; metodoDespacho: string | null }

const rutPlano = (r: string | null | undefined) => String(r ?? '').replace(/[^0-9kK]/g, '').toUpperCase();

export async function sugerenciasOc(proveedores: Array<{ proveedorNombre: string; proveedorId: number | null; proveedorRut: string | null }>): Promise<Record<string, SugerenciaOc>> {
  const ids = [...new Set(proveedores.map(p => p.proveedorId).filter((x): x is number => x != null))];
  // El RUT genérico de extranjeros lo comparten proveedores distintos: no sirve para buscar su historial.
  const ruts = [...new Set(proveedores.map(p => rutPlano(p.proveedorRut)).filter(r => r.length > 6 && !r.startsWith('55555555')))];
  const [[fichas], [ocs]] = await Promise.all([
    ids.length ? pool.query(`SELECT id, obuma_forma_pago FROM compras_proveedor WHERE id IN (?)`, [ids]) as any : [[]],
    ruts.length ? pool.query(
      `SELECT proveedor_rut, raw_json FROM obuma_compras
        WHERE REPLACE(REPLACE(UPPER(proveedor_rut), '.', ''), '-', '') IN (?) AND COALESCE(estado, '') NOT LIKE '%anulad%'
        ORDER BY compra_oc_id + 0 DESC LIMIT 600`, [ruts]) as any : [[]],
  ]);
  const deFicha = new Map<number, string>((fichas as any[]).filter(f => f.obuma_forma_pago).map(f => [Number(f.id), String(f.obuma_forma_pago)]));
  const ultima = new Map<string, { formaPago: string | null; metodoDespacho: string | null }>();
  for (const r of ocs as any[]) {
    let c: any;
    try { c = JSON.parse(String(r.raw_json)); } catch { continue; }
    const k = rutPlano(r.proveedor_rut), u = ultima.get(k) ?? { formaPago: null, metodoDespacho: null };
    const metodo = String(c?.compra_oc_metodo_despacho ?? '');
    u.metodoDespacho ??= (METODOS_DESPACHO_OBUMA as readonly string[]).includes(metodo) ? metodo : null;
    u.formaPago ??= String(c?.compra_oc_forma_pago ?? '').trim() || null;
    ultima.set(k, u);
  }
  return Object.fromEntries(proveedores.map(p => {
    const u = ultima.get(rutPlano(p.proveedorRut));
    const ficha = p.proveedorId != null ? deFicha.get(p.proveedorId) ?? null : null;
    return [p.proveedorNombre, { formaPago: ficha ?? u?.formaPago ?? null, formaPagoDe: ficha ? 'ficha' : u?.formaPago ? 'ultima' : null, metodoDespacho: u?.metodoDespacho ?? null }];
  }));
}
