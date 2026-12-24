// app/api/negocios/[id]/comercial/route.ts
// MÓDULO "INFORMACIÓN COMERCIAL" — el auditor de la etapa ANEXOS.
//
//   GET   → checklist del negocio (lo materializa desde la viabilidad la primera vez) + resumen
//   POST  → { accion: 'resincronizar' } agrega los puntos nuevos tras un re-análisis
//           { accion: 'agregar', ... }  punto manual que la IA no vio
//   PATCH → { itemId, accion: 'CARGAR'|'APROBAR'|'OBSERVAR'|'REABRIR', ... }
//
// DOBLE FIRMA: el asistente CARGA, el asesor APRUEBA. Cada acción notifica al otro lado EN EL
// ACTO (SSE + campana), porque el flujo real es "sube a las 10:32, se aprueba a las 10:33" —
// un digest agrupado llegaría cuando la licitación ya cerró.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import { leerInformeViabilidad, fechaInformeViabilidad } from '@/app/lib/informe-viabilidad';
import { CLIENTE_ICA, clienteDeNegocio, docsVisiblesDeNegocio, filtroDocsVisibles } from '@/app/lib/tenant';
import pool from '@/app/lib/db';
import { registrarEvento } from '@/app/lib/historial';
import { publicarCambio } from '@/app/lib/sse-bus';
import { puedeVerNegocioAsignado, permisosDeUsuario, tienePermiso } from '@/app/lib/api-auth';
import { ahoraChileSQL } from '@/app/lib/tz';
import {
  generarItemsDesdeViabilidad, resumirChecklist, esLineaTecnica, transicion, tieneInformacionComercial,
  esPorLinea, modalidadDudosa, estadoDeBloque, lineasDelInforme, excluirYaExistentes, type EstadoItem,
  CLAVE_ITEM_PLAZO, rangoPlazoDeDescripcion, validarPlazoOfertado, reubicacionDeItemGuardado,
  itemsDesdeArchivosDeAnexo, casillasDeAnexosSeparados, CLAVE_ANEXO_SEPARADO, esAlertaDeCumplimiento, planDeReconciliacion, ordenarAnexosPorNumero, type FilaReconciliable,
  planDeLineasTecnicas, hayLineasTecnicasHuerfanas, type FilaLineaTecnicaExistente,
  planDeFilasPrecio, hayPreciosObsoletos, type FilaPrecioExistente,
  ACCIONES_ITEM, type AccionItem,
  tituloDesdeNombreDeArchivo, nombresDeArchivosConCasilla, slug, anexoSigueVigente,
} from '@/app/lib/checklist-comercial';
import { calcularSemaforo, causalesDeBloqueo } from '@/app/lib/semaforo-auditor';
import { leerCachePreguntas } from '@/app/lib/preguntas-respuestas';
import { revisarDeltaForo } from '@/app/lib/control-foro';
import { leerCongelamiento, yaCongelado } from '@/app/lib/congelamiento';
import { agregarDocumentos, bitacora } from '@/app/lib/checklist-comercial-db';
import { causalesAbiertasDeLinea } from '@/app/lib/auditor-comparador-db';
import { leerLineasOfertadas, lineasExcluidasDeNegocio, reproyectarDecisionGuardada } from '@/app/lib/lineas-oferta';

import { decidirGeneracion, type DocumentoCandidato, type BloqueGenerable } from '@/app/lib/auditor-generacion';
import { candadoDelNegocio } from '@/app/lib/auditor-prepostulacion';
import { motivoCandado } from '@/app/lib/auditor-prepostulacion-core';
import { normalizarEstado } from '@/app/lib/pipeline';
import { recalcularAlertasCosteo } from '@/app/lib/motor-comercial-recalculo';
import { presupuestoDeLaOferta, lineasConTopeNeto } from '@/app/lib/motor-comercial';
import { productosCrudosDeLinea } from '@/app/lib/auditor-tecnico-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  return { id: id ? parseInt(id) : null, rol };
}

// Exportado: reusado por la ruta hermana .../[itemId]/caracteristicas (Auditor Técnico, Fase 1).
export const COLS = `id, negocio_id, bloque, tipo, titulo, descripcion, criticidad, ponderacion, fuente_cita,
  origen, clave_origen, generable, plantilla_id, linea_numero, ofertamos, estado, valor_texto,
  valor_numero, observacion, orden,
  cargado_por, cargado_por_nombre, cargado_at, aprobado_por, aprobado_por_nombre, aprobado_at`;

/** Negocio + datos de la empresa con la que se postula (los que alimentan los anexos). */
export async function cargarNegocio(id: string) {
  const [rows] = await pool.query(
    `SELECT n.id, n.licitacion_codigo, n.licitacion_nombre, n.estado_pipeline, n.asignado_a,
            n.empresa_id, COALESCE(n.cliente_id, 1) AS cliente_id, n.licitacion_cierre, u.nombre AS asignado_nombre,
            e.razon_social, e.rut, e.direccion, e.region, e.giro, e.tipo_persona_juridica,
            e.representante_nombre, e.representante_rut, e.representante_cargo,
            e.email1, e.telefono1, e.banco_tipo_cuenta, e.banco_numero, e.banco_nombre
       FROM negocios n
       LEFT JOIN usuarios u ON u.id = n.asignado_a
       LEFT JOIN empresas e ON e.id = n.empresa_id
      WHERE n.id = ? AND n.activo = TRUE
      LIMIT 1`,
    [id],
  ) as any;
  return (rows as any[])[0] || null;
}

/** Informe de viabilidad guardado para ESA empresa (ICA: v3 preferido, v2 de respaldo; otra empresa: su propio informe v4). */
export async function leerInforme(codigo: string, clienteId: number): Promise<any | null> {
  try { return await leerInformeViabilidad(codigo, clienteId); } catch { return null; }
}

/** ¿Este usuario visa? Admin siempre; otro perfil solo con el permiso aprobar_comercial. */
export async function esAsesor(userId: number, rol: string | null): Promise<boolean> {
  if (rol === 'admin') return true;
  const p = await permisosDeUsuario(userId, rol);
  return !!p.aprobar_comercial;
}

/** ¿Puede aprobar DENTRO del Auditor? Quien visa (esAsesor) o quien tenga solo `auditor_aprobar`
 *  (05-oct-2026): aprueba en el Auditor sin abrirse lo comercial ni Compras; en Aprobaciones ve solo las opciones del Auditor. */
export async function puedeAprobarAuditor(userId: number, rol: string | null): Promise<boolean> {
  if (rol === 'admin') return true;
  const p = await permisosDeUsuario(userId, rol);
  return !!(p.aprobar_comercial || p.auditor_aprobar);
}

/** A quién avisar cuando el asistente carga algo: todos los que pueden visar. */
export async function asesores(clienteId = 1): Promise<Array<{ id: number; nombre: string }>> {
  try {
    const [rows] = await pool.query(
      // JSON_UNQUOTE(...)='true' y no `= TRUE`: comparar un valor JSON contra el booleano
      // de SQL depende de la versión de MySQL y falla en silencio (no encuentra a nadie).
      `SELECT id, nombre FROM usuarios
        WHERE activo = TRUE AND cliente_id = ?
          AND (rol = 'admin' OR JSON_UNQUOTE(JSON_EXTRACT(permisos, '$.aprobar_comercial')) = 'true')`,
      [clienteId],
    ) as any;
    return rows as any[];
  } catch {
    // Sin columna `permisos` (migración 28 pendiente) o sin `activo`: caer a los admin.
    try {
      const [rows] = await pool.query(`SELECT id, nombre FROM usuarios WHERE rol = 'admin' AND activo = TRUE AND cliente_id = ?`, [clienteId]) as any;
      return rows as any[];
    } catch { return []; }
  }
}

/**
 * ¿Están creadas las tablas? Las migraciones se aplican a mano en phpMyAdmin, así que el
 * módulo tiene que decir "falta la migración 48" en vez de reventar con un 500 opaco.
 */
async function migracionAplicada(): Promise<boolean> {
  try { await pool.query('SELECT 1 FROM checklist_comercial LIMIT 1'); return true; }
  catch { return false; }
}

/** Documentos de TODOS los puntos de un negocio, en una sola consulta (agrupados por item_id). */
async function leerDocumentosPorItem(negocioId: number): Promise<Map<number, any[]>> {
  const porItem = new Map<number, any[]>();
  try {
    const [rows] = await pool.query(
      `SELECT id, item_id, url, nombre, subido_por_nombre, subido_at
         FROM checklist_comercial_documentos WHERE negocio_id = ? ORDER BY subido_at, id`,
      [negocioId],
    ) as any;
    for (const r of rows as any[]) {
      const arr = porItem.get(r.item_id) || [];
      arr.push({ id: r.id, url: r.url, nombre: r.nombre, subidoPorNombre: r.subido_por_nombre, subidoAt: r.subido_at });
      porItem.set(r.item_id, arr);
    }
  } catch { /* migración 49 pendiente → cada punto queda sin documentos, no revienta */ }
  return porItem;
}

export // Resumen agregado (1 query, no N+1) por línea técnica — alimenta el nivel 1 de FilaLineaTecnica
// ("12 de 14 cumple") sin traer el detalle completo de características en cada carga de página.
async function leerResumenesTecnicos(negocioId: number): Promise<Map<number, any>> {
  const porItem = new Map<number, any>();
  try {
    const [rows] = await pool.query(
      `SELECT item_id,
              COUNT(*) AS total,
              SUM(veredicto = 'CUMPLE') AS cumplen,
              SUM(veredicto = 'NO_CUMPLE') AS no_cumplen,
              SUM(veredicto = 'CUMPLE_CON_COMPLEMENTO') AS con_complemento,
              SUM(veredicto IS NULL) AS sin_evaluar,
              SUM(pendiente_confirmacion_proveedor = 1) AS pendientes_proveedor
         FROM checklist_comercial_caracteristicas WHERE negocio_id = ? GROUP BY item_id`,
      [negocioId],
    ) as any;
    for (const r of rows as any[]) {
      porItem.set(r.item_id, {
        total: Number(r.total), cumplen: Number(r.cumplen), noCumplen: Number(r.no_cumplen),
        conComplemento: Number(r.con_complemento), sinEvaluar: Number(r.sin_evaluar),
        pendientesProveedor: Number(r.pendientes_proveedor),
      });
    }
  } catch { /* migración 50 pendiente → cada línea técnica queda sin resumen, no revienta */ }
  return porItem;
}

// licitacionCodigo (08-sep-2026, pedido del usuario): opcional — solo el GET principal de la
// pantalla lo pasa, para adjuntar `productos` (los nombres de los productos de CADA línea técnica,
// ej. una línea-paquete como "Tractor, Sistema de trasplante, Barre nieve…") sin tener que abrir
// el modal para saber que la línea trae más de un ítem. Los demás call-sites (acciones puntuales)
// no lo necesitan — sus respuestas no repintan esa lista, así que no vale la pena leer el informe
// en cada PATCH.
export async function leerItems(negocioId: number, licitacionCodigo?: string, clienteId = 1) {
  // Independientes entre sí: en paralelo (la base es remota, ~155 ms por consulta).
  const [[rows], documentos, resumenesTecnicos, informe] = await Promise.all([
    pool.query(
      `SELECT ${COLS} FROM checklist_comercial WHERE negocio_id = ? ORDER BY bloque, orden, id`,
      [negocioId],
    ) as Promise<any>,
    leerDocumentosPorItem(negocioId),
    leerResumenesTecnicos(negocioId),
    licitacionCodigo ? leerInforme(licitacionCodigo, clienteId).catch(() => null) : null,
  ]);
  return ordenarAnexosPorNumero(rows as any[]).map(r => ({
    ...r,
    generable: !!r.generable,
    ofertamos: r.ofertamos === null ? null : !!r.ofertamos,
    ponderacion: r.ponderacion === null ? null : Number(r.ponderacion),
    valor_numero: r.valor_numero === null ? null : Number(r.valor_numero),
    documentos: documentos.get(r.id) || [],
    resumen_tecnico: r.tipo === 'linea_tecnica' ? (resumenesTecnicos.get(r.id) || { total: 0, cumplen: 0, noCumplen: 0, conComplemento: 0, sinEvaluar: 0, pendientesProveedor: 0 }) : null,
    // Solo nombres (liviano) — el detalle de cada producto (marca/modelo/foto) sigue viviendo en
    // el modal, esto es únicamente para mostrar "esta línea trae N productos" sin abrirlo.
    productos: (r.tipo === 'linea_tecnica' && informe && r.linea_numero != null)
      ? productosCrudosDeLinea(informe, r.linea_numero).map(p => p.nombre)
      : null,
  }));
}

// agregarDocumentos y bitacora viven en app/lib/checklist-comercial-db.ts (el motor de
// comparación masiva las necesita y este route lo importa: dejarlas aquí sería un ciclo).
// Se re-exportan para no tocar a quienes ya las traían desde este módulo.
export { agregarDocumentos, bitacora };

/**
 * Materializa el checklist desde el informe. Idempotente: `INSERT IGNORE` contra la unique
 * (negocio_id, clave_origen), así que resincronizar tras un re-análisis AGREGA lo nuevo y
 * nunca pisa lo que el asesor ya aprobó.
 *
 * Exportada porque el SELECTOR DE LÍNEAS también la necesita: agregar una línea a la oferta tiene
 * que crear su fila de precio, y hasta el 2-sep-2026 no la creaba nadie (ver el PUT de
 * /lineas-oferta). Este GET solo la corre cuando el checklist está vacío o cuando la viabilidad es
 * más nueva, así que cambiar la selección no disparaba nada.
 */
export async function sincronizar(negocioId: number, codigo: string, informe: any): Promise<number> {
  // Si ya se decidió a qué líneas se oferta (selector de líneas, migración 78), no se genera
  // trabajo para las demás. Sin decisión devuelve null y se materializa todo, igual que antes.
  const lineasOfertadas = await leerLineasOfertadas(negocioId);
  let items = generarItemsDesdeViabilidad(informe, lineasOfertadas);
  if (!items.length) return 0;
  // Anexos separados que comparten número (un Formulario N°2 por producto): una casilla por archivo,
  // en lugar de la genérica del informe — ver casillasDeAnexosSeparados().
  let separados: ReturnType<typeof casillasDeAnexosSeparados> = { items: [], nombres: [], reemplazados: new Set() };
  try {
    const fdSep = await docsVisiblesDeNegocio(negocioId, codigo, 'dc');   // oficiales + los de ESTA empresa (nunca los privados de ICA)
    const [sepRows] = await pool.query(
      `SELECT dc.documento_nombre FROM documentos_cache dc
         JOIN documentos_generados_separar gs ON gs.documento_id = dc.id
        WHERE ${fdSep.sql}
          AND dc.categoria IN ('ANEXOS_ADMINISTRATIVOS', 'ANEXOS_TECNICOS', 'ANEXOS_ECONOMICOS', 'ANEXOS_OFERENTE')`,
      fdSep.params,
    ) as any;
    separados = casillasDeAnexosSeparados((sepRows as Array<{ documento_nombre: string }>).map(r => r.documento_nombre), items);
    items = items.filter(i => !separados.reemplazados.has(i.claveOrigen));
  } catch { /* sin la tabla de Separar (migración 89) queda como antes */ }
  const clavesVigentes = new Set(items.map(i => i.claveOrigen));

  // Los ARCHIVOS de anexo que bajaron de Mercado Público también mandan: si existe el archivo,
  // existe la casilla, aunque el informe no lo haya listado (986278-14-LE26 traía 5 anexos y el
  // Auditor mostraba 4 — faltaba el N°3 de UTP). Se excluye DOCUMENTOS_PROPIOS: ahí caen los
  // archivos que generó la app o subió el equipo, no los anexos de las bases.
  //
  // BUG REAL (7-sep-2026, reportado por el usuario: "a veces me salen los anexos de oferente"):
  // este filtro incluía 'ANEXOS_OFERENTE' — la caja CATCH-ALL de todo lo que el clasificador no
  // logró ubicar con claridad en Administrativo/Técnico/Económico. Cualquier archivo que cayera
  // ahí (sin clasificar todavía, o clasificado a mano en otra caja a propósito) igual generaba su
  // casilla en el Auditor, mezclando "esto se debe subir" con "esto ni siquiera se sabe qué es
  // todavía". Ahora solo las 3 cajas de anexos YA clasificados alimentan el checklist — moverlo a
  // Anexos Oferente lo saca de acá, y devolverlo a una de las 3 lo vuelve a traer (ver
  // limpiarCasillasDeArchivosMovidos más abajo para el sentido inverso).
  try {
    const fdAnexos = await docsVisiblesDeNegocio(negocioId, codigo);
    const [anexoRows] = await pool.query(
      `SELECT documento_nombre, categoria FROM documentos_cache
        WHERE ${fdAnexos.sql}
          AND categoria IN ('ANEXOS_ADMINISTRATIVOS', 'ANEXOS_TECNICOS', 'ANEXOS_ECONOMICOS', 'ANEXOS_OFERENTE')`,
      fdAnexos.params,
    ) as any;
    const yaConCasilla = new Set(separados.nombres);
    items = items.concat(itemsDesdeArchivosDeAnexo(
      nombresDeArchivosConCasilla(anexoRows as Array<{ documento_nombre: string; categoria: string }>).filter(n => !yaConCasilla.has(n)), items,
    ));
  } catch { /* si la consulta falla, el checklist igual se arma con lo del informe */ }

  // Cierra el hueco que el INSERT IGNORE de abajo no cubre: un re-análisis puede redactar el
  // MISMO Anexo/Formato N°X con otras palabras, y como clave_origen es el slug de ESE texto, el
  // UNIQUE(negocio_id, clave_origen) no lo detecta como repetido — ver excluirYaExistentes().
  // clave_origen, no bloque: un anexo técnico o económico también nace con clave 'anexo:...' y
  // hay que pescarlo igual — desde que bloqueDeAnexo() lo reparte, ya no vive siempre en
  // ADMINISTRATIVO (ver excluirYaExistentes()).
  const [existentesRows] = await pool.query(
    `SELECT titulo FROM checklist_comercial WHERE negocio_id = ? AND clave_origen LIKE 'anexo:%'`,
    [negocioId],
  );
  items = excluirYaExistentes(items, (existentesRows as Array<{ titulo: string }>).map(r => r.titulo))
    // Después del filtro: comparten número con la casilla genérica ya guardada y con las demás a propósito.
    .concat(separados.items);

  let nuevos = 0;
  for (const it of items) {
    const [r] = await pool.query(
      `INSERT IGNORE INTO checklist_comercial
         (negocio_id, licitacion_codigo, bloque, tipo, titulo, descripcion, criticidad, ponderacion,
          fuente_cita, origen, clave_origen, generable, linea_numero, orden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        negocioId, codigo, it.bloque, it.tipo, it.titulo, it.descripcion, it.criticidad,
        it.ponderacion, it.fuenteCita, it.origen, it.claveOrigen, it.generable ? 1 : 0,
        it.lineaNumero, it.orden,
      ],
    ) as any;
    if ((r as any).affectedRows) nuevos++;
  }

  await podarFilasObsoletas(negocioId, clavesVigentes, items.filter(i => i.claveOrigen.startsWith('anexo:')).map(i => i.titulo));
  await reubicarExistentes(negocioId);
  await reconciliarExistentes(negocioId);
  await reconciliarLineasTecnicas(negocioId, informe);
  await reconciliarFilasPrecio(negocioId, informe);
  await limpiarCasillasDeArchivosMovidos(negocioId, codigo);
  // La decisión del selector puede ser MÁS VIEJA que las filas recién creadas o reconciliadas:
  // sin volver a proyectarla, esas filas quedan sin marca y el bloque técnico muestra líneas que
  // no se ofertan como si fueran trabajo pendiente (1271359-92-LE26).
  await reproyectarDecisionGuardada(negocioId);
  // Word con varios anexos pegados → se cortan solos en segundo plano y vuelve a sincronizar para
  // que salgan sus casillas (ver anexos-separar-auto.ts).
  // Solo ICA: ese corte lee y escribe documentos bajo el código a secas (espacio de ICA). Las empresas-cliente no tienen el módulo Anexos.
  void clienteDeNegocio(negocioId).then(c => c === CLIENTE_ICA
    ? import('@/app/lib/anexos-separar-auto').then(m => m.separarAnexosAutomatico(codigo, async () => { await sincronizar(negocioId, codigo, informe); }))
    : undefined);
  return nuevos;
}

/**
 * Quita las casillas VÍRGENES que nacieron de un análisis anterior y que el análisis vigente ya no
 * trae (1090-17-LE26: el primer análisis lo vio por línea y el re-análisis lo dejó global; las
 * exigencias del primero seguían en el Auditor). Solo origen 'viabilidad', sin línea (las de línea las
 * resuelven reconciliarLineasTecnicas/reconciliarFilasPrecio) y sin ningún trabajo cargado.
 */
async function podarFilasObsoletas(negocioId: number, vigentes: Set<string>, titulosAnexosVigentes: string[] = []): Promise<void> {
  try {
    const [rows] = await pool.query(
      `SELECT c.id, c.clave_origen, c.titulo FROM checklist_comercial c
        WHERE c.negocio_id = ? AND c.origen = 'viabilidad' AND c.linea_numero IS NULL AND c.clave_origen IS NOT NULL
          AND c.estado = 'PENDIENTE' AND c.valor_texto IS NULL AND c.valor_numero IS NULL AND c.observacion IS NULL
          AND c.cargado_por IS NULL AND c.aprobado_por IS NULL
          AND NOT EXISTS (SELECT 1 FROM checklist_comercial_documentos d WHERE d.item_id = c.id)`,
      [negocioId],
    ) as any;
    const borrar = (rows as Array<{ id: number; clave_origen: string; titulo: string }>)
      .filter(r => !vigentes.has(r.clave_origen)
        && !(r.clave_origen.startsWith('anexo:') && anexoSigueVigente(String(r.titulo || ''), titulosAnexosVigentes)))
      .map(r => r.id);
    if (!borrar.length) return;
    await pool.query(`DELETE FROM checklist_comercial WHERE id IN (?)`, [borrar]);
    console.log(`[checklist] negocio ${negocioId}: ${borrar.length} casilla(s) virgen(es) de un análisis anterior quitadas.`);
  } catch (e) {
    console.error('[checklist] poda de casillas obsoletas falló (no bloquea):', String(e).slice(0, 200));
  }
}

/**
 * Borra las casillas 'ADMINISTRATIVO'/'documento' que itemsDesdeArchivosDeAnexo creó a partir de
 * un archivo real, cuando ESE archivo YA NO está en ninguna de las 3 cajas de anexos clasificados
 * (lo movieron a mano a otra caja, típicamente Anexos Oferente).
 *
 * BUG REAL (7-sep-2026, mismo reporte de "a veces me salen los anexos de oferente" — pero al
 * revés): sacar 'ANEXOS_OFERENTE' del filtro de arriba resuelve que no se generen casillas NUEVAS
 * para archivos sin clasificar, pero no dice nada de las que YA se habían generado antes de mover
 * el archivo — esas quedarían huérfanas para siempre, mostrando "Adjuntar" para un documento que
 * el usuario decidió sacar de esa caja. Pedido explícito del usuario: "si muevo uno de admin a
 * anexos oferente se me salga del auditor técnico".
 *
 * SOLO se borra si la casilla sigue VIRGEN (PENDIENTE, sin documento adjunto, sin valor, sin
 * observación, sin firmas) — si alguien ya la trabajó, mover el archivo de caja después no debe
 * destruir esa evidencia. `clave_origen` (`anexo:archivo:<slug del título>`) es la misma clave
 * determinista con la que itemsDesdeArchivosDeAnexo la creó; se compara contra los documentos que
 * SIGUEN vigentes en las 3 cajas para saber cuáles perdieron su archivo de origen.
 */
async function limpiarCasillasDeArchivosMovidos(negocioId: number, codigo: string): Promise<void> {
  const PREFIJO = 'anexo:archivo:';
  // Las de anexos separados (CLAVE_ANEXO_SEPARADO) se limpian igual: se vuelve a separar y el archivo viejo se va.
  const quitarPrefijo = (c: string) => c.startsWith(CLAVE_ANEXO_SEPARADO) ? c.slice(CLAVE_ANEXO_SEPARADO.length) : c.slice(PREFIJO.length);
  try {
    const [filas] = await pool.query(
      `SELECT c.id, c.clave_origen, c.estado, c.valor_texto, c.valor_numero, c.observacion,
              c.cargado_por, c.aprobado_por,
              (SELECT COUNT(*) FROM checklist_comercial_documentos d WHERE d.item_id = c.id) AS n_docs
         FROM checklist_comercial c
        WHERE c.negocio_id = ? AND c.bloque = 'ADMINISTRATIVO' AND c.tipo = 'documento'
          AND (c.clave_origen LIKE ? OR c.clave_origen LIKE ?)`,
      [negocioId, `${PREFIJO}%`, `${CLAVE_ANEXO_SEPARADO}%`],
    ) as any;
    const virgenes = (filas as any[]).filter(f =>
      f.estado === 'PENDIENTE' && Number(f.n_docs) === 0 && f.valor_texto == null
      && f.valor_numero == null && f.observacion == null && f.cargado_por == null && f.aprobado_por == null);
    if (!virgenes.length) return;

    const fdDocs = await docsVisiblesDeNegocio(negocioId, codigo);
    const [docsRows] = await pool.query(
      `SELECT documento_nombre, categoria FROM documentos_cache
        WHERE ${fdDocs.sql}
          AND categoria IN ('ANEXOS_ADMINISTRATIVOS', 'ANEXOS_TECNICOS', 'ANEXOS_ECONOMICOS', 'ANEXOS_OFERENTE')`,
      fdDocs.params,
    ) as any;
    const slugsVigentes = new Set(
      nombresDeArchivosConCasilla(docsRows as Array<{ documento_nombre: string; categoria: string }>).map(n => slug(tituloDesdeNombreDeArchivo(n))),
    );

    const aBorrar = virgenes
      .filter(f => !slugsVigentes.has(quitarPrefijo(String(f.clave_origen))))
      .map(f => f.id);
    if (!aBorrar.length) return;

    await pool.query(`DELETE FROM checklist_comercial_documentos WHERE item_id IN (?)`, [aBorrar]).catch(() => {});
    await pool.query(`DELETE FROM checklist_comercial WHERE id IN (?)`, [aBorrar]);
  } catch (e) {
    console.error('[checklist] limpieza de casillas de archivos movidos falló (no bloquea):', String(e).slice(0, 200));
  }
}

/**
 * Saca de circulación las filas de precio de una modalidad que ya no es la del informe — ver
 * planDeFilasPrecio() para el caso real (un `precio:total` de cuando la licitación se creía suma
 * alzada, sumándose a los precios por línea y duplicando el total ofertado).
 */
export async function reconciliarFilasPrecio(negocioId: number, informe: any): Promise<void> {
  try {
    const [rows] = await pool.query(
      `SELECT id, clave_origen, ofertamos, estado, valor_numero, valor_texto, observacion,
              cargado_por, aprobado_por
         FROM checklist_comercial
        WHERE negocio_id = ? AND bloque = 'COMERCIAL' AND tipo = 'precio'`,
      [negocioId],
    ) as any;
    const filas: FilaPrecioExistente[] = (rows as any[]).map(r => ({
      id: r.id,
      claveOrigen: r.clave_origen ?? null,
      ofertamos: r.ofertamos == null ? null : !!r.ofertamos,
      virgen: r.estado === 'PENDIENTE' && r.valor_numero == null && r.valor_texto == null
        && r.observacion == null && r.cargado_por == null && r.aprobado_por == null,
    }));
    if (!filas.length) return;

    const plan = planDeFilasPrecio(filas, informe);
    if (plan.desactivar.length) {
      await pool.query(`UPDATE checklist_comercial SET ofertamos = 0 WHERE id IN (?)`, [plan.desactivar]);
    }
    if (plan.borrar.length) {
      await pool.query(`DELETE FROM checklist_comercial_documentos WHERE item_id IN (?)`, [plan.borrar]).catch(() => {});
      await pool.query(`DELETE FROM checklist_comercial WHERE id IN (?)`, [plan.borrar]);
    }
  } catch (e) {
    console.error('[checklist] reconciliación de filas de precio falló (no bloquea):', String(e).slice(0, 200));
  }
}

/**
 * Pone las filas `linea_tecnica` al día con las líneas REALES del informe — ver
 * planDeLineasTecnicas() para el porqué y para el caso real que lo motivó.
 *
 * Solo borra filas vírgenes de líneas que ya no existen y refresca título/descripción de las que
 * sí existen. Nunca toca una fila con trabajo: esa se avisa en pantalla (checklistDesalineado del
 * selector de líneas) para que la resuelva una persona.
 */
export async function reconciliarLineasTecnicas(negocioId: number, informe: any): Promise<void> {
  try {
    const [rows] = await pool.query(
      `SELECT c.id, c.linea_numero, c.titulo, c.descripcion, c.estado, c.observacion,
              c.cargado_por, c.aprobado_por,
              (SELECT COUNT(*) FROM checklist_comercial_documentos d WHERE d.item_id = c.id) AS n_docs,
              (SELECT COUNT(*) FROM checklist_comercial_caracteristicas k WHERE k.item_id = c.id) AS n_carac
         FROM checklist_comercial c
        WHERE c.negocio_id = ? AND c.tipo = 'linea_tecnica'`,
      [negocioId],
    ) as any;
    const filas: FilaLineaTecnicaExistente[] = (rows as any[]).map(r => ({
      id: r.id,
      lineaNumero: r.linea_numero == null ? null : Number(r.linea_numero),
      titulo: r.titulo,
      descripcion: r.descripcion,
      virgen: r.estado === 'PENDIENTE' && Number(r.n_docs) === 0 && Number(r.n_carac) === 0
        && r.observacion == null && r.cargado_por == null && r.aprobado_por == null,
    }));
    if (!filas.length) return;

    const plan = planDeLineasTecnicas(filas, informe);
    for (const r of plan.retitular) {
      await pool.query(`UPDATE checklist_comercial SET titulo = ?, descripcion = ? WHERE id = ?`,
        [r.titulo, r.descripcion, r.id]);
    }
    if (plan.borrar.length) {
      await pool.query(`DELETE FROM checklist_comercial_documentos WHERE item_id IN (?)`, [plan.borrar]).catch(() => {});
      await pool.query(`DELETE FROM checklist_comercial_caracteristicas WHERE item_id IN (?)`, [plan.borrar]).catch(() => {});
      await pool.query(`DELETE FROM checklist_comercial WHERE id IN (?)`, [plan.borrar]);
    }
    if (plan.conflictivas.length) {
      console.warn(`[checklist] negocio ${negocioId}: ${plan.conflictivas.length} línea(s) técnica(s) con trabajo ya no existen en el informe — se dejan intactas:`,
        plan.conflictivas.map(c => `#${c.id} L${c.lineaNumero}`).join(', '));
    }
  } catch (e) {
    console.error('[checklist] reconciliación de líneas técnicas falló (no bloquea):', String(e).slice(0, 200));
  }
}

/**
 * Pone al día el checklist de TODOS los negocios de una licitación que ya lo tienen, justo después de
 * un análisis nuevo. Antes la sanación solo ocurría cuando alguien abría la pantalla del checklist:
 * hasta entonces la pestaña de viabilidad ofrecía una sola línea y avisaba "numeración antigua"
 * (1057448-45-LP26, 5-oct-2026). Hace lo mismo que el GET —sincronizar + reconciliar—, así que solo
 * agrega lo que falta y borra filas vírgenes de líneas que ya no existen; nunca toca trabajo cargado.
 */
export async function sanarChecklistDeLicitacion(codigo: string, clienteId: number): Promise<void> {
  try {
    const informe = await leerInforme(codigo, clienteId);
    if (!informe) return;
    const [rows] = await pool.query(`SELECT DISTINCT negocio_id FROM checklist_comercial WHERE licitacion_codigo = ?`, [codigo]) as any;
    for (const r of rows as Array<{ negocio_id: number }>) {
      await sincronizar(r.negocio_id, codigo, informe);
      await reconciliarLineasTecnicas(r.negocio_id, informe);
      await reconciliarFilasPrecio(r.negocio_id, informe);
      await reproyectarDecisionGuardada(r.negocio_id);
    }
  } catch (e) {
    console.error(`[checklist] sanar checklist de ${codigo} falló (no bloquea):`, String(e).slice(0, 200));
  }
}

/**
 * Fusiona duplicados y bloqueantes-que-citan-un-anexo YA guardados — ver planDeReconciliacion().
 * Solo borra filas vírgenes; si alguien las trabajó, las deja como están.
 */
async function reconciliarExistentes(negocioId: number): Promise<void> {
  try {
    const [rows] = await pool.query(
      `SELECT c.id, c.bloque, c.tipo, c.titulo, c.descripcion, c.clave_origen, c.ponderacion,
              c.estado, c.valor_texto, c.valor_numero, c.observacion, c.cargado_por, c.aprobado_por,
              (SELECT COUNT(*) FROM checklist_comercial_documentos d WHERE d.item_id = c.id) AS n_docs
         FROM checklist_comercial c WHERE c.negocio_id = ?`,
      [negocioId],
    ) as any;
    const filas: FilaReconciliable[] = (rows as any[]).map(r => ({
      id: r.id, bloque: r.bloque, tipo: r.tipo, titulo: r.titulo, descripcion: r.descripcion,
      clave_origen: r.clave_origen, ponderacion: r.ponderacion == null ? null : Number(r.ponderacion),
      virgen: r.estado === 'PENDIENTE' && Number(r.n_docs) === 0 && r.valor_texto == null
        && r.valor_numero == null && r.observacion == null && r.cargado_por == null && r.aprobado_por == null,
    }));
    const plan = planDeReconciliacion(filas);
    for (const cambio of plan.absorber) {
      if (cambio.descripcion !== undefined) {
        await pool.query(`UPDATE checklist_comercial SET descripcion = ? WHERE id = ?`, [cambio.descripcion, cambio.id]);
      }
      if (cambio.ponderacion !== undefined) {
        await pool.query(`UPDATE checklist_comercial SET ponderacion = ? WHERE id = ?`, [cambio.ponderacion, cambio.id]);
      }
    }
    if (plan.borrar.length) {
      await pool.query(`DELETE FROM checklist_comercial_documentos WHERE item_id IN (?)`, [plan.borrar]).catch(() => {});
      await pool.query(`DELETE FROM checklist_comercial WHERE id IN (?)`, [plan.borrar]);
    }
  } catch (e) {
    console.error('[checklist] reconciliación de duplicados falló (no bloquea):', String(e).slice(0, 200));
  }
}

/** Mueve al bloque/sección correctos las filas insertadas con la clasificación vieja — ver
 *  reubicacionDeItemGuardado(). Solo bloque/tipo: estado, valores y firmas quedan intactos. */
async function reubicarExistentes(negocioId: number): Promise<void> {
  try {
    const [rows] = await pool.query(
      `SELECT id, clave_origen, titulo, bloque, tipo FROM checklist_comercial WHERE negocio_id = ?`,
      [negocioId],
    );
    for (const row of rows as any[]) {
      const destino = reubicacionDeItemGuardado(row);
      if (!destino) continue;
      await pool.query(`UPDATE checklist_comercial SET bloque = ?, tipo = ? WHERE id = ?`,
        [destino.bloque, destino.tipo, row.id]);
    }
  } catch {
    /* nunca romper la sincronización por un reacomodo visual */
  }
}

/** ¿El informe de viabilidad se guardó DESPUÉS de la última vez que se materializó el checklist?
 *  Dos lecturas de una fila cada una — mucho más barato que correr sincronizar() a ciegas. */
async function viabilidadMasNuevaQueChecklist(negocioId: number, codigo: string, clienteId: number): Promise<boolean> {
  try {
    const viab = await fechaInformeViabilidad(codigo, clienteId);
    const [rows] = await pool.query(`SELECT MAX(created_at) AS checklist FROM checklist_comercial WHERE negocio_id = ?`, [negocioId]);
    const check = (rows as any[])[0]?.checklist;
    if (!viab || !check) return false;
    return viab.getTime() > new Date(check).getTime();
  } catch {
    return false;   // nunca romper la pantalla por esto: en el peor caso queda el botón manual
  }
}

/** Semáforo + causales de bloqueo del negocio (Fase 3, spec §9) — a partir de lo que ya se leyó
 *  (items con su resumen_tecnico adjunto) más la fecha de cierre, sin queries nuevas. */
function semaforoDelNegocio(negocio: any, items: any[]) {
  // Si la oferta ya salió (postulada, en adjudicación, ganada o perdida) el plazo de cierre no es
  // un riesgo: sin esto una licitación GANADA mostraba "el plazo de cierre ya venció" en rojo.
  const yaPostulada = ['POSTULADA', 'POSIBLE_ADJ', 'ADJUDICADA', 'PERDIDA'].includes(negocio.estado_pipeline);
  const horasRestantes = negocio.licitacion_cierre && !yaPostulada
    ? (new Date(negocio.licitacion_cierre).getTime() - Date.now()) / 3_600_000
    : null;

  // Las características de las líneas técnicas ya no pesan acá: salieron del Checklist y las resuelve el Auditor (ver esLineaTecnica).
  const itemsNoCumpleSinResolver = 0, itemsPendientesProveedor = 0;

  const bloqueAprobado = (bloque: string) => {
    const del = estadoDeBloque(items.filter(i => i.bloque === bloque));
    return del === 'APROBADO' || del === 'SIN_ITEMS';
  };
  const bloqueTecnicoAprobado = bloqueAprobado('TECNICO');
  const bloqueComercialAprobado = bloqueAprobado('COMERCIAL');

  const resumen = resumirChecklist(items);
  const semaforo = calcularSemaforo({
    horasRestantes,
    bloqueantesPendientes: resumen.bloqueantesPendientes,
    faltaAprobacionVigente: !bloqueTecnicoAprobado || !bloqueComercialAprobado,
  });
  const causales = causalesDeBloqueo({
    bloqueantesPendientes: resumen.bloqueantesPendientes,
    itemsNoCumpleSinResolver, itemsPendientesProveedor,
    bloqueTecnicoAprobado, bloqueComercialAprobado, horasRestantes,
    // Compras y Postulación no se venden a las empresas-cliente (no están en MODULOS_ACTIVABLES): sus textos no las mencionan.
    sinComprasNiAnexos: (negocio.cliente_id ?? CLIENTE_ICA) !== CLIENTE_ICA,
  });

  return { semaforo, causales, horasRestantes };
}

// ═══ GET ════════════════════════════════════════════════════════════════════════
/**
 * Decide, para los bloques COMERCIAL y TÉCNICO, si ya se puede generar su anexo. Todo el juicio
 * vive en auditor-generacion.ts (módulo puro y testeado); acá solo se juntan los datos.
 *
 * Los documentos candidatos son SIEMPRE los .docx que se bajaron de Mercado Público, con la
 * categoría que anexos-dividir.ts les puso al separarlos. Nunca una plantilla nuestra: por eso se
 * excluye DOCUMENTOS_PROPIOS, que es donde caen los archivos que la app ya generó.
 */
const CATEGORIA_CAJA_A_ANEXO: Record<string, DocumentoCandidato['categoria']> = {
  ANEXOS_ADMINISTRATIVOS: 'administrativo',
  ANEXOS_TECNICOS: 'tecnico',
  ANEXOS_ECONOMICOS: 'economico',
  ANEXOS_OFERENTE: 'sin_clasificar',
};

async function decidirGeneracionDeBloques(negocio: any, itemsYa?: any[]) {
  const fdBloques = filtroDocsVisibles(Number(negocio.cliente_id) || 1, negocio.licitacion_codigo);
  const [[docRows], [costeoRows], items] = await Promise.all([
    pool.query(
      `SELECT id, documento_nombre, categoria, documento_url_local FROM documentos_cache
        WHERE ${fdBloques.sql} AND categoria <> 'DOCUMENTOS_PROPIOS'
          AND (documento_nombre LIKE '%.docx' OR documento_nombre LIKE '%.doc')`,
      fdBloques.params,
    ) as Promise<any>,
    pool.query(
      `SELECT id FROM checklist_comercial_costeo WHERE negocio_id = ? AND vigente = 1 LIMIT 1`,
      [negocio.id],
    ) as Promise<any>,
    // Los items que el GET ya leyó (solo usa estado/bloque/ofertamos/valor_*): no se vuelven a pedir.
    itemsYa ?? leerItems(negocio.id, negocio.licitacion_codigo, negocio.cliente_id),
  ]);
  const documentos: DocumentoCandidato[] = (docRows as any[]).map(d => ({
    id: d.id, nombre: d.documento_nombre, url: d.documento_url_local,
    categoria: CATEGORIA_CAJA_A_ANEXO[d.categoria] ?? 'sin_clasificar',
  }));
  const hayCosteoVigente = (costeoRows as any[]).length > 0;

  // Sin las alertas de cumplimiento: viven en su propia sección y no son parte del bloque que
  // genera el anexo (ver esAlertaDeCumplimiento). Con ellas dentro, el mensaje decía "faltan 31
  // puntos" mientras el encabezado del bloque mostraba 28.
  const porBloque = (b: BloqueGenerable) => items
    .filter((i: any) => i.bloque === b && !esAlertaDeCumplimiento(i) && !esLineaTecnica(i))
    .map((i: any) => ({ estado: i.estado, ofertamos: i.ofertamos }));

  // ¿El bloque COMERCIAL ya tiene algo APROBADO y con valor cargado? (ver el comentario en
  // decidirGeneracion) — si sí, no hace falta exigir además un costeo para generar el anexo.
  const hayDatosAuditorComercial = items.some((i: any) =>
    i.bloque === 'COMERCIAL' && i.ofertamos !== false && i.estado === 'APROBADO'
    && (i.valor_texto || i.valor_numero != null),
  );

  return {
    COMERCIAL: decidirGeneracion({ bloque: 'COMERCIAL', items: porBloque('COMERCIAL'), hayCosteoVigente, hayDatosAuditorComercial, documentos }),
    TECNICO: decidirGeneracion({ bloque: 'TECNICO', items: porBloque('TECNICO'), hayCosteoVigente, documentos }),
  };
}

export async function GET(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { id } = await params;

  try {
    const negocio = await cargarNegocio(id);
    if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    if (!(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

    const activo = tieneInformacionComercial(negocio.estado_pipeline);
    // Tres lecturas independientes a la vez (la base es remota). La del foro es solo el caché que ya dejó el cron.
    const foroCacheP = activo ? leerCachePreguntas(negocio.licitacion_codigo).catch(() => null) : Promise.resolve(null);
    const [migracionOk, informe] = await Promise.all([migracionAplicada(), leerInforme(negocio.licitacion_codigo, negocio.cliente_id)]);
    if (!migracionOk) {
      return NextResponse.json({
        success: true, migracionPendiente: true, activo: tieneInformacionComercial(negocio.estado_pipeline),
        items: [], resumen: resumirChecklist([]), puedeAprobar: false, sinViabilidad: false,
        modalidad: null, empresa: null,
        semaforo: 'VERDE' as const, causalesBloqueo: [], horasRestantesCierre: null,
      });
    }

    let items = await leerItems(negocio.id);
    // Primera entrada a ANEXOS: se materializa el checklist. Solo si la etapa está activa,
    // para no generar trabajo en licitaciones que aún están en análisis.
    //
    // …y si el checklist YA existe pero la viabilidad se re-analizó después, se vuelve a
    // sincronizar sola. Antes la condición era solo `items.length === 0`, así que un re-análisis
    // que descubría anexos nuevos NO se reflejaba acá hasta que alguien apretara "Resincronizar"
    // a mano — el informe mostraba 11 anexos y el auditor seguía con los 7 del primer análisis,
    // que es justo el punto donde no se puede confiar en el checklist. sincronizar() es
    // INSERT IGNORE contra la unique (negocio_id, clave_origen): agrega lo nuevo y jamás pisa lo
    // que el asesor ya cargó o aprobó. Se compara contra la fecha del informe para no correr los
    // ~20 INSERT en cada carga de pantalla, solo cuando de verdad hay algo más nuevo.
    if (activo && informe && (items.length === 0 || await viabilidadMasNuevaQueChecklist(negocio.id, negocio.licitacion_codigo, negocio.cliente_id))) {
      await sincronizar(negocio.id, negocio.licitacion_codigo, informe);
      items = await leerItems(negocio.id);
    }

    // AUTO-SANACIÓN DE LÍNEAS TÉCNICAS (03-sep-2026, 1271359-92-LE26). Un checklist materializado
    // con una numeración de líneas vieja no se arregla solo: la sincronización de arriba solo
    // corre cuando el informe es más nuevo que el checklist, y estos negocios ya pasaron por ahí.
    // El chequeo no cuesta consultas (compara lo ya leído contra el informe) y solo escribe
    // cuando de verdad sobran filas — después de la primera vez deja de dispararse.
    if (activo && informe && (hayLineasTecnicasHuerfanas(items, informe) || hayPreciosObsoletos(items, informe))) {
      await reconciliarLineasTecnicas(negocio.id, informe);
      await reconciliarFilasPrecio(negocio.id, informe);
      await reproyectarDecisionGuardada(negocio.id);
      items = await leerItems(negocio.id);
    }

    // AUTO-SANACIÓN DE LÍNEAS RESUELTAS (23-sep-2026, 611669-17-LE26). Una línea técnica con todas
    // sus características resueltas no puede quedar en PENDIENTE: o se auto-aprueba (todo CUMPLE)
    // o pasa a CARGADO para que el asesor la apruebe. Un camino que escribía veredictos sin
    // reevaluar la línea la dejó atascada, sin botón para aprobarla.
    if (activo) {
      // intentarAutoTransicion vuelve sin hacer nada si la línea no tiene características, o le queda alguna sin evaluar o por confirmar
      // al proveedor: esos datos ya vienen en resumen_tecnico, así que no se consulta línea por línea (eran ~12 consultas en cada carga).
      const atascadas = items.filter((i: any) => i.tipo === 'linea_tecnica' && i.estado === 'PENDIENTE'
        && i.resumen_tecnico && i.resumen_tecnico.total > 0 && i.resumen_tecnico.sinEvaluar === 0 && i.resumen_tecnico.pendientesProveedor === 0);
      if (atascadas.length > 0) {
        try {
          const { intentarAutoTransicion } = await import('./[itemId]/caracteristicas/route');
          for (const it of atascadas) await intentarAutoTransicion(it, negocio.id, userId, 'Sistema');
          items = await leerItems(negocio.id);
        } catch (e) { console.error('[comercial][GET] auto-sanación de líneas falló:', String(e)); }
      }
    }

    // ── Control de cambios del foro (Fase 6, spec §11) ──────────────────────────────
    // Solo lee el CACHÉ ya scrapeado por el cron (preguntas_respuestas_cache) — nunca abre un
    // navegador real en el camino de una petición GET normal. Si el foro cambió desde la última
    // revisión, revierte a OBSERVADO cualquier bloque TECNICO/COMERCIAL que ya estuviera
    // APROBADO y avisa — por eso `items` se vuelve a leer si hubo delta.
    let cambiosForo: Awaited<ReturnType<typeof revisarDeltaForo>> = [];
    if (activo) {
      try {
        const foroCache = await foroCacheP;
        if (foroCache && foroCache.preguntas.length > 0) {
          cambiosForo = await revisarDeltaForo({
            negocioId: negocio.id, licitacionCodigo: negocio.licitacion_codigo, licitacionNombre: negocio.licitacion_nombre,
            asignadoA: negocio.asignado_a, asignadoNombre: negocio.asignado_nombre,
            preguntasActuales: foroCache.preguntas, bitacora, asesores: () => asesores(negocio.cliente_id),
          });
          if (cambiosForo.length > 0) items = await leerItems(negocio.id);
        }
      } catch (e) { console.error('[comercial][GET] control-foro falló:', String(e)); }
    }
    // Lecturas finales independientes entre sí → a la vez (antes eran ~10 consultas una tras otra).
    const enPrePostulacion = ['ANEXOS', 'ANEXO_LISTO', 'VISADO'].includes(normalizarEstado(negocio.estado_pipeline));
    const [foroSnapshotInfo, congelamiento, generacion, puedeAprobar, candado] = await Promise.all([
      (async () => {
        let info: { ultimoDelta: any[]; ultimoDeltaAt: string | null; bloquesRevertidos: string[] } | null = null;
        try {
          const [rows] = await pool.query(
            `SELECT ultimo_delta, ultimo_delta_at, bloques_revertidos FROM checklist_comercial_foro_snapshot WHERE negocio_id = ? LIMIT 1`,
            [negocio.id],
          ) as any;
          const row = (rows as any[])[0];
          if (row?.ultimo_delta) {
            info = {
              ultimoDelta: JSON.parse(row.ultimo_delta),
              ultimoDeltaAt: row.ultimo_delta_at,
              bloquesRevertidos: row.bloques_revertidos ? row.bloques_revertidos.split(',') : [],
            };
          }
        } catch { /* migración 54 pendiente */ }
        return info;
      })(),
      leerCongelamiento(negocio.id, rol),
      decidirGeneracionDeBloques(negocio, items),
      puedeAprobarAuditor(userId, rol),
      // PRE-POSTULACIÓN (30-sep-2026): mientras el certificado de admisibilidad tenga causales abiertas o quede un compromiso
      // técnico-administrativo sin confirmar, no se generan los anexos. Solo aplica en las etapas previas a postular y a los negocios
      // que ya trabajan con el Auditor unificado (candadoDelNegocio devuelve null si no: el flujo anterior no se toca).
      activo && enPrePostulacion ? candadoDelNegocio(negocio.id, negocio.licitacion_codigo) : Promise.resolve(null),
    ]);

    const { semaforo, causales, horasRestantes } = semaforoDelNegocio(negocio, items);
    if (candado && !candado.puedeGenerarAnexos) {
      const motivo = motivoCandado(candado);
      for (const b of ['COMERCIAL', 'TECNICO'] as const) generacion[b] = { puede: false, motivo, documentoSugerido: null, alternativas: [] };
      causales.push(...candado.causales.map(c => ({ codigo: c.codigo, descripcion: c.descripcion, rutaDesbloqueo: c.rutaDesbloqueo })));
    }

    return NextResponse.json({
      success: true,
      activo,
      sinViabilidad: !informe,
      items,
      congelado: congelamiento ? { congeladoAt: congelamiento.congeladoAt, congeladoPorNombre: congelamiento.congeladoPorNombre } : null,
      foroSnapshot: foroSnapshotInfo,
      resumen: resumirChecklist(items),
      semaforo, causalesBloqueo: causales, horasRestantesCierre: horasRestantes,
      // ¿Ya se puede generar el anexo económico / técnico desde acá? Ver auditor-generacion.ts:
      // la UI muestra el botón o el motivo por el que todavía no, nunca un botón muerto.
      generacion,
      puedeAprobar,
      esAsignado: Number(negocio.asignado_a) === Number(userId),
      modalidad: {
        porLinea: informe ? esPorLinea(informe) : false,
        dudosa: informe ? modalidadDudosa(informe) : true,
        tipo: informe?.modalidad?.tipo ?? null,
        comoSeAdjudica: informe?.adjudicacion?.resultado ?? informe?.modalidad?.como_se_adjudica ?? null,
      },
      empresa: negocio.empresa_id ? {
        id: negocio.empresa_id, razon_social: negocio.razon_social, rut: negocio.rut,
        direccion: negocio.direccion, region: negocio.region, giro: negocio.giro,
        tipo_persona_juridica: negocio.tipo_persona_juridica,
        representante_nombre: negocio.representante_nombre, representante_rut: negocio.representante_rut,
        representante_cargo: negocio.representante_cargo, email1: negocio.email1, telefono1: negocio.telefono1,
        banco_tipo_cuenta: negocio.banco_tipo_cuenta, banco_numero: negocio.banco_numero, banco_nombre: negocio.banco_nombre,
      } : null,
    });
  } catch (error) {
    console.error('[comercial][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

// ═══ POST — resincronizar / agregar punto manual ════════════════════════════════
export async function POST(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { id } = await params;

  try {
    const negocio = await cargarNegocio(id);
    if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    if (!(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });
    if (await yaCongelado(negocio.id, rol))
      return NextResponse.json({ error: 'Este negocio ya se postuló: el Auditor Técnico quedó congelado, de solo lectura.' }, { status: 409 });

    const body = await request.json().catch(() => ({}));
    const accion = String(body.accion || 'resincronizar');

    if (accion === 'resincronizar') {
      const informe = await leerInforme(negocio.licitacion_codigo, negocio.cliente_id);
      if (!informe) return NextResponse.json({ error: 'Esta licitación aún no tiene informe de viabilidad.' }, { status: 400 });
      const nuevos = await sincronizar(negocio.id, negocio.licitacion_codigo, informe);
      const items = await leerItems(negocio.id);
      return NextResponse.json({ success: true, nuevos, items, resumen: resumirChecklist(items) });
    }

    if (accion === 'agregar') {
      const titulo = String(body.titulo || '').trim();
      if (!titulo) return NextResponse.json({ error: 'Falta el título del punto.' }, { status: 400 });
      const bloque = ['ADMINISTRATIVO', 'TECNICO', 'COMERCIAL'].includes(body.bloque) ? body.bloque : 'ADMINISTRATIVO';
      const clave = `manual:${Date.now()}:${titulo.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 80)}`;
      const [ins] = await pool.query(
        `INSERT INTO checklist_comercial
           (negocio_id, licitacion_codigo, bloque, tipo, titulo, descripcion, criticidad, origen, clave_origen, orden)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, 999)`,
        [negocio.id, negocio.licitacion_codigo, bloque, body.tipo === 'dato' ? 'dato' : 'documento',
         titulo.slice(0, 280), body.descripcion || null,
         body.criticidad === 'ADMISIBILIDAD_DURA' ? 'ADMISIBILIDAD_DURA' : 'INFORMATIVO', clave],
      ) as any;
      const items = await leerItems(negocio.id);
      // itemId: «Traer desde Documentos» crea el punto y le carga el archivo en seguida.
      return NextResponse.json({ success: true, itemId: ins.insertId, items, resumen: resumirChecklist(items) });
    }

    return NextResponse.json({ error: 'Acción desconocida' }, { status: 400 });
  } catch (error) {
    console.error('[comercial][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

// ═══ PATCH — cargar / aprobar / observar / reabrir ══════════════════════════════
export async function PATCH(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { id } = await params;

  try {
    const negocio = await cargarNegocio(id);
    if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    if (!(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });
    // Congelado (spec §12.1): registro histórico inmutable, no reabrible — nada se escribe.
    // Admin puede saltarse el bloqueo para hacer pruebas (27-ago-2026, ver congelamiento.ts).
    if (await yaCongelado(negocio.id, rol))
      return NextResponse.json({ error: 'Este negocio ya se postuló: el Auditor Técnico quedó congelado como registro histórico, de solo lectura.' }, { status: 409 });

    const body = await request.json().catch(() => ({}));
    const itemId = Number(body.itemId);
    // ACUSAR/DESACUSAR son el acuse de lectura de las alertas de cumplimiento: no pasan por
    // transicion() (que solo modela la doble firma) y se resuelven antes, más abajo.
    const accion = String(body.accion || '') as AccionItem;
    // La lista blanca vive en checklist-comercial.ts (módulo puro) para que un test pueda
    // comprobar que todo lo que la pantalla manda está permitido — ver ACCIONES_ITEM.
    if (!itemId || !ACCIONES_ITEM.includes(accion as AccionItem))
      return NextResponse.json({ error: `Petición inválida (acción "${accion}" no reconocida).` }, { status: 400 });

    const [rows] = await pool.query(
      `SELECT ${COLS} FROM checklist_comercial WHERE id = ? AND negocio_id = ? LIMIT 1`,
      [itemId, negocio.id],
    ) as any;
    const item = (rows as any[])[0];
    if (!item) return NextResponse.json({ error: 'Punto no encontrado' }, { status: 404 });

    const nombreActor = request.headers.get('x-user-nombre') || (await nombreDe(userId)) || 'Usuario';

    // ── Eliminar un documento (error de carga). Cualquiera que pueda cargar puede corregirlo,
    // igual que "Corregir" ya permite reemplazar texto/precio. Si el punto ya estaba APROBADO,
    // sacarle una evidencia lo devuelve a revisión: no puede quedar "aprobado" con menos respaldo
    // del que el asesor vio.
    if (accion === 'ELIMINAR_DOCUMENTO') {
      const documentoId = Number(body.documentoId);
      if (!documentoId) return NextResponse.json({ error: 'Falta el documento a eliminar' }, { status: 400 });
      const [docRows] = await pool.query(
        `SELECT id, nombre FROM checklist_comercial_documentos WHERE id = ? AND item_id = ?`,
        [documentoId, itemId],
      ) as any;
      const doc = (docRows as any[])[0];
      if (!doc) return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });

      await pool.query(`DELETE FROM checklist_comercial_documentos WHERE id = ?`, [documentoId]);

      // Si ese era el ÚLTIMO documento, el punto queda sin ninguna evidencia — no puede seguir
      // "por aprobar" ni "aprobado" con cero respaldo. BUG REAL (07-sep-2026): antes solo se
      // demotaba APROBADO→CARGADO y ahí quedaba para siempre, aunque ya no hubiera ningún
      // documento que revisar. Con 0 documentos el punto vuelve a PENDIENTE, tal como si nunca
      // se hubiera cargado nada.
      const [[{ quedan }]] = await pool.query(
        `SELECT COUNT(*) AS quedan FROM checklist_comercial_documentos WHERE item_id = ?`,
        [itemId],
      ) as any;
      const nuevoEstado = quedan > 0
        ? (item.estado === 'APROBADO' ? 'CARGADO' : item.estado)
        : 'PENDIENTE';
      if (nuevoEstado !== item.estado) {
        if (nuevoEstado === 'PENDIENTE') {
          await pool.query(
            `UPDATE checklist_comercial
                SET estado = 'PENDIENTE', observacion = NULL,
                    cargado_por = NULL, cargado_por_nombre = NULL, cargado_at = NULL,
                    aprobado_por = NULL, aprobado_por_nombre = NULL, aprobado_at = NULL
              WHERE id = ?`,
            [itemId],
          );
        } else {
          await pool.query(
            `UPDATE checklist_comercial SET estado = 'CARGADO', aprobado_por = NULL, aprobado_por_nombre = NULL, aprobado_at = NULL WHERE id = ?`,
            [itemId],
          );
        }
      }
      await bitacora(itemId, negocio.id, 'ELIMINAR_DOCUMENTO', item.estado, nuevoEstado, `Eliminó "${doc.nombre}"`, userId, nombreActor);
      publicarCambio('checklist_comercial');
      const items = await leerItems(negocio.id);
      return NextResponse.json({ success: true, items, resumen: resumirChecklist(items) });
    }

    const visa = await puedeAprobarAuditor(userId, rol);
    if ((accion === 'APROBAR' || accion === 'OBSERVAR' || accion === 'REABRIR') && !visa)
      return NextResponse.json({ error: 'Solo el asesor puede visar los puntos.' }, { status: 403 });
    if (accion === 'ELIMINAR_ITEM' && !visa)
      return NextResponse.json({ error: 'Solo el asesor puede eliminar un punto del checklist.' }, { status: 403 });

    const anterior = item.estado as EstadoItem;

    // ── ELIMINAR ITEM: válvula manual contra un duplicado que el dedupe automático no fusionó ──
    // Mismo espíritu que planDeReconciliacion (ver checklist-comercial.ts): irreversible, así que
    // solo la usa el asesor. No valida "virgen" — a diferencia del dedupe automático, esto lo pide
    // una persona mirando la pantalla, que puede decidir borrar incluso un punto ya trabajado (el
    // caso real: aprobó por error el duplicado y quiere sacarlo). El frontend es el que avisa si
    // el punto tiene evidencia antes de confirmar.
    if (accion === 'ELIMINAR_ITEM') {
      await bitacora(itemId, negocio.id, 'ELIMINAR_ITEM', anterior, anterior, `Eliminó el punto "${item.titulo}"`, userId, nombreActor);
      await pool.query(`DELETE FROM checklist_comercial_documentos WHERE item_id = ?`, [itemId]).catch(() => {});
      await pool.query(`DELETE FROM checklist_comercial_caracteristicas WHERE item_id = ?`, [itemId]).catch(() => {});
      await pool.query(`DELETE FROM checklist_comercial WHERE id = ?`, [itemId]);
      publicarCambio('checklist_comercial');
      const items = await leerItems(negocio.id);
      return NextResponse.json({ success: true, items, resumen: resumirChecklist(items) });
    }

    // ── ACUSE DE LECTURA de una alerta de cumplimiento ────────────────────────────────────────
    // Las "Alertas de cumplimiento" no son documentos que alguien entregue: son condiciones de las
    // bases que hay que TENER PRESENTES (cotizar el 100%, no despachar con cobro adicional, la
    // garantía que se exige recién al adjudicar). No hay nada que el asesor pueda auditar ahí, y
    // hacerlas pasar por la doble firma llenaba su cola de trabajo con 14 filas por licitación que
    // solo podía aprobar a ciegas.
    //
    // El asistente marca que las LEYÓ y queda la firma de quién y cuándo — así no hay excusa de
    // "no lo vi", que es exactamente para lo que sirven. Se guarda como APROBADO porque es el
    // estado que en todo el sistema significa "este punto ya no está pendiente" (avance, semáforo,
    // bloqueantes); pero `aprobado_por` queda en NULL a propósito: NADIE lo aprobó, y escribir ahí
    // al asistente haría que la fila dijera "Aprobó Fulano" sin que ningún asesor la haya visto.
    // La firma va en `cargado_por`, que la pantalla muestra como "Visto por".
    if (accion === 'ACUSAR' || accion === 'DESACUSAR') {
      if (!esAlertaDeCumplimiento(item))
        return NextResponse.json(
          { error: 'El acuse de lectura es solo para las alertas de cumplimiento; este punto se carga y se visa.' },
          { status: 400 });

      const visto = accion === 'ACUSAR';
      const ahoraAcuse = ahoraChileSQL();
      await pool.query(
        `UPDATE checklist_comercial
            SET estado = ?, observacion = NULL,
                cargado_por = ?, cargado_por_nombre = ?, cargado_at = ?,
                aprobado_por = NULL, aprobado_por_nombre = NULL, aprobado_at = NULL
          WHERE id = ?`,
        visto
          ? ['APROBADO', userId, nombreActor, ahoraAcuse, itemId]
          : ['PENDIENTE', null, null, null, itemId],
      );
      await bitacora(itemId, negocio.id, accion, anterior, visto ? 'APROBADO' : 'PENDIENTE',
        visto ? 'Marcó que leyó esta condición' : 'Deshizo el acuse de lectura', userId, nombreActor);
      // A propósito NO se avisa a los asesores: el punto entero es que esto no llega a su cola.
      publicarCambio('checklist_comercial');
      const itemsTrasAcuse = await leerItems(negocio.id);
      return NextResponse.json({ success: true, items: itemsTrasAcuse, resumen: resumirChecklist(itemsTrasAcuse) });
    }

    // ── Marcar/desmarcar una línea que NO se oferta. No es una transición de estado: es
    // decidir que ese punto no entra en la oferta, así que sale del cálculo de avance.
    if (accion === 'CARGAR' && item.tipo === 'precio' && body.ofertamos === false) {
      await pool.query(
        `UPDATE checklist_comercial SET ofertamos = 0, valor_numero = NULL, estado = 'PENDIENTE' WHERE id = ?`,
        [itemId],
      );
      await bitacora(itemId, negocio.id, 'EDITAR', anterior, 'PENDIENTE', 'No se oferta esta línea', userId, nombreActor);
      const items = await leerItems(negocio.id);
      publicarCambio('checklist_comercial');
      return NextResponse.json({ success: true, items, resumen: resumirChecklist(items) });
    }

    // ── El plazo ofertado no puede pasarse del máximo admisible ────────────────────────────
    // Se valida acá y no solo en la pantalla: fuera de rango la oferta entera es inadmisible, así
    // que ni cargarlo ni visarlo debe ser posible por ninguna vía (caso real 2724-35-LP26: 31
    // días cargados y aprobados contra un tope de 30).
    if ((accion === 'CARGAR' || accion === 'APROBAR') && item.clave_origen === CLAVE_ITEM_PLAZO) {
      const texto = accion === 'CARGAR' ? String(body.valorTexto ?? '') : String(item.valor_texto || '');
      const v = validarPlazoOfertado(texto, rangoPlazoDeDescripcion(item.descripcion));
      if (v.nivel === 'error')
        return NextResponse.json({ error: v.mensaje }, { status: 400 });
    }

    // Certificado de admisibilidad del comparador de fichas (PROMPT 4, PARTE IX): una línea con causales
    // de inadmisibilidad NO cumplidas o pendientes no se aprueba — "debe permitir señalar el ítem
    // exacto que impide subir la oferta". Solo aplica a líneas que ya pasaron por el comparador, y un
    // administrador conserva la potestad total.
    if (accion === 'APROBAR' && item.tipo === 'linea_tecnica' && !(await tienePermiso(request, 'aprobar_linea_tecnica'))) {
      const abiertas = await causalesAbiertasDeLinea(item.id, item.criticidad);
      if (abiertas?.length) {
        const detalle = abiertas.slice(0, 3).map(c => `"${c.causal.slice(0, 70)}" (${c.estado.replace('_', ' ').toLowerCase()})`).join('; ');
        return NextResponse.json({
          error: `No se puede aprobar la línea: ${abiertas.length} causal(es) de inadmisibilidad sin cerrar — ${detalle}${abiertas.length > 3 ? '…' : ''}. Ver el certificado de admisibilidad.`,
        }, { status: 409 });
      }
    }

    const nuevo = transicion(anterior, accion);
    if (!nuevo) return NextResponse.json({ error: `No se puede ${accion.toLowerCase()} un punto en estado ${anterior}.` }, { status: 400 });

    if (accion === 'OBSERVAR' && !String(body.observacion || '').trim())
      return NextResponse.json({ error: 'La observación es obligatoria: el asistente necesita saber qué corregir.' }, { status: 400 });

    const ahora = ahoraChileSQL();

    if (accion === 'CARGAR') {
      // El asistente carga evidencia. Si el punto ya estaba aprobado, vuelve a CARGADO: un
      // valor aprobado que cambia sin que nadie lo vea es justo lo que esto viene a evitar.
      //
      // Para tipo='precio' esto es una edición MANUAL — pero es a propósito temporal: prioridad
      // siempre al costeo (pedido del usuario, 03-sep-2026: "que sea manual y automático pero
      // siempre prioridad al automático, pero que se pueda modificar manual"). Nada la protege de
      // el próximo guardado del costeo — ver ingresarVersionCosteo en comercial/costeo/route.ts,
      // que resincroniza CUALQUIER ítem 'precio' que no esté APROBADO, sea cual sea su origen. El
      // único freno real es aprobar el punto: ESO sí queda fijo hasta que el asesor lo reabra.
      const nuevoValorNumero = body.valorNumero != null && body.valorNumero !== ''
        ? Number(body.valorNumero) : item.valor_numero;
      await pool.query(
        `UPDATE checklist_comercial
            SET estado = 'CARGADO', valor_texto = ?, valor_numero = ?,
                ofertamos = ?, observacion = NULL,
                cargado_por = ?, cargado_por_nombre = ?, cargado_at = ?,
                aprobado_por = NULL, aprobado_por_nombre = NULL, aprobado_at = NULL
          WHERE id = ?`,
        [
          body.valorTexto ?? item.valor_texto ?? null,
          nuevoValorNumero,
          item.tipo === 'precio' ? 1 : item.ofertamos,
          userId, nombreActor, ahora, itemId,
        ],
      );
      // Documentos: SE ACUMULAN, nunca se reemplazan — un punto puede necesitar varias evidencias.
      const nuevosDocs = Array.isArray(body.documentos)
        ? body.documentos.filter((d: any) => d?.url && d?.nombre).map((d: any) => ({ url: String(d.url), nombre: String(d.nombre) }))
        : [];
      await agregarDocumentos(itemId, negocio.id, nuevosDocs, userId, nombreActor);
    } else if (accion === 'APROBAR') {
      await pool.query(
        `UPDATE checklist_comercial
            SET estado = 'APROBADO', observacion = NULL,
                aprobado_por = ?, aprobado_por_nombre = ?, aprobado_at = ?
          WHERE id = ?`,
        [userId, nombreActor, ahora, itemId],
      );
    } else if (accion === 'OBSERVAR') {
      await pool.query(
        `UPDATE checklist_comercial
            SET estado = 'OBSERVADO', observacion = ?,
                aprobado_por = NULL, aprobado_por_nombre = NULL, aprobado_at = NULL
          WHERE id = ?`,
        [String(body.observacion).trim().slice(0, 2000), itemId],
      );
    } else { // REABRIR
      await pool.query(
        `UPDATE checklist_comercial
            SET estado = 'PENDIENTE', aprobado_por = NULL, aprobado_por_nombre = NULL, aprobado_at = NULL
          WHERE id = ?`,
        [itemId],
      );
    }

    await bitacora(itemId, negocio.id, accion, anterior, nuevo, body.observacion || null, userId, nombreActor);

    // ── Aviso instantáneo al otro lado del circuito ──────────────────────────────
    const lic = { licitacionCodigo: negocio.licitacion_codigo, licitacionNombre: negocio.licitacion_nombre };
    if (accion === 'CARGAR') {
      // Al asesor: hay algo esperando su visto bueno. Uno por asesor, en el acto.
      for (const a of await asesores(negocio.cliente_id)) {
        if (Number(a.id) === Number(userId)) continue;   // no avisarse a sí mismo
        await registrarEvento({
          tipo: 'COMERCIAL_POR_APROBAR', ...lic,
          usuarioId: a.id, usuarioNombre: a.nombre,
          actorId: userId, actorNombre: nombreActor,
          mensaje: `${nombreActor} cargó "${item.titulo}" y espera tu aprobación`,
          metadata: { negocioId: negocio.id, itemId, bloque: item.bloque },
        });
      }
    } else if (accion === 'APROBAR' || accion === 'OBSERVAR') {
      // Al asistente: aprobado o devuelto. El rebote también avisa, no solo la subida.
      if (negocio.asignado_a && Number(negocio.asignado_a) !== Number(userId)) {
        await registrarEvento({
          tipo: accion === 'APROBAR' ? 'COMERCIAL_APROBADO' : 'COMERCIAL_OBSERVADO', ...lic,
          usuarioId: negocio.asignado_a, usuarioNombre: negocio.asignado_nombre,
          actorId: userId, actorNombre: nombreActor,
          mensaje: accion === 'APROBAR'
            ? `${nombreActor} aprobó "${item.titulo}"`
            : `${nombreActor} observó "${item.titulo}": ${String(body.observacion).trim().slice(0, 160)}`,
          metadata: { negocioId: negocio.id, itemId, bloque: item.bloque },
        });
      }
    }
    // Si lo que cambió fue un PRECIO, las alertas del costeo quedaron obsoletas: se recalculan acá
    // mismo. BUG REAL (19-ago-2026, 3489-29-LP26): se calculaban solo al SUBIR el costeo y quedaban
    // congeladas, así que tras corregir el precio ofertado la alerta seguía citando la cifra vieja
    // — mostraba dos montos que ya no existían en ninguna parte. Ver motor-comercial-recalculo.ts.
    if (item.tipo === 'precio') {
      try {
        const informe = await leerInforme(negocio.licitacion_codigo, negocio.cliente_id);
        const lineasPublicadas = informe ? lineasDelInforme(informe) : [];
        const excluidas = await lineasExcluidasDeNegocio(negocio.id, lineasPublicadas.map(l => l.linea));
        await recalcularAlertasCosteo({
          negocioId: negocio.id,
          lineasPublicadas: lineasConTopeNeto(informe, lineasPublicadas),
          lineasExcluidas: excluidas,
          presupuestoPublicado: presupuestoDeLaOferta(informe, lineasPublicadas, excluidas),
        });
      } catch (e) {
        // Recalcular es una mejora del diagnóstico, no parte de guardar el precio: si falla, el
        // precio igual quedó guardado y las alertas se refrescan en la próxima subida de costeo.
        console.warn('[comercial][PATCH] no se pudieron recalcular las alertas del costeo:', String(e));
      }
    }

    publicarCambio('checklist_comercial');

    const items = await leerItems(negocio.id);
    return NextResponse.json({ success: true, items, resumen: resumirChecklist(items) });
  } catch (error) {
    console.error('[comercial][PATCH]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}


export async function nombreDe(userId: number): Promise<string | null> {
  try {
    const [rows] = await pool.query('SELECT nombre FROM usuarios WHERE id = ? LIMIT 1', [userId]) as any;
    return (rows as any[])[0]?.nombre ?? null;
  } catch { return null; }
}
