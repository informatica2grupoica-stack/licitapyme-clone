// app/lib/anexos-excel-formulario.ts
// Formulario de oferta en Excel (identificación + plazo + tabla de precios + firma), el que arma el borrador de
// Claude. Sin red ni base de datos. La tabla y el pie los resuelve anexos-excel-precios.ts.
import type ExcelJS from 'exceljs';
import { detectarTablaPrecios, detectarPie, escribirPreciosExcel, textoCelda, numeroCelda, type TablaDetectada, type CandidatoPrecio } from '@/app/lib/anexos-excel-precios';
import type { Pendiente } from '@/app/lib/anexos-claude-core';
import type { ItemCosteoPrecio } from '@/app/lib/motor-comercial';

const MAX_COL = 30;
const FILAS_DE_FIRMA = 5; // alto en filas que se deja sobre el rótulo para la imagen
const ALTO_IMAGEN_PX = 90;

type Datos = Record<string, unknown>;
const DATOS_EMPRESA: { re: RegExp; campos: string[] }[] = [
  { re: /raz[oó]n social|nombre.*(proponente|oferente)/i, campos: ['razon_social'] },
  { re: /^rut\b.*(proponente|oferente|empresa)?$/i, campos: ['rut'] },
  { re: /tel[eé]fono.*(correo|mail)/i, campos: ['telefono1', 'email1'] },
  { re: /tel[eé]fono/i, campos: ['telefono1'] },
  { re: /correo|e-?mail/i, campos: ['email1'] },
];
const RE_PLAZO = /plazo.*entrega/i;
const RE_COLUMNA_OFERENTE = /oferente|ofertad[oa]|marca|modelo/i;
const RE_FIRMA = /^\s*firma/i;

export interface ImagenFirma { buffer: Buffer; extension: string; anchoPx: number; altoPx: number }
export interface FormularioExcel {
  ws: ExcelJS.Worksheet;
  tabla: TablaDetectada;
  datos: { celda: string; valor: string }[];
  pendientes: Pendiente[];
  firma: { fila: number; texto: string } | null;
  texto: string;
}

/** La casilla que está a la derecha de un rótulo (saltando su celda combinada), solo si está vacía. */
function casillaDe(ws: ExcelJS.Worksheet, fila: number, col: number): ExcelJS.Cell | null {
  const rotulo = ws.getCell(fila, col).master.address;
  for (let c = col + 1; c <= col + 3; c++) {
    const celda = ws.getCell(fila, c).master;
    if (celda.address !== rotulo) return textoCelda(celda.value) ? null : celda;
  }
  return null;
}

export function analizarFormularioExcel(wb: ExcelJS.Workbook, empresa: Datos): FormularioExcel | null {
  const ws = wb.worksheets.find(h => detectarTablaPrecios(h));
  const tabla = ws ? detectarTablaPrecios(ws) : null;
  if (!ws || !tabla) return null;

  const datos: FormularioExcel['datos'] = [];
  const pendientes: Pendiente[] = [];
  const lineas: string[] = [];
  let firma: FormularioExcel['firma'] = null;
  const filaEncabezado = tabla.filas[0].fila - 1;

  for (let r = 1; r <= ws.rowCount; r++) {
    const vistas = new Set<string>();
    const textos: string[] = [];
    for (let c = 1; c <= Math.min(ws.columnCount, MAX_COL); c++) {
      const celda = ws.getCell(r, c);
      const t = textoCelda(celda.master.value);
      if (!t || vistas.has(celda.master.address)) continue;
      vistas.add(celda.master.address);
      textos.push(t);
      if (r >= tabla.filaFinTabla && RE_FIRMA.test(t)) { firma = { fila: r, texto: t }; continue; }
      if (r >= filaEncabezado) continue;
      const campos = DATOS_EMPRESA.find(d => d.re.test(t))?.campos;
      if (!campos && !RE_PLAZO.test(t)) continue;
      const destino = casillaDe(ws, r, c);
      if (!destino) continue;
      const valor = (campos ?? []).map(k => String(empresa[k] ?? '').trim()).filter(Boolean).join(' / ');
      if (valor) datos.push({ celda: destino.address, valor });
      else pendientes.push({ id: `celda:${destino.address}`, etiqueta: t, ...(campos ? { categoria: 'perfil_empresa' } : {}) });
    }
    if (textos.length) lineas.push(textos.join(' | '));
  }

  for (let c = 1; c <= Math.min(ws.columnCount, MAX_COL); c++) {
    const titulo = textoCelda(ws.getCell(filaEncabezado, c).value);
    if (c === tabla.colProducto || c === tabla.colPrecioUnitario || !RE_COLUMNA_OFERENTE.test(titulo)) continue;
    for (const f of tabla.filas) {
      const celda = ws.getCell(f.fila, c);
      if (!textoCelda(celda.value)) pendientes.push({ id: `celda:${celda.address}`, etiqueta: `${titulo} · ${f.texto}`, categoria: 'decision_del_usuario' });
    }
  }
  return { ws, tabla, datos, pendientes, firma, texto: lineas.join('\n') };
}

/** Por qué no se puede ofertar con estos precios: el itemizado va completo y con las cantidades del costeo. */
export function problemaDePrecios(form: FormularioExcel, matches: CandidatoPrecio[], costeo: ItemCosteoPrecio[]): string | null {
  const { ws, tabla } = form;
  const faltas: string[] = [];
  for (const f of tabla.filas) {
    const m = matches.find(x => x.fila === f.fila);
    if (!m || !(m.precioUnitario > 0)) { faltas.push(`«${f.texto}» no tiene precio en el costeo`); continue; }
    const pedida = tabla.colCantidad ? numeroCelda(ws.getCell(f.fila, tabla.colCantidad).value) : null;
    const costeada = costeo.find(i => i.descripcion === m.itemDescripcion)?.cantidad;
    if (pedida != null && costeada != null && Number(costeada) !== pedida) faltas.push(`«${f.texto}»: el anexo pide ${pedida} y el costeo tiene ${costeada}`);
  }
  return faltas.length ? faltas.join('; ') : null;
}

/** Si el texto no cabe en su casilla (combinada o no), se ajusta en líneas y la fila crece para que se lea entero. */
function mostrarEntero(ws: ExcelJS.Worksheet, celda: ExcelJS.Cell) {
  let ancho = 0;
  for (let c = 1; c <= Math.max(ws.columnCount, Number(celda.col)); c++) {
    if (ws.getCell(Number(celda.row), c).master.address === celda.address) ancho += ws.getColumn(c).width ?? 9;
  }
  const enLineas = (letra: number) => Math.ceil(String(celda.value).length * 1.1 * letra / 11 / ancho);
  let letra = celda.font?.size ?? 11;
  // Una descripción larga en letra grande dejaría la fila de una página entera: baja a 10.
  if (enLineas(letra) > 4) letra = Math.min(letra, 10);
  const alto = Math.min(409, Math.ceil(enLineas(letra) * letra * 1.35)); // 409 es el máximo de Excel
  const fila = ws.getRow(Number(celda.row));
  if (enLineas(letra) < 2 || (fila.height ?? 15) >= alto) return;
  fila.height = alto;
  celda.style = { ...celda.style, font: { ...celda.font, size: letra }, alignment: { ...celda.alignment, wrapText: true } };
}

/** Escribe datos, respuestas, precios, totales y firma. Devuelve cuántas casillas llenó y el total neto. */
export function rellenarFormularioExcel(
  wb: ExcelJS.Workbook, form: FormularioExcel, matches: CandidatoPrecio[],
  respuestas: { id: string; valor: string }[], firma: ImagenFirma | null, timbre: ImagenFirma | null,
): { completados: number; totalNeto: number | null } {
  const { ws, tabla } = form;
  for (const d of form.datos) ws.getCell(d.celda).value = d.valor;
  for (const r of respuestas) ws.getCell(r.id.replace('celda:', '')).value = /^\d+$/.test(r.valor) ? Number(r.valor) : r.valor;
  for (const ref of [...form.datos.map(d => d.celda), ...respuestas.map(r => r.id.replace('celda:', ''))]) mostrarEntero(ws, ws.getCell(ref));
  const precios = escribirPreciosExcel(wb, tabla, matches);

  // Las fórmulas conservan el resultado viejo (0) hasta recalcular: se deja el correcto para quien no recalcula.
  const conResultado = (fila: number, result: number) => {
    const celda = tabla.colTotal ? ws.getCell(fila, tabla.colTotal) : null;
    if (celda && celda.value && typeof celda.value === 'object') celda.value = { ...celda.value, result } as ExcelJS.CellValue;
  };
  for (const m of matches) {
    const cantidad = tabla.colCantidad ? numeroCelda(ws.getCell(m.fila, tabla.colCantidad).value) : null;
    conResultado(m.fila, (cantidad ?? 1) * m.precioUnitario);
  }
  const pie = detectarPie(ws, tabla);
  const neto = precios.totalEscritoNeto ?? 0;
  const iva = pie.iva ? Math.round(neto * pie.iva.pct / 100) : 0;
  if (pie.sumatoria) conResultado(pie.sumatoria.fila, neto);
  if (pie.iva) conResultado(pie.iva.fila, iva);
  if (pie.bruto) conResultado(pie.bruto.fila, neto + iva);
  wb.calcProperties.fullCalcOnLoad = true;

  if (form.firma) {
    const fila = Math.max(0, form.firma.fila - 1 - FILAS_DE_FIRMA);
    [firma, timbre].forEach((img, i) => {
      if (!img) return;
      const id = wb.addImage({ buffer: img.buffer as unknown as ExcelJS.Buffer, extension: img.extension === 'png' ? 'png' : 'jpeg' });
      ws.addImage(id, {
        tl: { col: tabla.colProducto - 1 + i * 2, row: fila },
        ext: { width: Math.round(ALTO_IMAGEN_PX * img.anchoPx / img.altoPx), height: ALTO_IMAGEN_PX },
      });
    });
  }
  return { completados: form.datos.length + respuestas.length + precios.completados, totalNeto: precios.totalEscritoNeto };
}
