// app/lib/moneda-texto.ts
// La moneda que escribe el Lector no siempre es un código: en 4022-19-LE26 (cinturón EQ-27, link de Upteck) vino
// «CLP (inferido del símbolo $ y formato de miles chileno; la página no declara moneda)». El verificador compara la moneda
// con 'CLP' tal cual, así que esa frase bloqueaba el costo («el precio está en CLP (…), no en CLP») y «Corregir precio o IVA»
// no lo arreglaba porque no toca la moneda. Aquí se saca el código de la frase; si no hay uno reconocible se deja el texto
// (nunca se supone una moneda: el verificador avisa). Puro, con tests.
const CODIGOS = 'CLP|USD|EUR|CNY|GBP|BRL|ARS|MXN|PEN|JPY|CAD|UF';
const RE_CODIGO = new RegExp(`\\b(${CODIGOS})\\b`);

const SIMBOLO: Record<string, string> = { USD: 'US$', EUR: '€' };
/** «US$ 36,5», «€ 120», «UF 3,2»: un monto que NO está en pesos se muestra siempre con su moneda. */
export const enMoneda = (moneda: string, n: number) => `${SIMBOLO[moneda] ?? moneda} ${n.toLocaleString('es-CL', { maximumFractionDigits: 4 })}`;
const NOMBRE: Record<string, string> = { USD: 'dólares', EUR: 'euros' };
export const nombreMoneda = (moneda: string) => NOMBRE[moneda] ?? moneda;

export function monedaDeTexto(texto: string | null | undefined): string {
  const t = String(texto ?? '').toUpperCase().trim();
  if (!t) return 'CLP';
  const codigo = t.match(RE_CODIGO);                     // el primero que aparece: «USD (equivalente a CLP…)» es USD
  if (codigo) return codigo[1];
  if (/US\$|U\$S|D[OÓ]LAR/.test(t)) return 'USD';
  if (/EURO|€/.test(t)) return 'EUR';
  if (/\bPESOS?\b|CHILEN/.test(t) || t.replace(/\s/g, '') === '$') return 'CLP';
  if (/^NO[ _](DECLARAD|INDICAD|ESPECIFICAD|INFORMAD)[OA]/.test(t)) return 'CLP';   // «no declarada» es lo mismo que el campo vacío (2422-194-LE26)
  if (/^\$.*\bNO[ _](DECLARAD|INDICAD|ESPECIFICAD|INFORMAD)[OA]/.test(t)) return 'CLP';   // «$ (código de moneda no declarado)» es el mismo «$» solo (564953-95-LP26)
  return t;                                             // desconocida: se deja tal cual para que el verificador avise
}
