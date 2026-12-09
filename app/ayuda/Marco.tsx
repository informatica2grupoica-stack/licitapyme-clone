'use client';

// Marco de las pantallas públicas de ayuda (sin sesión): mismo aspecto que /recuperar y /restablecer.
import Link from 'next/link';
import { IconBuilding as Building2, IconArrowLeft as ArrowLeft } from '@tabler/icons-react';

export function Marco({ children, ancho = 'max-w-md' }: { children: React.ReactNode; ancho?: string }) {
  return (
    <div className="min-h-screen bg-slate-50 px-6 py-10">
      <div className={`mx-auto w-full ${ancho}`}>
        <div className="mb-8 text-center">
          <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-600 shadow-lg"><Building2 size={22} className="text-white" /></div>
          <h1 className="text-xl font-semibold text-slate-900">LICITANK</h1>
        </div>
        {children}
        <p className="mt-6 text-center">
          <Link href="/login" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-500 hover:text-slate-700"><ArrowLeft size={14} /> Volver al inicio de sesión</Link>
        </p>
      </div>
    </div>
  );
}
