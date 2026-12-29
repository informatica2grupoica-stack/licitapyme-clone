// app/lib/proveedor-riesgo-core.ts
// REVISAR AL PROVEEDOR ANTES DE PAGARLE (docs/plan-revision-proveedores.md): qué significa lo que dicen el SII y el Boletín Concursal de un RUT.
// Reglas fijas, sin IA y sin base de datos. Verde = «no apareció en estas fuentes», no «es seguro»; lo que no se pudo revisar sale gris, nunca verde.
import { rutPlanoProveedor, rutProveedorValido } from './compras-proveedores-validar';
import { esRutGenericoExtranjero } from './rut-generico';

export type ClaseConcursal = 'LIQUIDACION' | 'REORGANIZACION' | 'DEMANDA' | 'OTRO';
export interface CausaConcursal { rol: string; tribunal: string; clase: ClaseConcursal; procedimiento: string; primera: string; ultima: string }
export interface DatosRiesgo {
  sii: { razonSocial: string; inicio: string | null; terminoGiro: string | null } | null;
  causas: CausaConcursal[];
  /** ¿Puede emitir factura electrónica hoy? null = no se pudo consultar al SII. */
  puedeFacturar: boolean | null;
  /** Fecha de los datos de cada fuente (AAAA-MM-DD); null = no está cargada. */
  alDia: { sii: string | null; concursal: string | null };
}
/** De dónde sale cada dato y dónde comprobarlo uno mismo. */
export const FUENTES = {
  concursal: { nombre: 'Boletín Concursal (Superintendencia de Insolvencia)', url: 'https://www.boletinconcursal.cl/boletin/procedimientos' },
  sii: { nombre: 'SII, nómina de empresas', url: 'https://www2.sii.cl/stc/noauthz' },
  factura: { nombre: 'SII, factura electrónica', url: 'https://palena.sii.cl/cvc/dte/ee_empresas_dte.html' },
} as const;
/** `al` = fecha de los datos de la fuente (AAAA-MM-DD). Sin fuente = lo dedujo LICITANK del RUT. */
export interface Punto { texto: string; fuente?: keyof typeof FUENTES; al?: string | null }
export type ColorRiesgo = 'rojo' | 'amarillo' | 'verde' | 'gris';
export interface Riesgo {
  color: ColorRiesgo;
  graves: Punto[];
  alertas: Punto[];
  /** Qué no se pudo revisar y por qué. */
  sinRevisar: Punto[];
  /** Lo que se revisó y salió bien. */
  bien: Punto[];
  razonSocial: string | null;
}

/** Quién revisó al proveedor antes de subir el pago al banco, y qué color tenía ese día. */
export interface RevisionHecha { por: number; porNombre: string | null; at: string; color: ColorRiesgo }
const GRAVEDAD: Record<ColorRiesgo, number> = { verde: 0, gris: 0, amarillo: 1, rojo: 2 };
/** La revisión sirve mientras el proveedor no empeore: si después entra en quiebra, hay que revisarlo de nuevo. */
export const revisionVigente = (hecha: RevisionHecha | null, hoy: Riesgo): boolean => !!hecha && GRAVEDAD[hoy.color] <= GRAVEDAD[hecha.color];

/** Regla del dueño (29-dic-2026): a un proveedor que está en Obuma y al que ya le pagamos se le paga directo y revisarlo es opcional; a uno nuevo
 *  hay que revisarlo antes. Con algo grave (quiebra, término de giro) se revisa siempre. */
export const revisionObligatoria = (d: { enObuma: boolean; pagosHechos: number; color: ColorRiesgo }): boolean => d.color === 'rojo' || !d.enObuma || d.pagosHechos <= 0;

/** Desde este número el RUT es de una empresa; antes, de una persona. */
export const PRIMER_RUT_EMPRESA = 50_000_000;
const EMPRESA_NUEVA_DIAS = 365, DEMANDA_VIGENTE_DIAS = 365;
/** Pasado este plazo sin actualizarse, la fuente no sirve para decir «está bien». El SII publica cada algunos meses. */
const VENCE_DIAS = { sii: 200, concursal: 7 };

const dias = (desde: string, hasta: string) => Math.round((Date.parse(hasta) - Date.parse(desde)) / 86_400_000);
const fecha = (f: string) => f.split('-').reverse().join('-');

/** Una «Liquidación forzosa» a secas es solo la demanda de un acreedor; recién con resolución el Boletín agrega «Empresa/Persona Deudora». */
export function claseConcursal(procedimiento: string, publicacion: string): ClaseConcursal {
  if (/^Liquidaci[oó]n/i.test(procedimiento)) return /Deudora/i.test(procedimiento) || /^Resoluci[oó]n de Liquidaci[oó]n$/i.test(publicacion.trim()) ? 'LIQUIDACION' : 'DEMANDA';
  return /^(Reorganizaci|Renegociaci)/i.test(procedimiento) ? 'REORGANIZACION' : 'OTRO';
}

export function evaluarRiesgo(rut: string | null, d: DatosRiesgo, hoy: string): Riesgo {
  const r: Riesgo = { color: 'gris', graves: [], alertas: [], sinRevisar: [], bien: [], razonSocial: d.sii?.razonSocial ?? null };
  if (!rut || !rutProveedorValido(rut)) return { ...r, sinRevisar: [{ texto: 'Sin un RUT válido no se puede revisar en el SII ni en el Boletín Concursal.' }] };
  if (esRutGenericoExtranjero(rut)) return { ...r, razonSocial: null, sinRevisar: [{ texto: 'Proveedor extranjero: no está en los registros chilenos.' }] };
  const persona = Number(rutPlanoProveedor(rut).slice(0, -1)) < PRIMER_RUT_EMPRESA;
  const vigente = (f: 'sii' | 'concursal') => d.alDia[f] != null && dias(d.alDia[f]!, hoy) <= VENCE_DIAS[f];
  const concursal = (texto: string): Punto => ({ texto, fuente: 'concursal', al: d.alDia.concursal });
  const sii = (texto: string): Punto => ({ texto, fuente: 'sii', al: d.alDia.sii });
  const factura = (texto: string, al: string | null = hoy): Punto => ({ texto, fuente: 'factura', al });

  for (const c of d.causas) {
    const donde = `causa ${c.rol}, ${c.tribunal}, última publicación ${fecha(c.ultima)}`;
    if (c.clase === 'LIQUIDACION') r.graves.push(concursal(`En liquidación (quiebra): ${donde}.`));
    else if (c.clase === 'REORGANIZACION') r.alertas.push(concursal(`En reorganización con sus acreedores: ${donde}.`));
    else if (c.clase === 'OTRO') r.alertas.push(concursal(`${c.procedimiento}: ${donde}.`));
    else if (dias(c.ultima, hoy) <= DEMANDA_VIGENTE_DIAS) r.alertas.push(concursal(`Un acreedor pidió su quiebra; no está declarada: ${donde}.`));
  }
  if (!vigente('concursal')) r.sinRevisar.push(concursal(d.alDia.concursal ? 'Quiebras: los datos están atrasados.' : 'Quiebras: el Boletín Concursal no está cargado.'));
  else if (persona && !d.causas.length) r.sinRevisar.push(concursal('Es persona natural: revisa a mano sus quiebras.'));
  else if (!r.graves.length && !r.alertas.length) r.bien.push(concursal('Sin quiebra vigente'));

  if (d.puedeFacturar) r.bien.push(factura('Puede emitir factura electrónica'));
  else if (d.puedeFacturar === null) r.sinRevisar.push(factura('Factura electrónica: el SII no respondió. Inténtalo de nuevo en unos minutos.', null));
  else if (persona) r.alertas.push(factura('No está autorizada a emitir factura electrónica. Es persona natural: puede que solo dé boletas de honorarios.'));
  else r.graves.push(factura('No está autorizada a emitir factura electrónica: no podría darte la factura.'));

  if (!persona) {
    if (d.sii?.terminoGiro) r.graves.push(sii(`Con término de giro desde el ${fecha(d.sii.terminoGiro)}: no debería facturar con este RUT. Puede haberse fusionado con otra empresa.`));
    if (!vigente('sii')) r.sinRevisar.push(sii(d.alDia.sii ? 'Giro: los datos están atrasados.' : 'Giro: la nómina del SII no está cargada.'));
    else if (!d.sii) r.alertas.push(sii('El RUT no está en la nómina de empresas. Puede ser muy nueva o no existir.'));
    else if (!d.sii.terminoGiro) {
      if (!d.sii.inicio) r.alertas.push(sii('No registra inicio de actividades.'));
      else if (dias(d.sii.inicio, hoy) < EMPRESA_NUEVA_DIAS) r.alertas.push(sii(`Empresa nueva: inició actividades el ${fecha(d.sii.inicio)}.`));
      else r.bien.push(sii(`Existe y tiene giro desde ${d.sii.inicio.slice(0, 4)}`));
    }
  }
  r.color = r.graves.length ? 'rojo' : r.alertas.length ? 'amarillo' : r.sinRevisar.length ? 'gris' : 'verde';
  return r;
}
