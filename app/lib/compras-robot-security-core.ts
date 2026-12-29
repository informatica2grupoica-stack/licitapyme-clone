// app/lib/compras-robot-security-core.ts
// Reglas puras del robot que sube pagos a Banco Security (docs/memoria/compras.md). Sin BD ni navegador.
import { tramosDe } from './compras-solicitud-pago-core';

/** PENDIENTE = no se ha enviado · ENVIANDO = se apretó «Enviar a aprobación» y no se alcanzó a ver el comprobante · ENVIADA = el banco mostró el comprobante. */
export interface ParteRobot { monto: number; estado: 'PENDIENTE' | 'ENVIANDO' | 'ENVIADA'; operacion: string | null }
export interface RobotSecurity { estado: 'EN_CURSO' | 'DETENIDO' | 'LISTO'; at: string; por: string | null; paso: string; error: string | null; partes: ParteRobot[] }

/** Sin avanzar en este rato se da por muerto (se reinició el servidor). Cada parte tarda menos de 3 minutos. */
export const ROBOT_MUERTO_MIN = 10;
const minutos = (sql: string) => new Date(sql.replace(' ', 'T') + 'Z').getTime() / 60_000;   // ambas son hora de pared de Chile

/** dudoso = una parte quedó a medio enviar: alguien tiene que mirar el banco antes de repetirla. */
export function situacionRobot(r: RobotSecurity | null, ahora: string): 'libre' | 'en_curso' | 'dudoso' {
  if (!r) return 'libre';
  if (r.estado === 'EN_CURSO' && minutos(ahora) - minutos(r.at) < ROBOT_MUERTO_MIN) return 'en_curso';
  return r.partes.some(p => p.estado === 'ENVIANDO') ? 'dudoso' : 'libre';
}

/** Las partes por cargar. Si un intento anterior alcanzó a enviar alguna, se sigue desde ahí sin repetirla. */
export function partesDelRobot(r: RobotSecurity | null, falta: number, tope: number, noEstaEnElBanco = false): ParteRobot[] {
  const previas = r?.partes.map(p => p.estado === 'ENVIANDO' && noEstaEnElBanco ? { ...p, estado: 'PENDIENTE' as const } : p) ?? [];
  if (!previas.some(p => p.estado !== 'PENDIENTE')) return tramosDe(falta, tope).map(monto => ({ monto, estado: 'PENDIENTE', operacion: null }));
  if (previas.reduce((s, p) => s + p.monto, 0) !== Math.round(falta)) throw new Error('El monto cambió después de que el robot envió una parte. Termina este pago a mano en el banco.');
  return previas;
}

// El mismo banco se llama distinto en Licitank y en la lista de Security. El que no está aquí, o calza con más de uno, no se adivina.
const BANCOS = [/estado/, /santander/, /scotiabank/, /credito e inv|\bbci\b/, /itau/, /\bbice\b/, /security/, /falabella/, /ripley/, /consorcio/, /internacional/, /coopeuch/, /mercado ?pago/, /los heroes/, /^banco (de )?chile|edwards/];
const plano = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
export function opcionDeBanco(banco: string, opciones: string[]): number | null {
  const regla = (t: string) => BANCOS.findIndex(x => x.test(plano(t))), r = regla(banco);
  const iguales = r < 0 ? [] : opciones.flatMap((o, i) => regla(o) === r ? [i] : []);
  return iguales.length === 1 ? iguales[0] : null;
}
/** Código del tipo de cuenta en Security. La Cuenta RUT se carga como Vista. */
export function tipoEnSecurity(tipo: string): '10' | '20' | '40' | null {
  const t = plano(tipo);
  return /corriente/.test(t) ? '20' : /vista|rut/.test(t) ? '40' : /ahorro/.test(t) ? '10' : null;
}

/** Único botón con el que el robot puede seguir. «Pagar» (apoderado) saca la plata; «Enviar a pago» no se sabe si pasa por el jefe. */
export const enviaAAprobacion = (textoBoton: string) => /^enviar a aprobacion$/.test(plano(textoBoton));
