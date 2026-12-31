'use client';

// Avisos de abajo a la derecha, con react-hot-toast (librería que eligió el dueño, 31-dic-2026). Las pantallas usan useToast, no la librería directo:
//   const { success, error, warning } = useToast()
//   success('4 licitaciones nuevas', 'maquinaria · hace un momento')
// Lo importante que hay que leer sí o sí (si un pago resultó o no) va al centro: alerta.tsx.

import type { ReactNode } from 'react';
import toast, { Toaster, type Toast } from 'react-hot-toast';
import { IconAlertTriangle, IconInfoCircle, IconX as X } from '@tabler/icons-react';

type Variant = 'success' | 'error' | 'warning' | 'info';

/** Botón dentro del aviso (p. ej. «Deshacer»). Al apretarlo el aviso se cierra. */
export interface ToastAccion { label: string; onClick: () => void }

export interface ToastCtx {
  success: (message: string, description?: string, accion?: ToastAccion) => void;
  error:   (message: string, description?: string, accion?: ToastAccion) => void;
  warning: (message: string, description?: string, accion?: ToastAccion) => void;
  info:    (message: string, description?: string, accion?: ToastAccion) => void;
}

const MAXIMO = 3;
let visibles: string[] = [];

function show(variant: Variant, message: string, description?: string, accion?: ToastAccion) {
  const contenido = (t: Toast) => (
    <div className="flex w-full items-start gap-3 text-left">
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-medium leading-snug">{message}</p>
        {description && <p className="mt-0.5 break-words text-[13px] leading-relaxed text-tinta-2 dark:text-slate-300">{description}</p>}
        {accion && <button type="button" onClick={() => { accion.onClick(); toast.dismiss(t.id); }} className="mt-1.5 text-[13px] font-semibold text-teal-700 underline underline-offset-2 hover:text-teal-900 dark:text-teal-400">{accion.label}</button>}
      </div>
      <button type="button" aria-label="Cerrar aviso" onClick={() => toast.dismiss(t.id)} className="-mr-1 flex-shrink-0 rounded p-1 text-slate-500 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"><X size={14} stroke={2.25} /></button>
    </div>
  );
  const duration = accion ? 10000 : variant === 'error' ? 6000 : variant === 'warning' ? 5000 : 4000;
  const id = variant === 'success' ? toast.success(contenido, { duration })
    : variant === 'error' ? toast.error(contenido, { duration, ariaProps: { role: 'status', 'aria-live': 'assertive' } })
    : toast(contenido, { duration, icon: variant === 'warning' ? <IconAlertTriangle size={20} className="flex-shrink-0 text-amber-600 dark:text-amber-400" /> : <IconInfoCircle size={20} className="flex-shrink-0 text-sky-600 dark:text-sky-400" /> });
  visibles = [...visibles, id];
  while (visibles.length > MAXIMO) toast.dismiss(visibles.shift());
}

// Siempre el mismo objeto: así un aviso no vuelve a dibujar las pantallas que usan useToast.
const AVISOS: ToastCtx = {
  success: (m, d, a) => show('success', m, d, a),
  error:   (m, d, a) => show('error',   m, d, a),
  warning: (m, d, a) => show('warning', m, d, a),
  info:    (m, d, a) => show('info',    m, d, a),
};

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      {/* Los «!» son para ganarle al estilo que trae la librería. */}
      <Toaster position="bottom-right" containerStyle={{ zIndex: 9999, inset: 20 }} toastOptions={{
        className: 'w-[380px] !max-w-full !items-start !rounded-xl !border !border-solid !border-linea !bg-white !px-3 !py-2.5 !text-tinta !shadow-flotante dark:!border-slate-700 dark:!bg-zinc-900 dark:!text-slate-50',
        success: { iconTheme: { primary: '#059669', secondary: '#fff' } }, error: { iconTheme: { primary: '#dc2626', secondary: '#fff' } },
      }} />
    </>
  );
}

export const useToast = (): ToastCtx => AVISOS;
