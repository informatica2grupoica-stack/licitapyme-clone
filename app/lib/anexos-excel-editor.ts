// app/lib/anexos-excel-editor.ts
// Una hoja de Excel para editarla viéndola como planilla: medidas, combinadas y formato básico. Sin red ni base.
import type ExcelJS from 'exceljs';

export interface CeldaExcel {
  /** «Hoja!B4»; null = no se edita (fórmula, fecha u otro valor que se perdería). */
  id: string | null; texto: string; cols: number; filas: number;
  negrita?: boolean; pt?: number; alinear?: string; fondo?: string; borde?: boolean;
}
export interface HojaExcel { nombre: string; anchos: number[]; filas: { alto: number | null; celdas: CeldaExcel[] }[] }

export function hojaEditable(ws: ExcelJS.Worksheet): HojaExcel {
  // El formato suele pintar miles de filas y columnas de más: se muestra hasta la última con algo escrito.
  let ancho = 0, alto = 0;
  const fin = new Map<string, { col: number; fila: number }>();
  ws.eachRow(row => row.eachCell(c => {
    const maestra = c.isMerged ? c.master.address : c.address;
    if (c.isMerged && !c.master.text) return;
    ancho = Math.max(ancho, Number(c.col));
    alto = Math.max(alto, Number(c.row));
    fin.set(maestra, { col: Number(c.col), fila: Number(c.row) });
  }));
  // Las combinadas vacías también ocupan su lugar.
  for (let f = 1; f <= alto; f++) for (let c = 1; c <= ancho; c++) {
    const celda = ws.getCell(f, c);
    if (celda.isMerged && !celda.master.text) fin.set(celda.master.address, { col: c, fila: f });
  }

  const filas = Array.from({ length: alto }, (_, i) => {
    const row = ws.getRow(i + 1);
    const celdas: CeldaExcel[] = [];
    for (let col = 1; col <= ancho; col++) {
      const c = row.getCell(col);
      if (c.isMerged && c.master.address !== c.address) continue;
      const hasta = (c.isMerged && fin.get(c.address)) || { col, fila: i + 1 };
      const editable = !c.formula && (c.value === null || typeof c.value !== 'object' || 'richText' in c.value);
      const resultado = c.formula ? c.result : null;
      const fondo = c.fill?.type === 'pattern' && c.fill.pattern === 'solid' ? c.fill.fgColor?.argb : undefined;
      celdas.push({
        id: editable ? `${ws.name}!${c.address}` : null,
        texto: typeof resultado === 'number' ? resultado.toLocaleString('es-CL') : c.text ?? '',
        cols: hasta.col - col + 1, filas: hasta.fila - i,
        negrita: c.font?.bold || undefined, pt: c.font?.size, alinear: c.alignment?.horizontal,
        fondo: fondo && /^[0-9A-F]{8}$/i.test(fondo) ? `#${fondo.slice(2)}` : undefined,
        borde: !!(c.border?.top || c.border?.bottom || c.border?.left || c.border?.right) || undefined,
      });
    }
    return { alto: row.height ? Math.round(row.height * 4 / 3) : null, celdas };
  });
  return { nombre: ws.name, anchos: Array.from({ length: ancho }, (_, i) => Math.round((ws.getColumn(i + 1).width ?? 9) * 7 + 5)), filas };
}
