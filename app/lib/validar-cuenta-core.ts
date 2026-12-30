// app/lib/validar-cuenta-core.ts
// ¿La cuenta a la que se va a transferir es de ESE proveedor? Cruza la OC, la ficha, su factura, sus cotizaciones y lo ya pagado en Security. Sin base de datos.
// Verde = ya le pagamos a esa cuenta con ese RUT. Amarillo = nada la contradice, pero falta confirmarla. Rojo = el RUT o la cuenta no calzan: no se sube el pago.
// Una cotización que calza NO deja en verde: también se puede falsificar.
import { rutPlanoProveedor } from './compras-proveedores-validar';

export interface PuntoCuenta { color: 'verde' | 'amarillo' | 'rojo'; texto: string; /** Lo mismo sin decir de dónde sale. */ corto: string; url?: string }
export interface ValidacionCuenta { color: PuntoCuenta['color']; puntos: PuntoCuenta[]; /** A quién llamar para confirmarla; null = no hace falta o no hay. */ contacto: string | null; telefono: string | null; correo: string | null; pagada: boolean }
export interface FacturaDeProveedor { rut: string; razonSocial: string; folio: string; fecha: string | null; telefono: string | null; correo: string | null }
export interface CuentaEnCotizacion { numero: string; rutTitular: string | null; documento: string; url: string; fecha: string }
/** Una transferencia ya pagada a esa cuenta con el RUT del proveedor, vista en Security. */
export interface CuentaPagada { cuenta: string; numero: string; fecha: string }

export const cuentaPlana = (t: string) => t.replace(/[\s.-]/g, '').replace(/^0+/, '').toUpperCase();
const dia = (f: string | null) => f ? f.slice(0, 10).split('-').reverse().join('-') : '';

const SOBRAN = new Set(['spa', 'sa', 'ltda', 'limitada', 'eirl', 'sociedad', 'anonima', 'por', 'acciones', 'cia', 'compania', 'empresa', 'de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'chile', 'sac']);
const palabras = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\bs\.\s?a\.?/g, ' ').replace(/[^a-z0-9ñ]+/g, ' ').split(' ').filter(p => p.length > 1 && !SOBRAN.has(p));
/** Al menos la mitad de las palabras del nombre más corto están en el otro («COM» vale por «COMERCIAL»). Sin palabras que comparar = no se opina. */
export function nombresParecidos(a: string, b: string): boolean {
  const [x, y] = [palabras(a), palabras(b)].sort((m, n) => m.length - n.length);
  if (!x.length) return true;
  return x.filter(p => y.some(q => p === q || (Math.min(p.length, q.length) >= 3 && (p.startsWith(q) || q.startsWith(p))))).length * 2 >= x.length;
}

export function validarCuentaDePago(d: {
  rut: string | null; nombre: string | null; cuenta: { numero: string; rutTitular: string | null }; nombreSii: string | null;
  /** undefined = no se pudo leer; null o [] = no hay. */
  factura: FacturaDeProveedor | null | undefined; cotizaciones: CuentaEnCotizacion[] | undefined; /** Números de cuenta que tiene Obuma para ese RUT. */ obuma: string[]; pagada: CuentaPagada | null;
}): ValidacionCuenta {
  const puntos: PuntoCuenta[] = [], pon = (color: PuntoCuenta['color'], texto: string, url?: string, corto = 'Cuenta por confirmar') => puntos.push({ color, texto, corto, ...(url ? { url } : {}) });
  const rut = rutPlanoProveedor(d.rut ?? ''), numero = cuentaPlana(d.cuenta.numero);
  const pagada = d.pagada && cuentaPlana(d.pagada.cuenta) === numero ? d.pagada : null;

  if (!d.cuenta.rutTitular) { if (!pagada) pon('amarillo', 'La ficha no dice de qué RUT es la cuenta.'); }
  else if (rutPlanoProveedor(d.cuenta.rutTitular) !== rut) pon('rojo', `La cuenta está a nombre del RUT ${d.cuenta.rutTitular} y la OC es del ${d.rut ?? 'proveedor'}.`, undefined, 'La cuenta es de otro RUT');
  else pon('verde', 'La cuenta está anotada con el mismo RUT de la OC.');

  if (pagada) pon('verde', `Ya le pagamos a esta cuenta con ese RUT, por Security, el ${dia(pagada.fecha)} (N° ${pagada.numero}).`);
  else pon('amarillo', 'No hemos visto un pago anterior a esta cuenta en Security.');

  if (!d.obuma.length) pon('amarillo', 'Obuma no tiene una cuenta de este proveedor.');
  else if (d.obuma.some(n => cuentaPlana(n) === numero)) pon('verde', 'Es la misma cuenta que tiene Obuma.');
  else pon('amarillo', `Obuma tiene otra cuenta, terminada en ${d.obuma[0].slice(-4)}.`);

  if (!d.cotizaciones) pon('amarillo', 'No se pudieron revisar sus cotizaciones. Actualiza la página.');
  else if (!d.cotizaciones.length) pon('amarillo', 'Ninguna cotización leída de este proveedor trae su cuenta.');
  else {
    const igual = d.cotizaciones.find(c => cuentaPlana(c.numero) === numero), otra = d.cotizaciones.find(c => cuentaPlana(c.numero) !== numero);
    if (igual?.rutTitular && rutPlanoProveedor(igual.rutTitular) !== rut) pon('rojo', `Su cotización del ${dia(igual.fecha)} dice que esta cuenta es del RUT ${igual.rutTitular}.`, igual.url, 'La cuenta es de otro RUT');
    else if (igual) pon('verde', `Es la misma cuenta de su cotización del ${dia(igual.fecha)}.`, igual.url);
    if (otra) pon(igual || pagada ? 'amarillo' : 'rojo', `Su cotización del ${dia(otra.fecha)} trae otra cuenta, terminada en ${otra.numero.slice(-4)}.`, otra.url, 'El proveedor informó otra cuenta');
  }

  if (d.factura === undefined) pon('amarillo', 'No se pudo leer su última factura.');
  const nombres = [['el SII', d.nombreSii], [`su factura N° ${d.factura?.folio}`, d.factura?.razonSocial]].filter((x): x is [string, string] => !!x[1]);
  const distintos = d.nombre ? nombres.filter(([, n]) => !nombresParecidos(d.nombre!, n)) : [];
  for (const [donde, n] of distintos) pon('amarillo', `En ${donde} el RUT figura como «${n}», distinto al nombre de la OC.`);
  if (d.nombre && nombres.length && !distintos.length) pon('verde', `El nombre calza con ${nombres.map(x => x[0]).join(' y con ')}.`);

  const color = puntos.some(p => p.color === 'rojo') ? 'rojo' : pagada ? 'verde' : 'amarillo';
  const f = d.factura, medios = f ? [f.telefono && `teléfono ${f.telefono}`, f.correo && `correo ${f.correo}`].filter(Boolean).join(' o ') : '';
  return {
    color, puntos, pagada: !!pagada, telefono: f?.telefono ?? null, correo: f?.correo ?? null,
    contacto: color === 'verde' ? null : medios ? `Para confirmarla usa el ${medios}, que salen de su factura N° ${f!.folio} del ${dia(f!.fecha)}.`
      : 'No tenemos una factura suya con teléfono o correo. Busca su teléfono en su sitio web, no en el mensaje donde llegó la cuenta.',
  };
}
