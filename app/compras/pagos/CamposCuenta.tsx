'use client';

// Campos de la cuenta bancaria de un proveedor. Los usan «Mandar a pago» (la escribe el asistente) y «Pagos por hacer» (si aún falta).
import { Banner } from '@/app/components/ui/Banner';
import { Select } from '@/app/components/ui/Select';
import { rutPlanoProveedor, rutProveedorValido } from '@/app/lib/compras-proveedores-validar';
import { BANCOS_CHILE, TIPOS_CUENTA, type CuentaProveedor } from '@/app/lib/compras-solicitud-pago-core';
import type { CuentaPropuesta } from '@/app/lib/cuenta-cotizacion-core';

const CAMPO = 'mt-1 block h-9 w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

export const cuentaVacia = (nombre: string | null, rut: string): CuentaProveedor => ({ banco: '', tipo: '', numero: '', titular: nombre ?? '', rutTitular: rut, correo: '' });
/** El titular escrito tiene un RUT distinto al del proveedor. */
export const titularDistinto = (c: CuentaProveedor, rut: string) => rutProveedorValido(c.rutTitular) && rutPlanoProveedor(c.rutTitular) !== rutPlanoProveedor(rut);

export const FALTA_COMPARAR = 'Compara la cuenta con la cotización y marca la casilla.';
/** De qué cotización salió la cuenta propuesta, y si otra cotización trae una distinta. */
export function OrigenCuenta({ p }: { p: CuentaPropuesta }) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-tinta-2 dark:text-slate-400">La sacamos de {p.url ? <a href={p.url} target="_blank" rel="noopener noreferrer" className="break-words font-medium text-teal-700 hover:text-teal-900 dark:text-teal-400">{p.documento}</a> : p.documento}, leída el {p.fecha.split('-').reverse().join('-')}. Compárala antes de seguir: queda en su ficha para los próximos pagos.</p>
      {p.otras.length > 0 && <Banner variante="warning">Otra cotización de este proveedor trae una cuenta distinta (terminada en {p.otras.join(' y en ')}). Pregúntale cuál usa hoy.</Banner>}
    </div>
  );
}
export function CuentaRevisada({ valor, onCambio, testid }: { valor: boolean; onCambio: (v: boolean) => void; testid: string }) {
  return (
    <label className="mt-3 flex items-start gap-2 text-[13px] text-tinta dark:text-slate-100">
      <input type="checkbox" checked={valor} onChange={e => onCambio(e.target.checked)} data-testid={testid} className="mt-0.5 h-4 w-4 accent-teal-700" />
      <span>Revisé la cuenta y es la del proveedor.</span></label>
  );
}

export function CamposCuenta({ c, rut, extranjero = false, onCambio }: { c: CuentaProveedor; rut: string; extranjero?: boolean; onCambio: (c: CuentaProveedor) => void }) {
  const campo = (k: keyof CuentaProveedor, rotulo: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-[13px] font-medium text-tinta dark:text-slate-100">{rotulo}
      <input value={c[k]} onChange={e => onCambio({ ...c, [k]: e.target.value })} data-testid={`cuenta-${k}`} autoComplete="off" {...extra} className={CAMPO} /></label>
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {campo('banco', 'Banco', { list: 'bancos-chile', placeholder: 'Ej: BANCO DE CHILE' })}
        <datalist id="bancos-chile">{BANCOS_CHILE.map(b => <option key={b} value={b} />)}</datalist>
        <div className="text-[13px] font-medium text-tinta dark:text-slate-100">Tipo de cuenta
          <Select value={c.tipo} onChange={tipo => onCambio({ ...c, tipo })} options={TIPOS_CUENTA.map(t => ({ value: t, label: t }))} className="mt-1 w-full" buttonClassName="h-9 w-full" /></div>
        {campo('numero', 'N° de cuenta', { inputMode: extranjero ? 'text' : 'numeric' })}
        {campo('titular', 'Titular')}
        {!extranjero && campo('rutTitular', 'RUT del titular')}
        {campo('correo', 'Correo para pagos (opcional)', { type: 'email' })}
      </div>
      {!extranjero && titularDistinto(c, rut) && <Banner variante="warning">El titular tiene un RUT distinto al del proveedor ({rut}). Confírmalo por teléfono antes de pagar.</Banner>}
    </div>
  );
}
