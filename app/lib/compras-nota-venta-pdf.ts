// app/lib/compras-nota-venta-pdf.ts
// PDF de CONSULTA de una nota de venta (Obuma no entrega el suyo): carta, emisor y logo de la empresa del negocio, líneas y totales.
// Sirve para las notas leídas de Obuma y para el borrador de LICITANK. Sin base de datos ni red: recibe todo armado.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import { envolverTexto, textoSeguro } from '@/app/lib/compras-etiqueta-core';

export interface EmisorNota { razonSocial: string; rut: string; giro: string; direccion: string }
export interface DatosNotaPdf {
  titulo: string;                 // «Nota de venta N° 980» o «Nota de venta · borrador»
  aviso: string;                  // pie de cada hoja: de dónde salen los datos y que no es un documento tributario
  fecha: string;                  // dd-mm-aaaa; vacío = no se muestra
  licitacion: string | null;
  cliente: { rut: string; razonSocial: string; direccion: string };
  direccionDespacho: string; observacion: string;
  lineas: { sku: string; nombre: string; cantidad: number; precio: number; subtotal: number }[];
  neto: number; iva: number; total: number;
}

const NEGRO = rgb(0.09, 0.11, 0.14), GRIS = rgb(0.38, 0.42, 0.48), LINEA = rgb(0.8, 0.83, 0.87);
const W = 612, H = 792, M = 36;
const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const cantidadTxt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('es-CL') : n.toLocaleString('es-CL', { maximumFractionDigits: 3 }));

export async function generarPdfNotaVenta(d: DatosNotaPdf, emisor: EmisorNota, logo?: { bytes: Uint8Array; tipo: 'png' | 'jpg' } | null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrita = await pdf.embedFont(StandardFonts.HelveticaBold);
  let img: PDFImage | null = null;
  if (logo) { try { img = logo.tipo === 'png' ? await pdf.embedPng(logo.bytes) : await pdf.embedJpg(logo.bytes); } catch { img = null; } }

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const texto = (t: string, x: number, yy: number, s = 9, f: PDFFont = normal, color = NEGRO) => page.drawText(textoSeguro(t), { x, y: yy, size: s, font: f, color });
  const derecha = (t: string, x: number, yy: number, s = 9, f: PDFFont = normal, color = NEGRO) => texto(t, x - f.widthOfTextAtSize(textoSeguro(t), s), yy, s, f, color);
  const raya = (yy: number) => page.drawLine({ start: { x: M, y: yy }, end: { x: W - M, y: yy }, thickness: 0.6, color: LINEA });
  const envolver = (t: string, ancho: number, s: number, max: number, f: PDFFont = normal) => envolverTexto(textoSeguro(t), ancho, x => f.widthOfTextAtSize(x, s), max);

  // Cabecera: logo y emisor a la izquierda, número y fecha a la derecha.
  if (img) {
    const k = Math.min(130 / img.width, 48 / img.height);
    page.drawImage(img, { x: M, y: y - img.height * k, width: img.width * k, height: img.height * k });
    y -= img.height * k + 8;
  }
  derecha(d.titulo, W - M, H - M - 16, 16, negrita);
  if (d.fecha) derecha(`Fecha ${d.fecha}`, W - M, H - M - 32, 10, normal, GRIS);
  if (emisor.razonSocial) { texto(emisor.razonSocial, M, y - 10, 10, negrita); y -= 14; }
  for (const t of [emisor.rut && `RUT ${emisor.rut}`, emisor.giro, emisor.direccion].filter(Boolean) as string[])
    for (const l of envolver(t, 320, 8.5, 2)) { texto(l, M, y - 9, 8.5, normal, GRIS); y -= 11; }
  y -= 8; raya(y); y -= 4;

  // Cliente y datos del despacho.
  const filas: [string, string][] = [
    ['Cliente', d.cliente.razonSocial], ['RUT', d.cliente.rut], ['Dirección', d.cliente.direccion],
    ['Despacho', d.direccionDespacho !== d.cliente.direccion ? d.direccionDespacho : ''], ['Licitación', d.licitacion ?? ''], ['Observación', d.observacion],
  ];
  for (const [rotulo, valor] of filas) {
    if (!valor) continue;
    texto(rotulo, M, y - 11, 8.5, normal, GRIS);
    for (const l of envolver(valor, W - 2 * M - 70, 9.5, 3)) { texto(l, M + 70, y - 11, 9.5); y -= 13; }
  }
  y -= 10;

  // Líneas.
  const xSku = M, xNombre = M + 78, xCant = W - M - 150, xPrecio = W - M - 76, xSub = W - M;
  const anchoNombre = xCant - 40 - xNombre;
  const encabezado = () => {
    texto('SKU', xSku, y - 9, 8, normal, GRIS); texto('Producto', xNombre, y - 9, 8, normal, GRIS);
    derecha('Cant.', xCant, y - 9, 8, normal, GRIS); derecha('Precio neto', xPrecio, y - 9, 8, normal, GRIS); derecha('Subtotal', xSub, y - 9, 8, normal, GRIS);
    y -= 14; raya(y);
  };
  const hojaNueva = () => { page = pdf.addPage([W, H]); y = H - M; texto(`${d.titulo} (continúa)`, M, y - 10, 10, negrita, GRIS); y -= 20; };
  encabezado();
  for (const l of d.lineas) {
    const nombre = envolver(l.nombre, anchoNombre, 8.5, 3);
    const alto = Math.max(nombre.length, 1) * 11 + 5;
    if (y - alto < M + 20) { hojaNueva(); encabezado(); }
    texto(l.sku || '—', xSku, y - 11, 8);
    nombre.forEach((t, i) => texto(t, xNombre, y - 11 - i * 11, 8.5));
    derecha(cantidadTxt(l.cantidad), xCant, y - 11, 8.5);
    derecha(clp(l.precio), xPrecio, y - 11, 8.5);
    derecha(clp(l.subtotal), xSub, y - 11, 8.5);
    y -= alto; raya(y);
  }

  // Totales.
  if (y - 60 < M + 20) hojaNueva();
  y -= 6;
  for (const [rotulo, valor, fuerte] of [['Neto', d.neto, false], ['IVA 19 %', d.iva, false], ['Total', d.total, true]] as [string, number, boolean][]) {
    texto(rotulo, xCant - 20, y - 12, fuerte ? 11 : 9.5, fuerte ? negrita : normal, fuerte ? NEGRO : GRIS);
    derecha(clp(valor), xSub, y - 12, fuerte ? 11 : 9.5, fuerte ? negrita : normal);
    y -= 16;
  }

  for (const p of pdf.getPages()) p.drawText(textoSeguro(d.aviso), { x: M, y: M - 16, size: 7.5, font: normal, color: GRIS });
  return pdf.save();
}
