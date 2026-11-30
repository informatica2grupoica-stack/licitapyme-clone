// app/lib/compras-etiqueta-pdf.ts
// PDF de etiquetas de despacho: una por bulto («Bulto 3 de 10»), con lo que marque el usuario. Si los ítems no caben en la hoja del formato,
// el mismo bulto sigue en la hoja siguiente («continúa»). Sin base de datos ni red: recibe todo armado.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { FORMATOS, envolverTexto, textoSeguro, type OpcionesEtiqueta } from '@/app/lib/compras-etiqueta-core';

export interface DatosEtiqueta {
  folioNota: string;
  clienteRazonSocial: string; clienteDireccion: string; direccionDespacho: string;
  licitacion: string | null;
  lineas: { sku: string; nombre: string; cantidad: number }[];
}

const NEGRO = rgb(0.09, 0.11, 0.14), GRIS = rgb(0.38, 0.42, 0.48), LINEA = rgb(0.8, 0.83, 0.87);
const cantidadTxt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('es-CL') : n.toLocaleString('es-CL', { maximumFractionDigits: 3 }));

export async function generarPdfEtiquetas(d: DatosEtiqueta, o: OpcionesEtiqueta, logo?: { bytes: Uint8Array; tipo: 'png' | 'jpg' } | null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrita = await pdf.embedFont(StandardFonts.HelveticaBold);
  let img: PDFImage | null = null;
  if (o.logo && logo) { try { img = logo.tipo === 'png' ? await pdf.embedPng(logo.bytes) : await pdf.embedJpg(logo.bytes); } catch { img = null; } }

  const { ancho: W, alto: H } = FORMATOS[o.formato];
  const chica = W < 300;
  const M = chica ? 16 : 28;                       // margen
  const F = chica ? 8 : 9.5;                       // tamaño base
  const medir = (f: PDFFont, s: number) => (t: string) => f.widthOfTextAtSize(t, s);

  const columnas = [o.sku && 'sku', o.nombre && 'nombre', o.cantidad && 'cantidad'].filter(Boolean) as ('sku' | 'nombre' | 'cantidad')[];
  const wSku = chica ? 52 : 74, wCant = chica ? 34 : 46;
  const anchoUtil = W - 2 * M;
  const wNombre = anchoUtil - (columnas.includes('sku') ? wSku : 0) - (columnas.includes('cantidad') ? wCant : 0) - 8;
  const interlinea = F * 1.25;

  function cabecera(page: PDFPage, bulto: number, continua: boolean): number {
    let y = H - M;
    const grande = chica ? 20 : 30;
    const txtBulto = `Bulto ${bulto} de ${o.bultos}`;
    const wB = negrita.widthOfTextAtSize(txtBulto, grande);
    const xTexto = M;
    if (img && !continua) {
      const k = Math.min((chica ? 70 : 120) / img.width, (chica ? 28 : 46) / img.height);
      page.drawImage(img, { x: M, y: y - img.height * k, width: img.width * k, height: img.height * k });
      y -= img.height * k + 6;
    }
    if (continua) {
      page.drawText(textoSeguro(`${txtBulto} · nota ${d.folioNota} (continúa)`), { x: xTexto, y: y - F, size: F + 1, font: negrita, color: GRIS });
      y -= F + 10;
    } else {
      // Si el rótulo no cabe junto al logo, queda bajo él; en la etiqueta chica siempre va solo.
      const x = Math.max(M, W - M - wB);
      page.drawText(txtBulto, { x: chica ? M : x, y: chica ? y - grande : H - M - grande, size: grande, font: negrita, color: NEGRO });
      y = Math.min(y, H - M - grande) - (chica ? grande + 6 : 8);
      if (o.nroNota) { page.drawText(textoSeguro(`Nota de venta N° ${d.folioNota}`), { x: M, y: y - F - 1, size: F + 3, font: negrita, color: NEGRO }); y -= F + 9; }
      if (o.cliente && d.clienteRazonSocial) {
        for (const l of envolverTexto(textoSeguro(d.clienteRazonSocial), anchoUtil, medir(negrita, F + 2), 2)) { page.drawText(l, { x: M, y: y - F - 2, size: F + 2, font: negrita, color: NEGRO }); y -= F + 5; }
      }
      const extra: string[] = [];
      if (o.direccion && (d.direccionDespacho || d.clienteDireccion)) extra.push(`Despacho: ${d.direccionDespacho || d.clienteDireccion}`);
      if (o.licitacion && d.licitacion) extra.push(`Licitación: ${d.licitacion}`);
      for (const t of extra) for (const l of envolverTexto(textoSeguro(t), anchoUtil, medir(normal, F), 2)) { page.drawText(l, { x: M, y: y - F, size: F, font: normal, color: GRIS }); y -= interlinea; }
      y -= 4;
    }
    if (o.items && columnas.length) {
      page.drawLine({ start: { x: M, y: y - 2 }, end: { x: W - M, y: y - 2 }, thickness: 0.8, color: LINEA });
      y -= 4;
      let x = M; const rot = (t: string, xx: number, der = false) => page.drawText(t, { x: der ? xx - normal.widthOfTextAtSize(t, F - 1) : xx, y: y - F, size: F - 1, font: normal, color: GRIS });
      if (columnas.includes('sku')) { rot('SKU', x); x += wSku; }
      if (columnas.includes('nombre')) { rot('Producto', x); x += wNombre; }
      if (columnas.includes('cantidad')) rot('Cant.', W - M, true);
      y -= F + 4;
    }
    return y;
  }

  for (let bulto = 1; bulto <= o.bultos; bulto++) {
    let page = pdf.addPage([W, H]);
    let y = cabecera(page, bulto, false);
    if (!o.items || !columnas.length) continue;
    for (const l of d.lineas) {
      const nombreLineas = columnas.includes('nombre') ? envolverTexto(textoSeguro(l.nombre), wNombre, medir(normal, F), chica ? 2 : 3) : [''];
      const alto = Math.max(nombreLineas.length, 1) * interlinea + 3;
      if (y - alto < M) { page = pdf.addPage([W, H]); y = cabecera(page, bulto, true); }
      let x = M;
      if (columnas.includes('sku')) { page.drawText(textoSeguro(l.sku) || '—', { x, y: y - F, size: F - 0.5, font: normal, color: NEGRO }); x += wSku; }
      if (columnas.includes('nombre')) { nombreLineas.forEach((t, i) => page.drawText(t, { x, y: y - F - i * interlinea, size: F, font: normal, color: NEGRO })); x += wNombre; }
      if (columnas.includes('cantidad')) { const t = cantidadTxt(l.cantidad); page.drawText(t, { x: W - M - negrita.widthOfTextAtSize(t, F), y: y - F, size: F, font: negrita, color: NEGRO }); }
      y -= alto;
      page.drawLine({ start: { x: M, y: y + 1 }, end: { x: W - M, y: y + 1 }, thickness: 0.4, color: LINEA });
    }
  }
  return pdf.save();
}
