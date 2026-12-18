// app/lib/costeo-numeros.ts
// Lo que se TECLEA o se PEGA en una casilla numérica del costeo (cantidad y montos). Chile: punto de miles, coma decimal.
// Antes la cantidad era un <input type="number"> y «1.000» se guardaba como 1; un monto pegado con punto decimal
// («12990.50») se multiplicaba por 100. Puro, para poder probarlo.

/** null = vacío o ilegible. No acepta negativos: ni cantidades ni montos del costeo lo son. */
export function leerNumeroCL(texto: string): number | null {
  const t = String(texto ?? '').replace(/[\s$]/g, '');
  if (!/\d/.test(t) || !/^[\d.,]+$/.test(t)) return null;
  let limpio: string;
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d*)?$/.test(t)) limpio = t.replace(/\./g, '').replace(',', '.');      // 1.234.567,5
  else if (/^\d{1,3}((,\d{3}){2,}(\.\d*)?|(,\d{3})+\.\d*)$/.test(t)) limpio = t.replace(/,/g, '');    // 1,234,567.5 (copiado de un sitio en inglés)
  else if (/^\d*[.,]?\d*$/.test(t)) limpio = t.replace(',', '.');                                      // 2,5 · 2.5 · 1500
  else limpio = t.replace(/\./g, '').replace(',', '.');                                                // a medio editar
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
}

/** Texto en pesos mientras se digita: «$ 1.234.567,5». El punto que se teclea es de miles; la coma, decimal. */
export function formatearPesosDigitado(txt: string): { texto: string; valor: number | null } {
  const limpio = txt.replace(/[^\d,]/g, '');
  if (limpio === '') return { texto: '', valor: null };
  const [ent, ...resto] = limpio.split(',');
  const dec = resto.join('');
  const entFmt = ent.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const texto = `$ ${entFmt || '0'}${resto.length ? ',' + dec : ''}`;
  const valor = Number(`${ent || '0'}${dec ? '.' + dec : ''}`);
  return { texto, valor: Number.isFinite(valor) ? valor : null };
}

/** Dónde dejar el cursor tras reformatear: detrás de la misma cantidad de dígitos/coma que tenía delante. Sin esto, al
 *  insertar un dígito en medio de un monto el cursor saltaba al final y los siguientes caían en otro lugar. */
export function posicionCursor(crudo: string, cursor: number, formateado: string): number {
  const delante = crudo.slice(0, cursor).replace(/[^\d,]/g, '').length;
  let vistos = 0, i = 0;
  while (i < formateado.length && (vistos < delante || !/[\d,]/.test(formateado[i]))) {
    if (/[\d,]/.test(formateado[i])) vistos++;
    i++;
  }
  return i;
}
