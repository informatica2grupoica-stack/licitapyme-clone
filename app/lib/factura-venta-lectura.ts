// Lee el N° y la fecha de emisión de la factura de venta que se sube (XML del SII, o PDF con texto como el de Obuma). Sin IA.
// Si el archivo es una foto o un PDF escaneado, o no es una factura, devuelve todo en null: no se adivina.
import { parsearFacturaXml } from '@/app/lib/factura-xml';

export interface LecturaFacturaVenta { numero: string | null; emitidaAt: string | null }
const NADA: LecturaFacturaVenta = { numero: null, emitidaAt: null };

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const iso = (a: string, m: number, d: string) => (m >= 1 && m <= 12 ? `${a}-${String(m).padStart(2, '0')}-${d.padStart(2, '0')}` : null);

/** Texto de un PDF de factura. El N° tiene que venir justo bajo el título «FACTURA … ELECTRÓNICA» (así no se toma el folio de una guía o referencia). */
export function leerTextoFactura(texto: string): LecturaFacturaVenta {
  const m = /FACTURA(?:\s+NO\s+AFECTA\s+O)?(?:\s+EXENTA)?\s+ELECTR[ÓO]NICA\s*N\s*[°ºo]\.?\s*:?\s*(\d{1,10})/i.exec(texto);
  if (!m) return NADA;
  const f = /Fecha\s+(?:de\s+)?Emisi[óo]n\s*:?\s*(\d{1,2})(?:\s+de\s+([a-z]+)\s+(?:de|del)\s+|[-/](\d{1,2})[-/])(\d{4})/i.exec(texto);
  return { numero: m[1], emitidaAt: f ? iso(f[4], f[2] ? MESES.indexOf(f[2].toLowerCase()) + 1 : Number(f[3]), f[1]) : null };
}

export async function leerFacturaVenta(buffer: Buffer, nombre: string): Promise<LecturaFacturaVenta> {
  try {
    if (/\.xml$/i.test(nombre)) {
      const x = parsearFacturaXml(buffer.toString('latin1'));
      return x && ['33', '34'].includes(x.tipoDte) ? { numero: x.folio, emitidaAt: x.fechaEmision } : NADA;
    }
    if (buffer.subarray(0, 4).toString() !== '%PDF') return NADA;
    const pdfParse = (await import('@/app/lib/pdf-parse-seguro')).default;
    return leerTextoFactura((await pdfParse(buffer)).text || '');
  } catch (e) {
    console.warn('[factura-venta] no se pudo leer el archivo:', String(e).slice(0, 150));
    return NADA;
  }
}
