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
/** `al` = fecha de los datos de la fuente (AAAA-MM-DD). Sin fuente = lo dedujo LICITANK del RUT. `corto` = lo mismo sin decir de dónde sale.
 *  `nueva` = empresa de menos de 1 año: es grave, pero un administrador la puede autorizar (pauta-pago-core.ts). */
export interface Punto { texto: string; corto: string; nueva?: true; fuente?: keyof typeof FUENTES; al?: string | null }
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

/** El resultado sin decir de dónde sale ni qué se revisó: es lo que ve quien no es administrador (dueño, 29 y 30-dic-2026). Los problemas sí se dicen. */
export const resumirRiesgo = (r: Riesgo): Riesgo => {
  const corto = (l: Punto[]): Punto[] => [...new Set(l.map(p => p.corto))].map(texto => ({ texto, corto: texto }));
  return { color: r.color, razonSocial: null, graves: corto(r.graves), alertas: corto(r.alertas), sinRevisar: corto(r.sinRevisar), bien: [] };
};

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
  if (!rut || !rutProveedorValido(rut)) return { ...r, sinRevisar: [{ texto: 'Sin un RUT válido no se puede revisar en el SII ni en el Boletín Concursal.', corto: 'El RUT no es válido' }] };
  if (esRutGenericoExtranjero(rut)) return { ...r, razonSocial: null, sinRevisar: [{ texto: 'Proveedor extranjero: no está en los registros chilenos.', corto: 'Proveedor extranjero' }] };
  const persona = Number(rutPlanoProveedor(rut).slice(0, -1)) < PRIMER_RUT_EMPRESA;
  const vigente = (f: 'sii' | 'concursal') => d.alDia[f] != null && dias(d.alDia[f]!, hoy) <= VENCE_DIAS[f];
  const concursal = (texto: string, corto: string): Punto => ({ texto, corto, fuente: 'concursal', al: d.alDia.concursal });
  const sii = (texto: string, corto: string): Punto => ({ texto, corto, fuente: 'sii', al: d.alDia.sii });
  const factura = (texto: string, corto: string, al: string | null = hoy): Punto => ({ texto, corto, fuente: 'factura', al });

  for (const c of d.causas) {
    const donde = `causa ${c.rol}, ${c.tribunal}, última publicación ${fecha(c.ultima)}`;
    if (c.clase === 'LIQUIDACION') r.graves.push(concursal(`En liquidación (quiebra): ${donde}.`, 'Proveedor en quiebra'));
    else if (c.clase === 'REORGANIZACION') r.alertas.push(concursal(`En reorganización con sus acreedores: ${donde}.`, 'En reorganización con sus acreedores'));
    else if (c.clase === 'OTRO') r.alertas.push(concursal(`${c.procedimiento}: ${donde}.`, 'Tiene un procedimiento de insolvencia'));
    else if (dias(c.ultima, hoy) <= DEMANDA_VIGENTE_DIAS) r.alertas.push(concursal(`Un acreedor pidió su quiebra; no está declarada: ${donde}.`, 'Un acreedor pidió su quiebra'));
  }
  if (!vigente('concursal')) r.sinRevisar.push(concursal(d.alDia.concursal ? 'Quiebras: los datos están atrasados.' : 'Quiebras: el Boletín Concursal no está cargado.', 'Quiebras sin revisar'));
  else if (persona && !d.causas.length) r.sinRevisar.push(concursal('Es persona natural: revisa a mano sus quiebras.', 'Es persona natural: quiebras sin revisar'));
  else if (!r.graves.length && !r.alertas.length) r.bien.push(concursal('Sin quiebra vigente', 'Sin quiebra'));

  if (d.puedeFacturar) r.bien.push(factura('Puede emitir factura electrónica', 'Puede emitir factura'));
  else if (d.puedeFacturar === null) r.sinRevisar.push(factura('Factura electrónica: el SII no respondió. Inténtalo de nuevo en unos minutos.', 'Factura sin revisar', null));
  else if (persona) r.alertas.push(factura('No está autorizada a emitir factura electrónica. Es persona natural: puede que solo dé boletas de honorarios.', 'Es persona natural y no puede emitir factura'));
  else r.graves.push(factura('No está autorizada a emitir factura electrónica: no podría darte la factura.', 'No puede emitir factura'));

  if (!persona) {
    if (d.sii?.terminoGiro) r.graves.push(sii(`Con término de giro desde el ${fecha(d.sii.terminoGiro)}: no debería facturar con este RUT. Puede haberse fusionado con otra empresa.`, 'Empresa cerrada'));
    if (!vigente('sii')) r.sinRevisar.push(sii(d.alDia.sii ? 'Giro: los datos están atrasados.' : 'Giro: la nómina del SII no está cargada.', 'Giro sin revisar'));
    else if (!d.sii) r.alertas.push(sii('El RUT no está en la nómina de empresas. Puede ser muy nueva o no existir.', 'El RUT no figura como empresa'));
    else if (!d.sii.terminoGiro) {
      if (!d.sii.inicio) r.alertas.push(sii('No registra inicio de actividades.', 'Sin inicio de actividades'));
      else if (dias(d.sii.inicio, hoy) < EMPRESA_NUEVA_DIAS) r.graves.push({ ...sii(`Empresa de menos de 1 año: inició actividades el ${fecha(d.sii.inicio)}.`, 'Empresa de menos de 1 año'), nueva: true });
      else r.bien.push(sii(`Existe y tiene giro desde ${d.sii.inicio.slice(0, 4)}`, 'Más de 1 año funcionando'));
    }
  }
  r.color = r.graves.length ? 'rojo' : r.alertas.length ? 'amarillo' : r.sinRevisar.length ? 'gris' : 'verde';
  return r;
}
