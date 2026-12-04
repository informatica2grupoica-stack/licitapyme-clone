// PROVEEDORES POR CREAR EN OBUMA — reglas PURAS: qué se acepta de lo que la IA leyó en la cotización, qué proveedor de Obuma se parece
// y qué falta para poder crearlo.

export interface CamposProveedor {
  rut: string; razonSocial: string; giro: string; direccion: string; comuna: string;
  contacto: string; telefono: string; email: string; banco: string; tipoCuenta: string; nroCuenta: string;
}
export const CAMPOS_VACIOS: CamposProveedor = { rut: '', razonSocial: '', giro: '', direccion: '', comuna: '', contacto: '', telefono: '', email: '', banco: '', tipoCuenta: '', nroCuenta: '' };

/** Lo nuestro (de la base): la cotización va dirigida a nosotros y esos datos no son del proveedor. */
export interface Propios { ruts: string[]; nombres: string[]; correos: string[] }

const alfa = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const digitos = (s: string) => s.replace(/\D/g, '');
const rutPlano = (s: string) => s.replace(/[^0-9kK]/g, '').toUpperCase();
const CORREO_LIBRE = /^(gmail|hotmail|outlook|yahoo|live|icloud)\./;

export function rutConDigitoValido(rut: string): boolean {
  const l = rutPlano(rut);
  if (l.length < 8) return false;
  let suma = 0, m = 2;
  for (let i = l.length - 2; i >= 0; i--) { suma += Number(l[i]) * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (suma % 11);
  return l.slice(-1) === (r === 11 ? '0' : r === 10 ? 'K' : String(r));
}

/** Solo pasa lo que está ESCRITO en el documento y no es nuestro. Lo demás queda vacío para que lo complete la persona. */
export function verificarCampos(leido: Record<string, unknown>, texto: string, propios: Propios): CamposProveedor {
  const t = alfa(texto), td = digitos(texto), plano = texto.toLowerCase();
  const nuestros = propios.nombres.map(alfa).filter(n => n.length >= 5);
  const v = (k: keyof CamposProveedor) => (typeof leido[k] === 'string' ? (leido[k] as string).replace(/\s+/g, ' ').trim().slice(0, 150) : '');
  const escrito = (s: string) => (alfa(s).length >= 3 && t.includes(alfa(s)) ? s : '');
  const noNuestro = (s: string) => (nuestros.some(n => alfa(s).includes(n)) ? '' : s);

  const rut = v('rut');
  const rutOk = rutConDigitoValido(rut) && alfa(texto).includes(rutPlano(rut).toLowerCase()) && !propios.ruts.map(rutPlano).includes(rutPlano(rut));
  const email = v('email').toLowerCase();
  const dominio = email.split('@')[1] ?? '';
  const dominiosNuestros = propios.correos.map(c => c.toLowerCase().split('@')[1] ?? '').filter(d => d && !CORREO_LIBRE.test(d));
  const emailOk = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(email) && plano.includes(email) && !dominiosNuestros.includes(dominio) && !propios.correos.map(c => c.toLowerCase()).includes(email);
  const numero = (s: string, min: number) => (digitos(s).length >= min && td.includes(digitos(s)) ? s : '');
  return {
    rut: rutOk ? rut : '', razonSocial: noNuestro(escrito(v('razonSocial'))), giro: escrito(v('giro')), direccion: escrito(v('direccion')),
    comuna: escrito(v('comuna')), contacto: noNuestro(escrito(v('contacto'))), telefono: numero(v('telefono'), 8), email: emailOk ? email : '',
    banco: escrito(v('banco')), tipoCuenta: escrito(v('tipoCuenta')), nroCuenta: numero(v('nroCuenta'), 5),
  };
}

// Palabras que comparten cientos de proveedores: no sirven para decir que dos son el mismo.
const GENERICAS = new Set('limitada ltda spa eirl compania comercial comercializadora distribuidora distribuciones importadora importaciones exportadora sociedad empresa empresas servicios productos insumos equipos equipamientos equipamiento medicos medicas medico articulos chile chilena grupo inversiones ingenieria tecnologia tecnologias soluciones ortopedicos industrial industriales ventas hermanos store shop tienda market online express center centro group'.split(' '));
const distintivas = (n: string) => [...new Set(n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !GENERICAS.has(w)))];

/** Proveedores de Obuma cuyo nombre se parece (comparten la mayoría de las palabras que los distinguen). Máximo 5. */
export function proveedoresParecidos<P extends { rut: string; razonSocial: string }>(nombre: string, catalogo: P[]): P[] {
  const a = distintivas(nombre);
  if (!a.length) return [];
  return catalogo.map(p => {
    const b = distintivas(p.razonSocial), comunes = a.filter(w => b.includes(w));
    const nota = b.length && comunes.some(w => w.length >= 4) ? comunes.length / Math.min(a.length, b.length) : 0;
    return { p, nota: nota >= 0.6 ? nota + comunes.length / 100 : 0 };
  }).filter(x => x.nota > 0).sort((x, y) => y.nota - x.nota).slice(0, 5).map(x => x.p);
}

/** Lo que falta para crearlo. Obuma exige contacto, teléfono y e-mail; una cuenta bancaria solo va si la persona la confirmó. */
export function frenosProveedor(c: CamposProveedor, d: { hayParecidos: boolean; ningunoEsElMismo: boolean; cuentaConfirmada: boolean }): string[] {
  const f: string[] = [];
  if (!rutConDigitoValido(c.rut)) f.push(c.rut.trim() ? 'El RUT no es válido' : 'Falta el RUT');
  if (!c.razonSocial.trim()) f.push('Falta la razón social');
  if (!c.contacto.trim()) f.push('Falta el contacto');
  if (!c.telefono.trim()) f.push('Falta el teléfono');
  if (!/^\S+@\S+\.\S+$/.test(c.email.trim())) f.push('Falta el correo');
  if (c.nroCuenta.trim() && !d.cuentaConfirmada) f.push('Confirma o borra la cuenta bancaria');
  if (d.hayParecidos && !d.ningunoEsElMismo) f.push('Revisa los proveedores parecidos');
  return f;
}
