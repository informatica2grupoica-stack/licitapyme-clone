// Lo que el servidor necesita para decidir si un costeo puede salir (exportar / enviar a aprobar): los documentos
// de la licitación leídos sin IA y la última firma de quien lo comparó a mano. Solo servidor.
import pool from '@/app/lib/db';
import { CLIENTE_ICA } from '@/app/lib/tenant';
import { leerInformeViabilidad } from '@/app/lib/informe-viabilidad';
import { alertasIntegridad, referenciaIntegridad } from '@/app/lib/costeo-integridad';
import { fuentesDeDocumentos, conMedidas, conVariantes, formulariosPorLinea } from '@/app/lib/costeo-validacion-fuentes';
import { listaSinIA, type ListaSinIA, type ItemMP } from '@/app/lib/costeo-lista-sin-ia';
import { validarCosteo, lecturaDeInforme, huellaCosteo, controlDeCosteo, CONTROL_SOLO_AVISA, type Confirmacion, type ItemDocumento } from '@/app/lib/costeo-validacion';
import type { EstadoCosteoEditor } from '@/app/lib/costeo-editor-fusion';
import { repararLetras } from '@/app/lib/reparar-letras';
import { nombresDelDocumento, formulariosPorLinea as anexosPorLinea } from '@/app/lib/lista-copiada';

export const EVENTO_CONFIRMACION = 'COSTEO_CONFIRMADO';
interface NegocioControl { id: number; licitacion_codigo: string; cliente_id?: number | null }

/** Documentos compartidos (cliente 0) y de la empresa. Los Excel de costeo propios no cuentan. */
async function documentosLeidos(n: NegocioControl) {
  const [rows] = await pool.query(
    `SELECT documento_nombre AS nombre, categoria, texto_extraido AS texto, documento_url_local AS url FROM documentos_cache
      WHERE licitacion_codigo = ? AND cliente_id IN (0, ?) AND COALESCE(subcategoria, '') <> 'cotizaciones'`,
    [n.licitacion_codigo, Number(n.cliente_id ?? 1)],
  ) as any;
  return (rows as { nombre: string; categoria: string | null; texto: string | null; url: string | null }[])
    .filter(d => !/costeo/i.test(`${d.nombre} ${d.categoria ?? ''}`))
    .map(d => ({ ...d, texto: d.texto && repararLetras(d.texto) }));
}

/** ¿El último análisis de viabilidad de esta empresa terminó en error? (nunca corrido = false: sin viabilidad no hay costeo) */
export async function viabilidadFallo(n: NegocioControl): Promise<boolean> {
  const cliente = Number(n.cliente_id ?? CLIENTE_ICA);
  const [rows] = cliente === CLIENTE_ICA
    ? await pool.query('SELECT estado FROM viabilidad_jobs WHERE licitacion_codigo = ? LIMIT 1', [n.licitacion_codigo])
    : await pool.query('SELECT estado FROM cliente_viabilidad_jobs WHERE cliente_id = ? AND licitacion_codigo = ? LIMIT 1', [cliente, n.licitacion_codigo]);
  return (rows as any[])[0]?.estado === 'error';
}

async function lineasPublicadas(n: NegocioControl): Promise<ItemMP[]> {
  const [cache] = await pool.query('SELECT items_json FROM licitaciones_cache WHERE codigo = ? LIMIT 1', [n.licitacion_codigo]) as any;
  let items: any = [];
  try { items = JSON.parse((cache as any[])[0]?.items_json || '[]'); } catch { /* sin líneas publicadas */ }
  return Array.isArray(items) ? items : [];
}

/** Los productos leídos con código, para cuando la viabilidad no los entregó. null = no hay de dónde sacarlos. */
export async function listaDeRespaldo(n: NegocioControl): Promise<ListaSinIA | null> {
  const [docs, items] = await Promise.all([documentosLeidos(n), lineasPublicadas(n)]);
  return listaSinIA(n.licitacion_codigo, docs.filter(d => d.texto) as any, items);
}

/** El informe guardado con los nombres tal como están escritos en las bases y anexos, sin volver a analizar (regla del dueño, 24-dic-2026). */
export async function informeConNombres(n: NegocioControl, informe: any): Promise<any> {
  if (!Array.isArray(informe?.manifiesto_productos)) return informe;
  const docs = (await documentosLeidos(n)).filter(d => d.texto) as { nombre: string; categoria: string | null; texto: string }[];
  return { ...informe, manifiesto_productos: nombresDelDocumento(docs, informe.manifiesto_productos).lista };
}

export async function documentosDelNegocio(n: NegocioControl) {
  const [docs, lineas] = await Promise.all([documentosLeidos(n), lineasPublicadas(n)]);
  const conTexto = docs.filter(d => d.texto) as { nombre: string; categoria: string | null; texto: string }[];
  // Un formulario económico por línea: juntos son la lista completa (1057417-293-LE26); por separado ninguno la valida.
  const formularios = formulariosPorLinea(conTexto, lineas.map(x => String(x.Descripcion || x.NombreProducto || '')));
  const juntos = formularios ? [{ documento: formularios.map(f => f.documento).join(' + '), items: formularios.flatMap(f => f.items) }] : [];
  // Lo mismo cuando la línea va en el nombre del archivo («ANEXO ECONÓMICO Línea 1»… «Línea 5», 3797-59-LE26).
  const anexos = formularios ? null : anexosPorLinea(conTexto, lineas.length);
  if (anexos) juntos.push({ documento: [...anexos.documentos].join(' + '), items: anexos.filas.map(f => ({ linea: f.linea, nombre: f.descripcion, cantidad: f.cantidad!, unidad: f.unidad || null })) });
  return {
    documentos: [...new Set(docs.map(d => d.nombre))],
    urls: Object.fromEntries(docs.filter(d => d.url).map(d => [d.nombre, d.url as string])),
    fuentes: conVariantes(conMedidas([...juntos, ...fuentesDeDocumentos(conTexto)], conTexto), conTexto),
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
  if (CONTROL_SOLO_AVISA) return null;   // comparar 237 ítems con las bases congelaba el servidor 5 s en cada carga del Auditor, para no usarlo (2422-194-LE26)
  const c = await controlDelNegocio(n, estado);
  if (c.permitido) return null;
  return c.estado === 'diferencias'
    ? `No se puede ${accion}: el costeo tiene diferencias con los documentos. Corrígelas, o confirma en el costeo por qué está bien.`
    : `No se puede ${accion}: el costeo no está verificado. Compáralo con las bases y confírmalo en la pestaña Costeo.`;
}

/** El mismo bloqueo sobre lo guardado (Auditor). Sin costeo en el editor no hay nada que revisar. */
export async function bloqueoDeCosteoGuardado(n: NegocioControl, accion: string): Promise<string | null> {
  if (CONTROL_SOLO_AVISA) return null;
  const [rows] = await pool.query(`SELECT datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [n.id]) as any;
  const crudo = (rows as { datos_json: unknown }[])[0]?.datos_json;
  if (!crudo) return null;
  const datos = typeof crudo === 'string' ? JSON.parse(crudo) : (crudo as any);
  return bloqueoDeCosteo(n, { ...datos, grupos: datos?.grupos ?? [] }, accion);
}
