// app/lib/postulacion-paquete.ts
// Arma el paquete de postulación a Mercado Público de UN negocio (costeo + Pre-postulación). Lo usan el conector de Claude
// (solo lectura, sin direcciones de archivos) y la extensión de Chrome de LICITANK (con direcciones para subir los anexos).
// NO escribe, NO firma, NO envía. Quien llama debe haber comprobado ANTES que el negocio es de su cliente y que tiene permiso.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { armarPaquete } from '@/app/lib/anexos-claude-postulacion-core';
import { leerCajas } from '@/app/lib/postulacion-cajas';
import { resumenCosteo } from '@/app/lib/anexos-claude-costeo-core';
import { migracionAplicada, armarPrePostulacionCompartida } from '@/app/lib/auditor-prepostulacion';
import { MARGEN_VENTA_DEFECTO, type EstadoCosteoEditor } from '@/app/lib/costeo-editor';

export interface NegocioParaPaquete {
  id: number; licitacion_codigo: string; licitacion_nombre?: string | null; estado_pipeline?: string | null; razon_social?: string | null;
}

/** Error esperado (falta algo para armar el paquete): el mensaje es para la persona. */
export class PaqueteNoDisponible extends Error {}

export async function paqueteDeNegocio(n: NegocioParaPaquete, opciones: { conUrl?: boolean } = {}) {
  if (!(await migracionAplicada())) throw new PaqueteNoDisponible('La Pre-postulación todavía no está habilitada en este sistema.');
  const [rows] = await pool.query<RowDataPacket[]>('SELECT modalidad, datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1', [n.id]);
  if (!rows[0]) throw new PaqueteNoDisponible('Este negocio todavía no tiene costeo digital en LICITANK.');
  const datos = typeof rows[0].datos_json === 'string' ? JSON.parse(rows[0].datos_json) : rows[0].datos_json;
  const estado: EstadoCosteoEditor = {
    modalidad: rows[0].modalidad, margenVenta: Number(datos?.margenVenta) || MARGEN_VENTA_DEFECTO,
    grupos: (datos?.grupos || []).map((g: { ofertamos?: boolean }) => ({ ...g, ofertamos: g.ofertamos !== false })),
  };
  const costeo = resumenCosteo(estado, { verCostoReal: false }); // aquí solo se usan precios de venta, nunca costos
  // Los archivos que se suben salen de la lista «Archivos listos» de la pestaña Postulación (misma lectura que esa pantalla).
  const dto = await armarPrePostulacionCompartida(n.id, n.licitacion_codigo);
  const candado = dto.activo ? dto.candado : null;
  const cajas = await leerCajas(n.id);
  return armarPaquete({
    codigo: n.licitacion_codigo, nombreLicitacion: n.licitacion_nombre ?? '', empresa: n.razon_social ?? null,
    etapa: n.estado_pipeline ?? null, yaPostulada: n.estado_pipeline === 'POSTULADA',
    lineas: costeo.lineas.map(l => ({ linea: l.linea, hoja: l.hoja, detalle: l.detalle, unidad: l.unidad, cantidad: l.cantidad, precio_unitario_venta_neto: l.precio_unitario_venta_neto, precio_total_neto: l.precio_total_neto })),
    archivos: dto.documentosOferta.flatMap(d => d.documentos.map(f => ({ nombre: f.nombre, bloque: d.bloque, documento: d.titulo, estado: d.estado, url: f.url, caja: cajas[f.id] }))),
    hojasNoOfertadas: estado.grupos.filter(g => g.ofertamos === false).map(g => g.nombre),
    documentosSinArchivo: dto.documentosOferta.filter(d => d.documentos.length === 0).map(d => d.titulo),
    puedeGenerarAnexos: candado ? candado.puedeGenerarAnexos : null,
    causalesAbiertas: candado ? candado.causales.length : 0,
  }, opciones);
}
