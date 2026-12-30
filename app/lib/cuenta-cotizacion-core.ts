// app/lib/cuenta-cotizacion-core.ts
// La cuenta bancaria que viene escrita en una cotización ya leída, lista para PROPONERLA en «Mandar a pago» (la persona la confirma). Sin base de datos.
// Ante la duda no se adivina: número con dos cuentas → no se propone; banco o tipo que no se reconoce → queda en blanco para elegirlo.
import { rutPlanoProveedor, rutProveedorValido } from './compras-proveedores-validar';
import type { CuentaProveedor } from './compras-solicitud-pago-core';

export interface TransferenciaLeida { banco?: string; tipo_cuenta?: string; numero_cuenta?: string; titular?: string; rut_titular?: string }
/** `otras`: últimos 4 números de otras cuentas del mismo proveedor en otras cotizaciones. */
export interface CuentaPropuesta { cuenta: CuentaProveedor; documento: string; url: string; fecha: string; otras: string[]; /** Salió de una transferencia ya hecha desde ese banco, no de una cotización. */ delBanco?: string }
/** Una fila de banco_cuenta_pagada. */
export interface CuentaYaPagada { rut: string; banco: string; cuenta: string; nombre: string | null; bancoDestino: string | null; tipoCuenta: string | null; fecha: string }
export interface LecturaConCuenta { rut: string; nombre: string; transferencia: TransferenciaLeida; documento: string; url: string; fecha: string }

const plano = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const BANCOS: [RegExp, string][] = [
  [/\bestado\b/, 'BANCO DEL ESTADO DE CHILE'], [/santander/, 'BANCO SANTANDER-CHILE'], [/\bbci\b|credito e inversiones/, 'BANCO DE CREDITO E INVERSIONES'],
  [/scotiabank/, 'SCOTIABANK CHILE'], [/\bitau\b/, 'BANCO ITAÚ CHILE'], [/security/, 'BANCO SECURITY'], [/\bbice\b/, 'BANCO BICE'], [/falabella/, 'BANCO FALABELLA'],
  [/ripley/, 'BANCO RIPLEY'], [/consorcio/, 'BANCO CONSORCIO'], [/banco internacional/, 'BANCO INTERNACIONAL'], [/coopeuch/, 'COOPEUCH'],
  [/mercado ?pago/, 'MERCADO PAGO'], [/\btenpo\b/, 'TENPO'], [/los heroes/, 'PREPAGO LOS HEROES'], [/\bbanco (de )?chile\b|edwards|^chile$/, 'BANCO DE CHILE'],
];
const TIPOS: [RegExp, string][] = [
  [/\bvista\b|chequera/, 'Cuenta Vista'], [/\brut\b/, 'Cuenta RUT'], [/ahorro/, 'Cuenta Ahorro'], [/corriente|\bc(uen)?ta\W*c(or)?te\b|\bcte\b/, 'Cuenta Corriente'],
];
/** Solo si calza con uno: «Banco BCI y Banco Santander» queda en blanco. */
const unico = (tabla: [RegExp, string][], texto?: string) => {
  const r = tabla.filter(([re]) => re.test(plano(texto ?? '')));
  return r.length === 1 ? r[0][1] : '';
};
export const bancoReconocido = (texto?: string) => unico(BANCOS, texto);
export const tipoReconocido = (texto?: string) => unico(TIPOS, texto);

const numeroDe = (texto?: string): string | null => {
  const t = String(texto ?? '').trim();
  const n = /^#?[\d\s.-]+$/.test(t) ? t.replace(/\D/g, '') : '';
  return /^\d{4,20}$/.test(n) && !/^0+$/.test(n) ? n : null;
};

/** Todas las cuentas que traen las cotizaciones de ESE RUT, de la más nueva a la más vieja. */
export const cuentasEscritas = (rut: string, lecturas: LecturaConCuenta[]) => lecturas.filter(l => rutPlanoProveedor(l.rut) === rutPlanoProveedor(rut)).flatMap(l => {
  const numero = numeroDe(l.transferencia.numero_cuenta), t = l.transferencia.rut_titular;
  return numero ? [{ numero, rutTitular: t && rutProveedorValido(t) ? t.trim() : null, documento: l.documento, url: l.url, fecha: l.fecha }] : [];
});

const TIPO_BANCO: Record<string, string> = { CCT: 'Cuenta Corriente', CTV: 'Cuenta Vista', AHO: 'Cuenta Ahorro', CRUT: 'Cuenta RUT' };
/** Las cuentas distintas a las que ya se le transfirió, de la más nueva a la más vieja. La misma vista en los dos bancos va una vez: uno puede no decir el tipo. */
export function cuentasUsadas(rut: string, nombre: string | null, pagadas: CuentaYaPagada[]): { cuenta: CuentaProveedor; banco: string; fecha: string }[] {
  const suyas = pagadas.filter(p => p.rut === rutPlanoProveedor(rut)).sort((a, b) => b.fecha.localeCompare(a.fecha));
  return suyas.filter((p, i) => suyas.findIndex(x => x.cuenta === p.cuenta) === i).map(u => {
    const misma = suyas.filter(p => p.cuenta === u.cuenta);
    return {
      cuenta: { banco: misma.map(p => bancoReconocido(p.bancoDestino ?? '')).find(Boolean) ?? '', tipo: misma.map(p => TIPO_BANCO[p.tipoCuenta ?? ''] ?? tipoReconocido(p.tipoCuenta ?? '')).find(Boolean) ?? '', numero: u.cuenta, titular: (nombre || u.nombre || '').trim(), rutTitular: rut, correo: '' },
      banco: u.banco, fecha: u.fecha,
    };
  });
}
/** La cuenta a la que se le transfirió por última vez; null si nunca. `cotizada` = la de su cotización, para avisar si es otra. */
export function proponerPagada(rut: string, nombre: string | null, pagadas: CuentaYaPagada[], cotizada: CuentaPropuesta | null): CuentaPropuesta | null {
  const usadas = cuentasUsadas(rut, nombre, pagadas), u = usadas[0];
  if (!u) return null;
  const distinta = (n: string) => n.replace(/^0+/, '') !== u.cuenta.numero;
  return {
    cuenta: u.cuenta, documento: '', url: '', fecha: u.fecha, delBanco: u.banco,
    otras: [...new Set([...usadas.map(p => p.cuenta.numero), ...(cotizada ? [cotizada.cuenta.numero] : [])].filter(distinta).map(n => n.slice(-4)))],
  };
}

/** La cuenta de la cotización más nueva de ESE RUT (`lecturas` viene de la más nueva a la más vieja); null si ninguna sirve. */
export function proponerCuenta(rut: string, nombre: string | null, lecturas: LecturaConCuenta[]): CuentaPropuesta | null {
  const suyas = lecturas.filter(l => rutPlanoProveedor(l.rut) === rutPlanoProveedor(rut))
    .flatMap(l => { const numero = numeroDe(l.transferencia.numero_cuenta); return numero ? [{ l, numero }] : []; });
  if (!suyas.length) return null;
  const { l, numero } = suyas[0], t = l.transferencia;
  const sinCeros = (n: string) => n.replace(/^0+/, '');
  return {
    cuenta: {
      banco: bancoReconocido(t.banco), tipo: tipoReconocido(t.tipo_cuenta), numero, titular: (t.titular || l.nombre || nombre || '').trim(),
      rutTitular: t.rut_titular && rutProveedorValido(t.rut_titular) ? t.rut_titular.trim() : rut, correo: '',
    },
    documento: l.documento, url: l.url, fecha: l.fecha,
    otras: [...new Set(suyas.slice(1).filter(x => sinCeros(x.numero) !== sinCeros(numero)).map(x => x.numero.slice(-4)))],
  };
}
