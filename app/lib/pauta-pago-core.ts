// app/lib/pauta-pago-core.ts
// PAUTA PARA SUBIR UN PAGO (dueño, 29-dic-2026): junta lo que se sabe del proveedor (proveedor-riesgo-core.ts) y de su cuenta (validar-cuenta-core.ts)
// en un solo color; manda el peor. Negro = no se sube. Amarillo = hay que llamar al proveedor y confirmar. Verde = se sube directo. Sin base de datos.
// Una empresa de menos de 1 año también es negra, pero un administrador la puede autorizar escribiendo el motivo; los demás negros, nadie.
import type { Riesgo } from './proveedor-riesgo-core';
import { cuentaPlana, type ValidacionCuenta } from './validar-cuenta-core';

export type ColorPauta = 'negro' | 'amarillo' | 'verde';
/** Llamaron al proveedor y confirmó ESA cuenta. Sirve para sus próximos pagos mientras no cambie la cuenta ni aparezca algo nuevo. */
export interface Confirmada { por: number; porNombre: string | null; at: string; con: string; cuenta: string; motivos: string[] }
export interface Autorizada { por: number; porNombre: string | null; at: string; motivo: string }
/** Lo que falta antes de subirlo; null = nada. */
export type PasoPauta = 'corregir' | 'autorizar' | 'cuenta' | 'confirmar' | null;
export interface Pauta {
  color: ColorPauta;
  /** Frases cortas, sin decir de dónde sale cada dato: es lo que ve quien no es administrador. */
  motivos: string[];
  paso: PasoPauta;
  /** A quién llamar; null = no hay. */
  telefono: string | null; correo: string | null;
  confirmada: Confirmada | null; autorizada: Autorizada | null;
}
export const FALTA_PASO: Record<Exclude<PasoPauta, null>, string> = {
  corregir: 'el proveedor o su cuenta no pasan las pruebas. Mira el motivo en Pagos por hacer.',
  autorizar: 'es una empresa de menos de 1 año: falta que un administrador lo autorice.',
  cuenta: 'falta la cuenta bancaria del proveedor.',
  confirmar: 'falta llamar al proveedor y confirmar la cuenta.',
};
/** Puede ser una falla del momento: no obliga a llamar otra vez. */
const INCOMPLETO = 'No se pudo revisar completo';

export function evaluarPauta(d: {
  riesgo: Riesgo; validacion: ValidacionCuenta | null; enObuma: boolean; compras: number; extranjero: boolean; cuenta: string | null;
  /** Todas las llamadas anotadas a ese RUT. */
  confirmadas: Confirmada[]; autorizada: Autorizada | null;
}): Pauta {
  const bloqueos = [...d.riesgo.graves.filter(p => !p.nueva).map(p => p.corto), ...(d.validacion?.puntos ?? []).filter(p => p.color === 'rojo').map(p => p.corto)];
  const nueva = d.riesgo.graves.filter(p => p.nueva).map(p => p.corto);
  const dudas = [
    ...d.riesgo.alertas.map(p => p.corto),
    ...(d.extranjero ? ['Proveedor extranjero'] : d.riesgo.sinRevisar.length ? [INCOMPLETO] : []),
    ...(d.enObuma ? [] : ['No está en Obuma']),
    ...(d.compras > 0 ? [] : ['Primera compra']),
    ...(!d.cuenta ? ['Falta la cuenta bancaria'] : d.validacion?.color === 'verde' ? [] : ['Cuenta sin pagos anteriores']),
  ];
  const motivos = [...new Set([...bloqueos, ...nueva, ...dudas])];
  const color: ColorPauta = bloqueos.length || nueva.length ? 'negro' : dudas.length ? 'amarillo' : 'verde';
  const confirmada = d.cuenta ? d.confirmadas.find(c => c.cuenta === cuentaPlana(d.cuenta!) && motivos.every(m => m === INCOMPLETO || c.motivos.includes(m))) ?? null : null;
  const paso: PasoPauta = bloqueos.length ? 'corregir' : nueva.length && !d.autorizada ? 'autorizar' : !d.cuenta ? 'cuenta' : color !== 'verde' && !confirmada ? 'confirmar' : null;
  return { color, motivos, paso, telefono: d.validacion?.telefono ?? null, correo: d.validacion?.correo ?? null, confirmada, autorizada: nueva.length ? d.autorizada : null };
}
