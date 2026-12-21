// app/lib/anexos-claude-corregir.ts
// Claude puede corregir cualquier párrafo (Word) o celda (Excel) del anexo ya llenado por el motor. Sin red ni base
// de datos. Se cambia solo el tramo distinto, así cada parte conserva su formato. Quedan protegidos los montos
// (salen del costeo) y los RUT (solo los que ya estaban o los de la ficha).
import { rellenarCeldaVacia } from '@/app/lib/anexos-docx';
import { reemplazarTramo, parrafoPorId, textoDeParrafoXml, RE_PARRAFO } from '@/app/lib/anexos-claude-extras';
import { textoCelda } from '@/app/lib/anexos-excel-precios';
import { esDocumentoBancario } from '@/app/lib/anexos-claude-core';
import type { FormularioExcel } from '@/app/lib/anexos-excel-formulario';

export interface Correccion { id: string; texto: string }
export interface CorreccionRechazada { id: string; texto: string; motivo: string }

const montos = (s: string) => (s.match(/\$\s*\d[\d.]*|(?<![\d.])\d{1,3}(?:\.\d{3})+(?![\d.]*-)(?![\d.])/g) ?? [])
  .map(m => m.replace(/[^\d]/g, '')).sort().join();
const ruts = (s: string) => (s.match(/\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]/g) ?? []).map(r => r.replace(/\./g, '').toUpperCase());

export function motivoDatoProtegido(antes: string, despues: string, ficha: string): string | null {
  if (montos(antes) !== montos(despues)) return 'Los montos no se cambian: salen del costeo';
  const permitidos = new Set([...ruts(antes), ...ruts(ficha)]);
  return ruts(despues).every(r => permitidos.has(r)) ? null : 'Ese RUT no está en el documento ni en la ficha';
}

/** Una regla aprendida sirve para otras licitaciones: sin montos, y los datos bancarios nunca salen hacia Claude. */
export const reglaValida = (texto: string) => texto.length >= 10 && texto.length <= 600 && !montos(texto)
  && !((esDocumentoBancario(texto) || /mercado ?pago/i.test(texto)) && /\d{6,}/.test(texto));

/** El anexo como «id|texto», una línea por párrafo con texto: es lo que Claude lee y con lo que corrige. */
export const documentoNumerado = (xml: string) => [...xml.matchAll(RE_PARRAFO)]
  .map(m => [m[1], textoDeParrafoXml(m[0]).trim()])
  .filter(([, t]) => t).map(([id, t]) => `${id}|${t}`).join('\n');

/** `ficha` null: edita una persona, así que no se protegen montos ni RUT. */
export function corregirParrafos(xml: string, correcciones: Correccion[], ficha: string | null) {
  const rechazadas: CorreccionRechazada[] = [];
  let aplicadas = 0;
  for (const c of correcciones) {
    const rechazar = (motivo: string) => rechazadas.push({ id: c.id, texto: c.texto, motivo });
    const parrafo = /^[0-9A-F]+$/i.test(c.id) ? parrafoPorId(xml, c.id) : null;
    if (!parrafo || parrafo[0].includes('<w:txbxContent')) { rechazar('Ese párrafo no se puede editar'); continue; }
    if (/[\r\n]/.test(c.texto)) { rechazar('Un párrafo va en una sola línea'); continue; }
    const crudo = textoDeParrafoXml(parrafo[0]);
    const antes = crudo.trim();
    const despues = c.texto.trim();
    if (antes === despues) continue;
    const motivo = ficha === null ? null : motivoDatoProtegido(antes, despues, ficha);
    if (motivo) { rechazar(motivo); continue; }
    if (!antes) xml = rellenarCeldaVacia(xml, c.id, despues);
    else {
      let ini = 0;
      while (ini < antes.length && antes[ini] === despues[ini]) ini++;
      let fin = 0;
      while (fin < antes.length - ini && fin < despues.length - ini && antes[antes.length - 1 - fin] === despues[despues.length - 1 - fin]) fin++;
      // Una inserción pura necesita al menos una letra vecina para saber en qué run entra.
      if (ini === antes.length - fin) { if (ini > 0) ini--; else fin--; }
      const margen = crudo.indexOf(antes);
      xml = reemplazarTramo(xml, c.id, margen + ini, margen + antes.length - fin, despues.slice(ini, despues.length - fin));
    }
    aplicadas++;
  }
  return { xml, aplicadas, rechazadas };
}

/** Los párrafos que cambiaron respecto del original: para que Claude revise cómo quedó sin releer todo. */
export function loEscrito(original: string, final: string): string[] {
  const antes = new Set(documentoNumerado(original).split('\n'));
  return documentoNumerado(final).split('\n').filter(linea => linea && !antes.has(linea));
}

/** Correcciones de Excel: cualquier celda salvo fórmulas, precios, totales y la tabla del organismo. */
export function corregirCeldas(form: FormularioExcel, correcciones: Correccion[], ficha: string) {
  const { ws, tabla } = form;
  const aceptadas: { id: string; valor: string }[] = [];
  const rechazadas: CorreccionRechazada[] = [];
  const encabezado = tabla.filas[0].fila - 1;
  for (const c of correcciones) {
    const rechazar = (motivo: string) => rechazadas.push({ id: c.id, texto: c.texto, motivo });
    if (!/^[A-Z]{1,2}\d{1,4}$/.test(c.id)) { rechazar('Esa celda no existe'); continue; }
    const celda = ws.getCell(c.id).master;
    const col = Number(celda.col);
    const fila = Number(celda.row);
    if (celda.value && typeof celda.value === 'object' && 'formula' in celda.value) { rechazar('Es una fórmula'); continue; }
    if (fila >= encabezado && (col === tabla.colPrecioUnitario || col === tabla.colTotal)) { rechazar('Los montos no se cambian: salen del costeo'); continue; }
    if (tabla.filas.some(f => f.fila === fila) && (col === tabla.colProducto || col === tabla.colCantidad)) { rechazar('El itemizado es del organismo'); continue; }
    const motivo = motivoDatoProtegido(textoCelda(celda.value), c.texto, ficha);
    if (motivo) rechazar(motivo);
    else aceptadas.push({ id: `celda:${celda.address}`, valor: c.texto.trim() });
  }
  return { aceptadas, rechazadas };
}
