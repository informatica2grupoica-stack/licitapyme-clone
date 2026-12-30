// app/lib/avisos-pago-rojo.ts
// ALERTA DE PAGO EN ROJO (dueño, 30-dic-2026: «entre más alertas mejor»): avisa por la campana, la ventanita, el teléfono, correo y WhatsApp cuando un pago
// mandado no pasa las pruebas o espera la autorización de un administrador (pauta-pago-core.ts). Se llama al mandarlo y cada 20 minutos, por si se pone rojo después.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { avisarPago } from '@/app/lib/compras-solicitud-pago';
import { elegidas } from '@/app/lib/compras-pagos-por-hacer';
import { bancoPago } from '@/app/lib/compras-solicitud-pago-core';
import { textoRojo } from '@/app/lib/pauta-pago-core';
import { cuentaPlana } from '@/app/lib/validar-cuenta-core';

const YA = "COALESCE(JSON_EXTRACT(revision_json, '$.avisoRojo'), JSON_ARRAY())";

/** Una vez por cada motivo y cuenta de cada pago: si aparece otro motivo o se cambia la cuenta y sigue en rojo, avisa de nuevo. Devuelve cuántos avisó.
 *  Sin `soloCliente` es la tarea programada: espera hasta las 8 para no mandar WhatsApp de madrugada. */
export async function avisarEnRojo(soloCliente?: number): Promise<number> {
  if (process.env.NODE_ENV !== 'production') return 0;
  const hora = Number(ahoraChileSQL().slice(11, 13));
  if (!soloCliente && (hora < 8 || hora >= 21)) return 0;
  const [rows] = await pool.query(
    `SELECT id, cliente_id AS clienteId, subido_por AS subidoPor FROM compras_solicitud_pago WHERE estado IN ('POR_REVISAR','SUBIDO')${soloCliente ? ' AND cliente_id = ?' : ''} ORDER BY id`, soloCliente ? [soloCliente] : []) as any;
  const porCliente = new Map<number, { id: number; subidoPor: number | null }[]>();
  for (const f of rows as { id: number; clienteId: number; subidoPor: number | null }[]) porCliente.set(f.clienteId, [...(porCliente.get(f.clienteId) ?? []), f]);
  let avisados = 0;
  for (const [clienteId, filas] of porCliente) for (const p of await elegidas(clienteId, filas.map(f => f.id))) {
    if (!p.pauta?.rojos.length || (p.estado !== 'POR_REVISAR' && p.estado !== 'SUBIDO')) continue;
    const cuenta = cuentaPlana(p.proveedor?.banco?.numero ?? ''), claves = JSON.stringify(p.pauta.rojos.map(m => `${m}|${cuenta}`));
    const [r] = await pool.query(
      `UPDATE compras_solicitud_pago SET revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.avisoRojo', JSON_MERGE_PRESERVE(${YA}, CAST(? AS JSON)))
        WHERE id = ? AND cliente_id = ? AND estado = ? AND NOT JSON_CONTAINS(${YA}, CAST(? AS JSON))`, [claves, p.id, clienteId, p.estado, claves]) as any;
    if (!r.affectedRows) continue;   // ya se avisó, o alguien lo movió recién
    const mensaje = `OC ${p.ocFolio} de ${p.proveedorNombre ?? 'proveedor'} por $${(p.monto - p.pagado).toLocaleString('es-CL')} (${p.codigo}) ${textoRojo(p.pauta, p.estado === 'SUBIDO' ? bancoPago(p.banco)?.banco ?? 'el banco' : null)}`;
    const a = { paso: 'rojo' as const, negocioId: p.negocioId, folios: [p.ocFolio], mensaje }, sistema = { id: 0, nombre: null };
    const subidoPor = filas.find(f => f.id === p.id)?.subidoPor;
    const yaSaben = await avisarPago(clienteId, { ...a, pagan: true, personas: subidoPor ? [subidoPor] : [], url: `/compras/pagos?licitacion=${p.negocioId}&ver=${p.estado === 'SUBIDO' ? 'proceso' : 'subir'}` }, sistema);
    if (!yaSaben.includes(p.creadoPor)) await avisarPago(clienteId, { ...a, personas: [p.creadoPor], url: `/compras/${p.negocioId}?fase=compra` }, sistema);   // quien lo mandó no entra a «Pagos por hacer»
    avisados++;
  }
  return avisados;
}
