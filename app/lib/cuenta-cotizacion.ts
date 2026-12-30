// app/lib/cuenta-cotizacion.ts
// Busca en las cotizaciones que el Auditor YA leyó (auditor_extraccion) la cuenta bancaria de un proveedor. No lee documentos ni gasta IA, y no guarda nada.
import pool from '@/app/lib/db';
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';
import { proveedorConForma } from '@/app/lib/auditor-complementos-core';
import { proponerCuenta, proponerPagada, type CuentaPropuesta, type CuentaYaPagada, type LecturaConCuenta } from '@/app/lib/cuenta-cotizacion-core';

/** Las cotizaciones leídas de esos RUT que traen una cuenta, de la más nueva a la más vieja. */
export async function lecturasConCuenta(clienteId: number, ruts: string[]): Promise<LecturaConCuenta[]> {
  // El documento puede traer el RUT con o sin puntos. Con LIKE y no REGEXP: sobre estos textos largos MySQL lo cortaba por tiempo.
  const patrones = [...new Set(ruts.map(rutPlanoProveedor))].filter(r => /^\d{6,8}[\dK]$/.test(r))
    .flatMap(r => [`%${r.slice(0, -1)}%`, `%${r.slice(0, -7)}.${r.slice(-7, -4)}.${r.slice(-4, -1)}%`]);
  if (!patrones.length) return [];
  const [rows] = await pool.query(
    `SELECT x.extraccion_json AS j, x.documento_nombre AS documento, x.documento_url AS url, DATE_FORMAT(x.creado_at, '%Y-%m-%d') AS fecha
       FROM auditor_extraccion x JOIN negocios n ON n.id = x.negocio_id AND n.cliente_id = ?
      WHERE x.error IS NULL AND x.extraccion_json LIKE '%"numero_cuenta"%' AND (${patrones.map(() => 'x.extraccion_json LIKE ?').join(' OR ')}) ORDER BY x.id DESC LIMIT 200`, [clienteId, ...patrones]);
  const lecturas: LecturaConCuenta[] = [];
  for (const r of rows as { j: string; documento: string | null; url: string | null; fecha: string }[]) {
    try {
      const p = proveedorConForma(JSON.parse(r.j)?.salida)?.proveedor;
      if (p?.rut?.valor && p.transferencia) lecturas.push({ rut: p.rut.valor, nombre: p.razon_social?.valor ?? '', transferencia: p.transferencia, documento: r.documento ?? 'cotización', url: r.url ?? '', fecha: r.fecha });
    } catch { /* una lectura dañada no frena las demás */ }
  }
  return lecturas;
}

/** La cuenta a la que el banco ya le transfirió o, si nunca, la de su cotización. Por RUT sin puntos ni guion. Si la búsqueda falla, se escribe a mano como siempre. */
export async function cuentasEnCotizaciones(clienteId: number, proveedores: { rut: string; nombre: string | null }[]): Promise<Map<string, CuentaPropuesta>> {
  const out = new Map<string, CuentaPropuesta>();
  try {
    const lecturas = await lecturasConCuenta(clienteId, proveedores.map(p => p.rut));
    const ruts = proveedores.map(p => rutPlanoProveedor(p.rut));
    const [pagadas] = ruts.length ? await pool.query(
      `SELECT rut, banco, cuenta, nombre, banco_destino AS bancoDestino, tipo_cuenta AS tipoCuenta, DATE_FORMAT(ultima_fecha, '%Y-%m-%d') AS fecha
         FROM banco_cuenta_pagada WHERE cliente_id = ? AND rut IN (?)`, [clienteId, ruts]) as any : [[]];
    for (const p of proveedores) {
      const cotizada = proponerCuenta(p.rut, p.nombre, lecturas), c = proponerPagada(p.rut, p.nombre, pagadas as CuentaYaPagada[], cotizada) ?? cotizada;
      if (c) out.set(rutPlanoProveedor(p.rut), c);
    }
  } catch (e) { console.error('[cuenta-cotizacion]', String(e).slice(0, 200)); }
  return out;
}
