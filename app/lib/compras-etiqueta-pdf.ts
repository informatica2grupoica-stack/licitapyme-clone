// app/lib/compras-etiqueta-pdf.ts
// PDF de etiquetas de DESPACHO: una por bulto («Bulto 3 de 10») con remitente, destinatario y SOLO lo que va en ese bulto. Si el contenido no cabe
// en la hoja del formato, el mismo bulto sigue en la hoja siguiente («continúa»). Sin base de datos ni red: recibe todo armado y ya revisado.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { FORMATOS, envolverTexto, textoSeguro, type Armado, type LineaEtiqueta, type OpcionesEtiqueta } from '@/app/lib/compras-etiqueta-core';

export interface DatosEtiqueta {
  folioNota: string;
  remitente: { razonSocial: string; rut: string; direccion: string };
  licitacion: string | null;
  lineas: LineaEtiqueta[];
  armado: Armado;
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
  const anchoUtil = W - 2 * M;
  const wSku = o.sku ? (chica ? 52 : 74) : 0, wCant = chica ? 34 : 46;
  const wNombre = anchoUtil - wSku - wCant - 8;
  const interlinea = F * 1.25;
  const total = d.armado.bultos.length;
  const dest = d.armado.destinatario;

  function cabecera(page: PDFPage, bulto: number, continua: boolean): number {
    let y = H - M;
    const escribir = (t: string, s: number, f: PDFFont, color = NEGRO, maxLineas = 2) => {
      for (const l of envolverTexto(textoSeguro(t), anchoUtil, x => f.widthOfTextAtSize(x, s), maxLineas)) { page.drawText(l, { x: M, y: y - s, size: s, font: f, color }); y -= s * 1.25; }
    };
    const raya = () => { y -= 3; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINEA }); y -= 5; };
    const grande = chica ? 20 : 30;
    const txtBulto = `Bulto ${bulto} de ${total}`;
    if (continua) {
      escribir(`${txtBulto} · nota ${d.folioNota} · ${dest.nombre} (continúa)`, F + 1, negrita, GRIS);
      y -= 4;
    } else {
      // Logo a la izquierda y número de bulto a la derecha; en la etiqueta chica el número va debajo del logo.
      let altoLogo = 0;
      if (img) {
        const k = Math.min((chica ? 80 : 120) / img.width, (chica ? 28 : 46) / img.height);
        altoLogo = img.height * k;
        page.drawImage(img, { x: M, y: y - altoLogo, width: img.width * k, height: altoLogo });
      }
      if (chica) { y -= altoLogo ? altoLogo + 4 : 0; page.drawText(txtBulto, { x: M, y: y - grande, size: grande, font: negrita, color: NEGRO }); y -= grande + 6; }
      else {
        page.drawText(txtBulto, { x: W - M - negrita.widthOfTextAtSize(txtBulto, grande), y: y - grande, size: grande, font: negrita, color: NEGRO });
        y -= Math.max(altoLogo, grande) + 8;
      }
      escribir(['Remite: ' + d.remitente.razonSocial, d.remitente.rut && 'RUT ' + d.remitente.rut].filter(Boolean).join(' · '), F - 0.5, normal, GRIS);
      if (d.remitente.direccion) escribir(d.remitente.direccion, F - 0.5, normal, GRIS);
      raya();
      escribir('Destinatario', F - 1, normal, GRIS);
      escribir(dest.nombre, F + (chica ? 3 : 6), negrita, NEGRO, 3);
      escribir([dest.direccion, dest.comuna].filter(Boolean).join(', '), F + (chica ? 2 : 4), negrita, NEGRO, 3);
      const atencion = [dest.atencion && 'Atención: ' + dest.atencion, dest.telefono && 'Teléfono ' + dest.telefono].filter(Boolean).join(' · ');
      if (atencion) escribir(atencion, F + 1, normal);
      raya();
      const refs = [dest.ordenCompra && 'OC ' + dest.ordenCompra, o.licitacion && d.licitacion && 'Licitación ' + d.licitacion, o.nroNota && 'Nota de venta ' + d.folioNota, dest.guia && 'Guía ' + dest.guia].filter(Boolean).join(' · ');
      if (refs) { escribir(refs, F, normal, GRIS); raya(); }
    }
    // Encabezado del contenido.
    const rot = (t: string, x: number, der = false) => page.drawText(t, { x: der ? x - normal.widthOfTextAtSize(t, F - 1) : x, y: y - F, size: F - 1, font: normal, color: GRIS });
    if (o.sku) rot('SKU', M);
    rot(o.nombre ? 'Contenido de este bulto' : 'Contenido', M + wSku);
    rot('Cant.', W - M, true);
    return y - (F + 4);
  }

  d.armado.bultos.forEach((b, k) => {
    let page = pdf.addPage([W, H]);
    let y = cabecera(page, k + 1, false);
    for (const item of b.items) {
      const linea = d.lineas[item.linea];
      const nombre = o.nombre ? envolverTexto(textoSeguro(linea.nombre), wNombre, x => normal.widthOfTextAtSize(x, F), chica ? 2 : 3) : [''];
      const alto = Math.max(nombre.length, 1) * interlinea + 3;
      if (y - alto < M) { page = pdf.addPage([W, H]); y = cabecera(page, k + 1, true); }
      if (o.sku) page.drawText(textoSeguro(linea.sku) || '—', { x: M, y: y - F, size: F - 0.5, font: normal, color: NEGRO });
      nombre.forEach((t, i) => page.drawText(t, { x: M + wSku, y: y - F - i * interlinea, size: F, font: normal, color: NEGRO }));
      const c = cantidadTxt(item.cantidad);
      page.drawText(c, { x: W - M - negrita.widthOfTextAtSize(c, F + 1), y: y - F, size: F + 1, font: negrita, color: NEGRO });
      y -= alto;
      page.drawLine({ start: { x: M, y: y + 1 }, end: { x: W - M, y: y + 1 }, thickness: 0.4, color: LINEA });
    }
  });
  return pdf.save();
}
