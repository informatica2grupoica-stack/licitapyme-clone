// app/lib/pauta-pago-core.ts
// PAUTA PARA SUBIR UN PAGO (dueño, 29-dic-2026): junta lo que se sabe del proveedor (proveedor-riesgo-core.ts) y de su cuenta (validar-cuenta-core.ts)
// en un solo color; manda el peor. Negro = no se sube. Amarillo = se puede subir, y se muestra qué no se pudo comprobar.
// Verde = todo comprobado. Llamar al proveedor es opcional y nunca frena (dueño, 30-dic-2026). Sin base de datos.
// Una empresa de menos de 1 año también es negra, pero un administrador la puede autorizar escribiendo el motivo; los demás negros, nadie.
import type { Riesgo } from './proveedor-riesgo-core';
import { cuentaPlana, CUENTA_POR_CONFIRMAR, type ValidacionCuenta } from './validar-cuenta-core';

export type ColorPauta = 'negro' | 'amarillo' | 'verde';
/** Llamaron al proveedor y confirmó ESA cuenta. Sirve para sus próximos pagos mientras no cambie la cuenta ni aparezca algo nuevo. */
export interface Confirmada { por: number; porNombre: string | null; at: string; con: string; cuenta: string; motivos: string[] }
export interface Autorizada { por: number; porNombre: string | null; at: string; motivo: string }
/** Lo que falta antes de subirlo; null = nada. */
export type PasoPauta = 'corregir' | 'autorizar' | 'cuenta' | null;
export interface Pauta {
  color: ColorPauta;
  /** Frases cortas, sin decir de dónde sale cada dato: es lo que ve quien no es administrador. */
  motivos: string[];
  /** Los que dejan el pago en rojo. Lo que ya autorizó un administrador no está. */
  rojos: string[];
  paso: PasoPauta;
  /** Quedó algo sin comprobar y nadie ha llamado. Solo avisa. */
  porComprobar: boolean;
  /** Con `porComprobar`: qué falta, en pocas palabras. */
  falta: string | null;
  /** A quién llamar; null = no hay. */
  telefono: string | null; correo: string | null;
  confirmada: Confirmada | null; autorizada: Autorizada | null;
}
export const FALTA_PASO: Record<Exclude<PasoPauta, null>, string> = {
  corregir: 'el proveedor o su cuenta no pasan las pruebas. Mira el motivo en Pagos por hacer.',
  autorizar: 'es una empresa de menos de 1 año: falta que un administrador lo autorice.',
  cuenta: 'falta la cuenta bancaria del proveedor.',
};
/** Puede ser una falla del momento: no invalida la llamada ya hecha. */
const INCOMPLETO = 'No se pudo revisar completo', SIN_PAGOS = 'Cuenta sin pagos anteriores', PRIMERA = 'Primera compra', SIN_OBUMA = 'No está en Obuma';
/** Los que dicen algo propio. Los demás ya quedan dichos con `falta` (dueño, 30-dic-2026: sin detalles para quien paga). */
export const motivosPropios = (motivos: string[]) => motivos.filter(m => ![INCOMPLETO, SIN_PAGOS, PRIMERA, SIN_OBUMA].includes(m));

/** El final de la alerta de un pago en rojo. `subidoA` = el banco donde ya está, esperando al jefe. */
export function textoRojo(p: Pick<Pauta, 'rojos' | 'paso'>, subidoA: string | null): string {
  const motivos = p.rojos.map(m => m[0].toLowerCase() + m.slice(1)).join('; ');
  if (subidoA) return `quedó en rojo: ${motivos}. Ya está subido a ${subidoA}: que el jefe no lo apruebe hasta revisarlo.`;
  return p.paso === 'autorizar' ? `está en rojo, en revisión: ${motivos}. No se puede subir al banco hasta que un administrador lo autorice.` : `está en rojo: ${motivos}. No se puede subir al banco hasta corregirlo.`;
}

export function evaluarPauta(d: {
  riesgo: Riesgo; validacion: ValidacionCuenta | null; enObuma: boolean; /** Compras en Obuma, pagos en LICITANK y transferencias vistas en los bancos. */ compras: number; extranjero: boolean; cuenta: string | null;
  /** Todas las llamadas anotadas a ese RUT. */
  confirmadas: Confirmada[]; autorizada: Autorizada | null;
}): Pauta {
  const bloqueos = [...d.riesgo.graves.filter(p => !p.nueva).map(p => p.corto), ...(d.validacion?.puntos ?? []).filter(p => p.color === 'rojo').map(p => p.corto)];
  const nueva = d.riesgo.graves.filter(p => p.nueva).map(p => p.corto);
  const dudas = [
    ...d.riesgo.alertas.map(p => p.corto),
    ...(d.extranjero ? ['Proveedor extranjero'] : d.riesgo.sinRevisar.length ? [INCOMPLETO] : []),
    ...(d.enObuma ? [] : [SIN_OBUMA]),
    ...(d.compras > 0 ? [] : [PRIMERA]),
    ...(!d.cuenta ? ['Falta la cuenta bancaria'] : d.validacion?.color === 'verde' ? [] : [SIN_PAGOS, ...(d.validacion?.puntos ?? []).filter(p => p.color === 'amarillo' && p.corto !== CUENTA_POR_CONFIRMAR).map(p => p.corto)]),
  ];
  const motivos = [...new Set([...bloqueos, ...nueva, ...dudas])];
  const color: ColorPauta = bloqueos.length || nueva.length ? 'negro' : dudas.length ? 'amarillo' : 'verde';
  const confirmada = d.cuenta ? d.confirmadas.find(c => c.cuenta === cuentaPlana(d.cuenta!) && motivos.every(m => m === INCOMPLETO || c.motivos.includes(m))) ?? null : null;
  const paso: PasoPauta = bloqueos.length ? 'corregir' : nueva.length && !d.autorizada ? 'autorizar' : !d.cuenta ? 'cuenta' : null;
  const porComprobar = !paso && color !== 'verde' && !confirmada;
  const rojos = [...new Set([...bloqueos, ...(d.autorizada ? [] : nueva)])];
  return { color, motivos, rojos, paso, porComprobar, falta: !porComprobar ? null : motivos.includes(SIN_PAGOS) ? 'Falta confirmar la cuenta' : 'Falta confirmar al proveedor', telefono: d.validacion?.telefono ?? null, correo: d.validacion?.correo ?? null, confirmada, autorizada: nueva.length ? d.autorizada : null };
}
