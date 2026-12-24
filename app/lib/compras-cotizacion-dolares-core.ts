// app/lib/compras-cotizacion-dolares-core.ts
// COTIZACIÓN CON LÍNEAS EN DÓLARES Y EN PESOS A LA VEZ — piezas PURAS (sin BD ni IA).
//
// Caso real (727202-72-LP26, Hoffens 11-12, 23-dic-2026): tuberías «US$ 3,3674» y, en el mismo documento, llaves y flete en pesos. El sistema
// guarda UNA moneda por cotización: en pesos, la tubería quedaba a $3; en dólares, una llave de $1.771 quedaba a $1.813.770.
// Regla del dueño: el sistema NO convierte solo, PREGUNTA. Mientras nadie responda, esas líneas quedan sin precio en pesos (nunca un dólar como
// peso) y sus productos con el aviso «En dólares: …».
// La cotización ENTERA en dólares también pregunta: se guarda en USD sin tipo de cambio (`dolaresPorConfirmar`) y no se empareja ni se compara
// hasta que alguien responda; al decir «sí» toma el dólar del día (tipo_cambio_usado) y sigue como cualquier cotización en moneda extranjera.
import { lineasDesdeTabla, numeroDeTexto, type LineaCotizacion } from '@/app/lib/compras-cotizacion-lineas';

const RE_DOLAR = /(?:US\s?\$|U\$S?|\bUSD\b)\s*\$?\s*(\d[\d.,]*)/gi;
const RE_PESO = /(?:^|[^SU])\$\s*(\d[\d.,]*)/gi;
const montos = (texto: string, re: RegExp) => [...texto.matchAll(re)].map(m => numeroDeTexto(m[1])).filter((n): n is number => n != null && n > 0);
const igual = (a: number | null, b: number) => a != null && a > 0 && Math.abs(a - b) <= Math.max(0.006, a * 0.0005);

/** Marca con `moneda: 'USD'` las líneas cuyo precio el documento imprime con US$, solo si OTRAS líneas vienen en pesos. Si no hay mezcla, no toca nada. */
export function marcarLineasEnDolares(lineas: LineaCotizacion[], texto: string): { lineas: LineaCotizacion[]; mixta: boolean } {
  const usd = montos(texto, RE_DOLAR), clp = montos(texto, RE_PESO);
  const esta = (l: LineaCotizacion, lista: number[]) => lista.some(n => igual(l.precioUnitario, n)) || lista.some(n => igual(l.total, n));
  const enDolares = lineas.map(l => esta(l, usd) && !esta(l, clp));
  const enPesos = lineas.map((l, i) => !enDolares[i] && esta(l, clp));
  const mixta = enDolares.some(Boolean) && enPesos.some(Boolean);
  // La lectura redondea el unitario a 2 decimales (US$ 0,3164 → 0,32: 1 % de error): en dólares vale el monto exacto que imprime el documento.
  const exacto = (l: LineaCotizacion) => {
    const real = l.total && l.cantidad ? l.total / l.cantidad : l.precioUnitario;
    return usd.filter(n => igual(l.precioUnitario, n)).sort((a, b) => Math.abs(a - real!) - Math.abs(b - real!))[0] ?? l.precioUnitario;
  };
  return { mixta, lineas: mixta ? lineas.map((l, i) => (enDolares[i] ? { ...l, precioUnitario: exacto(l), moneda: 'USD' as const } : l)) : lineas };
}

/** Líneas de la tabla guardada que siguen en dólares. */
export const lineasEnDolares = (texto: string | null | undefined): LineaCotizacion[] => lineasDesdeTabla(String(texto || '')).filter(l => l.moneda === 'USD');

/** ¿Es una cotización entera en dólares que nadie ha pasado a pesos? Sus precios NO son pesos: no se empareja ni se compara. */
export const dolaresPorConfirmar = (c: { moneda?: string | null; tipoCambioUsado?: number | string | null }): boolean => c.moneda === 'USD' && !(Number(c.tipoCambioUsado) > 0);

const MARCA_FLETE_USD = 'Flete en dólares: US$ ';
/** `flete_monto` se guarda siempre en pesos: mientras la cotización siga en dólares, su flete espera en las notas. */
export const notaFleteEnDolares = (usd: number) => `${MARCA_FLETE_USD}${usd}`;
export function fleteEnDolares(notas: string | null | undefined): number | null {
  const n = Number(String(notas || '').split(' · ').find(t => t.startsWith(MARCA_FLETE_USD))?.slice(MARCA_FLETE_USD.length));
  return n > 0 ? n : null;
}
/** Las notas sin las marcas de «dólares por confirmar». */
export const notasSinMarcasDeDolares = (notas: string | null | undefined): string[] =>
  String(notas || '').split(' · ').filter(t => t && !t.startsWith(MARCA_DOLARES_SIN_PASAR) && !t.startsWith(MARCA_FLETE_USD));

/** El texto guardado con sus US$ pasados a pesos: la tabla de líneas y también el resto, para que volver a leer la cotización no reviva los dólares. */
export function pasarTextoAPesos(texto: string, tipoCambio: number): string {
  const pesos = (n: number) => String(Math.round(n * tipoCambio * 100) / 100);
  return texto
    .replace(/\| precio unitario US\$ ([\d.]+|—) \| total US\$ ([\d.]+|—)/g, (_, u, t) =>
      `| precio unitario ${u === '—' ? u : pesos(Number(u))} | total ${t === '—' ? t : String(Math.round(Number(t) * tipoCambio))}`)
    .replace(RE_DOLAR, (todo, n: string) => {
      const v = /^\d{1,3},\d{3}$/.test(n) ? null : numeroDeTexto(n);   // «3,367» puede ser 3 dólares y fracción o 3.367: no se adivina
      return v == null ? todo : `$ ${(Math.round(v * tipoCambio * 100) / 100).toLocaleString('es-CL')}`;
    });
}

const PREFIJO = 'En dólares: US$ ';
const fmtUsd = (n: number) => n.toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** Aviso del producto mientras su precio sigue en dólares. Lleva el monto: de ahí sale el precio cuando la persona responde «sí». */
export const detalleEnDolares = (usd: number, cola = 'Falta confirmar si se pasa a pesos.') => `${PREFIJO}${fmtUsd(usd)} por unidad. ${cola}`;
/** El monto en dólares de un aviso de `detalleEnDolares`; null si el detalle es otra cosa. */
export function dolaresDelDetalle(detalle: string | null | undefined): number | null {
  const m = /^En dólares: US\$ ([\d.]+(?:,\d+)?) por unidad/.exec(String(detalle || ''));
  const n = m ? Number(m[1].replace(/\./g, '').replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Marca en las notas: una persona decidió NO pasar a pesos las líneas en dólares. */
export const MARCA_DOLARES_SIN_PASAR = 'Dólares sin pasar a pesos:';
