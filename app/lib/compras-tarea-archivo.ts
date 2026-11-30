// app/lib/compras-tarea-archivo.ts
// Boleta de fiel cumplimiento y firma de contrato: el PDF se sube DENTRO de la tarea y la tarea se da por hecha sola
// (igual que la guía firmada o la factura de venta). Se lee, sin IA, la fecha, el vencimiento y el monto si el PDF trae texto.
// Pedido del dueño (30-nov-2026, 4152-22-LE26). Sin datos de empresa: sirve igual para cualquier cliente.
import pool from '@/app/lib/db';
import { cambiarEstadoTarea, obtenerAsignacion } from '@/app/lib/compras';
import { subirDocumentoR2, borrarDocumentoR2 } from '@/app/lib/r2';
import { ahoraChileSQL } from '@/app/lib/tz';
import { leerTextoDocTarea, resumenLectura } from '@/app/lib/compras-tarea-archivo-lectura';
import { TAREAS_CON_ARCHIVO } from '@/app/lib/compras-tarea-archivo-config';

export interface ResultadoArchivoTarea { negocioId: number; tareaMarcada: boolean; lectura: string; leido: boolean }

async function textoDelPdf(buffer: Buffer): Promise<string> {
  try {
    if (buffer.subarray(0, 4).toString() !== '%PDF') return '';
    const pdfParse = (await import('pdf-parse')).default;
    return (await pdfParse(buffer)).text || '';
  } catch (e) {
    console.warn('[compras/tarea-archivo] no se pudo leer el PDF:', String(e).slice(0, 150));
    return '';
  }
}

/** negocioId de la tarea y si admite archivo (null = no existe o no es una de las dos tareas). */
export async function tareaAdmiteArchivo(tareaId: number): Promise<{ negocioId: number; clave: string } | null> {
  const [rows] = await pool.query(`SELECT negocio_id, catalogo_clave FROM compras_tarea WHERE id = ? LIMIT 1`, [tareaId]) as any;
  const t = (rows as any[])[0];
  if (!t || !t.catalogo_clave || !TAREAS_CON_ARCHIVO[t.catalogo_clave]) return null;
  return { negocioId: Number(t.negocio_id), clave: String(t.catalogo_clave) };
}

export async function subirArchivoDeTarea(p: {
  tareaId: number; archivo: { nombre: string; tipo: string; buffer: Buffer }; actorId: number; actorNombre: string | null;
}): Promise<ResultadoArchivoTarea> {
  const [rows] = await pool.query(`SELECT negocio_id, catalogo_clave, estado, registro_json FROM compras_tarea WHERE id = ? LIMIT 1`, [p.tareaId]) as any;
  const t = (rows as any[])[0];
  const cfg = t?.catalogo_clave ? TAREAS_CON_ARCHIVO[t.catalogo_clave] : null;
  if (!t || !cfg) throw new Error('Esta tarea no recibe archivos.');
  const asignacion = await obtenerAsignacion(Number(t.negocio_id));
  if (!asignacion) throw new Error('Compras no está abierto para este negocio.');

  const lectura = leerTextoDocTarea(await textoDelPdf(p.archivo.buffer), cfg.tipo);
  const url = await subirDocumentoR2(`compras/${asignacion.licitacionCodigo}/${cfg.tipo}`, p.archivo.nombre, p.archivo.buffer, p.archivo.tipo);

  let anterior: Record<string, string> = {};
  try { anterior = t.registro_json ? JSON.parse(t.registro_json) : {}; } catch { /* registro ilegible: se rehace */ }
  const viejoUrl = anterior.archivo || null;
  const registro: Record<string, string> = { ...anterior, [cfg.siNo]: 'Sí', archivo: url, archivo_nombre: p.archivo.nombre.slice(0, 255) };
  // Lo que escribió la persona manda; el PDF solo llena lo que está en blanco.
  if (lectura.fecha && !anterior.fecha_documento) registro.fecha_documento = lectura.fecha;
  if (cfg.tipo === 'boleta') {
    if (lectura.vencimiento && !anterior.vencimiento) registro.vencimiento = lectura.vencimiento;
    if (lectura.monto && !anterior.monto) registro.monto = String(lectura.monto);
  }
  try {
    await pool.query(`UPDATE compras_tarea SET registro_json = ?, registro_at = ? WHERE id = ?`, [JSON.stringify(registro), ahoraChileSQL(), p.tareaId]);
  } catch (e) {
    await borrarDocumentoR2(url).catch(() => {});   // la BD falló: el archivo recién subido no queda huérfano
    throw e;
  }
  if (viejoUrl && viejoUrl !== url) await borrarDocumentoR2(viejoUrl).catch(() => {});

  const resumen = resumenLectura(lectura);
  let tareaMarcada = false;
  if (t.estado !== 'HECHA') {
    await cambiarEstadoTarea(p.tareaId, 'HECHA', {
      actorId: p.actorId, actorNombre: p.actorNombre,
      notaCierre: `${cfg.nombre} subido: ${p.archivo.nombre}${resumen ? ` (${resumen})` : ''}`.slice(0, 2000),
    });
    tareaMarcada = true;
  }
  return { negocioId: Number(t.negocio_id), tareaMarcada, lectura: resumen, leido: !!resumen };
}
