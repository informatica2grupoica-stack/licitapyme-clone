// app/lib/compras-nota-armado.ts
// Armado de bultos de cada nota de venta de Obuma (migration-214) y los datos de despacho que se proponen para su etiqueta.
// Cuelga de un negocio, así que el cliente (empresa) se hereda por negocio_id. No escribe nada en Obuma.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { clienteDeNegocio } from '@/app/lib/tenant';
import { leerArmado, type Armado, type Destinatario } from '@/app/lib/compras-etiqueta-core';
import type { ObumaNotaVentaDetalle } from '@/app/lib/obuma';

let tablaLista = false;
async function asegurarTabla(): Promise<void> {
  if (tablaLista) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_nota_armado (
    negocio_id INT NOT NULL, obuma_nota_id VARCHAR(40) NOT NULL, folio VARCHAR(40) NOT NULL DEFAULT '', datos MEDIUMTEXT NOT NULL,
    actualizado_por INT NULL, actualizado_por_nombre VARCHAR(160) NULL, updated_at DATETIME NOT NULL,
    PRIMARY KEY (negocio_id, obuma_nota_id)
  ) DEFAULT CHARSET=utf8mb4`);
  tablaLista = true;
}

export async function leerArmadoGuardado(negocioId: number, notaId: string): Promise<{ armado: Armado; por: string | null } | null> {
  await asegurarTabla();
  const [rows] = await pool.query('SELECT datos, actualizado_por_nombre FROM compras_nota_armado WHERE negocio_id = ? AND obuma_nota_id = ? LIMIT 1', [negocioId, notaId]) as any;
  const r = (rows as any[])[0];
  if (!r) return null;
  let datos: unknown = null;
  try { datos = JSON.parse(r.datos); } catch { return null; }
  return { armado: leerArmado(datos), por: r.actualizado_por_nombre ?? null };
}

export async function guardarArmado(negocioId: number, notaId: string, folio: string, armado: Armado, actorId: number, actorNombre: string | null): Promise<void> {
  await asegurarTabla();
  await pool.query(
    `INSERT INTO compras_nota_armado (negocio_id, obuma_nota_id, folio, datos, actualizado_por, actualizado_por_nombre, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE folio = VALUES(folio), datos = VALUES(datos), actualizado_por = VALUES(actualizado_por), actualizado_por_nombre = VALUES(actualizado_por_nombre), updated_at = VALUES(updated_at)`,
    [negocioId, notaId, folio, JSON.stringify(armado), actorId, actorNombre, ahoraChileSQL()],
  );
}

/**
 * Destinatario propuesto: la dirección de despacho de la orden de compra de Mercado Público manda; si no hay, la de la nota (ficha del cliente en Obuma).
 * `otraDireccion` avisa cuando las dos no coinciden, para que una persona la confirme antes de imprimir.
 */
export async function destinatarioSugerido(negocioId: number, codigo: string | null, nota: ObumaNotaVentaDetalle): Promise<{ destinatario: Destinatario; otraDireccion: string }> {
  const refOc = nota.referencias.find(r => r.tipo === '801')?.folio ?? '';
  let oc = null;
  if (codigo) {
    try {
      const { ordenesDeLicitacion } = await import('@/app/lib/ordenes-compra');   // dinámico: evita ciclos de importación
      const propias = (await ordenesDeLicitacion(codigo, null, await clienteDeNegocio(negocioId))).filter(o => o.esNuestra && o.facturacion);
      oc = propias.find(o => o.codigo === refOc) ?? (propias.length === 1 ? propias[0] : null);   // con varias OC no se adivina cuál
    } catch { oc = null; }
  }
  const f = oc?.facturacion;
  const dirOc = f?.direccionDespacho || '';
  const dirNota = [nota.cliente.direccion, nota.cliente.comuna].filter(Boolean).join(', ');
  const mismo = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');
  return {
    destinatario: {
      nombre: nota.cliente.razonSocial || f?.razonSocial || '', direccion: dirOc || nota.cliente.direccion, comuna: dirOc ? '' : nota.cliente.comuna,
      atencion: nota.cliente.contacto || f?.contactoNombre || '', telefono: f?.contactoFono || '', ordenCompra: refOc || oc?.codigo || '', guia: '',
    },
    otraDireccion: dirOc && dirNota && !mismo(dirOc, dirNota) && !mismo(dirOc, nota.cliente.direccion) ? dirNota : '',
  };
}
