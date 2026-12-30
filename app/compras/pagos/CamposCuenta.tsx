'use client';

// Campos de la cuenta bancaria de un proveedor. Los usan «Mandar a pago» (la escribe el asistente) y «Pagos por hacer» (si aún falta).
import { Banner } from '@/app/components/ui/Banner';
import { Select } from '@/app/components/ui/Select';
import { Dato, Estado } from '@/app/components/ui/kit/Tarjeta';
import { rutPlanoProveedor, rutProveedorValido } from '@/app/lib/compras-proveedores-validar';
import { BANCOS_CHILE, TIPOS_CUENTA, type CuentaProveedor } from '@/app/lib/compras-solicitud-pago-core';
import type { CuentaPropuesta } from '@/app/lib/cuenta-cotizacion-core';
import { NOMBRE_BANCO_PAGO } from '@/app/lib/validar-cuenta-core';

const CAMPO = 'mt-1 block h-9 w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

export const cuentaVacia = (nombre: string | null, rut: string): CuentaProveedor => ({ banco: '', tipo: '', numero: '', titular: nombre ?? '', rutTitular: rut, correo: '' });
/** El titular escrito tiene un RUT distinto al del proveedor. */
export const titularDistinto = (c: CuentaProveedor, rut: string) => rutProveedorValido(c.rutTitular) && rutPlanoProveedor(c.rutTitular) !== rutPlanoProveedor(rut);

export const FALTA_COMPARAR = 'Revisa la cuenta y marca la casilla.';
/** De dónde salió la cuenta propuesta (una transferencia o una cotización), y si hay otra distinta. */
export function OrigenCuenta({ p }: { p: CuentaPropuesta }) {
  if (p.delBanco) return (
    <div className="space-y-3">
      <p className="text-xs text-tinta-2 dark:text-slate-400">Es la cuenta a la que ya le transferimos por {NOMBRE_BANCO_PAGO[p.delBanco] ?? p.delBanco} el {p.fecha.split('-').reverse().join('-')}. Queda en su ficha para los próximos pagos.</p>
      {p.otras.length > 0 && <Banner variante="warning">Este proveedor tiene además otra cuenta (terminada en {p.otras.join(' y en ')}). Pregúntale cuál usa hoy.</Banner>}
    </div>
  );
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

/** La cuenta que ya tiene el proveedor, completa, para revisarla antes de mandar el pago. El correo se puede cambiar; el banco y el tipo se piden solo si faltan. */
export function ResumenCuenta({ guardada, nombre, rut, c, error, onCambio }: {
  guardada: { banco: string | null; tipo: string | null; numero: string; titular: string | null; rutTitular: string | null; correo?: string | null };
  nombre: string | null; rut: string | null; c: CuentaProveedor; error: string | null; onCambio: (c: CuentaProveedor) => void;
}) {
  const falta = [!guardada.banco && !c.banco.trim() && 'el banco', !guardada.tipo && !c.tipo && 'el tipo de cuenta', !c.correo.trim() && 'el correo'].filter(Boolean).join(' y ');
  return (
    <div className="border-t border-linea pt-3 text-tinta dark:border-slate-800 dark:text-slate-100" data-testid="resumen-cuenta">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="text-[13px] font-semibold">Cuenta a la que se paga</h4>
        <span className="text-xs">{falta ? <Estado color="#d97706">Falta {falta}</Estado> : <Estado color="#059669">Datos completos</Estado>}</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 [&_dd]:whitespace-normal [&_dd]:break-words">
        <Dato rotulo="Titular">{guardada.titular || nombre}</Dato>
        <Dato rotulo="RUT">{guardada.rutTitular || rut}</Dato>
        <Dato rotulo="N° de cuenta">{guardada.numero}</Dato>
        <Dato rotulo="Banco">{guardada.banco}</Dato>
        <Dato rotulo="Tipo de cuenta">{guardada.tipo}</Dato>
      </dl>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {!guardada.banco && <label className="block text-[13px] font-medium">Banco
          <input value={c.banco} list="bancos-chile" placeholder="Ej: BANCO DE CHILE" autoComplete="off" onChange={e => onCambio({ ...c, banco: e.target.value })} data-testid="resumen-banco" className={CAMPO} />
          <datalist id="bancos-chile">{BANCOS_CHILE.map(b => <option key={b} value={b} />)}</datalist></label>}
        {!guardada.tipo && <div className="text-[13px] font-medium">Tipo de cuenta
          <Select value={c.tipo} onChange={tipo => onCambio({ ...c, tipo })} options={TIPOS_CUENTA.map(t => ({ value: t, label: t }))} className="mt-1 w-full" buttonClassName="h-9 w-full" /></div>}
        <label className="block text-[13px] font-medium sm:col-span-2">Correo para pagos
          <input type="email" value={c.correo} maxLength={200} placeholder="pagos@proveedor.cl" autoComplete="off" onChange={e => onCambio({ ...c, correo: e.target.value })} data-testid="resumen-correo" aria-invalid={!!error} className={CAMPO} />
          <span className="mt-1 block text-xs font-normal text-tinta-2 dark:text-slate-400">El banco avisa aquí la transferencia. Si el correo de pagos es otro, cámbialo: queda en su ficha.</span></label>
      </div>
      {error && <p className="mt-2 text-xs text-urgente" role="alert">{error}</p>}
      <p className="mt-2 text-xs text-tinta-2 dark:text-slate-400">¿La cuenta no es esa? Antes de seguir, corrígela en <a href="/compras/proveedores" target="_blank" rel="noopener noreferrer" className="font-medium text-teal-700 hover:text-teal-900 dark:text-teal-400">Proveedores</a>.</p>
    </div>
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
        {campo('correo', extranjero ? 'Correo para pagos (opcional)' : 'Correo para pagos', { type: 'email', placeholder: 'pagos@proveedor.cl' })}
      </div>
      {!extranjero && titularDistinto(c, rut) && <Banner variante="warning">El titular tiene un RUT distinto al del proveedor ({rut}). Confírmalo por teléfono antes de pagar.</Banner>}
    </div>
  );
}
