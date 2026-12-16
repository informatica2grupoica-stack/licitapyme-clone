// Lee «producto + cantidad» de los documentos de una licitación (anexo económico, bases técnicas) para validar el
// costeo. Reglas fijas, sin IA: es una comprobación independiente de la viabilidad. Solo servidor.
import { extraerTablaProductoCantidad, extraerListaNumeradaCantidadTotal, parsearPlanillaCosteo } from '@/app/lib/planilla-costeo-parser';
import type { ItemDocumento, FuenteDocumento } from '@/app/lib/costeo-validacion';

export interface DocumentoTexto { nombre: string; categoria?: string | null; texto: string }

const RE_NO_PRODUCTO = /d[ií]as?\s+(h[aá]biles|corridos)|^(monto|total|sub\s?total|iva\b|plazo|puntaje|f\.?n\.?d\.?r)/i;
const RE_LINEA = /^(?:#+\s*)?(?:\*\*)?\s*L[IÍ]NEA\s*(?:N\s*[°ºo.]*\s*)?0*(\d{1,3})\b/i;
const RE_ENTERO = /^\d{1,3}(?:\.\d{3})+$|^\d{1,6}$/;
const entero = (s: string) => Number(s.replace(/\./g, ''));
const esNombre = (s: string) => s.length >= 4 && s.length <= 200 && /\p{L}{3}/u.test(s) && !/^\$|^(total|presupuesto|neto|iva|c[oó]digo|cantidad|precio|valor|producto tipo|unidad(es)?)\b/i.test(s);

/** Tablas de Word extraídas «una celda por renglón»: nombre y, justo debajo, la cantidad (con o sin la celda de
 *  unidad en medio). Solo cuenta después de un encabezado «Cantidad», y «LÍNEA N° X» fija la línea. */
function leerCeldas(texto: string): ItemDocumento[] {
  const L = texto.split('\n').map(s => s.replace(/\*\*/g, '').trim()).filter(Boolean);
  const out: ItemDocumento[] = [];
  let linea: number | null = null, enTabla = false;
  for (let i = 0; i < L.length; i++) {
    const m = L[i].match(RE_LINEA);
    if (m) { linea = Number(m[1]); enTabla = false; continue; }
    if (/^cant(idad|\.)?(\s*\(a\))?$/i.test(L[i])) { enTabla = true; continue; }
    if (/^anexo\s+n/i.test(L[i])) { enTabla = false; continue; }
    if (!enTabla || !esNombre(L[i])) continue;
    const directa = RE_ENTERO.test(L[i + 1] ?? '');
    const conUnidad = !directa && /^(un|u|unid\.?|unidad(es)?|kit|set|juego|par|caja|global)$/i.test(L[i + 1] ?? '') && RE_ENTERO.test(L[i + 2] ?? '');
    if (!directa && !conUnidad) continue;
    const cantidad = entero(L[i + (directa ? 1 : 2)]);
    if (cantidad > 0) out.push({ linea, nombre: L[i], cantidad, ...(conUnidad ? { unidad: L[i + 1] } : {}) });
    i += directa ? 1 : 2;
  }
  return out;
}

/** Fichas de las bases técnicas: «EQP-L01-P01 Silla escolar normada N°5 (590 unidades)». */
function leerFichas(texto: string): ItemDocumento[] {
  const out: ItemDocumento[] = [];
  let linea: number | null = null;
  for (const cruda of texto.split('\n')) {
    const s = cruda.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim();
    const m = s.match(RE_LINEA) ?? s.match(/^\d+(?:\.\d+)+\s+[A-Z]{2,4}-L0*(\d{1,3})\b/);
    if (m) linea = Number(m[1]);
    const f = s.match(/^(?:[A-Z]{2,4}(?:-[A-Z]?\d{1,3}){1,3}\s+|\d{1,3}[.)\-]+\s+)(.+?)\s*\((\d{1,3}(?:\.\d{3})*|\d{1,6})\s*(?:unidad(?:es)?|unid\.?|un\.?)\)\s*$/i);
    if (f && esNombre(f[1])) out.push({ linea, nombre: f[1], cantidad: entero(f[2]) });
  }
  return out;
}

// Los Excel de costeo los genera el propio sistema desde la IA: validar contra ellos sería validarse a sí mismo.
const esCosteoPropio = (d: DocumentoTexto) => /costeo/i.test(d.nombre) || /costeo/i.test(d.categoria ?? '');

// Si las «cantidades» van de uno en uno (2, 3, 4…) se leyó el N° de ítem de la fila siguiente, no la cantidad.
function esNumeracion(items: ItemDocumento[]): boolean {
  if (items.length < 4) return false;
  const seguidas = items.slice(1).filter((it, i) => it.cantidad - items[i].cantidad === 1).length;
  return seguidas >= (items.length - 1) * 0.6;
}

export function fuentesDeDocumentos(docs: DocumentoTexto[]): FuenteDocumento[] {
  const out: FuenteDocumento[] = [];
  for (const d of docs) {
    if (!d.texto || esCosteoPropio(d)) continue;
    const doc = { nombre: d.nombre, categoria: d.categoria ?? null, texto: d.texto };
    const planilla = parsearPlanillaCosteo([doc])?.items ?? [];
    const lecturas: ItemDocumento[][] = [
      leerCeldas(d.texto), leerFichas(d.texto),
      ...[planilla, extraerTablaProductoCantidad([doc]), extraerListaNumeradaCantidadTotal([doc])]
        .map(l => l.filter(i => i.cantidad && i.cantidad > 0).map(i => ({ linea: i.linea || null, nombre: i.descripcion, cantidad: i.cantidad as number }))),
    ];
    // Filas de criterios, plazos o totales que alguna lectura toma por productos.
    for (const items of lecturas.map(l => l.filter(i => !RE_NO_PRODUCTO.test(i.nombre.trim())))) if (items.length >= 2 && !esNumeracion(items)) out.push({ documento: d.nombre, items });
  }
  return out;
}

