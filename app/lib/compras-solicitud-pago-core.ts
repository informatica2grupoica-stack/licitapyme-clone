// app/lib/compras-solicitud-pago-core.ts
// «MANDAR A PAGO» (docs/plan-mandar-a-pago.md): reglas de cuánto se puede pedir por una OC y qué se revisa de su proveedor.
// Sin base de datos: las usan el servidor, la pantalla y las pruebas. Todos los montos van CON IVA (es lo que se transfiere).
import { estadoPagoOc, TOLERANCIA_PAGO, type PagoParaEstado, type OcParaEstado } from './compras-pagos-oc-core';
import { rutPlanoProveedor, rutProveedorValido } from './compras-proveedores-validar';
import { esRutGenericoExtranjero } from './rut-generico';

export type TipoSolicitud = 'COMPLETO' | 'ABONO';
/** Los avisos de un pago: mismo título en la ventanita, el correo y el WhatsApp. */
export type PasoPago = 'mandado' | 'subido' | 'devuelto' | 'pagado' | 'sinver' | 'rojo';
export const PASO_PAGO: Record<PasoPago, { titulo: string; boton: string; bien: boolean }> = {
  mandado: { titulo: 'Nuevo pago por subir al banco', boton: 'Revisar el pago', bien: true },
  subido: { titulo: 'Pago subido al banco', boton: 'Ver el pago', bien: true },
  devuelto: { titulo: 'Te rechazaron un pago', boton: 'Corregir y mandar de nuevo', bien: false },
  sinver: { titulo: 'Pago subido que no aparece en el banco', boton: 'Ver el pago', bien: false },
  rojo: { titulo: 'Pago en rojo: hay que revisarlo', boton: 'Ver el pago', bien: false },
  pagado: { titulo: 'Pago realizado', boton: 'Ver la orden', bien: true },
};
/** SUBIDO = está en el banco esperando que el jefe lo realice: todavía NO es un pago. */
export type EstadoSolicitud = 'POR_REVISAR' | 'SUBIDO' | 'PAGADO' | 'DEVUELTO' | 'ANULADO';
/** Las que ya comprometen plata de la OC aunque todavía no estén pagadas. */
export const ESTADOS_ABIERTOS: EstadoSolicitud[] = ['POR_REVISAR', 'SUBIDO'];
export const TOLERANCIA_PAGO_SOLICITUD = TOLERANCIA_PAGO;
export const MAX_OC_POR_ENVIO = 30;
/** `tope` = lo más que se ha transferido de una vez en cada banco (pagos may–dic 2026); solo ordena los tramos, no bloquea nada.
 *  `primera` = lo más que el banco acepta en la primera transferencia a una cuenta nueva; el resto, 24 horas después (publicado por cada banco, visto el 29-dic-2026). */
export const BANCOS_PAGO = [{ id: 'security', banco: 'Security', tope: 7_000_000, primera: 2_000_000 }, { id: 'bancoestado', banco: 'BancoEstado', tope: 5_000_000, primera: 1_000_000 }] as const;
export type BancoPago = typeof BANCOS_PAGO[number]['id'];
export const bancoPago = (id: unknown) => BANCOS_PAGO.find(b => b.id === id) ?? null;

const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

export interface Disponible {
  /** Total a pagar de la OC; null = Obuma no trae el total. */
  debido: number | null;
  pagado: number;
  /** Ya mandado a pago y todavía sin pagar. */
  pedido: number;
  /** Lo que queda por pedir; null si no se sabe el total. */
  disponible: number | null;
  /** Por qué no se puede mandar a pago; null = se puede. */
  motivo: string | null;
}

export function disponibleParaPedir(
  oc: OcParaEstado, pagos: PagoParaEstado[], solicitudes: { estado: EstadoSolicitud; monto: number; pagado?: number }[], comoGasto = false,
): Disponible {
  const { pagado, debido } = estadoPagoOc(pagos, oc);
  const pedido = solicitudes.filter(s => ESTADOS_ABIERTOS.includes(s.estado)).reduce((t, s) => t + Math.max(0, s.monto - (s.pagado ?? 0)), 0);
  const disponible = debido == null ? null : Math.max(0, debido - pagado - pedido);
  const facturas = oc.facturas ?? [];
  const motivo = comoGasto ? 'Está anotada como gasto extra.'
    : facturas.length > 0 && facturas.every(f => f.anulada) ? 'Su factura tiene nota de crédito: se paga cuando llegue una vigente.'
    : disponible != null && disponible <= TOLERANCIA_PAGO ? (pedido > 0 ? 'Ya está mandada a pago.' : 'Ya está pagada.')
    : null;
  return { debido, pagado, pedido, disponible, motivo };
}

/** Lo que se va a pedir, o el primer problema (texto para la persona). En un pago completo el monto lo pone el servidor, no la pantalla. */
export function validarSolicitud(
  d: { tipo: unknown; monto?: number | null }, disp: Disponible,
): { monto: number; error?: undefined } | { error: string; monto?: undefined } {
  if (disp.motivo) return { error: disp.motivo };
  if (d.tipo === 'COMPLETO') {
    if (disp.disponible == null) return { error: 'Obuma no trae el total de esta OC: manda un abono con el monto.' };
    return { monto: Math.round(disp.disponible) };
  }
  if (d.tipo !== 'ABONO') return { error: 'Elige si es el pago completo o un abono.' };
  const monto = Math.round(Number(d.monto ?? 0));
  if (!Number.isFinite(monto) || monto <= 0) return { error: 'Escribe el monto del abono.' };
  if (disp.disponible != null && monto > disp.disponible) return { error: `El abono es mayor que lo que falta (${plata(disp.disponible)}).` };
  if (disp.disponible != null && monto === Math.round(disp.disponible)) return { error: 'Ese monto es todo lo que falta: elige «Pago completo».' };
  return { monto };
}

export interface FichaProveedor {
  id: number | null; nombre: string | null; rut: string | null; enObuma: boolean;
  /** Compras anteriores en Obuma, sin contar esta OC. */
  compras: { cantidad: number; monto: number; ultima: string | null };
  banco: { banco: string | null; tipo: string | null; numero: string; titular: string | null; rutTitular: string | null; correo?: string | null } | null;
}

export interface RevisionProveedor {
  nombre: string | null; rut: string | null; extranjero: boolean; enObuma: boolean; enCatalogo: boolean;
  compras: FichaProveedor['compras']; banco: FichaProveedor['banco'];
  /** No deja enviar. */
  bloqueo: string | null;
  /** Deja enviar, pero la persona tiene que confirmar que lo revisó. */
  porConfirmar: string[];
  avisos: string[];
}

/** Qué se sabe del proveedor de la OC. `ficha` = la del catálogo (o la de Obuma); null = no se encontró en ninguna parte. */
export function revisarProveedor(
  oc: { proveedorNombre?: string | null; proveedorRut: string | null }, ficha: FichaProveedor | null,
): RevisionProveedor {
  const rut = oc.proveedorRut || ficha?.rut || null;
  const extranjero = esRutGenericoExtranjero(rut);
  const compras = ficha?.compras ?? { cantidad: 0, monto: 0, ultima: null };
  const bloqueo = !rut ? 'La OC no trae el RUT del proveedor. Complétalo en Obuma antes de mandarla a pago.'
    : !rutProveedorValido(rut) ? `El RUT ${rut} no es válido: revisa el número en Obuma.`
    : !extranjero && ficha?.rut && rutPlanoProveedor(ficha.rut) !== rutPlanoProveedor(rut)
      ? `La OC tiene el RUT ${rut} y la ficha del proveedor dice ${ficha.rut}. Corrígelo antes de mandarla a pago.`
    : null;
  const porConfirmar: string[] = [], avisos: string[] = [];
  if (!ficha) porConfirmar.push('No encontramos este proveedor en Obuma ni en el catálogo.');
  else if (!ficha.enObuma) porConfirmar.push('Está en el catálogo, pero no en Obuma.');
  if (ficha?.banco?.rutTitular && !extranjero && rut && rutPlanoProveedor(ficha.banco.rutTitular) !== rutPlanoProveedor(rut))
    porConfirmar.push(`La cuenta bancaria es de otro RUT (${ficha.banco.rutTitular}).`);
  if (!compras.cantidad) avisos.push('Primera compra a este proveedor.');
  if (!ficha?.banco) avisos.push('Faltan sus datos bancarios para transferir.');
  return { nombre: oc.proveedorNombre || ficha?.nombre || null, rut, extranjero, enObuma: !!ficha?.enObuma, enCatalogo: !!ficha?.id, compras, banco: ficha?.banco ?? null, bloqueo, porConfirmar, avisos };
}

/** Sugerencias al escribir la cuenta de un proveedor (se puede escribir otro). Con los nombres que usa Obuma. */
export const BANCOS_CHILE = ['BANCO DE CHILE', 'BANCO DEL ESTADO DE CHILE', 'BANCO SANTANDER-CHILE', 'BANCO DE CREDITO E INVERSIONES', 'SCOTIABANK CHILE', 'BANCO ITAÚ CHILE',
  'BANCO SECURITY', 'BANCO BICE', 'BANCO FALABELLA', 'BANCO RIPLEY', 'BANCO CONSORCIO', 'BANCO INTERNACIONAL', 'COOPEUCH', 'MERCADO PAGO', 'TENPO', 'PREPAGO LOS HEROES'];
export const TIPOS_CUENTA = ['Cuenta Corriente', 'Cuenta Vista', 'Cuenta RUT', 'Cuenta Ahorro'];

export const correoValido = (t: string) => t.length <= 200 && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(t);
const FALTA_CORREO = 'Escribe el correo del proveedor: el banco avisa ahí la transferencia.', CORREO_MALO = 'Escribe un solo correo válido.';
export interface CuentaProveedor { banco: string; tipo: string; numero: string; titular: string; rutTitular: string; correo: string }
/** Revisa la cuenta escrita a mano y la deja lista para guardar. */
export function validarCuenta(c: CuentaProveedor, extranjero = false): { error: string; cuenta?: undefined } | { error?: undefined; cuenta: CuentaProveedor } {
  const t = { banco: c.banco.trim(), tipo: c.tipo.trim(), titular: c.titular.trim(), rutTitular: c.rutTitular.trim(), correo: c.correo.trim(), numero: c.numero.replace(/[\s.-]/g, '').toUpperCase() };
  if (t.banco.length < 3 || t.banco.length > 150) return { error: 'Escribe el banco de la cuenta.' };
  if (!TIPOS_CUENTA.includes(t.tipo)) return { error: 'Elige el tipo de cuenta.' };
  if (!(extranjero ? /^[0-9A-Z]{4,34}$/ : /^\d{4,20}$/).test(t.numero)) return { error: extranjero ? 'Revisa el N° de cuenta: solo números y letras.' : 'Revisa el N° de cuenta: solo números, entre 4 y 20.' };
  if (/^0+$/.test(t.numero)) return { error: 'El N° de cuenta no puede ser cero.' };
  if (t.titular.length < 3 || t.titular.length > 200) return { error: 'Escribe a nombre de quién está la cuenta.' };
  if (!extranjero && !rutProveedorValido(t.rutTitular)) return { error: 'El RUT del titular no es válido: revisa el número y el dígito verificador.' };
  if (!extranjero && !t.correo) return { error: FALTA_CORREO };
  if (t.correo && !correoValido(t.correo)) return { error: CORREO_MALO };
  return { cuenta: { ...t, rutTitular: extranjero ? '' : t.rutTitular } };
}

/** La cuenta ya guardada, con lo que le faltaba. El banco y el tipo solo se completan si estaban vacíos; el correo se puede cambiar. `null` = no hay nada que guardar. */
export function completarDatos(b: NonNullable<FichaProveedor['banco']>, c: Pick<CuentaProveedor, 'banco' | 'tipo' | 'correo'> | null):
  { error: string; guardar?: undefined } | { error?: undefined; guardar: Pick<CuentaProveedor, 'banco' | 'tipo' | 'correo'> | null } {
  const correo = (c?.correo ?? b.correo ?? '').trim(), banco = b.banco || (c?.banco ?? '').trim(), tipo = b.tipo || (c?.tipo ?? '').trim();
  if (banco.length < 3 || banco.length > 150) return { error: 'Escribe el banco de la cuenta.' };
  if (!b.tipo && !TIPOS_CUENTA.includes(tipo)) return { error: 'Elige el tipo de cuenta.' };
  if (!correo) return { error: FALTA_CORREO };
  if (!correoValido(correo)) return { error: CORREO_MALO };
  return { guardar: correo === (b.correo ?? '').trim() && b.banco && b.tipo ? null : { banco, tipo, correo } };
}

export interface SolicitudParaCierre { id: number; estado: EstadoSolicitud; monto: number; createdAt: string; subidoAt: string | null }
export interface PagoParaCierre { id: number; monto: number; fecha: string; createdAt: string }

/** Cuánto de cada solicitud ya se pagó, repartiendo los pagos de SU OC. Se recalcula entero, así quitar un pago la vuelve a abrir.
 *  Solo cuentan pagos hechos y anotados después de pedirla: una transferencia vieja que se une tarde no la cierra. */
export function repartirPagos(solicitudes: SolicitudParaCierre[], pagos: PagoParaCierre[], /** Avisa cuánto de cada pago le tocó a cada solicitud. */ usado?: (solicitudId: number, pagoId: number, monto: number) => void): Map<number, number> {
  const vivas = solicitudes.filter(s => s.estado !== 'DEVUELTO' && s.estado !== 'ANULADO')
    .sort((a, b) => Number(!a.subidoAt) - Number(!b.subidoAt) || a.id - b.id);   // primero las subidas al banco
  const cubierto = new Map(vivas.map(s => [s.id, 0]));
  const falta = (s: SolicitudParaCierre) => s.monto - cubierto.get(s.id)!;
  for (const p of [...pagos].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id)) {
    const posibles = vivas.filter(s => falta(s) > 0 && p.createdAt >= s.createdAt && p.fecha >= s.createdAt.slice(0, 10));
    const justa = posibles.find(s => Math.abs(falta(s) - p.monto) <= TOLERANCIA_PAGO);
    let queda = p.monto;
    for (const s of justa ? [justa] : posibles) {
      const usa = Math.min(queda, falta(s));
      cubierto.set(s.id, cubierto.get(s.id)! + usa);
      usado?.(s.id, p.id, usa);
      if ((queda -= usa) <= 0) break;
    }
  }
  return cubierto;
}

/** Estado que corresponde según lo pagado. Devueltas y retiradas no se tocan. */
export function estadoSegunPagos(s: SolicitudParaCierre, pagado: number): EstadoSolicitud {
  if (s.estado === 'DEVUELTO' || s.estado === 'ANULADO') return s.estado;
  if (s.monto - pagado <= TOLERANCIA_PAGO) return 'PAGADO';
  return s.subidoAt ? 'SUBIDO' : 'POR_REVISAR';
}

/** Primer pago a un proveedor: a lo más lo que acepta el banco con el tope más alto (regla del dueño, 30-dic-2026). */
export const PRIMER_PAGO = Math.max(...BANCOS_PAGO.map(b => b.primera));
export const TOPES_PRIMERA = BANCOS_PAGO.map(b => `${plata(b.primera)} por ${b.banco}`).join(' o ');
/** `pedido` = lo ya mandado a ese proveedor y sin pagar; `suma` = lo que se quiere mandar ahora en todas sus órdenes. null = se puede. */
export function excedePrimerPago(suma: number, pedido: number): string | null {
  const queda = Math.max(0, PRIMER_PAGO - pedido);
  if (suma <= queda) return null;
  return queda ? `Es la primera compra a este proveedor: el primer pago puede ser de hasta ${plata(queda)}${pedido ? ` (ya tiene ${plata(pedido)} mandados)` : ''}, sumando todas sus órdenes. El resto se manda cuando ese pago esté hecho.`
    : `Es la primera compra a este proveedor y ya tiene mandado su primer pago (${plata(pedido)}). El resto se manda cuando ese pago esté hecho.`;
}
/** Las transferencias de un pago. A una cuenta nueva para ese banco, la primera va hasta su tope de cuenta nueva. */
export function tramosEnBanco(monto: number, banco: BancoPago, nueva: boolean): number[] {
  const b = bancoPago(banco)!;
  return nueva && monto > b.primera ? [b.primera, ...tramosDe(monto - b.primera, b.tope)] : tramosDe(monto, b.tope);
}
/** El aviso para quien lo sube; null = no hay límite que aplicar. */
export const avisoPrimera = (monto: number, banco: BancoPago, nueva: boolean): string | null => {
  const b = bancoPago(banco)!;
  return nueva && monto > b.primera ? `Cuenta nueva para ${b.banco}: la primera transferencia puede ser de hasta ${plata(b.primera)}. El resto, 24 horas después de esa.` : null;
};

/** Parte un monto en transferencias de hasta `tope`: 15.624.700 → 7.000.000 + 7.000.000 + 1.624.700. */
export function tramosDe(monto: number, tope: number): number[] {
  const out: number[] = [];
  for (let q = Math.round(monto); q > 0; q -= tope) out.push(Math.min(q, tope));
  return out;
}

/** La nota de un pago registrado, separada: el N° de transacción y el resto. El asunto se omite si nombra la orden que se está mirando. */
export function leerNota(nota: string | null, folio: string): { transaccion: string | null; texto: string | null } {
  const m = /^Asunto: (.*) · N° de transacción (.*)$/.exec(nota ?? '');
  if (!m) return { transaccion: null, texto: nota?.trim() || null };
  return { transaccion: m[2] === '—' ? null : m[2], texto: m[1] === '—' || m[1].includes(folio) ? null : m[1] };
}

/** Lo que se escribe en el asunto de la transferencia: así «Buscar pagos» reconoce la orden. `referencia` = la de Obuma («727202-72-LP26 PR-214»). */
export function asuntoDePago(folio: string, referencia: string | null | undefined): string {
  const pr = /\bPR[-\s]?(\d+)\b/i.exec(referencia ?? '')?.[1];
  return `OC ${folio}${pr ? ` PR ${pr}` : ''}`;
}
