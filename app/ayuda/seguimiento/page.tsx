'use client';

// Seguimiento de un ticket abierto sin sesión: el enlace (con su código secreto) es la llave. Ver la respuesta y seguir conversando.
import { useCallback, useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { IconAlertCircle as AlertCircle, IconLoader2 as Loader2 } from '@tabler/icons-react';
import { Marco } from '../Marco';
import { Conversacion, type MensajeTicket } from '@/app/components/soporte/Conversacion';

function Contenido() {
  const t = useSearchParams().get('t') || '';
  const [d, setD] = useState<{ ticket: { id: number; asunto: string; estado: string; estado_texto: string }; mensajes: MensajeTicket[] } | null>(null);
  const [estado, setEstado] = useState<'cargando' | 'ok' | 'invalido'>('cargando');
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(`/api/soporte/publico?t=${encodeURIComponent(t)}`);
      if (!r.ok) { setEstado('invalido'); return; }
      setD(await r.json()); setEstado('ok');
    } catch { setEstado('invalido'); }
  }, [t]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { // se actualiza sola, como un chat
    const t = setInterval(() => { if (document.visibilityState === 'visible') cargar(); }, 15_000);
    return () => clearInterval(t);
  }, [cargar]);

  const responder = async (texto: string) => {
    setError(null);
    try {
      const r = await fetch('/api/soporte/publico', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t, texto }) });
      const j = await r.json();
      if (!r.ok) { setError(j.error || 'No se pudo enviar'); return false; }
      await cargar(); return true;
    } catch { setError('Error de conexión. Intenta nuevamente.'); return false; }
  };

  return (
    <Marco ancho="max-w-2xl">
      {estado === 'cargando' && <div className="rounded-2xl border border-slate-100 bg-white p-10 text-center text-slate-500"><Loader2 size={22} className="mx-auto mb-3 animate-spin text-teal-500" />Cargando…</div>}
      {estado === 'invalido' && (
        <div className="rounded-2xl border border-slate-100 bg-white p-8 text-center">
          <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-red-50"><AlertCircle size={24} className="text-red-500" /></div>
          <h2 className="mb-2 text-lg font-semibold text-slate-900">Enlace no válido</h2>
          <p className="text-[13px] text-slate-500">Revisa que abriste el enlace completo que te enviamos, o <a href="/ayuda" className="font-semibold text-teal-600">escríbenos de nuevo</a>.</p>
        </div>
      )}
      {estado === 'ok' && d && (
        <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
          <p className="text-xs text-slate-500">Solicitud #{d.ticket.id} · {d.ticket.estado_texto}</p>
          <h2 className="mb-4 text-lg font-semibold text-slate-900">{d.ticket.asunto}</h2>
          {error && <p role="alert" className="mb-3 text-[13px] font-medium text-red-600">{error}</p>}
          <Conversacion mensajes={d.mensajes} cerrado={['resuelto', 'cerrado'].includes(d.ticket.estado)} onEnviar={responder} />
        </div>
      )}
    </Marco>
  );
}

export default function SeguimientoPage() { return <Suspense><Contenido /></Suspense>; }
