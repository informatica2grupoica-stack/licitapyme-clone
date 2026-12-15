'use client';

// Avisos de la extensión de BancoEstado (admin): por qué no pudo trabajar en cada computador. Lee /api/admin/avisos-extension.
// «Sin sesión» = la extensión avisó desde un Chrome donde Licitank no la reconocía (no se sabe de quién es: se ubica por la hora y el código de equipo).
import { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { Banner } from '@/app/components/ui/Banner';
import { Encabezado, Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Boton } from '@/app/components/ui/kit/Boton';
import { IconPlugConnectedX as SinConexion, IconRefresh as Refresh } from '@tabler/icons-react';

interface Aviso { id: number; equipo: string; version: string | null; chrome: string | null; pagina: string | null; paso: string | null; titulo: string; causa: string | null; detalle: string | null; creado: string; con_sesion: boolean }

export default function AvisosExtensionPage() {
  const [avisos, setAvisos] = useState<Aviso[] | null>(null);
  const [error, setError] = useState('');
  const cargar = useCallback(async () => {
    setError('');
    try {
      const res = await fetch('/api/admin/avisos-extension');
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo cargar.');
      setAvisos(d.avisos);
    } catch (e: any) { setError(e.message); setAvisos([]); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  return (
    <AppLayout breadcrumb={[{ label: 'Admin', href: '/admin/usuarios' }, { label: 'Avisos de la extensión' }]}>
      <div className="@container p-4 sm:p-6 lg:p-8 space-y-5">
        <Encabezado titulo="Avisos de la extensión" descripcion="Por qué la extensión de BancoEstado no pudo trabajar en un computador. Cada fila es un fallo que ella misma avisó."
          acciones={<Boton variante="secundario" tamano="sm" icono={<Refresh size={16} stroke={1.75} />} onClick={cargar}>Actualizar</Boton>} />
        {error && <Banner variante="error">{error}</Banner>}
        {avisos === null ? <Esqueleto className="h-48 rounded-xl" /> : avisos.length === 0 ? (
          <Vacio icono={<SinConexion size={28} stroke={1.75} />} titulo="Ninguna extensión ha avisado un fallo" texto="Cuando una extensión no pueda leer el banco, el motivo aparece aquí." />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-linea bg-white shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-[13px]">
              <thead><tr className="border-b border-linea text-[11px] text-tinta-2 dark:border-slate-800 dark:text-slate-400">
                {['Cuándo', 'Qué pasó', 'Causa', 'Equipo', 'Versión'].map(h => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}
              </tr></thead>
              <tbody>{avisos.map(a => (
                <tr key={a.id} className="border-b border-linea align-top last:border-0 dark:border-slate-800">
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-tinta-2 dark:text-slate-400">{a.creado}</td>
                  <td className="px-3 py-2.5"><div className="font-medium text-tinta dark:text-slate-100">{a.titulo}</div>
                    <div className="text-xs text-tinta-2 dark:text-slate-400">{a.con_sesion ? 'con sesión' : 'sin sesión'}{a.paso ? ` · ${a.paso}` : ''}</div></td>
                  <td className="max-w-md px-3 py-2.5 text-tinta dark:text-slate-200">{a.causa || '—'}{a.detalle && <div className="mt-1 text-xs text-tinta-2 dark:text-slate-400">{a.detalle}</div>}</td>
                  <td className="px-3 py-2.5 font-mono text-xs text-tinta-2 dark:text-slate-400">{a.equipo}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs text-tinta-2 dark:text-slate-400">{a.version ? `v${a.version}` : '—'}{a.chrome ? ` · Chrome ${a.chrome}` : ''}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
