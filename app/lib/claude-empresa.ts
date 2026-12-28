// app/lib/claude-empresa.ts
// Lo que Claude ve de las empresas que postulan: su ficha, qué firma/timbre/logo tienen y los documentos guardados en Empresas.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { descargarYExtraerTexto } from '@/app/lib/document-extraction';
import { conDescripcion, esDocumentoBancario, fichaEnTexto } from '@/app/lib/anexos-claude-core';

export interface DocumentoEmpresa { id: number; tipo: string; titulo: string; descripcion: string | null; nombre: string | null; url: string | null }

/** Los documentos de la empresa, sin los bancarios (nunca salen hacia Claude). */
export async function documentosDeEmpresa(clienteId: number, empresaId: number): Promise<DocumentoEmpresa[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT d.id, d.tipo, d.titulo, d.descripcion, d.nombre, d.url
       FROM empresa_documentos d JOIN empresas e ON e.id = d.empresa_id AND e.cliente_id = ?
      WHERE d.empresa_id = ? ORDER BY d.tipo, d.orden, d.id`,
    [clienteId, empresaId],
  );
  return (rows as unknown as DocumentoEmpresa[]).filter(d => !esDocumentoBancario(`${d.titulo} ${d.nombre ?? ''}`));
}

/** Texto de un documento (su descripción y el Word, Excel o PDF, también escaneado), o null si no hay nada que leer. */
export async function textoDeDocumento(d: DocumentoEmpresa): Promise<string | null> {
  const r = d.url ? await descargarYExtraerTexto(d.url, d.nombre ?? d.titulo) : null;
  return conDescripcion(d.descripcion, r?.texto);
}

/** Las empresas del cliente con su ficha. Sin datos bancarios; de firma, timbre y logo solo se dice si están cargados. */
export async function empresasParaClaude(clienteId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT e.id, e.razon_social, e.rut, e.direccion, e.region, e.giro, e.tipo_persona_juridica, e.fecha_sociedad, e.fecha_escritura,
            e.notaria, e.numero_repertorio, e.fojas_numero_anio, e.representante_nombre, e.representante_rut, e.representante_cargo,
            e.representante_profesion, e.email1, e.telefono1,
            (e.logo_url IS NOT NULL) AS logo, (e.timbre_url IS NOT NULL) AS timbre,
            (e.firma_url IS NOT NULL OR EXISTS (SELECT 1 FROM empresa_firmas f WHERE f.empresa_id = e.id)) AS firma
       FROM empresas e WHERE e.cliente_id = ? AND e.activo = TRUE ORDER BY e.razon_social`,
    [clienteId],
  );
  return Promise.all(rows.map(async ({ id, logo, timbre, firma, ...ficha }) => ({
    empresa_id: String(id), razon_social: ficha.razon_social as string, ficha: fichaEnTexto(ficha),
    cargado_en_licitank: { firma: !!firma, timbre: !!timbre, logo: !!logo },
    documentos: (await documentosDeEmpresa(clienteId, id)).map(d => ({ documento_id: String(d.id), tipo: d.tipo, titulo: d.titulo, descripcion: d.descripcion, tiene_archivo: !!d.url })),
  })));
}
