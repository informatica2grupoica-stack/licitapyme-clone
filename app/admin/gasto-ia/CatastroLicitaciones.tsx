'use client';

// Catastro del gasto de IA por licitación: cuánto costó cada una desde que existe el registro, separado por módulo.
// Lee /api/admin/gasto-ia/licitaciones. Las que empezaron antes de que el Auditor y Compras anotaran la licitación
// salen marcadas «incompleto»: su costo real es mayor y no se puede reconstruir.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { IconChevronDown as Abajo, IconChevronUp as Arriba, IconFileSearch as SinDatos } from '@tabler/icons-react';
import { Banner } from '@/app/components/ui/Banner';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Indicador } from '@/app/components/ui/kit/Indicador';
import { Lista } from '@/app/components/ui/kit/Aparecer';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Select } from '@/app/components/ui/Select';
import { getEstadoPipeline } from '@/app/lib/pipeline';

interface Fila {
  codigo: string; negocio_id: number | null; nombre: string | null; organismo: string | null; estado: string | null;
  costo: number; llamadas: number; modulos: Record<string, number>; primera: string; ultima: string; incompleta: boolean;
}
interface Datos { licitaciones: Fila[]; incompleto_hasta: string | null; total: number; sin_licitacion: number; dolar: number | null }

const usd = (n: number) => `US$ ${n.toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (s: string) => `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}`;

// Columnas por módulo; lo demás (costeo, prefiltro, OCR…) va junto en «Otros».
const COLUMNAS = [['viabilidad', 'Viabilidad'], ['auditor', 'Auditor'], ['compras', 'Compras'], ['consultas', 'Chat'], ['anexos', 'Anexos']] as const;
type Orden = 'costo' | 'ultima' | 'otros' | (typeof COLUMNAS)[number][0];
const otros = (f: Fila) => Object.entries(f.modulos).reduce((a, [m, c]) => COLUMNAS.some(([k]) => k === m) ? a : a + c, 0);
const valorDe = (f: Fila, o: Orden) => o === 'costo' ? f.costo : o === 'ultima' ? f.ultima : o === 'otros' ? otros(f) : f.modulos[o] ?? 0;
const PASO = 50;

export function CatastroLicitaciones() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [etapa, setEtapa] = useState('');
  const [orden, setOrden] = useState<{ por: Orden; asc: boolean }>({ por: 'costo', asc: false });
  const [visibles, setVisibles] = useState(PASO);

  useEffect(() => {
    fetch('/api/admin/gasto-ia/licitaciones').then(async r => {
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `Error ${r.status}`);
      setDatos(d);
    }).catch(e => setError(String((e as Error).message || e)));
  }, []);

  const etapas = useMemo(() => {
    const cuenta = new Map<string, number>();
    for (const f of datos?.licitaciones ?? []) if (f.estado) cuenta.set(f.estado, (cuenta.get(f.estado) ?? 0) + 1);
    return [...cuenta].map(([value, n]) => ({ value, label: `${getEstadoPipeline(value)?.label ?? value} (${n})` }));
  }, [datos]);

  const filas = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (datos?.licitaciones ?? [])
      .filter(f => (!etapa || f.estado === etapa) && (!t || `${f.codigo} ${f.nombre ?? ''} ${f.organismo ?? ''}`.toLowerCase().includes(t)))
      .sort((a, b) => {
        const x = valorDe(a, orden.por), y = valorDe(b, orden.por);
        return (x < y ? -1 : x > y ? 1 : 0) * (orden.asc ? 1 : -1);
      });
  }, [datos, busca, etapa, orden]);

  if (error) return <Banner variante="error">{error}</Banner>;
  if (!datos) return <div className="space-y-4"><div className="grid grid-cols-1 gap-3 @xl:grid-cols-3">{[1, 2, 3].map(i => <Esqueleto key={i} className="h-24 rounded-xl" />)}</div><Esqueleto className="h-96 rounded-xl" /></div>;

  const suma = filas.reduce((a, f) => a + f.costo, 0);
  const enPesos = (n: number) => datos.dolar ? `≈ ${clp(n * datos.dolar)} al dólar de hoy` : undefined;
  const filtrado = !!(busca.trim() || etapa);
  const ordenar = (por: Orden) => setOrden(o => ({ por, asc: o.por === por ? !o.asc : false }));
  const titulo = (por: Orden, texto: string) => (
    <th key={por} aria-sort={orden.por === por ? (orden.asc ? 'ascending' : 'descending') : undefined} className={`px-2 font-medium text-right ${por === 'costo' ? 'pr-4' : 'hidden @4xl:table-cell'}`}>
      <button onClick={() => ordenar(por)} className="inline-flex items-center gap-0.5 rounded hover:text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:text-slate-200">
        {texto}{orden.por === por && (orden.asc ? <Arriba size={12} className="text-slate-400" /> : <Abajo size={12} className="text-slate-400" />)}
      </button>
    </th>
  );
  const monto = (n: number) => n > 0 ? usd(n) : <span className="text-tinta-3">—</span>;

  return (
    <div className="space-y-4">
      {datos.incompleto_hasta && (
        <Banner variante="warning">
          Hasta el {fecha(datos.incompleto_hasta)} el Auditor, Compras y el chat no anotaban la licitación: {usd(datos.sin_licitacion)} de {usd(datos.total)} no
          se pueden repartir. Las licitaciones marcadas «incompleto» costaron más de lo que muestran.
        </Banner>
      )}
      {/* Indicador redondea al animar: se le pasan centavos para no perder los decimales. */}
      <Lista className="grid grid-cols-1 gap-3 @xl:grid-cols-3">
        <Indicador rotulo={filtrado ? 'Licitaciones filtradas' : 'Licitaciones con gasto de IA'} valor={filas.length} detalle={filtrado ? `de ${datos.licitaciones.length}` : 'todo el historial'} />
        <Indicador rotulo="Gasto anotado" valor={suma * 100} formato={n => usd(n / 100)} detalle={enPesos(suma)} />
        <Indicador rotulo="Promedio por licitación" valor={filas.length ? (suma / filas.length) * 100 : 0} formato={n => usd(n / 100)} detalle={enPesos(filas.length ? suma / filas.length : 0)} />
      </Lista>

      <div className="flex flex-wrap items-center gap-2">
        <input type="search" value={busca} onChange={e => { setBusca(e.target.value); setVisibles(PASO); }} aria-label="Buscar licitación" placeholder="Código, nombre u organismo"
          className="h-9 w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus-visible:ring-2 focus-visible:ring-marca/60 @xl:w-72 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
        <div className="w-full @xl:w-56"><Select value={etapa} onChange={v => { setEtapa(v); setVisibles(PASO); }} options={[{ value: '', label: 'Todas las etapas' }, ...etapas]} /></div>
      </div>

      {filas.length === 0 ? (
        <Vacio icono={<SinDatos size={28} stroke={1.75} />} titulo="Ninguna licitación coincide" texto="Prueba con otro código o quita los filtros."
          accion={<Boton onClick={() => { setBusca(''); setEtapa(''); }}>Ver todas</Boton>} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-linea bg-white shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full table-fixed text-xs @4xl:table-auto">
            <thead><tr className="h-10 border-b border-linea text-left text-[11px] text-tinta-2 dark:border-slate-800 dark:text-slate-400">
              <th className="pl-4 pr-2 font-medium">Licitación</th><th className="w-28 px-2 font-medium @4xl:w-auto">Etapa</th>
              {COLUMNAS.map(([k, t]) => titulo(k, t))}{titulo('otros', 'Otros')}{titulo('ultima', 'Último uso')}{titulo('costo', 'Total')}
            </tr></thead>
            <tbody>
              {filas.slice(0, visibles).map(f => {
                const et = getEstadoPipeline(f.estado);
                return (
                  <tr key={f.codigo} className="h-11 border-b border-linea last:border-0 dark:border-slate-800">
                    <td className="max-w-[280px] py-2 pl-4 pr-2">
                      <Link href={f.negocio_id ? `/negocios/${f.negocio_id}` : `/licitacion/${encodeURIComponent(f.codigo)}`} className="font-mono text-marca hover:underline">{f.codigo}</Link>
                      {f.nombre && <p className="truncate text-tinta-2 dark:text-slate-400" title={`${f.nombre}${f.organismo ? ` · ${f.organismo}` : ''}`}>{f.nombre}</p>}
                    </td>
                    <td className="whitespace-nowrap px-2 text-tinta dark:text-slate-200">{et ? <Estado color={et.color}>{et.label}</Estado> : <span className="text-tinta-3">—</span>}</td>
                    {COLUMNAS.map(([k]) => <td key={k} className="hidden whitespace-nowrap px-2 text-right tabular-nums text-tinta-2 @4xl:table-cell dark:text-slate-400">{monto(f.modulos[k] ?? 0)}</td>)}
                    <td className="hidden whitespace-nowrap px-2 text-right tabular-nums text-tinta-2 @4xl:table-cell dark:text-slate-400">{monto(otros(f))}</td>
                    <td className="hidden whitespace-nowrap px-2 text-right tabular-nums text-tinta-2 @4xl:table-cell dark:text-slate-400">{fecha(f.ultima)}</td>
                    <td className="whitespace-nowrap py-2 pl-2 pr-4 text-right tabular-nums">
                      <span className="text-[13px] font-semibold text-tinta dark:text-slate-100">{usd(f.costo)}</span>
                      {f.incompleta && <p className="text-alerta">incompleto</p>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filas.length > visibles && (
            <div className="flex items-center justify-between gap-3 border-t border-linea px-4 py-3 dark:border-slate-800">
              <p className="text-xs tabular-nums text-tinta-2 dark:text-slate-400">{visibles} de {filas.length}</p>
              <Boton onClick={() => setVisibles(v => v + PASO)}>Ver {Math.min(PASO, filas.length - visibles)} más</Boton>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
