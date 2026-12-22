// app/lib/compras-tarea-archivo.ts
// Boleta de fiel cumplimiento y firma de contrato: el PDF se sube desde la propia tarea («Plazos administrativos») o desde «Entrega y acta»
// (con su miniatura junto al acta y la guía) y en los dos casos la tarea se da por hecha sola. Se lee, sin IA, la fecha, el vencimiento y
// el monto si el PDF trae texto. El archivo vive en compras_entrega_archivo (tipos 'boleta' y 'contrato'); el registro de la tarea guarda el
// último y los datos leídos. Pedido del dueño (30-nov-2026, 4152-22-LE26). Sin datos de empresa: sirve igual para cualquier cliente.
import pool from '@/app/lib/db';
import { cambiarEstadoTarea, obtenerAsignacion } from '@/app/lib/compras';
import { subirDocumentoR2, borrarDocumentoR2 } from '@/app/lib/r2';
import { ahoraChileSQL } from '@/app/lib/tz';
import { leerTextoDocTarea, resumenLectura, type TipoDocTarea } from '@/app/lib/compras-tarea-archivo-lectura';
import { TAREAS_CON_ARCHIVO } from '@/app/lib/compras-tarea-archivo-config';
import { guardarEscaneoSinLeer } from '@/app/lib/compras-entrega-archivos';

export interface ResultadoArchivoTarea { negocioId: number; tareaMarcada: boolean; lectura: string; leido: boolean }

const CLAVE_DE_TIPO: Record<TipoDocTarea, string> = { boleta: 'boleta_fiel_cumplimiento', contrato: 'firma_contrato' };

async function textoDelPdf(buffer: Buffer): Promise<string> {
  try {
    if (buffer.subarray(0, 4).toString() !== '%PDF') return '';
    const pdfParse = (await import('@/app/lib/pdf-parse-seguro')).default;
    return (await pdfParse(buffer)).text || '';
  } catch (e) {
    console.warn('[compras/tarea-archivo] no se pudo leer el PDF:', String(e).slice(0, 150));
    return '';
  }
}

/** negocioId de la tarea y si admite archivo (null = no existe o no es una de las dos tareas). */
export async function tareaAdmiteArchivo(tareaId: number): Promise<{ negocioId: number; clave: string; tipo: TipoDocTarea } | null> {
  const [rows] = await pool.query(`SELECT negocio_id, catalogo_clave FROM compras_tarea WHERE id = ? LIMIT 1`, [tareaId]) as any;
  const t = (rows as any[])[0];
  if (!t || !t.catalogo_clave || !TAREAS_CON_ARCHIVO[t.catalogo_clave]) return null;
  return { negocioId: Number(t.negocio_id), clave: String(t.catalogo_clave), tipo: TAREAS_CON_ARCHIVO[t.catalogo_clave].tipo };
}

/**
 * El archivo ya está guardado (R2 + compras_entrega_archivo): lee el PDF, anota en el registro de la tarea el archivo y lo leído,
 * contesta su pregunta Sí/No y la da por hecha. Si el negocio no tiene esa tarea (no la exigen las bases), el archivo queda guardado y ya.
 */
export async function aplicarArchivoATarea(negocioId: number, tipo: TipoDocTarea, archivo: { url: string; nombre: string; buffer?: Buffer }, actor: { id: number; nombre: string | null }): Promise<ResultadoArchivoTarea> {
  const clave = CLAVE_DE_TIPO[tipo]; const cfg = TAREAS_CON_ARCHIVO[clave];
  let buffer = archivo.buffer;
  if (!buffer) { try { buffer = Buffer.from(await (await fetch(archivo.url, { signal: AbortSignal.timeout(20_000) })).arrayBuffer()); } catch { buffer = undefined; } }
  const lectura = leerTextoDocTarea(buffer ? await textoDelPdf(buffer) : '', tipo);
  const resumen = resumenLectura(lectura);
  const [rows] = await pool.query(`SELECT id, estado, registro_json FROM compras_tarea WHERE negocio_id = ? AND catalogo_clave = ? LIMIT 1`, [negocioId, clave]) as any;
  const t = (rows as any[])[0];
  if (!t) return { negocioId, tareaMarcada: false, lectura: resumen, leido: !!resumen };

  let anterior: Record<string, string> = {};
  try { anterior = t.registro_json ? JSON.parse(t.registro_json) : {}; } catch { /* registro ilegible: se rehace */ }
  const registro: Record<string, string> = { ...anterior, [cfg.siNo]: 'Sí', archivo: archivo.url, archivo_nombre: archivo.nombre.slice(0, 255) };
  // Lo que escribió la persona manda; el PDF solo llena lo que está en blanco.
  if (lectura.fecha && !anterior.fecha_documento) registro.fecha_documento = lectura.fecha;
  if (tipo === 'boleta') {
    if (lectura.vencimiento && !anterior.vencimiento) registro.vencimiento = lectura.vencimiento;
    if (lectura.monto && !anterior.monto) registro.monto = String(lectura.monto);
  }
  await pool.query(`UPDATE compras_tarea SET registro_json = ?, registro_at = ? WHERE id = ?`, [JSON.stringify(registro), ahoraChileSQL(), t.id]);

  let tareaMarcada = false;
  if (t.estado !== 'HECHA') {
    await cambiarEstadoTarea(t.id, 'HECHA', {
      actorId: actor.id, actorNombre: actor.nombre,
      notaCierre: `${cfg.nombre} subido: ${archivo.nombre}${resumen ? ` (${resumen})` : ''}`.slice(0, 2000),
    });
    tareaMarcada = true;
  }
  return { negocioId, tareaMarcada, lectura: resumen, leido: !!resumen };
}

/** Se quitó un archivo de boleta/contrato: si era el que mostraba la tarea, pasa a mostrar el último que quede (o ninguno). La tarea no se reabre sola. */
export async function alQuitarArchivoDeTarea(negocioId: number, tipo: TipoDocTarea, urlQuitada: string): Promise<void> {
  const clave = CLAVE_DE_TIPO[tipo];
  const [rows] = await pool.query(`SELECT id, registro_json FROM compras_tarea WHERE negocio_id = ? AND catalogo_clave = ? LIMIT 1`, [negocioId, clave]) as any;
  const t = (rows as any[])[0]; if (!t?.registro_json) return;
  let reg: Record<string, string> = {};
  try { reg = JSON.parse(t.registro_json); } catch { return; }
  if (reg.archivo !== urlQuitada) return;
  const [quedan] = await pool.query(`SELECT archivo_url, archivo_nombre FROM compras_entrega_archivo WHERE negocio_id = ? AND tipo = ? ORDER BY id DESC LIMIT 1`, [negocioId, tipo]) as any;
  const ultimo = (quedan as any[])[0];
  if (ultimo) { reg.archivo = ultimo.archivo_url; reg.archivo_nombre = ultimo.archivo_nombre; } else { delete reg.archivo; delete reg.archivo_nombre; }
  await pool.query(`UPDATE compras_tarea SET registro_json = ?, registro_at = ? WHERE id = ?`, [JSON.stringify(reg), ahoraChileSQL(), t.id]);
}

/** Subida desde la propia tarea: guarda el archivo (R2 + «Entrega y acta») y la da por hecha. */
export async function subirArchivoDeTarea(p: {
  tareaId: number; archivo: { nombre: string; tipo: string; buffer: Buffer }; actorId: number; actorNombre: string | null;
}): Promise<ResultadoArchivoTarea> {
  const t = await tareaAdmiteArchivo(p.tareaId);
  if (!t) throw new Error('Esta tarea no recibe archivos.');
  const asignacion = await obtenerAsignacion(t.negocioId);
  if (!asignacion) throw new Error('Compras no está abierto para este negocio.');
  const url = await subirDocumentoR2(`compras/${asignacion.licitacionCodigo}/entrega-${t.tipo}`, p.archivo.nombre, p.archivo.buffer, p.archivo.tipo);
  try {
    await guardarEscaneoSinLeer(t.negocioId, t.tipo, { url, nombre: p.archivo.nombre }, p.actorId, p.actorNombre);
    return await aplicarArchivoATarea(t.negocioId, t.tipo, { url, nombre: p.archivo.nombre, buffer: p.archivo.buffer }, { id: p.actorId, nombre: p.actorNombre });
  } catch (e) {
    await borrarDocumentoR2(url).catch(() => {});   // la BD falló: el archivo recién subido no queda huérfano
    await pool.query(`DELETE FROM compras_entrega_archivo WHERE negocio_id = ? AND archivo_url = ?`, [t.negocioId, url]).catch(() => {});
    throw e;
  }
}
