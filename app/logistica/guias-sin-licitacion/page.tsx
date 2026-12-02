'use client';

// «Guías sin licitación»: las guías de Obuma que la revisión automática no pudo dejar en un negocio (no reconoce ninguno, o calzan
// con varios). Se asignan a mano o se marcan como que no son de ninguna.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { Encabezado, Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Banner } from '@/app/components/ui/Banner';
import { Select } from '@/app/components/ui/Select';
import { useConfirm } from '@/app/components/ui/confirm';
import { useToast } from '@/app/components/ui/toast';

interface Guia { folio: string; fecha: string; neto: number; centroNombre: string | null; observacion: string; referencias: string[]; candidatos: { negocioId: number; codigo: string }[] }
interface Negocio { negocioId: number; codigo: string; nombre: string }
interface Datos { guias: Guia[]; revisadoAt: string | null; negocios: Negocio[] }

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const fechaCorta = (f: string) => f.split('-').reverse().join('-');

export default function GuiasSinLicitacionPage() {
  const confirmar = useConfirm();
  const toast = useToast();
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState('');
  const [elegido, setElegido] = useState<Record<string, string>>({});
  const [ocupada, setOcupada] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch('/api/compras/guias-obuma', { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar las guías.');
      setDatos(d); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Error desconocido'); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const opciones = useMemo(() => (datos?.negocios ?? []).map(n => ({ value: String(n.negocioId), label: n.codigo, description: n.nombre })), [datos]);

  const enviar = async (folio: string, accion: 'asignar' | 'descartar') => {
    if (accion === 'descartar' && !(await confirmar({ titulo: `¿La guía ${folio} no es de ninguna licitación?`, mensaje: 'Sale de esta lista. En Obuma no cambia nada.', confirmarLabel: 'Sacar de la lista', peligro: true }))) return;
    setOcupada(folio);
    try {
      const r = await fetch('/api/compras/guias-obuma', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folio, accion, negocioId: Number(elegido[folio]) }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo guardar.');
      if (accion === 'asignar') toast.success(`Guía ${folio} asignada`, d.traida ? 'Ya está en el negocio.' : 'Obuma no respondió: aparecerá en la próxima revisión.');
      await cargar();
    } catch (e) { toast.error('No se pudo guardar', e instanceof Error ? e.message : ''); }
    finally { setOcupada(null); }
  };

  return (
    <AppLayout breadcrumb={[{ label: 'Guías sin licitación' }]}>
      <div className="@container w-full max-w-[1200px] mx-auto px-4 py-4 @3xl:px-8 @3xl:py-6 space-y-4">
        <Encabezado titulo="Guías sin licitación" descripcion={!datos ? 'Cargando…'
          : !datos.revisadoAt ? 'Todavía no corre la primera revisión automática'
          : `${datos.guias.length} guía${datos.guias.length === 1 ? '' : 's'} de los últimos 90 días · revisado el ${fechaCorta(datos.revisadoAt.slice(0, 10))} a las ${datos.revisadoAt.slice(11, 16)}`} />
        {error && <Banner variante="error">{error}</Banner>}
        {!datos && !error && <div className="space-y-2">{[1, 2, 3].map(i => <Esqueleto key={i} className="h-24 rounded-xl" />)}</div>}
        {datos && datos.guias.length === 0 && (
          <Vacio titulo={datos.revisadoAt ? 'No hay guías por asignar' : 'Aún no hay nada que mostrar'}
            texto="Las guías de Obuma se revisan cada hora, de lunes a sábado entre las 08:20 y las 20:20, y las reconocidas quedan solas en su negocio." />
        )}
        {datos && datos.guias.length > 0 && (
          <ul className="divide-y divide-linea rounded-xl border border-linea bg-white shadow-tarjeta dark:divide-slate-800 dark:bg-slate-900 dark:border-slate-800">
            {datos.guias.map(g => (
              <li key={g.folio} className="flex flex-col gap-3 bg-orange-50 p-4 @3xl:flex-row @3xl:items-center">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-semibold text-tinta dark:text-slate-100">
                    Guía {g.folio} <span className="font-normal text-tinta-2 dark:text-slate-400">· {fechaCorta(g.fecha)} · <span className="tabular-nums">{clp(g.neto)}</span> neto</span>
                  </p>
                  <p className="text-xs text-tinta-2 dark:text-slate-400">{g.centroNombre ? `Centro de costo: ${g.centroNombre}` : 'Sin centro de costo'}</p>
                  {g.referencias.length > 0 && <p className="text-xs text-tinta-2 dark:text-slate-400">{g.referencias.join(' · ')}</p>}
                  {g.observacion && <p className="text-xs text-tinta-2 dark:text-slate-400">{g.observacion}</p>}
                  {g.candidatos.length > 1 && <p className="text-xs text-amber-700">Calza con varios negocios: {g.candidatos.map(c => c.codigo).join(', ')}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={elegido[g.folio] ?? ''} onChange={v => setElegido(e => ({ ...e, [g.folio]: v }))} options={opciones} placeholder="Elegir licitación…" minWidth={240} align="right" />
                  <Boton variante="primario" tamano="sm" disabled={!elegido[g.folio] || ocupada !== null} onClick={() => enviar(g.folio, 'asignar')}>
                    {ocupada === g.folio ? 'Guardando…' : 'Asignar'}
                  </Boton>
                  <button onClick={() => enviar(g.folio, 'descartar')} disabled={ocupada !== null} className="rounded text-xs text-tinta-2 underline hover:text-rose-700 disabled:opacity-50 dark:text-slate-400">No es de ninguna</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppLayout>
  );
}
