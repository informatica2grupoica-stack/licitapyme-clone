// app/lib/completar-proveedores-core.ts
// «Completar datos» en Proveedores: arma qué se le puede proponer a cada ficha con lo que LICITANK ya sabe (transferencias hechas, cotizaciones leídas y su última factura). Sin base de datos.
// Reglas del dueño (2026-12-30): solo se llenan vacíos, nunca se reemplaza un dato real (el relleno tipo «xxxxxx» cuenta como vacío), y nada se guarda sin que una persona lo acepte.
import { esRelleno, rutPlanoProveedor, rutProveedorValido } from './compras-proveedores-validar';
import { BANCOS_CHILE, correoValido, TIPOS_CUENTA, type CuentaProveedor } from './compras-solicitud-pago-core';
import { cuentasUsadas, proponerCuenta, type CuentaYaPagada, type LecturaConCuenta, type TransferenciaLeida } from './cuenta-cotizacion-core';
import { esRutGenericoExtranjero } from './rut-generico';

export type CampoContacto = 'correo' | 'telefono' | 'contactoNombre';
export const CAMPOS_CONTACTO: { campo: CampoContacto; rotulo: string }[] = [
  { campo: 'contactoNombre', rotulo: 'Contacto' }, { campo: 'correo', rotulo: 'Correo' }, { campo: 'telefono', rotulo: 'Teléfono' },
];
export interface FichaVacia {
  id: number; rut: string | null; nombre: string; correo: string | null; telefono: string | null; contactoNombre: string | null;
  tieneCuenta: boolean; ultimaCompra: string | null; compras: number;
}
/** Lo que una cotización leída, o la última factura (con `dteId`), dice del proveedor. */
export interface LecturaProveedor {
  rut: string; nombre: string; correo: string; telefono: string; contacto: string; transferencia: TransferenciaLeida | null; documento: string; url: string; fecha: string; dteId?: string;
}
export interface Propio { ruts: string[]; correos: string[]; telefonos: string[] }

export interface OpcionCuenta { cuenta: Omit<CuentaProveedor, 'correo'>; /** Banco nuestro desde el que se transfirió; null = salió de una cotización. */ delBanco: string | null; fecha: string; documento: string; url: string }
export interface OpcionContacto { valor: string; documento: string; url: string; fecha: string; /** Factura de Obuma de donde salió. */ dteId?: string; /** Parece del contador o de facturación: se muestra sin marcar. */ dudoso?: boolean }
export interface Propuesta {
  id: number; nombre: string; rut: string | null; ultimaCompra: string | null; compras: number; correo: string | null; telefono: string | null;
  cuentas: OpcionCuenta[];
  /** Algo que mirar antes de aceptar la cuenta. */
  avisos: string[];
  contacto: Partial<Record<CampoContacto, OpcionContacto[]>>;
  /** Lo que la ficha tiene hoy en ese campo, si es relleno. */
  relleno: Partial<Record<CampoContacto, string>>;
  /** No tiene cuenta y no la encontramos en ninguna parte. */
  porPedir: boolean;
}

/** Vacío de verdad o con relleno. */
export const sinDato = (v: string | null) => !v?.trim() || esRelleno(v);
const DE_CONTABILIDAD = /conta(b|d)|audit|factur|(^|[._-])dte/;
const sinCeros = (n: string) => n.replace(/\D/g, '').replace(/^0+/, '');
const digitos = (t: string) => t.replace(/\D/g, '');
const CORREOS_COMUNES = /@(gmail|hotmail|outlook|yahoo|live|icloud)\./;

/** Todos los correos escritos en el texto, sin los nuestros: «ventas@x.cl (cotización); finanzas@x.cl» → dos. */
export function correosDe(texto: string, propio: Propio): string[] {
  const nuestros = propio.correos.map(c => c.toLowerCase()), dominios = nuestros.filter(c => !CORREOS_COMUNES.test(c)).map(c => c.slice(c.indexOf('@')));
  return [...new Set((texto.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? []))]
    .filter(c => correoValido(c) && !nuestros.includes(c) && !dominios.some(d => c.endsWith(d)));
}
export function telefonoDe(texto: string, propio: Propio): string | null {
  const t = texto.replace(/\s+/g, ' ').trim(), n = digitos(t);
  return n.length >= 8 && t.length <= 40 && !propio.telefonos.some(p => digitos(p).length >= 8 && n.includes(digitos(p).slice(-8))) ? t : null;
}
/** Solo un nombre de persona: sin lo que va entre paréntesis ni el cargo después de una coma, guion largo o punto medio. */
export function personaDe(texto: string): string | null {
  const t = texto.replace(/\([^)]*\)/g, ' ').split(/[,;—·|/]/)[0].replace(/\s+/g, ' ').trim();
  return t.length >= 3 && t.length <= 80 && !/[\d@]/.test(t) && !/^(no |sin |vendedor|ventas|ejecutiv|equipo |n\/a|web|online|cliente)/i.test(t) ? t : null;
}

/** Qué se le puede proponer a cada ficha. `lecturas` viene de la más nueva a la más vieja. Las fichas de nuestras propias empresas y las del RUT genérico de extranjeros no llevan propuesta. */
export function armarPropuestas(fichas: FichaVacia[], pagadas: CuentaYaPagada[], lecturas: LecturaProveedor[], propio: Propio): Propuesta[] {
  const agrupar = <T extends { rut: string }>(filas: T[]) => {
    const m = new Map<string, T[]>();
    for (const f of filas) { const r = rutPlanoProveedor(f.rut); m.set(r, [...(m.get(r) ?? []), f]); }
    return m;
  };
  const porPagada = agrupar(pagadas), porLectura = agrupar(lecturas), nuestros = new Set(propio.ruts.map(rutPlanoProveedor));
  return fichas.flatMap((f): Propuesta[] => {
    const rut = rutPlanoProveedor(f.rut), extranjero = esRutGenericoExtranjero(f.rut);
    if (nuestros.has(rut)) return [];
    const identificado = rutProveedorValido(rut) && !extranjero;
    const suyas = identificado ? porLectura.get(rut) ?? [] : [];
    const p: Propuesta = { id: f.id, nombre: f.nombre, rut: f.rut, ultimaCompra: f.ultimaCompra, compras: f.compras, correo: sinDato(f.correo) ? null : f.correo, telefono: sinDato(f.telefono) ? null : f.telefono, cuentas: [], avisos: [], contacto: {}, relleno: {}, porPedir: false };

    if (!f.tieneCuenta && identificado) {
      const conCuenta: LecturaConCuenta[] = suyas.flatMap(l => l.transferencia ? [{ rut: l.rut, nombre: l.nombre, transferencia: l.transferencia, documento: l.documento, url: l.url, fecha: l.fecha }] : []);
      const cotizada = proponerCuenta(f.rut!, f.nombre, conCuenta), usadas = cuentasUsadas(f.rut!, f.nombre, porPagada.get(rut) ?? []);
      const limpia = ({ banco, tipo, numero, titular, rutTitular }: CuentaProveedor) => ({ banco, tipo, numero, titular, rutTitular });
      if (usadas.length) {
        p.cuentas = usadas.map(u => ({ cuenta: limpia(u.cuenta), delBanco: u.banco, fecha: u.fecha, documento: '', url: '' }));
        if (cotizada && !usadas.some(u => sinCeros(u.cuenta.numero) === sinCeros(cotizada.cuenta.numero))) p.avisos.push(`Su cotización trae otra cuenta, terminada en ${cotizada.cuenta.numero.slice(-4)}.`);
      } else if (cotizada) {
        p.cuentas = [{ cuenta: limpia(cotizada.cuenta), delBanco: null, fecha: cotizada.fecha, documento: cotizada.documento, url: cotizada.url }];
        if (cotizada.otras.length) p.avisos.push(`Otras cotizaciones traen otra cuenta, terminada en ${cotizada.otras.join(' y ')}.`);
        if (rutPlanoProveedor(cotizada.cuenta.rutTitular) !== rut) p.avisos.push(`La cuenta es de otro RUT: ${cotizada.cuenta.rutTitular}.`);
      }
    }
    p.porPedir = !f.tieneCuenta && !p.cuentas.length;

    const juntar = (campo: CampoContacto, actual: string | null, leer: (l: LecturaProveedor) => string[]) => {
      if (!sinDato(actual)) return;
      if (actual?.trim()) p.relleno[campo] = actual;
      const vistos = new Set<string>(), opciones: OpcionContacto[] = [];
      for (const l of suyas) for (const valor of leer(l)) {
        const clave = campo === 'telefono' ? digitos(valor).slice(-8) : valor.toLowerCase();
        if (!vistos.has(clave)) { vistos.add(clave); opciones.push({ valor, documento: l.documento, url: l.url, fecha: l.fecha, ...(l.dteId && { dteId: l.dteId, dudoso: campo === 'correo' && DE_CONTABILIDAD.test(valor) }) }); }
      }
      if (opciones.length) p.contacto[campo] = opciones;
    };
    juntar('contactoNombre', f.contactoNombre, l => [personaDe(l.contacto)].filter(x => x != null));
    juntar('correo', f.correo, l => correosDe(l.correo, propio));
    juntar('telefono', f.telefono, l => [telefonoDe(l.telefono, propio)].filter(x => x != null));
    return p.cuentas.length || p.porPedir || Object.keys(p.contacto).length ? [p] : [];
  });
}

/** Lo que la persona aceptó de una ficha. `banco` y `tipo` solo sirven cuando la propuesta los trae vacíos. */
export interface Aceptado { id: number; numero?: string; banco?: string; tipo?: string; contacto?: Partial<Record<CampoContacto, string>> }

/** Compara lo aceptado con lo que HOY se puede proponer: un dato que no salió de una propuesta no se guarda. */
export function revisarAceptado(a: Aceptado, p: Propuesta | undefined): { error: string } | { error?: undefined; cuenta: Omit<CuentaProveedor, 'correo'> | null; origen: string; contacto: Partial<Record<CampoContacto, string>> } {
  if (!p) return { error: 'Ya no le falta nada, o los datos cambiaron.' };
  let cuenta: Omit<CuentaProveedor, 'correo'> | null = null, origen = '';
  if (a.numero) {
    const o = p.cuentas.find(c => c.cuenta.numero === a.numero);
    if (!o) return { error: 'La cuenta ya no está entre las propuestas.' };
    cuenta = { ...o.cuenta, banco: o.cuenta.banco || (BANCOS_CHILE.includes(a.banco ?? '') ? a.banco! : ''), tipo: o.cuenta.tipo || (TIPOS_CUENTA.includes(a.tipo ?? '') ? a.tipo! : '') };
    if (!cuenta.banco) return { error: 'Falta elegir el banco.' };
    // Sin tipo se acepta solo si ya se le transfirió: se pide al mandar el próximo pago.
    if (!cuenta.tipo && !o.delBanco) return { error: 'Falta elegir el tipo de cuenta.' };
    origen = o.delBanco ? `transferencia hecha el ${o.fecha}` : `cotización ${o.documento}`;
  }
  const contacto: Partial<Record<CampoContacto, string>> = {};
  for (const { campo, rotulo } of CAMPOS_CONTACTO) {
    const v = a.contacto?.[campo];
    if (!v) continue;
    if (!p.contacto[campo]?.some(o => o.valor === v)) return { error: `${rotulo}: ya no está entre lo propuesto.` };
    contacto[campo] = v;
  }
  return cuenta || Object.keys(contacto).length ? { cuenta, origen, contacto } : { error: 'No hay nada que guardar.' };
}
