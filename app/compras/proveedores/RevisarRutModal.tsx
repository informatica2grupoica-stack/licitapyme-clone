'use client';

// Revisar un RUT antes de comprarle o pagarle: SII y Boletín Concursal (docs/plan-revision-proveedores.md). El mismo resultado sale en «Pagos por hacer».
import { useCallback, useEffect, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Banner } from '@/app/components/ui/Banner';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { useSession } from '@/app/lib/session-context';
import { rutProveedorValido } from '@/app/lib/compras-proveedores-validar';
import { FUENTES, type ColorRiesgo, type Punto, type Riesgo } from '@/app/lib/proveedor-riesgo-core';

const TITULO: Record<ColorRiesgo, { color: string; texto: string }> = {
  rojo: { color: '#dc2626', texto: 'Cuidado antes de pagar' },
  amarillo: { color: '#d97706', texto: 'Revisar antes de pagar' },
  verde: { color: '#059669', texto: 'No aparecen problemas' },
  gris: { color: '#64748b', texto: 'No se pudo revisar completo' },
};

/** Lo que dicen el SII y el Boletín Concursal, lo grave primero, cada dato con su fuente. `cuenta` = qué se sabe de la cuenta a la que se paga. */
export function ResultadoRiesgo({ riesgo, confirmar = true, cuenta }: { riesgo: Riesgo; confirmar?: boolean; cuenta?: string }) {
  const esAdmin = useSession().usuario?.rol === 'admin';
  // Quien no es administrador solo ve que está bien; qué se revisó y dónde es de los administradores (dueño, 30-dic-2026).
  if (!esAdmin && riesgo.color === 'verde') return (
    <p className="rounded-lg bg-gradient-to-r from-emerald-500/20 to-transparent px-3 py-2.5 text-[15px] font-semibold text-tinta dark:from-emerald-400/20 dark:text-slate-50" data-testid="resultado-riesgo"><Estado color={TITULO.verde.color}>No aparecen problemas legales</Estado></p>
  );
  const de = (color: string, l: Punto[]) => l.map(p => ({ ...p, color }));
  const puntos = [...de('#dc2626', riesgo.graves), ...de('#d97706', riesgo.alertas), ...de('#64748b', riesgo.sinRevisar), ...de('#059669', riesgo.bien)];
  return (
    <div data-testid="resultado-riesgo">
      <p className="text-[15px] font-semibold text-tinta dark:text-slate-50"><Estado color={TITULO[riesgo.color].color}>{TITULO[riesgo.color].texto}</Estado></p>
      {riesgo.razonSocial && <p className="mt-1 text-[13px] text-tinta-2 dark:text-slate-300">En el SII: {riesgo.razonSocial}</p>}
      <ul className="mt-2 space-y-1.5 text-[13px] text-tinta dark:text-slate-200 [&_span]:whitespace-normal">{puntos.map(p => (
        <li key={p.texto}>
          <Estado color={p.color}>{p.texto}</Estado>
          {p.fuente && <p className="pl-3 text-xs text-tinta-2 dark:text-slate-400">{FUENTES[p.fuente].nombre}{p.al && ` · datos del ${p.al.split('-').reverse().join('-')}`} · <a href={FUENTES[p.fuente].url} target="_blank" rel="noopener noreferrer" className="font-medium text-teal-700 hover:underline dark:text-teal-400">Comprobar</a></p>}
        </li>
      ))}</ul>
      {confirmar && (
        <div className="mt-3 text-[13px] text-tinta dark:text-slate-200" data-testid="riesgo-confirmar">
          <p>Son registros oficiales sobre el RUT. No prueban que quien te cobra sea esa empresa ni que la cuenta sea suya. Antes de pagar, confirma:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Que {riesgo.razonSocial ? <>«{riesgo.razonSocial}» sea</> : 'el nombre y el RUT sean'} quien aparece en la cotización y la factura.</li>
            <li>{cuenta ?? 'Que la cuenta bancaria esté a nombre del mismo RUT.'}</li>
            <li>Si es la primera compra o cambió la cuenta, llama a un teléfono que no venga en ese mismo correo.</li>
          </ul>
        </div>
      )}
    </div>
  );
}

export function RevisarRutModal({ inicial, onCerrar }: { inicial: string; onCerrar: () => void }) {
  const [rut, setRut] = useState(inicial);
  const [riesgo, setRiesgo] = useState<Riesgo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const esAdmin = useSession().usuario?.rol === 'admin';

  const revisar = useCallback(async (r: string) => {
    setRiesgo(null);
    if (!rutProveedorValido(r)) { setError('El RUT no es válido: revisa el número y el dígito verificador.'); return; }
    setError(null); setCargando(true);
    try {
      const res = await fetch(`/api/compras/proveedores/riesgo?rut=${encodeURIComponent(r)}`, { cache: 'no-store' }), d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error);
      setRiesgo(d.riesgo);
    } catch (e: any) { setError(e.message || 'No se pudo revisar. Intenta de nuevo.'); } finally { setCargando(false); }
  }, []);
  useEffect(() => { if (inicial) void revisar(inicial); }, [inicial, revisar]);

  return (
    <Modal open onClose={onCerrar} title="Revisar un RUT" subtitle="Quiebras, término de giro, factura electrónica y antigüedad."
      footer={<Boton variante="fantasma" onClick={onCerrar}>Cerrar</Boton>}>
      <form onSubmit={e => { e.preventDefault(); void revisar(rut); }} className="flex items-end gap-2">
        <label className="flex-1 text-[13px] font-medium text-tinta dark:text-slate-100">RUT del proveedor
          <input value={rut} onChange={e => { setRut(e.target.value); setRiesgo(null); setError(null); }} placeholder="Ej: 76.123.456-7" autoFocus data-testid="revisar-rut-campo"
            className="mt-1 block h-9 w-full rounded-lg border border-linea bg-white px-3 text-sm tabular-nums text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
        </label>
        <Boton variante="primario" type="submit" disabled={cargando || !rut.trim()}>{cargando ? 'Revisando…' : 'Revisar'}</Boton>
      </form>
      {error && <div className="mt-4"><Banner variante="error">{error}</Banner></div>}
      {riesgo && (
        <div className="mt-5" data-testid="revisar-rut-resultado" aria-live="polite">
          <ResultadoRiesgo riesgo={riesgo} confirmar={esAdmin} />
          <p className="mt-4 text-xs text-tinta-2 dark:text-slate-400">No incluye deudas comerciales (Dicom) ni juicios.</p>
        </div>
      )}
    </Modal>
  );
}
