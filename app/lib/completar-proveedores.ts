// app/lib/completar-proveedores.ts
// «Completar datos» en Proveedores: busca lo que falta en las fichas y guarda lo que la persona acepta. No gasta IA ni cupo de Obuma: las facturas se leen de su XML ya guardado.
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { registrarEvento } from '@/app/lib/historial';
import { xmlDeFactura } from '@/app/lib/facturas-recibidas-mes';
import { parsearFacturaXml } from '@/app/lib/factura-xml';
import { rutPlanoProveedor, rutProveedorValido } from '@/app/lib/compras-proveedores-validar';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';
import { proveedorConForma } from '@/app/lib/auditor-complementos-core';
import type { CuentaYaPagada } from '@/app/lib/cuenta-cotizacion-core';
import { armarPropuestas, CAMPOS_CONTACTO, revisarAceptado, sinDato, type Aceptado, type CampoContacto, type FichaVacia, type LecturaProveedor, type Propuesta } from '@/app/lib/completar-proveedores-core';

const COLUMNA: Record<CampoContacto, string> = { correo: 'correo', telefono: 'telefono', contactoNombre: 'contacto_nombre' };
export const MAX_POR_ENVIO = 700;

// Un XML emitido no cambia: se lee una vez por arranque del servidor. null = no sirve (sin XML, o lo emitió otro RUT).
const facturasLeidas = new Map<string, LecturaProveedor | null>();
const TOPE_MS = 20_000;

/** El correo y teléfono de la última factura de cada RUT. `sinLeer` = las que Obuma no entregó a tiempo; se reintentan en la próxima carga. */
async function contactoDeFacturas(clienteId: number, ruts: string[]): Promise<{ lecturas: LecturaProveedor[]; sinLeer: number }> {
  if (!ruts.length) return { lecturas: [], sinLeer: 0 };
  const [filas] = await pool.query<RowDataPacket[]>(
    `SELECT obuma_id AS id, UPPER(REPLACE(REPLACE(contraparte_rut, '.', ''), '-', '')) AS rut FROM obuma_registro
      WHERE cliente_id = ? AND entidad = 'compra_dte' AND tipo_dcto IN ('33','34') AND JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.s3_link')) LIKE 'http%'
        AND UPPER(REPLACE(REPLACE(contraparte_rut, '.', ''), '-', '')) IN (?) ORDER BY fecha DESC, obuma_id DESC`, [clienteId, ruts]);
  const ultima = new Map<string, string>();
  for (const f of filas) if (!ultima.has(f.rut)) ultima.set(f.rut, String(f.id));
  const clave = (id: string) => `${clienteId}:${id}`, cola = [...ultima].filter(([, id]) => !facturasLeidas.has(clave(id))), fin = Date.now() + TOPE_MS;
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let x = cola.pop(); x && Date.now() < fin; x = cola.pop()) {
      const [rut, id] = x;
      try {
        const xml = await xmlDeFactura(clienteId, id), f = xml && parsearFacturaXml(xml.xml);
        facturasLeidas.set(clave(id), f && rutPlanoProveedor(f.emisor.rut) === rut
          ? { rut, nombre: f.emisor.razonSocial, correo: f.emisor.correo ?? '', telefono: f.emisor.telefono ?? '', contacto: '', transferencia: null, documento: `factura ${f.folio}`, url: '', fecha: f.fechaEmision ?? '', dteId: id } : null);
      } catch { /* queda sin leer */ }
    }
  }));
  const ids = [...ultima.values()].map(clave);
  return { lecturas: ids.map(k => facturasLeidas.get(k)).filter(x => x != null), sinLeer: ids.filter(k => !facturasLeidas.has(k)).length };
}

export async function propuestasDeProveedores(clienteId: number): Promise<{ propuestas: Propuesta[]; facturasSinLeer: number }> {
  const [[fichas], [pagadas], [leidas], [empresas]] = await Promise.all([
    pool.query<RowDataPacket[]>(`SELECT id, rut, nombre_empresa AS nombre, correo, telefono, contacto_nombre AS contactoNombre, COALESCE(obuma_compras_cantidad, 0) AS compras,
        COALESCE(numero_cuenta, '') <> '' OR COALESCE(obuma_numero_cuenta, '') <> '' AS tieneCuenta, LEFT(CAST(obuma_ultima_compra_fecha AS CHAR), 10) AS ultimaCompra
      FROM compras_proveedor WHERE activo = 1 ORDER BY obuma_ultima_compra_fecha IS NULL, obuma_ultima_compra_fecha DESC, nombre_empresa`),
    pool.query<RowDataPacket[]>(`SELECT rut, banco, cuenta, nombre, banco_destino AS bancoDestino, tipo_cuenta AS tipoCuenta, DATE_FORMAT(ultima_fecha, '%Y-%m-%d') AS fecha FROM banco_cuenta_pagada WHERE cliente_id = ?`, [clienteId]),
    pool.query<RowDataPacket[]>(`SELECT CAST(JSON_EXTRACT(x.extraccion_json, '$.salida.proveedor') AS CHAR) AS j, x.documento_nombre AS documento, x.documento_url AS url, DATE_FORMAT(x.creado_at, '%Y-%m-%d') AS fecha
      FROM auditor_extraccion x JOIN negocios n ON n.id = x.negocio_id AND n.cliente_id = ? WHERE x.error IS NULL AND JSON_VALID(x.extraccion_json) ORDER BY x.id DESC`, [clienteId]),
    pool.query<RowDataPacket[]>('SELECT rut, email1, telefono1 FROM empresas WHERE cliente_id = ?', [clienteId]),
  ]);
  const lecturas = leidas.flatMap((r): LecturaProveedor[] => {
    try {
      const p = proveedorConForma({ proveedor: JSON.parse(r.j) })?.proveedor;
      if (!p?.rut?.valor) return [];
      return [{ rut: p.rut.valor, nombre: p.razon_social?.valor ?? '', correo: p.email?.valor ?? '', telefono: p.telefono?.valor || p.celular?.valor || '', contacto: p.vendedor?.valor ?? '',
        transferencia: p.transferencia ?? null, documento: r.documento ?? 'cotización', url: r.url ?? '', fecha: r.fecha }];
    } catch { return []; }   // una lectura dañada no frena las demás
  });
  const faltaContacto = fichas.filter(f => (sinDato(f.correo) || sinDato(f.telefono)) && rutProveedorValido(f.rut) && !esRutGenericoExtranjero(f.rut)).map(f => rutPlanoProveedor(f.rut));
  const facturas = await contactoDeFacturas(clienteId, [...new Set(faltaContacto)]);
  const lista = (k: string) => empresas.map(e => e[k]).filter(Boolean) as string[];
  const propuestas = armarPropuestas(fichas.map((f): FichaVacia => ({ ...(f as FichaVacia), compras: Number(f.compras), tieneCuenta: !!Number(f.tieneCuenta) })), pagadas as CuentaYaPagada[], [...lecturas, ...facturas.lecturas],
    { ruts: lista('rut'), correos: lista('email1'), telefonos: lista('telefono1') });
  return { propuestas, facturasSinLeer: facturas.sinLeer };
}

/** Guarda lo aceptado. Vuelve a armar las propuestas en el servidor y cada UPDATE exige que el dato siga vacío (o con el mismo relleno): si otra persona lo llenó mientras tanto, no se pisa. */
export async function guardarAceptados(clienteId: number, aceptados: Aceptado[], actor: { id: number; nombre: string | null }): Promise<{ cuentas: number; contactos: number; problemas: { id: number; nombre: string; motivo: string }[] }> {
  const hoy = new Map((await propuestasDeProveedores(clienteId)).propuestas.map(p => [p.id, p]));
  const r = { cuentas: 0, contactos: 0, problemas: [] as { id: number; nombre: string; motivo: string }[] };
  for (const a of aceptados) {
    const p = hoy.get(a.id), v = revisarAceptado(a, p), nombre = p?.nombre ?? `Proveedor #${a.id}`;
    if (v.error !== undefined) { r.problemas.push({ id: a.id, nombre, motivo: v.error }); continue; }
    const quien = actor.nombre ?? 'Alguien';
    try {
      if (v.cuenta) {
        const c = v.cuenta;
        const [u] = await pool.query<ResultSetHeader>(
          `UPDATE compras_proveedor SET banco = ?, tipo_cuenta = ?, numero_cuenta = ?, titular_cuenta = ?, rut_titular = ?, updated_at = ?
            WHERE id = ? AND COALESCE(numero_cuenta, '') = '' AND COALESCE(obuma_numero_cuenta, '') = ''`,
          [c.banco, c.tipo || null, c.numero, c.titular || null, c.rutTitular || null, ahoraChileSQL(), a.id]);
        if (!u.affectedRows) r.problemas.push({ id: a.id, nombre, motivo: 'Ya tenía una cuenta: no se cambió.' });
        else {
          r.cuentas++;
          await registrarEvento({
            tipo: 'COMPRAS_PROVEEDOR_CUENTA', actorId: actor.id, actorNombre: actor.nombre,
            mensaje: `${quien} guardó la cuenta de "${nombre}": ${c.banco}, terminada en ${c.numero.slice(-4)} (de ${v.origen}).`.slice(0, 490),
            metadata: { proveedor_id: a.id, rut_titular: c.rutTitular || null, origen: v.origen },
          });
        }
      }
      const puestos: string[] = [];
      for (const { campo, rotulo } of CAMPOS_CONTACTO) {
        const valor = v.contacto[campo];
        if (!valor) continue;
        const antes = p?.relleno[campo] ?? '', o = p?.contacto[campo]?.find(x => x.valor === valor);
        const [u] = await pool.query<ResultSetHeader>(`UPDATE compras_proveedor SET ${COLUMNA[campo]} = ?, updated_at = ? WHERE id = ? AND COALESCE(${COLUMNA[campo]}, '') IN ('', ?)`, [valor, ahoraChileSQL(), a.id, antes]);
        if (u.affectedRows) puestos.push(`${rotulo.toLowerCase()} ${valor} (${o?.dteId ? o.documento : 'cotización'}${antes && `, antes decía «${antes}»`})`);
        else r.problemas.push({ id: a.id, nombre, motivo: `${rotulo}: ya tenía uno, no se cambió.` });
      }
      if (puestos.length) {
        r.contactos++;
        await registrarEvento({
          tipo: 'COMPRAS_PROVEEDOR_CONTACTO', actorId: actor.id, actorNombre: actor.nombre,
          mensaje: `${quien} completó el contacto de "${nombre}": ${puestos.join(', ')}.`.slice(0, 490), metadata: { proveedor_id: a.id },
        });
      }
    } catch (e) {
      console.error('[completar-proveedores]', a.id, String(e).slice(0, 200));
      r.problemas.push({ id: a.id, nombre, motivo: 'No se pudo guardar. Inténtalo de nuevo.' });
    }
  }
  return r;
}
