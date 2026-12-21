// Lo que el servidor necesita para decidir si un costeo puede salir (exportar / enviar a aprobar): los documentos
// de la licitación leídos sin IA y la última firma de quien lo comparó a mano. Solo servidor.
import pool from '@/app/lib/db';
import { leerInformeViabilidad } from '@/app/lib/informe-viabilidad';
import { alertasIntegridad, referenciaIntegridad } from '@/app/lib/costeo-integridad';
import { fuentesDeDocumentos } from '@/app/lib/costeo-validacion-fuentes';
import { validarCosteo, lecturaDeInforme, huellaCosteo, controlDeCosteo, type Confirmacion, type ItemDocumento } from '@/app/lib/costeo-validacion';
import type { EstadoCosteoEditor } from '@/app/lib/costeo-editor-fusion';

export const EVENTO_CONFIRMACION = 'COSTEO_CONFIRMADO';
interface NegocioControl { id: number; licitacion_codigo: string; cliente_id?: number | null }

/** Documentos compartidos (cliente 0) y de la empresa. Los Excel de costeo propios no cuentan. */
export async function documentosDelNegocio(n: NegocioControl) {
  const [rows] = await pool.query(
    `SELECT documento_nombre AS nombre, categoria, texto_extraido AS texto, documento_url_local AS url FROM documentos_cache
      WHERE licitacion_codigo = ? AND cliente_id IN (0, ?) AND COALESCE(subcategoria, '') <> 'cotizaciones'`,
    [n.licitacion_codigo, Number(n.cliente_id ?? 1)],
  ) as any;
  const docs = (rows as { nombre: string; categoria: string | null; texto: string | null; url: string | null }[])
    .filter(d => !/costeo/i.test(`${d.nombre} ${d.categoria ?? ''}`));
  return {
    documentos: [...new Set(docs.map(d => d.nombre))],
    urls: Object.fromEntries(docs.filter(d => d.url).map(d => [d.nombre, d.url as string])),
    fuentes: fuentesDeDocumentos(docs.filter(d => d.texto) as { nombre: string; categoria: string | null; texto: string }[]),
  };
}

export async function ultimaConfirmacion(n: NegocioControl): Promise<Confirmacion | null> {
  const [rows] = await pool.query(
    `SELECT actor_nombre AS por, DATE_FORMAT(created_at, '%d-%m-%Y %H:%i') AS en, metadata FROM historial_eventos
      WHERE licitacion_codigo = ? AND tipo = ? ORDER BY id DESC LIMIT 20`,
    [n.licitacion_codigo, EVENTO_CONFIRMACION],
  ) as any;
  for (const r of rows as { por: string | null; en: string | null; metadata: unknown }[]) {
    const m = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : (r.metadata as any);
    if (Number(m?.negocioId) === Number(n.id)) return { huella: String(m.huella), por: r.por, en: r.en, nota: m.nota ?? null };
  }
  return null;
}

export const EVENTO_LECTURA_IMAGEN = 'COSTEO_LECTURA_IMAGEN';

/** La última lectura por imagen guardada de este negocio, o null si nunca se hizo. */
export async function ultimaLecturaImagen(n: NegocioControl): Promise<ItemDocumento[] | null> {
  const [rows] = await pool.query(
    `SELECT metadata FROM historial_eventos WHERE licitacion_codigo = ? AND tipo = ? ORDER BY id DESC LIMIT 20`,
    [n.licitacion_codigo, EVENTO_LECTURA_IMAGEN],
  ) as any;
  for (const r of rows as { metadata: unknown }[]) {
    const m = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : (r.metadata as any);
    if (Number(m?.negocioId) === Number(n.id)) return Array.isArray(m.items) ? m.items : null;
  }
  return null;
}

export async function controlDelNegocio(n: NegocioControl, estado: EstadoCosteoEditor) {
  const [{ documentos, fuentes }, confirmacion, informe, imagen] = await Promise.all([
    documentosDelNegocio(n), ultimaConfirmacion(n), leerInformeViabilidad(n.licitacion_codigo, Number(n.cliente_id ?? 1)), ultimaLecturaImagen(n),
  ]);
  const validacion = validarCosteo(estado, fuentes, lecturaDeInforme(informe), imagen ?? []);
  const incompleto = alertasIntegridad(estado, referenciaIntegridad(informe)).some(a => a.nivel === 'incompleto');
  const huella = huellaCosteo(estado, documentos);
  return { validacion, huella, ...controlDeCosteo({ validacion, incompleto, huella, confirmacion }) };
}

/** Mensaje de bloqueo, o null si el costeo puede salir. */
export async function bloqueoDeCosteo(n: NegocioControl, estado: EstadoCosteoEditor, accion: string): Promise<string | null> {
  const c = await controlDelNegocio(n, estado);
  if (c.permitido) return null; // hoy siempre: el control solo avisa (regla del dueño, 21-dic-2026)
  return c.estado === 'diferencias'
    ? `No se puede ${accion}: el costeo tiene diferencias con los documentos. Corrígelas, o confirma en el costeo por qué está bien.`
    : `No se puede ${accion}: el costeo no está verificado. Compáralo con las bases y confírmalo en la pestaña Costeo.`;
}

/** El mismo bloqueo sobre lo guardado (Auditor). Sin costeo en el editor no hay nada que revisar. */
export async function bloqueoDeCosteoGuardado(n: NegocioControl, accion: string): Promise<string | null> {
  const [rows] = await pool.query(`SELECT datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [n.id]) as any;
  const crudo = (rows as { datos_json: unknown }[])[0]?.datos_json;
  if (!crudo) return null;
  const datos = typeof crudo === 'string' ? JSON.parse(crudo) : (crudo as any);
  return bloqueoDeCosteo(n, { ...datos, grupos: datos?.grupos ?? [] }, accion);
}
