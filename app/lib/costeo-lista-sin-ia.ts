// app/lib/costeo-lista-sin-ia.ts
// RESPALDO SIN IA (21-dic-2026, pedido del dueño): si la viabilidad no entregó productos (IA caída, sin saldo o sin
// respuesta) pero los documentos ya están leídos, el costeo se arma con código. Puro: sin red, sin base de datos.
// Orden: anexo económico → tabla de las bases → lista que dos documentos traen igual → líneas publicadas en Mercado Público.
// Medido contra 24 informes reales: el código solo NO siempre acierta (tablas repetidas, bases en prosa), así que esta
// lista es siempre una propuesta por revisar y la pantalla lo dice.
import { formulariosPorLinea, fuentesDeDocumentos, listaDelAnexoEconomico, type DocumentoTexto } from '@/app/lib/costeo-validacion-fuentes';
import { listaCorroborada, listasAparte } from '@/app/lib/costeo-validacion';
import { modalidadSinIA, type ModalidadSinIA } from '@/app/lib/modalidad-costeo';
import { parsearPlanillaCosteo, esFilaNoProducto } from '@/app/lib/planilla-costeo-parser';
import { pareceTablaDeRequisitos } from '@/app/lib/manifiesto-por-linea';
import type { DatosCosteo } from '@/app/lib/generar-costeo';

export interface ItemMP { NombreProducto?: string; Descripcion?: string; Cantidad?: number | string | null; UnidadMedida?: string; Unidad?: string }
export interface ListaSinIA { origen: 'anexo_economico' | 'tabla_bases' | 'varios_documentos' | 'mercado_publico'; documento: string; cantidad: number; aviso: string; datos: DatosCosteo }

interface Fila { linea: number; descripcion: string; cantidad: number | null; unidad: string }

const AVISO = 'Lista armada sin IA, leyendo';

function armar(codigo: string, origen: ListaSinIA['origen'], documento: string, filas: Fila[], detalle: string, lineasMP: number, modalidad: ModalidadSinIA, docs: DocumentoTexto[]): ListaSinIA {
  const lineas = [...new Set(filas.map(f => f.linea))].sort((a, b) => a - b);
  const items = (fs: Fila[]) => fs.map(f => ({
    linea: f.linea, categoria: null, descripcion: f.descripcion, modelo: '', cantidad: f.cantidad, unidad_medida: f.unidad,
    unidad_inferida: !f.unidad, presupuesto_linea: null, tipo: 'generico', ruta: '',
  }));
  // Una hoja por línea solo si la regla de adjudicación lo dice (modalidad-costeo.ts, la misma de la viabilidad). Más líneas
  // que las publicadas = son rubros o tablas (2736-11-LE26: 13 contra 2): todo en una hoja, sin quitar nada.
  const separa = lineas.length >= 2 && (lineasMP >= 2 ? lineas.length <= lineasMP : modalidad.resultado === 'POR_LINEAS');
  const porLinea = modalidad.porLinea && separa;
  const comoVa = modalidad.resultado === 'NO_CLARO' ? `No queda claro si se adjudica por línea o global: va ${porLinea ? 'una hoja por línea' : 'todo en una hoja'}, confírmalo en las bases.`
    : modalidad.porLinea && !separa ? 'Se adjudica por línea, pero la lista no deja separar las líneas: va todo en una hoja.'
    : porLinea ? 'Por línea.' : 'Global.';
  const aparte = listasAparte(filas.map(f => f.descripcion), fuentesDeDocumentos(docs))
    .map(a => ` «${a.documento}» trae otros ${a.items.length} productos que no están aquí (${a.items.slice(0, 3).map(i => i.nombre).join(', ')}…): revisa si también se piden.`).join('');
  return {
    origen, documento, cantidad: filas.length, aviso: `${AVISO} ${detalle} (${filas.length} producto${filas.length === 1 ? '' : 's'}). ${comoVa} Compárala con las bases antes de cotizar.${aparte}`,
    datos: {
      codigo, nombre: '', organismo: '', presupuesto_bruto: null, modalidad: porLinea ? 'por_linea' : 'suma_alzada',
      grupos: porLinea
        ? lineas.map(n => ({ nombre: `LINEA${n}`, items: items(filas.filter(f => f.linea === n)) }))
        : [{ nombre: 'Costeo', items: items(filas) }],
    },
  };
}

/** La lista de productos que el código logra leer, o null si no hay de dónde sacarla. */
export function listaSinIA(codigo: string, docs: DocumentoTexto[], itemsMP: ItemMP[]): ListaSinIA | null {
  const oficiales = docs.filter(d => d.texto && (d.categoria || '').toUpperCase() !== 'DOCUMENTOS_PROPIOS' && !/^COSTEO_/i.test(d.nombre));

  const modalidad = modalidadSinIA(oficiales, itemsMP.length);
  const planilla = parsearPlanillaCosteo(oficiales);
  const filas = (planilla?.items ?? []).filter(i => !esFilaNoProducto(i.descripcion));
  const conCantidad = filas.filter(i => i.cantidad && i.cantidad > 0).length;
  const sana = !!planilla && filas.length >= 3 && conCantidad >= filas.length * 0.8 && filas.length >= planilla.items.length * 0.9 && !pareceTablaDeRequisitos(filas);

  // Un formulario económico por línea: las listas de todos, cada una en su línea (1057417-293-LE26).
  const formularios = formulariosPorLinea(oficiales, itemsMP.map(x => String(x.Descripcion || x.NombreProducto || '')));
  if (formularios) {
    const documento = formularios.map(f => f.documento).join(' + ');
    return armar(codigo, 'anexo_economico', documento,
      formularios.flatMap(f => f.items.map(i => ({ linea: f.linea, descripcion: i.nombre, cantidad: i.cantidad, unidad: i.unidad || '' }))), `«${documento}»`, itemsMP.length, modalidad, oficiales);
  }

  // Con las dos, la más larga: un anexo puede traer solo parte de la lista (2743-55-LE26: 8 contra 13 de la tabla).
  const anexo = listaDelAnexoEconomico(oficiales);
  if (anexo && !(sana && filas.length > anexo.items.length)) {
    return armar(codigo, 'anexo_economico', anexo.documento,
      anexo.items.map(i => ({ linea: i.linea || 1, descripcion: i.nombre, cantidad: i.cantidad, unidad: i.unidad || '' })), `«${anexo.documento}»`, itemsMP.length, modalidad, oficiales);
  }

  if (sana && planilla) {
    return armar(codigo, 'tabla_bases', planilla.fuenteDoc,
      filas.map(i => ({ linea: i.linea || 1, descripcion: i.descripcion, cantidad: i.cantidad, unidad: i.unidad || '' })), `«${planilla.fuenteDoc}»`, itemsMP.length, modalidad, oficiales);
  }

  // Sin una tabla que mande, lo que DOS documentos (bases, anexos, resolución) traen igual vale más que Mercado Público.
  const comun = listaCorroborada(fuentesDeDocumentos(oficiales).map(f => ({ ...f, items: f.items.filter(i => !esFilaNoProducto(i.nombre)) }))
    .filter(f => !pareceTablaDeRequisitos(f.items.map(i => ({ descripcion: i.nombre })))));
  if (comun && comun.fuente.items.length >= itemsMP.length) {
    return armar(codigo, 'varios_documentos', comun.fuente.documento, comun.fuente.items.map(i => ({ linea: i.linea || 1, descripcion: i.nombre, cantidad: i.cantidad, unidad: i.unidad || '' })),
      `«${comun.fuente.documento}», que coincide con «${comun.otro}»`, itemsMP.length, modalidad, oficiales);
  }

  // Mercado Público publica un nombre genérico («Barreras»): sirve la descripción, y solo si falta, el nombre.
  const mp = itemsMP.map((x, i) => ({
    linea: i + 1, descripcion: String(x.Descripcion || x.NombreProducto || '').replace(/\s+/g, ' ').trim(),
    cantidad: Number(x.Cantidad) > 0 ? Number(x.Cantidad) : null, unidad: String(x.UnidadMedida || x.Unidad || '').trim(),
  })).filter(x => x.descripcion);
  if (!mp.length) return null;
  return armar(codigo, 'mercado_publico', 'Mercado Público', mp,
    'las líneas publicadas en Mercado Público, porque no se encontró una tabla clara en los documentos: puede venir resumida', mp.length, modalidad, oficiales);
}
