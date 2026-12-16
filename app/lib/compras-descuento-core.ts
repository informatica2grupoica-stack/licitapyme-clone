// app/lib/compras-descuento-core.ts
// DESCUENTO DEL DOCUMENTO: ¿la cotización trae un descuento general y está aplicado en lo que guardamos? PURO (sin BD), con pruebas.
// Caso real (5300-65-LP26, Garoen, 16-dic-2026): lista $54.628.200, descuento $7.028.200, neto $47.600.000; al editarla se perdió el
// descuento, quedó el precio de lista (y el total CON IVA en la cabecera) y ninguna pantalla lo decía.
import { lineasDesdeTabla, descuentoMontoDelTexto, descuentoPctDelTexto, numerosDelTexto, pctDeMonto } from '@/app/lib/compras-cotizacion-lineas';

export type EstadoDescuento = 'aplicado' | 'no_aplicado' | 'con_iva' | 'revisar';

export interface DescuentoDocumento {
  /** En la moneda del documento, sin IVA (o como el documento imprima sus líneas). */
  lista: number; monto: number; neto: number; pct: number;
  /** Precio unitario de cada línea del documento, de lista y con el descuento. */
  unitarios: Array<{ lista: number; neto: number }>;
}

/** El descuento general del documento, solo si sus propias cifras lo prueban (lista − descuento = neto impreso). null = no hay o no se puede probar. */
export function descuentoDelDocumento(texto: string | null | undefined): DescuentoDocumento | null {
  const t = String(texto || '');
  const lineas = lineasDesdeTabla(t);
  const suma = lineas.reduce((a, l) => a + (l.total ?? 0), 0);
  if (!(suma > 0)) return null;
  // La tabla que antepone el extractor no es «el documento»: la prueba se busca en el resto del texto.
  const cuerpo = t.slice(t.indexOf('\n\n') + 2);
  const numeros = numerosDelTexto(cuerpo);
  const impreso = (n: number) => numeros.some(x => Math.abs(x - n) <= 2);
  const montoImpreso = descuentoMontoDelTexto(cuerpo);
  const pctImpreso = descuentoPctDelTexto(cuerpo);

  // Las líneas pueden venir a precio de lista (se resta) o ya con el descuento (se suma para saber la lista).
  const candidatos: Array<{ lista: number; neto: number }> = [];
  if (montoImpreso != null) candidatos.push({ lista: suma, neto: suma - montoImpreso }, { lista: suma + montoImpreso, neto: suma });
  if (pctImpreso != null) candidatos.push({ lista: suma, neto: Math.round(suma * (1 - pctImpreso / 100)) }, { lista: Math.round(suma / (1 - pctImpreso / 100)), neto: suma });
  const c = candidatos.find(x => x.neto > 0 && x.lista > x.neto && impreso(x.lista) && impreso(x.neto));
  if (!c) return null;

  const factor = c.neto / c.lista;
  const lineasALista = c.lista === suma;
  const unitarios = lineas.flatMap(l => {
    // Si el unitario por la cantidad supera el total de la línea, ese unitario es de lista: manda el total.
    const porTotal = l.total != null ? l.total / (l.cantidad || 1) : null;
    const u = porTotal != null && (l.precioUnitario == null || l.precioUnitario > porTotal * 1.001) ? porTotal : l.precioUnitario;
    if (u == null || !(u > 0)) return [];
    return [lineasALista ? { lista: u, neto: u * factor } : { lista: u / factor, neto: u }];
  });
  return { lista: c.lista, neto: c.neto, monto: c.lista - c.neto, pct: pctDeMonto(c.lista - c.neto, c.lista), unitarios };
}

const igual = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, b * 0.001);

/** A qué corresponde un precio guardado: al de lista, al descontado o a uno de ellos CON IVA. null = a ninguna línea. */
export function clasificarPrecio(d: DescuentoDocumento, precio: number): { como: 'aplicado' | 'no_aplicado' | 'con_iva'; unitario: { lista: number; neto: number } } | null {
  // La cabecera puede traer el TOTAL del documento en vez de un unitario: cuenta igual.
  const opciones = [...d.unitarios, { lista: d.lista, neto: d.neto }];
  for (const [como, valor] of [
    ['aplicado', (u: { neto: number }) => u.neto], ['no_aplicado', (u: { lista: number }) => u.lista],
    ['con_iva', (u: { neto: number }) => u.neto * 1.19], ['con_iva', (u: { lista: number }) => u.lista * 1.19],
  ] as Array<['aplicado' | 'no_aplicado' | 'con_iva', (u: { lista: number; neto: number }) => number]>) {
    const unitario = opciones.find(u => igual(precio, valor(u)));
    if (unitario) return { como, unitario };
  }
  return null;
}

/** Estado conjunto de los precios guardados (netos, en la moneda del documento). */
export function estadoDelDescuento(d: DescuentoDocumento, precios: number[]): EstadoDescuento {
  const vistos = new Set(precios.filter(p => p > 0).map(p => clasificarPrecio(d, p)?.como).filter(Boolean));
  if (vistos.has('con_iva')) return 'con_iva';
  return vistos.size === 1 ? [...vistos][0] as EstadoDescuento : 'revisar';
}
