// app/lib/validar-cuenta.ts
// Junta lo que ya tenemos de cada proveedor para validar su cuenta: la última factura (XML de Obuma en S3, sin gastar cupo) y las cuentas de sus
// cotizaciones ya leídas (sin IA). Eso no se guarda: se recuerda 10 minutos en memoria, porque la lista de pagos se pide a cada rato.
import pool from '@/app/lib/db';
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';
import { lecturasConCuenta } from '@/app/lib/cuenta-cotizacion';
import { cuentasEscritas } from '@/app/lib/cuenta-cotizacion-core';
import { xmlDeFactura } from '@/app/lib/facturas-recibidas-mes';
import { parsearFacturaXml } from '@/app/lib/factura-xml';
import { ahoraChileSQL } from '@/app/lib/tz';
import type { CargadaSecurity } from '@/app/lib/compras-robot-security-core';
import { cuentaPlana, type CuentaEnCotizacion, type CuentaPagada, type FacturaDeProveedor, type PagosEnBanco } from '@/app/lib/validar-cuenta-core';
import type { CuentaYaPagada } from '@/app/lib/cuenta-cotizacion-core';

/** undefined = no se pudo leer. */
export interface Evidencia { factura: FacturaDeProveedor | null | undefined; cotizaciones: CuentaEnCotizacion[] | undefined }
const MINUTOS = 10, memoria = new Map<string, { at: number; e: Evidencia }>();

async function ultimasFacturas(clienteId: number, ruts: string[]): Promise<Map<string, FacturaDeProveedor | null | undefined>> {
  const [rows] = await pool.query(
    `SELECT obuma_id AS id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, UPPER(REPLACE(REPLACE(contraparte_rut, '.', ''), '-', '')) AS rut FROM obuma_registro
      WHERE cliente_id = ? AND entidad = 'compra_dte' AND tipo_dcto IN ('33','34') AND JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.s3_link')) LIKE 'http%'
        AND UPPER(REPLACE(REPLACE(contraparte_rut, '.', ''), '-', '')) IN (?) ORDER BY fecha DESC, obuma_id DESC`, [clienteId, ruts]) as any;
  const ultima = new Map<string, { id: string; fecha: string }>(), previa = new Map<string, string>();
  for (const r of rows as { id: string; rut: string; fecha: string }[]) {
    const u = ultima.get(r.rut);
    if (!u) ultima.set(r.rut, { id: String(r.id), fecha: r.fecha });
    else if (!previa.has(r.rut) && Date.parse(u.fecha) - Date.parse(r.fecha) >= 60 * 86_400_000) previa.set(r.rut, String(r.id));
  }
  const leer = (id: string) => xmlDeFactura(clienteId, id).then(x => x && parsearFacturaXml(x.xml), () => undefined);
  return new Map(await Promise.all(ruts.map(async rut => {
    const id = ultima.get(rut)?.id, idPrevia = previa.get(rut);
    if (!id) return [rut, null] as const;
    const [f, antes] = await Promise.all([leer(id), idPrevia ? leer(idPrevia) : null]);
    // Solo sirve si el propio XML dice que la emitió ese RUT.
    return [rut, f && rutPlanoProveedor(f.emisor.rut) === rut ? { rut: f.emisor.rut, razonSocial: f.emisor.razonSocial, folio: f.folio, fecha: f.fechaEmision, telefono: f.emisor.telefono, correo: f.emisor.correo, giro: f.emisor.giro, direccion: f.emisor.direccion, direccionAntes: antes?.emisor.direccion ?? null } : f === undefined ? undefined : null] as const;
  })));
}

/** Por RUT sin puntos ni guion. */
export async function evidenciasDe(clienteId: number, rutsCrudos: string[]): Promise<Map<string, Evidencia>> {
  const ruts = [...new Set(rutsCrudos.map(rutPlanoProveedor))].filter(Boolean), ahora = Date.now(), clave = (r: string) => `${clienteId}:${r}`;
  const nuevos = ruts.filter(r => !(ahora - (memoria.get(clave(r))?.at ?? 0) < MINUTOS * 60_000));
  if (nuevos.length) {
    const falla = (que: string) => (e: unknown) => { console.error(`[validar-cuenta] ${que}`, String(e).slice(0, 200)); return undefined; };
    const [facturas, lecturas] = await Promise.all([ultimasFacturas(clienteId, nuevos).catch(falla('facturas')), lecturasConCuenta(clienteId, nuevos).catch(falla('cotizaciones'))]);
    for (const r of nuevos) {
      const e: Evidencia = { factura: facturas?.get(r), cotizaciones: lecturas && cuentasEscritas(r, lecturas) };
      memoria.set(clave(r), { at: e.factura === undefined || !e.cotizaciones ? ahora - (MINUTOS - 1) * 60_000 : ahora, e });   // lo que falló se reintenta al minuto
    }
  }
  return new Map(ruts.map(r => [r, memoria.get(clave(r))!.e]));
}

/** Los números de cuenta que tiene Obuma, por RUT sin puntos ni guion. Se copian solos todos los días (copiarCuentasDeObuma). */
export async function cuentasEnObuma(ruts: string[]): Promise<Map<string, string[]>> {
  const planos = [...new Set(ruts.map(rutPlanoProveedor))].filter(Boolean), out = new Map<string, string[]>();
  if (!planos.length) return out;
  const [rows] = await pool.query(
    `SELECT UPPER(REPLACE(REPLACE(rut, '.', ''), '-', '')) AS rut, obuma_numero_cuenta AS n FROM compras_proveedor
      WHERE COALESCE(obuma_numero_cuenta, '') <> '' AND UPPER(REPLACE(REPLACE(rut, '.', ''), '-', '')) IN (?)`, [planos]) as any;
  for (const x of rows as { rut: string; n: string }[]) out.set(x.rut, [...(out.get(x.rut) ?? []), x.n]);
  return out;
}

// ── Historial de cuentas pagadas (migration-236) ───────────────────────────────────────────────────────────────────────────
/** Mientras no se cree la tabla, todo sigue igual y ninguna cuenta queda en verde. */
const sinTabla = (e: any) => { if (e?.code === 'ER_NO_SUCH_TABLE') return null; throw e; };

/** null = todavía no existe la tabla. */
export async function cuentasConocidas(clienteId: number): Promise<Set<string> | null> {
  const r = await pool.query("SELECT DISTINCT cuenta FROM banco_cuenta_pagada WHERE cliente_id = ? AND banco = 'security'", [clienteId]).catch(sinTabla) as any;
  return r && new Set((r[0] as { cuenta: string }[]).map(x => x.cuenta));
}

/** Una transferencia hecha, con su cuenta de destino. `fecha` = AAAA-MM-DD, con hora si se sabe. */
export interface TransferenciaConCuenta { rut: string; cuenta: string; nombre: string; bancoDestino: string; tipoCuenta: string; fecha: string; numero: string }

export const anotarCuentasPagadas = (clienteId: number, cargadas: CargadaSecurity[]) => anotarCuentas(clienteId, 'security', cargadas.filter(c => c.estado === 'PAGADA'));

/** Guarda a qué cuenta y RUT ya transfirió el banco. Devuelve cuántas cuentas eran nuevas. Nunca frena la revisión ni la carga. */
export async function anotarCuentas(clienteId: number, banco: 'security' | 'bancoestado', filas: TransferenciaConCuenta[]): Promise<number> {
  let nuevas = 0;
  try {
    for (const c of filas) {
      if (!cuentaPlana(c.cuenta) || !rutPlanoProveedor(c.rut)) continue;
      const r = await pool.query(
        `INSERT INTO banco_cuenta_pagada (cliente_id, banco, rut, cuenta, nombre, banco_destino, tipo_cuenta, ultima_fecha, ultima_operacion, leida_at) VALUES (?,?,?,?,?,?,?,?,?,?)
           ON DUPLICATE KEY UPDATE ultima_operacion = IF(VALUES(ultima_fecha) > ultima_fecha, VALUES(ultima_operacion), ultima_operacion), ultima_fecha = GREATEST(ultima_fecha, VALUES(ultima_fecha)), leida_at = VALUES(leida_at)`,
        [clienteId, banco, rutPlanoProveedor(c.rut), cuentaPlana(c.cuenta), c.nombre.slice(0, 200) || null, c.bancoDestino.slice(0, 150) || null, c.tipoCuenta.slice(0, 60) || null, c.fecha, c.numero, ahoraChileSQL()]).catch(sinTabla) as any;
      if (!r) return 0;
      if (r[0].affectedRows === 1) nuevas++;
    }
  } catch (e) { console.error('[validar-cuenta] historial', String(e).slice(0, 200)); }
  return nuevas;
}

export async function cuentasPagadas(clienteId: number, ruts: string[]): Promise<Map<string, (CuentaPagada & CuentaYaPagada)[]>> {
  const planos = [...new Set(ruts.map(rutPlanoProveedor))].filter(Boolean), out = new Map<string, (CuentaPagada & CuentaYaPagada)[]>();
  if (!planos.length) return out;
  const r = await pool.query(
    "SELECT rut, cuenta, banco, nombre, banco_destino AS bancoDestino, tipo_cuenta AS tipoCuenta, ultima_operacion AS numero, DATE_FORMAT(ultima_fecha, '%Y-%m-%d') AS fecha FROM banco_cuenta_pagada WHERE cliente_id = ? AND rut IN (?)", [clienteId, planos]).catch(sinTabla) as any;
  for (const x of (r?.[0] ?? []) as (CuentaPagada & CuentaYaPagada)[]) out.set(x.rut, [...(out.get(x.rut) ?? []), x]);
  return out;
}

/** Transferencias a cada RUT en lo que ya se leyó de los bancos (banco_movimiento), por RUT sin puntos ni guion. No entra al banco. */
export async function pagosEnBancos(clienteId: number, ruts: string[]): Promise<Map<string, PagosEnBanco>> {
  const planos = [...new Set(ruts.map(rutPlanoProveedor))].filter(Boolean), out = new Map<string, PagosEnBanco>();
  if (!planos.length) return out;
  const [rows] = await pool.query(
    `SELECT rut, banco, COUNT(*) AS n, DATE_FORMAT(MAX(fecha), '%Y-%m-%d') AS ultima FROM (
       SELECT banco, fecha, SUBSTRING_INDEX(SUBSTRING_INDEX(descripcion, '· RUT ', -1), ' ', 1) AS rut FROM banco_movimiento
        WHERE cliente_id = ? AND cargo > 0 AND descripcion LIKE '%· RUT %') t WHERE rut IN (?) GROUP BY rut, banco ORDER BY banco DESC`, [clienteId, planos]) as any;
  for (const x of rows as { rut: string; banco: string; n: number; ultima: string }[]) {
    const e = out.get(x.rut);
    out.set(x.rut, { cantidad: (e?.cantidad ?? 0) + Number(x.n), ultima: e && e.ultima > x.ultima ? e.ultima : x.ultima, bancos: [...(e?.bancos ?? []), x.banco] });
  }
  return out;
}
