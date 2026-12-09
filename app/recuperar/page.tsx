'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { IconBuilding as Building2, IconMail as Mail, IconLoader2 as Loader2, IconAlertCircle as AlertCircle, IconArrowLeft as ArrowLeft, IconCircleCheck as CheckCircle, IconSend as Send } from '@tabler/icons-react';

export default function RecuperarPage() {
  const [email, setEmail] = useState('');
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviado, setEnviado] = useState(false);
  const [espera, setEspera] = useState(0); // segundos para poder reenviar (el servidor tampoco deja antes: evita correos repetidos)
  const [googleActivo, setGoogleActivo] = useState(false);

  useEffect(() => { fetch('/api/auth/google/config').then(r => r.json()).then(d => setGoogleActivo(!!d.habilitado)).catch(() => {}); }, []);
  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera(e => e - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setCargando(true);
    try {
      const res = await fetch('/api/auth/recuperar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'No se pudo procesar la solicitud'); return; }
      setEnviado(true);
      setEspera(60);
    } catch {
      setError('Error de conexión. Intenta nuevamente.');
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-6 py-10">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 bg-teal-600 rounded-2xl shadow-lg mb-3">
            <Building2 size={22} className="text-white" />
          </div>
          <h1 className="text-xl font-semibold text-slate-900">LICITANK</h1>
        </div>

        {enviado ? (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-8 text-center">
            <div className="inline-flex items-center justify-center w-12 h-12 bg-green-50 rounded-full mb-4">
              <CheckCircle size={24} className="text-green-600" />
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mb-2">Revisa tu correo</h2>
            <p className="text-[13px] text-slate-500 leading-relaxed">
              Si el correo corresponde a una cuenta, te enviamos un enlace para restablecer tu contraseña.
              El enlace vence en 30 minutos.
            </p>
            <div className="mt-5 rounded-xl bg-slate-50 px-4 py-3 text-left text-[12.5px] leading-relaxed text-slate-500">
              <p className="mb-1 font-semibold text-slate-600">¿No te llega?</p>
              <ul className="list-disc space-y-0.5 pl-4">
                <li>Mira en spam o «promociones»: a veces cae ahí.</li>
                <li>Revisa que escribiste bien el correo: <span className="font-medium text-slate-700">{email}</span></li>
                <li>
                  {espera > 0
                    ? <>Podrás pedir otro enlace en {espera} s.</>
                    : <button type="button" onClick={() => handleSubmit()} disabled={cargando} className="font-semibold text-teal-600 hover:text-teal-800 disabled:opacity-50">Enviar otro enlace</button>}
                </li>
                {googleActivo && <li>Si tu correo es de Google, puedes <a href="/api/auth/google" className="font-semibold text-teal-600 hover:text-teal-800">entrar con Google</a> sin contraseña.</li>}
                <li>Si sigue sin llegar, <Link href={`/ayuda?motivo=correo&email=${encodeURIComponent(email)}`} className="font-semibold text-teal-600 hover:text-teal-800">escríbenos</Link>.</li>
              </ul>
            </div>
            <Link href="/login" className="inline-flex items-center gap-1.5 mt-6 text-[13px] text-teal-600 hover:text-teal-800 font-semibold">
              <ArrowLeft size={14} /> Volver al inicio de sesión
            </Link>
          </div>
        ) : (
          <>
            <div className="mb-6">
              <h2 className="text-2xl font-semibold text-slate-900 mb-1">¿Olvidaste tu contraseña?</h2>
              <p className="text-[13px] text-slate-500">Ingresa tu correo y te enviaremos un enlace para crear una nueva.</p>
            </div>

            {error && (
              <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 text-[13px] px-4 py-3 rounded-xl mb-5">
                <AlertCircle size={15} className="flex-shrink-0" /> {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="recuperar-email" className="block text-[12px] font-semibold text-slate-600 mb-1.5">
                  Correo electrónico
                </label>
                <div className="relative">
                  <Mail size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    id="recuperar-email"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="tu@empresa.cl"
                    required
                    autoComplete="email"
                    className="w-full pl-10 pr-4 py-2.5 border border-slate-200 bg-white rounded-xl text-[13px] focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition-all shadow-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={cargando || !email}
                className="w-full flex items-center justify-center gap-2 py-3 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold rounded-xl transition-colors text-[14px] shadow-sm shadow-teal-200"
              >
                {cargando
                  ? <><Loader2 size={15} className="animate-spin" />Enviando...</>
                  : <><Send size={15} />Enviar enlace</>}
              </button>
            </form>

            <p className="text-center mt-6">
              <Link href="/login" className="inline-flex items-center gap-1.5 text-[13px] text-slate-500 hover:text-slate-700 font-medium">
                <ArrowLeft size={14} /> Volver al inicio de sesión
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
