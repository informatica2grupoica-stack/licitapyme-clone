// app/lib/pago-en-banco-core.ts
// ¿ESTE PAGO SE VIO EN EL BANCO? Y NO DUPLICARLO (pedido del dueño, 30-dic-2026). Solo cuenta una transferencia leída de Security o BancoEstado,
// con su RUT y su monto; nunca lo que escribió una persona. Sin base de datos: lo usan el servidor y las pruebas.
import { foliosDelAsunto, soloRut, TOLERANCIA, type MovimientoBanco } from '@/app/lib/banco-match-core';
import { NOMBRE_BANCO_PAGO } from '@/app/lib/validar-cuenta-core';
import type { EnBanco, RobotSecurity } from '@/app/lib/compras-robot-security-core';

export interface TransferenciaVista { id: number; banco: string; fecha: string; monto: number; numero: string | null; /** Fue a un RUT que no es el del proveedor. */ otroRut: boolean }
export interface VistoEnBanco {
  estado: 'VISTO' | 'PARTE' | 'SIN_VER';
  /** Cuánto de este pago está respaldado por transferencias del banco. */ monto: number;
  filas: TransferenciaVista[];
  /** Ya salieron del banco para esta OC y nadie las ha registrado: subir o anotar a mano sería duplicar. */
  porRegistrar: TransferenciaVista[];
  /** Se pueden registrar con un clic: solo nombran esta OC y no pasan de lo que falta. */
  registrable: boolean;
  /** Mismo proveedor y mismo monto, pero sin decir de qué OC son. Solo avisa. */
  parecidas: TransferenciaVista[];
  /** Hasta cuándo se ha leído el banco de este pago («2026-12-30 09:04»); null = nunca. */ leido: string | null;
}

const rutDe = (m: MovimientoBanco) => /· RUT (\w+)/.exec(m.descripcion)?.[1] ?? '';
export const transferenciaVista = (m: MovimientoBanco, ruts: string[]): TransferenciaVista => ({
  id: m.id, banco: m.banco ?? '', fecha: m.fecha, monto: m.cargo, numero: m.documento ?? null, otroRut: !!rutDe(m) && ruts.length > 0 && !ruts.map(soloRut).includes(rutDe(m)),
});

/** Las transferencias sin registrar que nombran la OC. Las que ya están anotadas a mano por el mismo monto (`aMano`) se separan: son el mismo pago. */
export function sinRegistrar(folio: string, libres: MovimientoBanco[], aMano: { id: number; monto: number }[]): { nuevas: MovimientoBanco[]; yaAnotadas: Map<number, MovimientoBanco> } {
  const nuevas = libres.filter(m => foliosDelAsunto(m.descripcion).includes(folio.toUpperCase())), yaAnotadas = new Map<number, MovimientoBanco>();
  for (const p of aMano) {
    const i = nuevas.findIndex(m => Math.abs(m.cargo - p.monto) <= TOLERANCIA);
    if (i >= 0) yaAnotadas.set(p.id, nuevas.splice(i, 1)[0]);
  }
  return { nuevas, yaAnotadas };
}

const suma = (l: { monto: number }[]) => l.reduce((s, x) => s + x.monto, 0);
export function verEnBanco(d: {
  folio: string; ruts: string[]; monto: number; falta: number; /** Día en que se mandó a pago. */ desde: string; abierta: boolean;
  /** Lo que falta de la OC entera; null = no se sabe su total, y entonces no se puede registrar desde el banco. */ faltaOc: number | null;
  /** Transferencias que respaldan este pago, con cuánto de cada una le toca. */ respaldo: { mov: MovimientoBanco; usa: number }[];
  /** Sin registrar que nombran la OC (`sinRegistrar`). */ nuevas: MovimientoBanco[]; libres: MovimientoBanco[]; leido: string | null;
}): VistoEnBanco {
  const vista = (m: MovimientoBanco) => transferenciaVista(m, d.ruts), monto = d.respaldo.reduce((s, r) => s + r.usa, 0);
  const base = { monto, filas: d.respaldo.map(r => vista(r.mov)), leido: d.leido, estado: monto >= d.monto - TOLERANCIA ? 'VISTO' as const : monto > 0 ? 'PARTE' as const : 'SIN_VER' as const };
  if (!d.abierta) return { ...base, porRegistrar: [], registrable: false, parecidas: [] };
  const nombran = d.nuevas.map(vista), ajenas = nombran.filter(t => t.otroRut || d.faltaOc == null), porRegistrar = nombran.filter(t => !ajenas.includes(t));
  const mismas = d.libres.filter(m => !foliosDelAsunto(m.descripcion).length && Math.abs(m.cargo - d.falta) <= TOLERANCIA && m.fecha >= d.desde && !!rutDe(m) && !vista(m).otroRut && d.ruts.length > 0).map(vista);
  return {
    ...base, porRegistrar, parecidas: [...ajenas, ...mismas],
    registrable: porRegistrar.length > 0 && !ajenas.length && suma(porRegistrar) <= d.faltaOc! + TOLERANCIA && d.nuevas.every(m => foliosDelAsunto(m.descripcion).length === 1),
  };
}

/** ¿Se registra sin que nadie apriete? Security y BancoEstado (dueño, 30-dic-2026): mismo RUT, solo nombra esta OC, y suma justo lo que falta. Cualquier duda espera a una persona. */
export const seRegistraSolo = (v: VistoEnBanco, falta: number): boolean =>
  v.registrable && !v.parecidas.length && falta > 0 && v.porRegistrar.every(t => t.banco === 'security' || t.banco === 'bancoestado') && Math.abs(suma(v.porRegistrar) - falta) < 1;

const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const dia = (f: string) => f.slice(0, 10).split('-').reverse().join('-');
const cuales = (l: TransferenciaVista[]) => l.map(t => `${plata(t.monto)} por ${NOMBRE_BANCO_PAGO[t.banco] ?? t.banco} el ${dia(t.fecha)}`).join(', ');
/** Por qué no se puede subir ni anotar a mano; null = no hay nada sin registrar. */
export const yaSalio = (l: TransferenciaVista[]): string | null => l.length ? `Ya salió del banco para esta orden: ${cuales(l)}. Falta registrarlo; no lo subas ni lo anotes de nuevo.` : null;
export const avisoParecidas = (l: TransferenciaVista[]): string | null => l.length ? `Revisa que no esté pagado: hay ${cuales(l)} sin registrar, ${l.some(t => t.otroRut) ? 'que nombra esta orden pero va a otro RUT' : 'al mismo proveedor'}.` : null;

/** Al confirmar lo que propone el banco: ¿ya está anotado a mano? `tope` = total de la OC. */
export function chocaConManual(aMano: { monto: number; fecha: string }[], monto: number, pagado: number, tope: number, varias: boolean): string | null {
  if (!aMano.length) return null;
  const igual = varias ? aMano.find(p => Math.abs(p.monto - monto) <= TOLERANCIA) : undefined;
  if (!igual && pagado + monto <= tope + TOLERANCIA) return null;
  const p = igual ?? aMano[0];
  return `Esta orden ya tiene un pago de ${plata(p.monto)} anotado a mano el ${dia(p.fecha)}. Si es el mismo, quítalo primero y confirma el del banco, para no registrarlo dos veces.`;
}

/** Los N° de operación de un texto: el primero de cada línea o de cada parte separada por comas (lo demás de la línea puede ser la cuenta de origen). */
export const numerosDeOperacion = (texto: string | null | undefined): string[] =>
  [...new Set((texto ?? '').split(/[\r\n,;]+/).flatMap(l => l.match(/(?<!\d)\d{6,}(?!\d)/)?.[0] ?? []).map(n => n.replace(/^0+/, '')).filter(Boolean))];

/** Antes de subir a mano hay que haber leído el banco hace poco: si alguien ya lo pagó, aparece (dueño, 30-dic-2026). */
export const LECTURA_VIGENTE_MIN = 60;
export const HORAS_SIN_VER = 24;
/** Las dos horas son de Chile («2026-12-30 09:04»). */
export const minutosEntre = (desde: string, hasta: string) => (Date.parse(hasta.replace(' ', 'T') + 'Z') - Date.parse(desde.replace(' ', 'T') + 'Z')) / 60_000;
/** Minutos que le quedan a la lectura, o a la revisión que declaró una persona cuando no se podía leer. 0 = hay que leer. */
export function lecturaVigente(ahora: string, ...cuando: (string | null | undefined)[]): number {
  return Math.max(0, ...cuando.filter(x => x != null).map(x => { const m = minutosEntre(x, ahora); return m < 0 ? 0 : LECTURA_VIGENTE_MIN - m; }));
}
/** Va en `banco_lectura.periodo`: esa lectura vio también lo cargado que espera aprobación. Sin eso no sirve para decidir si se puede cargar. */
export const CON_PENDIENTES = ' · con pendientes';

/** Quién está llenando un pago con la extensión, y qué partes. Mientras tanto nadie más lo carga; después, hay que leer el banco de nuevo. */
export const RESERVA_MIN = 20;
export interface Reserva { por: number; porNombre: string | null; banco: string; at: string; partes: { i: number; monto: number; at: string }[] }
export interface ReservaVista extends Reserva { /** cargando = nadie más lo toca · leer = pudo quedar cargado: los demás tienen que leer el banco. */ paraOtros: 'cargando' | 'leer'; /** Hora en que se libera. */ hasta: string; mia: boolean }
/** `leido` = la última vez que se vio ese banco completo. null = no hay nada que cuidar. */
export function verReserva(r: Reserva | null | undefined, banco: string | null, ahora: string, leido: string | null): ReservaVista | null {
  if (!r || r.banco !== banco) return null;
  const cargando = minutosEntre(r.at, ahora) < RESERVA_MIN;
  if (!cargando && (!r.partes.length || (leido && minutosEntre(r.at, leido) >= RESERVA_MIN))) return null;
  // Lo llenado antes de esa lectura ya se sabe si quedó en el banco.
  return { ...r, partes: r.partes.filter(p => !leido || minutosEntre(p.at, leido) < 0), paraOtros: cargando ? 'cargando' : 'leer', mia: false,
    hasta: new Date(Date.parse(r.at.replace(' ', 'T') + 'Z') + RESERVA_MIN * 60_000).toISOString().slice(11, 16) };
}
export const textoReserva = (r: ReservaVista): string => r.paraOtros === 'cargando'
  ? `Lo está cargando ${r.porNombre ?? 'otra persona'} desde las ${r.at.slice(11, 16)}. Si no lo termina, se libera a las ${r.hasta}.`
  : `${r.porNombre ?? 'Otra persona'} lo llenó a las ${r.at.slice(11, 16)} y no se sabe si quedó cargado.`;

/** Un pago cargado cuya transferencia se eliminó en el banco. `leer` = falta una lectura completa posterior a la carga y vigente; `motivo` = esa lectura dice que no se puede liberar. */
export interface PorLiberar { leer: boolean; motivo: string | null }
/** null = no está cargado: no hay nada que liberar. `leido` = última lectura de su banco que vio lo que espera aprobación; `duda` = la que nadie ha aclarado. */
export function porLiberar(p: { estado: string; banco: string | null; subidoAt: string | null; robot: RobotSecurity | null; extranjero: boolean; enBanco: EnBanco | null; duda: string | null; porRegistrar: TransferenciaVista[] }, ahora: string, leido: string | null): PorLiberar | null {
  const delRobot = p.robot?.partes.some(x => x.estado !== 'PENDIENTE') ? p.robot.at : null;
  if (!p.banco || !(p.estado === 'SUBIDO' || (p.estado === 'POR_REVISAR' && delRobot))) return null;
  if (p.extranjero) return { leer: false, motivo: 'Es un proveedor extranjero: su transferencia no se puede comprobar leyendo el banco.' };
  const cargado = [p.subidoAt, delRobot].filter(x => x != null).sort().at(-1);
  if (!cargado || !leido || leido <= cargado || !lecturaVigente(ahora, leido)) return { leer: true, motivo: null };
  const banco = NOMBRE_BANCO_PAGO[p.enBanco?.banco ?? 'security'], esperan = suma(p.enBanco?.filas.filter(f => f.estado === 'PENDIENTE') ?? []);
  return { leer: false, motivo: yaSalio(p.porRegistrar)
    ?? (esperan ? `En ${banco} todavía hay ${plata(esperan)} esperando aprobación. Primero hay que eliminarlo allá y volver a leer el banco.`
      : p.enBanco && p.enBanco.falta <= 0 ? `En ${banco} aparece pagado. Falta que salga en los movimientos para registrarlo.` : p.duda) };
}

/** Pago subido hace 1 día o más que sigue sin verse pagado. `leido` = el banco se leyó después de cumplir el día: recién ahí se puede decir que no aparece. */
export function sinAparecer(subidoAt: string | null, ahora: string, leido: string | null): { dias: number; leido: boolean } | null {
  const horas = subidoAt ? minutosEntre(subidoAt, ahora) / 60 : 0;
  return subidoAt && horas >= HORAS_SIN_VER ? { dias: Math.floor(horas / 24), leido: !!leido && minutosEntre(subidoAt, leido) >= HORAS_SIN_VER * 60 } : null;
}
export const textoSinAparecer = (s: { dias: number; leido: boolean }, pendiente: boolean): string => {
  const hace = `hace ${s.dias} ${s.dias === 1 ? 'día' : 'días'}`;
  return pendiente ? `Cargado ${hace} y todavía sin pagar` : s.leido ? `Subido ${hace} y no aparece en el banco` : `Subido ${hace}: falta leer el banco para saber si se pagó`;
};
