// app/lib/anexos-datos.ts
// Frente E.1 — puente entre las rutas de la app (DB + R2) y el módulo puro de relleno
// (anexos-rellenar.ts, que solo trabaja con buffers en memoria). Aísla las dos rutas
// (analizar/generar) de tener que duplicar la misma consulta y el mismo fetch.
import { fetchConTimeout } from '@/app/lib/fetch-timeout';
import pool from '@/app/lib/db';
import type { EmpresaCampos } from '@/app/lib/anexos-ia-motor';
import { conCamposDerivados, fechaLargaChile, camposDelCodigoLicitacion } from '@/app/lib/anexos-derivados';
import { convertirDocADocx, convertirPdfADocx } from '@/app/lib/anexos-doc-legacy';
import { parsearCosteo, itemsPrecioDeCosteo, type ItemCosteoPrecio } from '@/app/lib/motor-comercial';
import { obtenerItemsCosteoDelEditor } from '@/app/lib/costeo-editor';
import { ocrTieneHuecos, esTextoBasuraOCR } from '@/app/lib/zai-ocr';
import { getMercadoPublicoClient } from '@/app/lib/mercado-publico';
import { MONEDA_LABEL_MAP } from '@/app/types/mercado-publico.types';
import { ocsParaExperiencia } from '@/app/lib/ordenes-compra';
import type { DatosAuditorAnexo, LineaTecnicaAuditor, ItemComercialAuditor, FichaLineaAuditor } from '@/app/lib/anexos-auditor-fuente';
import { repararLetras } from '@/app/lib/reparar-letras';

export interface DocumentoBase {
  bufferOriginal: Buffer;
  nombreOriginal: string;
}

export interface DocumentoYEmpresa extends DocumentoBase {
  empresa: EmpresaCampos;
}

// Carga y normaliza el .doc/.docx crudo de la licitación (sin nada de empresa/negocio) — el único
// puente que comparten cargarDocumentoYEmpresa (relleno, necesita además la ficha de la empresa) y
// anexos-separar (solo necesita el documento, se usa ANTES de rellenar nada).
export async function cargarDocumentoBase(codigo: string, documentoId: string): Promise<DocumentoBase> {
  const [docRows] = await pool.query(
    // Sin filtro de categoría a propósito: el clasificador de Mercado Público a veces mete un
    // anexo real en otra caja (BASES_ADMINISTRATIVAS, OTROS, sin clasificar…) — cualquier .doc/
    // .docx descargado de la licitación es candidato, no solo los que cayeron en ANEXOS_OFERENTE.
    `SELECT documento_nombre, documento_url_local
       FROM documentos_cache WHERE id = ? AND licitacion_codigo = ? LIMIT 1`,
    [documentoId, codigo],
  );
  const doc = (docRows as any[])[0];
  if (!doc) throw new Error('Documento no encontrado en esta licitación');

  const nombre: string = doc.documento_nombre || '';
  const esDocx = /\.docx$/i.test(nombre);
  const esDocLegado = !esDocx && /\.doc$/i.test(nombre);
  if (!esDocx && !esDocLegado) {
    throw new Error('Solo se soportan documentos Word (.doc o .docx), este no lo es');
  }

  const resDoc = await fetchConTimeout(doc.documento_url_local);
  if (!resDoc.ok) throw new Error(`No se pudo bajar el documento original (HTTP ${resDoc.status})`);
  const bufferDescargado = Buffer.from(await resDoc.arrayBuffer());

  // .doc legado (Word 97-2003, binario OLE) no se puede editar directo — se convierte a .docx
  // en el conversor del VPS (LibreOffice headless) antes de analizar/rellenar/separar.
  const bufferOriginal = esDocLegado ? await convertirDocADocx(bufferDescargado) : bufferDescargado;
  const nombreOriginal = esDocLegado ? nombre.replace(/\.doc$/i, '.docx') : nombre;

  return { bufferOriginal, nombreOriginal };
}

// Variante de cargarDocumentoBase para el anexo económico en .xlsx/.xlsm — sin conversión (exceljs
// lee el .xlsx directo, no hace falta LibreOffice) y sin datos de empresa (el motor de Excel solo
// rellena precio unitario, nunca campos de identidad).
export async function cargarDocumentoXlsx(codigo: string, documentoId: string): Promise<DocumentoBase> {
  const [docRows] = await pool.query(
    `SELECT documento_nombre, documento_url_local
       FROM documentos_cache WHERE id = ? AND licitacion_codigo = ? LIMIT 1`,
    [documentoId, codigo],
  );
  const doc = (docRows as any[])[0];
  if (!doc) throw new Error('Documento no encontrado en esta licitación');

  const nombreOriginal: string = doc.documento_nombre || '';
  if (!/\.(xlsx|xlsm)$/i.test(nombreOriginal)) {
    throw new Error('Solo se soportan planillas Excel (.xlsx/.xlsm), esta no lo es');
  }

  const resDoc = await fetchConTimeout(doc.documento_url_local);
  if (!resDoc.ok) throw new Error(`No se pudo bajar el documento original (HTTP ${resDoc.status})`);
  const bufferOriginal = Buffer.from(await resDoc.arrayBuffer());

  return { bufferOriginal, nombreOriginal };
}

// Variante de cargarDocumentoBase SOLO para /api/anexos/separar (14-ago-2026, pedido explícito
// del usuario: "sacar los anexos de un PDF y dejarlos en Word, sin tocar el PDF"). También acepta
// .pdf, convertido a .docx con el mismo conversor LibreOffice que ya usan los .doc legados — la
// única diferencia real es el Content-Type que le indica al conversor qué extensión escribir (ver
// convertirPdfADocx). NO se usa para rellenar (cargarDocumentoYEmpresa/cargarDocumentoBase de
// arriba siguen solo con .doc/.docx): un PDF convertido es una aproximación de LibreOffice de la
// estructura del documento, no una plantilla Word real con sus casillas — separarlo en fragmentos
// es razonablemente seguro, pero mandarlo al motor de auto-relleno arriesgaría escribir sobre una
// estructura que no es la que el organismo publicó de verdad.
export type DocumentoParaSeparar =
  | ({ tipo: 'docx' } & DocumentoBase)
  // PDF ESCANEADO: se devuelve el archivo TAL CUAL, sin pasar por LibreOffice. Sus anexos se
  // separan por geometría y OCR (anexos-pdf-secciones.ts + anexos-pdf-dividir.ts), recortando el
  // PDF original en vez de reconstruirlo en Word — que es además lo correcto para presentar en el
  // portal: el archivo que se sube sigue siendo el que publicó el organismo.
  | ({ tipo: 'pdf_escaneado' } & DocumentoBase);

export async function cargarDocumentoParaSeparar(codigo: string, documentoId: string): Promise<DocumentoParaSeparar> {
  const [docRows] = await pool.query(
    `SELECT documento_nombre, documento_url_local, metodo_extraccion
       FROM documentos_cache WHERE id = ? AND licitacion_codigo = ? LIMIT 1`,
    [documentoId, codigo],
  );
  const doc = (docRows as any[])[0];
  if (!doc) throw new Error('Documento no encontrado en esta licitación');

  const nombre: string = doc.documento_nombre || '';
  const esDocx = /\.docx$/i.test(nombre);
  const esDocLegado = !esDocx && /\.doc$/i.test(nombre);
  const esPdf = !esDocx && !esDocLegado && /\.pdf$/i.test(nombre);
  if (!esDocx && !esDocLegado && !esPdf) {
    throw new Error('Solo se soportan documentos Word (.doc/.docx) o PDF, este no lo es');
  }

  const resDoc = await fetchConTimeout(doc.documento_url_local);
  if (!resDoc.ok) throw new Error(`No se pudo bajar el documento original (HTTP ${resDoc.status})`);
  const bufferDescargado = Buffer.from(await resDoc.arrayBuffer());

  if (esDocLegado) {
    return { tipo: 'docx', bufferOriginal: await convertirDocADocx(bufferDescargado), nombreOriginal: nombre.replace(/\.doc$/i, '.docx') };
  }
  if (esPdf) {
    // ¿Este PDF tiene texto real o es un escaneo? `metodo_extraccion` lo sabe (lo cachea el
    // análisis de lectura previo) y 'pdf-text' es el ÚNICO método que confirma texto real. Antes,
    // cualquier otra respuesta era un error duro: LibreOffice no hace OCR y habría convertido la
    // imagen a un .docx vacío, así que avisar era mejor que separar "con éxito" pura basura.
    //
    // Ya no hace falta rendirse (25-ago-2026, caso 545774-35-LE26 de San Miguel, que publica sus
    // 7 formatos pegados al final del decreto escaneado): un PDF sin texto se separa por su
    // GEOMETRÍA, recortando el original. Se sigue prefiriendo la vía Word cuando hay texto real,
    // porque un .docx editable es más cómodo de completar que un PDF; el recorte es para cuando
    // esa vía no existe.
    //
    // Sin dato cacheado (documento nunca analizado) se toma el camino del escaneo: es el que
    // funciona en los dos casos — sobre un PDF de texto la geometría igual encuentra las tablas —
    // mientras que mandarlo a LibreOffice sin saber arriesga el .docx vacío de siempre.
    if (doc.metodo_extraccion === 'pdf-text') {
      return { tipo: 'docx', bufferOriginal: await convertirPdfADocx(bufferDescargado), nombreOriginal: nombre.replace(/\.pdf$/i, '.docx') };
    }
    return { tipo: 'pdf_escaneado', bufferOriginal: bufferDescargado, nombreOriginal: nombre };
  }
  return { tipo: 'docx', bufferOriginal: bufferDescargado, nombreOriginal: nombre };
}

// `empresaId` viaja como parámetro del cliente (query string en /analizar, body en /generar) sin
// ningún cruce contra la licitación — auditoría 12-ago-2026: a diferencia de `documentoId` (que
// SÍ está scopeado arriba con `AND licitacion_codigo = ?`), nada impedía pedir el anexo de ESTA
// licitación con los datos de CUALQUIER otra empresa activa del sistema. Las dos rutas son
// admin-only, así que no es una fuga entre tenants (un admin ya puede ver cualquier empresa),
// pero sí un guardarraíl de negocio real: sin esto, un `empresaId` viejo/equivocado en el cliente
// genera en silencio un anexo legal con la razón social/RUT de OTRA empresa. Mismo criterio de
// "activo, el más reciente" que ya usa el guardarraíl de congelamiento en /api/anexos/generar.
//
// Extraído a su propio helper (antes vivía inline en cargarDocumentoYEmpresa) para que el relleno
// de PDF escaneado (cargarDocumentoPdfYEmpresa, anexos-pdf-rellenar.ts) lo reuse tal cual: la
// ficha de empresa enriquecida (ciudad/comuna, fecha_hoy, datos de la licitación) es la MISMA sea
// cual sea el formato del documento que se está rellenando.
export async function cargarEmpresaEnriquecida(codigo: string, empresaId: string): Promise<EmpresaCampos> {
  const [negocioRows] = await pool.query(
    `SELECT empresa_id FROM negocios WHERE licitacion_codigo = ? AND activo = TRUE ORDER BY id DESC LIMIT 1`,
    [codigo],
  );
  const negocio = (negocioRows as any[])[0];
  if (negocio?.empresa_id != null && String(negocio.empresa_id) !== String(empresaId)) {
    throw new Error('La empresa indicada no es la asignada a esta licitación');
  }

  const [empRows] = await pool.query(
    `SELECT razon_social, rut, direccion, region, giro, tipo_persona_juridica, fecha_sociedad,
            fecha_escritura, notaria, numero_repertorio, fojas_numero_anio,
            representante_nombre, representante_rut, representante_cargo, representante_profesion,
            email1, telefono1, banco_tipo_cuenta, banco_numero, banco_nombre, banco_email,
            banco_titular_nombre, banco_titular_rut, firma_url, timbre_url
       FROM empresas WHERE id = ? AND activo = TRUE LIMIT 1`,
    [empresaId],
  );
  const empresaCruda = (empRows as any[])[0] as EmpresaCampos | undefined;
  if (!empresaCruda) throw new Error('Empresa no encontrada');
  // Ciudad/comuna (extraídas de la dirección), región completa y fecha de hoy — ver
  // anexos-derivados.ts. Se agregan ACÁ, en el único puente que usan las rutas de relleno
  // (analizar/generar/PDF), para que ninguna pueda quedarse con el registro crudo por olvido.
  // Los datos de LA LICITACIÓN (código, organismo, monto, fechas — ver obtenerLicitacionParaAnexo)
  // se fusionan en el mismo punto, por la misma razón.
  //
  // FECHA (14-ago-2026, pedido explícito del usuario, instructivo interno "Presentacion_Creacion_
  // Anexos_FINAL_CON_EJEMPLOS.pdf" punto 7): "fecha_hoy" — la fecha con la que se firma y presenta
  // la oferta — se basa en la FECHA DE CIERRE vigente de la licitación, no en el reloj del momento
  // en que se genera el anexo. Antes usaba `new Date()` (la hora real del servidor): un anexo
  // preparado varios días antes del cierre quedaba fechado con el día de la preparación, no con el
  // día de cierre que pide la política de la empresa. Se obtiene la licitación PRIMERO (antes tenía
  // el orden invertido) para tener la fecha de cierre disponible al llamar a conCamposDerivados —
  // sin cierre disponible (MP lento/caído, o licitación sin fecha), se degrada al reloj real, igual
  // que siempre.
  const { campos: datosLicitacion, fechaCierre } = await obtenerLicitacionParaAnexo(codigo);
  const fusionada = { ...conCamposDerivados(empresaCruda, fechaCierre ?? undefined), ...datosLicitacion };
  // Los tramos del código ("2495-17-B226" → "2495"/"17"/"B226") se derivan DESPUÉS del merge, no
  // dentro de conCamposDerivados: acá arriba la ficha cruda todavía no tiene `licitacion_codigo`
  // (llega en `datosLicitacion`, desde la API de MP), así que calcularlos antes daba siempre null.
  // MISMO motivo para "comuna + fecha juntas" (caso real, barrido de 300 documentos 2-sep-2026,
  // 6 licitaciones: "<Ciudad>, <día/mes/año>" como rótulo de UNA sola celda de tabla): la comuna
  // del organismo también llega recién en `datosLicitacion`, así que calcularla dentro de
  // conCamposDerivados siempre habría dado null. Reusa `fusionada.fecha_hoy`, no una fecha nueva,
  // para no desincronizarse de la fecha de cierre que ya se resolvió arriba.
  return {
    ...fusionada, ...camposDelCodigoLicitacion(fusionada.licitacion_codigo),
    licitacion_comuna_y_fecha: fusionada.licitacion_comuna ? `${fusionada.licitacion_comuna}, ${fusionada.fecha_hoy}` : null,
  };
}

/**
 * La ficha de la empresa asignada a esta licitación, SIN los datos de la licitación (que salen de
 * la API de Mercado Público y cuestan una llamada de red). La usa el feedback loop
 * (/api/anexos/feedback) para deducir QUÉ campo corrigió el experto — ver
 * `campoDeLaFichaConEsteValor` en anexos-feedback.ts. null si la licitación no tiene negocio
 * activo con empresa: ahí simplemente no se aprende un override, la corrección se guarda igual.
 */
export async function cargarFichaEmpresaDeLicitacion(codigo: string): Promise<EmpresaCampos | null> {
  const [negocioRows] = await pool.query(
    `SELECT empresa_id FROM negocios WHERE licitacion_codigo = ? AND activo = TRUE ORDER BY id DESC LIMIT 1`,
    [codigo],
  );
  const empresaId = (negocioRows as any[])[0]?.empresa_id;
  if (empresaId == null) return null;

  const [empRows] = await pool.query(
    `SELECT razon_social, rut, direccion, region, giro, tipo_persona_juridica, fecha_sociedad,
            fecha_escritura, notaria, numero_repertorio, fojas_numero_anio,
            representante_nombre, representante_rut, representante_cargo, representante_profesion,
            email1, telefono1, banco_tipo_cuenta, banco_numero, banco_nombre, banco_email,
            banco_titular_nombre, banco_titular_rut, firma_url, timbre_url
       FROM empresas WHERE id = ? AND activo = TRUE LIMIT 1`,
    [empresaId],
  );
  const empresaCruda = (empRows as any[])[0] as EmpresaCampos | undefined;
  return empresaCruda ? conCamposDerivados(empresaCruda) : null;
}

export async function cargarDocumentoYEmpresa(
  codigo: string,
  documentoId: string,
  empresaId: string,
): Promise<DocumentoYEmpresa> {
  const { bufferOriginal, nombreOriginal } = await cargarDocumentoBase(codigo, documentoId);
  const empresa = await cargarEmpresaEnriquecida(codigo, empresaId);
  return { bufferOriginal, nombreOriginal, empresa };
}

// Carga el PDF crudo (sin conversión, sin OCR) de la licitación — para el relleno de PDF
// ESCANEADO (anexos-pdf-rellenar.ts), que escribe directo sobre el documento original y por eso
// nunca pasa por LibreOffice (a diferencia de cargarDocumentoBaseParaSeparar). Rechaza cualquier
// archivo que no sea .pdf: para .doc/.docx ya existe el camino de siempre (cargarDocumentoYEmpresa).
export async function cargarDocumentoPdfYEmpresa(
  codigo: string,
  documentoId: string,
  empresaId: string,
): Promise<DocumentoYEmpresa> {
  const [docRows] = await pool.query(
    `SELECT documento_nombre, documento_url_local
       FROM documentos_cache WHERE id = ? AND licitacion_codigo = ? LIMIT 1`,
    [documentoId, codigo],
  );
  const doc = (docRows as any[])[0];
  if (!doc) throw new Error('Documento no encontrado en esta licitación');
  const nombreOriginal: string = doc.documento_nombre || '';
  if (!/\.pdf$/i.test(nombreOriginal)) throw new Error('Solo se soporta PDF en este camino, este documento no lo es');

  const resDoc = await fetchConTimeout(doc.documento_url_local);
  if (!resDoc.ok) throw new Error(`No se pudo bajar el documento original (HTTP ${resDoc.status})`);
  const bufferOriginal = Buffer.from(await resDoc.arrayBuffer());

  const empresa = await cargarEmpresaEnriquecida(codigo, empresaId);
  return { bufferOriginal, nombreOriginal, empresa };
}

// ── Datos de LA LICITACIÓN (código, organismo, monto, fechas…) para el motor de IA ───────────
// Pedido explícito del usuario (4-ago-2026): varios anexos piden "ID Licitación", "Nombre del
// organismo", "Dirección"/"Unidad compradora", "Presupuesto" — datos que YA conoce Mercado
// Público, no algo que haya que adivinar de las Bases ni pedirle a la empresa. Se resuelven acá
// 100% determinista (nunca por la IA — mismo criterio que fecha_hoy en anexos-derivados.ts) y se
// fusionan a la ficha en cargarDocumentoYEmpresa, arriba.
//
// Llamada LIVE a la API de Mercado Público (mismo patrón que obtenerContactosCliente en
// congelamiento.ts): best-effort, timeout corto, NUNCA lanza — si el organismo de MP está lento o
// caído, el Anexo Creator sigue funcionando igual que hoy, solo sin estos campos (quedan
// pendientes con su propio motivo, no rompen nada).
function formatearMontoCLP(monto: number | null | undefined): string | null {
  if (monto == null || !Number.isFinite(monto) || monto <= 0) return null;
  return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(monto);
}

function formatearFechaLicitacion(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return null;
  return fechaLargaChile(fecha);
}

type CamposLicitacion = Pick<EmpresaCampos,
  | 'licitacion_codigo' | 'licitacion_nombre' | 'licitacion_organismo' | 'licitacion_organismo_rut'
  | 'licitacion_direccion' | 'licitacion_comuna' | 'licitacion_region' | 'licitacion_unidad_compradora'
  | 'licitacion_monto_estimado' | 'licitacion_moneda' | 'licitacion_fecha_publicacion' | 'licitacion_fecha_cierre'
>;

// BUG REAL (15-sep-2026, reportado por el usuario, indignado con razón: "por que no lo puedes leer
// si es el nombre de la licitacion y el id de la licitacion"): `licitacion_codigo` dependía de que
// la llamada LIVE a MP tuviera éxito — si `lic` salía null (caído/timeout/lo que sea), `campos`
// quedaba `{}` y se perdía HASTA EL CÓDIGO, que nunca hizo falta pedirle a nadie: es el propio
// parámetro `codigo` con el que se llamó a esta función. Ahora `licitacion_codigo` se fija SIEMPRE,
// nunca depende de MP.
//
// Para nombre/organismo/región/cierre, que sí vienen genuinamente de MP, se agrega un SEGUNDO
// respaldo antes de rendirse: el snapshot que quedó guardado en `negocios.licitacion_*` cuando esta
// licitación se capturó/asignó (radar, búsqueda, postulación…) — no es un dato "de otro lado", es
// el mismo dato de MP que la propia app ya había guardado antes. Solo se usa para lo que la llamada
// LIVE no trajo: si MP respondió con el nombre actualizado, ese manda (más fresco que el snapshot).
async function datosLicitacionDesdeNegocio(codigo: string): Promise<{
  licitacion_nombre: string | null; licitacion_organismo: string | null; licitacion_region: string | null;
  licitacion_fecha_cierre: string | null; fechaCierre: Date | null;
}> {
  const vacio = { licitacion_nombre: null, licitacion_organismo: null, licitacion_region: null, licitacion_fecha_cierre: null, fechaCierre: null };
  try {
    const [rows] = await pool.query(
      `SELECT licitacion_nombre, licitacion_organismo, licitacion_region, licitacion_cierre
         FROM negocios WHERE licitacion_codigo = ? ORDER BY activo DESC, id DESC LIMIT 1`,
      [codigo],
    ) as any;
    const row = (rows as any[])[0];
    if (!row) return vacio;
    const fechaCierreCruda = row.licitacion_cierre ? new Date(row.licitacion_cierre) : null;
    const fechaCierre = fechaCierreCruda && !Number.isNaN(fechaCierreCruda.getTime()) ? fechaCierreCruda : null;
    return {
      licitacion_nombre: row.licitacion_nombre || null,
      licitacion_organismo: row.licitacion_organismo || null,
      licitacion_region: row.licitacion_region || null,
      licitacion_fecha_cierre: fechaCierre ? fechaLargaChile(fechaCierre) : null,
      fechaCierre,
    };
  } catch (e) {
    console.error(`[anexos-datos] no se pudo leer el respaldo de "negocios" para ${codigo}:`, String(e).slice(0, 200));
    return vacio;
  }
}

// RESPALDO ESTABLE DE LA UNIDAD COMPRADORA (comuna, dirección, RUT del organismo, unidad). Estos datos
// solo existían en la llamada LIVE a MP: si esa corrida daba 429 o timeout, «En ___, a …» y «Comuna
// de la unidad» salían en raya, y la MISMA licitación salía distinta de una corrida a otra (lo midió
// scripts/anexos-banco-humano.mts el 29-oct-2026). Ahora cada respuesta buena de MP deja su copia acá
// y la siguiente corrida la usa solo para lo que MP no trajo. La unidad compradora de una licitación
// no cambia, así que una copia vieja no engaña. Tabla creada al vuelo (mismo patrón que
// anexos-feedback.ts): no exige migración, y si falla algo se sigue como antes.
type UnidadLicitacion = Pick<CamposLicitacion, 'licitacion_organismo_rut' | 'licitacion_direccion' | 'licitacion_comuna' | 'licitacion_unidad_compradora'>;
let tablaUnidadLista: Promise<void> | null = null;
function asegurarTablaUnidad(): Promise<void> {
  tablaUnidadLista ??= pool.query(`CREATE TABLE IF NOT EXISTS licitacion_unidad_cache (
    licitacion_codigo VARCHAR(64) NOT NULL PRIMARY KEY,
    organismo_rut     VARCHAR(32) NULL,
    direccion         VARCHAR(255) NULL,
    comuna            VARCHAR(128) NULL,
    unidad            VARCHAR(255) NULL,
    updated_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`).then(() => undefined).catch(e => { tablaUnidadLista = null; throw e; });
  return tablaUnidadLista;
}
async function guardarUnidadLicitacion(codigo: string, c: CamposLicitacion): Promise<void> {
  if (!c.licitacion_comuna && !c.licitacion_direccion) return;
  try {
    await asegurarTablaUnidad();
    await pool.query(
      `INSERT INTO licitacion_unidad_cache (licitacion_codigo, organismo_rut, direccion, comuna, unidad)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE organismo_rut = VALUES(organismo_rut), direccion = VALUES(direccion),
                               comuna = VALUES(comuna), unidad = VALUES(unidad)`,
      [codigo, c.licitacion_organismo_rut ?? null, c.licitacion_direccion ?? null, c.licitacion_comuna ?? null, c.licitacion_unidad_compradora ?? null],
    );
  } catch (e) {
    console.error(`[anexos-datos] no se pudo guardar la unidad de ${codigo}:`, String(e).slice(0, 200));
  }
}
async function leerUnidadLicitacion(codigo: string): Promise<UnidadLicitacion | null> {
  try {
    await asegurarTablaUnidad();
    const [rows] = await pool.query(
      `SELECT organismo_rut, direccion, comuna, unidad FROM licitacion_unidad_cache WHERE licitacion_codigo = ? LIMIT 1`, [codigo]) as any;
    const r = (rows as any[])[0];
    if (!r) return null;
    return {
      licitacion_organismo_rut: r.organismo_rut || null, licitacion_direccion: r.direccion || null,
      licitacion_comuna: r.comuna || null, licitacion_unidad_compradora: r.unidad || null,
    };
  } catch (e) {
    console.error(`[anexos-datos] no se pudo leer la unidad de ${codigo}:`, String(e).slice(0, 200));
    return null;
  }
}

// `fechaCierre` viaja SUELTA (además de dentro de `campos`, ya formateada como texto largo) porque
// cargarDocumentoYEmpresa la necesita como Date real para conCamposDerivados — ver el comentario
// de ahí sobre por qué "fecha_hoy" pasó a basarse en el cierre de la licitación, no en el reloj.
async function obtenerLicitacionParaAnexo(codigo: string): Promise<{ campos: CamposLicitacion; fechaCierre: Date | null }> {
  let campos: CamposLicitacion = { licitacion_codigo: codigo };
  let fechaCierre: Date | null = null;
  try {
    const lic = await getMercadoPublicoClient().obtenerPorCodigoRapido(codigo, 8_000);
    if (lic) {
      const fechaCierreCruda = lic.FechaCierre ? new Date(lic.FechaCierre) : null;
      fechaCierre = fechaCierreCruda && !Number.isNaN(fechaCierreCruda.getTime()) ? fechaCierreCruda : null;
      campos = {
        licitacion_codigo: lic.Codigo || codigo,
        licitacion_nombre: lic.Nombre || null,
        licitacion_organismo: lic.Organismo || null,
        licitacion_organismo_rut: lic.RutOrganismo || null,
        licitacion_direccion: lic.DireccionUnidad || null,
        licitacion_comuna: lic.ComunaUnidad || null,
        licitacion_region: lic.Region || null,
        licitacion_unidad_compradora: lic.NombreUnidad || null,
        licitacion_monto_estimado: formatearMontoCLP(lic.MontoEstimado ?? lic.MontoTotal),
        licitacion_moneda: MONEDA_LABEL_MAP[lic.Moneda || 'CLP'] || lic.Moneda || null,
        licitacion_fecha_publicacion: formatearFechaLicitacion(lic.FechaPublicacion),
        licitacion_fecha_cierre: fechaCierre ? fechaLargaChile(fechaCierre) : null,
      };
      await guardarUnidadLicitacion(codigo, campos);
    }
  } catch (e) {
    console.error(`[anexos-datos] no se pudo obtener la licitación ${codigo} para el Anexo Creator:`, String(e).slice(0, 200));
  }

  if (!campos.licitacion_comuna || !campos.licitacion_direccion || !campos.licitacion_organismo_rut) {
    const u = await leerUnidadLicitacion(codigo);
    if (u) campos = {
      ...campos,
      licitacion_organismo_rut: campos.licitacion_organismo_rut ?? u.licitacion_organismo_rut,
      licitacion_direccion: campos.licitacion_direccion ?? u.licitacion_direccion,
      licitacion_comuna: campos.licitacion_comuna ?? u.licitacion_comuna,
      licitacion_unidad_compradora: campos.licitacion_unidad_compradora ?? u.licitacion_unidad_compradora,
    };
  }

  if (!campos.licitacion_nombre || !campos.licitacion_organismo || !fechaCierre) {
    const respaldo = await datosLicitacionDesdeNegocio(codigo);
    campos = {
      ...campos,
      licitacion_nombre: campos.licitacion_nombre ?? respaldo.licitacion_nombre,
      licitacion_organismo: campos.licitacion_organismo ?? respaldo.licitacion_organismo,
      licitacion_region: campos.licitacion_region ?? respaldo.licitacion_region,
      licitacion_fecha_cierre: campos.licitacion_fecha_cierre ?? respaldo.licitacion_fecha_cierre,
    };
    fechaCierre = fechaCierre ?? respaldo.fechaCierre;
  }

  return { campos, fechaCierre };
}

// ── Puente con el Motor Comercial (Fase 4) — precios reales para el anexo económico ──────────
// Mismo patrón que ya usa /api/negocios/[id]/comercial/costeo: el detalle por ítem no se persiste
// aparte, se re-parsea del .xlsx vigente en R2 cada vez que se necesita (ver cabecera de
// motor-comercial.ts). Nunca lanza: sin negocio asignado, sin costeo subido, o si el archivo no
// se pudo leer, se degrada a "sin precios" — el Anexo Creator sigue funcionando igual que hoy,
// solo sin el auto-relleno de precios.
export async function obtenerItemsCosteoParaAnexo(codigo: string): Promise<ItemCosteoPrecio[]> {
  // 0) El costeo VIVO del editor interno (pestaña "Costeo" del negocio) — pedido explícito del
  // usuario: usar el costeo de la aplicación, no un documento generado. Manda siempre que exista,
  // porque es la fuente que el asesor edita directamente; los dos caminos de abajo (checklist con
  // archivo / planilla suelta) quedan como respaldo para negocios que nunca usaron el editor.
  try {
    const items = await obtenerItemsCosteoDelEditor(codigo);
    if (items.length) return items;
  } catch (e) {
    console.error(`[anexos-datos] no se pudo leer el costeo del editor de ${codigo}:`, String(e).slice(0, 200));
  }

  // 1) El camino "oficial": la planilla vigente del checklist comercial.
  try {
    const [rows] = await pool.query(
      `SELECT ccc.archivo_url
         FROM checklist_comercial_costeo ccc
         JOIN negocios n ON n.id = ccc.negocio_id
        WHERE n.licitacion_codigo = ? AND n.activo = TRUE AND ccc.vigente = 1
        LIMIT 1`,
      [codigo],
    ) as any;
    const url = (rows as any[])[0]?.archivo_url;
    if (url) {
      const items = await itemsDeUnCosteo(url);
      if (items.length) return items;
    }
  } catch (e) {
    console.error(`[anexos-datos] no se pudo leer el costeo del checklist de ${codigo}:`, String(e).slice(0, 200));
  }

  // 2) BUG REAL (539119-76-LP26, "los anexos donde hay que poner precio no los detecta"): el
  // ANEXO N°3 de oferta económica quedaba 0/10 aunque el costeo YA estaba hecho y cargado —
  // porque el usuario lo subió a mano a Documentos Propios y nunca pasó por el checklist
  // comercial, que es la única tabla que se miraba acá. La planilla estaba a un clic de
  // distancia, con los precios exactos de los 5 productos del anexo, y el Anexo Creator ni la
  // veía. Documentos Propios es donde el usuario deja la planilla en el flujo real, así que ese
  // es el segundo lugar donde hay que buscar, no un caso raro.
  //
  // No basta con mirar el nombre: se PARSEA cada candidato y se acepta el primero que rinda
  // ítems con precio (la planilla real siempre los tiene), así que un .xlsx propio que no sea un
  // costeo simplemente no aporta nada y se sigue de largo — mismo criterio degradable que el
  // resto de la función. Se ordenan poniendo primero los que se llaman "costeo" (el nombre que
  // genera el propio sistema, ver generar-costeo.ts) y, dentro de eso, el más reciente.
  try {
    const [rows] = await pool.query(
      `SELECT documento_nombre, documento_url_local
         FROM documentos_cache
        WHERE licitacion_codigo = ? AND categoria = 'DOCUMENTOS_PROPIOS'
          AND (documento_nombre LIKE '%.xlsx' OR documento_nombre LIKE '%.xlsm')
        ORDER BY (documento_nombre LIKE '%COSTEO%') DESC, id DESC
        LIMIT ?`,
      [codigo, MAX_COSTEOS_PROPIOS],
    ) as any;
    for (const doc of rows as any[]) {
      if (!doc.documento_url_local) continue;
      const items = await itemsDeUnCosteo(doc.documento_url_local);
      if (items.length) {
        console.log(`[anexos-datos] precios del anexo económico tomados de Documentos Propios: "${doc.documento_nombre}" (${items.length} ítems)`);
        return items;
      }
    }
  } catch (e) {
    console.error(`[anexos-datos] no se pudo leer el costeo de Documentos Propios de ${codigo}:`, String(e).slice(0, 200));
  }

  return [];
}

// Cuántas planillas propias se alcanzan a probar antes de rendirse. Parsear un .xlsx es barato
// comparado con el resto del análisis, pero esto corre en cada apertura de la pantalla: sin tope,
// una licitación con 20 planillas propias pagaría 20 descargas para nada.
const MAX_COSTEOS_PROPIOS = 4;

// Descarga y parsea UNA planilla. Nunca lanza: un archivo que no sea un costeo (o una URL caída)
// devuelve lista vacía y el que llama sigue probando el siguiente candidato.
async function itemsDeUnCosteo(url: string): Promise<ItemCosteoPrecio[]> {
  try {
    const res = await fetchConTimeout(url);
    if (!res.ok) return [];
    const buffer = Buffer.from(await res.arrayBuffer());
    const filas = await parsearCosteo(buffer);
    return itemsPrecioDeCosteo(filas);
  } catch (e) {
    console.error('[anexos-datos] planilla de costeo ilegible:', String(e).slice(0, 200));
    return [];
  }
}

// ── Texto de las bases — para el Paso 1 del motor de IA (alertas de inadmisibilidad) ─────────
// Best-effort y NUNCA lanza: usa el texto que YA esté cacheado (migración 22, mismo campo que
// llena el análisis de viabilidad al asignar la licitación) sin volver a pedir OCR — el Anexo
// Creator no es quien debe pagar ese costo/latencia; si el texto no está o quedó con huecos/
// basura, simplemente se omite el Paso 1 (el motor lo maneja sin bloquear el resto).
const LARGO_MAX_BASES = 14_000;

export async function obtenerTextoBasesParaAnexo(codigo: string): Promise<string> {
  try {
    const [rows] = await pool.query(
      `SELECT documento_nombre, categoria, texto_extraido
         FROM documentos_cache
        WHERE licitacion_codigo = ? AND categoria IN ('BASES_ADMINISTRATIVAS', 'BASES_TECNICAS')
        ORDER BY created_at ASC`,
      [codigo],
    ) as any;
    const docs = (rows as any[]).filter(d => {
      const txt = (d.texto_extraido || '').trim();
      return txt.length >= 50 && !ocrTieneHuecos(txt) && !esTextoBasuraOCR(txt);
    });
    if (!docs.length) return '';
    const texto = docs
      .map(d => `--- ${d.documento_nombre} ---\n${repararLetras(d.texto_extraido).trim()}`)
      .join('\n\n')
      .slice(0, LARGO_MAX_BASES);
    return texto;
  } catch (e) {
    console.error(`[anexos-datos] no se pudo leer el texto de bases de ${codigo}:`, String(e).slice(0, 200));
    return '';
  }
}

// ── Órdenes de compra reales — candidatos para la tabla "Experiencia del Oferente" ────────────
// (14-ago-2026, pedido explícito del usuario, ver ocsParaExperiencia en ordenes-compra.ts para el
// filtro de estado y el criterio completo). Se formatea como texto plano compacto — mismo
// tratamiento que obtenerTextoBasesParaAnexo de arriba: el motor de IA recibe texto, nunca la
// estructura completa, así resolverExperienciaDesdeOrdenesCompra (anexos-ia-motor.ts) queda
// desacoplado del esquema real de la tabla `ordenes_compra`. Best-effort y NUNCA lanza: sin OC
// reales que ofrecer, el Anexo Creator sigue igual, esas casillas simplemente siguen pendientes.
function formatearMontoOC(monto: number | null, moneda: string | null): string {
  if (monto == null) return 'monto no registrado';
  const fmt = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 }).format(monto);
  return `${moneda || 'CLP'} ${fmt}`;
}

export async function obtenerExperienciaOcParaAnexo(empresaId: number): Promise<string> {
  try {
    const ocs = await ocsParaExperiencia(empresaId);
    if (!ocs.length) return '';
    return ocs
      .map(oc => `N° OC ${oc.codigo} | Estado: ${oc.recepcionConforme ? 'Recepción conforme' : 'Aceptada'} | Fecha: ${oc.fecha ? fechaLargaChile(new Date(oc.fecha)) : 'sin fecha'} | Cliente/mandante: ${oc.cliente || 'sin registrar'} | Objeto: ${oc.descripcion || 'sin descripción'} | Monto: ${formatearMontoOC(oc.monto, oc.moneda)}`)
      .join('\n');
  } catch (e) {
    console.error(`[anexos-datos] no se pudieron leer las OC de experiencia de la empresa ${empresaId}:`, String(e).slice(0, 200));
    return '';
  }
}

// ── AUDITOR: ficha técnica/comercial ya aprobada, fuente para los anexos técnico y económico ────
// (21-ago-2026, pedido explícito del usuario). SOLO trae ítems con estado = 'APROBADO' — es
// exactamente el mismo candado que ya usa decidirGeneracion() en auditor-generacion.ts para
// habilitar el botón "Generar anexo", pero acá filtra a nivel de FILA (no de bloque completo):
// si un asesor observó un ítem puntual y el resto del bloque sigue aprobado, ese ítem puntual
// simplemente no aparece como fuente — el resolutor (anexos-auditor-fuente.ts) no se entera de
// que existió, así que no hay forma de que se cuele en el anexo.
// Auditor NUEVO (auditor_opcion + comparador técnico): por línea, la opción APROBADA con su marca,
// modelo, ficha técnica y el veredicto de cada requisito de las bases — la fuente de la ficha de
// especificaciones del anexo técnico (1057922-28-LP26). Sin opción aprobada la línea viaja igual, con
// el motivo, para que el anexo diga por qué no se llenó en vez de quedar en blanco sin explicación.
export async function fichasDelAuditorParaAnexo(negocioId: number, codigo: string): Promise<FichaLineaAuditor[]> {
  try {
    const { armarPanelAuditor } = await import('@/app/lib/auditor-opciones');
    return fichasDesdePanel(await armarPanelAuditor(negocioId, codigo));
  } catch (e) {
    console.error(`[anexos-datos] no se pudieron leer las fichas del Auditor de ${codigo}:`, String(e).slice(0, 200));
    return [];
  }
}

import { datoParaPresentar, datoDeComplemento } from '@/app/lib/auditor-ficha-propia-core';

/** Parte pura de fichasDelAuditorParaAnexo: del panel del Auditor a las fichas por línea. */
export function fichasDesdePanel(panel: import('@/app/lib/auditor-opciones').PanelAuditorDTO): FichaLineaAuditor[] {
    return panel.lineas.filter(l => !l.noOfertada).map(l => {
      const producto = String(l.detalle || '').split(/\s*[|·\n]\s*/)[0].trim() || `Línea ${l.lineaReal ?? l.item}`;
      const lineaNumero = l.lineaReal ?? l.item ?? null;
      const aprobada = l.opciones.find(o => o.estado === 'aprobada') ?? null;
      const vivas = l.opciones.filter(o => o.estado !== 'descartada');
      if (!aprobada) {
        const motivo = vivas.length
          ? `Línea ${lineaNumero} (${producto}): ${vivas.length} opción(es) en el Auditor, ninguna aprobada todavía. Se llena cuando se apruebe.`
          : `Línea ${lineaNumero} (${producto}): no hay ficha técnica ni opción cargada en el Auditor.`;
        return { lineaNumero, producto, opcion: null, requisitos: [], motivo };
      }
      const ficha = aprobada.respaldos.filter(r => r.vigente && r.tipo === 'ficha_tecnica').at(-1)
        ?? aprobada.respaldos.filter(r => r.vigente && r.documentoNombre).at(-1) ?? null;
      const filas = aprobada.tecnico.resultado?.filas ?? [];
      const requisitos = filas.map(f => {
        const e = f.estadoCelda ?? (f.veredicto === 'CUMPLE' ? 'CUMPLE' : f.veredicto === 'NO_CUMPLE' ? 'NO_CUMPLE' : 'FALTA_DATO');
        const estado: 'CUMPLE' | 'NO_CUMPLE' | 'FALTA_DATO' = f.revisar ? 'FALTA_DATO' : e === 'SOBRECUMPLE' || e === 'CUMPLE' ? 'CUMPLE' : e === 'NO_CUMPLE' ? 'NO_CUMPLE' : 'FALTA_DATO';
        // Lo ofertado tal como lo leyó el comparador. Si el equipo confirmó el requisito a mano, lo leído antes
        // puede contradecir la confirmación («solo se menciona 1 portasuero»): la observación la escribe el equipo.
        // Lo que OFERTAMOS (columna derecha del Auditor): si el asistente lo escribió a mano al dar por cumplido un ❌/❓, manda eso;
        // si no, lo leído de la ficha, sin notas internas ni lecturas contradictorias (misma regla que la ficha propia).
        const ofertado = f.confirmada
          ? (f.confirmada.valor?.trim() || '')
          : (datoParaPresentar(f.partes?.[0]?.ofertadoValor) ?? datoDeComplemento((aprobada.tecnico.respaldosCelda?.[f.n] ?? []).map(r => r.nota)) ?? '');
        return { texto: f.requeridoTexto, estado, ofertado, cita: f.partes?.[0]?.citaOriginal || '' };
      });
      return {
        lineaNumero, producto, requisitos,
        motivo: requisitos.length ? null : `Línea ${lineaNumero} (${producto}): la opción aprobada no tiene comparación técnica.`,
        opcion: {
          marca: aprobada.marca || aprobada.producto?.marca || null,
          modelo: aprobada.modelo || aprobada.producto?.modelo || null,
          // Fabricante y país solo si el documento lo emite el propio fabricante: un distribuidor no es el fabricante.
          fabricante: null, pais: null, anio: null,
          documento: ficha?.documentoNombre ?? null,
        },
      };
    });
}

/** Las líneas de las bases que el costeo marca «no ofertamos» (todos sus grupos). */
async function lineasNoOfertadas(negocioId: number): Promise<number[]> {
  const [rows] = await pool.query(`SELECT datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  const crudo = (rows as any[])[0]?.datos_json;
  const grupos: any[] = (typeof crudo === 'string' ? JSON.parse(crudo) : crudo)?.grupos ?? [];
  const ofertadas = new Set(grupos.filter(g => g.ofertamos !== false).map(g => Number(g.linea)));
  return [...new Set(grupos.map(g => Number(g.linea)))].filter(n => n > 0 && !ofertadas.has(n));
}

export async function obtenerDatosAuditorParaAnexo(codigo: string): Promise<DatosAuditorAnexo> {
  const vacio: DatosAuditorAnexo = { lineasTecnicas: [], itemsComerciales: [] };
  try {
    const [negRows] = await pool.query(
      `SELECT id FROM negocios WHERE licitacion_codigo = ? AND activo = TRUE ORDER BY id DESC LIMIT 1`,
      [codigo],
    ) as any;
    const negocioId = (negRows as any[])[0]?.id;
    if (!negocioId) return vacio;
    vacio.fichas = await fichasDelAuditorParaAnexo(negocioId, codigo);
    vacio.lineasNoOfertadas = await lineasNoOfertadas(negocioId).catch(() => []);

    const [itemRows] = await pool.query(
      `SELECT id, bloque, tipo, titulo, linea_numero, descripcion, valor_texto, valor_numero
         FROM checklist_comercial
        WHERE negocio_id = ? AND bloque IN ('TECNICO', 'COMERCIAL') AND estado = 'APROBADO'`,
      [negocioId],
    ) as any;
    const items = itemRows as any[];
    if (!items.length) return vacio;

    const lineasTecnicasPorId = new Map<number, LineaTecnicaAuditor>();
    const itemsComerciales: ItemComercialAuditor[] = [];
    for (const it of items) {
      if (it.bloque === 'TECNICO' && it.tipo === 'linea_tecnica') {
        lineasTecnicasPorId.set(it.id, {
          lineaNumero: it.linea_numero, titulo: it.titulo, caracteristicas: [],
        });
      } else if (it.bloque === 'COMERCIAL') {
        itemsComerciales.push({
          lineaNumero: it.linea_numero, titulo: it.titulo, tipo: it.tipo,
          descripcion: it.descripcion, valorTexto: it.valor_texto, valorNumero: it.valor_numero,
        });
      }
    }
    if (!lineasTecnicasPorId.size) return { ...vacio, itemsComerciales };

    const [caractRows] = await pool.query(
      `SELECT item_id, descripcion, valor_ofertado_texto, valor_ofertado_numero, unidad_requerida,
              veredicto, pendiente_confirmacion_proveedor
         FROM checklist_comercial_caracteristicas
        WHERE item_id IN (?)`,
      [Array.from(lineasTecnicasPorId.keys())],
    ) as any;
    for (const c of caractRows as any[]) {
      const linea = lineasTecnicasPorId.get(c.item_id);
      if (!linea) continue;
      linea.caracteristicas.push({
        descripcion: c.descripcion,
        valorOfertadoTexto: c.valor_ofertado_texto,
        valorOfertadoNumero: c.valor_ofertado_numero != null ? Number(c.valor_ofertado_numero) : null,
        unidadRequerida: c.unidad_requerida,
        veredicto: c.veredicto,
        pendienteConfirmacionProveedor: !!c.pendiente_confirmacion_proveedor,
      });
    }

    return { ...vacio, lineasTecnicas: Array.from(lineasTecnicasPorId.values()), itemsComerciales };
  } catch (e) {
    console.error(`[anexos-datos] no se pudieron leer los datos del Auditor de ${codigo}:`, String(e).slice(0, 200));
    return vacio;
  }
}
