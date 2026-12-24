'use client';
// Respuesta corta para decidir: un punto de color, una frase y lo que el equipo ya decidió en otras licitaciones. Solo informa; asignar o descartar lo hace la persona.
import { useState } from 'react';
import { IconHistory as Historia } from '@tabler/icons-react';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import type { RespuestaCorta } from '@/app/lib/respuesta-corta-core';

const LUZ = { rojo: { color: '#dc2626', rotulo: 'No conviene' }, amarillo: { color: '#d97706', rotulo: 'Revisa' } } as const;

export function RespuestaCortaLinea({ negocioId, r, cita, puedeOperar, onOlvidada }: {
  negocioId: number; r: RespuestaCorta; cita?: string; puedeOperar: boolean; onOlvidada: () => void | Promise<void>;
}) {
  const toast = useToast(); const confirmar = useConfirm();
  const [guardando, setGuardando] = useState<string | null>(null);
  const luz = LUZ[r.luz];
  const olvidar = async (clave: string) => {
    if (!(await confirmar({ titulo: '¿No usar más esta decisión como sugerencia?', mensaje: 'Deja de aparecer para toda tu empresa. Lo que se decidió en esa licitación no cambia.', confirmarLabel: 'No usar más' }))) return;
    setGuardando(clave);
    try {
      const res = await fetch(`/api/compras/${negocioId}/memoria`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clave }) });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo guardar');
      await onOlvidada();
    } catch (e: any) { toast.error('No se pudo guardar', e.message); } finally { setGuardando(null); }
  };
  return (
    <div className="space-y-1 text-xs text-tinta-2 dark:text-slate-300" data-testid={`respuesta-${r.luz}`}>
      <p className="flex items-start gap-1.5">
        <span aria-hidden style={{ backgroundColor: luz.color }} className="mt-[5px] h-1.5 w-1.5 flex-shrink-0 rounded-full" />
        <span className="min-w-0 break-words"><span className="font-medium text-tinta dark:text-slate-100">{luz.rotulo}.</span> {r.texto}{cita ? <span className="text-tinta-3"> · Ficha, {cita}</span> : null}</span>
      </p>
      {r.precedentes.map(p => (
        <p key={p.clave} className="flex items-start gap-1.5">
          <Historia size={13} stroke={1.75} className="mt-0.5 flex-shrink-0 text-slate-400" aria-hidden />
          <span className="min-w-0 break-words">{p.texto}
            {puedeOperar && p.olvidable && <button type="button" onClick={() => olvidar(p.clave)} disabled={guardando !== null} className="ml-1.5 rounded font-medium text-marca outline-none hover:underline focus-visible:ring-2 focus-visible:ring-marca/60 disabled:opacity-50 dark:text-teal-400">No usar más</button>}
          </span>
        </p>
      ))}
    </div>
  );
}
