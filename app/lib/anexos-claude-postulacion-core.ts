// app/lib/anexos-claude-postulacion-core.ts
// Paquete de postulación a Mercado Público para el conector de Claude (y, después, para la extensión de LICITANK).
// Puro: parte de lo que ya calcularon el costeo, el Auditor y los anexos. NO escribe, NO firma, NO envía.
// Límites del formulario «Realizar Oferta» (vistos el 2026-12-09): nombre ≤ 255, especificación por línea ≤ 400,
// archivo ≤ 20 MB y nombre de archivo ≤ 70 caracteres. Los precios de la oferta son SIEMPRE netos (decisión del dueño).

export const MAX_NOMBRE_OFERTA = 255;
export const MAX_ESPECIFICACION = 400;
export const MAX_NOMBRE_ARCHIVO = 70;
export const MAX_BYTES_ARCHIVO = 20 * 1024 * 1024;

export interface LineaCosteoEntrada {
  linea: number | string | null;
  hoja: string;
  detalle: string | null;
  unidad: string | null;
  cantidad: number | null;
  precio_unitario_venta_neto: number | null;
  /** Precio neto de la línea completa (unitario × cantidad); sirve para sumar los productos de una misma línea. */
  precio_total_neto: number | null;
}
export interface ArchivoEntrada {
  nombre: string; tamanoBytes?: number | null;
  /** Bloque del checklist de la Pre-postulación: ADMINISTRATIVO, TECNICO o COMERCIAL (= económico). Manda sobre el nombre. */
  bloque?: string | null;
  /** Documento que pide la oferta al que pertenece el archivo, y su estado (APROBADO, CARGADO, OBSERVADO…). */
  documento?: string; estado?: string;
  /** Dirección del archivo en el almacenamiento de LICITANK; solo se entrega a la extensión, no a Claude. */
  url?: string;
  /** Caja que eligió una persona en la pestaña Postulación; manda sobre cualquier regla. */
  caja?: CategoriaArchivo | null;
}
export interface EntradaPaquete {
  codigo: string;
  nombreLicitacion: string;
  empresa: string | null;
  etapa: string | null;
  yaPostulada: boolean;
  lineas: LineaCosteoEntrada[];
  archivos: ArchivoEntrada[];
  /** Documentos que pide la oferta y todavía no tienen archivo cargado (lista «Falta el archivo» de Postulación). */
  documentosSinArchivo?: string[];
  /** Hojas/listados del costeo que NO se ofertan: el formulario de Mercado Público igual trae esas líneas y hay que marcarlas «No oferto». */
  hojasNoOfertadas?: string[];
  /** null = el negocio no usa el Auditor (no se evaluó nada). */
  puedeGenerarAnexos: boolean | null;
  causalesAbiertas: number;
}

export type CategoriaArchivo = 'administrativo' | 'tecnico' | 'economico';

const sinTildes = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Corta en el último espacio antes del límite y agrega «…» solo si hubo que cortar. */
export function acortarTexto(texto: string, max: number): string {
  const t = texto.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const corte = t.slice(0, max - 1);
  const espacio = corte.lastIndexOf(' ');
  return `${(espacio > max * 0.6 ? corte.slice(0, espacio) : corte).trimEnd()}…`;
}

/** Nombre de archivo de hasta `max` caracteres que conserva la extensión. */
export function acortarNombreArchivo(nombre: string, max = MAX_NOMBRE_ARCHIVO): string {
  const limpio = nombre.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (limpio.length <= max) return limpio;
  const punto = limpio.lastIndexOf('.');
  const ext = punto > 0 && limpio.length - punto <= 6 ? limpio.slice(punto) : '';
  const base = (ext ? limpio.slice(0, punto) : limpio).slice(0, max - ext.length).trimEnd();
  return `${base}${ext}`;
}

/** Solo si el nombre lo dice con claridad; si no, null y que lo decida la persona. */
export function categoriaSugerida(nombre: string): CategoriaArchivo | null {
  const n = sinTildes(nombre);
  if (/\bec[o]?nomic|oferta econ|precio/.test(n) || /anexo\s*(n[°ºo.]?\s*)?(econ)/.test(n)) return 'economico';
  if (/tecnic|ficha|especificacion/.test(n)) return 'tecnico';
  if (/administrativ|declaracion|integridad|inhabilidad|certificado|poder|vigencia|identificacion/.test(n)) return 'administrativo';
  return null;
}

const CATEGORIA_POR_BLOQUE: Record<string, CategoriaArchivo> = { ADMINISTRATIVO: 'administrativo', TECNICO: 'tecnico', COMERCIAL: 'economico' };

/** «LINEA3» → 3: el formulario de Mercado Público numera sus líneas por listado (visto en 1434-38-LE26: A=1, B=2, C=3, D=4). */
export function lineaMercadoPublico(hoja: string | null | undefined): number | null {
  const m = /^\s*l[ií]nea\s*0*(\d+)\s*$/i.exec(hoja ?? '');
  return m ? Number(m[1]) : null;
}

/** Caja de Mercado Público cuando nadie la eligió. La oferta económica va a Económicos aunque su punto del checklist esté en
 *  «Administrativo» (así quedan los Anexos A–D); después manda el bloque del punto y, sin bloque, el nombre del archivo. */
export function cajaAutomatica(documento: string | null | undefined, bloque: string | null | undefined, nombre: string): CategoriaArchivo | null {
  const porBloque = bloque ? CATEGORIA_POR_BLOQUE[bloque.toUpperCase()] : undefined;
  if (porBloque === 'administrativo' && /oferta\s+econ[oó]mica/i.test(`${documento ?? ''} ${nombre}`)) return 'economico';
  return porBloque ?? categoriaSugerida(nombre);
}

const extensionDe =(nombre: string) => (nombre.match(/\.([A-Za-z0-9_]{1,5})$/)?.[1] ?? '').toLowerCase();

export function armarPaquete(e: EntradaPaquete, opciones: { conUrl?: boolean } = {}) {
  const falta: string[] = [];
  const avisos: string[] = [];

  if (e.yaPostulada) avisos.push('Este negocio ya figura postulado en LICITANK: no prepares otra oferta sin confirmarlo con la persona.');
  if (!e.empresa) falta.push('Elegir en LICITANK la empresa que postula (el formulario se llena con su sesión de Mercado Público).');
  if (e.puedeGenerarAnexos === false) falta.push(`El Auditor tiene el candado cerrado (${e.causalesAbiertas} pendiente${e.causalesAbiertas === 1 ? '' : 's'}): no se debe postular hasta cerrarlo.`);
  if (e.puedeGenerarAnexos === null) avisos.push('El Auditor todavía no se usa en este negocio: no se ha evaluado si la oferta cumple.');

  // El formulario de Mercado Público pide UN precio por línea; el costeo puede traer varios productos en la misma línea.
  const grupos = new Map<string, LineaCosteoEntrada[]>();
  for (const l of e.lineas) {
    const k = String(l.linea ?? l.hoja);
    grupos.set(k, [...(grupos.get(k) ?? []), l]);
  }
  const lineas = [...grupos.values()].map(items => {
    const primera = items[0];
    const etiqueta = `línea ${primera.linea ?? '?'} (${primera.hoja})`;
    const varios = items.length > 1;
    const detalleCompleto = items.map(i => (i.detalle || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' + ');
    const espec = acortarTexto(detalleCompleto, MAX_ESPECIFICACION);
    let precio: number | null;
    if (varios) {
      const totales = items.map(i => i.precio_total_neto);
      precio = totales.every(t => t != null && t > 0) ? totales.reduce<number>((suma, t) => suma + (t as number), 0) : null;
    } else precio = primera.precio_unitario_venta_neto;
    if (precio == null || !(precio > 0)) falta.push(`Precio unitario neto de la ${etiqueta}: el formulario exige un precio mayor que 0${varios ? ' (alguno de sus productos no tiene precio)' : ''}.`);
    if (!espec) falta.push(`Especificación del proveedor de la ${etiqueta}: el formulario la exige.`);
    if (detalleCompleto.length > MAX_ESPECIFICACION) avisos.push(`La especificación de la ${etiqueta} se acortó a ${MAX_ESPECIFICACION} caracteres: revisa que siga diciendo lo que ofertamos.`);
    if (varios) avisos.push(`La ${etiqueta} reúne ${items.length} productos del costeo: el precio es la suma de todos. Confirma en el formulario la cantidad ofertada de esa línea; si es 1 (Global), el precio unitario es este total.`);
    // El formulario de Mercado Público muestra su PROPIA cantidad y medida por línea (p. ej. «Cantidad 1, Global» aunque el costeo traiga 3 unidades):
    // el precio unitario que se escribe es el total de la línea ÷ esa cantidad. Por eso se entrega también el total neto de la línea.
    const total = varios ? precio : (primera.precio_total_neto ?? (precio != null && primera.cantidad != null ? precio * primera.cantidad : null));
    return {
      linea: primera.linea, hoja: primera.hoja, linea_mercado_publico: lineaMercadoPublico(primera.hoja), si_oferto: true,
      cantidad: varios ? 1 : primera.cantidad, unidad: varios ? 'Global' : primera.unidad,
      especificacion_proveedor: espec, precio_unitario_neto: precio != null ? Math.round(precio) : null,
      precio_total_neto: total != null ? Math.round(total) : null,
      moneda: 'Peso Chileno',
      ...(varios ? { suma_de_productos: items.map(i => ({ detalle: i.detalle, cantidad: i.cantidad, unidad: i.unidad, precio_total_neto: i.precio_total_neto })) } : {}),
    };
  });
  if (lineas.length === 0) falta.push('El costeo no tiene líneas que se ofertan.');

  const usados = new Map<string, number>();
  const archivos = e.archivos.map(a => {
    const para = acortarNombreArchivo(a.nombre);
    usados.set(para.toLowerCase(), (usados.get(para.toLowerCase()) ?? 0) + 1);
    const cat = a.caja ?? cajaAutomatica(a.documento, a.bloque, a.nombre);
    const problemas: string[] = [];
    if (a.estado && a.estado !== 'APROBADO') problemas.push(`Todavía no está aprobado en LICITANK (estado: ${a.estado.toLowerCase()}).`);
    if (para !== a.nombre.trim()) problemas.push(`El nombre pasa de ${MAX_NOMBRE_ARCHIVO} caracteres: se acortó.`);
    if (a.tamanoBytes != null && a.tamanoBytes > MAX_BYTES_ARCHIVO) problemas.push('Pesa más de 20 MB: Mercado Público lo rechaza.');
    if (!cat) problemas.push('No se sabe si es administrativo, técnico o económico: que lo decida la persona.');
    return { ...(opciones.conUrl && a.url ? { url: a.url } : {}), nombre_original: a.nombre, nombre_para_mercado_publico: para, formato_actual: extensionDe(a.nombre) || null, categoria_sugerida: cat, documento_que_cubre: a.documento ?? null, problemas };
  });
  for (const a of archivos) if ((usados.get(a.nombre_para_mercado_publico.toLowerCase()) ?? 0) > 1) a.problemas.push('Al acortar el nombre queda igual a otro archivo: renómbralo.');
  if (archivos.length === 0) falta.push('No hay archivos listos para subir en Documentación Anexa (se generan o se adjuntan en Pre-postulación).');
  for (const d of e.documentosSinArchivo ?? []) falta.push(`Falta el archivo de «${d}» (se genera o se adjunta en Pre-postulación).`);
  if (archivos.some(a => a.formato_actual && a.formato_actual !== 'pdf')) {
    avisos.push('Hay archivos que no son PDF (Word o Excel). Falta confirmar con las bases y el formulario qué formatos acepta Mercado Público; LICITANK ya puede convertir Word a PDF, pero hay que revisar que la firma y el timbre queden en su lugar.');
  }

  const empresa = e.empresa ?? 'la empresa';
  return {
    licitacion: e.nombreLicitacion, codigo: e.codigo, empresa_que_postula: e.empresa,
    listo_para_llenar: falta.length === 0,
    falta: [...new Set(falta)], avisos: [...new Set(avisos)],
    paso_1_nombre_de_la_oferta: {
      nombre: acortarTexto(`Oferta ${e.codigo} - ${empresa}`, MAX_NOMBRE_OFERTA),
      descripcion: `Oferta de ${empresa} para la licitación ${e.codigo}: ${e.nombreLicitacion}.`,
      oferta_conjunta_utp: false,
    },
    paso_2_oferta_economica: {
      precios: 'SIEMPRE netos (sin IVA)', lineas,
      lineas_que_se_marcan_no_oferto: (e.hojasNoOfertadas ?? []).map(h => ({ hoja: h, linea_mercado_publico: lineaMercadoPublico(h), si_oferto: false })),
      como_calcular_el_precio_unitario: 'Escribe precio_total_neto ÷ la «Cantidad Ofertada» que muestra el formulario de Mercado Público en esa línea (si dice 1 / Global, es el total). Siempre neto, sin IVA.',
    },
    paso_3_documentacion_anexa: { archivos, limites: 'hasta 20 MB por archivo y 70 caracteres en el nombre' },
    declaracion_jurada: 'La firma el Representante Legal en Mercado Público (11 casillas y botón de firma). LICITANK y Claude NO la firman ni la envían.',
    nunca_hacer: ['Pulsar «Declarar y firmar» o los botones de firma', 'Pulsar «Confirmar e ingresar» (enviar la oferta)', 'Guardar o escribir la Clave Única'],
  };
}
