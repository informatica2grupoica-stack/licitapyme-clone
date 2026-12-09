'use client';

// Ayuda para quien NO puede entrar (no le llega el correo de recuperación, cuenta bloqueada, no sabe con qué correo se registró…).
// Abre un ticket sin sesión; el equipo responde al correo y la persona sigue la conversación con un enlace (/ayuda/seguimiento).
import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { IconCircleCheck as CheckCircle, IconAlertCircle as AlertCircle, IconLoader2 as Loader2, IconSend as Send } from '@tabler/icons-react';
import { Marco } from './Marco';

const CAMPO = 'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] shadow-sm outline-none transition-all focus:border-transparent focus:ring-2 focus:ring-teal-500';
const ROTULO = 'mb-1.5 block text-[12px] font-semibold text-slate-600';

function Contenido() {
  const params = useSearchParams();
  const [f, setF] = useState({
    nombre: '', email: params.get('email') || '', categoria: 'acceso', asunto: params.get('motivo') === 'correo' ? 'No me llega el correo para recuperar mi clave' : '',
    mensaje: '', web: '',
  });
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<{ ruta: string | null } | null>(null);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null); setCargando(true);
    try {
      const r = await fetch('/api/soporte/publico', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(f) });
      const d = await r.json();
      if (!r.ok) { setError(d.error || 'No se pudo enviar. Intenta de nuevo.'); return; }
      setListo({ ruta: d.ruta || null });
    } catch { setError('Error de conexión. Intenta nuevamente.'); } finally { setCargando(false); }
  };

  if (listo) return (
    <Marco>
      <div className="rounded-2xl border border-slate-100 bg-white p-8 text-center shadow-sm">
        <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-green-50"><CheckCircle size={24} className="text-green-600" /></div>
        <h2 className="mb-2 text-lg font-semibold text-slate-900">Recibimos tu solicitud</h2>
        <p className="text-[13px] leading-relaxed text-slate-500">Te respondemos al correo que indicaste. Guarda el enlace de seguimiento: ahí ves la respuesta y puedes seguir escribiendo.</p>
        {listo.ruta && <Link href={listo.ruta} className="mt-5 inline-block rounded-xl bg-teal-600 px-5 py-2.5 text-[13px] font-semibold text-white hover:bg-teal-700">Ver mi solicitud</Link>}
      </div>
    </Marco>
  );

  return (
    <Marco>
      <div className="mb-6">
        <h2 className="mb-1 text-2xl font-semibold text-slate-900">Ayuda para entrar</h2>
        <p className="text-[13px] text-slate-500">¿Probaste <Link href="/recuperar" className="font-semibold text-teal-600 hover:text-teal-800">recuperar tu contraseña</Link>? Casi siempre se resuelve solo. Si no te llega el correo o algo más falla, cuéntanos.</p>
      </div>
      {error && <div className="mb-5 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700"><AlertCircle size={15} className="flex-shrink-0" /> {error}</div>}
      <form onSubmit={enviar} className="space-y-4">
        <div><label htmlFor="ay-nombre" className={ROTULO}>Tu nombre</label><input id="ay-nombre" value={f.nombre} maxLength={120} onChange={e => setF(p => ({ ...p, nombre: e.target.value }))} className={CAMPO} autoComplete="name" /></div>
        <div><label htmlFor="ay-email" className={ROTULO}>Tu correo (te respondemos ahí)</label><input id="ay-email" type="email" required value={f.email} onChange={e => setF(p => ({ ...p, email: e.target.value }))} className={CAMPO} autoComplete="email" placeholder="tu@empresa.cl" /></div>
        <div><label htmlFor="ay-asunto" className={ROTULO}>Asunto</label><input id="ay-asunto" required value={f.asunto} maxLength={200} onChange={e => setF(p => ({ ...p, asunto: e.target.value }))} className={CAMPO} /></div>
        <div><label htmlFor="ay-msg" className={ROTULO}>¿Qué pasa?</label><textarea id="ay-msg" required rows={5} maxLength={5000} value={f.mensaje} onChange={e => setF(p => ({ ...p, mensaje: e.target.value }))} className={CAMPO} placeholder="Con qué correo te registraste, el nombre de tu empresa y qué ves al intentar entrar." /></div>
        {/* Campo trampa: las personas no lo ven; los robots lo llenan y se descartan. */}
        <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden"><label>No llenar<input tabIndex={-1} autoComplete="off" value={f.web} onChange={e => setF(p => ({ ...p, web: e.target.value }))} /></label></div>
        <button type="submit" disabled={cargando || !f.email || f.asunto.trim().length < 4 || f.mensaje.trim().length < 15}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 py-3 text-[14px] font-semibold text-white shadow-sm shadow-teal-200 transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:bg-slate-300">
          {cargando ? <><Loader2 size={15} className="animate-spin" />Enviando...</> : <><Send size={15} />Enviar</>}
        </button>
      </form>
    </Marco>
  );
}

export default function AyudaPage() { return <Suspense><Contenido /></Suspense>; }
